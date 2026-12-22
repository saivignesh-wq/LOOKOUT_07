# LOOKOUT Signed Desktop Update & Release Workflow

This document explains how to configure, sign, publish, and verify production Windows desktop updates for **LOOKOUT** using the integrated **Tauri 2 Updater (`tauri-plugin-updater`)** and **Process Relaunch (`tauri-plugin-process`)** plugins.

## 1. One-Time Signing Keypair Generation (Keep Private Key Offline / in CI Secrets)

Generate a Tauri Ed25519 / Minisign keypair on a secure build workstation:

```bash
npx @tauri-apps/cli signer generate -w ~/.tauri/lookout.key
```

- **Never commit** `~/.tauri/lookout.key` or its password to this repository.
- Store the private key content in your CI/CD secret store as `TAURI_SIGNING_PRIVATE_KEY` (and optional `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`).
- Copy the generated **public key** into `src-tauri/tauri.conf.json` under `plugins.updater.pubkey`.

## 2. Configure Your HTTPS Release Endpoint

In `src-tauri/tauri.conf.json`, set `plugins.updater.endpoints` to your HTTPS release hosting URL:

```json
"plugins": {
  "updater": {
    "pubkey": "<YOUR_GENERATED_PUBLIC_KEY>",
    "endpoints": [
      "https://releases.yourdomain.com/lookout/latest.json"
    ],
    "windows": {
      "installMode": "passive"
    }
  }
}
```

> Security rule: LOOKOUT enforces HTTPS-only update endpoints and automatically blocks `http://`, `localhost`, `.local`, loopback, and private RFC1918 IP addresses in both Rust (`src-tauri/src/updater.rs`) and TypeScript (`src/engine/updateManager.ts`).

## 3. Publishing a New Release

1. **Bump Version**: Update version numbers consistently across:
   - `package.json`
   - `src-tauri/Cargo.toml`
   - `src-tauri/tauri.conf.json`
   - `LOOKOUT_APP_VERSION` in `src/engine/projectManager.ts`
2. **Build Frontend & Signed Windows Installer** (on Windows with Rust + Cargo installed):
   ```bash
   npm run build
   TAURI_SIGNING_PRIVATE_KEY="<from-ci-secret>" npx @tauri-apps/cli build
   ```
   With `bundle.createUpdaterArtifacts: true` enabled in `src-tauri/tauri.conf.json`, Tauri produces:
   - `src-tauri/target/release/bundle/nsis/LOOKOUT_<ver>_x64-setup.exe`
   - `src-tauri/target/release/bundle/nsis/LOOKOUT_<ver>_x64-setup.exe.sig`
3. **Generate Categorized Release Manifest (`latest.json`)**:
   ```bash
   node scripts/generate-release-manifest.mjs \
     --version 2.5.0 \
     --installer src-tauri/target/release/bundle/nsis/LOOKOUT_2.5.0_x64-setup.exe \
     --signature src-tauri/target/release/bundle/nsis/LOOKOUT_2.5.0_x64-setup.exe.sig \
     --download-url https://releases.yourdomain.com/lookout/2.5.0/LOOKOUT_2.5.0_x64-setup.exe \
     --notes-json release-notes.json \
     --out dist/latest.json
   ```
4. **Upload Artifacts**: Upload the `.exe` installer and `latest.json` to your HTTPS CDN / release bucket.
5. **End-to-End Verification Checklist (Required on Windows)**:
   - Install version `N` on Windows 10/11.
   - Publish signed test release `N+1` to a staging HTTPS endpoint.
   - Open **Updates** in LOOKOUT, inspect categorized release notes, verify live download progress bar, Ed25519 signature verification, passive installer staging, unsaved-project save prompt, and automatic relaunch into version `N+1`.
   - Verify corrupted signature / tampered binary is rejected before installation.
   - Confirm existing `.lookoutproj.json` files and autosaved projects open intact after update.
