import { memo, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Link2,
  Palette,
  RotateCcw,
  Sparkles,
  SplitSquareHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  BUILTIN_LUTS,
  createDefaultColorManagement,
  createDefaultGrading,
  createDefaultHdrGrading,
  createDefaultPowerWindowMask,
  createDefaultSixVector,
  createGalleryStillSnapshot,
  exportGradeAs1DCubeLUT,
  exportGradeAsCubeLUT,
  matchShotToReferenceGrade,
  parseCubeLUT,
  resolveEffectiveClipColorManagement,
  validateCubeLutAccuracy,
  validateNoDoubleColorTransform,
} from '../engine/colorScience';
import { creativeLibrary } from '../engine/creativeLibrary';
import { removeKeyframe, upsertKeyframe } from '../engine/keyframes';
import {
  createDefaultColorWarper,
  parseOcioConfig,
  type OcioConfigDocument,
} from '../engine/ocioAdapter';
import { sampleClipFrameBuffer } from '../engine/renderer';
import type {
  CanvasConfig,
  Clip,
  ColorGradingState,
  ColorManagementConfig,
  KeyframeableProperty,
  LUTLayer,
  PowerWindowShape,
  ProjectState,
} from '../engine/types';
import { ColorGradingStackPanel } from './ColorGradingStackPanel';
import { ColorNodeGraphEditor } from './ColorNodeGraphEditor';
import { ColorWheels } from './ColorWheels';
import { CurvesEditor } from './CurvesEditor';
import { LiquidGlassSegmentedControl } from './LiquidGlassSelector';
import { ProgramMonitor } from './ProgramMonitor';
import { PrecisionSlider } from './RightInspector';
import { ScopesPanel } from './ScopesPanel';
import { workspaceLayoutStore } from '../engine/workspaceLayoutSystem';
import {
  CollapsedPanelRail,
  DockablePanelFrame,
  FloatingPanelOverlay,
  PanelResizeDivider,
  useWorkspaceLayout,
  WorkspaceContextBar,
} from './WorkspaceLayoutPrimitives';

type ColorBottomMode = 'wheels' | 'curves' | 'nodes';
type ColorLibraryCategory = 'stack' | 'tools' | 'stills' | 'luts' | 'presets';
type ColorInspectorGroup = 'primary' | 'science' | 'whitebalance' | 'tonal' | 'hdr' | 'hsl' | 'mask';

interface ColorWorkspaceProps {
  project: ProjectState;
  selectedClip: Clip | null;
  onSelectClip: (clipId: string) => void;
  onUpdateClip: (clipId: string, updater: (clip: Clip) => Clip) => void;
  onUpdateClips?: (clipIds: string[], updater: (clip: Clip) => Clip) => void;
  onCommitProject?: (updater: (prev: ProjectState) => ProjectState) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onStepFrame: (delta: number) => void;
  onSeekFrame: (frame: number) => void;
  onUpdateCanvas: (patch: Partial<CanvasConfig>) => void;
  onMarkIn: () => void;
  onMarkOut: () => void;
  onAddMarker: () => void;
  onSplitAtPlayhead: () => void;
  renderVersion: number;
  customLuts: LUTLayer[];
  onImportCustomLut: (lut: LUTLayer) => void;
  onDeleteCustomLut?: (lutId: string) => void;
  onDuplicateCustomLut?: (lut: LUTLayer) => void;
  /** Optional deep-link section from COLOR dropdown */
  requestedSection?: string | null;
}

const GRADE_PRESETS: { name: string; desc: string; patch: Partial<ColorGradingState> }[] = [
  {
    name: 'Nocturne Cinema',
    desc: 'Cool shadows · Filmic contrast',
    patch: {
      contrast: 1.18,
      pivot: 0.44,
      saturation: 0.92,
      temperature: -12,
      shadows: -0.08,
      highlights: 0.08,
      wheels: {
        shadows: { x: -0.14, y: -0.06, luma: -0.03 },
        midtones: { x: 0.04, y: 0.02, luma: 0 },
        highlights: { x: 0.12, y: 0.05, luma: 0.04 },
      },
    },
  },
  {
    name: 'Silver Monochrome',
    desc: 'High-microcontrast B&W',
    patch: {
      contrast: 1.28,
      saturation: 0,
      blacks: -0.12,
      whites: 0.1,
    },
  },
  {
    name: 'Warm Editorial',
    desc: 'Golden midtones · Soft lift',
    patch: {
      contrast: 1.08,
      lift: 0.04,
      temperature: 18,
      tint: 4,
      saturation: 1.08,
    },
  },
  {
    name: 'Bypass / Neutral',
    desc: 'Reset all primary controls',
    patch: createDefaultGrading(),
  },
];

function lutSwatch(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('2383')) return 'linear-gradient(90deg, #0d1b24 0%, #2b5060 35%, #b97d56 72%, #f1d9bc 100%)';
  if (n.includes('silver') || n.includes('b&w')) return 'linear-gradient(90deg, #09090b 0%, #4b4e54 45%, #a1a6af 78%, #f4f5f7 100%)';
  if (n.includes('bleach')) return 'linear-gradient(90deg, #0a0d11 0%, #303740 42%, #8e8a81 74%, #e9e6de 100%)';
  if (n.includes('tungsten')) return 'linear-gradient(90deg, #0c1626 0%, #25406b 42%, #6d7ea0 74%, #d6dff0 100%)';
  if (n.includes('arctic')) return 'linear-gradient(90deg, #0a141c 0%, #2e4b5b 42%, #7ea0b0 75%, #dce9ee 100%)';
  return 'linear-gradient(90deg, #16181f 0%, #4a5568 45%, #94a3b8 78%, #e2e8f0 100%)';
}

