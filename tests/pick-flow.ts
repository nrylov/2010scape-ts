/**
 * WebKit accuracy check of model-accurate picking. usage: bun tests/pick-flow.ts [baseUrl]
 * For each entity (NPCs, tree/door/ladder locs, a synthetic ground pile) at several camera yaws/pitches, the entity's own
 * triangles are projected and rasterised in the page; the pointer is then placed on covered pixels (must hit) and on rings
 * 25px outside the covered bounds (must not hit). Reports true-positive / false-positive rates, the bounding-box slack
 * (uncovered pixels inside the screen bounds that still hit; inherent to the client's bounds test) and the cost per pick.
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 438); await p.keyboard.type('pick' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
await p.evaluate(() => { (window as any).__scene.setFollow(undefined); });

// ---- in-page helpers
await p.evaluate(() => {
  const w: any = window, v = w.__view, scene = w.__scene, world = w.__session.world;
  const nextFrame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  w.__pk = {
    nextFrame,
    locsNamed(re: string) {
      const rx = new RegExp(re), out: any[] = [];
      for (const list of scene.data.pickLocs.values()) for (const r of list) { const t = v.picker.defs.loc(r.p.id); if (t && rx.test(t.name ?? '') && r.level === world.plane) out.push({ id: r.p.id, x: r.p.x, y: r.p.y, name: t.name, d: Math.hypot(r.p.x - world.x, r.p.y - world.y) }); }
      return out.sort((a, b) => a.d - b.d);
    },
    /** screen-space coverage of an entity's triangles: Map pixel index -> true, plus bounds */
    coverage(tris: Float64Array, view: any) {
      const W = Math.floor(view.width), H = Math.floor(view.height), m = view.viewProj, cov = new Set<number>();
      let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
      const sc = (x: number, y: number, z: number) => { const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15]; return cw < view.near ? null : [(cx / cw * 0.5 + 0.5) * view.width, (0.5 - cy / cw * 0.5) * view.height]; };
      for (let i = 0; i < tris.length; i += 9) {
        const a = sc(tris[i], tris[i + 1], tris[i + 2]), b2 = sc(tris[i + 3], tris[i + 4], tris[i + 5]), c = sc(tris[i + 6], tris[i + 7], tris[i + 8]);
        if (!a || !b2 || !c) continue;
        const x0 = Math.max(0, Math.floor(Math.min(a[0], b2[0], c[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b2[0], c[0])));
        const y0 = Math.max(0, Math.floor(Math.min(a[1], b2[1], c[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b2[1], c[1])));
        const den = (b2[1] - c[1]) * (a[0] - c[0]) + (c[0] - b2[0]) * (a[1] - c[1]); if (Math.abs(den) < 1e-6) continue;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const l1 = ((b2[1] - c[1]) * (px - c[0]) + (c[0] - b2[0]) * (py - c[1])) / den, l2 = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / den, l3 = 1 - l1 - l2;
          if (l1 >= 0 && l2 >= 0 && l3 >= 0) { cov.add(y * W + x); if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
        }
      }
      return { cov, minX, maxX, minY, maxY, W, H };
    },
    actorTris(id: string) {
      const e = scene.actors.entries.get(id); if (!e || !e.ready) return null;
      const body: any = {}; scene.actors.pickBody(id, body);
      const f = new Float32Array(e.data.buffer, e.data.byteOffset, e.data.byteLength >> 2), cy = Math.cos(body.yaw), sy = Math.sin(body.yaw), out = new Float64Array(e.vertexCount * 3);
      for (let i = 0; i < e.vertexCount; i++) { const x = f[i * 9], y = f[i * 9 + 1], z = f[i * 9 + 2]; out[i * 3] = x * cy + z * sy + body.ox; out[i * 3 + 1] = y + body.oy; out[i * 3 + 2] = -x * sy + z * cy + body.oz; }
      return out;
    },
    locTris(id: number, x: number, y: number) {
      const parts: number[] = [];
      for (const list of scene.data.pickLocs.values()) for (const r of list) if (r.p.id === id && r.p.x === x && r.p.y === y && r.level === world.plane) {
        const m = r.mesh;
        for (let i = 0; i < m.faces * 3; i++) { const gx = r.px + m.x[i], gz = r.pz + m.z[i], gy = r.py + m.y[i] + (r.contour?.type === 1 ? r.contour.heights.floor(gx, gz) - r.py : 0); /* type 1 only (harness approximation) */ parts.push(gx, -gy, -gz); }
      }
      return parts.length ? new Float64Array(parts) : null;
    },
  };
});

