import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Package,
  Plus,
  Power,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AVAILABLE_REFERENCE_PLUGINS,
  EXTENDED_PLUGIN_CATEGORIES,
  pluginRegistry,
} from '../engine/pluginSystem';
import { LOOKOUT_APP_VERSION } from '../engine/projectManager';
import type { InstalledPlugin, PluginCategory } from '../engine/types';

interface PluginManagerModalProps {
  onClose: () => void;
  onApplyPluginEffect?: (effectType: string, name: string, pluginId: string, defaultParams: Record<string, number>) => void;
}

export function PluginManagerModal({ onClose, onApplyPluginEffect }: PluginManagerModalProps) {
  const [installed, setInstalled] = useState<InstalledPlugin[]>(() => pluginRegistry.listInstalled());
  const [categoryFilter, setCategoryFilter] = useState<PluginCategory | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(installed[0]?.manifest.id ?? null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const manifestInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return pluginRegistry.subscribe(() => {
      setInstalled(pluginRegistry.listInstalled());
    });
  }, []);

  const filteredInstalled = installed.filter(
    (p) => categoryFilter === 'all' || p.manifest.category === categoryFilter
  );

  const selectedPlugin =
    installed.find((p) => p.manifest.id === selectedId) ?? filteredInstalled[0] ?? null;

  const registeredEffects = pluginRegistry.listRegisteredEffects();
  const runtimeErrors = pluginRegistry.getPluginRuntimeErrors();

  const handleInstallManifest = (raw: unknown) => {
    const res = pluginRegistry.installPlugin(raw);
    if (!res.ok) {
      setFeedback(`Install rejected: ${res.errors.join(' ')}`);
    } else {
      setFeedback(`Installed ${res.plugin!.manifest.name} v${res.plugin!.manifest.version}`);
      setSelectedId(res.plugin!.manifest.id);
    }
  };

  const handleImportManifestFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      handleInstallManifest(parsed);
    } catch {
      setFeedback('Could not parse plugin manifest JSON file.');
    }
  };

  const handleUninstall = (id: string) => {
    const res = pluginRegistry.uninstallPlugin(id);
    if (!res.ok) {
      setFeedback(res.error || 'Unable to uninstall plugin.');
    } else {
      setFeedback('Plugin uninstalled cleanly.');
      if (selectedId === id) setSelectedId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Plugin Manager"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <input
        ref={manifestInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportManifestFile(f);
          e.target.value = '';
        }}
      />

      <div className="liquid-glass-floating w-full max-w-4xl h-[78vh] rounded-[8px] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#303740] bg-[#20252B] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-[#F0F2F5]">Plugin Manager</h2>
            <p className="text-[11px] text-[#AAB1BA] mt-0.5">
              LOOKOUT Plugin API · Host v{LOOKOUT_APP_VERSION} · Sandboxed & Verified Native Extensions
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => manifestInputRef.current?.click()}
              className="h-7 px-3 rounded-lg bg-[#20252B] hover:bg-[#272D34] border border-[#303740] text-[11px] text-[#F0F2F5] flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Install Manifest…</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Plugin Manager"
              className="w-7 h-7 rounded-md flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Category Filter Strip */}
        <div className="px-5 py-2 border-b border-[#303740] bg-[#0F1216] flex items-center gap-1 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`h-6 px-2.5 rounded-md text-[10px] font-medium whitespace-nowrap cursor-pointer ${
              categoryFilter === 'all'
                ? 'bg-[#8298B0]/30 text-[#F0F2F5]'
                : 'text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34]'
            }`}
          >
            All ({installed.length})
          </button>
          {EXTENDED_PLUGIN_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategoryFilter(cat.id)}
              className={`h-6 px-2.5 rounded-md text-[10px] font-medium whitespace-nowrap cursor-pointer ${
                categoryFilter === cat.id
                  ? 'bg-[#8298B0]/30 text-[#F0F2F5]'
                  : 'text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {feedback && (
          <div className="px-5 py-1.5 bg-[#20252B] border-b border-[#303740] text-[11px] text-[#F0F2F5] flex items-center justify-between">
            <span>{feedback}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-[10px] text-[#AAB1BA] hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Main 2-column body */}
        <div className="flex-1 min-h-0 grid grid-cols-12 divide-x divide-[#303740] overflow-hidden">
          {/* Left: Installed & Verified Local Packages */}
          <div className="col-span-7 overflow-y-auto p-4 space-y-5">
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-semibold text-[#F0F2F5]">Installed Plugins</h3>
                <span className="text-[10px] font-mono text-[#737D88]">{filteredInstalled.length} shown</span>
              </div>

              {filteredInstalled.length === 0 ? (
                <div className="rounded-xl border border-[#303740] bg-[#20252B] p-4 text-[11px] text-[#AAB1BA]">
                  No plugins installed in this category yet. Install a verified reference package below or load a plugin manifest JSON file.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filteredInstalled.map((p) => {
                    const isSel = selectedPlugin?.manifest.id === p.manifest.id;
                    return (
                      <div
                        key={p.manifest.id}
                        onClick={() => setSelectedId(p.manifest.id)}
                        className={`rounded-xl px-3 py-2.5 border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                          isSel
                            ? 'bg-[#272D34] border-white/[0.2]'
                            : 'bg-white/[0.025] border-[#303740] hover:bg-[#272D34]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#F0F2F5] truncate">
                            {p.manifest.name}
                          </div>
                          <div className="text-[10px] text-[#AAB1BA] font-mono mt-0.5 flex items-center gap-1.5">
                            <span>v{p.manifest.version}</span>
                            <span>·</span>
                            <span>{p.manifest.category}</span>
                            <span>·</span>
                            <span>{p.compatible ? (p.enabled ? 'Enabled' : 'Disabled') : 'Incompatible'}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            disabled={!p.compatible}
                            onClick={() => pluginRegistry.setPluginEnabled(p.manifest.id, !p.enabled)}
                            title={p.enabled ? 'Disable plugin' : 'Enable plugin'}
                            className={`h-7 px-2.5 rounded-full text-[10px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-40 transition-all ${
                              p.enabled
                                ? 'liquid-glass-pill-active text-white'
                                : 'bg-[#20252B] text-[#AAB1BA] border border-[#303740] hover:bg-[#272D34]'
                            }`}
                          >
                            <Power className="w-3 h-3" />
                            <span>{p.enabled ? 'On' : 'Off'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleUninstall(p.manifest.id)}
                            title="Uninstall plugin"
                            className="w-7 h-7 rounded-lg bg-[#20252B] hover:bg-[#272D34] text-[#AAB1BA] hover:text-white flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Reference Verified Plugins (Ready for future LOOKOUT Store catalog integration) */}
            <section className="space-y-2 pt-3 border-t border-[#303740]">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-semibold text-[#F0F2F5]">Verified Local Extension Packages</h3>
                <span className="text-[10px] text-[#737D88]">Sandboxed API · Free</span>
              </div>
              <div className="space-y-1.5">
                {AVAILABLE_REFERENCE_PLUGINS.map((manifest) => {
                  const alreadyInstalled = installed.some((p) => p.manifest.id === manifest.id);
                  return (
                    <div
                      key={manifest.id}
                      className="rounded-xl px-3 py-2.5 bg-[#20252B] border border-[#303740] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#F0F2F5]">{manifest.name}</div>
                        <div className="text-[10px] text-[#AAB1BA] mt-0.5 line-clamp-1">
                          {manifest.description}
                        </div>
                        <div className="text-[10px] text-[#737D88] font-mono mt-0.5">
                          {manifest.developer} · v{manifest.version} · {manifest.category}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={alreadyInstalled}
                        onClick={() => handleInstallManifest(manifest)}
                        className="h-7 px-3 rounded-lg bg-[#272D34] hover:bg-[#272D34] disabled:opacity-40 text-[11px] text-[#F0F2F5] flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        {alreadyInstalled ? (
                          <>
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Installed</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3 h-3" />
                            <span>Install</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Right: Selected Plugin Details, Permissions & Dependencies */}
          <div className="col-span-5 overflow-y-auto p-4 bg-[#0D1014]">
            {selectedPlugin ? (
              <div className="space-y-4 text-xs">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F0F2F5]">
                    <Package className="w-4 h-4 text-[#AAB1BA]" />
                    <span>{selectedPlugin.manifest.name}</span>
                  </div>
                  <p className="text-[11px] text-[#AAB1BA] mt-1 leading-relaxed">
                    {selectedPlugin.manifest.description || 'No description provided.'}
                  </p>
                </div>

                <dl className="grid grid-cols-2 gap-y-2 gap-x-3 text-[11px] border-y border-[#303740] py-3">
                  <dt className="text-[#737D88]">Plugin ID</dt>
                  <dd className="font-mono text-[#F0F2F5] truncate">{selectedPlugin.manifest.id}</dd>
                  <dt className="text-[#737D88]">Developer</dt>
                  <dd className="text-[#F0F2F5]">{selectedPlugin.manifest.developer}</dd>
                  <dt className="text-[#737D88]">Version</dt>
                  <dd className="font-mono text-[#F0F2F5]">v{selectedPlugin.manifest.version}</dd>
                  <dt className="text-[#737D88]">Compatibility</dt>
                  <dd className="font-mono text-[#F0F2F5]">
                    {selectedPlugin.compatible ? `LOOKOUT >= ${selectedPlugin.manifest.minAppVersion}` : selectedPlugin.compatibilityReason}
                  </dd>
                  <dt className="text-[#737D88]">Execution Model</dt>
                  <dd className="text-[#F0F2F5] capitalize">{selectedPlugin.manifest.executionMode}</dd>
                  <dt className="text-[#737D88]">Install Directory</dt>
                  <dd className="font-mono text-[#AAB1BA] truncate">{selectedPlugin.manifest.installDir}</dd>
                </dl>

                {runtimeErrors[selectedPlugin.manifest.id] && (
                  <div className="rounded-lg bg-red-950/40 border border-red-500/40 p-2 text-[10px] text-red-300 font-mono">
                    Isolated Runtime Fault: {runtimeErrors[selectedPlugin.manifest.id]}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F0F2F5]">
                    <Shield className="w-3.5 h-3.5 text-[#AAB1BA]" />
                    <span>Granted Permissions</span>
                  </div>
                  <div className="space-y-1">
                    {selectedPlugin.manifest.permissions.map((perm) => (
                      <div key={perm} className="text-[10px] font-mono text-[#AAB1BA] px-2 py-1 rounded bg-[#20252B] border border-[#303740]">
                        {perm}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#F0F2F5]">Dependencies</div>
                  {selectedPlugin.manifest.dependencies.length === 0 ? (
                    <p className="text-[11px] text-[#737D88]">No external plugin dependencies.</p>
                  ) : (
                    selectedPlugin.manifest.dependencies.map((d) => (
                      <div key={d.id} className="text-[10px] font-mono text-[#AAB1BA]">
                        {d.id} (&gt;= {d.minVersion})
                      </div>
                    ))
                  )}
                </div>

                {/* Quick Apply for Effect Plugins */}
                {selectedPlugin.enabled &&
                  onApplyPluginEffect &&
                  registeredEffects
                    .filter((ef) => ef.pluginId === selectedPlugin.manifest.id)
                    .map((ef) => (
                      <button
                        key={ef.effectType}
                        type="button"
                        onClick={() => {
                          const defaults: Record<string, number> = {};
                          ef.params.forEach((pr) => {
                            defaults[pr.key] = pr.defaultValue;
                          });
                          onApplyPluginEffect(ef.effectType, ef.name, ef.pluginId, defaults);
                          onClose();
                        }}
                        className="w-full h-8 rounded-full glass-action-btn text-white font-semibold text-xs cursor-pointer"
                      >
                        Apply "{ef.name}" to Selected Clip
                      </button>
                    ))}
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center text-[#737D88] text-xs px-4">
                <p>Select an installed plugin to inspect its manifest, permissions, and dependencies.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
