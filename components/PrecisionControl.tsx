import { memo, useEffect, useRef, useState } from 'react';
import { Copy, Diamond, Link2, Link2Off, RotateCcw } from 'lucide-react';
import { framesToTimecode, timecodeToFrames } from '../engine/timelineLogic';

let numericClipboardValue: number | null = null;
let colorClipboardValue: string | null = null;

export function copyNumericValue(value: number): void {
  if (!Number.isFinite(value)) return;
  numericClipboardValue = value;
  try {
    void navigator?.clipboard?.writeText(String(value));
  } catch {
    // Fallback internal clipboard remains valid
  }
}

export function readNumericClipboard(): number | null {
  return numericClipboardValue;
}

export interface PrecisionSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit?: string;
  tooltip?: string;
  showBounds?: boolean;
  linked?: boolean;
  onToggleLinked?: () => void;
  onChange: (val: number) => void;
  keyframeActive?: boolean;
  onToggleKeyframe?: () => void;
  disabled?: boolean;
  precision?: number;
}

/**
 * Pure helper for horizontal pointer-drag scrubbing on numerical fields.
 * Right drag increases, left drag decreases, Shift reduces sensitivity for fine adjustment,
 * and output is strictly clamped to [min, max] and rounded to precision.
 */
export function computeScrubValue(params: {
  startValue: number;
  deltaX: number;
  min: number;
  max: number;
  step: number;
  precision: number;
  fine?: boolean;
  pixelsPerStep?: number;
}): number {
  const { startValue, deltaX, min, max, step, precision, fine = false, pixelsPerStep = 3 } = params;
  const fineMult = fine ? 0.1 : 1;
  const effectiveStep = step > 0 ? step : 1;
  const rawSteps = (deltaX / Math.max(1, pixelsPerStep)) * fineMult;
  const next = fine
    ? startValue + rawSteps * effectiveStep
    : startValue + Math.round(rawSteps) * effectiveStep;
  const clamped = Math.max(min, Math.min(max, next));
  const factor = 10 ** Math.max(0, precision + (fine ? 1 : 0));
  return Math.round(clamped * factor) / factor;
}

/**
 * LOOKOUT Machined Graphite Precision Slider (Edit, Colour, Fusion & Audio)
 * - Recessed brushed groove with restrained blue/cyan active fill and machined metallic cap
 * - Continuous drag adjustment on both slider track and scrub label
 * - Shift + Drag for 0.1x ultra-fine micro-adjustments
 * - Direct synchronized numerical entry in recessed inset readout field
 * - Double-click reset + dedicated Reset-to-default button
 * - rAF-coalesced updates for zero React drag lag
 */
