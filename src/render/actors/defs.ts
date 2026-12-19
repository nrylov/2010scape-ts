/**
 * Actor definitions (appearance, identity kits, worn items, NPCs) for the revision-623 cache. Adapted from
 * 2010scape-client src/actors/models.ts (AGPL-3.0); player colour palettes from 2010scape-tsps (BSD 2-Clause,
 * Copyright (c) 2022-2026 dennisdev, xrsps) PlayerDesignColors623.ts.
 */
import type { CacheRepository } from '../../cache/repository.ts';
import { decodeModel, type DecodedModel } from '../../scene/model.ts';
import { PLAYER_623_RECOLOR_FROM, PLAYER_623_RECOLOR_TO } from './designColors.ts';

export interface EquipmentItem { id: number; amount: number; }
export interface NpcActorModel { mesh: DecodedModel; name: string; options: (string | null)[]; size: number; standSeq: number; walkSeq: number; /** BAS (cache 2/32) id from NPC opcode 127, -1 if none */ renderAnim: number; }
export interface PlayerActorModel { mesh: DecodedModel; renderAnim: number; npcId?: number }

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
};
type NpcDefinition = {
  models: number[]; name: string; options: (string | null)[]; size: number; standSeq: number; walkSeq: number; renderAnim: number;
  resizeX: number; resizeY: number; recolors: [number, number][]; retextures: [number, number][];
};

/** Resolve revision-623 appearance, identity-kit, item, and NPC models from a verified cache. */
export class ActorModels {
  private readonly models = new Map<number, Promise<DecodedModel>>();
  private readonly kits = new Map<number, Promise<KitDefinition>>();
  private readonly items = new Map<number, Promise<ItemDefinition>>();
  private readonly npcs = new Map<number, Promise<NpcActorModel>>();
  private wearableIds?: Promise<number[]>;

  constructor(private readonly cache: Pick<CacheRepository, 'files'> & Partial<Pick<CacheRepository, 'table'>>) {}

