<#
  LOOKOUT Stage 05 — Windows MSVC / CMake / Node-API / Tauri Rust FFI Verification Script
  Run from repository root in a "Developer PowerShell for VS 2022" shell:
    powershell -ExecutionPolicy Bypass -File scripts/verify-windows.ps1
#>

param(
  [string]$NodeIncludeDir = "",
  [string]$NodeLibPath = "",
  [switch]$RunRustFfiCheck
)

$ErrorActionPreference = "Stop"

Write-Host "=== LOOKOUT Windows Native Verification ==="
if (-not $NodeIncludeDir) {
  $nodeRoot = Split-Path -Parent (Get-Command node).Source
  $NodeIncludeDir = Join-Path $nodeRoot "include\node"
}
if (-not (Test-Path (Join-Path $NodeIncludeDir "node_api.h"))) {
  throw "node_api.h not found at $NodeIncludeDir. Supply -NodeIncludeDir."
}

$cmakeArgs = @(
  "-S", "native",
  "-B", "native/build-win",
  "-G", "Visual Studio 17 2022",
  "-A", "x64",
  "-DLOOKOUT_BUILD_SHARED=ON",
  "-DLOOKOUT_BUILD_NODE_ADDON=ON",
  "-DLOOKOUT_NODE_INCLUDE_DIR=$NodeIncludeDir"
)
if ($NodeLibPath -and (Test-Path $NodeLibPath)) {
  $cmakeArgs += "-DLOOKOUT_NODE_LIB=$NodeLibPath"
}

Write-Host "[1/5] Configuring CMake..."
cmake @cmakeArgs

Write-Host "[2/5] Building Release DLL + Node-API addon..."
cmake --build native/build-win --config Release

$dll = "native/build-win/Release/lookout_core.dll"
$addon = "native/build-win/Release/lookout_native.node"
if (-not (Test-Path $dll)) { throw "Missing $dll" }
if (-not (Test-Path $addon)) { throw "Missing $addon" }

Write-Host "[3/5] Inspecting DLL exports..."
dumpbin /EXPORTS $dll | Select-String "lookout_"

Write-Host "[4/5] Copying addon into native/build/lookout_native.node and running tests..."
New-Item -ItemType Directory -Force -Path "native/build" | Out-Null
Copy-Item $addon "native/build/lookout_native.node" -Force
npx tsx src/engine/nativeCppAndContract.test.ts
npx tsx src/engine/stage04NativeIntegration.test.ts
npx tsx src/engine/stage05AsyncAndRouting.test.ts
npx tsx src/engine/stage05ARuntimeAdapter.test.ts

if ($RunRustFfiCheck) {
  Write-Host "[5/5] Verifying default + native-cpp Tauri Rust FFI..."
  cargo check --manifest-path src-tauri/Cargo.toml
  $releaseDir = (Resolve-Path "native/build-win/Release").Path
  $env:LOOKOUT_NATIVE_LIB_DIR = $releaseDir
  $env:PATH = "$releaseDir;$env:PATH"
  cargo check --manifest-path src-tauri/Cargo.toml --features native-cpp
  cargo test --manifest-path src-tauri/Cargo.toml --features native-cpp --lib native_ffi
} else {
  Write-Host "[5/5] Skipped Cargo check (pass -RunRustFfiCheck to run)."
}

Write-Host "Windows verification completed."
