/** In-game ours-vs-original comparison at the same tiles. usage: bun tests/loc-compare.ts [ref|ours|diff|all]
 *  Env PLACES="name:x:y;..." (default courtyard + Varrock square). Outputs local/{ref,ours}/lc-<name>.png and local/diff/lc-<name>.png
 *  (ref | ours | abs-diff) plus mean absolute RGB difference of the 3D view region. Both at 1024x768 resizable, same camera defaults. */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
const OURS = process.env.OURS_URL ?? 'http://127.0.0.1:59331/?mode=resizable&debug';
const REF = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
const PLACES = (process.env.PLACES ?? 'courtyard:3222:3218;varrock:3212:3428;lumby-npcs:3231:3215').split(';').map(s => s.split(':'));
const mode = process.argv[2] ?? 'all', [W, H] = (process.env.SIZE ?? '1024x768').split('x').map(Number), CX = W / 2, CY = H / 2;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
for (const d of ['ours', 'ref', 'diff']) mkdirSync(`local/${d}`, { recursive: true });
const file = (d: string, n: string) => `local/${d}/lc-${n}${process.env.SIZE ? '-' + process.env.SIZE : ''}.png`;
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
async function tele(p: Page, x: string, y: string) {
  await p.keyboard.press('Backquote'); await sleep(600); await p.keyboard.type(`tele ${x} ${y}`); await p.keyboard.press('Enter'); await sleep(500);
  await p.keyboard.press('Backquote'); await sleep(5000);
}
if (mode === 'all' || mode === 'ref') {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  await p.goto(REF); await sleep(22000);
  await p.mouse.click(CX, CY + 33); await sleep(3500); await p.mouse.click(CX - 51, CY + 39); await sleep(8000);
  await p.mouse.click(CX, CY + 55); await p.keyboard.type('lcref' + Math.floor(Math.random() * 1e4), { delay: 80 });
  await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await p.keyboard.press('Enter'); await sleep(10000);
  await p.mouse.click(CX - 60, CY + 210); await sleep(12000);
  for (const [n, x, y] of PLACES) { await tele(p, x, y); await p.screenshot({ path: file('ref', n) }); }
  await p.close();
}
if (mode === 'all' || mode === 'ours') {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  p.on('pageerror', e => console.log('pageerror', String(e).slice(0, 160)));
  await p.goto(OURS); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 }); await sleep(1500);
  await p.mouse.click(CX, CY + 54); await p.keyboard.type('lcours' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(CX, CY + 149);
  await p.waitForFunction(() => (window as any).__login.session.state === 7, null, { timeout: 30000 }); await sleep(2500);
  await p.mouse.click(CX - 62, CY + 209);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 }); await sleep(6000);
  for (const [n, x, y] of PLACES) { await tele(p, x, y); await p.screenshot({ path: file('ours', n) }); }
  await p.close();
}
function png(f: string) {
  const buf = readFileSync(f); let o = 8, w = 0, h = 0, ct = 0; const idat: Buffer[] = [];
  while (o < buf.length) { const len = buf.readUInt32BE(o), t = buf.toString('ascii', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len); if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } else if (t === 'IDAT') idat.push(d); o += 12 + len; }
  const bpp = ct === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) { const f = raw[y * (stride + 1)], s = y * (stride + 1) + 1; for (let x = 0; x < stride; x++) { const a = x >= bpp ? out[y * stride + x - bpp] : 0, bb = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0; const pp = a + bb - c, pa = Math.abs(pp - a), pb = Math.abs(pp - bb), pc = Math.abs(pp - c); out[y * stride + x] = (raw[s + x] + (f === 0 ? 0 : f === 1 ? a : f === 2 ? bb : f === 3 ? (a + bb) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? bb : c)) & 255; } }
  return { w, h, bpp, data: out };
}
/** Ground-only crops (x0, y0, x1, y1 of the 1024x768 capture) chosen free of actors/locs/UI in both captures; mode `ground` prints per crop
 *  mean RGB, HSV saturation, luminance mean/std, local contrast (RMS of luminance minus its 5x5 box blur) and the luminance spectrum
 *  (Hann-windowed 64x64 FFT: power-weighted mean radial frequency in cycles/px, share of power above 0.2 cycles/px), ref vs ours. */
