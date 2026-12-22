import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  ListPlus,
  Loader2,
  Pause,
  Play,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  estimateExportFileSizeBytes,
  formatBytes,
  FPS_PRESETS,
  getSupportedAudioCodecs,
  getSupportedVideoCodecs,
  RESOLUTION_PRESETS,
  runUnifiedExport,
  type ExportProgressUpdate,
  type UnifiedExportResult,
} from '../engine/exportEngine';
import { exportQueue } from '../engine/exportQueue';
import {
  detectFfmpegCapabilities,
  isTauriDesktop,
  revealInFileExplorer,
  selectNativeFolder,
} from '../engine/nativeBridge';
import { pluginRegistry } from '../engine/pluginSystem';
import { framesToTimecode } from '../engine/timelineLogic';
import type {
  ExportAudioCodec,
  ExportEncodingMode,
  ExportSettings,
  FfmpegCapabilities,
  ProjectState,
} from '../engine/types';

interface ExportModalProps {
  project: ProjectState;
  onClose: () => void;
  onOpenDeliverWorkspace?: () => void;
}

export function ExportModal({ project, onClose, onOpenDeliverWorkspace }: ExportModalProps) {
  const [capabilities, setCapabilities] = useState<FfmpegCapabilities | null>(null);
  const [resPresetId, setResPresetId] = useState<string>(() => {
    const match = RESOLUTION_PRESETS.find(
      (r) => r.width === project.canvas.width && r.height === project.canvas.height
    );
    return match ? match.id : 'custom';
  });
  const [fpsCustomMode, setFpsCustomMode] = useState<boolean>(
    !FPS_PRESETS.includes(project.canvas.fps)
  );

  const [settings, setSettings] = useState<ExportSettings>({
    container: 'mp4',
    codec: 'h264',
    audioCodec: 'aac',
    width: project.canvas.width,
    height: project.canvas.height,
    fps: project.canvas.fps,
    bitrateMbps: 24,
    quality: 'high',
    encodingProfile: 'high',
    encodingMode: 'auto',
    audioSampleRate: 48000,
    audioBitrateKbps: 320,
    colorSpace: 'Rec.709',
    range: project.inPoint !== null && project.outPoint !== null ? 'in-out' : 'full',
    filename: project.name.replace(/\s+/g, '_') || 'LOOKOUT_Master',
    outputFolder: '',
    encoderBackend: 'ffmpeg',
  });

  const [status, setStatus] = useState<'idle' | 'rendering' | 'paused' | 'done' | 'error'>('idle');
  const [progressInfo, setProgressInfo] = useState<ExportProgressUpdate | null>(null);
  const [result, setResult] = useState<UnifiedExportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cancelRef = useRef(false);
  const pausedRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    detectFfmpegCapabilities().then((caps) => {
      if (!mounted) return;
      setCapabilities(caps);
      setSettings((prev) => ({
        ...prev,
        outputFolder: prev.outputFolder || caps.defaultOutputDir || '',
        encoderBackend: caps.available ? 'ffmpeg' : 'mediarecorder',
      }));
    });
    return () => {
      mounted = false;
    };
  }, []);

  const videoCodecs = useMemo(
    () => getSupportedVideoCodecs(settings.container, capabilities),
    [settings.container, capabilities]
  );
  const audioCodecs = useMemo(
    () => getSupportedAudioCodecs(settings.container, capabilities),
    [settings.container, capabilities]
  );
  const pluginExportPresets = useMemo(() => pluginRegistry.listRegisteredExportPresets(), []);

  // Keep selected video/audio codecs valid when container or detected capabilities change
  useEffect(() => {
    if (videoCodecs.length > 0 && !videoCodecs.some((c) => c.id === settings.codec)) {
      setSettings((prev) => ({ ...prev, codec: videoCodecs[0].id }));
    }
  }, [videoCodecs, settings.codec]);

  useEffect(() => {
    if (audioCodecs.length > 0 && !audioCodecs.some((c) => c.id === settings.audioCodec)) {
      setSettings((prev) => ({ ...prev, audioCodec: audioCodecs[0].id }));
    }
  }, [audioCodecs, settings.audioCodec]);

  const startFrame = settings.range === 'in-out' && project.inPoint !== null ? project.inPoint : 0;
  const endFrame =
    settings.range === 'in-out' && project.outPoint !== null && project.outPoint > startFrame
      ? project.outPoint
      : project.durationFrames;
  const totalExportFrames = Math.max(1, endFrame - startFrame);
  const durationSec = totalExportFrames / Math.max(1, settings.fps);
  const estimatedBytes = estimateExportFileSizeBytes(settings, durationSec);

  const handleContainerChange = (container: ExportSettings['container']) => {
    const nextVideo = getSupportedVideoCodecs(container, capabilities);
    const nextAudio = getSupportedAudioCodecs(container, capabilities);
    setSettings((prev) => ({
      ...prev,
      container,
      codec: nextVideo.some((c) => c.id === prev.codec) ? prev.codec : (nextVideo[0]?.id ?? 'h264'),
      audioCodec: nextAudio.some((c) => c.id === prev.audioCodec)
        ? prev.audioCodec
        : (nextAudio[0]?.id ?? 'aac'),
    }));
  };

  const handleResolutionPreset = (id: string) => {
    setResPresetId(id);
    const preset = RESOLUTION_PRESETS.find((r) => r.id === id);
    if (preset) {
      setSettings((prev) => ({ ...prev, width: preset.width, height: preset.height }));
    }
  };

  const handlePickFolder = async () => {
    const picked = await selectNativeFolder(settings.outputFolder);
    if (picked) {
      setSettings((prev) => ({ ...prev, outputFolder: picked }));
    }
  };

  const startExport = async () => {
    if (!capabilities) return;
    setStatus('rendering');
    setProgressInfo(null);
    setResult(null);
    setErrorMsg(null);
    cancelRef.current = false;
    pausedRef.current = false;

    try {
      const res = await runUnifiedExport(project, settings, capabilities, {
        onProgress: (p) => {
          setProgressInfo(p);
          setStatus(p.phase === 'paused' ? 'paused' : 'rendering');
        },
        isCancelled: () => cancelRef.current,
        isPaused: () => pausedRef.current,
      });
      setResult(res);
      setStatus('done');
    } catch (err) {
      if (cancelRef.current) {
        setStatus('idle');
        setProgressInfo(null);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Export failed.');
        setStatus('error');
      }
    }
  };

  const handleTogglePause = () => {
    pausedRef.current = !pausedRef.current;
    setStatus(pausedRef.current ? 'paused' : 'rendering');
  };

  const handleCancel = () => {
    cancelRef.current = true;
    pausedRef.current = false;
    if (status !== 'rendering' && status !== 'paused') onClose();
  };

  const isBusy = status === 'rendering' || status === 'paused';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export Video"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="liquid-glass-floating w-full max-w-2xl rounded-[8px] overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#303740] bg-[#20252B] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-[#F0F2F5]">Export Sequence</h2>
            <p className="text-[11px] text-[#AAB1BA] font-mono tabular-nums mt-0.5">
              {settings.width}×{settings.height} · {settings.fps} fps · {framesToTimecode(totalExportFrames, settings.fps)}
              {capabilities
                ? capabilities.available
                  ? ` · FFmpeg (${capabilities.runtime === 'tauri' ? 'Native Desktop' : 'Local Engine'})`
                  : ' · Browser Fallback (MediaRecorder)'
                : ' · Detecting encoders…'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close export dialog"
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Export Configuration */}
        <div className="p-5 space-y-4 text-xs overflow-y-auto">
          {/* Output Filename & Destination Folder */}
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Export Filename</span>
              <input
                type="text"
                disabled={isBusy}
                value={settings.filename}
                onChange={(e) => setSettings({ ...settings, filename: e.target.value })}
                className="w-full h-8 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5] focus:outline-none focus:border-white/40"
              />
            </label>
            <div className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Destination Folder</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  disabled={isBusy}
                  value={settings.outputFolder || (isTauriDesktop() ? 'Default Videos/LOOKOUT Exports' : 'Server Export Directory')}
                  onChange={(e) => setSettings({ ...settings, outputFolder: e.target.value })}
                  className="flex-1 h-8 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] text-[#AAB1BA] font-mono text-[10px] focus:outline-none focus:border-white/40"
                />
                {isTauriDesktop() && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handlePickFolder}
                    title="Choose destination folder"
                    className="h-8 px-2.5 rounded-lg bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[#F0F2F5] cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Optional Plugin Export Presets */}
          {pluginExportPresets.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] text-[#737D88]">Plugin Presets:</span>
              {pluginExportPresets.map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    setSettings((prev) => ({
                      ...prev,
                      container: pr.container,
                      codec: pr.codec,
                      bitrateMbps: pr.bitrateMbps,
                    }))
                  }
                  className="h-6 px-2.5 rounded-lg bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10px] text-[#F0F2F5] cursor-pointer"
                >
                  {pr.name}
                </button>
              ))}
            </div>
          )}

          {/* Format, Video Codec, Encoding Mode, Encoder Backend */}
          <div className="grid grid-cols-4 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Container Format</span>
              <select
                disabled={isBusy}
                value={settings.container}
                onChange={(e) => handleContainerChange(e.target.value as ExportSettings['container'])}
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
              >
                <option value="mp4" className="bg-[#1B1F25]">MP4 (.mp4)</option>
                <option value="mov" className="bg-[#1B1F25]">QuickTime (.mov)</option>
                <option value="webm" className="bg-[#1B1F25]">WebM (.webm)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Video Codec (Detected)</span>
              <select
                disabled={isBusy}
                value={settings.codec}
                onChange={(e) => setSettings({ ...settings, codec: e.target.value as ExportSettings['codec'] })}
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
              >
                {videoCodecs.map((vc) => (
                  <option key={vc.id} value={vc.id} className="bg-[#1B1F25]">
                    {vc.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Encoding Mode</span>
              <select
                disabled={isBusy}
                value={settings.encodingMode ?? 'auto'}
                onChange={(e) =>
                  setSettings({ ...settings, encodingMode: e.target.value as ExportEncodingMode })
                }
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
              >
                <option value="auto" className="bg-[#1B1F25]">Auto (HW Preferred)</option>
                <option value="hardware" className="bg-[#1B1F25]">Hardware GPU Only</option>
                <option value="software" className="bg-[#1B1F25]">Software CPU</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Encoder Backend</span>
              <select
                disabled={isBusy}
                value={settings.encoderBackend || 'ffmpeg'}
                onChange={(e) =>
                  setSettings({ ...settings, encoderBackend: e.target.value as 'ffmpeg' | 'mediarecorder' })
                }
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
              >
                {capabilities?.available && (
                  <option value="ffmpeg" className="bg-[#1B1F25]">
                    FFmpeg Native Pipeline
                  </option>
                )}
                <option value="mediarecorder" className="bg-[#1B1F25]">
                  Browser MediaRecorder (Fallback)
                </option>
              </select>
            </label>
          </div>

          {/* Resolution & Frame Rate */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block space-y-1">
                <span className="text-[11px] text-[#AAB1BA]">Resolution</span>
                <select
                  disabled={isBusy}
                  value={resPresetId}
                  onChange={(e) => handleResolutionPreset(e.target.value)}
                  className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
                >
                  {RESOLUTION_PRESETS.map((r) => (
                    <option key={r.id} value={r.id} className="bg-[#1B1F25]">
                      {r.label}
                    </option>
                  ))}
                  <option value="custom" className="bg-[#1B1F25]">Custom Resolution…</option>
                </select>
              </label>
              {resPresetId === 'custom' && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={128}
                    max={7680}
                    step={2}
                    disabled={isBusy}
                    aria-label="Custom width"
                    value={settings.width}
                    onChange={(e) => setSettings({ ...settings, width: Math.max(128, Number(e.target.value) || 1920) })}
                    className="h-7 px-2 rounded-lg bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5]"
                  />
                  <input
                    type="number"
                    min={128}
                    max={4320}
                    step={2}
                    disabled={isBusy}
                    aria-label="Custom height"
                    value={settings.height}
                    onChange={(e) => setSettings({ ...settings, height: Math.max(128, Number(e.target.value) || 1080) })}
                    className="h-7 px-2 rounded-lg bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5]"
                  />
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block space-y-1">
                <span className="text-[11px] text-[#AAB1BA]">Frame Rate</span>
                <select
                  disabled={isBusy}
                  value={fpsCustomMode ? 'custom' : String(settings.fps)}
                  onChange={(e) => {
                    if (e.target.value === 'custom') {
                      setFpsCustomMode(true);
                    } else {
                      setFpsCustomMode(false);
                      setSettings({ ...settings, fps: Number(e.target.value) });
                    }
                  }}
                  className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] font-mono text-[#F0F2F5]"
                >
                  {FPS_PRESETS.map((f) => (
                    <option key={f} value={String(f)} className="bg-[#1B1F25]">
                      {f} FPS
                    </option>
                  ))}
                  <option value="custom" className="bg-[#1B1F25]">Custom FPS…</option>
                </select>
              </label>
              {fpsCustomMode && (
                <input
                  type="number"
                  min={1}
                  max={120}
                  step={0.01}
                  disabled={isBusy}
                  aria-label="Custom frame rate"
                  value={settings.fps}
                  onChange={(e) => setSettings({ ...settings, fps: Math.max(1, Math.min(120, Number(e.target.value) || 30)) })}
                  className="w-full h-7 px-2 rounded-lg bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5]"
                />
              )}
            </div>
          </div>

          {/* Quality, Encoding Profile, Bitrate, Colour Space */}
          <div className="grid grid-cols-4 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Quality Preset</span>
              <select
                disabled={isBusy}
                value={settings.quality}
                onChange={(e) => setSettings({ ...settings, quality: e.target.value as ExportSettings['quality'] })}
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
              >
                <option value="draft" className="bg-[#1B1F25]">Draft</option>
                <option value="standard" className="bg-[#1B1F25]">Standard</option>
                <option value="high" className="bg-[#1B1F25]">High</option>
                <option value="master" className="bg-[#1B1F25]">Master</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Encoding Profile</span>
              <select
                disabled={isBusy}
                value={settings.encodingProfile}
                onChange={(e) =>
                  setSettings({ ...settings, encodingProfile: e.target.value as ExportSettings['encodingProfile'] })
                }
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
              >
                {settings.codec === 'prores' ? (
                  <>
                    <option value="prores-lt" className="bg-[#1B1F25]">ProRes 422 LT</option>
                    <option value="prores-422" className="bg-[#1B1F25]">ProRes 422</option>
                    <option value="prores-hq" className="bg-[#1B1F25]">ProRes 422 HQ</option>
                    <option value="prores-4444" className="bg-[#1B1F25]">ProRes 4444 (10-bit Alpha)</option>
                  </>
                ) : settings.codec === 'dnxhr' ? (
                  <>
                    <option value="dnxhr-lb" className="bg-[#1B1F25]">DNxHR LB (Low Bandwidth)</option>
                    <option value="dnxhr-sq" className="bg-[#1B1F25]">DNxHR SQ (Standard)</option>
                    <option value="dnxhr-hq" className="bg-[#1B1F25]">DNxHR HQ (High Quality)</option>
                    <option value="dnxhr-hqx" className="bg-[#1B1F25]">DNxHR HQX (10-bit Mastering)</option>
                  </>
                ) : (
                  <>
                    <option value="baseline" className="bg-[#1B1F25]">Baseline</option>
                    <option value="main" className="bg-[#1B1F25]">Main</option>
                    <option value="high" className="bg-[#1B1F25]">High</option>
                  </>
                )}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Video Bitrate (Mbps)</span>
              <input
                type="number"
                min={1}
                max={400}
                disabled={isBusy || settings.codec === 'prores' || settings.codec === 'dnxhr'}
                value={settings.bitrateMbps}
                onChange={(e) => setSettings({ ...settings, bitrateMbps: Math.max(1, Number(e.target.value) || 18) })}
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5] disabled:opacity-40"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Colour Space</span>
              <select
                disabled={isBusy}
                value={settings.colorSpace}
                onChange={(e) => setSettings({ ...settings, colorSpace: e.target.value as ExportSettings['colorSpace'] })}
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
              >
                <option value="Rec.709" className="bg-[#1B1F25]">Rec.709</option>
                <option value="Rec.709 Gamma 2.4" className="bg-[#1B1F25]">Rec.709 Gamma 2.4</option>
                <option value="sRGB" className="bg-[#1B1F25]">sRGB</option>
                <option value="Rec.2020" className="bg-[#1B1F25]">Rec.2020</option>
                <option value="Rec.2020 HLG" className="bg-[#1B1F25]">Rec.2020 HLG</option>
                <option value="Rec.2020 PQ" className="bg-[#1B1F25]">Rec.2020 PQ (HDR10)</option>
              </select>
            </label>
          </div>

          {/* Audio Settings & Export Range */}
          <div className="grid grid-cols-4 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Audio Codec</span>
              <select
                disabled={isBusy}
                value={settings.audioCodec}
                onChange={(e) => setSettings({ ...settings, audioCodec: e.target.value as ExportAudioCodec })}
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
              >
                {audioCodecs.map((ac) => (
                  <option key={ac.id} value={ac.id} className="bg-[#1B1F25]">
                    {ac.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Sample Rate</span>
              <select
                disabled={isBusy}
                value={settings.audioSampleRate}
                onChange={(e) =>
                  setSettings({ ...settings, audioSampleRate: Number(e.target.value) as 44100 | 48000 })
                }
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] font-mono text-[#F0F2F5]"
              >
                <option value={48000} className="bg-[#1B1F25]">48 kHz</option>
                <option value={44100} className="bg-[#1B1F25]">44.1 kHz</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Audio Bitrate</span>
              <select
                disabled={isBusy || settings.audioCodec === 'pcm' || settings.audioCodec === 'wav'}
                value={settings.audioBitrateKbps}
                onChange={(e) =>
                  setSettings({ ...settings, audioBitrateKbps: Number(e.target.value) as 128 | 192 | 256 | 320 })
                }
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] font-mono text-[#F0F2F5] disabled:opacity-40"
              >
                <option value={128} className="bg-[#1B1F25]">128 kbps</option>
                <option value={192} className="bg-[#1B1F25]">192 kbps</option>
                <option value={256} className="bg-[#1B1F25]">256 kbps</option>
                <option value={320} className="bg-[#1B1F25]">320 kbps</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[#AAB1BA]">Timeline Range</span>
              <select
                disabled={isBusy}
                value={settings.range}
                onChange={(e) => setSettings({ ...settings, range: e.target.value as 'full' | 'in-out' })}
                className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
              >
                <option value="full" className="bg-[#1B1F25]">Entire Sequence</option>
                <option value="in-out" className="bg-[#1B1F25]">In / Out Range</option>
              </select>
            </label>
          </div>

          {/* Summary Row: Estimated File Size + Detected Hardware Info */}
          <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#20252B] border border-[#303740] text-[11px] text-[#AAB1BA]">
            <span className="font-mono tabular-nums">
              Estimated Size: {estimatedBytes !== null ? formatBytes(estimatedBytes) : 'Variable (Intra-frame codec)'}
            </span>
            <span className="font-mono text-[10px] text-[#737D88]">
              {capabilities?.hardwareEncoders.length
                ? `HW Detected: ${capabilities.hardwareEncoders.slice(0, 2).join(', ')}`
                : 'CPU / Software Encoding'}
            </span>
          </div>

          {/* Real-Time Progress */}
          {isBusy && progressInfo && (
            <div className="rounded-xl bg-[#20252B] border border-[#303740] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-2 text-[#F0F2F5]">
                  {status === 'paused' ? (
                    <Pause className="w-3.5 h-3.5" />
                  ) : (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>
                    {progressInfo.phase === 'audio-mixdown'
                      ? 'Mixing timeline audio bus (WAV 16-bit)…'
                      : progressInfo.phase === 'muxing'
                        ? 'Finalizing FFmpeg container & A/V sync…'
                        : progressInfo.phase === 'paused'
                          ? 'Export paused'
                          : 'Encoding full-resolution timeline frames…'}
                  </span>
                </span>
                <span className="font-mono tabular-nums text-[#AAB1BA]">
                  {progressInfo.renderedFrames} / {progressInfo.totalFrames} f ({progressInfo.percent}%)
                  {progressInfo.encodedFps > 0 ? ` · ${progressInfo.encodedFps} fps` : ''}
                  {progressInfo.resolvedEncoder ? ` · ${progressInfo.resolvedEncoder}` : ''}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#A1A1AA] to-[#F5F5F5] transition-all duration-150"
                  style={{ width: `${progressInfo.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Completed State */}
          {status === 'done' && result && (
            <div className="rounded-xl bg-[#20252B] border border-white/20 p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[#F0F2F5] font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                    <span>
                      Export complete ({result.totalFrames} frames
                      {result.outputBytes ? ` · ${formatBytes(result.outputBytes)}` : ''}
                      {result.resolvedEncoder ? ` · ${result.resolvedEncoder}` : ''})
                    </span>
                  </div>
                  {result.outputPath && (
                    <p className="text-[10px] font-mono text-[#AAB1BA] truncate mt-0.5">{result.outputPath}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {result.outputPath && isTauriDesktop() && (
                    <button
                      type="button"
                      onClick={() => revealInFileExplorer(result.outputPath!)}
                      className="graphite-btn h-7 px-2.5 text-[11px] flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Open Folder</span>
                    </button>
                  )}
                  {result.downloadUrl && (
                    <a
                      href={result.downloadUrl}
                      download={`${settings.filename}.${result.extension}`}
                      className="graphite-btn-primary h-7 px-3 font-semibold flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download .{result.extension}</span>
                    </a>
                  )}
                </div>
              </div>
              {result.validation && (
                <div className="graphite-well px-2.5 py-1.5 text-[10px] font-mono flex items-center gap-2 text-[#AAB1BA]">
                  <ShieldCheck
                    className={`w-3.5 h-3.5 shrink-0 ${
                      result.validation.passed ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  />
                  <span>
                    {result.validation.probed
                      ? result.validation.passed
                        ? `FFprobe Verified: ${result.validation.width}×${result.validation.height} · ${result.validation.videoCodec}${result.validation.audioCodec ? ` + ${result.validation.audioCodec}` : ''} · ${result.validation.durationSec}s`
                        : `FFprobe Warnings: ${result.validation.issues.join(' ')}`
                      : 'FFprobe validation skipped (binary unavailable)'}
                  </span>
                </div>
              )}
            </div>
          )}

          {status === 'error' && errorMsg && (
            <div className="rounded-xl bg-[#20252B] border border-white/25 p-3 text-[#F0F2F5]">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3 border-t border-[#303740] flex items-center justify-between gap-2 bg-[#1B1F25] shrink-0">
          <div className="text-[10px] text-[#737D88] font-mono">
            Unified Renderer · {settings.encoderBackend === 'ffmpeg' ? 'FFmpeg Direct Pipe' : 'Browser Fallback'}
          </div>
          <div className="flex items-center gap-2">
            {isBusy && (
              <button
                type="button"
                onClick={handleTogglePause}
                className="graphite-btn h-8 px-3 text-xs flex items-center gap-1.5 cursor-pointer"
              >
                {status === 'paused' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                <span>{status === 'paused' ? 'Resume' : 'Pause'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCancel}
              className="graphite-btn h-8 px-3.5 text-xs cursor-pointer"
            >
              {isBusy ? 'Cancel Export' : 'Close'}
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                exportQueue.enqueue(project, settings);
                onClose();
                onOpenDeliverWorkspace?.();
              }}
              className="graphite-btn h-8 px-3 text-xs flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
            >
              <ListPlus className="w-3.5 h-3.5 text-[#F0F2F5]" />
              <span>Add to Queue</span>
            </button>
            <button
              type="button"
              disabled={isBusy || !capabilities}
              onClick={startExport}
              className="graphite-btn-primary h-8 px-4 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{status === 'done' ? 'Export Again' : 'Start Export'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
