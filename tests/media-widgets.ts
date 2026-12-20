/** W04: model widgets and item containers in WebKit: equipment doll, dialogue chat heads, skill guide, bank, shop. usage: bun tests/media-widgets.ts [phase,...]  (screenshots local/w04/) */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { start } from './interaction-helpers.ts';
mkdirSync('local/w04', { recursive: true });
const phases = (process.env.PHASES ?? 'equipment,dialogue,guide,bank,shop').split(',');
const name = 'w04w' + Math.floor(Math.random() * 1e5);
const INV: [number, number][] = [[995, 1234567], [4587, 1], [4151, 1], [1038, 1], [1712, 1], [2, 250], [563, 12], [882, 99], [1513, 1], [6570, 1], [2434, 1]];
const EQ: Record<number, [number, number]> = { 0: [1163, 1], 1: [1007, 1], 2: [1704, 1], 3: [1333, 1], 4: [1115, 1], 5: [1189, 1], 7: [1067, 1], 9: [7458, 1], 10: [4119, 1], 12: [2550, 1], 13: [882, 99] };
const BANK: [number, number][] = [[995, 50000000], [1511, 800], [1521, 3], [379, 400], [554, 100000], [1359, 1], [1357, 1], [1355, 1], [1265, 1], [440, 5000], [2349, 20], [2351, 21], [1115, 1], [1117, 1], [1119, 1], [1127, 1], [4151, 1], [4587, 1], [6570, 1], [1038, 1], [1513, 1], [385, 1], [2434, 1], [3024, 1]];
const d = JSON.parse(readFileSync('local/data/players/menutgt.json', 'utf8'));
d.name = name; d.rights = 2; d.x = 3222; d.y = 3218; d.plane = 0;
d.inventory = Array.from({ length: 28 }, (_, i) => (INV[i] ? { id: INV[i][0], amount: INV[i][1] } : null));
d.equipment = Array.from({ length: 14 }, (_, i) => (EQ[i] ? { id: EQ[i][0], amount: EQ[i][1] } : null));
d.bank = BANK.map(([id, amount]) => ({ id, amount }));
writeFileSync(`local/data/players/${name}.json`, JSON.stringify(d));
const t = await start(name, 'http://127.0.0.1:59331/');
const p = t.p;
const shot = (n: string) => p.screenshot({ path: `local/w04/${n}.png` });
const media = () => p.evaluate(() => { const m = (window as any).__media; return { icons: [...m.icons.final.values()].filter(Boolean).length, failed: [...m.icons.final.values()].filter((v: any) => v === null).length }; });
await p.waitForTimeout(2000);
if (phases.includes('equipment')) { await p.mouse.click(918, 298); await p.waitForTimeout(4000); await shot('equipment'); console.log('equipment', await media()); }
if (phases.includes('dialogue')) {
  console.log('talk Hans', await t.talkTo(0, 'Talk-to', 0));
  await p.waitForTimeout(2500); await shot('dialogue-1');
  console.log(JSON.stringify(await p.evaluate(() => (window as any).__view.ui.runtime.state.all().filter((w: any) => w.type === 6 && !w.hidden).map((w: any) => ({ id: (w.id >>> 16) + ':' + (w.id & 65535), mt: w.modelType, model: w.model, flags: w.modelFlags, ang: [w.modelAngleX, w.modelAngleY, w.modelAngleZ], zoom: w.modelZoom, off: [w.modelOffsetX, w.modelOffsetY], proj: [w.projectionOffsetX, w.projectionOffsetY], anim: w.animation, size: [w.layout.width, w.layout.height], ref: [w.modelWidth, w.modelHeight] })))));
  console.log(JSON.stringify(await p.evaluate(() => { const m = (window as any).__media.models; const o: any = {}; for (const [k, v] of m.prepared) { if (!v || v instanceof Promise) continue; const L = v.gl; const b = (a: Int32Array) => [Math.min(...a), Math.max(...a)]; o[k] = { x: b(L.x), y: b(L.y), z: b(L.z), h: L.height, faces: L.mesh.faces }; } return o; })));
  console.log(JSON.stringify(await p.evaluate(async () => { const d = (window as any).__media.defs; const n = await d.npcHead(0); const info: any = { n }; for (const id of [...n.models, ...n.headModels]) { const m = await d.model(id); info['m' + id] = { v: m.x.length, f: m.a.length, y: [Math.min(...m.y), Math.max(...m.y)], x: [Math.min(...m.x), Math.max(...m.x)] }; } return info; })));
  console.log('PH', JSON.stringify(await p.evaluate(async () => { const w = window as any; const m = await w.__media.models.s.heads.head(w.__session.world.appearance); if (!m) return null; const b = (a: Int32Array) => [Math.min(...a), Math.max(...a)]; return { x: b(m.x), y: b(m.y), z: b(m.z), faces: m.a.length }; })));
  await p.keyboard.press('Space'); await p.waitForTimeout(2500); await shot('dialogue-2');
  await p.keyboard.press('Space'); await p.waitForTimeout(1500);
}
if (phases.includes('guide')) {
  await p.mouse.click(758, 298); await p.waitForTimeout(1500);
  await p.mouse.click(740, 340); await p.waitForTimeout(3000); await shot('skill-guide'); // Attack
}
if (phases.includes('bank')) {
  await t.cmd('tele 3186 3436'); await p.waitForTimeout(5000);
  try { console.log('bank', await t.npcOption(44, 'Bank', -1, 0)); await p.waitForTimeout(4000); await shot('bank'); console.log('groups', await t.groups()); } catch (e) { console.log('bank failed', String(e).slice(0, 200)); }
}
if (phases.includes('shop')) {
  await t.cmd('tele 3212 3246'); await p.waitForTimeout(5000);
  try { console.log('shop', await t.npcOption(520, 'Trade', 0, -2)); await p.waitForTimeout(4000); await shot('shop'); console.log('groups', await t.groups()); } catch (e) { console.log('shop failed', String(e).slice(0, 200)); }
}
console.log('errors', t.errors.slice(0, 5), await media());
await t.b.close();
