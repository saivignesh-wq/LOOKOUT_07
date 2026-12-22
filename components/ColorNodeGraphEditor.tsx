import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderPlus,
  GitBranch,
  Plus,
  Power,
} from 'lucide-react';
import {
  addColorNodeToGraph,
  autoLayoutColorNodeGraph,
  COLOR_NODE_CATALOG,
  connectColorNodes,
  createColorGraphNode,
  createColorNodeGroup,
  deleteColorNodesFromGraph,
  disconnectColorEdge,
  duplicateColorNodeInGraph,
  evaluateColorNodeThumbnails,
  getColorNodeDependencies,
  getColorNodeSpec,
  moveColorNodesInGraph,
  normalizeColorNodeGraph,
  ungroupColorNodeGroup,
  validateColorNodeGraph,
} from '../engine/colorNodeGraph';
import { playbackStore } from '../engine/playbackStore';
import {
  pushGraphHistory,
  redoGraphHistory,
  undoGraphHistory,
  type GraphHistoryState,
} from '../engine/unifiedNodeGraph';
import type { ClipMaskLayer, ColorGraphNode, ColorNodeGraph, ColorNodeType } from '../engine/types';
import { PrecisionSlider } from './PrecisionControl';
import {
  SpatialNodeGraphCanvas,
  type SpatialEdgeView,
  type SpatialNodeView,
  type SpatialPortDef,
} from './SpatialNodeGraphCanvas';

const NodeThumbCanvas = memo(function NodeThumbCanvas({
  rgba,
  width = 48,
  height = 27,
}: {
  rgba?: Uint8ClampedArray;
  width?: number;
  height?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !rgba || rgba.length < width * height * 4) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(width, height);
    img.data.set(rgba.subarray(0, width * height * 4));
    ctx.putImageData(img, 0, 0);
  }, [rgba, width, height]);
  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      className="w-full h-9 rounded border border-white/10 bg-[#0A0C0F] object-cover block"
    />
  );
});

interface ColorNodeGraphEditorProps {
  graph?: ColorNodeGraph;
  clipMasks?: ClipMaskLayer[];
  onChange: (next: ColorNodeGraph) => void;
}

