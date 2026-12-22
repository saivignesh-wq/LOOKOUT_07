import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  Link2,
  Link2Off,
  Maximize2,
  Pipette,
  RotateCcw,
  Shield,
  Trash2,
} from 'lucide-react';
import { createDefaultGrading } from '../engine/colorScience';
import { getEffectEngineeringDoc } from '../engine/effectEngineeringDocs';
import { createEffectInstance, EFFECT_CATALOG } from '../engine/effectsEngine';
import {
  copyKeyframesForProperty,
  pasteKeyframesAtFrame,
  removeKeyframe,
  upsertKeyframe,
  type KeyframeClipboard,
} from '../engine/keyframes';
import { pluginRegistry } from '../engine/pluginSystem';
import { createDefaultKeying, createDefaultTransform } from '../engine/timelineLogic';
import {
  clampTransitionDurationForHandles,
  createTransitionConfig,
  getTransitionDefinition,
  TRANSITION_CATALOG,
  TRANSITION_CATEGORIES,
} from '../engine/transitionsEngine';
import {
  LAYER_TYPE_META,
  addLayerMarkerInProject,
  createDefaultCameraConfig,
  createDefaultGuideConfig,
  createDefaultLightConfig,
  createDefaultSolidConfig,
  removeLayerMarkerInProject,
  resolveClipLayerType,
  unprecomposeLayerInProject,
} from '../engine/layerSystem';
import { upgradeClipCustomVfxInstance } from '../engine/vfxGraphEngine';
import type {
  AlignmentAction,
  AlignmentTarget,
  AudioFadeCurve,
  BlendMode,
  CanvasConfig,
  Clip,
  ColorGradingState,
  EffectInstance,
  EffectPreset,
  EffectType,
  GuideLayerConfig,
  KeyframeInterpolation,
  KeyframeableProperty,
  LightLayerConfig,
  MaskViewerPreviewMode,
  ProjectState,
  TextConfig,
  TrackMatteMode,
  TransitionConfig,
  TransitionDirection,
  TransitionEasing,
  TransitionPreset,
  TransitionType,
  VectorShapeType,
  WorkspacePreset,
} from '../engine/types';
import { customVfxRegistry, VFX_MODULE_CATALOG } from '../engine/vfxGraphEngine';
import { ColorWheels } from './ColorWheels';
import { CurvesEditor } from './CurvesEditor';
import {
  EditCreativeInspector,
  type MaskInteractionMode,
  type PaintToolSettings,
} from './EditCreativeInspector';
import { LiquidGlassSegmentedControl } from './LiquidGlassSelector';
import { PrecisionSlider, RotaryKnob, ScrubNumberField, TactileToggle } from './PrecisionControl';
import { TextInspectorPanel } from './TextInspectorPanel';
export { PrecisionSlider, RotaryKnob, ScrubNumberField, TactileToggle } from './PrecisionControl';

export type InspectorTab =
  | 'transform'
  | 'crop'
  | 'mask'
  | 'roto'
  | 'shapes'
  | 'draw'
  | 'color'
  | 'effects'
  | 'text'
  | 'audio';
type ColorSubTab = 'primary' | 'wheels' | 'curves' | 'secondary' | 'luts';

interface RightInspectorProps {
  clip: Clip | null;
  allClips?: Clip[];
  playheadFrame: number;
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  onUpdateClip: (clipId: string, updater: (clip: Clip) => Clip) => void;
  onSaveEffectPreset?: (preset: EffectPreset) => void;
  effectPresets?: EffectPreset[];
  onApplyEffectPreset?: (preset: EffectPreset) => void;
  /** When true (Edit workspace), hide duplicated Colour Grading and Audio Effects sections */
  editWorkspaceMode?: boolean;
  onSwitchWorkspace?: (ws: WorkspacePreset) => void;
  /** Optional Alignment & Distribution hooks */
  onAlignClip?: (action: AlignmentAction, target: AlignmentTarget) => void;
  onDistributeClips?: (axis: 'horizontal' | 'vertical', target: AlignmentTarget) => void;
  /** Optional Canvas guides & snapping hooks */
  canvas?: CanvasConfig;
  onUpdateCanvas?: (patch: Partial<CanvasConfig>) => void;
  snapping?: boolean;
  onToggleSnapping?: () => void;
  /** Optional Eyedropper toggle for live Chroma Key sampling in ProgramMonitor */
  eyedropperActive?: boolean;
  onToggleEyedropper?: () => void;
  /** Optional Copy / Paste Clip Attributes */
  hasCopiedAttributes?: boolean;
  onCopyAttributes?: (clip: Clip) => void;
  onPasteAttributes?: (clipId: string) => void;
  /** Upgraded Transition Presets & Freeze Frame */
  onSaveTransitionPreset?: (preset: TransitionPreset) => void;
  onFreezeFrame?: (clipId: string) => void;
  /** Interactive Mask / Roto / Shape selection synced with ProgramMonitor overlays */
  selectedMaskId?: string | null;
  onSelectMaskId?: (id: string | null) => void;
  selectedShapeId?: string | null;
  onSelectShapeId?: (id: string | null) => void;
  /** Freehand drawing toggle for Mask & Rotoscope sectors */
  freehandDrawActive?: boolean;
  onToggleFreehandDraw?: (active?: boolean) => void;
  /** Interactive Pen Tool & Auto-Masking controls synced with ProgramMonitor */
  maskInteractionMode?: MaskInteractionMode;
  onChangeMaskInteractionMode?: (mode: MaskInteractionMode) => void;
  selectedMaskPointIdx?: number | null;
  onSelectMaskPointIdx?: (idx: number | null) => void;
  autoMaskSeedPoint?: { x: number; y: number } | null;
  onCaptureProgramFrame?: () => { data: Uint8ClampedArray; width: number; height: number } | null;
  /** Drawing & Retouching tool settings synced with ProgramMonitor */
  paintSettings?: PaintToolSettings;
  onChangePaintSettings?: (patch: Partial<PaintToolSettings>) => void;
  selectedStrokeId?: string | null;
  onSelectStrokeId?: (id: string | null) => void;
  /** Open a published Custom VFX effect directly in the VFX Creation Studio */
  onEditCustomVfx?: (customVfxId: string) => void;
  /** Create a new text layer at playhead directly from the Text sector */
  onCreateTextClip?: (name: string, textConfig: TextConfig) => void;
  /** Select an existing clip (e.g. switch between timeline text layers) */
  onSelectClip?: (clipId: string) => void;
  /** Inline direct canvas text editing state synced with ProgramMonitor */
  editingTextOnCanvas?: boolean;
  onToggleEditTextOnCanvas?: (active?: boolean) => void;
  /** Sample clip frame buffer for motion-aware rotoscope tracking */
  onSampleClipFrame?: (
    clipLocalFrame: number
  ) => Promise<{ data: Uint8ClampedArray; width: number; height: number } | null>;
  /** Seek timeline playhead to a specific clip-local frame (e.g. mask keyframe navigation) */
  onSeekClipLocalFrame?: (clipLocalFrame: number) => void;
  /** Project reference & commit callback for Layer System operations */
  project?: ProjectState;
  onCommitProject?: (updater: (prev: ProjectState) => ProjectState) => void;
  /** Viewer-only non-mutating mask preview controls */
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



interface AccordionProps {
  title: string;
  defaultOpen?: boolean;
  rightSlot?: ReactNode;
  children: ReactNode;
}

function CollapsibleSection({ title, defaultOpen = true, rightSlot, children }: AccordionProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-white/[0.06] last:border-b-0 bg-transparent">
      <div className="h-7 px-1.5 flex items-center justify-between gap-2 select-none hover:bg-white/[0.02] rounded-[4px] transition-colors">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex items-center gap-1.5 text-[11px] font-medium tracking-[0.01em] text-[#E6E9EE] cursor-pointer flex-1 min-w-0 text-left"
        >
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#8E96A3] shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#8E96A3] shrink-0" />
          )}
          <span className="truncate">{title}</span>
        </button>
        {rightSlot && <div className="shrink-0 flex items-center gap-1">{rightSlot}</div>}
      </div>
      {open && <div className="px-1.5 pt-1.5 pb-3 space-y-2">{children}</div>}
    </section>
  );
}

const BLEND_MODES: BlendMode[] = [
  'normal',
  'darken',
  'multiply',
  'color-burn',
  'linear-burn',
  'lighten',
  'screen',
  'color-dodge',
  'linear-dodge',
  'additive',
  'overlay',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
  'subtract',
  'divide',
];

const TRANSITION_DIRECTIONS: TransitionDirection[] = ['left', 'right', 'up', 'down'];
const TRANSITION_EASINGS: TransitionEasing[] = ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'cubic', 'smoothstep'];
const TRANSITION_MASK_SHAPES: NonNullable<TransitionConfig['maskShape']>[] = [
  'none',
  'circle',
  'diamond',
  'bar',
  'iris',
];

const COLOR_SUB_TABS: { id: ColorSubTab; label: string }[] = [
  { id: 'primary', label: 'Primary' },
  { id: 'wheels', label: 'Wheels' },
  { id: 'curves', label: 'Curves' },
  { id: 'secondary', label: 'HSL/Lvl' },
  { id: 'luts', label: 'LUTs' },
];

