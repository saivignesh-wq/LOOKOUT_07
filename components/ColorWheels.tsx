import { memo, useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { ColorWheelValue } from '../engine/types';

interface SingleWheelProps {
  label: string;
  value: ColorWheelValue;
  onChange: (next: ColorWheelValue) => void;
  size?: 'compact' | 'large';
}

const SingleColorWheel = memo(function SingleColorWheel({
  label,
  value,
  onChange,
  size = 'compact',
}: SingleWheelProps) {
  const wheelRef = useRef<HTMLDivElement>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const rafRef = useRef<number>(0);
  const pendingRef = useRef<ColorWheelValue | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const scheduleChange = (next: ColorWheelValue) => {
    pendingRef.current = next;
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        if (pendingRef.current) {
          const val = pendingRef.current;
          pendingRef.current = null;
          onChangeRef.current(val);
        }
      });
    }
  };

  const flushChange = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (pendingRef.current) {
      const val = pendingRef.current;
      pendingRef.current = null;
      onChangeRef.current(val);
    }
  };

  const computeFromClient = (clientX: number, clientY: number, fine: boolean): ColorWheelValue | null => {
    const el = wheelRef.current;
    if (!el) return null;
    const rect = rectRef.current ?? el.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const radius = Math.max(1, rect.width * 0.5);
    let dx = (clientX - cx) / radius;
    let dy = (clientY - cy) / radius;
    if (fine) {
      dx = value.x + (dx - value.x) * 0.25;
      dy = value.y + (dy - value.y) * 0.25;
    }
    const mag = Math.hypot(dx, dy);
    if (mag > 1) {
      dx /= mag;
      dy /= mag;
    }
    return {
      ...value,
      x: Math.round(dx * 1000) / 1000,
      y: Math.round(dy * 1000) / 1000,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    rectRef.current = wheelRef.current?.getBoundingClientRect() ?? null;
    const next = computeFromClient(e.clientX, e.clientY, e.shiftKey);
    if (next) onChange(next);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const next = computeFromClient(e.clientX, e.clientY, e.shiftKey);
    if (next) scheduleChange(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    rectRef.current = null;
    flushChange();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.01 : 0.05;
    let nx = value.x;
    let ny = value.y;
    if (e.key === 'ArrowLeft') nx -= step;
    else if (e.key === 'ArrowRight') nx += step;
    else if (e.key === 'ArrowUp') ny -= step;
    else if (e.key === 'ArrowDown') ny += step;
    else return;
    e.preventDefault();
    const mag = Math.hypot(nx, ny);
    if (mag > 1) {
      nx /= mag;
      ny /= mag;
    }
    onChange({
      ...value,
      x: Math.round(nx * 1000) / 1000,
      y: Math.round(ny * 1000) / 1000,
    });
  };

  const dotLeft = 50 + value.x * 46;
  const dotTop = 50 + value.y * 46;
  const isModified = value.x !== 0 || value.y !== 0 || value.luma !== 0;

  return (
    <div className="rounded-md bg-[#15181D] border border-[#303740] p-2 flex flex-col items-center gap-1.5">
      <div className="w-full flex items-center justify-between">
        <span className="text-[11px] font-semibold text-[#F0F2F5]">{label}</span>
        <button
          type="button"
          onClick={() => onChange({ x: 0, y: 0, luma: 0 })}
          disabled={!isModified}
          aria-label={`Reset ${label} wheel`}
          title={`Reset ${label}`}
          className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] disabled:opacity-25 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>

      {/* Interactive Chromaticity Wheel */}
      <div
        ref={wheelRef}
        role="slider"
        tabIndex={0}
        aria-label={`${label} colour wheel (use drag or arrow keys, Shift for fine adjustment)`}
        aria-valuetext={`X ${value.x.toFixed(2)}, Y ${value.y.toFixed(2)}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={() => onChange({ ...value, x: 0, y: 0 })}
        onKeyDown={handleKeyDown}
        className={`relative rounded-full border border-white/20 cursor-crosshair select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 shadow-[inset_0_0_24px_rgba(0,0,0,0.85)] ${
          size === 'large' ? 'w-28 h-28' : 'w-24 h-24'
        }`}
        style={{
          background:
            'radial-gradient(circle at center, rgba(17,19,23,0.94) 0%, rgba(17,19,23,0.58) 45%, rgba(17,19,23,0.18) 100%), conic-gradient(from 90deg, rgba(220,90,75,0.68), rgba(215,180,75,0.58), rgba(85,195,110,0.6), rgba(70,185,205,0.62), rgba(85,115,220,0.68), rgba(195,85,195,0.65), rgba(220,90,75,0.68))',
        }}
      >
        <div className="pointer-events-none absolute inset-y-2 left-1/2 w-px bg-white/15 -translate-x-1/2" />
        <div className="pointer-events-none absolute inset-x-2 top-1/2 h-px bg-white/15 -translate-y-1/2" />
        <div className="pointer-events-none absolute inset-6 rounded-full border border-white/12" />
        <div
          className="pointer-events-none absolute w-3.5 h-3.5 -ml-[7px] -mt-[7px] rounded-full border-2 border-[#F2F3F5] bg-[#15181D]/80 shadow-[0_0_8px_rgba(0,0,0,0.9)]"
          style={{ left: `${dotLeft}%`, top: `${dotTop}%` }}
        />
      </div>

      {/* Luminance Master Ring Slider */}
      <div className="w-full space-y-0.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-[#AAB1BA]">Y Luma</span>
          <span className="font-mono tabular-nums text-[#F0F2F5]">{value.luma.toFixed(2)}</span>
        </div>
        <input
          type="range"
          min={-1}
          max={1}
          step={0.01}
          aria-label={`${label} luminance`}
          value={value.luma}
          onDoubleClick={() => onChange({ ...value, luma: 0 })}
          onChange={(e) => scheduleChange({ ...value, luma: Number(e.target.value) })}
          onPointerUp={flushChange}
          className="lookout-slider w-full"
        />
      </div>

      {/* Numeric Readout Inputs */}
      <div className="w-full grid grid-cols-2 gap-1 text-[10px] font-mono tabular-nums">
        <label className="flex items-center justify-between bg-[#15181D] border border-[#303740] rounded px-1.5 py-0.5">
          <span className="text-[#737D88]">X</span>
          <input
            type="number"
            min={-1}
            max={1}
            step={0.02}
            value={value.x}
            onChange={(e) => onChange({ ...value, x: Math.max(-1, Math.min(1, Number(e.target.value) || 0)) })}
            className="w-11 bg-transparent text-right text-[#F0F2F5] focus:outline-none"
          />
        </label>
        <label className="flex items-center justify-between bg-[#15181D] border border-[#303740] rounded px-1.5 py-0.5">
          <span className="text-[#737D88]">Y</span>
          <input
            type="number"
            min={-1}
            max={1}
            step={0.02}
            value={value.y}
            onChange={(e) => onChange({ ...value, y: Math.max(-1, Math.min(1, Number(e.target.value) || 0)) })}
            className="w-11 bg-transparent text-right text-[#F0F2F5] focus:outline-none"
          />
        </label>
      </div>
    </div>
  );
});

interface ColorWheelsState {
  shadows: ColorWheelValue;
  midtones: ColorWheelValue;
  highlights: ColorWheelValue;
  global?: ColorWheelValue;
  offset?: ColorWheelValue;
  liftWheel?: ColorWheelValue;
  gammaWheel?: ColorWheelValue;
  gainWheel?: ColorWheelValue;
}

interface ColorWheelsProps {
  wheels: ColorWheelsState;
  onChange: (next: ColorWheelsState) => void;
  layout?: 'vertical' | 'horizontal';
}

const NEUTRAL_WHEEL: ColorWheelValue = { x: 0, y: 0, luma: 0 };

export const ColorWheels = memo(function ColorWheels({
  wheels,
  onChange,
  layout = 'vertical',
}: ColorWheelsProps) {
  const [bank, setBank] = useState<'primary' | 'log'>('primary');
  const globalVal = wheels.global ?? NEUTRAL_WHEEL;
  const offsetVal = wheels.offset ?? NEUTRAL_WHEEL;
  const liftVal = wheels.liftWheel ?? NEUTRAL_WHEEL;
  const gammaVal = wheels.gammaWheel ?? NEUTRAL_WHEEL;
  const gainVal = wheels.gainWheel ?? NEUTRAL_WHEEL;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-0.5 rounded bg-[#101216] border border-[#303740]">
          <button
            type="button"
            onClick={() => setBank('primary')}
            className={`h-5 px-2 rounded text-[10px] font-medium cursor-pointer transition-colors ${
              bank === 'primary' ? 'bg-[#8298B0]/30 text-[#F0F2F5]' : 'text-[#AAB1BA] hover:text-[#F0F2F5]'
            }`}
          >
            Primary (Lift / Gamma / Gain / Offset)
          </button>
          <button
            type="button"
            onClick={() => setBank('log')}
            className={`h-5 px-2 rounded text-[10px] font-medium cursor-pointer transition-colors ${
              bank === 'log' ? 'bg-[#8298B0]/30 text-[#F0F2F5]' : 'text-[#AAB1BA] hover:text-[#F0F2F5]'
            }`}
          >
            Tonal Log (Global / Shadows / Mid / High)
          </button>
        </div>
        <button
          type="button"
          onClick={() =>
            onChange({
              shadows: { ...NEUTRAL_WHEEL },
              midtones: { ...NEUTRAL_WHEEL },
              highlights: { ...NEUTRAL_WHEEL },
              global: { ...NEUTRAL_WHEEL },
              offset: { ...NEUTRAL_WHEEL },
              liftWheel: { ...NEUTRAL_WHEEL },
              gammaWheel: { ...NEUTRAL_WHEEL },
              gainWheel: { ...NEUTRAL_WHEEL },
            })
          }
          className="text-[10px] text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer shrink-0"
        >
          Reset All 8 Wheels
        </button>
      </div>

      {bank === 'primary' ? (
        <div
          className={
            layout === 'horizontal'
              ? 'grid grid-cols-2 xl:grid-cols-4 gap-2'
              : 'grid grid-cols-1 gap-2'
          }
        >
          <SingleColorWheel
            label="Lift"
            value={liftVal}
            size="compact"
            onChange={(liftWheel) => onChange({ ...wheels, liftWheel })}
          />
          <SingleColorWheel
            label="Gamma"
            value={gammaVal}
            size="compact"
            onChange={(gammaWheel) => onChange({ ...wheels, gammaWheel })}
          />
          <SingleColorWheel
            label="Gain"
            value={gainVal}
            size="compact"
            onChange={(gainWheel) => onChange({ ...wheels, gainWheel })}
          />
          <SingleColorWheel
            label="Offset"
            value={offsetVal}
            size="compact"
            onChange={(offset) => onChange({ ...wheels, offset })}
          />
        </div>
      ) : (
        <div
          className={
            layout === 'horizontal'
              ? 'grid grid-cols-2 xl:grid-cols-4 gap-2'
              : 'grid grid-cols-1 gap-2'
          }
        >
          <SingleColorWheel
            label="Global"
            value={globalVal}
            size="compact"
            onChange={(global) => onChange({ ...wheels, global })}
          />
          <SingleColorWheel
            label="Shadows"
            value={wheels.shadows}
            size="compact"
            onChange={(shadows) => onChange({ ...wheels, shadows })}
          />
          <SingleColorWheel
            label="Midtones"
            value={wheels.midtones}
            size="compact"
            onChange={(midtones) => onChange({ ...wheels, midtones })}
          />
          <SingleColorWheel
            label="Highlights"
            value={wheels.highlights}
            size="compact"
            onChange={(highlights) => onChange({ ...wheels, highlights })}
          />
        </div>
      )}
    </div>
  );
});
