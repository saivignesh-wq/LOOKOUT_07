import { spawn, execFile, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import type {
  ExportEncodingMode,
  ExportSettings,
  ExportValidationReport,
  FfmpegCapabilities,
} from './src/engine/types';
import { loadNativeCppAddon, type NativeAddonBinding } from './src/engine/nativeCppBridge';
import { adaptiveCpuScheduler } from './src/engine/adaptiveCpuScheduler';

/**
 * LOOKOUT Full-Stack Native Bridge + Vite Dev Server
 *
 * Provides real FFmpeg / FFprobe capabilities for the web runtime (mirroring the
 * Tauri 2 Rust backend in src-tauri/src/ffmpeg.rs):
 * - Real encoder & hardware decoder capability detection (H.264, HEVC, AV1, VP9, ProRes,
 *   NVENC/QSV/AMF/VAAPI/VideoToolbox, NVDEC/CUDA/D3D11VA/QSV/VAAPI, AAC, PCM, Opus, WAV)
 * - Selectable hardware / software / auto encoding mode with deterministic software fallback
 * - Real streaming RGBA rawvideo + WAV audio muxing via FFmpeg (ZERO shell interpolation)
 * - Real FFprobe media probing (/api/native/probe) and automatic post-export FFprobe validation
 * - Strict path confinement inside os.tmpdir()/lookout-exports
 * - Strict SSRF-safe HTTPS update endpoint verification
 */

const EXPORT_ROOT = path.resolve(os.tmpdir(), 'lookout-exports');
fs.mkdirSync(EXPORT_ROOT, { recursive: true });

export const MAX_ACTIVE_EXPORT_JOBS = 3;
export const EXPORT_JOB_TTL_MS = 15 * 60 * 1000;

export interface ActiveExportJob {
  jobId: string;
  settings: ExportSettings;
  resolvedEncoder: string;
  expectedWidth: number;
  expectedHeight: number;
  totalFrames: number;
  framesReceived: number;
  state: 'ready' | 'encoding' | 'completed' | 'cancelled' | 'error';
  videoTempPath: string;
  audioTempPath: string | null;
  outputPath: string;
  ffmpegProc: ChildProcess | null;
  stderrLog: string;
  createdAt: number;
  updatedAt: number;
  error?: string;
}

const activeJobs = new Map<string, ActiveExportJob>();

export function isAllowedLocalOrigin(
  origin?: string,
  hostHeader?: string,
  forwardedHostHeader?: string
): boolean {
  if (!origin) return true;
  if (origin === 'tauri://localhost' || origin === 'https://tauri.localhost' || origin === 'http://tauri.localhost') {
    return true;
  }
  try {
    const parsed = new URL(origin);
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
      return true;
    }
    const originHost = parsed.host.toLowerCase();
    if (hostHeader && originHost === hostHeader.trim().toLowerCase()) {
      return true;
    }
    if (forwardedHostHeader) {
      const firstForwarded = forwardedHostHeader.split(',')[0]?.trim().toLowerCase();
      if (firstForwarded && originHost === firstForwarded) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function isAuthorizedApiToken(
  expectedToken: string | undefined,
  authHeader?: string,
  lookoutTokenHeader?: string
): boolean {
  if (!expectedToken || expectedToken.length === 0) return true;
  let supplied = '';
  if (typeof lookoutTokenHeader === 'string' && lookoutTokenHeader.trim().length > 0) {
    supplied = lookoutTokenHeader.trim();
  } else if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    supplied = authHeader.slice(7).trim();
  }
  if (!supplied) return false;
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function validateWavHeader(buf: Buffer): boolean {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return false;
  return (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  );
}

export function validateFrameBufferSize(buf: Buffer, width: number, height: number): boolean {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return false;
  const w = Math.max(64, Math.min(7680, Math.round(width / 2) * 2));
  const h = Math.max(64, Math.min(4320, Math.round(height / 2) * 2));
  return buf.length === w * h * 4;
}

export function countActiveEncodingJobs(): number {
  let count = 0;
  for (const job of activeJobs.values()) {
    if (job.state === 'encoding' || job.state === 'ready') count++;
  }
  return count;
}

function cleanupJobFiles(job: ActiveExportJob, removeOutput = false): void {
  fs.rmSync(job.videoTempPath, { force: true });
  if (job.audioTempPath) fs.rmSync(job.audioTempPath, { force: true });
  if (removeOutput) fs.rmSync(job.outputPath, { force: true });
}

export function pruneStaleExportJobs(now = Date.now()): number {
  let pruned = 0;
  for (const [id, job] of activeJobs.entries()) {
    if (now - job.updatedAt > EXPORT_JOB_TTL_MS) {
      try {
        job.ffmpegProc?.kill('SIGKILL');
      } catch (err) {
        console.warn('[server] Failed to terminate stale export process:', (err as Error)?.message ?? err);
      }
      cleanupJobFiles(job, true);
      activeJobs.delete(id);
      pruned++;
    }
  }
  return pruned;
}

export function cleanupAllActiveExportJobs(): void {
  for (const [id, job] of activeJobs.entries()) {
    try {
      job.ffmpegProc?.kill('SIGKILL');
    } catch (err) {
      console.warn('[server] Failed to terminate export process during shutdown:', (err as Error)?.message ?? err);
    }
    cleanupJobFiles(job, job.state !== 'completed');
    activeJobs.delete(id);
  }
}

export function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .replace(/\.{2,}/g, '_')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._]+/, '')
    .slice(0, 96);
  return cleaned || 'LOOKOUT_Export';
}

export function resolveConfinedPath(baseDir: string, relativeName: string): string {
  const safeBase = path.resolve(baseDir);
  if (!relativeName || relativeName.includes('\0') || relativeName.includes('..')) {
    throw new Error('Path traversal attempt rejected.');
  }
  const candidate = path.resolve(safeBase, relativeName);
  if (candidate === safeBase || !candidate.startsWith(safeBase + path.sep)) {
    throw new Error('Path traversal attempt rejected.');
  }
  return candidate;
}

export function validateSafeUpdateUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Update endpoint must be a valid URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Update endpoint must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  const blockedHosts = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '169.254.169.254']);
  if (
    blockedHosts.has(host) ||
    host.endsWith('.local') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error('Private, loopback, and link-local update endpoints are blocked.');
  }
  return parsed;
}

export function resolveFfmpegVideoEncoder(
  codec: ExportSettings['codec'],
  encodingMode: ExportEncodingMode = 'auto',
  hardwareEncoders: string[] = []
): { encoder: string; isHardware: boolean } {
  const hwSet = new Set(hardwareEncoders);
  const tryHw = (candidates: string[]): string | null => {
    for (const c of candidates) {
      if (hwSet.has(c)) return c;
    }
    return null;
  };

  const allowHw = encodingMode !== 'software';

  if (codec === 'prores') {
    return { encoder: 'prores_ks', isHardware: false };
  }

  if (codec === 'dnxhr') {
    return { encoder: 'dnxhd', isHardware: false };
  }

  if (codec === 'hevc') {
    if (allowHw) {
      const hw = tryHw(['hevc_nvenc', 'hevc_qsv', 'hevc_amf', 'hevc_videotoolbox', 'hevc_vaapi']);
      if (hw) return { encoder: hw, isHardware: true };
    }
    return { encoder: 'libx265', isHardware: false };
  }

  if (codec === 'av1') {
    if (allowHw) {
      const hw = tryHw(['av1_nvenc', 'av1_qsv', 'av1_amf', 'av1_vaapi']);
      if (hw) return { encoder: hw, isHardware: true };
    }
    return { encoder: 'libsvtav1', isHardware: false };
  }

  if (codec === 'vp9') {
    if (allowHw) {
      const hw = tryHw(['vp9_vaapi', 'vp9_qsv']);
      if (hw) return { encoder: hw, isHardware: true };
    }
    return { encoder: 'libvpx-vp9', isHardware: false };
  }

  // Default: H.264
  if (allowHw) {
    const hw = tryHw(['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox', 'h264_vaapi']);
    if (hw) return { encoder: hw, isHardware: true };
  }
  return { encoder: 'libx264', isHardware: false };
}

