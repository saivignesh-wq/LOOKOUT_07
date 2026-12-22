import { useMemo, useState } from 'react';
import { AlertTriangle, BookmarkPlus, Film, RotateCw, X } from 'lucide-react';
import {
  BUILTIN_SEQUENCE_PRESETS,
  FPS_PRESETS,
  RESOLUTION_PRESETS,
  computeDimensionsForAspect,
  loadCustomSequencePresets,
  resolveRationalFps,
  saveCustomSequencePreset,
  type SequencePreset,
} from '../engine/sequenceConfig';
import type { AspectPresetId, CanvasConfig } from '../engine/types';

export interface SequenceSettingsPayload {
  sequenceName: string;
  patch: Partial<CanvasConfig>;
  videoTrackCount: number;
  audioTrackCount: number;
}

interface SequenceSettingsModalProps {
  mode: 'create' | 'edit';
  initialCanvas: CanvasConfig;
  initialSequenceName?: string;
  clipCount: number;
  onApply: (payload: SequenceSettingsPayload) => void;
  onClose: () => void;
}

const ASPECT_CHOICES: AspectPresetId[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:5',
  '3:2',
  '2.39:1',
  '2.35:1',
  '1.85:1',
  '21:9',
  '4:3',
  'custom',
];

const COLOR_SPACES = ['Rec.709', 'Rec.2020', 'P3-D65', 'ACEScg', 'DaVinci Wide Gamut', 'sRGB'];
const PRIMARIES = ['Rec.709', 'P3-D65', 'Rec.2020', 'AP1 (ACEScg)', 'sRGB'];
const TRANSFERS = ['Gamma 2.4', 'Gamma 2.2', 'sRGB', 'PQ (ST 2084)', 'HLG', 'Linear'];
const MATRICES = ['Rec.709', 'Rec.2020 NC', 'Rec.601', 'Identity'];

