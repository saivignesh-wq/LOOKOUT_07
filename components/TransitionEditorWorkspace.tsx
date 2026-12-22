import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Copy,
  Download,
  Pause,
  Play,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { creativeLibrary } from '../engine/creativeLibrary';
import { renderProjectFrame } from '../engine/renderer';
import {
  BUILTIN_TRANSITION_PRESETS,
  evaluateCubicBezier,
  renderTwoSourceTransitionFrame,
  TRANSITION_CATALOG,
} from '../engine/transitionsEngine';
import type {
  Clip,
  CustomTransitionRecipe,
  ProjectState,
  TransitionCategory,
  TransitionConfig,
  TransitionDirection,
  TransitionEasing,
  TransitionPreset,
  TransitionType,
} from '../engine/types';
import { PrecisionSlider } from './RightInspector';
import { TransitionCompositionStack } from './TransitionCompositionStack';

interface TransitionEditorWorkspaceProps {
  project: ProjectState;
  selectedClip: Clip | null;
  onApplyTransitionToClip: (edge: 'in' | 'out', config: TransitionConfig) => void;
  onSwitchToEdit?: () => void;
}

const PREVIEW_W = 480;
const PREVIEW_H = 270;

const DEFAULT_RECIPE: CustomTransitionRecipe = {
  motionBlur: 0.25,
  distortionMode: 'none',
  distortionAmount: 0,
  lightFlash: 0,
  lightFlashColor: '#f8fafc',
  lightColor: '#f8fafc',
  particleBurst: 0,
  particleSeed: 42,
  colorShiftHue: 0,
  exposurePeak: 0,
};

const DEFAULT_CONFIG: TransitionConfig = {
  type: 'cross-dissolve',
  durationFrames: 24,
  angle: 0,
  feather: 0.25,
  dipColor: '#000000',
  easing: 'bezier',
  bezierPoints: [0.22, 1, 0.36, 1],
  direction: 'left',
  maskShape: 'circle',
  intensity: 0.75,
  speed: 1,
  scale: 1,
  blur: 4,
  customRecipe: { ...DEFAULT_RECIPE },
};

const BEZIER_PRESETS: { label: string; easing: TransitionEasing; points: [number, number, number, number] }[] = [
  { label: 'Linear', easing: 'linear', points: [0, 0, 1, 1] },
  { label: 'Smooth', easing: 'ease-in-out', points: [0.42, 0, 0.58, 1] },
  { label: 'Snappy', easing: 'bezier', points: [0.16, 1, 0.3, 1] },
  { label: 'Ease-In', easing: 'ease-in', points: [0.55, 0.05, 0.68, 0.19] },
  { label: 'Ease-Out', easing: 'ease-out', points: [0.22, 1, 0.36, 1] },
  { label: 'Whip', easing: 'bezier', points: [0.85, 0, 0.15, 1] },
];

const TRANSITION_CATEGORIES: ('All' | TransitionCategory)[] = [
  'All',
  'Basic',
  'Cinematic',
  'Motion',
  'Distortion',
  'Light',
  'Stylized',
  '3D',
];

