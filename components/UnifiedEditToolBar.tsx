import { memo, useMemo } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Brush,
  Circle,
  Crop,
  Eraser,
  FastForward,
  FlipHorizontal,
  FlipVertical,
  Italic,
  Layers,
  Minus,
  MousePointer2,
  Move,
  Paintbrush,
  PenTool,
  Plus,
  Rewind,
  RotateCcw,
  Scissors,
  Shapes,
  Sparkles,
  Spline,
  Square,
  Stamp,
  Star,
  Type,
  Wand2,
} from 'lucide-react';
import { createMaskLayer } from '../engine/maskRotoEngine';
import { createVectorShape } from '../engine/shapesEngine';
import type {
  Clip,
  ClipMaskShape,
  EffectType,
  MaskBooleanOp,
  MaskViewerPreviewMode,
  VectorShapeType,
} from '../engine/types';
import type { MaskInteractionMode, PaintToolSettings } from './EditCreativeInspector';
import {
  LiquidGlassSegmentedControl,
  UnifiedActionStrip,
  type GlassOption,
  type UnifiedActionItem,
} from './LiquidGlassSelector';

export type EditSectorId =
  | 'transform'
  | 'crop'
  | 'mask'
  | 'roto'
  | 'shapes'
  | 'text'
  | 'draw'
  | 'effects';

interface UnifiedEditToolBarProps {
  sectorOptions: readonly GlassOption<EditSectorId>[];
  activeSector: EditSectorId;
  onSelectSector: (sector: EditSectorId) => void;
  selectedClip: Clip | null;
  selectedMaskId: string | null;
  onSelectMaskId: (id: string | null) => void;
  onSelectShapeId: (id: string | null) => void;
  maskInteractionMode: MaskInteractionMode;
  onChangeMaskInteractionMode: (mode: MaskInteractionMode) => void;
  maskViewerPreviewMode?: MaskViewerPreviewMode;
  onChangeMaskViewerPreviewMode?: (mode: MaskViewerPreviewMode) => void;
  showShapeAnchor?: boolean;
  onToggleShapeAnchor?: () => void;
  paintSettings: PaintToolSettings;
  onChangePaintSettings: (patch: Partial<PaintToolSettings>) => void;
  onUpdateClip: (clipId: string, updater: (clip: Clip) => Clip) => void;
  onAddTitleClip: () => void;
  onCreateShapeLayer?: (shapeType: VectorShapeType) => void;
  onCreateMaskLayer?: (shape: ClipMaskShape, isRoto?: boolean) => void;
  onApplyEffect: (type: EffectType) => void;
  onToggleVfxNodes: () => void;
  vfxNodesOpen: boolean;
  onOpenColorLutStudio: () => void;
  onOpenVfxStudio: () => void;
  onQuickTrackRoto?: (direction: 'backward' | 'forward') => void;
  isTrackingRoto?: boolean;
}

const CROP_RATIOS: { id: string; label: string; ratio: number | null }[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '2.39:1', label: '2.39:1', ratio: 2.39 },
];

const MASK_VIEWER_PREVIEW_OPTIONS: { id: MaskViewerPreviewMode; label: string }[] = [
  { id: 'normal', label: 'Normal View' },
  { id: 'overlay', label: 'Mask Overlay' },
  { id: 'matte', label: 'Matte View' },
  { id: 'alpha', label: 'Alpha View' },
  { id: 'disabled', label: 'Mask Disabled' },
];

/**
 * Unified Horizontal Edit Navigation Toolbar + Integrated Context-Sensitive Tool Bar.
 * Eliminates scattered boxed buttons by placing primary Edit sectors and the active tool's
 * contextual controls inside one clean, continuous dark-graphite toolbar region.
 */
