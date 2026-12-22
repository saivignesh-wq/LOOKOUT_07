# LOOKOUT Native Compute Architecture (Stage 05)

## 1. Execution Paths & Backend Selection Order

```
React Workspaces (Edit, VFX, Colour, Audio, Deliver)
        │  (browser-safe TS only; never imports `.node` directly)
        ▼
adaptiveCpuScheduler.ts (CPU cores, memory pressure, concurrency cap, thread budget)
        │
        ├──[1] WebGPU (existing WGSL shaders when navigator.gpu active)
        ├──[2] Tauri Rust FFI (src-tauri/src/native_ffi.rs, feature `native-cpp`)
        ├──[3] Async Native Worker Pool (src/engine/nativeWorkerPool.ts, Node-API)
        ├──[4] Sync Native C++20 Node-API (node/test/worker contexts via nativeOpsRunner.ts)
        ├──[5] Optional Express HTTP Bridge (POST /api/native/process/*; disabled for local 4K+)
        └──[6] Existing TypeScript CPU reference (always preserved as fallback)
```

`nativeComputeAdapter.selectOptimalBackend(...)` marks `allowHttpOffload: false` for frames `>= 1920×1080` when a local accelerator exists so 4K buffers are never pushed across HTTP unnecessarily.

## 2. Exact Workflow Coverage Matrix

| Workspace | Operation | Native C++20 Status | Non-Native Operations |
| --- | --- | --- | --- |
| Edit | Gaussian blur (`kernelMode=0` or `σ <= 2.0`), `normal` alpha composite | **Wired** (via `effectsEngine.ts`) | Box blur, other blend modes, transitions, decoding |
| VFX | Gaussian blur, `normal` alpha composite | **Wired** (via `effectsEngine.ts`) | 3D/WebGL2, particles, physics, optical flow, keying |
| Colour | Float32 `primary` (exposure + sat, no br/con), `lgg-offset` (`lift == 0`) | **Wired** (via `colorNodeGraph.ts`) | Lift != 0 HDR clamp, curves, hue warper, LUTs, qualifiers, power windows |
| Audio | Unpanned stereo `gain` stage | **Wired** (via `audioNodeGraph.ts`); gain + peak limiter available via C-ABI/worker/HTTP | EQ, compressor, reverb, delay, LUFS metering, true-peak oversampling |
| Media / CGI / Deliver | — | Not wired yet | Existing FFmpeg/Three.js/WebGPU/TS pipelines |

## 3. GPU Backend Status Matrix (Vendor-Independent)

| Backend | Status |
| --- | --- |
| WebGPU (WGSL compute) | **Implemented & compiled** (live browser GPU runtime **unverified** in headless container) |
| NVIDIA CUDA / NVENC | **Probed via `nvidia-smi` / FFmpeg only** — custom CUDA kernels **not yet implemented** |
| AMD / Intel Vulkan / VAAPI / QSV | **Probed via `vulkaninfo` / `/dev/dri` / FFmpeg only** — custom Vulkan compute **not yet implemented** |
| Direct3D 12 | **Not yet implemented** |
| Apple Metal / VideoToolbox | **Probed via platform/FFmpeg only** — Metal kernels **not yet implemented** |

## 4. ABI v1.0.0 & Platform Matrix

| Platform | C++20 Core (`lookout_core`) | Node-API Addon (`.node`) | Tauri Rust FFI (`native-cpp`) |
| --- | --- | --- | --- |
| Linux x86_64 | **Compiled & runtime verified** (`g++ 12.2.0 -std=c++20 -O3 -Wall -Wextra -Werror`) | **Compiled & runtime verified** | Source written & ABI-layout verified (`sizeof`/`offsetof`); `cargo` **not installed** here |
| Windows x64 (MSVC) | **CMake & export macros prepared** — **unverified** (run `scripts/verify-windows.ps1`) | **Unverified** | **Unverified** |
| macOS (arm64/x64) | **Portable C++20 / POSIX visibility prepared** — **unverified** | **Unverified** | **Unverified** |

No platform-specific headers exist inside `native/include/lookout_c_api.h` or `native/src/lookout_core.cpp`.