export const TransitionEditorWorkspace = memo(function TransitionEditorWorkspace({
  project,
  selectedClip,
  onApplyTransitionToClip,
  onSwitchToEdit,
}: TransitionEditorWorkspaceProps) {
  const [config, setConfig] = useState<TransitionConfig>(() => ({
    ...DEFAULT_CONFIG,
    ...(selectedClip?.transitionIn ?? {}),
    bezierPoints: selectedClip?.transitionIn?.bezierPoints ?? DEFAULT_CONFIG.bezierPoints,
    customRecipe: {
      ...DEFAULT_RECIPE,
      ...(selectedClip?.transitionIn?.customRecipe ?? {}),
    },
  }));

  const [leftPaneMode, setLeftPaneMode] = useState<'stack' | 'library'>('stack');
  const [presetName, setPresetName] = useState('Custom Transition');
  const [presetCategory, setPresetCategory] = useState<TransitionCategory>('Custom');
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'user' | 'builtin'>('all');
  const [typeCategory, setTypeCategory] = useState<'All' | TransitionCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [userPresets, setUserPresets] = useState<TransitionPreset[]>(() => creativeLibrary.listTransitionPresets());
  const [notice, setNotice] = useState<string | null>(null);

  const [progress, setProgress] = useState(0.5);
  const [playing, setPlaying] = useState(true);
  const [swapSources, setSwapSources] = useState(false);
  const [draggingHandle, setDraggingHandle] = useState<null | 'p1' | 'p2'>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const sourceBufARef = useRef<Uint8ClampedArray | null>(null);
  const sourceBufBRef = useRef<Uint8ClampedArray | null>(null);
  const bezierSvgRef = useRef<SVGSVGElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return creativeLibrary.subscribe(() => {
      setUserPresets(creativeLibrary.listTransitionPresets());
    });
  }, []);

  // Build real two-source A & B pixel buffers from the current project
  useEffect(() => {
    const canvasA = document.createElement('canvas');
    canvasA.width = PREVIEW_W;
    canvasA.height = PREVIEW_H;
    const canvasB = document.createElement('canvas');
    canvasB.width = PREVIEW_W;
    canvasB.height = PREVIEW_H;

    const videoClips = project.clips
      .filter((c) => c.kind === 'video')
      .sort((a, b) => a.startFrame - b.startFrame);

    const frameA = videoClips[0]
      ? videoClips[0].startFrame + Math.min(12, Math.floor(videoClips[0].durationFrames / 2))
      : 0;
    const frameB =
      videoClips.length >= 2
        ? videoClips[1].startFrame + Math.min(12, Math.floor(videoClips[1].durationFrames / 2))
        : Math.min(project.durationFrames - 1, frameA + 45);

    const ctxA = canvasA.getContext('2d');
    const ctxB = canvasB.getContext('2d');
    if (ctxA) {
      if (videoClips.length > 0) {
        try {
          renderProjectFrame(canvasA, project, frameA, PREVIEW_W, PREVIEW_H);
        } catch {
          const gA = ctxA.createLinearGradient(0, 0, PREVIEW_W, PREVIEW_H);
          gA.addColorStop(0, '#1e293b');
          gA.addColorStop(1, '#334155');
          ctxA.fillStyle = gA;
          ctxA.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
        }
      } else {
        const gA = ctxA.createLinearGradient(0, 0, PREVIEW_W, PREVIEW_H);
        gA.addColorStop(0, '#1e293b');
        gA.addColorStop(1, '#475569');
        ctxA.fillStyle = gA;
        ctxA.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
      }
      ctxA.fillStyle = 'rgba(0,0,0,0.5)';
      ctxA.fillRect(12, 12, 64, 20);
      ctxA.fillStyle = '#F0F2F5';
      ctxA.font = '600 10px ui-monospace, monospace';
      ctxA.fillText('CLIP A', 22, 26);
      sourceBufARef.current = ctxA.getImageData(0, 0, PREVIEW_W, PREVIEW_H).data;
    }

    if (ctxB) {
      if (videoClips.length >= 2) {
        try {
          renderProjectFrame(canvasB, project, frameB, PREVIEW_W, PREVIEW_H);
        } catch {
          const gB = ctxB.createLinearGradient(0, 0, PREVIEW_W, PREVIEW_H);
          gB.addColorStop(0, '#312e81');
          gB.addColorStop(1, '#0f766e');
          ctxB.fillStyle = gB;
          ctxB.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
        }
      } else {
        const gB = ctxB.createLinearGradient(0, 0, PREVIEW_W, PREVIEW_H);
        gB.addColorStop(0, '#3b1d5a');
        gB.addColorStop(1, '#0f766e');
        ctxB.fillStyle = gB;
        ctxB.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
      }
      ctxB.fillStyle = 'rgba(0,0,0,0.5)';
      ctxB.fillRect(PREVIEW_W - 76, 12, 64, 20);
      ctxB.fillStyle = '#F0F2F5';
      ctxB.font = '600 10px ui-monospace, monospace';
      ctxB.fillText('CLIP B', PREVIEW_W - 66, 26);
      sourceBufBRef.current = ctxB.getImageData(0, 0, PREVIEW_W, PREVIEW_H).data;
    }
  }, [project]);

  // Continuous playback loop for A -> B transition preview
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTs = performance.now();
    const loop = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const durationSec = Math.max(0.25, config.durationFrames / Math.max(1, project.canvas.fps));
      setProgress((prev) => {
        const next = prev + dtSec / (durationSec * 1.45);
        return next > 1.15 ? -0.15 : next;
      });
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [playing, config.durationFrames, project.canvas.fps]);

  // Render live two-source transition frame whenever progress or config updates
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    const bufA = swapSources ? sourceBufBRef.current : sourceBufARef.current;
    const bufB = swapSources ? sourceBufARef.current : sourceBufBRef.current;
    if (!canvas || !bufA || !bufB) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const clampedP = Math.max(0, Math.min(1, progress));
    const frameSeed = Math.round(clampedP * config.durationFrames);
    const out = renderTwoSourceTransitionFrame(bufA, bufB, PREVIEW_W, PREVIEW_H, config, clampedP, frameSeed);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(out), PREVIEW_W, PREVIEW_H), 0, 0);
  }, [config, progress, swapSources]);

  // Drag cubic-bezier handles
  useEffect(() => {
    if (!draggingHandle) return;
    const onMove = (e: PointerEvent) => {
      const svg = bezierSvgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left - 12) / Math.max(1, rect.width - 24)));
      const ny = Math.max(-0.25, Math.min(1.25, 1 - (e.clientY - rect.top - 12) / Math.max(1, rect.height - 24)));
      setConfig((prev) => {
        const [x1, y1, x2, y2] = prev.bezierPoints ?? [0.22, 1, 0.36, 1];
        const nextPts: [number, number, number, number] =
          draggingHandle === 'p1'
            ? [Number(nx.toFixed(2)), Number(ny.toFixed(2)), x2, y2]
            : [x1, y1, Number(nx.toFixed(2)), Number(ny.toFixed(2))];
        return { ...prev, easing: 'bezier', bezierPoints: nextPts };
      });
    };
    const onUp = () => setDraggingHandle(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [draggingHandle]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 2800);
  };

  const patchConfig = (patch: Partial<TransitionConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  };

  const patchRecipe = (patch: Partial<CustomTransitionRecipe>) => {
    setConfig((prev) => ({
      ...prev,
      customRecipe: {
        ...DEFAULT_RECIPE,
        ...(prev.customRecipe ?? {}),
        ...patch,
      },
    }));
  };

  const handleSaveToLibrary = () => {
    const trimmed = presetName.trim() || 'Custom Transition';
    const saved = creativeLibrary.saveTransitionPreset({
      id: `trp-user-${Date.now().toString(36)}`,
      name: trimmed,
      category: presetCategory,
      config: {
        ...config,
        customRecipe: { ...DEFAULT_RECIPE, ...(config.customRecipe ?? {}) },
      },
      description: `${config.type} · ${config.durationFrames}f · ${config.easing}`,
      createdAt: Date.now(),
    });
    showNotice(`Saved "${saved.name}" to Personal Transition Library.`);
  };

  const handleExportPresetJson = () => {
    const payload = JSON.stringify(
      {
        schema: 'lookout.transition.v1',
        name: presetName.trim() || 'Custom Transition',
        category: presetCategory,
        config,
      },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(presetName.trim() || 'transition').toLowerCase().replace(/[^a-z0-9]+/g, '_')}.lookout-transition.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('Exported transition preset JSON.');
  };

  const handleImportPresetJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { name?: string; category?: TransitionCategory; config?: TransitionConfig };
      if (!parsed.config || !parsed.config.type) throw new Error('Invalid transition JSON');
      const saved = creativeLibrary.saveTransitionPreset({
        id: `trp-imp-${Date.now().toString(36)}`,
        name: parsed.name || file.name.replace(/\.json$/i, ''),
        category: parsed.category || 'Custom',
        config: parsed.config,
        createdAt: Date.now(),
      });
      setConfig({
        ...DEFAULT_CONFIG,
        ...saved.config,
        customRecipe: { ...DEFAULT_RECIPE, ...(saved.config.customRecipe ?? {}) },
      });
      setPresetName(saved.name);
      showNotice(`Imported "${saved.name}" into My Transitions.`);
    } catch {
      showNotice('Invalid transition preset JSON file.');
    }
  };

  const allLibraryPresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list: (TransitionPreset & { builtIn?: boolean })[] = [
      ...userPresets.map((p) => ({ ...p, builtIn: false })),
      ...BUILTIN_TRANSITION_PRESETS.map((p) => ({ ...p, builtIn: true })),
    ];
    return list.filter((p) => {
      if (libraryFilter === 'user' && p.builtIn) return false;
      if (libraryFilter === 'builtin' && !p.builtIn) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.config.type.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [userPresets, libraryFilter, searchQuery]);

  const filteredCatalog = useMemo(() => {
    if (typeCategory === 'All') return TRANSITION_CATALOG;
    return TRANSITION_CATALOG.filter((t) => t.category === typeCategory);
  }, [typeCategory]);

  const bezierPts = config.bezierPoints ?? [0.22, 1, 0.36, 1];
  const bezierCurvePath = useMemo(() => {
    const steps = 32;
    let d = '';
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const yVal =
        config.easing === 'bezier'
          ? evaluateCubicBezier(t, bezierPts[0], bezierPts[1], bezierPts[2], bezierPts[3])
          : config.easing === 'linear'
            ? t
            : config.easing === 'ease-in'
              ? t * t * t
              : config.easing === 'ease-out'
                ? 1 - Math.pow(1 - t, 3)
                : t < 0.5
                  ? 4 * t * t * t
                  : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const sx = 12 + t * 176;
      const sy = 12 + (1 - yVal) * 96;
      d += `${i === 0 ? 'M' : 'L'} ${sx.toFixed(1)} ${sy.toFixed(1)} `;
    }
    return d;
  }, [config.easing, bezierPts]);

  const recipe = config.customRecipe ?? DEFAULT_RECIPE;

  return (
    <div
      data-testid="transition-editor-workspace"
      className="animate-workspace-enter flex-1 min-h-0 flex gap-2 p-2 overflow-hidden"
    >
      <input
        ref={importInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportPresetJson(f);
          e.target.value = '';
        }}
      />

      {/* LEFT: Transition Composition Stack & Preset Library */}
      <aside className="w-[286px] shrink-0 h-full min-h-0 studio-panel rounded-xl flex flex-col overflow-hidden">
        <div className="h-9 px-2 border-b border-[#303740] flex items-center justify-between gap-1 shrink-0">
          <div className="flex items-center gap-1 flex-1">
            <button
              type="button"
              data-testid="transition-left-tab-stack"
              onClick={() => setLeftPaneMode('stack')}
              className={`flex-1 h-6 rounded-md text-[10px] font-medium cursor-pointer transition-colors ${
                leftPaneMode === 'stack'
                  ? 'bg-[#8298B0]/30 text-[#F0F2F5] border border-[#303740]'
                  : 'text-[#AAB1BA] hover:text-white'
              }`}
            >
              Composition Stack
            </button>
            <button
              type="button"
              data-testid="transition-left-tab-library"
              onClick={() => setLeftPaneMode('library')}
              className={`flex-1 h-6 rounded-md text-[10px] font-medium cursor-pointer transition-colors ${
                leftPaneMode === 'library'
                  ? 'bg-[#8298B0]/30 text-[#F0F2F5] border border-[#303740]'
                  : 'text-[#AAB1BA] hover:text-white'
              }`}
            >
              Presets
            </button>
          </div>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            title="Import Transition Preset JSON"
            className="h-6 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10px] text-[#AAB1BA] hover:text-white flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Upload className="w-3 h-3" />
          </button>
        </div>

        {leftPaneMode === 'stack' ? (
          <div className="flex-1 min-h-0 p-2.5 overflow-hidden">
            <TransitionCompositionStack config={config} onChangeConfig={setConfig} />
          </div>
        ) : (
        <>
        <div className="p-2 border-b border-[#303740] space-y-1.5 shrink-0">
          <div className="relative">
            <Search className="w-3 h-3 text-[#737D88] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search transitions…"
              className="w-full h-7 pl-6 pr-2 rounded-md bg-[#111316] border border-[#262A31] text-[10.5px] text-[#F0F2F5] focus:outline-none focus:border-[#8298B0]"
            />
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                ['all', `All (${userPresets.length + BUILTIN_TRANSITION_PRESETS.length})`],
                ['user', `Mine (${userPresets.length})`],
                ['builtin', 'Built-In'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setLibraryFilter(id)}
                className={`h-6 rounded-md text-[10px] font-medium cursor-pointer transition-colors ${
                  libraryFilter === id
                    ? 'graphite-btn-active font-semibold'
                    : 'bg-[#15181D] text-[#AAB1BA] border border-[#262A31] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
          {allLibraryPresets.map((preset) => (
            <div
              key={preset.id}
              className="rounded-lg bg-[#15181D]/80 border border-[#262A31] hover:border-white/25 p-2 space-y-1 transition-colors"
            >
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setConfig({
                      ...DEFAULT_CONFIG,
                      ...preset.config,
                      bezierPoints: preset.config.bezierPoints ?? DEFAULT_CONFIG.bezierPoints,
                      customRecipe: { ...DEFAULT_RECIPE, ...(preset.config.customRecipe ?? {}) },
                    });
                    setPresetName(preset.name);
                    setPresetCategory(preset.category ?? 'Custom');
                  }}
                  className="text-left min-w-0 flex-1 cursor-pointer"
                >
                  <p className="text-[11px] font-medium text-[#F0F2F5] truncate">{preset.name}</p>
                  <p className="text-[9.5px] text-[#737D88] truncate">
                    {preset.config.type} · {preset.config.durationFrames}f · {preset.builtIn ? 'Built-In' : 'Custom'}
                  </p>
                </button>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const dup = creativeLibrary.saveTransitionPreset({
                        id: `trp-dup-${Date.now().toString(36)}`,
                        name: `${preset.name} Copy`,
                        category: 'Custom',
                        config: { ...preset.config },
                        createdAt: Date.now(),
                      });
                      showNotice(`Duplicated as "${dup.name}".`);
                    }}
                    title="Duplicate to My Transitions"
                    className="w-5 h-5 rounded flex items-center justify-center text-[#737D88] hover:text-white hover:bg-[#272D34] cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                  {!preset.builtIn && (
                    <button
                      type="button"
                      onClick={() => {
                        creativeLibrary.deleteTransitionPreset(preset.id);
                        showNotice(`Deleted "${preset.name}".`);
                      }}
                      title="Delete Preset"
                      className="w-5 h-5 rounded flex items-center justify-center text-[#737D88] hover:text-red-300 hover:bg-red-500/15 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
        </>
        )}
      </aside>

      {/* CENTER: Live Two-Source A->B Canvas Preview + Bezier Curve & Save Bar */}
      <div className="flex-1 min-w-0 flex flex-col gap-2 overflow-hidden">
        <section className="flex-1 min-h-0 studio-panel rounded-xl flex flex-col overflow-hidden">
          <div className="h-9 px-3 border-b border-[#303740] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-[#AAB1BA] shrink-0" />
              <span className="text-[11px] font-semibold text-[#F0F2F5] truncate">
                Transition Preview · A → B ({Math.round(Math.max(0, Math.min(1, progress)) * 100)}%)
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setSwapSources((s) => !s)}
                className="h-6 px-2 rounded bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10px] text-[#AAB1BA] hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeftRight className="w-3 h-3" />
                <span>Swap A/B</span>
              </button>
              <button
                type="button"
                onClick={() => setConfig({ ...DEFAULT_CONFIG, customRecipe: { ...DEFAULT_RECIPE } })}
                className="h-6 px-2 rounded bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10px] text-[#AAB1BA] hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 bg-[#0D0F12] flex items-center justify-center p-3 relative overflow-hidden">
            <canvas
              ref={previewCanvasRef}
              data-testid="transition-preview-canvas"
              width={PREVIEW_W}
              height={PREVIEW_H}
              className="max-h-full max-w-full rounded-lg border border-[#303740] bg-black shadow-2xl"
              style={{ aspectRatio: '16 / 9' }}
            />
            {notice && (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg bg-[#111316]/95 border border-white/25 text-[11px] text-[#F0F2F5] flex items-center gap-2 shadow-xl">
                <Check className="w-3.5 h-3.5 text-[#F0F2F5]" />
                <span>{notice}</span>
                {onSwitchToEdit && (
                  <button
                    type="button"
                    onClick={onSwitchToEdit}
                    className="underline font-semibold text-white cursor-pointer"
                  >
                    Go to Edit
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Transport Scrubber + Apply Actions */}
          <div className="h-11 px-3 border-t border-[#303740] flex items-center justify-between gap-3 shrink-0 bg-[#141619]">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                aria-label={playing ? 'Pause transition preview' : 'Play transition preview'}
                className="w-7 h-7 rounded-full glass-action-btn text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                {playing ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
              </button>
              <input
                type="range"
                aria-label="Transition progress scrub"
                min={0}
                max={1}
                step={0.01}
                value={Math.max(0, Math.min(1, progress))}
                onChange={(e) => {
                  setPlaying(false);
                  setProgress(parseFloat(e.target.value));
                }}
                className="lookout-slider flex-1"
              />
              <span className="text-[10px] font-mono tabular-nums text-[#AAB1BA] w-10 text-right shrink-0">
                {Math.round(Math.max(0, Math.min(1, progress)) * 100)}%
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={!selectedClip}
                onClick={() => {
                  onApplyTransitionToClip('in', { ...config });
                  showNotice(`Applied "${presetName}" to ${selectedClip?.name ?? 'clip'} In.`);
                }}
                className="h-7 px-2.5 rounded-md bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10.5px] font-medium text-[#F0F2F5] cursor-pointer disabled:opacity-40"
              >
                Apply In
              </button>
              <button
                type="button"
                disabled={!selectedClip}
                onClick={() => {
                  onApplyTransitionToClip('out', { ...config });
                  showNotice(`Applied "${presetName}" to ${selectedClip?.name ?? 'clip'} Out.`);
                }}
                className="h-7 px-2.5 rounded-md bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10.5px] font-medium text-[#F0F2F5] cursor-pointer disabled:opacity-40"
              >
                Apply Out
              </button>
            </div>
          </div>
        </section>

        {/* BOTTOM STRIP: Interactive Cubic-Bezier Easing Editor + Save to Personal Library */}
        <section className="h-[196px] shrink-0 studio-panel rounded-xl grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] divide-y lg:divide-y-0 lg:divide-x divide-[#303740] overflow-hidden">
          {/* Interactive Cubic-Bezier Curve */}
          <div className="p-2.5 flex flex-col gap-2 min-h-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold text-[#F0F2F5]">
                Timing &amp; Cubic-Bezier Easing
              </span>
              <span className="text-[9.5px] font-mono text-[#737D88]">
                ({bezierPts.map((n) => n.toFixed(2)).join(', ')})
              </span>
            </div>
            <div className="flex-1 min-h-0 flex gap-2.5 items-center">
              <svg
                ref={bezierSvgRef}
                viewBox="0 0 200 120"
                className="w-[200px] h-[120px] shrink-0 rounded-lg bg-[#101216] border border-[#262A31] select-none touch-none"
              >
                <line x1="12" y1="108" x2="188" y2="12" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
                <rect x="12" y="12" width="176" height="96" fill="none" stroke="rgba(255,255,255,0.1)" />
                <line
                  x1="12"
                  y1="108"
                  x2={12 + bezierPts[0] * 176}
                  y2={12 + (1 - bezierPts[1]) * 96}
                  stroke="#8298B0"
                  strokeWidth="1"
                  strokeOpacity="0.7"
                />
                <line
                  x1="188"
                  y1="12"
                  x2={12 + bezierPts[2] * 176}
                  y2={12 + (1 - bezierPts[3]) * 96}
                  stroke="#8298B0"
                  strokeWidth="1"
                  strokeOpacity="0.7"
                />
                <path d={bezierCurvePath} fill="none" stroke="#F0F2F5" strokeWidth="2" strokeLinecap="round" />
                <circle
                  cx={12 + bezierPts[0] * 176}
                  cy={12 + (1 - bezierPts[1]) * 96}
                  r="5"
                  fill="#F0F2F5"
                  stroke="#101216"
                  strokeWidth="1.5"
                  className="cursor-grab"
                  onPointerDown={() => setDraggingHandle('p1')}
                />
                <circle
                  cx={12 + bezierPts[2] * 176}
                  cy={12 + (1 - bezierPts[3]) * 96}
                  r="5"
                  fill="#8298B0"
                  stroke="#101216"
                  strokeWidth="1.5"
                  className="cursor-grab"
                  onPointerDown={() => setDraggingHandle('p2')}
                />
              </svg>

              <div className="flex-1 grid grid-cols-2 gap-1">
                {BEZIER_PRESETS.map((bp) => (
                  <button
                    key={bp.label}
                    type="button"
                    onClick={() => patchConfig({ easing: bp.easing, bezierPoints: bp.points })}
                    className={`h-7 px-2 rounded-md text-[10px] font-medium cursor-pointer transition-colors ${
                      config.easing === bp.easing &&
                      bezierPts[0] === bp.points[0] &&
                      bezierPts[2] === bp.points[2]
                        ? 'graphite-btn-active font-semibold'
                        : 'bg-[#15181D] text-[#AAB1BA] border border-[#262A31] hover:text-white'
                    }`}
                  >
                    {bp.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Save Custom Transition to Personal Library */}
          <div className="p-2.5 flex flex-col justify-between gap-2">
            <div className="space-y-1.5">
              <span className="text-[10.5px] font-semibold text-[#F0F2F5] block">
                Save to Personal Transition Library
              </span>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  data-testid="transition-preset-name-input"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Transition name…"
                  className="flex-1 h-7 px-2 rounded-md bg-[#111316] border border-[#262A31] text-[11px] text-[#F0F2F5] focus:outline-none focus:border-[#8298B0]"
                />
                <select
                  value={presetCategory}
                  onChange={(e) => setPresetCategory(e.target.value as TransitionCategory)}
                  className="h-7 px-2 rounded-md bg-[#111316] border border-[#262A31] text-[10.5px] text-[#F0F2F5]"
                >
                  <option value="Custom">Custom</option>
                  <option value="Cinematic">Cinematic</option>
                  <option value="Motion">Motion</option>
                  <option value="Light">Light</option>
                  <option value="Glitch">Glitch</option>
                  <option value="Stylized">Stylized</option>
                </select>
              </div>
              <p className="text-[10px] text-[#737D88] leading-snug">
                Saved transitions immediately appear in Edit → Transitions and can be dragged onto any clip cut.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="save-custom-transition-btn"
                onClick={handleSaveToLibrary}
                className="flex-1 h-8 rounded-lg glass-action-btn text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Custom Transition</span>
              </button>
              <button
                type="button"
                onClick={handleExportPresetJson}
                title="Export Transition Preset JSON"
                className="h-8 px-2.5 rounded-lg bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10.5px] text-[#AAB1BA] hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>JSON</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* RIGHT: Base Transition Type & Layered Custom Recipe Controls */}
      <aside className="w-[316px] shrink-0 h-full min-h-0 studio-panel-dense rounded-xl flex flex-col overflow-hidden">
        <div className="h-9 px-3 border-b border-[#303740] flex items-center justify-between shrink-0">
          <span className="text-[11px] font-semibold text-[#F0F2F5]">Transition Architecture</span>
          <span className="text-[10px] font-mono text-[#737D88]">{config.durationFrames}f</span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          <div className="space-y-1.5">
            <span className="text-[10px] font-semibold text-[#AAB1BA] uppercase tracking-wider">Base Engine</span>
            <div className="flex flex-wrap gap-1">
              {TRANSITION_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setTypeCategory(cat)}
                  className={`h-5 px-2 rounded text-[9.5px] cursor-pointer ${
                    typeCategory === cat
                      ? 'graphite-btn-active font-semibold'
                      : 'bg-[#15181D] text-[#AAB1BA] border border-[#262A31] hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
            <select
              aria-label="Base transition type"
              value={config.type}
              onChange={(e) => patchConfig({ type: e.target.value as TransitionType })}
              className="w-full h-7 px-2 rounded-md bg-[#101216] border border-[#303740] text-[11px] text-[#F0F2F5]"
            >
              {filteredCatalog.map((t) => (
                <option key={t.type} value={t.type} className="bg-[#1B1F25]">
                  {t.label} ({t.category})
                </option>
              ))}
            </select>
          </div>

          <PrecisionSlider
            label="Duration"
            value={config.durationFrames}
            min={4}
            max={120}
            step={1}
            defaultValue={24}
            unit="f"
            onChange={(durationFrames) => patchConfig({ durationFrames })}
          />

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-[10px] text-[#AAB1BA]">
              <span>Direction</span>
              <select
                value={config.direction ?? 'left'}
                onChange={(e) => patchConfig({ direction: e.target.value as TransitionDirection })}
                className="w-full h-7 px-1.5 rounded-md bg-[#101216] border border-[#303740] text-[10.5px] text-[#F0F2F5] capitalize"
              >
                <option value="left">Left</option>
                <option value="right">Right</option>
                <option value="up">Up</option>
                <option value="down">Down</option>
                <option value="in">In</option>
                <option value="out">Out</option>
              </select>
            </label>
            <label className="space-y-1 text-[10px] text-[#AAB1BA]">
              <span>Mask Shape</span>
              <select
                value={config.maskShape ?? 'circle'}
                onChange={(e) =>
                  patchConfig({ maskShape: e.target.value as NonNullable<TransitionConfig['maskShape']> })
                }
                className="w-full h-7 px-1.5 rounded-md bg-[#101216] border border-[#303740] text-[10.5px] text-[#F0F2F5] capitalize"
              >
                <option value="none">None</option>
                <option value="circle">Circle</option>
                <option value="diamond">Diamond</option>
                <option value="bar">Bar</option>
                <option value="iris">Iris</option>
              </select>
            </label>
          </div>

          <PrecisionSlider
            label="Intensity"
            value={config.intensity ?? 0.75}
            min={0}
            max={2}
            step={0.02}
            defaultValue={0.75}
            onChange={(intensity) => patchConfig({ intensity })}
          />
          <PrecisionSlider
            label="Feather / Softness"
            value={config.feather}
            min={0}
            max={0.5}
            step={0.01}
            defaultValue={0.25}
            onChange={(feather) => patchConfig({ feather })}
          />
          <PrecisionSlider
            label="Angle"
            value={config.angle}
            min={-180}
            max={180}
            step={1}
            defaultValue={0}
            unit="°"
            onChange={(angle) => patchConfig({ angle })}
          />
          <PrecisionSlider
            label="Scale Factor"
            value={config.scale ?? 1}
            min={0.5}
            max={2.5}
            step={0.05}
            defaultValue={1}
            unit="×"
            onChange={(scale) => patchConfig({ scale })}
          />

          {/* Layered Custom Transition FX Recipe */}
          <div className="pt-2.5 border-t border-[#303740] space-y-2.5">
            <span className="text-[10px] font-semibold text-[#AAB1BA] uppercase tracking-wider block">
              Layered Custom FX Recipe
            </span>
            <PrecisionSlider
              label="Directional Motion Blur"
              value={recipe.motionBlur ?? 0}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.25}
              onChange={(motionBlur) => patchRecipe({ motionBlur })}
            />
            <label className="space-y-1 text-[10px] text-[#AAB1BA] block">
              <span>Distortion Layer</span>
              <select
                value={recipe.distortionMode ?? 'none'}
                onChange={(e) =>
                  patchRecipe({ distortionMode: e.target.value as CustomTransitionRecipe['distortionMode'] })
                }
                className="w-full h-7 px-2 rounded-md bg-[#101216] border border-[#303740] text-[10.5px] text-[#F0F2F5]"
              >
                <option value="none">None</option>
                <option value="lens">Optic Lens Warp</option>
                <option value="wave">Liquid Wave</option>
                <option value="ripple">Ripple</option>
                <option value="glitch">Digital Glitch</option>
                <option value="rgb-split">Chromatic RGB Split</option>
              </select>
            </label>
            {(recipe.distortionMode ?? 'none') !== 'none' && (
              <PrecisionSlider
                label="Distortion Amount"
                value={recipe.distortionAmount ?? 0}
                min={0}
                max={1}
                step={0.02}
                defaultValue={0.4}
                onChange={(distortionAmount) => patchRecipe({ distortionAmount })}
              />
            )}
            <PrecisionSlider
              label="Light Flash Peak"
              value={recipe.lightFlash ?? 0}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(lightFlash) => patchRecipe({ lightFlash })}
            />
            {(recipe.lightFlash ?? 0) > 0.01 && (
              <label className="flex items-center justify-between text-[10px] text-[#AAB1BA]">
                <span>Flash Colour</span>
                <input
                  type="color"
                  value={recipe.lightFlashColor ?? recipe.lightColor ?? '#f8fafc'}
                  onChange={(e) => patchRecipe({ lightFlashColor: e.target.value, lightColor: e.target.value })}
                  className="w-8 h-5 rounded border border-[#303740] bg-transparent cursor-pointer"
                />
              </label>
            )}
            <PrecisionSlider
              label="Particle Burst"
              value={recipe.particleBurst ?? 0}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(particleBurst) => patchRecipe({ particleBurst })}
            />
            {(recipe.particleBurst ?? 0) > 0.01 && (
              <PrecisionSlider
                label="Particle Seed"
                value={recipe.particleSeed ?? 42}
                min={1}
                max={999}
                step={1}
                defaultValue={42}
                onChange={(particleSeed) => patchRecipe({ particleSeed })}
              />
            )}
            <PrecisionSlider
              label="Colour Hue Shift"
              value={recipe.colorShiftHue ?? 0}
              min={-180}
              max={180}
              step={1}
              defaultValue={0}
              unit="°"
              onChange={(colorShiftHue) => patchRecipe({ colorShiftHue })}
            />
            <PrecisionSlider
              label="Exposure Peak"
              value={recipe.exposurePeak ?? 0}
              min={-1}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(exposurePeak) => patchRecipe({ exposurePeak })}
            />
          </div>
        </div>
      </aside>
    </div>
  );
});
