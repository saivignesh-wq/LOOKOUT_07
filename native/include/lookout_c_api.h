#ifndef LOOKOUT_C_API_H
#define LOOKOUT_C_API_H

/**
 * LOOKOUT Native Creative Engine — Versioned C-ABI (v1.0.0)
 *
 * Designed as the single stable binary interface shared by:
 *   1. Node-API (.node) addon bridge for local Express/Node compute & benchmarking
 *   2. Future direct Rust FFI linkage from `src-tauri/` desktop host
 *
 * ABI stability rules:
 *   - Fixed-width integer & IEEE-754 float POD types only across the boundary.
 *   - Explicit caller/library memory ownership; never throw C++ exceptions across C ABI.
 *   - Increment LOOKOUT_NATIVE_ABI_VERSION on any breaking struct/signature change.
 */

#include <stddef.h>
#include <stdint.h>

#define LOOKOUT_NATIVE_ABI_VERSION 1u
#define LOOKOUT_NATIVE_VERSION_MAJOR 1u
#define LOOKOUT_NATIVE_VERSION_MINOR 0u
#define LOOKOUT_NATIVE_VERSION_PATCH 0u
#define LOOKOUT_NATIVE_VERSION_STRING "1.0.0"

#if defined(_WIN32) || defined(__CYGWIN__)
  #if defined(LOOKOUT_BUILDING_DLL)
    #define LOOKOUT_API __declspec(dllexport)
  #elif defined(LOOKOUT_STATIC)
    #define LOOKOUT_API
  #else
    #define LOOKOUT_API __declspec(dllimport)
  #endif
#else
  #if defined(__GNUC__) && __GNUC__ >= 4
    #define LOOKOUT_API __attribute__((visibility("default")))
  #else
    #define LOOKOUT_API
  #endif
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* Opaque handles owned by the library and released via matching destroy calls. */
typedef struct LookoutContext LookoutContext;
typedef struct LookoutCancelToken LookoutCancelToken;

typedef enum LookoutStatus {
  LOOKOUT_OK = 0,
  LOOKOUT_ERR_NULL_POINTER = 1,
  LOOKOUT_ERR_INVALID_ARGUMENT = 2,
  LOOKOUT_ERR_BUFFER_TOO_SMALL = 3,
  LOOKOUT_ERR_INTEGER_OVERFLOW = 4,
  LOOKOUT_ERR_OUT_OF_MEMORY = 5,
  LOOKOUT_ERR_CANCELLED = 6,
  LOOKOUT_ERR_ABI_MISMATCH = 7,
  LOOKOUT_ERR_INTERNAL = 8
} LookoutStatus;

typedef struct LookoutAbiInfo {
  uint32_t abi_version;
  uint32_t version_major;
  uint32_t version_minor;
  uint32_t version_patch;
  uint32_t hardware_threads;
  uint32_t reserved;
} LookoutAbiInfo;

typedef struct LookoutColorGradeParams {
  float exposure_ev;
  float lift_r;
  float lift_g;
  float lift_b;
  float gamma_r;
  float gamma_g;
  float gamma_b;
  float gain_r;
  float gain_g;
  float gain_b;
  float offset_r;
  float offset_g;
  float offset_b;
  float saturation;
} LookoutColorGradeParams;

typedef struct LookoutAudioGainLimitParams {
  float gain_db;
  float ceiling_dbfs;
  float attack_ms;
  float release_ms;
  int32_t enable_limiter;
} LookoutAudioGainLimitParams;

typedef struct LookoutAudioProcessStats {
  float peak_linear;
  float peak_dbfs;
  uint64_t clipped_samples;
  uint64_t processed_frames;
} LookoutAudioProcessStats;

typedef struct LookoutUnsharpParams {
  float amount;
  float sigma;
  float threshold;
} LookoutUnsharpParams;

typedef struct LookoutChromaKeyParams {
  float key_r;
  float key_g;
  float key_b;
  float similarity;
  float smoothness;
  float spill_suppression;
} LookoutChromaKeyParams;

typedef struct LookoutLut3DParams {
  int32_t lut_size;
  float intensity;
  int32_t tetrahedral;
} LookoutLut3DParams;

/* filter_kind: 0=bypass, 1=highpass, 2=lowpass, 3=bandpass, 4=notch, 5=lowshelf, 6=highshelf, 7=peaking */
typedef struct LookoutBiquadBandParams {
  int32_t filter_kind;
  float freq_hz;
  float q;
  float gain_db;
} LookoutBiquadBandParams;

