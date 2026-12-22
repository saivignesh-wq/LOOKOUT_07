import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crosshair,
  Eye,
  EyeOff,
  Flag,
  Grid3X3,
  Layers,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCw,
  Ruler,
  Scissors,
  Sliders,
  SplitSquareHorizontal,
  Square,
  Unlock,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { createPaintStroke, isPigmentBrushTool } from '../engine/drawingEngine';
import {
  buildMaskSvgPathD,
  convertMaskPointType,
  createMaskLayer,
  evaluateMaskLayerAtFrame,
  findClosestPointOnMaskPath,
  fitFreehandStrokeToBezier,
  insertPointOnBezierSegment,
  moveMaskBezierHandle,
  moveSelectedMaskPoints,
  paintRotoBrushMatte,
  removeContourPoint,
  selectMaskPointsInBox,
  snapMaskPoint,
  toggleMaskPathClosed,
  updateMaskAtFrame,
  upsertMaskKeyframe,
} from '../engine/maskRotoEngine';
import { mediaDecoder } from '../engine/mediaDecoder';
import { perfMonitor } from '../engine/perfMonitor';
import { playbackScheduler } from '../engine/playbackScheduler';
import { playbackStore } from '../engine/playbackStore';
import { ASPECT_PRESETS, framesToSmpteTimecode, framesToTimecode, isDropFrameRate } from '../engine/timelineLogic';
import { getCinemaFpsLabel } from '../engine/timelineIndex';
import type { AspectPresetId, CanvasConfig, Clip, MaskViewerPreviewMode, ProjectState } from '../engine/types';
import { renderProjectFrame, renderProjectFrameAsync, setMediaReadyCallback } from '../engine/renderer';
import { gpuBackend } from '../engine/webgpuBackend';
import {
  DEFAULT_PAINT_SETTINGS,
  type MaskInteractionMode,
  type PaintToolSettings,
} from './EditCreativeInspector';
import { LiquidGlassSurface } from './LiquidGlassSurface';
import { JogShuttleDial } from './PrecisionControl';

interface ProgramMonitorProps {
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
  onFrameRendered?: (imageData: ImageData) => void;
  /** True only when Broadcast Scopes are visible — avoids expensive GPU->CPU pixel copy during normal editing */
  captureScopes?: boolean;
  renderVersion: number;
  dualMonitor?: boolean;
  onToggleDualMonitor?: () => void;
  /** Optional clip frame number for clip-to-clip split comparison in Color workspace */
  comparisonClipFrame?: number | null;
  comparisonClipLabel?: string;
  /** Optional still image data URL for Gallery Still split / side-by-side comparison */
  comparisonStillDataUrl?: string | null;
  /** Comparison layout mode: 'split' wipe or 'side-by-side' 2-up viewer */
  comparisonLayout?: 'split' | 'side-by-side';
  compactHeader?: boolean;
  /** Integrated Edit VFX 2.5D perspective plane & on-canvas object placement overlay */
  viewMode25D?: boolean;
  objectPlacementMode?: boolean;
  selectedClipLabel?: string;
  onDragClipPosition?: (dxNorm: number, dyNorm: number) => void;
  /** Live Chroma Key Eyedropper sampling mode */
  eyedropperActive?: boolean;
  onPickEyedropperColor?: (rgb: [number, number, number]) => void;
  onCancelEyedropper?: () => void;
  /** Enables automatic preview downscaling during heavy real-time playback (never affects export) */
  adaptiveQuality?: boolean;
  /** Interactive on-canvas Transform / Crop / Mask / Rotoscope / Vector Shape / Text / Drawing manipulation */
  selectedClip?: Clip | null;
  activeEditOverlay?: 'transform' | 'crop' | 'mask' | 'roto' | 'shapes' | 'text' | 'draw' | null;
  selectedMaskId?: string | null;
  onSelectMaskId?: (id: string | null) => void;
  selectedShapeId?: string | null;
  freehandDrawActive?: boolean;
  maskInteractionMode?: MaskInteractionMode;
  onChangeMaskInteractionMode?: (mode: MaskInteractionMode) => void;
  selectedMaskPointIdx?: number | null;
  onSelectMaskPointIdx?: (idx: number | null) => void;
  autoMaskSeedPoint?: { x: number; y: number } | null;
  onPickAutoMaskSeed?: (pt: { x: number; y: number }) => void;
  captureFrameRef?: React.MutableRefObject<(() => { data: Uint8ClampedArray; width: number; height: number } | null) | null>;
  paintSettings?: PaintToolSettings;
  onChangePaintSettings?: (patch: Partial<PaintToolSettings>) => void;
  selectedStrokeId?: string | null;
  onSelectStrokeId?: (id: string | null) => void;
  editingTextOnCanvas?: boolean;
  onToggleEditTextOnCanvas?: (active?: boolean) => void;
  /** Viewer-only non-mutating mask preview mode (defaults to 'normal' so footage never turns black) */
  maskViewerPreviewMode?: MaskViewerPreviewMode;
  /** Configurable mask overlay tint/stroke colour */
  maskOverlayColor?: string;
  /** Configurable mask overlay opacity (0..1) */
  maskOverlayOpacity?: number;
  /** Opt-in anchor point visibility for vector shapes (hidden by default) */
  showShapeAnchor?: boolean;
  onUpdateSelectedClip?: (updater: (clip: Clip) => Clip) => void;
  onOpenSequenceSettings?: () => void;
}

const ASPECT_OPTIONS: AspectPresetId[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:5',
  '3:2',
  '2:3',
  '4:3',
  '3:4',
  '21:9',
  '2.39:1',
  '2.35:1',
  '1.85:1',
  'custom',
];