export const ColorWorkspace = memo(function ColorWorkspace({
  project,
  selectedClip,
  onSelectClip,
  onUpdateClip,
  onUpdateClips,
  onCommitProject,
  isPlaying,
  onTogglePlay,
  onStepFrame,
  onSeekFrame,
  onUpdateCanvas,
  onMarkIn,
  onMarkOut,
  onAddMarker,
  onSplitAtPlayhead,
  renderVersion,
  customLuts,
  onImportCustomLut,
  onDeleteCustomLut,
  onDuplicateCustomLut,
  requestedSection,
}: ColorWorkspaceProps) {
  const [leftTab, setLeftTab] = useState<ColorLibraryCategory>('stack');
  const [bottomMode, setBottomMode] = useState<ColorBottomMode>('wheels');
  const [inspectorGroup, setInspectorGroup] = useState<ColorInspectorGroup>('primary');
  const [showScopesDeck, setShowScopesDeck] = useState(true);
  const {
    layout: colorLayout,
    updateLayout: updateColorLayout,
    toggleCollapsed: toggleColorPanel,
    toggleFloating: toggleColorFloating,
    resetLayout: resetColorLayout,
    startResize: startColorResize,
    resizingAxis: colorResizingAxis,
  } = useWorkspaceLayout('color');

  const leftWidth = colorLayout.leftWidth;
  const rightWidth = colorLayout.rightWidth;
  const bottomHeight = colorLayout.bottomHeight;
  const leftCollapsed = colorLayout.leftCollapsed;
  const rightCollapsed = colorLayout.rightCollapsed;
  const showGradingDeck = !colorLayout.bottomCollapsed;
  const setLeftCollapsed = (collapsed: boolean) => updateColorLayout({ leftCollapsed: collapsed });
  const setRightCollapsed = (collapsed: boolean) => updateColorLayout({ rightCollapsed: collapsed });
  const setShowGradingDeck = (show: boolean) => updateColorLayout({ bottomCollapsed: !show });

  const [compareClipId, setCompareClipId] = useState<string | null>(null);
  const [compareStillId, setCompareStillId] = useState<string | null>(null);
  const [comparisonLayout, setComparisonLayout] = useState<'split' | 'side-by-side'>('split');
  const [matchRefClipId, setMatchRefClipId] = useState<string>('');
  const [isMatchingShot, setIsMatchingShot] = useState(false);
  const [stillNotice, setStillNotice] = useState<string | null>(null);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [cmScopeMode, setCmScopeMode] = useState<'clip' | 'project'>('clip');
  const [lutDimension, setLutDimension] = useState<1 | 3>(3);
  const [lutSize1D, setLutSize1D] = useState<256 | 1024>(256);
  const [lutError, setLutError] = useState<string | null>(null);
  const [createLutOpen, setCreateLutOpen] = useState(false);
  const [lutNameDraft, setLutNameDraft] = useState('Custom Cinema Grade');
  const [lutDescDraft, setLutDescDraft] = useState('Baked from LOOKOUT Colour Workspace');
  const [lutGridSize, setLutGridSize] = useState<17 | 33 | 65>(33);
  const [lutColorIn, setLutColorIn] = useState('Rec.709');
  const [lutColorOut, setLutColorOut] = useState('Rec.709');
  const [lutTransfer, setLutTransfer] = useState('Gamma 2.4');
  const [lutSavedNotice, setLutSavedNotice] = useState<string | null>(null);
  const [lutLibraryFilter, setLutLibraryFilter] = useState<'all' | 'mine' | 'installed'>('all');
  const [lutSearchQuery, setLutSearchQuery] = useState('');
  const [activeSixVectorKey, setActiveSixVectorKey] = useState<'reds' | 'yellows' | 'greens' | 'cyans' | 'blues' | 'magentas'>('reds');
  const [importedOcio, setImportedOcio] = useState<{ name: string; doc: OcioConfigDocument } | null>(null);
  const lutInputRef = useRef<HTMLInputElement>(null);
  const monitorCaptureRef = useRef<(() => { data: Uint8ClampedArray; width: number; height: number } | null) | null>(null);

  // React to top-toolbar COLOR dropdown deep-links
  useEffect(() => {
    if (!requestedSection) return;
    if (requestedSection === 'primary') {
      setLeftTab('tools');
      setInspectorGroup('primary');
      setRightCollapsed(false);
    } else if (requestedSection === 'wheels') {
      setBottomMode('wheels');
      setShowGradingDeck(true);
    } else if (requestedSection === 'curves') {
      setBottomMode('curves');
      setShowGradingDeck(true);
    } else if (requestedSection === 'hsl') {
      setInspectorGroup('hsl');
      setRightCollapsed(false);
    } else if (requestedSection === 'luts') {
      setLeftTab('luts');
      setLeftCollapsed(false);
    } else if (requestedSection === 'presets') {
      setLeftTab('presets');
      setLeftCollapsed(false);
    } else if (requestedSection === 'nodes') {
      setBottomMode('nodes');
      setShowGradingDeck(true);
    } else if (requestedSection === 'scopes') {
      setShowScopesDeck(true);
    }
  }, [requestedSection]);

  const videoClips = project.clips.filter((c) => c.kind !== 'audio');
  const activeClip = selectedClip && selectedClip.kind !== 'audio' ? selectedClip : videoClips[0] ?? null;

  const galleryStills = project.galleryStills ?? [];
  const compareStill = compareStillId ? galleryStills.find((s) => s.id === compareStillId) ?? null : null;
  const compareClip = !compareStill && compareClipId ? videoClips.find((c) => c.id === compareClipId) ?? null : null;
  const comparisonClipFrame = compareClip
    ? compareClip.startFrame + Math.floor(compareClip.durationFrames * 0.35)
    : null;

  const effectiveCm =
    resolveEffectiveClipColorManagement(project.colorManagement, activeClip?.grading.colorManagement) ??
    createDefaultColorManagement();

  const localFrame = activeClip ? Math.max(0, project.playheadFrame - activeClip.startFrame) : 0;

  const patchGrading = (patch: Partial<ColorGradingState>) => {
    if (!activeClip) return;
    onUpdateClip(activeClip.id, (c) => ({ ...c, grading: { ...c.grading, ...patch } }));
  };

  const applyBatchGrading = (targetIds: string[], sourceGrading: ColorGradingState, labelNotice: string) => {
    const validIds = targetIds.filter((id) => videoClips.some((c) => c.id === id));
    if (validIds.length === 0) return;
    const grpId = activeClip?.gradeGroupId ?? `grp-${activeClip?.id ?? Date.now()}`;
    if (onUpdateClips) {
      onUpdateClips(validIds, (prev) => ({
        ...prev,
        grading: JSON.parse(JSON.stringify(sourceGrading)),
        gradeGroupId: grpId,
      }));
    } else {
      validIds.forEach((cid) => {
        onUpdateClip(cid, (prev) => ({
          ...prev,
          grading: JSON.parse(JSON.stringify(sourceGrading)),
          gradeGroupId: grpId,
        }));
      });
    }
    setLutSavedNotice(labelNotice);
    window.setTimeout(() => setLutSavedNotice(null), 3200);
  };

  const handleCaptureGalleryStill = () => {
    if (!activeClip || !onCommitProject) return;
    const captured = monitorCaptureRef.current?.() ?? null;
    let frameDataUrl: string | undefined;
    if (captured && captured.width > 0 && captured.height > 0) {
      try {
        const maxW = 640;
        const scale = Math.min(1, maxW / captured.width);
        const tw = Math.max(16, Math.round(captured.width * scale));
        const th = Math.max(9, Math.round(captured.height * scale));
        const srcCanvas = document.createElement('canvas');
        srcCanvas.width = captured.width;
        srcCanvas.height = captured.height;
        const sCtx = srcCanvas.getContext('2d');
        if (sCtx) {
          sCtx.putImageData(new ImageData(new Uint8ClampedArray(captured.data), captured.width, captured.height), 0, 0);
          const outCanvas = document.createElement('canvas');
          outCanvas.width = tw;
          outCanvas.height = th;
          const oCtx = outCanvas.getContext('2d');
          if (oCtx) {
            oCtx.drawImage(srcCanvas, 0, 0, tw, th);
            frameDataUrl = outCanvas.toDataURL('image/jpeg', 0.86);
          }
        }
      } catch {
        frameDataUrl = undefined;
      }
    }
    const still = createGalleryStillSnapshot(
      activeClip.id,
      `${activeClip.name} · f${project.playheadFrame}`,
      activeClip.grading,
      frameDataUrl
    );
    onCommitProject((p) => ({
      ...p,
      galleryStills: [still, ...(p.galleryStills ?? [])].slice(0, 32),
    }));
    setStillNotice(`Captured still "${still.name}"`);
    window.setTimeout(() => setStillNotice(null), 3000);
  };

  const decodeStillDataUrlToRgba = (dataUrl: string): Promise<{ data: Uint8ClampedArray; width: number; height: number } | null> =>
    new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const w = Math.min(256, Math.max(16, img.naturalWidth || 128));
        const h = Math.max(16, Math.round((w * (img.naturalHeight || 72)) / Math.max(1, img.naturalWidth || 128)));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        resolve({ data: imgData.data, width: w, height: h });
      };
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });

  const handleMatchShotToClip = async (referenceClipId: string) => {
    if (!activeClip || !referenceClipId || referenceClipId === activeClip.id) return;
    const refClip = videoClips.find((c) => c.id === referenceClipId);
    if (!refClip) return;
    setIsMatchingShot(true);
    try {
      const refSample = await sampleClipFrameBuffer(project, refClip.id, Math.floor(refClip.durationFrames * 0.35), 240);
      let tgtSample = await sampleClipFrameBuffer(project, activeClip.id, localFrame, 240);
      if (!tgtSample) {
        const cap = monitorCaptureRef.current?.() ?? null;
        if (cap) tgtSample = { data: cap.data, width: cap.width, height: cap.height };
      }
      if (!refSample || !tgtSample) {
        setStillNotice('Unable to sample frames for shot matching');
        return;
      }
      const res = matchShotToReferenceGrade(
        refSample.data,
        refSample.width,
        refSample.height,
        tgtSample.data,
        tgtSample.width,
        tgtSample.height,
        activeClip.grading
      );
      patchGrading(res.matchedGrading);
      setStillNotice(
        `Matched "${activeClip.name}" -> "${refClip.name}" (${res.appliedExposureDelta >= 0 ? '+' : ''}${res.appliedExposureDelta.toFixed(2)} EV, Contrast ×${res.appliedContrastScale.toFixed(2)})`
      );
      window.setTimeout(() => setStillNotice(null), 4000);
    } finally {
      setIsMatchingShot(false);
    }
  };

  const handleMatchShotToStill = async (stillId: string) => {
    if (!activeClip) return;
    const still = galleryStills.find((s) => s.id === stillId);
    if (!still) return;
    setIsMatchingShot(true);
    try {
      let refSample: { data: Uint8ClampedArray; width: number; height: number } | null = null;
      if (still.frameDataUrl) {
        refSample = await decodeStillDataUrlToRgba(still.frameDataUrl);
      } else {
        refSample = await sampleClipFrameBuffer(project, still.clipId, 12, 240);
      }
      let tgtSample = await sampleClipFrameBuffer(project, activeClip.id, localFrame, 240);
      if (!tgtSample) {
        const cap = monitorCaptureRef.current?.() ?? null;
        if (cap) tgtSample = { data: cap.data, width: cap.width, height: cap.height };
      }
      if (!refSample || !tgtSample) {
        patchGrading(JSON.parse(JSON.stringify(still.grading)));
        setStillNotice(`Applied grade parameters from "${still.name}"`);
        return;
      }
      const res = matchShotToReferenceGrade(
        refSample.data,
        refSample.width,
        refSample.height,
        tgtSample.data,
        tgtSample.width,
        tgtSample.height,
        activeClip.grading
      );
      patchGrading(res.matchedGrading);
      setStillNotice(
        `Matched "${activeClip.name}" to still "${still.name}" (${res.appliedExposureDelta >= 0 ? '+' : ''}${res.appliedExposureDelta.toFixed(2)} EV)`
      );
      window.setTimeout(() => setStillNotice(null), 4000);
    } finally {
      setIsMatchingShot(false);
    }
  };

  const hasKeyframeAt = (prop: KeyframeableProperty) =>
    Boolean(activeClip?.keyframes[prop]?.some((k) => k.frame === localFrame));

  const toggleKeyframe = (prop: KeyframeableProperty, value: number) => {
    if (!activeClip) return;
    onUpdateClip(activeClip.id, (c) => {
      const existing = c.keyframes[prop] ?? [];
      const atCurrent = existing.some((k) => k.frame === localFrame);
      return atCurrent
        ? removeKeyframe(c, prop, localFrame)
        : upsertKeyframe(c, prop, localFrame, value, 'ease-in-out');
    });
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

  const handleSaveCustomLut = (alsoDownloadCube: boolean) => {
    if (!activeClip) return;
    const cleanName = lutNameDraft.trim() || `${activeClip.name} Grade`;
    const is1D = lutDimension === 1;
    const { cubeText, lut } = is1D
      ? exportGradeAs1DCubeLUT(activeClip.grading, cleanName, lutSize1D, {
          category: 'My LUTs',
          description: lutDescDraft.trim() || `${lutColorIn} → ${lutColorOut} (1D ${lutSize1D}pt)`,
        })
      : exportGradeAsCubeLUT(activeClip.grading, cleanName, lutGridSize, {
          category: 'My LUTs',
          description: lutDescDraft.trim() || `${lutColorIn} → ${lutColorOut} (${lutTransfer})`,
        });
    const accuracy = validateCubeLutAccuracy(activeClip.grading, lut);
    const enrichedLut: LUTLayer = {
      ...lut,
      name: cleanName,
      category: 'My LUTs',
      description: lutDescDraft.trim() || `${lutColorIn} → ${lutColorOut} (${lutTransfer})`,
      colorSpaceIn: lutColorIn as LUTLayer['colorSpaceIn'],
      colorSpaceOut: lutColorOut as LUTLayer['colorSpaceOut'],
      transferFunction: lutTransfer as LUTLayer['transferFunction'],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isCustom: true,
      origin: 'user',
    };
    creativeLibrary.saveCustomLut(enrichedLut);
    onImportCustomLut(enrichedLut);
    setCreateLutOpen(false);
    setLutSavedNotice(
      is1D
        ? `Saved "${cleanName}" (${lutSize1D}pt 1D .cube) to My LUTs`
        : `Saved "${cleanName}" (${lutGridSize}³ .cube · Δ ${(accuracy.meanAbsError * 100).toFixed(2)}%) to My LUTs`
    );
    window.setTimeout(() => setLutSavedNotice(null), 3800);

    if (alsoDownloadCube) {
      const headerMeta = `# Description: ${enrichedLut.description}\n# Input: ${lutColorIn} | Output: ${lutColorOut} | Transfer: ${lutTransfer}\n`;
      const blob = new Blob([headerMeta + cubeText], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${cleanName.replace(/[^a-z0-9_-]+/gi, '_')}.cube`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  return (
    <div
      data-testid="color-workspace"
      className="animate-workspace-enter flex-1 min-h-0 flex flex-col p-2 gap-1.5 overflow-hidden"
    >
      <WorkspaceContextBar
        workspace="color"
        leftVisible={!leftCollapsed && !colorLayout.floatingPanels.left}
        rightVisible={!rightCollapsed && !colorLayout.floatingPanels.right}
        bottomVisible={showGradingDeck}
        onToggleLeft={() => toggleColorPanel('left')}
        onToggleRight={() => toggleColorPanel('right')}
        onToggleBottom={() => toggleColorPanel('bottom')}
        onResetLayout={resetColorLayout}
      >
        {(['wheels', 'curves', 'nodes'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => {
              setBottomMode(m);
              if (!showGradingDeck) setShowGradingDeck(true);
            }}
            className={`unified-tool-item h-6 px-2 text-[10px] font-medium capitalize cursor-pointer ${
              showGradingDeck && bottomMode === m ? 'unified-tool-item-active' : ''
            }`}
          >
            {m}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setShowScopesDeck((v) => !v)}
          aria-pressed={showScopesDeck}
          className={`unified-tool-item h-6 px-2 text-[10px] font-medium flex items-center gap-1 cursor-pointer ${
            showScopesDeck ? 'unified-tool-item-active' : ''
          }`}
        >
          <Activity className="w-3 h-3" />
          <span>Scopes</span>
        </button>
      </WorkspaceContextBar>

      {/* ==================== UPPER DECK: LEFT TOOL LIBRARY | CENTRE MONITOR & CLIPS | RIGHT PARAMETER INSPECTOR ==================== */}
      <div className="flex-1 min-h-0 flex gap-0 overflow-hidden">
        {/* LEFT: Colour Tool Library, LUT Library & Colour Presets */}
        {leftCollapsed ? (
          <CollapsedPanelRail
            side="left"
            label="Colour Library"
            onExpand={() => toggleColorPanel('left')}
            className="mr-1.5"
          />
        ) : (
          <>
            <DockablePanelFrame
              title="Colour Library"
              side="left"
              style={{ width: `${leftWidth}px` }}
              onCollapse={() => toggleColorPanel('left')}
              className="shrink-0 h-full min-h-0"
            >
              <div className="h-8 px-2 border-b border-[#262A31] flex items-center gap-0.5 shrink-0">
                {(
                  [
                    ['stack', 'Stack'],
                    ['tools', 'Tools'],
                    ['stills', 'Stills'],
                    ['luts', 'LUTs'],
                    ['presets', 'Presets'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    data-testid={`color-left-tab-${id}`}
                    onClick={() => setLeftTab(id)}
                    className={`flex-1 h-6 rounded-[5px] text-[9.5px] font-medium cursor-pointer transition-colors ${
                      leftTab === id
                        ? 'bg-[#8298B0]/25 text-[#F1F2F4] border border-[#8298B0]/50'
                        : 'text-[#A8AFB8] hover:text-[#F1F2F4]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
                {leftTab === 'stack' && (
                  <ColorGradingStackPanel
                    clip={activeClip}
                    availableLuts={[...BUILTIN_LUTS, ...customLuts]}
                    onUpdateClip={onUpdateClip}
                  />
                )}
                {leftTab === 'tools' && (
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-semibold text-[#AAB1BA] px-1">Colour Tool Library</p>
                    {[
                      {
                        label: 'Primary Correction',
                        desc: 'Exposure, Contrast, Pivot, Lift/Gamma/Gain',
                        active: inspectorGroup === 'primary',
                        onClick: () => {
                          setInspectorGroup('primary');
                          setRightCollapsed(false);
                        },
                      },
                      {
                        label: 'White Balance & Saturation',
                        desc: 'Temperature, Tint, Saturation, Vibrance',
                        active: inspectorGroup === 'whitebalance',
                        onClick: () => {
                          setInspectorGroup('whitebalance');
                          setRightCollapsed(false);
                        },
                      },
                      {
                        label: 'Tonal Range & RGB Gains',
                        desc: 'Highlights, Shadows, Whites, Blacks, R/G/B',
                        active: inspectorGroup === 'tonal',
                        onClick: () => {
                          setInspectorGroup('tonal');
                          setRightCollapsed(false);
                        },
                      },
                      {
                        label: '3-Way Colour Wheels',
                        desc: 'Interactive Lift, Gamma & Gain wheels',
                        active: bottomMode === 'wheels' && showGradingDeck,
                        onClick: () => {
                          setBottomMode('wheels');
                          setShowGradingDeck(true);
                        },
                      },
                      {
                        label: 'Spline Tone Curves',
                        desc: 'Master, Luma, Red, Green, Blue splines',
                        active: bottomMode === 'curves' && showGradingDeck,
                        onClick: () => {
                          setBottomMode('curves');
                          setShowGradingDeck(true);
                        },
                      },
                      {
                        label: 'HDR Multi-Zone Grading',
                        desc: 'Shadow, Dark, Light, Highlight, Specular zones',
                        active: inspectorGroup === 'hdr',
                        onClick: () => {
                          setInspectorGroup('hdr');
                          setRightCollapsed(false);
                        },
                      },
                      {
                        label: 'HSL & Secondary Correction',
                        desc: 'Selective Hue, Saturation & Luminance matte',
                        active: inspectorGroup === 'hsl',
                        onClick: () => {
                          setInspectorGroup('hsl');
                          setRightCollapsed(false);
                        },
                      },
                      {
                        label: 'Power Window Grading Mask',
                        desc: 'Circular, Rectangular, Linear & Polygon masks',
                        active: inspectorGroup === 'mask',
                        onClick: () => {
                          setInspectorGroup('mask');
                          setRightCollapsed(false);
                        },
                      },
                      {
                        label: 'Grading Node Graph',
                        desc: 'Serial grading pipeline',
                        active: bottomMode === 'nodes' && showGradingDeck,
                        onClick: () => {
                          setBottomMode('nodes');
                          setShowGradingDeck(true);
                        },
                      },
                    ].map((tool) => (
                      <button
                        key={tool.label}
                        type="button"
                        onClick={tool.onClick}
                        className={`w-full p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                          tool.active
                            ? 'bg-[#272D34] border-white/[0.22] text-[#F0F2F5]'
                            : 'bg-[#15181D]/70 border-[#303740] hover:border-[#8298B0] text-[#F0F2F5]'
                        }`}
                      >
                        <p className="text-[11px] font-medium leading-tight">{tool.label}</p>
                        <p className="text-[10px] text-[#AAB1BA] mt-0.5 leading-tight">{tool.desc}</p>
                      </button>
                    ))}

                    {/* Clip-to-Clip Reference Wipe / Side-by-Side */}
                    <div className="pt-2.5 mt-2 border-t border-[#303740] space-y-1.5">
                      <div className="flex items-center justify-between gap-1 text-[10px] text-[#AAB1BA] font-medium">
                        <span className="flex items-center gap-1.5">
                          <SplitSquareHorizontal className="w-3 h-3" />
                          <span>Reference Comparison</span>
                        </span>
                        <div className="flex items-center gap-0.5 bg-[#101216] border border-[#262A31] rounded p-0.5">
                          <button
                            type="button"
                            onClick={() => setComparisonLayout('split')}
                            className={`px-1.5 py-0.5 rounded text-[9px] cursor-pointer ${
                              comparisonLayout === 'split' ? 'bg-[#2A3038] text-white' : 'text-[#8D96A0]'
                            }`}
                          >
                            Wipe
                          </button>
                          <button
                            type="button"
                            onClick={() => setComparisonLayout('side-by-side')}
                            className={`px-1.5 py-0.5 rounded text-[9px] cursor-pointer ${
                              comparisonLayout === 'side-by-side' ? 'bg-[#2A3038] text-white' : 'text-[#8D96A0]'
                            }`}
                          >
                            2-Up
                          </button>
                        </div>
                      </div>
                      <select
                        aria-label="Reference comparison clip"
                        value={compareClipId ?? ''}
                        onChange={(e) => {
                          setCompareStillId(null);
                          setCompareClipId(e.target.value || null);
                        }}
                        className="w-full h-7 px-2 rounded-md bg-[#15181D] border border-[#303740] text-[11px] text-[#F0F2F5] focus:outline-none"
                      >
                        <option value="" className="bg-[#1B1F25]">None (Current Clip Only)</option>
                        {videoClips
                          .filter((c) => c.id !== activeClip?.id)
                          .map((c) => (
                            <option key={c.id} value={c.id} className="bg-[#1B1F25]">
                              Compare vs {c.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>
                )}

                {leftTab === 'stills' && (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="capture-gallery-still-btn"
                        disabled={!activeClip || !onCommitProject}
                        onClick={handleCaptureGalleryStill}
                        className="flex-1 h-7 rounded-md graphite-btn-active text-[10px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                      >
                        <Camera className="w-3 h-3" />
                        <span>Grab Still</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setComparisonLayout((prev) => (prev === 'split' ? 'side-by-side' : 'split'))}
                        title="Toggle Split Wipe vs Side-by-Side Comparison"
                        className={`h-7 px-2 rounded-md border text-[10px] flex items-center gap-1 cursor-pointer ${
                          comparisonLayout === 'side-by-side'
                            ? 'bg-[#2A3038] border-[#8298B0] text-white'
                            : 'bg-[#15181D] border-[#303740] text-[#AAB1BA]'
                        }`}
                      >
                        <Columns2 className="w-3 h-3" />
                        <span>{comparisonLayout === 'side-by-side' ? '2-Up' : 'Wipe'}</span>
                      </button>
                    </div>

                    {stillNotice && (
                      <div className="p-2 rounded-lg bg-[#20252B] border border-white/20 text-[9.5px] text-emerald-300 leading-snug">
                        {stillNotice}
                      </div>
                    )}

                    {/* Deterministic Statistical Shot Matching */}
                    <div className="rounded-lg bg-[#15181D] border border-[#303740] p-2 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#F0F2F5]">
                        <Sparkles className="w-3 h-3 text-[#9BB4CE]" />
                        <span>Statistical Shot Match</span>
                      </div>
                      <p className="text-[9.5px] text-[#737D88] leading-snug">
                        Matches exposure, contrast variance & RGB balance mathematically to a reference clip or still.
                      </p>
                      <div className="flex items-center gap-1">
                        <select
                          aria-label="Reference clip for shot match"
                          value={matchRefClipId}
                          onChange={(e) => setMatchRefClipId(e.target.value)}
                          className="flex-1 h-6 px-1.5 rounded bg-[#101216] border border-[#303740] text-[10px] text-[#F0F2F5]"
                        >
                          <option value="" className="bg-[#1B1F25]">Select reference clip...</option>
                          {videoClips
                            .filter((c) => c.id !== activeClip?.id)
                            .map((c) => (
                              <option key={c.id} value={c.id} className="bg-[#1B1F25]">
                                {c.name}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={!activeClip || !matchRefClipId || isMatchingShot}
                          onClick={() => handleMatchShotToClip(matchRefClipId)}
                          className="h-6 px-2 rounded bg-[#272D34] hover:bg-[#323A44] border border-[#303740] text-[9.5px] text-[#F0F2F5] cursor-pointer disabled:opacity-40"
                        >
                          {isMatchingShot ? '...' : 'Match'}
                        </button>
                      </div>
                    </div>

                    {/* Saved Gallery Stills */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between px-0.5">
                        <span className="text-[10px] font-semibold text-[#AAB1BA]">
                          Gallery Stills ({galleryStills.length})
                        </span>
                        {compareStillId && (
                          <button
                            type="button"
                            onClick={() => setCompareStillId(null)}
                            className="text-[9px] text-[#9BB4CE] hover:text-white cursor-pointer"
                          >
                            Clear Compare
                          </button>
                        )}
                      </div>
                      {galleryStills.length === 0 ? (
                        <div className="rounded-lg bg-[#15181D]/60 border border-[#303740] p-3 text-center space-y-1">
                          <ImageIcon className="w-4 h-4 text-[#737D88] mx-auto" />
                          <p className="text-[10px] text-[#737D88]">
                            No gallery stills yet. Click Grab Still to capture frames & grades for comparison or shot matching.
                          </p>
                        </div>
                      ) : (
                        galleryStills.map((still) => {
                          const isComparing = compareStillId === still.id;
                          return (
                            <div
                              key={still.id}
                              className={`p-2 rounded-lg border space-y-1.5 ${
                                isComparing
                                  ? 'bg-[#202730] border-[#8298B0]'
                                  : 'bg-[#15181D]/80 border-[#303740]'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                {still.frameDataUrl ? (
                                  <img
                                    src={still.frameDataUrl}
                                    alt={still.name}
                                    className="w-12 h-7 rounded object-cover border border-[#303740] shrink-0"
                                  />
                                ) : (
                                  <div className="w-12 h-7 rounded bg-[#101216] border border-[#303740] flex items-center justify-center shrink-0">
                                    <ImageIcon className="w-3.5 h-3.5 text-[#737D88]" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="text-[10px] font-medium text-[#F0F2F5] truncate">{still.name}</p>
                                  <p className="text-[9px] font-mono text-[#737D88]">
                                    EV {still.grading.exposure >= 0 ? '+' : ''}{still.grading.exposure.toFixed(1)} · C {still.grading.contrast.toFixed(2)}
                                  </p>
                                </div>
                              </div>
                              <div className="grid grid-cols-4 gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCompareClipId(null);
                                    setCompareStillId(isComparing ? null : still.id);
                                  }}
                                  className={`h-5 rounded text-[9px] border cursor-pointer ${
                                    isComparing
                                      ? 'bg-[#8298B0]/30 border-[#8298B0] text-white font-semibold'
                                      : 'bg-[#101216] border-[#303740] text-[#AAB1BA] hover:text-white'
                                  }`}
                                >
                                  {isComparing ? 'Comparing' : 'Compare'}
                                </button>
                                <button
                                  type="button"
                                  disabled={!activeClip || isMatchingShot}
                                  onClick={() => handleMatchShotToStill(still.id)}
                                  className="h-5 rounded text-[9px] bg-[#101216] border border-[#303740] text-[#AAB1BA] hover:text-white cursor-pointer disabled:opacity-40"
                                >
                                  Match
                                </button>
                                <button
                                  type="button"
                                  disabled={!activeClip}
                                  onClick={() => {
                                    patchGrading(JSON.parse(JSON.stringify(still.grading)));
                                    setStillNotice(`Applied grade from "${still.name}"`);
                                  }}
                                  className="h-5 rounded text-[9px] bg-[#101216] border border-[#303740] text-[#AAB1BA] hover:text-white cursor-pointer disabled:opacity-40"
                                >
                                  Apply
                                </button>
                                <button
                                  type="button"
                                  disabled={!onCommitProject}
                                  onClick={() => {
                                    if (isComparing) setCompareStillId(null);
                                    onCommitProject?.((p) => ({
                                      ...p,
                                      galleryStills: (p.galleryStills ?? []).filter((s) => s.id !== still.id),
                                    }));
                                  }}
                                  title="Delete Still"
                                  className="h-5 rounded text-[9px] bg-[#101216] border border-[#303740] text-[#AAB1BA] hover:text-red-300 flex items-center justify-center cursor-pointer disabled:opacity-40"
                                >
                                  <Trash2 className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {leftTab === 'luts' && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => lutInputRef.current?.click()}
                        className="h-7 rounded-md bg-[#272D34] border border-[#303740] hover:border-[#8298B0] text-[10px] text-[#F0F2F5] flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Upload className="w-3 h-3" />
                        <span>Import .cube</span>
                      </button>
                      <button
                        type="button"
                        data-testid="open-create-lut-btn"
                        disabled={!activeClip}
                        onClick={() => {
                          setLutNameDraft(activeClip ? `${activeClip.name} Look` : 'Custom Cinema Look');
                          setCreateLutOpen(true);
                        }}
                        title="Create a reusable 3D .cube LUT from the current grade"
                        className="graphite-btn-active h-7 rounded-md text-[10px] font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                      >
                        <Download className="w-3 h-3" />
                        <span>Create LUT</span>
                      </button>
                    </div>
                    {lutSavedNotice && (
                      <div className="p-2 rounded-lg bg-[#20252B] border border-white/25 text-[10px] text-[#F0F2F5] flex items-center gap-1.5">
                        <Check className="w-3 h-3 text-[#F0F2F5] shrink-0" />
                        <span>{lutSavedNotice}</span>
                      </div>
                    )}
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
                    {lutError && <p className="text-[10px] text-red-400">{lutError}</p>}

                    {/* Create Custom LUT Inline Modal */}
                    {createLutOpen && activeClip && (
                      <div
                        data-testid="create-custom-lut-panel"
                        className="rounded-xl bg-[#1B1F25] border border-white/25 p-2.5 space-y-2 shadow-xl"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-[#F0F2F5]">Create Custom {lutDimension === 1 ? '1D' : '3D'} LUT</span>
                          <button
                            type="button"
                            onClick={() => setCreateLutOpen(false)}
                            className="text-[10px] text-[#AAB1BA] hover:text-white cursor-pointer"
                          >
                            Close
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-1 p-0.5 rounded bg-[#101216] border border-[#303740] text-[9.5px]">
                          <button
                            type="button"
                            onClick={() => setLutDimension(3)}
                            className={`h-5 rounded cursor-pointer ${lutDimension === 3 ? 'bg-[#2A3038] text-white font-semibold' : 'text-[#8D96A0]'}`}
                          >
                            3D Cube (.cube)
                          </button>
                          <button
                            type="button"
                            onClick={() => setLutDimension(1)}
                            className={`h-5 rounded cursor-pointer ${lutDimension === 1 ? 'bg-[#2A3038] text-white font-semibold' : 'text-[#8D96A0]'}`}
                          >
                            1D Tone (.cube)
                          </button>
                        </div>
                        <input
                          type="text"
                          data-testid="custom-lut-name-input"
                          value={lutNameDraft}
                          onChange={(e) => setLutNameDraft(e.target.value)}
                          placeholder="LUT Name"
                          className="w-full h-7 px-2 rounded bg-[#15181D] border border-[#303740] text-[11px] text-[#F0F2F5]"
                        />
                        <input
                          type="text"
                          value={lutDescDraft}
                          onChange={(e) => setLutDescDraft(e.target.value)}
                          placeholder="Description (optional)"
                          className="w-full h-6 px-2 rounded bg-[#15181D] border border-[#303740] text-[10px] text-[#AAB1BA]"
                        />
                        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                          <label className="space-y-0.5 text-[#AAB1BA]">
                            <span>Grid (.cube)</span>
                            {lutDimension === 1 ? (
                              <select
                                value={lutSize1D}
                                onChange={(e) => setLutSize1D(Number(e.target.value) as 256 | 1024)}
                                className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
                              >
                                <option value={256} className="bg-[#1B1F25]">256-pt 1D (Standard)</option>
                                <option value={1024} className="bg-[#1B1F25]">1024-pt 1D (10-bit Precision)</option>
                              </select>
                            ) : (
                              <select
                                value={lutGridSize}
                                onChange={(e) => setLutGridSize(Number(e.target.value) as 17 | 33 | 65)}
                                className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
                              >
                                <option value={17} className="bg-[#1B1F25]">17³ (Fast)</option>
                                <option value={33} className="bg-[#1B1F25]">33³ (Cinema Standard)</option>
                                <option value={65} className="bg-[#1B1F25]">65³ (Mastering Precision)</option>
                              </select>
                            )}
                          </label>
                          <label className="space-y-0.5 text-[#AAB1BA]">
                            <span>Transfer</span>
                            <select
                              value={lutTransfer}
                              onChange={(e) => setLutTransfer(e.target.value)}
                              className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
                            >
                              <option value="Gamma 2.4" className="bg-[#1B1F25]">Gamma 2.4</option>
                              <option value="sRGB" className="bg-[#1B1F25]">sRGB</option>
                              <option value="Log ACEScct" className="bg-[#1B1F25]">Log ACEScct</option>
                              <option value="PQ HDR" className="bg-[#1B1F25]">PQ HDR</option>
                            </select>
                          </label>
                          <label className="space-y-0.5 text-[#AAB1BA]">
                            <span>Input Space</span>
                            <select
                              value={lutColorIn}
                              onChange={(e) => setLutColorIn(e.target.value)}
                              className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
                            >
                              <option value="Rec.709" className="bg-[#1B1F25]">Rec.709</option>
                              <option value="sRGB" className="bg-[#1B1F25]">sRGB</option>
                              <option value="Rec.2020" className="bg-[#1B1F25]">Rec.2020</option>
                              <option value="ACEScg" className="bg-[#1B1F25]">ACEScg</option>
                            </select>
                          </label>
                          <label className="space-y-0.5 text-[#AAB1BA]">
                            <span>Output Space</span>
                            <select
                              value={lutColorOut}
                              onChange={(e) => setLutColorOut(e.target.value)}
                              className="w-full h-6 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
                            >
                              <option value="Rec.709" className="bg-[#1B1F25]">Rec.709</option>
                              <option value="P3-D65" className="bg-[#1B1F25]">P3-D65</option>
                              <option value="Rec.2020" className="bg-[#1B1F25]">Rec.2020</option>
                            </select>
                          </label>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 pt-1">
                          <button
                            type="button"
                            data-testid="save-custom-lut-library-btn"
                            onClick={() => handleSaveCustomLut(false)}
                            className="graphite-btn-active h-7 rounded-md text-[10px] font-semibold cursor-pointer"
                          >
                            Save to Library
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveCustomLut(true)}
                            className="h-7 rounded-[6px] graphite-btn-active text-[10px] font-semibold cursor-pointer"
                          >
                            Save + .cube
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Active Stacked LUTs */}
                    {activeClip && activeClip.grading.luts.length > 0 && (
                      <div className="space-y-1.5 pb-2 border-b border-[#303740]">
                        <p className="text-[10px] text-[#AAB1BA] font-medium">Applied LUT Stack</p>
                        {activeClip.grading.luts.map((lut) => (
                          <div
                            key={lut.id}
                            className="p-2 rounded-lg bg-[#15181D]/80 border border-[#303740] space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10px] font-medium text-[#F0F2F5] truncate">{lut.name}</span>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    patchGrading({
                                      luts: activeClip.grading.luts.map((l) =>
                                        l.id === lut.id ? { ...l, enabled: !l.enabled } : l
                                      ),
                                    })
                                  }
                                  className="text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                                  title="Toggle LUT"
                                >
                                  {lut.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    patchGrading({
                                      luts: activeClip.grading.luts.filter((l) => l.id !== lut.id),
                                    })
                                  }
                                  className="text-[#AAB1BA] hover:text-red-400 cursor-pointer"
                                  title="Remove LUT"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.02}
                              value={lut.intensity}
                              aria-label={`${lut.name} intensity`}
                              onChange={(e) =>
                                patchGrading({
                                  luts: activeClip.grading.luts.map((l) =>
                                    l.id === lut.id ? { ...l, intensity: parseFloat(e.target.value) } : l
                                  ),
                                })
                              }
                              className="lookout-slider w-full"
                            />
                            <select
                              aria-label={`Replace ${lut.name}`}
                              value=""
                              onChange={(e) => {
                                const replacement = [...customLuts, ...BUILTIN_LUTS].find((x) => x.id === e.target.value);
                                if (!replacement) return;
                                patchGrading({
                                  luts: activeClip.grading.luts.map((l) =>
                                    l.id === lut.id
                                      ? { ...replacement, id: l.id, intensity: l.intensity, enabled: l.enabled }
                                      : l
                                  ),
                                });
                              }}
                              className="w-full h-5 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[9px] text-[#AAB1BA]"
                            >
                              <option value="" className="bg-[#1B1F25]">Replace LUT...</option>
                              {[...customLuts, ...BUILTIN_LUTS].map((opt) => (
                                <option key={opt.id} value={opt.id} className="bg-[#1B1F25]">
                                  {opt.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* LUT Library Filter + Search */}
                    <div className="space-y-1.5">
                      <input
                        type="search"
                        value={lutSearchQuery}
                        onChange={(e) => setLutSearchQuery(e.target.value)}
                        placeholder="Search 16+ LUTs & My LUTs..."
                        className="w-full h-6 px-2 rounded bg-[#101216] border border-[#262A31] text-[10px] text-[#F1F2F4] placeholder:text-[#707782]"
                      />
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            ['all', 'All'],
                            ['mine', `My LUTs (${customLuts.length})`],
                            ['installed', `Installed (${BUILTIN_LUTS.length})`],
                          ] as const
                        ).map(([id, lbl]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setLutLibraryFilter(id)}
                            className={`h-5 rounded text-[9px] border cursor-pointer ${
                              lutLibraryFilter === id
                                ? 'bg-[#2A3038] border-[#8298B0] text-white font-semibold'
                                : 'bg-[#101216] border-[#262A31] text-[#A5ABB3] hover:text-white'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Available Film Stocks & Custom LUTs */}
                    <div className="space-y-1.5">
                      {(lutLibraryFilter === 'mine'
                        ? customLuts
                        : lutLibraryFilter === 'installed'
                          ? BUILTIN_LUTS
                          : [...customLuts, ...BUILTIN_LUTS]
                      )
                        .filter((lut) => {
                          const q = lutSearchQuery.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            lut.name.toLowerCase().includes(q) ||
                            (lut.category ?? '').toLowerCase().includes(q) ||
                            (lut.description ?? '').toLowerCase().includes(q)
                          );
                        })
                        .map((lut) => {
                        const isCustom = customLuts.some((c) => c.id === lut.id);
                        return (
                          <div
                            key={lut.id}
                            className="p-2 rounded-lg bg-[#15181D]/70 hover:bg-[#272D34] border border-[#303740] hover:border-[#8298B0] space-y-1.5"
                          >
                            <button
                              type="button"
                              disabled={!activeClip}
                              onClick={() =>
                                activeClip &&
                                patchGrading({
                                  luts: [...activeClip.grading.luts, { ...lut, id: `${lut.id}-${Date.now()}` }],
                                })
                              }
                              className="w-full text-left space-y-1 cursor-pointer disabled:opacity-40"
                            >
                              <div className="h-2.5 w-full rounded-sm" style={{ background: lutSwatch(lut.name) }} />
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-[#F0F2F5] truncate">{lut.name}</span>
                                <span className="text-[9px] font-mono text-[#737D88]">
                                  {lut.dimension === 1 || lut.data.length === lut.size * 3 ? `${lut.size}pt 1D` : `${lut.size}³`}
                                </span>
                              </div>
                              {lut.description && (
                                <p className="text-[9.5px] text-[#737D88] truncate">{lut.description}</p>
                              )}
                            </button>
                            {isCustom && (
                              <div className="flex items-center justify-end gap-1 pt-1 border-t border-[#303740]">
                                {lut.sourceGrade && activeClip && (
                                  <button
                                    type="button"
                                    onClick={() => patchGrading({ ...lut.sourceGrade, enabled: true })}
                                    title="Reopen original grading parameters used to generate this LUT"
                                    className="text-[9px] px-1.5 py-0.5 rounded bg-[#20252B] text-[#DCE8F8] hover:bg-[#2A3038] cursor-pointer"
                                  >
                                    Reopen Grade
                                  </button>
                                )}
                                {onDuplicateCustomLut && (
                                  <button
                                    type="button"
                                    onClick={() => onDuplicateCustomLut(lut)}
                                    className="text-[9px] px-1.5 py-0.5 rounded bg-[#20252B] text-[#AAB1BA] hover:text-white cursor-pointer"
                                  >
                                    Duplicate
                                  </button>
                                )}
                                {onDeleteCustomLut && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      creativeLibrary.deleteCustomLut(lut.id);
                                      onDeleteCustomLut(lut.id);
                                    }}
                                    className="text-[9px] px-1.5 py-0.5 rounded bg-[#20252B] text-red-300 hover:bg-red-500/20 cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {leftTab === 'presets' && (
                  <div className="space-y-2">
                    {activeClip && (() => {
                      const guard = validateNoDoubleColorTransform(activeClip.grading);
                      return (
                        <div className="p-2 rounded-lg bg-[#15181D]/90 border border-[#303740] space-y-1.5">
                          <div className="flex items-center justify-between text-[10px]">
                            <span className="text-[#AAB1BA] font-medium">Colour Pipeline Guard</span>
                            <span className={guard.safe ? 'text-emerald-400 font-mono' : 'text-amber-300 font-mono'}>
                              {guard.safe ? 'CLEAN' : 'CHECK CST/LUT'}
                            </span>
                          </div>
                          {guard.warnings.map((w, idx) => (
                            <p key={idx} className="text-[9.5px] text-amber-200/90 leading-snug">
                              {w}
                            </p>
                          ))}
                          <button
                            type="button"
                            disabled={videoClips.length < 2}
                            onClick={() =>
                              applyBatchGrading(
                                videoClips.map((c) => c.id),
                                activeClip.grading,
                                `Applied current grade to all ${videoClips.length} video clips (independent trims preserved)`
                              )
                            }
                            className="w-full h-7 px-2 rounded-md graphite-btn-active text-[10px] font-medium cursor-pointer disabled:opacity-40"
                          >
                            Apply Current Grade to All {videoClips.length} Clips
                          </button>
                          {lutSavedNotice && (
                            <p className="text-[9.5px] text-emerald-300 leading-snug">{lutSavedNotice}</p>
                          )}
                        </div>
                      );
                    })()}
                    {GRADE_PRESETS.map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        disabled={!activeClip}
                        onClick={() => patchGrading(preset.patch)}
                        className="w-full p-2.5 rounded-lg bg-[#15181D]/70 hover:bg-[#272D34] border border-[#303740] hover:border-white/[0.2] text-left cursor-pointer disabled:opacity-40"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-[#F0F2F5]">{preset.name}</span>
                          <Palette className="w-3 h-3 text-[#737D88]" />
                        </div>
                        <p className="text-[10px] text-[#AAB1BA] mt-0.5">{preset.desc}</p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </DockablePanelFrame>

            <PanelResizeDivider
              orientation="vertical"
              label="Resize colour library"
              resizing={colorResizingAxis === 'left'}
              onPointerDown={(e) => startColorResize('left', e)}
              onDoubleClick={() => toggleColorPanel('left')}
            />
          </>
        )}

        {/* CENTRE: Large Program Monitor + Clip Navigation Filmstrip */}
        <div className="flex-1 min-w-[340px] flex flex-col gap-2 min-h-0 overflow-hidden">
          <div className="flex-1 min-h-0">
            <ProgramMonitor
              project={project}
              isPlaying={isPlaying}
              onTogglePlay={onTogglePlay}
              onStepFrame={onStepFrame}
              onSeekFrame={onSeekFrame}
              onUpdateCanvas={onUpdateCanvas}
              onMarkIn={onMarkIn}
              onMarkOut={onMarkOut}
              onAddMarker={onAddMarker}
              onSplitAtPlayhead={onSplitAtPlayhead}
              captureScopes={showScopesDeck}
              renderVersion={renderVersion}
              captureFrameRef={monitorCaptureRef}
              comparisonClipFrame={comparisonClipFrame}
              comparisonStillDataUrl={compareStill?.frameDataUrl ?? null}
              comparisonClipLabel={compareStill ? compareStill.name : compareClip?.name}
              comparisonLayout={comparisonLayout}
            />
          </div>

          {/* Clip Navigation Filmstrip with Batch Selection */}
          <div className="h-[54px] shrink-0 studio-panel rounded-xl px-2.5 flex items-center gap-2 overflow-x-auto">
            <span className="text-[10px] font-mono text-[#737D88] uppercase shrink-0 pr-1">Clips</span>
            {selectedBatchIds.length > 0 && activeClip && (
              <div className="flex items-center gap-1 pr-2 border-r border-[#303740] shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    applyBatchGrading(
                      selectedBatchIds,
                      activeClip.grading,
                      `Applied grade to ${selectedBatchIds.length} selected clip(s)`
                    )
                  }
                  className="h-7 px-2 rounded-md graphite-btn-active text-[9.5px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  Apply to Selected ({selectedBatchIds.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedBatchIds([])}
                  className="h-7 px-1.5 rounded bg-[#15181D] border border-[#303740] text-[9px] text-[#AAB1BA] hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}
            {videoClips.map((clip) => {
              const media = project.media.find((m) => m.id === clip.mediaId);
              const selected = activeClip?.id === clip.id;
              const batchChecked = selectedBatchIds.includes(clip.id);
              return (
                <div
                  key={clip.id}
                  className={`h-9 px-2 rounded-lg border flex items-center gap-1.5 shrink-0 transition-colors ${
                    selected
                      ? 'bg-[#8298B0]/30 border-[#F2F3F5]/60 text-[#F0F2F5]'
                      : 'bg-[#15181D]/70 border-[#303740] hover:border-white/[0.2] text-[#AAB1BA]'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={`Select ${clip.name} for batch grading`}
                    title="Include clip in multi-clip batch grade"
                    onClick={() =>
                      setSelectedBatchIds((prev) =>
                        prev.includes(clip.id) ? prev.filter((id) => id !== clip.id) : [...prev, clip.id]
                      )
                    }
                    className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                      batchChecked ? 'bg-[#8298B0] border-white/60 text-white' : 'bg-[#101216] border-[#3B4450]'
                    }`}
                  >
                    {batchChecked && <Check className="w-2.5 h-2.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectClip(clip.id);
                      onSeekFrame(clip.startFrame + Math.min(12, Math.floor(clip.durationFrames / 3)));
                    }}
                    className="flex items-center gap-2 cursor-pointer"
                  >
                    {media?.thumbnailUrl && (
                      <img
                        src={media.thumbnailUrl}
                        alt={clip.name}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-9 h-6 rounded object-cover shrink-0"
                      />
                    )}
                    <div className="text-left">
                      <p className="text-[10px] font-medium truncate max-w-[110px]">{clip.name}</p>
                      <p className="text-[9px] font-mono text-[#737D88]">
                        {clip.durationFrames}f{clip.grading.luts.length > 0 ? ` · ${clip.grading.luts.length} LUT` : ''}
                      </p>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT: Dockable / Floating Colour Parameter Inspector */}
        {rightCollapsed ? (
          <CollapsedPanelRail
            side="right"
            label="Colour Inspector"
            onExpand={() => toggleColorPanel('right')}
            className="ml-1.5"
          />
        ) : (() => {
          const inspectorContent = (
            <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="grid grid-cols-7 gap-0.5 p-1 border-b border-[#303740] shrink-0">
                {(
                  [
                    ['primary', 'Pri'],
                    ['science', 'Mgmt'],
                    ['whitebalance', 'WB'],
                    ['tonal', 'Rng'],
                    ['hdr', 'HDR'],
                    ['hsl', 'HSL'],
                    ['mask', 'Mask'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setInspectorGroup(id)}
                    className={`h-6 rounded-[5px] text-[9.5px] font-medium cursor-pointer transition-colors ${
                      inspectorGroup === id
                        ? 'liquid-glass-row-selected text-[#F0F2F5] border'
                        : 'text-[#AAB1BA] hover:text-[#F0F2F5] border border-transparent'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
                {!activeClip ? (
                  <p className="text-xs text-[#737D88] text-center py-8">Select a clip to inspect colour parameters.</p>
                ) : inspectorGroup === 'primary' ? (
                  <div className="space-y-3">
                    <PrecisionSlider
                      label="Exposure"
                      value={activeClip.grading.exposure}
                      min={-4}
                      max={4}
                      step={0.05}
                      defaultValue={0}
                      unit=" EV"
                      keyframeActive={hasKeyframeAt('exposure')}
                      onToggleKeyframe={() => toggleKeyframe('exposure', activeClip.grading.exposure)}
                      onChange={(exposure) => patchGrading({ exposure })}
                    />
                    <PrecisionSlider
                      label="Brightness"
                      value={activeClip.grading.brightness ?? 0}
                      min={-1}
                      max={1}
                      step={0.01}
                      defaultValue={0}
                      onChange={(brightness) => patchGrading({ brightness })}
                    />
                    <PrecisionSlider
                      label="Contrast"
                      value={activeClip.grading.contrast}
                      min={0}
                      max={2}
                      step={0.02}
                      defaultValue={1}
                      onChange={(contrast) => patchGrading({ contrast })}
                    />
                    <PrecisionSlider
                      label="Pivot"
                      value={activeClip.grading.pivot}
                      min={0.05}
                      max={0.95}
                      step={0.01}
                      defaultValue={0.435}
                      onChange={(pivot) => patchGrading({ pivot })}
                    />
                    <div className="pt-2 border-t border-[#303740] space-y-3">
                      <PrecisionSlider
                        label="Lift"
                        value={activeClip.grading.lift}
                        min={-0.5}
                        max={0.5}
                        step={0.01}
                        defaultValue={0}
                        onChange={(lift) => patchGrading({ lift })}
                      />
                      <PrecisionSlider
                        label="Gamma"
                        value={activeClip.grading.gamma}
                        min={0.2}
                        max={2.5}
                        step={0.02}
                        defaultValue={1}
                        onChange={(gamma) => patchGrading({ gamma })}
                      />
                      <PrecisionSlider
                        label="Gain"
                        value={activeClip.grading.gain}
                        min={0}
                        max={2.5}
                        step={0.02}
                        defaultValue={1}
                        onChange={(gain) => patchGrading({ gain })}
                      />
                      <PrecisionSlider
                        label="Offset"
                        value={activeClip.grading.offset}
                        min={-0.5}
                        max={0.5}
                        step={0.01}
                        defaultValue={0}
                        onChange={(offset) => patchGrading({ offset })}
                      />
                      <PrecisionSlider
                        label="Midtone Detail"
                        value={activeClip.grading.midtoneDetail ?? 0}
                        min={-1}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        tooltip="Enhances or softens midtone micro-contrast without crushing shadows or clipping highlights"
                        onChange={(midtoneDetail) => patchGrading({ midtoneDetail })}
                      />
                    </div>
                    {/* Channel Isolation Monitoring (RGB / R / G / B / Luma) */}
                    <div className="pt-2 border-t border-[#303740] space-y-1.5">
                      <span className="text-[10px] font-semibold text-[#A5ABB3] uppercase tracking-wider">
                        Channel Isolation
                      </span>
                      <div className="grid grid-cols-5 gap-1">
                        {(['rgb', 'r', 'g', 'b', 'luma'] as const).map((ch) => (
                          <button
                            key={ch}
                            type="button"
                            onClick={() => patchGrading({ channelIsolation: ch })}
                            className={`h-6 rounded text-[10px] font-mono uppercase border cursor-pointer ${
                              (activeClip.grading.channelIsolation ?? 'rgb') === ch
                                ? 'bg-[#2A3038] border-[#8298B0] text-white font-semibold'
                                : 'bg-[#101216] border-[#262A31] text-[#A5ABB3] hover:text-white'
                            }`}
                          >
                            {ch === 'luma' ? 'Y' : ch}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : inspectorGroup === 'science' ? (
                  <div className="space-y-3">
                    <div className="rounded-lg bg-[#15181D] border border-[#303740] p-2 space-y-2">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] font-semibold text-[#F0F2F5]">Colour Management</span>
                        <div className="flex items-center gap-1">
                          {onCommitProject && (
                            <div className="flex items-center bg-[#101216] border border-[#303740] rounded p-0.5 text-[8.5px]">
                              <button
                                type="button"
                                onClick={() => setCmScopeMode('clip')}
                                className={`px-1.5 py-0.5 rounded cursor-pointer ${
                                  cmScopeMode === 'clip' ? 'bg-[#2A3038] text-white' : 'text-[#8D96A0]'
                                }`}
                              >
                                Clip
                              </button>
                              <button
                                type="button"
                                onClick={() => setCmScopeMode('project')}
                                className={`px-1.5 py-0.5 rounded cursor-pointer ${
                                  cmScopeMode === 'project' ? 'bg-[#2A3038] text-white' : 'text-[#8D96A0]'
                                }`}
                              >
                                Sequence
                              </button>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (cmScopeMode === 'project' && onCommitProject) {
                                const pcm = project.colorManagement ?? createDefaultColorManagement();
                                onCommitProject((p) => ({
                                  ...p,
                                  colorManagement: { ...pcm, enabled: !pcm.enabled },
                                }));
                              } else {
                                const cm = activeClip.grading.colorManagement ?? createDefaultColorManagement();
                                patchGrading({ colorManagement: { ...cm, enabled: !cm.enabled } });
                              }
                            }}
                            className={`h-5 px-2 rounded-[5px] text-[9px] font-medium cursor-pointer transition-all ${
                              (cmScopeMode === 'project'
                                ? project.colorManagement?.enabled
                                : activeClip.grading.colorManagement?.enabled)
                                ? 'liquid-glass-pill-active text-white'
                                : 'bg-[#20252B] border border-[#303740] text-[#AAB1BA] hover:text-white'
                            }`}
                          >
                            {(cmScopeMode === 'project'
                              ? project.colorManagement?.enabled
                              : activeClip.grading.colorManagement?.enabled)
                              ? 'ON'
                              : 'Enable'}
                          </button>
                        </div>
                      </div>
                      {(() => {
                        const targetCm: ColorManagementConfig =
                          cmScopeMode === 'project'
                            ? project.colorManagement ?? createDefaultColorManagement()
                            : activeClip.grading.colorManagement ?? project.colorManagement ?? createDefaultColorManagement();
                        const updateTargetCm = (patch: Partial<ColorManagementConfig>) => {
                          const next: ColorManagementConfig = { ...targetCm, enabled: true, ...patch };
                          if (cmScopeMode === 'project' && onCommitProject) {
                            onCommitProject((p) => ({
                              ...p,
                              colorManagement: next,
                            }));
                          } else {
                            patchGrading({ colorManagement: next });
                          }
                        };
                        const guard = validateNoDoubleColorTransform({
                          ...activeClip.grading,
                          colorManagement: effectiveCm,
                        });
                        return (
                          <>
                            {(
                              [
                                ['inputSpace', 'Input Colour Space'],
                                ['timelineSpace', 'Timeline Working Space'],
                                ['outputSpace', 'Output Delivery Space'],
                              ] as const
                            ).map(([field, lbl]) => {
                              const opts: { value: string; label: string }[] =
                                field === 'timelineSpace'
                                  ? [
                                      { value: 'rec709', label: 'Rec.709' },
                                      { value: 'rec709-24', label: 'Rec.709 (Gamma 2.4 / BT.1886)' },
                                      { value: 'rec2020', label: 'Rec.2020 (Wide Gamut)' },
                                      { value: 'acescct', label: 'Log ACEScct' },
                                      { value: 'acescg', label: 'ACEScg (AP1 Linear)' },
                                    ]
                                  : field === 'outputSpace'
                                    ? [
                                        { value: 'rec709', label: 'Rec.709' },
                                        { value: 'rec709-24', label: 'Rec.709 (Gamma 2.4 / BT.1886)' },
                                        { value: 'srgb', label: 'sRGB' },
                                        { value: 'rec2020', label: 'Rec.2020 (Wide Gamut)' },
                                        { value: 'hlg', label: 'HLG (Hybrid Log-Gamma)' },
                                        { value: 'hdr10', label: 'HDR10 (ST.2084 PQ)' },
                                      ]
                                    : [
                                        { value: 'rec709', label: 'Rec.709' },
                                        { value: 'rec709-24', label: 'Rec.709 (Gamma 2.4 / BT.1886)' },
                                        { value: 'srgb', label: 'sRGB' },
                                        { value: 'rec2020', label: 'Rec.2020 (Wide Gamut)' },
                                        { value: 'hlg', label: 'HLG (Hybrid Log-Gamma)' },
                                        { value: 'hdr10', label: 'HDR10 (ST.2084 PQ)' },
                                        { value: 'log-acescct', label: 'Log ACEScct' },
                                        { value: 'acescg', label: 'ACEScg (AP1 Linear)' },
                                      ];
                              return (
                                <label key={field} className="space-y-0.5 text-[10px] text-[#AAB1BA] block">
                                  <span>{lbl}</span>
                                  <select
                                    aria-label={lbl}
                                    value={targetCm[field]}
                                    onChange={(e) => updateTargetCm({ [field]: e.target.value })}
                                    className="w-full h-6 px-1.5 rounded bg-[#101216] border border-[#303740] text-[10px] text-[#F0F2F5]"
                                  >
                                    {opts.map((opt) => (
                                      <option key={opt.value} value={opt.value} className="bg-[#1B1F25]">
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              );
                            })}
                            <div className="grid grid-cols-2 gap-1.5">
                              <label className="space-y-0.5 text-[10px] text-[#AAB1BA] block">
                                <span>Signal Range</span>
                                <select
                                  aria-label="Signal range mode"
                                  value={targetCm.rangeMode ?? 'full'}
                                  onChange={(e) =>
                                    updateTargetCm({ rangeMode: e.target.value as 'full' | 'legal' })
                                  }
                                  className="w-full h-6 px-1.5 rounded bg-[#101216] border border-[#303740] text-[10px] text-[#F0F2F5]"
                                >
                                  <option value="full" className="bg-[#1B1F25]">Full (0–255)</option>
                                  <option value="legal" className="bg-[#1B1F25]">Legal (16–235)</option>
                                </select>
                              </label>
                              <label className="space-y-0.5 text-[10px] text-[#AAB1BA] block">
                                <span>HDR Peak</span>
                                <select
                                  aria-label="HDR peak mastering nits"
                                  value={targetCm.hdrPeakNits ?? 1000}
                                  onChange={(e) =>
                                    updateTargetCm({ hdrPeakNits: Number(e.target.value) })
                                  }
                                  className="w-full h-6 px-1.5 rounded bg-[#101216] border border-[#303740] text-[10px] text-[#F0F2F5]"
                                >
                                  <option value={100} className="bg-[#1B1F25]">100 nits (SDR)</option>
                                  <option value={400} className="bg-[#1B1F25]">400 nits</option>
                                  <option value={1000} className="bg-[#1B1F25]">1000 nits (HDR10)</option>
                                  <option value={4000} className="bg-[#1B1F25]">4000 nits</option>
                                </select>
                              </label>
                            </div>
                            {!guard.safe && (
                              <div className="p-1.5 rounded bg-amber-950/35 border border-amber-500/35 text-[9px] text-amber-200 leading-snug">
                                {guard.warnings[0]}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                    <label className="space-y-1 text-[10px] text-[#AAB1BA] block">
                      <span>Working Colour Space</span>
                      <select
                        aria-label="Working colour space"
                        value={activeClip.grading.colorSpaceMode ?? 'rec709'}
                        onChange={(e) =>
                          patchGrading({
                            colorSpaceMode: e.target.value as ColorGradingState['colorSpaceMode'],
                          })
                        }
                        className="w-full h-7 px-2 rounded-md bg-[#101216] border border-[#303740] text-[11px] text-[#F0F2F5]"
                      >
                        <option value="rec709" className="bg-[#1B1F25]">Rec.709 / sRGB</option>
                        <option value="acescg" className="bg-[#1B1F25]">ACEScg (AP1 Linear)</option>
                        <option value="acescct" className="bg-[#1B1F25]">ACEScct (Log)</option>
                        <option value="linear" className="bg-[#1B1F25]">Scene Linear</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-[10px] text-[#AAB1BA] block">
                      <span>Tone Mapping</span>
                      <select
                        aria-label="Tone mapping curve"
                        value={activeClip.grading.toneMapper ?? 'none'}
                        onChange={(e) =>
                          patchGrading({
                            toneMapper: e.target.value as ColorGradingState['toneMapper'],
                          })
                        }
                        className="w-full h-7 px-2 rounded-md bg-[#101216] border border-[#303740] text-[11px] text-[#F0F2F5]"
                      >
                        <option value="none" className="bg-[#1B1F25]">None (Display Referred)</option>
                        <option value="aces-filmic" className="bg-[#1B1F25]">ACES Filmic (RRT+ODT)</option>
                        <option value="reinhard" className="bg-[#1B1F25]">Reinhard Extended</option>
                        <option value="film-print" className="bg-[#1B1F25]">Cinema Film Print</option>
                      </select>
                    </label>
                    <PrecisionSlider
                      label="Log Exposure (ACEScct)"
                      value={activeClip.grading.logExposure ?? 0}
                      min={-4}
                      max={4}
                      step={0.05}
                      defaultValue={0}
                      unit=" EV"
                      onChange={(logExposure) => patchGrading({ logExposure })}
                    />
                    <PrecisionSlider
                      label="OKLab Perceptual Sat"
                      value={activeClip.grading.perceptualSaturation ?? 1}
                      min={0}
                      max={2.2}
                      step={0.02}
                      defaultValue={1}
                      tooltip="Luminance-preserving saturation in OKLab perceptual space"
                      onChange={(perceptualSaturation) => patchGrading({ perceptualSaturation })}
                    />
                    <PrecisionSlider
                      label="OKLab Hue Rotate"
                      value={activeClip.grading.oklabHueRotate ?? 0}
                      min={-180}
                      max={180}
                      step={1}
                      defaultValue={0}
                      unit="°"
                      onChange={(oklabHueRotate) => patchGrading({ oklabHueRotate })}
                    />
                    <PrecisionSlider
                      label="Film Response Curve"
                      value={activeClip.grading.filmResponse ?? 0}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(filmResponse) => patchGrading({ filmResponse })}
                    />
                    <PrecisionSlider
                      label="Selective Mid Contrast"
                      value={activeClip.grading.selectiveContrast ?? 0}
                      min={-1}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(selectiveContrast) => patchGrading({ selectiveContrast })}
                    />
                    <PrecisionSlider
                      label="Soft Gamut Compress"
                      value={activeClip.grading.gamutCompress ?? 0}
                      min={0}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      tooltip="Compresses high-chroma out-of-gamut excursions smoothly"
                      onChange={(gamutCompress) => patchGrading({ gamutCompress })}
                    />

                    {/* OCIO Display Transform & .ocio Config Import */}
                    <div className="pt-2 border-t border-[#2A3038] space-y-2">
                      <div className="space-y-1 text-[10px] text-[#AAB1BA]">
                        <div className="flex items-center justify-between gap-1">
                          <span>OCIO Display Transform</span>
                          <label className="h-5 px-1.5 rounded bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[9px] text-[#CFD4DC] hover:text-white inline-flex items-center gap-1 cursor-pointer">
                            <Upload className="w-2.5 h-2.5" />
                            <span>Import .ocio</span>
                            <input
                              type="file"
                              accept=".ocio,.yaml,.yml,.txt"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                try {
                                  const raw = await file.text();
                                  const parsed = parseOcioConfig(raw);
                                  setImportedOcio({ name: file.name, doc: parsed });
                                  const firstView = parsed.displays[0];
                                  if (firstView) {
                                    patchGrading({
                                      ocioDisplayTransform: `${firstView.display}:${firstView.view}`,
                                    });
                                  }
                                } catch {
                                  // ignore malformed config
                                }
                              }}
                            />
                          </label>
                        </div>
                        <select
                          aria-label="OCIO display transform"
                          value={activeClip.grading.ocioDisplayTransform ?? 'none'}
                          onChange={(e) =>
                            patchGrading({
                              ocioDisplayTransform: e.target.value === 'none' ? undefined : e.target.value,
                            })
                          }
                          className="w-full h-7 px-2 rounded-md bg-[#101216] border border-[#303740] text-[11px] text-[#F0F2F5]"
                        >
                          <option value="none" className="bg-[#1B1F25]">Bypass (None)</option>
                          <option value="ACES-Rec709" className="bg-[#1B1F25]">ACES 1.3 · Rec.709</option>
                          <option value="ACES-P3-D65" className="bg-[#1B1F25]">ACES 1.3 · P3-D65</option>
                          <option value="ACES-PQ-1000" className="bg-[#1B1F25]">ACES 1.3 · PQ 1000 nits</option>
                          {importedOcio?.doc.displays.map((d) => (
                            <option
                              key={`${d.display}:${d.view}`}
                              value={`${d.display}:${d.view}`}
                              className="bg-[#1B1F25]"
                            >
                              {importedOcio.name}: {d.display} / {d.view}
                            </option>
                          ))}
                        </select>
                        {importedOcio && (
                          <div className="text-[9px] font-mono text-[#8C95A2] truncate">
                            OCIO v{importedOcio.doc.ocioProfileVersion} · {importedOcio.doc.colorSpaces.length} spaces · {importedOcio.doc.displays.length} views
                          </div>
                        )}
                      </div>

                      {/* Film Grain Stage */}
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-[#AAB1BA]">Film Grain</span>
                          <button
                            type="button"
                            onClick={() =>
                              patchGrading({
                                filmGrain: {
                                  amount: activeClip.grading.filmGrain?.amount ?? 0.25,
                                  size: activeClip.grading.filmGrain?.size ?? 1,
                                  monochrome: activeClip.grading.filmGrain?.monochrome ?? false,
                                  enabled: !activeClip.grading.filmGrain?.enabled,
                                },
                              })
                            }
                            className={`h-5 px-2 rounded text-[9px] font-mono cursor-pointer ${
                              activeClip.grading.filmGrain?.enabled ? 'graphite-btn-active' : 'graphite-btn'
                            }`}
                          >
                            {activeClip.grading.filmGrain?.enabled ? 'ON' : 'OFF'}
                          </button>
                        </div>
                        {activeClip.grading.filmGrain?.enabled && (
                          <div className="space-y-1.5 pl-1 border-l border-[#303740]">
                            <PrecisionSlider
                              label="Grain Amount"
                              value={activeClip.grading.filmGrain.amount}
                              min={0}
                              max={1}
                              step={0.02}
                              defaultValue={0.25}
                              onChange={(amount) =>
                                patchGrading({
                                  filmGrain: { ...activeClip.grading.filmGrain!, amount },
                                })
                              }
                            />
                            <PrecisionSlider
                              label="Grain Size"
                              value={activeClip.grading.filmGrain.size}
                              min={1}
                              max={3}
                              step={0.5}
                              defaultValue={1}
                              onChange={(size) =>
                                patchGrading({
                                  filmGrain: { ...activeClip.grading.filmGrain!, size },
                                })
                              }
                            />
                          </div>
                        )}
                      </div>

                      {/* Halation Stage */}
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-[#AAB1BA]">Halation</span>
                          <button
                            type="button"
                            onClick={() =>
                              patchGrading({
                                halation: {
                                  strength: activeClip.grading.halation?.strength ?? 0.35,
                                  threshold: activeClip.grading.halation?.threshold ?? 0.72,
                                  radius: activeClip.grading.halation?.radius ?? 4,
                                  enabled: !activeClip.grading.halation?.enabled,
                                },
                              })
                            }
                            className={`h-5 px-2 rounded text-[9px] font-mono cursor-pointer ${
                              activeClip.grading.halation?.enabled ? 'graphite-btn-active' : 'graphite-btn'
                            }`}
                          >
                            {activeClip.grading.halation?.enabled ? 'ON' : 'OFF'}
                          </button>
                        </div>
                        {activeClip.grading.halation?.enabled && (
                          <div className="space-y-1.5 pl-1 border-l border-[#303740]">
                            <PrecisionSlider
                              label="Strength"
                              value={activeClip.grading.halation.strength}
                              min={0}
                              max={1}
                              step={0.02}
                              defaultValue={0.35}
                              onChange={(strength) =>
                                patchGrading({
                                  halation: { ...activeClip.grading.halation!, strength },
                                })
                              }
                            />
                            <PrecisionSlider
                              label="Threshold"
                              value={activeClip.grading.halation.threshold}
                              min={0.3}
                              max={0.98}
                              step={0.02}
                              defaultValue={0.72}
                              onChange={(threshold) =>
                                patchGrading({
                                  halation: { ...activeClip.grading.halation!, threshold },
                                })
                              }
                            />
                            <PrecisionSlider
                              label="Radius"
                              value={activeClip.grading.halation.radius}
                              min={1}
                              max={12}
                              step={1}
                              defaultValue={4}
                              onChange={(radius) =>
                                patchGrading({
                                  halation: { ...activeClip.grading.halation!, radius },
                                })
                              }
                            />
                          </div>
                        )}
                      </div>

                      {/* 12-Sector Colour Warper */}
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-[#AAB1BA]">Colour Warper (12-Sector)</span>
                          <button
                            type="button"
                            onClick={() => {
                              const current = activeClip.grading.colorWarper ?? createDefaultColorWarper();
                              patchGrading({
                                colorWarper: { ...current, enabled: !current.enabled },
                              });
                            }}
                            className={`h-5 px-2 rounded text-[9px] font-mono cursor-pointer ${
                              activeClip.grading.colorWarper?.enabled ? 'graphite-btn-active' : 'graphite-btn'
                            }`}
                          >
                            {activeClip.grading.colorWarper?.enabled ? 'ON' : 'OFF'}
                          </button>
                        </div>
                        {activeClip.grading.colorWarper?.enabled && (
                          <div className="space-y-1.5 pl-1 border-l border-[#303740]">
                            {(
                              [
                                [0, 'Red Hue (0°)'],
                                [2, 'Yellow Hue (60°)'],
                                [4, 'Green Hue (120°)'],
                                [6, 'Cyan Hue (180°)'],
                                [8, 'Blue Hue (240°)'],
                                [10, 'Magenta Hue (300°)'],
                              ] as const
                            ).map(([sector, label]) => (
                              <PrecisionSlider
                                key={sector}
                                label={label}
                                value={activeClip.grading.colorWarper?.hueShifts[sector] ?? 0}
                                min={-45}
                                max={45}
                                step={1}
                                defaultValue={0}
                                unit="°"
                                onChange={(val) => {
                                  const cw = activeClip.grading.colorWarper ?? createDefaultColorWarper();
                                  const hueShifts = [...cw.hueShifts];
                                  hueShifts[sector] = val;
                                  patchGrading({ colorWarper: { ...cw, hueShifts } });
                                }}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ) : inspectorGroup === 'whitebalance' ? (
                  <div className="space-y-3">
                    <PrecisionSlider
                      label="Temperature"
                      value={activeClip.grading.temperature}
                      min={-100}
                      max={100}
                      step={1}
                      defaultValue={0}
                      onChange={(temperature) => patchGrading({ temperature })}
                    />
                    <PrecisionSlider
                      label="Tint"
                      value={activeClip.grading.tint}
                      min={-100}
                      max={100}
                      step={1}
                      defaultValue={0}
                      onChange={(tint) => patchGrading({ tint })}
                    />
                    <div className="pt-2 border-t border-[#303740] space-y-3">
                      <PrecisionSlider
                        label="Saturation"
                        value={activeClip.grading.saturation}
                        min={0}
                        max={2.5}
                        step={0.02}
                        defaultValue={1}
                        keyframeActive={hasKeyframeAt('saturation')}
                        onToggleKeyframe={() => toggleKeyframe('saturation', activeClip.grading.saturation)}
                        onChange={(saturation) => patchGrading({ saturation })}
                      />
                      <PrecisionSlider
                        label="Vibrance"
                        value={activeClip.grading.vibrance}
                        min={-1}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(vibrance) => patchGrading({ vibrance })}
                      />
                    </div>
                  </div>
                ) : inspectorGroup === 'tonal' ? (
                  <div className="space-y-3">
                    <PrecisionSlider
                      label="Highlights"
                      value={activeClip.grading.highlights}
                      min={-1}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(highlights) => patchGrading({ highlights })}
                    />
                    <PrecisionSlider
                      label="Shadows"
                      value={activeClip.grading.shadows}
                      min={-1}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(shadows) => patchGrading({ shadows })}
                    />
                    <PrecisionSlider
                      label="Whites"
                      value={activeClip.grading.whites}
                      min={-1}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(whites) => patchGrading({ whites })}
                    />
                    <PrecisionSlider
                      label="Blacks"
                      value={activeClip.grading.blacks}
                      min={-1}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(blacks) => patchGrading({ blacks })}
                    />
                    <div className="pt-2 border-t border-[#303740] space-y-3">
                      <PrecisionSlider
                        label="Red Gain"
                        value={activeClip.grading.redGain}
                        min={0}
                        max={2}
                        step={0.02}
                        defaultValue={1}
                        onChange={(redGain) => patchGrading({ redGain })}
                      />
                      <PrecisionSlider
                        label="Green Gain"
                        value={activeClip.grading.greenGain}
                        min={0}
                        max={2}
                        step={0.02}
                        defaultValue={1}
                        onChange={(greenGain) => patchGrading({ greenGain })}
                      />
                      <PrecisionSlider
                        label="Blue Gain"
                        value={activeClip.grading.blueGain}
                        min={0}
                        max={2}
                        step={0.02}
                        defaultValue={1}
                        onChange={(blueGain) => patchGrading({ blueGain })}
                      />
                    </div>
                  </div>
                ) : inspectorGroup === 'hdr' ? (
                  (() => {
                    const hdr = activeClip.grading.hdr ?? createDefaultHdrGrading();
                    const patchHdr = (patch: Partial<typeof hdr>) =>
                      patchGrading({ hdr: { ...hdr, enabled: true, ...patch } });
                    return (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-[#F0F2F5]">HDR Multi-Zone Grading</span>
                          <button
                            type="button"
                            onClick={() => patchGrading({ hdr: { ...hdr, enabled: !hdr.enabled } })}
                            className={`h-6 px-2.5 rounded-[5px] text-[10px] font-medium cursor-pointer transition-all ${
                              hdr.enabled
                                ? 'liquid-glass-pill-active text-white'
                                : 'bg-[#15181D] text-[#AAB1BA] border border-[#303740] hover:text-white'
                            }`}
                          >
                            {hdr.enabled ? 'Active' : 'Enable'}
                          </button>
                        </div>
                        <PrecisionSlider label="HDR Exposure" value={hdr.exposure} min={-4} max={4} step={0.05} defaultValue={0} unit=" EV" onChange={(exposure) => patchHdr({ exposure })} />
                        <PrecisionSlider label="Global Light" value={hdr.globalLight} min={-1} max={1} step={0.02} defaultValue={0} onChange={(globalLight) => patchHdr({ globalLight })} />
                        <div className="pt-1.5 border-t border-[#303740] space-y-2.5">
                          <PrecisionSlider label="Shadow Zone" value={hdr.shadow} min={-1} max={1} step={0.02} defaultValue={0} onChange={(shadow) => patchHdr({ shadow })} />
                          <PrecisionSlider label="Dark Zone" value={hdr.dark} min={-1} max={1} step={0.02} defaultValue={0} onChange={(dark) => patchHdr({ dark })} />
                          <PrecisionSlider label="Light Zone" value={hdr.light} min={-1} max={1} step={0.02} defaultValue={0} onChange={(light) => patchHdr({ light })} />
                          <PrecisionSlider label="Highlight Zone" value={hdr.highlight} min={-1} max={1} step={0.02} defaultValue={0} onChange={(highlight) => patchHdr({ highlight })} />
                          <PrecisionSlider label="Specular Zone" value={hdr.specular} min={-1} max={1} step={0.02} defaultValue={0} onChange={(specular) => patchHdr({ specular })} />
                        </div>
                        <div className="pt-1.5 border-t border-[#303740] space-y-2.5">
                          <PrecisionSlider label="HDR Temp" value={hdr.temperature} min={-100} max={100} step={1} defaultValue={0} onChange={(temperature) => patchHdr({ temperature })} />
                          <PrecisionSlider label="HDR Saturation" value={hdr.saturation} min={0} max={2} step={0.02} defaultValue={1} onChange={(saturation) => patchHdr({ saturation })} />
                        </div>
                      </div>
                    );
                  })()
                ) : inspectorGroup === 'mask' ? (
                  (() => {
                    const gm = activeClip.grading.gradingMask ?? createDefaultPowerWindowMask();
                    const patchGm = (patch: Partial<typeof gm>) =>
                      patchGrading({ gradingMask: { ...gm, enabled: true, ...patch } });
                    return (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-[#F0F2F5]">Power Window Mask</span>
                          <button
                            type="button"
                            onClick={() => patchGrading({ gradingMask: { ...gm, enabled: !gm.enabled } })}
                            className={`h-6 px-2.5 rounded-[5px] text-[10px] font-medium cursor-pointer transition-all ${
                              gm.enabled
                                ? 'liquid-glass-pill-active text-white'
                                : 'bg-[#15181D] text-[#AAB1BA] border border-[#303740] hover:text-white'
                            }`}
                          >
                            {gm.enabled ? 'Active' : 'Enable'}
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          {(
                            [
                              ['ellipse', 'Circular / Ellipse'],
                              ['rectangle', 'Rectangular'],
                              ['linear-gradient', 'Linear Gradient'],
                              ['polygon', 'Custom Polygon'],
                            ] as [PowerWindowShape, string][]
                          ).map(([shape, lbl]) => (
                            <button
                              key={shape}
                              type="button"
                              onClick={() => patchGm({ shape })}
                              className={`h-6 px-2 rounded text-[10px] border cursor-pointer ${
                                gm.shape === shape
                                  ? 'liquid-glass-row-selected text-[#F0F2F5]'
                                  : 'bg-[#15181D] border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5]'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                        <PrecisionSlider label="Center X" value={gm.centerX} min={0} max={1} step={0.01} defaultValue={0.5} onChange={(centerX) => patchGm({ centerX })} />
                        <PrecisionSlider label="Center Y" value={gm.centerY} min={0} max={1} step={0.01} defaultValue={0.5} onChange={(centerY) => patchGm({ centerY })} />
                        <PrecisionSlider label="Width" value={gm.width} min={0.05} max={1.5} step={0.01} defaultValue={0.48} onChange={(width) => patchGm({ width })} />
                        <PrecisionSlider label="Height" value={gm.height} min={0.05} max={1.5} step={0.01} defaultValue={0.48} onChange={(height) => patchGm({ height })} />
                        <PrecisionSlider label="Rotation" value={gm.rotation} min={-180} max={180} step={1} defaultValue={0} unit="°" onChange={(rotation) => patchGm({ rotation })} />
                        <PrecisionSlider label="Feather" value={gm.feather} min={0} max={0.6} step={0.01} defaultValue={0.12} onChange={(feather) => patchGm({ feather })} />
                        <PrecisionSlider label="Expansion" value={gm.expansion} min={-0.3} max={0.4} step={0.01} defaultValue={0} onChange={(expansion) => patchGm({ expansion })} />
                        <PrecisionSlider label="Mask Opacity" value={gm.opacity} min={0} max={1} step={0.02} defaultValue={1} onChange={(opacity) => patchGm({ opacity })} />
                        <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-[#303740]">
                          <button
                            type="button"
                            onClick={() => patchGm({ invert: !gm.invert })}
                            className={`flex-1 h-6 rounded-[5px] text-[10px] cursor-pointer transition-all ${
                              gm.invert
                                ? 'liquid-glass-pill-active text-white'
                                : 'bg-[#15181D] text-[#AAB1BA] border border-[#303740] hover:text-white'
                            }`}
                          >
                            {gm.invert ? 'Inverted ON' : 'Invert Mask'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextTracked: Record<number, { x: number; y: number }> = {
                                ...(gm.trackedCenters ?? {}),
                                [project.playheadFrame]: { x: gm.centerX, y: gm.centerY },
                              };
                              patchGm({ trackedCenters: nextTracked });
                            }}
                            title="Keyframe Power Window center at current playhead for motion tracking"
                            className="flex-1 h-6 rounded text-[10px] bg-[#272D34] hover:bg-[#272D34] border border-[#303740] text-[#F0F2F5] cursor-pointer"
                          >
                            Track Key ({Object.keys(gm.trackedCenters ?? {}).length})
                          </button>
                        </div>
                        {/* Linked Edit / VFX Tracked & Rotoscope Masks */}
                        {(activeClip.masks?.length ?? 0) > 0 && (
                          <div className="pt-2 border-t border-[#303740] space-y-1.5">
                            <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#AAB1BA]">
                              <Link2 className="w-3 h-3" />
                              <span>Linked Edit / VFX Tracked Masks</span>
                            </div>
                            {(activeClip.masks ?? []).map((cmask) => {
                              const linkedIds = gm.linkedClipMaskIds ?? [];
                              const isLinked = linkedIds.includes(cmask.id);
                              const kfCount = cmask.keyframes?.length ?? 0;
                              return (
                                <label
                                  key={cmask.id}
                                  className={`flex items-center justify-between gap-2 px-2 py-1 rounded border text-[10px] cursor-pointer ${
                                    isLinked
                                      ? 'bg-[#202730] border-[#8298B0] text-[#F0F2F5]'
                                      : 'bg-[#101216] border-[#303740] text-[#AAB1BA]'
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5 truncate">
                                    <input
                                      type="checkbox"
                                      checked={isLinked}
                                      onChange={() => {
                                        const next = isLinked
                                          ? linkedIds.filter((id) => id !== cmask.id)
                                          : [...linkedIds, cmask.id];
                                        patchGm({ linkedClipMaskIds: next });
                                      }}
                                      className="accent-[#8298B0]"
                                    />
                                    <span className="truncate">{cmask.name}</span>
                                  </span>
                                  <span className="text-[9px] font-mono text-[#737D88] shrink-0">
                                    {cmask.isRotoscope ? 'Roto' : cmask.shape}
                                    {kfCount > 0 ? ` · ${kfCount}kf` : ''}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  /* HSL Secondary Qualifier + Six-Vector Colour Warper + Skin-Tone Correction */
                  <div className="space-y-3">
                    {/* Six-Vector Colour Warper (R/Y/G/C/B/M) */}
                    {(() => {
                      const sv = activeClip.grading.sixVector ?? createDefaultSixVector();
                      const cur = sv[activeSixVectorKey];
                      const updateVec = (patch: Partial<typeof cur>) =>
                        patchGrading({
                          sixVector: {
                            ...sv,
                            [activeSixVectorKey]: { ...cur, ...patch },
                          },
                        });
                      return (
                        <div className="rounded-lg bg-[#15181D] border border-[#262A31] p-2 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[10.5px] font-semibold text-[#F1F2F4]">6-Vector Colour Warper</span>
                            <button
                              type="button"
                              onClick={() => patchGrading({ sixVector: createDefaultSixVector() })}
                              className="text-[9px] text-[#A5ABB3] hover:text-white cursor-pointer"
                            >
                              Reset
                            </button>
                          </div>
                          <div className="grid grid-cols-6 gap-1">
                            {(
                              [
                                ['reds', 'R', '#EF4444'],
                                ['yellows', 'Y', '#EAB308'],
                                ['greens', 'G', '#22C55E'],
                                ['cyans', 'C', '#06B6D4'],
                                ['blues', 'B', '#3B82F6'],
                                ['magentas', 'M', '#EC4899'],
                              ] as const
                            ).map(([key, lbl, dot]) => (
                              <button
                                key={key}
                                type="button"
                                onClick={() => setActiveSixVectorKey(key)}
                                className={`h-6 rounded text-[10px] font-mono border flex items-center justify-center gap-1 cursor-pointer ${
                                  activeSixVectorKey === key
                                    ? 'bg-[#2A3038] border-[#8298B0] text-white font-semibold'
                                    : 'bg-[#101216] border-[#262A31] text-[#A5ABB3] hover:text-white'
                                }`}
                              >
                                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: dot }} />
                                <span>{lbl}</span>
                              </button>
                            ))}
                          </div>
                          <PrecisionSlider label="Vector Hue" value={cur.hue} min={-45} max={45} step={1} defaultValue={0} unit="°" onChange={(hue) => updateVec({ hue })} />
                          <PrecisionSlider label="Vector Sat" value={cur.sat} min={-1} max={1} step={0.02} defaultValue={0} onChange={(sat) => updateVec({ sat })} />
                          <PrecisionSlider label="Vector Luma" value={cur.luma} min={-1} max={1} step={0.02} defaultValue={0} onChange={(luma) => updateVec({ luma })} />
                        </div>
                      );
                    })()}

                    {/* Skin-Tone Protection & Correction */}
                    <div className="rounded-lg bg-[#15181D] border border-[#262A31] p-2 space-y-2">
                      <span className="text-[10.5px] font-semibold text-[#F1F2F4]">Skin-Tone Correction</span>
                      <PrecisionSlider
                        label="Skin Protection"
                        value={activeClip.grading.skinToneProtect ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(skinToneProtect) => patchGrading({ skinToneProtect })}
                      />
                      <PrecisionSlider
                        label="Skin Hue Shift"
                        value={activeClip.grading.skinToneHueShift ?? 0}
                        min={-20}
                        max={20}
                        step={0.5}
                        defaultValue={0}
                        unit="°"
                        onChange={(skinToneHueShift) => patchGrading({ skinToneHueShift })}
                      />
                      <PrecisionSlider
                        label="Skin Saturation"
                        value={activeClip.grading.skinToneSat ?? 0}
                        min={-0.6}
                        max={0.6}
                        step={0.02}
                        defaultValue={0}
                        onChange={(skinToneSat) => patchGrading({ skinToneSat })}
                      />
                    </div>

                    <div className="flex items-center justify-between pt-1 border-t border-[#303740]">
                      <span className="text-[11px] font-medium text-[#F0F2F5]">HSL Qualifier</span>
                      <button
                        type="button"
                        onClick={() =>
                          patchGrading({
                            qualifier: { ...activeClip.grading.qualifier, enabled: !activeClip.grading.qualifier.enabled },
                          })
                        }
                        className={`h-6 px-2.5 rounded-[5px] text-[10px] font-medium cursor-pointer transition-all ${
                          activeClip.grading.qualifier.enabled
                            ? 'liquid-glass-pill-active text-white'
                            : 'bg-[#15181D] text-[#AAB1BA] border border-[#303740] hover:text-white'
                        }`}
                      >
                        {activeClip.grading.qualifier.enabled ? 'Active' : 'Enable'}
                      </button>
                    </div>
                    <PrecisionSlider
                      label="Hue Center"
                      value={activeClip.grading.qualifier.hueCenter}
                      min={0}
                      max={360}
                      step={1}
                      defaultValue={200}
                      unit="°"
                      onChange={(hueCenter) =>
                        patchGrading({ qualifier: { ...activeClip.grading.qualifier, enabled: true, hueCenter } })
                      }
                    />
                    <PrecisionSlider
                      label="Hue Width"
                      value={activeClip.grading.qualifier.hueWidth}
                      min={5}
                      max={180}
                      step={1}
                      defaultValue={45}
                      unit="°"
                      onChange={(hueWidth) =>
                        patchGrading({ qualifier: { ...activeClip.grading.qualifier, enabled: true, hueWidth } })
                      }
                    />
                    <PrecisionSlider
                      label="Hue Shift"
                      value={activeClip.grading.qualifier.hueShift}
                      min={-180}
                      max={180}
                      step={1}
                      defaultValue={0}
                      unit="°"
                      onChange={(hueShift) =>
                        patchGrading({ qualifier: { ...activeClip.grading.qualifier, enabled: true, hueShift } })
                      }
                    />
                    <PrecisionSlider
                      label="Sat Shift"
                      value={activeClip.grading.qualifier.satShift}
                      min={-1}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(satShift) =>
                        patchGrading({ qualifier: { ...activeClip.grading.qualifier, enabled: true, satShift } })
                      }
                    />
                    <PrecisionSlider
                      label="Lum Shift"
                      value={activeClip.grading.qualifier.lumShift}
                      min={-1}
                      max={1}
                      step={0.02}
                      defaultValue={0}
                      onChange={(lumShift) =>
                        patchGrading({ qualifier: { ...activeClip.grading.qualifier, enabled: true, lumShift } })
                      }
                    />
                    <div className="pt-2 border-t border-[#303740] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold text-[#AAB1BA]">Matte Refinement</span>
                        <button
                          type="button"
                          onClick={() =>
                            patchGrading({
                              qualifier: {
                                ...activeClip.grading.qualifier,
                                enabled: true,
                                showMatte: !activeClip.grading.qualifier.showMatte,
                              },
                            })
                          }
                          className={`h-5 px-2.5 rounded-[5px] text-[9px] font-medium cursor-pointer transition-all ${
                            activeClip.grading.qualifier.showMatte
                              ? 'liquid-glass-pill-active text-white'
                              : 'bg-[#101216] text-[#AAB1BA] border border-[#303740] hover:text-white'
                          }`}
                        >
                          {activeClip.grading.qualifier.showMatte ? 'Matte View ON' : 'View Matte'}
                        </button>
                      </div>
                      <PrecisionSlider
                        label="Matte Feather"
                        value={activeClip.grading.qualifier.feather}
                        min={0.01}
                        max={0.5}
                        step={0.01}
                        defaultValue={0.12}
                        onChange={(feather) =>
                          patchGrading({ qualifier: { ...activeClip.grading.qualifier, enabled: true, feather } })
                        }
                      />
                      <PrecisionSlider
                        label="Matte Denoise"
                        value={activeClip.grading.qualifier.denoise ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(denoise) =>
                          patchGrading({ qualifier: { ...activeClip.grading.qualifier, enabled: true, denoise } })
                        }
                      />
                      <PrecisionSlider
                        label="Shadow Restrict"
                        value={activeClip.grading.qualifier.shadowRestrict ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(shadowRestrict) =>
                          patchGrading({ qualifier: { ...activeClip.grading.qualifier, enabled: true, shadowRestrict } })
                        }
                      />
                      <PrecisionSlider
                        label="Highlight Restrict"
                        value={activeClip.grading.qualifier.highlightRestrict ?? 0}
                        min={0}
                        max={1}
                        step={0.02}
                        defaultValue={0}
                        onChange={(highlightRestrict) =>
                          patchGrading({ qualifier: { ...activeClip.grading.qualifier, enabled: true, highlightRestrict } })
                        }
                      />
                    </div>
                    <div className="pt-2 border-t border-[#303740] space-y-2.5">
                      <span className="text-[10px] font-semibold text-[#AAB1BA]">Levels</span>
                      <PrecisionSlider
                        label="Input Black"
                        value={activeClip.grading.levels.inBlack}
                        min={0}
                        max={0.8}
                        step={0.01}
                        defaultValue={0}
                        onChange={(inBlack) => patchGrading({ levels: { ...activeClip.grading.levels, inBlack } })}
                      />
                      <PrecisionSlider
                        label="Input Gamma"
                        value={activeClip.grading.levels.inGamma}
                        min={0.25}
                        max={2.5}
                        step={0.02}
                        defaultValue={1}
                        onChange={(inGamma) => patchGrading({ levels: { ...activeClip.grading.levels, inGamma } })}
                      />
                      <PrecisionSlider
                        label="Input White"
                        value={activeClip.grading.levels.inWhite}
                        min={0.2}
                        max={1}
                        step={0.01}
                        defaultValue={1}
                        onChange={(inWhite) => patchGrading({ levels: { ...activeClip.grading.levels, inWhite } })}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
          return colorLayout.floatingPanels.right ? (
            <FloatingPanelOverlay
              title={activeClip ? `Colour Inspector · ${activeClip.name}` : 'Colour Inspector'}
              rect={colorLayout.floatingPanels.right}
              onMoveResize={(rect) => workspaceLayoutStore.setFloatingPanelRect('color', 'right', rect)}
              onDock={() => toggleColorFloating('right')}
            >
              {inspectorContent}
            </FloatingPanelOverlay>
          ) : (
            <>
              <PanelResizeDivider
                orientation="vertical"
                label="Resize colour inspector"
                resizing={colorResizingAxis === 'right'}
                onPointerDown={(e) => startColorResize('right', e)}
                onDoubleClick={() => toggleColorPanel('right')}
              />
              <DockablePanelFrame
                title={activeClip ? activeClip.name : 'Colour Inspector'}
                side="right"
                style={{ width: `${rightWidth}px` }}
                onFloat={() => toggleColorFloating('right')}
                onCollapse={() => toggleColorPanel('right')}
                headerActions={
                  activeClip ? (
                    <button
                      type="button"
                      onClick={() => patchGrading(createDefaultGrading())}
                      title="Reset Clip Grade"
                      className="h-5 px-1.5 rounded-[5px] bg-[#20252B] hover:bg-[#272D34] text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>Reset</span>
                    </button>
                  ) : undefined
                }
                className="shrink-0 h-full min-h-0"
              >
                {inspectorContent}
              </DockablePanelFrame>
            </>
          );
        })()}
      </div>

      {/* Horizontal Resize Handle */}
      {(showGradingDeck || showScopesDeck) && (
        <PanelResizeDivider
          orientation="horizontal"
          label="Resize bottom grading deck"
          resizing={colorResizingAxis === 'bottom'}
          onPointerDown={(e) => startColorResize('bottom', e)}
          onDoubleClick={() => toggleColorPanel('bottom')}
        />
      )}

      {/* ==================== BOTTOM DECK: INDEPENDENT COLLAPSIBLE GRADING CONSOLE & SCOPES ==================== */}
      <div className="shrink-0 flex flex-col gap-1.5">
        {/* Compact Deck Toggle Strip when either panel is collapsed */}
        {(!showGradingDeck || !showScopesDeck) && (
          <div className="h-7 px-2.5 rounded-lg studio-panel flex items-center justify-between text-[10px]">
            <div className="flex items-center gap-2">
              {!showGradingDeck && (
                <button
                  type="button"
                  onClick={() => {
                    setShowGradingDeck(true);
                    workspaceLayoutStore.updateLayout('color', { bottomCollapsed: false });
                  }}
                  className="h-5 px-2 rounded bg-[#272D34] hover:bg-[#272D34] text-[#F0F2F5] flex items-center gap-1 cursor-pointer"
                >
                  <ChevronUp className="w-3 h-3" />
                  <span>Show Grading Controls (Wheels / Curves / Nodes)</span>
                </button>
              )}
              {!showScopesDeck && (
                <button
                  type="button"
                  onClick={() => setShowScopesDeck(true)}
                  className="h-5 px-2 rounded bg-[#272D34] hover:bg-[#272D34] text-[#F0F2F5] flex items-center gap-1 cursor-pointer"
                >
                  <Activity className="w-3 h-3" />
                  <span>Show Broadcast Scopes</span>
                </button>
              )}
            </div>
            {activeClip && (
              <span className="font-mono text-[#AAB1BA]">
                {activeClip.name} · {activeClip.grading.enabled ? 'Grade On' : 'Bypassed'}
              </span>
            )}
          </div>
        )}

        {(showGradingDeck || showScopesDeck) && (
          <div
            style={{ height: `${bottomHeight}px` }}
            className="grid gap-2 min-h-0"
            data-testid="color-bottom-deck"
          >
            <div
              className="grid gap-2 h-full min-h-0"
              style={{
                gridTemplateColumns:
                  showGradingDeck && showScopesDeck ? 'minmax(0, 1.35fr) minmax(320px, 0.85fr)' : '1fr',
              }}
            >
              {/* Grading Controls Deck (Wheels / Curves / Node Graph) */}
              {showGradingDeck && (
                <section className="studio-panel rounded-xl flex flex-col min-h-0 overflow-hidden">
                  <div className="h-8 px-2.5 border-b border-[#303740] flex items-center justify-between gap-2 shrink-0">
                    <LiquidGlassSegmentedControl
                      options={[
                        { id: 'wheels', label: 'Colour Wheels' },
                        { id: 'curves', label: 'Curves Editor' },
                        { id: 'nodes', label: 'Grading Node Graph' },
                      ]}
                      value={bottomMode}
                      onChange={setBottomMode}
                      ariaLabel="Colour grading deck mode"
                      size="xs"
                      fullWidth={false}
                      capsuleTestId="color-deck-mode-capsule"
                    />

                    <div className="flex items-center gap-1.5">
                      {activeClip && (
                        <button
                          type="button"
                          onClick={() => patchGrading({ enabled: !activeClip.grading.enabled })}
                          className={`h-6 px-2 rounded-md text-[10px] border flex items-center gap-1 cursor-pointer ${
                            activeClip.grading.enabled
                              ? 'bg-[#272D34] border-[#303740] text-[#F0F2F5]'
                              : 'bg-[#15181D] border-[#303740] text-[#737D88]'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                          <span>{activeClip.grading.enabled ? 'Grade On' : 'Bypassed'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setShowGradingDeck(false);
                          workspaceLayoutStore.updateLayout('color', { bottomCollapsed: true });
                        }}
                        title="Collapse Grading Controls"
                        className="w-6 h-6 rounded flex items-center justify-center text-[#737D88] hover:text-[#F0F2F5] cursor-pointer"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto p-3">
                    {!activeClip ? (
                      <p className="text-xs text-[#737D88] text-center py-8">Select a video clip to grade.</p>
                    ) : bottomMode === 'wheels' ? (
                      <ColorWheels
                        layout="horizontal"
                        wheels={activeClip.grading.wheels}
                        onChange={(wheels) => patchGrading({ wheels })}
                      />
                    ) : bottomMode === 'curves' ? (
                      <CurvesEditor
                        wide
                        curves={activeClip.grading.curves}
                        onChange={(curves) => patchGrading({ curves })}
                      />
                    ) : (
                      /* Executable Serial & Parallel Colour Node Graph Editor + Adaptive Node Inspector */
                      <ColorNodeGraphEditor
                        graph={activeClip.grading.colorNodeGraph}
                        clipMasks={activeClip.masks ?? []}
                        onChange={(colorNodeGraph) => patchGrading({ colorNodeGraph })}
                      />
                    )}
                  </div>
                </section>
              )}

              {/* Independent Collapsible Broadcast Video Scopes Panel */}
              {showScopesDeck && (
                <div className="h-full min-h-0">
                  <ScopesPanel
                    orientation="horizontal"
                    colorSpace={effectiveCm.enabled ? effectiveCm.outputSpace : effectiveCm.timelineSpace}
                    rangeMode={effectiveCm.rangeMode ?? 'full'}
                    hdrPeakNits={effectiveCm.hdrPeakNits ?? 1000}
                    onClose={() => setShowScopesDeck(false)}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
