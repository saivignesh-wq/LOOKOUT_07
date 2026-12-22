import { memo, useEffect, useRef } from 'react';
import {
  ArrowRightFromLine,
  Gauge,
  Hand,
  Link2,
  MousePointer2,
  MoveHorizontal,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Redo2,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Waves,
  BoxSelect,
} from 'lucide-react';
import { playbackStore } from '../engine/playbackStore';
import { framesToTimecode } from '../engine/timelineLogic';
import type { CanvasConfig, EditTool } from '../engine/types';

interface EditWorkspaceToolbarProps {
  activeTool: EditTool;
  onChangeTool: (tool: EditTool) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  hasSelectedClip: boolean;
  isSelectedLinked: boolean;
  onSplitAtPlayhead: () => void;
  onDeleteSelected: () => void;
  onRippleDeleteSelected: () => void;
  onToggleLinkSelected: () => void;
  sequenceName: string;
  canvas: CanvasConfig;
  initialPlayheadFrame: number;
  onOpenSequenceSettings: () => void;
  showKeyframeGraph: boolean;
  onToggleKeyframeGraph: () => void;
  leftVisible: boolean;
  rightVisible: boolean;
  bottomVisible: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onToggleBottom: () => void;
  onResetLayout: () => void;
}

const SELECTION_TOOLS: { id: EditTool; label: string; shortcut: string; Icon: typeof MousePointer2 }[] = [
  { id: 'select', label: 'Select', shortcut: 'V', Icon: MousePointer2 },
  { id: 'track-select', label: 'Track Select', shortcut: 'A', Icon: ArrowRightFromLine },
  { id: 'hand', label: 'Hand', shortcut: 'H', Icon: Hand },
  { id: 'range', label: 'Range', shortcut: 'G', Icon: BoxSelect },
];

const TIMELINE_TOOLS: { id: EditTool; label: string; shortcut: string; Icon: typeof Scissors }[] = [
  { id: 'ripple', label: 'Ripple', shortcut: 'B', Icon: MoveHorizontal },
  { id: 'roll', label: 'Roll', shortcut: 'N', Icon: MoveHorizontal },
  { id: 'razor', label: 'Razor', shortcut: 'C', Icon: Scissors },
  { id: 'slip', label: 'Slip', shortcut: 'Y', Icon: SlidersHorizontal },
  { id: 'slide', label: 'Slide', shortcut: 'U', Icon: MoveHorizontal },
  { id: 'rate-stretch', label: 'Rate', shortcut: 'R', Icon: Gauge },
];

/**
 * Single dedicated Edit Workspace Toolbar beneath the application header.
 * Groups Selection/Navigation, Timeline Editing, Editing Operations, and Sequence Info cleanly.
 */
