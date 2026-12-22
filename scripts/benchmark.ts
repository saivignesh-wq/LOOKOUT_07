import os from 'node:os';
import { applyColorGradingBuffer, BUILTIN_LUTS, createDefaultGrading } from '../src/engine/colorScience';
import { clearEffectCache, executeCachedClipPixelPipeline } from '../src/engine/effectCache';
import { compositeBuffers, createEffectInstance } from '../src/engine/effectsEngine';
import { renderTimelineAudioMixdownWav } from '../src/engine/exportEngine';
import { composeMultiMaskAlpha, createMaskLayer, upsertMaskKeyframe } from '../src/engine/maskRotoEngine';
import { detectDuplicateMedia, evaluateSmartBin, DEFAULT_SMART_BINS } from '../src/engine/proxyManager';
import { computeFrameDependencySignature, renderGraph } from '../src/engine/renderGraph';
import {
  createDefaultAudioProps,
  createDefaultKeying,
  createDefaultMask,
  createDefaultTransform,
  createDefaultTransition,
  createInitialProject,
  snapFrame,
  splitClipAtFrame,
} from '../src/engine/timelineLogic';
import { applyTransitionPixelPass, createTransitionConfig } from '../src/engine/transitionsEngine';
import type { Clip, MediaItem, ProjectState } from '../src/engine/types';
import {
  applyMultibandCompressor,
  applySidechainDucking,
  applySpatial3DPanner,
  createStereoBuffer,
  measureBroadcastLoudness,
} from '../src/engine/audioPostEngine';
import {
  evaluateAdvancedParticlesAtFrame,
  render3DExtrudedTitleRgba,
  renderAdvancedParticlesRgba,
} from '../src/engine/vfxParticles3dEngine';
import {
  renderFluidSimulationRgba,
  renderRigidBodiesRgba,
  simulateFluidAtFrame,
  simulateRigidBodiesAtFrame,
  vfxSimulationCache,
} from '../src/engine/vfxPhysicsEngine';

interface BenchmarkRow {
  scenario: string;
  resolution: string;
  iterations: number;
  avgMs: number;
  minMs: number;
  maxMs: number;
  throughput: string;
}

function makeSyntheticFrame(w: number, h: number, seed = 1): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const rowOff = y * w * 4;
    const gy = (y * 255) / Math.max(1, h - 1);
    for (let x = 0; x < w; x++) {
      const idx = rowOff + x * 4;
      buf[idx] = ((x + seed * 17) * 255 / Math.max(1, w - 1)) & 255;
      buf[idx + 1] = gy & 255;
      buf[idx + 2] = ((x ^ y ^ seed) & 255);
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

function measureSync(
  scenario: string,
  resolution: string,
  iterations: number,
  unitLabel: string,
  fn: (i: number) => void
): BenchmarkRow {
  // Warmup
  fn(0);
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    fn(i);
    times.push(performance.now() - t0);
  }
  const sum = times.reduce((a, b) => a + b, 0);
  const avgMs = sum / times.length;
  const minMs = Math.min(...times);
  const maxMs = Math.max(...times);
  const opsPerSec = avgMs > 0 ? 1000 / avgMs : 0;
  return {
    scenario,
    resolution,
    iterations,
    avgMs: Number(avgMs.toFixed(2)),
    minMs: Number(minMs.toFixed(2)),
    maxMs: Number(maxMs.toFixed(2)),
    throughput: `${opsPerSec.toFixed(1)} ${unitLabel}/s`,
  };
}

