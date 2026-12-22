import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Crosshair,
  ExternalLink,
  Film,
  Folder,
  FolderPlus,
  Grid2X2,
  Layers,
  Link2,
  List,
  Music,
  Pencil,
  PlaySquare,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Shield,
  Sparkles,
  Star,
  StretchHorizontal,
  Trash2,
  Upload,
  Volume2,
  Download,
} from 'lucide-react';
import { audioEngine } from '../engine/audioEngine';
import { BUILTIN_LUTS, parseCubeLUT } from '../engine/colorScience';
import { BUILTIN_AUDIO_PRESETS, creativeLibrary } from '../engine/creativeLibrary';
import { EFFECT_CATALOG } from '../engine/effectsEngine';
import { formatBytes } from '../engine/exportEngine';
import { pluginRegistry } from '../engine/pluginSystem';
import {
  DEFAULT_SMART_BINS,
  detectDuplicateMedia,
  evaluateSmartBin,
} from '../engine/proxyManager';
import { createDefaultTextConfig, framesToTimecode } from '../engine/timelineLogic';
import {
  BUILTIN_TRANSITION_PRESETS,
  TRANSITION_CATALOG,
  TRANSITION_CATEGORIES,
} from '../engine/transitionsEngine';
import { BUILTIN_VFX_PRESETS, customVfxRegistry } from '../engine/vfxGraphEngine';
import type {
  AudioPresetCategory,
  AudioPresetItem,
  BlendMode,
  Clip,
  CustomVfxEffect,
  EffectPreset,
  EffectType,
  LUTLayer,
  MediaItem,
  ProjectState,
  ProxyQualityPreset,
  ProxyResolutionPreset,
  TextConfig,
  TransitionPreset,
  TransitionType,
} from '../engine/types';
import { LayerHierarchyPanel } from './LayerHierarchyPanel';
import { LiquidGlassActionButton, LiquidGlassSegmentedControl } from './LiquidGlassSelector';
import { LiquidGlassSurface } from './LiquidGlassSurface';
import type { InspectorTab } from './RightInspector';

/** Left panel contains primary tabs: Media, Layers, and Effects */
export type BrowserTab = 'media' | 'layers' | 'effects';
/** Effects tab contains six compact subcategories (including Audio Presets) */
export type EffectsSubcategory = 'effects' | 'vfx' | 'transitions' | 'titles' | 'luts' | 'audio';

type MediaViewMode = 'list' | 'grid' | 'filmstrip';
type MediaSortBy = 'name' | 'duration' | 'resolution' | 'fps';
type MediaFilterKind = 'all' | 'video' | 'image' | 'audio' | 'favorites' | 'recent';

interface LeftBrowserProps {
  activeTab: BrowserTab;
  onChangeTab: (tab: BrowserTab) => void;
  effectsSubcategory?: EffectsSubcategory;
  onChangeEffectsSubcategory?: (sub: EffectsSubcategory) => void;
  media: MediaItem[];
  onImportFiles: (files: FileList) => void;
  onAddMediaToTimeline: (item: MediaItem) => void;
  onAppendMediaToTimeline?: (item: MediaItem) => void;
  onOverwriteMediaToTimeline?: (item: MediaItem) => void;
  onLoadInSource?: (item: MediaItem) => void;
  onToggleProxy: (mediaId: string) => void;
  onToggleMediaFavorite?: (mediaId: string) => void;
  onMoveMediaToBin?: (mediaId: string, bin: string) => void;
  onRelinkMedia: (mediaId: string, file: File) => void;
  onRenameMedia?: (mediaId: string, name: string) => void;
  onDeleteMediaReference?: (mediaId: string) => void;
  onCleanStaleMedia?: () => void;
  onDuplicateMediaReference?: (mediaId: string) => void;
  onReplaceMedia?: (mediaId: string, file: File) => void;
  onRevealMediaFile?: (item: MediaItem) => void;
  onApplyEffect: (type: EffectType) => void;
  onApplyPluginEffect?: (
    effectType: string,
    name: string,
    pluginId: string,
    defaultParams: Record<string, number>
  ) => void;
  onApplyEffectPreset?: (preset: EffectPreset) => void;
  onDeleteEffectPreset?: (presetId: string) => void;
  effectPresets?: EffectPreset[];
  /** Synced from App so top Effects menu and Effects Library share Favourites/Recents/Filter */
  favoriteEffects?: EffectType[];
  onToggleFavoriteEffect?: (type: EffectType) => void;
  recentEffects?: EffectType[];
  effectsFilterMode?: 'all' | 'favorites' | 'recent' | 'presets';
  onChangeEffectsFilterMode?: (mode: 'all' | 'favorites' | 'recent' | 'presets') => void;
  onApplyTransition: (edge: 'in' | 'out', type: TransitionType) => void;
  onApplyAudioFade?: (edge: 'in' | 'out', durationFrames: number) => void;
  onAddTitleClip: (name: string, config: TextConfig) => void;
  onApplyLut: (lut: LUTLayer) => void;
  hasSelectedVideoClip: boolean;
  customLuts: LUTLayer[];
  onImportCustomLut: (lut: LUTLayer) => void;
  /** Integrated Edit VFX / Compositing / Masks / Node Graph actions */
  vfxNodeMode?: boolean;
  onToggleVfxNodeMode?: () => void;
  viewMode25D?: boolean;
  onToggleViewMode25D?: () => void;
  onApplyQuickMask?: (shape: 'ellipse' | 'rectangle' | 'off') => void;
  onApplyQuickKeyer?: (mode: 'chroma' | 'luma' | 'off') => void;
  onSetClipBlendMode?: (mode: BlendMode) => void;
  onToggleObjectPlacement?: () => void;
  /** Upgraded Media & Project Management props */
  clips?: Clip[];
  useProxies?: boolean;
  onToggleGlobalProxies?: () => void;
  onGenerateProxies?: (resolution: ProxyResolutionPreset, quality: ProxyQualityPreset) => void;
  onGenerateSingleProxy?: (mediaId: string) => void;
  onCleanupProxies?: () => void;
  proxyStatusText?: string | null;
  onBatchRelinkFiles?: (files: FileList) => void;
  onOpenMissingMediaReport?: () => void;
  onBatchRenameMedia?: (mediaIds: string[], prefix: string, suffix: string) => void;
  onUpdateMediaMeta?: (mediaId: string, patch: Partial<MediaItem>) => void;
  /** Upgraded Transition Library props */
  defaultTransitionType?: TransitionType;
  onSetDefaultTransition?: (type: TransitionType) => void;
  transitionPresets?: TransitionPreset[];
  onApplyTransitionPreset?: (edge: 'in' | 'out', preset: TransitionPreset) => void;
  onDeleteTransitionPreset?: (presetId: string) => void;
  /** Published Custom VFX & Custom LUT Studio Integration */
  onApplyCustomVfx?: (effect: CustomVfxEffect) => void;
  onEditCustomVfx?: (customVfxId: string) => void;
  onOpenVfxStudio?: () => void;
  onOpenColorLutStudio?: () => void;
  onOpenTransitionEditor?: () => void;
  onOpenAudioStudio?: () => void;
  onDeleteCustomLut?: (lutId: string) => void;
  onDuplicateCustomLut?: (lut: LUTLayer) => void;
  onExportCustomLut?: (lut: LUTLayer) => void;
  /** Audio Preset Integration */
  hasSelectedAudioClip?: boolean;
  onApplyAudioPreset?: (preset: AudioPresetItem) => void;
  /** Layer Hierarchy System integration */
  project?: ProjectState;
  selectedClipId?: string | null;
  onSelectClip?: (clipId: string | null) => void;
  onCommitProject?: (updater: (prev: ProjectState) => ProjectState) => void;
  onFocusInspectorTab?: (tab: InspectorTab) => void;
}

const MEDIA_COLOR_LABELS = ['#EF4444', '#F59E0B', '#22C55E', '#3B82F6', '#A855F7', '#EC4899'];

const AUDIO_TRANSITIONS: { id: string; label: string; desc: string; edge: 'in' | 'out'; frames: number }[] = [
  { id: 'aud-fade-in-12', label: 'Constant Power Fade In (0.4s)', desc: 'Smooth 12-frame audio ramp in', edge: 'in', frames: 12 },
  { id: 'aud-fade-in-30', label: 'Long Atmospheric Fade In (1.0s)', desc: '30-frame gradual audio swell', edge: 'in', frames: 30 },
  { id: 'aud-fade-out-12', label: 'Constant Power Fade Out (0.4s)', desc: 'Smooth 12-frame audio tail out', edge: 'out', frames: 12 },
  { id: 'aud-fade-out-30', label: 'Long Fade to Silence (1.0s)', desc: '30-frame cinematic audio fade', edge: 'out', frames: 30 },
];

interface TitleTemplate {
  name: string;
  category: 'Title Templates' | 'Typography Presets' | 'Animated & 3D Titles';
  subtitle: string;
  config: Partial<TextConfig>;
}

const TITLE_PRESETS: TitleTemplate[] = [
  {
    name: 'LOOKOUT Main Title',
    category: 'Title Templates',
    subtitle: 'Baumans · Wide Tracking · Tracking Reveal',
    config: {
      content: 'LOOKOUT',
      fontFamily: 'Baumans',
      fontSize: 82,
      tracking: 22,
      animationPreset: 'tracking-reveal',
    },
  },
  {
    name: 'Editorial Lower Third',
    category: 'Title Templates',
    subtitle: 'Plus Jakarta Sans · Left Aligned Backdrop',
    config: {
      content: 'SCENE 04 — MIDNIGHT TRANSIT',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 38,
      fontWeight: 600,
      tracking: 6,
      align: 'left',
      backgroundEnabled: true,
      backgroundColor: '#08090B',
      backgroundOpacity: 0.72,
      animationPreset: 'fade-rise',
    },
  },
  {
    name: 'Typewriter Timecode Slate',
    category: 'Typography Presets',
    subtitle: 'JetBrains Mono · Character Reveal',
    config: {
      content: 'REEL 01 · CAMERA A — 35MM',
      fontFamily: 'JetBrains Mono',
      fontSize: 34,
      fontWeight: 500,
      tracking: 4,
      animationPreset: 'typewriter',
    },
  },
  {
    name: 'Vertical Editorial Stack',
    category: 'Typography Presets',
    subtitle: 'Vertical Orientation · Clean Sans',
    config: {
      content: 'CHAPTER ONE',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 44,
      fontWeight: 700,
      verticalText: true,
      leading: 1.08,
      animationPreset: 'fade-rise',
    },
  },
  {
    name: '3D Metallic Cinema Title',
    category: 'Animated & 3D Titles',
    subtitle: 'Real 3D Extrusion · Bevel · Directional Lighting',
    config: {
      content: 'DIRECTORS CUT',
      fontFamily: 'Baumans',
      fontSize: 68,
      tracking: 14,
      enable3D: true,
      extrudeDepth: 12,
      bevelDepth: 0.45,
      bevelProfile: 'round',
      frontMaterial: 'metallic',
      sideMaterial: 'matte',
      metallic: 0.78,
      roughness: 0.25,
      lightAzimuth: 38,
      lightElevation: 42,
      lightIntensity: 1.15,
      rotateY3D: -12,
      rotateX3D: 6,
      cameraFov: 52,
      glowEnabled: true,
      glowRadius: 12,
      animationPreset: 'rotate-3d',
      animUnit: 'character',
      animDurationFrames: 28,
      animStaggerFrames: 2,
      animEasing: 'ease-out',
    },
  },
  {
    name: 'Blur Reveal Kinetic Title',
    category: 'Animated & 3D Titles',
    subtitle: 'Word-by-Word Optical Blur Reveal · Glass Finish',
    config: {
      content: 'STUDIO EDITION',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 58,
      fontWeight: 700,
      tracking: 16,
      materialFinish: 'glass',
      reflectionAmount: 0.28,
      animationPreset: 'blur-reveal',
      animUnit: 'word',
      animDurationFrames: 26,
      animStaggerFrames: 5,
      animEasing: 'ease-out',
      animBlurAmount: 14,
      animOutEnabled: true,
    },
  },
  {
    name: 'Curved Arc Title',
    category: 'Animated & 3D Titles',
    subtitle: 'Arc Path · Gradient Fill · Stagger Rise',
    config: {
      content: 'CINEMA SCOPE EDITION',
      fontFamily: 'Baumans',
      fontSize: 54,
      pathMode: 'arc',
      curveAmount: 45,
      gradientEnabled: true,
      gradientStart: '#FFFFFF',
      gradientEnd: '#989EA9',
      charAnimation: 'rise-stagger',
    },
  },
];

type LibraryEffectItem =
  | { id: string; name: string; kind: 'effect'; effectType: EffectType }
  | { id: string; name: string; kind: 'plugin-effect'; effectType: string; pluginId: string; defaultParams: Record<string, number> }
  | { id: string; name: string; kind: 'keyer'; mode: 'chroma' | 'luma' }
  | { id: string; name: string; kind: 'blend'; blendMode: BlendMode };

interface LibraryEffectGroup {
  id: string;
  label: string;
  items: LibraryEffectItem[];
}

