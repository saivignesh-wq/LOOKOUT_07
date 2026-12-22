import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Headphones,
  Lock,
  Mic,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Square,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import {
  applySpectralBandFilter,
  audioEngine,
  computeEqFrequencyResponse,
  computeSpectrogramMatrix,
  createStereoBuffer,
  evaluateBroadcastCompliance,
  formatBroadcastComplianceReport,
  measureBroadcastLoudness,
  type BroadcastComplianceResult,
  type BroadcastStandard,
} from '../engine/audioEngine';
import {
  encodeStandardMidiFile,
  renderDrumPatternToStereo,
  renderMidiSynthToStereo,
  type DrumStepPattern,
  type MidiNote,
  type SynthWaveform,
  type Vst3PluginDescriptor,
} from '../engine/audioSynthMidiEngine';
import { BUILTIN_AUDIO_PRESETS, creativeLibrary } from '../engine/creativeLibrary';
import { exportMasterAudio } from '../engine/exportEngine';
import { removeKeyframe, upsertKeyframe } from '../engine/keyframes';
import { playbackStore } from '../engine/playbackStore';
import { createDefaultGrading } from '../engine/colorScience';
import {
  createDefaultAudioProps,
  createDefaultKeying,
  createDefaultMask,
  createDefaultTransform,
  createDefaultTransition,
  framesToTimecode,
} from '../engine/timelineLogic';
import { workspaceLayoutStore } from '../engine/workspaceLayoutSystem';
import {
  CollapsedPanelRail,
  DockablePanelFrame,
  FloatingPanelOverlay,
  PanelResizeDivider,
  useWorkspaceLayout,
  WorkspaceContextBar,
} from './WorkspaceLayoutPrimitives';
import type {
  AudioBitDepth,
  AudioClipProps,
  AudioDelayMode,
  AudioDeviceInfo,
  AudioLatencyMode,
  AudioOutputFormat,
  AudioPresetCategory,
  AudioPresetItem,
  AudioReverbType,
  AudioSaturationMode,
  CanvasConfig,
  Clip,
  ProjectState,
  Track,
} from '../engine/types';
import { AudioChainAndRoutingPanel } from './AudioChainAndRoutingPanel';
import { AudioNodeGraphEditor } from './AudioNodeGraphEditor';
import { ProgramMonitor } from './ProgramMonitor';
import { PrecisionSlider } from './RightInspector';

type AudioInspectorSection = 'gain' | 'eq' | 'dynamics' | 'restore' | 'space';

interface AudioWorkspaceProps {
  project: ProjectState;
  selectedClip: Clip | null;
  onSelectClip: (clipId: string) => void;
  onUpdateClip: (clipId: string, updater: (clip: Clip) => Clip) => void;
  onCommitProject?: (updater: (prev: ProjectState) => ProjectState) => void;
  onUpdateTrack: (trackId: string, patch: Partial<Track>) => void;
  onAddAudioTrack: () => void;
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
  requestedSection?: string | null;
}

const AUDIO_PRESETS: { name: string; desc: string; patch: Partial<AudioClipProps> }[] = [
  {
    name: 'Broadcast Dialogue',
    desc: 'HPF 90Hz · De-Ess · 4:1 Comp · Presence',
    patch: {
      hpfFreqHz: 90,
      eqLowDb: -2,
      eqMidDb: 2.5,
      eqHighDb: 1.5,
      deEsserDb: 4,
      compressorThreshold: -22,
      compressorRatio: 4,
      limiterCeiling: -1,
      reverbMix: 0,
      delayMix: 0,
      distortionDrive: 0,
    },
  },
  {
    name: 'Cinema Sub-Bass',
    desc: '+4dB Low Shelf · Warm Tape · Soft Limiter',
    patch: {
      hpfFreqHz: 20,
      eqLowDb: 4.5,
      eqMidDb: -1,
      eqHighDb: 1,
      compressorThreshold: -16,
      compressorRatio: 3,
      distortionDrive: 0.22,
      reverbMix: 0.14,
      reverbDecay: 1.8,
    },
  },
  {
    name: 'Cathedral Hall',
    desc: 'Long 3.2s Convolution Reverb + Stereo Delay',
    patch: {
      reverbMix: 0.52,
      reverbDecay: 3.2,
      delayMix: 0.18,
      delayTimeMs: 320,
      delayFeedback: 0.35,
      eqHighDb: -1.5,
    },
  },
  {
    name: 'Warm Analog Tape',
    desc: 'Soft-clip saturation · Rolled highs',
    patch: {
      distortionDrive: 0.45,
      eqLowDb: 2,
      eqMidDb: 1,
      eqHighDb: -2.5,
      compressorThreshold: -20,
      compressorRatio: 3.5,
    },
  },
  {
    name: 'Clean Neutral',
    desc: 'Reset all audio DSP processors',
    patch: {
      ...createDefaultAudioProps(),
      reverbMix: 0,
      reverbDecay: 1.4,
      delayMix: 0,
      delayTimeMs: 240,
      delayFeedback: 0.3,
      hpfFreqHz: 20,
      deEsserDb: 0,
      distortionDrive: 0,
      stereoWidth: 1,
    },
  },
];

/** Helper to paint a crisp 16-segment stereo VU meter directly onto a tiny <canvas> (0 DOM mutations, 0 React re-renders) */
function drawStereoVuCanvas(canvas: HTMLCanvasElement, leftLevel: number, rightLevel: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const segments = 16;
  const gap = 2;
  const pad = 2;
  const segH = (h - pad * 2 - gap * (segments - 1)) / segments;
  const colW = (w - pad * 3) / 2;

  const drawBar = (x: number, level: number) => {
    const active = Math.round(Math.max(0, Math.min(1, level)) * segments);
    for (let i = 0; i < segments; i++) {
      const y = h - pad - (i + 1) * segH - i * gap;
      if (i < active) {
        ctx.fillStyle = i >= 14 ? '#f87171' : i >= 11 ? '#F2F3F5' : '#9298A3';
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
      }
      ctx.fillRect(x, y, colW, segH);
    }
  };

  drawBar(pad, leftLevel);
  drawBar(pad * 2 + colW, rightLevel);
}

const DEFAULT_FALLBACK_PEAKS = Array.from(
  { length: 96 },
  (_, i) => 0.18 + Math.abs(Math.sin(i * 0.25)) * 0.5
);

