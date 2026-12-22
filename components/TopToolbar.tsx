import { memo, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AudioWaveform,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  DownloadCloud,
  Film,
  Layers,
  LayoutGrid,
  Minus,
  Palette,
  Plus,
  Puzzle,
  Redo2,
  Scissors,
  Send,
  Settings,
  Sparkles,
  Square,
  Undo2,
  X,
} from 'lucide-react';
import { EFFECT_CATALOG } from '../engine/effectsEngine';
import { nativeWindow } from '../engine/nativeBridge';
import { MAX_PROJECT_TABS } from '../engine/projectManager';
import type {
  CanvasConfig,
  EditTool,
  EffectType,
  HelpTopicId,
  ProjectTabSession,
  RecentProjectEntry,
  SettingsTabId,
  WorkspacePreset,
} from '../engine/types';
import type { NamedWorkspaceSnapshot } from '../engine/workspaceLayoutSystem';
import { LiquidGlassSegmentedControl, type GlassOption } from './LiquidGlassSelector';
import { LiquidGlassSurface } from './LiquidGlassSurface';

export type WorkspaceLayoutPresetId =
  | 'editing'
  | 'timeline-focus'
  | 'viewer-focus'
  | 'compositing'
  | 'effects'
  | 'animation'
  | 'custom';

export const WORKSPACE_LAYOUT_PRESETS: {
  id: WorkspaceLayoutPresetId;
  label: string;
  summary: string;
}[] = [
  { id: 'editing', label: 'Standard Editing', summary: 'Balanced browser, viewer, inspector & multi-track timeline' },
  { id: 'timeline-focus', label: 'Timeline Focus', summary: 'Expanded multi-track timeline with compact side panels' },
  { id: 'viewer-focus', label: 'Viewer Focus', summary: 'Maximised Program Monitor for grading & framing review' },
  { id: 'compositing', label: 'Compositing', summary: 'Viewer, VFX node graph, layers & compositing inspector' },
  { id: 'effects', label: 'Effects & Compositing', summary: 'Expanded effects browser, viewer & applied effects stack' },
  { id: 'animation', label: 'Animation & Keyframes', summary: 'Expanded timeline, collapsible curve graph & transform controls' },
  { id: 'custom', label: 'Custom', summary: 'User-arranged docked panels & persisted geometry' },
];

export interface SavedWorkspaceLayout {
  name: string;
  leftWidth: number;
  rightWidth: number;
  timelineHeight: number;
  dualMonitor: boolean;
  showScopes: boolean;
  showAudioMixer: boolean;
  swapSidePanels?: boolean;
}

interface TopToolbarProps {
  // Multi-project tab bar (max 5 Chrome-style project tabs)
  projectTabs: ProjectTabSession[];
  activeTabId: string;
  onSelectProjectTab: (tabId: string) => void;
  onCloseProjectTab: (tabId: string) => void;
  onDuplicateActiveTab: () => void;
  // Active project header & undo/redo
  projectName: string;
  isDirty: boolean;
  savingStatus: 'idle' | 'saving' | 'saved' | 'error';
  onRenameProject: (name: string) => void;
  canvas: CanvasConfig;
  onUpdateCanvas: (patch: Partial<CanvasConfig>) => void;
  workspace: WorkspacePreset;
  onChangeWorkspace: (ws: WorkspacePreset) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  // Panel visibility states (Windows menu)
  showMediaBrowser: boolean;
  onToggleMediaBrowser: () => void;
  showInspector: boolean;
  onToggleInspector: () => void;
  showProgramMonitor: boolean;
  onToggleProgramMonitor: () => void;
  showTimeline: boolean;
  onToggleTimeline: () => void;
  showScopes: boolean;
  onToggleScopes: () => void;
  showAudioMixer: boolean;
  onToggleAudioMixer: () => void;
  dualMonitor: boolean;
  onToggleDualMonitor: () => void;
  showVfxNodes: boolean;
  onToggleVfxNodes: () => void;
  swapSidePanels: boolean;
  onToggleSwapSidePanels: () => void;
  savedLayouts: SavedWorkspaceLayout[];
  onSaveCurrentLayout: (name: string) => void;
  onRestoreLayout: (layout: SavedWorkspaceLayout) => void;
  onResetLayout: () => void;
  // File menu actions
  recentProjects: RecentProjectEntry[];
  onOpenRecentProject: (entry: RecentProjectEntry) => void;
  onNewProject: () => void;
  onOpenProjectFile: (file: File) => void;
  onImportInterchangeFile?: (file: File) => void;
  onImportMediaFiles: (files: FileList) => void;
  onSaveProject: () => void;
  onSaveProjectAs: () => void;
  onSaveProjectCopy: () => void;
  onExportArchivePackage: () => void;
  onCloseProject: () => void;
  onExitApp: () => void;
  onResetDemo: () => void;
  onOpenExport: () => void;
  // Effects menu actions
  favoriteEffects: EffectType[];
  recentEffects: EffectType[];
  onOpenEffectsLibrary: (filter?: 'all' | 'favorites' | 'recent' | 'presets') => void;
  onFocusAppliedEffects: () => void;
  onApplyEffect: (type: EffectType) => void;
  onOpenEffectManagement: () => void;
  // Plugins & Updates
  installedPluginCount: number;
  availableUpdatesCount: number;
  onOpenPluginManager: () => void;
  onOpenUpdates: () => void;
  // Settings & Help modals
  onOpenSettings: (tab: SettingsTabId) => void;
  onOpenHelp: (topic: HelpTopicId) => void;
  lastSavedAt: number | null;
  // Upgraded Project & Media Management commands
  onOpenProjectTemplates?: () => void;
  onOpenVersionHistory?: () => void;
  onConsolidateMedia?: () => void;
  onExportMetadataJson?: () => void;
  onOpenMissingMediaReport?: () => void;
  missingMediaCount?: number;
  showPerfMonitor?: boolean;
  onTogglePerfMonitor?: () => void;
  activeLayoutPreset?: WorkspaceLayoutPresetId;
  onApplyLayoutPreset?: (preset: WorkspaceLayoutPresetId) => void;
  // Edit Menu commands & Workspace Snapshots
  hasSelectedClip?: boolean;
  hasClipboardAttributes?: boolean;
  durationTimecode?: string;
  onSplitAtPlayhead?: () => void;
  onDuplicateSelectedClip?: () => void;
  onDeleteSelectedClip?: () => void;
  onRippleDeleteSelectedClip?: () => void;
  onCopyAttributes?: () => void;
  onPasteAttributes?: () => void;
  onTrimStartToPlayhead?: () => void;
  onTrimEndToPlayhead?: () => void;
  onMarkIn?: () => void;
  onMarkOut?: () => void;
  onClearInOut?: () => void;
  onAddMarker?: () => void;
  workspaceSnapshots?: NamedWorkspaceSnapshot[];
  onSaveWorkspaceSnapshot?: (name: string) => void;
  onRestoreWorkspaceSnapshot?: (id: string) => void;
  onDeleteWorkspaceSnapshot?: (id: string) => void;
  // View, Sequence & Tools menus
  showKeyframeGraph?: boolean;
  onToggleKeyframeGraph?: () => void;
  viewMode25D?: boolean;
  onToggleViewMode25D?: () => void;
  onAddVideoTrack?: () => void;
  onAddAudioTrack?: () => void;
  onCreateSequence?: () => void;
  onDuplicateActiveSequence?: () => void;
  snapping?: boolean;
  onToggleSnapping?: () => void;
  loopEditMode?: boolean;
  onToggleLoopEditMode?: () => void;
  activeTool?: EditTool;
  onChangeTool?: (tool: EditTool) => void;
  eyedropperActive?: boolean;
  onToggleEyedropper?: () => void;
  onGenerateProxiesDefault?: () => void;
  onToggleGlobalProxies?: () => void;
  useProxies?: boolean;
}

