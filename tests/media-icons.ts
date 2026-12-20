/** W04: item icons in WebKit. usage: bun tests/media-icons.ts [user] [baseUrl]   (screenshots in local/w04/) */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
mkdirSync('local/w04', { recursive: true });
const user = process.argv[2] ?? 'media' + Math.floor(Math.random() * 1e4);
/** Fresh account save with a fixed set of items (the console `item` command does not run on the scratch server, so the save is edited before login). */
const INV: [number, number][] = [[995, 1234567], [995, 250000], [995, 15], [1512, 25], [554, 5000], [4587, 1], [4151, 1], [1127, 1], [1351, 1], [385, 1], [1038, 1], [1712, 1], [2552, 1], [2, 250], [526, 1], [563, 12], [882, 99], [1513, 1], [1275, 1], [4131, 1], [1205, 1], [1540, 1], [6570, 1], [2434, 1], [3024, 1], [1621, 1], [1042, 1], [1969, 1]];
const EQ: Record<number, [number, number]> = { 0: [1163, 1], 1: [1007, 1], 2: [1704, 1], 3: [1333, 1], 4: [1115, 1], 5: [1189, 1], 7: [1067, 1], 9: [7458, 1], 10: [4119, 1], 12: [2550, 1], 13: [882, 99] };
const BANK: [number, number][] = [[995, 50000000], [1511, 800], [1521, 3], [1519, 1000], [379, 400], [361, 12], [554, 100000], [555, 20], [556, 1], [565, 300], [1359, 1], [1357, 1], [1355, 1], [1353, 1], [1349, 1], [1265, 1], [1267, 1], [1269, 1], [440, 5000], [453, 77], [2349, 20], [2351, 21], [2353, 22], [2359, 23], [1115, 1], [1117, 1], [1119, 1], [1121, 1], [1123, 1], [1127, 1]];
if (!process.env.KEEP) {
  const d = JSON.parse(readFileSync('local/data/players/menutgt.json', 'utf8'));
  d.name = user; d.rights = 2; d.x = 3222; d.y = 3218; d.plane = 0;
  d.inventory = Array.from({ length: 28 }, (_, i) => (INV[i] && !process.env.EMPTY ? { id: INV[i][0], amount: INV[i][1] } : null));
  d.equipment = Array.from({ length: 14 }, (_, i) => (EQ[i] && !process.env.EMPTY ? { id: EQ[i][0], amount: EQ[i][1] } : null));
  d.bank = BANK.map(([id, amount]) => ({ id, amount }));
  writeFileSync(`local/data/players/${user}.json`, JSON.stringify(d));
}
if (process.env.SAVE_ONLY) process.exit(0);
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => (m.type() === 'error' || m.text().includes('[media]')) && errors.push(m.text()));
if (process.env.CX || process.env.CY) await p.addInitScript(`globalThis.__cx=${process.env.CX ?? 0};globalThis.__cy=${process.env.CY ?? 0}`);
if (process.env.LK) await p.addInitScript(`globalThis.__lightK=${process.env.LK};globalThis.__lightMf=${process.env.LMF ?? 1}`);
await p.goto((process.argv[3] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 438); await p.keyboard.type(user); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(512, 533);
for (let i = 0; i < 12 && (await p.evaluate(() => document.getElementById('status')!.textContent)) !== 'in world'; i++) { await p.waitForTimeout(2500); await p.mouse.click(450, 593); } // lobby: Click Here To Play
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(3000);
await p.waitForTimeout(500);
await p.mouse.click(878, 298); await p.waitForTimeout(4000);
await p.screenshot({ path: 'local/w04/inventory.png', clip: { x: 696, y: 310, width: 328, height: 380 } });
await p.screenshot({ path: 'local/w04/full.png' });
const icons: Record<string, string> = await p.evaluate(() => { const m = (window as any).__media.icons.final as Map<string, HTMLCanvasElement | null>; const o: Record<string, string> = {}; for (const [k, c] of m) if (c) o[k] = c.toDataURL(); return o; });
const ordered: Record<string, string> = {}; for (const [id, n] of INV) { const k = Object.keys(icons).find(x => x.startsWith(`${id}|${n}|`)); if (k) ordered[k] = icons[k]; }
const { writeFileSync: wf } = await import('node:fs'); wf(process.env.ICONS ?? 'local/w04/icons.json', JSON.stringify(ordered));
if (process.env.DEFS) console.log(JSON.stringify(await p.evaluate(async ids => Promise.all(ids.map(async id => { const d = await (window as any).__media.defs.item(id); return { id, model: d.modelId, zoom: d.zoom, xan: d.rotationX, yan: d.rotationY, zan: d.rotationZ, xoff: d.offsetX, yoff: d.offsetY, rs: [d.resizeX, d.resizeY, d.resizeZ], amb: d.ambient, con: d.contrast }; })), process.env.DEFS!.split(',').map(Number))));
if (process.env.TEXDBG) console.log(JSON.stringify(await p.evaluate(async id => { const d = (window as any).__media.defs; const m = await d.model(id); const set = await d.textureSet(m); const o: any = { texIds: [...new Set(m.textures ?? [])], got: [...set.keys()] }; for (const [k, px] of set) { let a = 0, r = 0, g = 0, b = 0; for (const v of px as Int32Array) { a += (v >>> 24); r += (v >> 16) & 255; g += (v >> 8) & 255; b += v & 255; } o['t' + k] = [a / px.length, r / px.length, g / px.length, b / px.length].map(Math.round); } return o; }, Number(process.env.TEXDBG))));
if (process.env.RUNEDBG) console.log(JSON.stringify(await p.evaluate(async id => { const w = window as any; const d = w.__media.defs; const def = await d.itemForDraw(id, 1); const raw = await d.model(def.modelId); const set = await d.textureSet(raw); const t = raw.textures; let tex = 0, none = 0; for (const v of t ?? []) if (v >= 0) tex++; else none++; const px = set.get(213); let ao = 0, ro = 0, go = 0, bo = 0; if (px) for (const v of px as Int32Array) if ((v >>> 24) >= 128) { ao++; ro += (v >> 16) & 255; go += (v >> 8) & 255; bo += v & 255; } return { faces: raw.a.length, tex, none, opaqueTexels: ao, rgbOpaque: ao ? [ro / ao, go / ao, bo / ao].map(Math.round) : null }; }, Number(process.env.RUNEDBG))));
console.log('icons', Object.keys(icons).length, 'errors', errors.slice(0, 8));
await b.close();
