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
const mode = process.argv[2] ?? 'all', W = 1024, H = 768, CX = W / 2, CY = H / 2;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
for (const d of ['ours', 'ref', 'diff']) mkdirSync(`local/${d}`, { recursive: true });
const file = (d: string, n: string) => `local/${d}/lc-${n}.png`;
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