type OpenMenuId =
  | 'file'
  | 'edit'
  | 'view'
  | 'sequence'
  | 'effects'
  | 'tools'
  | 'windows'
  | 'settings'
  | 'help'
  | 'workspace'
  | 'preset'
  | null;

const WORKSPACE_OPTIONS: {
  id: WorkspacePreset;
  label: string;
  summary: string;
  shortcut: string;
  Icon: typeof Film;
}[] = [
  { id: 'media', label: 'Media', summary: 'Asset Collections, Folders, Smart Bins & Proxies', shortcut: '1', Icon: Film },
  { id: 'edit', label: 'Edit', summary: 'Multi-Track Timeline, Cutting, Multicam, Titles, Masks & Transitions', shortcut: '2', Icon: Scissors },
  { id: 'fusion', label: 'VFX', summary: 'Node Graph, 2D/2.5D/3D, Particles, Physics, Tracking & Reusable VFX Presets', shortcut: '3', Icon: Sparkles },
  { id: 'cgi', label: 'CGI', summary: '3D Modelling, PBR Materials, Rigging/IK, Lighting, AOVs, USD & Cycles Bridge', shortcut: '4', Icon: Layers },
  { id: 'color', label: 'Colour', summary: 'Colour Management, 3-Way Wheels, Curves, Scopes, LUTs & Shot Matching', shortcut: '5', Icon: Palette },
  { id: 'audio', label: 'Audio', summary: 'Multitrack DAW, MIDI Synth, Drums, DSP Rack, 7.1 Spatializer & LUFS Metering', shortcut: '6', Icon: AudioWaveform },
  { id: 'deliver', label: 'Deliver', summary: 'Hardware Encoding, Broadcast Profiles, Captions, DCP & QC Reports', shortcut: '7', Icon: Send },
];

const WORKSPACE_GLASS_OPTIONS: GlassOption<WorkspacePreset>[] = WORKSPACE_OPTIONS.map((opt) => ({
  id: opt.id,
  label: opt.label,
  title: `${opt.label} (${opt.shortcut}) — ${opt.summary}`,
  testId: `workspace-tab-${opt.id}`,
  icon: opt.Icon,
}));

