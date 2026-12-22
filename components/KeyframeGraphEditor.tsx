import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  Link2,
  Magnet,
  Maximize2,
  Plus,
  ScanSearch,
  Trash2,
  Unlink2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  deleteKeyframes,
  evaluateClipProperty,
  getClipPropertyBaseValue,
  moveKeyframe,
  moveKeyframes,
  setKeyframeInterpolation,
  setKeyframeTangents,
  upsertKeyframe,
} from '../engine/keyframes';
import type {
  Clip,
  Keyframe,
  KeyframeInterpolation,
  KeyframeTangent,
  KeyframeableProperty,
} from '../engine/types';

export interface KeyframeGraphEditorProps {
  clip: Clip;
  fps: number;
  playheadFrame: number;
  activeProp: KeyframeableProperty;
  onChangeActiveProp: (prop: KeyframeableProperty) => void;
  onUpdateClip?: (clipId: string, updater: (clip: Clip) => Clip) => void;
  onSeekFrame: (frame: number) => void;
  selectedKfKeys: Set<string>;
  onChangeSelectedKfKeys: (next: Set<string>) => void;
}

const CHANNEL_COLORS: Record<string, string> = {
  positionX: '#C48A8A',
  positionY: '#8BB39A',
  positionZ: '#8298B0',
  scaleX: '#C9A76E',
  scaleY: '#B89882',
  scaleZ: '#A792BA',
  rotation: '#7DA7A1',
  rotationX: '#B58999',
  rotationY: '#9EB37D',
  opacity: '#E2E6EC',
  anchorX: '#A89B8C',
  anchorY: '#8EA2AD',
  exposure: '#D4B475',
  saturation: '#BA8B9E',
  audioVolume: '#7EB396',
  audioPan: '#99A5B8',
  audioEqLowDb: '#B3937E',
  audioEqMidDb: '#C7B882',
  audioEqHighDb: '#8CA8A5',
  audioFilterCutoffHz: '#A698BD',
  audioSendLevel: '#93AB8B',
  audioEffectMix: '#BA9B91',
};

const INTERPOLATION_BUTTONS: { id: KeyframeInterpolation; label: string; title: string }[] = [
  { id: 'linear', label: 'Lin', title: 'Linear interpolation' },
  { id: 'ease-in', label: 'In', title: 'Ease In' },
  { id: 'ease-out', label: 'Out', title: 'Ease Out' },
  { id: 'ease-in-out', label: 'Ease', title: 'Ease In-Out' },
  { id: 'bezier', label: 'Bez', title: 'Bezier with tangent handles' },
  { id: 'smooth', label: 'Smth', title: 'Smooth Catmull-Rom spline' },
  { id: 'hold', label: 'Hold', title: 'Constant / Step hold' },
];

interface KeyframeClipboardBundle {
  prop: KeyframeableProperty;
  items: Keyframe[];
}

interface ViewBounds {
  minFrame: number;
  maxFrame: number;
  minVal: number;
  maxVal: number;
}

type DragMode =
  | {
      kind: 'keyframe';
      prop: KeyframeableProperty;
      kfId: string;
      origFrame: number;
      origVal: number;
      startClientX: number;
      startClientY: number;
      selectedFramesForProp: number[];
    }
  | {
      kind: 'tangent';
      prop: KeyframeableProperty;
      kfId: string;
      frame: number;
      value: number;
      side: 'in' | 'out';
      mode: 'smooth' | 'broken';
      spanFrames: number;
      dvRange: number;
      origIn?: KeyframeTangent;
      origOut?: KeyframeTangent;
    }
  | {
      kind: 'pan';
      startClientX: number;
      startClientY: number;
      origBounds: ViewBounds;
    }
  | {
      kind: 'marquee';
      startX: number;
      startY: number;
      currX: number;
      currY: number;
      additive: boolean;
    };

function getChannelColor(prop: KeyframeableProperty): string {
  return CHANNEL_COLORS[prop] ?? '#8298B0';
}

function defaultOutTangent(kf: Keyframe, next?: Keyframe): { dt: number; dv: number } {
  const span = next ? Math.max(1, next.frame - kf.frame) : 12;
  const dvSpan = next ? next.value - kf.value : 0;
  if (kf.outTangent) {
    const dt = kf.outTangent.dt ?? (kf.outTangent.x > 1 ? kf.outTangent.x : kf.outTangent.x * span);
    const dv =
      kf.outTangent.dv ??
      (Math.abs(dvSpan) < 1e-6 ? kf.outTangent.y : Math.abs(kf.outTangent.y) <= 1 ? kf.outTangent.y * dvSpan : kf.outTangent.y);
    return { dt: Math.max(0.5, dt), dv };
  }
  return { dt: span * 0.33, dv: dvSpan * 0.33 };
}

function defaultInTangent(kf: Keyframe, prev?: Keyframe): { dt: number; dv: number } {
  const span = prev ? Math.max(1, kf.frame - prev.frame) : 12;
  const dvSpan = prev ? kf.value - prev.value : 0;
  if (kf.inTangent) {
    const dt =
      kf.inTangent.dt ??
      (kf.inTangent.x < 0 ? kf.inTangent.x : -(1 - Math.max(0, Math.min(1, kf.inTangent.x))) * span);
    const dv =
      kf.inTangent.dv ??
      (Math.abs(dvSpan) < 1e-6
        ? kf.inTangent.y
        : Math.abs(kf.inTangent.y) <= 1
          ? -(1 - kf.inTangent.y) * dvSpan
          : kf.inTangent.y);
    return { dt: Math.min(-0.5, dt), dv };
  }
  return { dt: -span * 0.33, dv: -dvSpan * 0.33 };
}

function formatAxisNum(v: number): string {
  if (Math.abs(v) >= 100) return v.toFixed(0);
  if (Math.abs(v) >= 10) return v.toFixed(1);
  return v.toFixed(2);
}

