import { memo, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  ListPlus,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  estimateExportFileSizeBytes,
  exportMasterAudio,
  formatBytes,
  FPS_PRESETS,
  getSupportedAudioCodecs,
  getSupportedVideoCodecs,
  RESOLUTION_PRESETS,
  validateExportCombination,
} from '../engine/exportEngine';
import { exportQueue, type ExportJobPriority } from '../engine/exportQueue';
import { createDeliverJobReference } from '../engine/crossWorkspaceBridge';
import {
  detectFfmpegCapabilities,
  isTauriDesktop,
  revealInFileExplorer,
  selectNativeFolder,
} from '../engine/nativeBridge';
import { validateProjectIntegrity } from '../engine/projectManager';
import { framesToTimecode } from '../engine/timelineLogic';
import {
  encodeExrRgba,
  encodePngRgba,
  encodeTiffRgba,
  exportVfxImageSequence,
  type ImageSequenceFormat,
} from '../engine/io3dFormats';
import {
  BROADCAST_DELIVERY_PROFILES,
  buildDcpPackageManifest,
  exportSrtCaptions,
  exportWebVttCaptions,
  formatDeliveryQcReport,
  runDeliveryQcAnalysis,
  type BroadcastDeliveryProfile,
  type DcpManifestBundle,
  type DeliveryQcReport,
} from '../engine/deliverQcEngine';
import {
  exportProjectToEdl,
  exportProjectToFcpxml,
  exportProjectToOtio,
} from '../engine/interchangeEngine';
import { renderProjectFrame } from '../engine/renderer';
import { createDefaultVfxGraph, customVfxRegistry, executeVfxGraphPasses } from '../engine/vfxGraphEngine';
import type {
  AudioBitDepth,
  CanvasConfig,
  ExportAudioCodec,
  ExportEncodingMode,
  ExportQueueJob,
  ExportSettings,
  FfmpegCapabilities,
  ProjectState,
  RenderPassChannel,
} from '../engine/types';
import { ProgramMonitor } from './ProgramMonitor';
import { WorkspaceContextMenu, type ContextMenuEntry } from './WorkspaceContextMenu';
import {
  CollapsedPanelRail,
  PanelResizeDivider,
  useWorkspaceLayout,
  WorkspaceContextBar,
} from './WorkspaceLayoutPrimitives';

type DeliverQueueCategory =
  | 'render-queue'
  | 'render-jobs'
  | 'export-versions'
  | 'video-output'
  | 'audio-output'
  | 'image-sequence'
  | 'subtitle-output'
  | 'render-presets'
  | 'render-history';

const DELIVER_CATEGORIES: { id: DeliverQueueCategory; label: string }[] = [
  { id: 'render-queue', label: 'Render Queue' },
  { id: 'render-jobs', label: 'Render Jobs' },
  { id: 'export-versions', label: 'Export Versions' },
  { id: 'video-output', label: 'Video Output' },
  { id: 'audio-output', label: 'Audio Output' },
  { id: 'image-sequence', label: 'VFX Sequence' },
  { id: 'subtitle-output', label: 'Subtitle Output' },
  { id: 'render-presets', label: 'Render Presets' },
  { id: 'render-history', label: 'Render History' },
];

interface DeliverWorkspaceProps {
  project: ProjectState;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onStepFrame: (delta: number) => void;
  onSeekFrame: (frame: number) => void;
  onUpdateCanvas: (patch: Partial<CanvasConfig>) => void;
  onMarkIn: () => void;
  onMarkOut: () => void;
  onAddMarker: () => void;
  onSplitAtPlayhead: () => void;
  renderVersion: number;
  adaptiveQuality?: boolean;
  onCommitProject?: (updater: (prev: ProjectState) => ProjectState) => void;
}

