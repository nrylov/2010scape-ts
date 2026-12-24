/**
 * Scene worker: meshes map-square levels off the main thread with the very same SceneData.buildSquare + bucketIntoCells code the main
 * thread runs (byte-identical output, see tests/worker-parity.test.ts). Its cache is a CacheRepository of its own: raw containers come over
 * the main thread's JS5 connection (or this worker's IndexedDB store), and decompression (gzip / bzip2), XTEA, checksum verification and all
 * definition / model decoding happen here. One SceneData per renderer ("client"); the main thread sends the state a build reads with each
 * build (live locs, var state, composed squares) and evictions as squares leave the window.
 */
import { CacheRepository } from '../cache/repository.ts';
import type { GroupStore } from '../cache/store.ts';
import { SceneData, pickOnlyMesh, type LocMesh } from '../scene/region.ts';
import { MaterialTable } from '../scene/materials.ts';
import { bucketIntoCells, recycleVertexBuffer, vertexPoolStats } from '../scene/mesh.ts';
import { setSliceBudget } from '../scene/sched.ts';
import { budget, setLowMemory } from '../render/budget.ts';
import { TextureSource } from '../render/texture-source.ts';
import { bunzip2 } from '../cache/bzip2.ts';
import { createStorageHost } from '../cache/storage-host.ts';
import { CacheConnection } from '../net/js5.ts';
import { wireContour, type BuildState, type FromWorker, type ToWorker, type WireAnim, type WireBuild, type WireContour } from './scene-wire.ts';

/** sync time per prof.ts bucket inside this worker (decode, decompression, meshing), reported with each build */
const prof: Record<string, number> = {};
(globalThis as { __perf?: unknown }).__perf = { add(name: string, ms: number) { prof[name] = (prof[name] ?? 0) + ms; } };
const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
/** WebKit: the persistent store lives in this worker too (src/workers/shared.ts); idle elsewhere */
const storage = createStorageHost((m, transfer = []) => post({ t: 'storage', m }, transfer));
// nothing else runs in this thread: long slices (yields still let raw-container responses in)
setSliceBudget(40);

let repo: CacheRepository | undefined;
let ready: Promise<number> | undefined;
let rawId = 0;
const storeWait = new Map<number, (b: Uint8Array | undefined) => void>();
let ownState = (): string => 'none';
const rawWait = new Map<number, { resolve: (b: Uint8Array) => void; reject: (e: Error) => void }>();
const cache = {
  table: async (a: number) => { await ready; return repo!.table(a); },
  files: async (a: number, g: number, k?: readonly number[]) => { await ready; return repo!.files(a, g, k); },
};
interface Client { data: SceneData; keys: Map<number, readonly number[]>; sent: Set<string>; materials?: Promise<MaterialTable | undefined>; vars: { varps: ReadonlyMap<number, number>; varbits: ReadonlyMap<number, number> } }
const clients = new Map<number, Client>();
function client(id: number): Client {
  let c = clients.get(id);
  if (!c) {
    const keys = new Map<number, readonly number[]>();
    const vars = { varps: new Map(), varbits: new Map() } as Client['vars'];
    const data = new SceneData(cache, { keys, varp: v => c!.vars.varps.get(v) ?? 0, varbit: v => c!.vars.varbits.get(v) });
    data.fanOut = 1024;
    c = { data, keys, sent: new Set(), vars };
    clients.set(id, c);
  }
  return c;
}

/** One build after another per worker (the pool never sends a second before the first answered, but evictions may interleave). */
let queue: Promise<void> = Promise.resolve();

