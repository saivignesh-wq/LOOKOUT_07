import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { buildMonotonicSplineLUT } from '../engine/colorScience';
import type { CurvePoint, CurvesState } from '../engine/types';

type CurveChannel = keyof CurvesState;

interface CurvesEditorProps {
  curves: CurvesState;
  onChange: (next: CurvesState) => void;
  wide?: boolean;
}

const PRIMARY_CHANNELS: { id: CurveChannel; label: string; stroke: string; secondary?: boolean }[] = [
  { id: 'master', label: 'Master', stroke: '#F2F3F5' },
  { id: 'luma', label: 'Luma', stroke: '#CBD5E1' },
  { id: 'red', label: 'Red', stroke: '#EF4444' },
  { id: 'green', label: 'Green', stroke: '#22C55E' },
  { id: 'blue', label: 'Blue', stroke: '#3B82F6' },
];

const SECONDARY_CHANNELS: { id: CurveChannel; label: string; stroke: string; secondary: true }[] = [
  { id: 'hueVsHue', label: 'H vs H', stroke: '#F59E0B', secondary: true },
  { id: 'hueVsSat', label: 'H vs S', stroke: '#EC4899', secondary: true },
  { id: 'hueVsLum', label: 'H vs L', stroke: '#38BDF8', secondary: true },
  { id: 'lumVsSat', label: 'L vs S', stroke: '#A78BFA', secondary: true },
  { id: 'satVsSat', label: 'S vs S', stroke: '#34D399', secondary: true },
  { id: 'satVsLum', label: 'S vs L', stroke: '#F472B6', secondary: true },
];

const ALL_CHANNELS = [...PRIMARY_CHANNELS, ...SECONDARY_CHANNELS];

const CURVE_PRESETS: { name: string; points: CurvePoint[] }[] = [
  { name: 'Linear', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
  { name: 'Film S', points: [{ x: 0, y: 0 }, { x: 0.25, y: 0.19 }, { x: 0.75, y: 0.82 }, { x: 1, y: 1 }] },
  { name: 'Matte Lift', points: [{ x: 0, y: 0.08 }, { x: 0.25, y: 0.24 }, { x: 0.75, y: 0.78 }, { x: 1, y: 0.96 }] },
  { name: 'High Contrast', points: [{ x: 0, y: 0 }, { x: 0.2, y: 0.1 }, { x: 0.8, y: 0.92 }, { x: 1, y: 1 }] },
];

const SECONDARY_PRESETS: { name: string; points: CurvePoint[] }[] = [
  { name: 'Neutral', points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] },
  { name: 'Warm Push', points: [{ x: 0, y: 0.5 }, { x: 0.12, y: 0.66 }, { x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }] },
  { name: 'Roll Highs', points: [{ x: 0, y: 0.5 }, { x: 0.65, y: 0.52 }, { x: 1, y: 0.32 }] },
  { name: 'Rich Mids', points: [{ x: 0, y: 0.45 }, { x: 0.5, y: 0.66 }, { x: 1, y: 0.45 }] },
];