function formatEta(sec: number): string {
  if (!sec || sec <= 0) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

/**
 * WORKSPACE 07 — DELIVER
 * Dedicated mastering, codec/hardware encoder configuration, FFprobe validation,
 * and Multi-Job Background Render Queue workstation.
 */
export const DeliverWorkspace = memo(function DeliverWorkspace({
  project,
  isPlaying,
  onTogglePlay,
  onStepFrame,
  onSeekFrame,
  onUpdateCanvas,
  onMarkIn,
  onMarkOut,
  onAddMarker,
  onSplitAtPlayhead,
  renderVersion,
  adaptiveQuality = true,
  onCommitProject,
}: DeliverWorkspaceProps) {
  const {
    layout: deliverLayout,
    toggleCollapsed: toggleDeliverPanel,
    resetLayout: resetDeliverLayout,
    startResize: startDeliverResize,
    resizingAxis: deliverResizingAxis,
  } = useWorkspaceLayout('deliver');
  const [capabilities, setCapabilities] = useState<FfmpegCapabilities | null>(null);
  const [jobs, setJobs] = useState<ExportQueueJob[]>(() => exportQueue.getJobs());
  const [expandedLogJobId, setExpandedLogJobId] = useState<string | null>(null);
  const [queueCategory, setQueueCategory] = useState<DeliverQueueCategory>('render-queue');
  const [jobMenu, setJobMenu] = useState<{ x: number; y: number; job: ExportQueueJob } | null>(null);
  const [seqPass, setSeqPass] = useState<RenderPassChannel>('beauty');
  const [seqFormat, setSeqFormat] = useState<ImageSequenceFormat>('png');
  const [seqSourceId, setSeqSourceId] = useState<string>('timeline');
  const [seqStartFrame, setSeqStartFrame] = useState<number>(0);
  const [seqEndFrame, setSeqEndFrame] = useState<number>(Math.max(0, Math.min(11, project.durationFrames - 1)));
  const [seqExporting, setSeqExporting] = useState(false);
  const [seqFrames, setSeqFrames] = useState<
    { frame: number; filename: string; pass: RenderPassChannel; format: ImageSequenceFormat; sizeBytes: number; url: string }[]
  >([]);
  const [deliverCaps, setDeliverCaps] = useState<{
    ffmpegAvailable: boolean;
    ffmpegVersion: string | null;
    encoders: Record<string, boolean>;
  } | null>(null);
  const [qcReport, setQcReport] = useState<DeliveryQcReport | null>(null);
  const [qcRunning, setQcRunning] = useState(false);
  const [dcpManifest, setDcpManifest] = useState<DcpManifestBundle | null>(null);
  const [captionStatus, setCaptionStatus] = useState<string | null>(null);
  const [exchangeStatus, setExchangeStatus] = useState<string | null>(null);
  const [jobPriority, setJobPriority] = useState<ExportJobPriority>('normal');
  const [customPresetName, setCustomPresetName] = useState('');
  const [customPresets, setCustomPresets] = useState<
    { id: string; name: string; settings: Partial<ExportSettings> }[]
  >(() => {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('lookout_deliver_presets_v1') : null;
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [audioFmt, setAudioFmt] = useState<'wav' | 'aiff' | 'flac' | 'mp3' | 'aac'>('wav');
  const [audioSr, setAudioSr] = useState<44100 | 48000 | 96000>(48000);
  const [audioBitDepth, setAudioBitDepth] = useState<AudioBitDepth>(24);
  const [audioCh, setAudioCh] = useState<1 | 2 | 6>(2);
  const [audioTargetLufs, setAudioTargetLufs] = useState<number | null>(-23);
  const [audioExporting, setAudioExporting] = useState(false);
  const [audioResult, setAudioResult] = useState<{
    url?: string;
    filename: string;
    sizeBytes?: number;
    durationSec?: number;
    lufs?: number;
    truePeak?: number;
    backend?: string;
    error?: string;
  } | null>(null);

  const [resPresetId, setResPresetId] = useState<string>(() => {
    const match = RESOLUTION_PRESETS.find(
      (r) => r.width === project.canvas.width && r.height === project.canvas.height
    );
    return match ? match.id : 'custom';
  });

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
    colorSpace:
      project.colorManagement?.enabled && project.colorManagement.outputSpace === 'rec709-24'
        ? 'Rec.709 Gamma 2.4'
        : project.colorManagement?.enabled && project.colorManagement.outputSpace === 'rec2020'
          ? 'Rec.2020'
          : project.colorManagement?.enabled && project.colorManagement.outputSpace === 'hlg'
            ? 'Rec.2020 HLG'
            : project.colorManagement?.enabled && project.colorManagement.outputSpace === 'hdr10'
              ? 'Rec.2020 PQ'
              : project.colorManagement?.enabled && project.colorManagement.outputSpace === 'srgb'
                ? 'sRGB'
                : 'Rec.709',
    bitDepth:
      project.colorManagement?.enabled &&
      (project.colorManagement.outputSpace === 'hlg' ||
        project.colorManagement.outputSpace === 'hdr10' ||
        project.colorManagement.outputSpace === 'rec2020')
        ? 10
        : 8,
    range: project.inPoint !== null && project.outPoint !== null ? 'in-out' : 'full',
    filename: project.name.replace(/\s+/g, '_') || 'LOOKOUT_Master',
    outputFolder: '',
    encoderBackend: 'ffmpeg',
  });

  useEffect(() => {
    const unsub = exportQueue.subscribe(setJobs);
    return unsub;
  }, []);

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
    fetch('/api/native/deliver-capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (mounted && data && data.encoders) {
          setDeliverCaps(data);
        }
      })
      .catch(() => {
        // Keep null if offline / unavailable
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
  const settingValidation = useMemo(
    () => validateExportCombination(settings, capabilities),
    [settings, capabilities]
  );

  const queuedCount = jobs.filter((j) => j.status === 'queued').length;
  const activeJob = jobs.find((j) => j.status === 'rendering' || j.status === 'paused' || j.status === 'finalizing');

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

  const projectIntegrity = useMemo(() => validateProjectIntegrity(project), [project]);

  const vfxSequenceSources = useMemo(() => {
    const items: { id: string; label: string }[] = [{ id: 'timeline', label: 'Full Timeline Composite' }];
    for (const c of project.clips) {
      if (c.vfxGraph && (c.vfxGraph.nodes.length > 2 || c.vfxGraph.scene3d)) {
        items.push({ id: `clip:${c.id}`, label: `Clip VFX: ${c.name}` });
      }
    }
    for (const fx of customVfxRegistry.list()) {
      items.push({ id: `fx:${fx.id}`, label: `Preset: ${fx.name}` });
    }
    return items;
  }, [project.clips]);

  const projectSubtitleCues = useMemo(() => {
    const fps = Math.max(1, project.canvas.fps);
    return project.clips
      .filter((c) => c.kind === 'text' && (c.text?.content ?? c.name).trim().length > 0)
      .sort((a, b) => a.startFrame - b.startFrame)
      .map((c, idx) => ({
        id: c.id || `cue-${idx}`,
        startSec: c.startFrame / fps,
        endSec: (c.startFrame + Math.max(1, c.durationFrames)) / fps,
        text: (c.text?.content ?? c.name).trim(),
      }));
  }, [project.clips, project.canvas.fps]);

  const triggerTextDownload = (content: string, filename: string, mime = 'text/plain;charset=utf-8') => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleApplyBroadcastProfile = (p: BroadcastDeliveryProfile) => {
    const codecMap: Record<BroadcastDeliveryProfile['preferredCodec'], ExportSettings['codec']> = {
      prores: 'prores',
      dnxhr: 'dnxhr',
      h264: 'h264',
      hevc: 'hevc',
      av1: 'av1',
      exr: 'prores',
      dpx: 'prores',
    };
    const csMap: Record<BroadcastDeliveryProfile['colorSpace'], ExportSettings['colorSpace']> = {
      rec709: 'Rec.709',
      'dci-p3': 'Rec.2020',
      rec2020: 'Rec.2020',
      hdr10: 'Rec.2020 PQ',
      hlg: 'Rec.2020 HLG',
    };
    setSettings((prev) => ({
      ...prev,
      width: p.width,
      height: p.height,
      fps: p.fps,
      codec: codecMap[p.preferredCodec],
      encodingProfile:
        p.preferredCodec === 'dnxhr'
          ? (p.bitDepth >= 10 ? 'dnxhr-hqx' : 'dnxhr-hq')
          : p.preferredCodec === 'prores'
            ? (prev.encodingProfile.startsWith('prores-') ? prev.encodingProfile : 'prores-422')
            : prev.encodingProfile,
      colorSpace: csMap[p.colorSpace],
      bitDepth: p.bitDepth >= 10 ? 10 : 8,
      audioSampleRate: p.audioSampleRate === 96000 ? 48000 : p.audioSampleRate,
    }));
    setResPresetId('custom');
    if (p.preferredCodec === 'exr') {
      setSeqFormat('exr');
      setQueueCategory('image-sequence');
    }
  };

  const handleGenerateDcp = () => {
    const bundle = buildDcpPackageManifest({
      title: settings.filename || project.name || 'LOOKOUT_Master',
      aspect: settings.width >= 3800 ? (settings.height < 1900 ? 'scope-4k' : 'flat-4k') : settings.height < 950 ? 'scope-2k' : 'flat-2k',
      fps: settings.fps >= 45 ? 48 : settings.fps >= 28 ? 30 : settings.fps >= 24.5 ? 25 : 24,
      durationFrames: Math.max(1, totalExportFrames),
    });
    setDcpManifest(bundle);
  };

  const handleRunSampleQc = () => {
    setQcRunning(true);
    try {
      const w = Math.max(64, Math.min(640, Math.round(settings.width / 4)));
      const h = Math.max(36, Math.min(360, Math.round(settings.height / 4)));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas 2D unavailable');
      renderProjectFrame(canvas, project, project.playheadFrame, w, h);
      const img = ctx.getImageData(0, 0, w, h);
      const report = runDeliveryQcAnalysis({
        frames: [img.data],
        frameWidth: w,
        frameHeight: h,
        expectedFrameCount: 1,
        fps: settings.fps,
        checkBroadcastLegal: true,
      });
      setQcReport(report);
    } catch {
      setQcReport(
        runDeliveryQcAnalysis({
          frames: [],
          expectedFrameCount: 1,
          fps: settings.fps,
          checkBroadcastLegal: true,
        })
      );
    } finally {
      setQcRunning(false);
    }
  };

  useEffect(() => {
    return () => {
      seqFrames.forEach((f) => URL.revokeObjectURL(f.url));
    };
  }, [seqFrames]);

  const handleExportVfxSequence = () => {
    setSeqExporting(true);
    try {
      const s = Math.max(0, Math.min(project.durationFrames - 1, Math.round(seqStartFrame)));
      const e = Math.max(s, Math.min(s + 120, project.durationFrames - 1, Math.round(seqEndFrame)));
      const w = Math.max(64, Math.min(3840, settings.width));
      const h = Math.max(64, Math.min(2160, settings.height));
      const offCanvas = document.createElement('canvas');
      offCanvas.width = w;
      offCanvas.height = h;
      const offCtx = offCanvas.getContext('2d', { willReadFrequently: true });

      const selectedClip = seqSourceId.startsWith('clip:')
        ? project.clips.find((c) => c.id === seqSourceId.slice(5))
        : undefined;
      const selectedCustom = seqSourceId.startsWith('fx:')
        ? customVfxRegistry.get(seqSourceId.slice(3))
        : undefined;
      const graph = selectedClip?.vfxGraph ?? selectedCustom?.graph ?? createDefaultVfxGraph();
      const prefix = `${(settings.filename || 'LOOKOUT').replace(/[^a-zA-Z0-9_-]+/g, '_')}_${seqPass}`;

      const rendered: {
        frame: number;
        filename: string;
        pass: RenderPassChannel;
        format: ImageSequenceFormat;
        sizeBytes: number;
        url: string;
      }[] = [];

      for (let f = s; f <= e; f++) {
        renderProjectFrame(offCanvas, project, f, w, h, { isExport: true, captureFrameData: false });
        const imgData = offCtx?.getImageData(0, 0, w, h);
        const plate = imgData ? new Uint8ClampedArray(imgData.data) : new Uint8ClampedArray(w * h * 4);

        let frameOut: { filename: string; bytes: Uint8Array };
        if (seqSourceId === 'timeline' && seqPass === 'beauty') {
          const ext = seqFormat === 'tiff' ? 'tif' : seqFormat;
          const bytes =
            seqFormat === 'exr'
              ? encodeExrRgba(plate, w, h)
              : seqFormat === 'tiff'
                ? encodeTiffRgba(plate, w, h)
                : encodePngRgba(plate, w, h);
          frameOut = {
            filename: `${prefix}_${String(f).padStart(4, '0')}.${ext}`,
            bytes,
          };
        } else if (seqSourceId === 'timeline') {
          const passes = executeVfxGraphPasses(graph, plate, w, h, f, { localFrame: f, isExport: true });
          const passBuf = seqPass === 'matte' ? passes.alpha : passes[seqPass];
          const ext = seqFormat === 'tiff' ? 'tif' : seqFormat;
          const bytes =
            seqFormat === 'exr'
              ? encodeExrRgba(passBuf, w, h)
              : seqFormat === 'tiff'
                ? encodeTiffRgba(passBuf, w, h)
                : encodePngRgba(passBuf, w, h);
          frameOut = {
            filename: `${prefix}_${String(f).padStart(4, '0')}.${ext}`,
            bytes,
          };
        } else {
          const [single] = exportVfxImageSequence(plate, w, h, graph, f, f, {
            pass: seqPass,
            format: seqFormat,
            prefix,
            fps: settings.fps,
            clipMasks: selectedClip?.masks,
          });
          frameOut = { filename: single.filename, bytes: single.bytes };
        }

        const mime =
          seqFormat === 'png'
            ? 'image/png'
            : seqFormat === 'tiff'
              ? 'image/tiff'
              : 'application/octet-stream';
        const blob = new Blob([frameOut.bytes.buffer.slice(frameOut.bytes.byteOffset, frameOut.bytes.byteOffset + frameOut.bytes.byteLength) as ArrayBuffer], { type: mime });
        rendered.push({
          frame: f,
          filename: frameOut.filename,
          pass: seqPass,
          format: seqFormat,
          sizeBytes: frameOut.bytes.byteLength,
          url: URL.createObjectURL(blob),
        });
      }

      setSeqFrames((prev) => {
        prev.forEach((p) => URL.revokeObjectURL(p.url));
        return rendered;
      });
    } finally {
      setSeqExporting(false);
    }
  };

  useEffect(() => {
    return () => {
      if (audioResult?.url) URL.revokeObjectURL(audioResult.url);
    };
  }, [audioResult?.url]);

  const handleSaveCustomPreset = () => {
    const trimmed = customPresetName.trim() || `${settings.codec.toUpperCase()} ${settings.width}×${settings.height}`;
    const entry = {
      id: `preset-${Date.now().toString(36)}`,
      name: trimmed,
      settings: {
        container: settings.container,
        codec: settings.codec,
        audioCodec: settings.audioCodec,
        width: settings.width,
        height: settings.height,
        fps: settings.fps,
        bitrateMbps: settings.bitrateMbps,
        quality: settings.quality,
        encodingProfile: settings.encodingProfile,
        encodingMode: settings.encodingMode,
        colorSpace: settings.colorSpace,
        bitDepth: settings.bitDepth,
      },
    };
    const next = [...customPresets, entry];
    setCustomPresets(next);
    setCustomPresetName('');
    try {
      localStorage.setItem('lookout_deliver_presets_v1', JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const handleDeleteCustomPreset = (id: string) => {
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    try {
      localStorage.setItem('lookout_deliver_presets_v1', JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleExportMasterAudio = async () => {
    setAudioExporting(true);
    try {
      const res = await exportMasterAudio(project, startFrame, endFrame, {
        format: audioFmt,
        sampleRate: audioSr,
        bitDepth: audioBitDepth,
        channels: audioCh,
        targetLufs: audioTargetLufs,
        truePeakCeilingDbtp: -1.0,
        applyEffects: true,
        applyNodeGraph: true,
      });
      const blob = new Blob([res.buffer], { type: res.mimeType });
      const url = URL.createObjectURL(blob);
      const base = (settings.filename || project.name || 'LOOKOUT_Audio').replace(/[^a-zA-Z0-9_-]+/g, '_');
      setAudioResult((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return {
          url,
          filename: `${base}_master.${res.extension}`,
          sizeBytes: res.buffer.byteLength,
          durationSec: res.durationSec,
          lufs: res.metrics.integratedLufs,
          truePeak: res.metrics.truePeakDbtp,
          backend: res.backend,
        };
      });
    } catch (err) {
      setAudioResult({
        filename: `${settings.filename || 'audio'}.${audioFmt}`,
        error: err instanceof Error ? err.message : 'Audio export failed.',
      });
    } finally {
      setAudioExporting(false);
    }
  };

  const handleAddToQueue = (autoStart: boolean) => {
    if (!settingValidation.valid) return;
    exportQueue.enqueue(project, settings, undefined, jobPriority);
    if (onCommitProject) {
      onCommitProject((prev) => createDeliverJobReference(prev, settings).project);
    }
    if (autoStart && capabilities) {
      void exportQueue.startQueue(capabilities);
    }
  };

  const handleBatchEnqueueMasterAndProxy = () => {
    if (!settingValidation.valid) return;
    exportQueue.enqueue(project, settings, `${settings.filename}_MASTER.${settings.container}`, 'high');
    exportQueue.enqueue(
      project,
      {
        ...settings,
        container: 'mp4',
        codec: 'h264',
        audioCodec: 'aac',
        width: 1280,
        height: 720,
        bitrateMbps: 8,
        quality: 'standard',
        bitDepth: 8,
        filename: `${settings.filename}_Proxy720p`,
      },
      `${settings.filename}_Proxy720p.mp4`,
      'normal'
    );
    setQueueCategory('render-queue');
  };

  return (
    <div
      data-testid="deliver-workspace"
      className="animate-workspace-enter flex-1 min-h-0 flex flex-col p-2 gap-1.5 overflow-hidden text-xs"
    >
      <WorkspaceContextBar
        workspace="deliver"
        leftVisible={!deliverLayout.leftCollapsed}
        rightVisible={!deliverLayout.rightCollapsed}
        onToggleLeft={() => toggleDeliverPanel('left')}
        onToggleRight={() => toggleDeliverPanel('right')}
        onResetLayout={resetDeliverLayout}
      >
        <span className="text-[10px] text-[#8B939E] tabular-nums whitespace-nowrap shrink-0">
          {jobs.length} queued
        </span>
      </WorkspaceContextBar>

      <div className={`flex-1 min-h-0 flex gap-0 overflow-hidden ${deliverLayout.swapSidePanels ? 'flex-row-reverse' : 'flex-row'}`}>
      {/* Left Column: Render Settings Rack */}
      {deliverLayout.leftCollapsed ? (
        <CollapsedPanelRail
          side="left"
          label="Render Settings"
          onExpand={() => toggleDeliverPanel('left')}
          className={deliverLayout.swapSidePanels ? 'ml-1.5' : 'mr-1.5'}
        />
      ) : (
        <>
          <aside
            style={{ width: `${deliverLayout.leftWidth}px` }}
            className="shrink-0 graphite-panel rounded-xl flex flex-col overflow-hidden"
          >
        <div className="graphite-header h-9 px-3 flex items-center justify-between shrink-0">
          <span className="text-[11px] font-semibold text-[#F0F2F5]">Render Settings</span>
          <span className="font-mono text-[10px] text-[#737D88]">
            {capabilities?.available ? 'FFmpeg Native' : 'MediaRecorder'}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* Quick Delivery Presets */}
          <div className="grid grid-cols-3 gap-1">
            {[
              { label: 'H.264 1080p', patch: { container: 'mp4', codec: 'h264', width: 1920, height: 1080, bitrateMbps: 20, quality: 'high' } as Partial<ExportSettings>, resId: '1080p' },
              { label: 'HEVC 4K', patch: { container: 'mp4', codec: 'hevc', width: 3840, height: 2160, bitrateMbps: 45, quality: 'master' } as Partial<ExportSettings>, resId: '4k' },
              { label: 'ProRes MOV', patch: { container: 'mov', codec: 'prores', audioCodec: 'pcm', encodingProfile: 'prores-422', quality: 'master' } as Partial<ExportSettings>, resId: resPresetId },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setResPresetId(preset.resId);
                  setSettings((prev) => ({ ...prev, ...preset.patch }));
                }}
                className="graphite-btn h-6 px-1.5 text-[10px] cursor-pointer truncate"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <label className="block space-y-1">
            <span className="text-[10px] text-[#AAB1BA]">Output Filename</span>
            <input
              type="text"
              value={settings.filename}
              onChange={(e) => setSettings({ ...settings, filename: e.target.value })}
              className="graphite-well w-full h-7 px-2 text-[11px] text-[#F0F2F5] focus:outline-none focus:border-white/50"
            />
          </label>

          {isTauriDesktop() && (
            <div className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Destination Folder</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={settings.outputFolder || ''}
                  onChange={(e) => setSettings({ ...settings, outputFolder: e.target.value })}
                  className="graphite-well flex-1 h-7 px-2 font-mono text-[10px] text-[#AAB1BA]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await selectNativeFolder(settings.outputFolder);
                    if (picked) setSettings((prev) => ({ ...prev, outputFolder: picked }));
                  }}
                  className="graphite-btn h-7 px-2 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Container, Codec, Hardware Acceleration Mode */}
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Container</span>
              <select
                value={settings.container}
                onChange={(e) => handleContainerChange(e.target.value as ExportSettings['container'])}
                className="graphite-well w-full h-7 px-2 text-[11px] text-[#F0F2F5]"
              >
                <option value="mp4" className="bg-[#20252B]">MP4 (.mp4)</option>
                <option value="mov" className="bg-[#20252B]">QuickTime (.mov)</option>
                <option value="webm" className="bg-[#20252B]">WebM (.webm)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Video Codec</span>
              <select
                value={settings.codec}
                onChange={(e) => setSettings({ ...settings, codec: e.target.value as ExportSettings['codec'] })}
                className="graphite-well w-full h-7 px-2 text-[11px] text-[#F0F2F5]"
              >
                {videoCodecs.map((vc) => (
                  <option key={vc.id} value={vc.id} className="bg-[#20252B]">
                    {vc.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Encoding Mode</span>
              <select
                aria-label="Encoding Mode"
                value={settings.encodingMode ?? 'auto'}
                onChange={(e) =>
                  setSettings({ ...settings, encodingMode: e.target.value as ExportEncodingMode })
                }
                className="graphite-well w-full h-7 px-2 text-[11px] text-[#F0F2F5]"
              >
                <option value="auto" className="bg-[#20252B]">Auto (HW Preferred)</option>
                <option value="hardware" className="bg-[#20252B]">Hardware GPU Only</option>
                <option value="software" className="bg-[#20252B]">Software CPU</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Range</span>
              <select
                value={settings.range}
                onChange={(e) => setSettings({ ...settings, range: e.target.value as 'full' | 'in-out' })}
                className="graphite-well w-full h-7 px-2 text-[11px] text-[#F0F2F5]"
              >
                <option value="full" className="bg-[#20252B]">Entire Sequence</option>
                <option value="in-out" className="bg-[#20252B]">In / Out Range</option>
              </select>
            </label>
          </div>

          {/* Resolution & FPS */}
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Resolution</span>
              <select
                value={resPresetId}
                onChange={(e) => {
                  const id = e.target.value;
                  setResPresetId(id);
                  const found = RESOLUTION_PRESETS.find((r) => r.id === id);
                  if (found) setSettings((prev) => ({ ...prev, width: found.width, height: found.height }));
                }}
                className="graphite-well w-full h-7 px-2 text-[11px] text-[#F0F2F5]"
              >
                {RESOLUTION_PRESETS.map((r) => (
                  <option key={r.id} value={r.id} className="bg-[#20252B]">
                    {r.label}
                  </option>
                ))}
                <option value="custom" className="bg-[#20252B]">Custom…</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Frame Rate</span>
              <select
                value={String(settings.fps)}
                onChange={(e) => setSettings({ ...settings, fps: Number(e.target.value) })}
                className="graphite-well w-full h-7 px-2 font-mono text-[11px] text-[#F0F2F5]"
              >
                {FPS_PRESETS.map((f) => (
                  <option key={f} value={String(f)} className="bg-[#20252B]">
                    {f} FPS
                  </option>
                ))}
              </select>
            </label>
          </div>

          {resPresetId === 'custom' && (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={128}
                max={7680}
                step={2}
                value={settings.width}
                onChange={(e) => setSettings({ ...settings, width: Math.max(128, Number(e.target.value) || 1920) })}
                className="graphite-well h-7 px-2 font-mono tabular-nums text-[11px] text-[#F0F2F5]"
              />
              <input
                type="number"
                min={128}
                max={4320}
                step={2}
                value={settings.height}
                onChange={(e) => setSettings({ ...settings, height: Math.max(128, Number(e.target.value) || 1080) })}
                className="graphite-well h-7 px-2 font-mono tabular-nums text-[11px] text-[#F0F2F5]"
              />
            </div>
          )}

          {/* Quality, Bitrate, Colour Space, Audio */}
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Quality</span>
              <select
                value={settings.quality}
                onChange={(e) => setSettings({ ...settings, quality: e.target.value as ExportSettings['quality'] })}
                className="graphite-well w-full h-7 px-1.5 text-[10px] text-[#F0F2F5]"
              >
                <option value="draft" className="bg-[#20252B]">Draft</option>
                <option value="standard" className="bg-[#20252B]">Standard</option>
                <option value="high" className="bg-[#20252B]">High</option>
                <option value="master" className="bg-[#20252B]">Master</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Mbps</span>
              <input
                type="number"
                min={1}
                max={400}
                disabled={settings.codec === 'prores' || settings.codec === 'dnxhr'}
                value={settings.bitrateMbps}
                onChange={(e) => setSettings({ ...settings, bitrateMbps: Math.max(1, Number(e.target.value) || 20) })}
                className="graphite-well w-full h-7 px-2 font-mono tabular-nums text-[11px] text-[#F0F2F5] disabled:opacity-40"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Audio</span>
              <select
                value={settings.audioCodec}
                onChange={(e) => setSettings({ ...settings, audioCodec: e.target.value as ExportAudioCodec })}
                className="graphite-well w-full h-7 px-1.5 text-[10px] text-[#F0F2F5]"
              >
                {audioCodecs.map((ac) => (
                  <option key={ac.id} value={ac.id} className="bg-[#20252B]">
                    {ac.id.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Colour Profile</span>
              <select
                aria-label="Export Colour Profile"
                value={settings.colorSpace}
                onChange={(e) => setSettings({ ...settings, colorSpace: e.target.value as ExportSettings['colorSpace'] })}
                className="graphite-well w-full h-7 px-2 text-[10px] text-[#F0F2F5]"
              >
                <option value="Rec.709" className="bg-[#20252B]">Rec.709</option>
                <option value="Rec.709 Gamma 2.4" className="bg-[#20252B]">Rec.709 Gamma 2.4</option>
                <option value="sRGB" className="bg-[#20252B]">sRGB</option>
                <option value="Rec.2020" className="bg-[#20252B]">Rec.2020</option>
                <option value="Rec.2020 HLG" className="bg-[#20252B]">Rec.2020 HLG</option>
                <option value="Rec.2020 PQ" className="bg-[#20252B]">Rec.2020 PQ (HDR10)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Bit Depth</span>
              <select
                aria-label="Export Bit Depth"
                value={String(
                  settings.codec === 'prores' || (settings.codec === 'dnxhr' && settings.encodingProfile === 'dnxhr-hqx')
                    ? 10
                    : (settings.bitDepth ?? 8)
                )}
                disabled={settings.codec === 'prores' || settings.codec === 'dnxhr' || settings.codec === 'h264'}
                onChange={(e) => setSettings({ ...settings, bitDepth: Number(e.target.value) === 10 ? 10 : 8 })}
                className="graphite-well w-full h-7 px-2 text-[10px] text-[#F0F2F5] disabled:opacity-50"
              >
                <option value="8" className="bg-[#20252B]">8-bit 4:2:0 / 4:2:2</option>
                <option value="10" className="bg-[#20252B]">10-bit (ProRes/DNxHR HQX/HEVC/AV1)</option>
              </select>
            </label>
          </div>

          {/* Hardware Encoder & Decoder Capability Readout */}
          <div className="graphite-well p-2.5 space-y-1 text-[10px]">
            <div className="flex items-center justify-between text-[#AAB1BA] font-medium">
              <span className="flex items-center gap-1.5">
                <Cpu className="w-3 h-3 text-[#F0F2F5]" />
                Detected Hardware Acceleration
              </span>
              <span className="font-mono tabular-nums text-[#AAB1BA]">
                {estimatedBytes !== null ? formatBytes(estimatedBytes) : 'Variable'}
              </span>
            </div>
            <div className="font-mono text-[9px] text-[#AAB1BA]">
              Encoders:{' '}
              {capabilities?.hardwareEncoders.length
                ? capabilities.hardwareEncoders.join(', ')
                : 'None detected (CPU software active)'}
            </div>
            <div className="font-mono text-[9px] text-[#AAB1BA]">
              HW Decoders:{' '}
              {capabilities?.hardwareDecoders?.length
                ? capabilities.hardwareDecoders.join(', ')
                : 'CPU decode'}
            </div>
            <div className="font-mono text-[9px] text-[#AAB1BA]">
              FFprobe Validation: {capabilities?.ffprobeAvailable ? 'Available' : 'Unavailable'} ·{' '}
              {framesToTimecode(totalExportFrames, settings.fps)}
            </div>
          </div>

          {/* Pre-Render Project Integrity Summary */}
          {(() => {
            const integrityIssues = [
              ...projectIntegrity.missingMediaIds.map((id) => `Missing media: ${id}`),
              ...projectIntegrity.danglingReferences,
              ...projectIntegrity.graphErrors,
            ];
            return (
              <div
                data-testid="deliver-integrity-summary"
                className={`graphite-well p-2.5 space-y-1 text-[10px] border ${
                  projectIntegrity.valid
                    ? 'border-emerald-500/25'
                    : 'border-amber-500/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-medium text-[#F0F2F5]">
                    <ShieldCheck
                      className={`w-3 h-3 ${
                        projectIntegrity.valid ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    />
                    <span>Pre-Render Integrity</span>
                  </span>
                  <span className="font-mono text-[9px] text-[#AAB1BA]">
                    {projectIntegrity.valid ? 'PASS' : `${integrityIssues.length} err`}
                  </span>
                </div>
                <div className="font-mono text-[9px] text-[#AAB1BA]">
                  {project.clips.length} clips · {(project.crossWorkspaceLinks ?? []).length} links ·{' '}
                  {(project.deliverJobRefs ?? []).length} refs
                </div>
                {integrityIssues.slice(0, 2).map((err, idx) => (
                  <div key={idx} className="text-[9px] text-amber-300 truncate" title={err}>
                    • {err}
                  </div>
                ))}
                {projectIntegrity.warnings.slice(0, 1).map((warn, idx) => (
                  <div key={idx} className="text-[9px] text-[#9BA3AE] truncate" title={warn}>
                    • {warn}
                  </div>
                ))}
              </div>
            );
          })()}

          {/* Honest Host Encoder Matrix */}
          <div className="graphite-well p-2.5 space-y-1.5 text-[10px]" data-testid="deliver-encoder-matrix">
            <div className="flex items-center justify-between">
              <span className="font-medium text-[#F0F2F5]">Host Encoder Matrix</span>
              <span className="font-mono text-[9px] text-[#9BA3AE]">
                {deliverCaps ? (deliverCaps.ffmpegAvailable ? 'FFmpeg ready' : 'FFmpeg missing') : 'Probing…'}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {[
                ['H.264', 'h264'],
                ['HEVC', 'hevc'],
                ['AV1', 'av1'],
                ['ProRes', 'prores'],
                ['DNxHR', 'dnxhr'],
                ['J2K', 'jpeg2000Dcp'],
                ['DPX', 'dpx'],
                ['EXR', 'exr'],
                ['AAC', 'aac'],
                ['PCM24', 'pcm24'],
              ].map(([label, key]) => {
                const ok = Boolean(deliverCaps?.encoders?.[key]);
                return (
                  <span
                    key={key}
                    className={`px-1 py-0.5 rounded text-center font-mono text-[8.5px] border ${
                      ok
                        ? 'bg-[#172D26] border-emerald-500/40 text-emerald-300'
                        : 'bg-[#15181D] border-[#2A3038] text-[#737D88]'
                    }`}
                    title={ok ? `${label} encoder detected on host` : `${label} unavailable on host`}
                  >
                    {label}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* Add to Render Queue / Quick Export Buttons */}
        <div className="p-2.5 border-t border-[#303740] flex flex-col gap-1.5 shrink-0 bg-[#20252B]">
          {(settingValidation.errors.length > 0 || settingValidation.warnings.length > 0) && (
            <div
              data-testid="deliver-settings-validation"
              className={`rounded px-2 py-1.5 text-[9.5px] space-y-0.5 border ${
                settingValidation.errors.length > 0
                  ? 'bg-red-950/35 border-red-500/40 text-red-300'
                  : 'bg-amber-950/30 border-amber-500/35 text-amber-200'
              }`}
            >
              {settingValidation.errors.map((err, i) => (
                <div key={`e-${i}`}>✕ {err}</div>
              ))}
              {settingValidation.warnings.slice(0, 1).map((warn, i) => (
                <div key={`w-${i}`}>! {warn}</div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-[#AAB1BA]">Job Priority</span>
            <select
              aria-label="Export Job Priority"
              value={jobPriority}
              onChange={(e) => setJobPriority(e.target.value as ExportJobPriority)}
              className="graphite-well h-6 px-2 text-[10px] text-[#F0F2F5]"
            >
              <option value="urgent" className="bg-[#20252B]">Urgent</option>
              <option value="high" className="bg-[#20252B]">High</option>
              <option value="normal" className="bg-[#20252B]">Normal</option>
              <option value="low" className="bg-[#20252B]">Low</option>
            </select>
          </div>

          <button
            type="button"
            data-testid="deliver-add-queue-btn"
            disabled={!settingValidation.valid}
            onClick={() => handleAddToQueue(false)}
            className="graphite-btn-primary h-8 w-full text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <ListPlus className="w-3.5 h-3.5" />
            <span>Add to Render Queue</span>
          </button>
          <button
            type="button"
            disabled={!capabilities || !settingValidation.valid}
            onClick={() => handleAddToQueue(true)}
            className="graphite-btn h-7 w-full text-[11px] flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>Enqueue &amp; Render Immediately</span>
          </button>
        </div>
      </aside>
          <PanelResizeDivider
            orientation="vertical"
            label="Resize render settings"
            resizing={deliverResizingAxis === 'left'}
            onPointerDown={(e) => startDeliverResize('left', e)}
            onDoubleClick={() => toggleDeliverPanel('left')}
          />
        </>
      )}

      {/* Center Column: Program Sequence Monitor */}
      <div className="flex-1 min-w-[300px] h-full min-h-0">
        <ProgramMonitor
          project={project}
          isPlaying={isPlaying}
          onTogglePlay={onTogglePlay}
          onStepFrame={onStepFrame}
          onSeekFrame={onSeekFrame}
          onUpdateCanvas={onUpdateCanvas}
          onMarkIn={onMarkIn}
          onMarkOut={onMarkOut}
          onAddMarker={onAddMarker}
          onSplitAtPlayhead={onSplitAtPlayhead}
          renderVersion={renderVersion}
          adaptiveQuality={adaptiveQuality}
        />
      </div>

      {/* Right Column: Multi-Job Background Render Queue */}
      {deliverLayout.rightCollapsed ? (
        <CollapsedPanelRail
          side="right"
          label="Render Queue"
          onExpand={() => toggleDeliverPanel('right')}
          className={deliverLayout.swapSidePanels ? 'mr-1.5' : 'ml-1.5'}
        />
      ) : (
        <>
          <PanelResizeDivider
            orientation="vertical"
            label="Resize render queue"
            resizing={deliverResizingAxis === 'right'}
            onPointerDown={(e) => startDeliverResize('right', e)}
            onDoubleClick={() => toggleDeliverPanel('right')}
          />
          <section
            style={{ width: `${deliverLayout.rightWidth}px` }}
            className="shrink-0 graphite-panel rounded-xl flex flex-col overflow-hidden"
          >
        <div className="graphite-header h-9 px-3 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] font-semibold text-[#F0F2F5]">
            Render Queue ({jobs.length})
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => exportQueue.clearFinished()}
              className="graphite-btn h-6 px-2 text-[10px] cursor-pointer"
            >
              Clear Done
            </button>
            <button
              type="button"
              data-testid="deliver-render-all-btn"
              disabled={!capabilities || queuedCount === 0 || Boolean(activeJob)}
              onClick={() => capabilities && void exportQueue.startQueue(capabilities)}
              className="graphite-btn-primary h-6 px-2.5 text-[10px] flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <Play className="w-3 h-3" />
              <span>Render All ({queuedCount})</span>
            </button>
          </div>
        </div>

        {/* Categorised Render Queue Tabs */}
        <div className="px-2 py-1.5 border-b border-[#252A31] bg-[#141619] flex flex-wrap gap-1 shrink-0">
          {DELIVER_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              data-testid={`deliver-cat-${cat.id}`}
              onClick={() => setQueueCategory(cat.id)}
              className={`h-5 px-1.5 rounded text-[9.5px] cursor-pointer transition-colors ${
                queueCategory === cat.id
                  ? 'bg-[#282F39] text-white border border-[#3E4754]'
                  : 'text-[#8B93A0] hover:text-white bg-[#191C20] border border-[#262B33]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {queueCategory === 'audio-output' ? (
            <div data-testid="deliver-audio-output-panel" className="space-y-2.5">
              <div className="graphite-well p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#F0F2F5]">Audio Master &amp; Stem Export</span>
                  <span className="font-mono text-[9.5px] text-[#8B93A0]">
                    {framesToTimecode(totalExportFrames, settings.fps)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[9.5px] text-[#9BA3AE]">Format</span>
                    <select
                      aria-label="Audio Output Format"
                      value={audioFmt}
                      onChange={(e) => setAudioFmt(e.target.value as 'wav' | 'aiff' | 'flac' | 'mp3' | 'aac')}
                      className="graphite-well w-full h-7 px-2 text-[10.5px] text-[#F0F2F5]"
                    >
                      <option value="wav" className="bg-[#20252B]">WAV (In-Browser DSP)</option>
                      <option value="aiff" className="bg-[#20252B]">AIFF (In-Browser DSP)</option>
                      <option value="flac" className="bg-[#20252B]">FLAC (Server FFmpeg)</option>
                      <option value="mp3" className="bg-[#20252B]">MP3 320k (Server FFmpeg)</option>
                      <option value="aac" className="bg-[#20252B]">AAC / M4A (Server FFmpeg)</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] text-[#9BA3AE]">Sample Rate</span>
                    <select
                      aria-label="Audio Output Sample Rate"
                      value={String(audioSr)}
                      onChange={(e) => setAudioSr(Number(e.target.value) as 44100 | 48000 | 96000)}
                      className="graphite-well w-full h-7 px-2 font-mono text-[10.5px] text-[#F0F2F5]"
                    >
                      <option value="44100" className="bg-[#20252B]">44.1 kHz</option>
                      <option value="48000" className="bg-[#20252B]">48.0 kHz</option>
                      <option value="96000" className="bg-[#20252B]">96.0 kHz</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] text-[#9BA3AE]">Bit Depth</span>
                    <select
                      aria-label="Audio Output Bit Depth"
                      value={String(audioBitDepth)}
                      onChange={(e) => setAudioBitDepth(Number(e.target.value) as AudioBitDepth)}
                      className="graphite-well w-full h-7 px-2 font-mono text-[10.5px] text-[#F0F2F5]"
                    >
                      <option value="16" className="bg-[#20252B]">16-bit PCM</option>
                      <option value="24" className="bg-[#20252B]">24-bit PCM</option>
                      <option value="32" className="bg-[#20252B]">32-bit Float</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] text-[#9BA3AE]">Channels</span>
                    <select
                      aria-label="Audio Output Channels"
                      value={String(audioCh)}
                      onChange={(e) => setAudioCh(Number(e.target.value) as 1 | 2 | 6)}
                      className="graphite-well w-full h-7 px-2 text-[10.5px] text-[#F0F2F5]"
                    >
                      <option value="1" className="bg-[#20252B]">Mono (1.0)</option>
                      <option value="2" className="bg-[#20252B]">Stereo (2.0)</option>
                      <option value="6" className="bg-[#20252B]">Surround (5.1)</option>
                    </select>
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-[9.5px] text-[#9BA3AE]">Loudness Normalization (ITU-R BS.1770-4)</span>
                  <select
                    aria-label="Audio Target LUFS"
                    value={audioTargetLufs === null ? 'none' : String(audioTargetLufs)}
                    onChange={(e) => setAudioTargetLufs(e.target.value === 'none' ? null : Number(e.target.value))}
                    className="graphite-well w-full h-7 px-2 text-[10.5px] text-[#F0F2F5]"
                  >
                    <option value="-23" className="bg-[#20252B]">-23.0 LUFS (EBU R128 Broadcast)</option>
                    <option value="-24" className="bg-[#20252B]">-24.0 LUFS (ATSC A/85 Cinema/TV)</option>
                    <option value="-14" className="bg-[#20252B]">-14.0 LUFS (Web / Streaming)</option>
                    <option value="none" className="bg-[#20252B]">Bypass Normalization</option>
                  </select>
                </label>
                <button
                  type="button"
                  data-testid="deliver-export-audio-btn"
                  disabled={audioExporting}
                  onClick={() => void handleExportMasterAudio()}
                  className="graphite-btn-primary h-7 w-full text-[10.5px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3 h-3" />
                  <span>{audioExporting ? 'Mixing & Encoding…' : `Export Master ${audioFmt.toUpperCase()}`}</span>
                </button>
              </div>
              {audioResult && (
                <div className="graphite-well p-2.5 space-y-1.5 text-[10px]">
                  {audioResult.error ? (
                    <div className="text-red-300">{audioResult.error}</div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between text-[#F0F2F5]">
                        <span className="font-mono truncate">{audioResult.filename}</span>
                        <span className="font-mono text-[#9BA3AE]">{formatBytes(audioResult.sizeBytes ?? 0)}</span>
                      </div>
                      <div className="font-mono text-[9.5px] text-[#AAB1BA]">
                        Integrated: {audioResult.lufs?.toFixed(1)} LUFS · True Peak: {audioResult.truePeak?.toFixed(1)} dBTP · {audioResult.backend}
                      </div>
                      {audioResult.url && (
                        <a
                          href={audioResult.url}
                          download={audioResult.filename}
                          className="graphite-btn-primary h-6 px-2.5 text-[10px] inline-flex items-center gap-1"
                        >
                          <Download className="w-3 h-3" />
                          <span>Save Audio File</span>
                        </a>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          ) : queueCategory === 'render-presets' ? (
            <div className="space-y-2">
              <div className="graphite-well p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold text-[#F0F2F5]">Batch &amp; Custom Presets</span>
                  <button
                    type="button"
                    data-testid="deliver-batch-master-proxy-btn"
                    disabled={!settingValidation.valid}
                    onClick={handleBatchEnqueueMasterAndProxy}
                    className="graphite-btn-primary h-6 px-2 text-[9.5px] disabled:opacity-40 cursor-pointer"
                  >
                    Batch Master + 720p Proxy
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    placeholder="Preset name…"
                    value={customPresetName}
                    onChange={(e) => setCustomPresetName(e.target.value)}
                    className="graphite-well flex-1 h-6 px-2 text-[10px] text-[#F0F2F5]"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCustomPreset}
                    className="graphite-btn h-6 px-2 text-[9.5px] cursor-pointer"
                  >
                    Save Preset
                  </button>
                </div>
              </div>

              {customPresets.map((cp) => (
                <div
                  key={cp.id}
                  className="graphite-well p-2 flex items-center justify-between gap-2 border border-[#3B424D]"
                >
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-semibold text-[#F0F2F5] truncate">{cp.name}</div>
                    <div className="text-[9px] font-mono text-[#8B93A0] truncate">
                      {cp.settings.width}×{cp.settings.height} · {cp.settings.codec?.toUpperCase()} · {cp.settings.container?.toUpperCase()}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSettings((prev) => ({ ...prev, ...cp.settings }))}
                      className="graphite-btn h-6 px-2 text-[9.5px] cursor-pointer"
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomPreset(cp.id)}
                      className="graphite-btn w-6 h-6 flex items-center justify-center text-[#8B93A0] hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}

              {[
                { name: 'Master ProRes 422 MOV', desc: '10-bit Broadcast Master · PCM Audio', patch: { container: 'mov', codec: 'prores', audioCodec: 'pcm', encodingProfile: 'prores-422', quality: 'master' } as Partial<ExportSettings> },
                { name: 'YouTube / Web 4K HEVC', desc: '3840×2160 · 45 Mbps · AAC 320k', patch: { container: 'mp4', codec: 'hevc', width: 3840, height: 2160, bitrateMbps: 45, quality: 'master' } as Partial<ExportSettings> },
                { name: 'Delivery H.264 1080p', desc: '1920×1080 · 20 Mbps · Rec.709', patch: { container: 'mp4', codec: 'h264', width: 1920, height: 1080, bitrateMbps: 20, quality: 'high' } as Partial<ExportSettings> },
                { name: 'Audio Stem Master (WAV/AAC)', desc: '48kHz · 320 kbps High Bitrate', patch: { container: 'mp4', audioSampleRate: 48000, audioBitrateKbps: 320 } as Partial<ExportSettings> },
              ].map((rp) => (
                <div
                  key={rp.name}
                  className="graphite-well p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#F0F2F5] truncate">{rp.name}</div>
                    <div className="text-[9.5px] text-[#8B93A0] truncate">{rp.desc}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSettings((prev) => ({ ...prev, ...rp.patch }))}
                    className="graphite-btn h-6 px-2 text-[9.5px] shrink-0 cursor-pointer"
                  >
                    Load
                  </button>
                </div>
              ))}
              <div className="pt-2 border-t border-[#262B33] space-y-1.5">
                <div className="text-[10px] font-semibold text-[#AAB1BA] px-0.5">Broadcast &amp; Cinema Profiles</div>
                {BROADCAST_DELIVERY_PROFILES.map((bp) => (
                  <div
                    key={bp.id}
                    className="graphite-well p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#F0F2F5] truncate">{bp.name}</div>
                      <div className="text-[9px] font-mono text-[#8B93A0] truncate">
                        {bp.width}×{bp.height} · {bp.fps}p · {bp.colorSpace.toUpperCase()} · {bp.targetLufs} LUFS
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleApplyBroadcastProfile(bp)}
                      className="graphite-btn h-6 px-2 text-[9.5px] shrink-0 cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : queueCategory === 'image-sequence' ? (
            <div data-testid="deliver-image-sequence-panel" className="space-y-2.5">
              <div className="graphite-well p-2.5 space-y-2">
                <div className="text-[11px] font-semibold text-[#F0F2F5]">VFX Multi-Pass &amp; Image Sequence</div>
                <label className="block space-y-1">
                  <span className="text-[9.5px] text-[#9BA3AE]">Graph / Source</span>
                  <select
                    aria-label="Sequence Source"
                    value={seqSourceId}
                    onChange={(e) => setSeqSourceId(e.target.value)}
                    className="graphite-well w-full h-7 px-2 text-[10.5px] text-[#F0F2F5]"
                  >
                    {vfxSequenceSources.map((src) => (
                      <option key={src.id} value={src.id} className="bg-[#20252B]">
                        {src.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[9.5px] text-[#9BA3AE]">Render Pass</span>
                    <select
                      aria-label="Sequence Render Pass"
                      value={seqPass}
                      onChange={(e) => setSeqPass(e.target.value as RenderPassChannel)}
                      className="graphite-well w-full h-7 px-2 text-[10.5px] text-[#F0F2F5]"
                    >
                      <option value="beauty" className="bg-[#20252B]">Beauty RGBA</option>
                      <option value="alpha" className="bg-[#20252B]">Alpha Matte</option>
                      <option value="depth" className="bg-[#20252B]">Z-Depth</option>
                      <option value="normal" className="bg-[#20252B]">World Normal</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] text-[#9BA3AE]">Image Format</span>
                    <select
                      aria-label="Sequence Format"
                      value={seqFormat}
                      onChange={(e) => setSeqFormat(e.target.value as ImageSequenceFormat)}
                      className="graphite-well w-full h-7 px-2 text-[10.5px] text-[#F0F2F5]"
                    >
                      <option value="png" className="bg-[#20252B]">PNG (.png)</option>
                      <option value="tiff" className="bg-[#20252B]">TIFF (.tif)</option>
                      <option value="exr" className="bg-[#20252B]">OpenEXR 32f (.exr)</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[9.5px] text-[#9BA3AE]">Start Frame</span>
                    <input
                      type="number"
                      min={0}
                      max={Math.max(0, project.durationFrames - 1)}
                      value={seqStartFrame}
                      onChange={(e) => setSeqStartFrame(Math.max(0, Number(e.target.value) || 0))}
                      className="graphite-well w-full h-7 px-2 font-mono text-[10.5px] text-[#F0F2F5]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] text-[#9BA3AE]">End Frame</span>
                    <input
                      type="number"
                      min={seqStartFrame}
                      max={Math.max(seqStartFrame, project.durationFrames - 1)}
                      value={seqEndFrame}
                      onChange={(e) => setSeqEndFrame(Math.max(seqStartFrame, Number(e.target.value) || 0))}
                      className="graphite-well w-full h-7 px-2 font-mono text-[10.5px] text-[#F0F2F5]"
                    />
                  </label>
                </div>

                <button
                  type="button"
                  data-testid="deliver-export-sequence-btn"
                  disabled={seqExporting}
                  onClick={handleExportVfxSequence}
                  className="graphite-btn-primary h-7 w-full text-[10.5px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3 h-3" />
                  <span>{seqExporting ? 'Rendering Sequence…' : 'Render Image Sequence'}</span>
                </button>
              </div>

              {seqFrames.length > 0 && (
                <div className="graphite-well p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-[#D4D9E2]">
                    <span>
                      {seqFrames.length} frames · {seqFrames[0].pass.toUpperCase()} ({seqFrames[0].format.toUpperCase()})
                    </span>
                    <span className="font-mono text-[9.5px] text-[#9BA3AE]">
                      {formatBytes(seqFrames.reduce((acc, f) => acc + f.sizeBytes, 0))}
                    </span>
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1">
                    {seqFrames.map((fr) => (
                      <div
                        key={fr.frame}
                        className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#15181D] border border-[#282D36] text-[9.5px]"
                      >
                        <span className="font-mono text-[#E5E8EC] truncate">{fr.filename}</span>
                        <a
                          href={fr.url}
                          download={fr.filename}
                          className="px-1.5 py-0.5 rounded bg-[#262C36] hover:bg-[#323A47] text-white font-mono shrink-0"
                        >
                          Save ({formatBytes(fr.sizeBytes)})
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : queueCategory === 'subtitle-output' ? (
            <div className="space-y-2.5">
              <div className="graphite-well p-3 space-y-2 text-[10.5px] text-[#A5ABB3]">
                <div className="font-semibold text-[#F0F2F5]">Subtitle / Caption Export</div>
                <div>
                  Detected cues:{' '}
                  <span className="font-mono text-white">{projectSubtitleCues.length}</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={projectSubtitleCues.length === 0}
                    onClick={() => {
                      const srt = exportSrtCaptions(projectSubtitleCues);
                      triggerTextDownload(srt, `${settings.filename || 'LOOKOUT'}.srt`);
                      setCaptionStatus(`Exported ${projectSubtitleCues.length} cue(s) to .srt`);
                    }}
                    className="graphite-btn h-7 text-[10px] cursor-pointer disabled:opacity-40"
                  >
                    Export SRT (.srt)
                  </button>
                  <button
                    type="button"
                    disabled={projectSubtitleCues.length === 0}
                    onClick={() => {
                      const vtt = exportWebVttCaptions(projectSubtitleCues);
                      triggerTextDownload(vtt, `${settings.filename || 'LOOKOUT'}.vtt`, 'text/vtt;charset=utf-8');
                      setCaptionStatus(`Exported ${projectSubtitleCues.length} cue(s) to .vtt`);
                    }}
                    className="graphite-btn h-7 text-[10px] cursor-pointer disabled:opacity-40"
                  >
                    Export WebVTT (.vtt)
                  </button>
                </div>
                {captionStatus && <div className="text-[9.5px] font-mono text-emerald-300">{captionStatus}</div>}
                <p className="text-[9.5px] text-[#7c8591]">
                  Text overlays also render burned-in during video output export.
                </p>
              </div>

              {/* Timeline Interchange (CMX 3600 EDL · FCPXML 1.9 · OpenTimelineIO) */}
              <div className="graphite-well p-3 space-y-2 text-[10.5px] text-[#A5ABB3]" data-testid="deliver-interchange-panel">
                <div className="font-semibold text-[#F0F2F5]">Timeline Exchange (EDL · FCPXML · OTIO)</div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    data-testid="deliver-export-edl-btn"
                    onClick={() => {
                      const edl = exportProjectToEdl(project);
                      triggerTextDownload(edl, `${settings.filename || 'LOOKOUT'}.edl`);
                      setExchangeStatus(`Exported ${project.clips.length} clip(s) to CMX 3600 EDL`);
                    }}
                    className="graphite-btn h-7 text-[10px] cursor-pointer"
                  >
                    EDL (.edl)
                  </button>
                  <button
                    type="button"
                    data-testid="deliver-export-fcpxml-btn"
                    onClick={() => {
                      const xml = exportProjectToFcpxml(project);
                      triggerTextDownload(xml, `${settings.filename || 'LOOKOUT'}.fcpxml`, 'application/xml;charset=utf-8');
                      setExchangeStatus(`Exported ${project.clips.length} clip(s) to FCPXML 1.9`);
                    }}
                    className="graphite-btn h-7 text-[10px] cursor-pointer"
                  >
                    FCPXML
                  </button>
                  <button
                    type="button"
                    data-testid="deliver-export-otio-btn"
                    onClick={() => {
                      const otio = exportProjectToOtio(project);
                      triggerTextDownload(otio, `${settings.filename || 'LOOKOUT'}.otio`, 'application/json;charset=utf-8');
                      setExchangeStatus(`Exported ${project.clips.length} clip(s) to OpenTimelineIO`);
                    }}
                    className="graphite-btn h-7 text-[10px] cursor-pointer"
                  >
                    OTIO (.otio)
                  </button>
                </div>
                {exchangeStatus && <div className="text-[9.5px] font-mono text-emerald-300">{exchangeStatus}</div>}
              </div>

              {/* DCP XML Package Manifest */}
              <div className="graphite-well p-3 space-y-2 text-[10.5px] text-[#A5ABB3]">
                <div className="font-semibold text-[#F0F2F5]">SMPTE ST 429 DCP XML Manifest</div>
                <button
                  type="button"
                  onClick={handleGenerateDcp}
                  className="graphite-btn h-7 w-full text-[10px] cursor-pointer"
                >
                  Generate DCP XML Manifest
                </button>
                {dcpManifest && (
                  <div className="space-y-1.5">
                    <div className="text-[9.5px] text-amber-300/90 leading-snug">
                      {dcpManifest.warnings[0]}
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      <button type="button" onClick={() => triggerTextDownload(dcpManifest.cplXml, 'CPL.xml', 'application/xml')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">CPL.xml</button>
                      <button type="button" onClick={() => triggerTextDownload(dcpManifest.pklXml, 'PKL.xml', 'application/xml')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">PKL.xml</button>
                      <button type="button" onClick={() => triggerTextDownload(dcpManifest.assetMapXml, 'ASSETMAP.xml', 'application/xml')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">ASSETMAP.xml</button>
                      <button type="button" onClick={() => triggerTextDownload(dcpManifest.volIndexXml, 'VOLINDEX.xml', 'application/xml')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">VOLINDEX.xml</button>
                    </div>
                  </div>
                )}
              </div>

              {/* Sample Frame QC Check */}
              <div className="graphite-well p-3 space-y-2 text-[10.5px] text-[#A5ABB3]">
                <div className="font-semibold text-[#F0F2F5]">Output Quality Control (QC)</div>
                <button
                  type="button"
                  disabled={qcRunning}
                  onClick={handleRunSampleQc}
                  className="graphite-btn h-7 w-full text-[10px] cursor-pointer disabled:opacity-50"
                >
                  {qcRunning ? 'Analyzing Frame…' : 'Run Sample QC Check'}
                </button>
                {qcReport && (
                  <pre className="p-2 rounded bg-[#111316] border border-[#262B33] font-mono text-[9px] text-[#D4D9E2] whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
                    {formatDeliveryQcReport(qcReport)}
                  </pre>
                )}
              </div>
            </div>
          ) : (() => {
            const visibleJobs = jobs.filter((job) => {
              if (queueCategory === 'render-history') {
                return job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled';
              }
              if (queueCategory === 'render-jobs') {
                return job.status === 'queued' || job.status === 'rendering' || job.status === 'paused' || job.status === 'finalizing';
              }
              return true;
            });
            if (visibleJobs.length === 0) {
              return (
                <div className="h-full flex flex-col items-center justify-center text-center gap-2 px-6 text-[#737D88]">
                  <Download className="w-6 h-6 text-[#5B6370]" />
                  <p className="text-xs text-[#AAB1BA] font-medium">No jobs in {DELIVER_CATEGORIES.find((c) => c.id === queueCategory)?.label}</p>
                  <p className="text-[11px] leading-relaxed">
                    Configure resolution, codec, and hardware acceleration on the left, then click &ldquo;Add to Render Queue&rdquo;.
                  </p>
                </div>
              );
            }
            return visibleJobs.map((job) => {
              const isActive = job.status === 'rendering' || job.status === 'paused' || job.status === 'finalizing';
              const showLogs = expandedLogJobId === job.id;
              return (
                <div
                  key={job.id}
                  data-testid={`export-job-${job.id}`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setJobMenu({ x: e.clientX, y: e.clientY, job });
                  }}
                  className="graphite-well p-2.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-[#F0F2F5] truncate">{job.name}</span>
                        <span className="px-1 py-0.2 rounded bg-[#1A1E24] border border-[#2F3640] text-[8.5px] font-mono uppercase text-[#9BA3AE]">
                          {job.priority ?? 'normal'}
                        </span>
                      </div>
                      <div className="text-[9px] font-mono tabular-nums text-[#AAB1BA] mt-0.5">
                        {job.settings.width}×{job.settings.height} · {job.settings.fps}fps ·{' '}
                        {job.settings.codec.toUpperCase()} ({job.settings.encodingMode ?? 'auto'})
                      </div>
                      {job.resolvedEncoder && (
                        <div className="text-[9px] font-mono text-[#D4D4D8] mt-0.5">
                          Encoder: {job.resolvedEncoder}
                        </div>
                      )}
                    </div>

                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-mono uppercase shrink-0 border ${
                        job.status === 'completed'
                          ? 'bg-[#172D26] border-emerald-500/40 text-emerald-300'
                          : job.status === 'failed'
                            ? 'bg-red-950/50 border-red-500/40 text-red-300'
                            : isActive
                              ? 'bg-[#8298B0]/30 border-white/35 text-white'
                              : 'bg-[#1C2028] border-[#303740] text-[#A2AAB8]'
                      }`}
                    >
                      {job.status}
                    </span>
                  </div>

                  {/* Progress Bar */}
                  {(isActive || job.status === 'completed') && (
                    <div className="space-y-1">
                      <div className="h-1.5 w-full rounded-full bg-[#101216] border border-[#1E1E1E] overflow-hidden">
                        <div
                          className="h-full bg-[#F5F5F5] transition-all duration-150"
                          style={{ width: `${job.progress}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[9px] font-mono tabular-nums text-[#AAB1BA]">
                        <span>
                          {job.currentFrame}/{job.totalFrames}f ({job.progress}%)
                        </span>
                        <span>
                          {isActive ? `${job.fps.toFixed(1)} fps · ETA ${formatEta(job.etaSec)}` : job.fileSizeBytes ? formatBytes(job.fileSizeBytes) : ''}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* FFprobe Validation Badge */}
                  {job.validation && (
                    <div className="rounded bg-[#13171E] border border-[#303740] px-2 py-1 text-[9px] font-mono flex items-center gap-1.5 text-[#AAB1BA]">
                      <ShieldCheck
                        className={`w-3 h-3 shrink-0 ${
                          job.validation.passed ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      />
                      <span className="truncate">
                        {job.validation.probed
                          ? job.validation.passed
                            ? `Verified: ${job.validation.width}×${job.validation.height} ${job.validation.videoCodec} (${job.validation.durationSec}s)`
                            : `Issues: ${job.validation.issues.join(' ')}`
                          : 'FFprobe check skipped'}
                      </span>
                    </div>
                  )}

                  {job.error && (
                    <div className="text-[10px] text-red-300 bg-red-950/30 border border-red-500/30 rounded px-2 py-1">
                      {job.error}
                    </div>
                  )}

                  {/* Per-Job Actions */}
                  <div className="flex items-center justify-between gap-1 pt-0.5">
                    <div className="flex items-center gap-1">
                      {job.status === 'queued' && (
                        <>
                          <select
                            aria-label={`Priority for ${job.name}`}
                            value={job.priority ?? 'normal'}
                            onChange={(e) => exportQueue.setJobPriority(job.id, e.target.value as ExportJobPriority)}
                            className="graphite-well h-5 px-1 text-[9px] text-[#AAB1BA]"
                          >
                            <option value="urgent" className="bg-[#20252B]">Urgent</option>
                            <option value="high" className="bg-[#20252B]">High</option>
                            <option value="normal" className="bg-[#20252B]">Normal</option>
                            <option value="low" className="bg-[#20252B]">Low</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => exportQueue.moveJob(job.id, 'up')}
                            title="Move up in queue"
                            className="graphite-btn w-6 h-5 flex items-center justify-center cursor-pointer"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => exportQueue.moveJob(job.id, 'down')}
                            title="Move down in queue"
                            className="graphite-btn w-6 h-5 flex items-center justify-center cursor-pointer"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </>
                      )}

                      {job.status === 'rendering' && (
                        <button
                          type="button"
                          onClick={() => exportQueue.pauseActive()}
                          className="graphite-btn h-5 px-2 text-[9px] flex items-center gap-1 cursor-pointer"
                        >
                          <Pause className="w-2.5 h-2.5" />
                          <span>Pause</span>
                        </button>
                      )}
                      {job.status === 'paused' && (
                        <button
                          type="button"
                          onClick={() => exportQueue.resumeActive()}
                          className="graphite-btn-primary h-5 px-2 text-[9px] flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-2.5 h-2.5" />
                          <span>Resume</span>
                        </button>
                      )}
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => exportQueue.cancelJob(job.id)}
                          className="graphite-btn h-5 px-2 text-[9px] text-red-300 flex items-center gap-1 cursor-pointer"
                        >
                          <XCircle className="w-2.5 h-2.5" />
                          <span>Cancel</span>
                        </button>
                      )}

                      {(job.status === 'failed' || job.status === 'cancelled') && (
                        <button
                          type="button"
                          onClick={() => exportQueue.retryJob(job.id, capabilities ?? undefined)}
                          className="graphite-btn h-5 px-2 text-[9px] flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                          <span>Retry</span>
                        </button>
                      )}

                      {job.status === 'completed' && job.downloadUrl && (
                        <a
                          href={job.downloadUrl}
                          download={job.name}
                          className="graphite-btn-primary h-5 px-2 text-[9px] flex items-center gap-1"
                        >
                          <Download className="w-2.5 h-2.5" />
                          <span>Download</span>
                        </a>
                      )}
                      {job.status === 'completed' && job.outputPath && isTauriDesktop() && (
                        <button
                          type="button"
                          onClick={() => revealInFileExplorer(job.outputPath!)}
                          className="graphite-btn h-5 px-2 text-[9px] flex items-center gap-1 cursor-pointer"
                        >
                          <FolderOpen className="w-2.5 h-2.5" />
                          <span>Reveal</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setExpandedLogJobId(showLogs ? null : job.id)}
                        title="Toggle export logs"
                        className="graphite-btn h-5 px-1.5 text-[9px] flex items-center gap-1 cursor-pointer"
                      >
                        <Terminal className="w-2.5 h-2.5" />
                        <span>Log</span>
                      </button>
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => exportQueue.removeJob(job.id)}
                          title="Remove job"
                          className="graphite-btn w-5 h-5 flex items-center justify-center text-[#737D88] hover:text-red-300 cursor-pointer"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {showLogs && (
                    <div className="rounded bg-[#090B0E] border border-[#303740] p-2 font-mono text-[9px] text-[#AAB1BA] space-y-0.5 max-h-28 overflow-y-auto">
                      {job.logs.map((line, i) => (
                        <div key={i} className="break-all">
                          {line}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            });
          })()}
        </div>

        {/* Queue Footer Status */}
        <div className="px-3 py-2 border-t border-[#303740] bg-[#20252B] flex items-center justify-between text-[10px] text-[#AAB1BA]">
          <span className="flex items-center gap-1.5">
            {activeJob ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-[#F0F2F5]" />
                <span>Rendering active job…</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3 h-3 text-[#D4D4D8]" />
                <span>Queue idle</span>
              </>
            )}
          </span>
          <span className="font-mono tabular-nums">
            {jobs.filter((j) => j.status === 'completed').length} completed
          </span>
        </div>
      </section>
        </>
      )}
      </div>

      {/* Right-Click Render Job Context Menu */}
      {jobMenu && (() => {
        const job = jobMenu.job;
        const isActive = job.status === 'rendering' || job.status === 'paused' || job.status === 'finalizing';
        const items: ContextMenuEntry[] = [
          ...(job.status === 'queued'
            ? [
                {
                  label: 'Move Priority Up',
                  icon: <ArrowUp className="w-3.5 h-3.5" />,
                  onClick: () => exportQueue.moveJob(job.id, 'up'),
                },
                {
                  label: 'Move Priority Down',
                  icon: <ArrowDown className="w-3.5 h-3.5" />,
                  onClick: () => exportQueue.moveJob(job.id, 'down'),
                },
              ]
            : []),
          {
            label: 'Duplicate Job to Queue',
            icon: <ListPlus className="w-3.5 h-3.5" />,
            onClick: () => exportQueue.enqueue(project, { ...job.settings, filename: `${job.settings.filename}_v2` }),
          },
          {
            label: 'Load Settings into Rack',
            onClick: () => setSettings({ ...job.settings }),
          },
          {
            label: expandedLogJobId === job.id ? 'Hide Render Log' : 'Show Render Log',
            icon: <Terminal className="w-3.5 h-3.5" />,
            onClick: () => setExpandedLogJobId(expandedLogJobId === job.id ? null : job.id),
          },
          ...(!isActive
            ? [
                { type: 'divider' as const },
                {
                  label: 'Remove from Queue',
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  danger: true,
                  onClick: () => exportQueue.removeJob(job.id),
                },
              ]
            : []),
        ];
        return (
          <WorkspaceContextMenu
            x={jobMenu.x}
            y={jobMenu.y}
            title={job.name}
            items={items}
            testId="deliver-job-context-menu"
            onClose={() => setJobMenu(null)}
          />
        );
      })()}
    </div>
  );
});