export const KeyframeGraphEditor = memo(function KeyframeGraphEditor({
  clip,
  fps,
  playheadFrame,
  activeProp,
  onChangeActiveProp,
  onUpdateClip,
  onSeekFrame,
  selectedKfKeys,
  onChangeSelectedKfKeys,
}: KeyframeGraphEditorProps) {
  const svgWrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 640, height: 150 });
  const [hiddenProps, setHiddenProps] = useState<Set<KeyframeableProperty>>(() => new Set());
  const [soloProp, setSoloProp] = useState<KeyframeableProperty | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [clipboard, setClipboard] = useState<KeyframeClipboardBundle[]>([]);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [frameDraft, setFrameDraft] = useState<string | null>(null);
  const [valueDraft, setValueDraft] = useState<string | null>(null);
  const dragRef = useRef<DragMode | null>(null);

  const animatedChannels = useMemo(() => {
    const out: { prop: KeyframeableProperty; kfs: Keyframe[] }[] = [];
    for (const [prop, list] of Object.entries(clip.keyframes) as [KeyframeableProperty, Keyframe[] | undefined][]) {
      if (list && list.length > 0) {
        out.push({ prop, kfs: [...list].sort((a, b) => a.frame - b.frame) });
      }
    }
    if (!out.some((c) => c.prop === activeProp)) {
      out.unshift({ prop: activeProp, kfs: [] });
    }
    return out;
  }, [clip.keyframes, activeProp]);

  const visibleChannels = useMemo(() => {
    if (soloProp) return animatedChannels.filter((c) => c.prop === soloProp);
    return animatedChannels.filter((c) => !hiddenProps.has(c.prop));
  }, [animatedChannels, hiddenProps, soloProp]);

  const computeProjectBounds = useCallback((): ViewBounds => {
    const dur = Math.max(12, clip.durationFrames);
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const ch of visibleChannels) {
      const base = getClipPropertyBaseValue(clip, ch.prop);
      if (base < minVal) minVal = base;
      if (base > maxVal) maxVal = base;
      for (const kf of ch.kfs) {
        if (kf.value < minVal) minVal = kf.value;
        if (kf.value > maxVal) maxVal = kf.value;
      }
      const samples = 24;
      for (let i = 0; i <= samples; i++) {
        const v = evaluateClipProperty(clip, ch.prop, (i / samples) * dur, fps);
        if (Number.isFinite(v)) {
          if (v < minVal) minVal = v;
          if (v > maxVal) maxVal = v;
        }
      }
    }
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      minVal = 0;
      maxVal = 1;
    }
    if (Math.abs(maxVal - minVal) < 1e-4) {
      minVal -= 0.5;
      maxVal += 0.5;
    } else {
      const pad = (maxVal - minVal) * 0.16;
      minVal -= pad;
      maxVal += pad;
    }
    const padF = Math.max(2, dur * 0.03);
    return { minFrame: -padF, maxFrame: dur + padF, minVal, maxVal };
  }, [clip, fps, visibleChannels]);

  const [bounds, setBounds] = useState<ViewBounds>(() => computeProjectBounds());
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;

  // Reset fit bounds when clip id changes
  useEffect(() => {
    setBounds(computeProjectBounds());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id]);

  // Measure SVG container cleanly via ResizeObserver
  useEffect(() => {
    const el = svgWrapRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) {
        setSize({ width: r.width, height: r.height });
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const padLeft = 42;
  const padRight = 10;
  const padTop = 10;
  const padBottom = 18;
  const plotW = Math.max(40, size.width - padLeft - padRight);
  const plotH = Math.max(32, size.height - padTop - padBottom);

  const frameSpan = Math.max(1, bounds.maxFrame - bounds.minFrame);
  const valSpan = Math.max(1e-4, bounds.maxVal - bounds.minVal);

  const toX = useCallback(
    (frame: number) => padLeft + ((frame - bounds.minFrame) / frameSpan) * plotW,
    [bounds.minFrame, frameSpan, plotW]
  );
  const toY = useCallback(
    (val: number) => padTop + (1 - (val - bounds.minVal) / valSpan) * plotH,
    [bounds.minVal, valSpan, plotH]
  );
  const fromX = useCallback(
    (px: number) => bounds.minFrame + ((px - padLeft) / plotW) * frameSpan,
    [bounds.minFrame, frameSpan, plotW]
  );
  const fromY = useCallback(
    (py: number) => bounds.minVal + (1 - (py - padTop) / plotH) * valSpan,
    [bounds.minVal, valSpan, plotH]
  );

  const localPlayhead = Math.max(0, Math.min(clip.durationFrames, playheadFrame - clip.startFrame));

  const primarySelected = useMemo(() => {
    for (const ch of animatedChannels) {
      for (const kf of ch.kfs) {
        if (selectedKfKeys.has(`${ch.prop}::${kf.id}`)) {
          return { prop: ch.prop, kf };
        }
      }
    }
    return null;
  }, [animatedChannels, selectedKfKeys]);

  // Clear stale drafts when selection changes
  useEffect(() => {
    setFrameDraft(null);
    setValueDraft(null);
  }, [primarySelected?.kf.id, primarySelected?.kf.frame, primarySelected?.kf.value]);

  const handleFitProject = useCallback(() => {
    setBounds(computeProjectBounds());
  }, [computeProjectBounds]);

  const handleFitSelection = useCallback(() => {
    const picked: { frame: number; value: number }[] = [];
    for (const ch of animatedChannels) {
      for (const kf of ch.kfs) {
        if (selectedKfKeys.has(`${ch.prop}::${kf.id}`)) {
          picked.push({ frame: kf.frame, value: kf.value });
        }
      }
    }
    if (picked.length === 0) {
      handleFitProject();
      return;
    }
    let minF = Math.min(...picked.map((p) => p.frame));
    let maxF = Math.max(...picked.map((p) => p.frame));
    let minV = Math.min(...picked.map((p) => p.value));
    let maxV = Math.max(...picked.map((p) => p.value));
    if (maxF - minF < 10) {
      const c = (minF + maxF) / 2;
      minF = c - 10;
      maxF = c + 10;
    }
    if (Math.abs(maxV - minV) < 1e-3) {
      minV -= 0.5;
      maxV += 0.5;
    }
    const pf = (maxF - minF) * 0.2;
    const pv = (maxV - minV) * 0.22;
    setBounds({ minFrame: minF - pf, maxFrame: maxF + pf, minVal: minV - pv, maxVal: maxV + pv });
  }, [animatedChannels, selectedKfKeys, handleFitProject]);

  const zoomView = useCallback((factorX: number, factorY: number, anchorF?: number, anchorV?: number) => {
    setBounds((prev) => {
      const cf = anchorF ?? (prev.minFrame + prev.maxFrame) * 0.5;
      const cv = anchorV ?? (prev.minVal + prev.maxVal) * 0.5;
      const nextFSpan = Math.max(4, Math.min(20000, (prev.maxFrame - prev.minFrame) * factorX));
      const nextVSpan = Math.max(0.05, Math.min(100000, (prev.maxVal - prev.minVal) * factorY));
      const rx = (cf - prev.minFrame) / Math.max(1e-6, prev.maxFrame - prev.minFrame);
      const ry = (cv - prev.minVal) / Math.max(1e-6, prev.maxVal - prev.minVal);
      return {
        minFrame: cf - rx * nextFSpan,
        maxFrame: cf + (1 - rx) * nextFSpan,
        minVal: cv - ry * nextVSpan,
        maxVal: cv + (1 - ry) * nextVSpan,
      };
    });
  }, []);

  const handleToggleTangentLink = useCallback(() => {
    if (!primarySelected || !onUpdateClip) return;
    const nextMode = primarySelected.kf.tangentMode === 'broken' ? 'smooth' : 'broken';
    onUpdateClip(clip.id, (c) =>
      setKeyframeTangents(c, primarySelected.prop, primarySelected.kf.frame, { tangentMode: nextMode })
    );
  }, [primarySelected, onUpdateClip, clip.id]);

  const handleSetInterpolation = useCallback(
    (mode: KeyframeInterpolation) => {
      if (!onUpdateClip || selectedKfKeys.size === 0) return;
      onUpdateClip(clip.id, (c) => {
        let next = c;
        for (const ch of animatedChannels) {
          for (const kf of ch.kfs) {
            if (selectedKfKeys.has(`${ch.prop}::${kf.id}`)) {
              next = setKeyframeInterpolation(next, ch.prop, kf.frame, mode);
            }
          }
        }
        return next;
      });
    },
    [animatedChannels, clip.id, onUpdateClip, selectedKfKeys]
  );

  const handleCopy = useCallback(() => {
    const bundle: KeyframeClipboardBundle[] = [];
    for (const ch of animatedChannels) {
      const picked =
        selectedKfKeys.size > 0
          ? ch.kfs.filter((k) => selectedKfKeys.has(`${ch.prop}::${k.id}`))
          : ch.prop === activeProp
            ? ch.kfs
            : [];
      if (picked.length > 0) {
        bundle.push({ prop: ch.prop, items: picked.map((k) => ({ ...k })) });
      }
    }
    if (bundle.length > 0) setClipboard(bundle);
  }, [animatedChannels, activeProp, selectedKfKeys]);

  const handlePaste = useCallback(() => {
    if (!onUpdateClip || clipboard.length === 0) return;
    const targetLocal = Math.max(0, Math.min(clip.durationFrames, Math.round(localPlayhead)));
    const minF = Math.min(...clipboard.flatMap((b) => b.items.map((k) => k.frame)));
    onUpdateClip(clip.id, (c) => {
      let next = c;
      for (const entry of clipboard) {
        for (const item of entry.items) {
          const f = Math.max(0, Math.min(c.durationFrames, Math.round(targetLocal + (item.frame - minF))));
          next = upsertKeyframe(next, entry.prop, f, item.value, item.interpolation, item.bezierHandles);
          if (item.inTangent || item.outTangent || item.tangentMode) {
            next = setKeyframeTangents(next, entry.prop, f, {
              inTangent: item.inTangent,
              outTangent: item.outTangent,
              tangentMode: item.tangentMode,
            });
          }
        }
      }
      return next;
    });
  }, [clip.durationFrames, clip.id, clipboard, localPlayhead, onUpdateClip]);

  const handleDeleteSelected = useCallback(() => {
    if (!onUpdateClip || selectedKfKeys.size === 0) return;
    onUpdateClip(clip.id, (c) => {
      let next = c;
      for (const ch of animatedChannels) {
        const frames = ch.kfs.filter((k) => selectedKfKeys.has(`${ch.prop}::${k.id}`)).map((k) => k.frame);
        if (frames.length > 0) next = deleteKeyframes(next, ch.prop, frames);
      }
      return next;
    });
    onChangeSelectedKfKeys(new Set());
  }, [animatedChannels, clip.id, onChangeSelectedKfKeys, onUpdateClip, selectedKfKeys]);

  const handleAddKfAtPlayhead = useCallback(
    (prop: KeyframeableProperty) => {
      if (!onUpdateClip) return;
      const val = evaluateClipProperty(clip, prop, localPlayhead, fps);
      onUpdateClip(clip.id, (c) => upsertKeyframe(c, prop, Math.round(localPlayhead), val, 'bezier'));
      onChangeActiveProp(prop);
    },
    [clip, fps, localPlayhead, onChangeActiveProp, onUpdateClip]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      if (drag.kind === 'pan') {
        const dx = e.clientX - drag.startClientX;
        const dy = e.clientY - drag.startClientY;
        const fSpan = drag.origBounds.maxFrame - drag.origBounds.minFrame;
        const vSpan = drag.origBounds.maxVal - drag.origBounds.minVal;
        const df = -(dx / plotW) * fSpan;
        const dv = (dy / plotH) * vSpan;
        setBounds({
          minFrame: drag.origBounds.minFrame + df,
          maxFrame: drag.origBounds.maxFrame + df,
          minVal: drag.origBounds.minVal + dv,
          maxVal: drag.origBounds.maxVal + dv,
        });
        return;
      }

      if (drag.kind === 'marquee') {
        drag.currX = px;
        drag.currY = py;
        setMarquee({ x0: drag.startX, y0: drag.startY, x1: px, y1: py });
        return;
      }

      if (!onUpdateClip) return;

      if (drag.kind === 'keyframe') {
        const rawFrame = fromX(px);
        let nextFrame = Math.max(0, Math.min(clip.durationFrames, Math.round(rawFrame)));
        if (snapEnabled && !e.altKey) {
          if (Math.abs(nextFrame - Math.round(localPlayhead)) <= 2) {
            nextFrame = Math.round(localPlayhead);
          } else {
            const grid = Math.max(1, Math.round(fps / 4));
            const snapped = Math.round(nextFrame / grid) * grid;
            if (Math.abs(nextFrame - snapped) <= 1) nextFrame = Math.min(clip.durationFrames, snapped);
          }
        }
        const rawVal = fromY(py);
        const deltaF = nextFrame - drag.origFrame;
        const deltaV = rawVal - drag.origVal;
        onUpdateClip(clip.id, (c) => {
          let next = c;
          if (drag.selectedFramesForProp.length > 1) {
            const existing = [...(c.keyframes[drag.prop] ?? [])];
            const frameSet = new Set(drag.selectedFramesForProp);
            const moved = existing.map((k) => {
              if (!frameSet.has(k.frame)) return k;
              return {
                ...k,
                frame: Math.max(0, Math.min(c.durationFrames, Math.round(k.frame + deltaF))),
                value: k.id === drag.kfId ? Number(rawVal.toFixed(4)) : Number((k.value + deltaV).toFixed(4)),
              };
            });
            next = {
              ...c,
              keyframes: {
                ...c.keyframes,
                [drag.prop]: moved.sort((a, b) => a.frame - b.frame),
              },
            };
            drag.selectedFramesForProp = moved.filter((k) => k.id === drag.kfId || frameSet.has(k.frame)).map((k) => k.frame);
          } else {
            const list = [...(c.keyframes[drag.prop] ?? [])];
            const idx = list.findIndex((k) => k.id === drag.kfId);
            if (idx >= 0) {
              list[idx] = { ...list[idx], frame: nextFrame, value: Number(rawVal.toFixed(4)) };
              next = {
                ...c,
                keyframes: {
                  ...c.keyframes,
                  [drag.prop]: list.sort((a, b) => a.frame - b.frame),
                },
              };
            }
          }
          return next;
        });
        drag.origFrame = nextFrame;
        drag.origVal = rawVal;
        return;
      }

      if (drag.kind === 'tangent') {
        const targetF = fromX(px);
        const targetV = fromY(py);
        let dt = targetF - drag.frame;
        let dv = targetV - drag.value;
        if (drag.side === 'out') dt = Math.max(0.5, dt);
        else dt = Math.min(-0.5, dt);

        const nextIn = drag.side === 'in' ? { x: dt, y: dv, dt, dv } : drag.origIn;
        const nextOut = drag.side === 'out' ? { x: dt, y: dv, dt, dv } : drag.origOut;

        if (drag.mode === 'smooth') {
          if (drag.side === 'out') {
            const inLen = Math.hypot(drag.origIn?.dt ?? -drag.spanFrames * 0.33, drag.origIn?.dv ?? 0);
            const outLen = Math.max(1e-4, Math.hypot(dt, dv));
            const scale = inLen / outLen;
            const oppDt = Math.min(-0.5, -dt * scale);
            const oppDv = -dv * scale;
            onUpdateClip(clip.id, (c) =>
              setKeyframeTangents(c, drag.prop, drag.frame, {
                outTangent: { x: dt, y: dv, dt, dv },
                inTangent: { x: oppDt, y: oppDv, dt: oppDt, dv: oppDv },
                tangentMode: 'smooth',
              })
            );
          } else {
            const outLen = Math.hypot(drag.origOut?.dt ?? drag.spanFrames * 0.33, drag.origOut?.dv ?? 0);
            const inLen = Math.max(1e-4, Math.hypot(dt, dv));
            const scale = outLen / inLen;
            const oppDt = Math.max(0.5, -dt * scale);
            const oppDv = -dv * scale;
            onUpdateClip(clip.id, (c) =>
              setKeyframeTangents(c, drag.prop, drag.frame, {
                inTangent: { x: dt, y: dv, dt, dv },
                outTangent: { x: oppDt, y: oppDv, dt: oppDt, dv: oppDv },
                tangentMode: 'smooth',
              })
            );
          }
        } else {
          onUpdateClip(clip.id, (c) =>
            setKeyframeTangents(c, drag.prop, drag.frame, {
              inTangent: nextIn,
              outTangent: nextOut,
              tangentMode: 'broken',
            })
          );
        }
      }
    },
    [clip.durationFrames, clip.id, fps, fromX, fromY, localPlayhead, onUpdateClip, plotH, plotW, snapEnabled]
  );

  const handlePointerUp = useCallback(() => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === 'marquee') {
      const minX = Math.min(drag.startX, drag.currX);
      const maxX = Math.max(drag.startX, drag.currX);
      const minY = Math.min(drag.startY, drag.currY);
      const maxY = Math.max(drag.startY, drag.currY);
      if (maxX - minX > 3 || maxY - minY > 3) {
        const next = drag.additive ? new Set(selectedKfKeys) : new Set<string>();
        for (const ch of visibleChannels) {
          for (const kf of ch.kfs) {
            const kx = toX(kf.frame);
            const ky = toY(kf.value);
            if (kx >= minX && kx <= maxX && ky >= minY && ky <= maxY) {
              next.add(`${ch.prop}::${kf.id}`);
            }
          }
        }
        onChangeSelectedKfKeys(next);
      } else if (!drag.additive) {
        onChangeSelectedKfKeys(new Set());
      }
      setMarquee(null);
    }
  }, [onChangeSelectedKfKeys, selectedKfKeys, toX, toY, visibleChannels]);

  const commitFrameDraft = () => {
    if (!primarySelected || !onUpdateClip || frameDraft === null) {
      setFrameDraft(null);
      return;
    }
    const parsed = parseInt(frameDraft, 10);
    setFrameDraft(null);
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(0, Math.min(clip.durationFrames, parsed));
      onUpdateClip(clip.id, (c) => moveKeyframe(c, primarySelected.prop, primarySelected.kf.frame, clamped));
    }
  };

  const commitValueDraft = () => {
    if (!primarySelected || !onUpdateClip || valueDraft === null) {
      setValueDraft(null);
      return;
    }
    const parsed = parseFloat(valueDraft);
    setValueDraft(null);
    if (Number.isFinite(parsed)) {
      onUpdateClip(clip.id, (c) =>
        upsertKeyframe(
          c,
          primarySelected.prop,
          primarySelected.kf.frame,
          parsed,
          primarySelected.kf.interpolation,
          primarySelected.kf.bezierHandles
        )
      );
    }
  };

  // Grid ticks
  const frameTicks = useMemo(() => {
    const rawStep = Math.max(1, frameSpan / 8);
    const niceSteps = [1, 2, 5, 10, 12, 15, 24, 30, 48, 60, 120, 240, 480, 1000];
    const step = niceSteps.find((s) => s >= rawStep) ?? Math.ceil(rawStep / 100) * 100;
    const out: number[] = [];
    const start = Math.floor(bounds.minFrame / step) * step;
    for (let f = start; f <= bounds.maxFrame + step; f += step) {
      if (f >= bounds.minFrame - 1e-3 && f <= bounds.maxFrame + 1e-3) out.push(f);
    }
    return out;
  }, [bounds.maxFrame, bounds.minFrame, frameSpan]);

  const valueTicks = useMemo(() => {
    const out: number[] = [];
    for (let i = 0; i <= 3; i++) {
      out.push(bounds.minVal + (valSpan * i) / 3);
    }
    return out;
  }, [bounds.minVal, valSpan]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selectedKfKeys.size > 0) {
        e.preventDefault();
        handleDeleteSelected();
      }
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      handleCopy();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      handlePaste();
    } else if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      if (selectedKfKeys.size > 0) handleFitSelection();
      else handleFitProject();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (selectedKfKeys.size === 0 || !onUpdateClip) return;
      e.preventDefault();
      const delta = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 5 : 1);
      onUpdateClip(clip.id, (c) => {
        let next = c;
        for (const ch of animatedChannels) {
          const frames = ch.kfs.filter((k) => selectedKfKeys.has(`${ch.prop}::${k.id}`)).map((k) => k.frame);
          if (frames.length > 0) next = moveKeyframes(next, ch.prop, frames, delta);
        }
        return next;
      });
    }
  };

  return (
    <div
      tabIndex={0}
      onKeyDown={handleKeyDown}
      data-testid="keyframe-graph-editor"
      className="flex flex-col flex-1 min-h-0 gap-1 outline-none"
    >
      {/* Top Toolbar */}
      <div className="flex items-center justify-between gap-2 text-[10px] shrink-0 flex-wrap">
        <div className="flex items-center gap-1 flex-wrap">
          {INTERPOLATION_BUTTONS.map((btn) => {
            const active = primarySelected?.kf.interpolation === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                disabled={selectedKfKeys.size === 0 || !onUpdateClip}
                onClick={() => handleSetInterpolation(btn.id)}
                title={btn.title}
                className={`h-5 px-1.5 rounded-[5px] border text-[9px] font-medium cursor-pointer disabled:opacity-35 transition-colors ${
                  active
                    ? 'bg-[#2C333C] border-[#8298B0] text-[#F1F2F4]'
                    : 'bg-[#111316] border-[#262A31] text-[#A5ABB3] hover:text-[#F1F2F4] hover:bg-[#20252B]'
                }`}
              >
                {btn.label}
              </button>
            );
          })}

          <span className="h-3.5 w-px bg-[#262A31] mx-0.5" aria-hidden="true" />

          <button
            type="button"
            disabled={!primarySelected || !onUpdateClip}
            onClick={handleToggleTangentLink}
            title={
              primarySelected?.kf.tangentMode === 'broken'
                ? 'Tangents broken — click to link (aligned)'
                : 'Tangents linked — click to break independently'
            }
            data-testid="kf-toggle-tangent-link"
            className={`h-5 px-1.5 rounded-[5px] border text-[9px] flex items-center gap-1 cursor-pointer disabled:opacity-35 ${
              primarySelected?.kf.tangentMode === 'broken'
                ? 'bg-[#2C333C] border-amber-400/50 text-amber-200'
                : 'bg-[#111316] border-[#262A31] text-[#A5ABB3] hover:text-[#F1F2F4]'
            }`}
          >
            {primarySelected?.kf.tangentMode === 'broken' ? (
              <>
                <Unlink2 className="w-2.5 h-2.5" />
                <span>Break</span>
              </>
            ) : (
              <>
                <Link2 className="w-2.5 h-2.5" />
                <span>Link</span>
              </>
            )}
          </button>

          {primarySelected && (
            <div className="flex items-center gap-1 ml-1 font-mono text-[9px] text-[#A5ABB3]">
              <label className="flex items-center gap-0.5">
                <span>F</span>
                <input
                  type="text"
                  aria-label="Selected keyframe frame"
                  data-testid="kf-numeric-frame"
                  value={frameDraft ?? String(primarySelected.kf.frame)}
                  onChange={(e) => setFrameDraft(e.target.value)}
                  onBlur={commitFrameDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitFrameDraft();
                    if (e.key === 'Escape') setFrameDraft(null);
                  }}
                  className="w-11 h-5 px-1 rounded-[4px] bg-[#111316] border border-[#2C333C] text-[#F1F2F4] tabular-nums focus:outline-none focus:border-[#8298B0]"
                />
              </label>
              <label className="flex items-center gap-0.5">
                <span>V</span>
                <input
                  type="text"
                  aria-label="Selected keyframe value"
                  data-testid="kf-numeric-value"
                  value={valueDraft ?? formatAxisNum(primarySelected.kf.value)}
                  onChange={(e) => setValueDraft(e.target.value)}
                  onBlur={commitValueDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitValueDraft();
                    if (e.key === 'Escape') setValueDraft(null);
                  }}
                  className="w-14 h-5 px-1 rounded-[4px] bg-[#111316] border border-[#2C333C] text-[#F1F2F4] tabular-nums focus:outline-none focus:border-[#8298B0]"
                />
              </label>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSnapEnabled((v) => !v)}
            aria-pressed={snapEnabled}
            title="Toggle Frame/Playhead Snapping"
            className={`h-5 px-1.5 rounded-[5px] border flex items-center gap-1 text-[9px] cursor-pointer ${
              snapEnabled
                ? 'bg-[#2C333C] border-[#8298B0]/70 text-[#F1F2F4]'
                : 'bg-[#111316] border-[#262A31] text-[#737D88]'
            }`}
          >
            <Magnet className="w-2.5 h-2.5" />
          </button>
          <button
            type="button"
            onClick={() => zoomView(0.75, 0.75)}
            title="Zoom In Graph"
            className="h-5 w-5 rounded-[5px] bg-[#111316] hover:bg-[#20252B] border border-[#262A31] text-[#A5ABB3] flex items-center justify-center cursor-pointer"
          >
            <ZoomIn className="w-2.5 h-2.5" />
          </button>
          <button
            type="button"
            onClick={() => zoomView(1.33, 1.33)}
            title="Zoom Out Graph"
            className="h-5 w-5 rounded-[5px] bg-[#111316] hover:bg-[#20252B] border border-[#262A31] text-[#A5ABB3] flex items-center justify-center cursor-pointer"
          >
            <ZoomOut className="w-2.5 h-2.5" />
          </button>
          <button
            type="button"
            onClick={handleFitSelection}
            disabled={selectedKfKeys.size === 0}
            title="Fit Selected Keyframes"
            className="h-5 px-1.5 rounded-[5px] bg-[#111316] hover:bg-[#20252B] border border-[#262A31] text-[#A5ABB3] text-[9px] flex items-center gap-0.5 cursor-pointer disabled:opacity-35"
          >
            <ScanSearch className="w-2.5 h-2.5" />
            <span>Sel</span>
          </button>
          <button
            type="button"
            onClick={handleFitProject}
            title="Fit Project Duration (F)"
            className="h-5 px-1.5 rounded-[5px] bg-[#111316] hover:bg-[#20252B] border border-[#262A31] text-[#A5ABB3] text-[9px] flex items-center gap-0.5 cursor-pointer"
          >
            <Maximize2 className="w-2.5 h-2.5" />
            <span>Fit</span>
          </button>
          <span className="h-3.5 w-px bg-[#262A31] mx-0.5" aria-hidden="true" />
          <button
            type="button"
            onClick={handleCopy}
            title="Copy Selected Keyframes (Ctrl+C)"
            className="h-5 px-1.5 rounded-[5px] bg-[#20252B] hover:bg-[#2C333C] border border-[#303740] text-[9px] text-[#F1F2F4] flex items-center gap-0.5 cursor-pointer"
          >
            <Copy className="w-2.5 h-2.5" />
            <span>Copy</span>
          </button>
          <button
            type="button"
            disabled={clipboard.length === 0 || !onUpdateClip}
            onClick={handlePaste}
            title="Paste Keyframes at Playhead (Ctrl+V)"
            className="h-5 px-1.5 rounded-[5px] bg-[#20252B] hover:bg-[#2C333C] border border-[#303740] text-[9px] text-[#F1F2F4] cursor-pointer disabled:opacity-35"
          >
            Paste
          </button>
          <button
            type="button"
            disabled={selectedKfKeys.size === 0 || !onUpdateClip}
            onClick={handleDeleteSelected}
            title="Delete Selected Keyframes (Del)"
            className="h-5 w-5 rounded-[5px] bg-[#20252B] hover:bg-red-500/20 border border-[#303740] text-[#A5ABB3] hover:text-red-300 flex items-center justify-center cursor-pointer disabled:opacity-35"
          >
            <Trash2 className="w-2.5 h-2.5" />
          </button>
        </div>
      </div>

      {/* Main Split: Channel List + Multi-Channel Interactive Curve Canvas */}
      <div className="flex-1 min-h-0 flex gap-2">
        <div className="w-40 shrink-0 rounded-[7px] bg-[#111316] border border-[#262A31] overflow-y-auto p-1 space-y-0.5">
          {animatedChannels.map(({ prop, kfs }) => {
            const isHidden = hiddenProps.has(prop);
            const isSolo = soloProp === prop;
            const isActive = prop === activeProp;
            const color = getChannelColor(prop);
            return (
              <div
                key={prop}
                onClick={() => onChangeActiveProp(prop)}
                className={`h-5 px-1 rounded-[4px] flex items-center justify-between gap-1 text-[9.5px] cursor-pointer ${
                  isActive ? 'bg-[#20252B] text-[#F1F2F4]' : 'text-[#A5ABB3] hover:bg-[#191D23]'
                }`}
              >
                <div className="flex items-center gap-1 min-w-0">
                  <span
                    className="w-2 h-2 rounded-[2px] shrink-0"
                    style={{ backgroundColor: color, opacity: isHidden ? 0.3 : 1 }}
                  />
                  <span className="font-mono truncate">{prop}</span>
                  <span className="text-[8.5px] text-[#737D88] tabular-nums">{kfs.length}</span>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleAddKfAtPlayhead(prop);
                    }}
                    title={`Add keyframe on ${prop} at F${Math.round(localPlayhead)}`}
                    className="w-3.5 h-3.5 flex items-center justify-center rounded hover:bg-[#2C333C] text-[#A5ABB3] hover:text-white cursor-pointer"
                  >
                    <Plus className="w-2.5 h-2.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSoloProp((cur) => (cur === prop ? null : prop));
                    }}
                    title={`Isolate / Solo ${prop}`}
                    className={`w-3.5 h-3.5 flex items-center justify-center rounded text-[8px] font-mono cursor-pointer ${
                      isSolo ? 'bg-[#8298B0] text-[#101216] font-bold' : 'text-[#737D88] hover:text-white'
                    }`}
                  >
                    S
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHiddenProps((prev) => {
                        const next = new Set(prev);
                        if (next.has(prop)) next.delete(prop);
                        else next.add(prop);
                        return next;
                      });
                    }}
                    title={isHidden ? `Show ${prop}` : `Hide ${prop}`}
                    className="w-3.5 h-3.5 flex items-center justify-center rounded text-[#737D88] hover:text-white cursor-pointer"
                  >
                    {isHidden ? <EyeOff className="w-2.5 h-2.5" /> : <Eye className="w-2.5 h-2.5" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* SVG Graph Canvas */}
        <div
          ref={svgWrapRef}
          className="flex-1 min-w-0 rounded-[7px] bg-[#101216] border border-[#262A31] relative overflow-hidden select-none"
        >
          <svg
            width={size.width}
            height={size.height}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
            onWheel={(e) => {
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              const anchorF = fromX(e.clientX - rect.left);
              const anchorV = fromY(e.clientY - rect.top);
              const factor = e.deltaY < 0 ? 0.85 : 1.18;
              if (e.shiftKey) zoomView(1, factor, anchorF, anchorV);
              else if (e.altKey) zoomView(factor, factor, anchorF, anchorV);
              else zoomView(factor, 1, anchorF, anchorV);
            }}
            onPointerDown={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const px = e.clientX - rect.left;
              const py = e.clientY - rect.top;
              if (e.button === 1 || e.altKey || e.metaKey) {
                e.preventDefault();
                dragRef.current = {
                  kind: 'pan',
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origBounds: boundsRef.current,
                };
                return;
              }
              if (py <= padTop + 8 && px >= padLeft) {
                const targetLocal = Math.max(0, Math.min(clip.durationFrames, Math.round(fromX(px))));
                onSeekFrame(clip.startFrame + targetLocal);
                return;
              }
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = {
                kind: 'marquee',
                startX: px,
                startY: py,
                currX: px,
                currY: py,
                additive: e.shiftKey,
              };
            }}
            className="w-full h-full block cursor-crosshair"
            aria-label="Multi-Channel Keyframe Bezier Graph"
          >
            {/* Clip Active Duration Band */}
            <rect
              x={toX(0)}
              y={padTop}
              width={Math.max(1, toX(clip.durationFrames) - toX(0))}
              height={plotH}
              fill="#14171D"
            />

            {/* Horizontal Value Grid */}
            {valueTicks.map((v, i) => {
              const y = toY(v);
              return (
                <g key={`vy-${i}`}>
                  <line x1={padLeft} y1={y} x2={size.width - padRight} y2={y} stroke="#1F242C" strokeWidth="1" />
                  <text
                    x={padLeft - 4}
                    y={y + 3}
                    textAnchor="end"
                    fill="#737D88"
                    fontSize="8.5"
                    fontFamily="ui-monospace, monospace"
                  >
                    {formatAxisNum(v)}
                  </text>
                </g>
              );
            })}

            {/* Vertical Frame Grid */}
            {frameTicks.map((f) => {
              const x = toX(f);
              return (
                <g key={`fx-${f}`}>
                  <line x1={x} y1={padTop} x2={x} y2={padTop + plotH} stroke="#1F242C" strokeWidth="1" />
                  <text
                    x={x}
                    y={size.height - 4}
                    textAnchor="middle"
                    fill="#737D88"
                    fontSize="8.5"
                    fontFamily="ui-monospace, monospace"
                  >
                    {f}
                  </text>
                </g>
              );
            })}

            {/* Playhead Indicator */}
            <line
              x1={toX(localPlayhead)}
              y1={padTop}
              x2={toX(localPlayhead)}
              y2={padTop + plotH}
              stroke="#E6EAF0"
              strokeWidth="1"
              strokeOpacity="0.65"
              pointerEvents="none"
            />

            {/* Visible Channel Curves */}
            {visibleChannels.map((ch) => {
              const color = getChannelColor(ch.prop);
              const samples = Math.min(180, Math.max(60, Math.round(plotW / 3)));
              const dParts: string[] = [];
              const startF = Math.max(bounds.minFrame, 0);
              const endF = Math.min(bounds.maxFrame, clip.durationFrames);
              for (let i = 0; i <= samples; i++) {
                const f = startF + ((endF - startF) * i) / samples;
                const v = evaluateClipProperty(clip, ch.prop, f, fps);
                const x = toX(f);
                const y = toY(v);
                dParts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
              }
              return (
                <path
                  key={`curve-${ch.prop}`}
                  d={dParts.join(' ')}
                  fill="none"
                  stroke={color}
                  strokeWidth={ch.prop === activeProp ? 1.8 : 1.15}
                  strokeOpacity={ch.prop === activeProp ? 1 : 0.65}
                  pointerEvents="none"
                />
              );
            })}

            {/* Bezier Tangent Handles & Draggable Keyframe Diamonds */}
            {visibleChannels.map((ch) => {
              const color = getChannelColor(ch.prop);
              return ch.kfs.map((kf, idx) => {
                const key = `${ch.prop}::${kf.id}`;
                const isSel = selectedKfKeys.has(key);
                const cx = toX(kf.frame);
                const cy = toY(kf.value);
                const prev = ch.kfs[idx - 1];
                const next = ch.kfs[idx + 1];
                const showHandles = isSel && (kf.interpolation === 'bezier' || kf.inTangent || kf.outTangent);
                const inT = showHandles ? defaultInTangent(kf, prev) : null;
                const outT = showHandles ? defaultOutTangent(kf, next) : null;

                return (
                  <g key={key}>
                    {showHandles && inT && (
                      <>
                        <line
                          x1={cx}
                          y1={cy}
                          x2={toX(kf.frame + inT.dt)}
                          y2={toY(kf.value + inT.dv)}
                          stroke={color}
                          strokeWidth="1"
                          strokeDasharray="2 2"
                        />
                        <circle
                          cx={toX(kf.frame + inT.dt)}
                          cy={toY(kf.value + inT.dv)}
                          r={3.5}
                          fill="#101216"
                          stroke={color}
                          strokeWidth="1.5"
                          className="cursor-grab"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            (e.currentTarget.ownerSVGElement ?? e.currentTarget).setPointerCapture(e.pointerId);
                            dragRef.current = {
                              kind: 'tangent',
                              prop: ch.prop,
                              kfId: kf.id,
                              frame: kf.frame,
                              value: kf.value,
                              side: 'in',
                              mode: kf.tangentMode === 'broken' ? 'broken' : 'smooth',
                              spanFrames: prev ? Math.max(1, kf.frame - prev.frame) : 12,
                              dvRange: valSpan,
                              origIn: { x: inT.dt, y: inT.dv, dt: inT.dt, dv: inT.dv },
                              origOut: outT ? { x: outT.dt, y: outT.dv, dt: outT.dt, dv: outT.dv } : undefined,
                            };
                          }}
                        />
                      </>
                    )}
                    {showHandles && outT && (
                      <>
                        <line
                          x1={cx}
                          y1={cy}
                          x2={toX(kf.frame + outT.dt)}
                          y2={toY(kf.value + outT.dv)}
                          stroke={color}
                          strokeWidth="1"
                          strokeDasharray="2 2"
                        />
                        <circle
                          cx={toX(kf.frame + outT.dt)}
                          cy={toY(kf.value + outT.dv)}
                          r={3.5}
                          fill="#101216"
                          stroke={color}
                          strokeWidth="1.5"
                          className="cursor-grab"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            (e.currentTarget.ownerSVGElement ?? e.currentTarget).setPointerCapture(e.pointerId);
                            dragRef.current = {
                              kind: 'tangent',
                              prop: ch.prop,
                              kfId: kf.id,
                              frame: kf.frame,
                              value: kf.value,
                              side: 'out',
                              mode: kf.tangentMode === 'broken' ? 'broken' : 'smooth',
                              spanFrames: next ? Math.max(1, next.frame - kf.frame) : 12,
                              dvRange: valSpan,
                              origIn: inT ? { x: inT.dt, y: inT.dv, dt: inT.dt, dv: inT.dv } : undefined,
                              origOut: { x: outT.dt, y: outT.dv, dt: outT.dt, dv: outT.dv },
                            };
                          }}
                        />
                      </>
                    )}
                    <rect
                      x={cx - 4}
                      y={cy - 4}
                      width={8}
                      height={8}
                      transform={`rotate(45 ${cx} ${cy})`}
                      fill={isSel ? '#F1F2F4' : color}
                      stroke={isSel ? '#8298B0' : '#0D0F12'}
                      strokeWidth={isSel ? 1.8 : 1.1}
                      className="cursor-move"
                      data-testid={`kf-graph-node-${ch.prop}-${kf.frame}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onChangeActiveProp(ch.prop);
                        const nextSel = e.shiftKey ? new Set(selectedKfKeys) : selectedKfKeys.has(key) ? new Set(selectedKfKeys) : new Set([key]);
                        if (e.shiftKey) {
                          if (nextSel.has(key)) nextSel.delete(key);
                          else nextSel.add(key);
                        }
                        onChangeSelectedKfKeys(nextSel);
                        onSeekFrame(clip.startFrame + kf.frame);
                        if (!onUpdateClip) return;
                        const selectedFramesForProp = ch.kfs
                          .filter((k) => nextSel.has(`${ch.prop}::${k.id}`))
                          .map((k) => k.frame);
                        (e.currentTarget.ownerSVGElement ?? e.currentTarget).setPointerCapture(e.pointerId);
                        dragRef.current = {
                          kind: 'keyframe',
                          prop: ch.prop,
                          kfId: kf.id,
                          origFrame: kf.frame,
                          origVal: kf.value,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          selectedFramesForProp,
                        };
                      }}
                    >
                      <title>{`${ch.prop} = ${kf.value.toFixed(2)} @ F${kf.frame} (${kf.interpolation})`}</title>
                    </rect>
                  </g>
                );
              });
            })}

            {/* Marquee Selection Box */}
            {marquee && (
              <rect
                x={Math.min(marquee.x0, marquee.x1)}
                y={Math.min(marquee.y0, marquee.y1)}
                width={Math.abs(marquee.x1 - marquee.x0)}
                height={Math.abs(marquee.y1 - marquee.y0)}
                fill="#8298B0"
                fillOpacity="0.14"
                stroke="#8298B0"
                strokeWidth="1"
                strokeDasharray="3 2"
                pointerEvents="none"
              />
            )}
          </svg>
        </div>
      </div>
    </div>
  );
});
