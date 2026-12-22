import { memo, useCallback, useMemo, useRef, useState } from 'react';
import {
  Activity,
  FolderPlus,
  Plus,
  Power,
  Sliders,
} from 'lucide-react';
import {
  addAudioNodeToGraph,
  AUDIO_NODE_CATALOG,
  autoLayoutAudioNodeGraph,
  connectAudioNodes,
  createAudioGraphNode,
  createAudioNodeGroup,
  deleteAudioNodesFromGraph,
  disconnectAudioEdge,
  duplicateAudioNodeInGraph,
  executeAudioNodeGraph,
  getAudioNodeDependencies,
  getAudioNodeSpec,
  moveAudioNodesInGraph,
  normalizeAudioNodeGraph,
  ungroupAudioNodeGroup,
  validateAudioNodeGraph,
} from '../engine/audioNodeGraph';
import { createStereoBuffer, type BroadcastLoudnessMetrics } from '../engine/audioPostEngine';
import {
  pushGraphHistory,
  redoGraphHistory,
  undoGraphHistory,
  type GraphHistoryState,
} from '../engine/unifiedNodeGraph';
import type { AudioGraphNode, AudioNodeGraph, AudioNodeType } from '../engine/types';
import { PrecisionSlider } from './PrecisionControl';
import {
  SpatialNodeGraphCanvas,
  type SpatialEdgeView,
  type SpatialNodeView,
} from './SpatialNodeGraphCanvas';

interface AudioNodeGraphEditorProps {
  graph?: AudioNodeGraph;
  onChange: (next: AudioNodeGraph) => void;
}