export const CurvesEditor = memo(function CurvesEditor({
  curves,
  onChange,
  wide = false,
}: CurvesEditorProps) {
  const [channel, setChannel] = useState<CurveChannel>('master');
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [showRgbOverlay, setShowRgbOverlay] = useState<boolean>(true);
  const svgRef = useRef<SVGSVGElement>(null);
  const svgRectRef = useRef<DOMRect | null>(null);
  const rafRef = useRef<number>(0);
  const pendingCurvesRef = useRef<CurvesState | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const activeChannelMeta = ALL_CHANNELS.find((c) => c.id === channel) ?? PRIMARY_CHANNELS[0];
  const isSecondary = Boolean(activeChannelMeta.secondary);
  const points = curves[channel] ?? (isSecondary ? [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] : [{ x: 0, y: 0 }, { x: 1, y: 1 }]);

  const buildPath = (pts: CurvePoint[]) => {
    const lut = buildMonotonicSplineLUT(pts, 128);
    const cmds: string[] = [];
    for (let i = 0; i < lut.length; i++) {
      const x = (i / (lut.length - 1)) * 100;
      const y = (1 - lut[i]) * 100;
      cmds.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`);
    }
    return cmds.join(' ');
  };

  const polylinePath = useMemo(() => buildPath(points), [points]);

  const overlayPaths = useMemo(() => {
    if (isSecondary || !showRgbOverlay) return [];
    return (['red', 'green', 'blue', 'luma'] as const)
      .filter((ch) => ch !== channel)
      .map((ch) => {
        const meta = PRIMARY_CHANNELS.find((c) => c.id === ch)!;
        const pts = curves[ch] ?? [{ x: 0, y: 0 }, { x: 1, y: 1 }];
        return { id: ch, stroke: meta.stroke, d: buildPath(pts) };
      });
  }, [curves, channel, isSecondary, showRgbOverlay]);

  const setChannelPoints = (nextPts: CurvePoint[]) => {
    onChange({ ...curves, [channel]: nextPts });
  };

  const scheduleChannelPoints = (nextPts: CurvePoint[]) => {
    pendingCurvesRef.current = { ...curves, [channel]: nextPts };
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        if (pendingCurvesRef.current) {
          const next = pendingCurvesRef.current;
          pendingCurvesRef.current = null;
          onChangeRef.current(next);
        }
      });
    }
  };

  const flushPending = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (pendingCurvesRef.current) {
      const next = pendingCurvesRef.current;
      pendingCurvesRef.current = null;
      onChangeRef.current(next);
    }
  };

  const clientToNorm = (clientX: number, clientY: number): CurvePoint => {
    const rect = svgRectRef.current ?? svgRef.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
    return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    svgRectRef.current = svgRef.current?.getBoundingClientRect() ?? null;
    const pt = clientToNorm(e.clientX, e.clientY);
    let hitIdx = -1;
    let bestDist = 0.065;
    points.forEach((p, idx) => {
      const d = Math.hypot(p.x - pt.x, p.y - pt.y);
      if (d < bestDist) {
        bestDist = d;
        hitIdx = idx;
      }
    });

    if (hitIdx >= 0) {
      setSelectedIdx(hitIdx);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const next = [...points, pt].sort((a, b) => a.x - b.x);
    const newIdx = next.findIndex((p) => p.x === pt.x && p.y === pt.y);
    setChannelPoints(next);
    setSelectedIdx(newIdx);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (selectedIdx === null || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const pt = clientToNorm(e.clientX, e.clientY);
    const next = [...points];
    const isFirst = selectedIdx === 0;
    const isLast = selectedIdx === next.length - 1;
    const minX = isFirst ? 0 : next[selectedIdx - 1].x + 0.02;
    const maxX = isLast ? 1 : next[selectedIdx + 1].x - 0.02;
    next[selectedIdx] = {
      x: isFirst ? 0 : isLast ? 1 : Math.max(minX, Math.min(maxX, pt.x)),
      y: pt.y,
    };
    scheduleChannelPoints(next);
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    svgRectRef.current = null;
    flushPending();
  };

  const handleDeleteSelected = () => {
    if (selectedIdx === null || selectedIdx === 0 || selectedIdx === points.length - 1) return;
    const next = points.filter((_, idx) => idx !== selectedIdx);
    setChannelPoints(next);
    setSelectedIdx(null);
  };

  const selectedPoint = selectedIdx !== null ? points[selectedIdx] : null;

  return (
    <div className={wide ? 'grid grid-cols-[1fr_200px] gap-3 items-start h-full' : 'space-y-2'}>
      <div className="space-y-2">
        <div className="space-y-1">
          <div className="grid grid-cols-5 gap-0.5 p-0.5 rounded bg-[#101216] border border-[#303740]">
            {PRIMARY_CHANNELS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setChannel(c.id);
                  setSelectedIdx(null);
                }}
                className={`h-6 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                  channel === c.id ? 'liquid-glass-row-selected text-[#F0F2F5] border' : 'text-[#AAB1BA] hover:text-[#F0F2F5] border border-transparent'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-6 gap-0.5 p-0.5 rounded bg-[#101216] border border-[#303740]">
            {SECONDARY_CHANNELS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setChannel(c.id);
                  setSelectedIdx(null);
                }}
                className={`h-5 rounded text-[9px] font-medium transition-colors cursor-pointer ${
                  channel === c.id ? 'liquid-glass-row-selected text-[#F0F2F5] border' : 'text-[#737D88] hover:text-[#F0F2F5] border border-transparent'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div
          className={`relative rounded-md bg-[#15181D] border border-[#303740] overflow-hidden select-none ${
            wide ? 'h-48 w-full' : 'aspect-square w-full'
          }`}
        >
          <svg
            ref={svgRef}
            viewBox="-4 -4 108 108"
            preserveAspectRatio={wide ? 'none' : 'xMidYMid meet'}
            role="application"
            aria-label={`${activeChannelMeta.label} tone curve editor. Click to add point, drag to shape.`}
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerCancel={handleSvgPointerUp}
            onDoubleClick={handleDeleteSelected}
            className="w-full h-full cursor-crosshair block"
          >
            <rect x={0} y={0} width={100} height={100} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="0.35" />
            {[25, 50, 75].map((g) => (
              <g key={g}>
                <line x1={g} y1={0} x2={g} y2={100} stroke="rgba(255,255,255,0.08)" strokeWidth="0.3" />
                <line x1={0} y1={g} x2={100} y2={g} stroke="rgba(255,255,255,0.08)" strokeWidth="0.3" />
              </g>
            ))}
            {isSecondary ? (
              <line x1={0} y1={50} x2={100} y2={50} stroke="rgba(255,255,255,0.22)" strokeWidth="0.4" strokeDasharray="1.8 1.8" />
            ) : (
              <line x1={0} y1={100} x2={100} y2={0} stroke="rgba(255,255,255,0.16)" strokeWidth="0.35" strokeDasharray="1.8 1.8" />
            )}
            {overlayPaths.map((ov) => (
              <path
                key={ov.id}
                d={ov.d}
                fill="none"
                stroke={ov.stroke}
                strokeOpacity={0.34}
                strokeWidth="0.6"
                strokeLinecap="round"
              />
            ))}
            <path d={polylinePath} fill="none" stroke={activeChannelMeta.stroke} strokeWidth="0.95" strokeLinecap="round" />
            {points.map((p, idx) => (
              <circle
                key={`${idx}-${p.x}`}
                cx={p.x * 100}
                cy={(1 - p.y) * 100}
                r={selectedIdx === idx ? 2.6 : 1.95}
                fill={selectedIdx === idx ? '#F2F3F5' : '#08090B'}
                stroke={activeChannelMeta.stroke}
                strokeWidth="0.9"
              />
            ))}
          </svg>
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums">
          {selectedPoint ? (
            <span className="text-[#F0F2F5]">
              In {selectedPoint.x.toFixed(2)} · Out {selectedPoint.y.toFixed(2)}
            </span>
          ) : (
            <span className="text-[#737D88]">Click to add · Dbl-click removes</span>
          )}
          <div className="flex items-center gap-2 shrink-0">
            {!isSecondary && (
              <button
                type="button"
                onClick={() => setShowRgbOverlay((v) => !v)}
                className={`px-1.5 py-0.5 rounded text-[9px] border cursor-pointer ${
                  showRgbOverlay
                    ? 'bg-[#8298B0]/30 border-white/25 text-[#F0F2F5]'
                    : 'bg-transparent border-[#303740] text-[#737D88] hover:text-[#F0F2F5]'
                }`}
              >
                RGB Overlay
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setChannelPoints(isSecondary ? [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] : [{ x: 0, y: 0 }, { x: 1, y: 1 }]);
                setSelectedIdx(null);
              }}
              aria-label="Reset current curve"
              className="text-[#AAB1BA] hover:text-[#F0F2F5] flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {selectedPoint && selectedIdx !== 0 && selectedIdx !== points.length - 1 && (
          <button
            type="button"
            onClick={handleDeleteSelected}
            className="w-full h-6 rounded bg-[#191C21] border border-[#303740] hover:border-[#8298B0] text-[10px] text-[#F0F2F5] cursor-pointer"
          >
            Remove Selected Point
          </button>
        )}

        <div className={wide ? 'grid grid-cols-2 gap-1.5' : 'grid grid-cols-4 gap-1'}>
          {(isSecondary ? SECONDARY_PRESETS : CURVE_PRESETS).map((pr) => (
            <button
              key={pr.name}
              type="button"
              onClick={() => {
                setChannelPoints(pr.points.map((p) => ({ ...p })));
                setSelectedIdx(null);
              }}
              className="h-6 rounded bg-[#191C21] hover:bg-[#272D34] border border-[#303740] text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] transition-colors cursor-pointer"
            >
              {pr.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
});
