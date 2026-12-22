import { memo, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Diamond,
  Edit3,
  Pipette,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import {
  BUILTIN_TYPOGRAPHY_PRESETS,
  createDefaultTextConfig,
  FONT_STYLE_VARIANTS,
  getFullFontLibrary,
  hexToRgb,
  hslToRgb,
  importCustomFontFile,
  loadUserTypographyPresets,
  normalizeHex,
  rgbToHex,
  rgbToHsl,
  saveUserTypographyPresets,
  shadowOffsetToPolar,
  shadowPolarToOffset,
} from '../engine/textEngine';
import type {
  BlendMode,
  Clip,
  KeyframeableProperty,
  TextAnimUnit,
  TextAnimationPreset,
  TextCharAnimation,
  TextConfig,
  TypographyPreset,
} from '../engine/types';
import {
  CompactSegmented,
  PrecisionSlider,
  RotaryKnob,
  ScrubNumberField,
  TactileToggle,
} from './PrecisionControl';

interface TextInspectorPanelProps {
  clip: Clip | null;
  allClips?: Clip[];
  localFrame: number;
  onUpdateClip: (clipId: string, updater: (clip: Clip) => Clip) => void;
  onCreateTextClip?: (name: string, textConfig: TextConfig) => void;
  onSelectClip?: (clipId: string) => void;
  onToggleKeyframe?: (prop: KeyframeableProperty, value: number) => void;
  hasKeyframeAtPlayhead?: (prop: KeyframeableProperty) => boolean;
  editingTextOnCanvas?: boolean;
  onToggleEditTextOnCanvas?: (active?: boolean) => void;
  alignmentSection?: React.ReactNode;
}

const TEXT_BLEND_MODES: BlendMode[] = [
  'normal',
  'screen',
  'multiply',
  'overlay',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
  'additive',
];

const ANIMATION_PRESETS: { id: TextAnimationPreset; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade-rise', label: 'Fade Rise' },
  { id: 'tracking-reveal', label: 'Tracking Reveal' },
  { id: 'slide-in', label: 'Slide In' },
  { id: 'typewriter', label: 'Typewriter' },
  { id: 'blur-reveal', label: 'Blur Reveal' },
  { id: 'scale-pop', label: 'Scale Pop' },
  { id: 'motion-path', label: 'Motion Path' },
  { id: 'rotate-3d', label: '3D Rotate In' },
];

const CHAR_ANIMATIONS: { id: TextCharAnimation; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade-stagger', label: 'Fade Stagger' },
  { id: 'rise-stagger', label: 'Rise Stagger' },
  { id: 'scale-pop', label: 'Scale Pop' },
  { id: 'blur-stagger', label: 'Blur Stagger' },
  { id: 'rotate-3d-stagger', label: '3D Flip Stagger' },
];

function SectionCard({
  title,
  defaultOpen = true,
  rightSlot,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-xl bg-[#101319] border border-[#303740] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-2.5 py-2 flex items-center justify-between text-left hover:bg-[#20252B] transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[#E8ECF4]">
          {open ? (
            <ChevronDown className="w-3 h-3 text-[#7E8796]" />
          ) : (
            <ChevronRight className="w-3 h-3 text-[#7E8796]" />
          )}
          <span>{title}</span>
        </span>
        {rightSlot}
      </button>
      {open && <div className="px-2.5 pb-2.5 pt-1 border-t border-[#303740] space-y-2.5">{children}</div>}
    </div>
  );
}

/**
 * Professional Colour Picker with native swatch, HEX / RGB / HSL inputs, and EyeDropper support.
 */
function TypographyColorPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  const [mode, setMode] = useState<'hex' | 'rgb' | 'hsl'>('hex');
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const norm = normalizeHex(value, '#F4F6FA');
  const rgb = hexToRgb(norm);
  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
  const supportsEyeDropper =
    typeof window !== 'undefined' && typeof (window as unknown as { EyeDropper?: unknown }).EyeDropper === 'function';

  const pickWithEyeDropper = async () => {
    try {
      const EyeDropperCtor = (
        window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }
      ).EyeDropper;
      if (!EyeDropperCtor) return;
      const dropper = new EyeDropperCtor();
      const result = await dropper.open();
      if (result?.sRGBHex) {
        onChange(normalizeHex(result.sRGBHex, norm));
      }
    } catch {
      // User cancelled eyedropper
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-[#AAB1BA]">{label}</span>
        <div className="flex items-center gap-1">
          {(['hex', 'rgb', 'hsl'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`h-5 px-1.5 rounded text-[9px] font-mono uppercase cursor-pointer transition-colors ${
                mode === m
                  ? 'bg-[#8298B0]/30 text-white border border-white/35'
                  : 'text-[#7A8392] hover:text-[#E5E9F0] border border-transparent'
              }`}
            >
              {m}
            </button>
          ))}
          {supportsEyeDropper && (
            <button
              type="button"
              onClick={pickWithEyeDropper}
              title="Sample colour from screen with Eyedropper"
              aria-label="Sample colour with eyedropper"
              className="w-5 h-5 rounded bg-[#181C24] border border-[#303740] hover:border-[#8298B0] text-[#B4BDCB] hover:text-white flex items-center justify-center cursor-pointer"
            >
              <Pipette className="w-2.5 h-2.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <label className="relative w-7 h-7 rounded-lg overflow-hidden border border-white/20 shrink-0 cursor-pointer">
          <input
            type="color"
            aria-label={`${label} colour swatch`}
            value={norm}
            onChange={(e) => onChange(normalizeHex(e.target.value, norm))}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
          <span className="block w-full h-full" style={{ backgroundColor: norm }} />
        </label>

        {mode === 'hex' && (
          <input
            type="text"
            aria-label={`${label} HEX value`}
            value={hexDraft !== null ? hexDraft : norm}
            onFocus={(e) => {
              setHexDraft(norm);
              e.currentTarget.select();
            }}
            onChange={(e) => setHexDraft(e.target.value)}
            onBlur={() => {
              if (hexDraft !== null) {
                onChange(normalizeHex(hexDraft, norm));
                setHexDraft(null);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (hexDraft !== null) onChange(normalizeHex(hexDraft, norm));
                setHexDraft(null);
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                setHexDraft(null);
                e.currentTarget.blur();
              }
            }}
            className="flex-1 h-7 px-2 rounded-lg bg-[#1B1F25] border border-[#303740] font-mono text-[11px] uppercase text-[#F0F2F5] focus:outline-none focus:border-white/50"
          />
        )}

        {mode === 'rgb' && (
          <div className="flex-1 grid grid-cols-3 gap-1">
            {(
              [
                ['R', rgb.r, (v: number) => onChange(rgbToHex(v, rgb.g, rgb.b))],
                ['G', rgb.g, (v: number) => onChange(rgbToHex(rgb.r, v, rgb.b))],
                ['B', rgb.b, (v: number) => onChange(rgbToHex(rgb.r, rgb.g, v))],
              ] as [string, number, (v: number) => void][]
            ).map(([ch, val, setter]) => (
              <label key={ch} className="h-7 px-1.5 rounded-lg bg-[#1B1F25] border border-[#303740] flex items-center gap-1">
                <span className="text-[9px] font-mono text-[#6F7887]">{ch}</span>
                <input
                  type="number"
                  min={0}
                  max={255}
                  value={val}
                  onChange={(e) => setter(Number(e.target.value) || 0)}
                  className="w-full min-w-0 bg-transparent text-[10.5px] font-mono tabular-nums text-[#F0F2F5] focus:outline-none"
                />
              </label>
            ))}
          </div>
        )}

        {mode === 'hsl' && (
          <div className="flex-1 grid grid-cols-3 gap-1">
            {(
              [
                ['H', hsl.h, 360, (v: number) => {
                  const next = hslToRgb(v, hsl.s, hsl.l);
                  onChange(rgbToHex(next.r, next.g, next.b));
                }],
                ['S', hsl.s, 100, (v: number) => {
                  const next = hslToRgb(hsl.h, v, hsl.l);
                  onChange(rgbToHex(next.r, next.g, next.b));
                }],
                ['L', hsl.l, 100, (v: number) => {
                  const next = hslToRgb(hsl.h, hsl.s, v);
                  onChange(rgbToHex(next.r, next.g, next.b));
                }],
              ] as [string, number, number, (v: number) => void][]
            ).map(([ch, val, maxVal, setter]) => (
              <label key={ch} className="h-7 px-1.5 rounded-lg bg-[#1B1F25] border border-[#303740] flex items-center gap-1">
                <span className="text-[9px] font-mono text-[#6F7887]">{ch}</span>
                <input
                  type="number"
                  min={0}
                  max={maxVal}
                  value={val}
                  onChange={(e) => setter(Number(e.target.value) || 0)}
                  className="w-full min-w-0 bg-transparent text-[10.5px] font-mono tabular-nums text-[#F0F2F5] focus:outline-none"
                />
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export const TextInspectorPanel = memo(function TextInspectorPanel({
  clip,
  allClips = [],
  localFrame,
  onUpdateClip,
  onCreateTextClip,
  onSelectClip,
  onToggleKeyframe,
  hasKeyframeAtPlayhead,
  editingTextOnCanvas = false,
  onToggleEditTextOnCanvas,
  alignmentSection,
}: TextInspectorPanelProps) {
  const [fontQuery, setFontQuery] = useState('');
  const [fontPickerOpen, setFontPickerOpen] = useState(false);
  const [fontLibraryVersion, setFontLibraryVersion] = useState(0);
  const [userPresets, setUserPresets] = useState<TypographyPreset[]>(() => loadUserTypographyPresets());
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const fontInputRef = useRef<HTMLInputElement | null>(null);

  const textClips = useMemo(
    () => allClips.filter((c) => c.kind === 'text' && c.text),
    [allClips]
  );

  const fontLibrary = useMemo(() => {
    void fontLibraryVersion;
    const all = getFullFontLibrary();
    const q = fontQuery.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (f) => f.family.toLowerCase().includes(q) || f.category.toLowerCase().includes(q)
    );
  }, [fontQuery, fontLibraryVersion]);

  const createPresetTextLayer = (preset?: TypographyPreset) => {
    if (!onCreateTextClip) return;
    const cfg = createDefaultTextConfig(preset?.text);
    onCreateTextClip(preset?.name ?? 'Title Layer', cfg);
  };

  // Dedicated Text Layer Launcher when no text clip is currently selected
  if (!clip || !clip.text) {
    return (
      <div className="space-y-2.5 animate-inspector-swap" data-testid="text-creator-panel">
        <div className="modular-glass-card p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[#F0F2F5] flex items-center gap-1.5">
              <Type className="w-3.5 h-3.5 text-[#F0F2F5]" />
              <span>Typography Studio</span>
            </span>
            <span className="text-[9.5px] font-mono text-[#7C8594]">
              {textClips.length} {textClips.length === 1 ? 'layer' : 'layers'}
            </span>
          </div>
          <p className="text-[10.5px] text-[#AAB1BA] leading-relaxed">
            Create a new text layer at the playhead or select an existing title on the timeline to edit typography, layout, animation, and presets.
          </p>
          {onCreateTextClip && (
            <button
              type="button"
              data-testid="create-text-layer-btn"
              onClick={() => createPresetTextLayer()}
              className="w-full h-8 rounded-lg graphite-btn-primary text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create Text Layer at Playhead</span>
            </button>
          )}
        </div>

        {textClips.length > 0 && (
          <SectionCard title="Timeline Text Layers" defaultOpen={true}>
            <div className="space-y-1">
              {textClips.map((tc) => (
                <button
                  key={tc.id}
                  type="button"
                  onClick={() => onSelectClip?.(tc.id)}
                  className="w-full px-2.5 py-2 rounded-lg bg-[#0C0F14] hover:bg-[#272D34] border border-[#303740] hover:border-[#8298B0] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[#F0F2F5] truncate">
                      {tc.text?.content.split('\n')[0] || tc.name}
                    </div>
                    <div className="text-[9.5px] font-mono text-[#737C8B] tabular-nums">
                      {tc.text?.fontFamily} · {tc.text?.fontSize}px · F{tc.startFrame}
                    </div>
                  </div>
                  <span className="text-[10px] text-[#F0F2F5] shrink-0">Edit</span>
                </button>
              ))}
            </div>
          </SectionCard>
        )}

        {onCreateTextClip && (
          <SectionCard title="Quick Typography Presets" defaultOpen={true}>
            <div className="grid grid-cols-1 gap-1.5">
              {[...BUILTIN_TYPOGRAPHY_PRESETS, ...userPresets].map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`quick-text-preset-${preset.id}`}
                  onClick={() => createPresetTextLayer(preset)}
                  className="px-2.5 py-2 rounded-lg bg-[#0C0F14] hover:bg-[#181D27] border border-[#303740] hover:border-white/[0.2] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[#F0F2F5] truncate">{preset.name}</div>
                    <div className="text-[9.5px] text-[#7A8392] truncate">
                      {preset.text.fontFamily ?? 'Plus Jakarta Sans'} · {preset.text.fontSize ?? 64}px
                    </div>
                  </div>
                  <Plus className="w-3.5 h-3.5 text-[#8F98A8] shrink-0" />
                </button>
              ))}
            </div>
          </SectionCard>
        )}
      </div>
    );
  }

  const t = clip.text;
  const patchText = (patch: Partial<TextConfig>) =>
    onUpdateClip(clip.id, (c) => ({ ...c, text: c.text ? { ...c.text, ...patch } : c.text }));

  const patchTransform = (patch: Partial<Clip['transform']>) =>
    onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, ...patch } }));

  const polar =
    t.shadowDistance !== undefined && t.shadowAngle !== undefined
      ? { distance: t.shadowDistance, angle: t.shadowAngle }
      : shadowOffsetToPolar(t.shadowOffsetX, t.shadowOffsetY);

  const currentStyleVariantId =
    FONT_STYLE_VARIANTS.find(
      (v) => v.weight === t.fontWeight && v.style === (t.fontStyle ?? 'normal')
    )?.id ?? 'custom';

  const handleImportFont = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const family = await importCustomFontFile(file);
      setFontLibraryVersion((v) => v + 1);
      patchText({ fontFamily: family });
      setFontPickerOpen(false);
    } catch {
      // Invalid font file ignored safely
    }
  };

  const handleSaveCurrentPreset = () => {
    const trimmed = presetNameDraft.trim();
    if (!trimmed) return;
    const { content: _omitContent, ...styleOnly } = t;
    const nextPreset: TypographyPreset = {
      id: `user-preset-${Date.now().toString(36)}`,
      name: trimmed,
      category: 'Custom',
      builtIn: false,
      text: styleOnly,
      createdAt: Date.now(),
    };
    const nextList = [nextPreset, ...userPresets];
    setUserPresets(nextList);
    saveUserTypographyPresets(nextList);
    setPresetNameDraft('');
    setSavingPreset(false);
  };

  const handleDeleteUserPreset = (id: string) => {
    const nextList = userPresets.filter((p) => p.id !== id);
    setUserPresets(nextList);
    saveUserTypographyPresets(nextList);
  };

  const renderKfButton = (prop: KeyframeableProperty, val: number) => {
    if (!onToggleKeyframe) return null;
    const active = hasKeyframeAtPlayhead?.(prop) ?? false;
    return (
      <button
        type="button"
        onClick={() => onToggleKeyframe(prop, val)}
        title={`Toggle ${prop} keyframe at F${localFrame}`}
        aria-label={`Toggle ${prop} keyframe`}
        className={`w-4 h-4 rounded flex items-center justify-center cursor-pointer transition-colors ${
          active ? 'text-[#F0F2F5]' : 'text-[#5C6472] hover:text-[#C5CCD8]'
        }`}
      >
        <Diamond className={`w-2.5 h-2.5 ${active ? 'fill-current' : ''}`} />
      </button>
    );
  };

  return (
    <div className="space-y-2.5 animate-inspector-swap" data-testid="advanced-text-inspector">
      {/* Top Text Layer Toolbar */}
      <div className="modular-glass-card p-2 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 min-w-0">
          {textClips.length > 1 && onSelectClip ? (
            <select
              aria-label="Switch text layer"
              value={clip.id}
              onChange={(e) => onSelectClip(e.target.value)}
              className="h-6 max-w-[140px] px-1.5 rounded-md bg-[#0C0F14] border border-[#303740] text-[10px] text-[#F0F2F5] truncate"
            >
              {textClips.map((tc) => (
                <option key={tc.id} value={tc.id} className="bg-[#12161E]">
                  {tc.text?.content.split('\n')[0]?.slice(0, 22) || tc.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-[10.5px] font-semibold text-[#F0F2F5] flex items-center gap-1.5 px-1 truncate">
              <Type className="w-3 h-3 text-[#F0F2F5] shrink-0" />
              <span className="truncate">{clip.name}</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onToggleEditTextOnCanvas && (
            <button
              type="button"
              data-testid="toggle-canvas-text-edit"
              onClick={() => onToggleEditTextOnCanvas()}
              title="Edit text directly on the Program Monitor (or double-click text in preview)"
              className={`h-6 px-2 rounded-md text-[10px] flex items-center gap-1 cursor-pointer transition-colors ${
                editingTextOnCanvas
                  ? 'graphite-btn-active font-semibold'
                  : 'graphite-btn text-[#C9D0DC]'
              }`}
            >
              <Edit3 className="w-2.5 h-2.5" />
              <span>{editingTextOnCanvas ? 'Done' : 'Edit'}</span>
            </button>
          )}
          {onCreateTextClip && (
            <button
              type="button"
              data-testid="add-another-text-layer-btn"
              onClick={() => createPresetTextLayer()}
              title="Add new text layer at playhead"
              className="h-6 px-2 rounded-md graphite-btn text-[10px] text-[#DCE2EC] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-2.5 h-2.5" />
              <span>New</span>
            </button>
          )}
        </div>
      </div>

      {/* 1. TEXT CONTENT & TYPOGRAPHY */}
      <SectionCard title="Typography" defaultOpen={true}>
        <textarea
          rows={3}
          aria-label="Title content"
          data-testid="text-content-textarea"
          value={t.content}
          onChange={(e) => patchText({ content: e.target.value })}
          placeholder="Type title, subtitle, or multi-line text…"
          className="w-full p-2 rounded-lg bg-[#0B0D12] border border-[#303740] text-[12px] leading-snug text-[#F4F6FA] placeholder:text-[#5B6372] focus:outline-none focus:border-white/50 resize-y"
        />

        {/* Searchable Font Family Picker + Custom Font Import */}
        <div className="space-y-1 relative">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-[#AAB1BA]">Font Family</span>
            <button
              type="button"
              onClick={() => fontInputRef.current?.click()}
              title="Import local font (.ttf, .otf, .woff, .woff2)"
              className="text-[9.5px] text-[#F0F2F5] hover:text-white flex items-center gap-1 cursor-pointer"
            >
              <Upload className="w-2.5 h-2.5" />
              <span>Import Font</span>
            </button>
            <input
              ref={fontInputRef}
              type="file"
              accept=".ttf,.otf,.woff,.woff2"
              onChange={handleImportFont}
              className="hidden"
            />
          </div>

          <button
            type="button"
            data-testid="font-family-picker-trigger"
            onClick={() => setFontPickerOpen((v) => !v)}
            className="w-full h-7 px-2 rounded-lg bg-[#1B1F25] border border-[#303740] hover:border-[#8298B0] flex items-center justify-between text-[11px] text-[#F0F2F5] cursor-pointer transition-colors"
          >
            <span className="truncate" style={{ fontFamily: `"${t.fontFamily}", sans-serif` }}>
              {t.fontFamily}
            </span>
            <ChevronDown className="w-3 h-3 text-[#7E8796] shrink-0" />
          </button>

          {fontPickerOpen && (
            <div className="glass-floating p-1.5 space-y-1.5 animate-dropdown-in z-30">
              <div className="relative">
                <Search className="w-3 h-3 text-[#6E7786] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoFocus
                  data-testid="font-search-input"
                  value={fontQuery}
                  onChange={(e) => setFontQuery(e.target.value)}
                  placeholder="Search fonts or category…"
                  className="w-full h-6 pl-6 pr-2 rounded-md bg-[#0A0C10] border border-[#303740] text-[10.5px] text-[#F0F2F5] focus:outline-none focus:border-white/50"
                />
              </div>
              <div className="max-h-40 overflow-y-auto space-y-0.5 pr-0.5">
                {fontLibrary.map((item) => {
                  const selected = item.family === t.fontFamily;
                  return (
                    <button
                      key={item.family}
                      type="button"
                      onClick={() => {
                        patchText({ fontFamily: item.family });
                        setFontPickerOpen(false);
                        setFontQuery('');
                      }}
                      className={`w-full px-2 py-1 rounded-md flex items-center justify-between text-left text-[11px] cursor-pointer transition-colors ${
                        selected
                          ? 'bg-[#8298B0]/30 text-white'
                          : 'text-[#C6CDD9] hover:bg-[#272D34] hover:text-white'
                      }`}
                    >
                      <span
                        className="truncate"
                        style={{ fontFamily: `"${item.family}", sans-serif` }}
                      >
                        {item.family}
                      </span>
                      <span className="text-[9px] font-mono text-[#737C8C] shrink-0 ml-2">
                        {item.category}
                      </span>
                    </button>
                  );
                })}
                {fontLibrary.length === 0 && (
                  <p className="text-[10px] text-[#737C8C] text-center py-2">No matching fonts</p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Font Style Variant + Font Weight + Font Size */}
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1 text-[10px] text-[#AAB1BA]">
            <span>Style Variant</span>
            <select
              aria-label="Font style variant"
              value={currentStyleVariantId}
              onChange={(e) => {
                const variant = FONT_STYLE_VARIANTS.find((v) => v.id === e.target.value);
                if (variant) {
                  patchText({ fontWeight: variant.weight, fontStyle: variant.style });
                }
              }}
              className="w-full h-7 px-1.5 rounded-lg bg-[#1B1F25] border border-[#303740] text-[10.5px] text-[#F0F2F5]"
            >
              {FONT_STYLE_VARIANTS.map((v) => (
                <option key={v.id} value={v.id} className="bg-[#12161E]">
                  {v.label}
                </option>
              ))}
              {currentStyleVariantId === 'custom' && (
                <option value="custom" className="bg-[#12161E]">
                  Custom ({t.fontWeight})
                </option>
              )}
            </select>
          </label>

          <ScrubNumberField
            label="Font Size"
            testId="text-font-size-input"
            value={t.fontSize}
            min={10}
            max={260}
            step={1}
            unit="px"
            defaultValue={64}
            onChange={(fontSize) => patchText({ fontSize })}
          />
        </div>

        {/* Direct Weight + Alignment */}
        <div className="grid grid-cols-2 gap-1.5 items-end">
          <label className="space-y-1 text-[10px] text-[#AAB1BA]">
            <span>Font Weight</span>
            <select
              aria-label="Font weight"
              value={t.fontWeight}
              onChange={(e) => patchText({ fontWeight: Number(e.target.value) })}
              className="w-full h-7 px-1.5 rounded-lg bg-[#1B1F25] border border-[#303740] text-[10.5px] font-mono text-[#F0F2F5]"
            >
              {[300, 400, 500, 600, 700, 800, 900].map((w) => (
                <option key={w} value={w} className="bg-[#12161E]">
                  {w}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1">
            <span className="text-[10px] text-[#AAB1BA] block">Align</span>
            <div className="grid grid-cols-4 gap-0.5 p-0.5 rounded-lg bg-[#0B0D12] border border-[#303740]">
              {(
                [
                  ['left', AlignLeft, 'Left'],
                  ['center', AlignCenter, 'Centre'],
                  ['right', AlignRight, 'Right'],
                  ['justify', AlignJustify, 'Justify'],
                ] as const
              ).map(([id, Icon, label]) => (
                <button
                  key={id}
                  type="button"
                  title={label}
                  aria-label={`Align ${label}`}
                  aria-pressed={t.align === id}
                  onClick={() => patchText({ align: id })}
                  className={`h-6 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                    t.align === id
                      ? 'bg-[#8298B0]/30 text-white border border-white/35'
                      : 'text-[#848D9C] hover:text-white border border-transparent'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Vertical Alignment */}
        <div className="space-y-1">
          <span className="text-[10px] text-[#AAB1BA]">Vertical Alignment</span>
          <CompactSegmented
            ariaLabel="Vertical text alignment"
            value={t.verticalAlign ?? 'middle'}
            onChange={(verticalAlign) => patchText({ verticalAlign })}
            options={[
              { id: 'top', label: 'Top' },
              { id: 'middle', label: 'Middle' },
              { id: 'bottom', label: 'Bottom' },
            ]}
          />
        </div>

        {/* Text Colour Picker (HEX / RGB / HSL + Eyedropper) */}
        <TypographyColorPicker
          label="Text Colour"
          value={t.fillColor}
          onChange={(fillColor) => patchText({ fillColor })}
        />

        {/* Spacing Grid (ScrubNumberFields) */}
        <div className="grid grid-cols-2 gap-1.5">
          <ScrubNumberField
            label="Letter Spacing"
            value={t.tracking}
            min={-12}
            max={80}
            step={0.5}
            unit="px"
            defaultValue={0}
            onChange={(tracking) => patchText({ tracking })}
          />
          <ScrubNumberField
            label="Word Spacing"
            value={t.wordSpacing ?? 0}
            min={-12}
            max={80}
            step={1}
            unit="px"
            defaultValue={0}
            onChange={(wordSpacing) => patchText({ wordSpacing })}
          />
          <ScrubNumberField
            label="Line Height"
            value={t.leading}
            min={0.65}
            max={2.8}
            step={0.05}
            precision={2}
            defaultValue={1.2}
            onChange={(leading) => patchText({ leading })}
          />
          <ScrubNumberField
            label="Paragraph Gap"
            value={t.paragraphSpacing ?? 0}
            min={0}
            max={120}
            step={2}
            unit="px"
            defaultValue={12}
            onChange={(paragraphSpacing) => patchText({ paragraphSpacing })}
          />
        </div>

        {/* Text Case & Decoration */}
        <div className="grid grid-cols-2 gap-1.5">
          <div className="space-y-1">
            <span className="text-[10px] text-[#AAB1BA]">Text Case</span>
            <CompactSegmented
              ariaLabel="Text case"
              value={t.textCase ?? 'none'}
              onChange={(textCase) => patchText({ textCase })}
              options={[
                { id: 'none', label: 'Aa', title: 'Original Case' },
                { id: 'uppercase', label: 'AA', title: 'Uppercase' },
                { id: 'lowercase', label: 'aa', title: 'Lowercase' },
                { id: 'title', label: 'Tt', title: 'Title Case' },
              ]}
            />
          </div>
          <div className="space-y-1">
            <span className="text-[10px] text-[#AAB1BA]">Decoration</span>
            <CompactSegmented
              ariaLabel="Text decoration"
              value={t.textDecoration ?? 'none'}
              onChange={(textDecoration) => patchText({ textDecoration })}
              options={[
                { id: 'none', label: 'None' },
                { id: 'underline', label: 'U', title: 'Underline' },
                { id: 'line-through', label: 'S', title: 'Strikethrough' },
              ]}
            />
          </div>
        </div>
      </SectionCard>

      {/* 2. LAYOUT, BOX & TRANSFORM */}
      <SectionCard title="Layout & Positioning" defaultOpen={true}>
        <div className="grid grid-cols-2 gap-1.5">
          <ScrubNumberField
            label="Position X"
            value={clip.transform.positionX}
            min={-1}
            max={1}
            step={0.01}
            precision={2}
            defaultValue={0}
            rightSlot={renderKfButton('positionX', clip.transform.positionX)}
            onChange={(positionX) => patchTransform({ positionX })}
          />
          <ScrubNumberField
            label="Position Y"
            value={clip.transform.positionY}
            min={-1}
            max={1}
            step={0.01}
            precision={2}
            defaultValue={0}
            rightSlot={renderKfButton('positionY', clip.transform.positionY)}
            onChange={(positionY) => patchTransform({ positionY })}
          />
          <ScrubNumberField
            label="Scale X"
            value={clip.transform.scaleX}
            min={0.1}
            max={4}
            step={0.02}
            precision={2}
            defaultValue={1}
            rightSlot={renderKfButton('scaleX', clip.transform.scaleX)}
            onChange={(scaleX) =>
              patchTransform(
                t.preserveAspectOnResize !== false
                  ? { scaleX, scaleY: scaleX }
                  : { scaleX }
              )
            }
          />
          <ScrubNumberField
            label="Scale Y"
            value={clip.transform.scaleY}
            min={0.1}
            max={4}
            step={0.02}
            precision={2}
            defaultValue={1}
            rightSlot={renderKfButton('scaleY', clip.transform.scaleY)}
            onChange={(scaleY) =>
              patchTransform(
                t.preserveAspectOnResize !== false
                  ? { scaleX: scaleY, scaleY }
                  : { scaleY }
              )
            }
          />
        </div>

        {/* Rotation Dial + Anchor Point */}
        <div className="flex items-center gap-2.5 pt-0.5">
          <RotaryKnob
            label="Rotate"
            value={clip.transform.rotation}
            min={-180}
            max={180}
            step={1}
            defaultValue={0}
            unit="°"
            size={42}
            onChange={(rotation) => patchTransform({ rotation })}
          />
          <div className="flex-1 grid grid-cols-2 gap-1.5">
            <ScrubNumberField
              label="Anchor X"
              value={clip.transform.anchorX}
              min={0}
              max={1}
              step={0.02}
              precision={2}
              defaultValue={0.5}
              onChange={(anchorX) => patchTransform({ anchorX })}
            />
            <ScrubNumberField
              label="Anchor Y"
              value={clip.transform.anchorY}
              min={0}
              max={1}
              step={0.02}
              precision={2}
              defaultValue={0.5}
              onChange={(anchorY) => patchTransform({ anchorY })}
            />
          </div>
        </div>

        <div className="pt-1.5 border-t border-[#303740] space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <div className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Box Mode</span>
              <CompactSegmented
                ariaLabel="Text box mode"
                value={t.boxMode ?? (t.textWrap ? 'paragraph' : 'point')}
                onChange={(boxMode) =>
                  patchText({ boxMode, textWrap: boxMode === 'paragraph' })
                }
                options={[
                  { id: 'point', label: 'Point' },
                  { id: 'paragraph', label: 'Box' },
                ]}
              />
            </div>
            <div className="space-y-1">
              <span className="text-[10px] text-[#AAB1BA]">Overflow</span>
              <CompactSegmented
                ariaLabel="Text overflow"
                value={t.textOverflow ?? 'visible'}
                onChange={(textOverflow) => patchText({ textOverflow })}
                options={[
                  { id: 'visible', label: 'Show' },
                  { id: 'clip', label: 'Clip' },
                  { id: 'ellipsis', label: '…' },
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <ScrubNumberField
              label="Box Width"
              value={Math.round((t.maxWidthRatio ?? 0.78) * 100)}
              min={15}
              max={95}
              step={1}
              unit="%"
              defaultValue={78}
              onChange={(pct) => patchText({ maxWidthRatio: pct / 100 })}
            />
            <ScrubNumberField
              label="Box Height"
              value={Math.round((t.boxHeightRatio ?? 0.42) * 100)}
              min={10}
              max={95}
              step={1}
              unit="%"
              defaultValue={42}
              onChange={(pct) => patchText({ boxHeightRatio: pct / 100 })}
            />
            <ScrubNumberField
              label="Margin X"
              value={t.marginX ?? 0}
              min={-200}
              max={200}
              step={4}
              unit="px"
              defaultValue={0}
              onChange={(marginX) => patchText({ marginX })}
            />
            <ScrubNumberField
              label="Margin Y"
              value={t.marginY ?? 0}
              min={-200}
              max={200}
              step={4}
              unit="px"
              defaultValue={0}
              onChange={(marginY) => patchText({ marginY })}
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <TactileToggle
              label="Word Wrap"
              checked={Boolean(t.textWrap)}
              onChange={(textWrap) => patchText({ textWrap })}
            />
            <TactileToggle
              label="Lock Resize Ratio"
              checked={t.preserveAspectOnResize !== false}
              onChange={(preserveAspectOnResize) => patchText({ preserveAspectOnResize })}
            />
          </div>
        </div>
      </SectionCard>

      {/* 3. FILL, STROKE, SHADOW & BACKGROUND */}
      <SectionCard title="Styling, Stroke & Shadow" defaultOpen={false}>
        <div className="grid grid-cols-2 gap-1.5">
          <PrecisionSlider
            label="Opacity"
            value={clip.transform.opacity}
            min={0}
            max={1}
            step={0.02}
            defaultValue={1}
            keyframeActive={hasKeyframeAtPlayhead?.('opacity')}
            onToggleKeyframe={
              onToggleKeyframe
                ? () => onToggleKeyframe('opacity', clip.transform.opacity)
                : undefined
            }
            onChange={(opacity) => patchTransform({ opacity })}
          />
          <label className="space-y-1 text-[10px] text-[#AAB1BA]">
            <span>Blend Mode</span>
            <select
              aria-label="Text blend mode"
              value={clip.blendMode}
              onChange={(e) =>
                onUpdateClip(clip.id, (c) => ({ ...c, blendMode: e.target.value as BlendMode }))
              }
              className="w-full h-7 px-1.5 rounded-lg bg-[#1B1F25] border border-[#303740] text-[10.5px] text-[#F0F2F5] capitalize"
            >
              {TEXT_BLEND_MODES.map((bm) => (
                <option key={bm} value={bm} className="bg-[#12161E]">
                  {bm}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Gradient Fill */}
        <div className="pt-1.5 border-t border-[#303740] space-y-2">
          <TactileToggle
            label="Gradient Fill"
            checked={Boolean(t.gradientEnabled)}
            onChange={(gradientEnabled) => patchText({ gradientEnabled })}
          />
          {t.gradientEnabled && (
            <div className="grid grid-cols-3 gap-1.5 items-end">
              <label className="space-y-1 text-[10px] text-[#AAB1BA]">
                <span>Start</span>
                <input
                  type="color"
                  value={t.gradientStart || t.fillColor}
                  onChange={(e) => patchText({ gradientStart: e.target.value })}
                  className="w-full h-7 rounded bg-[#1B1F25] border border-white/15 cursor-pointer"
                />
              </label>
              <label className="space-y-1 text-[10px] text-[#AAB1BA]">
                <span>End</span>
                <input
                  type="color"
                  value={t.gradientEnd || '#A1A1AA'}
                  onChange={(e) => patchText({ gradientEnd: e.target.value })}
                  className="w-full h-7 rounded bg-[#1B1F25] border border-white/15 cursor-pointer"
                />
              </label>
              <ScrubNumberField
                label="Angle"
                value={t.gradientAngle ?? 90}
                min={0}
                max={360}
                step={5}
                unit="°"
                defaultValue={90}
                onChange={(gradientAngle) => patchText({ gradientAngle })}
              />
            </div>
          )}
        </div>

        {/* Stroke / Outline */}
        <div className="pt-1.5 border-t border-[#303740] space-y-2">
          <TactileToggle
            label="Stroke / Outline"
            checked={t.strokeEnabled}
            onChange={(strokeEnabled) => patchText({ strokeEnabled })}
          />
          {t.strokeEnabled && (
            <div className="grid grid-cols-2 gap-1.5 items-end">
              <label className="space-y-1 text-[10px] text-[#AAB1BA]">
                <span>Stroke Colour</span>
                <input
                  type="color"
                  value={t.strokeColor}
                  onChange={(e) => patchText({ strokeColor: e.target.value })}
                  className="w-full h-7 rounded bg-[#1B1F25] border border-white/15 cursor-pointer"
                />
              </label>
              <ScrubNumberField
                label="Thickness"
                value={t.strokeWidth}
                min={0.5}
                max={24}
                step={0.5}
                unit="px"
                defaultValue={2}
                onChange={(strokeWidth) => patchText({ strokeWidth })}
              />
            </div>
          )}
        </div>

        {/* Shadow (Color, Opacity, Blur, Distance, Angle) */}
        <div className="pt-1.5 border-t border-[#303740] space-y-2">
          <TactileToggle
            label="Drop Shadow"
            checked={t.shadowEnabled}
            onChange={(shadowEnabled) => patchText({ shadowEnabled })}
          />
          {t.shadowEnabled && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-1.5 items-end">
                <label className="space-y-1 text-[10px] text-[#AAB1BA]">
                  <span>Shadow Colour</span>
                  <input
                    type="color"
                    value={t.shadowColor || '#000000'}
                    onChange={(e) => patchText({ shadowColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#1B1F25] border border-white/15 cursor-pointer"
                  />
                </label>
                <ScrubNumberField
                  label="Opacity"
                  value={Math.round((t.shadowOpacity ?? 0.85) * 100)}
                  min={0}
                  max={100}
                  step={2}
                  unit="%"
                  defaultValue={75}
                  onChange={(pct) => patchText({ shadowOpacity: pct / 100 })}
                />
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <ScrubNumberField
                  label="Blur"
                  value={t.shadowBlur}
                  min={0}
                  max={64}
                  step={1}
                  unit="px"
                  defaultValue={12}
                  onChange={(shadowBlur) => patchText({ shadowBlur })}
                />
                <ScrubNumberField
                  label="Distance"
                  value={polar.distance}
                  min={0}
                  max={80}
                  step={1}
                  unit="px"
                  defaultValue={4}
                  onChange={(dist) => {
                    const off = shadowPolarToOffset(dist, polar.angle);
                    patchText({
                      shadowDistance: dist,
                      shadowAngle: polar.angle,
                      shadowOffsetX: off.x,
                      shadowOffsetY: off.y,
                    });
                  }}
                />
                <ScrubNumberField
                  label="Angle"
                  value={polar.angle}
                  min={-180}
                  max={180}
                  step={5}
                  unit="°"
                  defaultValue={90}
                  onChange={(ang) => {
                    const off = shadowPolarToOffset(polar.distance, ang);
                    patchText({
                      shadowDistance: polar.distance,
                      shadowAngle: ang,
                      shadowOffsetX: off.x,
                      shadowOffsetY: off.y,
                    });
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Background Box */}
        <div className="pt-1.5 border-t border-[#303740] space-y-2">
          <TactileToggle
            label="Background Box"
            checked={t.backgroundEnabled}
            onChange={(backgroundEnabled) => patchText({ backgroundEnabled })}
          />
          {t.backgroundEnabled && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-1.5 items-end">
                <label className="space-y-1 text-[10px] text-[#AAB1BA]">
                  <span>Box Colour</span>
                  <input
                    type="color"
                    value={t.backgroundColor}
                    onChange={(e) => patchText({ backgroundColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#1B1F25] border border-white/15 cursor-pointer"
                  />
                </label>
                <ScrubNumberField
                  label="Opacity"
                  value={Math.round(t.backgroundOpacity * 100)}
                  min={0}
                  max={100}
                  step={2}
                  unit="%"
                  defaultValue={78}
                  onChange={(pct) => patchText({ backgroundOpacity: pct / 100 })}
                />
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <ScrubNumberField
                  label="Pad X"
                  value={t.backgroundPaddingX ?? 28}
                  min={0}
                  max={120}
                  step={2}
                  unit="px"
                  defaultValue={28}
                  onChange={(backgroundPaddingX) => patchText({ backgroundPaddingX })}
                />
                <ScrubNumberField
                  label="Pad Y"
                  value={t.backgroundPaddingY ?? 16}
                  min={0}
                  max={80}
                  step={2}
                  unit="px"
                  defaultValue={16}
                  onChange={(backgroundPaddingY) => patchText({ backgroundPaddingY })}
                />
                <ScrubNumberField
                  label="Radius"
                  value={t.backgroundBorderRadius ?? 0}
                  min={0}
                  max={60}
                  step={2}
                  unit="px"
                  defaultValue={8}
                  onChange={(backgroundBorderRadius) => patchText({ backgroundBorderRadius })}
                />
              </div>
            </div>
          )}
        </div>
      </SectionCard>

      {/* 4. ANIMATION & 3D */}
      <SectionCard title="Motion & Animation" defaultOpen={false}>
        <div className="grid grid-cols-2 gap-1.5">
          <label className="space-y-1 text-[10px] text-[#AAB1BA]">
            <span>Preset</span>
            <select
              aria-label="Text animation preset"
              value={t.animationPreset}
              onChange={(e) =>
                patchText({ animationPreset: e.target.value as TextAnimationPreset })
              }
              className="w-full h-7 px-1.5 rounded-lg bg-[#1B1F25] border border-[#303740] text-[10.5px] text-[#F0F2F5]"
            >
              {ANIMATION_PRESETS.map((p) => (
                <option key={p.id} value={p.id} className="bg-[#12161E]">
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-[10px] text-[#AAB1BA]">
            <span>Stagger Style</span>
            <select
              aria-label="Character stagger animation"
              value={t.charAnimation ?? 'none'}
              onChange={(e) =>
                patchText({ charAnimation: e.target.value as TextCharAnimation })
              }
              className="w-full h-7 px-1.5 rounded-lg bg-[#1B1F25] border border-[#303740] text-[10.5px] text-[#F0F2F5]"
            >
              {CHAR_ANIMATIONS.map((c) => (
                <option key={c.id} value={c.id} className="bg-[#12161E]">
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <div className="space-y-1">
            <span className="text-[10px] text-[#AAB1BA]">Animate By</span>
            <CompactSegmented
              ariaLabel="Animation unit"
              value={t.animUnit ?? 'character'}
              onChange={(animUnit: TextAnimUnit) => patchText({ animUnit })}
              options={[
                { id: 'character', label: 'Char' },
                { id: 'word', label: 'Word' },
                { id: 'line', label: 'Line' },
              ]}
            />
          </div>
          <ScrubNumberField
            label="Duration"
            value={t.animDurationFrames ?? 24}
            min={4}
            max={150}
            step={2}
            unit="f"
            defaultValue={24}
            onChange={(animDurationFrames) => patchText({ animDurationFrames })}
          />
        </div>

        <PrecisionSlider
          label="Reveal Progress"
          value={t.revealProgress ?? 1}
          min={0}
          max={1}
          step={0.02}
          defaultValue={1}
          onChange={(revealProgress) => patchText({ revealProgress })}
        />

        <div className="pt-1.5 border-t border-[#303740] space-y-2">
          <TactileToggle
            label="3D Extrusion"
            checked={Boolean(t.enable3D || t.extrudeDepth > 0)}
            onChange={(on) =>
              patchText({ enable3D: on, extrudeDepth: on ? Math.max(8, t.extrudeDepth) : 0 })
            }
          />
          {(t.enable3D || t.extrudeDepth > 0) && (
            <div className="grid grid-cols-2 gap-1.5">
              <ScrubNumberField
                label="Depth"
                value={t.extrudeDepth}
                min={0}
                max={32}
                step={1}
                unit="px"
                defaultValue={10}
                onChange={(extrudeDepth) => patchText({ extrudeDepth })}
              />
              <ScrubNumberField
                label="Bevel"
                value={Math.round((t.bevelAmount ?? 0.35) * 100)}
                min={0}
                max={100}
                step={5}
                unit="%"
                defaultValue={35}
                onChange={(pct) => patchText({ bevelAmount: pct / 100 })}
              />
            </div>
          )}
        </div>
      </SectionCard>

      {/* 5. REUSABLE TYPOGRAPHY PRESETS */}
      <SectionCard
        title="Typography Presets"
        defaultOpen={false}
        rightSlot={
          <Sparkles className="w-3 h-3 text-[#7E8796]" />
        }
      >
        {savingPreset ? (
          <div className="flex items-center gap-1">
            <input
              type="text"
              autoFocus
              value={presetNameDraft}
              onChange={(e) => setPresetNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveCurrentPreset();
                if (e.key === 'Escape') setSavingPreset(false);
              }}
              placeholder="Preset name…"
              className="flex-1 h-7 px-2 rounded-lg bg-[#0B0D12] border border-[#303740] text-[10.5px] text-[#F0F2F5] focus:outline-none focus:border-white/50"
            />
            <button
              type="button"
              onClick={handleSaveCurrentPreset}
              className="h-7 px-2.5 rounded-lg graphite-btn-primary text-[10px] font-semibold cursor-pointer"
            >
              Save
            </button>
          </div>
        ) : (
          <button
            type="button"
            data-testid="save-text-preset-btn"
            onClick={() => setSavingPreset(true)}
            className="w-full h-7 rounded-lg graphite-btn text-[10.5px] text-[#DCE2EC] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <BookmarkPlus className="w-3 h-3" />
            <span>Save Current Style as Preset</span>
          </button>
        )}

        <div className="space-y-1 max-h-44 overflow-y-auto pr-0.5">
          {[...userPresets, ...BUILTIN_TYPOGRAPHY_PRESETS].map((preset) => (
            <div
              key={preset.id}
              className="flex items-center gap-1 rounded-lg bg-[#0C0F14] border border-[#303740] px-2 py-1.5 hover:border-white/[0.2] transition-colors"
            >
              <button
                type="button"
                onClick={() => {
                  const { content: _keepText, ...stylePatch } = preset.text;
                  patchText(stylePatch);
                }}
                className="flex-1 min-w-0 text-left cursor-pointer"
              >
                <div className="text-[10.5px] font-medium text-[#F0F2F5] truncate">{preset.name}</div>
                <div className="text-[9px] text-[#737C8B] truncate">
                  {preset.text.fontFamily ?? 'Plus Jakarta Sans'} · {preset.text.fontSize ?? 64}px
                </div>
              </button>
              {!preset.builtIn && (
                <button
                  type="button"
                  onClick={() => handleDeleteUserPreset(preset.id)}
                  title="Delete custom preset"
                  aria-label={`Delete preset ${preset.name}`}
                  className="w-5 h-5 rounded flex items-center justify-center text-[#6E7786] hover:text-red-400 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      </SectionCard>

      {alignmentSection}
    </div>
  );
});
