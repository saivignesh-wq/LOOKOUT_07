import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  KeyRound,
  Layers,
  Lightbulb,
  Move,
  Plus,
  Redo2,
  RotateCw,
  Save,
  Scale,
  Send,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  applyArrayModifier,
  applyEditableMeshToNode,
  applyMirrorModifier,
  bevelMeshGeometry,
  CGI_MATERIAL_PRESETS,
  computeMeshStats,
  deleteMeshFaces,
  denoiseRenderPassBilateral,
  exportScene3DToUsda,
  extractEditableMesh,
  extrudeMeshFace,
  generateBlenderCyclesScript,
  generateBoxUVs,
  generatePlanarUVs,
  generateProceduralTextureRgba,
  importUsdaToScene3D,
  insetMeshFace,
  loopCutMesh,
  mergeMeshVertices,
  optimizeMeshVertices,
  proportionalTransformVertices,
  sculptMeshSurface,
  solveTwoBoneIK,
  subdivideEditableMesh,
  voxelBooleanMesh,
  type SculptBrushMode,
} from '../engine/cgiEngine';
import {
  encodeExrRgba,
  exportScene3DToGlb,
  exportScene3DToObj,
} from '../engine/io3dFormats';
import {
  createDefaultScene3DDocument,
  createDefaultScene3DNode,
  rasterizeScene3DDocumentPasses,
} from '../engine/scene3dEngine';
import type {
  MediaItem,
  ProjectState,
  RenderPassChannel,
  Scene3DDocumentData,
  Scene3DLightType,
  Scene3DNode,
  Scene3DNodeTransform,
  Scene3DPrimitiveKind,
  Scene3DProceduralTexture,
  WorkspacePreset,
} from '../engine/types';
import { PrecisionSlider } from './PrecisionControl';
import { Viewport3D, type Viewport3DGizmoMode } from './Viewport3D';
import {
  CollapsedPanelRail,
  PanelResizeDivider,
  useWorkspaceLayout,
  WorkspaceContextBar,
} from './WorkspaceLayoutPrimitives';

interface CgiWorkspaceProps {
  project: ProjectState;
  onCommitProject: (updater: (prev: ProjectState) => ProjectState) => void;
  onSwitchWorkspace: (ws: WorkspacePreset) => void;
  currentFrame: number;
}

type CgiInspectorTab = 'model' | 'material' | 'rig' | 'render';

interface CgiCapabilitiesState {
  blenderAvailable: boolean;
  blenderVersion: string | null;
  usdSupport: string;
  exrSupport: string;
  realtimeRenderer: string;
}

