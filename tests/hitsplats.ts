/** WebKit check: hit splats + health bar while fighting a rat; also a synthetic 0 ('block') splat through the same render path. usage: bun tests/hitsplats.ts [baseUrl] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld, check } from './helpers/login.ts';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await enterWorld(p, 'hs' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
// record every hit mask as the world decodes it
await p.evaluate(() => { const w = (window as any).__session.world, log: any[] = []; (window as any).__hits = log; const prev = w.onHit; w.onHit = (npc: boolean, i: number, h: any) => { log.push({ npc, i, damage: h.damage, type: h.type, ratio: h.ratio }); prev?.(npc, i, h); }; });
// tick-timing log: tick = count of PlayerInfo (op 26) packets; every event is tagged with it. Anim changes are diffed after each info packet (animation masks decode inside it).
await p.evaluate(() => {
  const sess = (window as any).__session, w = sess.world, ev: any[] = []; (window as any).__ev = ev; let tick = 0; const seen = new Map<string, number>(); const t0 = performance.now();
  const prevHit = w.onHit; w.onHit = (npc: boolean, i: number, h: any) => { ev.push({ tick, ms: Math.round(performance.now() - t0), what: 'hit', actor: (npc ? 'npc' : 'player') + i, dmg: h.damage, type: h.type }); prevHit?.(npc, i, h); };
  sess.onPacket((op: number) => {
    if (op !== 26 && op !== 112) return;
    if (op === 26) tick++;
    const chk = (key: string, a: any) => { if (a && seen.get(key) !== a.version) { seen.set(key, a.version); ev.push({ tick, ms: Math.round(performance.now() - t0), what: 'anim', actor: key, id: a.id, delay: a.delay }); } };
    chk('self', w.playerAnimation); for (const [i, a] of w.npcAnimations) chk('npc' + i, a); for (const [i, a] of w.animations) chk('player' + i, a);
  });
});
const clip = (name: string) => p.evaluate(async () => {
  const v = (window as any).__view, sc = v.scene, r = v.sceneCanvas.getBoundingClientRect(), keys = ['self', ...[...(window as any).__session.world.npcs.keys()].map(k => 'n' + k)];
  const h = { x: 0, y: 0, top: 0 }; for (const k of keys) if (v.hitsplats.state(k) && sc.actors.headOf(k, h)) { const s = sc.tileToScreen(h.x, h.y, h.top / 2); if (s) return { x: r.left + s.x, y: r.top + s.y, key: k }; } return null; });
const shot = async (name: string) => { const c = await clip(name); if (!c) return null; await p.screenshot({ path: `local/hitsplat-${name}.png`, clip: { x: Math.max(0, c.x - 100), y: Math.max(0, c.y - 110), width: 200, height: 150 } }); return c; };
// 1) synthetic splats through the real render path: block (0), damage, and a full set of 4 slots
await p.evaluate(() => { const v = (window as any).__view; v.hitsplats.add('self', false, { damage: 0, type: 0, ratio: 255 }); });
await p.waitForTimeout(250); console.log('synthetic block', JSON.stringify(await shot('synthetic-block')));
await p.evaluate(() => { const v = (window as any).__view; v.hitsplats.add('self', false, { damage: 7, type: 1, ratio: 120 }); v.hitsplats.add('self', false, { damage: 123, type: 1, ratio: 120 }); v.hitsplats.add('self', false, { damage: 0, type: 0, ratio: 60 }); });
await p.waitForTimeout(250); console.log('synthetic four-slot', JSON.stringify(await shot('synthetic-four')));
console.log('marks', JSON.stringify(await p.evaluate(() => { const h = (window as any).__view.hitsplats; return { marks: h.marks && { w: h.marks.width, h: h.marks.height, frames: h.marks.frames.map((f: any) => [f.width, f.height, f.offsetX, f.offsetY]) }, bar: h.bar && { w: h.bar.width, h: h.bar.height, frames: h.bar.frames.map((f: any) => [f.width, f.height, f.offsetX, f.offsetY]) } }; })));
await p.waitForTimeout(1800);
// 2) real fight
const rat = await p.evaluate(() => { const w = (window as any).__session.world; let best: any; for (const n of w.npcs.values()) if ([47, 41, 2692, 3250].includes(n.id)) { const d = Math.hypot(n.x - w.x, n.y - w.y); if (!best || d < best.d) best = { index: n.index, id: n.id, d }; } return best; });
console.log('npcs nearby', await p.evaluate(() => [...(window as any).__session.world.npcs.values()].map((n: any) => n.id).join(',')));
console.log('target', JSON.stringify(rat));
let gotDamage = false, gotZero = false;
if (rat) {
  await p.evaluate(i => (window as any).__session.npcOption(1, i), rat.index);
  for (let k = 0; k < 80 && !(gotDamage && gotZero); k++) {
    await p.waitForTimeout(300);
    const log: any[] = await p.evaluate(() => (window as any).__hits);
    if (!gotDamage && log.some(h => h.damage > 0)) { gotDamage = true; console.log('damage', JSON.stringify(await shot('damage'))); await p.screenshot({ path: 'local/hitsplat-damage-full.png' }); }
    if (!gotZero && log.some(h => h.damage === 0)) { gotZero = true; console.log('zero', JSON.stringify(await shot('zero'))); }
    if (k % 20 === 19 && !gotZero) await p.evaluate(i => (window as any).__session.npcOption(1, i), rat.index);
  }
}
await p.waitForTimeout(15000);
console.log('EVENTS', JSON.stringify(await p.evaluate(() => (window as any).__ev)));
console.log('hits decoded', JSON.stringify(await p.evaluate(() => (window as any).__hits)), JSON.stringify({ gotDamage, gotZero }));
check('a real fight produced a damage hit decode', gotDamage, JSON.stringify({ gotDamage, gotZero }));
check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
await b.close();
