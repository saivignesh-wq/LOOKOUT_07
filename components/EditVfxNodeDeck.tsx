import { memo, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Cpu,
  Crosshair,
  Eye,
  EyeOff,
  Film,
  GitBranch,
  Layers,
  Link2,
  Move,
  Palette,
  Plus,
  Scissors,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Type,
  Wand2,
} from 'lucide-react';
import { EFFECT_CATALOG } from '../engine/effectsEngine';
import {
  createDefaultVfxGraph,
  createVfxNode,
  customVfxRegistry,
} from '../engine/vfxGraphEngine';
import type { Clip, VfxEdge, VfxNode, VfxNodeGraph } from '../engine/types';
import { LiquidGlassActionButton, LiquidGlassSegmentedControl, LiquidGlassToggleButton } from './LiquidGlassSelector';

interface EditVfxNodeDeckProps {
  clip: Clip | null;
  onUpdateClip: (clipId: string, updater: (clip: Clip) => Clip) => void;
  onFocusInspectorTab: (tab: 'transform' | 'color' | 'effects' | 'text' | 'audio') => void;
  viewMode25D: boolean;
  onToggleViewMode25D: () => void;
  objectPlacementMode: boolean;
  onToggleObjectPlacement: () => void;
  onSwitchToTimeline: () => void;
  selectedNodeId?: string | null;
  onSelectNode?: (nodeId: string) => void;
  previewNodeId?: string | null;
  onTogglePreviewNode?: (nodeId: string | null) => void;
}

const NODE_W = 148;
const NODE_H = 58;

const UTILITY_NODE_OPTIONS: Array<{ type: string; label: string }> = [
  { type: 'merge', label: 'Merge (FG + BG)' },
  { type: 'transform-node', label: 'Transform' },
  { type: 'corner-pin-node', label: 'Corner Pin' },
  { type: 'color-correct', label: 'Color Correct' },
  { type: 'ocio-transform-node', label: 'OCIO ACES' },
  { type: 'ibk-keyer-node', label: 'IBK Keyer' },
  { type: 'keyer-node', label: 'Chroma/Luma Keyer' },
  { type: 'matte-morph-node', label: 'Matte Morph' },
  { type: 'edge-wrap-node', label: 'Light / Edge Wrap' },
  { type: 'roto-mask-node', label: 'Mask / Roto' },
  { type: 'lens-distort-node', label: 'Lens Distort' },
  { type: 'stmap-node', label: 'STMap UV Warp' },
  { type: 'wire-remove-node', label: 'Wire Remove' },
  { type: 'z-defocus-node', label: 'Z-Defocus' },
  { type: 'relight-node', label: 'Relight 2.5D' },
  { type: 'cryptomatte-node', label: 'Cryptomatte' },
  { type: 'deep-merge-node', label: 'Deep Merge' },
  { type: 'deep-holdout-node', label: 'Deep Holdout' },
  { type: 'optical-flow-node', label: 'Optical Flow Blend' },
];

function getNodeIcon(type: string) {
  if (type === 'media-in') return Film;
  if (type === 'media-out') return Layers;
  if (type === 'merge') return GitBranch;
  if (type === 'transform-node') return Sliders;
  if (type === 'color-correct') return Palette;
  if (type === 'keyer-node') return Scissors;
  if (type === 'roto-mask-node') return Shield;
  if (type === 'vfx-particle-text' || type === 'vfx-3d-title' || type === 'vfx-2d-text') return Type;
  return Sparkles;
}

function getInspectorTabForNode(type: string): 'transform' | 'color' | 'effects' | 'text' {
  if (type === 'color-correct') return 'color';
  if (type === 'transform-node' || type === 'media-in' || type === 'media-out') return 'transform';
  if (type === 'vfx-particle-text' || type === 'vfx-3d-title' || type === 'vfx-2d-text') return 'text';
  return 'effects';
}

function ensureGraph(clip: Clip): VfxNodeGraph {
  if (clip.vfxGraph && clip.vfxGraph.nodes.length > 0) return clip.vfxGraph;
  return createDefaultVfxGraph();
}

