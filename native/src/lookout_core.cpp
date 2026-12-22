#include "lookout_c_api.h"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <condition_variable>
#include <functional>
#include <limits>
#include <mutex>
#include <new>
#include <string>
#include <thread>
#include <vector>

#if defined(__x86_64__) || defined(_M_X64)
  #if defined(__GNUC__) || defined(__clang__)
    #include <immintrin.h>
    #define LOOKOUT_X86_TARGET_ATTR 1
  #endif
#endif

namespace {

inline uint32_t detect_simd_flags() noexcept {
  uint32_t flags = LOOKOUT_SIMD_NONE;
#if defined(LOOKOUT_X86_TARGET_ATTR)
  __builtin_cpu_init();
  if (__builtin_cpu_supports("sse4.2")) flags |= LOOKOUT_SIMD_SSE42;
  if (__builtin_cpu_supports("avx2")) flags |= LOOKOUT_SIMD_AVX2;
  if (__builtin_cpu_supports("fma")) flags |= LOOKOUT_SIMD_FMA;
#endif
  return flags;
}

inline uint32_t get_cached_simd_flags() noexcept {
  static const uint32_t cached = detect_simd_flags();
  return cached;
}

inline bool use_avx2_fma() noexcept {
#if defined(LOOKOUT_X86_TARGET_ATTR)
  const uint32_t f = get_cached_simd_flags();
  return (f & (LOOKOUT_SIMD_AVX2 | LOOKOUT_SIMD_FMA)) == (LOOKOUT_SIMD_AVX2 | LOOKOUT_SIMD_FMA);
#else
  return false;
#endif
}

/**
 * Persistent row-stripe worker pool owned by LookoutContext.
 * Eliminates per-frame std::thread spawn/join overhead during interactive playback.
 */
class WorkerPool {
public:
  explicit WorkerPool(uint32_t max_threads) : worker_count_(max_threads > 1u ? (max_threads - 1u) : 0u) {
    if (worker_count_ == 0u) return;
    workers_.reserve(worker_count_);
    for (uint32_t i = 0; i < worker_count_; ++i) {
      workers_.emplace_back([this]() noexcept { worker_loop(); });
    }
  }

  ~WorkerPool() {
    {
      std::lock_guard<std::mutex> lock(mu_);
      stopping_ = true;
      ++generation_;
    }
    cv_start_.notify_all();
    for (auto& w : workers_) {
      if (w.joinable()) w.join();
    }
  }

  WorkerPool(const WorkerPool&) = delete;
  WorkerPool& operator=(const WorkerPool&) = delete;

  uint32_t worker_count() const noexcept { return worker_count_; }

  bool run_parallel(int32_t height, uint32_t threads, const std::function<void(int32_t, int32_t)>& fn) noexcept {
    const uint32_t effective = std::min<uint32_t>(threads, worker_count_ + 1u);
    if (effective <= 1u || height < 2 || worker_count_ == 0u) {
      try {
        fn(0, height);
        return true;
      } catch (...) {
        return false;
      }
    }

    std::unique_lock<std::mutex> dispatch_lock(dispatch_mu_, std::try_to_lock);
    if (!dispatch_lock.owns_lock()) {
      // Pool busy on another thread: run inline to avoid blocking or oversubscribing.
      try {
        fn(0, height);
        return true;
      } catch (...) {
        return false;
      }
    }

    const int64_t h64 = static_cast<int64_t>(height);
    const int64_t chunk = (h64 + static_cast<int64_t>(effective) - 1) / static_cast<int64_t>(effective);

    {
      std::lock_guard<std::mutex> lock(mu_);
      task_fn_ = &fn;
      task_height_ = height;
      task_chunk_ = static_cast<int32_t>(chunk);
      task_threads_ = effective;
      next_stripe_.store(0, std::memory_order_relaxed);
      failed_.store(false, std::memory_order_relaxed);
      remaining_.store(worker_count_, std::memory_order_relaxed);
      ++generation_;
    }
    cv_start_.notify_all();

    // Calling thread executes stripes cooperatively alongside pool workers.
    execute_stripes(fn, height, static_cast<int32_t>(chunk), effective);

    std::unique_lock<std::mutex> lock(mu_);
    cv_done_.wait(lock, [this]() { return remaining_.load(std::memory_order_acquire) == 0u; });
    task_fn_ = nullptr;
    return !failed_.load(std::memory_order_acquire);
  }

private:
  void execute_stripes(const std::function<void(int32_t, int32_t)>& fn, int32_t height, int32_t chunk, uint32_t threads) noexcept {
    while (true) {
      const uint32_t idx = next_stripe_.fetch_add(1u, std::memory_order_relaxed);
      if (idx >= threads) break;
      const int64_t y0_64 = static_cast<int64_t>(idx) * static_cast<int64_t>(chunk);
      if (y0_64 >= static_cast<int64_t>(height)) break;
      const int32_t y0 = static_cast<int32_t>(y0_64);
      const int32_t y1 = static_cast<int32_t>(std::min<int64_t>(height, y0_64 + chunk));
      if (y0 >= y1) continue;
      try {
        fn(y0, y1);
      } catch (...) {
        failed_.store(true, std::memory_order_release);
      }
    }
  }

  void worker_loop() noexcept {
    uint64_t seen_gen = 0;
    while (true) {
      const std::function<void(int32_t, int32_t)>* fn = nullptr;
      int32_t height = 0;
      int32_t chunk = 0;
      uint32_t threads = 0;
      {
        std::unique_lock<std::mutex> lock(mu_);
        cv_start_.wait(lock, [this, seen_gen]() { return stopping_ || generation_ != seen_gen; });
        if (stopping_) return;
        seen_gen = generation_;
        fn = task_fn_;
        height = task_height_;
        chunk = task_chunk_;
        threads = task_threads_;
      }
      if (fn) {
        execute_stripes(*fn, height, chunk, threads);
      }
      if (remaining_.fetch_sub(1u, std::memory_order_acq_rel) == 1u) {
        std::lock_guard<std::mutex> lock(mu_);
        cv_done_.notify_one();
      }
    }
  }

  uint32_t worker_count_ = 0;
  std::vector<std::thread> workers_;
  std::mutex dispatch_mu_;
  std::mutex mu_;
  std::condition_variable cv_start_;
  std::condition_variable cv_done_;
  uint64_t generation_ = 0;
  bool stopping_ = false;
  const std::function<void(int32_t, int32_t)>* task_fn_ = nullptr;
  int32_t task_height_ = 0;
  int32_t task_chunk_ = 0;
  uint32_t task_threads_ = 0;
  std::atomic<uint32_t> next_stripe_{0};
  std::atomic<uint32_t> remaining_{0};
  std::atomic<bool> failed_{false};
};

} // namespace

struct LookoutContext {
  uint32_t max_threads = 1;
  WorkerPool* pool = nullptr;
  mutable std::mutex error_mutex;
  std::string last_error;
  std::mutex scratch_mutex;
  std::vector<float> blur_scratch;

  ~LookoutContext() {
    delete pool;
  }
};

struct LookoutCancelToken {
  std::atomic<int32_t> cancelled{0};
};

