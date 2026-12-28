/**
 * Actor definitions (appearance, identity kits, worn items, NPCs) for the revision-623 cache. Adapted from
 * 2010scape-client src/actors/models.ts (AGPL-3.0); player colour palettes from 2010scape-tsps (BSD 2-Clause,
 * Copyright (c) 2022-2026 dennisdev, xrsps) PlayerDesignColors623.ts.
 */
import type { CacheRepository } from '../../cache/repository.ts';
import { decodeModel, type DecodedModel } from '../../scene/model.ts';
import { decodeNpcType, type NpcType } from '../../defs/npc.ts';
import type { ShadowStyle } from './shadow.ts';
import { PLAYER_623_RECOLOR_FROM, PLAYER_623_RECOLOR_TO } from './designColors.ts';

export interface EquipmentItem { id: number; amount: number; }
export interface NpcActorModel { mesh: DecodedModel; name: string; options: (string | null)[]; size: number; standSeq: number; walkSeq: number; /** NPC definition opcode 103 turn speed (client rb.j, default 32); 0 = the client never turns the NPC to a target or tile */ turnSpeed: number; /** NPC opcode 109 clears it (client rb.sb): the NPC slows down while turning into a step */ rotates: boolean; /** BAS (cache 2/32) id from NPC opcode 127, -1 if none */ renderAnim: number; /** client rb.bb / rb.C / rb.L (opcodes 141 / 143 / 99): stacked-tile draw priority terms (client.a) */ stackBb: boolean; stackC: boolean; stackL: boolean; /** NPC opcode 102 head icon (client rb.W, index into headicons_prayer; 0xffff = none) */ headIcon?: number; /** character shadow (opcodes 111 / 113 / 114), null = none */ shadow?: ShadowStyle | null; /** NPC opcodes 122 / 139 (rb.o / rb.c): own health-bar / timer-bar sprite group, -1 = none */ hpBarSprite?: number; timerBarSprite?: number; }
export interface PlayerActorModel { mesh: DecodedModel; renderAnim: number; npcId?: number }

/** The wearable-item list per cache: it needs every item group, so the scene actors and the interface models share one scan. */
const WEARABLES = new WeakMap<object, Promise<number[]>>();
/** Item groups fetched at once by the wearable scan (latency-bound; decompression runs in the scene workers). */
const WEARABLE_FETCHES = 24;
const MAX_CACHED = 128;
const MAX_PARTS = 128;
const MAX_MERGED_VERTICES = 250_000;
const MAX_MERGED_FACES = 250_000;
const MAX_WEARABLE_SCAN = 250_000;
const MAX_WEARABLES = 0x8000;
const NO_MODEL = 0xffff;

/**
 * Appearance equipment order from the revision-623 server Player packet
 * encoder (Player.APPEARANCE_EQUIP): appearance-part index -> container-94
 * equipment slot. -1 denotes a body part which has no equipment slot.
 */
export const APPEARANCE_EQUIP = [0, 1, 2, 3, 4, 5, -1, 7, -1, 9, 10, -1] as const;

type KitDefinition = { models: number[]; recolors: [number, number][]; retextures: [number, number][] };
type ItemDefinition = {
  maleModels: number[]; femaleModels: number[]; maleOffset: [number, number, number]; femaleOffset: [number, number, number];
  recolors: [number, number][]; retextures: [number, number][]; lendId: number; lendTemplate: number;
  /** op 23 / op 25 present (raw u16, 65535 included, as the client's oba.j / oba.hb >= 0): membership of the wearable list (client cv.b: oba.j / oba.hb >= 0) */
  primaryWear: boolean;
};

/** Resolve revision-623 appearance, identity-kit, item, and NPC models from a verified cache. */
export class ActorModels {
  private readonly models = new Map<number, Promise<DecodedModel>>();
  private readonly kits = new Map<number, Promise<KitDefinition>>();
  private readonly items = new Map<number, Promise<ItemDefinition>>();
  private readonly npcs = new Map<number, Promise<NpcActorModel>>();
  private readonly npcTypes = new Map<number, Promise<NpcType>>();