export const AudioNodeGraphEditor = memo(function AudioNodeGraphEditor({
  graph,
  onChange,
}: AudioNodeGraphEditorProps) {
  const activeGraph = useMemo(() => normalizeAudioNodeGraph(graph), [graph]);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const first =
      activeGraph.nodes.find((n) => n.type !== 'audio-input' && n.type !== 'master-output')?.id ??
      activeGraph.nodes[0]?.id ??
      'anode-input';
    return [first];
  });
  const [addType, setAddType] = useState<AudioNodeType>('parametric-eq');
  const [connectError, setConnectError] = useState<string | null>(null);
  const [lastMetrics, setLastMetrics] = useState<BroadcastLoudnessMetrics | null>(null);
  const [history, setHistory] = useState<GraphHistoryState<AudioNodeGraph>>(() => ({
    past: [],
    present: activeGraph,
    future: [],
  }));
  const activeGraphRef = useRef(activeGraph);
  activeGraphRef.current = activeGraph;

  const validation = useMemo(() => validateAudioNodeGraph(activeGraph), [activeGraph]);
  const cycleSet = useMemo(() => new Set(validation.cycleNodeIds ?? []), [validation.cycleNodeIds]);
  const primaryId = selectedIds[0] ?? activeGraph.nodes[0]?.id ?? '';
  const selectedNode = activeGraph.nodes.find((n) => n.id === primaryId) ?? activeGraph.nodes[0] ?? null;
  const selectedSpec = selectedNode ? getAudioNodeSpec(selectedNode.type) : null;
  const selectedDeps = useMemo(
    () => (selectedNode ? getAudioNodeDependencies(activeGraph, selectedNode.id) : { upstream: [], downstream: [] }),
    [activeGraph, selectedNode]
  );
  const upstreamSet = useMemo(() => new Set(selectedDeps.upstream), [selectedDeps.upstream]);
  const downstreamSet = useMemo(() => new Set(selectedDeps.downstream), [selectedDeps.downstream]);

  const commit = useCallback(
    (next: AudioNodeGraph) => {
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
    (nodeId: string, updater: (node: AudioGraphNode) => AudioGraphNode) => {
      const cur = activeGraphRef.current;
      commit({
        ...cur,
        nodes: cur.nodes.map((n) => (n.id === nodeId ? updater(n) : n)),
      });
    },
    [commit]
  );

  const dspCatalog = useMemo(
    () => AUDIO_NODE_CATALOG.filter((item) => item.type !== 'audio-input' && item.type !== 'master-output'),
    []
  );

  const groupMap = useMemo(
    () => new Map((activeGraph.groups ?? []).map((g) => [g.id, g])),
    [activeGraph.groups]
  );

  const spatialNodes: SpatialNodeView[] = useMemo(
    () =>
      activeGraph.nodes.map((n) => {
        const spec = getAudioNodeSpec(n.type);
        const grp = n.groupId ? groupMap.get(n.groupId) : undefined;
        const inputs = [];
        if (n.type !== 'audio-input') {
          inputs.push({ name: 'stereo', label: 'Stereo', kind: 'primary' as const, direction: 'input' as const });
        }
        if (spec.hasAuxInput) {
          inputs.push({ name: 'aux', label: 'Aux Return', kind: 'aux' as const, direction: 'input' as const });
        }
        const outputs =
          n.type !== 'master-output'
            ? [{ name: 'stereo', label: 'Out', kind: 'primary' as const, direction: 'output' as const }]
            : [];
        return {
          id: n.id,
          x: n.x,
          y: n.y,
          title: n.label,
          category: spec.inspectorKind,
          enabled: n.enabled,
          bypassed: n.bypassed,
          locked: n.type === 'audio-input' || n.type === 'master-output',
          groupId: n.groupId,
          groupName: grp?.name,
          groupDisabled: grp ? !grp.enabled : false,
          inputs,
          outputs,
          isCycleNode: cycleSet.has(n.id),
        };
      }),
    [activeGraph.nodes, groupMap, cycleSet]
  );

  const spatialEdges: SpatialEdgeView[] = useMemo(
    () =>
      activeGraph.edges.map((e) => ({
        id: e.id,
        fromNodeId: e.fromNodeId,
        fromPort: e.fromPort,
        toNodeId: e.toNodeId,
        toPort: e.toPort,
        kind: e.toPort === 'aux' ? 'aux' : 'primary',
      })),
    [activeGraph.edges]
  );

  const handleMoveCommit = useCallback(
    ({ nodeIds, dx, dy }: { nodeIds: string[]; dx: number; dy: number }) => {
      commit(moveAudioNodesInGraph(activeGraphRef.current, nodeIds, dx, dy));
    },
    [commit]
  );

  const handleConnect = useCallback(
    (fromNodeId: string, _fromPort: string, toNodeId: string, toPort: string): string | null => {
      const targetPort: 'stereo' | 'aux' = toPort === 'aux' ? 'aux' : 'stereo';
      const res = connectAudioNodes(activeGraphRef.current, fromNodeId, toNodeId, targetPort);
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
      commit(disconnectAudioEdge(activeGraphRef.current, edgeId));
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
          set.has(n.id) && n.type !== 'audio-input' && n.type !== 'master-output'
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
        next = duplicateAudioNodeInGraph(next, id);
      }
      commit(next);
    },
    [commit]
  );

  const handleDelete = useCallback(
    (nodeIds: string[]) => {
      commit(deleteAudioNodesFromGraph(activeGraphRef.current, nodeIds));
      setSelectedIds([]);
    },
    [commit]
  );

  const handleGroup = useCallback(
    (nodeIds: string[]) => {
      const editable = nodeIds.filter((id) => {
        const found = activeGraphRef.current.nodes.find((n) => n.id === id);
        return found && found.type !== 'audio-input' && found.type !== 'master-output';
      });
      if (editable.length === 0) return;
      const { graph: grouped } = createAudioNodeGroup(
        activeGraphRef.current,
        editable,
        editable.length > 1 ? `Bus Group (${editable.length})` : 'Audio Bus Group'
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
      const node = createAudioGraphNode(addType, x, y);
      commit({ ...cur, enabled: true, nodes: [...cur.nodes, node] });
      setSelectedIds([node.id]);
    },
    [addType, commit]
  );

  const handleAutoLayout = useCallback(() => {
    commit(autoLayoutAudioNodeGraph(activeGraphRef.current));
  }, [commit]);

  const runSignalAudit = () => {
    const testBuf = createStereoBuffer(2.0, 48000);
    for (let i = 0; i < testBuf.left.length; i++) {
      const t = i / 48000;
      const env = 0.5 + 0.5 * Math.sin(t * 2.5);
      const s = (Math.sin(2 * Math.PI * 220 * t) * 0.4 + Math.sin(2 * Math.PI * 1100 * t) * 0.2) * env;
      testBuf.left[i] = s * 0.35;
      testBuf.right[i] = s * 0.35;
    }
    const res = executeAudioNodeGraph({ ...activeGraph, enabled: true }, testBuf);
    setLastMetrics(res.outputMetrics);
  };

  return (
    <div data-testid="audio-node-graph-editor" className="h-full flex gap-2 min-h-0 overflow-hidden">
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
        nodeHeightEstimate={96}
        emptyAddLabel={`Add ${getAudioNodeSpec(addType).label} Here`}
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
            >
              <Power className="w-3 h-3" />
              <span>{activeGraph.enabled ? 'Graph On' : 'Enable Graph'}</span>
            </button>
            <select
              aria-label="Audio DSP node type to add"
              value={addType}
              onChange={(e) => setAddType(e.target.value as AudioNodeType)}
              className="h-6 px-1.5 rounded bg-[#101216] border border-[#2C333C] text-[10px] text-[#E5E8EC] cursor-pointer max-w-[155px]"
            >
              {dspCatalog.map((item) => (
                <option key={item.type} value={item.type} className="bg-[#16191F]">
                  {item.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                const { graph: next, node } = addAudioNodeToGraph({ ...activeGraph, enabled: true }, addType);
                commit(next);
                setSelectedIds([node.id]);
              }}
              className="h-6 px-2 rounded graphite-btn-active text-[10px] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3" />
              <span>Add DSP</span>
            </button>
          </>
        }
        toolbarRight={
          <button
            type="button"
            onClick={runSignalAudit}
            className="h-6 px-2 rounded bg-[#222730] hover:bg-[#2E3541] border border-white/10 text-[9.5px] font-mono text-[#E5E8EC] flex items-center gap-1 cursor-pointer whitespace-nowrap"
            title="Run live DSP signal pass and measure ITU-R BS.1770-4 loudness"
          >
            <Activity className="w-3 h-3" />
            <span>
              {lastMetrics
                ? `${lastMetrics.integratedLufs.toFixed(1)} LUFS`
                : 'Measure'}
            </span>
          </button>
        }
      />

      {/* Right: Context-Sensitive Audio DSP Inspector */}
      <aside className="w-64 shrink-0 rounded-lg bg-[#16191F] border border-[#2C333C] flex flex-col overflow-hidden">
        <div className="h-8 px-2.5 border-b border-[#252B33] flex items-center justify-between gap-1">
          <span className="text-[10.5px] font-medium text-[#E5E8EC] flex items-center gap-1.5 truncate">
            <Sliders className="w-3 h-3 text-[#A5ABB3] shrink-0" />
            <span className="truncate">{selectedSpec ? `${selectedSpec.inspectorKind} Inspector` : 'Audio Node'}</span>
          </span>
          {selectedNode && selectedNode.type !== 'audio-input' && selectedNode.type !== 'master-output' && (
            <button
              type="button"
              onClick={() => handleGroup(selectedIds.length > 0 ? selectedIds : [selectedNode.id])}
              className="h-5 text-[9.5px] px-1.5 rounded bg-[#222730] border border-[#303740] text-[#CFD4DC] hover:text-white flex items-center gap-1 cursor-pointer shrink-0"
            >
              <FolderPlus className="w-2.5 h-2.5" />
              <span>{selectedIds.length > 1 ? `Grp (${selectedIds.length})` : 'Grp'}</span>
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
          {!selectedNode || !selectedSpec ? (
            <p className="text-[11px] text-[#737D88]">Select an audio DSP node to inspect.</p>
          ) : (
            <>
              <input
                type="text"
                aria-label="Audio node name"
                value={selectedNode.label}
                onChange={(e) => updateNode(selectedNode.id, (n) => ({ ...n, label: e.target.value }))}
                className="w-full h-7 px-2 rounded bg-[#101216] border border-[#2C333C] text-[11px] font-medium text-[#F1F2F4] focus:outline-none focus:border-[#8298B0]"
              />
              <div className="flex items-center justify-between text-[9.5px] font-mono tabular-nums text-[#7C8591]">
                <span>X {Math.round(selectedNode.x)} · Y {Math.round(selectedNode.y)}</span>
                <span>{activeGraph.edges.filter((e) => e.toNodeId === selectedNode.id).length} in · {activeGraph.edges.filter((e) => e.fromNodeId === selectedNode.id).length} out</span>
              </div>

              {selectedSpec.params.map((sp) => (
                <PrecisionSlider
                  key={sp.key}
                  label={sp.label}
                  value={selectedNode.params[sp.key] ?? sp.defaultValue}
                  min={sp.min}
                  max={sp.max}
                  step={sp.step}
                  defaultValue={sp.defaultValue}
                  unit={sp.unit ?? ''}
                  onChange={(v) =>
                    updateNode(selectedNode.id, (n) => ({
                      ...n,
                      params: { ...n.params, [sp.key]: v },
                    }))
                  }
                />
              ))}

              {selectedSpec.params.length === 0 && (
                <p className="text-[10.5px] text-[#8C95A2] leading-relaxed">
                  {selectedNode.type === 'metering'
                    ? 'Taps live stereo signal for ITU-R BS.1770-4 Integrated, Short-Term, Momentary LUFS and 4x True Peak metering.'
                    : 'Routes raw clip stereo waveform into the Audio Signal Graph.'}
                </p>
              )}

              {(activeGraph.groups ?? []).length > 0 && (
                <div className="pt-2 border-t border-[#2A3038] space-y-1.5">
                  <div className="text-[9.5px] font-mono text-[#8C95A2]">
                    Groups ({activeGraph.groups!.length})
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
                          onClick={() => commit(ungroupAudioNodeGroup(activeGraph, grp.id))}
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
