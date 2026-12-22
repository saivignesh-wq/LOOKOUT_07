import { memo, useEffect, useRef, useState } from 'react';
import { Maximize2, Sun, X, ZoomIn } from 'lucide-react';
import { playbackStore } from '../engine/playbackStore';
import { analyzeFrameScopes, renderVideoScope, type FrameScopeMetrics, type ScopeMode } from '../engine/scopes';
import type { ColorSpaceStandard } from '../engine/types';

interface ScopesPanelProps {
  frameData?: ImageData | null;
  onClose?: () => void;
  orientation?: 'horizontal' | 'vertical';
  colorSpace?: ColorSpaceStandard;
  rangeMode?: 'full' | 'legal';
  hdrPeakNits?: number;
}

const SCOPE_TABS: { id: ScopeMode | 'quad'; label: string }[] = [
  { id: 'quad', label: 'Quad' },
  { id: 'waveform', label: 'Luma WF' },
  { id: 'rgb-waveform', label: 'RGB WF' },
  { id: 'hdr-waveform', label: 'HDR' },
  { id: 'parade', label: 'Parade' },
  { id: 'vectorscope', label: 'Vector' },
  { id: 'cie', label: 'CIE xy' },
  { id: 'histogram', label: 'RGB Hist' },
  { id: 'luma-histogram', label: 'Luma' },
  { id: 'false-color', label: 'False Col' },
];