  constructor(private readonly cache: Pick<CacheRepository, 'files'> & Partial<Pick<CacheRepository, 'table'>>) {}

  /** Build the static body pose described by a revision-623 player appearance block. */
  async player(appearance: Uint8Array, equipment?: readonly (EquipmentItem | null)[], hands?: SequenceHands): Promise<PlayerActorModel> {
    const parsed = parseAppearance(appearance, equipment);
    if (hands) applySequenceHands(parsed, hands);
    if (parsed.npcId !== undefined) { const n = await this.npc(parsed.npcId); return { mesh: n.mesh, renderAnim: parsed.renderAnim, npcId: parsed.npcId }; }
    // Every slot and every part model loads at once (each is its own cache group: one round trip each); slot order is kept.
    const slots = await Promise.all(parsed.slots.map(async (value, slot): Promise<DecodedModel[]> => {
      if (!value) return [];
      // One unresolvable kit or worn item drops only its own part, never the whole player.
      try {
        if (value < 0x8000) { // client rda: every value below 32768 is kit value - 256 (female kits pass 512)
          if (value < 256) return [];
          const kit = await this.kit(value - 256);
          return await Promise.all(kit.models.filter(id => id !== NO_MODEL).map(async id => this.recolored(await this.model(id), kit.recolors, kit.retextures)));
        }
        const wearableIndex = parsed.wearableIndices?.[slot] ?? -1;
        const itemId = wearableIndex >= 0 ? await this.wearableId(wearableIndex) : value - 0x8000;
        const item = await this.wearableItem(itemId);
        const female = parsed.gender !== 0;
        const offset = female ? item.femaleOffset : item.maleOffset;
        return await Promise.all((female ? item.femaleModels : item.maleModels).filter(id => id !== NO_MODEL).map(async id => this.recolored(await this.model(id), item.recolors, item.retextures, offset)));
      } catch (err) { console.warn('player part skipped', slot, value, err); return []; }
    }));
    const parts = slots.flat().slice(0, MAX_PARTS);
    const merged = mergeModels(parts);
    // jaa.a: per colour slot and palette set, recolour the whole merged model (kits and worn items alike)
    for (let c = 0; c < 5; c++) {
      const idx = parsed.colours[c] ?? 0;
      for (let set = 0; set < PLAYER_623_RECOLOR_FROM.length; set++) {
        const palette = PLAYER_623_RECOLOR_TO[set][c];
        if (idx >= 0 && idx < palette.length) { const from = PLAYER_623_RECOLOR_FROM[set][c] & 0xffff, to = palette[idx] & 0xffff; for (let i = 0; i < merged.colors.length; i++) if (merged.colors[i] === from) merged.colors[i] = to; }
      }
    }
    return { mesh: merged, renderAnim: parsed.renderAnim };
  }

  /** Resolve a static NPC model and display metadata. Transform/animation state is not applied. */
  npc(id: number): Promise<NpcActorModel> {
    if (!validId(id, 16_383)) return Promise.reject(new RangeError('NPC ID must be an integer from 0 to 16383'));
    return cached(this.npcs, id, () => this.loadNpc(id));
  }

  private model(id: number): Promise<DecodedModel> {
    if (!validId(id, 65_535)) return Promise.reject(new RangeError('Model ID must be an integer from 0 to 65535'));
    return cached(this.models, id, async () => {
      const file = (await this.cache.files(7, id)).get(0);
      if (!file) throw new Error(`Model ${id} has no file 0`);
      return decodeModel(file);
    });
  }

  private kit(id: number): Promise<KitDefinition> {
    if (!validId(id, 65_535)) return Promise.reject(new RangeError('Identity-kit ID must be an integer from 0 to 65535'));
    return cached(this.kits, id, async () => parseKit(await this.configFile(2, 3, id, 'identity kit')));
  }

