import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const args = new Set(process.argv.slice(2));
const iconsOnly = args.has('--icons-only');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SRC_EMBLEM = 'public/assets/aistudio/Fierce_Dragon_Productivity_Tools_Emblem_e989746f.png';

const LINUX_ICON_SIZES = [16, 24, 32, 48, 64, 128, 256, 512];
const PWA_ICONS = [
  'public/pwa-192x192.png',
  'public/pwa-512x512.png',
  'public/pwa-maskable-512x512.png',
  'public/apple-touch-icon.png',
];
const ANDROID_MIPMAPS = ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi'];
const ANDROID_SPLASH_DIRS = [
  'drawable',
  'drawable-port-mdpi',
  'drawable-port-hdpi',
  'drawable-port-xhdpi',
  'drawable-port-xxhdpi',
  'drawable-port-xxxhdpi',
  'drawable-land-mdpi',
  'drawable-land-hdpi',
  'drawable-land-xhdpi',
  'drawable-land-xxhdpi',
  'drawable-land-xxxhdpi',
];

function abs(relPath) {
  return path.join(ROOT, relPath);
}

function isValidPng(relPath, minBytes = 100) {
  const full = abs(relPath);
  if (!fs.existsSync(full)) return 'missing';
  const buf = fs.readFileSync(full);
  if (buf.length < Math.max(minBytes, 24)) return `too small (${buf.length} bytes)`;
  if (!buf.subarray(0, 8).equals(PNG_MAGIC)) return 'invalid PNG header';
  return null;
}

function isValidIco(relPath) {
  const full = abs(relPath);
  if (!fs.existsSync(full)) return 'missing';
  const buf = fs.readFileSync(full);
  if (buf.length < 22) return `too small (${buf.length} bytes)`;
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return 'invalid ICO header';
  const count = buf.readUInt16LE(4);
  if (count < 1) return 'ICO contains 0 images';
  return null;
}

function isValidIcns(relPath) {
  const full = abs(relPath);
  if (!fs.existsSync(full)) return 'missing';
  const buf = fs.readFileSync(full);
  if (buf.length < 16) return `too small (${buf.length} bytes)`;
  if (buf.toString('ascii', 0, 4) !== 'icns') return 'invalid ICNS header';
  const declaredLen = buf.readUInt32BE(4);
  if (declaredLen !== buf.length) return `ICNS length mismatch (${declaredLen} vs ${buf.length})`;
  return null;
}

function collectIconIssues() {
  const issues = [];
  const check = (relPath, err) => {
    if (err) issues.push(`${relPath} (${err})`);
  };

  check('build/icon.png', isValidPng('build/icon.png', 1024));
  check('build/icon.ico', isValidIco('build/icon.ico'));
  check('build/icon.icns', isValidIcns('build/icon.icns'));

  for (const size of LINUX_ICON_SIZES) {
    const rel = `build/icons/${size}x${size}.png`;
    check(rel, isValidPng(rel, 100));
  }

  for (const rel of PWA_ICONS) {
    check(rel, isValidPng(rel, 500));
  }

  for (const folder of ANDROID_MIPMAPS) {
    const dir = abs(`android/app/src/main/res/${folder}`);
    if (!fs.existsSync(dir)) continue;
    for (const file of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
      const rel = `android/app/src/main/res/${folder}/${file}`;
      check(rel, isValidPng(rel, 200));
    }
  }

  for (const folder of ANDROID_SPLASH_DIRS) {
    const dir = abs(`android/app/src/main/res/${folder}`);
    if (!fs.existsSync(dir)) continue;
    const rel = `android/app/src/main/res/${folder}/splash.png`;
    check(rel, isValidPng(rel, 500));
  }

  return issues;
}

function fail(step, message) {
  console.error(`\n[PRECHECK FAIL] ${step}: ${message}`);
  process.exit(1);
}

console.log(`=== Dragon DevDesk Build Precheck${iconsOnly ? ' (icons-only)' : ''} ===`);

// 1. Source emblem & required configuration files
const emblemErr = isValidPng(SRC_EMBLEM, 1024);
if (emblemErr) {
  fail('Source Emblem', `${SRC_EMBLEM} is ${emblemErr}. Restore the primary Dragon emblem before building.`);
}

const requiredFiles = [
  'package.json',
  'electron-builder.yml',
  'firebase-applet-config.json',
  'electron/main.cjs',
  'electron/preload.cjs',
];
for (const rel of requiredFiles) {
  if (!fs.existsSync(abs(rel))) {
    fail('Required File', `Missing ${rel}`);
  }
}

