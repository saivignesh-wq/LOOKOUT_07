import { memo, useEffect, useMemo, useRef } from 'react';
import { Volume2, VolumeX, X } from 'lucide-react';
import { audioEngine } from '../engine/audioEngine';
import type { Clip, Track } from '../engine/types';

interface AudioMixerPanelProps {
  tracks: Track[];
  activeAudioClip?: Clip;
  selectedAudioClip?: Clip | null;
  isPlaying: boolean;
  onUpdateTrack: (trackId: string, patch: Partial<Track>) => void;
  onUpdateClip?: (clipId: string, updater: (clip: Clip) => Clip) => void;
  onClose?: () => void;
  fullConsole?: boolean;
}

/** High-performance imperative stereo VU meter drawn on a tiny canvas (zero React re-renders). */
function drawStereoVu(canvas: HTMLCanvasElement | null, left: number, right: number): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const segments = 16;
  const pad = 2;
  const gap = 2;
  const colGap = 4;
  const colW = Math.floor((w - pad * 2 - colGap) / 2);
  const segH = (h - pad * 2 - gap * (segments - 1)) / segments;

  const levels = [Math.max(0, Math.min(1, left)), Math.max(0, Math.min(1, right))];
  for (let ch = 0; ch < 2; ch++) {
    const x = pad + ch * (colW + colGap);
    const activeCount = Math.round(levels[ch] * segments);
    for (let i = 0; i < segments; i++) {
      const y = h - pad - (i + 1) * segH - i * gap;
      if (i < activeCount) {
        ctx.fillStyle = i >= 14 ? '#f87171' : i >= 11 ? '#e2e8f0' : '#9298a3';
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
      }
      ctx.fillRect(x, y, colW, Math.max(1, segH));
    }
  }
}