  private item(id: number): Promise<ItemDefinition> {
    if (!validId(id, 65_535)) return Promise.reject(new RangeError('Item ID must be an integer from 0 to 65535'));
    return cached(this.items, id, async () => parseItem(await this.cacheFile(19, id >>> 8, id & 0xff, `item ${id}`)));
  }

  /** Appearance index of an item (inverse of the wire value - 0x8000), or -1 when it is not wearable. */
  wearableIndex(id: number): Promise<number> {
    return this.wearables().then(ids => ids.indexOf(id));
  }

  /** The wearable list, scanned once per cache (also the prefetch hook: the first worn item would otherwise wait for every item group). */
  wearables(): Promise<number[]> {
    let p = WEARABLES.get(this.cache);
    if (!p) { WEARABLES.set(this.cache, p = this.loadWearableIds()); p.catch(() => WEARABLES.delete(this.cache)); }
    return p;
  }

  private wearableId(index: number): Promise<number> {
    if (!Number.isInteger(index) || index < 0 || index >= MAX_WEARABLES) return Promise.reject(new RangeError(`Invalid wearable appearance index ${index}`));
    return this.wearables().then(ids => {
      const id = ids[index];
      if (id === undefined) throw new RangeError(`Wearable appearance index ${index} is outside the cache wearable list (${ids.length} entries)`);
      return id;
    });
  }

  /** Recreate the revision-623 server's item-ID-sorted wearable index. */
  private async loadWearableIds(): Promise<number[]> {
    if (!this.cache.table) throw new Error('Cannot resolve wearable appearance index: cache archive 19 table is unavailable');
    const table = await this.cache.table(19);
    const groups = [...table.groups.entries()].sort((a, b) => a[0] - b[0]);
    const definitions = new Map<number, ItemDefinition>();
    let cursor = 0, scanned = 0;
    const worker = async () => {
      while (cursor < groups.length) {
        const [group, entry] = groups[cursor++];
        if (scanned + entry.files.length > MAX_WEARABLE_SCAN) throw new RangeError(`Item archive wearable scan exceeds ${MAX_WEARABLE_SCAN} definitions`);
        scanned += entry.files.length;
        const files = await this.cache.files(19, group);
        for (const file of entry.files) {
          const data = files.get(file);
          if (!data) continue;
          try { definitions.set(group * 256 + file, parseItem(data)); }
          catch { /* Ignore malformed or unsupported definitions, as the server does. */ }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(WEARABLE_FETCHES, Math.max(1, groups.length)) }, worker));
    const ids: number[] = [];
    for (const [id, item] of definitions) {
      const source = item.lendTemplate === -1 ? item : definitions.get(item.lendId);
      if (source?.primaryWear) ids.push(id);
    }
    ids.sort((a, b) => a - b);
    if (ids.length > MAX_WEARABLES) throw new RangeError(`Cache contains more than ${MAX_WEARABLES} wearable items`);
    return ids;
  }

  /** Lent equipment borrows its source item's wearable geometry. */
  private async wearableItem(id: number): Promise<ItemDefinition> {
    let item = await this.item(id);
    const seen = new Set<number>([id]);
    for (let depth = 0; item.lendTemplate !== -1 && depth < 8; depth++) {
      if (!validId(item.lendId, 65_535) || seen.has(item.lendId)) break;
      seen.add(item.lendId);
      item = await this.item(item.lendId);
    }
    return item;
  }

  /** Raw (untransformed) shared NPC definition, cached. */
  npcType(id: number): Promise<NpcType> {
    if (!validId(id, 16_383)) return Promise.reject(new RangeError('NPC ID must be an integer from 0 to 16383'));
    return cached(this.npcTypes, id, async () => decodeNpcType(id, await this.configFile(18, id >>> 7, id & 0x7f, `NPC ${id}`)));
  }

