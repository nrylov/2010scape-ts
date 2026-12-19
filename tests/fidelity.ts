/** Scene-fidelity capture (W10): the same states in our client and the ORIGINAL 623 client, side by side, with per-region colour stats.
 *  usage: bun tests/fidelity.ts [ours|ref|all]   env: OURS_URL (default preview :59331), REF_URL (:59340, tools/ref-client.sh start),
 *         RENDER_URL (renderer harness with /__dev keys, i.e. a vite dev server; default :59330) for the fixed renderer poses.
 *  Cases: title-0/1/2 (animated login scene, 0/4/8 s after it is ready), world (spawn 3222,3218, default camera; both clients),
 *         court + tree (fixed renderer poses: Lumbridge courtyard, castle-yard tree close-up; ours only, the original has no pose API).
 *  Outputs: local/ours/fid-<case>.png, local/ref/fid-<case>.png, local/diff/fid-<case>.png (ref left | ours right).
 *  Timing is not frame-synchronised (cutscene phase, NPC wander); compare landmarks and the printed region statistics. */
import { webkit, type Browser, type Page } from 'playwright-core';
import { homedir } from 'node:os';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const OURS = process.env.OURS_URL ?? 'http://127.0.0.1:59331/';
const REF = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
const RENDER = process.env.RENDER_URL ?? 'http://127.0.0.1:59330/render.html';
const mode = process.argv[2] ?? 'all', W = 1024, H = 768, CX = W / 2, CY = H / 2;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
for (const d of ['ours', 'ref', 'diff']) mkdirSync(`local/${d}`, { recursive: true });
const file = (dir: string, c: string) => `local/${dir}/fid-${c}.png`;
/** Regions (x0, y0, x1, y1 in the 1024x768 frame) whose mean/contrast is compared; chosen on ground/foliage away from the UI. */
const REGIONS: Record<string, Record<string, number[]>> = {
  world: { lawnWest: [20, 450, 200, 600], gravel: [300, 420, 420, 520], bushes: [230, 230, 330, 330], all: [0, 120, 800, 620] },
  'title-0': { left: [0, 250, 360, 700], right: [660, 250, 1024, 700] }, 'title-1': { left: [0, 250, 360, 700], right: [660, 250, 1024, 700] },
  'title-2': { left: [0, 250, 360, 700], right: [660, 250, 1024, 700] },
};

async function page(b: Browser): Promise<Page> {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  p.on('pageerror', e => console.log('pageerror', String(e).slice(0, 160)));
  return p;
}

