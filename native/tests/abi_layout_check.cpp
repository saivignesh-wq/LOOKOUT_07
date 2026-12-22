#include "lookout_c_api.h"

#include <atomic>
#include <cassert>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <thread>
#include <vector>

// Compile-time ABI layout verification matching src-tauri/src/native_ffi.rs #[repr(C)]
static_assert(sizeof(LookoutAbiInfo) == 24, "LookoutAbiInfo must be 24 bytes");
static_assert(offsetof(LookoutAbiInfo, abi_version) == 0, "abi_version offset");
static_assert(offsetof(LookoutAbiInfo, version_major) == 4, "version_major offset");
static_assert(offsetof(LookoutAbiInfo, version_minor) == 8, "version_minor offset");
static_assert(offsetof(LookoutAbiInfo, version_patch) == 12, "version_patch offset");
static_assert(offsetof(LookoutAbiInfo, hardware_threads) == 16, "hardware_threads offset");
static_assert(offsetof(LookoutAbiInfo, reserved) == 20, "reserved offset");

static_assert(sizeof(LookoutColorGradeParams) == 56, "LookoutColorGradeParams must be 56 bytes");
static_assert(offsetof(LookoutColorGradeParams, exposure_ev) == 0, "exposure_ev offset");
static_assert(offsetof(LookoutColorGradeParams, lift_r) == 4, "lift_r offset");
static_assert(offsetof(LookoutColorGradeParams, gamma_r) == 16, "gamma_r offset");
static_assert(offsetof(LookoutColorGradeParams, gain_r) == 28, "gain_r offset");
static_assert(offsetof(LookoutColorGradeParams, offset_r) == 40, "offset_r offset");
static_assert(offsetof(LookoutColorGradeParams, saturation) == 52, "saturation offset");

static_assert(sizeof(LookoutAudioGainLimitParams) == 20, "LookoutAudioGainLimitParams must be 20 bytes");
static_assert(offsetof(LookoutAudioGainLimitParams, gain_db) == 0, "gain_db offset");
static_assert(offsetof(LookoutAudioGainLimitParams, ceiling_dbfs) == 4, "ceiling_dbfs offset");
static_assert(offsetof(LookoutAudioGainLimitParams, attack_ms) == 8, "attack_ms offset");
static_assert(offsetof(LookoutAudioGainLimitParams, release_ms) == 12, "release_ms offset");
static_assert(offsetof(LookoutAudioGainLimitParams, enable_limiter) == 16, "enable_limiter offset");

static_assert(sizeof(LookoutAudioProcessStats) == 24, "LookoutAudioProcessStats must be 24 bytes");
static_assert(offsetof(LookoutAudioProcessStats, peak_linear) == 0, "peak_linear offset");
static_assert(offsetof(LookoutAudioProcessStats, peak_dbfs) == 4, "peak_dbfs offset");
static_assert(offsetof(LookoutAudioProcessStats, clipped_samples) == 8, "clipped_samples offset");
static_assert(offsetof(LookoutAudioProcessStats, processed_frames) == 16, "processed_frames offset");

static_assert(sizeof(LookoutUnsharpParams) == 12, "LookoutUnsharpParams must be 12 bytes");
static_assert(sizeof(LookoutChromaKeyParams) == 24, "LookoutChromaKeyParams must be 24 bytes");
static_assert(sizeof(LookoutLut3DParams) == 12, "LookoutLut3DParams must be 12 bytes");
static_assert(sizeof(LookoutBiquadBandParams) == 16, "LookoutBiquadBandParams must be 16 bytes");

