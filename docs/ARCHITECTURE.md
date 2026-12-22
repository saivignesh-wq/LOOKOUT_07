# LOOKOUT — Architecture & Engineering Reference

## 1. System Overview

LOOKOUT (version `2.5.0`) is a multi-workspace creative production platform built with React 19, TypeScript (`strict: true`), Vite, Express (local/preview FFmpeg bridge), and an optional Tauri 2 + Rust native desktop wrapper.

Canonical version constants live in `src/engine/appVersion.ts` and match `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`.

### Two-Screen Contract & Workspaces
1. **Welcome Screen (`src/components/WelcomeScreen.tsx`)**: Entry monolith with project launch, recent projects, templates, and crash-recovery prompt.
2. **Main Production Shell (`src/App.tsx`)**: Seven specialized workspaces, each wrapped in a recoverable `WorkspaceErrorBoundary`:
   - **Media** (`MediaWorkspace.tsx`) — nested bins, smart collections, metadata inspection, proxy generation/recovery, duplicate detection, batch rename/relink.
   - **Edit** (`Timeline.tsx`, `RightInspector.tsx`, `ProgramMonitor`, `TransitionEditorWorkspace.tsx`) — multitrack NLE timeline, keyframing, transitions, titles, compositing, live playback.
   - **Colour** (`ColorWorkspace.tsx`, `ScopesPanel.tsx`) — linear-light primaries, curves, qualifiers, power windows, 3D LUTs, node graph, OCIO transforms, scopes.
   - **VFX / Fusion** (`VfxStudioWorkspace.tsx`, `MaskRotoWorkspace.tsx`) — node graph compositing, tracking, roto/masks, physics/particle simulation caches.
   - **CGI** (`CgiWorkspace.tsx`) — 3D scene modelling, materials, cameras, lighting, animation, raster/path rendering.
   - **Audio** (`AudioStudioWorkspace.tsx`, `AudioChainAndRoutingPanel.tsx`) — multitrack editing, routing buses, DSP chain, metering, automation, bounce/export.
   - **Deliver** (`ExportModal.tsx` / Deliver workspace) — export presets, job queue, FFmpeg/MediaRecorder backend selection.

`src/main.tsx` wraps `<App />` in a top-level `WorkspaceErrorBoundary` (`scope="app"`), and each workspace plus `TransitionEditorWorkspace` is isolated with `scope="workspace"` and `resetKey={activeTabId}` so failures can be recovered without losing the whole session.

## 2. Core Engine Layer (`src/engine/`)

The engine layer enforces an **acyclic runtime dependency graph** (zero runtime circular dependency cycles across `src/`):

### Foundation Leaf Modules
| Module | Responsibility |
| :--- | :--- |
| `appVersion.ts` | Zero-dep canonical version & schema constants (`LOOKOUT_APP_VERSION = '2.5.0'`). |
| `logger.ts` | Structured ring-buffer diagnostic logger (`debug`/`info`/`warn`/`error`, max 500 entries, 2s duplicate suppression, secret/token redaction). |
| `blobUrlRegistry.ts` | Ref-counted lifecycle registry for `blob:` object URLs (`createAndTrack`, `track`, `replace`, `releaseUrl`, `releaseOwner`, `releaseOwnerPrefix`, `revokeLater`). Prevents premature revocation and leaks across imports, relinks, replacements, proxies, exports, and tab closes. |
| `cacheRegistry.ts` | Decoupled hook registry bridging `perfMonitor`, `memoryManager`, `workerPool`, `effectCache`, `mediaDecoder`, `renderGraph`, `renderer`, `webgpuBackend`, and VFX caches without circular ESM imports. |
| `colorMath.ts` | Pure scalar colour helpers (`clamp01`, `clamp`, `safeFinite`, `smoothstep`, sRGB/PQ transfer math, Rec.709 luma, HSL conversion). |
| `colorLuts.ts` | `BUILTIN_LUTS`, 1D linear, 3D trilinear, and 3D tetrahedral LUT sampling shared by `colorScience.ts` and `colorNodeGraph.ts`. |