function triggerDownload(content: string | Uint8Array, filename: string, mime: string) {
  const blobPart = typeof content === 'string' ? content : (content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) as ArrayBuffer);
  const blob = new Blob([blobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const CgiWorkspace = memo(function CgiWorkspace({
  project,
  onCommitProject,
  onSwitchWorkspace,
  currentFrame,
}: CgiWorkspaceProps) {
  const initialDoc = useMemo<Scene3DDocumentData>(() => {
    const firstClipWith3d = project.clips.find((c) => c.vfxGraph?.scene3d);
    return firstClipWith3d?.vfxGraph?.scene3d ?? createDefaultScene3DDocument();
  }, []);

  const {
    layout: cgiLayout,
    toggleCollapsed: toggleCgiPanel,
    resetLayout: resetCgiLayout,
    startResize: startCgiResize,
    resizingAxis: cgiResizingAxis,
  } = useWorkspaceLayout('cgi');

  const [sceneDoc, setSceneDoc] = useState<Scene3DDocumentData>(initialDoc);
  const [undoStack, setUndoStack] = useState<Scene3DDocumentData[]>([]);
  const [redoStack, setRedoStack] = useState<Scene3DDocumentData[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    () => initialDoc.nodes.find((n) => n.kind === 'mesh')?.id ?? initialDoc.nodes[0]?.id ?? null
  );
  const [inspectorTab, setInspectorTab] = useState<CgiInspectorTab>('model');
  const [renderPass, setRenderPass] = useState<RenderPassChannel>('beauty');
  const [gizmoMode, setGizmoMode] = useState<Viewport3DGizmoMode>('translate');
  const [selectionMode, setSelectionMode] = useState<'object' | 'vertex' | 'edge' | 'face'>('object');
  const [targetFaceIndex, setTargetFaceIndex] = useState(0);
  const [targetVertexIndex, setTargetVertexIndex] = useState(0);
  const [propEditRadius, setPropEditRadius] = useState(0.9);
  const [sculptMode, setSculptMode] = useState(false);
  const [sculptBrush, setSculptBrush] = useState<SculptBrushMode>('inflate');
  const [sculptRadius, setSculptRadius] = useState(0.8);
  const [sculptStrength, setSculptStrength] = useState(0.5);
  const [sculptSymX, setSculptSymX] = useState(true);
  const [sculptSymY, setSculptSymY] = useState(false);
  const [sculptSymZ, setSculptSymZ] = useState(false);
  const [booleanTargetId, setBooleanTargetId] = useState<string>('');
  const [extrudeDist, setExtrudeDist] = useState(0.35);
  const [bevelAmt, setBevelAmt] = useState(0.08);
  const [ikTarget, setIkTarget] = useState({ x: 1.4, y: 1.1, z: 0.4 });
  const [cyclesSamples, setCyclesSamples] = useState(64);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [caps, setCaps] = useState<CgiCapabilitiesState | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const uvCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const usdaImportRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/native/cgi-capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (alive && data) setCaps(data as CgiCapabilitiesState);
      })
      .catch(() => {
        if (alive) setCaps(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  const selectedNode = useMemo(
    () => sceneDoc.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [sceneDoc.nodes, selectedNodeId]
  );

  const meshStats = useMemo(() => {
    if (!selectedNode || selectedNode.kind !== 'mesh') return null;
    try {
      return computeMeshStats(extractEditableMesh(selectedNode));
    } catch {
      return null;
    }
  }, [selectedNode]);

  const ikPreview = useMemo(
    () => solveTwoBoneIK({ x: 0, y: 0, z: 0 }, ikTarget, { x: 0, y: 1, z: -1 }, 1.0, 1.0),
    [ikTarget]
  );

  const commitSceneDoc = useCallback(
    (updater: (prev: Scene3DDocumentData) => Scene3DDocumentData, recordHistory = true) => {
      setSceneDoc((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        if (recordHistory) {
          setUndoStack((u) => [...u.slice(-24), prev]);
          setRedoStack([]);
        }
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const last = u[u.length - 1];
      setSceneDoc((curr) => {
        setRedoStack((r) => [...r.slice(-24), curr]);
        return last;
      });
      setStatusMessage('Undid CGI scene action.');
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setSceneDoc((curr) => {
        setUndoStack((u) => [...u.slice(-24), curr]);
        return next;
      });
      setStatusMessage('Redid CGI scene action.');
      return r.slice(0, -1);
    });
  }, []);

  const persistSceneToProject = useCallback(
    (docToSave: Scene3DDocumentData) => {
      onCommitProject((p) => {
        const idx = p.clips.findIndex((c) => Boolean(c.vfxGraph?.scene3d));
        if (idx >= 0) {
          return {
            ...p,
            clips: p.clips.map((c, i) =>
              i === idx
                ? { ...c, vfxGraph: { ...c.vfxGraph!, scene3d: docToSave } }
                : c
            ),
          };
        }
        const firstVid = p.clips.find((c) => c.kind !== 'audio');
        if (!firstVid) return p;
        return {
          ...p,
          clips: p.clips.map((c) =>
            c.id === firstVid.id
              ? {
                  ...c,
                  vfxGraph: {
                    ...(c.vfxGraph ?? { version: 1, activeOutputNodeId: '', nodes: [], edges: [], groups: [], components: [] }),
                    scene3d: docToSave,
                  },
                }
              : c
          ),
        };
      });
      setStatusMessage('Saved 3D scene document into project.');
    },
    [onCommitProject]
  );

  // Render live 2D UV wireframe + procedural texture preview whenever Shader/UV tab is open
  useEffect(() => {
    if (inspectorTab !== 'material') return;
    const canvas = uvCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const texKind = selectedNode?.material?.proceduralTexture ?? 'checker';
    const mappedKind: 'checker' | 'noise' | 'brushed-metal' =
      texKind === 'noise' ? 'noise' : texKind === 'grid' ? 'brushed-metal' : 'checker';
    const rgba = generateProceduralTextureRgba(mappedKind, 128, [70, 78, 92], [28, 32, 39]);
    const img = new ImageData(new Uint8ClampedArray(rgba), 128, 128);
    const tmp = document.createElement('canvas');
    tmp.width = 128;
    tmp.height = 128;
    const tctx = tmp.getContext('2d');
    if (tctx) {
      tctx.putImageData(img, 0, 0);
      ctx.drawImage(tmp, 0, 0, w, h);
    }

    if (selectedNode && (selectedNode.kind === 'mesh' || selectedNode.kind === 'text3d')) {
      try {
        const mesh = extractEditableMesh(selectedNode);
        ctx.strokeStyle = 'rgba(130, 184, 232, 0.72)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
          const i0 = mesh.indices[t] * 2;
          const i1 = mesh.indices[t + 1] * 2;
          const i2 = mesh.indices[t + 2] * 2;
          if (i0 + 1 >= mesh.uvs.length || i1 + 1 >= mesh.uvs.length || i2 + 1 >= mesh.uvs.length) continue;
          const u0 = (mesh.uvs[i0] % 1 + 1) % 1 * w;
          const v0 = (1 - ((mesh.uvs[i0 + 1] % 1 + 1) % 1)) * h;
          const u1 = (mesh.uvs[i1] % 1 + 1) % 1 * w;
          const v1 = (1 - ((mesh.uvs[i1 + 1] % 1 + 1) % 1)) * h;
          const u2 = (mesh.uvs[i2] % 1 + 1) % 1 * w;
          const v2 = (1 - ((mesh.uvs[i2 + 1] % 1 + 1) % 1)) * h;
          ctx.moveTo(u0, v0);
          ctx.lineTo(u1, v1);
          ctx.lineTo(u2, v2);
          ctx.lineTo(u0, v0);
        }
        ctx.stroke();
      } catch {
        // Ignore malformed geometry
      }
    }
  }, [inspectorTab, selectedNode]);

  const updateNode = useCallback(
    (nodeId: string, updater: (n: Scene3DNode) => Scene3DNode, recordHistory = false) => {
      commitSceneDoc(
        (prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) => (n.id === nodeId ? updater(n) : n)),
        }),
        recordHistory
      );
    },
    [commitSceneDoc]
  );

  const handleChangeTransform = useCallback(
    (nodeId: string, nextTransform: Scene3DNodeTransform) => {
      updateNode(nodeId, (n) => ({ ...n, transform: nextTransform }), false);
    },
    [updateNode]
  );

  const addPrimitive = useCallback(
    (primitive: Scene3DPrimitiveKind) => {
      const id = `cgi_${primitive}_${Date.now().toString(36)}`;
      const node = createDefaultScene3DNode('mesh', { id, primitive });
      node.name = `${primitive.charAt(0).toUpperCase()}${primitive.slice(1)} ${sceneDoc.nodes.length + 1}`;
      node.transform.posX = ((sceneDoc.nodes.length % 5) - 2) * 0.9;
      commitSceneDoc((prev) => ({ ...prev, nodes: [...prev.nodes, node] }));
      setSelectedNodeId(id);
      setStatusMessage(`Added ${node.name}.`);
    },
    [sceneDoc.nodes.length, commitSceneDoc]
  );

  const addLight = useCallback(
    (lightType: Scene3DLightType) => {
      const id = `cgi_light_${Date.now().toString(36)}`;
      const node = createDefaultScene3DNode('light', { id, lightType });
      node.name = `${lightType.toUpperCase()} Light`;
      node.transform.posX = 2.5;
      node.transform.posY = 3.2;
      node.transform.posZ = 2.2;
      node.light = {
        ...node.light!,
        lightType,
        intensity: lightType === 'rect-area' ? 2.4 : 1.6,
      };
      commitSceneDoc((prev) => ({ ...prev, nodes: [...prev.nodes, node] }));
      setSelectedNodeId(id);
      setStatusMessage(`Added ${node.name}.`);
    },
    [commitSceneDoc]
  );

  const addCamera = useCallback(() => {
    const id = `cgi_cam_${Date.now().toString(36)}`;
    const node = createDefaultScene3DNode('camera', { id });
    node.name = `Camera ${sceneDoc.nodes.filter((n) => n.kind === 'camera').length + 1}`;
    node.transform.posZ = 5.5;
    node.transform.posY = 1.6;
    commitSceneDoc((prev) => ({ ...prev, activeCameraId: id, nodes: [...prev.nodes, node] }));
    setSelectedNodeId(id);
    setStatusMessage(`Added ${node.name}.`);
  }, [sceneDoc.nodes, commitSceneDoc]);

  const add3DText = useCallback(() => {
    const id = `cgi_txt_${Date.now().toString(36)}`;
    const node = createDefaultScene3DNode('text3d', { id });
    node.name = '3D Hero Title';
    commitSceneDoc((prev) => ({ ...prev, nodes: [...prev.nodes, node] }));
    setSelectedNodeId(id);
    setStatusMessage('Added 3D Text geometry.');
  }, [commitSceneDoc]);

  const deleteSelectedNode = useCallback(() => {
    if (!selectedNodeId) return;
    commitSceneDoc((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => n.id !== selectedNodeId),
    }));
    setSelectedNodeId(null);
    setStatusMessage('Removed scene node.');
  }, [selectedNodeId, commitSceneDoc]);

  const applyModelOp = useCallback(
    (
      op:
        | 'extrude'
        | 'bevel'
        | 'inset'
        | 'loop-cut-x'
        | 'loop-cut-y'
        | 'subdivide'
        | 'optimize'
        | 'merge-verts'
        | 'delete-face'
        | 'prop-edit'
        | 'array'
        | 'mirror-x'
        | 'sculpt'
        | 'uv-box'
        | 'uv-planar'
    ) => {
      if (!selectedNode || selectedNode.kind !== 'mesh') return;
      if (op === 'subdivide') {
        updateNode(selectedNode.id, (n) => subdivideEditableMesh(n, 1), true);
        setStatusMessage('Subdivided mesh topology (midpoint split).');
        return;
      }
      const mesh = extractEditableMesh(selectedNode);
      let next = mesh;
      const safeFace = Math.max(0, Math.min(Math.max(0, Math.floor(mesh.indices.length / 3) - 1), targetFaceIndex));
      const safeVert = Math.max(0, Math.min(Math.max(0, Math.floor(mesh.positions.length / 3) - 1), targetVertexIndex));
      if (op === 'extrude') next = extrudeMeshFace(mesh, safeFace, extrudeDist, 0.12);
      else if (op === 'bevel') next = bevelMeshGeometry(mesh, bevelAmt);
      else if (op === 'inset') next = insetMeshFace(mesh, safeFace, 0.25, 0);
      else if (op === 'loop-cut-x') next = loopCutMesh(mesh, 'x', 0.5);
      else if (op === 'loop-cut-y') next = loopCutMesh(mesh, 'y', 0.5);
      else if (op === 'optimize') next = optimizeMeshVertices(mesh, 1e-4);
      else if (op === 'merge-verts') next = mergeMeshVertices(mesh, [safeVert, Math.min(safeVert + 1, Math.floor(mesh.positions.length / 3) - 1)]);
      else if (op === 'delete-face') next = deleteMeshFaces(mesh, [safeFace]);
      else if (op === 'prop-edit') next = proportionalTransformVertices(mesh, safeVert, [0, 0.22, 0], propEditRadius, 'smooth');
      else if (op === 'array') next = applyArrayModifier(mesh, 3, [1.25, 0, 0]);
      else if (op === 'mirror-x') next = applyMirrorModifier(mesh, 'x', 1e-4);
      else if (op === 'sculpt') {
        const cx = mesh.positions[safeVert * 3] ?? 0;
        const cy = mesh.positions[safeVert * 3 + 1] ?? 0.4;
        const cz = mesh.positions[safeVert * 3 + 2] ?? 0;
        next = sculptMeshSurface(mesh, {
          mode: sculptBrush,
          center: [cx, cy, cz],
          delta: [0, 0.25, 0],
          radius: sculptRadius,
          strength: sculptStrength,
          falloff: 'smooth',
          symmetryX: sculptSymX,
          symmetryY: sculptSymY,
          symmetryZ: sculptSymZ,
        });
      } else if (op === 'uv-box') next = { ...mesh, uvs: generateBoxUVs(mesh.positions, mesh.normals).uvs };
      else if (op === 'uv-planar') next = { ...mesh, uvs: generatePlanarUVs(mesh.positions, 'z').uvs };
      updateNode(selectedNode.id, (n) => applyEditableMeshToNode(n, next), true);
      setStatusMessage(`Applied ${op} on ${selectedNode.name}.`);
    },
    [
      selectedNode,
      targetFaceIndex,
      targetVertexIndex,
      extrudeDist,
      bevelAmt,
      propEditRadius,
      sculptBrush,
      sculptRadius,
      sculptStrength,
      sculptSymX,
      sculptSymY,
      sculptSymZ,
      updateNode,
    ]
  );

  const applyBooleanOp = useCallback(
    (boolOp: 'union' | 'subtract' | 'intersect') => {
      if (!selectedNode || selectedNode.kind !== 'mesh') return;
      const otherNode = sceneDoc.nodes.find((n) => n.id === booleanTargetId && n.kind === 'mesh' && n.id !== selectedNode.id);
      if (!otherNode) {
        setStatusMessage('Select a target second mesh for Boolean CSG.');
        return;
      }
      const meshA = extractEditableMesh(selectedNode);
      const meshB = extractEditableMesh(otherNode);
      // Offset meshB vertices into meshA local frame via relative translation
      const dx = otherNode.transform.posX - selectedNode.transform.posX;
      const dy = otherNode.transform.posY - selectedNode.transform.posY;
      const dz = otherNode.transform.posZ - selectedNode.transform.posZ;
      const shiftedBPos = [...meshB.positions];
      for (let i = 0; i + 2 < shiftedBPos.length; i += 3) {
        shiftedBPos[i] += dx;
        shiftedBPos[i + 1] += dy;
        shiftedBPos[i + 2] += dz;
      }
      const result = voxelBooleanMesh(meshA, { ...meshB, positions: shiftedBPos }, boolOp, 14);
      updateNode(selectedNode.id, (n) => applyEditableMeshToNode(n, result), true);
      setStatusMessage(`Applied Voxel Boolean ${boolOp.toUpperCase()} with ${otherNode.name}.`);
    },
    [selectedNode, sceneDoc.nodes, booleanTargetId, updateNode]
  );

  const handleKeyframeTransform = useCallback(() => {
    if (!selectedNode) return;
    const keys: (keyof Scene3DNodeTransform)[] = ['posX', 'posY', 'posZ', 'rotX', 'rotY', 'rotZ', 'scaleX', 'scaleY', 'scaleZ'];
    updateNode(
      selectedNode.id,
      (n) => {
        const prevKf = { ...(n.keyframes ?? {}) };
        for (const k of keys) {
          const val = n.transform[k];
          const existing = (prevKf[k] ?? []).filter((kf) => kf.frame !== currentFrame);
          existing.push({
            id: `kf-${selectedNode.id}-${k}-${currentFrame}`,
            frame: currentFrame,
            value: val,
            interpolation: 'ease-in-out',
          });
          existing.sort((a, b) => a.frame - b.frame);
          prevKf[k] = existing;
        }
        return { ...n, keyframes: prevKf };
      },
      true
    );
    setStatusMessage(`Keyframed ${selectedNode.name} transform at frame ${currentFrame}.`);
  }, [selectedNode, currentFrame, updateNode]);

  const handleRenderStillToMedia = useCallback(() => {
    const w = 640;
    const h = 360;
    const passes = rasterizeScene3DDocumentPasses(sceneDoc, w, h, currentFrame);
    const depthGuide = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      depthGuide[i] = passes.depth[i * 4] / 255;
    }
    const denoised = denoiseRenderPassBilateral(passes.beauty, w, h, 1, 20, depthGuide, 0.08);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(w, h);
    img.data.set(denoised);
    ctx.putImageData(img, 0, 0);
    const dataUrl = canvas.toDataURL('image/png');
    const newMedia: MediaItem = {
      id: `cgi-render-${Date.now().toString(36)}`,
      name: `CGI Render f${currentFrame}.png`,
      kind: 'image',
      bin: 'CGI Renders',
      src: dataUrl,
      thumbnailUrl: dataUrl,
      codec: 'PNG',
      width: w,
      height: h,
      fps: project.canvas.fps,
      durationFrames: 120,
      colorSpace: 'sRGB',
      importedAt: Date.now(),
    };
    onCommitProject((p) => ({
      ...p,
      media: [newMedia, ...p.media],
    }));
    setStatusMessage('Rendered denoised CGI still into Media Pool ("CGI Renders").');
  }, [sceneDoc, currentFrame, project.canvas.fps, onCommitProject]);

  const handleExportExr = useCallback(() => {
    const w = 640;
    const h = 360;
    const passes = rasterizeScene3DDocumentPasses(sceneDoc, w, h, currentFrame);
    const bytes = encodeExrRgba(passes.beauty, w, h);
    triggerDownload(bytes, `lookout_cgi_f${currentFrame}.exr`, 'image/x-exr');
    setStatusMessage('Exported OpenEXR 2.0 FLOAT32 beauty pass.');
  }, [sceneDoc, currentFrame]);

  const handleExportUsda = useCallback(() => {
    const usda = exportScene3DToUsda(sceneDoc);
    triggerDownload(usda, 'lookout_scene.usda', 'text/plain;charset=utf-8');
    setStatusMessage('Exported ASCII Universal Scene Description (.usda).');
  }, [sceneDoc]);

  const handleExportGlb = useCallback(() => {
    const glb = exportScene3DToGlb(sceneDoc, currentFrame);
    triggerDownload(glb, 'lookout_scene.glb', 'model/gltf-binary');
    setStatusMessage('Exported binary glTF 2.0 (.glb).');
  }, [sceneDoc, currentFrame]);

  const handleExportObj = useCallback(() => {
    const obj = exportScene3DToObj(sceneDoc, currentFrame);
    triggerDownload(obj.objText, 'lookout_scene.obj', 'text/plain;charset=utf-8');
    setStatusMessage('Exported Wavefront OBJ (.obj).');
  }, [sceneDoc, currentFrame]);

  const handleExportCyclesScript = useCallback(() => {
    const py = generateBlenderCyclesScript(sceneDoc, {
      samples: cyclesSamples,
      width: project.canvas.width,
      height: project.canvas.height,
    });
    triggerDownload(py, 'lookout_cycles_render.py', 'text/x-python;charset=utf-8');
    setStatusMessage('Exported runnable Blender Cycles Python (.py) bridge script.');
  }, [sceneDoc, cyclesSamples, project.canvas.width, project.canvas.height]);

  const handleImportUsda = useCallback(async (file: File) => {
    const text = await file.text();
    const parsed = importUsdaToScene3D(text);
    if (parsed.nodes.length === 0) {
      setStatusMessage('No Mesh prims found in .usda file.');
      return;
    }
    setSceneDoc((prev) => ({
      ...prev,
      nodes: [...prev.nodes, ...parsed.nodes],
    }));
    setSelectedNodeId(parsed.nodes[0].id);
    setStatusMessage(`Imported ${parsed.nodes.length} mesh prim(s) from ${file.name}.`);
  }, []);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#0D1014] text-[#E6EAF0] overflow-hidden">
      <input
        ref={usdaImportRef}
        type="file"
        accept=".usda,.usd"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportUsda(f);
          e.target.value = '';
        }}
      />

      {/* Context-Sensitive CGI Toolbar */}
      <div className="px-1.5 pt-1.5 shrink-0">
        <WorkspaceContextBar
          workspace="cgi"
          leftVisible={!cgiLayout.leftCollapsed}
          rightVisible={!cgiLayout.rightCollapsed}
          onToggleLeft={() => toggleCgiPanel('left')}
          onToggleRight={() => toggleCgiPanel('right')}
          onResetLayout={resetCgiLayout}
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              title="Undo CGI change"
              className="graphite-btn h-5 px-1.5 text-[9.5px] flex items-center gap-1 disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-3 h-3" />
              Undo
            </button>
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title="Redo CGI change"
              className="graphite-btn h-5 px-1.5 text-[9.5px] flex items-center gap-1 disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="w-3 h-3" />
              Redo
            </button>
            <button
              type="button"
              onClick={() => persistSceneToProject(sceneDoc)}
              className="graphite-btn h-5 px-2 text-[9.5px] flex items-center gap-1 cursor-pointer"
              title="Save 3D Scene Document to Project"
            >
              <Save className="w-3 h-3" />
              Save Scene
            </button>
            <span className="text-[10px] text-[#8B939E] tabular-nums whitespace-nowrap shrink-0">
              {sceneDoc.nodes.length} objects · f{currentFrame}
            </span>
          </div>
        </WorkspaceContextBar>
      </div>

      {/* Main 3-Column CGI Production Layout */}
      <div className={`flex-1 flex min-h-0 gap-0 p-1.5 overflow-hidden ${cgiLayout.swapSidePanels ? 'flex-row-reverse' : 'flex-row'}`}>
        {/* Left: Scene Hierarchy & Add Menu */}
        {cgiLayout.leftCollapsed ? (
          <CollapsedPanelRail
            side="left"
            label="Scene Hierarchy"
            onExpand={() => toggleCgiPanel('left')}
            className={cgiLayout.swapSidePanels ? 'ml-1.5' : 'mr-1.5'}
          />
        ) : (
          <>
            <aside
              style={{ width: `${cgiLayout.leftWidth}px` }}
              className="shrink-0 graphite-panel rounded-xl flex flex-col min-h-0 overflow-hidden"
            >
              <div className="px-3 py-2 border-b border-[#2A3038] flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#F0F2F5] flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" />
                  Scene Hierarchy
                </span>
            <span className="text-[9px] font-mono text-[#737D88]">{sceneDoc.nodes.length} nodes</span>
          </div>

          <div className="p-2 border-b border-[#242931] flex flex-wrap gap-1">
            {(['box', 'sphere', 'cylinder', 'torus', 'plane'] as Scene3DPrimitiveKind[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => addPrimitive(p)}
                className="graphite-btn h-5 px-1.5 text-[9px] capitalize cursor-pointer flex items-center gap-0.5"
              >
                <Plus className="w-2.5 h-2.5" />
                {p}
              </button>
            ))}
            <button
              type="button"
              onClick={add3DText}
              className="graphite-btn h-5 px-1.5 text-[9px] cursor-pointer flex items-center gap-0.5"
            >
              <Type className="w-2.5 h-2.5" />
              Text
            </button>
            <button
              type="button"
              onClick={() => addLight('rect-area')}
              className="graphite-btn h-5 px-1.5 text-[9px] cursor-pointer flex items-center gap-0.5"
            >
              <Sun className="w-2.5 h-2.5" />
              Area
            </button>
            <button
              type="button"
              onClick={() => addLight('point')}
              className="graphite-btn h-5 px-1.5 text-[9px] cursor-pointer flex items-center gap-0.5"
            >
              <Lightbulb className="w-2.5 h-2.5" />
              Point
            </button>
            <button
              type="button"
              onClick={() => addLight('spot')}
              className="graphite-btn h-5 px-1.5 text-[9px] cursor-pointer flex items-center gap-0.5"
            >
              <Lightbulb className="w-2.5 h-2.5" />
              Spot
            </button>
            <button
              type="button"
              onClick={() => addLight('directional')}
              className="graphite-btn h-5 px-1.5 text-[9px] cursor-pointer flex items-center gap-0.5"
            >
              <Sun className="w-2.5 h-2.5" />
              Dir
            </button>
            <button
              type="button"
              onClick={addCamera}
              className="graphite-btn h-5 px-1.5 text-[9px] cursor-pointer flex items-center gap-0.5"
            >
              <Camera className="w-2.5 h-2.5" />
              Cam
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {sceneDoc.nodes.map((node) => {
              const active = node.id === selectedNodeId;
              return (
                <div
                  key={node.id}
                  onClick={() => setSelectedNodeId(node.id)}
                  className={`flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg text-[10.5px] cursor-pointer transition-colors ${
                    active ? 'bg-[#22272F] text-white border border-[#8298B0]/55' : 'hover:bg-[#191E25] text-[#C8D0DC]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {node.kind === 'light' ? (
                      <Sun className="w-3 h-3 text-amber-300 shrink-0" />
                    ) : node.kind === 'camera' ? (
                      <Camera className="w-3 h-3 text-[#9BB4CE] shrink-0" />
                    ) : node.kind === 'text3d' ? (
                      <Type className="w-3 h-3 text-emerald-300 shrink-0" />
                    ) : (
                      <Box className="w-3 h-3 text-[#B8C2CF] shrink-0" />
                    )}
                    <span className="truncate">{node.name}</span>
                  </div>
                  <button
                    type="button"
                    title={node.visible ? 'Hide node' : 'Show node'}
                    onClick={(e) => {
                      e.stopPropagation();
                      updateNode(node.id, (n) => ({ ...n, visible: !n.visible }));
                    }}
                    className="text-[#737D88] hover:text-white cursor-pointer shrink-0"
                  >
                    {node.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-50" />}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="p-2 border-t border-[#242931] space-y-1.5 text-[9.5px] font-mono">
            <div className="flex items-center justify-between text-[#AAB1BA]">
              <span>Renderer</span>
              <span className="text-[#F0F2F5]">WebGL2 PBR</span>
            </div>
            <div className="flex items-center justify-between text-[#AAB1BA]">
              <span>Blender Cycles</span>
              <span className={caps?.blenderAvailable ? 'text-emerald-300' : 'text-amber-200'}>
                {caps?.blenderAvailable ? caps.blenderVersion?.slice(0, 14) : 'Not Installed'}
              </span>
            </div>
            <div className="flex gap-1 pt-1">
              <button
                type="button"
                onClick={() => usdaImportRef.current?.click()}
                className="graphite-btn flex-1 h-6 text-[9.5px] cursor-pointer flex items-center justify-center gap-1"
              >
                <Upload className="w-3 h-3" />
                USDA
              </button>
              <button
                type="button"
                disabled={!selectedNodeId}
                onClick={deleteSelectedNode}
                className="graphite-btn h-6 px-2 text-red-300 disabled:opacity-40 cursor-pointer"
                title="Delete selected node"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        </aside>
            <PanelResizeDivider
              orientation="vertical"
              label="Resize CGI scene hierarchy"
              resizing={cgiResizingAxis === 'left'}
              onPointerDown={(e) => startCgiResize('left', e)}
              onDoubleClick={() => toggleCgiPanel('left')}
            />
          </>
        )}

        {/* Center: Large 3D PBR Viewport with Collapsible Bottom Dock */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 relative rounded-xl overflow-hidden border border-[#2A3038] bg-[#080A0D]">
          <div className="flex-1 min-h-0 relative">
            <Viewport3D
              doc={sceneDoc}
              frame={currentFrame}
              selectedNodeId={selectedNodeId}
              renderPass={renderPass}
              gizmoMode={gizmoMode}
              gizmoSpace="local"
              snapEnabled={false}
              onSelectNode={setSelectedNodeId}
              onChangeNodeTransform={handleChangeTransform}
              onCaptureCanvasReady={(c) => {
                captureCanvasRef.current = c;
              }}
            />
          </div>

          {/* Collapsible Bottom Control Dock (no backdrop-filter over WebGL) */}
          <div className="bg-[#12161C] border-t border-[#2A3038] px-3 py-1.5 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDockCollapsed((v) => !v)}
                className="graphite-btn h-6 px-2 text-[9.5px] font-mono cursor-pointer"
              >
                {dockCollapsed ? 'Show Tools' : 'Hide Tools'}
              </button>
              {!dockCollapsed && (
                <>
                  {(
                    [
                      ['translate', Move, 'Move'],
                      ['rotate', RotateCw, 'Rotate'],
                      ['scale', Scale, 'Scale'],
                    ] as const
                  ).map(([mode, Icon, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setGizmoMode(mode)}
                      className={`h-6 px-2 rounded text-[9.5px] flex items-center gap-1 cursor-pointer ${
                        gizmoMode === mode ? 'graphite-btn-active' : 'graphite-btn'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      {label}
                    </button>
                  ))}
                  <select
                    aria-label="Render pass channel"
                    value={renderPass}
                    onChange={(e) => setRenderPass(e.target.value as RenderPassChannel)}
                    className="h-6 px-2 rounded bg-[#0D1014] border border-[#303740] text-[9.5px] font-mono text-[#F0F2F5]"
                  >
                    <option value="beauty">AOV: Beauty</option>
                    <option value="alpha">AOV: Alpha</option>
                    <option value="depth">AOV: Depth (Z)</option>
                    <option value="normal">AOV: Normal</option>
                  </select>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {statusMessage && (
                <span className="text-[9.5px] font-mono text-[#AAB1BA] truncate max-w-[260px]">
                  {statusMessage}
                </span>
              )}
              <button
                type="button"
                onClick={handleRenderStillToMedia}
                className="graphite-btn-active h-6 px-2.5 text-[9.5px] flex items-center gap-1 cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                Render to Media
              </button>
              <button
                type="button"
                onClick={() => onSwitchWorkspace('edit')}
                className="graphite-btn h-6 px-2 text-[9.5px] flex items-center gap-1 cursor-pointer"
              >
                <Send className="w-3 h-3" />
                Edit
              </button>
            </div>
          </div>
        </main>

        {/* Right: Context-Sensitive CGI Inspector */}
        {cgiLayout.rightCollapsed ? (
          <CollapsedPanelRail
            side="right"
            label="Object & Material Inspector"
            onExpand={() => toggleCgiPanel('right')}
            className={cgiLayout.swapSidePanels ? 'mr-1.5' : 'ml-1.5'}
          />
        ) : (
          <>
            <PanelResizeDivider
              orientation="vertical"
              label="Resize CGI inspector"
              resizing={cgiResizingAxis === 'right'}
              onPointerDown={(e) => startCgiResize('right', e)}
              onDoubleClick={() => toggleCgiPanel('right')}
            />
            <aside
              style={{ width: `${cgiLayout.rightWidth}px` }}
              className="shrink-0 graphite-panel rounded-xl flex flex-col min-h-0 overflow-hidden"
            >
              <div className="grid grid-cols-4 border-b border-[#2A3038] text-[9.5px] font-mono">
            {(
              [
                ['model', 'Model'],
                ['material', 'Shader'],
                ['rig', 'Rig/IK'],
                ['render', 'Render'],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                onClick={() => setInspectorTab(tab)}
                className={`py-2 text-center cursor-pointer transition-colors ${
                  inspectorTab === tab
                    ? 'bg-[#22272F] text-white border-b-2 border-[#8298B0]'
                    : 'text-[#8C96A5] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3 text-[10.5px]">
            {inspectorTab === 'model' ? (
              selectedNode ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-[#F0F2F5] truncate">{selectedNode.name}</span>
                    <span className="text-[9px] font-mono uppercase text-[#737D88] shrink-0">{selectedNode.kind}</span>
                  </div>

                  {/* Selection Mode & Parenting */}
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-4 gap-1 text-[9px] font-mono">
                      {(['object', 'vertex', 'edge', 'face'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setSelectionMode(m)}
                          className={`h-5 rounded capitalize cursor-pointer ${
                            selectionMode === m ? 'graphite-btn-active' : 'graphite-btn'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-mono text-[#737D88] shrink-0">Parent</span>
                      <select
                        aria-label="Node parent"
                        value={selectedNode.parentId ?? ''}
                        onChange={(e) => {
                          const pid = e.target.value || null;
                          updateNode(selectedNode.id, (n) => ({ ...n, parentId: pid }), true);
                        }}
                        className="flex-1 h-6 px-1.5 rounded bg-[#0D1014] border border-[#2F353F] text-[9.5px] font-mono text-[#E6EAF0]"
                      >
                        <option value="">None (World Root)</option>
                        {sceneDoc.nodes
                          .filter((n) => n.id !== selectedNode.id)
                          .map((n) => (
                            <option key={n.id} value={n.id}>{n.name}</option>
                          ))}
                      </select>
                    </div>
                  </div>

                  {meshStats && (
                    <div className="grid grid-cols-2 gap-1.5 font-mono text-[9.5px]">
                      <div className="graphite-well px-2 py-1">
                        <span className="text-[#737D88] block text-[8px]">VERTICES</span>
                        <span>{meshStats.vertexCount}</span>
                      </div>
                      <div className="graphite-well px-2 py-1">
                        <span className="text-[#737D88] block text-[8px]">TRIANGLES</span>
                        <span>{meshStats.triangleCount}</span>
                      </div>
                      <div className="graphite-well px-2 py-1 col-span-2">
                        <span className="text-[#737D88] block text-[8px]">SURFACE AREA / DEGEN</span>
                        <span>{meshStats.surfaceArea.toFixed(2)} m² · {meshStats.degenerateTriangles} degen</span>
                      </div>
                    </div>
                  )}

                  {/* Full Transform: Position, Rotation, Scale & Keyframing */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[9.5px] font-mono uppercase text-[#737D88] flex items-center gap-1">
                        <Sliders className="w-3 h-3" /> Transform
                      </span>
                      <button
                        type="button"
                        onClick={handleKeyframeTransform}
                        className="graphite-btn h-5 px-1.5 text-[9px] font-mono flex items-center gap-1 cursor-pointer"
                        title="Record transform keyframes at current frame"
                      >
                        <KeyRound className="w-2.5 h-2.5" />
                        Key f{currentFrame}
                      </button>
                    </div>
                    {(['posX', 'posY', 'posZ'] as const).map((k) => (
                      <PrecisionSlider
                        key={k}
                        label={k.toUpperCase()}
                        value={selectedNode.transform[k]}
                        min={-8}
                        max={8}
                        step={0.05}
                        defaultValue={0}
                        onChange={(v) => updateNode(selectedNode.id, (n) => ({ ...n, transform: { ...n.transform, [k]: v } }))}
                      />
                    ))}
                    {(['rotX', 'rotY', 'rotZ'] as const).map((k) => (
                      <PrecisionSlider
                        key={k}
                        label={`${k.toUpperCase()}°`}
                        value={selectedNode.transform[k]}
                        min={-180}
                        max={180}
                        step={1}
                        defaultValue={0}
                        onChange={(v) => updateNode(selectedNode.id, (n) => ({ ...n, transform: { ...n.transform, [k]: v } }))}
                      />
                    ))}
                    {(['scaleX', 'scaleY', 'scaleZ'] as const).map((k) => (
                      <PrecisionSlider
                        key={k}
                        label={k.toUpperCase()}
                        value={selectedNode.transform[k]}
                        min={0.1}
                        max={4}
                        step={0.05}
                        defaultValue={1}
                        onChange={(v) => updateNode(selectedNode.id, (n) => ({ ...n, transform: { ...n.transform, [k]: v } }))}
                      />
                    ))}
                  </div>

                  {/* Light Inspector */}
                  {selectedNode.kind === 'light' && selectedNode.light && (
                    <div className="space-y-2 pt-2 border-t border-[#2A3038]">
                      <div className="text-[9.5px] font-mono uppercase text-[#737D88]">Light Parameters ({selectedNode.light.lightType})</div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[9.5px] text-[#AAB1BA]">Color</span>
                        <input
                          type="color"
                          value={selectedNode.light.color}
                          onChange={(e) => {
                            const color = e.target.value;
                            updateNode(selectedNode.id, (n) => ({ ...n, light: { ...n.light!, color } }));
                          }}
                          className="h-5 w-12 bg-transparent cursor-pointer"
                        />
                      </div>
                      <PrecisionSlider
                        label="Intensity"
                        value={selectedNode.light.intensity}
                        min={0}
                        max={8}
                        step={0.1}
                        defaultValue={1.6}
                        onChange={(intensity) =>
                          updateNode(selectedNode.id, (n) => ({ ...n, light: { ...n.light!, intensity } }))
                        }
                      />
                      <PrecisionSlider
                        label="Range"
                        value={selectedNode.light.range}
                        min={2}
                        max={60}
                        step={1}
                        defaultValue={24}
                        onChange={(range) =>
                          updateNode(selectedNode.id, (n) => ({ ...n, light: { ...n.light!, range } }))
                        }
                      />
                      {selectedNode.light.lightType === 'spot' && (
                        <>
                          <PrecisionSlider
                            label="Spot Angle°"
                            value={selectedNode.light.angleDeg}
                            min={5}
                            max={85}
                            step={1}
                            defaultValue={38}
                            onChange={(angleDeg) =>
                              updateNode(selectedNode.id, (n) => ({ ...n, light: { ...n.light!, angleDeg } }))
                            }
                          />
                          <PrecisionSlider
                            label="Penumbra"
                            value={selectedNode.light.penumbra}
                            min={0}
                            max={1}
                            step={0.02}
                            defaultValue={0.35}
                            onChange={(penumbra) =>
                              updateNode(selectedNode.id, (n) => ({ ...n, light: { ...n.light!, penumbra } }))
                            }
                          />
                        </>
                      )}
                      <label className="flex items-center gap-2 text-[9.5px] font-mono text-[#C8D0DC] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedNode.light.castShadow}
                          onChange={(e) => {
                            const castShadow = e.target.checked;
                            updateNode(selectedNode.id, (n) => ({ ...n, light: { ...n.light!, castShadow } }));
                          }}
                        />
                        Cast Soft Shadows
                      </label>
                    </div>
                  )}

                  {/* Camera Inspector */}
                  {selectedNode.kind === 'camera' && selectedNode.camera && (
                    <div className="space-y-2 pt-2 border-t border-[#2A3038]">
                      <div className="flex items-center justify-between">
                        <span className="text-[9.5px] font-mono uppercase text-[#737D88]">Camera Optics</span>
                        <button
                          type="button"
                          onClick={() => {
                            commitSceneDoc((prev) => ({ ...prev, activeCameraId: selectedNode.id }));
                            setStatusMessage(`Set ${selectedNode.name} as active render camera.`);
                          }}
                          className={`h-5 px-2 rounded text-[9px] cursor-pointer ${
                            sceneDoc.activeCameraId === selectedNode.id ? 'graphite-btn-active' : 'graphite-btn'
                          }`}
                        >
                          {sceneDoc.activeCameraId === selectedNode.id ? 'Active Cam' : 'Set Active'}
                        </button>
                      </div>
                      <PrecisionSlider
                        label={`FOV (${(18 / Math.tan(((selectedNode.camera.fovDeg || 42) * Math.PI) / 360)).toFixed(0)}mm)`}
                        value={selectedNode.camera.fovDeg}
                        min={14}
                        max={110}
                        step={1}
                        defaultValue={42}
                        onChange={(fovDeg) =>
                          updateNode(selectedNode.id, (n) => ({ ...n, camera: { ...n.camera!, fovDeg } }))
                        }
                      />
                      <PrecisionSlider
                        label="Focus Dist (m)"
                        value={selectedNode.camera.focusDistance}
                        min={0.5}
                        max={30}
                        step={0.25}
                        defaultValue={5}
                        onChange={(focusDistance) =>
                          updateNode(selectedNode.id, (n) => ({ ...n, camera: { ...n.camera!, focusDistance } }))
                        }
                      />
                      <label className="flex items-center gap-2 text-[9.5px] font-mono text-[#C8D0DC] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedNode.camera.dofEnabled}
                          onChange={(e) => {
                            const dofEnabled = e.target.checked;
                            updateNode(selectedNode.id, (n) => ({ ...n, camera: { ...n.camera!, dofEnabled } }));
                          }}
                        />
                        Depth of Field (DoF)
                      </label>
                    </div>
                  )}

                  {selectedNode.kind === 'mesh' && (
                    <div className="space-y-2.5 pt-2 border-t border-[#2A3038]">
                      <div className="flex items-center justify-between">
                        <span className="text-[9.5px] font-mono uppercase text-[#737D88] flex items-center gap-1">
                          <Wand2 className="w-3 h-3" /> Polygon & Modifiers
                        </span>
                        <button
                          type="button"
                          onClick={() => setSculptMode((v) => !v)}
                          className={`h-5 px-2 rounded text-[9px] font-mono cursor-pointer ${
                            sculptMode ? 'graphite-btn-active' : 'graphite-btn'
                          }`}
                        >
                          {sculptMode ? 'Sculpt: ON' : 'Sculpt Mode'}
                        </button>
                      </div>

                      {sculptMode && (
                        <div className="graphite-well p-2 space-y-2">
                          <div className="grid grid-cols-5 gap-1 text-[8.5px] font-mono">
                            {(['grab', 'inflate', 'flatten', 'smooth', 'pinch'] as SculptBrushMode[]).map((b) => (
                              <button
                                key={b}
                                type="button"
                                onClick={() => setSculptBrush(b)}
                                className={`h-5 rounded capitalize cursor-pointer ${
                                  sculptBrush === b ? 'graphite-btn-active' : 'graphite-btn'
                                }`}
                              >
                                {b}
                              </button>
                            ))}
                          </div>
                          <PrecisionSlider
                            label="Brush Radius"
                            value={sculptRadius}
                            min={0.15}
                            max={2.5}
                            step={0.05}
                            defaultValue={0.8}
                            onChange={setSculptRadius}
                          />
                          <PrecisionSlider
                            label="Brush Strength"
                            value={sculptStrength}
                            min={0.05}
                            max={1.5}
                            step={0.05}
                            defaultValue={0.5}
                            onChange={setSculptStrength}
                          />
                          <div className="flex items-center justify-between text-[9px] font-mono text-[#AAB1BA]">
                            <span>Symmetry:</span>
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input type="checkbox" checked={sculptSymX} onChange={(e) => setSculptSymX(e.target.checked)} /> X
                            </label>
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input type="checkbox" checked={sculptSymY} onChange={(e) => setSculptSymY(e.target.checked)} /> Y
                            </label>
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input type="checkbox" checked={sculptSymZ} onChange={(e) => setSculptSymZ(e.target.checked)} /> Z
                            </label>
                          </div>
                          <button
                            type="button"
                            onClick={() => applyModelOp('sculpt')}
                            className="graphite-btn-active w-full h-6 text-[9.5px] cursor-pointer"
                          >
                            Apply {sculptBrush.toUpperCase()} Stroke @ v{targetVertexIndex}
                          </button>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-1.5 text-[9px] font-mono">
                        <label className="flex items-center justify-between graphite-well px-2 py-1">
                          <span className="text-[#737D88]">Face #</span>
                          <input
                            type="number"
                            min={0}
                            value={targetFaceIndex}
                            onChange={(e) => setTargetFaceIndex(Math.max(0, Number(e.target.value) || 0))}
                            className="w-12 bg-transparent text-right text-[#F0F2F5]"
                          />
                        </label>
                        <label className="flex items-center justify-between graphite-well px-2 py-1">
                          <span className="text-[#737D88]">Vert #</span>
                          <input
                            type="number"
                            min={0}
                            value={targetVertexIndex}
                            onChange={(e) => setTargetVertexIndex(Math.max(0, Number(e.target.value) || 0))}
                            className="w-12 bg-transparent text-right text-[#F0F2F5]"
                          />
                        </label>
                      </div>

                      <PrecisionSlider
                        label="Extrude Distance"
                        value={extrudeDist}
                        min={0.05}
                        max={1.5}
                        step={0.05}
                        defaultValue={0.35}
                        onChange={setExtrudeDist}
                      />
                      <PrecisionSlider
                        label="Bevel Amount"
                        value={bevelAmt}
                        min={0.01}
                        max={0.35}
                        step={0.01}
                        defaultValue={0.08}
                        onChange={setBevelAmt}
                      />
                      <PrecisionSlider
                        label="Prop Edit Radius"
                        value={propEditRadius}
                        min={0.2}
                        max={2.5}
                        step={0.1}
                        defaultValue={0.9}
                        onChange={setPropEditRadius}
                      />

                      <div className="grid grid-cols-2 gap-1.5">
                        <button type="button" onClick={() => applyModelOp('extrude')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Extrude Face
                        </button>
                        <button type="button" onClick={() => applyModelOp('bevel')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Bevel Edges
                        </button>
                        <button type="button" onClick={() => applyModelOp('inset')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Inset Face
                        </button>
                        <button type="button" onClick={() => applyModelOp('loop-cut-y')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Loop Cut (Y)
                        </button>
                        <button type="button" onClick={() => applyModelOp('subdivide')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Subdivide
                        </button>
                        <button type="button" onClick={() => applyModelOp('optimize')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Weld Optimize
                        </button>
                        <button type="button" onClick={() => applyModelOp('merge-verts')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Merge Verts
                        </button>
                        <button type="button" onClick={() => applyModelOp('delete-face')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Delete Face
                        </button>
                        <button type="button" onClick={() => applyModelOp('prop-edit')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Prop Transform
                        </button>
                        <button type="button" onClick={() => applyModelOp('array')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Array (x3)
                        </button>
                        <button type="button" onClick={() => applyModelOp('mirror-x')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Mirror (X)
                        </button>
                        <button type="button" onClick={() => applyModelOp('uv-box')} className="graphite-btn h-6 text-[9.5px] cursor-pointer">
                          Box UV Unwrap
                        </button>
                        <button type="button" onClick={() => applyModelOp('uv-planar')} className="graphite-btn h-6 text-[9.5px] cursor-pointer col-span-2">
                          Planar UV Projection
                        </button>
                      </div>

                      {/* Voxel Boolean CSG */}
                      <div className="graphite-well p-2 space-y-1.5">
                        <div className="text-[9px] font-mono uppercase text-[#737D88]">Boolean CSG Target</div>
                        <select
                          aria-label="Boolean CSG target mesh"
                          value={booleanTargetId}
                          onChange={(e) => setBooleanTargetId(e.target.value)}
                          className="w-full h-6 px-1.5 rounded bg-[#0D1014] border border-[#2F353F] text-[9.5px] font-mono text-[#E6EAF0]"
                        >
                          <option value="">Select 2nd Mesh...</option>
                          {sceneDoc.nodes
                            .filter((n) => n.kind === 'mesh' && n.id !== selectedNode.id)
                            .map((n) => (
                              <option key={n.id} value={n.id}>{n.name}</option>
                            ))}
                        </select>
                        <div className="grid grid-cols-3 gap-1">
                          <button type="button" onClick={() => applyBooleanOp('union')} className="graphite-btn h-6 text-[9px] cursor-pointer">
                            Union
                          </button>
                          <button type="button" onClick={() => applyBooleanOp('subtract')} className="graphite-btn h-6 text-[9px] cursor-pointer">
                            Subtract
                          </button>
                          <button type="button" onClick={() => applyBooleanOp('intersect')} className="graphite-btn h-6 text-[9px] cursor-pointer">
                            Intersect
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-[#737D88] text-[10.5px]">Select a node in the Scene Hierarchy to edit geometry and transforms.</div>
              )
            ) : inspectorTab === 'material' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[9.5px] font-mono uppercase text-[#737D88]">UV Layout & Procedural Texture</span>
                </div>
                <div className="flex items-center gap-2">
                  <canvas
                    ref={uvCanvasRef}
                    width={140}
                    height={140}
                    className="w-[120px] h-[120px] rounded border border-[#2A3038] bg-[#0B0D10] shrink-0"
                  />
                  <div className="flex-1 space-y-1.5">
                    <button
                      type="button"
                      disabled={!selectedNode || selectedNode.kind !== 'mesh'}
                      onClick={() => applyModelOp('uv-box')}
                      className="graphite-btn w-full h-6 text-[9.5px] cursor-pointer disabled:opacity-40"
                    >
                      Box UV Unwrap
                    </button>
                    <button
                      type="button"
                      disabled={!selectedNode || selectedNode.kind !== 'mesh'}
                      onClick={() => applyModelOp('uv-planar')}
                      className="graphite-btn w-full h-6 text-[9.5px] cursor-pointer disabled:opacity-40"
                    >
                      Planar UV Unwrap
                    </button>
                    <div className="text-[8.5px] font-mono text-[#737D88]">
                      Wireframe plots vertex UV coordinates over procedural shader map.
                    </div>
                  </div>
                </div>

                <div className="text-[9.5px] font-mono uppercase text-[#737D88]">PBR Material Library</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {CGI_MATERIAL_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={!selectedNode || (selectedNode.kind !== 'mesh' && selectedNode.kind !== 'text3d')}
                      onClick={() => {
                        if (!selectedNode) return;
                        updateNode(selectedNode.id, (n) => ({ ...n, material: { ...preset.config } }), true);
                        setStatusMessage(`Applied material "${preset.label}".`);
                      }}
                      className="graphite-well p-1.5 text-left hover:border-[#8298B0]/65 cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
                    >
                      <span
                        className="w-4 h-4 rounded-sm border border-white/20 shrink-0"
                        style={{ backgroundColor: preset.config.baseColor }}
                      />
                      <span className="text-[9.5px] truncate">{preset.label}</span>
                    </button>
                  ))}
                </div>
                {selectedNode?.material && (
                  <div className="space-y-2 pt-2 border-t border-[#2A3038]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[9.5px] text-[#AAB1BA]">Base / Emissive</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="color"
                          aria-label="Material base color"
                          value={selectedNode.material.baseColor}
                          onChange={(e) => {
                            const baseColor = e.target.value;
                            updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, baseColor } }));
                          }}
                          className="h-5 w-10 bg-transparent cursor-pointer"
                        />
                        <input
                          type="color"
                          aria-label="Material emissive color"
                          value={selectedNode.material.emissiveColor}
                          onChange={(e) => {
                            const emissiveColor = e.target.value;
                            updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, emissiveColor } }));
                          }}
                          className="h-5 w-10 bg-transparent cursor-pointer"
                        />
                      </div>
                    </div>
                    <select
                      aria-label="Procedural texture"
                      value={selectedNode.material.proceduralTexture}
                      onChange={(e) => {
                        const proceduralTexture = e.target.value as Scene3DProceduralTexture;
                        updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, proceduralTexture } }), true);
                      }}
                      className="w-full h-6 px-2 rounded bg-[#0D1014] border border-[#2F353F] text-[9.5px] font-mono text-[#E6EAF0]"
                    >
                      <option value="none">Procedural Map: None</option>
                      <option value="checker">Procedural Map: Checkerboard</option>
                      <option value="grid">Procedural Map: Brushed / Grid</option>
                      <option value="noise">Procedural Map: fBM Noise</option>
                      <option value="gradient">Procedural Map: Gradient</option>
                    </select>
                    <PrecisionSlider
                      label="Roughness"
                      value={selectedNode.material.roughness}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0.4}
                      onChange={(roughness) =>
                        updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, roughness } }))
                      }
                    />
                    <PrecisionSlider
                      label="Metallic"
                      value={selectedNode.material.metallic}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(metallic) =>
                        updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, metallic } }))
                      }
                    />
                    <PrecisionSlider
                      label="Clearcoat"
                      value={selectedNode.material.clearcoat}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(clearcoat) =>
                        updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, clearcoat } }))
                      }
                    />
                    <PrecisionSlider
                      label="Transmission"
                      value={selectedNode.material.transmission}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(transmission) =>
                        updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, transmission } }))
                      }
                    />
                    <PrecisionSlider
                      label="Opacity"
                      value={selectedNode.material.opacity}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={1}
                      onChange={(opacity) =>
                        updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, opacity } }))
                      }
                    />
                    <PrecisionSlider
                      label="Emissive Glow"
                      value={selectedNode.material.emissiveIntensity}
                      min={0}
                      max={3}
                      step={0.05}
                      defaultValue={0}
                      onChange={(emissiveIntensity) =>
                        updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, emissiveIntensity } }))
                      }
                    />
                    <PrecisionSlider
                      label="IOR"
                      value={selectedNode.material.ior}
                      min={1}
                      max={2.4}
                      step={0.02}
                      defaultValue={1.5}
                      onChange={(ior) =>
                        updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, ior } }))
                      }
                    />
                    <label className="flex items-center gap-2 text-[9.5px] font-mono text-[#C8D0DC] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedNode.material.wireframe)}
                        onChange={(e) => {
                          const wireframe = e.target.checked;
                          updateNode(selectedNode.id, (n) => ({ ...n, material: { ...n.material!, wireframe } }), true);
                        }}
                      />
                      Wireframe Overlay
                    </label>
                  </div>
                )}
              </div>
            ) : inspectorTab === 'rig' ? (
              <div className="space-y-3">
                <div className="text-[9.5px] font-mono uppercase text-[#737D88]">Analytic 2-Bone IK Solver</div>
                <PrecisionSlider
                  label="Target X"
                  value={ikTarget.x}
                  min={-2.2}
                  max={2.2}
                  step={0.05}
                  defaultValue={1.4}
                  onChange={(x) => setIkTarget((t) => ({ ...t, x }))}
                />
                <PrecisionSlider
                  label="Target Y"
                  value={ikTarget.y}
                  min={-2.2}
                  max={2.2}
                  step={0.05}
                  defaultValue={1.1}
                  onChange={(y) => setIkTarget((t) => ({ ...t, y }))}
                />
                <PrecisionSlider
                  label="Target Z"
                  value={ikTarget.z}
                  min={-2.2}
                  max={2.2}
                  step={0.05}
                  defaultValue={0.4}
                  onChange={(z) => setIkTarget((t) => ({ ...t, z }))}
                />
                <div className="graphite-well p-2 font-mono text-[9.5px] space-y-1 text-[#C8D0DC]">
                  <div>Mid Joint: ({ikPreview.midPos.x.toFixed(2)}, {ikPreview.midPos.y.toFixed(2)}, {ikPreview.midPos.z.toFixed(2)})</div>
                  <div>End Effector: ({ikPreview.endPos.x.toFixed(2)}, {ikPreview.endPos.y.toFixed(2)}, {ikPreview.endPos.z.toFixed(2)})</div>
                  <div className={ikPreview.reachable ? 'text-emerald-300' : 'text-amber-200'}>
                    Reachable: {ikPreview.reachable ? 'YES' : 'CLAMPED'} · err={ikPreview.targetError.toFixed(4)}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-[9.5px] font-mono uppercase text-[#737D88]">Interchange & Production Render</div>
                <PrecisionSlider
                  label="Cycles Samples"
                  value={cyclesSamples}
                  min={8}
                  max={512}
                  step={8}
                  defaultValue={64}
                  onChange={setCyclesSamples}
                />
                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    onClick={handleExportExr}
                    className="graphite-btn h-7 text-[10px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Export OpenEXR Beauty Pass (.exr)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportUsda}
                    className="graphite-btn h-7 text-[10px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Export ASCII USD (.usda)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportGlb}
                    className="graphite-btn h-7 text-[10px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Export Binary glTF (.glb)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportObj}
                    className="graphite-btn h-7 text-[10px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Export Wavefront OBJ (.obj)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCyclesScript}
                    className="graphite-btn-active h-7 text-[10px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <FileCode2 className="w-3 h-3" />
                    Export Blender Cycles Script (.py)
                  </button>
                </div>
                <div className="graphite-well p-2 text-[9px] text-[#8C96A5] leading-relaxed">
                  Alembic/FBX export and in-process path tracing require native DCC/Blender binaries.
                  {caps?.blenderAvailable
                    ? ` Host detected ${caps.blenderVersion}.`
                    : ' Blender is not installed on this host — export the Cycles .py script or .usda to render externally.'}
                </div>
              </div>
            )}
          </div>
        </aside>
          </>
        )}
      </div>
    </div>
  );
});