namespace {

inline void set_error(LookoutContext* ctx, const char* msg) noexcept {
  if (!ctx) return;
  try {
    std::lock_guard<std::mutex> lock(ctx->error_mutex);
    ctx->last_error = msg ? msg : "";
  } catch (...) {
    // Never throw across C ABI.
  }
}

inline void clear_error(LookoutContext* ctx) noexcept {
  if (!ctx) return;
  try {
    std::lock_guard<std::mutex> lock(ctx->error_mutex);
    ctx->last_error.clear();
  } catch (...) {
  }
}

inline bool is_cancelled_fast(const LookoutCancelToken* token) noexcept {
  return token && token->cancelled.load(std::memory_order_acquire) != 0;
}

inline bool checked_rgba_elements(int32_t width, int32_t height, size_t* out_count) noexcept {
  if (width <= 0 || height <= 0) return false;
  const size_t w = static_cast<size_t>(width);
  const size_t h = static_cast<size_t>(height);
  if (w > std::numeric_limits<size_t>::max() / h) return false;
  const size_t pixels = w * h;
  if (pixels > std::numeric_limits<size_t>::max() / 4u) return false;
  *out_count = pixels * 4u;
  return true;
}

inline bool has_partial_overlap(const void* a, const void* b, size_t bytes) noexcept {
  if (a == b || bytes == 0u) return false;
  const uintptr_t pa = reinterpret_cast<uintptr_t>(a);
  const uintptr_t pb = reinterpret_cast<uintptr_t>(b);
  if (pa < pb) {
    return (pb - pa) < bytes;
  }
  return (pa - pb) < bytes;
}

inline uint32_t resolve_worker_count(const LookoutContext* ctx, size_t work_items, size_t min_per_thread) noexcept {
  const uint32_t requested = ctx ? std::max<uint32_t>(1u, ctx->max_threads) : 1u;
  if (requested <= 1u || work_items < min_per_thread * 2u) return 1u;
  const size_t by_work = work_items / min_per_thread;
  return static_cast<uint32_t>(std::max<size_t>(1u, std::min<size_t>(requested, by_work)));
}

inline float clamp_f(float v, float lo, float hi) noexcept {
  return v < lo ? lo : (v > hi ? hi : v);
}

inline float clamp01_f(float v) noexcept {
  return v < 0.0f ? 0.0f : (v > 1.0f ? 1.0f : v);
}

std::vector<float> build_gaussian_kernel_1d(float sigma) {
  const float safe_sigma = std::max(0.25f, std::min(sigma, 64.0f));
  const int radius = std::max(1, std::min(32, static_cast<int>(std::ceil(static_cast<double>(safe_sigma) * 2.5))));
  const int size = radius * 2 + 1;
  std::vector<float> kernel(static_cast<size_t>(size), 0.0f);
  const double inv2Sigma2 = 1.0 / (2.0 * static_cast<double>(safe_sigma) * static_cast<double>(safe_sigma));
  double sum = 0.0;
  for (int i = -radius; i <= radius; ++i) {
    const double val = std::exp(-static_cast<double>(i * i) * inv2Sigma2);
    kernel[static_cast<size_t>(i + radius)] = static_cast<float>(val);
    sum += val;
  }
  const double invSum = sum > 0.0 ? 1.0 / sum : 1.0;
  for (int i = 0; i < size; ++i) {
    kernel[static_cast<size_t>(i)] = static_cast<float>(static_cast<double>(kernel[static_cast<size_t>(i)]) * invSum);
  }
  return kernel;
}

template <typename Fn>
LookoutStatus run_striped(
    LookoutContext* ctx,
    int32_t height,
    uint32_t threads,
    LookoutCancelToken* cancel_token,
    Fn&& fn
) {
  if (is_cancelled_fast(cancel_token)) {
    set_error(ctx, "Operation cancelled before start.");
    return LOOKOUT_ERR_CANCELLED;
  }
  if (threads <= 1u || height < 2 || !ctx || !ctx->pool) {
    fn(0, height);
    if (is_cancelled_fast(cancel_token)) {
      set_error(ctx, "Operation cancelled during execution.");
      return LOOKOUT_ERR_CANCELLED;
    }
    return LOOKOUT_OK;
  }

  std::function<void(int32_t, int32_t)> wrapped = [&](int32_t y0, int32_t y1) {
    fn(y0, y1);
  };
  const bool ok = ctx->pool->run_parallel(height, threads, wrapped);
  if (!ok) {
    set_error(ctx, "Worker thread encountered an internal exception.");
    return LOOKOUT_ERR_INTERNAL;
  }
  if (is_cancelled_fast(cancel_token)) {
    set_error(ctx, "Operation cancelled during execution.");
    return LOOKOUT_ERR_CANCELLED;
  }
  return LOOKOUT_OK;
}

#if defined(LOOKOUT_X86_TARGET_ATTR)
__attribute__((target("avx2,fma")))
void gaussian_blur_h_avx2(
    const uint8_t* src,
    float* tmp,
    int32_t width,
    int32_t y0,
    int32_t y1,
    const float* kernel,
    int ksize,
    int radius,
    LookoutCancelToken* cancel_token
) {
  const int max_x = width - 1;
  const size_t stride = static_cast<size_t>(width) * 4u;
  for (int32_t y = y0; y < y1; ++y) {
    if ((y & 15) == 0 && is_cancelled_fast(cancel_token)) return;
    const size_t row_off = static_cast<size_t>(y) * stride;
    // Left border (scalar)
    const int x_mid_start = std::min(width, radius);
    const int x_mid_end = std::max(x_mid_start, width - radius);
    for (int32_t x = 0; x < x_mid_start; ++x) {
      __m128 acc = _mm_setzero_ps();
      for (int k = -radius; k <= radius; ++k) {
        const int sx = std::max(0, std::min(max_x, x + k));
        const size_t idx = row_off + static_cast<size_t>(sx) * 4u;
        const __m128i px_u8 = _mm_cvtepu8_epi32(_mm_cvtsi32_si128(*reinterpret_cast<const int32_t*>(src + idx)));
        acc = _mm_fmadd_ps(_mm_cvtepi32_ps(px_u8), _mm_set1_ps(kernel[k + radius]), acc);
      }
      _mm_storeu_ps(tmp + row_off + static_cast<size_t>(x) * 4u, acc);
    }
    // Interior: 2 pixels per iteration using AVX2 256-bit registers
    int32_t x = x_mid_start;
    for (; x + 1 < x_mid_end; x += 2) {
      __m256 acc = _mm256_setzero_ps();
      const uint8_t* p = src + row_off + static_cast<size_t>(x - radius) * 4u;
      for (int ki = 0; ki < ksize; ++ki) {
        const __m128i raw8 = _mm_loadl_epi64(reinterpret_cast<const __m128i*>(p));
        const __m256i i32 = _mm256_cvtepu8_epi32(raw8);
        const __m256 f = _mm256_cvtepi32_ps(i32);
        const __m256 wv = _mm256_set1_ps(kernel[ki]);
        acc = _mm256_fmadd_ps(f, wv, acc);
        p += 4;
      }
      _mm256_storeu_ps(tmp + row_off + static_cast<size_t>(x) * 4u, acc);
    }
    for (; x < x_mid_end; ++x) {
      __m128 acc = _mm_setzero_ps();
      const uint8_t* p = src + row_off + static_cast<size_t>(x - radius) * 4u;
      for (int ki = 0; ki < ksize; ++ki) {
        int32_t raw4 = 0;
        std::memcpy(&raw4, p, 4);
        const __m128i i32 = _mm_cvtepu8_epi32(_mm_cvtsi32_si128(raw4));
        acc = _mm_fmadd_ps(_mm_cvtepi32_ps(i32), _mm_set1_ps(kernel[ki]), acc);
        p += 4;
      }
      _mm_storeu_ps(tmp + row_off + static_cast<size_t>(x) * 4u, acc);
    }
    // Right border
    for (x = x_mid_end; x < width; ++x) {
      __m128 acc = _mm_setzero_ps();
      for (int k = -radius; k <= radius; ++k) {
        const int sx = std::max(0, std::min(max_x, x + k));
        const size_t idx = row_off + static_cast<size_t>(sx) * 4u;
        int32_t raw4 = 0;
        std::memcpy(&raw4, src + idx, 4);
        const __m128i i32 = _mm_cvtepu8_epi32(_mm_cvtsi32_si128(raw4));
        acc = _mm_fmadd_ps(_mm_cvtepi32_ps(i32), _mm_set1_ps(kernel[k + radius]), acc);
      }
      _mm_storeu_ps(tmp + row_off + static_cast<size_t>(x) * 4u, acc);
    }
  }
}

__attribute__((target("avx2,fma")))
void gaussian_blur_v_avx2(
    const float* tmp,
    uint8_t* dst,
    int32_t width,
    int32_t height,
    int32_t y0,
    int32_t y1,
    const float* kernel,
    int ksize,
    int radius,
    LookoutCancelToken* cancel_token
) {
  const int max_y = height - 1;
  const size_t stride = static_cast<size_t>(width) * 4u;
  const __m256 half = _mm256_set1_ps(0.5f);
  const __m256 lo = _mm256_setzero_ps();
  const __m256 hi = _mm256_set1_ps(255.0f);
  for (int32_t y = y0; y < y1; ++y) {
    if ((y & 15) == 0 && is_cancelled_fast(cancel_token)) return;
    const size_t row_off = static_cast<size_t>(y) * stride;
    const bool interior_y = y >= radius && y <= max_y - radius;
    int32_t x = 0;
    for (; x + 1 < width; x += 2) {
      __m256 acc = _mm256_setzero_ps();
      if (interior_y) {
        const float* p = tmp + static_cast<size_t>(y - radius) * stride + static_cast<size_t>(x) * 4u;
        for (int ki = 0; ki < ksize; ++ki) {
          const __m256 v = _mm256_loadu_ps(p);
          acc = _mm256_fmadd_ps(v, _mm256_set1_ps(kernel[ki]), acc);
          p += stride;
        }
      } else {
        for (int k = -radius; k <= radius; ++k) {
          const int sy = std::max(0, std::min(max_y, y + k));
          const __m256 v = _mm256_loadu_ps(tmp + static_cast<size_t>(sy) * stride + static_cast<size_t>(x) * 4u);
          acc = _mm256_fmadd_ps(v, _mm256_set1_ps(kernel[k + radius]), acc);
        }
      }
      acc = _mm256_min_ps(_mm256_max_ps(_mm256_add_ps(acc, half), lo), hi);
      const __m256i i32 = _mm256_cvttps_epi32(acc);
      const __m128i lo128 = _mm256_castsi256_si128(i32);
      const __m128i hi128 = _mm256_extracti128_si256(i32, 1);
      const __m128i packed16 = _mm_packus_epi32(lo128, hi128);
      const __m128i packed8 = _mm_packus_epi16(packed16, packed16);
      _mm_storel_epi64(reinterpret_cast<__m128i*>(dst + row_off + static_cast<size_t>(x) * 4u), packed8);
    }
    for (; x < width; ++x) {
      float r = 0.0f, g = 0.0f, b = 0.0f, a = 0.0f;
      for (int k = -radius; k <= radius; ++k) {
        const int sy = std::max(0, std::min(max_y, y + k));
        const size_t idx = static_cast<size_t>(sy) * stride + static_cast<size_t>(x) * 4u;
        const float w = kernel[k + radius];
        r += tmp[idx] * w;
        g += tmp[idx + 1] * w;
        b += tmp[idx + 2] * w;
        a += tmp[idx + 3] * w;
      }
      const size_t out_idx = row_off + static_cast<size_t>(x) * 4u;
      dst[out_idx] = static_cast<uint8_t>(std::max(0, std::min(255, static_cast<int>(r + 0.5f))));
      dst[out_idx + 1] = static_cast<uint8_t>(std::max(0, std::min(255, static_cast<int>(g + 0.5f))));
      dst[out_idx + 2] = static_cast<uint8_t>(std::max(0, std::min(255, static_cast<int>(b + 0.5f))));
      dst[out_idx + 3] = static_cast<uint8_t>(std::max(0, std::min(255, static_cast<int>(a + 0.5f))));
    }
  }
}

__attribute__((target("avx2,fma")))
void alpha_over_avx2_rows(
    const uint8_t* base,
    const uint8_t* fg,
    uint8_t* dst,
    int32_t width,
    int32_t y0,
    int32_t y1,
    float op,
    LookoutCancelToken* cancel_token
) {
  const size_t stride = static_cast<size_t>(width) * 4u;
  const __m256 v_inv255 = _mm256_set1_ps(1.0f / 255.0f);
  const __m256 v_255 = _mm256_set1_ps(255.0f);
  const __m256 v_op = _mm256_set1_ps(op * (1.0f / 255.0f));
  const __m256 v_one = _mm256_set1_ps(1.0f);
  const __m256 v_zero = _mm256_setzero_ps();
  const __m256 v_eps = _mm256_set1_ps(1e-6f);
  const __m256i v_shuf_alpha = _mm256_setr_epi8(
      3, 3, 3, 3, 7, 7, 7, 7, 11, 11, 11, 11, 15, 15, 15, 15,
      3, 3, 3, 3, 7, 7, 7, 7, 11, 11, 11, 11, 15, 15, 15, 15);
  for (int32_t y = y0; y < y1; ++y) {
    if ((y & 63) == 0 && is_cancelled_fast(cancel_token)) return;
    const size_t row = static_cast<size_t>(y) * stride;
    int32_t x = 0;
    for (; x + 1 < width; x += 2) {
      const size_t i = row + static_cast<size_t>(x) * 4u;
      const __m128i b_raw = _mm_loadl_epi64(reinterpret_cast<const __m128i*>(base + i));
      const __m128i f_raw = _mm_loadl_epi64(reinterpret_cast<const __m128i*>(fg + i));
      const __m256 bf = _mm256_cvtepi32_ps(_mm256_cvtepu8_epi32(b_raw));
      const __m256 ff = _mm256_cvtepi32_ps(_mm256_cvtepu8_epi32(f_raw));
      // Broadcast each pixel's alpha across its 4 RGBA lanes
      const __m128i ba_b = _mm_shuffle_epi8(b_raw, _mm256_castsi256_si128(v_shuf_alpha));
      const __m128i fa_b = _mm_shuffle_epi8(f_raw, _mm256_castsi256_si128(v_shuf_alpha));
      const __m256 bg_a = _mm256_mul_ps(_mm256_cvtepi32_ps(_mm256_cvtepu8_epi32(ba_b)), v_inv255);
      const __m256 fg_a = _mm256_mul_ps(_mm256_cvtepi32_ps(_mm256_cvtepu8_epi32(fa_b)), v_op);
      const __m256 inv_fg_a = _mm256_sub_ps(v_one, fg_a);
      const __m256 out_a = _mm256_fmadd_ps(bg_a, inv_fg_a, fg_a);
      const __m256 safe_mask = _mm256_cmp_ps(out_a, v_eps, _CMP_GT_OQ);
      const __m256 safe_denom = _mm256_blendv_ps(v_one, out_a, safe_mask);
      const __m256 rgb_num = _mm256_fmadd_ps(ff, fg_a, _mm256_mul_ps(bf, _mm256_mul_ps(bg_a, inv_fg_a)));
      const __m256 rgb_res = _mm256_div_ps(rgb_num, safe_denom);
      // Put out_a*255 into lane 3 & 7
      const __m256 alpha_255 = _mm256_mul_ps(out_a, v_255);
      const __m256 combined = _mm256_blend_ps(rgb_res, alpha_255, 0x88);
      const __m256 final_f = _mm256_blendv_ps(bf, combined, safe_mask);
      const __m256 clamped = _mm256_min_ps(_mm256_max_ps(final_f, v_zero), v_255);
      const __m256i rounded = _mm256_cvtps_epi32(clamped);
      const __m128i p16 = _mm_packus_epi32(_mm256_castsi256_si128(rounded), _mm256_extracti128_si256(rounded, 1));
      const __m128i p8 = _mm_packus_epi16(p16, p16);
      _mm_storel_epi64(reinterpret_cast<__m128i*>(dst + i), p8);
    }
    for (; x < width; ++x) {
      const size_t i = row + static_cast<size_t>(x) * 4u;
      const float fg_a = static_cast<float>(fg[i + 3]) * (1.0f / 255.0f) * op;
      const float bg_a = static_cast<float>(base[i + 3]) * (1.0f / 255.0f);
      const float inv_fg_a = 1.0f - fg_a;
      const float out_a = fg_a + bg_a * inv_fg_a;
      if (out_a <= 1e-6f) {
        dst[i] = base[i]; dst[i + 1] = base[i + 1]; dst[i + 2] = base[i + 2]; dst[i + 3] = base[i + 3];
      } else {
        const float inv_out_a = 1.0f / out_a;
        dst[i] = static_cast<uint8_t>(clamp_f(std::round((fg[i] * fg_a + base[i] * bg_a * inv_fg_a) * inv_out_a), 0.0f, 255.0f));
        dst[i + 1] = static_cast<uint8_t>(clamp_f(std::round((fg[i + 1] * fg_a + base[i + 1] * bg_a * inv_fg_a) * inv_out_a), 0.0f, 255.0f));
        dst[i + 2] = static_cast<uint8_t>(clamp_f(std::round((fg[i + 2] * fg_a + base[i + 2] * bg_a * inv_fg_a) * inv_out_a), 0.0f, 255.0f));
        dst[i + 3] = static_cast<uint8_t>(clamp_f(std::round(out_a * 255.0f), 0.0f, 255.0f));
      }
    }
  }
}

__attribute__((target("avx2,fma")))
void color_grade_f32_avx2_rows(
    const float* src,
    float* dst,
    int32_t width,
    int32_t y0,
    int32_t y1,
    float exp_mul,
    const LookoutColorGradeParams* p,
    float inv_g_r,
    float inv_g_g,
    float inv_g_b,
    float sat,
    LookoutCancelToken* cancel_token
) {
  const size_t stride = static_cast<size_t>(width) * 4u;
  const bool unit_gamma = (std::fabs(inv_g_r - 1.0f) < 1e-6f && std::fabs(inv_g_g - 1.0f) < 1e-6f && std::fabs(inv_g_b - 1.0f) < 1e-6f);
  const __m256 v_exp = _mm256_set1_ps(exp_mul);
  const __m256 v_gain = _mm256_setr_ps(p->gain_r, p->gain_g, p->gain_b, 1.0f, p->gain_r, p->gain_g, p->gain_b, 1.0f);
  const __m256 v_lift = _mm256_setr_ps(p->lift_r, p->lift_g, p->lift_b, 0.0f, p->lift_r, p->lift_g, p->lift_b, 0.0f);
  const __m256 v_off = _mm256_setr_ps(p->offset_r, p->offset_g, p->offset_b, 0.0f, p->offset_r, p->offset_g, p->offset_b, 0.0f);
  const __m256 v_one = _mm256_set1_ps(1.0f);
  const __m256 v_zero = _mm256_setzero_ps();
  const __m256 v_sat = _mm256_set1_ps(sat);

  for (int32_t y = y0; y < y1; ++y) {
    if ((y & 63) == 0 && is_cancelled_fast(cancel_token)) return;
    const size_t row = static_cast<size_t>(y) * stride;
    int32_t x = 0;
    if (unit_gamma) {
      for (; x + 1 < width; x += 2) {
        const size_t i = row + static_cast<size_t>(x) * 4u;
        const __m256 s = _mm256_loadu_ps(src + i);
        const __m256 se = _mm256_mul_ps(s, v_exp);
        __m256 v = _mm256_fmadd_ps(se, v_gain, _mm256_fmadd_ps(v_lift, _mm256_sub_ps(v_one, se), v_off));
        v = _mm256_max_ps(v, v_zero);
        if (sat != 1.0f) {
          alignas(32) float tmp[8];
          _mm256_store_ps(tmp, v);
          const float l0 = 0.2126f * tmp[0] + 0.7152f * tmp[1] + 0.0722f * tmp[2];
          const float l1 = 0.2126f * tmp[4] + 0.7152f * tmp[5] + 0.0722f * tmp[6];
          const __m256 vl = _mm256_setr_ps(l0, l0, l0, tmp[3], l1, l1, l1, tmp[7]);
          v = _mm256_fmadd_ps(v_sat, _mm256_sub_ps(v, vl), vl);
        }
        v = _mm256_blend_ps(v, s, 0x88);
        _mm256_storeu_ps(dst + i, v);
      }
    }
    for (; x < width; ++x) {
      const size_t i = row + static_cast<size_t>(x) * 4u;
      const float er = src[i] * exp_mul;
      const float eg = src[i + 1] * exp_mul;
      const float eb = src[i + 2] * exp_mul;
      float r = er * p->gain_r + p->lift_r * (1.0f - er) + p->offset_r;
      float g = eg * p->gain_g + p->lift_g * (1.0f - eg) + p->offset_g;
      float b = eb * p->gain_b + p->lift_b * (1.0f - eb) + p->offset_b;
      r = r > 0.0f ? (unit_gamma ? r : std::pow(r, inv_g_r)) : 0.0f;
      g = g > 0.0f ? (unit_gamma ? g : std::pow(g, inv_g_g)) : 0.0f;
      b = b > 0.0f ? (unit_gamma ? b : std::pow(b, inv_g_b)) : 0.0f;
      if (sat != 1.0f) {
        const float l = 0.2126f * r + 0.7152f * g + 0.0722f * b;
        r = l + sat * (r - l);
        g = l + sat * (g - l);
        b = l + sat * (b - l);
      }
      dst[i] = r; dst[i + 1] = g; dst[i + 2] = b; dst[i + 3] = src[i + 3];
    }
  }
}
#endif

} // namespace