const results: any[] = [];
const rect = await p.evaluate(() => { const r = (window as any).__view.sceneCanvas.getBoundingClientRect(); return { l: r.left, t: r.top }; });

async function measure(label: string, kind: 'npc' | 'loc' | 'ground', key: any, trisFn: string, angles: [number, number][]) {
  for (const [yaw, pitch] of angles) {
    await p.evaluate(([yaw, pitch]) => { const c = (window as any).__view.plugins.camera; c.yaw = yaw / (Math.PI * 2) * 2048; c.pitch = pitch / (Math.PI * 2) * 2048; }, [yaw, pitch]);
    await p.evaluate(() => (window as any).__pk.nextFrame());
    const r = await p.evaluate(({ kind, key, trisFn }) => {
      const w: any = window, pk = w.__pk, view = w.__scene.pickView(), picker = w.__view.picker;
      const tris = trisFn === 'actor' ? pk.actorTris(key.aid) : pk.locTris(key.id, key.x, key.y);
      if (!tris) return { skip: 'no geometry' };
      const c = pk.coverage(tris, view);
      if (c.cov.size < 30) return { skip: 'off-screen/tiny', px: c.cov.size };
      const is = (h: any) => kind === 'npc' ? h.kind === 'npc' && h.index === key.index : h.kind === 'loc' && h.id === key.id && h.x === key.x && h.y === key.y;
      const covArr = [...c.cov], rnd = (n: number) => Math.floor(Math.random() * n);
      let tp = 0, nTp = 0, top = 0;
      for (let i = 0; i < 300; i++) { const px = covArr[rnd(covArr.length)], x = px % c.W + 0.5, y = Math.floor(px / c.W) + 0.5; const hits = picker.pick(x, y, undefined); nTp++; if (hits.some(is)) tp++; if (hits.length && is(hits[hits.length - 1])) top++; }
      // slack: uncovered pixels inside the screen bounds that still hit
      let inB = 0, slack = 0;
      for (let i = 0; i < 400; i++) { const x = c.minX + Math.random() * (c.maxX - c.minX), y = c.minY + Math.random() * (c.maxY - c.minY); if (c.cov.has(Math.floor(y) * c.W + Math.floor(x))) continue; inB++; if (picker.pick(x, y, undefined).some(is)) slack++; }
      // outside: ring 25px beyond the covered bounds
      let fp = 0, nFp = 0; const M = 25;
      for (let i = 0; i < 40; i++) { const t = i / 40; for (const [x, y] of [[c.minX - M, c.minY + t * (c.maxY - c.minY)], [c.maxX + M, c.minY + t * (c.maxY - c.minY)], [c.minX + t * (c.maxX - c.minX), c.minY - M], [c.minX + t * (c.maxX - c.minX), c.maxY + M]]) { if (x < 0 || y < 0 || x >= c.W || y >= c.H) continue; nFp++; if (picker.pick(x, y, undefined).some(is)) fp++; } }
      const t0 = performance.now(); for (let i = 0; i < 200; i++) picker.pick(covArr[0] % c.W, 100 + i, undefined); const ms = (performance.now() - t0) / 200;
      const px = covArr[Math.floor(covArr.length / 2)];
      return { covered: c.cov.size, tp: tp / nTp, topOfStack: top / nTp, boxSlackHit: inB ? slack / inB : null, outsideFp: nFp ? fp / nFp : null, nOutside: nFp, msPerPick: +ms.toFixed(3), probe: { x: px % c.W + 0.5, y: Math.floor(px / c.W) + 0.5 } };
    }, { kind, key, trisFn });
    results.push({ label, yaw, pitch, ...r });
    // end to end: pointer over a covered pixel -> hover text names the entity
    if ((r as any).probe) {
      await p.mouse.move(rect.l + (r as any).probe.x, rect.t + (r as any).probe.y); await p.waitForTimeout(250);
      const hover = await p.evaluate(() => (window as any).__view.ui.hoverText);
      results[results.length - 1].hover = hover;
    }
  }
}
const angles: [number, number][] = [[0, 0.75], [1.2, 0.6], [2.6, 0.9], [4.0, 0.5], [5.2, 1.1]];
const info = () => p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y, npcs: [...w.npcs.values()].map((n: any) => ({ index: n.index, id: n.id, x: n.x, y: n.y })) }; });
async function tele(x: number, y: number) { await p.evaluate(c => (window as any).__session.command(c), `tele ${x} ${y}`); await p.waitForTimeout(5000); await p.evaluate(() => (window as any).__scene.setFollow(undefined)); }
const focus = (x: number, y: number) => p.evaluate(([x, y]) => (window as any).__scene.setCamera({ x: x + 0.5, y: y + 0.5 }), [x, y]);

