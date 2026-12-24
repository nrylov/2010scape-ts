/**
 * Background download of everything a spot animation / projectile can need (definition, model, its materials and their sprites, sequence, frame sets, skeletons) into the
 * persistent cache, as the original client downloads its whole cache behind the game. Without it the first use of a spell waited for up to
 * four round trips in a row, and a short projectile could end before its model arrived. All 2837 spot animations of the cache are ~4.9 MB.
 * Ids are taken alternately from both ends: the classic spell and ammunition graphics have low ids, the later combat graphics high ones.
 * Nothing is kept in memory.
 */
import { decodeContainer } from '../cache/container.ts';
import { splitGroup, type ReferenceTable } from '../cache/reference.ts';
import { decodeModel } from '../scene/model.ts';
import { turn } from '../scene/sched.ts';
import { ByteBuffer } from '../render/texgen/ByteBuffer.ts';
import { ProceduralTexture } from '../render/texgen/ProceduralTexture.ts';
import { decodeSeq } from '../render/actors/anim.ts';
import { decodeSpotAnim } from './defs.ts';

export interface PrefetchCache {
  table(archive: number): Promise<ReferenceTable>;
  /** the stored raw container of a group, fetched and verified if need be; undefined when it cannot be kept */
  raw(archive: number, group: number): Promise<Uint8Array | undefined>;
}

export async function prefetchSpotAssets(cache: PrefetchCache, stop: () => boolean, parallel = 8, stats = { spots: 0, groups: 0 }): Promise<{ spots: number; groups: number }> {
  const done = new Map<string, Promise<Map<number, Uint8Array> | undefined>>();
  const load = (archive: number, group: number, decode: boolean) => {
    const k = `${archive}:${group}`; let p = done.get(k);
    if (!p) {
      p = (async () => {
        const entry = (await cache.table(archive)).groups.get(group); if (!entry) return undefined;
        const raw = await cache.raw(archive, group); if (!raw) return undefined;
        stats.groups++;
        return decode ? splitGroup(await decodeContainer(raw), entry.files) : undefined;
      })().catch(() => undefined);
      done.set(k, p);
    }
    return p;
  };
  const material = async (id: number, seen: Set<number>): Promise<void> => {
    if (seen.has(id)) return; seen.add(id);
    const file = (await load(9, id, true))?.get(0); if (!file) return;
    const t = new ProceduralTexture(new ByteBuffer(file), true);
    await Promise.all([...t.textureDependencies.map(d => material(d, seen)), ...t.spriteDependencies.map(s => load(8, s, false))]);
  };
  const one = async (data: Uint8Array, id: number) => {
    const def = decodeSpotAnim(id, data);
    const model = (async () => {
      if (def.model < 0) return;
      const file = (await load(7, def.model, true))?.get(0); if (!file) return;
      const due = turn(); if (due) await due; // model decoding in the background must not eat frames
      await Promise.all([...new Set([...(decodeModel(file).textures ?? []), ...def.retexture.map(r => r[1])])].filter(m => m >= 0).map(m => material(m, new Set())));
    })();
    if (def.seq >= 0) {
      const file = (await load(20, def.seq >>> 7, true))?.get(def.seq & 127);
      if (file) await Promise.all([...new Set(decodeSeq(def.seq, file).frameIds.map(f => f >>> 16))].map(async set => {
        const frames = await load(0, set, true); if (!frames) return;
        await Promise.all([...new Set([...frames.values()].map(d => (d[1] << 8) | d[2]))].map(base => load(1, base, false)));
      }));
    }
    await model;
    stats.spots++;
  };
  const groups = [...(await cache.table(21)).groups.keys()].sort((a, b) => a - b), running = new Set<Promise<void>>();
  const spots: [number, Uint8Array][] = [];
  for (const g of groups) for (const [f, data] of (await load(21, g, true)) ?? []) spots.push([(g << 8) | f, data]);
  spots.sort((a, b) => a[0] - b[0]);
  for (let lo = 0, hi = spots.length - 1, low = true; lo <= hi; low = !low) {
    if (stop()) return stats;
    const [id, data] = spots[low ? lo++ : hi--];
    const p: Promise<void> = one(data, id).catch(() => {}).finally(() => running.delete(p));
    running.add(p);
    if (running.size >= parallel) await Promise.race(running);
  }
  await Promise.all(running);
  return stats;
}
