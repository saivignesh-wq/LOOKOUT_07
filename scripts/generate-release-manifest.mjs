#!/usr/bin/env node
/**
 * LOOKOUT Signed Release Manifest Generator (Part 10.6)
 *
 * Usage:
 *   node scripts/generate-release-manifest.mjs \
 *     --version 2.5.0 \
 *     --installer path/to/LOOKOUT_2.5.0_x64-setup.exe \
 *     --signature path/to/LOOKOUT_2.5.0_x64-setup.exe.sig \
 *     --download-url https://releases.yourdomain.com/lookout/2.5.0/LOOKOUT_2.5.0_x64-setup.exe \
 *     --notes-json path/to/release-notes.json \
 *     --out dist/latest.json
 *
 * Never stores or reads private signing keys. Consumes only the public `.sig`
 * artifact emitted by `tauri build` when `TAURI_SIGNING_PRIVATE_KEY` is set in CI.
 */

import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith('--')) {
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) {
        args[key.slice(2)] = true;
      } else {
        args[key.slice(2)] = val;
        i++;
      }
    }
  }
  return args;
}

const args = parseArgs(process.argv);
if (!args.version || !args.installer || !args['download-url'] || !args.out) {
  console.error(
    'Missing required arguments: --version, --installer, --download-url, --out (optional: --signature, --notes-json)'
  );
  process.exit(1);
}

if (!String(args['download-url']).startsWith('https://')) {
  console.error('Error: --download-url must use HTTPS.');
  process.exit(1);
}

const installerBytes = readFileSync(args.installer);
const stat = statSync(args.installer);
const sha256 = createHash('sha256').update(installerBytes).digest('hex');
const signature = args.signature ? readFileSync(args.signature, 'utf8').trim() : '';

let notesMeta = {};
if (args['notes-json']) {
  notesMeta = JSON.parse(readFileSync(args['notes-json'], 'utf8'));
}

const pubDate = new Date().toISOString();
const categories = notesMeta.categories ?? {
  newFeatures: [],
  improvements: [],
  performance: [],
  bugFixes: [],
  security: [],
  compatibility: [],
};

const flatNotes = [
  ...(categories.newFeatures ?? []),
  ...(categories.improvements ?? []),
  ...(categories.performance ?? []),
  ...(categories.bugFixes ?? []),
  ...(categories.security ?? []),
  ...(categories.compatibility ?? []),
];

const manifest = {
  // Standard Tauri 2 updater fields
  version: String(args.version),
  notes: flatNotes.map((n) => `- ${n}`).join('\n'),
  pub_date: pubDate,
  platforms: {
    'windows-x86_64': {
      signature,
      url: String(args['download-url']),
    },
  },
  // Rich LOOKOUT Studio release metadata
  appUpdate: {
    availableVersion: String(args.version),
    releaseDate: pubDate.slice(0, 10),
    title: notesMeta.title ?? `LOOKOUT v${args.version}`,
    description: notesMeta.description ?? '',
    releaseNotes: flatNotes,
    categories,
    requirements: notesMeta.requirements ?? ['Windows 10 / 11 (64-bit)', 'WebView2 Runtime'],
    downloadUrl: String(args['download-url']),
    downloadSizeBytes: stat.size,
    sha256,
    signature,
    restartRequired: true,
  },
  pluginUpdates: Array.isArray(notesMeta.pluginUpdates) ? notesMeta.pluginUpdates : [],
  releaseHistory: Array.isArray(notesMeta.releaseHistory) ? notesMeta.releaseHistory : [],
};

mkdirSync(dirname(String(args.out)), { recursive: true });
writeFileSync(String(args.out), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Generated signed release manifest at ${args.out} (SHA-256: ${sha256})`);