let pkgVersion = '';
try {
  const pkg = JSON.parse(fs.readFileSync(abs('package.json'), 'utf8'));
  if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
    fail('package.json', 'Missing valid "version" string.');
  }
  pkgVersion = pkg.version.trim();
} catch (err) {
  fail('package.json', err instanceof Error ? err.message : 'Invalid JSON.');
}

try {
  const fb = JSON.parse(fs.readFileSync(abs('firebase-applet-config.json'), 'utf8'));
  if (!fb.projectId) {
    fail('firebase-applet-config.json', 'Missing "projectId" field.');
  }
} catch (err) {
  fail('firebase-applet-config.json', err instanceof Error ? err.message : 'Invalid JSON.');
}
console.log(`[PASS] Source emblem & required config files (v${pkgVersion})`);

// 2. Icon integrity & auto-generation
let iconIssues = collectIconIssues();
if (iconIssues.length > 0) {
  console.log(`[AUTO-REPAIR] Found ${iconIssues.length} missing/invalid icon asset(s):`);
  for (const item of iconIssues.slice(0, 8)) {
    console.log(`  - ${item}`);
  }
  if (iconIssues.length > 8) {
    console.log(`  ... and ${iconIssues.length - 8} more`);
  }
  console.log('[AUTO-REPAIR] Running scripts/generate-icons.mjs...');
  try {
    execFileSync(process.execPath, [abs('scripts/generate-icons.mjs')], {
      cwd: ROOT,
      stdio: 'inherit',
    });
  } catch (err) {
    fail('Icon Auto-Generation', err instanceof Error ? err.message : 'Failed to generate icons.');
  }

  iconIssues = collectIconIssues();
  if (iconIssues.length > 0) {
    fail('Icon Verification', `Assets still invalid after regeneration: ${iconIssues.join(', ')}`);
  }
  console.log('[PASS] Desktop, PWA, and Android icons auto-generated and verified');
} else {
  console.log('[PASS] Desktop, PWA, and Android icons verified (PNG / ICO / ICNS headers valid)');
}

if (iconsOnly) {
  console.log('=== Precheck complete (icons verified) ===\n');
  process.exit(0);
}

// 3. Version parity across package.json, Android Gradle, and AppUpdaterPlugin.java
const gradlePath = 'android/app/build.gradle';
if (fs.existsSync(abs(gradlePath))) {
  const gradleText = fs.readFileSync(abs(gradlePath), 'utf8');
  const match = gradleText.match(/versionName\s+customVersionName\s*\?:\s*"([^"]+)"/);
  if (!match) {
    fail('Version Sync', `Could not find fallback versionName in ${gradlePath}.`);
  }
  if (match[1] !== pkgVersion) {
    fail(
      'Version Sync',
      `${gradlePath} fallback versionName is "${match[1]}", expected "${pkgVersion}" from package.json.`
    );
  }
}

const updaterJavaPath = 'android/app/src/main/java/com/dragon/devdesk/AppUpdaterPlugin.java';
if (fs.existsSync(abs(updaterJavaPath))) {
  const javaText = fs.readFileSync(abs(updaterJavaPath), 'utf8');
  const match = javaText.match(/info\.versionName\s*!=\s*null\s*\?\s*info\.versionName\s*:\s*"([^"]+)"/);
  if (!match) {
    fail('Version Sync', `Could not find fallback versionName in ${updaterJavaPath}.`);
  }
  if (match[1] !== pkgVersion) {
    fail(
      'Version Sync',
      `${updaterJavaPath} fallback versionName is "${match[1]}", expected "${pkgVersion}" from package.json.`
    );
  }
}
console.log(`[PASS] Version parity confirmed (v${pkgVersion} across package.json & Android)`);

// 4. Electron runtime script syntax checks
for (const rel of ['electron/main.cjs', 'electron/preload.cjs']) {
  try {
    execFileSync(process.execPath, ['--check', abs(rel)], {
      cwd: ROOT,
      stdio: 'inherit',
    });
  } catch {
    fail('Electron Syntax', `Syntax check failed for ${rel}`);
  }
}
console.log('[PASS] Electron script syntax verified (main.cjs & preload.cjs)');

// 5. TypeScript non-emitting type check (cross-platform via node_modules/typescript/bin/tsc)
const tscBin = abs('node_modules/typescript/bin/tsc');
if (!fs.existsSync(tscBin)) {
  fail('TypeScript Check', 'TypeScript compiler not found at node_modules/typescript/bin/tsc. Run npm install first.');
}
try {
  execFileSync(process.execPath, [tscBin, '--noEmit'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
} catch {
  fail('TypeScript Check', 'tsc --noEmit failed. Fix TypeScript errors before building.');
}
console.log('[PASS] TypeScript type check passed (tsc --noEmit)');

console.log('=== All precheck gates passed ===\n');
