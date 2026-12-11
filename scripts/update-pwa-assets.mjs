#!/usr/bin/env node
/**
 * Automated PWA asset manifest & version hash synchronizer.
 *
 * Scans game HTML/CSS/JS/media files, computes deterministic SHA-256 hashes,
 * writes ./pwa-version.json, and updates the embedded manifest block inside ./sw.js.
 *
 * Run via: npm run pwa:sync  (also executed automatically by npm run build)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const swPath = path.join(rootDir, 'sw.js');
const versionJsonPath = path.join(rootDir, 'pwa-version.json');

const APP_ID = 'elsen-starlight-raising';
const CACHE_PREFIX = 'elsen-starlight-cache-';

// Non-game or dev-only root files that must NOT be precached
const EXCLUDED_ROOT_FILES = new Set([
  'sw.js',
  'pwa-version.json',
  'server.mjs',
  'package.json',
  'package-lock.json',
  'metadata.json',
  'README.md',
  'AI_DEV_GUIDE.md',
]);

// Core media precached atomically during SW install so Title, Training UI, and daily BGM work immediately offline
const CORE_MEDIA_FILES = new Set([
  'assets/title_screen.webp',
  'assets/elsen_training_ui_bg_v2.webp',
  'assets/ui_button_v2.webp',
  'assets/ui_dialogue_v2.webp',
  'assets/ui_nameplate_v2.webp',
  'assets/starlight_daily_splendid.ogg',
]);

const ALLOWED_ROOT_EXTS = new Set(['.html', '.css', '.js', '.webmanifest']);
const ALLOWED_ASSET_EXTS = new Set(['.webp', '.png', '.jpg', '.jpeg', '.svg', '.ogg', '.mp3', '.wav', '.ico']);

function sha256Short(filePath) {
  const data = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(data).digest('hex').slice(0, 10);
}

function walkAssets(dirRel) {
  const absDir = path.join(rootDir, dirRel);
  if (!fs.existsSync(absDir)) return [];
  const results = [];
  const entries = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const rel = path.posix.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkAssets(rel));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (ALLOWED_ASSET_EXTS.has(ext)) {
        results.push(rel);
      }
    }
  }
  return results;
}

function collectFiles() {
  const core = {};
  const media = {};
  const warmMedia = [];

  const rootEntries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of rootEntries) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.')) continue;
    if (EXCLUDED_ROOT_FILES.has(entry.name)) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!ALLOWED_ROOT_EXTS.has(ext)) continue;
    const relKey = './' + entry.name;
    core[relKey] = sha256Short(path.join(rootDir, entry.name));
  }

  const assetFiles = walkAssets('assets');
  for (const rel of assetFiles) {
    const absPath = path.join(rootDir, rel);
    const relKey = './' + rel;
    const hash = sha256Short(absPath);
    const isIcon = rel.startsWith('assets/icons/');
    if (isIcon || CORE_MEDIA_FILES.has(rel)) {
      core[relKey] = hash;
    } else {
      media[relKey] = hash;
      const ext = path.extname(rel).toLowerCase();
      // Prioritize compact webp/ogg assets for automatic background warm-up; large png portraits cache on demand or when plenty of quota exists
      if (ext === '.webp' || ext === '.ogg' || ext === '.mp3') {
        warmMedia.push(relKey);
      }
    }
  }

  const masterHasher = crypto.createHash('sha256');
  masterHasher.update(APP_ID + '\n');
  for (const [k, v] of Object.entries(core)) masterHasher.update(`core:${k}=${v}\n`);
  for (const [k, v] of Object.entries(media)) masterHasher.update(`media:${k}=${v}\n`);
  const version = 'v1-' + masterHasher.digest('hex').slice(0, 12);

  return {
    appId: APP_ID,
    cachePrefix: CACHE_PREFIX,
    version,
    core,
    media,
    warmMedia,
  };
}

function sync() {
  const manifest = collectFiles();
  const jsonOutput = JSON.stringify(manifest, null, 2) + '\n';
  fs.writeFileSync(versionJsonPath, jsonOutput, 'utf8');

  if (fs.existsSync(swPath)) {
    const swText = fs.readFileSync(swPath, 'utf8');
    const startMarker = '// __PWA_MANIFEST_START__';
    const endMarker = '// __PWA_MANIFEST_END__';
    const startIdx = swText.indexOf(startMarker);
    const endIdx = swText.indexOf(endMarker);
    if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
      throw new Error('Could not find __PWA_MANIFEST_START__ / __PWA_MANIFEST_END__ markers in sw.js');
    }
    const injected = `${startMarker}\nconst PWA_MANIFEST = ${JSON.stringify(manifest, null, 2)};\n${endMarker}`;
    const updatedSw = swText.slice(0, startIdx) + injected + swText.slice(endIdx + endMarker.length);
    fs.writeFileSync(swPath, updatedSw, 'utf8');
  }

  const coreCount = Object.keys(manifest.core).length;
  const mediaCount = Object.keys(manifest.media).length;
  console.log(`[pwa:sync] version=${manifest.version} core=${coreCount} media=${mediaCount} warm=${manifest.warmMedia.length}`);
}

sync();
