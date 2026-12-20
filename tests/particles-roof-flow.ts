/** WebKit capture: chimney smoke with roofs on (outside) vs roof removal (player inside the building). usage: bun tests/particles-roof-flow.ts [x y inX inY]. Shots: local/particles-roof-*.png */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld } from './helpers/login.ts';
const [ox, oy, ix, iy, tx, ty] = process.argv.slice(2, 8).map(Number); // outside tile, inside tile, chimney emitter host tile
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await (await b.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
const errors: string[] = []; p.on('pageerror', e => errors.push(String(e)));
await p.goto('http://127.0.0.1:59331/?directlogin=1&mode=fixed');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForTimeout(4000);
await enterWorld(p, 'pr' + Math.floor(Math.random() * 1e5));
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
const tele = async (x: number, y: number) => { await p.evaluate(c => (window as any).__session.command(c), `tele ${x} ${y} 0`); await p.waitForTimeout(3000); await p.evaluate(() => (window as any).__stream.settled()); await p.waitForTimeout(4000); const w = await p.evaluate(() => { const w = (window as any).__session.world; return [w.x, w.y]; }); console.log('at', x, y, '->', w); };
const info = () => p.evaluate(() => { const s = (window as any).__scene, ps = s.particles; return { hiddenTiles: s.stats.hiddenRoofTiles, emitters: ps.emitters.map((e: any) => ({ tile: e.tile && [e.tile >> 14, e.tile & 0x3fff], level: e.level, hidden: e.hidden, live: e.particles.length })), stats: ps.stats }; });
let failures = 0; const check = (l: string, ok: boolean, i?: unknown) => { if (!ok) failures++; console.log(ok ? 'PASS' : 'FAIL', l, i === undefined ? '' : JSON.stringify(i)); };
const aim = async () => { // rotate left until the chimney is mid-screen, then raise the camera a little so the plume fits
  for (let i = 0; i < 60; i++) { const q = await p.evaluate(([x, y]) => (window as any).__scene.tileToScreen(x + 0.5, y + 0.5, 100), [tx, ty]); if (q && q.x > 100 && q.x < 420 && q.y > 60 && q.y < 300) return; await p.keyboard.down('ArrowLeft'); await p.waitForTimeout(80); await p.keyboard.up('ArrowLeft'); await p.waitForTimeout(60); }
};
const tilt = async () => { if (process.env.AIM) { await aim(); return; } for (const k of (process.env.ROT ?? '').split(',').filter(Boolean)) { const [key, ms] = k.split(':'); await p.keyboard.down(key); await p.waitForTimeout(+ms); await p.keyboard.up(key); } if (!process.env.ROT) { await p.keyboard.down('ArrowDown'); await p.waitForTimeout(900); await p.keyboard.up('ArrowDown'); }; await p.waitForTimeout(500); };
const where = () => p.evaluate(([x, y]) => { const sc = (window as any).__scene; return [0, 60, 120, 200].map(h => sc.tileToScreen(x + 0.5, y + 0.5, h)); }, [tx, ty]);
const shot = async (n: string) => { await p.evaluate(() => { (window as any).__view.ui.canvas.style.visibility = 'hidden'; }); await p.waitForTimeout(300); await p.screenshot({ path: `local/particles-roof-${n}.png` }); await p.evaluate(() => { (window as any).__view.ui.canvas.style.visibility = ''; }); };
await tele(ox, oy); await tilt(); console.log('chimney screen', JSON.stringify(await where())); const out = await info();
const host = (r: any) => r.emitters.filter((e: any) => e.tile?.[0] === tx && e.tile?.[1] === ty);
check('chimney steady state: ~48 live particles per chimney (reference client shows 44-48 for one system)', host(out).reduce((n: number, e: any) => n + e.live, 0) >= 36 && host(out).reduce((n: number, e: any) => n + e.live, 0) <= 60, host(out).map((e: any) => e.live)); await shot('outside');
check('outside: chimney emitters live', host(out).length > 0 && host(out).every((e: any) => !e.hidden && e.live > 0), host(out));
await tele(ix, iy); const inn = await info(); await shot('inside');
check('inside (roof removal): chimney emitters hidden, no live particles', inn.hiddenTiles > 0 && host(inn).every((e: any) => e.hidden && e.live === 0) && inn.emitters.filter((e: any) => e.hidden).every((e: any) => e.live === 0), host(inn));
await tele(ox, oy); const back = await info();
check('roofs back: chimney emitters visible and emitting again', back.hiddenTiles === 0 && host(back).every((e: any) => !e.hidden && e.live > 0), host(back));
console.log(JSON.stringify({ errors: [...new Set(errors)], failures })); await b.close(); process.exit(failures ? 1 : 0);
