import os from 'node:os';
import {
  createDefaultScene3DDocument,
  createDefaultScene3DNode,
  rasterizeScene3DDocumentPasses,
} from '../src/engine/scene3dEngine';
import {
  createDefaultVfxGraph,
  createVfxNode,
  executeVfxGraphPasses,
  vfxNodeCache,
} from '../src/engine/vfxGraphEngine';
import {
  evaluateAdvancedParticlesAtFrame,
  vfxParticleCache,
} from '../src/engine/vfxParticles3dEngine';
import {
  simulateClothAtFrame,
  simulateFluidAtFrame,
  simulateRigidBodiesAtFrame,
  vfxSimulationCache,
} from '../src/engine/vfxPhysicsEngine';

interface BenchRow {
  scenario: string;
  iterations: number;
  totalMs: number;
  avgMs: number;
  fpsOrOps: number;
  notes: string;
}

function makeSyntheticSource(w: number, h: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      buf[i] = (x * 255) / Math.max(1, w - 1);
      buf[i + 1] = (y * 255) / Math.max(1, h - 1);
      buf[i + 2] = ((x ^ y) * 3) & 255;
      buf[i + 3] = 255;
    }
  }
  return buf;
}

function measure(
  scenario: string,
  iterations: number,
  notes: string,
  fn: (i: number) => void
): BenchRow {
  const t0 = performance.now();
  for (let i = 0; i < iterations; i++) {
    fn(i);
  }
  const totalMs = performance.now() - t0;
  const avgMs = totalMs / Math.max(1, iterations);
  return {
    scenario,
    iterations,
    totalMs: Number(totalMs.toFixed(2)),
    avgMs: Number(avgMs.toFixed(2)),
    fpsOrOps: Number((avgMs > 0 ? 1000 / avgMs : 0).toFixed(2)),
    notes,
  };
}

