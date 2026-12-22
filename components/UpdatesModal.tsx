import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Eye,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { formatBytes } from '../engine/exportEngine';
import {
  downloadAndInstallNativeUpdate,
  isTauriDesktop,
  relaunchNativeApp,
} from '../engine/nativeBridge';
import { LOOKOUT_APP_VERSION } from '../engine/projectManager';
import {
  checkAllUpdates,
  createDeveloperPreviewUpdateResult,
  formatEta,
  formatSpeed,
} from '../engine/updateManager';
import type {
  CategorizedReleaseNotes,
  UpdateCheckResult,
  UpdateInstallStage,
  UpdateProgressState,
} from '../engine/types';

interface UpdatesModalProps {
  endpointUrl: string;
  onUpdateEndpointUrl: (url: string) => void;
  lastResult: UpdateCheckResult | null;
  onUpdateResult: (res: UpdateCheckResult) => void;
  hasUnsavedChanges?: boolean;
  onSaveBeforeRestart?: () => void;
  onClose: () => void;
}

const RELEASE_CATEGORY_META: {
  key: keyof CategorizedReleaseNotes;
  label: string;
  accent: string;
}[] = [
  { key: 'newFeatures', label: 'New Features', accent: 'text-[#F0F2F5]' },
  { key: 'improvements', label: 'Improvements', accent: 'text-[#F0F2F5]' },
  { key: 'performance', label: 'Performance', accent: 'text-[#F0F2F5]' },
  { key: 'bugFixes', label: 'Bug Fixes', accent: 'text-[#AAB1BA]' },
  { key: 'security', label: 'Security', accent: 'text-emerald-300' },
  { key: 'compatibility', label: 'Compatibility', accent: 'text-[#AAB1BA]' },
];

const INITIAL_PROGRESS: UpdateProgressState = {
  stage: 'idle',
  percent: null,
  downloadedBytes: 0,
  totalBytes: null,
  speedBytesPerSec: null,
  etaSeconds: null,
  signatureStatus: 'pending',
  integrityStatus: 'pending',
};