export function buildFfmpegVideoArgsWithMeta(
  settings: ExportSettings,
  outputPath: string,
  audioPath: string | null,
  hardwareEncoders: string[] = []
): { args: string[]; resolvedEncoder: string; isHardware: boolean } {
  const w = Math.max(64, Math.min(7680, Math.round(settings.width / 2) * 2));
  const h = Math.max(64, Math.min(4320, Math.round(settings.height / 2) * 2));
  const fps = Math.max(1, Math.min(120, Number(settings.fps) || 30));
  const bitrateK = Math.max(500, Math.min(400_000, Math.round((settings.bitrateMbps || 18) * 1000)));
  const audioBitrateK = Math.max(64, Math.min(512, Number(settings.audioBitrateKbps) || 320));

  const args: string[] = [
    '-y',
    '-f', 'rawvideo',
    '-pixel_format', 'rgba',
    '-video_size', `${w}x${h}`,
    '-framerate', String(fps),
    '-i', 'pipe:0',
  ];

  if (audioPath) {
    args.push('-i', audioPath);
  }

  const mode: ExportEncodingMode = settings.encodingMode ?? 'auto';
  const { encoder, isHardware } = resolveFfmpegVideoEncoder(settings.codec, mode, hardwareEncoders);

  const use10Bit = settings.bitDepth === 10;
  if (encoder === 'prores_ks') {
    const profileMap: Record<string, string> = {
      'prores-lt': '1',
      'prores-422': '2',
      'prores-hq': '3',
      'prores-4444': '4',
    };
    const prof = profileMap[settings.encodingProfile] ?? '2';
    const pixFmt = prof === '4' ? 'yuva444p10le' : 'yuv422p10le';
    args.push('-c:v', 'prores_ks', '-profile:v', prof, '-pix_fmt', pixFmt);
  } else if (encoder === 'dnxhd') {
    const dnxProfileMap: Record<string, { profile: string; pixFmt: string }> = {
      'dnxhr-lb': { profile: 'dnxhr_lb', pixFmt: 'yuv422p' },
      'dnxhr-sq': { profile: 'dnxhr_sq', pixFmt: 'yuv422p' },
      'dnxhr-hq': { profile: 'dnxhr_hq', pixFmt: 'yuv422p' },
      'dnxhr-hqx': { profile: 'dnxhr_hqx', pixFmt: 'yuv422p10le' },
    };
    const chosen = dnxProfileMap[settings.encodingProfile] ?? dnxProfileMap['dnxhr-hq'];
    args.push('-c:v', 'dnxhd', '-profile:v', chosen.profile, '-pix_fmt', chosen.pixFmt);
  } else if (encoder === 'libvpx-vp9') {
    args.push(
      '-c:v', 'libvpx-vp9',
      '-b:v', `${bitrateK}k`,
      '-deadline', settings.quality === 'draft' ? 'realtime' : 'good',
      '-cpu-used', settings.quality === 'draft' ? '6' : '2',
      '-pix_fmt', use10Bit ? 'yuv420p10le' : 'yuv420p'
    );
  } else if (encoder === 'libsvtav1') {
    const preset = settings.quality === 'draft' ? '10' : settings.quality === 'master' ? '4' : '6';
    args.push('-c:v', 'libsvtav1', '-preset', preset, '-b:v', `${bitrateK}k`, '-pix_fmt', use10Bit ? 'yuv420p10le' : 'yuv420p');
  } else if (encoder === 'libx265') {
    const preset = settings.quality === 'draft' ? 'ultrafast' : settings.quality === 'master' ? 'slow' : 'medium';
    args.push('-c:v', 'libx265', '-preset', preset, '-b:v', `${bitrateK}k`, '-pix_fmt', use10Bit ? 'yuv420p10le' : 'yuv420p');
  } else if (encoder === 'libx264') {
    const presetMap: Record<ExportSettings['quality'], string> = {
      draft: 'ultrafast',
      standard: 'veryfast',
      high: 'medium',
      master: 'slow',
    };
    const profile = ['baseline', 'main', 'high'].includes(settings.encodingProfile)
      ? settings.encodingProfile
      : 'high';
    args.push(
      '-c:v', 'libx264',
      '-preset', presetMap[settings.quality] ?? 'medium',
      '-profile:v', profile,
      '-b:v', `${bitrateK}k`,
      '-pix_fmt', 'yuv420p'
    );
  } else {
    // Hardware encoder path (NVENC / QSV / AMF / VideoToolbox / VAAPI)
    args.push('-c:v', encoder, '-b:v', `${bitrateK}k`, '-pix_fmt', use10Bit && !encoder.includes('h264') ? 'p010le' : 'yuv420p');
    if (encoder.endsWith('_nvenc')) {
      const nvPreset = settings.quality === 'draft' ? 'p1' : settings.quality === 'master' ? 'p6' : 'p4';
      args.push('-preset', nvPreset);
    }
  }

  // Color space & transfer function metadata flags
  if (settings.colorSpace === 'Rec.2020 PQ') {
    args.push('-colorspace', 'bt2020nc', '-color_primaries', 'bt2020', '-color_trc', 'smpte2084');
  } else if (settings.colorSpace === 'Rec.2020 HLG') {
    args.push('-colorspace', 'bt2020nc', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67');
  } else if (settings.colorSpace === 'Rec.2020') {
    args.push('-colorspace', 'bt2020nc', '-color_primaries', 'bt2020', '-color_trc', 'bt2020-10');
  } else if (settings.colorSpace === 'Rec.709 Gamma 2.4') {
    args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt470bg');
  } else if (settings.colorSpace === 'sRGB') {
    args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1');
  } else {
    args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709');
  }

  // Audio codec selection
  if (audioPath) {
    args.push('-ar', String(settings.audioSampleRate || 48000));
    if (settings.audioCodec === 'opus') {
      args.push('-c:a', 'libopus', '-b:a', `${audioBitrateK}k`);
    } else if (settings.audioCodec === 'pcm' || settings.audioCodec === 'wav') {
      args.push('-c:a', 'pcm_s16le');
    } else {
      args.push('-c:a', 'aac', '-b:a', `${audioBitrateK}k`);
    }
    args.push('-shortest');
  } else {
    args.push('-an');
  }

  if (settings.container === 'mp4' || settings.container === 'mov') {
    args.push('-movflags', '+faststart');
  }

  args.push(outputPath);
  return { args, resolvedEncoder: encoder, isHardware };
}

export function buildFfmpegVideoArgs(
  settings: ExportSettings,
  outputPath: string,
  audioPath: string | null,
  hardwareEncoders: string[] = []
): string[] {
  return buildFfmpegVideoArgsWithMeta(settings, outputPath, audioPath, hardwareEncoders).args;
}

const execFileAsync = (bin: string, args: string[], timeout = 8000): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(err);
      else resolve(stdout || stderr);
    });
  });

export interface ParsedProbeSummary {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  codec: string;
  container?: string;
  bitrateKbps?: number;
  aspectRatio?: string;
  audioCodec?: string;
  audioChannels?: number;
  sampleRate?: number;
  audioBitDepth?: number;
  colorSpace?: string;
  creationTime?: string;
  cameraMake?: string;
  cameraModel?: string;
  lensModel?: string;
  focalLengthMm?: number;
  iso?: number;
  fNumber?: number;
  bitDepth?: number;
  startTimecode?: string;
  fileSizeBytes?: number;
}

export function parseFfprobeJson(rawJson: string, fileSizeBytes = 0): ParsedProbeSummary {
  const data = JSON.parse(rawJson) as {
    format?: {
      duration?: string;
      format_name?: string;
      bit_rate?: string;
      tags?: Record<string, string | undefined>;
    };
    streams?: {
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      display_aspect_ratio?: string;
      r_frame_rate?: string;
      avg_frame_rate?: string;
      channels?: number;
      sample_rate?: string;
      bits_per_sample?: number;
      bits_per_raw_sample?: string;
      color_space?: string;
      color_transfer?: string;
      color_primaries?: string;
      tags?: Record<string, string | undefined>;
    }[];
  };
  const streams = Array.isArray(data.streams) ? data.streams : [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  const aStream = streams.find((s) => s.codec_type === 'audio');

  const parseRate = (rate?: string): number => {
    if (!rate) return 0;
    const [numStr, denStr] = rate.split('/');
    const num = Number(numStr);
    const den = Number(denStr || '1');
    return Number.isFinite(num) && Number.isFinite(den) && den > 0 ? num / den : 0;
  };

  const fps = parseRate(vStream?.avg_frame_rate) || parseRate(vStream?.r_frame_rate) || 30;
  const durationSec = Number(data.format?.duration) || 0;
  const rawBitRate = Number(data.format?.bit_rate);
  const bitrateKbps = Number.isFinite(rawBitRate) && rawBitRate > 0 ? Math.round(rawBitRate / 1000) : undefined;
  const container = data.format?.format_name?.split(',')[0]?.toUpperCase();
  const creationTime =
    data.format?.tags?.creation_time ||
    vStream?.tags?.creation_time ||
    aStream?.tags?.creation_time ||
    undefined;

  let aspectRatio = vStream?.display_aspect_ratio;
  if ((!aspectRatio || aspectRatio === '0:1') && vStream?.width && vStream?.height) {
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const g = gcd(vStream.width, vStream.height) || 1;
    aspectRatio = `${vStream.width / g}:${vStream.height / g}`;
  }

  const audioBitDepthRaw =
    Number(aStream?.bits_per_sample) || Number(aStream?.bits_per_raw_sample) || 0;
  const audioBitDepth = Number.isFinite(audioBitDepthRaw) && audioBitDepthRaw > 0 ? audioBitDepthRaw : undefined;

  let detectedColor = vStream?.color_space;
  if (vStream?.color_transfer === 'smpte2084') {
    detectedColor = 'Rec.2020 PQ (HDR10)';
  } else if (vStream?.color_transfer === 'arib-std-b67') {
    detectedColor = 'Rec.2020 HLG';
  } else if (vStream?.color_primaries === 'bt2020' || vStream?.color_space === 'bt2020nc') {
    detectedColor = 'Rec.2020';
  } else if (vStream?.color_transfer === 'iec61966-2-1') {
    detectedColor = 'sRGB';
  } else if (vStream?.color_space === 'bt709') {
    detectedColor = 'Rec.709';
  }

  const allTags: Record<string, string | undefined> = {
    ...(data.format?.tags ?? {}),
    ...(vStream?.tags ?? {}),
    ...(aStream?.tags ?? {}),
  };
  const pickTag = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const exact = allTags[k];
      if (exact) return exact;
      const lowerKey = k.toLowerCase();
      for (const [tk, tv] of Object.entries(allTags)) {
        if (tk.toLowerCase() === lowerKey && tv) return tv;
      }
    }
    return undefined;
  };
  const cameraMake = pickTag('com.apple.quicktime.make', 'make', 'camera_make');
  const cameraModel = pickTag('com.apple.quicktime.model', 'model', 'camera_model');
  const lensModel = pickTag('com.apple.quicktime.lens_model', 'lens_model', 'lens', 'LensModel');
  const focalRaw = Number.parseFloat(pickTag('focal_length', 'FocalLength', 'com.apple.quicktime.focal_length') || '');
  const focalLengthMm = Number.isFinite(focalRaw) && focalRaw > 0 ? focalRaw : undefined;
  const isoRaw = Number.parseInt(pickTag('iso', 'ISO', 'ISOSpeedRatings') || '', 10);
  const iso = Number.isFinite(isoRaw) && isoRaw > 0 ? isoRaw : undefined;
  const fNumRaw = Number.parseFloat(pickTag('f_number', 'FNumber', 'aperture') || '');
  const fNumber = Number.isFinite(fNumRaw) && fNumRaw > 0 ? fNumRaw : undefined;
  const vBitDepthRaw = Number(vStream?.bits_per_raw_sample) || Number(vStream?.bits_per_sample) || 0;
  const bitDepth = Number.isFinite(vBitDepthRaw) && vBitDepthRaw > 0 ? vBitDepthRaw : undefined;
  const startTimecode = pickTag('timecode', 'smpte_tc', 'TC');

  return {
    durationSec,
    width: vStream?.width ?? 0,
    height: vStream?.height ?? 0,
    fps: Math.round(fps * 1000) / 1000,
    codec: (vStream?.codec_name || aStream?.codec_name || 'unknown').toUpperCase(),
    container,
    bitrateKbps,
    aspectRatio,
    audioCodec: aStream?.codec_name?.toUpperCase(),
    audioChannels: aStream?.channels,
    sampleRate: aStream?.sample_rate ? Number(aStream.sample_rate) : undefined,
    audioBitDepth,
    colorSpace: detectedColor,
    creationTime,
    cameraMake,
    cameraModel,
    lensModel,
    focalLengthMm,
    iso,
    fNumber,
    bitDepth,
    startTimecode,
    fileSizeBytes,
  };
}

