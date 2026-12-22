import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Box,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  FileText,
  Film,
  Folder,
  FolderPlus,
  GalleryHorizontal,
  GitBranch,
  HardDrive,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Music,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  Table2,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  MEDIA_ASSET_CATEGORIES,
  type MediaAssetCategory,
} from '../engine/crossWorkspaceLayers';
import {
  buildAssetDependencyReport,
  checkMediaDeleteImpact,
} from '../engine/projectManager';
import {
  assignMediaCollectionInProject,
  buildBinTree,
  copyMediaReferenceInProject,
  createBinInProject,
  DEFAULT_SMART_BINS,
  deleteBinInProject,
  detectDuplicateMedia,
  evaluateSmartBin,
  findUnusedMediaIds,
  generateFilmstripThumbnails,
  listAllBinPaths,
  mediaLibraryIndex,
  moveMediaToBinInProject,
  renameBinInProject,
  switchMediaVersion,
  validateMediaPath,
  verifyMediaIntegrity,
  type BinTreeNode,
} from '../engine/proxyManager';
import { createDefaultGrading } from '../engine/colorScience';
import {
  createDefaultAudioProps,
  createDefaultKeying,
  createDefaultMask,
  createDefaultTransform,
  createDefaultTransition,
  createSequenceInProject,
  ensureProjectSequences,
  framesToTimecode,
  placeClipWithoutOverlap,
  recomputeProjectDuration,
} from '../engine/timelineLogic';
import type {
  Clip,
  MediaItem,
  MediaKind,
  MediaViewMode,
  ProjectState,
  ProxyQualityPreset,
  ProxyResolutionPreset,
  ProxyStorageMode,
  SmartBinRule,
} from '../engine/types';
import { SourceMonitor } from './SourceMonitor';
import { TactileToggle } from './PrecisionControl';
import { WorkspaceContextMenu, type ContextMenuEntry } from './WorkspaceContextMenu';
import {
  CollapsedPanelRail,
  DockablePanelFrame,
  FloatingPanelOverlay,
  PanelResizeDivider,
  useWorkspaceLayout,
  WorkspaceContextBar,
} from './WorkspaceLayoutPrimitives';
import { workspaceLayoutStore } from '../engine/workspaceLayoutSystem';

interface MediaWorkspaceProps {
  project: ProjectState;
  sourceMedia: MediaItem | null;
  onSelectSourceMedia: (mediaId: string) => void;
  onImportFiles: (files: FileList) => void;
  onAddMediaToTimeline: (media: MediaItem) => void;
  onSourceInsert: (media: MediaItem, inFrame: number, outFrame: number) => void;
  onSourceOverwrite: (media: MediaItem, inFrame: number, outFrame: number) => void;
  onToggleGlobalProxies: () => void;
  onGenerateProxies: (res: ProxyResolutionPreset, quality: ProxyQualityPreset) => void;
  onCancelProxies?: () => void;
  onRecoverProxies?: () => void;
  onGenerateSingleProxy: (mediaId: string) => void;
  onCleanupProxies: () => void;
  proxyStatusText: string | null;
  onConsolidateMedia: () => void;
  onOpenMissingMediaReport: () => void;
  onBatchRelinkFiles?: (files: FileList) => void;
  onBatchRenameMedia?: (mediaIds: string[], prefix: string, suffix: string) => void;
  onDeleteMediaReference: (mediaId: string) => void;
  onUpdateMediaMeta: (mediaId: string, patch: Partial<MediaItem>) => void;
  onCommitProject?: (updater: (prev: ProjectState) => ProjectState) => void;
}

type SortKey = 'name' | 'kind' | 'duration' | 'size' | 'resolution' | 'fps' | 'date' | 'usage';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDateShort(raw?: string | number): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function renderMediaTypeIcon(kind: MediaKind, className = 'w-6 h-6 text-[#737D88]') {
  if (kind === 'audio') return <Music className={className} />;
  if (kind === 'image' || kind === 'graphics' || kind === 'image-sequence') {
    return <ImageIcon className={className} />;
  }
  if (kind === 'model-3d') return <Box className={className} />;
  if (kind === 'subtitle') return <FileText className={className} />;
  return <Film className={className} />;
}

/**
 * WORKSPACE 01 — MEDIA
 * Professional media management, nested bins/collections/smart bins, proxy pipeline,
 * duplicate/path/dependency inspection, safe deletion, batch operations, and Source Monitor.
 */