export const UnifiedEditToolBar = memo(function UnifiedEditToolBar({
  sectorOptions,
  activeSector,
  onSelectSector,
  selectedClip,
  selectedMaskId,
  onSelectMaskId,
  onSelectShapeId,
  maskInteractionMode,
  onChangeMaskInteractionMode,
  maskViewerPreviewMode = 'normal',
  onChangeMaskViewerPreviewMode,
  showShapeAnchor = false,
  onToggleShapeAnchor,
  paintSettings,
  onChangePaintSettings,
  onUpdateClip,
  onAddTitleClip,
  onCreateShapeLayer,
  onCreateMaskLayer,
  onApplyEffect,
  onToggleVfxNodes,
  vfxNodesOpen,
  onOpenColorLutStudio,
  onOpenVfxStudio,
  onQuickTrackRoto,
  isTrackingRoto = false,
}: UnifiedEditToolBarProps) {
  const isVideoClip = Boolean(selectedClip && selectedClip.kind !== 'audio');
  const activeMask = useMemo(() => {
    if (!selectedClip?.masks?.length) return null;
    return selectedClip.masks.find((m) => m.id === selectedMaskId) ?? selectedClip.masks[0] ?? null;
  }, [selectedClip, selectedMaskId]);

  const applyCropAspect = (ratio: number | null) => {
    if (!selectedClip || !isVideoClip) return;
    if (ratio === null) {
      onUpdateClip(selectedClip.id, (c) => ({
        ...c,
        transform: { ...c.transform, cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0, cropAspectPreset: 'free' },
      }));
      return;
    }
    const seqRatio = 16 / 9;
    let cropL = 0;
    let cropR = 0;
    let cropT = 0;
    let cropB = 0;
    if (ratio < seqRatio) {
      const targetW = ratio / seqRatio;
      const side = Math.max(0, Math.min(0.45, (1 - targetW) * 0.5));
      cropL = side;
      cropR = side;
    } else if (ratio > seqRatio) {
      const targetH = seqRatio / ratio;
      const tb = Math.max(0, Math.min(0.45, (1 - targetH) * 0.5));
      cropT = tb;
      cropB = tb;
    }
    onUpdateClip(selectedClip.id, (c) => ({
      ...c,
      transform: {
        ...c.transform,
        cropLeft: cropL,
        cropRight: cropR,
        cropTop: cropT,
        cropBottom: cropB,
        cropAspectPreset: ratio === 1 ? '1:1' : ratio > 2 ? '2.39:1' : ratio < 1 ? '9:16' : ratio < 1.5 ? '4:3' : '16:9',
      },
    }));
  };

  const addQuickMask = (shape: ClipMaskShape, isRoto = false) => {
    if (onCreateMaskLayer) {
      onCreateMaskLayer(shape, isRoto);
      if (shape === 'bezier' || shape === 'b-spline' || shape === 'polygon') {
        onChangeMaskInteractionMode('pen');
      } else if (shape === 'freehand') {
        onChangeMaskInteractionMode('freehand');
      } else {
        onChangeMaskInteractionMode('select');
      }
      return;
    }
    if (!selectedClip || !isVideoClip) return;
    const count = (selectedClip.masks ?? []).length;
    const created = createMaskLayer(shape, {
      name: isRoto ? `Roto Matte ${count + 1}` : `${shape[0].toUpperCase()}${shape.slice(1)} Mask ${count + 1}`,
      isRotoscope: isRoto,
      trackingMode: isRoto ? 'optical-flow' : undefined,
      feather: isRoto ? 0.025 : 0.04,
      edgeSoftness: isRoto ? 0.3 : 0.15,
    });
    onUpdateClip(selectedClip.id, (c) => ({
      ...c,
      masks: [...(c.masks ?? []), created],
    }));
    onSelectMaskId(created.id);
    if (shape === 'bezier' || shape === 'b-spline' || shape === 'polygon') {
      onChangeMaskInteractionMode('pen');
    } else if (shape === 'freehand') {
      onChangeMaskInteractionMode('freehand');
    } else {
      onChangeMaskInteractionMode('select');
    }
  };

  const addQuickShape = (shapeType: VectorShapeType) => {
    if (onCreateShapeLayer) {
      onCreateShapeLayer(shapeType);
      return;
    }
    if (!selectedClip || !isVideoClip) return;
    const count = (selectedClip.shapes ?? []).length;
    const created = createVectorShape(shapeType, {
      name: `${shapeType.replace('-', ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())} ${count + 1}`,
    });
    onUpdateClip(selectedClip.id, (c) => ({ ...c, shapes: [...(c.shapes ?? []), created] }));
    onSelectShapeId(created.id);
  };

  const renderContextBar = () => {
    if (activeSector === 'transform') {
      const items: UnifiedActionItem[] = [
        {
          id: 'center',
          label: 'Center',
          icon: Move,
          disabled: !isVideoClip,
          onClick: () =>
            selectedClip &&
            onUpdateClip(selectedClip.id, (c) => ({
              ...c,
              transform: { ...c.transform, positionX: 0, positionY: 0 },
            })),
        },
        {
          id: 'fit-100',
          label: 'Scale 100%',
          disabled: !isVideoClip,
          onClick: () =>
            selectedClip &&
            onUpdateClip(selectedClip.id, (c) => ({
              ...c,
              transform: { ...c.transform, scaleX: 1, scaleY: 1, rotation: 0 },
            })),
        },
        {
          id: 'flip-h',
          label: 'Flip H',
          icon: FlipHorizontal,
          active: Boolean(selectedClip?.transform.flipH),
          disabled: !isVideoClip,
          onClick: () =>
            selectedClip &&
            onUpdateClip(selectedClip.id, (c) => ({
              ...c,
              transform: { ...c.transform, flipH: !c.transform.flipH },
            })),
        },
        {
          id: 'flip-v',
          label: 'Flip V',
          icon: FlipVertical,
          active: Boolean(selectedClip?.transform.flipV),
          disabled: !isVideoClip,
          onClick: () =>
            selectedClip &&
            onUpdateClip(selectedClip.id, (c) => ({
              ...c,
              transform: { ...c.transform, flipV: !c.transform.flipV },
            })),
        },
        {
          id: 'reset-xf',
          label: 'Reset Transform',
          icon: RotateCcw,
          disabled: !isVideoClip,
          onClick: () =>
            selectedClip &&
            onUpdateClip(selectedClip.id, (c) => ({
              ...c,
              transform: {
                ...c.transform,
                positionX: 0,
                positionY: 0,
                scaleX: 1,
                scaleY: 1,
                rotation: 0,
                flipH: false,
                flipV: false,
                skewX: 0,
                skewY: 0,
                perspectiveX: 0,
                perspectiveY: 0,
              },
            })),
        },
      ];
      return (
        <div className="flex items-center gap-2 min-w-0 w-full">
          <span className="text-[10px] font-medium uppercase tracking-wider text-[#A8B0BA] shrink-0">Transform</span>
          <UnifiedActionStrip items={items} ariaLabel="Transform context controls" size="xs" embedded />
        </div>
      );
    }

    if (activeSector === 'crop') {
      const currentPreset = selectedClip?.transform.cropAspectPreset ?? 'free';
      const items: UnifiedActionItem[] = [
        ...CROP_RATIOS.map((r) => ({
          id: r.id,
          label: r.label,
          active: currentPreset === r.id,
          disabled: !isVideoClip,
          onClick: () => applyCropAspect(r.ratio),
        })),
        {
          id: 'reset-crop',
          label: 'Reset Crop',
          icon: RotateCcw,
          disabled: !isVideoClip,
          onClick: () => applyCropAspect(null),
        },
      ];
      return (
        <div className="flex items-center gap-2 min-w-0 w-full">
          <span className="text-[10px] font-medium uppercase tracking-wider text-[#A8B0BA] shrink-0 flex items-center gap-1">
            <Crop className="w-3 h-3" />
            <span>Aspect</span>
          </span>
          <UnifiedActionStrip items={items} ariaLabel="Crop aspect ratio controls" size="xs" embedded testId="context-crop-bar" />
        </div>
      );
    }

    if (activeSector === 'mask') {
      const modeItems: UnifiedActionItem[] = [
        { id: 'pen', label: 'Pen', icon: PenTool, active: maskInteractionMode === 'pen', onClick: () => onChangeMaskInteractionMode('pen') },
        { id: 'select', label: 'Edit Pt', icon: MousePointer2, active: maskInteractionMode === 'select', onClick: () => onChangeMaskInteractionMode('select') },
        { id: 'convert', label: 'Convert', icon: Spline, active: maskInteractionMode === 'convert', onClick: () => onChangeMaskInteractionMode('convert') },
        { id: 'freehand', label: 'Freehand', icon: Brush, active: maskInteractionMode === 'freehand', onClick: () => onChangeMaskInteractionMode('freehand') },
        { id: 'auto-seed', label: 'Seed', icon: Wand2, active: maskInteractionMode === 'auto-seed', onClick: () => onChangeMaskInteractionMode('auto-seed') },
      ];
      const createItems: UnifiedActionItem[] = [
        { id: 'rect', label: '+ Rect', icon: Square, onClick: () => addQuickMask('rectangle') },
        { id: 'ellipse', label: '+ Ellipse', icon: Circle, onClick: () => addQuickMask('ellipse') },
        { id: 'polygon', label: '+ Poly', onClick: () => addQuickMask('polygon') },
        { id: 'bezier', label: '+ Bezier', onClick: () => addQuickMask('bezier') },
        { id: 'b-spline', label: '+ B-Spline', onClick: () => addQuickMask('b-spline') },
        { id: 'freehand', label: '+ Freehand', onClick: () => addQuickMask('freehand') },
        { id: 'gradient', label: '+ Gradient', onClick: () => addQuickMask('linear-gradient') },
      ];
      const boolOps: { id: MaskBooleanOp; label: string }[] = [
        { id: 'add', label: 'Add' },
        { id: 'subtract', label: 'Sub' },
        { id: 'intersect', label: 'Intersect' },
        { id: 'difference', label: 'Diff' },
      ];
      return (
        <div className="flex items-center gap-2 min-w-0 w-full overflow-x-auto no-scrollbar">
          <UnifiedActionStrip items={modeItems} ariaLabel="Mask interaction modes" size="xs" embedded testId="context-mask-modes" />
          <div className="h-3.5 w-px bg-white/[0.08] shrink-0" />
          <UnifiedActionStrip items={createItems} ariaLabel="Add mask layer" size="xs" embedded testId="context-mask-shapes" />
          {activeMask && selectedClip && (
            <>
              <div className="h-3.5 w-px bg-white/[0.08] shrink-0" />
              <UnifiedActionStrip
                items={boolOps.map((op) => ({
                  id: op.id,
                  label: op.label,
                  active: activeMask.operation === op.id,
                  onClick: () =>
                    onUpdateClip(selectedClip.id, (c) => ({
                      ...c,
                      masks: (c.masks ?? []).map((m) => (m.id === activeMask.id ? { ...m, operation: op.id } : m)),
                    })),
                }))}
                ariaLabel="Mask boolean operation"
                size="xs"
                embedded
                testId="context-mask-bool"
              />
            </>
          )}
          <select
            aria-label="Mask preview mode"
            data-testid="mask-viewer-preview-select"
            value={maskViewerPreviewMode}
            onChange={(e) => onChangeMaskViewerPreviewMode?.(e.target.value as MaskViewerPreviewMode)}
            className="ml-auto h-6 px-2 rounded-[7px] bg-[#111316] border border-[#262A31] text-[10px] text-[#F1F2F4] shrink-0 cursor-pointer"
          >
            {MASK_VIEWER_PREVIEW_OPTIONS.map((pm) => (
              <option key={pm.id} value={pm.id} className="bg-[#191C20]">
                {pm.label}
              </option>
            ))}
          </select>
        </div>
      );
    }

    if (activeSector === 'roto') {
      const rotoTools: UnifiedActionItem[] = [
        { id: 'pen', label: 'Pen', icon: PenTool, active: maskInteractionMode === 'pen', onClick: () => onChangeMaskInteractionMode('pen') },
        { id: 'select', label: 'Edit Pt', icon: MousePointer2, active: maskInteractionMode === 'select', onClick: () => onChangeMaskInteractionMode('select') },
        { id: 'freehand', label: 'Trace', icon: Scissors, active: maskInteractionMode === 'freehand', onClick: () => onChangeMaskInteractionMode('freehand') },
        {
          id: 'roto-brush-add',
          label: 'Brush +',
          icon: Plus,
          title: 'Foreground Selection Brush (Add to Subject Matte)',
          active: maskInteractionMode === 'roto-brush-add',
          onClick: () => onChangeMaskInteractionMode('roto-brush-add'),
        },
        {
          id: 'roto-brush-sub',
          label: 'Brush −',
          icon: Minus,
          title: 'Background Subtraction Brush (Remove from Subject Matte)',
          active: maskInteractionMode === 'roto-brush-sub',
          onClick: () => onChangeMaskInteractionMode('roto-brush-sub'),
        },
      ];
      const trackActions: UnifiedActionItem[] = [
        { id: 'new-roto', label: 'New Roto', icon: Plus, disabled: !isVideoClip, onClick: () => addQuickMask('bezier', true) },
        ...(onQuickTrackRoto
          ? [
              {
                id: 'track-back',
                label: 'Track −12f',
                icon: Rewind,
                disabled: !activeMask || isTrackingRoto,
                onClick: () => onQuickTrackRoto('backward'),
              },
              {
                id: 'track-fwd',
                label: 'Track +12f',
                icon: FastForward,
                disabled: !activeMask || isTrackingRoto,
                onClick: () => onQuickTrackRoto('forward'),
              },
            ]
          : []),
      ];
      return (
        <div className="flex items-center gap-2 min-w-0 w-full overflow-x-auto no-scrollbar">
          <UnifiedActionStrip items={rotoTools} ariaLabel="Rotoscope brush and contour tools" size="xs" embedded testId="context-roto-tools" />
          <div className="h-3.5 w-px bg-white/[0.08] shrink-0" />
          <UnifiedActionStrip items={trackActions} ariaLabel="Rotoscope tracking controls" size="xs" embedded testId="context-roto-track" />
          <select
            aria-label="Rotoscope matte preview mode"
            data-testid="roto-viewer-preview-select"
            value={maskViewerPreviewMode}
            onChange={(e) => onChangeMaskViewerPreviewMode?.(e.target.value as MaskViewerPreviewMode)}
            className="ml-auto h-6 px-2 rounded-[7px] bg-[#111316] border border-[#262A31] text-[10px] text-[#F1F2F4] shrink-0 cursor-pointer"
          >
            {MASK_VIEWER_PREVIEW_OPTIONS.map((pm) => (
              <option key={pm.id} value={pm.id} className="bg-[#191C20]">
                {pm.label}
              </option>
            ))}
          </select>
        </div>
      );
    }

    if (activeSector === 'shapes') {
      const shapeItems: UnifiedActionItem[] = [
        { id: 'rectangle', label: 'Rect', icon: Square, onClick: () => addQuickShape('rectangle') },
        { id: 'rounded-rect', label: 'Rounded', onClick: () => addQuickShape('rounded-rect') },
        { id: 'ellipse', label: 'Ellipse', icon: Circle, onClick: () => addQuickShape('ellipse') },
        { id: 'circle', label: 'Circle', onClick: () => addQuickShape('circle') },
        { id: 'polygon', label: 'Polygon', icon: Shapes, onClick: () => addQuickShape('polygon') },
        { id: 'star', label: 'Star', icon: Star, onClick: () => addQuickShape('star') },
        { id: 'line', label: 'Line', onClick: () => addQuickShape('line') },
        { id: 'arrow', label: 'Arrow', onClick: () => addQuickShape('arrow') },
        { id: 'bezier', label: 'Path', icon: PenTool, onClick: () => addQuickShape('bezier') },
        { id: 'freehand', label: 'Freehand', icon: Brush, onClick: () => addQuickShape('freehand') },
      ];
      return (
        <div className="flex items-center gap-2 min-w-0 w-full overflow-x-auto no-scrollbar">
          <span className="text-[10px] font-medium uppercase tracking-wider text-[#A8B0BA] shrink-0">Shape Layer</span>
          <UnifiedActionStrip items={shapeItems} ariaLabel="Add vector shape layers" size="xs" embedded testId="context-shapes-bar" />
          {onToggleShapeAnchor && (
            <button
              type="button"
              onClick={onToggleShapeAnchor}
              title="Toggle optional shape anchor point indicator"
              className={`ml-auto h-6 px-2 rounded-[7px] border text-[10px] shrink-0 cursor-pointer transition-colors ${
                showShapeAnchor
                  ? 'bg-[#282E35] border-[#8298B0] text-white'
                  : 'bg-[#111316] border-[#262A31] text-[#A8AFB8] hover:text-white'
              }`}
            >
              Anchor
            </button>
          )}
        </div>
      );
    }

    if (activeSector === 'text') {
      const isTextClip = Boolean(selectedClip && selectedClip.kind === 'text' && selectedClip.text);
      const txt = selectedClip?.text;
      const items: UnifiedActionItem[] = [
        { id: 'add-text', label: 'New Text Layer', icon: Type, onClick: onAddTitleClip },
        {
          id: 'align-left',
          label: 'Left',
          icon: AlignLeft,
          active: txt?.align === 'left',
          disabled: !isTextClip,
          onClick: () =>
            selectedClip &&
            onUpdateClip(selectedClip.id, (c) => (c.text ? { ...c, text: { ...c.text, align: 'left' } } : c)),
        },
        {
          id: 'align-center',
          label: 'Center',
          icon: AlignCenter,
          active: (txt?.align ?? 'center') === 'center',
          disabled: !isTextClip,
          onClick: () =>
            selectedClip &&
            onUpdateClip(selectedClip.id, (c) => (c.text ? { ...c, text: { ...c.text, align: 'center' } } : c)),
        },
        {
          id: 'align-right',
          label: 'Right',
          icon: AlignRight,
          active: txt?.align === 'right',
          disabled: !isTextClip,
          onClick: () =>
            selectedClip &&
            onUpdateClip(selectedClip.id, (c) => (c.text ? { ...c, text: { ...c.text, align: 'right' } } : c)),
        },
        {
          id: 'bold',
          label: 'Bold',
          icon: Bold,
          active: (txt?.fontWeight ?? 700) >= 700,
          disabled: !isTextClip,
          onClick: () =>
            selectedClip &&
            onUpdateClip(selectedClip.id, (c) =>
              c.text
                ? { ...c, text: { ...c.text, fontWeight: (c.text.fontWeight ?? 700) >= 700 ? 400 : 700 } }
                : c
            ),
        },
        {
          id: 'italic',
          label: 'Italic',
          icon: Italic,
          active: txt?.fontStyle === 'italic',
          disabled: !isTextClip,
          onClick: () =>
            selectedClip &&
            onUpdateClip(selectedClip.id, (c) =>
              c.text
                ? { ...c, text: { ...c.text, fontStyle: c.text.fontStyle === 'italic' ? 'normal' : 'italic' } }
                : c
            ),
        },
      ];
      return (
        <div className="flex items-center gap-2 min-w-0 w-full">
          <span className="text-[10px] font-medium uppercase tracking-wider text-[#A8B0BA] shrink-0">Typography</span>
          <UnifiedActionStrip items={items} ariaLabel="Typography quick controls" size="xs" embedded testId="context-text-bar" />
        </div>
      );
    }

    if (activeSector === 'draw') {
      const drawItems: UnifiedActionItem[] = [
        {
          id: 'standard',
          label: 'Brush',
          icon: Paintbrush,
          active: !paintSettings.selectStrokeMode && (paintSettings.tool === 'standard' || paintSettings.tool === 'brush'),
          onClick: () => onChangePaintSettings({ tool: 'standard', selectStrokeMode: false }),
        },
        {
          id: 'soft-brush',
          label: 'Soft',
          active: !paintSettings.selectStrokeMode && paintSettings.tool === 'soft-brush',
          onClick: () => onChangePaintSettings({ tool: 'soft-brush', hardness: 0.2, selectStrokeMode: false }),
        },
        {
          id: 'pencil',
          label: 'Pencil',
          active: !paintSettings.selectStrokeMode && paintSettings.tool === 'pencil',
          onClick: () => onChangePaintSettings({ tool: 'pencil', hardness: 0.9, selectStrokeMode: false }),
        },
        {
          id: 'ink-pen',
          label: 'Ink',
          active: !paintSettings.selectStrokeMode && paintSettings.tool === 'ink-pen',
          onClick: () => onChangePaintSettings({ tool: 'ink-pen', hardness: 0.95, selectStrokeMode: false }),
        },
        {
          id: 'eraser',
          label: 'Eraser',
          icon: Eraser,
          active: !paintSettings.selectStrokeMode && paintSettings.tool === 'eraser',
          onClick: () => onChangePaintSettings({ tool: 'eraser', selectStrokeMode: false }),
        },
        {
          id: 'clone',
          label: 'Clone',
          icon: Stamp,
          active: !paintSettings.selectStrokeMode && paintSettings.tool === 'clone',
          onClick: () => onChangePaintSettings({ tool: 'clone', selectStrokeMode: false }),
        },
        {
          id: 'select-stroke',
          label: 'Move Stroke',
          icon: MousePointer2,
          active: Boolean(paintSettings.selectStrokeMode),
          onClick: () => onChangePaintSettings({ selectStrokeMode: !paintSettings.selectStrokeMode }),
        },
      ];
      return (
        <div className="flex items-center gap-2 min-w-0 w-full">
          <span className="text-[10px] font-medium uppercase tracking-wider text-[#A8B0BA] shrink-0">Draw</span>
          <UnifiedActionStrip items={drawItems} ariaLabel="Drawing tools" size="xs" embedded testId="context-draw-bar" />
          <span className="ml-auto text-[10px] font-mono tabular-nums text-[#A8B0BA] shrink-0">
            {Math.round(paintSettings.size)}px · {Math.round(paintSettings.opacity * 100)}%
          </span>
        </div>
      );
    }

    // Effects sector
    const fxItems: UnifiedActionItem[] = [
      { id: 'blur', label: '+ Blur', disabled: !isVideoClip, onClick: () => onApplyEffect('gaussian-blur') },
      { id: 'sharpen', label: '+ Sharpen', disabled: !isVideoClip, onClick: () => onApplyEffect('unsharp-mask') },
      { id: 'glow', label: '+ Glow', disabled: !isVideoClip, onClick: () => onApplyEffect('bloom') },
      { id: 'vignette', label: '+ Vignette', disabled: !isVideoClip, onClick: () => onApplyEffect('vignette') },
    ];
    return (
      <div className="flex items-center gap-1.5 min-w-0">
        <UnifiedActionStrip items={fxItems} ariaLabel="Quick effects controls" size="xs" embedded testId="context-effects-bar" />
      </div>
    );
  };

  return (
    <div
      data-testid="unified-edit-toolbar"
      className="h-8 px-2 shrink-0 flex items-center gap-2 rounded-[8px] bg-[#14171C] border border-[#232830] overflow-x-auto no-scrollbar"
    >
      <div className="shrink-0">
        <LiquidGlassSegmentedControl
          options={sectorOptions}
          value={activeSector}
          onChange={onSelectSector}
          ariaLabel="Edit tool navigation"
          size="xs"
          variant="toolbar"
          fullWidth={false}
          testId="edit-tools-nav"
          capsuleTestId="edit-tools-liquid-capsule"
        />
      </div>
      <span className="h-3.5 w-px bg-[#282D35] shrink-0" aria-hidden="true" />
      <div
        data-testid="context-tool-strip"
        className="flex-1 min-w-0 flex items-center overflow-x-auto no-scrollbar"
      >
        {renderContextBar()}
      </div>
      <div className="hidden xl:flex items-center gap-1 shrink-0 pl-1 border-l border-[#282D35]">
        <button
          type="button"
          onClick={onOpenColorLutStudio}
          className="h-6 px-2 rounded-[5px] text-[10px] font-medium text-[#9BA3AE] hover:text-[#F1F2F4] hover:bg-[#1F242C] transition-colors cursor-pointer whitespace-nowrap"
          title="Open Colour Grading & Custom LUT Studio"
        >
          Colour
        </button>
        <button
          type="button"
          onClick={onOpenVfxStudio}
          className="h-6 px-2 rounded-[5px] text-[10px] font-medium text-[#9BA3AE] hover:text-[#F1F2F4] hover:bg-[#1F242C] transition-colors cursor-pointer whitespace-nowrap"
          title="Open Dedicated Node-Based VFX Workspace"
        >
          VFX
        </button>
      </div>
    </div>
  );
});