export function SequenceSettingsModal({
  mode,
  initialCanvas,
  initialSequenceName,
  clipCount,
  onApply,
  onClose,
}: SequenceSettingsModalProps) {
  const [customPresets, setCustomPresets] = useState<SequencePreset[]>(() => loadCustomSequencePresets());
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [presetNameInput, setPresetNameInput] = useState('');

  const [sequenceName, setSequenceName] = useState(
    initialSequenceName || (mode === 'create' ? 'Sequence 02' : 'Active Sequence')
  );
  const [width, setWidth] = useState(initialCanvas.width);
  const [height, setHeight] = useState(initialCanvas.height);
  const [aspectPreset, setAspectPreset] = useState<AspectPresetId>(initialCanvas.aspectPreset);
  const [fps, setFps] = useState(initialCanvas.fps);
  const [customFpsText, setCustomFpsText] = useState(String(initialCanvas.fps));
  const [audioSampleRate, setAudioSampleRate] = useState<44100 | 48000 | 96000>(
    initialCanvas.audioSampleRate ?? 48000
  );
  const [pixelAspectRatio, setPixelAspectRatio] = useState(initialCanvas.pixelAspectRatio ?? 1);
  const [workingColorSpace, setWorkingColorSpace] = useState(initialCanvas.workingColorSpace ?? 'Rec.709');
  const [colorPrimaries, setColorPrimaries] = useState(initialCanvas.colorPrimaries ?? 'Rec.709');
  const [transferCharacteristics, setTransferCharacteristics] = useState(
    initialCanvas.transferCharacteristics ?? 'Gamma 2.4'
  );
  const [colorMatrix, setColorMatrix] = useState(initialCanvas.colorMatrix ?? 'Rec.709');
  const [bitDepth, setBitDepth] = useState<8 | 10 | 12 | 16 | 32>(initialCanvas.bitDepth ?? 10);
  const [hdrEnabled, setHdrEnabled] = useState(Boolean(initialCanvas.hdrEnabled));
  const [previewScale, setPreviewScale] = useState<1 | 0.5 | 0.25>(initialCanvas.previewScale);
  const [videoTrackCount, setVideoTrackCount] = useState(3);
  const [audioTrackCount, setAudioTrackCount] = useState(2);

  const allPresets = useMemo(
    () => [...customPresets, ...BUILTIN_SEQUENCE_PRESETS],
    [customPresets]
  );

  const rationalFps = useMemo(() => resolveRationalFps(fps), [fps]);
  const fpsChanged = Math.abs(fps - initialCanvas.fps) > 0.005;
  const resolutionChanged = width !== initialCanvas.width || height !== initialCanvas.height;

  const applyPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const p = allPresets.find((x) => x.id === presetId);
    if (!p) return;
    setWidth(p.width);
    setHeight(p.height);
    setAspectPreset(p.aspectPreset);
    setFps(p.fps);
    setCustomFpsText(String(p.fps));
    setAudioSampleRate(p.audioSampleRate);
    setPixelAspectRatio(p.pixelAspectRatio);
    setWorkingColorSpace(p.workingColorSpace);
    setColorPrimaries(p.colorPrimaries);
    setTransferCharacteristics(p.transferCharacteristics);
    setColorMatrix(p.colorMatrix);
    setBitDepth(p.bitDepth);
    setHdrEnabled(p.hdrEnabled);
    setPreviewScale(p.previewScale);
    setVideoTrackCount(p.videoTrackCount);
    setAudioTrackCount(p.audioTrackCount);
  };

  const handleAspectSelect = (next: AspectPresetId) => {
    setAspectPreset(next);
    if (next !== 'custom') {
      const dims = computeDimensionsForAspect(width, height, next);
      setWidth(dims.width);
      setHeight(dims.height);
    }
  };

  const handleFlip = () => {
    setWidth(height);
    setHeight(width);
    setAspectPreset('custom');
  };

  const handleSavePreset = () => {
    const cleanName = presetNameInput.trim() || `${width}×${height} · ${fps}fps`;
    const nextPreset: SequencePreset = {
      id: `custom-${Date.now().toString(36)}`,
      name: cleanName,
      width,
      height,
      aspectPreset,
      fps,
      rationalFps,
      audioSampleRate,
      pixelAspectRatio,
      colorPrimaries,
      transferCharacteristics,
      colorMatrix,
      workingColorSpace,
      bitDepth,
      hdrEnabled,
      previewScale,
      videoTrackCount,
      audioTrackCount,
    };
    const updated = saveCustomSequencePreset(nextPreset);
    setCustomPresets(updated);
    setSelectedPresetId(nextPreset.id);
    setPresetNameInput('');
  };

  const handleSubmit = () => {
    const safeW = Math.max(128, Math.min(7680, Math.round(width / 2) * 2));
    const safeH = Math.max(128, Math.min(4320, Math.round(height / 2) * 2));
    const safeFps = Math.max(1, Math.min(240, fps));
    onApply({
      sequenceName: sequenceName.trim() || (mode === 'create' ? 'Sequence' : 'Active Sequence'),
      videoTrackCount,
      audioTrackCount,
      patch: {
        width: safeW,
        height: safeH,
        aspectPreset,
        fps: safeFps,
        rationalFps: resolveRationalFps(safeFps),
        audioSampleRate,
        pixelAspectRatio,
        workingColorSpace,
        colorPrimaries,
        transferCharacteristics,
        colorMatrix,
        bitDepth,
        hdrEnabled,
        previewScale,
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-[#16191E] border border-[#2D333C] rounded-md shadow-2xl text-[#E5E7EB] flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2A3038] bg-[#1B1F25]">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-[#C4CCD4]" />
            <h2 className="text-sm font-semibold tracking-tight text-[#F0F2F5]">
              {mode === 'create' ? 'New Sequence Settings' : 'Sequence Settings'}
            </h2>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#111316] border border-[#2F353F] text-[#9BA3AE]">
              {width}×{height} · {rationalFps.numerator}/{rationalFps.denominator}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sequence settings"
            className="w-7 h-7 rounded flex items-center justify-center text-[#9BA3AE] hover:text-[#F0F2F5] hover:bg-[#272C34] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 overflow-y-auto text-xs">
          {/* Name + Preset Loader */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-[#8C949F]">Sequence Name</span>
              <input
                type="text"
                value={sequenceName}
                onChange={(e) => setSequenceName(e.target.value)}
                className="w-full h-8 px-2.5 rounded bg-[#101216] border border-[#2F353F] focus:border-[#8298B0] outline-none text-[#F0F2F5]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-[#8C949F]">Load Preset</span>
              <select
                value={selectedPresetId}
                onChange={(e) => applyPreset(e.target.value)}
                className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] focus:border-[#8298B0] outline-none text-[#F0F2F5]"
              >
                <option value="">Choose a preset…</option>
                {customPresets.length > 0 && (
                  <optgroup label="Saved Presets">
                    {customPresets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Built-in Presets">
                  {BUILTIN_SEQUENCE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
          </div>

          {/* Migration Warning */}
          {mode === 'edit' && clipCount > 0 && (fpsChanged || resolutionChanged) && (
            <div className="flex items-start gap-2.5 p-2.5 rounded bg-[#231F16] border border-[#5B4724] text-[#F1C978] text-[11px]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D9A441]" />
              <div className="space-y-0.5">
                <div className="font-medium">
                  Existing timeline contains {clipCount} clip{clipCount === 1 ? '' : 's'}
                </div>
                <p className="text-[#D9C08C]">
                  {fpsChanged &&
                    `Frame rate will migrate using exact rational timebase arithmetic (${initialCanvas.fps} → ${fps} fps), rescaling clips, source In/Out, keyframes, transitions, markers, and playhead. `}
                  {resolutionChanged &&
                    `Resolution will change (${initialCanvas.width}×${initialCanvas.height} → ${width}×${height}); verify framing on transformed layers.`}
                </p>
              </div>
            </div>
          )}

          {/* Resolution & Aspect */}
          <div className="space-y-2 pt-2 border-t border-[#262B33]">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wider text-[#8C949F]">Frame Geometry</span>
              <button
                type="button"
                onClick={handleFlip}
                className="h-6 px-2 rounded bg-[#1B1F25] border border-[#2F353F] hover:border-[#8298B0] text-[10px] flex items-center gap-1 cursor-pointer"
              >
                <RotateCw className="w-3 h-3" />
                Swap W/H
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[10px] text-[#9BA3AE]">Resolution Preset</span>
                <select
                  value={
                    RESOLUTION_PRESETS.find((r) => r.width === width && r.height === height)?.id ?? ''
                  }
                  onChange={(e) => {
                    const found = RESOLUTION_PRESETS.find((r) => r.id === e.target.value);
                    if (found) {
                      setWidth(found.width);
                      setHeight(found.height);
                    }
                  }}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] text-[#F0F2F5]"
                >
                  <option value="">Custom ({width}×{height})</option>
                  {RESOLUTION_PRESETS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-[#9BA3AE]">Width (px)</span>
                <input
                  type="number"
                  min={128}
                  max={7680}
                  step={2}
                  value={width}
                  onChange={(e) => {
                    setWidth(Number(e.target.value));
                    setAspectPreset('custom');
                  }}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] font-mono tabular-nums text-[#F0F2F5]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-[#9BA3AE]">Height (px)</span>
                <input
                  type="number"
                  min={128}
                  max={4320}
                  step={2}
                  value={height}
                  onChange={(e) => {
                    setHeight(Number(e.target.value));
                    setAspectPreset('custom');
                  }}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] font-mono tabular-nums text-[#F0F2F5]"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-1 pt-1">
              {ASPECT_CHOICES.map((ap) => (
                <button
                  key={ap}
                  type="button"
                  onClick={() => handleAspectSelect(ap)}
                  className={`h-6 px-2 rounded text-[10px] font-mono border cursor-pointer ${
                    aspectPreset === ap
                      ? 'bg-[#2C3440] border-[#8298B0] text-[#F0F2F5] font-semibold'
                      : 'bg-[#101216] border-[#2A3038] text-[#9BA3AE] hover:text-[#F0F2F5]'
                  }`}
                >
                  {ap === 'custom' ? 'Custom' : ap}
                </button>
              ))}
            </div>
          </div>

          {/* Timebase & Audio */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[#262B33]">
            <label className="space-y-1 sm:col-span-2">
              <span className="text-[10px] text-[#9BA3AE]">Timebase (Rational FPS)</span>
              <select
                value={FPS_PRESETS.find((p) => Math.abs(p.value - fps) < 0.01)?.value ?? 'custom'}
                onChange={(e) => {
                  if (e.target.value === 'custom') return;
                  const next = Number(e.target.value);
                  setFps(next);
                  setCustomFpsText(String(next));
                }}
                className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] font-mono text-[#F0F2F5]"
              >
                {FPS_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
                <option value="custom">Custom ({fps} fps)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#9BA3AE]">Custom FPS</span>
              <input
                type="number"
                min={1}
                max={240}
                step="0.001"
                value={customFpsText}
                onChange={(e) => {
                  setCustomFpsText(e.target.value);
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n >= 1 && n <= 240) setFps(n);
                }}
                className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] font-mono tabular-nums text-[#F0F2F5]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#9BA3AE]">Audio Sample Rate</span>
              <select
                value={audioSampleRate}
                onChange={(e) => setAudioSampleRate(Number(e.target.value) as 44100 | 48000 | 96000)}
                className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] font-mono text-[#F0F2F5]"
              >
                <option value={44100}>44.1 kHz</option>
                <option value={48000}>48 kHz</option>
                <option value={96000}>96 kHz</option>
              </select>
            </label>
          </div>

          {/* Color & Bit Depth */}
          <div className="space-y-2 pt-2 border-t border-[#262B33]">
            <span className="text-[10px] uppercase tracking-wider text-[#8C949F]">Colour & Pipeline</span>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <label className="space-y-1">
                <span className="text-[10px] text-[#9BA3AE]">Working Colour Space</span>
                <select
                  value={workingColorSpace}
                  onChange={(e) => setWorkingColorSpace(e.target.value)}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] text-[#F0F2F5]"
                >
                  {COLOR_SPACES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-[#9BA3AE]">Primaries</span>
                <select
                  value={colorPrimaries}
                  onChange={(e) => setColorPrimaries(e.target.value)}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] text-[#F0F2F5]"
                >
                  {PRIMARIES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-[#9BA3AE]">Transfer</span>
                <select
                  value={transferCharacteristics}
                  onChange={(e) => setTransferCharacteristics(e.target.value)}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] text-[#F0F2F5]"
                >
                  {TRANSFERS.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-[#9BA3AE]">Matrix</span>
                <select
                  value={colorMatrix}
                  onChange={(e) => setColorMatrix(e.target.value)}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] text-[#F0F2F5]"
                >
                  {MATRICES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-[#9BA3AE]">Bit Depth</span>
                <select
                  value={bitDepth}
                  onChange={(e) => setBitDepth(Number(e.target.value) as 8 | 10 | 12 | 16 | 32)}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] font-mono text-[#F0F2F5]"
                >
                  <option value={8}>8-bit</option>
                  <option value={10}>10-bit</option>
                  <option value={12}>12-bit</option>
                  <option value={16}>16-bit Half Float</option>
                  <option value={32}>32-bit Float</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-[#9BA3AE]">Preview Scale</span>
                <select
                  value={previewScale}
                  onChange={(e) => setPreviewScale(Number(e.target.value) as 1 | 0.5 | 0.25)}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] font-mono text-[#F0F2F5]"
                >
                  <option value={1}>Full (1/1)</option>
                  <option value={0.5}>Half (1/2)</option>
                  <option value={0.25}>Quarter (1/4)</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hdrEnabled}
                  onChange={(e) => setHdrEnabled(e.target.checked)}
                  className="accent-[#8298B0]"
                />
                <span className="text-[11px] text-[#D0D5DC]">Enable HDR Pipeline</span>
              </label>
              <label className="flex items-center gap-2">
                <span className="text-[10px] text-[#9BA3AE]">PAR</span>
                <input
                  type="number"
                  min={0.5}
                  max={2.5}
                  step={0.01}
                  value={pixelAspectRatio}
                  onChange={(e) => setPixelAspectRatio(Math.max(0.5, Number(e.target.value) || 1))}
                  className="w-16 h-6 px-1.5 rounded bg-[#101216] border border-[#2F353F] font-mono text-[11px] text-[#F0F2F5]"
                />
              </label>
            </div>
          </div>

          {/* Default Tracks (create mode) */}
          {mode === 'create' && (
            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-[#262B33]">
              <label className="space-y-1">
                <span className="text-[10px] text-[#9BA3AE]">Video Tracks</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={videoTrackCount}
                  onChange={(e) => setVideoTrackCount(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] font-mono text-[#F0F2F5]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-[#9BA3AE]">Audio Tracks</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={audioTrackCount}
                  onChange={(e) => setAudioTrackCount(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                  className="w-full h-8 px-2 rounded bg-[#101216] border border-[#2F353F] font-mono text-[#F0F2F5]"
                />
              </label>
            </div>
          )}

          {/* Save Preset */}
          <div className="flex items-center gap-2 pt-2 border-t border-[#262B33]">
            <input
              type="text"
              placeholder="Save current configuration as preset…"
              value={presetNameInput}
              onChange={(e) => setPresetNameInput(e.target.value)}
              className="flex-1 h-7 px-2.5 rounded bg-[#101216] border border-[#2F353F] text-[11px] text-[#F0F2F5] placeholder:text-[#666E78]"
            />
            <button
              type="button"
              onClick={handleSavePreset}
              className="h-7 px-2.5 rounded bg-[#1B1F25] border border-[#2F353F] hover:border-[#8298B0] text-[11px] flex items-center gap-1.5 cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              Save Preset
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[#2A3038] bg-[#1B1F25]">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded bg-[#14171C] border border-[#2F353F] hover:border-[#4B5563] text-xs text-[#C4CCD4] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="h-8 px-4 rounded bg-[#323B48] border border-[#8298B0] hover:bg-[#3B4656] text-xs font-semibold text-[#F0F2F5] cursor-pointer"
          >
            {mode === 'create' ? 'Create Sequence' : 'Apply Settings'}
          </button>
        </div>
      </div>
    </div>
  );
}
