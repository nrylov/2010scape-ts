/**
 * Coplanar-overlap probe for flicker attribution: rebuilds one map square's level mesh in the harness page and lists triangle pairs
 * that lie in the same plane and overlap in area (z-fighting candidates), grouped by tile and material pair; plus the locs on a tile.
 *   usage: bun tests/flicker-probe.ts sx sy [tileX tileY] [baseUrl]
 */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';

const [sx, sy, tx, ty] = process.argv.slice(2, 6).map(Number);
const base = process.argv[6] ?? 'http://127.0.0.1:59345/render.html';
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const browser = await webkit.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
await page.goto(`${base}?still&rx=${sx}&ry=${sy}&radius=0`);
await page.waitForFunction(() => (window as any).__ready || (window as any).__bootError, null, { timeout: 180000 });
const res = await page.evaluate(async ({ sx, sy, tx, ty, mats }) => {
  const s = (window as any).__scene, d = s.data;
  const locs: string[] = [];
  if (tx) for (const p of await d.effectivePlacements(sx, sy)) if (Math.abs(p.x - tx) <= 1 && Math.abs(p.y - ty) <= 1) { const t = await d.resolveLoc(p.id); locs.push(`${p.x},${p.y} p${p.plane} id${p.id} ${t?.name} shape${p.shape} rot${p.rotation} models=${JSON.stringify(t?.models)} types=${JSON.stringify(t?.types)}`); }
  // all four render levels in one list (faces of different level meshes can coincide too); level of a triangle in lv
  const meshes = []; for (let l = 0; l < 4; l++) meshes.push(await d.buildSquare(sx, sy, l));
  const total = meshes.reduce((n, m) => n + m.data.byteLength, 0), all = new Uint8Array(total), tags = new Uint16Array(total / 36), lv = new Uint8Array(total / 108);
  { let o = 0, v = 0; meshes.forEach((m, l) => { all.set(m.data, o); tags.set(m.tags, v); lv.fill(l, v / 3, (v + m.totalVertices) / 3); o += m.data.byteLength; v += m.totalVertices; }); }
  const f32 = new Float32Array(all.buffer), u16 = new Uint16Array(all.buffer);
  const nt = tags.length / 3;
  // plane key: quantised normal + offset
  const groups = new Map<string, number[]>();
  const P = (v: number) => [f32[v * 9], f32[v * 9 + 1], f32[v * 9 + 2]];
  for (let t = 0; t < nt; t++) {
    const a = P(t * 3), b = P(t * 3 + 1), c = P(t * 3 + 2);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz); if (l < 1e-3) continue;
    nx /= l; ny /= l; nz /= l;
    const dd = nx * a[0] + ny * a[1] + nz * a[2];
    // canonical orientation: either facing counts (back-to-back faces do not fight with culling, so keep the sign)
    const key = `${Math.round(nx * 200)},${Math.round(ny * 200)},${Math.round(nz * 200)},${Math.round(dd / 1.5)},${Math.floor((a[0] + b[0] + c[0]) / 384)},${Math.floor((a[2] + b[2] + c[2]) / 384)}`; // + tile of the centroid
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(t);
  }
  const listMats = mats;
  const listed: string[] = [];
  if (listMats && tx) for (let t = 0; t < nt; t++) {
    const m = u16[t * 3 * 18 + 16] - 1; if (!listMats.includes(m)) continue;
    const tg = tags[t * 3], X = sx * 64 + (tg & 63), Y = sy * 64 + (tg >> 6); if (Math.abs(X - tx) > 2 || Math.abs(Y - ty) > 2) continue;
    const a = P(t * 3), b = P(t * 3 + 1), c = P(t * 3 + 2);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    listed.push(`L${lv[t]} ${X},${Y} m${m} n=${nx.toFixed(3)},${ny.toFixed(3)},${nz.toFixed(3)} d=${(nx * a[0] + ny * a[1] + nz * a[2]).toFixed(1)} v=${[a, b, c].map(p => p.map(q => q.toFixed(0)).join('/')).join(' ')}`);
  }
  const report = new Map<string, number>(); const tilesOf = new Map<string, Map<string, number>>();
  let pairs = 0;
  const tri2 = (t: number, ax: number[], ay: number[], [i, j]: number[]) => { for (let k = 0; k < 3; k++) { const p = P(t * 3 + k); ax[k] = p[i]; ay[k] = p[j]; } };
  const overlap = (t1: number, t2: number, n: number[]) => {
    const ab = Math.abs(n[0]) > Math.abs(n[1]) ? (Math.abs(n[0]) > Math.abs(n[2]) ? [1, 2] : [0, 1]) : (Math.abs(n[1]) > Math.abs(n[2]) ? [0, 2] : [0, 1]);
    const ax: number[] = [], ay: number[] = [], bx: number[] = [], by: number[] = [];
    tri2(t1, ax, ay, ab); tri2(t2, bx, by, ab);
    // test centroids of a few interior points of t1 inside t2 (shrunken)
    const inside = (x: number, y: number, X: number[], Y: number[]) => { let s = 0; for (let k = 0; k < 3; k++) { const k2 = (k + 1) % 3; const c = (X[k2] - X[k]) * (y - Y[k]) - (Y[k2] - Y[k]) * (x - X[k]); if (Math.abs(c) < 1e-3) return false; s += c > 0 ? 1 : -1; } return Math.abs(s) === 3; };
    const ws = [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]];
    for (const w of ws) { const x = w[0] * ax[0] + w[1] * ax[1] + w[2] * ax[2], y = w[0] * ay[0] + w[1] * ay[1] + w[2] * ay[2]; if (inside(x, y, bx, by)) return true; }
    for (const w of ws) { const x = w[0] * bx[0] + w[1] * bx[1] + w[2] * bx[2], y = w[0] * by[0] + w[1] * by[1] + w[2] * by[2]; if (inside(x, y, ax, ay)) return true; }
    return false;
  };
  for (const [key, list] of groups) {
    if (list.length < 2 || list.length > 400) continue;
    const n = key.split(',').slice(0, 3).map(Number);
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const t1 = list[i], t2 = list[j];
      if (!overlap(t1, t2, n)) continue;
      pairs++;
      const m1 = u16[t1 * 3 * 18 + 16] - 1, m2 = u16[t2 * 3 * 18 + 16] - 1, f1 = u16[t1 * 3 * 18 + 17], f2 = u16[t2 * 3 * 18 + 17];
      const tg = tags[t1 * 3], tile = `${(sx * 64) + (tg & 63)},${(sy * 64) + (tg >> 6)}`;
      const kind = (f: number) => (f & 4 ? 'ground' : 'loc') + (f & 1 ? '/water' : '');
      const k = `L${lv[t1]} ${kind(f1)} m${m1} x L${lv[t2]} ${kind(f2)} m${m2} ny=${(n[1] / 200).toFixed(2)}`;
      report.set(k, (report.get(k) ?? 0) + 1);
      const tl = tilesOf.get(k) ?? tilesOf.set(k, new Map()).get(k)!; tl.set(tile, (tl.get(tile) ?? 0) + 1);
      if (tx && Math.abs((sx * 64 + (tg & 63)) - tx) <= 1 && Math.abs((sy * 64 + (tg >> 6)) - ty) <= 1) report.set('@' + tile + ' ' + k, (report.get('@' + tile + ' ' + k) ?? 0) + 1);
    }
  }
  return { locs, listed, triangles: nt, pairs, top: [...report.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, n]) => [k + '  tiles ' + [...(tilesOf.get(k)?.entries() ?? [])].sort((a, b) => b[1] - a[1]).slice(0, 4).map(e => e.join(':')).join(' '), n] as [string, number]) };
}, { sx, sy, tx, ty, mats: process.env.MATS ? process.env.MATS.split(',').map(Number) : undefined });
console.log(res.locs.join('\n')); console.log(res.listed.join('\n'));
console.log('triangles', res.triangles, 'coplanar overlapping pairs', res.pairs);
for (const [k, n] of res.top) console.log(String(n).padStart(6), k);
await browser.close();
