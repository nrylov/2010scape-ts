/**
 * Definitions the menu builders need synchronously: NPC menu fields (client `rb`), loc and item definitions, and the
 * varbit/varp state for multi-form NPCs and locs. Loads are asynchronous and cached; a lookup that is still loading
 * returns undefined and the entity simply has no entries until the next menu build.
 */
import { Reader } from '../game/shared/binary.ts';
import { decodeItemType, type ItemType } from '../game/definitions.ts';
import type { LocType } from '../scene/defs.ts';
import { decodeNativeVarbit, extractVarbit, type NativeVarbit } from '../ui/config';

export interface NpcDef {
  id: number; name: string;
  /** Options 1-5 (ub); null when absent. */
  options: (string | null)[];
  /** Combat level (I), 0 = none. */
  level: number;
  /** False after opcode 107: no menu entries (X). */
  clickable: boolean;
  /** J: 1 = "Attack" goes to the priority-by-level group (default for RuneScape), 0 = ordinary option. */
  priority: number;
  size: number;
  varbit: number; varp: number; transforms: number[] | null;
  /** Per-option cursor override (opcodes 135/136) and the Attack cursor (137); -1 = default. */
  cursors: number[]; attackCursor: number;
}

/** Decodes the menu-relevant fields of an NPC definition; opcode set and sizes as in the client's `rb.a(boolean,int,un)`. */
export function decodeNpcDef(id: number, data: Uint8Array, members: boolean): NpcDef {
  const r = new Reader(data);
  const d: NpcDef = { id, name: 'null', options: [null, null, null, null, null], level: 0, clickable: true, priority: -1, size: 1, varbit: -1, varp: -1, transforms: null, cursors: [-1, -1, -1, -1, -1], attackCursor: -1 };
  const skip = (n: number) => { r.take(n); };
  for (;;) {
    const op = r.u8();
    if (op === 0) break;
    if (op === 1) skip(r.u8() * 2);
    else if (op === 2) d.name = r.text();
    else if (op === 12) d.size = Math.min(16, Math.max(1, r.u8()));
    else if (op >= 30 && op < 35) d.options[op - 30] = r.text();
    else if (op >= 150 && op < 155) { const t = r.text(); d.options[op - 150] = members ? t : null; }
    else if (op === 40 || op === 41) skip(r.u8() * 4);
    else if (op === 42) skip(r.u8());
    else if (op === 60) skip(r.u8() * 2);
    else if (op === 95) d.level = r.u16();
    else if (op === 107) d.clickable = false;
    else if (op === 158) d.priority = 1;
    else if (op === 159) d.priority = 0;
    else if (op === 106 || op === 118) {
      d.varbit = r.u16(); if (d.varbit === 65535) d.varbit = -1;
      d.varp = r.u16(); if (d.varp === 65535) d.varp = -1;
      let fallback = -1; if (op === 118) { fallback = r.u16(); if (fallback === 65535) fallback = -1; }
      const n = r.u8(), list: number[] = [];
      for (let i = 0; i <= n; i++) { const v = r.u16(); list.push(v === 65535 ? -1 : v); }
      if (op === 118) list[list.length - 1] = list[list.length - 1] === -1 ? fallback : list[list.length - 1];
      d.transforms = list;
    }
    else if (op === 135 || op === 136) { const idx = r.u8(), cur = r.u16(); if (idx < 5) d.cursors[idx] = cur === 65535 ? -1 : cur; }
    else if (op === 137) { const v = r.u16(); d.attackCursor = v === 65535 ? -1 : v; }
    else if ([13, 14, 15, 16, 18, 97, 98, 102, 127, 103, 122, 123, 138, 139, 142, 166, 167].includes(op)) skip(2);
    else if ([119, 128, 140, 163, 165, 100, 101, 125].includes(op)) skip(1);
    else if (op === 17) skip(8);
    else if ([93, 99, 109, 111, 141, 143, 162].includes(op)) { /* flags */ }
    else if (op === 113) skip(4);
    else if (op === 114) skip(2);
    else if (op === 121) { const n = r.u8(); for (let i = 0; i < n; i++) skip(4); }
    else if (op === 134) skip(9);
    else if (op === 155 || op === 164) skip(4);
    else if (op === 160) skip(r.u8() * 2);
    else if (op === 249) { for (let n = r.u8(); n--;) { const str = r.u8(); skip(3); if (str === 1) r.text(); else skip(4); } }
    else throw new Error(`NPC ${id}: unsupported opcode ${op}`);
  }
  if (d.priority === -1) d.priority = 1; // rb.a(int):85-87 for RuneScape
  return d;
}

