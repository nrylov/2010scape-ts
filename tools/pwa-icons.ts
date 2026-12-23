/**
 * The app icon (PWA manifest, apple-touch-icon, favicon): an original compass rose drawn from the few shapes below, rasterised at build
 * time so no image (and no game artwork) is committed. SVG and PNG come from the same geometry. Used by vite.config.ts.
 */
import { deflateSync, crc32 } from 'node:zlib';
import type { Plugin } from 'vite';

type Shape = { fill: string; poly: [number, number][] } | { fill: string; r: number };
const SIZE = 512, C = SIZE / 2, BG = '#2f281e', GOLD = '#ff981f', PARCH = '#e8d9b0', DARK = '#1c150c';

/** Four-point star with the tips at distance `long` and the waists at `waist`, rotated by `turn` degrees. */
const star = (long: number, waist: number, turn: number): [number, number][] => Array.from({ length: 8 }, (_, i) => {
  const a = (i * 45 + turn) * Math.PI / 180, r = i % 2 ? waist : long;
  return [C + r * Math.sin(a), C - r * Math.cos(a)] as [number, number];
});
/** Painted in order; everything stays within radius 200 of the centre, inside the maskable safe zone (radius 0.4 * 512). */
const SHAPES: Shape[] = [
  { fill: GOLD, r: 180 }, { fill: DARK, r: 156 },
  { fill: PARCH, poly: star(142, 34, 45) },
  { fill: GOLD, poly: star(200, 46, 0) },
  { fill: DARK, r: 34 }, { fill: PARCH, r: 18 },
];

/** `square`: opaque full-bleed background (maskable, apple-touch-icon); else rounded with transparent corners. */
export function iconSvg(square = false): string {
  const body = SHAPES.map(s => 'r' in s ? `<circle cx="${C}" cy="${C}" r="${s.r}" fill="${s.fill}"/>` : `<polygon points="${s.poly.map(p => p.map(n => +n.toFixed(2)).join(',')).join(' ')}" fill="${s.fill}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}"><rect width="${SIZE}" height="${SIZE}" rx="${square ? 0 : 96}" fill="${BG}"/>${body}</svg>`;
}

function inside(s: Shape, x: number, y: number): boolean {
  if ('r' in s) return (x - C) ** 2 + (y - C) ** 2 <= s.r * s.r;
  let hit = false;
  for (let i = 0, j = s.poly.length - 1; i < s.poly.length; j = i++) {
    const [ax, ay] = s.poly[i], [bx, by] = s.poly[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}
const rounded = (x: number, y: number, r: number) => { const dx = Math.max(r - x, 0, x - (SIZE - r)), dy = Math.max(r - y, 0, y - (SIZE - r)); return dx * dx + dy * dy <= r * r; };
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
/** RGBA PNG of the icon at `px` pixels, 3x3 supersampled. */
export function iconPng(px: number, square = false): Buffer {
  const N = 3, raw = Buffer.alloc(px * (px * 4 + 1)), colours = SHAPES.map(s => rgb(s.fill)), bg = rgb(BG);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < N; sy++) for (let sx = 0; sx < N; sx++) {
      const u = (x + (sx + 0.5) / N) * SIZE / px, v = (y + (sy + 0.5) / N) * SIZE / px;
      if (!square && !rounded(u, v, 96)) continue;
      let c = bg; for (let i = 0; i < SHAPES.length; i++) if (inside(SHAPES[i], u, v)) c = colours[i];
      r += c[0]; g += c[1]; b += c[2]; a++;
    }
    if (a) raw.set([r / a, g / a, b / a, a * 255 / (N * N)].map(Math.round), y * (px * 4 + 1) + 1 + x * 4);
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(px, 0); head.writeUInt32BE(px, 4); head[8] = 8; head[9] = 6; // 8 bit RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array())]);
}

/** Served path (without the leading slash) -> content. public/manifest.webmanifest and index.html name these. */
export const ICON_FILES: Record<string, () => Buffer | string> = {
  'icons/icon.svg': () => iconSvg(),
  'icons/icon-192.png': () => iconPng(192),
  'icons/icon-512.png': () => iconPng(512),
  'icons/maskable-192.png': () => iconPng(192, true),
  'icons/maskable-512.png': () => iconPng(512, true),
  'apple-touch-icon.png': () => iconPng(180, true),
};

/** Emits the icons into dist/ (which `vite preview` and the official proxy serve) and serves them from the dev server. */
export function pwaIcons(): Plugin {
  return {
    name: 'pwa-icons',
    generateBundle() { for (const [fileName, make] of Object.entries(ICON_FILES)) this.emitFile({ type: 'asset', fileName, source: make() }); },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = (req.url ?? '').split('?')[0].slice(1);
        if (!Object.hasOwn(ICON_FILES, name)) return next();
        res.setHeader('content-type', name.endsWith('.svg') ? 'image/svg+xml' : 'image/png'); res.setHeader('cache-control', 'no-cache'); res.end(ICON_FILES[name]());
      });
    },
  };
}
