#include "lookout_c_api.h"

#include <node_api.h>

#include <cstdint>
#include <cstring>
#include <string>

namespace {

inline napi_value throw_status(napi_env env, LookoutContext* ctx, LookoutStatus status) {
  const char* ctx_err = ctx ? lookout_get_last_error(ctx) : "";
  std::string msg = "LOOKOUT native error (" + std::string(lookout_status_message(status)) + ")";
  if (ctx_err && ctx_err[0] != '\0') {
    msg += ": ";
    msg += ctx_err;
  }
  napi_throw_error(env, nullptr, msg.c_str());
  return nullptr;
}

inline bool read_u32(napi_env env, napi_value val, uint32_t* out) {
  return napi_get_value_uint32(env, val, out) == napi_ok;
}

inline bool read_i32(napi_env env, napi_value val, int32_t* out) {
  return napi_get_value_int32(env, val, out) == napi_ok;
}

inline bool read_f32(napi_env env, napi_value val, float* out) {
  double d = 0.0;
  if (napi_get_value_double(env, val, &d) != napi_ok) return false;
  *out = static_cast<float>(d);
  return true;
}

inline bool get_prop_f32(napi_env env, napi_value obj, const char* key, float fallback, float* out) {
  bool has = false;
  if (napi_has_named_property(env, obj, key, &has) != napi_ok || !has) {
    *out = fallback;
    return true;
  }
  napi_value v = nullptr;
  if (napi_get_named_property(env, obj, key, &v) != napi_ok) return false;
  return read_f32(env, v, out);
}

inline bool get_prop_i32(napi_env env, napi_value obj, const char* key, int32_t fallback, int32_t* out) {
  bool has = false;
  if (napi_has_named_property(env, obj, key, &has) != napi_ok || !has) {
    *out = fallback;
    return true;
  }
  napi_value v = nullptr;
  if (napi_get_named_property(env, obj, key, &v) != napi_ok) return false;
  return read_i32(env, v, out);
}

inline bool get_u8_view(napi_env env, napi_value val, uint8_t** data, size_t* len) {
  napi_typedarray_type type;
  size_t length = 0;
  void* ptr = nullptr;
  napi_value buf = nullptr;
  size_t offset = 0;
  if (napi_get_typedarray_info(env, val, &type, &length, &ptr, &buf, &offset) != napi_ok) return false;
  if (type != napi_uint8_clamped_array && type != napi_uint8_array) return false;
  *data = static_cast<uint8_t*>(ptr);
  *len = length;
  return true;
}

inline bool get_f32_view(napi_env env, napi_value val, float** data, size_t* len) {
  napi_typedarray_type type;
  size_t length = 0;
  void* ptr = nullptr;
  napi_value buf = nullptr;
  size_t offset = 0;
  if (napi_get_typedarray_info(env, val, &type, &length, &ptr, &buf, &offset) != napi_ok) return false;
  if (type != napi_float32_array) return false;
  *data = static_cast<float*>(ptr);
  *len = length;
  return true;
}

void finalize_context(napi_env /*env*/, void* data, void* /*hint*/) {
  lookout_destroy_context(static_cast<LookoutContext*>(data));
}

void finalize_cancel_token(napi_env /*env*/, void* data, void* /*hint*/) {
  lookout_destroy_cancel_token(static_cast<LookoutCancelToken*>(data));
}

inline bool is_object_value(napi_env env, napi_value val) {
  napi_valuetype t = napi_undefined;
  return napi_typeof(env, val, &t) == napi_ok && t == napi_object;
}

inline bool is_nullish(napi_env env, napi_value val) {
  napi_valuetype t = napi_undefined;
  return napi_typeof(env, val, &t) == napi_ok && (t == napi_undefined || t == napi_null);
}

LookoutContext* unwrap_context(napi_env env, napi_value val) {
  napi_valuetype t = napi_undefined;
  if (napi_typeof(env, val, &t) != napi_ok || t != napi_external) return nullptr;
  void* ptr = nullptr;
  if (napi_get_value_external(env, val, &ptr) != napi_ok) return nullptr;
  return static_cast<LookoutContext*>(ptr);
}

LookoutCancelToken* unwrap_cancel_token(napi_env env, napi_value val) {
  napi_valuetype t = napi_undefined;
  if (napi_typeof(env, val, &t) != napi_ok || t != napi_external) return nullptr;
  void* ptr = nullptr;
  if (napi_get_value_external(env, val, &ptr) != napi_ok) return nullptr;
  return static_cast<LookoutCancelToken*>(ptr);
}

inline bool unwrap_optional_context(napi_env env, napi_value val, LookoutContext** out) {
  if (is_nullish(env, val)) {
    *out = nullptr;
    return true;
  }
  LookoutContext* ctx = unwrap_context(env, val);
  if (!ctx) return false;
  *out = ctx;
  return true;
}

inline bool unwrap_optional_cancel_token(napi_env env, napi_value val, LookoutCancelToken** out) {
  if (is_nullish(env, val)) {
    *out = nullptr;
    return true;
  }
  LookoutCancelToken* tok = unwrap_cancel_token(env, val);
  if (!tok) return false;
  *out = tok;
  return true;
}

napi_value fn_get_abi_info(napi_env env, napi_callback_info /*info*/) {
  LookoutAbiInfo info{};
  const LookoutStatus st = lookout_get_abi_info(&info);
  if (st != LOOKOUT_OK) return throw_status(env, nullptr, st);

  napi_value obj = nullptr;
  napi_create_object(env, &obj);
  napi_value v = nullptr;
  napi_create_uint32(env, info.abi_version, &v);
  napi_set_named_property(env, obj, "abiVersion", v);
  napi_create_string_utf8(env, lookout_version_string(), NAPI_AUTO_LENGTH, &v);
  napi_set_named_property(env, obj, "version", v);
  napi_create_uint32(env, info.hardware_threads, &v);
  napi_set_named_property(env, obj, "hardwareThreads", v);
#if defined(_WIN32)
  const char* platform = "win32";
#elif defined(__APPLE__)
  const char* platform = "darwin";
#else
  const char* platform = "linux";
#endif
  napi_create_string_utf8(env, platform, NAPI_AUTO_LENGTH, &v);
  napi_set_named_property(env, obj, "platform", v);
  return obj;
}

napi_value fn_create_context(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  uint32_t max_threads = 0u;
  if (argc >= 1) read_u32(env, args[0], &max_threads);

  LookoutContext* ctx = lookout_create_context(max_threads);
  if (!ctx) {
    napi_throw_error(env, nullptr, "Failed to allocate native LookoutContext");
    return nullptr;
  }
  napi_value ext = nullptr;
  napi_create_external(env, ctx, finalize_context, nullptr, &ext);
  return ext;
}

napi_value fn_create_cancel_token(napi_env env, napi_callback_info /*info*/) {
  LookoutCancelToken* tok = lookout_create_cancel_token();
  if (!tok) {
    napi_throw_error(env, nullptr, "Failed to allocate native LookoutCancelToken");
    return nullptr;
  }
  napi_value ext = nullptr;
  napi_create_external(env, tok, finalize_cancel_token, nullptr, &ext);
  return ext;
}

napi_value fn_cancel_token(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc >= 1) lookout_cancel(unwrap_cancel_token(env, args[0]));
  return nullptr;
}