export const TopToolbar = memo(function TopToolbar({
  projectTabs,
  activeTabId,
  onSelectProjectTab,
  onCloseProjectTab,
  onDuplicateActiveTab,
  projectName,
  isDirty,
  savingStatus,
  onRenameProject,
  canvas,
  workspace,
  onChangeWorkspace,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  showMediaBrowser,
  onToggleMediaBrowser,
  showInspector,
  onToggleInspector,
  showProgramMonitor,
  onToggleProgramMonitor,
  showTimeline,
  onToggleTimeline,
  showScopes,
  onToggleScopes,
  showAudioMixer,
  onToggleAudioMixer,
  dualMonitor,
  onToggleDualMonitor,
  showVfxNodes,
  onToggleVfxNodes,
  swapSidePanels,
  onToggleSwapSidePanels,
  savedLayouts,
  onSaveCurrentLayout,
  onRestoreLayout,
  onResetLayout,
  recentProjects,
  onOpenRecentProject,
  onNewProject,
  onOpenProjectFile,
  onImportInterchangeFile,
  onImportMediaFiles,
  onSaveProject,
  onSaveProjectAs,
  onSaveProjectCopy,
  onExportArchivePackage,
  onCloseProject,
  onExitApp,
  onResetDemo,
  onOpenExport,
  favoriteEffects,
  recentEffects,
  onOpenEffectsLibrary,
  onFocusAppliedEffects,
  onApplyEffect,
  onOpenEffectManagement,
  installedPluginCount,
  availableUpdatesCount,
  onOpenPluginManager,
  onOpenUpdates,
  onOpenSettings,
  onOpenHelp,
  lastSavedAt,
  onOpenProjectTemplates,
  onOpenVersionHistory,
  onConsolidateMedia,
  onExportMetadataJson,
  onOpenMissingMediaReport,
  missingMediaCount = 0,
  showPerfMonitor = false,
  onTogglePerfMonitor,
  activeLayoutPreset = 'editing',
  onApplyLayoutPreset,
  hasSelectedClip = false,
  hasClipboardAttributes = false,
  durationTimecode,
  onSplitAtPlayhead,
  onDuplicateSelectedClip,
  onDeleteSelectedClip,
  onRippleDeleteSelectedClip,
  onCopyAttributes,
  onPasteAttributes,
  onTrimStartToPlayhead,
  onTrimEndToPlayhead,
  onMarkIn,
  onMarkOut,
  onClearInOut,
  onAddMarker,
  workspaceSnapshots = [],
  onSaveWorkspaceSnapshot,
  onRestoreWorkspaceSnapshot,
  onDeleteWorkspaceSnapshot,
  showKeyframeGraph = false,
  onToggleKeyframeGraph,
  viewMode25D = false,
  onToggleViewMode25D,
  onAddVideoTrack,
  onAddAudioTrack,
  onCreateSequence,
  onDuplicateActiveSequence,
  snapping = true,
  onToggleSnapping,
  loopEditMode = false,
  onToggleLoopEditMode,
  activeTool = 'select',
  onChangeTool,
  eyedropperActive = false,
  onToggleEyedropper,
  onGenerateProxiesDefault,
  onToggleGlobalProxies,
  useProxies = false,
}: TopToolbarProps) {
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(projectName);
  const [openMenu, setOpenMenu] = useState<OpenMenuId>(null);
  const [showRecentSub, setShowRecentSub] = useState(false);
  const [showLayoutsSub, setShowLayoutsSub] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);
  const [layoutDraft, setLayoutDraft] = useState('');
  const [isMaximized, setIsMaximized] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const exchangeInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setNameDraft(projectName);
  }, [projectName]);

  useEffect(() => {
    let active = true;
    const syncMaxState = () => {
      void nativeWindow.isMaximized().then((val) => {
        if (active) setIsMaximized(val);
      });
    };
    syncMaxState();
    window.addEventListener('resize', syncMaxState);
    document.addEventListener('fullscreenchange', syncMaxState);
    return () => {
      active = false;
      window.removeEventListener('resize', syncMaxState);
      document.removeEventListener('fullscreenchange', syncMaxState);
    };
  }, []);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
        setShowRecentSub(false);
        setShowLayoutsSub(false);
        setSavingLayout(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
        setShowRecentSub(false);
        setShowLayoutsSub(false);
        setSavingLayout(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  const closeAll = () => {
    setOpenMenu(null);
    setShowRecentSub(false);
    setShowLayoutsSub(false);
    setSavingLayout(false);
  };

  const toggleMenu = (id: OpenMenuId) => {
    setShowRecentSub(false);
    setShowLayoutsSub(false);
    setSavingLayout(false);
    setOpenMenu((cur) => (cur === id ? null : id));
  };

  const hoverSwitch = (id: OpenMenuId) => {
    if (openMenu && openMenu !== 'workspace' && openMenu !== id) {
      setShowRecentSub(false);
      setShowLayoutsSub(false);
      setOpenMenu(id);
    }
  };

  const activeWorkspaceMeta =
    WORKSPACE_OPTIONS.find((w) => w.id === workspace) ?? WORKSPACE_OPTIONS[0];
  const activePresetMeta =
    WORKSPACE_LAYOUT_PRESETS.find((p) => p.id === activeLayoutPreset) ?? WORKSPACE_LAYOUT_PRESETS[0];

  const canCreateTab = projectTabs.length < MAX_PROJECT_TABS;

  const menuBtnClass = (id: OpenMenuId) =>
    `unified-tool-item h-7 px-2 text-[11.5px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
      openMenu === id
        ? 'unified-tool-item-active text-[#FFFFFF]'
        : 'text-[#A8AFB8] hover:text-[#F1F2F4]'
    }`;

  const itemClass =
    'w-full h-7 px-2.5 rounded-[7px] text-[12px] text-[#F1F2F4] hover:text-white hover:bg-white/[0.06] flex items-center justify-between gap-3 transition-colors cursor-pointer text-left';

  const statusText =
    savingStatus === 'saving'
      ? 'Saving…'
      : isDirty
        ? 'Unsaved'
        : lastSavedAt
          ? 'Saved'
          : 'Ready';

  return (
    <header
      ref={barRef}
      className="studio-glass-nav flex flex-col shrink-0 select-none z-50 relative"
    >
      {/* Hidden File Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.lookout.json,.lookoutproj,.lookoutproj.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onOpenProjectFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={exchangeInputRef}
        type="file"
        accept=".edl,.fcpxml,.xml,.otio"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && onImportInterchangeFile) onImportInterchangeFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={mediaInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*,.svg,.srt,.vtt,.cube"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onImportMediaFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* ROW 1: INDUSTRIAL PROJECT TAB BAR (MAX 5 TABS) + ISOLATED DESKTOP WINDOW CONTROLS */}
      <div
        data-tauri-drag-region
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          if ((e.target as HTMLElement).closest('button, input, select, [role="tab"]')) return;
          void nativeWindow.startDragging();
        }}
        onDoubleClick={async (e) => {
          if ((e.target as HTMLElement).closest('button, input, select, [role="tab"]')) return;
          const next = await nativeWindow.toggleMaximize();
          setIsMaximized(next);
        }}
        className="h-9 pl-3 pr-2 flex items-center justify-between gap-2 bg-[#101113]"
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
          <span className="font-lookout text-[11.5px] tracking-[0.22em] text-[#F1F2F4] whitespace-nowrap mr-2 shrink-0">
            LOOKOUT
          </span>

          {/* Browser-Style Project Tabs (Strictly capped at 5) */}
          <div
            role="tablist"
            aria-label="Open Projects"
            className="flex items-end gap-1 min-w-0 h-9 pt-1.5 overflow-x-auto"
          >
            {projectTabs.map((tab) => {
              const isActive = tab.tabId === activeTabId;
              return (
                <div
                  key={tab.tabId}
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`project-tab-${tab.tabId}`}
                  onClick={() => onSelectProjectTab(tab.tabId)}
                  className={`group h-[30px] max-w-[196px] min-w-[108px] pl-3 pr-1.5 rounded-t-[10px] border-x border-t flex items-center justify-between gap-1.5 text-[11.5px] transition-colors cursor-pointer shrink-0 ${
                    isActive
                      ? 'bg-[#141619] border-[#262A31] text-[#F1F2F4] font-medium'
                      : 'bg-transparent border-transparent text-[#A5ABB3] hover:bg-[#191C20] hover:text-[#F1F2F4]'
                  }`}
                >
                  <span className="truncate flex items-center gap-1 min-w-0">
                    {tab.dirty && (
                      <span
                        title="Unsaved changes"
                        aria-label="Unsaved changes"
                        className="text-[#8298B0] font-mono text-[11px] leading-none shrink-0"
                      >
                        *
                      </span>
                    )}
                    <span className="truncate">{tab.project.name}</span>
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseProjectTab(tab.tabId);
                    }}
                    title={`Close ${tab.project.name}`}
                    aria-label={`Close ${tab.project.name}`}
                    className="w-5 h-5 rounded-[6px] flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] hover:bg-white/[0.08] shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              data-testid="new-project-tab-btn"
              disabled={!canCreateTab}
              onClick={onNewProject}
              title={
                canCreateTab
                  ? `New Project Tab (${projectTabs.length}/${MAX_PROJECT_TABS})`
                  : `Maximum ${MAX_PROJECT_TABS} projects open — close a tab first`
              }
              aria-label="New Project Tab"
              className="w-7 h-7 mb-0.5 rounded-[7px] flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] hover:bg-white/[0.07] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ISOLATED MODERN FLAT DESKTOP WINDOW CONTROLS (MINIMIZE · MAXIMIZE/RESTORE · CLOSE) */}
        <div
          data-testid="window-controls"
          aria-label="Window Controls"
          className="flex items-center gap-1 pl-2.5 ml-1 h-6 shrink-0 border-l border-[#262A31]"
        >
          <button
            type="button"
            data-testid="window-btn-minimize"
            onClick={() => void nativeWindow.minimize()}
            title="Minimize"
            aria-label="Minimize Window"
            className="w-7 h-6 rounded-[7px] flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] hover:bg-white/[0.07] transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="window-btn-maximize"
            onClick={async () => {
              const next = await nativeWindow.toggleMaximize();
              setIsMaximized(next);
            }}
            title={isMaximized ? 'Restore Down' : 'Maximize'}
            aria-label={isMaximized ? 'Restore Window' : 'Maximize Window'}
            className="w-7 h-6 rounded-[7px] flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] hover:bg-white/[0.07] transition-colors cursor-pointer"
          >
            {isMaximized ? (
              <Copy className="w-3.5 h-3.5 rotate-90" />
            ) : (
              <Square className="w-3 h-3" />
            )}
          </button>
          <button
            type="button"
            data-testid="window-btn-close"
            onClick={() => {
              void nativeWindow.close();
              onExitApp();
            }}
            title="Close Application"
            aria-label="Close Window"
            className="w-7 h-6 rounded-[7px] flex items-center justify-center text-[#A8AFB8] hover:text-white hover:bg-[#A63A3A] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* ROW 2: FLOATING TRANSPARENT CURVED MAIN NAVIGATION & COMMAND BAR (ZERO BOTTOM LINE) */}
      <div className="h-11 px-2.5 flex items-center justify-between gap-2 bg-[#141619]">
        {/* LEFT: Floating Curved Menu Bar + Undo/Redo + Project Name */}
        <div className="flex items-center gap-1.5 min-w-0">
          <nav aria-label="Application Menu Bar" className="curved-nav-glass rounded-[12px] p-0.5 flex items-center gap-0.5 shrink-0">
            {/* 1. FILE MENU (Contains Export) */}
            <div className="relative">
              <button
                type="button"
                data-testid="menu-file"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'file'}
                onClick={() => toggleMenu('file')}
                onMouseEnter={() => hoverSwitch('file')}
                className={menuBtnClass('file')}
              >
                File
              </button>
              {openMenu === 'file' && (
                <LiquidGlassSurface
                  variant="floating"
                  magnify
                  role="menu"
                  aria-label="File Menu"
                  className="animate-dropdown-in absolute left-0 top-8 w-64 rounded-xl p-1.5 z-50 space-y-0.5"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canCreateTab}
                    onClick={() => { onNewProject(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-40`}
                  >
                    <span>New Project</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Ctrl+N</span>
                  </button>
                  {onOpenProjectTemplates && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { onOpenProjectTemplates(); closeAll(); }}
                      className={itemClass}
                    >
                      <span>New from Template…</span>
                    </button>
                  )}
                  <button type="button" role="menuitem" onClick={() => { fileInputRef.current?.click(); closeAll(); }} className={itemClass}>
                    <span>Open Project…</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Ctrl+O</span>
                  </button>

                  {/* Open Recent */}
                  <div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setShowRecentSub((v) => !v)}
                      className={itemClass}
                    >
                      <span>Open Recent</span>
                      <ChevronRight className={`w-3 h-3 text-[#68707C] transition-transform ${showRecentSub ? 'rotate-90' : ''}`} />
                    </button>
                    {showRecentSub && (
                      <div className="mt-0.5 ml-2 pl-2 border-l border-white/[0.1] space-y-0.5">
                        {recentProjects.length === 0 ? (
                          <div className="px-2 py-1 text-[10px] text-[#68707C]">No recent projects yet</div>
                        ) : (
                          recentProjects.slice(0, 5).map((entry) => (
                            <button
                              key={entry.id}
                              type="button"
                              onClick={() => {
                                onOpenRecentProject(entry);
                                closeAll();
                              }}
                              className="w-full h-6 px-2 rounded-md text-[10px] text-[#C2C6CE] hover:text-white hover:bg-white/[0.08] flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <span className="truncate">{entry.name}</span>
                              <span className="font-mono text-[9px] text-[#68707C] shrink-0">{entry.aspect}</span>
                            </button>
                          ))
                        )}
                        <button
                          type="button"
                          onClick={() => { onResetDemo(); closeAll(); }}
                          className="w-full h-6 px-2 rounded-md text-[10px] text-[#989EA9] hover:text-white hover:bg-white/[0.08] text-left cursor-pointer"
                        >
                          Load Cinema Demo Sequence
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="h-px bg-white/[0.08] my-1" />
                  <button type="button" role="menuitem" onClick={() => { onSaveProject(); closeAll(); }} className={itemClass}>
                    <span>Save</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Ctrl+S</span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => { onSaveProjectAs(); closeAll(); }} className={itemClass}>
                    <span>Save As…</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Ctrl+Shift+S</span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => { onSaveProjectCopy(); closeAll(); }} className={itemClass}>
                    <span>Save Copy…</span>
                  </button>
                  {onOpenVersionHistory && (
                    <button type="button" role="menuitem" onClick={() => { onOpenVersionHistory(); closeAll(); }} className={itemClass}>
                      <span>Version History &amp; Backups…</span>
                    </button>
                  )}
                  <button type="button" role="menuitem" onClick={() => { onExportArchivePackage(); closeAll(); }} className={itemClass}>
                    <span>Archive Portable Package…</span>
                  </button>
                  {onConsolidateMedia && (
                    <button type="button" role="menuitem" onClick={() => { onConsolidateMedia(); closeAll(); }} className={itemClass}>
                      <span>Consolidate Referenced Media</span>
                    </button>
                  )}
                  {onExportMetadataJson && (
                    <button type="button" role="menuitem" onClick={() => { onExportMetadataJson(); closeAll(); }} className={itemClass}>
                      <span>Export Project Metadata JSON</span>
                    </button>
                  )}
                  {onOpenMissingMediaReport && (
                    <button type="button" role="menuitem" onClick={() => { onOpenMissingMediaReport(); closeAll(); }} className={itemClass}>
                      <span>Missing Media Report…</span>
                      {missingMediaCount > 0 && (
                        <span className="text-[10px] font-mono text-amber-300">{missingMediaCount}</span>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canCreateTab}
                    onClick={() => { onDuplicateActiveTab(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-40`}
                  >
                    <span>Duplicate Project to New Tab</span>
                  </button>

                  <div className="h-px bg-white/[0.08] my-1" />
                  <button type="button" role="menuitem" onClick={() => { mediaInputRef.current?.click(); closeAll(); }} className={itemClass}>
                    <span>Import Media…</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Ctrl+I</span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => { fileInputRef.current?.click(); closeAll(); }} className={itemClass}>
                    <span>Import Project…</span>
                  </button>
                  {onImportInterchangeFile && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="file-menu-import-interchange"
                      onClick={() => { exchangeInputRef.current?.click(); closeAll(); }}
                      className={itemClass}
                    >
                      <span>Import EDL / FCPXML / OTIO…</span>
                    </button>
                  )}

                  <div className="h-px bg-white/[0.08] my-1" />
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="file-menu-export"
                    onClick={() => { onOpenExport(); closeAll(); }}
                    className={`${itemClass} font-semibold text-[#F2F3F5] bg-white/[0.06]`}
                  >
                    <span>Export…</span>
                    <span className="text-[10px] font-mono text-[#C2C6CE]">Ctrl+E</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { onOpenSettings('rendering'); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Project Settings…</span>
                  </button>

                  <div className="h-px bg-white/[0.08] my-1" />
                  <button type="button" role="menuitem" onClick={() => { onCloseProject(); closeAll(); }} className={itemClass}>
                    <span>Close Project</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Ctrl+W</span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => { onExitApp(); closeAll(); }} className={itemClass}>
                    <span>Exit</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Alt+F4</span>
                  </button>
                </LiquidGlassSurface>
              )}
            </div>

            {/* 2. EDIT MENU */}
            <div className="relative">
              <button
                type="button"
                data-testid="menu-edit"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'edit'}
                onClick={() => toggleMenu('edit')}
                onMouseEnter={() => hoverSwitch('edit')}
                className={menuBtnClass('edit')}
              >
                Edit
              </button>
              {openMenu === 'edit' && (
                <LiquidGlassSurface
                  variant="floating"
                  magnify
                  role="menu"
                  aria-label="Edit Menu"
                  className="animate-dropdown-in absolute left-0 top-8 w-64 rounded-xl p-1.5 z-50 space-y-0.5"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canUndo}
                    onClick={() => { onUndo(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Undo</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Ctrl+Z</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canRedo}
                    onClick={() => { onRedo(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Redo</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Ctrl+Shift+Z</span>
                  </button>

                  <div className="h-px bg-white/[0.08] my-1" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!onSplitAtPlayhead}
                    onClick={() => { onSplitAtPlayhead?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Split / Blade at Playhead</span>
                    <span className="text-[10px] font-mono text-[#68707C]">C</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasSelectedClip || !onDuplicateSelectedClip}
                    onClick={() => { onDuplicateSelectedClip?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Duplicate Selected Clip</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasSelectedClip || !onDeleteSelectedClip}
                    onClick={() => { onDeleteSelectedClip?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Delete Selected Clip</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Del</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasSelectedClip || !onRippleDeleteSelectedClip}
                    onClick={() => { onRippleDeleteSelectedClip?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Ripple Delete Selected Clip</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Shift+Del</span>
                  </button>

                  <div className="h-px bg-white/[0.08] my-1" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasSelectedClip || !onCopyAttributes}
                    onClick={() => { onCopyAttributes?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Copy Clip Attributes</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasSelectedClip || !hasClipboardAttributes || !onPasteAttributes}
                    onClick={() => { onPasteAttributes?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Paste Clip Attributes</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasSelectedClip || !onTrimStartToPlayhead}
                    onClick={() => { onTrimStartToPlayhead?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Trim Start to Playhead</span>
                    <span className="text-[10px] font-mono text-[#68707C]">Q</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasSelectedClip || !onTrimEndToPlayhead}
                    onClick={() => { onTrimEndToPlayhead?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Trim End to Playhead</span>
                    <span className="text-[10px] font-mono text-[#68707C]">W</span>
                  </button>

                  <div className="h-px bg-white/[0.08] my-1" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!onMarkIn}
                    onClick={() => { onMarkIn?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Mark In Point</span>
                    <span className="text-[10px] font-mono text-[#68707C]">I</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!onMarkOut}
                    onClick={() => { onMarkOut?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Mark Out Point</span>
                    <span className="text-[10px] font-mono text-[#68707C]">O</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!onClearInOut}
                    onClick={() => { onClearInOut?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Clear In / Out Points</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!onAddMarker}
                    onClick={() => { onAddMarker?.(); closeAll(); }}
                    className={`${itemClass} disabled:opacity-35`}
                  >
                    <span>Add Timeline Marker</span>
                    <span className="text-[10px] font-mono text-[#68707C]">M</span>
                  </button>
                </LiquidGlassSurface>
              )}
            </div>

            {/* 3. VIEW MENU */}
            <div className="relative">
              <button
                type="button"
                data-testid="menu-view"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'view'}
                onClick={() => toggleMenu('view')}
                onMouseEnter={() => hoverSwitch('view')}
                className={menuBtnClass('view')}
              >
                View
              </button>
              {openMenu === 'view' && (
                <LiquidGlassSurface
                  variant="floating"
                  magnify
                  role="menu"
                  aria-label="View Menu"
                  className="animate-dropdown-in absolute left-0 top-8 w-60 rounded-xl p-1.5 z-50 space-y-0.5"
                >
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={dualMonitor}
                    onClick={() => { onToggleDualMonitor(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Source &amp; Program Monitors</span>
                    {dualMonitor && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                  </button>
                  {onToggleViewMode25D && (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={viewMode25D}
                      onClick={() => { onToggleViewMode25D(); closeAll(); }}
                      className={itemClass}
                    >
                      <span>2.5D / 3D Canvas Overlay</span>
                      {viewMode25D && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                    </button>
                  )}
                  {onToggleKeyframeGraph && (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={showKeyframeGraph}
                      onClick={() => { onToggleKeyframeGraph(); closeAll(); }}
                      className={itemClass}
                    >
                      <span>Keyframe Curve Editor</span>
                      {showKeyframeGraph && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={showVfxNodes}
                    onClick={() => { onToggleVfxNodes(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>VFX Node Graph Dock</span>
                    {showVfxNodes && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={showScopes}
                    onClick={() => { onToggleScopes(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Colour Video Scopes</span>
                    {showScopes && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={showAudioMixer}
                    onClick={() => { onToggleAudioMixer(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Audio Mixer Console</span>
                    {showAudioMixer && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                  </button>
                  {onTogglePerfMonitor && (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={showPerfMonitor}
                      onClick={() => { onTogglePerfMonitor(); closeAll(); }}
                      className={itemClass}
                    >
                      <span>Render Performance Monitor</span>
                      {showPerfMonitor && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                    </button>
                  )}
                </LiquidGlassSurface>
              )}
            </div>

            {/* 4. SEQUENCE MENU */}
            <div className="relative">
              <button
                type="button"
                data-testid="menu-sequence"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'sequence'}
                onClick={() => toggleMenu('sequence')}
                onMouseEnter={() => hoverSwitch('sequence')}
                className={menuBtnClass('sequence')}
              >
                Sequence
              </button>
              {openMenu === 'sequence' && (
                <LiquidGlassSurface
                  variant="floating"
                  magnify
                  role="menu"
                  aria-label="Sequence Menu"
                  className="animate-dropdown-in absolute left-0 top-8 w-60 rounded-xl p-1.5 z-50 space-y-0.5"
                >
                  {onCreateSequence && (
                    <button type="button" role="menuitem" onClick={() => { onCreateSequence(); closeAll(); }} className={itemClass}>
                      <span>New Timeline Sequence</span>
                    </button>
                  )}
                  {onDuplicateActiveSequence && (
                    <button type="button" role="menuitem" onClick={() => { onDuplicateActiveSequence(); closeAll(); }} className={itemClass}>
                      <span>Duplicate Active Sequence</span>
                    </button>
                  )}
                  {(onCreateSequence || onDuplicateActiveSequence) && <div className="h-px bg-white/[0.08] my-1" />}
                  {onAddVideoTrack && (
                    <button type="button" role="menuitem" onClick={() => { onAddVideoTrack(); closeAll(); }} className={itemClass}>
                      <span>Add Video Track</span>
                    </button>
                  )}
                  {onAddAudioTrack && (
                    <button type="button" role="menuitem" onClick={() => { onAddAudioTrack(); closeAll(); }} className={itemClass}>
                      <span>Add Audio Track</span>
                    </button>
                  )}
                  <div className="h-px bg-white/[0.08] my-1" />
                  {onToggleSnapping && (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={snapping}
                      onClick={() => { onToggleSnapping(); closeAll(); }}
                      className={itemClass}
                    >
                      <span>Timeline Snapping</span>
                      {snapping && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                    </button>
                  )}
                  {onToggleLoopEditMode && (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={loopEditMode}
                      onClick={() => { onToggleLoopEditMode(); closeAll(); }}
                      className={itemClass}
                    >
                      <span>Loop Around Edit Point</span>
                      {loopEditMode && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { onOpenSettings('rendering'); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Sequence Settings ({canvas.width}×{canvas.height})</span>
                  </button>
                </LiquidGlassSurface>
              )}
            </div>

            {/* 5. EFFECTS MENU */}
            <div className="relative">
              <button
                type="button"
                data-testid="menu-effects"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'effects'}
                onClick={() => toggleMenu('effects')}
                onMouseEnter={() => hoverSwitch('effects')}
                className={menuBtnClass('effects')}
              >
                Effects
              </button>
              {openMenu === 'effects' && (
                <LiquidGlassSurface
                  variant="floating"
                  magnify
                  role="menu"
                  aria-label="Effects Menu"
                  className="animate-dropdown-in absolute left-0 top-8 w-60 rounded-xl p-1.5 z-50 space-y-0.5"
                >
                  <button type="button" role="menuitem" onClick={() => { onOpenEffectsLibrary('all'); closeAll(); }} className={itemClass}>
                    <span>Open Effects Library</span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => { onFocusAppliedEffects(); closeAll(); }} className={itemClass}>
                    <span>Applied Effects</span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => { onOpenEffectsLibrary('presets'); closeAll(); }} className={itemClass}>
                    <span>Effect Presets</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button type="button" role="menuitem" onClick={() => { onOpenEffectsLibrary('recent'); closeAll(); }} className={itemClass}>
                    <span>Recently Used</span>
                    <span className="text-[10px] font-mono text-[#68707C]">{recentEffects.length}</span>
                  </button>
                  {recentEffects.slice(0, 3).map((fxType) => {
                    const def = EFFECT_CATALOG.find((e) => e.type === fxType);
                    if (!def) return null;
                    return (
                      <button
                        key={`rec-${fxType}`}
                        type="button"
                        onClick={() => { onApplyEffect(fxType); closeAll(); }}
                        className="w-full h-6 pl-5 pr-2.5 rounded-md text-[10px] text-[#989EA9] hover:text-white hover:bg-white/[0.07] text-left truncate cursor-pointer"
                      >
                        Apply {def.name}
                      </button>
                    );
                  })}
                  <button type="button" role="menuitem" onClick={() => { onOpenEffectsLibrary('favorites'); closeAll(); }} className={itemClass}>
                    <span>Favourite Effects</span>
                    <span className="text-[10px] font-mono text-[#68707C]">{favoriteEffects.length}</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button type="button" role="menuitem" onClick={() => { onOpenEffectManagement(); closeAll(); }} className={itemClass}>
                    <span>Effect Management…</span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => { onOpenPluginManager(); closeAll(); }} className={itemClass}>
                    <span>Manage Effect Plugins…</span>
                  </button>
                </LiquidGlassSurface>
              )}
            </div>

            {/* 6. TOOLS MENU */}
            <div className="relative">
              <button
                type="button"
                data-testid="menu-tools"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'tools'}
                onClick={() => toggleMenu('tools')}
                onMouseEnter={() => hoverSwitch('tools')}
                className={menuBtnClass('tools')}
              >
                Tools
              </button>
              {openMenu === 'tools' && (
                <LiquidGlassSurface
                  variant="floating"
                  magnify
                  role="menu"
                  aria-label="Tools Menu"
                  className="animate-dropdown-in absolute left-0 top-8 w-60 rounded-xl p-1.5 z-50 space-y-0.5"
                >
                  {onChangeTool &&
                    (
                      [
                        ['select', 'Selection Tool (V)'],
                        ['razor', 'Razor / Blade Tool (C)'],
                        ['ripple', 'Ripple Edit Tool (B)'],
                        ['roll', 'Rolling Edit Tool (N)'],
                        ['slip', 'Slip Tool (Y)'],
                        ['slide', 'Slide Tool (U)'],
                        ['rate-stretch', 'Rate Stretch Tool (R)'],
                        ['pen', 'Pen / Mask Bezier Tool (P)'],
                      ] as [EditTool, string][]
                    ).map(([toolId, label]) => (
                      <button
                        key={toolId}
                        type="button"
                        role="menuitemradio"
                        aria-checked={activeTool === toolId}
                        onClick={() => { onChangeTool(toolId); closeAll(); }}
                        className={itemClass}
                      >
                        <span>{label}</span>
                        {activeTool === toolId && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                      </button>
                    ))}
                  {onToggleEyedropper && (
                    <>
                      <div className="h-px bg-white/[0.08] my-1" />
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={eyedropperActive}
                        onClick={() => { onToggleEyedropper(); closeAll(); }}
                        className={itemClass}
                      >
                        <span>Chroma Key Eyedropper</span>
                        {eyedropperActive && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                      </button>
                    </>
                  )}
                  {(onToggleGlobalProxies || onGenerateProxiesDefault) && (
                    <>
                      <div className="h-px bg-white/[0.08] my-1" />
                      {onToggleGlobalProxies && (
                        <button
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={useProxies}
                          onClick={() => { onToggleGlobalProxies(); closeAll(); }}
                          className={itemClass}
                        >
                          <span>Use Optimized Proxies</span>
                          {useProxies && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                        </button>
                      )}
                      {onGenerateProxiesDefault && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => { onGenerateProxiesDefault(); closeAll(); }}
                          className={itemClass}
                        >
                          <span>Generate Half-Res Proxies</span>
                        </button>
                      )}
                    </>
                  )}
                </LiquidGlassSurface>
              )}
            </div>

            {/* 7. WINDOWS MENU */}
            <div className="relative">
              <button
                type="button"
                data-testid="menu-windows"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'windows'}
                onClick={() => toggleMenu('windows')}
                onMouseEnter={() => hoverSwitch('windows')}
                className={menuBtnClass('windows')}
              >
                Windows
              </button>
              {openMenu === 'windows' && (
                <LiquidGlassSurface
                  variant="floating"
                  magnify
                  role="menu"
                  aria-label="Windows Menu"
                  className="animate-dropdown-in absolute left-0 top-8 w-64 rounded-xl p-1.5 z-50 space-y-0.5"
                >
                  <div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setShowLayoutsSub((v) => !v)}
                      className={itemClass}
                    >
                      <span>Workspace Layouts</span>
                      <ChevronRight className={`w-3 h-3 text-[#68707C] transition-transform ${showLayoutsSub ? 'rotate-90' : ''}`} />
                    </button>
                    {showLayoutsSub && (
                      <div className="mt-0.5 ml-2 pl-2 border-l border-[#303740] space-y-0.5">
                        {onApplyLayoutPreset && (
                          <>
                            <div className="px-2 pt-1 pb-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#737D88]">
                              Layout Presets
                            </div>
                            {WORKSPACE_LAYOUT_PRESETS.map((preset) => (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => { onApplyLayoutPreset(preset.id); closeAll(); }}
                                className="w-full h-6 px-2 rounded-[6px] text-[10px] text-[#F0F2F5] hover:text-white hover:bg-[#272D34] flex items-center justify-between cursor-pointer"
                              >
                                <span>{preset.label}</span>
                                {activeLayoutPreset === preset.id && <Check className="w-3 h-3 text-[#8298B0]" />}
                              </button>
                            ))}
                            <div className="h-px bg-[#303740] my-1" />
                          </>
                        )}
                        {WORKSPACE_OPTIONS.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => { onChangeWorkspace(w.id); closeAll(); }}
                            className="w-full h-6 px-2 rounded-[6px] text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] flex items-center justify-between cursor-pointer"
                          >
                            <span>{w.label} Workspace</span>
                            {workspace === w.id && <Check className="w-3 h-3 text-[#8298B0]" />}
                          </button>
                        ))}
                        {workspaceSnapshots.length > 0 && (
                          <>
                            <div className="h-px bg-[#303740] my-1" />
                            <div className="px-2 pt-0.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#737D88]">
                              Docking Snapshots
                            </div>
                            {workspaceSnapshots.map((snap) => (
                              <div key={snap.id} className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onRestoreWorkspaceSnapshot?.(snap.id);
                                    closeAll();
                                  }}
                                  className="flex-1 h-6 px-2 rounded-[5px] text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] text-left truncate cursor-pointer"
                                >
                                  {snap.name}
                                </button>
                                {onDeleteWorkspaceSnapshot && (
                                  <button
                                    type="button"
                                    title={`Delete snapshot ${snap.name}`}
                                    aria-label={`Delete snapshot ${snap.name}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteWorkspaceSnapshot(snap.id);
                                    }}
                                    className="w-5 h-5 rounded-[4px] flex items-center justify-center text-[#737D88] hover:text-red-300 hover:bg-[#272D34] cursor-pointer shrink-0"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </>
                        )}
                        {savedLayouts.map((ly) => (
                          <button
                            key={ly.name}
                            type="button"
                            onClick={() => { onRestoreLayout(ly); closeAll(); }}
                            className="w-full h-6 px-2 rounded-[6px] text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] text-left truncate cursor-pointer"
                          >
                            Saved: {ly.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="h-px bg-white/[0.08] my-1" />
                  {[
                    { label: 'Media Browser', active: showMediaBrowser, onClick: onToggleMediaBrowser },
                    { label: 'Inspector', active: showInspector, onClick: onToggleInspector },
                    { label: 'Program Monitor', active: showProgramMonitor, onClick: onToggleProgramMonitor },
                    { label: 'Source Monitor', active: dualMonitor, onClick: onToggleDualMonitor },
                    { label: 'Timeline', active: showTimeline, onClick: onToggleTimeline },
                    { label: 'VFX Nodes', active: showVfxNodes, onClick: onToggleVfxNodes },
                    ...(onTogglePerfMonitor ? [{ label: 'Render Performance Monitor', active: showPerfMonitor, onClick: onTogglePerfMonitor }] : []),
                    ...(workspace === 'color' ? [{ label: 'Scopes', active: showScopes, onClick: onToggleScopes }] : []),
                    ...(workspace === 'audio' ? [{ label: 'Audio Mixer', active: showAudioMixer, onClick: onToggleAudioMixer }] : []),
                  ].map((panel) => (
                    <button
                      key={panel.label}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={panel.active}
                      onClick={() => { panel.onClick(); closeAll(); }}
                      className={itemClass}
                    >
                      <span>{panel.label}</span>
                      {panel.active && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                    </button>
                  ))}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { onOpenPluginManager(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Plugin Manager…</span>
                    <span className="text-[10px] font-mono text-[#68707C]">{installedPluginCount}</span>
                  </button>

                  <div className="h-px bg-white/[0.08] my-1" />
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={swapSidePanels}
                    onClick={() => { onToggleSwapSidePanels(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Swap Left / Right Dock</span>
                    {swapSidePanels && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                  </button>
                  <button type="button" role="menuitem" onClick={() => { onResetLayout(); closeAll(); }} className={itemClass}>
                    <span>Reset Workspace</span>
                  </button>

                  {savingLayout ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (layoutDraft.trim()) {
                          const trimmed = layoutDraft.trim();
                          onSaveCurrentLayout(trimmed);
                          onSaveWorkspaceSnapshot?.(trimmed);
                          setLayoutDraft('');
                          closeAll();
                        }
                      }}
                      className="flex items-center gap-1 px-1 pt-1"
                    >
                      <input
                        type="text"
                        value={layoutDraft}
                        onChange={(e) => setLayoutDraft(e.target.value)}
                        placeholder="Layout name…"
                        autoFocus
                        className="flex-1 h-7 px-2 rounded-[6px] bg-[#101113] border border-[#303740] text-[11px] text-[#F2F3F5] focus:outline-none focus:border-[#8298B0]"
                      />
                      <button
                        type="submit"
                        className="h-7 px-3 rounded-[6px] graphite-btn-active text-white text-[10px] font-semibold cursor-pointer"
                      >
                        Save
                      </button>
                    </form>
                  ) : (
                    <button type="button" role="menuitem" onClick={() => setSavingLayout(true)} className={itemClass}>
                      <span>Save Workspace Layout…</span>
                    </button>
                  )}
                </LiquidGlassSurface>
              )}
            </div>

            {/* 4. SETTINGS MENU */}
            <div className="relative">
              <button
                type="button"
                data-testid="menu-settings"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'settings'}
                onClick={() => toggleMenu('settings')}
                onMouseEnter={() => hoverSwitch('settings')}
                className={menuBtnClass('settings')}
              >
                Settings
              </button>
              {openMenu === 'settings' && (
                <LiquidGlassSurface
                  variant="floating"
                  magnify
                  role="menu"
                  aria-label="Settings Menu"
                  className="animate-dropdown-in absolute left-0 top-8 w-56 rounded-xl p-1.5 z-50 space-y-0.5"
                >
                  {(
                    [
                      ['general', 'General'],
                      ['appearance', 'Appearance'],
                      ['performance', 'Performance & WebGPU'],
                      ['playback', 'Playback'],
                      ['rendering', 'Rendering'],
                      ['audio', 'Audio'],
                      ['colour', 'Colour Management'],
                      ['shortcuts', 'Keyboard Shortcuts'],
                      ['workspace', 'Workspace Preferences'],
                    ] as [SettingsTabId, string][]
                  ).map(([tabId, label]) => (
                    <button
                      key={tabId}
                      type="button"
                      role="menuitem"
                      onClick={() => { onOpenSettings(tabId); closeAll(); }}
                      className={itemClass}
                    >
                      <span>{label}</span>
                    </button>
                  ))}
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { onOpenPluginManager(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Plugin Manager…</span>
                    <span className="font-mono text-[10px] text-[#8B939E]">{installedPluginCount}</span>
                  </button>
                  {onTogglePerfMonitor && (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={showPerfMonitor}
                      onClick={() => { onTogglePerfMonitor(); closeAll(); }}
                      className={itemClass}
                    >
                      <span>Performance & Telemetry</span>
                      {showPerfMonitor && <Check className="w-3.5 h-3.5 text-[#F2F3F5]" />}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { onOpenUpdates(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Check for Updates…</span>
                    {availableUpdatesCount > 0 && (
                      <span className="font-mono text-[10px] text-[#F1F2F4]">{availableUpdatesCount}</span>
                    )}
                  </button>
                </LiquidGlassSurface>
              )}
            </div>

            {/* 5. HELP MENU */}
            <div className="relative">
              <button
                type="button"
                data-testid="menu-help"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'help'}
                onClick={() => toggleMenu('help')}
                onMouseEnter={() => hoverSwitch('help')}
                className={menuBtnClass('help')}
              >
                Help
              </button>
              {openMenu === 'help' && (
                <LiquidGlassSurface
                  variant="floating"
                  magnify
                  role="menu"
                  aria-label="Help Menu"
                  className="animate-dropdown-in absolute left-0 top-8 w-52 rounded-xl p-1.5 z-50 space-y-0.5"
                >
                  {(
                    [
                      ['guide', 'User Guide'],
                      ['shortcuts', 'Keyboard Shortcuts'],
                      ['tutorials', 'Tutorials'],
                      ['documentation', 'Documentation'],
                      ['about', 'About LOOKOUT'],
                      ['report', 'Report an Issue'],
                    ] as [HelpTopicId, string][]
                  ).map(([topicId, label]) => (
                    <button
                      key={topicId}
                      type="button"
                      role="menuitem"
                      onClick={() => { onOpenHelp(topicId); closeAll(); }}
                      className={itemClass}
                    >
                      <span>{label}</span>
                    </button>
                  ))}
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { onOpenUpdates(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Check for Updates…</span>
                  </button>
                </LiquidGlassSurface>
              )}
            </div>
          </nav>

          {/* LEFT-SIDE UNDO / REDO CONTROLS (FLOATING TRANSPARENT CURVED GROUP) */}
          <div className="curved-nav-glass rounded-[12px] flex items-center p-0.5 shrink-0">
            <button
              type="button"
              data-testid="undo-btn"
              disabled={!canUndo}
              onClick={onUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="unified-tool-item w-7 h-7 flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] disabled:opacity-30 transition-colors cursor-pointer"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              data-testid="redo-btn"
              disabled={!canRedo}
              onClick={onRedo}
              title="Redo (Ctrl+Shift+Z)"
              aria-label="Redo"
              className="unified-tool-item w-7 h-7 flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] disabled:opacity-30 transition-colors cursor-pointer"
            >
              <Redo2 className="w-4 h-4" />
            </button>
          </div>

          {/* LEFT-SIDE EDITABLE PROJECT NAME + SAVE STATUS */}
          <div className="hidden 2xl:flex items-center gap-1.5 min-w-0 ml-1">
            {editingName ? (
              <input
                type="text"
                aria-label="Project Name"
                value={nameDraft}
                autoFocus
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={() => {
                  setEditingName(false);
                  if (nameDraft.trim()) onRenameProject(nameDraft.trim());
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setEditingName(false);
                    if (nameDraft.trim()) onRenameProject(nameDraft.trim());
                  }
                  if (e.key === 'Escape') {
                    setNameDraft(projectName);
                    setEditingName(false);
                  }
                }}
                className="h-6 w-32 px-2 rounded-[7px] bg-[#111316] border border-[#8298B0] text-[11px] text-[#F1F2F4] focus:outline-none"
              />
            ) : (
              <button
                type="button"
                data-testid="project-name-btn"
                onClick={() => setEditingName(true)}
                title="Click to rename active project"
                className="text-[11px] text-[#F1F2F4] hover:text-white truncate max-w-[136px] px-1.5 py-0.5 rounded-[7px] hover:bg-white/[0.06] transition-colors cursor-text"
              >
                {projectName}
              </button>
            )}
            <span
              data-testid="project-save-status"
              title={lastSavedAt ? `Last saved at ${new Date(lastSavedAt).toLocaleTimeString()}` : 'Not saved yet'}
              className="text-[10px] font-mono text-[#A5ABB3] whitespace-nowrap"
            >
              {statusText}
            </span>
          </div>
        </div>

        {/* CENTER: FLOATING TRANSPARENT CURVED WORKSPACE NAVIGATION (14px RADIUS, ZERO BOTTOM LINE) */}
        <div className="relative flex items-center justify-center shrink-0">
          <div className="hidden xl:flex">
            <LiquidGlassSegmentedControl
              options={WORKSPACE_GLASS_OPTIONS}
              value={workspace}
              onChange={onChangeWorkspace}
              ariaLabel="Workspaces"
              size="md"
              variant="primary"
              fullWidth={false}
              className="liquid-glass-nav rounded-[14px]"
              testId="primary-workspace-nav"
              capsuleTestId="nav-liquid-capsule"
            />
          </div>

          <button
            type="button"
            data-testid="workspace-dropdown-trigger"
            aria-haspopup="listbox"
            aria-expanded={openMenu === 'workspace'}
            onClick={() => toggleMenu('workspace')}
            className={`xl:hidden h-8 px-3 rounded-[14px] text-[12px] font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap lookout-pill-nav liquid-glass-nav ${
              openMenu === 'workspace' ? 'text-[#FFFFFF]' : 'text-[#F1F2F4]'
            }`}
          >
            <activeWorkspaceMeta.Icon className="w-[17px] h-[17px] text-[#FFFFFF] shrink-0" />
            <span data-testid="active-workspace-label">{activeWorkspaceMeta.label}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-[#A8AFB8] transition-transform duration-150 ${
                openMenu === 'workspace' ? 'rotate-180 text-[#FFFFFF]' : ''
              }`}
            />
          </button>

          {openMenu === 'workspace' && (
            <LiquidGlassSurface
              variant="floating"
              role="listbox"
              aria-label="Select Workspace"
              data-testid="workspace-dropdown-menu"
              className="animate-dropdown-in absolute left-1/2 -translate-x-1/2 top-10 w-72 p-1.5 z-50 space-y-0.5"
            >
              {WORKSPACE_OPTIONS.map((opt) => {
                const isCurrent = workspace === opt.id;
                const OptIcon = opt.Icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isCurrent}
                    data-testid={`workspace-option-${opt.id}`}
                    onClick={() => {
                      onChangeWorkspace(opt.id);
                      closeAll();
                    }}
                    className={`w-full px-2.5 py-2 rounded-[6px] text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                      isCurrent
                        ? 'graphite-btn-active'
                        : 'text-[#CBD2DC] hover:bg-[#272D34] hover:text-[#FFFFFF] border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <OptIcon
                        className={`w-[17px] h-[17px] shrink-0 ${
                          isCurrent ? 'text-[#FFFFFF]' : 'text-[#CBD2DC]'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-[12px] font-semibold flex items-center gap-1.5">
                          <span>{opt.label}</span>
                          {isCurrent && <Check className="w-3.5 h-3.5 text-[#8298B0]" />}
                        </div>
                        <div className="text-[10.5px] text-[#AAB1BA] truncate">{opt.summary}</div>
                      </div>
                    </div>
                    <kbd className="px-1.5 py-0.5 rounded-[5px] bg-[#15181D] border border-[#303740] font-mono text-[10px] text-[#AAB1BA]">
                      {opt.shortcut}
                    </kbd>
                  </button>
                );
              })}
            </LiquidGlassSurface>
          )}
        </div>

        {/* RIGHT: FLOATING TRANSPARENT CURVED WORKSPACE UTILITY BAR */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Active Sequence Format & Duration Readout (unboxed metadata on wide viewports) */}
          <div
            title="Active sequence resolution, frame rate, and duration"
            className="hidden 2xl:flex items-center gap-1.5 text-[10px] font-mono tabular-nums text-[#7C8591] select-none whitespace-nowrap"
          >
            <span>{canvas.width}×{canvas.height}</span>
            <span aria-hidden="true">·</span>
            <span>{canvas.fps} fps</span>
            {durationTimecode && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#A8AFB8]">{durationTimecode}</span>
              </>
            )}
          </div>
          {/* Workspace Layout Preset & View Controls Switcher */}
          {onApplyLayoutPreset && (
            <div className="relative">
              <button
                type="button"
                data-testid="layout-preset-trigger"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'preset'}
                onClick={() => toggleMenu('preset')}
                title="Workspace Layout Presets & View Controls"
                className={`curved-nav-glass h-8 px-2.5 rounded-[12px] text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                  openMenu === 'preset' ? 'text-[#FFFFFF] bg-white/[0.095]' : 'text-[#F1F2F4] hover:text-[#FFFFFF]'
                }`}
              >
                <LayoutGrid className="w-4 h-4 text-[#A8AFB8]" />
                <span className="hidden lg:inline">{activePresetMeta.label}</span>
                <ChevronDown className="w-3.5 h-3.5 text-[#A5ABB3]" />
              </button>
              {openMenu === 'preset' && (
                <LiquidGlassSurface
                  variant="floating"
                  role="menu"
                  aria-label="Workspace Layout Presets"
                  data-testid="layout-preset-menu"
                  className="animate-dropdown-in absolute right-0 top-10 w-64 p-1.5 z-50 space-y-0.5"
                >
                  <div className="px-2 py-1 text-[10.5px] font-semibold text-[#A5ABB3]">
                    Workspace Presets
                  </div>
                  {WORKSPACE_LAYOUT_PRESETS.map((preset) => {
                    const isCurrent = activeLayoutPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isCurrent}
                        data-testid={`layout-preset-${preset.id}`}
                        onClick={() => {
                          onApplyLayoutPreset(preset.id);
                          closeAll();
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-[7px] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isCurrent
                            ? 'graphite-btn-active'
                            : 'text-[#F1F2F4] hover:bg-white/[0.06] border border-transparent'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-medium leading-tight">{preset.label}</div>
                          <div className="text-[10.5px] text-[#A5ABB3] truncate">{preset.summary}</div>
                        </div>
                        {isCurrent && <Check className="w-3.5 h-3.5 text-[#FFFFFF] shrink-0" />}
                      </button>
                    );
                  })}

                  <div className="h-px bg-white/[0.06] my-1" />
                  <div className="px-2 py-0.5 text-[10.5px] font-semibold text-[#A5ABB3]">
                    Panels
                  </div>
                  {[
                    { label: 'Left Browser', active: showMediaBrowser, onClick: onToggleMediaBrowser },
                    { label: 'Viewer', active: showProgramMonitor, onClick: onToggleProgramMonitor },
                    { label: 'Right Inspector', active: showInspector, onClick: onToggleInspector },
                    { label: 'Timeline', active: showTimeline, onClick: onToggleTimeline },
                  ].map((panel) => (
                    <button
                      key={panel.label}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={panel.active}
                      onClick={() => panel.onClick()}
                      className={itemClass}
                    >
                      <span>{panel.label}</span>
                      {panel.active && <Check className="w-3.5 h-3.5 text-[#FFFFFF]" />}
                    </button>
                  ))}
                  <div className="h-px bg-white/[0.06] my-1" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { onToggleSwapSidePanels(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Swap Left / Right Dock</span>
                    {swapSidePanels && <Check className="w-3.5 h-3.5 text-[#FFFFFF]" />}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { onResetLayout(); closeAll(); }}
                    className={itemClass}
                  >
                    <span>Restore Default Workspace</span>
                  </button>
                </LiquidGlassSurface>
              )}
            </div>
          )}

          {/* Compact Settings Trigger (Telemetry, Plugins & Updates relocated to menus/status bar) */}
          <button
            type="button"
            data-testid="quick-settings-btn"
            onClick={() => onOpenSettings('workspace')}
            title="Application Settings (Plugins, Updates & Telemetry in menus)"
            aria-label="Application Settings"
            className="curved-nav-glass rounded-[10px] w-8 h-8 flex items-center justify-center text-[#A8AFB8] hover:text-[#FFFFFF] cursor-pointer shrink-0 transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
});