  /**
   * Follows the multi-form transform chain with the live variables; returns the id of the definition to show, or -1 when
   * the current form is invisible. `multi` tells whether any transform was involved (so the caller re-checks on var changes).
   */
  async resolveNpcId(id: number, vars: { varbit(id: number): Promise<number> | number; varp(id: number): number }): Promise<{ id: number; multi: boolean }> {
    let cur = id, multi = false;
    for (let depth = 0; depth < 8; depth++) {
      const t = await this.npcType(cur);
      if (!t.transforms) return { id: cur, multi };
      multi = true;
      const v = t.varbit !== -1 ? await vars.varbit(t.varbit) : t.varp !== -1 ? vars.varp(t.varp) : -1;
      const list = t.transforms;
      const target = v < 0 || v >= list.length - 1 || list[v] === -1 ? list[list.length - 1] : list[v];
      if (target < 0) return { id: -1, multi };
      cur = target;
    }
    return { id: -1, multi };
  }

  private async loadNpc(id: number): Promise<NpcActorModel> {
    const definition = await this.npcType(id);
    const parts = await Promise.all(definition.models.slice(0, MAX_PARTS).filter(m => m >= 0 && m !== NO_MODEL)
      .map(async m => this.recolored(await this.model(m), definition.recolors, definition.retextures, [0, 0, 0], definition.resizeX, definition.resizeY)));
    return { mesh: mergeModels(parts), name: definition.name, options: definition.options.map(o => (o === null ? null : visibleOption(o))), size: clampInt(definition.size, 1, 16), standSeq: -1, walkSeq: -1, turnSpeed: definition.rotationSpeed, rotates: definition.rotates, renderAnim: definition.renderAnim, stackBb: definition.flag141, stackC: definition.flag143, stackL: definition.priorityRender, headIcon: definition.headIcon, shadow: definition.shadow ? { inner: definition.pair113?.[0] ?? 0, outer: definition.pair113?.[1] ?? 0, innerAlpha: definition.pair114?.[0] ?? 160, outerAlpha: definition.pair114?.[1] ?? 240 } : null, hpBarSprite: definition.hpBarSprite, timerBarSprite: definition.timerBarSprite };
  }

  private async recolored(model: DecodedModel, recolors: [number, number][], retextures: [number, number][], offset: [number, number, number] = [0, 0, 0], scaleX = 128, scaleY = 128, scaleZ = scaleX): Promise<DecodedModel> {
    const x = new Int32Array(model.x.length), y = new Int32Array(model.y.length), z = new Int32Array(model.z.length);
    for (let i = 0; i < x.length; i++) {
      x[i] = Math.round(model.x[i] * scaleX / 128 + offset[0]);
      y[i] = Math.round(model.y[i] * scaleY / 128 + offset[1]);
      z[i] = Math.round(model.z[i] * scaleZ / 128 + offset[2]);
    }
    const colors = model.colors.slice();
    for (let i = 0; i < colors.length; i++) {
      for (const [from, to] of recolors) if (colors[i] === from) { colors[i] = to; break; }
    }
    const alphas = model.alphas?.slice();
    const textures = model.textures?.slice();
    if (textures) for (let i = 0; i < textures.length; i++) {
      for (const [from, to] of retextures) if (textures[i] === from) { textures[i] = to; break; }
    }
    return { ...model, x, y, z, a: model.a.slice(), b: model.b.slice(), c: model.c.slice(), colors, ...(alphas ? { alphas } : {}), ...(textures ? { textures } : {}) };
  }

  private async configFile(archive: number, group: number, file: number, label: string): Promise<Uint8Array> {
    return this.cacheFile(archive, group, file, label);
  }

  private async cacheFile(archive: number, group: number, file: number, label: string): Promise<Uint8Array> {
    const value = (await this.cache.files(archive, group)).get(file);
    if (!value) throw new Error(`${label} definition is missing from cache group ${archive}:${group}, file ${file}`);
    return value;
  }
}

/** A playing sequence's hand overrides (client wt.w op 6 / wt.t op 7): -1 none, 65535 hide, else the item id shown. */
export interface SequenceHands { left: number; right: number }

