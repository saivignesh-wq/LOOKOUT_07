import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ChevronLeft,
  ChevronRight,
  Film,
  Layers,
  Pause,
  Play,
  X,
} from 'lucide-react';
import { renderMediaSourceFrame } from '../engine/renderer';
import { framesToTimecode } from '../engine/timelineLogic';
import type { MediaItem } from '../engine/types';

interface SourceMonitorProps {
  media: MediaItem | null;
  onInsertEdit: (media: MediaItem, inFrame: number, outFrame: number) => void;
  onOverwriteEdit: (media: MediaItem, inFrame: number, outFrame: number) => void;
  onClose: () => void;
}

export function SourceMonitor({
  media,
  onInsertEdit,
  onOverwriteEdit,
  onClose,
}: SourceMonitorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [sourceFrame, setSourceFrame] = useState(0);
  const [inFrame, setInFrame] = useState(0);
  const [outFrame, setOutFrame] = useState(120);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setPlaying(false);
    setSourceFrame(0);
    setInFrame(0);
    setOutFrame(media ? Math.max(1, media.durationFrames) : 120);
  }, [media?.id]);

  // Independent source playback loop
  useEffect(() => {
    if (!playing || !media) return;
    let rafId = 0;
    let last = performance.now();
    let acc = 0;
    const fps = Math.max(1, media.fps || 30);
    const frameMs = 1000 / fps;

    const tick = (now: number) => {
      acc += now - last;
      last = now;
      if (acc >= frameMs) {
        const step = Math.floor(acc / frameMs);
        acc -= step * frameMs;
        setSourceFrame((f) => {
          const next = f + step;
          if (next >= media.durationFrames) return 0;
          return next;
        });
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, media]);

  // Render active source media frame
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !media) return;
    renderMediaSourceFrame(canvas, media, sourceFrame, 480, 270);
  }, [media, sourceFrame]);

  const fps = media?.fps || 30;
  const maxFrames = Math.max(1, media?.durationFrames ?? 120);
  const effectiveOut = Math.max(inFrame + 1, Math.min(maxFrames, outFrame));

  return (
    <section
      aria-label="Source Monitor"
      data-testid="source-monitor"
      className="studio-panel rounded-lg flex flex-col h-full min-h-0 overflow-hidden"
    >
      {/* Header */}
      <div className="h-8 px-2.5 border-b border-[#303740] bg-[#20252B] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-semibold text-[#F0F2F5] whitespace-nowrap">Source</span>
          <span aria-hidden="true" className="text-[#737D88]">·</span>
          <span className="text-[11px] text-[#AAB1BA] truncate">
            {media ? media.name : 'No Source Loaded'}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Switch to single monitor"
          title="Close Source Monitor (Single Monitor Mode)"
          className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Viewport */}
      <div className="flex-1 min-h-0 bg-[#15181D] flex items-center justify-center p-2 relative overflow-hidden">
        {media ? (
          <div className="relative w-full h-full flex items-center justify-center">
            <canvas
              ref={canvasRef}
              className="max-w-full max-h-full aspect-video object-contain bg-black border border-[#303740] shadow-lg"
            />
            <div className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#15181D]/85 border border-[#303740] text-[10px] font-mono tabular-nums text-[#AAB1BA]">
              In {framesToTimecode(inFrame, fps)} · Out {framesToTimecode(effectiveOut, fps)}
            </div>
          </div>
        ) : (
          <div className="text-center space-y-1.5 px-4">
            <Film className="w-6 h-6 text-[#737D88] mx-auto" />
            <p className="text-xs text-[#AAB1BA]">Double-click a clip in Media Bin to load in Source</p>
          </div>
        )}
      </div>

      {/* Scrub Bar with In / Out Highlight */}
      <div className="px-2.5 pt-1.5 pb-1 bg-[#1B1F25] border-t border-[#303740] shrink-0">
        <div className="relative h-4 flex items-center">
          <div className="w-full h-1 rounded-full bg-[#272D34] relative overflow-hidden">
            {media && (
              <div
                className="absolute top-0 bottom-0 bg-white/30"
                style={{
                  left: `${(inFrame / maxFrames) * 100}%`,
                  width: `${((effectiveOut - inFrame) / maxFrames) * 100}%`,
                }}
              />
            )}
          </div>
          <input
            type="range"
            aria-label="Source monitor scrub"
            min={0}
            max={Math.max(0, maxFrames - 1)}
            value={Math.min(sourceFrame, Math.max(0, maxFrames - 1))}
            disabled={!media}
            onChange={(e) => {
              setPlaying(false);
              setSourceFrame(Number(e.target.value));
            }}
            className="lookout-slider absolute inset-0 w-full opacity-90"
          />
        </div>
      </div>

      {/* Transport & Insert/Overwrite Deck */}
      <div className="h-9 px-2.5 border-t border-[#303740] bg-[#20252B] flex items-center justify-between gap-2 shrink-0">
        <span className="font-mono tabular-nums text-[11px] text-[#F0F2F5] shrink-0">
          {framesToTimecode(sourceFrame, fps)}
        </span>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={!media}
            onClick={() => {
              setPlaying(false);
              setSourceFrame((f) => Math.max(0, f - 1));
            }}
            aria-label="Source step back"
            title="Step Back 1 Frame"
            className="w-6 h-6 rounded flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] disabled:opacity-30 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!media}
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? 'Pause source' : 'Play source'}
            title="Play / Pause Source"
            className="w-6 h-6 rounded-[6px] graphite-btn-active text-white disabled:opacity-30 flex items-center justify-center cursor-pointer"
          >
            {playing ? <Pause className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current ml-0.5" />}
          </button>
          <button
            type="button"
            disabled={!media}
            onClick={() => {
              setPlaying(false);
              setSourceFrame((f) => Math.min(maxFrames - 1, f + 1));
            }}
            aria-label="Source step forward"
            title="Step Forward 1 Frame"
            className="w-6 h-6 rounded flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] disabled:opacity-30 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!media}
            onClick={() => setInFrame(Math.min(sourceFrame, effectiveOut - 1))}
            title="Mark Source In"
            className="h-6 px-1.5 rounded text-[10px] font-mono text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] disabled:opacity-30 cursor-pointer"
          >
            [I
          </button>
          <button
            type="button"
            disabled={!media}
            onClick={() => setOutFrame(Math.max(sourceFrame + 1, inFrame + 1))}
            title="Mark Source Out"
            className="h-6 px-1.5 rounded text-[10px] font-mono text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] disabled:opacity-30 cursor-pointer"
          >
            O]
          </button>
          <button
            type="button"
            disabled={!media}
            onClick={() => media && onInsertEdit(media, inFrame, effectiveOut)}
            title="Insert Edit (Ripple Insert at Playhead)"
            className="h-6 px-2 rounded bg-[#191C21] border border-[#303740] hover:border-[#8298B0] text-[10px] font-medium text-[#F0F2F5] disabled:opacity-30 flex items-center gap-1 cursor-pointer"
          >
            <ArrowDownToLine className="w-3 h-3" />
            <span>Insert</span>
          </button>
          <button
            type="button"
            disabled={!media}
            onClick={() => media && onOverwriteEdit(media, inFrame, effectiveOut)}
            title="Overwrite Edit at Playhead"
            className="h-6 px-2 rounded bg-[#191C21] border border-[#303740] hover:border-[#8298B0] text-[10px] font-medium text-[#F0F2F5] disabled:opacity-30 flex items-center gap-1 cursor-pointer"
          >
            <Layers className="w-3 h-3" />
            <span>Overwrite</span>
          </button>
        </div>
      </div>
    </section>
  );
}
