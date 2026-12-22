import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  FolderPlus,
  LayoutGrid,
  Maximize2,
  Redo2,
  Search,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { WorkspaceContextMenu, type ContextMenuEntry } from './WorkspaceContextMenu';

export interface SpatialPortDef {
  name: string;
  label: string;
  kind: 'primary' | 'secondary' | 'matte' | 'aux';
  direction: 'input' | 'output';
}

export interface SpatialNodeView {
  id: string;
  x: number;
  y: number;
  title: string;
  category: string;
  enabled: boolean;
  bypassed: boolean;
  locked?: boolean; // e.g. Source / Output
  groupId?: string | null;
  groupName?: string;
  groupDisabled?: boolean;
  inputs: SpatialPortDef[];
  outputs: SpatialPortDef[];
  preview?: ReactNode;
  footerMeta?: ReactNode;
  isCycleNode?: boolean;
}

export interface SpatialEdgeView {
  id: string;
  fromNodeId: string;
  fromPort: string;
  toNodeId: string;
  toPort: string;
  kind: 'primary' | 'secondary' | 'matte' | 'aux';
}

export interface SpatialGroupView {
  id: string;
  name: string;
  enabled: boolean;
}

interface SpatialNodeGraphCanvasProps {
  testId?: string;
  nodes: SpatialNodeView[];
  edges: SpatialEdgeView[];
  groups?: SpatialGroupView[];
  selectedNodeIds: string[];
  onSelectNodes: (ids: string[], primaryId?: string) => void;
  upstreamIds?: ReadonlySet<string>;
  downstreamIds?: ReadonlySet<string>;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onMoveNodesCommit: (deltas: { nodeIds: string[]; dx: number; dy: number }) => void;
  onConnect: (fromNodeId: string, fromPort: string, toNodeId: string, toPort: string) => string | null;
  onDisconnectEdge: (edgeId: string) => void;
  onToggleBypass?: (nodeIds: string[]) => void;
  onDuplicateNodes?: (nodeIds: string[]) => void;
  onDeleteNodes?: (nodeIds: string[]) => void;
  onGroupNodes?: (nodeIds: string[]) => void;
  onToggleGroupEnabled?: (groupId: string) => void;
  onAutoLayout?: () => void;
  onAddNodeAt?: (x: number, y: number) => void;
  toolbarLeft?: ReactNode;
  toolbarRight?: ReactNode;
  statusError?: string | null;
  onClearError?: () => void;
  nodeWidth?: number;
  nodeHeightEstimate?: number;
  emptyAddLabel?: string;
}

const PORT_STROKE: Record<SpatialEdgeView['kind'], string> = {
  primary: '#9AA4B2',
  secondary: '#8298B0',
  matte: '#D4A154',
  aux: '#68B28E',
};

const PORT_DOT_CLASS: Record<SpatialPortDef['kind'], string> = {
  primary: 'bg-[#D0D5DC] border-[#0E1014]',
  secondary: 'bg-[#8298B0] border-[#0E1014]',
  matte: 'bg-[#D4A154] border-[#0E1014]',
  aux: 'bg-[#68B28E] border-[#0E1014]',
};

const HEADER_H = 26;
const PORT_ROW_START = 38;
const PORT_ROW_STEP = 18;

function getPortOffset(
  node: SpatialNodeView,
  direction: 'input' | 'output',
  portName: string,
  nodeWidth: number,
  previewExtra: number
): { x: number; y: number } {
  const list = direction === 'input' ? node.inputs : node.outputs;
  const idx = Math.max(0, list.findIndex((p) => p.name === portName));
  return {
    x: direction === 'input' ? node.x : node.x + nodeWidth,
    y: node.y + HEADER_H + previewExtra + 18 + idx * PORT_ROW_STEP,
  };
}

function buildBezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.abs(x2 - x1);
  const c = Math.max(46, Math.min(200, dx * 0.52));
  const sx = x2 >= x1 ? x1 + c : x1 + Math.max(60, c * 0.7);
  const tx = x2 >= x1 ? x2 - c : x2 - Math.max(60, c * 0.7);
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${sx.toFixed(1)} ${y1.toFixed(1)}, ${tx.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

export const SpatialNodeGraphCanvas = memo(function SpatialNodeGraphCanvas({
  testId,
  nodes,
  edges,
  groups = [],
  selectedNodeIds,
  onSelectNodes,
  upstreamIds,
  downstreamIds,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onMoveNodesCommit,
  onConnect,
  onDisconnectEdge,
  onToggleBypass,
  onDuplicateNodes,
  onDeleteNodes,
  onGroupNodes,
  onToggleGroupEnabled,
  onAutoLayout,
  onAddNodeAt,
  toolbarLeft,
  toolbarRight,
  statusError,
  onClearError,
  nodeWidth = 188,
  nodeHeightEstimate = 112,
  emptyAddLabel = 'Add Node Here',
}: SpatialNodeGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 24, y: 24 });
  const [zoom, setZoom] = useState(1);
  const [dragOffset, setDragOffset] = useState<{ nodeIds: Set<string>; dx: number; dy: number } | null>(null);
  const [wireDrag, setWireDrag] = useState<{
    fromNodeId: string;
    fromPort: string;
    kind: SpatialEdgeView['kind'];
    x: number;
    y: number;
  } | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [showMinimap, setShowMinimap] = useState(true);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuEntry[];
  } | null>(null);

  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const effectiveError = localError ?? statusError ?? null;

  const panRef = useRef(pan);
  const zoomRef = useRef(zoom);
  panRef.current = pan;
  zoomRef.current = zoom;

  const rafRef = useRef(0);
  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const clientToWorld = useCallback((clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - panRef.current.x) / zoomRef.current,
      y: (clientY - rect.top - panRef.current.y) / zoomRef.current,
    };
  }, []);

  const fitToView = useCallback(() => {
    const el = containerRef.current;
    if (!el || nodes.length === 0) return;
    const vw = Math.max(240, el.clientWidth);
    const vh = Math.max(160, el.clientHeight);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + nodeWidth);
      maxY = Math.max(maxY, n.y + nodeHeightEstimate);
    }
    const pad = 44;
    const gw = Math.max(120, maxX - minX + pad * 2);
    const gh = Math.max(100, maxY - minY + pad * 2);
    const nextZoom = Math.max(0.32, Math.min(1.35, Math.min(vw / gw, vh / gh)));
    const nextX = (vw - (maxX - minX) * nextZoom) * 0.5 - minX * nextZoom;
    const nextY = (vh - (maxY - minY) * nextZoom) * 0.5 - minY * nextZoom;
    setZoom(nextZoom);
    setPan({ x: Math.round(nextX), y: Math.round(nextY) });
  }, [nodes, nodeWidth, nodeHeightEstimate]);

  // Initial fit on mount so graphs with arbitrary coordinates frame cleanly
  const didAutoFitRef = useRef(false);
  useEffect(() => {
    if (!didAutoFitRef.current && nodes.length > 0 && containerRef.current) {
      didAutoFitRef.current = true;
      requestAnimationFrame(() => fitToView());
    }
  }, [nodes.length, fitToView]);

  const zoomAtCenter = useCallback((factor: number) => {
    const el = containerRef.current;
    if (!el) return;
    const cx = el.clientWidth * 0.5;
    const cy = el.clientHeight * 0.5;
    const prevZ = zoomRef.current;
    const nextZ = Math.max(0.25, Math.min(2.4, prevZ * factor));
    const wx = (cx - panRef.current.x) / prevZ;
    const wy = (cy - panRef.current.y) / prevZ;
    setZoom(nextZ);
    setPan({ x: Math.round(cx - wx * nextZ), y: Math.round(cy - wy * nextZ) });
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
        setPan((p) => ({ x: p.x - e.deltaY, y: p.y - e.deltaX }));
        return;
      }
      const prevZ = zoomRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextZ = Math.max(0.25, Math.min(2.4, prevZ * factor));
      const wx = (lx - panRef.current.x) / prevZ;
      const wy = (ly - panRef.current.y) / prevZ;
      setZoom(nextZ);
      setPan({ x: Math.round(lx - wx * nextZ), y: Math.round(ly - wy * nextZ) });
    }
  }, []);

  const focusNode = useCallback(
    (nodeId: string) => {
      const n = nodeMap.get(nodeId);
      const el = containerRef.current;
      if (!n || !el) return;
      const z = Math.max(0.65, zoomRef.current);
      setZoom(z);
      setPan({
        x: Math.round(el.clientWidth * 0.5 - (n.x + nodeWidth * 0.5) * z),
        y: Math.round(el.clientHeight * 0.5 - (n.y + nodeHeightEstimate * 0.5) * z),
      });
      onSelectNodes([nodeId], nodeId);
    },
    [nodeMap, nodeWidth, nodeHeightEstimate, onSelectNodes]
  );

  // Canvas pointer down: middle-drag/Alt-drag pans; left-drag on empty canvas box-selects
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2) return;
    if ((e.target as HTMLElement).closest('[data-graph-node="true"], button, input, select')) return;
    setContextMenu(null);
    setLocalError(null);
    onClearError?.();

    const isPanMode = e.button === 1 || e.altKey || e.metaKey;
    const startX = e.clientX;
    const startY = e.clientY;

    if (isPanMode) {
      e.preventDefault();
      const initPan = { ...panRef.current };
      const onMove = (ev: PointerEvent) => {
        setPan({ x: initPan.x + (ev.clientX - startX), y: initPan.y + (ev.clientY - startY) });
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', cleanup);
        window.removeEventListener('pointercancel', cleanup);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', cleanup);
      window.addEventListener('pointercancel', cleanup);
      return;
    }

    // Marquee box selection
    const w0 = clientToWorld(startX, startY);
    if (!e.shiftKey) onSelectNodes([]);
    setMarquee({ x0: w0.x, y0: w0.y, x1: w0.x, y1: w0.y });
    let latestBox = { x0: w0.x, y0: w0.y, x1: w0.x, y1: w0.y };
    const onMove = (ev: PointerEvent) => {
      const w1 = clientToWorld(ev.clientX, ev.clientY);
      latestBox = { x0: w0.x, y0: w0.y, x1: w1.x, y1: w1.y };
      setMarquee(latestBox);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      const minX = Math.min(latestBox.x0, latestBox.x1);
      const maxX = Math.max(latestBox.x0, latestBox.x1);
      const minY = Math.min(latestBox.y0, latestBox.y1);
      const maxY = Math.max(latestBox.y0, latestBox.y1);
      if (maxX - minX > 6 || maxY - minY > 6) {
        const hit = nodes
          .filter(
            (n) =>
              n.x + nodeWidth >= minX &&
              n.x <= maxX &&
              n.y + nodeHeightEstimate >= minY &&
              n.y <= maxY
          )
          .map((n) => n.id);
        if (hit.length > 0) {
          onSelectNodes(hit, hit[0]);
        }
      }
      setMarquee(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  // Node drag (supports multi-node movement smoothly via transient dragOffset)
  const startNodeDrag = (e: React.PointerEvent<HTMLDivElement>, node: SpatialNodeView) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, [data-port-socket="true"], input, select')) return;
    e.stopPropagation();
    setContextMenu(null);
    containerRef.current?.focus({ preventScroll: true });

    let nextIds: string[];
    if (e.shiftKey) {
      if (selectedSet.has(node.id)) {
        nextIds = selectedNodeIds.filter((id) => id !== node.id);
      } else {
        nextIds = [...selectedNodeIds, node.id];
      }
      onSelectNodes(nextIds, node.id);
    } else if (!selectedSet.has(node.id)) {
      nextIds = [node.id];
      onSelectNodes(nextIds, node.id);
    } else {
      nextIds = [...selectedNodeIds];
    }

    const dragSet = new Set(nextIds.includes(node.id) ? nextIds : [node.id]);
    const startX = e.clientX;
    const startY = e.clientY;
    let lastDx = 0;
    let lastDy = 0;

    const onMove = (ev: PointerEvent) => {
      const dx = Math.round((ev.clientX - startX) / zoomRef.current);
      const dy = Math.round((ev.clientY - startY) / zoomRef.current);
      lastDx = dx;
      lastDy = dy;
      if (!rafRef.current) {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = 0;
          setDragOffset({ nodeIds: dragSet, dx: lastDx, dy: lastDy });
        });
      }
    };
    const cleanup = () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      setDragOffset(null);
      if (Math.abs(lastDx) > 1 || Math.abs(lastDy) > 1) {
        onMoveNodesCommit({ nodeIds: Array.from(dragSet), dx: lastDx, dy: lastDy });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  // Drag-to-connect from an output socket to an input socket
  const startWireDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    node: SpatialNodeView,
    port: SpatialPortDef
  ) => {
    e.stopPropagation();
    e.preventDefault();
    setLocalError(null);
    const w = clientToWorld(e.clientX, e.clientY);
    setWireDrag({ fromNodeId: node.id, fromPort: port.name, kind: port.kind, x: w.x, y: w.y });

    const onMove = (ev: PointerEvent) => {
      const pos = clientToWorld(ev.clientX, ev.clientY);
      setWireDrag((prev) => (prev ? { ...prev, x: pos.x, y: pos.y } : null));
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);

      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const sock = el?.closest('[data-input-port-node]') as HTMLElement | null;
      if (sock) {
        const toNodeId = sock.dataset.inputPortNode!;
        const toPort = sock.dataset.inputPortName!;
        const err = onConnect(node.id, port.name, toNodeId, toPort);
        setLocalError(err);
      }
      setWireDrag(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const completeWireClick = (toNodeId: string, toPort: string) => {
    if (!wireDrag) return;
    const err = onConnect(wireDrag.fromNodeId, wireDrag.fromPort, toNodeId, toPort);
    setLocalError(err);
    setWireDrag(null);
  };

  // Compute rendered nodes with transient drag translation
  const renderedNodes = useMemo(() => {
    if (!dragOffset) return nodes;
    return nodes.map((n) =>
      dragOffset.nodeIds.has(n.id) ? { ...n, x: n.x + dragOffset.dx, y: n.y + dragOffset.dy } : n
    );
  }, [nodes, dragOffset]);

  const renderedMap = useMemo(() => new Map(renderedNodes.map((n) => [n.id, n])), [renderedNodes]);

  // Compute bounding boxes for active node groups
  const groupBoxes = useMemo(() => {
    if (groups.length === 0) return [];
    return groups
      .map((grp) => {
        const members = renderedNodes.filter((n) => n.groupId === grp.id);
        if (members.length === 0) return null;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const m of members) {
          minX = Math.min(minX, m.x);
          minY = Math.min(minY, m.y);
          maxX = Math.max(maxX, m.x + nodeWidth);
          maxY = Math.max(maxY, m.y + nodeHeightEstimate);
        }
        return { grp, x: minX - 16, y: minY - 28, width: maxX - minX + 32, height: maxY - minY + 42 };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [groups, renderedNodes, nodeWidth, nodeHeightEstimate]);

  // Keyboard shortcuts when canvas is focused
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('input, select, textarea')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) onRedo?.();
      else onUndo?.();
    } else if (mod && e.key.toLowerCase() === 'd' && selectedNodeIds.length > 0 && onDuplicateNodes) {
      e.preventDefault();
      onDuplicateNodes(selectedNodeIds);
    } else if (mod && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setFindOpen(true);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNodeIds.length > 0 && onDeleteNodes) {
      e.preventDefault();
      onDeleteNodes(selectedNodeIds);
    } else if (e.key.toLowerCase() === 'f' && !mod) {
      e.preventDefault();
      fitToView();
    } else if (e.key.toLowerCase() === 'b' && selectedNodeIds.length > 0 && onToggleBypass) {
      e.preventDefault();
      onToggleBypass(selectedNodeIds);
    } else if (e.key === 'Escape') {
      setWireDrag(null);
      setContextMenu(null);
      setFindOpen(false);
    }
  };

  // Search matching nodes
  const searchMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    return nodes.filter((n) => n.title.toLowerCase().includes(q) || n.category.toLowerCase().includes(q));
  }, [nodes, findQuery]);

  // Minimap bounds
  const minimapData = useMemo(() => {
    if (renderedNodes.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of renderedNodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + nodeWidth);
      maxY = Math.max(maxY, n.y + nodeHeightEstimate);
    }
    const pad = 120;
    const x0 = minX - pad;
    const y0 = minY - pad;
    const w = Math.max(400, maxX - minX + pad * 2);
    const h = Math.max(260, maxY - minY + pad * 2);
    return { x0, y0, w, h };
  }, [renderedNodes, nodeWidth, nodeHeightEstimate]);

  const openCanvasContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-graph-node="true"]')) return;
    e.preventDefault();
    const w = clientToWorld(e.clientX, e.clientY);
    const items: ContextMenuEntry[] = [
      ...(onAddNodeAt
        ? [{ id: 'add', label: emptyAddLabel, onClick: () => onAddNodeAt(Math.round(w.x), Math.round(w.y)) }]
        : []),
      ...(onAutoLayout ? [{ id: 'layout', label: 'Auto Arrange Graph', onClick: onAutoLayout }] : []),
      { id: 'fit', label: 'Fit to View (F)', onClick: fitToView },
      { id: 'minimap', label: showMinimap ? 'Hide Minimap' : 'Show Minimap', onClick: () => setShowMinimap((v) => !v) },
    ];
    if (items.length > 0) setContextMenu({ x: e.clientX, y: e.clientY, items });
  };

  const openNodeContextMenu = (e: React.MouseEvent<HTMLDivElement>, node: SpatialNodeView) => {
    e.preventDefault();
    e.stopPropagation();
    const targets = selectedSet.has(node.id) ? selectedNodeIds : [node.id];
    onSelectNodes(targets, node.id);
    const editable = targets.filter((id) => !nodeMap.get(id)?.locked);
    const items: ContextMenuEntry[] = [];
    if (editable.length > 0 && onToggleBypass) {
      items.push({
        id: 'bypass',
        label: node.bypassed ? 'Enable Node(s) (B)' : 'Bypass Node(s) (B)',
        onClick: () => onToggleBypass(editable),
      });
    }
    if (editable.length > 0 && onDuplicateNodes) {
      items.push({
        id: 'dup',
        label: editable.length > 1 ? `Duplicate ${editable.length} Nodes` : 'Duplicate Node (Ctrl+D)',
        onClick: () => onDuplicateNodes(editable),
      });
    }
    if (editable.length > 0 && onGroupNodes) {
      items.push({
        id: 'group',
        label: editable.length > 1 ? `Group ${editable.length} Nodes` : 'Wrap in Group',
        onClick: () => onGroupNodes(editable),
      });
    }
    const nodeInEdges = edges.filter((ed) => ed.toNodeId === node.id);
    if (nodeInEdges.length > 0) {
      items.push({
        id: 'disconnect-in',
        label: `Disconnect Inputs (${nodeInEdges.length})`,
        onClick: () => nodeInEdges.forEach((ed) => onDisconnectEdge(ed.id)),
      });
    }
    if (editable.length > 0 && onDeleteNodes) {
      items.push({
        id: 'delete',
        label: editable.length > 1 ? `Delete ${editable.length} Nodes (Del)` : 'Delete Node (Del)',
        danger: true,
        onClick: () => onDeleteNodes(editable),
      });
    }
    if (items.length > 0) setContextMenu({ x: e.clientX, y: e.clientY, items });
  };

  return (
    <div
      data-testid={testId}
      className="flex-1 min-w-0 min-h-0 flex flex-col rounded-lg bg-[#101216] border border-[#2C333C] overflow-hidden"
    >
      {/* Unified Graph Toolbar */}
      <div className="min-h-8 px-2 py-1 border-b border-[#252B33] bg-[#16191F] flex items-center justify-between gap-2 shrink-0 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">{toolbarLeft}</div>

        <div className="flex items-center gap-1 shrink-0">
          {onUndo && (
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              title="Undo Graph Edit (Ctrl+Z)"
              aria-label="Undo graph edit"
              className="w-6 h-6 rounded flex items-center justify-center bg-[#20242B] border border-[#303740] text-[#CBD2DC] hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-3 h-3" />
            </button>
          )}
          {onRedo && (
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              title="Redo Graph Edit (Ctrl+Shift+Z)"
              aria-label="Redo graph edit"
              className="w-6 h-6 rounded flex items-center justify-center bg-[#20242B] border border-[#303740] text-[#CBD2DC] hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setFindOpen((v) => !v)}
            title="Find & Focus Node (Ctrl+F)"
            aria-label="Find node"
            className={`w-6 h-6 rounded flex items-center justify-center border cursor-pointer ${
              findOpen
                ? 'bg-[#2C3440] border-[#8298B0] text-white'
                : 'bg-[#20242B] border-[#303740] text-[#CBD2DC] hover:text-white'
            }`}
          >
            <Search className="w-3 h-3" />
          </button>
          {onAutoLayout && (
            <button
              type="button"
              onClick={onAutoLayout}
              title="Auto-arrange graph nodes left-to-right"
              aria-label="Auto arrange graph"
              className="h-6 px-2 rounded flex items-center gap-1 bg-[#20242B] border border-[#303740] text-[10px] text-[#CBD2DC] hover:text-white cursor-pointer whitespace-nowrap"
            >
              <LayoutGrid className="w-3 h-3" />
              <span className="hidden xl:inline">Arrange</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => zoomAtCenter(0.85)}
            title="Zoom Out"
            aria-label="Zoom out graph"
            className="w-6 h-6 rounded flex items-center justify-center bg-[#20242B] border border-[#303740] text-[#CBD2DC] hover:text-white cursor-pointer"
          >
            <ZoomOut className="w-3 h-3" />
          </button>
          <span className="text-[10px] font-mono tabular-nums text-[#AAB1BA] w-9 text-center select-none">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => zoomAtCenter(1.18)}
            title="Zoom In"
            aria-label="Zoom in graph"
            className="w-6 h-6 rounded flex items-center justify-center bg-[#20242B] border border-[#303740] text-[#CBD2DC] hover:text-white cursor-pointer"
          >
            <ZoomIn className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={fitToView}
            title="Fit Graph to View (F)"
            aria-label="Fit graph to view"
            className="w-6 h-6 rounded flex items-center justify-center bg-[#20242B] border border-[#303740] text-[#CBD2DC] hover:text-white cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
          {toolbarRight}
        </div>
      </div>

      {/* Inline Validation / Connection Error Banner */}
      {effectiveError && (
        <div
          role="alert"
          className="px-2.5 py-1 bg-red-950/60 border-b border-red-500/40 text-[10px] text-red-200 flex items-center justify-between gap-2 shrink-0"
        >
          <span className="truncate">{effectiveError}</span>
          <button
            type="button"
            onClick={() => {
              setLocalError(null);
              onClearError?.();
            }}
            className="text-red-300 hover:text-white cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Spatial Pan/Zoom Viewport */}
      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onWheel={handleWheel}
        onPointerDown={handleCanvasPointerDown}
        onContextMenu={openCanvasContextMenu}
        className="relative flex-1 min-h-0 overflow-hidden select-none focus:outline-none cursor-default"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.065) 1px, transparent 1px)',
          backgroundSize: `${Math.max(10, 22 * zoom)}px ${Math.max(10, 22 * zoom)}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
      >
        {/* World Transform Layer */}
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
          className="absolute top-0 left-0 w-0 h-0"
        >
          {/* Visual Group Backdrop Frames */}
          {groupBoxes.map(({ grp, x, y, width, height }) => (
            <div
              key={grp.id}
              style={{ left: x, top: y, width, height }}
              className={`absolute rounded-lg border pointer-events-none ${
                grp.enabled
                  ? 'bg-[#1D222B]/45 border-[#8298B0]/35'
                  : 'bg-[#14161A]/40 border-[#4B525C]/40 border-dashed opacity-70'
              }`}
            >
              <div className="px-2 py-0.5 flex items-center justify-between gap-2 text-[9.5px] font-mono text-[#CBD2DC] pointer-events-auto">
                <span className="truncate">{grp.name}</span>
                {onToggleGroupEnabled && (
                  <button
                    type="button"
                    onClick={() => onToggleGroupEnabled(grp.id)}
                    className={`px-1 rounded text-[8.5px] cursor-pointer ${
                      grp.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-[#20242B] text-[#8C95A2]'
                    }`}
                  >
                    {grp.enabled ? 'ON' : 'OFF'}
                  </button>
                )}
              </div>
            </div>
          ))}

          {/* SVG Bézier Connection Wires Layer */}
          <svg
            width={1}
            height={1}
            style={{ overflow: 'visible' }}
            className="absolute top-0 left-0 pointer-events-none"
          >
            {edges.map((edge) => {
              const src = renderedMap.get(edge.fromNodeId);
              const dst = renderedMap.get(edge.toNodeId);
              if (!src || !dst) return null;
              const srcPreviewH = src.preview ? 44 : 0;
              const dstPreviewH = dst.preview ? 44 : 0;
              const p1 = getPortOffset(src, 'output', edge.fromPort, nodeWidth, srcPreviewH);
              const p2 = getPortOffset(dst, 'input', edge.toPort, nodeWidth, dstPreviewH);
              const d = buildBezierPath(p1.x, p1.y, p2.x, p2.y);
              const isHighlighted =
                hoveredEdgeId === edge.id ||
                selectedSet.has(edge.fromNodeId) ||
                selectedSet.has(edge.toNodeId);
              const stroke = hoveredEdgeId === edge.id ? '#EF4444' : PORT_STROKE[edge.kind];
              return (
                <g key={edge.id}>
                  {/* Wide transparent hit target for click-to-disconnect */}
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                    onMouseEnter={() => setHoveredEdgeId(edge.id)}
                    onMouseLeave={() => setHoveredEdgeId((h) => (h === edge.id ? null : h))}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDisconnectEdge(edge.id);
                    }}
                  >
                    <title>Click to disconnect ({edge.fromPort} → {edge.toPort})</title>
                  </path>
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isHighlighted ? 2.6 : 1.75}
                    strokeOpacity={isHighlighted ? 0.98 : 0.72}
                    strokeDasharray={edge.kind === 'matte' ? '5 3' : undefined}
                    strokeLinecap="round"
                  />
                  <circle cx={p2.x - 1} cy={p2.y} r={2.2} fill={stroke} />
                </g>
              );
            })}

            {/* Live Drag Wire Preview */}
            {wireDrag && (() => {
              const src = renderedMap.get(wireDrag.fromNodeId);
              if (!src) return null;
              const p1 = getPortOffset(src, 'output', wireDrag.fromPort, nodeWidth, src.preview ? 44 : 0);
              const d = buildBezierPath(p1.x, p1.y, wireDrag.x, wireDrag.y);
              return (
                <path
                  d={d}
                  fill="none"
                  stroke={PORT_STROKE[wireDrag.kind]}
                  strokeWidth={2.2}
                  strokeDasharray="4 3"
                  strokeLinecap="round"
                />
              );
            })()}
          </svg>

          {/* Spatial Node Cards */}
          {renderedNodes.map((node) => {
            const isSelected = selectedSet.has(node.id);
            const isUp = upstreamIds?.has(node.id);
            const isDown = downstreamIds?.has(node.id);
            const isMuted = !node.enabled || node.bypassed || Boolean(node.groupDisabled);
            const isSearchHit =
              findQuery.trim().length > 0 &&
              (node.title.toLowerCase().includes(findQuery.trim().toLowerCase()) ||
                node.category.toLowerCase().includes(findQuery.trim().toLowerCase()));
            const maxRows = Math.max(node.inputs.length, node.outputs.length);

            return (
              <div
                key={node.id}
                data-graph-node="true"
                data-node-id={node.id}
                onPointerDown={(e) => startNodeDrag(e, node)}
                onContextMenu={(e) => openNodeContextMenu(e, node)}
                style={{ left: node.x, top: node.y, width: nodeWidth }}
                className={`absolute rounded-lg border transition-colors cursor-grab active:cursor-grabbing ${
                  node.isCycleNode
                    ? 'bg-[#2A1719] border-red-400/80'
                    : isSelected
                      ? 'bg-[#222731] border-white/60 shadow-[0_0_0_1px_rgba(255,255,255,0.2)]'
                      : isSearchHit
                        ? 'bg-[#23261C] border-amber-400/75'
                        : isUp
                          ? 'bg-[#181E25] border-[#8298B0]/60'
                          : isDown
                            ? 'bg-[#1D1C20] border-amber-400/35'
                            : 'bg-[#171A20] border-[#2E3540] hover:border-white/30'
                } ${isMuted ? 'opacity-55' : ''}`}
              >
                {/* Node Header */}
                <div className="h-[26px] px-2 border-b border-white/[0.06] flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="text-[9px] font-mono text-[#8C95A2] truncate">{node.category}</span>
                    {node.groupName && (
                      <span className="text-[8.5px] font-mono text-[#CBD2DC] truncate">
                        · {node.groupName}
                      </span>
                    )}
                  </div>
                  {!node.locked && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      {onToggleBypass && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleBypass([node.id]);
                          }}
                          title={node.bypassed ? 'Enable node' : 'Bypass node'}
                          className="w-4 h-4 rounded flex items-center justify-center text-[#A5ABB3] hover:text-white cursor-pointer"
                        >
                          {node.bypassed ? <EyeOff className="w-2.5 h-2.5" /> : <Eye className="w-2.5 h-2.5" />}
                        </button>
                      )}
                      {onDuplicateNodes && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDuplicateNodes([node.id]);
                          }}
                          title="Duplicate node"
                          className="w-4 h-4 rounded flex items-center justify-center text-[#A5ABB3] hover:text-white cursor-pointer"
                        >
                          <Copy className="w-2.5 h-2.5" />
                        </button>
                      )}
                      {onDeleteNodes && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteNodes([node.id]);
                          }}
                          title="Delete node"
                          className="w-4 h-4 rounded flex items-center justify-center text-[#A5ABB3] hover:text-red-300 cursor-pointer"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Title & Optional Live Preview */}
                <div className="px-2 pt-1.5 pb-1 space-y-1">
                  <p className="text-[11px] font-semibold text-[#F1F2F4] truncate leading-tight">
                    {node.title}
                  </p>
                  {node.preview && <div className="h-[36px] overflow-hidden">{node.preview}</div>}
                </div>

                {/* Typed Input / Output Sockets */}
                <div
                  style={{ height: Math.max(22, maxRows * PORT_ROW_STEP + 6) }}
                  className="relative px-2 pb-1.5 text-[9px] font-mono"
                >
                  {node.inputs.map((port, idx) => {
                    const top = 4 + idx * PORT_ROW_STEP;
                    const connected = edges.some((ed) => ed.toNodeId === node.id && ed.toPort === port.name);
                    return (
                      <div
                        key={`in-${port.name}`}
                        style={{ top }}
                        className="absolute left-0 flex items-center gap-1.5 h-4"
                      >
                        <button
                          type="button"
                          data-port-socket="true"
                          data-input-port-node={node.id}
                          data-input-port-name={port.name}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (wireDrag) completeWireClick(node.id, port.name);
                          }}
                          title={`Input: ${port.label}${wireDrag ? ' — drop or click to connect' : ''}`}
                          className={`-ml-[6px] w-3 h-3 rounded-full border-2 cursor-crosshair transition-transform hover:scale-125 ${
                            connected ? PORT_DOT_CLASS[port.kind] : 'bg-[#15181D] border-[#66707D]'
                          } ${wireDrag ? 'ring-2 ring-white/40' : ''}`}
                        />
                        <span className="text-[#AAB1BA] select-none">{port.label}</span>
                      </div>
                    );
                  })}

                  {node.outputs.map((port, idx) => {
                    const top = 4 + idx * PORT_ROW_STEP;
                    const connected = edges.some((ed) => ed.fromNodeId === node.id && ed.fromPort === port.name);
                    return (
                      <div
                        key={`out-${port.name}`}
                        style={{ top }}
                        className="absolute right-0 flex items-center gap-1.5 h-4"
                      >
                        <span className="text-[#CBD2DC] select-none">{port.label}</span>
                        <button
                          type="button"
                          data-port-socket="true"
                          onPointerDown={(e) => startWireDrag(e, node, port)}
                          title={`Output: ${port.label} — drag to an input socket to connect`}
                          className={`-mr-[6px] w-3 h-3 rounded-full border-2 cursor-crosshair transition-transform hover:scale-125 ${
                            connected || wireDrag?.fromNodeId === node.id
                              ? PORT_DOT_CLASS[port.kind]
                              : 'bg-[#15181D] border-[#8298B0]'
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>

                {node.footerMeta && (
                  <div className="px-2 pb-1.5 pt-0.5 border-t border-white/[0.05] text-[8.5px] font-mono text-[#8C95A2] truncate">
                    {node.footerMeta}
                  </div>
                )}
              </div>
            );
          })}

          {/* Marquee Box Selection */}
          {marquee && (
            <div
              style={{
                left: Math.min(marquee.x0, marquee.x1),
                top: Math.min(marquee.y0, marquee.y1),
                width: Math.abs(marquee.x1 - marquee.x0),
                height: Math.abs(marquee.y1 - marquee.y0),
              }}
              className="absolute border border-[#8298B0] bg-[#8298B0]/15 pointer-events-none"
            />
          )}
        </div>

        {/* Floating Search Overlay */}
        {findOpen && (
          <div className="absolute top-2 right-2 w-56 rounded-lg bg-[#16191F]/95 border border-[#303740] p-2 space-y-1.5 z-30 shadow-lg">
            <input
              type="text"
              autoFocus
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              placeholder="Find node by name or type..."
              className="w-full h-6 px-2 rounded bg-[#101216] border border-[#2C333C] text-[10.5px] text-[#F1F2F4] focus:outline-none focus:border-[#8298B0]"
            />
            {findQuery.trim() && (
              <div className="max-h-36 overflow-y-auto space-y-0.5">
                {searchMatches.length === 0 ? (
                  <p className="text-[10px] text-[#737D88] px-1">No matching nodes</p>
                ) : (
                  searchMatches.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => focusNode(m.id)}
                      className="w-full px-1.5 py-1 rounded text-left text-[10px] text-[#E5E8EC] hover:bg-[#272D34] flex items-center justify-between gap-1 cursor-pointer"
                    >
                      <span className="truncate">{m.title}</span>
                      <span className="text-[8.5px] font-mono text-[#737D88] shrink-0">{m.category}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {/* Multi-Selection Quick Action Pill (only shown when 2+ nodes selected) */}
        {selectedNodeIds.length > 1 && (
          <div className="absolute bottom-2 left-2 px-2 py-1 rounded-md bg-[#16191F]/95 border border-[#303740] flex items-center gap-1.5 text-[10px] z-20">
            <span className="font-mono text-[#CBD2DC]">{selectedNodeIds.length} selected</span>
            {onGroupNodes && (
              <button
                type="button"
                onClick={() => onGroupNodes(selectedNodeIds)}
                className="px-1.5 py-0.5 rounded bg-[#222730] hover:bg-[#2C3440] text-[#F1F2F4] flex items-center gap-1 cursor-pointer"
              >
                <FolderPlus className="w-3 h-3" />
                <span>Group</span>
              </button>
            )}
            {onToggleBypass && (
              <button
                type="button"
                onClick={() => onToggleBypass(selectedNodeIds)}
                className="px-1.5 py-0.5 rounded bg-[#222730] hover:bg-[#2C3440] text-[#F1F2F4] cursor-pointer"
              >
                Bypass
              </button>
            )}
            {onDeleteNodes && (
              <button
                type="button"
                onClick={() => onDeleteNodes(selectedNodeIds)}
                className="px-1.5 py-0.5 rounded bg-[#222730] hover:bg-red-900/50 text-red-200 cursor-pointer"
              >
                Delete
              </button>
            )}
          </div>
        )}

        {/* Interactive Graph Minimap */}
        {showMinimap && minimapData && nodes.length > 1 && (
          <svg
            width={132}
            height={78}
            viewBox={`${minimapData.x0} ${minimapData.y0} ${minimapData.w} ${minimapData.h}`}
            aria-label="Graph minimap"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const rx = (e.clientX - rect.left) / Math.max(1, rect.width);
              const ry = (e.clientY - rect.top) / Math.max(1, rect.height);
              const wx = minimapData.x0 + rx * minimapData.w;
              const wy = minimapData.y0 + ry * minimapData.h;
              const el = containerRef.current;
              if (!el) return;
              setPan({
                x: Math.round(el.clientWidth * 0.5 - wx * zoomRef.current),
                y: Math.round(el.clientHeight * 0.5 - wy * zoomRef.current),
              });
            }}
            className="absolute bottom-2 right-2 rounded-md bg-[#0E1014]/90 border border-[#2C333C] cursor-pointer z-20"
          >
            {edges.map((edge) => {
              const s = renderedMap.get(edge.fromNodeId);
              const d = renderedMap.get(edge.toNodeId);
              if (!s || !d) return null;
              return (
                <line
                  key={`mm-${edge.id}`}
                  x1={s.x + nodeWidth}
                  y1={s.y + nodeHeightEstimate * 0.5}
                  x2={d.x}
                  y2={d.y + nodeHeightEstimate * 0.5}
                  stroke={PORT_STROKE[edge.kind]}
                  strokeWidth={Math.max(6, minimapData.w / 110)}
                  strokeOpacity={0.65}
                />
              );
            })}
            {renderedNodes.map((n) => (
              <rect
                key={`mm-n-${n.id}`}
                x={n.x}
                y={n.y}
                width={nodeWidth}
                height={nodeHeightEstimate}
                rx={16}
                fill={selectedSet.has(n.id) ? '#F1F2F4' : n.bypassed ? '#3B414C' : '#586272'}
              />
            ))}
          </svg>
        )}
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <WorkspaceContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
});

export { PORT_ROW_START };