export const ColorNodeGraphEditor = memo(function ColorNodeGraphEditor({
  graph,
  clipMasks = [],
  onChange,
}: ColorNodeGraphEditorProps) {
  const activeGraph = useMemo(() => normalizeColorNodeGraph(graph), [graph]);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const first =
      activeGraph.nodes.find((n) => n.type !== 'source' && n.type !== 'output')?.id ??
      activeGraph.nodes[0]?.id ??
      'cnode-source';
    return [first];
  });
  const [addType, setAddType] = useState<ColorNodeType>('primary');
  const [connectError, setConnectError] = useState<string | null>(null);
  const [scopeSample, setScopeSample] = useState<ImageData | null>(() => playbackStore.getScopeFrame());
  const [history, setHistory] = useState<GraphHistoryState<ColorNodeGraph>>(() => ({
    past: [],
    present: activeGraph,
    future: [],
  }));
  const activeGraphRef = useRef(activeGraph);
  activeGraphRef.current = activeGraph;

  useEffect(() => {
    const unsub = playbackStore.subscribeScopes((frame) => {
      if (frame) setScopeSample(frame);
    });
    return unsub;
  }, []);

  const validation = useMemo(() => validateColorNodeGraph(activeGraph), [activeGraph]);
  const cycleSet = useMemo(() => new Set(validation.cycleNodeIds ?? []), [validation.cycleNodeIds]);
  const thumbnails = useMemo(
    () => evaluateColorNodeThumbnails(activeGraph, scopeSample, 48, 27),
    [activeGraph, scopeSample]
  );

  const primaryId = selectedIds[0] ?? activeGraph.nodes[0]?.id ?? '';
  const selectedNode = activeGraph.nodes.find((n) => n.id === primaryId) ?? activeGraph.nodes[0] ?? null;
  const selectedSpec = selectedNode ? getColorNodeSpec(selectedNode.type) : null;
  const selectedDeps = useMemo(
    () => (selectedNode ? getColorNodeDependencies(activeGraph, selectedNode.id) : { upstream: [], downstream: [] }),
    [activeGraph, selectedNode]
  );
  const upstreamSet = useMemo(() => new Set(selectedDeps.upstream), [selectedDeps.upstream]);
  const downstreamSet = useMemo(() => new Set(selectedDeps.downstream), [selectedDeps.downstream]);

  const commit = useCallback(
    (next: ColorNodeGraph) => {
      setConnectError(null);
      setHistory((prev) => pushGraphHistory({ ...prev, present: activeGraphRef.current }, next));
      onChange(next);
    },
    [onChange]
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      const synced = { ...prev, present: activeGraphRef.current };
      const undone = undoGraphHistory(synced);
      if (undone !== synced) onChange(undone.present);
      return undone;
    });
  }, [onChange]);

  const handleRedo = useCallback(() => {
    setHistory((prev) => {
      const synced = { ...prev, present: activeGraphRef.current };
      const redone = redoGraphHistory(synced);
      if (redone !== synced) onChange(redone.present);
      return redone;
    });
  }, [onChange]);

  const updateNode = useCallback(
    (nodeId: string, updater: (node: ColorGraphNode) => ColorGraphNode) => {
      const cur = activeGraphRef.current;
      commit({
        ...cur,
        nodes: cur.nodes.map((n) => (n.id === nodeId ? updater(n) : n)),
      });
    },
    [commit]
  );

  const gradeCatalog = useMemo(
    () => COLOR_NODE_CATALOG.filter((c) => c.type !== 'source' && c.type !== 'output'),
    []
  );

  const groupMap = useMemo(
    () => new Map((activeGraph.groups ?? []).map((g) => [g.id, g])),
    [activeGraph.groups]
  );

  const spatialNodes: SpatialNodeView[] = useMemo(
    () =>
      activeGraph.nodes.map((n) => {
        const spec = getColorNodeSpec(n.type);
        const grp = n.groupId ? groupMap.get(n.groupId) : undefined;
        const inputs: SpatialPortDef[] = [];
        if (n.type !== 'source') {
          inputs.push({ name: 'rgba', label: 'In', kind: 'primary', direction: 'input' });
        }
        if (spec.hasSecondInput) {
          inputs.push({ name: 'rgba2', label: 'In 2', kind: 'secondary', direction: 'input' });
        }
        if (spec.hasMatteInput) {
          inputs.push({ name: 'matte', label: 'Key', kind: 'matte', direction: 'input' });
        }
        const outputs: SpatialPortDef[] = [];
        if (n.type !== 'output') {
          outputs.push({
            name: spec.outputsMatte ? 'matte' : 'rgba',
            label: spec.outputsMatte ? 'Matte' : 'Out',
            kind: spec.outputsMatte ? 'matte' : 'primary',
            direction: 'output',
          });
        }
        return {
          id: n.id,
          x: n.x,
          y: n.y,
          title: n.label,
          category: spec.inspectorKind,
          enabled: n.enabled,
          bypassed: n.bypassed,
          locked: n.type === 'source' || n.type === 'output',
          groupId: n.groupId,
          groupName: grp?.name,
          groupDisabled: grp ? !grp.enabled : false,
          inputs,
          outputs,
          preview: <NodeThumbCanvas rgba={thumbnails.get(n.id)} />,
          isCycleNode: cycleSet.has(n.id),
        };
      }),
    [activeGraph.nodes, groupMap, thumbnails, cycleSet]
  );

  const spatialEdges: SpatialEdgeView[] = useMemo(
    () =>
      activeGraph.edges.map((e) => ({
        id: e.id,
        fromNodeId: e.fromNodeId,
        fromPort: e.fromPort,
        toNodeId: e.toNodeId,
        toPort: e.toPort,
        kind: e.fromPort === 'matte' || e.toPort === 'matte' ? 'matte' : e.toPort === 'rgba2' ? 'secondary' : 'primary',
      })),
    [activeGraph.edges]
  );

  const handleMoveCommit = useCallback(
    ({ nodeIds, dx, dy }: { nodeIds: string[]; dx: number; dy: number }) => {
      commit(moveColorNodesInGraph(activeGraphRef.current, nodeIds, dx, dy));
    },
    [commit]
  );

  const handleConnect = useCallback(
    (fromNodeId: string, fromPort: string, toNodeId: string, toPort: string): string | null => {
      const fPort: 'rgba' | 'matte' = fromPort === 'matte' ? 'matte' : 'rgba';
      const tPort: 'rgba' | 'rgba2' | 'matte' =
        toPort === 'matte' ? 'matte' : toPort === 'rgba2' ? 'rgba2' : 'rgba';
      const res = connectColorNodes(activeGraphRef.current, fromNodeId, toNodeId, fPort, tPort);
      if (res.error) {
        setConnectError(res.error);
        return res.error;
      }
      commit(res.graph);
      return null;
    },
    [commit]
  );

  const handleDisconnect = useCallback(
    (edgeId: string) => {
      commit(disconnectColorEdge(activeGraphRef.current, edgeId));
    },
    [commit]
  );

  const handleToggleBypass = useCallback(
    (nodeIds: string[]) => {
      const set = new Set(nodeIds);
      const cur = activeGraphRef.current;
      commit({
        ...cur,
        nodes: cur.nodes.map((n) =>
          set.has(n.id) && n.type !== 'source' && n.type !== 'output'
            ? { ...n, bypassed: !n.bypassed }
            : n
        ),
      });
    },
    [commit]
  );

  const handleDuplicate = useCallback(
    (nodeIds: string[]) => {
      let next = activeGraphRef.current;
      for (const id of nodeIds) {
        next = duplicateColorNodeInGraph(next, id);
      }
      commit(next);
    },
    [commit]
  );

  const handleDelete = useCallback(
    (nodeIds: string[]) => {
      commit(deleteColorNodesFromGraph(activeGraphRef.current, nodeIds));
      setSelectedIds([]);
    },
    [commit]
  );

  const handleGroup = useCallback(
    (nodeIds: string[]) => {
      const editable = nodeIds.filter((id) => {
        const found = activeGraphRef.current.nodes.find((n) => n.id === id);
        return found && found.type !== 'source' && found.type !== 'output';
      });
      if (editable.length === 0) return;
      const { graph: grouped } = createColorNodeGroup(
        activeGraphRef.current,
        editable,
        editable.length > 1 ? `Compound (${editable.length})` : 'Grade Group'
      );
      commit(grouped);
    },
    [commit]
  );

  const handleToggleGroup = useCallback(
    (groupId: string) => {
      const cur = activeGraphRef.current;
      commit({
        ...cur,
        groups: (cur.groups ?? []).map((g) => (g.id === groupId ? { ...g, enabled: !g.enabled } : g)),
      });
    },
    [commit]
  );

  const handleAddNodeAt = useCallback(
    (x: number, y: number) => {
      const cur = activeGraphRef.current;
      const node = createColorGraphNode(addType, x, y);
      commit({ ...cur, enabled: true, nodes: [...cur.nodes, node] });
      setSelectedIds([node.id]);
    },
    [addType, commit]
  );

  const handleAutoLayout = useCallback(() => {
    commit(autoLayoutColorNodeGraph(activeGraphRef.current));
  }, [commit]);

  return (
    <div data-testid="color-node-graph-editor" className="h-full flex gap-2 min-h-0 overflow-hidden">
      <SpatialNodeGraphCanvas
        nodes={spatialNodes}
        edges={spatialEdges}
        groups={activeGraph.groups ?? []}
        selectedNodeIds={selectedIds}
        onSelectNodes={(ids) => setSelectedIds(ids)}
        upstreamIds={upstreamSet}
        downstreamIds={downstreamSet}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onMoveNodesCommit={handleMoveCommit}
        onConnect={handleConnect}
        onDisconnectEdge={handleDisconnect}
        onToggleBypass={handleToggleBypass}
        onDuplicateNodes={handleDuplicate}
        onDeleteNodes={handleDelete}
        onGroupNodes={handleGroup}
        onToggleGroupEnabled={handleToggleGroup}
        onAutoLayout={handleAutoLayout}
        onAddNodeAt={handleAddNodeAt}
        statusError={connectError ?? (!validation.valid ? validation.errors[0] : null)}
        onClearError={() => setConnectError(null)}
        nodeWidth={192}
        nodeHeightEstimate={142}
        emptyAddLabel={`Add ${getColorNodeSpec(addType).label} Here`}
        toolbarLeft={
          <>
            <button
              type="button"
              onClick={() => commit({ ...activeGraph, enabled: !activeGraph.enabled })}
              className={`h-6 px-2 rounded text-[10px] font-mono flex items-center gap-1 cursor-pointer border whitespace-nowrap ${
                activeGraph.enabled
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-[#20242B] text-[#A5ABB3] border-[#303740]'
              }`}
              title="Enable executable serial & parallel Colour Node Graph"
            >
              <Power className="w-3 h-3" />
              <span>{activeGraph.enabled ? 'Graph On' : 'Enable Graph'}</span>
            </button>
            <select
              aria-label="Colour node type to add"
              value={addType}
              onChange={(e) => setAddType(e.target.value as ColorNodeType)}
              className="h-6 px-1.5 rounded bg-[#101216] border border-[#2C333C] text-[10px] text-[#E5E8EC] cursor-pointer max-w-[155px]"
            >
              {gradeCatalog.map((item) => (
                <option key={item.type} value={item.type} className="bg-[#16191F]">
                  {item.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                const { graph: next, node } = addColorNodeToGraph({ ...activeGraph, enabled: true }, addType, true);
                commit(next);
                setSelectedIds([node.id]);
              }}
              className="h-6 px-2 rounded graphite-btn-active text-[10px] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3" />
              <span>Add Node</span>
            </button>
          </>
        }
        toolbarRight={
          <span className="text-[9.5px] font-mono tabular-nums text-[#7C8591] px-1 whitespace-nowrap">
            {activeGraph.nodes.length}N · {activeGraph.edges.length}E
          </span>
        }
      />

      {/* Right: Context-Sensitive Colour Node Inspector */}
      <aside className="w-64 shrink-0 rounded-lg bg-[#16191F] border border-[#2C333C] flex flex-col overflow-hidden">
        <div className="h-8 px-2.5 border-b border-[#252B33] flex items-center justify-between gap-1">
          <span className="text-[10.5px] font-medium text-[#E5E8EC] flex items-center gap-1.5 truncate">
            <GitBranch className="w-3 h-3 text-[#A5ABB3] shrink-0" />
            <span className="truncate">{selectedSpec ? `${selectedSpec.inspectorKind} Inspector` : 'Node Inspector'}</span>
          </span>
          {selectedNode && selectedNode.type !== 'source' && selectedNode.type !== 'output' && (
            <button
              type="button"
              onClick={() => handleGroup(selectedIds.length > 0 ? selectedIds : [selectedNode.id])}
              title="Group selected colour node(s)"
              className="h-5 text-[9.5px] px-1.5 rounded bg-[#222730] border border-[#303740] text-[#CFD4DC] hover:text-white flex items-center gap-1 cursor-pointer shrink-0"
            >
              <FolderPlus className="w-2.5 h-2.5" />
              <span>{selectedIds.length > 1 ? `Grp (${selectedIds.length})` : 'Grp'}</span>
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
          {!selectedNode || !selectedSpec ? (
            <p className="text-[11px] text-[#737D88]">Select a colour node to inspect its parameters.</p>
          ) : (
            <>
              <input
                type="text"
                aria-label="Colour node name"
                value={selectedNode.label}
                onChange={(e) => updateNode(selectedNode.id, (n) => ({ ...n, label: e.target.value }))}
                className="w-full h-7 px-2 rounded bg-[#101216] border border-[#2C333C] text-[11px] font-medium text-[#F1F2F4] focus:outline-none focus:border-[#8298B0]"
              />
              <div className="flex items-center justify-between text-[9.5px] font-mono tabular-nums text-[#7C8591]">
                <span>X {Math.round(selectedNode.x)} · Y {Math.round(selectedNode.y)}</span>
                <span>{activeGraph.edges.filter((e) => e.toNodeId === selectedNode.id).length} in · {activeGraph.edges.filter((e) => e.fromNodeId === selectedNode.id).length} out</span>
              </div>

              {selectedNode.type === 'mask-link' && (
                <label className="block space-y-1 text-[10.5px]">
                  <span className="text-[#A5ABB3]">Linked Edit / VFX Mask or Roto</span>
                  <select
                    value={selectedNode.linkedMaskId ?? ''}
                    onChange={(e) =>
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        linkedMaskId: e.target.value || undefined,
                      }))
                    }
                    className="w-full h-7 px-1.5 rounded bg-[#101216] border border-[#2C333C] text-[10.5px] text-[#F1F2F4]"
                  >
                    <option value="">Auto (First Active Clip Mask/Roto)</option>
                    {clipMasks.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.shape})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {selectedNode.type !== 'source' && (
                <PrecisionSlider
                  label="Key Output Gain"
                  value={Math.round((selectedNode.opacity ?? 1) * 100)}
                  min={0}
                  max={100}
                  step={1}
                  defaultValue={100}
                  unit="%"
                  onChange={(pct) => updateNode(selectedNode.id, (n) => ({ ...n, opacity: pct / 100 }))}
                />
              )}

              {selectedSpec.params.map((specParam) => (
                <PrecisionSlider
                  key={specParam.key}
                  label={specParam.label}
                  value={selectedNode.params[specParam.key] ?? specParam.defaultValue}
                  min={specParam.min}
                  max={specParam.max}
                  step={specParam.step}
                  defaultValue={specParam.defaultValue}
                  unit={specParam.unit ?? ''}
                  onChange={(nextVal) =>
                    updateNode(selectedNode.id, (n) => ({
                      ...n,
                      params: { ...n.params, [specParam.key]: nextVal },
                    }))
                  }
                />
              ))}

              {(activeGraph.groups ?? []).length > 0 && (
                <div className="pt-2 border-t border-[#2A3038] space-y-1.5">
                  <div className="text-[9.5px] font-mono text-[#8C95A2]">
                    Node Groups ({activeGraph.groups!.length})
                  </div>
                  {activeGraph.groups!.map((grp) => (
                    <div
                      key={grp.id}
                      className="flex items-center justify-between gap-1 px-2 py-1 rounded bg-[#101216] border border-[#2A3038] text-[10px]"
                    >
                      <span className="truncate text-[#E5E8EC]">{grp.name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleGroup(grp.id)}
                          className={`px-1.5 py-0.5 rounded font-mono text-[8.5px] cursor-pointer ${
                            grp.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-[#20242B] text-[#7D8694]'
                          }`}
                        >
                          {grp.enabled ? 'ON' : 'OFF'}
                        </button>
                        <button
                          type="button"
                          onClick={() => commit(ungroupColorNodeGroup(activeGraph, grp.id))}
                          className="px-1.5 py-0.5 rounded bg-[#20242B] text-[#AAB1BA] hover:text-red-300 font-mono text-[8.5px] cursor-pointer"
                        >
                          Ungrp
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
});