export const PrecisionSlider = memo(function PrecisionSlider({
  label,
  value,
  min,
  max,
  step,
  defaultValue,
  unit = '',
  tooltip,
  showBounds = false,
  linked,
  onToggleLinked,
  onChange,
  keyframeActive,
  onToggleKeyframe,
  disabled = false,
  precision,
}: PrecisionSliderProps) {
  const decimals = precision !== undefined ? Math.max(0, precision) : step < 0.05 ? 2 : step < 1 ? 1 : 0;
  const formatVal = (v: number) => {
    if (!Number.isFinite(v)) return String(defaultValue);
    const rounded = Number(v.toFixed(decimals));
    return Object.is(rounded, -0) ? '0' : decimals > 0 ? rounded.toFixed(decimals) : String(rounded);
  };

  const [localVal, setLocalVal] = useState(value);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const rafRef = useRef(0);
  const pendingValRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  const shiftHeldRef = useRef(false);
  const anchorValRef = useRef(value);
  const scrubStartXRef = useRef(0);
  const scrubStartValRef = useRef(value);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!dragging) {
      setLocalVal(value);
    }
  }, [value, dragging]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const quantize = (v: number, fine = false): number => {
    const clamped = Math.max(min, Math.min(max, v));
    const qStep = fine ? step * 0.1 : step;
    if (qStep <= 0) return clamped;
    return Number((Math.round(clamped / qStep) * qStep).toFixed(Math.max(decimals + (fine ? 1 : 0), 3)));
  };

  const scheduleChange = (next: number) => {
    setLocalVal(next);
    pendingValRef.current = next;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      if (pendingValRef.current !== null) {
        const v = pendingValRef.current;
        pendingValRef.current = null;
        onChangeRef.current(v);
      }
    });
  };

  const commitImmediate = (next: number) => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    pendingValRef.current = null;
    const clamped = Math.max(min, Math.min(max, next));
    setLocalVal(clamped);
    onChangeRef.current(clamped);
  };

  const span = Math.max(1e-6, max - min);
  const fillPct = Math.max(0, Math.min(100, ((localVal - min) / span) * 100));
  const defaultPct = Math.max(0, Math.min(100, ((defaultValue - min) / span) * 100));
  const isModified = Math.abs(localVal - defaultValue) > Math.max(step * 0.25, 1e-4);

  const readoutScrubRef = useRef<{ startX: number; startVal: number; moved: boolean } | null>(null);

  const handleLabelPointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    e.stopPropagation();
    if (e.detail >= 2) {
      commitImmediate(defaultValue);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubStartXRef.current = e.clientX;
    scrubStartValRef.current = localVal;
    setDragging(true);
  };

  const handleLabelPointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.stopPropagation();
    const dx = e.clientX - scrubStartXRef.current;
    const sensitivity = e.shiftKey ? 0.0012 : 0.0055;
    const next = quantize(scrubStartValRef.current + dx * span * sensitivity, e.shiftKey);
    scheduleChange(next);
  };

  const handleLabelPointerUp = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    if (pendingValRef.current !== null) {
      commitImmediate(pendingValRef.current);
    }
  };

  const handleReadoutPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editingText !== null) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    readoutScrubRef.current = { startX: e.clientX, startVal: localVal, moved: false };
  };

  const handleReadoutPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = readoutScrubRef.current;
    if (!s || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - s.startX;
    if (!s.moved && Math.abs(dx) < 3) return;
    s.moved = true;
    setDragging(true);
    e.stopPropagation();
    const sensitivity = e.shiftKey ? 0.0012 : 0.005;
    const next = quantize(s.startVal + dx * span * sensitivity, e.shiftKey);
    scheduleChange(next);
  };

  const handleReadoutPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = readoutScrubRef.current;
    readoutScrubRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (s?.moved) {
      setDragging(false);
      if (pendingValRef.current !== null) {
        commitImmediate(pendingValRef.current);
      }
    } else if (s) {
      setEditingText(formatVal(localVal));
    }
  };

  const titleHint = tooltip
    ? `${tooltip} · Drag label/slider · Shift+Drag for fine control · Double-click to reset (${formatVal(defaultValue)}${unit})`
    : `Drag to adjust · Shift+Drag for fine precision · Double-click to reset (${formatVal(defaultValue)}${unit})`;

  const isBipolar = min < 0 && max > 0 && Math.abs(defaultValue) < 1e-4;
  const barLeft = isBipolar ? Math.min(defaultPct, fillPct) : 0;
  const barWidth = isBipolar ? Math.abs(fillPct - defaultPct) : fillPct;

  return (
    <div
      className={`space-y-0.5 group/slider ${disabled ? 'opacity-45 pointer-events-none' : ''}`}
      title={titleHint}
      data-disabled={disabled ? 'true' : 'false'}
    >
      <div className="flex items-center justify-between gap-2 min-h-[20px]">
        <div className="flex items-center gap-1 min-w-0">
          {onToggleKeyframe && (
            <button
              type="button"
              disabled={disabled}
              onClick={onToggleKeyframe}
              title={keyframeActive ? 'Remove keyframe at playhead' : 'Add keyframe at playhead'}
              aria-label={`Toggle keyframe for ${label}`}
              className={`w-3.5 h-3.5 flex items-center justify-center rounded-[3px] cursor-pointer transition-colors shrink-0 ${
                keyframeActive ? 'text-[#9EB2C8]' : 'text-[#66707D] hover:text-[#DCE2EA]'
              }`}
            >
              <Diamond className={`w-2.5 h-2.5 ${keyframeActive ? 'fill-[#9EB2C8]' : ''}`} />
            </button>
          )}
          <span
            onPointerDown={handleLabelPointerDown}
            onPointerMove={handleLabelPointerMove}
            onPointerUp={handleLabelPointerUp}
            onDoubleClick={() => commitImmediate(defaultValue)}
            className="text-[11px] font-normal text-[#B0B7C2] group-hover/slider:text-[#ECEFF4] truncate cursor-ew-resize select-none transition-colors"
          >
            {label}
          </span>
          {onToggleLinked && (
            <button
              type="button"
              disabled={disabled}
              onClick={onToggleLinked}
              title={linked ? 'Unlink parameter' : 'Link parameter'}
              aria-label={`Toggle link for ${label}`}
              className={`w-4 h-4 rounded-[3px] flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
                linked ? 'text-[#DCE2EA] bg-white/[0.08]' : 'text-[#737C89] hover:text-[#DCE2EA] hover:bg-white/[0.05]'
              }`}
            >
              {linked ? <Link2 className="w-3 h-3" /> : <Link2Off className="w-3 h-3" />}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isModified && !disabled && (
            <button
              type="button"
              onClick={() => commitImmediate(defaultValue)}
              title={`Reset ${label} to ${formatVal(defaultValue)}${unit}`}
              aria-label={`Reset ${label}`}
              className="w-4 h-4 rounded-[3px] flex items-center justify-center text-[#788290] hover:text-[#F2F4F7] hover:bg-white/[0.06] cursor-pointer transition-colors"
            >
              <RotateCcw className="w-2.5 h-2.5" />
            </button>
          )}
          <div
            onPointerDown={handleReadoutPointerDown}
            onPointerMove={handleReadoutPointerMove}
            onPointerUp={handleReadoutPointerUp}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setEditingText(formatVal(localVal));
            }}
            title="Click to edit · Drag horizontally to scrub · Shift+Drag for fine precision"
            className={`flex items-center px-1.5 h-[19px] rounded-[3px] border transition-colors select-none ${
              editingText !== null
                ? 'bg-[#111418] border-[#8FA3B8]/80 cursor-text'
                : dragging
                  ? 'bg-[#1A1F26] border-[#8FA3B8]/60 cursor-ew-resize'
                  : 'bg-white/[0.025] border-transparent hover:border-white/[0.12] hover:bg-white/[0.04] cursor-ew-resize'
            }`}
          >
            {editingText !== null ? (
              <input
                type="text"
                inputMode="decimal"
                autoFocus
                disabled={disabled}
                aria-label={`${label} value`}
                value={editingText}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => {
                  const next = e.target.value;
                  // Allow numeric drafts including leading minus and decimal point
                  if (/^-?\d*\.?\d*$/.test(next)) setEditingText(next);
                }}
                onBlur={() => {
                  const parsed = Number.parseFloat(editingText);
                  if (Number.isFinite(parsed)) {
                    commitImmediate(parsed);
                  }
                  setEditingText(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const parsed = Number.parseFloat(editingText);
                    if (Number.isFinite(parsed)) commitImmediate(parsed);
                    setEditingText(null);
                    (e.currentTarget as HTMLInputElement).blur();
                  } else if (e.key === 'Escape') {
                    setEditingText(null);
                    (e.currentTarget as HTMLInputElement).blur();
                  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    const dir = e.key === 'ArrowUp' ? 1 : -1;
                    const mult = e.shiftKey ? 0.1 : e.altKey ? 10 : 1;
                    commitImmediate(quantize(localVal + dir * step * mult, e.shiftKey));
                    setEditingText(null);
                  } else if (e.key === 'Home') {
                    e.preventDefault();
                    commitImmediate(min);
                    setEditingText(null);
                  } else if (e.key === 'End') {
                    e.preventDefault();
                    commitImmediate(max);
                    setEditingText(null);
                  }
                }}
                className="w-11 bg-transparent text-right text-[10.5px] font-mono tabular-nums text-[#FFFFFF] focus:outline-none"
              />
            ) : (
              <span
                aria-label={`${label} value`}
                className="min-w-[38px] text-right text-[10.5px] font-mono tabular-nums text-[#DCE2EA] group-hover/slider:text-[#FFFFFF]"
              >
                {formatVal(localVal)}
              </span>
            )}
            {unit && (
              <span className="text-[9px] font-mono text-[#6F7886] ml-0.5 select-none">{unit}</span>
            )}
          </div>
        </div>
      </div>

      {/* Thin 2px Precision Track with Subtle Active Fill & Default Tick */}
      <div className="relative h-[14px] flex items-center">
        <div className="pointer-events-none absolute inset-x-0 h-[2px] rounded-[1px] overflow-hidden bg-[#262C35]">
          <div
            className="absolute top-0 bottom-0"
            style={{
              left: `${barLeft}%`,
              width: `${barWidth}%`,
              backgroundColor: isModified ? '#8FA3B8' : '#535F6E',
            }}
          />
        </div>
        {/* Default-value tick */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-px h-[6px] bg-[#6B7583]/70"
          style={{ left: `calc(${defaultPct}% - 0.5px)` }}
        />
        <input
          type="range"
          min={min}
          max={max}
          step={step * 0.1}
          disabled={disabled}
          value={localVal}
          onPointerDown={(e) => {
            e.stopPropagation();
            shiftHeldRef.current = e.shiftKey;
            anchorValRef.current = localVal;
            setDragging(true);
          }}
          onPointerUp={() => {
            shiftHeldRef.current = false;
            setDragging(false);
            if (pendingValRef.current !== null) {
              commitImmediate(pendingValRef.current);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Home') {
              e.preventDefault();
              commitImmediate(min);
            } else if (e.key === 'End') {
              e.preventDefault();
              commitImmediate(max);
            }
          }}
          onDoubleClick={() => commitImmediate(defaultValue)}
          onChange={(e) => {
            const raw = Number.parseFloat(e.target.value);
            if (!Number.isFinite(raw)) return;
            const next = shiftHeldRef.current
              ? quantize(anchorValRef.current + (raw - anchorValRef.current) * 0.18, true)
              : quantize(raw, false);
            scheduleChange(next);
          }}
          className="lookout-slider lookout-slider-overlay relative z-10 w-full"
        />
      </div>

      {showBounds && (
        <div className="flex items-center justify-between text-[8.5px] font-mono tabular-nums text-[#5F6875] -mt-0.5">
          <span>
            {formatVal(min)}
            {unit}
          </span>
          <span>
            {formatVal(max)}
            {unit}
          </span>
        </div>
      )}
    </div>
  );
});

export interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit?: string;
  size?: number;
  accent?: 'blue' | 'cyan' | 'neutral';
  tooltip?: string;
  onChange: (val: number) => void;
}

/**
 * LOOKOUT Physical Machined Graphite Rotary Knob
 * - Interactive vertical pointer drag (Shift+Drag for 0.1x precision)
 * - Double-click to reset to defaultValue
 * - Click numeric readout to type exact value
 * - Full keyboard control (ArrowUp/Down/Left/Right, Home/End, Escape)
 */
export const RotaryKnob = memo(function RotaryKnob({
  label,
  value,
  min,
  max,
  step,
  defaultValue,
  unit = '',
  size = 44,
  accent = 'blue',
  tooltip,
  onChange,
}: RotaryKnobProps) {
  const decimals = step < 0.05 ? 2 : step < 1 ? 1 : 0;
  const formatVal = (v: number) => Number(v.toFixed(decimals)).toString();

  const [localVal, setLocalVal] = useState(value);
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const startYRef = useRef(0);
  const startValRef = useRef(value);
  const rafRef = useRef(0);
  const pendingRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!dragging) setLocalVal(value);
  }, [value, dragging]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const span = Math.max(1e-6, max - min);
  const norm = Math.max(0, Math.min(1, (localVal - min) / span));
  const defaultNorm = Math.max(0, Math.min(1, (defaultValue - min) / span));
  const isModified = Math.abs(localVal - defaultValue) > Math.max(step * 0.25, 1e-4);

  const quantize = (v: number, fine = false): number => {
    const clamped = Math.max(min, Math.min(max, v));
    const qStep = fine ? step * 0.1 : step;
    if (qStep <= 0) return clamped;
    return Number((Math.round(clamped / qStep) * qStep).toFixed(Math.max(decimals + (fine ? 1 : 0), 3)));
  };

  const scheduleChange = (next: number) => {
    setLocalVal(next);
    pendingRef.current = next;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      if (pendingRef.current !== null) {
        const v = pendingRef.current;
        pendingRef.current = null;
        onChangeRef.current(v);
      }
    });
  };

  const commit = (next: number) => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    pendingRef.current = null;
    const clamped = Math.max(min, Math.min(max, next));
    setLocalVal(clamped);
    onChangeRef.current(clamped);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.detail >= 2) {
      commit(defaultValue);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    startYRef.current = e.clientY;
    startValRef.current = localVal;
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const dy = startYRef.current - e.clientY;
    const sensitivity = e.shiftKey ? 0.0014 : 0.0062;
    scheduleChange(quantize(startValRef.current + dy * span * sensitivity, e.shiftKey));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    if (pendingRef.current !== null) {
      commit(pendingRef.current);
    }
  };

  // Sweep from -135 deg to +135 deg (270 deg total travel)
  const startAngleDeg = -135;
  const sweepDeg = 270;
  const currentAngleDeg = startAngleDeg + norm * sweepDeg;

  const cx = size / 2;
  const cy = size / 2;
  const trackR = size * 0.41;
  const capR = size * 0.30;

  const polar = (angleDeg: number, r: number) => {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };

  const arcPath = (fromDeg: number, toDeg: number, r: number) => {
    if (Math.abs(toDeg - fromDeg) < 0.5) return '';
    const start = polar(fromDeg, r);
    const end = polar(toDeg, r);
    const largeArc = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
    const sweep = toDeg > fromDeg ? 1 : 0;
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${largeArc} ${sweep} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  };

  const isBipolar = min < 0 && max > 0 && Math.abs(defaultValue) < 1e-4;
  const anchorDeg = isBipolar ? startAngleDeg + defaultNorm * sweepDeg : startAngleDeg;
  const activeFrom = Math.min(anchorDeg, currentAngleDeg);
  const activeTo = Math.max(anchorDeg, currentAngleDeg);
  const indicatorInner = polar(currentAngleDeg, capR * 0.35);
  const indicatorOuter = polar(currentAngleDeg, capR * 0.88);

  return (
    <div
      className="flex flex-col items-center gap-1 select-none"
      title={
        tooltip ??
        `${label}: ${formatVal(localVal)}${unit} · Drag vertically · Shift+Drag for fine control · Double-click to reset`
      }
    >
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={localVal}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onKeyDown={(e) => {
          const fine = e.shiftKey;
          const delta = fine ? step * 0.1 : step;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            e.preventDefault();
            commit(quantize(localVal + delta, fine));
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            e.preventDefault();
            commit(quantize(localVal - delta, fine));
          } else if (e.key === 'Home') {
            e.preventDefault();
            commit(min);
          } else if (e.key === 'End') {
            e.preventDefault();
            commit(max);
          } else if (e.key === 'Backspace' || e.key === 'Delete') {
            e.preventDefault();
            commit(defaultValue);
          }
        }}
        className="relative cursor-ns-resize rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        style={{ width: size, height: size }}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block overflow-visible">
          {/* Flat Industrial Track Ring */}
          <path
            d={arcPath(startAngleDeg, startAngleDeg + sweepDeg, trackR)}
            fill="none"
            stroke="#272D34"
            strokeWidth={2.2}
            strokeLinecap="round"
          />
          {/* Active Parameter Arc */}
          {Math.abs(activeTo - activeFrom) > 0.5 && (
            <path
              d={arcPath(activeFrom, activeTo, trackR)}
              fill="none"
              stroke={isModified ? '#8298B0' : '#737D88'}
              strokeWidth={2.4}
              strokeLinecap="round"
            />
          )}
          {/* Flat Graphite Dial Center */}
          <circle
            cx={cx}
            cy={cy}
            r={capR}
            fill="#20252B"
            stroke="#303740"
            strokeWidth={1}
          />
          {/* Indicator Pointer */}
          <line
            x1={indicatorInner.x}
            y1={indicatorInner.y}
            x2={indicatorOuter.x}
            y2={indicatorOuter.y}
            stroke={isModified ? '#FFFFFF' : '#CBD2DC'}
            strokeWidth={1.85}
            strokeLinecap="round"
          />
        </svg>
      </div>

      <span className="text-[10px] font-medium text-[#AAB1BA] leading-none">
        {label}
      </span>

      {editing !== null ? (
        <input
          type="text"
          autoFocus
          value={editing}
          onChange={(e) => setEditing(e.target.value)}
          onBlur={() => {
            const parsed = Number.parseFloat(editing);
            if (Number.isFinite(parsed)) commit(parsed);
            setEditing(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const parsed = Number.parseFloat(editing);
              if (Number.isFinite(parsed)) commit(parsed);
              setEditing(null);
            } else if (e.key === 'Escape') {
              setEditing(null);
            }
          }}
          className="graphite-well w-12 h-4 px-1 text-center text-[9px] font-mono tabular-nums text-[#ECEEF2] focus:outline-none focus:border-white/50"
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(formatVal(localVal))}
          className="text-[9px] font-mono tabular-nums text-[#CBD1DC] hover:text-white px-1 rounded cursor-text"
        >
          {formatVal(localVal)}
          {unit}
        </button>
      )}
    </div>
  );
});