/** 7 logical categories organizing all 33 built-in effects + Keying & Compositing */
const EFFECTS_LIBRARY_GROUPS: LibraryEffectGroup[] = [
  {
    id: 'blur-focus',
    label: 'Blur and Focus',
    items: EFFECT_CATALOG.filter((e) => e.category === 'Blur & Focus').map((e) => ({
      id: `fx-${e.type}`,
      name: e.name,
      kind: 'effect',
      effectType: e.type,
    })),
  },
  {
    id: 'sharpening',
    label: 'Sharpening',
    items: EFFECT_CATALOG.filter((e) => e.category === 'Sharpening').map((e) => ({
      id: `fx-${e.type}`,
      name: e.name,
      kind: 'effect',
      effectType: e.type,
    })),
  },
  {
    id: 'lighting-optical',
    label: 'Lighting and Optical',
    items: EFFECT_CATALOG.filter((e) => e.category === 'Lighting & Optical').map((e) => ({
      id: `fx-${e.type}`,
      name: e.name,
      kind: 'effect',
      effectType: e.type,
    })),
  },
  {
    id: 'distortion',
    label: 'Distortion',
    items: EFFECT_CATALOG.filter((e) => e.category === 'Distortion').map((e) => ({
      id: `fx-${e.type}`,
      name: e.name,
      kind: 'effect',
      effectType: e.type,
    })),
  },
  {
    id: 'stylisation',
    label: 'Stylisation',
    items: EFFECT_CATALOG.filter((e) => e.category === 'Stylisation').map((e) => ({
      id: `fx-${e.type}`,
      name: e.name,
      kind: 'effect',
      effectType: e.type,
    })),
  },
  {
    id: 'film',
    label: 'Film Emulation',
    items: EFFECT_CATALOG.filter((e) => e.category === 'Film').map((e) => ({
      id: `fx-${e.type}`,
      name: e.name,
      kind: 'effect',
      effectType: e.type,
    })),
  },
  {
    id: 'keying',
    label: 'Keying & Compositing',
    items: [
      ...EFFECT_CATALOG.filter((e) => e.category === 'Keying & Compositing').map((e) => ({
        id: `fx-${e.type}`,
        name: e.name,
        kind: 'effect' as const,
        effectType: e.type,
      })),
      { id: 'key-chroma', name: 'Quick Chroma Keyer', kind: 'keyer', mode: 'chroma' },
      { id: 'key-luma', name: 'Quick Luma Keyer', kind: 'keyer', mode: 'luma' },
    ],
  },
  {
    id: 'compositing',
    label: 'Blend Composites',
    items: [
      { id: 'blend-screen', name: 'Screen Composite', kind: 'blend', blendMode: 'screen' },
      { id: 'blend-multiply', name: 'Multiply Composite', kind: 'blend', blendMode: 'multiply' },
      { id: 'blend-overlay', name: 'Overlay Composite', kind: 'blend', blendMode: 'overlay' },
      { id: 'blend-softlight', name: 'Soft Light Composite', kind: 'blend', blendMode: 'soft-light' },
      { id: 'blend-exclusion', name: 'Exclusion Composite', kind: 'blend', blendMode: 'exclusion' },
      { id: 'blend-additive', name: 'Additive Composite', kind: 'blend', blendMode: 'additive' },
    ],
  },
];

function classifyLutCategory(lut: LUTLayer, isCustom: boolean): string {
  if (isCustom || lut.origin === 'user' || lut.origin === 'imported') return 'My LUTs';
  if (lut.category) return lut.category;
  const n = lut.name.toLowerCase();
  if (n.includes('silver') || n.includes('b&w')) return 'Black & White';
  if (n.includes('bleach')) return 'Bleach Bypass';
  return 'Cinematic';
}

function getLutPreviewGradient(lutName: string): string {
  const n = lutName.toLowerCase();
  if (n.includes('2383') || n.includes('vision')) return 'linear-gradient(90deg, #0d1b24 0%, #2b5060 35%, #b97d56 72%, #f1d9bc 100%)';
  if (n.includes('teal') || n.includes('hollywood')) return 'linear-gradient(90deg, #07222b 0%, #1c6b78 40%, #d47b3a 75%, #ffe0b8 100%)';
  if (n.includes('vintage')) return 'linear-gradient(90deg, #241911 0%, #7d5939 45%, #c9a574 78%, #f3e4c8 100%)';
  if (n.includes('silver') || n.includes('b&w')) return 'linear-gradient(90deg, #09090b 0%, #4b4e54 45%, #a1a6af 78%, #f4f5f7 100%)';
  if (n.includes('bleach')) return 'linear-gradient(90deg, #0a0d11 0%, #303740 42%, #8e8a81 74%, #e9e6de 100%)';
  if (n.includes('tungsten') || n.includes('nocturne')) return 'linear-gradient(90deg, #0c1626 0%, #25406b 42%, #6d7ea0 74%, #d6dff0 100%)';
  if (n.includes('arctic')) return 'linear-gradient(90deg, #0a141c 0%, #2e4b5b 42%, #7ea0b0 75%, #dce9ee 100%)';
  if (n.includes('portrait')) return 'linear-gradient(90deg, #211512 0%, #8a5c48 45%, #d6a488 78%, #fae3d2 100%)';
  if (n.includes('landscape')) return 'linear-gradient(90deg, #0b1f18 0%, #226652 40%, #3b82b8 74%, #d6eeff 100%)';
  if (n.includes('pastel')) return 'linear-gradient(90deg, #2b2733 0%, #7b6f8a 45%, #c7b1c4 78%, #f3e8f0 100%)';
  if (n.includes('contrast')) return 'linear-gradient(90deg, #050506 0%, #3b3e47 45%, #b5bcc7 78%, #ffffff 100%)';
  return 'linear-gradient(90deg, #16181f 0%, #4a5568 45%, #94a3b8 78%, #e2e8f0 100%)';
}

const PRIMARY_TABS: { id: BrowserTab; label: string; testId: string }[] = [
  { id: 'media', label: 'Media', testId: 'left-tab-media' },
  { id: 'layers', label: 'Layers', testId: 'left-tab-layers' },
  { id: 'effects', label: 'Effects', testId: 'left-tab-effects' },
];

const EFFECTS_SUBCATEGORIES: { id: EffectsSubcategory; label: string; title: string; testId: string }[] = [
  { id: 'effects', label: 'FX', title: `${EFFECT_CATALOG.length} Built-In Video & Film Effects`, testId: 'fx-sub-effects' },
  { id: 'vfx', label: 'VFX', title: 'Executable Lighting, Particle, Cinematic & Custom VFX', testId: 'fx-sub-vfx' },
  { id: 'transitions', label: 'Trans', title: 'Video, Custom & Audio Transitions', testId: 'fx-sub-transitions' },
  { id: 'luts', label: 'LUTs', title: '16 Pre-Installed & Custom 3D LUTs', testId: 'fx-sub-luts' },
  { id: 'audio', label: 'Audio', title: 'Ready-Made & Custom Audio DSP Presets', testId: 'fx-sub-audio' },
  { id: 'titles', label: 'Titles', title: 'Titles / Text & 3D Typography Presets', testId: 'fx-sub-titles' },
];