int main() {
  LookoutAbiInfo info{};
  assert(lookout_get_abi_info(nullptr) == LOOKOUT_ERR_NULL_POINTER);
  assert(lookout_get_abi_info(&info) == LOOKOUT_OK);
  assert(info.abi_version == LOOKOUT_NATIVE_ABI_VERSION);
  assert(info.version_major == 1 && info.version_minor == 0 && info.version_patch == 0);
  assert(info.hardware_threads >= 1);

  LookoutContext* ctx = lookout_create_context(4);
  assert(ctx != nullptr);
  assert(lookout_get_context_max_threads(ctx) == 4);

  // Null pointer checks across all 4 ops
  uint8_t dummy[16]{};
  float fdummy[16]{};
  LookoutColorGradeParams gp{};
  gp.gamma_r = gp.gamma_g = gp.gamma_b = 1.0f;
  gp.gain_r = gp.gain_g = gp.gain_b = 1.0f;
  gp.saturation = 1.0f;
  LookoutAudioGainLimitParams ap{0.0f, -1.0f, 1.0f, 80.0f, 1};
  LookoutAudioProcessStats stats{};

  assert(lookout_gaussian_blur_rgba8(ctx, nullptr, 16, dummy, 16, 2, 2, 1.0f, nullptr) == LOOKOUT_ERR_NULL_POINTER);
  assert(lookout_alpha_over_rgba8(ctx, nullptr, 16, dummy, 16, dummy, 16, 2, 2, 0.5f, nullptr) == LOOKOUT_ERR_NULL_POINTER);
  assert(lookout_color_grade_f32(ctx, fdummy, 16, fdummy, 16, 2, 2, nullptr, nullptr) == LOOKOUT_ERR_NULL_POINTER);
  assert(lookout_audio_gain_limit_f32(ctx, nullptr, fdummy, fdummy, fdummy, 16, 48000.0f, &ap, &stats, nullptr) == LOOKOUT_ERR_NULL_POINTER);

  // Non-finite parameter checks across all 4 ops
  assert(lookout_gaussian_blur_rgba8(ctx, dummy, 16, dummy, 16, 2, 2, NAN, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
  assert(lookout_alpha_over_rgba8(ctx, dummy, 16, dummy, 16, dummy, 16, 2, 2, INFINITY, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
  {
    LookoutColorGradeParams bad_lift = gp; bad_lift.lift_r = NAN;
    assert(lookout_color_grade_f32(ctx, fdummy, 16, fdummy, 16, 2, 2, &bad_lift, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
    LookoutColorGradeParams bad_gain = gp; bad_gain.gain_g = INFINITY;
    assert(lookout_color_grade_f32(ctx, fdummy, 16, fdummy, 16, 2, 2, &bad_gain, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
    LookoutColorGradeParams bad_off = gp; bad_off.offset_b = -INFINITY;
    assert(lookout_color_grade_f32(ctx, fdummy, 16, fdummy, 16, 2, 2, &bad_off, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
  }
  {
    LookoutAudioGainLimitParams bad_atk = ap; bad_atk.attack_ms = NAN;
    assert(lookout_audio_gain_limit_f32(ctx, fdummy, fdummy, fdummy, fdummy, 16, 48000.0f, &bad_atk, &stats, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
    LookoutAudioGainLimitParams bad_rel = ap; bad_rel.release_ms = INFINITY;
    assert(lookout_audio_gain_limit_f32(ctx, fdummy, fdummy, fdummy, fdummy, 16, 48000.0f, &bad_rel, &stats, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
  }

  // Partial overlap rejection + valid in-place execution
  {
    std::vector<uint8_t> buf(32, 120u);
    assert(lookout_gaussian_blur_rgba8(ctx, buf.data(), 16, buf.data() + 4, 16, 2, 2, 1.0f, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
    assert(lookout_alpha_over_rgba8(ctx, buf.data(), 16, buf.data() + 16, 16, buf.data() + 4, 16, 2, 2, 0.5f, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
    assert(lookout_gaussian_blur_rgba8(ctx, buf.data(), 16, buf.data(), 16, 2, 2, 1.0f, nullptr) == LOOKOUT_OK);

    std::vector<float> fbuf(32, 0.25f);
    assert(lookout_color_grade_f32(ctx, fbuf.data(), 16, fbuf.data() + 4, 16, 2, 2, &gp, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
    assert(lookout_color_grade_f32(ctx, fbuf.data(), 16, fbuf.data(), 16, 2, 2, &gp, nullptr) == LOOKOUT_OK);
    assert(lookout_audio_gain_limit_f32(ctx, fbuf.data(), fbuf.data() + 16, fbuf.data() + 4, fbuf.data() + 16, 8, 48000.0f, &ap, &stats, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
    assert(lookout_audio_gain_limit_f32(ctx, fbuf.data(), fbuf.data() + 16, fbuf.data(), fbuf.data() + 16, 8, 48000.0f, &ap, &stats, nullptr) == LOOKOUT_OK);
  }

  // Dimension overflow / buffer-too-small / negative dimension checks
  assert(lookout_gaussian_blur_rgba8(ctx, dummy, 16, dummy, 16, -1, 4, 1.0f, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);
  const LookoutStatus huge_st = lookout_gaussian_blur_rgba8(ctx, dummy, 16, dummy, 16, 0x7fffffff, 0x7fffffff, 1.0f, nullptr);
  assert(sizeof(size_t) <= 4 ? huge_st == LOOKOUT_ERR_INTEGER_OVERFLOW : huge_st == LOOKOUT_ERR_BUFFER_TOO_SMALL);
  assert(lookout_alpha_over_rgba8(ctx, dummy, 16, dummy, 16, dummy, 16, 1024, 1024, 1.0f, nullptr) == LOOKOUT_ERR_BUFFER_TOO_SMALL);
  assert(lookout_color_grade_f32(ctx, fdummy, 16, fdummy, 16, 1024, 1024, &gp, nullptr) == LOOKOUT_ERR_BUFFER_TOO_SMALL);

  // Scratch shrink transition: 4K -> 480p must stay clean and deterministic
  {
    const int32_t w4k = 3840, h4k = 2160;
    std::vector<uint8_t> src4k(static_cast<size_t>(w4k) * h4k * 4u, 128u);
    std::vector<uint8_t> dst4k(src4k.size());
    assert(lookout_gaussian_blur_rgba8(ctx, src4k.data(), src4k.size(), dst4k.data(), dst4k.size(), w4k, h4k, 1.5f, nullptr) == LOOKOUT_OK);
    const int32_t ws = 640, hs = 480;
    std::vector<uint8_t> src_s(static_cast<size_t>(ws) * hs * 4u, 96u);
    std::vector<uint8_t> dst_s(src_s.size());
    assert(lookout_gaussian_blur_rgba8(ctx, src_s.data(), src_s.size(), dst_s.data(), dst_s.size(), ws, hs, 1.5f, nullptr) == LOOKOUT_OK);
    assert(dst_s[0] == 96u && dst_s[dst_s.size() - 1] == 96u);
  }

  // Concurrent cancellation race stress test (shared context + scratch_mutex contention + reset cycles)
  {
    const int32_t w = 640, h = 480;
    std::vector<uint8_t> src(static_cast<size_t>(w) * h * 4u, 180u);
    std::vector<uint8_t> dst_a(src.size());
    std::vector<uint8_t> dst_b(src.size());
    LookoutCancelToken* tok = lookout_create_cancel_token();
    assert(tok != nullptr);

    std::atomic<int> total_cancelled{0};
    for (int round = 0; round < 10; ++round) {
      lookout_reset_cancel_token(tok);
      std::atomic<bool> go{false};
      std::thread t1([&]() {
        while (!go.load(std::memory_order_acquire)) {}
        const LookoutStatus st = lookout_gaussian_blur_rgba8(ctx, src.data(), src.size(), dst_a.data(), dst_a.size(), w, h, 3.0f, tok);
        if (st == LOOKOUT_ERR_CANCELLED) total_cancelled.fetch_add(1);
        else assert(st == LOOKOUT_OK);
      });
      std::thread t2([&]() {
        while (!go.load(std::memory_order_acquire)) {}
        const LookoutStatus st = lookout_gaussian_blur_rgba8(ctx, src.data(), src.size(), dst_b.data(), dst_b.size(), w, h, 3.0f, tok);
        if (st == LOOKOUT_ERR_CANCELLED) total_cancelled.fetch_add(1);
        else assert(st == LOOKOUT_OK);
      });
      std::thread canceller([&]() {
        while (!go.load(std::memory_order_acquire)) {}
        lookout_cancel(tok);
      });
      go.store(true, std::memory_order_release);
      t1.join();
      t2.join();
      canceller.join();
      assert(lookout_is_cancelled(tok) == 1);
    }
    assert(total_cancelled.load() >= 1);
    lookout_reset_cancel_token(tok);
    assert(lookout_gaussian_blur_rgba8(ctx, src.data(), src.size(), dst_a.data(), dst_a.size(), w, h, 1.0f, tok) == LOOKOUT_OK);
    lookout_destroy_cancel_token(tok);
  }

  // New kernels: unsharp mask, chroma key, 3D LUT tetrahedral interpolation, stereo biquad EQ
  {
    const int32_t w = 8, h = 8;
    std::vector<uint8_t> edge_src(static_cast<size_t>(w * h * 4), 40u);
    for (int y = 0; y < h; ++y) {
      for (int x = 4; x < w; ++x) {
        const size_t i = static_cast<size_t>(y * w + x) * 4u;
        edge_src[i] = edge_src[i + 1] = edge_src[i + 2] = 200u;
        edge_src[i + 3] = 255u;
      }
    }
    std::vector<uint8_t> edge_dst(edge_src.size(), 0u);
    LookoutUnsharpParams up{1.2f, 1.2f, 0.01f};
    assert(lookout_unsharp_mask_rgba8(ctx, edge_src.data(), edge_src.size(), edge_dst.data(), edge_dst.size(), w, h, &up, nullptr) == LOOKOUT_OK);
    // Edge overshoot around boundary x=4 should exceed 200
    assert(edge_dst[static_cast<size_t>((4 * w + 4) * 4)] >= 205u);

    // Chroma key: pure green -> alpha 0, magenta foreground -> preserved alpha
    std::vector<uint8_t> ck_src(static_cast<size_t>(w * h * 4), 255u);
    ck_src[0] = 0u; ck_src[1] = 255u; ck_src[2] = 0u; ck_src[3] = 255u;
    ck_src[4] = 220u; ck_src[5] = 20u; ck_src[6] = 220u; ck_src[7] = 255u;
    std::vector<uint8_t> ck_dst(ck_src.size(), 0u);
    LookoutChromaKeyParams ck{0.0f, 255.0f, 0.0f, 0.35f, 0.15f, 0.5f};
    assert(lookout_chroma_key_rgba8(ctx, ck_src.data(), ck_src.size(), ck_dst.data(), ck_dst.size(), w, h, &ck, nullptr) == LOOKOUT_OK);
    assert(ck_dst[3] == 0u);
    assert(ck_dst[7] >= 250u);

    // 2x2x2 inverting 3D LUT over Float32
    std::vector<float> lut(2u * 2u * 2u * 3u, 0.0f);
    for (int bi = 0; bi < 2; ++bi) {
      for (int gi = 0; gi < 2; ++gi) {
        for (int ri = 0; ri < 2; ++ri) {
          const size_t idx = (static_cast<size_t>(bi) * 4u + static_cast<size_t>(gi) * 2u + static_cast<size_t>(ri)) * 3u;
          lut[idx] = 1.0f - static_cast<float>(ri);
          lut[idx + 1] = 1.0f - static_cast<float>(gi);
          lut[idx + 2] = 1.0f - static_cast<float>(bi);
        }
      }
    }
    std::vector<float> lsrc(static_cast<size_t>(w * h * 4), 0.25f);
    std::vector<float> ldst(lsrc.size(), 0.0f);
    LookoutLut3DParams lp{2, 1.0f, 1};
    assert(lookout_apply_lut3d_f32(ctx, lsrc.data(), lsrc.size(), ldst.data(), ldst.size(), w, h, lut.data(), lut.size(), &lp, nullptr) == LOOKOUT_OK);
    assert(std::fabs(ldst[0] - 0.75f) < 1e-4f);

    // Stereo Biquad EQ (+6 dB peaking @ 1kHz boost on 1kHz sine)
    const size_t frames = 2048u;
    std::vector<float> al(frames), ar(frames), ol(frames), or_buf(frames);
    for (size_t i = 0; i < frames; ++i) {
      const float s = 0.2f * std::sin(2.0f * 3.14159265f * 1000.0f * static_cast<float>(i) / 48000.0f);
      al[i] = ar[i] = s;
    }
    LookoutBiquadBandParams bands[2]{
        {7, 1000.0f, 1.0f, 6.0f},
        {1, 30.0f, 0.707f, 0.0f},
    };
    assert(lookout_audio_biquad_eq_f32(ctx, al.data(), ar.data(), ol.data(), or_buf.data(), frames, 48000.0f, bands, 2u, nullptr) == LOOKOUT_OK);
    float peak_out = 0.0f;
    for (size_t i = 1024u; i < frames; ++i) peak_out = std::max(peak_out, std::fabs(ol[i]));
    assert(peak_out > 0.35f);
  }

  // VFX Compositor C-ABI v1 Extensions verification
  {
    LookoutSimdInfo si{};
    assert(lookout_get_simd_info(ctx, &si) == LOOKOUT_OK);
    assert(si.pool_workers == 4u);

    const int32_t w = 16, h = 16;
    const size_t px = static_cast<size_t>(w * h);
    std::vector<uint8_t> base(px * 4u, 100u), fg(px * 4u, 180u), out(px * 4u, 0u);
    for (size_t i = 3; i < base.size(); i += 4) { base[i] = 255u; fg[i] = 255u; }

    // Additive blend: 100 + 180 -> clamped 255
    assert(lookout_blend_rgba8(ctx, base.data(), base.size(), fg.data(), fg.size(), out.data(), out.size(), w, h, 1, 1.0f, nullptr) == LOOKOUT_OK);
    assert(out[0] == 255u && out[3] == 255u);
    // Difference blend: |100 - 180| = 80
    assert(lookout_blend_rgba8(ctx, base.data(), base.size(), fg.data(), fg.size(), out.data(), out.size(), w, h, 4, 1.0f, nullptr) == LOOKOUT_OK);
    assert(out[0] == 80u);
    // Invalid blend mode
    assert(lookout_blend_rgba8(ctx, base.data(), base.size(), fg.data(), fg.size(), out.data(), out.size(), w, h, 99, 1.0f, nullptr) == LOOKOUT_ERR_INVALID_ARGUMENT);

    // Matte morphology: erode a single opaque pixel inside transparent bg -> becomes 0
    std::vector<uint8_t> dot(px * 4u, 0u), morph_out(px * 4u, 0u);
    dot[(8 * w + 8) * 4 + 3] = 255u;
    LookoutMatteMorphParams mp_dilate{1, 0.0f};
    assert(lookout_matte_morphology_rgba8(ctx, dot.data(), dot.size(), morph_out.data(), morph_out.size(), w, h, &mp_dilate, nullptr) == LOOKOUT_OK);
    assert(morph_out[(8 * w + 9) * 4 + 3] == 255u);
    LookoutMatteMorphParams mp_erode{-1, 0.0f};
    assert(lookout_matte_morphology_rgba8(ctx, dot.data(), dot.size(), morph_out.data(), morph_out.size(), w, h, &mp_erode, nullptr) == LOOKOUT_OK);
    assert(morph_out[(8 * w + 8) * 4 + 3] == 0u);

    // Z-defocus: near pixel sharp, far pixel blurred
    std::vector<uint8_t> zsrc(px * 4u, 0u), zdst(px * 4u, 0u);
    std::vector<float> zbuf(px, 10.0f);
    zsrc[(8 * w + 8) * 4] = 255u; zsrc[(8 * w + 8) * 4 + 3] = 255u;
    zsrc[(2 * w + 2) * 4] = 255u; zsrc[(2 * w + 2) * 4 + 3] = 255u;
    zbuf[2 * w + 2] = 1.0f; // in focus
    LookoutZDefocusParams zp{1.0f, 0.5f, 3.0f, 6};
    assert(lookout_z_defocus_rgba8(ctx, zsrc.data(), zsrc.size(), zbuf.data(), zbuf.size(), zdst.data(), zdst.size(), w, h, &zp, nullptr) == LOOKOUT_OK);
    assert(zdst[(2 * w + 2) * 4] == 255u);
    assert(zdst[(8 * w + 8) * 4] < 100u);

    // Relight: flat +Z normal facing +Z light should be brighter than ambient
    std::vector<float> alb(px * 4u, 0.5f), nrm(px * 4u, 0.0f), pos(px * 4u, 0.0f), rdst(px * 4u, 0.0f);
    for (size_t i = 0; i < px; ++i) { nrm[i * 4 + 2] = 1.0f; alb[i * 4 + 3] = 1.0f; }
    LookoutRelightParams rp{0.0f, 0.0f, 2.0f, 1.0f, 1.0f, 1.0f, 1.0f, 0.1f, 16.0f, 0.2f, 0.0f};
    assert(lookout_relight_f32(ctx, alb.data(), alb.size(), nrm.data(), nrm.size(), pos.data(), pos.size(), rdst.data(), rdst.size(), w, h, &rp, nullptr) == LOOKOUT_OK);
    assert(rdst[0] > 0.6f);

    // Lens distort identity (k1=0, k2=0, scale=1)
    LookoutLensDistortParams ldp{0.0f, 0.0f, 0.5f, 0.5f, 1.0f};
    assert(lookout_lens_distort_rgba8(ctx, base.data(), base.size(), out.data(), out.size(), w, h, &ldp, nullptr) == LOOKOUT_OK);
    assert(out[(8 * w + 8) * 4] == 100u);

    // IBK key: pure green keyed out, pure red retained
    std::vector<uint8_t> gsrc(px * 4u, 0u), gdst(px * 4u, 0u);
    for (size_t i = 0; i < px; ++i) {
      gsrc[i * 4 + 3] = 255u;
      if (i % 2 == 0) gsrc[i * 4 + 1] = 240u; // green screen
      else gsrc[i * 4] = 220u;                // red foreground
    }
    LookoutIbkKeyParams ip{0, 0.05f, 0.35f, 0.85f, 1.0f};
    assert(lookout_ibk_key_rgba8(ctx, gsrc.data(), gsrc.size(), gdst.data(), gdst.size(), w, h, &ip, nullptr) == LOOKOUT_OK);
    assert(gdst[3] == 0u);
    assert(gdst[4 + 3] == 255u);

    // Deep flatten: unsorted front(z=2, r=1, a=0.5) over back(z=5, g=1, a=1.0)
    const uint32_t offs[2] = {0u, 2u};
    const float depths[2] = {5.0f, 2.0f};
    const float srgba[8] = {0.0f, 1.0f, 0.0f, 1.0f, 1.0f, 0.0f, 0.0f, 0.5f};
    float ddst[4]{};
    assert(lookout_deep_flatten_f32(ctx, offs, 2u, depths, srgba, 2u, ddst, 4u, 1u, nullptr) == LOOKOUT_OK);
    assert(std::fabs(ddst[0] - 1.0f) < 1e-4f && std::fabs(ddst[1] - 0.5f) < 1e-4f && std::fabs(ddst[3] - 1.0f) < 1e-4f);

    std::printf("SIMD flags=0x%x active_avx2=%u pool_workers=%u\n", si.simd_flags, si.active_avx2, si.pool_workers);
  }

  // Safe destroy on null handles
  lookout_destroy_cancel_token(nullptr);
  lookout_destroy_context(nullptr);
  lookout_destroy_context(ctx);

  std::printf("ABI layout, symbol linkage, overlap/bounds, non-finite, scratch shrink & cancel race stress PASSED (v%s, abi=%u)\n",
              lookout_version_string(), info.abi_version);
  return 0;
}
