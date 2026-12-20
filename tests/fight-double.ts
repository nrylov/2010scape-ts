/** WebKit check: fight an NPC and verify exactly one drawn instance per NPC index (entries, packets), with screenshots. usage: bun tests/fight-double.ts [baseUrl] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld, check } from './helpers/login.ts';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await enterWorld(p, 'fd' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
const target = await p.evaluate(() => { const w = (window as any).__session.world; let best: any; const stacked = (n: any) => [...w.npcs.values()].some((m: any) => m !== n && m.x === n.x && m.y === n.y); for (const n of w.npcs.values()) { if (stacked(n) || ![47, 41, 2692, 3250].includes(n.id)) continue; const d = Math.hypot(n.x - w.x, n.y - w.y); if (!best || d < best.d) best = { index: n.index, id: n.id, d }; } return best; });
console.log('target', JSON.stringify(target));
check('an unstacked fightable NPC is nearby', !!target);
await p.evaluate(i => (window as any).__session.npcOption(1, i), target.index);
const audit = () => p.evaluate(() => {
  const w = (window as any).__session.world, sc = (window as any).__view.scene, ents: Map<any, any> = sc.actors.entries;
  const npcKeys = [...ents.keys()].filter(k => String(k).startsWith('n')), pos = new Map<string, number>();
  const dup: string[] = [];
  for (const k of npcKeys) { const e = ents.get(k); const t = `${e.input.npcId}@${e.toX},${e.toY}`; if (pos.has(t)) dup.push(t + ' ' + pos.get(t) + '/' + k); pos.set(t, k); }
  return { npcsWorld: w.npcs.size, order: w.npcOrder.length, orderDup: w.npcOrder.length - new Set(w.npcOrder).size, entries: npcKeys.length, ready: npcKeys.filter(k => ents.get(k).ready).length, dup, stray: npcKeys.filter(k => !w.npcs.has(Number(String(k).slice(1)))) };
});
let bad = 0;
for (let k = 0; k < 40; k++) {
  await p.waitForTimeout(500);
  const a = await audit(); if (a.orderDup || a.stray.length || a.entries !== a.npcsWorld) { bad++; console.log('BAD', JSON.stringify(a)); }
  if (k % 8 === 3) { const c = await p.evaluate(i => { const v = (window as any).__view, sc = v.scene, r = v.sceneCanvas.getBoundingClientRect(), h = { x: 0, y: 0, top: 0 }; if (!sc.actors.headOf('n' + i, h)) return null; const s = sc.tileToScreen(h.x, h.y, h.top / 2); return s && { x: r.left + s.x, y: r.top + s.y }; }, target.index);
    if (c) await p.screenshot({ path: `local/fight-${k}.png`, clip: { x: Math.max(0, c.x - 120), y: Math.max(0, c.y - 120), width: 240, height: 200 } }); }
}
const last = await audit();
console.log('last', JSON.stringify(last), 'bad', bad);
check('one drawn instance per NPC index during the fight (40 samples; a frame of lag between world and actor entries tolerated, <=2)', bad <= 2 && last.orderDup === 0 && last.dup.length === 0 && last.stray.length === 0, `bad=${bad} last=${JSON.stringify(last)}`);
check('all NPC entries ready', last.ready >= last.entries - 2, `ready=${last.ready}/${last.entries}`);
check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
await b.close();