extern "C" {

LOOKOUT_API LookoutStatus lookout_get_abi_info(LookoutAbiInfo* out_info) {
  if (!out_info) return LOOKOUT_ERR_NULL_POINTER;
  out_info->abi_version = LOOKOUT_NATIVE_ABI_VERSION;
  out_info->version_major = LOOKOUT_NATIVE_VERSION_MAJOR;
  out_info->version_minor = LOOKOUT_NATIVE_VERSION_MINOR;
  out_info->version_patch = LOOKOUT_NATIVE_VERSION_PATCH;
  const unsigned hw = std::thread::hardware_concurrency();
  out_info->hardware_threads = hw > 0u ? hw : 1u;
  out_info->reserved = 0u;
  return LOOKOUT_OK;
}

LOOKOUT_API const char* lookout_version_string(void) {
  return LOOKOUT_NATIVE_VERSION_STRING;
}

LOOKOUT_API const char* lookout_status_message(LookoutStatus status) {
  switch (status) {
    case LOOKOUT_OK: return "OK";
    case LOOKOUT_ERR_NULL_POINTER: return "Null pointer argument";
    case LOOKOUT_ERR_INVALID_ARGUMENT: return "Invalid argument";
    case LOOKOUT_ERR_BUFFER_TOO_SMALL: return "Buffer too small for dimensions";
    case LOOKOUT_ERR_INTEGER_OVERFLOW: return "Dimension byte-count overflow";
    case LOOKOUT_ERR_OUT_OF_MEMORY: return "Out of memory";
    case LOOKOUT_ERR_CANCELLED: return "Operation cancelled";
    case LOOKOUT_ERR_ABI_MISMATCH: return "ABI version mismatch";
    case LOOKOUT_ERR_INTERNAL: return "Internal native error";
  }
  return "Unknown status";
}

LOOKOUT_API LookoutContext* lookout_create_context(uint32_t max_threads) {
  try {
    auto* ctx = new LookoutContext();
    const unsigned hw = std::thread::hardware_concurrency();
    const uint32_t fallback_threads = hw > 0u ? hw : 1u;
    ctx->max_threads = max_threads == 0u ? fallback_threads : std::min<uint32_t>(max_threads, 64u);
    ctx->pool = new WorkerPool(ctx->max_threads);
    return ctx;
  } catch (...) {
    return nullptr;
  }
}

LOOKOUT_API void lookout_destroy_context(LookoutContext* ctx) {
  delete ctx;
}

LOOKOUT_API const char* lookout_get_last_error(const LookoutContext* ctx) {
  if (!ctx) return "";
  std::lock_guard<std::mutex> lock(ctx->error_mutex);
  return ctx->last_error.c_str();
}

LOOKOUT_API uint32_t lookout_get_context_max_threads(const LookoutContext* ctx) {
  if (!ctx) return 0u;
  return ctx->max_threads;
}

LOOKOUT_API LookoutCancelToken* lookout_create_cancel_token(void) {
  try {
    return new LookoutCancelToken();
  } catch (...) {
    return nullptr;
  }
}

LOOKOUT_API void lookout_destroy_cancel_token(LookoutCancelToken* token) {
  delete token;
}

LOOKOUT_API void lookout_cancel(LookoutCancelToken* token) {
  if (!token) return;
  token->cancelled.store(1, std::memory_order_release);
}

LOOKOUT_API void lookout_reset_cancel_token(LookoutCancelToken* token) {
  if (!token) return;
  token->cancelled.store(0, std::memory_order_release);
}

LOOKOUT_API int32_t lookout_is_cancelled(const LookoutCancelToken* token) {
  return is_cancelled_fast(token) ? 1 : 0;
}

LOOKOUT_API LookoutStatus lookout_gaussian_blur_rgba8(
    LookoutContext* ctx,
    const uint8_t* src,
    size_t src_len,
    uint8_t* dst,
    size_t dst_len,
    int32_t width,
    int32_t height,
    float sigma,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!src || !dst) {
    set_error(ctx, "src or dst buffer is null.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (width <= 0 || height <= 0 || !std::isfinite(sigma) || sigma < 0.0f) {
    set_error(ctx, "Invalid width, height, or sigma.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "RGBA buffer size overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (src_len < required || dst_len < required) {
    set_error(ctx, "src or dst buffer length smaller than width*height*4.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(src, dst, required)) {
    set_error(ctx, "src and dst buffers must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  if (is_cancelled_fast(cancel_token)) {
    set_error(ctx, "Gaussian blur cancelled before execution.");
    return LOOKOUT_ERR_CANCELLED;
  }
  if (width <= 1 || height <= 1 || sigma <= 0.1f) {
    if (dst != src) std::memcpy(dst, src, required);
    return LOOKOUT_OK;
  }

  try {
    const std::vector<float> kernel = build_gaussian_kernel_1d(sigma);
    const int radius = static_cast<int>((kernel.size() - 1u) >> 1);
    const int max_x = width - 1;
    const int max_y = height - 1;

    // Reuse per-context scratch buffer when uncontended to prevent repeated
    // multi-megabyte allocations during interactive 1080p/4K frame playback.
    std::unique_lock<std::mutex> scratch_lock;
    std::vector<float> local_tmp;
    std::vector<float>* tmp_ptr = &local_tmp;
    if (ctx) {
      std::unique_lock<std::mutex> candidate(ctx->scratch_mutex, std::try_to_lock);
      if (candidate.owns_lock()) {
        scratch_lock = std::move(candidate);
        if (ctx->blur_scratch.size() < required) {
          ctx->blur_scratch.resize(required);
        } else if (ctx->blur_scratch.capacity() > std::max<size_t>(required * 2u, 16u * 1024u * 1024u)) {
          std::vector<float> shrunk(required);
          ctx->blur_scratch.swap(shrunk);
        }
        tmp_ptr = &ctx->blur_scratch;
      } else {
        local_tmp.resize(required);
      }
    } else {
      local_tmp.resize(required);
    }
    std::vector<float>& tmp = *tmp_ptr;

    const uint32_t threads = resolve_worker_count(ctx, static_cast<size_t>(width) * static_cast<size_t>(height), 65536u);
    const size_t stride = static_cast<size_t>(width) * 4u;

    const bool avx2 = use_avx2_fma();
    const int ksize = static_cast<int>(kernel.size());

    // Horizontal pass (exact separable 1D Gaussian convolution matching TS kernelMode=0)
    LookoutStatus st = run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
#if defined(LOOKOUT_X86_TARGET_ATTR)
      if (avx2) {
        gaussian_blur_h_avx2(src, tmp.data(), width, y0, y1, kernel.data(), ksize, radius, cancel_token);
        return;
      }
#endif
      (void)avx2; (void)ksize;
      for (int32_t y = y0; y < y1; ++y) {
        if ((y & 15) == 0 && is_cancelled_fast(cancel_token)) return;
        const size_t row_off = static_cast<size_t>(y) * stride;
        for (int32_t x = 0; x < width; ++x) {
          float r = 0.0f, g = 0.0f, b = 0.0f, a = 0.0f;
          if (x >= radius && x <= max_x - radius) {
            size_t idx = row_off + static_cast<size_t>(x - radius) * 4u;
            for (size_t ki = 0; ki < kernel.size(); ++ki) {
              const float w = kernel[ki];
              r += static_cast<float>(src[idx]) * w;
              g += static_cast<float>(src[idx + 1]) * w;
              b += static_cast<float>(src[idx + 2]) * w;
              a += static_cast<float>(src[idx + 3]) * w;
              idx += 4u;
            }
          } else {
            for (int k = -radius; k <= radius; ++k) {
              const int sx = std::max(0, std::min(max_x, x + k));
              const size_t idx = row_off + static_cast<size_t>(sx) * 4u;
              const float w = kernel[static_cast<size_t>(k + radius)];
              r += static_cast<float>(src[idx]) * w;
              g += static_cast<float>(src[idx + 1]) * w;
              b += static_cast<float>(src[idx + 2]) * w;
              a += static_cast<float>(src[idx + 3]) * w;
            }
          }
          const size_t out_idx = row_off + static_cast<size_t>(x) * 4u;
          tmp[out_idx] = r;
          tmp[out_idx + 1] = g;
          tmp[out_idx + 2] = b;
          tmp[out_idx + 3] = a;
        }
      }
    });
    if (st != LOOKOUT_OK) return st;

    // Vertical pass
    st = run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
#if defined(LOOKOUT_X86_TARGET_ATTR)
      if (avx2) {
        gaussian_blur_v_avx2(tmp.data(), dst, width, height, y0, y1, kernel.data(), ksize, radius, cancel_token);
        return;
      }
#endif
      for (int32_t y = y0; y < y1; ++y) {
        if ((y & 15) == 0 && is_cancelled_fast(cancel_token)) return;
        const size_t row_off = static_cast<size_t>(y) * stride;
        const bool interior_y = y >= radius && y <= max_y - radius;
        for (int32_t x = 0; x < width; ++x) {
          float r = 0.0f, g = 0.0f, b = 0.0f, a = 0.0f;
          if (interior_y) {
            size_t idx = static_cast<size_t>(y - radius) * stride + static_cast<size_t>(x) * 4u;
            for (size_t ki = 0; ki < kernel.size(); ++ki) {
              const float w = kernel[ki];
              r += tmp[idx] * w;
              g += tmp[idx + 1] * w;
              b += tmp[idx + 2] * w;
              a += tmp[idx + 3] * w;
              idx += stride;
            }
          } else {
            for (int k = -radius; k <= radius; ++k) {
              const int sy = std::max(0, std::min(max_y, y + k));
              const size_t idx = static_cast<size_t>(sy) * stride + static_cast<size_t>(x) * 4u;
              const float w = kernel[static_cast<size_t>(k + radius)];
              r += tmp[idx] * w;
              g += tmp[idx + 1] * w;
              b += tmp[idx + 2] * w;
              a += tmp[idx + 3] * w;
            }
          }
          const size_t out_idx = row_off + static_cast<size_t>(x) * 4u;
          dst[out_idx] = static_cast<uint8_t>(std::max(0, std::min(255, static_cast<int>(r + 0.5f))));
          dst[out_idx + 1] = static_cast<uint8_t>(std::max(0, std::min(255, static_cast<int>(g + 0.5f))));
          dst[out_idx + 2] = static_cast<uint8_t>(std::max(0, std::min(255, static_cast<int>(b + 0.5f))));
          dst[out_idx + 3] = static_cast<uint8_t>(std::max(0, std::min(255, static_cast<int>(a + 0.5f))));
        }
      }
    });
    return st;
  } catch (const std::bad_alloc&) {
    set_error(ctx, "Out of memory allocating blur intermediate buffer.");
    return LOOKOUT_ERR_OUT_OF_MEMORY;
  } catch (...) {
    set_error(ctx, "Unexpected error during Gaussian blur.");
    return LOOKOUT_ERR_INTERNAL;
  }
}

LOOKOUT_API LookoutStatus lookout_alpha_over_rgba8(
    LookoutContext* ctx,
    const uint8_t* base,
    size_t base_len,
    const uint8_t* foreground,
    size_t fg_len,
    uint8_t* dst,
    size_t dst_len,
    int32_t width,
    int32_t height,
    float opacity,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!base || !foreground || !dst) {
    set_error(ctx, "base, foreground, or dst pointer is null.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(opacity)) {
    set_error(ctx, "opacity must be finite.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or buffer overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (base_len < required || fg_len < required || dst_len < required) {
    set_error(ctx, "One or more RGBA buffers are smaller than width*height*4.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(base, dst, required) || has_partial_overlap(foreground, dst, required)) {
    set_error(ctx, "base/foreground and dst buffers must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }

  const float op = clamp01_f(opacity);
  const float inv255 = 1.0f / 255.0f;
  const size_t stride = static_cast<size_t>(width) * 4u;
  const uint32_t threads = resolve_worker_count(ctx, static_cast<size_t>(width) * static_cast<size_t>(height), 131072u);

  const bool avx2 = use_avx2_fma();
  return run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
#if defined(LOOKOUT_X86_TARGET_ATTR)
    if (avx2) {
      alpha_over_avx2_rows(base, foreground, dst, width, y0, y1, op, cancel_token);
      return;
    }
#endif
    (void)avx2;
    for (int32_t y = y0; y < y1; ++y) {
      if ((y & 63) == 0 && is_cancelled_fast(cancel_token)) return;
      const size_t row = static_cast<size_t>(y) * stride;
      for (int32_t x = 0; x < width; ++x) {
        const size_t i = row + static_cast<size_t>(x) * 4u;
        const float fg_a = static_cast<float>(foreground[i + 3]) * inv255 * op;
        const float bg_a = static_cast<float>(base[i + 3]) * inv255;
        const float inv_fg_a = 1.0f - fg_a;
        const float out_a = fg_a + bg_a * inv_fg_a;
        if (out_a <= 1e-6f) {
          dst[i] = base[i];
          dst[i + 1] = base[i + 1];
          dst[i + 2] = base[i + 2];
          dst[i + 3] = base[i + 3];
        } else {
          const float inv_out_a = 1.0f / out_a;
          const float r = (static_cast<float>(foreground[i]) * fg_a + static_cast<float>(base[i]) * bg_a * inv_fg_a) * inv_out_a;
          const float g = (static_cast<float>(foreground[i + 1]) * fg_a + static_cast<float>(base[i + 1]) * bg_a * inv_fg_a) * inv_out_a;
          const float b = (static_cast<float>(foreground[i + 2]) * fg_a + static_cast<float>(base[i + 2]) * bg_a * inv_fg_a) * inv_out_a;
          dst[i] = static_cast<uint8_t>(clamp_f(std::round(r), 0.0f, 255.0f));
          dst[i + 1] = static_cast<uint8_t>(clamp_f(std::round(g), 0.0f, 255.0f));
          dst[i + 2] = static_cast<uint8_t>(clamp_f(std::round(b), 0.0f, 255.0f));
          dst[i + 3] = static_cast<uint8_t>(clamp_f(std::round(out_a * 255.0f), 0.0f, 255.0f));
        }
      }
    }
  });
}

LOOKOUT_API LookoutStatus lookout_color_grade_f32(
    LookoutContext* ctx,
    const float* src,
    size_t src_len_floats,
    float* dst,
    size_t dst_len_floats,
    int32_t width,
    int32_t height,
    const LookoutColorGradeParams* params,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!src || !dst || !params) {
    set_error(ctx, "src, dst, or params pointer is null.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(params->exposure_ev) || !std::isfinite(params->saturation) ||
      !std::isfinite(params->lift_r) || !std::isfinite(params->lift_g) || !std::isfinite(params->lift_b) ||
      !std::isfinite(params->gamma_r) || !std::isfinite(params->gamma_g) || !std::isfinite(params->gamma_b) ||
      !std::isfinite(params->gain_r) || !std::isfinite(params->gain_g) || !std::isfinite(params->gain_b) ||
      !std::isfinite(params->offset_r) || !std::isfinite(params->offset_g) || !std::isfinite(params->offset_b)) {
    set_error(ctx, "Colour grade parameters must be finite.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or buffer overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (src_len_floats < required || dst_len_floats < required) {
    set_error(ctx, "Float32 RGBA buffer smaller than width*height*4.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (required > std::numeric_limits<size_t>::max() / sizeof(float)) {
    set_error(ctx, "Float32 RGBA byte size overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (has_partial_overlap(src, dst, required * sizeof(float))) {
    set_error(ctx, "src and dst buffers must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }

  const float exp_mul = std::pow(2.0f, clamp_f(params->exposure_ev, -12.0f, 12.0f));
  const float inv_g_r = 1.0f / std::max(0.05f, params->gamma_r);
  const float inv_g_g = 1.0f / std::max(0.05f, params->gamma_g);
  const float inv_g_b = 1.0f / std::max(0.05f, params->gamma_b);
  const float sat = clamp_f(params->saturation, 0.0f, 4.0f);
  const size_t stride = static_cast<size_t>(width) * 4u;
  const uint32_t threads = resolve_worker_count(ctx, static_cast<size_t>(width) * static_cast<size_t>(height), 131072u);

  const bool avx2 = use_avx2_fma();
  return run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
#if defined(LOOKOUT_X86_TARGET_ATTR)
    if (avx2) {
      color_grade_f32_avx2_rows(src, dst, width, y0, y1, exp_mul, params, inv_g_r, inv_g_g, inv_g_b, sat, cancel_token);
      return;
    }
#endif
    (void)avx2;
    for (int32_t y = y0; y < y1; ++y) {
      if ((y & 63) == 0 && is_cancelled_fast(cancel_token)) return;
      const size_t row = static_cast<size_t>(y) * stride;
      for (int32_t x = 0; x < width; ++x) {
        const size_t i = row + static_cast<size_t>(x) * 4u;
        float r = (src[i] * exp_mul) * params->gain_r + params->lift_r * (1.0f - src[i] * exp_mul) + params->offset_r;
        float g = (src[i + 1] * exp_mul) * params->gain_g + params->lift_g * (1.0f - src[i + 1] * exp_mul) + params->offset_g;
        float b = (src[i + 2] * exp_mul) * params->gain_b + params->lift_b * (1.0f - src[i + 2] * exp_mul) + params->offset_b;

        r = r > 0.0f ? std::pow(r, inv_g_r) : 0.0f;
        g = g > 0.0f ? std::pow(g, inv_g_g) : 0.0f;
        b = b > 0.0f ? std::pow(b, inv_g_b) : 0.0f;

        if (sat != 1.0f) {
          const float l = 0.2126f * r + 0.7152f * g + 0.0722f * b;
          r = l + sat * (r - l);
          g = l + sat * (g - l);
          b = l + sat * (b - l);
        }

        dst[i] = r;
        dst[i + 1] = g;
        dst[i + 2] = b;
        dst[i + 3] = src[i + 3];
      }
    }
  });
}

LOOKOUT_API LookoutStatus lookout_audio_gain_limit_f32(
    LookoutContext* ctx,
    const float* in_left,
    const float* in_right,
    float* out_left,
    float* out_right,
    size_t frame_count,
    float sample_rate,
    const LookoutAudioGainLimitParams* params,
    LookoutAudioProcessStats* out_stats,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!in_left || !in_right || !out_left || !out_right || !params) {
    set_error(ctx, "Audio buffer or params pointer is null.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(sample_rate) || sample_rate <= 0.0f ||
      !std::isfinite(params->gain_db) || !std::isfinite(params->ceiling_dbfs) ||
      !std::isfinite(params->attack_ms) || !std::isfinite(params->release_ms)) {
    set_error(ctx, "Invalid audio sample rate or gain/ceiling/envelope parameters.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  if (frame_count > std::numeric_limits<size_t>::max() / sizeof(float)) {
    set_error(ctx, "Audio frame byte size overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  const size_t audio_bytes = frame_count * sizeof(float);
  if (has_partial_overlap(in_left, out_left, audio_bytes) ||
      has_partial_overlap(in_right, out_right, audio_bytes) ||
      has_partial_overlap(in_left, out_right, audio_bytes) ||
      has_partial_overlap(in_right, out_left, audio_bytes)) {
    set_error(ctx, "Audio input and output buffers must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  if (is_cancelled_fast(cancel_token)) {
    set_error(ctx, "Audio DSP cancelled before execution.");
    return LOOKOUT_ERR_CANCELLED;
  }

  const float gain_lin = std::pow(10.0f, clamp_f(params->gain_db, -96.0f, 36.0f) / 20.0f);
  const float ceiling_lin = std::pow(10.0f, clamp_f(params->ceiling_dbfs, -48.0f, 0.0f) / 20.0f);
  const bool use_limiter = params->enable_limiter != 0;
  const float attack_sec = std::max(0.0001f, clamp_f(params->attack_ms, 0.1f, 50.0f) * 0.001f);
  const float release_sec = std::max(0.001f, clamp_f(params->release_ms, 1.0f, 500.0f) * 0.001f);
  const float atk_coef = std::exp(-1.0f / (attack_sec * sample_rate));
  const float rel_coef = std::exp(-1.0f / (release_sec * sample_rate));

  float env_gain = 1.0f;
  float peak = 0.0f;
  uint64_t clipped = 0u;

  for (size_t i = 0; i < frame_count; ++i) {
    if ((i & 4095u) == 0u && is_cancelled_fast(cancel_token)) {
      set_error(ctx, "Audio DSP cancelled during execution.");
      return LOOKOUT_ERR_CANCELLED;
    }
    float l = in_left[i] * gain_lin;
    float r = in_right[i] * gain_lin;

    if (use_limiter) {
      const float abs_max = std::max(std::fabs(l), std::fabs(r));
      const float target = abs_max > ceiling_lin ? (ceiling_lin / abs_max) : 1.0f;
      const float coef = target < env_gain ? atk_coef : rel_coef;
      env_gain = target + coef * (env_gain - target);
      l = clamp_f(l * env_gain, -ceiling_lin, ceiling_lin);
      r = clamp_f(r * env_gain, -ceiling_lin, ceiling_lin);
    }

    const float p = std::max(std::fabs(l), std::fabs(r));
    if (p > peak) peak = p;
    if (p >= 0.9999f) ++clipped;
    out_left[i] = l;
    out_right[i] = r;
  }

  if (out_stats) {
    out_stats->peak_linear = peak;
    out_stats->peak_dbfs = peak > 1e-9f ? (20.0f * std::log10(peak)) : -180.0f;
    out_stats->clipped_samples = clipped;
    out_stats->processed_frames = static_cast<uint64_t>(frame_count);
  }
  return LOOKOUT_OK;
}

LOOKOUT_API LookoutStatus lookout_unsharp_mask_rgba8(
    LookoutContext* ctx,
    const uint8_t* src,
    size_t src_len,
    uint8_t* dst,
    size_t dst_len,
    int32_t width,
    int32_t height,
    const LookoutUnsharpParams* params,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!src || !dst || !params) {
    set_error(ctx, "src, dst, or params pointer is null.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(params->amount) || !std::isfinite(params->sigma) || !std::isfinite(params->threshold) ||
      params->sigma < 0.0f || params->threshold < 0.0f) {
    set_error(ctx, "Invalid unsharp mask parameters.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or buffer overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (src_len < required || dst_len < required) {
    set_error(ctx, "RGBA buffer smaller than width*height*4.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(src, dst, required)) {
    set_error(ctx, "src and dst buffers must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  if (is_cancelled_fast(cancel_token)) {
    set_error(ctx, "Unsharp mask cancelled before execution.");
    return LOOKOUT_ERR_CANCELLED;
  }

  try {
    std::vector<uint8_t> blurred(required);
    const LookoutStatus blur_st = lookout_gaussian_blur_rgba8(
        ctx, src, src_len, blurred.data(), required, width, height, params->sigma, cancel_token);
    if (blur_st != LOOKOUT_OK) return blur_st;

    const float amount = params->amount;
    const float thr255 = params->threshold * 255.0f;
    const size_t stride = static_cast<size_t>(width) * 4u;
    const uint32_t threads = resolve_worker_count(ctx, static_cast<size_t>(width) * static_cast<size_t>(height), 131072u);

    return run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
      for (int32_t y = y0; y < y1; ++y) {
        if ((y & 63) == 0 && is_cancelled_fast(cancel_token)) return;
        const size_t row = static_cast<size_t>(y) * stride;
        for (int32_t x = 0; x < width; ++x) {
          const size_t i = row + static_cast<size_t>(x) * 4u;
          for (int c = 0; c < 3; ++c) {
            const float s_val = static_cast<float>(src[i + c]);
            const float b_val = static_cast<float>(blurred[i + c]);
            const float diff = s_val - b_val;
            const float delta = std::fabs(diff) >= thr255 ? diff * amount : 0.0f;
            dst[i + c] = static_cast<uint8_t>(clamp_f(std::round(s_val + delta), 0.0f, 255.0f));
          }
          dst[i + 3] = src[i + 3];
        }
      }
    });
  } catch (const std::bad_alloc&) {
    set_error(ctx, "Out of memory allocating unsharp intermediate buffer.");
    return LOOKOUT_ERR_OUT_OF_MEMORY;
  } catch (...) {
    set_error(ctx, "Unexpected error during unsharp mask.");
    return LOOKOUT_ERR_INTERNAL;
  }
}

LOOKOUT_API LookoutStatus lookout_chroma_key_rgba8(
    LookoutContext* ctx,
    const uint8_t* src,
    size_t src_len,
    uint8_t* dst,
    size_t dst_len,
    int32_t width,
    int32_t height,
    const LookoutChromaKeyParams* params,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!src || !dst || !params) {
    set_error(ctx, "src, dst, or params pointer is null.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(params->key_r) || !std::isfinite(params->key_g) || !std::isfinite(params->key_b) ||
      !std::isfinite(params->similarity) || !std::isfinite(params->smoothness) || !std::isfinite(params->spill_suppression)) {
    set_error(ctx, "Chroma key parameters must be finite.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or buffer overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (src_len < required || dst_len < required) {
    set_error(ctx, "RGBA buffer smaller than width*height*4.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(src, dst, required)) {
    set_error(ctx, "src and dst buffers must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }

  const float kr = params->key_r;
  const float kg = params->key_g;
  const float kb = params->key_b;
  const float key_cb = -0.168736f * kr - 0.331264f * kg + 0.5f * kb + 128.0f;
  const float key_cr = 0.5f * kr - 0.418688f * kg - 0.081312f * kb + 128.0f;
  const float sim = std::max(0.0f, params->similarity) * 160.0f;
  const float sm = std::max(1.0f, params->smoothness * 120.0f);
  const float spill = clamp01_f(params->spill_suppression);
  const int dominant = (kg >= kr && kg >= kb) ? 1 : ((kb >= kr && kb >= kg) ? 2 : 0);

  const size_t stride = static_cast<size_t>(width) * 4u;
  const uint32_t threads = resolve_worker_count(ctx, static_cast<size_t>(width) * static_cast<size_t>(height), 131072u);

  return run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
    for (int32_t y = y0; y < y1; ++y) {
      if ((y & 63) == 0 && is_cancelled_fast(cancel_token)) return;
      const size_t row = static_cast<size_t>(y) * stride;
      for (int32_t x = 0; x < width; ++x) {
        const size_t i = row + static_cast<size_t>(x) * 4u;
        float r = static_cast<float>(src[i]);
        float g = static_cast<float>(src[i + 1]);
        float b = static_cast<float>(src[i + 2]);
        const float orig_a = static_cast<float>(src[i + 3]) / 255.0f;

        if (orig_a <= 0.0f) {
          dst[i] = src[i];
          dst[i + 1] = src[i + 1];
          dst[i + 2] = src[i + 2];
          dst[i + 3] = 0u;
          continue;
        }

        const float cb = -0.168736f * r - 0.331264f * g + 0.5f * b + 128.0f;
        const float cr = 0.5f * r - 0.418688f * g - 0.081312f * b + 128.0f;
        const float dist = std::hypot(cb - key_cb, cr - key_cr);
        float mv = clamp01_f((dist - sim) / sm);
        mv = mv * mv * (3.0f - 2.0f * mv);
        const float out_a = orig_a * mv;

        if (spill > 0.0f) {
          if (dominant == 1) {
            const float rb_avg = (r + b) * 0.5f;
            if (g > rb_avg) g -= (g - rb_avg) * spill;
          } else if (dominant == 2) {
            const float rg_avg = (r + g) * 0.5f;
            if (b > rg_avg) b -= (b - rg_avg) * spill;
          } else {
            const float gb_avg = (g + b) * 0.5f;
            if (r > gb_avg) r -= (r - gb_avg) * spill;
          }
        }

        dst[i] = static_cast<uint8_t>(clamp_f(std::round(r), 0.0f, 255.0f));
        dst[i + 1] = static_cast<uint8_t>(clamp_f(std::round(g), 0.0f, 255.0f));
        dst[i + 2] = static_cast<uint8_t>(clamp_f(std::round(b), 0.0f, 255.0f));
        dst[i + 3] = static_cast<uint8_t>(clamp_f(std::round(out_a * 255.0f), 0.0f, 255.0f));
      }
    }
  });
}

LOOKOUT_API LookoutStatus lookout_apply_lut3d_f32(
    LookoutContext* ctx,
    const float* src,
    size_t src_len_floats,
    float* dst,
    size_t dst_len_floats,
    int32_t width,
    int32_t height,
    const float* lut_rgb,
    size_t lut_len_floats,
    const LookoutLut3DParams* params,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!src || !dst || !lut_rgb || !params) {
    set_error(ctx, "src, dst, lut_rgb, or params pointer is null.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (params->lut_size < 2 || params->lut_size > 129 || !std::isfinite(params->intensity)) {
    set_error(ctx, "Invalid 3D LUT size or intensity.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  const size_t s = static_cast<size_t>(params->lut_size);
  const size_t expected_lut = s * s * s * 3u;
  if (lut_len_floats < expected_lut) {
    set_error(ctx, "3D LUT buffer smaller than lut_size^3 * 3.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or buffer overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (src_len_floats < required || dst_len_floats < required) {
    set_error(ctx, "Float32 RGBA buffer smaller than width*height*4.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(src, dst, required * sizeof(float))) {
    set_error(ctx, "src and dst buffers must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }

  const int max_idx = params->lut_size - 1;
  const float scale = static_cast<float>(max_idx);
  const float intensity = clamp01_f(params->intensity);
  const bool use_tetra = params->tetrahedral != 0;
  const size_t stride = static_cast<size_t>(width) * 4u;
  const uint32_t threads = resolve_worker_count(ctx, static_cast<size_t>(width) * static_cast<size_t>(height), 131072u);

  auto fetch_rgb = [lut_rgb, s](int ri, int gi, int bi, int ch) -> float {
    const size_t idx = (static_cast<size_t>(bi) * s * s + static_cast<size_t>(gi) * s + static_cast<size_t>(ri)) * 3u;
    return lut_rgb[idx + static_cast<size_t>(ch)];
  };

  return run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
    for (int32_t y = y0; y < y1; ++y) {
      if ((y & 63) == 0 && is_cancelled_fast(cancel_token)) return;
      const size_t row = static_cast<size_t>(y) * stride;
      for (int32_t x = 0; x < width; ++x) {
        const size_t i = row + static_cast<size_t>(x) * 4u;
        const float r_in = src[i];
        const float g_in = src[i + 1];
        const float b_in = src[i + 2];

        const float rn = clamp01_f(r_in) * scale;
        const float gn = clamp01_f(g_in) * scale;
        const float bn = clamp01_f(b_in) * scale;

        const int r0 = std::min(max_idx, static_cast<int>(rn));
        const int g0 = std::min(max_idx, static_cast<int>(gn));
        const int b0 = std::min(max_idx, static_cast<int>(bn));
        const int r1 = std::min(max_idx, r0 + 1);
        const int g1 = std::min(max_idx, g0 + 1);
        const int b1 = std::min(max_idx, b0 + 1);

        const float dr = rn - static_cast<float>(r0);
        const float dg = gn - static_cast<float>(g0);
        const float db = bn - static_cast<float>(b0);

        float out_rgb[3]{r_in, g_in, b_in};
        if (use_tetra) {
          int ra = r0, ga = g0, ba = b0, rb = r0, gb = g0, bb = b0;
          float d1 = 0.0f, d2 = 0.0f, d3 = 0.0f;
          if (dr >= dg) {
            if (dg >= db) {
              ra = r1; ga = g0; ba = b0; rb = r1; gb = g1; bb = b0; d1 = dr; d2 = dg; d3 = db;
            } else if (dr >= db) {
              ra = r1; ga = g0; ba = b0; rb = r1; gb = g0; bb = b1; d1 = dr; d2 = db; d3 = dg;
            } else {
              ra = r0; ga = g0; ba = b1; rb = r1; gb = g0; bb = b1; d1 = db; d2 = dr; d3 = dg;
            }
          } else {
            if (db >= dg) {
              ra = r0; ga = g0; ba = b1; rb = r0; gb = g1; bb = b1; d1 = db; d2 = dg; d3 = dr;
            } else if (db >= dr) {
              ra = r0; ga = g1; ba = b0; rb = r0; gb = g1; bb = b1; d1 = dg; d2 = db; d3 = dr;
            } else {
              ra = r0; ga = g1; ba = b0; rb = r1; gb = g1; bb = b0; d1 = dg; d2 = dr; d3 = db;
            }
          }
          for (int ch = 0; ch < 3; ++ch) {
            const float c000 = fetch_rgb(r0, g0, b0, ch);
            const float c111 = fetch_rgb(r1, g1, b1, ch);
            const float ca = fetch_rgb(ra, ga, ba, ch);
            const float cb = fetch_rgb(rb, gb, bb, ch);
            out_rgb[ch] = (1.0f - d1) * c000 + (d1 - d2) * ca + (d2 - d3) * cb + d3 * c111;
          }
        } else {
          for (int ch = 0; ch < 3; ++ch) {
            const float c000 = fetch_rgb(r0, g0, b0, ch);
            const float c100 = fetch_rgb(r1, g0, b0, ch);
            const float c010 = fetch_rgb(r0, g1, b0, ch);
            const float c110 = fetch_rgb(r1, g1, b0, ch);
            const float c001 = fetch_rgb(r0, g0, b1, ch);
            const float c101 = fetch_rgb(r1, g0, b1, ch);
            const float c011 = fetch_rgb(r0, g1, b1, ch);
            const float c111 = fetch_rgb(r1, g1, b1, ch);
            const float c00 = c000 + (c100 - c000) * dr;
            const float c10 = c010 + (c110 - c010) * dr;
            const float c01 = c001 + (c101 - c001) * dr;
            const float c11 = c011 + (c111 - c011) * dr;
            const float c0 = c00 + (c10 - c00) * dg;
            const float c1 = c01 + (c11 - c01) * dg;
            out_rgb[ch] = c0 + (c1 - c0) * db;
          }
        }

        dst[i] = r_in + (out_rgb[0] - r_in) * intensity;
        dst[i + 1] = g_in + (out_rgb[1] - g_in) * intensity;
        dst[i + 2] = b_in + (out_rgb[2] - b_in) * intensity;
        dst[i + 3] = src[i + 3];
      }
    }
  });
}

LOOKOUT_API LookoutStatus lookout_audio_biquad_eq_f32(
    LookoutContext* ctx,
    const float* in_left,
    const float* in_right,
    float* out_left,
    float* out_right,
    size_t frame_count,
    float sample_rate,
    const LookoutBiquadBandParams* bands,
    size_t band_count,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!in_left || !in_right || !out_left || !out_right || (!bands && band_count > 0u)) {
    set_error(ctx, "Audio buffer or EQ bands pointer is null.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(sample_rate) || sample_rate <= 0.0f) {
    set_error(ctx, "Invalid audio sample rate.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  if (frame_count > std::numeric_limits<size_t>::max() / sizeof(float)) {
    set_error(ctx, "Audio frame byte size overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  const size_t audio_bytes = frame_count * sizeof(float);
  if (has_partial_overlap(in_left, out_left, audio_bytes) ||
      has_partial_overlap(in_right, out_right, audio_bytes) ||
      has_partial_overlap(in_left, out_right, audio_bytes) ||
      has_partial_overlap(in_right, out_left, audio_bytes)) {
    set_error(ctx, "Audio input and output buffers must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  if (is_cancelled_fast(cancel_token)) {
    set_error(ctx, "Audio biquad EQ cancelled before execution.");
    return LOOKOUT_ERR_CANCELLED;
  }

  for (size_t b = 0; b < band_count; ++b) {
    if (!std::isfinite(bands[b].freq_hz) || !std::isfinite(bands[b].q) || !std::isfinite(bands[b].gain_db)) {
      set_error(ctx, "EQ band parameters must be finite.");
      return LOOKOUT_ERR_INVALID_ARGUMENT;
    }
  }

  if (out_left != in_left && audio_bytes > 0u) std::memcpy(out_left, in_left, audio_bytes);
  if (out_right != in_right && audio_bytes > 0u) std::memcpy(out_right, in_right, audio_bytes);
  if (frame_count == 0u || band_count == 0u) return LOOKOUT_OK;

  const double nyquist = static_cast<double>(sample_rate) * 0.49;
  const double two_pi = 6.28318530717958647692;

  for (size_t b = 0; b < band_count; ++b) {
    const int kind = bands[b].filter_kind;
    if (kind == 0) continue;
    if ((kind == 5 || kind == 6 || kind == 7) && std::fabs(bands[b].gain_db) < 1e-4f) {
      continue;
    }
    const double f = std::max(10.0, std::min(nyquist, static_cast<double>(bands[b].freq_hz)));
    const double safe_q = std::max(0.1, std::min(40.0, static_cast<double>(bands[b].q)));
    const double w0 = (two_pi * f) / static_cast<double>(sample_rate);
    const double cos_w0 = std::cos(w0);
    const double sin_w0 = std::sin(w0);
    const double alpha = sin_w0 / (2.0 * safe_q);
    const double A = std::pow(10.0, static_cast<double>(bands[b].gain_db) / 40.0);

    double b0 = 1.0, b1 = 0.0, b2 = 0.0, a0 = 1.0, a1 = 0.0, a2 = 0.0;
    switch (kind) {
      case 1: // highpass
        b0 = (1.0 + cos_w0) * 0.5; b1 = -(1.0 + cos_w0); b2 = (1.0 + cos_w0) * 0.5;
        a0 = 1.0 + alpha; a1 = -2.0 * cos_w0; a2 = 1.0 - alpha;
        break;
      case 2: // lowpass
        b0 = (1.0 - cos_w0) * 0.5; b1 = 1.0 - cos_w0; b2 = (1.0 - cos_w0) * 0.5;
        a0 = 1.0 + alpha; a1 = -2.0 * cos_w0; a2 = 1.0 - alpha;
        break;
      case 3: // bandpass
        b0 = alpha; b1 = 0.0; b2 = -alpha;
        a0 = 1.0 + alpha; a1 = -2.0 * cos_w0; a2 = 1.0 - alpha;
        break;
      case 4: // notch
        b0 = 1.0; b1 = -2.0 * cos_w0; b2 = 1.0;
        a0 = 1.0 + alpha; a1 = -2.0 * cos_w0; a2 = 1.0 - alpha;
        break;
      case 5: { // lowshelf
        const double sqrtA2 = 2.0 * std::sqrt(A) * alpha;
        b0 = A * (A + 1.0 - (A - 1.0) * cos_w0 + sqrtA2);
        b1 = 2.0 * A * (A - 1.0 - (A + 1.0) * cos_w0);
        b2 = A * (A + 1.0 - (A - 1.0) * cos_w0 - sqrtA2);
        a0 = A + 1.0 + (A - 1.0) * cos_w0 + sqrtA2;
        a1 = -2.0 * (A - 1.0 + (A + 1.0) * cos_w0);
        a2 = A + 1.0 + (A - 1.0) * cos_w0 - sqrtA2;
        break;
      }
      case 6: { // highshelf
        const double sqrtA2 = 2.0 * std::sqrt(A) * alpha;
        b0 = A * (A + 1.0 + (A - 1.0) * cos_w0 + sqrtA2);
        b1 = -2.0 * A * (A - 1.0 + (A + 1.0) * cos_w0);
        b2 = A * (A + 1.0 + (A - 1.0) * cos_w0 - sqrtA2);
        a0 = A + 1.0 - (A - 1.0) * cos_w0 + sqrtA2;
        a1 = 2.0 * (A - 1.0 - (A + 1.0) * cos_w0);
        a2 = A + 1.0 - (A - 1.0) * cos_w0 - sqrtA2;
        break;
      }
      case 7: // peaking
        b0 = 1.0 + alpha * A; b1 = -2.0 * cos_w0; b2 = 1.0 - alpha * A;
        a0 = 1.0 + alpha / A; a1 = -2.0 * cos_w0; a2 = 1.0 - alpha / A;
        break;
      default:
        continue;
    }

    const double inv_a0 = 1.0 / a0;
    const double cb0 = b0 * inv_a0;
    const double cb1 = b1 * inv_a0;
    const double cb2 = b2 * inv_a0;
    const double ca1 = a1 * inv_a0;
    const double ca2 = a2 * inv_a0;

    double lz1 = 0.0, lz2 = 0.0;
    double rz1 = 0.0, rz2 = 0.0;
    for (size_t i = 0; i < frame_count; ++i) {
      if ((i & 4095u) == 0u && is_cancelled_fast(cancel_token)) {
        set_error(ctx, "Audio biquad EQ cancelled during execution.");
        return LOOKOUT_ERR_CANCELLED;
      }
      const double xl = static_cast<double>(out_left[i]);
      const double yl = cb0 * xl + lz1;
      lz1 = cb1 * xl - ca1 * yl + lz2;
      lz2 = cb2 * xl - ca2 * yl;
      out_left[i] = static_cast<float>(yl);

      const double xr = static_cast<double>(out_right[i]);
      const double yr = cb0 * xr + rz1;
      rz1 = cb1 * xr - ca1 * yr + rz2;
      rz2 = cb2 * xr - ca2 * yr;
      out_right[i] = static_cast<float>(yr);
    }
  }
  return LOOKOUT_OK;
}

/* ============================================================================
 * VFX Compositor C-ABI v1 Extensions
 * ============================================================================ */

LOOKOUT_API LookoutStatus lookout_get_simd_info(LookoutContext* ctx, LookoutSimdInfo* out_info) {
  if (!out_info) return LOOKOUT_ERR_NULL_POINTER;
  out_info->simd_flags = get_cached_simd_flags();
  out_info->pool_workers = (ctx && ctx->pool) ? (ctx->pool->worker_count() + 1u) : 1u;
  out_info->active_avx2 = use_avx2_fma() ? 1u : 0u;
  out_info->reserved = 0u;
  return LOOKOUT_OK;
}

LOOKOUT_API LookoutStatus lookout_blend_rgba8(
    LookoutContext* ctx,
    const uint8_t* base,
    size_t base_len,
    const uint8_t* foreground,
    size_t fg_len,
    uint8_t* dst,
    size_t dst_len,
    int32_t width,
    int32_t height,
    int32_t blend_mode,
    float opacity,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!base || !foreground || !dst) {
    set_error(ctx, "base, foreground, or dst pointer is null.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(opacity) || blend_mode < 0 || blend_mode > 9) {
    set_error(ctx, "Invalid blend mode or non-finite opacity.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  if (blend_mode == 0) {
    return lookout_alpha_over_rgba8(ctx, base, base_len, foreground, fg_len, dst, dst_len, width, height, opacity, cancel_token);
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or buffer overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (base_len < required || fg_len < required || dst_len < required) {
    set_error(ctx, "RGBA buffer smaller than width*height*4.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(base, dst, required) || has_partial_overlap(foreground, dst, required)) {
    set_error(ctx, "Buffers must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }

  const float op = clamp01_f(opacity);
  const float inv255 = 1.0f / 255.0f;
  const size_t stride = static_cast<size_t>(width) * 4u;
  const uint32_t threads = resolve_worker_count(ctx, static_cast<size_t>(width) * static_cast<size_t>(height), 65536u);

  return run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
    for (int32_t y = y0; y < y1; ++y) {
      if ((y & 63) == 0 && is_cancelled_fast(cancel_token)) return;
      const size_t row = static_cast<size_t>(y) * stride;
      for (int32_t x = 0; x < width; ++x) {
        const size_t i = row + static_cast<size_t>(x) * 4u;
        const float bg_a = static_cast<float>(base[i + 3]) * inv255;
        const float fg_a = static_cast<float>(foreground[i + 3]) * inv255 * op;

        if (blend_mode == 9) { // under (dst over src)
          const float inv_bg_a = 1.0f - bg_a;
          const float out_a = bg_a + fg_a * inv_bg_a;
          if (out_a <= 1e-6f) {
            dst[i] = dst[i + 1] = dst[i + 2] = dst[i + 3] = 0u;
          } else {
            const float inv_oa = 1.0f / out_a;
            for (int c = 0; c < 3; ++c) {
              const float v = (base[i + c] * bg_a + foreground[i + c] * fg_a * inv_bg_a) * inv_oa;
              dst[i + c] = static_cast<uint8_t>(clamp_f(std::round(v), 0.0f, 255.0f));
            }
            dst[i + 3] = static_cast<uint8_t>(clamp_f(std::round(out_a * 255.0f), 0.0f, 255.0f));
          }
          continue;
        }

        const float out_a = fg_a + bg_a * (1.0f - fg_a);
        if (out_a <= 1e-6f) {
          dst[i] = base[i]; dst[i + 1] = base[i + 1]; dst[i + 2] = base[i + 2]; dst[i + 3] = base[i + 3];
          continue;
        }
        for (int c = 0; c < 3; ++c) {
          const float b = static_cast<float>(base[i + c]) * inv255;
          const float f = static_cast<float>(foreground[i + c]) * inv255;
          float bl = f;
          switch (blend_mode) {
            case 1: bl = std::min(1.0f, b + f); break;                          // additive
            case 2: bl = 1.0f - (1.0f - b) * (1.0f - f); break;                 // screen
            case 3: bl = b * f; break;                                          // multiply
            case 4: bl = std::fabs(b - f); break;                               // difference
            case 5: bl = b < 0.5f ? (2.0f * b * f) : (1.0f - 2.0f * (1.0f - b) * (1.0f - f)); break; // overlay
            case 6: bl = std::min(b, f); break;                                 // darken
            case 7: bl = std::max(b, f); break;                                 // lighten
            case 8: bl = std::max(0.0f, b - f); break;                          // subtract
            default: bl = f; break;
          }
          const float mix_rgb = b * (1.0f - fg_a) + (bl * bg_a + f * (1.0f - bg_a)) * fg_a;
          const float straight = mix_rgb / out_a;
          dst[i + c] = static_cast<uint8_t>(clamp_f(std::round(straight * 255.0f), 0.0f, 255.0f));
        }
        dst[i + 3] = static_cast<uint8_t>(clamp_f(std::round(out_a * 255.0f), 0.0f, 255.0f));
      }
    }
  });
}

LOOKOUT_API LookoutStatus lookout_matte_morphology_rgba8(
    LookoutContext* ctx,
    const uint8_t* src,
    size_t src_len,
    uint8_t* dst,
    size_t dst_len,
    int32_t width,
    int32_t height,
    const LookoutMatteMorphParams* params,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!src || !dst || !params) {
    set_error(ctx, "src, dst, or params pointer is null.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(params->feather_sigma) || params->feather_sigma < 0.0f) {
    set_error(ctx, "feather_sigma must be finite and non-negative.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or buffer overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (src_len < required || dst_len < required) {
    set_error(ctx, "RGBA buffer smaller than width*height*4.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(src, dst, required)) {
    set_error(ctx, "src and dst must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }

  try {
    const int rad = std::max(-16, std::min(16, params->radius_px));
    const size_t pixels = static_cast<size_t>(width) * static_cast<size_t>(height);
    std::vector<uint8_t> alpha_work(pixels);
    for (size_t p = 0; p < pixels; ++p) alpha_work[p] = src[p * 4u + 3u];

    if (rad != 0) {
      const bool dilate = rad > 0;
      const int r = std::abs(rad);
      std::vector<uint8_t> alpha_h(pixels);
      const uint32_t threads = resolve_worker_count(ctx, pixels, 32768u);

      LookoutStatus st = run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
        for (int32_t y = y0; y < y1; ++y) {
          if ((y & 31) == 0 && is_cancelled_fast(cancel_token)) return;
          const size_t row = static_cast<size_t>(y) * static_cast<size_t>(width);
          for (int32_t x = 0; x < width; ++x) {
            uint8_t best = alpha_work[row + static_cast<size_t>(x)];
            const int x0 = std::max(0, x - r);
            const int x1 = std::min(width - 1, x + r);
            for (int sx = x0; sx <= x1; ++sx) {
              const uint8_t v = alpha_work[row + static_cast<size_t>(sx)];
              best = dilate ? std::max(best, v) : std::min(best, v);
            }
            alpha_h[row + static_cast<size_t>(x)] = best;
          }
        }
      });
      if (st != LOOKOUT_OK) return st;

      st = run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
        for (int32_t y = y0; y < y1; ++y) {
          if ((y & 31) == 0 && is_cancelled_fast(cancel_token)) return;
          const int sy0 = std::max(0, y - r);
          const int sy1 = std::min(height - 1, y + r);
          for (int32_t x = 0; x < width; ++x) {
            uint8_t best = alpha_h[static_cast<size_t>(y) * static_cast<size_t>(width) + static_cast<size_t>(x)];
            for (int sy = sy0; sy <= sy1; ++sy) {
              const uint8_t v = alpha_h[static_cast<size_t>(sy) * static_cast<size_t>(width) + static_cast<size_t>(x)];
              best = dilate ? std::max(best, v) : std::min(best, v);
            }
            alpha_work[static_cast<size_t>(y) * static_cast<size_t>(width) + static_cast<size_t>(x)] = best;
          }
        }
      });
      if (st != LOOKOUT_OK) return st;
    }

    if (params->feather_sigma > 0.1f) {
      const std::vector<float> kernel = build_gaussian_kernel_1d(params->feather_sigma);
      const int kr = static_cast<int>((kernel.size() - 1u) >> 1);
      std::vector<float> tmp_a(pixels, 0.0f);
      const uint32_t threads = resolve_worker_count(ctx, pixels, 32768u);

      LookoutStatus st = run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
        for (int32_t y = y0; y < y1; ++y) {
          const size_t row = static_cast<size_t>(y) * static_cast<size_t>(width);
          for (int32_t x = 0; x < width; ++x) {
            float sum = 0.0f;
            for (int k = -kr; k <= kr; ++k) {
              const int sx = std::max(0, std::min(width - 1, x + k));
              sum += static_cast<float>(alpha_work[row + static_cast<size_t>(sx)]) * kernel[static_cast<size_t>(k + kr)];
            }
            tmp_a[row + static_cast<size_t>(x)] = sum;
          }
        }
      });
      if (st != LOOKOUT_OK) return st;

      st = run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
        for (int32_t y = y0; y < y1; ++y) {
          for (int32_t x = 0; x < width; ++x) {
            float sum = 0.0f;
            for (int k = -kr; k <= kr; ++k) {
              const int sy = std::max(0, std::min(height - 1, y + k));
              sum += tmp_a[static_cast<size_t>(sy) * static_cast<size_t>(width) + static_cast<size_t>(x)] * kernel[static_cast<size_t>(k + kr)];
            }
            alpha_work[static_cast<size_t>(y) * static_cast<size_t>(width) + static_cast<size_t>(x)] =
                static_cast<uint8_t>(clamp_f(std::round(sum), 0.0f, 255.0f));
          }
        }
      });
      if (st != LOOKOUT_OK) return st;
    }

    if (dst != src) std::memcpy(dst, src, required);
    for (size_t p = 0; p < pixels; ++p) dst[p * 4u + 3u] = alpha_work[p];
    return LOOKOUT_OK;
  } catch (const std::bad_alloc&) {
    set_error(ctx, "Out of memory during matte morphology.");
    return LOOKOUT_ERR_OUT_OF_MEMORY;
  } catch (...) {
    set_error(ctx, "Unexpected error during matte morphology.");
    return LOOKOUT_ERR_INTERNAL;
  }
}

LOOKOUT_API LookoutStatus lookout_z_defocus_rgba8(
    LookoutContext* ctx,
    const uint8_t* src,
    size_t src_len,
    const float* depth_buf,
    size_t depth_len,
    uint8_t* dst,
    size_t dst_len,
    int32_t width,
    int32_t height,
    const LookoutZDefocusParams* params,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!src || !depth_buf || !dst || !params) {
    set_error(ctx, "Null pointer argument for z-defocus.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(params->focal_depth) || !std::isfinite(params->focal_range) || !std::isfinite(params->max_radius) ||
      params->max_radius < 0.0f || params->focal_range < 0.0f) {
    set_error(ctx, "Invalid z-defocus parameters.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or buffer overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  const size_t pixels = static_cast<size_t>(width) * static_cast<size_t>(height);
  if (src_len < required || dst_len < required || depth_len < pixels) {
    set_error(ctx, "Buffer too small for z-defocus.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(src, dst, required)) {
    set_error(ctx, "src and dst must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }

  try {
    std::vector<uint8_t> src_copy;
    const uint8_t* read_ptr = src;
    if (src == dst) {
      src_copy.assign(src, src + required);
      read_ptr = src_copy.data();
    }

    const float max_r = std::min(16.0f, params->max_radius);
    const float f_range = std::max(1e-4f, params->focal_range);
    const float f_depth = params->focal_depth;
    const int blades = params->bokeh_blades >= 5 ? params->bokeh_blades : 0;
    const float blade_angle = blades > 0 ? (6.2831853f / static_cast<float>(blades)) : 0.0f;
    const uint32_t threads = resolve_worker_count(ctx, pixels, 8192u);

    return run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
      for (int32_t y = y0; y < y1; ++y) {
        if ((y & 15) == 0 && is_cancelled_fast(cancel_token)) return;
        for (int32_t x = 0; x < width; ++x) {
          const size_t p = static_cast<size_t>(y) * static_cast<size_t>(width) + static_cast<size_t>(x);
          const float d = depth_buf[p];
          const float coc_norm = clamp01_f((std::fabs(d - f_depth) - f_range * 0.25f) / f_range);
          const float radius = coc_norm * max_r;
          const size_t oidx = p * 4u;
          if (radius < 0.6f) {
            dst[oidx] = read_ptr[oidx];
            dst[oidx + 1] = read_ptr[oidx + 1];
            dst[oidx + 2] = read_ptr[oidx + 2];
            dst[oidx + 3] = read_ptr[oidx + 3];
            continue;
          }
          const int ir = static_cast<int>(std::ceil(radius));
          const int step = ir > 6 ? 2 : 1;
          float sr = 0.0f, sg = 0.0f, sb = 0.0f, sa = 0.0f, wsum = 0.0f;
          for (int dy = -ir; dy <= ir; dy += step) {
            const int sy = std::max(0, std::min(height - 1, y + dy));
            for (int dx = -ir; dx <= ir; dx += step) {
              const float dist = std::hypot(static_cast<float>(dx), static_cast<float>(dy));
              float limit = radius;
              if (blades > 0 && dist > 1e-4f) {
                const float ang = std::atan2(static_cast<float>(dy), static_cast<float>(dx));
                const float sector = std::fmod(ang + 6.2831853f, blade_angle) - blade_angle * 0.5f;
                limit = radius * std::cos(blade_angle * 0.5f) / std::max(0.2f, std::cos(sector));
              }
              if (dist > limit) continue;
              const int sx = std::max(0, std::min(width - 1, x + dx));
              const size_t sp = (static_cast<size_t>(sy) * static_cast<size_t>(width) + static_cast<size_t>(sx)) * 4u;
              const float w = 1.0f;
              sr += static_cast<float>(read_ptr[sp]) * w;
              sg += static_cast<float>(read_ptr[sp + 1]) * w;
              sb += static_cast<float>(read_ptr[sp + 2]) * w;
              sa += static_cast<float>(read_ptr[sp + 3]) * w;
              wsum += w;
            }
          }
          const float inv_w = wsum > 0.0f ? 1.0f / wsum : 1.0f;
          dst[oidx] = static_cast<uint8_t>(clamp_f(std::round(sr * inv_w), 0.0f, 255.0f));
          dst[oidx + 1] = static_cast<uint8_t>(clamp_f(std::round(sg * inv_w), 0.0f, 255.0f));
          dst[oidx + 2] = static_cast<uint8_t>(clamp_f(std::round(sb * inv_w), 0.0f, 255.0f));
          dst[oidx + 3] = static_cast<uint8_t>(clamp_f(std::round(sa * inv_w), 0.0f, 255.0f));
        }
      }
    });
  } catch (const std::bad_alloc&) {
    set_error(ctx, "Out of memory during z-defocus.");
    return LOOKOUT_ERR_OUT_OF_MEMORY;
  }
}

LOOKOUT_API LookoutStatus lookout_relight_f32(
    LookoutContext* ctx,
    const float* albedo_rgba,
    size_t albedo_len,
    const float* normal_rgba,
    size_t normal_len,
    const float* position_rgba,
    size_t position_len,
    float* dst_rgba,
    size_t dst_len,
    int32_t width,
    int32_t height,
    const LookoutRelightParams* params,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!albedo_rgba || !normal_rgba || !position_rgba || !dst_rgba || !params) {
    set_error(ctx, "Null pointer argument for relight.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (albedo_len < required || normal_len < required || position_len < required || dst_len < required) {
    set_error(ctx, "Float32 RGBA buffer too small for relight.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(albedo_rgba, dst_rgba, required * sizeof(float))) {
    set_error(ctx, "albedo and dst buffers must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  const float lx = params->light_x, ly = params->light_y, lz = params->light_z;
  const float cr = params->color_r, cg = params->color_g, cb = params->color_b;
  const float intensity = std::max(0.0f, params->intensity);
  const float ambient = std::max(0.0f, params->ambient);
  const float shininess = std::max(1.0f, params->shininess);
  const float spec_s = std::max(0.0f, params->specular_strength);
  const float atten = std::max(0.0f, params->attenuation);
  const size_t stride = static_cast<size_t>(width) * 4u;
  const uint32_t threads = resolve_worker_count(ctx, static_cast<size_t>(width) * static_cast<size_t>(height), 65536u);

  return run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
    for (int32_t y = y0; y < y1; ++y) {
      if ((y & 63) == 0 && is_cancelled_fast(cancel_token)) return;
      const size_t row = static_cast<size_t>(y) * stride;
      for (int32_t x = 0; x < width; ++x) {
        const size_t i = row + static_cast<size_t>(x) * 4u;
        float nx = normal_rgba[i], ny = normal_rgba[i + 1], nz = normal_rgba[i + 2];
        const float nlen = std::sqrt(nx * nx + ny * ny + nz * nz);
        if (nlen > 1e-6f) { nx /= nlen; ny /= nlen; nz /= nlen; } else { nx = 0.0f; ny = 0.0f; nz = 1.0f; }
        float dx = lx - position_rgba[i];
        float dy = ly - position_rgba[i + 1];
        float dz = lz - position_rgba[i + 2];
        const float dist = std::sqrt(dx * dx + dy * dy + dz * dz);
        const float inv_d = dist > 1e-6f ? 1.0f / dist : 1.0f;
        dx *= inv_d; dy *= inv_d; dz *= inv_d;
        const float falloff = 1.0f / (1.0f + atten * dist * dist);
        const float ndl = std::max(0.0f, nx * dx + ny * dy + nz * dz);
        // View vector assumed +Z camera axis
        float hx = dx, hy = dy, hz = dz + 1.0f;
        const float hlen = std::sqrt(hx * hx + hy * hy + hz * hz);
        if (hlen > 1e-6f) { hx /= hlen; hy /= hlen; hz /= hlen; }
        const float spec = ndl > 0.0f ? (std::pow(std::max(0.0f, nx * hx + ny * hy + nz * hz), shininess) * spec_s) : 0.0f;
        const float diff = ndl * intensity * falloff;
        const float sp = spec * intensity * falloff;
        dst_rgba[i] = albedo_rgba[i] * (ambient + cr * diff) + cr * sp;
        dst_rgba[i + 1] = albedo_rgba[i + 1] * (ambient + cg * diff) + cg * sp;
        dst_rgba[i + 2] = albedo_rgba[i + 2] * (ambient + cb * diff) + cb * sp;
        dst_rgba[i + 3] = albedo_rgba[i + 3];
      }
    }
  });
}

LOOKOUT_API LookoutStatus lookout_lens_distort_rgba8(
    LookoutContext* ctx,
    const uint8_t* src,
    size_t src_len,
    uint8_t* dst,
    size_t dst_len,
    int32_t width,
    int32_t height,
    const LookoutLensDistortParams* params,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!src || !dst || !params) {
    set_error(ctx, "Null pointer argument for lens distort.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(params->k1) || !std::isfinite(params->k2) ||
      !std::isfinite(params->center_x) || !std::isfinite(params->center_y) || !std::isfinite(params->scale)) {
    set_error(ctx, "Lens distort params must be finite.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (src_len < required || dst_len < required) {
    set_error(ctx, "RGBA buffer too small for lens distort.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(src, dst, required)) {
    set_error(ctx, "src and dst must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }

  try {
    std::vector<uint8_t> src_copy;
    const uint8_t* read_ptr = src;
    if (src == dst) {
      src_copy.assign(src, src + required);
      read_ptr = src_copy.data();
    }
    const float cx = params->center_x * static_cast<float>(width);
    const float cy = params->center_y * static_cast<float>(height);
    const float norm = 1.0f / std::max(1.0f, static_cast<float>(std::min(width, height)) * 0.5f);
    const float scale = std::max(0.2f, std::min(4.0f, params->scale));
    const float k1 = params->k1;
    const float k2 = params->k2;
    const size_t stride = static_cast<size_t>(width) * 4u;
    const uint32_t threads = resolve_worker_count(ctx, static_cast<size_t>(width) * static_cast<size_t>(height), 65536u);

    return run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
      for (int32_t y = y0; y < y1; ++y) {
        if ((y & 31) == 0 && is_cancelled_fast(cancel_token)) return;
        const float dy = (static_cast<float>(y) - cy) * norm / scale;
        const size_t row = static_cast<size_t>(y) * stride;
        for (int32_t x = 0; x < width; ++x) {
          const float dx = (static_cast<float>(x) - cx) * norm / scale;
          const float r2 = dx * dx + dy * dy;
          const float radial = 1.0f + k1 * r2 + k2 * r2 * r2;
          const float sx = cx + (dx * radial) / norm;
          const float sy = cy + (dy * radial) / norm;
          const size_t oi = row + static_cast<size_t>(x) * 4u;
          if (sx < 0.0f || sx > static_cast<float>(width - 1) || sy < 0.0f || sy > static_cast<float>(height - 1)) {
            dst[oi] = dst[oi + 1] = dst[oi + 2] = dst[oi + 3] = 0u;
            continue;
          }
          const int x0 = static_cast<int>(sx);
          const int y0s = static_cast<int>(sy);
          const int x1 = std::min(width - 1, x0 + 1);
          const int y1s = std::min(height - 1, y0s + 1);
          const float fx = sx - static_cast<float>(x0);
          const float fy = sy - static_cast<float>(y0s);
          const float w00 = (1.0f - fx) * (1.0f - fy);
          const float w10 = fx * (1.0f - fy);
          const float w01 = (1.0f - fx) * fy;
          const float w11 = fx * fy;
          const size_t i00 = static_cast<size_t>(y0s) * stride + static_cast<size_t>(x0) * 4u;
          const size_t i10 = static_cast<size_t>(y0s) * stride + static_cast<size_t>(x1) * 4u;
          const size_t i01 = static_cast<size_t>(y1s) * stride + static_cast<size_t>(x0) * 4u;
          const size_t i11 = static_cast<size_t>(y1s) * stride + static_cast<size_t>(x1) * 4u;
          for (int c = 0; c < 4; ++c) {
            const float v = read_ptr[i00 + c] * w00 + read_ptr[i10 + c] * w10 + read_ptr[i01 + c] * w01 + read_ptr[i11 + c] * w11;
            dst[oi + c] = static_cast<uint8_t>(clamp_f(std::round(v), 0.0f, 255.0f));
          }
        }
      }
    });
  } catch (const std::bad_alloc&) {
    set_error(ctx, "Out of memory during lens distort.");
    return LOOKOUT_ERR_OUT_OF_MEMORY;
  }
}

LOOKOUT_API LookoutStatus lookout_ibk_key_rgba8(
    LookoutContext* ctx,
    const uint8_t* src,
    size_t src_len,
    uint8_t* dst,
    size_t dst_len,
    int32_t width,
    int32_t height,
    const LookoutIbkKeyParams* params,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!src || !dst || !params) {
    set_error(ctx, "Null pointer argument for IBK key.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (!std::isfinite(params->low_clip) || !std::isfinite(params->high_clip) ||
      !std::isfinite(params->despill) || !std::isfinite(params->edge_gamma)) {
    set_error(ctx, "IBK key params must be finite.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  size_t required = 0;
  if (!checked_rgba_elements(width, height, &required)) {
    set_error(ctx, "Invalid dimensions or overflow.");
    return LOOKOUT_ERR_INTEGER_OVERFLOW;
  }
  if (src_len < required || dst_len < required) {
    set_error(ctx, "RGBA buffer too small for IBK key.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (has_partial_overlap(src, dst, required)) {
    set_error(ctx, "src and dst must not partially overlap.");
    return LOOKOUT_ERR_INVALID_ARGUMENT;
  }
  const bool blue_screen = params->screen_mode != 0;
  const float low = clamp01_f(params->low_clip);
  const float high = std::max(low + 1e-4f, clamp01_f(params->high_clip));
  const float inv_span = 1.0f / (high - low);
  const float despill = clamp01_f(params->despill);
  const float inv_gamma = 1.0f / std::max(0.1f, params->edge_gamma);
  const float inv255 = 1.0f / 255.0f;
  const size_t stride = static_cast<size_t>(width) * 4u;
  const uint32_t threads = resolve_worker_count(ctx, static_cast<size_t>(width) * static_cast<size_t>(height), 131072u);

  return run_striped(ctx, height, threads, cancel_token, [&](int32_t y0, int32_t y1) {
    for (int32_t y = y0; y < y1; ++y) {
      if ((y & 63) == 0 && is_cancelled_fast(cancel_token)) return;
      const size_t row = static_cast<size_t>(y) * stride;
      for (int32_t x = 0; x < width; ++x) {
        const size_t i = row + static_cast<size_t>(x) * 4u;
        float r = static_cast<float>(src[i]) * inv255;
        float g = static_cast<float>(src[i + 1]) * inv255;
        float b = static_cast<float>(src[i + 2]) * inv255;
        const float orig_a = static_cast<float>(src[i + 3]) * inv255;
        // Color-difference matte: 1 - (screen - max(other1, other2))
        const float key_diff = blue_screen ? (b - std::max(r, g)) : (g - std::max(r, b));
        float alpha = 1.0f - clamp01_f((key_diff - low) * inv_span);
        alpha = std::pow(clamp01_f(alpha), inv_gamma) * orig_a;
        if (despill > 0.0f) {
          if (blue_screen) {
            const float limit = std::max(r, g);
            if (b > limit) b -= (b - limit) * despill;
          } else {
            const float limit = std::max(r, b);
            if (g > limit) g -= (g - limit) * despill;
          }
        }
        dst[i] = static_cast<uint8_t>(clamp_f(std::round(r * 255.0f), 0.0f, 255.0f));
        dst[i + 1] = static_cast<uint8_t>(clamp_f(std::round(g * 255.0f), 0.0f, 255.0f));
        dst[i + 2] = static_cast<uint8_t>(clamp_f(std::round(b * 255.0f), 0.0f, 255.0f));
        dst[i + 3] = static_cast<uint8_t>(clamp_f(std::round(alpha * 255.0f), 0.0f, 255.0f));
      }
    }
  });
}

LOOKOUT_API LookoutStatus lookout_deep_flatten_f32(
    LookoutContext* ctx,
    const uint32_t* pixel_offsets,
    size_t offsets_len,
    const float* sample_depths,
    const float* sample_rgba,
    size_t sample_count,
    float* dst_rgba,
    size_t dst_len_floats,
    size_t pixel_count,
    LookoutCancelToken* cancel_token
) {
  clear_error(ctx);
  if (!pixel_offsets || !dst_rgba || (sample_count > 0 && (!sample_depths || !sample_rgba))) {
    set_error(ctx, "Null pointer argument for deep flatten.");
    return LOOKOUT_ERR_NULL_POINTER;
  }
  if (offsets_len < pixel_count + 1u || dst_len_floats < pixel_count * 4u) {
    set_error(ctx, "Buffer too small for deep flatten.");
    return LOOKOUT_ERR_BUFFER_TOO_SMALL;
  }
  if (is_cancelled_fast(cancel_token)) {
    set_error(ctx, "Deep flatten cancelled before start.");
    return LOOKOUT_ERR_CANCELLED;
  }

  for (size_t p = 0; p < pixel_count; ++p) {
    if ((p & 4095u) == 0u && is_cancelled_fast(cancel_token)) {
      set_error(ctx, "Deep flatten cancelled during execution.");
      return LOOKOUT_ERR_CANCELLED;
    }
    const uint32_t start = pixel_offsets[p];
    const uint32_t end = pixel_offsets[p + 1u];
    if (start > end || end > sample_count) {
      set_error(ctx, "Deep pixel offset out of range.");
      return LOOKOUT_ERR_INVALID_ARGUMENT;
    }
    const size_t n = static_cast<size_t>(end - start);
    if (n == 0u) {
      dst_rgba[p * 4u] = dst_rgba[p * 4u + 1u] = dst_rgba[p * 4u + 2u] = dst_rgba[p * 4u + 3u] = 0.0f;
      continue;
    }
    // Sort indices front-to-back (small stack buffer for typical 1..16 samples)
    uint32_t stack_idx[16];
    std::vector<uint32_t> heap_idx;
    uint32_t* order = stack_idx;
    if (n > 16u) {
      heap_idx.resize(n);
      order = heap_idx.data();
    }
    for (size_t k = 0; k < n; ++k) order[k] = start + static_cast<uint32_t>(k);
    std::sort(order, order + n, [sample_depths](uint32_t a, uint32_t b) {
      return sample_depths[a] < sample_depths[b];
    });
    float r = 0.0f, g = 0.0f, b = 0.0f, a = 0.0f;
    for (size_t k = 0; k < n; ++k) {
      const float rem = 1.0f - a;
      if (rem <= 1e-6f) break;
      const size_t si = static_cast<size_t>(order[k]) * 4u;
      r += sample_rgba[si] * rem;
      g += sample_rgba[si + 1u] * rem;
      b += sample_rgba[si + 2u] * rem;
      a += clamp01_f(sample_rgba[si + 3u]) * rem;
    }
    dst_rgba[p * 4u] = r;
    dst_rgba[p * 4u + 1u] = g;
    dst_rgba[p * 4u + 2u] = b;
    dst_rgba[p * 4u + 3u] = clamp01_f(a);
  }
  return LOOKOUT_OK;
}

} // extern "C"