// NPCs
await p.evaluate(() => { const v = (window as any).__view; for (const n of v.session.world.npcs.values()) v.picker.defs.npc(n.id); });
let w0 = await info();
for (const id of [47]) { const n = w0.npcs.find(m => m.id === id); if (n) { await focus(n.x, n.y); await measure(`NPC ${id} (rat)`, 'npc', { index: n.index, aid: 'n' + n.index }, 'actor', angles); } }
await tele(3218, 3224); await p.waitForTimeout(1500);
w0 = await info();
{ const n = w0.npcs.find(m => m.id === 0); if (n) { await focus(n.x, n.y); await measure('NPC 0 (Hans)', 'npc', { index: n.index, aid: 'n' + n.index }, 'actor', angles); } else results.push({ label: 'Hans', skip: 'not found' }); }
// locs
for (const [name, re] of [['tree', '^(Tree|Oak|Willow)$'], ['door', '^(Door|Large door|Gate)$'], ['ladder', '^(Ladder|Staircase)$']] as const) {
  const near = await p.evaluate(re => (window as any).__pk.locsNamed(re).slice(0, 1), re);
  if (!near.length) { results.push({ label: name, skip: 'not loaded near spawn' }); continue; }
  const l = near[0];
  await focus(l.x, l.y);
  await measure(`loc ${name} (${l.name} ${l.id} @${l.x},${l.y})`, 'loc', l, 'loc', angles);
}
// ground pile (synthetic: ground items are not rendered by this client yet, so only self-consistency is checked)
{
  const r = await p.evaluate(() => {
    const w: any = window, world = w.__session.world, scene = w.__scene, picker = w.__view.picker;
    const tx = world.x + 2, ty = world.y + 1; world.groundItems.push({ id: 526, amount: 1, x: tx, y: ty, plane: world.plane });
    const c = scene.tileToScreen(tx + 0.5, ty + 0.5, 12), isG = (h: any) => h.kind === 'ground' && h.x === tx && h.y === ty;
    const inside = picker.pick(c.x, c.y, undefined).some(isG), beside = [[60, 0], [-60, 0], [0, 60], [0, -60]].map(([dx, dy]) => picker.pick(c.x + dx, c.y + dy, undefined).some(isG));
    world.groundItems.pop();
    return { inside, besideAny: beside.some(Boolean) };
  });
  results.push({ label: 'ground pile (synthetic)', ...r });
}
console.log(JSON.stringify({ results, errors }, null, 1));
await b.close();
