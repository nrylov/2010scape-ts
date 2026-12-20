/** Lighting calibration for chat heads: opens NPC dialogues in our client and renders the head with a grid of rig parameters
 *  (window.__glRig) -> local/heads/${DIR}/<case>-<amb>-<sun>-<back>.png (head crop). usage: bun tests/interfaces-audit-heads-fit.ts */
import { openClient, sleep } from './interfaces-audit-lib.ts';
import { mkdirSync } from 'node:fs';
const DIR = process.env.DIR ?? 'fit';
const cases = [{ name: 'wiseold', npc: '2253' }, { name: 'doric', npc: '284' }, { name: 'fenk', npc: '1670' }, { name: 'aris', npc: '9362' }];
const amb = (process.env.AMB ?? '0.6,0.7,0.8,0.9,1.0,1.1').split(',').map(Number), sun = (process.env.SUN ?? '0.35,0.5,0.7').split(',').map(Number), back = (process.env.BACK ?? '0.4,0.8,1.2').split(',').map(Number);
const texs = (process.env.TEXS ?? '').split(',').filter(Boolean).map(Number);
const dirs = (process.env.DIRS ?? '').split(';').filter(Boolean).map(d => d.split(',').map(Number));
const c = await openClient('ours', 'audito' + (process.env.SUFFIX ?? '30'));
mkdirSync(`local/heads/${DIR}`, { recursive: true });
await c.cmd('master', 1000);
let i = 0; const base = Number(process.env.BASE ?? 3000);
for (const k of cases) {
  await c.cmd(`tele ${base + 8 * i++} 3200 3`, 6500); await c.cmd(`npc ${k.npc}`, 1500);
  await c.page.mouse.click(610, 345); await sleep(5000);
  const nominal = await c.page.evaluate(() => { const r = (window as any).__glRig; return JSON.stringify({ a: r.ambient, s: r.sun, b: r.back }); });
  for (const t of texs) {
    await c.page.evaluate(t => { const m = (window as any).__media.models; for (const p of m.prepared.values()) if (p && p.gl) p.gl.texScale = t; m.rev++; m.invalidate(); }, t);
    await sleep(900); await c.page.mouse.move(512, 130); await sleep(100);
    await c.page.screenshot({ path: `local/heads/${DIR}/${k.name}-tex${t}.png`, clip: { x: 8, y: 612, width: 100, height: 130 } });
  }
  if (!texs.length) for (const dir of dirs.length ? dirs : [[-200, -240, -200]]) for (const a of amb) for (const s of sun) for (const b of back) {
    await c.page.evaluate(([a, s, b, n, dir]) => { const r = (window as any).__glRig, o = JSON.parse(n); r.ambient = o.a * a; r.sun = s; r.back = b; r.direction = dir; (window as any).__media.models.prepared.clear(); }, [a, s, b, nominal, dir] as const);
    await sleep(900); await c.page.mouse.move(512, 130); await sleep(100);
    await c.page.screenshot({ path: `local/heads/${DIR}/${k.name}-${a}-${s}-${b}-${dir.join('_')}.png`, clip: { x: 8, y: 612, width: 100, height: 130 } });
  }
  await c.page.evaluate(n => { const r = (window as any).__glRig, o = JSON.parse(n); r.ambient = o.a; r.sun = o.s; r.back = o.b; }, nominal);
  await c.page.keyboard.press('Escape'); await sleep(400);
}
await c.close();
