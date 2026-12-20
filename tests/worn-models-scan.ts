/**
 * WebKit scan: every wearable item id is put into the local player's weapon slot (the client's ActorModels.player gets the
 * equipment directly, so level requirements and the server do not matter) and the player's crop is compared with the bare player:
 * changed pixels that are purple/magenta (hue 255..335 deg, saturation > 0.25) or an item that changes nothing are flagged.
 * usage: bun tests/worn-models-scan.ts [--precise] [--url=BASE] [--from=N --count=N] [--ids=1,2,3] [--shots=dir]   output: local/worn/scan-<from>.json
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { inflateSync } from 'node:zlib';
import { mkdirSync } from 'node:fs';
import { openCache } from './audio-cache.ts';
import { ActorModels } from '../src/render/actors/defs.ts';
const arg = (k: string) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const base = arg('url') ?? 'http://127.0.0.1:59331/';
function decodePng(png: Buffer) {
  let o = 8, w = 0, h = 0, ct = 0; const idat: Buffer[] = [];
  while (o < png.length) { const len = png.readUInt32BE(o), type = png.toString('ascii', o + 4, o + 8), d = png.subarray(o + 8, o + 8 + len); if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } else if (type === 'IDAT') idat.push(d); o += 12 + len; }
  const bpp = ct === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) { const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1; for (let x = 0; x < stride; x++) { const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0; const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c; out[y * stride + x] = (raw[src + x] + pred) & 255; } }
  return { w, h, bpp, data: out };
}
let ids: number[];
if (arg('ids')) ids = arg('ids')!.split(',').map(Number);
else { const c = (await openCache())!; ids = await (new ActorModels(c as any) as any).loadWearableIds(); c.close(); const f = Number(arg('from') ?? 0); ids = ids.slice(f, f + Number(arg('count') ?? ids.length)); }
const shots = arg('shots'); if (shots) mkdirSync(shots, { recursive: true });
mkdirSync('local/worn', { recursive: true });
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const warns: string[] = []; p.on('console', m => { if (/player part|actor load|texture/i.test(m.text())) warns.push(m.text().slice(0, 160)); });
await p.goto(base + '?debug&directlogin=1&mode=fixed');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForFunction(() => (window as any).__titleScene?.ready, null, { timeout: 90000 }).catch(() => {});
await p.waitForTimeout(1500);
const box = await p.evaluate(() => { const c = document.querySelector('canvas')!.getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height * 308 / 503 }; });
await p.mouse.click(box.x, box.y); await p.keyboard.type('ws' + Math.floor(Math.random() * 1e5)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(box.x, box.y + 93);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(4000);
await p.evaluate(() => { const a = (window as any).__view.scene.actors; (window as any).__eq = []; const orig = a.models.player.bind(a.models); a.models.player = (app: Uint8Array, _e: unknown, h: unknown) => orig(app, (window as any).__eq, h); });
const wear = (id: number) => p.evaluate(async id => {
  const a = (window as any).__view.scene.actors, e = a.entries.get('self'); (window as any).__eq = id >= 0 ? [, , , { id, amount: 1 }] : [];
  e.ready = false; e.failed = false; a.reload(e);
  for (let i = 0; i < 80; i++) { await new Promise(r => setTimeout(r, 50)); if (e.ready || e.failed) break; }
  return { ready: e.ready, failed: e.failed, faces: e.gpu?.mesh?.a?.length ?? 0 };
}, id);
const CLIP = { x: 328, y: 60, width: 120, height: 140 };
const grab = async () => { await p.waitForTimeout(350); return decodePng(await p.screenshot({ clip: CLIP })); };
let bare = (await wear(-1), await grab());
const results: any[] = [];
const PRECISE = process.argv.includes('--precise'); // re-capture the bare player before every item (moving NPCs / scene changes otherwise count as changed pixels)
for (const id of ids) {
  if (PRECISE) { await wear(-1); bare = await grab(); }
  const st = await wear(id); const im = await grab();
  let changed = 0, purple = 0, tot = 0;
  for (let i = 0; i < im.w * im.h; i++) {
    const o = i * im.bpp; const r = im.data[o], g = im.data[o + 1], bl = im.data[o + 2];
    if (Math.abs(r - bare.data[o]) + Math.abs(g - bare.data[o + 1]) + Math.abs(bl - bare.data[o + 2]) < 40) continue;
    changed++;
    const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl), d = mx - mn; if (!d || d / mx < 0.25) continue;
    let h = mx === r ? ((g - bl) / d) % 6 : mx === g ? (bl - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360;
    if (h >= 255 && h <= 335) purple++;
  }
  const row = { id, ...st, changed, purple };
  results.push(row);
  if (shots && (purple > 20 || !st.ready || (changed === 0 && st.faces))) await Bun.write(`${shots}/${id}.png`, await p.screenshot({ clip: CLIP }));
  if (results.length % 100 === 0) console.log('scanned', results.length, '/', ids.length);
}
await Bun.write(`local/worn/scan-${arg('from') ?? 'ids'}.json`, JSON.stringify({ results, warns }));
const bad = results.filter(r => !r.ready || r.failed || r.purple > 20);
console.log('flagged purple/failed:', JSON.stringify(bad));
console.log('invisible (no pixel change, faces>0):', results.filter(r => r.ready && r.changed === 0).length, 'warns', warns.slice(0, 5));
await b.close();