/* ---- Version & ABI metadata ---- */
LOOKOUT_API LookoutStatus lookout_get_abi_info(LookoutAbiInfo* out_info);
LOOKOUT_API const char* lookout_version_string(void);
LOOKOUT_API const char* lookout_status_message(LookoutStatus status);

/* ---- Context lifecycle (thread-safe per-instance error state & thread cap) ---- */
LOOKOUT_API LookoutContext* lookout_create_context(uint32_t max_threads);
LOOKOUT_API void lookout_destroy_context(LookoutContext* ctx);
LOOKOUT_API const char* lookout_get_last_error(const LookoutContext* ctx);
LOOKOUT_API uint32_t lookout_get_context_max_threads(const LookoutContext* ctx);

/* ---- Cooperative atomic cancellation tokens ---- */
LOOKOUT_API LookoutCancelToken* lookout_create_cancel_token(void);
LOOKOUT_API void lookout_destroy_cancel_token(LookoutCancelToken* token);
LOOKOUT_API void lookout_cancel(LookoutCancelToken* token);
LOOKOUT_API void lookout_reset_cancel_token(LookoutCancelToken* token);
LOOKOUT_API int32_t lookout_is_cancelled(const LookoutCancelToken* token);

/* ---- Image processing: exact separable 1D Gaussian blur on RGBA8 ---- */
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
);

/* ---- Image processing: unsharp mask sharpen on RGBA8 ---- */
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
);

/* ---- Compositing: straight-alpha Porter-Duff source-over on RGBA8 ---- */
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
);

/* ---- VFX: YCbCr chroma key + spill suppression on RGBA8 ---- */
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
);

/* ---- Colour: linear-light Float32 RGBA exposure, lift/gamma/gain, offset & Rec.709 sat ---- */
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
);

/* ---- Colour: 3D LUT trilinear / tetrahedral interpolation on Float32 RGBA ---- */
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
);

/* ---- Audio DSP: stereo Float32 gain + peak limiter with envelope & stats ---- */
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
);

/* ---- Audio DSP: cascaded RBJ stereo Float32 biquad parametric/graphic EQ ---- */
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
);

/* ---- VFX Compositor C-ABI v1 Extensions (strictly additive; v1 layouts unchanged) ---- */

typedef enum LookoutSimdFlags {
  LOOKOUT_SIMD_NONE   = 0u,
  LOOKOUT_SIMD_SSE42  = 1u << 0,
  LOOKOUT_SIMD_AVX2   = 1u << 1,
  LOOKOUT_SIMD_FMA    = 1u << 2
} LookoutSimdFlags;

typedef struct LookoutSimdInfo {
  uint32_t simd_flags;
  uint32_t pool_workers;
  uint32_t active_avx2;
  uint32_t reserved;
} LookoutSimdInfo;

/* blend_mode: 0=normal, 1=additive, 2=screen, 3=multiply, 4=difference, 5=overlay, 6=darken, 7=lighten, 8=subtract, 9=under */
typedef struct LookoutMatteMorphParams {
  int32_t radius_px;   /* negative=erode, positive=dilate, 0=none */
  float feather_sigma; /* optional Gaussian matte feather */
} LookoutMatteMorphParams;

typedef struct LookoutZDefocusParams {
  float focal_depth;
  float focal_range;
  float max_radius;
  int32_t bokeh_blades; /* 0=disc, >=5=polygonal */
} LookoutZDefocusParams;

typedef struct LookoutRelightParams {
  float light_x;
  float light_y;
  float light_z;
  float color_r;
  float color_g;
  float color_b;
  float intensity;
  float ambient;
  float shininess;
  float specular_strength;
  float attenuation;
} LookoutRelightParams;

typedef struct LookoutLensDistortParams {
  float k1;
  float k2;
  float center_x; /* normalized 0..1 */
  float center_y; /* normalized 0..1 */
  float scale;
} LookoutLensDistortParams;

typedef struct LookoutIbkKeyParams {
  int32_t screen_mode; /* 0=green, 1=blue */
  float low_clip;
  float high_clip;
  float despill;
  float edge_gamma;
} LookoutIbkKeyParams;

LOOKOUT_API LookoutStatus lookout_get_simd_info(LookoutContext* ctx, LookoutSimdInfo* out_info);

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
);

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
);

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
);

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
);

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
);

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
);

/* Flattens CSR-packed deep samples (length pixel_count+1 offsets) into premultiplied linear RGBA float32 */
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
);

#ifdef __cplusplus
} /* extern "C" */
#endif

#endif /* LOOKOUT_C_API_H */
