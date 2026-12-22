import { memo, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Brush,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Diamond,
  Eraser,
  Eye,
  EyeOff,
  FastForward,
  Layers,
  Lock,
  Merge,
  Minus,
  MousePointer2,
  PenTool,
  Plus,
  Rewind,
  RotateCcw,
  Save,
  Scissors,
  Shapes,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  buildAutoMaskLayer,
  convertAutoMatteToBezierPath,
  runAutoMaskAsync,
} from '../engine/autoMaskEngine';
import {
  BUILTIN_BRUSH_PRESETS,
  createDrawingLayer,
  isPigmentBrushTool,
  loadCustomBrushPresets,
  mergeDrawingLayerDown,
  parseImportedBrushPresets,
  saveCustomBrushPresets,
} from '../engine/drawingEngine';
import {
  addContourPoint,
  autoSmoothMaskPath,
  convertMaskPointType,
  correctTrackedMaskAtFrame,
  createMaskLayer,
  insertPointOnBezierSegment,
  joinMaskPaths,
  propagateRotoMaskFramesAsync,
  propagateRotoMaskFramesOpticalFlow,
  removeContourPoint,
  smoothContourPoints,
  toggleMaskPathClosed,
  trackRotoMaskAcrossFramesAsync,
  updateMaskAtFrame,
  upsertMaskKeyframe,
} from '../engine/maskRotoEngine';
import {
  convertMaskLayerToShape,
  convertShapeToMaskLayer,
  createVectorShape,
  upsertVectorShapeKeyframe,
} from '../engine/shapesEngine';
import type {
  AutoMaskMode,
  BlendMode,
  BrushPreset,
  BrushTextureType,
  CanvasConfig,
  Clip,
  ClipMaskLayer,
  ClipMaskShape,
  DrawingLayer,
  MaskBooleanOp,
  MaskFeatherProfile,
  MaskHandleMode,
  MaskTemporalEasing,
  PaintToolType,
  MaskViewerPreviewMode,
  ShapeBooleanOp,
  StrokeAlignMode,
  TransformProps,
  VectorShapeLayer,
  VectorShapeType,
} from '../engine/types';
import { UnifiedActionStrip } from './LiquidGlassSelector';
import { PrecisionSlider, RotaryKnob, ScrubNumberField, TactileToggle } from './PrecisionControl';

export type MaskInteractionMode =
  | 'select'
  | 'pen'
  | 'convert'
  | 'freehand'
  | 'auto-seed'
  | 'roto-brush-add'
  | 'roto-brush-sub';

export interface PaintToolSettings {
  tool: PaintToolType;
  color: string;
  size: number;
  hardness: number;
  opacity: number;
  flow: number;
  spacing: number;
  density: number;
  smoothing: number;
  stabilisation: number;
  pressureSensitive: boolean;
  tiltSensitive: boolean;
  angle: number;
  roundness: number;
  scatter: number;
  rotation: number;
  texture: BrushTextureType;
  blendMode: BlendMode;
  activeLayerId: string | null;
  selectStrokeMode: boolean;
  cloneOffsetX: number;
  cloneOffsetY: number;
}

export const DEFAULT_PAINT_SETTINGS: PaintToolSettings = {
  tool: 'standard',
  color: '#f5f5f5',
  size: 26,
  hardness: 0.68,
  opacity: 0.92,
  flow: 0.85,
  spacing: 0.22,
  density: 1,
  smoothing: 0.28,
  stabilisation: 0.15,
  pressureSensitive: true,
  tiltSensitive: false,
  angle: 0,
  roundness: 1,
  scatter: 0,
  rotation: 0,
  texture: 'none',
  blendMode: 'normal',
  activeLayerId: null,
  selectStrokeMode: false,
  cloneOffsetX: -0.1,
  cloneOffsetY: 0,
};

interface EditCreativeInspectorProps {
  mode: 'crop' | 'mask' | 'roto' | 'shapes' | 'draw';
  clip: Clip;
  localFrame: number;
  selectedMaskId: string | null;
  onSelectMaskId: (id: string | null) => void;
  selectedShapeId: string | null;
  onSelectShapeId: (id: string | null) => void;
  onUpdateClip: (clipId: string, updater: (clip: Clip) => Clip) => void;
  canvas?: CanvasConfig;
  onUpdateCanvas?: (patch: Partial<CanvasConfig>) => void;
  freehandDrawActive?: boolean;
  onToggleFreehandDraw?: (active?: boolean) => void;
  maskInteractionMode?: MaskInteractionMode;
  onChangeMaskInteractionMode?: (mode: MaskInteractionMode) => void;
  selectedMaskPointIdx?: number | null;
  onSelectMaskPointIdx?: (idx: number | null) => void;
  autoMaskSeedPoint?: { x: number; y: number } | null;
  onCaptureProgramFrame?: () => { data: Uint8ClampedArray; width: number; height: number } | null;
  onSampleClipFrame?: (clipLocalFrame: number) => Promise<{ data: Uint8ClampedArray; width: number; height: number } | null>;
  onSeekClipLocalFrame?: (clipLocalFrame: number) => void;
  paintSettings?: PaintToolSettings;
  onChangePaintSettings?: (patch: Partial<PaintToolSettings>) => void;
  selectedStrokeId?: string | null;
  onSelectStrokeId?: (id: string | null) => void;
  maskViewerPreviewMode?: MaskViewerPreviewMode;
  onChangeMaskViewerPreviewMode?: (mode: MaskViewerPreviewMode) => void;
  maskOverlayColor?: string;
  onChangeMaskOverlayColor?: (color: string) => void;
  maskOverlayOpacity?: number;
  onChangeMaskOverlayOpacity?: (opacity: number) => void;
  showShapeAnchor?: boolean;
  onToggleShapeAnchor?: () => void;
  onCreateShapeLayer?: (shapeType: VectorShapeType) => void;
}

const MASK_SHAPES: { id: ClipMaskShape; label: string }[] = [
  { id: 'bezier', label: 'Pen Path' },
  { id: 'b-spline', label: 'B-Spline' },
  { id: 'rectangle', label: 'Rect' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'freehand', label: 'Freehand' },
  { id: 'linear-gradient', label: 'Gradient' },
];

const MASK_BOOL_OPS: { id: MaskBooleanOp; label: string }[] = [
  { id: 'add', label: 'Add' },
  { id: 'subtract', label: 'Sub' },
  { id: 'intersect', label: 'Intersect' },
  { id: 'difference', label: 'Diff' },
  { id: 'union', label: 'Union' },
  { id: 'replace', label: 'Replace' },
];

const AUTO_MASK_MODES: { id: AutoMaskMode; label: string }[] = [
  { id: 'subject', label: 'Subject' },
  { id: 'alpha', label: 'Alpha PNG' },
  { id: 'text', label: 'Text' },
  { id: 'color', label: 'Colour' },
  { id: 'background', label: 'Background' },
  { id: 'edge', label: 'Edge' },
  { id: 'similar', label: 'Similar' },
];

const MASK_VIEWER_PREVIEW_MODES: { id: MaskViewerPreviewMode; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'matte', label: 'Matte' },
  { id: 'alpha', label: 'Alpha' },
  { id: 'disabled', label: 'Off' },
];

const CROP_PRESETS: { id: NonNullable<TransformProps['cropAspectPreset']>; label: string; ratio: number | null }[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '2.39:1', label: '2.39:1', ratio: 2.39 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: 'custom', label: 'Custom', ratio: null },
];

const DRAWING_BRUSH_TOOLS: { id: PaintToolType; label: string }[] = [
  { id: 'standard', label: 'Standard' },
  { id: 'hard-brush', label: 'Hard' },
  { id: 'soft-brush', label: 'Soft' },
  { id: 'pencil', label: 'Pencil' },
  { id: 'ink-pen', label: 'Ink Pen' },
  { id: 'calligraphy', label: 'Callig.' },
  { id: 'airbrush', label: 'Airbrush' },
  { id: 'marker', label: 'Marker' },
  { id: 'line-draw', label: 'Line' },
  { id: 'arrow-draw', label: 'Arrow' },
];

const RETOUCH_TOOLS: { id: PaintToolType; label: string }[] = [
  { id: 'eraser', label: 'Eraser' },
  { id: 'clone', label: 'Clone' },
  { id: 'smudge', label: 'Smudge' },
  { id: 'heal', label: 'Heal' },
  { id: 'blur', label: 'Blur' },
  { id: 'sharpen', label: 'Sharpen' },
  { id: 'dodge', label: 'Dodge' },
  { id: 'burn', label: 'Burn' },
];

const BRUSH_TEXTURES: { id: BrushTextureType; label: string }[] = [
  { id: 'none', label: 'Smooth (None)' },
  { id: 'grain', label: 'Paper Grain' },
  { id: 'charcoal', label: 'Charcoal' },
  { id: 'canvas', label: 'Canvas Weave' },
  { id: 'stipple', label: 'Stipple Spray' },
  { id: 'watercolor', label: 'Watercolour' },
];

const VECTOR_SHAPE_OPTIONS: { id: VectorShapeType; label: string }[] = [
  { id: 'rectangle', label: 'Rect' },
  { id: 'rounded-rect', label: 'Rounded' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'circle', label: 'Circle' },
  { id: 'line', label: 'Line' },
  { id: 'arrow', label: 'Arrow' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'star', label: 'Star' },
  { id: 'bezier', label: 'Bezier' },
  { id: 'freehand', label: 'Freehand' },
];

const SHAPE_BLEND_MODES: BlendMode[] = [
  'normal',
  'screen',
  'multiply',
  'overlay',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
  'additive',
];