/** Client jaa.a: op 6 replaces appearance slot 5 (shield), op 7 slot 3 (weapon); 65535 empties the slot; item ids bypass the wearable index. */
export function applySequenceHands(parsed: { slots: number[]; wearableIndices?: number[] }, hands: SequenceHands) {
  for (const [slot, value] of [[5, hands.left], [3, hands.right]] as const) {
    if (value < 0) continue;
    parsed.slots[slot] = value === 0xffff ? 0 : 0x8000 + value;
    if (parsed.wearableIndices) parsed.wearableIndices[slot] = -1;
  }
}

/** Decode only the appearance fields required to build its static mesh. */
export function parseAppearance(data: Uint8Array, equipment?: readonly (EquipmentItem | null)[]): { gender: number; slots: number[]; wearableIndices?: number[]; npcId?: number; colours: number[]; renderAnim: number } {
  const r = new DataReader(data);
  const flags = r.u8();
  const gender = flags & 1;
  r.skip(4); // title, skull, prayer, and hidden flags
  const slots = new Array<number>(12).fill(0);
  const wearableIndices = new Array<number>(12).fill(-1);
  let npcId: number | undefined;
  for (let slot = 0; slot < slots.length; slot++) {
    const high = r.u8();
    if (high === 0) continue;
    const value = (high << 8) | r.u8();
    if (slot === 0 && value === 0xffff) { npcId = r.u16(); r.u8(); break; }
    slots[slot] = value;
    if (value >= 0x8000) wearableIndices[slot] = value - 0x8000;
  }
  const colours = [r.u8(), r.u8(), r.u8(), r.u8(), r.u8()];
  const renderAnim = r.u16();
  // The server packet carries equipment separately from the appearance model.
  // Prefer present container-94 items for mapped slots, retaining appearance
  // values when that container has not supplied an item for the slot.
  if (equipment) for (let slot = 0; slot < APPEARANCE_EQUIP.length; slot++) {
    const equipmentSlot = APPEARANCE_EQUIP[slot];
    if (equipmentSlot < 0) continue;
    const entry = equipment[equipmentSlot];
    if (entry && validId(entry.id, 0x7fff)) { slots[slot] = 0x8000 + entry.id; wearableIndices[slot] = -1; }
  }
  return { gender, slots, wearableIndices, npcId, colours, renderAnim };
}

function parseKit(data: Uint8Array): KitDefinition {
  const r = new DataReader(data), models: number[] = [], recolors: [number, number][] = [], retextures: [number, number][] = [];
  let ended = false;
  while (r.remaining) {
    const op = r.u8(); if (op === 0) { ended = true; break; }
    if (op === 1) r.u8(); // body-part label; appearance slot already selects the kit
    else if (op === 2) models.push(...readU16List(r, 64).map(modelOrNone).filter(id => id >= 0));
    else if (op === 3) { /* non-selectable */ }
    else if (op === 40) recolors.push(...parsePairs(r));
    else if (op === 41) retextures.push(...parsePairs(r));
    else if (op >= 60 && op < 70) r.u16(); // head model, not part of the body mesh
    else throw new Error(`Unsupported identity-kit opcode ${op}`);
  }
  if (!ended) throw new Error('Unterminated identity-kit definition');
  return { models, recolors, retextures };
}

