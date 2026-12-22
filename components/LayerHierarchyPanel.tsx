import { memo, useMemo, useState } from 'react';
import {
  Box,
  Brush,
  Camera,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Layers,
  Link2,
  Lock,
  Plus,
  Search,
  Shapes,
  Sliders,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Type,
  Unlock,
  Volume2,
  Ghost,
  Package,
  Clipboard,
  Scissors,
  Ungroup,
} from 'lucide-react';
import {
  ALL_COMPOSITION_LAYER_TYPES,
  LAYER_TYPE_META,
  addCompositionLayerToProject,
  copyLayersToClipboard,
  createLayerGroupInProject,
  deleteLayerFromProject,
  duplicateLayerInProject,
  pasteLayersFromClipboard,
  precomposeLayersInProject,
  reorderLayersInProject,
  resolveClipLayerType,
  setLayerParentInProject,
  setLayerTrackMatteInProject,
  setMaskLayerTargetInProject,
  sortCompositionLayersBottomToTop,
  ungroupLayerGroupInProject,
  unprecomposeLayerInProject,
} from '../engine/layerSystem';
import type {
  BlendMode,
  Clip,
  CompositionLayerType,
  LayerGroup,
  ProjectState,
  TrackMatteMode,
} from '../engine/types';
import type { InspectorTab } from './RightInspector';

interface LayerHierarchyPanelProps {
  project: ProjectState;
  selectedClipId: string | null;
  onSelectClip: (clipId: string | null) => void;
  onCommitProject: (updater: (prev: ProjectState) => ProjectState) => void;
  onFocusInspectorTab?: (tab: InspectorTab) => void;
}