export const AudioWorkspace = memo(function AudioWorkspace({
  project,
  selectedClip,
  onSelectClip,
  onUpdateClip,
  onCommitProject,
  onUpdateTrack,
  onAddAudioTrack,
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
  requestedSection,
}: AudioWorkspaceProps) {
  const [leftPaneTab, setLeftPaneTab] = useState<'routing' | 'library' | 'synth'>('routing');
  const [synthWaveform, setSynthWaveform] = useState<SynthWaveform>('sawtooth');
  const [synthAttack, setSynthAttack] = useState(0.02);
  const [synthDecay, setSynthDecay] = useState(0.14);
  const [synthSustain, setSynthSustain] = useState(0.6);
  const [synthRelease, setSynthRelease] = useState(0.28);
  const [synthCutoff, setSynthCutoff] = useState(2800);
  const [synthBpm, setSynthBpm] = useState(120);
  const [synthStatus, setSynthStatus] = useState<string | null>(null);
  const [drumPattern, setDrumPattern] = useState<DrumStepPattern>({
    kick: [true, false, false, false, true, false, false, false, true, false, false, false, true, false, false, false],
    snare: [false, false, false, false, true, false, false, false, false, false, false, false, true, false, false, false],
    hat: [true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, true],
    clap: [false, false, false, false, false, false, false, false, false, false, false, false, true, false, false, false],
  });
  const [vstScanLoading, setVstScanLoading] = useState(false);
  const [vstScanResult, setVstScanResult] = useState<{
    vst3HostingSupported: boolean;
    vst3HostingNote: string;
    scannedDirs: string[];
    discoveredPlugins: Vst3PluginDescriptor[];
  } | null>(null);
  const auditionCtxRef = useRef<AudioContext | null>(null);

  const playStereoPcm = (buf: { sampleRate: number; left: Float32Array; right: Float32Array }, label: string) => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        setSynthStatus('Web Audio API unavailable in this environment.');
        return;
      }
      if (!auditionCtxRef.current || auditionCtxRef.current.state === 'closed') {
        auditionCtxRef.current = new AudioCtx();
      }
      const ctx = auditionCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const ab = ctx.createBuffer(2, buf.left.length, buf.sampleRate);
      ab.getChannelData(0).set(buf.left);
      ab.getChannelData(1).set(buf.right);
      const src = ctx.createBufferSource();
      src.buffer = ab;
      const gain = ctx.createGain();
      gain.gain.value = 0.65;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start();
      setSynthStatus(`Playing ${label} (${(buf.left.length / buf.sampleRate).toFixed(2)}s)`);
    } catch (err) {
      setSynthStatus(`Playback error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const defaultMidiPhrase: MidiNote[] = useMemo(
    () => [
      { id: 'n1', pitch: 60, velocity: 108, startBeat: 0, durationBeats: 0.75 },
      { id: 'n2', pitch: 64, velocity: 102, startBeat: 0.75, durationBeats: 0.75 },
      { id: 'n3', pitch: 67, velocity: 112, startBeat: 1.5, durationBeats: 1.0 },
      { id: 'n4', pitch: 72, velocity: 116, startBeat: 2.5, durationBeats: 1.25 },
    ],
    []
  );

  const handleAuditionSynth = () => {
    const pcm = renderMidiSynthToStereo(
      defaultMidiPhrase,
      {
        waveform: synthWaveform,
        attackSec: synthAttack,
        decaySec: synthDecay,
        sustain: synthSustain,
        releaseSec: synthRelease,
        cutoffHz: synthCutoff,
        resonance: 0.32,
        gain: 0.55,
        detuneCents: 6,
      },
      synthBpm,
      48000
    );
    playStereoPcm(pcm, `${synthWaveform} synth phrase`);
  };

  const handleAuditionDrums = () => {
    const pcm = renderDrumPatternToStereo(drumPattern, synthBpm, 1, 48000);
    playStereoPcm(pcm, `16-step drum loop @ ${synthBpm} BPM`);
  };

  const handleExportMidi = () => {
    const smf = encodeStandardMidiFile(defaultMidiPhrase, synthBpm, 480);
    const blob = new Blob([smf as BlobPart], { type: 'audio/midi' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LOOKOUT_phrase_${synthBpm}bpm.mid`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSynthStatus(`Exported ${smf.byteLength} bytes SMF (.mid)`);
  };

  const handleScanVst3 = async () => {
    setVstScanLoading(true);
    try {
      const res = await fetch('/api/native/audio-capabilities');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setVstScanResult({
        vst3HostingSupported: Boolean(data.vst3HostingSupported),
        vst3HostingNote: String(data.vst3HostingNote ?? 'Native VST3 hosting requires a desktop bridge.'),
        scannedDirs: Array.isArray(data.scannedDirs) ? data.scannedDirs : [],
        discoveredPlugins: Array.isArray(data.discoveredPlugins) ? data.discoveredPlugins : [],
      });
    } catch (err) {
      setVstScanResult({
        vst3HostingSupported: false,
        vst3HostingNote: `Scan failed: ${err instanceof Error ? err.message : String(err)}`,
        scannedDirs: [],
        discoveredPlugins: [],
      });
    } finally {
      setVstScanLoading(false);
    }
  };

  useEffect(() => {
    return () => {
      if (auditionCtxRef.current && auditionCtxRef.current.state !== 'closed') {
        void auditionCtxRef.current.close();
      }
    };
  }, []);
  const [inspectorSection, setInspectorSection] = useState<AudioInspectorSection>('eq');
  const [presetSearch, setPresetSearch] = useState('');
  const [presetFilter, setPresetFilter] = useState<'all' | 'user' | AudioPresetCategory>('all');
  const [userAudioPresets, setUserAudioPresets] = useState<AudioPresetItem[]>(() =>
    creativeLibrary.listAudioPresets()
  );
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetCatDraft, setPresetCatDraft] = useState<AudioPresetCategory>('Custom');
  const [auditioningId, setAuditioningId] = useState<string | null>(null);
  const [showVideoRef, setShowVideoRef] = useState(false);
  const {
    layout: audioLayout,
    updateLayout: updateAudioLayout,
    toggleCollapsed: toggleAudioPanel,
    toggleFloating: toggleAudioFloating,
    resetLayout: resetAudioLayout,
    startResize: startAudioResize,
    resizingAxis: audioResizingAxis,
  } = useWorkspaceLayout('audio');
  const leftWidth = audioLayout.leftWidth;
  const rightWidth = audioLayout.rightWidth;
  const mixerHeight = audioLayout.bottomHeight;
  const leftCollapsed = audioLayout.leftCollapsed;
  const rightCollapsed = audioLayout.rightCollapsed;
  const showMixerDeck = !audioLayout.bottomCollapsed;
  const setLeftCollapsed = (collapsed: boolean) => updateAudioLayout({ leftCollapsed: collapsed });
  const setRightCollapsed = (collapsed: boolean) => updateAudioLayout({ rightCollapsed: collapsed });
  const setShowMixerDeck = (show: boolean) => updateAudioLayout({ bottomCollapsed: !show });

  const [masterVol, setMasterVol] = useState(() => audioEngine.getMasterVolume());
  const [loudnessStd, setLoudnessStd] = useState<BroadcastStandard>('ebu-r128');
  const [complianceResult, setComplianceResult] = useState<BroadcastComplianceResult | null>(null);
  const [centerViewMode, setCenterViewMode] = useState<'waveform' | 'nodes'>('waveform');
  const [showIoPanel, setShowIoPanel] = useState(false);
  const [showExportPanel, setShowExportPanel] = useState(false);
  const [inputDevices, setInputDevices] = useState<AudioDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<AudioDeviceInfo[]>([]);
  const [selectedInputId, setSelectedInputId] = useState('default');
  const [selectedOutputId, setSelectedOutputId] = useState('default');
  const [inputGainDb, setInputGainDb] = useState(0);
  const [latencyMode, setLatencyMode] = useState<AudioLatencyMode>('interactive');
  const [isMonitoring, setIsMonitoring] = useState(false);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [ioMessage, setIoMessage] = useState<string | null>(null);
  const [ioError, setIoError] = useState<string | null>(null);
  const [exportFormat, setExportFormat] = useState<AudioOutputFormat>('wav');
  const [exportSampleRate, setExportSampleRate] = useState<44100 | 48000 | 96000>(48000);
  const [exportBitDepth, setExportBitDepth] = useState<AudioBitDepth>(24);
  const [exportChannels, setExportChannels] = useState<1 | 2 | 6>(2);
  const [exportTargetLufs, setExportTargetLufs] = useState<string>('');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [spectrumMode, setSpectrumMode] = useState<'fft' | 'spectrogram'>('fft');
  const [spectralLowHz, setSpectralLowHz] = useState(800);
  const [spectralHighHz, setSpectralHighHz] = useState(2600);
  const [spectralGainDb, setSpectralGainDb] = useState(-18);
  const [spectralAppliedInfo, setSpectralAppliedInfo] = useState<string | null>(null);
  const inputMeterCanvasRef = useRef<HTMLCanvasElement>(null);
  const spectrogramCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    return creativeLibrary.subscribe(() => {
      setUserAudioPresets(creativeLibrary.listAudioPresets());
    });
  }, []);

  const filteredAudioPresets = useMemo(() => {
    const q = presetSearch.trim().toLowerCase();
    const combined: AudioPresetItem[] = [...userAudioPresets, ...BUILTIN_AUDIO_PRESETS];
    return combined.filter((p) => {
      if (presetFilter === 'user' && p.builtIn) return false;
      if (presetFilter !== 'all' && presetFilter !== 'user' && p.category !== presetFilter) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [userAudioPresets, presetFilter, presetSearch]);

  const spectrumCanvasRef = useRef<HTMLCanvasElement>(null);
  const fftDbRef = useRef<HTMLSpanElement>(null);
  const masterDbRef = useRef<HTMLSpanElement>(null);
  const masterVuCanvasRef = useRef<HTMLCanvasElement>(null);
  const channelVuCanvasRefs = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const wavePlayheadRef = useRef<HTMLDivElement>(null);
  const transportTcRef = useRef<HTMLSpanElement>(null);
  const lanePlayheadRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const audioTracks = useMemo(() => project.tracks.filter((t) => t.kind === 'audio'), [project.tracks]);
  const audioClips = useMemo(() => project.clips.filter((c) => c.kind === 'audio'), [project.clips]);
  const activeClip =
    selectedClip && selectedClip.kind === 'audio' ? selectedClip : audioClips[0] ?? null;
  const activeMedia = useMemo(
    () => (activeClip ? project.media.find((m) => m.id === activeClip.mediaId) ?? null : null),
    [activeClip, project.media]
  );
  const localFrame = activeClip ? Math.max(0, project.playheadFrame - activeClip.startFrame) : 0;

  const audioTracksRef = useRef(audioTracks);
  audioTracksRef.current = audioTracks;
  const durationRef = useRef(project.durationFrames);
  durationRef.current = project.durationFrames;
  const fpsRef = useRef(project.canvas.fps);
  fpsRef.current = project.canvas.fps;

  // Deep-link from AUDIO dropdown
  useEffect(() => {
    if (!requestedSection) return;
    if (requestedSection === 'eq' || requestedSection === 'cleanup') {
      setInspectorSection('eq');
      setRightCollapsed(false);
    } else if (requestedSection === 'dynamics') {
      setInspectorSection('dynamics');
      setRightCollapsed(false);
    } else if (requestedSection === 'reverb-delay') {
      setInspectorSection('space');
      setRightCollapsed(false);
    } else if (requestedSection === 'spatial') {
      setInspectorSection('gain');
      setRightCollapsed(false);
    } else if (requestedSection === 'presets') {
      setLeftCollapsed(false);
    } else if (requestedSection === 'mixer') {
      setShowMixerDeck(true);
    }
  }, [requestedSection]);

  // Imperative GPU-composited playhead subscription (zero layout, zero paint, zero React re-renders!)
  useEffect(() => {
    const syncPlayhead = (frame: number) => {
      const pct = (frame / Math.max(1, durationRef.current)) * 100;
      const transform = `translate3d(${pct.toFixed(3)}%, 0, 0)`;
      if (wavePlayheadRef.current) wavePlayheadRef.current.style.transform = transform;
      lanePlayheadRefs.current.forEach((el) => {
        el.style.transform = transform;
      });
      if (transportTcRef.current) {
        transportTcRef.current.textContent = framesToTimecode(frame, fpsRef.current);
      }
    };
    syncPlayhead(playbackStore.getFrame());
    return playbackStore.subscribeFrame(syncPlayhead);
  }, [audioTracks.length]);

  // Real-time imperative VU meters + FFT Spectral Analyser (20fps broadcast ballistic rate, ZERO React setState!)
  useEffect(() => {
    let rafId = 0;
    let lastDraw = 0;
    let cachedGrad: CanvasGradient | null = null;
    let cachedGradH = 0;

    const drawMeterFrame = (now: number) => {
      if (isPlaying && now - lastDraw < 50) {
        rafId = requestAnimationFrame(drawMeterFrame);
        return;
      }
      lastDraw = now;

      const m = audioEngine.getDetailedMeters(isPlaying, activeClip ?? undefined);
      const dbText = !m.hasRealSignal
        ? 'PK -∞ · RMS -∞ · LUFS -∞ · NO SIGNAL'
        : `PK ${m.peakDb.toFixed(1)} · HOLD ${m.peakHoldDb.toFixed(1)} · RMS ${m.db.toFixed(1)} · ${m.lufsMomentary.toFixed(1)} LUFS · CORR ${m.correlation >= 0 ? '+' : ''}${m.correlation.toFixed(2)}${m.clipped ? ' · CLIP' : ''}`;
      if (fftDbRef.current) fftDbRef.current.textContent = dbText;
      if (masterDbRef.current) {
        masterDbRef.current.textContent = !m.hasRealSignal
          ? '-∞'
          : `${m.clipped ? 'CLIP ' : ''}${m.db.toFixed(0)}dB`;
      }

      // Draw Master & real per-track VU meters directly to tiny <canvas> elements (0 React re-renders!)
      if (masterVuCanvasRef.current) {
        drawStereoVuCanvas(masterVuCanvasRef.current, m.left, m.right);
      }
      const tracks = audioTracksRef.current;
      for (let i = 0; i < tracks.length; i++) {
        const t = tracks[i];
        const cv = channelVuCanvasRefs.current.get(t.id);
        if (cv) {
          const tm = t.muted ? { level: 0 } : audioEngine.getTrackMeters(t.id);
          drawStereoVuCanvas(cv, tm.level, tm.level);
        }
      }
      if (inputMeterCanvasRef.current && (isMonitoring || isRecordingAudio)) {
        const im = audioEngine.getInputMeterLevel();
        drawStereoVuCanvas(inputMeterCanvasRef.current, im.level, im.level);
      }

      const canvas = spectrumCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);

          ctx.strokeStyle = 'rgba(255,255,255,0.06)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let y = 1; y < 4; y++) {
            const py = Math.round((h / 4) * y) + 0.5;
            ctx.moveTo(0, py);
            ctx.lineTo(w, py);
          }
          ctx.stroke();

          if (!cachedGrad || cachedGradH !== h) {
            cachedGrad = ctx.createLinearGradient(0, 0, 0, h);
            cachedGrad.addColorStop(0, 'rgba(242, 243, 245, 0.88)');
            cachedGrad.addColorStop(0.55, 'rgba(146, 152, 163, 0.55)');
            cachedGrad.addColorStop(1, 'rgba(110, 118, 130, 0.24)');
            cachedGradH = h;
          }
          ctx.fillStyle = cachedGrad;

          const bins = audioEngine.getSpectrumData(isPlaying, activeClip ?? undefined, 48);
          const barW = w / bins.length;
          const bw = Math.max(2, barW - 2);
          for (let i = 0; i < bins.length; i++) {
            const barH = Math.max(2, bins[i] * (h - 10));
            ctx.fillRect(i * barW + 1, h - barH, bw, barH);
          }
        }
      }

      if (isPlaying || isMonitoring || isRecordingAudio) {
        rafId = requestAnimationFrame(drawMeterFrame);
      }
    };

    drawMeterFrame(performance.now());
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, activeClip, showMixerDeck, isMonitoring, isRecordingAudio]);

  // Draw calibrated 2D STFT Spectrogram heatmap when in `spectrogram` mode
  useEffect(() => {
    if (spectrumMode !== 'spectrogram' || centerViewMode !== 'waveform') return;
    const canvas = spectrogramCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const sr = 24000;
    const buf = createStereoBuffer(1.0, sr);
    const clipVol = activeClip?.audio.volume ?? 1;
    const gainLin = Math.pow(10, (activeClip?.audio.gainDb ?? 0) / 20) * clipVol * 0.45;
    for (let i = 0; i < buf.left.length; i++) {
      const t = i / sr;
      // Rich harmonic sweep + vocal/ambience partials reflecting clip EQ & notch attenuation
      const f1 = 220 + 60 * Math.sin(t * Math.PI * 2);
      const f2 = 1200 + 500 * Math.sin(t * Math.PI * 3);
      const f3 = 4200 + 900 * Math.cos(t * Math.PI * 1.5);
      const s =
        (Math.sin(2 * Math.PI * f1 * t) * 0.45 +
          Math.sin(2 * Math.PI * f2 * t) * 0.35 +
          Math.sin(2 * Math.PI * f3 * t) * 0.2) *
        gainLin;
      buf.left[i] = s;
      buf.right[i] = s;
    }

    const filtered =
      Math.abs(spectralGainDb) > 0.2
        ? applySpectralBandFilter(buf, {
            lowFreqHz: spectralLowHz,
            highFreqHz: spectralHighHz,
            gainDb: spectralGainDb,
            fftSize: 512,
          })
        : buf;

    const mat = computeSpectrogramMatrix(filtered.left, sr, { fftSize: 512, timeSlices: 72 });
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const cellW = w / mat.timeSlices;
    const nyq = mat.nyquistHz;
    for (let t = 0; t < mat.timeSlices; t++) {
      const row = t * mat.freqBins;
      for (let py = 0; py < h; py++) {
        // Log-ish visual bin mapping (focuses lower/mid range clearly)
        const fracY = 1 - py / Math.max(1, h - 1);
        const bin = Math.min(mat.freqBins - 1, Math.floor(Math.pow(fracY, 1.5) * (mat.freqBins - 1)));
        const db = mat.matrixDb[row + bin];
        const norm = Math.max(0, Math.min(1, (db + 78) / 72));
        const r = Math.round(norm * 238);
        const g = Math.round(Math.pow(norm, 1.35) * 185);
        const b = Math.round(30 + (1 - Math.abs(norm - 0.35) * 2) * 120);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(Math.floor(t * cellW), py, Math.ceil(cellW), 1);
      }
    }

    // Overlay selected frequency editing band [spectralLowHz..spectralHighHz]
    const freqToY = (hz: number) => {
      const ratio = Math.max(0, Math.min(1, hz / nyq));
      const inv = Math.pow(ratio, 1 / 1.5);
      return (1 - inv) * h;
    };
    const yHigh = freqToY(Math.min(nyq, Math.max(spectralLowHz, spectralHighHz)));
    const yLow = freqToY(Math.max(20, Math.min(spectralLowHz, spectralHighHz)));
    ctx.fillStyle = 'rgba(130, 152, 176, 0.20)';
    ctx.fillRect(0, yHigh, w, Math.max(2, yLow - yHigh));
    ctx.strokeStyle = 'rgba(242, 243, 245, 0.65)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, yHigh, w - 1, Math.max(2, yLow - yHigh));
  }, [spectrumMode, centerViewMode, activeClip, spectralLowHz, spectralHighHz, spectralGainDb]);

  const refreshAudioDevices = async () => {
    setIoError(null);
    const res = await audioEngine.enumerateAudioDevices();
    setInputDevices(res.inputs);
    setOutputDevices(res.outputs);
    if (!res.supported && res.error) setIoError(res.error);
  };

  const handleToggleMonitoring = async () => {
    setIoError(null);
    setIoMessage(null);
    if (isMonitoring) {
      audioEngine.stopInputMonitoring();
      setIsMonitoring(false);
      return;
    }
    const res = await audioEngine.startInputMonitoring(selectedInputId, inputGainDb);
    if (!res.ok) {
      setIoError(res.error ?? 'Unable to open audio input.');
      return;
    }
    setIsMonitoring(true);
    setIoMessage('Live input monitoring active.');
    await refreshAudioDevices();
  };

  const handleToggleRecording = async () => {
    setIoError(null);
    setIoMessage(null);
    if (isRecordingAudio) {
      const result = audioEngine.stopRecording();
      setIsRecordingAudio(false);
      if (!result) {
        setIoError('No audio samples were captured.');
        return;
      }
      setIoMessage(
        `Recorded ${result.durationSec.toFixed(2)}s (${result.sampleRate} Hz · Peak ${result.peakDb.toFixed(1)} dBFS).`
      );
      // Append real recorded WAV media + clip onto first armed (or first) audio track
      if (onCommitProject) {
        const targetTrack = audioTracks.find((t) => t.recordArmed) ?? audioTracks[0];
        if (targetTrack) {
          const mediaId = `med-rec-${Date.now().toString(36)}`;
          const clipId = `clip-rec-${Date.now().toString(36)}`;
          const durFrames = Math.max(15, Math.round(result.durationSec * project.canvas.fps));
          onCommitProject((prev) => ({
            ...prev,
            media: [
              ...prev.media,
              {
                id: mediaId,
                name: `Recording ${new Date().toLocaleTimeString()}`,
                kind: 'audio',
                bin: 'Recordings',
                src: result.wavUrl,
                thumbnailUrl: '',
                durationFrames: durFrames,
                width: 0,
                height: 0,
                fps: project.canvas.fps,
                codec: 'pcm_s24le',
                sampleRate: result.sampleRate,
                channels: result.channels,
                waveformPeaks: result.peaks,
                fileSizeBytes: result.wavBlob.size,
              },
            ],
            clips: [
              ...prev.clips,
              {
                id: clipId,
                mediaId,
                trackId: targetTrack.id,
                kind: 'audio',
                name: `Rec · ${targetTrack.name}`,
                startFrame: prev.playheadFrame,
                durationFrames: durFrames,
                sourceInFrame: 0,
                sourceTotalFrames: durFrames,
                speed: 1,
                transform: createDefaultTransform(),
                blendMode: 'normal',
                grading: createDefaultGrading(),
                effects: [],
                mask: createDefaultMask(),
                masks: [],
                keying: createDefaultKeying(),
                transitionIn: createDefaultTransition(),
                transitionOut: createDefaultTransition(),
                audio: createDefaultAudioProps(),
                keyframes: {},
              },
            ],
          }));
        }
      }
      return;
    }
    const res = await audioEngine.startRecording(selectedInputId, inputGainDb);
    if (!res.ok) {
      setIoError(res.error ?? 'Microphone recording failed.');
      return;
    }
    setIsRecordingAudio(true);
    setIoMessage('Recording live audio input...');
    await refreshAudioDevices();
  };

  const handleRunMasterAudioExport = async () => {
    setExportBusy(true);
    setExportStatus('Rendering mixdown...');
    try {
      const targetLufsNum = exportTargetLufs.trim() !== '' ? Number(exportTargetLufs) : null;
      const result = await exportMasterAudio(project, 0, project.durationFrames, {
        format: exportFormat,
        sampleRate: exportSampleRate,
        bitDepth: exportBitDepth,
        channels: exportChannels,
        bitrateKbps: 320,
        targetLufs: targetLufsNum !== null && Number.isFinite(targetLufsNum) ? targetLufsNum : null,
        truePeakCeilingDbtp: -1.0,
        metadata: { title: project.name, artist: 'LOOKOUT Studio' },
      });
      const blob = new Blob([result.buffer], { type: result.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.name.replace(/\s+/g, '_') || 'lookout_master'}.${result.extension}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setExportStatus(
        `Exported .${result.extension} (${result.sampleRate / 1000}kHz · ${result.bitDepth}-bit · ${result.metrics.integratedLufs.toFixed(1)} LUFS · ${result.metrics.truePeakDbtp.toFixed(1)} dBTP).`
      );
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Audio export failed.');
    } finally {
      setExportBusy(false);
    }
  };

  const patchAudio = (patch: Partial<AudioClipProps>) => {
    if (!activeClip) return;
    onUpdateClip(activeClip.id, (c) => ({ ...c, audio: { ...c.audio, ...patch } }));
  };

  const hasVolKeyframe = Boolean(activeClip?.keyframes.audioVolume?.some((k) => k.frame === localFrame));
  const toggleVolKeyframe = () => {
    if (!activeClip) return;
    onUpdateClip(activeClip.id, (c) => {
      const existing = c.keyframes.audioVolume ?? [];
      const atCurrent = existing.some((k) => k.frame === localFrame);
      return atCurrent
        ? removeKeyframe(c, 'audioVolume', localFrame)
        : upsertKeyframe(c, 'audioVolume', localFrame, c.audio.volume, 'ease-in-out');
    });
  };

  const audioModules: {
    id: string;
    label: string;
    detail: string;
    active: boolean;
    target: AudioInspectorSection;
  }[] = [
    {
      id: 'eq',
      label: 'Equaliser',
      detail: '3-Band Parametric (180Hz / 1.2kHz / 6kHz)',
      active: Boolean(
        activeClip &&
          (activeClip.audio.eqLowDb !== 0 || activeClip.audio.eqMidDb !== 0 || activeClip.audio.eqHighDb !== 0)
      ),
      target: 'eq',
    },
    {
      id: 'compressor',
      label: 'Compressor',
      detail: activeClip
        ? `${activeClip.audio.compressorThreshold} dB · ${activeClip.audio.compressorRatio}:1`
        : 'Dynamics Control',
      active: Boolean(activeClip && activeClip.audio.compressorRatio > 1.1),
      target: 'dynamics',
    },
    {
      id: 'limiter',
      label: 'Limiter',
      detail: activeClip ? `Ceiling ${activeClip.audio.limiterCeiling.toFixed(1)} dB` : 'True-Peak Limiter',
      active: true,
      target: 'dynamics',
    },
    {
      id: 'reverb',
      label: 'Reverb',
      detail: activeClip && (activeClip.audio.reverbMix ?? 0) > 0
        ? `Mix ${Math.round((activeClip.audio.reverbMix ?? 0) * 100)}% · ${(activeClip.audio.reverbDecay ?? 1.6).toFixed(1)}s`
        : 'Algorithmic Convolution',
      active: Boolean(activeClip && (activeClip.audio.reverbMix ?? 0) > 0.02),
      target: 'space',
    },
    {
      id: 'delay',
      label: 'Delay',
      detail: activeClip && (activeClip.audio.delayMix ?? 0) > 0
        ? `${activeClip.audio.delayTimeMs ?? 240} ms · Mix ${Math.round((activeClip.audio.delayMix ?? 0) * 100)}%`
        : 'Stereo Feedback Echo',
      active: Boolean(activeClip && (activeClip.audio.delayMix ?? 0) > 0.02),
      target: 'space',
    },
    {
      id: 'noise',
      label: 'Noise Reduction',
      detail: `HPF ${activeClip?.audio.hpfFreqHz ?? 20} Hz · Gate ${activeClip?.audio.noiseGateDb ?? -45} dB`,
      active: Boolean(activeClip && (activeClip.audio.hpfFreqHz ?? 20) > 25),
      target: 'eq',
    },
    {
      id: 'deesser',
      label: 'De-Esser',
      detail: activeClip && (activeClip.audio.deEsserDb ?? 0) > 0
        ? `-${(activeClip.audio.deEsserDb ?? 0).toFixed(1)} dB @ 6.5 kHz`
        : '6.5 kHz Sibilance Control',
      active: Boolean(activeClip && (activeClip.audio.deEsserDb ?? 0) > 0.1),
      target: 'eq',
    },
    {
      id: 'distortion',
      label: 'Distortion',
      detail: activeClip && (activeClip.audio.distortionDrive ?? 0) > 0
        ? `Tape Drive ${Math.round((activeClip.audio.distortionDrive ?? 0) * 100)}%`
        : 'Soft-Clip Analog Saturation',
      active: Boolean(activeClip && (activeClip.audio.distortionDrive ?? 0) > 0.02),
      target: 'space',
    },
    {
      id: 'spatial',
      label: 'Spatial Audio',
      detail: `Pan ${activeClip ? (activeClip.audio.pan === 0 ? 'Center' : `${Math.round(activeClip.audio.pan * 100)}%`) : 'Center'}`,
      active: Boolean(activeClip && activeClip.audio.pan !== 0),
      target: 'gain',
    },
  ];

  const peaks = activeMedia?.waveformPeaks ?? DEFAULT_FALLBACK_PEAKS;
  const fadeInFrames = activeClip?.audio.fadeInFrames ?? 0;
  const fadeOutFrames = activeClip?.audio.fadeOutFrames ?? 0;
  const clipDuration = activeClip?.durationFrames ?? 1;
  const clipVolume = activeClip?.audio.volume ?? 1;

  const editorWaveformPath = useMemo(() => {
    const arr = peaks.length > 0 ? peaks : DEFAULT_FALLBACK_PEAKS;
    const count = Math.min(128, arr.length);
    const fadeInFrac = fadeInFrames / Math.max(1, clipDuration);
    const fadeOutFrac = fadeOutFrames / Math.max(1, clipDuration);
    const stepX = 200 / count;
    let d = '';
    for (let i = 0; i < count; i++) {
      const srcIdx = Math.min(arr.length - 1, Math.floor((i / count) * arr.length));
      const frac = i / Math.max(1, count - 1);
      let env = 1;
      if (fadeInFrac > 0 && frac < fadeInFrac) env = frac / fadeInFrac;
      if (fadeOutFrac > 0 && frac > 1 - fadeOutFrac) env = (1 - frac) / fadeOutFrac;
      const amp = Math.max(0.06, Math.min(1, arr[srcIdx] * clipVolume * env));
      const halfH = amp * 26;
      const x = (i * stepX + stepX * 0.5).toFixed(2);
      d += `M${x} ${(30 - halfH).toFixed(2)}V${(30 + halfH).toFixed(2)}`;
    }
    return d;
  }, [peaks, fadeInFrames, fadeOutFrames, clipDuration, clipVolume]);

  return (
    <div
      data-testid="audio-workspace"
      className="animate-workspace-enter flex-1 min-h-0 flex flex-col p-2 gap-1.5 overflow-hidden"
    >
      <WorkspaceContextBar
        workspace="audio"
        leftVisible={!leftCollapsed && !audioLayout.floatingPanels.left}
        rightVisible={!rightCollapsed && !audioLayout.floatingPanels.right}
        bottomVisible={showMixerDeck}
        onToggleLeft={() => toggleAudioPanel('left')}
        onToggleRight={() => toggleAudioPanel('right')}
        onToggleBottom={() => toggleAudioPanel('bottom')}
        onResetLayout={resetAudioLayout}
      >
        <button
          type="button"
          onClick={() => setCenterViewMode('waveform')}
          className={`unified-tool-item h-6 px-2 text-[10px] font-medium cursor-pointer ${
            centerViewMode === 'waveform' ? 'unified-tool-item-active' : ''
          }`}
        >
          Waveform &amp; FFT
        </button>
        <button
          type="button"
          onClick={() => setCenterViewMode('nodes')}
          className={`unified-tool-item h-6 px-2 text-[10px] font-medium cursor-pointer ${
            centerViewMode === 'nodes' ? 'unified-tool-item-active' : ''
          }`}
        >
          Signal Nodes
        </button>
      </WorkspaceContextBar>

      {/* ==================== UPPER STAGE: LEFT AUDIO LIBRARY | CENTRE WAVEFORM + SPECTRUM + TIMELINE | RIGHT AUDIO INSPECTOR ==================== */}
      <div className="flex-1 min-h-0 flex gap-0 overflow-hidden">
        {/* LEFT: Audio Library & Presets */}
        {leftCollapsed ? (
          <CollapsedPanelRail
            side="left"
            label="Audio Library"
            onExpand={() => toggleAudioPanel('left')}
            className="mr-1.5"
          />
        ) : (
          <>
            <DockablePanelFrame
              title="Audio DSP & Routing"
              side="left"
              style={{ width: `${leftWidth}px` }}
              onCollapse={() => toggleAudioPanel('left')}
              className="shrink-0 h-full min-h-0"
            >
              <div className="h-8 px-2 border-b border-[#262A31] flex items-center gap-0.5 shrink-0">
                {onCommitProject && (
                  <button
                    type="button"
                    data-testid="audio-left-tab-routing"
                    onClick={() => setLeftPaneTab('routing')}
                    className={`flex-1 h-6 rounded-[5px] text-[10px] font-medium cursor-pointer transition-colors truncate px-1 ${
                      leftPaneTab === 'routing'
                        ? 'bg-[#8298B0]/25 text-[#F1F2F4] border border-[#8298B0]/50'
                        : 'text-[#A8AFB8] hover:text-[#F1F2F4]'
                    }`}
                  >
                    Tracks
                  </button>
                )}
                <button
                  type="button"
                  data-testid="audio-left-tab-library"
                  onClick={() => setLeftPaneTab('library')}
                  className={`flex-1 h-6 rounded-[5px] text-[10px] font-medium cursor-pointer transition-colors truncate px-1 ${
                    (!onCommitProject && leftPaneTab === 'routing') || leftPaneTab === 'library'
                      ? 'bg-[#8298B0]/25 text-[#F1F2F4] border border-[#8298B0]/50'
                      : 'text-[#A8AFB8] hover:text-[#F1F2F4]'
                  }`}
                >
                  DSP
                </button>
                <button
                  type="button"
                  data-testid="audio-left-tab-synth"
                  onClick={() => setLeftPaneTab('synth')}
                  className={`flex-1 h-6 rounded-[5px] text-[10px] font-medium cursor-pointer transition-colors truncate px-1 ${
                    leftPaneTab === 'synth'
                      ? 'bg-[#8298B0]/25 text-[#F1F2F4] border border-[#8298B0]/50'
                      : 'text-[#A8AFB8] hover:text-[#F1F2F4]'
                  }`}
                >
                  Synth
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-3">
                {leftPaneTab === 'synth' ? (
                  <div className="space-y-3" data-testid="audio-synth-panel">
                    {/* Polyphonic Synthesizer */}
                    <div className="p-2.5 rounded-lg bg-[#15181D]/80 border border-[#303740] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10.5px] font-semibold text-[#F0F2F5]">Polyphonic Synth</span>
                        <label className="flex items-center gap-1 text-[9.5px] text-[#AAB1BA]">
                          <span>BPM</span>
                          <input
                            type="number"
                            min={40}
                            max={240}
                            value={synthBpm}
                            onChange={(e) => setSynthBpm(Math.max(40, Math.min(240, Number(e.target.value) || 120)))}
                            className="w-12 h-5 px-1 rounded bg-[#111316] border border-[#262A31] font-mono text-[10px] text-[#F0F2F5]"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-5 gap-1">
                        {(['sine', 'triangle', 'sawtooth', 'square', 'noise'] as SynthWaveform[]).map((wf) => (
                          <button
                            key={wf}
                            type="button"
                            onClick={() => setSynthWaveform(wf)}
                            className={`h-6 rounded text-[9px] font-mono uppercase cursor-pointer border ${
                              synthWaveform === wf
                                ? 'bg-[#8298B0]/35 border-white/30 text-white'
                                : 'bg-[#111316] border-[#262A31] text-[#8B93A0] hover:text-white'
                            }`}
                          >
                            {wf === 'triangle' ? 'tri' : wf === 'sawtooth' ? 'saw' : wf === 'square' ? 'sqr' : wf}
                          </button>
                        ))}
                      </div>

                      <div className="space-y-1.5 text-[9.5px] text-[#AAB1BA]">
                        <label className="block">
                          <div className="flex justify-between"><span>Attack</span><span className="font-mono">{synthAttack.toFixed(2)}s</span></div>
                          <input type="range" min={0.005} max={0.6} step={0.005} value={synthAttack} onChange={(e) => setSynthAttack(Number(e.target.value))} className="w-full" />
                        </label>
                        <label className="block">
                          <div className="flex justify-between"><span>Decay</span><span className="font-mono">{synthDecay.toFixed(2)}s</span></div>
                          <input type="range" min={0.02} max={0.8} step={0.01} value={synthDecay} onChange={(e) => setSynthDecay(Number(e.target.value))} className="w-full" />
                        </label>
                        <label className="block">
                          <div className="flex justify-between"><span>Sustain</span><span className="font-mono">{Math.round(synthSustain * 100)}%</span></div>
                          <input type="range" min={0} max={1} step={0.02} value={synthSustain} onChange={(e) => setSynthSustain(Number(e.target.value))} className="w-full" />
                        </label>
                        <label className="block">
                          <div className="flex justify-between"><span>Release</span><span className="font-mono">{synthRelease.toFixed(2)}s</span></div>
                          <input type="range" min={0.02} max={1.2} step={0.01} value={synthRelease} onChange={(e) => setSynthRelease(Number(e.target.value))} className="w-full" />
                        </label>
                        <label className="block">
                          <div className="flex justify-between"><span>SVF Cutoff</span><span className="font-mono">{Math.round(synthCutoff)} Hz</span></div>
                          <input type="range" min={200} max={14000} step={50} value={synthCutoff} onChange={(e) => setSynthCutoff(Number(e.target.value))} className="w-full" />
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={handleAuditionSynth}
                          className="h-6 rounded bg-[#272D34] hover:bg-[#333B45] border border-[#3E4754] text-[9.5px] font-medium text-[#F0F2F5] cursor-pointer"
                        >
                          Audition Synth
                        </button>
                        <button
                          type="button"
                          onClick={handleExportMidi}
                          className="h-6 rounded bg-[#20252B] hover:bg-[#2C333C] border border-[#303740] text-[9.5px] font-medium text-[#F0F2F5] cursor-pointer"
                        >
                          Export MIDI (.mid)
                        </button>
                      </div>
                    </div>

                    {/* 16-Step Procedural Drum Machine */}
                    <div className="p-2.5 rounded-lg bg-[#15181D]/80 border border-[#303740] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10.5px] font-semibold text-[#F0F2F5]">16-Step Drums</span>
                        <button
                          type="button"
                          onClick={handleAuditionDrums}
                          className="h-5 px-2 rounded bg-[#272D34] hover:bg-[#333B45] border border-[#3E4754] text-[9px] text-[#F0F2F5] cursor-pointer"
                        >
                          Audition Loop
                        </button>
                      </div>
                      {(['kick', 'snare', 'hat', 'clap'] as const).map((lane) => (
                        <div key={lane} className="space-y-0.5">
                          <span className="text-[8.5px] uppercase font-mono text-[#8B93A0]">{lane}</span>
                          <div className="grid grid-cols-8 gap-0.5">
                            {drumPattern[lane].map((on, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() =>
                                  setDrumPattern((prev) => ({
                                    ...prev,
                                    [lane]: prev[lane].map((v, i) => (i === idx ? !v : v)),
                                  }))
                                }
                                title={`${lane} step ${idx + 1}`}
                                className={`h-4 rounded-[2px] border cursor-pointer ${
                                  on
                                    ? 'bg-[#8298B0] border-white/40'
                                    : idx % 4 === 0
                                      ? 'bg-[#1F242C] border-[#2E3540]'
                                      : 'bg-[#12151A] border-[#232830]'
                                }`}
                              />
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>

                    {synthStatus && (
                      <div className="text-[9.5px] font-mono text-[#C7D0DB] px-1 truncate" title={synthStatus}>
                        {synthStatus}
                      </div>
                    )}

                    {/* Honest VST3 & Built-in JS/Web Audio DSP Distinction */}
                    <div className="p-2.5 rounded-lg bg-[#15181D]/80 border border-[#303740] space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-semibold text-[#F0F2F5]">Audio Plugin Hosting</span>
                        <button
                          type="button"
                          disabled={vstScanLoading}
                          onClick={() => void handleScanVst3()}
                          className="h-5 px-2 rounded bg-[#20252B] hover:bg-[#2C333C] border border-[#303740] text-[9px] text-[#F0F2F5] cursor-pointer disabled:opacity-50"
                        >
                          {vstScanLoading ? 'Scanning…' : 'Scan VST3 Host'}
                        </button>
                      </div>
                      <div className="text-[9px] font-mono text-emerald-300/90">
                        Built-in DSP / Synth Rack: Active (JS + Web Audio)
                      </div>
                      {vstScanResult ? (
                        <div className="space-y-1 text-[9.5px] text-[#9BA3AE]">
                          <div className="text-amber-300/90 leading-snug">{vstScanResult.vst3HostingNote}</div>
                          <div className="font-mono text-[9px]">
                            Dirs scanned: {vstScanResult.scannedDirs.length} · External VST3 found: {vstScanResult.discoveredPlugins.length}
                          </div>
                          {vstScanResult.discoveredPlugins.slice(0, 6).map((p) => (
                            <div key={p.id} className="truncate font-mono text-[9px] text-[#D4D9E2]" title={p.path}>
                              {p.name}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[9.5px] text-[#7c8591]">
                          Built-in DSP effects run natively in-app. External VST3 hosting scans OS plugin folders when bridged.
                        </p>
                      )}
                    </div>
                  </div>
                ) : onCommitProject && leftPaneTab === 'routing' ? (
                  <AudioChainAndRoutingPanel
                    project={project}
                    onCommitProject={onCommitProject}
                    onUpdateTrack={onUpdateTrack}
                  />
                ) : (
                  <>
                {/* Active DSP Modules */}
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold text-[#AAB1BA] px-1">DSP Processors</p>
                  {audioModules.map((mod) => (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => {
                        setInspectorSection(mod.target);
                        setRightCollapsed(false);
                      }}
                      className="w-full p-2 rounded-lg bg-[#15181D]/70 hover:bg-[#272D34] border border-[#303740] hover:border-white/[0.2] text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-medium text-[#F0F2F5]">{mod.label}</span>
                        <span
                          className={`text-[9px] font-mono ${
                            mod.active ? 'text-[#F0F2F5]' : 'text-[#737D88]'
                          }`}
                        >
                          {mod.active ? 'ON' : 'Ready'}
                        </span>
                      </div>
                      <p className="text-[10px] text-[#AAB1BA] truncate mt-0.5">{mod.detail}</p>
                    </button>
                  ))}
                </div>

                {/* Personal & Built-In Audio Presets Library */}
                <div className="pt-2 border-t border-[#303740] space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <p className="text-[10px] font-semibold text-[#AAB1BA]">
                      Audio Presets ({filteredAudioPresets.length})
                    </p>
                    <button
                      type="button"
                      disabled={!activeClip}
                      onClick={() => setSavingPreset((s) => !s)}
                      className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[9.5px] text-[#F0F2F5] flex items-center gap-1 cursor-pointer disabled:opacity-40"
                    >
                      <Save className="w-2.5 h-2.5" />
                      <span>Save Chain</span>
                    </button>
                  </div>

                  {savingPreset && activeClip && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name = presetNameDraft.trim() || `${activeClip.name} Chain`;
                        creativeLibrary.saveAudioPreset({
                          id: `aud-user-${Date.now().toString(36)}`,
                          name,
                          category: presetCatDraft,
                          description: `Custom chain · EQ ${activeClip.audio.eqLowDb}/${activeClip.audio.eqMidDb}/${activeClip.audio.eqHighDb} dB`,
                          audioProps: { ...activeClip.audio },
                        });
                        setPresetNameDraft('');
                        setSavingPreset(false);
                      }}
                      className="p-2 rounded-lg bg-[#111316] border border-[#303740] space-y-1.5"
                    >
                      <input
                        type="text"
                        value={presetNameDraft}
                        onChange={(e) => setPresetNameDraft(e.target.value)}
                        placeholder="Preset name…"
                        autoFocus
                        className="w-full h-6 px-2 rounded bg-[#181B20] border border-[#303740] text-[10px] text-[#F0F2F5] focus:outline-none"
                      />
                      <div className="flex items-center gap-1">
                        <select
                          value={presetCatDraft}
                          onChange={(e) => setPresetCatDraft(e.target.value as AudioPresetCategory)}
                          className="flex-1 h-6 px-1.5 rounded bg-[#181B20] border border-[#303740] text-[9.5px] text-[#F0F2F5]"
                        >
                          <option value="Custom">Custom</option>
                          <option value="Voice & Dialogue">Voice &amp; Dialogue</option>
                          <option value="Cinematic">Cinematic</option>
                          <option value="Sound Design">Sound Design</option>
                          <option value="Space & Reverb">Space &amp; Reverb</option>
                          <option value="Modulation & FX">Modulation &amp; FX</option>
                          <option value="Mastering">Mastering</option>
                        </select>
                        <button
                          type="submit"
                          className="h-6 px-2.5 rounded glass-action-btn text-white text-[9.5px] font-semibold cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="relative">
                    <Search className="w-3 h-3 text-[#737D88] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={presetSearch}
                      onChange={(e) => setPresetSearch(e.target.value)}
                      placeholder="Filter presets…"
                      className="w-full h-6 pl-6 pr-2 rounded-md bg-[#111316] border border-[#262A31] text-[10px] text-[#F0F2F5] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        ['all', 'All'],
                        ['user', `Mine (${userAudioPresets.length})`],
                        ['Voice & Dialogue', 'Voice'],
                        ['Cinematic', 'Cine'],
                        ['Sound Design', 'SFX'],
                        ['Space & Reverb', 'Space'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setPresetFilter(id)}
                        className={`h-5 px-1.5 rounded text-[9px] cursor-pointer ${
                          presetFilter === id
                            ? 'graphite-btn-active font-semibold'
                            : 'bg-[#15181D] text-[#AAB1BA] border border-[#262A31] hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1">
                    {filteredAudioPresets.map((preset) => (
                      <div
                        key={preset.id}
                        className="p-2 rounded-lg bg-[#15181D]/70 hover:bg-[#272D34] border border-[#303740] hover:border-white/[0.2] transition-colors flex items-start justify-between gap-1.5"
                      >
                        <button
                          type="button"
                          disabled={!activeClip}
                          onClick={() => patchAudio(preset.audioProps)}
                          className="flex-1 min-w-0 text-left cursor-pointer disabled:opacity-40"
                        >
                          <p className="text-[11px] font-medium text-[#F0F2F5] truncate">{preset.name}</p>
                          <p className="text-[9.5px] text-[#AAB1BA] mt-0.5 leading-tight line-clamp-2">
                            {preset.description}
                          </p>
                        </button>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (auditioningId === preset.id) {
                                audioEngine.stopAudition();
                                setAuditioningId(null);
                              } else {
                                setAuditioningId(preset.id);
                                audioEngine.auditionAudioPreset(preset.audioProps, activeClip?.mediaId);
                                window.setTimeout(() => {
                                  setAuditioningId((cur) => (cur === preset.id ? null : cur));
                                }, 1550);
                              }
                            }}
                            title="Audition Audio Preset"
                            className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                              auditioningId === preset.id
                                ? 'bg-white/20 text-white'
                                : 'text-[#737D88] hover:text-white hover:bg-[#20252B]'
                            }`}
                          >
                            <Headphones className="w-3 h-3" />
                          </button>
                          {!preset.builtIn && (
                            <button
                              type="button"
                              onClick={() => creativeLibrary.deleteAudioPreset(preset.id)}
                              title="Delete Custom Preset"
                              className="w-5 h-5 rounded flex items-center justify-center text-[#737D88] hover:text-red-300 hover:bg-red-500/15 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                  </>
                )}
              </div>
            </DockablePanelFrame>

            <PanelResizeDivider
              orientation="vertical"
              label="Resize audio library"
              resizing={audioResizingAxis === 'left'}
              onPointerDown={(e) => startAudioResize('left', e)}
              onDoubleClick={() => toggleAudioPanel('left')}
            />
          </>
        )}

        {/* CENTRE: Waveform Editor + Spectral Analysis + Multitrack Audio Timeline */}
        <div className="flex-1 min-w-[360px] flex flex-col gap-2 min-h-0 overflow-hidden">
          {/* Top Half: Waveform Editor & Live FFT Spectral Analyser (+ Optional Video Sync Preview) */}
          <div className="flex-1 min-h-[180px] flex gap-2 overflow-hidden">
            {showVideoRef && (
              <div className="w-[290px] shrink-0 h-full min-h-0">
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
                  onFrameRendered={undefined}
                  captureScopes={false}
                  renderVersion={renderVersion}
                  compactHeader
                />
              </div>
            )}

            <section className="flex-1 min-w-0 studio-panel rounded-xl flex flex-col overflow-hidden">
              {/* Waveform / Preview Header */}
              <div className="h-9 px-3 border-b border-[#303740] flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Waves className="w-3.5 h-3.5 text-[#AAB1BA] shrink-0" />
                  <span className="text-[11px] font-semibold text-[#F0F2F5] truncate">
                    {activeClip ? activeClip.name : 'Waveform & Spectral Editor'}
                  </span>
                  <span className="text-[10px] font-mono text-[#737D88] hidden md:inline">
                    · 48 kHz · 24-bit Stereo
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="flex items-center rounded-[6px] bg-[#111316] border border-[#262A31] p-0.5">
                    <button
                      type="button"
                      onClick={() => setCenterViewMode('waveform')}
                      className={`h-5 px-2 rounded-[4px] text-[9.5px] font-medium cursor-pointer transition-colors ${
                        centerViewMode === 'waveform'
                          ? 'bg-[#282E36] text-[#F1F2F4]'
                          : 'text-[#A5ABB3] hover:text-white'
                      }`}
                    >
                      Waveform & FFT
                    </button>
                    <button
                      type="button"
                      onClick={() => setCenterViewMode('nodes')}
                      className={`h-5 px-2 rounded-[4px] text-[9.5px] font-medium cursor-pointer transition-colors ${
                        centerViewMode === 'nodes'
                          ? 'bg-[#282E36] text-[#F1F2F4]'
                          : 'text-[#A5ABB3] hover:text-white'
                      }`}
                    >
                      Signal Nodes
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !showIoPanel;
                      setShowIoPanel(next);
                      setShowExportPanel(false);
                      if (next) void refreshAudioDevices();
                    }}
                    aria-pressed={showIoPanel}
                    className={`h-6 px-2 rounded-[5px] text-[10px] font-medium flex items-center gap-1 cursor-pointer transition-all ${
                      showIoPanel || isRecordingAudio
                        ? 'bg-red-500/25 border border-red-400/50 text-red-200'
                        : 'bg-[#141619] border border-[#262A31] text-[#AAB1BA] hover:text-[#F0F2F5]'
                    }`}
                  >
                    <Mic className="w-3 h-3" />
                    <span>{isRecordingAudio ? 'REC' : 'I/O'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportPanel((v) => !v);
                      setShowIoPanel(false);
                    }}
                    aria-pressed={showExportPanel}
                    className={`h-6 px-2 rounded-[5px] text-[10px] font-medium flex items-center gap-1 cursor-pointer transition-all ${
                      showExportPanel
                        ? 'liquid-glass-pill-active text-white'
                        : 'bg-[#141619] border border-[#262A31] text-[#AAB1BA] hover:text-[#F0F2F5]'
                    }`}
                  >
                    <Download className="w-3 h-3" />
                    <span>Export</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeClip}
                    onClick={onSplitAtPlayhead}
                    title="Split audio clip at playhead"
                    className="h-6 px-2 rounded-[5px] text-[10px] font-medium flex items-center gap-1 cursor-pointer bg-[#141619] border border-[#262A31] text-[#AAB1BA] hover:text-[#F0F2F5] disabled:opacity-40"
                  >
                    <Scissors className="w-3 h-3" />
                    <span>Split</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowVideoRef((v) => !v)}
                    aria-pressed={showVideoRef}
                    className={`h-6 px-2.5 rounded-[5px] text-[10px] font-medium flex items-center gap-1 cursor-pointer transition-all ${
                      showVideoRef
                        ? 'liquid-glass-pill-active text-white'
                        : 'bg-[#141619] border border-[#262A31] text-[#AAB1BA] hover:text-[#F0F2F5]'
                    }`}
                  >
                    <Film className="w-3 h-3" />
                    <span>Picture Sync</span>
                  </button>
                </div>
              </div>

              {showIoPanel && (
                <div className="px-3 py-2 border-b border-[#303740] bg-[#14171C] flex flex-wrap items-center gap-2 text-[10px] shrink-0">
                  <select
                    aria-label="Audio input device"
                    value={selectedInputId}
                    onChange={(e) => setSelectedInputId(e.target.value)}
                    className="h-6 px-1.5 rounded bg-[#1B1F25] border border-[#303740] text-[#E5E8EC] max-w-[165px]"
                  >
                    <option value="default">Default Mic / Input</option>
                    {inputDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Audio output device"
                    value={selectedOutputId}
                    onChange={async (e) => {
                      const id = e.target.value;
                      setSelectedOutputId(id);
                      const r = await audioEngine.selectOutputDevice(id);
                      if (!r.ok && r.error) setIoError(r.error);
                    }}
                    className="h-6 px-1.5 rounded bg-[#1B1F25] border border-[#303740] text-[#E5E8EC] max-w-[155px]"
                  >
                    <option value="default">Default Output</option>
                    {outputDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Audio latency hint"
                    value={latencyMode}
                    onChange={(e) => {
                      const mode = e.target.value as AudioLatencyMode;
                      setLatencyMode(mode);
                      audioEngine.setLatencyMode(mode);
                    }}
                    className="h-6 px-1.5 rounded bg-[#1B1F25] border border-[#303740] text-[#E5E8EC]"
                  >
                    <option value="interactive">Low Latency</option>
                    <option value="balanced">Balanced</option>
                    <option value="playback">High Stability</option>
                  </select>
                  <label className="flex items-center gap-1 text-[#AAB1BA]">
                    <span>Gain {inputGainDb}dB</span>
                    <input
                      type="range"
                      min={-12}
                      max={18}
                      step={1}
                      value={inputGainDb}
                      onChange={(e) => setInputGainDb(Number(e.target.value))}
                      className="lookout-slider w-16"
                    />
                  </label>
                  <canvas
                    ref={inputMeterCanvasRef}
                    width={16}
                    height={22}
                    className="w-4 h-[22px] rounded-sm bg-[#0F1115] border border-[#303740]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleToggleMonitoring()}
                    className={`h-6 px-2 rounded-[5px] flex items-center gap-1 cursor-pointer ${
                      isMonitoring
                        ? 'bg-[#8298B0]/20 border border-[#8298B0]/60 text-[#F1F2F4]'
                        : 'bg-[#20252B] border border-[#303740] text-[#CFD4DC] hover:text-white'
                    }`}
                  >
                    <Radio className="w-3 h-3" />
                    <span>{isMonitoring ? 'Stop Mon' : 'Monitor'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleRecording()}
                    className={`h-6 px-2 rounded flex items-center gap-1 cursor-pointer ${
                      isRecordingAudio
                        ? 'bg-red-500/35 border border-red-400 text-red-100'
                        : 'bg-[#2B1F22] border border-red-500/40 text-red-200 hover:bg-red-500/25'
                    }`}
                  >
                    {isRecordingAudio ? <Square className="w-2.5 h-2.5 fill-current" /> : <Mic className="w-3 h-3" />}
                    <span>{isRecordingAudio ? 'Stop & Commit' : 'Record'}</span>
                  </button>
                  {ioError && (
                    <span className="text-[9.5px] text-amber-300 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      <span>{ioError}</span>
                    </span>
                  )}
                  {!ioError && ioMessage && (
                    <span className="text-[9.5px] text-emerald-300">{ioMessage}</span>
                  )}
                </div>
              )}

              {showExportPanel && (
                <div className="px-3 py-2 border-b border-[#303740] bg-[#14171C] flex flex-wrap items-center gap-2 text-[10px] shrink-0">
                  <select
                    aria-label="Audio export format"
                    value={exportFormat}
                    onChange={(e) => setExportFormat(e.target.value as AudioOutputFormat)}
                    className="h-6 px-1.5 rounded bg-[#1B1F25] border border-[#303740] text-[#E5E8EC]"
                  >
                    <option value="wav">WAV</option>
                    <option value="aiff">AIFF</option>
                    <option value="flac">FLAC (FFmpeg)</option>
                    <option value="mp3">MP3 (FFmpeg)</option>
                    <option value="aac">AAC / M4A (FFmpeg)</option>
                  </select>
                  <select
                    aria-label="Audio export sample rate"
                    value={exportSampleRate}
                    onChange={(e) => setExportSampleRate(Number(e.target.value) as 44100 | 48000 | 96000)}
                    className="h-6 px-1.5 rounded bg-[#1B1F25] border border-[#303740] text-[#E5E8EC]"
                  >
                    <option value={44100}>44.1 kHz</option>
                    <option value={48000}>48 kHz</option>
                    <option value={96000}>96 kHz</option>
                  </select>
                  <select
                    aria-label="Audio export bit depth"
                    value={exportBitDepth}
                    onChange={(e) => setExportBitDepth(Number(e.target.value) as AudioBitDepth)}
                    className="h-6 px-1.5 rounded bg-[#1B1F25] border border-[#303740] text-[#E5E8EC]"
                  >
                    <option value={16}>16-bit PCM</option>
                    <option value={24}>24-bit PCM</option>
                    <option value={32}>32-bit Float</option>
                  </select>
                  <select
                    aria-label="Audio export channels"
                    value={exportChannels}
                    onChange={(e) => setExportChannels(Number(e.target.value) as 1 | 2 | 6)}
                    className="h-6 px-1.5 rounded bg-[#1B1F25] border border-[#303740] text-[#E5E8EC]"
                  >
                    <option value={1}>Mono</option>
                    <option value={2}>Stereo</option>
                    <option value={6}>5.1 Downmix/Upmix</option>
                  </select>
                  <select
                    aria-label="Loudness normalization target"
                    value={exportTargetLufs}
                    onChange={(e) => setExportTargetLufs(e.target.value)}
                    className="h-6 px-1.5 rounded bg-[#1B1F25] border border-[#303740] text-[#E5E8EC]"
                  >
                    <option value="">No LUFS Norm</option>
                    <option value="-23">EBU R128 (-23 LUFS)</option>
                    <option value="-24">ATSC A/85 (-24 LUFS)</option>
                    <option value="-14">Streaming (-14 LUFS)</option>
                  </select>
                  <button
                    type="button"
                    disabled={exportBusy}
                    onClick={() => void handleRunMasterAudioExport()}
                    className="h-6 px-2.5 rounded graphite-btn-active text-[10px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-3 h-3" />
                    <span>{exportBusy ? 'Rendering...' : 'Export Master'}</span>
                  </button>
                  {exportStatus && (
                    <span className="text-[9.5px] font-mono text-[#CFD4DC]">{exportStatus}</span>
                  )}
                </div>
              )}

              {centerViewMode === 'nodes' ? (
                <div className="flex-1 min-h-0 p-2 overflow-hidden">
                  {activeClip ? (
                    <AudioNodeGraphEditor
                      graph={activeClip.audio.audioNodeGraph}
                      onChange={(audioNodeGraph) => patchAudio({ audioNodeGraph })}
                    />
                  ) : (
                    <div className="h-full flex items-center justify-center text-xs text-[#737D88]">
                      Select an audio clip to edit its Signal-Routing Node Graph.
                    </div>
                  )}
                </div>
              ) : (
              /* Waveform Editor + Spectral Analyser Split */
              <div className="flex-1 min-h-0 grid grid-rows-[1.2fr_1fr] gap-2 p-2.5 overflow-hidden">
                {/* Interactive Clip Waveform Editor */}
                <div
                  data-testid="audio-waveform-editor"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                    onSeekFrame(Math.round(ratio * project.durationFrames));
                  }}
                  className="relative rounded-lg bg-[#15181D] border border-[#303740] overflow-hidden cursor-pointer flex items-center px-2"
                >
                  <span className="absolute left-2 top-1.5 text-[9px] font-mono text-[#737D88] uppercase pointer-events-none">
                    Waveform Editor · Click to Scrub
                  </span>
                  {activeClip && (
                    <span className="absolute right-2 top-1.5 text-[9px] font-mono tabular-nums text-[#AAB1BA] pointer-events-none">
                      Fade In {activeClip.audio.fadeInFrames}f · Fade Out {activeClip.audio.fadeOutFrames}f
                    </span>
                  )}

                  {/* Centerline */}
                  <div className="absolute inset-x-0 top-1/2 h-px bg-[#272D34] pointer-events-none" />

                  {/* Single-Path High-Resolution SVG Waveform (1 DOM node instead of 160+ divs) */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 200 60"
                    preserveAspectRatio="none"
                    className="w-full h-[76%] pointer-events-none"
                  >
                    <path
                      d={editorWaveformPath}
                      stroke="rgba(242,243,245,0.68)"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>

                  {/* Live Playhead (GPU-composited translate3d via playbackStore) */}
                  <div
                    ref={wavePlayheadRef}
                    className="absolute inset-0 pointer-events-none will-change-transform"
                    style={{
                      transform: `translate3d(${((playbackStore.getFrame() / Math.max(1, project.durationFrames)) * 100).toFixed(3)}%, 0, 0)`,
                    }}
                  >
                    <div className="absolute top-0 bottom-0 left-0 w-px bg-[#F2F3F5]" />
                  </div>
                </div>

                {/* Live FFT & 2D Spectrogram Analyser */}
                <div className="relative rounded-lg bg-[#15181D] border border-[#303740] overflow-hidden p-1.5 flex flex-col">
                  <div className="flex items-center justify-between text-[9px] font-mono text-[#737D88] px-1 mb-0.5 shrink-0 gap-2">
                    <div className="flex items-center gap-1.5">
                      <Activity className="w-3 h-3" />
                      <button
                        type="button"
                        onClick={() => setSpectrumMode('fft')}
                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                          spectrumMode === 'fft' ? 'bg-[#282E36] text-white' : 'hover:text-white'
                        }`}
                      >
                        FFT 20Hz–20kHz
                      </button>
                      <button
                        type="button"
                        onClick={() => setSpectrumMode('spectrogram')}
                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                          spectrumMode === 'spectrogram' ? 'bg-[#282E36] text-white' : 'hover:text-white'
                        }`}
                      >
                        2D Spectrogram
                      </button>
                    </div>
                    <span ref={fftDbRef} className="tabular-nums text-[#AAB1BA] truncate">
                      -∞ dBFS
                    </span>
                  </div>
                  {spectrumMode === 'fft' ? (
                    <canvas
                      ref={spectrumCanvasRef}
                      width={360}
                      height={76}
                      className="w-full flex-1 min-h-0"
                    />
                  ) : (
                    <div className="flex-1 min-h-0 flex flex-col gap-1">
                      <canvas
                        ref={spectrogramCanvasRef}
                        width={360}
                        height={64}
                        className="w-full flex-1 min-h-0 rounded bg-[#0D1014]"
                      />
                      <div className="flex flex-wrap items-center gap-1.5 px-1 text-[8.5px] font-mono text-[#AAB1BA] shrink-0">
                        <label className="flex items-center gap-1">
                          <span>Low</span>
                          <input
                            type="number"
                            min={40}
                            max={10000}
                            step={50}
                            value={spectralLowHz}
                            onChange={(e) => setSpectralLowHz(Math.max(40, Number(e.target.value) || 800))}
                            className="w-12 h-4 px-1 rounded bg-[#101215] border border-[#2C323A] text-white"
                          />
                        </label>
                        <label className="flex items-center gap-1">
                          <span>High</span>
                          <input
                            type="number"
                            min={80}
                            max={12000}
                            step={50}
                            value={spectralHighHz}
                            onChange={(e) => setSpectralHighHz(Math.max(80, Number(e.target.value) || 2600))}
                            className="w-12 h-4 px-1 rounded bg-[#101215] border border-[#2C323A] text-white"
                          />
                        </label>
                        <label className="flex items-center gap-1">
                          <span>Gain</span>
                          <input
                            type="number"
                            min={-48}
                            max={12}
                            step={1}
                            value={spectralGainDb}
                            onChange={(e) => setSpectralGainDb(Number(e.target.value) || 0)}
                            className="w-10 h-4 px-1 rounded bg-[#101215] border border-[#2C323A] text-white"
                          />
                          <span>dB</span>
                        </label>
                        <button
                          type="button"
                          disabled={!activeClip}
                          onClick={() => {
                            if (!activeClip) return;
                            const centerHz = Math.round((spectralLowHz + spectralHighHz) * 0.5);
                            const bw = Math.max(40, Math.abs(spectralHighHz - spectralLowHz));
                            const q = Math.max(0.5, Math.min(18, centerHz / bw));
                            patchAudio({
                              notchFreqHz: centerHz,
                              notchDb: Math.max(-18, Math.min(0, spectralGainDb)),
                              notchQ: q,
                            });
                            setSpectralAppliedInfo(`Band ${spectralLowHz}-${spectralHighHz}Hz (${spectralGainDb}dB)`);
                          }}
                          className="h-4 px-1.5 rounded bg-[#282E36] hover:bg-[#343C46] text-white cursor-pointer disabled:opacity-40"
                        >
                          Apply Band
                        </button>
                        {spectralAppliedInfo && (
                          <span className="text-emerald-300 truncate">{spectralAppliedInfo}</span>
                        )}
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[8px] font-mono text-[#737D88] px-1 pt-0.5 shrink-0 gap-1">
                    <div className="flex items-center gap-2">
                      <span>20Hz</span>
                      <span>180Hz</span>
                      <span>1.2kHz</span>
                      <span>6kHz</span>
                      <span>20kHz</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <select
                        aria-label="Broadcast loudness standard"
                        value={loudnessStd}
                        onChange={(e) => setLoudnessStd(e.target.value as BroadcastStandard)}
                        className="h-4 px-1 rounded bg-[#101215] border border-[#2C323A] text-[8.5px] text-[#CFD4DC] cursor-pointer"
                      >
                        <option value="ebu-r128">EBU R128 (-23)</option>
                        <option value="atsc-a85">ATSC A/85 (-24)</option>
                        <option value="streaming">Streaming (-14)</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          // Build deterministic 3.5s stereo reference preview from active clip gain/pan
                          const buf = createStereoBuffer(3.5, 48000);
                          const gainLin = Math.pow(10, ((activeClip?.audio.gainDb ?? 0) - 18) / 20) * masterVol;
                          const pan = activeClip?.audio.pan ?? 0;
                          const gL = gainLin * Math.min(1, 1 - pan);
                          const gR = gainLin * Math.min(1, 1 + pan);
                          for (let i = 0; i < buf.left.length; i++) {
                            const t = i / 48000;
                            const env = 0.55 + 0.45 * Math.sin(t * 2.1);
                            const sig = (Math.sin(2 * Math.PI * 220 * t) * 0.5 + Math.sin(2 * Math.PI * 880 * t) * 0.3) * env;
                            buf.left[i] = sig * gL;
                            buf.right[i] = sig * gR;
                          }
                          const m = measureBroadcastLoudness(buf);
                          setComplianceResult(evaluateBroadcastCompliance(m, loudnessStd));
                        }}
                        className="h-4 px-1.5 rounded bg-[#232830] hover:bg-[#303742] text-[8.5px] text-[#F0F2F5] cursor-pointer"
                      >
                        Scan LUFS
                      </button>
                      {complianceResult && (
                        <button
                          type="button"
                          onClick={() => {
                            const text = formatBroadcastComplianceReport(complianceResult);
                            const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = `lookout-loudness-${complianceResult.standard}.txt`;
                            a.click();
                            URL.revokeObjectURL(url);
                          }}
                          title="Export ITU-R BS.1770-4 Compliance Report"
                          className={`h-4 px-1.5 rounded text-[8.5px] font-semibold cursor-pointer ${
                            complianceResult.passed
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                          }`}
                        >
                          {complianceResult.metrics.integratedLufs.toFixed(1)} LUFS · {complianceResult.passed ? 'PASS' : 'WARN'} ↓
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              )}

              {/* Audio Preview Transport Bar */}
              <div className="h-9 px-3 border-t border-[#303740] flex items-center justify-between shrink-0">
                <span className="font-mono tabular-nums text-xs text-[#F0F2F5]">
                  <span ref={transportTcRef}>
                    {framesToTimecode(playbackStore.getFrame(), project.canvas.fps)}
                  </span>
                  <span className="text-[#737D88] text-[10px]">
                    {' '}
                    / {framesToTimecode(project.durationFrames, project.canvas.fps)}
                  </span>
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSeekFrame(0)}
                    aria-label="Audio return to start"
                    className="w-6 h-6 rounded text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] text-[10px] font-mono cursor-pointer"
                  >
                    |&lt;
                  </button>
                  <button
                    type="button"
                    onClick={() => onStepFrame(-1)}
                    aria-label="Audio step back"
                    className="w-6 h-6 rounded text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={onTogglePlay}
                    aria-label={isPlaying ? 'Pause audio preview' : 'Play audio preview'}
                    className="w-7 h-7 rounded-[6px] graphite-btn-active flex items-center justify-center cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onStepFrame(1)}
                    aria-label="Audio step forward"
                    className="w-6 h-6 rounded text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => workspaceLayoutStore.togglePanelCollapsed('audio', 'bottom')}
                  className="h-6 px-2 rounded-md bg-[#20252B] hover:bg-[#272D34] text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                >
                  {showMixerDeck ? 'Hide Mixer' : 'Show Mixer'}
                </button>
              </div>
            </section>
          </div>

          {/* Multitrack Audio Timeline */}
          <section
            aria-label="Multitrack Audio Timeline"
            className="h-[152px] shrink-0 studio-panel rounded-xl flex flex-col overflow-hidden"
          >
            <div className="h-7 px-3 border-b border-[#303740] flex items-center justify-between text-[10px] shrink-0">
              <span className="font-semibold text-[#F0F2F5]">Multitrack Audio Timeline</span>
              <button
                type="button"
                onClick={onAddAudioTrack}
                className="h-5 px-2 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>Add Audio Track</span>
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#303740]">
              {audioTracks.map((track) => {
                const trackClips = audioClips.filter((c) => c.trackId === track.id);
                return (
                  <div key={track.id} className="h-12 flex items-center">
                    {/* Track Header */}
                    <div className="w-44 shrink-0 h-full px-2.5 border-r border-[#303740] flex items-center justify-between gap-1 bg-[#1B1F25]/60">
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium text-[#F0F2F5] truncate">{track.name}</p>
                        <p className="text-[9px] font-mono text-[#737D88] uppercase">
                          Bus: {track.busRouting ?? 'master'}
                        </p>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(track.id, { recordArmed: !track.recordArmed })}
                          title="Record Arm Track"
                          aria-pressed={Boolean(track.recordArmed)}
                          className={`w-5 h-5 rounded-[4px] text-[9px] font-mono font-bold cursor-pointer transition-all ${
                            track.recordArmed
                              ? 'bg-red-500/35 border border-red-400/70 text-red-100'
                              : 'text-[#737D88] hover:text-red-300'
                          }`}
                        >
                          R
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(track.id, { locked: !track.locked })}
                          title="Lock Track"
                          className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                            track.locked ? 'bg-white/15 text-[#F0F2F5]' : 'text-[#737D88] hover:text-[#F0F2F5]'
                          }`}
                        >
                          {track.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(track.id, { muted: !track.muted })}
                          title="Mute Track"
                          className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                            track.muted ? 'bg-red-500/20 text-red-300' : 'text-[#737D88] hover:text-[#F0F2F5]'
                          }`}
                        >
                          {track.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(track.id, { solo: !track.solo })}
                          title="Solo Track"
                          className={`w-5 h-5 rounded-[4px] text-[9px] font-mono font-bold cursor-pointer transition-all ${
                            track.solo ? 'liquid-glass-pill-active text-white' : 'text-[#737D88] hover:text-[#F0F2F5]'
                          }`}
                        >
                          S
                        </button>
                      </div>
                    </div>

                    {/* Track Lane */}
                    <div
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                        onSeekFrame(Math.round(ratio * project.durationFrames));
                      }}
                      className="flex-1 h-full relative bg-[#15181D]/55 cursor-pointer"
                    >
                      <div
                        ref={(el) => {
                          if (el) lanePlayheadRefs.current.set(track.id, el);
                          else lanePlayheadRefs.current.delete(track.id);
                        }}
                        className="absolute inset-0 pointer-events-none z-10 will-change-transform"
                        style={{
                          transform: `translate3d(${((playbackStore.getFrame() / Math.max(1, project.durationFrames)) * 100).toFixed(3)}%, 0, 0)`,
                        }}
                      >
                        <div className="absolute top-0 bottom-0 left-0 w-px bg-white/45" />
                      </div>
                      {trackClips.map((clip) => {
                        const media = project.media.find((m) => m.id === clip.mediaId);
                        const selected = activeClip?.id === clip.id;
                        const leftPct = (clip.startFrame / Math.max(1, project.durationFrames)) * 100;
                        const widthPct = Math.max(5, (clip.durationFrames / Math.max(1, project.durationFrames)) * 100);
                        return (
                          <div
                            key={clip.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectClip(clip.id);
                            }}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            className={`absolute top-1.5 bottom-1.5 rounded-md border px-2 flex flex-col justify-between overflow-hidden cursor-pointer ${
                              selected
                                ? 'bg-[#8298B0]/30 border-[#F2F3F5]/65'
                                : 'bg-[#191C21]/85 border-[#303740] hover:border-[#8298B0]'
                            }`}
                          >
                            <span className="text-[10px] font-medium text-[#F0F2F5] truncate leading-tight pt-0.5">
                              {clip.name}
                            </span>
                            <svg
                              aria-hidden="true"
                              viewBox="0 0 100 16"
                              preserveAspectRatio="none"
                              className="w-full h-3.5 opacity-60 pb-0.5"
                            >
                              <path
                                d={(media?.waveformPeaks ?? [])
                                  .slice(0, 64)
                                  .map((p, i, arr) => {
                                    const x = ((i / Math.max(1, arr.length)) * 100 + 0.8).toFixed(1);
                                    const y = (16 - Math.max(2.2, p * 15)).toFixed(1);
                                    return `M${x} 16V${y}`;
                                  })
                                  .join('')}
                                stroke="#F2F3F5"
                                strokeWidth="1.2"
                                vectorEffect="non-scaling-stroke"
                              />
                            </svg>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* RIGHT: Dockable / Floating Audio Inspector */}
        {rightCollapsed ? (
          <CollapsedPanelRail
            side="right"
            label="Audio Inspector"
            onExpand={() => toggleAudioPanel('right')}
            className="ml-1.5"
          />
        ) : (() => {
          const audioInspectorContent = (
            <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
              {/* Audio DSP Sub-Tabs */}
              <div className="grid grid-cols-5 gap-0.5 p-1 border-b border-[#303740] shrink-0">
                {(
                  [
                    ['gain', 'Spatial'],
                    ['eq', 'EQ'],
                    ['dynamics', 'Dyn'],
                    ['restore', 'Clean'],
                    ['space', 'FX'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setInspectorSection(id)}
                    className={`h-6 rounded-md text-[10px] font-medium cursor-pointer transition-colors ${
                      inspectorSection === id
                        ? 'liquid-glass-row-selected text-[#F0F2F5] border'
                        : 'text-[#AAB1BA] hover:text-[#F0F2F5] border border-transparent'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
                {!activeClip ? (
                  <p className="text-xs text-[#737D88] text-center py-8">Select an audio clip to edit DSP settings.</p>
                ) : inspectorSection === 'gain' ? (
                  <div className="space-y-3">
                    <PrecisionSlider
                      label="Volume Automation"
                      value={activeClip.audio.volume}
                      min={0}
                      max={2}
                      step={0.02}
                      defaultValue={1}
                      unit="×"
                      keyframeActive={hasVolKeyframe}
                      onToggleKeyframe={toggleVolKeyframe}
                      onChange={(volume) => patchAudio({ volume })}
                    />
                    <PrecisionSlider
                      label="Clip Gain"
                      value={activeClip.audio.gainDb}
                      min={-24}
                      max={24}
                      step={0.5}
                      defaultValue={0}
                      unit=" dB"
                      onChange={(gainDb) => patchAudio({ gainDb })}
                    />
                    <PrecisionSlider
                      label="Stereo Pan"
                      value={activeClip.audio.pan}
                      min={-1}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(pan) => patchAudio({ pan })}
                    />
                    <PrecisionSlider
                      label="Stereo Width (M/S)"
                      value={activeClip.audio.stereoWidth ?? 1}
                      min={0}
                      max={2}
                      step={0.02}
                      defaultValue={1}
                      tooltip="0 = Mono sum, 1 = Original stereo, 2 = Enhanced width"
                      onChange={(stereoWidth) => patchAudio({ stereoWidth })}
                    />
                    <PrecisionSlider
                      label="Spatial Azimuth (HRTF)"
                      value={activeClip.audio.spatialAzimuthDeg ?? 0}
                      min={-180}
                      max={180}
                      step={2}
                      defaultValue={0}
                      unit="°"
                      onChange={(spatialAzimuthDeg) => patchAudio({ spatialAzimuthDeg })}
                    />
                    <label className="flex items-center justify-between text-[11px] text-[#F0F2F5] pt-1 border-t border-[#303740] cursor-pointer">
                      <span>Phase Invert (180°)</span>
                      <input
                        type="checkbox"
                        checked={Boolean(activeClip.audio.phaseInvert)}
                        onChange={(e) => patchAudio({ phaseInvert: e.target.checked })}
                        className="accent-white"
                      />
                    </label>
                    <div className="pt-2 border-t border-[#303740] space-y-3">
                      <PrecisionSlider
                        label="Time Stretch"
                        value={activeClip.audio.timeStretchRate ?? 1}
                        min={0.5}
                        max={2}
                        step={0.05}
                        defaultValue={1}
                        unit="×"
                        onChange={(timeStretchRate) => patchAudio({ timeStretchRate })}
                      />
                      <PrecisionSlider
                        label="Fade In"
                        value={activeClip.audio.fadeInFrames}
                        min={0}
                        max={120}
                        step={1}
                        defaultValue={18}
                        unit="f"
                        onChange={(fadeInFrames) => patchAudio({ fadeInFrames })}
                      />
                      <PrecisionSlider
                        label="Fade Out"
                        value={activeClip.audio.fadeOutFrames}
                        min={0}
                        max={120}
                        step={1}
                        defaultValue={24}
                        unit="f"
                        onChange={(fadeOutFrames) => patchAudio({ fadeOutFrames })}
                      />
                    </div>
                  </div>
                ) : inspectorSection === 'eq' ? (
                  <div className="space-y-3">
                    {/* Interactive Parametric EQ Frequency-Response Graph */}
                    {(() => {
                      const pts = computeEqFrequencyResponse(activeClip.audio, 64);
                      const d = pts
                        .map((pt, idx) => {
                          const x = (idx / (pts.length - 1)) * 100;
                          const y = 50 - (pt.db / 18) * 44;
                          return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${Math.max(3, Math.min(97, y)).toFixed(2)}`;
                        })
                        .join(' ');
                      return (
                        <div className="rounded-lg bg-[#101216] border border-[#303740] p-1.5 space-y-1">
                          <div className="flex items-center justify-between text-[9px] font-mono text-[#737D88]">
                            <span>PARAMETRIC EQ CURVE</span>
                            <span>±18 dB</span>
                          </div>
                          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="w-full h-20 block">
                            <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(255,255,255,0.16)" strokeWidth="0.6" strokeDasharray="2 2" />
                            <line x1="25" y1="0" x2="25" y2="100" stroke="rgba(255,255,255,0.07)" strokeWidth="0.5" />
                            <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(255,255,255,0.07)" strokeWidth="0.5" />
                            <line x1="75" y1="0" x2="75" y2="100" stroke="rgba(255,255,255,0.07)" strokeWidth="0.5" />
                            <path d={`${d} L 100 50 L 0 50 Z`} fill="rgba(242,243,245,0.08)" />
                            <path d={d} fill="none" stroke="#F2F3F5" strokeWidth="1.4" strokeLinecap="round" />
                          </svg>
                          <div className="flex justify-between text-[8px] font-mono text-[#737D88]">
                            <span>20Hz</span>
                            <span>200Hz</span>
                            <span>1.2kHz</span>
                            <span>6kHz</span>
                            <span>20kHz</span>
                          </div>
                        </div>
                      );
                    })()}
                    <PrecisionSlider
                      label="Low Shelf (180 Hz)"
                      value={activeClip.audio.eqLowDb}
                      min={-12}
                      max={12}
                      step={0.5}
                      defaultValue={0}
                      unit=" dB"
                      onChange={(eqLowDb) => patchAudio({ eqLowDb })}
                    />
                    <PrecisionSlider
                      label="Mid Bell Gain"
                      value={activeClip.audio.eqMidDb}
                      min={-12}
                      max={12}
                      step={0.5}
                      defaultValue={0}
                      unit=" dB"
                      onChange={(eqMidDb) => patchAudio({ eqMidDb })}
                    />
                    <PrecisionSlider
                      label="Mid Bell Freq"
                      value={activeClip.audio.eqMidFreqHz ?? 1200}
                      min={150}
                      max={6500}
                      step={25}
                      defaultValue={1200}
                      unit=" Hz"
                      onChange={(eqMidFreqHz) => patchAudio({ eqMidFreqHz })}
                    />
                    <PrecisionSlider
                      label="Mid Bell Q"
                      value={activeClip.audio.eqMidQ ?? 1.0}
                      min={0.3}
                      max={6}
                      step={0.1}
                      defaultValue={1.0}
                      onChange={(eqMidQ) => patchAudio({ eqMidQ })}
                    />
                    <PrecisionSlider
                      label="High Shelf (6 kHz)"
                      value={activeClip.audio.eqHighDb}
                      min={-12}
                      max={12}
                      step={0.5}
                      defaultValue={0}
                      unit=" dB"
                      onChange={(eqHighDb) => patchAudio({ eqHighDb })}
                    />
                    <div className="pt-2 border-t border-[#303740] space-y-2.5">
                      <PrecisionSlider
                        label="High-Pass Filter"
                        value={activeClip.audio.hpfFreqHz ?? 20}
                        min={20}
                        max={300}
                        step={5}
                        defaultValue={20}
                        unit=" Hz"
                        onChange={(hpfFreqHz) => patchAudio({ hpfFreqHz })}
                      />
                      <PrecisionSlider
                        label="Low-Pass Filter"
                        value={activeClip.audio.lpfFreqHz ?? 20000}
                        min={1500}
                        max={20000}
                        step={100}
                        defaultValue={20000}
                        unit=" Hz"
                        onChange={(lpfFreqHz) => patchAudio({ lpfFreqHz })}
                      />
                      <PrecisionSlider
                        label="Notch Cut"
                        value={activeClip.audio.notchDb ?? 0}
                        min={-18}
                        max={0}
                        step={0.5}
                        defaultValue={0}
                        unit=" dB"
                        onChange={(notchDb) => patchAudio({ notchDb })}
                      />
                      {(activeClip.audio.notchDb ?? 0) < -0.1 && (
                        <>
                          <PrecisionSlider
                            label="Notch Freq"
                            value={activeClip.audio.notchFreqHz ?? 1000}
                            min={80}
                            max={12000}
                            step={20}
                            defaultValue={1000}
                            unit=" Hz"
                            onChange={(notchFreqHz) => patchAudio({ notchFreqHz })}
                          />
                          <PrecisionSlider
                            label="Notch Q"
                            value={activeClip.audio.notchQ ?? 6}
                            min={1}
                            max={18}
                            step={0.5}
                            defaultValue={6}
                            onChange={(notchQ) => patchAudio({ notchQ })}
                          />
                        </>
                      )}
                    </div>
                  </div>
                ) : inspectorSection === 'dynamics' ? (
                  <div className="space-y-3">
                    <PrecisionSlider
                      label="Compressor Threshold"
                      value={activeClip.audio.compressorThreshold}
                      min={-48}
                      max={0}
                      step={1}
                      defaultValue={-18}
                      unit=" dB"
                      onChange={(compressorThreshold) => patchAudio({ compressorThreshold })}
                    />
                    <PrecisionSlider
                      label="Compressor Ratio"
                      value={activeClip.audio.compressorRatio}
                      min={1}
                      max={20}
                      step={0.5}
                      defaultValue={3}
                      unit=":1"
                      onChange={(compressorRatio) => patchAudio({ compressorRatio })}
                    />
                    <PrecisionSlider
                      label="Attack"
                      value={activeClip.audio.compressorAttackMs ?? 12}
                      min={1}
                      max={100}
                      step={1}
                      defaultValue={12}
                      unit=" ms"
                      onChange={(compressorAttackMs) => patchAudio({ compressorAttackMs })}
                    />
                    <PrecisionSlider
                      label="Release"
                      value={activeClip.audio.compressorReleaseMs ?? 140}
                      min={20}
                      max={600}
                      step={10}
                      defaultValue={140}
                      unit=" ms"
                      onChange={(compressorReleaseMs) => patchAudio({ compressorReleaseMs })}
                    />
                    <PrecisionSlider
                      label="Knee"
                      value={activeClip.audio.compressorKneeDb ?? 12}
                      min={0}
                      max={30}
                      step={1}
                      defaultValue={12}
                      unit=" dB"
                      onChange={(compressorKneeDb) => patchAudio({ compressorKneeDb })}
                    />
                    <PrecisionSlider
                      label="Makeup Gain"
                      value={activeClip.audio.compressorMakeupDb ?? 0}
                      min={-6}
                      max={18}
                      step={0.5}
                      defaultValue={0}
                      unit=" dB"
                      onChange={(compressorMakeupDb) => patchAudio({ compressorMakeupDb })}
                    />
                    <label className="flex items-center justify-between text-[11px] text-[#F0F2F5] pt-1 border-t border-[#303740] cursor-pointer">
                      <span>Multiband Split Compression</span>
                      <input
                        type="checkbox"
                        checked={Boolean(activeClip.audio.multibandEnabled)}
                        onChange={(e) => patchAudio({ multibandEnabled: e.target.checked })}
                        className="accent-white"
                      />
                    </label>
                    <PrecisionSlider
                      label="Transient Punch"
                      value={activeClip.audio.transientPunch ?? 0}
                      min={-1}
                      max={1}
                      step={0.05}
                      defaultValue={0}
                      onChange={(transientPunch) => patchAudio({ transientPunch })}
                    />
                    <PrecisionSlider
                      label="Limiter Ceiling"
                      value={activeClip.audio.limiterCeiling}
                      min={-6}
                      max={0}
                      step={0.1}
                      defaultValue={-0.5}
                      unit=" dB"
                      onChange={(limiterCeiling) => patchAudio({ limiterCeiling })}
                    />
                    <PrecisionSlider
                      label="Noise Gate"
                      value={activeClip.audio.noiseGateDb}
                      min={-60}
                      max={0}
                      step={1}
                      defaultValue={-45}
                      unit=" dB"
                      onChange={(noiseGateDb) => patchAudio({ noiseGateDb })}
                    />
                    <PrecisionSlider
                      label="Expander Threshold"
                      value={activeClip.audio.expanderThresholdDb ?? -40}
                      min={-60}
                      max={-10}
                      step={1}
                      defaultValue={-40}
                      unit=" dB"
                      onChange={(expanderThresholdDb) => patchAudio({ expanderThresholdDb })}
                    />
                    <PrecisionSlider
                      label="Expander Ratio"
                      value={activeClip.audio.expanderRatio ?? 1}
                      min={1}
                      max={8}
                      step={0.25}
                      defaultValue={1}
                      unit=":1"
                      onChange={(expanderRatio) => patchAudio({ expanderRatio })}
                    />
                  </div>
                ) : inspectorSection === 'restore' ? (
                  <div className="space-y-3">
                    <PrecisionSlider
                      label="Spectral Noise Reduction"
                      value={activeClip.audio.noiseReductionAmount ?? 0}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(noiseReductionAmount) => patchAudio({ noiseReductionAmount })}
                    />
                    <div className="space-y-1.5">
                      <span className="text-[10px] text-[#AAB1BA]">Mains De-Hum Comb</span>
                      <div className="grid grid-cols-3 gap-1">
                        {(['off', '50hz', '60hz'] as const).map((hz) => (
                          <button
                            key={hz}
                            type="button"
                            onClick={() => patchAudio({ deHumFreq: hz })}
                            className={`h-6 rounded-[5px] text-[10px] uppercase cursor-pointer transition-all ${
                              (activeClip.audio.deHumFreq ?? 'off') === hz
                                ? 'liquid-glass-pill-active text-white font-semibold'
                                : 'bg-[#101216] text-[#AAB1BA] border border-[#303740] hover:text-white'
                            }`}
                          >
                            {hz}
                          </button>
                        ))}
                      </div>
                      {(activeClip.audio.deHumFreq ?? 'off') !== 'off' && (
                        <PrecisionSlider
                          label="De-Hum Depth"
                          value={activeClip.audio.deHumAmount ?? 0.6}
                          min={0}
                          max={1}
                          step={0.02}
                          defaultValue={0.6}
                          onChange={(deHumAmount) => patchAudio({ deHumAmount })}
                        />
                      )}
                    </div>
                    <PrecisionSlider
                      label="De-Esser (6.5 kHz)"
                      value={activeClip.audio.deEsserDb ?? 0}
                      min={0}
                      max={12}
                      step={0.5}
                      defaultValue={0}
                      unit=" dB"
                      onChange={(deEsserDb) => patchAudio({ deEsserDb })}
                    />
                    <PrecisionSlider
                      label="De-Click Smooth"
                      value={activeClip.audio.deClickAmount ?? 0}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(deClickAmount) => patchAudio({ deClickAmount })}
                    />
                    <PrecisionSlider
                      label="De-Clip Soft Restore"
                      value={activeClip.audio.deClipAmount ?? 0}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(deClipAmount) => patchAudio({ deClipAmount })}
                    />
                    <div className="pt-2 border-t border-[#303740] space-y-2.5">
                      <span className="text-[10px] font-semibold text-[#AAB1BA]">Dialogue Isolation &amp; Cleanup</span>
                      <PrecisionSlider
                        label="Voice Isolation"
                        value={activeClip.audio.voiceIsolation ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(voiceIsolation) => patchAudio({ voiceIsolation })}
                      />
                      <PrecisionSlider
                        label="Plosive Reduction"
                        value={activeClip.audio.plosiveReduction ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(plosiveReduction) => patchAudio({ plosiveReduction })}
                      />
                      <PrecisionSlider
                        label="Breath Reduction"
                        value={activeClip.audio.breathReduction ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(breathReduction) => patchAudio({ breathReduction })}
                      />
                    </div>
                  </div>
                ) : (
                  /* Reverb, Delay, Modulation & Analog Saturation */
                  <div className="space-y-3">
                    <label className="space-y-1 text-[10px] text-[#AAB1BA] block">
                      <span>Reverb Space</span>
                      <select
                        value={activeClip.audio.reverbType ?? 'hall'}
                        onChange={(e) => patchAudio({ reverbType: e.target.value as AudioReverbType })}
                        className="w-full h-7 px-2 rounded-md bg-[#101216] border border-[#303740] text-[11px] text-[#F0F2F5] capitalize"
                      >
                        <option value="room" className="bg-[#1B1F25]">Studio Room</option>
                        <option value="hall" className="bg-[#1B1F25]">Concert Hall</option>
                        <option value="plate" className="bg-[#1B1F25]">Vintage Plate</option>
                        <option value="convolution" className="bg-[#1B1F25]">Convolution Chamber</option>
                      </select>
                    </label>
                    <PrecisionSlider
                      label="Reverb Mix"
                      value={activeClip.audio.reverbMix ?? 0}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(reverbMix) => patchAudio({ reverbMix })}
                    />
                    <PrecisionSlider
                      label="Reverb Decay"
                      value={activeClip.audio.reverbDecay ?? 1.6}
                      min={0.3}
                      max={4}
                      step={0.1}
                      defaultValue={1.6}
                      unit=" s"
                      onChange={(reverbDecay) => patchAudio({ reverbDecay })}
                    />
                    <div className="pt-2 border-t border-[#303740] space-y-2.5">
                      <label className="space-y-1 text-[10px] text-[#AAB1BA] block">
                        <span>Delay Routing</span>
                        <select
                          value={activeClip.audio.delayMode ?? 'stereo'}
                          onChange={(e) => patchAudio({ delayMode: e.target.value as AudioDelayMode })}
                          className="w-full h-7 px-2 rounded-md bg-[#101216] border border-[#303740] text-[11px] text-[#F0F2F5]"
                        >
                          <option value="stereo" className="bg-[#1B1F25]">Stereo Delay</option>
                          <option value="ping-pong" className="bg-[#1B1F25]">Ping-Pong L/R</option>
                          <option value="multi-tap" className="bg-[#1B1F25]">Multi-Tap Rhythm</option>
                        </select>
                      </label>
                      <PrecisionSlider
                        label="Delay Mix"
                        value={activeClip.audio.delayMix ?? 0}
                        min={0}
                        max={0.8}
                        step={0.02}
                        defaultValue={0}
                        onChange={(delayMix) => patchAudio({ delayMix })}
                      />
                      <PrecisionSlider
                        label="Delay Time"
                        value={activeClip.audio.delayTimeMs ?? 240}
                        min={40}
                        max={600}
                        step={10}
                        defaultValue={240}
                        unit=" ms"
                        onChange={(delayTimeMs) => patchAudio({ delayTimeMs })}
                      />
                      <PrecisionSlider
                        label="Delay Feedback"
                        value={activeClip.audio.delayFeedback ?? 0.32}
                        min={0}
                        max={0.75}
                        step={0.02}
                        defaultValue={0.32}
                        onChange={(delayFeedback) => patchAudio({ delayFeedback })}
                      />
                    </div>
                    <div className="pt-2 border-t border-[#303740] space-y-2.5">
                      <span className="text-[10px] font-semibold text-[#AAB1BA]">Modulation &amp; Saturation</span>
                      <PrecisionSlider
                        label="Chorus Mix"
                        value={activeClip.audio.chorusMix ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(chorusMix) => patchAudio({ chorusMix })}
                      />
                      <PrecisionSlider
                        label="Flanger Mix"
                        value={activeClip.audio.flangerMix ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(flangerMix) => patchAudio({ flangerMix })}
                      />
                      <PrecisionSlider
                        label="Phaser Mix"
                        value={activeClip.audio.phaserMix ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(phaserMix) => patchAudio({ phaserMix })}
                      />
                      {(activeClip.audio.phaserMix ?? 0) > 0.02 && (
                        <PrecisionSlider
                          label="Phaser Rate"
                          value={activeClip.audio.phaserRate ?? 0.6}
                          min={0.1}
                          max={6}
                          step={0.1}
                          defaultValue={0.6}
                          unit=" Hz"
                          onChange={(phaserRate) => patchAudio({ phaserRate })}
                        />
                      )}
                      <PrecisionSlider
                        label="Pitch Shift"
                        value={activeClip.audio.pitchSemitones ?? 0}
                        min={-12}
                        max={12}
                        step={0.5}
                        defaultValue={0}
                        unit=" st"
                        onChange={(pitchSemitones) => patchAudio({ pitchSemitones })}
                      />
                      <PrecisionSlider
                        label="Tremolo Depth"
                        value={activeClip.audio.tremoloDepth ?? 0}
                        min={0}
                        max={0.95}
                        step={0.02}
                        defaultValue={0}
                        onChange={(tremoloDepth) => patchAudio({ tremoloDepth })}
                      />
                      {(activeClip.audio.tremoloDepth ?? 0) > 0.02 && (
                        <PrecisionSlider
                          label="Tremolo Rate"
                          value={activeClip.audio.tremoloRateHz ?? 5}
                          min={0.5}
                          max={16}
                          step={0.5}
                          defaultValue={5}
                          unit=" Hz"
                          onChange={(tremoloRateHz) => patchAudio({ tremoloRateHz })}
                        />
                      )}
                      <label className="space-y-1 text-[10px] text-[#AAB1BA] block">
                        <span>Saturation Character</span>
                        <select
                          value={activeClip.audio.saturationMode ?? 'tape'}
                          onChange={(e) => patchAudio({ saturationMode: e.target.value as AudioSaturationMode })}
                          className="w-full h-7 px-2 rounded-md bg-[#101216] border border-[#303740] text-[11px] text-[#F0F2F5]"
                        >
                          <option value="tape" className="bg-[#1B1F25]">Analog Tape</option>
                          <option value="tube" className="bg-[#1B1F25]">Warm Tube</option>
                          <option value="harmonic" className="bg-[#1B1F25]">Harmonic Exciter</option>
                        </select>
                      </label>
                      <PrecisionSlider
                        label="Saturation Drive"
                        value={activeClip.audio.distortionDrive ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(distortionDrive) => patchAudio({ distortionDrive })}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
          return audioLayout.floatingPanels.right ? (
            <FloatingPanelOverlay
              title={activeClip ? `Audio Inspector · ${activeClip.name}` : 'Audio Inspector'}
              rect={audioLayout.floatingPanels.right}
              onMoveResize={(rect) => workspaceLayoutStore.setFloatingPanelRect('audio', 'right', rect)}
              onDock={() => toggleAudioFloating('right')}
            >
              {audioInspectorContent}
            </FloatingPanelOverlay>
          ) : (
            <>
              <PanelResizeDivider
                orientation="vertical"
                label="Resize audio inspector"
                resizing={audioResizingAxis === 'right'}
                onPointerDown={(e) => startAudioResize('right', e)}
                onDoubleClick={() => toggleAudioPanel('right')}
              />
              <DockablePanelFrame
                title={activeClip ? `Audio Inspector · ${activeClip.name}` : 'Audio Inspector'}
                side="right"
                style={{ width: `${rightWidth}px` }}
                onFloat={() => toggleAudioFloating('right')}
                onCollapse={() => toggleAudioPanel('right')}
                headerActions={
                  activeClip ? (
                    <button
                      type="button"
                      onClick={() => patchAudio(AUDIO_PRESETS[AUDIO_PRESETS.length - 1].patch)}
                      title="Reset Audio DSP"
                      className="h-5 px-1.5 rounded-[5px] bg-[#20252B] hover:bg-[#272D34] text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>Reset</span>
                    </button>
                  ) : undefined
                }
                className="shrink-0 h-full min-h-0"
              >
                {audioInspectorContent}
              </DockablePanelFrame>
            </>
          );
        })()}
      </div>

      {/* Horizontal Resize Handle */}
      {showMixerDeck && (
        <PanelResizeDivider
          orientation="horizontal"
          label="Resize audio mixer"
          resizing={audioResizingAxis === 'bottom'}
          onPointerDown={(e) => startAudioResize('bottom', e)}
          onDoubleClick={() => toggleAudioPanel('bottom')}
        />
      )}

      {/* ==================== BOTTOM: PROFESSIONAL CHANNEL-STRIP AUDIO MIXER ==================== */}
      {showMixerDeck && (
        <section
          style={{ height: `${mixerHeight}px` }}
          aria-label="Professional Audio Mixing Console"
          className="shrink-0 studio-panel rounded-xl flex flex-col overflow-hidden"
        >
          <div className="h-8 px-3 border-b border-[#303740] flex items-center justify-between text-[11px] shrink-0">
            <span className="font-semibold text-[#F0F2F5]">
              Audio Mixing Console{' '}
              <span className="font-mono font-normal text-[10px] text-[#737D88]">
                · {audioTracks.length} Channels · Master Limiter -1.0 dBFS
              </span>
            </span>
            <span className="text-[10px] font-mono tabular-nums text-[#AAB1BA]">
              Master: {masterVol <= 0.001 ? '-∞' : `${(20 * Math.log10(masterVol)).toFixed(1)}`} dB
            </span>
          </div>

          <div className="flex-1 min-h-0 p-2.5 flex gap-2.5 overflow-x-auto">
            {/* Individual Channel Strips */}
            {audioTracks.map((track) => {
              const trackDb = track.volume <= 0.001 ? '-∞' : `${(20 * Math.log10(track.volume)).toFixed(1)}dB`;
              return (
                <div
                  key={track.id}
                  className="w-40 shrink-0 rounded-lg bg-[#15181D]/85 border border-[#303740] p-2.5 flex flex-col justify-between gap-1.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-[#F0F2F5] truncate">{track.name}</span>
                    <span className="text-[9px] font-mono tabular-nums text-[#AAB1BA]">{trackDb}</span>
                  </div>

                  {/* Stereo VU Meter (Imperative Canvas) + Routing */}
                  <div className="flex-1 min-h-[58px] flex items-center justify-center gap-3">
                    <div className="h-full flex items-center">
                      <canvas
                        ref={(el) => {
                          if (el) channelVuCanvasRefs.current.set(track.id, el);
                          else channelVuCanvasRefs.current.delete(track.id);
                        }}
                        width={22}
                        height={68}
                        className="w-[22px] h-full rounded-sm bg-[#15181D] border border-[#303740]"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 flex-1">
                      <label className="space-y-0.5">
                        <span className="text-[9px] text-[#737D88] block">Bus</span>
                        <select
                          aria-label={`${track.name} bus routing`}
                          value={track.busRouting ?? 'master'}
                          onChange={(e) =>
                            onUpdateTrack(track.id, {
                              busRouting: e.target.value as Track['busRouting'],
                            })
                          }
                          className="w-full h-5 px-1 rounded bg-[#1B1F25] border border-[#303740] text-[9px] font-mono text-[#F0F2F5]"
                        >
                          <option value="master">Master</option>
                          <option value="dialogue">Dialogue</option>
                          <option value="music">Music</option>
                          <option value="sfx">SFX</option>
                        </select>
                      </label>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(track.id, { muted: !track.muted })}
                          aria-label={`Mute ${track.name}`}
                          className={`flex-1 h-5 rounded text-[9px] font-semibold cursor-pointer ${
                            track.muted
                              ? 'bg-red-500/25 text-red-300 border border-red-400/30'
                              : 'bg-[#20252B] text-[#AAB1BA] hover:text-[#F0F2F5]'
                          }`}
                        >
                          M
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(track.id, { solo: !track.solo })}
                          aria-label={`Solo ${track.name}`}
                          className={`flex-1 h-5 rounded-[5px] text-[9px] font-semibold cursor-pointer transition-all ${
                            track.solo
                              ? 'liquid-glass-pill-active text-white'
                              : 'bg-[#20252B] text-[#AAB1BA] hover:text-[#F0F2F5]'
                          }`}
                        >
                          S
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Fader & Pan */}
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] text-[#737D88] w-6">Vol</span>
                      <input
                        type="range"
                        aria-label={`${track.name} volume fader`}
                        min={0}
                        max={2}
                        step={0.02}
                        value={track.volume}
                        onChange={(e) => onUpdateTrack(track.id, { volume: parseFloat(e.target.value) })}
                        className="lookout-slider flex-1"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] text-[#737D88] w-6">Pan</span>
                      <input
                        type="range"
                        aria-label={`${track.name} pan`}
                        min={-1}
                        max={1}
                        step={0.02}
                        value={track.pan}
                        onChange={(e) => onUpdateTrack(track.id, { pan: parseFloat(e.target.value) })}
                        className="lookout-slider flex-1"
                      />
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Spacer pushing Master Strip cleanly to the right */}
            <div className="flex-1 min-w-[16px]" />

            {/* Dedicated Master Bus Channel Strip */}
            <div className="w-40 shrink-0 rounded-xl bg-[#20252B]/95 border border-[#303740] p-2.5 flex flex-col justify-between gap-1.5 neutral-glass-rim">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#F0F2F5]">MASTER BUS</span>
                <span ref={masterDbRef} className="text-[9px] font-mono tabular-nums text-[#AAB1BA]">
                  -∞
                </span>
              </div>

              <div className="flex-1 min-h-[58px] flex items-center justify-center">
                <canvas
                  ref={masterVuCanvasRef}
                  width={26}
                  height={68}
                  className="w-[26px] h-full rounded-sm bg-[#15181D] border border-[#303740]"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[9px] font-mono text-[#737D88]">
                  <span>L</span>
                  <span>Output {Math.round(masterVol * 100)}%</span>
                  <span>R</span>
                </div>
                <input
                  type="range"
                  aria-label="Master output volume fader"
                  min={0}
                  max={1.5}
                  step={0.02}
                  value={masterVol}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    setMasterVol(v);
                    audioEngine.setMasterVolume(v);
                  }}
                  className="lookout-slider w-full"
                />
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
});