export interface TactileToggleProps {
  label?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  tooltip?: string;
  size?: 'sm' | 'md';
}

/**
 * LOOKOUT Physical Machined Graphite Toggle Switch
 * Recessed dark well with raised metallic toggle thumb and crisp blue LED status bar.
 */
export const TactileToggle = memo(function TactileToggle({
  label,
  checked,
  onChange,
  disabled = false,
  tooltip,
  size = 'sm',
}: TactileToggleProps) {
  const trackCls = size === 'md' ? 'w-9 h-5' : 'w-8 h-4';
  const thumbCls = size === 'md' ? 'w-3.5 h-3.5' : 'w-3 h-3';
  const translateCls =
    size === 'md'
      ? checked
        ? 'translate-x-[17px]'
        : 'translate-x-[2px]'
      : checked
        ? 'translate-x-[15px]'
        : 'translate-x-[2px]';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ?? 'Toggle switch'}
      disabled={disabled}
      title={tooltip}
      onClick={() => !disabled && onChange(!checked)}
      className={`inline-flex items-center gap-2 select-none ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
      }`}
    >
      {label && <span className="text-[11.5px] text-[#AAB1BA]">{label}</span>}
      <span
        className={`relative inline-flex items-center rounded-full border transition-colors ${trackCls} ${
          checked
            ? 'bg-[#8298B0] border-[#96ACC4]'
            : 'bg-[#15181D] border-[#303740]'
        }`}
      >
        <span
          className={`inline-block rounded-full transition-transform duration-150 ${thumbCls} ${translateCls} ${
            checked ? 'bg-[#FFFFFF]' : 'bg-[#AAB1BA]'
          }`}
        />
      </span>
    </button>
  );
});

