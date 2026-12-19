import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

const ROOT = process.cwd();
const SRC_EMBLEM = path.join(
  ROOT,
  'public',
  'assets',
  'aistudio',
  'Fierce_Dragon_Productivity_Tools_Emblem_e989746f.png'
);
const BUILD_DIR = path.join(ROOT, 'build');
const BG_NAVY = { r: 0x0b, g: 0x11, b: 0x20, a: 255 };

if (!fs.existsSync(SRC_EMBLEM)) {
  throw new Error(`Missing source emblem: ${SRC_EMBLEM}`);
}

const sourcePng = PNG.sync.read(fs.readFileSync(SRC_EMBLEM));

/**
 * Resize an RGBA buffer using area-weighted box averaging for crisp downscaling
 * and bilinear interpolation when upscaling.
 */
function resizeRgba(src, srcW, srcH, dstW, dstH) {
  const dst = Buffer.alloc(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  if (scaleX >= 1 && scaleY >= 1) {
    // Area-weighted downsampling in premultiplied alpha space to avoid dark halos.
    for (let y = 0; y < dstH; y++) {
      const sy0 = y * scaleY;
      const sy1 = Math.min(srcH, (y + 1) * scaleY);
      const yStart = Math.floor(sy0);
      const yEnd = Math.min(srcH - 1, Math.ceil(sy1) - 1);

      for (let x = 0; x < dstW; x++) {
        const sx0 = x * scaleX;
        const sx1 = Math.min(srcW, (x + 1) * scaleX);
        const xStart = Math.floor(sx0);
        const xEnd = Math.min(srcW - 1, Math.ceil(sx1) - 1);

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let aSum = 0;
        let wSum = 0;

        for (let sy = yStart; sy <= yEnd; sy++) {
          const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
          if (wy <= 0) continue;
          const rowOff = sy * srcW * 4;
          for (let sx = xStart; sx <= xEnd; sx++) {
            const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
            if (wx <= 0) continue;
            const w = wx * wy;
            const idx = rowOff + sx * 4;
            const alpha = src[idx + 3] / 255;
            rSum += src[idx] * alpha * w;
            gSum += src[idx + 1] * alpha * w;
            bSum += src[idx + 2] * alpha * w;
            aSum += alpha * w;
            wSum += w;
          }
        }

        const outIdx = (y * dstW + x) * 4;
        if (aSum > 0 && wSum > 0) {
          const outA = Math.min(1, Math.max(0, aSum / wSum));
          dst[outIdx] = Math.min(255, Math.round(rSum / aSum));
          dst[outIdx + 1] = Math.min(255, Math.round(gSum / aSum));
          dst[outIdx + 2] = Math.min(255, Math.round(bSum / aSum));
          dst[outIdx + 3] = Math.min(255, Math.round(outA * 255));
        }
      }
    }
    return dst;
  }

  // Bilinear fallback for upscaling.
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const a00 = src[i00 + 3] / 255;
      const a10 = src[i10 + 3] / 255;
      const a01 = src[i01 + 3] / 255;
      const a11 = src[i11 + 3] / 255;
      const a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;

      const outIdx = (y * dstW + x) * 4;
      if (a > 0) {
        dst[outIdx] = Math.round(
          (src[i00] * a00 * w00 + src[i10] * a10 * w10 + src[i01] * a01 * w01 + src[i11] * a11 * w11) / a
        );
        dst[outIdx + 1] = Math.round(
          (src[i00 + 1] * a00 * w00 +
            src[i10 + 1] * a10 * w10 +
            src[i01 + 1] * a01 * w01 +
            src[i11 + 1] * a11 * w11) /
            a
        );
        dst[outIdx + 2] = Math.round(
          (src[i00 + 2] * a00 * w00 +
            src[i10 + 2] * a10 * w10 +
            src[i01 + 2] * a01 * w01 +
            src[i11 + 2] * a11 * w11) /
            a
        );
        dst[outIdx + 3] = Math.min(255, Math.round(a * 255));
      }
    }
  }
  return dst;
}

function createCanvas(width, height, bgColor = null) {
  const data = Buffer.alloc(width * height * 4);
  if (bgColor) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = bgColor.r;
      data[i + 1] = bgColor.g;
      data[i + 2] = bgColor.b;
      data[i + 3] = bgColor.a;
    }
  }
  return { width, height, data };
}

