import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Clock,
  Cpu,
  FileCode2,
  Film,
  FolderOpen,
  HelpCircle,
  Info,
  Keyboard,
  LayoutGrid,
  Link2,
  MessageSquareWarning,
  Palette,
  Play,
  RotateCcw,
  Settings,
  Sliders,
  Sparkles,
  Star,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { EFFECT_CATALOG } from '../engine/effectsEngine';
import { formatBytes } from '../engine/exportEngine';
import {
  loadProjectBackups,
  loadProjectVersions,
  PROJECT_TEMPLATES,
  restoreProjectVersion,
  saveProjectVersionSnapshot,
} from '../engine/projectManager';
import { buildMissingMediaReport } from '../engine/proxyManager';
import {
  SHORTCUT_DEFINITIONS,
  findShortcutConflict,
  formatKeyboardEventToShortcut,
  formatShortcutDisplay,
  getEffectiveShortcutBinding,
  type ShortcutActionId,
} from '../engine/shortcuts';
import { gpuBackend } from '../engine/webgpuBackend';
import type {
  AppSettings,
  CanvasConfig,
  EffectPreset,
  EffectType,
  HelpTopicId,
  ProjectState,
  SettingsTabId,
  WorkspacePreset,
} from '../engine/types';
import { LiquidGlassSurface } from './LiquidGlassSurface';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  autosaveIntervalSec: 2,
  confirmBeforeDelete: false,
  reducedMotion: false,
  glassOpacity: 'balanced',
  uiDensity: 'compact',
  adaptivePlaybackQuality: true,
  gpuCompositing: true,
  maxUndoSteps: 40,
  loopPlayback: true,
  prerollFrames: 15,
  renderColorDepth: '10-bit',
  audioSampleRate: 48000,
  audioBufferSize: 512,
  workingColorSpace: 'Rec.709',
  defaultWorkspace: 'edit',
  rememberPanelSizes: true,
};

interface SettingsModalProps {
  initialTab: SettingsTabId;
  settings: AppSettings;
  canvas: CanvasConfig;
  projectName: string;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onResetSettings: () => void;
  onUpdateCanvas: (patch: Partial<CanvasConfig>) => void;
  onRenameProject: (name: string) => void;
  onClose: () => void;
}

const SETTINGS_TABS: { id: SettingsTabId; label: string; icon: typeof Settings }[] = [
  { id: 'general', label: 'General', icon: Settings },
  { id: 'appearance', label: 'Appearance', icon: Sparkles },
  { id: 'performance', label: 'Performance', icon: Cpu },
  { id: 'playback', label: 'Playback', icon: Play },
  { id: 'rendering', label: 'Rendering', icon: Film },
  { id: 'audio', label: 'Audio', icon: Volume2 },
  { id: 'colour', label: 'Colour Management', icon: Palette },
  { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: Keyboard },
  { id: 'workspace', label: 'Workspace Preferences', icon: LayoutGrid },
];