function rgbToHex(rgb: [number, number, number]): string {
  return (
    '#' +
    rgb
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0, 177, 64];
  return [
    parseInt(clean.slice(0, 2), 16) || 0,
    parseInt(clean.slice(2, 4), 16) || 0,
    parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

export const RightInspector = memo(function RightInspector({
  clip,
  allClips = [],
  playheadFrame,
  activeTab,
  onChangeTab,
  onUpdateClip,
  onSaveEffectPreset,
  effectPresets = [],
  onApplyEffectPreset,
  editWorkspaceMode = true,
  onSwitchWorkspace,
  onAlignClip,
  onDistributeClips,
  canvas,
  onUpdateCanvas,
  snapping,
  onToggleSnapping,
  eyedropperActive = false,
  onToggleEyedropper,
  hasCopiedAttributes = false,
  onCopyAttributes,
  onPasteAttributes,
  onSaveTransitionPreset,
  onFreezeFrame,
  selectedMaskId: controlledMaskId,
  onSelectMaskId,
  selectedShapeId: controlledShapeId,
  onSelectShapeId,
  freehandDrawActive = false,
  onToggleFreehandDraw,
  maskInteractionMode = 'select',
  onChangeMaskInteractionMode,
  selectedMaskPointIdx = null,
  onSelectMaskPointIdx,
  autoMaskSeedPoint = null,
  onCaptureProgramFrame,
  paintSettings,
  onChangePaintSettings,
  selectedStrokeId = null,
  onSelectStrokeId,
  onEditCustomVfx,
  onCreateTextClip,
  onSelectClip,
  editingTextOnCanvas = false,
  onToggleEditTextOnCanvas,
  onSampleClipFrame,
  onSeekClipLocalFrame,
  onCommitProject,
  maskViewerPreviewMode = 'normal',
  onChangeMaskViewerPreviewMode,
  maskOverlayColor = '#8298B0',
  onChangeMaskOverlayColor,
  maskOverlayOpacity = 0.26,
  onChangeMaskOverlayOpacity,
  showShapeAnchor = false,
  onToggleShapeAnchor,
  onCreateShapeLayer,
}: RightInspectorProps) {
  const [colorSubTab, setColorSubTab] = useState<ColorSubTab>('primary');
  const [kfInterp, setKfInterp] = useState<KeyframeInterpolation>('ease-in-out');
  const [selectedEffectId, setSelectedEffectId] = useState<string | null>(null);
  const [effectExpanded, setEffectExpanded] = useState(true);
  const [copiedEffect, setCopiedEffect] = useState<Omit<EffectInstance, 'id'> | null>(null);
  const [kfClipboard, setKfClipboard] = useState<KeyframeClipboard | null>(null);
  const [transitionEdge, setTransitionEdge] = useState<'in' | 'out'>('in');
  const [transitionPresetDraft, setTransitionPresetDraft] = useState('');
  const [savingTransPreset, setSavingTransPreset] = useState(false);
  const [alignTarget, setAlignTarget] = useState<AlignmentTarget>('canvas');
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [showAdvancedFx, setShowAdvancedFx] = useState(false);
  const [showEffectAlgo, setShowEffectAlgo] = useState(false);
  const [pluginVersion, setPluginVersion] = useState(0);
  const [vfxRegistryVersion, setVfxRegistryVersion] = useState(0);
  const [localMaskId, setLocalMaskId] = useState<string | null>(null);
  const [localShapeId, setLocalShapeId] = useState<string | null>(null);
  const [dragFxIdx, setDragFxIdx] = useState<number | null>(null);
  const [fxBypassSavedIds, setFxBypassSavedIds] = useState<string[] | null>(null);
  const [layerMarkerDraft, setLayerMarkerDraft] = useState('');
  const prevEffectsLenRef = useRef<number>(0);

  const activeMaskId = controlledMaskId !== undefined ? controlledMaskId : localMaskId;
  const setActiveMaskId = (id: string | null) => {
    setLocalMaskId(id);
    onSelectMaskId?.(id);
  };
  const activeShapeId = controlledShapeId !== undefined ? controlledShapeId : localShapeId;
  const setActiveShapeId = (id: string | null) => {
    setLocalShapeId(id);
    onSelectShapeId?.(id);
  };

  useEffect(() => {
    const u1 = pluginRegistry.subscribe(() => setPluginVersion((v) => v + 1));
    const u2 = customVfxRegistry.subscribe(() => setVfxRegistryVersion((v) => v + 1));
    return () => {
      u1();
      u2();
    };
  }, []);

  const pluginEffectDefs = useMemo(() => {
    void pluginVersion;
    return pluginRegistry.listRegisteredEffects();
  }, [pluginVersion]);

  const tabOptions = useMemo(() => {
    if (!clip) return [] as { id: InspectorTab; label: string; testId: string }[];
    const tabs: { id: InspectorTab; label: string }[] = editWorkspaceMode
      ? clip.kind === 'audio'
        ? [{ id: 'transform', label: 'Properties' }]
        : clip.kind === 'text'
          ? [
              { id: 'text', label: 'Text' },
              { id: 'transform', label: 'Transform' },
              { id: 'crop', label: 'Crop' },
              { id: 'mask', label: 'Mask' },
              { id: 'shapes', label: 'Shapes' },
              { id: 'effects', label: 'FX' },
            ]
          : [
              { id: 'transform', label: 'Transform' },
              { id: 'crop', label: 'Crop' },
              { id: 'mask', label: 'Mask' },
              { id: 'roto', label: 'Roto' },
              { id: 'shapes', label: 'Shapes' },
              { id: 'text', label: 'Text' },
              { id: 'draw', label: 'Draw' },
              { id: 'effects', label: 'FX' },
            ]
      : clip.kind === 'audio'
        ? [{ id: 'audio', label: 'Audio' }]
        : clip.kind === 'text'
          ? [
              { id: 'text', label: 'Text' },
              { id: 'transform', label: 'Transform' },
              { id: 'color', label: 'Color' },
              { id: 'effects', label: 'FX' },
            ]
          : [
              { id: 'transform', label: 'Transform' },
              { id: 'mask', label: 'Mask' },
              { id: 'color', label: 'Color' },
              { id: 'effects', label: 'FX' },
              { id: 'audio', label: 'Audio' },
            ];
    return tabs.map((t) => ({ id: t.id, label: t.label, testId: `inspector-tab-${t.id}` }));
  }, [clip?.kind, editWorkspaceMode]);

  // Auto-select newly added effect or keep valid selection for current clip
  useEffect(() => {
    if (!clip) {
      setSelectedEffectId(null);
      prevEffectsLenRef.current = 0;
      return;
    }
    const len = clip.effects.length;
    if (len === 0) {
      setSelectedEffectId(null);
    } else if (len > prevEffectsLenRef.current) {
      setSelectedEffectId(clip.effects[len - 1].id);
      setEffectExpanded(true);
    } else if (!clip.effects.some((e) => e.id === selectedEffectId)) {
      setSelectedEffectId(clip.effects[0].id);
      setEffectExpanded(true);
    }
    prevEffectsLenRef.current = len;
  }, [clip?.id, clip?.effects.length]);

  if (!clip) {
    if (activeTab === 'text') {
      return (
        <aside
          aria-label="Contextual Inspector"
          className="panel-subtle-glass flex flex-col h-full min-h-0 overflow-hidden bg-[#191C20]"
        >
          <div className="px-2.5 py-2 bg-[#191C20] shrink-0 border-b border-white/[0.06]">
            <p className="text-[11px] font-medium text-[#E8EAEE]">Typography Studio</p>
            <p className="text-[10px] text-[#8E96A3] mt-0.5">Create or select a text layer</p>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-2">
            <TextInspectorPanel
              clip={null}
              allClips={allClips}
              localFrame={0}
              onUpdateClip={onUpdateClip}
              onCreateTextClip={onCreateTextClip}
              onSelectClip={onSelectClip}
              editingTextOnCanvas={editingTextOnCanvas}
              onToggleEditTextOnCanvas={onToggleEditTextOnCanvas}
            />
          </div>
        </aside>
      );
    }
    return (
      <aside
        aria-label="Contextual Inspector"
        className="panel-subtle-glass h-full flex flex-col items-center justify-center p-6 text-center bg-[#191C20]"
      >
        <p className="text-[11.5px] font-medium text-[#D8DCE2]">No Clip Selected</p>
        <p className="text-[10.5px] text-[#8A929E] mt-1.5 max-w-[210px] leading-relaxed">
          Select a video, title, or audio clip on the timeline to inspect Transform, Crop, Masks, Rotoscope, Shapes, Effects, and Typography.
        </p>
      </aside>
    );
  }

  const localFrame = Math.max(0, Math.round(playheadFrame - clip.startFrame));

  const patchGrading = (patch: Partial<ColorGradingState>) =>
    onUpdateClip(clip.id, (c) => ({ ...c, grading: { ...c.grading, ...patch } }));

  const keying = clip.keying ?? createDefaultKeying();

  const patchKeying = (patch: Partial<Clip['keying']>) =>
    onUpdateClip(clip.id, (c) => ({ ...c, keying: { ...(c.keying ?? createDefaultKeying()), ...patch } }));

  const hasKfAtPlayhead = (prop: KeyframeableProperty) =>
    (clip.keyframes[prop] ?? []).some((k) => k.frame === localFrame);

  const toggleKf = (prop: KeyframeableProperty, val: number) => {
    onUpdateClip(clip.id, (c) =>
      hasKfAtPlayhead(prop)
        ? removeKeyframe(c, prop, localFrame)
        : upsertKeyframe(c, prop, localFrame, val, kfInterp)
    );
  };

  const effectiveTab = tabOptions.some((t) => t.id === activeTab) ? activeTab : tabOptions[0].id;

  const selectedEffect =
    clip.effects.find((e) => e.id === selectedEffectId) ?? clip.effects[0] ?? null;
  const selectedCustomVfx = (() => {
    void vfxRegistryVersion;
    if (!selectedEffect) return null;
    const refId =
      selectedEffect.customVfxId ||
      (selectedEffect.type.startsWith('custom-vfx:') ? selectedEffect.type.slice('custom-vfx:'.length) : null);
    return refId ? customVfxRegistry.get(refId) ?? null : null;
  })();
  const selectedEffectDef = selectedEffect
    ? EFFECT_CATALOG.find((d) => d.type === selectedEffect.type) ??
      pluginEffectDefs.find((d) => d.effectType === selectedEffect.type) ??
      (selectedCustomVfx
        ? {
            type: selectedEffect.type,
            name: selectedCustomVfx.name,
            params: selectedCustomVfx.graph.nodes
              .filter((n) => n.type !== 'media-in' && n.type !== 'media-out' && n.type !== 'mask-in')
              .flatMap((n) => {
                const modDef = VFX_MODULE_CATALOG.find((m) => m.type === n.type);
                return (modDef?.paramDefs ?? []).map((p) => ({
                  key: `${n.id}.${p.key}`,
                  label: `${n.label} · ${p.label}`,
                  min: p.min,
                  max: p.max,
                  step: p.step,
                  defaultValue: n.params[p.key] ?? p.defaultValue,
                  unit: undefined as string | undefined,
                }));
              }),
          }
        : null)
    : null;

  const moveEffect = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= clip.effects.length) return;
    onUpdateClip(clip.id, (c) => {
      const next = [...c.effects];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return { ...c, effects: next };
    });
  };

  const renderAlignmentPanel = (defaultOpen = false) => (
    <CollapsibleSection title="Alignment & Distribution" defaultOpen={defaultOpen}>
      <label className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
        <span>Align Relative To</span>
        <select
          aria-label="Align relative target"
          value={alignTarget}
          onChange={(e) => setAlignTarget(e.target.value as AlignmentTarget)}
          className="h-6 px-1.5 rounded-[4px] bg-[#12151A] border border-white/[0.08] text-[10px] text-[#E6E9EE] cursor-pointer"
        >
          <option value="canvas" className="bg-[#1B1F25]">Canvas</option>
          <option value="video-frame" className="bg-[#1B1F25]">Video Frame</option>
          <option value="safe-area" className="bg-[#1B1F25]">Safe Area (80%)</option>
          <option value="selected-object" className="bg-[#1B1F25]">Selected Object</option>
          <option value="selected-group" className="bg-[#1B1F25]">Selected Group</option>
        </select>
      </label>

      <div className="grid grid-cols-6 gap-1">
        {(
          [
            ['align-left', 'Align Left', AlignStartVertical],
            ['align-center-h', 'Align Centre', AlignCenterVertical],
            ['align-right', 'Align Right', AlignEndVertical],
            ['align-top', 'Align Top', AlignStartHorizontal],
            ['align-middle-v', 'Align Middle', AlignCenterHorizontal],
            ['align-bottom', 'Align Bottom', AlignEndHorizontal],
          ] as [AlignmentAction, string, typeof AlignStartVertical][]
        ).map(([act, title, Icon]) => (
          <button
            key={act}
            type="button"
            data-testid={`align-btn-${act}`}
            onClick={() => onAlignClip?.(act, alignTarget)}
            title={title}
            aria-label={title}
            className="h-6 rounded-[4px] bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-[#C8CFD9] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <Icon className="w-3.5 h-3.5" />
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-1">
        <button
          type="button"
          onClick={() => onDistributeClips?.('horizontal', alignTarget)}
          className="h-6 px-2 rounded-[4px] bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-[10px] text-[#C8CFD9] hover:text-white transition-colors cursor-pointer"
        >
          Distribute Horiz
        </button>
        <button
          type="button"
          onClick={() => onDistributeClips?.('vertical', alignTarget)}
          className="h-6 px-2 rounded-[4px] bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-[10px] text-[#C8CFD9] hover:text-white transition-colors cursor-pointer"
        >
          Distribute Vert
        </button>
        <button
          type="button"
          data-testid="align-btn-center-canvas"
          onClick={() => onAlignClip?.('center-canvas', alignTarget)}
          className="h-6 px-2 rounded-[4px] bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-[10px] text-[#C8CFD9] hover:text-white transition-colors cursor-pointer"
        >
          Centre to Canvas
        </button>
        <button
          type="button"
          data-testid="align-btn-fit-canvas"
          onClick={() => onAlignClip?.('fit-canvas', alignTarget)}
          className="h-6 px-2 rounded-[4px] bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-[10px] text-[#C8CFD9] hover:text-white flex items-center justify-center gap-1 transition-colors cursor-pointer"
        >
          <Maximize2 className="w-2.5 h-2.5" />
          <span>Fit to Canvas</span>
        </button>
        <button
          type="button"
          onClick={() => onAlignClip?.('match-dimensions', alignTarget)}
          className="h-6 px-2 rounded-[4px] bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-[10px] text-[#C8CFD9] hover:text-white transition-colors cursor-pointer"
        >
          Match Dimensions
        </button>
        <button
          type="button"
          onClick={() => onAlignClip?.('match-position', alignTarget)}
          className="h-6 px-2 rounded-[4px] bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-[10px] text-[#C8CFD9] hover:text-white transition-colors cursor-pointer"
        >
          Match Position
        </button>
      </div>

      {canvas && onUpdateCanvas && (
        <div className="pt-1.5 border-t border-white/[0.06] space-y-1">
          <span className="text-[10px] text-[#8A929E]">Guides, Grid & Snapping</span>
          <div className="grid grid-cols-4 gap-1">
            {[
              { label: 'Rulers', active: canvas.showRulers, onClick: () => onUpdateCanvas({ showRulers: !canvas.showRulers }) },
              { label: 'Grid', active: canvas.showGrid, onClick: () => onUpdateCanvas({ showGrid: !canvas.showGrid }) },
              { label: 'Guides', active: canvas.showAlignmentGuides, onClick: () => onUpdateCanvas({ showAlignmentGuides: !canvas.showAlignmentGuides }) },
              { label: 'Snap', active: Boolean(snapping), onClick: () => onToggleSnapping?.() },
            ].map((g) => (
              <button
                key={g.label}
                type="button"
                aria-pressed={g.active}
                onClick={g.onClick}
                className={`h-6 rounded-[4px] text-[10px] border transition-colors cursor-pointer ${
                  g.active
                    ? 'bg-white/[0.10] border-white/[0.18] text-white'
                    : 'bg-white/[0.025] text-[#9AA2AE] border-white/[0.06] hover:text-[#E6E9EE] hover:bg-white/[0.06]'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </CollapsibleSection>
  );

  return (
    <aside
      aria-label="Contextual Inspector"
      className="panel-subtle-glass flex flex-col h-full min-h-0 overflow-hidden"
    >
      {/* Selected Clip Header with Copy / Paste Attributes */}
      <div className="px-3 py-2 bg-[#191C20] shrink-0 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11.5px] font-medium text-[#ECEEF2] truncate">{clip.name}</p>
          <p className="text-[10px] text-[#8E96A3] font-mono tabular-nums mt-0.5">
            {clip.kind.toUpperCase()} · {clip.durationFrames}f · F{localFrame}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onCopyAttributes && clip.kind !== 'audio' && (
            <button
              type="button"
              onClick={() => onCopyAttributes(clip)}
              title="Copy Clip Attributes (Transform, Grade, Effects, Mask, Keying)"
              aria-label="Copy clip attributes"
              className="w-6 h-6 rounded-[7px] flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] hover:bg-white/[0.07] transition-colors cursor-pointer"
            >
              <Copy className="w-3 h-3" />
            </button>
          )}
          {onPasteAttributes && clip.kind !== 'audio' && (
            <button
              type="button"
              disabled={!hasCopiedAttributes}
              onClick={() => onPasteAttributes(clip.id)}
              title="Paste Copied Attributes"
              aria-label="Paste clip attributes"
              className="w-6 h-6 rounded-[7px] flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] hover:bg-white/[0.07] disabled:opacity-30 transition-colors cursor-pointer"
            >
              <ClipboardPaste className="w-3 h-3" />
            </button>
          )}
          <span className="text-[10px] font-mono text-[#A5ABB3] pl-0.5">
            {((clip.speed ?? 1) * 100).toFixed(0)}%
          </span>
        </div>
      </div>

      {/* Inspector Section Tabs (Floating Transparent Curved Navigation, zero bottom separator line) */}
      <div className="px-2 pb-1.5 bg-[#191C20] shrink-0 overflow-x-auto no-scrollbar">
        <LiquidGlassSegmentedControl
          options={tabOptions}
          value={effectiveTab}
          onChange={onChangeTab}
          ariaLabel="Inspector sections"
          size="xs"
          variant="unified"
        />
      </div>

      {/* Scrollable Contextual Controls */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2 bg-[#191C20]">
        {/* ================= CROP, MASKING, ROTOSCOPING, SHAPES & DRAWING SECTORS ================= */}
        {(effectiveTab === 'crop' ||
          effectiveTab === 'mask' ||
          effectiveTab === 'roto' ||
          effectiveTab === 'shapes' ||
          effectiveTab === 'draw') && (
          <EditCreativeInspector
            mode={effectiveTab}
            clip={clip}
            localFrame={localFrame}
            selectedMaskId={activeMaskId}
            onSelectMaskId={setActiveMaskId}
            selectedShapeId={activeShapeId}
            onSelectShapeId={setActiveShapeId}
            onUpdateClip={onUpdateClip}
            canvas={canvas}
            onUpdateCanvas={onUpdateCanvas}
            freehandDrawActive={freehandDrawActive}
            onToggleFreehandDraw={onToggleFreehandDraw}
            maskInteractionMode={maskInteractionMode}
            onChangeMaskInteractionMode={onChangeMaskInteractionMode}
            selectedMaskPointIdx={selectedMaskPointIdx}
            onSelectMaskPointIdx={onSelectMaskPointIdx}
            autoMaskSeedPoint={autoMaskSeedPoint}
            onCaptureProgramFrame={onCaptureProgramFrame}
            paintSettings={paintSettings}
            onChangePaintSettings={onChangePaintSettings}
            selectedStrokeId={selectedStrokeId}
            onSelectStrokeId={onSelectStrokeId}
            onSampleClipFrame={onSampleClipFrame}
            onSeekClipLocalFrame={onSeekClipLocalFrame}
            maskViewerPreviewMode={maskViewerPreviewMode}
            onChangeMaskViewerPreviewMode={onChangeMaskViewerPreviewMode}
            maskOverlayColor={maskOverlayColor}
            onChangeMaskOverlayColor={onChangeMaskOverlayColor}
            maskOverlayOpacity={maskOverlayOpacity}
            onChangeMaskOverlayOpacity={onChangeMaskOverlayOpacity}
            showShapeAnchor={showShapeAnchor}
            onToggleShapeAnchor={onToggleShapeAnchor}
            onCreateShapeLayer={onCreateShapeLayer}
          />
        )}

        {/* ================= TRANSFORM & MOTION TAB ================= */}
        {effectiveTab === 'transform' && (
          <div className="space-y-2.5">
            <CollapsibleSection
              title="Transform"
              defaultOpen={true}
              rightSlot={
                <button
                  type="button"
                  onClick={() => onUpdateClip(clip.id, (c) => ({ ...c, transform: createDefaultTransform() }))}
                  title="Reset Transform"
                  aria-label="Reset transform"
                  className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              }
            >
              {/* Machined Hardware Rotary Deck */}
              {clip.kind !== 'audio' ? (
                <div className="graphite-well p-2.5 grid grid-cols-4 gap-1.5 justify-items-center">
                  <RotaryKnob
                    label="Scale"
                    value={clip.transform.scaleX}
                    min={0.1}
                    max={3}
                    step={0.02}
                    defaultValue={1}
                    unit="×"
                    size={40}
                    onChange={(scaleX) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        transform: {
                          ...c.transform,
                          scaleX,
                          scaleY: c.transform.uniformScale ? scaleX : c.transform.scaleY,
                        },
                      }))
                    }
                  />
                  <RotaryKnob
                    label="Rotate"
                    value={clip.transform.rotation}
                    min={-180}
                    max={180}
                    step={1}
                    defaultValue={0}
                    unit="°"
                    size={40}
                    onChange={(rotation) =>
                      onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, rotation } }))
                    }
                  />
                  <RotaryKnob
                    label="Opacity"
                    value={Math.round(clip.transform.opacity * 100)}
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={100}
                    unit="%"
                    size={40}
                    onChange={(pct) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        transform: { ...c.transform, opacity: Math.max(0, Math.min(1, pct / 100)) },
                      }))
                    }
                  />
                  <RotaryKnob
                    label="Speed"
                    value={clip.speed ?? 1}
                    min={0.25}
                    max={4}
                    step={0.05}
                    defaultValue={1}
                    unit="×"
                    size={40}
                    onChange={(speed) => onUpdateClip(clip.id, (c) => ({ ...c, speed }))}
                  />
                </div>
              ) : (
                <div className="graphite-well p-2.5 grid grid-cols-3 gap-1.5 justify-items-center">
                  <RotaryKnob
                    label="Volume"
                    value={Math.round(clip.audio.volume * 100)}
                    min={0}
                    max={200}
                    step={1}
                    defaultValue={100}
                    unit="%"
                    size={42}
                    onChange={(pct) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        audio: { ...c.audio, volume: Math.max(0, pct / 100) },
                      }))
                    }
                  />
                  <RotaryKnob
                    label="Pan"
                    value={clip.audio.pan}
                    min={-1}
                    max={1}
                    step={0.05}
                    defaultValue={0}
                    size={42}
                    onChange={(pan) =>
                      onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, pan } }))
                    }
                  />
                  <RotaryKnob
                    label="Speed"
                    value={clip.speed ?? 1}
                    min={0.25}
                    max={4}
                    step={0.05}
                    defaultValue={1}
                    unit="×"
                    size={42}
                    onChange={(speed) => onUpdateClip(clip.id, (c) => ({ ...c, speed }))}
                  />
                </div>
              )}

              {clip.kind !== 'audio' && (() => {
                const canvasW = canvas?.width ?? 1920;
                const canvasH = canvas?.height ?? 1080;
                const widthPx = Math.round(clip.transform.scaleX * canvasW);
                const heightPx = Math.round(clip.transform.scaleY * canvasH);
                const posXPx = Math.round(clip.transform.positionX * (canvasW / 2));
                const posYPx = Math.round(clip.transform.positionY * (canvasH / 2));
                const scaleXPct = Math.round(clip.transform.scaleX * 100);
                const scaleYPct = Math.round(clip.transform.scaleY * 100);

                return (
                  <div className="space-y-2.5">
                    {/* Dimensions (Width / Height px) with Uniform Aspect Link */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-medium text-[#8C93A1]">Dimensions &amp; Scale</span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              transform: {
                                ...c.transform,
                                uniformScale: !c.transform.uniformScale,
                                scaleY: !c.transform.uniformScale ? c.transform.scaleX : c.transform.scaleY,
                              },
                            }))
                          }
                          className={`h-5 px-1.5 rounded-md border text-[10px] flex items-center gap-1 cursor-pointer transition-colors ${
                            clip.transform.uniformScale
                              ? 'bg-[#272D34] border-white/25 text-white'
                              : 'bg-[#09090A] border-[#303740] text-[#8E95A3] hover:text-white'
                          }`}
                        >
                          {clip.transform.uniformScale ? <Link2 className="w-2.5 h-2.5" /> : <Link2Off className="w-2.5 h-2.5" />}
                          <span>{clip.transform.uniformScale ? 'Linked' : 'Free'}</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <ScrubNumberField
                          label="Width"
                          value={widthPx}
                          min={Math.round(canvasW * 0.1)}
                          max={Math.round(canvasW * 3)}
                          step={2}
                          unit="px"
                          defaultValue={canvasW}
                          testId="transform-width-field"
                          onChange={(w) => {
                            const scaleX = Math.max(0.1, Math.min(3, w / canvasW));
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              transform: {
                                ...c.transform,
                                scaleX,
                                scaleY: c.transform.uniformScale ? scaleX : c.transform.scaleY,
                              },
                            }));
                          }}
                        />
                        <ScrubNumberField
                          label="Height"
                          value={heightPx}
                          min={Math.round(canvasH * 0.1)}
                          max={Math.round(canvasH * 3)}
                          step={2}
                          unit="px"
                          defaultValue={canvasH}
                          testId="transform-height-field"
                          onChange={(h) => {
                            const scaleY = Math.max(0.1, Math.min(3, h / canvasH));
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              transform: {
                                ...c.transform,
                                scaleY,
                                scaleX: c.transform.uniformScale ? scaleY : c.transform.scaleX,
                              },
                            }));
                          }}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <ScrubNumberField
                          label={clip.transform.uniformScale ? 'Scale' : 'Scale X'}
                          value={scaleXPct}
                          min={10}
                          max={300}
                          step={1}
                          unit="%"
                          defaultValue={100}
                          keyframeActive={hasKfAtPlayhead('scaleX')}
                          onToggleKeyframe={() => toggleKf('scaleX', clip.transform.scaleX)}
                          onChange={(pct) => {
                            const scaleX = Math.max(0.1, Math.min(3, pct / 100));
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              transform: {
                                ...c.transform,
                                scaleX,
                                scaleY: c.transform.uniformScale ? scaleX : c.transform.scaleY,
                              },
                            }));
                          }}
                        />
                        <ScrubNumberField
                          label="Scale Y"
                          value={scaleYPct}
                          min={10}
                          max={300}
                          step={1}
                          unit="%"
                          defaultValue={100}
                          disabled={clip.transform.uniformScale}
                          keyframeActive={hasKfAtPlayhead('scaleY')}
                          onToggleKeyframe={() => toggleKf('scaleY', clip.transform.scaleY)}
                          onChange={(pct) => {
                            const scaleY = Math.max(0.1, Math.min(3, pct / 100));
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              transform: { ...c.transform, scaleY },
                            }));
                          }}
                        />
                      </div>
                    </div>

                    {/* Position X / Y (px) & Anchor Point (%) */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <ScrubNumberField
                        label="Position X"
                        value={posXPx}
                        min={-Math.round(canvasW / 2)}
                        max={Math.round(canvasW / 2)}
                        step={2}
                        unit="px"
                        defaultValue={0}
                        testId="transform-pos-x-field"
                        keyframeActive={hasKfAtPlayhead('positionX')}
                        onToggleKeyframe={() => toggleKf('positionX', clip.transform.positionX)}
                        onChange={(px) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            transform: { ...c.transform, positionX: Math.max(-1, Math.min(1, px / (canvasW / 2))) },
                          }))
                        }
                      />
                      <ScrubNumberField
                        label="Position Y"
                        value={posYPx}
                        min={-Math.round(canvasH / 2)}
                        max={Math.round(canvasH / 2)}
                        step={2}
                        unit="px"
                        defaultValue={0}
                        testId="transform-pos-y-field"
                        keyframeActive={hasKfAtPlayhead('positionY')}
                        onToggleKeyframe={() => toggleKf('positionY', clip.transform.positionY)}
                        onChange={(px) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            transform: { ...c.transform, positionY: Math.max(-1, Math.min(1, px / (canvasH / 2))) },
                          }))
                        }
                      />
                      <ScrubNumberField
                        label="Anchor X"
                        value={Math.round((clip.transform.anchorX ?? 0.5) * 100)}
                        min={0}
                        max={100}
                        step={1}
                        unit="%"
                        defaultValue={50}
                        onChange={(pct) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            transform: { ...c.transform, anchorX: Math.max(0, Math.min(1, pct / 100)) },
                          }))
                        }
                      />
                      <ScrubNumberField
                        label="Anchor Y"
                        value={Math.round((clip.transform.anchorY ?? 0.5) * 100)}
                        min={0}
                        max={100}
                        step={1}
                        unit="%"
                        defaultValue={50}
                        onChange={(pct) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            transform: { ...c.transform, anchorY: Math.max(0, Math.min(1, pct / 100)) },
                          }))
                        }
                      />
                    </div>

                    {/* Rotation Field + Speed Field */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <ScrubNumberField
                        label="Rotation"
                        value={clip.transform.rotation}
                        min={-180}
                        max={180}
                        step={1}
                        unit="°"
                        defaultValue={0}
                        testId="transform-rotation-field"
                        keyframeActive={hasKfAtPlayhead('rotation')}
                        onToggleKeyframe={() => toggleKf('rotation', clip.transform.rotation)}
                        onChange={(rotation) =>
                          onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, rotation } }))
                        }
                      />
                      <ScrubNumberField
                        label="Speed"
                        value={clip.speed ?? 1}
                        min={0.25}
                        max={4}
                        step={0.05}
                        precision={2}
                        unit="×"
                        defaultValue={1}
                        onChange={(speed) => onUpdateClip(clip.id, (c) => ({ ...c, speed }))}
                      />
                    </div>
                  </div>
                );
              })()}

              <PrecisionSlider
                label="Opacity"
                value={Math.round(clip.transform.opacity * 100)}
                min={0}
                max={100}
                step={1}
                defaultValue={100}
                unit="%"
                onChange={(pct) =>
                  onUpdateClip(clip.id, (c) => ({
                    ...c,
                    transform: { ...c.transform, opacity: Math.max(0, Math.min(1, pct / 100)) },
                  }))
                }
                keyframeActive={hasKfAtPlayhead('opacity')}
                onToggleKeyframe={() => toggleKf('opacity', clip.transform.opacity)}
              />

              {/* Tactile Flip & Mirror Hardware Switches */}
              <div className="graphite-well px-2.5 py-2 flex items-center justify-between gap-2">
                <TactileToggle
                  label="Flip H"
                  checked={Boolean(clip.transform.flipH)}
                  onChange={(flipH) =>
                    onUpdateClip(clip.id, (c) => ({
                      ...c,
                      transform: { ...c.transform, flipH },
                    }))
                  }
                />
                <TactileToggle
                  label="Mirror V"
                  checked={Boolean(clip.transform.flipV)}
                  onChange={(flipV) =>
                    onUpdateClip(clip.id, (c) => ({
                      ...c,
                      transform: { ...c.transform, flipV },
                    }))
                  }
                />
              </div>

              {/* Fit / Fill / Stretch Framing Presets */}
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateClip(clip.id, (c) => ({
                      ...c,
                      transform: { ...c.transform, positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, uniformScale: true },
                    }))
                  }
                  className="graphite-btn h-6 rounded-md text-[10px] cursor-pointer"
                >
                  Fit Frame
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateClip(clip.id, (c) => ({
                      ...c,
                      transform: { ...c.transform, positionX: 0, positionY: 0, scaleX: 1.15, scaleY: 1.15, uniformScale: true },
                    }))
                  }
                  className="graphite-btn h-6 rounded-md text-[10px] cursor-pointer"
                >
                  Fill Overscan
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateClip(clip.id, (c) => ({
                      ...c,
                      transform: { ...c.transform, uniformScale: false, scaleX: 1.12, scaleY: 0.94 },
                    }))
                  }
                  className="graphite-btn h-6 rounded-md text-[10px] cursor-pointer"
                >
                  Stretch
                </button>
              </div>

              {/* Skew & Perspective Transformation (Draggable Numerical Fields) */}
              <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                <ScrubNumberField
                  label="Skew X"
                  value={clip.transform.skewX ?? 0}
                  min={-45}
                  max={45}
                  step={0.5}
                  precision={1}
                  defaultValue={0}
                  unit="°"
                  onChange={(skewX) =>
                    onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, skewX } }))
                  }
                />
                <ScrubNumberField
                  label="Skew Y"
                  value={clip.transform.skewY ?? 0}
                  min={-45}
                  max={45}
                  step={0.5}
                  precision={1}
                  defaultValue={0}
                  unit="°"
                  onChange={(skewY) =>
                    onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, skewY } }))
                  }
                />
                <ScrubNumberField
                  label="Persp X"
                  value={clip.transform.perspectiveX ?? 0}
                  min={-0.5}
                  max={0.5}
                  step={0.01}
                  precision={2}
                  defaultValue={0}
                  onChange={(perspectiveX) =>
                    onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, perspectiveX } }))
                  }
                />
                <ScrubNumberField
                  label="Persp Y"
                  value={clip.transform.perspectiveY ?? 0}
                  min={-0.5}
                  max={0.5}
                  step={0.01}
                  precision={2}
                  defaultValue={0}
                  onChange={(perspectiveY) =>
                    onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, perspectiveY } }))
                  }
                />
              </div>
            </CollapsibleSection>

            {clip.kind === 'audio' && editWorkspaceMode && (
              <div className="rounded-[6px] bg-white/[0.025] border border-white/[0.06] p-2.5 space-y-2 text-[10.5px] text-[#9AA2AE]">
                <p>Audio DSP, EQ, Dynamics, and Mixing controls live in the dedicated Audio workspace.</p>
                {onSwitchWorkspace && (
                  <button
                    type="button"
                    onClick={() => onSwitchWorkspace('audio')}
                    className="h-6 px-2.5 rounded-[4px] bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[#E6E9EE] text-[10px] font-medium cursor-pointer"
                  >
                    Open Audio Workspace
                  </button>
                )}
              </div>
            )}

            {clip.kind !== 'audio' && renderAlignmentPanel(false)}

            <CollapsibleSection title="Anchor Point" defaultOpen={false}>
              <PrecisionSlider
                label="Anchor X"
                value={clip.transform.anchorX}
                min={0}
                max={1}
                step={0.01}
                defaultValue={0.5}
                keyframeActive={hasKfAtPlayhead('anchorX')}
                onToggleKeyframe={() => toggleKf('anchorX', clip.transform.anchorX)}
                onChange={(anchorX) => onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, anchorX } }))}
              />
              <PrecisionSlider
                label="Anchor Y"
                value={clip.transform.anchorY}
                min={0}
                max={1}
                step={0.01}
                defaultValue={0.5}
                keyframeActive={hasKfAtPlayhead('anchorY')}
                onToggleKeyframe={() => toggleKf('anchorY', clip.transform.anchorY)}
                onChange={(anchorY) => onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, anchorY } }))}
              />
            </CollapsibleSection>

            <CollapsibleSection
              title="Crop"
              defaultOpen={
                clip.transform.cropLeft > 0 ||
                clip.transform.cropRight > 0 ||
                clip.transform.cropTop > 0 ||
                clip.transform.cropBottom > 0
              }
            >
              <PrecisionSlider label="Left" value={clip.transform.cropLeft} min={0} max={0.45} step={0.01} defaultValue={0} onChange={(cropLeft) => onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, cropLeft } }))} />
              <PrecisionSlider label="Right" value={clip.transform.cropRight} min={0} max={0.45} step={0.01} defaultValue={0} onChange={(cropRight) => onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, cropRight } }))} />
              <PrecisionSlider label="Top" value={clip.transform.cropTop} min={0} max={0.45} step={0.01} defaultValue={0} onChange={(cropTop) => onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, cropTop } }))} />
              <PrecisionSlider label="Bottom" value={clip.transform.cropBottom} min={0} max={0.45} step={0.01} defaultValue={0} onChange={(cropBottom) => onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, cropBottom } }))} />
            </CollapsibleSection>

            <CollapsibleSection title="Motion, Speed & Keyframes" defaultOpen={false}>
              <PrecisionSlider
                label="Playback Speed"
                value={clip.speed ?? 1}
                min={0.25}
                max={4}
                step={0.05}
                defaultValue={1}
                unit="×"
                onChange={(speed) => onUpdateClip(clip.id, (c) => ({ ...c, speed }))}
              />

              {/* Clip State: Enable / Reverse / Freeze Frame */}
              <div className="grid grid-cols-3 gap-1 pt-0.5">
                <button
                  type="button"
                  aria-pressed={clip.enabled !== false}
                  onClick={() =>
                    onUpdateClip(clip.id, (c) => ({ ...c, enabled: c.enabled === false ? true : false }))
                  }
                  className={`h-6 rounded-[5px] text-[10px] transition-all cursor-pointer ${
                    clip.enabled !== false
                      ? 'liquid-glass-pill-active text-white font-semibold'
                      : 'bg-[#15181D] text-[#737D88] border border-[#303740] line-through'
                  }`}
                >
                  {clip.enabled !== false ? 'Enabled' : 'Disabled'}
                </button>
                <button
                  type="button"
                  aria-pressed={Boolean(clip.reversed)}
                  onClick={() => onUpdateClip(clip.id, (c) => ({ ...c, reversed: !c.reversed }))}
                  className={`h-6 rounded-[5px] text-[10px] transition-all cursor-pointer ${
                    clip.reversed
                      ? 'liquid-glass-pill-active text-white font-semibold'
                      : 'bg-[#15181D] text-[#AAB1BA] border border-[#303740] hover:text-white'
                  }`}
                >
                  Reverse
                </button>
                {clip.kind !== 'audio' && onFreezeFrame && (
                  <button
                    type="button"
                    onClick={() => onFreezeFrame(clip.id)}
                    title="Insert Freeze / Hold Frame at Playhead"
                    className="h-6 rounded-md text-[10px] border bg-[#15181D] text-[#AAB1BA] border-[#303740] hover:text-white hover:bg-[#272D34] cursor-pointer"
                  >
                    Freeze
                  </button>
                )}
              </div>

              <label className="flex items-center justify-between gap-2 text-[11px] text-[#AAB1BA]">
                <span>Keyframe Easing</span>
                <select
                  value={kfInterp}
                  onChange={(e) => setKfInterp(e.target.value as KeyframeInterpolation)}
                  className="h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[#F0F2F5] text-[10px]"
                >
                  <option value="linear" className="bg-[#1B1F25]">Linear</option>
                  <option value="ease-in" className="bg-[#1B1F25]">Ease In</option>
                  <option value="ease-out" className="bg-[#1B1F25]">Ease Out</option>
                  <option value="ease-in-out" className="bg-[#1B1F25]">Ease In/Out</option>
                  <option value="bezier" className="bg-[#1B1F25]">Cubic Bezier</option>
                  <option value="hold" className="bg-[#1B1F25]">Hold (Step)</option>
                </select>
              </label>

              {/* Copy / Paste Keyframes for primary transform channels */}
              <div className="pt-1 border-t border-[#303740] space-y-1">
                <div className="flex items-center justify-between text-[10px] text-[#737D88]">
                  <span>Keyframe Clipboard</span>
                  {kfClipboard && (
                    <span className="font-mono text-[#AAB1BA]">
                      {kfClipboard.prop} ({kfClipboard.keyframes.length})
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const props: KeyframeableProperty[] = ['positionX', 'positionY', 'scaleX', 'rotation', 'opacity'];
                      const firstAnim = props.find((p) => (clip.keyframes[p]?.length ?? 0) > 0);
                      if (firstAnim) {
                        const copied = copyKeyframesForProperty(clip, firstAnim);
                        if (copied) setKfClipboard(copied);
                      }
                    }}
                    className="h-6 px-2 rounded-md bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10px] text-[#F0F2F5] cursor-pointer"
                  >
                    Copy Keyframes
                  </button>
                  <button
                    type="button"
                    disabled={!kfClipboard}
                    onClick={() => {
                      if (!kfClipboard) return;
                      onUpdateClip(clip.id, (c) => pasteKeyframesAtFrame(c, kfClipboard, localFrame));
                    }}
                    className="h-6 px-2 rounded-md bg-[#20252B] hover:bg-[#272D34] disabled:opacity-35 border border-[#303740] text-[10px] text-[#F0F2F5] cursor-pointer"
                  >
                    Paste at F{localFrame}
                  </button>
                </div>
              </div>
            </CollapsibleSection>

            {/* Contextual Specialized Layer Inspector (Solid, Light, Camera, Guide, Null, Pre-Comp) */}
            {(() => {
              const layerType = resolveClipLayerType(clip);
              if (layerType === 'solid') {
                const sc = clip.solidConfig ?? createDefaultSolidConfig();
                return (
                  <CollapsibleSection title="Solid Layer" defaultOpen={true}>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                      <span>Fill Colour</span>
                      <input
                        type="color"
                        value={sc.color}
                        onChange={(e) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            solidConfig: { ...(c.solidConfig ?? createDefaultSolidConfig()), color: e.target.value },
                          }))
                        }
                        className="w-8 h-6 rounded bg-transparent cursor-pointer"
                      />
                    </div>
                    <label className="flex items-center justify-between text-[10.5px] text-[#AAB1BA] cursor-pointer">
                      <span>Linear Gradient Fill</span>
                      <input
                        type="checkbox"
                        checked={Boolean(sc.gradientEnabled)}
                        onChange={(e) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            solidConfig: { ...(c.solidConfig ?? createDefaultSolidConfig()), gradientEnabled: e.target.checked },
                          }))
                        }
                        className="accent-white cursor-pointer"
                      />
                    </label>
                    {sc.gradientEnabled && (
                      <>
                        <div className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                          <span>Gradient End</span>
                          <input
                            type="color"
                            value={sc.gradientEnd ?? '#0A0C10'}
                            onChange={(e) =>
                              onUpdateClip(clip.id, (c) => ({
                                ...c,
                                solidConfig: { ...(c.solidConfig ?? createDefaultSolidConfig()), gradientEnd: e.target.value },
                              }))
                            }
                            className="w-8 h-6 rounded bg-transparent cursor-pointer"
                          />
                        </div>
                        <PrecisionSlider
                          label="Gradient Angle"
                          value={sc.gradientAngle ?? 180}
                          min={0}
                          max={360}
                          step={1}
                          unit="°"
                          defaultValue={180}
                          onChange={(gradientAngle) =>
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              solidConfig: { ...(c.solidConfig ?? createDefaultSolidConfig()), gradientAngle },
                            }))
                          }
                        />
                      </>
                    )}
                  </CollapsibleSection>
                );
              }
              if (layerType === 'light') {
                const lc = clip.lightConfig ?? createDefaultLightConfig();
                return (
                  <CollapsibleSection title="Composition Light (2D/2.5D)" defaultOpen={true}>
                    <label className="block space-y-1 text-[10px] text-[#AAB1BA]">
                      <span>Light Type</span>
                      <select
                        value={lc.lightType}
                        onChange={(e) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            lightConfig: { ...(c.lightConfig ?? createDefaultLightConfig()), lightType: e.target.value as LightLayerConfig['lightType'] },
                          }))
                        }
                        className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] text-xs text-[#F0F2F5] capitalize"
                      >
                        {(['point', 'spot', 'directional', 'ambient'] as LightLayerConfig['lightType'][]).map((t) => (
                          <option key={t} value={t} className="bg-[#1B1F25] capitalize">{t}</option>
                        ))}
                      </select>
                    </label>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                      <span>Light Colour</span>
                      <input
                        type="color"
                        value={lc.color}
                        onChange={(e) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            lightConfig: { ...(c.lightConfig ?? createDefaultLightConfig()), color: e.target.value },
                          }))
                        }
                        className="w-8 h-6 rounded bg-transparent cursor-pointer"
                      />
                    </div>
                    <PrecisionSlider
                      label="Intensity"
                      value={lc.intensity}
                      min={0}
                      max={3}
                      step={0.05}
                      defaultValue={1}
                      onChange={(intensity) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          lightConfig: { ...(c.lightConfig ?? createDefaultLightConfig()), intensity },
                        }))
                      }
                    />
                    <PrecisionSlider
                      label="Position X"
                      value={lc.x}
                      min={0}
                      max={1}
                      step={0.01}
                      defaultValue={0.5}
                      onChange={(x) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          lightConfig: { ...(c.lightConfig ?? createDefaultLightConfig()), x },
                        }))
                      }
                    />
                    <PrecisionSlider
                      label="Position Y"
                      value={lc.y}
                      min={0}
                      max={1}
                      step={0.01}
                      defaultValue={0.35}
                      onChange={(y) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          lightConfig: { ...(c.lightConfig ?? createDefaultLightConfig()), y },
                        }))
                      }
                    />
                    <PrecisionSlider
                      label="Radius"
                      value={lc.radius}
                      min={0.05}
                      max={1.5}
                      step={0.02}
                      defaultValue={0.45}
                      onChange={(radius) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          lightConfig: { ...(c.lightConfig ?? createDefaultLightConfig()), radius },
                        }))
                      }
                    />
                    {(lc.lightType === 'spot' || lc.lightType === 'directional') && (
                      <PrecisionSlider
                        label="Direction"
                        value={lc.directionDeg ?? 45}
                        min={-180}
                        max={180}
                        step={1}
                        unit="°"
                        defaultValue={45}
                        onChange={(directionDeg) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            lightConfig: { ...(c.lightConfig ?? createDefaultLightConfig()), directionDeg },
                          }))
                        }
                      />
                    )}
                    {lc.lightType === 'spot' && (
                      <PrecisionSlider
                        label="Cone Angle"
                        value={lc.coneAngle ?? 55}
                        min={10}
                        max={160}
                        step={1}
                        unit="°"
                        defaultValue={55}
                        onChange={(coneAngle) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            lightConfig: { ...(c.lightConfig ?? createDefaultLightConfig()), coneAngle },
                          }))
                        }
                      />
                    )}
                    <PrecisionSlider
                      label="Falloff"
                      value={lc.falloff}
                      min={0.2}
                      max={4}
                      step={0.05}
                      defaultValue={1.6}
                      onChange={(falloff) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          lightConfig: { ...(c.lightConfig ?? createDefaultLightConfig()), falloff },
                        }))
                      }
                    />
                  </CollapsibleSection>
                );
              }
              if (layerType === 'camera') {
                const cc = clip.cameraConfig ?? createDefaultCameraConfig();
                return (
                  <CollapsibleSection title="Virtual Camera Lens (2D/2.5D)" defaultOpen={true}>
                    <PrecisionSlider
                      label="Lens Zoom"
                      value={cc.zoom}
                      min={0.25}
                      max={4}
                      step={0.02}
                      unit="×"
                      defaultValue={1}
                      onChange={(zoom) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          cameraConfig: { ...(c.cameraConfig ?? createDefaultCameraConfig()), zoom },
                        }))
                      }
                    />
                    <PrecisionSlider
                      label="Pan X"
                      value={cc.panX}
                      min={-1}
                      max={1}
                      step={0.01}
                      defaultValue={0}
                      onChange={(panX) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          cameraConfig: { ...(c.cameraConfig ?? createDefaultCameraConfig()), panX },
                        }))
                      }
                    />
                    <PrecisionSlider
                      label="Pan Y"
                      value={cc.panY}
                      min={-1}
                      max={1}
                      step={0.01}
                      defaultValue={0}
                      onChange={(panY) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          cameraConfig: { ...(c.cameraConfig ?? createDefaultCameraConfig()), panY },
                        }))
                      }
                    />
                    <PrecisionSlider
                      label="Roll Rotation"
                      value={cc.rotationDeg}
                      min={-180}
                      max={180}
                      step={0.5}
                      unit="°"
                      defaultValue={0}
                      onChange={(rotationDeg) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          cameraConfig: { ...(c.cameraConfig ?? createDefaultCameraConfig()), rotationDeg },
                        }))
                      }
                    />
                    <label className="flex items-center justify-between text-[10.5px] text-[#AAB1BA] cursor-pointer">
                      <span>Depth of Field Blur</span>
                      <input
                        type="checkbox"
                        checked={Boolean(cc.dofEnabled)}
                        onChange={(e) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            cameraConfig: { ...(c.cameraConfig ?? createDefaultCameraConfig()), dofEnabled: e.target.checked },
                          }))
                        }
                        className="accent-white cursor-pointer"
                      />
                    </label>
                    {cc.dofEnabled && (
                      <>
                        <PrecisionSlider
                          label="DOF Blur"
                          value={cc.dofBlurPx}
                          min={0}
                          max={24}
                          step={0.5}
                          unit="px"
                          defaultValue={6}
                          onChange={(dofBlurPx) =>
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              cameraConfig: { ...(c.cameraConfig ?? createDefaultCameraConfig()), dofBlurPx },
                            }))
                          }
                        />
                        <PrecisionSlider
                          label="Focus Plane Y"
                          value={cc.dofFocusY}
                          min={0}
                          max={1}
                          step={0.01}
                          defaultValue={0.5}
                          onChange={(dofFocusY) =>
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              cameraConfig: { ...(c.cameraConfig ?? createDefaultCameraConfig()), dofFocusY },
                            }))
                          }
                        />
                        <PrecisionSlider
                          label="Aperture Band"
                          value={cc.dofAperture}
                          min={0.05}
                          max={0.8}
                          step={0.02}
                          defaultValue={0.28}
                          onChange={(dofAperture) =>
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              cameraConfig: { ...(c.cameraConfig ?? createDefaultCameraConfig()), dofAperture },
                            }))
                          }
                        />
                      </>
                    )}
                    <PrecisionSlider
                      label="Lens Vignette"
                      value={cc.vignetteAmount}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0.15}
                      onChange={(vignetteAmount) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          cameraConfig: { ...(c.cameraConfig ?? createDefaultCameraConfig()), vignetteAmount },
                        }))
                      }
                    />
                  </CollapsibleSection>
                );
              }
              if (layerType === 'guide') {
                const gc = clip.guideConfig ?? createDefaultGuideConfig();
                return (
                  <CollapsibleSection title="Guide Layer (Preview-Only · Skipped on Export)" defaultOpen={true}>
                    <label className="block space-y-1 text-[10px] text-[#AAB1BA]">
                      <span>Guide Overlay Style</span>
                      <select
                        value={gc.style}
                        onChange={(e) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            guideConfig: { ...(c.guideConfig ?? createDefaultGuideConfig()), style: e.target.value as GuideLayerConfig['style'] },
                          }))
                        }
                        className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] text-xs text-[#F0F2F5]"
                      >
                        <option value="rule-of-thirds" className="bg-[#1B1F25]">Rule of Thirds</option>
                        <option value="golden-ratio" className="bg-[#1B1F25]">Golden Ratio</option>
                        <option value="safe-zones" className="bg-[#1B1F25]">Title & Action Safe</option>
                        <option value="crosshair" className="bg-[#1B1F25]">Center Crosshair</option>
                        <option value="grid" className="bg-[#1B1F25]">Composition Grid</option>
                        <option value="custom-rect" className="bg-[#1B1F25]">Framing Reference Box</option>
                      </select>
                    </label>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                      <span>Guide Colour</span>
                      <input
                        type="color"
                        value={gc.color}
                        onChange={(e) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            guideConfig: { ...(c.guideConfig ?? createDefaultGuideConfig()), color: e.target.value },
                          }))
                        }
                        className="w-8 h-6 rounded bg-transparent cursor-pointer"
                      />
                    </div>
                    <PrecisionSlider
                      label="Guide Opacity"
                      value={gc.opacity}
                      min={0.05}
                      max={1}
                      step={0.05}
                      defaultValue={0.65}
                      onChange={(opacity) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          guideConfig: { ...(c.guideConfig ?? createDefaultGuideConfig()), opacity },
                        }))
                      }
                    />
                  </CollapsibleSection>
                );
              }
              if (layerType === 'null') {
                return (
                  <CollapsibleSection title="Null Object Controller" defaultOpen={true}>
                    <p className="text-[10.5px] text-[#A8AFB8] leading-relaxed">
                      Non-rendering transform controller. Parent other layers to this Null Object to drive synchronized position, scale, rotation, and opacity animations.
                    </p>
                  </CollapsibleSection>
                );
              }
              if (layerType === 'precomp') {
                const nestedCount = clip.precompData?.clips.length ?? 0;
                return (
                  <CollapsibleSection title="Pre-Composition" defaultOpen={true}>
                    <div className="flex items-center justify-between text-[10.5px] text-[#CBD2DC]">
                      <span>Nested Layers: {nestedCount}</span>
                      {onCommitProject && (
                        <button
                          type="button"
                          onClick={() => onCommitProject((prev) => unprecomposeLayerInProject(prev, clip.id))}
                          className="h-6 px-2 rounded bg-[#272D34] border border-[#38404B] text-[10px] text-white hover:bg-[#303740] cursor-pointer"
                        >
                          Un-Precompose
                        </button>
                      )}
                    </div>
                  </CollapsibleSection>
                );
              }
              return null;
            })()}

            <CollapsibleSection title="Compositing, Mattes & Hierarchy" defaultOpen={false}>
              <label className="block space-y-1 text-[10px] text-[#AAB1BA]">
                <span>Blend Mode</span>
                <select
                  value={clip.blendMode}
                  onChange={(e) => onUpdateClip(clip.id, (c) => ({ ...c, blendMode: e.target.value as BlendMode }))}
                  className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] text-xs text-[#F0F2F5] capitalize"
                >
                  {BLEND_MODES.map((bm) => (
                    <option key={bm} value={bm} className="bg-[#1B1F25] capitalize">
                      {bm.replace('-', ' ')}
                    </option>
                  ))}
                </select>
              </label>

              {/* Parent-Child Transform Hierarchy */}
              {allClips.length > 1 && clip.kind !== 'audio' && (
                <label className="block space-y-1 text-[10px] text-[#AAB1BA]">
                  <span>Parent Layer (Supports Null Objects)</span>
                  <select
                    value={clip.parentClipId ?? ''}
                    onChange={(e) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        parentClipId: e.target.value || null,
                      }))
                    }
                    className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] text-xs text-[#F0F2F5]"
                  >
                    <option value="" className="bg-[#1B1F25]">None (Root Layer)</option>
                    {allClips
                      .filter((other) => other.id !== clip.id && other.kind !== 'audio')
                      .map((other) => (
                        <option key={other.id} value={other.id} className="bg-[#1B1F25]">
                          {other.name} ({LAYER_TYPE_META[resolveClipLayerType(other)].shortLabel})
                        </option>
                      ))}
                  </select>
                </label>
              )}

              {/* Track Matte Mode & Source */}
              {allClips.length > 1 && clip.kind !== 'audio' && (
                <div className="space-y-1.5 pt-1 border-t border-[#2A3038]">
                  <label className="block space-y-1 text-[10px] text-[#AAB1BA]">
                    <span>Track Matte</span>
                    <select
                      value={clip.trackMatte?.mode ?? 'none'}
                      onChange={(e) => {
                        const mode = e.target.value as TrackMatteMode;
                        const defaultSrc =
                          clip.trackMatte?.sourceLayerId ??
                          allClips.find((other) => other.id !== clip.id && other.kind !== 'audio')?.id ??
                          null;
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          trackMatte: mode === 'none' ? undefined : { mode, sourceLayerId: defaultSrc },
                        }));
                      }}
                      className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] text-xs text-[#F0F2F5]"
                    >
                      <option value="none" className="bg-[#1B1F25]">None</option>
                      <option value="alpha" className="bg-[#1B1F25]">Alpha Matte</option>
                      <option value="alpha-inverted" className="bg-[#1B1F25]">Alpha Inverted Matte</option>
                      <option value="luma" className="bg-[#1B1F25]">Luma Matte</option>
                      <option value="luma-inverted" className="bg-[#1B1F25]">Luma Inverted Matte</option>
                    </select>
                  </label>
                  {clip.trackMatte && clip.trackMatte.mode !== 'none' && (
                    <label className="block space-y-1 text-[10px] text-[#AAB1BA]">
                      <span>Matte Source Layer</span>
                      <select
                        value={clip.trackMatte.sourceLayerId ?? ''}
                        onChange={(e) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            trackMatte: {
                              mode: c.trackMatte?.mode ?? 'alpha',
                              sourceLayerId: e.target.value || null,
                            },
                          }))
                        }
                        className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] text-xs text-[#F0F2F5]"
                      >
                        <option value="" className="bg-[#1B1F25]">Select Matte Layer...</option>
                        {allClips
                          .filter((other) => other.id !== clip.id && other.kind !== 'audio')
                          .map((other) => (
                            <option key={other.id} value={other.id} className="bg-[#1B1F25]">
                              {other.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                </div>
              )}

              {/* Shared Motion-Tracking Attachment */}
              {allClips.length > 1 && clip.kind !== 'audio' && (
                <label className="block space-y-1 text-[10px] text-[#AAB1BA] pt-1 border-t border-[#2A3038]">
                  <span>Follow Tracked Mask From Layer</span>
                  <select
                    value={clip.attachedTrackSourceId ?? ''}
                    onChange={(e) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        attachedTrackSourceId: e.target.value || null,
                      }))
                    }
                    className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] text-xs text-[#F0F2F5]"
                  >
                    <option value="" className="bg-[#1B1F25]">None (Independent)</option>
                    {allClips
                      .filter((other) => other.id !== clip.id && (other.masks?.length ?? 0) > 0)
                      .map((other) => (
                        <option key={other.id} value={other.id} className="bg-[#1B1F25]">
                          {other.name} (Tracked Mask)
                        </option>
                      ))}
                  </select>
                </label>
              )}

              {/* Per-Layer Velocity Motion Blur */}
              {clip.kind !== 'audio' && (
                <div className="space-y-1.5 pt-1 border-t border-[#2A3038]">
                  <label className="flex items-center justify-between text-[11px] text-[#AAB1BA] cursor-pointer">
                    <span>Layer Motion Blur</span>
                    <input
                      type="checkbox"
                      checked={Boolean(clip.motionBlurEnabled)}
                      onChange={(e) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          motionBlurEnabled: e.target.checked,
                          motionBlurShutterAngle: c.motionBlurShutterAngle ?? 180,
                        }))
                      }
                      className="accent-white cursor-pointer"
                    />
                  </label>
                  {clip.motionBlurEnabled && (
                    <PrecisionSlider
                      label="Shutter Angle"
                      value={clip.motionBlurShutterAngle ?? 180}
                      min={15}
                      max={360}
                      step={5}
                      unit="°"
                      defaultValue={180}
                      onChange={(motionBlurShutterAngle) =>
                        onUpdateClip(clip.id, (c) => ({ ...c, motionBlurShutterAngle }))
                      }
                    />
                  )}
                </div>
              )}

              {/* Adjustment Layer Mode */}
              {clip.kind !== 'audio' && (
                <label className="flex items-center justify-between text-[11px] text-[#AAB1BA] pt-1 border-t border-[#2A3038] cursor-pointer">
                  <span>Adjustment Layer (Applies FX to Lower Layers)</span>
                  <input
                    type="checkbox"
                    checked={Boolean(clip.isAdjustmentLayer)}
                    onChange={(e) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        isAdjustmentLayer: e.target.checked,
                        layerType: e.target.checked ? 'adjustment' : c.layerType === 'adjustment' ? 'media' : c.layerType,
                      }))
                    }
                    className="accent-white cursor-pointer"
                  />
                </label>
              )}

              {/* Layer Markers */}
              {onCommitProject && (
                <div className="space-y-1.5 pt-1 border-t border-[#2A3038]">
                  <div className="flex items-center justify-between text-[10px] text-[#AAB1BA]">
                    <span>Layer Markers (Local F{localFrame})</span>
                    <span className="font-mono">{clip.layerMarkers?.length ?? 0}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={layerMarkerDraft}
                      onChange={(e) => setLayerMarkerDraft(e.target.value)}
                      placeholder="Marker note..."
                      className="flex-1 h-6 px-2 rounded bg-[#15181D] border border-[#303740] text-[10.5px] text-[#F0F2F5] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const label = layerMarkerDraft.trim() || `Cue F${localFrame}`;
                        onCommitProject((prev) => addLayerMarkerInProject(prev, clip.id, localFrame, label));
                        setLayerMarkerDraft('');
                      }}
                      className="h-6 px-2 rounded bg-[#272D34] border border-[#38404B] text-[10px] text-white cursor-pointer"
                    >
                      + Add
                    </button>
                  </div>
                  {(clip.layerMarkers?.length ?? 0) > 0 && (
                    <div className="space-y-0.5 max-h-24 overflow-y-auto">
                      {(clip.layerMarkers ?? []).map((mk) => (
                        <div
                          key={mk.id}
                          className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded bg-[#15181D] text-[10px] text-[#D8DDE4]"
                        >
                          <button
                            type="button"
                            onClick={() => onSeekClipLocalFrame?.(mk.frame)}
                            className="truncate text-left hover:text-white cursor-pointer"
                          >
                            <span className="font-mono text-[#9BB4CE] mr-1">F{mk.frame}</span>
                            {mk.label}
                          </button>
                          <button
                            type="button"
                            onClick={() => onCommitProject((prev) => removeLayerMarkerInProject(prev, clip.id, mk.id))}
                            className="text-[#8A93A0] hover:text-rose-300 cursor-pointer"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </CollapsibleSection>

            {/* Contextual Professional Transitions Inspector (only renders controls relevant to the selected transition) */}
            {clip.kind !== 'audio' && (() => {
              const activeTrans = transitionEdge === 'in' ? clip.transitionIn : clip.transitionOut;
              const def = activeTrans.type !== 'none' ? getTransitionDefinition(activeTrans.type) : undefined;
              const controls = def?.controls ?? [];
              const handleInfo = clampTransitionDurationForHandles(clip, transitionEdge, activeTrans.durationFrames);

              const patchTrans = (patch: Partial<TransitionConfig>) => {
                onUpdateClip(clip.id, (c) => {
                  const current = transitionEdge === 'in' ? c.transitionIn : c.transitionOut;
                  const next = { ...current, ...patch };
                  if (patch.durationFrames !== undefined) {
                    next.durationFrames = clampTransitionDurationForHandles(c, transitionEdge, patch.durationFrames).durationFrames;
                  }
                  return transitionEdge === 'in' ? { ...c, transitionIn: next } : { ...c, transitionOut: next };
                });
              };

              return (
                <CollapsibleSection
                  title="Transitions Inspector"
                  defaultOpen={clip.transitionIn.type !== 'none' || clip.transitionOut.type !== 'none'}
                  rightSlot={
                    <span className="text-[9px] font-mono text-[#737D88]">
                      {clip.transitionIn.type !== 'none' ? 'IN' : ''}
                      {clip.transitionIn.type !== 'none' && clip.transitionOut.type !== 'none' ? '·' : ''}
                      {clip.transitionOut.type !== 'none' ? 'OUT' : ''}
                    </span>
                  }
                >
                  <div className="grid grid-cols-2 gap-1">
                    {(['in', 'out'] as const).map((edge) => {
                      const cfg = edge === 'in' ? clip.transitionIn : clip.transitionOut;
                      return (
                        <button
                          key={edge}
                          type="button"
                          onClick={() => setTransitionEdge(edge)}
                          className={`h-6 rounded-[5px] text-[10px] transition-all cursor-pointer ${
                            transitionEdge === edge
                              ? 'liquid-glass-pill-active text-white font-semibold'
                              : 'bg-[#15181D] text-[#AAB1BA] border border-[#303740] hover:text-white'
                          }`}
                        >
                          {edge === 'in' ? 'In' : 'Out'} · {cfg.type === 'none' ? 'None' : `${cfg.durationFrames}f`}
                        </button>
                      );
                    })}
                  </div>

                  <label className="block space-y-1 text-[10px] text-[#AAB1BA]">
                    <span>{transitionEdge === 'in' ? 'Incoming' : 'Outgoing'} Transition</span>
                    <select
                      data-testid="inspector-transition-select"
                      value={activeTrans.type}
                      onChange={(e) => {
                        const nextType = e.target.value as TransitionType;
                        if (nextType === 'none') {
                          patchTrans({ type: 'none' });
                        } else {
                          const fresh = createTransitionConfig(nextType);
                          const clamped = clampTransitionDurationForHandles(clip, transitionEdge, fresh.durationFrames);
                          patchTrans({ ...fresh, durationFrames: clamped.durationFrames });
                        }
                      }}
                      className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] text-[11px] text-[#F0F2F5]"
                    >
                      <option value="none" className="bg-[#1B1F25]">None</option>
                      {TRANSITION_CATEGORIES.map((cat) => (
                        <optgroup key={cat} label={cat} className="bg-[#1B1F25] text-[#AAB1BA]">
                          {TRANSITION_CATALOG.filter((t) => t.category === cat).map((t) => (
                            <option key={t.type} value={t.type} className="bg-[#1B1F25] text-[#F0F2F5]">
                              {t.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>

                  {def && (
                    <div className="space-y-2 pt-1 border-t border-[#303740]">
                      <div className="flex items-center justify-between text-[10px] text-[#737D88]">
                        <span>{def.category} · {def.desc}</span>
                      </div>

                      {controls.includes('duration') && (
                        <PrecisionSlider
                          label="Duration"
                          value={activeTrans.durationFrames}
                          min={2}
                          max={Math.max(6, handleInfo.maxAllowed)}
                          step={1}
                          defaultValue={def.defaultDurationFrames}
                          unit="f"
                          onChange={(durationFrames) => patchTrans({ durationFrames })}
                        />
                      )}

                      <div className="space-y-1">
                        <span className="text-[10px] text-[#AAB1BA]">Cut Alignment</span>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              { id: 'start-at-cut', label: 'Start' },
                              { id: 'center-on-cut', label: 'Center' },
                              { id: 'end-at-cut', label: 'End' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => patchTrans({ alignment: opt.id })}
                              className={`h-6 rounded-[5px] text-[10px] cursor-pointer transition-all ${
                                (activeTrans.alignment ?? (transitionEdge === 'in' ? 'start-at-cut' : 'end-at-cut')) === opt.id
                                  ? 'liquid-glass-pill-active text-white font-semibold'
                                  : 'bg-[#15181D] text-[#AAB1BA] border border-[#303740] hover:text-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {controls.includes('direction') && (
                        <div className="space-y-1">
                          <span className="text-[10px] text-[#AAB1BA]">Direction</span>
                          <div className="grid grid-cols-4 gap-1">
                            {TRANSITION_DIRECTIONS.map((dir) => (
                              <button
                                key={dir}
                                type="button"
                                onClick={() => patchTrans({ direction: dir })}
                                className={`h-6 rounded-[5px] text-[10px] capitalize cursor-pointer transition-all ${
                                  (activeTrans.direction ?? def.defaultDirection ?? 'left') === dir
                                    ? 'liquid-glass-pill-active text-white font-semibold'
                                    : 'bg-[#15181D] text-[#AAB1BA] border border-[#303740] hover:text-white'
                                }`}
                              >
                                {dir}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {controls.includes('angle') && (
                        <PrecisionSlider
                          label="Angle"
                          value={activeTrans.angle}
                          min={0}
                          max={360}
                          step={1}
                          defaultValue={0}
                          unit="°"
                          onChange={(angle) => patchTrans({ angle })}
                        />
                      )}

                      {controls.includes('feather') && (
                        <PrecisionSlider
                          label="Edge Feather"
                          value={activeTrans.feather}
                          min={0}
                          max={0.5}
                          step={0.01}
                          defaultValue={0.08}
                          onChange={(feather) => patchTrans({ feather })}
                        />
                      )}

                      {controls.includes('intensity') && (
                        <PrecisionSlider
                          label="Intensity"
                          value={activeTrans.intensity ?? 1}
                          min={0.1}
                          max={2}
                          step={0.05}
                          defaultValue={1}
                          onChange={(intensity) => patchTrans({ intensity })}
                        />
                      )}

                      {controls.includes('speed') && (
                        <PrecisionSlider
                          label="Speed / Velocity"
                          value={activeTrans.speed ?? 1}
                          min={0.25}
                          max={3}
                          step={0.05}
                          defaultValue={1}
                          unit="×"
                          onChange={(speed) => patchTrans({ speed })}
                        />
                      )}

                      {controls.includes('scale') && (
                        <PrecisionSlider
                          label="Scale Factor"
                          value={activeTrans.scale ?? 1}
                          min={0.2}
                          max={3}
                          step={0.05}
                          defaultValue={1}
                          unit="×"
                          onChange={(scale) => patchTrans({ scale })}
                        />
                      )}

                      {controls.includes('rotation') && (
                        <PrecisionSlider
                          label="Rotation"
                          value={activeTrans.rotation ?? 0}
                          min={-360}
                          max={360}
                          step={5}
                          defaultValue={0}
                          unit="°"
                          onChange={(rotation) => patchTrans({ rotation })}
                        />
                      )}

                      {controls.includes('position') && (
                        <>
                          <PrecisionSlider
                            label="Focal X"
                            value={activeTrans.positionX ?? 0.5}
                            min={0}
                            max={1}
                            step={0.02}
                            defaultValue={0.5}
                            onChange={(positionX) => patchTrans({ positionX })}
                          />
                          <PrecisionSlider
                            label="Focal Y"
                            value={activeTrans.positionY ?? 0.5}
                            min={0}
                            max={1}
                            step={0.02}
                            defaultValue={0.5}
                            onChange={(positionY) => patchTrans({ positionY })}
                          />
                        </>
                      )}

                      {controls.includes('blur') && (
                        <PrecisionSlider
                          label="Motion / Optical Blur"
                          value={activeTrans.blur ?? 6}
                          min={0}
                          max={24}
                          step={0.5}
                          defaultValue={6}
                          unit="px"
                          onChange={(blur) => patchTrans({ blur })}
                        />
                      )}

                      {controls.includes('opacity') && (
                        <PrecisionSlider
                          label="Opacity"
                          value={activeTrans.opacity ?? 1}
                          min={0.1}
                          max={1}
                          step={0.02}
                          defaultValue={1}
                          onChange={(opacity) => patchTrans({ opacity })}
                        />
                      )}

                      {controls.includes('color') && (
                        <label className="flex items-center justify-between text-[11px] text-[#AAB1BA]">
                          <span>Tint / Dip Colour</span>
                          <input
                            type="color"
                            value={activeTrans.dipColor || def.defaultColor || '#000000'}
                            onChange={(e) => patchTrans({ dipColor: e.target.value })}
                            className="w-7 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
                          />
                        </label>
                      )}

                      {controls.includes('mask') && (
                        <label className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                          <span>Mask Shape</span>
                          <select
                            value={activeTrans.maskShape ?? 'circle'}
                            onChange={(e) => patchTrans({ maskShape: e.target.value as TransitionConfig['maskShape'] })}
                            className="h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[#F0F2F5] text-[10px] capitalize"
                          >
                            {TRANSITION_MASK_SHAPES.map((ms) => (
                              <option key={ms} value={ms} className="bg-[#1B1F25] capitalize">
                                {ms}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      {controls.includes('easing') && (
                        <label className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                          <span>Curve / Easing</span>
                          <select
                            value={activeTrans.easing ?? 'ease-in-out'}
                            onChange={(e) => patchTrans({ easing: e.target.value as TransitionEasing })}
                            className="h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[#F0F2F5] text-[10px]"
                          >
                            {TRANSITION_EASINGS.map((ez) => (
                              <option key={ez} value={ez} className="bg-[#1B1F25]">
                                {ez}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      <div className="pt-1 border-t border-[#303740] flex items-center gap-1.5">
                        {onSaveTransitionPreset && !savingTransPreset && (
                          <button
                            type="button"
                            onClick={() => {
                              setTransitionPresetDraft(`${def.label} Custom`);
                              setSavingTransPreset(true);
                            }}
                            className="flex-1 h-6 px-2 rounded-md bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[10px] text-[#F0F2F5] flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <BookmarkPlus className="w-3 h-3" />
                            <span>Save Preset</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => patchTrans({ type: 'none' })}
                          className="h-6 px-2.5 rounded-md bg-[#20252B] hover:bg-red-500/20 border border-[#303740] text-[10px] text-[#AAB1BA] hover:text-red-200 cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>

                      {savingTransPreset && onSaveTransitionPreset && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const name = transitionPresetDraft.trim();
                            if (!name) return;
                            onSaveTransitionPreset({
                              id: `tr-preset-${Date.now().toString(36)}`,
                              name,
                              config: { ...activeTrans },
                              createdAt: Date.now(),
                            });
                            setSavingTransPreset(false);
                          }}
                          className="flex items-center gap-1"
                        >
                          <input
                            type="text"
                            value={transitionPresetDraft}
                            onChange={(e) => setTransitionPresetDraft(e.target.value)}
                            placeholder="Preset name..."
                            className="flex-1 h-6 px-2 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5]"
                          />
                          <button
                            type="submit"
                            className="h-6 px-2.5 rounded-[5px] graphite-btn-active text-[10px] font-semibold cursor-pointer"
                          >
                            Save
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </CollapsibleSection>
              );
            })()}
          </div>
        )}

        {/* ================= COLOR GRADING TAB ================= */}
        {effectiveTab === 'color' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <label className="flex items-center gap-2 text-[11px] text-[#F0F2F5] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clip.grading.enabled}
                  onChange={(e) => patchGrading({ enabled: e.target.checked })}
                  className="accent-white"
                />
                <span>Grade Enabled</span>
              </label>
              <button
                type="button"
                onClick={() => onUpdateClip(clip.id, (c) => ({ ...c, grading: createDefaultGrading() }))}
                className="text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Grade</span>
              </button>
            </div>

            <LiquidGlassSegmentedControl
              options={COLOR_SUB_TABS}
              value={colorSubTab}
              onChange={setColorSubTab}
              ariaLabel="Colour grading subsections"
              size="xs"
            />

            {colorSubTab === 'primary' && (
              <div className="space-y-2">
                <CollapsibleSection title="Tone & Exposure" defaultOpen={true}>
                  <PrecisionSlider
                    label="Exposure"
                    value={clip.grading.exposure}
                    min={-4}
                    max={4}
                    step={0.05}
                    defaultValue={0}
                    unit="EV"
                    onChange={(exposure) => patchGrading({ exposure })}
                    keyframeActive={hasKfAtPlayhead('exposure')}
                    onToggleKeyframe={() => toggleKf('exposure', clip.grading.exposure)}
                  />
                  <PrecisionSlider label="Contrast" value={clip.grading.contrast} min={0} max={2} step={0.02} defaultValue={1} onChange={(contrast) => patchGrading({ contrast })} />
                  <PrecisionSlider label="Pivot" value={clip.grading.pivot} min={0.05} max={0.95} step={0.01} defaultValue={0.435} onChange={(pivot) => patchGrading({ pivot })} />
                  <PrecisionSlider label="Lift" value={clip.grading.lift} min={-0.5} max={0.5} step={0.01} defaultValue={0} onChange={(lift) => patchGrading({ lift })} />
                  <PrecisionSlider label="Gamma" value={clip.grading.gamma} min={0.2} max={2.5} step={0.02} defaultValue={1} onChange={(gamma) => patchGrading({ gamma })} />
                  <PrecisionSlider label="Gain" value={clip.grading.gain} min={0} max={2.5} step={0.02} defaultValue={1} onChange={(gain) => patchGrading({ gain })} />
                  <PrecisionSlider label="Offset" value={clip.grading.offset} min={-0.5} max={0.5} step={0.01} defaultValue={0} onChange={(offset) => patchGrading({ offset })} />
                </CollapsibleSection>

                <CollapsibleSection title="Dynamic Range" defaultOpen={false}>
                  <PrecisionSlider label="Highlights" value={clip.grading.highlights} min={-1} max={1} step={0.02} defaultValue={0} onChange={(highlights) => patchGrading({ highlights })} />
                  <PrecisionSlider label="Shadows" value={clip.grading.shadows} min={-1} max={1} step={0.02} defaultValue={0} onChange={(shadows) => patchGrading({ shadows })} />
                  <PrecisionSlider label="Whites" value={clip.grading.whites} min={-1} max={1} step={0.02} defaultValue={0} onChange={(whites) => patchGrading({ whites })} />
                  <PrecisionSlider label="Blacks" value={clip.grading.blacks} min={-1} max={1} step={0.02} defaultValue={0} onChange={(blacks) => patchGrading({ blacks })} />
                </CollapsibleSection>

                <CollapsibleSection title="Colour & White Balance" defaultOpen={true}>
                  <PrecisionSlider
                    label="Saturation"
                    value={clip.grading.saturation}
                    min={0}
                    max={2.5}
                    step={0.02}
                    defaultValue={1}
                    onChange={(saturation) => patchGrading({ saturation })}
                    keyframeActive={hasKfAtPlayhead('saturation')}
                    onToggleKeyframe={() => toggleKf('saturation', clip.grading.saturation)}
                  />
                  <PrecisionSlider label="Vibrance" value={clip.grading.vibrance} min={-1} max={1} step={0.02} defaultValue={0} onChange={(vibrance) => patchGrading({ vibrance })} />
                  <PrecisionSlider label="Temperature" value={clip.grading.temperature} min={-100} max={100} step={1} defaultValue={0} onChange={(temperature) => patchGrading({ temperature })} />
                  <PrecisionSlider label="Tint" value={clip.grading.tint} min={-100} max={100} step={1} defaultValue={0} onChange={(tint) => patchGrading({ tint })} />
                </CollapsibleSection>
              </div>
            )}

            {colorSubTab === 'wheels' && (
              <ColorWheels wheels={clip.grading.wheels} onChange={(wheels) => patchGrading({ wheels })} />
            )}

            {colorSubTab === 'curves' && (
              <CurvesEditor curves={clip.grading.curves} onChange={(curves) => patchGrading({ curves })} />
            )}

            {colorSubTab === 'secondary' && (
              <div className="space-y-2">
                <CollapsibleSection title="RGB Channels" defaultOpen={true}>
                  <PrecisionSlider label="Red Channel" value={clip.grading.redGain} min={0} max={2} step={0.02} defaultValue={1} onChange={(redGain) => patchGrading({ redGain })} />
                  <PrecisionSlider label="Green Channel" value={clip.grading.greenGain} min={0} max={2} step={0.02} defaultValue={1} onChange={(greenGain) => patchGrading({ greenGain })} />
                  <PrecisionSlider label="Blue Channel" value={clip.grading.blueGain} min={0} max={2} step={0.02} defaultValue={1} onChange={(blueGain) => patchGrading({ blueGain })} />
                </CollapsibleSection>

                <CollapsibleSection title="Levels" defaultOpen={false}>
                  <PrecisionSlider label="Input Black" value={clip.grading.levels.inBlack} min={0} max={0.9} step={0.01} defaultValue={0} onChange={(inBlack) => patchGrading({ levels: { ...clip.grading.levels, inBlack } })} />
                  <PrecisionSlider label="Input Gamma" value={clip.grading.levels.inGamma} min={0.2} max={3} step={0.02} defaultValue={1} onChange={(inGamma) => patchGrading({ levels: { ...clip.grading.levels, inGamma } })} />
                  <PrecisionSlider label="Input White" value={clip.grading.levels.inWhite} min={0.1} max={1} step={0.01} defaultValue={1} onChange={(inWhite) => patchGrading({ levels: { ...clip.grading.levels, inWhite } })} />
                </CollapsibleSection>

                <CollapsibleSection
                  title="HSL Secondary Qualifier"
                  defaultOpen={true}
                  rightSlot={
                    <input
                      type="checkbox"
                      aria-label="Enable HSL Secondary Qualifier"
                      checked={clip.grading.qualifier.enabled}
                      onChange={(e) =>
                        patchGrading({ qualifier: { ...clip.grading.qualifier, enabled: e.target.checked } })
                      }
                      className="accent-white"
                    />
                  }
                >
                  <PrecisionSlider label="Hue Center" value={clip.grading.qualifier.hueCenter} min={0} max={360} step={1} defaultValue={35} unit="°" onChange={(hueCenter) => patchGrading({ qualifier: { ...clip.grading.qualifier, hueCenter } })} />
                  <PrecisionSlider label="Hue Range" value={clip.grading.qualifier.hueWidth} min={5} max={180} step={1} defaultValue={40} unit="°" onChange={(hueWidth) => patchGrading({ qualifier: { ...clip.grading.qualifier, hueWidth } })} />
                  <PrecisionSlider label="Hue Shift" value={clip.grading.qualifier.hueShift} min={-180} max={180} step={1} defaultValue={0} unit="°" onChange={(hueShift) => patchGrading({ qualifier: { ...clip.grading.qualifier, hueShift } })} />
                  <PrecisionSlider label="Sat Shift" value={clip.grading.qualifier.satShift} min={-1} max={1} step={0.02} defaultValue={0} onChange={(satShift) => patchGrading({ qualifier: { ...clip.grading.qualifier, satShift } })} />
                  <PrecisionSlider label="Luma Shift" value={clip.grading.qualifier.lumShift} min={-1} max={1} step={0.02} defaultValue={0} onChange={(lumShift) => patchGrading({ qualifier: { ...clip.grading.qualifier, lumShift } })} />
                </CollapsibleSection>
              </div>
            )}

            {colorSubTab === 'luts' && (
              <div className="space-y-2">
                {clip.grading.luts.length === 0 ? (
                  <p className="text-[11px] text-[#737D88] p-3 rounded-md bg-[#15181D] border border-[#303740]">
                    No 3D LUTs stacked on this clip. Pick from built-in or .cube LUTs in the Left Browser.
                  </p>
                ) : (
                  clip.grading.luts.map((lut) => (
                    <div key={lut.id} className="rounded-md bg-[#15181D] border border-[#303740] p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[#F0F2F5] truncate">{lut.name}</span>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              patchGrading({
                                luts: clip.grading.luts.map((l) => (l.id === lut.id ? { ...l, enabled: !l.enabled } : l)),
                              })
                            }
                            aria-label={`Toggle ${lut.name}`}
                            className="w-6 h-6 rounded flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer"
                          >
                            {lut.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 text-[#737D88]" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => patchGrading({ luts: clip.grading.luts.filter((l) => l.id !== lut.id) })}
                            aria-label={`Remove ${lut.name}`}
                            className="w-6 h-6 rounded flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <PrecisionSlider
                        label="Intensity"
                        value={lut.intensity}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0.85}
                        onChange={(intensity) =>
                          patchGrading({
                            luts: clip.grading.luts.map((l) => (l.id === lut.id ? { ...l, intensity } : l)),
                          })
                        }
                      />
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-[#AAB1BA]">Interpolation</span>
                        <div className="flex gap-1">
                          {(['tetrahedral', 'trilinear'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() =>
                                patchGrading({
                                  luts: clip.grading.luts.map((l) => (l.id === lut.id ? { ...l, interpolation: mode } : l)),
                                })
                              }
                              className={`px-2 py-0.5 rounded-[5px] capitalize cursor-pointer transition-all ${
                                lut.interpolation === mode ? 'liquid-glass-pill-active text-white font-semibold' : 'bg-[#0C0D10] border border-[#303740] text-[#AAB1BA] hover:text-white'
                              }`}
                            >
                              {mode}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {/* ================= EFFECTS, CHROMA KEY & MASKING TAB ================= */}
        {effectiveTab === 'effects' && (
          <div className="space-y-2.5">
            {/* Compact Applied Effects Stack — Click any row to inspect ONLY that selected effect */}
            <CollapsibleSection
              title={`Applied Effects (${clip.effects.length})`}
              defaultOpen={true}
              rightSlot={
                clip.effects.length > 0 ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const anyOn = clip.effects.some((e) => e.enabled);
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          effects: c.effects.map((e) => ({ ...e, enabled: !anyOn })),
                        }));
                      }}
                      title="Before / After Toggle (Bypass All Effects on Clip)"
                      className="h-5 px-1.5 rounded-md bg-[#20252B] border border-[#303740] hover:border-[#8298B0] text-[9px] text-[#F0F2F5] flex items-center gap-1 cursor-pointer"
                    >
                      {clip.effects.some((e) => e.enabled) ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5 text-[#737D88]" />}
                      <span>{clip.effects.some((e) => e.enabled) ? 'FX On' : 'Bypass'}</span>
                    </button>
                    {onSaveEffectPreset && (
                      <button
                        type="button"
                        onClick={() => setSavingPreset((v) => !v)}
                        title="Save Effect Stack as Reusable Preset"
                        className="h-5 px-1.5 rounded-md bg-[#20252B] border border-[#303740] hover:border-[#8298B0] text-[10px] text-[#F0F2F5] flex items-center gap-1 cursor-pointer"
                      >
                        <BookmarkPlus className="w-3 h-3" />
                        <span>Save</span>
                      </button>
                    )}
                  </div>
                ) : null
              }
            >
              {savingPreset && onSaveEffectPreset && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = presetName.trim();
                    if (!trimmed || clip.effects.length === 0) return;
                    onSaveEffectPreset({
                      id: `fxp-${Date.now().toString(36)}`,
                      name: trimmed,
                      effects: clip.effects.map(({ id: _id, ...rest }) => ({ ...rest, params: { ...rest.params } })),
                      createdAt: Date.now(),
                    });
                    setPresetName('');
                    setSavingPreset(false);
                  }}
                  className="flex items-center gap-1 pb-1"
                >
                  <input
                    type="text"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    placeholder="Preset name..."
                    autoFocus
                    className="flex-1 h-6 px-2 rounded-md bg-[#15181D] border border-white/20 text-[11px] text-[#F0F2F5] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="h-6 px-2.5 rounded-[5px] graphite-btn-active text-[10px] font-semibold cursor-pointer"
                  >
                    Save
                  </button>
                </form>
              )}

              {clip.effects.length === 0 ? (
                <p className="text-[11px] text-[#737D88] py-1">
                  No effects applied. Double-click or drag any effect from the Effects Library.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {/* Before/After Comparison Bypass Strip */}
                  <div className="flex items-center justify-between gap-1 text-[10px]">
                    <span className="text-[#8A93A0]">Drag rows to reorder stack</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (fxBypassSavedIds) {
                          const restore = new Set(fxBypassSavedIds);
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            effects: c.effects.map((e) => ({ ...e, enabled: restore.has(e.id) })),
                          }));
                          setFxBypassSavedIds(null);
                        } else {
                          setFxBypassSavedIds(clip.effects.filter((e) => e.enabled).map((e) => e.id));
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            effects: c.effects.map((e) => ({ ...e, enabled: false })),
                          }));
                        }
                      }}
                      className={`h-5 px-2 rounded-[4px] border text-[9.5px] font-medium cursor-pointer transition-colors ${
                        fxBypassSavedIds
                          ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                          : 'bg-white/[0.03] border-white/[0.07] text-[#C8CFD9] hover:text-white hover:bg-white/[0.07]'
                      }`}
                    >
                      {fxBypassSavedIds ? 'Viewing: Before (FX Bypassed)' : 'A/B Compare (Bypass FX)'}
                    </button>
                  </div>
                <div
                  data-testid="applied-effects-stack"
                  className="divide-y divide-white/[0.05] rounded-[6px] border border-white/[0.07] bg-black/20 overflow-hidden"
                >
                  {clip.effects.map((fx, idx) => {
                    const isSelected = selectedEffect?.id === fx.id;
                    const isOpen = isSelected && effectExpanded;
                    return (
                      <div
                        key={fx.id}
                        draggable
                        onDragStart={() => setDragFxIdx(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragFxIdx === null || dragFxIdx === idx) return;
                          onUpdateClip(clip.id, (c) => {
                            const next = [...c.effects];
                            const [moved] = next.splice(dragFxIdx, 1);
                            next.splice(idx, 0, moved);
                            return { ...c, effects: next };
                          });
                          setDragFxIdx(null);
                        }}
                        onDragEnd={() => setDragFxIdx(null)}
                        data-testid={`applied-effect-row-${idx}`}
                        className={`h-7 px-1.5 flex items-center justify-between gap-1 transition-all border-y border-transparent ${
                          isSelected ? 'liquid-glass-row-selected' : 'hover:bg-[#272D34]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (isSelected) {
                              setEffectExpanded((v) => !v);
                            } else {
                              setSelectedEffectId(fx.id);
                              setEffectExpanded(true);
                            }
                          }}
                          aria-expanded={isOpen}
                          title={isOpen ? `Collapse ${fx.name} parameters` : `Inspect ${fx.name} parameters`}
                          className="flex-1 min-w-0 h-full text-left flex items-center gap-1 cursor-pointer"
                        >
                          {isOpen ? (
                            <ChevronDown className="w-3 h-3 text-[#F0F2F5] shrink-0" />
                          ) : (
                            <ChevronRight className="w-3 h-3 text-[#737D88] shrink-0" />
                          )}
                          <span
                            className={`text-[11px] truncate ${
                              fx.missingEffect
                                ? 'text-amber-300'
                                : !fx.enabled
                                  ? 'text-[#737D88] line-through'
                                  : isSelected
                                    ? 'text-white font-medium'
                                    : 'text-[#C8CFD9]'
                            }`}
                          >
                            {fx.name}
                            {fx.missingEffect ? ' (Missing VFX)' : ''}
                          </span>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveEffect(idx, -1)}
                            aria-label={`Move ${fx.name} up`}
                            title="Move Up"
                            className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowUp className="w-2.5 h-2.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === clip.effects.length - 1}
                            onClick={() => moveEffect(idx, 1)}
                            aria-label={`Move ${fx.name} down`}
                            title="Move Down"
                            className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowDown className="w-2.5 h-2.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateClip(clip.id, (c) => ({
                                ...c,
                                effects: c.effects.map((e) => (e.id === fx.id ? { ...e, enabled: !e.enabled } : e)),
                              }))
                            }
                            aria-label={`Toggle ${fx.name}`}
                            title={fx.enabled ? 'Disable Effect' : 'Enable Effect'}
                            className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                          >
                            {fx.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-[#737D88]" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const dup = {
                                ...fx,
                                id: `fx-${Date.now().toString(36)}`,
                                params: { ...fx.params },
                                keyframes: fx.keyframes ? JSON.parse(JSON.stringify(fx.keyframes)) : undefined,
                              };
                              onUpdateClip(clip.id, (c) => ({ ...c, effects: [...c.effects, dup] }));
                              setSelectedEffectId(dup.id);
                              setEffectExpanded(true);
                            }}
                            aria-label={`Duplicate ${fx.name}`}
                            title="Duplicate Effect"
                            className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                          >
                            <Copy className="w-2.5 h-2.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateClip(clip.id, (c) => ({
                                ...c,
                                effects: c.effects.filter((e) => e.id !== fx.id),
                              }))
                            }
                            aria-label={`Remove ${fx.name}`}
                            title="Delete Effect"
                            className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-red-300 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                </div>
              )}
            </CollapsibleSection>

            {/* DEDICATED SELECTED-EFFECT-ONLY INSPECTOR PANEL (Collapsed when user toggles chevron) */}
            {selectedEffect && selectedEffectDef && effectExpanded && (
              <div
                data-testid="selected-effect-inspector"
                className="rounded-[6px] bg-white/[0.02] border border-white/[0.07] overflow-hidden"
              >
                <div className="px-2.5 py-1.5 bg-white/[0.03] border-b border-white/[0.06] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[9px] uppercase tracking-[0.06em] text-[#8A929E]">Selected Effect</div>
                    <div className="text-[11px] font-medium text-[#ECEEF2] truncate">{selectedEffect.name}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          effects: c.effects.map((e) =>
                            e.id === selectedEffect.id ? { ...e, enabled: !e.enabled } : e
                          ),
                        }))
                      }
                      title={selectedEffect.enabled ? 'Disable Selected Effect' : 'Enable Selected Effect'}
                      className={`h-5 px-2 rounded-[4px] text-[9.5px] font-medium cursor-pointer transition-colors ${
                        selectedEffect.enabled
                          ? 'bg-white/[0.12] text-white border border-white/[0.18]'
                          : 'bg-white/[0.03] text-[#9AA2AE] border border-white/[0.07]'
                      }`}
                    >
                      {selectedEffect.enabled ? 'On' : 'Off'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedEffect.pluginId || String(selectedEffect.type).startsWith('plugin:')) {
                          const defaults: Record<string, number> = {};
                          selectedEffectDef.params.forEach((p) => {
                            defaults[p.key] = p.defaultValue;
                          });
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            effects: c.effects.map((e) =>
                              e.id === selectedEffect.id ? { ...e, params: defaults, keyframes: undefined } : e
                            ),
                          }));
                        } else {
                          const fresh = createEffectInstance(selectedEffect.type as EffectType);
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            effects: c.effects.map((e) =>
                              e.id === selectedEffect.id ? { ...e, params: fresh.params, keyframes: undefined } : e
                            ),
                          }));
                        }
                      }}
                      title="Reset Selected Effect Parameters & Keyframes"
                      aria-label={`Reset ${selectedEffect.name}`}
                      className="glass-interactive w-6 h-6 rounded-md bg-[#20252B] border border-transparent flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const { id: _ignored, ...rest } = selectedEffect;
                        setCopiedEffect({
                          ...rest,
                          params: { ...selectedEffect.params },
                          keyframes: selectedEffect.keyframes
                            ? JSON.parse(JSON.stringify(selectedEffect.keyframes))
                            : undefined,
                        });
                      }}
                      title="Copy Effect Settings"
                      aria-label="Copy effect settings"
                      className="glass-interactive h-6 px-1.5 rounded-md bg-[#20252B] border border-transparent text-[9px] text-[#AAB1BA] hover:text-white cursor-pointer"
                    >
                      Copy
                    </button>
                    {copiedEffect && (
                      <button
                        type="button"
                        onClick={() => {
                          const pasted: EffectInstance = {
                            ...copiedEffect,
                            id: `fx-${Date.now().toString(36)}`,
                            params: { ...copiedEffect.params },
                            keyframes: copiedEffect.keyframes
                              ? JSON.parse(JSON.stringify(copiedEffect.keyframes))
                              : undefined,
                          };
                          onUpdateClip(clip.id, (c) => ({ ...c, effects: [...c.effects, pasted] }));
                          setSelectedEffectId(pasted.id);
                        }}
                        title={`Paste ${copiedEffect.name} Settings`}
                        className="glass-interactive h-6 px-1.5 rounded-md bg-[#272D34] border border-[#303740] text-[9px] text-[#F0F2F5] cursor-pointer"
                      >
                        Paste
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const dup = {
                          ...selectedEffect,
                          id: `fx-${Date.now().toString(36)}`,
                          params: { ...selectedEffect.params },
                          keyframes: selectedEffect.keyframes
                            ? JSON.parse(JSON.stringify(selectedEffect.keyframes))
                            : undefined,
                        };
                        onUpdateClip(clip.id, (c) => ({ ...c, effects: [...c.effects, dup] }));
                        setSelectedEffectId(dup.id);
                      }}
                      title="Duplicate Selected Effect"
                      aria-label={`Duplicate selected ${selectedEffect.name}`}
                      className="glass-interactive w-6 h-6 rounded-md bg-[#20252B] border border-transparent flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          effects: c.effects.filter((e) => e.id !== selectedEffect.id),
                        }))
                      }
                      title="Delete Selected Effect"
                      aria-label={`Delete selected ${selectedEffect.name}`}
                      className="glass-interactive w-6 h-6 rounded-md bg-[#20252B] border border-transparent flex items-center justify-center text-[#AAB1BA] hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="p-2.5 space-y-2.5">
                  {(() => {
                    const allParams = selectedEffectDef.params;
                    const basicParams = allParams.filter((p) => !('group' in p) || p.group !== 'advanced');
                    const advancedParams = allParams.filter((p) => 'group' in p && p.group === 'advanced');
                    const renderParam = (pm: (typeof allParams)[number]) => {
                      const currentParamVal = selectedEffect.params[pm.key] ?? pm.defaultValue;
                      const paramKfs = selectedEffect.keyframes?.[pm.key] ?? [];
                      const hasParamKf = paramKfs.some((k) => k.frame === localFrame);
                      return (
                        <PrecisionSlider
                          key={pm.key}
                          label={pm.label}
                          value={currentParamVal}
                          min={pm.min}
                          max={pm.max}
                          step={pm.step}
                          defaultValue={pm.defaultValue}
                          unit={pm.unit}
                          tooltip={'tooltip' in pm ? pm.tooltip : undefined}
                          keyframeActive={hasParamKf}
                          onToggleKeyframe={() => {
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              effects: c.effects.map((e) => {
                                if (e.id !== selectedEffect.id) return e;
                                const prevList = e.keyframes?.[pm.key] ?? [];
                                const nextList = hasParamKf
                                  ? prevList.filter((k) => k.frame !== localFrame)
                                  : [
                                      ...prevList.filter((k) => k.frame !== localFrame),
                                      {
                                        id: `fxkf-${pm.key}-${localFrame}-${Date.now().toString(36)}`,
                                        frame: localFrame,
                                        value: currentParamVal,
                                        interpolation: kfInterp,
                                      },
                                    ].sort((a, b) => a.frame - b.frame);
                                return {
                                  ...e,
                                  keyframes: {
                                    ...(e.keyframes ?? {}),
                                    [pm.key]: nextList,
                                  },
                                };
                              }),
                            }));
                          }}
                          onChange={(val) =>
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              effects: c.effects.map((e) => {
                                if (e.id !== selectedEffect.id) return e;
                                const existingKfs = e.keyframes?.[pm.key] ?? [];
                                const shouldUpdateKf = existingKfs.length > 0;
                                const nextKfs = shouldUpdateKf
                                  ? [
                                      ...existingKfs.filter((k) => k.frame !== localFrame),
                                      {
                                        id: `fxkf-${pm.key}-${localFrame}-${Date.now().toString(36)}`,
                                        frame: localFrame,
                                        value: val,
                                        interpolation: kfInterp,
                                      },
                                    ].sort((a, b) => a.frame - b.frame)
                                  : existingKfs;
                                return {
                                  ...e,
                                  params: { ...e.params, [pm.key]: val },
                                  ...(shouldUpdateKf
                                    ? { keyframes: { ...(e.keyframes ?? {}), [pm.key]: nextKfs } }
                                    : {}),
                                };
                              }),
                            }))
                          }
                        />
                      );
                    };

                    return (
                      <>
                        {advancedParams.length > 0 && (
                          <div className="text-[9.5px] font-medium uppercase tracking-wider text-[#8C95A0]">
                            Artist Controls
                          </div>
                        )}
                        {basicParams.map(renderParam)}
                        {advancedParams.length > 0 && (
                          <div className="pt-1.5 border-t border-[#303740] space-y-2">
                            <button
                              type="button"
                              onClick={() => setShowAdvancedFx((v) => !v)}
                              className="w-full flex items-center justify-between text-[10px] font-medium text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                            >
                              <span>Advanced Engineering Controls ({advancedParams.length})</span>
                              {showAdvancedFx ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                            </button>
                            {showAdvancedFx && (
                              <div className="space-y-2 pt-0.5">
                                {'formulaSummary' in selectedEffectDef && selectedEffectDef.formulaSummary && (
                                  <div
                                    title={selectedEffectDef.formulaSummary}
                                    className="text-[9.5px] font-mono text-[#8C95A0] bg-[#16191D] border border-[#2A3038] rounded px-2 py-1 leading-snug"
                                  >
                                    {selectedEffectDef.formulaSummary}
                                  </div>
                                )}
                                {advancedParams.map(renderParam)}
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()}

                  {/* Per-Effect Mix Opacity & Blend Mode */}
                  <div className="pt-2 border-t border-[#303740] space-y-2">
                    <PrecisionSlider
                      label="Effect Opacity"
                      value={selectedEffect.opacity ?? 1}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={1}
                      tooltip="Mix strength between original frame and processed effect"
                      onChange={(opacity) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          effects: c.effects.map((e) => (e.id === selectedEffect.id ? { ...e, opacity } : e)),
                        }))
                      }
                    />
                    <label className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                      <span>Effect Blend Mode</span>
                      <select
                        aria-label="Effect blend mode"
                        value={selectedEffect.blendMode ?? 'normal'}
                        onChange={(e) =>
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            effects: c.effects.map((fx) =>
                              fx.id === selectedEffect.id ? { ...fx, blendMode: e.target.value as BlendMode } : fx
                            ),
                          }))
                        }
                        className="h-6 px-1.5 rounded-md bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5] capitalize cursor-pointer"
                      >
                        {BLEND_MODES.map((bm) => (
                          <option key={bm} value={bm} className="bg-[#1B1F25] capitalize">
                            {bm.replace('-', ' ')}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-[#AAB1BA]">
                      <span>Effect Group</span>
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={selectedEffect.groupName ?? ''}
                          placeholder="Ungrouped"
                          onChange={(e) => {
                            const groupName = e.target.value;
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              effects: c.effects.map((fx) =>
                                fx.id === selectedEffect.id ? { ...fx, groupName: groupName || undefined } : fx
                              ),
                            }));
                          }}
                          className="w-24 h-6 px-1.5 rounded-md bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5]"
                        />
                        {selectedEffect.groupName && (
                          <button
                            type="button"
                            title="Toggle entire effect group on/off"
                            onClick={() => {
                              const grp = selectedEffect.groupName;
                              const anyOn = clip.effects.some((e) => e.groupName === grp && e.enabled);
                              onUpdateClip(clip.id, (c) => ({
                                ...c,
                                effects: c.effects.map((fx) =>
                                  fx.groupName === grp ? { ...fx, enabled: !anyOn } : fx
                                ),
                              }));
                            }}
                            className="h-6 px-1.5 rounded bg-[#272D34] border border-[#38404B] text-[9.5px] text-white cursor-pointer"
                          >
                            Grp
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Custom VFX Studio Link, Version Pinning & 3D/Particle Title Text */}
                  {selectedEffect && (selectedEffect.customVfxId || selectedEffect.type.startsWith('custom-vfx:')) && (() => {
                    const pinnedVer = selectedEffect.presetVersion ?? 1;
                    const latestVer = selectedCustomVfx?.version ?? pinnedVer;
                    const hasUpdate = Boolean(selectedCustomVfx && latestVer > pinnedVer);
                    const activeGraph = selectedEffect.pinnedGraphSnapshot ?? selectedCustomVfx?.graph;
                    const hasTextNode = Boolean(
                      activeGraph?.nodes.some((n) => n.type === 'vfx-particle-text' || n.type === 'vfx-3d-title')
                    );
                    return (
                      <div className="pt-2 border-t border-[#303740] space-y-2">
                        {hasTextNode && (
                          <label className="flex items-center justify-between gap-2 text-[10px]">
                            <span className="text-[#AAB1BA] shrink-0">3D / Particle Text</span>
                            <input
                              type="text"
                              aria-label="VFX 3D title text"
                              value={selectedEffect.vfxTextContent ?? 'LOOKOUT'}
                              onChange={(e) => {
                                const txt = e.target.value;
                                onUpdateClip(clip.id, (c) => ({
                                  ...c,
                                  effects: c.effects.map((fx) =>
                                    fx.id === selectedEffect.id ? { ...fx, vfxTextContent: txt } : fx
                                  ),
                                }));
                              }}
                              className="h-6 px-2 rounded-md bg-[#15181D] border border-[#303740] text-[10.5px] text-[#F0F2F5] w-36 focus:outline-none focus:border-white/30"
                            />
                          </label>
                        )}
                        <div className="flex items-center justify-between gap-1.5 flex-wrap">
                          <span className="text-[10px] text-[#AAB1BA]">
                            {selectedCustomVfx
                              ? `${selectedCustomVfx.category} · v${pinnedVer}`
                              : 'Missing Custom VFX Graph'}
                          </span>
                          <div className="flex items-center gap-1">
                            {hasUpdate && selectedCustomVfx && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateClip(clip.id, (c) => ({
                                    ...c,
                                    effects: c.effects.map((fx) =>
                                      fx.id === selectedEffect.id
                                        ? upgradeClipCustomVfxInstance(fx, selectedCustomVfx)
                                        : fx
                                    ),
                                  }))
                                }
                                className="h-6 px-2 rounded-md bg-[#2A313A] hover:bg-[#343C47] border border-white/20 text-[9.5px] text-white font-medium cursor-pointer"
                              >
                                Upgrade → v{latestVer}
                              </button>
                            )}
                            {selectedCustomVfx && onEditCustomVfx && (
                              <button
                                type="button"
                                onClick={() => onEditCustomVfx(selectedCustomVfx.id)}
                                className="graphite-btn-active h-6 px-2 rounded-md text-[10px] font-medium cursor-pointer"
                              >
                                Edit in VFX Studio
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Code-matched Algorithm & Engineering Specification */}
                  {(() => {
                    const doc = getEffectEngineeringDoc(selectedEffect.type as EffectType);
                    return (
                      <div className="pt-2 border-t border-[#303740] space-y-1.5">
                        <button
                          type="button"
                          onClick={() => setShowEffectAlgo((v) => !v)}
                          className="w-full flex items-center justify-between text-[10px] font-medium text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                        >
                          <span>Algorithm &amp; Specs ({doc.methodKind})</span>
                          {showEffectAlgo ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                        </button>
                        {showEffectAlgo && (
                          <div className="rounded-lg bg-[#14171B] border border-[#2C323B] p-2 space-y-1.5 text-[9.5px] leading-relaxed text-[#C4CAD3]">
                            <div className="text-[#F0F2F5] font-medium">{doc.purpose}</div>
                            <div className="font-mono text-[9px] text-[#9CC7FF] bg-[#0F1216] rounded px-1.5 py-1 break-words">
                              {doc.formula}
                            </div>
                            <div>
                              <span className="text-[#8E96A3]">Algorithm:</span> {doc.algorithm}
                            </div>
                            <div>
                              <span className="text-[#8E96A3]">Stages:</span> {doc.stages.join(' → ')}
                            </div>
                            <div>
                              <span className="text-[#8E96A3]">Backend:</span> {doc.executionBackend}
                            </div>
                            <div>
                              <span className="text-[#8E96A3]">Limits:</span> {doc.limitations}
                            </div>
                            <div>
                              <span className="text-[#8E96A3]">Validation:</span> {doc.validationMethod}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Selective Effect Mask Assignment & Quick Presets Footer */}
                  <div className="pt-2 border-t border-[#303740] space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="text-[#AAB1BA] flex items-center gap-1 shrink-0">
                        <Shield className="w-3 h-3" />
                        <span>Selective Mask</span>
                      </span>
                      <select
                        aria-label="Effect selective mask target"
                        value={
                          selectedEffect.maskId
                            ? selectedEffect.maskId
                            : selectedEffect.useClipMask
                              ? '__all__'
                              : ''
                        }
                        onChange={(e) => {
                          const v = e.target.value;
                          onUpdateClip(clip.id, (c) => ({
                            ...c,
                            mask:
                              v === '__all__' && !(c.masks && c.masks.length > 0)
                                ? { ...c.mask, enabled: true }
                                : c.mask,
                            effects: c.effects.map((fx) =>
                              fx.id === selectedEffect.id
                                ? {
                                    ...fx,
                                    useClipMask: v === '__all__',
                                    maskId: v && v !== '__all__' ? v : undefined,
                                  }
                                : fx
                            ),
                          }));
                        }}
                        className="h-6 px-1.5 rounded-md bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5] max-w-[155px] cursor-pointer"
                      >
                        <option value="" className="bg-[#1B1F25]">Full Frame</option>
                        <option value="__all__" className="bg-[#1B1F25]">All Clip Masks</option>
                        {(clip.masks ?? []).map((m) => (
                          <option key={m.id} value={m.id} className="bg-[#1B1F25]">
                            Mask: {m.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {(selectedEffect.maskId || selectedEffect.useClipMask) && (
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-[#AAB1BA]">Apply Effect Outside Mask</span>
                        <TactileToggle
                          checked={Boolean(selectedEffect.maskInvert)}
                          onChange={(maskInvert) =>
                            onUpdateClip(clip.id, (c) => ({
                              ...c,
                              effects: c.effects.map((fx) =>
                                fx.id === selectedEffect.id ? { ...fx, maskInvert } : fx
                              ),
                            }))
                          }
                        />
                      </div>
                    )}

                    {effectPresets.length > 0 && onApplyEffectPreset && (
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="text-[#AAB1BA] shrink-0">Presets</span>
                        <select
                          aria-label="Apply effect preset"
                          defaultValue=""
                          onChange={(e) => {
                            const found = effectPresets.find((p) => p.id === e.target.value);
                            if (found) onApplyEffectPreset(found);
                            e.target.value = '';
                          }}
                          className="h-6 px-1.5 rounded-md bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5] max-w-[165px] cursor-pointer"
                        >
                          <option value="" disabled className="bg-[#1B1F25]">
                            Apply Saved Preset...
                          </option>
                          {effectPresets.map((p) => (
                            <option key={p.id} value={p.id} className="bg-[#1B1F25]">
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* PROFESSIONAL CHROMA KEY MODULE */}
            <CollapsibleSection
              title="Chroma Key"
              defaultOpen={keying.chromaEnabled}
              rightSlot={
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        keying: { ...createDefaultKeying(), lumaEnabled: (c.keying ?? createDefaultKeying()).lumaEnabled },
                      }))
                    }
                    title="Reset Chroma Key"
                    aria-label="Reset Chroma Key"
                    className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                  </button>
                  <input
                    type="checkbox"
                    data-testid="chroma-key-enable"
                    aria-label="Enable Chroma Key"
                    checked={keying.chromaEnabled}
                    onChange={(e) => patchKeying({ chromaEnabled: e.target.checked })}
                    className="accent-white cursor-pointer"
                  />
                </div>
              }
            >
              {/* Key Colour Picker + Live Eyedropper + Screen Presets */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#AAB1BA]">Key Colour</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    aria-label="Chroma key color"
                    value={rgbToHex(keying.chromaColor)}
                    onChange={(e) => patchKeying({ chromaColor: hexToRgb(e.target.value), chromaEnabled: true })}
                    className="w-7 h-6 rounded-md bg-transparent border border-white/20 cursor-pointer"
                  />
                  {onToggleEyedropper && (
                    <button
                      type="button"
                      data-testid="chroma-eyedropper-btn"
                      onClick={() => {
                        if (!keying.chromaEnabled) patchKeying({ chromaEnabled: true });
                        onToggleEyedropper();
                      }}
                      aria-pressed={eyedropperActive}
                      title="Sample Key Colour directly from Program Monitor"
                      className={`h-6 px-2.5 rounded-[5px] text-[10px] font-medium flex items-center gap-1 transition-all cursor-pointer ${
                        eyedropperActive
                          ? 'liquid-glass-pill-active text-white font-semibold'
                          : 'bg-[#20252B] text-[#F0F2F5] border border-[#303740] hover:bg-[#272D34]'
                      }`}
                    >
                      <Pipette className="w-3 h-3" />
                      <span>Pick</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => patchKeying({ chromaColor: [0, 177, 64], chromaEnabled: true })}
                    title="Green Screen Preset"
                    className="w-5 h-5 rounded-md bg-[#00b140] border border-white/30 cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => patchKeying({ chromaColor: [0, 71, 187], chromaEnabled: true })}
                    title="Blue Screen Preset"
                    className="w-5 h-5 rounded-md bg-[#0047bb] border border-white/30 cursor-pointer"
                  />
                </div>
              </div>

              {/* Matte / Alpha / Composite Preview Mode (Unified Sliding Liquid Glass Selection) */}
              <div className="space-y-1">
                <span className="text-[10px] text-[#AAB1BA]">Preview Mode</span>
                <LiquidGlassSegmentedControl
                  options={[
                    { id: 'composite', label: 'Composite', testId: 'chroma-preview-composite' },
                    { id: 'matte', label: 'Matte', testId: 'chroma-preview-matte' },
                    { id: 'alpha', label: 'Alpha', testId: 'chroma-preview-alpha' },
                  ]}
                  value={keying.previewMode ?? 'composite'}
                  onChange={(mode) => patchKeying({ previewMode: mode, chromaEnabled: true })}
                  ariaLabel="Chroma key preview mode"
                  size="xs"
                />
              </div>

              {/* Core Chroma Parameters */}
              <PrecisionSlider
                label="Tolerance"
                value={keying.tolerance ?? 0.08}
                min={0}
                max={0.6}
                step={0.01}
                defaultValue={0.08}
                onChange={(tolerance) => patchKeying({ tolerance, chromaEnabled: true })}
              />
              <PrecisionSlider
                label="Similarity"
                value={keying.similarity}
                min={0.05}
                max={0.85}
                step={0.01}
                defaultValue={0.34}
                onChange={(similarity) => patchKeying({ similarity, chromaEnabled: true })}
              />
              <PrecisionSlider
                label="Edge Softness"
                value={keying.edgeSoftness ?? keying.smoothness}
                min={0.01}
                max={0.5}
                step={0.01}
                defaultValue={0.12}
                onChange={(edgeSoftness) => patchKeying({ edgeSoftness, smoothness: edgeSoftness, chromaEnabled: true })}
              />
              <PrecisionSlider
                label="Edge Feather"
                value={keying.edgeFeather ?? 0}
                min={0}
                max={8}
                step={1}
                defaultValue={0}
                unit="px"
                onChange={(edgeFeather) => patchKeying({ edgeFeather, chromaEnabled: true })}
              />
              <PrecisionSlider
                label="Choke / Expand"
                value={keying.chokeExpand ?? 0}
                min={-4}
                max={4}
                step={1}
                defaultValue={0}
                unit="px"
                onChange={(chokeExpand) => patchKeying({ chokeExpand, chromaEnabled: true })}
              />

              {/* Matte Cleanup & Foreground Refinement */}
              <div className="pt-1.5 border-t border-[#303740] space-y-2">
                <PrecisionSlider
                  label="Spill Suppression"
                  value={keying.spillSuppression}
                  min={0}
                  max={1}
                  step={0.02}
                  defaultValue={0.6}
                  onChange={(spillSuppression) => patchKeying({ spillSuppression, chromaEnabled: true })}
                />
                <PrecisionSlider
                  label="Matte Cleanup"
                  value={keying.matteCleanup ?? 0.1}
                  min={0}
                  max={1}
                  step={0.02}
                  defaultValue={0.1}
                  onChange={(matteCleanup) => patchKeying({ matteCleanup, chromaEnabled: true })}
                />
                <PrecisionSlider
                  label="Foreground Refine"
                  value={keying.foregroundRefinement ?? 0.25}
                  min={0}
                  max={1}
                  step={0.02}
                  defaultValue={0.25}
                  onChange={(foregroundRefinement) => patchKeying({ foregroundRefinement, chromaEnabled: true })}
                />
              </div>

              {/* Background Replacement */}
              <div className="pt-1.5 border-t border-[#303740] space-y-1.5">
                <span className="text-[10px] text-[#AAB1BA]">Background Replacement</span>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      ['underlayer', 'Track Below'],
                      ['transparent', 'Transparent'],
                      ['color', 'Solid Colour'],
                    ] as const
                  ).map(([bgMode, label]) => (
                    <button
                      key={bgMode}
                      type="button"
                      onClick={() => patchKeying({ backgroundMode: bgMode, chromaEnabled: true })}
                      className={`h-6 rounded-[5px] text-[10px] transition-all cursor-pointer ${
                        (keying.backgroundMode ?? 'underlayer') === bgMode
                          ? 'liquid-glass-pill-active text-white font-semibold'
                          : 'bg-[#15181D] text-[#AAB1BA] border border-[#303740] hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {(keying.backgroundMode ?? 'underlayer') === 'color' && (
                  <label className="flex items-center justify-between text-[11px] text-[#AAB1BA] pt-1">
                    <span>Replacement Colour</span>
                    <input
                      type="color"
                      value={keying.backgroundColor ?? '#111317'}
                      onChange={(e) => patchKeying({ backgroundColor: e.target.value })}
                      className="w-7 h-5 rounded bg-transparent border border-white/20 cursor-pointer"
                    />
                  </label>
                )}
              </div>
            </CollapsibleSection>

            {/* Luma Key */}
            <CollapsibleSection
              title="Luma Key"
              defaultOpen={keying.lumaEnabled}
              rightSlot={
                <input
                  type="checkbox"
                  aria-label="Enable Luma Key"
                  checked={keying.lumaEnabled}
                  onChange={(e) => patchKeying({ lumaEnabled: e.target.checked })}
                  className="accent-white cursor-pointer"
                />
              }
            >
              <PrecisionSlider label="Threshold" value={keying.lumaThreshold} min={0} max={1} step={0.02} defaultValue={0.15} onChange={(lumaThreshold) => patchKeying({ lumaThreshold, lumaEnabled: true })} />
              <PrecisionSlider label="Feather" value={keying.lumaFeather} min={0.01} max={0.5} step={0.01} defaultValue={0.08} onChange={(lumaFeather) => patchKeying({ lumaFeather, lumaEnabled: true })} />
              <label className="flex items-center gap-2 text-[11px] text-[#AAB1BA] cursor-pointer">
                <input
                  type="checkbox"
                  checked={keying.lumaInvert}
                  onChange={(e) => patchKeying({ lumaInvert: e.target.checked })}
                  className="accent-white"
                />
                <span>Invert Luma Key</span>
              </label>
            </CollapsibleSection>

            {/* Geometric Masking */}
            <CollapsibleSection
              title="Geometric Mask"
              defaultOpen={clip.mask.enabled}
              rightSlot={
                <input
                  type="checkbox"
                  aria-label="Enable mask"
                  checked={clip.mask.enabled}
                  onChange={(e) =>
                    onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, enabled: e.target.checked } }))
                  }
                  className="accent-white cursor-pointer"
                />
              }
            >
              <div className="grid grid-cols-2 gap-1">
                {(['ellipse', 'rectangle', 'linear-gradient', 'polygon'] as const).map((shape) => (
                  <button
                    key={shape}
                    type="button"
                    onClick={() => onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, shape } }))}
                    className={`h-6 rounded-[5px] text-[10px] capitalize cursor-pointer transition-all ${
                      clip.mask.shape === shape ? 'liquid-glass-pill-active text-white font-semibold' : 'bg-[#20252B] border border-[#303740] text-[#AAB1BA] hover:text-white'
                    }`}
                  >
                    {shape.replace('-', ' ')}
                  </button>
                ))}
              </div>
              <PrecisionSlider label="Center X" value={clip.mask.centerX} min={0} max={1} step={0.01} defaultValue={0.5} onChange={(centerX) => onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, centerX } }))} />
              <PrecisionSlider label="Center Y" value={clip.mask.centerY} min={0} max={1} step={0.01} defaultValue={0.5} onChange={(centerY) => onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, centerY } }))} />
              <PrecisionSlider label="Width" value={clip.mask.width} min={0.05} max={1} step={0.02} defaultValue={0.65} onChange={(width) => onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, width } }))} />
              <PrecisionSlider label="Height" value={clip.mask.height} min={0.05} max={1} step={0.02} defaultValue={0.65} onChange={(height) => onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, height } }))} />
              <PrecisionSlider label="Rotation" value={clip.mask.rotation} min={-180} max={180} step={1} defaultValue={0} unit="°" onChange={(rotation) => onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, rotation } }))} />
              <PrecisionSlider label="Feather" value={clip.mask.feather} min={0} max={0.3} step={0.01} defaultValue={0.08} onChange={(feather) => onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, feather } }))} />
              <PrecisionSlider label="Expand / Contract" value={clip.mask.expansion} min={-0.2} max={0.2} step={0.01} defaultValue={0} onChange={(expansion) => onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, expansion } }))} />
              <PrecisionSlider label="Mask Opacity" value={clip.mask.opacity ?? 1} min={0} max={1} step={0.02} defaultValue={1} onChange={(opacity) => onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, opacity } }))} />
              <label className="flex items-center gap-2 text-[11px] text-[#AAB1BA] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clip.mask.invert}
                  onChange={(e) => onUpdateClip(clip.id, (c) => ({ ...c, mask: { ...c.mask, invert: e.target.checked } }))}
                  className="accent-white"
                />
                <span>Invert Mask</span>
              </label>
            </CollapsibleSection>
          </div>
        )}

        {/* ================= DEDICATED PROFESSIONAL TYPOGRAPHY STUDIO TAB ================= */}
        {effectiveTab === 'text' && (
          <TextInspectorPanel
            clip={clip.kind === 'text' && clip.text ? clip : null}
            allClips={allClips}
            localFrame={localFrame}
            onUpdateClip={onUpdateClip}
            onCreateTextClip={onCreateTextClip}
            onSelectClip={onSelectClip}
            onToggleKeyframe={toggleKf}
            hasKeyframeAtPlayhead={hasKfAtPlayhead}
            editingTextOnCanvas={editingTextOnCanvas}
            onToggleEditTextOnCanvas={onToggleEditTextOnCanvas}
            alignmentSection={clip.kind === 'text' && clip.text ? renderAlignmentPanel(false) : undefined}
          />
        )}

        {/* ================= AUDIO DSP TAB ================= */}
        {effectiveTab === 'audio' && (
          <div className="space-y-2.5">
            <CollapsibleSection title="Level, Gain, Pan & Fades" defaultOpen={true}>
              <PrecisionSlider
                label="Volume"
                value={clip.audio.volume}
                min={0}
                max={2}
                step={0.02}
                defaultValue={1}
                onChange={(volume) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, volume } }))}
                keyframeActive={hasKfAtPlayhead('audioVolume')}
                onToggleKeyframe={() => toggleKf('audioVolume', clip.audio.volume)}
              />
              <PrecisionSlider label="Gain" value={clip.audio.gainDb} min={-24} max={24} step={0.5} defaultValue={0} unit="dB" onChange={(gainDb) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, gainDb } }))} />
              <PrecisionSlider
                label="Stereo Pan"
                value={clip.audio.pan}
                min={-1}
                max={1}
                step={0.05}
                defaultValue={0}
                onChange={(pan) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, pan } }))}
                keyframeActive={hasKfAtPlayhead('audioPan')}
                onToggleKeyframe={() => toggleKf('audioPan', clip.audio.pan)}
              />
              <PrecisionSlider label="Fade In" value={clip.audio.fadeInFrames} min={0} max={90} step={1} defaultValue={0} unit="f" onChange={(fadeInFrames) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, fadeInFrames } }))} />
              <PrecisionSlider label="Fade Out" value={clip.audio.fadeOutFrames} min={0} max={90} step={1} defaultValue={0} unit="f" onChange={(fadeOutFrames) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, fadeOutFrames } }))} />
              {(clip.audio.fadeInFrames > 0 || clip.audio.fadeOutFrames > 0) && (
                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <label className="space-y-1 text-[10px] text-[#AAB1BA]">
                    <span>In Curve</span>
                    <select
                      value={clip.audio.fadeInCurve ?? 'equal-power'}
                      onChange={(e) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          audio: { ...c.audio, fadeInCurve: e.target.value as AudioFadeCurve },
                        }))
                      }
                      className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5]"
                    >
                      <option value="equal-power" className="bg-[#1B1F25]">Equal Power</option>
                      <option value="linear" className="bg-[#1B1F25]">Linear</option>
                      <option value="s-curve" className="bg-[#1B1F25]">S-Curve</option>
                      <option value="exponential" className="bg-[#1B1F25]">Exponential</option>
                    </select>
                  </label>
                  <label className="space-y-1 text-[10px] text-[#AAB1BA]">
                    <span>Out Curve</span>
                    <select
                      value={clip.audio.fadeOutCurve ?? 'equal-power'}
                      onChange={(e) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          audio: { ...c.audio, fadeOutCurve: e.target.value as AudioFadeCurve },
                        }))
                      }
                      className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5]"
                    >
                      <option value="equal-power" className="bg-[#1B1F25]">Equal Power</option>
                      <option value="linear" className="bg-[#1B1F25]">Linear</option>
                      <option value="s-curve" className="bg-[#1B1F25]">S-Curve</option>
                      <option value="exponential" className="bg-[#1B1F25]">Exponential</option>
                    </select>
                  </label>
                </div>
              )}
            </CollapsibleSection>

            <CollapsibleSection title="3-Band Parametric EQ" defaultOpen={false}>
              <PrecisionSlider label="Low (180Hz)" value={clip.audio.eqLowDb} min={-12} max={12} step={0.5} defaultValue={0} unit="dB" onChange={(eqLowDb) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, eqLowDb } }))} />
              <PrecisionSlider label="Mid (1.2kHz)" value={clip.audio.eqMidDb} min={-12} max={12} step={0.5} defaultValue={0} unit="dB" onChange={(eqMidDb) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, eqMidDb } }))} />
              <PrecisionSlider label="High (6kHz)" value={clip.audio.eqHighDb} min={-12} max={12} step={0.5} defaultValue={0} unit="dB" onChange={(eqHighDb) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, eqHighDb } }))} />
            </CollapsibleSection>

            <CollapsibleSection title="Compressor & Limiter" defaultOpen={false}>
              <PrecisionSlider label="Threshold" value={clip.audio.compressorThreshold} min={-48} max={0} step={1} defaultValue={-18} unit="dB" onChange={(compressorThreshold) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, compressorThreshold } }))} />
              <PrecisionSlider label="Ratio" value={clip.audio.compressorRatio} min={1} max={20} step={0.5} defaultValue={3} unit=":1" onChange={(compressorRatio) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, compressorRatio } }))} />
              <PrecisionSlider label="Ceiling" value={clip.audio.limiterCeiling} min={-6} max={0} step={0.1} defaultValue={-0.5} unit="dB" onChange={(limiterCeiling) => onUpdateClip(clip.id, (c) => ({ ...c, audio: { ...c.audio, limiterCeiling } }))} />
            </CollapsibleSection>
          </div>
        )}
      </div>
    </aside>
  );
});
