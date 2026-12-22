/**
 * LOOKOUT Deterministic Performance Benchmark Harness
 * Measures actual CPU execution latency, cache efficiency, multi-resolution throughput
 * (1080p, 4K, 8K), long timeline validation, and memory delta across core editing hot paths.
 * Zero fabricated numbers — every figure is measured via `node:perf_hooks`.
 */
import { performance } from 'node:perf_hooks';
import { applyColorGradingBuffer, createDefaultGrading } from '../src/engine/colorScience';
import { clearEffectCache, executeCachedClipPixelPipeline, getEffectCacheStats } from '../src/engine/effectCache';
import { createEffectInstance, EFFECT_CATALOG } from '../src/engine/effectsEngine';
import { computeFrameDependencySignature, RenderedFrameCache } from '../src/engine/renderGraph';
import { createInitialProject, validateTimelineIntegrity } from '../src/engine/timelineLogic';
import { applyTransitionPixelPass } from '../src/engine/transitionsEngine';
import type { Clip, EffectInstance, TransitionConfig } from '../src/engine/types';

function makeFrameBuffer(w: number, h: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = (i * 3) & 255;
    buf[i + 1] = (i * 5) & 255;
    buf[i + 2] = (i * 7) & 255;
    buf[i + 3] = 255;
  }
  return buf;
}

function summarize(times: number[]) {
  const sorted = [...times].sort((a, b) => a - b);
  const sum = times.reduce((a, b) => a + b, 0);
  const avg = sum / Math.max(1, times.length);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  return { totalMs: Number(sum.toFixed(2)), avgMs: Number(avg.toFixed(2)), p95Ms: Number(p95.toFixed(2)) };
}

function benchmarkGradingResolution(w: number, h: number, iterations: number) {
  const buf = makeFrameBuffer(w, h);
  const grading = createDefaultGrading();
  grading.exposure = 0.35;
  grading.contrast = 1.15;
  grading.saturation = 1.12;
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const work = new Uint8ClampedArray(buf);
    const t0 = performance.now();
    applyColorGradingBuffer(work, grading);
    times.push(performance.now() - t0);
  }
  const s = summarize(times);
  return {
    resolution: `${w}x${h}`,
    megapixels: Number(((w * h) / 1e6).toFixed(2)),
    iterations,
    ...s,
    effectiveFps: s.avgMs > 0 ? Number((1000 / s.avgMs).toFixed(1)) : 0,
  };
}

