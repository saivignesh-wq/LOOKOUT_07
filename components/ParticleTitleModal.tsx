import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  create3DParticleTitleGraph,
  DEFAULT_PARTICLE_TITLE_LAYER_CONFIG,
  executeVfxGraph,
  type ParticleTitleLayerConfig,
} from '../engine/vfxGraphEngine';
import { PrecisionSlider } from './PrecisionControl';

interface ParticleTitleModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (config: ParticleTitleLayerConfig) => void;
  initialConfig?: Partial<ParticleTitleLayerConfig>;
}

type ModalTab = 'text' | 'particles' | 'appearance' | 'animation';

const FONT_FAMILIES = [
  { label: 'Inter Sans', value: 'Inter, system-ui, sans-serif' },
  { label: 'Helvetica Neue', value: '"Helvetica Neue", Arial, sans-serif' },
  { label: 'Futura / Geometric', value: 'Futura, "Trebuchet MS", sans-serif' },
  { label: 'Georgia Serif', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Courier Mono', value: '"Courier New", monospace' },
  { label: 'Impact Display', value: 'Impact, "Arial Black", sans-serif' },
];

const MATERIAL_OPTIONS = [
  { value: 0, label: 'Metallic' },
  { value: 1, label: 'Glass' },
  { value: 2, label: 'Emissive' },
  { value: 3, label: 'Matte' },
];

const MODE_OPTIONS = [
  { value: 0, label: 'Particle → Text' },
  { value: 1, label: 'Text → Particle' },
  { value: 2, label: 'Burst' },
  { value: 3, label: 'Vortex Stream' },
];

const DISTRIBUTION_OPTIONS = [
  { value: 0, label: 'Uniform' },
  { value: 1, label: 'Edge' },
  { value: 2, label: 'Center' },
];

/**
 * Interactive configuration modal for creating an independent, editable
 * 3D Particle Title composition layer with live engine-backed preview.
 */
export const ParticleTitleModal = memo(function ParticleTitleModal({
  open,
  onClose,
  onConfirm,
  initialConfig,
}: ParticleTitleModalProps) {
  const [config, setConfig] = useState<ParticleTitleLayerConfig>(() => ({
    ...DEFAULT_PARTICLE_TITLE_LAYER_CONFIG,
    ...initialConfig,
  }));
  const [activeTab, setActiveTab] = useState<ModalTab>('text');
  const [previewFrame, setPreviewFrame] = useState<number>(36);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (open) {
      setConfig({
        ...DEFAULT_PARTICLE_TITLE_LAYER_CONFIG,
        ...initialConfig,
      });
      setPreviewFrame(Math.min(36, initialConfig?.durationFrames ?? DEFAULT_PARTICLE_TITLE_LAYER_CONFIG.durationFrames));
      setPreviewPlaying(false);
    }
  }, [open, initialConfig]);

  useEffect(() => {
    if (!open || !previewPlaying) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      if (now - last >= 1000 / 24) {
        last = now;
        setPreviewFrame((f) => (f + 1) % Math.max(24, config.durationFrames));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [open, previewPlaying, config.durationFrames]);

  const previewGraph = useMemo(() => create3DParticleTitleGraph(config), [config]);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = 480;
    const h = 270;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const transparent = new Uint8ClampedArray(w * h * 4);
    const out = executeVfxGraph(previewGraph, transparent, w, h, previewFrame, {
      localFrame: previewFrame,
      textContent: (config.text || 'LOOKOUT').trim() || 'LOOKOUT',
      useSelectiveCache: false,
    });
    const img = new ImageData(new Uint8ClampedArray(out), w, h);
    ctx.clearRect(0, 0, w, h);
    ctx.putImageData(img, 0, 0);
  }, [open, previewGraph, previewFrame, config.text]);

  if (!open) return null;

  const patch = (next: Partial<ParticleTitleLayerConfig>) => {
    setConfig((prev) => ({ ...prev, ...next }));
  };

  return (
    <div
      data-testid="particle-title-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[920px] max-h-[88vh] flex flex-col rounded-[8px] bg-[#14171B] border border-white/[0.1] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="h-10 px-3.5 border-b border-white/[0.07] bg-[#101215] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-[#C8A96E]" />
            <span className="text-[12px] font-medium text-[#F0F2F5]">Create 3D Particle Title Layer</span>
            <span className="text-[9.5px] font-mono text-[#7E8692] hidden sm:inline">
              Layered Extrusion · Particle Formation · Transparent Alpha
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#9AA2AE] hover:text-white hover:bg-white/[0.07] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[1.15fr_1fr] overflow-hidden">
          {/* Left: Live Engine Preview */}
          <div className="p-3.5 flex flex-col gap-2.5 border-b md:border-b-0 md:border-r border-white/[0.07] bg-[#0E1013] min-h-0">
            <div
              className="relative w-full aspect-video rounded-[6px] border border-white/[0.08] overflow-hidden flex items-center justify-center"
              style={{
                backgroundImage:
                  'linear-gradient(45deg, #171A1F 25%, transparent 25%), linear-gradient(-45deg, #171A1F 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #171A1F 75%), linear-gradient(-45deg, transparent 75%, #171A1F 75%)',
                backgroundSize: '18px 18px',
                backgroundPosition: '0 0, 0 9px, 9px -9px, -9px 0',
                backgroundColor: '#121519',
              }}
            >
              <canvas
                ref={canvasRef}
                data-testid="particle-title-preview-canvas"
                className="w-full h-full object-contain"
              />
              <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded-[3px] bg-black/65 border border-white/[0.08] text-[9px] font-mono text-[#CFD5DE] tabular-nums">
                F{previewFrame} / {config.durationFrames}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewPlaying((p) => !p)}
                className="h-7 px-2.5 rounded-[4px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[10px] text-[#ECEFF4] flex items-center gap-1 cursor-pointer shrink-0"
              >
                {previewPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                <span>{previewPlaying ? 'Pause' : 'Play'}</span>
              </button>
              <div className="flex-1 min-w-0">
                <input
                  type="range"
                  aria-label="Preview frame"
                  min={0}
                  max={Math.max(1, config.durationFrames - 1)}
                  value={previewFrame}
                  onChange={(e) => {
                    setPreviewPlaying(false);
                    setPreviewFrame(Number(e.target.value));
                  }}
                  className="w-full accent-[#C8A96E] cursor-pointer"
                />
              </div>
              <button
                type="button"
                title="Reset to defaults"
                onClick={() => setConfig({ ...DEFAULT_PARTICLE_TITLE_LAYER_CONFIG })}
                className="h-7 w-7 rounded-[4px] bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] flex items-center justify-center text-[#9AA2AE] hover:text-white cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>

            <p className="text-[10px] leading-relaxed text-[#7E8692]">
              Creates an independent transparent composition layer above the active timeline with a linked
              2-stage <span className="font-mono text-[#A8B0BC]">Particle → 3D Title</span> node graph.
              All settings stay live-editable in the Layer Inspector and Node Graph after creation.
            </p>
          </div>

          {/* Right: Configurator Tabs */}
          <div className="flex flex-col min-h-0 overflow-hidden bg-[#14171B]">
            <div className="px-3 pt-2.5 pb-1.5 border-b border-white/[0.06] shrink-0">
              <div className="grid grid-cols-4 gap-0.5 bg-[#0F1114] p-0.5 rounded-[5px] border border-white/[0.06]">
                {([
                  { id: 'text', label: 'Text' },
                  { id: 'particles', label: 'Particles' },
                  { id: 'appearance', label: 'Material' },
                  { id: 'animation', label: 'Motion' },
                ] as const).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`ptitle-tab-${tab.id}`}
                    onClick={() => setActiveTab(tab.id)}
                    className={`h-6 rounded-[4px] text-[10px] font-medium cursor-pointer transition-colors ${
                      activeTab === tab.id
                        ? 'bg-white/[0.12] text-[#F5F7FA]'
                        : 'text-[#8C94A0] hover:text-[#E6E9EE]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-2.5">
              {activeTab === 'text' && (
                <>
                  <label className="block space-y-1">
                    <span className="text-[10px] text-[#9AA2AE]">Title Text (max 48 chars)</span>
                    <input
                      type="text"
                      data-testid="ptitle-text-input"
                      maxLength={48}
                      value={config.text}
                      onChange={(e) => patch({ text: e.target.value })}
                      placeholder="Enter title..."
                      className="w-full h-8 px-2.5 rounded-[4px] bg-[#0F1114] border border-white/[0.1] text-[12px] text-[#F5F7FA] outline-none focus:border-[#C8A96E]/60"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[10px] text-[#9AA2AE]">Font Family</span>
                      <select
                        value={config.fontFamily}
                        onChange={(e) => patch({ fontFamily: e.target.value })}
                        className="w-full h-7 px-1.5 rounded-[4px] bg-[#1B1F24] border border-white/[0.08] text-[10.5px] text-[#E6E9EE] outline-none"
                      >
                        {FONT_FAMILIES.map((f) => (
                          <option key={f.value} value={f.value} className="bg-[#181B20]">
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10px] text-[#9AA2AE]">Quality</span>
                      <select
                        value={config.quality}
                        onChange={(e) => patch({ quality: e.target.value as ParticleTitleLayerConfig['quality'] })}
                        className="w-full h-7 px-1.5 rounded-[4px] bg-[#1B1F24] border border-white/[0.08] text-[10.5px] text-[#E6E9EE] outline-none"
                      >
                        <option value="draft" className="bg-[#181B20]">Draft (Fast)</option>
                        <option value="medium" className="bg-[#181B20]">Medium</option>
                        <option value="high" className="bg-[#181B20]">High (Dense)</option>
                      </select>
                    </label>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[10px] text-[#9AA2AE]">Alignment</span>
                    <div className="grid grid-cols-3 gap-1">
                      {(['left', 'center', 'right'] as const).map((a) => (
                        <button
                          key={a}
                          type="button"
                          onClick={() => patch({ align: a })}
                          className={`h-6 rounded-[4px] border text-[10px] capitalize cursor-pointer ${
                            config.align === a
                              ? 'bg-white/[0.12] border-[#C8A96E]/50 text-[#F5F7FA]'
                              : 'bg-white/[0.02] border-white/[0.07] text-[#9AA2AE] hover:text-white'
                          }`}
                        >
                          {a}
                        </button>
                      ))}
                    </div>
                  </div>

                  <PrecisionSlider
                    label="Font Weight"
                    value={config.fontWeight}
                    defaultValue={700}
                    min={300}
                    max={900}
                    step={100}
                    onChange={(v) => patch({ fontWeight: v })}
                  />
                  <PrecisionSlider
                    label="Font Size"
                    value={config.fontSize}
                    defaultValue={72}
                    min={24}
                    max={140}
                    step={1}
                    unit="px"
                    onChange={(v) => patch({ fontSize: v })}
                  />
                  <PrecisionSlider
                    label="Letter Spacing"
                    value={config.letterSpacing}
                    defaultValue={2}
                    min={-4}
                    max={20}
                    step={0.5}
                    precision={1}
                    unit="px"
                    onChange={(v) => patch({ letterSpacing: v })}
                  />
                  <PrecisionSlider
                    label="Extrusion Depth"
                    value={config.extrudeDepth}
                    defaultValue={0.1}
                    min={0.01}
                    max={0.45}
                    step={0.01}
                    precision={2}
                    onChange={(v) => patch({ extrudeDepth: v })}
                  />
                  <PrecisionSlider
                    label="Bevel Strength"
                    value={config.bevelStrength}
                    defaultValue={0.78}
                    min={0}
                    max={1}
                    step={0.02}
                    precision={2}
                    onChange={(v) => patch({ bevelStrength: v })}
                  />
                </>
              )}

              {activeTab === 'particles' && (
                <>
                  <label className="block space-y-1">
                    <span className="text-[10px] text-[#9AA2AE]">Distribution</span>
                    <div className="grid grid-cols-3 gap-1">
                      {DISTRIBUTION_OPTIONS.map((d) => (
                        <button
                          key={d.value}
                          type="button"
                          onClick={() => patch({ distribution: d.value })}
                          className={`h-6 rounded-[4px] border text-[10px] cursor-pointer ${
                            config.distribution === d.value
                              ? 'bg-white/[0.12] border-[#C8A96E]/50 text-[#F5F7FA]'
                              : 'bg-white/[0.02] border-white/[0.07] text-[#9AA2AE] hover:text-white'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </label>

                  <PrecisionSlider
                    label="Count"
                    value={config.count}
                    defaultValue={260}
                    min={40}
                    max={1200}
                    step={10}
                    onChange={(v) => patch({ count: Math.round(v) })}
                  />
                  <PrecisionSlider
                    label="Size"
                    value={config.sizeStart}
                    defaultValue={3.8}
                    min={0.5}
                    max={12}
                    step={0.1}
                    precision={1}
                    unit="px"
                    onChange={(v) => patch({ sizeStart: v })}
                  />
                  <PrecisionSlider
                    label="Size Variation"
                    value={config.sizeVariation}
                    defaultValue={0.25}
                    min={0}
                    max={1}
                    step={0.05}
                    precision={2}
                    onChange={(v) => patch({ sizeVariation: v })}
                  />
                  <PrecisionSlider
                    label="Start Hue"
                    value={config.hueStart}
                    defaultValue={28}
                    min={0}
                    max={360}
                    step={1}
                    unit="°"
                    onChange={(v) => patch({ hueStart: v })}
                  />
                  <PrecisionSlider
                    label="End Hue"
                    value={config.hueEnd}
                    defaultValue={205}
                    min={0}
                    max={360}
                    step={1}
                    unit="°"
                    onChange={(v) => patch({ hueEnd: v })}
                  />
                  <PrecisionSlider
                    label="Color Variation"
                    value={config.colorVariation}
                    defaultValue={0.1}
                    min={0}
                    max={1}
                    step={0.05}
                    precision={2}
                    onChange={(v) => patch({ colorVariation: v })}
                  />
                  <PrecisionSlider
                    label="Opacity"
                    value={Math.round(config.particleOpacity * 100)}
                    defaultValue={95}
                    min={0}
                    max={100}
                    step={1}
                    unit="%"
                    onChange={(v) => patch({ particleOpacity: v / 100 })}
                  />
                  <PrecisionSlider
                    label="Velocity"
                    value={config.velocity}
                    defaultValue={1.55}
                    min={0}
                    max={4}
                    step={0.05}
                    precision={2}
                    onChange={(v) => patch({ velocity: v })}
                  />
                  <PrecisionSlider
                    label="Turbulence"
                    value={config.turbulence}
                    defaultValue={0.38}
                    min={0}
                    max={2}
                    step={0.02}
                    precision={2}
                    onChange={(v) => patch({ turbulence: v })}
                  />
                  <PrecisionSlider
                    label="Vortex"
                    value={config.vortexStrength}
                    defaultValue={0.42}
                    min={-2}
                    max={2}
                    step={0.02}
                    precision={2}
                    onChange={(v) => patch({ vortexStrength: v })}
                  />
                  <PrecisionSlider
                    label="Gravity"
                    value={config.gravity}
                    defaultValue={0.12}
                    min={-1.5}
                    max={1.5}
                    step={0.02}
                    precision={2}
                    onChange={(v) => patch({ gravity: v })}
                  />
                  <PrecisionSlider
                    label="Wind X"
                    value={config.windX}
                    defaultValue={0.04}
                    min={-1.5}
                    max={1.5}
                    step={0.02}
                    precision={2}
                    onChange={(v) => patch({ windX: v })}
                  />
                  <PrecisionSlider
                    label="Attract"
                    value={config.attractStrength}
                    defaultValue={0}
                    min={0}
                    max={2}
                    step={0.05}
                    precision={2}
                    onChange={(v) => patch({ attractStrength: v })}
                  />
                  <PrecisionSlider
                    label="Repel"
                    value={config.repelStrength}
                    defaultValue={0}
                    min={0}
                    max={2}
                    step={0.05}
                    precision={2}
                    onChange={(v) => patch({ repelStrength: v })}
                  />
                  <PrecisionSlider
                    label="Trail Steps"
                    value={config.trailSteps}
                    defaultValue={4}
                    min={0}
                    max={12}
                    step={1}
                    onChange={(v) => patch({ trailSteps: Math.round(v) })}
                  />
                </>
              )}

              {activeTab === 'appearance' && (
                <>
                  <div className="space-y-1">
                    <span className="text-[10px] text-[#9AA2AE]">Material Preset</span>
                    <div className="grid grid-cols-4 gap-1">
                      {MATERIAL_OPTIONS.map((m) => (
                        <button
                          key={m.value}
                          type="button"
                          onClick={() => patch({ material: m.value })}
                          className={`h-6 rounded-[4px] border text-[10px] cursor-pointer ${
                            config.material === m.value
                              ? 'bg-white/[0.12] border-[#C8A96E]/50 text-[#F5F7FA]'
                              : 'bg-white/[0.02] border-white/[0.07] text-[#9AA2AE] hover:text-white'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[10px] text-[#9AA2AE]">Custom Tint Color</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        aria-label="Custom title tint color"
                        value={config.customColorHex || '#d8b46e'}
                        onChange={(e) => patch({ customColorHex: e.target.value })}
                        className="w-7 h-6 rounded border border-white/[0.12] bg-transparent cursor-pointer"
                      />
                      {config.customColorHex && (
                        <button
                          type="button"
                          onClick={() => patch({ customColorHex: undefined })}
                          className="h-6 px-1.5 rounded-[4px] bg-white/[0.05] hover:bg-white/[0.1] text-[9.5px] text-[#CFD5DE] cursor-pointer"
                        >
                          Use Hue
                        </button>
                      )}
                    </div>
                  </div>

                  <PrecisionSlider
                    label="Base Hue"
                    value={config.baseHue}
                    defaultValue={205}
                    min={0}
                    max={360}
                    step={1}
                    unit="°"
                    onChange={(v) => patch({ baseHue: v })}
                  />
                  <PrecisionSlider
                    label="Metallic"
                    value={config.metallic}
                    defaultValue={0.9}
                    min={0}
                    max={1}
                    step={0.02}
                    precision={2}
                    onChange={(v) => patch({ metallic: v })}
                  />
                  <PrecisionSlider
                    label="Roughness"
                    value={config.roughness}
                    defaultValue={0.2}
                    min={0.02}
                    max={1}
                    step={0.02}
                    precision={2}
                    onChange={(v) => patch({ roughness: v })}
                  />
                  <PrecisionSlider
                    label="Emission"
                    value={config.emission}
                    defaultValue={0.28}
                    min={0}
                    max={2}
                    step={0.02}
                    precision={2}
                    onChange={(v) => patch({ emission: v })}
                  />
                  <PrecisionSlider
                    label="Glow Intensity"
                    value={config.glowIntensity}
                    defaultValue={0.38}
                    min={0}
                    max={2}
                    step={0.02}
                    precision={2}
                    onChange={(v) => patch({ glowIntensity: v })}
                  />
                  <PrecisionSlider
                    label="Cast Shadow"
                    value={config.shadowStrength}
                    defaultValue={0.65}
                    min={0}
                    max={1}
                    step={0.02}
                    precision={2}
                    onChange={(v) => patch({ shadowStrength: v })}
                  />

                  <div className="space-y-1">
                    <span className="text-[10px] text-[#9AA2AE]">Camera Projection</span>
                    <div className="grid grid-cols-2 gap-1">
                      {[
                        { value: 0, label: 'Perspective' },
                        { value: 1, label: 'Orthographic' },
                      ].map((p) => (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => patch({ projection: p.value })}
                          className={`h-6 rounded-[4px] border text-[10px] cursor-pointer ${
                            config.projection === p.value
                              ? 'bg-white/[0.12] border-[#C8A96E]/50 text-[#F5F7FA]'
                              : 'bg-white/[0.02] border-white/[0.07] text-[#9AA2AE] hover:text-white'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {activeTab === 'animation' && (
                <>
                  <div className="space-y-1">
                    <span className="text-[10px] text-[#9AA2AE]">Formation Mode</span>
                    <div className="grid grid-cols-2 gap-1">
                      {MODE_OPTIONS.map((m) => (
                        <button
                          key={m.value}
                          type="button"
                          onClick={() => patch({ mode: m.value })}
                          className={`h-6 rounded-[4px] border text-[10px] cursor-pointer ${
                            config.mode === m.value
                              ? 'bg-white/[0.12] border-[#C8A96E]/50 text-[#F5F7FA]'
                              : 'bg-white/[0.02] border-white/[0.07] text-[#9AA2AE] hover:text-white'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <PrecisionSlider
                    label="Duration"
                    value={config.durationFrames}
                    defaultValue={120}
                    min={24}
                    max={600}
                    step={1}
                    unit="f"
                    onChange={(v) => patch({ durationFrames: Math.round(v) })}
                  />
                  <PrecisionSlider
                    label="Form Start"
                    value={config.formationStartFrame}
                    defaultValue={8}
                    min={0}
                    max={240}
                    step={1}
                    unit="f"
                    onChange={(v) => patch({ formationStartFrame: Math.round(v) })}
                  />
                  <PrecisionSlider
                    label="Form End"
                    value={config.formationEndFrame}
                    defaultValue={44}
                    min={4}
                    max={300}
                    step={1}
                    unit="f"
                    onChange={(v) => patch({ formationEndFrame: Math.round(v) })}
                  />
                  <PrecisionSlider
                    label="Camera Yaw"
                    value={config.cameraYawDeg}
                    defaultValue={-12}
                    min={-65}
                    max={65}
                    step={1}
                    unit="°"
                    onChange={(v) => patch({ cameraYawDeg: v })}
                  />
                  <PrecisionSlider
                    label="Camera Pitch"
                    value={config.cameraPitchDeg}
                    defaultValue={6}
                    min={-40}
                    max={40}
                    step={1}
                    unit="°"
                    onChange={(v) => patch({ cameraPitchDeg: v })}
                  />
                  <PrecisionSlider
                    label="Camera Zoom"
                    value={config.cameraZoom}
                    defaultValue={1}
                    min={0.4}
                    max={2.4}
                    step={0.05}
                    precision={2}
                    onChange={(v) => patch({ cameraZoom: v })}
                  />
                  <PrecisionSlider
                    label="Orbit Speed"
                    value={config.cameraOrbitSpeed}
                    defaultValue={0.45}
                    min={-2}
                    max={2}
                    step={0.05}
                    precision={2}
                    onChange={(v) => patch({ cameraOrbitSpeed: v })}
                  />
                </>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="h-11 px-3.5 border-t border-white/[0.07] bg-[#101215] flex items-center justify-between shrink-0">
          <span className="text-[10px] font-mono text-[#7E8692]">
            {config.text.trim() || 'LOOKOUT'} · {config.count} particles · {config.durationFrames}f
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-7 px-3 rounded-[4px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[10.5px] text-[#CFD5DE] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="ptitle-confirm-btn"
              onClick={() => onConfirm({ ...config, text: (config.text || 'LOOKOUT').trim() || 'LOOKOUT' })}
              className="h-7 px-3.5 rounded-[4px] bg-[#C8A96E] hover:bg-[#D4B77E] text-[#111316] text-[10.5px] font-semibold cursor-pointer"
            >
              Create 3D Particle Title Layer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
