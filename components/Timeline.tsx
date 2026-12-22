import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRightFromLine,
  ArrowUp,
  AudioWaveform,
  BoxSelect,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Copy,
  Cpu,
  Edit3,
  Eye,
  EyeOff,
  Film,
  Focus,
  Folder,
  FolderOpen,
  FolderPlus,
  Gauge,
  Hand,
  Layers,
  Link2,
  Lock,
  Magnet,
  Maximize2,
  Minus,
  MoreHorizontal,
  MousePointer2,
  MoveHorizontal,
  PenTool,
  Plus,
  Repeat,
  Scissors,
  SlidersHorizontal,
  Snowflake,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  Waves,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  EDIT_AUDIO_TRACK_ROLES,
  EDIT_VIDEO_TRACK_ROLES,
  TRACK_ROLE_META,
} from '../engine/crossWorkspaceLayers';
import { playbackStore } from '../engine/playbackStore';
import {
  extractAudioTransientFrames,
  framesToTimecode,
  getAvSyncOffsetFrames,
  getDownstreamTrackClipIds,
  snapFrame,
  timecodeToFrames,
} from '../engine/timelineLogic';
import { buildTrackClipIndex, queryVisibleClips } from '../engine/timelineIndex';
import {
  TIMELINE_MAX_ZOOM,
  TIMELINE_MIN_ZOOM,
  TIMELINE_MODE_PRESETS,
  TRACK_MAX_HEIGHT,
  TRACK_MIN_HEIGHT,
  clampTrackHeight,
  clampZoom,
  computeFitRangeViewport,
  computeFitSequenceViewport,
  computeMultiTrackResizedHeights,
  computeRulerTickIntervalFrames,
  computeTimelineToolbarTiers,
  computeVerticalVirtualRange,
  computeZoomAroundAnchor,
  formatZoomLabel,
  getDisplayConfigForMode,
  loadPersistedTimelineLayout,
  resolveEffectiveTrackHeight,
  savePersistedTimelineLayout,
  sliderValueToZoom,
  zoomToSliderValue,
  type TimelineLayoutMode,
} from '../engine/timelineLayout';
import { validateKeyframeExpression } from '../engine/expressionEngine';
import type {
  Clip,
  EditTool,
  EffectType,
  KeyframeableProperty,
  MediaItem,
  ProjectState,
  TimelineInsertMode,
  Track,
  TrackGroup,
  TrackRole,
  TransitionType,
} from '../engine/types';
import {
  LiquidGlassSegmentedControl,
  LiquidGlassToggleButton,
  type GlassOption,
} from './LiquidGlassSelector';
import type { TrimPreviewState } from './TrimPreviewOverlay';
import { KeyframeGraphEditor } from './KeyframeGraphEditor';
import { WorkspaceContextMenu, type ContextMenuEntry } from './WorkspaceContextMenu';

export type TrackHeightMode = TimelineLayoutMode;

const TIMELINE_DENSITY_OPTIONS: GlassOption<TrackHeightMode>[] = [
  { id: 'compact', label: 'Compact', title: TIMELINE_MODE_PRESETS.compact.description, testId: 'timeline-density-compact' },
  { id: 'balanced', label: 'Balanced', title: TIMELINE_MODE_PRESETS.balanced.description, testId: 'timeline-density-balanced' },
  { id: 'expanded', label: 'Expanded', title: TIMELINE_MODE_PRESETS.expanded.description, testId: 'timeline-density-expanded' },
  { id: 'custom', label: 'Custom', title: 'Independent user-defined panel height, track heights, and display settings', testId: 'timeline-density-custom' },
];

const TIMELINE_MODE_OPTIONS: GlassOption<'timeline' | 'vfx-nodes'>[] = [
  { id: 'timeline', label: 'Timeline', title: 'Multi-Track Timeline', testId: 'timeline-mode-timeline' },
  { id: 'vfx-nodes', label: 'VFX Nodes', icon: Cpu, title: 'Switch to Integrated Edit VFX Node Graph', testId: 'switch-to-vfx-nodes' },
];

const TRACK_COLORS = ['', '#D4D4D8', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#EF4444'];

interface TimelineProps {
  project: ProjectState;
  selectedClipId: string | null;
  onSelectClip: (id: string | null) => void;
  activeTool: EditTool;
  onChangeTool: (tool: EditTool) => void;
  snapping: boolean;
  onToggleSnapping: () => void;
  onSeekFrame: (frame: number) => void;
  onMoveClip: (clipId: string, startFrame: number, trackId?: string) => void;
  onTrimClip: (clipId: string, edge: 'left' | 'right', deltaFrames: number) => void;
  onSplitClip: (clipId: string, frame: number) => void;
  onRippleDelete: (clipId: string) => void;
  onDeleteClip: (clipId: string) => void;
  onRollingEdit: (clipId: string, deltaFrames: number) => void;
  onSlipEdit: (clipId: string, deltaFrames: number) => void;
  onSlideEdit: (clipId: string, deltaFrames: number) => void;
  onUpdateTrack: (trackId: string, patch: Partial<Track>) => void;
  onReorderTrack: (trackId: string, direction: -1 | 1) => void;
  onAddTrack: (kind: 'video' | 'audio') => void;
  targetVideoTrackId?: string;
  targetAudioTrackId?: string;
  onChangeTargetTrack?: (kind: 'video' | 'audio', trackId: string) => void;
  onDropMediaOnTrack?: (mediaId: string, trackId: string, frame: number) => void;
  onDropEffectOnClip?: (clipId: string, effectType: EffectType) => void;
  showKeyframeGraph?: boolean;
  onToggleKeyframeGraph?: () => void;
  onSwitchToVfxNodes?: () => void;
  /** Upgraded Advanced Editing, Trimming & Transitions props */
  onRippleTrimClip?: (clipId: string, edge: 'left' | 'right', deltaFrames: number) => void;
  onRateStretchClip?: (clipId: string, edge: 'left' | 'right', deltaFrames: number) => void;
  onDropTransitionOnClip?: (clipId: string, edge: 'in' | 'out', type: TransitionType) => void;
  onDropCustomVfxOnClip?: (clipId: string, customVfxId: string) => void;
  onDropLutOnClip?: (clipId: string, lutId: string) => void;
  onDropAudioPresetOnClip?: (clipId: string, presetId: string) => void;
  onDropTransitionPresetOnClip?: (clipId: string, edge: 'in' | 'out', presetId: string) => void;
  onUpdateClip?: (clipId: string, updater: (clip: Clip) => Clip) => void;
  onTrimPreviewChange?: (preview: TrimPreviewState | null) => void;
  onBladeAtPlayhead?: () => void;
  onTrimStartToPlayhead?: () => void;
  onTrimEndToPlayhead?: () => void;
  onDuplicateClip?: (clipId: string) => void;
  onJoinClip?: (clipId: string) => void;
  onToggleClipEnabled?: (clipId: string) => void;
  onToggleClipReversed?: (clipId: string) => void;
  onFreezeFrame?: (clipId: string) => void;
  onApplyJLCut?: (clipId: string, mode: 'j-cut' | 'l-cut') => void;
  onCloseTrackGaps?: (trackId: string) => void;
  onAddAdjustmentLayer?: () => void;
  onCreateCompoundClip?: () => void;
  onToggleLinkClip?: (clipId: string) => void;
  onToggleGroupClip?: (clipId: string) => void;
  onLiftRange?: () => void;
  onExtractRange?: () => void;
  onJumpAdjacentEdit?: (dir: 'prev' | 'next') => void;
  loopEditMode?: boolean;
  onToggleLoopEditMode?: () => void;
  /** Cross-Workspace Multi-Track & Folder Management */
  onAddTrackRole?: (role: TrackRole, options?: { insertNearTrackId?: string; position?: 'above' | 'below' }) => void;
  onDuplicateTrack?: (trackId: string) => void;
  onDeleteTrack?: (trackId: string) => void;
  onCreateTrackGroup?: (name: string, kind: 'video' | 'audio', trackIds: string[]) => void;
  onToggleTrackGroupCollapsed?: (groupId: string) => void;
  onUngroupTrackGroup?: (groupId: string) => void;
  onAssignTrackToGroup?: (trackId: string, groupId?: string) => void;
  onReplaceClipMedia?: (clipId: string, mediaId: string) => void;
  onSendClipToWorkspace?: (clipId: string, target: 'fusion' | 'color' | 'audio') => void;
  /** Batch multi-selection, A/V Sync & Multi-Sequence support */
  onMoveSelectedClips?: (selectedIds: string[], anchorClipId: string, startFrame: number, trackId?: string) => void;
  onDeleteSelectedClips?: (clipIds: string[]) => void;
  onRippleDeleteSelectedClips?: (clipIds: string[]) => void;
  onToggleSelectedEnabled?: (clipIds: string[]) => void;
  onGroupSelectedClips?: (clipIds: string[]) => void;
  onCompoundSelectedClips?: (clipIds: string[]) => void;
  onResyncClip?: (clipId: string) => void;
  onSelectSequence?: (sequenceId: string) => void;
  onCreateSequence?: () => void;
  onDuplicateSequence?: (sequenceId: string) => void;
  onDeleteSequence?: (sequenceId: string) => void;
  onRenameSequence?: (sequenceId: string, nextName: string) => void;
  onNestSequence?: (sourceSequenceId: string) => void;
  onSetInOutRange?: (inFrame: number, outFrame: number) => void;
  insertMode?: TimelineInsertMode;
  onChangeInsertMode?: (mode: TimelineInsertMode) => void;
  onOpenSequenceSettings?: () => void;
  timelinePanelHeight?: number;
  onRequestTimelineHeight?: (heightPx: number) => void;
}

const TOOL_BUTTONS: { id: EditTool; label: string; shortcut: string; icon: typeof MousePointer2 }[] = [
  { id: 'select', label: 'Select', shortcut: 'V', icon: MousePointer2 },
  { id: 'track-select', label: 'Track Sel', shortcut: 'A', icon: ArrowRightFromLine },
  { id: 'ripple', label: 'Ripple', shortcut: 'B', icon: MoveHorizontal },
  { id: 'roll', label: 'Roll', shortcut: 'N', icon: MoveHorizontal },
  { id: 'rate-stretch', label: 'Rate', shortcut: 'R', icon: Gauge },
  { id: 'razor', label: 'Razor', shortcut: 'C', icon: Scissors },
  { id: 'slip', label: 'Slip', shortcut: 'Y', icon: SlidersHorizontal },
  { id: 'slide', label: 'Slide', shortcut: 'U', icon: MoveHorizontal },
  { id: 'range', label: 'Range', shortcut: 'G', icon: BoxSelect },
  { id: 'pen', label: 'Pen', shortcut: 'P', icon: PenTool },
  { id: 'hand', label: 'Hand', shortcut: 'H', icon: Hand },
  { id: 'zoom', label: 'Zoom', shortcut: 'Z', icon: ZoomIn },
];

/**
 * Single SVG path waveform renderer — replaces 160+ individual DOM <span> nodes per audio clip
 * with 1 GPU-rasterized vector path. Scales seamlessly from compact baseline bars to detailed
 * dual-sided mirrored waveforms when track height is expanded.
 */
const ClipWaveformSvg = memo(function ClipWaveformSvg({
  peaks,
  sampleCount,
  detailed = false,
}: {
  peaks: number[];
  sampleCount: number;
  detailed?: boolean;
}) {
  const pathD = useMemo(() => {
    const count = Math.max(12, Math.min(Math.max(peaks.length, sampleCount), sampleCount));
    if (peaks.length === 0 || count === 0) return '';
    const stepX = 100 / count;
    let d = '';
    for (let i = 0; i < count; i++) {
      const srcIdx = Math.min(peaks.length - 1, Math.floor((i / count) * peaks.length));
      const amp = Math.max(0.08, Math.min(1, peaks[srcIdx]));
      const x = (i * stepX + stepX * 0.5).toFixed(2);
      if (detailed) {
        const half = amp * 13.5;
        d += `M${x} ${(15 - half).toFixed(2)}V${(15 + half).toFixed(2)}`;
      } else {
        const h = Math.max(3, amp * 26);
        d += `M${x} 30V${(30 - h).toFixed(2)}`;
      }
    }
    return d;
  }, [peaks, sampleCount, detailed]);

  if (!pathD) return null;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      className={`absolute inset-x-1 bottom-1 w-[calc(100%-8px)] pointer-events-none ${
        detailed ? 'top-4 h-[calc(100%-28px)] opacity-80' : 'top-3.5 h-[calc(100%-18px)] opacity-65'
      }`}
    >
      {detailed && (
        <line x1="0" y1="15" x2="100" y2="15" stroke="rgba(160,174,192,0.28)" strokeWidth="0.75" vectorEffect="non-scaling-stroke" />
      )}
      <path d={pathD} stroke={detailed ? '#B0BCC9' : '#9298A3'} strokeWidth={detailed ? '1.35' : '1.25'} vectorEffect="non-scaling-stroke" />
    </svg>
  );
});

type TimelineDisplayRow =
  | { type: 'group'; group: TrackGroup; memberCount: number; isAudioDivider: boolean }
  | { type: 'track'; track: Track; indented: boolean; isAudioDivider: boolean };

interface TimelineLanesProps {
  displayRows: TimelineDisplayRow[];
  rowHeights: number[];
  topSpacerPx: number;
  bottomSpacerPx: number;
  startIndex: number;
  endIndex: number;
  clips: Clip[];
  mediaMap: Map<string, MediaItem>;
  fps: number;
  selectedClipId: string | null;
  multiSelectedIds: Set<string>;
  dragHoverTrackId: string | null;
  pxPerFrame: number;
  heightMode: TrackHeightMode;
  activeTool: EditTool;
  visibleStartFrame: number;
  visibleEndFrame: number;
  showThumbnails: boolean;
  showWaveforms: boolean;
  showClipDetails: boolean;
  waveformMaxSamples: number;
  targetVideoTrackId?: string;
  targetAudioTrackId?: string;
  onSelectClip: (id: string | null) => void;
  onClearMultiSelect: () => void;
  onClipContextMenu: (e: React.MouseEvent<HTMLDivElement>, clip: Clip, track: Track) => void;
  onEmptyContextMenu: (e: React.MouseEvent<HTMLDivElement>) => void;
  onClipPointerDown: (
    e: React.PointerEvent<HTMLDivElement>,
    clip: Clip,
    track: Track,
    edge?: 'left' | 'right'
  ) => void;
  onClipPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: () => void;
  onDropMediaOnTrack?: (mediaId: string, trackId: string, clientX: number) => void;
  onDropEffectOnClip?: (clipId: string, effectType: EffectType) => void;
  onDropTransitionOnClip?: (clipId: string, edge: 'in' | 'out', type: TransitionType) => void;
  onDropCustomVfxOnClip?: (clipId: string, customVfxId: string) => void;
  onDropLutOnClip?: (clipId: string, lutId: string) => void;
  onDropAudioPresetOnClip?: (clipId: string, presetId: string) => void;
  onDropTransitionPresetOnClip?: (clipId: string, edge: 'in' | 'out', presetId: string) => void;
}

interface TimelineClipItemProps {
  clip: Clip;
  track: Track;
  trackHeight: number;
  fps: number;
  media?: MediaItem;
  isSelected: boolean;
  isMultiSelected: boolean;
  pxPerFrame: number;
  activeTool: EditTool;
  showThumbnails: boolean;
  showWaveforms: boolean;
  showClipDetails: boolean;
  waveformMaxSamples: number;
  compactDetail: boolean;
  onClipContextMenu: (e: React.MouseEvent<HTMLDivElement>, clip: Clip, track: Track) => void;
  onClipPointerDown: (
    e: React.PointerEvent<HTMLDivElement>,
    clip: Clip,
    track: Track,
    edge?: 'left' | 'right'
  ) => void;
  onClipPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: () => void;
  onDropEffectOnClip?: (clipId: string, effectType: EffectType) => void;
  onDropTransitionOnClip?: (clipId: string, edge: 'in' | 'out', type: TransitionType) => void;
  onDropCustomVfxOnClip?: (clipId: string, customVfxId: string) => void;
  onDropLutOnClip?: (clipId: string, lutId: string) => void;
  onDropAudioPresetOnClip?: (clipId: string, presetId: string) => void;
  onDropTransitionPresetOnClip?: (clipId: string, edge: 'in' | 'out', presetId: string) => void;
  syncOffsetFrames?: number;
}

/**
 * Memoized individual timeline clip block.
 * Isolates React reconciliation so editing Clip A or toggling selection never
 * re-renders sibling clips or recomputes their keyframe markers / waveforms.
 */
