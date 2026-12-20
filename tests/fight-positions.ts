import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
/** WebKit check: fresh account fights a lone NPC; measures drawn world positions of player and target (must never share a tile / overlap) and that the target keeps the NPC (not player) model size. usage: bun tests/fight-positions.ts */
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
await p.goto('http://127.0.0.1:59331/?directlogin=1&mode=fixed');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 438); await p.keyboard.type('cl' + Math.floor(Math.random() * 1e5)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(5000);
console.log(JSON.stringify(await p.evaluate(() => { const w = (window as any).__session.world; return { me: [w.index, w.x, w.y], players: [...w.players.values()].map((q: any) => `${q.index}@${q.x},${q.y}`), npcs: [...w.npcs.values()].filter((n: any) => [1,2,3,4,5,6,7].includes(n.id)).map((n: any) => `${n.index}:${n.id}@${n.x},${n.y}`) }; })));
const t = await p.evaluate(() => { const w = (window as any).__session.world; const st = (n: any) => [...w.npcs.values()].some((m: any) => m !== n && m.x === n.x && m.y === n.y); const c = [...w.npcs.values()].filter((n: any) => !st(n) && n.id === 47).sort((a: any, b: any) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y)); return c[0]?.index; });
console.log('target', t);
await p.evaluate(i => (window as any).__session.npcOption(1, i), t);
let min = 99; const rows: string[] = [];
for (let k = 0; k < 120; k++) { await p.waitForTimeout(150);
 const r = await p.evaluate((i) => { const E = (window as any).__view.scene.actors.entries; const a = E.get('self'), n = E.get('n' + i); return a && n && [a.x, a.y, n.x, n.y, n.models?.size]; }, t);
 if (r) { const d = Math.hypot(r[0] - r[2], r[1] - r[3]); min = Math.min(min, d); if (k % 8 === 0) rows.push(r.map((v: number) => +v!.toFixed(2)).join(',') + ' d' + d.toFixed(2)); } }
console.log('minDist', min.toFixed(2)); console.log(rows.join('\n'));
if (!(min >= 0.99)) { console.log('FAIL: player and target overlap'); process.exitCode = 1; }
await b.close();