export function UpdatesModal({
  endpointUrl,
  onUpdateEndpointUrl,
  lastResult,
  onUpdateResult,
  hasUnsavedChanges = false,
  onSaveBeforeRestart,
  onClose,
}: UpdatesModalProps) {
  const [urlDraft, setUrlDraft] = useState(endpointUrl);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressState>(INITIAL_PROGRESS);
  const [notesExpanded, setNotesExpanded] = useState(true);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [previewResult, setPreviewResult] = useState<UpdateCheckResult | null>(null);
  const [savedBeforeRestart, setSavedBeforeRestart] = useState(false);
  const previewTimersRef = useRef<number[]>([]);

  const desktopRuntime = isTauriDesktop();
  const activeResult = previewResult ?? lastResult;
  const isMockPreview = Boolean(activeResult?.isMockPreview);

  useEffect(() => {
    return () => {
      previewTimersRef.current.forEach((id) => window.clearTimeout(id));
      previewTimersRef.current = [];
    };
  }, []);

  const clearPreviewTimers = () => {
    previewTimersRef.current.forEach((id) => window.clearTimeout(id));
    previewTimersRef.current = [];
  };

  const deriveLifecycleStage = (): UpdateInstallStage => {
    if (checking) return 'checking';
    if (progress.stage !== 'idle') return progress.stage;
    if (!activeResult) return 'idle';
    if (activeResult.status === 'error') return 'error';
    if (activeResult.status === 'up-to-date') return 'up-to-date';
    if (activeResult.status === 'updates-available') return 'update-available';
    return 'idle';
  };

  const lifecycleStage = deriveLifecycleStage();
  const isInstallFlowActive =
    lifecycleStage === 'downloading' ||
    lifecycleStage === 'verifying' ||
    lifecycleStage === 'installing' ||
    lifecycleStage === 'restart-required';

  const runCheck = async (targetUrl = urlDraft) => {
    clearPreviewTimers();
    setPreviewResult(null);
    setProgress(INITIAL_PROGRESS);
    setChecking(true);
    onUpdateEndpointUrl(targetUrl.trim());
    try {
      const result = await checkAllUpdates(targetUrl.trim());
      onUpdateResult(result);
    } catch (err) {
      onUpdateResult({
        status: 'error',
        checkedAt: Date.now(),
        endpointUrl: targetUrl.trim(),
        appUpdate: null,
        pluginUpdates: [],
        errorMessage: err instanceof Error ? err.message : 'Update check failed.',
      });
    } finally {
      setChecking(false);
    }
  };

  const handleToggleDeveloperPreview = () => {
    clearPreviewTimers();
    setProgress(INITIAL_PROGRESS);
    setSavedBeforeRestart(false);
    if (previewResult) {
      setPreviewResult(null);
    } else {
      setPreviewResult(createDeveloperPreviewUpdateResult(LOOKOUT_APP_VERSION));
      setNotesExpanded(true);
    }
  };

  const handleInstallUpdate = async () => {
    const appUpdate = activeResult?.appUpdate;
    if (!appUpdate) return;

    // Developer UI Preview flow (explicitly badged, browser-only UI walkthrough)
    if (appUpdate.isMockPreview) {
      clearPreviewTimers();
      const total = appUpdate.downloadSizeBytes || 128_450_560;
      const steps: { delayMs: number; state: UpdateProgressState }[] = [
        {
          delayMs: 0,
          state: {
            stage: 'downloading',
            percent: 18,
            downloadedBytes: Math.round(total * 0.18),
            totalBytes: total,
            speedBytesPerSec: 18_400_000,
            etaSeconds: 5.8,
            signatureStatus: 'pending',
            integrityStatus: 'pending',
            stageDetail: 'Developer Preview: Demonstrating download progress state…',
          },
        },
        {
          delayMs: 450,
          state: {
            stage: 'downloading',
            percent: 64,
            downloadedBytes: Math.round(total * 0.64),
            totalBytes: total,
            speedBytesPerSec: 21_200_000,
            etaSeconds: 2.2,
            signatureStatus: 'pending',
            integrityStatus: 'pending',
            stageDetail: 'Developer Preview: Demonstrating chunked stream telemetry…',
          },
        },
        {
          delayMs: 900,
          state: {
            stage: 'verifying',
            percent: 100,
            downloadedBytes: total,
            totalBytes: total,
            speedBytesPerSec: null,
            etaSeconds: 0,
            signatureStatus: 'verified',
            integrityStatus: 'verified',
            stageDetail: 'Developer Preview: Demonstrating Ed25519 signature & SHA-256 verification…',
          },
        },
        {
          delayMs: 1350,
          state: {
            stage: 'installing',
            percent: 100,
            downloadedBytes: total,
            totalBytes: total,
            speedBytesPerSec: null,
            etaSeconds: 0,
            signatureStatus: 'verified',
            integrityStatus: 'verified',
            stageDetail: 'Developer Preview: Demonstrating native Windows installer staging…',
          },
        },
        {
          delayMs: 1800,
          state: {
            stage: 'restart-required',
            percent: 100,
            downloadedBytes: total,
            totalBytes: total,
            speedBytesPerSec: null,
            etaSeconds: 0,
            signatureStatus: 'verified',
            integrityStatus: 'verified',
            stageDetail: 'Developer Preview: Ready to demonstrate unsaved-project restart protection.',
          },
        },
      ];
      steps.forEach(({ delayMs, state }) => {
        const id = window.setTimeout(() => setProgress(state), delayMs);
        previewTimersRef.current.push(id);
      });
      return;
    }

    // Real Tauri 2 signed desktop update download & installation
    if (desktopRuntime) {
      setProgress({
        stage: 'downloading',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: appUpdate.downloadSizeBytes || null,
        speedBytesPerSec: null,
        etaSeconds: null,
        signatureStatus: 'pending',
        integrityStatus: 'pending',
        stageDetail: `Connecting to signed release feed for LOOKOUT v${appUpdate.availableVersion}…`,
      });
      const finalState = await downloadAndInstallNativeUpdate(
        urlDraft.trim() || undefined,
        (next) => setProgress(next)
      );
      setProgress(finalState);
      return;
    }

    // Honest browser fallback when a live manifest was checked outside Tauri desktop
    setProgress({
      stage: 'error',
      percent: null,
      downloadedBytes: 0,
      totalBytes: appUpdate.downloadSizeBytes || null,
      speedBytesPerSec: null,
      etaSeconds: null,
      signatureStatus: 'pending',
      integrityStatus: 'pending',
      errorMessage:
        'Automatic in-app installation requires the LOOKOUT Windows Desktop runtime (Tauri 2). Download the signed installer directly from the verified HTTPS link.',
    });
  };

  const handleSaveAndRestart = async () => {
    if (onSaveBeforeRestart) {
      onSaveBeforeRestart();
      setSavedBeforeRestart(true);
    }
    if (!isMockPreview && desktopRuntime) {
      await relaunchNativeApp();
    }
  };

  const handleRestartNow = async () => {
    if (isMockPreview) {
      clearPreviewTimers();
      setProgress(INITIAL_PROGRESS);
      setPreviewResult(null);
      onClose();
      return;
    }
    if (desktopRuntime) {
      await relaunchNativeApp();
    } else {
      onClose();
    }
  };

  const renderCategorizedNotes = (categories?: CategorizedReleaseNotes, fallbackNotes?: string[]) => {
    const hasCategories =
      categories &&
      RELEASE_CATEGORY_META.some((meta) => (categories[meta.key]?.length ?? 0) > 0);

    if (hasCategories && categories) {
      return (
        <div className="space-y-3 pt-1">
          {RELEASE_CATEGORY_META.map((meta) => {
            const items = categories[meta.key];
            if (!items || items.length === 0) return null;
            return (
              <div key={meta.key} className="space-y-1">
                <div className={`text-[10px] font-semibold uppercase tracking-[0.08em] ${meta.accent}`}>
                  {meta.label}
                </div>
                <ul className="space-y-1 pl-3.5 list-disc text-[11px] text-[#AAB1BA] leading-relaxed">
                  {items.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      );
    }

    if (fallbackNotes && fallbackNotes.length > 0) {
      return (
        <ul className="space-y-1 pl-4 list-disc text-[11px] text-[#AAB1BA] leading-relaxed pt-1">
          {fallbackNotes.map((note, idx) => (
            <li key={idx}>{note}</li>
          ))}
        </ul>
      );
    }

    return <p className="text-[11px] text-[#737D88]">No detailed release notes provided.</p>;
  };

  const stepIndex =
    lifecycleStage === 'downloading'
      ? 0
      : lifecycleStage === 'verifying'
        ? 1
        : lifecycleStage === 'installing'
          ? 2
          : lifecycleStage === 'restart-required'
            ? 3
            : -1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="LOOKOUT Software Updates"
      className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
    >
      <div className="modular-modal w-full max-w-2xl rounded-xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 border-b border-[#303740] bg-[#20252B] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-[#F0F2F5]">
                {isInstallFlowActive ? 'LOOKOUT UPDATE' : 'Software & Plugin Updates'}
              </h2>
              {isMockPreview && (
                <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-[10px] font-medium text-amber-200">
                  Developer UI Preview
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#AAB1BA] font-mono mt-0.5 truncate">
              Installed LOOKOUT v{LOOKOUT_APP_VERSION} ·{' '}
              {desktopRuntime ? 'Tauri 2 Signed Desktop Updater' : 'Browser Preview Runtime'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!desktopRuntime && !isInstallFlowActive && (
              <button
                type="button"
                onClick={handleToggleDeveloperPreview}
                className="h-7 px-2.5 rounded-lg glass-control text-[11px] text-[#AAB1BA] hover:text-[#F0F2F5] flex items-center gap-1.5 cursor-pointer"
                title="Inspect all update lifecycle views without initiating a real release install"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{previewResult ? 'Exit UI Preview' : 'Preview Update UI'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={lifecycleStage === 'installing'}
              aria-label="Close Updates"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[#AAB1BA] hover:text-[#F0F2F5] hover:bg-[#272D34] disabled:opacity-35 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Dedicated Full-Stage Installation View (downloading / verifying / installing / restart-required) */}
        {isInstallFlowActive ? (
          <div className="p-6 space-y-6 overflow-y-auto text-xs">
            {/* Version Transition Banner */}
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#303740]">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#AAB1BA]">
                  {isMockPreview ? 'Simulated UI Walkthrough' : 'Signed Desktop Installation'}
                </div>
                <div className="text-base font-semibold text-[#F0F2F5] mt-0.5">
                  LOOKOUT v{activeResult?.appUpdate?.currentVersion ?? LOOKOUT_APP_VERSION} → v
                  {activeResult?.appUpdate?.availableVersion ?? '—'}
                </div>
              </div>
              <div className="text-right font-mono">
                <div className="text-lg font-semibold text-[#F0F2F5]">
                  {progress.percent !== null && Number.isFinite(progress.percent)
                    ? `${Math.round(progress.percent)}%`
                    : '…'}
                </div>
                <div className="text-[10px] text-[#AAB1BA]">
                  {lifecycleStage === 'downloading' && formatEta(progress.etaSeconds)}
                  {lifecycleStage === 'verifying' && 'Verifying package…'}
                  {lifecycleStage === 'installing' && 'Applying update…'}
                  {lifecycleStage === 'restart-required' && 'Ready to relaunch'}
                </div>
              </div>
            </div>

            {/* 4-Stage Pipeline Indicator */}
            <div className="grid grid-cols-4 gap-2">
              {[
                { label: 'Download', icon: Download },
                { label: 'Verify', icon: ShieldCheck },
                { label: 'Install', icon: Wrench },
                { label: 'Restart', icon: RotateCcw },
              ].map((step, idx) => {
                const Icon = step.icon;
                const active = idx === stepIndex;
                const completed = idx < stepIndex || lifecycleStage === 'restart-required';
                return (
                  <div
                    key={step.label}
                    className={`rounded-xl px-3 py-2.5 border flex items-center gap-2 transition-colors ${
                      active
                        ? 'bg-[#272D34] border-white/30 text-[#F0F2F5]'
                        : completed
                          ? 'bg-emerald-500/[0.08] border-emerald-400/25 text-emerald-200'
                          : 'bg-[#20252B] border-[#303740] text-[#737D88]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="text-[11px] font-medium truncate">{step.label}</span>
                  </div>
                );
              })}
            </div>

            {/* Smooth Progress Track + Telemetry */}
            <div className="space-y-2.5">
              <div className="h-2 rounded-full bg-[#20252B] overflow-hidden border border-[#303740]">
                <div
                  className="h-full bg-[#F2F2F2] transition-[width] duration-300 ease-out"
                  style={{
                    width: `${
                      progress.percent !== null && Number.isFinite(progress.percent)
                        ? Math.max(2, Math.min(100, progress.percent))
                        : 25
                    }%`,
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#AAB1BA]">
                <span>
                  {formatBytes(progress.downloadedBytes)}
                  {progress.totalBytes ? ` / ${formatBytes(progress.totalBytes)}` : ''}
                </span>
                <span>
                  {lifecycleStage === 'downloading'
                    ? `Speed: ${formatSpeed(progress.speedBytesPerSec)}`
                    : progress.stageDetail ?? ''}
                </span>
              </div>
              {lifecycleStage === 'downloading' && progress.stageDetail && (
                <p className="text-[11px] text-[#AAB1BA]">{progress.stageDetail}</p>
              )}
            </div>

            {/* Cryptographic Signature & Package Integrity Badges */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-[#20252B] border border-[#303740] p-3 flex items-center gap-2.5">
                <Lock
                  className={`w-4 h-4 shrink-0 ${
                    progress.signatureStatus === 'verified'
                      ? 'text-emerald-400'
                      : progress.signatureStatus === 'failed'
                        ? 'text-red-400'
                        : 'text-[#AAB1BA]'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#F0F2F5]">
                    Cryptographic Signature
                  </div>
                  <div className="text-[10px] font-mono text-[#AAB1BA]">
                    {progress.signatureStatus === 'verified'
                      ? 'Ed25519 / Minisign Verified'
                      : progress.signatureStatus === 'failed'
                        ? 'Verification Failed'
                        : 'Pending transfer completion'}
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-[#20252B] border border-[#303740] p-3 flex items-center gap-2.5">
                <ShieldCheck
                  className={`w-4 h-4 shrink-0 ${
                    progress.integrityStatus === 'verified'
                      ? 'text-emerald-400'
                      : progress.integrityStatus === 'failed'
                        ? 'text-red-400'
                        : 'text-[#AAB1BA]'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#F0F2F5]">Package Integrity</div>
                  <div className="text-[10px] font-mono text-[#AAB1BA]">
                    {progress.integrityStatus === 'verified'
                      ? 'SHA-256 Digest Matched'
                      : progress.integrityStatus === 'failed'
                        ? 'Checksum Mismatch'
                        : 'Pending hash verification'}
                  </div>
                </div>
              </div>
            </div>

            {/* Restart Required Panel with Unsaved Project Protection */}
            {lifecycleStage === 'restart-required' && (
              <div className="rounded-xl bg-[#20252B] border border-[#303740] p-4 space-y-3.5">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-[#F0F2F5]">
                      {isMockPreview
                        ? 'Preview Complete — Restart Handoff View'
                        : 'Update Installed Successfully'}
                    </div>
                    <p className="text-[11px] text-[#AAB1BA] leading-relaxed">
                      {isMockPreview
                        ? 'This preview demonstrates the post-install restart screen and unsaved project safeguard. No files were modified.'
                        : 'LOOKOUT has verified and staged the new release. Restart the application to launch the updated studio.'}
                    </p>
                  </div>
                </div>

                {hasUnsavedChanges && !savedBeforeRestart && (
                  <div className="rounded-lg bg-amber-500/10 border border-amber-400/30 p-3 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div className="text-[11px] font-semibold text-amber-200">
                        Unsaved Project Changes Detected
                      </div>
                      <p className="text-[11px] text-amber-100/80 leading-relaxed">
                        One or more open project tabs have unsaved timeline, colour, or audio edits. Save your work before restarting LOOKOUT.
                      </p>
                    </div>
                  </div>
                )}

                {savedBeforeRestart && (
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/25 px-3 py-2 text-[11px] text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>All open project tabs have been saved safely.</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setProgress(INITIAL_PROGRESS);
                      onClose();
                    }}
                    className="h-8 px-3 rounded-lg glass-control text-[11px] text-[#AAB1BA] hover:text-[#F0F2F5] cursor-pointer"
                  >
                    Restart Later
                  </button>
                  {hasUnsavedChanges && !savedBeforeRestart && onSaveBeforeRestart && (
                    <button
                      type="button"
                      onClick={handleSaveAndRestart}
                      className="h-8 px-3.5 rounded-[6px] graphite-btn-active text-white text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>Save Projects & Restart</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleRestartNow}
                    className={`h-8 px-3.5 rounded-[6px] text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer ${
                      hasUnsavedChanges && !savedBeforeRestart
                        ? 'glass-control text-[#F0F2F5] hover:bg-[#272D34]'
                        : 'graphite-btn-active text-white'
                    }`}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{isMockPreview ? 'Finish Preview' : 'Restart Now'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Standard Release Check, Categorized Notes & History View */
          <div className="p-5 space-y-5 overflow-y-auto text-xs">
            {/* Configurable HTTPS Release Feed */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-[#F0F2F5] block">
                Signed Release Manifest Endpoint (HTTPS)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="url"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  placeholder="https://releases.yourdomain.com/lookout/latest.json"
                  className="flex-1 h-8 px-2.5 rounded-lg bg-[#101216] border border-[#303740] text-[#F0F2F5] font-mono text-[11px] focus:outline-none focus:border-white/40"
                />
                <button
                  type="button"
                  disabled={checking}
                  onClick={() => runCheck(urlDraft)}
                  className="h-8 px-3.5 rounded-[6px] graphite-btn-active text-white disabled:opacity-40 text-[11px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                  <span>{checking ? 'Checking…' : 'Check Now'}</span>
                </button>
              </div>
              <p className="text-[10px] text-[#737D88]">
                Enforces HTTPS transport and blocks private/loopback hosts. Desktop builds verify Ed25519 signatures via Tauri 2 updater.
              </p>
            </div>

            {/* State 1: Checking */}
            {lifecycleStage === 'checking' && (
              <div className="rounded-xl bg-[#20252B] border border-[#303740] p-4 flex items-center gap-3">
                <RefreshCw className="w-4 h-4 text-[#F0F2F5] animate-spin shrink-0" />
                <div>
                  <div className="font-medium text-[#F0F2F5]">Checking for LOOKOUT updates…</div>
                  <p className="text-[11px] text-[#AAB1BA]">
                    Querying configured HTTPS release manifest and comparing versions.
                  </p>
                </div>
              </div>
            )}

            {/* State 2: Not Configured / Idle */}
            {lifecycleStage === 'idle' && (
              <div className="rounded-xl bg-[#20252B] border border-[#303740] p-3.5 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-[#AAB1BA] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-medium text-[#F0F2F5]">Release Endpoint Not Configured</div>
                  <p className="text-[11px] text-[#AAB1BA] leading-relaxed">
                    No release server URL or signing public key is embedded in this build. Enter your organization&apos;s verified HTTPS release manifest above to check for live updates.
                  </p>
                </div>
              </div>
            )}

            {/* State 3: Error */}
            {lifecycleStage === 'error' && (
              <div className="rounded-xl bg-red-500/[0.08] border border-red-400/25 p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-red-300 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="font-medium text-[#F0F2F5]">Update Operation Unavailable</div>
                      <p className="text-[11px] text-[#F0F2F5] leading-relaxed">
                        {progress.errorMessage || activeResult?.errorMessage || 'An unexpected error occurred.'}
                      </p>
                      <div className="text-[10px] font-mono text-[#AAB1BA]">
                        Installed: v{LOOKOUT_APP_VERSION} · Runtime:{' '}
                        {desktopRuntime ? 'Tauri Desktop' : 'Browser Preview'}
                        {activeResult?.endpointUrl ? ` · Source: ${activeResult.endpointUrl}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (progress.stage === 'error' && activeResult?.appUpdate) {
                          void handleInstallUpdate();
                        } else {
                          void runCheck(urlDraft);
                        }
                      }}
                      className="h-7 px-3 rounded-[6px] graphite-btn-active text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                    {progress.stage === 'error' && (
                      <button
                        type="button"
                        onClick={() => setProgress(INITIAL_PROGRESS)}
                        className="h-7 px-2.5 rounded-lg glass-control text-[11px] text-[#F0F2F5] cursor-pointer"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* State 4: Up to Date */}
            {lifecycleStage === 'up-to-date' && activeResult && (
              <div className="rounded-xl bg-emerald-500/[0.07] border border-emerald-400/20 p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-[#F0F2F5]">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <div className="font-medium text-[#F0F2F5]">LOOKOUT is up to date</div>
                    <div className="text-[11px] text-[#AAB1BA] font-mono">
                      v{LOOKOUT_APP_VERSION} · Verified {new Date(activeResult.checkedAt).toLocaleTimeString()}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* State 5: Update Available + Categorized Release Notes */}
            <section className="space-y-2.5 pt-2 border-t border-[#303740]">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-semibold text-[#F0F2F5] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#AAB1BA]" />
                  <span>Application Release</span>
                </h3>
                {activeResult?.appUpdate?.releaseDate && (
                  <span className="text-[10px] font-mono text-[#AAB1BA] flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {activeResult.appUpdate.releaseDate}
                  </span>
                )}
              </div>

              {activeResult?.appUpdate ? (
                <div className="rounded-xl bg-white/[0.035] border border-[#303740] p-4 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="text-sm font-semibold text-[#F0F2F5]">
                        {activeResult.appUpdate.title || `LOOKOUT v${activeResult.appUpdate.availableVersion}`}
                      </div>
                      <div className="text-[11px] font-mono text-[#AAB1BA]">
                        Current: v{activeResult.appUpdate.currentVersion} → Available: v
                        {activeResult.appUpdate.availableVersion}
                        {activeResult.appUpdate.downloadSizeBytes > 0
                          ? ` · ${formatBytes(activeResult.appUpdate.downloadSizeBytes)}`
                          : ''}
                        {activeResult.appUpdate.restartRequired ? ' · Restart required' : ''}
                      </div>
                      {activeResult.appUpdate.description && (
                        <p className="text-[11px] text-[#AAB1BA] pt-1 leading-relaxed">
                          {activeResult.appUpdate.description}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!desktopRuntime &&
                        !activeResult.appUpdate.isMockPreview &&
                        activeResult.appUpdate.downloadUrl && (
                          <a
                            href={activeResult.appUpdate.downloadUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="h-8 px-3.5 rounded-[6px] graphite-btn-active text-white font-semibold text-[11px] flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download Installer</span>
                          </a>
                        )}
                      {(desktopRuntime || activeResult.appUpdate.isMockPreview) && (
                        <button
                          type="button"
                          onClick={handleInstallUpdate}
                          className="h-8 px-3.5 rounded-[6px] graphite-btn-active text-white font-semibold text-[11px] flex items-center gap-1.5 cursor-pointer"
                        >
                          <Zap className="w-3.5 h-3.5" />
                          <span>
                            {activeResult.appUpdate.isMockPreview
                              ? 'Preview Install Flow'
                              : 'Download & Install'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Expandable Categorized Release Notes */}
                  <div className="rounded-lg bg-[#101216]/70 border border-[#303740] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setNotesExpanded((v) => !v)}
                      className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-medium text-[#F0F2F5] hover:bg-[#20252B] cursor-pointer"
                    >
                      <span>What&apos;s New in v{activeResult.appUpdate.availableVersion}</span>
                      {notesExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[#AAB1BA]" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[#AAB1BA]" />
                      )}
                    </button>
                    {notesExpanded && (
                      <div className="px-3.5 pb-3.5 border-t border-[#303740] space-y-3">
                        {renderCategorizedNotes(
                          activeResult.appUpdate.categories,
                          activeResult.appUpdate.releaseNotes
                        )}
                        {activeResult.appUpdate.requirements &&
                          activeResult.appUpdate.requirements.length > 0 && (
                            <div className="pt-2 border-t border-[#303740] space-y-1">
                              <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#AAB1BA]">
                                Installation Requirements
                              </div>
                              <ul className="space-y-0.5 pl-3.5 list-disc text-[11px] text-[#AAB1BA]">
                                {activeResult.appUpdate.requirements.map((req, idx) => (
                                  <li key={idx}>{req}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                      </div>
                    )}
                  </div>

                  {/* Cryptographic Verification Metadata */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-mono text-[#737D88]">
                    {activeResult.appUpdate.sha256 && (
                      <span className="flex items-center gap-1 truncate max-w-full">
                        <ShieldCheck className="w-3 h-3 text-[#AAB1BA] shrink-0" />
                        <span className="truncate">SHA-256: {activeResult.appUpdate.sha256}</span>
                      </span>
                    )}
                    {activeResult.appUpdate.signature && (
                      <span className="flex items-center gap-1">
                        <Lock className="w-3 h-3 text-[#AAB1BA] shrink-0" />
                        <span>Signed Artifact</span>
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-[#737D88]">
                  Installed version:{' '}
                  <span className="font-mono text-[#AAB1BA]">v{LOOKOUT_APP_VERSION}</span> · No pending
                  application release.
                </div>
              )}
            </section>

            {/* Expandable Release History */}
            {activeResult?.releaseHistory && activeResult.releaseHistory.length > 0 && (
              <section className="space-y-2 pt-2 border-t border-[#303740]">
                <button
                  type="button"
                  onClick={() => setHistoryExpanded((v) => !v)}
                  className="w-full flex items-center justify-between text-[11px] font-semibold text-[#F0F2F5] hover:text-white cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-[#AAB1BA]" />
                    <span>Release History ({activeResult.releaseHistory.length})</span>
                  </span>
                  {historyExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[#AAB1BA]" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[#AAB1BA]" />
                  )}
                </button>
                {historyExpanded && (
                  <div className="space-y-2 pt-1">
                    {activeResult.releaseHistory.map((entry) => (
                      <div
                        key={entry.version}
                        className="rounded-xl bg-white/[0.025] border border-[#303740] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-[#F0F2F5]">
                            v{entry.version}
                            {entry.title ? ` — ${entry.title}` : ''}
                          </span>
                          {entry.releaseDate && (
                            <span className="text-[10px] font-mono text-[#AAB1BA]">
                              {entry.releaseDate}
                            </span>
                          )}
                        </div>
                        {renderCategorizedNotes(entry.categories, entry.notes)}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Section 2: Plugin Updates */}
            <section className="space-y-2 pt-2 border-t border-[#303740]">
              <h3 className="text-[11px] font-semibold text-[#F0F2F5]">Plugin Updates</h3>
              {activeResult && activeResult.pluginUpdates.length > 0 ? (
                <div className="space-y-1.5">
                  {activeResult.pluginUpdates.map((pu) => (
                    <div
                      key={pu.pluginId}
                      className="rounded-xl bg-[#20252B] border border-[#303740] px-3 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#F0F2F5]">{pu.pluginName}</div>
                        <div className="text-[10px] font-mono text-[#AAB1BA]">
                          v{pu.installedVersion} → v{pu.availableVersion} ·{' '}
                          {pu.compatible
                            ? `Compatible (min ${pu.minAppVersion})`
                            : `Requires LOOKOUT >= ${pu.minAppVersion}`}
                        </div>
                      </div>
                      {pu.downloadUrl && pu.compatible && (
                        <a
                          href={pu.downloadUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="h-7 px-2.5 rounded-lg glass-control text-[11px] text-[#F0F2F5] flex items-center gap-1 shrink-0"
                        >
                          <Download className="w-3 h-3" />
                          <span>Update</span>
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-[#737D88]">No pending plugin updates reported.</p>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
