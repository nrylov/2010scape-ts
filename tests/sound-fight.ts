/**
 * WebKit: scripted melee fight (chicken/rat/goblin) with the local player; logs every sound-effect request the audio engine accepted
 * (animation frame sounds and server packets) and asserts that both the player's attack and the NPC's responses produced sounds.
 * usage: bun tests/sound-fight.ts [baseUrl] [npcIds comma list]
 */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const ids = (process.argv[3] ?? '41,47,2692,3250,100,101,102').split(',').map(Number);
const b = await webkit.launch({ executablePath: exe });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 60000 });
await p.waitForTimeout(800);
await p.mouse.click(512, 308); await p.keyboard.type('sf' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(511, 401);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 40000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
const target = await p.evaluate(ids => { const w = (window as any).__session.world; let best: any; for (const n of w.npcs.values()) { if (!ids.includes(n.id)) continue; const d = Math.hypot(n.x - w.x, n.y - w.y); if (!best || d < best.d) best = { index: n.index, id: n.id, d }; } return best; }, ids);
console.log('target', JSON.stringify(target));
if (!target) { console.log('NO TARGET'); await b.close(); process.exit(2); }
await p.evaluate(() => { const a = (window as any).__audio; a.effects.requests.length = 0; });
await p.evaluate(i => (window as any).__session.npcOption(1, i), target.index);
await p.waitForFunction(() => (window as any).__audio.effects.requests.some((q: any) => q.source === 'packet'), null, { timeout: 60000 }).catch(() => {});
await p.waitForTimeout(15000);
console.log('after', JSON.stringify(await p.evaluate(i => { const w = (window as any).__session.world, n = w.npcs.get(i); return { me: [w.x, w.y], npc: n && [n.x, n.y], anim: w.playerAnimation }; }, target.index)));
const r = await p.evaluate(() => { const a = (window as any).__audio; return { requests: a.effects.requests, started: a.effects.started, stats: a.stats() }; });
const by: Record<string, Record<string, number>> = {};
for (const q of r.requests) { const k = `${q.source}${q.range ? ':pos' + q.range : ''}`; (by[k] ??= {})[q.id] = (by[k][q.id] ?? 0) + 1; }
console.log('requests by source -> id:count', JSON.stringify(by));
console.log('started', r.started, 'pendingFx', r.stats.pendingFx, JSON.stringify({ errors: [...new Set(errors)] }));
const frame = r.requests.filter((q: any) => q.source === 'frame'), packet = r.requests.filter((q: any) => q.source === 'packet');
console.log(frame.length && packet.length ? 'PASS: frame and packet sounds' : `RESULT: frame=${frame.length} packet=${packet.length}`);
await b.close();
