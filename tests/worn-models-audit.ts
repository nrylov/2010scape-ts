/**
 * Audit every wearable item's worn models (both genders) against the cache on the scratch JS5 port: decode, vertex-index range,
 * finite coordinates / UVs, texture mapping consistency, every referenced material resolves in archive 9, retexture targets valid.
 * usage: bun tests/worn-models-audit.ts [itemId...]   (no ids: all wearable items; prints an offender table)
 */
import { openCache } from './audio-cache.ts';
import { ActorModels, parseItem } from '../src/render/actors/defs.ts';
import { validateTextureMappings } from '../src/scene/model.ts';

export interface WornRow { id: number; gender: string; cause: string }
export async function auditWorn(cache: NonNullable<Awaited<ReturnType<typeof openCache>>>, only?: number[]) {
  const am = new ActorModels(cache as any) as any;
  const ids: number[] = only ?? await am.loadWearableIds();
  const matOk = new Map<number, boolean>();
  const material = async (id: number) => { if (!matOk.has(id)) matOk.set(id, !!(await cache.files(9, id)).get(0)); return matOk.get(id)!; };
  const usedMaterials = new Map<number, number[]>();
  const rows: WornRow[] = [];
  let checked = 0;
  for (const id of ids) {
    let item;
    try { item = await am.wearableItem(id); } catch (e) { rows.push({ id, gender: '-', cause: 'item: ' + e }); continue; }
    for (const gender of ['m', 'f']) {
      const list: number[] = gender === 'm' ? item.maleModels : item.femaleModels;
      const offset = gender === 'm' ? item.maleOffset : item.femaleOffset;
      for (const mid of list) {
        checked++;
        try {
          const base = await am.model(mid);
          const m = await am.recolored(base, item.recolors, item.retextures, offset);
          const probs: string[] = [];
          const nv = m.x.length;
          for (let f = 0; f < m.a.length; f++) if (m.a[f] >= nv || m.b[f] >= nv || m.c[f] >= nv || m.a[f] < 0 || m.b[f] < 0 || m.c[f] < 0) { probs.push('face index out of range'); break; }
          for (const v of [m.x, m.y, m.z]) for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i])) { probs.push('non-finite vertex'); break; }
          probs.push(...validateTextureMappings(m).slice(0, 2));
          if (m.textures) for (const t of new Set<number>(m.textures)) if (t >= 0) { (usedMaterials.get(t) ?? usedMaterials.set(t, []).get(t)!).push(id); if (!(await material(t))) probs.push(`material ${t} missing`); }
          for (const [, to] of item.retextures) if (to !== 65535 && to >= 0 && !(await material(to))) probs.push(`retexture target ${to} missing`);
          if (!m.a.length) probs.push('empty model');
          for (const p of probs) rows.push({ id, gender, cause: `model ${mid}: ${p}` });
        } catch (e) { rows.push({ id, gender, cause: `model ${mid}: ${String(e).slice(0, 80)}` }); }
      }
    }
  }
  return { ids, rows, checked, usedMaterials };
}

if (import.meta.main) {
  const cache = await openCache(); if (!cache) throw new Error('scratch JS5 unreachable');
  const only = process.argv.length > 2 ? process.argv.slice(2).map(Number) : undefined;
  const { ids, rows, checked, usedMaterials } = await auditWorn(cache, only);
  const byCause = new Map<string, number[]>();
  for (const r of rows) { const k = r.cause.replace(/model \d+: /, '').replace(/\d+/g, 'N'); (byCause.get(k) ?? byCause.set(k, []).get(k)!).push(r.id); }
  console.log(`checked ${checked} worn models of ${ids.length} items; offenders ${new Set(rows.map(r => r.id)).size}`);
  for (const [k, v] of byCause) console.log(String(v.length).padStart(5), k, [...new Set(v)].slice(0, 60).join(','));
  if (only) for (const r of rows) console.log(r.id, r.gender, r.cause);
  else await Bun.write('local/worn/materials.json', JSON.stringify([...usedMaterials].map(([m, v]) => [m, [...new Set(v)].slice(0, 5)])));
  cache.close();
}