export function SettingsModal({
  initialTab,
  settings,
  canvas,
  projectName,
  onUpdateSettings,
  onResetSettings,
  onUpdateCanvas,
  onRenameProject,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTabId>(initialTab);
  const [shortcutFilter, setShortcutFilter] = useState('');
  const [capturingActionId, setCapturingActionId] = useState<ShortcutActionId | null>(null);
  const [shortcutNotice, setShortcutNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!capturingActionId) return;
    const onCaptureKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setCapturingActionId(null);
        return;
      }
      const normalized = formatKeyboardEventToShortcut(e);
      if (!normalized) return;
      const conflict = findShortcutConflict(capturingActionId, normalized, settings.customShortcuts);
      const nextCustom = { ...(settings.customShortcuts ?? {}) };
      if (conflict) {
        const prevBinding = getEffectiveShortcutBinding(capturingActionId, settings.customShortcuts);
        if (prevBinding) nextCustom[conflict.id] = prevBinding;
        setShortcutNotice(
          `Rebound "${formatShortcutDisplay(normalized)}" and swapped previous binding with "${conflict.label}".`
        );
      } else {
        setShortcutNotice(null);
      }
      const def = SHORTCUT_DEFINITIONS.find((d) => d.id === capturingActionId);
      if (def && normalized === def.defaultBinding) {
        delete nextCustom[capturingActionId];
      } else {
        nextCustom[capturingActionId] = normalized;
      }
      onUpdateSettings({ customShortcuts: nextCustom });
      setCapturingActionId(null);
    };
    window.addEventListener('keydown', onCaptureKey, true);
    return () => window.removeEventListener('keydown', onCaptureKey, true);
  }, [capturingActionId, onUpdateSettings, settings.customShortcuts]);

  const filteredShortcuts = SHORTCUT_DEFINITIONS.filter((def) => {
    const q = shortcutFilter.trim().toLowerCase();
    if (!q) return true;
    const binding = formatShortcutDisplay(getEffectiveShortcutBinding(def.id, settings.customShortcuts)).toLowerCase();
    return (
      def.label.toLowerCase().includes(q) ||
      def.category.toLowerCase().includes(q) ||
      binding.includes(q)
    );
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="LOOKOUT Settings"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <LiquidGlassSurface
        variant="floating"
        magnify={false}
        className="animate-dropdown-in w-full max-w-3xl h-[540px] max-h-[88vh] rounded-[8px] overflow-hidden flex flex-col"
      >
        <div className="h-12 px-5 border-b border-[#303740] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-[#F0F2F5]" />
            <h2 className="text-sm font-semibold text-[#F0F2F5]">LOOKOUT Settings</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onResetSettings}
              className="h-7 px-2.5 rounded-lg bg-[#20252B] border border-[#303740] hover:bg-[#272D34] text-[11px] text-[#AAB1BA] hover:text-[#F0F2F5] flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Defaults</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex">
          <nav className="w-52 shrink-0 border-r border-[#303740] bg-[#15181D] p-2 space-y-0.5 overflow-y-auto">
            {SETTINGS_TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`w-full h-8 px-2.5 rounded-lg text-xs flex items-center gap-2.5 transition-all cursor-pointer ${
                  tab === id
                    ? 'bg-[#272D34] text-[#F0F2F5] font-medium border border-[#303740]'
                    : 'text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0 opacity-85" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </nav>

          <div className="flex-1 min-w-0 p-5 overflow-y-auto space-y-4 text-xs">
            {tab === 'general' && (
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">General & Project</h3>
                <label className="block space-y-1.5">
                  <span className="text-[11px] text-[#AAB1BA]">Active Project Title</span>
                  <input
                    type="text"
                    value={projectName}
                    onChange={(e) => onRenameProject(e.target.value)}
                    className="w-full h-8 px-3 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5] focus:outline-none focus:border-white/35"
                  />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1.5">
                    <span className="text-[11px] text-[#AAB1BA]">Autosave Delay (seconds)</span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={settings.autosaveIntervalSec}
                      onChange={(e) =>
                        onUpdateSettings({ autosaveIntervalSec: Math.max(1, Math.min(60, Number(e.target.value) || 2)) })
                      }
                      className="w-full h-8 px-3 rounded-lg bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5]"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[11px] text-[#AAB1BA]">Undo History Depth</span>
                    <input
                      type="number"
                      min={10}
                      max={100}
                      value={settings.maxUndoSteps}
                      onChange={(e) =>
                        onUpdateSettings({ maxUndoSteps: Math.max(10, Math.min(100, Number(e.target.value) || 40)) })
                      }
                      className="w-full h-8 px-3 rounded-lg bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5]"
                    />
                  </label>
                </div>
                <label className="flex items-center justify-between p-3 rounded-xl bg-[#20252B] border border-[#303740] cursor-pointer">
                  <div>
                    <div className="text-[#F0F2F5] font-medium">Confirm Before Deleting Clips</div>
                    <div className="text-[11px] text-[#737D88]">Protect sequence edits against accidental removal</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.confirmBeforeDelete}
                    onChange={(e) => onUpdateSettings({ confirmBeforeDelete: e.target.checked })}
                    className="accent-white"
                  />
                </label>
              </div>
            )}

            {tab === 'appearance' && (
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Appearance — Neutral Liquid Glass</h3>
                <div className="space-y-2">
                  <span className="text-[11px] text-[#AAB1BA]">Floating Glass Opacity</span>
                  <div className="grid grid-cols-3 gap-2">
                    {(['low', 'balanced', 'high'] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => onUpdateSettings({ glassOpacity: lvl })}
                        className={`h-8 rounded-full capitalize transition-all cursor-pointer ${
                          settings.glassOpacity === lvl
                            ? 'liquid-glass-pill-active text-white font-semibold'
                            : 'bg-[#15181D] border border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5]'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <span className="text-[11px] text-[#AAB1BA]">Control Density</span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['compact', 'standard'] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => onUpdateSettings({ uiDensity: d })}
                        className={`h-8 rounded-full capitalize transition-all cursor-pointer ${
                          settings.uiDensity === d
                            ? 'liquid-glass-pill-active text-white font-semibold'
                            : 'bg-[#15181D] border border-[#303740] text-[#AAB1BA] hover:text-[#F0F2F5]'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex items-center justify-between p-3 rounded-xl bg-[#20252B] border border-[#303740] cursor-pointer">
                  <div>
                    <div className="text-[#F0F2F5] font-medium">Reduced Motion Mode</div>
                    <div className="text-[11px] text-[#737D88]">Disable dropdown and hover micro-animations</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.reducedMotion}
                    onChange={(e) => onUpdateSettings({ reducedMotion: e.target.checked })}
                    className="accent-white"
                  />
                </label>
              </div>
            )}

            {tab === 'performance' && (
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Performance & GPU Acceleration</h3>
                {(() => {
                  const cap = gpuBackend.getCapabilities();
                  const poolStats = gpuBackend.pool.getStats();
                  return (
                    <div className="p-3 rounded-xl bg-[#15181D] border border-[#303740] space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="text-[#AAB1BA]">Active Compute Backend</span>
                        <span className="font-mono text-[#F0F2F5] uppercase">
                          {cap.backend === 'webgpu' && cap.active
                            ? 'WebGPU Compute (Hardware)'
                            : 'CPU Software Fallback'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#AAB1BA]">Detected Adapter</span>
                        <span className="font-mono text-[#C4C8D0] truncate max-w-[260px]">
                          {cap.adapterName}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#AAB1BA]">Resource Pool</span>
                        <span className="font-mono text-[#C4C8D0]">
                          {poolStats.pooledCount} pooled ({poolStats.activeCount} active) · {formatBytes(poolStats.allocatedBytes)}
                        </span>
                      </div>
                      {!cap.supported && (
                        <p className="text-[10px] text-[#AAB1BA] pt-1 border-t border-[#303740]">
                          WebGPU not detected in current runtime — automatic CPU processing fallback active.
                        </p>
                      )}
                    </div>
                  );
                })()}
                <label className="flex items-center justify-between p-3 rounded-xl bg-[#20252B] border border-[#303740] cursor-pointer">
                  <div>
                    <div className="text-[#F0F2F5] font-medium">Adaptive Playback Scaling</div>
                    <div className="text-[11px] text-[#737D88]">Dynamically optimizes preview buffer during 60fps playback</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.adaptivePlaybackQuality}
                    onChange={(e) => onUpdateSettings({ adaptivePlaybackQuality: e.target.checked })}
                    className="accent-white"
                  />
                </label>
                <label className="flex items-center justify-between p-3 rounded-xl bg-[#20252B] border border-[#303740] cursor-pointer">
                  <div>
                    <div className="text-[#F0F2F5] font-medium">Hardware GPU Acceleration (WebGPU)</div>
                    <div className="text-[11px] text-[#737D88]">Use WGSL compute shaders when supported, with automatic CPU fallback</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.gpuCompositing}
                    onChange={(e) => onUpdateSettings({ gpuCompositing: e.target.checked })}
                    className="accent-white"
                  />
                </label>
              </div>
            )}

            {tab === 'playback' && (
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Playback & Transport</h3>
                <label className="block space-y-1.5">
                  <span className="text-[11px] text-[#AAB1BA]">Preview Resolution Scale</span>
                  <select
                    value={canvas.previewScale}
                    onChange={(e) => onUpdateCanvas({ previewScale: Number(e.target.value) as 1 | 0.5 | 0.25 })}
                    className="w-full h-8 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
                  >
                    <option value={1} className="bg-[#1B1F25]">Full Resolution</option>
                    <option value={0.5} className="bg-[#1B1F25]">Half Resolution (1/2)</option>
                    <option value={0.25} className="bg-[#1B1F25]">Quarter Resolution (1/4)</option>
                  </select>
                </label>
                <label className="block space-y-1.5">
                  <span className="text-[11px] text-[#AAB1BA]">Pre-Roll Frames</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={settings.prerollFrames}
                    onChange={(e) => onUpdateSettings({ prerollFrames: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full h-8 px-3 rounded-lg bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5]"
                  />
                </label>
                <label className="flex items-center justify-between p-3 rounded-xl bg-[#20252B] border border-[#303740] cursor-pointer">
                  <div>
                    <div className="text-[#F0F2F5] font-medium">Loop Timeline Playback</div>
                    <div className="text-[11px] text-[#737D88]">Wrap smoothly back to frame 00:00:00:00 at sequence end</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.loopPlayback}
                    onChange={(e) => onUpdateSettings({ loopPlayback: e.target.checked })}
                    className="accent-white"
                  />
                </label>
              </div>
            )}

            {tab === 'rendering' && (
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Sequence & Rendering Pipeline</h3>
                <div className="grid grid-cols-3 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#AAB1BA]">Width (px)</span>
                    <input
                      type="number"
                      min={128}
                      max={7680}
                      value={canvas.width}
                      onChange={(e) => onUpdateCanvas({ aspectPreset: 'custom', width: Math.max(128, Math.min(7680, Number(e.target.value) || 1920)) })}
                      className="w-full h-8 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#AAB1BA]">Height (px)</span>
                    <input
                      type="number"
                      min={128}
                      max={4320}
                      value={canvas.height}
                      onChange={(e) => onUpdateCanvas({ aspectPreset: 'custom', height: Math.max(128, Math.min(4320, Number(e.target.value) || 1080)) })}
                      className="w-full h-8 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] font-mono tabular-nums text-[#F0F2F5]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#AAB1BA]">Frame Rate</span>
                    <select
                      value={canvas.fps}
                      onChange={(e) => onUpdateCanvas({ fps: Number(e.target.value) })}
                      className="w-full h-8 px-2 rounded-lg bg-[#15181D] border border-[#303740] font-mono text-[#F0F2F5]"
                    >
                      <option value={23.976} className="bg-[#1B1F25]">23.976 fps</option>
                      <option value={24} className="bg-[#1B1F25]">24 fps</option>
                      <option value={25} className="bg-[#1B1F25]">25 fps</option>
                      <option value={30} className="bg-[#1B1F25]">30 fps</option>
                      <option value={60} className="bg-[#1B1F25]">60 fps</option>
                    </select>
                  </label>
                </div>
                <label className="block space-y-1.5">
                  <span className="text-[11px] text-[#AAB1BA]">Processing Precision</span>
                  <select
                    value={settings.renderColorDepth}
                    onChange={(e) => onUpdateSettings({ renderColorDepth: e.target.value as AppSettings['renderColorDepth'] })}
                    className="w-full h-8 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
                  >
                    <option value="8-bit" className="bg-[#1B1F25]">8-bit Integer (Fast)</option>
                    <option value="10-bit" className="bg-[#1B1F25]">10-bit Broadcast</option>
                    <option value="32-bit float" className="bg-[#1B1F25]">32-bit Floating Point Linear</option>
                  </select>
                </label>
              </div>
            )}

            {tab === 'audio' && (
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Audio DSP Engine</h3>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1.5">
                    <span className="text-[11px] text-[#AAB1BA]">Sample Rate</span>
                    <select
                      value={settings.audioSampleRate}
                      onChange={(e) => onUpdateSettings({ audioSampleRate: Number(e.target.value) as 44100 | 48000 | 96000 })}
                      className="w-full h-8 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] font-mono text-[#F0F2F5]"
                    >
                      <option value={44100} className="bg-[#1B1F25]">44.1 kHz</option>
                      <option value={48000} className="bg-[#1B1F25]">48.0 kHz (Broadcast)</option>
                      <option value={96000} className="bg-[#1B1F25]">96.0 kHz (Mastering)</option>
                    </select>
                  </label>
                  <label className="space-y-1.5">
                    <span className="text-[11px] text-[#AAB1BA]">DSP Buffer Size</span>
                    <select
                      value={settings.audioBufferSize}
                      onChange={(e) => onUpdateSettings({ audioBufferSize: Number(e.target.value) as 256 | 512 | 1024 })}
                      className="w-full h-8 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] font-mono text-[#F0F2F5]"
                    >
                      <option value={256} className="bg-[#1B1F25]">256 samples (Low Latency)</option>
                      <option value={512} className="bg-[#1B1F25]">512 samples (Balanced)</option>
                      <option value={1024} className="bg-[#1B1F25]">1024 samples (High Headroom)</option>
                    </select>
                  </label>
                </div>
              </div>
            )}

            {tab === 'colour' && (
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Colour Management</h3>
                <label className="block space-y-1.5">
                  <span className="text-[11px] text-[#AAB1BA]">Working Timeline Colour Space</span>
                  <select
                    value={settings.workingColorSpace}
                    onChange={(e) =>
                      onUpdateSettings({ workingColorSpace: e.target.value as AppSettings['workingColorSpace'] })
                    }
                    className="w-full h-8 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
                  >
                    <option value="Rec.709" className="bg-[#1B1F25]">Rec.709 (Broadcast HD)</option>
                    <option value="sRGB" className="bg-[#1B1F25]">sRGB (Web Delivery)</option>
                    <option value="Rec.2020" className="bg-[#1B1F25]">Rec.2020 (Wide Gamut UHD)</option>
                    <option value="ACEScct" className="bg-[#1B1F25]">ACEScct (Cinema Finishing)</option>
                  </select>
                </label>
                <p className="text-[11px] text-[#AAB1BA] leading-relaxed p-3 rounded-xl bg-[#20252B] border border-[#303740]">
                  LOOKOUT processes Primary Exposure in linear photographic stops, 3-Way Wheels in luminance-weighted shadow/midtone/highlight bands, and 3D .cube LUTs with tetrahedral interpolation.
                </p>
              </div>
            )}

            {tab === 'shortcuts' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F0F2F5]">Keyboard Shortcuts</h3>
                    <p className="text-[10px] text-[#737D88]">Click any binding to assign a new key combination (Esc to cancel)</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={shortcutFilter}
                      onChange={(e) => setShortcutFilter(e.target.value)}
                      placeholder="Filter shortcuts..."
                      className="h-7 w-44 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] text-[11px] text-[#F0F2F5] focus:outline-none focus:border-white/30"
                    />
                    {settings.customShortcuts && Object.keys(settings.customShortcuts).length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSettings({ customShortcuts: {} });
                          setShortcutNotice('Reset all keyboard shortcuts to defaults.');
                        }}
                        className="h-7 px-2 rounded-lg bg-[#20252B] border border-[#303740] hover:bg-[#272D34] text-[10.5px] text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                      >
                        Reset All
                      </button>
                    )}
                  </div>
                </div>
                {shortcutNotice && (
                  <div className="px-3 py-1.5 rounded-lg bg-[#20252B] border border-[#3C4654] text-[10.5px] text-[#D7DFEA] flex items-center justify-between">
                    <span>{shortcutNotice}</span>
                    <button type="button" onClick={() => setShortcutNotice(null)} className="text-[#8E98A6] hover:text-white cursor-pointer">
                      Dismiss
                    </button>
                  </div>
                )}
                <div className="divide-y divide-[#303740] rounded-xl border border-[#303740] bg-[#15181D] overflow-hidden">
                  {filteredShortcuts.map((def) => {
                    const effective = getEffectiveShortcutBinding(def.id, settings.customShortcuts);
                    const isCustom = Boolean(settings.customShortcuts?.[def.id] && settings.customShortcuts[def.id] !== def.defaultBinding);
                    const isCapturing = capturingActionId === def.id;
                    return (
                      <div key={def.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[#F0F2F5]">{def.label}</span>
                          <span className="ml-2 text-[10px] text-[#737D88]">{def.category}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isCustom && (
                            <button
                              type="button"
                              title={`Reset to default (${formatShortcutDisplay(def.defaultBinding)})`}
                              onClick={() => {
                                const next = { ...(settings.customShortcuts ?? {}) };
                                delete next[def.id];
                                onUpdateSettings({ customShortcuts: next });
                              }}
                              className="p-1 rounded hover:bg-[#20252B] text-[#8E98A6] hover:text-white cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid={`shortcut-rebind-${def.id}`}
                            onClick={() => setCapturingActionId(isCapturing ? null : def.id)}
                            className={`px-2 py-0.5 rounded border font-mono text-[10px] cursor-pointer transition-colors ${
                              isCapturing
                                ? 'bg-[#364456] border-[#8298B0] text-white'
                                : isCustom
                                  ? 'bg-[#222B35] border-[#4E6178] text-[#E6EFFA]'
                                  : 'bg-[#20252B] border-[#303740] text-[#F0F2F5] hover:border-[#4D5766]'
                            }`}
                          >
                            {isCapturing ? 'Press keys…' : formatShortcutDisplay(effective)}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {tab === 'workspace' && (
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Workspace Preferences</h3>
                <label className="block space-y-1.5">
                  <span className="text-[11px] text-[#AAB1BA]">Default Startup Workspace</span>
                  <select
                    value={settings.defaultWorkspace}
                    onChange={(e) => onUpdateSettings({ defaultWorkspace: e.target.value as WorkspacePreset })}
                    className="w-full h-8 px-2.5 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5]"
                  >
                    <option value="edit" className="bg-[#1B1F25]">Edit (Editing & VFX)</option>
                    <option value="color" className="bg-[#1B1F25]">Colour (Grading & Scopes)</option>
                    <option value="audio" className="bg-[#1B1F25]">Audio (Multi-Track DSP & Mixing)</option>
                  </select>
                </label>
                <label className="flex items-center justify-between p-3 rounded-xl bg-[#20252B] border border-[#303740] cursor-pointer">
                  <div>
                    <div className="text-[#F0F2F5] font-medium">Remember Panel Sizes & Layouts</div>
                    <div className="text-[11px] text-[#737D88]">Persist custom splitter widths across sessions</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.rememberPanelSizes}
                    onChange={(e) => onUpdateSettings({ rememberPanelSizes: e.target.checked })}
                    className="accent-white"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </LiquidGlassSurface>
    </div>
  );
}

interface HelpModalProps {
  initialTopic: HelpTopicId;
  customShortcuts?: Record<string, string>;
  onClose: () => void;
}

const HELP_TOPICS: { id: HelpTopicId; label: string; icon: typeof HelpCircle }[] = [
  { id: 'guide', label: 'User Guide', icon: BookOpen },
  { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: Keyboard },
  { id: 'tutorials', label: 'Tutorials', icon: Play },
  { id: 'documentation', label: 'Documentation', icon: FileCode2 },
  { id: 'about', label: 'About LOOKOUT', icon: Info },
  { id: 'report', label: 'Report an Issue', icon: MessageSquareWarning },
];

export function HelpModal({ initialTopic, customShortcuts, onClose }: HelpModalProps) {
  const [topic, setTopic] = useState<HelpTopicId>(initialTopic);
  const [issueSummary, setIssueSummary] = useState('');
  const [issueDetails, setIssueDetails] = useState('');
  const [issueSubmitted, setIssueSubmitted] = useState(false);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="LOOKOUT Help"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <LiquidGlassSurface
        variant="floating"
        magnify={false}
        className="animate-dropdown-in w-full max-w-3xl h-[520px] max-h-[88vh] rounded-[8px] overflow-hidden flex flex-col"
      >
        <div className="h-12 px-5 border-b border-[#303740] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <HelpCircle className="w-4 h-4 text-[#F0F2F5]" />
            <h2 className="text-sm font-semibold text-[#F0F2F5]">LOOKOUT Help & Reference</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex">
          <nav className="w-48 shrink-0 border-r border-[#303740] bg-[#15181D] p-2 space-y-0.5">
            {HELP_TOPICS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTopic(id)}
                className={`w-full h-8 px-2.5 rounded-lg text-xs flex items-center gap-2.5 transition-all cursor-pointer ${
                  topic === id
                    ? 'bg-[#272D34] text-[#F0F2F5] font-medium border border-[#303740]'
                    : 'text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0 opacity-85" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </nav>

          <div className="flex-1 min-w-0 p-5 overflow-y-auto space-y-4 text-xs leading-relaxed text-[#C4C8D0]">
            {topic === 'guide' && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Quick-Start User Guide</h3>
                <div className="p-3 rounded-xl bg-[#20252B] border border-[#303740] space-y-1.5">
                  <div className="font-semibold text-[#F0F2F5]">1. Six Specialized Studio Workspaces</div>
                  <p>Switch cleanly between Media (1), Edit (2), VFX (3), Colour (4), Audio (5), and Deliver (6) from the Workspace selector or number keys 1–6 (customizable in Settings).</p>
                </div>
                <div className="p-3 rounded-xl bg-[#20252B] border border-[#303740] space-y-1.5">
                  <div className="font-semibold text-[#F0F2F5]">2. Compact Effects & Selected-Effect Inspector</div>
                  <p>Double-click or drag any effect from the name-only Effects Library onto a clip. Click an applied effect in the Inspector stack to view and keyframe only that effect’s parameters.</p>
                </div>
                <div className="p-3 rounded-xl bg-[#20252B] border border-[#303740] space-y-1.5">
                  <div className="font-semibold text-[#F0F2F5]">3. Precision Controls & Shift Fine-Adjust</div>
                  <p>Hold Shift while dragging any slider for 0.1× precision adjustment, double-click any slider to reset to default, or type exact numerical values directly.</p>
                </div>
              </div>
            )}

            {topic === 'shortcuts' && (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Keyboard Shortcuts</h3>
                <div className="divide-y divide-[#303740] rounded-xl border border-[#303740] bg-[#15181D]">
                  {SHORTCUT_DEFINITIONS.map((def) => (
                    <div key={def.id} className="px-3 py-1.5 flex items-center justify-between">
                      <span>
                        {def.label} <span className="ml-1.5 text-[10px] text-[#737D88]">{def.category}</span>
                      </span>
                      <kbd className="px-2 py-0.5 rounded bg-[#20252B] border border-[#303740] font-mono text-[10px] text-[#F0F2F5]">
                        {formatShortcutDisplay(getEffectiveShortcutBinding(def.id, customShortcuts))}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {topic === 'tutorials' && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Studio Workflow Tutorials</h3>
                {[
                  {
                    title: 'Pulling a Clean Broadcast Chroma Key',
                    body: 'Select a video clip → Inspector → Effects → Expand Chroma Key → Enable → Click Eyedropper and sample the screen pixel directly on Program Monitor → Switch Preview to Matte to tune Similarity, Tolerance, Choke/Expand, and Matte Cleanup → Switch back to Composite and dial Spill Suppression.',
                  },
                  {
                    title: 'Curved Path Titles & Character Stagger Animation',
                    body: 'Add a Title from Left Library → Titles → In Inspector Text tab, expand Advanced Text to select Arc or Wave Path with Curvature, enable Gradient Fill in Appearance, and choose a Stagger Character Animation.',
                  },
                  {
                    title: 'Multi-Layer Alignment & Distribution',
                    body: 'Open Transform → Alignment & Distribution in Inspector, choose Canvas, Safe Area, Selected Object, or Selected Group, and click Align/Distribute/Fit controls.',
                  },
                ].map((tut) => (
                  <div key={tut.title} className="p-3 rounded-xl bg-[#20252B] border border-[#303740] space-y-1">
                    <div className="font-semibold text-[#F0F2F5]">{tut.title}</div>
                    <p className="text-[11px] text-[#AAB1BA]">{tut.body}</p>
                  </div>
                ))}
              </div>
            )}

            {topic === 'documentation' && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Signal-Processing Architecture</h3>
                <ul className="space-y-2 text-[11px] text-[#AAB1BA]">
                  <li className="p-2.5 rounded-lg bg-white/[0.025] border border-[#303740]">
                    <strong className="text-[#F0F2F5]">Color Science:</strong> Exposure 2^EV, Contrast pivot pow, 3-Way Wheels, cubic spline RGB/Luma Curves, Rec.709 HSL secondary qualifiers, and tetrahedral 3D LUT interpolation.
                  </li>
                  <li className="p-2.5 rounded-lg bg-white/[0.025] border border-[#303740]">
                    <strong className="text-[#F0F2F5]">Chroma Keying:</strong> YCbCr Euclidean chroma distance matte, 3×3 morphological erode/dilate choke, separable alpha feathering, black/white matte cleanup, and multi-channel luminance-preserving spill suppression.
                  </li>
                  <li className="p-2.5 rounded-lg bg-white/[0.025] border border-[#303740]">
                    <strong className="text-[#F0F2F5]">Real-Time Engine:</strong> Zero-rerender imperative playback store, GPU hardware compositing direct path, downsampled broadcast scopes, and 33 real pixel-processing effects.
                  </li>
                </ul>
              </div>
            )}

            {topic === 'about' && (
              <div className="space-y-4">
                <div className="p-5 rounded-[8px] bg-[#20252B] border border-[#303740] text-center space-y-2">
                  <div className="font-lookout text-3xl tracking-[0.22em] text-[#F0F2F5]">LOOKOUT</div>
                  <div className="text-[11px] font-mono text-[#AAB1BA]">Version 2.4 · Professional Nonlinear Post-Production Studio</div>
                  <p className="text-[11px] text-[#737D88] max-w-md mx-auto pt-1">
                    Engineered for frame-accurate timeline editing, broadcast colour grading, optical visual effects, advanced typography, and multi-track Web Audio DSP finishing.
                  </p>
                </div>
              </div>
            )}

            {topic === 'report' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!issueSummary.trim()) return;
                  const payload = {
                    application: 'LOOKOUT Studio 2.4',
                    timestamp: new Date().toISOString(),
                    userAgent: navigator.userAgent,
                    viewport: `${window.innerWidth}x${window.innerHeight}`,
                    summary: issueSummary.trim(),
                    details: issueDetails.trim(),
                  };
                  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `LOOKOUT_Diagnostic_${Date.now()}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                  setIssueSubmitted(true);
                }}
                className="space-y-3"
              >
                <h3 className="text-sm font-semibold text-[#F0F2F5]">Report an Issue</h3>
                <p className="text-[11px] text-[#AAB1BA]">
                  Export a local diagnostic bundle with your description and environment details.
                </p>
                <input
                  type="text"
                  required
                  value={issueSummary}
                  onChange={(e) => {
                    setIssueSummary(e.target.value);
                    setIssueSubmitted(false);
                  }}
                  placeholder="Short issue summary..."
                  className="w-full h-8 px-3 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5] focus:outline-none focus:border-white/35"
                />
                <textarea
                  rows={4}
                  value={issueDetails}
                  onChange={(e) => setIssueDetails(e.target.value)}
                  placeholder="Steps to reproduce, clip type, or expected behaviour..."
                  className="w-full p-3 rounded-lg bg-[#15181D] border border-[#303740] text-[#F0F2F5] focus:outline-none focus:border-white/35"
                />
                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    className="h-8 px-4 rounded-full glass-action-btn text-white font-semibold transition-all active:scale-[0.98] cursor-pointer"
                  >
                    Download Diagnostic Report
                  </button>
                  {issueSubmitted && (
                    <span className="text-[11px] text-[#F0F2F5] flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" />
                      Report downloaded
                    </span>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      </LiquidGlassSurface>
    </div>
  );
}

interface EffectManagementModalProps {
  favoriteEffects: EffectType[];
  recentEffects: EffectType[];
  effectPresets: EffectPreset[];
  onToggleFavorite: (type: EffectType) => void;
  onApplyEffect: (type: EffectType) => void;
  onApplyPreset: (preset: EffectPreset) => void;
  onDeletePreset: (id: string) => void;
  onClose: () => void;
}

export function EffectManagementModal({
  favoriteEffects,
  recentEffects,
  effectPresets,
  onToggleFavorite,
  onApplyEffect,
  onApplyPreset,
  onDeletePreset,
  onClose,
}: EffectManagementModalProps) {
  const [query, setQuery] = useState('');
  const filtered = EFFECT_CATALOG.filter(
    (fx) =>
      !query.trim() ||
      fx.name.toLowerCase().includes(query.toLowerCase()) ||
      fx.category.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Effect Management"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <LiquidGlassSurface
        variant="floating"
        magnify={false}
        className="animate-dropdown-in w-full max-w-2xl h-[540px] max-h-[88vh] rounded-[8px] overflow-hidden flex flex-col"
      >
        <div className="h-12 px-5 border-b border-[#303740] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#F0F2F5]" />
            <h2 className="text-sm font-semibold text-[#F0F2F5]">Effect Management ({EFFECT_CATALOG.length} Built-In)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close effect management"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 border-b border-[#303740] flex items-center justify-between gap-3 shrink-0">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter effects by name or category..."
            className="flex-1 h-8 px-3 rounded-lg bg-[#15181D] border border-[#303740] text-xs text-[#F0F2F5] focus:outline-none focus:border-white/35"
          />
          <span className="text-[11px] font-mono text-[#AAB1BA] shrink-0">
            {favoriteEffects.length} Favourites · {recentEffects.length} Recent
          </span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {effectPresets.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#AAB1BA]">Saved Effect Presets</div>
              <div className="divide-y divide-[#303740] rounded-xl border border-[#303740] bg-[#15181D]">
                {effectPresets.map((preset) => (
                  <div key={preset.id} className="h-8 px-3 flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#F0F2F5] truncate">
                      {preset.name} <span className="text-[10px] text-[#737D88]">({preset.effects.length} fx)</span>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onApplyPreset(preset);
                          onClose();
                        }}
                        className="h-6 px-2 rounded bg-[#272D34] hover:bg-[#272D34] text-[10px] text-[#F0F2F5] cursor-pointer"
                      >
                        Apply
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeletePreset(preset.id)}
                        aria-label={`Delete ${preset.name}`}
                        className="w-6 h-6 rounded flex items-center justify-center text-[#AAB1BA] hover:text-red-300 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#AAB1BA]">Installed Effects</div>
            <div className="divide-y divide-[#303740] rounded-xl border border-[#303740] bg-[#15181D]">
              {filtered.map((fx) => {
                const isFav = favoriteEffects.includes(fx.type);
                return (
                  <div key={fx.type} className="h-8 px-3 flex items-center justify-between gap-2 text-xs hover:bg-[#272D34]">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(fx.type)}
                        aria-label={`Favourite ${fx.name}`}
                        className="text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                      >
                        <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-white text-white' : ''}`} />
                      </button>
                      <span className="text-[#F0F2F5] truncate">{fx.name}</span>
                      <span className="text-[10px] text-[#737D88] shrink-0">{fx.category}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyEffect(fx.type);
                        onClose();
                      }}
                      className="h-6 px-2 rounded bg-[#20252B] hover:bg-[#272D34] text-[10px] text-[#F0F2F5] cursor-pointer shrink-0"
                    >
                      Apply
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </LiquidGlassSurface>
    </div>
  );
}

interface ProjectTemplatesModalProps {
  onCreateFromTemplate: (templateId: string, projectName?: string) => void;
  onClose: () => void;
}

export function ProjectTemplatesModal({
  onCreateFromTemplate,
  onClose,
}: ProjectTemplatesModalProps) {
  const [nameDraft, setNameDraft] = useState('');
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New Project from Template"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <LiquidGlassSurface
        variant="floating"
        magnify={false}
        className="animate-dropdown-in w-full max-w-2xl rounded-[8px] overflow-hidden flex flex-col"
      >
        <div className="h-12 px-5 border-b border-[#303740] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-[#F0F2F5]" />
            <h2 className="text-sm font-semibold text-[#F0F2F5]">New Project from Template</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close templates"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#AAB1BA] hover:text-white hover:bg-[#272D34] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <input
            type="text"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            placeholder="Optional custom project name..."
            className="w-full h-8 px-3 rounded-lg bg-[#15181D] border border-[#303740] text-xs text-[#F0F2F5] focus:outline-none focus:border-white/35"
          />

          <div className="grid grid-cols-2 gap-2.5">
            {PROJECT_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  onCreateFromTemplate(tpl.id, nameDraft.trim() || undefined);
                  onClose();
                }}
                className="p-3 rounded-xl bg-[#20252B] hover:bg-[#272D34] border border-[#303740] hover:border-[#8298B0] text-left transition-all cursor-pointer space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F0F2F5]">{tpl.name}</span>
                  <span className="text-[10px] font-mono text-[#AAB1BA]">
                    {tpl.width}×{tpl.height} · {tpl.fps}fps
                  </span>
                </div>
                <p className="text-[10.5px] text-[#AAB1BA] leading-relaxed">{tpl.description}</p>
              </button>
            ))}
          </div>
        </div>
      </LiquidGlassSurface>
    </div>
  );
}