export interface JogShuttleDialProps {
  onStepFrames: (delta: number) => void;
  disabled?: boolean;
  size?: number;
}

/**
 * LOOKOUT Machined Hardware Jog/Shuttle Control
 * - Drag horizontally or around the knurled dial to jog frame-by-frame
 * - Shift+Drag for fast 5-frame shuttle scrub
 * - Mouse wheel steps +/- 1 frame
 */
export const JogShuttleDial = memo(function JogShuttleDial({
  onStepFrames,
  disabled = false,
  size = 28,
}: JogShuttleDialProps) {
  const [angle, setAngle] = useState(0);
  const startXRef = useRef(0);
  const accumRef = useRef(0);
  const onStepRef = useRef(onStepFrames);
  onStepRef.current = onStepFrames;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    startXRef.current = e.clientX;
    accumRef.current = 0;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - startXRef.current;
    startXRef.current = e.clientX;
    accumRef.current += dx;
    const pxPerStep = e.shiftKey ? 4 : 8;
    const steps = Math.trunc(accumRef.current / pxPerStep);
    if (steps !== 0) {
      accumRef.current -= steps * pxPerStep;
      const mult = e.shiftKey ? 5 : 1;
      setAngle((a) => (a + steps * 16) % 360);
      onStepRef.current(steps * mult);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="Jog Shuttle Wheel"
      aria-valuenow={Math.round(angle)}
      title="Jog / Shuttle Wheel · Drag left/right to step frames · Shift+Drag for 5x shuttle · Wheel to jog"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={(e) => {
        if (disabled) return;
        e.preventDefault();
        const dir = e.deltaY > 0 ? 1 : -1;
        setAngle((a) => (a + dir * 18) % 360);
        onStepRef.current(dir * (e.shiftKey ? 5 : 1));
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setAngle((a) => (a + 18) % 360);
          onStepRef.current(e.shiftKey ? 5 : 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setAngle((a) => (a - 18) % 360);
          onStepRef.current(e.shiftKey ? -5 : -1);
        }
      }}
      className={`relative rounded-full flex items-center justify-center select-none shrink-0 bg-[#20252B] border border-[#303740] hover:border-[#8298B0] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#8298B0] ${
        disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-ew-resize'
      }`}
      style={{
        width: size,
        height: size,
      }}
    >
      <div
        className="w-full h-full rounded-full relative transition-transform duration-75"
        style={{ transform: `rotate(${angle}deg)` }}
      >
        <span className="absolute left-1/2 top-[3px] -translate-x-1/2 w-[2px] h-[5px] rounded-full bg-[#FFFFFF]" />
        <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#15181D] border border-[#303740]" />
      </div>
    </div>
  );
});

export interface ScrubNumberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  precision?: number;
  defaultValue?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  testId?: string;
  rightSlot?: React.ReactNode;
  keyframeActive?: boolean;
  onToggleKeyframe?: () => void;
}

/**
 * Professional draggable numerical control (Premiere / Resolve / After Effects workflow):
 * - Click and drag horizontally directly on the numerical field (or its label) to scrub
 * - Hold Shift while dragging for 0.1x ultra-fine micro-adjustments
 * - Click (without drag) or double-click the value field to type an exact value directly
 * - Double-click label to reset to defaultValue; ArrowUp/ArrowDown to step precisely
 * - rAF-coalesced pointer updates for responsive 60fps real-time preview feedback
 */