async function ours(b: Browser) {
  const p = await page(b);
  await p.goto(OURS + '?debug');
  await p.waitForFunction(() => (window as any).__titleScene?.ready, null, { timeout: 90000 });
  for (let i = 0; i < 3; i++) { if (i) await sleep(4000); await p.screenshot({ path: file('ours', `title-${i}`) }); }
  await p.mouse.click(512, 438); await p.keyboard.type('fidqa' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.mouse.click(512, 533);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
  await sleep(6000); await p.screenshot({ path: file('ours', 'world') });
  await p.close();
  // fixed renderer poses (render.html harness; needs the dev server's /__dev keys route)
  const r = await page(b);
  for (const [c, q] of [['court', 'x=3222.5&y=3218.5&yaw=0&pitch=0.62&dist=1150'], ['tree', 'x=3217.5&y=3229&yaw=0&pitch=0.3&dist=700']] as const) {
    try {
      await r.goto(`${RENDER}?still&${q}`);
      await r.waitForFunction(() => (window as any).__ready || (window as any).__bootError, null, { timeout: 120000 });
      await sleep(500); await r.evaluate(() => (window as any).__scene.render()); await r.screenshot({ path: file('ours', c) });
    } catch (e) { console.log(`ours ${c}: renderer harness unavailable (${RENDER}): ${(e as Error).message.slice(0, 80)}`); break; }
  }
  await r.close();
}

async function ref(b: Browser) {
  const p = await page(b);
  await p.goto(REF); await sleep(22000);
  await p.mouse.click(CX, CY + 33); await sleep(3500);        // Auto Setup
  await p.mouse.click(CX - 51, CY + 39); await sleep(6000);   // keep display setting
  for (let i = 0; i < 3; i++) { if (i) await sleep(4000); await p.screenshot({ path: file('ref', `title-${i}`) }); }
  await p.mouse.click(CX, CY + 55); await p.keyboard.type('fidref' + Math.floor(Math.random() * 1e4), { delay: 80 });
  await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await p.keyboard.press('Enter'); await sleep(10000);
  await p.mouse.click(CX - 60, CY + 210); await sleep(12000);  // Click Here To Play
  await p.screenshot({ path: file('ref', 'world') });
  await p.close();
}

function decodePng(png: Buffer) {
  let o = 8, w = 0, h = 0, ct = 0; const idat: Buffer[] = [];
  while (o < png.length) { const len = png.readUInt32BE(o), type = png.toString('ascii', o + 4, o + 8), d = png.subarray(o + 8, o + 8 + len); if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } else if (type === 'IDAT') idat.push(d); o += 12 + len; }
  const bpp = ct === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) { const f = raw[y * (stride + 1)], s = y * (stride + 1) + 1; for (let x = 0; x < stride; x++) { const a = x >= bpp ? out[y * stride + x - bpp] : 0, bb = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0; const pp = a + bb - c, pa = Math.abs(pp - a), pb = Math.abs(pp - bb), pc = Math.abs(pp - c); out[y * stride + x] = (raw[s + x] + (f === 0 ? 0 : f === 1 ? a : f === 2 ? bb : f === 3 ? (a + bb) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? bb : c)) & 255; } }
  return { w, h, bpp, data: out };
}
/** Per-channel mean and standard deviation (contrast) and (max-min)/max of the means (saturation proxy). */
function stats(path: string, [x0, y0, x1, y1]: number[]) {
  const img = decodePng(readFileSync(path)), s = [0, 0, 0], q = [0, 0, 0]; let n = 0;
  for (let y = y0; y < Math.min(y1, img.h); y++) for (let x = x0; x < Math.min(x1, img.w); x++) { const i = (y * img.w + x) * img.bpp; for (let c = 0; c < 3; c++) { s[c] += img.data[i + c]; q[c] += img.data[i + c] ** 2; } n++; }
  const m = s.map(v => v / n), sd = q.map((v, c) => Math.sqrt(Math.max(0, v / n - m[c] ** 2)));
  return `mean ${m.map(v => v.toFixed(0)).join('/')} sd ${sd.map(v => v.toFixed(0)).join('/')} sat ${((Math.max(...m) - Math.min(...m)) / (Math.max(...m) || 1)).toFixed(2)}`;
}

async function composite(b: Browser) {
  const p = await b.newPage({ viewport: { width: 2 * W, height: H + 24 } });
  for (const c of ['title-0', 'title-1', 'title-2', 'world', 'court', 'tree']) {
    const o = file('ours', c), r = file('ref', c);
    if (!existsSync(o)) continue;
    const img = (f: string) => existsSync(f) ? `<img src="data:image/png;base64,${readFileSync(f).toString('base64')}" style="width:${W}px;height:${H}px">` : `<div style="width:${W}px;height:${H}px;color:#888;font:20px sans-serif">no reference pose</div>`;
    await p.setContent(`<body style="margin:0;background:#000;color:#fff;font:14px sans-serif"><div style="display:flex;height:24px"><div style="width:${W}px">original 623 (${c})</div><div>ours (${c})</div></div><div style="display:flex">${img(r)}${img(o)}</div></body>`);
    await p.screenshot({ path: file('diff', c) });
    for (const [name, reg] of Object.entries(REGIONS[c] ?? {})) console.log(`${c.padEnd(8)} ${name.padEnd(9)} ref: ${existsSync(r) ? stats(r, reg) : '-'.padEnd(36)} | ours: ${stats(o, reg)}`);
  }
  await p.close();
}

const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
if (mode === 'all' || mode === 'ref') await ref(b);
if (mode === 'all' || mode === 'ours') await ours(b);
await composite(b);
await b.close();