  /** Build the static body pose described by a revision-623 player appearance block. */
  async player(appearance: Uint8Array, equipment?: readonly (EquipmentItem | null)[]): Promise<PlayerActorModel> {
    const parsed = parseAppearance(appearance, equipment);
    if (parsed.npcId !== undefined) { const n = await this.npc(parsed.npcId); return { mesh: n.mesh, renderAnim: parsed.renderAnim, npcId: parsed.npcId }; }
    const parts: DecodedModel[] = [];
    for (let slot = 0; slot < parsed.slots.length; slot++) {
      const value = parsed.slots[slot];
      if (!value) continue;
      if (value >= 256 && value < 512) {
        const kit = await this.kit(value - 256);
        for (const id of kit.models.slice(0, MAX_PARTS - parts.length)) {
          if (id !== NO_MODEL) parts.push(await this.recolored(await this.model(id), kit.recolors, kit.retextures));
        }
      } else if (value >= 0x8000) {
        const wearableIndex = parsed.wearableIndices?.[slot] ?? -1;
        const itemId = wearableIndex >= 0 ? await this.wearableId(wearableIndex) : value - 0x8000;
        const item = await this.wearableItem(itemId);
        const female = parsed.gender !== 0;
        const modelIds = female ? item.femaleModels : item.maleModels;
        const offset = female ? item.femaleOffset : item.maleOffset;
        for (const id of modelIds.slice(0, MAX_PARTS - parts.length)) {
          if (id !== NO_MODEL) parts.push(await this.recolored(await this.model(id), item.recolors, item.retextures, offset));
        }
      }
      if (parts.length >= MAX_PARTS) break;
    }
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

  private wearableId(index: number): Promise<number> {
    if (!Number.isInteger(index) || index < 0 || index >= MAX_WEARABLES) return Promise.reject(new RangeError(`Invalid wearable appearance index ${index}`));
    if (!this.wearableIds) {
      this.wearableIds = this.loadWearableIds();
      this.wearableIds.catch(() => { this.wearableIds = undefined; });
    }
    return this.wearableIds.then(ids => {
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
    await Promise.all(Array.from({ length: Math.min(4, Math.max(1, groups.length)) }, worker));
    const ids: number[] = [];
    for (const [id, item] of definitions) {
      const source = item.lendTemplate === -1 ? item : definitions.get(item.lendId);
      if (source && (source.maleModels.length > 0 || source.femaleModels.length > 0)) ids.push(id);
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

  private async loadNpc(id: number): Promise<NpcActorModel> {
    const definition = parseNpc(await this.configFile(18, id >>> 7, id & 0x7f, `NPC ${id}`));
    const parts: DecodedModel[] = [];
    for (const modelId of definition.models.slice(0, MAX_PARTS)) {
      if (modelId < 0 || modelId === NO_MODEL) continue;
      const base = await this.model(modelId);
      parts.push(await this.recolored(base, definition.recolors, definition.retextures, [0, 0, 0], definition.resizeX, definition.resizeY));
    }
    return { mesh: mergeModels(parts), name: definition.name, options: definition.options, size: definition.size, standSeq: definition.standSeq, walkSeq: definition.walkSeq, renderAnim: definition.renderAnim };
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

function parseItem(data: Uint8Array): ItemDefinition {
  const r = new DataReader(data);
  const item: ItemDefinition = { maleModels: [], femaleModels: [], maleOffset: [0, 0, 0], femaleOffset: [0, 0, 0], recolors: [], retextures: [], lendId: -1, lendTemplate: -1 };
  let male = [-1, -1, -1], female = [-1, -1, -1], ended = false;
  while (r.remaining) {
    const op = r.u8(); if (op === 0) { ended = true; break; }
    if (op === 1) r.u16();
    else if (op === 2) r.string();
    else if ([4, 5, 6, 7, 8, 18, 23, 24, 25, 26, 78, 79, 90, 91, 92, 93, 95, 97, 98, 110, 111, 112, 121, 122].includes(op)) {
      if (op === 23) male[0] = modelOrNone(r.u16());
      else if (op === 24) male[1] = modelOrNone(r.u16());
      else if (op === 25) female[0] = modelOrNone(r.u16());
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
    else if (op === 42) r.i8();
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

function parseNpc(data: Uint8Array): NpcDefinition {
  const r = new DataReader(data);
  const npc: NpcDefinition = { models: [], name: 'null', options: Array(5).fill(null), size: 1, standSeq: -1, walkSeq: -1, renderAnim: -1, resizeX: 128, resizeY: 128, recolors: [], retextures: [] };
  let ended = false;
  while (r.remaining) {
    const op = r.u8(); if (op === 0) { ended = true; break; }
    if (op === 1) npc.models.push(...readU16List(r, 64).map(modelOrNone));
    else if (op === 2) npc.name = r.string();
    else if (op === 12) npc.size = clampInt(r.u8(), 1, 16);
    else if (op === 13) { const v = r.u16(); npc.standSeq = v === 0xffff ? -1 : v; }
    else if (op === 127) { const v = r.u16(); npc.renderAnim = v === 0xffff ? -1 : v; }
    else if (op === 14) { const v = r.u16(); npc.walkSeq = v === 0xffff ? -1 : v; }
    else if ([15, 16, 18, 95, 102, 103, 119, 122, 138, 139, 142, 166, 167].includes(op)) r.u16();
    else if (op === 140) r.u8();
    else if (op === 17) r.skip(8);
    else if (op >= 30 && op <= 34) npc.options[op - 30] = visibleOption(r.string());
    else if (op >= 150 && op <= 154) npc.options[op - 150] = visibleOption(r.string());
    else if (op === 40) npc.recolors.push(...parsePairs(r));
    else if (op === 41) npc.retextures.push(...parsePairs(r));
    else if (op === 42) r.skip(r.u8());
    else if (op === 60) readU16List(r, 64);
    else if (op === 93 || op === 99 || op === 107 || op === 109 || op === 111 || op === 123 || op === 141 || op === 143 || op === 158 || op === 159 || op === 162) { /* flags */ }
    else if (op === 97) npc.resizeX = clampInt(r.u16(), 1, 2048);
    else if (op === 98) npc.resizeY = clampInt(r.u16(), 1, 2048);
    else if (op === 100 || op === 101 || op === 125) r.i8();
    else if (op === 106 || op === 118) {
      r.u16(); r.u16(); if (op === 118) r.u16();
      const count = r.u8(); r.skip((count + 1) * 2);
    } else if (op === 113) r.skip(4);
    else if (op === 114) r.skip(2);
    else if (op === 121) { const count = r.u8(); for (let i = 0; i < count; i++) { r.u8(); r.skip(3); } }
    else if (op === 134) r.skip(9);
    else if (op === 135 || op === 136) { r.u8(); r.u16(); }
    else if (op === 128 || op === 163 || op === 165) r.u8();
    else if (op === 137) r.u16();
    else if (op === 155) r.skip(4);
    else if (op === 160) r.skip(r.u8() * 2);
    else if (op === 164) r.skip(4);
    else if (op === 249) skipParams(r);
    else throw new Error(`Unsupported NPC-definition opcode ${op}`);
  }
  if (!ended) throw new Error('Unterminated NPC definition');
  return npc;
}

function mergeModels(parts: readonly DecodedModel[]): DecodedModel {
  const vertices = parts.reduce((n, part) => n + part.x.length, 0), faces = parts.reduce((n, part) => n + part.a.length, 0);
  if (vertices > MAX_MERGED_VERTICES || faces > MAX_MERGED_FACES) throw new RangeError('Actor model exceeds merge limits');
  const x = new Int32Array(vertices), y = new Int32Array(vertices), z = new Int32Array(vertices);
  const a = new Int32Array(faces), b = new Int32Array(faces), c = new Int32Array(faces), colors = new Uint16Array(faces);
  const alphas = new Int8Array(faces), textures = new Int16Array(faces).fill(-1), texCoords = new Int8Array(faces).fill(-1), renderTypes = new Int8Array(faces);
  const vertexSkins = new Uint8Array(vertices).fill(255), faceSkins = new Uint8Array(faces).fill(255);
  const texP: number[] = [], texM: number[] = [], texN: number[] = [];
  let vertexAt = 0, faceAt = 0;
  for (const part of parts) {
    const texAt = texP.length;
    x.set(part.x, vertexAt); y.set(part.y, vertexAt); z.set(part.z, vertexAt);
    for (let i = 0; i < part.a.length; i++) {
      a[faceAt + i] = part.a[i] + vertexAt; b[faceAt + i] = part.b[i] + vertexAt; c[faceAt + i] = part.c[i] + vertexAt;
      if (part.texCoords && part.texCoords[i] >= 0) texCoords[faceAt + i] = texAt + part.texCoords[i];
    }
    colors.set(part.colors, faceAt);
    if (part.alphas) alphas.set(part.alphas, faceAt);
    if (part.textures) textures.set(part.textures, faceAt);
    if (part.renderTypes) renderTypes.set(part.renderTypes, faceAt);
    if (part.vertexSkins) vertexSkins.set(part.vertexSkins as Uint8Array, vertexAt);
    if (part.faceSkins) faceSkins.set(part.faceSkins as Uint8Array, faceAt);
    if (part.texP) for (let i = 0; i < part.texP.length; i++) { texP.push(part.texP[i] + vertexAt); texM.push(part.texM![i] + vertexAt); texN.push(part.texN![i] + vertexAt); }
    vertexAt += part.x.length; faceAt += part.a.length;
  }
  return { x, y, z, a, b, c, colors, alphas, textures, texCoords, renderTypes, vertexSkins, faceSkins, texP: Uint16Array.from(texP), texM: Uint16Array.from(texM), texN: Uint16Array.from(texN) };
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