export interface VarState { varp(id: number): number; varbit(id: number): number }

/** Index into a transform list: varbit if set, else varp; out of range or -1 -> last entry (rb.a(ri,byte), fga.a(int,bn.t)). */
export function transformTarget(varbit: number, varp: number, list: readonly number[], vars: VarState): number {
  let v = -1;
  if (varbit !== -1) v = vars.varbit(varbit); else if (varp !== -1) v = vars.varp(varp);
  return v < 0 || v >= list.length - 1 || list[v] === -1 ? list[list.length - 1] : list[v];
}

/** Resolves a multi-form definition chain. `get` returns undefined while loading and null for a missing definition. */
export function resolveTransforms<T extends { transforms: number[] | null; varbit: number; varp: number }>(
  start: T | null | undefined, get: (id: number) => T | null | undefined, vars: VarState): T | null | undefined {
  let d = start;
  for (let depth = 0; d && d.transforms && depth < 8; depth++) {
    const target = transformTarget(d.varbit, d.varp, d.transforms, vars);
    if (target < 0) return null;
    d = get(target);
  }
  return d && d.transforms ? null : d;
}

/** Loc view with a uniform shape for `resolveTransforms`. */
interface LocNode { def: LocType; transforms: number[] | null; varbit: number; varp: number }

export interface CacheFiles { files(archive: number, group: number): Promise<Map<number, Uint8Array>> }
export interface LocSource { locType(id: number): Promise<LocType | undefined> }

/** Synchronous lookups over lazily loaded definitions; also the `VarState` provider. */
export class MenuDefs implements VarState {
  private readonly npcs = new Map<number, NpcDef | null>();
  private readonly locs = new Map<number, LocNode | null>();
  private readonly items = new Map<number, ItemType | null>();
  private readonly varbits = new Map<number, NativeVarbit | null>();
  private readonly pending = new Set<string>();

  constructor(private readonly cache: CacheFiles, private readonly locSource: () => LocSource | undefined,
    private readonly varps: (id: number) => number, private readonly members: () => boolean = () => true) {}

  varp(id: number) { return this.varps(id); }
  varbit(id: number): number {
    let d = this.varbits.get(id);
    if (d === undefined) { this.load(`v${id}`, async () => { const f = (await this.cache.files(22, id >>> 10)).get(id & 1023); this.varbits.set(id, f ? decodeNativeVarbit(f) : null); }, () => this.varbits.set(id, null)); return 0; }
    return d ? extractVarbit(d, this.varps(d.varp)) : 0;
  }

  /** Raw (untransformed) NPC definition. */
  private rawNpc(id: number): NpcDef | null | undefined {
    const hit = this.npcs.get(id);
    if (hit !== undefined) return hit;
    this.load(`n${id}`, async () => { const f = (await this.cache.files(18, id >>> 7)).get(id & 0x7f); this.npcs.set(id, f ? decodeNpcDef(id, f, this.members()) : null); }, () => this.npcs.set(id, null));
    return undefined;
  }
  /** NPC definition after multi-form resolution; null = invisible, undefined = still loading. */
  npc(id: number): NpcDef | null | undefined {
    const start = this.rawNpc(id);
    return resolveTransforms(start, i => this.rawNpc(i), this);
  }

  private rawLoc(id: number): LocNode | null | undefined {
    const hit = this.locs.get(id);
    if (hit !== undefined) return hit;
    const src = this.locSource(); if (!src) return undefined;
    this.load(`l${id}`, async () => { const t = await src.locType(id); this.locs.set(id, t ? { def: t, transforms: t.transforms, varbit: t.transformVarbit, varp: t.transformVarp } : null); }, () => this.locs.set(id, null));
    return undefined;
  }
  /** Loc definition after multi-form resolution; null = no entries, undefined = still loading. */
  loc(id: number): LocType | null | undefined {
    const r = resolveTransforms(this.rawLoc(id), i => this.rawLoc(i), this);
    return r ? r.def : r;
  }

  item(id: number): ItemType | null | undefined {
    const hit = this.items.get(id);
    if (hit !== undefined) return hit;
    this.load(`i${id}`, async () => { const f = (await this.cache.files(19, id >>> 8)).get(id & 255); this.items.set(id, f ? decodeItemType(id, f) : null); }, () => this.items.set(id, null));
    return undefined;
  }

  private load(key: string, job: () => Promise<void>, fail: () => void) {
    if (this.pending.has(key)) return;
    this.pending.add(key);
    void job().catch(fail).finally(() => this.pending.delete(key));
  }
}