function autoLayoutIfNeeded(graph: VfxNodeGraph): VfxNode[] {
  // Ensure every node has clean non-overlapping coordinates while preserving user drags
  const used = new Set<string>();
  return graph.nodes.map((n, idx) => {
    const x = Number.isFinite(n.x) ? n.x : 48 + idx * 195;
    const y = Number.isFinite(n.y) ? n.y : 88;
    const key = `${Math.round(x / 10)}:${Math.round(y / 10)}`;
    if (!used.has(key)) {
      used.add(key);
      return { ...n, x, y };
    }
    const nx = x + 30;
    const ny = y + 72;
    used.add(`${Math.round(nx / 10)}:${Math.round(ny / 10)}`);
    return { ...n, x: nx, y: ny };
  });
}

function resolveFxDisplayName(name: string, type: string, customVfxId?: string): string {
  const catalogDef = EFFECT_CATALOG.find((d) => d.type === type);
  if (catalogDef) return catalogDef.name;
  const cid = customVfxId ?? (type.startsWith('custom-vfx:') ? type.slice('custom-vfx:'.length) : undefined);
  if (cid) {
    if (name && !name.startsWith('custom-vfx:')) return name;
    return customVfxRegistry.get(cid)?.name ?? cid;
  }
  return name || type;
}

/**
 * Integrated VFX Node Graph deck sharing `clip.vfxGraph` as the single source of truth
 * alongside `VfxMultiSourceNodeBar`. Visually presents the true execution pipeline:
 * Stage 1 (clip.effects stack) -> Stage 2 (clip.vfxGraph spatial node graph).
 */