async function build(m: Extract<ToWorker, { t: 'build' }>) {
  const t0 = performance.now(), c = client(m.client), d = c.data, s: BuildState = m.state, sq = (m.sx << 8) | m.sy;
  const diag0 = d.diagnostics.length, bedDiag0 = d.bedScene().diagnostics.length;
  if (s.key) c.keys.set(sq, s.key); else c.keys.delete(sq);
  c.vars = { varps: s.varps, varbits: s.varbits };
  if (s.materials && !d.options.materials) d.options.materials = await (c.materials ??= cache.files(26, 0).then(f => MaterialTable.decode(f.get(0)!)).catch(() => undefined));
  d.shadows = s.shadows; d.underwaterScene = s.underwaterScene; d.shadowLight = s.shadowLight;
  d.animForce.clear(); for (const f of s.animForce) d.animForce.add(f);
  d.setLiveEntries(m.sx, m.sy, s.live);
  d.setDynamicInputs(s.dyn, m.sx, m.sy); d.borderInput = s.border;
  await d.prefetch(m.sx, m.sy, m.sx, m.sy); await d.syncTerrain(m.sx, m.sy, m.sx, m.sy);
  await d.warmModels(m.sx, m.sy, m.level); // the I/O part (definitions, models), timed apart from the meshing
  const tIo = performance.now();
  const bed = d.bedScene(), bedBefore = bed.animLocs.get(sq);
  const mesh = await d.buildSquare(m.sx, m.sy, m.level);
  const k = (m.level << 16) | sq;
  // side outputs
  const bedList = m.level === 0 ? bed.animLocs.get(sq) : undefined, bedSet = new Set(bedList ?? []);
  void bedBefore;
  const anim = d.animLocs.get(k);
  const wanim: WireAnim[] | null = anim ? anim.map(a => ({ p: a.p, lt: a.lt, modelType: a.modelType, rotation: a.rotation, px: a.px, py: a.py, pz: a.pz, level: a.level, contour: wireContour(a.contour, a.p.plane, bedSet.has(a)) })) : null;
  const pickRaw = d.pickLocs.get(k) ?? [];
  const pick = new Int32Array(pickRaw.length * 10), pickKeys: string[] = [], keyIndex = new Map<string, number>(), pickContours: [number, WireContour][] = [];
  const fresh: [string, LocMesh][] = [];
  pickRaw.forEach((r, i) => {
    const key = d.locMeshKeys.get(r.mesh)!;
    let mi = keyIndex.get(key);
    if (mi === undefined) { keyIndex.set(key, mi = pickKeys.length); pickKeys.push(key); if (!c.sent.has(key)) { c.sent.add(key); fresh.push([key, pickOnlyMesh(r.mesh)]); } }
    const o = i * 10;
    pick[o] = r.p.id; pick[o + 1] = r.p.x; pick[o + 2] = r.p.y; pick[o + 3] = r.p.plane; pick[o + 4] = r.p.shape; pick[o + 5] = r.p.rotation; pick[o + 6] = r.px; pick[o + 7] = r.py; pick[o + 8] = r.pz; pick[o + 9] = mi;
    const wc = wireContour(r.contour, r.p.plane, false); if (wc) pickContours.push([i, wc]);
  });
  // new loc meshes for main-thread picking, in ~1 MB messages (each is one structured-clone task on the main thread)
  for (let i = 0; i < fresh.length;) {
    const list: [string, LocMesh][] = []; let bytes = 0;
    while (i < fresh.length && (bytes < 1 << 20 || !list.length)) { bytes += fresh[i][1].faces * 36; list.push(fresh[i++]); }
    post({ t: 'meshes', client: m.client, list });
  }
  const out: WireBuild = { sx: m.sx, sy: m.sy, level: m.level, deps: d.locDeps.get(k) ?? [], anim: wanim, pick, pickKeys, pickContours, diagnostics: [...d.diagnostics.slice(diag0), ...bed.diagnostics.slice(bedDiag0)], ms: 0 }; // only what this build reported
  if (d.diagnostics.length > 100) d.diagnostics.length = 0; if (bed.diagnostics.length > 100) bed.diagnostics.length = 0;
  // the worker keeps none of the per-build outputs (the main thread owns them)
  d.locDeps.delete(k); d.animLocs.delete(k); d.pickLocs.delete(k); if (m.level === 0) { bed.animLocs.delete(sq); bed.pickLocs.delete(sq); bed.locDeps.delete(sq); }
  const transfer: Transferable[] = [pick.buffer];
  if (mesh.totalVertices > 0) {
    const built = mesh.data, { data, cells, triTags } = await bucketIntoCells(mesh.data, mesh.opaqueVertices, mesh.totalVertices, mesh.tags);
    recycleVertexBuffer(built.buffer);
    // TextureAtlas.prepare's scan: material id + 1 at u16 16, blend material + 1 in the flag bits
    const u16 = new Uint16Array(data.buffer, data.byteOffset, data.byteLength >> 1), seen = new Uint8Array(65536), wanted: number[] = [];
    for (let i = 16; i < u16.length; i += 18) { const mm = u16[i]; if (mm && !seen[mm]) { seen[mm] = 1; wanted.push(mm - 1); } const b = (u16[i + 1] >> 3) & 1023; if (b && !seen[b]) { seen[b] = 1; wanted.push(b - 1); } }
    const { tags: _t, data: _d, ...rest } = mesh; void _t; void _d;
    out.mesh = { ...rest, data }; out.cells = cells; out.triTags = triTags; out.wanted = wanted;
    transfer.push(data.buffer); if (triTags) transfer.push(triTags.buffer); if (mesh.shadow) transfer.push(mesh.shadow.buffer);
  } else recycleVertexBuffer(mesh.data.buffer);
  d.trimCaches(budget.workerModels, budget.workerMeshes); // keeps `sent`: the main thread still holds what it was sent (it tells us when it drops meshes, 'forget')
  out.ms = performance.now() - t0; out.ioMs = tIo - t0; out.prof = { ...prof };
  post({ t: 'built', id: m.id, result: out }, transfer);
}