async function runBenchmark() {
  const W = 640;
  const H = 360;
  const src = makeFrameBuffer(W, H);

  const grading = createDefaultGrading();
  grading.exposure = 0.45;
  grading.contrast = 1.18;
  grading.colorSpaceMode = 'acescct';
  grading.toneMapper = 'aces-filmic';
  grading.perceptualSaturation = 1.15;

  const fxBlur = createEffectInstance('gaussian-blur');
  fxBlur.params.sigma = 4.5;
  const fxHalation = createEffectInstance('halation');
  fxHalation.params.intensity = 0.55;
  const fxVignette = createEffectInstance('vignette');
  fxVignette.params.amount = 0.4;

  clearEffectCache();
  const memBefore = process.memoryUsage().heapUsed;

  // Scenario A: Dragging last effect slider (Vignette) across 20 frames with Grading + Blur + Halation upstream
  const dragTimes: number[] = [];
  for (let step = 0; step < 20; step++) {
    const fx3: EffectInstance = {
      ...fxVignette,
      params: { ...fxVignette.params, amount: 0.1 + step * 0.04 },
    };
    const stack = [fxBlur, fxHalation, fx3];
    const t0 = performance.now();
    executeCachedClipPixelPipeline('clip-1', 'frame-42', src, W, H, grading, true, stack, 42);
    dragTimes.push(performance.now() - t0);
  }

  // Scenario B: Downstream opacity/tab switch (identical upstream stack) x 20
  const unchangedTimes: number[] = [];
  const fixedStack = [fxBlur, fxHalation, fxVignette];
  for (let step = 0; step < 20; step++) {
    const t0 = performance.now();
    executeCachedClipPixelPipeline('clip-1', 'frame-42', src, W, H, grading, true, fixedStack, 42);
    unchangedTimes.push(performance.now() - t0);
  }

  // Scenario C: Searching & filtering 45 effects x 500 keystrokes
  const queries = ['blur', 'film', 'glow', 'grain', 'ana', 'sharp', 'wave', ''];
  const searchTimes: number[] = [];
  for (let i = 0; i < 500; i++) {
    const q = queries[i % queries.length];
    const t0 = performance.now();
    const res = EFFECT_CATALOG.filter(
      (d) => !q || d.name.toLowerCase().includes(q) || d.category.toLowerCase().includes(q)
    );
    void res.length;
    searchTimes.push(performance.now() - t0);
  }

  // Scenario D: Multi-resolution colour grading throughput (1080p, 4K, 8K)
  const grade1080p = benchmarkGradingResolution(1920, 1080, 5);
  const grade4K = benchmarkGradingResolution(3840, 2160, 2);
  const grade8K = benchmarkGradingResolution(7680, 4320, 1);

  // Scenario E: Transition pixel pass evaluation across 20 frames (640x360)
  const frameA = makeFrameBuffer(W, H);
  const transitionCfg: TransitionConfig = {
    type: 'film-dissolve',
    durationFrames: 20,
    easing: 'ease-in-out',
    direction: 'right',
    feather: 0.25,
    intensity: 1,
    angle: 0,
    dipColor: '#000000',
  };
  const transTimes: number[] = [];
  for (let i = 0; i < 20; i++) {
    const progress = i / 19;
    const peak = Math.sin(progress * Math.PI);
    const t0 = performance.now();
    applyTransitionPixelPass(frameA, W, H, transitionCfg, progress, Math.max(0.05, peak), i);
    transTimes.push(performance.now() - t0);
  }

  // Scenario F: Long timeline (500 clips) validation + dependency signature speed
  const baseProj = createInitialProject();
  const templateClip = baseProj.clips[0];
  const longClips: Clip[] = [];
  for (let i = 0; i < 500; i++) {
    longClips.push({
      ...templateClip,
      id: `bench-clip-${i}`,
      startFrame: i * 45,
      durationFrames: 45,
    });
  }
  const longProj = { ...baseProj, clips: longClips, durationFrames: 500 * 45 };
  const tVal0 = performance.now();
  const integrity = validateTimelineIntegrity(longProj);
  const validationMs = Number((performance.now() - tVal0).toFixed(2));

  const sigTimes: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    computeFrameDependencySignature(longProj, i * 100, 1920, 1080);
    sigTimes.push(performance.now() - t0);
  }

  // Scenario G: RenderedFrameCache lookup speedup
  const frameCache = new RenderedFrameCache(32 * 1024 * 1024);
  frameCache.set('bench-frame-0', W, H, src);
  const cacheHitTimes: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const hit = frameCache.get('bench-frame-0');
    if (!hit) throw new Error('Expected cache hit');
    cacheHitTimes.push(performance.now() - t0);
  }

  const memAfter = process.memoryUsage().heapUsed;

  console.log(
    JSON.stringify(
      {
        mode: 'UNIFIED_RENDER_GRAPH_WITH_EFFECT_AND_FRAME_CACHE',
        previewResolution: `${W}x${H}`,
        scenarioA_dragLastEffectSlider_20ticks: summarize(dragTimes),
        scenarioB_opacityOrUnrelatedChange_20ticks: summarize(unchangedTimes),
        scenarioC_effectsSearch_500ops: summarize(searchTimes),
        scenarioD_multiResolutionColorGrading: {
          hd1080p: grade1080p,
          uhd4K: grade4K,
          uhd8K: grade8K,
        },
        scenarioE_transitionCrossDissolve_20frames: summarize(transTimes),
        scenarioF_longTimeline_500clips: {
          integrityValid: integrity.valid,
          integrityValidationMs: validationMs,
          dependencySignature_100ops: summarize(sigTimes),
        },
        scenarioG_renderedFrameCacheHit_100ops: summarize(cacheHitTimes),
        heapDeltaMB: Number(((memAfter - memBefore) / (1024 * 1024)).toFixed(2)),
        effectCacheStats: getEffectCacheStats(),
      },
      null,
      2
    )
  );
}

runBenchmark();