export function parseItem(data: Uint8Array): ItemDefinition {
  const r = new DataReader(data);
  const item: ItemDefinition = { maleModels: [], femaleModels: [], maleOffset: [0, 0, 0], femaleOffset: [0, 0, 0], recolors: [], retextures: [], lendId: -1, lendTemplate: -1, primaryWear: false };
  let male = [-1, -1, -1], female = [-1, -1, -1], ended = false;
  while (r.remaining) {
    const op = r.u8(); if (op === 0) { ended = true; break; }
    if (op === 1) r.u16();
    else if (op === 2) r.string();
    else if ([4, 5, 6, 7, 8, 18, 23, 24, 25, 26, 78, 79, 90, 91, 92, 93, 95, 97, 98, 110, 111, 112, 121, 122].includes(op)) {
      if (op === 23) { male[0] = modelOrNone(r.u16()); item.primaryWear = true; }
      else if (op === 24) male[1] = modelOrNone(r.u16());
      else if (op === 25) { female[0] = modelOrNone(r.u16()); item.primaryWear = true; }
      else if (op === 26) female[1] = modelOrNone(r.u16());
      else if (op === 78) male[2] = modelOrNone(r.u16());
      else if (op === 79) female[2] = modelOrNone(r.u16());
      else if (op === 121) item.lendId = modelOrNone(r.u16());
      else if (op === 122) item.lendTemplate = modelOrNone(r.u16());
      else r.u16();
    } else if (op === 11 || op === 16 || op === 65) { /* flags */ }
    else if (op === 12) r.i32();
    else if (op >= 30 && op <= 39) r.string();
    else if (op === 40) item.recolors.push(...parsePairs(r));
    else if (op === 41) item.retextures.push(...parsePairs(r));
    else if (op === 42) r.skip(r.u8()); // recolour palette indices (client oba: count + bytes)
    else if (op === 96) r.u8(); // client oba.D
    else if (op >= 100 && op < 110) { r.u16(); r.u16(); }
    else if (op === 113 || op === 114) r.i8();
    else if (op === 115) r.u8();
    else if (op === 125 || op === 126) {
      const offset: [number, number, number] = [r.i8() << 2, r.i8() << 2, r.i8() << 2];
      if (op === 125) item.maleOffset = offset; else item.femaleOffset = offset;
    }
    else if (op >= 127 && op <= 130) { r.u8(); r.u16(); }
    else if (op === 132) r.skip(r.u8() * 2);
    else if (op === 134) r.u8();
    else if (op === 139 || op === 140 || op === 148 || op === 149) r.u16();
    else if (op === 249) skipParams(r);
    else throw new Error(`Unsupported item-definition opcode ${op}`);
  }
  if (!ended) throw new Error('Unterminated item definition');
  item.maleModels = male.filter(id => id >= 0);
  item.femaleModels = female.filter(id => id >= 0);
  return item;
}

function mergeModels(parts: readonly DecodedModel[]): DecodedModel {
  const vertices = parts.reduce((n, part) => n + part.x.length, 0), faces = parts.reduce((n, part) => n + part.a.length, 0);
  if (vertices > MAX_MERGED_VERTICES || faces > MAX_MERGED_FACES) throw new RangeError('Actor model exceeds merge limits');
  const x = new Int32Array(vertices), y = new Int32Array(vertices), z = new Int32Array(vertices);
  const a = new Int32Array(faces), b = new Int32Array(faces), c = new Int32Array(faces), colors = new Uint16Array(faces);
  const alphas = new Int8Array(faces), textures = new Int16Array(faces).fill(-1), texCoords = new Int8Array(faces).fill(-1), renderTypes = new Int8Array(faces);
  const vertexSkins = new Uint8Array(vertices).fill(255), faceSkins = new Uint8Array(faces).fill(255), priorities = new Int8Array(faces);
  const texP: number[] = [], texM: number[] = [], texN: number[] = [];
  let faceUv: Float32Array | undefined;
  let vertexAt = 0, faceAt = 0;
  const emitters: { type: number; face: number }[] = [];
  for (const part of parts) {
    const texAt = texP.length;
    // particle emitter faces (worn halos / faithful shield / dungeoneering master cape, Pest Queen, strykewyrms): kept with the merged faces
    if (part.emitters) for (const e of part.emitters) if (e.face < part.a.length) emitters.push({ type: e.type, face: e.face + faceAt });
    x.set(part.x, vertexAt); y.set(part.y, vertexAt); z.set(part.z, vertexAt);
    for (let i = 0; i < part.a.length; i++) {
      a[faceAt + i] = part.a[i] + vertexAt; b[faceAt + i] = part.b[i] + vertexAt; c[faceAt + i] = part.c[i] + vertexAt;
      if (part.texCoords && part.texCoords[i] >= 0) texCoords[faceAt + i] = texAt + part.texCoords[i];
    }
    colors.set(part.colors, faceAt);
    if (part.faceUv) { faceUv ??= new Float32Array(faces * 6).fill(NaN); faceUv.set(part.faceUv, faceAt * 6); }
    if (part.alphas) alphas.set(part.alphas, faceAt);
    if (part.textures) textures.set(part.textures, faceAt);
    if (part.renderTypes) renderTypes.set(part.renderTypes, faceAt);
    if (part.vertexSkins) vertexSkins.set(part.vertexSkins as Uint8Array, vertexAt);
    if (part.faceSkins) faceSkins.set(part.faceSkins as Uint8Array, faceAt);
    if (part.priorities) priorities.set(part.priorities, faceAt);
    if (part.texP) for (let i = 0; i < part.texP.length; i++) { texP.push(part.texP[i] + vertexAt); texM.push(part.texM![i] + vertexAt); texN.push(part.texN![i] + vertexAt); }
    vertexAt += part.x.length; faceAt += part.a.length;
  }
  return { x, y, z, a, b, c, colors, alphas, textures, texCoords, renderTypes, vertexSkins, faceSkins, priorities, ...(faceUv ? { faceUv } : {}), ...(emitters.length ? { emitters } : {}), texP: Uint16Array.from(texP), texM: Uint16Array.from(texM), texN: Uint16Array.from(texN) };
}