interface ProjectVersionsModalProps {
  project: ProjectState;
  onRestoreProject: (restored: ProjectState, label: string) => void;
  onClose: () => void;
}

export function ProjectVersionsModal({
  project,
  onRestoreProject,
  onClose,
}: ProjectVersionsModalProps) {
  const [labelDraft, setLabelDraft] = useState('');
  const [tick, setTick] = useState(0);
  void tick;
  const versions = loadProjectVersions(project.id);
  const backups = loadProjectBackups();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Version History and Backups"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <LiquidGlassSurface
        variant="floating"
        magnify={false}
        className="animate-dropdown-in w-full max-w-2xl h-[500px] max-h-[86vh] rounded-[8px] overflow-hidden flex flex-col"
      >
        <div className="h-12 px-5 border-b border-[#303740] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#F0F2F5]" />
            <h2 className="text-sm font-semibold text-[#F0F2F5]">Version History &amp; Incremental Backups</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close version history"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#AAB1BA] hover:text-white hover:bg-[#272D34] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveProjectVersionSnapshot(project, labelDraft.trim() || `Snapshot ${new Date().toLocaleTimeString()}`);
            setLabelDraft('');
            setTick((v) => v + 1);
          }}
          className="p-4 border-b border-[#303740] flex items-center gap-2 shrink-0"
        >
          <input
            type="text"
            value={labelDraft}
            onChange={(e) => setLabelDraft(e.target.value)}
            placeholder="Snapshot label (e.g. Picture Lock v2)..."
            className="flex-1 h-8 px-3 rounded-lg bg-[#15181D] border border-[#303740] text-xs text-[#F0F2F5]"
          />
          <button
            type="submit"
            className="h-8 px-3.5 rounded-full glass-action-btn text-white text-xs font-semibold cursor-pointer"
          >
            Save Snapshot
          </button>
        </form>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#AAB1BA]">
              Named Project Snapshots ({versions.length})
            </div>
            {versions.length === 0 ? (
              <p className="text-[11px] text-[#737D88]">No saved snapshots yet for this project.</p>
            ) : (
              <div className="divide-y divide-[#303740] rounded-xl border border-[#303740] bg-[#15181D]">
                {versions.map((ver) => (
                  <div key={ver.id} className="h-9 px-3 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="text-[#F0F2F5] font-medium truncate block">{ver.label}</span>
                      <span className="text-[10px] font-mono text-[#737D88]">
                        {new Date(ver.savedAt).toLocaleString()} · {ver.clipCount} clips
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const restored = restoreProjectVersion(ver.id);
                        if (restored) {
                          onRestoreProject(restored, ver.label);
                          onClose();
                        }
                      }}
                      className="h-6 px-2.5 rounded bg-[#272D34] hover:bg-[#272D34] text-[10px] text-[#F0F2F5] cursor-pointer shrink-0"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#AAB1BA]">
              Incremental Backups ({backups.length})
            </div>
            {backups.length === 0 ? (
              <p className="text-[11px] text-[#737D88]">Incremental backups are created automatically when saving.</p>
            ) : (
              <div className="divide-y divide-[#303740] rounded-xl border border-[#303740] bg-[#15181D]">
                {backups.map((bk) => (
                  <div key={bk.id} className="h-9 px-3 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="text-[#F0F2F5] truncate block">{bk.projectName}</span>
                      <span className="text-[10px] font-mono text-[#737D88]">
                        {new Date(bk.savedAt).toLocaleString()} · {bk.packageData.metadata.clipCount} clips
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onRestoreProject(bk.packageData.project, `Backup ${new Date(bk.savedAt).toLocaleTimeString()}`);
                        onClose();
                      }}
                      className="h-6 px-2.5 rounded bg-[#272D34] hover:bg-[#272D34] text-[10px] text-[#F0F2F5] cursor-pointer shrink-0"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </LiquidGlassSurface>
    </div>
  );
}

interface MissingMediaModalProps {
  project: ProjectState;
  onBatchRelinkFiles: (files: FileList) => void;
  onClose: () => void;
}

export function MissingMediaModal({
  project,
  onBatchRelinkFiles,
  onClose,
}: MissingMediaModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const report = buildMissingMediaReport(project);
  const missingProxyCount = project.media.filter((m) => m.proxyMissing || m.proxyStatus === 'missing').length;
  const folderInputAttrs = { webkitdirectory: '', directory: '' } as Record<string, string>;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Missing Media Report"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <input
        ref={fileRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*,.svg,.webp,.obj,.gltf,.glb,.stl,.fbx,.usd,.usda"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onBatchRelinkFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={folderRef}
        type="file"
        multiple
        {...folderInputAttrs}
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onBatchRelinkFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <LiquidGlassSurface
        variant="floating"
        magnify={false}
        className="animate-dropdown-in w-full max-w-xl rounded-[8px] overflow-hidden flex flex-col"
      >
        <div className="h-12 px-5 border-b border-[#303740] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className={`w-4 h-4 ${report.length > 0 ? 'text-amber-300' : 'text-emerald-300'}`} />
            <h2 className="text-sm font-semibold text-[#F0F2F5]">
              Missing Media Report ({report.length} Offline)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close missing media report"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#AAB1BA] hover:text-white hover:bg-[#272D34] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 max-h-[65vh] overflow-y-auto">
          {missingProxyCount > 0 && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-400/25 text-[11px] text-amber-200">
              {missingProxyCount} proxy reference{missingProxyCount === 1 ? ' is' : 's are'} missing from cache. Use Recover Proxies in the Media workspace to restore or flag them.
            </div>
          )}

          {report.length === 0 ? (
            <div className="p-4 rounded-xl bg-[#20252B] border border-[#303740] text-xs text-[#AAB1BA]">
              All {project.media.length} media assets in this project are online and linked.
            </div>
          ) : (
            <>
              <p className="text-[11px] text-[#AAB1BA]">
                Select replacement files or scan a media folder to automatically batch-relink matching filenames, stems, and relative paths while preserving all timeline edits.
              </p>
              <div className="divide-y divide-[#303740] rounded-xl border border-[#303740] bg-[#15181D]">
                {report.map((entry) => (
                  <div key={entry.mediaId} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-amber-200 font-medium truncate">{entry.name}</span>
                        {entry.isExternalDrive && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/30 font-mono text-[8.5px] text-amber-200 shrink-0">
                            EXTERNAL DRIVE
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-[#737D88] truncate">
                        {entry.kind.toUpperCase()} · {entry.originalPath} · {entry.referencingClipCount} clip(s)
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="h-8 rounded-full glass-action-btn text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Relink Files…</span>
                </button>
                <button
                  type="button"
                  onClick={() => folderRef.current?.click()}
                  className="h-8 rounded-full graphite-btn text-[#F0F2F5] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Relink from Folder…</span>
                </button>
              </div>
            </>
          )}
        </div>
      </LiquidGlassSurface>
    </div>
  );
}