export const LeftBrowser = memo(function LeftBrowser({
  activeTab,
  onChangeTab,
  effectsSubcategory: controlledSub,
  onChangeEffectsSubcategory,
  media,
  onImportFiles,
  onAddMediaToTimeline,
  onAppendMediaToTimeline,
  onOverwriteMediaToTimeline,
  onLoadInSource,
  onToggleProxy,
  onToggleMediaFavorite,
  onMoveMediaToBin,
  onRelinkMedia,
  onRenameMedia,
  onDeleteMediaReference,
  onCleanStaleMedia,
  onDuplicateMediaReference,
  onReplaceMedia,
  onRevealMediaFile,
  onApplyEffect,
  onApplyPluginEffect,
  onApplyEffectPreset,
  onDeleteEffectPreset,
  effectPresets = [],
  favoriteEffects: controlledFavorites,
  onToggleFavoriteEffect,
  recentEffects: controlledRecents,
  effectsFilterMode: controlledFxFilter,
  onChangeEffectsFilterMode,
  onApplyTransition,
  onApplyAudioFade,
  onAddTitleClip,
  onApplyLut,
  hasSelectedVideoClip,
  customLuts,
  onImportCustomLut,
  vfxNodeMode = false,
  onToggleVfxNodeMode,
  viewMode25D = false,
  onToggleViewMode25D,
  onApplyQuickMask,
  onApplyQuickKeyer,
  onSetClipBlendMode,
  onToggleObjectPlacement,
  clips = [],
  useProxies = false,
  onToggleGlobalProxies,
  onGenerateProxies,
  onGenerateSingleProxy,
  onCleanupProxies,
  proxyStatusText,
  onBatchRelinkFiles,
  onOpenMissingMediaReport,
  onBatchRenameMedia,
  onUpdateMediaMeta,
  defaultTransitionType = 'cross-dissolve',
  onSetDefaultTransition,
  transitionPresets = [],
  onApplyTransitionPreset,
  onDeleteTransitionPreset,
  onApplyCustomVfx,
  onEditCustomVfx,
  onOpenVfxStudio,
  onOpenColorLutStudio,
  onOpenTransitionEditor,
  onOpenAudioStudio,
  onDeleteCustomLut,
  onDuplicateCustomLut,
  onExportCustomLut,
  hasSelectedAudioClip = false,
  onApplyAudioPreset,
  project,
  selectedClipId = null,
  onSelectClip,
  onCommitProject,
  onFocusInspectorTab,
}: LeftBrowserProps) {
  const [localSub, setLocalSub] = useState<EffectsSubcategory>('effects');
  const activeSub = controlledSub ?? localSub;
  const setActiveSub = (next: EffectsSubcategory) => {
    setLocalSub(next);
    onChangeEffectsSubcategory?.(next);
  };

  // Independent search queries per section so switching tabs/subcategories stays clean
  const [mediaSearch, setMediaSearch] = useState('');
  const [subSearch, setSubSearch] = useState<Record<EffectsSubcategory, string>>({
    effects: '',
    vfx: '',
    transitions: '',
    titles: '',
    luts: '',
    audio: '',
  });
  const [vfxCategoryFilter, setVfxCategoryFilter] = useState<'All' | 'My VFX' | 'Light' | 'Particles' | 'Cinematic' | 'Energy & Sci-Fi'>('All');
  const [lutCategoryFilter, setLutCategoryFilter] = useState<string>('All');
  const [audioCategoryFilter, setAudioCategoryFilter] = useState<'All' | 'My Presets' | AudioPresetCategory>('All');
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [auditioningPresetId, setAuditioningPresetId] = useState<string | null>(null);
  const libraryImportRef = useRef<HTMLInputElement>(null);

  const currentSearch = activeTab === 'media' ? mediaSearch : subSearch[activeSub];
  const updateCurrentSearch = (val: string) => {
    if (activeTab === 'media') setMediaSearch(val);
    else setSubSearch((prev) => ({ ...prev, [activeSub]: val }));
  };

  const [selectedBin, setSelectedBin] = useState<string>('All');
  const [customBins, setCustomBins] = useState<string[]>([]);
  const [creatingBin, setCreatingBin] = useState(false);
  const [newBinName, setNewBinName] = useState('');

  const [mediaView, setMediaView] = useState<MediaViewMode>('list');
  const [mediaSort, setMediaSort] = useState<MediaSortBy>('name');
  const [mediaFilter, setMediaFilter] = useState<MediaFilterKind>('all');
  const [recentMediaIds, setRecentMediaIds] = useState<string[]>([]);
  const [mediaRenderLimit, setMediaRenderLimit] = useState(120);

  const [localFxFilter, setLocalFxFilter] = useState<'all' | 'favorites' | 'recent' | 'presets'>('all');
  const [localFavEffects, setLocalFavEffects] = useState<EffectType[]>(['gaussian-blur', 'halation', 'film-grain', 'vignette']);
  const [localRecentEffects, setLocalRecentEffects] = useState<EffectType[]>([]);
  const [sortEffectsAlpha, setSortEffectsAlpha] = useState(false);
  const [selectedEffectRowId, setSelectedEffectRowId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [fxContextMenu, setFxContextMenu] = useState<{ x: number; y: number; item: LibraryEffectItem } | null>(null);

  const fxFilter = controlledFxFilter ?? localFxFilter;
  const setFxFilter = (mode: 'all' | 'favorites' | 'recent' | 'presets') => {
    setLocalFxFilter(mode);
    onChangeEffectsFilterMode?.(mode);
  };
  const favEffects = controlledFavorites ?? localFavEffects;
  const recentEffects = controlledRecents ?? localRecentEffects;

  const [transitionEdge, setTransitionEdge] = useState<'in' | 'out'>('in');
  const [activeSmartBin, setActiveSmartBin] = useState<string | null>(null);
  const [showProxyControls, setShowProxyControls] = useState(false);
  const [proxyRes, setProxyRes] = useState<ProxyResolutionPreset>('half');
  const [proxyQual, setProxyQual] = useState<ProxyQualityPreset>('balanced');
  const [showBatchRename, setShowBatchRename] = useState(false);
  const [batchPrefix, setBatchPrefix] = useState('');
  const [batchSuffix, setBatchSuffix] = useState('');
  const [collapsedTransCats, setCollapsedTransCats] = useState<Record<string, boolean>>({});
  const [hoveredTransition, setHoveredTransition] = useState<TransitionType | null>(null);
  const [tagDraft, setTagDraft] = useState('');
  const [lutError, setLutError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: MediaItem } | null>(null);
  const [renamingMediaId, setRenamingMediaId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [pluginVersion, setPluginVersion] = useState(0);
  const [vfxVersion, setVfxVersion] = useState(0);

  const mediaInputRef = useRef<HTMLInputElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const batchRelinkInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [relinkTargetId, setRelinkTargetId] = useState<string | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const lutInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const u1 = pluginRegistry.subscribe(() => setPluginVersion((v) => v + 1));
    const u2 = customVfxRegistry.subscribe(() => setVfxVersion((v) => v + 1));
    const u3 = creativeLibrary.subscribe(() => setLibraryVersion((v) => v + 1));
    return () => {
      u1();
      u2();
      u3();
    };
  }, []);

  const deferredMediaSearch = useDeferredValue(mediaSearch);
  const deferredSubSearch = useDeferredValue(subSearch);

  const customVfxList = useMemo(() => {
    void vfxVersion;
    const q = deferredSubSearch.vfx.trim().toLowerCase();
    return customVfxRegistry.list().filter((e) => {
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q)
      );
    });
  }, [vfxVersion, deferredSubSearch.vfx]);

  const builtinVfxList = useMemo(() => {
    const q = deferredSubSearch.vfx.trim().toLowerCase();
    return BUILTIN_VFX_PRESETS.filter((e) => {
      if (vfxCategoryFilter !== 'All' && vfxCategoryFilter !== 'My VFX' && e.category !== vfxCategoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q)
      );
    });
  }, [deferredSubSearch.vfx, vfxCategoryFilter]);

  const audioPresetsList = useMemo(() => {
    void libraryVersion;
    const q = deferredSubSearch.audio.trim().toLowerCase();
    const userPresets = creativeLibrary.listAudioPresets();
    const pool: AudioPresetItem[] =
      audioCategoryFilter === 'My Presets'
        ? userPresets
        : [...userPresets, ...BUILTIN_AUDIO_PRESETS].filter(
            (p) => audioCategoryFilter === 'All' || p.category === audioCategoryFilter
          );
    return pool.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.description ?? '').toLowerCase().includes(q)
    );
  }, [libraryVersion, deferredSubSearch.audio, audioCategoryFilter]);

  useEffect(() => {
    if (!contextMenu && !fxContextMenu) return;
    const close = () => {
      setContextMenu(null);
      setFxContextMenu(null);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [contextMenu !== null, fxContextMenu !== null]);

  const bins = useMemo(() => {
    const set = new Set<string>(['All', ...customBins]);
    media.forEach((m) => set.add(m.bin));
    return Array.from(set);
  }, [media, customBins]);

  const duplicateGroups = useMemo(() => detectDuplicateMedia(media), [media]);
  const missingCount = useMemo(() => media.filter((m) => m.missing).length, [media]);

  const filteredMedia = useMemo(() => {
    const q = deferredMediaSearch.trim().toLowerCase();
    const smartRule = activeSmartBin ? DEFAULT_SMART_BINS.find((sb) => sb.id === activeSmartBin) : null;
    const basePool = smartRule ? evaluateSmartBin(media, clips, smartRule) : media;
    const list = basePool.filter((m) => {
      if (!smartRule && selectedBin !== 'All' && m.bin !== selectedBin && !m.bin.startsWith(`${selectedBin}/`)) return false;
      if (mediaFilter === 'video' && m.kind !== 'video' && m.kind !== 'image-sequence') return false;
      if (mediaFilter === 'image' && m.kind !== 'image') return false;
      if (mediaFilter === 'audio' && m.kind !== 'audio') return false;
      if (mediaFilter === 'favorites' && !m.favorite) return false;
      if (mediaFilter === 'recent' && !recentMediaIds.includes(m.id)) return false;
      if (q) {
        const hay = `${m.name} ${m.codec} ${m.bin} ${m.width}x${m.height} ${(m.tags ?? []).join(' ')} ${(m.collections ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      if (mediaSort === 'duration') return b.durationFrames - a.durationFrames;
      if (mediaSort === 'resolution') return b.width * b.height - a.width * a.height;
      if (mediaSort === 'fps') return b.fps - a.fps;
      return a.name.localeCompare(b.name);
    });
  }, [media, clips, activeSmartBin, selectedBin, mediaFilter, mediaSort, deferredMediaSearch, recentMediaIds]);

  useEffect(() => {
    setMediaRenderLimit(120);
  }, [selectedBin, activeSmartBin, mediaFilter, mediaSort, deferredMediaSearch, mediaView]);

  const visibleMedia = useMemo(
    () => (filteredMedia.length > mediaRenderLimit ? filteredMedia.slice(0, mediaRenderLimit) : filteredMedia),
    [filteredMedia, mediaRenderLimit]
  );

  const filteredEffectGroups = useMemo(() => {
    void pluginVersion;
    const q = deferredSubSearch.effects.trim().toLowerCase();
    const pluginEffects = pluginRegistry.listRegisteredEffects();
    const groups: LibraryEffectGroup[] = [...EFFECTS_LIBRARY_GROUPS];
    if (pluginEffects.length > 0) {
      groups.push({
        id: 'installed-plugins',
        label: 'Installed Plugins',
        items: pluginEffects.map((pe) => ({
          id: `plugin-${pe.pluginId}-${pe.effectType}`,
          name: pe.name,
          kind: 'plugin-effect' as const,
          effectType: pe.effectType,
          pluginId: pe.pluginId,
          defaultParams: Object.fromEntries(pe.params.map((p) => [p.key, p.defaultValue])),
        })),
      });
    }
    return groups
      .map((group) => {
        let items = group.items.filter((item) => {
          if (fxFilter === 'favorites') {
            if (item.kind !== 'effect' || !favEffects.includes(item.effectType)) return false;
          } else if (fxFilter === 'recent') {
            if (item.kind !== 'effect' || !recentEffects.includes(item.effectType)) return false;
          }
          if (q && !item.name.toLowerCase().includes(q) && !group.label.toLowerCase().includes(q)) {
            return false;
          }
          return true;
        });
        if (sortEffectsAlpha) {
          items = [...items].sort((a, b) => a.name.localeCompare(b.name));
        }
        return { ...group, items };
      })
      .filter((g) => g.items.length > 0);
  }, [fxFilter, favEffects, recentEffects, deferredSubSearch.effects, sortEffectsAlpha, pluginVersion]);

  const filteredTransitions = useMemo(() => {
    const q = deferredSubSearch.transitions.trim().toLowerCase();
    return {
      video: TRANSITION_CATALOG.filter(
        (t) =>
          !q ||
          t.label.toLowerCase().includes(q) ||
          t.desc.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q)
      ),
      audio: AUDIO_TRANSITIONS.filter(
        (t) => !q || t.label.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q)
      ),
    };
  }, [deferredSubSearch.transitions]);

  const filteredTitles = useMemo(() => {
    const q = deferredSubSearch.titles.trim().toLowerCase();
    return TITLE_PRESETS.filter(
      (t) => !q || t.name.toLowerCase().includes(q) || t.subtitle.toLowerCase().includes(q) || t.category.toLowerCase().includes(q)
    );
  }, [deferredSubSearch.titles]);

  const groupedLuts = useMemo(() => {
    void libraryVersion;
    const q = deferredSubSearch.luts.trim().toLowerCase();
    const libLuts = creativeLibrary.listCustomLuts();
    const mergedCustomMap = new Map<string, LUTLayer>();
    for (const l of [...libLuts, ...customLuts]) {
      mergedCustomMap.set(l.id, l);
    }
    const mergedCustom = Array.from(mergedCustomMap.values());
    const customIds = new Set(mergedCustom.map((l) => l.id));
    const all = [...mergedCustom, ...BUILTIN_LUTS].filter((lut) => {
      const cat = classifyLutCategory(lut, customIds.has(lut.id));
      if (lutCategoryFilter !== 'All' && cat !== lutCategoryFilter) return false;
      return !q || lut.name.toLowerCase().includes(q) || cat.toLowerCase().includes(q) || (lut.description ?? '').toLowerCase().includes(q);
    });
    const map = new Map<string, LUTLayer[]>();
    all.forEach((lut) => {
      const cat = classifyLutCategory(lut, customIds.has(lut.id));
      const arr = map.get(cat) ?? [];
      arr.push(lut);
      map.set(cat, arr);
    });
    return Array.from(map.entries());
  }, [customLuts, deferredSubSearch.luts, lutCategoryFilter, libraryVersion]);

  const markRecentMedia = (id: string) => {
    setRecentMediaIds((prev) => [id, ...prev.filter((x) => x !== id)].slice(0, 12));
  };

  const triggerInsertMedia = (item: MediaItem) => {
    markRecentMedia(item.id);
    onAddMediaToTimeline(item);
  };

  const triggerLoadSource = (item: MediaItem) => {
    markRecentMedia(item.id);
    onLoadInSource?.(item);
  };

  const triggerApplyEffect = (type: EffectType) => {
    setLocalRecentEffects((prev) => [type, ...prev.filter((x) => x !== type)].slice(0, 12));
    onApplyEffect(type);
  };

  const toggleFavEffect = (type: EffectType) => {
    if (onToggleFavoriteEffect) onToggleFavoriteEffect(type);
    else setLocalFavEffects((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [type, ...prev]));
  };

  const applyLibraryEffectItem = (item: LibraryEffectItem) => {
    if (item.kind === 'effect') triggerApplyEffect(item.effectType);
    else if (item.kind === 'plugin-effect') {
      onApplyPluginEffect?.(item.effectType, item.name, item.pluginId, item.defaultParams);
    } else if (item.kind === 'keyer') onApplyQuickKeyer?.(item.mode);
    else if (item.kind === 'blend') onSetClipBlendMode?.(item.blendMode);
  };

  const handleCubeUpload = async (file: File) => {
    setLutError(null);
    try {
      const text = await file.text();
      const parsed = parseCubeLUT(text, file.name.replace(/\.cube$/i, ''));
      onImportCustomLut(parsed);
    } catch (err) {
      setLutError(err instanceof Error ? err.message : 'Failed to parse .cube LUT');
    }
  };

  const searchPlaceholder =
    activeTab === 'media'
      ? 'Search clips, format, bin...'
      : activeSub === 'effects'
        ? `Search ${EFFECT_CATALOG.length} effects...`
        : activeSub === 'vfx'
          ? 'Search 36 VFX presets & custom graphs...'
          : activeSub === 'transitions'
            ? 'Search video, custom & audio transitions...'
            : activeSub === 'audio'
              ? 'Search audio DSP presets...'
              : activeSub === 'titles'
                ? 'Search title & text presets...'
                : 'Search 16+ 3D LUTs & My LUTs...';

  const vfxQuery = deferredSubSearch.vfx.trim().toLowerCase();
  const matchVfx = (text: string) => !vfxQuery || text.toLowerCase().includes(vfxQuery);

  return (
    <aside
      aria-label="Media and Effects Browser"
      className="panel-subtle-glass flex flex-col h-full min-h-0 overflow-hidden relative"
    >
      {/* Top Bar: MEDIA & EFFECTS Floating Curved Navigation (zero bottom separator line) */}
      <div className="p-2.5 pb-2 bg-[#191C20] shrink-0 space-y-2">
        <LiquidGlassSegmentedControl
          options={PRIMARY_TABS}
          value={activeTab}
          onChange={onChangeTab}
          ariaLabel="Left panel sections"
          size="sm"
          variant="unified"
          fullWidth={true}
        />

        {/* Organized Category Grid (replaces cramped single horizontal row) */}
        {activeTab === 'effects' && (
          <div className="space-y-1.5">
            <div
              role="tablist"
              aria-label="Effects library subcategories"
              className="grid grid-cols-3 gap-1"
            >
              {EFFECTS_SUBCATEGORIES.map((sub) => {
                const isActive = activeSub === sub.id;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={sub.testId}
                    title={sub.title}
                    onClick={() => setActiveSub(sub.id)}
                    className={`h-6 rounded-[6px] text-[10.5px] font-medium border cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[#2C3440] border-[#8298B0]/65 text-[#FFFFFF]'
                        : 'bg-[#121519] border-[#262B33] text-[#9BA3AE] hover:text-[#F0F2F5] hover:bg-[#1D2229]'
                    }`}
                  >
                    {sub.label}
                  </button>
                );
              })}
            </div>
            {(onApplyQuickMask || onApplyQuickKeyer) && (
              <div className="grid grid-cols-3 gap-1 pt-0.5">
                <button
                  type="button"
                  disabled={!hasSelectedVideoClip}
                  onClick={() => onApplyQuickMask?.('ellipse')}
                  title="Add Ellipse Mask to Selected Clip"
                  className="h-5 rounded-[5px] bg-[#14171B] border border-[#232830] hover:border-[#8298B0] disabled:opacity-35 text-[9.5px] text-[#9BA3AE] hover:text-[#F0F2F5] cursor-pointer"
                >
                  + Mask
                </button>
                <button
                  type="button"
                  disabled={!hasSelectedVideoClip}
                  onClick={() => onApplyQuickKeyer?.('chroma')}
                  title="Apply Chroma Key / Roto Prep to Selected Clip"
                  className="h-5 rounded-[5px] bg-[#14171B] border border-[#232830] hover:border-[#8298B0] disabled:opacity-35 text-[9.5px] text-[#9BA3AE] hover:text-[#F0F2F5] cursor-pointer"
                >
                  + Roto/Key
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSub('titles')}
                  title="Titles & Text Generators"
                  className="h-5 rounded-[5px] bg-[#14171B] border border-[#232830] hover:border-[#8298B0] text-[9.5px] text-[#9BA3AE] hover:text-[#F0F2F5] cursor-pointer"
                >
                  + Gen/Text
                </button>
              </div>
            )}
          </div>
        )}

        {/* Contextual Search + Quick Actions (hidden on Layers tab which has its own toolbar) */}
        {activeTab !== 'layers' && (
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#A8AFB8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={currentSearch}
              onChange={(e) => updateCurrentSearch(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="w-full h-8 pl-8 pr-2.5 rounded-[9px] bg-[#111316] border border-[#262A31] text-[12px] text-[#F1F2F4] placeholder:text-[#707782] focus:outline-none focus:border-[#8298B0]"
            />
          </div>

          {activeTab === 'media' && (
            <>
              <button
                type="button"
                onClick={() => setCreatingBin((v) => !v)}
                title="New Media Bin Folder"
                aria-label="Create new bin"
                className="graphite-btn h-8 w-8 rounded-[7px] text-[#A8AFB8] hover:text-[#FFFFFF] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <FolderPlus className="w-4 h-4" />
              </button>
              <LiquidGlassActionButton
                size="sm"
                onClick={() => mediaInputRef.current?.click()}
                title="Import Video, Audio, Images, or Sequences"
                aria-label="Import media files"
                data-testid="browser-import-btn"
                className="shrink-0 px-2.5"
              >
                <Upload className="w-4 h-4 text-[#A8AFB8]" />
                <span>Import</span>
              </LiquidGlassActionButton>
            </>
          )}
        </div>
        )}

        {/* Media View Switcher, Filter & Sort Controls */}
        {activeTab === 'media' && (
          <div className="flex items-center justify-between gap-1.5 text-[11px]">
            <div className="curved-nav-glass rounded-[12px] flex items-center gap-0.5 p-0.5">
              {(
                [
                  ['list', List, 'Compact List View'],
                  ['grid', Grid2X2, 'Thumbnail Grid View'],
                  ['filmstrip', StretchHorizontal, 'Filmstrip View'],
                ] as const
              ).map(([mode, Icon, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setMediaView(mode)}
                  title={label}
                  aria-label={label}
                  className={`unified-tool-item w-6 h-6 flex items-center justify-center cursor-pointer ${
                    mediaView === mode
                      ? 'unified-tool-item-active text-[#FFFFFF]'
                      : 'text-[#A8AFB8] hover:text-[#FFFFFF]'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${mediaView === mode ? 'unified-icon-active' : ''}`} />
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 min-w-0">
              <select
                aria-label="Filter media"
                value={mediaFilter}
                onChange={(e) => setMediaFilter(e.target.value as MediaFilterKind)}
                className="h-7 px-2 rounded-[7px] bg-[#111316] border border-[#262A31] text-[11px] text-[#F1F2F4] focus:outline-none focus:border-[#8298B0] cursor-pointer"
              >
                <option value="all" className="bg-[#191C20]">All Assets</option>
                <option value="video" className="bg-[#191C20]">Videos</option>
                <option value="image" className="bg-[#191C20]">Images</option>
                <option value="audio" className="bg-[#191C20]">Audio</option>
                <option value="favorites" className="bg-[#191C20]">Favourites</option>
                <option value="recent" className="bg-[#191C20]">Recent</option>
              </select>

              <label className="flex items-center gap-1 bg-[#111316] border border-[#262A31] rounded-[7px] px-1.5 h-7">
                <ArrowUpDown className="w-3.5 h-3.5 text-[#A8AFB8]" />
                <select
                  aria-label="Sort media"
                  value={mediaSort}
                  onChange={(e) => setMediaSort(e.target.value as MediaSortBy)}
                  className="bg-transparent text-[11px] text-[#F1F2F4] focus:outline-none cursor-pointer"
                >
                  <option value="name" className="bg-[#191C20]">Name</option>
                  <option value="duration" className="bg-[#191C20]">Dur</option>
                  <option value="resolution" className="bg-[#191C20]">Res</option>
                  <option value="fps" className="bg-[#191C20]">FPS</option>
                </select>
              </label>
            </div>
          </div>
        )}

        {activeTab === 'media' && creatingBin && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name = newBinName.trim();
              if (name && !bins.includes(name)) {
                setCustomBins((prev) => [...prev, name]);
                setSelectedBin(name);
              }
              setNewBinName('');
              setCreatingBin(false);
            }}
            className="flex items-center gap-1.5 pt-0.5"
          >
            <input
              type="text"
              value={newBinName}
              onChange={(e) => setNewBinName(e.target.value)}
              placeholder="New bin folder name..."
              autoFocus
              className="flex-1 h-7 px-2.5 rounded-[8px] bg-[#15181D] border border-[#303740] focus:border-[#8298B0] text-[11.5px] text-[#F0F2F5] focus:outline-none"
            />
            <button
              type="submit"
              className="h-7 px-3 rounded-[6px] graphite-btn-primary text-[11px] font-semibold cursor-pointer"
            >
              Add
            </button>
          </form>
        )}
      </div>

      {/* Hidden File Inputs */}
      <input
        ref={mediaInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*,.svg,.webp,.srt,.vtt,.cube"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) onImportFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={relinkInputRef}
        type="file"
        accept="video/*,audio/*,image/*,.svg,.webp,.srt,.vtt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && relinkTargetId) onRelinkMedia(relinkTargetId, f);
          setRelinkTargetId(null);
          e.target.value = '';
        }}
      />
      <input
        ref={batchRelinkInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*,.svg,.webp,.srt,.vtt"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) onBatchRelinkFiles?.(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept="video/*,audio/*,image/*,.svg,.webp,.srt,.vtt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && replaceTargetId) onReplaceMedia?.(replaceTargetId, f);
          setReplaceTargetId(null);
          e.target.value = '';
        }}
      />
      <input
        ref={lutInputRef}
        type="file"
        accept=".cube"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleCubeUpload(f);
          e.target.value = '';
        }}
      />
      <input
        ref={libraryImportRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            try {
              const txt = await f.text();
              creativeLibrary.importBundle(txt);
            } catch {
              // ignore invalid bundle
            }
          }
          e.target.value = '';
        }}
      />

      {/* Scrollable Browser Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2">
        {/* ================= PRIMARY TAB 1: MEDIA ================= */}
        {activeTab === 'media' && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer.files?.length) onImportFiles(e.dataTransfer.files);
            }}
            className="space-y-2"
          >
            {/* Folder / Bin & Smart Bin Navigation */}
            <div className="space-y-1.5 pb-2 border-b border-[#272D34]">
              <div className="flex flex-wrap items-center gap-1">
                {bins.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => {
                      setSelectedBin(b);
                      setActiveSmartBin(null);
                    }}
                    className={`h-7 px-2.5 rounded-[6px] text-[11px] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border ${
                      !activeSmartBin && selectedBin === b
                        ? 'liquid-glass-row-selected text-[#FFFFFF] font-medium'
                        : 'text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] border-transparent'
                    }`}
                  >
                    {b !== 'All' && <Folder className="w-3.5 h-3.5 text-[#CBD2DC]" />}
                    <span>{b}</span>
                  </button>
                ))}
              </div>

              {/* Smart Bins Strip */}
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                {DEFAULT_SMART_BINS.map((sb) => (
                  <button
                    key={sb.id}
                    type="button"
                    onClick={() => setActiveSmartBin((cur) => (cur === sb.id ? null : sb.id))}
                    className={`h-6 px-2 rounded-[6px] text-[10.5px] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      activeSmartBin === sb.id
                        ? 'liquid-glass-pill-active text-white font-semibold'
                        : 'bg-[#15181D] text-[#AAB1BA] border border-[#272D34] hover:text-[#F0F2F5] hover:bg-[#272D34]'
                    }`}
                  >
                    {sb.name}
                  </button>
                ))}
              </div>

              {/* Compact Media Utility Strip: Proxies, Batch Rename, Duplicates, Relink */}
              <div className="flex flex-wrap items-center gap-1 text-[9.5px]">
                {onToggleGlobalProxies && (
                  <button
                    type="button"
                    onClick={onToggleGlobalProxies}
                    title="Toggle between Proxy media and Original full-resolution media for preview"
                    className={`h-5 px-1.5 rounded border cursor-pointer ${
                      useProxies
                        ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200 font-semibold'
                        : 'bg-[#15181D] border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5]'
                    }`}
                  >
                    {useProxies ? 'Proxy ON' : 'Original'}
                  </button>
                )}
                {onGenerateProxies && (
                  <button
                    type="button"
                    onClick={() => setShowProxyControls((v) => !v)}
                    className="h-5 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                  >
                    Proxies
                  </button>
                )}
                {onBatchRenameMedia && (
                  <button
                    type="button"
                    onClick={() => setShowBatchRename((v) => !v)}
                    className="h-5 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                  >
                    Batch Rename
                  </button>
                )}
                {onBatchRelinkFiles && (
                  <button
                    type="button"
                    onClick={() => (missingCount > 0 && onOpenMissingMediaReport ? onOpenMissingMediaReport() : batchRelinkInputRef.current?.click())}
                    className={`h-5 px-1.5 rounded border cursor-pointer ${
                      missingCount > 0
                        ? 'bg-red-500/20 border-red-400/40 text-red-200 font-semibold'
                        : 'bg-[#15181D] border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5]'
                    }`}
                  >
                    {missingCount > 0 ? `Missing (${missingCount})` : 'Batch Relink'}
                  </button>
                )}
                {duplicateGroups.length > 0 && (
                  <span
                    title={`Detected ${duplicateGroups.length} duplicate asset group(s): ${duplicateGroups.map((g) => g.key).join(', ')}`}
                    className="h-5 px-1.5 rounded bg-amber-500/15 border border-amber-400/30 text-amber-200 flex items-center"
                  >
                    {duplicateGroups.length} Dup
                  </span>
                )}
              </div>

              {showProxyControls && onGenerateProxies && (
                <div className="p-2 rounded-lg bg-[#15181D] border border-[#303740] space-y-1.5 text-[10px]">
                  <div className="grid grid-cols-2 gap-1">
                    <select
                      aria-label="Proxy resolution preset"
                      value={proxyRes}
                      onChange={(e) => setProxyRes(e.target.value as ProxyResolutionPreset)}
                      className="h-6 px-1.5 rounded bg-[#101216] border border-[#303740] text-[#F0F2F5]"
                    >
                      <option value="quarter" className="bg-[#1B1F25]">Quarter (25%)</option>
                      <option value="half" className="bg-[#1B1F25]">Half (50%)</option>
                      <option value="540p" className="bg-[#1B1F25]">540p Edit Proxy</option>
                      <option value="720p" className="bg-[#1B1F25]">720p HD Proxy</option>
                    </select>
                    <select
                      aria-label="Proxy quality preset"
                      value={proxyQual}
                      onChange={(e) => setProxyQual(e.target.value as ProxyQualityPreset)}
                      className="h-6 px-1.5 rounded bg-[#101216] border border-[#303740] text-[#F0F2F5]"
                    >
                      <option value="draft" className="bg-[#1B1F25]">Draft</option>
                      <option value="balanced" className="bg-[#1B1F25]">Balanced</option>
                      <option value="high" className="bg-[#1B1F25]">High</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onGenerateProxies(proxyRes, proxyQual)}
                      className="flex-1 h-7 rounded-[6px] graphite-btn-primary text-[11px] font-semibold cursor-pointer"
                    >
                      Generate All Proxies
                    </button>
                    {onCleanupProxies && (
                      <button
                        type="button"
                        onClick={onCleanupProxies}
                        className="h-6 px-2 rounded bg-[#20252B] border border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                      >
                        Cleanup
                      </button>
                    )}
                  </div>
                  {proxyStatusText && <p className="text-[9.5px] text-emerald-300 font-mono">{proxyStatusText}</p>}
                </div>
              )}

              {showBatchRename && onBatchRenameMedia && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!batchPrefix.trim() && !batchSuffix.trim()) return;
                    onBatchRenameMedia(filteredMedia.map((m) => m.id), batchPrefix, batchSuffix);
                    setBatchPrefix('');
                    setBatchSuffix('');
                    setShowBatchRename(false);
                  }}
                  className="p-2 rounded-lg bg-[#15181D] border border-[#303740] space-y-1.5 text-[10px]"
                >
                  <div className="grid grid-cols-2 gap-1">
                    <input
                      type="text"
                      value={batchPrefix}
                      onChange={(e) => setBatchPrefix(e.target.value)}
                      placeholder="Prefix (e.g. SC01_)"
                      className="h-6 px-1.5 rounded bg-[#101216] border border-[#303740] text-[#F0F2F5]"
                    />
                    <input
                      type="text"
                      value={batchSuffix}
                      onChange={(e) => setBatchSuffix(e.target.value)}
                      placeholder="Suffix (e.g. _A)"
                      className="h-6 px-1.5 rounded bg-[#101216] border border-[#303740] text-[#F0F2F5]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full h-6 rounded-[6px] graphite-btn-active text-[10.5px] font-semibold cursor-pointer"
                  >
                    Rename {filteredMedia.length} Visible Assets
                  </button>
                </form>
              )}
            </div>

            {dragOver && (
              <div className="p-3 rounded-xl border border-dashed border-white/40 bg-[#20252B] text-center text-[11px] text-[#F0F2F5]">
                Drop video, audio, or image files to import
              </div>
            )}

            {/* COMPACT LIST VIEW */}
            {mediaView === 'list' && (
              <div className="divide-y divide-[#303740] border border-[#303740] rounded-xl bg-[#15181D] overflow-hidden">
                {visibleMedia.map((item) => (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-lookout-media', item.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onDoubleClick={() => triggerLoadSource(item)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setContextMenu({ x: e.clientX, y: e.clientY, item });
                    }}
                    className="virtual-list-row group px-2 py-1.5 hover:bg-[#272D34] flex items-center gap-2 transition-colors cursor-grab active:cursor-grabbing"
                  >
                    <div className="w-11 h-7 rounded-md bg-[#15181D] border border-[#303740] overflow-hidden shrink-0 flex items-center justify-center relative">
                      {item.kind === 'audio' ? (
                        <div className="flex items-end gap-[1.5px] h-4 px-1">
                          {(item.waveformPeaks ?? [0.4, 0.8, 0.5, 0.9, 0.3, 0.7]).slice(0, 8).map((pk, idx) => (
                            <span
                              key={idx}
                              className="w-[2px] bg-[#989EA9]"
                              style={{ height: `${Math.max(22, pk * 100)}%` }}
                            />
                          ))}
                        </div>
                      ) : item.thumbnailUrl ? (
                        <img
                          src={item.thumbnailUrl}
                          alt={item.name}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Film className="w-3.5 h-3.5 text-[#737D88]" />
                      )}
                      {item.missing && (
                        <div className="absolute inset-0 bg-black/80 flex items-center justify-center">
                          <AlertTriangle className="w-3 h-3 text-red-400" />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        {renamingMediaId === item.id ? (
                          <input
                            type="text"
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={() => {
                              const next = renameDraft.trim();
                              if (next && next !== item.name) onRenameMedia?.(item.id, next);
                              setRenamingMediaId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                const next = renameDraft.trim();
                                if (next && next !== item.name) onRenameMedia?.(item.id, next);
                                setRenamingMediaId(null);
                              } else if (e.key === 'Escape') {
                                setRenamingMediaId(null);
                              }
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="flex-1 h-5 px-1.5 rounded bg-[#15181D] border border-white/30 text-[11px] text-[#F0F2F5] focus:outline-none"
                          />
                        ) : (
                          <div className="flex items-center gap-1 min-w-0">
                            {item.colorLabel && (
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: item.colorLabel }}
                              />
                            )}
                            <p
                              className="text-[11px] font-medium text-[#F0F2F5] truncate"
                              title={`${item.name}${item.tags?.length ? `\nTags: ${item.tags.join(', ')}` : ''}${item.originalPath ? `\nPath: ${item.originalPath}` : ''}`}
                            >
                              {item.name}
                            </p>
                            {item.proxyEnabled && (
                              <span className="text-[8px] font-mono px-1 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
                                PXY
                              </span>
                            )}
                          </div>
                        )}
                        <span className="text-[10px] font-mono tabular-nums text-[#AAB1BA] shrink-0">
                          {framesToTimecode(item.durationFrames, item.fps)}
                        </span>
                      </div>
                      <div
                        className="flex items-center gap-1 text-[10px] text-[#737D88] font-mono tabular-nums mt-0.5 overflow-hidden"
                        title={`${item.codec} · ${
                          item.kind === 'audio'
                            ? `${(item.sampleRate ?? 48000) / 1000}kHz ${item.channels ?? 2}ch`
                            : `${item.width}×${item.height}`
                        } · ${item.fps} fps${item.fileSizeBytes ? ` · ${formatBytes(item.fileSizeBytes)}` : ''}${
                          item.colorSpace ? ` · ${item.colorSpace}` : ''
                        }`}
                      >
                        <span className="shrink-0">
                          {item.kind === 'audio'
                            ? `${(item.sampleRate ?? 48000) / 1000}kHz`
                            : item.kind === 'subtitle'
                              ? `${item.subtitles?.length ?? 0} cues`
                              : `${item.width}×${item.height}`}
                        </span>
                        <span aria-hidden="true" className="shrink-0">·</span>
                        <span className="shrink-0">{item.fps}p</span>
                        <span aria-hidden="true" className="shrink-0">·</span>
                        <span className="truncate text-[#AAB1BA]">{item.codec}</span>
                        {item.fileSizeBytes ? (
                          <>
                            <span aria-hidden="true" className="shrink-0">·</span>
                            <span className="shrink-0">{formatBytes(item.fileSizeBytes)}</span>
                          </>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleMediaFavorite?.(item.id)}
                        aria-label={`Favourite ${item.name}`}
                        title="Toggle Favourite"
                        className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                          item.favorite ? 'text-[#F0F2F5]' : 'text-[#737D88] opacity-50 group-hover:opacity-100 hover:text-[#F0F2F5]'
                        }`}
                      >
                        <Star className={`w-3 h-3 ${item.favorite ? 'fill-current' : ''}`} />
                      </button>
                      {onAppendMediaToTimeline && (
                        <button
                          type="button"
                          onClick={() => onAppendMediaToTimeline(item)}
                          aria-label={`Append ${item.name}`}
                          title="Append full clip to end of targeted track"
                          className="h-5 px-1.5 rounded-[5px] bg-[#181C21] hover:bg-[#272D34] border border-[#2C333C] hover:border-[#8298B0] text-[#8E97A3] hover:text-white text-[9px] font-mono transition-colors cursor-pointer"
                        >
                          App
                        </button>
                      )}
                      {onOverwriteMediaToTimeline && (
                        <button
                          type="button"
                          onClick={() => onOverwriteMediaToTimeline(item)}
                          aria-label={`Overwrite ${item.name}`}
                          title="Overwrite full clip at playhead"
                          className="h-5 px-1.5 rounded-[5px] bg-[#181C21] hover:bg-[#272D34] border border-[#2C333C] hover:border-[#8298B0] text-[#8E97A3] hover:text-white text-[9px] font-mono transition-colors cursor-pointer"
                        >
                          Ovr
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => triggerInsertMedia(item)}
                        aria-label={`Insert ${item.name}`}
                        title="Insert full clip onto targeted timeline track (uses active Insert mode)"
                        className="h-5 px-2 rounded-[5px] bg-[#20252B] group-hover:bg-[#272D34] border border-[#303740] group-hover:border-[#8298B0] text-[#AAB1BA] group-hover:text-white text-[10px] font-medium flex items-center gap-0.5 transition-colors cursor-pointer"
                      >
                        <Plus className="w-2.5 h-2.5" />
                        <span>Insert</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* THUMBNAIL GRID VIEW */}
            {mediaView === 'grid' && (
              <div className="grid grid-cols-2 gap-1.5">
                {visibleMedia.map((item) => (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-lookout-media', item.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onDoubleClick={() => triggerLoadSource(item)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setContextMenu({ x: e.clientX, y: e.clientY, item });
                    }}
                    className="group rounded-xl bg-[#0D0F13] hover:bg-[#272D34] border border-[#303740] hover:border-white/[0.2] overflow-hidden transition-all cursor-grab"
                  >
                    <div className="aspect-video bg-[#15181D] relative flex items-center justify-center overflow-hidden">
                      {item.kind === 'audio' ? (
                        <div className="flex items-end gap-[2px] h-7 px-2 w-full justify-center">
                          {(item.waveformPeaks ?? [0.4, 0.7, 0.5, 0.9, 0.4, 0.8]).slice(0, 14).map((pk, idx) => (
                            <span key={idx} className="w-[2px] bg-[#989EA9]" style={{ height: `${Math.max(18, pk * 100)}%` }} />
                          ))}
                        </div>
                      ) : item.thumbnailUrl ? (
                        <img src={item.thumbnailUrl} alt={item.name} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                      ) : (
                        <Film className="w-4 h-4 text-[#737D88]" />
                      )}
                      <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-[#15181D]/85 text-[9px] font-mono tabular-nums text-[#F0F2F5]">
                        {(item.durationFrames / item.fps).toFixed(1)}s
                      </span>
                      <button
                        type="button"
                        onClick={() => triggerInsertMedia(item)}
                        aria-label={`Insert ${item.name}`}
                        className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 h-5 px-2 rounded-[5px] graphite-btn-active text-[9px] font-semibold cursor-pointer transition-opacity"
                      >
                        + Add
                      </button>
                    </div>
                    <div className="px-2 py-1.5">
                      <p className="text-[10px] font-medium text-[#F0F2F5] truncate" title={item.name}>
                        {item.name}
                      </p>
                      <p className="text-[9px] font-mono text-[#737D88] truncate">
                        {item.kind === 'audio' ? item.codec : `${item.width}×${item.height} · ${item.fps}p · ${item.codec}`}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* FILMSTRIP VIEW */}
            {mediaView === 'filmstrip' && (
              <div className="space-y-1.5">
                {visibleMedia.map((item) => (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-lookout-media', item.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onDoubleClick={() => triggerLoadSource(item)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setContextMenu({ x: e.clientX, y: e.clientY, item });
                    }}
                    className="rounded-xl bg-[#0D0F13] border border-[#303740] hover:border-white/[0.2] p-1.5 space-y-1 cursor-grab"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="font-medium text-[#F0F2F5] truncate">{item.name}</span>
                      <span className="font-mono tabular-nums text-[#AAB1BA] shrink-0">
                        {framesToTimecode(item.durationFrames, item.fps)}
                      </span>
                    </div>
                    <div className="h-9 rounded-lg bg-[#15181D] overflow-hidden border border-[#303740] grid grid-cols-4 gap-px">
                      {item.kind === 'audio' ? (
                        <div className="col-span-4 flex items-center gap-[2px] px-2">
                          {(item.waveformPeaks ?? [0.4, 0.7, 0.6, 0.9, 0.4, 0.8]).slice(0, 36).map((pk, idx) => (
                            <span key={idx} className="flex-1 bg-[#989EA9]" style={{ height: `${Math.max(15, pk * 85)}%` }} />
                          ))}
                        </div>
                      ) : (
                        [0, 1, 2, 3].map((f) => (
                          <div key={f} className="bg-[#15181D] overflow-hidden relative">
                            {item.thumbnailUrl ? (
                              <img
                                src={item.thumbnailUrl}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                                style={{ transform: `scale(${1 + f * 0.04}) translateX(${(f - 1.5) * -4}%)` }}
                              />
                            ) : null}
                          </div>
                        ))
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[9px] text-[#737D88] font-mono">
                      <span>{item.codec} · {item.fps} fps</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => triggerLoadSource(item)}
                          className="text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                        >
                          Source
                        </button>
                        {onAppendMediaToTimeline && (
                          <button
                            type="button"
                            onClick={() => onAppendMediaToTimeline(item)}
                            className="text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                          >
                            Append
                          </button>
                        )}
                        {onOverwriteMediaToTimeline && (
                          <button
                            type="button"
                            onClick={() => onOverwriteMediaToTimeline(item)}
                            className="text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                          >
                            Ovr
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => triggerInsertMedia(item)}
                          className="text-[#F0F2F5] hover:underline cursor-pointer"
                        >
                          + Insert
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {filteredMedia.length > visibleMedia.length && (
              <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-[7px] bg-[#14171B] border border-[#262A31] text-[10px]">
                <span className="text-[#8B939E] tabular-nums">
                  Showing {visibleMedia.length} of {filteredMedia.length}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setMediaRenderLimit((cur) => cur + 120)}
                    className="h-5 px-2 rounded-[5px] graphite-btn text-[10px] cursor-pointer"
                  >
                    Show +120
                  </button>
                  <button
                    type="button"
                    onClick={() => setMediaRenderLimit(filteredMedia.length)}
                    className="h-5 px-2 rounded-[5px] graphite-btn-active text-[10px] cursor-pointer"
                  >
                    Show all
                  </button>
                </div>
              </div>
            )}

            {filteredMedia.length === 0 && (
              <div
                data-testid="empty-media-bin"
                className="py-8 px-3 text-center space-y-2.5 rounded-xl border border-dashed border-[#303740] bg-white/[0.015]"
              >
                <p className="text-[11px] font-medium text-[#F0F2F5]">
                  {media.length === 0 ? 'Media Bin is Empty' : 'No media matches the current bin or filter.'}
                </p>
                <p className="text-[10px] text-[#AAB1BA] leading-relaxed">
                  {media.length === 0
                    ? 'Import video, images, transparent PNGs, or audio files to start editing.'
                    : 'Clear search or switch bins to view imported assets.'}
                </p>
                {media.length === 0 && (
                  <LiquidGlassActionButton
                    size="sm"
                    onClick={() => mediaInputRef.current?.click()}
                    data-testid="empty-bin-import-media-btn"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Import Media</span>
                  </LiquidGlassActionButton>
                )}
              </div>
            )}
          </div>
        )}

        {/* ================= PRIMARY TAB 2: LAYERS (HIERARCHICAL COMPOSITION STACK) ================= */}
        {activeTab === 'layers' && project && onCommitProject && onSelectClip && (
          <LayerHierarchyPanel
            project={project}
            selectedClipId={selectedClipId}
            onSelectClip={onSelectClip}
            onCommitProject={onCommitProject}
            onFocusInspectorTab={onFocusInspectorTab}
          />
        )}

        {/* ================= PRIMARY TAB 3: EFFECTS (6 SUBCATEGORIES) ================= */}
        {activeTab === 'effects' && (
          <div className="space-y-2">
            {/* SUBCATEGORY 1: EFFECTS (STRICT COMPACT TEXT-ONLY LIST — 7 CATEGORIES) */}
            {activeSub === 'effects' && (
              <div className="space-y-1.5" data-testid="effects-library-list">
                <div className="flex items-center gap-1.5">
                  <div className="flex-1 min-w-0">
                    <LiquidGlassSegmentedControl
                      options={[
                        { id: 'all', label: 'All' },
                        { id: 'favorites', label: 'Favs' },
                        { id: 'recent', label: 'Recent' },
                        { id: 'presets', label: 'Presets' },
                      ]}
                      value={fxFilter}
                      onChange={setFxFilter}
                      ariaLabel="Filter effects"
                      size="xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setSortEffectsAlpha((v) => !v)}
                    aria-pressed={sortEffectsAlpha}
                    title="Toggle Alphabetical Sort (A–Z)"
                    className={`h-7 px-2 rounded-lg text-[10px] font-mono border shrink-0 transition-all cursor-pointer ${
                      sortEffectsAlpha
                        ? 'liquid-glass-row-selected text-[#F0F2F5] font-semibold'
                        : 'bg-[#15181D] text-[#AAB1BA] border-[#303740] hover:text-[#F0F2F5]'
                    }`}
                  >
                    A–Z
                  </button>
                </div>

                {!hasSelectedVideoClip && (
                  <p className="text-[10px] text-[#AAB1BA] px-2.5 py-1.5 rounded-xl bg-[#20252B] border border-[#303740]">
                    Select a clip or drag an effect onto the timeline. Double-click any item to apply.
                  </p>
                )}

                {fxFilter === 'presets' ? (
                  <div className="rounded-xl border border-[#303740] bg-[#15181D] overflow-hidden divide-y divide-white/[0.04]">
                    {effectPresets.length === 0 ? (
                      <div className="py-6 text-center text-[11px] text-[#737D88]">
                        No saved effect presets yet. Save a stack from the Inspector.
                      </div>
                    ) : (
                      effectPresets.map((preset) => (
                        <div
                          key={preset.id}
                          className="h-7 px-2.5 hover:bg-[#272D34] flex items-center justify-between gap-2 transition-colors"
                        >
                          <button
                            type="button"
                            disabled={!hasSelectedVideoClip}
                            onClick={() => onApplyEffectPreset?.(preset)}
                            className="flex-1 min-w-0 h-full text-left text-[11px] text-[#F0F2F5] truncate disabled:opacity-40 cursor-pointer"
                          >
                            {preset.name}
                          </button>
                          {onDeleteEffectPreset && (
                            <button
                              type="button"
                              onClick={() => onDeleteEffectPreset(preset.id)}
                              aria-label={`Delete preset ${preset.name}`}
                              className="w-5 h-5 rounded flex items-center justify-center text-[#737D88] hover:text-[#F0F2F5] cursor-pointer"
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {filteredEffectGroups.map((group) => {
                      const isCollapsed = Boolean(collapsedGroups[group.id]) && !subSearch.effects.trim();
                      return (
                        <div
                          key={group.id}
                          className="rounded-xl border border-[#303740] bg-[#15181D]/90 overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setCollapsedGroups((prev) => ({ ...prev, [group.id]: !prev[group.id] }))
                            }
                            className="w-full h-7 px-2.5 bg-white/[0.025] hover:bg-[#272D34] flex items-center justify-between gap-1.5 text-left transition-colors cursor-pointer"
                          >
                            <span className="text-[10px] font-semibold tracking-wide text-[#AAB1BA] truncate">
                              {group.label}
                            </span>
                            {isCollapsed ? (
                              <ChevronRight className="w-3 h-3 text-[#737D88] shrink-0" />
                            ) : (
                              <ChevronDown className="w-3 h-3 text-[#737D88] shrink-0" />
                            )}
                          </button>

                          {!isCollapsed && (
                            <div className="divide-y divide-white/[0.035]">
                              {group.items.map((item) => {
                                const isSelected = selectedEffectRowId === item.id;
                                const isEffect = item.kind === 'effect';
                                return (
                                  <div
                                    key={item.id}
                                    data-testid={`effect-row-${item.id}`}
                                    draggable={isEffect}
                                    onDragStart={(e) => {
                                      if (!isEffect) return;
                                      e.dataTransfer.setData('application/x-lookout-effect', item.effectType);
                                      e.dataTransfer.effectAllowed = 'copy';
                                    }}
                                    onClick={() => setSelectedEffectRowId(item.id)}
                                    onDoubleClick={() => {
                                      if (hasSelectedVideoClip) applyLibraryEffectItem(item);
                                    }}
                                    onContextMenu={(e) => {
                                      e.preventDefault();
                                      setSelectedEffectRowId(item.id);
                                      setFxContextMenu({ x: e.clientX, y: e.clientY, item });
                                    }}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' && hasSelectedVideoClip) applyLibraryEffectItem(item);
                                    }}
                                    title={`${item.name} — Double-click or drag onto clip to apply`}
                                    className={`virtual-list-row h-7 px-3 flex items-center text-[11px] select-none transition-colors cursor-pointer border-y border-transparent ${
                                      isSelected
                                        ? 'liquid-glass-row-selected text-white font-medium'
                                        : 'text-[#D6DAE2] hover:bg-white/[0.055] hover:text-white'
                                    } ${!hasSelectedVideoClip ? 'opacity-50' : ''}`}
                                  >
                                    <span className="truncate">{item.name}</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {filteredEffectGroups.length === 0 && (
                      <div className="py-6 text-center text-[11px] text-[#737D88]">
                        No effects match this filter.
                      </div>
                    )}
                  </div>
                )}

                {fxContextMenu && (
                  <LiquidGlassSurface
                    variant="floating"
                    magnify={false}
                    style={{
                      left: `${Math.min(fxContextMenu.x, window.innerWidth - 210)}px`,
                      top: `${Math.min(fxContextMenu.y, window.innerHeight - 160)}px`,
                    }}
                    className="animate-dropdown-in fixed z-50 w-48 rounded-xl p-1.5 text-[11px] space-y-0.5"
                  >
                    <button
                      type="button"
                      disabled={!hasSelectedVideoClip}
                      onClick={() => {
                        applyLibraryEffectItem(fxContextMenu.item);
                        setFxContextMenu(null);
                      }}
                      className="w-full h-7 px-2.5 rounded-lg text-left text-[#F0F2F5] hover:bg-[#272D34] disabled:opacity-40 cursor-pointer"
                    >
                      Apply to Selected Clip
                    </button>
                    {fxContextMenu.item.kind === 'effect' && (
                      <button
                        type="button"
                        onClick={() => {
                          if (fxContextMenu.item.kind === 'effect') toggleFavEffect(fxContextMenu.item.effectType);
                          setFxContextMenu(null);
                        }}
                        className="w-full h-7 px-2.5 rounded-lg text-left text-[#AAB1BA] hover:text-white hover:bg-[#272D34] cursor-pointer"
                      >
                        {favEffects.includes(fxContextMenu.item.effectType)
                          ? 'Remove from Favourites'
                          : 'Add to Favourites'}
                      </button>
                    )}
                    {onToggleVfxNodeMode && (
                      <button
                        type="button"
                        onClick={() => {
                          onToggleVfxNodeMode();
                          setFxContextMenu(null);
                        }}
                        className="w-full h-7 px-2.5 rounded-lg text-left text-[#AAB1BA] hover:text-white hover:bg-[#272D34] cursor-pointer"
                      >
                        {vfxNodeMode ? 'Return to Timeline' : 'Open VFX Node Graph'}
                      </button>
                    )}
                  </LiquidGlassSurface>
                )}
              </div>
            )}

            {/* SUBCATEGORY 2: VFX (NODE GRAPH, PARTICLES/ATMOSPHERE, LIGHTING, MASKS/ROTO, COMPOSITING, TRACKING/2.5D) */}
            {activeSub === 'vfx' && (
              <div className="space-y-2" data-testid="vfx-subcategory">
                {onToggleVfxNodeMode && matchVfx('VFX Node Graph pipeline compositing') && (
                  <div className="rounded-xl bg-[#1B1F25] border border-[#303740] p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-[#F0F2F5] flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-[#AAB1BA]" />
                        <span>VFX Node Graph</span>
                      </span>
                      <span className="text-[10px] font-mono text-[#737D88]">{vfxNodeMode ? 'Active' : 'Ready'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={onToggleVfxNodeMode}
                      className={`glass-interactive w-full h-7 rounded-[6px] text-[11px] font-semibold cursor-pointer ${
                        vfxNodeMode
                          ? 'liquid-glass-pill-active text-white'
                          : 'graphite-btn-active'
                      }`}
                    >
                      {vfxNodeMode ? 'Return to Multitrack Timeline' : 'Open VFX Node Graph'}
                    </button>
                  </div>
                )}

                {matchVfx('Lighting Optical Rays Halation Bloom Chromatic Glitch') && (
                  <div className="rounded-xl bg-[#15181D] border border-[#303740] p-2 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#AAB1BA]">
                      <Sparkles className="w-3 h-3" />
                      <span>Lighting & Optical VFX</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {(
                        [
                          ['light-rays', 'Light Rays'],
                          ['halation', 'Halation'],
                          ['bloom', 'Optical Bloom'],
                          ['chromatic-aberration', 'Chromatic Aber.'],
                          ['lens-distortion', 'Lens Distort'],
                          ['glitch', 'Digital Glitch'],
                        ] as [EffectType, string][]
                      )
                        .filter(([, lbl]) => matchVfx(`Lighting Optical ${lbl}`))
                        .map(([type, lbl]) => (
                          <button
                            key={type}
                            type="button"
                            disabled={!hasSelectedVideoClip}
                            onClick={() => triggerApplyEffect(type)}
                            className="glass-interactive h-6 px-2 rounded-lg bg-[#20252B] disabled:opacity-40 border border-[#303740] text-[10px] text-[#D6DAE2] hover:text-white text-left truncate cursor-pointer"
                          >
                            {lbl}
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                {matchVfx('Particles Atmosphere Grain Noise Procedural Simulation') && (
                  <div className="rounded-xl bg-[#15181D] border border-[#303740] p-2 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#AAB1BA]">
                      <Layers className="w-3 h-3" />
                      <span>Particles & Atmospheric Texture</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {(
                        [
                          ['film-grain', 'Film Grain'],
                          ['noise', 'Atmospheric Noise'],
                          ['ripple', 'Water Ripple'],
                          ['wave', 'Heat Wave'],
                        ] as [EffectType, string][]
                      ).map(([type, lbl]) => (
                        <button
                          key={type}
                          type="button"
                          disabled={!hasSelectedVideoClip}
                          onClick={() => triggerApplyEffect(type)}
                          className="glass-interactive h-6 px-2 rounded-lg bg-[#20252B] disabled:opacity-40 border border-[#303740] text-[10px] text-[#D6DAE2] hover:text-white text-left truncate cursor-pointer"
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {matchVfx('Masks Rotoscoping Ellipse Rectangle Feather Invert') && (
                  <div className="rounded-xl bg-[#15181D] border border-[#303740] p-2 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#AAB1BA]">
                      <Shield className="w-3 h-3" />
                      <span>Masks & Rotoscoping</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(['ellipse', 'rectangle', 'off'] as const).map((shape) => (
                        <button
                          key={shape}
                          type="button"
                          disabled={!hasSelectedVideoClip}
                          onClick={() => onApplyQuickMask?.(shape)}
                          className="glass-interactive h-6 rounded-lg bg-[#20252B] disabled:opacity-40 border border-[#303740] text-[10px] text-[#F0F2F5] capitalize cursor-pointer"
                        >
                          {shape === 'off' ? 'Clear' : shape}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Executable VFX Presets Browser (36 Built-In + User-Created VFX Studio Graphs) */}
                <div className="rounded-xl bg-[#15181D] border border-[#303740] p-2 space-y-2" data-testid="custom-vfx-library">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold text-[#AAB1BA] flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3 text-[#F0F2F5]" />
                      <span>VFX Library ({customVfxList.length + BUILTIN_VFX_PRESETS.length})</span>
                    </span>
                    {onOpenVfxStudio && (
                      <button
                        type="button"
                        onClick={onOpenVfxStudio}
                        className="graphite-btn-active h-5 px-2 rounded text-[9.5px] font-medium cursor-pointer"
                      >
                        + Create VFX
                      </button>
                    )}
                  </div>

                  {/* Category Filter Chips */}
                  <div className="flex flex-wrap gap-1">
                    {(['All', 'My VFX', 'Light', 'Particles', 'Cinematic', 'Energy & Sci-Fi'] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setVfxCategoryFilter(cat)}
                        className={`h-5 px-1.5 rounded text-[9.5px] cursor-pointer border transition-colors ${
                          vfxCategoryFilter === cat
                            ? 'bg-[#2A3038] border-[#8298B0] text-white font-semibold'
                            : 'bg-[#101319] border-[#262A31] text-[#A5ABB3] hover:text-white'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>

                  {/* User-Created Custom VFX */}
                  {(vfxCategoryFilter === 'All' || vfxCategoryFilter === 'My VFX') && (
                    <div className="space-y-1">
                      <p className="text-[9.5px] font-semibold text-[#A5ABB3] uppercase tracking-wider px-0.5">
                        My VFX ({customVfxList.length})
                      </p>
                      {customVfxList.length === 0 ? (
                        <p className="text-[10px] text-[#737D88] leading-snug px-0.5">
                          Author node-based lighting or particle graphs in VFX Studio to save them here.
                        </p>
                      ) : (
                        <div className="space-y-1">
                          {customVfxList.map((fx) => (
                            <div
                              key={fx.id}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData('application/x-lookout-vfx', fx.id);
                                e.dataTransfer.effectAllowed = 'copy';
                              }}
                              className="rounded-lg bg-[#101319] border border-[#303740] p-1.5 flex items-center gap-2 hover:border-[#8298B0]/60 transition-colors cursor-grab active:cursor-grabbing"
                            >
                              {fx.thumbnailDataUrl ? (
                                <img
                                  src={fx.thumbnailDataUrl}
                                  alt={fx.name}
                                  className="w-8 h-6 rounded object-cover border border-white/10 shrink-0"
                                />
                              ) : (
                                <div className="w-8 h-6 rounded bg-[#0E0E0E] border border-[#242424] flex items-center justify-center shrink-0">
                                  <Sparkles className="w-3 h-3 text-[#D4D4D8]" />
                                </div>
                              )}
                              <button
                                type="button"
                                disabled={!hasSelectedVideoClip}
                                onClick={() => onApplyCustomVfx?.(fx)}
                                className="flex-1 min-w-0 text-left disabled:opacity-40 cursor-pointer"
                                title={fx.description || `Apply ${fx.name} or drag onto clip`}
                              >
                                <p className="text-[11px] font-medium text-[#F0F2F5] truncate">{fx.name}</p>
                                <p className="text-[9px] font-mono text-[#737D88] truncate">
                                  {fx.category} · {fx.graph.nodes.length} nodes
                                </p>
                              </button>
                              <div className="flex items-center gap-0.5 shrink-0">
                                {onEditCustomVfx && (
                                  <button
                                    type="button"
                                    onClick={() => onEditCustomVfx(fx.id)}
                                    title="Edit graph in VFX Studio"
                                    className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                                  >
                                    <Pencil className="w-2.5 h-2.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => customVfxRegistry.duplicate(fx.id)}
                                  title="Duplicate custom VFX"
                                  className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                                >
                                  <Copy className="w-2.5 h-2.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => customVfxRegistry.delete(fx.id)}
                                  title="Delete custom VFX"
                                  className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-red-300 cursor-pointer"
                                >
                                  <Trash2 className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Built-In Ready-Made Executable VFX Presets */}
                  {vfxCategoryFilter !== 'My VFX' && (
                    <div className="space-y-1">
                      <p className="text-[9.5px] font-semibold text-[#A5ABB3] uppercase tracking-wider px-0.5">
                        Ready-Made VFX Presets ({builtinVfxList.length})
                      </p>
                      <div className="space-y-1 max-h-72 overflow-y-auto pr-0.5">
                        {builtinVfxList.map((fx) => (
                          <div
                            key={fx.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('application/x-lookout-vfx', fx.id);
                              e.dataTransfer.effectAllowed = 'copy';
                            }}
                            className="rounded-lg bg-[#101319] border border-[#262A31] hover:border-[#8298B0]/60 px-2 py-1.5 flex items-center justify-between gap-1.5 transition-colors cursor-grab active:cursor-grabbing"
                          >
                            <button
                              type="button"
                              disabled={!hasSelectedVideoClip}
                              onClick={() => onApplyCustomVfx?.(fx)}
                              className="flex-1 min-w-0 text-left disabled:opacity-40 cursor-pointer"
                              title={`${fx.description} — Click or drag onto a clip`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10.5px] font-medium text-[#F1F2F4] truncate">{fx.name}</span>
                                <span className="text-[8.5px] font-mono text-[#737D88] shrink-0">{fx.category}</span>
                              </div>
                              <p className="text-[9px] text-[#737D88] truncate">{fx.description}</p>
                            </button>
                            {onEditCustomVfx && (
                              <button
                                type="button"
                                onClick={() => onEditCustomVfx(fx.id)}
                                title="Open preset graph in VFX Studio to customize"
                                className="w-5 h-5 rounded flex items-center justify-center text-[#A5ABB3] hover:text-white shrink-0 cursor-pointer"
                              >
                                <Pencil className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {matchVfx('Keying Compositing Chroma Luma Blend Screen Multiply Overlay Additive') && (
                  <div className="rounded-xl bg-[#15181D] border border-[#303740] p-2 space-y-2">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#AAB1BA]">
                      <Scissors className="w-3 h-3" />
                      <span>Keying & Compositing</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        disabled={!hasSelectedVideoClip}
                        onClick={() => onApplyQuickKeyer?.('chroma')}
                        className="glass-interactive h-6 rounded-lg bg-[#20252B] disabled:opacity-40 border border-[#303740] text-[10px] text-[#F0F2F5] cursor-pointer"
                      >
                        Chroma
                      </button>
                      <button
                        type="button"
                        disabled={!hasSelectedVideoClip}
                        onClick={() => onApplyQuickKeyer?.('luma')}
                        className="glass-interactive h-6 rounded-lg bg-[#20252B] disabled:opacity-40 border border-[#303740] text-[10px] text-[#F0F2F5] cursor-pointer"
                      >
                        Luma
                      </button>
                      <button
                        type="button"
                        disabled={!hasSelectedVideoClip}
                        onClick={() => onApplyQuickKeyer?.('off')}
                        className="glass-interactive h-6 rounded-lg bg-[#20252B] disabled:opacity-40 border border-[#303740] text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                      >
                        Bypass
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {(['normal', 'screen', 'multiply', 'overlay', 'soft-light', 'additive'] as BlendMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          disabled={!hasSelectedVideoClip}
                          onClick={() => onSetClipBlendMode?.(mode)}
                          className="glass-interactive h-6 px-2 rounded-lg bg-[#20252B] disabled:opacity-40 border border-[#303740] text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] capitalize text-left cursor-pointer"
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {matchVfx('Tracking 2D 3D Perspective Placement Motion') && (
                  <div className="rounded-xl bg-[#15181D] border border-[#303740] p-2 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#AAB1BA]">
                      <Crosshair className="w-3 h-3" />
                      <span>Tracking & 2D / 3D Effects</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {onToggleObjectPlacement && (
                        <button
                          type="button"
                          disabled={!hasSelectedVideoClip}
                          onClick={onToggleObjectPlacement}
                          className="glass-interactive h-7 px-2 rounded-lg bg-[#20252B] disabled:opacity-40 border border-[#303740] text-[10px] font-medium text-[#F0F2F5] cursor-pointer"
                        >
                          On-Canvas Drag
                        </button>
                      )}
                      {onToggleViewMode25D && (
                        <button
                          type="button"
                          onClick={onToggleViewMode25D}
                          className={`glass-interactive h-7 px-2 rounded-lg border text-[10px] font-medium cursor-pointer ${
                            viewMode25D
                              ? 'liquid-glass-row-selected text-white'
                              : 'bg-[#20252B] border-[#303740] text-[#F0F2F5]'
                          }`}
                        >
                          2.5D Plane
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={!hasSelectedVideoClip}
                        onClick={() => triggerApplyEffect('perspective')}
                        className="glass-interactive h-6 px-2 rounded-lg bg-[#20252B] disabled:opacity-40 border border-[#303740] text-[10px] text-[#D6DAE2] hover:text-white text-left cursor-pointer"
                      >
                        3D Perspective
                      </button>
                      <button
                        type="button"
                        disabled={!hasSelectedVideoClip}
                        onClick={() => triggerApplyEffect('displacement')}
                        className="glass-interactive h-6 px-2 rounded-lg bg-[#20252B] disabled:opacity-40 border border-[#303740] text-[10px] text-[#D6DAE2] hover:text-white text-left cursor-pointer"
                      >
                        Displacement Map
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SUBCATEGORY 3: PROFESSIONAL TRANSITIONS (7 CATEGORIES · 45 TRANSITIONS + CUSTOM PRESETS + AUDIO) */}
            {activeSub === 'transitions' && (
              <div className="space-y-2" data-testid="transitions-subcategory">
                <div className="flex items-center justify-between gap-1.5 pb-1 border-b border-[#303740]">
                  <span className="text-[10px] text-[#AAB1BA] truncate">Drag onto cut or Edge</span>
                  <div className="flex items-center gap-1 shrink-0">
                    {onOpenTransitionEditor && (
                      <button
                        type="button"
                        onClick={onOpenTransitionEditor}
                        className="graphite-btn-active h-6 px-2 rounded text-[9.5px] font-medium cursor-pointer"
                      >
                        + Editor
                      </button>
                    )}
                    <div className="w-20">
                      <LiquidGlassSegmentedControl
                        options={[
                          { id: 'in', label: 'In' },
                          { id: 'out', label: 'Out' },
                        ]}
                        value={transitionEdge}
                        onChange={setTransitionEdge}
                        ariaLabel="Transition edge"
                        size="xs"
                      />
                    </div>
                  </div>
                </div>

                {/* Custom Saved & Built-In Transition Presets */}
                {(() => {
                  const libPresets = creativeLibrary.listTransitionPresets();
                  const mergedUserMap = new Map<string, TransitionPreset>();
                  for (const pr of [...libPresets, ...transitionPresets]) mergedUserMap.set(pr.id, pr);
                  const userTrPresets = Array.from(mergedUserMap.values());
                  const q = deferredSubSearch.transitions.trim().toLowerCase();
                  const visiblePresets = [...userTrPresets, ...BUILTIN_TRANSITION_PRESETS].filter(
                    (pr) =>
                      !q ||
                      pr.name.toLowerCase().includes(q) ||
                      (pr.category ?? '').toLowerCase().includes(q) ||
                      pr.config.type.toLowerCase().includes(q)
                  );
                  if (visiblePresets.length === 0) return null;
                  return (
                    <div className="space-y-1">
                      <div className="text-[10px] font-semibold tracking-wide text-[#AAB1BA] px-1">
                        Transition Presets ({visiblePresets.length})
                      </div>
                      <div className="rounded-xl border border-[#303740] bg-[#15181D] overflow-hidden divide-y divide-white/[0.04] max-h-44 overflow-y-auto">
                        {visiblePresets.map((pr) => (
                          <div
                            key={pr.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('application/x-lookout-transition-preset', JSON.stringify(pr));
                              e.dataTransfer.effectAllowed = 'copy';
                            }}
                            className="px-2.5 py-1.5 flex items-center justify-between gap-1 hover:bg-[#272D34] cursor-grab active:cursor-grabbing"
                          >
                            <button
                              type="button"
                              disabled={!hasSelectedVideoClip}
                              onClick={() => onApplyTransitionPreset?.(transitionEdge, pr)}
                              className="flex-1 text-left disabled:opacity-40 cursor-pointer min-w-0"
                              title={pr.description || `Apply ${pr.name} or drag onto clip`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <p className="text-[11px] font-medium text-[#F0F2F5] truncate">{pr.name}</p>
                                <span className="text-[8.5px] font-mono text-[#8298B0] shrink-0">
                                  {pr.builtIn ? pr.category : 'My Preset'}
                                </span>
                              </div>
                              <p className="text-[9px] font-mono text-[#737D88]">
                                {pr.config.type} · {pr.config.durationFrames}f{pr.config.customRecipe ? ' · Custom FX' : ''}
                              </p>
                            </button>
                            {!pr.builtIn && (
                              <button
                                type="button"
                                onClick={() => {
                                  creativeLibrary.deleteTransitionPreset(pr.id);
                                  onDeleteTransitionPreset?.(pr.id);
                                }}
                                aria-label={`Delete preset ${pr.name}`}
                                className="w-5 h-5 rounded flex items-center justify-center text-[#737D88] hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {TRANSITION_CATEGORIES.map((cat) => {
                  const items = filteredTransitions.video.filter((t) => t.category === cat);
                  if (items.length === 0) return null;
                  const isCollapsed = Boolean(collapsedTransCats[cat]) && !subSearch.transitions.trim();
                  return (
                    <div key={cat} className="rounded-xl border border-[#303740] bg-[#15181D] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setCollapsedTransCats((prev) => ({ ...prev, [cat]: !prev[cat] }))}
                        className="w-full h-7 px-2.5 bg-white/[0.025] hover:bg-[#272D34] flex items-center justify-between text-left cursor-pointer"
                      >
                        <span className="text-[10px] font-semibold tracking-wide text-[#AAB1BA]">
                          {cat} ({items.length})
                        </span>
                        {isCollapsed ? (
                          <ChevronRight className="w-3 h-3 text-[#737D88]" />
                        ) : (
                          <ChevronDown className="w-3 h-3 text-[#737D88]" />
                        )}
                      </button>
                      {!isCollapsed && (
                        <div className="divide-y divide-white/[0.04]">
                          {items.map((tr) => {
                            const isDefault = defaultTransitionType === tr.type;
                            const isHover = hoveredTransition === tr.type;
                            return (
                              <div
                                key={tr.type}
                                draggable
                                onDragStart={(e) => {
                                  e.dataTransfer.setData('application/x-lookout-transition', tr.type);
                                  e.dataTransfer.effectAllowed = 'copy';
                                }}
                                onMouseEnter={() => setHoveredTransition(tr.type)}
                                onMouseLeave={() => setHoveredTransition((cur) => (cur === tr.type ? null : cur))}
                                className="px-2.5 py-1.5 hover:bg-[#272D34] transition-colors flex items-center gap-2 cursor-grab active:cursor-grabbing"
                              >
                                <button
                                  type="button"
                                  disabled={!hasSelectedVideoClip}
                                  onClick={() => onApplyTransition(transitionEdge, tr.type)}
                                  className="flex-1 min-w-0 text-left disabled:opacity-40 cursor-pointer"
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[11px] font-medium text-[#F0F2F5] truncate">{tr.label}</span>
                                    <span className="text-[8.5px] font-mono text-[#737D88] shrink-0">
                                      {tr.defaultDurationFrames}f
                                    </span>
                                  </div>
                                  <p className="text-[9.5px] text-[#AAB1BA] truncate mt-0.5">{tr.desc}</p>
                                  {isHover && (
                                    <div className="mt-1 h-1 w-full rounded-full bg-[#1C1C1C] overflow-hidden">
                                      <div
                                        className="h-full bg-[#E5E5E5] rounded-full"
                                        style={{ width: '68%' }}
                                      />
                                    </div>
                                  )}
                                </button>
                                {onSetDefaultTransition && (
                                  <button
                                    type="button"
                                    onClick={() => onSetDefaultTransition(tr.type)}
                                    title={isDefault ? 'Default Transition (Ctrl+D)' : 'Set as Default Transition (Ctrl+D)'}
                                    aria-label={`Set ${tr.label} as default transition`}
                                    className={`w-5 h-5 rounded flex items-center justify-center shrink-0 cursor-pointer ${
                                      isDefault ? 'text-amber-300' : 'text-[#737D88] hover:text-[#F0F2F5]'
                                    }`}
                                  >
                                    <Star className={`w-3 h-3 ${isDefault ? 'fill-current' : ''}`} />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {filteredTransitions.audio.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-semibold tracking-wide text-[#AAB1BA] px-1">
                      Audio · Fades & Crossfades
                    </div>
                    <div className="rounded-xl border border-[#303740] bg-[#15181D] overflow-hidden divide-y divide-white/[0.04]">
                      {filteredTransitions.audio.map((tr) => (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() => onApplyAudioFade?.(tr.edge, tr.frames)}
                          className="w-full text-left px-2.5 py-2 hover:bg-[#272D34] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-[#F0F2F5]">{tr.label}</span>
                            <span className="text-[9px] font-mono text-[#737D88]">{tr.frames}f</span>
                          </div>
                          <p className="text-[10px] text-[#AAB1BA] mt-0.5">{tr.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {filteredTransitions.video.length === 0 && filteredTransitions.audio.length === 0 && (
                  <div className="py-6 text-center text-[11px] text-[#737D88]">
                    No transitions match your search.
                  </div>
                )}
              </div>
            )}

            {/* SUBCATEGORY 4: TITLES / TEXT */}
            {activeSub === 'titles' && (
              <div className="space-y-2.5" data-testid="titles-subcategory">
                {(['Title Templates', 'Typography Presets', 'Animated & 3D Titles'] as const).map((cat) => {
                  const items = filteredTitles.filter((t) => t.category === cat);
                  if (items.length === 0) return null;
                  return (
                    <div key={cat} className="space-y-1">
                      <div className="text-[10px] font-semibold tracking-wide text-[#AAB1BA] px-1">
                        {cat}
                      </div>
                      <div className="space-y-1">
                        {items.map((preset) => (
                          <button
                            key={preset.name}
                            type="button"
                            onClick={() =>
                              onAddTitleClip(preset.name, {
                                ...createDefaultTextConfig(preset.config.content),
                                ...preset.config,
                              })
                            }
                            className="glass-interactive w-full text-left p-2.5 rounded-xl bg-[#15181D] border border-[#303740] cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-[#F0F2F5] truncate">{preset.name}</span>
                              <Plus className="w-3.5 h-3.5 text-[#AAB1BA] shrink-0" />
                            </div>
                            <p className="text-[10px] text-[#737D88] mt-0.5">{preset.subtitle}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
                {filteredTitles.length === 0 && (
                  <div className="py-6 text-center text-[11px] text-[#737D88]">
                    No title presets match your search.
                  </div>
                )}
              </div>
            )}

            {/* SUBCATEGORY 5: LUTs */}
            {activeSub === 'luts' && (
              <div className="space-y-2.5" data-testid="luts-subcategory">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => lutInputRef.current?.click()}
                    className="h-7 px-2.5 rounded-[6px] graphite-btn-active text-[10.5px] font-semibold flex items-center justify-center gap-1 transition-transform active:scale-[0.98] cursor-pointer"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Import .cube</span>
                  </button>
                  {onOpenColorLutStudio && (
                    <button
                      type="button"
                      onClick={onOpenColorLutStudio}
                      className="graphite-btn-active h-7 px-2 rounded-lg text-[10.5px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Create LUT</span>
                    </button>
                  )}
                </div>

                {/* LUT Category Filter Strip */}
                <div className="flex flex-wrap gap-1">
                  {['All', 'My LUTs', 'Cinematic', 'Hollywood', 'Teal & Orange', 'Film Emulation', 'Vintage Film', 'Black & White', 'Portrait', 'Landscape', 'Night Cinematic'].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setLutCategoryFilter(cat)}
                      className={`h-5 px-1.5 rounded text-[9.5px] cursor-pointer border transition-colors ${
                        lutCategoryFilter === cat
                          ? 'bg-[#2A3038] border-[#8298B0] text-white font-semibold'
                          : 'bg-[#101319] border-[#262A31] text-[#A5ABB3] hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                {lutError && (
                  <p className="text-[11px] text-red-300 bg-red-950/40 border border-red-400/30 rounded-lg p-2">
                    {lutError}
                  </p>
                )}

                {groupedLuts.map(([cat, luts]) => {
                  const isCustomCat = cat === 'My LUTs';
                  return (
                    <div key={cat} className="space-y-1">
                      <div className="text-[10px] font-semibold tracking-wide text-[#AAB1BA] px-1">
                        {cat} ({luts.length})
                      </div>
                      <div className="space-y-1.5">
                        {luts.map((lut) => (
                          <div
                            key={lut.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('application/x-lookout-lut', lut.id);
                              e.dataTransfer.effectAllowed = 'copy';
                            }}
                            className="glass-interactive rounded-xl bg-[#15181D] border border-[#303740] p-2 space-y-1.5 cursor-grab active:cursor-grabbing"
                          >
                            <button
                              type="button"
                              disabled={!hasSelectedVideoClip}
                              onClick={() => onApplyLut({ ...lut, id: `${lut.id}-${Date.now().toString(36)}` })}
                              className="w-full text-left disabled:opacity-40 cursor-pointer space-y-1.5"
                            >
                              <div
                                className="h-2.5 w-full rounded-sm border border-[#303740]"
                                style={{ background: getLutPreviewGradient(lut.name) }}
                              />
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-medium text-[#F0F2F5] truncate">{lut.name}</span>
                                <span className="text-[10px] font-mono text-[#737D88] shrink-0">
                                  {lut.size}³ · {lut.interpolation === 'tetrahedral' ? 'Tet' : 'Tri'}
                                </span>
                              </div>
                              {(lut.description || lut.colorSpaceIn) && (
                                <p className="text-[9.5px] text-[#737D88] truncate">
                                  {lut.description || `${lut.colorSpaceIn ?? 'Rec.709'} → ${lut.colorSpaceOut ?? 'Rec.709'}`}
                                </p>
                              )}
                            </button>
                            {isCustomCat && (
                              <div className="flex items-center justify-end gap-1 pt-1 border-t border-[#303740]">
                                {onExportCustomLut && (
                                  <button
                                    type="button"
                                    onClick={() => onExportCustomLut(lut)}
                                    className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] text-[9px] text-[#AAB1BA] cursor-pointer"
                                  >
                                    Export .cube
                                  </button>
                                )}
                                {onDuplicateCustomLut && (
                                  <button
                                    type="button"
                                    onClick={() => onDuplicateCustomLut(lut)}
                                    title="Duplicate LUT"
                                    className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-white cursor-pointer"
                                  >
                                    <Copy className="w-2.5 h-2.5" />
                                  </button>
                                )}
                                {onDeleteCustomLut && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      creativeLibrary.deleteCustomLut(lut.id);
                                      onDeleteCustomLut(lut.id);
                                    }}
                                    title="Delete Custom LUT"
                                    className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-red-300 cursor-pointer"
                                  >
                                    <Trash2 className="w-2.5 h-2.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}

                {groupedLuts.length === 0 && (
                  <div className="py-6 text-center text-[11px] text-[#737D88]">
                    No LUTs match your search.
                  </div>
                )}
              </div>
            )}

            {/* SUBCATEGORY 6: AUDIO PRESETS (21 READY-MADE + MY AUDIO PRESETS WITH LIVE AUDITION) */}
            {activeSub === 'audio' && (
              <div className="space-y-2" data-testid="audio-presets-subcategory">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-[#A5ABB3]">
                    {hasSelectedAudioClip ? 'Click to apply or Audition' : 'Select audio clip or drag onto timeline'}
                  </span>
                  {onOpenAudioStudio && (
                    <button
                      type="button"
                      onClick={onOpenAudioStudio}
                      className="graphite-btn-active h-5 px-2 rounded text-[9.5px] font-medium cursor-pointer shrink-0"
                    >
                      + Audio Studio
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1">
                  {(['All', 'My Presets', 'Cinematic', 'Voice & Dialogue', 'Space & Reverb', 'Modulation & FX', 'Sound Design', 'Mastering'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setAudioCategoryFilter(cat)}
                      className={`h-5 px-1.5 rounded text-[9.5px] cursor-pointer border transition-colors ${
                        audioCategoryFilter === cat
                          ? 'bg-[#2A3038] border-[#8298B0] text-white font-semibold'
                          : 'bg-[#101319] border-[#262A31] text-[#A5ABB3] hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="space-y-1">
                  {audioPresetsList.map((preset) => {
                    const isAuditioning = auditioningPresetId === preset.id;
                    return (
                      <div
                        key={preset.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-lookout-audio-preset', JSON.stringify(preset));
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        className="rounded-lg bg-[#15181D] border border-[#262A31] hover:border-[#8298B0]/60 p-2 flex items-center gap-1.5 cursor-grab active:cursor-grabbing"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (isAuditioning) {
                              audioEngine.stopAudition();
                              setAuditioningPresetId(null);
                            } else {
                              audioEngine.auditionAudioPreset(preset.audioProps);
                              setAuditioningPresetId(preset.id);
                              setTimeout(() => setAuditioningPresetId((cur) => (cur === preset.id ? null : cur)), 2300);
                            }
                          }}
                          title="Audition audio preset"
                          aria-label={`Audition ${preset.name}`}
                          className={`w-6 h-6 rounded flex items-center justify-center shrink-0 cursor-pointer border ${
                            isAuditioning
                              ? 'bg-[#2A3038] border-[#8298B0] text-white'
                              : 'bg-[#101319] border-[#262A31] text-[#A5ABB3] hover:text-white'
                          }`}
                        >
                          <Volume2 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onApplyAudioPreset?.(preset)}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                          title={preset.description || `Apply ${preset.name}`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-medium text-[#F1F2F4] truncate">{preset.name}</span>
                            <span className="text-[8.5px] font-mono text-[#737D88] shrink-0">
                              {preset.builtIn ? preset.category : 'My Preset'}
                            </span>
                          </div>
                          {preset.description && (
                            <p className="text-[9.5px] text-[#737D88] truncate">{preset.description}</p>
                          )}
                        </button>
                        {!preset.builtIn && (
                          <button
                            type="button"
                            onClick={() => creativeLibrary.deleteAudioPreset(preset.id)}
                            title="Delete audio preset"
                            className="w-5 h-5 rounded flex items-center justify-center text-[#737D88] hover:text-red-300 shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {audioPresetsList.length === 0 && (
                    <div className="py-6 text-center text-[11px] text-[#737D88]">
                      No audio presets match this filter.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact Footer with Personal Library Backup/Restore */}
      <div className="px-3 py-1.5 border-t border-[#303740] bg-[#20252B] text-[10px] text-[#737D88] flex items-center justify-between shrink-0 gap-1">
        <span className="flex items-center gap-1 truncate">
          <Music className="w-3 h-3 shrink-0" />
          <span className="font-mono tabular-nums">{media.length} Assets</span>
          {onCleanStaleMedia && media.length > 0 && (
            <button
              type="button"
              onClick={onCleanStaleMedia}
              title="Remove stale or duplicate media references from this project only (disk files untouched)"
              className="text-[9.5px] text-[#AAB1BA] hover:text-white underline-offset-2 hover:underline cursor-pointer"
            >
              Clean
            </button>
          )}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="font-mono tabular-nums">{EFFECT_CATALOG.length} FX · {BUILTIN_LUTS.length + customLuts.length} LUTs</span>
          <button
            type="button"
            title="Export Personal Creative Library (.json)"
            onClick={() => {
              const json = creativeLibrary.exportBundle();
              const blob = new Blob([json], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'lookout-creative-library.json';
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="text-[#A5ABB3] hover:text-white cursor-pointer"
          >
            <Download className="w-3 h-3" />
          </button>
          <button
            type="button"
            title="Import Personal Creative Library (.json)"
            onClick={() => libraryImportRef.current?.click()}
            className="text-[#A5ABB3] hover:text-white cursor-pointer"
          >
            <Upload className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Contextual Right-Click Menu for Media Items */}
      {contextMenu && (
        <LiquidGlassSurface
          variant="floating"
          magnify
          style={{
            left: Math.min(contextMenu.x, window.innerWidth - 224),
            top: Math.min(contextMenu.y, window.innerHeight - 320),
          }}
          className="animate-dropdown-in fixed w-52 rounded-xl py-1 z-50 text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              triggerLoadSource(contextMenu.item);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-[#F0F2F5] hover:bg-[#272D34] flex items-center gap-2 cursor-pointer"
          >
            <PlaySquare className="w-3.5 h-3.5 text-[#AAB1BA]" />
            <span>Open in Source Monitor</span>
          </button>
          <button
            type="button"
            onClick={() => {
              triggerInsertMedia(contextMenu.item);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-[#F0F2F5] hover:bg-[#272D34] flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-[#AAB1BA]" />
            <span>Insert at Playhead</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onToggleMediaFavorite?.(contextMenu.item.id);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-[#F0F2F5] hover:bg-[#272D34] flex items-center gap-2 cursor-pointer"
          >
            <Star className="w-3.5 h-3.5 text-[#AAB1BA]" />
            <span>{contextMenu.item.favorite ? 'Remove Favourite' : 'Mark Favourite'}</span>
          </button>
          {onRenameMedia && (
            <button
              type="button"
              onClick={() => {
                setRenamingMediaId(contextMenu.item.id);
                setRenameDraft(contextMenu.item.name);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-[#F0F2F5] hover:bg-[#272D34] flex items-center gap-2 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-[#AAB1BA]" />
              <span>Rename Asset</span>
            </button>
          )}
          {onDuplicateMediaReference && (
            <button
              type="button"
              onClick={() => {
                onDuplicateMediaReference(contextMenu.item.id);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-[#F0F2F5] hover:bg-[#272D34] flex items-center gap-2 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-[#AAB1BA]" />
              <span>Duplicate Reference</span>
            </button>
          )}
          {contextMenu.item.kind !== 'audio' && (
            <>
              <button
                type="button"
                onClick={() => {
                  onToggleProxy(contextMenu.item.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-[#F0F2F5] hover:bg-[#272D34] flex items-center gap-2 cursor-pointer"
              >
                <Film className="w-3.5 h-3.5 text-[#AAB1BA]" />
                <span>{contextMenu.item.proxyEnabled ? 'Disable Proxy' : 'Enable Proxy'}</span>
              </button>
              {onGenerateSingleProxy && (
                <button
                  type="button"
                  onClick={() => {
                    onGenerateSingleProxy(contextMenu.item.id);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-[#F0F2F5] hover:bg-[#272D34] flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#AAB1BA]" />
                  <span>{contextMenu.item.proxySrc ? 'Regenerate Proxy' : 'Generate Proxy'}</span>
                </button>
              )}
            </>
          )}
          {onUpdateMediaMeta && (
            <div className="px-3 py-1.5 border-t border-[#303740] space-y-1.5">
              <span className="block text-[10px] text-[#737D88]">Colour Label & Tag</span>
              <div className="flex items-center gap-1.5">
                {MEDIA_COLOR_LABELS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    aria-label={`Set label ${col}`}
                    onClick={() => {
                      onUpdateMediaMeta(contextMenu.item.id, {
                        colorLabel: contextMenu.item.colorLabel === col ? undefined : col,
                      });
                      setContextMenu(null);
                    }}
                    className="w-4 h-4 rounded-full border border-white/30 cursor-pointer"
                    style={{ backgroundColor: col }}
                  />
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const t = tagDraft.trim();
                  if (!t) return;
                  const nextTags = Array.from(new Set([...(contextMenu.item.tags ?? []), t]));
                  onUpdateMediaMeta(contextMenu.item.id, { tags: nextTags });
                  setTagDraft('');
                  setContextMenu(null);
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  placeholder="Add tag..."
                  className="flex-1 h-5 px-1.5 rounded bg-[#15181D] border border-white/15 text-[10px] text-[#F0F2F5]"
                />
                <button type="submit" className="h-5 px-1.5 rounded bg-[#8298B0]/30 text-[9px] text-[#F0F2F5] cursor-pointer">
                  +
                </button>
              </form>
            </div>
          )}
          <div className="my-1 border-t border-[#303740]" />
          <button
            type="button"
            onClick={() => {
              setRelinkTargetId(contextMenu.item.id);
              relinkInputRef.current?.click();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-[#F0F2F5] hover:bg-[#272D34] flex items-center gap-2 cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5 text-[#AAB1BA]" />
            <span>Relink Missing File</span>
          </button>
          {onReplaceMedia && (
            <button
              type="button"
              onClick={() => {
                setReplaceTargetId(contextMenu.item.id);
                replaceInputRef.current?.click();
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-[#F0F2F5] hover:bg-[#272D34] flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#AAB1BA]" />
              <span>Replace Media File</span>
            </button>
          )}
          {onRevealMediaFile && (
            <button
              type="button"
              onClick={() => {
                onRevealMediaFile(contextMenu.item);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-[#F0F2F5] hover:bg-[#272D34] flex items-center gap-2 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#AAB1BA]" />
              <span>Reveal Original File</span>
            </button>
          )}
          {onMoveMediaToBin && customBins.length > 0 && (
            <div className="border-t border-[#303740] mt-1 pt-1">
              <span className="px-3 py-0.5 block text-[10px] text-[#737D88]">Move to Bin</span>
              {customBins.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    onMoveMediaToBin(contextMenu.item.id, b);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1 text-left text-[11px] text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer"
                >
                  {b}
                </button>
              ))}
            </div>
          )}
          {onDeleteMediaReference && (
            <div className="border-t border-[#303740] mt-1 pt-1">
              <button
                type="button"
                onClick={() => {
                  onDeleteMediaReference(contextMenu.item.id);
                  setContextMenu(null);
                }}
                title="Removes media reference from this project only — original disk file is untouched"
                className="w-full px-3 py-1.5 text-left text-red-300 hover:bg-red-500/15 flex items-center gap-2 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove from Project</span>
              </button>
            </div>
          )}
        </LiquidGlassSurface>
      )}
    </aside>
  );
});
