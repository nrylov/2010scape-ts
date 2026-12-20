/**
 * Loc coverage per map square: every placement of `l<x>_<y>` (all planes, shapes 0-22) and of the underwater `ul<x>_<y>`, resolved as
 * SceneData.buildSquare does, with the reason when no mesh comes out; cross-checked against what buildSquare actually emitted
 * (pickLocs = baked meshes, animLocs = drawn animated by src/effects). Offline, against the scratch server's JS5 (59310) and the map keys.
 *   usage: bun tests/scene-coverage.ts [name:sx:sy ...]   (default: the three title scenes and seven world places)
 */
import { CacheStream, cacheHandshake, cacheRequest } from '../src/net/js5.ts';
import { CacheRepository } from '../src/cache/repository.ts';
import { SceneData } from '../src/scene/region.ts';
import { MaterialTable } from '../src/scene/materials.ts';
import type { Placement } from '../src/scene/defs.ts';

async function openCache(port = 59310) {
  const key = JSON.parse(await Bun.file(new URL('../local/data/rsa.json', import.meta.url).pathname).text()).js5;
  const pending = new Map<string, (b: Uint8Array) => void>();
  let ready!: () => void; const handshake = new Promise<void>(r => (ready = r));
  const stream = new CacheStream(g => pending.get(`${g.archive}:${g.group}`)?.(g.container), () => ready());
  const socket = await Bun.connect({ hostname: '127.0.0.1', port, socket: { open(s) { s.write(cacheHandshake()); }, data(_, d) { stream.receive(new Uint8Array(d)); }, error() {} } });
  await handshake; socket.write(Uint8Array.of(6, 0, 0, 0));
  const repo = new CacheRepository({ request: (a, g) => new Promise<Uint8Array>((res, rej) => { const k = `${a}:${g}`, t = setTimeout(() => rej(new Error('timeout ' + k)), 20000); pending.set(k, b => { clearTimeout(t); pending.delete(k); res(b); }); socket.write(cacheRequest(a, g)); }) }, key);
  await repo.initialise();
  return { files: (a: number, g: number, k?: readonly number[]) => repo.files(a, g, k), table: (a: number) => repo.table(a), close() { socket.end(); } };
}

const PLACES = process.argv.length > 2 ? process.argv.slice(2) : ['title-1:37:69', 'title-2:53:57', 'title-3:53:58', 'lumbridge:50:50', 'varrock:50:53', 'falador:46:52', 'draynor:48:50', 'al-kharid:51:49', 'port-sarim:47:50', 'barbarian-village:48:54'];
const cache = await openCache();
const keys = new Map<number, number[]>((JSON.parse(await Bun.file(`${process.env.HOME}/Repositories/2010scape/local/assets/623keys.json`).text()) as { mapsquare: number; key: number[] }[]).map(e => [e.mapsquare, e.key]));
const materials = MaterialTable.decode((await cache.files(26, 0)).get(0)!);

/** model types buildSquare asks the def for, per placement shape (see the add() calls there) */
const modelTypes = (shape: number): number[] => shape === 11 ? [10] : shape === 2 ? [2] : shape >= 5 && shape <= 8 ? [4] : [shape];

const rows: string[] = [];
for (const place of PLACES) {
  const [name, sxs, sys] = place.split(':'); const sx = Number(sxs), sy = Number(sys);
  const d = new SceneData(cache as never, { keys, materials });
  await d.prefetch(sx, sy, sx, sy); await d.syncTerrain(sx, sy, sx, sy);
  const reasons = new Map<string, number>(), examples = new Map<string, string>();
  const skip = (r: string, p: Placement) => { reasons.set(r, (reasons.get(r) ?? 0) + 1); if (!examples.has(r)) examples.set(r, `${p.id}@${p.x},${p.y},${p.plane} s${p.shape}`); };
  const classify = async (data: SceneData, list: Placement[], tag: string) => {
    let ok = 0, anim = 0;
    for (const p of list) {
      const base = await data.locType(p.id);
      if (!base) { skip(`${tag}def missing`, p); continue; }
      const t = await data.resolveLoc(p.id);
      if (!t) { skip(`${tag}transform -> -1 (hidden at var state 0)`, p); continue; }
      let drawn = false, why = '';
      for (const mt of modelTypes(p.shape)) {
        const i = t.types ? t.types.indexOf(mt) : -1;
        if (i < 0) { why = `no model type ${mt} in def (types ${JSON.stringify(t.types)})`; continue; }
        const ids = t.models[i];
        if (!ids?.length) { why = 'no models'; continue; }
        const ms = await Promise.all(ids.map(m => data.model(m)));
        if (ms.some(m => !m)) { why = 'model decode failure'; continue; }
        drawn = true;
      }
      if (!drawn) { skip(`${tag}${why}`, p); continue; }
      if (t.seqId >= 0) anim++; else ok++;
    }
    return { ok, anim };
  };
  const surface = await d.placements(sx, sy);
  const bed = d.bedScene(); await bed.prefetch(sx, sy, sx, sy); await bed.syncTerrain(sx, sy, sx, sy);
  const under = await bed.placements(sx, sy);
  const s = await classify(d, surface, ''), u = await classify(bed, under, 'ul: ');
  // what buildSquare really emitted (all four render levels; the underwater scene goes into level 0)
  let baked = 0, animated = 0;
  for (let level = 0; level < 4; level++) {
    await d.buildSquare(sx, sy, level);
    const k = (level << 16) | (sx << 8) | sy;
    baked += d.pickLocs.get(k)?.length ?? 0; animated += d.animLocs.get(k)?.length ?? 0;
  }
  baked += bed.pickLocs.get((sx << 8) | sy)?.length ?? 0;
  const expected = s.ok + u.ok;
  rows.push(`| ${name} (${sx},${sy}) | ${surface.length} + ${under.length} ul | ${s.ok + u.ok} static + ${s.anim + u.anim} animated | ${baked} meshes + ${animated} animated${baked < expected ? ' (fewer meshes than placements: wall corners / decor pairs count once per mesh)' : ''} | ${[...reasons].map(([r, n]) => `${n}x ${r} (e.g. ${examples.get(r)})`).join('; ') || '-'} |`);
  console.log(rows[rows.length - 1]);
}
console.log('\n| scene | placements | resolvable | emitted by buildSquare | skipped (reason, count, example) |\n|---|---|---|---|---|\n' + rows.join('\n'));
cache.close();
