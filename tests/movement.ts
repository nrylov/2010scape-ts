/** Movement presentation check: camera follow continuity, facing, NPC anims, face-entity. usage: bun tests/movement.ts [baseUrl] */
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
await enterWorld(p, 'mv' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
// per-frame recorder of the camera focus, the self actor state and the raw server position
await p.evaluate(() => {
  const sc = (window as any).__scene, w = (window as any).__session.world; const rec: any[] = []; (window as any).__rec = rec;
  const loop = () => { const d = sc.actors.debugOf('self'); rec.push({ t: performance.now(), cx: sc.camera.x, cy: sc.camera.y, wx: w.x, wy: w.y, yaw: d?.yaw, tyaw: d?.targetYaw, seq: d?.seqKey }); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
});
const start = await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; });
await p.evaluate(s => (window as any).__session.walk(s.x + 6, s.y + 1), start);
await p.waitForTimeout(1800); await p.screenshot({ path: 'local/mv-walk-mid.png' });
await p.waitForTimeout(5000);
const rec: any[] = await p.evaluate(() => (window as any).__rec);
// camera continuity: largest per-frame camera step while walking vs the tile size
let maxStep = 0, jumps = 0, frames = 0, maxSpeed = 0; const big: any[] = [];
for (let i = 1; i < rec.length; i++) { const s = Math.hypot(rec[i].cx - rec[i - 1].cx, rec[i].cy - rec[i - 1].cy), dt = rec[i].t - rec[i - 1].t; if (s > 0) { frames++; maxStep = Math.max(maxStep, s); maxSpeed = Math.max(maxSpeed, s / dt * 1000); if (s > 0.5) { jumps++; big.push({ s: +s.toFixed(2), dt: +dt.toFixed(0) }); } } }
console.log('camera: max tiles/s', +maxSpeed.toFixed(2), 'big steps', JSON.stringify(big), '(walk 1.67 t/s, run 3.33 t/s expected)');
const endPos = await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; });
check('walk: reached the clicked tile', endPos.x === start.x + 6 && endPos.y === start.y + 1, JSON.stringify({ start, endPos }));
check('walk: camera follow has no jumps over half a tile', jumps === 0 && frames > 20, `jumps=${jumps} frames=${frames} maxStep=${maxStep.toFixed(3)}`);
const walkSeqs = [...new Set(rec.map(r => r.seq))];
const facing = rec.filter(r => r.tyaw !== undefined).map(r => +(r.tyaw * 180 / Math.PI).toFixed(0));
console.log(JSON.stringify({ frames, maxStep: +maxStep.toFixed(3), jumpsOver0_5Tile: jumps, walkSeqs, targetYawDegSample: [...new Set(facing)].slice(0, 8), start, end: await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; }) }));
// model front: RS player models have their toes at negative model z; the renderer maps front -> GL +z (south) at yaw 0
const front: string = await p.evaluate(() => { const m = (window as any).__scene.actors.entries.get('self').baseGpu.mesh; let maxY = -1e9; for (const y of m.y) maxY = Math.max(maxY, y); const sole: number[] = [], ankle: number[] = []; for (let i = 0; i < m.y.length; i++) { if (m.y[i] > maxY - 6) sole.push(m.z[i]); else if (m.y[i] < maxY - 25 && m.y[i] > maxY - 60) ankle.push(m.z[i]); } const avg = (a: number[]) => a.reduce((x, v) => x + v, 0) / a.length; return avg(sole) < avg(ankle) ? 'toes at -z (front = -z): OK' : 'toes at +z: WRONG'; });
check('player model: toes at -z', front.includes('OK'), front);

// NPCs
const npcs = await p.evaluate(() => { const sc = (window as any).__scene, w = (window as any).__session.world; return [...w.npcs.values()].slice(0, 12).map((n: any) => ({ idx: n.index, id: n.id, x: n.x, y: n.y, dbg: sc.actors.debugOf('n' + n.index) })); });
console.log('npcs', JSON.stringify(npcs));
// NPC walking: sample for 20 s and report any NPC whose position changed along with its seqKey
const track = await p.evaluate(() => new Promise<any>(res => { const sc = (window as any).__scene, w = (window as any).__session.world; const seen: any = {}; const t0 = performance.now(); const f = () => { for (const n of w.npcs.values()) { const d = sc.actors.debugOf('n' + n.index); if (!d) continue; const r = seen['n' + n.index] ??= { id: n.id, moving: new Set(), still: new Set(), yaws: new Set() }; const mv = Math.abs(d.x - d.toX) + Math.abs(d.y - d.toY) > 1e-3; (mv ? r.moving : r.still).add(d.seqKey); r.yaws.add(Math.round(d.yaw * 10)); } if (performance.now() - t0 > 25000) res(Object.fromEntries(Object.entries(seen).map(([k, v]: any) => [k, { id: v.id, moving: [...v.moving], still: [...v.still], yawVariants: v.yaws.size }]))); else requestAnimationFrame(f); }; f(); }));
console.log('npcTrack', JSON.stringify(track));
// combat facing: attack the nearest rat (id 47, option 'Attack' = index 1) and compare yaw with the bearing to the target
const rat = await p.evaluate(() => { const w = (window as any).__session.world; let best: any; for (const n of w.npcs.values()) if (n.id === 47) { const d = Math.hypot(n.x - w.x, n.y - w.y); if (!best || d < best.d) best = { index: n.index, d }; } return best; });
console.log('rat', JSON.stringify(rat));
let lastCombat: any = null;
check('a rat is in range for the combat-facing test', !!rat);
if (rat) {
  await p.evaluate(i => (window as any).__session.npcOption(1, i), rat.index);
  for (let k = 0; k < 4; k++) {
    await p.waitForTimeout(2500);
    const st = await p.evaluate(i => { const sc = (window as any).__scene, w = (window as any).__session.world; const me = sc.actors.debugOf('self'), t = sc.actors.debugOf('n' + i); const n: any = w.npcs.get(i);
      const bearing = (a: any, b: any) => Math.atan2(b.x - a.x, -(b.y - a.y)) * 180 / Math.PI;
      return { faceEntity: w.faceEntity, npcFace: n?.faceEntity, me: me && { x: me.x, y: me.y, yawDeg: +(me.yaw * 180 / Math.PI).toFixed(0), seq: me.seqKey }, npc: t && { x: t.x, y: t.y, yawDeg: +(t.yaw * 180 / Math.PI).toFixed(0), seq: t.seqKey }, bearingMeToNpcDeg: me && t && +bearing(me, t).toFixed(0), bearingNpcToMeDeg: me && t && +bearing(t, me).toFixed(0) }; }, rat.index);
    console.log('combat', JSON.stringify(st)); lastCombat = st;
    if (k === 1) await p.screenshot({ path: 'local/mv-combat.png' });
  }
}
if (lastCombat?.me) { const d = Math.abs((((lastCombat.me.yawDeg - lastCombat.bearingMeToNpcDeg) % 360) + 540) % 360 - 180); check('combat: player faces the rat (face-entity)', lastCombat.faceEntity === rat?.index && d < 50, `yaw=${lastCombat.me.yawDeg} bearing=${lastCombat.bearingMeToNpcDeg}`); }
check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
await b.close();