export const AudioMixerPanel = memo(function AudioMixerPanel({
  tracks,
  activeAudioClip,
  selectedAudioClip,
  isPlaying,
  onUpdateTrack,
  onUpdateClip,
  onClose,
  fullConsole = false,
}: AudioMixerPanelProps) {
  const masterCanvasRef = useRef<HTMLCanvasElement>(null);
  const masterDbRef = useRef<HTMLSpanElement>(null);
  const trackCanvasMapRef = useRef<Map<string, HTMLCanvasElement>>(new Map());

  const audioTracks = useMemo(() => tracks.filter((t) => t.kind === 'audio'), [tracks]);
  const audioTracksRef = useRef(audioTracks);
  audioTracksRef.current = audioTracks;
  const activeClipRef = useRef(activeAudioClip);
  activeClipRef.current = activeAudioClip;

  useEffect(() => {
    const paintZero = () => {
      drawStereoVu(masterCanvasRef.current, 0, 0);
      if (masterDbRef.current) masterDbRef.current.textContent = '-∞';
      for (const canvas of trackCanvasMapRef.current.values()) {
        drawStereoVu(canvas, 0, 0);
      }
    };

    if (!isPlaying) {
      paintZero();
      return;
    }

    let rafId = 0;
    let lastTs = 0;
    const tick = (ts: number) => {
      if (ts - lastTs >= 40) {
        lastTs = ts;
        const m = audioEngine.getMeterLevel(true, activeClipRef.current);
        drawStereoVu(masterCanvasRef.current, m.left, m.right);
        if (masterDbRef.current) {
          masterDbRef.current.textContent = m.db <= -55 ? '-∞' : `${m.db.toFixed(1)}dB`;
        }
        if (fullConsole) {
          for (const t of audioTracksRef.current) {
            const canvas = trackCanvasMapRef.current.get(t.id) ?? null;
            if (!canvas) continue;
            const tm = t.muted ? { level: 0 } : audioEngine.getTrackMeters(t.id);
            drawStereoVu(canvas, tm.level, tm.level);
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, fullConsole]);

  const dspClip = selectedAudioClip?.kind === 'audio' ? selectedAudioClip : activeAudioClip;

  return (
    <section
      aria-label="Audio Mixer"
      className="studio-panel rounded-lg flex flex-col h-full min-h-0 overflow-hidden"
    >
      <div className="h-8 px-3 border-b border-[#303740] bg-[#20252B] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold text-[#F0F2F5]">Audio Mixer</span>
          <span className="text-[10px] font-mono text-[#737D88]">48kHz · 24-bit Stereo Bus</span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audio mixer"
            className="w-5 h-5 rounded flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 p-2.5 flex items-stretch gap-2.5 overflow-x-auto bg-[#15181D]">
        {/* Individual Track Channel Strips */}
        {audioTracks.map((t) => {
          const dbText = t.volume <= 0.01 ? '-∞' : `${(20 * Math.log10(t.volume)).toFixed(1)}dB`;

          return (
            <div
              key={t.id}
              className={`${fullConsole ? 'w-32' : 'w-28'} shrink-0 rounded-md bg-[#1B1F25] border border-[#303740] p-2 flex flex-col justify-between gap-2`}
            >
              <div className="flex items-center justify-between gap-1 border-b border-[#303740] pb-1">
                <span className="text-[10px] font-semibold text-[#F0F2F5] truncate">{t.name}</span>
                <span className="text-[9px] font-mono tabular-nums text-[#AAB1BA]">{dbText}</span>
              </div>

              {fullConsole && (
                <div className="flex-1 flex items-center justify-center py-1 min-h-[72px]">
                  <canvas
                    ref={(el) => {
                      if (el) {
                        trackCanvasMapRef.current.set(t.id, el);
                        if (!isPlaying) drawStereoVu(el, 0, 0);
                      } else {
                        trackCanvasMapRef.current.delete(t.id);
                      }
                    }}
                    width={24}
                    height={72}
                    className="w-6 h-full max-h-[88px] rounded-sm bg-[#15181D] border border-[#303740]"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-[9px] text-[#AAB1BA]">
                  <div className="flex justify-between font-mono">
                    <span>Fader</span>
                    <span>{Math.round(t.volume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    aria-label={`${t.name} volume`}
                    min={0}
                    max={2}
                    step={0.02}
                    value={t.volume}
                    onChange={(e) => onUpdateTrack(t.id, { volume: parseFloat(e.target.value) })}
                    className="lookout-slider w-full mt-0.5"
                  />
                </label>
                <label className="block text-[9px] text-[#AAB1BA]">
                  <div className="flex justify-between font-mono">
                    <span>Pan</span>
                    <span>{t.pan === 0 ? 'C' : t.pan < 0 ? `L${Math.round(-t.pan * 100)}` : `R${Math.round(t.pan * 100)}`}</span>
                  </div>
                  <input
                    type="range"
                    aria-label={`${t.name} pan`}
                    min={-1}
                    max={1}
                    step={0.05}
                    value={t.pan}
                    onChange={(e) => onUpdateTrack(t.id, { pan: parseFloat(e.target.value) })}
                    className="lookout-slider w-full mt-0.5"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => onUpdateTrack(t.id, { muted: !t.muted })}
                  aria-label={`Mute ${t.name}`}
                  className={`h-6 rounded-[5px] text-[10px] flex items-center justify-center cursor-pointer transition-all ${
                    t.muted ? 'graphite-btn-active text-white font-semibold' : 'bg-[#0C0D10] border border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5]'
                  }`}
                >
                  {t.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateTrack(t.id, { solo: !t.solo })}
                  aria-label={`Solo ${t.name}`}
                  className={`h-6 rounded-[5px] text-[10px] font-mono font-semibold cursor-pointer transition-all ${
                    t.solo ? 'graphite-btn-active text-white' : 'bg-[#0C0D10] border border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5]'
                  }`}
                >
                  S
                </button>
              </div>
            </div>
          );
        })}

        {/* Dedicated DSP Rack (EQ, Compressor, Limiter, Fades) in Full Audio Console */}
        {fullConsole && dspClip && onUpdateClip && (
          <div className="flex-1 min-w-[260px] rounded-md bg-[#1B1F25] border border-[#303740] p-2.5 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between border-b border-[#303740] pb-1">
              <span className="text-[10px] font-semibold text-[#F0F2F5]">Channel DSP · {dspClip.name}</span>
              <span className="text-[9px] font-mono text-[#737D88]">3-Band EQ · Dynamics</span>
            </div>

            <div className="grid grid-cols-3 gap-3 flex-1 items-center">
              {/* 3-Band EQ */}
              <div className="space-y-1.5">
                <p className="text-[9px] font-semibold text-[#AAB1BA]">PARAMETRIC EQ</p>
                {(
                  [
                    ['Low 180Hz', 'eqLowDb'],
                    ['Mid 1.2kHz', 'eqMidDb'],
                    ['High 6kHz', 'eqHighDb'],
                  ] as const
                ).map(([label, key]) => (
                  <label key={key} className="block text-[9px] text-[#AAB1BA]">
                    <div className="flex justify-between font-mono">
                      <span>{label}</span>
                      <span className="text-[#F0F2F5]">{dspClip.audio[key].toFixed(1)} dB</span>
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={dspClip.audio[key]}
                      onChange={(e) =>
                        onUpdateClip(dspClip.id, (c) => ({
                          ...c,
                          audio: { ...c.audio, [key]: parseFloat(e.target.value) },
                        }))
                      }
                      className="lookout-slider w-full"
                    />
                  </label>
                ))}
              </div>

              {/* Compressor & Limiter */}
              <div className="space-y-1.5">
                <p className="text-[9px] font-semibold text-[#AAB1BA]">COMP & LIMITER</p>
                <label className="block text-[9px] text-[#AAB1BA]">
                  <div className="flex justify-between font-mono">
                    <span>Threshold</span>
                    <span className="text-[#F0F2F5]">{dspClip.audio.compressorThreshold} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-48}
                    max={0}
                    step={1}
                    value={dspClip.audio.compressorThreshold}
                    onChange={(e) =>
                      onUpdateClip(dspClip.id, (c) => ({
                        ...c,
                        audio: { ...c.audio, compressorThreshold: parseFloat(e.target.value) },
                      }))
                    }
                    className="lookout-slider w-full"
                  />
                </label>
                <label className="block text-[9px] text-[#AAB1BA]">
                  <div className="flex justify-between font-mono">
                    <span>Ratio</span>
                    <span className="text-[#F0F2F5]">{dspClip.audio.compressorRatio}:1</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={20}
                    step={0.5}
                    value={dspClip.audio.compressorRatio}
                    onChange={(e) =>
                      onUpdateClip(dspClip.id, (c) => ({
                        ...c,
                        audio: { ...c.audio, compressorRatio: parseFloat(e.target.value) },
                      }))
                    }
                    className="lookout-slider w-full"
                  />
                </label>
                <label className="block text-[9px] text-[#AAB1BA]">
                  <div className="flex justify-between font-mono">
                    <span>Limiter</span>
                    <span className="text-[#F0F2F5]">{dspClip.audio.limiterCeiling.toFixed(1)} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-6}
                    max={0}
                    step={0.1}
                    value={dspClip.audio.limiterCeiling}
                    onChange={(e) =>
                      onUpdateClip(dspClip.id, (c) => ({
                        ...c,
                        audio: { ...c.audio, limiterCeiling: parseFloat(e.target.value) },
                      }))
                    }
                    className="lookout-slider w-full"
                  />
                </label>
              </div>

              {/* Clip Gain & Fades */}
              <div className="space-y-1.5">
                <p className="text-[9px] font-semibold text-[#AAB1BA]">GAIN & FADES</p>
                <label className="block text-[9px] text-[#AAB1BA]">
                  <div className="flex justify-between font-mono">
                    <span>Clip Gain</span>
                    <span className="text-[#F0F2F5]">{dspClip.audio.gainDb.toFixed(1)} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-24}
                    max={24}
                    step={0.5}
                    value={dspClip.audio.gainDb}
                    onChange={(e) =>
                      onUpdateClip(dspClip.id, (c) => ({
                        ...c,
                        audio: { ...c.audio, gainDb: parseFloat(e.target.value) },
                      }))
                    }
                    className="lookout-slider w-full"
                  />
                </label>
                <label className="block text-[9px] text-[#AAB1BA]">
                  <div className="flex justify-between font-mono">
                    <span>Fade In</span>
                    <span className="text-[#F0F2F5]">{dspClip.audio.fadeInFrames}f</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={90}
                    step={1}
                    value={dspClip.audio.fadeInFrames}
                    onChange={(e) =>
                      onUpdateClip(dspClip.id, (c) => ({
                        ...c,
                        audio: { ...c.audio, fadeInFrames: parseInt(e.target.value, 10) },
                      }))
                    }
                    className="lookout-slider w-full"
                  />
                </label>
                <label className="block text-[9px] text-[#AAB1BA]">
                  <div className="flex justify-between font-mono">
                    <span>Fade Out</span>
                    <span className="text-[#F0F2F5]">{dspClip.audio.fadeOutFrames}f</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={90}
                    step={1}
                    value={dspClip.audio.fadeOutFrames}
                    onChange={(e) =>
                      onUpdateClip(dspClip.id, (c) => ({
                        ...c,
                        audio: { ...c.audio, fadeOutFrames: parseInt(e.target.value, 10) },
                      }))
                    }
                    className="lookout-slider w-full"
                  />
                </label>
              </div>
            </div>
          </div>
        )}

        {/* Master Stereo Output Bus */}
        <div className="w-28 shrink-0 rounded-md bg-[#20252B] border border-[#303740] p-2 flex flex-col justify-between">
          <div className="flex items-center justify-between border-b border-[#303740] pb-1">
            <span className="text-[10px] font-semibold text-[#F0F2F5]">MASTER</span>
            <span ref={masterDbRef} className="text-[9px] font-mono tabular-nums text-[#AAB1BA]">
              -∞
            </span>
          </div>

          <div className="flex-1 flex items-center justify-center py-2 min-h-[68px]">
            <canvas
              ref={masterCanvasRef}
              width={28}
              height={84}
              className="w-7 h-full max-h-[96px] rounded-sm bg-[#15181D] border border-[#303740]"
            />
          </div>

          <div className="flex items-center justify-around text-[9px] font-mono text-[#737D88]">
            <span>L</span>
            <span>R</span>
          </div>
        </div>
      </div>
    </section>
  );
});