### Major Subsystems
| Module | Responsibility |
| :--- | :--- |
| `types.ts` | Canonical immutable project schema (canvas, media bins, tracks, clips, grading, effects, masks, keying, transitions, titles, audio DSP, keyframes, export). |
| `colorScience.ts` / `colorNodeGraph.ts` / `ocioAdapter.ts` | Linear-light grading pipeline, curves, qualifiers, power windows, ACES/OCIO display transforms, executable colour node graph, and deformable Color Warper. |
| `effectsEngine.ts` / `effectCache.ts` / `layerSystem.ts` | Image-processing kernels, Porter-Duff blending, keying, masks, compositing layers, and prefix-cached effect execution. |
| `renderer.ts` / `renderGraph.ts` / `renderOrchestrator.ts` / `renderQuality.ts` | Unified preview/export frame compositing pipeline, bounded `HTMLVideoElement` LRU cache (`MAX_VIDEO_CACHE_ENTRIES = 12`) with explicit event listener teardown and active playhead pinning, and adaptive quality tiers. |
| `webgpuBackend.ts` / `backendSelector.ts` | Optional WebGPU compute/texture pool with deterministic CPU fallback and device-lost recovery hooks. |
| `mediaDecoder.ts` / `proxyManager.ts` / `projectManager.ts` | Frame decode cache, proxy/relink/bin management, portable project packaging, IndexedDB media blob store, and versioned IndexedDB crash-recovery autosave (`recovery_records` store, deduplication, legacy `localStorage` migration, obsolete snapshot pruning). |
| `memoryManager.ts` / `perfMonitor.ts` / `unifiedCache.ts` / `processingScheduler.ts` / `workerPool.ts` | Hardware-aware memory budgets, pressure-triggered cache trimming, measured telemetry snapshots, and Web Worker execution pool with CPU fallback. |
| `audioEngine.ts` / `audioNodeGraph.ts` / `audioPostEngine.ts` | Multi-track Web Audio DSP graph, buses, metering, recording (tracked via `blobUrlRegistry`), automation, and offline bounce/loudness processing. |
| `vfxGraphEngine.ts` / `vfxPhysicsEngine.ts` / `maskRotoEngine.ts` / `scene3dEngine.ts` / `cgiEngine.ts` | VFX node graph, simulation caches, tracking/roto masks, and 3D scene/CGI pipelines. |
| `exportEngine.ts` / `nativeBridge.ts` | Export orchestration (MediaRecorder fallback + local/Tauri FFmpeg bridge), media probing, and download URL cleanup (`revokeExportDownloadUrl`). |
| `crossWorkspaceBridge.ts` / `creativeLibrary.ts` / `pluginSystem.ts` | Cross-workspace asset/preset syncing, personal creative library, and plugin registry. |

## 3. Persistence & Crash Recovery

- **Primary recovery store**: IndexedDB (`DB version 2`, `recovery_records` object store) via `saveCrashRecoverySnapshotAsync` / `loadCrashRecoverySnapshotAsync` / `cleanupObsoleteRecoverySnapshots`.
- **Deduplication & safety**: Skips redundant writes matching the last content signature, retains a bounded history, validates recovered tabs individually (skipping corrupt tabs without failing the whole snapshot), and refuses to overwrite a newer in-memory project timestamp.
- **Migration & fallback**: Automatically migrates legacy `localStorage` recovery snapshots into IndexedDB and falls back safely to `localStorage` when IndexedDB is unavailable. Failures return `{ ok: false, error }` so the UI reports actual save state instead of false success.

## 4. Local Bridge Server (`server.ts`) & Desktop Wrapper (`src-tauri/`)

- **Express Native Bridge (`server.ts`)**: Exposes `/api/native/*` for system `ffmpeg`/`ffprobe` probing, capability reporting, proxy generation, and export encoding.
  - Binds to `0.0.0.0` by default for container/preview environments; set `LOOKOUT_LOCAL_ONLY=1` for strict desktop loopback (`127.0.0.1`) or override via `LOOKOUT_BIND_HOST`.
  - Validates `Origin` against localhost, Tauri origins, `Host`, and `X-Forwarded-Host` (for reverse-proxied previews).
  - Supports optional timing-safe API token authentication via `LOOKOUT_API_TOKEN` (`Authorization: Bearer` or `X-Lookout-Token`).
  - Validates filenames/paths, WAV headers, and frame buffer dimensions; drains FFmpeg stderr safely and reaps stale jobs.
- **Tauri 2 + Rust (`src-tauri/src/ffmpeg.rs`, `src-tauri/src/project_io.rs`)**:
  - Atomic project writes, fail-closed `ffprobe`, exact encoder parsing, stderr draining, and Windows `CREATE_NO_WINDOW` (`0x0800_0000`) on all FFmpeg/FFprobe subprocess spawns.

## 5. Known Limitations & Environment Notes

- **Rust toolchain**: `cargo`/`rustc` are not installed in this web container environment; Rust changes are source-reviewed only and must be compiled and tested on a Rust-equipped desktop build machine.
- **Desktop packaging assets**: `src-tauri/icons/` is not currently populated and `tauri.conf.json` leaves updater `pubkey` and `endpoints` empty until release signing credentials are configured.
- **Browser APIs in headless verification**: Automated Node tests verify deterministic engines, persistence contracts (via mocks), LRU/listener teardown, and server helpers; live WebGPU, WebGL2, Web Audio hardware, and Web Worker execution require browser verification.
- **Legacy/unwired engines**: Some specialized modules (such as standalone stabilization/cleanup helpers) exist in `src/engine/` outside the primary workspace controls and should be evaluated before expansion.