/** material textures: the atlas' definitions + generator (render/texture-source.ts), not queued behind builds */
let textures: Promise<TextureSource> | undefined;
async function texture(m: Extract<ToWorker, { t: 'tex' }>) {
  let argb: Int32Array | null = null;
  const t0 = performance.now(); let t1 = t0;
  try {
    const src = await (textures ??= cache.files(26, 0).then(f => MaterialTable.decode(f.get(0)!), () => undefined).then(mt => new TextureSource(cache, mt)));
    t1 = performance.now();
    argb = await src.generateArgb(m.tex, m.size, m.flipV, m.brightness);
  } catch { argb = null; }
  const ms = performance.now() - t0;
  if (ms > 3000) console.warn(`scene worker: texture ${m.tex} took ${ms.toFixed(0)} ms (source ${(t1 - t0).toFixed(0)} ms, ready=${!!repo})`);
  post({ t: 'tex', id: m.id, argb }, argb ? [argb.buffer] : []);
}

post({ t: 'hello' }); // started (the pool's startup watchdog)
self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  switch (m.t) {
    // the page's own cache reads queue here: builds yield more often than in a worker that only meshes
    case 'storage': if (m.m.t === 'init') setSliceBudget(8); void storage.handle(m.m); break;
    case 'init': {
      post({ t: 'hello' }); // a worker started earlier by the storage already said hello to nobody
      setLowMemory(!!m.lowMemory, m.lean ?? 0);
      CacheRepository.groupByteLimit = m.lowMemory ? 16 << 20 : 64 << 20;
      const viaMain = (archive: number, group: number) => new Promise<Uint8Array>((resolve, reject) => { const id = ++rawId; rawWait.set(id, { resolve, reject }); post({ t: 'raw', id, archive, group }); });
      // A JS5 connection of this worker's own (same relay): no main-thread hop per container. Any failure of it (refused, closed, timed
      // out) falls back to the main thread's connection for that request and every later one.
      let own: CacheConnection | undefined;
      const drop = (e: unknown) => { if (own) console.warn('scene worker: own JS5 connection dropped, using the page connection:', (e as Error)?.message ?? e); own = undefined; };
      if (m.socket) try { own = new CacheConnection(m.socket, () => {}, 8000); own.ready.catch(drop); } catch (e) { drop(e); }
      ownState = () => (own ? 'open' : 'dropped');
      const source = { request: (archive: number, group: number) => (archive === 255 && group === 255) || !own ? viaMain(archive, group) : own.request(archive, group).catch(e => { drop(e); return viaMain(archive, group); }) };
      // the persistent store lives on the main thread (see CacheRepository.remote): lookups / writes are messages
      const store: GroupStore | null = m.store && !m.nocache ? {
        stats: { hits: 0, misses: 0, writes: 0, errors: 0 },
        get: (archive, group, crc, version) => storage.open ? storage.read(archive, group, version) : new Promise<Uint8Array | undefined>(resolve => { const id = ++rawId; storeWait.set(id, resolve); post({ t: 'sget', id, archive, group, crc, version }); }),
        put: (archive, group, crc, raw, version) => { if (storage.open) { void storage.handle({ t: 'put', archive, group, version, raw }); return; } const copy = raw.slice(); post({ t: 'sput', archive, group, crc, version, raw: copy }, [copy.buffer]); },
      } : null;
      repo = new CacheRepository(source, m.key, store);
      ready = repo.initialise(); ready.catch(() => {});
      break;
    }
    case 'raw': { const w = rawWait.get(m.id); rawWait.delete(m.id); if (!w) break; if (m.raw) w.resolve(m.raw); else w.reject(new Error(m.err ?? 'raw request failed')); break; }
    case 'build': queue = queue.then(() => build(m)).catch(err => post({ t: 'built', id: m.id, err: String((err as Error)?.stack ?? err) })); break;
    case 'evict': queue = queue.then(() => { const c = clients.get(m.client); if (!c) return; c.data.evictSquare(m.sx, m.sy); c.data.bedScene().evictSquare(m.sx, m.sy); c.keys.delete((m.sx << 8) | m.sy); }); break;
    case 'sget': { const r = storeWait.get(m.id); storeWait.delete(m.id); r?.(m.raw); break; }
    case 'probe': post({ t: 'probe', info: { ready: !!repo, rawWaiting: rawWait.size, own: ownState(), repo: repo?.stats, store: repo?.storeStats, clients: clients.size, quiet: m.quiet, vertexPool: vertexPoolStats(), caches: [...clients.values()].map(c => c.data.cacheStats()), groups: repo?.groupStats() } }); break;
    case 'forget': { const c = clients.get(m.client); if (c) for (const k of m.keys) c.sent.delete(k); break; }
    case 'dispose': queue = queue.then(() => { clients.delete(m.client); }); break;
    case 'recycle': recycleVertexBuffer(m.buf); break;
    case 'tex': void texture(m); break;
    case 'bunzip': { try { const out = bunzip2(m.payload, m.length); post({ t: 'bunzip', id: m.id, out }, [out.buffer]); } catch (err) { post({ t: 'bunzip', id: m.id, err: String(err) }); } break; }
  }
};