export const MediaWorkspace = memo(function MediaWorkspace({
  project,
  sourceMedia,
  onSelectSourceMedia,
  onImportFiles,
  onAddMediaToTimeline,
  onSourceInsert,
  onSourceOverwrite,
  onToggleGlobalProxies,
  onGenerateProxies,
  onCancelProxies,
  onRecoverProxies,
  onGenerateSingleProxy,
  onCleanupProxies,
  proxyStatusText,
  onConsolidateMedia,
  onOpenMissingMediaReport,
  onBatchRenameMedia,
  onDeleteMediaReference,
  onUpdateMediaMeta,
  onCommitProject,
}: MediaWorkspaceProps) {
  const layout = project.mediaLibraryLayout;
  const [selectedBin, setSelectedBin] = useState<string>('All Media');
  const [selectedCollection, setSelectedCollection] = useState<string | null>(null);
  const [selectedSmartBinId, setSelectedSmartBinId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<MediaAssetCategory>('All Assets');
  const [smartFilter, setSmartFilter] = useState<'none' | 'favourites' | 'used' | 'unused' | 'missing' | 'duplicates'>('none');
  const [sortBy, setSortBy] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'video' | 'audio' | 'image' | 'graphics' | 'model-3d'>('all');
  const [localViewMode, setLocalViewMode] = useState<MediaViewMode>(layout?.viewMode ?? 'grid');
  const [localThumbSize, setLocalThumbSize] = useState<'sm' | 'md' | 'lg'>(layout?.thumbSize ?? 'md');
  const {
    layout: mediaLayout,
    toggleCollapsed: toggleMediaPanel,
    toggleFloating: toggleMediaFloating,
    resetLayout: resetMediaLayout,
    startResize: startMediaResize,
    resizingAxis: mediaResizingAxis,
  } = useWorkspaceLayout('media');
  const leftWidth = mediaLayout.leftWidth;
  const rightWidth = mediaLayout.rightWidth;
  const leftCollapsed = mediaLayout.leftCollapsed;
  const rightCollapsed = mediaLayout.rightCollapsed;
  const [expandedBins, setExpandedBins] = useState<Set<string>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [isDragOverPool, setIsDragOverPool] = useState(false);
  const [dragOverBin, setDragOverBin] = useState<string | null>(null);
  const [mediaRenderLimit, setMediaRenderLimit] = useState<number>(120);

  const [proxyRes, setProxyRes] = useState<ProxyResolutionPreset>(project.defaultProxyResolution ?? 'half');
  const [proxyQuality, setProxyQuality] = useState<ProxyQualityPreset>(project.defaultProxyQuality ?? 'balanced');

  const [assetMenu, setAssetMenu] = useState<{ x: number; y: number; media: MediaItem } | null>(null);
  const [emptyMenu, setEmptyMenu] = useState<{ x: number; y: number } | null>(null);
  const [binPrompt, setBinPrompt] = useState<{ mode: 'create' | 'rename'; targetPath: string; value: string } | null>(null);
  const [collectionInputOpen, setCollectionInputOpen] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [smartBinCreatorOpen, setSmartBinCreatorOpen] = useState(false);
  const [newSmartBinName, setNewSmartBinName] = useState('');
  const [newSmartBinKind, setNewSmartBinKind] = useState<MediaKind | 'all'>('all');
  const [newSmartBinCodec, setNewSmartBinCodec] = useState('');
  const [newSmartBinTag, setNewSmartBinTag] = useState('');
  const [batchRenameOpen, setBatchRenameOpen] = useState(false);
  const [renamePrefix, setRenamePrefix] = useState('');
  const [renameSuffix, setRenameSuffix] = useState('');
  const [batchTagOpen, setBatchTagOpen] = useState(false);
  const [batchTagValue, setBatchTagValue] = useState('');
  const [deleteConfirmIds, setDeleteConfirmIds] = useState<string[] | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const viewMode: MediaViewMode = layout?.viewMode ?? localViewMode;
  const thumbSize: 'sm' | 'md' | 'lg' = layout?.thumbSize ?? localThumbSize;

  useEffect(() => {
    setMediaRenderLimit(120);
  }, [
    selectedBin,
    selectedCategory,
    selectedCollection,
    selectedSmartBinId,
    smartFilter,
    kindFilter,
    search,
    sortBy,
    sortDir,
    viewMode,
  ]);

  const updateLayout = useCallback(
    (patch: Partial<NonNullable<ProjectState['mediaLibraryLayout']>>) => {
      if (patch.viewMode) setLocalViewMode(patch.viewMode);
      if (patch.thumbSize) setLocalThumbSize(patch.thumbSize);
      if (onCommitProject) {
        onCommitProject((p) => ({
          ...p,
          mediaLibraryLayout: {
            viewMode: p.mediaLibraryLayout?.viewMode ?? localViewMode,
            thumbSize: p.mediaLibraryLayout?.thumbSize ?? localThumbSize,
            leftWidth: p.mediaLibraryLayout?.leftWidth ?? leftWidth,
            rightWidth: p.mediaLibraryLayout?.rightWidth ?? rightWidth,
            ...patch,
          },
        }));
      }
    },
    [leftWidth, localThumbSize, localViewMode, onCommitProject, rightWidth]
  );

  // Sync incremental search index for fast lookup at 1,000+ assets
  const indexedIds = useMemo(() => {
    const matches = mediaLibraryIndex.search(project.media, search);
    return new Set(matches.map((m) => m.id));
  }, [project.media, search]);

  const binTree = useMemo(() => buildBinTree(project), [project]);
  const allBinPaths = useMemo(() => listAllBinPaths(project), [project]);
  const customCollections = useMemo(() => project.customCollections ?? [], [project.customCollections]);
  const smartBins = useMemo<SmartBinRule[]>(() => {
    const custom = project.smartBins ?? [];
    const seen = new Set(DEFAULT_SMART_BINS.map((r) => r.id));
    return [...DEFAULT_SMART_BINS, ...custom.filter((r) => !seen.has(r.id))];
  }, [project.smartBins]);

  const duplicateGroups = useMemo(() => detectDuplicateMedia(project.media), [project.media]);
  const duplicateReasonById = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of duplicateGroups) {
      for (const item of g.items) {
        if (!map.has(item.id)) map.set(item.id, g.reason);
      }
    }
    return map;
  }, [duplicateGroups]);

  const unusedIds = useMemo(() => findUnusedMediaIds(project.media, project.clips), [project.media, project.clips]);
  const dependencyReport = useMemo(() => buildAssetDependencyReport(project), [project]);
  const depByMediaId = useMemo(() => {
    const map = new Map(dependencyReport.entries.map((e) => [e.mediaId, e]));
    return map;
  }, [dependencyReport]);

  const favouriteCount = useMemo(
    () => project.media.reduce((acc, m) => (m.favorite ? acc + 1 : acc), 0),
    [project.media]
  );
  const missingCount = useMemo(
    () => project.media.reduce((acc, m) => (m.missing ? acc + 1 : acc), 0),
    [project.media]
  );
  const missingProxyCount = useMemo(
    () => project.media.reduce((acc, m) => (m.proxyMissing || m.proxyStatus === 'missing' ? acc + 1 : acc), 0),
    [project.media]
  );
  const proxiedCount = useMemo(
    () =>
      project.media.reduce(
        (acc, m) => (m.proxyStatus === 'ready' || (Boolean(m.proxySrc) && !m.proxyMissing) ? acc + 1 : acc),
        0
      ),
    [project.media]
  );

  // Prune stale selections if media is deleted
  useEffect(() => {
    const valid = new Set(project.media.map((m) => m.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [project.media]);

  const activeSmartBin = useMemo(
    () => (selectedSmartBinId ? smartBins.find((s) => s.id === selectedSmartBinId) ?? null : null),
    [selectedSmartBinId, smartBins]
  );

  const filteredMedia = useMemo(() => {
    const hasSearch = search.trim().length > 0;
    const base = activeSmartBin
      ? evaluateSmartBin(project.media, project.clips, activeSmartBin)
      : project.media;

    const list = base.filter((m) => {
      if (hasSearch && !indexedIds.has(m.id)) return false;
      if (selectedBin !== 'All Media' && m.bin !== selectedBin && !m.bin.startsWith(`${selectedBin}/`)) {
        return false;
      }
      if (selectedCollection && !(m.collections ?? []).includes(selectedCollection)) {
        return false;
      }
      if (kindFilter !== 'all') {
        if (kindFilter === 'image') {
          if (m.kind !== 'image' && m.kind !== 'image-sequence') return false;
        } else if (m.kind !== kindFilter) {
          return false;
        }
      }
      if (selectedCategory === 'Video Assets' && m.kind !== 'video') return false;
      if (selectedCategory === 'Image Assets' && m.kind !== 'image' && m.kind !== 'image-sequence') return false;
      if (selectedCategory === 'Audio Assets' && m.kind !== 'audio') return false;
      if (selectedCategory === 'Proxy Media' && !(m.proxyStatus === 'ready' || Boolean(m.proxySrc))) return false;
      if (selectedCategory === 'Graphics' && !(m.kind === 'graphics' || /\.svg$/i.test(m.name))) return false;
      if (smartFilter === 'favourites' && !m.favorite) return false;
      if (smartFilter === 'used' && unusedIds.has(m.id)) return false;
      if (smartFilter === 'unused' && !unusedIds.has(m.id)) return false;
      if (smartFilter === 'missing' && !m.missing) return false;
      if (smartFilter === 'duplicates' && !duplicateReasonById.has(m.id)) return false;
      return true;
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === 'kind') return a.kind.localeCompare(b.kind) * mult;
      if (sortBy === 'duration') return (b.durationFrames - a.durationFrames) * mult;
      if (sortBy === 'size') return ((b.fileSizeBytes ?? 0) - (a.fileSizeBytes ?? 0)) * mult;
      if (sortBy === 'resolution') return (b.width * b.height - a.width * a.height) * mult;
      if (sortBy === 'fps') return (b.fps - a.fps) * mult;
      if (sortBy === 'date') {
        const da = a.importedAt ?? a.lastModified ?? 0;
        const db = b.importedAt ?? b.lastModified ?? 0;
        return (db - da) * mult;
      }
      if (sortBy === 'usage') {
        const ua = depByMediaId.get(a.id)?.totalReferences ?? 0;
        const ub = depByMediaId.get(b.id)?.totalReferences ?? 0;
        return (ub - ua) * mult;
      }
      return a.name.localeCompare(b.name) * mult;
    });
  }, [
    activeSmartBin,
    depByMediaId,
    duplicateReasonById,
    indexedIds,
    kindFilter,
    project.clips,
    project.media,
    search,
    selectedBin,
    selectedCategory,
    selectedCollection,
    smartFilter,
    sortBy,
    sortDir,
    unusedIds,
  ]);

  const visibleMedia = useMemo(
    () => (filteredMedia.length > mediaRenderLimit ? filteredMedia.slice(0, mediaRenderLimit) : filteredMedia),
    [filteredMedia, mediaRenderLimit]
  );

  const handleToggleFavourite = useCallback(
    (id: string) => {
      const target = project.media.find((m) => m.id === id);
      if (!target) return;
      onUpdateMediaMeta(id, { favorite: !target.favorite });
    },
    [onUpdateMediaMeta, project.media]
  );

  const handleToggleSelect = useCallback((id: string, additive: boolean) => {
    setSelectedIds((prev) => {
      const next = additive ? new Set(prev) : new Set<string>();
      if (additive) {
        if (next.has(id)) next.delete(id);
        else next.add(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleSelectAllFiltered = useCallback(() => {
    setSelectedIds(new Set(filteredMedia.map((m) => m.id)));
  }, [filteredMedia]);

  const handleCreateSequenceFromSelected = useCallback(
    (explicitIds?: string[]) => {
      if (!onCommitProject) return;
      const targetSet = new Set(explicitIds && explicitIds.length > 0 ? explicitIds : [...selectedIds]);
      if (targetSet.size === 0) return;
      const orderedItems = [
        ...filteredMedia.filter((m) => targetSet.has(m.id)),
        ...project.media.filter(
          (m) => targetSet.has(m.id) && !filteredMedia.some((fm) => fm.id === m.id)
        ),
      ];
      if (orderedItems.length === 0) return;

      const leadVideo = orderedItems.find((m) => m.kind !== 'audio' && m.width > 0 && m.height > 0);
      const seqName =
        orderedItems.length === 1
          ? `${orderedItems[0].name.replace(/\.[^.]+$/, '')} Seq`
          : `Sequence (${orderedItems.length} Clips)`;

      onCommitProject((p) => {
        const created = createSequenceInProject(p, {
          name: seqName,
          width: leadVideo?.width ?? p.canvas.width,
          height: leadVideo?.height ?? p.canvas.height,
          fps: leadVideo?.fps && leadVideo.fps > 0 ? leadVideo.fps : p.canvas.fps,
        });
        let nextProject = created.project;
        let nextClips: Clip[] = [];
        let videoCursor = 0;
        let audioCursor = 0;

        for (const item of orderedItems) {
          const isAudio = item.kind === 'audio';
          const trackId = isAudio ? 'a1' : 'v1';
          const dur = Math.max(24, item.durationFrames || Math.round((nextProject.canvas.fps || 24) * 4));
          const clipStart = isAudio ? audioCursor : videoCursor;
          const draft: Clip = {
            id: `clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            trackId,
            mediaId: item.id,
            kind: isAudio ? 'audio' : 'video',
            name: item.name.replace(/\.[^.]+$/, ''),
            startFrame: clipStart,
            durationFrames: dur,
            sourceInFrame: 0,
            sourceTotalFrames: Math.max(dur, item.durationFrames || dur),
            transform: createDefaultTransform(),
            blendMode: 'normal',
            grading: createDefaultGrading(),
            effects: [],
            mask: createDefaultMask(),
            keying: createDefaultKeying(),
            transitionIn: createDefaultTransition(),
            transitionOut: createDefaultTransition(),
            audio: createDefaultAudioProps(),
            keyframes: {},
          };
          const placedResult = placeClipWithoutOverlap(nextClips, draft, 'avoid');
          nextClips = placedResult.clips;
          const endFrame = placedResult.placedClip.startFrame + placedResult.placedClip.durationFrames;
          if (isAudio) audioCursor = Math.max(audioCursor, endFrame);
          else videoCursor = Math.max(videoCursor, endFrame);
        }

        const nextDuration = recomputeProjectDuration(nextClips, nextProject.canvas.fps, 0);
        nextProject = {
          ...nextProject,
          clips: nextClips,
          durationFrames: nextDuration,
          updatedAt: Date.now(),
        };
        return ensureProjectSequences(nextProject);
      });
    },
    [filteredMedia, onCommitProject, project.media, selectedIds]
  );

  const handleCreateOrRenameBin = () => {
    if (!binPrompt) return;
    const cleaned = binPrompt.value.trim();
    if (!cleaned) return;
    if (onCommitProject) {
      if (binPrompt.mode === 'create') {
        const fullPath = binPrompt.targetPath ? `${binPrompt.targetPath}/${cleaned}` : cleaned;
        onCommitProject((p) => createBinInProject(p, fullPath));
        setSelectedBin(fullPath);
        if (binPrompt.targetPath) {
          setExpandedBins((prev) => new Set(prev).add(binPrompt.targetPath));
        }
      } else {
        onCommitProject((p) => renameBinInProject(p, binPrompt.targetPath, cleaned));
        if (selectedBin === binPrompt.targetPath) setSelectedBin(cleaned);
      }
    }
    setBinPrompt(null);
  };

  const handleDeleteBin = (binPath: string) => {
    if (!onCommitProject) return;
    onCommitProject((p) => deleteBinInProject(p, binPath));
    if (selectedBin === binPath || selectedBin.startsWith(`${binPath}/`)) {
      setSelectedBin('All Media');
    }
  };

  const handleMoveIdsToBin = (ids: string[], binPath: string) => {
    if (ids.length === 0) return;
    if (onCommitProject) {
      onCommitProject((p) => moveMediaToBinInProject(p, ids, binPath));
    } else {
      for (const id of ids) onUpdateMediaMeta(id, { bin: binPath });
    }
  };

  const handleCreateCollection = () => {
    const name = newCollectionName.trim();
    if (!name || !onCommitProject) return;
    onCommitProject((p) => {
      const existing = p.customCollections ?? [];
      if (existing.includes(name)) return p;
      return { ...p, customCollections: [...existing, name] };
    });
    setSelectedCollection(name);
    setNewCollectionName('');
    setCollectionInputOpen(false);
  };

  const handleCreateSmartBin = () => {
    const name = newSmartBinName.trim();
    if (!name || !onCommitProject) return;
    const rule: SmartBinRule = {
      id: `smart-${Date.now().toString(36)}`,
      name,
      kind: newSmartBinKind,
      codec: newSmartBinCodec.trim() || undefined,
      tag: newSmartBinTag.trim() || undefined,
    };
    onCommitProject((p) => ({ ...p, smartBins: [...(p.smartBins ?? []), rule] }));
    setSelectedSmartBinId(rule.id);
    setSelectedBin('All Media');
    setSelectedCollection(null);
    setSmartFilter('none');
    setNewSmartBinName('');
    setNewSmartBinCodec('');
    setNewSmartBinTag('');
    setSmartBinCreatorOpen(false);
  };

  const requestSafeDelete = (ids: string[]) => {
    if (ids.length === 0) return;
    const anyReferenced = ids.some((id) => !checkMediaDeleteImpact(project, id).safeToDelete);
    if (anyReferenced) {
      setDeleteConfirmIds(ids);
    } else {
      for (const id of ids) onDeleteMediaReference(id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
    }
  };

  const confirmDelete = () => {
    if (!deleteConfirmIds) return;
    for (const id of deleteConfirmIds) onDeleteMediaReference(id);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of deleteConfirmIds) next.delete(id);
      return next;
    });
    setDeleteConfirmIds(null);
  };

  const handleApplyBatchTag = () => {
    const tag = batchTagValue.trim();
    if (!tag) return;
    for (const id of selectedIds) {
      const item = project.media.find((m) => m.id === id);
      if (!item) continue;
      const tags = Array.from(new Set([...(item.tags ?? []), tag]));
      onUpdateMediaMeta(id, { tags });
    }
    setBatchTagValue('');
    setBatchTagOpen(false);
  };

  const handleApplyBatchRename = () => {
    if (selectedIds.size === 0 || !onBatchRenameMedia) return;
    onBatchRenameMedia([...selectedIds], renamePrefix, renameSuffix);
    setRenamePrefix('');
    setRenameSuffix('');
    setBatchRenameOpen(false);
  };

  const handlePoolDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOverPool(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onImportFiles(e.dataTransfer.files);
    }
  };

  const handleBinDrop = (e: React.DragEvent, binPath: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverBin(null);
    const draggedId = e.dataTransfer.getData('application/x-lookout-media');
    if (draggedId) {
      const idsToMove = selectedIds.has(draggedId) ? [...selectedIds] : [draggedId];
      handleMoveIdsToBin(idsToMove, binPath);
    }
  };

  const renderBinNode = (node: BinTreeNode) => {
    const active =
      selectedBin === node.path &&
      selectedCategory === 'All Assets' &&
      smartFilter === 'none' &&
      !selectedCollection &&
      !selectedSmartBinId;
    const expanded = expandedBins.has(node.path);
    const hasChildren = node.children.length > 0;
    const isDropTarget = dragOverBin === node.path;

    return (
      <div key={node.path}>
        <div
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('application/x-lookout-media')) {
              e.preventDefault();
              setDragOverBin(node.path);
            }
          }}
          onDragLeave={() => {
            if (dragOverBin === node.path) setDragOverBin(null);
          }}
          onDrop={(e) => handleBinDrop(e, node.path)}
          style={{ paddingLeft: `${node.depth * 10 + 4}px` }}
          className={`group h-6 pr-1.5 rounded-md text-[10.5px] flex items-center justify-between gap-1 cursor-pointer transition-colors ${
            isDropTarget
              ? 'bg-[#22272F] border border-[#8298B0]/65 text-white'
              : active
              ? 'graphite-btn-active'
              : 'text-[#A2AAB8] hover:text-[#F0F2F5] hover:bg-[#272D34]'
          }`}
          onClick={() => {
            setSelectedBin(node.path);
            setSelectedCategory('All Assets');
            setSelectedCollection(null);
            setSelectedSmartBinId(null);
            setSmartFilter('none');
          }}
        >
          <span className="flex items-center gap-1 min-w-0">
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedBins((prev) => {
                    const next = new Set(prev);
                    if (next.has(node.path)) next.delete(node.path);
                    else next.add(node.path);
                    return next;
                  });
                }}
                className="w-3.5 h-3.5 flex items-center justify-center text-[#737D88] hover:text-white shrink-0"
              >
                {expanded ? <ChevronDown className="w-2.5 h-2.5" /> : <ChevronRight className="w-2.5 h-2.5" />}
              </button>
            ) : (
              <span className="w-3.5 shrink-0" />
            )}
            <Folder className="w-3 h-3 shrink-0 opacity-75" />
            <span className="truncate">{node.name}</span>
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {onCommitProject && (
              <span className="hidden group-hover:flex items-center gap-0.5">
                <button
                  type="button"
                  title="New Subfolder"
                  onClick={(e) => {
                    e.stopPropagation();
                    setBinPrompt({ mode: 'create', targetPath: node.path, value: '' });
                  }}
                  className="p-0.5 text-[#737D88] hover:text-white"
                >
                  <Plus className="w-2.5 h-2.5" />
                </button>
                <button
                  type="button"
                  title="Rename Folder"
                  onClick={(e) => {
                    e.stopPropagation();
                    setBinPrompt({ mode: 'rename', targetPath: node.path, value: node.path });
                  }}
                  className="p-0.5 text-[#737D88] hover:text-white"
                >
                  <Edit3 className="w-2.5 h-2.5" />
                </button>
                <button
                  type="button"
                  title="Delete Folder"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteBin(node.path);
                  }}
                  className="p-0.5 text-[#737D88] hover:text-red-300"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                </button>
              </span>
            )}
            <span className="font-mono tabular-nums text-[9.5px] text-[#737D88]">{node.totalCount}</span>
          </span>
        </div>
        {hasChildren && expanded && node.children.map((child) => renderBinNode(child))}
      </div>
    );
  };

  const gridColsClass =
    thumbSize === 'sm'
      ? 'grid-cols-3 lg:grid-cols-4 xl:grid-cols-6'
      : thumbSize === 'lg'
      ? 'grid-cols-1 lg:grid-cols-2 xl:grid-cols-3'
      : 'grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';

  const sourceDeps = sourceMedia ? depByMediaId.get(sourceMedia.id) : undefined;
  const sourcePathValidation = sourceMedia
    ? validateMediaPath(sourceMedia.originalPath, sourceMedia.src)
    : null;

  const deleteImpactSummary = useMemo(() => {
    if (!deleteConfirmIds) return [];
    return deleteConfirmIds.map((id) => {
      const m = project.media.find((x) => x.id === id);
      return {
        id,
        name: m?.name ?? id,
        impact: checkMediaDeleteImpact(project, id),
      };
    });
  }, [deleteConfirmIds, project]);

  return (
    <div
      data-testid="media-workspace"
      className="animate-workspace-enter flex-1 min-h-0 flex flex-col p-2 gap-2 overflow-hidden"
    >
      <input
        ref={importInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*,.svg,.webp,.srt,.vtt,.cube,.obj,.gltf,.glb,.stl,.fbx,.usd,.usda"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onImportFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onImportFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      <WorkspaceContextBar
        workspace="media"
        leftVisible={!leftCollapsed}
        rightVisible={!rightCollapsed}
        onToggleLeft={() => toggleMediaPanel('left')}
        onToggleRight={() => toggleMediaPanel('right')}
        onResetLayout={resetMediaLayout}
      >
        <span className="text-[10px] font-mono tabular-nums text-[#8B939E] whitespace-nowrap">
          {project.media.length} assets · {proxiedCount} proxies
        </span>
      </WorkspaceContextBar>

      {/* Top Media Pool & Proxy Command Deck */}
      <div className="graphite-panel rounded-xl px-3 py-2 flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="graphite-btn-primary h-7 px-3 text-[11px] flex items-center gap-1.5 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Import Media</span>
          </button>
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            title="Import entire folder tree"
            className="graphite-btn h-7 px-2.5 text-[11px] flex items-center gap-1.5 cursor-pointer"
          >
            <Folder className="w-3.5 h-3.5" />
            <span>Import Folder</span>
          </button>

          <div className="h-4 w-px bg-[#272D34]" />

          <TactileToggle
            label="Use Proxies"
            checked={Boolean(project.useProxies)}
            onChange={() => onToggleGlobalProxies()}
            tooltip="Preview uses proxies; final export always uses full-resolution original media"
          />

          <select
            aria-label="Proxy resolution"
            value={proxyRes}
            onChange={(e) => setProxyRes(e.target.value as ProxyResolutionPreset)}
            className="graphite-well h-7 px-2 text-[10px] font-mono text-[#F0F2F5] cursor-pointer"
          >
            <option value="quarter" className="bg-[#20252B]">1/4 Proxy</option>
            <option value="half" className="bg-[#20252B]">1/2 Proxy</option>
            <option value="540p" className="bg-[#20252B]">540p Proxy</option>
            <option value="720p" className="bg-[#20252B]">720p Proxy</option>
          </select>

          <select
            aria-label="Proxy quality"
            value={proxyQuality}
            onChange={(e) => setProxyQuality(e.target.value as ProxyQualityPreset)}
            className="graphite-well h-7 px-2 text-[10px] font-mono text-[#F0F2F5] cursor-pointer"
          >
            <option value="draft" className="bg-[#20252B]">Draft</option>
            <option value="balanced" className="bg-[#20252B]">Balanced</option>
            <option value="high" className="bg-[#20252B]">High</option>
          </select>

          {onCommitProject && (
            <select
              aria-label="Proxy storage mode"
              value={project.proxyStorageMode ?? 'indexeddb'}
              onChange={(e) =>
                onCommitProject((p) => ({
                  ...p,
                  proxyStorageMode: e.target.value as ProxyStorageMode,
                }))
              }
              title="Proxy cache storage mode"
              className="graphite-well h-7 px-2 text-[10px] font-mono text-[#D7DCE3] cursor-pointer"
            >
              <option value="indexeddb" className="bg-[#20252B]">Cache: IndexedDB</option>
              <option value="filesystem" className="bg-[#20252B]">Cache: Local Path</option>
              <option value="memory" className="bg-[#20252B]">Cache: Memory</option>
            </select>
          )}

          {onCommitProject && (
            <TactileToggle
              label="Auto-Proxy"
              checked={Boolean(project.autoProxyEnabled)}
              onChange={() =>
                onCommitProject((p) => ({ ...p, autoProxyEnabled: !p.autoProxyEnabled }))
              }
              tooltip="Automatically generate proxies in the background when new video or image media is imported"
            />
          )}

          <button
            type="button"
            onClick={() => onGenerateProxies(proxyRes, proxyQuality)}
            disabled={Boolean(proxyStatusText)}
            className="graphite-btn h-7 px-2.5 text-[11px] flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Sparkles className="w-3 h-3 text-[#F0F2F5]" />
            <span>{proxyStatusText || `Generate Proxies (${proxiedCount}/${project.media.length})`}</span>
          </button>

          {proxyStatusText && onCancelProxies && (
            <button
              type="button"
              onClick={onCancelProxies}
              className="graphite-btn h-7 px-2 text-[10px] text-amber-200 border-amber-400/30 cursor-pointer"
            >
              Cancel
            </button>
          )}

          {onRecoverProxies && (missingProxyCount > 0 || proxiedCount > 0) && (
            <button
              type="button"
              onClick={onRecoverProxies}
              title="Audit cached proxies and recover reachable proxy URLs"
              className="graphite-btn h-7 px-2 text-[10px] text-[#D7DCE3] flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{missingProxyCount > 0 ? `Recover (${missingProxyCount})` : 'Audit'}</span>
            </button>
          )}

          {proxiedCount > 0 && (
            <button
              type="button"
              onClick={onCleanupProxies}
              className="graphite-btn h-7 px-2 text-[10px] text-[#B8C0CC] cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {missingCount > 0 && (
            <button
              type="button"
              onClick={onOpenMissingMediaReport}
              className="graphite-btn h-7 px-2.5 text-[11px] text-amber-200 border-amber-400/40 flex items-center gap-1.5 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Relink Missing ({missingCount})</span>
            </button>
          )}
          <button
            type="button"
            onClick={onConsolidateMedia}
            title="Remove media pool assets not referenced on any sequence, multicam angle, or workspace link"
            className="graphite-btn h-7 px-2.5 text-[11px] flex items-center gap-1.5 cursor-pointer"
          >
            <Archive className="w-3 h-3" />
            <span>Consolidate Unused</span>
          </button>
        </div>
      </div>

      {/* Main 3-Column Resizable Media Workstation */}
      <div className="flex-1 min-h-0 flex gap-0 overflow-hidden">
        {/* Left Asset Hierarchy: Nested Bins, Collections, Categories & Smart Bins */}
        {leftCollapsed ? (
          <CollapsedPanelRail
            side="left"
            label="Asset Library"
            onExpand={() => toggleMediaPanel('left')}
            className="rounded-xl mr-1.5"
          />
        ) : (
        <>
        <DockablePanelFrame
          title="Asset Library"
          meta={`${project.media.length}`}
          side="left"
          style={{ width: `${leftWidth}px` }}
          onCollapse={() => toggleMediaPanel('left')}
          headerActions={
            onCommitProject ? (
              <button
                type="button"
                onClick={() => setBinPrompt({ mode: 'create', targetPath: '', value: '' })}
                title="Create Root Folder"
                className="h-5 px-1.5 rounded bg-[#22272F] hover:bg-[#2D3440] border border-[#343B43] text-[9.5px] text-[#E3E7ED] flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>Bin</span>
              </button>
            ) : undefined
          }
          className="shrink-0 rounded-xl h-full min-h-0"
        >
          <div data-testid="media-asset-hierarchy" className="flex-1 min-h-0 flex flex-col overflow-hidden">

          {binPrompt && (
            <div className="p-1.5 border-b border-[#2A3038] bg-[#16191F] flex items-center gap-1">
              <input
                type="text"
                autoFocus
                value={binPrompt.value}
                onChange={(e) => setBinPrompt({ ...binPrompt, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateOrRenameBin();
                  if (e.key === 'Escape') setBinPrompt(null);
                }}
                placeholder={binPrompt.mode === 'create' ? 'Bin name…' : 'New path…'}
                className="graphite-well flex-1 h-6 px-1.5 text-[10px] text-[#F0F2F5] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCreateOrRenameBin}
                className="graphite-btn-active h-6 px-2 text-[9.5px] cursor-pointer"
              >
                OK
              </button>
              <button
                type="button"
                onClick={() => setBinPrompt(null)}
                className="w-5 h-5 flex items-center justify-center text-[#737D88] hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-1.5 space-y-2">
            {/* Nested Bins */}
            <div className="space-y-0.5">
              <div className="px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#737D88]">
                Bins & Folders
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedBin('All Media');
                  setSelectedCategory('All Assets');
                  setSelectedCollection(null);
                  setSelectedSmartBinId(null);
                  setSmartFilter('none');
                }}
                className={`w-full h-6 px-2 rounded-md text-[10.5px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  selectedBin === 'All Media' &&
                  selectedCategory === 'All Assets' &&
                  smartFilter === 'none' &&
                  !selectedCollection &&
                  !selectedSmartBinId
                    ? 'graphite-btn-active'
                    : 'text-[#A2AAB8] hover:text-[#F0F2F5] hover:bg-[#272D34]'
                }`}
              >
                <span className="flex items-center gap-1.5 truncate">
                  <HardDrive className="w-3 h-3 shrink-0 opacity-75" />
                  <span className="truncate">All Media</span>
                </span>
                <span className="font-mono tabular-nums text-[9.5px] text-[#737D88]">{project.media.length}</span>
              </button>
              {binTree.map((node) => renderBinNode(node))}
            </div>

            {/* Manual Collections */}
            <div className="space-y-0.5 pt-1 border-t border-[#252A31]">
              <div className="px-2 py-0.5 flex items-center justify-between">
                <span className="text-[9px] font-semibold uppercase tracking-wider text-[#737D88]">
                  Collections
                </span>
                {onCommitProject && (
                  <button
                    type="button"
                    onClick={() => setCollectionInputOpen((v) => !v)}
                    className="text-[#737D88] hover:text-white cursor-pointer"
                    title="New Collection"
                  >
                    <Plus className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
              {collectionInputOpen && (
                <div className="px-1 flex gap-1 pb-1">
                  <input
                    type="text"
                    value={newCollectionName}
                    onChange={(e) => setNewCollectionName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCreateCollection();
                      if (e.key === 'Escape') setCollectionInputOpen(false);
                    }}
                    placeholder="Collection…"
                    className="graphite-well flex-1 h-5 px-1.5 text-[10px] text-[#F0F2F5] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleCreateCollection}
                    className="graphite-btn-active h-5 px-1.5 text-[9px] cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              )}
              {customCollections.length === 0 ? (
                <div className="px-2 text-[9.5px] text-[#5E6674]">No collections yet</div>
              ) : (
                customCollections.map((col) => {
                  const count = project.media.filter((m) => (m.collections ?? []).includes(col)).length;
                  const active = selectedCollection === col;
                  return (
                    <button
                      key={col}
                      type="button"
                      onClick={() => {
                        setSelectedCollection(active ? null : col);
                        setSelectedBin('All Media');
                        setSelectedCategory('All Assets');
                        setSelectedSmartBinId(null);
                        setSmartFilter('none');
                      }}
                      className={`w-full h-6 px-2 rounded-md text-[10.5px] flex items-center justify-between gap-2 cursor-pointer ${
                        active ? 'graphite-btn-active' : 'text-[#A2AAB8] hover:text-[#F0F2F5] hover:bg-[#272D34]'
                      }`}
                    >
                      <span className="truncate">{col}</span>
                      <span className="font-mono text-[9.5px] text-[#737D88]">{count}</span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Structured Asset Categories */}
            <div className="space-y-0.5 pt-1 border-t border-[#252A31]">
              <div className="px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#737D88]">
                Asset Types
              </div>
              {MEDIA_ASSET_CATEGORIES.map((cat) => {
                const active = selectedCategory === cat;
                const slug = cat.toLowerCase().replace(/\s+/g, '-');
                return (
                  <button
                    key={cat}
                    type="button"
                    data-testid={`media-cat-${slug}`}
                    onClick={() => {
                      setSelectedCategory(cat);
                      setSelectedBin('All Media');
                      setSelectedCollection(null);
                      setSelectedSmartBinId(null);
                      setSmartFilter('none');
                    }}
                    className={`w-full h-6 px-2 rounded-md text-[10.5px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      active ? 'graphite-btn-active' : 'text-[#A2AAB8] hover:text-[#F0F2F5] hover:bg-[#272D34]'
                    }`}
                  >
                    <span className="truncate">{cat}</span>
                  </button>
                );
              })}
            </div>

            {/* Quick Smart Collections */}
            <div className="space-y-0.5 pt-1 border-t border-[#252A31]">
              <div className="px-2 py-0.5 flex items-center justify-between">
                <span className="text-[9px] font-semibold uppercase tracking-wider text-[#737D88]">
                  Smart Collections
                </span>
                {onCommitProject && (
                  <button
                    type="button"
                    onClick={() => setSmartBinCreatorOpen((v) => !v)}
                    className="text-[#737D88] hover:text-white cursor-pointer"
                    title="New Smart Bin"
                  >
                    <Plus className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>

              {smartBinCreatorOpen && (
                <div className="p-1.5 rounded bg-[#16191F] border border-[#2C333D] space-y-1">
                  <input
                    type="text"
                    value={newSmartBinName}
                    onChange={(e) => setNewSmartBinName(e.target.value)}
                    placeholder="Rule name…"
                    className="graphite-well w-full h-5 px-1.5 text-[10px] text-[#F0F2F5]"
                  />
                  <div className="flex gap-1">
                    <select
                      value={newSmartBinKind}
                      onChange={(e) => setNewSmartBinKind(e.target.value as MediaKind | 'all')}
                      className="graphite-well flex-1 h-5 px-1 text-[9.5px] text-[#D7DCE3]"
                    >
                      <option value="all" className="bg-[#20252B]">Any Type</option>
                      <option value="video" className="bg-[#20252B]">Video</option>
                      <option value="audio" className="bg-[#20252B]">Audio</option>
                      <option value="image" className="bg-[#20252B]">Image</option>
                      <option value="graphics" className="bg-[#20252B]">Graphics</option>
                      <option value="model-3d" className="bg-[#20252B]">3D Assets</option>
                    </select>
                    <input
                      type="text"
                      value={newSmartBinCodec}
                      onChange={(e) => setNewSmartBinCodec(e.target.value)}
                      placeholder="Codec"
                      className="graphite-well w-16 h-5 px-1 text-[9.5px] text-[#F0F2F5]"
                    />
                  </div>
                  <div className="flex gap-1">
                    <input
                      type="text"
                      value={newSmartBinTag}
                      onChange={(e) => setNewSmartBinTag(e.target.value)}
                      placeholder="Tag filter"
                      className="graphite-well flex-1 h-5 px-1.5 text-[9.5px] text-[#F0F2F5]"
                    />
                    <button
                      type="button"
                      onClick={handleCreateSmartBin}
                      className="graphite-btn-active h-5 px-2 text-[9px] cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

              {(
                [
                  ['favourites', 'Favourites', favouriteCount],
                  ['used', 'Used in Project', project.media.length - unusedIds.size],
                  ['unused', 'Unused Assets', unusedIds.size],
                  ['missing', 'Missing Offline', missingCount],
                  ['duplicates', 'Duplicate Assets', duplicateReasonById.size],
                ] as const
              ).map(([id, label, count]) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`media-smart-${id}`}
                  onClick={() => {
                    setSmartFilter(smartFilter === id ? 'none' : id);
                    setSelectedCategory('All Assets');
                    setSelectedBin('All Media');
                    setSelectedCollection(null);
                    setSelectedSmartBinId(null);
                  }}
                  className={`w-full h-6 px-2 rounded-md text-[10.5px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    smartFilter === id
                      ? 'graphite-btn-active'
                      : 'text-[#A2AAB8] hover:text-[#F0F2F5] hover:bg-[#272D34]'
                  }`}
                >
                  <span className="truncate">{label}</span>
                  <span className="font-mono text-[9.5px] text-[#737D88]">{count}</span>
                </button>
              ))}

              {smartBins.map((rule) => {
                const active = selectedSmartBinId === rule.id;
                const count = evaluateSmartBin(project.media, project.clips, rule).length;
                return (
                  <button
                    key={rule.id}
                    type="button"
                    onClick={() => {
                      setSelectedSmartBinId(active ? null : rule.id);
                      setSelectedBin('All Media');
                      setSelectedCollection(null);
                      setSelectedCategory('All Assets');
                      setSmartFilter('none');
                    }}
                    className={`w-full h-6 px-2 rounded-md text-[10px] flex items-center justify-between gap-2 cursor-pointer ${
                      active ? 'graphite-btn-active' : 'text-[#8F98A8] hover:text-[#F0F2F5] hover:bg-[#272D34]'
                    }`}
                  >
                    <span className="truncate">{rule.name}</span>
                    <span className="font-mono text-[9px] text-[#737D88]">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-2 border-t border-[#303740] text-[10px] text-[#737D88] font-mono tabular-nums space-y-0.5">
            <div>Clips: {project.clips.length} · Dupes: {duplicateGroups.length}</div>
            <div>Offline: {missingCount} · Proxies: {proxiedCount}</div>
          </div>
          </div>
        </DockablePanelFrame>

        <PanelResizeDivider
          orientation="vertical"
          label="Resize asset library panel"
          resizing={mediaResizingAxis === 'left'}
          onPointerDown={(e) => startMediaResize('left', e)}
          onDoubleClick={() => toggleMediaPanel('left')}
        />
        </>
        )}

        {/* Center Media Asset Pool */}
        <section
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setIsDragOverPool(true);
            }
          }}
          onDragLeave={() => setIsDragOverPool(false)}
          onDrop={handlePoolDrop}
          className={`flex-1 min-w-0 graphite-panel rounded-xl flex flex-col overflow-hidden transition-colors ${
            isDragOverPool ? 'border-[#8298B0]/80 bg-[#1B1F25]' : ''
          }`}
        >
          <div className="graphite-header h-9 px-2.5 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 flex-1 min-w-0">
              <div className="graphite-well h-6 px-2 flex items-center gap-1.5 flex-1 max-w-[220px]">
                <Search className="w-3 h-3 text-[#737D88] shrink-0" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, tag, codec…"
                  className="bg-transparent text-[11px] text-[#F0F2F5] placeholder:text-[#68707E] focus:outline-none w-full"
                />
              </div>
              {(['all', 'video', 'audio', 'image', 'graphics', 'model-3d'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKindFilter(k)}
                  className={`h-6 px-1.5 rounded text-[9.5px] capitalize cursor-pointer ${
                    kindFilter === k ? 'graphite-btn-active' : 'graphite-btn'
                  }`}
                >
                  {k === 'model-3d' ? '3D' : k}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <select
                aria-label="Sort media"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="graphite-well h-6 px-1.5 text-[10px] text-[#D7DCE3]"
              >
                <option value="name" className="bg-[#1B1F25]">Sort: Name</option>
                <option value="kind" className="bg-[#1B1F25]">Sort: Type</option>
                <option value="duration" className="bg-[#1B1F25]">Sort: Duration</option>
                <option value="size" className="bg-[#1B1F25]">Sort: Size</option>
                <option value="resolution" className="bg-[#1B1F25]">Sort: Res</option>
                <option value="fps" className="bg-[#1B1F25]">Sort: FPS</option>
                <option value="date" className="bg-[#1B1F25]">Sort: Date</option>
                <option value="usage" className="bg-[#1B1F25]">Sort: Usage</option>
              </select>
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                title="Toggle sort direction"
                className="graphite-btn h-6 px-1.5 text-[9.5px] font-mono cursor-pointer"
              >
                {sortDir === 'asc' ? 'ASC' : 'DESC'}
              </button>

              {(viewMode === 'grid' || viewMode === 'thumbnail') && (
                <select
                  aria-label="Thumbnail size"
                  value={thumbSize}
                  onChange={(e) => updateLayout({ thumbSize: e.target.value as 'sm' | 'md' | 'lg' })}
                  className="graphite-well h-6 px-1 text-[9.5px] text-[#D7DCE3]"
                >
                  <option value="sm" className="bg-[#1B1F25]">S</option>
                  <option value="md" className="bg-[#1B1F25]">M</option>
                  <option value="lg" className="bg-[#1B1F25]">L</option>
                </select>
              )}

              {(
                [
                  ['grid', LayoutGrid, 'Grid View'],
                  ['thumbnail', ImageIcon, 'Thumbnail View'],
                  ['filmstrip', GalleryHorizontal, 'Filmstrip View'],
                  ['list', List, 'List View'],
                  ['metadata', Table2, 'Metadata Table View'],
                ] as const
              ).map(([mode, Icon, label]) => (
                <button
                  key={mode}
                  type="button"
                  title={label}
                  onClick={() => updateLayout({ viewMode: mode })}
                  className={`h-6 w-6 rounded flex items-center justify-center cursor-pointer ${
                    viewMode === mode ? 'graphite-btn-active' : 'graphite-btn'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                </button>
              ))}
            </div>
          </div>

          {/* Batch Selection Toolbar */}
          {selectedIds.size > 0 && (
            <div className="px-2.5 py-1.5 bg-[#1B2028] border-b border-[#2F3742] flex items-center justify-between gap-2 flex-wrap text-[10px]">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[#F0F2F5]">{selectedIds.size} selected</span>
                <button
                  type="button"
                  onClick={handleSelectAllFiltered}
                  className="graphite-btn h-5 px-2 text-[9.5px] cursor-pointer"
                >
                  Select All ({filteredMedia.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-[#AAB1BA] hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                <select
                  aria-label="Move selected to bin"
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) {
                      handleMoveIdsToBin([...selectedIds], e.target.value);
                      e.target.value = '';
                    }
                  }}
                  className="graphite-well h-5 px-1.5 text-[9.5px] text-[#D7DCE3]"
                >
                  <option value="" className="bg-[#20252B]">Move to Bin…</option>
                  {allBinPaths.map((b) => (
                    <option key={b} value={b} className="bg-[#20252B]">{b}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setBatchTagOpen((v) => !v)}
                  className="graphite-btn h-5 px-2 text-[9.5px] flex items-center gap-1 cursor-pointer"
                >
                  <Tag className="w-2.5 h-2.5" />
                  <span>Tag</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    for (const id of selectedIds) onUpdateMediaMeta(id, { favorite: true });
                  }}
                  className="graphite-btn h-5 px-2 text-[9.5px] flex items-center gap-1 cursor-pointer"
                >
                  <Star className="w-2.5 h-2.5" />
                  <span>Favourite</span>
                </button>
                {onBatchRenameMedia && (
                  <button
                    type="button"
                    onClick={() => setBatchRenameOpen((v) => !v)}
                    className="graphite-btn h-5 px-2 text-[9.5px] cursor-pointer"
                  >
                    Rename
                  </button>
                )}
                {onCommitProject && (
                  <button
                    type="button"
                    onClick={() => handleCreateSequenceFromSelected()}
                    title="Create a new timeline sequence from the selected assets"
                    className="graphite-btn-active h-5 px-2 text-[9.5px] flex items-center gap-1 cursor-pointer"
                  >
                    <Film className="w-2.5 h-2.5" />
                    <span>New Sequence ({selectedIds.size})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onGenerateProxies(proxyRes, proxyQuality)}
                  className="graphite-btn h-5 px-2 text-[9.5px] cursor-pointer"
                >
                  Proxies
                </button>
                <button
                  type="button"
                  onClick={() => requestSafeDelete([...selectedIds])}
                  className="graphite-btn h-5 px-2 text-[9.5px] text-red-300 border-red-400/30 cursor-pointer"
                >
                  Delete
                </button>
              </div>
            </div>
          )}

          {batchTagOpen && selectedIds.size > 0 && (
            <div className="px-2.5 py-1.5 bg-[#161A21] border-b border-[#2F3742] flex items-center gap-2 text-[10px]">
              <input
                type="text"
                value={batchTagValue}
                onChange={(e) => setBatchTagValue(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleApplyBatchTag()}
                placeholder="Add tag to selected assets…"
                className="graphite-well h-6 px-2 text-[10px] text-[#F0F2F5] flex-1 max-w-[240px]"
              />
              <button type="button" onClick={handleApplyBatchTag} className="graphite-btn-active h-6 px-2.5 text-[10px] cursor-pointer">
                Apply Tag
              </button>
              <button type="button" onClick={() => setBatchTagOpen(false)} className="text-[#737D88] hover:text-white cursor-pointer">
                Cancel
              </button>
            </div>
          )}

          {batchRenameOpen && selectedIds.size > 0 && (
            <div className="px-2.5 py-1.5 bg-[#161A21] border-b border-[#2F3742] flex items-center gap-2 text-[10px]">
              <input
                type="text"
                value={renamePrefix}
                onChange={(e) => setRenamePrefix(e.target.value)}
                placeholder="Prefix (e.g. A001_)"
                className="graphite-well h-6 px-2 text-[10px] text-[#F0F2F5] w-36"
              />
              <input
                type="text"
                value={renameSuffix}
                onChange={(e) => setRenameSuffix(e.target.value)}
                placeholder="Suffix (e.g. _v2)"
                className="graphite-well h-6 px-2 text-[10px] text-[#F0F2F5] w-36"
              />
              <button type="button" onClick={handleApplyBatchRename} className="graphite-btn-active h-6 px-2.5 text-[10px] cursor-pointer">
                Rename {selectedIds.size}
              </button>
              <button type="button" onClick={() => setBatchRenameOpen(false)} className="text-[#737D88] hover:text-white cursor-pointer">
                Cancel
              </button>
            </div>
          )}

          <div
            onContextMenu={(e) => {
              e.preventDefault();
              setAssetMenu(null);
              setEmptyMenu({ x: e.clientX, y: e.clientY });
            }}
            className="flex-1 overflow-y-auto p-2.5"
          >
            {filteredMedia.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-[#737D88]">
                <HardDrive className="w-6 h-6 text-[#5E6674]" />
                <p className="text-xs text-[#B8C0CC]">
                  {isDragOverPool
                    ? 'Drop media files to import into the library'
                    : 'No media assets match the current filter.'}
                </p>
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="graphite-btn h-7 px-3 text-[11px] cursor-pointer"
                >
                  Import Footage, Audio, Graphics or 3D
                </button>
              </div>
            ) : viewMode === 'filmstrip' ? (
              <div className="space-y-2">
                {visibleMedia.map((m) => {
                  const selected = sourceMedia?.id === m.id;
                  const checked = selectedIds.has(m.id);
                  const stripFrames = m.filmstripUrls ?? [];
                  return (
                    <div
                      key={m.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-lookout-media', m.id);
                        e.dataTransfer.effectAllowed = 'copyMove';
                      }}
                      onClick={(e) => {
                        onSelectSourceMedia(m.id);
                        if (e.metaKey || e.ctrlKey || e.shiftKey) {
                          handleToggleSelect(m.id, true);
                        }
                      }}
                      onDoubleClick={() => onAddMediaToTimeline(m)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectSourceMedia(m.id);
                        setEmptyMenu(null);
                        setAssetMenu({ x: e.clientX, y: e.clientY, media: m });
                      }}
                      className={`rounded-lg border p-2 cursor-pointer transition-colors space-y-1.5 ${
                        checked
                          ? 'bg-[#22272F] border-[#8298B0]/65'
                          : selected
                          ? 'bg-[#272D34] border-white/50'
                          : 'bg-[#15181D] border-[#303740] hover:border-[#8298B0]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-medium text-[#F0F2F5] truncate">{m.name}</span>
                          {m.startTimecode && (
                            <span className="font-mono text-[9px] text-[#737D88] shrink-0">{m.startTimecode}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-mono tabular-nums text-[9.5px] text-[#AAB1BA]">
                            {framesToTimecode(m.durationFrames, m.fps || 30)}
                          </span>
                          {m.kind === 'video' && m.src && (
                            <button
                              type="button"
                              onClick={async (e) => {
                                e.stopPropagation();
                                const urls = await generateFilmstripThumbnails(m.src, 8, 96);
                                if (urls.length > 0) {
                                  onUpdateMediaMeta(m.id, { filmstripUrls: urls });
                                }
                              }}
                              className="graphite-btn h-5 px-1.5 text-[9px] cursor-pointer"
                            >
                              {stripFrames.length > 0 ? 'Refresh Strip' : 'Generate Strip'}
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="h-12 rounded bg-[#0B0D11] border border-[#242931] overflow-hidden flex items-stretch">
                        {stripFrames.length > 0 ? (
                          stripFrames.map((url, idx) => (
                            <img
                              key={idx}
                              src={url}
                              alt={`${m.name} frame ${idx + 1}`}
                              className="h-full flex-1 object-cover border-r border-black/40 last:border-r-0 min-w-0"
                              loading="lazy"
                            />
                          ))
                        ) : m.thumbnailUrl ? (
                          <div className="flex items-center gap-2 px-2 w-full">
                            <img
                              src={m.thumbnailUrl}
                              alt={m.name}
                              className="h-full w-20 object-cover shrink-0"
                              loading="lazy"
                            />
                            <span className="text-[9.5px] text-[#737D88] font-mono">
                              {m.kind === 'video'
                                ? 'No filmstrip cached — click Generate Strip to extract decoded frames'
                                : `${m.width > 0 ? `${m.width}×${m.height}` : m.kind.toUpperCase()} asset`}
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 px-2 w-full text-[#737D88] text-[9.5px] font-mono">
                            {renderMediaTypeIcon(m.kind)}
                            <span>{m.kind.toUpperCase()} · {m.codec || 'Unprobed'}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : viewMode === 'grid' || viewMode === 'thumbnail' ? (
              <div className={`grid ${gridColsClass} gap-2`}>
                {visibleMedia.map((m) => {
                  const selected = sourceMedia?.id === m.id;
                  const checked = selectedIds.has(m.id);
                  const usageCount = depByMediaId.get(m.id)?.totalReferences ?? 0;
                  const dupReason = duplicateReasonById.get(m.id);
                  return (
                    <div
                      key={m.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-lookout-media', m.id);
                        e.dataTransfer.effectAllowed = 'copyMove';
                      }}
                      onClick={(e) => {
                        onSelectSourceMedia(m.id);
                        if (e.metaKey || e.ctrlKey || e.shiftKey) {
                          handleToggleSelect(m.id, true);
                        }
                      }}
                      onDoubleClick={() => onAddMediaToTimeline(m)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectSourceMedia(m.id);
                        setEmptyMenu(null);
                        setAssetMenu({ x: e.clientX, y: e.clientY, media: m });
                      }}
                      className={`rounded-lg border overflow-hidden cursor-pointer transition-colors ${
                        checked
                          ? 'bg-[#22272F] border-[#8298B0]/65'
                          : selected
                          ? 'bg-[#272D34] border-white/50'
                          : 'bg-[#15181D] border-[#303740] hover:border-[#8298B0]'
                      }`}
                    >
                      <div className="aspect-video bg-[#0B0D11] relative flex items-center justify-center overflow-hidden">
                        {m.thumbnailUrl ? (
                          <img
                            src={m.thumbnailUrl}
                            alt={m.name}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          renderMediaTypeIcon(m.kind)
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleSelect(m.id, true);
                          }}
                          title="Select asset"
                          className="absolute top-1 left-1 w-4 h-4 rounded bg-black/70 flex items-center justify-center text-[#D7DCE3] hover:text-white cursor-pointer"
                        >
                          {checked ? <CheckSquare className="w-3 h-3 text-[#8298B0]" /> : <Square className="w-3 h-3 opacity-60" />}
                        </button>
                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 font-mono tabular-nums text-[9px] text-[#F0F2F5]">
                          {framesToTimecode(m.durationFrames, m.fps || 30)}
                        </span>
                        {m.missing ? (
                          <span className="absolute top-1 right-1 px-1 py-0.5 rounded bg-amber-600/90 font-mono text-[8px] text-white">
                            OFFLINE
                          </span>
                        ) : m.proxyMissing || m.proxyStatus === 'missing' ? (
                          <span className="absolute top-1 right-1 px-1 py-0.5 rounded bg-amber-500/80 font-mono text-[8px] text-black">
                            NO PROXY
                          </span>
                        ) : m.proxyStatus === 'ready' || Boolean(m.proxySrc) ? (
                          <span className="absolute top-1 right-1 px-1 py-0.5 rounded bg-black/80 border border-white/30 font-mono text-[8px] text-[#F0F2F5]">
                            PROXY
                          </span>
                        ) : usageCount > 0 ? (
                          <span
                            title={`Referenced ${usageCount} time(s)`}
                            className="absolute top-1 right-1 px-1 py-0.5 rounded bg-black/75 border border-[#303740] font-mono text-[8px] text-[#AAB1BA]"
                          >
                            {usageCount}×
                          </span>
                        ) : null}
                      </div>

                      {viewMode === 'thumbnail' ? (
                        <div className="px-2 py-1 flex items-center justify-between gap-1">
                          <span className="text-[10.5px] font-medium text-[#F0F2F5] truncate">{m.name}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleFavourite(m.id);
                            }}
                            className={`shrink-0 cursor-pointer ${m.favorite ? 'text-[#F5D061]' : 'text-[#5E6674] hover:text-white'}`}
                          >
                            <Star className={`w-3 h-3 ${m.favorite ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      ) : (
                        <div className="p-2 space-y-1">
                          <div className="text-[11px] font-medium text-[#F0F2F5] truncate">{m.name}</div>
                          <div className="flex items-center justify-between text-[9px] font-mono tabular-nums text-[#737D88]">
                            <span>{m.width > 0 ? `${m.width}×${m.height}` : m.codec || m.kind}</span>
                            <span>{m.kind === 'audio' ? `${m.sampleRate ?? 48000}Hz` : `${m.fps} fps`}</span>
                          </div>
                          <div className="flex items-center justify-between pt-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onAddMediaToTimeline(m);
                              }}
                              className="graphite-btn h-5 px-2 text-[9px] flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-2.5 h-2.5" />
                              <span>Append</span>
                            </button>
                            <div className="flex items-center gap-0.5">
                              {dupReason && (
                                <span
                                  title={`Duplicate: ${dupReason}`}
                                  className="px-1 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[8px] font-mono"
                                >
                                  DUP
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleFavourite(m.id);
                                }}
                                title={m.favorite ? 'Remove Favourite' : 'Mark Favourite'}
                                className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                                  m.favorite ? 'text-[#F5D061]' : 'text-[#737D88] hover:text-white'
                                }`}
                              >
                                <Star className={`w-3 h-3 ${m.favorite ? 'fill-current' : ''}`} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  requestSafeDelete([m.id]);
                                }}
                                title="Remove from project"
                                className="w-5 h-5 rounded flex items-center justify-center text-[#737D88] hover:text-red-300 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[10.5px]">
                  <thead>
                    <tr className="border-b border-[#303740] text-[9.5px] uppercase tracking-wider text-[#737D88]">
                      <th className="py-1.5 px-1.5 w-6" />
                      <th className="py-1.5 px-2">Name</th>
                      <th className="py-1.5 px-2">Bin</th>
                      <th className="py-1.5 px-2">Res</th>
                      {viewMode === 'metadata' && <th className="py-1.5 px-2">Aspect</th>}
                      <th className="py-1.5 px-2">FPS</th>
                      <th className="py-1.5 px-2">Duration</th>
                      <th className="py-1.5 px-2">Codec</th>
                      {viewMode === 'metadata' && (
                        <>
                          <th className="py-1.5 px-2">Container</th>
                          <th className="py-1.5 px-2">Bitrate</th>
                          <th className="py-1.5 px-2">Colour</th>
                          <th className="py-1.5 px-2">Audio</th>
                          <th className="py-1.5 px-2">Size</th>
                          <th className="py-1.5 px-2">Use</th>
                          <th className="py-1.5 px-2">Status</th>
                        </>
                      )}
                      <th className="py-1.5 px-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleMedia.map((m) => {
                      const checked = selectedIds.has(m.id);
                      const usage = depByMediaId.get(m.id)?.totalReferences ?? 0;
                      return (
                        <tr
                          key={m.id}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData('application/x-lookout-media', m.id);
                          }}
                          onClick={(e) => {
                            onSelectSourceMedia(m.id);
                            if (e.metaKey || e.ctrlKey || e.shiftKey) {
                              handleToggleSelect(m.id, true);
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            onSelectSourceMedia(m.id);
                            setAssetMenu({ x: e.clientX, y: e.clientY, media: m });
                          }}
                          className={`border-b border-white/[0.04] cursor-pointer ${
                            checked
                              ? 'bg-[#22272F]'
                              : sourceMedia?.id === m.id
                              ? 'bg-[#202328]'
                              : 'hover:bg-[#20252B]'
                          }`}
                        >
                          <td className="py-1.5 px-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleSelect(m.id, true);
                              }}
                              className="cursor-pointer text-[#737D88] hover:text-white"
                            >
                              {checked ? <CheckSquare className="w-3 h-3 text-[#8298B0]" /> : <Square className="w-3 h-3" />}
                            </button>
                          </td>
                          <td className="py-1.5 px-2 font-medium text-[#F0F2F5] max-w-[180px] truncate">{m.name}</td>
                          <td className="py-1.5 px-2 text-[#AAB1BA] max-w-[120px] truncate">{m.bin}</td>
                          <td className="py-1.5 px-2 font-mono tabular-nums text-[#AAB1BA]">
                            {m.width > 0 ? `${m.width}×${m.height}` : m.kind.toUpperCase()}
                          </td>
                          {viewMode === 'metadata' && (
                            <td className="py-1.5 px-2 font-mono text-[#AAB1BA]">{m.aspectRatio || '—'}</td>
                          )}
                          <td className="py-1.5 px-2 font-mono tabular-nums text-[#AAB1BA]">{m.fps}</td>
                          <td className="py-1.5 px-2 font-mono tabular-nums text-[#AAB1BA]">
                            {framesToTimecode(m.durationFrames, m.fps || 30)}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-[#AAB1BA]">{m.codec || '—'}</td>
                          {viewMode === 'metadata' && (
                            <>
                              <td className="py-1.5 px-2 font-mono text-[#AAB1BA]">{m.container || '—'}</td>
                              <td className="py-1.5 px-2 font-mono tabular-nums text-[#AAB1BA]">
                                {m.bitrateKbps ? `${m.bitrateKbps} kbps` : '—'}
                              </td>
                              <td className="py-1.5 px-2 text-[#AAB1BA] truncate max-w-[90px]">{m.colorSpace || '—'}</td>
                              <td className="py-1.5 px-2 font-mono text-[#AAB1BA] whitespace-nowrap">
                                {m.channels || m.sampleRate
                                  ? `${m.channels ?? '?'}ch/${m.sampleRate ? `${Math.round(m.sampleRate / 1000)}k` : '?'}${m.audioBitDepth ? `/${m.audioBitDepth}b` : ''}`
                                  : '—'}
                              </td>
                              <td className="py-1.5 px-2 font-mono tabular-nums text-[#AAB1BA] whitespace-nowrap">
                                {formatBytes(m.fileSizeBytes)}
                              </td>
                              <td className="py-1.5 px-2 font-mono text-[#AAB1BA]">{usage}</td>
                              <td className="py-1.5 px-2 font-mono">
                                {m.missing ? (
                                  <span className="text-amber-300">OFFLINE</span>
                                ) : m.proxyMissing || m.proxyStatus === 'missing' ? (
                                  <span className="text-amber-200">NO PROXY</span>
                                ) : m.proxyStatus === 'ready' || m.proxySrc ? (
                                  <span className="text-emerald-300">PROXY</span>
                                ) : (
                                  <span className="text-[#8F98A8]">ONLINE</span>
                                )}
                              </td>
                            </>
                          )}
                          <td className="py-1.5 px-2 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onAddMediaToTimeline(m);
                              }}
                              className="graphite-btn h-5 px-2 text-[9.5px] cursor-pointer"
                            >
                              Add
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {filteredMedia.length > visibleMedia.length && (
              <div className="mt-3 px-2.5 py-2 rounded-lg bg-[#16191D] border border-[#262A31] flex items-center justify-between gap-2 text-[10px]">
                <span className="font-mono tabular-nums text-[#8B939E]">
                  Showing {visibleMedia.length} of {filteredMedia.length} assets
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMediaRenderLimit((n) => n + 120)}
                    className="graphite-btn h-6 px-2 text-[10px] cursor-pointer"
                  >
                    Show +120
                  </button>
                  <button
                    type="button"
                    onClick={() => setMediaRenderLimit(filteredMedia.length)}
                    className="graphite-btn-active h-6 px-2 text-[10px] cursor-pointer"
                  >
                    Show all ({filteredMedia.length})
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right Resize Handle & Column: Source Monitor + Detailed Metadata & Dependency Inspector */}
        {(() => {
          const rightInspectorBody = (
            <div className="flex-1 min-h-0 flex flex-col gap-2 p-2 overflow-hidden">
              <div className="flex-1 min-h-[210px]">
                <SourceMonitor
                  media={sourceMedia}
                  onInsertEdit={onSourceInsert}
                  onOverwriteEdit={onSourceOverwrite}
                  onClose={() => undefined}
                />
              </div>

              <section className="graphite-panel rounded-lg p-3 space-y-2 shrink-0 max-h-[52%] overflow-y-auto">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#F0F2F5] flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#F0F2F5]" />
                    Asset Metadata
                  </span>
                  <div className="flex items-center gap-1">
                    {sourceMedia && onCommitProject && (
                      <button
                        type="button"
                        onClick={() => onCommitProject((p) => copyMediaReferenceInProject(p, sourceMedia.id).project)}
                        title="Copy media reference in pool"
                        className="graphite-btn h-6 px-2 text-[10px] cursor-pointer"
                      >
                        Copy Ref
                      </button>
                    )}
                    {sourceMedia && (sourceMedia.kind === 'video' || sourceMedia.kind === 'image' || sourceMedia.kind === 'graphics') && (
                      <button
                        type="button"
                        onClick={() => onGenerateSingleProxy(sourceMedia.id)}
                        className="graphite-btn h-6 px-2 text-[10px] cursor-pointer"
                      >
                        {sourceMedia.proxyStatus === 'ready' && !sourceMedia.proxyMissing ? 'Rebuild Proxy' : 'Create Proxy'}
                      </button>
                    )}
                  </div>
                </div>

            {sourceMedia ? (
              <div className="space-y-1.5 text-[11px]">
                {sourcePathValidation && (!sourcePathValidation.valid || sourcePathValidation.isExternalDrive) && (
                  <div className="px-2 py-1 rounded bg-amber-500/10 border border-amber-400/30 text-[9.5px] text-amber-200 flex items-start gap-1.5">
                    <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                    <span>
                      {sourcePathValidation.isExternalDrive ? 'External drive path detected. ' : ''}
                      {sourcePathValidation.issues.join(' ')}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums text-[10px]">
                  <div className="graphite-well px-2 py-1">
                    <span className="text-[#737D88] block text-[8.5px]">FORMAT / CONTAINER</span>
                    <span className="text-[#F0F2F5]">
                      {sourceMedia.codec || sourceMedia.kind.toUpperCase()}
                      {sourceMedia.container ? ` (${sourceMedia.container})` : ''}
                    </span>
                  </div>
                  <div className="graphite-well px-2 py-1">
                    <span className="text-[#737D88] block text-[8.5px]">DIMENSIONS / AR</span>
                    <span className="text-[#F0F2F5]">
                      {sourceMedia.width > 0
                        ? `${sourceMedia.width}×${sourceMedia.height}${sourceMedia.aspectRatio ? ` · ${sourceMedia.aspectRatio}` : ''}`
                        : sourceMedia.model3dFormat
                        ? `3D (${sourceMedia.model3dFormat})`
                        : 'Non-Raster'}
                    </span>
                  </div>
                  <div className="graphite-well px-2 py-1">
                    <span className="text-[#737D88] block text-[8.5px]">FPS / BITRATE</span>
                    <span className="text-[#F0F2F5]">
                      {sourceMedia.fps} fps
                      {sourceMedia.bitrateKbps ? ` · ${sourceMedia.bitrateKbps} kbps` : ''}
                    </span>
                  </div>
                  <div className="graphite-well px-2 py-1">
                    <span className="text-[#737D88] block text-[8.5px]">SIZE / DATE</span>
                    <span className="text-[#F0F2F5]">
                      {formatBytes(sourceMedia.fileSizeBytes)} · {formatDateShort(sourceMedia.createdAt ?? sourceMedia.lastModified)}
                    </span>
                  </div>
                  {(sourceMedia.sampleRate || sourceMedia.channels || sourceMedia.audioBitDepth) && (
                    <div className="graphite-well px-2 py-1 col-span-2 flex items-center justify-between">
                      <span className="text-[#737D88] text-[8.5px]">AUDIO STREAM</span>
                      <span className="text-[#F0F2F5]">
                        {sourceMedia.channels ?? 2}ch · {sourceMedia.sampleRate ?? 48000} Hz
                        {sourceMedia.audioBitDepth ? ` · ${sourceMedia.audioBitDepth}-bit` : ''}
                      </span>
                    </div>
                  )}
                  <div className="graphite-well px-2 py-1 col-span-2 flex items-center justify-between">
                    <span className="text-[#737D88] text-[8.5px]">PROXY STATUS</span>
                    <span
                      className={
                        sourceMedia.proxyMissing || sourceMedia.proxyStatus === 'missing'
                          ? 'text-amber-200'
                          : sourceMedia.proxyStatus === 'ready' || sourceMedia.proxySrc
                          ? 'text-emerald-300'
                          : 'text-[#B8C0CC]'
                      }
                    >
                      {sourceMedia.proxyMissing || sourceMedia.proxyStatus === 'missing'
                        ? 'MISSING'
                        : sourceMedia.proxyStatus === 'ready' || sourceMedia.proxySrc
                        ? `READY (${sourceMedia.proxyResolution ?? 'half'})`
                        : 'NONE (Original)'}
                    </span>
                  </div>
                  {(sourceMedia.cameraMake ||
                    sourceMedia.cameraModel ||
                    sourceMedia.lensModel ||
                    sourceMedia.focalLengthMm ||
                    sourceMedia.iso ||
                    sourceMedia.fNumber ||
                    sourceMedia.bitDepth ||
                    sourceMedia.startTimecode) && (
                    <div className="graphite-well px-2 py-1 col-span-2 space-y-0.5">
                      <span className="text-[#737D88] block text-[8.5px]">CAMERA / LENS / TC</span>
                      <div className="text-[#F0F2F5] flex flex-wrap gap-x-2 gap-y-0.5">
                        {(sourceMedia.cameraMake || sourceMedia.cameraModel) && (
                          <span>{[sourceMedia.cameraMake, sourceMedia.cameraModel].filter(Boolean).join(' ')}</span>
                        )}
                        {sourceMedia.lensModel && <span>{sourceMedia.lensModel}</span>}
                        {sourceMedia.focalLengthMm ? <span>{sourceMedia.focalLengthMm}mm</span> : null}
                        {sourceMedia.fNumber ? <span>f/{sourceMedia.fNumber}</span> : null}
                        {sourceMedia.iso ? <span>ISO {sourceMedia.iso}</span> : null}
                        {sourceMedia.bitDepth ? <span>{sourceMedia.bitDepth}-bit</span> : null}
                        {sourceMedia.startTimecode && <span>TC {sourceMedia.startTimecode}</span>}
                      </div>
                    </div>
                  )}
                  <div className="graphite-well px-2 py-1 col-span-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[#737D88] block text-[8.5px]">INTEGRITY / SHA-256</span>
                      <span className="flex items-center gap-1">
                        {sourceMedia.integrityStatus === 'verified' ? (
                          <ShieldCheck className="w-3 h-3 text-emerald-300 shrink-0" />
                        ) : sourceMedia.integrityStatus === 'mismatch' || sourceMedia.integrityStatus === 'missing' ? (
                          <ShieldAlert className="w-3 h-3 text-red-300 shrink-0" />
                        ) : null}
                        <span
                          className={
                            sourceMedia.integrityStatus === 'verified'
                              ? 'text-emerald-300'
                              : sourceMedia.integrityStatus === 'mismatch' || sourceMedia.integrityStatus === 'missing'
                              ? 'text-red-300'
                              : 'text-[#AAB1BA]'
                          }
                        >
                          {(sourceMedia.integrityStatus ?? 'unverified').toUpperCase()}
                        </span>
                        {sourceMedia.contentHash && (
                          <span className="text-[#737D88] truncate">
                            {sourceMedia.contentHash.slice(0, 12)}…
                          </span>
                        )}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        let sourceBytes: ArrayBuffer | undefined;
                        if (sourceMedia.src && (sourceMedia.src.startsWith('blob:') || sourceMedia.src.startsWith('/'))) {
                          try {
                            const res = await fetch(sourceMedia.src);
                            if (res.ok) sourceBytes = await res.arrayBuffer();
                          } catch {
                            sourceBytes = undefined;
                          }
                        }
                        const result = await verifyMediaIntegrity(sourceMedia, sourceBytes);
                        onUpdateMediaMeta(sourceMedia.id, { integrityStatus: result.status });
                      }}
                      className="graphite-btn h-5 px-2 text-[9px] shrink-0 cursor-pointer"
                    >
                      Verify
                    </button>
                  </div>
                  {sourceMedia.versions && sourceMedia.versions.length > 0 && (
                    <div className="graphite-well px-2 py-1 col-span-2 flex items-center justify-between gap-2">
                      <span className="text-[#737D88] text-[8.5px] flex items-center gap-1 shrink-0">
                        <GitBranch className="w-3 h-3" />
                        VERSION
                      </span>
                      <select
                        aria-label="Media version"
                        value={sourceMedia.activeVersionId ?? sourceMedia.versions[0]?.id ?? ''}
                        onChange={(e) => {
                          const switched = switchMediaVersion(sourceMedia, e.target.value);
                          onUpdateMediaMeta(sourceMedia.id, {
                            activeVersionId: switched.activeVersionId,
                            src: switched.src,
                            contentHash: switched.contentHash,
                            fileSizeBytes: switched.fileSizeBytes,
                          });
                        }}
                        className="bg-[#101216] border border-[#303740] rounded px-1.5 py-0.5 text-[9.5px] text-[#F0F2F5] max-w-[170px]"
                      >
                        {sourceMedia.versions.map((v) => (
                          <option key={v.id} value={v.id} className="bg-[#1B1F25]">
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="graphite-well px-2 py-1 col-span-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[#737D88] text-[8.5px]">DEPENDENCIES</span>
                      <span className="text-[#F0F2F5]">
                        {sourceDeps?.totalReferences ?? 0} ref(s)
                      </span>
                    </div>
                    {sourceDeps && sourceDeps.workspaces.length > 0 && (
                      <div className="text-[9px] text-[#AAB1BA] mt-0.5 truncate">
                        Workspaces: {sourceDeps.workspaces.join(', ')}
                        {sourceDeps.sequenceNames.length > 0 ? ` · Seq: ${sourceDeps.sequenceNames.join(', ')}` : ''}
                      </div>
                    )}
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="text-[10px] text-[#AAB1BA]">Source Colour Space</span>
                  <select
                    aria-label="Source Colour Space"
                    value={sourceMedia.colorSpace || 'Rec.709'}
                    onChange={(e) => onUpdateMediaMeta(sourceMedia.id, { colorSpace: e.target.value })}
                    className="graphite-well w-full h-7 px-2 text-[11px] text-[#F0F2F5] focus:outline-none focus:border-white/50"
                  >
                    <option value="Rec.709" className="bg-[#20252B]">Rec.709 (BT.709)</option>
                    <option value="Rec.709 Gamma 2.4" className="bg-[#20252B]">Rec.709 Gamma 2.4 (BT.1886)</option>
                    <option value="sRGB" className="bg-[#20252B]">sRGB IEC61966-2-1</option>
                    <option value="Rec.2020" className="bg-[#20252B]">Rec.2020 Wide Gamut</option>
                    <option value="Rec.2020 HLG" className="bg-[#20252B]">Rec.2020 HLG (BT.2100)</option>
                    <option value="Rec.2020 PQ (HDR10)" className="bg-[#20252B]">Rec.2020 PQ / HDR10</option>
                    <option value="ACEScct" className="bg-[#20252B]">ACEScct Log</option>
                    <option value="ACEScg" className="bg-[#20252B]">ACEScg Linear</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[10px] text-[#AAB1BA]">Asset Tags (comma-separated)</span>
                  <input
                    type="text"
                    value={(sourceMedia.tags ?? []).join(', ')}
                    placeholder="e.g. a-cam, interview, daylight…"
                    onChange={(e) =>
                      onUpdateMediaMeta(sourceMedia.id, {
                        tags: e.target.value
                          .split(',')
                          .map((t) => t.trim())
                          .filter(Boolean),
                      })
                    }
                    className="graphite-well w-full h-7 px-2 text-[11px] text-[#F0F2F5] focus:outline-none focus:border-white/50"
                  />
                </label>

                {onCommitProject && customCollections.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[10px] text-[#AAB1BA]">Collections</span>
                    <div className="flex flex-wrap gap-1">
                      {customCollections.map((col) => {
                        const active = (sourceMedia.collections ?? []).includes(col);
                        return (
                          <button
                            key={col}
                            type="button"
                            onClick={() =>
                              onCommitProject((p) =>
                                assignMediaCollectionInProject(p, [sourceMedia.id], col, active ? 'remove' : 'add')
                              )
                            }
                            className={`h-5 px-2 rounded text-[9.5px] cursor-pointer ${
                              active ? 'graphite-btn-active' : 'graphite-btn'
                            }`}
                          >
                            {col}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <label className="block space-y-1">
                  <span className="text-[10px] text-[#AAB1BA]">Notes</span>
                  <textarea
                    rows={2}
                    value={sourceMedia.notes ?? ''}
                    placeholder="Director notes, reel/roll info, licensing…"
                    onChange={(e) => onUpdateMediaMeta(sourceMedia.id, { notes: e.target.value })}
                    className="graphite-well w-full p-1.5 text-[10.5px] text-[#F0F2F5] focus:outline-none focus:border-white/50 resize-none"
                  />
                </label>
              </div>
            ) : (
              <p className="text-[11px] text-[#737D88]">Select an asset to inspect technical metadata.</p>
            )}
              </section>
            </div>
          );

          if (mediaLayout.floatingPanels.right) {
            return (
              <FloatingPanelOverlay
                title={sourceMedia ? `Source & Metadata · ${sourceMedia.name}` : 'Source & Metadata'}
                rect={mediaLayout.floatingPanels.right}
                onMoveResize={(rect) => workspaceLayoutStore.setFloatingPanelRect('media', 'right', rect)}
                onDock={() => toggleMediaFloating('right')}
              >
                {rightInspectorBody}
              </FloatingPanelOverlay>
            );
          }

          if (rightCollapsed) {
            return (
              <CollapsedPanelRail
                side="right"
                label="Asset Inspector"
                onExpand={() => toggleMediaPanel('right')}
                className="rounded-xl ml-1.5"
              />
            );
          }

          return (
            <>
              <PanelResizeDivider
                orientation="vertical"
                label="Resize asset inspector panel"
                resizing={mediaResizingAxis === 'right'}
                onPointerDown={(e) => startMediaResize('right', e)}
                onDoubleClick={() => toggleMediaPanel('right')}
              />
              <DockablePanelFrame
                title="Source & Metadata"
                meta={sourceMedia?.name}
                side="right"
                style={{ width: `${rightWidth}px` }}
                onFloat={() => toggleMediaFloating('right')}
                onCollapse={() => toggleMediaPanel('right')}
                className="shrink-0 rounded-xl h-full min-h-0"
              >
                {rightInspectorBody}
              </DockablePanelFrame>
            </>
          );
        })()}
      </div>

      {/* Safe Delete Dependency Confirmation Modal */}
      {deleteConfirmIds && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Media Deletion"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDeleteConfirmIds(null);
          }}
        >
          <div className="graphite-panel rounded-xl w-full max-w-md p-4 space-y-3 border border-amber-400/35">
            <div className="flex items-center gap-2 text-amber-200 text-sm font-semibold">
              <AlertTriangle className="w-4 h-4" />
              <span>Referenced Media Warning</span>
            </div>
            <p className="text-[11px] text-[#AAB1BA]">
              One or more selected assets are referenced in timelines, multicam groups, or cross-workspace links. Removing them leaves original files on disk untouched.
            </p>
            <div className="max-h-40 overflow-y-auto divide-y divide-[#303740] rounded-lg border border-[#303740] bg-[#14171C]">
              {deleteImpactSummary.map(({ id, name, impact }) => (
                <div key={id} className="p-2 text-[10.5px]">
                  <div className="text-[#F0F2F5] font-medium truncate">{name}</div>
                  <div className="text-[9.5px] font-mono text-amber-200/90">
                    {impact.referencingClipCount} reference(s)
                    {impact.sequenceNames.length > 0 ? ` · ${impact.sequenceNames.join(', ')}` : ''}
                    {impact.workspaces.length > 0 ? ` · ${impact.workspaces.join('/')}` : ''}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmIds(null)}
                className="graphite-btn h-7 px-3 text-[11px] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                className="h-7 px-3 rounded-md bg-red-600/80 hover:bg-red-600 text-white text-[11px] font-medium cursor-pointer"
              >
                Remove Reference(s)
              </button>
            </div>
          </div>
        </div>
      )}

      {assetMenu && (
        <WorkspaceContextMenu
          x={assetMenu.x}
          y={assetMenu.y}
          title={assetMenu.media.name}
          items={[
            {
              label: 'Append to Timeline',
              icon: <Plus className="w-3.5 h-3.5" />,
              onClick: () => onAddMediaToTimeline(assetMenu.media),
            },
            ...(onCommitProject
              ? [
                  {
                    label:
                      selectedIds.has(assetMenu.media.id) && selectedIds.size > 1
                        ? `Create Sequence from Selected (${selectedIds.size})`
                        : 'Create Sequence from Clip',
                    icon: <Film className="w-3.5 h-3.5" />,
                    onClick: () =>
                      handleCreateSequenceFromSelected(
                        selectedIds.has(assetMenu.media.id) && selectedIds.size > 0
                          ? [...selectedIds]
                          : [assetMenu.media.id]
                      ),
                  },
                ]
              : []),
            {
              label: assetMenu.media.favorite ? 'Remove from Favourites' : 'Add to Favourites',
              icon: <Star className="w-3.5 h-3.5" />,
              onClick: () => handleToggleFavourite(assetMenu.media.id),
            },
            ...(onCommitProject
              ? [
                  {
                    label: 'Duplicate Reference in Pool',
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onClick: () => onCommitProject((p) => copyMediaReferenceInProject(p, assetMenu.media.id).project),
                  },
                ]
              : []),
            ...(assetMenu.media.kind !== 'audio' && assetMenu.media.kind !== 'model-3d' && assetMenu.media.kind !== 'subtitle'
              ? [
                  {
                    label: 'Generate / Rebuild Proxy',
                    icon: <Sparkles className="w-3.5 h-3.5" />,
                    onClick: () => onGenerateSingleProxy(assetMenu.media.id),
                  },
                ]
              : []),
            { type: 'divider' },
            { type: 'header', label: 'Move to Bin' },
            ...allBinPaths
              .filter((b) => b !== assetMenu.media.bin)
              .slice(0, 6)
              .map(
                (b): ContextMenuEntry => ({
                  label: b,
                  icon: <Folder className="w-3.5 h-3.5" />,
                  onClick: () => handleMoveIdsToBin([assetMenu.media.id], b),
                })
              ),
            { type: 'divider' },
            {
              label: 'Remove Media Reference',
              icon: <Trash2 className="w-3.5 h-3.5" />,
              danger: true,
              onClick: () => requestSafeDelete([assetMenu.media.id]),
            },
          ]}
          testId="media-asset-context-menu"
          onClose={() => setAssetMenu(null)}
        />
      )}

      {emptyMenu && (
        <WorkspaceContextMenu
          x={emptyMenu.x}
          y={emptyMenu.y}
          title="Media Pool"
          items={[
            {
              label: 'Import Media Files...',
              icon: <FolderPlus className="w-3.5 h-3.5" />,
              onClick: () => importInputRef.current?.click(),
            },
            ...(onCommitProject
              ? [
                  {
                    label: 'Create New Bin',
                    icon: <Plus className="w-3.5 h-3.5" />,
                    onClick: () => setBinPrompt({ mode: 'create', targetPath: '', value: '' }),
                  },
                ]
              : []),
            { type: 'divider' },
            {
              label: 'Select All Visible Assets',
              icon: <CheckSquare className="w-3.5 h-3.5" />,
              onClick: handleSelectAllFiltered,
            },
            {
              label: 'Show Duplicate Assets',
              icon: <Copy className="w-3.5 h-3.5" />,
              onClick: () => setSmartFilter('duplicates'),
            },
            {
              label: 'Consolidate Unused Assets',
              icon: <Archive className="w-3.5 h-3.5" />,
              onClick: onConsolidateMedia,
            },
          ]}
          testId="media-empty-context-menu"
          onClose={() => setEmptyMenu(null)}
        />
      )}
    </div>
  );
});