function compositeCentered(canvas, sprite, spriteW, spriteH) {
  const offsetX = Math.floor((canvas.width - spriteW) / 2);
  const offsetY = Math.floor((canvas.height - spriteH) / 2);

  for (let y = 0; y < spriteH; y++) {
    const dy = offsetY + y;
    if (dy < 0 || dy >= canvas.height) continue;
    for (let x = 0; x < spriteW; x++) {
      const dx = offsetX + x;
      if (dx < 0 || dx >= canvas.width) continue;

      const sIdx = (y * spriteW + x) * 4;
      const dIdx = (dy * canvas.width + dx) * 4;
      const sa = sprite[sIdx + 3] / 255;
      if (sa <= 0) continue;

      const da = canvas.data[dIdx + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;

      canvas.data[dIdx] = Math.round(
        (sprite[sIdx] * sa + canvas.data[dIdx] * da * (1 - sa)) / outA
      );
      canvas.data[dIdx + 1] = Math.round(
        (sprite[sIdx + 1] * sa + canvas.data[dIdx + 1] * da * (1 - sa)) / outA
      );
      canvas.data[dIdx + 2] = Math.round(
        (sprite[sIdx + 2] * sa + canvas.data[dIdx + 2] * da * (1 - sa)) / outA
      );
      canvas.data[dIdx + 3] = Math.round(outA * 255);
    }
  }
}

function applyRoundedCornerMask(canvas, radiusRatio = 0.22) {
  const { width: w, height: h, data } = canvas;
  const r = Math.min(w, h) * radiusRatio;

  for (let y = 0; y < h; y++) {
    const dy = y + 0.5 < r ? r - (y + 0.5) : y + 0.5 > h - r ? y + 0.5 - (h - r) : 0;
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 < r ? r - (x + 0.5) : x + 0.5 > w - r ? x + 0.5 - (w - r) : 0;
      if (dx === 0 && dy === 0) continue;
      const dist = Math.hypot(dx, dy);
      const coverage = Math.min(1, Math.max(0, r + 0.5 - dist));
      if (coverage < 1) {
        const idx = (y * w + x) * 4;
        data[idx + 3] = Math.round(data[idx + 3] * coverage);
      }
    }
  }
}

function encodePng(canvas) {
  const png = new PNG({ width: canvas.width, height: canvas.height });
  canvas.data.copy(png.data);
  return PNG.sync.write(png, { colorType: 6 });
}

function renderSquareCanvas(size, { background = null, scalePercent = 88, roundCorners = false } = {}) {
  const innerMax = Math.max(12, Math.round((size * scalePercent) / 100));
  const aspect = sourcePng.width / sourcePng.height;
  const spriteW = aspect >= 1 ? innerMax : Math.max(1, Math.round(innerMax * aspect));
  const spriteH = aspect >= 1 ? Math.max(1, Math.round(innerMax / aspect)) : innerMax;

  const sprite = resizeRgba(sourcePng.data, sourcePng.width, sourcePng.height, spriteW, spriteH);
  const canvas = createCanvas(size, size, background);
  compositeCentered(canvas, sprite, spriteW, spriteH);
  if (roundCorners) {
    applyRoundedCornerMask(canvas, 0.22);
  }
  return canvas;
}

function renderSquareFile(outPath, size, opts) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const canvas = renderSquareCanvas(size, opts);
  const buf = encodePng(canvas);
  fs.writeFileSync(outPath, buf);
  return { canvas, buf };
}

function renderSplashFile(outPath, width, height) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const logoMax = Math.round(Math.min(width, height) * 0.42);
  const aspect = sourcePng.width / sourcePng.height;
  const spriteW = aspect >= 1 ? logoMax : Math.max(1, Math.round(logoMax * aspect));
  const spriteH = aspect >= 1 ? Math.max(1, Math.round(logoMax / aspect)) : logoMax;

  const sprite = resizeRgba(sourcePng.data, sourcePng.width, sourcePng.height, spriteW, spriteH);
  const canvas = createCanvas(width, height, BG_NAVY);
  compositeCentered(canvas, sprite, spriteW, spriteH);
  fs.writeFileSync(outPath, encodePng(canvas));
}

/**
 * Encode a 32-bit BGRA DIB entry compatible with Windows ICO / NSIS / rcedit.
 */
function encodeIcoDibEntry(canvas) {
  const { width: w, height: h, data } = canvas;
  const headerSize = 40;
  const xorSize = w * h * 4;
  const andRowBytes = Math.ceil(w / 32) * 4;
  const andSize = andRowBytes * h;
  const buf = Buffer.alloc(headerSize + xorSize + andSize);

  buf.writeUInt32LE(headerSize, 0);
  buf.writeInt32LE(w, 4);
  buf.writeInt32LE(h * 2, 8); // combined XOR + AND mask height
  buf.writeUInt16LE(1, 12); // planes
  buf.writeUInt16LE(32, 14); // bit count
  buf.writeUInt32LE(0, 16); // BI_RGB uncompressed
  buf.writeUInt32LE(xorSize + andSize, 20);

  let xorOffset = headerSize;
  const andStart = headerSize + xorSize;

  for (let y = h - 1; y >= 0; y--) {
    const destRow = h - 1 - y;
    for (let x = 0; x < w; x++) {
      const sIdx = (y * w + x) * 4;
      const a = data[sIdx + 3];
      buf[xorOffset++] = data[sIdx + 2]; // B
      buf[xorOffset++] = data[sIdx + 1]; // G
      buf[xorOffset++] = data[sIdx]; // R
      buf[xorOffset++] = a; // A

      if (a < 16) {
        const bytePos = andStart + destRow * andRowBytes + (x >> 3);
        buf[bytePos] |= 0x80 >> (x & 7);
      }
    }
  }
  return buf;
}