const TimelineClipItem = memo(function TimelineClipItem({
  clip,
  track,
  trackHeight,
  fps,
  media,
  isSelected,
  isMultiSelected,
  pxPerFrame,
  activeTool,
  showThumbnails,
  showWaveforms,
  showClipDetails,
  waveformMaxSamples,
  compactDetail,
  syncOffsetFrames = 0,
  onClipContextMenu,
  onClipPointerDown,
  onClipPointerMove,
  onPointerUp,
  onDropEffectOnClip,
  onDropTransitionOnClip,
  onDropCustomVfxOnClip,
  onDropLutOnClip,
  onDropAudioPresetOnClip,
  onDropTransitionPresetOnClip,
}: TimelineClipItemProps) {
  const [dropEdge, setDropEdge] = useState<'in' | 'out' | null>(null);
  const leftPx = clip.startFrame * pxPerFrame;
  const widthPx = Math.max(20, clip.durationFrames * pxPerFrame);
  const isDisabled = clip.enabled === false;
  const speed = clip.speed ?? 1;

  const kfFrames = useMemo(() => {
    const out: number[] = [];
    const lists = Object.values(clip.keyframes);
    for (let i = 0; i < lists.length; i++) {
      const list = lists[i];
      if (!list) continue;
      for (let j = 0; j < list.length; j++) {
        out.push(list[j].frame);
      }
    }
    return out;
  }, [clip.keyframes]);

  const maskKfFrames = useMemo(() => {
    if (!clip.masks || clip.masks.length === 0) return [];
    const seen = new Set<number>();
    for (const m of clip.masks) {
      if (!m.keyframes) continue;
      for (const mkf of m.keyframes) seen.add(mkf.frame);
    }
    return Array.from(seen).sort((a, b) => a - b);
  }, [clip.masks]);

  return (
    <div
      data-testid={`timeline-clip-${clip.id}`}
      onPointerDown={(e) => onClipPointerDown(e, clip, track)}
      onPointerMove={onClipPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={(e) => onClipContextMenu(e, clip, track)}
      onClick={(e) => e.stopPropagation()}
      onDragOver={(e) => {
        const types = e.dataTransfer.types;
        if (clip.kind === 'audio') {
          if (types.includes('application/x-lookout-audio-preset')) {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'copy';
          }
          return;
        }
        const isFx =
          types.includes('application/x-lookout-effect') ||
          types.includes('application/x-lookout-vfx') ||
          types.includes('application/x-lookout-lut');
        const isTr =
          types.includes('application/x-lookout-transition') ||
          types.includes('application/x-lookout-transition-preset');
        if (isFx || isTr) {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'copy';
          if (isTr) {
            const rect = e.currentTarget.getBoundingClientRect();
            setDropEdge(e.clientX - rect.left < rect.width * 0.5 ? 'in' : 'out');
          }
        }
      }}
      onDragLeave={() => setDropEdge(null)}
      onDrop={(e) => {
        setDropEdge(null);
        const audioPresetId = e.dataTransfer.getData('application/x-lookout-audio-preset');
        if (audioPresetId && clip.kind === 'audio' && onDropAudioPresetOnClip) {
          e.preventDefault();
          e.stopPropagation();
          onDropAudioPresetOnClip(clip.id, audioPresetId);
          return;
        }
        const fxType = e.dataTransfer.getData('application/x-lookout-effect') as EffectType;
        if (fxType && clip.kind !== 'audio' && onDropEffectOnClip) {
          e.preventDefault();
          e.stopPropagation();
          onDropEffectOnClip(clip.id, fxType);
          return;
        }
        const customVfxId = e.dataTransfer.getData('application/x-lookout-vfx');
        if (customVfxId && clip.kind !== 'audio' && onDropCustomVfxOnClip) {
          e.preventDefault();
          e.stopPropagation();
          onDropCustomVfxOnClip(clip.id, customVfxId);
          return;
        }
        const lutId = e.dataTransfer.getData('application/x-lookout-lut');
        if (lutId && clip.kind !== 'audio' && onDropLutOnClip) {
          e.preventDefault();
          e.stopPropagation();
          onDropLutOnClip(clip.id, lutId);
          return;
        }
        const trPresetId = e.dataTransfer.getData('application/x-lookout-transition-preset');
        if (trPresetId && clip.kind !== 'audio' && onDropTransitionPresetOnClip) {
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const edge = e.clientX - rect.left < rect.width * 0.5 ? 'in' : 'out';
          onDropTransitionPresetOnClip(clip.id, edge, trPresetId);
          return;
        }
        const trType = e.dataTransfer.getData('application/x-lookout-transition') as TransitionType;
        if (trType && clip.kind !== 'audio' && onDropTransitionOnClip) {
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const edge = e.clientX - rect.left < rect.width * 0.5 ? 'in' : 'out';
          onDropTransitionOnClip(clip.id, edge, trType);
        }
      }}
      style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
      className={`absolute top-1 bottom-1 rounded-[6px] overflow-hidden border transition-colors ${
        activeTool === 'razor' || activeTool === 'pen' || activeTool === 'range'
          ? 'cursor-crosshair'
          : activeTool === 'hand'
            ? 'cursor-grab active:cursor-grabbing'
            : activeTool === 'zoom'
              ? 'cursor-zoom-in'
              : activeTool === 'track-select'
                ? 'cursor-e-resize'
                : 'cursor-grab active:cursor-grabbing'
      } ${isDisabled ? 'opacity-40 saturate-50' : ''} ${
        isSelected || isMultiSelected
          ? 'bg-[#272D34] border-[#8298B0] ring-1 ring-[#8298B0]/55 z-10'
          : clip.isAdjustmentLayer
            ? 'bg-[#2B2836] border-[#5D5378] hover:border-[#786C99]'
            : clip.compoundClips && clip.compoundClips.length > 0
              ? 'bg-[#21302D] border-[#39625A] hover:border-[#4D8075]'
              : clip.kind === 'text'
                ? 'bg-[#2B3038] border-[#4C5562] hover:border-[#8298B0]'
                : clip.kind === 'audio'
                  ? 'bg-[#20292B] border-[#384B50] hover:border-[#536D74]'
                  : 'bg-[#20252B] border-[#303740] hover:border-[#56606D]'
      }`}
    >
      {/* Colour Label Top Accent */}
      {(clip.colorLabel || track.colorLabel || clip.kind === 'text' || clip.kind === 'audio') && (
        <div
          aria-hidden="true"
          style={{
            backgroundColor:
              clip.colorLabel ||
              track.colorLabel ||
              (clip.kind === 'text' ? '#D4D4D8' : clip.kind === 'audio' ? '#52525B' : undefined),
          }}
          className="absolute top-0 inset-x-0 h-[2px] pointer-events-none z-20"
        />
      )}

      {/* Transition Drop Highlight */}
      {dropEdge === 'in' && (
        <div className="absolute left-0 top-0 bottom-0 w-4 bg-white/30 pointer-events-none z-30" />
      )}
      {dropEdge === 'out' && (
        <div className="absolute right-0 top-0 bottom-0 w-4 bg-white/30 pointer-events-none z-30" />
      )}

      {/* Active Transition In / Out Visual Indicators */}
      {clip.kind !== 'audio' && clip.transitionIn.type !== 'none' && (
        <div
          title={`In: ${clip.transitionIn.type} (${clip.transitionIn.durationFrames}f)`}
          style={{ width: `${Math.max(10, Math.min(widthPx * 0.45, clip.transitionIn.durationFrames * pxPerFrame))}px` }}
          className="absolute left-0 top-0 bottom-0 bg-white/15 border-r border-white/25 pointer-events-none z-10"
        />
      )}
      {clip.kind !== 'audio' && clip.transitionOut.type !== 'none' && (
        <div
          title={`Out: ${clip.transitionOut.type} (${clip.transitionOut.durationFrames}f)`}
          style={{ width: `${Math.max(10, Math.min(widthPx * 0.45, clip.transitionOut.durationFrames * pxPerFrame))}px` }}
          className="absolute right-0 top-0 bottom-0 bg-white/15 border-l border-white/25 pointer-events-none z-10"
        />
      )}

      {/* Tiled Video Filmstrip Thumbnail Strip */}
      {showThumbnails && clip.kind === 'video' && (media?.filmstripUrls?.length || media?.thumbnailUrl) && (
        media.filmstripUrls && media.filmstripUrls.length > 0 ? (
          <div
            aria-hidden="true"
            className={`absolute inset-0 flex overflow-hidden pointer-events-none ${
              trackHeight >= 80 ? 'opacity-55' : 'opacity-38'
            }`}
          >
            {(() => {
              const idealTileW = Math.max(48, Math.round(trackHeight * 1.15));
              const tileCount = Math.max(1, Math.min(36, Math.ceil(widthPx / idealTileW)));
              const urls = media.filmstripUrls!;
              return Array.from({ length: tileCount }, (_, i) => {
                const srcIdx = Math.min(urls.length - 1, Math.floor((i / tileCount) * urls.length));
                return (
                  <div
                    key={i}
                    className="flex-1 h-full bg-cover bg-center border-r border-black/30 last:border-r-0"
                    style={{ backgroundImage: `url(${urls[srcIdx]})` }}
                  />
                );
              });
            })()}
          </div>
        ) : (
          <div
            aria-hidden="true"
            className={`absolute inset-0 pointer-events-none ${trackHeight >= 80 ? 'opacity-45' : 'opacity-30'}`}
            style={{
              backgroundImage: `url(${media.thumbnailUrl})`,
              backgroundRepeat: 'repeat-x',
              backgroundSize: 'auto 100%',
              backgroundPosition: 'left center',
            }}
          />
        )
      )}

      {/* Single-Path SVG Audio Waveform + Audio Fade Ramps */}
      {showWaveforms && clip.kind === 'audio' && media?.waveformPeaks && (
        <ClipWaveformSvg
          peaks={media.waveformPeaks}
          detailed={trackHeight >= 72}
          sampleCount={Math.max(16, Math.min(waveformMaxSamples, Math.floor(widthPx / (trackHeight >= 72 ? 3 : 4))))}
        />
      )}
      {clip.kind === 'audio' && clip.audio.fadeInFrames > 0 && (
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          style={{ width: `${Math.min(widthPx * 0.45, clip.audio.fadeInFrames * pxPerFrame)}px` }}
          className="absolute left-0 top-0 bottom-0 h-full pointer-events-none z-10"
        >
          <polygon points="0,0 100,0 0,100" fill="rgba(16,18,22,0.52)" />
          <line x1="0" y1="100" x2="100" y2="0" stroke="rgba(220,232,244,0.65)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      {clip.kind === 'audio' && clip.audio.fadeOutFrames > 0 && (
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          style={{ width: `${Math.min(widthPx * 0.45, clip.audio.fadeOutFrames * pxPerFrame)}px` }}
          className="absolute right-0 top-0 bottom-0 h-full pointer-events-none z-10"
        >
          <polygon points="0,0 100,0 100,100" fill="rgba(16,18,22,0.52)" />
          <line x1="0" y1="0" x2="100" y2="100" stroke="rgba(220,232,244,0.65)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
      )}

      {/* Clip Label & Metadata */}
      <div className="relative z-10 px-1.5 py-0.5 flex items-center justify-between gap-1 text-[10px] leading-tight pointer-events-none">
        <span className={`font-medium text-[#F0F2F5] truncate drop-shadow ${isDisabled ? 'line-through' : ''}`}>
          {clip.kind === 'text' && clip.text?.content ? clip.text.content.split('\n')[0] : clip.name}
        </span>
        {!compactDetail && (
          <span className="font-mono text-[8.5px] text-[#AAB1BA] shrink-0 flex items-center gap-1">
            {clip.isAdjustmentLayer && <span className="text-purple-200">ADJ</span>}
            {clip.compoundClips && clip.compoundClips.length > 0 && <span className="text-emerald-200">COMP</span>}
            {clip.reversed && <span className="text-amber-200">REV</span>}
            {clip.freezeFrameOffset !== undefined && clip.freezeFrameOffset !== null && (
              <span className="text-[#F0F2F5]">HOLD</span>
            )}
            {Math.abs(speed - 1) > 0.02 && <span>{speed.toFixed(2)}×</span>}
            {clip.linkedClipId && <span>LNK</span>}
            {syncOffsetFrames !== 0 && (
              <span
                data-testid={`clip-sync-offset-${clip.id}`}
                title={`A/V out of sync by ${syncOffsetFrames > 0 ? '+' : ''}${syncOffsetFrames} frames`}
                className="px-1 rounded bg-amber-500/25 text-amber-200 border border-amber-400/40"
              >
                {syncOffsetFrames > 0 ? `+${syncOffsetFrames}` : syncOffsetFrames}f
              </span>
            )}
            {clip.groupId && <span>GRP</span>}
            {clip.masks && clip.masks.length > 0 && (
              <span className="text-[#8298B0]">MSK×{clip.masks.length}</span>
            )}
            {(clip.vfxGraph?.nodes.length ?? 0) > 2 && (
              <span className="text-[#8298B0]">VFX</span>
            )}
            {((clip.grading?.colorNodeGraph?.nodes.length ?? 0) > 2 || (clip.grading?.luts?.length ?? 0) > 0) && (
              <span className="text-amber-300">CLR</span>
            )}
            {(clip.audio?.audioNodeGraph?.nodes.length ?? 0) > 2 && (
              <span className="text-emerald-300">AUD</span>
            )}
            {kfFrames.length > 0 && <span className="text-[#E3E7ED]">KF</span>}
            {clip.effects.length > 0 && <span>FX×{clip.effects.length}</span>}
          </span>
        )}
      </div>

      {/* Expanded Mode Rich Metadata Strip */}
      {showClipDetails && trackHeight >= 76 && widthPx >= 110 && (
        <div
          aria-hidden="true"
          className="absolute inset-x-1.5 bottom-4 z-10 flex items-center justify-between gap-2 px-1 py-0.5 rounded-[4px] bg-[#0B0D10]/70 text-[9px] font-mono tabular-nums text-[#B4BCC6] pointer-events-none"
        >
          <span className="truncate">
            {framesToTimecode(clip.durationFrames, fps)} ({clip.durationFrames}f)
          </span>
          <span className="shrink-0 text-[#8D96A3]">
            In {clip.sourceInFrame}f · Out {clip.sourceInFrame + clip.durationFrames}f
          </span>
        </div>
      )}

      {/* Keyframe Indicators */}
      {kfFrames.map((kf, i) => (
        <span
          key={`kf-${kf}-${i}`}
          aria-hidden="true"
          style={{ left: `${Math.min(widthPx - 6, kf * pxPerFrame)}px` }}
          className={`absolute ${trackHeight >= 76 ? 'bottom-1.5 w-2 h-2' : 'bottom-1 w-1.5 h-1.5'} rotate-45 pointer-events-none ${
            activeTool === 'pen' ? 'bg-[#8298B0] ring-1 ring-[#F1F2F4]/60' : 'bg-[#F0F2F5]'
          }`}
        />
      ))}

      {/* Mask & Rotoscope Tracking Keyframe Diamonds */}
      {maskKfFrames.map((mkf) => (
        <span
          key={`mkf-${mkf}`}
          data-testid={`clip-mask-kf-${clip.id}-${mkf}`}
          title={`Mask / Roto Keyframe at F${mkf}`}
          style={{ left: `${Math.min(widthPx - 6, mkf * pxPerFrame)}px` }}
          className={`absolute ${trackHeight >= 76 ? 'bottom-1.5 w-2 h-2' : 'bottom-1 w-1.5 h-1.5'} rotate-45 bg-[#8298B0] border border-[#0D1014] pointer-events-none`}
        />
      ))}

      {/* Left & Right Trim Handles */}
      <div
        onPointerDown={(e) => onClipPointerDown(e, clip, track, 'left')}
        onPointerMove={onClipPointerMove}
        onPointerUp={onPointerUp}
        title="Drag edge to trim clip in-point"
        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/25 z-20 flex items-center justify-center group/trim"
      >
        <span
          aria-hidden="true"
          className={`w-[2px] h-3.5 rounded-full transition-opacity ${
            isSelected ? 'bg-[#F1F2F4]/85 opacity-100' : 'bg-[#F1F2F4]/60 opacity-0 group-hover/trim:opacity-100'
          }`}
        />
      </div>
      <div
        onPointerDown={(e) => onClipPointerDown(e, clip, track, 'right')}
        onPointerMove={onClipPointerMove}
        onPointerUp={onPointerUp}
        title="Drag edge to trim clip out-point"
        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/25 z-20 flex items-center justify-center group/trim"
      >
        <span
          aria-hidden="true"
          className={`w-[2px] h-3.5 rounded-full transition-opacity ${
            isSelected ? 'bg-[#F1F2F4]/85 opacity-100' : 'bg-[#F1F2F4]/60 opacity-0 group-hover/trim:opacity-100'
          }`}
        />
      </div>
    </div>
  );
});

/**
 * Memoized track lanes decoupled from `playheadFrame`.
 * During 30/60fps playback or scrubbing, only the GPU-composited playhead transform updates —
 * ZERO clip DOM reconciliation occurs!
 */
const TimelineLanes = memo(function TimelineLanes({
  displayRows,
  rowHeights,
  topSpacerPx,
  bottomSpacerPx,
  startIndex,
  endIndex,
  clips,
  mediaMap,
  fps,
  selectedClipId,
  multiSelectedIds,
  dragHoverTrackId,
  pxPerFrame,
  heightMode,
  activeTool,
  visibleStartFrame,
  visibleEndFrame,
  showThumbnails,
  showWaveforms,
  showClipDetails,
  waveformMaxSamples,
  targetVideoTrackId,
  targetAudioTrackId,
  onSelectClip,
  onClearMultiSelect,
  onClipContextMenu,
  onEmptyContextMenu,
  onClipPointerDown,
  onClipPointerMove,
  onPointerUp,
  onDropMediaOnTrack,
  onDropEffectOnClip,
  onDropTransitionOnClip,
  onDropCustomVfxOnClip,
  onDropLutOnClip,
  onDropAudioPresetOnClip,
  onDropTransitionPresetOnClip,
}: TimelineLanesProps) {
  const clipIndex = useMemo(() => buildTrackClipIndex(clips), [clips]);
  const clipsByTrack = useMemo(() => {
    const map = new Map<string, Clip[]>();
    for (const trackId of clipIndex.buckets.keys()) {
      const visible = queryVisibleClips(clipIndex, trackId, visibleStartFrame, visibleEndFrame);
      if (visible.length > 0) {
        map.set(trackId, visible);
      }
    }
    return map;
  }, [clipIndex, visibleStartFrame, visibleEndFrame]);

  const visibleSlice = displayRows.slice(startIndex, endIndex);
  const compactDetail = heightMode === 'compact';

  return (
    <>
      {topSpacerPx > 0 && <div aria-hidden="true" style={{ height: `${topSpacerPx}px` }} />}
      {visibleSlice.map((row, localIdx) => {
        const globalIdx = startIndex + localIdx;
        if (row.type === 'group') {
          return (
            <div key={`lane-grp-${row.group.id}`}>
              {row.isAudioDivider && (
                <div className="h-1.5 bg-[#101113] border-y border-[#22262C]" aria-hidden="true" />
              )}
              <div
                onContextMenu={onEmptyContextMenu}
                className="h-6 border-b border-[#22262C] bg-[#14171c]/90 flex items-center px-2 text-[9.5px] font-mono text-[#7c8591]"
              >
                <span className="opacity-70">
                  {row.group.name} · {row.memberCount} {row.memberCount === 1 ? 'track' : 'tracks'}
                  {row.group.collapsed ? ' (collapsed)' : ''}
                </span>
              </div>
            </div>
          );
        }

        const { track, isAudioDivider } = row;
        const laneClips = clipsByTrack.get(track.id) ?? [];
        const h = Math.max(TRACK_MIN_HEIGHT, (rowHeights[globalIdx] ?? track.height) - (isAudioDivider ? 6 : 0));
        const isActiveTrack =
          track.kind === 'video' ? targetVideoTrackId === track.id : targetAudioTrackId === track.id;
        const isDragHover = dragHoverTrackId === track.id;

        return (
          <div key={track.id}>
            {isAudioDivider && (
              <div className="h-1.5 bg-[#101113] border-y border-[#22262C]" aria-hidden="true" />
            )}
            <div
              data-track-lane={track.id}
              data-track-kind={track.kind}
              style={{ height: `${h}px` }}
              onContextMenu={onEmptyContextMenu}
              onClick={() => {
                onClearMultiSelect();
                onSelectClip(null);
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-lookout-media')) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                }
              }}
              onDrop={(e) => {
                const mediaId = e.dataTransfer.getData('application/x-lookout-media');
                if (mediaId && onDropMediaOnTrack) {
                  e.preventDefault();
                  onDropMediaOnTrack(mediaId, track.id, e.clientX);
                }
              }}
              className={`relative border-b border-[#22262C] transition-colors ${
                isDragHover
                  ? 'bg-[#8298B0]/25'
                  : isActiveTrack
                    ? 'bg-[#171A1F]'
                    : 'bg-[#111316]'
              }`}
            >
              {laneClips.map((clip) => (
                <TimelineClipItem
                  key={clip.id}
                  clip={clip}
                  track={track}
                  trackHeight={h}
                  fps={fps}
                  media={clip.mediaId ? mediaMap.get(clip.mediaId) : undefined}
                  isSelected={clip.id === selectedClipId}
                  isMultiSelected={multiSelectedIds.has(clip.id)}
                  pxPerFrame={pxPerFrame}
                  activeTool={activeTool}
                  showThumbnails={showThumbnails}
                  showWaveforms={showWaveforms}
                  showClipDetails={showClipDetails}
                  waveformMaxSamples={waveformMaxSamples}
                  compactDetail={compactDetail}
                  syncOffsetFrames={clip.linkedClipId ? getAvSyncOffsetFrames(clips, clip.id) : 0}
                  onClipContextMenu={onClipContextMenu}
                  onClipPointerDown={onClipPointerDown}
                  onClipPointerMove={onClipPointerMove}
                  onPointerUp={onPointerUp}
                  onDropEffectOnClip={onDropEffectOnClip}
                  onDropTransitionOnClip={onDropTransitionOnClip}
                  onDropCustomVfxOnClip={onDropCustomVfxOnClip}
                  onDropLutOnClip={onDropLutOnClip}
                  onDropAudioPresetOnClip={onDropAudioPresetOnClip}
                  onDropTransitionPresetOnClip={onDropTransitionPresetOnClip}
                />
              ))}
            </div>
          </div>
        );
      })}
      {bottomSpacerPx > 0 && <div aria-hidden="true" style={{ height: `${bottomSpacerPx}px` }} />}
    </>
  );
});

export const Timeline = memo(function Timeline({
  project,
  selectedClipId,
  onSelectClip,
  activeTool,
  onChangeTool,
  snapping,
  onToggleSnapping,
  onSeekFrame,
  onMoveClip,
  onTrimClip,
  onSplitClip,
  onRippleDelete,
  onDeleteClip,
  onRollingEdit,
  onSlipEdit,
  onSlideEdit,
  onUpdateTrack,
  onReorderTrack,
  onAddTrack,
  targetVideoTrackId,
  targetAudioTrackId,
  onChangeTargetTrack,
  onDropMediaOnTrack,
  onDropEffectOnClip,
  showKeyframeGraph = false,
  onToggleKeyframeGraph,
  onSwitchToVfxNodes,
  onRippleTrimClip,
  onRateStretchClip,
  onDropTransitionOnClip,
  onDropCustomVfxOnClip,
  onDropLutOnClip,
  onDropAudioPresetOnClip,
  onDropTransitionPresetOnClip,
  onUpdateClip,
  onTrimPreviewChange,
  onBladeAtPlayhead,
  onTrimStartToPlayhead,
  onTrimEndToPlayhead,
  onDuplicateClip,
  onJoinClip,
  onToggleClipEnabled,
  onToggleClipReversed,
  onFreezeFrame,
  onApplyJLCut,
  onCloseTrackGaps,
  onAddAdjustmentLayer,
  onCreateCompoundClip,
  onToggleLinkClip,
  onToggleGroupClip,
  onLiftRange,
  onExtractRange,
  onJumpAdjacentEdit,
  loopEditMode = false,
  onToggleLoopEditMode,
  onAddTrackRole,
  onDuplicateTrack,
  onDeleteTrack,
  onCreateTrackGroup,
  onToggleTrackGroupCollapsed,
  onUngroupTrackGroup,
  onAssignTrackToGroup,
  onReplaceClipMedia,
  onSendClipToWorkspace,
  onMoveSelectedClips,
  onDeleteSelectedClips,
  onRippleDeleteSelectedClips,
  onToggleSelectedEnabled,
  onGroupSelectedClips,
  onCompoundSelectedClips,
  onResyncClip,
  onSelectSequence,
  onCreateSequence,
  onDuplicateSequence,
  onDeleteSequence,
  onRenameSequence,
  onNestSequence,
  onSetInOutRange,
  insertMode = 'ripple',
  onChangeInsertMode,
  onOpenSequenceSettings,
  timelinePanelHeight,
  onRequestTimelineHeight,
}: TimelineProps) {
  const persistedRef = useRef(loadPersistedTimelineLayout());
  const [rulerUnit, setRulerUnit] = useState<'tc' | 'frames' | 'sec'>(persistedRef.current.rulerUnit);
  const [keyframeGraphHeight, setKeyframeGraphHeight] = useState(224);
  const [pxPerFrame, setPxPerFrame] = useState<number>(persistedRef.current.pxPerFrame);
  const [marqueeBox, setMarqueeBox] = useState<{
    kind: 'range' | 'zoom';
    startFrame: number;
    endFrame: number;
  } | null>(null);
  const [heightMode, setHeightMode] = useState<TrackHeightMode>(persistedRef.current.layoutMode);
  const [customTrackHeights, setCustomTrackHeights] = useState<Record<string, number>>(
    persistedRef.current.customTrackHeights
  );
  const [selectedTrackIds, setSelectedTrackIds] = useState<Set<string>>(() => new Set());
  const [showThumbnails, setShowThumbnails] = useState<boolean>(persistedRef.current.showThumbnails);
  const [showWaveforms, setShowWaveforms] = useState<boolean>(persistedRef.current.showWaveforms);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const [toolbarWidth, setToolbarWidth] = useState(1280);
  const [snapGuideFrame, setSnapGuideFrame] = useState<number | null>(null);
  const [multiSelectedIds, setMultiSelectedIds] = useState<Set<string>>(() => new Set());
  const [dragHoverTrackId, setDragHoverTrackId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    clip: Clip;
    track: Track;
  } | null>(null);
  const [trackHeaderMenu, setTrackHeaderMenu] = useState<{
    x: number;
    y: number;
    track: Track;
  } | null>(null);
  const [emptyMenu, setEmptyMenu] = useState<{ x: number; y: number } | null>(null);
  const [seqMenuOpen, setSeqMenuOpen] = useState(false);
  const [renamingSeqId, setRenamingSeqId] = useState<string | null>(null);
  const [seqNameDraft, setSeqNameDraft] = useState('');
  const [renamingClipId, setRenamingClipId] = useState<string | null>(null);
  const [clipNameDraft, setClipNameDraft] = useState('');
  const [viewport, setViewport] = useState({ scrollLeft: 0, width: 1600, scrollTop: 0, height: 240 });
  const [showPrecisionBar, setShowPrecisionBar] = useState(false);
  const [timecodeJump, setTimecodeJump] = useState('');
  const [renamingTrackId, setRenamingTrackId] = useState<string | null>(null);
  const [trackNameDraft, setTrackNameDraft] = useState('');

  const toolbarRef = useRef<HTMLDivElement>(null);
  const overflowDropdownRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headersRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const seqDropdownRef = useRef<HTMLDivElement>(null);
  const scrubRafRef = useRef<number | null>(null);
  const pendingScrubXRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const trackResizeRef = useRef<{
    anchorTrackId: string;
    targetIds: string[];
    startY: number;
    origHeights: Record<string, number>;
    liveHeights: Record<string, number>;
  } | null>(null);

  // Persist user's timeline layout preferences independently from project editing data
  useEffect(() => {
    savePersistedTimelineLayout({
      layoutMode: heightMode,
      pxPerFrame,
      showThumbnails,
      showWaveforms,
      customTrackHeights,
      preferredPanelHeight: timelinePanelHeight ?? persistedRef.current.preferredPanelHeight,
      rulerUnit,
    });
  }, [heightMode, pxPerFrame, showThumbnails, showWaveforms, customTrackHeights, timelinePanelHeight, rulerUnit]);

  // Dismiss overflow menu on Escape or outside click
  useEffect(() => {
    if (!overflowMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOverflowMenuOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (overflowDropdownRef.current && !overflowDropdownRef.current.contains(e.target as Node)) {
        setOverflowMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [overflowMenuOpen]);

  // Measure toolbar width so secondary controls gracefully move into the overflow menu
  useEffect(() => {
    const el = toolbarRef.current;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const w = Math.round(el.clientWidth);
        if (w > 0) setToolbarWidth((prev) => (Math.abs(prev - w) > 8 ? w : prev));
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // Dismiss contextual clip menu on Escape or outside click
  useEffect(() => {
    if (!contextMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const onDown = () => setContextMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!seqMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (seqDropdownRef.current && !seqDropdownRef.current.contains(e.target as Node)) {
        setSeqMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [seqMenuOpen]);

  // Latest project ref for drag handlers without invalidating memoized TimelineLanes
  const projectRef = useRef(project);
  projectRef.current = project;
  const pxPerFrameRef = useRef(pxPerFrame);
  pxPerFrameRef.current = pxPerFrame;
  const snappingRef = useRef(snapping);
  snappingRef.current = snapping;
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const selectedClipIdRef = useRef(selectedClipId);
  selectedClipIdRef.current = selectedClipId;
  const multiSelectedIdsRef = useRef(multiSelectedIds);
  multiSelectedIdsRef.current = multiSelectedIds;

  // Smooth logarithmic zoom anchored around a target frame (playhead or cursor)
  const zoomAroundFrame = useCallback(
    (nextZoomRaw: number, anchorFrame: number, anchorViewportX?: number) => {
      const scroller = scrollRef.current;
      const result = computeZoomAroundAnchor(
        nextZoomRaw,
        pxPerFrameRef.current,
        anchorFrame,
        scroller?.scrollLeft ?? 0,
        scroller?.clientWidth ?? 1200,
        anchorViewportX
      );
      pxPerFrameRef.current = result.pxPerFrame;
      setPxPerFrame(result.pxPerFrame);
      if (scroller) {
        requestAnimationFrame(() => {
          if (!scrollRef.current) return;
          scrollRef.current.scrollLeft = result.scrollLeft;
          setViewport((prev) => ({ ...prev, scrollLeft: result.scrollLeft }));
        });
      }
    },
    []
  );

  const handleFitSequence = useCallback(() => {
    const availW = scrollRef.current?.clientWidth ?? 900;
    const fit = computeFitSequenceViewport(projectRef.current.clips, projectRef.current.durationFrames, availW);
    pxPerFrameRef.current = fit.pxPerFrame;
    setPxPerFrame(fit.pxPerFrame);
    requestAnimationFrame(() => {
      if (!scrollRef.current) return;
      scrollRef.current.scrollLeft = fit.scrollLeft;
      setViewport((prev) => ({ ...prev, scrollLeft: fit.scrollLeft }));
    });
  }, []);

  const handleFitSelectedClip = useCallback(() => {
    const target = projectRef.current.clips.find((c) => c.id === selectedClipIdRef.current);
    if (!target) return;
    const availW = scrollRef.current?.clientWidth ?? 900;
    const pad = Math.max(12, Math.round(target.durationFrames * 0.15));
    const fit = computeFitRangeViewport(
      Math.max(0, target.startFrame - pad),
      target.startFrame + target.durationFrames + pad,
      availW,
      36
    );
    pxPerFrameRef.current = fit.pxPerFrame;
    setPxPerFrame(fit.pxPerFrame);
    requestAnimationFrame(() => {
      if (!scrollRef.current) return;
      scrollRef.current.scrollLeft = fit.scrollLeft;
      setViewport((prev) => ({ ...prev, scrollLeft: fit.scrollLeft }));
    });
  }, []);

  const handleFitRange = useCallback(() => {
    const p = projectRef.current;
    if (p.inPoint === null || p.outPoint === null || p.outPoint <= p.inPoint) return;
    const availW = scrollRef.current?.clientWidth ?? 900;
    const pad = Math.max(6, Math.round((p.outPoint - p.inPoint) * 0.1));
    const fit = computeFitRangeViewport(Math.max(0, p.inPoint - pad), p.outPoint + pad, availW, 36);
    pxPerFrameRef.current = fit.pxPerFrame;
    setPxPerFrame(fit.pxPerFrame);
    requestAnimationFrame(() => {
      if (!scrollRef.current) return;
      scrollRef.current.scrollLeft = fit.scrollLeft;
      setViewport((prev) => ({ ...prev, scrollLeft: fit.scrollLeft }));
    });
  }, []);

  const handleZoomToPlayhead = useCallback((targetZoom = 16) => {
    const scroller = scrollRef.current;
    const anchorX = scroller ? Math.round(scroller.clientWidth / 2) : 400;
    zoomAroundFrame(targetZoom, playbackStore.getFrame(), anchorX);
  }, [zoomAroundFrame]);

  // Real layout mode switch: updates track heights, display details, and requests Expanded panel space
  const handleChangeLayoutMode = useCallback(
    (nextMode: TrackHeightMode) => {
      setHeightMode(nextMode);
      if (nextMode === 'custom') {
        setCustomTrackHeights((prev) => {
          const seeded: Record<string, number> = { ...prev };
          for (const t of projectRef.current.tracks) {
            if (seeded[t.id] === undefined) seeded[t.id] = clampTrackHeight(t.height);
          }
          return seeded;
        });
        return;
      }
      const preset = TIMELINE_MODE_PRESETS[nextMode];
      setShowThumbnails(preset.showThumbnails);
      setShowWaveforms(preset.showWaveforms);
      if (nextMode === 'expanded' && onRequestTimelineHeight) {
        if ((timelinePanelHeight ?? 0) < preset.recommendedPanelMinHeight) {
          onRequestTimelineHeight(preset.recommendedPanelMinHeight);
        }
      }
    },
    [onRequestTimelineHeight, timelinePanelHeight]
  );

  // Scoped keyboard zoom shortcuts when timeline focus is not inside a text input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'Z' || e.key === 'z')) {
        e.preventDefault();
        handleFitSequence();
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
        if (selectedClipIdRef.current) {
          e.preventDefault();
          handleFitSelectedClip();
        }
      } else if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        zoomAroundFrame(pxPerFrameRef.current * 1.25, playbackStore.getFrame());
      } else if ((e.ctrlKey || e.metaKey) && (e.key === '-' || e.key === '_')) {
        e.preventDefault();
        zoomAroundFrame(pxPerFrameRef.current * 0.8, playbackStore.getFrame());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleFitSequence, handleFitSelectedClip, zoomAroundFrame]);

  const dragState = useRef<{
    mode:
      | 'move'
      | 'trim-left'
      | 'trim-right'
      | 'ripple-left'
      | 'ripple-right'
      | 'rate-left'
      | 'rate-right'
      | 'roll'
      | 'slip'
      | 'slide'
      | 'scrub';
    clipId?: string;
    origTrackId?: string;
    trackKind?: Track['kind'];
    startX: number;
    startY: number;
    origStartFrame: number;
    lastAppliedDelta: number;
    lastAppliedTrackId?: string;
    moved?: boolean;
    batchClipIds?: string[];
  } | null>(null);

  const surfaceDragRef = useRef<{
    mode: 'hand' | 'zoom' | 'range';
    startClientX: number;
    startClientY: number;
    origScrollLeft: number;
    origScrollTop: number;
    startFrame: number;
    moved: boolean;
  } | null>(null);

  // Imperatively position GPU-composited playhead on every playbackStore tick (ZERO React re-renders!)
  useEffect(() => {
    const applyPos = (frame: number) => {
      const el = playheadRef.current;
      if (el) {
        el.style.transform = `translate3d(${frame * pxPerFrameRef.current}px, 0, 0)`;
      }
    };
    applyPos(playbackStore.getFrame());
    return playbackStore.subscribeFrame(applyPos);
  }, [pxPerFrame]);

  // Measure horizontal & vertical scroll viewport for ruler/clip/track virtualization
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let resizeRaf = 0;
    const updateSize = () => {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        const w = el.clientWidth || 1600;
        const h = el.clientHeight || 240;
        setViewport((prev) =>
          Math.abs(prev.width - w) > 16 || Math.abs(prev.height - h) > 12
            ? { ...prev, width: w, height: h }
            : prev
        );
      });
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      if (scrubRafRef.current !== null) cancelAnimationFrame(scrubRafRef.current);
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  const contentEndFrames = useMemo(
    () => project.clips.reduce((m, c) => Math.max(m, c.startFrame + c.durationFrames), 0),
    [project.clips]
  );
  const totalFrames = Math.max(project.durationFrames + 90, contentEndFrames + 180, 540);
  const timelineWidth = Math.max(960, Math.round(totalFrames * pxPerFrame));
  const fps = project.canvas.fps;

  const { displayRows } = useMemo(() => {
    const v = project.tracks.filter((t) => t.kind === 'video');
    const a = project.tracks.filter((t) => t.kind === 'audio');
    const groups = project.trackGroups ?? [];

    const buildKindRows = (
      tracks: Track[],
      kind: 'video' | 'audio',
      markFirstAsAudioDivider: boolean
    ): TimelineDisplayRow[] => {
      const kindGroups = groups.filter((g) => g.kind === kind);
      const groupById = new Map(kindGroups.map((g) => [g.id, g]));
      const rows: TimelineDisplayRow[] = [];
      const emittedGroups = new Set<string>();
      let firstRow = true;

      for (const track of tracks) {
        const grp = track.groupId ? groupById.get(track.groupId) : undefined;
        if (grp) {
          if (!emittedGroups.has(grp.id)) {
            emittedGroups.add(grp.id);
            const memberCount = tracks.filter((t) => t.groupId === grp.id).length;
            rows.push({
              type: 'group',
              group: grp,
              memberCount,
              isAudioDivider: firstRow && markFirstAsAudioDivider,
            });
            firstRow = false;
          }
          if (!grp.collapsed) {
            rows.push({
              type: 'track',
              track,
              indented: true,
              isAudioDivider: false,
            });
          }
        } else {
          rows.push({
            type: 'track',
            track,
            indented: false,
            isAudioDivider: firstRow && markFirstAsAudioDivider,
          });
          firstRow = false;
        }
      }

      // Render any empty track groups so newly created folders are immediately visible
      for (const grp of kindGroups) {
        if (!emittedGroups.has(grp.id)) {
          rows.push({
            type: 'group',
            group: grp,
            memberCount: 0,
            isAudioDivider: firstRow && markFirstAsAudioDivider,
          });
          firstRow = false;
        }
      }
      return rows;
    };

    const vRows = buildKindRows(v, 'video', false);
    const aRows = buildKindRows(a, 'audio', v.length > 0 && a.length > 0);
    return {
      videoTracks: v,
      audioTracks: a,
      displayRows: [...vRows, ...aRows],
    };
  }, [project.tracks, project.trackGroups]);

  const mediaMap = useMemo(() => {
    const map = new Map<string, MediaItem>();
    for (const m of project.media) map.set(m.id, m);
    return map;
  }, [project.media]);

  const getTrackHeight = useCallback(
    (t: Track) => resolveEffectiveTrackHeight(t, heightMode, customTrackHeights),
    [heightMode, customTrackHeights]
  );

  const displayConfig = useMemo(
    () => getDisplayConfigForMode(heightMode, { showThumbnails, showWaveforms }),
    [heightMode, showThumbnails, showWaveforms]
  );

  const rowHeights = useMemo(
    () =>
      displayRows.map((row) => {
        const dividerH = row.isAudioDivider ? 6 : 0;
        if (row.type === 'group') return 24 + dividerH;
        return getTrackHeight(row.track) + dividerH;
      }),
    [displayRows, getTrackHeight]
  );

  const virtualRows = useMemo(
    () => computeVerticalVirtualRange(rowHeights, viewport.scrollTop, Math.max(120, viewport.height - 24), 180),
    [rowHeights, viewport.scrollTop, viewport.height]
  );

  // Batch resize selected tracks (or all tracks if none selected) without shrinking below readable minimum
  const handleStepTracksHeight = useCallback(
    (deltaPx: number, scope?: 'selected' | 'video' | 'audio' | 'all') => {
      const targetIds = new Set<string>();
      const effectiveScope = scope ?? (selectedTrackIds.size > 0 ? 'selected' : 'all');
      for (const t of projectRef.current.tracks) {
        if (effectiveScope === 'all') targetIds.add(t.id);
        else if (effectiveScope === 'video' && t.kind === 'video') targetIds.add(t.id);
        else if (effectiveScope === 'audio' && t.kind === 'audio') targetIds.add(t.id);
        else if (effectiveScope === 'selected' && selectedTrackIds.has(t.id)) targetIds.add(t.id);
      }
      if (targetIds.size === 0) return;
      const nextHeights = computeMultiTrackResizedHeights(
        projectRef.current.tracks,
        targetIds,
        deltaPx,
        heightMode,
        customTrackHeights
      );
      // Seed un-resized tracks at their current effective heights so switching to custom doesn't jump them
      for (const t of projectRef.current.tracks) {
        if (nextHeights[t.id] === undefined) {
          nextHeights[t.id] = resolveEffectiveTrackHeight(t, heightMode, customTrackHeights);
        }
      }
      setCustomTrackHeights(nextHeights);
      setHeightMode('custom');
    },
    [selectedTrackIds, heightMode, customTrackHeights]
  );

  const handleSetTracksExactHeight = useCallback(
    (heightPx: number, scope: 'video' | 'audio' | 'all' | string) => {
      const clamped = clampTrackHeight(heightPx);
      const nextHeights: Record<string, number> = { ...customTrackHeights };
      for (const t of projectRef.current.tracks) {
        if (nextHeights[t.id] === undefined) {
          nextHeights[t.id] = resolveEffectiveTrackHeight(t, heightMode, customTrackHeights);
        }
        if (
          scope === 'all' ||
          (scope === 'video' && t.kind === 'video') ||
          (scope === 'audio' && t.kind === 'audio') ||
          t.id === scope
        ) {
          nextHeights[t.id] = clamped;
        }
      }
      setCustomTrackHeights(nextHeights);
      setHeightMode('custom');
      if (scope !== 'all' && scope !== 'video' && scope !== 'audio') {
        onUpdateTrack(scope, { height: clamped });
      }
    },
    [customTrackHeights, heightMode, onUpdateTrack]
  );

  const toolbarTiers = useMemo(() => computeTimelineToolbarTiers(toolbarWidth), [toolbarWidth]);
  const hasValidRange =
    project.inPoint !== null && project.outPoint !== null && project.outPoint > project.inPoint;

  const clientXToFrame = useCallback((clientX: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const relX = clientX - rect.left + el.scrollLeft;
    return Math.max(0, Math.round(relX / pxPerFrameRef.current));
  }, []);

  const handleRulerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragState.current = { mode: 'scrub', startX: e.clientX, startY: e.clientY, origStartFrame: 0, lastAppliedDelta: 0 };
      const targetFrame = Math.min(projectRef.current.durationFrames, clientXToFrame(e.clientX));
      playbackStore.setFrame(targetFrame);
    },
    [clientXToFrame]
  );

  const handleRulerPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragState.current?.mode !== 'scrub' || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      pendingScrubXRef.current = e.clientX;
      if (scrubRafRef.current !== null) return;
      scrubRafRef.current = requestAnimationFrame(() => {
        scrubRafRef.current = null;
        if (pendingScrubXRef.current !== null) {
          const targetFrame = Math.min(projectRef.current.durationFrames, clientXToFrame(pendingScrubXRef.current));
          playbackStore.setFrame(targetFrame);
        }
      });
    },
    [clientXToFrame]
  );

  const handleClearMultiSelect = useCallback(() => {
    setMultiSelectedIds(new Set());
  }, []);

  const handleClipContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, clip: Clip, track: Track) => {
      e.preventDefault();
      e.stopPropagation();
      onSelectClip(clip.id);
      setTrackHeaderMenu(null);
      setEmptyMenu(null);
      const x = Math.min(window.innerWidth - 220, Math.max(8, e.clientX));
      const y = Math.min(window.innerHeight - 360, Math.max(8, e.clientY));
      setContextMenu({ x, y, clip, track });
    },
    [onSelectClip]
  );

  const handleEmptyContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu(null);
    setTrackHeaderMenu(null);
    setEmptyMenu({ x: e.clientX, y: e.clientY });
  }, []);

  const handleTrackHeaderContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, track: Track) => {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu(null);
      setEmptyMenu(null);
      setTrackHeaderMenu({ x: e.clientX, y: e.clientY, track });
    },
    []
  );

  const startSurfaceToolDrag = useCallback(
    (e: React.PointerEvent<HTMLElement>, mode: 'hand' | 'zoom' | 'range') => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const startFrame = clientXToFrame(e.clientX);
      surfaceDragRef.current = {
        mode,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origScrollLeft: scroller.scrollLeft,
        origScrollTop: scroller.scrollTop,
        startFrame,
        moved: false,
      };
      if (mode === 'range') {
        setMarqueeBox({ kind: 'range', startFrame, endFrame: startFrame });
      }
    },
    [clientXToFrame]
  );

  const handleSurfacePointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const sdrag = surfaceDragRef.current;
      if (!sdrag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const dx = e.clientX - sdrag.startClientX;
      const dy = e.clientY - sdrag.startClientY;
      if (!sdrag.moved && Math.hypot(dx, dy) >= 4) {
        sdrag.moved = true;
      }
      if (sdrag.mode === 'hand') {
        const scroller = scrollRef.current;
        if (scroller) {
          scroller.scrollLeft = Math.max(0, sdrag.origScrollLeft - dx);
          scroller.scrollTop = Math.max(0, sdrag.origScrollTop - dy);
        }
        return;
      }
      if (sdrag.mode === 'range' || (sdrag.mode === 'zoom' && sdrag.moved)) {
        const curFrame = clientXToFrame(e.clientX);
        setMarqueeBox({
          kind: sdrag.mode,
          startFrame: Math.min(sdrag.startFrame, curFrame),
          endFrame: Math.max(sdrag.startFrame, curFrame),
        });
      }
    },
    [clientXToFrame]
  );

  const handleSurfacePointerUp = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const sdrag = surfaceDragRef.current;
      if (!sdrag) return;
      surfaceDragRef.current = null;
      const scroller = scrollRef.current;
      const endFrame = clientXToFrame(e.clientX);
      const lo = Math.min(sdrag.startFrame, endFrame);
      const hi = Math.max(sdrag.startFrame, endFrame);

      if (sdrag.mode === 'zoom') {
        setMarqueeBox(null);
        const rect = scroller?.getBoundingClientRect();
        const anchorViewX = rect ? e.clientX - rect.left : undefined;
        if (sdrag.moved && hi - lo >= 4 && scroller) {
          const nextZoom = Math.max(0.5, Math.min(8, (scroller.clientWidth - 24) / Math.max(8, hi - lo)));
          setPxPerFrame(nextZoom);
          requestAnimationFrame(() => {
            if (!scrollRef.current) return;
            const targetScroll = Math.max(0, lo * nextZoom - 12);
            scrollRef.current.scrollLeft = targetScroll;
            setViewport((prev) => ({ ...prev, scrollLeft: targetScroll }));
          });
        } else {
          const factor = e.altKey ? 0.74 : 1.35;
          zoomAroundFrame(pxPerFrameRef.current * factor, sdrag.startFrame, anchorViewX);
        }
        return;
      }

      if (sdrag.mode === 'range') {
        setMarqueeBox(null);
        if (hi - lo >= 2) {
          const cur = projectRef.current;
          const lockedSet = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
          const hits = cur.clips
            .filter(
              (c) =>
                !lockedSet.has(c.trackId) &&
                c.startFrame + c.durationFrames > lo &&
                c.startFrame < hi
            )
            .map((c) => c.id);
          setMultiSelectedIds(new Set(hits));
          if (hits.length > 0) onSelectClip(hits[0]);
          onSetInOutRange?.(lo, hi);
        }
      }
    },
    [clientXToFrame, onSelectClip, onSetInOutRange, zoomAroundFrame]
  );

  const handleClipPointerDown = useCallback(
    (
      e: React.PointerEvent<HTMLDivElement>,
      clip: Clip,
      track: Track,
      edge?: 'left' | 'right'
    ) => {
      if (e.button === 2) return; // Context menu handled separately
      const tool = activeToolRef.current;
      if (tool === 'hand' || tool === 'zoom' || tool === 'range') {
        e.stopPropagation();
        startSurfaceToolDrag(e, tool);
        return;
      }
      e.stopPropagation();
      setContextMenu(null);

      // Pen tool toggles or creates keyframe at clicked frame without moving the clip
      if (tool === 'pen' && onUpdateClip) {
        onSelectClip(clip.id);
        if (track.locked) return;
        const clickFrame = clientXToFrame(e.clientX);
        const localFrame = Math.max(0, Math.min(clip.durationFrames, clickFrame - clip.startFrame));
        const prop: KeyframeableProperty = clip.kind === 'audio' ? 'audioVolume' : 'opacity';
        onUpdateClip(clip.id, (c) => {
          const list = [...(c.keyframes[prop] ?? [])];
          const existingIdx = list.findIndex((kf) => Math.abs(kf.frame - localFrame) <= 2);
          if (existingIdx >= 0) {
            list.splice(existingIdx, 1);
          } else {
            const defaultVal = prop === 'audioVolume' ? c.audio.volume : c.transform.opacity;
            list.push({
              id: `kf-${prop}-${localFrame}-${Math.random().toString(36).slice(2, 6)}`,
              frame: localFrame,
              value: defaultVal,
              interpolation: 'linear',
            });
            list.sort((a, b) => a.frame - b.frame);
          }
          const nextKf = { ...c.keyframes };
          if (list.length > 0) nextKf[prop] = list;
          else delete nextKf[prop];
          return { ...c, keyframes: nextKf };
        });
        return;
      }

      // Track Select tool selects this clip + all downstream unlocked clips and starts batch move
      if (tool === 'track-select') {
        const cur = projectRef.current;
        const lockedIds = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
        const downstream = getDownstreamTrackClipIds(cur.clips, track.id, clip.startFrame, e.shiftKey, lockedIds);
        const batch = downstream.length > 0 ? downstream : [clip.id];
        setMultiSelectedIds(new Set(batch));
        onSelectClip(clip.id);
        if (track.locked) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragState.current = {
          mode: 'move',
          clipId: clip.id,
          origTrackId: clip.trackId,
          trackKind: track.kind,
          startX: e.clientX,
          startY: e.clientY,
          origStartFrame: clip.startFrame,
          lastAppliedDelta: 0,
          lastAppliedTrackId: clip.trackId,
          batchClipIds: batch,
        };
        return;
      }

      // Multi-clip selection: Ctrl/Cmd toggles individual clips, Shift range-selects on same track
      if (!edge && (e.ctrlKey || e.metaKey)) {
        setMultiSelectedIds((prev) => {
          const next = new Set(prev);
          if (selectedClipIdRef.current) next.add(selectedClipIdRef.current);
          if (next.has(clip.id)) {
            next.delete(clip.id);
          } else {
            next.add(clip.id);
          }
          return next;
        });
        onSelectClip(clip.id);
        return;
      }
      if (!edge && e.shiftKey && selectedClipIdRef.current) {
        const anchor = projectRef.current.clips.find((c) => c.id === selectedClipIdRef.current);
        if (anchor && anchor.trackId === clip.trackId) {
          const lo = Math.min(anchor.startFrame, clip.startFrame);
          const hi = Math.max(anchor.startFrame + anchor.durationFrames, clip.startFrame + clip.durationFrames);
          const ranged = projectRef.current.clips
            .filter((c) => c.trackId === clip.trackId && c.startFrame >= lo && c.startFrame + c.durationFrames <= hi)
            .map((c) => c.id);
          setMultiSelectedIds(new Set(ranged));
          onSelectClip(clip.id);
          return;
        }
      }

      setMultiSelectedIds(new Set([clip.id]));
      onSelectClip(clip.id);
      if (track.locked) return;

      if (tool === 'razor') {
        const clickFrame = clientXToFrame(e.clientX);
        onSplitClip(clip.id, clickFrame);
        return;
      }

      e.currentTarget.setPointerCapture(e.pointerId);
      let mode: NonNullable<typeof dragState.current>['mode'] = 'move';
      if (edge === 'left') {
        mode = tool === 'ripple' ? 'ripple-left' : tool === 'rate-stretch' ? 'rate-left' : 'trim-left';
      } else if (edge === 'right') {
        mode =
          tool === 'roll'
            ? 'roll'
            : tool === 'ripple'
              ? 'ripple-right'
              : tool === 'rate-stretch'
                ? 'rate-right'
                : 'trim-right';
      } else if (tool === 'slip') {
        mode = 'slip';
      } else if (tool === 'slide') {
        mode = 'slide';
      } else if (tool === 'ripple') {
        mode = 'ripple-right';
      } else if (tool === 'rate-stretch') {
        mode = 'rate-right';
      }

      dragState.current = {
        mode,
        clipId: clip.id,
        origTrackId: clip.trackId,
        trackKind: track.kind,
        startX: e.clientX,
        startY: e.clientY,
        origStartFrame: clip.startFrame,
        lastAppliedDelta: 0,
        lastAppliedTrackId: clip.trackId,
      };
    },
    [clientXToFrame, onSelectClip, onSplitClip, onUpdateClip, startSurfaceToolDrag]
  );

  const emitTrimPreview = useCallback(
    (
      mode: TrimPreviewState['mode'],
      clipId: string,
      totalDelta: number,
      cur: ProjectState
    ) => {
      if (!onTrimPreviewChange) return;
      const clip = cur.clips.find((c) => c.id === clipId);
      if (!clip || clip.kind === 'audio') return;
      const lane = cur.clips
        .filter((c) => c.trackId === clip.trackId && c.id !== clip.id)
        .sort((a, b) => a.startFrame - b.startFrame);
      const prevClip = [...lane].reverse().find((c) => c.startFrame + c.durationFrames <= clip.startFrame + 2) ?? null;
      const nextClip = lane.find((c) => c.startFrame >= clip.startFrame + clip.durationFrames - 2) ?? null;

      if (mode === 'slip') {
        onTrimPreviewChange({
          mode,
          clipId,
          deltaFrames: totalDelta,
          leftClipId: clip.id,
          leftFrame: Math.max(0, clip.sourceInFrame),
          leftLabel: `${clip.name} · In`,
          rightClipId: clip.id,
          rightFrame: Math.max(0, clip.sourceInFrame + clip.durationFrames - 1),
          rightLabel: `${clip.name} · Out`,
        });
      } else if (mode === 'slide') {
        onTrimPreviewChange({
          mode,
          clipId,
          deltaFrames: totalDelta,
          leftClipId: prevClip?.id ?? clip.id,
          leftFrame: prevClip ? prevClip.sourceInFrame + prevClip.durationFrames - 1 : clip.sourceInFrame,
          leftLabel: prevClip ? `${prevClip.name} · Out` : 'Head',
          rightClipId: nextClip?.id ?? clip.id,
          rightFrame: nextClip ? nextClip.sourceInFrame : clip.sourceInFrame + clip.durationFrames - 1,
          rightLabel: nextClip ? `${nextClip.name} · In` : 'Tail',
        });
      } else if (mode === 'trim-left' || mode === 'ripple-left' || mode === 'rate-left') {
        onTrimPreviewChange({
          mode,
          clipId,
          deltaFrames: totalDelta,
          leftClipId: prevClip?.id ?? null,
          leftFrame: prevClip ? prevClip.sourceInFrame + prevClip.durationFrames - 1 : 0,
          leftLabel: prevClip ? `${prevClip.name} · Out` : 'Gap / Black',
          rightClipId: clip.id,
          rightFrame: Math.max(0, clip.sourceInFrame),
          rightLabel: `${clip.name} · In`,
        });
      } else {
        onTrimPreviewChange({
          mode,
          clipId,
          deltaFrames: totalDelta,
          leftClipId: clip.id,
          leftFrame: Math.max(0, clip.sourceInFrame + clip.durationFrames - 1),
          leftLabel: `${clip.name} · Out`,
          rightClipId: nextClip?.id ?? null,
          rightFrame: nextClip ? nextClip.sourceInFrame : 0,
          rightLabel: nextClip ? `${nextClip.name} · In` : 'Gap / Black',
        });
      }
    },
    [onTrimPreviewChange]
  );

  const handleClipPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const st = dragState.current;
      if (!st || !st.clipId || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      // Enforce 3px pointer threshold on clip move to prevent accidental shifts during click selection
      if (st.mode === 'move' && !st.moved) {
        if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) < 3) return;
        st.moved = true;
      }
      const rawDelta = Math.round((e.clientX - st.startX) / pxPerFrameRef.current);
      const stepDelta = rawDelta - st.lastAppliedDelta;

      const cur = projectRef.current;
      if (st.mode === 'move') {
        // Resolve vertical cross-track drag target (compatible unlocked track)
        let nextTrackId = st.lastAppliedTrackId ?? st.origTrackId;
        if (scrollRef.current && st.trackKind) {
          const laneNodes = scrollRef.current.querySelectorAll<HTMLElement>('[data-track-lane]');
          for (let i = 0; i < laneNodes.length; i++) {
            const lane = laneNodes[i];
            const rect = lane.getBoundingClientRect();
            if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
              const tid = lane.dataset.trackLane;
              const tkind = lane.dataset.trackKind;
              const trackObj = cur.tracks.find((t) => t.id === tid);
              if (tid && tkind === st.trackKind && trackObj && !trackObj.locked) {
                nextTrackId = tid;
              }
              break;
            }
          }
        }

        const trackChanged = nextTrackId !== st.lastAppliedTrackId;
        if (stepDelta === 0 && !trackChanged) return;

        let candidate = Math.max(0, st.origStartFrame + rawDelta);
        if (snappingRef.current) {
          const transientFrames = extractAudioTransientFrames(cur.clips, cur.media);
          const res = snapFrame(
            candidate,
            cur.clips,
            st.clipId,
            playbackStore.getFrame(),
            cur.markers.map((m) => m.frame),
            cur.inPoint,
            cur.outPoint,
            6,
            transientFrames
          );
          candidate = res.frame;
          setSnapGuideFrame(res.snapped ? res.frame : null);
        } else {
          setSnapGuideFrame(null);
        }
        setDragHoverTrackId(nextTrackId && nextTrackId !== st.origTrackId ? nextTrackId : null);
        const batchIds = st.batchClipIds ?? (multiSelectedIdsRef.current.has(st.clipId) ? [...multiSelectedIdsRef.current] : null);
        if (batchIds && batchIds.length > 1 && onMoveSelectedClips) {
          onMoveSelectedClips(batchIds, st.clipId, candidate, st.batchClipIds ? st.origTrackId : nextTrackId);
        } else {
          onMoveClip(st.clipId, candidate, nextTrackId);
        }
        st.lastAppliedDelta = rawDelta;
        st.lastAppliedTrackId = nextTrackId;
        return;
      }

      if (stepDelta === 0) return;

      if (st.mode === 'trim-left') {
        onTrimClip(st.clipId, 'left', stepDelta);
        st.lastAppliedDelta = rawDelta;
        emitTrimPreview('trim-left', st.clipId, rawDelta, cur);
      } else if (st.mode === 'trim-right') {
        onTrimClip(st.clipId, 'right', stepDelta);
        st.lastAppliedDelta = rawDelta;
        emitTrimPreview('trim-right', st.clipId, rawDelta, cur);
      } else if (st.mode === 'ripple-left') {
        (onRippleTrimClip ?? onTrimClip)(st.clipId, 'left', stepDelta);
        st.lastAppliedDelta = rawDelta;
        emitTrimPreview('ripple-left', st.clipId, rawDelta, cur);
      } else if (st.mode === 'ripple-right') {
        (onRippleTrimClip ?? onTrimClip)(st.clipId, 'right', stepDelta);
        st.lastAppliedDelta = rawDelta;
        emitTrimPreview('ripple-right', st.clipId, rawDelta, cur);
      } else if (st.mode === 'rate-left') {
        (onRateStretchClip ?? onTrimClip)(st.clipId, 'left', stepDelta);
        st.lastAppliedDelta = rawDelta;
        emitTrimPreview('rate-left', st.clipId, rawDelta, cur);
      } else if (st.mode === 'rate-right') {
        (onRateStretchClip ?? onTrimClip)(st.clipId, 'right', stepDelta);
        st.lastAppliedDelta = rawDelta;
        emitTrimPreview('rate-right', st.clipId, rawDelta, cur);
      } else if (st.mode === 'roll') {
        onRollingEdit(st.clipId, stepDelta);
        st.lastAppliedDelta = rawDelta;
        emitTrimPreview('roll', st.clipId, rawDelta, cur);
      } else if (st.mode === 'slip') {
        onSlipEdit(st.clipId, stepDelta);
        st.lastAppliedDelta = rawDelta;
        emitTrimPreview('slip', st.clipId, rawDelta, cur);
      } else if (st.mode === 'slide') {
        onSlideEdit(st.clipId, stepDelta);
        st.lastAppliedDelta = rawDelta;
        emitTrimPreview('slide', st.clipId, rawDelta, cur);
      }
    },
    [
      emitTrimPreview,
      onMoveClip,
      onMoveSelectedClips,
      onRateStretchClip,
      onRippleTrimClip,
      onRollingEdit,
      onSlideEdit,
      onSlipEdit,
      onTrimClip,
    ]
  );

  const handlePointerUp = useCallback(
    (e?: React.PointerEvent<HTMLElement>) => {
      if (surfaceDragRef.current && e) {
        handleSurfacePointerUp(e);
      }
      const wasScrub = dragState.current?.mode === 'scrub';
      dragState.current = null;
      setSnapGuideFrame(null);
      setDragHoverTrackId(null);
      onTrimPreviewChange?.(null);
      if (wasScrub) {
        onSeekFrame(playbackStore.getFrame());
      }
    },
    [handleSurfacePointerUp, onSeekFrame, onTrimPreviewChange]
  );

  const handleLaneDropMedia = useCallback(
    (mediaId: string, trackId: string, clientX: number) => {
      onDropMediaOnTrack?.(mediaId, trackId, clientXToFrame(clientX));
    },
    [clientXToFrame, onDropMediaOnTrack]
  );

  // Horizontal viewport bounds with overscan buffer (frames)
  const overscanPx = 320;
  const visibleStartFrame = Math.max(0, Math.floor((viewport.scrollLeft - overscanPx) / pxPerFrame));
  const visibleEndFrame = Math.ceil((viewport.scrollLeft + viewport.width + overscanPx) / pxPerFrame);

  const rulerConfig = useMemo(() => computeRulerTickIntervalFrames(pxPerFrame, fps), [pxPerFrame, fps]);
  const tickIntervalFrames = rulerConfig.majorFrames;
  const ticks = useMemo(() => {
    const startTick = Math.floor(visibleStartFrame / tickIntervalFrames) * tickIntervalFrames;
    const endTick = Math.min(totalFrames, visibleEndFrame + tickIntervalFrames);
    const out: number[] = [];
    for (let f = Math.max(0, startTick); f <= endTick; f += tickIntervalFrames) out.push(f);
    return out;
  }, [visibleStartFrame, visibleEndFrame, totalFrames, tickIntervalFrames]);

  const selectedClip = useMemo(
    () => project.clips.find((c) => c.id === selectedClipId) ?? null,
    [project.clips, selectedClipId]
  );
  const animatedProps = useMemo(
    () =>
      selectedClip
        ? (Object.entries(selectedClip.keyframes).filter(([, list]) => (list?.length ?? 0) > 0) as [
            KeyframeableProperty,
            NonNullable<Clip['keyframes'][KeyframeableProperty]>,
          ][])
        : [],
    [selectedClip]
  );

  const animatedMasks = useMemo(
    () =>
      selectedClip
        ? (selectedClip.masks ?? []).filter((m) => (m.keyframes?.length ?? 0) > 0)
        : [],
    [selectedClip]
  );

  // Keyframe Graph Editor selection & expression state (playhead only subscribes while drawer is open)
  const [selectedKfKeys, setSelectedKfKeys] = useState<Set<string>>(() => new Set());
  const [activeCurveProp, setActiveCurveProp] = useState<KeyframeableProperty>('opacity');
  const [graphPlayheadFrame, setGraphPlayheadFrame] = useState<number>(() => playbackStore.getFrame());

  useEffect(() => {
    if (!showKeyframeGraph) return;
    setGraphPlayheadFrame(playbackStore.getFrame());
    return playbackStore.subscribeFrame((f) => setGraphPlayheadFrame(f));
  }, [showKeyframeGraph]);

  const expressedProps = useMemo(
    () =>
      selectedClip?.propertyExpressions
        ? (Object.entries(selectedClip.propertyExpressions)
            .filter(([, expr]) => Boolean(expr && expr.trim()))
            .map(([prop]) => prop as KeyframeableProperty))
        : [],
    [selectedClip]
  );

  const curvePropOptions = useMemo<KeyframeableProperty[]>(() => {
    const base: KeyframeableProperty[] = [
      ...animatedProps.map(([p]) => p),
      ...expressedProps,
      'positionX',
      'positionY',
      'scaleX',
      'rotation',
      'opacity',
      'exposure',
      'audioVolume',
    ];
    return Array.from(new Set(base));
  }, [animatedProps, expressedProps]);

  const resolvedCurveProp: KeyframeableProperty = useMemo(() => {
    if (curvePropOptions.includes(activeCurveProp)) return activeCurveProp;
    return animatedProps[0]?.[0] ?? expressedProps[0] ?? 'opacity';
  }, [activeCurveProp, curvePropOptions, animatedProps, expressedProps]);

  const activeExpressionText = selectedClip?.propertyExpressions?.[resolvedCurveProp] ?? '';
  const expressionValidation = useMemo(
    () => validateKeyframeExpression(activeExpressionText),
    [activeExpressionText]
  );

  const handleSetPropertyExpression = (prop: KeyframeableProperty, nextExpr: string) => {
    if (!selectedClip || !onUpdateClip) return;
    onUpdateClip(selectedClip.id, (c) => {
      const next = { ...(c.propertyExpressions ?? {}) };
      if (!nextExpr.trim()) delete next[prop];
      else next[prop] = nextExpr;
      return { ...c, propertyExpressions: next };
    });
  };


  return (
    <section
      aria-label="Multi-Track Timeline"
      data-testid="timeline-panel"
      className="studio-panel flex flex-col h-full min-h-0 overflow-hidden select-none bg-[#111316]"
    >
      {/* Responsive 4-Group Timeline Toolbar — zero overlap at any window width with overflow menu */}
      <div
        ref={toolbarRef}
        data-testid="timeline-toolbar"
        className="h-10 px-2 bg-[#141619] border-b border-[#1E2229] flex items-center justify-between gap-2 shrink-0 relative"
      >
        {/* GROUP 1: Timeline Navigation & Editing Controls */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
          {toolbarTiers.showModeSwitch && onSwitchToVfxNodes && (
            <>
              <LiquidGlassSegmentedControl
                options={TIMELINE_MODE_OPTIONS}
                value="timeline"
                onChange={(mode) => {
                  if (mode === 'vfx-nodes') onSwitchToVfxNodes();
                }}
                ariaLabel="Bottom deck mode"
                size="xs"
                fullWidth={false}
                capsuleTestId="timeline-mode-capsule"
              />
              <div className="h-4 w-px bg-white/[0.06] shrink-0" aria-hidden="true" />
            </>
          )}

          {/* Active Sequence Switcher */}
          {onSelectSequence && (() => {
            const seqs = project.sequences ?? [];
            const activeSeq = seqs.find((s) => s.id === project.activeSequenceId) ?? seqs[0];
            const seqLabel = activeSeq?.name ?? 'Sequence 1';
            return (
              <div ref={seqDropdownRef} className="relative shrink-0">
                <button
                  type="button"
                  data-testid="sequence-switcher-btn"
                  onClick={() => setSeqMenuOpen((v) => !v)}
                  title={`Active Sequence: ${seqLabel} (${project.canvas.width}×${project.canvas.height} @ ${project.canvas.fps}fps)`}
                  className="h-7 px-2 rounded-[8px] bg-[#1c2026] hover:bg-[#252a32] border border-[#2f3640] text-[11px] font-medium text-[#E8ECF2] flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Clapperboard className="w-3.5 h-3.5 text-[#9EB2C8] shrink-0" />
                  <span className="max-w-[96px] truncate">{seqLabel}</span>
                  {seqs.length > 1 && (
                    <span className="text-[9.5px] font-mono text-[#8A94A2]">({seqs.length})</span>
                  )}
                  <ChevronDown className="w-3 h-3 text-[#8A94A2] shrink-0" />
                </button>
                {seqMenuOpen && (
                  <div
                    role="menu"
                    data-testid="sequence-switcher-menu"
                    className="fixed z-[90] mt-1.5 w-60 py-1.5 modular-context-menu animate-dropdown-in text-[11px] text-[#F0F2F5]"
                    style={{
                      left: `${Math.max(8, seqDropdownRef.current?.getBoundingClientRect().left ?? 16)}px`,
                      top: `${(seqDropdownRef.current?.getBoundingClientRect().bottom ?? 100) + 4}px`,
                    }}
                  >
                    <div className="px-2.5 py-1 text-[9.5px] uppercase tracking-wider text-[#7c8591]">
                      Sequences
                    </div>
                    {seqs.map((seq) => {
                      const isCurrent = seq.id === (activeSeq?.id ?? project.activeSequenceId);
                      return (
                        <div key={seq.id} className="flex items-center px-1.5 gap-1">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onSelectSequence(seq.id);
                              setSeqMenuOpen(false);
                            }}
                            className={`flex-1 px-2 py-1 rounded text-left flex items-center justify-between gap-2 cursor-pointer ${
                              isCurrent ? 'bg-[#252b34] text-white font-medium' : 'hover:bg-[#1f242b] text-[#C8CFD8]'
                            }`}
                          >
                            <span className="truncate">{seq.name}</span>
                            <span className="text-[9.5px] font-mono text-[#7f8896] shrink-0 flex items-center gap-1">
                              {seq.canvas.fps}p
                              {isCurrent && <Check className="w-3 h-3 text-[#9EB2C8]" />}
                            </span>
                          </button>
                          {onNestSequence && !isCurrent && (
                            <button
                              type="button"
                              title={`Nest "${seq.name}" into current timeline`}
                              onClick={() => {
                                onNestSequence(seq.id);
                                setSeqMenuOpen(false);
                              }}
                              className="px-1.5 py-1 rounded text-[9.5px] bg-[#1e242c] hover:bg-[#2a323d] text-[#9EB2C8] cursor-pointer"
                            >
                              Nest
                            </button>
                          )}
                        </div>
                      );
                    })}
                    <div className="border-t border-[#22272f] my-1" />
                    {onCreateSequence && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onCreateSequence();
                          setSeqMenuOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>New Sequence</span>
                      </button>
                    )}
                    {activeSeq && onDuplicateSequence && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onDuplicateSequence(activeSeq.id);
                          setSeqMenuOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center gap-1.5 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Duplicate Sequence</span>
                      </button>
                    )}
                    {activeSeq && onRenameSequence && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setRenamingSeqId(activeSeq.id);
                          setSeqNameDraft(activeSeq.name);
                          setSeqMenuOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center gap-1.5 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Rename Sequence</span>
                      </button>
                    )}
                    {activeSeq && onDeleteSequence && seqs.length > 1 && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onDeleteSequence(activeSeq.id);
                          setSeqMenuOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] text-[#FCA5A5] flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Sequence</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {toolbarTiers.showToolsStrip && (
            <LiquidGlassSegmentedControl
              options={TOOL_BUTTONS.map((tb) => ({
                id: tb.id,
                label: tb.label,
                icon: tb.icon,
                title: `${tb.label} (${tb.shortcut})`,
                testId: `timeline-tool-${tb.id}`,
                hideLabelBelow: '2xl' as const,
              }))}
              value={activeTool}
              onChange={onChangeTool}
              ariaLabel="Timeline editing tools"
              size="xs"
              fullWidth={false}
              testId="timeline-tools-nav"
              capsuleTestId="timeline-tools-capsule"
            />
          )}

          <div className="unified-action-strip curved-nav-glass inline-flex items-center shrink-0">
            <LiquidGlassToggleButton
              size="xs"
              active={snapping}
              onClick={onToggleSnapping}
              data-testid="timeline-snap-btn"
              title="Toggle Magnetic Snapping (S)"
            >
              <Magnet className="w-3.5 h-3.5" />
              {toolbarWidth >= 700 && <span>Snap</span>}
            </LiquidGlassToggleButton>

            {toolbarTiers.showKeyframesBtn && onToggleKeyframeGraph && (
              <LiquidGlassToggleButton
                size="xs"
                active={showKeyframeGraph}
                onClick={onToggleKeyframeGraph}
                data-testid="timeline-keyframes-btn"
                title="Toggle Keyframe Graph Editor"
              >
                <Waves className="w-3.5 h-3.5" />
                <span>Curves</span>
              </LiquidGlassToggleButton>
            )}

            {toolbarTiers.showEditOpsBtn && (
              <LiquidGlassToggleButton
                size="xs"
                active={showPrecisionBar}
                onClick={() => setShowPrecisionBar((v) => !v)}
                data-testid="toggle-precision-edit-bar"
                title="Toggle Precision Edit & Navigation Controls"
              >
                <span>Edit Ops</span>
              </LiquidGlassToggleButton>
            )}
          </div>

          {toolbarTiers.showInsertModeGroup && onChangeInsertMode && (
            <div
              className="inline-flex items-center rounded-[6px] bg-[#13161A] border border-[#2B313A] p-0.5 shrink-0"
              role="group"
              aria-label="Timeline insertion mode"
              data-testid="timeline-insert-mode-group"
            >
              {(
                [
                  ['ripple', 'Ripple', 'Ripple insert at playhead (splits clip if spanning, pushes downstream)'],
                  ['append', 'Append', 'Append full clip to end of target track'],
                  ['overwrite', 'Overwrite', 'Overwrite material at playhead on target track'],
                ] as const
              ).map(([mode, label, title]) => (
                <button
                  key={mode}
                  type="button"
                  title={title}
                  onClick={() => onChangeInsertMode(mode)}
                  className={`h-6 px-1.5 rounded-[4px] text-[10px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    insertMode === mode
                      ? 'bg-[#2C3440] text-[#F0F2F5] border border-[#8298B0]/60'
                      : 'text-[#8C949F] hover:text-[#E5E7EB] border border-transparent'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {toolbarTiers.showSequenceInfoBtn && onOpenSequenceSettings && (
            <button
              type="button"
              onClick={onOpenSequenceSettings}
              title={`Sequence Settings (${project.canvas.width}×${project.canvas.height} · ${project.canvas.fps} fps)`}
              data-testid="timeline-sequence-settings-btn"
              className="h-7 px-2 rounded-[6px] bg-[#16191E] border border-[#2B313A] hover:border-[#8298B0] text-[10px] font-mono tabular-nums text-[#C4CCD4] hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              {project.canvas.width}×{project.canvas.height} · {project.canvas.fps}p
            </button>
          )}

          {toolbarTiers.showRulerUnitBtn && (
            <button
              type="button"
              onClick={() => setRulerUnit((u) => (u === 'tc' ? 'frames' : u === 'frames' ? 'sec' : 'tc'))}
              title="Cycle ruler display unit (Timecode / Frames / Seconds)"
              data-testid="timeline-ruler-unit-btn"
              className="h-7 px-1.5 rounded-[6px] bg-[#16191E] border border-[#2B313A] hover:border-[#8298B0] text-[10px] font-mono uppercase text-[#9BA3AE] hover:text-white cursor-pointer shrink-0"
            >
              {rulerUnit === 'tc' ? 'TC' : rulerUnit === 'frames' ? 'FRM' : 'SEC'}
            </button>
          )}

          {multiSelectedIds.size > 1 && (
            <div className="flex items-center gap-1 shrink-0 pl-1 border-l border-[#272D34]">
              <span
                data-testid="timeline-multi-count"
                className="text-[10.5px] font-mono tabular-nums text-[#F1F3F5] px-1 whitespace-nowrap"
              >
                {multiSelectedIds.size} sel
              </span>
              <button
                type="button"
                onClick={() => {
                  const ids = [...multiSelectedIds];
                  if (onRippleDeleteSelectedClips) onRippleDeleteSelectedClips(ids);
                  else ids.forEach((id) => onRippleDelete(id));
                  setMultiSelectedIds(new Set());
                }}
                title="Ripple Delete Selected Clips"
                className="h-6 px-1.5 rounded-[5px] text-[10px] text-[#CBD2DC] hover:text-white hover:bg-[#272D34] flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" />
                <span>Ripple</span>
              </button>
              <button
                type="button"
                onClick={() => setMultiSelectedIds(new Set())}
                className="h-6 px-1.5 rounded-[5px] text-[10px] text-[#737D88] hover:text-white cursor-pointer whitespace-nowrap"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {/* Right Groups: Display & Layout | Track Creation | Zoom & Overflow */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* GROUP 2: Timeline Display & Layout Settings */}
          {(toolbarTiers.showDisplayToggles || toolbarTiers.showFitButtons || toolbarTiers.showLayoutModeGroup) && (
            <div
              className="flex items-center gap-1 shrink-0 pr-1.5 border-r border-white/[0.07]"
              role="group"
              aria-label="Timeline display and layout"
            >
              {(toolbarTiers.showDisplayToggles || toolbarTiers.showFitButtons) && (
                <div className="unified-action-strip curved-nav-glass inline-flex items-center shrink-0">
                  {toolbarTiers.showDisplayToggles && (
                    <>
                      <button
                        type="button"
                        data-testid="toggle-timeline-thumbnails"
                        aria-pressed={displayConfig.showThumbnails}
                        onClick={() => {
                          setShowThumbnails((v) => !v);
                          if (heightMode !== 'custom') setHeightMode('custom');
                        }}
                        title={displayConfig.showThumbnails ? 'Hide Video Thumbnails' : 'Show Video Thumbnails'}
                        className={`unified-tool-item h-6 px-1.5 flex items-center cursor-pointer ${
                          displayConfig.showThumbnails ? 'unified-tool-item-active text-[#FFFFFF]' : 'text-[#8C949F] hover:text-[#F1F2F4]'
                        }`}
                      >
                        <Film className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        data-testid="toggle-timeline-waveforms"
                        aria-pressed={displayConfig.showWaveforms}
                        onClick={() => {
                          setShowWaveforms((v) => !v);
                          if (heightMode !== 'custom') setHeightMode('custom');
                        }}
                        title={displayConfig.showWaveforms ? 'Hide Audio Waveforms' : 'Show Audio Waveforms'}
                        className={`unified-tool-item h-6 px-1.5 flex items-center cursor-pointer ${
                          displayConfig.showWaveforms ? 'unified-tool-item-active text-[#FFFFFF]' : 'text-[#8C949F] hover:text-[#F1F2F4]'
                        }`}
                      >
                        <AudioWaveform className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  {toolbarTiers.showDisplayToggles && toolbarTiers.showFitButtons && (
                    <span className="h-3.5 w-px bg-white/[0.06] mx-0.5 shrink-0" aria-hidden="true" />
                  )}
                  {toolbarTiers.showFitButtons && (
                    <>
                      <button
                        type="button"
                        data-testid="fit-sequence-btn"
                        onClick={handleFitSequence}
                        title="Fit Entire Sequence (Shift+Z)"
                        className="unified-tool-item h-6 px-1.5 text-[10.5px] text-[#A8AFB8] hover:text-[#F1F2F4] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Fit</span>
                      </button>
                      {selectedClipId && (
                        <button
                          type="button"
                          data-testid="fit-selected-clip-btn"
                          onClick={handleFitSelectedClip}
                          title="Zoom to Selected Clip (Alt+Z)"
                          className="unified-tool-item h-6 px-1.5 text-[10.5px] text-[#A8AFB8] hover:text-[#F1F2F4] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Focus className="w-3.5 h-3.5 shrink-0" />
                          <span>Clip</span>
                        </button>
                      )}
                      {hasValidRange && (
                        <button
                          type="button"
                          data-testid="fit-range-btn"
                          onClick={handleFitRange}
                          title="Zoom to Selected In/Out Range"
                          className="unified-tool-item h-6 px-1.5 text-[10.5px] text-[#A8AFB8] hover:text-[#F1F2F4] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <BoxSelect className="w-3.5 h-3.5 shrink-0" />
                          <span>I/O</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}

              {toolbarTiers.showLayoutModeGroup && (
                <LiquidGlassSegmentedControl
                  options={TIMELINE_DENSITY_OPTIONS.map((opt) => ({
                    ...opt,
                    label: toolbarTiers.showLayoutModeLabels ? opt.label : opt.id === 'custom' ? 'Cus' : opt.label.slice(0, 3),
                  }))}
                  value={heightMode}
                  onChange={handleChangeLayoutMode}
                  ariaLabel="Timeline track height layout mode"
                  size="xs"
                  variant="unified"
                  fullWidth={false}
                  testId="timeline-density-nav"
                  capsuleTestId="timeline-density-capsule"
                />
              )}
            </div>
          )}

          {/* GROUP 3: Track Creation Controls */}
          <div
            className="unified-action-strip curved-nav-glass inline-flex items-center shrink-0"
            role="group"
            aria-label="Add tracks"
          >
            <button
              type="button"
              data-testid="timeline-add-video-track-btn"
              onClick={() => (onAddTrackRole ? onAddTrackRole('video') : onAddTrack('video'))}
              title="Add Video Track"
              className="unified-tool-item h-6 px-1.5 text-[10.5px] font-medium text-[#A8AFB8] hover:text-[#F1F2F4] flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3 shrink-0" />
              <span>V</span>
            </button>
            <button
              type="button"
              data-testid="timeline-add-audio-track-btn"
              onClick={() => (onAddTrackRole ? onAddTrackRole('dialogue') : onAddTrack('audio'))}
              title="Add Audio Track"
              className="unified-tool-item h-6 px-1.5 text-[10.5px] font-medium text-[#A8AFB8] hover:text-[#F1F2F4] flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3 shrink-0" />
              <span>A</span>
            </button>
            {onAddTrackRole && (
              <button
                type="button"
                data-testid="timeline-add-track-menu-btn"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setTrackHeaderMenu(null);
                  setContextMenu(null);
                  setEmptyMenu({ x: rect.left, y: rect.bottom + 6 });
                }}
                title="Add Typed Track or Track Folder"
                className="unified-tool-item h-6 px-1.5 text-[10.5px] font-medium text-[#A8AFB8] hover:text-[#F1F2F4] flex items-center cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* GROUP 4: Timeline Zoom Controls + Accessible Overflow Menu */}
          <div
            className="curved-nav-glass rounded-[10px] px-1 py-0.5 flex items-center gap-1 shrink-0"
            role="group"
            aria-label="Timeline zoom controls"
          >
            <button
              type="button"
              data-testid="timeline-zoom-out-btn"
              aria-label="Zoom out timeline"
              title="Zoom Out around Playhead (Ctrl+-)"
              onClick={() => zoomAroundFrame(pxPerFrameRef.current * 0.78, playbackStore.getFrame())}
              className="unified-tool-item w-6 h-6 flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] transition-colors cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            {toolbarTiers.showZoomSlider && (
              <input
                type="range"
                data-testid="timeline-zoom-slider"
                aria-label="Timeline zoom"
                min={0}
                max={100}
                step={0.5}
                value={zoomToSliderValue(pxPerFrame)}
                onChange={(e) =>
                  zoomAroundFrame(sliderValueToZoom(parseFloat(e.target.value)), playbackStore.getFrame())
                }
                className="lookout-slider w-20"
              />
            )}
            <button
              type="button"
              data-testid="timeline-zoom-in-btn"
              aria-label="Zoom in timeline"
              title="Zoom In around Playhead (Ctrl++)"
              onClick={() => zoomAroundFrame(pxPerFrameRef.current * 1.28, playbackStore.getFrame())}
              className="unified-tool-item w-6 h-6 flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] transition-colors cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {toolbarTiers.showZoomLabel && (
              <span
                data-testid="timeline-zoom-readout"
                className="text-[9.5px] font-mono tabular-nums text-[#8F98A4] px-1 min-w-[44px] text-right whitespace-nowrap"
              >
                {formatZoomLabel(pxPerFrame, fps)}
              </span>
            )}
          </div>

          {/* Overflow Menu Trigger — always accessible for secondary & responsive controls */}
          <div ref={overflowDropdownRef} className="relative shrink-0">
            <button
              type="button"
              data-testid="timeline-toolbar-overflow-btn"
              aria-haspopup="menu"
              aria-expanded={overflowMenuOpen}
              aria-label="More timeline controls"
              title="More timeline layout, zoom, and display controls"
              onClick={() => setOverflowMenuOpen((v) => !v)}
              className={`h-7 w-7 rounded-[8px] border flex items-center justify-center cursor-pointer transition-colors ${
                overflowMenuOpen
                  ? 'bg-[#28303B] border-[#8298B0]/60 text-white'
                  : 'bg-[#171A20] border-[#2B313A] text-[#A8AFB8] hover:text-white hover:border-[#414957]'
              }`}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>

            {overflowMenuOpen && (
              <div
                role="menu"
                data-testid="timeline-toolbar-overflow-menu"
                className="fixed z-[95] w-64 py-1.5 modular-context-menu animate-dropdown-in text-[11px] text-[#E6EBF1] max-h-[70vh] overflow-y-auto"
                style={{
                  right: `${Math.max(8, window.innerWidth - (overflowDropdownRef.current?.getBoundingClientRect().right ?? window.innerWidth - 12))}px`,
                  top: `${(overflowDropdownRef.current?.getBoundingClientRect().bottom ?? 100) + 6}px`,
                }}
              >
                {/* Layout Mode */}
                <div className="px-2.5 py-1 text-[9.5px] uppercase tracking-wider text-[#7C8591]">
                  Timeline Layout Mode
                </div>
                <div className="px-2 pb-1.5 grid grid-cols-2 gap-1">
                  {TIMELINE_DENSITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        handleChangeLayoutMode(opt.id);
                        setOverflowMenuOpen(false);
                      }}
                      className={`h-6 px-2 rounded text-[10.5px] text-left cursor-pointer border transition-colors ${
                        heightMode === opt.id
                          ? 'bg-[#2A333E] border-[#8298B0]/70 text-white font-medium'
                          : 'bg-[#16191E] border-[#262C35] text-[#A8AFB8] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Track Height Batch Controls */}
                <div className="border-t border-[#22272F] my-1" />
                <div className="px-2.5 py-1 text-[9.5px] uppercase tracking-wider text-[#7C8591]">
                  Track Heights {selectedTrackIds.size > 0 ? `(${selectedTrackIds.size} selected)` : '(All Tracks)'}
                </div>
                <div className="px-2 pb-1.5 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleStepTracksHeight(-14)}
                    className="flex-1 h-6 rounded bg-[#16191E] border border-[#262C35] hover:border-[#495260] text-[#CBD2DC] text-[10.5px] cursor-pointer"
                  >
                    − Shorter
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepTracksHeight(14)}
                    className="flex-1 h-6 rounded bg-[#16191E] border border-[#262C35] hover:border-[#495260] text-[#CBD2DC] text-[10.5px] cursor-pointer"
                  >
                    + Taller
                  </button>
                </div>
                <div className="px-2 pb-1 grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() => { handleSetTracksExactHeight(40, 'all'); setOverflowMenuOpen(false); }}
                    className="h-6 rounded bg-[#16191E] hover:bg-[#232830] text-[10px] text-[#A8AFB8] hover:text-white cursor-pointer"
                  >
                    Compact
                  </button>
                  <button
                    type="button"
                    onClick={() => { handleSetTracksExactHeight(62, 'video'); handleSetTracksExactHeight(48, 'audio'); setOverflowMenuOpen(false); }}
                    className="h-6 rounded bg-[#16191E] hover:bg-[#232830] text-[10px] text-[#A8AFB8] hover:text-white cursor-pointer"
                  >
                    Normal
                  </button>
                  <button
                    type="button"
                    onClick={() => { handleSetTracksExactHeight(112, 'video'); handleSetTracksExactHeight(90, 'audio'); setOverflowMenuOpen(false); }}
                    className="h-6 rounded bg-[#16191E] hover:bg-[#232830] text-[10px] text-[#A8AFB8] hover:text-white cursor-pointer"
                  >
                    Expanded
                  </button>
                </div>

                {/* Panel Height Presets */}
                {onRequestTimelineHeight && (
                  <>
                    <div className="border-t border-[#22272F] my-1" />
                    <div className="px-2.5 py-1 text-[9.5px] uppercase tracking-wider text-[#7C8591]">
                      Timeline Panel Height
                    </div>
                    <div className="px-2 pb-1 grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() => { onRequestTimelineHeight(200); setOverflowMenuOpen(false); }}
                        className="h-6 rounded bg-[#16191E] hover:bg-[#232830] text-[10px] text-[#A8AFB8] hover:text-white cursor-pointer"
                      >
                        200px
                      </button>
                      <button
                        type="button"
                        onClick={() => { onRequestTimelineHeight(286); setOverflowMenuOpen(false); }}
                        className="h-6 rounded bg-[#16191E] hover:bg-[#232830] text-[10px] text-[#A8AFB8] hover:text-white cursor-pointer"
                      >
                        286px
                      </button>
                      <button
                        type="button"
                        onClick={() => { onRequestTimelineHeight(420); setOverflowMenuOpen(false); }}
                        className="h-6 rounded bg-[#16191E] hover:bg-[#232830] text-[10px] text-[#A8AFB8] hover:text-white cursor-pointer"
                      >
                        420px
                      </button>
                    </div>
                  </>
                )}

                {/* Zoom Actions */}
                <div className="border-t border-[#22272F] my-1" />
                <div className="px-2.5 py-1 text-[9.5px] uppercase tracking-wider text-[#7C8591]">
                  Zoom ({formatZoomLabel(pxPerFrame, fps)})
                </div>
                <button
                  type="button"
                  onClick={() => { handleFitSequence(); setOverflowMenuOpen(false); }}
                  className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center justify-between cursor-pointer"
                >
                  <span>Fit Entire Sequence</span>
                  <span className="text-[9.5px] font-mono text-[#7C8591]">Shift+Z</span>
                </button>
                <button
                  type="button"
                  disabled={!selectedClipId}
                  onClick={() => { handleFitSelectedClip(); setOverflowMenuOpen(false); }}
                  className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] disabled:opacity-40 flex items-center justify-between cursor-pointer"
                >
                  <span>Zoom to Selected Clip</span>
                  <span className="text-[9.5px] font-mono text-[#7C8591]">Alt+Z</span>
                </button>
                <button
                  type="button"
                  disabled={!hasValidRange}
                  onClick={() => { handleFitRange(); setOverflowMenuOpen(false); }}
                  className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] disabled:opacity-40 flex items-center justify-between cursor-pointer"
                >
                  <span>Zoom to Selected Range (I/O)</span>
                  <span className="text-[9.5px] font-mono text-[#7C8591]">I/O</span>
                </button>
                <button
                  type="button"
                  onClick={() => { handleZoomToPlayhead(16); setOverflowMenuOpen(false); }}
                  className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center justify-between cursor-pointer"
                >
                  <span>Frame-Level Zoom at Playhead</span>
                  <span className="text-[9.5px] font-mono text-[#7C8591]">16px/f</span>
                </button>

                {/* Display Toggles & Collapsed Secondary Controls */}
                <div className="border-t border-[#22272F] my-1" />
                <button
                  type="button"
                  onClick={() => {
                    setShowThumbnails((v) => !v);
                    if (heightMode !== 'custom') setHeightMode('custom');
                  }}
                  className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center justify-between cursor-pointer"
                >
                  <span>Video Thumbnails</span>
                  <span className="text-[9.5px] font-mono text-[#8FA1B4]">{displayConfig.showThumbnails ? 'ON' : 'OFF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowWaveforms((v) => !v);
                    if (heightMode !== 'custom') setHeightMode('custom');
                  }}
                  className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center justify-between cursor-pointer"
                >
                  <span>Audio Waveforms</span>
                  <span className="text-[9.5px] font-mono text-[#8FA1B4]">{displayConfig.showWaveforms ? 'ON' : 'OFF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRulerUnit((u) => (u === 'tc' ? 'frames' : u === 'frames' ? 'sec' : 'tc'))}
                  className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center justify-between cursor-pointer"
                >
                  <span>Ruler Display Unit</span>
                  <span className="text-[9.5px] font-mono uppercase text-[#8FA1B4]">
                    {rulerUnit === 'tc' ? 'Timecode' : rulerUnit === 'frames' ? 'Frames' : 'Seconds'}
                  </span>
                </button>
                {onOpenSequenceSettings && (
                  <button
                    type="button"
                    onClick={() => { onOpenSequenceSettings(); setOverflowMenuOpen(false); }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center justify-between cursor-pointer"
                  >
                    <span>Sequence Settings…</span>
                    <span className="text-[9.5px] font-mono text-[#7C8591]">
                      {project.canvas.width}×{project.canvas.height}
                    </span>
                  </button>
                )}
                {onChangeInsertMode && (
                  <>
                    <div className="border-t border-[#22272F] my-1" />
                    <div className="px-2.5 py-1 text-[9.5px] uppercase tracking-wider text-[#7C8591]">
                      Insert Mode
                    </div>
                    <div className="px-2 pb-1 grid grid-cols-3 gap-1">
                      {(['ripple', 'append', 'overwrite'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => { onChangeInsertMode(m); setOverflowMenuOpen(false); }}
                          className={`h-6 rounded text-[10px] capitalize cursor-pointer border ${
                            insertMode === m
                              ? 'bg-[#2A333E] border-[#8298B0]/70 text-white'
                              : 'bg-[#16191E] border-[#262C35] text-[#A8AFB8] hover:text-white'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                <div className="border-t border-[#22272F] my-1" />
                {onToggleKeyframeGraph && (
                  <button
                    type="button"
                    onClick={() => { onToggleKeyframeGraph(); setOverflowMenuOpen(false); }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center justify-between cursor-pointer"
                  >
                    <span>Curve Graph Drawer</span>
                    <span className="text-[9.5px] font-mono text-[#8FA1B4]">{showKeyframeGraph ? 'ON' : 'OFF'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setShowPrecisionBar((v) => !v); setOverflowMenuOpen(false); }}
                  className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center justify-between cursor-pointer"
                >
                  <span>Precision Edit Ops Bar</span>
                  <span className="text-[9.5px] font-mono text-[#8FA1B4]">{showPrecisionBar ? 'ON' : 'OFF'}</span>
                </button>
                {onSwitchToVfxNodes && (
                  <button
                    type="button"
                    onClick={() => { onSwitchToVfxNodes(); setOverflowMenuOpen(false); }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Cpu className="w-3.5 h-3.5 text-[#8FA1B4]" />
                    <span>Switch to VFX Nodes</span>
                  </button>
                )}
                {selectedClipId && (
                  <>
                    <div className="border-t border-[#22272F] my-1" />
                    <button
                      type="button"
                      onClick={() => { onRippleDelete(selectedClipId); setOverflowMenuOpen(false); }}
                      className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] text-[#FCA5A5] cursor-pointer"
                    >
                      Ripple Delete Selected Clip
                    </button>
                    <button
                      type="button"
                      onClick={() => { onDeleteClip(selectedClipId); setOverflowMenuOpen(false); }}
                      className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] text-[#D1D5DB] cursor-pointer"
                    >
                      Lift Delete Selected Clip
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Precision Edit & Navigation Sub-Bar */}
      {showPrecisionBar && (
        <div className="h-8 px-2.5 bg-[#141619] flex items-center gap-1.5 overflow-x-auto shrink-0 text-[10px]">
          {onJumpAdjacentEdit && (
            <>
              <button
                type="button"
                onClick={() => onJumpAdjacentEdit('prev')}
                title="Previous Edit Point (Shift+Up)"
                className="h-6 px-2 rounded-[7px] bg-[#202328] hover:bg-[#252930] text-[#A8AFB8] hover:text-[#FFFFFF] flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => onJumpAdjacentEdit('next')}
                title="Next Edit Point (Shift+Down)"
                className="h-6 px-2 rounded-[6px] bg-[#20252B] hover:bg-[#272D34] text-[#CBD2DC] hover:text-[#FFFFFF] flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
              >
                <span>Edit</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          {onToggleLoopEditMode && (
            <LiquidGlassToggleButton
              size="xs"
              active={loopEditMode}
              onClick={onToggleLoopEditMode}
              title="Loop Playback Around Nearest Edit Point"
              className="shrink-0"
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>Loop Edit</span>
            </LiquidGlassToggleButton>
          )}
          <div className="h-3.5 w-px bg-[#272D34] mx-0.5 shrink-0" />
          {onBladeAtPlayhead && (
            <button type="button" onClick={onBladeAtPlayhead} className="h-6 px-2 rounded-[6px] bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0 transition-colors">
              Blade
            </button>
          )}
          {onTrimStartToPlayhead && (
            <button type="button" onClick={onTrimStartToPlayhead} title="Trim Start to Playhead (Q)" className="h-6 px-2 rounded-[6px] bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0 transition-colors">
              Trim In (Q)
            </button>
          )}
          {onTrimEndToPlayhead && (
            <button type="button" onClick={onTrimEndToPlayhead} title="Trim End to Playhead (W)" className="h-6 px-2 rounded-[6px] bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0 transition-colors">
              Trim Out (W)
            </button>
          )}
          {selectedClip && (
            <>
              {onDuplicateClip && (
                <button type="button" onClick={() => onDuplicateClip(selectedClip.id)} className="h-6 px-2 rounded-[6px] bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] flex items-center gap-1 cursor-pointer shrink-0 transition-colors">
                  <Copy className="w-3.5 h-3.5 text-[#CBD2DC]" />
                  <span>Dup</span>
                </button>
              )}
              {onJoinClip && (
                <button type="button" onClick={() => onJoinClip(selectedClip.id)} className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
                  Join
                </button>
              )}
              {onToggleClipEnabled && (
                <button type="button" onClick={() => onToggleClipEnabled(selectedClip.id)} title="Enable / Disable Clip (D)" className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
                  {selectedClip.enabled === false ? 'Enable' : 'Disable'}
                </button>
              )}
              {onToggleClipReversed && (
                <button type="button" onClick={() => onToggleClipReversed(selectedClip.id)} className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
                  Reverse
                </button>
              )}
              {selectedClip.kind !== 'audio' && onFreezeFrame && (
                <button type="button" onClick={() => onFreezeFrame(selectedClip.id)} className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] flex items-center gap-0.5 cursor-pointer shrink-0">
                  <Snowflake className="w-2.5 h-2.5" />
                  <span>Freeze</span>
                </button>
              )}
              {onApplyJLCut && (
                <>
                  <button type="button" onClick={() => onApplyJLCut(selectedClip.id, 'j-cut')} title="Audio leads video (J-Cut)" className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
                    J-Cut
                  </button>
                  <button type="button" onClick={() => onApplyJLCut(selectedClip.id, 'l-cut')} title="Audio trails video (L-Cut)" className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
                    L-Cut
                  </button>
                </>
              )}
              {onToggleLinkClip && (
                <button type="button" onClick={() => onToggleLinkClip(selectedClip.id)} className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
                  {selectedClip.linkedClipId ? 'Unlink' : 'Link A/V'}
                </button>
              )}
              {onToggleGroupClip && (
                <button type="button" onClick={() => onToggleGroupClip(selectedClip.id)} className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
                  {selectedClip.groupId ? 'Ungroup' : 'Group'}
                </button>
              )}
              {onCloseTrackGaps && (
                <button type="button" onClick={() => onCloseTrackGaps(selectedClip.trackId)} className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
                  Close Gaps
                </button>
              )}
            </>
          )}
          <div className="h-3 w-px bg-[#272D34] mx-0.5 shrink-0" />
          {onAddAdjustmentLayer && (
            <button type="button" onClick={onAddAdjustmentLayer} className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] flex items-center gap-0.5 cursor-pointer shrink-0">
              <Layers className="w-2.5 h-2.5" />
              <span>Adj Layer</span>
            </button>
          )}
          {onCreateCompoundClip && (
            <button type="button" onClick={onCreateCompoundClip} className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
              Compound
            </button>
          )}
          {onLiftRange && (
            <button type="button" onClick={onLiftRange} title="Lift In-Out Range (leaves gap)" className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
              Lift I/O
            </button>
          )}
          {onExtractRange && (
            <button type="button" onClick={onExtractRange} title="Extract In-Out Range (closes gap)" className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[#F0F2F5] cursor-pointer shrink-0">
              Extract I/O
            </button>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!timecodeJump.trim()) return;
              const target = timecodeToFrames(timecodeJump.trim(), fps);
              onSeekFrame(target);
              setTimecodeJump('');
            }}
            className="ml-auto flex items-center gap-1 shrink-0"
          >
            <input
              type="text"
              value={timecodeJump}
              onChange={(e) => setTimecodeJump(e.target.value)}
              placeholder="00:00:00:00"
              aria-label="Jump to timecode"
              className="w-20 h-5 px-1.5 rounded bg-[#15181D] border border-[#303740] font-mono text-[9.5px] text-[#F0F2F5] placeholder:text-[#555D6A]"
            />
            <button type="submit" className="h-5 px-1.5 rounded bg-[#272D34] text-[#F0F2F5] cursor-pointer">
              Go
            </button>
          </form>
        </div>
      )}

      {/* Optional Collapsible & Independently Resizable Multi-Channel Bezier Keyframe Curve Graph Drawer */}
      {showKeyframeGraph && (
        <div
          data-testid="keyframe-graph-drawer"
          style={{ height: `${keyframeGraphHeight}px` }}
          className="relative border-b border-[#22262C] bg-[#191C20] px-3 pb-1.5 pt-2 flex flex-col gap-1.5 shrink-0 min-h-[130px]"
        >
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize Curve Graph height"
            title="Drag to resize Curve Graph height"
            onPointerDown={(e) => {
              e.preventDefault();
              const startY = e.clientY;
              const startH = keyframeGraphHeight;
              const onMove = (ev: PointerEvent) => {
                const next = Math.max(130, Math.min(460, startH + (ev.clientY - startY)));
                setKeyframeGraphHeight(next);
              };
              const onUp = () => {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
              };
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp);
            }}
            className="absolute inset-x-0 top-0 h-1.5 cursor-ns-resize hover:bg-[#8298B0]/40 transition-colors"
          />
          <div className="flex items-center justify-between gap-2 text-[10px] shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-[#F1F2F4] truncate">
                Curve Graph · {selectedClip ? selectedClip.name : 'No Clip Selected'}
              </span>
              {selectedClip && (
                <select
                  aria-label="Curve Property"
                  data-testid="keyframe-curve-prop-select"
                  value={resolvedCurveProp}
                  onChange={(e) => setActiveCurveProp(e.target.value as KeyframeableProperty)}
                  className="h-5 px-1.5 rounded bg-[#111316] border border-[#262A31] font-mono text-[9.5px] text-[#E2E6EC]"
                >
                  {curvePropOptions.map((p) => (
                    <option key={p} value={p} className="bg-[#191C20]">
                      {p}
                    </option>
                  ))}
                </select>
              )}
              <span className="font-mono text-[#A5ABB3] shrink-0 hidden sm:inline">
                {animatedProps.length + animatedMasks.length > 0
                  ? `${animatedProps.length} prop · ${animatedMasks.length} mask${selectedKfKeys.size > 0 ? ` · ${selectedKfKeys.size} sel` : ''}`
                  : 'Drag to marquee · Alt+Drag pan · Wheel zoom'}
              </span>
            </div>
            {onToggleKeyframeGraph && (
              <button
                type="button"
                onClick={onToggleKeyframeGraph}
                aria-label="Collapse Curve Graph"
                title="Collapse Curve Graph"
                className="h-5 px-1.5 rounded text-[10px] text-[#9BA3AE] hover:text-[#FFFFFF] hover:bg-[#252A32] cursor-pointer shrink-0"
              >
                Collapse
              </button>
            )}
          </div>

          {selectedClip ? (
            <>
              <KeyframeGraphEditor
                clip={selectedClip}
                fps={fps}
                playheadFrame={graphPlayheadFrame}
                activeProp={resolvedCurveProp}
                onChangeActiveProp={setActiveCurveProp}
                onUpdateClip={onUpdateClip}
                onSeekFrame={onSeekFrame}
                selectedKfKeys={selectedKfKeys}
                onChangeSelectedKfKeys={setSelectedKfKeys}
              />

              {/* Compact Expression Strip + Mask/Roto Keyframe Track */}
              <div className="flex items-center gap-2 shrink-0">
                <div className="flex-1 min-w-0 h-6 rounded-[6px] bg-[#111316] border border-[#262A31] px-2 flex items-center gap-2">
                  <span className="font-mono text-[9px] text-[#8298B0] shrink-0">fx({resolvedCurveProp})</span>
                  <input
                    type="text"
                    data-testid="keyframe-expression-input"
                    value={activeExpressionText}
                    disabled={!onUpdateClip}
                    onChange={(e) => handleSetPropertyExpression(resolvedCurveProp, e.target.value)}
                    placeholder="e.g. value + wiggle(2, 0.08) * progress"
                    className="flex-1 min-w-0 h-4 px-1.5 rounded bg-[#181B20] border border-[#2A3039] font-mono text-[9px] text-[#F0F2F5] placeholder:text-[#5B6370] focus:outline-none focus:border-[#8298B0]"
                  />
                  <span
                    className={`font-mono text-[8.5px] px-1 rounded shrink-0 ${
                      !activeExpressionText.trim()
                        ? 'text-[#737D88]'
                        : expressionValidation.valid
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-red-500/15 text-red-300'
                    }`}
                    title={expressionValidation.error ?? 'Expression syntax valid'}
                  >
                    {!activeExpressionText.trim() ? 'none' : expressionValidation.valid ? 'ok' : 'err'}
                  </span>
                  {[
                    { label: 'Wiggle', expr: 'value + wiggle(2.5, 0.08)' },
                    { label: 'PingPong', expr: "loopOut('pingpong')" },
                    { label: 'Cycle', expr: "loopOut('cycle')" },
                    { label: 'Sine', expr: 'value + sin(time * 3.14159) * 0.1' },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={!onUpdateClip}
                      onClick={() => handleSetPropertyExpression(resolvedCurveProp, preset.expr)}
                      className="h-4 px-1.5 rounded bg-[#20252B] hover:bg-[#2B323B] border border-[#303740] text-[8.5px] text-[#C8CFD8] shrink-0 cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                  {activeExpressionText && (
                    <button
                      type="button"
                      disabled={!onUpdateClip}
                      onClick={() => handleSetPropertyExpression(resolvedCurveProp, '')}
                      className="h-4 px-1.5 rounded bg-[#20252B] hover:bg-red-500/20 border border-[#303740] text-[8.5px] text-[#9BA3AE] hover:text-red-300 shrink-0 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {animatedMasks.length > 0 && (
                <div className="space-y-0.5 max-h-10 overflow-y-auto shrink-0">
                  {animatedMasks.map((m) => (
                    <div
                      key={m.id}
                      data-testid={`mask-kf-track-${m.id}`}
                      className="h-4 rounded-[5px] bg-[#111316] border border-[#262A31] flex items-center px-2 gap-2 relative"
                    >
                      <span className="text-[9px] font-mono text-[#8298B0] w-28 truncate shrink-0">
                        {m.isRotoscope ? 'Roto' : 'Mask'} · {m.name}
                      </span>
                      <div className="flex-1 h-full relative flex items-center">
                        <div className="w-full h-px bg-[#262A31]" />
                        {(m.keyframes ?? []).map((mkf) => {
                          const pct = Math.max(0, Math.min(100, (mkf.frame / Math.max(1, selectedClip.durationFrames)) * 100));
                          const conf = mkf.confidence ?? m.frameConfidence?.[mkf.frame];
                          const confLabel = conf !== undefined ? ` · Conf ${Math.round(conf * 100)}%` : '';
                          return (
                            <button
                              key={`${m.id}-${mkf.frame}`}
                              type="button"
                              onClick={() => onSeekFrame(selectedClip.startFrame + mkf.frame)}
                              title={`${m.name} at F${mkf.frame}${confLabel}`}
                              style={{ left: `${pct}%` }}
                              className="absolute -ml-1 w-2 h-2 rotate-45 bg-[#8298B0] border border-[#F1F2F4] hover:scale-125 transition-transform cursor-pointer"
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-[11px] text-[#A5ABB3]">
              Select a clip on the timeline to edit its animation curves, Bezier tangents, and expressions.
            </div>
          )}
        </div>
      )}

      {/* Multi-Track Area: Fixed Track Headers + Synchronized Scrollable Ruler & Lanes */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Track Headers Column (wheel forwards smoothly to scrollRef so headers never lock scrolling) */}
        <div
          ref={headersRef}
          id="timeline-track-headers"
          onWheel={(e) => {
            if (!scrollRef.current) return;
            scrollRef.current.scrollTop += e.deltaY;
          }}
          className="w-48 shrink-0 border-r border-[#22262C] bg-[#191C20] flex flex-col overflow-hidden"
        >
          <div className="h-6 px-2 border-b border-[#22262C] bg-[#141619] flex items-center justify-between gap-1 text-[9.5px] font-mono text-[#A5ABB3] shrink-0 sticky top-0 z-20">
            <span className="truncate">
              {selectedTrackIds.size > 0 ? `${selectedTrackIds.size} TRK SEL` : `TRACKS (${project.tracks.length})`}
            </span>
            <div className="flex items-center gap-0.5 shrink-0" role="group" aria-label="Adjust track heights">
              <button
                type="button"
                data-testid="tracks-height-decrease-btn"
                title={selectedTrackIds.size > 0 ? 'Decrease selected track heights' : 'Decrease all track heights'}
                onClick={() => handleStepTracksHeight(-10)}
                className="w-4 h-4 rounded flex items-center justify-center hover:bg-[#272D34] text-[#9BA3AE] hover:text-white cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <button
                type="button"
                data-testid="tracks-height-increase-btn"
                title={selectedTrackIds.size > 0 ? 'Increase selected track heights' : 'Increase all track heights'}
                onClick={() => handleStepTracksHeight(10)}
                className="w-4 h-4 rounded flex items-center justify-center hover:bg-[#272D34] text-[#9BA3AE] hover:text-white cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>

          {virtualRows.topSpacerPx > 0 && (
            <div aria-hidden="true" className="shrink-0" style={{ height: `${virtualRows.topSpacerPx}px` }} />
          )}

          {displayRows.slice(virtualRows.startIndex, virtualRows.endIndex).map((row) => {
            if (row.type === 'group') {
              const grp = row.group;
              return (
                <div key={`hdr-grp-${grp.id}`} className="shrink-0">
                  {row.isAudioDivider && (
                    <div className="h-1.5 bg-[#101113] border-y border-[#22262C]" aria-hidden="true" />
                  )}
                  <div
                    data-testid={`track-group-${grp.id}`}
                    className="h-6 px-2 border-b border-[#22262C] bg-[#16191F] flex items-center justify-between gap-1 text-[10px]"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleTrackGroupCollapsed?.(grp.id)}
                      className="flex items-center gap-1 min-w-0 flex-1 text-left text-[#D7DCE3] hover:text-white cursor-pointer"
                      title={grp.collapsed ? 'Expand Track Folder' : 'Collapse Track Folder'}
                    >
                      {grp.collapsed ? (
                        <ChevronRight className="w-3 h-3 shrink-0 text-[#8B93A0]" />
                      ) : (
                        <ChevronDown className="w-3 h-3 shrink-0 text-[#8B93A0]" />
                      )}
                      {grp.collapsed ? (
                        <Folder className="w-3 h-3 shrink-0 text-[#9BA3AE]" />
                      ) : (
                        <FolderOpen className="w-3 h-3 shrink-0 text-[#C5CCD6]" />
                      )}
                      <span className="truncate font-medium">{grp.name}</span>
                      <span className="text-[9px] font-mono text-[#7c8591] shrink-0">({row.memberCount})</span>
                    </button>
                    {onUngroupTrackGroup && (
                      <button
                        type="button"
                        onClick={() => onUngroupTrackGroup(grp.id)}
                        title="Ungroup Track Folder"
                        className="text-[9px] text-[#7c8591] hover:text-[#F1F2F4] px-1 cursor-pointer shrink-0"
                      >
                        Ungroup
                      </button>
                    )}
                  </div>
                </div>
              );
            }

            const { track, indented, isAudioDivider } = row;
            const isTarget =
              track.kind === 'video' ? targetVideoTrackId === track.id : targetAudioTrackId === track.id;
            const h = getTrackHeight(track);
            const trackGlobalIdx = project.tracks.findIndex((t) => t.id === track.id);
            const roleMeta = track.role ? TRACK_ROLE_META[track.role] : undefined;

            const isTrackSelected = selectedTrackIds.has(track.id);
            return (
              <div key={track.id} className="shrink-0">
                {isAudioDivider && (
                  <div className="h-1.5 bg-[#101113] border-y border-[#22262C]" aria-hidden="true" />
                )}
                <div
                  data-testid={`track-header-${track.id}`}
                  data-track-height={h}
                  onContextMenu={(e) => handleTrackHeaderContextMenu(e, track)}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('button, input, [role="separator"]')) return;
                    setSelectedTrackIds((prev) => {
                      const next = new Set(e.ctrlKey || e.metaKey || e.shiftKey ? prev : []);
                      if (next.has(track.id) && (e.ctrlKey || e.metaKey)) next.delete(track.id);
                      else next.add(track.id);
                      return next;
                    });
                  }}
                  style={{ height: `${h}px` }}
                  className={`relative ${indented ? 'pl-4 pr-2' : 'px-2'} border-b border-[#22262C] flex items-center justify-between gap-1 transition-colors ${
                    isTrackSelected
                      ? 'bg-[#262E38] ring-1 ring-inset ring-[#8298B0]/45'
                      : isTarget
                        ? 'bg-[#202328]'
                        : 'bg-[#191C20] hover:bg-[#202328]'
                  }`}
                >
                  {/* Subtle role/color accent rail */}
                  <div
                    aria-hidden="true"
                    style={{ backgroundColor: track.colorLabel || roleMeta?.color || 'transparent' }}
                    className="absolute left-0 top-0 bottom-0 w-[2.5px] opacity-80"
                  />

                  {/* Track Colour Label Dot (Click to Cycle) */}
                  <button
                    type="button"
                    onClick={() => {
                      const curIdx = TRACK_COLORS.indexOf(track.colorLabel ?? '');
                      const nextColor = TRACK_COLORS[(curIdx + 1) % TRACK_COLORS.length];
                      onUpdateTrack(track.id, { colorLabel: nextColor || undefined });
                    }}
                    title="Cycle Track Colour Label"
                    aria-label={`Cycle colour label for ${track.name}`}
                    style={{ backgroundColor: track.colorLabel || roleMeta?.color || 'rgba(255,255,255,0.16)' }}
                    className="w-2 h-2 rounded-full shrink-0 cursor-pointer hover:scale-125 transition-transform"
                  />

                  <button
                    type="button"
                    onClick={() => onChangeTargetTrack?.(track.kind, track.id)}
                    title={`Target ${track.name} for Insert / Overwrite`}
                    className={`h-5 px-1.5 rounded-[5px] text-[9px] font-mono font-semibold shrink-0 cursor-pointer border transition-colors ${
                      isTarget
                        ? 'liquid-glass-pill-active text-white'
                        : 'bg-[#08080A] text-[#737D88] border-[#303740] hover:text-[#F0F2F5]'
                    }`}
                  >
                    {roleMeta && track.role !== 'video' && track.role !== 'standard'
                      ? roleMeta.shortLabel
                      : track.name.split(' ')[0]}
                  </button>

                  {renamingTrackId === track.id ? (
                    <input
                      type="text"
                      autoFocus
                      value={trackNameDraft}
                      onChange={(e) => setTrackNameDraft(e.target.value)}
                      onBlur={() => {
                        if (trackNameDraft.trim()) onUpdateTrack(track.id, { name: trackNameDraft.trim() });
                        setRenamingTrackId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          if (trackNameDraft.trim()) onUpdateTrack(track.id, { name: trackNameDraft.trim() });
                          setRenamingTrackId(null);
                        } else if (e.key === 'Escape') {
                          setRenamingTrackId(null);
                        }
                      }}
                      className="h-5 px-1 rounded bg-[#15181D] border border-white/30 text-[10px] text-[#F0F2F5] min-w-0 flex-1"
                    />
                  ) : (
                    <span
                      onDoubleClick={() => {
                        setRenamingTrackId(track.id);
                        setTrackNameDraft(track.name);
                      }}
                      title="Double-click to rename track · Right-click for track options"
                      className="text-[10.5px] text-[#AAB1BA] truncate min-w-0 flex-1 pl-0.5 cursor-text"
                    >
                      {track.name.split(' ').slice(1).join(' ') || track.name}
                    </span>
                  )}

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onUpdateTrack(track.id, { syncLock: track.syncLock === false ? true : false })}
                      title={track.syncLock !== false ? 'Sync Lock ON (Ripples in sync)' : 'Sync Lock OFF'}
                      aria-label={`Sync lock ${track.name}`}
                      className={`w-4 h-5 rounded flex items-center justify-center cursor-pointer ${
                        track.syncLock !== false ? 'text-[#AAB1BA]' : 'text-[#4B525E]'
                      }`}
                    >
                      <Link2 className="w-2.5 h-2.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onUpdateTrack(track.id, { locked: !track.locked })}
                      aria-label={`${track.locked ? 'Unlock' : 'Lock'} ${track.name}`}
                      className={`w-5 h-5 rounded-[5px] flex items-center justify-center cursor-pointer ${
                        track.locked ? 'liquid-glass-pill-active text-white' : 'text-[#737D88] hover:text-[#F0F2F5]'
                      }`}
                    >
                      {track.locked ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5" />}
                    </button>

                    {track.kind === 'video' ? (
                      <button
                        type="button"
                        onClick={() => onUpdateTrack(track.id, { visible: !track.visible })}
                        aria-label={`${track.visible ? 'Hide' : 'Show'} ${track.name}`}
                        className={`w-5 h-5 rounded-[5px] flex items-center justify-center cursor-pointer ${
                          !track.visible ? 'bg-[#8298B0]/30 text-[#737D88]' : 'text-[#AAB1BA] hover:text-[#F0F2F5]'
                        }`}
                      >
                        {track.visible ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(track.id, { muted: !track.muted })}
                          aria-label={`${track.muted ? 'Unmute' : 'Mute'} ${track.name}`}
                          className={`w-5 h-5 rounded-[5px] flex items-center justify-center cursor-pointer ${
                            track.muted ? 'liquid-glass-pill-active text-white' : 'text-[#AAB1BA] hover:text-[#F0F2F5]'
                          }`}
                        >
                          {track.muted ? <VolumeX className="w-2.5 h-2.5" /> : <Volume2 className="w-2.5 h-2.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(track.id, { solo: !track.solo })}
                          aria-label={`Solo ${track.name}`}
                          className={`w-5 h-5 rounded-[5px] text-[9px] font-mono font-bold flex items-center justify-center cursor-pointer ${
                            track.solo ? 'liquid-glass-pill-active text-white' : 'text-[#737D88] hover:text-[#F0F2F5]'
                          }`}
                        >
                          S
                        </button>
                      </>
                    )}

                    <div className="flex flex-col ml-0.5">
                      <button
                        type="button"
                        disabled={trackGlobalIdx <= 0}
                        onClick={() => onReorderTrack(track.id, -1)}
                        aria-label={`Move ${track.name} up`}
                        className="w-3.5 h-2.5 rounded flex items-center justify-center text-[#737D88] hover:text-[#F0F2F5] disabled:opacity-20 cursor-pointer"
                      >
                        <ArrowUp className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        disabled={trackGlobalIdx >= project.tracks.length - 1}
                        onClick={() => onReorderTrack(track.id, 1)}
                        aria-label={`Move ${track.name} down`}
                        className="w-3.5 h-2.5 rounded flex items-center justify-center text-[#737D88] hover:text-[#F0F2F5] disabled:opacity-20 cursor-pointer"
                      >
                        <ArrowDown className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>

                  {/* Per-track / multi-track vertical resize drag handle */}
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label={`Resize ${track.name} track height`}
                    title="Drag to resize track height · Shift+Drag resizes all same-kind tracks · Alt+Drag resizes all tracks"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      const targets = e.altKey
                        ? projectRef.current.tracks.map((t) => t.id)
                        : e.shiftKey
                          ? projectRef.current.tracks.filter((t) => t.kind === track.kind).map((t) => t.id)
                          : selectedTrackIds.has(track.id) && selectedTrackIds.size > 1
                            ? [...selectedTrackIds]
                            : [track.id];
                      const origHeights: Record<string, number> = {};
                      for (const t of projectRef.current.tracks) {
                        origHeights[t.id] = resolveEffectiveTrackHeight(t, heightMode, customTrackHeights);
                      }
                      trackResizeRef.current = {
                        anchorTrackId: track.id,
                        targetIds: targets,
                        startY: e.clientY,
                        origHeights,
                        liveHeights: { ...origHeights },
                      };
                    }}
                    onPointerMove={(e) => {
                      const st = trackResizeRef.current;
                      if (!st || st.anchorTrackId !== track.id || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                      const deltaY = e.clientY - st.startY;
                      const nextMap: Record<string, number> = { ...st.origHeights };
                      for (const tid of st.targetIds) {
                        nextMap[tid] = clampTrackHeight((st.origHeights[tid] ?? 62) + deltaY);
                      }
                      st.liveHeights = nextMap;
                      setCustomTrackHeights(nextMap);
                      if (heightMode !== 'custom') setHeightMode('custom');
                    }}
                    onPointerUp={() => {
                      const st = trackResizeRef.current;
                      trackResizeRef.current = null;
                      if (st && st.targetIds.length === 1) {
                        const finalH = st.liveHeights[st.anchorTrackId];
                        if (finalH !== undefined && finalH !== st.origHeights[st.anchorTrackId]) {
                          onUpdateTrack(st.anchorTrackId, { height: clampTrackHeight(finalH) });
                        }
                      }
                    }}
                    className="absolute left-0 right-0 bottom-0 h-1.5 cursor-ns-resize hover:bg-[#8298B0]/60 transition-colors"
                  />
                </div>
              </div>
            );
          })}
          {virtualRows.bottomSpacerPx > 0 && (
            <div aria-hidden="true" className="shrink-0" style={{ height: `${virtualRows.bottomSpacerPx}px` }} />
          )}
          {/* Empty area under track headers supports right-click to add tracks/folders */}
          <div
            onContextMenu={handleEmptyContextMenu}
            onClick={() => setSelectedTrackIds(new Set())}
            className="flex-1 min-h-[24px] bg-[#191C20]"
            title="Right-click to add a track or track folder"
          />
        </div>

        {/* Scrollable Timecode Ruler + Multi-Track Lanes */}
        <div
          ref={scrollRef}
          onWheel={(e) => {
            const scroller = scrollRef.current;
            if (!scroller) return;
            if (e.ctrlKey || e.metaKey || e.altKey) {
              e.preventDefault();
              const rect = scroller.getBoundingClientRect();
              const localX = Math.max(0, e.clientX - rect.left);
              const cursorFrame = Math.max(0, (localX + scroller.scrollLeft) / pxPerFrameRef.current);
              const factor = e.deltaY < 0 ? 1.18 : 0.85;
              zoomAroundFrame(pxPerFrameRef.current * factor, cursorFrame, localX);
            } else if (e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
              e.preventDefault();
              scroller.scrollLeft += e.deltaY;
            }
          }}
          onScroll={(e) => {
            const target = e.currentTarget;
            if (headersRef.current) headersRef.current.scrollTop = target.scrollTop;
            if (scrollRafRef.current === null) {
              scrollRafRef.current = requestAnimationFrame(() => {
                scrollRafRef.current = null;
                const sl = target.scrollLeft;
                const st = target.scrollTop;
                setViewport((prev) =>
                  Math.abs(prev.scrollLeft - sl) > 60 || Math.abs(prev.scrollTop - st) > 28
                    ? { ...prev, scrollLeft: sl, scrollTop: st }
                    : prev
                );
              });
            }
          }}
          className="flex-1 overflow-auto relative bg-[#111316]"
        >
          <div style={{ width: `${timelineWidth}px` }} className="relative min-h-full">
            {/* Timecode Ruler (horizontally virtualized ticks, adaptive from 1f precision to long-form overview) */}
            <div
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handlePointerUp}
              className="h-6 border-b border-[#22262C] bg-[#141619] sticky top-0 z-20 cursor-ew-resize relative"
            >
              {ticks.map((f) => (
                <div
                  key={f}
                  style={{ left: `${f * pxPerFrame}px` }}
                  className="absolute top-0 bottom-0 border-l border-[#343B45] pl-1 pt-0.5 text-[9px] font-mono tabular-nums text-[#A5ABB3] pointer-events-none whitespace-nowrap"
                >
                  {rulerUnit === 'tc'
                    ? framesToTimecode(f, fps)
                    : rulerUnit === 'frames'
                      ? `${f}f`
                      : `${(f / Math.max(1, fps)).toFixed(f % Math.max(1, Math.round(fps)) === 0 ? 0 : 1)}s`}
                </div>
              ))}
              {rulerConfig.subDivisions > 1 &&
                ticks.map((f) => {
                  const subCount = rulerConfig.subDivisions;
                  const subStep = tickIntervalFrames / subCount;
                  return Array.from({ length: subCount - 1 }, (_, i) => {
                    const sf = f + (i + 1) * subStep;
                    if (sf > totalFrames) return null;
                    return (
                      <div
                        key={`sub-${f}-${i}`}
                        aria-hidden="true"
                        style={{ left: `${sf * pxPerFrame}px` }}
                        className="absolute bottom-0 h-1.5 border-l border-[#262C35] pointer-events-none"
                      />
                    );
                  });
                })}

              {/* In / Out Range Bar */}
              {project.inPoint !== null && project.outPoint !== null && project.outPoint > project.inPoint && (
                <div
                  style={{
                    left: `${project.inPoint * pxPerFrame}px`,
                    width: `${(project.outPoint - project.inPoint) * pxPerFrame}px`,
                  }}
                  className="bg-[#8298B0] absolute bottom-0 h-[2px] pointer-events-none"
                />
              )}

              {/* Clickable Markers */}
              {project.markers.map((mk) => (
                <button
                  key={mk.id}
                  type="button"
                  title={`${mk.label} (${framesToTimecode(mk.frame, fps)}) — click to seek`}
                  aria-label={`Jump to marker ${mk.label}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSeekFrame(mk.frame);
                  }}
                  style={{ left: `${mk.frame * pxPerFrame}px` }}
                  className="absolute bottom-0 -ml-1.5 w-2.5 h-2.5 rotate-45 bg-[#F0F2F5] hover:bg-[#8298B0] border border-[#13171C] cursor-pointer transition-colors z-10"
                />
              ))}
            </div>

            {/* Frame-level precision vertical grid when zoomed to >= 14px/frame */}
            {rulerConfig.showFrameGrid && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-6 bottom-0 left-0 right-0 opacity-20"
                style={{
                  backgroundImage: `repeating-linear-gradient(to right, #3A424E 0px, #3A424E 1px, transparent 1px, transparent ${pxPerFrame}px)`,
                }}
              />
            )}

            {/* Interactive Track Lanes Container (supports Hand pan, Zoom marquee, Range I/O selection) */}
            <div
              onPointerDown={(e) => {
                if (e.button === 2) return;
                if (activeTool === 'hand' || activeTool === 'zoom' || activeTool === 'range') {
                  startSurfaceToolDrag(e, activeTool);
                }
              }}
              onPointerMove={handleSurfacePointerMove}
              onPointerUp={handleSurfacePointerUp}
              className={
                activeTool === 'hand'
                  ? 'cursor-grab active:cursor-grabbing'
                  : activeTool === 'zoom'
                    ? 'cursor-zoom-in'
                    : activeTool === 'range'
                      ? 'cursor-crosshair'
                      : ''
              }
            >
              {/* Memoized & Vertically Virtualized Track Lanes (decoupled from playheadFrame) */}
              <TimelineLanes
                displayRows={displayRows}
                rowHeights={rowHeights}
                topSpacerPx={virtualRows.topSpacerPx}
                bottomSpacerPx={virtualRows.bottomSpacerPx}
                startIndex={virtualRows.startIndex}
                endIndex={virtualRows.endIndex}
                clips={project.clips}
                mediaMap={mediaMap}
                fps={fps}
                selectedClipId={selectedClipId}
                multiSelectedIds={multiSelectedIds}
                dragHoverTrackId={dragHoverTrackId}
                pxPerFrame={pxPerFrame}
                heightMode={heightMode}
                activeTool={activeTool}
                visibleStartFrame={visibleStartFrame}
                visibleEndFrame={visibleEndFrame}
                showThumbnails={displayConfig.showThumbnails}
                showWaveforms={displayConfig.showWaveforms}
                showClipDetails={displayConfig.showClipDetails}
                waveformMaxSamples={displayConfig.waveformMaxSamples}
                targetVideoTrackId={targetVideoTrackId}
                targetAudioTrackId={targetAudioTrackId}
                onSelectClip={onSelectClip}
                onClearMultiSelect={handleClearMultiSelect}
                onClipContextMenu={handleClipContextMenu}
                onEmptyContextMenu={handleEmptyContextMenu}
                onClipPointerDown={handleClipPointerDown}
                onClipPointerMove={handleClipPointerMove}
                onPointerUp={() => handlePointerUp()}
                onDropMediaOnTrack={onDropMediaOnTrack ? handleLaneDropMedia : undefined}
                onDropEffectOnClip={onDropEffectOnClip}
                onDropTransitionOnClip={onDropTransitionOnClip}
                onDropCustomVfxOnClip={onDropCustomVfxOnClip}
                onDropLutOnClip={onDropLutOnClip}
                onDropAudioPresetOnClip={onDropAudioPresetOnClip}
                onDropTransitionPresetOnClip={onDropTransitionPresetOnClip}
              />
              {/* Empty timeline bottom area supports right-click to add tracks/folders */}
              <div
                onContextMenu={handleEmptyContextMenu}
                className="min-h-[48px] w-full"
              />
            </div>

            {/* Range Selection / Zoom Marquee Box */}
            {marqueeBox && (
              <div
                aria-hidden="true"
                data-testid={`timeline-marquee-${marqueeBox.kind}`}
                style={{
                  left: `${marqueeBox.startFrame * pxPerFrame}px`,
                  width: `${Math.max(4, (marqueeBox.endFrame - marqueeBox.startFrame) * pxPerFrame)}px`,
                }}
                className={`pointer-events-none absolute top-6 bottom-0 z-25 ${
                  marqueeBox.kind === 'range'
                    ? 'bg-[#8298B0]/18 border-x border-[#8298B0]/70'
                    : 'bg-[#F1F2F4]/10 border border-[#8298B0]/80'
                }`}
              />
            )}

            {/* Magnetic Snap Visual Guide Line */}
            {snapGuideFrame !== null && (
              <div
                aria-hidden="true"
                data-testid="timeline-snap-guide"
                style={{
                  transform: `translate3d(${snapGuideFrame * pxPerFrame}px, 0, 0)`,
                }}
                className="pointer-events-none absolute top-0 bottom-0 left-0 w-px bg-[#F5F5F5] z-25"
              />
            )}

            {/* GPU-Composited Playhead Indicator (driven imperatively via playbackStore ref) */}
            <div
              ref={playheadRef}
              aria-hidden="true"
              style={{
                transform: `translate3d(${playbackStore.getFrame() * pxPerFrame}px, 0, 0)`,
                willChange: 'transform',
              }}
              className="pointer-events-none absolute top-0 bottom-0 left-0 w-px bg-[#F2F2F2] z-30"
            >
              <div className="w-2.5 h-3 -ml-[5px] bg-[#F2F2F2] rounded-b-sm" />
            </div>
          </div>
        </div>
      </div>

      {/* Contextual Right-Click Clip Menu */}
      {contextMenu && (
        <div
          role="menu"
          data-testid="timeline-clip-context-menu"
          onPointerDown={(e) => e.stopPropagation()}
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="fixed z-50 w-48 py-1 modular-context-menu animate-dropdown-in text-[11px] text-[#F0F2F5]"
        >
          <div className="px-2.5 py-1 border-b border-[#1E1E1E] text-[10px] text-[#7A7A7A] truncate">
            {contextMenu.clip.name}
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onSplitClip(contextMenu.clip.id, playbackStore.getFrame());
              setContextMenu(null);
            }}
            className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center justify-between cursor-pointer"
          >
            <span>Split at Playhead</span>
            <span className="text-[9.5px] font-mono text-[#666666]">B</span>
          </button>
          {onDuplicateClip && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDuplicateClip(contextMenu.clip.id);
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] cursor-pointer"
            >
              Duplicate Clip
            </button>
          )}
          {onToggleClipEnabled && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleClipEnabled(contextMenu.clip.id);
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] cursor-pointer"
            >
              {contextMenu.clip.enabled === false ? 'Enable Clip' : 'Disable Clip'}
            </button>
          )}
          {onToggleClipReversed && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleClipReversed(contextMenu.clip.id);
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] cursor-pointer"
            >
              {contextMenu.clip.reversed ? 'Normal Direction' : 'Reverse Clip'}
            </button>
          )}
          {onFreezeFrame && contextMenu.clip.kind === 'video' && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onFreezeFrame(contextMenu.clip.id);
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] cursor-pointer"
            >
              Insert Freeze Frame
            </button>
          )}
          {onApplyJLCut && (
            <div className="border-t border-[#1E1E1E] my-1 pt-1 flex items-center gap-1 px-2">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onApplyJLCut(contextMenu.clip.id, 'j-cut');
                  setContextMenu(null);
                }}
                className="flex-1 h-6 rounded bg-[#141414] hover:bg-[#222222] border border-[#242424] text-[10px] cursor-pointer"
              >
                J-Cut
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onApplyJLCut(contextMenu.clip.id, 'l-cut');
                  setContextMenu(null);
                }}
                className="flex-1 h-6 rounded bg-[#141414] hover:bg-[#222222] border border-[#242424] text-[10px] cursor-pointer"
              >
                L-Cut
              </button>
            </div>
          )}
          {onToggleLinkClip && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleLinkClip(contextMenu.clip.id);
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] cursor-pointer"
            >
              {contextMenu.clip.linkedClipId ? 'Unlink A/V' : 'Link A/V'}
            </button>
          )}
          {onResyncClip &&
            contextMenu.clip.linkedClipId &&
            (() => {
              const offset = getAvSyncOffsetFrames(project.clips, contextMenu.clip.id);
              if (offset === 0) return null;
              return (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="ctx-resync-av-btn"
                  onClick={() => {
                    onResyncClip(contextMenu.clip.id);
                    setContextMenu(null);
                  }}
                  className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] text-amber-200 cursor-pointer"
                >
                  Slip into Sync ({offset > 0 ? `+${offset}` : offset}f)
                </button>
              );
            })()}
          {onToggleGroupClip && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleGroupClip(contextMenu.clip.id);
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] cursor-pointer"
            >
              {contextMenu.clip.groupId ? 'Ungroup Clips' : 'Group Clips'}
            </button>
          )}
          {onUpdateClip && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setRenamingClipId(contextMenu.clip.id);
                setClipNameDraft(contextMenu.clip.name);
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] flex items-center gap-1.5 cursor-pointer"
            >
              <Edit3 className="w-3 h-3 text-[#9BA3AE]" />
              <span>Rename Clip</span>
            </button>
          )}
          {(onCompoundSelectedClips || onCreateCompoundClip) && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                if (multiSelectedIds.size > 1 && onCompoundSelectedClips) {
                  onCompoundSelectedClips([...multiSelectedIds]);
                  setMultiSelectedIds(new Set());
                } else {
                  onCreateCompoundClip?.();
                }
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] cursor-pointer"
            >
              {multiSelectedIds.size > 1 ? `Nest / Pre-Compose (${multiSelectedIds.size})` : 'Nest / Pre-Compose'}
            </button>
          )}
          {onSendClipToWorkspace && (
            <div className="border-t border-[#1E1E1E] my-1 pt-1">
              <div className="px-2.5 py-0.5 text-[9.5px] uppercase tracking-wider text-[#7c8591]">
                Send to Workspace
              </div>
              {contextMenu.clip.kind !== 'audio' && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onSendClipToWorkspace(contextMenu.clip.id, 'fusion');
                      setContextMenu(null);
                    }}
                    className="w-full px-2.5 py-1 text-left text-[10.5px] text-[#C5CCD6] hover:bg-[#20252B] hover:text-white cursor-pointer"
                  >
                    Open in VFX Compositor
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onSendClipToWorkspace(contextMenu.clip.id, 'color');
                      setContextMenu(null);
                    }}
                    className="w-full px-2.5 py-1 text-left text-[10.5px] text-[#C5CCD6] hover:bg-[#20252B] hover:text-white cursor-pointer"
                  >
                    Open in Colour Grade
                  </button>
                </>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onSendClipToWorkspace(contextMenu.clip.id, 'audio');
                  setContextMenu(null);
                }}
                className="w-full px-2.5 py-1 text-left text-[10.5px] text-[#C5CCD6] hover:bg-[#20252B] hover:text-white cursor-pointer"
              >
                Open in Audio Studio
              </button>
            </div>
          )}
          {onReplaceClipMedia &&
            project.media.some(
              (m) =>
                m.id !== contextMenu.clip.mediaId &&
                (contextMenu.clip.kind === 'audio' ? m.kind === 'audio' : m.kind === 'video' || m.kind === 'image')
            ) && (
              <div className="border-t border-[#1E1E1E] my-1 pt-1">
                <div className="px-2.5 py-0.5 text-[9.5px] uppercase tracking-wider text-[#7c8591]">
                  Replace Media
                </div>
                {project.media
                  .filter(
                    (m) =>
                      m.id !== contextMenu.clip.mediaId &&
                      (contextMenu.clip.kind === 'audio' ? m.kind === 'audio' : m.kind === 'video' || m.kind === 'image')
                  )
                  .slice(0, 4)
                  .map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onReplaceClipMedia(contextMenu.clip.id, m.id);
                        setContextMenu(null);
                      }}
                      className="w-full px-2.5 py-1 text-left text-[10.5px] text-[#C5CCD6] hover:bg-[#20252B] hover:text-white truncate cursor-pointer"
                    >
                      {m.name}
                    </button>
                  ))}
              </div>
            )}
          <div className="border-t border-[#1E1E1E] my-1" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onRippleDelete(contextMenu.clip.id);
              setContextMenu(null);
            }}
            className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] text-[#FCA5A5] cursor-pointer"
          >
            Ripple Delete
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onDeleteClip(contextMenu.clip.id);
              setContextMenu(null);
            }}
            className="w-full px-2.5 py-1.5 text-left hover:bg-[#20252B] text-[#F87171] cursor-pointer"
          >
            Lift Delete
          </button>
        </div>
      )}

      {/* Inline Rename Clip Modal */}
      {renamingClipId && onUpdateClip && (
        <div
          className="fixed inset-0 z-[130] bg-black/50 flex items-center justify-center"
          onClick={() => setRenamingClipId(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (clipNameDraft.trim()) {
                onUpdateClip(renamingClipId, (c) => ({ ...c, name: clipNameDraft.trim() }));
              }
              setRenamingClipId(null);
            }}
            className="w-72 rounded-[10px] border border-[#2f353d] bg-[#16191e] p-3 shadow-2xl space-y-2.5"
          >
            <div className="text-[11px] font-semibold text-[#F1F2F4]">Rename Clip</div>
            <input
              type="text"
              autoFocus
              value={clipNameDraft}
              onChange={(e) => setClipNameDraft(e.target.value)}
              className="w-full h-7 px-2 rounded bg-[#101216] border border-[#2f353d] text-[12px] text-[#F1F2F4]"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setRenamingClipId(null)}
                className="h-6 px-2.5 rounded bg-[#202328] text-[11px] text-[#A5ABB3] hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-6 px-2.5 rounded bg-[#343B43] text-[11px] text-white hover:bg-[#3f4752] cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Inline Rename Sequence Modal */}
      {renamingSeqId && onRenameSequence && (
        <div
          className="fixed inset-0 z-[130] bg-black/50 flex items-center justify-center"
          onClick={() => setRenamingSeqId(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (seqNameDraft.trim()) {
                onRenameSequence(renamingSeqId, seqNameDraft.trim());
              }
              setRenamingSeqId(null);
            }}
            className="w-72 rounded-[10px] border border-[#2f353d] bg-[#16191e] p-3 shadow-2xl space-y-2.5"
          >
            <div className="text-[11px] font-semibold text-[#F1F2F4]">Rename Sequence</div>
            <input
              type="text"
              autoFocus
              value={seqNameDraft}
              onChange={(e) => setSeqNameDraft(e.target.value)}
              className="w-full h-7 px-2 rounded bg-[#101216] border border-[#2f353d] text-[12px] text-[#F1F2F4]"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setRenamingSeqId(null)}
                className="h-6 px-2.5 rounded bg-[#202328] text-[11px] text-[#A5ABB3] hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-6 px-2.5 rounded bg-[#343B43] text-[11px] text-white hover:bg-[#3f4752] cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Right-Click Track Header Context Menu */}
      {trackHeaderMenu && (() => {
        const track = trackHeaderMenu.track;
        const idx = project.tracks.findIndex((t) => t.id === track.id);
        const sameKindCount = project.tracks.filter((t) => t.kind === track.kind).length;
        const availableGroups = (project.trackGroups ?? []).filter((g) => g.kind === track.kind);
        const items: ContextMenuEntry[] = [
          {
            label: `Add ${track.kind === 'video' ? 'Video' : 'Audio'} Track Above`,
            icon: <Plus className="w-3.5 h-3.5" />,
            onClick: () =>
              onAddTrackRole
                ? onAddTrackRole(track.role ?? (track.kind === 'video' ? 'video' : 'dialogue'), {
                    insertNearTrackId: track.id,
                    position: 'above',
                  })
                : onAddTrack(track.kind),
          },
          {
            label: `Add ${track.kind === 'video' ? 'Video' : 'Audio'} Track Below`,
            icon: <Plus className="w-3.5 h-3.5" />,
            onClick: () =>
              onAddTrackRole
                ? onAddTrackRole(track.role ?? (track.kind === 'video' ? 'video' : 'dialogue'), {
                    insertNearTrackId: track.id,
                    position: 'below',
                  })
                : onAddTrack(track.kind),
          },
          { type: 'divider' },
          {
            label: 'Rename Track',
            icon: <Edit3 className="w-3.5 h-3.5" />,
            onClick: () => {
              setRenamingTrackId(track.id);
              setTrackNameDraft(track.name);
            },
          },
          ...(onDuplicateTrack
            ? [
                {
                  label: 'Duplicate Track',
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onClick: () => onDuplicateTrack(track.id),
                },
              ]
            : []),
          {
            label: 'Move Track Up',
            icon: <ArrowUp className="w-3.5 h-3.5" />,
            disabled: idx <= 0,
            onClick: () => onReorderTrack(track.id, -1),
          },
          {
            label: 'Move Track Down',
            icon: <ArrowDown className="w-3.5 h-3.5" />,
            disabled: idx >= project.tracks.length - 1,
            onClick: () => onReorderTrack(track.id, 1),
          },
          { type: 'divider' },
          {
            label: track.locked ? 'Unlock Track' : 'Lock Track',
            icon: track.locked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />,
            onClick: () => onUpdateTrack(track.id, { locked: !track.locked }),
          },
          ...(track.kind === 'video'
            ? [
                {
                  label: track.visible ? 'Hide Track' : 'Show Track',
                  icon: track.visible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />,
                  onClick: () => onUpdateTrack(track.id, { visible: !track.visible }),
                },
              ]
            : [
                {
                  label: track.muted ? 'Unmute Track' : 'Mute Track',
                  icon: track.muted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />,
                  onClick: () => onUpdateTrack(track.id, { muted: !track.muted }),
                },
                {
                  label: track.solo ? 'Unsolo Track' : 'Solo Track',
                  checked: track.solo,
                  onClick: () => onUpdateTrack(track.id, { solo: !track.solo }),
                },
              ]),
          ...(onCreateTrackGroup || onAssignTrackToGroup
            ? [
                { type: 'divider' as const },
                { type: 'header' as const, label: 'Track Height' },
                {
                  label: 'Compact Height',
                  onClick: () => handleSetTracksExactHeight(track.kind === 'video' ? 40 : 34, track.id),
                },
                {
                  label: 'Normal Height',
                  onClick: () => handleSetTracksExactHeight(track.kind === 'video' ? 62 : 48, track.id),
                },
                {
                  label: 'Expanded Height',
                  onClick: () => handleSetTracksExactHeight(track.kind === 'video' ? 108 : 86, track.id),
                },
                {
                  label: `Apply Height to All ${track.kind === 'video' ? 'Video' : 'Audio'} Tracks`,
                  onClick: () => handleSetTracksExactHeight(resolveEffectiveTrackHeight(track, heightMode, customTrackHeights), track.kind),
                },
                { type: 'divider' as const },
                ...(track.groupId && onAssignTrackToGroup
                  ? [
                      {
                        label: 'Remove from Track Folder',
                        icon: <Folder className="w-3.5 h-3.5" />,
                        onClick: () => onAssignTrackToGroup(track.id, undefined),
                      },
                    ]
                  : []),
                ...(onCreateTrackGroup
                  ? [
                      {
                        label: 'Group into New Track Folder',
                        icon: <FolderPlus className="w-3.5 h-3.5" />,
                        onClick: () =>
                          onCreateTrackGroup(
                            `${track.kind === 'video' ? 'Video' : 'Audio'} Folder`,
                            track.kind,
                            [track.id]
                          ),
                      },
                    ]
                  : []),
                ...availableGroups
                  .filter((g) => g.id !== track.groupId)
                  .slice(0, 3)
                  .map((g) => ({
                    label: `Move to "${g.name}"`,
                    icon: <Folder className="w-3.5 h-3.5" />,
                    onClick: () => onAssignTrackToGroup?.(track.id, g.id),
                  })),
              ]
            : []),
          ...(onDeleteTrack
            ? [
                { type: 'divider' as const },
                {
                  label: 'Delete Track',
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  danger: true,
                  disabled: sameKindCount <= 1,
                  onClick: () => onDeleteTrack(track.id),
                },
              ]
            : []),
        ];
        return (
          <WorkspaceContextMenu
            x={trackHeaderMenu.x}
            y={trackHeaderMenu.y}
            title={track.name}
            items={items}
            testId="timeline-track-context-menu"
            onClose={() => setTrackHeaderMenu(null)}
          />
        );
      })()}

      {/* Right-Click Empty Timeline Context Menu */}
      {emptyMenu && (() => {
        const items: ContextMenuEntry[] = [
          { type: 'header', label: 'Visual Tracks' },
          ...EDIT_VIDEO_TRACK_ROLES.map((role) => ({
            label: `Add ${TRACK_ROLE_META[role].label}`,
            icon: <Plus className="w-3.5 h-3.5" />,
            onClick: () => (onAddTrackRole ? onAddTrackRole(role) : onAddTrack('video')),
          })),
          { type: 'divider' },
          { type: 'header', label: 'Audio Tracks' },
          ...EDIT_AUDIO_TRACK_ROLES.map((role) => ({
            label: `Add ${TRACK_ROLE_META[role].label}`,
            icon: <Plus className="w-3.5 h-3.5" />,
            onClick: () => (onAddTrackRole ? onAddTrackRole(role) : onAddTrack('audio')),
          })),
          ...(onCreateTrackGroup
            ? [
                { type: 'divider' as const },
                { type: 'header' as const, label: 'Organisation' },
                {
                  label: 'Add Video Track Folder',
                  icon: <FolderPlus className="w-3.5 h-3.5" />,
                  onClick: () => onCreateTrackGroup('Video Folder', 'video', []),
                },
                {
                  label: 'Add Audio Track Folder',
                  icon: <FolderPlus className="w-3.5 h-3.5" />,
                  onClick: () => onCreateTrackGroup('Audio Folder', 'audio', []),
                },
              ]
            : []),
        ];
        return (
          <WorkspaceContextMenu
            x={emptyMenu.x}
            y={emptyMenu.y}
            title="Add Timeline Track"
            items={items}
            testId="timeline-empty-context-menu"
            onClose={() => setEmptyMenu(null)}
          />
        );
      })()}
    </section>
  );
});