export const ScrubNumberField = memo(function ScrubNumberField({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  precision,
  defaultValue,
  disabled = false,
  onChange,
  testId,
  rightSlot,
  keyframeActive,
  onToggleKeyframe,
}: ScrubNumberFieldProps) {
  const inferredPrecision =
    precision !== undefined
      ? precision
      : step < 0.01
        ? 3
        : step < 0.1
          ? 2
          : step < 1
            ? 1
            : 0;

  const [localVal, setLocalVal] = useState(value);
  const [draft, setDraft] = useState<string | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const scrubRef = useRef<{ startX: number; startVal: number; moved: boolean } | null>(null);
  const rafRef = useRef(0);
  const pendingRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!isScrubbing) {
      setLocalVal(value);
    }
  }, [value, isScrubbing]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const clampVal = (v: number) => {
    const clamped = Math.max(min, Math.min(max, v));
    const factor = 10 ** inferredPrecision;
    return Math.round(clamped * factor) / factor;
  };

  const scheduleChange = (next: number) => {
    setLocalVal(next);
    pendingRef.current = next;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      if (pendingRef.current !== null) {
        const v = pendingRef.current;
        pendingRef.current = null;
        onChangeRef.current(v);
      }
    });
  };

  const commitImmediate = (next: number) => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    pendingRef.current = null;
    const clamped = clampVal(next);
    setLocalVal(clamped);
    onChangeRef.current(clamped);
  };

  const commitDraft = () => {
    if (draft === null) return;
    const parsed = parseFloat(draft.replace(/[^\d.+-]/g, ''));
    setDraft(null);
    if (Number.isFinite(parsed)) {
      commitImmediate(parsed);
    }
  };

  const beginFieldScrub = (e: React.PointerEvent<HTMLElement>) => {
    if (disabled || draft !== null) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubRef.current = { startX: e.clientX, startVal: localVal, moved: false };
  };

  const moveFieldScrub = (e: React.PointerEvent<HTMLElement>) => {
    const s = scrubRef.current;
    if (!s || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - s.startX;
    if (!s.moved && Math.abs(dx) < 3) return;
    s.moved = true;
    setIsScrubbing(true);
    e.stopPropagation();
    const next = computeScrubValue({
      startValue: s.startVal,
      deltaX: dx,
      min,
      max,
      step,
      precision: inferredPrecision,
      fine: e.shiftKey,
      pixelsPerStep: 3,
    });
    scheduleChange(next);
  };

  const endFieldScrub = (e: React.PointerEvent<HTMLElement>, openEditOnClick: boolean) => {
    const s = scrubRef.current;
    scrubRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (s?.moved) {
      setIsScrubbing(false);
      if (pendingRef.current !== null) {
        commitImmediate(pendingRef.current);
      }
    } else if (s && openEditOnClick) {
      setDraft(localVal.toFixed(inferredPrecision));
    }
  };

  const isModified = defaultValue !== undefined && Math.abs(localVal - defaultValue) > Math.max(step * 0.25, 1e-4);

  return (
    <div className={`space-y-1 min-w-0 ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1 min-w-0">
          {onToggleKeyframe && (
            <button
              type="button"
              onClick={onToggleKeyframe}
              title={keyframeActive ? 'Remove keyframe at playhead' : 'Add keyframe at playhead'}
              aria-label={`Toggle keyframe for ${label}`}
              className={`w-4 h-4 flex items-center justify-center rounded-[5px] cursor-pointer transition-colors shrink-0 ${
                keyframeActive ? 'text-[#8298B0]' : 'text-[#AAB1BA] hover:text-[#FFFFFF]'
              }`}
            >
              <Diamond className={`w-3 h-3 ${keyframeActive ? 'fill-[#8298B0]' : ''}`} />
            </button>
          )}
          <span
            onPointerDown={beginFieldScrub}
            onPointerMove={moveFieldScrub}
            onPointerUp={(e) => endFieldScrub(e, false)}
            onDoubleClick={() => {
              if (defaultValue !== undefined) commitImmediate(defaultValue);
            }}
            title="Drag horizontally to scrub · Shift+Drag for fine control · Double-click to reset"
            className="text-[11px] font-medium text-[#AAB1BA] hover:text-[#F0F2F5] truncate cursor-ew-resize select-none transition-colors"
          >
            {label}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {isModified && defaultValue !== undefined && (
            <button
              type="button"
              onClick={() => commitImmediate(defaultValue)}
              title={`Reset ${label} to ${defaultValue.toFixed(inferredPrecision)}${unit}`}
              aria-label={`Reset ${label}`}
              className="w-4 h-4 rounded-[6px] flex items-center justify-center text-[#CBD2DC] hover:text-[#FFFFFF] cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
          {rightSlot}
        </div>
      </div>
      <div
        data-scrubbing={isScrubbing ? 'true' : 'false'}
        className={`h-7 rounded-[6px] bg-[#15181D] border flex items-center overflow-hidden transition-colors ${
          draft !== null
            ? 'border-[#8298B0]'
            : isScrubbing
              ? 'border-[#8298B0] bg-[#20252B]'
              : 'border-[#303740] hover:border-[#3E4753]'
        }`}
      >
        {draft !== null ? (
          <input
            type="text"
            inputMode="decimal"
            autoFocus
            data-testid={testId}
            aria-label={label}
            value={draft}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitDraft();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                setDraft(null);
                e.currentTarget.blur();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                const next = clampVal(localVal + step * (e.shiftKey ? 0.1 : 1));
                commitImmediate(next);
                setDraft(next.toFixed(inferredPrecision));
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                const next = clampVal(localVal - step * (e.shiftKey ? 0.1 : 1));
                commitImmediate(next);
                setDraft(next.toFixed(inferredPrecision));
              }
            }}
            className="w-full min-w-0 bg-transparent px-2 text-[11px] font-mono tabular-nums text-white focus:outline-none"
          />
        ) : (
          <div
            role="spinbutton"
            tabIndex={disabled ? -1 : 0}
            data-testid={testId}
            aria-label={label}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={localVal}
            onPointerDown={beginFieldScrub}
            onPointerMove={moveFieldScrub}
            onPointerUp={(e) => endFieldScrub(e, true)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setDraft(localVal.toFixed(inferredPrecision));
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
                e.preventDefault();
                copyNumericValue(localVal);
              } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
                const pasted = readNumericClipboard();
                if (pasted !== null) {
                  e.preventDefault();
                  commitImmediate(pasted);
                }
              } else if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setDraft(localVal.toFixed(inferredPrecision));
              } else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                e.preventDefault();
                commitImmediate(localVal + step * (e.shiftKey ? 0.1 : 1));
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                e.preventDefault();
                commitImmediate(localVal - step * (e.shiftKey ? 0.1 : 1));
              } else if (/^[\d.-]$/.test(e.key)) {
                setDraft(e.key);
              }
            }}
            title="Drag left/right directly to scrub · Shift+Drag for fine control · Click or double-click to type"
            className="flex-1 min-w-0 h-full px-2 flex items-center justify-between gap-1 cursor-ew-resize select-none focus:outline-none focus-visible:bg-white/[0.06]"
          >
            <span
              className={`text-[11px] font-mono tabular-nums truncate transition-colors ${
                isScrubbing ? 'text-white font-medium' : 'text-[#F2F4F8]'
              }`}
            >
              {localVal.toFixed(inferredPrecision)}
            </span>
            {unit && (
              <span className="text-[9.5px] font-mono text-[#767D8A] select-none shrink-0">
                {unit}
              </span>
            )}
          </div>
        )}
        <div className="flex flex-col border-l border-[#272D34] h-full w-4 shrink-0 bg-[#1C2127]">
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Increase ${label}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => commitImmediate(localVal + step)}
            className="flex-1 flex items-center justify-center text-[7px] leading-none text-[#CBD2DC] hover:text-[#FFFFFF] hover:bg-[#272D34] cursor-pointer"
          >
            ▲
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Decrease ${label}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => commitImmediate(localVal - step)}
            className="flex-1 flex items-center justify-center text-[7px] leading-none text-[#CBD2DC] hover:text-[#FFFFFF] hover:bg-[#272D34] border-t border-[#272D34] cursor-pointer"
          >
            ▼
          </button>
        </div>
      </div>
    </div>
  );
});

export interface CompactSegmentedOption<T extends string> {
  id: T;
  label: string;
  title?: string;
}

export function CompactSegmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
}: {
  options: CompactSegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex items-center w-full p-0.5 rounded-[8px] bg-[#15181D] border border-[#272D34] gap-0.5 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            title={opt.title ?? opt.label}
            onClick={() => onChange(opt.id)}
            className={`flex-1 h-7 px-2 rounded-[6px] text-[11px] font-medium truncate transition-colors cursor-pointer ${
              active
                ? 'bg-[#272D34] text-[#FFFFFF] border border-[#8298B0]/60'
                : 'text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#20252B] border border-transparent'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export interface TimecodeFieldProps {
  label?: string;
  frame: number;
  fps: number;
  minFrame?: number;
  maxFrame?: number;
  onChangeFrame: (frame: number) => void;
  testId?: string;
  disabled?: boolean;
}

export const TimecodeField = memo(function TimecodeField({
  label,
  frame,
  fps,
  minFrame = 0,
  maxFrame = 999999,
  onChangeFrame,
  testId,
  disabled = false,
}: TimecodeFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const scrubRef = useRef<{ startX: number; startFrame: number; moved: boolean } | null>(null);
  const clampFrame = (f: number) => Math.max(minFrame, Math.min(maxFrame, Math.round(f)));

  const commitDraft = () => {
    if (draft === null) return;
    const raw = draft.trim();
    setDraft(null);
    if (!raw) return;
    const next = /^\d+$/.test(raw) ? parseInt(raw, 10) : timecodeToFrames(raw, fps);
    if (Number.isFinite(next)) onChangeFrame(clampFrame(next));
  };

  return (
    <div className={`flex flex-col gap-1 min-w-0 ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
      {label && <span className="text-[10.5px] font-medium text-[#AAB1BA] truncate">{label}</span>}
      <div className="h-7 rounded-[6px] bg-[#15181D] border border-[#303740] hover:border-[#3E4753] focus-within:border-[#8298B0] flex items-center overflow-hidden">
        {draft !== null ? (
          <input
            type="text"
            autoFocus
            data-testid={testId}
            aria-label={label ?? 'Timecode'}
            value={draft}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitDraft();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                setDraft(null);
                e.currentTarget.blur();
              }
            }}
            className="w-full px-2 bg-transparent font-mono text-[11px] tabular-nums text-[#F1F2F4] focus:outline-none"
          />
        ) : (
          <div
            role="spinbutton"
            tabIndex={disabled ? -1 : 0}
            data-testid={testId}
            aria-label={label ?? 'Timecode'}
            aria-valuemin={minFrame}
            aria-valuemax={maxFrame}
            aria-valuenow={frame}
            title="Drag horizontally to scrub frames · Click to type HH:MM:SS:FF · Arrow keys step (Shift=10f)"
            onPointerDown={(e) => {
              if (disabled) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              scrubRef.current = { startX: e.clientX, startFrame: frame, moved: false };
            }}
            onPointerMove={(e) => {
              const s = scrubRef.current;
              if (!s || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const dx = e.clientX - s.startX;
              if (!s.moved && Math.abs(dx) < 3) return;
              s.moved = true;
              const mult = e.shiftKey ? 0.2 : 1;
              onChangeFrame(clampFrame(s.startFrame + Math.round((dx / 4) * mult)));
            }}
            onPointerUp={(e) => {
              const s = scrubRef.current;
              scrubRef.current = null;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
              if (s && !s.moved) setDraft(framesToTimecode(frame, fps));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setDraft(framesToTimecode(frame, fps));
              } else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                e.preventDefault();
                onChangeFrame(clampFrame(frame + (e.shiftKey ? 10 : 1)));
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                e.preventDefault();
                onChangeFrame(clampFrame(frame - (e.shiftKey ? 10 : 1)));
              }
            }}
            className="w-full h-full px-2 flex items-center justify-center font-mono text-[11px] tabular-nums text-[#F1F2F4] cursor-ew-resize select-none focus:outline-none"
          >
            {framesToTimecode(frame, fps)}
          </div>
        )}
      </div>
    </div>
  );
});

export interface PrecisionColorControlProps {
  label: string;
  value: string;
  defaultValue?: string;
  onChange: (hex: string) => void;
  testId?: string;
  disabled?: boolean;
}

export const PrecisionColorControl = memo(function PrecisionColorControl({
  label,
  value,
  defaultValue,
  onChange,
  testId,
  disabled = false,
}: PrecisionColorControlProps) {
  const [hexDraft, setHexDraft] = useState(value);
  useEffect(() => {
    setHexDraft(value);
  }, [value]);

  const commitHex = (raw: string) => {
    const clean = raw.trim().startsWith('#') ? raw.trim() : `#${raw.trim()}`;
    if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
      onChange(clean.toUpperCase());
    } else {
      setHexDraft(value);
    }
  };

  return (
    <div className={`space-y-1 min-w-0 ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-medium text-[#AAB1BA] truncate">{label}</span>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            title={`Copy ${value}`}
            aria-label={`Copy ${label} color`}
            onClick={() => {
              colorClipboardValue = value;
              try {
                void navigator?.clipboard?.writeText(value);
              } catch {
                // ignore
              }
            }}
            className="w-4 h-4 rounded-[4px] flex items-center justify-center text-[#A5ABB3] hover:text-white cursor-pointer"
          >
            <Copy className="w-2.5 h-2.5" />
          </button>
          {defaultValue && value.toLowerCase() !== defaultValue.toLowerCase() && (
            <button
              type="button"
              title={`Reset ${label} to ${defaultValue}`}
              aria-label={`Reset ${label}`}
              onClick={() => onChange(defaultValue)}
              className="w-4 h-4 rounded-[4px] flex items-center justify-center text-[#CBD2DC] hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-2.5 h-2.5" />
            </button>
          )}
        </div>
      </div>
      <div className="h-7 rounded-[6px] bg-[#15181D] border border-[#303740] focus-within:border-[#8298B0] flex items-center gap-1.5 px-1.5">
        <input
          type="color"
          aria-label={`${label} swatch`}
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : '#000000'}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="w-5 h-4 rounded-[3px] border border-[#2C333C] bg-transparent cursor-pointer p-0 shrink-0"
        />
        <input
          type="text"
          data-testid={testId}
          aria-label={`${label} hex`}
          value={hexDraft}
          onChange={(e) => setHexDraft(e.target.value)}
          onBlur={() => commitHex(hexDraft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitHex(hexDraft);
              e.currentTarget.blur();
            } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v' && colorClipboardValue) {
              e.preventDefault();
              onChange(colorClipboardValue);
            }
          }}
          className="flex-1 min-w-0 bg-transparent font-mono text-[11px] uppercase tabular-nums text-[#F1F2F4] focus:outline-none"
        />
      </div>
    </div>
  );
});

export interface PrecisionDropdownOption<T extends string = string> {
  value: T;
  label: string;
}

export function PrecisionDropdown<T extends string = string>({
  label,
  value,
  options,
  defaultValue,
  onChange,
  testId,
  disabled = false,
}: {
  label: string;
  value: T;
  options: PrecisionDropdownOption<T>[];
  defaultValue?: T;
  onChange: (next: T) => void;
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <div className={`space-y-1 min-w-0 ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-medium text-[#AAB1BA] truncate">{label}</span>
        {defaultValue !== undefined && value !== defaultValue && (
          <button
            type="button"
            title={`Reset ${label}`}
            aria-label={`Reset ${label}`}
            onClick={() => onChange(defaultValue)}
            className="w-4 h-4 rounded-[4px] flex items-center justify-center text-[#CBD2DC] hover:text-white cursor-pointer"
          >
            <RotateCcw className="w-2.5 h-2.5" />
          </button>
        )}
      </div>
      <select
        data-testid={testId}
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as T)}
        className="w-full h-7 px-2 rounded-[6px] bg-[#15181D] border border-[#303740] hover:border-[#3E4753] focus:border-[#8298B0] text-[11px] text-[#F1F2F4] focus:outline-none cursor-pointer"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} className="bg-[#16191F] text-[#F1F2F4]">
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}



