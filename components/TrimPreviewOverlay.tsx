import { memo, useEffect, useRef } from 'react';
import { renderClipSourceFrame } from '../engine/renderer';
import { framesToTimecode } from '../engine/timelineLogic';
import type { ProjectState } from '../engine/types';

export interface TrimPreviewState {
  mode: 'trim-left' | 'trim-right' | 'ripple-left' | 'ripple-right' | 'rate-left' | 'rate-right' | 'roll' | 'slip' | 'slide';
  clipId: string;
  deltaFrames: number;
  leftClipId: string | null;
  leftFrame: number;
  leftLabel: string;
  rightClipId: string | null;
  rightFrame: number;
  rightLabel: string;
}

interface TrimPreviewOverlayProps {
  project: ProjectState;
  preview: TrimPreviewState;
}

const MODE_LABELS: Record<TrimPreviewState['mode'], string> = {
  'trim-left': 'TRIM IN',
  'trim-right': 'TRIM OUT',
  'ripple-left': 'RIPPLE IN',
  'ripple-right': 'RIPPLE OUT',
  'rate-left': 'RATE STRETCH IN',
  'rate-right': 'RATE STRETCH OUT',
  roll: 'ROLL EDIT',
  slip: 'SLIP SOURCE',
  slide: 'SLIDE CLIP',
};

export const TrimPreviewOverlay = memo(function TrimPreviewOverlay({
  project,
  preview,
}: TrimPreviewOverlayProps) {
  const leftCanvasRef = useRef<HTMLCanvasElement>(null);
  const rightCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      const leftClip = preview.leftClipId
        ? project.clips.find((c) => c.id === preview.leftClipId) ?? null
        : null;
      const rightClip = preview.rightClipId
        ? project.clips.find((c) => c.id === preview.rightClipId) ?? null
        : null;

      if (leftCanvasRef.current) {
        renderClipSourceFrame(leftCanvasRef.current, project, leftClip, preview.leftFrame, 224, 126);
      }
      if (rightCanvasRef.current) {
        renderClipSourceFrame(rightCanvasRef.current, project, rightClip, preview.rightFrame, 224, 126);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [project, preview]);

  const fps = project.canvas.fps || 30;
  const sign = preview.deltaFrames >= 0 ? '+' : '';

  return (
    <div
      data-testid="trim-preview-overlay"
      className="fixed bottom-[276px] left-1/2 -translate-x-1/2 z-40 pointer-events-none select-none"
    >
      <div className="liquid-glass-floating rounded-[8px] p-2.5 border border-white/[0.18] shadow-2xl bg-[#15181D]/95">
        <div className="flex items-center justify-between gap-4 px-1 pb-1.5 text-[10px] font-mono">
          <span className="text-[#AAB1BA] tracking-wider font-semibold">
            {MODE_LABELS[preview.mode]}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded bg-[#272D34] font-semibold tabular-nums ${
              preview.deltaFrames === 0 ? 'text-[#AAB1BA]' : 'text-[#F0F2F5]'
            }`}
          >
            {sign}
            {preview.deltaFrames}f ({sign}
            {(preview.deltaFrames / fps).toFixed(2)}s)
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <div className="w-[224px] h-[126px] rounded-lg overflow-hidden border border-[#303740] bg-[#101216]">
              <canvas ref={leftCanvasRef} width={224} height={126} className="w-full h-full block" />
            </div>
            <div className="flex items-center justify-between text-[9px] font-mono text-[#AAB1BA] px-0.5">
              <span className="truncate max-w-[130px]">{preview.leftLabel}</span>
              <span className="tabular-nums text-[#F0F2F5]">{framesToTimecode(Math.max(0, preview.leftFrame), fps)}</span>
            </div>
          </div>

          <div className="space-y-1">
            <div className="w-[224px] h-[126px] rounded-lg overflow-hidden border border-[#303740] bg-[#101216]">
              <canvas ref={rightCanvasRef} width={224} height={126} className="w-full h-full block" />
            </div>
            <div className="flex items-center justify-between text-[9px] font-mono text-[#AAB1BA] px-0.5">
              <span className="truncate max-w-[130px]">{preview.rightLabel}</span>
              <span className="tabular-nums text-[#F0F2F5]">{framesToTimecode(Math.max(0, preview.rightFrame), fps)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