napi_value fn_reset_cancel_token(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc >= 1) lookout_reset_cancel_token(unwrap_cancel_token(env, args[0]));
  return nullptr;
}

napi_value fn_is_cancelled(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  const bool c = argc >= 1 && lookout_is_cancelled(unwrap_cancel_token(env, args[0])) != 0;
  napi_value res = nullptr;
  napi_get_boolean(env, c, &res);
  return res;
}

napi_value fn_gaussian_blur_rgba8(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value args[7];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 6) {
    napi_throw_type_error(env, nullptr, "gaussianBlurRgba8(ctx, src, dst, width, height, sigma, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle for gaussianBlurRgba8");
    return nullptr;
  }
  uint8_t* src = nullptr;
  size_t src_len = 0;
  uint8_t* dst = nullptr;
  size_t dst_len = 0;
  int32_t w = 0, h = 0;
  float sigma = 0.0f;
  if (!get_u8_view(env, args[1], &src, &src_len) ||
      !get_u8_view(env, args[2], &dst, &dst_len) ||
      !read_i32(env, args[3], &w) ||
      !read_i32(env, args[4], &h) ||
      !read_f32(env, args[5], &sigma)) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for gaussianBlurRgba8");
    return nullptr;
  }
  LookoutCancelToken* tok = nullptr;
  if (argc >= 7 && !unwrap_optional_cancel_token(env, args[6], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken handle for gaussianBlurRgba8");
    return nullptr;
  }
  const LookoutStatus st = lookout_gaussian_blur_rgba8(ctx, src, src_len, dst, dst_len, w, h, sigma, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[2];
}

napi_value fn_alpha_over_rgba8(napi_env env, napi_callback_info info) {
  size_t argc = 8;
  napi_value args[8];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 7) {
    napi_throw_type_error(env, nullptr, "alphaOverRgba8(ctx, base, fg, dst, width, height, opacity, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle for alphaOverRgba8");
    return nullptr;
  }
  uint8_t *base = nullptr, *fg = nullptr, *dst = nullptr;
  size_t base_len = 0, fg_len = 0, dst_len = 0;
  int32_t w = 0, h = 0;
  float opacity = 1.0f;
  if (!get_u8_view(env, args[1], &base, &base_len) ||
      !get_u8_view(env, args[2], &fg, &fg_len) ||
      !get_u8_view(env, args[3], &dst, &dst_len) ||
      !read_i32(env, args[4], &w) ||
      !read_i32(env, args[5], &h) ||
      !read_f32(env, args[6], &opacity)) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for alphaOverRgba8");
    return nullptr;
  }
  LookoutCancelToken* tok = nullptr;
  if (argc >= 8 && !unwrap_optional_cancel_token(env, args[7], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken handle for alphaOverRgba8");
    return nullptr;
  }
  const LookoutStatus st = lookout_alpha_over_rgba8(ctx, base, base_len, fg, fg_len, dst, dst_len, w, h, opacity, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[3];
}

napi_value fn_color_grade_f32(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value args[7];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 6) {
    napi_throw_type_error(env, nullptr, "colorGradeF32(ctx, src, dst, width, height, params, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle for colorGradeF32");
    return nullptr;
  }
  float *src = nullptr, *dst = nullptr;
  size_t src_len = 0, dst_len = 0;
  int32_t w = 0, h = 0;
  if (!get_f32_view(env, args[1], &src, &src_len) ||
      !get_f32_view(env, args[2], &dst, &dst_len) ||
      !read_i32(env, args[3], &w) ||
      !read_i32(env, args[4], &h) ||
      !is_object_value(env, args[5])) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for colorGradeF32");
    return nullptr;
  }
  LookoutColorGradeParams p{0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 0.0f, 0.0f, 0.0f, 1.0f};
  if (!get_prop_f32(env, args[5], "exposureEv", 0.0f, &p.exposure_ev) ||
      !get_prop_f32(env, args[5], "liftR", 0.0f, &p.lift_r) ||
      !get_prop_f32(env, args[5], "liftG", 0.0f, &p.lift_g) ||
      !get_prop_f32(env, args[5], "liftB", 0.0f, &p.lift_b) ||
      !get_prop_f32(env, args[5], "gammaR", 1.0f, &p.gamma_r) ||
      !get_prop_f32(env, args[5], "gammaG", 1.0f, &p.gamma_g) ||
      !get_prop_f32(env, args[5], "gammaB", 1.0f, &p.gamma_b) ||
      !get_prop_f32(env, args[5], "gainR", 1.0f, &p.gain_r) ||
      !get_prop_f32(env, args[5], "gainG", 1.0f, &p.gain_g) ||
      !get_prop_f32(env, args[5], "gainB", 1.0f, &p.gain_b) ||
      !get_prop_f32(env, args[5], "offsetR", 0.0f, &p.offset_r) ||
      !get_prop_f32(env, args[5], "offsetG", 0.0f, &p.offset_g) ||
      !get_prop_f32(env, args[5], "offsetB", 0.0f, &p.offset_b) ||
      !get_prop_f32(env, args[5], "saturation", 1.0f, &p.saturation)) {
    napi_throw_type_error(env, nullptr, "Invalid color grade parameter property type");
    return nullptr;
  }

  LookoutCancelToken* tok = nullptr;
  if (argc >= 7 && !unwrap_optional_cancel_token(env, args[6], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken handle for colorGradeF32");
    return nullptr;
  }
  const LookoutStatus st = lookout_color_grade_f32(ctx, src, src_len, dst, dst_len, w, h, &p, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[2];
}

napi_value fn_audio_gain_limit_f32(napi_env env, napi_callback_info info) {
  size_t argc = 8;
  napi_value args[8];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 7) {
    napi_throw_type_error(env, nullptr, "audioGainLimitF32(ctx, inL, inR, outL, outR, sampleRate, params, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle for audioGainLimitF32");
    return nullptr;
  }
  float *in_l = nullptr, *in_r = nullptr, *out_l = nullptr, *out_r = nullptr;
  size_t in_l_len = 0, in_r_len = 0, out_l_len = 0, out_r_len = 0;
  float sample_rate = 48000.0f;
  if (!get_f32_view(env, args[1], &in_l, &in_l_len) ||
      !get_f32_view(env, args[2], &in_r, &in_r_len) ||
      !get_f32_view(env, args[3], &out_l, &out_l_len) ||
      !get_f32_view(env, args[4], &out_r, &out_r_len) ||
      !read_f32(env, args[5], &sample_rate) ||
      !is_object_value(env, args[6])) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for audioGainLimitF32");
    return nullptr;
  }
  if (in_l_len != in_r_len || out_l_len < in_l_len || out_r_len < in_r_len) {
    napi_throw_range_error(env, nullptr, "Audio buffer length mismatch");
    return nullptr;
  }
  LookoutAudioGainLimitParams p{0.0f, -0.1f, 1.0f, 80.0f, 1};
  if (!get_prop_f32(env, args[6], "gainDb", 0.0f, &p.gain_db) ||
      !get_prop_f32(env, args[6], "ceilingDbfs", -0.1f, &p.ceiling_dbfs) ||
      !get_prop_f32(env, args[6], "attackMs", 1.0f, &p.attack_ms) ||
      !get_prop_f32(env, args[6], "releaseMs", 80.0f, &p.release_ms) ||
      !get_prop_i32(env, args[6], "enableLimiter", 1, &p.enable_limiter)) {
    napi_throw_type_error(env, nullptr, "Invalid audio parameter property type");
    return nullptr;
  }

  LookoutAudioProcessStats stats{};
  LookoutCancelToken* tok = nullptr;
  if (argc >= 8 && !unwrap_optional_cancel_token(env, args[7], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken handle for audioGainLimitF32");
    return nullptr;
  }
  const LookoutStatus st = lookout_audio_gain_limit_f32(
      ctx, in_l, in_r, out_l, out_r, in_l_len, sample_rate, &p, &stats, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);

  napi_value obj = nullptr;
  napi_create_object(env, &obj);
  napi_value v = nullptr;
  napi_create_double(env, stats.peak_linear, &v);
  napi_set_named_property(env, obj, "peakLinear", v);
  napi_create_double(env, stats.peak_dbfs, &v);
  napi_set_named_property(env, obj, "peakDbfs", v);
  napi_create_double(env, static_cast<double>(stats.clipped_samples), &v);
  napi_set_named_property(env, obj, "clippedSamples", v);
  napi_create_double(env, static_cast<double>(stats.processed_frames), &v);
  napi_set_named_property(env, obj, "processedFrames", v);
  return obj;
}

