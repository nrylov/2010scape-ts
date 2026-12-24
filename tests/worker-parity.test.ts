/**
 * Worker meshing parity: a map-square level meshed by a scene worker (src/workers, real Worker thread) must be byte-identical to the
 * main-thread path (SceneData.buildSquare + bucketIntoCells): vertex buffer, cells, triangle tags, shadow map, material ids, and the side
 * outputs the main thread installs (picking entries with their loc meshes, animated locs, multi-state loc deps). Covers ground + upper
 * levels, the underwater scene (Draynor/Lumbridge river), a live loc override and the var state. Needs the scratch server's JS5 (59310)
 * and the map keys; skipped when they are unavailable.
 */
import { test, expect } from 'bun:test';
import { existsSync } from 'node:fs';
import { CacheStream, cacheHandshake, cacheRequest } from '../src/net/js5.ts';
import { CacheRepository } from '../src/cache/repository.ts';
import { SceneData, type LocMesh } from '../src/scene/region.ts';
import { MaterialTable } from '../src/scene/materials.ts';
import { bucketIntoCells } from '../src/scene/mesh.ts';
import { ScenePool } from '../src/workers/pool.ts';
import { installBuild, type BuildState } from '../src/workers/scene-wire.ts';
import { TextureSource } from '../src/render/texture-source.ts';

const RSA = new URL('../local/data/rsa.json', import.meta.url).pathname, KEYS = `${process.env.HOME}/Repositories/2010scape/local/assets/623keys.json`;

async function openCache(port = 59310) {
  const key = JSON.parse(await Bun.file(RSA).text()).js5;
  const pending = new Map<string, (b: Uint8Array) => void>();
  let ready!: () => void; const handshake = new Promise<void>(r => (ready = r));
  const stream = new CacheStream(g => pending.get(`${g.archive}:${g.group}`)?.(g.container), () => ready());
  const socket = await Bun.connect({ hostname: '127.0.0.1', port, socket: { open(s) { s.write(cacheHandshake()); }, data(_, d) { stream.receive(new Uint8Array(d)); }, error() {} } });
  await handshake; socket.write(Uint8Array.of(6, 0, 0, 0));
  const inflight = new Map<string, Promise<Uint8Array>>();
  const request = (a: number, g: number) => {
    const k = `${a}:${g}`; let p = inflight.get(k);
    if (!p) { p = new Promise<Uint8Array>((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + k)), 30000); pending.set(k, b => { clearTimeout(t); pending.delete(k); inflight.delete(k); res(b); }); socket.write(cacheRequest(a, g)); }); inflight.set(k, p); }
    return p;
  };
  const repo = new CacheRepository({ request }, key, null);
  await repo.initialise();
  return { repo, cache: { files: (a: number, g: number, k?: readonly number[]) => repo.files(a, g, k), table: (a: number) => repo.table(a), remote: () => repo.remote() }, close() { socket.end(); } };
}

const reachable = existsSync(RSA) && existsSync(KEYS) && await new Promise<boolean>(res => { Bun.connect({ hostname: '127.0.0.1', port: 59310, socket: { open(s) { s.end(); res(true); }, data() {}, error() { res(false); }, connectError() { res(false); } } }).catch(() => res(false)); });

const sameBytes = (a: ArrayBufferView | undefined, b: ArrayBufferView | undefined) => {
  if (!a || !b) return a === b;
  const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
};
// the worker transports pick-only meshes (corner positions, scene/region.ts pickOnlyMesh): the fields main-thread picking reads
const meshBytes = (m: LocMesh) => [m.x, m.y, m.z];

