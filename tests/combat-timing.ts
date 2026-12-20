/**
 * Combat timing check (scratch server): player attacks a rat; logs, per server tick (one NpcInfo 112 packet), the hit splats received
 * for the player's hits (npc=true) and the NPC's retaliation (npc=false) to see whether the NPC replies on the same tick as the first hit.
 * usage: bun tests/combat-timing.ts [baseUrl]
 */
import { start } from './interaction-helpers.ts';
const t = await start('ctim' + Math.floor(Math.random() * 1e5), undefined, { x: 3208, y: 3209 });
const { p } = t;
await t.cmd('empty'); await p.waitForTimeout(500);
await p.evaluate(() => {
  const w = (window as any).__session.world, o = w.apply.bind(w); const W = window as any; W.__tl = []; let tick = 0, seen = w.hits.length;
  w.apply = (op: number, body: Uint8Array) => { const r = o(op, body); if (op === 112) { tick++; const n = w.hits.slice(seen); seen = w.hits.length; if (n.length) W.__tl.push({ tick, hits: n.map((h: any) => `${h.npc ? 'npcTakes' : 'playerTakes'}:${h.damage}`) }); } return r; };
});
const target = await p.evaluate(() => { const w = (window as any).__session.world; const c = [...w.npcs.values()].filter((n: any) => n.id === 47).sort((a: any, b: any) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y))[0]; return c ? c.index : null; });
console.log('rat index', target);
await p.evaluate(i => (window as any).__session.npcOption(1, i), target);
await p.waitForTimeout(20 * 600 + 4000);
console.log(JSON.stringify(await p.evaluate(() => (window as any).__tl)));
await t.b.close();