export const ScopesPanel = memo(function ScopesPanel({
  frameData,
  onClose,
  orientation = 'horizontal',
  colorSpace = 'rec709',
  rangeMode: propRangeMode,
  hdrPeakNits = 1000,
}: ScopesPanelProps) {
  const [view, setView] = useState<ScopeMode | 'quad'>('quad');
  const [gain, setGain] = useState(1.0);
  const [zoom, setZoom] = useState(1.0);
  const [localRangeMode, setLocalRangeMode] = useState<'full' | 'legal'>(propRangeMode ?? 'full');
  const [channelFilter, setChannelFilter] = useState<'all' | 'r' | 'g' | 'b' | 'luma'>('all');
  const [showGamutWarning, setShowGamutWarning] = useState(false);
  const [metrics, setMetrics] = useState<FrameScopeMetrics | null>(null);

  useEffect(() => {
    if (propRangeMode) setLocalRangeMode(propRangeMode);
  }, [propRangeMode]);

  const wfRef = useRef<HTMLCanvasElement>(null);
  const paradeRef = useRef<HTMLCanvasElement>(null);
  const vecRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<HTMLCanvasElement>(null);
  const singleRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef(view);
  const optsRef = useRef({
    gain,
    zoom,
    rangeMode: localRangeMode,
    colorSpace,
    hdrPeakNits,
    channelFilter,
    showGamutWarning,
  });
  viewRef.current = view;
  optsRef.current = {
    gain,
    zoom,
    rangeMode: localRangeMode,
    colorSpace,
    hdrPeakNits,
    channelFilter,
    showGamutWarning,
  };

  useEffect(() => {
    let pendingData: ImageData | null = null;
    let rafId = 0;
    let lastMetricMs = 0;

    const paint = (data: ImageData | null) => {
      if (!data) return;
      const currentView = viewRef.current;
      const opts = optsRef.current;
      if (currentView === 'quad') {
        if (wfRef.current) renderVideoScope(wfRef.current, data, 'waveform', opts);
        if (paradeRef.current) renderVideoScope(paradeRef.current, data, 'parade', opts);
        if (vecRef.current) renderVideoScope(vecRef.current, data, 'vectorscope', opts);
        if (histRef.current) renderVideoScope(histRef.current, data, 'histogram', opts);
      } else if (singleRef.current) {
        renderVideoScope(singleRef.current, data, currentView, { ...opts, highRes: true });
      }
      const now = performance.now();
      if (now - lastMetricMs > 120) {
        lastMetricMs = now;
        setMetrics(analyzeFrameScopes(data.data, data.width, data.height, opts.rangeMode));
      }
    };

    const schedulePaint = (data: ImageData | null) => {
      if (!data) return;
      pendingData = data;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const d = pendingData;
        pendingData = null;
        paint(d);
      });
    };

    paint(frameData ?? playbackStore.getScopeFrame());

    const unsub = playbackStore.subscribeScopes(schedulePaint);
    return () => {
      unsub();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [view, frameData, gain, zoom, localRangeMode, colorSpace, hdrPeakNits, channelFilter, showGamutWarning]);

  return (
    <section
      aria-label="Video Scopes"
      data-testid="scopes-panel"
      className="studio-panel flex flex-col h-full min-h-0 overflow-hidden"
    >
      <div className="h-8 px-2 border-b border-[#303740] bg-[#1C2127] flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-0.5 overflow-x-auto min-w-0">
          {SCOPE_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setView(t.id)}
              className={`h-5 px-1.5 rounded-[6px] text-[10px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                view === t.id
                  ? 'graphite-btn-active'
                  : 'text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="hidden md:flex items-center rounded-[6px] bg-[#14171C] border border-[#303740] p-0.5">
            {(['all', 'r', 'g', 'b', 'luma'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setChannelFilter(ch)}
                title={`Isolate ${ch.toUpperCase()} channel in scopes`}
                aria-label={`Scope channel ${ch}`}
                className={`h-4 px-1 rounded text-[8.5px] font-mono uppercase cursor-pointer transition-colors ${
                  channelFilter === ch
                    ? ch === 'r'
                      ? 'bg-red-500/25 text-red-200'
                      : ch === 'g'
                        ? 'bg-emerald-500/25 text-emerald-200'
                        : ch === 'b'
                          ? 'bg-sky-500/25 text-sky-200'
                          : 'bg-[#2C333D] text-[#F0F2F5]'
                    : 'text-[#8C95A2] hover:text-[#F0F2F5]'
                }`}
              >
                {ch === 'luma' ? 'Y' : ch}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowGamutWarning((s) => !s)}
            title="Highlight clipped highlights (magenta) and crushed shadows (cyan)"
            aria-label="Toggle gamut warning overlay"
            className={`h-5 px-1.5 rounded-[6px] text-[9px] font-mono uppercase cursor-pointer border transition-colors ${
              showGamutWarning
                ? 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-400/45'
                : 'bg-[#20252B] text-[#AAB1BA] border-[#303740] hover:text-[#F0F2F5]'
            }`}
          >
            Clip
          </button>
          <button
            type="button"
            onClick={() => setLocalRangeMode((r) => (r === 'full' ? 'legal' : 'full'))}
            title="Toggle Full (0-255) vs Broadcast Legal (16-235) IRE Scale"
            aria-label="Toggle scope signal range"
            className={`h-5 px-1.5 rounded-[6px] text-[9px] font-mono uppercase cursor-pointer border transition-colors ${
              localRangeMode === 'legal'
                ? 'bg-[#2C333D] text-[#F59E0B] border-[#F59E0B]/40'
                : 'bg-[#20252B] text-[#AAB1BA] border-[#303740] hover:text-[#F0F2F5]'
            }`}
          >
            {localRangeMode}
          </button>
          <label className="hidden sm:flex items-center gap-1 text-[9px] text-[#AAB1BA]" title="Scope Trace Brightness">
            <Sun className="w-2.5 h-2.5" />
            <input
              type="range"
              aria-label="Scope brightness"
              min={0.5}
              max={2.2}
              step={0.1}
              value={gain}
              onChange={(e) => setGain(parseFloat(e.target.value))}
              className="lookout-slider w-10"
            />
          </label>
          <label className="hidden sm:flex items-center gap-1 text-[9px] text-[#AAB1BA]" title="Scope Zoom">
            <ZoomIn className="w-2.5 h-2.5" />
            <input
              type="range"
              aria-label="Scope zoom"
              min={1}
              max={2.2}
              step={0.1}
              value={zoom}
              onChange={(e) => setZoom(parseFloat(e.target.value))}
              className="lookout-slider w-10"
            />
          </label>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close scopes panel"
              className="w-5 h-5 rounded-[6px] flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 p-1.5 bg-[#15181D]">
        {view === 'quad' ? (
          <div
            className={
              orientation === 'vertical'
                ? 'grid grid-cols-1 grid-rows-4 gap-1.5 h-full'
                : 'grid grid-cols-2 grid-rows-2 gap-1.5 h-full'
            }
          >
            {(
              [
                ['waveform', 'LUMA WAVEFORM', wfRef],
                ['parade', 'RGB PARADE', paradeRef],
                ['vectorscope', 'VECTORSCOPE', vecRef],
                ['histogram', 'HISTOGRAM', histRef],
              ] as const
            ).map(([mode, title, ref]) => (
              <div
                key={mode}
                className="group relative rounded-[6px] overflow-hidden border border-[#303740] bg-[#141619]"
              >
                <canvas ref={ref} width={220} height={108} className="w-full h-full block" />
                <span className="pointer-events-none absolute left-1.5 top-1 text-[9px] font-mono text-[#AAB1BA]">
                  {title}
                </span>
                <button
                  type="button"
                  onClick={() => setView(mode)}
                  title={`Expand ${title}`}
                  aria-label={`Expand ${title}`}
                  className="opacity-0 group-hover:opacity-100 absolute right-1 top-1 w-5 h-5 rounded-[6px] bg-[#20252B]/90 border border-[#303740] text-[#F0F2F5] flex items-center justify-center cursor-pointer transition-opacity"
                >
                  <Maximize2 className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="relative w-full h-full rounded-[6px] overflow-hidden border border-[#303740] bg-[#141619]">
            <canvas ref={singleRef} width={380} height={220} className="w-full h-full block" />
            <span className="pointer-events-none absolute left-2 top-1.5 text-[10px] font-mono uppercase text-[#AAB1BA]">
              {SCOPE_TABS.find((t) => t.id === view)?.label ?? view}
            </span>
          </div>
        )}
      </div>

      {metrics && (
        <div
          data-testid="scopes-telemetry"
          className="h-6 px-2.5 border-t border-[#262B33] bg-[#181C21] flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-[#9BA3AE] shrink-0 overflow-hidden"
        >
          <span className="truncate">
            Avg {metrics.avgIre.toFixed(1)} · Peak {metrics.maxIre.toFixed(1)} IRE · Clip{' '}
            <span className={metrics.clippedHighlightPct > 1 ? 'text-[#F59E0B]' : 'text-[#D0D5DC]'}>
              {metrics.clippedHighlightPct.toFixed(1)}%
            </span>{' '}
            · Skin {metrics.skinTonePct.toFixed(1)}%
          </span>
          <span className="uppercase text-[#808A96] shrink-0">
            {colorSpace === 'rec709-24' ? '709 2.4' : colorSpace} · {localRangeMode}
          </span>
        </div>
      )}
    </section>
  );
});
