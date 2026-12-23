/**
 * WebKit check of animations while actors move: the local player attacks an NPC and is ordered to walk while the swing plays (the swing must
 * stay on screen over the walk cycle), the attacked NPC follows (its swings and steps are recorded too), and turning / sidestep / backward
 * sequences of every actor in view are collected. Every drawn pose during the walk must equal a fresh CPU pose (merged poses included), and
 * upload counters are printed for idle, walking and fighting. usage: bun tests/moving-anim-flow.ts [baseUrl]
 */
import { BASE, check, main } from './helpers/login.ts';
import { start } from './interaction-helpers.ts';

await main(async () => {
  const { b, p } = await start('ma' + Math.floor(Math.random() * 1e5), BASE, { x: 3253, y: 3232 }); // open field east of the Lum: goblins
  await p.waitForTimeout(6000);
  await p.evaluate(() => {
    const w: any = window, sys = w.__scene.actors, gl = w.__scene.gl; w.__rec = []; w.__npc = {}; w.__bytes = 0; w.__calls = 0; w.__shot = null; w.__pose = { n: 0, merged: 0, bad: 0 };
    for (const k of ['bufferSubData', 'bufferData']) { const o = gl[k].bind(gl); gl[k] = (...a: any[]) => { const d = a[k === 'bufferData' ? 1 : 2]; w.__calls++; w.__bytes += typeof d === 'number' ? 0 : d?.byteLength ?? 0; return o(...a); }; }
    const loop = () => {
      const d = sys.debugOf('self'); if (d) w.__rec.push({ t: performance.now(), key: d.seqKey, under: d.under, x: d.x, y: d.y, moving: d.x !== d.toX || d.y !== d.toY });
      for (const [k, e] of sys.entries) { if (!String(k).startsWith('n')) continue; const q = sys.debugOf(k); if (q.under >= 0) (w.__npc.merged ??= new Set()).add(`${e.input.npcId} ${q.seqKey}+${q.under}`); const b = e.motion.bas; for (const f of ['walkBack', 'walkLeft', 'walkRight', 'standCcw', 'standCw', 'walkCcw', 'walkCw', 'runBack', 'runLeft', 'runRight']) if (b[f] >= 0 && b[f] !== b.walk && q.seqKey === `${b[f]}:l`) (w.__npc[f] ??= new Set()).add(`${e.input.npcId} ${q.seqKey}`); }
      const g = sys.entries.get('self')?.gpu;
      if (g?.wantFrame && w.__check) { // read the drawn buffer back
        gl.bindVertexArray(g.vao); const buf = gl.getVertexAttrib(0, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING); gl.bindVertexArray(null);
        const got = new Float32Array(g.pos.length); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.getBufferSubData(gl.ARRAY_BUFFER, 0, got); g.posedKey = -99; sys.ensurePose(g);
        w.__pose.n++; if (g.wantMerge) w.__pose.merged++; for (let i = 0; i < got.length; i++) if (got[i] !== g.pos[i]) { w.__pose.bad++; break; }
      }
      requestAnimationFrame(loop);
    }; requestAnimationFrame(loop);
  });
  const rate = async (label: string, ms: number) => { const c = await p.evaluate(() => { const w: any = window; w.__bytes = w.__calls = 0; return performance.now(); }); await p.waitForTimeout(ms); const r = await p.evaluate(t => { const w: any = window, s = (performance.now() - t) / 1000; return { uploadsPerS: Math.round(w.__calls / s), kBPerS: Math.round(w.__bytes / 1024 / s) }; }, c); console.log(label, JSON.stringify(r)); return r; };
  await rate('idle', 6000);
  const home = await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; });
  await p.evaluate(h => (window as any).__session.walk(h.x + 5, h.y), home); await rate('walking', 4000);
  await p.evaluate(() => { (window as any).__check = true; });
  let seen = 0, shots = 0;
  for (let round = 0; round < 8 && seen < 3; round++) {
    const target = await p.evaluate(() => { const w = (window as any).__session.world; let best: any; for (const n of w.npcs.values()) { const t = (window as any).__view.picker.defs.npc(n.id); if (!/goblin|spider|rat$/i.test(t?.name ?? '')) continue; const d = Math.hypot(n.x - w.x, n.y - w.y); if (!best || d < best.d) best = { index: n.index, id: n.id, d }; } return best; });
    if (!target) break;
    await p.evaluate(() => { (window as any).__rec.length = 0; });
    await p.evaluate(i => (window as any).__session.npcOption(1, i), target.index);
    const hit = await p.waitForFunction(() => { const r = (window as any).__rec.at(-1); return r && r.key.endsWith(':a') && !r.moving; }, null, { timeout: 15000, polling: 'raf' }).then(() => true, () => false);
    if (!hit) continue;
    await p.evaluate(() => { const w = (window as any).__session.world; (window as any).__session.walk(w.x + (Math.random() < 0.5 ? 4 : -4), w.y); });
    const merged = await p.waitForFunction(() => { const r = (window as any).__rec.at(-1); return r && r.under >= 0; }, null, { timeout: 1500, polling: 'raf' }).then(() => true, () => false);
    if (merged) {
      const c = await p.evaluate(() => { const v = (window as any).__view, sc = v.scene, r = v.sceneCanvas.getBoundingClientRect(), h = { x: 0, y: 0, top: 0 }; sc.actors.headOf('self', h); const s = sc.tileToScreen(h.x, h.y, h.top / 2); return s && { x: r.left + s.x, y: r.top + s.y }; });
      if (c && shots < 4) await p.screenshot({ path: `local/moving-anim-${shots++}.png`, clip: { x: Math.max(0, c.x - 110), y: Math.max(0, c.y - 110), width: 220, height: 220 } });
      seen++;
    }
    await p.waitForTimeout(1500);
    const run = await p.evaluate(() => { const r = (window as any).__rec as any[]; return [...new Set(r.filter(x => x.moving).map(x => (x.under >= 0 ? `${x.key}+${x.under}` : x.key)))]; });
    console.log(`round ${round} npc ${target.id}: while moving`, run.join(' '));
  }
  const r = await p.evaluate(() => { const w: any = window; return { pose: w.__pose, npc: Object.fromEntries(Object.entries(w.__npc).map(([k, v]: any) => [k, [...v]])) }; });
  check('the attack animation is shown over the walk cycle', seen > 0, `${seen} rounds`);
  check('drawn poses equal fresh CPU poses, merged ones included', r.pose.merged > 0 && r.pose.bad === 0, JSON.stringify(r.pose));
  console.log('NPC sequences seen', JSON.stringify(r.npc));
  await p.evaluate(() => { (window as any).__check = false; });
  return b;
}, 240000);
