use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStderr, Command, Stdio};
use std::sync::Mutex;
use std::thread::JoinHandle;
use tauri::State;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSettings {
    pub container: String,
    pub codec: String,
    pub audio_codec: String,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub bitrate_mbps: f64,
    pub quality: String,
    pub encoding_profile: String,
    pub audio_sample_rate: u32,
    pub audio_bitrate_kbps: u32,
    pub color_space: String,
    pub range: String,
    pub filename: String,
    pub output_folder: Option<String>,
    pub encoding_mode: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoCodecSupport {
    pub h264: bool,
    pub hevc: bool,
    pub av1: bool,
    pub vp9: bool,
    pub prores: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioCodecSupport {
    pub aac: bool,
    pub pcm: bool,
    pub opus: bool,
    pub wav: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegCapabilities {
    pub available: bool,
    pub runtime: String,
    pub version: Option<String>,
    pub ffprobe_available: bool,
    pub video_codecs: VideoCodecSupport,
    pub audio_codecs: AudioCodecSupport,
    pub hardware_encoders: Vec<String>,
    pub hardware_decoders: Vec<String>,
    pub default_output_dir: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaProbeResult {
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub codec: String,
    pub audio_codec: Option<String>,
    pub audio_channels: Option<u32>,
    pub sample_rate: Option<u32>,
    pub color_space: Option<String>,
    pub file_size_bytes: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportValidationReport {
    pub probed: bool,
    pub passed: bool,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub duration_sec: Option<f64>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub audio_sample_rate: Option<u32>,
    pub audio_channels: Option<u32>,
    pub color_space: Option<String>,
    pub file_size_bytes: u64,
    pub issues: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeExportSession {
    pub job_id: String,
    pub output_path: String,
    pub container: String,
    pub resolved_encoder: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeExportStatus {
    pub job_id: String,
    pub state: String,
    pub frames_received: u32,
    pub total_frames: u32,
    pub output_bytes: Option<u64>,
    pub output_path: Option<String>,
    pub resolved_encoder: Option<String>,
    pub validation: Option<ExportValidationReport>,
    pub error: Option<String>,
}

pub struct ActiveExportJob {
    pub settings: ExportSettings,
    pub resolved_encoder: String,
    pub expected_frame_bytes: usize,
    pub total_frames: u32,
    pub frames_received: u32,
    pub video_temp_path: PathBuf,
    pub audio_temp_path: Option<PathBuf>,
    pub output_path: PathBuf,
    pub child: Option<Child>,
    pub stderr_handle: Option<JoinHandle<String>>,
}

const MAX_ACTIVE_EXPORT_JOBS: usize = 3;
const MAX_STDERR_TAIL_BYTES: usize = 16 * 1024;

fn spawn_stderr_drain(mut stderr: ChildStderr) -> JoinHandle<String> {
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        while let Ok(n) = stderr.read(&mut chunk) {
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
            if buf.len() > MAX_STDERR_TAIL_BYTES * 2 {
                let keep_from = buf.len() - MAX_STDERR_TAIL_BYTES;
                buf.drain(0..keep_from);
            }
        }
        if buf.len() > MAX_STDERR_TAIL_BYTES {
            let keep_from = buf.len() - MAX_STDERR_TAIL_BYTES;
            buf.drain(0..keep_from);
        }
        String::from_utf8_lossy(&buf).trim().to_string()
    })
}

#[derive(Default)]
pub struct ExportJobRegistry {
    pub jobs: HashMap<String, ActiveExportJob>,
}

impl ExportJobRegistry {
    pub fn cleanup_all(&mut self) {
        for (_, mut job) in self.jobs.drain() {
            if let Some(mut child) = job.child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
            if let Some(handle) = job.stderr_handle.take() {
                let _ = handle.join();
            }
            let _ = fs::remove_file(&job.video_temp_path);
            if let Some(a) = job.audio_temp_path {
                let _ = fs::remove_file(a);
            }
        }
    }
}

fn sanitize_filename(raw: &str) -> String {
    let clean: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = clean.trim_start_matches('.');
    if trimmed.is_empty() {
        "LOOKOUT_Master".to_string()
    } else {
        trimmed.chars().take(96).collect()
    }
}

fn default_export_dir() -> PathBuf {
    dirs::video_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("LOOKOUT Exports")
}

fn parse_ffmpeg_encoder_set(encoders_output: &str) -> HashSet<String> {
    let mut set = HashSet::new();
    for line in encoders_output.lines() {
        let mut parts = line.split_whitespace();
        let (Some(flags), Some(name)) = (parts.next(), parts.next()) else {
            continue;
        };
        let bytes = flags.as_bytes();
        if bytes.len() == 6
            && matches!(bytes[0], b'V' | b'A' | b'S' | b'.')
            && bytes[1..]
                .iter()
                .all(|b| matches!(b, b'F' | b'S' | b'X' | b'B' | b'D' | b'.'))
            && name != "="
            && name != "------"
        {
            set.insert(name.to_string());
        }
    }
    set
}

fn validate_output_folder(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Invalid output folder path.".to_string());
    }
    let path = PathBuf::from(trimmed);
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Output folder path must not contain parent directory traversal ('..').".to_string());
    }
    if path.parent().is_none() {
        return Err("Output folder cannot be a bare filesystem root directory.".to_string());
    }
    let mut existing: &Path = path.as_path();
    let mut remainder: Vec<std::ffi::OsString> = Vec::new();
    while !existing.exists() {
        let name = existing
            .file_name()
            .ok_or_else(|| "Output folder does not have a valid existing parent directory.".to_string())?;
        remainder.push(name.to_os_string());
        existing = existing
            .parent()
            .ok_or_else(|| "Output folder does not have an existing parent directory.".to_string())?;
    }
    let canon_target = if existing.as_os_str().is_empty() {
        Path::new(".")
    } else {
        existing
    };
    let mut resolved = fs::canonicalize(canon_target)
        .map_err(|e| format!("Invalid output folder ancestor: {e}"))?;
    for part in remainder.into_iter().rev() {
        resolved.push(part);
    }
    if resolved.parent().is_none() {
        return Err("Output folder cannot resolve to a bare filesystem root directory.".to_string());
    }
    Ok(resolved)
}

fn resolve_video_encoder(codec: &str, encoding_mode: &str, hw_encoders: &[String]) -> String {
    let allow_hw = encoding_mode != "software";
    let find_hw = |candidates: &[&str]| -> Option<String> {
        for c in candidates {
            if hw_encoders.iter().any(|h| h == c) {
                return Some((*c).to_string());
            }
        }
        None
    };

    match codec {
        "prores" => "prores_ks".to_string(),
        "hevc" => {
            if allow_hw {
                if let Some(hw) = find_hw(&["hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_vaapi"]) {
                    return hw;
                }
            }
            "libx265".to_string()
        }
        "av1" => {
            if allow_hw {
                if let Some(hw) = find_hw(&["av1_nvenc", "av1_qsv", "av1_amf", "av1_vaapi"]) {
                    return hw;
                }
            }
            "libsvtav1".to_string()
        }
        "vp9" => {
            if allow_hw {
                if let Some(hw) = find_hw(&["vp9_vaapi", "vp9_qsv"]) {
                    return hw;
                }
            }
            "libvpx-vp9".to_string()
        }
        _ => {
            if allow_hw {
                if let Some(hw) = find_hw(&["h264_nvenc", "h264_qsv", "h264_amf", "h264_vaapi"]) {
                    return hw;
                }
            }
            "libx264".to_string()
        }
    }
}

fn configure_subprocess(cmd: &mut Command) -> &mut Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW prevents flashing console windows during desktop FFmpeg/FFprobe calls.
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

#[tauri::command]
pub fn detect_ffmpeg_capabilities() -> FfmpegCapabilities {
    let mut version_cmd = Command::new("ffmpeg");
    version_cmd.arg("-version");
    let version_out = configure_subprocess(&mut version_cmd).output();

    let mut encoders_cmd = Command::new("ffmpeg");
    encoders_cmd.args(["-hide_banner", "-encoders"]);
    let encoders_out = configure_subprocess(&mut encoders_cmd).output();

    let mut hwaccels_cmd = Command::new("ffmpeg");
    hwaccels_cmd.args(["-hide_banner", "-hwaccels"]);
    let hwaccels_out = configure_subprocess(&mut hwaccels_cmd).output();

    let mut ffprobe_cmd = Command::new("ffprobe");
    ffprobe_cmd.arg("-version");
    let ffprobe_available = configure_subprocess(&mut ffprobe_cmd)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    match (version_out, encoders_out) {
        (Ok(v), Ok(e)) if v.status.success() && e.status.success() => {
            let ver_str = String::from_utf8_lossy(&v.stdout)
                .lines()
                .next()
                .map(|s| s.trim().to_string());
            let enc = String::from_utf8_lossy(&e.stdout);
            let encoder_set = parse_ffmpeg_encoder_set(&enc);
            let has = |token: &str| encoder_set.contains(token);

            let mut hw = Vec::new();
            for candidate in [
                "h264_nvenc",
                "hevc_nvenc",
                "av1_nvenc",
                "h264_amf",
                "hevc_amf",
                "av1_amf",
                "h264_qsv",
                "hevc_qsv",
                "av1_qsv",
                "h264_vaapi",
                "hevc_vaapi",
                "av1_vaapi",
                "vp9_vaapi",
            ] {
                if has(candidate) {
                    hw.push(candidate.to_string());
                }
            }

            let hw_decoders: Vec<String> = match hwaccels_out {
                Ok(h) if h.status.success() => String::from_utf8_lossy(&h.stdout)
                    .lines()
                    .map(|l| l.trim().to_lowercase())
                    .filter(|l| !l.is_empty() && !l.starts_with("hardware acceleration"))
                    .collect(),
                _ => Vec::new(),
            };

            FfmpegCapabilities {
                available: true,
                runtime: "tauri".to_string(),
                version: ver_str,
                ffprobe_available,
                video_codecs: VideoCodecSupport {
                    h264: has("libx264") || hw.iter().any(|x| x.starts_with("h264_")),
                    hevc: has("libx265") || hw.iter().any(|x| x.starts_with("hevc_")),
                    av1: has("libsvtav1") || has("libaom-av1") || hw.iter().any(|x| x.starts_with("av1_")),
                    vp9: has("libvpx-vp9") || hw.iter().any(|x| x.starts_with("vp9_")),
                    prores: has("prores_ks") || has("prores"),
                },
                audio_codecs: AudioCodecSupport {
                    aac: has("aac"),
                    pcm: has("pcm_s16le"),
                    opus: has("libopus"),
                    wav: has("pcm_s16le"),
                },
                hardware_encoders: hw,
                hardware_decoders: hw_decoders,
                default_output_dir: Some(default_export_dir().to_string_lossy().to_string()),
            }
        }
        _ => FfmpegCapabilities {
            available: false,
            runtime: "tauri".to_string(),
            version: None,
            ffprobe_available: false,
            video_codecs: VideoCodecSupport {
                h264: false,
                hevc: false,
                av1: false,
                vp9: false,
                prores: false,
            },
            audio_codecs: AudioCodecSupport {
                aac: false,
                pcm: false,
                opus: false,
                wav: false,
            },
            hardware_encoders: Vec::new(),
            hardware_decoders: Vec::new(),
            default_output_dir: Some(default_export_dir().to_string_lossy().to_string()),
        },
    }
}

#[tauri::command]
pub fn probe_media_file(path: String) -> Result<MediaProbeResult, String> {
    if path.contains('\0') {
        return Err("Invalid media path containing null byte.".to_string());
    }
    let canonical = fs::canonicalize(&path).map_err(|e| format!("Invalid media path: {e}"))?;
    if !canonical.is_file() {
        return Err("Target path is not a regular file.".to_string());
    }
    let mut probe_cmd = Command::new("ffprobe");
    probe_cmd
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(&canonical);
    let output = configure_subprocess(&mut probe_cmd)
        .output()
        .map_err(|e| format!("Failed to invoke ffprobe: {e}"))?;

    if !output.status.success() {
        return Err("ffprobe could not parse media metadata.".to_string());
    }

    let json: serde_json::Value =
        serde_json::from_slice(&output.stdout).map_err(|e| format!("Invalid ffprobe JSON: {e}"))?;

    let streams = json["streams"].as_array().cloned().unwrap_or_default();
    let v_stream = streams.iter().find(|s| s["codec_type"] == "video");
    let a_stream = streams.iter().find(|s| s["codec_type"] == "audio");

    let width = v_stream.and_then(|s| s["width"].as_u64()).unwrap_or(0) as u32;
    let height = v_stream.and_then(|s| s["height"].as_u64()).unwrap_or(0) as u32;
    let codec = v_stream
        .or(a_stream)
        .and_then(|s| s["codec_name"].as_str())
        .unwrap_or("unknown")
        .to_uppercase();

    let fps = v_stream
        .and_then(|s| s["r_frame_rate"].as_str())
        .and_then(|rate| {
            let mut parts = rate.split('/');
            let num: f64 = parts.next()?.parse().ok()?;
            let den: f64 = parts.next().unwrap_or("1").parse().ok()?;
            if den > 0.0 { Some(num / den) } else { None }
        })
        .unwrap_or(30.0);

    let duration_sec = json["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);
    let file_size_bytes = fs::metadata(&canonical).ok().map(|m| m.len());

    let audio_codec = a_stream
        .and_then(|s| s["codec_name"].as_str())
        .map(|s| s.to_uppercase());

    Ok(MediaProbeResult {
        duration_sec,
        width,
        height,
        fps,
        codec,
        audio_codec,
        audio_channels: a_stream.and_then(|s| s["channels"].as_u64()).map(|v| v as u32),
        sample_rate: a_stream
            .and_then(|s| s["sample_rate"].as_str())
            .and_then(|s| s.parse::<u32>().ok()),
        color_space: v_stream
            .and_then(|s| s["color_space"].as_str())
            .map(|s| s.to_string()),
        file_size_bytes,
    })
}

fn validate_output_with_ffprobe(output_path: &PathBuf, settings: &ExportSettings) -> ExportValidationReport {
    let size = fs::metadata(output_path).map(|m| m.len()).unwrap_or(0);
    if size == 0 {
        return ExportValidationReport {
            probed: false,
            passed: false,
            width: None,
            height: None,
            fps: None,
            duration_sec: None,
            video_codec: None,
            audio_codec: None,
            audio_sample_rate: None,
            audio_channels: None,
            color_space: None,
            file_size_bytes: 0,
            issues: vec!["Output file is empty or missing.".to_string()],
        };
    }

    match probe_media_file(output_path.to_string_lossy().to_string()) {
        Ok(info) => {
            let mut issues = Vec::new();
            let exp_w = settings.width.clamp(64, 7680) & !1;
            let exp_h = settings.height.clamp(64, 4320) & !1;
            if info.width != exp_w || info.height != exp_h {
                issues.push(format!(
                    "Resolution mismatch: expected {}x{}, probed {}x{}",
                    exp_w, exp_h, info.width, info.height
                ));
            }
            if info.duration_sec <= 0.0 {
                issues.push("Probed duration is 0 seconds.".to_string());
            }
            ExportValidationReport {
                probed: true,
                passed: issues.is_empty(),
                width: Some(info.width),
                height: Some(info.height),
                fps: Some(info.fps),
                duration_sec: Some(info.duration_sec),
                video_codec: Some(info.codec),
                audio_codec: info.audio_codec,
                audio_sample_rate: info.sample_rate,
                audio_channels: info.audio_channels,
                color_space: info.color_space,
                file_size_bytes: size,
                issues,
            }
        }
        Err(err) => ExportValidationReport {
            probed: false,
            passed: false,
            width: None,
            height: None,
            fps: None,
            duration_sec: None,
            video_codec: None,
            audio_codec: None,
            audio_sample_rate: None,
            audio_channels: None,
            color_space: None,
            file_size_bytes: size,
            issues: vec![format!("ffprobe validation failed: {err}")],
        },
    }
}

#[tauri::command]
pub fn start_ffmpeg_export(
    settings: ExportSettings,
    total_frames: u32,
    registry: State<'_, Mutex<ExportJobRegistry>>,
) -> Result<NativeExportSession, String> {
    {
        let guard = registry.lock().map_err(|_| "Export registry lock poisoned")?;
        if guard.jobs.len() >= MAX_ACTIVE_EXPORT_JOBS {
            return Err(format!("Maximum concurrent export jobs ({MAX_ACTIVE_EXPORT_JOBS}) reached."));
        }
    }
    let out_dir = match &settings.output_folder {
        Some(dir) if !dir.trim().is_empty() => validate_output_folder(dir)?,
        _ => default_export_dir(),
    };
    fs::create_dir_all(&out_dir).map_err(|e| format!("Unable to create output directory: {e}"))?;

    let ext = match settings.container.as_str() {
        "mov" => "mov",
        "webm" => "webm",
        _ => "mp4",
    };

    let job_id = Uuid::new_v4().to_string();
    let safe_name = sanitize_filename(&settings.filename);
    let video_temp_path = std::env::temp_dir().join(format!("lookout_{job_id}_video.{ext}"));
    let output_path = out_dir.join(format!("{safe_name}.{ext}"));

    let caps = detect_ffmpeg_capabilities();
    let mode = settings.encoding_mode.as_deref().unwrap_or("auto");
    let resolved_encoder = resolve_video_encoder(&settings.codec, mode, &caps.hardware_encoders);

    let w = settings.width.clamp(64, 7680) & !1;
    let h = settings.height.clamp(64, 4320) & !1;
    let fps = settings.fps.clamp(1.0, 120.0);
    let bitrate_k = ((settings.bitrate_mbps.clamp(0.5, 400.0)) * 1000.0).round() as u32;

    let mut args: Vec<String> = vec![
        "-y".into(),
        "-f".into(),
        "rawvideo".into(),
        "-pixel_format".into(),
        "rgba".into(),
        "-video_size".into(),
        format!("{w}x{h}"),
        "-framerate".into(),
        format!("{fps:.3}"),
        "-i".into(),
        "pipe:0".into(),
    ];

    match resolved_encoder.as_str() {
        "prores_ks" => {
            let profile = match settings.encoding_profile.as_str() {
                "prores-lt" => "1",
                "prores-hq" => "3",
                _ => "2",
            };
            args.extend([
                "-c:v".into(),
                "prores_ks".into(),
                "-profile:v".into(),
                profile.into(),
                "-pix_fmt".into(),
                "yuv422p10le".into(),
            ]);
        }
        "libvpx-vp9" => {
            args.extend([
                "-c:v".into(),
                "libvpx-vp9".into(),
                "-b:v".into(),
                format!("{bitrate_k}k"),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
        }
        "libsvtav1" => {
            args.extend([
                "-c:v".into(),
                "libsvtav1".into(),
                "-preset".into(),
                "6".into(),
                "-b:v".into(),
                format!("{bitrate_k}k"),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
        }
        "libx265" => {
            args.extend([
                "-c:v".into(),
                "libx265".into(),
                "-b:v".into(),
                format!("{bitrate_k}k"),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
        }
        "libx264" => {
            let preset = match settings.quality.as_str() {
                "draft" => "ultrafast",
                "standard" => "veryfast",
                "master" => "slow",
                _ => "medium",
            };
            args.extend([
                "-c:v".into(),
                "libx264".into(),
                "-preset".into(),
                preset.into(),
                "-b:v".into(),
                format!("{bitrate_k}k"),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
        }
        hw_enc => {
            args.extend([
                "-c:v".into(),
                hw_enc.into(),
                "-b:v".into(),
                format!("{bitrate_k}k"),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
        }
    }

    args.push("-an".into());
    args.push(video_temp_path.to_string_lossy().to_string());

    let mut encode_cmd = Command::new("ffmpeg");
    encode_cmd
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let mut child = configure_subprocess(&mut encode_cmd)
        .spawn()
        .map_err(|e| format!("Failed to spawn FFmpeg: {e}"))?;
    let stderr_handle = child.stderr.take().map(spawn_stderr_drain);

    let session = NativeExportSession {
        job_id: job_id.clone(),
        output_path: output_path.to_string_lossy().to_string(),
        container: ext.to_string(),
        resolved_encoder: resolved_encoder.clone(),
    };

    let expected_frame_bytes = (w as usize) * (h as usize) * 4;
    let mut guard = registry.lock().map_err(|_| "Export registry lock poisoned")?;
    guard.jobs.insert(
        job_id,
        ActiveExportJob {
            settings,
            resolved_encoder,
            expected_frame_bytes,
            total_frames,
            frames_received: 0,
            video_temp_path,
            audio_temp_path: None,
            output_path,
            child: Some(child),
            stderr_handle,
        },
    );

    Ok(session)
}

#[tauri::command]
pub fn push_ffmpeg_frame(
    job_id: String,
    rgba: Vec<u8>,
    registry: State<'_, Mutex<ExportJobRegistry>>,
) -> Result<(), String> {
    let mut guard = registry.lock().map_err(|_| "Export registry lock poisoned")?;
    let job = guard.jobs.get_mut(&job_id).ok_or("Export job not found")?;
    if rgba.len() != job.expected_frame_bytes {
        return Err(format!(
            "Invalid RGBA frame size: expected {} bytes, got {}",
            job.expected_frame_bytes,
            rgba.len()
        ));
    }
    if let Some(child) = job.child.as_mut() {
        if let Some(stdin) = child.stdin.as_mut() {
            stdin.write_all(&rgba).map_err(|e| format!("FFmpeg frame write failed: {e}"))?;
            job.frames_received += 1;
            return Ok(());
        }
    }
    Err("FFmpeg stdin pipe closed".to_string())
}

#[tauri::command]
pub fn push_ffmpeg_audio_wav(
    job_id: String,
    wav: Vec<u8>,
    registry: State<'_, Mutex<ExportJobRegistry>>,
) -> Result<(), String> {
    if wav.len() < 44 || &wav[0..4] != b"RIFF" || &wav[8..12] != b"WAVE" {
        return Err("Invalid WAV payload: missing RIFF/WAVE header.".to_string());
    }
    let mut guard = registry.lock().map_err(|_| "Export registry lock poisoned")?;
    let job = guard.jobs.get_mut(&job_id).ok_or("Export job not found")?;
    let wav_path = std::env::temp_dir().join(format!("lookout_{job_id}_audio.wav"));
    fs::write(&wav_path, &wav).map_err(|e| format!("Failed writing audio mixdown: {e}"))?;
    job.audio_temp_path = Some(wav_path);
    Ok(())
}

#[tauri::command]
pub fn finalize_ffmpeg_export(
    job_id: String,
    registry: State<'_, Mutex<ExportJobRegistry>>,
) -> Result<NativeExportStatus, String> {
    let mut job = {
        let mut guard = registry.lock().map_err(|_| "Export registry lock poisoned")?;
        guard.jobs.remove(&job_id).ok_or("Export job not found")?
    };

    if let Some(mut child) = job.child.take() {
        drop(child.stdin.take());
        let status = child.wait().map_err(|e| {
            if let Some(handle) = job.stderr_handle.take() {
                let _ = handle.join();
            }
            let _ = fs::remove_file(&job.video_temp_path);
            if let Some(a) = &job.audio_temp_path {
                let _ = fs::remove_file(a);
            }
            format!("FFmpeg wait failed: {e}")
        })?;
        let stderr_tail = job
            .stderr_handle
            .take()
            .and_then(|handle| handle.join().ok())
            .unwrap_or_default();
        if !status.success() {
            let _ = fs::remove_file(&job.video_temp_path);
            if let Some(a) = &job.audio_temp_path {
                let _ = fs::remove_file(a);
            }
            if stderr_tail.is_empty() {
                return Err("FFmpeg video pass returned a non-zero exit status.".to_string());
            }
            return Err(format!("FFmpeg video pass failed: {stderr_tail}"));
        }
    }

    if let Some(audio_path) = &job.audio_temp_path {
        let audio_codec = match job.settings.audio_codec.as_str() {
            "opus" => "libopus",
            "pcm" | "wav" => "pcm_s16le",
            _ => "aac",
        };
        let mut mux_args: Vec<String> = vec![
            "-y".into(),
            "-i".into(),
            job.video_temp_path.to_string_lossy().to_string(),
            "-i".into(),
            audio_path.to_string_lossy().to_string(),
            "-c:v".into(),
            "copy".into(),
            "-c:a".into(),
            audio_codec.into(),
            "-ar".into(),
            job.settings.audio_sample_rate.to_string(),
            "-shortest".into(),
            job.output_path.to_string_lossy().to_string(),
        ];
        if audio_codec != "pcm_s16le" {
            mux_args.insert(10, "-b:a".into());
            mux_args.insert(11, format!("{}k", job.settings.audio_bitrate_kbps));
        }

        let mut mux_cmd = Command::new("ffmpeg");
        mux_cmd.args(&mux_args);
        let mux = configure_subprocess(&mut mux_cmd)
            .output()
            .map_err(|e| {
                let _ = fs::remove_file(&job.video_temp_path);
                let _ = fs::remove_file(audio_path);
                format!("Audio mux failed: {e}")
            })?;
        let _ = fs::remove_file(&job.video_temp_path);
        let _ = fs::remove_file(audio_path);
        if !mux.status.success() {
            return Err(format!(
                "FFmpeg audio mux failed: {}",
                String::from_utf8_lossy(&mux.stderr)
            ));
        }
    } else {
        fs::rename(&job.video_temp_path, &job.output_path)
            .or_else(|_| fs::copy(&job.video_temp_path, &job.output_path).map(|_| ()))
            .map_err(|e| {
                let _ = fs::remove_file(&job.video_temp_path);
                format!("Failed to move output file: {e}")
            })?;
        let _ = fs::remove_file(&job.video_temp_path);
    }

    let size = fs::metadata(&job.output_path).ok().map(|m| m.len());
    let validation = validate_output_with_ffprobe(&job.output_path, &job.settings);
    Ok(NativeExportStatus {
        job_id,
        state: "completed".to_string(),
        frames_received: job.frames_received,
        total_frames: job.total_frames,
        output_bytes: size,
        output_path: Some(job.output_path.to_string_lossy().to_string()),
        resolved_encoder: Some(job.resolved_encoder),
        validation: Some(validation),
        error: None,
    })
}

#[tauri::command]
pub fn cancel_ffmpeg_export(
    job_id: String,
    registry: State<'_, Mutex<ExportJobRegistry>>,
) -> Result<(), String> {
    let mut guard = registry.lock().map_err(|_| "Export registry lock poisoned")?;
    if let Some(mut job) = guard.jobs.remove(&job_id) {
        if let Some(mut child) = job.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(handle) = job.stderr_handle.take() {
            let _ = handle.join();
        }
        let _ = fs::remove_file(&job.video_temp_path);
        if let Some(a) = job.audio_temp_path {
            let _ = fs::remove_file(a);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_encoder_set_ignores_legend_and_descriptions() {
        let sample = "\
Encoders:
 V..... = Video
 A..... = Audio
 ------
 V....D libx264              libx264 H.264 / AVC (codec h264)
 V....D prores_ks            Apple ProRes (iCodec Pro)
 A....D fake_desc_only       wrapper mentioning aac and h264_nvenc in description
 A....D aac                  AAC (Advanced Audio Coding)
";
        let set = parse_ffmpeg_encoder_set(sample);
        assert!(set.contains("libx264"));
        assert!(set.contains("prores_ks"));
        assert!(set.contains("aac"));
        assert!(!set.contains("h264_nvenc"));
        assert!(!set.contains("prores"));
        assert!(!set.contains("="));
    }

    #[test]
    fn validate_output_folder_rejects_traversal_and_null() {
        assert!(validate_output_folder("../escape").is_err());
        assert!(validate_output_folder("/tmp/lookout/../escape").is_err());
        assert!(validate_output_folder("/tmp/bad\0path").is_err());
        assert!(validate_output_folder("   ").is_err());
        let ok_dir = std::env::temp_dir().join("lookout_export_test_dir");
        assert!(validate_output_folder(&ok_dir.to_string_lossy()).is_ok());
    }

    #[test]
    fn sanitize_filename_strips_unsafe_chars() {
        assert_eq!(sanitize_filename("../evil:name?.mp4"), "___evil_name_.mp4");
        assert_eq!(sanitize_filename("..."), "LOOKOUT_Master");
    }
}