function runVfx3dBenchmarks() {
  const cpus = os.cpus();
  console.log('=== LOOKOUT VFX & 3D Performance Benchmark ===');
  console.log(
    `Host: ${os.platform()} ${os.arch()} | CPUs: ${cpus.length}x ${cpus[0]?.model ?? 'CPU'} | MemUsed: ${(process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1)} MB`
  );

  const rows: BenchRow[] = [];
  const rw = 480;
  const rh = 270;
  const src = makeSyntheticSource(rw, rh);

  // Scenario A: Heavy VFX Graph across 24 sequential timeline frames (static filter chain + roto mask + glow + 3D scene)
  const heavyGraph = createDefaultVfxGraph();
  const colorNode = createVfxNode('color-correct', 260, 120);
  colorNode.params = { ...colorNode.params, saturation: 1.25, contrast: 1.12 };
  const rotoNode = createVfxNode('roto-mask-node', 260, 260);
  const glowNode = createVfxNode('glow-node', 420, 120);
  const sceneNode = createVfxNode('vfx-3d-scene', 420, 260);
  const mergeNode = createVfxNode('merge', 600, 140);
  const mediaIn = heavyGraph.nodes.find((n) => n.type === 'media-in')!;
  const mediaOut = heavyGraph.nodes.find((n) => n.type === 'media-out')!;
  heavyGraph.nodes = [mediaIn, colorNode, rotoNode, glowNode, sceneNode, mergeNode, mediaOut];
  heavyGraph.edges = [
    { id: 'e1', fromNodeId: mediaIn.id, fromPort: 'out', toNodeId: colorNode.id, toPort: 'in', portType: 'rgba' },
    { id: 'e2', fromNodeId: colorNode.id, fromPort: 'out', toNodeId: glowNode.id, toPort: 'in', portType: 'rgba' },
    { id: 'e3', fromNodeId: rotoNode.id, fromPort: 'matte', toNodeId: glowNode.id, toPort: 'mask', portType: 'mask' },
    { id: 'e4', fromNodeId: glowNode.id, fromPort: 'out', toNodeId: mergeNode.id, toPort: 'bg', portType: 'rgba' },
    { id: 'e5', fromNodeId: sceneNode.id, fromPort: 'out', toNodeId: mergeNode.id, toPort: 'fg', portType: 'rgba' },
    { id: 'e6', fromNodeId: mergeNode.id, fromPort: 'out', toNodeId: mediaOut.id, toPort: 'in', portType: 'rgba' },
  ];

  vfxNodeCache.clear();
  rows.push(
    measure('A. VFX Heavy Graph Scrub (24 frames, static filters + roto + 3D)', 24, `${rw}x${rh} beauty`, (i) => {
      executeVfxGraphPasses(heavyGraph, src, rw, rh, i + 1, { renderPass: 'beauty' });
    })
  );

  // Scenario B: Node Position Drag (x, y move only) + downstream param tweak
  rows.push(
    measure('B. VFX Graph Node Drag (UI x,y changes only, 20 ticks)', 20, `${rw}x${rh}`, (i) => {
      const moved = {
        ...heavyGraph,
        nodes: heavyGraph.nodes.map((n) =>
          n.id === glowNode.id ? { ...n, x: n.x + i * 2, y: n.y + i } : n
        ),
      };
      executeVfxGraphPasses(moved, src, rw, rh, 12, { renderPass: 'beauty' });
    })
  );

  // Scenario C: Complex 3D Scene (14 meshes + 3D Text + 2 lights) multi-pass rasterization
  const doc = createDefaultScene3DDocument();
  for (let k = 0; k < 12; k++) {
    const prims = ['box', 'sphere', 'cylinder', 'cone', 'torus'] as const;
    const node = createDefaultScene3DNode('mesh', {
      name: `Obj_${k}`,
      primitive: prims[k % prims.length],
    });
    node.transform.posX = ((k % 4) - 1.5) * 1.4;
    node.transform.posY = (Math.floor(k / 4) - 1) * 1.1;
    node.transform.posZ = -0.5 * (k % 3);
    if (node.material) {
      node.material.proceduralTexture = k % 2 === 0 ? 'checker' : 'grid';
    }
    doc.nodes.push(node);
  }
  rows.push(
    measure('C. 3D Scene Multi-Pass Raster (14 objs + 3DText, 12 frames)', 12, `${rw}x${rh} RGBA+Depth+Normal`, (i) => {
      rasterizeScene3DDocumentPasses(doc, rw, rh, i);
    })
  );

  // Scenario D: Rigid-body unbaked scrub/playback (60 bodies across frames 30..49)
  vfxSimulationCache.clear();
  rows.push(
    measure('D. Rigid-Body Sim Scrub (60 bodies, frames 30..49)', 20, 'unbaked sequential scrub', (i) => {
      simulateRigidBodiesAtFrame(30 + i, {
        seed: 42,
        bodyCount: 60,
        originX: 0.5,
        originY: 0.5,
        explosionForce: 8.5,
        gravity: 9.8,
        windX: 0.2,
        restitution: 0.5,
        friction: 0.6,
        floorY: 0.9,
      });
    })
  );

  // Scenario E: Cloth Sim unbaked scrub/playback (16x12 across frames 25..44)
  vfxSimulationCache.clear();
  rows.push(
    measure('E. Cloth Sim Scrub (16x12 grid, frames 25..44)', 20, 'unbaked sequential scrub', (i) => {
      simulateClothAtFrame(25 + i, {
        cols: 16,
        rows: 12,
        windX: 2.2,
        gravity: 5.5,
        stiffness: 0.88,
        damping: 0.985,
      });
    })
  );

  // Scenario F: Fluid Sim unbaked sequential scrub (56x36 across frames 20..34)
  vfxSimulationCache.clear();
  rows.push(
    measure('F. Fluid Sim Scrub (56x36 grid, frames 20..34)', 15, 'sequential Navier-Stokes', (i) => {
      simulateFluidAtFrame(20 + i, {
        seed: 99,
        mode: 'fire-explosion',
        gridWidth: 56,
        gridHeight: 36,
        emitterX: 0.5,
        emitterY: 0.75,
        buoyancy: 2.8,
        vorticity: 4.5,
        intensity: 1.25,
      });
    })
  );

  // Scenario G: Particle Formation (500 particles, frames 10..39)
  vfxParticleCache.clear();
  rows.push(
    measure('G. Particle System Eval (500 particles, frames 10..39)', 30, 'particle-to-text', (i) => {
      evaluateAdvancedParticlesAtFrame(10 + i, {
        seed: 33,
        count: 500,
        mode: 'particle-to-text',
        text: 'LOOKOUT',
        formationStartFrame: 4,
        formationEndFrame: 60,
        vortexStrength: 1.0,
        turbulence: 0.4,
        gravity: 0.15,
      });
    })
  );

  console.table(rows);
  console.log('JSON_VFX3D_BENCHMARK:', JSON.stringify(rows));
}

runVfx3dBenchmarks();