napi_value fn_unsharp_mask_rgba8(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value args[7];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 6) {
    napi_throw_type_error(env, nullptr, "unsharpMaskRgba8(ctx, src, dst, width, height, params, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle for unsharpMaskRgba8");
    return nullptr;
  }
  uint8_t *src = nullptr, *dst = nullptr;
  size_t src_len = 0, dst_len = 0;
  int32_t w = 0, h = 0;
  if (!get_u8_view(env, args[1], &src, &src_len) ||
      !get_u8_view(env, args[2], &dst, &dst_len) ||
      !read_i32(env, args[3], &w) ||
      !read_i32(env, args[4], &h) ||
      !is_object_value(env, args[5])) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for unsharpMaskRgba8");
    return nullptr;
  }
  LookoutUnsharpParams p{1.0f, 1.5f, 0.02f};
  if (!get_prop_f32(env, args[5], "amount", 1.0f, &p.amount) ||
      !get_prop_f32(env, args[5], "sigma", 1.5f, &p.sigma) ||
      !get_prop_f32(env, args[5], "threshold", 0.02f, &p.threshold)) {
    napi_throw_type_error(env, nullptr, "Invalid unsharpMaskRgba8 params");
    return nullptr;
  }
  LookoutCancelToken* tok = nullptr;
  if (argc >= 7 && !unwrap_optional_cancel_token(env, args[6], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken handle for unsharpMaskRgba8");
    return nullptr;
  }
  const LookoutStatus st = lookout_unsharp_mask_rgba8(ctx, src, src_len, dst, dst_len, w, h, &p, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[2];
}

napi_value fn_chroma_key_rgba8(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value args[7];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 6) {
    napi_throw_type_error(env, nullptr, "chromaKeyRgba8(ctx, src, dst, width, height, params, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle for chromaKeyRgba8");
    return nullptr;
  }
  uint8_t *src = nullptr, *dst = nullptr;
  size_t src_len = 0, dst_len = 0;
  int32_t w = 0, h = 0;
  if (!get_u8_view(env, args[1], &src, &src_len) ||
      !get_u8_view(env, args[2], &dst, &dst_len) ||
      !read_i32(env, args[3], &w) ||
      !read_i32(env, args[4], &h) ||
      !is_object_value(env, args[5])) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for chromaKeyRgba8");
    return nullptr;
  }
  LookoutChromaKeyParams p{0.0f, 255.0f, 0.0f, 0.35f, 0.15f, 0.5f};
  if (!get_prop_f32(env, args[5], "keyR", 0.0f, &p.key_r) ||
      !get_prop_f32(env, args[5], "keyG", 255.0f, &p.key_g) ||
      !get_prop_f32(env, args[5], "keyB", 0.0f, &p.key_b) ||
      !get_prop_f32(env, args[5], "similarity", 0.35f, &p.similarity) ||
      !get_prop_f32(env, args[5], "smoothness", 0.15f, &p.smoothness) ||
      !get_prop_f32(env, args[5], "spillSuppression", 0.5f, &p.spill_suppression)) {
    napi_throw_type_error(env, nullptr, "Invalid chromaKeyRgba8 params");
    return nullptr;
  }
  LookoutCancelToken* tok = nullptr;
  if (argc >= 7 && !unwrap_optional_cancel_token(env, args[6], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken handle for chromaKeyRgba8");
    return nullptr;
  }
  const LookoutStatus st = lookout_chroma_key_rgba8(ctx, src, src_len, dst, dst_len, w, h, &p, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[2];
}

napi_value fn_apply_lut3d_f32(napi_env env, napi_callback_info info) {
  size_t argc = 8;
  napi_value args[8];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 7) {
    napi_throw_type_error(env, nullptr, "applyLut3dF32(ctx, src, dst, width, height, lutRgb, params, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle for applyLut3dF32");
    return nullptr;
  }
  float *src = nullptr, *dst = nullptr, *lut = nullptr;
  size_t src_len = 0, dst_len = 0, lut_len = 0;
  int32_t w = 0, h = 0;
  if (!get_f32_view(env, args[1], &src, &src_len) ||
      !get_f32_view(env, args[2], &dst, &dst_len) ||
      !read_i32(env, args[3], &w) ||
      !read_i32(env, args[4], &h) ||
      !get_f32_view(env, args[5], &lut, &lut_len) ||
      !is_object_value(env, args[6])) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for applyLut3dF32");
    return nullptr;
  }
  LookoutLut3DParams p{17, 1.0f, 1};
  if (!get_prop_i32(env, args[6], "lutSize", 17, &p.lut_size) ||
      !get_prop_f32(env, args[6], "intensity", 1.0f, &p.intensity) ||
      !get_prop_i32(env, args[6], "tetrahedral", 1, &p.tetrahedral)) {
    napi_throw_type_error(env, nullptr, "Invalid applyLut3dF32 params");
    return nullptr;
  }
  LookoutCancelToken* tok = nullptr;
  if (argc >= 8 && !unwrap_optional_cancel_token(env, args[7], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken handle for applyLut3dF32");
    return nullptr;
  }
  const LookoutStatus st = lookout_apply_lut3d_f32(ctx, src, src_len, dst, dst_len, w, h, lut, lut_len, &p, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[2];
}

napi_value fn_audio_biquad_eq_f32(napi_env env, napi_callback_info info) {
  size_t argc = 8;
  napi_value args[8];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 7) {
    napi_throw_type_error(env, nullptr, "audioBiquadEqF32(ctx, inL, inR, outL, outR, sampleRate, bands, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle for audioBiquadEqF32");
    return nullptr;
  }
  float *in_l = nullptr, *in_r = nullptr, *out_l = nullptr, *out_r = nullptr;
  size_t in_l_len = 0, in_r_len = 0, out_l_len = 0, out_r_len = 0;
  float sample_rate = 48000.0f;
  bool is_arr = false;
  if (!get_f32_view(env, args[1], &in_l, &in_l_len) ||
      !get_f32_view(env, args[2], &in_r, &in_r_len) ||
      !get_f32_view(env, args[3], &out_l, &out_l_len) ||
      !get_f32_view(env, args[4], &out_r, &out_r_len) ||
      !read_f32(env, args[5], &sample_rate) ||
      napi_is_array(env, args[6], &is_arr) != napi_ok || !is_arr) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for audioBiquadEqF32");
    return nullptr;
  }
  if (in_l_len != in_r_len || out_l_len < in_l_len || out_r_len < in_r_len) {
    napi_throw_range_error(env, nullptr, "Audio buffer length mismatch");
    return nullptr;
  }
  uint32_t band_len = 0;
  napi_get_array_length(env, args[6], &band_len);
  const uint32_t safe_band_len = band_len > 16u ? 16u : band_len;
  LookoutBiquadBandParams bands[16]{};
  for (uint32_t i = 0; i < safe_band_len; ++i) {
    napi_value elem = nullptr;
    napi_get_element(env, args[6], i, &elem);
    if (!is_object_value(env, elem) ||
        !get_prop_i32(env, elem, "filterKind", 0, &bands[i].filter_kind) ||
        !get_prop_f32(env, elem, "freqHz", 1000.0f, &bands[i].freq_hz) ||
        !get_prop_f32(env, elem, "q", 0.707f, &bands[i].q) ||
        !get_prop_f32(env, elem, "gainDb", 0.0f, &bands[i].gain_db)) {
      napi_throw_type_error(env, nullptr, "Invalid EQ band object");
      return nullptr;
    }
  }
  LookoutCancelToken* tok = nullptr;
  if (argc >= 8 && !unwrap_optional_cancel_token(env, args[7], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken handle for audioBiquadEqF32");
    return nullptr;
  }
  const LookoutStatus st = lookout_audio_biquad_eq_f32(
      ctx, in_l, in_r, out_l, out_r, in_l_len, sample_rate, bands, safe_band_len, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[3];
}

inline bool get_u32_view(napi_env env, napi_value val, uint32_t** data, size_t* len) {
  napi_typedarray_type type;
  size_t length = 0;
  void* ptr = nullptr;
  napi_value buf = nullptr;
  size_t offset = 0;
  if (napi_get_typedarray_info(env, val, &type, &length, &ptr, &buf, &offset) != napi_ok) return false;
  if (type != napi_uint32_array) return false;
  *data = static_cast<uint32_t*>(ptr);
  *len = length;
  return true;
}

napi_value fn_get_simd_info(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  LookoutContext* ctx = nullptr;
  if (argc >= 1) unwrap_optional_context(env, args[0], &ctx);
  LookoutSimdInfo si{};
  const LookoutStatus st = lookout_get_simd_info(ctx, &si);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  napi_value out = nullptr;
  napi_create_object(env, &out);
  napi_value v = nullptr;
  napi_create_uint32(env, si.simd_flags, &v);
  napi_set_named_property(env, out, "simdFlags", v);
  napi_create_uint32(env, si.pool_workers, &v);
  napi_set_named_property(env, out, "poolWorkers", v);
  napi_get_boolean(env, si.active_avx2 != 0u, &v);
  napi_set_named_property(env, out, "activeAvx2", v);
  napi_get_boolean(env, (si.simd_flags & LOOKOUT_SIMD_AVX2) != 0u, &v);
  napi_set_named_property(env, out, "hasAvx2", v);
  napi_get_boolean(env, (si.simd_flags & LOOKOUT_SIMD_FMA) != 0u, &v);
  napi_set_named_property(env, out, "hasFma", v);
  napi_get_boolean(env, (si.simd_flags & LOOKOUT_SIMD_SSE42) != 0u, &v);
  napi_set_named_property(env, out, "hasSse42", v);
  return out;
}

napi_value fn_blend_rgba8(napi_env env, napi_callback_info info) {
  size_t argc = 9;
  napi_value args[9];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 8) {
    napi_throw_type_error(env, nullptr, "blendRgba8(ctx, base, fg, dst, width, height, blendMode, opacity, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle");
    return nullptr;
  }
  uint8_t *base = nullptr, *fg = nullptr, *dst = nullptr;
  size_t base_len = 0, fg_len = 0, dst_len = 0;
  int32_t w = 0, h = 0, mode = 0;
  float opacity = 1.0f;
  if (!get_u8_view(env, args[1], &base, &base_len) ||
      !get_u8_view(env, args[2], &fg, &fg_len) ||
      !get_u8_view(env, args[3], &dst, &dst_len) ||
      !read_i32(env, args[4], &w) ||
      !read_i32(env, args[5], &h) ||
      !read_i32(env, args[6], &mode) ||
      !read_f32(env, args[7], &opacity)) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for blendRgba8");
    return nullptr;
  }
  LookoutCancelToken* tok = nullptr;
  if (argc >= 9 && !unwrap_optional_cancel_token(env, args[8], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken");
    return nullptr;
  }
  const LookoutStatus st = lookout_blend_rgba8(ctx, base, base_len, fg, fg_len, dst, dst_len, w, h, mode, opacity, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[3];
}

napi_value fn_matte_morphology_rgba8(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value args[7];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 6) {
    napi_throw_type_error(env, nullptr, "matteMorphologyRgba8(ctx, src, dst, width, height, params, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle");
    return nullptr;
  }
  uint8_t *src = nullptr, *dst = nullptr;
  size_t src_len = 0, dst_len = 0;
  int32_t w = 0, h = 0;
  if (!get_u8_view(env, args[1], &src, &src_len) ||
      !get_u8_view(env, args[2], &dst, &dst_len) ||
      !read_i32(env, args[3], &w) ||
      !read_i32(env, args[4], &h) ||
      !is_object_value(env, args[5])) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for matteMorphologyRgba8");
    return nullptr;
  }
  LookoutMatteMorphParams p{0, 0.0f};
  get_prop_i32(env, args[5], "radiusPx", 0, &p.radius_px);
  get_prop_f32(env, args[5], "featherSigma", 0.0f, &p.feather_sigma);
  LookoutCancelToken* tok = nullptr;
  if (argc >= 7 && !unwrap_optional_cancel_token(env, args[6], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken");
    return nullptr;
  }
  const LookoutStatus st = lookout_matte_morphology_rgba8(ctx, src, src_len, dst, dst_len, w, h, &p, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[2];
}

napi_value fn_z_defocus_rgba8(napi_env env, napi_callback_info info) {
  size_t argc = 8;
  napi_value args[8];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 7) {
    napi_throw_type_error(env, nullptr, "zDefocusRgba8(ctx, src, depthBuf, dst, width, height, params, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle");
    return nullptr;
  }
  uint8_t *src = nullptr, *dst = nullptr;
  float* depth = nullptr;
  size_t src_len = 0, dst_len = 0, depth_len = 0;
  int32_t w = 0, h = 0;
  if (!get_u8_view(env, args[1], &src, &src_len) ||
      !get_f32_view(env, args[2], &depth, &depth_len) ||
      !get_u8_view(env, args[3], &dst, &dst_len) ||
      !read_i32(env, args[4], &w) ||
      !read_i32(env, args[5], &h) ||
      !is_object_value(env, args[6])) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for zDefocusRgba8");
    return nullptr;
  }
  LookoutZDefocusParams p{1.0f, 0.5f, 4.0f, 0};
  get_prop_f32(env, args[6], "focalDepth", 1.0f, &p.focal_depth);
  get_prop_f32(env, args[6], "focalRange", 0.5f, &p.focal_range);
  get_prop_f32(env, args[6], "maxRadius", 4.0f, &p.max_radius);
  get_prop_i32(env, args[6], "bokehBlades", 0, &p.bokeh_blades);
  LookoutCancelToken* tok = nullptr;
  if (argc >= 8 && !unwrap_optional_cancel_token(env, args[7], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken");
    return nullptr;
  }
  const LookoutStatus st = lookout_z_defocus_rgba8(ctx, src, src_len, depth, depth_len, dst, dst_len, w, h, &p, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[3];
}

napi_value fn_relight_f32(napi_env env, napi_callback_info info) {
  size_t argc = 9;
  napi_value args[9];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 8) {
    napi_throw_type_error(env, nullptr, "relightF32(ctx, albedo, normal, pos, dst, width, height, params, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle");
    return nullptr;
  }
  float *alb = nullptr, *nrm = nullptr, *pos = nullptr, *dst = nullptr;
  size_t alb_l = 0, nrm_l = 0, pos_l = 0, dst_l = 0;
  int32_t w = 0, h = 0;
  if (!get_f32_view(env, args[1], &alb, &alb_l) ||
      !get_f32_view(env, args[2], &nrm, &nrm_l) ||
      !get_f32_view(env, args[3], &pos, &pos_l) ||
      !get_f32_view(env, args[4], &dst, &dst_l) ||
      !read_i32(env, args[5], &w) ||
      !read_i32(env, args[6], &h) ||
      !is_object_value(env, args[7])) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for relightF32");
    return nullptr;
  }
  LookoutRelightParams p{0.0f, 1.0f, 2.0f, 1.0f, 1.0f, 1.0f, 1.0f, 0.15f, 32.0f, 0.3f, 0.05f};
  get_prop_f32(env, args[7], "lightX", 0.0f, &p.light_x);
  get_prop_f32(env, args[7], "lightY", 1.0f, &p.light_y);
  get_prop_f32(env, args[7], "lightZ", 2.0f, &p.light_z);
  get_prop_f32(env, args[7], "colorR", 1.0f, &p.color_r);
  get_prop_f32(env, args[7], "colorG", 1.0f, &p.color_g);
  get_prop_f32(env, args[7], "colorB", 1.0f, &p.color_b);
  get_prop_f32(env, args[7], "intensity", 1.0f, &p.intensity);
  get_prop_f32(env, args[7], "ambient", 0.15f, &p.ambient);
  get_prop_f32(env, args[7], "shininess", 32.0f, &p.shininess);
  get_prop_f32(env, args[7], "specularStrength", 0.3f, &p.specular_strength);
  get_prop_f32(env, args[7], "attenuation", 0.05f, &p.attenuation);
  LookoutCancelToken* tok = nullptr;
  if (argc >= 9 && !unwrap_optional_cancel_token(env, args[8], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken");
    return nullptr;
  }
  const LookoutStatus st = lookout_relight_f32(ctx, alb, alb_l, nrm, nrm_l, pos, pos_l, dst, dst_l, w, h, &p, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[4];
}

napi_value fn_lens_distort_rgba8(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value args[7];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 6) {
    napi_throw_type_error(env, nullptr, "lensDistortRgba8(ctx, src, dst, width, height, params, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle");
    return nullptr;
  }
  uint8_t *src = nullptr, *dst = nullptr;
  size_t src_len = 0, dst_len = 0;
  int32_t w = 0, h = 0;
  if (!get_u8_view(env, args[1], &src, &src_len) ||
      !get_u8_view(env, args[2], &dst, &dst_len) ||
      !read_i32(env, args[3], &w) ||
      !read_i32(env, args[4], &h) ||
      !is_object_value(env, args[5])) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for lensDistortRgba8");
    return nullptr;
  }
  LookoutLensDistortParams p{0.0f, 0.0f, 0.5f, 0.5f, 1.0f};
  get_prop_f32(env, args[5], "k1", 0.0f, &p.k1);
  get_prop_f32(env, args[5], "k2", 0.0f, &p.k2);
  get_prop_f32(env, args[5], "centerX", 0.5f, &p.center_x);
  get_prop_f32(env, args[5], "centerY", 0.5f, &p.center_y);
  get_prop_f32(env, args[5], "scale", 1.0f, &p.scale);
  LookoutCancelToken* tok = nullptr;
  if (argc >= 7 && !unwrap_optional_cancel_token(env, args[6], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken");
    return nullptr;
  }
  const LookoutStatus st = lookout_lens_distort_rgba8(ctx, src, src_len, dst, dst_len, w, h, &p, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[2];
}

napi_value fn_ibk_key_rgba8(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value args[7];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 6) {
    napi_throw_type_error(env, nullptr, "ibkKeyRgba8(ctx, src, dst, width, height, params, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle");
    return nullptr;
  }
  uint8_t *src = nullptr, *dst = nullptr;
  size_t src_len = 0, dst_len = 0;
  int32_t w = 0, h = 0;
  if (!get_u8_view(env, args[1], &src, &src_len) ||
      !get_u8_view(env, args[2], &dst, &dst_len) ||
      !read_i32(env, args[3], &w) ||
      !read_i32(env, args[4], &h) ||
      !is_object_value(env, args[5])) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for ibkKeyRgba8");
    return nullptr;
  }
  LookoutIbkKeyParams p{0, 0.05f, 0.35f, 0.85f, 1.0f};
  get_prop_i32(env, args[5], "screenMode", 0, &p.screen_mode);
  get_prop_f32(env, args[5], "lowClip", 0.05f, &p.low_clip);
  get_prop_f32(env, args[5], "highClip", 0.35f, &p.high_clip);
  get_prop_f32(env, args[5], "despill", 0.85f, &p.despill);
  get_prop_f32(env, args[5], "edgeGamma", 1.0f, &p.edge_gamma);
  LookoutCancelToken* tok = nullptr;
  if (argc >= 7 && !unwrap_optional_cancel_token(env, args[6], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken");
    return nullptr;
  }
  const LookoutStatus st = lookout_ibk_key_rgba8(ctx, src, src_len, dst, dst_len, w, h, &p, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[2];
}

napi_value fn_deep_flatten_f32(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value args[7];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 6) {
    napi_throw_type_error(env, nullptr, "deepFlattenF32(ctx, offsetsU32, depthsF32, rgbaF32, dstF32, pixelCount, cancelToken?)");
    return nullptr;
  }
  LookoutContext* ctx = nullptr;
  if (!unwrap_optional_context(env, args[0], &ctx)) {
    napi_throw_type_error(env, nullptr, "Invalid context handle");
    return nullptr;
  }
  uint32_t* offsets = nullptr;
  float *depths = nullptr, *rgba = nullptr, *dst = nullptr;
  size_t offsets_l = 0, depths_l = 0, rgba_l = 0, dst_l = 0;
  uint32_t pixel_count = 0;
  if (!get_u32_view(env, args[1], &offsets, &offsets_l) ||
      !get_f32_view(env, args[2], &depths, &depths_l) ||
      !get_f32_view(env, args[3], &rgba, &rgba_l) ||
      !get_f32_view(env, args[4], &dst, &dst_l) ||
      !read_u32(env, args[5], &pixel_count)) {
    napi_throw_type_error(env, nullptr, "Invalid arguments for deepFlattenF32");
    return nullptr;
  }
  if (rgba_l < depths_l * 4u) {
    napi_throw_range_error(env, nullptr, "Deep sample RGBA buffer smaller than depths*4");
    return nullptr;
  }
  LookoutCancelToken* tok = nullptr;
  if (argc >= 7 && !unwrap_optional_cancel_token(env, args[6], &tok)) {
    napi_throw_type_error(env, nullptr, "Invalid cancelToken");
    return nullptr;
  }
  const LookoutStatus st = lookout_deep_flatten_f32(
      ctx, offsets, offsets_l, depths, rgba, depths_l, dst, dst_l, pixel_count, tok);
  if (st != LOOKOUT_OK) return throw_status(env, ctx, st);
  return args[4];
}