async function measureAsync(
  scenario: string,
  resolution: string,
  iterations: number,
  unitLabel: string,
  fn: (i: number) => Promise<void>
): Promise<BenchmarkRow> {
  await fn(0);
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    await fn(i);
    times.push(performance.now() - t0);
  }
  const sum = times.reduce((a, b) => a + b, 0);
  const avgMs = sum / times.length;
  const minMs = Math.min(...times);
  const maxMs = Math.max(...times);
  const opsPerSec = avgMs > 0 ? 1000 / avgMs : 0;
  return {
    scenario,
    resolution,
    iterations,
    avgMs: Number(avgMs.toFixed(2)),
    minMs: Number(minMs.toFixed(2)),
    maxMs: Number(maxMs.toFixed(2)),
    throughput: `${opsPerSec.toFixed(1)} ${unitLabel}/s`,
  };
}

async function runBenchmarks() {
  const cpus = os.cpus();
  console.log('=== LOOKOUT Core Engine Performance Benchmark ===');
  console.log(`Host: ${os.platform()} ${os.arch()} | CPUs: ${cpus.length}x ${cpus[0]?.model ?? 'CPU'} | RAM: ${Math.round(os.totalmem() / (1024 * 1024))} MB`);
  console.log(`Node: ${process.version} | Timestamp: ${new Date().toISOString()}\n`);

  const rows: BenchmarkRow[] = [];

  // 1. One 1080p video clip (primary grading)
  const w1080 = 1920, h1080 = 1080;
  const src1080 = makeSyntheticFrame(w1080, h1080, 1);
  const primaryGrade = { ...createDefaultGrading(), exposure: 0.35, contrast: 1.15, saturation: 1.18, temperature: 12 };
  rows.push(
    measureSync('1. Single 1080p Clip (Primary Grade)', '1920x1080', 4, 'fps', () => {
      const work = new Uint8ClampedArray(src1080);
      applyColorGradingBuffer(work, primaryGrade, w1080, h1080, 10);
    })
  );

  // 2. Multiple 1080p video tracks (3-layer compositing with blend modes)
  const layerA = makeSyntheticFrame(w1080, h1080, 2);
  const layerB = makeSyntheticFrame(w1080, h1080, 3);
  rows.push(
    measureSync('2. Multi-Track 1080p (3 Layers + Blend)', '1920x1080', 4, 'fps', () => {
      const comp = new Uint8ClampedArray(src1080);
      compositeBuffers(comp, layerA, 'screen', 0.72);
      compositeBuffers(comp, layerB, 'overlay', 0.55);
    })
  );

  // 3. Multiple 4K video tracks (2-layer 4K UHD compositing)
  const w4k = 3840, h4k = 2160;
  const src4kA = makeSyntheticFrame(w4k, h4k, 4);
  const src4kB = makeSyntheticFrame(w4k, h4k, 5);
  rows.push(
    measureSync('3. Multi-Track 4K UHD (2 Layers Comp)', '3840x2160', 3, 'fps', () => {
      const comp = new Uint8ClampedArray(src4kA);
      compositeBuffers(comp, src4kB, 'normal', 0.85);
    })
  );

  // 4. Complex effect stacks (640x360 preview tier with prefix cache hit on trailing param tweak)
  const wFx = 640, hFx = 360;
  const srcFx = makeSyntheticFrame(wFx, hFx, 6);
  const fxStack = [
    createEffectInstance('gaussian-blur'),
    createEffectInstance('unsharp-mask'),
    createEffectInstance('vignette'),
  ];
  clearEffectCache();
  // Prime prefix cache
  executeCachedClipPixelPipeline('bench-clip', 'src-1', srcFx, wFx, hFx, primaryGrade, true, fxStack, 12);
  rows.push(
    measureSync('4. Complex Effect Stack (Prefix Cached)', '640x360', 8, 'fps', (i) => {
      const tweaked = [
        fxStack[0],
        fxStack[1],
        { ...fxStack[2], params: { ...fxStack[2].params, amount: 0.3 + i * 0.02 } },
      ];
      executeCachedClipPixelPipeline('bench-clip', 'src-1', srcFx, wFx, hFx, primaryGrade, true, tweaked, 12);
    })
  );

  // 5. Colour grading with 3D LUTs (17^3 LUT + wheels + curves at 1080p)
  const cinemaLut = BUILTIN_LUTS[0];
  const lutGrade = {
    ...primaryGrade,
    luts: [{ ...cinemaLut, enabled: true, intensity: 0.85 }],
    wheels: {
      ...primaryGrade.wheels,
      liftWheel: { x: -0.05, y: 0.03, luma: 0 },
      gammaWheel: { x: 0.04, y: -0.02, luma: 0.02 },
      gainWheel: { x: 0.06, y: -0.03, luma: 0 },
    },
  };
  rows.push(
    measureSync('5. Colour Grading + 3D LUT (17^3)', '1920x1080', 3, 'fps', () => {
      const work = new Uint8ClampedArray(src1080);
      applyColorGradingBuffer(work, lutGrade, w1080, h1080, 15);
    })
  );

  // 6. Animated masks (Bezier + Ellipse + Feathering across repeated frames)
  let mask1 = createMaskLayer('bezier', { centerX: 0.5, centerY: 0.5, feather: 0.04 });
  mask1 = upsertMaskKeyframe(mask1, 0);
  mask1 = upsertMaskKeyframe({ ...mask1, centerX: 0.62, rotation: 18 }, 60);
  const mask2 = createMaskLayer('ellipse', { centerX: 0.4, centerY: 0.45, operation: 'subtract', feather: 0.03 });
  rows.push(
    measureSync('6. Animated Multi-Mask Raster (Repeat)', '640x360', 8, 'fps', (i) => {
      // Simulate scrubbing / playback hitting repeated & interpolated mask frames
      const frame = (i % 2) * 15;
      composeMultiMaskAlpha(wFx, hFx, [mask1, mask2], frame, undefined, 'clip');
    })
  );

  // 7. Multiple transitions (Zoom In + Glitch + Whip Pan pixel passes)
  const tr1 = { ...createTransitionConfig('zoom-in'), durationFrames: 24 };
  const tr2 = { ...createTransitionConfig('glitch'), durationFrames: 24 };
  const tr3 = { ...createTransitionConfig('whip-pan'), durationFrames: 24 };
  rows.push(
    measureSync('7. Multi-Transition Pixel Passes (3x)', '640x360', 6, 'fps', (i) => {
      let buf = applyTransitionPixelPass(srcFx, wFx, hFx, tr1, 0.45, 0.9, i);
      buf = applyTransitionPixelPass(buf, wFx, hFx, tr2, 0.5, 1.0, i);
      applyTransitionPixelPass(buf, wFx, hFx, tr3, 0.55, 0.9, i);
    })
  );

  // 8. Audio-heavy project (8 audio tracks, 16 overlapping clips, 3s offline WAV mixdown @ 48kHz)
  const audioProj: ProjectState = createInitialProject();
  audioProj.tracks = [];
  audioProj.clips = [];
  for (let t = 0; t < 8; t++) {
    audioProj.tracks.push({
      id: `a-bench-${t}`,
      name: `A${t + 1}`,
      kind: 'audio',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      syncLock: true,
      volume: 0.75,
      pan: (t - 3.5) * 0.2,
      height: 48,
      colorLabel: '#8E8E93',
    });
    for (let c = 0; c < 2; c++) {
      audioProj.clips.push({
        id: `ac-${t}-${c}`,
        name: `Audio ${t}-${c}`,
        kind: 'audio',
        trackId: `a-bench-${t}`,
        startFrame: c * 35,
        durationFrames: 60,
        sourceInFrame: 0,
        sourceTotalFrames: 180,
        transform: createDefaultTransform(),
        grading: createDefaultGrading(),
        effects: [],
        blendMode: 'normal',
        mask: createDefaultMask(),
        keying: createDefaultKeying(),
        audio: { ...createDefaultAudioProps(), fadeInFrames: 6, fadeOutFrames: 6 },
        transitionIn: createDefaultTransition(),
        transitionOut: createDefaultTransition(),
        keyframes: {},
      });
    }
  }
  rows.push(
    await measureAsync('8. Audio-Heavy Mixdown (8 Tracks/16 Clips)', '48kHz Stereo', 4, 'mix/s', async () => {
      await renderTimelineAudioMixdownWav(audioProj, 0, 90, 48000);
    })
  );

  // 9. Long-duration timeline (500 clips across 4 tracks: signature + snap + split)
  const longProj: ProjectState = createInitialProject();
  const baseClip = longProj.clips[0];
  const manyClips: Clip[] = [];
  for (let i = 0; i < 500; i++) {
    manyClips.push({
      ...baseClip,
      id: `long-c-${i}`,
      name: `Shot ${i}`,
      trackId: i % 2 === 0 ? 'v1' : 'v2',
      startFrame: i * 45,
      durationFrames: 45,
      linkedClipId: undefined,
    });
  }
  longProj.clips = manyClips;
  longProj.durationFrames = 500 * 45;
  rows.push(
    measureSync('9. Long Timeline Ops (500 Clips)', '22,500 frames', 25, 'ops/s', (i) => {
      const targetFrame = (i * 700) % 22000;
      computeFrameDependencySignature(longProj, targetFrame, 1920, 1080);
      snapFrame(targetFrame + 3, longProj.clips, null, targetFrame, [], null, null, 8);
      const splitTarget = longProj.clips[(i * 15) % longProj.clips.length];
      splitClipAtFrame(longProj.clips, splitTarget.id, splitTarget.startFrame + 20);
    })
  );

  // 10. Large media library (1,000 items duplicate detection + smart bins)
  const bigMedia: MediaItem[] = [];
  for (let i = 0; i < 1000; i++) {
    bigMedia.push({
      id: `media-bench-${i}`,
      name: `CAM_A_${String(i % 450).padStart(4, '0')}.mov`,
      bin: 'root',
      kind: i % 5 === 0 ? 'audio' : i % 3 === 0 ? 'image' : 'video',
      src: `synthetic://bench-${i}`,
      thumbnailUrl: '',
      durationFrames: 300 + (i % 120),
      fps: i % 2 === 0 ? 24 : 30,
      width: i % 4 === 0 ? 3840 : 1920,
      height: i % 4 === 0 ? 2160 : 1080,
      codec: 'H.264',
      fileSizeBytes: 12_000_000 + (i % 500) * 1000,
      favorite: i % 10 === 0,
      proxyStatus: i % 4 === 0 ? 'ready' : 'none',
    });
  }
  rows.push(
    measureSync('10. Large Media Library (1,000 Assets)', '1000 items', 20, 'ops/s', () => {
      detectDuplicateMedia(bigMedia);
      for (const bin of DEFAULT_SMART_BINS) {
        evaluateSmartBin(bigMedia, [], bin);
      }
    })
  );

  // 11. VFX Rigid-Body Debris Physics + Rasterization (48 bodies, 24 frames)
  const wSim = 320, hSim = 180;
  const simBase = makeSyntheticFrame(wSim, hSim, 11);
  rows.push(
    measureSync('11. VFX Rigid-Body Physics (48 Bodies)', '320x180', 8, 'sim/s', (i) => {
      simulateRigidBodiesAtFrame(24, {
        seed: 500 + i,
        bodyCount: 48,
        originX: 0.5,
        originY: 0.65,
        explosionForce: 8.5,
        gravity: 9.8,
        windX: 0.4,
        restitution: 0.55,
        friction: 0.6,
        floorY: 0.9,
      });
      renderRigidBodiesRgba(simBase, wSim, hSim, 24, {
        seed: 500 + i,
        bodyCount: 48,
      });
    })
  );

  // 12. VFX Eulerian Fluid / Fire / Smoke Solver (48x32 grid, 20 frames)
  vfxSimulationCache.clear();
  rows.push(
    measureSync('12. VFX Navier-Stokes Fluid Fire/Smoke', '48x32 -> 320x180', 6, 'sim/s', (i) => {
      simulateFluidAtFrame(20, {
        seed: 700 + i,
        mode: 'fire-explosion',
        gridWidth: 48,
        gridHeight: 32,
        emitterX: 0.5,
        emitterY: 0.72,
        buoyancy: 2.6,
        vorticity: 4.5,
        intensity: 1.35,
      });
      renderFluidSimulationRgba(simBase, wSim, hSim, 20, {
        seed: 700 + i,
        mode: 'fire-explosion',
        gridWidth: 48,
        gridHeight: 32,
        intensity: 1.2,
      });
    })
  );

  // 13. VFX Particle-to-Text + Extruded 3D Metallic Title Composite
  rows.push(
    measureSync('13. VFX Particle Formation + 3D Title', '320x180', 8, 'fps', (i) => {
      const f = 40 + i * 4;
      evaluateAdvancedParticlesAtFrame(f, {
        seed: 88,
        count: 450,
        mode: 'particle-to-text',
        text: 'LOOKOUT',
        formationStartFrame: 8,
        formationEndFrame: 68,
        vortexStrength: 1.2,
        turbulence: 0.35,
        gravity: 0.1,
      });
      const withParticles = renderAdvancedParticlesRgba(simBase, wSim, hSim, f, {
        seed: 88,
        count: 450,
        mode: 'particle-to-text',
        text: 'LOOKOUT',
      });
      render3DExtrudedTitleRgba(withParticles, wSim, hSim, f, {
        text: 'LOOKOUT',
        material: 'metallic',
        extrudeDepth: 0.12,
        bevelStrength: 0.65,
        cameraYawDeg: 14,
        cameraPitchDeg: -6,
        cameraZoom: 1.0,
        lightAzimuthDeg: 35,
        lightElevationDeg: 40,
        opacity: 1,
        shadowStrength: 0.6,
      });
    })
  );

  // 14. Audio Post DSP Chain + ITU-R BS.1770-4 LUFS / True Peak Metering (3s 48kHz Stereo)
  const benchMusic = createStereoBuffer(3.0, 48000);
  const benchKey = createStereoBuffer(3.0, 48000);
  for (let i = 0; i < benchMusic.left.length; i++) {
    const t = i / 48000;
    benchMusic.left[i] = 0.25 * Math.sin(2 * Math.PI * 220 * t);
    benchMusic.right[i] = 0.25 * Math.sin(2 * Math.PI * 330 * t);
    benchKey.left[i] = t > 1.0 && t < 1.8 ? 0.6 * Math.sin(2 * Math.PI * 90 * t) : 0;
    benchKey.right[i] = benchKey.left[i];
  }
  rows.push(
    measureSync('14. Audio Post DSP + BS.1770-4 LUFS', '3s 48kHz Stereo', 5, 'pass/s', () => {
      const ducked = applySidechainDucking(benchMusic, benchKey, { thresholdDb: -22, ratio: 6 });
      const spat = applySpatial3DPanner(ducked.buffer, { azimuthDeg: 30, distanceM: 1.5 });
      const mb = applyMultibandCompressor(spat, {
        low: { thresholdDb: -18, ratio: 3 },
        mid: { thresholdDb: -20, ratio: 2.5 },
        high: { thresholdDb: -22, ratio: 2.5 },
      });
      measureBroadcastLoudness(mb);
    })
  );

  // Clean up caches
  vfxSimulationCache.clear();
  clearEffectCache();
  renderGraph.clearAllCaches();

  console.table(rows);
  console.log('\nJSON_BENCHMARK_SUMMARY:', JSON.stringify(rows));
}

runBenchmarks().catch((err) => {
  console.error(err);
  process.exit(1);
});