export const ProgramMonitor = memo(function ProgramMonitor({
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
  onFrameRendered,
  captureScopes = false,
  renderVersion,
  dualMonitor,
  onToggleDualMonitor,
  comparisonClipFrame = null,
  comparisonClipLabel,
  comparisonStillDataUrl = null,
  comparisonLayout = 'split',
  compactHeader = false,
  viewMode25D = false,
  objectPlacementMode = false,
  selectedClipLabel,
  onDragClipPosition,
  eyedropperActive = false,
  onPickEyedropperColor,
  onCancelEyedropper,
  adaptiveQuality = true,
  selectedClip = null,
  activeEditOverlay = null,
  selectedMaskId = null,
  onSelectMaskId,
  selectedShapeId = null,
  freehandDrawActive = false,
  maskInteractionMode = 'select',
  onChangeMaskInteractionMode,
  selectedMaskPointIdx = null,
  onSelectMaskPointIdx,
  autoMaskSeedPoint = null,
  onPickAutoMaskSeed,
  captureFrameRef,
  paintSettings = DEFAULT_PAINT_SETTINGS,
  onChangePaintSettings,
  selectedStrokeId = null,
  onSelectStrokeId,
  editingTextOnCanvas = false,
  onToggleEditTextOnCanvas,
  maskViewerPreviewMode = 'normal',
  maskOverlayColor = '#8298B0',
  maskOverlayOpacity = 0.26,
  showShapeAnchor = false,
  onUpdateSelectedClip,
  onOpenSequenceSettings,
}: ProgramMonitorProps) {
  const containerRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const compareCanvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const timecodeRef = useRef<HTMLSpanElement>(null);
  const bgImageInputRef = useRef<HTMLInputElement>(null);
  const lastScopePushRef = useRef<number>(0);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stillCompareImgRef = useRef<HTMLImageElement | null>(null);
  const [stillCompareVersion, setStillCompareVersion] = useState(0);
  // Zero-freeze rAF-coalesced local stroke capture buffers (avoids mutating React project state while dragging)
  const draftStrokeRef = useRef<{ x: number; y: number; pressure: number; tiltX?: number; tiltY?: number }[]>([]);
  const draftRafRef = useRef<number | null>(null);
  const cloneAnchorRef = useRef<{ x: number; y: number } | null>(null);

  const [canvasSettingsOpen, setCanvasSettingsOpen] = useState(false);
  const [viewportSize, setViewportSize] = useState({ w: 960, h: 540 });
  const [bypassGrade, setBypassGrade] = useState(false);
  const [showOverlaysDuringPlayback, setShowOverlaysDuringPlayback] = useState(false);
  const [splitCompare, setSplitCompare] = useState(false);
  const [splitPos, setSplitPos] = useState(50);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [expandedFullscreen, setExpandedFullscreen] = useState(false);
  const [snapshotNotice, setSnapshotNotice] = useState(false);
  const [hoverSample, setHoverSample] = useState<{ rgb: [number, number, number]; hex: string } | null>(null);
  const [draftPreviewPoints, setDraftPreviewPoints] = useState<{ x: number; y: number }[]>([]);
  const [cloneSourceVisual, setCloneSourceVisual] = useState<{ x: number; y: number } | null>(null);
  const [brushCursor, setBrushCursor] = useState<{ x: number; y: number } | null>(null);
  const [penHoverSnapFirst, setPenHoverSnapFirst] = useState(false);
  const [selectedMaskPointSet, setSelectedMaskPointSet] = useState<number[]>([]);
  const [marqueeBox, setMarqueeBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ x?: number; y?: number } | null>(null);
  const [dropFrameTc, setDropFrameTc] = useState(false);
  const dropFrameTcRef = useRef(dropFrameTc);
  dropFrameTcRef.current = dropFrameTc;
  const maskDragRafRef = useRef<number | null>(null);
  const pendingMaskDragFnRef = useRef<(() => void) | null>(null);

  const scheduleMaskDragUpdate = (fn: () => void) => {
    pendingMaskDragFnRef.current = fn;
    if (maskDragRafRef.current === null) {
      maskDragRafRef.current = requestAnimationFrame(() => {
        maskDragRafRef.current = null;
        const run = pendingMaskDragFnRef.current;
        pendingMaskDragFnRef.current = null;
        if (run) run();
      });
    }
  };

  useEffect(() => {
    setSelectedMaskPointSet([]);
    setMarqueeBox(null);
    setSnapGuides(null);
  }, [selectedMaskId, selectedClip?.id]);

  // Expose live canvas pixel snapshot to Auto-Masking engine
  useEffect(() => {
    if (!captureFrameRef) return;
    captureFrameRef.current = () => {
      const src = canvasRef.current;
      if (!src || src.width <= 0 || src.height <= 0) return null;
      const ctx = src.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      try {
        const img = ctx.getImageData(0, 0, src.width, src.height);
        return { data: img.data, width: img.width, height: img.height };
      } catch {
        return null;
      }
    };
    return () => {
      captureFrameRef.current = null;
    };
  }, [captureFrameRef]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const inInput = Boolean(
        targetEl &&
          (targetEl.tagName === 'INPUT' ||
            targetEl.tagName === 'TEXTAREA' ||
            targetEl.tagName === 'SELECT' ||
            targetEl.isContentEditable)
      );

      if (e.key === 'Escape') {
        if (expandedFullscreen) {
          setExpandedFullscreen(false);
          return;
        }
        if (draftStrokeRef.current.length > 0) {
          draftStrokeRef.current = [];
          if (draftRafRef.current !== null) {
            cancelAnimationFrame(draftRafRef.current);
            draftRafRef.current = null;
          }
          setDraftPreviewPoints([]);
          return;
        }
      }

      if (inInput) return;

      // Drawing mode keyboard shortcuts: [ / ] brush size, B standard brush, E eraser
      if (activeEditOverlay === 'draw' && onChangePaintSettings) {
        if (e.key === '[') {
          e.preventDefault();
          onChangePaintSettings({ size: Math.max(2, Math.round(paintSettings.size - 4)) });
          return;
        }
        if (e.key === ']') {
          e.preventDefault();
          onChangePaintSettings({ size: Math.min(200, Math.round(paintSettings.size + 4)) });
          return;
        }
        if (e.key === 'b' || e.key === 'B') {
          e.preventDefault();
          onChangePaintSettings({ tool: 'standard', selectStrokeMode: false });
          return;
        }
        if (e.key === 'e' || e.key === 'E') {
          e.preventDefault();
          onChangePaintSettings({ tool: 'eraser', selectStrokeMode: false });
          return;
        }
      }

      // Mask / Roto professional keyboard shortcuts
      if (
        (activeEditOverlay === 'mask' || activeEditOverlay === 'roto') &&
        selectedClip &&
        onUpdateSelectedClip
      ) {
        const masks = selectedClip.masks ?? [];
        const target = masks.find((m) => m.id === selectedMaskId) ?? masks[0] ?? null;
        const isLocked = Boolean(target?.locked);
        const curLocalFrame = Math.max(0, Math.round(playbackStore.getFrame() - selectedClip.startFrame));
        const activeSelected =
          selectedMaskPointSet.length > 0
            ? selectedMaskPointSet
            : selectedMaskPointIdx !== null
              ? [selectedMaskPointIdx]
              : [];

        if (e.key === 'Escape') {
          if (selectedMaskPointSet.length > 0 || selectedMaskPointIdx !== null) {
            setSelectedMaskPointSet([]);
            onSelectMaskPointIdx?.(null);
          }
          if (maskInteractionMode === 'pen') {
            onChangeMaskInteractionMode?.('select');
          }
          return;
        }

        if (!target || isLocked) return;

        // Ctrl/Cmd+A selects all points on active contour mask
        if ((e.metaKey || e.ctrlKey) && (e.key === 'a' || e.key === 'A')) {
          const ptsLen = (evaluateMaskLayerAtFrame(target, curLocalFrame).points ?? []).length;
          if (ptsLen > 0) {
            e.preventDefault();
            setSelectedMaskPointSet(Array.from({ length: ptsLen }, (_, i) => i));
            onSelectMaskPointIdx?.(0);
          }
          return;
        }

        // Delete / Backspace removes all selected points while respecting minimum polygon/open path count
        if ((e.key === 'Delete' || e.key === 'Backspace') && activeSelected.length > 0) {
          const evalPts = evaluateMaskLayerAtFrame(target, curLocalFrame).points ?? [];
          const minPts = target.openPath ? 1 : 3;
          const descIndices = Array.from(new Set(activeSelected))
            .filter((idx) => idx >= 0 && idx < evalPts.length)
            .sort((a, b) => b - a);
          if (descIndices.length > 0 && evalPts.length > minPts) {
            e.preventDefault();
            onUpdateSelectedClip((c) => ({
              ...c,
              masks: (c.masks ?? []).map((m) => {
                if (m.id !== target.id) return m;
                let nextPts = evaluateMaskLayerAtFrame(m, curLocalFrame).points ?? [];
                for (const idx of descIndices) {
                  if (nextPts.length <= minPts) break;
                  nextPts = removeContourPoint(nextPts, idx, Boolean(m.openPath));
                }
                return updateMaskAtFrame(m, curLocalFrame, { points: nextPts });
              }),
            }));
            setSelectedMaskPointSet([]);
            onSelectMaskPointIdx?.(null);
            return;
          }
        }

        // Arrow / Shift+Arrow nudges selected points by 1px / 10px in canvas coordinates
        if (
          (e.key === 'ArrowLeft' ||
            e.key === 'ArrowRight' ||
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown') &&
          activeSelected.length > 0
        ) {
          e.preventDefault();
          const pxStep = e.shiftKey ? 10 : 1;
          const cw = Math.max(1, project.canvas.width || 1920);
          const ch = Math.max(1, project.canvas.height || 1080);
          const dx = e.key === 'ArrowLeft' ? -pxStep / cw : e.key === 'ArrowRight' ? pxStep / cw : 0;
          const dy = e.key === 'ArrowUp' ? -pxStep / ch : e.key === 'ArrowDown' ? pxStep / ch : 0;
          onUpdateSelectedClip((c) => ({
            ...c,
            masks: (c.masks ?? []).map((m) => {
              if (m.id !== target.id) return m;
              const basePts = evaluateMaskLayerAtFrame(m, curLocalFrame).points ?? [];
              const moved = moveSelectedMaskPoints(basePts, activeSelected, dx, dy);
              return updateMaskAtFrame(m, curLocalFrame, { points: moved });
            }),
          }));
          return;
        }

        // C toggles open/closed path
        if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'c' || e.key === 'C')) {
          if (target.shape === 'bezier' || target.shape === 'b-spline' || target.shape === 'polygon' || target.shape === 'freehand') {
            e.preventDefault();
            onUpdateSelectedClip((c) => ({
              ...c,
              masks: (c.masks ?? []).map((m) => (m.id === target.id ? toggleMaskPathClosed(m) : m)),
            }));
            return;
          }
        }

        // S cycles point mode (corner -> smooth -> continuous -> broken) on selected points
        if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 's' || e.key === 'S') && activeSelected.length > 0) {
          e.preventDefault();
          const cycle: Record<string, 'corner' | 'smooth' | 'continuous' | 'broken'> = {
            corner: 'smooth',
            smooth: 'continuous',
            continuous: 'broken',
            broken: 'corner',
          };
          onUpdateSelectedClip((c) => ({
            ...c,
            masks: (c.masks ?? []).map((m) => {
              if (m.id !== target.id) return m;
              let nextPts = evaluateMaskLayerAtFrame(m, curLocalFrame).points ?? [];
              for (const idx of activeSelected) {
                if (idx >= 0 && idx < nextPts.length) {
                  const cur = nextPts[idx].handleMode ?? 'smooth';
                  nextPts = convertMaskPointType(nextPts, idx, cycle[cur] ?? 'smooth', !m.openPath);
                }
              }
              return updateMaskAtFrame(m, curLocalFrame, { points: nextPts });
            }),
          }));
          return;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (draftRafRef.current !== null) {
        cancelAnimationFrame(draftRafRef.current);
        draftRafRef.current = null;
      }
      if (maskDragRafRef.current !== null) {
        cancelAnimationFrame(maskDragRafRef.current);
        maskDragRafRef.current = null;
      }
    };
  }, [
    activeEditOverlay,
    expandedFullscreen,
    maskInteractionMode,
    onChangeMaskInteractionMode,
    onChangePaintSettings,
    onSelectMaskPointIdx,
    onUpdateSelectedClip,
    paintSettings.size,
    project.canvas.height,
    project.canvas.width,
    selectedClip,
    selectedMaskId,
    selectedMaskPointIdx,
    selectedMaskPointSet,
  ]);

  const sampleCanvasPixelAt = (clientX: number, clientY: number): [number, number, number] | null => {
    const src = canvasRef.current;
    if (!src || src.width === 0 || src.height === 0) return null;
    const rect = src.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = Math.max(0, Math.min(0.999, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(0.999, (clientY - rect.top) / rect.height));
    const sx = Math.floor(nx * src.width);
    const sy = Math.floor(ny * src.height);
    if (!sampleCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = 1;
      c.height = 1;
      sampleCanvasRef.current = c;
    }
    const sCtx = sampleCanvasRef.current.getContext('2d', { willReadFrequently: true });
    if (!sCtx) return null;
    try {
      sCtx.clearRect(0, 0, 1, 1);
      sCtx.drawImage(src, sx, sy, 1, 1, 0, 0, 1, 1);
      const px = sCtx.getImageData(0, 0, 1, 1).data;
      return [px[0], px[1], px[2]];
    } catch {
      return null;
    }
  };

  useEffect(() => {
    if (!comparisonStillDataUrl) {
      stillCompareImgRef.current = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      stillCompareImgRef.current = img;
      setStillCompareVersion((v) => v + 1);
    };
    img.src = comparisonStillDataUrl;
    return () => {
      img.onload = null;
    };
  }, [comparisonStillDataUrl]);

  const cfg = project.canvas;
  const activeSplit = splitCompare || comparisonClipFrame !== null || Boolean(comparisonStillDataUrl);

  const [adaptiveBadgeScale, setAdaptiveBadgeScale] = useState(1);

  useEffect(() => {
    return perfMonitor.subscribe((snap) => {
      setAdaptiveBadgeScale((prev) => (prev === snap.adaptiveScale ? prev : snap.adaptiveScale));
    });
  }, []);

  // Refs for imperative playback/scrub rendering (zero React re-renders during playback!)
  const renderParamsRef = useRef({
    project,
    bypassGrade,
    activeSplit,
    comparisonClipFrame,
    comparisonStillDataUrl,
    captureScopes,
    isPlaying,
    adaptiveQuality,
    onFrameRendered,
    activeEditOverlay,
    selectedClipId: selectedClip?.id ?? null,
    maskViewerPreviewMode,
    maskOverlayColor,
    maskOverlayOpacity,
  });
  renderParamsRef.current = {
    project,
    bypassGrade,
    activeSplit,
    comparisonClipFrame,
    comparisonStillDataUrl,
    captureScopes,
    isPlaying,
    adaptiveQuality,
    onFrameRendered,
    activeEditOverlay,
    selectedClipId: selectedClip?.id ?? null,
    maskViewerPreviewMode,
    maskOverlayColor,
    maskOverlayOpacity,
  };

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measureNow = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w > 20 && h > 20) {
        setViewportSize((prev) =>
          Math.abs(prev.w - w) > 2 || Math.abs(prev.h - h) > 2 ? { w, h } : prev
        );
      }
    };
    measureNow();
    let rafId = 0;
    const obs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 20 || rect.height <= 20) return;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const w = Math.round(rect.width);
        const h = Math.round(rect.height);
        setViewportSize((prev) =>
          Math.abs(prev.w - w) > 2 || Math.abs(prev.h - h) > 2 ? { w, h } : prev
        );
      });
    });
    obs.observe(el);
    return () => {
      obs.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Compute display box preserving exact sequence aspect ratio & Fit / Fill / Zoom mode
  const seqAspect = cfg.width / Math.max(1, cfg.height);
  const pad = cfg.showRulers ? 42 : 16;
  const availW = Math.max(160, viewportSize.w - pad);
  const availH = Math.max(100, viewportSize.h - pad);

  let displayW = availW;
  let displayH = availW / seqAspect;

  if (cfg.fitMode === 'fill') {
    if (displayH < availH) {
      displayH = availH;
      displayW = availH * seqAspect;
    }
  } else {
    if (displayH > availH) {
      displayH = availH;
      displayW = availH * seqAspect;
    }
  }

  if (cfg.fitMode === 'actual') {
    displayW = cfg.width;
    displayH = cfg.height;
  } else if (cfg.fitMode === 'custom') {
    displayW *= cfg.zoom;
    displayH *= cfg.zoom;
  }

  const displayDimRef = useRef({ w: displayW, h: displayH });
  displayDimRef.current = { w: displayW, h: displayH };

  // Imperative frame draw routine used by both React edits and zero-rerender playbackStore ticks
  const renderFrameImperative = useRef((frame: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const {
      project: curProject,
      bypassGrade: curBypass,
      activeSplit: curSplit,
      comparisonClipFrame: curCompareFrame,
      comparisonStillDataUrl: curCompareStillUrl,
      captureScopes: curScopes,
      isPlaying: curPlaying,
      adaptiveQuality: curAdaptive,
      onFrameRendered: curCb,
      activeEditOverlay: curOverlay,
      selectedClipId: curSelectedClipId,
      maskViewerPreviewMode: curMaskPreviewMode,
      maskOverlayColor: curMaskOverlayColor,
      maskOverlayOpacity: curMaskOverlayOpacity,
    } = renderParamsRef.current;

    const curCfg = curProject.canvas;
    const seqMax = Math.max(curCfg.width, curCfg.height);
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const dispMax = Math.round(Math.max(displayDimRef.current.w, displayDimRef.current.h) * dpr);
    // Keep footage sharp at native/display resolution instead of crushing to blurry low-res;
    // Half (0.5) & Draft (0.25) explicitly reduce resolution for heavy compositing timelines.
    const targetFull = Math.min(seqMax, Math.max(1280, Math.min(1920, dispMax)));
    const baseMaxDim =
      curCfg.previewScale === 1
        ? targetFull
        : curCfg.previewScale === 0.5
          ? Math.min(seqMax, Math.max(720, Math.round(targetFull * 0.6)))
          : Math.min(seqMax, 480);
    const adaptiveFactor = curPlaying && curAdaptive ? Math.max(0.65, perfMonitor.getAdaptiveScale()) : 1;
    const minFloor = curCfg.previewScale === 1 ? 720 : curCfg.previewScale === 0.5 ? 480 : 320;
    const maxRenderDim = Math.max(minFloor, Math.round(baseMaxDim * adaptiveFactor));
    const scale = Math.min(1, maxRenderDim / Math.max(1, seqMax));
    const rw = Math.max(64, Math.round(curCfg.width * scale));
    const rh = Math.max(64, Math.round(curCfg.height * scale));

    const now = performance.now();
    const shouldCaptureScopes =
      Boolean(curScopes) && (!curPlaying || now - lastScopePushRef.current >= 75);

    // Schedule non-blocking lookahead prefetch around playhead for active video clips
    const activeVideoClip = curProject.clips.find(
      (c) =>
        c.kind === 'video' &&
        c.enabled !== false &&
        c.mediaId &&
        frame >= c.startFrame &&
        frame < c.startFrame + c.durationFrames
    );
    if (activeVideoClip?.mediaId) {
      const mediaItem = curProject.media.find((m) => m.id === activeVideoClip.mediaId);
      if (mediaItem?.src) {
        const srcFrame = activeVideoClip.sourceInFrame + (frame - activeVideoClip.startFrame) * (activeVideoClip.speed ?? 1);
        mediaDecoder.schedulePrefetchWindow(mediaItem.id, mediaItem.src, srcFrame, curCfg.fps, 1, curPlaying ? 6 : 2);
      }
    }

    const maskEditingActive = curOverlay === 'mask' || curOverlay === 'roto';

    if (gpuBackend.isHardwareAccelerated()) {
      const req = playbackScheduler.coordinator.beginFrame();
      void renderProjectFrameAsync(canvas, curProject, frame, rw, rh, {
        bypassGrading: curBypass,
        captureFrameData: shouldCaptureScopes,
        isPlaying: curPlaying,
        adaptiveQuality: curAdaptive,
        signal: req.signal,
        maskEditingActive,
        maskEditingClipId: curSelectedClipId,
        maskViewerPreviewMode: curMaskPreviewMode,
        maskOverlayColor: curMaskOverlayColor,
        maskOverlayOpacity: curMaskOverlayOpacity,
      }).then((frameData) => {
        if (!playbackScheduler.coordinator.isLatest(req.token)) return;
        if (frameData) {
          lastScopePushRef.current = performance.now();
          playbackStore.setScopeFrame(frameData);
          curCb?.(frameData);
        }
      });
    } else {
      const frameData = renderProjectFrame(canvas, curProject, frame, rw, rh, {
        bypassGrading: curBypass,
        captureFrameData: shouldCaptureScopes,
        isPlaying: curPlaying,
        adaptiveQuality: curAdaptive,
        maskEditingActive,
        maskEditingClipId: curSelectedClipId,
        maskViewerPreviewMode: curMaskPreviewMode,
        maskOverlayColor: curMaskOverlayColor,
        maskOverlayOpacity: curMaskOverlayOpacity,
      });
      if (frameData) {
        lastScopePushRef.current = now;
        playbackStore.setScopeFrame(frameData);
        curCb?.(frameData);
      }
    }

    if (curSplit && compareCanvasRef.current) {
      if (curCompareStillUrl && stillCompareImgRef.current && stillCompareImgRef.current.complete && stillCompareImgRef.current.naturalWidth > 0) {
        const cmpCanvas = compareCanvasRef.current;
        if (cmpCanvas.width !== rw || cmpCanvas.height !== rh) {
          cmpCanvas.width = rw;
          cmpCanvas.height = rh;
        }
        const cmpCtx = cmpCanvas.getContext('2d');
        if (cmpCtx) {
          cmpCtx.fillStyle = '#090B0E';
          cmpCtx.fillRect(0, 0, rw, rh);
          cmpCtx.drawImage(stillCompareImgRef.current, 0, 0, rw, rh);
        }
      } else if (curCompareFrame !== null) {
        renderProjectFrame(compareCanvasRef.current, curProject, curCompareFrame, rw, rh, {
          captureFrameData: false,
        });
      } else {
        renderProjectFrame(compareCanvasRef.current, curProject, frame, rw, rh, {
          bypassGrading: true,
          captureFrameData: false,
        });
      }
    }

    if (timecodeRef.current) {
      timecodeRef.current.textContent = dropFrameTcRef.current
        ? framesToSmpteTimecode(frame, curCfg.fps, true)
        : framesToTimecode(frame, curCfg.fps);
    }
  });

  // Subscribe to imperative playbackStore ticks (zero React re-renders during playback & scrubbing!)
  useEffect(() => {
    let pendingFrame: number | null = null;
    let rafId = 0;

    const unsub = playbackStore.subscribeFrame((frame) => {
      pendingFrame = frame;
      if (timecodeRef.current) {
        const activeFps = renderParamsRef.current.project.canvas.fps;
        timecodeRef.current.textContent = dropFrameTcRef.current
          ? framesToSmpteTimecode(frame, activeFps, true)
          : framesToTimecode(frame, activeFps);
      }
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (pendingFrame !== null) {
          const f = pendingFrame;
          pendingFrame = null;
          renderFrameImperative.current(f);
        }
      });
    });

    const unsubMedia = setMediaReadyCallback(() => {
      renderFrameImperative.current(playbackStore.getFrame());
    });

    return () => {
      unsub();
      unsubMedia();
      if (rafId) cancelAnimationFrame(rafId);
      playbackScheduler.coordinator.cancelPending();
    };
  }, []);

  // Coalesce reactive redraws onto a single rAF per vsync, and skip redraws when only
  // non-visual project metadata (updatedAt, name, markers, playhead metadata) changed.
  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      renderFrameImperative.current(playbackStore.getFrame());
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    project.clips,
    project.tracks,
    project.media,
    project.canvas,
    cfg.width,
    cfg.height,
    cfg.previewScale,
    renderVersion,
    bypassGrade,
    activeSplit,
    comparisonClipFrame,
    comparisonStillDataUrl,
    comparisonLayout,
    stillCompareVersion,
    captureScopes,
    isPlaying,
    activeEditOverlay,
    selectedClip?.id,
    maskViewerPreviewMode,
    maskOverlayColor,
    maskOverlayOpacity,
  ]);

  const handleAspectPresetChange = (preset: AspectPresetId) => {
    if (preset === 'custom') {
      onUpdateCanvas({ aspectPreset: 'custom' });
      return;
    }
    const spec = ASPECT_PRESETS[preset];
    onUpdateCanvas({ aspectPreset: preset, width: spec.width, height: spec.height });
  };

  const handleDimensionChange = (axis: 'width' | 'height', value: number) => {
    const clamped = Math.max(128, Math.min(4096, Math.round(value || 1080)));
    if (cfg.lockAspect) {
      const ratio = cfg.width / Math.max(1, cfg.height);
      if (axis === 'width') {
        onUpdateCanvas({ aspectPreset: 'custom', width: clamped, height: Math.max(128, Math.round(clamped / ratio)) });
      } else {
        onUpdateCanvas({ aspectPreset: 'custom', height: clamped, width: Math.max(128, Math.round(clamped * ratio)) });
      }
    } else {
      onUpdateCanvas({ aspectPreset: 'custom', [axis]: clamped });
    }
  };

  const handleFlipOrientation = () => {
    onUpdateCanvas({ aspectPreset: 'custom', width: cfg.height, height: cfg.width });
  };

  const handleCaptureScreenshot = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${project.name.replace(/\s+/g, '_')}_F${project.playheadFrame}.png`;
      a.click();
      setSnapshotNotice(true);
      window.setTimeout(() => setSnapshotNotice(false), 1800);
    } catch {
      // safe fallback
    }
  };

  const effectiveFullscreen = isFullscreen || expandedFullscreen;

  const handleToggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      setExpandedFullscreen(false);
      document.exitFullscreen().catch(() => {});
    } else if (expandedFullscreen) {
      setExpandedFullscreen(false);
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {
        setExpandedFullscreen(true);
      });
    } else {
      setExpandedFullscreen(true);
    }
  };

  const handleStepZoom = (dir: -1 | 1) => {
    const steps = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
    const current = cfg.fitMode === 'custom' ? cfg.zoom : 1;
    let next = current;
    if (dir > 0) {
      next = steps.find((s) => s > current + 0.01) ?? steps[steps.length - 1];
    } else {
      next = [...steps].reverse().find((s) => s < current - 0.01) ?? steps[0];
    }
    onUpdateCanvas({ fitMode: 'custom', zoom: next });
  };

  return (
    <section
      ref={containerRef}
      aria-label="Program Monitor"
      data-fullscreen={effectiveFullscreen ? 'true' : 'false'}
      className={`studio-panel flex flex-col h-full min-h-0 overflow-hidden ${
        expandedFullscreen ? 'fixed inset-2 z-[90] shadow-[0_24px_80px_rgba(0,0,0,0.85)]' : 'relative'
      }`}
    >
      {/* Top Integrated Monitor & Floating Curved Viewer Navigation (zero bottom line) */}
      <div className="h-9 px-2 bg-[#141619] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-semibold text-[#F1F2F4] whitespace-nowrap">Viewer</span>
          <span aria-hidden="true" className="text-[#707782]">·</span>

          <label className="sr-only" htmlFor="canvas-aspect-select">Canvas Aspect Ratio</label>
          <select
            id="canvas-aspect-select"
            aria-label="Canvas Aspect Ratio"
            value={cfg.aspectPreset}
            onChange={(e) => handleAspectPresetChange(e.target.value as AspectPresetId)}
            className="h-6 px-1.5 rounded-[7px] bg-[#111316] border border-[#262A31] text-[10px] text-[#F1F2F4] font-mono focus:outline-none focus:border-[#8298B0] cursor-pointer"
          >
            {ASPECT_OPTIONS.map((id) => (
              <option key={id} value={id} className="bg-[#191C20] text-[#F1F2F4]">
                {ASPECT_PRESETS[id].label}
              </option>
            ))}
          </select>

          {!compactHeader && !dualMonitor && (
            <span className="hidden xl:inline text-[10px] font-mono tabular-nums text-[#A5ABB3] whitespace-nowrap">
              {cfg.width}×{cfg.height} · {cfg.fps} fps
            </span>
          )}
          {adaptiveQuality && adaptiveBadgeScale < 1 && (
            <span
              title="Adaptive Playback Quality stepped down preview resolution to maintain real-time frame rate (export always renders at 100%)"
              className="px-1.5 py-0.5 rounded-[7px] bg-[#202328] border border-white/[0.08] font-mono tabular-nums text-[9px] text-[#F1F2F4] whitespace-nowrap"
            >
              Adaptive {Math.round(adaptiveBadgeScale * 100)}%
            </span>
          )}
        </div>

        {/* Compact Primary Viewer Controls (secondary guides/overlays live inside Viewer Settings popover) */}
        <div className="flex items-center gap-1.5 shrink-0">
          {!compactHeader && (
            <div className="curved-nav-glass rounded-[10px] p-0.5 flex items-center gap-0.5">
              {onToggleDualMonitor && (
                <button
                  type="button"
                  onClick={onToggleDualMonitor}
                  aria-pressed={dualMonitor}
                  aria-label="Toggle dual source and program monitors"
                  title="Dual Monitor Mode (Source + Program)"
                  className={`unified-tool-item h-6 px-2 text-[10px] font-medium flex items-center gap-1 cursor-pointer ${
                    dualMonitor ? 'unified-tool-item-active text-[#FFFFFF]' : 'text-[#A8AFB8] hover:text-[#F1F2F4]'
                  }`}
                >
                  <Columns2 className={`w-3 h-3 ${dualMonitor ? 'unified-icon-active' : ''}`} />
                  <span className="hidden 2xl:inline">Dual</span>
                </button>
              )}

              {/* Split-Screen Wipe */}
              <button
                type="button"
                onClick={() => setSplitCompare((s) => !s)}
                aria-pressed={activeSplit}
                aria-label="Toggle split-screen comparison"
                title="Split-Screen Original vs Graded Comparison"
                className={`unified-tool-item w-6 h-6 flex items-center justify-center cursor-pointer ${
                  activeSplit ? 'unified-tool-item-active text-[#FFFFFF]' : 'text-[#A8AFB8] hover:text-[#F1F2F4]'
                }`}
              >
                <SplitSquareHorizontal className={`w-3.5 h-3.5 ${activeSplit ? 'unified-icon-active' : ''}`} />
              </button>

              {/* Before / After Bypass */}
              <button
                type="button"
                onClick={() => setBypassGrade((b) => !b)}
                aria-pressed={bypassGrade}
                aria-label="Bypass color grading (Before/After)"
                title="Before / After Grade Bypass"
                className={`unified-tool-item w-6 h-6 flex items-center justify-center cursor-pointer ${
                  bypassGrade ? 'unified-tool-item-active text-[#FFFFFF]' : 'text-[#A8AFB8] hover:text-[#F1F2F4]'
                }`}
              >
                {bypassGrade ? <EyeOff className="w-3.5 h-3.5 unified-icon-active" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          )}

          {/* Playback Resolution Quick Selector */}
          {!compactHeader && !dualMonitor && (
            <select
              aria-label="Playback Resolution"
              title="Playback Resolution"
              value={cfg.previewScale}
              onChange={(e) => onUpdateCanvas({ previewScale: Number(e.target.value) as 1 | 0.5 | 0.25 })}
              className="h-7 px-2 rounded-[7px] bg-[#111316] border border-[#262A31] text-[10px] font-mono text-[#A5ABB3] focus:outline-none focus:border-[#8298B0] cursor-pointer hidden lg:block"
            >
              <option value={1} className="bg-[#191C20]">Full</option>
              <option value={0.5} className="bg-[#191C20]">Half (1/2)</option>
              <option value={0.25} className="bg-[#191C20]">Draft (1/4)</option>
            </select>
          )}

          {/* Floating Curved Zoom & Capture Navigation Strip */}
          <div className="curved-nav-glass rounded-[12px] p-0.5 flex items-center gap-0.5">
            <button
              type="button"
              data-testid="viewer-zoom-out"
              onClick={() => handleStepZoom(-1)}
              aria-label="Zoom out viewer"
              title="Zoom Out Viewer"
              className="unified-tool-item w-6 h-6 flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <label className="sr-only" htmlFor="monitor-zoom-select">Monitor Zoom</label>
            <select
              id="monitor-zoom-select"
              aria-label="Monitor Zoom"
              value={
                cfg.fitMode === 'fit'
                  ? 'fit'
                  : cfg.fitMode === 'fill'
                    ? 'fill'
                    : cfg.fitMode === 'actual'
                      ? 'actual'
                      : String(cfg.zoom)
              }
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'fit') onUpdateCanvas({ fitMode: 'fit', zoom: 1 });
                else if (v === 'fill') onUpdateCanvas({ fitMode: 'fill', zoom: 1 });
                else if (v === 'actual') onUpdateCanvas({ fitMode: 'actual', zoom: 1 });
                else onUpdateCanvas({ fitMode: 'custom', zoom: parseFloat(v) });
              }}
              className="h-6 px-1.5 rounded-[7px] bg-transparent text-[10px] font-mono text-[#F1F2F4] focus:outline-none cursor-pointer"
            >
              <option value="fit" className="bg-[#191C20]">Fit</option>
              <option value="fill" className="bg-[#191C20]">Fill</option>
              <option value="0.25" className="bg-[#191C20]">25%</option>
              <option value="0.5" className="bg-[#191C20]">50%</option>
              <option value="0.75" className="bg-[#191C20]">75%</option>
              <option value="1" className="bg-[#191C20]">100%</option>
              <option value="1.25" className="bg-[#191C20]">125%</option>
              <option value="1.5" className="bg-[#191C20]">150%</option>
              <option value="2" className="bg-[#191C20]">200%</option>
              <option value="3" className="bg-[#191C20]">300%</option>
              <option value="actual" className="bg-[#191C20]">1:1</option>
            </select>
            <button
              type="button"
              data-testid="viewer-zoom-in"
              onClick={() => handleStepZoom(1)}
              aria-label="Zoom in viewer"
              title="Zoom In Viewer"
              className="unified-tool-item w-6 h-6 flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <span className="h-3.5 w-px bg-white/[0.06] mx-0.5" aria-hidden="true" />
            <button
              type="button"
              onClick={handleCaptureScreenshot}
              aria-label="Capture frame screenshot"
              title="Capture Frame PNG"
              className="unified-tool-item w-6 h-6 flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
            {!compactHeader && (
              <button
                type="button"
                onClick={() => setCanvasSettingsOpen((v) => !v)}
                aria-expanded={canvasSettingsOpen}
                title="Canvas & Background Settings"
                className={`unified-tool-item h-6 px-2 text-[10.5px] font-medium flex items-center gap-1 cursor-pointer ${
                  canvasSettingsOpen ? 'unified-tool-item-active text-[#FFFFFF]' : 'text-[#A8AFB8] hover:text-[#F1F2F4]'
                }`}
              >
                <Sliders className={`w-3.5 h-3.5 ${canvasSettingsOpen ? 'unified-icon-active' : ''}`} />
                {!dualMonitor && <span className="hidden md:inline">Canvas</span>}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Restrained Frosted-Glass Floating Canvas Settings Popover */}
      {canvasSettingsOpen && (
        <LiquidGlassSurface
          variant="floating"
          className="animate-dropdown-in absolute right-2 top-9 w-80 max-h-[82vh] overflow-y-auto p-3 z-40 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-semibold text-[#F0F2F5]">Canvas & Sequence</span>
            <div className="flex items-center gap-1">
              {onOpenSequenceSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setCanvasSettingsOpen(false);
                    onOpenSequenceSettings();
                  }}
                  title="Open full Sequence Settings"
                  className="h-6 px-2 rounded bg-[#222831] border border-[#3B4452] hover:border-[#8298B0] text-[10px] text-[#F0F2F5] cursor-pointer"
                >
                  Settings…
                </button>
              )}
              <button
                type="button"
                onClick={handleFlipOrientation}
                title="Flip Orientation"
                className="h-6 px-2 rounded bg-[#191C21] border border-[#303740] hover:border-[#8298B0] text-[10px] text-[#F0F2F5] flex items-center gap-1 cursor-pointer"
              >
                <RotateCw className="w-3 h-3" />
                <span>Flip</span>
              </button>
            </div>
          </div>

          {/* Secondary Viewer Overlays & Canvas Controls inside Settings popover */}
          <div className="space-y-1.5 pt-2 border-t border-[#303740]">
            <span className="text-[10px] text-[#AAB1BA]">Guides & Overlays</span>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => onUpdateCanvas({ showSafeArea: !cfg.showSafeArea })}
                aria-pressed={cfg.showSafeArea}
                className={`h-6 px-2 rounded text-[10px] flex items-center gap-1.5 border cursor-pointer ${
                  cfg.showSafeArea
                    ? 'bg-[#2C3440] border-[#8298B0] text-[#F0F2F5]'
                    : 'bg-[#15181D] border-[#303740] text-[#9BA3AE] hover:text-[#F0F2F5]'
                }`}
              >
                <Square className="w-3 h-3" />
                <span>Safe Areas</span>
              </button>
              <button
                type="button"
                onClick={() => onUpdateCanvas({ showGrid: !cfg.showGrid })}
                aria-pressed={cfg.showGrid}
                className={`h-6 px-2 rounded text-[10px] flex items-center gap-1.5 border cursor-pointer ${
                  cfg.showGrid
                    ? 'bg-[#2C3440] border-[#8298B0] text-[#F0F2F5]'
                    : 'bg-[#15181D] border-[#303740] text-[#9BA3AE] hover:text-[#F0F2F5]'
                }`}
              >
                <Grid3X3 className="w-3 h-3" />
                <span>Grid</span>
              </button>
              <button
                type="button"
                onClick={() => onUpdateCanvas({ showRulers: !cfg.showRulers })}
                aria-pressed={cfg.showRulers}
                className={`h-6 px-2 rounded text-[10px] flex items-center gap-1.5 border cursor-pointer ${
                  cfg.showRulers
                    ? 'bg-[#2C3440] border-[#8298B0] text-[#F0F2F5]'
                    : 'bg-[#15181D] border-[#303740] text-[#9BA3AE] hover:text-[#F0F2F5]'
                }`}
              >
                <Ruler className="w-3 h-3" />
                <span>Rulers</span>
              </button>
              <button
                type="button"
                onClick={() => onUpdateCanvas({ showAlignmentGuides: !cfg.showAlignmentGuides })}
                aria-pressed={cfg.showAlignmentGuides}
                className={`h-6 px-2 rounded text-[10px] flex items-center gap-1.5 border cursor-pointer ${
                  cfg.showAlignmentGuides
                    ? 'bg-[#2C3440] border-[#8298B0] text-[#F0F2F5]'
                    : 'bg-[#15181D] border-[#303740] text-[#9BA3AE] hover:text-[#F0F2F5]'
                }`}
              >
                <Crosshair className="w-3 h-3" />
                <span>Center Guides</span>
              </button>
            </div>
            <button
              type="button"
              data-testid="toggle-playback-overlays"
              onClick={() => setShowOverlaysDuringPlayback((v) => !v)}
              aria-pressed={showOverlaysDuringPlayback}
              className={`w-full h-6 px-2 rounded text-[10px] flex items-center justify-between border cursor-pointer ${
                showOverlaysDuringPlayback
                  ? 'bg-[#2C3440] border-[#8298B0] text-[#F0F2F5]'
                  : 'bg-[#15181D] border-[#303740] text-[#9BA3AE] hover:text-[#F0F2F5]'
              }`}
            >
              <span>Overlays During Playback</span>
              <Layers className="w-3 h-3" />
            </button>
          </div>

          <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-1.5">
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Width (px)</span>
              <input
                type="number"
                min={128}
                max={7680}
                value={cfg.width}
                onChange={(e) => handleDimensionChange('width', Number(e.target.value))}
                className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5] text-xs"
              />
            </label>
            <button
              type="button"
              onClick={() => onUpdateCanvas({ lockAspect: !cfg.lockAspect })}
              aria-label="Lock aspect ratio"
              title={cfg.lockAspect ? 'Aspect Ratio Locked' : 'Aspect Ratio Unlocked'}
              className={`h-7 w-7 rounded flex items-center justify-center border cursor-pointer ${
                cfg.lockAspect
                  ? 'bg-[#191C21] border-white/25 text-[#F0F2F5]'
                  : 'bg-[#15181D] border-[#303740] text-[#737D88]'
              }`}
            >
              {cfg.lockAspect ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            </button>
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Height (px)</span>
              <input
                type="number"
                min={128}
                max={4320}
                value={cfg.height}
                onChange={(e) => handleDimensionChange('height', Number(e.target.value))}
                className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5] text-xs"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Frame Rate</span>
              <select
                value={cfg.fps}
                onChange={(e) => onUpdateCanvas({ fps: Number(e.target.value) })}
                className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] font-mono text-[#F0F2F5] text-xs"
              >
                {[23.976, 24, 25, 29.97, 30, 47.952, 48, 50, 59.94, 60, 100, 120].map((rate) => (
                  <option key={rate} value={rate} className="bg-[#1B1F25]">
                    {rate} fps
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Preview Res</span>
              <select
                value={cfg.previewScale}
                onChange={(e) => onUpdateCanvas({ previewScale: Number(e.target.value) as 1 | 0.5 | 0.25 })}
                className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] font-mono text-[#F0F2F5] text-xs"
              >
                <option value={1} className="bg-[#1B1F25]">Full</option>
                <option value={0.5} className="bg-[#1B1F25]">Half (1/2)</option>
                <option value={0.25} className="bg-[#1B1F25]">Quarter (1/4)</option>
              </select>
            </label>
          </div>

          <div className="space-y-2 pt-2 border-t border-[#303740]">
            <span className="text-[10px] text-[#AAB1BA]">Canvas Background</span>
            <div className="grid grid-cols-5 gap-1">
              {(
                [
                  ['transparent', 'Alpha'],
                  ['solid', 'Solid'],
                  ['gradient', 'Grad'],
                  ['image', 'Image'],
                  ['video', 'Video'],
                ] as const
              ).map(([bt, label]) => (
                <button
                  key={bt}
                  type="button"
                  onClick={() => onUpdateCanvas({ backgroundType: bt })}
                  className={`h-7 rounded-[6px] text-[10px] cursor-pointer transition-colors ${
                    cfg.backgroundType === bt
                      ? 'liquid-glass-pill-active text-white font-semibold'
                      : 'bg-[#15181D] border border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {cfg.backgroundType === 'transparent' && (
              <p className="text-[10px] text-[#8E97A3] leading-snug">
                Canvas clears with true alpha transparency. Checkerboard preview is display-only and never baked into export.
              </p>
            )}

            {cfg.backgroundType === 'solid' && (
              <div className="space-y-1.5 pt-1">
                <label className="flex items-center justify-between">
                  <span className="text-[11px] text-[#AAB1BA]">Colour</span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-mono text-[#8E97A3]">{cfg.backgroundColor}</span>
                    <input
                      type="color"
                      value={cfg.backgroundColor}
                      onChange={(e) => onUpdateCanvas({ backgroundColor: e.target.value })}
                      className="w-8 h-6 rounded bg-transparent border border-white/20 cursor-pointer"
                    />
                  </div>
                </label>
                <label className="flex items-center gap-2">
                  <span className="text-[10px] text-[#AAB1BA] w-14">Opacity</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={cfg.backgroundOpacity ?? 1}
                    onChange={(e) => onUpdateCanvas({ backgroundOpacity: Number(e.target.value) })}
                    className="lookout-slider flex-1"
                  />
                  <span className="text-[10px] font-mono text-[#D0D5DC] w-8 text-right">
                    {Math.round((cfg.backgroundOpacity ?? 1) * 100)}%
                  </span>
                </label>
              </div>
            )}

            {cfg.backgroundType === 'gradient' && (() => {
              const stops =
                cfg.gradientStops && cfg.gradientStops.length >= 2
                  ? cfg.gradientStops
                  : [
                      { color: cfg.gradientStart || '#0d1016', position: 0 },
                      { color: cfg.gradientEnd || '#1d232d', position: 1 },
                    ];
              return (
                <div className="space-y-2 pt-1">
                  <div className="grid grid-cols-2 gap-1">
                    {(['linear', 'radial'] as const).map((gt) => (
                      <button
                        key={gt}
                        type="button"
                        onClick={() => onUpdateCanvas({ gradientType: gt })}
                        className={`h-6 rounded text-[10px] capitalize border cursor-pointer ${
                          (cfg.gradientType ?? 'linear') === gt
                            ? 'bg-[#2C3440] border-[#8298B0] text-[#F0F2F5] font-medium'
                            : 'bg-[#15181D] border-[#303740] text-[#9BA3AE]'
                        }`}
                      >
                        {gt}
                      </button>
                    ))}
                  </div>
                  {(cfg.gradientType ?? 'linear') === 'linear' && (
                    <label className="flex items-center gap-2">
                      <span className="text-[10px] text-[#AAB1BA] w-12">Angle</span>
                      <input
                        type="range"
                        min={0}
                        max={360}
                        value={cfg.gradientAngle}
                        onChange={(e) => onUpdateCanvas({ gradientAngle: Number(e.target.value) })}
                        className="lookout-slider flex-1"
                      />
                      <span className="text-[10px] font-mono text-[#D0D5DC] w-9 text-right">{cfg.gradientAngle}°</span>
                    </label>
                  )}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-[#AAB1BA]">Stops</span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = [...stops, { color: '#4B5563', position: 0.5 }].sort(
                            (a, b) => a.position - b.position
                          );
                          onUpdateCanvas({ gradientStops: next });
                        }}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-[#191C21] border border-[#303740] hover:border-[#8298B0] text-[#D0D5DC] cursor-pointer"
                      >
                        + Stop
                      </button>
                    </div>
                    {stops.map((stop, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          type="color"
                          value={stop.color}
                          onChange={(e) => {
                            const next = stops.map((s, i) => (i === idx ? { ...s, color: e.target.value } : s));
                            onUpdateCanvas({
                              gradientStops: next,
                              gradientStart: next[0].color,
                              gradientEnd: next[next.length - 1].color,
                            });
                          }}
                          className="w-6 h-5 rounded bg-transparent border border-white/20 cursor-pointer shrink-0"
                        />
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={stop.position}
                          onChange={(e) => {
                            const next = stops.map((s, i) =>
                              i === idx ? { ...s, position: Number(e.target.value) } : s
                            );
                            onUpdateCanvas({ gradientStops: next });
                          }}
                          className="lookout-slider flex-1"
                        />
                        <span className="text-[9px] font-mono text-[#9BA3AE] w-7 text-right">
                          {Math.round(stop.position * 100)}%
                        </span>
                        {stops.length > 2 && (
                          <button
                            type="button"
                            onClick={() => {
                              const next = stops.filter((_, i) => i !== idx);
                              onUpdateCanvas({
                                gradientStops: next,
                                gradientStart: next[0].color,
                                gradientEnd: next[next.length - 1].color,
                              });
                            }}
                            className="text-[10px] text-[#8E97A3] hover:text-[#F0F2F5] px-1 cursor-pointer"
                            title="Remove stop"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <label className="flex items-center gap-2">
                    <span className="text-[10px] text-[#AAB1BA] w-12">Opacity</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={cfg.backgroundOpacity ?? 1}
                      onChange={(e) => onUpdateCanvas({ backgroundOpacity: Number(e.target.value) })}
                      className="lookout-slider flex-1"
                    />
                    <span className="text-[10px] font-mono text-[#D0D5DC] w-8 text-right">
                      {Math.round((cfg.backgroundOpacity ?? 1) * 100)}%
                    </span>
                  </label>
                </div>
              );
            })()}

            {cfg.backgroundType === 'image' && (
              <div className="space-y-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => bgImageInputRef.current?.click()}
                  className="w-full h-7 rounded bg-[#191C21] border border-[#303740] hover:border-[#8298B0] text-[11px] text-[#F0F2F5] cursor-pointer"
                >
                  {cfg.backgroundImageUrl ? 'Replace Background Image' : 'Choose Background Image'}
                </button>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[#AAB1BA]">Fit</span>
                    <select
                      value={cfg.backgroundImageFit ?? 'fill'}
                      onChange={(e) =>
                        onUpdateCanvas({
                          backgroundImageFit: e.target.value as 'fit' | 'fill' | 'stretch' | 'original',
                        })
                      }
                      className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5]"
                    >
                      <option value="fill">Fill</option>
                      <option value="fit">Fit</option>
                      <option value="stretch">Stretch</option>
                      <option value="original">Original</option>
                    </select>
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[#AAB1BA]">Scale</span>
                    <input
                      type="number"
                      min={0.1}
                      max={4}
                      step={0.05}
                      value={cfg.backgroundImageScale ?? 1}
                      onChange={(e) => onUpdateCanvas({ backgroundImageScale: Number(e.target.value) })}
                      className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] font-mono text-[10px] text-[#F0F2F5]"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[#AAB1BA]">Offset X</span>
                    <input
                      type="number"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={cfg.backgroundImageOffsetX ?? 0}
                      onChange={(e) => onUpdateCanvas({ backgroundImageOffsetX: Number(e.target.value) })}
                      className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] font-mono text-[10px] text-[#F0F2F5]"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[#AAB1BA]">Offset Y</span>
                    <input
                      type="number"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={cfg.backgroundImageOffsetY ?? 0}
                      onChange={(e) => onUpdateCanvas({ backgroundImageOffsetY: Number(e.target.value) })}
                      className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] font-mono text-[10px] text-[#F0F2F5]"
                    />
                  </label>
                </div>
                <label className="flex items-center gap-2">
                  <span className="text-[10px] text-[#AAB1BA] w-12">Rotate</span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    value={cfg.backgroundImageRotation ?? 0}
                    onChange={(e) => onUpdateCanvas({ backgroundImageRotation: Number(e.target.value) })}
                    className="lookout-slider flex-1"
                  />
                  <span className="text-[10px] font-mono text-[#D0D5DC] w-9 text-right">
                    {cfg.backgroundImageRotation ?? 0}°
                  </span>
                </label>
                <label className="flex items-center gap-2">
                  <span className="text-[10px] text-[#AAB1BA] w-12">Opacity</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={cfg.backgroundImageOpacity ?? 1}
                    onChange={(e) => onUpdateCanvas({ backgroundImageOpacity: Number(e.target.value) })}
                    className="lookout-slider flex-1"
                  />
                  <span className="text-[10px] font-mono text-[#D0D5DC] w-8 text-right">
                    {Math.round((cfg.backgroundImageOpacity ?? 1) * 100)}%
                  </span>
                </label>
              </div>
            )}

            {cfg.backgroundType === 'video' && (
              <div className="space-y-1.5 pt-1">
                <label className="space-y-0.5 block">
                  <span className="text-[10px] text-[#AAB1BA]">Media Source</span>
                  <select
                    value={cfg.backgroundVideoMediaId ?? ''}
                    onChange={(e) => {
                      const mid = e.target.value || undefined;
                      const found = project.media.find((m) => m.id === mid);
                      onUpdateCanvas({
                        backgroundVideoMediaId: mid,
                        backgroundVideoUrl: found?.src,
                      });
                    }}
                    className="w-full h-7 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[11px] text-[#F0F2F5]"
                  >
                    <option value="">Select video from Media Browser…</option>
                    {project.media
                      .filter((m) => m.kind === 'video')
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[#AAB1BA]">Fit</span>
                    <select
                      value={cfg.backgroundVideoFit ?? 'fill'}
                      onChange={(e) =>
                        onUpdateCanvas({
                          backgroundVideoFit: e.target.value as 'fit' | 'fill' | 'stretch' | 'original',
                        })
                      }
                      className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5]"
                    >
                      <option value="fill">Fill</option>
                      <option value="fit">Fit</option>
                      <option value="stretch">Stretch</option>
                      <option value="original">Original</option>
                    </select>
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[#AAB1BA]">Speed</span>
                    <input
                      type="number"
                      min={0.1}
                      max={4}
                      step={0.1}
                      value={cfg.backgroundVideoSpeed ?? 1}
                      onChange={(e) => onUpdateCanvas({ backgroundVideoSpeed: Number(e.target.value) })}
                      className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] font-mono text-[10px] text-[#F0F2F5]"
                    />
                  </label>
                </div>
                <div className="flex items-center gap-3 pt-0.5">
                  <label className="flex items-center gap-1.5 text-[10px] text-[#D0D5DC] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfg.backgroundVideoLoop !== false}
                      onChange={(e) => onUpdateCanvas({ backgroundVideoLoop: e.target.checked })}
                      className="accent-[#8298B0]"
                    />
                    Loop
                  </label>
                  <label className="flex items-center gap-1.5 text-[10px] text-[#D0D5DC] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfg.backgroundVideoMuted !== false}
                      onChange={(e) => onUpdateCanvas({ backgroundVideoMuted: e.target.checked })}
                      className="accent-[#8298B0]"
                    />
                    Mute
                  </label>
                </div>
                <label className="flex items-center gap-2">
                  <span className="text-[10px] text-[#AAB1BA] w-12">Opacity</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={cfg.backgroundVideoOpacity ?? 1}
                    onChange={(e) => onUpdateCanvas({ backgroundVideoOpacity: Number(e.target.value) })}
                    className="lookout-slider flex-1"
                  />
                  <span className="text-[10px] font-mono text-[#D0D5DC] w-8 text-right">
                    {Math.round((cfg.backgroundVideoOpacity ?? 1) * 100)}%
                  </span>
                </label>
              </div>
            )}

            <input
              ref={bgImageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  if (cfg.backgroundImageUrl?.startsWith('blob:')) {
                    URL.revokeObjectURL(cfg.backgroundImageUrl);
                  }
                  onUpdateCanvas({ backgroundImageUrl: URL.createObjectURL(f), backgroundType: 'image' });
                }
                e.target.value = '';
              }}
            />
          </div>
        </LiquidGlassSurface>
      )}

      {/* Main Neutral Black-Graphite Canvas Viewport Surround (#0D0F12, zero glass, zero glow) */}
      <div
        ref={viewportRef}
        className="flex-1 min-h-0 bg-[#0D0F12] relative overflow-auto flex p-2"
        style={viewMode25D ? { perspective: '1100px' } : undefined}
      >
        <div
          className={`relative shrink-0 m-auto border border-[#262A31] ${
            cfg.backgroundType === 'transparent' ? '' : 'bg-black'
          }`}
          style={{
            width: `${Math.round(displayW)}px`,
            height: `${Math.round(displayH)}px`,
            transform: viewMode25D ? 'rotateX(12deg) rotateY(-10deg) scale(0.92)' : undefined,
            ...(cfg.backgroundType === 'transparent'
              ? {
                  backgroundImage:
                    'linear-gradient(45deg, #242830 25%, transparent 25%), linear-gradient(-45deg, #242830 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #242830 75%), linear-gradient(-45deg, transparent 75%, #242830 75%)',
                  backgroundSize: '16px 16px',
                  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                  backgroundColor: '#16191E',
                }
              : undefined),
          }}
        >
          {/* Optional Pixel Rulers */}
          {cfg.showRulers && (
            <>
              <div
                aria-hidden="true"
                className="absolute -top-5 left-0 right-0 h-4 bg-[#1B1F25] border-b border-[#303740] flex items-end justify-between px-1 text-[9px] font-mono text-[#737D88] select-none"
              >
                <span>0</span>
                <span>{Math.round(cfg.width * 0.25)}</span>
                <span>{Math.round(cfg.width * 0.5)}</span>
                <span>{Math.round(cfg.width * 0.75)}</span>
                <span>{cfg.width}</span>
              </div>
              <div
                aria-hidden="true"
                className="absolute top-0 bottom-0 -left-7 w-6 bg-[#1B1F25] border-r border-[#303740] flex flex-col items-end justify-between py-1 pr-1 text-[9px] font-mono text-[#737D88] select-none"
              >
                <span>0</span>
                <span>{Math.round(cfg.height * 0.5)}</span>
                <span>{cfg.height}</span>
              </div>
            </>
          )}

          {/* Live Program Frame Canvas (supports Single, Split Wipe, and Side-by-Side 2-Up Compare) */}
          <div className={activeSplit && comparisonLayout === 'side-by-side' ? 'w-full h-full grid grid-cols-2 gap-1 bg-[#090B0E]' : 'w-full h-full'}>
            {activeSplit && comparisonLayout === 'side-by-side' && (
              <div className="relative w-full h-full min-w-0 min-h-0 flex items-center justify-center bg-[#090B0E] overflow-hidden">
                <canvas ref={compareCanvasRef} className="w-full h-full object-contain block" />
                <span className="pointer-events-none absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#15181D]/80 border border-[#303740] text-[9px] font-mono text-[#F0F2F5]">
                  {comparisonStillDataUrl
                    ? `REF: ${comparisonClipLabel || 'Still'}`
                    : comparisonClipFrame !== null
                      ? `REF: ${comparisonClipLabel || 'Clip'}`
                      : 'ORIGINAL'}
                </span>
              </div>
            )}
            <div className={activeSplit && comparisonLayout === 'side-by-side' ? 'relative w-full h-full min-w-0 min-h-0 flex items-center justify-center bg-[#090B0E] overflow-hidden' : 'w-full h-full'}>
              <canvas
                ref={canvasRef}
                data-testid="program-canvas"
                className={activeSplit && comparisonLayout === 'side-by-side' ? 'w-full h-full object-contain block' : 'w-full h-full block'}
              />
              {!isPlaying &&
                project.clips.length === 0 &&
                cfg.backgroundType === 'solid' &&
                (cfg.backgroundColor || '#000000').toLowerCase() === '#000000' && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-center px-4">
                    <span className="text-[11px] font-medium tracking-wide text-[#737D88]">
                      Sequence is empty
                    </span>
                    <span className="text-[10px] text-[#565E68]">
                      Import media in the browser and insert or drop clips onto the timeline
                    </span>
                  </div>
                )}
              {activeSplit && comparisonLayout === 'side-by-side' && (
                <span className="pointer-events-none absolute top-2 right-2 px-1.5 py-0.5 rounded bg-[#15181D]/80 border border-[#303740] text-[9px] font-mono text-[#F0F2F5]">
                  GRADED
                </span>
              )}
            </div>
          </div>

          {/* Split-Screen Before / Reference Overlay Canvas */}
          {activeSplit && comparisonLayout !== 'side-by-side' && (
            <>
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none"
                style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
              >
                <canvas ref={compareCanvasRef} className="w-full h-full block" />
              </div>
              <div
                style={{ left: `${splitPos}%` }}
                onPointerDown={(e) => {
                  const box = e.currentTarget.parentElement?.getBoundingClientRect();
                  if (!box) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const onMove = (ev: PointerEvent) => {
                    const pct = ((ev.clientX - box.left) / box.width) * 100;
                    setSplitPos(Math.max(5, Math.min(95, pct)));
                  };
                  const onUp = () => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                  };
                  window.addEventListener('pointermove', onMove);
                  window.addEventListener('pointerup', onUp);
                }}
                title="Drag split-screen comparison wipe"
                className="absolute top-0 bottom-0 w-3 -ml-1.5 cursor-ew-resize z-20 flex items-center justify-center"
              >
                <div className="w-px h-full bg-white/85 shadow-[0_0_8px_rgba(0,0,0,0.9)]" />
                <div className="absolute w-4 h-7 rounded bg-[#191C21] border border-white/40 flex items-center justify-center text-[8px] font-mono text-white">
                  ⇆
                </div>
              </div>
              <span className="pointer-events-none absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#15181D]/80 border border-[#303740] text-[9px] font-mono text-[#F0F2F5]">
                {comparisonStillDataUrl
                  ? `REF: ${comparisonClipLabel || 'Still'}`
                  : comparisonClipFrame !== null
                    ? `REF: ${comparisonClipLabel || 'Clip'}`
                    : 'ORIGINAL'}
              </span>
              <span className="pointer-events-none absolute top-2 right-2 px-1.5 py-0.5 rounded bg-[#15181D]/80 border border-[#303740] text-[9px] font-mono text-[#F0F2F5]">
                GRADED
              </span>
            </>
          )}

          {bypassGrade && !activeSplit && (
            <span className="pointer-events-none absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#15181D]/85 border border-white/20 text-[9px] font-mono text-[#F0F2F5]">
              GRADE BYPASSED (BEFORE)
            </span>
          )}

          {snapshotNotice && (
            <span className="pointer-events-none absolute bottom-2 right-2 px-2 py-0.5 rounded bg-[#191C21]/95 border border-white/20 text-[10px] text-[#F0F2F5]">
              PNG frame captured
            </span>
          )}

          {/* Overlay Guides (SVG) */}
          {(cfg.showSafeArea || cfg.showGrid || cfg.showAlignmentGuides) && (
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {cfg.showSafeArea && (
                <>
                  <rect x="5" y="5" width="90" height="90" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="0.3" strokeDasharray="1.5 1.5" />
                  <rect x="10" y="10" width="80" height="80" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="0.3" />
                </>
              )}
              {cfg.showGrid && (
                <>
                  <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(255,255,255,0.22)" strokeWidth="0.25" />
                  <line x1="66.66" y1="0" x2="66.66" y2="100" stroke="rgba(255,255,255,0.22)" strokeWidth="0.25" />
                  <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(255,255,255,0.22)" strokeWidth="0.25" />
                  <line x1="0" y1="66.66" x2="100" y2="66.66" stroke="rgba(255,255,255,0.22)" strokeWidth="0.25" />
                </>
              )}
              {cfg.showAlignmentGuides && (
                <>
                  <line x1="48.5" y1="50" x2="51.5" y2="50" stroke="rgba(255,255,255,0.32)" strokeWidth="0.3" />
                  <line x1="50" y1="48" x2="50" y2="52" stroke="rgba(255,255,255,0.32)" strokeWidth="0.3" />
                </>
              )}
            </svg>
          )}
          {/* Live Chroma Key Eyedropper Sampler Overlay */}
          {eyedropperActive && onPickEyedropperColor && (
            <div
              data-testid="eyedropper-overlay"
              onPointerMove={(e) => {
                const rgb = sampleCanvasPixelAt(e.clientX, e.clientY);
                if (rgb) {
                  const hex = `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
                  setHoverSample({ rgb, hex });
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                const rgb = sampleCanvasPixelAt(e.clientX, e.clientY);
                if (rgb) {
                  onPickEyedropperColor(rgb);
                }
                setHoverSample(null);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setHoverSample(null);
                onCancelEyedropper?.();
              }}
              title="Click any pixel on the video frame to sample Chroma Key colour · Right-click to cancel"
              className="absolute inset-0 z-40 cursor-crosshair ring-1 ring-white/50 flex items-start justify-center pt-2"
            >
              <div className="pointer-events-none px-2.5 py-1 rounded-lg bg-[#15181D]/92 border border-white/25 text-[10px] font-mono text-[#F0F2F5] flex items-center gap-2 shadow-lg">
                <span
                  className="w-3 h-3 rounded-sm border border-white/40 shrink-0"
                  style={{ backgroundColor: hoverSample?.hex ?? '#00b140' }}
                />
                <span>
                  {hoverSample
                    ? `Sample ${hoverSample.hex.toUpperCase()} (${hoverSample.rgb.join(', ')})`
                    : 'Eyedropper Active · Click Frame to Sample Key Colour'}
                </span>
              </div>
            </div>
          )}

          {/* Optional Interactive On-Canvas Object Placement Overlay (Edit VFX Mode — hidden during playback unless enabled) */}
          {objectPlacementMode && !eyedropperActive && (!isPlaying || showOverlaysDuringPlayback) && onDragClipPosition && (
            <div
              onPointerDown={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                let lastX = e.clientX;
                let lastY = e.clientY;
                e.currentTarget.setPointerCapture(e.pointerId);
                const onMove = (ev: PointerEvent) => {
                  const dx = (ev.clientX - lastX) / Math.max(1, box.width);
                  const dy = (ev.clientY - lastY) / Math.max(1, box.height);
                  lastX = ev.clientX;
                  lastY = ev.clientY;
                  onDragClipPosition(dx, dy);
                };
                const onUp = () => {
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', onUp);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
              }}
              title="Drag anywhere on frame to reposition selected clip"
              className="absolute inset-0 cursor-move z-30 border border-dashed border-[#8298B0]/65 flex items-center justify-center"
            >
              <span className="pointer-events-none px-2 py-0.5 rounded bg-[#12161B]/90 border border-[#29313A] text-[10px] font-mono text-[#F0F2F5]">
                Drag to Place · {selectedClipLabel || 'Active Layer'}
              </span>
            </div>
          )}

          {/* Interactive On-Canvas Transform / Crop / Mask / Rotoscope / Shapes / Draw Overlays (strictly separated from playback video) */}
          {!eyedropperActive && (!isPlaying || showOverlaysDuringPlayback) && selectedClip && activeEditOverlay && onUpdateSelectedClip && (() => {
            const localFrame = Math.max(0, Math.round(project.playheadFrame - selectedClip.startFrame));

            const scheduleDraftPreview = () => {
              if (draftRafRef.current !== null) return;
              draftRafRef.current = requestAnimationFrame(() => {
                draftRafRef.current = null;
                setDraftPreviewPoints(draftStrokeRef.current.map((p) => ({ x: p.x, y: p.y })));
              });
            };

            const clearDraftStroke = () => {
              draftStrokeRef.current = [];
              if (draftRafRef.current !== null) {
                cancelAnimationFrame(draftRafRef.current);
                draftRafRef.current = null;
              }
              setDraftPreviewPoints([]);
            };

            /* ── 1. TRANSFORM BOUNDING BOX & MOTION PATH OVERLAY ── */
            if (activeEditOverlay === 'transform' && !objectPlacementMode) {
              const cx = (0.5 + selectedClip.transform.positionX) * 100;
              const cy = (0.5 + selectedClip.transform.positionY) * 100;
              const wPct = Math.max(12, Math.min(100, selectedClip.transform.scaleX * 100));
              const hPct = Math.max(12, Math.min(100, selectedClip.transform.scaleY * 100));
              const posXKfs = selectedClip.keyframes.positionX ?? [];
              const posYKfs = selectedClip.keyframes.positionY ?? [];
              const motionFrames = Array.from(
                new Set([...posXKfs.map((k) => k.frame), ...posYKfs.map((k) => k.frame)])
              ).sort((a, b) => a - b);
              const motionPts = motionFrames.map((f) => {
                const kx = posXKfs.find((k) => k.frame === f)?.value ?? selectedClip.transform.positionX;
                const ky = posYKfs.find((k) => k.frame === f)?.value ?? selectedClip.transform.positionY;
                return { x: (0.5 + kx) * 100, y: (0.5 + ky) * 100 };
              });
              return (
                <svg
                  data-testid="interactive-transform-overlay"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full z-25 pointer-events-none"
                >
                  {motionPts.length >= 2 && (
                    <polyline
                      points={motionPts.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="none"
                      stroke="#E5E5E5"
                      strokeWidth="0.38"
                      strokeDasharray="1.4 1"
                    />
                  )}
                  {motionPts.map((p, i) => (
                    <circle key={i} cx={p.x} cy={p.y} r={0.95} fill="#F5F5F5" stroke="#080809" strokeWidth="0.3" />
                  ))}
                  {/* Null Object Non-Export Wireframe Crosshair */}
                  {selectedClip.layerType === 'null' && (
                    <g stroke="#E5A93C" strokeWidth="0.45" fill="none">
                      <rect x={cx - 6} y={cy - 6} width={12} height={12} strokeDasharray="1.5 1" />
                      <line x1={cx - 8} y1={cy} x2={cx + 8} y2={cy} />
                      <line x1={cx} y1={cy - 8} x2={cx} y2={cy + 8} />
                    </g>
                  )}
                  {/* Light Layer Non-Export Emitter Ring & Radius */}
                  {selectedClip.layerType === 'light' && selectedClip.lightConfig && (
                    <g stroke={selectedClip.lightConfig.color} strokeWidth="0.4" fill="none" opacity={0.85}>
                      <circle
                        cx={selectedClip.lightConfig.x * 100}
                        cy={selectedClip.lightConfig.y * 100}
                        r={Math.max(3, selectedClip.lightConfig.radius * 40)}
                        strokeDasharray="2 1.4"
                      />
                      <circle
                        cx={selectedClip.lightConfig.x * 100}
                        cy={selectedClip.lightConfig.y * 100}
                        r={1.8}
                        fill={selectedClip.lightConfig.color}
                      />
                    </g>
                  )}
                  <rect
                    x={cx - wPct * 0.5}
                    y={cy - hPct * 0.5}
                    width={wPct}
                    height={hPct}
                    fill="none"
                    stroke="rgba(242,243,245,0.45)"
                    strokeWidth="0.32"
                    strokeDasharray="1.6 1.2"
                  />
                  {/* Center Pivot / Drag Handle */}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={1.5}
                    fill="#F2F3F5"
                    stroke="#08090B"
                    strokeWidth="0.45"
                    className="pointer-events-auto cursor-move"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      const svg = e.currentTarget.ownerSVGElement;
                      if (!svg) return;
                      const box = svg.getBoundingClientRect();
                      const startX = e.clientX;
                      const startY = e.clientY;
                      const origPosX = selectedClip.transform.positionX;
                      const origPosY = selectedClip.transform.positionY;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      const onMove = (ev: PointerEvent) => {
                        const dx = (ev.clientX - startX) / Math.max(1, box.width);
                        const dy = (ev.clientY - startY) / Math.max(1, box.height);
                        onUpdateSelectedClip((c) => ({
                          ...c,
                          transform: {
                            ...c.transform,
                            positionX: Math.max(-1, Math.min(1, origPosX + dx)),
                            positionY: Math.max(-1, Math.min(1, origPosY + dy)),
                          },
                        }));
                      };
                      const onUp = () => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                      };
                      window.addEventListener('pointermove', onMove);
                      window.addEventListener('pointerup', onUp);
                    }}
                  />
                </svg>
              );
            }

            /* ── 1B. DEDICATED INTERACTIVE TEXT BOX, RESIZE HANDLES & DIRECT IN-PREVIEW EDITOR ── */
            if (activeEditOverlay === 'text' && selectedClip.kind === 'text' && selectedClip.text) {
              const t = selectedClip.text;
              const vAlign = t.verticalAlign ?? 'middle';
              const baseYNorm = vAlign === 'top' ? 0.24 : vAlign === 'bottom' ? 0.78 : 0.5;
              const cx = (0.5 + selectedClip.transform.positionX) * 100;
              const cy = (baseYNorm + selectedClip.transform.positionY) * 100;
              const boxW = Math.max(18, Math.min(95, (t.maxWidthRatio ?? 0.78) * 100 * selectedClip.transform.scaleX));
              const lineCount = Math.max(1, t.content.split('\n').length);
              const autoH = Math.max(12, Math.min(85, ((t.fontSize * t.leading * lineCount) / 1080) * 100 + 8));
              const boxH =
                t.boxMode === 'paragraph' && t.boxHeightRatio
                  ? Math.max(12, Math.min(90, t.boxHeightRatio * 100 * selectedClip.transform.scaleY))
                  : autoH;
              const leftPct = Math.max(1, Math.min(99 - boxW, cx - boxW * 0.5));
              const topPct = Math.max(1, Math.min(99 - boxH, cy - boxH * 0.5));
              const snapCenterX = Math.abs(selectedClip.transform.positionX) < 0.015;
              const snapCenterY = Math.abs(selectedClip.transform.positionY) < 0.015;

              const startTextResize = (
                corner: 'nw' | 'ne' | 'sw' | 'se',
                e: React.PointerEvent<HTMLDivElement>
              ) => {
                e.stopPropagation();
                const parent = e.currentTarget.parentElement?.parentElement;
                if (!parent) return;
                const rect = parent.getBoundingClientRect();
                const startX = e.clientX;
                const startY = e.clientY;
                const origFontSize = t.fontSize;
                const origW = t.maxWidthRatio ?? 0.78;
                const origH = t.boxHeightRatio ?? 0.42;
                const lockRatio = t.preserveAspectOnResize !== false;
                e.currentTarget.setPointerCapture(e.pointerId);

                const onMove = (ev: PointerEvent) => {
                  const dx = ((ev.clientX - startX) / Math.max(1, rect.width)) * (corner === 'nw' || corner === 'sw' ? -2 : 2);
                  const dy = ((ev.clientY - startY) / Math.max(1, rect.height)) * (corner === 'nw' || corner === 'ne' ? -2 : 2);
                  const preserve = lockRatio || ev.shiftKey;
                  onUpdateSelectedClip((c) => {
                    if (!c.text) return c;
                    if (preserve) {
                      const ratio = Math.max(0.25, Math.min(3.5, 1 + (Math.abs(dx) >= Math.abs(dy) ? dx : dy)));
                      return {
                        ...c,
                        text: {
                          ...c.text,
                          fontSize: Math.max(12, Math.min(240, Math.round(origFontSize * ratio))),
                          maxWidthRatio: Math.max(0.18, Math.min(0.95, Number((origW * ratio).toFixed(3)))),
                          boxHeightRatio: Math.max(0.1, Math.min(0.95, Number((origH * ratio).toFixed(3)))),
                        },
                      };
                    }
                    return {
                      ...c,
                      text: {
                        ...c.text,
                        boxMode: 'paragraph',
                        textWrap: true,
                        maxWidthRatio: Math.max(0.18, Math.min(0.95, Number((origW + dx).toFixed(3)))),
                        boxHeightRatio: Math.max(0.1, Math.min(0.95, Number((origH + dy).toFixed(3)))),
                      },
                    };
                  });
                };
                const onUp = () => {
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', onUp);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
              };

              return (
                <div
                  data-testid="interactive-text-overlay"
                  className="absolute inset-0 z-30 pointer-events-none select-none"
                >
                  {/* Subtle center alignment snap guides */}
                  {snapCenterX && (
                    <div className="absolute top-0 bottom-0 left-1/2 w-px bg-white/55 pointer-events-none" />
                  )}
                  {snapCenterY && (
                    <div className="absolute left-0 right-0 top-1/2 h-px bg-white/55 pointer-events-none" />
                  )}

                  {/* Draggable Text Selection Box */}
                  <div
                    style={{
                      left: `${leftPct}%`,
                      top: `${topPct}%`,
                      width: `${boxW}%`,
                      height: `${boxH}%`,
                      transform: selectedClip.transform.rotation
                        ? `rotate(${selectedClip.transform.rotation}deg)`
                        : undefined,
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onToggleEditTextOnCanvas?.(true);
                    }}
                    onPointerDown={(e) => {
                      if (editingTextOnCanvas) return;
                      e.stopPropagation();
                      const parent = e.currentTarget.parentElement;
                      if (!parent) return;
                      const rect = parent.getBoundingClientRect();
                      const startX = e.clientX;
                      const startY = e.clientY;
                      const origPosX = selectedClip.transform.positionX;
                      const origPosY = selectedClip.transform.positionY;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      const onMove = (ev: PointerEvent) => {
                        let nx = Math.max(-1, Math.min(1, origPosX + (ev.clientX - startX) / Math.max(1, rect.width)));
                        let ny = Math.max(-1, Math.min(1, origPosY + (ev.clientY - startY) / Math.max(1, rect.height)));
                        if (Math.abs(nx) < 0.015) nx = 0;
                        if (Math.abs(ny) < 0.015) ny = 0;
                        onUpdateSelectedClip((c) => ({
                          ...c,
                          transform: { ...c.transform, positionX: nx, positionY: ny },
                        }));
                      };
                      const onUp = () => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                      };
                      window.addEventListener('pointermove', onMove);
                      window.addEventListener('pointerup', onUp);
                    }}
                    title="Drag to move · Double-click to edit text directly"
                    className={`absolute pointer-events-auto rounded border transition-colors ${
                      editingTextOnCanvas
                        ? 'border-white bg-black/75'
                        : 'border-white/75 border-dashed hover:border-white cursor-move'
                    }`}
                  >
                    {editingTextOnCanvas ? (
                      <textarea
                        autoFocus
                        data-testid="canvas-inline-text-editor"
                        aria-label="Direct on-canvas text editor"
                        value={t.content}
                        onChange={(e) =>
                          onUpdateSelectedClip((c) =>
                            c.text ? { ...c, text: { ...c.text, content: e.target.value } } : c
                          )
                        }
                        onBlur={() => onToggleEditTextOnCanvas?.(false)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Escape') {
                            onToggleEditTextOnCanvas?.(false);
                          }
                        }}
                        style={{
                          fontFamily: `"${t.fontFamily}", sans-serif`,
                          fontWeight: t.fontWeight,
                          fontStyle: t.fontStyle ?? 'normal',
                          textAlign: t.align === 'justify' ? 'left' : t.align,
                          color: t.fillColor,
                        }}
                        className="w-full h-full p-2 bg-transparent text-sm leading-snug resize-none focus:outline-none"
                      />
                    ) : (
                      <span className="pointer-events-none absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-[#0C0F15]/90 border border-white/15 text-[9px] font-mono text-[#D4DCE8] whitespace-nowrap">
                        Double-click to edit · Drag corners to resize
                      </span>
                    )}

                    {/* 4 Corner Resize Handles */}
                    {!editingTextOnCanvas &&
                      (
                        [
                          ['nw', '-left-1.5 -top-1.5 cursor-nwse-resize'],
                          ['ne', '-right-1.5 -top-1.5 cursor-nesw-resize'],
                          ['sw', '-left-1.5 -bottom-1.5 cursor-nesw-resize'],
                          ['se', '-right-1.5 -bottom-1.5 cursor-nwse-resize'],
                        ] as const
                      ).map(([corner, posCls]) => (
                        <div
                          key={corner}
                          data-testid={`text-resize-handle-${corner}`}
                          onPointerDown={(e) => startTextResize(corner, e)}
                          className={`absolute w-3 h-3 rounded-sm bg-[#F4F6FA] border border-[#0B0E14] shadow ${posCls}`}
                        />
                      ))}
                  </div>
                </div>
              );
            }

            /* ── 2. DEDICATED INTERACTIVE CROP & FRAME OVERLAY ── */
            if (activeEditOverlay === 'crop') {
              const l = selectedClip.transform.cropLeft * 100;
              const r = selectedClip.transform.cropRight * 100;
              const t = selectedClip.transform.cropTop * 100;
              const b = selectedClip.transform.cropBottom * 100;
              const w = Math.max(5, 100 - l - r);
              const h = Math.max(5, 100 - t - b);

              const startCropDrag = (edge: 'left' | 'right' | 'top' | 'bottom', e: React.PointerEvent<SVGElement>) => {
                e.stopPropagation();
                const svg = e.currentTarget.ownerSVGElement;
                if (!svg) return;
                const box = svg.getBoundingClientRect();
                e.currentTarget.setPointerCapture(e.pointerId);
                const onMove = (ev: PointerEvent) => {
                  const nx = Math.max(0, Math.min(1, (ev.clientX - box.left) / Math.max(1, box.width)));
                  const ny = Math.max(0, Math.min(1, (ev.clientY - box.top) / Math.max(1, box.height)));
                  onUpdateSelectedClip((c) => {
                    const tr = { ...c.transform, cropAspectPreset: 'custom' as const };
                    if (edge === 'left') tr.cropLeft = Math.max(0, Math.min(0.45, nx));
                    else if (edge === 'right') tr.cropRight = Math.max(0, Math.min(0.45, 1 - nx));
                    else if (edge === 'top') tr.cropTop = Math.max(0, Math.min(0.45, ny));
                    else if (edge === 'bottom') tr.cropBottom = Math.max(0, Math.min(0.45, 1 - ny));
                    return { ...c, transform: tr };
                  });
                };
                const onUp = () => {
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', onUp);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
              };

              return (
                <svg
                  data-testid="interactive-crop-overlay"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full z-30"
                >
                  {/* Dimmed exterior crop bands */}
                  <rect x={0} y={0} width={100} height={t} fill="rgba(5,6,8,0.58)" className="pointer-events-none" />
                  <rect x={0} y={100 - b} width={100} height={b} fill="rgba(5,6,8,0.58)" className="pointer-events-none" />
                  <rect x={0} y={t} width={l} height={h} fill="rgba(5,6,8,0.58)" className="pointer-events-none" />
                  <rect x={100 - r} y={t} width={r} height={h} fill="rgba(5,6,8,0.58)" className="pointer-events-none" />
                  {/* Active crop frame + rule-of-thirds guides */}
                  <rect x={l} y={t} width={w} height={h} fill="none" stroke="#F2F3F5" strokeWidth="0.48" className="pointer-events-none" />
                  <line x1={l + w / 3} y1={t} x2={l + w / 3} y2={t + h} stroke="rgba(255,255,255,0.22)" strokeWidth="0.25" className="pointer-events-none" />
                  <line x1={l + (w * 2) / 3} y1={t} x2={l + (w * 2) / 3} y2={t + h} stroke="rgba(255,255,255,0.22)" strokeWidth="0.25" className="pointer-events-none" />
                  <line x1={l} y1={t + h / 3} x2={l + w} y2={t + h / 3} stroke="rgba(255,255,255,0.22)" strokeWidth="0.25" className="pointer-events-none" />
                  <line x1={l} y1={t + (h * 2) / 3} x2={l + w} y2={t + (h * 2) / 3} stroke="rgba(255,255,255,0.22)" strokeWidth="0.25" className="pointer-events-none" />
                  {/* Draggable Left / Right / Top / Bottom edge handles */}
                  <rect x={Math.max(0, l - 0.8)} y={t + h * 0.5 - 4} width={1.6} height={8} rx={0.6} fill="#F5F5F5" stroke="#080809" strokeWidth="0.3" className="cursor-ew-resize" onPointerDown={(e) => startCropDrag('left', e)} />
                  <rect x={Math.min(98.4, 100 - r - 0.8)} y={t + h * 0.5 - 4} width={1.6} height={8} rx={0.6} fill="#F5F5F5" stroke="#080809" strokeWidth="0.3" className="cursor-ew-resize" onPointerDown={(e) => startCropDrag('right', e)} />
                  <rect x={l + w * 0.5 - 4} y={Math.max(0, t - 0.8)} width={8} height={1.6} rx={0.6} fill="#F5F5F5" stroke="#080809" strokeWidth="0.3" className="cursor-ns-resize" onPointerDown={(e) => startCropDrag('top', e)} />
                  <rect x={l + w * 0.5 - 4} y={Math.min(98.4, 100 - b - 0.8)} width={8} height={1.6} rx={0.6} fill="#F5F5F5" stroke="#080809" strokeWidth="0.3" className="cursor-ns-resize" onPointerDown={(e) => startCropDrag('bottom', e)} />
                </svg>
              );
            }

            /* ── 3. ADVANCED DRAWING & RETOUCHING CANVAS OVERLAY (LIVE BRUSH CURSOR, STABILISATION, STROKE MOVE) ── */
            if (activeEditOverlay === 'draw') {
              const activeDrawingLayer =
                (selectedClip.drawingLayers ?? []).find((l) => l.id === paintSettings.activeLayerId) ??
                (selectedClip.drawingLayers ?? [])[(selectedClip.drawingLayers ?? []).length - 1] ??
                null;
              const cursorRadiusPct = Math.max(0.6, (paintSettings.size / 1080) * 50);
              const targetMoveStroke =
                (selectedClip.paintStrokes ?? []).find((s) => s.id === selectedStrokeId) ??
                (selectedClip.paintStrokes ?? [])[(selectedClip.paintStrokes ?? []).length - 1] ??
                null;

              return (
                <svg
                  data-testid="interactive-draw-overlay"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className={`absolute inset-0 w-full h-full z-35 touch-none ${
                    paintSettings.selectStrokeMode ? 'cursor-move' : 'cursor-crosshair'
                  }`}
                  onPointerMove={(e) => {
                    const box = e.currentTarget.getBoundingClientRect();
                    const nx = Math.max(0, Math.min(1, (e.clientX - box.left) / Math.max(1, box.width)));
                    const ny = Math.max(0, Math.min(1, (e.clientY - box.top) / Math.max(1, box.height)));
                    setBrushCursor({ x: nx, y: ny });
                  }}
                  onPointerLeave={() => setBrushCursor(null)}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const box = e.currentTarget.getBoundingClientRect();
                    const nx = Math.max(0, Math.min(1, (e.clientX - box.left) / Math.max(1, box.width)));
                    const ny = Math.max(0, Math.min(1, (e.clientY - box.top) / Math.max(1, box.height)));

                    // Move / Select individual stroke mode
                    if (paintSettings.selectStrokeMode && targetMoveStroke) {
                      onSelectStrokeId?.(targetMoveStroke.id);
                      const startX = e.clientX;
                      const startY = e.clientY;
                      const origOx = targetMoveStroke.offsetX ?? 0;
                      const origOy = targetMoveStroke.offsetY ?? 0;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      const onMove = (ev: PointerEvent) => {
                        const dx = (ev.clientX - startX) / Math.max(1, box.width);
                        const dy = (ev.clientY - startY) / Math.max(1, box.height);
                        onUpdateSelectedClip((c) => ({
                          ...c,
                          paintStrokes: (c.paintStrokes ?? []).map((s) =>
                            s.id === targetMoveStroke.id
                              ? { ...s, offsetX: origOx + dx, offsetY: origOy + dy }
                              : s
                          ),
                        }));
                      };
                      const onUp = () => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                      };
                      window.addEventListener('pointermove', onMove);
                      window.addEventListener('pointerup', onUp);
                      return;
                    }

                    // Respect locked active drawing layer
                    if (activeDrawingLayer?.locked) return;

                    // Alt+Click samples Clone / Heal source anchor point
                    if (e.altKey && (paintSettings.tool === 'clone' || paintSettings.tool === 'heal')) {
                      cloneAnchorRef.current = { x: nx, y: ny };
                      setCloneSourceVisual({ x: nx, y: ny });
                      return;
                    }

                    let cloneOffsetX = paintSettings.cloneOffsetX;
                    let cloneOffsetY = paintSettings.cloneOffsetY;
                    if (
                      cloneAnchorRef.current &&
                      (paintSettings.tool === 'clone' || paintSettings.tool === 'heal')
                    ) {
                      cloneOffsetX = cloneAnchorRef.current.x - nx;
                      cloneOffsetY = cloneAnchorRef.current.y - ny;
                      onChangePaintSettings?.({ cloneOffsetX, cloneOffsetY });
                    }

                    const pressure = e.pressure && e.pressure > 0 ? e.pressure : 1;
                    draftStrokeRef.current = [
                      { x: nx, y: ny, pressure, tiltX: e.tiltX || 0, tiltY: e.tiltY || 0 },
                    ];
                    scheduleDraftPreview();
                    e.currentTarget.setPointerCapture(e.pointerId);

                    let smoothX = nx;
                    let smoothY = ny;
                    const stabAlpha = Math.max(0.18, 1 - (paintSettings.stabilisation ?? 0) * 0.78);

                    const onMove = (ev: PointerEvent) => {
                      const rawX = Math.max(0, Math.min(1, (ev.clientX - box.left) / Math.max(1, box.width)));
                      const rawY = Math.max(0, Math.min(1, (ev.clientY - box.top) / Math.max(1, box.height)));
                      smoothX = smoothX + (rawX - smoothX) * stabAlpha;
                      smoothY = smoothY + (rawY - smoothY) * stabAlpha;
                      const prev = draftStrokeRef.current[draftStrokeRef.current.length - 1];
                      if (!prev || Math.hypot(smoothX - prev.x, smoothY - prev.y) >= 0.002) {
                        draftStrokeRef.current.push({
                          x: smoothX,
                          y: smoothY,
                          pressure: ev.pressure && ev.pressure > 0 ? ev.pressure : 1,
                          tiltX: ev.tiltX || 0,
                          tiltY: ev.tiltY || 0,
                        });
                        scheduleDraftPreview();
                      }
                    };
                    const finish = (commit: boolean) => {
                      window.removeEventListener('pointermove', onMove);
                      window.removeEventListener('pointerup', onUp);
                      window.removeEventListener('pointercancel', onCancel);
                      const pts = [...draftStrokeRef.current];
                      clearDraftStroke();
                      if (commit && pts.length > 0) {
                        const created = createPaintStroke(paintSettings.tool, pts, {
                          color: paintSettings.color,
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
                          layerId: activeDrawingLayer?.id,
                          cloneOffsetX,
                          cloneOffsetY,
                        });
                        onUpdateSelectedClip((c) => ({
                          ...c,
                          paintStrokes: [...(c.paintStrokes ?? []), created],
                        }));
                        onSelectStrokeId?.(created.id);
                      }
                    };
                    const onUp = () => finish(true);
                    const onCancel = () => finish(false);
                    window.addEventListener('pointermove', onMove);
                    window.addEventListener('pointerup', onUp);
                    window.addEventListener('pointercancel', onCancel);
                  }}
                >
                  {cloneSourceVisual && (paintSettings.tool === 'clone' || paintSettings.tool === 'heal') && (
                    <g className="pointer-events-none">
                      <circle
                        cx={cloneSourceVisual.x * 100}
                        cy={cloneSourceVisual.y * 100}
                        r={1.6}
                        fill="none"
                        stroke="#F5F5F5"
                        strokeWidth="0.4"
                      />
                      <line
                        x1={cloneSourceVisual.x * 100 - 2.2}
                        y1={cloneSourceVisual.y * 100}
                        x2={cloneSourceVisual.x * 100 + 2.2}
                        y2={cloneSourceVisual.y * 100}
                        stroke="#F5F5F5"
                        strokeWidth="0.3"
                      />
                      <line
                        x1={cloneSourceVisual.x * 100}
                        y1={cloneSourceVisual.y * 100 - 2.2}
                        x2={cloneSourceVisual.x * 100}
                        y2={cloneSourceVisual.y * 100 + 2.2}
                        stroke="#F5F5F5"
                        strokeWidth="0.3"
                      />
                    </g>
                  )}
                  {draftPreviewPoints.length >= 2 && (
                    <polyline
                      points={draftPreviewPoints.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                      fill="none"
                      stroke={isPigmentBrushTool(paintSettings.tool) ? paintSettings.color : '#F5F5F5'}
                      strokeWidth={Math.max(0.45, (paintSettings.size / 1080) * 100)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeOpacity={Math.max(0.35, paintSettings.opacity * 0.85)}
                      className="pointer-events-none"
                    />
                  )}
                  {/* Live Brush Cursor Preview (reflects Size, Angle, Roundness) */}
                  {brushCursor && !paintSettings.selectStrokeMode && (
                    <g
                      className="pointer-events-none"
                      transform={`translate(${brushCursor.x * 100}, ${brushCursor.y * 100}) rotate(${paintSettings.angle})`}
                    >
                      <ellipse
                        cx={0}
                        cy={0}
                        rx={cursorRadiusPct}
                        ry={Math.max(0.35, cursorRadiusPct * paintSettings.roundness)}
                        fill="none"
                        stroke="rgba(255,255,255,0.85)"
                        strokeWidth="0.28"
                      />
                      <ellipse
                        cx={0}
                        cy={0}
                        rx={cursorRadiusPct}
                        ry={Math.max(0.35, cursorRadiusPct * paintSettings.roundness)}
                        fill="none"
                        stroke="rgba(0,0,0,0.65)"
                        strokeWidth="0.16"
                        strokeDasharray="0.9 0.9"
                      />
                    </g>
                  )}
                </svg>
              );
            }

            /* ── 4. MASKING & ROTOSCOPING OVERLAY (PEN TOOL, ZOOM-INDEPENDENT BEZIER HANDLES, FREEHAND, ROTO BRUSH & AUTO-SEED) ── */
            if (activeEditOverlay === 'mask' || activeEditOverlay === 'roto') {
              const masks = selectedClip.masks ?? [];
              const target =
                masks.find((m) => m.id === selectedMaskId) ??
                (activeEditOverlay === 'roto'
                  ? masks.find(
                      (m) =>
                        m.isRotoscope ||
                        m.shape === 'bezier' ||
                        m.shape === 'b-spline' ||
                        m.shape === 'freehand' ||
                        m.shape === 'auto-matte'
                    )
                  : masks[0]) ??
                null;
              const isLocked = Boolean(target?.locked);
              const effectiveMode: MaskInteractionMode = freehandDrawActive ? 'freehand' : maskInteractionMode;

              // Zoom-independent screen-space handle dimensions mapped into the 0..100 SVG viewBox
              const pxX = 100 / Math.max(120, displayW);
              const pxY = 100 / Math.max(80, displayH);
              const anchorRx = 4.2 * pxX;
              const anchorRy = 4.2 * pxY;
              const handleRx = 3.2 * pxX;
              const handleRy = 3.2 * pxY;

              // 4A-1. Direct Foreground Add / Subtract Rotoscope Selection Brush
              if (effectiveMode === 'roto-brush-add' || effectiveMode === 'roto-brush-sub') {
                const brushMode = effectiveMode === 'roto-brush-add' ? 'add' : 'subtract';
                const brushStrokeColor = brushMode === 'add' ? '#8298B0' : '#C96A6A';
                const brushRadiusNorm = 0.036;
                const brushRx = brushRadiusNorm * 100;
                const brushRy = brushRadiusNorm * 100 * (displayW / Math.max(1, displayH));

                return (
                  <svg
                    data-testid="interactive-roto-brush-overlay"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className={`absolute inset-0 w-full h-full z-35 touch-none ${
                      isLocked ? 'cursor-not-allowed' : 'cursor-crosshair'
                    }`}
                    onPointerMove={(e) => {
                      const box = e.currentTarget.getBoundingClientRect();
                      const nx = Math.max(0, Math.min(1, (e.clientX - box.left) / Math.max(1, box.width)));
                      const ny = Math.max(0, Math.min(1, (e.clientY - box.top) / Math.max(1, box.height)));
                      setBrushCursor({ x: nx, y: ny });
                    }}
                    onPointerLeave={() => setBrushCursor(null)}
                    onPointerDown={(e) => {
                      if (isLocked) return;
                      e.stopPropagation();
                      const box = e.currentTarget.getBoundingClientRect();
                      const nx = Math.max(0.005, Math.min(0.995, (e.clientX - box.left) / Math.max(1, box.width)));
                      const ny = Math.max(0.005, Math.min(0.995, (e.clientY - box.top) / Math.max(1, box.height)));
                      draftStrokeRef.current = [{ x: nx, y: ny, pressure: e.pressure || 1 }];
                      scheduleDraftPreview();
                      e.currentTarget.setPointerCapture(e.pointerId);

                      const onMove = (ev: PointerEvent) => {
                        const mx = Math.max(0.005, Math.min(0.995, (ev.clientX - box.left) / Math.max(1, box.width)));
                        const my = Math.max(0.005, Math.min(0.995, (ev.clientY - box.top) / Math.max(1, box.height)));
                        const prev = draftStrokeRef.current[draftStrokeRef.current.length - 1];
                        if (!prev || Math.hypot(mx - prev.x, my - prev.y) >= 0.004) {
                          draftStrokeRef.current.push({ x: mx, y: my, pressure: ev.pressure || 1 });
                          scheduleDraftPreview();
                        }
                      };
                      const finish = (commit: boolean) => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                        window.removeEventListener('pointercancel', onCancel);
                        const pts = [...draftStrokeRef.current];
                        clearDraftStroke();
                        if (!commit || pts.length === 0) return;

                        const frameSample = captureFrameRef?.current ? captureFrameRef.current() : null;
                        if (target) {
                          onUpdateSelectedClip((c) => ({
                            ...c,
                            masks: (c.masks ?? []).map((m) =>
                              m.id === target.id
                                ? paintRotoBrushMatte(m, pts, brushMode, brushRadiusNorm, frameSample)
                                : m
                            ),
                          }));
                        } else {
                          const base = createMaskLayer('bezier', {
                            name: `Roto Brush ${masks.length + 1}`,
                            isRotoscope: true,
                            points: [],
                            feather: 0.02,
                            edgeSoftness: 0.25,
                            chatterReduction: 0.25,
                          });
                          const painted = paintRotoBrushMatte(base, pts, brushMode, brushRadiusNorm, frameSample);
                          onUpdateSelectedClip((c) => ({
                            ...c,
                            rotoPreviewMode: c.rotoPreviewMode ?? 'overlay-tint',
                            masks: [...(c.masks ?? []), painted],
                          }));
                          onSelectMaskId?.(painted.id);
                        }
                      };
                      const onUp = () => finish(true);
                      const onCancel = () => finish(false);
                      window.addEventListener('pointermove', onMove);
                      window.addEventListener('pointerup', onUp);
                      window.addEventListener('pointercancel', onCancel);
                    }}
                  >
                    {target?.points && target.points.length >= 2 && (
                      <path
                        d={buildMaskSvgPathD(target.points, !target.openPath, target.shape)}
                        fill="none"
                        stroke="#8298B0"
                        strokeOpacity={0.55}
                        strokeWidth={1.2}
                        vectorEffect="non-scaling-stroke"
                        strokeDasharray="4 3"
                        className="pointer-events-none"
                      />
                    )}
                    {draftPreviewPoints.length >= 2 && (
                      <polyline
                        points={draftPreviewPoints.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                        fill="none"
                        stroke={brushStrokeColor}
                        strokeOpacity={0.65}
                        strokeWidth={Math.max(4, brushRadiusNorm * 2 * Math.min(displayW, displayH))}
                        vectorEffect="non-scaling-stroke"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="pointer-events-none"
                      />
                    )}
                    {brushCursor && !isLocked && (
                      <g className="pointer-events-none">
                        <ellipse
                          cx={brushCursor.x * 100}
                          cy={brushCursor.y * 100}
                          rx={brushRx}
                          ry={brushRy}
                          fill={brushMode === 'add' ? 'rgba(130, 152, 176, 0.14)' : 'rgba(201, 106, 106, 0.14)'}
                          stroke={brushStrokeColor}
                          strokeWidth={1.25}
                          vectorEffect="non-scaling-stroke"
                        />
                        <line
                          x1={brushCursor.x * 100 - 4 * pxX}
                          y1={brushCursor.y * 100}
                          x2={brushCursor.x * 100 + 4 * pxX}
                          y2={brushCursor.y * 100}
                          stroke={brushStrokeColor}
                          strokeWidth={1.2}
                          vectorEffect="non-scaling-stroke"
                        />
                        {brushMode === 'add' && (
                          <line
                            x1={brushCursor.x * 100}
                            y1={brushCursor.y * 100 - 4 * pxY}
                            x2={brushCursor.x * 100}
                            y2={brushCursor.y * 100 + 4 * pxY}
                            stroke={brushStrokeColor}
                            strokeWidth={1.2}
                            vectorEffect="non-scaling-stroke"
                          />
                        )}
                      </g>
                    )}
                  </svg>
                );
              }

              // 4A-2. Freehand Smooth Drawing Surface
              if (effectiveMode === 'freehand') {
                return (
                  <svg
                    data-testid="interactive-freehand-mask-overlay"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className={`absolute inset-0 w-full h-full z-35 touch-none ${
                      isLocked ? 'cursor-not-allowed' : 'cursor-crosshair'
                    }`}
                    onPointerDown={(e) => {
                      if (isLocked) return;
                      e.stopPropagation();
                      const box = e.currentTarget.getBoundingClientRect();
                      const nx = Math.max(0.005, Math.min(0.995, (e.clientX - box.left) / Math.max(1, box.width)));
                      const ny = Math.max(0.005, Math.min(0.995, (e.clientY - box.top) / Math.max(1, box.height)));
                      draftStrokeRef.current = [{ x: nx, y: ny, pressure: e.pressure || 1 }];
                      scheduleDraftPreview();
                      e.currentTarget.setPointerCapture(e.pointerId);

                      const onMove = (ev: PointerEvent) => {
                        const mx = Math.max(0.005, Math.min(0.995, (ev.clientX - box.left) / Math.max(1, box.width)));
                        const my = Math.max(0.005, Math.min(0.995, (ev.clientY - box.top) / Math.max(1, box.height)));
                        const prev = draftStrokeRef.current[draftStrokeRef.current.length - 1];
                        if (!prev || Math.hypot(mx - prev.x, my - prev.y) >= 0.003) {
                          draftStrokeRef.current.push({ x: mx, y: my, pressure: ev.pressure || 1 });
                          scheduleDraftPreview();
                        }
                      };
                      const finish = (commit: boolean) => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                        window.removeEventListener('pointercancel', onCancel);
                        const pts = [...draftStrokeRef.current];
                        clearDraftStroke();
                        if (!commit || pts.length < 3) return;

                        const resolution = target?.pathResolution ?? 0.55;
                        const isOpen = activeEditOverlay === 'mask' && Boolean(target?.openPath);
                        const fitted = fitFreehandStrokeToBezier(pts, resolution, !isOpen);
                        const isRoto = activeEditOverlay === 'roto';

                        if (target && (target.shape === 'freehand' || target.shape === 'bezier' || target.shape === 'b-spline' || isRoto)) {
                          onUpdateSelectedClip((c) => ({
                            ...c,
                            masks: (c.masks ?? []).map((m) => {
                              if (m.id !== target.id) return m;
                              const updated = {
                                ...m,
                                shape: isRoto ? ('bezier' as const) : ('freehand' as const),
                                isRotoscope: isRoto ? true : m.isRotoscope,
                                centerX: fitted.centerX,
                                centerY: fitted.centerY,
                                width: fitted.width,
                                height: fitted.height,
                                points: fitted.points,
                              };
                              return isRoto ? upsertMaskKeyframe(updated, localFrame) : updated;
                            }),
                          }));
                        } else {
                          const created = createMaskLayer(isRoto ? 'bezier' : 'freehand', {
                            name: isRoto
                              ? `Roto Contour ${masks.length + 1}`
                              : `Freehand Mask ${masks.length + 1}`,
                            isRotoscope: isRoto,
                            centerX: fitted.centerX,
                            centerY: fitted.centerY,
                            width: fitted.width,
                            height: fitted.height,
                            points: fitted.points,
                            feather: isRoto ? 0.025 : 0.035,
                            edgeSoftness: isRoto ? 0.3 : 0.2,
                            chatterReduction: isRoto ? 0.25 : 0,
                          });
                          const finalLayer = isRoto ? upsertMaskKeyframe(created, localFrame) : created;
                          onUpdateSelectedClip((c) => ({
                            ...c,
                            masks: [...(c.masks ?? []), finalLayer],
                          }));
                          onSelectMaskId?.(finalLayer.id);
                        }
                      };
                      const onUp = () => finish(true);
                      const onCancel = () => finish(false);
                      window.addEventListener('pointermove', onMove);
                      window.addEventListener('pointerup', onUp);
                      window.addEventListener('pointercancel', onCancel);
                    }}
                  >
                    {target?.points && target.points.length >= 2 && (
                      <path
                        d={buildMaskSvgPathD(target.points, !target.openPath, target.shape)}
                        fill="rgba(130, 152, 176, 0.06)"
                        stroke="rgba(130, 152, 176, 0.55)"
                        strokeWidth={1.25}
                        vectorEffect="non-scaling-stroke"
                        strokeDasharray="4 3"
                        className="pointer-events-none"
                      />
                    )}
                    {draftPreviewPoints.length >= 2 && (
                      <polyline
                        points={draftPreviewPoints.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                        fill="rgba(130, 152, 176, 0.14)"
                        stroke="#8298B0"
                        strokeWidth={1.6}
                        vectorEffect="non-scaling-stroke"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="pointer-events-none"
                      />
                    )}
                  </svg>
                );
              }

              // 4B. Auto-Mask Seed Picker Mode
              if (effectiveMode === 'auto-seed') {
                return (
                  <svg
                    data-testid="interactive-automask-seed-overlay"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 w-full h-full z-35 cursor-crosshair"
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const nx = Math.max(0.01, Math.min(0.99, (e.clientX - rect.left) / Math.max(1, rect.width)));
                      const ny = Math.max(0.01, Math.min(0.99, (e.clientY - rect.top) / Math.max(1, rect.height)));
                      onPickAutoMaskSeed?.({ x: nx, y: ny });
                    }}
                  >
                    {autoMaskSeedPoint && (
                      <g className="pointer-events-none">
                        <ellipse
                          cx={autoMaskSeedPoint.x * 100}
                          cy={autoMaskSeedPoint.y * 100}
                          rx={7 * pxX}
                          ry={7 * pxY}
                          fill="rgba(130, 152, 176, 0.16)"
                          stroke="#8298B0"
                          strokeWidth={1.4}
                          vectorEffect="non-scaling-stroke"
                        />
                        <line
                          x1={autoMaskSeedPoint.x * 100 - 10 * pxX}
                          y1={autoMaskSeedPoint.y * 100}
                          x2={autoMaskSeedPoint.x * 100 + 10 * pxX}
                          y2={autoMaskSeedPoint.y * 100}
                          stroke="#EAF0F7"
                          strokeWidth={1.1}
                          vectorEffect="non-scaling-stroke"
                        />
                        <line
                          x1={autoMaskSeedPoint.x * 100}
                          y1={autoMaskSeedPoint.y * 100 - 10 * pxY}
                          x2={autoMaskSeedPoint.x * 100}
                          y2={autoMaskSeedPoint.y * 100 + 10 * pxY}
                          stroke="#EAF0F7"
                          strokeWidth={1.1}
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    )}
                  </svg>
                );
              }

              const evaluated = target ? evaluateMaskLayerAtFrame(target, localFrame) : null;
              const isContour = Boolean(
                target && (target.shape === 'bezier' || target.shape === 'b-spline' || target.shape === 'polygon' || target.shape === 'freehand')
              );
              const showBezierHandlesForShape = Boolean(
                target && (target.shape === 'bezier' || target.shape === 'freehand')
              );
              const pts = evaluated?.points ?? [];
              const overlayHex = maskOverlayColor || '#8298B0';
              const cleanHex = overlayHex.replace('#', '');
              const oR = cleanHex.length >= 6 ? parseInt(cleanHex.slice(0, 2), 16) || 130 : 130;
              const oG = cleanHex.length >= 6 ? parseInt(cleanHex.slice(2, 4), 16) || 152 : 152;
              const oB = cleanHex.length >= 6 ? parseInt(cleanHex.slice(4, 6), 16) || 176 : 176;
              const isBypassedPreview = maskViewerPreviewMode === 'disabled';
              const overlayFillAlpha = isBypassedPreview
                ? 0.02
                : target?.previewFill
                  ? Math.max(0.05, Math.min(0.45, maskOverlayOpacity * 0.55))
                  : 0.04;
              const fillColor = `rgba(${oR}, ${oG}, ${oB}, ${overlayFillAlpha.toFixed(3)})`;
              const strokeColor =
                target?.previewOutline === false
                  ? 'transparent'
                  : isLocked
                    ? '#6E7782'
                    : isBypassedPreview
                      ? 'rgba(165, 173, 184, 0.42)'
                      : overlayHex;
              // Zoom-aware snap threshold (~8 screen pixels)
              const snapThreshold = 8 / Math.max(120, Math.min(displayW, displayH));
              const activeSelectedSet = new Set<number>(
                selectedMaskPointSet.length > 0
                  ? selectedMaskPointSet
                  : selectedMaskPointIdx !== null
                    ? [selectedMaskPointIdx]
                    : []
              );

              // 4C. Interactive Pen Tool, Zoom-Independent Bezier Handle Editor & Geometric Mask Overlay
              return (
                <>
                  {isLocked && target && (
                    <div className="absolute top-2 left-2 z-35 pointer-events-none flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[#12161B]/90 border border-[#29313A] text-[10px] text-[#A5ADB8]">
                      <Lock className="w-3 h-3 text-[#8298B0]" />
                      <span>{target.name} locked</span>
                    </div>
                  )}
                  <svg
                    data-testid="interactive-mask-overlay"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className={`absolute inset-0 w-full h-full z-30 ${
                      isLocked ? 'cursor-default' : effectiveMode === 'pen' ? 'cursor-crosshair' : ''
                    }`}
                    onPointerMove={(e) => {
                      if (isLocked || effectiveMode !== 'pen' || !target || !target.openPath || pts.length < 3) {
                        if (penHoverSnapFirst) setPenHoverSnapFirst(false);
                        return;
                      }
                      const rect = e.currentTarget.getBoundingClientRect();
                      const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
                      const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
                      const snap = snapMaskPoint(nx, ny, pts, snapThreshold);
                      setPenHoverSnapFirst(snap.snappedToStart);
                    }}
                    onPointerDown={(e) => {
                      if (isLocked) return;
                      // Pen Tool: Click to place anchor, drag to pull smooth Bezier handles, click first point to close
                      if (effectiveMode === 'pen') {
                        e.stopPropagation();
                        const svg = e.currentTarget;
                        const rect = svg.getBoundingClientRect();
                        const rawX = Math.max(0.005, Math.min(0.995, (e.clientX - rect.left) / Math.max(1, rect.width)));
                        const rawY = Math.max(0.005, Math.min(0.995, (e.clientY - rect.top) / Math.max(1, rect.height)));
                        const bypassSnap = e.ctrlKey || e.metaKey;
                        const snap = bypassSnap
                          ? { x: rawX, y: rawY, snappedToStart: false, snappedAxis: null }
                          : snapMaskPoint(rawX, rawY, isContour ? pts : [], snapThreshold);

                        // Close open path when clicking near first anchor
                        if (target && isContour && target.openPath && pts.length >= 3 && snap.snappedToStart) {
                          onUpdateSelectedClip((c) => ({
                            ...c,
                            masks: (c.masks ?? []).map((m) => (m.id === target.id ? toggleMaskPathClosed(m) : m)),
                          }));
                          setPenHoverSnapFirst(false);
                          onChangeMaskInteractionMode?.('select');
                          return;
                        }

                        let maskIdToEdit = target && isContour ? target.id : null;
                        let insertedIdx = pts.length;
                        const newAnchor = {
                          x: snap.x,
                          y: snap.y,
                          inX: snap.x,
                          inY: snap.y,
                          outX: snap.x,
                          outY: snap.y,
                          handleMode: 'corner' as const,
                        };

                        if (!maskIdToEdit) {
                          const created = createMaskLayer('bezier', {
                            name: activeEditOverlay === 'roto' ? `Roto Pen ${masks.length + 1}` : `Pen Mask ${masks.length + 1}`,
                            isRotoscope: activeEditOverlay === 'roto',
                            openPath: true,
                            points: [newAnchor],
                            previewOutline: true,
                          });
                          maskIdToEdit = created.id;
                          insertedIdx = 0;
                          onUpdateSelectedClip((c) => ({
                            ...c,
                            masks: [...(c.masks ?? []), created],
                          }));
                          onSelectMaskId?.(created.id);
                        } else {
                          onUpdateSelectedClip((c) => ({
                            ...c,
                            masks: (c.masks ?? []).map((m) => {
                              if (m.id !== maskIdToEdit) return m;
                              const basePts = evaluateMaskLayerAtFrame(m, localFrame).points ?? [];
                              return updateMaskAtFrame(
                                { ...m, shape: m.shape === 'b-spline' || m.shape === 'polygon' ? m.shape : 'bezier' },
                                localFrame,
                                { points: [...basePts, newAnchor] }
                              );
                            }),
                          }));
                        }
                        onSelectMaskPointIdx?.(insertedIdx);
                        setSelectedMaskPointSet([insertedIdx]);

                        // Dragging while placing pulls symmetric Bezier handles (rAF-coalesced)
                        svg.setPointerCapture(e.pointerId);
                        const capturedMaskId = maskIdToEdit;
                        const capturedIdx = insertedIdx;
                        const onMove = (ev: PointerEvent) => {
                          const hx = Math.max(0.002, Math.min(0.998, (ev.clientX - rect.left) / Math.max(1, rect.width)));
                          const hy = Math.max(0.002, Math.min(0.998, (ev.clientY - rect.top) / Math.max(1, rect.height)));
                          if (Math.hypot(hx - snap.x, hy - snap.y) < 0.005) return;
                          const broken = ev.altKey;
                          scheduleMaskDragUpdate(() => {
                            onUpdateSelectedClip((c) => ({
                              ...c,
                              masks: (c.masks ?? []).map((m) => {
                                if (m.id !== capturedMaskId) return m;
                                const curPts = evaluateMaskLayerAtFrame(m, localFrame).points ?? [];
                                const updatedPts = moveMaskBezierHandle(
                                  curPts,
                                  capturedIdx,
                                  'out',
                                  hx,
                                  hy,
                                  broken
                                );
                                if (updatedPts[capturedIdx]) {
                                  updatedPts[capturedIdx] = {
                                    ...updatedPts[capturedIdx],
                                    handleMode: broken ? 'broken' : 'smooth',
                                  };
                                }
                                return updateMaskAtFrame(m, localFrame, { points: updatedPts });
                              }),
                            }));
                          });
                        };
                        const onUp = () => {
                          window.removeEventListener('pointermove', onMove);
                          window.removeEventListener('pointerup', onUp);
                        };
                        window.addEventListener('pointermove', onMove);
                        window.addEventListener('pointerup', onUp);
                        return;
                      }

                      // Alt+Click in select mode inserts a new point at exact closest curve parameter t (De Casteljau split)
                      if (e.altKey && target && isContour && pts.length >= 2) {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        const nx = Math.max(0.005, Math.min(0.995, (e.clientX - rect.left) / Math.max(1, rect.width)));
                        const ny = Math.max(0.005, Math.min(0.995, (e.clientY - rect.top) / Math.max(1, rect.height)));
                        const hit = findClosestPointOnMaskPath(pts, nx, ny, !target.openPath);
                        if (hit) {
                          onUpdateSelectedClip((c) => ({
                            ...c,
                            masks: (c.masks ?? []).map((m) => {
                              if (m.id !== target.id) return m;
                              const curPts = evaluateMaskLayerAtFrame(m, localFrame).points ?? [];
                              return updateMaskAtFrame(m, localFrame, {
                                points: insertPointOnBezierSegment(curPts, hit.segmentIndex, hit.t, !m.openPath),
                              });
                            }),
                          }));
                          onSelectMaskPointIdx?.(hit.segmentIndex + 1);
                          setSelectedMaskPointSet([hit.segmentIndex + 1]);
                        }
                        return;
                      }

                      // Empty-canvas drag in select mode performs marquee multi-point selection
                      if (effectiveMode === 'select' && target && isContour && pts.length >= 1) {
                        const svg = e.currentTarget;
                        const rect = svg.getBoundingClientRect();
                        const startX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                        const startY = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
                        const additive = e.shiftKey;
                        const prevSel = [...activeSelectedSet];
                        let movedEnough = false;
                        svg.setPointerCapture(e.pointerId);

                        const onMove = (ev: PointerEvent) => {
                          const curX = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
                          const curY = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
                          if (!movedEnough && Math.hypot(curX - startX, curY - startY) < 0.008) return;
                          movedEnough = true;
                          setMarqueeBox({ x0: startX, y0: startY, x1: curX, y1: curY });
                          const boxed = selectMaskPointsInBox(pts, startX, startY, curX, curY);
                          const merged = additive ? Array.from(new Set([...prevSel, ...boxed])) : boxed;
                          setSelectedMaskPointSet(merged);
                          onSelectMaskPointIdx?.(merged.length > 0 ? merged[0] : null);
                        };
                        const onUp = () => {
                          window.removeEventListener('pointermove', onMove);
                          window.removeEventListener('pointerup', onUp);
                          setMarqueeBox(null);
                          if (!movedEnough && !additive) {
                            setSelectedMaskPointSet([]);
                            onSelectMaskPointIdx?.(null);
                          }
                        };
                        window.addEventListener('pointermove', onMove);
                        window.addEventListener('pointerup', onUp);
                      }
                    }}
                  >
                    {/* Zoom-aware snap alignment guide lines */}
                    {snapGuides?.x !== undefined && (
                      <line
                        x1={snapGuides.x * 100}
                        y1={0}
                        x2={snapGuides.x * 100}
                        y2={100}
                        stroke="rgba(130, 152, 176, 0.55)"
                        strokeWidth={0.9}
                        strokeDasharray="3 3"
                        vectorEffect="non-scaling-stroke"
                        className="pointer-events-none"
                      />
                    )}
                    {snapGuides?.y !== undefined && (
                      <line
                        x1={0}
                        y1={snapGuides.y * 100}
                        x2={100}
                        y2={snapGuides.y * 100}
                        stroke="rgba(130, 152, 176, 0.55)"
                        strokeWidth={0.9}
                        strokeDasharray="3 3"
                        vectorEffect="non-scaling-stroke"
                        className="pointer-events-none"
                      />
                    )}

                    {/* Marquee multi-point selection box */}
                    {marqueeBox && (
                      <rect
                        x={Math.min(marqueeBox.x0, marqueeBox.x1) * 100}
                        y={Math.min(marqueeBox.y0, marqueeBox.y1) * 100}
                        width={Math.abs(marqueeBox.x1 - marqueeBox.x0) * 100}
                        height={Math.abs(marqueeBox.y1 - marqueeBox.y0) * 100}
                        fill="rgba(130, 152, 176, 0.14)"
                        stroke="#A8C0DA"
                        strokeWidth={1}
                        strokeDasharray="4 2"
                        vectorEffect="non-scaling-stroke"
                        className="pointer-events-none"
                      />
                    )}

                    {target && isContour && pts.length >= 1 && (
                      <>
                        {pts.length >= 2 && (
                          <>
                            {/* Crisp, restrained Cubic Bezier / B-Spline / Polygon curve path — zero glow */}
                            <path
                              d={buildMaskSvgPathD(pts, !target.openPath, target.shape)}
                              fill={target.openPath ? 'none' : fillColor}
                              stroke="rgba(11, 14, 18, 0.72)"
                              strokeWidth={2.4}
                              vectorEffect="non-scaling-stroke"
                              className="pointer-events-none"
                            />
                            <path
                              d={buildMaskSvgPathD(pts, !target.openPath, target.shape)}
                              fill="none"
                              stroke={strokeColor}
                              strokeWidth={1.35}
                              vectorEffect="non-scaling-stroke"
                              strokeDasharray={target.openPath ? '5 3' : undefined}
                              className="pointer-events-none"
                            />
                          </>
                        )}

                        {/* Incoming & Outgoing Zoom-Independent Bezier Control Handles (hidden on B-Spline & Polygon) */}
                        {!isLocked &&
                          showBezierHandlesForShape &&
                          pts.map((pt, idx) => {
                            const showHandles =
                              activeSelectedSet.has(idx) ||
                              Math.hypot((pt.inX ?? pt.x) - pt.x, (pt.inY ?? pt.y) - pt.y) > 0.008 ||
                              Math.hypot((pt.outX ?? pt.x) - pt.x, (pt.outY ?? pt.y) - pt.y) > 0.008;
                            if (!showHandles) return null;
                            const inX = (pt.inX ?? pt.x) * 100;
                            const inY = (pt.inY ?? pt.y) * 100;
                            const outX = (pt.outX ?? pt.x) * 100;
                            const outY = (pt.outY ?? pt.y) * 100;
                            const px = pt.x * 100;
                            const py = pt.y * 100;

                            const startHandleDrag = (which: 'in' | 'out', e: React.PointerEvent<SVGEllipseElement>) => {
                              e.stopPropagation();
                              onSelectMaskPointIdx?.(idx);
                              if (!activeSelectedSet.has(idx)) setSelectedMaskPointSet([idx]);
                              const svg = e.currentTarget.ownerSVGElement;
                              if (!svg) return;
                              const box = svg.getBoundingClientRect();
                              e.currentTarget.setPointerCapture(e.pointerId);
                              const onMove = (ev: PointerEvent) => {
                                const hx = Math.max(0.002, Math.min(0.998, (ev.clientX - box.left) / Math.max(1, box.width)));
                                const hy = Math.max(0.002, Math.min(0.998, (ev.clientY - box.top) / Math.max(1, box.height)));
                                const broken = ev.altKey;
                                scheduleMaskDragUpdate(() => {
                                  onUpdateSelectedClip((c) => ({
                                    ...c,
                                    masks: (c.masks ?? []).map((m) => {
                                      if (m.id !== target.id) return m;
                                      const curPts = evaluateMaskLayerAtFrame(m, localFrame).points ?? [];
                                      return updateMaskAtFrame(m, localFrame, {
                                        points: moveMaskBezierHandle(curPts, idx, which, hx, hy, broken),
                                      });
                                    }),
                                  }));
                                });
                              };
                              const onUp = () => {
                                window.removeEventListener('pointermove', onMove);
                                window.removeEventListener('pointerup', onUp);
                              };
                              window.addEventListener('pointermove', onMove);
                              window.addEventListener('pointerup', onUp);
                            };

                            return (
                              <g key={`h-${idx}`}>
                                <line
                                  x1={px}
                                  y1={py}
                                  x2={inX}
                                  y2={inY}
                                  stroke="rgba(165, 173, 184, 0.72)"
                                  strokeWidth={1}
                                  vectorEffect="non-scaling-stroke"
                                  className="pointer-events-none"
                                />
                                <line
                                  x1={px}
                                  y1={py}
                                  x2={outX}
                                  y2={outY}
                                  stroke="rgba(165, 173, 184, 0.72)"
                                  strokeWidth={1}
                                  vectorEffect="non-scaling-stroke"
                                  className="pointer-events-none"
                                />
                                <ellipse
                                  cx={inX}
                                  cy={inY}
                                  rx={handleRx}
                                  ry={handleRy}
                                  fill="#12161B"
                                  stroke="#A5ADB8"
                                  strokeWidth={1.15}
                                  vectorEffect="non-scaling-stroke"
                                  className="cursor-pointer"
                                  onPointerDown={(e) => startHandleDrag('in', e)}
                                />
                                <ellipse
                                  cx={outX}
                                  cy={outY}
                                  rx={handleRx}
                                  ry={handleRy}
                                  fill="#12161B"
                                  stroke="#A5ADB8"
                                  strokeWidth={1.15}
                                  vectorEffect="non-scaling-stroke"
                                  className="cursor-pointer"
                                  onPointerDown={(e) => startHandleDrag('out', e)}
                                />
                              </g>
                            );
                          })}

                        {/* Zoom-Independent Anchor Points with distinct handle-mode shapes */}
                        {!isLocked &&
                          pts.map((pt, idx) => {
                            const isSel = activeSelectedSet.has(idx);
                            const isFirstCloseTarget = idx === 0 && effectiveMode === 'pen' && penHoverSnapFirst;
                            const scaleMul = isFirstCloseTarget ? 1.45 : isSel ? 1.2 : 1;
                            const rxPt = anchorRx * scaleMul;
                            const ryPt = anchorRy * scaleMul;
                            const cxPt = pt.x * 100;
                            const cyPt = pt.y * 100;
                            const mode = pt.handleMode ?? 'smooth';
                            const nextCycleMode =
                              mode === 'corner'
                                ? 'smooth'
                                : mode === 'smooth'
                                  ? 'continuous'
                                  : mode === 'continuous'
                                    ? 'broken'
                                    : 'corner';

                            const onDoubleClickAnchor = (e: React.MouseEvent) => {
                              e.stopPropagation();
                              onUpdateSelectedClip((c) => ({
                                ...c,
                                masks: (c.masks ?? []).map((m) => {
                                  if (m.id !== target.id) return m;
                                  const curPts = evaluateMaskLayerAtFrame(m, localFrame).points ?? [];
                                  return updateMaskAtFrame(m, localFrame, {
                                    points: convertMaskPointType(curPts, idx, nextCycleMode, !m.openPath),
                                  });
                                }),
                              }));
                            };

                            const onPointerDownAnchor = (e: React.PointerEvent<SVGElement>) => {
                              e.stopPropagation();

                              // Shift+Click toggles multi-point selection
                              let dragIndices: number[];
                              if (e.shiftKey) {
                                const next = new Set(activeSelectedSet);
                                if (next.has(idx)) {
                                  next.delete(idx);
                                } else {
                                  next.add(idx);
                                }
                                dragIndices = Array.from(next);
                                setSelectedMaskPointSet(dragIndices);
                                onSelectMaskPointIdx?.(dragIndices.length > 0 ? dragIndices[dragIndices.length - 1] : null);
                                if (!next.has(idx)) return;
                              } else {
                                dragIndices = activeSelectedSet.has(idx) && activeSelectedSet.size > 1
                                  ? Array.from(activeSelectedSet)
                                  : [idx];
                                setSelectedMaskPointSet(dragIndices);
                                onSelectMaskPointIdx?.(idx);
                              }

                              if (effectiveMode === 'pen' && idx === 0 && target.openPath && pts.length >= 3) {
                                onUpdateSelectedClip((c) => ({
                                  ...c,
                                  masks: (c.masks ?? []).map((m) =>
                                    m.id === target.id ? toggleMaskPathClosed(m) : m
                                  ),
                                }));
                                setPenHoverSnapFirst(false);
                                onChangeMaskInteractionMode?.('select');
                                return;
                              }

                              if (effectiveMode === 'convert') {
                                onUpdateSelectedClip((c) => ({
                                  ...c,
                                  masks: (c.masks ?? []).map((m) => {
                                    if (m.id !== target.id) return m;
                                    const curPts = evaluateMaskLayerAtFrame(m, localFrame).points ?? [];
                                    return updateMaskAtFrame(m, localFrame, {
                                      points: convertMaskPointType(curPts, idx, nextCycleMode, !m.openPath),
                                    });
                                  }),
                                }));
                                return;
                              }

                              const svg = e.currentTarget.ownerSVGElement;
                              if (!svg) return;
                              const box = svg.getBoundingClientRect();
                              e.currentTarget.setPointerCapture(e.pointerId);
                              // Snapshot points at drag start for rock-solid zero-drift single & multi-point drag
                              const startPtsSnapshot = pts.map((p) => ({ ...p }));
                              const anchorStartX = pt.x;
                              const anchorStartY = pt.y;
                              const startClientNormX = (e.clientX - box.left) / Math.max(1, box.width);
                              const startClientNormY = (e.clientY - box.top) / Math.max(1, box.height);
                              const otherPts = startPtsSnapshot.filter((_, i) => !dragIndices.includes(i));

                              const onMove = (ev: PointerEvent) => {
                                const curNormX = (ev.clientX - box.left) / Math.max(1, box.width);
                                const curNormY = (ev.clientY - box.top) / Math.max(1, box.height);
                                const rawX = Math.max(0.005, Math.min(0.995, anchorStartX + (curNormX - startClientNormX)));
                                const rawY = Math.max(0.005, Math.min(0.995, anchorStartY + (curNormY - startClientNormY)));
                                const bypassSnap = ev.ctrlKey || ev.metaKey;
                                const snapped = bypassSnap
                                  ? { x: rawX, y: rawY, guideX: null as number | null, guideY: null as number | null }
                                  : snapMaskPoint(rawX, rawY, otherPts, snapThreshold);
                                if (snapped.guideX !== null || snapped.guideY !== null) {
                                  setSnapGuides({
                                    x: snapped.guideX ?? undefined,
                                    y: snapped.guideY ?? undefined,
                                  });
                                } else {
                                  setSnapGuides(null);
                                }
                                const dx = snapped.x - anchorStartX;
                                const dy = snapped.y - anchorStartY;
                                scheduleMaskDragUpdate(() => {
                                  const moved = moveSelectedMaskPoints(startPtsSnapshot, dragIndices, dx, dy);
                                  onUpdateSelectedClip((c) => ({
                                    ...c,
                                    masks: (c.masks ?? []).map((m) =>
                                      m.id === target.id ? updateMaskAtFrame(m, localFrame, { points: moved }) : m
                                    ),
                                  }));
                                });
                              };
                              const onUp = () => {
                                window.removeEventListener('pointermove', onMove);
                                window.removeEventListener('pointerup', onUp);
                                setSnapGuides(null);
                              };
                              window.addEventListener('pointermove', onMove);
                              window.addEventListener('pointerup', onUp);
                            };

                            const commonProps = {
                              fill: isSel ? '#EAF0F7' : '#8298B0',
                              stroke: '#0B0E12',
                              strokeWidth: isSel ? 1.5 : 1.25,
                              vectorEffect: 'non-scaling-stroke' as const,
                              className:
                                effectiveMode === 'convert' ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing',
                              onDoubleClick: onDoubleClickAnchor,
                              onPointerDown: onPointerDownAnchor,
                            };

                            if (mode === 'corner') {
                              return (
                                <rect
                                  key={idx}
                                  x={cxPt - rxPt}
                                  y={cyPt - ryPt}
                                  width={rxPt * 2}
                                  height={ryPt * 2}
                                  {...commonProps}
                                />
                              );
                            }
                            if (mode === 'broken') {
                              const diamondPts = `${cxPt},${cyPt - ryPt * 1.25} ${cxPt + rxPt * 1.25},${cyPt} ${cxPt},${cyPt + ryPt * 1.25} ${cxPt - rxPt * 1.25},${cyPt}`;
                              return <polygon key={idx} points={diamondPts} {...commonProps} />;
                            }
                            return (
                              <g key={idx}>
                                <ellipse cx={cxPt} cy={cyPt} rx={rxPt} ry={ryPt} {...commonProps} />
                                {mode === 'continuous' && (
                                  <ellipse
                                    cx={cxPt}
                                    cy={cyPt}
                                    rx={rxPt * 1.5}
                                    ry={ryPt * 1.5}
                                    fill="none"
                                    stroke={isSel ? '#EAF0F7' : '#8298B0'}
                                    strokeWidth={0.9}
                                    vectorEffect="non-scaling-stroke"
                                    className="pointer-events-none"
                                  />
                                )}
                              </g>
                            );
                          })}
                      </>
                    )}

                    {/* Geometric Masks (Rectangle / Ellipse / Gradient) with Move, Corner Resize & Rotation Handles */}
                    {target && !isContour && target.shape !== 'auto-matte' && evaluated && (() => {
                      const cx = evaluated.centerX * 100;
                      const cy = evaluated.centerY * 100;
                      const rx = (evaluated.width * 100) / 2;
                      const ry = (evaluated.height * 100) / 2;
                      const rotDeg = evaluated.rotation ?? 0;
                      const rotRad = (rotDeg * Math.PI) / 180;
                      const cosR = Math.cos(rotRad);
                      const sinR = Math.sin(rotRad);
                      const toRotated = (lx: number, ly: number) => ({
                        x: cx + lx * cosR - ly * sinR,
                        y: cy + lx * sinR + ly * cosR,
                      });
                      const corners = [
                        { id: 'tl', sx: -1, sy: -1, pos: toRotated(-rx, -ry) },
                        { id: 'tr', sx: 1, sy: -1, pos: toRotated(rx, -ry) },
                        { id: 'br', sx: 1, sy: 1, pos: toRotated(rx, ry) },
                        { id: 'bl', sx: -1, sy: 1, pos: toRotated(-rx, ry) },
                      ];
                      const rotHandleStem = toRotated(0, -ry);
                      const rotHandlePos = toRotated(0, -ry - Math.max(4.5, ry * 0.16));

                      return (
                        <>
                          <g transform={`rotate(${rotDeg} ${cx} ${cy})`}>
                            {target.shape === 'ellipse' ? (
                              <ellipse
                                cx={cx}
                                cy={cy}
                                rx={rx}
                                ry={ry}
                                fill={fillColor}
                                stroke={strokeColor}
                                strokeWidth={1.35}
                                vectorEffect="non-scaling-stroke"
                                strokeDasharray="5 3"
                                className="pointer-events-none"
                              />
                            ) : (
                              <rect
                                x={cx - rx}
                                y={cy - ry}
                                width={rx * 2}
                                height={ry * 2}
                                fill={fillColor}
                                stroke={strokeColor}
                                strokeWidth={1.35}
                                vectorEffect="non-scaling-stroke"
                                strokeDasharray="5 3"
                                className="pointer-events-none"
                              />
                            )}
                          </g>
                          {!isLocked && (
                            <>
                              {/* Rotation stem & handle */}
                              <line
                                x1={rotHandleStem.x}
                                y1={rotHandleStem.y}
                                x2={rotHandlePos.x}
                                y2={rotHandlePos.y}
                                stroke="rgba(165, 173, 184, 0.72)"
                                strokeWidth={1}
                                vectorEffect="non-scaling-stroke"
                                className="pointer-events-none"
                              />
                              <ellipse
                                cx={rotHandlePos.x}
                                cy={rotHandlePos.y}
                                rx={handleRx * 1.15}
                                ry={handleRy * 1.15}
                                fill="#12161B"
                                stroke="#EAF0F7"
                                strokeWidth={1.25}
                                vectorEffect="non-scaling-stroke"
                                className="cursor-grab active:cursor-grabbing"
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  const svg = e.currentTarget.ownerSVGElement;
                                  if (!svg) return;
                                  const box = svg.getBoundingClientRect();
                                  e.currentTarget.setPointerCapture(e.pointerId);
                                  const centerClientX = box.left + evaluated.centerX * box.width;
                                  const centerClientY = box.top + evaluated.centerY * box.height;
                                  const onMove = (ev: PointerEvent) => {
                                    const ang =
                                      (Math.atan2(ev.clientY - centerClientY, ev.clientX - centerClientX) * 180) /
                                        Math.PI +
                                      90;
                                    const snappedAng = ev.shiftKey ? Math.round(ang / 15) * 15 : ang;
                                    scheduleMaskDragUpdate(() => {
                                      onUpdateSelectedClip((c) => ({
                                        ...c,
                                        masks: (c.masks ?? []).map((m) =>
                                          m.id === target.id
                                            ? updateMaskAtFrame(m, localFrame, { rotation: snappedAng })
                                            : m
                                        ),
                                      }));
                                    });
                                  };
                                  const onUp = () => {
                                    window.removeEventListener('pointermove', onMove);
                                    window.removeEventListener('pointerup', onUp);
                                  };
                                  window.addEventListener('pointermove', onMove);
                                  window.addEventListener('pointerup', onUp);
                                }}
                              />

                              {/* 4 Corner Resize Handles (Shift preserves aspect ratio) */}
                              {corners.map((corner) => (
                                <rect
                                  key={corner.id}
                                  x={corner.pos.x - handleRx * 1.1}
                                  y={corner.pos.y - handleRy * 1.1}
                                  width={handleRx * 2.2}
                                  height={handleRy * 2.2}
                                  fill="#12161B"
                                  stroke="#EAF0F7"
                                  strokeWidth={1.2}
                                  vectorEffect="non-scaling-stroke"
                                  className="cursor-nwse-resize"
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    const svg = e.currentTarget.ownerSVGElement;
                                    if (!svg) return;
                                    const box = svg.getBoundingClientRect();
                                    e.currentTarget.setPointerCapture(e.pointerId);
                                    const origW = Math.max(0.02, evaluated.width);
                                    const origH = Math.max(0.02, evaluated.height);
                                    const origAspect = origW / origH;
                                    const onMove = (ev: PointerEvent) => {
                                      const nx = (ev.clientX - box.left) / Math.max(1, box.width);
                                      const ny = (ev.clientY - box.top) / Math.max(1, box.height);
                                      const dx = nx - evaluated.centerX;
                                      const dy = ny - evaluated.centerY;
                                      const localDx = dx * cosR + dy * sinR;
                                      const localDy = -dx * sinR + dy * cosR;
                                      let nextW = Math.max(0.02, Math.min(1.5, Math.abs(localDx) * 2));
                                      let nextH = Math.max(0.02, Math.min(1.5, Math.abs(localDy) * 2));
                                      if (ev.shiftKey) {
                                        if (nextW / origAspect > nextH) {
                                          nextH = nextW / origAspect;
                                        } else {
                                          nextW = nextH * origAspect;
                                        }
                                      }
                                      scheduleMaskDragUpdate(() => {
                                        onUpdateSelectedClip((c) => ({
                                          ...c,
                                          masks: (c.masks ?? []).map((m) =>
                                            m.id === target.id
                                              ? updateMaskAtFrame(m, localFrame, { width: nextW, height: nextH })
                                              : m
                                          ),
                                        }));
                                      });
                                    };
                                    const onUp = () => {
                                      window.removeEventListener('pointermove', onMove);
                                      window.removeEventListener('pointerup', onUp);
                                    };
                                    window.addEventListener('pointermove', onMove);
                                    window.addEventListener('pointerup', onUp);
                                  }}
                                />
                              ))}

                              {/* Center Move Handle */}
                              <ellipse
                                cx={cx}
                                cy={cy}
                                rx={anchorRx * 1.15}
                                ry={anchorRy * 1.15}
                                fill="#EAF0F7"
                                stroke="#0B0E12"
                                strokeWidth={1.4}
                                vectorEffect="non-scaling-stroke"
                                className="cursor-move"
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  const svg = e.currentTarget.ownerSVGElement;
                                  if (!svg) return;
                                  const box = svg.getBoundingClientRect();
                                  e.currentTarget.setPointerCapture(e.pointerId);
                                  const onMove = (ev: PointerEvent) => {
                                    const nx = Math.max(0, Math.min(1, (ev.clientX - box.left) / Math.max(1, box.width)));
                                    const ny = Math.max(0, Math.min(1, (ev.clientY - box.top) / Math.max(1, box.height)));
                                    scheduleMaskDragUpdate(() => {
                                      onUpdateSelectedClip((c) => ({
                                        ...c,
                                        masks: (c.masks ?? []).map((m) =>
                                          m.id === target.id
                                            ? updateMaskAtFrame(m, localFrame, { centerX: nx, centerY: ny })
                                            : m
                                        ),
                                      }));
                                    });
                                  };
                                  const onUp = () => {
                                    window.removeEventListener('pointermove', onMove);
                                    window.removeEventListener('pointerup', onUp);
                                  };
                                  window.addEventListener('pointermove', onMove);
                                  window.addEventListener('pointerup', onUp);
                                }}
                              />
                            </>
                          )}
                        </>
                      );
                    })()}
                  </svg>
                </>
              );
            }

            /* ── 5. VECTOR SHAPES OVERLAY (Clean Handles, Interior Drag, Corner/Edge Resize, Rotation, Vector Points, Opt-In Anchor) ── */
            if (activeEditOverlay === 'shapes') {
              const shapes = selectedClip.shapes ?? [];
              const target = shapes.find((s) => s.id === selectedShapeId) ?? shapes[0] ?? null;
              if (!target) return null;
              const pxX = 100 / Math.max(120, displayW);
              const pxY = 100 / Math.max(120, displayH);
              const handleRx = 4.2 * pxX;
              const handleRy = 4.2 * pxY;
              const cx = target.x * 100;
              const cy = target.y * 100;
              const hw = (target.width * Math.abs(target.scaleX ?? 1) * 100) / 2;
              const hh = (target.height * Math.abs(target.scaleY ?? 1) * 100) / 2;
              const rotDeg = target.rotation ?? 0;
              const rotRad = (rotDeg * Math.PI) / 180;
              const cosR = Math.cos(rotRad);
              const sinR = Math.sin(rotRad);
              const toWorld = (lx: number, ly: number) => ({
                x: cx + lx * cosR - ly * sinR,
                y: cy + lx * sinR + ly * cosR,
              });

              const resizeHandles: {
                id: string;
                sx: number;
                sy: number;
                pos: { x: number; y: number };
                cursor: string;
              }[] = [
                { id: 'nw', sx: -1, sy: -1, pos: toWorld(-hw, -hh), cursor: 'nwse-resize' },
                { id: 'n', sx: 0, sy: -1, pos: toWorld(0, -hh), cursor: 'ns-resize' },
                { id: 'ne', sx: 1, sy: -1, pos: toWorld(hw, -hh), cursor: 'nesw-resize' },
                { id: 'e', sx: 1, sy: 0, pos: toWorld(hw, 0), cursor: 'ew-resize' },
                { id: 'se', sx: 1, sy: 1, pos: toWorld(hw, hh), cursor: 'nwse-resize' },
                { id: 's', sx: 0, sy: 1, pos: toWorld(0, hh), cursor: 'ns-resize' },
                { id: 'sw', sx: -1, sy: 1, pos: toWorld(-hw, hh), cursor: 'nesw-resize' },
                { id: 'w', sx: -1, sy: 0, pos: toWorld(-hw, 0), cursor: 'ew-resize' },
              ];
              const rotStemStart = toWorld(0, -hh);
              const rotHandlePos = toWorld(0, -hh - Math.max(18 * pxY, 3.6));
              const isVectorPathShape =
                (target.type === 'bezier' || target.type === 'freehand') &&
                Boolean(target.points && target.points.length >= 2);
              const shapeLocked = Boolean(selectedClip.layerLocked);

              return (
                <svg
                  data-testid="interactive-shape-overlay"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full z-30"
                >
                  {/* Clean Rotated Selection Frame — Drag interior directly to move (no disturbing centre dot!) */}
                  <g transform={`rotate(${rotDeg} ${cx} ${cy})`}>
                    <rect
                      data-testid="shape-move-region"
                      x={cx - hw}
                      y={cy - hh}
                      width={Math.max(1, hw * 2)}
                      height={Math.max(1, hh * 2)}
                      fill="rgba(255, 255, 255, 0.001)"
                      stroke="rgba(241, 243, 245, 0.72)"
                      strokeWidth={1.15}
                      vectorEffect="non-scaling-stroke"
                      strokeDasharray="4 3"
                      className={shapeLocked ? 'pointer-events-none' : 'cursor-move'}
                      onPointerDown={(e) => {
                        if (shapeLocked) return;
                        e.stopPropagation();
                        const svg = e.currentTarget.ownerSVGElement;
                        if (!svg) return;
                        const box = svg.getBoundingClientRect();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        const startClientX = e.clientX;
                        const startClientY = e.clientY;
                        const startX = target.x;
                        const startY = target.y;
                        const startPts = target.points ? target.points.map((p) => ({ ...p })) : undefined;
                        const onMove = (ev: PointerEvent) => {
                          const dx = (ev.clientX - startClientX) / Math.max(1, box.width);
                          const dy = (ev.clientY - startClientY) / Math.max(1, box.height);
                          const nx = Math.max(0, Math.min(1, startX + dx));
                          const ny = Math.max(0, Math.min(1, startY + dy));
                          scheduleMaskDragUpdate(() => {
                            onUpdateSelectedClip((c) => ({
                              ...c,
                              shapes: (c.shapes ?? []).map((s) =>
                                s.id === target.id
                                  ? {
                                      ...s,
                                      x: nx,
                                      y: ny,
                                      points: startPts
                                        ? startPts.map((pt) => ({
                                            ...pt,
                                            x: Math.max(0, Math.min(1, pt.x + dx)),
                                            y: Math.max(0, Math.min(1, pt.y + dy)),
                                            inX: pt.inX !== undefined ? Math.max(0, Math.min(1, pt.inX + dx)) : undefined,
                                            inY: pt.inY !== undefined ? Math.max(0, Math.min(1, pt.inY + dy)) : undefined,
                                            outX: pt.outX !== undefined ? Math.max(0, Math.min(1, pt.outX + dx)) : undefined,
                                            outY: pt.outY !== undefined ? Math.max(0, Math.min(1, pt.outY + dy)) : undefined,
                                          }))
                                        : s.points,
                                    }
                                  : s
                              ),
                            }));
                          });
                        };
                        const onUp = () => {
                          window.removeEventListener('pointermove', onMove);
                          window.removeEventListener('pointerup', onUp);
                        };
                        window.addEventListener('pointermove', onMove);
                        window.addEventListener('pointerup', onUp);
                      }}
                    />
                  </g>

                  {/* Explicit Opt-In Anchor Point Control (Hidden by Default — never blocks shape centre) */}
                  {showShapeAnchor && (
                    <g data-testid="shape-anchor-control" className="pointer-events-none">
                      <line
                        x1={cx - 6 * pxX}
                        y1={cy}
                        x2={cx + 6 * pxX}
                        y2={cy}
                        stroke="rgba(241, 243, 245, 0.85)"
                        strokeWidth={1.1}
                        vectorEffect="non-scaling-stroke"
                      />
                      <line
                        x1={cx}
                        y1={cy - 6 * pxY}
                        x2={cx}
                        y2={cy + 6 * pxY}
                        stroke="rgba(241, 243, 245, 0.85)"
                        strokeWidth={1.1}
                        vectorEffect="non-scaling-stroke"
                      />
                      <ellipse
                        cx={cx}
                        cy={cy}
                        rx={3.5 * pxX}
                        ry={3.5 * pxY}
                        fill="none"
                        stroke="rgba(241, 243, 245, 0.85)"
                        strokeWidth={1.1}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  )}

                  {!shapeLocked && (
                    <>
                      {/* Top Rotation Handle */}
                      <line
                        x1={rotStemStart.x}
                        y1={rotStemStart.y}
                        x2={rotHandlePos.x}
                        y2={rotHandlePos.y}
                        stroke="rgba(226, 232, 240, 0.65)"
                        strokeWidth={1}
                        vectorEffect="non-scaling-stroke"
                        className="pointer-events-none"
                      />
                      <ellipse
                        data-testid="shape-rotate-handle"
                        cx={rotHandlePos.x}
                        cy={rotHandlePos.y}
                        rx={handleRx * 1.1}
                        ry={handleRy * 1.1}
                        fill="#141619"
                        stroke="#F1F2F4"
                        strokeWidth={1.25}
                        vectorEffect="non-scaling-stroke"
                        className="cursor-grab active:cursor-grabbing"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const svg = e.currentTarget.ownerSVGElement;
                          if (!svg) return;
                          const box = svg.getBoundingClientRect();
                          e.currentTarget.setPointerCapture(e.pointerId);
                          const centerClientX = box.left + target.x * box.width;
                          const centerClientY = box.top + target.y * box.height;
                          const onMove = (ev: PointerEvent) => {
                            const ang =
                              (Math.atan2(ev.clientY - centerClientY, ev.clientX - centerClientX) * 180) / Math.PI + 90;
                            const nextRot = ev.shiftKey ? Math.round(ang / 15) * 15 : ang;
                            scheduleMaskDragUpdate(() => {
                              onUpdateSelectedClip((c) => ({
                                ...c,
                                shapes: (c.shapes ?? []).map((s) =>
                                  s.id === target.id ? { ...s, rotation: nextRot } : s
                                ),
                              }));
                            });
                          };
                          const onUp = () => {
                            window.removeEventListener('pointermove', onMove);
                            window.removeEventListener('pointerup', onUp);
                          };
                          window.addEventListener('pointermove', onMove);
                          window.addEventListener('pointerup', onUp);
                        }}
                      />

                      {/* 4 Corner + 4 Edge Resize Handles (Small, Clean, Zoom-Independent) */}
                      {resizeHandles.map((h) => (
                        <rect
                          key={h.id}
                          data-testid={`shape-resize-${h.id}`}
                          x={h.pos.x - handleRx}
                          y={h.pos.y - handleRy}
                          width={handleRx * 2}
                          height={handleRy * 2}
                          fill="#141619"
                          stroke="#F1F2F4"
                          strokeWidth={1.25}
                          vectorEffect="non-scaling-stroke"
                          style={{ cursor: h.cursor }}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            const svg = e.currentTarget.ownerSVGElement;
                            if (!svg) return;
                            const box = svg.getBoundingClientRect();
                            e.currentTarget.setPointerCapture(e.pointerId);
                            const startClientX = e.clientX;
                            const startClientY = e.clientY;
                            const startW = target.width;
                            const startH = target.height;
                            const aspect = startW / Math.max(0.01, startH);
                            const onMove = (ev: PointerEvent) => {
                              const dx = (ev.clientX - startClientX) / Math.max(1, box.width);
                              const dy = (ev.clientY - startClientY) / Math.max(1, box.height);
                              // Project drag into shape's local rotated axes
                              const localDx = dx * cosR + dy * sinR;
                              const localDy = -dx * sinR + dy * cosR;
                              let nextW = h.sx !== 0 ? Math.max(0.02, Math.min(1, startW + localDx * h.sx * 2)) : startW;
                              let nextH = h.sy !== 0 ? Math.max(0.02, Math.min(1, startH + localDy * h.sy * 2)) : startH;
                              if ((ev.shiftKey || target.type === 'circle') && h.sx !== 0 && h.sy !== 0) {
                                nextH = Math.max(0.02, Math.min(1, nextW / Math.max(0.1, aspect)));
                              }
                              scheduleMaskDragUpdate(() => {
                                onUpdateSelectedClip((c) => ({
                                  ...c,
                                  shapes: (c.shapes ?? []).map((s) =>
                                    s.id === target.id ? { ...s, width: nextW, height: nextH } : s
                                  ),
                                }));
                              });
                            };
                            const onUp = () => {
                              window.removeEventListener('pointermove', onMove);
                              window.removeEventListener('pointerup', onUp);
                            };
                            window.addEventListener('pointermove', onMove);
                            window.addEventListener('pointerup', onUp);
                          }}
                        />
                      ))}

                      {/* Editable Vector Points for Bezier & Freehand Vector Shapes */}
                      {isVectorPathShape &&
                        target.points!.map((pt, idx) => (
                          <ellipse
                            key={idx}
                            data-testid={`shape-vertex-${idx}`}
                            cx={pt.x * 100}
                            cy={pt.y * 100}
                            rx={handleRx * 1.1}
                            ry={handleRy * 1.1}
                            fill="#F1F2F4"
                            stroke="#141619"
                            strokeWidth={1.25}
                            vectorEffect="non-scaling-stroke"
                            className="cursor-move"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              const svg = e.currentTarget.ownerSVGElement;
                              if (!svg) return;
                              const box = svg.getBoundingClientRect();
                              e.currentTarget.setPointerCapture(e.pointerId);
                              const orig = pt;
                              const onMove = (ev: PointerEvent) => {
                                const nx = Math.max(0, Math.min(1, (ev.clientX - box.left) / Math.max(1, box.width)));
                                const ny = Math.max(0, Math.min(1, (ev.clientY - box.top) / Math.max(1, box.height)));
                                const ddx = nx - orig.x;
                                const ddy = ny - orig.y;
                                scheduleMaskDragUpdate(() => {
                                  onUpdateSelectedClip((c) => ({
                                    ...c,
                                    shapes: (c.shapes ?? []).map((s) =>
                                      s.id === target.id && s.points
                                        ? {
                                            ...s,
                                            points: s.points.map((p, pi) =>
                                              pi === idx
                                                ? {
                                                    ...p,
                                                    x: nx,
                                                    y: ny,
                                                    inX: orig.inX !== undefined ? Math.max(0, Math.min(1, orig.inX + ddx)) : undefined,
                                                    inY: orig.inY !== undefined ? Math.max(0, Math.min(1, orig.inY + ddy)) : undefined,
                                                    outX: orig.outX !== undefined ? Math.max(0, Math.min(1, orig.outX + ddx)) : undefined,
                                                    outY: orig.outY !== undefined ? Math.max(0, Math.min(1, orig.outY + ddy)) : undefined,
                                                  }
                                                : p
                                            ),
                                          }
                                        : s
                                    ),
                                  }));
                                });
                              };
                              const onUp = () => {
                                window.removeEventListener('pointermove', onMove);
                                window.removeEventListener('pointerup', onUp);
                              };
                              window.addEventListener('pointermove', onMove);
                              window.addEventListener('pointerup', onUp);
                            }}
                          />
                        ))}
                    </>
                  )}
                </svg>
              );
            }
            return null;
          })()}
        </div>
      </div>

      {/* Bottom Transport Controls (floating curved navigation, zero hard border line) */}
      <div className="h-11 px-3 bg-[#141619] flex items-center justify-between gap-2 shrink-0">
        {/* Live Frame-Accurate Timecode */}
        <div className={`flex items-center gap-1.5 ${compactHeader || dualMonitor ? 'min-w-0' : 'min-w-[136px]'}`}>
          <span
            ref={timecodeRef}
            data-testid="timecode-display"
            className="font-mono tabular-nums text-[12.5px] font-medium text-[#F1F2F4] tracking-wider whitespace-nowrap"
          >
            {dropFrameTc
              ? framesToSmpteTimecode(playbackStore.getFrame(), cfg.fps, true)
              : framesToTimecode(playbackStore.getFrame(), cfg.fps)}
          </span>
          {!compactHeader && !dualMonitor && (
            <>
              <span className="text-[11px] font-mono tabular-nums text-[#A5ABB3] whitespace-nowrap">
                / {dropFrameTc
                  ? framesToSmpteTimecode(project.durationFrames, cfg.fps, true)
                  : framesToTimecode(project.durationFrames, cfg.fps)}
              </span>
              {isDropFrameRate(cfg.fps) && (
                <button
                  type="button"
                  onClick={() => setDropFrameTc((v) => !v)}
                  title="Toggle Drop-Frame (;) vs Non-Drop-Frame (:) SMPTE Timecode"
                  aria-pressed={dropFrameTc}
                  className="text-[9.5px] font-mono px-1 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[#A8AFB8] hover:text-white cursor-pointer"
                >
                  {dropFrameTc ? 'DF' : 'NDF'}
                </button>
              )}
              <span
                className="text-[10px] font-mono tabular-nums text-[#707782] whitespace-nowrap hidden xl:inline"
                title={project.useProxies ? 'Proxy preview enabled (exports always use original media)' : 'Previewing original media'}
              >
                {getCinemaFpsLabel(cfg.fps)} fps · {project.useProxies ? 'Proxy' : 'Orig'}
              </span>
            </>
          )}
        </div>

        {/* Center Playback Controls in Floating Transparent Curved Navigation Container */}
        <div className="curved-nav-glass rounded-[12px] px-1 py-0.5 flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onSeekFrame(0)}
            aria-label="Go to start"
            title="Go to Start (Home)"
            className="unified-tool-item w-7 h-7 text-[#A8AFB8] hover:text-[#FFFFFF] flex items-center justify-center text-[11px] font-mono cursor-pointer"
          >
            |&lt;
          </button>
          <button
            type="button"
            onClick={() => onStepFrame(-1)}
            aria-label="Previous frame"
            title="Step Back 1 Frame (←)"
            className="unified-tool-item w-7 h-7 text-[#A8AFB8] hover:text-[#FFFFFF] flex items-center justify-center cursor-pointer"
          >
            <ChevronLeft className="w-[17px] h-[17px]" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause playback' : 'Play sequence'}
            title="Play / Pause (Space)"
            className={`unified-tool-item w-8 h-7 flex items-center justify-center cursor-pointer ${
              isPlaying ? 'unified-tool-item-active text-[#FFFFFF]' : 'text-[#F1F2F4] hover:text-[#FFFFFF]'
            }`}
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current unified-icon-active" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
          </button>
          <button
            type="button"
            onClick={() => onStepFrame(1)}
            aria-label="Next frame"
            title="Step Forward 1 Frame (→)"
            className="unified-tool-item w-7 h-7 text-[#A8AFB8] hover:text-[#FFFFFF] flex items-center justify-center cursor-pointer"
          >
            <ChevronRight className="w-[17px] h-[17px]" />
          </button>
          {!compactHeader && !dualMonitor && (
            <div className="pl-1.5 border-l border-white/[0.06] ml-0.5 flex items-center">
              <JogShuttleDial onStepFrames={onStepFrame} size={26} />
            </div>
          )}
        </div>

        {/* Right Quick Edit Controls in Floating Transparent Curved Navigation Container */}
        <div className={`flex items-center justify-end ${compactHeader || dualMonitor ? 'min-w-0' : 'min-w-[136px]'}`}>
          <div className="curved-nav-glass rounded-[12px] p-0.5 flex items-center gap-0.5">
            {!compactHeader && (
              <>
                <button
                  type="button"
                  onClick={onMarkIn}
                  title="Mark In Point (I)"
                  aria-label="Mark In Point"
                  className="unified-tool-item h-7 px-2 text-[11px] font-mono text-[#A8AFB8] hover:text-[#FFFFFF] cursor-pointer"
                >
                  [I
                </button>
                <button
                  type="button"
                  onClick={onMarkOut}
                  title="Mark Out Point (O)"
                  aria-label="Mark Out Point"
                  className="unified-tool-item h-7 px-2 text-[11px] font-mono text-[#A8AFB8] hover:text-[#FFFFFF] cursor-pointer"
                >
                  O]
                </button>
                {!dualMonitor && (
                  <>
                    <button
                      type="button"
                      onClick={onAddMarker}
                      title="Add Timeline Marker (M)"
                      aria-label="Add Marker"
                      className="unified-tool-item w-7 h-7 text-[#A8AFB8] hover:text-[#FFFFFF] flex items-center justify-center cursor-pointer"
                    >
                      <Flag className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={onSplitAtPlayhead}
                      title="Split Selected Clip at Playhead (C)"
                      aria-label="Split clip at playhead"
                      className="unified-tool-item w-7 h-7 text-[#A8AFB8] hover:text-[#FFFFFF] flex items-center justify-center cursor-pointer"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </>
            )}
            <button
              type="button"
              data-testid="viewer-fullscreen-btn"
              onClick={handleToggleFullscreen}
              title={effectiveFullscreen ? 'Exit Fullscreen Preview (Esc)' : 'Fullscreen Preview'}
              aria-label="Toggle fullscreen preview"
              className={`unified-tool-item w-7 h-7 flex items-center justify-center cursor-pointer ${
                effectiveFullscreen
                  ? 'unified-tool-item-active text-[#FFFFFF]'
                  : 'text-[#A8AFB8] hover:text-[#FFFFFF]'
              }`}
            >
              {effectiveFullscreen ? <Minimize2 className="w-3.5 h-3.5 unified-icon-active" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
});
