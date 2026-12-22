//! Safe Rust FFI wrapper over `native/include/lookout_c_api.h` (ABI v1.0.0).
//!
//! Compiled ONLY when the optional Cargo feature `native-cpp` is enabled so
//! default Tauri builds remain completely independent of native C++ toolchains.
//!
//! NOTE: Rust compilation of this file has NOT been verified in the Linux
//! container because `rustc`/`cargo` are not installed there. Verify on a
//! Windows/Linux/macOS host with `cargo check --features native-cpp` after
//! building `lookout_core` via CMake.

use std::ffi::{CStr, c_char};
use std::fmt;
use std::ptr::NonNull;

pub const EXPECTED_ABI_VERSION: u32 = 1;

#[repr(C)]
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum LookoutStatus {
    Ok = 0,
    ErrNullPointer = 1,
    ErrInvalidArgument = 2,
    ErrBufferTooSmall = 3,
    ErrIntegerOverflow = 4,
    ErrOutOfMemory = 5,
    ErrCancelled = 6,
    ErrAbiMismatch = 7,
    ErrInternal = 8,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct LookoutAbiInfo {
    pub abi_version: u32,
    pub version_major: u32,
    pub version_minor: u32,
    pub version_patch: u32,
    pub hardware_threads: u32,
    pub reserved: u32,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct LookoutColorGradeParams {
    pub exposure_ev: f32,
    pub lift_r: f32,
    pub lift_g: f32,
    pub lift_b: f32,
    pub gamma_r: f32,
    pub gamma_g: f32,
    pub gamma_b: f32,
    pub gain_r: f32,
    pub gain_g: f32,
    pub gain_b: f32,
    pub offset_r: f32,
    pub offset_g: f32,
    pub offset_b: f32,
    pub saturation: f32,
}

impl Default for LookoutColorGradeParams {
    fn default() -> Self {
        Self {
            exposure_ev: 0.0,
            lift_r: 0.0,
            lift_g: 0.0,
            lift_b: 0.0,
            gamma_r: 1.0,
            gamma_g: 1.0,
            gamma_b: 1.0,
            gain_r: 1.0,
            gain_g: 1.0,
            gain_b: 1.0,
            offset_r: 0.0,
            offset_g: 0.0,
            offset_b: 0.0,
            saturation: 1.0,
        }
    }
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct LookoutAudioGainLimitParams {
    pub gain_db: f32,
    pub ceiling_dbfs: f32,
    pub attack_ms: f32,
    pub release_ms: f32,
    pub enable_limiter: i32,
}

#[repr(C)]
#[derive(Debug, Copy, Clone, Default)]
pub struct LookoutAudioProcessStats {
    pub peak_linear: f32,
    pub peak_dbfs: f32,
    pub clipped_samples: u64,
    pub processed_frames: u64,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct LookoutUnsharpParams {
    pub amount: f32,
    pub sigma: f32,
    pub threshold: f32,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct LookoutChromaKeyParams {
    pub key_r: f32,
    pub key_g: f32,
    pub key_b: f32,
    pub similarity: f32,
    pub smoothness: f32,
    pub spill_suppression: f32,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct LookoutLut3DParams {
    pub lut_size: i32,
    pub intensity: f32,
    pub tetrahedral: i32,
}

#[repr(C)]
#[derive(Debug, Copy, Clone)]
pub struct LookoutBiquadBandParams {
    pub filter_kind: i32,
    pub freq_hz: f32,
    pub q: f32,
    pub gain_db: f32,
}

#[repr(C)]
struct RawContext {
    _private: [u8; 0],
}

#[repr(C)]
struct RawCancelToken {
    _private: [u8; 0],
}

extern "C" {
    fn lookout_get_abi_info(out_info: *mut LookoutAbiInfo) -> LookoutStatus;
    fn lookout_version_string() -> *const c_char;
    fn lookout_status_message(status: LookoutStatus) -> *const c_char;

    fn lookout_create_context(max_threads: u32) -> *mut RawContext;
    fn lookout_destroy_context(ctx: *mut RawContext);
    fn lookout_get_last_error(ctx: *const RawContext) -> *const c_char;
    fn lookout_get_context_max_threads(ctx: *const RawContext) -> u32;

    fn lookout_create_cancel_token() -> *mut RawCancelToken;
    fn lookout_destroy_cancel_token(token: *mut RawCancelToken);
    fn lookout_cancel(token: *mut RawCancelToken);
    fn lookout_reset_cancel_token(token: *mut RawCancelToken);
    fn lookout_is_cancelled(token: *const RawCancelToken) -> i32;

    fn lookout_gaussian_blur_rgba8(
        ctx: *mut RawContext,
        src: *const u8,
        src_len: usize,
        dst: *mut u8,
        dst_len: usize,
        width: i32,
        height: i32,
        sigma: f32,
        cancel_token: *mut RawCancelToken,
    ) -> LookoutStatus;

    fn lookout_alpha_over_rgba8(
        ctx: *mut RawContext,
        base: *const u8,
        base_len: usize,
        foreground: *const u8,
        fg_len: usize,
        dst: *mut u8,
        dst_len: usize,
        width: i32,
        height: i32,
        opacity: f32,
        cancel_token: *mut RawCancelToken,
    ) -> LookoutStatus;

    fn lookout_color_grade_f32(
        ctx: *mut RawContext,
        src: *const f32,
        src_len_floats: usize,
        dst: *mut f32,
        dst_len_floats: usize,
        width: i32,
        height: i32,
        params: *const LookoutColorGradeParams,
        cancel_token: *mut RawCancelToken,
    ) -> LookoutStatus;

    fn lookout_audio_gain_limit_f32(
        ctx: *mut RawContext,
        in_left: *const f32,
        in_right: *const f32,
        out_left: *mut f32,
        out_right: *mut f32,
        frame_count: usize,
        sample_rate: f32,
        params: *const LookoutAudioGainLimitParams,
        out_stats: *mut LookoutAudioProcessStats,
        cancel_token: *mut RawCancelToken,
    ) -> LookoutStatus;

    fn lookout_unsharp_mask_rgba8(
        ctx: *mut RawContext,
        src: *const u8,
        src_len: usize,
        dst: *mut u8,
        dst_len: usize,
        width: i32,
        height: i32,
        params: *const LookoutUnsharpParams,
        cancel_token: *mut RawCancelToken,
    ) -> LookoutStatus;

    fn lookout_chroma_key_rgba8(
        ctx: *mut RawContext,
        src: *const u8,
        src_len: usize,
        dst: *mut u8,
        dst_len: usize,
        width: i32,
        height: i32,
        params: *const LookoutChromaKeyParams,
        cancel_token: *mut RawCancelToken,
    ) -> LookoutStatus;

    fn lookout_apply_lut3d_f32(
        ctx: *mut RawContext,
        src: *const f32,
        src_len_floats: usize,
        dst: *mut f32,
        dst_len_floats: usize,
        width: i32,
        height: i32,
        lut_rgb: *const f32,
        lut_len_floats: usize,
        params: *const LookoutLut3DParams,
        cancel_token: *mut RawCancelToken,
    ) -> LookoutStatus;

    fn lookout_audio_biquad_eq_f32(
        ctx: *mut RawContext,
        in_left: *const f32,
        in_right: *const f32,
        out_left: *mut f32,
        out_right: *mut f32,
        frame_count: usize,
        sample_rate: f32,
        bands: *const LookoutBiquadBandParams,
        band_count: usize,
        cancel_token: *mut RawCancelToken,
    ) -> LookoutStatus;
}

#[derive(Debug, Clone)]
pub struct NativeError {
    pub status: LookoutStatus,
    pub message: String,
}

impl fmt::Display for NativeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "LOOKOUT native error ({:?}): {}", self.status, self.message)
    }
}

impl std::error::Error for NativeError {}

unsafe fn cstr_to_string(ptr: *const c_char) -> String {
    if ptr.is_null() {
        return String::new();
    }
    CStr::from_ptr(ptr).to_string_lossy().into_owned()
}

pub fn get_abi_info() -> Result<LookoutAbiInfo, NativeError> {
    let mut info = LookoutAbiInfo {
        abi_version: 0,
        version_major: 0,
        version_minor: 0,
        version_patch: 0,
        hardware_threads: 0,
        reserved: 0,
    };
    let status = unsafe { lookout_get_abi_info(&mut info) };
    if status != LookoutStatus::Ok {
        let message = unsafe { cstr_to_string(lookout_status_message(status)) };
        return Err(NativeError { status, message });
    }
    Ok(info)
}

pub fn verify_abi() -> Result<LookoutAbiInfo, NativeError> {
    let info = get_abi_info()?;
    if info.abi_version != EXPECTED_ABI_VERSION {
        return Err(NativeError {
            status: LookoutStatus::ErrAbiMismatch,
            message: format!(
                "Expected ABI v{}, got v{}",
                EXPECTED_ABI_VERSION, info.abi_version
            ),
        });
    }
    Ok(info)
}

pub fn version_string() -> String {
    unsafe { cstr_to_string(lookout_version_string()) }
}

/// RAII wrapper around `LookoutCancelToken` backed by `std::atomic<int32_t>`.
pub struct CancelToken {
    ptr: NonNull<RawCancelToken>,
}

// CancelToken wraps an atomic flag exclusively; safe to send & share across threads.
unsafe impl Send for CancelToken {}
unsafe impl Sync for CancelToken {}

impl CancelToken {
    pub fn new() -> Result<Self, NativeError> {
        let raw = unsafe { lookout_create_cancel_token() };
        NonNull::new(raw)
            .map(|ptr| Self { ptr })
            .ok_or(NativeError {
                status: LookoutStatus::ErrOutOfMemory,
                message: "Failed to allocate LookoutCancelToken".to_string(),
            })
    }

    pub fn cancel(&self) {
        unsafe { lookout_cancel(self.ptr.as_ptr()) };
    }

    pub fn reset(&self) {
        unsafe { lookout_reset_cancel_token(self.ptr.as_ptr()) };
    }

    pub fn is_cancelled(&self) -> bool {
        unsafe { lookout_is_cancelled(self.ptr.as_ptr()) != 0 }
    }

    #[inline]
    fn as_ptr(&self) -> *mut RawCancelToken {
        self.ptr.as_ptr()
    }
}

impl Drop for CancelToken {
    fn drop(&mut self) {
        // NonNull guarantees non-null pointer and Drop runs exactly once per handle.
        unsafe { lookout_destroy_cancel_token(self.ptr.as_ptr()) };
    }
}

/// RAII wrapper around `LookoutContext`.
/// Owns per-context scratch pool and error buffer; mutex-protected inside C++20.
pub struct NativeContext {
    ptr: NonNull<RawContext>,
}

unsafe impl Send for NativeContext {}

impl NativeContext {
    pub fn new(max_threads: u32) -> Result<Self, NativeError> {
        let _ = verify_abi()?;
        let raw = unsafe { lookout_create_context(max_threads) };
        NonNull::new(raw)
            .map(|ptr| Self { ptr })
            .ok_or(NativeError {
                status: LookoutStatus::ErrOutOfMemory,
                message: "Failed to allocate LookoutContext".to_string(),
            })
    }

    pub fn max_threads(&self) -> u32 {
        unsafe { lookout_get_context_max_threads(self.ptr.as_ptr()) }
    }

    fn status_err(&self, status: LookoutStatus) -> NativeError {
        let detail = unsafe { cstr_to_string(lookout_get_last_error(self.ptr.as_ptr())) };
        let message = if detail.is_empty() {
            unsafe { cstr_to_string(lookout_status_message(status)) }
        } else {
            detail
        };
        NativeError { status, message }
    }

    fn checked_rgba_len(width: i32, height: i32) -> Result<usize, NativeError> {
        if width <= 0 || height <= 0 {
            return Err(NativeError {
                status: LookoutStatus::ErrInvalidArgument,
                message: "Dimensions must be positive.".to_string(),
            });
        }
        (width as usize)
            .checked_mul(height as usize)
            .and_then(|px| px.checked_mul(4))
            .ok_or(NativeError {
                status: LookoutStatus::ErrIntegerOverflow,
                message: "RGBA buffer size overflow.".to_string(),
            })
    }

    pub fn gaussian_blur_rgba8(
        &mut self,
        src: &[u8],
        dst: &mut [u8],
        width: i32,
        height: i32,
        sigma: f32,
        cancel: Option<&CancelToken>,
    ) -> Result<(), NativeError> {
        let required = Self::checked_rgba_len(width, height)?;
        if src.len() < required || dst.len() < required {
            return Err(NativeError {
                status: LookoutStatus::ErrBufferTooSmall,
                message: "src or dst buffer smaller than width*height*4.".to_string(),
            });
        }
        let tok = cancel.map_or(std::ptr::null_mut(), CancelToken::as_ptr);
        let status = unsafe {
            lookout_gaussian_blur_rgba8(
                self.ptr.as_ptr(),
                src.as_ptr(),
                src.len(),
                dst.as_mut_ptr(),
                dst.len(),
                width,
                height,
                sigma,
                tok,
            )
        };
        if status == LookoutStatus::Ok {
            Ok(())
        } else {
            Err(self.status_err(status))
        }
    }

    pub fn alpha_over_rgba8(
        &mut self,
        base: &[u8],
        foreground: &[u8],
        dst: &mut [u8],
        width: i32,
        height: i32,
        opacity: f32,
        cancel: Option<&CancelToken>,
    ) -> Result<(), NativeError> {
        let required = Self::checked_rgba_len(width, height)?;
        if base.len() < required || foreground.len() < required || dst.len() < required {
            return Err(NativeError {
                status: LookoutStatus::ErrBufferTooSmall,
                message: "One or more RGBA buffers smaller than width*height*4.".to_string(),
            });
        }
        let tok = cancel.map_or(std::ptr::null_mut(), CancelToken::as_ptr);
        let status = unsafe {
            lookout_alpha_over_rgba8(
                self.ptr.as_ptr(),
                base.as_ptr(),
                base.len(),
                foreground.as_ptr(),
                foreground.len(),
                dst.as_mut_ptr(),
                dst.len(),
                width,
                height,
                opacity,
                tok,
            )
        };
        if status == LookoutStatus::Ok {
            Ok(())
        } else {
            Err(self.status_err(status))
        }
    }

    pub fn color_grade_f32(
        &mut self,
        src: &[f32],
        dst: &mut [f32],
        width: i32,
        height: i32,
        params: &LookoutColorGradeParams,
        cancel: Option<&CancelToken>,
    ) -> Result<(), NativeError> {
        let required = Self::checked_rgba_len(width, height)?;
        if src.len() < required || dst.len() < required {
            return Err(NativeError {
                status: LookoutStatus::ErrBufferTooSmall,
                message: "Float32 RGBA buffer smaller than width*height*4.".to_string(),
            });
        }
        let tok = cancel.map_or(std::ptr::null_mut(), CancelToken::as_ptr);
        let status = unsafe {
            lookout_color_grade_f32(
                self.ptr.as_ptr(),
                src.as_ptr(),
                src.len(),
                dst.as_mut_ptr(),
                dst.len(),
                width,
                height,
                params,
                tok,
            )
        };
        if status == LookoutStatus::Ok {
            Ok(())
        } else {
            Err(self.status_err(status))
        }
    }

    pub fn audio_gain_limit_f32(
        &mut self,
        in_left: &[f32],
        in_right: &[f32],
        out_left: &mut [f32],
        out_right: &mut [f32],
        sample_rate: f32,
        params: &LookoutAudioGainLimitParams,
        cancel: Option<&CancelToken>,
    ) -> Result<LookoutAudioProcessStats, NativeError> {
        let frames = in_left.len();
        if in_right.len() != frames || out_left.len() < frames || out_right.len() < frames {
            return Err(NativeError {
                status: LookoutStatus::ErrBufferTooSmall,
                message: "Audio channel buffer length mismatch.".to_string(),
            });
        }
        let mut stats = LookoutAudioProcessStats::default();
        let tok = cancel.map_or(std::ptr::null_mut(), CancelToken::as_ptr);
        let status = unsafe {
            lookout_audio_gain_limit_f32(
                self.ptr.as_ptr(),
                in_left.as_ptr(),
                in_right.as_ptr(),
                out_left.as_mut_ptr(),
                out_right.as_mut_ptr(),
                frames,
                sample_rate,
                params,
                &mut stats,
                tok,
            )
        };
        if status == LookoutStatus::Ok {
            Ok(stats)
        } else {
            Err(self.status_err(status))
        }
    }

    pub fn unsharp_mask_rgba8(
        &mut self,
        src: &[u8],
        dst: &mut [u8],
        width: i32,
        height: i32,
        params: &LookoutUnsharpParams,
        cancel: Option<&CancelToken>,
    ) -> Result<(), NativeError> {
        let tok = cancel.map_or(std::ptr::null_mut(), CancelToken::as_ptr);
        let status = unsafe {
            lookout_unsharp_mask_rgba8(
                self.ptr.as_ptr(),
                src.as_ptr(),
                src.len(),
                dst.as_mut_ptr(),
                dst.len(),
                width,
                height,
                params,
                tok,
            )
        };
        if status == LookoutStatus::Ok {
            Ok(())
        } else {
            Err(self.status_err(status))
        }
    }

    pub fn chroma_key_rgba8(
        &mut self,
        src: &[u8],
        dst: &mut [u8],
        width: i32,
        height: i32,
        params: &LookoutChromaKeyParams,
        cancel: Option<&CancelToken>,
    ) -> Result<(), NativeError> {
        let tok = cancel.map_or(std::ptr::null_mut(), CancelToken::as_ptr);
        let status = unsafe {
            lookout_chroma_key_rgba8(
                self.ptr.as_ptr(),
                src.as_ptr(),
                src.len(),
                dst.as_mut_ptr(),
                dst.len(),
                width,
                height,
                params,
                tok,
            )
        };
        if status == LookoutStatus::Ok {
            Ok(())
        } else {
            Err(self.status_err(status))
        }
    }

    pub fn apply_lut3d_f32(
        &mut self,
        src: &[f32],
        dst: &mut [f32],
        width: i32,
        height: i32,
        lut_rgb: &[f32],
        params: &LookoutLut3DParams,
        cancel: Option<&CancelToken>,
    ) -> Result<(), NativeError> {
        let tok = cancel.map_or(std::ptr::null_mut(), CancelToken::as_ptr);
        let status = unsafe {
            lookout_apply_lut3d_f32(
                self.ptr.as_ptr(),
                src.as_ptr(),
                src.len(),
                dst.as_mut_ptr(),
                dst.len(),
                width,
                height,
                lut_rgb.as_ptr(),
                lut_rgb.len(),
                params,
                tok,
            )
        };
        if status == LookoutStatus::Ok {
            Ok(())
        } else {
            Err(self.status_err(status))
        }
    }

    pub fn audio_biquad_eq_f32(
        &mut self,
        in_left: &[f32],
        in_right: &[f32],
        out_left: &mut [f32],
        out_right: &mut [f32],
        sample_rate: f32,
        bands: &[LookoutBiquadBandParams],
        cancel: Option<&CancelToken>,
    ) -> Result<(), NativeError> {
        let frames = in_left.len();
        if in_right.len() != frames || out_left.len() < frames || out_right.len() < frames {
            return Err(NativeError {
                status: LookoutStatus::ErrBufferTooSmall,
                message: "Audio channel buffer length mismatch.".to_string(),
            });
        }
        let tok = cancel.map_or(std::ptr::null_mut(), CancelToken::as_ptr);
        let status = unsafe {
            lookout_audio_biquad_eq_f32(
                self.ptr.as_ptr(),
                in_left.as_ptr(),
                in_right.as_ptr(),
                out_left.as_mut_ptr(),
                out_right.as_mut_ptr(),
                frames,
                sample_rate,
                bands.as_ptr(),
                bands.len(),
                tok,
            )
        };
        if status == LookoutStatus::Ok {
            Ok(())
        } else {
            Err(self.status_err(status))
        }
    }
}

impl Drop for NativeContext {
    fn drop(&mut self) {
        unsafe { lookout_destroy_context(self.ptr.as_ptr()) };
    }
}

/* -------------------------------------------------------------------------- */
/* Tauri async command bridge (runs on tokio blocking pool, never UI thread)  */
/* -------------------------------------------------------------------------- */

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub struct NativeTaskRegistry {
    tokens: Mutex<HashMap<String, Arc<CancelToken>>>,
}

impl NativeTaskRegistry {
    fn register(&self, task_id: &str, token: Arc<CancelToken>) -> Result<(), String> {
        if task_id.trim().is_empty() {
            return Err("Native task_id must not be empty.".to_string());
        }
        let mut map = self
            .tokens
            .lock()
            .map_err(|_| "NativeTaskRegistry lock poisoned.".to_string())?;
        if map.contains_key(task_id) {
            return Err(format!("Native task_id '{}' is already active.", task_id));
        }
        map.insert(task_id.to_string(), token);
        Ok(())
    }

    fn remove(&self, task_id: &str) {
        if let Ok(mut map) = self.tokens.lock() {
            map.remove(task_id);
        }
    }

    pub fn active_count(&self) -> usize {
        self.tokens.lock().map(|m| m.len()).unwrap_or(0)
    }

    pub fn cancel(&self, task_id: &str) -> bool {
        if let Ok(map) = self.tokens.lock() {
            if let Some(tok) = map.get(task_id) {
                tok.cancel();
                return true;
            }
        }
        false
    }

    pub fn cancel_all(&self) {
        if let Ok(mut map) = self.tokens.lock() {
            for tok in map.values() {
                tok.cancel();
            }
            map.clear();
        }
    }
}

/// Ensures registered native tasks are cancelled and removed even if the Tauri
/// future is dropped, panics, or finishes via an error branch.
struct TaskGuard<'a> {
    registry: Option<&'a NativeTaskRegistry>,
    task_id: String,
    token: Arc<CancelToken>,
    completed: bool,
}

impl<'a> TaskGuard<'a> {
    fn new(
        registry: Option<&'a NativeTaskRegistry>,
        task_id: String,
        token: Arc<CancelToken>,
    ) -> Result<Self, String> {
        if let Some(reg) = registry {
            reg.register(&task_id, Arc::clone(&token))?;
        }
        Ok(Self {
            registry,
            task_id,
            token,
            completed: false,
        })
    }

    fn finish(&mut self) {
        self.completed = true;
    }
}

impl Drop for TaskGuard<'_> {
    fn drop(&mut self) {
        if !self.completed {
            self.token.cancel();
        }
        if let Some(reg) = self.registry {
            reg.remove(&self.task_id);
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct NativeAbiStatus {
    pub available: bool,
    pub abi_version: u32,
    pub version: String,
    pub hardware_threads: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorGradeParamsDto {
    #[serde(default)]
    pub exposure_ev: f32,
    #[serde(default)]
    pub lift_r: f32,
    #[serde(default)]
    pub lift_g: f32,
    #[serde(default)]
    pub lift_b: f32,
    #[serde(default = "default_one")]
    pub gamma_r: f32,
    #[serde(default = "default_one")]
    pub gamma_g: f32,
    #[serde(default = "default_one")]
    pub gamma_b: f32,
    #[serde(default = "default_one")]
    pub gain_r: f32,
    #[serde(default = "default_one")]
    pub gain_g: f32,
    #[serde(default = "default_one")]
    pub gain_b: f32,
    #[serde(default)]
    pub offset_r: f32,
    #[serde(default)]
    pub offset_g: f32,
    #[serde(default)]
    pub offset_b: f32,
    #[serde(default = "default_one")]
    pub saturation: f32,
}

fn default_one() -> f32 {
    1.0
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioGainLimitParamsDto {
    #[serde(default)]
    pub gain_db: f32,
    #[serde(default = "default_ceiling")]
    pub ceiling_dbfs: f32,
    #[serde(default = "default_attack")]
    pub attack_ms: f32,
    #[serde(default = "default_release")]
    pub release_ms: f32,
    #[serde(default = "default_limiter_on")]
    pub enable_limiter: i32,
}

fn default_ceiling() -> f32 {
    -0.1
}
fn default_attack() -> f32 {
    1.0
}
fn default_release() -> f32 {
    80.0
}
fn default_limiter_on() -> i32 {
    1
}

#[derive(Debug, Clone, Serialize)]
pub struct AudioStatsDto {
    pub peak_linear: f32,
    pub peak_dbfs: f32,
    pub clipped_samples: u64,
    pub processed_frames: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AudioProcessResponseDto {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub stats: AudioStatsDto,
}

#[tauri::command]
pub fn native_get_abi_info() -> Result<NativeAbiStatus, String> {
    let info = verify_abi().map_err(|e| e.to_string())?;
    Ok(NativeAbiStatus {
        available: true,
        abi_version: info.abi_version,
        version: version_string(),
        hardware_threads: info.hardware_threads,
    })
}

#[tauri::command]
pub fn native_cancel_task(
    registry: tauri::State<'_, NativeTaskRegistry>,
    task_id: String,
) -> Result<bool, String> {
    Ok(registry.cancel(&task_id))
}

#[tauri::command]
pub async fn native_gaussian_blur_rgba8(
    app: tauri::AppHandle,
    task_id: String,
    width: i32,
    height: i32,
    sigma: f32,
    max_threads: u32,
    data: Vec<u8>,
) -> Result<Vec<u8>, String> {
    use tauri::Manager;
    let token = Arc::new(CancelToken::new().map_err(|e| e.to_string())?);
    let reg_state = app.try_state::<NativeTaskRegistry>();
    let mut guard = TaskGuard::new(reg_state.as_deref(), task_id, Arc::clone(&token))?;
    let res = tokio::task::spawn_blocking(move || {
        let mut ctx = NativeContext::new(max_threads.max(1)).map_err(|e| e.to_string())?;
        let mut dst = vec![0u8; data.len()];
        ctx.gaussian_blur_rgba8(&data, &mut dst, width, height, sigma, Some(&token))
            .map_err(|e| e.to_string())?;
        Ok::<Vec<u8>, String>(dst)
    })
    .await
    .map_err(|e| format!("Blocking task join error: {}", e))?;
    guard.finish();
    res
}

#[tauri::command]
pub async fn native_alpha_over_rgba8(
    app: tauri::AppHandle,
    task_id: String,
    width: i32,
    height: i32,
    opacity: f32,
    max_threads: u32,
    base: Vec<u8>,
    foreground: Vec<u8>,
) -> Result<Vec<u8>, String> {
    use tauri::Manager;
    let token = Arc::new(CancelToken::new().map_err(|e| e.to_string())?);
    let reg_state = app.try_state::<NativeTaskRegistry>();
    let mut guard = TaskGuard::new(reg_state.as_deref(), task_id, Arc::clone(&token))?;
    let res = tokio::task::spawn_blocking(move || {
        let mut ctx = NativeContext::new(max_threads.max(1)).map_err(|e| e.to_string())?;
        let mut dst = vec![0u8; base.len()];
        ctx.alpha_over_rgba8(&base, &foreground, &mut dst, width, height, opacity, Some(&token))
            .map_err(|e| e.to_string())?;
        Ok::<Vec<u8>, String>(dst)
    })
    .await
    .map_err(|e| format!("Blocking task join error: {}", e))?;
    guard.finish();
    res
}

#[tauri::command]
pub async fn native_color_grade_f32(
    app: tauri::AppHandle,
    task_id: String,
    width: i32,
    height: i32,
    max_threads: u32,
    params: ColorGradeParamsDto,
    data: Vec<f32>,
) -> Result<Vec<f32>, String> {
    use tauri::Manager;
    let token = Arc::new(CancelToken::new().map_err(|e| e.to_string())?);
    let reg_state = app.try_state::<NativeTaskRegistry>();
    let mut guard = TaskGuard::new(reg_state.as_deref(), task_id, Arc::clone(&token))?;
    let c_params = LookoutColorGradeParams {
        exposure_ev: params.exposure_ev,
        lift_r: params.lift_r,
        lift_g: params.lift_g,
        lift_b: params.lift_b,
        gamma_r: params.gamma_r,
        gamma_g: params.gamma_g,
        gamma_b: params.gamma_b,
        gain_r: params.gain_r,
        gain_g: params.gain_g,
        gain_b: params.gain_b,
        offset_r: params.offset_r,
        offset_g: params.offset_g,
        offset_b: params.offset_b,
        saturation: params.saturation,
    };
    let res = tokio::task::spawn_blocking(move || {
        let mut ctx = NativeContext::new(max_threads.max(1)).map_err(|e| e.to_string())?;
        let mut dst = vec![0.0f32; data.len()];
        ctx.color_grade_f32(&data, &mut dst, width, height, &c_params, Some(&token))
            .map_err(|e| e.to_string())?;
        Ok::<Vec<f32>, String>(dst)
    })
    .await
    .map_err(|e| format!("Blocking task join error: {}", e))?;
    guard.finish();
    res
}

#[tauri::command]
pub async fn native_audio_gain_limit_f32(
    app: tauri::AppHandle,
    task_id: String,
    sample_rate: f32,
    params: AudioGainLimitParamsDto,
    in_left: Vec<f32>,
    in_right: Vec<f32>,
) -> Result<AudioProcessResponseDto, String> {
    use tauri::Manager;
    let token = Arc::new(CancelToken::new().map_err(|e| e.to_string())?);
    let reg_state = app.try_state::<NativeTaskRegistry>();
    let mut guard = TaskGuard::new(reg_state.as_deref(), task_id, Arc::clone(&token))?;
    let c_params = LookoutAudioGainLimitParams {
        gain_db: params.gain_db,
        ceiling_dbfs: params.ceiling_dbfs,
        attack_ms: params.attack_ms,
        release_ms: params.release_ms,
        enable_limiter: params.enable_limiter,
    };
    let res = tokio::task::spawn_blocking(move || {
        let mut ctx = NativeContext::new(1).map_err(|e| e.to_string())?;
        let frames = in_left.len();
        let mut out_left = vec![0.0f32; frames];
        let mut out_right = vec![0.0f32; frames];
        let stats = ctx
            .audio_gain_limit_f32(
                &in_left,
                &in_right,
                &mut out_left,
                &mut out_right,
                sample_rate,
                &c_params,
                Some(&token),
            )
            .map_err(|e| e.to_string())?;
        Ok::<AudioProcessResponseDto, String>(AudioProcessResponseDto {
            left: out_left,
            right: out_right,
            stats: AudioStatsDto {
                peak_linear: stats.peak_linear,
                peak_dbfs: stats.peak_dbfs,
                clipped_samples: stats.clipped_samples,
                processed_frames: stats.processed_frames,
            },
        })
    })
    .await
    .map_err(|e| format!("Blocking task join error: {}", e))?;
    guard.finish();
    res
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnsharpParamsDto {
    #[serde(default = "default_one")]
    pub amount: f32,
    #[serde(default = "default_one")]
    pub sigma: f32,
    #[serde(default)]
    pub threshold: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChromaKeyParamsDto {
    #[serde(default)]
    pub key_r: f32,
    #[serde(default = "default_key_g")]
    pub key_g: f32,
    #[serde(default)]
    pub key_b: f32,
    #[serde(default = "default_sim")]
    pub similarity: f32,
    #[serde(default = "default_smooth")]
    pub smoothness: f32,
    #[serde(default)]
    pub spill_suppression: f32,
}

fn default_key_g() -> f32 {
    255.0
}
fn default_sim() -> f32 {
    0.25
}
fn default_smooth() -> f32 {
    0.1
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lut3DParamsDto {
    pub lut_size: i32,
    #[serde(default = "default_one")]
    pub intensity: f32,
    #[serde(default = "default_limiter_on")]
    pub tetrahedral: i32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BiquadBandParamsDto {
    pub filter_kind: i32,
    pub freq_hz: f32,
    #[serde(default = "default_q")]
    pub q: f32,
    #[serde(default)]
    pub gain_db: f32,
}

fn default_q() -> f32 {
    0.707
}

#[derive(Debug, Clone, Serialize)]
pub struct StereoEqResponseDto {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
}

#[tauri::command]
pub async fn native_unsharp_mask_rgba8(
    app: tauri::AppHandle,
    task_id: String,
    width: i32,
    height: i32,
    max_threads: u32,
    params: UnsharpParamsDto,
    data: Vec<u8>,
) -> Result<Vec<u8>, String> {
    use tauri::Manager;
    let token = Arc::new(CancelToken::new().map_err(|e| e.to_string())?);
    let reg_state = app.try_state::<NativeTaskRegistry>();
    let mut guard = TaskGuard::new(reg_state.as_deref(), task_id, Arc::clone(&token))?;
    let c_params = LookoutUnsharpParams {
        amount: params.amount,
        sigma: params.sigma,
        threshold: params.threshold,
    };
    let res = tokio::task::spawn_blocking(move || {
        let mut ctx = NativeContext::new(max_threads.max(1)).map_err(|e| e.to_string())?;
        let mut dst = vec![0u8; data.len()];
        ctx.unsharp_mask_rgba8(&data, &mut dst, width, height, &c_params, Some(&token))
            .map_err(|e| e.to_string())?;
        Ok::<Vec<u8>, String>(dst)
    })
    .await
    .map_err(|e| format!("Blocking task join error: {}", e))?;
    guard.finish();
    res
}

#[tauri::command]
pub async fn native_chroma_key_rgba8(
    app: tauri::AppHandle,
    task_id: String,
    width: i32,
    height: i32,
    max_threads: u32,
    params: ChromaKeyParamsDto,
    data: Vec<u8>,
) -> Result<Vec<u8>, String> {
    use tauri::Manager;
    let token = Arc::new(CancelToken::new().map_err(|e| e.to_string())?);
    let reg_state = app.try_state::<NativeTaskRegistry>();
    let mut guard = TaskGuard::new(reg_state.as_deref(), task_id, Arc::clone(&token))?;
    let c_params = LookoutChromaKeyParams {
        key_r: params.key_r,
        key_g: params.key_g,
        key_b: params.key_b,
        similarity: params.similarity,
        smoothness: params.smoothness,
        spill_suppression: params.spill_suppression,
    };
    let res = tokio::task::spawn_blocking(move || {
        let mut ctx = NativeContext::new(max_threads.max(1)).map_err(|e| e.to_string())?;
        let mut dst = vec![0u8; data.len()];
        ctx.chroma_key_rgba8(&data, &mut dst, width, height, &c_params, Some(&token))
            .map_err(|e| e.to_string())?;
        Ok::<Vec<u8>, String>(dst)
    })
    .await
    .map_err(|e| format!("Blocking task join error: {}", e))?;
    guard.finish();
    res
}

#[tauri::command]
pub async fn native_apply_lut3d_f32(
    app: tauri::AppHandle,
    task_id: String,
    width: i32,
    height: i32,
    max_threads: u32,
    params: Lut3DParamsDto,
    lut_rgb: Vec<f32>,
    data: Vec<f32>,
) -> Result<Vec<f32>, String> {
    use tauri::Manager;
    let token = Arc::new(CancelToken::new().map_err(|e| e.to_string())?);
    let reg_state = app.try_state::<NativeTaskRegistry>();
    let mut guard = TaskGuard::new(reg_state.as_deref(), task_id, Arc::clone(&token))?;
    let c_params = LookoutLut3DParams {
        lut_size: params.lut_size,
        intensity: params.intensity,
        tetrahedral: params.tetrahedral,
    };
    let res = tokio::task::spawn_blocking(move || {
        let mut ctx = NativeContext::new(max_threads.max(1)).map_err(|e| e.to_string())?;
        let mut dst = vec![0.0f32; data.len()];
        ctx.apply_lut3d_f32(&data, &mut dst, width, height, &lut_rgb, &c_params, Some(&token))
            .map_err(|e| e.to_string())?;
        Ok::<Vec<f32>, String>(dst)
    })
    .await
    .map_err(|e| format!("Blocking task join error: {}", e))?;
    guard.finish();
    res
}

#[tauri::command]
pub async fn native_audio_biquad_eq_f32(
    app: tauri::AppHandle,
    task_id: String,
    sample_rate: f32,
    bands: Vec<BiquadBandParamsDto>,
    in_left: Vec<f32>,
    in_right: Vec<f32>,
) -> Result<StereoEqResponseDto, String> {
    use tauri::Manager;
    let token = Arc::new(CancelToken::new().map_err(|e| e.to_string())?);
    let reg_state = app.try_state::<NativeTaskRegistry>();
    let mut guard = TaskGuard::new(reg_state.as_deref(), task_id, Arc::clone(&token))?;
    let c_bands: Vec<LookoutBiquadBandParams> = bands
        .into_iter()
        .map(|b| LookoutBiquadBandParams {
            filter_kind: b.filter_kind,
            freq_hz: b.freq_hz,
            q: b.q,
            gain_db: b.gain_db,
        })
        .collect();
    let res = tokio::task::spawn_blocking(move || {
        let mut ctx = NativeContext::new(1).map_err(|e| e.to_string())?;
        let frames = in_left.len();
        let mut out_left = vec![0.0f32; frames];
        let mut out_right = vec![0.0f32; frames];
        ctx.audio_biquad_eq_f32(
            &in_left,
            &in_right,
            &mut out_left,
            &mut out_right,
            sample_rate,
            &c_bands,
            Some(&token),
        )
        .map_err(|e| e.to_string())?;
        Ok::<StereoEqResponseDto, String>(StereoEqResponseDto {
            left: out_left,
            right: out_right,
        })
    })
    .await
    .map_err(|e| format!("Blocking task join error: {}", e))?;
    guard.finish();
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::mem::size_of;

    #[test]
    fn abi_struct_sizes_match_c_header() {
        assert_eq!(size_of::<LookoutAbiInfo>(), 24);
        assert_eq!(size_of::<LookoutColorGradeParams>(), 56);
        assert_eq!(size_of::<LookoutAudioGainLimitParams>(), 20);
        assert_eq!(size_of::<LookoutAudioProcessStats>(), 24);
        assert_eq!(size_of::<LookoutUnsharpParams>(), 12);
        assert_eq!(size_of::<LookoutChromaKeyParams>(), 24);
        assert_eq!(size_of::<LookoutLut3DParams>(), 12);
        assert_eq!(size_of::<LookoutBiquadBandParams>(), 16);
    }

    #[test]
    fn abi_and_all_four_ops_execute() {
        let info = verify_abi().expect("ABI v1 should verify");
        assert_eq!(info.abi_version, EXPECTED_ABI_VERSION);
        assert!(info.hardware_threads >= 1);

        let mut ctx = NativeContext::new(2).expect("context");
        let tok = CancelToken::new().expect("token");
        let w = 16i32;
        let h = 16i32;
        let src = vec![128u8; (w * h * 4) as usize];
        let mut dst = vec![0u8; src.len()];
        ctx.gaussian_blur_rgba8(&src, &mut dst, w, h, 1.5, Some(&tok))
            .expect("blur");
        assert_eq!(dst[0], 128);

        ctx.alpha_over_rgba8(&src, &src, &mut dst, w, h, 0.5, Some(&tok))
            .expect("alpha_over");
        assert_eq!(dst[3], 192);

        let fsrc = vec![0.25f32; (w * h * 4) as usize];
        let mut fdst = vec![0.0f32; fsrc.len()];
        let gp = LookoutColorGradeParams {
            exposure_ev: 1.0,
            ..Default::default()
        };
        ctx.color_grade_f32(&fsrc, &mut fdst, w, h, &gp, Some(&tok))
            .expect("color_grade");
        assert!((fdst[0] - 0.5).abs() < 1e-4);

        let in_l = vec![0.5f32; 512];
        let in_r = vec![0.4f32; 512];
        let mut out_l = vec![0.0f32; 512];
        let mut out_r = vec![0.0f32; 512];
        let ap = LookoutAudioGainLimitParams {
            gain_db: 6.0,
            ceiling_dbfs: -1.0,
            attack_ms: 1.0,
            release_ms: 80.0,
            enable_limiter: 1,
        };
        let stats = ctx
            .audio_gain_limit_f32(&in_l, &in_r, &mut out_l, &mut out_r, 48000.0, &ap, Some(&tok))
            .expect("audio");
        assert_eq!(stats.processed_frames, 512);
        assert!(stats.peak_linear <= 10.0f32.powf(-1.0 / 20.0) + 1e-4);

        let up = LookoutUnsharpParams {
            amount: 1.0,
            sigma: 1.0,
            threshold: 0.0,
        };
        ctx.unsharp_mask_rgba8(&src, &mut dst, w, h, &up, Some(&tok))
            .expect("unsharp");

        let ck = LookoutChromaKeyParams {
            key_r: 0.0,
            key_g: 255.0,
            key_b: 0.0,
            similarity: 0.25,
            smoothness: 0.1,
            spill_suppression: 0.5,
        };
        ctx.chroma_key_rgba8(&src, &mut dst, w, h, &ck, Some(&tok))
            .expect("chroma_key");

        let mut lut_rgb = Vec::with_capacity(2 * 2 * 2 * 3);
        for bi in 0..2 {
            for gi in 0..2 {
                for ri in 0..2 {
                    lut_rgb.push(ri as f32);
                    lut_rgb.push(gi as f32);
                    lut_rgb.push(bi as f32);
                }
            }
        }
        let lp = LookoutLut3DParams {
            lut_size: 2,
            intensity: 1.0,
            tetrahedral: 1,
        };
        ctx.apply_lut3d_f32(&fsrc, &mut fdst, w, h, &lut_rgb, &lp, Some(&tok))
            .expect("lut3d");
        assert!((fdst[0] - 0.25).abs() < 1e-4);

        let bands = [LookoutBiquadBandParams {
            filter_kind: 7,
            freq_hz: 1000.0,
            q: 1.4,
            gain_db: 3.0,
        }];
        ctx.audio_biquad_eq_f32(&in_l, &in_r, &mut out_l, &mut out_r, 48000.0, &bands, Some(&tok))
            .expect("biquad_eq");

        // Cancellation & bounds checks
        tok.cancel();
        let err = ctx
            .gaussian_blur_rgba8(&src, &mut dst, w, h, 1.5, Some(&tok))
            .unwrap_err();
        assert_eq!(err.status, LookoutStatus::ErrCancelled);
        tok.reset();
        let short = [0u8; 4];
        let err2 = ctx
            .gaussian_blur_rgba8(&short, &mut dst, w, h, 1.5, Some(&tok))
            .unwrap_err();
        assert_eq!(err2.status, LookoutStatus::ErrBufferTooSmall);

        // Partial overlap & non-finite param validation
        let mut overlap = vec![128u8; (w * h * 4) as usize + 4];
        let overlap_err = unsafe {
            lookout_gaussian_blur_rgba8(
                ctx.ptr.as_ptr(),
                overlap.as_ptr(),
                (w * h * 4) as usize,
                overlap.as_mut_ptr().add(4),
                (w * h * 4) as usize,
                w,
                h,
                1.0,
                std::ptr::null_mut(),
            )
        };
        assert_eq!(overlap_err, LookoutStatus::ErrInvalidArgument);

        let bad_gp = LookoutColorGradeParams {
            lift_r: f32::NAN,
            ..Default::default()
        };
        let err3 = ctx
            .color_grade_f32(&fsrc, &mut fdst, w, h, &bad_gp, None)
            .unwrap_err();
        assert_eq!(err3.status, LookoutStatus::ErrInvalidArgument);

        let bad_ap = LookoutAudioGainLimitParams {
            attack_ms: f32::NAN,
            ..ap
        };
        let err4 = ctx
            .audio_gain_limit_f32(&in_l, &in_r, &mut out_l, &mut out_r, 48000.0, &bad_ap, None)
            .unwrap_err();
        assert_eq!(err4.status, LookoutStatus::ErrInvalidArgument);
    }

    #[test]
    fn task_registry_guard_prevents_leaks_and_duplicates() {
        let reg = NativeTaskRegistry::default();
        let tok1 = Arc::new(CancelToken::new().expect("tok1"));
        let tok2 = Arc::new(CancelToken::new().expect("tok2"));
        assert!(reg.register("", Arc::clone(&tok1)).is_err());

        {
            let _guard = TaskGuard::new(Some(&reg), "job-1".to_string(), Arc::clone(&tok1))
                .expect("guard");
            assert_eq!(reg.active_count(), 1);
            assert!(reg.register("job-1", Arc::clone(&tok2)).is_err());
            assert!(reg.cancel("job-1"));
            assert!(tok1.is_cancelled());
        }
        // Dropping incomplete guard automatically cancels and unregisters.
        assert_eq!(reg.active_count(), 0);

        let tok3 = Arc::new(CancelToken::new().expect("tok3"));
        {
            let mut guard = TaskGuard::new(Some(&reg), "job-2".to_string(), Arc::clone(&tok3))
                .expect("guard2");
            guard.finish();
        }
        assert!(!tok3.is_cancelled());
        assert_eq!(reg.active_count(), 0);
    }
}