const LAYER_BLEND_MODES: BlendMode[] = [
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

const LABEL_COLORS = ['#6B8CAE', '#8B7AE0', '#3BB273', '#E8A838', '#E06C75', '#C678DD', '#56B6C2', '#98A2B3'];

function LayerTypeIcon({ type, className = 'w-3.5 h-3.5' }: { type: CompositionLayerType; className?: string }) {
  switch (type) {
    case 'media':
      return <Film className={className} />;
    case 'solid':
      return <Square className={className} />;
    case 'adjustment':
      return <Sliders className={className} />;
    case 'text':
      return <Type className={className} />;
    case 'shape':
      return <Shapes className={className} />;
    case 'mask':
      return <Scissors className={className} />;
    case 'null':
      return <Crosshair className={className} />;
    case 'light':
      return <Sun className={className} />;
    case 'camera':
      return <Camera className={className} />;
    case 'paint':
      return <Brush className={className} />;
    case 'audio':
      return <Volume2 className={className} />;
    case 'guide':
      return <Compass className={className} />;
    case 'precomp':
      return <Package className={className} />;
    default:
      return <Box className={className} />;
  }
}

function defaultInspectorTabForLayer(type: CompositionLayerType): InspectorTab {
  switch (type) {
    case 'text':
      return 'text';
    case 'shape':
      return 'shapes';
    case 'mask':
      return 'mask';
    case 'paint':
      return 'draw';
    case 'audio':
      return 'audio';
    case 'adjustment':
      return 'effects';
    default:
      return 'transform';
  }
}

export const LayerHierarchyPanel = memo(function LayerHierarchyPanel({
  project,
  selectedClipId,
  onSelectClip,
  onCommitProject,
  onFocusInspectorTab,
}: LayerHierarchyPanelProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | CompositionLayerType>('all');
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<Clip[]>([]);

  const hideShy = Boolean(project.hideShyLayers);
  const groups = project.layerGroups ?? [];

  // Top-most visual layer first (reverse of bottom-to-top render order)
  const orderedLayers = useMemo(() => {
    const bottomToTop = sortCompositionLayersBottomToTop(project.clips, project.tracks);
    return [...bottomToTop].reverse();
  }, [project.clips, project.tracks]);

  const filteredLayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orderedLayers.filter((clip) => {
      if (hideShy && clip.layerShy) return false;
      const lt = resolveClipLayerType(clip);
      if (typeFilter !== 'all' && lt !== typeFilter) return false;
      if (q) {
        const meta = LAYER_TYPE_META[lt];
        const hay = `${clip.name} ${meta.label} ${meta.shortLabel} ${clip.blendMode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orderedLayers, hideShy, typeFilter, search]);

  const selectedLayer = useMemo(
    () => project.clips.find((c) => c.id === selectedClipId) ?? null,
    [project.clips, selectedClipId]
  );

  const effectiveSelectionIds = useMemo(() => {
    const set = new Set<string>(multiSelectedIds);
    if (selectedClipId) set.add(selectedClipId);
    return Array.from(set).filter((id) => project.clips.some((c) => c.id === id));
  }, [multiSelectedIds, selectedClipId, project.clips]);

  const anySoloActive = useMemo(() => project.clips.some((c) => c.layerSolo), [project.clips]);

  const handleAddLayer = (type: CompositionLayerType) => {
    let createdId: string | null = null;
    onCommitProject((prev) => {
      let maskTargetLayerId: string | null | undefined = undefined;
      if (type === 'mask') {
        const activeSel = prev.clips.find((c) => c.id === selectedClipId);
        const selLt = activeSel ? resolveClipLayerType(activeSel) : null;
        if (activeSel && selLt && selLt !== 'mask' && selLt !== 'audio' && selLt !== 'null' && selLt !== 'camera' && selLt !== 'guide') {
          maskTargetLayerId = activeSel.id;
        } else {
          const fallbackVisual = prev.clips.find((c) => {
            const lt = resolveClipLayerType(c);
            return lt === 'media' || lt === 'solid' || lt === 'shape' || lt === 'text' || lt === 'adjustment';
          });
          maskTargetLayerId = fallbackVisual?.id ?? null;
        }
      }
      const res = addCompositionLayerToProject(prev, type, { maskTargetLayerId });
      createdId = res.clip.id;
      return res.project;
    });
    setShowNewMenu(false);
    if (createdId) {
      onSelectClip(createdId);
      setMultiSelectedIds([createdId]);
      onFocusInspectorTab?.(defaultInspectorTabForLayer(type));
    }
  };

  const handleCopySelected = () => {
    if (effectiveSelectionIds.length === 0) return;
    setClipboard(copyLayersToClipboard(project, effectiveSelectionIds));
  };

  const handlePasteClipboard = () => {
    if (clipboard.length === 0) return;
    let firstPastedId: string | null = null;
    let pastedIds: string[] = [];
    onCommitProject((prev) => {
      const res = pasteLayersFromClipboard(prev, clipboard, prev.playheadFrame);
      pastedIds = res.pastedClips.map((c) => c.id);
      firstPastedId = pastedIds[0] ?? null;
      return res.project;
    });
    if (firstPastedId) {
      onSelectClip(firstPastedId);
      setMultiSelectedIds(pastedIds);
    }
  };

  const handleSelectRow = (clip: Clip, e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey) {
      setMultiSelectedIds((prev) =>
        prev.includes(clip.id) ? prev.filter((x) => x !== clip.id) : [...prev, clip.id]
      );
      onSelectClip(clip.id);
    } else if (e.shiftKey && selectedClipId) {
      const idxA = filteredLayers.findIndex((c) => c.id === selectedClipId);
      const idxB = filteredLayers.findIndex((c) => c.id === clip.id);
      if (idxA >= 0 && idxB >= 0) {
        const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        setMultiSelectedIds(filteredLayers.slice(lo, hi + 1).map((c) => c.id));
      }
      onSelectClip(clip.id);
    } else {
      setMultiSelectedIds([clip.id]);
      onSelectClip(clip.id);
    }
  };

  const updateClipById = (clipId: string, updater: (c: Clip) => Clip) => {
    onCommitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === clipId ? updater(c) : c)),
    }));
  };

  const updateGroupById = (groupId: string, updater: (g: LayerGroup) => LayerGroup) => {
    onCommitProject((prev) => ({
      ...prev,
      layerGroups: (prev.layerGroups ?? []).map((g) => (g.id === groupId ? updater(g) : g)),
    }));
  };

  const handleDropOnLayer = (targetClipId: string) => {
    if (!draggingId || draggingId === targetClipId) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }
    const topDownIds = orderedLayers.map((c) => c.id);
    const fromIdx = topDownIds.indexOf(draggingId);
    const toIdx = topDownIds.indexOf(targetClipId);
    if (fromIdx < 0 || toIdx < 0) return;

    // In top-down UI order, dragging downward puts it below target; dragging upward puts it above target
    const position: 'above' | 'below' = fromIdx > toIdx ? 'above' : 'below';
    onCommitProject((prev) => reorderLayersInProject(prev, draggingId, targetClipId, position));
    setDraggingId(null);
    setDragOverId(null);
  };

  const handleGroupSelected = () => {
    if (effectiveSelectionIds.length === 0) return;
    onCommitProject((prev) =>
      createLayerGroupInProject(prev, `Group ${(prev.layerGroups?.length ?? 0) + 1}`, effectiveSelectionIds).project
    );
  };

  const handlePrecompSelected = () => {
    if (effectiveSelectionIds.length === 0) return;
    let newId: string | null = null;
    onCommitProject((prev) => {
      const res = precomposeLayersInProject(
        prev,
        effectiveSelectionIds,
        `Pre-Comp ${prev.clips.filter((c) => resolveClipLayerType(c) === 'precomp').length + 1}`
      );
      newId = res.precompClip?.id ?? null;
      return res.project;
    });
    if (newId) {
      onSelectClip(newId);
      setMultiSelectedIds([newId]);
    }
  };

  const renderLayerRow = (clip: Clip, indentPx = 0) => {
    const lt = resolveClipLayerType(clip);
    const meta = LAYER_TYPE_META[lt];
    const isSelected = clip.id === selectedClipId;
    const isMulti = effectiveSelectionIds.includes(clip.id);
    const isVisible = clip.enabled && clip.layerVisible !== false;
    const isLocked = Boolean(clip.layerLocked);
    const isSolo = Boolean(clip.layerSolo);
    const isShy = Boolean(clip.layerShy);
    const hasMatte = Boolean(clip.trackMatte && clip.trackMatte.mode !== 'none' && clip.trackMatte.sourceLayerId);
    const fxCount = clip.effects.filter((e) => e.enabled).length;
    const maskCount = (clip.masks?.filter((m) => m.enabled).length ?? 0) + (clip.mask?.enabled ? 1 : 0);

    return (
      <div
        key={clip.id}
        draggable={!isLocked}
        onDragStart={(e) => {
          setDraggingId(clip.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (dragOverId !== clip.id) setDragOverId(clip.id);
        }}
        onDragLeave={() => {
          if (dragOverId === clip.id) setDragOverId(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          handleDropOnLayer(clip.id);
        }}
        onDragEnd={() => {
          setDraggingId(null);
          setDragOverId(null);
        }}
        onClick={(e) => handleSelectRow(clip, e)}
        onDoubleClick={() => {
          setRenamingId(clip.id);
          setRenameDraft(clip.name);
        }}
        style={{ paddingLeft: `${6 + indentPx}px` }}
        className={`group flex items-center gap-1.5 pr-1.5 py-1.5 rounded-[7px] border text-[11px] transition-colors cursor-pointer select-none ${
          dragOverId === clip.id
            ? 'border-[#8298B0] bg-[#262E38]'
            : isSelected
              ? 'liquid-glass-row-selected text-[#FFFFFF]'
              : isMulti
                ? 'bg-[#222730] border-[#384250] text-[#F1F2F4]'
                : 'bg-[#171A1E] border-transparent hover:bg-[#202328] hover:border-[#262A31] text-[#D8DDE4]'
        } ${!isVisible ? 'opacity-50' : ''}`}
      >
        <GripVertical className="w-3 h-3 text-[#656D78] shrink-0 cursor-grab" />

        {/* Color Label Dot */}
        <button
          type="button"
          title="Cycle layer color label"
          onClick={(e) => {
            e.stopPropagation();
            const curIdx = LABEL_COLORS.indexOf(clip.colorLabel ?? meta.color);
            const nextColor = LABEL_COLORS[(curIdx + 1) % LABEL_COLORS.length];
            updateClipById(clip.id, (c) => ({ ...c, colorLabel: nextColor }));
          }}
          className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/20 cursor-pointer"
          style={{ backgroundColor: clip.colorLabel ?? meta.color }}
        />

        {/* Type Icon */}
        <span
          title={meta.description}
          className="shrink-0 flex items-center justify-center w-5 h-5 rounded-[5px] bg-[#111316] border border-[#262A31] text-[#CBD2DC]"
        >
          <LayerTypeIcon type={lt} className="w-3 h-3" />
        </span>

        {/* Layer Name & Badges */}
        <div className="flex-1 min-w-0">
          {renamingId === clip.id ? (
            <input
              type="text"
              value={renameDraft}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={() => {
                const trimmed = renameDraft.trim();
                if (trimmed) updateClipById(clip.id, (c) => ({ ...c, name: trimmed }));
                setRenamingId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const trimmed = renameDraft.trim();
                  if (trimmed) updateClipById(clip.id, (c) => ({ ...c, name: trimmed }));
                  setRenamingId(null);
                } else if (e.key === 'Escape') {
                  setRenamingId(null);
                }
              }}
              className="w-full h-5 px-1.5 rounded bg-[#111316] border border-[#8298B0] text-[11px] text-white focus:outline-none"
            />
          ) : (
            <div className="flex items-center gap-1 min-w-0">
              <span className="truncate font-medium">{clip.name}</span>
              <span className="text-[9px] font-mono uppercase px-1 rounded bg-[#111316] text-[#8A93A0] border border-[#262A31] shrink-0">
                {meta.shortLabel}
              </span>
            </div>
          )}
          <div className="flex items-center gap-1.5 text-[9.5px] text-[#8A93A0] truncate">
            <span>{Math.round(clip.transform.opacity * 100)}%</span>
            {lt === 'mask' && clip.maskTargetLayerId && (
              <span className="text-[#9BB4CE] truncate" title="Target layer masked by this Mask Layer">
                → {project.clips.find((t) => t.id === clip.maskTargetLayerId)?.name ?? 'Target'}
              </span>
            )}
            {clip.blendMode !== 'normal' && <span className="text-[#B5C0CE]">{clip.blendMode}</span>}
            {clip.parentClipId && (
              <span className="inline-flex items-center gap-0.5 text-[#9BB4CE]" title="Parented to another layer">
                <Link2 className="w-2.5 h-2.5" />
                Parent
              </span>
            )}
            {hasMatte && <span className="text-amber-300/90">Matte</span>}
            {clip.motionBlurEnabled && <span className="text-[#9BB4CE]">MB</span>}
            {fxCount > 0 && <span>{fxCount} FX</span>}
            {maskCount > 0 && <span>{maskCount} M</span>}
          </div>
        </div>

        {/* Row Switches: Eye, Solo, Lock, Shy */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            title={isVisible ? 'Hide Layer' : 'Show Layer'}
            onClick={(e) => {
              e.stopPropagation();
              updateClipById(clip.id, (c) => ({
                ...c,
                layerVisible: !isVisible,
                enabled: !isVisible ? true : c.enabled,
              }));
            }}
            className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
              isVisible ? 'text-[#D8DDE4] hover:text-white' : 'text-[#5A626E] hover:text-[#A8AFB8]'
            }`}
          >
            {isVisible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
          </button>

          <button
            type="button"
            title="Solo Layer"
            onClick={(e) => {
              e.stopPropagation();
              updateClipById(clip.id, (c) => ({ ...c, layerSolo: !c.layerSolo }));
            }}
            className={`w-5 h-5 rounded text-[9.5px] font-bold flex items-center justify-center cursor-pointer ${
              isSolo
                ? 'bg-amber-400/20 text-amber-200 border border-amber-400/40'
                : anySoloActive
                  ? 'text-[#525A66] hover:text-[#A8AFB8]'
                  : 'text-[#7C8592] hover:text-white'
            }`}
          >
            S
          </button>

          <button
            type="button"
            title={isLocked ? 'Unlock Layer' : 'Lock Layer'}
            onClick={(e) => {
              e.stopPropagation();
              updateClipById(clip.id, (c) => ({ ...c, layerLocked: !c.layerLocked }));
            }}
            className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
              isLocked ? 'text-rose-300 bg-rose-500/15' : 'text-[#6D7582] hover:text-white'
            }`}
          >
            {isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3 opacity-60" />}
          </button>

          <button
            type="button"
            title={isShy ? 'Unmark Shy Layer' : 'Mark Shy Layer (hidden when Shy Filter active)'}
            onClick={(e) => {
              e.stopPropagation();
              updateClipById(clip.id, (c) => ({ ...c, layerShy: !c.layerShy }));
            }}
            className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
              isShy ? 'text-[#F1F2F4] bg-[#8298B0]/20' : 'text-[#6D7582] hover:text-white opacity-60'
            }`}
          >
            <Ghost className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  };

  // Group layers by layerGroupId
  const groupedSections = useMemo(() => {
    const ungrouped: Clip[] = [];
    const byGroup = new Map<string, Clip[]>();
    for (const c of filteredLayers) {
      if (c.layerGroupId && groups.some((g) => g.id === c.layerGroupId)) {
        const arr = byGroup.get(c.layerGroupId) ?? [];
        arr.push(c);
        byGroup.set(c.layerGroupId, arr);
      } else {
        ungrouped.push(c);
      }
    }
    return { ungrouped, byGroup };
  }, [filteredLayers, groups]);

  return (
    <div className="flex flex-col h-full min-h-0 space-y-2" data-testid="layer-hierarchy-panel">
      {/* Header Controls: New Layer + Group + Pre-Comp + Shy Filter */}
      <div className="space-y-1.5 shrink-0">
        <div className="flex items-center gap-1 relative">
          <button
            type="button"
            data-testid="new-layer-btn"
            onClick={() => setShowNewMenu((v) => !v)}
            className="flex-1 h-7 px-2.5 rounded-[7px] graphite-btn-primary text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Layer</span>
            <ChevronDown className="w-3 h-3 opacity-80" />
          </button>

          <button
            type="button"
            onClick={handleGroupSelected}
            disabled={effectiveSelectionIds.length === 0}
            title="Group Selected Layers"
            className="h-7 px-2 rounded-[7px] graphite-btn text-[11px] text-[#CBD2DC] hover:text-white disabled:opacity-40 flex items-center gap-1 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handlePrecompSelected}
            disabled={effectiveSelectionIds.length === 0}
            title="Pre-Compose Selected Layers"
            className="h-7 px-2 rounded-[7px] graphite-btn text-[11px] text-[#CBD2DC] hover:text-white disabled:opacity-40 flex items-center gap-1 cursor-pointer"
          >
            <Package className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() =>
              onCommitProject((prev) => ({ ...prev, hideShyLayers: !prev.hideShyLayers }))
            }
            title={hideShy ? 'Showing Non-Shy Layers Only (click to show all)' : 'Hide Shy Layers'}
            className={`h-7 px-2 rounded-[7px] border text-[11px] flex items-center justify-center cursor-pointer ${
              hideShy
                ? 'bg-[#8298B0]/20 border-[#8298B0]/55 text-[#F1F2F4]'
                : 'graphite-btn text-[#A8AFB8] hover:text-white'
            }`}
          >
            <Ghost className="w-3.5 h-3.5" />
          </button>

          {/* 13-Layer-Type Creation Popover */}
          {showNewMenu && (
            <div className="absolute left-0 right-0 top-8 z-40 rounded-[10px] bg-[#181B20] border border-[#303740] shadow-2xl p-1.5 max-h-80 overflow-y-auto">
              <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-[#8A93A0] font-semibold">
                Create Composition Layer (13 Types)
              </div>
              <div className="grid grid-cols-1 gap-0.5">
                {ALL_COMPOSITION_LAYER_TYPES.map((lt) => {
                  const meta = LAYER_TYPE_META[lt];
                  return (
                    <button
                      key={lt}
                      type="button"
                      data-testid={`create-layer-${lt}`}
                      onClick={() => handleAddLayer(lt)}
                      className="w-full px-2 py-1.5 rounded-[6px] hover:bg-[#242932] flex items-center gap-2 text-left cursor-pointer transition-colors"
                    >
                      <span
                        className="w-5 h-5 rounded-[5px] flex items-center justify-center shrink-0 text-white"
                        style={{ backgroundColor: `${meta.color}33`, border: `1px solid ${meta.color}66` }}
                      >
                        <LayerTypeIcon type={lt} className="w-3 h-3" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-medium text-[#F1F2F4] leading-tight">
                          {meta.label}
                        </div>
                        <div className="text-[9.5px] text-[#8A93A0] truncate">{meta.description}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Quick Independent Layer Buttons (+ Text, + Shape, + Mask) & Copy/Paste */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="quick-add-text-layer"
            onClick={() => handleAddLayer('text')}
            className="flex-1 h-6 px-1.5 rounded-[6px] bg-[#14171B] border border-[#262A31] hover:border-[#3A424E] text-[10px] text-[#D8DDE4] hover:text-white flex items-center justify-center gap-1 cursor-pointer"
          >
            <Type className="w-3 h-3 text-[#F472B6]" />
            <span>+ Text</span>
          </button>
          <button
            type="button"
            data-testid="quick-add-shape-layer"
            onClick={() => handleAddLayer('shape')}
            className="flex-1 h-6 px-1.5 rounded-[6px] bg-[#14171B] border border-[#262A31] hover:border-[#3A424E] text-[10px] text-[#D8DDE4] hover:text-white flex items-center justify-center gap-1 cursor-pointer"
          >
            <Shapes className="w-3 h-3 text-[#34D399]" />
            <span>+ Shape</span>
          </button>
          <button
            type="button"
            data-testid="quick-add-mask-layer"
            onClick={() => handleAddLayer('mask')}
            className="flex-1 h-6 px-1.5 rounded-[6px] bg-[#14171B] border border-[#262A31] hover:border-[#3A424E] text-[10px] text-[#D8DDE4] hover:text-white flex items-center justify-center gap-1 cursor-pointer"
          >
            <Scissors className="w-3 h-3 text-[#8298B0]" />
            <span>+ Mask</span>
          </button>
          <button
            type="button"
            title="Copy Selected Layers"
            disabled={effectiveSelectionIds.length === 0}
            onClick={handleCopySelected}
            className="h-6 px-1.5 rounded-[6px] bg-[#14171B] border border-[#262A31] hover:border-[#3A424E] text-[10px] text-[#CBD2DC] hover:text-white disabled:opacity-40 flex items-center justify-center cursor-pointer"
          >
            <Copy className="w-3 h-3" />
          </button>
          <button
            type="button"
            title={clipboard.length > 0 ? `Paste ${clipboard.length} Layer(s)` : 'Paste Layers'}
            disabled={clipboard.length === 0}
            onClick={handlePasteClipboard}
            className="h-6 px-1.5 rounded-[6px] bg-[#14171B] border border-[#262A31] hover:border-[#3A424E] text-[10px] text-[#CBD2DC] hover:text-white disabled:opacity-40 flex items-center justify-center cursor-pointer"
          >
            <Clipboard className="w-3 h-3" />
          </button>
        </div>

        {/* Search & Layer Type Filter */}
        <div className="flex items-center gap-1">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[#8A93A0] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter layers..."
              className="w-full h-7 pl-7 pr-2 rounded-[7px] bg-[#111316] border border-[#262A31] text-[11px] text-[#F1F2F4] placeholder:text-[#6D7582] focus:outline-none focus:border-[#8298B0]"
            />
          </div>
          <select
            aria-label="Filter by layer type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | CompositionLayerType)}
            className="h-7 px-1.5 rounded-[7px] bg-[#111316] border border-[#262A31] text-[10.5px] text-[#D8DDE4] focus:outline-none cursor-pointer"
          >
            <option value="all" className="bg-[#191C20]">All ({project.clips.length})</option>
            {ALL_COMPOSITION_LAYER_TYPES.map((lt) => (
              <option key={lt} value={lt} className="bg-[#191C20]">
                {LAYER_TYPE_META[lt].label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Scrollable Layer Stack */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5">
        {/* Layer Groups */}
        {groups.map((grp) => {
          const members = groupedSections.byGroup.get(grp.id) ?? [];
          return (
            <div key={grp.id} className="rounded-[8px] bg-[#14171B] border border-[#262A31] p-1 space-y-1">
              <div className="flex items-center gap-1 px-1 py-0.5 text-[11px] text-[#E6EBF2]">
                <button
                  type="button"
                  onClick={() => updateGroupById(grp.id, (g) => ({ ...g, collapsed: !g.collapsed }))}
                  className="text-[#8A93A0] hover:text-white cursor-pointer"
                >
                  {grp.collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {grp.collapsed ? (
                  <Folder className="w-3.5 h-3.5 text-[#9BB4CE] shrink-0" />
                ) : (
                  <FolderOpen className="w-3.5 h-3.5 text-[#9BB4CE] shrink-0" />
                )}
                <span className="font-semibold truncate flex-1">{grp.name}</span>
                <span className="text-[9.5px] text-[#7D8592]">{members.length}</span>
                <button
                  type="button"
                  title="Toggle Group Visibility"
                  onClick={() => updateGroupById(grp.id, (g) => ({ ...g, visible: !g.visible }))}
                  className="w-5 h-5 flex items-center justify-center text-[#A8AFB8] hover:text-white cursor-pointer"
                >
                  {grp.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-50" />}
                </button>
                <button
                  type="button"
                  title="Toggle Group Lock"
                  onClick={() => updateGroupById(grp.id, (g) => ({ ...g, locked: !g.locked }))}
                  className="w-5 h-5 flex items-center justify-center text-[#A8AFB8] hover:text-white cursor-pointer"
                >
                  {grp.locked ? <Lock className="w-3 h-3 text-rose-300" /> : <Unlock className="w-3 h-3 opacity-50" />}
                </button>
                <button
                  type="button"
                  title="Ungroup Layers"
                  onClick={() => onCommitProject((prev) => ungroupLayerGroupInProject(prev, grp.id))}
                  className="w-5 h-5 flex items-center justify-center text-[#A8AFB8] hover:text-rose-300 cursor-pointer"
                >
                  <Ungroup className="w-3 h-3" />
                </button>
              </div>
              {!grp.collapsed && (
                <div className="space-y-0.5">
                  {members.map((clip) => renderLayerRow(clip, 10))}
                </div>
              )}
            </div>
          );
        })}

        {/* Ungrouped Layers */}
        {groupedSections.ungrouped.length === 0 && groups.length === 0 ? (
          <div className="rounded-[9px] bg-[#14171B] border border-dashed border-[#2A3038] p-4 text-center space-y-1.5">
            <Layers className="w-5 h-5 text-[#707884] mx-auto" />
            <div className="text-[11px] font-medium text-[#CBD2DC]">No Composition Layers</div>
            <div className="text-[10px] text-[#7D8592]">
              Click <span className="text-[#F1F2F4]">New Layer</span> to create Media, Solid, Adjustment, Light, Camera, Null, Shape, Paint, Guide, or Pre-Comp layers.
            </div>
          </div>
        ) : (
          groupedSections.ungrouped.map((clip) => renderLayerRow(clip, 0))
        )}
      </div>

      {/* Selected Layer Quick Compositing Drawer */}
      {selectedLayer && (
        <div className="shrink-0 rounded-[9px] bg-[#14171B] border border-[#262A31] p-2 space-y-2 text-[10.5px]">
          <div className="flex items-center justify-between gap-1">
            <span className="font-semibold text-[#F1F2F4] truncate flex items-center gap-1.5">
              <Sparkles className="w-3 h-3 text-[#9BB4CE]" />
              {selectedLayer.name}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {resolveClipLayerType(selectedLayer) === 'precomp' && (
                <button
                  type="button"
                  title="Un-Precompose into main composition"
                  onClick={() => onCommitProject((prev) => unprecomposeLayerInProject(prev, selectedLayer.id))}
                  className="h-5 px-1.5 rounded bg-[#202328] border border-[#303740] text-[9.5px] text-[#D8DDE4] hover:text-white cursor-pointer"
                >
                  Un-Precomp
                </button>
              )}
              <button
                type="button"
                title="Duplicate Layer"
                onClick={() => {
                  let dupId: string | null = null;
                  onCommitProject((prev) => {
                    const res = duplicateLayerInProject(prev, selectedLayer.id);
                    dupId = res.duplicated?.id ?? null;
                    return res.project;
                  });
                  if (dupId) onSelectClip(dupId);
                }}
                className="w-5 h-5 rounded bg-[#202328] border border-[#303740] text-[#CBD2DC] hover:text-white flex items-center justify-center cursor-pointer"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="Delete Layer"
                disabled={Boolean(selectedLayer.layerLocked)}
                onClick={() => {
                  onCommitProject((prev) => deleteLayerFromProject(prev, selectedLayer.id));
                  onSelectClip(null);
                }}
                className="w-5 h-5 rounded bg-[#202328] border border-[#303740] text-[#CBD2DC] hover:text-rose-300 disabled:opacity-40 flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Blend Mode & Opacity */}
          <div className="grid grid-cols-2 gap-1.5">
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-[#8A93A0]">Blend Mode</span>
              <select
                value={selectedLayer.blendMode}
                disabled={Boolean(selectedLayer.layerLocked)}
                onChange={(e) =>
                  updateClipById(selectedLayer.id, (c) => ({
                    ...c,
                    blendMode: e.target.value as BlendMode,
                  }))
                }
                className="w-full h-6 px-1.5 rounded bg-[#111316] border border-[#262A31] text-[10.5px] text-[#F1F2F4] cursor-pointer"
              >
                {LAYER_BLEND_MODES.map((bm) => (
                  <option key={bm} value={bm} className="bg-[#191C20]">
                    {bm}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-0.5">
              <span className="text-[9.5px] text-[#8A93A0] flex justify-between">
                <span>Opacity</span>
                <span className="font-mono text-[#D8DDE4]">
                  {Math.round(selectedLayer.transform.opacity * 100)}%
                </span>
              </span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(selectedLayer.transform.opacity * 100)}
                disabled={Boolean(selectedLayer.layerLocked)}
                onChange={(e) => {
                  const nextOp = Number(e.target.value) / 100;
                  updateClipById(selectedLayer.id, (c) => ({
                    ...c,
                    transform: { ...c.transform, opacity: nextOp },
                  }));
                }}
                className="w-full accent-[#8298B0]"
              />
            </label>
          </div>

          {/* Parent & Track Matte */}
          <div className="grid grid-cols-2 gap-1.5">
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-[#8A93A0]">Parent Layer</span>
              <select
                value={selectedLayer.parentClipId ?? ''}
                disabled={Boolean(selectedLayer.layerLocked)}
                onChange={(e) =>
                  onCommitProject((prev) =>
                    setLayerParentInProject(prev, selectedLayer.id, e.target.value || null)
                  )
                }
                className="w-full h-6 px-1.5 rounded bg-[#111316] border border-[#262A31] text-[10.5px] text-[#F1F2F4] cursor-pointer"
              >
                <option value="" className="bg-[#191C20]">None</option>
                {project.clips
                  .filter((c) => c.id !== selectedLayer.id)
                  .map((c) => (
                    <option key={c.id} value={c.id} className="bg-[#191C20]">
                      {c.name} ({LAYER_TYPE_META[resolveClipLayerType(c)].shortLabel})
                    </option>
                  ))}
              </select>
            </label>

            <label className="space-y-0.5">
              <span className="text-[9.5px] text-[#8A93A0]">Track Matte</span>
              <select
                value={selectedLayer.trackMatte?.mode ?? 'none'}
                disabled={Boolean(selectedLayer.layerLocked)}
                onChange={(e) => {
                  const mode = e.target.value as TrackMatteMode;
                  const fallbackSrc =
                    selectedLayer.trackMatte?.sourceLayerId ??
                    project.clips.find((c) => c.id !== selectedLayer.id)?.id ??
                    null;
                  onCommitProject((prev) =>
                    setLayerTrackMatteInProject(
                      prev,
                      selectedLayer.id,
                      mode === 'none' ? undefined : { mode, sourceLayerId: fallbackSrc }
                    )
                  );
                }}
                className="w-full h-6 px-1.5 rounded bg-[#111316] border border-[#262A31] text-[10.5px] text-[#F1F2F4] cursor-pointer"
              >
                <option value="none" className="bg-[#191C20]">None</option>
                <option value="alpha" className="bg-[#191C20]">Alpha Matte</option>
                <option value="alpha-inverted" className="bg-[#191C20]">Alpha Inverted</option>
                <option value="luma" className="bg-[#191C20]">Luma Matte</option>
                <option value="luma-inverted" className="bg-[#191C20]">Luma Inverted</option>
              </select>
            </label>
          </div>

          {resolveClipLayerType(selectedLayer) === 'mask' && (
            <label className="block space-y-0.5">
              <span className="text-[9.5px] text-[#8A93A0]">Mask Target Layer (Compositing Link)</span>
              <select
                data-testid="mask-target-layer-select"
                value={selectedLayer.maskTargetLayerId ?? ''}
                disabled={Boolean(selectedLayer.layerLocked)}
                onChange={(e) =>
                  onCommitProject((prev) =>
                    setMaskLayerTargetInProject(prev, selectedLayer.id, e.target.value || null)
                  )
                }
                className="w-full h-6 px-1.5 rounded bg-[#111316] border border-[#262A31] text-[10.5px] text-[#F1F2F4] cursor-pointer"
              >
                <option value="" className="bg-[#191C20]">Unassigned (Path Only)</option>
                {project.clips
                  .filter((c) => {
                    const lt = resolveClipLayerType(c);
                    return c.id !== selectedLayer.id && lt !== 'mask' && lt !== 'audio' && lt !== 'null' && lt !== 'camera' && lt !== 'guide';
                  })
                  .map((c) => (
                    <option key={c.id} value={c.id} className="bg-[#191C20]">
                      {c.name} ({LAYER_TYPE_META[resolveClipLayerType(c)].shortLabel})
                    </option>
                  ))}
              </select>
            </label>
          )}

          {selectedLayer.trackMatte && selectedLayer.trackMatte.mode !== 'none' && (
            <label className="block space-y-0.5">
              <span className="text-[9.5px] text-[#8A93A0]">Matte Source Layer</span>
              <select
                value={selectedLayer.trackMatte.sourceLayerId ?? ''}
                onChange={(e) =>
                  onCommitProject((prev) =>
                    setLayerTrackMatteInProject(prev, selectedLayer.id, {
                      mode: selectedLayer.trackMatte?.mode ?? 'alpha',
                      sourceLayerId: e.target.value || null,
                    })
                  )
                }
                className="w-full h-6 px-1.5 rounded bg-[#111316] border border-[#262A31] text-[10.5px] text-[#F1F2F4] cursor-pointer"
              >
                <option value="" className="bg-[#191C20]">Select Matte Layer...</option>
                {project.clips
                  .filter((c) => c.id !== selectedLayer.id)
                  .map((c) => (
                    <option key={c.id} value={c.id} className="bg-[#191C20]">
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </div>
      )}
    </div>
  );
});