function buildIcoFile(outPath, entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let dataOffset = 6 + count * 16;

  for (const { size, payload } of entries) {
    const dir = Buffer.alloc(16);
    dir.writeUInt8(size >= 256 ? 0 : size, 0);
    dir.writeUInt8(size >= 256 ? 0 : size, 1);
    dir.writeUInt8(0, 2); // palette count
    dir.writeUInt8(0, 3); // reserved
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(payload.length, 8);
    dir.writeUInt32LE(dataOffset, 12);
    dirEntries.push(dir);
    dataOffset += payload.length;
  }

  fs.writeFileSync(outPath, Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.payload)]));
}

function buildIcnsFile(outPath, specs) {
  const chunks = specs.map(({ type, pngBuf }) => {
    const chunk = Buffer.alloc(8 + pngBuf.length);
    chunk.write(type, 0, 4, 'ascii');
    chunk.writeUInt32BE(chunk.length, 4);
    pngBuf.copy(chunk, 8);
    return chunk;
  });
  const totalLen = 8 + chunks.reduce((sum, c) => sum + c.length, 0);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(totalLen, 4);
  fs.writeFileSync(outPath, Buffer.concat([header, ...chunks]));
}

// 1. Desktop build icons (/build/icon.png, /build/icons/*.png, /build/icon.ico, /build/icon.icns)
fs.mkdirSync(BUILD_DIR, { recursive: true });
renderSquareFile(path.join(BUILD_DIR, 'icon.png'), 512, { background: null, scalePercent: 92 });

const linuxIconsDir = path.join(BUILD_DIR, 'icons');
fs.mkdirSync(linuxIconsDir, { recursive: true });
for (const s of [16, 24, 32, 48, 64, 128, 256, 512]) {
  renderSquareFile(path.join(linuxIconsDir, `${s}x${s}.png`), s, { background: null, scalePercent: 92 });
}

// Windows ICO: DIB/BMP for <= 128px (maximum NSIS/rcedit compatibility) and PNG for 256px.
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoEntries = icoSizes.map((size) => {
  const canvas = renderSquareCanvas(size, { background: null, scalePercent: 92 });
  const payload = size >= 256 ? encodePng(canvas) : encodeIcoDibEntry(canvas);
  return { size, payload };
});
buildIcoFile(path.join(BUILD_DIR, 'icon.ico'), icoEntries);

// Apple ICNS container with PNG icon chunks (ic07..ic10).
const icnsSpecs = [
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
].map(([type, size]) => ({
  type,
  pngBuf: encodePng(renderSquareCanvas(size, { background: null, scalePercent: 92 })),
}));
buildIcnsFile(path.join(BUILD_DIR, 'icon.icns'), icnsSpecs);

// 2. Web / PWA icons (/public/)
renderSquareFile(path.join(ROOT, 'public', 'pwa-192x192.png'), 192, {
  background: BG_NAVY,
  scalePercent: 84,
});
renderSquareFile(path.join(ROOT, 'public', 'pwa-512x512.png'), 512, {
  background: BG_NAVY,
  scalePercent: 84,
});
renderSquareFile(path.join(ROOT, 'public', 'pwa-maskable-512x512.png'), 512, {
  background: BG_NAVY,
  scalePercent: 72,
});
renderSquareFile(path.join(ROOT, 'public', 'apple-touch-icon.png'), 180, {
  background: BG_NAVY,
  scalePercent: 84,
});

// 3. Android launcher icons (only for existing mipmap folders)
const androidDensities = [
  ['mipmap-mdpi', 48, 108],
  ['mipmap-hdpi', 72, 162],
  ['mipmap-xhdpi', 96, 216],
  ['mipmap-xxhdpi', 144, 324],
  ['mipmap-xxxhdpi', 192, 432],
];

for (const [folder, iconSize, fgSize] of androidDensities) {
  const dir = path.join(ROOT, 'android', 'app', 'src', 'main', 'res', folder);
  if (!fs.existsSync(dir)) continue;
  renderSquareFile(path.join(dir, 'ic_launcher.png'), iconSize, {
    background: BG_NAVY,
    scalePercent: 82,
    roundCorners: true,
  });
  renderSquareFile(path.join(dir, 'ic_launcher_round.png'), iconSize, {
    background: BG_NAVY,
    scalePercent: 82,
    roundCorners: true,
  });
  renderSquareFile(path.join(dir, 'ic_launcher_foreground.png'), fgSize, {
    background: null,
    scalePercent: 62,
  });
}

// 4. Android splash screens (only for existing drawable folders)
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
  const dir = path.join(ROOT, 'android', 'app', 'src', 'main', 'res', folder);
  if (!fs.existsSync(dir)) continue;
  renderSplashFile(path.join(dir, 'splash.png'), w, h);
}

console.log('Generated desktop, PWA, and Android icons & splashes successfully (pure Node.js).');
