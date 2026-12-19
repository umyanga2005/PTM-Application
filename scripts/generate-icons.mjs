import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_EMBLEM = path.join(ROOT, 'public/assets/aistudio/Fierce_Dragon_Productivity_Tools_Emblem_e989746f.png');
const BUILD_DIR = path.join(ROOT, 'build');
const TEMP_DIR = path.join(ROOT, '.tmp-icons');
const BG_NAVY = '#0B1120';

if (!fs.existsSync(SRC_EMBLEM)) {
  throw new Error(`Missing source emblem: ${SRC_EMBLEM}`);
}

fs.mkdirSync(BUILD_DIR, { recursive: true });
fs.mkdirSync(TEMP_DIR, { recursive: true });

function renderSquare(outPath, size, { background = 'none', scalePercent = 88, roundCorners = false } = {}) {
  const inner = Math.max(12, Math.round((size * scalePercent) / 100));
  const args = [
    SRC_EMBLEM,
    '-background',
    background,
    '-resize',
    `${inner}x${inner}`,
    '-gravity',
    'center',
    '-extent',
    `${size}x${size}`,
  ];
  if (roundCorners) {
    const r = Math.round(size * 0.22);
    args.push(
      '(',
      '+clone',
      '-alpha',
      'extract',
      '-draw',
      `fill black polygon 0,0 0,${r} ${r},0 fill white circle ${r},${r} ${r},0`,
      '(',
      '+clone',
      '-flip',
      ')',
      '-compose',
      'Multiply',
      '-composite',
      '(',
      '+clone',
      '-flop',
      ')',
      '-compose',
      'Multiply',
      '-composite',
      ')',
      '-alpha',
      'off',
      '-compose',
      'CopyOpacity',
      '-composite'
    );
  }
  args.push(outPath);
  execFileSync('convert', args, { stdio: 'inherit' });
}

function renderSplash(outPath, width, height) {
  const minDim = Math.min(width, height);
  const logoSize = Math.round(minDim * 0.42);
  execFileSync(
    'convert',
    [
      '-size',
      `${width}x${height}`,
      `xc:${BG_NAVY}`,
      '(',
      SRC_EMBLEM,
      '-resize',
      `${logoSize}x${logoSize}`,
      ')',
      '-gravity',
      'center',
      '-composite',
      outPath,
    ],
    { stdio: 'inherit' }
  );
}

// 1. Desktop Build Icons (/build/icon.png, /build/icons/*.png, icon.ico, icon.icns)
renderSquare(path.join(BUILD_DIR, 'icon.png'), 512, { background: 'none', scalePercent: 92 });

const linuxIconsDir = path.join(BUILD_DIR, 'icons');
fs.mkdirSync(linuxIconsDir, { recursive: true });
for (const s of [16, 24, 32, 48, 64, 128, 256, 512]) {
  renderSquare(path.join(linuxIconsDir, `${s}x${s}.png`), s, { background: 'none', scalePercent: 92 });
}

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoInputs = icoSizes.map((s) => {
  const p = path.join(TEMP_DIR, `ico-${s}.png`);
  renderSquare(p, s, { background: 'none', scalePercent: 92 });
  return p;
});
execFileSync('convert', [...icoInputs, path.join(BUILD_DIR, 'icon.ico')], { stdio: 'inherit' });

// Apple ICNS container ('icns' magic + total length + PNG icon chunks ic07, ic08, ic09, ic10)
const icnsTypes = [
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
];
const icnsChunks = icnsTypes.map(([type, size]) => {
  const pngPath = path.join(TEMP_DIR, `icns-${size}.png`);
  renderSquare(pngPath, size, { background: 'none', scalePercent: 92 });
  const pngBuf = fs.readFileSync(pngPath);
  const chunk = Buffer.alloc(8 + pngBuf.length);
  chunk.write(type, 0, 4, 'ascii');
  chunk.writeUInt32BE(8 + pngBuf.length, 4);
  pngBuf.copy(chunk, 8);
  return chunk;
});
const totalIcnsLen = 8 + icnsChunks.reduce((sum, c) => sum + c.length, 0);
const icnsHeader = Buffer.alloc(8);
icnsHeader.write('icns', 0, 4, 'ascii');
icnsHeader.writeUInt32BE(totalIcnsLen, 4);
fs.writeFileSync(path.join(BUILD_DIR, 'icon.icns'), Buffer.concat([icnsHeader, ...icnsChunks]));

// 2. Web / PWA Icons (/public/)
renderSquare(path.join(ROOT, 'public/pwa-192x192.png'), 192, { background: BG_NAVY, scalePercent: 84 });
renderSquare(path.join(ROOT, 'public/pwa-512x512.png'), 512, { background: BG_NAVY, scalePercent: 84 });
renderSquare(path.join(ROOT, 'public/pwa-maskable-512x512.png'), 512, { background: BG_NAVY, scalePercent: 72 });
renderSquare(path.join(ROOT, 'public/apple-touch-icon.png'), 180, { background: BG_NAVY, scalePercent: 84 });

// 3. Android Launcher Icons (mdpi, hdpi, xhdpi, xxhdpi, xxxhdpi)
const androidDensities = [
  ['mipmap-mdpi', 48, 108],
  ['mipmap-hdpi', 72, 162],
  ['mipmap-xhdpi', 96, 216],
  ['mipmap-xxhdpi', 144, 324],
  ['mipmap-xxxhdpi', 192, 432],
];

for (const [folder, iconSize, fgSize] of androidDensities) {
  const dir = path.join(ROOT, 'android/app/src/main/res', folder);
  if (!fs.existsSync(dir)) continue;
  renderSquare(path.join(dir, 'ic_launcher.png'), iconSize, {
    background: BG_NAVY,
    scalePercent: 82,
    roundCorners: true,
  });
  renderSquare(path.join(dir, 'ic_launcher_round.png'), iconSize, {
    background: BG_NAVY,
    scalePercent: 82,
    roundCorners: true,
  });
  renderSquare(path.join(dir, 'ic_launcher_foreground.png'), fgSize, {
    background: 'none',
    scalePercent: 62,
  });
}

// 4. Android Splash Screens
const splashSpecs = [
  ['drawable', 480, 320],
  ['drawable-port-mdpi', 320, 480],
  ['drawable-port-hdpi', 480, 800],
  ['drawable-port-xhdpi', 720, 1280],
  ['drawable-port-xxhdpi', 960, 1600],
  ['drawable-port-xxxhdpi', 1280, 1920],
  ['drawable-land-mdpi', 480, 320],
  ['drawable-land-hdpi', 800, 480],
  ['drawable-land-xhdpi', 1280, 720],
  ['drawable-land-xxhdpi', 1600, 960],
  ['drawable-land-xxxhdpi', 1920, 1280],
];

for (const [folder, w, h] of splashSpecs) {
  const dir = path.join(ROOT, 'android/app/src/main/res', folder);
  if (!fs.existsSync(dir)) continue;
  renderSplash(path.join(dir, 'splash.png'), w, h);
}

fs.rmSync(TEMP_DIR, { recursive: true, force: true });
console.log('Generated desktop, PWA, and Android icons & splashes successfully.');