test.skipIf(!reachable)('worker build output and textures are byte-identical to the main-thread path', async () => {
  const { cache, close } = await openCache();
  const keys = new Map<number, number[]>((JSON.parse(await Bun.file(KEYS).text()) as { mapsquare: number; key: number[] }[]).map(e => [e.mapsquare, e.key]));
  const materials = MaterialTable.decode((await cache.files(26, 0)).get(0)!);
  const varps = new Map<number, number>([[1, 3]]), varbits = new Map<number, number>();
  const opts = () => ({ keys, materials, varp: (id: number) => varps.get(id) ?? 0, varbit: (id: number) => varbits.get(id), vars: () => ({ varps, varbits }) });
  const pool = new ScenePool(cache.remote(), 2, () => new Worker(new URL('../src/workers/scene-worker.ts', import.meta.url).href));
  const viaWorker = new SceneData(cache, opts());
  const client = pool.client((k, m) => viaWorker.adoptLocMesh(k, m));
  // (square, level); Lumbridge 50_50 has the river (underwater scene) and an upper floor, Varrock 50_53 has every level, Draynor 48_50 water
  const cases: [number, number, number][] = [[50, 50, 0], [50, 50, 1], [50, 53, 0], [50, 53, 2], [48, 50, 0]];
  let compared = 0, textures = 0;
  for (const [sx, sy, level] of cases) {
    const main = new SceneData(cache, opts());
    // a live override on the square (ObjectRemove of its first loc) on both paths
    await main.prefetch(sx - 1, sy - 1, sx + 1, sy + 1); await main.syncTerrain(sx, sy, sx, sy);
    await viaWorker.prefetch(sx - 1, sy - 1, sx + 1, sy + 1); await viaWorker.syncTerrain(sx, sy, sx, sy);
    const first = (await main.effectivePlacements(sx, sy)).find(p => main.levelOf(p.plane, p.x, p.y) === level);
    await viaWorker.effectivePlacements(sx, sy);
    if (first) for (const d of [main, viaWorker]) d.setLive({ ...first, removed: true });
    const m = await main.buildSquare(sx, sy, level);
    const ref = m.totalVertices ? await bucketIntoCells(m.data, m.opaqueVertices, m.totalVertices, m.tags) : undefined;
    const state: BuildState = { key: keys.get((sx << 8) | sy), live: viaWorker.liveEntries(sx, sy), border: await viaWorker.borderOccluders(sx, sy), dyn: undefined, varps, varbits, animForce: [], shadows: true, underwaterScene: true, shadowLight: main.shadowLight, materials: true };
    const { result: r } = await pool.build(client, sx, sy, level, state);
    installBuild(viaWorker, r);
    expect(!!r.mesh).toBe(!!ref);
    if (ref && r.mesh) {
      expect(r.mesh.totalVertices).toBe(m.totalVertices); expect(r.mesh.opaqueVertices).toBe(m.opaqueVertices);
      expect(r.mesh.minY).toBe(m.minY); expect(r.mesh.maxY).toBe(m.maxY);
      expect(sameBytes(r.mesh.data, ref.data)).toBe(true);
      expect(sameBytes(r.triTags, ref.triTags)).toBe(true);
      expect(JSON.stringify(r.cells)).toBe(JSON.stringify(ref.cells));
      expect(sameBytes(r.mesh.shadow, m.shadow)).toBe(true);
      expect(JSON.stringify(r.mesh.emitters ?? null)).toBe(JSON.stringify(m.emitters ?? null));
    }
    const k = (level << 16) | (sx << 8) | sy;
    expect(JSON.stringify(viaWorker.locDeps.get(k))).toBe(JSON.stringify(main.locDeps.get(k)));
    const strip = (l: { contour: unknown }[] | undefined) => JSON.stringify((l ?? []).map(({ contour, ...rest }) => ({ ...rest, c: contour ? { ...(contour as object), heights: undefined } : null })), (_, v) => (ArrayBuffer.isView(v) ? Array.from(v as Uint8Array).join(',') : v));
    expect(strip(viaWorker.animLocs.get(k))).toBe(strip(main.animLocs.get(k)));
    const pa = viaWorker.pickLocs.get(k) ?? [], pb = main.pickLocs.get(k) ?? [];
    expect(pa.length).toBe(pb.length);
    for (let i = 0; i < pa.length; i++) {
      expect(JSON.stringify([pa[i].p, pa[i].px, pa[i].py, pa[i].pz, pa[i].level])).toBe(JSON.stringify([pb[i].p, pb[i].px, pb[i].py, pb[i].pz, pb[i].level]));
      const ma = meshBytes(pa[i].mesh), mb = meshBytes(pb[i].mesh);
      for (let j = 0; j < ma.length; j++) expect(sameBytes(ma[j], mb[j])).toBe(true);
      expect(pa[i].mesh.faces).toBe(pb[i].mesh.faces); expect(pa[i].mesh.pickOnly).toBe(true);
      // contours evaluate to the same heights on the main thread
      if (pb[i].contour) { const c = pa[i].contour!, d = pb[i].contour!; expect(c.heights.floor(c.px + 37, c.pz - 21)).toBe(d.heights.floor(d.px + 37, d.pz - 21)); }
    }
    compared += m.totalVertices;
    // material textures the level references: worker-generated pixels equal the main-thread generator's (TextureAtlas path)
    const local = new TextureSource(cache, materials);
    for (const id of (r.wanted ?? []).slice(0, 10)) {
      const md = materials.get(id), size = md?.small ? 64 : 128;
      const [a, b] = await Promise.all([pool.texture(id, size, md ? md.flipV : undefined, 0.7), local.generateArgb(id, size, md ? md.flipV : undefined, 0.7)]);
      expect(sameBytes(a ?? undefined, b ?? undefined)).toBe(true);
      textures++;
    }
  }
  expect(textures).toBeGreaterThan(10);
  expect(compared).toBeGreaterThan(100000);
  close();
}, 240000);
