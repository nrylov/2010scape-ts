/**
 * Definitions the menu builders need synchronously: NPC menu fields (client `rb`), loc and item definitions, and the
 * varbit/varp state for multi-form NPCs and locs. Loads are asynchronous and cached; a lookup that is still loading
 * returns undefined and the entity simply has no entries until the next menu build.
 */
import { decodeNpcType } from '../defs/npc.ts';
import { decodeItemType, type ItemType } from '../game/definitions.ts';
import { forWorld } from '../defs/membersObject.ts';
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
  /** Minimap: false after opcode 93 (eb); map function drawn instead of the dot (opcode 142, ob; -1 = dot). */
  minimapVisible: boolean; mapFunction: number;
  /** J: 1 = "Attack" goes to the priority-by-level group (default for RuneScape), 0 = ordinary option. */
  priority: number;
  size: number;
  varbit: number; varp: number; transforms: number[] | null;
  /** Per-option cursor override (opcodes 135/136) and the Attack cursor (137); -1 = default. */
  cursors: number[]; attackCursor: number;
}

/** Menu-relevant fields of the shared decoder (src/defs/npc.ts). */
export function decodeNpcDef(id: number, data: Uint8Array, members: boolean): NpcDef {
  const t = decodeNpcType(id, data, members);
  return { id, name: t.name, options: t.options, level: t.level, clickable: t.clickable, minimapVisible: t.minimapVisible, mapFunction: t.mapFunction, priority: t.priority, size: Math.min(16, Math.max(1, t.size)),
    varbit: t.varbit, varp: t.varp, transforms: t.transforms, cursors: t.cursors, attackCursor: t.attackCursor };
}

/** eu.a:411-425: an NPC is on the minimap if its current form exists, is not hidden there (opcode 93) and can be clicked (opcode 107); null and undefined as in `MenuDefs.npc`. */
export const onMinimap = (d: Pick<NpcDef, 'minimapVisible' | 'clickable'> | null | undefined): boolean => !!d && d.minimapVisible && d.clickable;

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
    private readonly varps: (id: number) => number, private readonly members: () => boolean = () => true,
    /** The server's last varbit packet for an id; those are not folded into the varps (as SceneData.varbitValue). */
    private readonly sentVarbit: (id: number) => number | undefined = () => undefined) {}

  varp(id: number) { return this.varps(id); }
  varbit(id: number): number {
    const sent = this.sentVarbit(id); if (sent !== undefined) return sent;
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
    if (start?.transforms && start.varbit !== -1 && this.sentVarbit(start.varbit) === undefined && !this.varbits.has(start.varbit)) { this.varbit(start.varbit); return undefined; } // not form 0 while the varbit loads
    return resolveTransforms(start, i => this.rawNpc(i), this);
  }

  private rawLoc(id: number): LocNode | null | undefined {
    const hit = this.locs.get(id);
    if (hit !== undefined) return hit;
    const src = this.locSource(); if (!src) return undefined;
    this.load(`l${id}`, async () => { const t = await src.locType(id); this.locs.set(id, t ? { def: t, transforms: t.transforms, varbit: t.transformVarbit, varp: t.transformVarp } : null); }, () => this.locs.set(id, null));
    return undefined;
  }
  /** The placed loc's own definition (before multi-form resolution): the client's pickability flag comes from it (uo: cb = parent.q != 0). */
  placedLoc(id: number): LocType | null | undefined { const n = this.rawLoc(id); return n ? n.def : n; }
  /** Loc definition after multi-form resolution; null = no entries, undefined = still loading. */
  loc(id: number): LocType | null | undefined {
    const r = resolveTransforms(this.rawLoc(id), i => this.rawLoc(i), this);
    return r ? r.def : r;
  }

  item(id: number): ItemType | null | undefined {
    const hit = this.items.get(id);
    if (hit !== undefined) return hit;
    this.load(`i${id}`, async () => {
      const read = async (i: number) => { const f = (await this.cache.files(19, i >>> 8)).get(i & 255); return f ? decodeItemType(i, f) : null; };
      const item = await read(id);
      // A note or lent item has no name of its own in the cache: it takes it (and whether it is a members' item) from the one it stands for.
      const noted = !!item && item.noteTemplate !== -1, base = !item ? -1 : noted ? item.noteId : item.lendTemplate !== -1 ? item.lendId : -1;
      const of = base === -1 ? null : await read(base);
      if (item && of) { item.name = of.name; item.members = of.members; item.value = noted ? of.value : 0; if (noted) item.stackable = true; }
      this.items.set(id, item && forWorld(item, this.members()));
    }, () => this.items.set(id, null));
    return undefined;
  }

  private load(key: string, job: () => Promise<void>, fail: () => void) {
    if (this.pending.has(key)) return;
    this.pending.add(key);
    void job().catch(fail).finally(() => this.pending.delete(key));
  }
}