const GROUND: Record<string, [string, number, number, number, number][]> = {
  courtyard: [['path', 330, 470, 630, 640], ['grass', 640, 560, 820, 700]],
  lumbgrass: [['path', 150, 570, 440, 670], ['grass', 40, 370, 200, 470], ['pathshadow', 120, 470, 330, 560]],
  varrock: [['paving', 30, 420, 260, 600], ['paving2', 620, 470, 815, 600]],
  droad: [['road', 420, 390, 580, 600], ['grass', 120, 440, 240, 560]],
};
function groundStats(img: ReturnType<typeof png>, [x0, y0, x1, y1]: number[]) {
  const w = x1 - x0, h = y1 - y0, L = new Float64Array(w * h); let r = 0, g = 0, bl = 0, sat = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y0 + y) * img.w + x0 + x) * img.bpp, R = img.data[i], G = img.data[i + 1], B = img.data[i + 2];
    r += R; g += G; bl += B; const mx = Math.max(R, G, B), mn = Math.min(R, G, B); sat += mx ? (mx - mn) / mx : 0;
    L[y * w + x] = 0.299 * R + 0.587 * G + 0.114 * B;
  }
  const n = w * h; let lm = 0; for (const v of L) lm += v; lm /= n; let lv = 0; for (const v of L) lv += (v - lm) ** 2;
  let lc = 0, lcn = 0;
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { let s = 0; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) s += L[(y + j) * w + x + i]; lc += (L[y * w + x] - s / 25) ** 2; lcn++; }
  // spectrum: average over the 64x64 tiles of the crop
  const N = 64; let pw = 0, pf = 0, ph = 0;
  for (let ty = 0; ty + N <= h; ty += N) for (let tx = 0; tx + N <= w; tx += N) {
    const re = new Float64Array(N * N), im = new Float64Array(N * N); let m = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) m += L[(ty + y) * w + tx + x]; m /= N * N;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) re[y * N + x] = (L[(ty + y) * w + tx + x] - m) * (0.5 - 0.5 * Math.cos(2 * Math.PI * x / (N - 1))) * (0.5 - 0.5 * Math.cos(2 * Math.PI * y / (N - 1)));
    const dft = (get: (k: number) => number, set: (k: number, a: number, b: number) => void, getI: (k: number) => number) => { // naive 1-D DFT of one row/column
      const ar = new Float64Array(N), ai = new Float64Array(N);
      for (let k = 0; k < N; k++) { let sr = 0, si = 0; for (let t = 0; t < N; t++) { const a = -2 * Math.PI * k * t / N, c = Math.cos(a), s = Math.sin(a); sr += get(t) * c - getI(t) * s; si += get(t) * s + getI(t) * c; } ar[k] = sr; ai[k] = si; }
      for (let k = 0; k < N; k++) set(k, ar[k], ai[k]);
    };
    for (let y = 0; y < N; y++) dft(t => re[y * N + t], (k, a, c) => { re[y * N + k] = a; im[y * N + k] = c; }, t => im[y * N + t]);
    for (let x = 0; x < N; x++) dft(t => re[t * N + x], (k, a, c) => { re[k * N + x] = a; im[k * N + x] = c; }, t => im[t * N + x]);
    for (let v = 0; v < N; v++) for (let u = 0; u < N; u++) {
      if (!u && !v) continue;
      const fu = (u <= N / 2 ? u : u - N) / N, fv = (v <= N / 2 ? v : v - N) / N, f = Math.hypot(fu, fv), p = re[v * N + u] ** 2 + im[v * N + u] ** 2;
      pw += p; pf += p * f; if (f > 0.2) ph += p;
    }
  }
  return { rgb: [r / n, g / n, bl / n], sat: sat / n, lum: lm, lstd: Math.sqrt(lv / n), local: Math.sqrt(lc / lcn), freq: pw ? pf / pw : 0, high: pw ? ph / pw : 0 };
}
if (mode === 'ground') {
  const f = (v: number, d = 1) => v.toFixed(d).padStart(6);
  for (const [n] of PLACES) {
    const r = file('ref', n), o = file('ours', n); if (!existsSync(r) || !existsSync(o) || !GROUND[n]) continue;
    const A = png(r), B = png(o);
    for (const [cn, ...rect] of GROUND[n]) {
      for (const [lab, img] of [['ref ', A], ['ours', B]] as const) {
        const s = groundStats(img, rect);
        console.log(`${(n + '/' + cn).padEnd(20)} ${lab} rgb ${s.rgb.map(v => f(v, 0)).join('')}  sat ${f(s.sat, 3)}  lum ${f(s.lum)} std ${f(s.lstd)}  local ${f(s.local, 2)}  freq ${f(s.freq, 3)} high ${f(s.high, 3)}`);
      }
    }
  }
  await b.close(); process.exit(0);
}
const p = await b.newPage({ viewport: { width: 3 * W, height: H } });
for (const [n] of PLACES) {
  const r = file('ref', n), o = file('ours', n); if (!existsSync(r) || !existsSync(o)) continue;
  const A = png(r), B = png(o); let sum = 0, cnt = 0; const m = [0, 0, 0], k = [0, 0, 0];
  for (let y = 40; y < 600; y++) for (let x = 40; x < 780; x++) { const i = (y * A.w + x) * A.bpp, j = (y * B.w + x) * B.bpp; for (let c = 0; c < 3; c++) { sum += Math.abs(A.data[i + c] - B.data[j + c]); m[c] += A.data[i + c]; k[c] += B.data[j + c]; } cnt++; }
  console.log(`${n}: mean|diff| ${(sum / cnt / 3).toFixed(1)}  mean ref ${m.map(v => (v / cnt).toFixed(0))} ours ${k.map(v => (v / cnt).toFixed(0))}`);
  const d = (f: string) => `<img src="data:image/png;base64,${readFileSync(f).toString('base64')}" style="width:${W}px;height:${H}px">`;
  await p.setContent(`<body style="margin:0;background:#000"><div style="display:flex">${d(r)}${d(o)}<div style="position:relative;width:${W}px;height:${H}px"><div style="position:absolute;inset:0;background:url(data:image/png;base64,${readFileSync(r).toString('base64')})"></div><div style="position:absolute;inset:0;mix-blend-mode:difference;background:url(data:image/png;base64,${readFileSync(o).toString('base64')})"></div></div></div></body>`);
  await p.screenshot({ path: file('diff', n) });
}
await b.close();
