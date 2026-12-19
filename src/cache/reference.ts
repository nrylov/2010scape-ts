/** Adapted from project-authored 2010scape/src/cache/reference.ts (AGPL-3.0-only). */
import { CacheReader as Reader } from './binary.ts';

export interface GroupEntry {
  id: number;
  nameHash: number | null;
  crc: number;
  whirlpool?: Uint8Array;
  version: number;
  files: number[];
  fileNames: number[] | null;
}

export interface ReferenceTable {
  format: number;
  version: number;
  flags: number;
  groups: Map<number, GroupEntry>;
  names: Map<number, number>;
}

export function nameHash(name: string): number {
  let hash = 0;
  for (const c of name.toLowerCase()) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) | 0;
  return hash;
}

function bigSmart(r: Reader): number {
  if (r.remaining < 1) throw new Error('Truncated reference table smart');
  if (r.data[r.pos] & 128) return r.i32() & 0x7fffffff;
  return r.u16();
}

export function decodeReferenceTable(bytes: Uint8Array): ReferenceTable {
  const r = new Reader(bytes);
  const format = r.u8();
  if (format < 5 || format > 7) throw new Error(`Unsupported reference table format ${format}`);
  const version = format >= 6 ? r.i32() : 0;
  const flags = r.u8();
  const named = (flags & 1) !== 0, hasWhirlpool = (flags & 2) !== 0;
  if (flags & ~3) throw new Error(`Unsupported reference table flags ${flags}`);
  const id = () => (format >= 7 ? bigSmart(r) : r.u16());
  const count = id();
  if (count > r.remaining) throw new Error('Reference table group count exceeds remaining data');
  const groups: GroupEntry[] = [];
  let acc = 0;
  for (let i = 0; i < count; i++) {
    const delta = id();
    if ((i > 0 && delta === 0) || acc + delta > 0x7fffffff) throw new Error('Invalid reference table group id delta');
    acc += delta;
    groups.push({ id: acc, nameHash: null, crc: 0, version: 0, files: [], fileNames: null });
  }
  if (named) for (const g of groups) g.nameHash = r.i32();
  for (const g of groups) g.crc = r.i32();
  if (hasWhirlpool) for (const g of groups) g.whirlpool = r.take(64).slice();
  for (const g of groups) g.version = r.i32();
  const fileCounts = groups.map(() => id());
  groups.forEach((g, i) => {
    if (fileCounts[i] > r.remaining) throw new Error(`Reference table file count exceeds remaining data for group ${g.id}`);
    let f = 0;
    for (let j = 0; j < fileCounts[i]; j++) {
      const delta = id();
      if ((j > 0 && !delta) || f + delta > 0x7fffffff) throw new Error(`Invalid file id delta for group ${g.id}`);
      g.files.push(f += delta);
    }
  });
  if (named) for (const g of groups) g.fileNames = g.files.map(() => r.i32());
  if (r.remaining !== 0) throw new Error(`Reference table has ${r.remaining} trailing bytes`);
  return {
    format, version, flags,
    groups: new Map(groups.map(g => [g.id, g])),
    names: new Map(groups.filter(g => g.nameHash !== null).map(g => [g.nameHash!, g.id])),
  };
}

/**
 * Overwrite the CRC (and whirlpool, when the table carries them) of some groups
 * in an encoded reference table, in place. Used to serve substitute containers.
 */
export function patchReferenceTable(bytes: Uint8Array, patches: Map<number, { crc: number; whirlpool: Uint8Array }>): Uint8Array {
  const out = new Uint8Array(bytes);
  const r = new Reader(out);
  const format = r.u8();
  if (format >= 6) r.i32();
  const flags = r.u8();
  const named = (flags & 1) !== 0, hasWhirlpool = (flags & 2) !== 0;
  const id = () => (format >= 7 ? bigSmart(r) : r.u16());
  const count = id();
  const ids: number[] = [];
  let acc = 0;
  for (let i = 0; i < count; i++) ids.push(acc += id());
  if (named) r.pos += count * 4;
  const crcStart = r.pos;
  const whirlpoolStart = crcStart + count * 4;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  ids.forEach((group, i) => {
    const patch = patches.get(group);
    if (!patch) return;
    view.setInt32(crcStart + i * 4, patch.crc);
    if (hasWhirlpool) out.set(patch.whirlpool, whirlpoolStart + i * 64);
  });
  return out;
}

/** Split a multi-file group into its files, preserving sparse file ids. */
export function splitGroup(data: Uint8Array, ids: number[]): Map<number, Uint8Array> {
  if (ids.length === 1) return new Map([[ids[0], data]]);
  if (!ids.length) return new Map();
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate file id in group table');
  if (!data.length) throw new Error('Empty multi-file group');
  const chunks = data[data.length - 1];
  if (!chunks || chunks > Math.floor((data.length - 1) / (ids.length * 4))) throw new Error('Invalid group chunk count');
  const tableStart = data.length - 1 - chunks * ids.length * 4;
  if (tableStart < 0) throw new Error('Invalid group chunk table');
  const r = new Reader(data);
  const sizes = ids.map(() => 0);
  r.pos = tableStart;
  for (let c = 0; c < chunks; c++) {
    let len = 0;
    for (let i = 0; i < ids.length; i++) {
      len += r.i32();
      if (len < 0 || sizes[i] + len > tableStart) throw new Error('Invalid group chunk size');
      sizes[i] += len;
    }
  }
  const out = sizes.map(n => new Uint8Array(n));
  const offsets = ids.map(() => 0);
  r.pos = tableStart;
  let pos = 0;
  for (let c = 0; c < chunks; c++) {
    let len = 0;
    for (let i = 0; i < ids.length; i++) {
      len += r.i32();
      if (len < 0 || pos + len > tableStart) throw new Error('Group chunks exceed payload');
      out[i].set(data.subarray(pos, pos + len), offsets[i]);
      pos += len;
      offsets[i] += len;
    }
  }
  if (pos !== tableStart || offsets.some((offset, i) => offset !== sizes[i])) throw new Error('Group chunk table length mismatch');
  return new Map(ids.map((id, i) => [id, out[i]]));
}