export const EditVfxNodeDeck = memo(function EditVfxNodeDeck({
  clip,
  onUpdateClip,
  onFocusInspectorTab,
  viewMode25D,
  onToggleViewMode25D,
  objectPlacementMode,
  onToggleObjectPlacement,
  onSwitchToTimeline,
  selectedNodeId: controlledSelectedNodeId,
  onSelectNode,
  previewNodeId = null,
  onTogglePreviewNode,
}: EditVfxNodeDeckProps) {
  const [internalSelectedNodeId, setInternalSelectedNodeId] = useState<string>('node-media-out');
  const selectedNodeId = controlledSelectedNodeId ?? internalSelectedNodeId;
  const selectNode = (id: string) => {
    setInternalSelectedNodeId(id);
    onSelectNode?.(id);
  };
  const [insertNodeType, setInsertNodeType] = useState<string>('merge');
  const [wiringFromNodeId, setWiringFromNodeId] = useState<string | null>(null);
  const dragRef = useRef<{ nodeId: string; startX: number; startY: number; origX: number; origY: number } | null>(null);

  const activeClip = clip && clip.kind !== 'audio' ? clip : null;
  const graph = useMemo(() => (activeClip ? ensureGraph(activeClip) : null), [activeClip]);
  const layoutNodes = useMemo(() => (graph ? autoLayoutIfNeeded(graph) : []), [graph]);

  const mutateGraph = (updater: (g: VfxNodeGraph) => VfxNodeGraph) => {
    if (!activeClip) return;
    onUpdateClip(activeClip.id, (c) => ({
      ...c,
      vfxGraph: updater(ensureGraph(c)),
    }));
  };

  const insertGraphNode = (type: string) => {
    if (!activeClip) return;
    const fxDef = EFFECT_CATALOG.find((d) => d.type === type);
    const utilDef = UTILITY_NODE_OPTIONS.find((u) => u.type === type);
    const label = fxDef?.name ?? utilDef?.label ?? type;

    mutateGraph((g) => {
      const outNode = g.nodes.find((n) => n.type === 'media-out') ?? g.nodes[g.nodes.length - 1];
      const incomingEdge = outNode ? g.edges.find((e) => e.toNodeId === outNode.id) : undefined;
      const insertX = outNode ? Math.max(200, outNode.x - 190) : 260;
      const insertY = outNode ? outNode.y : 88;
      const newNode = createVfxNode(type, insertX, insertY, label);
      const nextNodes = g.nodes.map((n) =>
        outNode && n.id === outNode.id ? { ...n, x: Math.max(insertX + 195, n.x) } : n
      );
      nextNodes.push(newNode);

      let nextEdges = [...g.edges];
      if (outNode && incomingEdge) {
        nextEdges = nextEdges.filter((e) => e.id !== incomingEdge.id);
        const primaryPort =
          type === 'merge' ||
          type === 'corner-pin-node' ||
          type === 'deep-merge-node' ||
          type === 'deep-holdout-node' ||
          type === 'edge-wrap-node' ||
          type === 'optical-flow-node'
            ? 'bg'
            : 'in';
        nextEdges.push({
          id: `e-${Date.now().toString(36)}-a`,
          fromNodeId: incomingEdge.fromNodeId,
          fromPort: incomingEdge.fromPort,
          toNodeId: newNode.id,
          toPort: primaryPort,
          portType: 'rgba',
        });
        nextEdges.push({
          id: `e-${Date.now().toString(36)}-b`,
          fromNodeId: newNode.id,
          fromPort: 'out',
          toNodeId: outNode.id,
          toPort: incomingEdge.toPort || 'in',
          portType: 'rgba',
        });
      }
      selectNode(newNode.id);
      return { ...g, nodes: nextNodes, edges: nextEdges };
    });
    if (!onSelectNode) {
      onFocusInspectorTab(getInspectorTabForNode(type));
    }
  };

  const toggleNodeBypass = (nodeId: string) => {
    mutateGraph((g) => ({
      ...g,
      nodes: g.nodes.map((n) => (n.id === nodeId ? { ...n, bypassed: !n.bypassed } : n)),
    }));
  };

  const deleteGraphNode = (nodeId: string) => {
    mutateGraph((g) => {
      const target = g.nodes.find((n) => n.id === nodeId);
      if (!target || target.type === 'media-out' || (target.type === 'media-in' && g.nodes.filter((n) => n.type === 'media-in').length <= 1)) {
        return g;
      }
      const inEdges = g.edges.filter((e) => e.toNodeId === nodeId);
      const outEdges = g.edges.filter((e) => e.fromNodeId === nodeId);
      const nextEdges: VfxEdge[] = g.edges.filter((e) => e.toNodeId !== nodeId && e.fromNodeId !== nodeId);
      if (inEdges.length >= 1 && outEdges.length >= 1) {
        const up = inEdges[0];
        for (const dn of outEdges) {
          nextEdges.push({
            id: `e-rewire-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            fromNodeId: up.fromNodeId,
            fromPort: up.fromPort,
            toNodeId: dn.toNodeId,
            toPort: dn.toPort,
            portType: 'rgba',
          });
        }
      }
      return {
        ...g,
        nodes: g.nodes.filter((n) => n.id !== nodeId),
        edges: nextEdges,
      };
    });
    if (selectedNodeId === nodeId) selectNode('node-media-out');
    if (previewNodeId === nodeId) onTogglePreviewNode?.(null);
  };

  const connectNodes = (fromNodeId: string, toNodeId: string, toPort: string) => {
    if (fromNodeId === toNodeId) return;
    mutateGraph((g) => {
      const filtered = g.edges.filter((e) => !(e.toNodeId === toNodeId && e.toPort === toPort));
      filtered.push({
        id: `e-link-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        fromNodeId,
        fromPort: 'out',
        toNodeId,
        toPort,
        portType: 'rgba',
      });
      return { ...g, edges: filtered };
    });
    setWiringFromNodeId(null);
  };

  const moveEffect = (fxId: string, dir: -1 | 1) => {
    if (!activeClip) return;
    onUpdateClip(activeClip.id, (c) => {
      const idx = c.effects.findIndex((e) => e.id === fxId);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= c.effects.length) return c;
      const arr = [...c.effects];
      const [moved] = arr.splice(idx, 1);
      arr.splice(nextIdx, 0, moved);
      return { ...c, effects: arr };
    });
  };

  const canvasW = Math.max(680, ...layoutNodes.map((n) => n.x + NODE_W + 70));
  const canvasH = Math.max(196, ...layoutNodes.map((n) => n.y + NODE_H + 40));

  const nodeMap = new Map<string, VfxNode>();
  for (const n of layoutNodes) nodeMap.set(n.id, n);

  const handleNodePointerDown = (e: React.PointerEvent, node: VfxNode) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      nodeId: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: node.x,
      origY: node.y,
    };
  };

  const handleNodePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !activeClip) return;
    const nx = Math.max(12, Math.round(drag.origX + (e.clientX - drag.startX)));
    const ny = Math.max(12, Math.round(drag.origY + (e.clientY - drag.startY)));
    mutateGraph((g) => ({
      ...g,
      nodes: g.nodes.map((n) => (n.id === drag.nodeId ? { ...n, x: nx, y: ny } : n)),
    }));
  };

  const handleNodePointerUp = () => {
    dragRef.current = null;
  };

  return (
    <section
      aria-label="Edit VFX Node Graph"
      data-testid="edit-vfx-node-deck"
      className="studio-panel rounded-lg flex flex-col h-full min-h-0 overflow-hidden select-none"
    >
      {/* Top Bar */}
      <div className="h-9 px-2.5 border-b border-[#303740] bg-[#0C0E11] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <LiquidGlassSegmentedControl
            options={[
              { id: 'timeline', label: 'Timeline', title: 'Switch to Multi-Track Timeline' },
              { id: 'vfx-nodes', label: 'VFX Nodes', icon: Cpu, title: 'Integrated Layer VFX Node Graph' },
            ]}
            value="vfx-nodes"
            onChange={(mode) => {
              if (mode === 'timeline') onSwitchToTimeline();
            }}
            ariaLabel="Bottom deck mode"
            size="xs"
            fullWidth={false}
            capsuleTestId="vfx-deck-mode-capsule"
          />

          <span className="text-[10px] font-mono text-[#AAB1BA] truncate">
            {activeClip
              ? `${activeClip.name} · ${activeClip.effects.length} FX · ${layoutNodes.length} nodes`
              : 'Select a video or title clip'}
          </span>
        </div>

        {/* Viewer Comp Mode & Add Node to clip.vfxGraph */}
        <div className="flex items-center gap-1.5 shrink-0">
          <LiquidGlassToggleButton
            active={viewMode25D}
            onClick={onToggleViewMode25D}
            title="Toggle 2.5D Perspective Composition Plane"
          >
            <Box className="w-3 h-3" />
            <span>2.5D</span>
          </LiquidGlassToggleButton>

          <LiquidGlassToggleButton
            active={objectPlacementMode}
            onClick={onToggleObjectPlacement}
            title="Toggle Interactive On-Canvas Object Placement"
          >
            <Move className="w-3 h-3" />
            <span>Place</span>
          </LiquidGlassToggleButton>

          <div className="h-3.5 w-px bg-[#272D34]" aria-hidden="true" />

          <select
            aria-label="Choose node to add to layer graph"
            value={insertNodeType}
            onChange={(e) => setInsertNodeType(e.target.value)}
            className="h-6 px-2 rounded-full bg-[#15181D] border border-[#303740] text-[10px] text-[#F0F2F5] focus:outline-none cursor-pointer max-w-[160px]"
          >
            <optgroup label="Compositing Nodes" className="bg-[#1B1F25]">
              {UTILITY_NODE_OPTIONS.map((u) => (
                <option key={u.type} value={u.type} className="bg-[#1B1F25]">
                  {u.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Effects" className="bg-[#1B1F25]">
              {EFFECT_CATALOG.map((fx) => (
                <option key={fx.type} value={fx.type} className="bg-[#1B1F25]">
                  {fx.name}
                </option>
              ))}
            </optgroup>
          </select>

          <LiquidGlassActionButton
            disabled={!activeClip}
            onClick={() => insertGraphNode(insertNodeType)}
            size="xs"
            className="disabled:opacity-35"
          >
            <Plus className="w-3 h-3" />
            <span>Add Node</span>
          </LiquidGlassActionButton>
        </div>
      </div>

      {/* Main Split: Linear Effect Stack (Stage 1) -> Spatial Node Graph (Stage 2) */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {!activeClip ? (
          <div className="w-full flex items-center justify-center text-xs text-[#737D88]">
            Select any visual layer or clip to inspect and wire its live Effect Stack & Node Graph.
          </div>
        ) : (
          <>
            {/* Stage 1: Linear Effect Stack (executes before clip.vfxGraph) */}
            <div className="w-[180px] shrink-0 border-r border-white/[0.06] bg-[#101317] flex flex-col min-h-0">
              <div className="h-6 px-2 border-b border-white/[0.05] flex items-center justify-between text-[9px] font-mono uppercase tracking-[0.05em] text-[#8E96A3]">
                <span className="flex items-center gap-1">
                  <Wand2 className="w-2.5 h-2.5 text-[#C8A96E]" />
                  <span>1. FX Stack ({activeClip.effects.length})</span>
                </span>
              </div>
              <div className="flex-1 overflow-y-auto custom-scrollbar p-1.5 space-y-1">
                {activeClip.effects.length === 0 ? (
                  <div className="text-[9.5px] text-[#666E7A] p-1.5 leading-snug">
                    No linear effects. Feeds directly into node graph →
                  </div>
                ) : (
                  activeClip.effects.map((fx, idx) => (
                    <div
                      key={fx.id}
                      onClick={() => onFocusInspectorTab('effects')}
                      className={`p-1.5 rounded-[4px] border cursor-pointer transition-colors ${
                        fx.enabled
                          ? 'bg-[#191D23] border-white/[0.08] hover:border-[#C8A96E]/45'
                          : 'bg-[#13161A] border-white/[0.04] opacity-55'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[9.5px] text-[#E6E9EE] truncate">
                          {resolveFxDisplayName(fx.name, String(fx.type), fx.customVfxId)}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            title="Move earlier"
                            onClick={(e) => {
                              e.stopPropagation();
                              moveEffect(fx.id, -1);
                            }}
                            className="p-0.5 text-[#8C94A0] hover:text-white disabled:opacity-20 cursor-pointer"
                          >
                            <ArrowLeft className="w-2.5 h-2.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === activeClip.effects.length - 1}
                            title="Move later"
                            onClick={(e) => {
                              e.stopPropagation();
                              moveEffect(fx.id, 1);
                            }}
                            className="p-0.5 text-[#8C94A0] hover:text-white disabled:opacity-20 cursor-pointer"
                          >
                            <ArrowRight className="w-2.5 h-2.5" />
                          </button>
                          <button
                            type="button"
                            title={fx.enabled ? 'Bypass effect' : 'Enable effect'}
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateClip(activeClip.id, (c) => ({
                                ...c,
                                effects: c.effects.map((item) =>
                                  item.id === fx.id ? { ...item, enabled: !item.enabled } : item
                                ),
                              }));
                            }}
                            className="p-0.5 text-[#8C94A0] hover:text-white cursor-pointer"
                          >
                            {fx.enabled ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                          </button>
                          <button
                            type="button"
                            title="Remove effect"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateClip(activeClip.id, (c) => ({
                                ...c,
                                effects: c.effects.filter((item) => item.id !== fx.id),
                              }));
                            }}
                            className="p-0.5 text-[#8C94A0] hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Stage 2: Spatial clip.vfxGraph Node Canvas */}
            <div
              data-testid="vfx-graph-spatial-canvas"
              className="flex-1 min-w-0 overflow-auto relative"
              style={{
                backgroundImage: 'radial-gradient(rgba(255,255,255,0.055) 1px, transparent 1px)',
                backgroundSize: '18px 18px',
                backgroundColor: '#0A0C10',
              }}
            >
              {wiringFromNodeId && (
                <div className="sticky top-1.5 left-2 z-20 inline-flex items-center gap-2 px-2 py-1 rounded-[4px] bg-[#1E2228] border border-[#C8A96E]/55 text-[9.5px] text-[#EED9AE] ml-2 mt-1.5">
                  <span>Click target node port (BG/FG/In) to connect…</span>
                  <button
                    type="button"
                    onClick={() => setWiringFromNodeId(null)}
                    className="text-[#AAB1BA] hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}

              <div className="relative" style={{ width: `${canvasW}px`, height: `${canvasH}px` }}>
                {/* Real SVG Bézier Edge Wires */}
                <svg
                  className="absolute inset-0 pointer-events-none"
                  width={canvasW}
                  height={canvasH}
                >
                  {(graph?.edges ?? []).map((edge) => {
                    const from = nodeMap.get(edge.fromNodeId);
                    const to = nodeMap.get(edge.toNodeId);
                    if (!from || !to) return null;
                    const x1 = from.x + NODE_W;
                    const y1 = from.y + NODE_H / 2;
                    const x2 = to.x;
                    const y2 = to.y + (edge.toPort === 'fg' ? NODE_H * 0.3 : edge.toPort === 'bg' ? NODE_H * 0.7 : NODE_H / 2);
                    const cx = Math.max(36, Math.abs(x2 - x1) * 0.45);
                    const active = !from.bypassed && !to.bypassed;
                    return (
                      <g key={edge.id}>
                        <path
                          d={`M ${x1} ${y1} C ${x1 + cx} ${y1}, ${x2 - cx} ${y2}, ${x2} ${y2}`}
                          fill="none"
                          stroke={active ? 'rgba(200,169,110,0.68)' : 'rgba(255,255,255,0.18)'}
                          strokeWidth={active ? 1.8 : 1.2}
                          strokeDasharray={active ? undefined : '4 3'}
                        />
                        <circle cx={x1} cy={y1} r={2.5} fill={active ? '#C8A96E' : '#68717D'} />
                        <circle cx={x2} cy={y2} r={2.5} fill={active ? '#C8A96E' : '#68717D'} />
                      </g>
                    );
                  })}
                </svg>

                {/* Draggable Graph Nodes */}
                {layoutNodes.map((node) => {
                  const Icon = getNodeIcon(node.type);
                  const isSelected = selectedNodeId === node.id;
                  const isTitleNode = node.type === 'vfx-particle-text' || node.type === 'vfx-3d-title';
                  const isTerminal = node.type === 'media-out';
                  const canDelete =
                    node.type !== 'media-out' &&
                    !(node.type === 'media-in' && layoutNodes.filter((n) => n.type === 'media-in').length <= 1);
                  const subtitle =
                    node.type === 'media-in'
                      ? node.sourceLabel || node.sourceId || 'Layer Default'
                      : node.type === 'merge'
                        ? 'FG over BG'
                        : node.category;

                  return (
                    <div
                      key={node.id}
                      data-testid={`vfx-node-${node.id}`}
                      onPointerDown={(e) => handleNodePointerDown(e, node)}
                      onPointerMove={handleNodePointerMove}
                      onPointerUp={handleNodePointerUp}
                      onClick={() => {
                        selectNode(node.id);
                        if (wiringFromNodeId && wiringFromNodeId !== node.id && node.type !== 'media-in') {
                          const multiIn =
                            node.type === 'merge' ||
                            node.type === 'corner-pin-node' ||
                            node.type === 'deep-merge-node' ||
                            node.type === 'deep-holdout-node' ||
                            node.type === 'edge-wrap-node' ||
                            node.type === 'optical-flow-node';
                          connectNodes(wiringFromNodeId, node.id, multiIn ? 'fg' : 'in');
                        } else if (!onSelectNode) {
                          onFocusInspectorTab(getInspectorTabForNode(node.type));
                        }
                      }}
                      style={{
                        left: `${node.x}px`,
                        top: `${node.y}px`,
                        width: `${NODE_W}px`,
                        height: `${NODE_H}px`,
                      }}
                      className={`absolute rounded-[6px] px-2 py-1.5 border cursor-grab active:cursor-grabbing flex flex-col justify-between transition-colors ${
                        previewNodeId === node.id
                          ? 'bg-[#25282D] border-[#C8A96E] shadow-lg'
                          : isSelected
                            ? 'bg-[#22272F] border-[#C8A96E]/70 shadow-lg'
                            : isTitleNode
                              ? 'bg-[#1D2026] border-[#C8A96E]/40 hover:border-[#C8A96E]/70'
                              : node.bypassed
                                ? 'bg-[#15181C] border-white/[0.06] opacity-55'
                                : 'bg-[#1B1F25] border-[#303740] hover:border-white/[0.22]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="flex items-center gap-1 text-[8.5px] font-mono uppercase tracking-[0.04em] text-[#9AA2AE] truncate">
                          <Icon className={`w-2.5 h-2.5 shrink-0 ${isTitleNode ? 'text-[#C8A96E]' : ''}`} />
                          <span className="truncate">{node.type}</span>
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          {onTogglePreviewNode && (
                            <button
                              type="button"
                              data-testid={`vfx-node-preview-${node.id}`}
                              title={previewNodeId === node.id ? 'Clear node viewer inspect' : 'Inspect this node output in viewer'}
                              onClick={(e) => {
                                e.stopPropagation();
                                onTogglePreviewNode(previewNodeId === node.id ? null : node.id);
                              }}
                              className={`p-0.5 cursor-pointer ${
                                previewNodeId === node.id ? 'text-[#C8A96E]' : 'text-[#7E8692] hover:text-white'
                              }`}
                            >
                              <Crosshair className="w-2.5 h-2.5" />
                            </button>
                          )}
                          {node.type === 'media-in' && (
                            <button
                              type="button"
                              title="Connect output to another node (e.g. Merge FG)"
                              onClick={(e) => {
                                e.stopPropagation();
                                setWiringFromNodeId(wiringFromNodeId === node.id ? null : node.id);
                              }}
                              className={`p-0.5 cursor-pointer ${
                                wiringFromNodeId === node.id ? 'text-[#C8A96E]' : 'text-[#8C94A0] hover:text-white'
                              }`}
                            >
                              <Link2 className="w-2.5 h-2.5" />
                            </button>
                          )}
                          {!isTerminal && node.type !== 'media-in' && (
                            <button
                              type="button"
                              title={node.bypassed ? 'Enable node' : 'Bypass node'}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleNodeBypass(node.id);
                              }}
                              className="p-0.5 text-[#8C94A0] hover:text-white cursor-pointer"
                            >
                              {node.bypassed ? <EyeOff className="w-2.5 h-2.5" /> : <Eye className="w-2.5 h-2.5" />}
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              title="Delete node"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteGraphNode(node.id);
                              }}
                              className="p-0.5 text-[#8C94A0] hover:text-rose-300 cursor-pointer"
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="text-[10.5px] font-medium text-[#F0F2F5] truncate leading-tight">
                          {node.label}
                        </div>
                        <div className="text-[8.5px] font-mono text-[#7E8692] truncate">
                          {subtitle}
                        </div>
                      </div>

                      {/* Port target hints for Merge node during wiring */}
                      {wiringFromNodeId && wiringFromNodeId !== node.id && node.type === 'merge' && (
                        <div className="absolute -left-14 top-1 flex flex-col gap-1 z-30">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              connectNodes(wiringFromNodeId, node.id, 'fg');
                            }}
                            className="px-1.5 py-0.5 rounded bg-[#C8A96E] text-[#111316] text-[8.5px] font-mono font-semibold cursor-pointer"
                          >
                            → FG
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              connectNodes(wiringFromNodeId, node.id, 'bg');
                            }}
                            className="px-1.5 py-0.5 rounded bg-[#2A3038] border border-white/[0.2] text-[#F0F2F5] text-[8.5px] font-mono cursor-pointer"
                          >
                            → BG
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
});
