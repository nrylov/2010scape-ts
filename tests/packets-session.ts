/** WebKit: a ~2 minute session of normal play; fails when any "unhandled server opcode" log appears. usage: bun tests/packets-session.ts [baseUrl] [seconds] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld } from './helpers/login.ts';
const seconds = Number(process.argv.find(a => /^\d+$/.test(a)) ?? 120);
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const unhandled: string[] = [], errors: string[] = [];
p.on('pageerror', e => errors.push(String(e)));
p.on('console', m => { const t = m.text(); if (/unhandled server opcode/.test(t)) unhandled.push(t); else if (m.type() === 'error') errors.push(t); });
await p.goto((process.argv.find(a => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await enterWorld(p, 'pk' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(3000);
const end = Date.now() + seconds * 1000;
const tabsX = [718, 758, 798, 838, 878, 918, 958, 998];
let round = 0;
while (Date.now() < end) {
  round++;
  for (const y of [298, 697]) for (const x of tabsX) { await p.mouse.click(x, y); await p.waitForTimeout(250); }
  const me = await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; });
  await p.evaluate(m => (window as any).__session.walk(m.x + ((round % 2) ? 3 : -3), m.y + 2), me).catch(() => {});
  await p.waitForTimeout(3000);
  // talk to / attack whatever NPC is nearest: option 0 (Talk-to / Attack)
  await p.evaluate(() => { const s = (window as any).__session, w = s.world; const n: any = [...w.npcs.values()].sort((a: any, b: any) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y))[0]; if (n) s.npcOption(0, n.index); });
  await p.waitForTimeout(6000);
  await p.keyboard.press('Escape');
}
const seen = await p.evaluate(() => Object.fromEntries((window as any).__session.world.seen));
console.log('rounds', round, 'opcodes seen', JSON.stringify(seen));
console.log('unhandled logs:', unhandled.length, unhandled.slice(0, 5));
console.log('errors:', errors.length, errors.slice(0, 5));
await b.close();
process.exit(unhandled.length ? 1 : 0);