napi_value init_module(napi_env env, napi_value exports) {
  const napi_property_descriptor desc[] = {
      {"getAbiInfo", nullptr, fn_get_abi_info, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"getSimdInfo", nullptr, fn_get_simd_info, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"createContext", nullptr, fn_create_context, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"createCancelToken", nullptr, fn_create_cancel_token, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"cancelToken", nullptr, fn_cancel_token, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"resetCancelToken", nullptr, fn_reset_cancel_token, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"isCancelled", nullptr, fn_is_cancelled, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"gaussianBlurRgba8", nullptr, fn_gaussian_blur_rgba8, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"unsharpMaskRgba8", nullptr, fn_unsharp_mask_rgba8, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"alphaOverRgba8", nullptr, fn_alpha_over_rgba8, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"blendRgba8", nullptr, fn_blend_rgba8, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"chromaKeyRgba8", nullptr, fn_chroma_key_rgba8, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"ibkKeyRgba8", nullptr, fn_ibk_key_rgba8, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"matteMorphologyRgba8", nullptr, fn_matte_morphology_rgba8, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"zDefocusRgba8", nullptr, fn_z_defocus_rgba8, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"relightF32", nullptr, fn_relight_f32, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"lensDistortRgba8", nullptr, fn_lens_distort_rgba8, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"deepFlattenF32", nullptr, fn_deep_flatten_f32, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"colorGradeF32", nullptr, fn_color_grade_f32, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"applyLut3dF32", nullptr, fn_apply_lut3d_f32, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"audioGainLimitF32", nullptr, fn_audio_gain_limit_f32, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"audioBiquadEqF32", nullptr, fn_audio_biquad_eq_f32, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(desc) / sizeof(desc[0]), desc);
  return exports;
}

} // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, init_module)