export async function probeMediaFileWithFfprobe(filePath: string): Promise<ParsedProbeSummary> {
  const stat = fs.statSync(filePath);
  const raw = await execFileAsync('ffprobe', [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  return parseFfprobeJson(raw, stat.size);
}

export async function validateExportedMediaFile(
  outputPath: string,
  expected: ExportSettings
): Promise<ExportValidationReport> {
  const fileSizeBytes = fs.existsSync(outputPath) ? fs.statSync(outputPath).size : 0;
  if (fileSizeBytes === 0) {
    return {
      probed: false,
      passed: false,
      width: null,
      height: null,
      fps: null,
      durationSec: null,
      videoCodec: null,
      audioCodec: null,
      audioSampleRate: null,
      audioChannels: null,
      colorSpace: null,
      fileSizeBytes: 0,
      issues: ['Exported file is empty or missing on disk.'],
    };
  }

  try {
    const info = await probeMediaFileWithFfprobe(outputPath);
    const issues: string[] = [];
    const expectedW = Math.max(64, Math.min(7680, Math.round(expected.width / 2) * 2));
    const expectedH = Math.max(64, Math.min(4320, Math.round(expected.height / 2) * 2));

    if (info.width !== expectedW || info.height !== expectedH) {
      issues.push(`Resolution mismatch: expected ${expectedW}x${expectedH}, probed ${info.width}x${info.height}.`);
    }
    if (!info.durationSec || info.durationSec <= 0) {
      issues.push('Probed media duration is 0 seconds.');
    }
    if (!info.codec || info.codec === 'UNKNOWN') {
      issues.push('Video stream codec could not be identified by ffprobe.');
    }

    return {
      probed: true,
      passed: issues.length === 0,
      width: info.width,
      height: info.height,
      fps: info.fps,
      durationSec: Math.round(info.durationSec * 1000) / 1000,
      videoCodec: info.codec,
      audioCodec: info.audioCodec ?? null,
      audioSampleRate: info.sampleRate ?? null,
      audioChannels: info.audioChannels ?? null,
      colorSpace: info.colorSpace ?? null,
      fileSizeBytes,
      issues,
    };
  } catch (err) {
    return {
      probed: false,
      passed: false,
      width: null,
      height: null,
      fps: null,
      durationSec: null,
      videoCodec: null,
      audioCodec: null,
      audioSampleRate: null,
      audioChannels: null,
      colorSpace: null,
      fileSizeBytes,
      issues: [`ffprobe validation failed or unavailable: ${err instanceof Error ? err.message : 'binary not found'}`],
    };
  }
}

export function parseFfmpegEncoderSet(encodersOutput: string): Set<string> {
  const result = new Set<string>();
  for (const rawLine of encodersOutput.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('Encoders:') || trimmed.startsWith('------')) {
      continue;
    }
    const parts = trimmed.split(/\s+/);
    if (parts.length >= 2 && /^[AVS.][F.][S.][X.][B.][D.]$/.test(parts[0]) && parts[1] !== '=') {
      result.add(parts[1]);
    }
  }
  return result;
}

export function evaluateVulkanAndDriAvailability(opts: {
  renderNodes: string[];
  vulkanInfoOutput: string;
  hwEncoders: string[];
}): { vulkanAvailable: boolean; vaapiHardwareNodePresent: boolean; gpuName?: string; gpuVendor?: string } {
  const vaapiHardwareNodePresent = opts.renderNodes.some((n) => /^renderD\d+$/i.test(n));
  const out = opts.vulkanInfoOutput || '';
  const hasRealVulkanDevice =
    /\bGPU\d*\b/i.test(out) ||
    /\bdeviceName\s*=/i.test(out) ||
    /\bPHYSICAL_DEVICE_TYPE_(?:DISCRETE|INTEGRATED|VIRTUAL)_GPU\b/i.test(out);
  let gpuName: string | undefined;
  let gpuVendor: string | undefined;
  if (hasRealVulkanDevice) {
    const nameMatch = out.match(/deviceName\s*=\s*(.+)/i);
    if (nameMatch?.[1]) gpuName = nameMatch[1].trim();
    const vendorMatch = out.match(/\b(NVIDIA|AMD|Intel|Apple|Qualcomm|ARM|Mesa)\b/i);
    if (vendorMatch?.[1]) gpuVendor = vendorMatch[1];
  }
  return {
    // Never infer Vulkan compute availability from FFmpeg compile-time vaapi/vulkan encoder strings
    vulkanAvailable: hasRealVulkanDevice,
    vaapiHardwareNodePresent,
    gpuName,
    gpuVendor,
  };
}

let cachedCapabilities: FfmpegCapabilities | null = null;

export async function probeServerFfmpegCapabilities(): Promise<FfmpegCapabilities> {
  if (cachedCapabilities) return cachedCapabilities;

  try {
    const versionOut = await execFileAsync('ffmpeg', ['-version'], 6000);
    const encodersOut = await execFileAsync('ffmpeg', ['-hide_banner', '-encoders'], 6000);
    const hwaccelsOut = await execFileAsync('ffmpeg', ['-hide_banner', '-hwaccels'], 6000).catch(() => '');
    const ffprobeAvailable = await execFileAsync('ffprobe', ['-version'], 4000)
      .then(() => true)
      .catch(() => false);

    const firstLine = versionOut.split('\n')[0]?.trim() || 'FFmpeg';
    const encoderSet = parseFfmpegEncoderSet(encodersOut);
    const hasEncoder = (name: string) => encoderSet.has(name);

    const hwEncoders: string[] = [];
    for (const candidate of [
      'h264_nvenc',
      'hevc_nvenc',
      'av1_nvenc',
      'h264_qsv',
      'hevc_qsv',
      'av1_qsv',
      'h264_amf',
      'hevc_amf',
      'av1_amf',
      'h264_vaapi',
      'hevc_vaapi',
      'av1_vaapi',
      'vp9_vaapi',
      'h264_videotoolbox',
      'hevc_videotoolbox',
    ]) {
      if (hasEncoder(candidate)) hwEncoders.push(candidate);
    }

    const hwDecoders = hwaccelsOut
      .split('\n')
      .map((l) => l.trim().toLowerCase())
      .filter((l) => l && !l.startsWith('hardware acceleration'));

    cachedCapabilities = {
      available: true,
      runtime: 'local-node',
      version: firstLine,
      ffprobeAvailable,
      videoCodecs: {
        h264: hasEncoder('libx264') || hwEncoders.some((e) => e.startsWith('h264_')),
        hevc: hasEncoder('libx265') || hwEncoders.some((e) => e.startsWith('hevc_')),
        av1: hasEncoder('libsvtav1') || hasEncoder('libaom-av1') || hwEncoders.some((e) => e.startsWith('av1_')),
        vp9: hasEncoder('libvpx-vp9') || hwEncoders.some((e) => e.startsWith('vp9_')),
        prores: hasEncoder('prores_ks') || hasEncoder('prores'),
        dnxhr: hasEncoder('dnxhd'),
      },
      audioCodecs: {
        aac: hasEncoder('aac'),
        pcm: hasEncoder('pcm_s16le'),
        opus: hasEncoder('libopus'),
        wav: hasEncoder('pcm_s16le'),
        aiff: hasEncoder('pcm_s16be') || hasEncoder('pcm_s24be'),
        flac: hasEncoder('flac'),
        mp3: hasEncoder('libmp3lame'),
      },
      hardwareEncoders: hwEncoders,
      hardwareDecoders: hwDecoders,
      defaultOutputDir: EXPORT_ROOT,
    };
    return cachedCapabilities;
  } catch {
    return {
      available: false,
      runtime: 'browser-only',
      version: null,
      ffprobeAvailable: false,
      videoCodecs: { h264: false, hevc: false, av1: false, vp9: false, prores: false, dnxhr: false },
      audioCodecs: { aac: false, pcm: false, opus: false, wav: false, aiff: false, flac: false, mp3: false },
      hardwareEncoders: [],
      hardwareDecoders: [],
    };
  }
}

export function createNativeApiRouter(): express.Router {
  const router = express.Router();

  // Security headers, local/same-host origin verification (proxy-aware), and optional token auth
  router.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const origin = req.headers.origin;
    const host = req.headers.host;
    const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host']
      : undefined;
    if (origin && !isAllowedLocalOrigin(origin, host, forwardedHost)) {
      return res.status(403).json({ error: 'Cross-origin request rejected.' });
    }
    const configuredToken = process.env.LOOKOUT_API_TOKEN;
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
    const tokenHeader = typeof req.headers['x-lookout-token'] === 'string' ? req.headers['x-lookout-token'] : undefined;
    if (!isAuthorizedApiToken(configuredToken, authHeader, tokenHeader)) {
      return res.status(401).json({ error: 'Unauthorized native API request.' });
    }
    return next();
  });

  router.get('/capabilities', async (_req, res) => {
    const caps = await probeServerFfmpegCapabilities();
    res.json(caps);
  });

  // Real FFprobe inspection endpoint for imported media files
  router.post(
    '/probe',
    express.raw({ type: 'application/octet-stream', limit: '250mb' }),
    async (req, res) => {
      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        return res.status(400).json({ error: 'Empty media payload for ffprobe.' });
      }
      const rawName = String(req.headers['x-filename'] || 'probe_input.bin');
      if (rawName.includes('\0')) {
        return res.status(400).json({ error: 'Invalid filename header.' });
      }
      const ext = path.extname(sanitizeFilename(rawName)).toLowerCase() || '.bin';
      const allowedExt = new Set([
        '.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.mts', '.mxf',
        '.wav', '.aiff', '.aif', '.mp3', '.aac', '.m4a', '.flac', '.ogg', '.opus',
        '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tiff', '.bin',
      ]);
      const safeExt = allowedExt.has(ext) ? ext : '.bin';
      const tempPath = resolveConfinedPath(EXPORT_ROOT, `probe_${crypto.randomUUID()}${safeExt}`);
      try {
        fs.writeFileSync(tempPath, buf);
        const result = await probeMediaFileWithFfprobe(tempPath);
        return res.json(result);
      } catch (err) {
        return res.status(422).json({
          error: err instanceof Error ? err.message : 'ffprobe inspection failed',
        });
      } finally {
        fs.rmSync(tempPath, { force: true });
      }
    }
  );

  // Real FFmpeg video proxy transcode endpoint (downscaled fast-decode MP4 proxy)
  router.post(
    '/proxy/generate',
    express.raw({ type: 'application/octet-stream', limit: '250mb' }),
    async (req, res) => {
      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        return res.status(400).json({ error: 'Empty media payload for proxy generation.' });
      }
      const rawName = String(req.headers['x-filename'] || 'source.mp4');
      if (rawName.includes('\0')) {
        return res.status(400).json({ error: 'Invalid filename header.' });
      }
      const ext = path.extname(sanitizeFilename(rawName)).toLowerCase() || '.mp4';
      const allowedExt = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.mts', '.mxf']);
      const safeExt = allowedExt.has(ext) ? ext : '.mp4';
      const targetW = Math.max(64, Math.min(1920, Math.round((Number(req.headers['x-proxy-width']) || 640) / 2) * 2));
      const targetH = Math.max(64, Math.min(1080, Math.round((Number(req.headers['x-proxy-height']) || 360) / 2) * 2));
      const quality = String(req.headers['x-proxy-quality'] || 'balanced');
      const crf = quality === 'draft' ? '32' : quality === 'high' ? '22' : '27';

      const id = crypto.randomUUID();
      const inPath = resolveConfinedPath(EXPORT_ROOT, `proxy_in_${id}${safeExt}`);
      const outPath = resolveConfinedPath(EXPORT_ROOT, `proxy_out_${id}.mp4`);
      try {
        fs.writeFileSync(inPath, buf);
        await execFileAsync(
          'ffmpeg',
          [
            '-y', '-i', inPath,
            '-vf', `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2`,
            '-c:v', 'libx264',
            '-preset', 'ultrafast',
            '-crf', crf,
            '-pix_fmt', 'yuv420p',
            '-g', '12',
            '-c:a', 'aac',
            '-b:a', '128k',
            '-movflags', '+faststart',
            outPath,
          ],
          60000
        );
        const outBuf = fs.readFileSync(outPath);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('X-Proxy-Width', String(targetW));
        res.setHeader('X-Proxy-Height', String(targetH));
        return res.send(outBuf);
      } catch (err) {
        return res.status(422).json({
          error: err instanceof Error ? err.message : 'FFmpeg proxy generation failed',
        });
      } finally {
        fs.rmSync(inPath, { force: true });
        fs.rmSync(outPath, { force: true });
      }
    }
  );

  // Real host compute capability detection (no fabricated CUDA/Vulkan support)
  router.get('/compute-capabilities', async (_req, res) => {
    const caps = await probeServerFfmpegCapabilities();
    let cudaAvailable = false;
    let gpuName: string | undefined;
    let gpuVendor: string | undefined;
    try {
      const nvidiaOut = await execFileAsync('nvidia-smi', [
        '--query-gpu=name',
        '--format=csv,noheader',
      ], 3000);
      const line = nvidiaOut.split('\n').map((s) => s.trim()).find(Boolean);
      if (line) {
        cudaAvailable = true;
        gpuVendor = 'NVIDIA';
        gpuName = line;
      }
    } catch {
      cudaAvailable = false;
    }
    let renderNodes: string[] = [];
    try {
      if (fs.existsSync('/dev/dri')) {
        renderNodes = fs.readdirSync('/dev/dri');
      }
    } catch {
      renderNodes = [];
    }
    let vulkanInfoOutput = '';
    try {
      vulkanInfoOutput = await execFileAsync('vulkaninfo', ['--summary'], 3000);
    } catch {
      vulkanInfoOutput = '';
    }
    const vkProbe = evaluateVulkanAndDriAvailability({
      renderNodes,
      vulkanInfoOutput,
      hwEncoders: caps.hardwareEncoders,
    });
    const vulkanAvailable = vkProbe.vulkanAvailable;
    if (!gpuName && vkProbe.gpuName) gpuName = vkProbe.gpuName;
    if (!gpuVendor && vkProbe.gpuVendor) gpuVendor = vkProbe.gpuVendor;
    const metalAvailable = os.platform() === 'darwin' && caps.hardwareEncoders.some((e) => e.includes('videotoolbox'));
    let nativeCppAvailable = false;
    let nativeCppAbiVersion: number | undefined;
    let nativeCppVersion: string | undefined;
    let nativeCppThreads: number | undefined;
    let nativeCppPlatform: string | undefined;
    let nativeCpuSimd: {
      simdFlags: number;
      poolWorkers: number;
      activeAvx2: boolean;
      hasAvx2: boolean;
      hasFma: boolean;
      hasSse42: boolean;
    } | undefined;
    try {
      const addon = await loadNativeCppAddon();
      if (addon) {
        const info = addon.getAbiInfo();
        nativeCppAvailable = true;
        nativeCppAbiVersion = info.abiVersion;
        nativeCppVersion = info.version;
        nativeCppThreads = info.hardwareThreads;
        nativeCppPlatform = info.platform;
        if (typeof addon.getSimdInfo === 'function') {
          const ctx = getServerNativeContext(addon, info.hardwareThreads);
          nativeCpuSimd = addon.getSimdInfo(ctx);
        }
      }
    } catch {
      nativeCppAvailable = false;
    }
    return res.json({
      cudaAvailable,
      vulkanAvailable,
      vaapiHardwareNodePresent: vkProbe.vaapiHardwareNodePresent,
      metalAvailable,
      nativeCppAvailable,
      nativeCppAbiVersion,
      nativeCppVersion,
      nativeCppThreads,
      nativeCppPlatform,
      nativeCpuSimd,
      ffmpegHwEncoders: caps.hardwareEncoders,
      ffmpegHwDecoders: caps.hardwareDecoders,
      hostCpuCount: os.cpus().length,
      hostMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
      gpuVendor,
      gpuName,
    });
  });

  // Managed thread-tiered native contexts for server-side scratch buffer reuse
  const serverCtxByThreads = new Map<number, unknown>();
  const getServerNativeContext = (addon: NativeAddonBinding, threads: number): unknown => {
    const clamped = Math.max(1, Math.min(64, Math.floor(threads) || 1));
    let ctx = serverCtxByThreads.get(clamped);
    if (!ctx) {
      ctx = addon.createContext(clamped);
      serverCtxByThreads.set(clamped, ctx);
    }
    return ctx;
  };
  const syncHostResources = (): void => {
    const totalMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeMb = Math.round(os.freemem() / (1024 * 1024));
    adaptiveCpuScheduler.setHostSnapshotOverride({
      cpuCores: os.cpus().length || 1,
      totalMemoryMb: totalMb,
      availableMemoryMb: freeMb,
      usedMemoryMb: Math.max(0, totalMb - freeMb),
    });
  };
  const parseHeaderNumber = (val: unknown): number | null => {
    if (typeof val !== 'string' || val.length === 0 || val.length > 64) return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  };
  const parseHeaderJsonObject = (val: unknown): Record<string, unknown> => {
    if (typeof val !== 'string' || val.length === 0) return {};
    if (val.length > 4096) throw new Error('Parameter header exceeds 4096 bytes.');
    const parsed = JSON.parse(val) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Parameter header must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  };
  const pickFinite = (obj: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number => {
    const raw = obj[key];
    if (raw === undefined) return fallback;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      throw new Error(`Invalid numeric parameter "${key}".`);
    }
    return Math.max(min, Math.min(max, raw));
  };

  router.post(
    '/process/gaussian-blur',
    express.raw({ type: 'application/octet-stream', limit: '34mb' }),
    async (req, res) => {
      const addon = await loadNativeCppAddon();
      if (!addon) {
        return res.status(503).json({ error: 'Native C++20 addon unavailable on this host.' });
      }
      const width = parseHeaderNumber(req.headers['x-lookout-width']);
      const height = parseHeaderNumber(req.headers['x-lookout-height']);
      const sigma = parseHeaderNumber(req.headers['x-lookout-sigma']);
      if (
        width === null || height === null || sigma === null ||
        !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || width > 3840 || height < 1 || height > 2160 ||
        sigma < 0 || sigma > 64
      ) {
        return res.status(400).json({ error: 'Invalid width, height, or sigma.' });
      }
      const expectedBytes = width * height * 4;
      if (!Buffer.isBuffer(req.body) || req.body.length !== expectedBytes) {
        return res.status(400).json({ error: 'Payload byte length does not match width*height*4.' });
      }

      syncHostResources();
      const lease = adaptiveCpuScheduler.tryAcquire('gaussian-blur', width * height, { nativeAvailable: true });
      if (!lease) {
        return res.status(503).json({ error: 'Host scheduler throttled native workload; use fallback.' });
      }
      const token = addon.createCancelToken();
      res.on('close', () => {
        if (!res.writableEnded) addon.cancelToken(token);
      });
      try {
        const src = new Uint8Array(req.body.buffer, req.body.byteOffset, req.body.byteLength);
        const dst = new Uint8Array(expectedBytes);
        const ctx = getServerNativeContext(addon, lease.plan.recommendedThreads);
        const t0 = performance.now();
        addon.gaussianBlurRgba8(ctx, src, dst, width, height, sigma, token);
        const ms = performance.now() - t0;
        lease.release(true);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Lookout-Backend', 'native-cpp');
        res.setHeader('X-Lookout-Threads', String(lease.plan.recommendedThreads));
        res.setHeader('X-Lookout-Duration-Ms', ms.toFixed(2));
        return res.send(Buffer.from(dst.buffer, dst.byteOffset, dst.byteLength));
      } catch (err) {
        lease.release(false);
        const msg = err instanceof Error ? err.message : String(err);
        const status = /cancelled/i.test(msg) ? 499 : 500;
        return res.status(status).json({ error: msg });
      }
    }
  );

  router.post(
    '/process/alpha-over',
    express.raw({ type: 'application/octet-stream', limit: '68mb' }),
    async (req, res) => {
      const addon = await loadNativeCppAddon();
      if (!addon) {
        return res.status(503).json({ error: 'Native C++20 addon unavailable on this host.' });
      }
      const width = parseHeaderNumber(req.headers['x-lookout-width']);
      const height = parseHeaderNumber(req.headers['x-lookout-height']);
      const opacity = parseHeaderNumber(req.headers['x-lookout-opacity']);
      if (
        width === null || height === null || opacity === null ||
        !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || width > 3840 || height < 1 || height > 2160 ||
        opacity < 0 || opacity > 1
      ) {
        return res.status(400).json({ error: 'Invalid width, height, or opacity.' });
      }
      const singleBytes = width * height * 4;
      if (!Buffer.isBuffer(req.body) || req.body.length !== singleBytes * 2) {
        return res.status(400).json({ error: 'Payload byte length does not match 2*width*height*4.' });
      }

      syncHostResources();
      const lease = adaptiveCpuScheduler.tryAcquire('alpha-over', width * height, { nativeAvailable: true });
      if (!lease) {
        return res.status(503).json({ error: 'Host scheduler throttled native workload; use fallback.' });
      }
      const token = addon.createCancelToken();
      res.on('close', () => {
        if (!res.writableEnded) addon.cancelToken(token);
      });
      try {
        const base = new Uint8Array(req.body.buffer, req.body.byteOffset, singleBytes);
        const fg = new Uint8Array(req.body.buffer, req.body.byteOffset + singleBytes, singleBytes);
        const dst = new Uint8Array(singleBytes);
        const ctx = getServerNativeContext(addon, lease.plan.recommendedThreads);
        const t0 = performance.now();
        addon.alphaOverRgba8(ctx, base, fg, dst, width, height, opacity, token);
        const ms = performance.now() - t0;
        lease.release(true);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Lookout-Backend', 'native-cpp');
        res.setHeader('X-Lookout-Threads', String(lease.plan.recommendedThreads));
        res.setHeader('X-Lookout-Duration-Ms', ms.toFixed(2));
        return res.send(Buffer.from(dst.buffer, dst.byteOffset, dst.byteLength));
      } catch (err) {
        lease.release(false);
        const msg = err instanceof Error ? err.message : String(err);
        const status = /cancelled/i.test(msg) ? 499 : 500;
        return res.status(status).json({ error: msg });
      }
    }
  );

  router.post(
    '/process/color-grade-f32',
    express.raw({ type: 'application/octet-stream', limit: '136mb' }),
    async (req, res) => {
      const addon = await loadNativeCppAddon();
      if (!addon) {
        return res.status(503).json({ error: 'Native C++20 addon unavailable on this host.' });
      }
      const width = parseHeaderNumber(req.headers['x-lookout-width']);
      const height = parseHeaderNumber(req.headers['x-lookout-height']);
      if (
        width === null || height === null ||
        !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || width > 3840 || height < 1 || height > 2160
      ) {
        return res.status(400).json({ error: 'Invalid width or height.' });
      }
      const expectedFloats = width * height * 4;
      const expectedBytes = expectedFloats * 4;
      if (!Buffer.isBuffer(req.body) || req.body.length !== expectedBytes) {
        return res.status(400).json({ error: 'Payload byte length does not match width*height*16.' });
      }
      let params;
      try {
        const raw = parseHeaderJsonObject(req.headers['x-lookout-params']);
        params = {
          exposureEv: pickFinite(raw, 'exposureEv', 0, -12, 12),
          liftR: pickFinite(raw, 'liftR', 0, -2, 2),
          liftG: pickFinite(raw, 'liftG', 0, -2, 2),
          liftB: pickFinite(raw, 'liftB', 0, -2, 2),
          gammaR: pickFinite(raw, 'gammaR', 1, 0.05, 8),
          gammaG: pickFinite(raw, 'gammaG', 1, 0.05, 8),
          gammaB: pickFinite(raw, 'gammaB', 1, 0.05, 8),
          gainR: pickFinite(raw, 'gainR', 1, 0, 8),
          gainG: pickFinite(raw, 'gainG', 1, 0, 8),
          gainB: pickFinite(raw, 'gainB', 1, 0, 8),
          offsetR: pickFinite(raw, 'offsetR', 0, -2, 2),
          offsetG: pickFinite(raw, 'offsetG', 0, -2, 2),
          offsetB: pickFinite(raw, 'offsetB', 0, -2, 2),
          saturation: pickFinite(raw, 'saturation', 1, 0, 4),
        };
      } catch (err) {
        return res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid params header.' });
      }

      syncHostResources();
      const lease = adaptiveCpuScheduler.tryAcquire('color-grade-f32', width * height, { nativeAvailable: true });
      if (!lease) {
        return res.status(503).json({ error: 'Host scheduler throttled native workload; use fallback.' });
      }
      const token = addon.createCancelToken();
      res.on('close', () => {
        if (!res.writableEnded) addon.cancelToken(token);
      });
      try {
        // Copy if unaligned for Float32Array safety
        const srcBuf = (req.body.byteOffset % 4 === 0)
          ? new Float32Array(req.body.buffer, req.body.byteOffset, expectedFloats)
          : new Float32Array(req.body.buffer.slice(req.body.byteOffset, req.body.byteOffset + expectedBytes));
        const dst = new Float32Array(expectedFloats);
        const ctx = getServerNativeContext(addon, lease.plan.recommendedThreads);
        const t0 = performance.now();
        addon.colorGradeF32(ctx, srcBuf, dst, width, height, params, token);
        const ms = performance.now() - t0;
        lease.release(true);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Lookout-Backend', 'native-cpp');
        res.setHeader('X-Lookout-Threads', String(lease.plan.recommendedThreads));
        res.setHeader('X-Lookout-Duration-Ms', ms.toFixed(2));
        return res.send(Buffer.from(dst.buffer, dst.byteOffset, dst.byteLength));
      } catch (err) {
        lease.release(false);
        const msg = err instanceof Error ? err.message : String(err);
        const status = /cancelled/i.test(msg) ? 499 : 500;
        return res.status(status).json({ error: msg });
      }
    }
  );

  router.post(
    '/process/ibk-key',
    express.raw({ type: 'application/octet-stream', limit: '34mb' }),
    async (req, res) => {
      const addon = await loadNativeCppAddon();
      if (!addon || typeof addon.ibkKeyRgba8 !== 'function') {
        return res.status(503).json({ error: 'Native C++20 IBK keyer unavailable on this host.' });
      }
      const width = parseHeaderNumber(req.headers['x-lookout-width']);
      const height = parseHeaderNumber(req.headers['x-lookout-height']);
      if (
        width === null || height === null ||
        !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || width > 3840 || height < 1 || height > 2160
      ) {
        return res.status(400).json({ error: 'Invalid width or height.' });
      }
      const expectedBytes = width * height * 4;
      if (!Buffer.isBuffer(req.body) || req.body.length !== expectedBytes) {
        return res.status(400).json({ error: 'Payload byte length does not match width*height*4.' });
      }
      let params;
      try {
        const raw = parseHeaderJsonObject(req.headers['x-lookout-params']);
        params = {
          screenMode: pickFinite(raw, 'screenMode', 0, 0, 1) >= 0.5 ? 1 : 0,
          lowClip: pickFinite(raw, 'lowClip', 0.05, 0, 1),
          highClip: pickFinite(raw, 'highClip', 0.35, 0, 1),
          despill: pickFinite(raw, 'despill', 0.85, 0, 1),
          edgeGamma: pickFinite(raw, 'edgeGamma', 1.0, 0.1, 4.0),
        };
      } catch (err) {
        return res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid params header.' });
      }
      syncHostResources();
      const lease = adaptiveCpuScheduler.tryAcquire('ibk-key', width * height, { nativeAvailable: true });
      if (!lease) return res.status(503).json({ error: 'Host scheduler throttled native workload; use fallback.' });
      const token = addon.createCancelToken();
      res.on('close', () => {
        if (!res.writableEnded) addon.cancelToken(token);
      });
      try {
        const src = new Uint8Array(req.body.buffer, req.body.byteOffset, req.body.byteLength);
        const dst = new Uint8Array(expectedBytes);
        const ctx = getServerNativeContext(addon, lease.plan.recommendedThreads);
        const t0 = performance.now();
        addon.ibkKeyRgba8(ctx, src, dst, width, height, params, token);
        const ms = performance.now() - t0;
        lease.release(true);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Lookout-Backend', 'native-cpp');
        res.setHeader('X-Lookout-Threads', String(lease.plan.recommendedThreads));
        res.setHeader('X-Lookout-Duration-Ms', ms.toFixed(2));
        return res.send(Buffer.from(dst.buffer, dst.byteOffset, dst.byteLength));
      } catch (err) {
        lease.release(false);
        const msg = err instanceof Error ? err.message : String(err);
        return res.status(/cancelled/i.test(msg) ? 499 : 500).json({ error: msg });
      }
    }
  );

  router.post(
    '/process/lens-distort',
    express.raw({ type: 'application/octet-stream', limit: '34mb' }),
    async (req, res) => {
      const addon = await loadNativeCppAddon();
      if (!addon || typeof addon.lensDistortRgba8 !== 'function') {
        return res.status(503).json({ error: 'Native C++20 lens distort unavailable on this host.' });
      }
      const width = parseHeaderNumber(req.headers['x-lookout-width']);
      const height = parseHeaderNumber(req.headers['x-lookout-height']);
      if (
        width === null || height === null ||
        !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || width > 3840 || height < 1 || height > 2160
      ) {
        return res.status(400).json({ error: 'Invalid width or height.' });
      }
      const expectedBytes = width * height * 4;
      if (!Buffer.isBuffer(req.body) || req.body.length !== expectedBytes) {
        return res.status(400).json({ error: 'Payload byte length does not match width*height*4.' });
      }
      let params;
      try {
        const raw = parseHeaderJsonObject(req.headers['x-lookout-params']);
        params = {
          k1: pickFinite(raw, 'k1', 0, -2, 2),
          k2: pickFinite(raw, 'k2', 0, -2, 2),
          centerX: pickFinite(raw, 'centerX', 0.5, 0, 1),
          centerY: pickFinite(raw, 'centerY', 0.5, 0, 1),
          scale: pickFinite(raw, 'scale', 1.0, 0.2, 4.0),
        };
      } catch (err) {
        return res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid params header.' });
      }
      syncHostResources();
      const lease = adaptiveCpuScheduler.tryAcquire('lens-distort', width * height, { nativeAvailable: true });
      if (!lease) return res.status(503).json({ error: 'Host scheduler throttled native workload; use fallback.' });
      const token = addon.createCancelToken();
      res.on('close', () => {
        if (!res.writableEnded) addon.cancelToken(token);
      });
      try {
        const src = new Uint8Array(req.body.buffer, req.body.byteOffset, req.body.byteLength);
        const dst = new Uint8Array(expectedBytes);
        const ctx = getServerNativeContext(addon, lease.plan.recommendedThreads);
        const t0 = performance.now();
        addon.lensDistortRgba8(ctx, src, dst, width, height, params, token);
        const ms = performance.now() - t0;
        lease.release(true);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Lookout-Backend', 'native-cpp');
        res.setHeader('X-Lookout-Threads', String(lease.plan.recommendedThreads));
        res.setHeader('X-Lookout-Duration-Ms', ms.toFixed(2));
        return res.send(Buffer.from(dst.buffer, dst.byteOffset, dst.byteLength));
      } catch (err) {
        lease.release(false);
        const msg = err instanceof Error ? err.message : String(err);
        return res.status(/cancelled/i.test(msg) ? 499 : 500).json({ error: msg });
      }
    }
  );

  router.post(
    '/process/matte-morphology',
    express.raw({ type: 'application/octet-stream', limit: '34mb' }),
    async (req, res) => {
      const addon = await loadNativeCppAddon();
      if (!addon || typeof addon.matteMorphologyRgba8 !== 'function') {
        return res.status(503).json({ error: 'Native C++20 matte morphology unavailable on this host.' });
      }
      const width = parseHeaderNumber(req.headers['x-lookout-width']);
      const height = parseHeaderNumber(req.headers['x-lookout-height']);
      if (
        width === null || height === null ||
        !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || width > 3840 || height < 1 || height > 2160
      ) {
        return res.status(400).json({ error: 'Invalid width or height.' });
      }
      const expectedBytes = width * height * 4;
      if (!Buffer.isBuffer(req.body) || req.body.length !== expectedBytes) {
        return res.status(400).json({ error: 'Payload byte length does not match width*height*4.' });
      }
      let params;
      try {
        const raw = parseHeaderJsonObject(req.headers['x-lookout-params']);
        params = {
          radiusPx: Math.round(pickFinite(raw, 'radiusPx', 0, -16, 16)),
          featherSigma: pickFinite(raw, 'featherSigma', 0, 0, 32),
        };
      } catch (err) {
        return res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid params header.' });
      }
      syncHostResources();
      const lease = adaptiveCpuScheduler.tryAcquire('matte-morphology', width * height, { nativeAvailable: true });
      if (!lease) return res.status(503).json({ error: 'Host scheduler throttled native workload; use fallback.' });
      const token = addon.createCancelToken();
      res.on('close', () => {
        if (!res.writableEnded) addon.cancelToken(token);
      });
      try {
        const src = new Uint8Array(req.body.buffer, req.body.byteOffset, req.body.byteLength);
        const dst = new Uint8Array(expectedBytes);
        const ctx = getServerNativeContext(addon, lease.plan.recommendedThreads);
        const t0 = performance.now();
        addon.matteMorphologyRgba8(ctx, src, dst, width, height, params, token);
        const ms = performance.now() - t0;
        lease.release(true);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Lookout-Backend', 'native-cpp');
        res.setHeader('X-Lookout-Threads', String(lease.plan.recommendedThreads));
        res.setHeader('X-Lookout-Duration-Ms', ms.toFixed(2));
        return res.send(Buffer.from(dst.buffer, dst.byteOffset, dst.byteLength));
      } catch (err) {
        lease.release(false);
        const msg = err instanceof Error ? err.message : String(err);
        return res.status(/cancelled/i.test(msg) ? 499 : 500).json({ error: msg });
      }
    }
  );

  router.post(
    '/process/audio-gain-limit',
    express.raw({ type: 'application/octet-stream', limit: '40mb' }),
    async (req, res) => {
      const addon = await loadNativeCppAddon();
      if (!addon) {
        return res.status(503).json({ error: 'Native C++20 addon unavailable on this host.' });
      }
      const sampleRate = parseHeaderNumber(req.headers['x-lookout-sample-rate']);
      if (sampleRate === null || sampleRate < 8000 || sampleRate > 384000) {
        return res.status(400).json({ error: 'Invalid sampleRate (expected 8000..384000).' });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0 || req.body.length % 8 !== 0) {
        return res.status(400).json({ error: 'Payload byte length must be a positive multiple of 8.' });
      }
      const frames = req.body.length / 8;
      if (frames > 4_800_000) {
        return res.status(413).json({ error: 'Audio frame count exceeds 4,800,000 limit.' });
      }
      let params;
      try {
        const raw = parseHeaderJsonObject(req.headers['x-lookout-params']);
        params = {
          gainDb: pickFinite(raw, 'gainDb', 0, -96, 36),
          ceilingDbfs: pickFinite(raw, 'ceilingDbfs', -0.1, -48, 0),
          attackMs: pickFinite(raw, 'attackMs', 1.0, 0.1, 50),
          releaseMs: pickFinite(raw, 'releaseMs', 80.0, 1.0, 500),
          enableLimiter: raw.enableLimiter === 0 || raw.enableLimiter === false ? 0 : 1,
        };
      } catch (err) {
        return res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid params header.' });
      }

      syncHostResources();
      const lease = adaptiveCpuScheduler.tryAcquire('audio-gain-limit', frames, { nativeAvailable: true });
      if (!lease) {
        return res.status(503).json({ error: 'Host scheduler throttled native workload; use fallback.' });
      }
      const token = addon.createCancelToken();
      res.on('close', () => {
        if (!res.writableEnded) addon.cancelToken(token);
      });
      try {
        const aligned = (req.body.byteOffset % 4 === 0)
          ? new Float32Array(req.body.buffer, req.body.byteOffset, frames * 2)
          : new Float32Array(req.body.buffer.slice(req.body.byteOffset, req.body.byteOffset + req.body.length));
        const inL = aligned.subarray(0, frames);
        const inR = aligned.subarray(frames);
        const out = new Float32Array(frames * 2);
        const outL = out.subarray(0, frames);
        const outR = out.subarray(frames);
        const ctx = getServerNativeContext(addon, 1);
        const t0 = performance.now();
        const stats = addon.audioGainLimitF32(ctx, inL, inR, outL, outR, sampleRate, params, token);
        const ms = performance.now() - t0;
        lease.release(true);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Lookout-Backend', 'native-cpp');
        res.setHeader('X-Lookout-Duration-Ms', ms.toFixed(2));
        res.setHeader('X-Lookout-Peak-Linear', stats.peakLinear.toFixed(6));
        res.setHeader('X-Lookout-Peak-Dbfs', stats.peakDbfs.toFixed(3));
        res.setHeader('X-Lookout-Clipped-Samples', String(stats.clippedSamples));
        return res.send(Buffer.from(out.buffer, out.byteOffset, out.byteLength));
      } catch (err) {
        lease.release(false);
        const msg = err instanceof Error ? err.message : String(err);
        const status = /cancelled/i.test(msg) ? 499 : 500;
        return res.status(status).json({ error: msg });
      }
    }
  );

  // Honest CGI host capability probe (Blender Cycles availability)
  router.get('/cgi-capabilities', async (_req, res) => {
    let blenderAvailable = false;
    let blenderVersion: string | null = null;
    try {
      const out = await execFileAsync('blender', ['--version'], 3000);
      const firstLine = out.split('\n').map((s) => s.trim()).find(Boolean);
      if (firstLine) {
        blenderAvailable = true;
        blenderVersion = firstLine;
      }
    } catch {
      blenderAvailable = false;
    }
    return res.json({
      blenderAvailable,
      blenderVersion,
      usdSupport: 'usda-builtin',
      exrSupport: 'scanline-float32-half',
      realtimeRenderer: 'Three.js WebGL2 PBR',
    });
  });

  // Honest Audio VST3 directory scan (never fabricates plugins)
  router.get('/audio-capabilities', async (_req, res) => {
    const candidateDirs = [
      '/Library/Audio/Plug-Ins/VST3',
      '/usr/lib/vst3',
      '/usr/local/lib/vst3',
      path.join(os.homedir(), '.vst3'),
      'C:\\Program Files\\Common Files\\VST3',
    ];
    const plugins: Array<{ id: string; name: string; path: string; format: 'vst3'; category: 'unknown'; validated: false }> = [];
    const scannedDirs: string[] = [];
    for (const dir of candidateDirs) {
      try {
        if (!fs.existsSync(dir)) continue;
        scannedDirs.push(dir);
        const entries = fs.readdirSync(dir);
        for (const entry of entries) {
          if (entry.toLowerCase().endsWith('.vst3')) {
            plugins.push({
              id: `vst3:${entry.toLowerCase()}`,
              name: entry.replace(/\.vst3$/i, ''),
              path: path.join(dir, entry),
              format: 'vst3',
              category: 'unknown',
              validated: false,
            });
          }
        }
      } catch (err) {
        console.debug('[server] Skipping unreadable plugin directory:', dir, (err as Error)?.message ?? err);
      }
    }
    return res.json({
      vst3HostingSupported: false,
      vst3HostingNote: 'Native VST3 binary execution requires a desktop C++/Rust host bridge.',
      scannedDirs,
      discoveredPlugins: plugins,
      builtinSynthAndSampler: true,
    });
  });

  // Honest Deliver encoder matrix probe
  router.get('/deliver-capabilities', async (_req, res) => {
    const caps = await probeServerFfmpegCapabilities();
    let encodersOutput = '';
    try {
      encodersOutput = await execFileAsync('ffmpeg', ['-hide_banner', '-encoders'], 4000);
    } catch {
      encodersOutput = '';
    }
    const has = (name: string) => new RegExp(`\\s${name}\\s`).test(encodersOutput);
    return res.json({
      ffmpegAvailable: caps.available,
      ffmpegVersion: caps.version,
      encoders: {
        h264: has('libx264') || caps.hardwareEncoders.some((e) => e.includes('h264')),
        hevc: has('libx265') || caps.hardwareEncoders.some((e) => e.includes('hevc')),
        av1: has('libsvtav1') || has('libaom-av1') || caps.hardwareEncoders.some((e) => e.includes('av1')),
        prores: has('prores_ks') || has('prores'),
        dnxhr: has('dnxhd'),
        jpeg2000Dcp: has('libopenjpeg'),
        dpx: has('dpx'),
        exr: true, // Built-in uncompressed Float32 scanline EXR encoder
        aac: has('aac'),
        pcm24: has('pcm_s24le'),
        flac: has('flac'),
      },
      hardwareEncoders: caps.hardwareEncoders,
    });
  });

  // Real FFmpeg audio-only transcoding endpoint (WAV, AIFF, FLAC, MP3, AAC) with metadata tags
  router.post(
    '/audio/export',
    express.raw({ type: 'audio/wav', limit: '250mb' }),
    async (req, res) => {
      const buf = req.body as Buffer;
      if (!validateWavHeader(buf)) {
        return res.status(400).json({ error: 'Invalid WAV source buffer: missing RIFF/WAVE header.' });
      }
      const caps = await probeServerFfmpegCapabilities();
      if (!caps.available) {
        return res.status(503).json({ error: 'FFmpeg is not installed on this server.' });
      }
      const fmt = String(req.headers['x-format'] || 'wav').toLowerCase();
      if (!['wav', 'aiff', 'flac', 'mp3', 'aac'].includes(fmt)) {
        return res.status(400).json({ error: `Unsupported audio export format: ${fmt}` });
      }
      if (fmt === 'flac' && !caps.audioCodecs.flac) {
        return res.status(501).json({ error: 'Host FFmpeg build lacks FLAC encoder.' });
      }
      if (fmt === 'mp3' && !caps.audioCodecs.mp3) {
        return res.status(501).json({ error: 'Host FFmpeg build lacks libmp3lame MP3 encoder.' });
      }
      if (fmt === 'aac' && !caps.audioCodecs.aac) {
        return res.status(501).json({ error: 'Host FFmpeg build lacks AAC encoder.' });
      }

      const srRaw = Number(req.headers['x-sample-rate'] || 48000);
      const sampleRate = [44100, 48000, 96000].includes(srRaw) ? srRaw : 48000;
      const bdRaw = Number(req.headers['x-bit-depth'] || 24);
      const bitDepth = [16, 24, 32].includes(bdRaw) ? bdRaw : 24;
      const chRaw = Number(req.headers['x-channels'] || 2);
      const channels = [1, 2, 6].includes(chRaw) ? chRaw : 2;
      const brRaw = Number(req.headers['x-bitrate-kbps'] || 320);
      const bitrateKbps = Math.max(64, Math.min(320, Number.isFinite(brRaw) ? brRaw : 320));

      const id = crypto.randomUUID();
      const ext = fmt === 'aac' ? 'm4a' : fmt;
      const inPath = resolveConfinedPath(EXPORT_ROOT, `audio_in_${id}.wav`);
      const outPath = resolveConfinedPath(EXPORT_ROOT, `audio_out_${id}.${ext}`);

      const args: string[] = ['-y', '-i', inPath, '-ar', String(sampleRate), '-ac', String(channels)];
      if (fmt === 'wav') {
        args.push('-c:a', bitDepth === 32 ? 'pcm_f32le' : bitDepth === 24 ? 'pcm_s24le' : 'pcm_s16le');
      } else if (fmt === 'aiff') {
        args.push('-c:a', bitDepth === 24 ? 'pcm_s24be' : 'pcm_s16be');
      } else if (fmt === 'flac') {
        args.push('-c:a', 'flac', '-sample_fmt', bitDepth === 16 ? 's16' : 's32');
      } else if (fmt === 'mp3') {
        args.push('-c:a', 'libmp3lame', '-b:a', `${bitrateKbps}k`);
      } else {
        args.push('-c:a', 'aac', '-b:a', `${bitrateKbps}k`, '-movflags', '+faststart');
      }

      const title = typeof req.headers['x-meta-title'] === 'string' ? req.headers['x-meta-title'].slice(0, 120) : '';
      const artist = typeof req.headers['x-meta-artist'] === 'string' ? req.headers['x-meta-artist'].slice(0, 120) : '';
      const album = typeof req.headers['x-meta-album'] === 'string' ? req.headers['x-meta-album'].slice(0, 120) : '';
      if (title) args.push('-metadata', `title=${title}`);
      if (artist) args.push('-metadata', `artist=${artist}`);
      if (album) args.push('-metadata', `album=${album}`);
      args.push(outPath);

      try {
        fs.writeFileSync(inPath, buf);
        await new Promise<void>((resolve, reject) => {
          execFile('ffmpeg', args, { timeout: 60000 }, (err, _out, stderr) => {
            if (err) reject(new Error(`FFmpeg audio export failed: ${stderr.slice(-260)}`));
            else resolve();
          });
        });
        const outData = fs.readFileSync(outPath);
        const mimeMap: Record<string, string> = {
          wav: 'audio/wav',
          aiff: 'audio/aiff',
          flac: 'audio/flac',
          mp3: 'audio/mpeg',
          aac: 'audio/mp4',
        };
        res.setHeader('Content-Type', mimeMap[fmt] || 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="lookout_master.${ext}"`);
        return res.send(outData);
      } catch (err) {
        return res.status(500).json({ error: err instanceof Error ? err.message : 'Audio export failed' });
      } finally {
        fs.rmSync(inPath, { force: true });
        fs.rmSync(outPath, { force: true });
      }
    }
  );

  router.post('/export/start', express.json({ limit: '256kb' }), async (req, res) => {
    try {
      pruneStaleExportJobs();
      if (countActiveEncodingJobs() >= MAX_ACTIVE_EXPORT_JOBS) {
        return res.status(429).json({
          error: `Maximum concurrent export jobs (${MAX_ACTIVE_EXPORT_JOBS}) reached. Wait for an active export to finish or cancel it.`,
        });
      }

      const { settings, totalFrames } = req.body as { settings: ExportSettings; totalFrames: number };
      if (!settings || !Number.isFinite(totalFrames) || totalFrames < 1 || totalFrames > 1_000_000) {
        return res.status(400).json({ error: 'Invalid export settings or frame count.' });
      }
      const caps = await probeServerFfmpegCapabilities();
      if (!caps.available) {
        return res.status(503).json({ error: 'FFmpeg binary is not installed on host.' });
      }

      const jobId = crypto.randomUUID();
      const ext = ['mp4', 'mov', 'webm'].includes(settings.container) ? settings.container : 'mp4';
      const safeName = sanitizeFilename(settings.filename || 'LOOKOUT_Master');
      const videoTempPath = resolveConfinedPath(EXPORT_ROOT, `${jobId}.video.${ext}`);
      const outputPath = resolveConfinedPath(EXPORT_ROOT, `${safeName}_${jobId.slice(0, 8)}.${ext}`);
      const expectedWidth = Math.max(64, Math.min(7680, Math.round(settings.width / 2) * 2));
      const expectedHeight = Math.max(64, Math.min(4320, Math.round(settings.height / 2) * 2));

      let { args, resolvedEncoder, isHardware } = buildFfmpegVideoArgsWithMeta(
        settings,
        videoTempPath,
        null,
        caps.hardwareEncoders
      );

      let proc = spawn('ffmpeg', args, { shell: false, stdio: ['pipe', 'ignore', 'pipe'] });

      // If auto mode selected a hardware encoder that immediately fails at startup (e.g., driver absent),
      // cleanly fall back to deterministic software encoding so export succeeds reliably.
      if (isHardware && (settings.encodingMode ?? 'auto') === 'auto') {
        const earlyFail = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), 120);
          proc.once('exit', (code) => {
            clearTimeout(timer);
            resolve(code !== 0);
          });
          proc.once('error', () => {
            clearTimeout(timer);
            resolve(true);
          });
        });
        if (earlyFail) {
          fs.rmSync(videoTempPath, { force: true });
          const sw = buildFfmpegVideoArgsWithMeta(
            { ...settings, encodingMode: 'software' },
            videoTempPath,
            null,
            []
          );
          args = sw.args;
          resolvedEncoder = sw.resolvedEncoder;
          proc = spawn('ffmpeg', args, { shell: false, stdio: ['pipe', 'ignore', 'pipe'] });
        }
      }

      const now = Date.now();
      const job: ActiveExportJob = {
        jobId,
        settings,
        resolvedEncoder,
        expectedWidth,
        expectedHeight,
        totalFrames: Math.round(totalFrames),
        framesReceived: 0,
        state: 'encoding',
        videoTempPath,
        audioTempPath: null,
        outputPath,
        ffmpegProc: proc,
        stderrLog: '',
        createdAt: now,
        updatedAt: now,
      };

      proc.stderr?.on('data', (chunk: Buffer) => {
        job.stderrLog = (job.stderrLog + chunk.toString('utf8')).slice(-4000);
      });
      proc.on('error', (err) => {
        job.state = 'error';
        job.error = err.message;
      });

      activeJobs.set(jobId, job);
      return res.json({ jobId, outputPath, container: ext, resolvedEncoder });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Export start failed' });
    }
  });

  router.post(
    '/export/:jobId/frame',
    express.raw({ type: 'application/octet-stream', limit: '150mb' }),
    (req, res) => {
      const job = activeJobs.get(req.params.jobId);
      if (!job || !job.ffmpegProc?.stdin || job.state !== 'encoding') {
        return res.status(404).json({ error: 'Export job not active.' });
      }
      const buf = req.body as Buffer;
      if (!validateFrameBufferSize(buf, job.expectedWidth, job.expectedHeight)) {
        return res.status(400).json({
          error: `Invalid RGBA frame byte length: expected ${job.expectedWidth * job.expectedHeight * 4}, received ${Buffer.isBuffer(buf) ? buf.length : 0}.`,
        });
      }
      job.updatedAt = Date.now();
      const ok = job.ffmpegProc.stdin.write(buf);
      job.framesReceived += 1;
      if (!ok) {
        job.ffmpegProc.stdin.once('drain', () => res.json({ framesReceived: job.framesReceived }));
        return;
      }
      return res.json({ framesReceived: job.framesReceived });
    }
  );

  router.post(
    '/export/:jobId/audio',
    express.raw({ type: 'audio/wav', limit: '200mb' }),
    (req, res) => {
      const job = activeJobs.get(req.params.jobId);
      if (!job) return res.status(404).json({ error: 'Export job not found.' });
      const buf = req.body as Buffer;
      if (!validateWavHeader(buf)) {
        return res.status(400).json({ error: 'Invalid WAV buffer: missing RIFF/WAVE header.' });
      }
      const wavPath = resolveConfinedPath(EXPORT_ROOT, `${job.jobId}.audio.wav`);
      fs.writeFileSync(wavPath, buf);
      job.audioTempPath = wavPath;
      job.updatedAt = Date.now();
      return res.json({ ok: true, bytes: buf.length });
    }
  );

  router.post('/export/:jobId/finalize', async (req, res) => {
    const job = activeJobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Export job not found.' });

    try {
      await new Promise<void>((resolve, reject) => {
        if (!job.ffmpegProc) return resolve();
        job.ffmpegProc.once('close', (code) => {
          if (job.state === 'cancelled') return reject(new Error('Export cancelled by user.'));
          if (code === 0) return resolve();
          return reject(new Error(`FFmpeg video pass exited with code ${code}: ${job.stderrLog.slice(-260)}`));
        });
        job.ffmpegProc.stdin?.end();
      });

      // Mux video + mixed WAV audio into final output container
      if (job.audioTempPath && fs.existsSync(job.audioTempPath)) {
        const audioCodec =
          job.settings.audioCodec === 'opus'
            ? 'libopus'
            : job.settings.audioCodec === 'pcm' || job.settings.audioCodec === 'wav'
              ? 'pcm_s16le'
              : 'aac';
        const muxArgs = [
          '-y',
          '-i', job.videoTempPath,
          '-i', job.audioTempPath,
          '-c:v', 'copy',
          '-c:a', audioCodec,
          '-ar', String(job.settings.audioSampleRate || 48000),
          ...(audioCodec === 'pcm_s16le' ? [] : ['-b:a', `${job.settings.audioBitrateKbps || 320}k`]),
          '-shortest',
          ...(job.settings.container === 'mp4' || job.settings.container === 'mov' ? ['-movflags', '+faststart'] : []),
          job.outputPath,
        ];
        await new Promise<void>((resolve, reject) => {
          execFile('ffmpeg', muxArgs, { timeout: 60000 }, (err, _out, stderr) => {
            if (err) reject(new Error(`FFmpeg audio mux failed: ${stderr.slice(-240)}`));
            else resolve();
          });
        });
        fs.rmSync(job.videoTempPath, { force: true });
        fs.rmSync(job.audioTempPath, { force: true });
      } else {
        fs.renameSync(job.videoTempPath, job.outputPath);
      }

      const stat = fs.statSync(job.outputPath);
      const validation = await validateExportedMediaFile(job.outputPath, job.settings);
      job.state = 'completed';
      job.updatedAt = Date.now();
      return res.json({
        jobId: job.jobId,
        state: 'completed',
        framesReceived: job.framesReceived,
        totalFrames: job.totalFrames,
        outputBytes: stat.size,
        outputPath: job.outputPath,
        resolvedEncoder: job.resolvedEncoder,
        validation,
        downloadUrl: `/api/native/export/${encodeURIComponent(job.jobId)}/download`,
      });
    } catch (err) {
      job.state = 'error';
      job.updatedAt = Date.now();
      job.error = err instanceof Error ? err.message : 'FFmpeg finalization failed';
      cleanupJobFiles(job, false);
      return res.status(500).json({ error: job.error });
    }
  });

  router.post('/export/:jobId/cancel', (req, res) => {
    const job = activeJobs.get(req.params.jobId);
    if (!job) return res.json({ ok: true });
    job.state = 'cancelled';
    job.updatedAt = Date.now();
    try {
      job.ffmpegProc?.kill('SIGKILL');
    } catch (err) {
      console.warn('[server] Failed to terminate cancelled export process:', (err as Error)?.message ?? err);
    }
    cleanupJobFiles(job, true);
    activeJobs.delete(req.params.jobId);
    return res.json({ ok: true });
  });

  router.get('/export/:jobId/download', (req, res) => {
    const job = activeJobs.get(req.params.jobId);
    if (!job || job.state !== 'completed' || !fs.existsSync(job.outputPath)) {
      return res.status(404).json({ error: 'Export file not available.' });
    }
    const ext = job.settings.container || 'mp4';
    const safeName = sanitizeFilename(job.settings.filename || 'LOOKOUT_Master');
    return res.download(job.outputPath, `${safeName}.${ext}`);
  });

  router.post('/updates/check', express.json({ limit: '64kb' }), async (req, res) => {
    const { endpointUrl } = req.body as { endpointUrl?: string };
    if (!endpointUrl || !endpointUrl.trim()) {
      return res.json({
        status: 'not-configured',
        checkedAt: Date.now(),
        endpointUrl: '',
        appUpdate: null,
        pluginUpdates: [],
      });
    }
    try {
      const validUrl = validateSafeUpdateUrl(endpointUrl.trim());
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const response = await fetch(validUrl.toString(), {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) {
        return res.json({
          status: 'error',
          checkedAt: Date.now(),
          endpointUrl: validUrl.toString(),
          appUpdate: null,
          pluginUpdates: [],
          errorMessage: `Update server returned HTTP ${response.status}.`,
        });
      }
      const data = await response.json();
      return res.json({
        status: data.appUpdate || (Array.isArray(data.pluginUpdates) && data.pluginUpdates.length > 0)
          ? 'updates-available'
          : 'up-to-date',
        checkedAt: Date.now(),
        endpointUrl: validUrl.toString(),
        appUpdate: data.appUpdate ?? null,
        pluginUpdates: Array.isArray(data.pluginUpdates) ? data.pluginUpdates : [],
        releaseHistory: Array.isArray(data.releaseHistory) ? data.releaseHistory : undefined,
      });
    } catch (err) {
      return res.json({
        status: 'error',
        checkedAt: Date.now(),
        endpointUrl: endpointUrl.trim(),
        appUpdate: null,
        pluginUpdates: [],
        errorMessage: err instanceof Error ? err.message : 'Update check failed.',
      });
    }
  });

  return router;
}

async function startServer() {
  const app = express();
  app.use('/api/native', createNativeApiRouter());

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const host =
    process.env.LOOKOUT_BIND_HOST ||
    (process.env.LOOKOUT_LOCAL_ONLY === '1' ? '127.0.0.1' : '0.0.0.0');

  const reaper = setInterval(() => {
    pruneStaleExportJobs();
  }, 60_000);
  reaper.unref?.();

  const server = app.listen(port, host, () => {
    console.log(`LOOKOUT Studio server listening on http://${host}:${port}`);
  });

  const handleShutdown = () => {
    clearInterval(reaper);
    cleanupAllActiveExportJobs();
    server.close(() => process.exit(0));
  };
  process.once('SIGINT', handleShutdown);
  process.once('SIGTERM', handleShutdown);
}

// Start HTTP server only when executed directly (allows unit tests to import pure helpers cleanly)
const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectRun) {
  startServer();
}
