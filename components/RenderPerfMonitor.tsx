import { memo, useEffect, useState } from 'react';
import { Activity, AlertTriangle, Cpu, HardDrive, Layers, RotateCcw, Trash2, X } from 'lucide-react';
import { memoryManager } from '../engine/memoryManager';
import { perfMonitor } from '../engine/perfMonitor';
import {
  getUnifiedPipelineSnapshot,
  setUnifiedPipelineEnabled,
  subscribeUnifiedPipeline,
  type UnifiedPipelineSnapshot,
} from '../engine/pipelineGraphFacade';
import { renderQuality } from '../engine/renderQuality';
import type { GpuCapabilities, PerformanceProfileMode, RenderTelemetrySnapshot } from '../engine/types';
import { gpuBackend } from '../engine/webgpuBackend';

interface RenderPerfMonitorProps {
  onClose: () => void;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * LOOKOUT Real-Time Render & Hardware Performance Monitor
 *
 * Displays strictly measured runtime telemetry from `perfMonitor`, `renderGraph`,
 * `processingScheduler`, `workerPool`, `unifiedCache`, `backendSelector`, `memoryManager`,
 * and `gpuBackend`. Explicitly discloses browser-sandbox limitations for OS-level
 * CPU% / GPU% hardware counters rather than fabricating telemetry.
 */
export const RenderPerfMonitor = memo(function RenderPerfMonitor({ onClose }: RenderPerfMonitorProps) {
  const [snap, setSnap] = useState<RenderTelemetrySnapshot>(() => perfMonitor.getSnapshot());
  const [gpuCaps, setGpuCaps] = useState<GpuCapabilities>(() => gpuBackend.getCapabilities());
  const [pipelineSnap, setPipelineSnap] = useState<UnifiedPipelineSnapshot>(() =>
    getUnifiedPipelineSnapshot()
  );

  useEffect(() => {
    const unsubPerf = perfMonitor.subscribe((next) => {
      setSnap(next);
      setGpuCaps(gpuBackend.getCapabilities());
      setPipelineSnap(getUnifiedPipelineSnapshot());
    });
    const unsubPipe = subscribeUnifiedPipeline((next) => {
      setPipelineSnap(next);
    });
    return () => {
      unsubPerf();
      unsubPipe();
    };
  }, []);

  const cachePct =
    snap.frameCacheLimitBytes > 0
      ? Math.min(100, Math.round((snap.frameCacheBytes / snap.frameCacheLimitBytes) * 100))
      : 0;
  const heapPct =
    snap.jsHeapUsedMB !== null && snap.jsHeapLimitMB !== null && snap.jsHeapLimitMB > 0
      ? Math.min(100, Math.round((snap.jsHeapUsedMB / snap.jsHeapLimitMB) * 100))
      : null;

  const pressureBadgeClass =
    snap.memoryPressure === 'critical'
      ? 'bg-red-500/20 border-red-400/40 text-red-200'
      : snap.memoryPressure === 'elevated'
        ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
        : 'bg-[#1D2129] border-[#303740] text-[#AAB1BA]';

  const handleClearCaches = () => {
    memoryManager.purgeAllCaches();
  };

  const handleResetCounters = () => {
    perfMonitor.resetPreviewCounters();
  };

  return (
    <aside
      data-testid="render-perf-monitor"
      aria-label="Render Performance Monitor"
      className="fixed bottom-4 left-4 z-40 w-[405px] max-w-[calc(100vw-2rem)] graphite-panel rounded-xl shadow-2xl overflow-hidden text-xs select-none"
    >
      {/* Brushed Header */}
      <div className="graphite-header h-9 px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-3.5 h-3.5 text-[#F0F2F5] shrink-0" />
          <span className="text-[11px] font-semibold tracking-wide text-[#F0F2F5] truncate">
            Render &amp; GPU Telemetry
          </span>
          <span
            className="px-1.5 py-0.5 rounded font-mono text-[9px] uppercase tracking-wider bg-[#1D2129] border border-[#303740] text-[#D4D4D8]"
            title="Active render quality tier"
          >
            {snap.activeQualityTier}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleClearCaches}
            title="Clear Rendered Frame & Effect Caches"
            className="graphite-btn h-6 px-2 text-[10px] flex items-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            <span>Purge Cache</span>
          </button>
          <button
            type="button"
            onClick={handleResetCounters}
            title="Reset Frame & Drop Counters"
            aria-label="Reset performance counters"
            className="graphite-btn w-6 h-6 flex items-center justify-center cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Performance Monitor"
            className="graphite-btn w-6 h-6 flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Measured Readouts */}
      <div className="p-3 space-y-2.5 max-h-[72vh] overflow-y-auto">
        {/* Adaptive Performance Profile Switcher */}
        <div className="graphite-well p-1.5 flex items-center justify-between gap-2">
          <span className="text-[10px] font-medium text-[#AAB1BA] pl-1">Profile</span>
          <div className="grid grid-cols-3 gap-1 flex-1" data-testid="perf-profile-switcher">
            {(['performance', 'balanced', 'quality'] as PerformanceProfileMode[]).map((mode) => {
              const active = (snap.performanceProfile ?? 'balanced') === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  data-testid={`perf-profile-btn-${mode}`}
                  onClick={() => renderQuality.setPerformanceProfile(mode)}
                  className={`h-6 rounded text-[10px] capitalize cursor-pointer border transition-colors ${
                    active
                      ? 'graphite-btn-active font-semibold text-white'
                      : 'bg-[#15181D] text-[#AAB1BA] border-[#303740] hover:text-white'
                  }`}
                >
                  {mode}
                </button>
              );
            })}
          </div>
        </div>

        {/* Playback & Frame Budget */}
        <div className="grid grid-cols-3 gap-2">
          <div className="graphite-well p-2">
            <div className="text-[9px] uppercase tracking-wider text-[#737D88]">Preview FPS</div>
            <div className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-[#F0F2F5]">
              {snap.previewFps.toFixed(1)}
              <span className="text-[10px] font-normal text-[#7E8796]"> / {snap.targetFps}</span>
            </div>
          </div>
          <div className="graphite-well p-2">
            <div className="text-[9px] uppercase tracking-wider text-[#737D88]">Dropped</div>
            <div
              className={`mt-0.5 font-mono tabular-nums text-sm font-semibold ${
                snap.droppedFrames > 0 ? 'text-amber-300' : 'text-[#F0F2F5]'
              }`}
            >
              {snap.droppedFrames}
            </div>
          </div>
          <div className="graphite-well p-2">
            <div className="text-[9px] uppercase tracking-wider text-[#737D88]">Adaptive Scale</div>
            <div className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-[#F0F2F5]">
              {Math.round(snap.adaptiveScale * 100)}%
            </div>
          </div>
        </div>

        {/* Decode & Render Pipeline Latency */}
        <div className="graphite-well p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-[#AAB1BA] font-medium">Frame Pipeline Latency</span>
            <span className="font-mono tabular-nums text-[#F0F2F5]">
              Decode {snap.decodeMs.toFixed(2)} ms · Render {snap.renderMs.toFixed(2)} ms
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-[#AAB1BA]">GPU / CPU Split</span>
            <span className="font-mono tabular-nums text-[#AAB1BA]">
              GPU {(snap.gpuMs ?? 0).toFixed(2)} ms · CPU {(snap.cpuMs ?? 0).toFixed(2)} ms · UI {(snap.uiFps ?? 0).toFixed(0)} fps
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-[#AAB1BA]">Rolling Avg Render</span>
            <span className="font-mono tabular-nums text-[#AAB1BA]">
              {snap.avgRenderMs.toFixed(2)} ms (budget {(1000 / Math.max(1, snap.targetFps)).toFixed(1)} ms)
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-[#AAB1BA]">Export Pipeline</span>
            <span className="font-mono tabular-nums text-[#AAB1BA]">
              {snap.exportActive ? `${snap.exportFps.toFixed(1)} fps · ` : ''}
              {snap.activeEncoder}
            </span>
          </div>
        </div>

        {/* Render Graph Cache, Unified Cache & Adaptive Memory Budgets */}
        <div className="graphite-well p-2.5 space-y-2">
          <div className="flex items-center justify-between text-[10px]">
            <span className="flex items-center gap-1.5 text-[#B8C0CC] font-medium">
              <HardDrive className="w-3 h-3 text-[#D4D4D8]" />
              Frame &amp; Unified Caches
            </span>
            <span className={`px-1.5 py-0.5 rounded font-mono text-[9px] uppercase border ${pressureBadgeClass}`}>
              Mem: {snap.memoryPressure}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#F0F2F5]">
            <span className="text-[#AAB1BA] font-sans">Rendered Frames</span>
            <span>
              {formatMb(snap.frameCacheBytes)} / {formatMb(snap.frameCacheLimitBytes)} ({snap.frameCacheEntries})
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-[#101216] border border-[#1E1E1E] overflow-hidden">
            <div
              className="h-full bg-[#E5E5E5]"
              style={{ width: `${cachePct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#AAB1BA] font-mono tabular-nums">
            <span>Frame Hit: {snap.frameCacheHitRate.toFixed(1)}%</span>
            <span>Effect Cache: {snap.effectCacheEntries} entries</span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#AAB1BA] font-mono tabular-nums">
            <span>Unified Hit: {snap.unifiedCacheHitRate.toFixed(1)}% ({snap.unifiedCacheHits}/{snap.unifiedCacheHits + snap.unifiedCacheMisses})</span>
            <span>{formatMb(snap.unifiedCacheBytes)}</span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#AAB1BA] font-mono tabular-nums">
            <span>RAM Budget: {formatMb(snap.memoryBudgetBytes ?? 0)}</span>
            <span>VRAM Budget: {formatMb(snap.vramBudgetBytes ?? 0)}</span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#AAB1BA] font-mono tabular-nums">
            <span>Decoded Cache: {formatMb(snap.decodedFrameCacheBytes ?? 0)}</span>
            {snap.unifiedCacheCorruptedDiscarded > 0 && (
              <span className="text-amber-300">Healed Corrupt: {snap.unifiedCacheCorruptedDiscarded}</span>
            )}
          </div>

          <div className="pt-1.5 border-t border-[#303740] space-y-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-[#AAB1BA]">JS Heap Memory</span>
              <span className="font-mono tabular-nums text-[#AAB1BA]">
                {snap.jsHeapUsedMB !== null && snap.jsHeapLimitMB !== null
                  ? `${snap.jsHeapUsedMB.toFixed(1)} / ${snap.jsHeapLimitMB.toFixed(0)} MB`
                  : 'Not exposed by browser'}
              </span>
            </div>
            {heapPct !== null && (
              <div className="h-1 rounded-full bg-[#090B0E] overflow-hidden">
                <div className="h-full bg-[#D4D4D8]" style={{ width: `${heapPct}%` }} />
              </div>
            )}
          </div>
        </div>

        {/* GPU Backend, Compute Limits & Backend Selection */}
        <div className="graphite-well p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px]">
            <span className="flex items-center gap-1.5 text-[#B8C0CC] font-medium">
              <Cpu className="w-3 h-3 text-[#F0F2F5]" />
              Compute Backend
            </span>
            <span
              className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-semibold border ${
                snap.activeProcessingMode === 'webgpu' || snap.activeProcessingMode === 'hybrid'
                  ? 'bg-[#8298B0]/30 border-white/30 text-white'
                  : 'bg-[#1D2129] border-[#303740] text-[#AAB1BA]'
              }`}
            >
              {snap.activeProcessingMode === 'webgpu'
                ? 'WebGPU Active'
                : snap.activeProcessingMode === 'hybrid'
                  ? 'Hybrid GPU/CPU'
                  : 'CPU Fallback'}
            </span>
          </div>
          <div className="text-[10px] font-mono text-[#AAB1BA] truncate" title={snap.gpuAdapterName}>
            Adapter: {snap.gpuAdapterName}
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] font-mono tabular-nums text-[#AAB1BA]">
            <span>Max Texture: {gpuCaps.maxTextureDimension2D}px</span>
            <span>Workgroup: {gpuCaps.maxComputeWorkgroupSizeX ?? 256}×{gpuCaps.maxComputeWorkgroupSizeY ?? 256}</span>
            <span>GPU Pool: {formatMb(snap.gpuPoolBytes)}</span>
            <span>Buffers: {snap.gpuActiveBuffers}</span>
            <span>GPU Dispatches: {snap.gpuDispatches ?? 0}</span>
            <span>CPU Fallbacks: {snap.cpuFallbacks ?? 0}</span>
          </div>
          <div className="pt-1 border-t border-[#303740] flex items-center justify-between text-[9px] font-mono tabular-nums text-[#8F98A6]">
            <span>Route: GPU {snap.backendSelections.webgpu}</span>
            <span>Worker {snap.backendSelections.worker}</span>
            <span>CPU {snap.backendSelections.cpu}</span>
            <span>Native {snap.backendSelections.native}</span>
          </div>

          {gpuCaps.workloadRouting && (
            <div className="pt-1.5 border-t border-[#303740] space-y-0.5 text-[10px]">
              <div className="flex items-center gap-1 text-[#AAB1BA] font-medium">
                <Layers className="w-3 h-3" />
                <span>Workload Routing ({gpuCaps.adapters?.length ?? 0} adapter{(gpuCaps.adapters?.length ?? 0) === 1 ? '' : 's'})</span>
              </div>
              <div className="grid grid-cols-2 gap-1 font-mono text-[9px] text-[#AAB1BA]">
                <span className="truncate" title={gpuCaps.workloadRouting.decode}>Decode: {gpuCaps.workloadRouting.decode}</span>
                <span className="truncate" title={gpuCaps.workloadRouting.effects}>Effects: {gpuCaps.workloadRouting.effects}</span>
                <span className="truncate" title={gpuCaps.workloadRouting.compositing}>Comp: {gpuCaps.workloadRouting.compositing}</span>
                <span className="truncate" title={gpuCaps.workloadRouting.encode}>Encode: {gpuCaps.workloadRouting.encode}</span>
              </div>
            </div>
          )}
        </div>

        {/* VFX Node Graph, Physics Sim & 3D Viewport */}
        <div className="graphite-well p-2.5 space-y-1 text-[10px]">
          <div className="flex items-center justify-between text-[#B8C0CC] font-medium">
            <span>VFX, Simulation &amp; 3D Engine</span>
            <span className="font-mono text-[9px] text-[#8F98A6] truncate max-w-[165px]" title={snap.viewport3dRenderer ?? 'Standby'}>
              {snap.viewport3dRenderer ?? 'Standby'}
            </span>
          </div>
          <div className="flex items-center justify-between text-[#AAB1BA] font-mono tabular-nums">
            <span>VFX Cache: {(snap.vfxNodeCacheHitRate ?? 0).toFixed(1)}% ({snap.vfxNodeCacheHits ?? 0} hits)</span>
            <span>{formatMb(snap.vfxNodeCacheBytes ?? 0)}</span>
          </div>
          <div className="flex items-center justify-between text-[#AAB1BA] font-mono tabular-nums">
            <span>Sim Cache: {snap.vfxSimCacheEntries ?? 0} frames</span>
            <span>{snap.vfxSimCacheHits ?? 0} warm hits</span>
          </div>
          <div className="flex items-center justify-between text-[#AAB1BA] font-mono tabular-nums">
            <span>3D Calls: {snap.viewport3dDraws ?? 0} · Tris: {snap.viewport3dTriangles ?? 0}</span>
            <span>G:{snap.viewport3dGeometries ?? 0} T:{snap.viewport3dTextures ?? 0}</span>
          </div>
        </div>

        {/* Unified Frame Pool & Processing Graph */}
        <div className="graphite-well p-2.5 space-y-1.5 text-[10px]" data-testid="unified-pipeline-panel">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#B8C0CC] font-medium">Unified Frame &amp; Graph Pipeline</span>
            <button
              type="button"
              data-testid="toggle-unified-pipeline-btn"
              onClick={() => setUnifiedPipelineEnabled(!pipelineSnap.enabled)}
              className={`h-5 px-2 rounded text-[9px] font-medium cursor-pointer border transition-colors whitespace-nowrap shrink-0 ${
                pipelineSnap.enabled
                  ? 'bg-[#2A323D] border-[#525D6E] text-[#F0F2F5]'
                  : 'bg-[#15181D] border-[#303740] text-[#8F98A6] hover:text-[#F0F2F5]'
              }`}
            >
              {pipelineSnap.enabled ? 'Active' : 'Legacy'}
            </button>
          </div>
          <div className="flex items-center justify-between text-[#AAB1BA] font-mono tabular-nums">
            <span>Frame Pool: {formatMb(pipelineSnap.poolStats.pooledBytes)}</span>
            <span>
              Reuse {pipelineSnap.poolStats.reuses} / Alloc {pipelineSnap.poolStats.allocations} ({(pipelineSnap.poolStats.hitRate * 100).toFixed(0)}%)
            </span>
          </div>
          <div className="flex items-center justify-between text-[#AAB1BA] font-mono tabular-nums">
            <span>Graph Cache: {formatMb(pipelineSnap.graphCacheStats.bytes)}</span>
            <span>
              {pipelineSnap.graphCacheStats.entries} entries · C++20 {pipelineSnap.nativeCppLoaded ? 'Ready' : 'TS Fallback'}
            </span>
          </div>
          {pipelineSnap.lastRun && (
            <div className="flex items-center justify-between text-[#8F98A6] font-mono tabular-nums">
              <span>Last Frame #{pipelineSnap.lastRun.timelineFrame}</span>
              <span>
                {pipelineSnap.lastRun.totalDurationMs.toFixed(1)} ms · {pipelineSnap.lastRun.usedBackends.join('/') || 'cpu'}
              </span>
            </div>
          )}
          <div className="pt-1 border-t border-[#303740] flex items-center justify-between text-[9px] text-[#8F98A6] font-mono tabular-nums">
            <span>{pipelineSnap.cacheHooks.length} registered cache hooks</span>
            <span>{formatMb(pipelineSnap.totalRegisteredCacheBytes)}</span>
          </div>
        </div>

        {/* Scheduler, Workers, Recovery & Honest Sandbox Disclosure */}
        <div className="graphite-well p-2.5 space-y-1">
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-[#AAB1BA]">Scheduler (Run / Queue / Superseded)</span>
            <span className="font-mono tabular-nums text-[#F0F2F5]">
              {snap.schedulerRunningCount} / {snap.schedulerQueueLength} / {snap.schedulerSupersededCount}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#AAB1BA]">
            <span>Worker Pool Utilization</span>
            <span className="font-mono tabular-nums">
              {snap.workerUtilization.toFixed(0)}%
              {snap.workerRespawnCount > 0 ? ` · ${snap.workerRespawnCount} respawn` : ''}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-[#AAB1BA]">Active Engine Tasks ({snap.backgroundTaskCount ?? 0})</span>
            <span className="font-mono text-[#AAB1BA] truncate max-w-[190px]">
              {snap.activeTasks.length > 0 ? snap.activeTasks.join(', ') : 'Idle'}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#AAB1BA]">
            <span>Audio Underruns</span>
            <span className="font-mono tabular-nums">{snap.audioUnderruns ?? 0}</span>
          </div>
          {snap.processingFailures > 0 && (
            <div className="pt-1 border-t border-[#303740] space-y-0.5">
              <div className="flex items-center justify-between text-[10px] text-amber-300">
                <span className="flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  <span>Errors / Auto-Recovered</span>
                </span>
                <span className="font-mono tabular-nums">
                  {snap.processingFailures} / {snap.recoveredFailures}
                </span>
              </div>
              {snap.recentFailures.length > 0 && (
                <div className="text-[9px] font-mono text-[#9BA3B0] truncate" title={snap.recentFailures[snap.recentFailures.length - 1]}>
                  Last: {snap.recentFailures[snap.recentFailures.length - 1]}
                </div>
              )}
            </div>
          )}
          <div className="flex items-center justify-between text-[10px] text-[#7A8291]">
            <span>OS CPU % / GPU %</span>
            <span className="font-mono">Unavailable in browser sandbox</span>
          </div>
        </div>
      </div>
    </aside>
  );
});
