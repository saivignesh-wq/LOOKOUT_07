import { memo, useEffect, useState } from 'react';
import { Activity, AlertTriangle, Bell, Check, Cpu, Layers, X } from 'lucide-react';
import {
  diagnosticsRegistry,
  type DiagnosticCategory,
  type DiagnosticEntry,
} from '../engine/diagnosticsRegistry';
import { gpuSystem } from '../engine/gpuSystem';
import {
  getUnifiedPipelineSnapshot,
  subscribeUnifiedPipeline,
  type UnifiedPipelineSnapshot,
} from '../engine/pipelineGraphFacade';
import {
  processingScheduler,
  type ProcessingSchedulerStats,
} from '../engine/processingScheduler';
import { framesToTimecode } from '../engine/timelineLogic';
import type { CanvasConfig, WorkspacePreset } from '../engine/types';
import type { WorkspaceLayoutPresetId } from './TopToolbar';

interface AppStatusBarProps {
  workspace: WorkspacePreset;
  layoutPreset: WorkspaceLayoutPresetId;
  canvas: CanvasConfig;
  playheadFrame: number;
  durationFrames: number;
  clipCount: number;
  isPlaying: boolean;
  useProxies: boolean;
  proxyStatusText: string | null;
  onToggleGlobalProxies: () => void;
  onCancelProxies: () => void;
  onOpenPerfMonitor: () => void;
  onSwitchWorkspace: (ws: WorkspacePreset) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

const WORKSPACE_LABELS: Record<WorkspacePreset, string> = {
  media: 'Media',
  edit: 'Edit',
  fusion: 'VFX',
  cgi: 'CGI',
  color: 'Colour',
  audio: 'Audio',
  deliver: 'Deliver',
};

export const AppStatusBar = memo(function AppStatusBar({
  workspace,
  layoutPreset,
  canvas,
  playheadFrame,
  durationFrames,
  clipCount,
  isPlaying,
  useProxies,
  proxyStatusText,
  onToggleGlobalProxies,
  onCancelProxies,
  onOpenPerfMonitor,
  onSwitchWorkspace,
}: AppStatusBarProps) {
  const [gpuTier, setGpuTier] = useState<'webgpu' | 'webgl2' | 'cpu-fallback'>(() =>
    gpuSystem.getActiveTier()
  );
  const [pipelineSnap, setPipelineSnap] = useState<UnifiedPipelineSnapshot>(() =>
    getUnifiedPipelineSnapshot()
  );
  const [schedulerStats, setSchedulerStats] = useState<ProcessingSchedulerStats>(() =>
    processingScheduler.getStats()
  );
  const [diagnostics, setDiagnostics] = useState<DiagnosticEntry[]>(() =>
    diagnosticsRegistry.list()
  );
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [diagFilter, setDiagFilter] = useState<'all' | DiagnosticCategory>('all');

  useEffect(() => {
    const syncSnapshots = () => {
      setGpuTier(gpuSystem.getActiveTier());
      setPipelineSnap(getUnifiedPipelineSnapshot());
      setSchedulerStats(processingScheduler.getStats());
    };
    syncSnapshots();
    const unsubPipeline = subscribeUnifiedPipeline((snap) => {
      setPipelineSnap(snap);
      setGpuTier(gpuSystem.getActiveTier());
    });
    const unsubScheduler = processingScheduler.subscribe((stats) => {
      setSchedulerStats(stats);
    });
    const unsubDiag = diagnosticsRegistry.subscribe((entries) => {
      setDiagnostics(entries);
    });
    const intervalId = window.setInterval(syncSnapshots, 1500);
    return () => {
      unsubPipeline();
      unsubScheduler();
      unsubDiag();
      window.clearInterval(intervalId);
    };
  }, []);

  const counts = diagnosticsRegistry.getCounts();
  const activeTasks = processingScheduler.getActiveTasksSummary();
  const primaryTask = activeTasks[0] ?? null;
  const totalCacheBytes =
    pipelineSnap.totalRegisteredCacheBytes +
    pipelineSnap.poolStats.pooledBytes +
    pipelineSnap.poolStats.activeLeasedBytes;

  const filteredDiagnostics =
    diagFilter === 'all'
      ? diagnostics
      : diagnostics.filter((d) => d.category === diagFilter);

  const gpuLabel =
    gpuTier === 'webgpu' ? 'WebGPU' : gpuTier === 'webgl2' ? 'WebGL2' : 'CPU';

  return (
    <footer
      data-testid="app-status-bar"
      aria-label="Application Status Bar"
      className="app-status-bar relative h-6 px-3 flex items-center justify-between gap-3 text-[10.5px] shrink-0 select-none z-40"
    >
      {/* Left: Active Workspace, Sequence & Transport Telemetry */}
      <div className="flex items-center gap-2 min-w-0 truncate">
        <span className="font-medium text-[#E4E8EE] whitespace-nowrap">
          {WORKSPACE_LABELS[workspace]}
        </span>
        <span aria-hidden="true" className="text-[#4B525E]">·</span>
        <span className="text-[#8B939E] capitalize whitespace-nowrap">{layoutPreset}</span>
        <span aria-hidden="true" className="text-[#4B525E]">·</span>
        <span className="font-mono-tc text-[#A5ABB3] whitespace-nowrap">
          {canvas.width}×{canvas.height} @ {canvas.fps}fps
        </span>
        <span aria-hidden="true" className="text-[#4B525E] hidden sm:inline">·</span>
        <span className="font-mono-tc text-[#D6DBE2] whitespace-nowrap hidden sm:inline">
          {framesToTimecode(playheadFrame, canvas.fps)} / {framesToTimecode(durationFrames, canvas.fps)}
        </span>
        <span aria-hidden="true" className="text-[#4B525E] hidden md:inline">·</span>
        <span className="font-mono-tc text-[#8B939E] whitespace-nowrap hidden md:inline">
          {clipCount} clips · {isPlaying ? 'Playing' : 'Paused'}
        </span>
      </div>

      {/* Right: Real Hardware Backend, Unified Cache, Active Tasks, Proxies & Diagnostics */}
      <div className="flex items-center gap-3 shrink-0">
        {/* Active Background Task / Proxy Progress */}
        {(proxyStatusText || schedulerStats.runningCount > 0 || schedulerStats.queuedCount > 0) && (
          <div
            data-testid="status-processing-indicator"
            className="flex items-center gap-1.5 text-[#D6DBE2] whitespace-nowrap"
          >
            <span className="font-mono-tc">
              {proxyStatusText ??
                (primaryTask
                  ? `${primaryTask.operation} (${schedulerStats.runningCount} active${schedulerStats.queuedCount > 0 ? `, ${schedulerStats.queuedCount} queued` : ''})`
                  : `Queue ${schedulerStats.runningCount}/${schedulerStats.queuedCount}`)}
            </span>
            {proxyStatusText && (
              <button
                type="button"
                onClick={onCancelProxies}
                title="Cancel proxy job"
                className="text-[10px] text-[#C94A4A] hover:text-white underline cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>
        )}

        {/* Real Measured Buffer Pool + Registered Cache Bytes */}
        <span
          title="Live unified frame buffer pool and registered media/VFX caches"
          className="hidden lg:inline font-mono-tc text-[#8B939E] whitespace-nowrap"
        >
          Cache {formatBytes(totalCacheBytes)}
        </span>

        {/* Proxy Mode Toggle */}
        <button
          type="button"
          data-testid="status-proxy-toggle"
          onClick={onToggleGlobalProxies}
          title="Toggle Proxy Playback Mode"
          className={`h-4 px-1.5 rounded text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
            useProxies
              ? 'text-[#E4E8EE] bg-white/[0.09]'
              : 'text-[#8B939E] hover:text-[#F1F2F4]'
          }`}
        >
          {useProxies ? 'Proxies On' : 'Proxies Off'}
        </button>

        {/* GPU Backend + Native C++20 Status Button */}
        <button
          type="button"
          data-testid="status-backend-btn"
          onClick={onOpenPerfMonitor}
          title="Open Render & GPU Performance Monitor"
          className="h-4 px-1.5 rounded flex items-center gap-1.5 text-[10px] font-mono-tc text-[#A5ABB3] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap"
        >
          <Cpu className="w-3 h-3 text-[#8298B0]" />
          <span>{gpuLabel}</span>
          {pipelineSnap.nativeCppLoaded && (
            <>
              <span aria-hidden="true" className="text-[#4B525E]">·</span>
              <span className="text-[#C8D4E0]">C++20 ({pipelineSnap.nativeDispatchCount})</span>
            </>
          )}
        </button>

        {/* Notifications & Diagnostics Trigger */}
        <button
          type="button"
          data-testid="status-notifications-btn"
          aria-expanded={popoverOpen}
          onClick={() => setPopoverOpen((v) => !v)}
          title="Diagnostics & Notifications"
          className={`h-4 px-1.5 rounded flex items-center gap-1 text-[10px] transition-colors cursor-pointer whitespace-nowrap ${
            counts.error + counts.critical > 0
              ? 'text-[#E88484] hover:bg-white/[0.06]'
              : counts.warning > 0
                ? 'text-[#D6B16A] hover:bg-white/[0.06]'
                : 'text-[#A5ABB3] hover:text-white hover:bg-white/[0.06]'
          }`}
        >
          {counts.error + counts.critical > 0 ? (
            <AlertTriangle className="w-3 h-3" />
          ) : (
            <Bell className="w-3 h-3" />
          )}
          <span className="font-mono-tc">
            {counts.activeTotal > 0 ? `${counts.activeTotal} notices` : 'Nominal'}
          </span>
        </button>
      </div>

      {/* Diagnostics & Notifications Popover */}
      {popoverOpen && (
        <div
          role="dialog"
          aria-label="Diagnostics and Notifications"
          data-testid="status-notifications-popover"
          className="status-popover absolute right-3 bottom-7 w-[360px] max-w-[92vw] p-3 z-50 space-y-2.5 text-[11px]"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#22262C]">
            <div className="flex items-center gap-1.5 font-semibold text-[#F1F2F4]">
              <Activity className="w-3.5 h-3.5 text-[#8298B0]" />
              <span>Diagnostics &amp; Notifications</span>
            </div>
            <div className="flex items-center gap-1.5">
              {diagnostics.length > 0 && (
                <button
                  type="button"
                  onClick={() => diagnosticsRegistry.clearAll()}
                  className="px-1.5 py-0.5 rounded text-[10px] text-[#A5ABB3] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                >
                  Clear All
                </button>
              )}
              <button
                type="button"
                aria-label="Close Notifications"
                onClick={() => setPopoverOpen(false)}
                className="w-5 h-5 rounded flex items-center justify-center text-[#A5ABB3] hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Interactive Category Filter */}
          <div className="flex items-center gap-1 flex-wrap">
            {(
              [
                ['all', 'All'],
                ['missing-media', 'Media'],
                ['project-integrity', 'Integrity'],
                ['processing', 'Processing'],
              ] as const
            ).map(([cat, label]) => (
              <button
                key={cat}
                type="button"
                onClick={() => setDiagFilter(cat)}
                className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                  diagFilter === cat
                    ? 'bg-white/[0.11] text-white'
                    : 'text-[#8B939E] hover:text-white hover:bg-white/[0.05]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="max-h-52 overflow-y-auto space-y-1.5 pr-0.5">
            {filteredDiagnostics.length === 0 ? (
              <div className="py-5 text-center text-[#707782] flex flex-col items-center gap-1">
                <Check className="w-4 h-4 text-[#4F9A6E]" />
                <span>No active diagnostics in this category.</span>
              </div>
            ) : (
              filteredDiagnostics.map((item) => (
                <div
                  key={item.id}
                  className="p-2 rounded-lg bg-[#141619] border border-[#22262C] space-y-1"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`font-medium leading-snug ${
                        item.severity === 'error' || item.severity === 'critical'
                          ? 'text-[#E88484]'
                          : item.severity === 'warning'
                            ? 'text-[#D6B16A]'
                            : 'text-[#E4E8EE]'
                      }`}
                    >
                      {item.message}
                    </span>
                    <button
                      type="button"
                      title="Mark resolved"
                      onClick={() => diagnosticsRegistry.resolve(item.category, item.code, item.sourceId)}
                      className="text-[10px] text-[#8B939E] hover:text-white shrink-0 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                  {item.recoveryAction && (
                    <div className="text-[10px] text-[#8B939E]">{item.recoveryAction}</div>
                  )}
                  {item.workspace && (
                    <button
                      type="button"
                      onClick={() => {
                        onSwitchWorkspace(item.workspace!);
                        setPopoverOpen(false);
                      }}
                      className="inline-flex items-center gap-1 text-[10px] text-[#8298B0] hover:text-white cursor-pointer"
                    >
                      <Layers className="w-2.5 h-2.5" />
                      <span>Open {WORKSPACE_LABELS[item.workspace]} Workspace</span>
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </footer>
  );
});