function parsePairs(r: DataReader): [number, number][] {
  const count = r.u8(); if (count > 64) throw new Error('Model recolor/retexture map too large');
  const pairs: [number, number][] = [];
  for (let i = 0; i < count; i++) pairs.push([r.u16(), r.u16()]);
  return pairs;
}
function readU16List(r: DataReader, max: number): number[] {
  const count = r.u8(); if (count > max) throw new Error('Definition model list exceeds limit');
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(r.u16());
  return out;
}
function skipParams(r: DataReader) {
  const count = r.u8();
  for (let i = 0; i < count; i++) { const string = r.u8() === 1; r.skip(3); if (string) r.string(); else r.skip(4); }
}
function modelOrNone(id: number): number { return id === NO_MODEL ? -1 : id; }
function visibleOption(option: string): string | null { return option.toLowerCase() === 'hidden' ? null : option; }
function validId(value: number, max: number): boolean { return Number.isInteger(value) && value >= 0 && value <= max; }
function clampInt(value: number, min: number, max: number): number { return Math.min(max, Math.max(min, value)); }

function cached<T>(map: Map<number, Promise<T>>, id: number, load: () => Promise<T>): Promise<T> {
  let value = map.get(id);
  if (!value) {
    value = load(); map.set(id, value);
    value.catch(() => map.delete(id));
    if (map.size > MAX_CACHED) map.delete(map.keys().next().value!);
  }
  return value;
}

class DataReader {
  offset = 0;
  private readonly decoder = new TextDecoder('windows-1252');
  constructor(private readonly data: Uint8Array) {}
  get remaining() { return this.data.length - this.offset; }
  u8() { this.require(1); return this.data[this.offset++]; }
  i8() { const value = this.u8(); return value > 127 ? value - 256 : value; }
  u16() { return (this.u8() << 8) | this.u8(); }
  i32() { return (this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8(); }
  skip(length: number) { this.require(length); this.offset += length; }
  string() {
    const start = this.offset;
    while (this.u8() !== 0) if (this.offset - start > 512) throw new Error('Definition string exceeds limit');
    return this.decoder.decode(this.data.subarray(start, this.offset - 1));
  }
  private require(length: number) {
    if (!Number.isInteger(length) || length < 0 || this.offset + length > this.data.length) throw new Error('Truncated cache definition');
  }
}