export const EditWorkspaceToolbar = memo(function EditWorkspaceToolbar({
  activeTool,
  onChangeTool,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  hasSelectedClip,
  isSelectedLinked,
  onSplitAtPlayhead,
  onDeleteSelected,
  onRippleDeleteSelected,
  onToggleLinkSelected,
  sequenceName,
  canvas,
  initialPlayheadFrame,
  onOpenSequenceSettings,
  showKeyframeGraph,
  onToggleKeyframeGraph,
  leftVisible,
  rightVisible,
  bottomVisible,
  onToggleLeft,
  onToggleRight,
  onToggleBottom,
  onResetLayout,
}: EditWorkspaceToolbarProps) {
  const tcRef = useRef<HTMLSpanElement>(null);

  // Imperative timecode updates avoid React re-rendering the entire Edit toolbar during playback
  useEffect(() => {
    const update = (frame: number) => {
      if (tcRef.current) tcRef.current.textContent = framesToTimecode(frame, canvas.fps);
    };
    update(playbackStore.getFrame());
    return playbackStore.subscribeFrame(update);
  }, [canvas.fps]);

  const toolBtnCls = (active: boolean) =>
    `h-6 px-1.5 rounded-[5px] flex items-center gap-1 text-[10.5px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
      active
        ? 'bg-[#2B313B] text-[#FFFFFF] border border-[#8298B0]/65'
        : 'text-[#9BA3AE] hover:text-[#F0F2F5] hover:bg-[#1F242C] border border-transparent'
    }`;

  const opBtnCls =
    'h-6 w-6 rounded-[5px] flex items-center justify-center text-[#A5ABB3] hover:text-[#FFFFFF] hover:bg-[#1F242C] disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors';

  return (
    <div
      data-testid="edit-workspace-toolbar"
      role="toolbar"
      aria-label="Edit workspace toolbar"
      className="h-9 px-2.5 shrink-0 flex items-center justify-between gap-2 bg-[#121519] border-b border-[#22262D] overflow-x-auto no-scrollbar select-none"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        {/* Group 1: Selection & Navigation */}
        <div className="flex items-center gap-0.5 shrink-0" role="group" aria-label="Selection and navigation">
          {SELECTION_TOOLS.map(({ id, label, shortcut, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeTool(id)}
              aria-pressed={activeTool === id}
              title={`${label} (${shortcut})`}
              aria-label={label}
              className={toolBtnCls(activeTool === id)}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">{label === 'Track Select' ? 'Track' : label}</span>
            </button>
          ))}
        </div>

        <span className="h-4 w-px bg-[#282D35] shrink-0" aria-hidden="true" />

        {/* Group 2: Timeline Editing */}
        <div className="flex items-center gap-0.5 shrink-0" role="group" aria-label="Timeline editing tools">
          {TIMELINE_TOOLS.map(({ id, label, shortcut, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeTool(id)}
              aria-pressed={activeTool === id}
              title={`${label} (${shortcut})`}
              aria-label={label}
              className={toolBtnCls(activeTool === id)}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden 2xl:inline">{label}</span>
            </button>
          ))}
        </div>

        <span className="h-4 w-px bg-[#282D35] shrink-0" aria-hidden="true" />

        {/* Group 3: Editing Operations */}
        <div className="flex items-center gap-0.5 shrink-0" role="group" aria-label="Editing operations">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className={opBtnCls}
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
            className={opBtnCls}
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onSplitAtPlayhead}
            title="Split at Playhead (Ctrl+B)"
            aria-label="Split clip at playhead"
            className={opBtnCls}
          >
            <Scissors className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!hasSelectedClip}
            onClick={onDeleteSelected}
            title="Delete Selected Clip (Delete)"
            aria-label="Delete selected clip"
            className={opBtnCls}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!hasSelectedClip}
            onClick={onRippleDeleteSelected}
            title="Ripple Delete Selected Clip (Shift+Delete)"
            aria-label="Ripple delete selected clip"
            className="h-6 px-1.5 rounded-[5px] text-[10px] font-medium text-[#A5ABB3] hover:text-[#FFFFFF] hover:bg-[#1F242C] disabled:opacity-30 disabled:pointer-events-none cursor-pointer whitespace-nowrap"
          >
            Rip Del
          </button>
          <button
            type="button"
            disabled={!hasSelectedClip}
            aria-pressed={isSelectedLinked}
            onClick={onToggleLinkSelected}
            title={isSelectedLinked ? 'Unlink Audio/Video' : 'Link Audio/Video'}
            aria-label={isSelectedLinked ? 'Unlink clip' : 'Link clip'}
            className={`h-6 w-6 rounded-[5px] flex items-center justify-center disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors ${
              isSelectedLinked
                ? 'bg-[#2B313B] text-[#FFFFFF] border border-[#8298B0]/65'
                : 'text-[#A5ABB3] hover:text-[#FFFFFF] hover:bg-[#1F242C] border border-transparent'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Group 4: Sequence Information + Collapsible Curve Graph + Panel Visibility */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenSequenceSettings}
          title="Open Sequence Settings"
          data-testid="edit-toolbar-sequence-info"
          className="h-6 px-2 rounded-[5px] bg-[#181B20] border border-[#282E37] hover:border-[#8298B0] flex items-center gap-1.5 text-[10.5px] cursor-pointer whitespace-nowrap transition-colors"
        >
          <span className="font-medium text-[#E5E7EB] max-w-[120px] truncate">{sequenceName}</span>
          <span className="text-[#4B525E]">·</span>
          <span className="font-mono tabular-nums text-[#9BA3AE]">
            {canvas.width}×{canvas.height}
          </span>
          <span className="text-[#4B525E]">·</span>
          <span className="font-mono tabular-nums text-[#9BA3AE]">{canvas.fps}p</span>
        </button>

        <span
          ref={tcRef}
          aria-label="Current playhead timecode"
          className="font-mono tabular-nums text-[11px] font-semibold text-[#F0F2F5] bg-[#0E1013] border border-[#252A32] px-2 h-6 flex items-center rounded-[5px] whitespace-nowrap"
        >
          {framesToTimecode(initialPlayheadFrame, canvas.fps)}
        </span>

        <span className="h-4 w-px bg-[#282D35] shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={onToggleKeyframeGraph}
          aria-pressed={showKeyframeGraph}
          data-testid="edit-toolbar-curves-btn"
          title="Toggle Collapsible Curve Graph & Animation Editor"
          className={toolBtnCls(showKeyframeGraph)}
        >
          <Waves className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Curves</span>
        </button>

        <div className="flex items-center gap-0.5" role="group" aria-label="Panel layout toggles">
          <button
            type="button"
            onClick={onToggleLeft}
            aria-pressed={leftVisible}
            title="Toggle Media & Asset Browser"
            aria-label="Toggle Left Panel"
            className={`h-6 w-6 rounded-[5px] flex items-center justify-center cursor-pointer transition-colors ${
              leftVisible ? 'text-[#FFFFFF] bg-[#252A33]' : 'text-[#737D88] hover:text-[#E5E7EB]'
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleBottom}
            aria-pressed={bottomVisible}
            title="Toggle Timeline"
            aria-label="Toggle Bottom Panel"
            className={`h-6 w-6 rounded-[5px] flex items-center justify-center cursor-pointer transition-colors ${
              bottomVisible ? 'text-[#FFFFFF] bg-[#252A33]' : 'text-[#737D88] hover:text-[#E5E7EB]'
            }`}
          >
            <PanelBottom className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleRight}
            aria-pressed={rightVisible}
            title="Toggle Inspector"
            aria-label="Toggle Right Panel"
            className={`h-6 w-6 rounded-[5px] flex items-center justify-center cursor-pointer transition-colors ${
              rightVisible ? 'text-[#FFFFFF] bg-[#252A33]' : 'text-[#737D88] hover:text-[#E5E7EB]'
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onResetLayout}
            title="Reset Edit Layout"
            aria-label="Reset Layout"
            className="h-6 w-6 rounded-[5px] flex items-center justify-center text-[#737D88] hover:text-[#FFFFFF] hover:bg-[#1F242C] cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
});