export const EditCreativeInspector = memo(function EditCreativeInspector({
  mode,
  clip,
  localFrame,
  selectedMaskId,
  onSelectMaskId,
  selectedShapeId,
  onSelectShapeId,
  onUpdateClip,
  canvas,
  onUpdateCanvas,
  freehandDrawActive = false,
  onToggleFreehandDraw,
  maskInteractionMode = 'select',
  onChangeMaskInteractionMode,
  selectedMaskPointIdx = null,
  onSelectMaskPointIdx,
  autoMaskSeedPoint = null,
  onCaptureProgramFrame,
  onSampleClipFrame,
  onSeekClipLocalFrame,
  paintSettings = DEFAULT_PAINT_SETTINGS,
  onChangePaintSettings,
  selectedStrokeId = null,
  onSelectStrokeId,
  maskViewerPreviewMode = 'normal',
  onChangeMaskViewerPreviewMode,
  maskOverlayColor = '#8298B0',
  onChangeMaskOverlayColor,
  maskOverlayOpacity = 0.26,
  onChangeMaskOverlayOpacity,
  showShapeAnchor = false,
  onToggleShapeAnchor,
  onCreateShapeLayer,
}: EditCreativeInspectorProps) {
  const masks = clip.masks ?? [];
  const shapes = clip.shapes ?? [];
  const paintStrokes = clip.paintStrokes ?? [];
  const drawingLayers = clip.drawingLayers ?? [];

  const [rotoProgress, setRotoProgress] = useState<{ completed: number; total: number; confidence?: number } | null>(null);
  const [rotoPausedState, setRotoPausedState] = useState<{
    maskId: string;
    direction: 'forward' | 'backward';
    remainingFrames: number;
    pausedAtFrame: number;
  } | null>(null);
  const rotoAbortRef = useRef<AbortController | null>(null);
  const rotoPauseRef = useRef<boolean>(false);

  // Auto-Masking local controls & async progress
  const [autoMode, setAutoMode] = useState<AutoMaskMode>('subject');
  const [autoTolerance, setAutoTolerance] = useState(0.28);
  const [autoSmooth, setAutoSmooth] = useState(0.25);
  const [autoExpand, setAutoExpand] = useState(0);
  const [autoFeather, setAutoFeather] = useState(0.02);
  const [autoRemoveIslands, setAutoRemoveIslands] = useState(true);
  const [autoProgress, setAutoProgress] = useState<number | null>(null);
  const [autoStatusNote, setAutoStatusNote] = useState<string | null>(null);
  const autoAbortRef = useRef<AbortController | null>(null);

  // Custom Brush Presets
  const [customPresets, setCustomPresets] = useState<BrushPreset[]>(() => loadCustomBrushPresets());
  const [newPresetName, setNewPresetName] = useState('');
  const [savingPresetMode, setSavingPresetMode] = useState(false);
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(null);
  const [renamePresetDraft, setRenamePresetDraft] = useState('');
  const [renamingRotoId, setRenamingRotoId] = useState<string | null>(null);
  const [renameRotoDraft, setRenameRotoDraft] = useState('');
  const presetFileInputRef = useRef<HTMLInputElement | null>(null);

  // Sync freehand boolean & maskInteractionMode cleanly
  const effectiveMaskMode: MaskInteractionMode = freehandDrawActive ? 'freehand' : maskInteractionMode;
  const setMaskMode = (next: MaskInteractionMode) => {
    onChangeMaskInteractionMode?.(next);
    if (next === 'freehand') {
      onToggleFreehandDraw?.(true);
    } else if (freehandDrawActive) {
      onToggleFreehandDraw?.(false);
    }
  };

  useEffect(() => {
    return () => {
      rotoAbortRef.current?.abort();
      autoAbortRef.current?.abort();
    };
  }, []);

  const updateMask = (maskId: string, updater: (m: ClipMaskLayer) => ClipMaskLayer) => {
    onUpdateClip(clip.id, (c) => ({
      ...c,
      masks: (c.masks ?? []).map((m) => (m.id === maskId ? updater(m) : m)),
    }));
  };

  const updateShape = (shapeId: string, updater: (s: VectorShapeLayer) => VectorShapeLayer) => {
    onUpdateClip(clip.id, (c) => ({
      ...c,
      shapes: (c.shapes ?? []).map((s) => (s.id === shapeId ? updater(s) : s)),
    }));
  };

  const moveMaskOrder = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= masks.length) return;
    onUpdateClip(clip.id, (c) => {
      const next = [...(c.masks ?? [])];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return { ...c, masks: next };
    });
  };

  const jumpMaskKeyframe = (mask: ClipMaskLayer, dir: 'prev' | 'next') => {
    const frames = (mask.keyframes ?? []).map((k) => k.frame).sort((a, b) => a - b);
    if (frames.length === 0 || !onSeekClipLocalFrame) return;
    if (dir === 'prev') {
      const prev = [...frames].reverse().find((f) => f < localFrame);
      if (prev !== undefined) onSeekClipLocalFrame(prev);
    } else {
      const next = frames.find((f) => f > localFrame);
      if (next !== undefined) onSeekClipLocalFrame(next);
    }
  };

  const runAsyncRotoPropagate = async (
    mask: ClipMaskLayer,
    direction: 'forward' | 'backward',
    frames: number,
    startFrameOverride?: number
  ) => {
    rotoAbortRef.current?.abort();
    const controller = new AbortController();
    rotoAbortRef.current = controller;
    rotoPauseRef.current = false;
    setRotoPausedState(null);
    const startAt = startFrameOverride ?? localFrame;
    setRotoProgress({ completed: 0, total: frames, confidence: 1 });
    try {
      if (onSampleClipFrame) {
        const trackMode = mask.trackingMode ?? 'optical-flow';
        if (trackMode === 'planar') {
          const step = direction === 'forward' ? 1 : -1;
          const sampled: Array<{ frame: number; data: Uint8ClampedArray; width: number; height: number }> = [];
          for (let i = 0; i <= frames; i++) {
            if (controller.signal.aborted) break;
            if (rotoPauseRef.current) {
              const pausedFrame = Math.max(0, Math.min(Math.max(0, clip.durationFrames - 1), startAt + Math.max(0, i - 1) * step));
              setRotoPausedState({
                maskId: mask.id,
                direction,
                remainingFrames: Math.max(1, frames - Math.max(0, i - 1)),
                pausedAtFrame: pausedFrame,
              });
              break;
            }
            const targetF = Math.max(0, Math.min(Math.max(0, clip.durationFrames - 1), startAt + i * step));
            if (sampled.some((s) => s.frame === targetF)) continue;
            const buf = await onSampleClipFrame(targetF);
            if (buf) sampled.push({ frame: targetF, ...buf });
            setRotoProgress({ completed: i, total: frames, confidence: 0.9 });
          }
          if (sampled.length >= 2 && !controller.signal.aborted) {
            const res = propagateRotoMaskFramesOpticalFlow(
              mask,
              startAt,
              direction,
              sampled,
              Math.max(0, clip.durationFrames - 1),
              trackMode
            );
            if (res.trackedFrames > 0) {
              updateMask(mask.id, () => res.layer);
            }
          }
        } else {
          const res = await trackRotoMaskAcrossFramesAsync(
            mask,
            startAt,
            direction,
            frames,
            Math.max(0, clip.durationFrames - 1),
            onSampleClipFrame,
            {
              signal: controller.signal,
              isPaused: () => rotoPauseRef.current,
              refineContourVertices: trackMode === 'optical-flow',
              onProgress: (completed, total, confidence) => setRotoProgress({ completed, total, confidence }),
            }
          );
          if (res.completedFrames > 0 || res.lostAtFrame !== null) {
            updateMask(mask.id, () => res.layer);
          }
          if (res.paused && res.pausedAtFrame !== null) {
            setRotoPausedState({
              maskId: mask.id,
              direction,
              remainingFrames: Math.max(1, frames - res.completedFrames),
              pausedAtFrame: res.pausedAtFrame,
            });
            onSeekClipLocalFrame?.(res.pausedAtFrame);
          }
        }
      } else {
        const res = await propagateRotoMaskFramesAsync(
          mask,
          startAt,
          direction,
          frames,
          clip.durationFrames,
          {
            chunkSize: 6,
            signal: controller.signal,
            onProgress: (completed, total) => setRotoProgress({ completed, total }),
          }
        );
        if (res.completedFrames > 0) {
          updateMask(mask.id, () => res.layer);
        }
      }
    } finally {
      if (rotoAbortRef.current === controller) {
        rotoAbortRef.current = null;
      }
      setRotoProgress(null);
    }
  };

  const runIntelligentAutoMask = async (
    overrideMode?: AutoMaskMode,
    selectedRegionId?: string | null,
    targetExistingMaskId?: string | null,
    isRoto = false
  ) => {
    const modeToRun = overrideMode ?? autoMode;
    autoAbortRef.current?.abort();
    const controller = new AbortController();
    autoAbortRef.current = controller;
    setAutoProgress(0.05);
    setAutoStatusNote(null);

    try {
      const captured = onCaptureProgramFrame?.() ?? null;
      let width = captured?.width ?? 160;
      let height = captured?.height ?? 90;
      let data = captured?.data;

      // Fallback synthetic frame sample when canvas has not yet mounted in headless context
      if (!data || width <= 0 || height <= 0) {
        width = 160;
        height = 90;
        data = new Uint8ClampedArray(width * height * 4);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const dx = (x / width - 0.5) * 2;
            const dy = (y / height - 0.5) * 2;
            const inside = dx * dx + dy * dy < 0.36;
            const p = (y * width + x) * 4;
            data[p] = inside ? 215 : 18;
            data[p + 1] = inside ? 215 : 18;
            data[p + 2] = inside ? 215 : 18;
            data[p + 3] = 255;
          }
        }
      }

      const result = await runAutoMaskAsync(data, width, height, {
        mode: modeToRun,
        tolerance: autoTolerance,
        smooth: autoSmooth,
        expandPx: Math.round(autoExpand * 6),
        featherPx: Math.round(autoFeather * 12),
        removeIslands: autoRemoveIslands ? 0.5 : 0,
        seedX: autoMaskSeedPoint?.x ?? 0.5,
        seedY: autoMaskSeedPoint?.y ?? 0.5,
        selectedRegionId: selectedRegionId ?? null,
        signal: controller.signal,
        onProgress: (p: number) => setAutoProgress(p),
      });

      if (result.cancelled) {
        setAutoStatusNote('Auto-mask cancelled.');
        return;
      }

      setAutoStatusNote(result.engineNote);

      const built = buildAutoMaskLayer(result, modeToRun, masks.length);

      if (targetExistingMaskId) {
        updateMask(targetExistingMaskId, (m) => ({
          ...m,
          shape: 'auto-matte',
          autoMaskMode: modeToRun,
          autoMaskMatte: built.autoMaskMatte,
          autoMaskRegions: result.regions,
          autoMaskSelectedRegionId: selectedRegionId ?? null,
          autoMaskRefineSmooth: autoSmooth,
          autoMaskRemoveIslands: autoRemoveIslands ? 0.5 : 0,
          autoMaskEngineNote: result.engineNote,
          feather: autoFeather,
        }));
        onSelectMaskId(targetExistingMaskId);
      } else {
        const created: ClipMaskLayer = {
          ...built,
          name: `${isRoto ? 'Auto Roto' : 'Auto Mask'} (${modeToRun.toUpperCase()})`,
          isRotoscope: isRoto,
          feather: autoFeather,
          autoMaskRefineSmooth: autoSmooth,
          autoMaskRemoveIslands: autoRemoveIslands ? 0.5 : 0,
          autoMaskSelectedRegionId: selectedRegionId ?? null,
        };
        onUpdateClip(clip.id, (c) => ({ ...c, masks: [...(c.masks ?? []), created] }));
        onSelectMaskId(created.id);
      }
    } finally {
      if (autoAbortRef.current === controller) {
        autoAbortRef.current = null;
      }
      setAutoProgress(null);
    }
  };

  /* ======================= 0. DEDICATED CROP & FRAME SECTOR ======================= */
  if (mode === 'crop') {
    const canvasAspect = canvas ? canvas.width / Math.max(1, canvas.height) : 16 / 9;
    const applyCropPreset = (preset: (typeof CROP_PRESETS)[number]) => {
      if (!preset.ratio) {
        onUpdateClip(clip.id, (c) => ({
          ...c,
          transform: {
            ...c.transform,
            cropAspectPreset: preset.id,
            ...(preset.id === 'free'
              ? { cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0 }
              : {}),
          },
        }));
        return;
      }
      let cropL = 0;
      let cropR = 0;
      let cropT = 0;
      let cropB = 0;
      if (preset.ratio < canvasAspect) {
        const keepW = preset.ratio / canvasAspect;
        const side = Math.max(0, Math.min(0.45, (1 - keepW) * 0.5));
        cropL = Number(side.toFixed(3));
        cropR = Number(side.toFixed(3));
      } else if (preset.ratio > canvasAspect) {
        const keepH = canvasAspect / preset.ratio;
        const vert = Math.max(0, Math.min(0.45, (1 - keepH) * 0.5));
        cropT = Number(vert.toFixed(3));
        cropB = Number(vert.toFixed(3));
      }
      onUpdateClip(clip.id, (c) => ({
        ...c,
        transform: {
          ...c.transform,
          cropAspectPreset: preset.id,
          cropLeft: cropL,
          cropRight: cropR,
          cropTop: cropT,
          cropBottom: cropB,
        },
      }));
    };

    const resetCrop = () => {
      onUpdateClip(clip.id, (c) => ({
        ...c,
        transform: {
          ...c.transform,
          cropAspectPreset: 'free',
          cropLeft: 0,
          cropRight: 0,
          cropTop: 0,
          cropBottom: 0,
          cropStraighten: 0,
        },
      }));
    };

    return (
      <div className="space-y-2.5" data-testid="crop-inspector">
        <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#F0F2F5] flex items-center gap-1.5">
              <Crop className="w-3.5 h-3.5 text-[#D4D4D8]" />
              <span>Crop &amp; Frame</span>
            </span>
            <button
              type="button"
              onClick={resetCrop}
              className="graphite-btn h-6 px-2 rounded-md text-[10px] flex items-center gap-1 cursor-pointer"
              title="Reset non-destructive crop & straighten"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Reset</span>
            </button>
          </div>
          <UnifiedActionStrip
            ariaLabel="Crop aspect ratio presets"
            wrap
            size="xs"
            className="w-full"
            items={CROP_PRESETS.map((p) => ({
              id: p.id,
              label: p.label,
              testId: `crop-preset-${p.id}`,
              active: (clip.transform.cropAspectPreset ?? 'free') === p.id,
              onClick: () => applyCropPreset(p),
            }))}
          />
          <p className="text-[9.5px] text-[#AAB1BA] leading-snug">
            Drag crop edge handles directly on the Program Monitor for interactive non-destructive framing.
          </p>
        </div>

        <div className="rounded-[6px] bg-white/[0.025] border border-white/[0.07] p-2.5 space-y-2.5">
          <PrecisionSlider
            label="Crop Left"
            value={clip.transform.cropLeft}
            min={0}
            max={0.45}
            step={0.005}
            defaultValue={0}
            onChange={(cropLeft) =>
              onUpdateClip(clip.id, (c) => ({
                ...c,
                transform: { ...c.transform, cropLeft, cropAspectPreset: 'custom' },
              }))
            }
          />
          <PrecisionSlider
            label="Crop Right"
            value={clip.transform.cropRight}
            min={0}
            max={0.45}
            step={0.005}
            defaultValue={0}
            onChange={(cropRight) =>
              onUpdateClip(clip.id, (c) => ({
                ...c,
                transform: { ...c.transform, cropRight, cropAspectPreset: 'custom' },
              }))
            }
          />
          <PrecisionSlider
            label="Crop Top"
            value={clip.transform.cropTop}
            min={0}
            max={0.45}
            step={0.005}
            defaultValue={0}
            onChange={(cropTop) =>
              onUpdateClip(clip.id, (c) => ({
                ...c,
                transform: { ...c.transform, cropTop, cropAspectPreset: 'custom' },
              }))
            }
          />
          <PrecisionSlider
            label="Crop Bottom"
            value={clip.transform.cropBottom}
            min={0}
            max={0.45}
            step={0.005}
            defaultValue={0}
            onChange={(cropBottom) =>
              onUpdateClip(clip.id, (c) => ({
                ...c,
                transform: { ...c.transform, cropBottom, cropAspectPreset: 'custom' },
              }))
            }
          />
          <div className="pt-1 border-t border-[#303740]">
            <PrecisionSlider
              label="Straighten Horizon"
              value={clip.transform.cropStraighten ?? 0}
              min={-15}
              max={15}
              step={0.1}
              defaultValue={0}
              unit="°"
              onChange={(cropStraighten) =>
                onUpdateClip(clip.id, (c) => ({
                  ...c,
                  transform: { ...c.transform, cropStraighten },
                }))
              }
            />
          </div>
        </div>

        {canvas && onUpdateCanvas && (
          <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] p-2.5 space-y-2">
            <span className="text-[10px] font-semibold text-[#D4D4D8]">Framing Guides &amp; Safe Areas</span>
            <TactileToggle
              label="Rule of Thirds Grid"
              checked={Boolean(canvas.showGrid)}
              onChange={(showGrid) => onUpdateCanvas({ showGrid })}
            />
            <TactileToggle
              label="Title & Action Safe Areas"
              checked={Boolean(canvas.showSafeArea)}
              onChange={(showSafeArea) => onUpdateCanvas({ showSafeArea })}
            />
            <TactileToggle
              label="Alignment & Center Guides"
              checked={Boolean(canvas.showAlignmentGuides)}
              onChange={(showAlignmentGuides) => onUpdateCanvas({ showAlignmentGuides })}
            />
          </div>
        )}
      </div>
    );
  }

  /* ======================= 1. ADVANCED DRAWING, BRUSH PRESETS & LAYERS SECTOR ======================= */
  if (mode === 'draw') {
    const allPresets: BrushPreset[] = [...BUILTIN_BRUSH_PRESETS, ...customPresets];
    const activeLayer =
      drawingLayers.find((l) => l.id === paintSettings.activeLayerId) ?? drawingLayers[drawingLayers.length - 1] ?? null;

    const applyPreset = (preset: BrushPreset) => {
      onChangePaintSettings?.({
        tool: preset.tool,
        size: preset.size,
        hardness: preset.hardness,
        opacity: preset.opacity,
        flow: preset.flow,
        spacing: preset.spacing,
        density: preset.density,
        smoothing: preset.smoothing,
        stabilisation: preset.stabilisation,
        pressureSensitive: preset.pressureSensitive,
        tiltSensitive: preset.tiltSensitive,
        angle: preset.angle,
        roundness: preset.roundness,
        scatter: preset.scatter,
        rotation: preset.rotation,
        texture: preset.texture,
        blendMode: preset.blendMode,
        selectStrokeMode: false,
      });
    };

    const handleSaveCustomPreset = () => {
      const name = newPresetName.trim() || `Custom Brush ${customPresets.length + 1}`;
      const created: BrushPreset = {
        id: `custom-brush-${Date.now().toString(36)}`,
        name,
        tool: paintSettings.tool,
        builtIn: false,
        size: paintSettings.size,
        hardness: paintSettings.hardness,
        opacity: paintSettings.opacity,
        flow: paintSettings.flow,
        spacing: paintSettings.spacing,
        density: paintSettings.density,
        smoothing: paintSettings.smoothing,
        stabilisation: paintSettings.stabilisation,
        pressureSensitive: paintSettings.pressureSensitive,
        tiltSensitive: paintSettings.tiltSensitive,
        angle: paintSettings.angle,
        roundness: paintSettings.roundness,
        scatter: paintSettings.scatter,
        rotation: paintSettings.rotation,
        texture: paintSettings.texture,
        blendMode: paintSettings.blendMode,
      };
      const next = [...customPresets, created];
      setCustomPresets(next);
      saveCustomBrushPresets(next);
      setNewPresetName('');
      setSavingPresetMode(false);
    };

    const handleDuplicatePreset = (preset: BrushPreset) => {
      const dup: BrushPreset = {
        ...preset,
        id: `custom-brush-${Date.now().toString(36)}`,
        name: `${preset.name} Copy`,
        builtIn: false,
      };
      const next = [...customPresets, dup];
      setCustomPresets(next);
      saveCustomBrushPresets(next);
    };

    const handleDeletePreset = (id: string) => {
      const next = customPresets.filter((p) => p.id !== id);
      setCustomPresets(next);
      saveCustomBrushPresets(next);
    };

    const handleCommitRenamePreset = (id: string) => {
      const trimmed = renamePresetDraft.trim();
      if (trimmed) {
        const next = customPresets.map((p) => (p.id === id ? { ...p, name: trimmed } : p));
        setCustomPresets(next);
        saveCustomBrushPresets(next);
      }
      setRenamingPresetId(null);
    };

    const addDrawingLayer = () => {
      const created = createDrawingLayer(`Layer ${drawingLayers.length + 1}`);
      onUpdateClip(clip.id, (c) => ({
        ...c,
        drawingLayers: [...(c.drawingLayers ?? []), created],
      }));
      onChangePaintSettings?.({ activeLayerId: created.id });
    };

    const updateDrawingLayer = (layerId: string, updater: (l: DrawingLayer) => DrawingLayer) => {
      onUpdateClip(clip.id, (c) => ({
        ...c,
        drawingLayers: (c.drawingLayers ?? []).map((l) => (l.id === layerId ? updater(l) : l)),
      }));
    };

    const moveDrawingLayer = (idx: number, dir: -1 | 1) => {
      const target = idx + dir;
      if (target < 0 || target >= drawingLayers.length) return;
      onUpdateClip(clip.id, (c) => {
        const next = [...(c.drawingLayers ?? [])];
        const [moved] = next.splice(idx, 1);
        next.splice(target, 0, moved);
        return { ...c, drawingLayers: next };
      });
    };

    const moveStroke = (idx: number, dir: -1 | 1) => {
      const target = idx + dir;
      if (target < 0 || target >= paintStrokes.length) return;
      onUpdateClip(clip.id, (c) => {
        const next = [...(c.paintStrokes ?? [])];
        const [moved] = next.splice(idx, 1);
        next.splice(target, 0, moved);
        return { ...c, paintStrokes: next };
      });
    };

    const showColorPicker = isPigmentBrushTool(paintSettings.tool);

    return (
      <div className="space-y-2.5" data-testid="draw-inspector">
        {/* Brush & Tool Selector */}
        <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#F0F2F5] flex items-center gap-1.5">
              {paintSettings.tool === 'eraser' ? (
                <Eraser className="w-3.5 h-3.5 text-[#D4D4D8]" />
              ) : (
                <Brush className="w-3.5 h-3.5 text-[#D4D4D8]" />
              )}
              <span>Drawing Studio</span>
            </span>
            <button
              type="button"
              data-testid="toggle-select-stroke-mode"
              onClick={() => onChangePaintSettings?.({ selectStrokeMode: !paintSettings.selectStrokeMode })}
              className={`h-6 px-2 rounded-md text-[10px] flex items-center gap-1 cursor-pointer transition-colors ${
                paintSettings.selectStrokeMode
                  ? 'graphite-btn-active font-semibold'
                  : 'graphite-btn text-[#D4D4D8]'
              }`}
              title="Select and drag individual strokes on the Program Monitor"
            >
              <MousePointer2 className="w-3 h-3" />
              <span>Move Stroke</span>
            </button>
          </div>

          <div className="space-y-1">
            <span className="text-[9.5px] uppercase tracking-wider text-[#737D88]">Drawing Brushes</span>
            <div className="grid grid-cols-4 gap-1">
              {DRAWING_BRUSH_TOOLS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`paint-tool-${t.id}`}
                  onClick={() => {
                    const preset = BUILTIN_BRUSH_PRESETS.find((p) => p.tool === t.id);
                    if (preset) applyPreset(preset);
                    else onChangePaintSettings?.({ tool: t.id, selectStrokeMode: false });
                  }}
                  className={`h-6 rounded-md text-[9.5px] border cursor-pointer transition-colors ${
                    !paintSettings.selectStrokeMode && paintSettings.tool === t.id
                      ? 'graphite-btn-active font-semibold'
                      : 'bg-[#15181D] text-[#AAB1BA] border-[#303740] hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-[9.5px] uppercase tracking-wider text-[#737D88]">Retouch &amp; Utility</span>
            <div className="grid grid-cols-4 gap-1">
              {RETOUCH_TOOLS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`paint-tool-${t.id}`}
                  onClick={() => onChangePaintSettings?.({ tool: t.id, selectStrokeMode: false })}
                  className={`h-6 rounded-md text-[9.5px] border cursor-pointer transition-colors ${
                    !paintSettings.selectStrokeMode && paintSettings.tool === t.id
                      ? 'graphite-btn-active font-semibold'
                      : 'bg-[#15181D] text-[#AAB1BA] border-[#303740] hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <p className="text-[9.5px] text-[#AAB1BA] leading-snug">
            Paint directly on the viewer. Shortcuts: <span className="font-mono text-[#D4D4D8]">[ / ]</span> size,{' '}
            <span className="font-mono text-[#D4D4D8]">B</span> brush, <span className="font-mono text-[#D4D4D8]">E</span> eraser.
            {(paintSettings.tool === 'clone' || paintSettings.tool === 'heal') &&
              ' Alt+Click viewer to pick source.'}
          </p>
        </div>

        {/* Custom Brush Preset Library */}
        <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[10px] font-semibold text-[#D4D4D8]">Brush Presets</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="save-brush-preset-btn"
                onClick={() => setSavingPresetMode((v) => !v)}
                className="graphite-btn h-5 px-1.5 rounded text-[9.5px] flex items-center gap-1 cursor-pointer"
                title="Save current brush configuration as a custom preset"
              >
                <Save className="w-2.5 h-2.5" />
                <span>Save</span>
              </button>
              <button
                type="button"
                onClick={() => presetFileInputRef.current?.click()}
                className="graphite-btn h-5 px-1.5 rounded text-[9.5px] flex items-center gap-1 cursor-pointer"
                title="Import brush presets JSON"
              >
                <Upload className="w-2.5 h-2.5" />
                <span>Import</span>
              </button>
              <input
                ref={presetFileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  f.text().then((txt) => {
                    const imported = parseImportedBrushPresets(txt);
                    if (imported.length > 0) {
                      const next = [...customPresets, ...imported];
                      setCustomPresets(next);
                      saveCustomBrushPresets(next);
                    }
                  });
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {savingPresetMode && (
            <div className="flex items-center gap-1">
              <input
                type="text"
                placeholder="Preset name..."
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveCustomPreset();
                }}
                className="flex-1 h-6 px-2 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5]"
              />
              <button
                type="button"
                onClick={handleSaveCustomPreset}
                className="graphite-btn-active h-6 px-2 rounded text-[10px] font-semibold cursor-pointer"
              >
                Add
              </button>
            </div>
          )}

          <div className="max-h-28 overflow-y-auto space-y-1 pr-0.5">
            {allPresets.map((preset) => (
              <div
                key={preset.id}
                className="flex items-center justify-between gap-1 px-2 py-1 rounded-md bg-[#15181D] border border-[#303740] hover:border-[#303740] transition-colors"
              >
                {renamingPresetId === preset.id ? (
                  <input
                    autoFocus
                    type="text"
                    value={renamePresetDraft}
                    onChange={(e) => setRenamePresetDraft(e.target.value)}
                    onBlur={() => handleCommitRenamePreset(preset.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCommitRenamePreset(preset.id);
                      if (e.key === 'Escape') setRenamingPresetId(null);
                    }}
                    className="flex-1 h-5 px-1.5 rounded bg-black border border-white/25 text-[10px] text-white"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => applyPreset(preset)}
                    onDoubleClick={() => {
                      if (!preset.builtIn) {
                        setRenamingPresetId(preset.id);
                        setRenamePresetDraft(preset.name);
                      }
                    }}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                    title={preset.builtIn ? `Apply ${preset.name}` : 'Click to apply · Double-click to rename'}
                  >
                    <div className="text-[10px] font-medium text-[#F0F2F5] truncate">{preset.name}</div>
                    <div className="text-[8.5px] font-mono text-[#737D88]">
                      {preset.size}px · H{Math.round(preset.hardness * 100)}% · {preset.texture}
                    </div>
                  </button>
                )}
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleDuplicatePreset(preset)}
                    title="Duplicate preset"
                    className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                  >
                    <Copy className="w-2.5 h-2.5" />
                  </button>
                  {!preset.builtIn && (
                    <button
                      type="button"
                      onClick={() => handleDeletePreset(preset.id)}
                      title="Delete custom preset"
                      className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Independent Brush Controls */}
        <div className="rounded-[6px] bg-white/[0.025] border border-white/[0.07] p-2.5 space-y-2.5">
          {showColorPicker && (
            <label className="flex items-center justify-between text-[10px] text-[#D4D4D8]">
              <span>Brush Colour</span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] text-[#AAB1BA]">{paintSettings.color.toUpperCase()}</span>
                <input
                  type="color"
                  value={paintSettings.color}
                  onChange={(e) => onChangePaintSettings?.({ color: e.target.value })}
                  className="w-7 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
                />
              </div>
            </label>
          )}

          <PrecisionSlider
            label="Brush Size"
            value={paintSettings.size}
            min={2}
            max={200}
            step={1}
            defaultValue={26}
            unit="px"
            onChange={(size) => onChangePaintSettings?.({ size })}
          />
          <PrecisionSlider
            label="Hardness"
            value={paintSettings.hardness}
            min={0}
            max={1}
            step={0.02}
            defaultValue={0.68}
            onChange={(hardness) => onChangePaintSettings?.({ hardness })}
          />
          <PrecisionSlider
            label="Opacity"
            value={paintSettings.opacity}
            min={0.05}
            max={1}
            step={0.02}
            defaultValue={0.92}
            onChange={(opacity) => onChangePaintSettings?.({ opacity })}
          />
          <PrecisionSlider
            label="Flow"
            value={paintSettings.flow}
            min={0.05}
            max={1}
            step={0.02}
            defaultValue={0.85}
            onChange={(flow) => onChangePaintSettings?.({ flow })}
          />
          <PrecisionSlider
            label="Spacing"
            value={paintSettings.spacing}
            min={0.06}
            max={1.2}
            step={0.02}
            defaultValue={0.22}
            onChange={(spacing) => onChangePaintSettings?.({ spacing })}
          />
          <PrecisionSlider
            label="Density"
            value={paintSettings.density}
            min={0.1}
            max={1}
            step={0.02}
            defaultValue={1}
            onChange={(density) => onChangePaintSettings?.({ density })}
          />
          <PrecisionSlider
            label="Smoothing"
            value={paintSettings.smoothing}
            min={0}
            max={1}
            step={0.02}
            defaultValue={0.28}
            onChange={(smoothing) => onChangePaintSettings?.({ smoothing })}
          />
          <PrecisionSlider
            label="Stabilisation"
            value={paintSettings.stabilisation}
            min={0}
            max={1}
            step={0.02}
            defaultValue={0.15}
            onChange={(stabilisation) => onChangePaintSettings?.({ stabilisation })}
          />

          <div className="pt-1.5 border-t border-[#303740] space-y-2">
            <span className="text-[9.5px] uppercase tracking-wider text-[#737D88]">Tip Shape &amp; Texture</span>
            <PrecisionSlider
              label="Angle"
              value={paintSettings.angle}
              min={-180}
              max={180}
              step={1}
              defaultValue={0}
              unit="°"
              onChange={(angle) => onChangePaintSettings?.({ angle })}
            />
            <PrecisionSlider
              label="Roundness"
              value={paintSettings.roundness}
              min={0.12}
              max={1}
              step={0.02}
              defaultValue={1}
              onChange={(roundness) => onChangePaintSettings?.({ roundness })}
            />
            <PrecisionSlider
              label="Scatter"
              value={paintSettings.scatter}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(scatter) => onChangePaintSettings?.({ scatter })}
            />
            <PrecisionSlider
              label="Rotation Jitter"
              value={paintSettings.rotation}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(rotation) => onChangePaintSettings?.({ rotation })}
            />

            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1 text-[10px] text-[#AAB1BA]">
                <span>Texture</span>
                <select
                  value={paintSettings.texture}
                  onChange={(e) => onChangePaintSettings?.({ texture: e.target.value as BrushTextureType })}
                  className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5]"
                >
                  {BRUSH_TEXTURES.map((tex) => (
                    <option key={tex.id} value={tex.id} className="bg-[#111113]">
                      {tex.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-[10px] text-[#AAB1BA]">
                <span>Blend Mode</span>
                <select
                  value={paintSettings.blendMode}
                  onChange={(e) => onChangePaintSettings?.({ blendMode: e.target.value as BlendMode })}
                  className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5] capitalize"
                >
                  {SHAPE_BLEND_MODES.map((bm) => (
                    <option key={bm} value={bm} className="bg-[#111113] capitalize">
                      {bm}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <TactileToggle
                label="Pressure"
                checked={paintSettings.pressureSensitive}
                onChange={(pressureSensitive) => onChangePaintSettings?.({ pressureSensitive })}
              />
              <TactileToggle
                label="Stylus Tilt"
                checked={paintSettings.tiltSensitive}
                onChange={(tiltSensitive) => onChangePaintSettings?.({ tiltSensitive })}
              />
            </div>
          </div>

          {(paintSettings.tool === 'clone' || paintSettings.tool === 'heal') && (
            <div className="graphite-well p-2 space-y-1.5 text-[10px] text-[#AAB1BA]">
              <div className="flex items-center justify-between font-mono">
                <span>Source Offset X</span>
                <span className="text-[#F0F2F5]">{(paintSettings.cloneOffsetX * 100).toFixed(1)}%</span>
              </div>
              <div className="flex items-center justify-between font-mono">
                <span>Source Offset Y</span>
                <span className="text-[#F0F2F5]">{(paintSettings.cloneOffsetY * 100).toFixed(1)}%</span>
              </div>
            </div>
          )}
        </div>

        {/* Dedicated Drawing Layers */}
        <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] overflow-hidden">
          <div className="px-2.5 py-1.5 border-b border-[#303740] flex items-center justify-between">
            <span className="text-[10px] font-semibold text-[#D4D4D8]">Drawing Layers ({drawingLayers.length})</span>
            <button
              type="button"
              data-testid="add-drawing-layer-btn"
              onClick={addDrawingLayer}
              className="graphite-btn h-5 px-1.5 rounded text-[9.5px] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-2.5 h-2.5" />
              <span>Layer</span>
            </button>
          </div>
          {drawingLayers.length === 0 ? (
            <p className="p-2.5 text-[10px] text-[#737D88] text-center">
              Create Drawing Layers to separate sketches, lock layers, control opacity/blur, or merge down.
            </p>
          ) : (
            <div className="divide-y divide-[#303740]">
              {drawingLayers.map((layer, idx) => {
                const isActive = activeLayer?.id === layer.id;
                const count = paintStrokes.filter((s) => s.layerId === layer.id).length;
                return (
                  <div
                    key={layer.id}
                    onClick={() => onChangePaintSettings?.({ activeLayerId: layer.id })}
                    className={`px-2.5 py-1.5 space-y-1.5 cursor-pointer transition-colors ${
                      isActive ? 'bg-[#272D34]' : 'hover:bg-[#20252B]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <input
                        type="text"
                        aria-label="Drawing layer name"
                        value={layer.name}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => updateDrawingLayer(layer.id, (l) => ({ ...l, name: e.target.value }))}
                        className="flex-1 min-w-0 h-5 px-1.5 rounded bg-transparent focus:bg-[#15181D] border border-transparent focus:border-white/20 text-[10.5px] font-medium text-[#F0F2F5]"
                      />
                      <span className="text-[9px] font-mono text-[#737D88]">{count}s</span>
                      <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveDrawingLayer(idx, -1)}
                          title="Move layer down"
                          className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white disabled:opacity-25 cursor-pointer"
                        >
                          <ArrowDown className="w-2.5 h-2.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === drawingLayers.length - 1}
                          onClick={() => moveDrawingLayer(idx, 1)}
                          title="Move layer up"
                          className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white disabled:opacity-25 cursor-pointer"
                        >
                          <ArrowUp className="w-2.5 h-2.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateDrawingLayer(layer.id, (l) => ({ ...l, locked: !l.locked }))}
                          title={layer.locked ? 'Unlock layer' : 'Lock layer'}
                          className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                        >
                          {layer.locked ? <Lock className="w-2.5 h-2.5 text-white" /> : <Unlock className="w-2.5 h-2.5 opacity-55" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => updateDrawingLayer(layer.id, (l) => ({ ...l, visible: !l.visible }))}
                          title={layer.visible ? 'Hide layer' : 'Show layer'}
                          className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                        >
                          {layer.visible ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5 opacity-40" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const dup = createDrawingLayer(`${layer.name} Copy`, {
                              opacity: layer.opacity,
                              blendMode: layer.blendMode,
                              blur: layer.blur,
                            });
                            const dupStrokes = paintStrokes
                              .filter((s) => s.layerId === layer.id)
                              .map((s) => ({
                                ...s,
                                id: `paint-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
                                layerId: dup.id,
                                points: s.points.map((p) => ({ ...p })),
                              }));
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              drawingLayers: [...(c.drawingLayers ?? []), dup],
                              paintStrokes: [...(c.paintStrokes ?? []), ...dupStrokes],
                            }));
                            onChangePaintSettings?.({ activeLayerId: dup.id });
                          }}
                          title="Duplicate layer & its strokes"
                          className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                        >
                          <Copy className="w-2.5 h-2.5" />
                        </button>
                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const merged = mergeDrawingLayerDown(drawingLayers, paintStrokes, layer.id);
                              onUpdateClip(clip.id, (c) => ({
                                ...c,
                                drawingLayers: merged.layers,
                                paintStrokes: merged.strokes,
                              }));
                              onChangePaintSettings?.({ activeLayerId: merged.layers[idx - 1]?.id ?? null });
                            }}
                            title="Merge down into layer below"
                            className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                          >
                            <Merge className="w-2.5 h-2.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              drawingLayers: (c.drawingLayers ?? []).filter((l) => l.id !== layer.id),
                              paintStrokes: (c.paintStrokes ?? []).filter((s) => s.layerId !== layer.id),
                            }))
                          }
                          title="Delete drawing layer"
                          className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-red-300 cursor-pointer"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    </div>

                    {isActive && (
                      <div className="pt-1 border-t border-[#303740] space-y-1.5" onClick={(e) => e.stopPropagation()}>
                        <PrecisionSlider
                          label="Layer Opacity"
                          value={layer.opacity}
                          min={0}
                          max={1}
                          step={0.02}
                          defaultValue={1}
                          onChange={(opacity) => updateDrawingLayer(layer.id, (l) => ({ ...l, opacity }))}
                        />
                        <PrecisionSlider
                          label="Layer Blur"
                          value={layer.blur ?? 0}
                          min={0}
                          max={16}
                          step={0.5}
                          defaultValue={0}
                          unit="px"
                          onChange={(blur) => updateDrawingLayer(layer.id, (l) => ({ ...l, blur }))}
                        />
                        <label className="flex items-center justify-between text-[10px] text-[#AAB1BA]">
                          <span>Layer Blend</span>
                          <select
                            value={layer.blendMode}
                            onChange={(e) =>
                              updateDrawingLayer(layer.id, (l) => ({ ...l, blendMode: e.target.value as BlendMode }))
                            }
                            className="h-5 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[9.5px] text-[#F0F2F5] capitalize"
                          >
                            {SHAPE_BLEND_MODES.map((bm) => (
                              <option key={bm} value={bm} className="bg-[#111113] capitalize">
                                {bm}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Non-Destructive Stroke Stack */}
        <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] overflow-hidden">
          <div className="px-2.5 py-1.5 border-b border-[#303740] flex items-center justify-between">
            <span className="text-[10px] font-semibold text-[#D4D4D8]">Strokes ({paintStrokes.length})</span>
            {paintStrokes.length > 0 && (
              <button
                type="button"
                onClick={() => onUpdateClip(clip.id, (c) => ({ ...c, paintStrokes: [] }))}
                className="text-[9.5px] text-[#AAB1BA] hover:text-red-300 cursor-pointer"
              >
                Clear All
              </button>
            )}
          </div>
          {paintStrokes.length === 0 ? (
            <p className="p-3 text-[10px] text-[#737D88] text-center">
              No strokes on this clip yet. Drag across the viewer to paint or retouch.
            </p>
          ) : (
            <div className="divide-y divide-[#303740] max-h-44 overflow-y-auto">
              {paintStrokes.map((st, idx) => {
                const isSel = selectedStrokeId === st.id;
                return (
                  <div
                    key={st.id}
                    onClick={() => onSelectStrokeId?.(st.id)}
                    className={`px-2.5 py-1.5 flex items-center justify-between gap-1.5 cursor-pointer ${
                      isSel ? 'bg-[#272D34]' : 'hover:bg-[#20252B]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isPigmentBrushTool(st.tool) && (
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white/30 shrink-0"
                          style={{ backgroundColor: st.color }}
                        />
                      )}
                      <div className="min-w-0">
                        <div className="text-[10.5px] font-medium text-[#F0F2F5] truncate">{st.name}</div>
                        <div className="text-[9px] font-mono text-[#737D88]">
                          {st.tool} · {st.size}px · {st.points.length} pts
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveStroke(idx, -1)}
                        className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowUp className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === paintStrokes.length - 1}
                        onClick={() => moveStroke(idx, 1)}
                        className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowDown className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            paintStrokes: (c.paintStrokes ?? []).map((x) =>
                              x.id === st.id ? { ...x, enabled: !x.enabled } : x
                            ),
                          }))
                        }
                        className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                      >
                        {st.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-40" />}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            paintStrokes: (c.paintStrokes ?? []).filter((x) => x.id !== st.id),
                          }))
                        }
                        className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-red-300 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Selected Stroke Animation (Paint-On / Paint-Off), Alpha-Aware & Tracking Attachment */}
        {(() => {
          const activeStroke = paintStrokes.find((s) => s.id === selectedStrokeId) ?? paintStrokes[paintStrokes.length - 1] ?? null;
          if (!activeStroke) return null;
          const patchStroke = (updater: (st: typeof activeStroke) => typeof activeStroke) =>
            onUpdateClip(clip.id, (c) => ({
              ...c,
              paintStrokes: (c.paintStrokes ?? []).map((x) => (x.id === activeStroke.id ? updater(x) : x)),
            }));
          return (
            <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[10.5px] font-semibold text-[#F0F2F5]">
                <span className="truncate">Stroke Animation &amp; Tracking</span>
                <span className="text-[9.5px] font-mono text-[#8A93A0]">{activeStroke.name}</span>
              </div>

              <label className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                <span>Paint-On Mode</span>
                <select
                  value={activeStroke.writeOnMode ?? 'none'}
                  onChange={(e) => {
                    const modeVal = e.target.value as 'none' | 'paint-on' | 'paint-off' | 'window';
                    patchStroke((st) => ({
                      ...st,
                      writeOnMode: modeVal,
                      writeOnDurationFrames: st.writeOnDurationFrames ?? 24,
                    }));
                  }}
                  className="h-6 px-1.5 rounded bg-[#111316] border border-[#303740] text-[10px] text-[#F0F2F5]"
                >
                  <option value="none" className="bg-[#191C20]">Static (Always On)</option>
                  <option value="paint-on" className="bg-[#191C20]">Paint-On Reveal</option>
                  <option value="paint-off" className="bg-[#191C20]">Paint-Off Erase</option>
                  <option value="window" className="bg-[#191C20]">Paint-On + Paint-Off</option>
                </select>
              </label>

              {activeStroke.writeOnMode && activeStroke.writeOnMode !== 'none' ? (
                <PrecisionSlider
                  label="Animation Duration"
                  value={activeStroke.writeOnDurationFrames ?? 24}
                  min={2}
                  max={180}
                  step={1}
                  unit="f"
                  defaultValue={24}
                  onChange={(writeOnDurationFrames) =>
                    patchStroke((st) => ({ ...st, writeOnDurationFrames }))
                  }
                />
              ) : null}

              <TactileToggle
                label="Alpha-Aware Painting (Preserve Alpha)"
                checked={Boolean(activeStroke.preserveAlpha)}
                onChange={(preserveAlpha) => patchStroke((st) => ({ ...st, preserveAlpha }))}
              />

              {masks.length > 0 && (
                <label className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                  <span>Attach to Tracked Mask</span>
                  <select
                    value={activeStroke.attachedTrackMaskId ?? ''}
                    onChange={(e) =>
                      patchStroke((st) => ({ ...st, attachedTrackMaskId: e.target.value || undefined }))
                    }
                    className="h-6 px-1.5 rounded bg-[#111316] border border-[#303740] text-[10px] text-[#F0F2F5] max-w-[140px]"
                  >
                    <option value="" className="bg-[#191C20]">None</option>
                    {masks.map((m) => (
                      <option key={m.id} value={m.id} className="bg-[#191C20]">{m.name}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          );
        })()}
      </div>
    );
  }

  /* ======================= 2. MULTI-MASKING, PEN TOOL & AUTO-MASKING SECTOR ======================= */
  if (mode === 'mask') {
    const activeMask = masks.find((m) => m.id === selectedMaskId) ?? masks[0] ?? null;
    const isContourMask = Boolean(
      activeMask && (activeMask.shape === 'bezier' || activeMask.shape === 'freehand' || activeMask.shape === 'polygon')
    );
    const activePoints = activeMask?.points ?? [];
    const selectedPt =
      selectedMaskPointIdx !== null && selectedMaskPointIdx >= 0 && selectedMaskPointIdx < activePoints.length
        ? activePoints[selectedMaskPointIdx]
        : null;
    const joinableMasks = masks.filter(
      (m) =>
        activeMask &&
        m.id !== activeMask.id &&
        (m.shape === 'bezier' || m.shape === 'freehand' || m.shape === 'polygon') &&
        (m.points?.length ?? 0) >= 2
    );

    const addMask = (shape: ClipMaskShape) => {
      const created = createMaskLayer(shape, {
        name:
          shape === 'bezier'
            ? `Pen Mask ${masks.length + 1}`
            : `${shape.replace('-', ' ').replace(/\b\w/g, (c) => c.toUpperCase())} Mask ${masks.length + 1}`,
        previewOutline: true,
        openPath: shape === 'bezier' ? false : undefined,
      });
      onUpdateClip(clip.id, (c) => ({ ...c, masks: [...(c.masks ?? []), created] }));
      onSelectMaskId(created.id);
      if (shape === 'freehand') {
        setMaskMode('freehand');
      } else if (shape === 'bezier') {
        setMaskMode('pen');
      }
    };

    const startEmptyPenMask = () => {
      const created = createMaskLayer('bezier', {
        name: `Pen Path ${masks.length + 1}`,
        points: [],
        openPath: true,
        previewOutline: true,
      });
      onUpdateClip(clip.id, (c) => ({ ...c, masks: [...(c.masks ?? []), created] }));
      onSelectMaskId(created.id);
      onSelectMaskPointIdx?.(null);
      setMaskMode('pen');
    };

    return (
      <div className="space-y-2.5" data-testid="mask-inspector">
        {/* Pen Tool & Manual Mask Controls */}
        <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[#F0F2F5] flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#D4D4D8]" />
              <span>Masking &amp; Pen Tool</span>
            </span>
            <span className="text-[10px] font-mono text-[#737D88]">{masks.length} active</span>
          </div>

          {/* Unified Continuous Interactive Tool Mode Strip */}
          <UnifiedActionStrip
            ariaLabel="Mask interaction modes"
            size="xs"
            wrap
            className="w-full"
            items={(
              [
                ['pen', 'Pen', 'Click to add anchor points, drag for Bezier handles, click first point to close'],
                ['select', 'Edit Pt', 'Move anchor points & Bezier handles independently; Alt+Click path to insert'],
                ['convert', 'Convert', 'Click any point on viewer to toggle Corner / Smooth / Broken handles'],
                ['freehand', 'Free', 'Trace freehand contour directly on viewer'],
                ['auto-seed', 'Pick', 'Click subject or colour on viewer to guide Auto Mask'],
              ] as [MaskInteractionMode, string, string][]
            ).map(([mId, label, tip]) => ({
              id: mId,
              label,
              title: tip,
              testId: mId === 'freehand' ? 'toggle-freehand-mask-draw' : `mask-mode-${mId}`,
              active: effectiveMaskMode === mId,
              onClick: () => setMaskMode(effectiveMaskMode === mId && mId !== 'select' ? 'select' : mId),
            }))}
          />

          <UnifiedActionStrip
            ariaLabel="Create mask shapes"
            size="xs"
            wrap
            className="w-full"
            items={[
              {
                id: 'new-pen',
                label: 'New Pen',
                icon: PenTool,
                testId: 'new-pen-path-btn',
                onClick: startEmptyPenMask,
              },
              ...MASK_SHAPES.map((s) => ({
                id: s.id,
                label: `+ ${s.label}`,
                testId: `add-mask-${s.id}`,
                onClick: () => addMask(s.id),
              })),
            ]}
          />

          <p className="text-[9.5px] text-[#AAB1BA] leading-snug">
            {effectiveMaskMode === 'pen'
              ? 'Pen Tool: Click viewer to place anchors, drag to pull Bezier curves, click start point to close.'
              : effectiveMaskMode === 'convert'
                ? 'Convert Mode: Click any anchor point on viewer to toggle Corner, Smooth, or Broken handles.'
                : effectiveMaskMode === 'auto-seed'
                  ? 'Seed Mode: Click a subject, text, or colour area on viewer, then run Auto Mask below.'
                  : effectiveMaskMode === 'freehand'
                    ? 'Freehand Mode: Drag across viewer to trace a fitted Bezier contour.'
                    : 'Edit Mode: Drag anchors & handles directly (hold Alt to break handle symmetry; Delete removes point).'}
          </p>
        </div>

        {/* Intelligent Auto-Masking Panel */}
        <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] p-2 space-y-2" data-testid="auto-mask-panel">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#F0F2F5] flex items-center gap-1.5">
              <Wand2 className="w-3.5 h-3.5 text-[#D4D4D8]" />
              <span>Intelligent Auto-Mask</span>
            </span>
            {autoMaskSeedPoint && (
              <span className="text-[9px] font-mono text-[#AAB1BA]">
                Seed {Math.round(autoMaskSeedPoint.x * 100)}%,{Math.round(autoMaskSeedPoint.y * 100)}%
              </span>
            )}
          </div>

          <UnifiedActionStrip
            ariaLabel="Auto mask detection modes"
            size="xs"
            wrap
            className="w-full"
            items={AUTO_MASK_MODES.map((am) => ({
              id: am.id,
              label: am.label,
              testId: `auto-mask-mode-${am.id}`,
              active: autoMode === am.id,
              onClick: () => setAutoMode(am.id),
            }))}
          />

          <div className="space-y-1.5">
            <PrecisionSlider
              label="Sensitivity / Tolerance"
              value={autoTolerance}
              min={0.04}
              max={0.85}
              step={0.02}
              defaultValue={0.28}
              onChange={setAutoTolerance}
            />
            <PrecisionSlider
              label="Edge Smooth"
              value={autoSmooth}
              min={0}
              max={1}
              step={0.05}
              defaultValue={0.25}
              onChange={setAutoSmooth}
            />
            <PrecisionSlider
              label="Expand / Contract"
              value={autoExpand}
              min={-0.35}
              max={0.35}
              step={0.02}
              defaultValue={0}
              onChange={setAutoExpand}
            />
            <PrecisionSlider
              label="Auto Feather"
              value={autoFeather}
              min={0}
              max={0.18}
              step={0.005}
              defaultValue={0.02}
              onChange={setAutoFeather}
            />
            <TactileToggle
              label="Remove Small Noise Islands"
              checked={autoRemoveIslands}
              onChange={setAutoRemoveIslands}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="run-auto-mask-btn"
              disabled={autoProgress !== null}
              onClick={() => void runIntelligentAutoMask()}
              className="flex-1 graphite-btn-active h-7 px-2.5 rounded-md text-[10.5px] font-semibold disabled:opacity-45 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              <span>{autoProgress !== null ? `Detecting ${Math.round(autoProgress * 100)}%…` : 'Run Auto Mask'}</span>
            </button>
            {autoProgress !== null && (
              <button
                type="button"
                onClick={() => autoAbortRef.current?.abort()}
                className="h-7 px-2 rounded-md bg-red-500/20 border border-red-400/40 text-[10px] text-red-200 cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>

          {autoProgress !== null && (
            <div className="h-1.5 rounded-full bg-[#272D34] overflow-hidden">
              <div
                className="h-full bg-[#F5F5F5] transition-all duration-100"
                style={{ width: `${Math.round(autoProgress * 100)}%` }}
              />
            </div>
          )}

          {/* Selectable Detected Regions & Convert to Editable Pen Path */}
          {activeMask?.shape === 'auto-matte' && (
            <div className="pt-1.5 border-t border-[#303740] space-y-2">
              {(activeMask.autoMaskRegions?.length ?? 0) > 1 && (
                <div className="space-y-1">
                  <span className="text-[9.5px] text-[#AAB1BA]">Detected Objects / Regions</span>
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => void runIntelligentAutoMask(activeMask.autoMaskMode ?? autoMode, null, activeMask.id)}
                      className={`h-5 px-2 rounded text-[9px] border cursor-pointer ${
                        !activeMask.autoMaskSelectedRegionId
                          ? 'graphite-btn-active font-semibold'
                          : 'bg-[#15181D] text-[#AAB1BA] border-[#303740]'
                      }`}
                    >
                      All ({activeMask.autoMaskRegions?.length})
                    </button>
                    {(activeMask.autoMaskRegions ?? []).map((reg) => (
                      <button
                        key={reg.id}
                        type="button"
                        onClick={() =>
                          void runIntelligentAutoMask(activeMask.autoMaskMode ?? autoMode, reg.id, activeMask.id)
                        }
                        className={`h-5 px-2 rounded text-[9px] border cursor-pointer ${
                          activeMask.autoMaskSelectedRegionId === reg.id
                            ? 'graphite-btn-active font-semibold'
                            : 'bg-[#15181D] text-[#AAB1BA] border-[#303740]'
                        }`}
                      >
                        {reg.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                data-testid="convert-automask-to-pen-btn"
                onClick={() => {
                  const matteObj = activeMask.autoMaskMatte;
                  if (!matteObj) return;
                  const fit = convertAutoMatteToBezierPath(
                    matteObj.data,
                    matteObj.width,
                    matteObj.height,
                    0.65
                  );
                  if (fit.points.length >= 3) {
                    updateMask(activeMask.id, (m) => ({
                      ...m,
                      shape: 'bezier',
                      points: fit.points,
                      centerX: fit.centerX,
                      centerY: fit.centerY,
                      width: fit.width,
                      height: fit.height,
                      openPath: false,
                      name: `${m.name} (Pen)`,
                    }));
                    setMaskMode('select');
                  }
                }}
                className="w-full graphite-btn h-7 px-2 rounded-md text-[10px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <PenTool className="w-3 h-3" />
                <span>Convert Auto Mask to Editable Pen Path</span>
              </button>
            </div>
          )}

          <p className="text-[9px] text-[#737D88] leading-snug">
            {autoStatusNote ??
              'Local CPU CV segmentation (Alpha PNG, Subject saliency, Text stroke detection, Colour, Edge, Similar). No external neural weights required.'}
          </p>
        </div>

        {/* Mask Stack (Ordering, Locking, Visibility, Nesting Indicators) */}
        {masks.length > 0 && (
          <div className="rounded-[6px] bg-black/20 border border-white/[0.07] overflow-hidden divide-y divide-white/[0.05]">
            {masks.map((m, idx) => {
              const isSel = activeMask?.id === m.id;
              return (
                <div
                  key={m.id}
                  onClick={() => {
                    onSelectMaskId(m.id);
                    onSelectMaskPointIdx?.(null);
                  }}
                  className={`px-2.5 py-1.5 flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                    isSel ? 'bg-[#20262D]' : 'hover:bg-[#1D232A]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {m.parentMaskId && (
                        <span className="text-[9px] font-mono text-[#8298B0]" title="Nested inside parent mask">
                          ↳
                        </span>
                      )}
                      <span className="text-[11px] font-medium text-[#F0F2F5] truncate">{m.name}</span>
                      {m.groupName && (
                        <span className="text-[9px] font-mono text-[#A5ADB8]">[{m.groupName}]</span>
                      )}
                      {m.isRotoscope && <span className="text-[9px] font-mono text-[#8298B0]">ROTO</span>}
                      {m.shape === 'auto-matte' && <span className="text-[9px] font-mono text-[#A5ADB8]">AUTO</span>}
                    </div>
                    <div className="text-[9px] font-mono text-[#A5ADB8]">
                      {m.shape} · {m.operation.toUpperCase()} · {m.targetScope ?? 'all'}
                      {m.invert ? ' · INV' : ''}
                      {m.locked ? ' · LOCKED' : ''} · {(m.keyframes ?? []).length}kf
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveMaskOrder(idx, -1)}
                      title="Move mask up"
                      className="w-5 h-5 rounded flex items-center justify-center text-[#A3ACB7] hover:text-[#EAF0F7] disabled:opacity-25 cursor-pointer"
                    >
                      <ArrowUp className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === masks.length - 1}
                      onClick={() => moveMaskOrder(idx, 1)}
                      title="Move mask down"
                      className="w-5 h-5 rounded flex items-center justify-center text-[#A3ACB7] hover:text-[#EAF0F7] disabled:opacity-25 cursor-pointer"
                    >
                      <ArrowDown className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      data-testid={`lock-mask-${m.id}`}
                      onClick={() => updateMask(m.id, (cur) => ({ ...cur, locked: !cur.locked }))}
                      title={m.locked ? 'Unlock mask for viewer editing' : 'Lock mask against accidental edits'}
                      className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                        m.locked ? 'text-[#EAF0F7]' : 'text-[#A3ACB7] hover:text-[#EAF0F7]'
                      }`}
                    >
                      {m.locked ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5 opacity-60" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => updateMask(m.id, (cur) => ({ ...cur, enabled: !cur.enabled }))}
                      title={m.enabled ? 'Hide mask' : 'Show mask'}
                      className="w-5 h-5 rounded flex items-center justify-center text-[#A3ACB7] hover:text-[#EAF0F7] cursor-pointer"
                    >
                      {m.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-40" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const dup: ClipMaskLayer = {
                          ...m,
                          id: `mask-${Date.now().toString(36)}`,
                          name: `${m.name} Copy`,
                          locked: false,
                          points: m.points ? m.points.map((p) => ({ ...p })) : undefined,
                          autoMaskMatte: m.autoMaskMatte
                            ? { ...m.autoMaskMatte, data: [...m.autoMaskMatte.data] }
                            : undefined,
                          rotoBrushMatte: m.rotoBrushMatte
                            ? { ...m.rotoBrushMatte, data: [...m.rotoBrushMatte.data] }
                            : undefined,
                          keyframes: (m.keyframes ?? []).map((k) => ({
                            ...k,
                            points: k.points ? k.points.map((p) => ({ ...p })) : undefined,
                          })),
                        };
                        onUpdateClip(clip.id, (c) => ({ ...c, masks: [...(c.masks ?? []), dup] }));
                        onSelectMaskId(dup.id);
                      }}
                      title="Duplicate mask"
                      className="w-5 h-5 rounded flex items-center justify-center text-[#A3ACB7] hover:text-[#EAF0F7] cursor-pointer"
                    >
                      <Copy className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          masks: (c.masks ?? []).filter((x) => x.id !== m.id),
                        }));
                        if (selectedMaskId === m.id) onSelectMaskId(null);
                      }}
                      title="Delete mask"
                      className="w-5 h-5 rounded flex items-center justify-center text-[#A3ACB7] hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Active Mask Controls */}
        {activeMask && (
          <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] p-2 space-y-2">
            <div className="flex items-center justify-between gap-1.5 pb-1.5 border-b border-[#252C34]">
              <input
                type="text"
                aria-label="Mask name"
                value={activeMask.name}
                onChange={(e) => updateMask(activeMask.id, (m) => ({ ...m, name: e.target.value }))}
                className="flex-1 min-w-0 h-6 px-2 rounded bg-[#12161B] border border-[#29313A] text-[11px] font-medium text-[#F0F2F5]"
              />
              <div className="unified-action-strip inline-flex items-center p-[2px] shrink-0">
                <button
                  type="button"
                  onClick={() => jumpMaskKeyframe(activeMask, 'prev')}
                  title="Previous mask keyframe"
                  className="unified-tool-item w-5 h-5 inline-flex items-center justify-center text-[#A3ACB7] hover:text-[#EAF0F7] cursor-pointer"
                >
                  <ChevronLeft className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => updateMask(activeMask.id, (m) => upsertMaskKeyframe(m, localFrame))}
                  title="Keyframe mask path, transform, feather, expansion & opacity at current frame"
                  className="unified-tool-item h-5 px-1.5 text-[9.5px] inline-flex items-center gap-1 text-[#EAF0F7] cursor-pointer"
                >
                  <Diamond className="w-2.5 h-2.5" />
                  <span>F{localFrame}</span>
                </button>
                <button
                  type="button"
                  onClick={() => jumpMaskKeyframe(activeMask, 'next')}
                  title="Next mask keyframe"
                  className="unified-tool-item w-5 h-5 inline-flex items-center justify-center text-[#A3ACB7] hover:text-[#EAF0F7] cursor-pointer"
                >
                  <ChevronRight className="w-3 h-3" />
                </button>
              </div>
            </div>

            {/* Pen Path Point & Handle Editing Controls */}
            {isContourMask && (
              <div className="graphite-well p-2 space-y-2" data-testid="pen-path-controls">
                <div className="flex items-center justify-between text-[10px] text-[#D4D4D8]">
                  <span className="font-medium">Pen Path ({activePoints.length} pts)</span>
                  <button
                    type="button"
                    data-testid="toggle-path-closed-btn"
                    onClick={() => updateMask(activeMask.id, (m) => toggleMaskPathClosed(m))}
                    className="graphite-btn h-5 px-2 rounded text-[9.5px] cursor-pointer"
                  >
                    {activeMask.openPath ? 'Close Path' : 'Reopen Path'}
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateMask(activeMask.id, (m) =>
                        updateMaskAtFrame(m, localFrame, {
                          points: insertPointOnBezierSegment(
                            m.points ?? [],
                            selectedMaskPointIdx !== null ? selectedMaskPointIdx : 0,
                            0.5,
                            !m.openPath
                          ),
                        })
                      )
                    }
                    className="graphite-btn h-6 rounded text-[9.5px] cursor-pointer"
                  >
                    + Insert
                  </button>
                  <button
                    type="button"
                    disabled={activePoints.length <= (activeMask.openPath ? 1 : 3)}
                    onClick={() => {
                      const idx =
                        selectedMaskPointIdx !== null ? selectedMaskPointIdx : Math.max(0, activePoints.length - 1);
                      updateMask(activeMask.id, (m) =>
                        updateMaskAtFrame(m, localFrame, {
                          points: removeContourPoint(m.points ?? [], idx, Boolean(m.openPath)),
                        })
                      );
                      onSelectMaskPointIdx?.(null);
                    }}
                    className="graphite-btn h-6 rounded text-[9.5px] disabled:opacity-35 cursor-pointer"
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateMask(activeMask.id, (m) =>
                        updateMaskAtFrame(m, localFrame, {
                          points: smoothContourPoints(m.points ?? [], 0.35),
                        })
                      )
                    }
                    className="graphite-btn h-6 rounded text-[9.5px] cursor-pointer"
                  >
                    Smooth
                  </button>
                  <button
                    type="button"
                    data-testid="mask-auto-curve-btn"
                    title="Fit smooth centripetal Catmull-Rom Bezier tangents across all path points"
                    onClick={() =>
                      updateMask(activeMask.id, (m) =>
                        updateMaskAtFrame(m, localFrame, {
                          points: autoSmoothMaskPath(m.points ?? [], !m.openPath, 0.32),
                        })
                      )
                    }
                    className="graphite-btn h-6 rounded text-[9.5px] cursor-pointer"
                  >
                    Auto Curve
                  </button>
                </div>

                {/* Selected Point Numerical Coordinates & Handle Type */}
                {selectedPt && selectedMaskPointIdx !== null && (
                  <div className="pt-1.5 border-t border-[#303740] space-y-1.5">
                    <div className="flex items-center justify-between text-[9.5px] text-[#AAB1BA]">
                      <span>Point #{selectedMaskPointIdx + 1}</span>
                      <div className="flex items-center gap-1">
                        {(['corner', 'smooth', 'continuous', 'broken'] as MaskHandleMode[]).map((hm) => (
                          <button
                            key={hm}
                            type="button"
                            data-testid={`point-mode-${hm}`}
                            onClick={() =>
                              updateMask(activeMask.id, (m) =>
                                updateMaskAtFrame(m, localFrame, {
                                  points: convertMaskPointType(m.points ?? [], selectedMaskPointIdx, hm, !m.openPath),
                                })
                              )
                            }
                            className={`h-5 px-1.5 rounded text-[9px] capitalize border cursor-pointer ${
                              (selectedPt.handleMode ?? 'smooth') === hm
                                ? 'graphite-btn-active font-semibold'
                                : 'bg-[#15181D] text-[#AAB1BA] border-[#303740]'
                            }`}
                          >
                            {hm === 'continuous' ? 'Cont.' : hm}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <ScrubNumberField
                        label="Vertex X"
                        value={selectedPt.x}
                        min={0}
                        max={1}
                        step={0.005}
                        precision={3}
                        onChange={(nx) => {
                          updateMask(activeMask.id, (m) => ({
                            ...m,
                            points: (m.points ?? []).map((p, i) => {
                              if (i !== selectedMaskPointIdx) return p;
                              const dx = nx - p.x;
                              return { ...p, x: nx, inX: (p.inX ?? p.x) + dx, outX: (p.outX ?? p.x) + dx };
                            }),
                          }));
                        }}
                      />
                      <ScrubNumberField
                        label="Vertex Y"
                        value={selectedPt.y}
                        min={0}
                        max={1}
                        step={0.005}
                        precision={3}
                        onChange={(ny) => {
                          updateMask(activeMask.id, (m) => ({
                            ...m,
                            points: (m.points ?? []).map((p, i) => {
                              if (i !== selectedMaskPointIdx) return p;
                              const dy = ny - p.y;
                              return { ...p, y: ny, inY: (p.inY ?? p.y) + dy, outY: (p.outY ?? p.y) + dy };
                            }),
                          }));
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Join Separate Paths */}
                {joinableMasks.length > 0 && (
                  <label className="flex items-center justify-between gap-2 pt-1 border-t border-[#303740] text-[9.5px] text-[#AAB1BA]">
                    <span>Join With Path</span>
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        const otherId = e.target.value;
                        const other = masks.find((m) => m.id === otherId);
                        if (!other) return;
                        const joined = joinMaskPaths(activeMask, other);
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          masks: (c.masks ?? [])
                            .filter((m) => m.id !== other.id)
                            .map((m) => (m.id === activeMask.id ? joined : m)),
                        }));
                        e.target.value = '';
                      }}
                      className="h-5 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[9.5px] text-[#F0F2F5]"
                    >
                      <option value="">Select path…</option>
                      {joinableMasks.map((jm) => (
                        <option key={jm.id} value={jm.id} className="bg-[#111113]">
                          {jm.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}

            {/* Boolean Operation (Unified Strip including Difference) */}
            <div className="space-y-1.5">
              <span className="text-[10px] text-[#A5ADB8]">Boolean Operation</span>
              <UnifiedActionStrip
                ariaLabel="Mask boolean operations"
                size="xs"
                wrap
                className="w-full"
                items={MASK_BOOL_OPS.map((op) => ({
                  id: op.id,
                  label: op.label,
                  testId: `mask-bool-${op.id}`,
                  active: activeMask.operation === op.id,
                  onClick: () => updateMask(activeMask.id, (m) => ({ ...m, operation: op.id })),
                }))}
              />
            </div>

            {/* Temporal Keyframe Interpolation & Nested Parent Mask */}
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1 text-[10px] text-[#A5ADB8]">
                <span>Keyframe Easing</span>
                <select
                  aria-label="Mask temporal interpolation"
                  value={activeMask.temporalEasing ?? 'bezier'}
                  onChange={(e) =>
                    updateMask(activeMask.id, (m) => ({
                      ...m,
                      temporalEasing: e.target.value as MaskTemporalEasing,
                    }))
                  }
                  className="w-full h-6 px-1.5 rounded bg-[#12161B] border border-[#29313A] text-[10px] text-[#F0F2F5]"
                >
                  <option value="bezier" className="bg-[#181D23]">Bezier Curve</option>
                  <option value="ease-in-out" className="bg-[#181D23]">Ease In / Out</option>
                  <option value="linear" className="bg-[#181D23]">Linear</option>
                </select>
              </label>
              <label className="space-y-1 text-[10px] text-[#A5ADB8]">
                <span>Nested Parent</span>
                <select
                  aria-label="Parent nested mask"
                  value={activeMask.parentMaskId ?? ''}
                  onChange={(e) =>
                    updateMask(activeMask.id, (m) => ({
                      ...m,
                      parentMaskId: e.target.value || null,
                    }))
                  }
                  className="w-full h-6 px-1.5 rounded bg-[#12161B] border border-[#29313A] text-[10px] text-[#F0F2F5]"
                >
                  <option value="" className="bg-[#181D23]">None (Top Level)</option>
                  {masks
                    .filter((other) => other.id !== activeMask.id)
                    .map((other) => (
                      <option key={other.id} value={other.id} className="bg-[#181D23]">
                        {other.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1 text-[10px] text-[#A5ADB8]">
                <span>Target Scope</span>
                <select
                  value={activeMask.targetScope}
                  onChange={(e) =>
                    updateMask(activeMask.id, (m) => ({
                      ...m,
                      targetScope: e.target.value as ClipMaskLayer['targetScope'],
                    }))
                  }
                  className="w-full h-6 px-1.5 rounded bg-[#12161B] border border-[#29313A] text-[10px] text-[#F0F2F5]"
                >
                  <option value="all" className="bg-[#181D23]">All (Clip &amp; FX)</option>
                  <option value="clip" className="bg-[#181D23]">Clip Alpha Only</option>
                  <option value="effects" className="bg-[#181D23]">Selective FX Only</option>
                  <option value="grading" className="bg-[#181D23]">Grading Region</option>
                </select>
              </label>
              <label className="space-y-1 text-[10px] text-[#A5ADB8]">
                <span>Viewer Preview</span>
                <select
                  aria-label="Mask viewer preview mode"
                  value={maskViewerPreviewMode}
                  onChange={(e) => onChangeMaskViewerPreviewMode?.(e.target.value as MaskViewerPreviewMode)}
                  className="w-full h-6 px-1.5 rounded bg-[#12161B] border border-[#29313A] text-[10px] text-[#F0F2F5]"
                >
                  {MASK_VIEWER_PREVIEW_MODES.map((pm) => (
                    <option key={pm.id} value={pm.id} className="bg-[#181D23]">
                      {pm.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Configurable Mask Overlay Appearance (Viewer-only, never exported) */}
            <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-[#12161B] border border-[#29313A] text-[10px] text-[#A5ADB8]">
              <label className="flex items-center gap-1.5 shrink-0">
                <span>Overlay</span>
                <input
                  type="color"
                  aria-label="Mask overlay colour"
                  value={maskOverlayColor}
                  onChange={(e) => onChangeMaskOverlayColor?.(e.target.value)}
                  className="w-5 h-5 rounded cursor-pointer bg-transparent border border-[#303740]"
                />
              </label>
              <label className="flex-1 flex items-center gap-1.5 min-w-0">
                <span className="shrink-0">Opacity</span>
                <input
                  type="range"
                  aria-label="Mask overlay opacity"
                  min={5}
                  max={75}
                  value={Math.round(maskOverlayOpacity * 100)}
                  onChange={(e) => onChangeMaskOverlayOpacity?.(Number(e.target.value) / 100)}
                  className="flex-1 accent-[#8298B0]"
                />
                <span className="font-mono text-[9.5px] text-[#F0F2F5] w-7 text-right">
                  {Math.round(maskOverlayOpacity * 100)}%
                </span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <TactileToggle
                label="Invert Mask"
                checked={activeMask.invert}
                onChange={(invert) => updateMask(activeMask.id, (m) => ({ ...m, invert }))}
              />
              <TactileToggle
                label="Open Path"
                checked={Boolean(activeMask.openPath)}
                onChange={(openPath) => updateMask(activeMask.id, (m) => ({ ...m, openPath }))}
              />
            </div>

            {/* Hardware Rotary Deck for Feather / Expansion / Softness / Opacity */}
            <div className="graphite-well p-2 grid grid-cols-4 gap-1 justify-items-center">
              <RotaryKnob
                label="Feather"
                value={activeMask.feather}
                min={0}
                max={0.25}
                step={0.01}
                defaultValue={0.05}
                size={38}
                onChange={(feather) => updateMask(activeMask.id, (m) => ({ ...m, feather }))}
              />
              <RotaryKnob
                label="Expand"
                value={activeMask.expansion}
                min={-0.2}
                max={0.2}
                step={0.01}
                defaultValue={0}
                size={38}
                onChange={(expansion) => updateMask(activeMask.id, (m) => ({ ...m, expansion }))}
              />
              <RotaryKnob
                label="Softness"
                value={activeMask.edgeSoftness}
                min={0}
                max={1}
                step={0.02}
                defaultValue={0.2}
                size={38}
                onChange={(edgeSoftness) => updateMask(activeMask.id, (m) => ({ ...m, edgeSoftness }))}
              />
              <RotaryKnob
                label="Opacity"
                value={Math.round(activeMask.opacity * 100)}
                min={0}
                max={100}
                step={1}
                defaultValue={100}
                unit="%"
                size={38}
                onChange={(pct) => updateMask(activeMask.id, (m) => ({ ...m, opacity: pct / 100 }))}
              />
            </div>

            {/* Feather Profile & Mask Group */}
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-0.5 text-[9.5px] text-[#AAB1BA]">
                <span>Feather Profile</span>
                <select
                  data-testid="mask-feather-profile-select"
                  value={activeMask.featherProfile ?? 'gaussian'}
                  onChange={(e) =>
                    updateMask(activeMask.id, (m) => ({
                      ...m,
                      featherProfile: e.target.value as MaskFeatherProfile,
                    }))
                  }
                  className="h-6 px-1.5 rounded bg-[#14171C] border border-[#2C333D] text-[10px] text-[#E6EBF1] focus:outline-none focus:border-[#8298B0]"
                >
                  <option value="gaussian">Gaussian</option>
                  <option value="smooth">Smoothstep</option>
                  <option value="linear">Linear</option>
                  <option value="ease-in">Ease-In</option>
                  <option value="ease-out">Ease-Out</option>
                </select>
              </label>
              <label className="flex flex-col gap-0.5 text-[9.5px] text-[#AAB1BA]">
                <span>Mask Group</span>
                <input
                  type="text"
                  data-testid="mask-group-input"
                  value={activeMask.maskGroup ?? ''}
                  placeholder="Ungrouped"
                  onChange={(e) =>
                    updateMask(activeMask.id, (m) => ({
                      ...m,
                      maskGroup: e.target.value.trim() || undefined,
                    }))
                  }
                  className="h-6 px-1.5 rounded bg-[#14171C] border border-[#2C333D] text-[10px] text-[#E6EBF1] placeholder:text-[#66707C] focus:outline-none focus:border-[#8298B0]"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <PrecisionSlider
                label="Inner Feather"
                value={activeMask.innerFeather ?? activeMask.feather}
                min={0}
                max={0.25}
                step={0.005}
                defaultValue={activeMask.feather}
                onChange={(innerFeather) =>
                  updateMask(activeMask.id, (m) => updateMaskAtFrame(m, localFrame, { innerFeather }))
                }
              />
              <PrecisionSlider
                label="Outer Feather"
                value={activeMask.outerFeather ?? activeMask.feather}
                min={0}
                max={0.25}
                step={0.005}
                defaultValue={activeMask.feather}
                onChange={(outerFeather) =>
                  updateMask(activeMask.id, (m) => updateMaskAtFrame(m, localFrame, { outerFeather }))
                }
              />
            </div>

            <PrecisionSlider
              label="Mask Blur"
              value={activeMask.blur ?? 0}
              min={0}
              max={24}
              step={0.5}
              defaultValue={0}
              unit="px"
              onChange={(blur) => updateMask(activeMask.id, (m) => ({ ...m, blur }))}
            />
            {(activeMask.shape === 'freehand' || activeMask.shape === 'bezier') && (
              <PrecisionSlider
                label="Path Resolution"
                value={activeMask.pathResolution ?? 0.55}
                min={0.15}
                max={1}
                step={0.05}
                defaultValue={0.55}
                onChange={(pathResolution) => updateMask(activeMask.id, (m) => ({ ...m, pathResolution }))}
              />
            )}
            <PrecisionSlider
              label="Center X"
              value={activeMask.centerX}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0.5}
              onChange={(centerX) => updateMask(activeMask.id, (m) => ({ ...m, centerX }))}
            />
            <PrecisionSlider
              label="Center Y"
              value={activeMask.centerY}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0.5}
              onChange={(centerY) => updateMask(activeMask.id, (m) => ({ ...m, centerY }))}
            />
            <PrecisionSlider
              label="Width"
              value={activeMask.width}
              min={0.04}
              max={1}
              step={0.01}
              defaultValue={0.55}
              onChange={(width) => updateMask(activeMask.id, (m) => ({ ...m, width }))}
            />
            <PrecisionSlider
              label="Height"
              value={activeMask.height}
              min={0.04}
              max={1}
              step={0.01}
              defaultValue={0.55}
              onChange={(height) => updateMask(activeMask.id, (m) => ({ ...m, height }))}
            />
            <PrecisionSlider
              label="Rotation"
              value={activeMask.rotation}
              min={-180}
              max={180}
              step={1}
              defaultValue={0}
              unit="°"
              onChange={(rotation) => updateMask(activeMask.id, (m) => ({ ...m, rotation }))}
            />
            <PrecisionSlider
              label="Mask Density"
              value={activeMask.density ?? 1}
              min={0}
              max={1}
              step={0.02}
              defaultValue={1}
              onChange={(density) => updateMask(activeMask.id, (m) => ({ ...m, density }))}
            />
            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[#303740]">
              <TactileToggle
                label="Outline Preview"
                checked={activeMask.previewOutline !== false}
                onChange={(previewOutline) => updateMask(activeMask.id, (m) => ({ ...m, previewOutline }))}
              />
              <TactileToggle
                label="Fill Preview"
                checked={Boolean(activeMask.previewFill)}
                onChange={(previewFill) => updateMask(activeMask.id, (m) => ({ ...m, previewFill }))}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                const converted = convertMaskLayerToShape(activeMask);
                onUpdateClip(clip.id, (c) => ({
                  ...c,
                  shapes: [...(c.shapes ?? []), converted],
                }));
                onSelectShapeId(converted.id);
              }}
              className="w-full h-6 rounded-md bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10px] text-[#E6EBF2] font-medium cursor-pointer"
            >
              Convert Mask → Vector Shape
            </button>
          </div>
        )}
      </div>
    );
  }

  /* ======================= 3. ROTOSCOPING SECTOR (PEN TOOL + FREEHAND + AUTO SUBJECT) ======================= */
  if (mode === 'roto') {
    const rotoMasks = masks.filter(
      (m) =>
        m.isRotoscope ||
        m.shape === 'bezier' ||
        m.shape === 'b-spline' ||
        m.shape === 'polygon' ||
        m.shape === 'freehand' ||
        m.shape === 'auto-matte'
    );
    const activeRoto = rotoMasks.find((m) => m.id === selectedMaskId) ?? rotoMasks[0] ?? null;

    const createRotoContour = (shapeType: 'bezier' | 'b-spline' = 'bezier') => {
      const created = createMaskLayer(shapeType, {
        name: `${shapeType === 'b-spline' ? 'B-Spline' : 'Roto'} Contour ${rotoMasks.length + 1}`,
        isRotoscope: true,
        feather: 0.025,
        edgeSoftness: 0.3,
        chatterReduction: 0.25,
        edgeContrast: 0.2,
        spillSuppression: 0.15,
      });
      onUpdateClip(clip.id, (c) => ({
        ...c,
        masks: [...(c.masks ?? []), upsertMaskKeyframe(created, localFrame)],
      }));
      onSelectMaskId(created.id);
      setMaskMode('select');
    };

    const moveRotoOrder = (rotoId: string, dir: -1 | 1) => {
      const idx = masks.findIndex((m) => m.id === rotoId);
      const rotoIdx = rotoMasks.findIndex((m) => m.id === rotoId);
      const targetRoto = rotoMasks[rotoIdx + dir];
      if (idx === -1 || !targetRoto) return;
      const targetIdx = masks.findIndex((m) => m.id === targetRoto.id);
      if (targetIdx === -1) return;
      onUpdateClip(clip.id, (c) => {
        const next = [...(c.masks ?? [])];
        const [moved] = next.splice(idx, 1);
        next.splice(targetIdx, 0, moved);
        return { ...c, masks: next };
      });
    };

    const duplicateRotoSpline = (source: ClipMaskLayer) => {
      const copy: ClipMaskLayer = {
        ...source,
        id: `mask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: `${source.name} Copy`,
        points: source.points ? source.points.map((pt) => ({ ...pt })) : undefined,
        keyframes: source.keyframes
          ? source.keyframes.map((kf) => ({
              ...kf,
              points: kf.points ? kf.points.map((pt) => ({ ...pt })) : undefined,
            }))
          : undefined,
        frameConfidence: source.frameConfidence ? { ...source.frameConfidence } : undefined,
        frameStatus: source.frameStatus ? { ...source.frameStatus } : undefined,
      };
      onUpdateClip(clip.id, (c) => ({ ...c, masks: [...(c.masks ?? []), copy] }));
      onSelectMaskId(copy.id);
    };

    const deleteRotoSpline = (rotoId: string) => {
      onUpdateClip(clip.id, (c) => ({
        ...c,
        masks: (c.masks ?? []).filter((m) => m.id !== rotoId),
      }));
      if (selectedMaskId === rotoId) {
        const remaining = rotoMasks.find((m) => m.id !== rotoId);
        onSelectMaskId(remaining?.id ?? null);
      }
    };

    const commitRotoRename = (rotoId: string) => {
      const trimmed = renameRotoDraft.trim();
      if (trimmed) {
        updateMask(rotoId, (m) => ({ ...m, name: trimmed }));
      }
      setRenamingRotoId(null);
    };

    const primaryToolBtn = (active: boolean) =>
      `h-6 px-1.5 rounded-[4px] border text-[10px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-40 ${
        active
          ? 'bg-white/[0.12] border-white/[0.22] text-white'
          : 'bg-white/[0.025] border-white/[0.06] text-[#B8C0CC] hover:text-white hover:bg-white/[0.07]'
      }`;

    return (
      <div className="divide-y divide-white/[0.06]" data-testid="roto-inspector">
        {/* A. Header & Primary Tool Selection */}
        <section className="px-1.5 pt-0.5 pb-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[#E8EAEE] flex items-center gap-1.5">
              <Scissors className="w-3.5 h-3.5 text-[#9AA2AE]" />
              <span>Rotoscope</span>
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="add-roto-bspline-btn"
                onClick={() => createRotoContour('b-spline')}
                className="h-5 px-2 rounded-[4px] bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-[9.5px] font-medium text-[#C8CFD9] hover:text-white cursor-pointer transition-colors"
              >
                + B-Spline
              </button>
              <button
                type="button"
                data-testid="add-roto-contour-btn"
                onClick={() => createRotoContour('bezier')}
                className="h-5 px-2 rounded-[4px] bg-white/[0.11] hover:bg-white/[0.16] border border-white/[0.18] text-[9.5px] font-medium text-white flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>New Roto</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1" role="toolbar" aria-label="Rotoscope primary tools">
            <button
              type="button"
              data-testid="roto-mode-pen"
              aria-pressed={effectiveMaskMode === 'pen'}
              onClick={() => setMaskMode(effectiveMaskMode === 'pen' ? 'select' : 'pen')}
              className={primaryToolBtn(effectiveMaskMode === 'pen')}
            >
              <PenTool className="w-3 h-3" />
              <span>Pen</span>
            </button>
            <button
              type="button"
              data-testid="toggle-freehand-roto-draw"
              aria-pressed={effectiveMaskMode === 'freehand'}
              onClick={() => setMaskMode(effectiveMaskMode === 'freehand' ? 'select' : 'freehand')}
              className={primaryToolBtn(effectiveMaskMode === 'freehand')}
            >
              <Brush className="w-3 h-3" />
              <span>Trace</span>
            </button>
            <button
              type="button"
              data-testid="roto-mode-select"
              aria-pressed={effectiveMaskMode === 'select'}
              onClick={() => setMaskMode('select')}
              className={primaryToolBtn(effectiveMaskMode === 'select')}
            >
              <MousePointer2 className="w-3 h-3" />
              <span>Edit Pt</span>
            </button>
            <button
              type="button"
              data-testid="roto-brush-add-btn"
              title="Paint Foreground Selection Brush directly on viewer"
              aria-pressed={effectiveMaskMode === 'roto-brush-add'}
              onClick={() => setMaskMode(effectiveMaskMode === 'roto-brush-add' ? 'select' : 'roto-brush-add')}
              className={primaryToolBtn(effectiveMaskMode === 'roto-brush-add')}
            >
              <Plus className="w-3 h-3" />
              <span>Brush +</span>
            </button>
            <button
              type="button"
              data-testid="roto-brush-sub-btn"
              title="Paint Background Subtraction Brush directly on viewer"
              aria-pressed={effectiveMaskMode === 'roto-brush-sub'}
              onClick={() => setMaskMode(effectiveMaskMode === 'roto-brush-sub' ? 'select' : 'roto-brush-sub')}
              className={primaryToolBtn(effectiveMaskMode === 'roto-brush-sub')}
            >
              <Minus className="w-3 h-3" />
              <span>Brush −</span>
            </button>
            <button
              type="button"
              disabled={autoProgress !== null}
              onClick={() => void runIntelligentAutoMask('subject', null, null, true)}
              className={primaryToolBtn(false)}
              title="Auto-isolate subject matte"
            >
              <Wand2 className="w-3 h-3" />
              <span className="truncate">
                {autoProgress !== null ? `${Math.round(autoProgress * 100)}%` : 'Auto-Isolate'}
              </span>
            </button>
          </div>

          {/* B. Viewer Preview Mode */}
          <div className="space-y-1 pt-0.5">
            <span className="text-[10px] text-[#8E96A3]">Preview</span>
            <div
              className="grid grid-cols-5 gap-px rounded-[4px] bg-white/[0.05] p-0.5"
              role="group"
              aria-label="Rotoscope preview modes"
            >
              {MASK_VIEWER_PREVIEW_MODES.map((pm) => {
                const active = maskViewerPreviewMode === pm.id;
                return (
                  <button
                    key={pm.id}
                    type="button"
                    data-testid={`roto-preview-${pm.id}`}
                    aria-pressed={active}
                    onClick={() => onChangeMaskViewerPreviewMode?.(pm.id)}
                    className={`h-5 rounded-[3px] text-[9.5px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-white/[0.14] text-white'
                        : 'text-[#9AA2AE] hover:text-[#E6E9EE] hover:bg-white/[0.05]'
                    }`}
                  >
                    {pm.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* C. Spline Management */}
        {rotoMasks.length > 0 && (
          <section className="px-1.5 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-[0.06em] text-[#8E96A3]">Splines</span>
              <span className="text-[9.5px] font-mono tabular-nums text-[#7C8491]">
                {rotoMasks.length}
              </span>
            </div>
            <div className="rounded-[5px] border border-white/[0.06] bg-black/20 divide-y divide-white/[0.04] overflow-hidden">
              {rotoMasks.map((rm, idx) => {
                const isSel = activeRoto?.id === rm.id;
                const isRenaming = renamingRotoId === rm.id;
                return (
                  <div
                    key={rm.id}
                    onClick={() => onSelectMaskId(rm.id)}
                    className={`h-7 px-1.5 flex items-center justify-between gap-1 cursor-pointer transition-colors ${
                      isSel ? 'bg-white/[0.08]' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateMask(rm.id, (m) => ({ ...m, enabled: !m.enabled }));
                        }}
                        aria-label={rm.enabled ? `Hide ${rm.name}` : `Show ${rm.name}`}
                        title={rm.enabled ? 'Hide spline' : 'Show spline'}
                        className="w-4 h-4 flex items-center justify-center text-[#9AA2AE] hover:text-white shrink-0 cursor-pointer"
                      >
                        {rm.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-45" />}
                      </button>
                      {isRenaming ? (
                        <input
                          type="text"
                          autoFocus
                          value={renameRotoDraft}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameRotoDraft(e.target.value)}
                          onBlur={() => commitRotoRename(rm.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRotoRename(rm.id);
                            if (e.key === 'Escape') setRenamingRotoId(null);
                          }}
                          className="flex-1 min-w-0 h-5 px-1 rounded-[3px] bg-[#0F1216] border border-[#8FA3B8]/60 text-[10.5px] text-white outline-none"
                        />
                      ) : (
                        <span
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setRenamingRotoId(rm.id);
                            setRenameRotoDraft(rm.name);
                          }}
                          title="Double-click to rename"
                          className={`text-[10.5px] truncate ${
                            !rm.enabled
                              ? 'text-[#737D88] line-through'
                              : isSel
                                ? 'text-white font-medium'
                                : 'text-[#C8CFD9]'
                          }`}
                        >
                          {rm.name}
                        </span>
                      )}
                    </div>
                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveRotoOrder(rm.id, -1)}
                        aria-label={`Move ${rm.name} up`}
                        title="Move up"
                        className="w-4 h-4 rounded flex items-center justify-center text-[#8E96A3] hover:text-white disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowUp className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === rotoMasks.length - 1}
                        onClick={() => moveRotoOrder(rm.id, 1)}
                        aria-label={`Move ${rm.name} down`}
                        title="Move down"
                        className="w-4 h-4 rounded flex items-center justify-center text-[#8E96A3] hover:text-white disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowDown className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => duplicateRotoSpline(rm)}
                        aria-label={`Duplicate ${rm.name}`}
                        title="Duplicate spline"
                        className="w-4 h-4 rounded flex items-center justify-center text-[#8E96A3] hover:text-white cursor-pointer"
                      >
                        <Copy className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteRotoSpline(rm.id)}
                        aria-label={`Delete ${rm.name}`}
                        title="Delete spline"
                        className="w-4 h-4 rounded flex items-center justify-center text-[#8E96A3] hover:text-red-300 cursor-pointer"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {activeRoto ? (
          <>
            {/* D. Active Spline & Point Tools */}
            <section className="px-1.5 py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[#E8EAEE] truncate">{activeRoto.name}</p>
                  <p className="text-[9.5px] font-mono tabular-nums text-[#8A929E]">
                    {(activeRoto.points ?? []).length} pts · {(activeRoto.keyframes ?? []).length} kf
                    {activeRoto.trackingConfidence !== undefined
                      ? ` · ${Math.round(activeRoto.trackingConfidence * 100)}%`
                      : ''}
                  </p>
                </div>
                <div className="inline-flex items-center rounded-[4px] border border-white/[0.07] bg-white/[0.025] shrink-0">
                  <button
                    type="button"
                    onClick={() => jumpMaskKeyframe(activeRoto, 'prev')}
                    title="Previous roto keyframe"
                    className="w-5 h-5 inline-flex items-center justify-center text-[#9AA2AE] hover:text-white cursor-pointer"
                  >
                    <ChevronLeft className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateMask(activeRoto.id, (m) => upsertMaskKeyframe(m, localFrame, { confidence: 1 }))
                    }
                    title="Record manual keyframe override at current frame"
                    className="h-5 px-1.5 text-[9.5px] font-mono tabular-nums inline-flex items-center gap-1 text-[#E6E9EE] hover:bg-white/[0.06] cursor-pointer border-x border-white/[0.06]"
                  >
                    <Diamond className="w-2.5 h-2.5" />
                    <span>F{localFrame}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpMaskKeyframe(activeRoto, 'next')}
                    title="Next roto keyframe"
                    className="w-5 h-5 inline-flex items-center justify-center text-[#9AA2AE] hover:text-white cursor-pointer"
                  >
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {activeRoto.rotoBrushMatte && (
                <div className="flex items-center justify-between px-2 py-1 rounded-[4px] bg-white/[0.03] border border-white/[0.06] text-[9.5px]">
                  <span className="text-[#9AA2AE]">Roto brush matte active</span>
                  <button
                    type="button"
                    onClick={() => updateMask(activeRoto.id, (m) => ({ ...m, rotoBrushMatte: undefined }))}
                    className="text-[#E6E9EE] hover:underline cursor-pointer"
                  >
                    Clear Brush
                  </button>
                </div>
              )}

              {activeRoto.shape === 'auto-matte' ? (
                <button
                  type="button"
                  onClick={() => {
                    const matteObj = activeRoto.autoMaskMatte;
                    if (!matteObj) return;
                    const fit = convertAutoMatteToBezierPath(
                      matteObj.data,
                      matteObj.width,
                      matteObj.height,
                      0.7
                    );
                    if (fit.points.length >= 3) {
                      updateMask(activeRoto.id, (m) =>
                        upsertMaskKeyframe(
                          {
                            ...m,
                            shape: 'bezier',
                            points: fit.points,
                            centerX: fit.centerX,
                            centerY: fit.centerY,
                            width: fit.width,
                            height: fit.height,
                            openPath: false,
                          },
                          localFrame
                        )
                      );
                      setMaskMode('select');
                    }
                  }}
                  className="w-full h-6 px-2 rounded-[4px] bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[10px] font-medium text-[#E6E9EE] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <PenTool className="w-3 h-3" />
                  <span>Convert Subject Matte to Editable Path</span>
                </button>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-[#8E96A3]">Point Tools</span>
                    <button
                      type="button"
                      onClick={() => updateMask(activeRoto.id, (m) => toggleMaskPathClosed(m))}
                      className="text-[9.5px] font-mono text-[#9AA2AE] hover:text-white cursor-pointer"
                      title="Toggle contour between closed and open path"
                    >
                      {activeRoto.openPath ? 'Open Path' : 'Closed Path'}
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    <button
                      type="button"
                      data-testid="roto-mode-convert"
                      aria-pressed={effectiveMaskMode === 'convert'}
                      onClick={() => setMaskMode(effectiveMaskMode === 'convert' ? 'select' : 'convert')}
                      className={primaryToolBtn(effectiveMaskMode === 'convert')}
                    >
                      Convert
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateMask(activeRoto.id, (m) => ({
                          ...m,
                          points: addContourPoint(m.points ?? [], 0),
                        }))
                      }
                      className={primaryToolBtn(false)}
                    >
                      + Point
                    </button>
                    <button
                      type="button"
                      disabled={(activeRoto.points ?? []).length <= 3}
                      onClick={() =>
                        updateMask(activeRoto.id, (m) => ({
                          ...m,
                          points: removeContourPoint(m.points ?? [], Math.max(0, (m.points ?? []).length - 1)),
                        }))
                      }
                      className={primaryToolBtn(false)}
                    >
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateMask(activeRoto.id, (m) => ({
                          ...m,
                          points: smoothContourPoints(m.points ?? [], 0.35),
                        }))
                      }
                      className={primaryToolBtn(false)}
                    >
                      Smooth
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* E. Motion Tracking (Single Progress Bar) */}
            <section className="px-1.5 py-2.5 space-y-2" data-testid="roto-tracking-panel">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] uppercase tracking-[0.06em] text-[#8E96A3]">Tracking</span>
                <div className="flex items-center gap-1.5">
                  {(() => {
                    const frameStatus = activeRoto.frameStatus?.[localFrame] ?? activeRoto.trackingStatus;
                    if (!frameStatus) return null;
                    const tone =
                      frameStatus === 'lost'
                        ? 'text-red-300 bg-red-500/12 border-red-400/35'
                        : frameStatus === 'occluded' || frameStatus === 'low-confidence'
                          ? 'text-amber-300 bg-amber-500/12 border-amber-400/35'
                          : 'text-emerald-300 bg-emerald-500/12 border-emerald-400/30';
                    return (
                      <span
                        data-testid="roto-tracking-status"
                        className={`px-1.5 py-px rounded-[3px] border text-[8.5px] font-mono uppercase tracking-wide ${tone}`}
                      >
                        {frameStatus}
                      </span>
                    );
                  })()}
                  {activeRoto.frameConfidence?.[localFrame] !== undefined && (
                    <span
                      data-testid="roto-tracking-confidence"
                      className="text-[9.5px] font-mono tabular-nums text-[#8FA3B8]"
                      title="Per-frame tracking confidence at current playhead frame"
                    >
                      {Math.round(activeRoto.frameConfidence[localFrame] * 100)}%
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1" role="group" aria-label="Motion tracking directions">
                <button
                  type="button"
                  disabled={Boolean(rotoProgress)}
                  onClick={() => void runAsyncRotoPropagate(activeRoto, 'backward', 24)}
                  className={primaryToolBtn(false)}
                >
                  <Rewind className="w-2.5 h-2.5" />
                  <span>−24f</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(rotoProgress)}
                  onClick={() => void runAsyncRotoPropagate(activeRoto, 'backward', 12)}
                  className={primaryToolBtn(false)}
                >
                  <Rewind className="w-2.5 h-2.5" />
                  <span>−12f</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(rotoProgress)}
                  onClick={() => void runAsyncRotoPropagate(activeRoto, 'forward', 12)}
                  className={primaryToolBtn(false)}
                >
                  <span>+12f</span>
                  <FastForward className="w-2.5 h-2.5" />
                </button>
                <button
                  type="button"
                  disabled={Boolean(rotoProgress)}
                  onClick={() => void runAsyncRotoPropagate(activeRoto, 'forward', 24)}
                  className={primaryToolBtn(false)}
                >
                  <span>+24f</span>
                  <FastForward className="w-2.5 h-2.5" />
                </button>
              </div>

              {rotoProgress && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9.5px] font-mono tabular-nums text-[#B8C0CC]">
                      Tracking {rotoProgress.completed}/{rotoProgress.total}f
                      {rotoProgress.confidence !== undefined
                        ? ` · ${Math.round(rotoProgress.confidence * 100)}% match`
                        : ''}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-testid="roto-track-pause"
                        onClick={() => {
                          rotoPauseRef.current = true;
                        }}
                        className="h-5 px-1.5 rounded-[3px] bg-amber-500/15 border border-amber-400/35 text-[9.5px] text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                      >
                        Pause
                      </button>
                      <button
                        type="button"
                        data-testid="roto-track-cancel"
                        onClick={() => rotoAbortRef.current?.abort()}
                        className="h-5 px-1.5 rounded-[3px] bg-red-500/15 border border-red-400/35 text-[9.5px] text-red-200 hover:bg-red-500/25 cursor-pointer"
                      >
                        Stop
                      </button>
                    </div>
                  </div>
                  <div className="h-[2px] rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full bg-[#8FA3B8] transition-all duration-100"
                      style={{
                        width: `${Math.min(100, Math.round((rotoProgress.completed / Math.max(1, rotoProgress.total)) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {rotoPausedState && rotoPausedState.maskId === activeRoto.id && !rotoProgress && (
                <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-[4px] bg-white/[0.03] border border-white/[0.07] text-[9.5px]">
                  <span className="text-[#C8CFD9]">
                    Paused F{rotoPausedState.pausedAtFrame} · adjust then resume
                  </span>
                  <button
                    type="button"
                    data-testid="roto-track-resume"
                    onClick={() =>
                      void runAsyncRotoPropagate(
                        activeRoto,
                        rotoPausedState.direction,
                        rotoPausedState.remainingFrames,
                        localFrame
                      )
                    }
                    className="h-5 px-2 rounded-[3px] bg-white/[0.09] border border-[#8FA3B8]/60 text-[9.5px] text-white hover:bg-white/[0.14] cursor-pointer shrink-0"
                  >
                    Resume ({rotoPausedState.remainingFrames}f)
                  </button>
                </div>
              )}

              {activeRoto.trackingErrorNote && (
                <div
                  data-testid="roto-tracking-error-note"
                  className="px-2 py-1 rounded-[4px] bg-amber-500/10 border border-amber-400/30 text-[9.5px] text-amber-200 leading-snug"
                >
                  {activeRoto.trackingErrorNote}
                </div>
              )}

              {activeRoto.keyframes && activeRoto.keyframes.length >= 2 && (
                <button
                  type="button"
                  data-testid="roto-blend-correction-btn"
                  onClick={() =>
                    updateMask(activeRoto.id, (m) =>
                      correctTrackedMaskAtFrame(
                        m,
                        localFrame,
                        {
                          points: m.points,
                          centerX: m.centerX,
                          centerY: m.centerY,
                        },
                        4
                      )
                    )
                  }
                  className="w-full h-6 rounded-[4px] bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-[10px] font-medium text-[#C8CFD9] hover:text-white cursor-pointer"
                  title="Smoothly propagate your manual correction on this frame across ±4 neighboring tracked frames"
                >
                  Blend Manual Correction (±4f)
                </button>
              )}

              <label className="flex items-center justify-between gap-2 text-[10.5px] text-[#9AA2AE] pt-0.5">
                <span>Solver</span>
                <select
                  value={activeRoto.trackingMode ?? 'optical-flow'}
                  onChange={(e) =>
                    updateMask(activeRoto.id, (m) => ({
                      ...m,
                      trackingMode: e.target.value as 'point' | 'planar' | 'optical-flow',
                    }))
                  }
                  className="h-6 px-1.5 rounded-[4px] bg-[#12151A] border border-white/[0.08] text-[10px] text-[#E6E9EE]"
                >
                  <option value="optical-flow" className="bg-[#191C20]">Optical-Flow Hybrid</option>
                  <option value="planar" className="bg-[#191C20]">Planar Affine (Scale + Rot)</option>
                  <option value="point" className="bg-[#191C20]">Point Patch Translation</option>
                </select>
              </label>
            </section>

            {/* F. Matte Refinement */}
            <section className="px-1.5 py-2.5 space-y-2">
              <span className="text-[10px] uppercase tracking-[0.06em] text-[#8E96A3] block">
                Matte Refinement
              </span>
              <div className="space-y-2">
                <PrecisionSlider
                  label="Feather"
                  value={activeRoto.feather}
                  min={0}
                  max={0.18}
                  step={0.005}
                  precision={3}
                  defaultValue={0.025}
                  onChange={(feather) => updateMask(activeRoto.id, (m) => ({ ...m, feather }))}
                />
                <PrecisionSlider
                  label="Edge Shift / Choke"
                  value={activeRoto.edgeShift ?? 0}
                  min={-0.12}
                  max={0.12}
                  step={0.004}
                  precision={3}
                  defaultValue={0}
                  onChange={(edgeShift) => updateMask(activeRoto.id, (m) => ({ ...m, edgeShift }))}
                />
                <PrecisionSlider
                  label="Edge Smoothness"
                  value={activeRoto.edgeSoftness}
                  min={0}
                  max={1}
                  step={0.02}
                  precision={2}
                  defaultValue={0.3}
                  onChange={(edgeSoftness) => updateMask(activeRoto.id, (m) => ({ ...m, edgeSoftness }))}
                />
                <PrecisionSlider
                  label="Edge Contrast"
                  value={activeRoto.edgeContrast ?? 0}
                  min={0}
                  max={1}
                  step={0.02}
                  precision={2}
                  defaultValue={0.2}
                  onChange={(edgeContrast) => updateMask(activeRoto.id, (m) => ({ ...m, edgeContrast }))}
                />
                <PrecisionSlider
                  label="Fine Detail / Hair"
                  value={activeRoto.fineDetailRecovery ?? 0}
                  min={0}
                  max={1}
                  step={0.02}
                  precision={2}
                  defaultValue={0.25}
                  onChange={(fineDetailRecovery) => updateMask(activeRoto.id, (m) => ({ ...m, fineDetailRecovery }))}
                />
                <PrecisionSlider
                  label="Matte Cleanup"
                  value={activeRoto.matteCleanup ?? 0}
                  min={0}
                  max={1}
                  step={0.02}
                  precision={2}
                  defaultValue={0.15}
                  onChange={(matteCleanup) => updateMask(activeRoto.id, (m) => ({ ...m, matteCleanup }))}
                />
                <PrecisionSlider
                  label="Chatter Reduction"
                  value={activeRoto.chatterReduction ?? 0}
                  min={0}
                  max={1}
                  step={0.02}
                  precision={2}
                  defaultValue={0.25}
                  onChange={(chatterReduction) => updateMask(activeRoto.id, (m) => ({ ...m, chatterReduction }))}
                />
                <PrecisionSlider
                  label="Spill Suppression"
                  value={activeRoto.spillSuppression ?? 0}
                  min={0}
                  max={1}
                  step={0.02}
                  precision={2}
                  defaultValue={0.15}
                  onChange={(spillSuppression) => updateMask(activeRoto.id, (m) => ({ ...m, spillSuppression }))}
                />
                <PrecisionSlider
                  label="Matte Opacity"
                  value={activeRoto.density ?? 1}
                  min={0}
                  max={1}
                  step={0.02}
                  precision={2}
                  defaultValue={1}
                  onChange={(density) => updateMask(activeRoto.id, (m) => ({ ...m, density }))}
                />
                <PrecisionSlider
                  label="Motion Blur Samples"
                  value={activeRoto.motionBlurSamples ?? 0}
                  min={0}
                  max={9}
                  step={1}
                  precision={0}
                  defaultValue={0}
                  onChange={(motionBlurSamples) => updateMask(activeRoto.id, (m) => ({ ...m, motionBlurSamples }))}
                />
              </div>

              <div className="pt-1.5 space-y-1.5 border-t border-white/[0.05]">
                <TactileToggle
                  label="Holdout Shape (Exclude)"
                  checked={Boolean(activeRoto.isHoldout)}
                  onChange={(isHoldout) => updateMask(activeRoto.id, (m) => ({ ...m, isHoldout }))}
                />
                <TactileToggle
                  label="Invert Subject Matte"
                  checked={activeRoto.invert}
                  onChange={(invert) => updateMask(activeRoto.id, (m) => ({ ...m, invert }))}
                />
              </div>
            </section>
          </>
        ) : (
          <section className="px-2 py-5 text-center space-y-2.5">
            <p className="text-[11px] font-medium text-[#CFD5DE]">No rotoscope spline on this clip</p>
            <p className="text-[10px] text-[#8A929E] max-w-[220px] mx-auto leading-relaxed">
              Create a Bezier or B-Spline contour, trace freehand in the viewer, or auto-isolate the subject.
            </p>
            <div className="flex items-center justify-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => createRotoContour('bezier')}
                className="h-6 px-2.5 rounded-[4px] bg-white/[0.09] hover:bg-white/[0.15] border border-white/[0.16] text-[10px] font-medium text-white cursor-pointer"
              >
                New Spline
              </button>
              <button
                type="button"
                disabled={autoProgress !== null}
                onClick={() => void runIntelligentAutoMask('subject', null, null, true)}
                className="h-6 px-2.5 rounded-[4px] bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-[10px] font-medium text-[#C8CFD9] cursor-pointer"
              >
                Auto-Isolate
              </button>
            </div>
          </section>
        )}
      </div>
    );
  }

  /* ======================= 4. VECTOR SHAPES SECTOR ======================= */
  const activeShape = shapes.find((s) => s.id === selectedShapeId) ?? shapes[0] ?? null;

  const addShape = (shapeType: VectorShapeType) => {
    if (onCreateShapeLayer) {
      onCreateShapeLayer(shapeType);
      return;
    }
    const created = createVectorShape(shapeType, {
      name: `${shapeType.replace('-', ' ').replace(/\b\w/g, (c) => c.toUpperCase())} ${shapes.length + 1}`,
    });
    onUpdateClip(clip.id, (c) => ({ ...c, shapes: [...(c.shapes ?? []), created] }));
    onSelectShapeId(created.id);
  };

  const moveShape = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= shapes.length) return;
    onUpdateClip(clip.id, (c) => {
      const next = [...(c.shapes ?? [])];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return { ...c, shapes: next };
    });
  };

  return (
    <div className="space-y-2.5" data-testid="shapes-inspector">
      <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] p-2 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-[#E8EAEE] flex items-center gap-1.5">
            <Shapes className="w-3.5 h-3.5 text-[#9AA2AE]" />
            <span>Vector Shapes</span>
          </span>
          <span className="text-[9.5px] font-mono tabular-nums text-[#8A929E]">{shapes.length}</span>
        </div>
        <UnifiedActionStrip
          ariaLabel="Add vector shapes"
          size="xs"
          wrap
          className="w-full"
          items={VECTOR_SHAPE_OPTIONS.map((opt) => ({
            id: opt.id,
            label: opt.label,
            testId: `add-shape-${opt.id}`,
            title: `Add ${opt.label} vector shape`,
            onClick: () => addShape(opt.id),
          }))}
        />
      </div>

      {shapes.length > 0 && (
        <div className="rounded-[6px] bg-black/20 border border-white/[0.07] overflow-hidden divide-y divide-white/[0.05]">
          {shapes.map((sh, idx) => {
            const isSel = activeShape?.id === sh.id;
            return (
              <div
                key={sh.id}
                onClick={() => onSelectShapeId(sh.id)}
                className={`px-2.5 py-1.5 flex items-center justify-between gap-1.5 cursor-pointer ${
                  isSel ? 'bg-[#272D34]' : 'hover:bg-[#272D34]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span
                    className="w-3 h-3 rounded-sm border border-white/30 shrink-0"
                    style={{ backgroundColor: sh.fillEnabled ? sh.fillColor : 'transparent' }}
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[#F0F2F5] truncate">{sh.name}</div>
                    <div className="text-[9px] font-mono text-[#737D88]">
                      {sh.type} · {sh.blendMode} · {(sh.keyframes ?? []).length}kf
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveShape(idx, -1)}
                    className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white disabled:opacity-25 cursor-pointer"
                  >
                    <ArrowUp className="w-2.5 h-2.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === shapes.length - 1}
                    onClick={() => moveShape(idx, 1)}
                    className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white disabled:opacity-25 cursor-pointer"
                  >
                    <ArrowDown className="w-2.5 h-2.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateShape(sh.id, (s) => ({ ...s, enabled: !s.enabled }))}
                    className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                  >
                    {sh.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-40" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        shapes: (c.shapes ?? []).filter((x) => x.id !== sh.id),
                      }));
                      if (selectedShapeId === sh.id) onSelectShapeId(null);
                    }}
                    className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-red-300 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {activeShape && (
        <div className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] p-2 space-y-2">
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.06]">
            <input
              type="text"
              aria-label="Shape layer name"
              value={activeShape.name}
              onChange={(e) => updateShape(activeShape.id, (s) => ({ ...s, name: e.target.value }))}
              className="flex-1 min-w-0 h-6 px-2 rounded-[4px] bg-[#12151A] border border-white/[0.08] text-[10.5px] font-medium text-[#E8EAEE]"
            />
            <button
              type="button"
              onClick={() => updateShape(activeShape.id, (s) => upsertVectorShapeKeyframe(s, localFrame))}
              title="Keyframe shape transform & opacity at playhead"
              className="graphite-btn h-6 px-2 rounded-md text-[10px] flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Diamond className="w-2.5 h-2.5 text-[#F0F2F5]" />
              <span>KF F{localFrame}</span>
            </button>
          </div>

          <div className="graphite-well p-2 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <TactileToggle
                label="Fill"
                checked={activeShape.fillEnabled}
                onChange={(fillEnabled) => updateShape(activeShape.id, (s) => ({ ...s, fillEnabled }))}
              />
              <TactileToggle
                label="Gradient"
                checked={activeShape.gradientEnabled}
                onChange={(gradientEnabled) => updateShape(activeShape.id, (s) => ({ ...s, gradientEnabled }))}
              />
            </div>
            {onToggleShapeAnchor && (
              <TactileToggle
                label="Show Anchor Point Indicator"
                checked={showShapeAnchor}
                onChange={() => onToggleShapeAnchor()}
              />
            )}
            {activeShape.fillEnabled && (
              <div className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                <label className="flex items-center gap-1.5">
                  <span>{activeShape.gradientEnabled ? 'Start' : 'Colour'}</span>
                  <input
                    type="color"
                    value={activeShape.fillColor}
                    onChange={(e) => updateShape(activeShape.id, (s) => ({ ...s, fillColor: e.target.value }))}
                    className="w-7 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
                  />
                </label>
                {activeShape.gradientEnabled && (
                  <label className="flex items-center gap-1.5">
                    <span>End</span>
                    <input
                      type="color"
                      value={activeShape.gradientEnd}
                      onChange={(e) =>
                        updateShape(activeShape.id, (s) => ({ ...s, gradientEnd: e.target.value }))
                      }
                      className="w-7 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
                    />
                  </label>
                )}
              </div>
            )}
          </div>

          <div className="graphite-well p-2 space-y-2">
            <div className="flex items-center justify-between">
              <TactileToggle
                label="Stroke"
                checked={activeShape.strokeEnabled}
                onChange={(strokeEnabled) => updateShape(activeShape.id, (s) => ({ ...s, strokeEnabled }))}
              />
              {activeShape.strokeEnabled && (
                <input
                  type="color"
                  aria-label="Stroke colour"
                  value={activeShape.strokeColor}
                  onChange={(e) => updateShape(activeShape.id, (s) => ({ ...s, strokeColor: e.target.value }))}
                  className="w-7 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
                />
              )}
            </div>
            {activeShape.strokeEnabled && (
              <PrecisionSlider
                label="Stroke Width"
                value={activeShape.strokeWidth}
                min={1}
                max={32}
                step={0.5}
                defaultValue={3}
                unit="px"
                onChange={(strokeWidth) => updateShape(activeShape.id, (s) => ({ ...s, strokeWidth }))}
              />
            )}
          </div>

          <PrecisionSlider label="Position X" value={activeShape.x} min={0} max={1} step={0.01} defaultValue={0.5} onChange={(x) => updateShape(activeShape.id, (s) => ({ ...s, x }))} />
          <PrecisionSlider label="Position Y" value={activeShape.y} min={0} max={1} step={0.01} defaultValue={0.5} onChange={(y) => updateShape(activeShape.id, (s) => ({ ...s, y }))} />
          <PrecisionSlider label="Width" value={activeShape.width} min={0.03} max={1} step={0.01} defaultValue={0.32} onChange={(width) => updateShape(activeShape.id, (s) => ({ ...s, width }))} />
          <PrecisionSlider label="Height" value={activeShape.height} min={0.03} max={1} step={0.01} defaultValue={0.28} onChange={(height) => updateShape(activeShape.id, (s) => ({ ...s, height }))} />
          <PrecisionSlider label="Rotation" value={activeShape.rotation} min={-180} max={180} step={1} defaultValue={0} unit="°" onChange={(rotation) => updateShape(activeShape.id, (s) => ({ ...s, rotation }))} />
          <PrecisionSlider label="Opacity" value={activeShape.opacity} min={0} max={1} step={0.02} defaultValue={0.92} onChange={(opacity) => updateShape(activeShape.id, (s) => ({ ...s, opacity }))} />

          {activeShape.type === 'rounded-rect' && (
            <PrecisionSlider
              label="Corner Radius"
              value={activeShape.cornerRadius}
              min={0}
              max={120}
              step={1}
              defaultValue={24}
              unit="px"
              onChange={(cornerRadius) => updateShape(activeShape.id, (s) => ({ ...s, cornerRadius }))}
            />
          )}
          {(activeShape.type === 'polygon' || activeShape.type === 'star') && (
            <PrecisionSlider
              label="Sides / Points"
              value={activeShape.sides ?? 5}
              min={3}
              max={16}
              step={1}
              defaultValue={5}
              onChange={(sides) => updateShape(activeShape.id, (s) => ({ ...s, sides }))}
            />
          )}

          <label className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
            <span>Blend Mode</span>
            <select
              value={activeShape.blendMode}
              onChange={(e) =>
                updateShape(activeShape.id, (s) => ({ ...s, blendMode: e.target.value as BlendMode }))
              }
              className="h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5] capitalize"
            >
              {SHAPE_BLEND_MODES.map((bm) => (
                <option key={bm} value={bm} className="bg-[#111113] capitalize">
                  {bm}
                </option>
              ))}
            </select>
          </label>
          <PrecisionSlider
            label="Blur"
            value={activeShape.blur}
            min={0}
            max={24}
            step={1}
            defaultValue={0}
            unit="px"
            onChange={(blur) => updateShape(activeShape.id, (s) => ({ ...s, blur }))}
          />
          <TactileToggle
            label="Drop Shadow"
            checked={activeShape.shadowEnabled}
            onChange={(shadowEnabled) => updateShape(activeShape.id, (s) => ({ ...s, shadowEnabled }))}
          />

          {/* Stroke Alignment, Dash Pattern & Multi-Fill / Multi-Stroke */}
          <div className="pt-2 border-t border-[#303740] space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-0.5 text-[10px] text-[#AAB1BA]">
                <span>Stroke Align</span>
                <select
                  value={activeShape.strokeAlign ?? 'center'}
                  onChange={(e) =>
                    updateShape(activeShape.id, (s) => ({ ...s, strokeAlign: e.target.value as StrokeAlignMode }))
                  }
                  className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5] capitalize"
                >
                  <option value="center" className="bg-[#191C20]">Center</option>
                  <option value="inside" className="bg-[#191C20]">Inside</option>
                  <option value="outside" className="bg-[#191C20]">Outside</option>
                </select>
              </label>
              <label className="space-y-0.5 text-[10px] text-[#AAB1BA]">
                <span>Dash Pattern</span>
                <select
                  value={(activeShape.strokeDash ?? []).join(',')}
                  onChange={(e) => {
                    const val = e.target.value;
                    const arr = val ? val.split(',').map((n) => Number(n)) : [];
                    updateShape(activeShape.id, (s) => ({ ...s, strokeDash: arr }));
                  }}
                  className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5]"
                >
                  <option value="" className="bg-[#191C20]">Solid</option>
                  <option value="12,8" className="bg-[#191C20]">Dashed (12/8)</option>
                  <option value="3,6" className="bg-[#191C20]">Dotted (3/6)</option>
                  <option value="24,8,4,8" className="bg-[#191C20]">Dash-Dot</option>
                </select>
              </label>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  updateShape(activeShape.id, (s) => ({
                    ...s,
                    extraFills: [
                      ...(s.extraFills ?? []),
                      { id: `fill-${Date.now().toString(36)}`, enabled: true, color: '#60A5FA', opacity: 0.45 },
                    ],
                  }))
                }
                className="flex-1 h-6 rounded bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[9.5px] text-[#D8DDE4] cursor-pointer"
              >
                + Fill ({(activeShape.extraFills?.length ?? 0) + (activeShape.fillEnabled ? 1 : 0)})
              </button>
              <button
                type="button"
                onClick={() =>
                  updateShape(activeShape.id, (s) => ({
                    ...s,
                    extraStrokes: [
                      ...(s.extraStrokes ?? []),
                      { id: `stroke-${Date.now().toString(36)}`, enabled: true, color: '#FFFFFF', width: 2, opacity: 0.85, align: 'outside' },
                    ],
                  }))
                }
                className="flex-1 h-6 rounded bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[9.5px] text-[#D8DDE4] cursor-pointer"
              >
                + Stroke ({(activeShape.extraStrokes?.length ?? 0) + (activeShape.strokeEnabled ? 1 : 0)})
              </button>
            </div>
          </div>

          {/* Shape Glow */}
          <div className="pt-2 border-t border-[#303740] space-y-1.5">
            <TactileToggle
              label="Shape Glow"
              checked={Boolean(activeShape.glowEnabled)}
              onChange={(glowEnabled) =>
                updateShape(activeShape.id, (s) => ({
                  ...s,
                  glowEnabled,
                  glowColor: s.glowColor ?? '#60A5FA',
                  glowRadius: s.glowRadius ?? 18,
                }))
              }
            />
            {activeShape.glowEnabled && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-[#AAB1BA]">
                  <span>Glow Colour</span>
                  <input
                    type="color"
                    value={activeShape.glowColor ?? '#60A5FA'}
                    onChange={(e) => updateShape(activeShape.id, (s) => ({ ...s, glowColor: e.target.value }))}
                    className="w-7 h-5 bg-transparent cursor-pointer"
                  />
                </div>
                <PrecisionSlider
                  label="Glow Radius"
                  value={activeShape.glowRadius ?? 18}
                  min={2}
                  max={64}
                  step={1}
                  unit="px"
                  defaultValue={18}
                  onChange={(glowRadius) => updateShape(activeShape.id, (s) => ({ ...s, glowRadius }))}
                />
              </div>
            )}
          </div>

          {/* Trim Paths & Offset Paths */}
          <div className="pt-2 border-t border-[#303740] space-y-1.5">
            <div className="text-[10px] font-semibold text-[#CBD2DC]">Trim Paths &amp; Offset</div>
            <PrecisionSlider
              label="Trim Start"
              value={activeShape.trimStart ?? 0}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0}
              onChange={(trimStart) => updateShape(activeShape.id, (s) => ({ ...s, trimStart }))}
            />
            <PrecisionSlider
              label="Trim End"
              value={activeShape.trimEnd ?? 1}
              min={0}
              max={1}
              step={0.01}
              defaultValue={1}
              onChange={(trimEnd) => updateShape(activeShape.id, (s) => ({ ...s, trimEnd }))}
            />
            <PrecisionSlider
              label="Trim Offset"
              value={activeShape.trimOffset ?? 0}
              min={-360}
              max={360}
              step={1}
              unit="°"
              defaultValue={0}
              onChange={(trimOffset) => updateShape(activeShape.id, (s) => ({ ...s, trimOffset }))}
            />
            <PrecisionSlider
              label="Offset Path"
              value={activeShape.offsetPathPx ?? 0}
              min={-40}
              max={40}
              step={1}
              unit="px"
              defaultValue={0}
              onChange={(offsetPathPx) => updateShape(activeShape.id, (s) => ({ ...s, offsetPathPx }))}
            />
          </div>

          {/* Repeater */}
          <div className="pt-2 border-t border-[#303740] space-y-1.5">
            <TactileToggle
              label="Shape Repeater"
              checked={Boolean(activeShape.repeater?.enabled)}
              onChange={(enabled) =>
                updateShape(activeShape.id, (s) => ({
                  ...s,
                  repeater: {
                    enabled,
                    copies: s.repeater?.copies ?? 5,
                    offsetX: s.repeater?.offsetX ?? 0.05,
                    offsetY: s.repeater?.offsetY ?? 0,
                    rotationStep: s.repeater?.rotationStep ?? 12,
                    scaleStep: s.repeater?.scaleStep ?? 0.94,
                    opacityFalloff: s.repeater?.opacityFalloff ?? 0.12,
                  },
                }))
              }
            />
            {activeShape.repeater?.enabled && (
              <div className="space-y-1.5">
                <PrecisionSlider
                  label="Copies"
                  value={activeShape.repeater.copies}
                  min={1}
                  max={24}
                  step={1}
                  defaultValue={5}
                  onChange={(copies) =>
                    updateShape(activeShape.id, (s) => ({ ...s, repeater: { ...s.repeater!, copies } }))
                  }
                />
                <PrecisionSlider
                  label="Offset X"
                  value={activeShape.repeater.offsetX}
                  min={-0.3}
                  max={0.3}
                  step={0.005}
                  defaultValue={0.05}
                  onChange={(offsetX) =>
                    updateShape(activeShape.id, (s) => ({ ...s, repeater: { ...s.repeater!, offsetX } }))
                  }
                />
                <PrecisionSlider
                  label="Offset Y"
                  value={activeShape.repeater.offsetY}
                  min={-0.3}
                  max={0.3}
                  step={0.005}
                  defaultValue={0}
                  onChange={(offsetY) =>
                    updateShape(activeShape.id, (s) => ({ ...s, repeater: { ...s.repeater!, offsetY } }))
                  }
                />
                <PrecisionSlider
                  label="Rotation Step"
                  value={activeShape.repeater.rotationStep}
                  min={-90}
                  max={90}
                  step={1}
                  unit="°"
                  defaultValue={12}
                  onChange={(rotationStep) =>
                    updateShape(activeShape.id, (s) => ({ ...s, repeater: { ...s.repeater!, rotationStep } }))
                  }
                />
              </div>
            )}
          </div>

          {/* Boolean Merge, Track Attachment & Shape <-> Mask Conversion */}
          <div className="pt-2 border-t border-[#303740] space-y-1.5">
            <label className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
              <span>Boolean / Merge Op</span>
              <select
                value={activeShape.booleanOp ?? 'none'}
                onChange={(e) =>
                  updateShape(activeShape.id, (s) => ({
                    ...s,
                    booleanOp: e.target.value as ShapeBooleanOp,
                    groupId: e.target.value !== 'none' ? s.groupId ?? 'group-1' : s.groupId,
                  }))
                }
                className="h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5] capitalize"
              >
                <option value="none" className="bg-[#191C20]">None</option>
                <option value="union" className="bg-[#191C20]">Union</option>
                <option value="subtract" className="bg-[#191C20]">Subtract</option>
                <option value="intersect" className="bg-[#191C20]">Intersect</option>
                <option value="exclude" className="bg-[#191C20]">Exclude</option>
              </select>
            </label>

            {masks.length > 0 && (
              <label className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                <span>Attach to Tracked Mask</span>
                <select
                  value={activeShape.attachedTrackMaskId ?? ''}
                  onChange={(e) =>
                    updateShape(activeShape.id, (s) => ({
                      ...s,
                      attachedTrackMaskId: e.target.value || undefined,
                    }))
                  }
                  className="h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5] max-w-[140px]"
                >
                  <option value="" className="bg-[#191C20]">None</option>
                  {masks.map((m) => (
                    <option key={m.id} value={m.id} className="bg-[#191C20]">{m.name}</option>
                  ))}
                </select>
              </label>
            )}

            <button
              type="button"
              onClick={() => {
                const maskLayer = convertShapeToMaskLayer(activeShape);
                onUpdateClip(clip.id, (c) => ({
                  ...c,
                  masks: [...(c.masks ?? []), maskLayer],
                }));
                onSelectMaskId(maskLayer.id);
              }}
              className="w-full h-6 rounded-md bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10px] text-[#E6EBF2] font-medium cursor-pointer"
            >
              Convert Shape → Mask Layer
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
