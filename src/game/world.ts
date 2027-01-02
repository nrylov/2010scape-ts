/**
 * Adapted from 2010scape revision-623 client protocol code.
 * Copyright (C) 2026 Nikolai Rylov. AGPL-3.0-only; derived work.
 */
import { faceDirection14To2048 } from './facing';
import { BitReader } from './bits.ts';
import { Reader } from './shared/binary.ts';
import { applyMisc, newMiscState, type MiscState } from './handlers/apply.ts';
import type { MiscPacket } from './handlers/misc.ts';
import { readNpcHit, readPlayerHit, readSecondHit, type HitRecord } from './hits.ts';
import { TELEPORT, type ForceMove, type MoveEvent } from '../render/actors/motion.ts';
import { NPC_DIRS, RUN_DIRS, ServerOp, WALK_DIRS } from './shared/protocol.ts';

export interface ActorAnimation { id: number; delay: number; version: number; /** the four ids of the mask (standing, crawling, walking, running) when they differ from `id` */ ids?: readonly number[]; }
/** The four animation ids of an animation mask, 65535 -> -1. */
function readAnimation(r: Reader, version: number): ActorAnimation {
  const ids = [r.add16(), r.add16(), r.add16(), r.add16()].map(v => (v === 0xffff ? -1 : v)), id = ids[0];
  const a: ActorAnimation = { id, delay: r.neg8(), version }; if (ids.some(v => v !== id)) a.ids = ids;
  return a;
}
const s8 = (v: number) => (v << 24) >> 24;
/** Appearance byte 4 (client rda.ld): the player is left out of the scene, except for staff (rights 2 and up on a live world). */
export const hiddenPlayer = (appearance: Uint8Array | undefined, viewerRights: number) => appearance?.[4] === 1 && viewerRights < 2;

export interface RemotePlayer { index: number; x: number; y: number; plane: number; name: string; combat: number; combatTotal?: number; ad?: number; appearance?: Uint8Array; animation?: ActorAnimation; faceDirection?: number | null; /** counts face-direction masks received (the mask is one-shot even when the value repeats) */ faceDirectionV?: number; faceEntity?: number | null; /** recent movement updates, oldest first (see MoveEvent) */ moves?: MoveEvent[]; movementDirection?: number; /** appearance-priority byte of mask 0x8000 (client rda.Yc) */ priority?: boolean; }
export interface RemoteNpc { index: number; id: number; x: number; y: number; plane: number; animation?: ActorAnimation; faceEntity?: number | null; faceTile?: { x: number; y: number; v: number }; /** Orientation from the add block (client uh.a: ((dir + 4) & 7) << 11 of 16384), as 0..2047 (0 = south, 512 = west). */ faceDirection?: number; moves?: MoveEvent[]; movementDirection?: number; }
export interface Item { id: number; amount: number; }
export interface ZoneObject { id: number; x: number; y: number; plane: number; shape: number; rotation: number; removed: boolean; }
export interface GroundItem { id: number; amount: number; x: number; y: number; plane: number; }
export interface ProjectileEvent {
  id: number; x: number; y: number; plane: number; dx: number; dy: number; target: number;
  startHeight: number; endHeight: number; delay: number; arrival: number; slope: number; offset: number; flag: boolean;
  /** Half-tile packets 104/20: exact start/end in 128-unit scene space (overrides x/y/dx/dy centring) and the source entity of packet 20. */
  fine?: { startX: number; startZ: number; endX: number; endZ: number }; source?: number;
}
export interface HintArrow {
  type: number; sprite: number; model: number;
  entity?: number; x?: number; y?: number; plane?: number; height?: number; radius?: number;
}
export interface GrandExchangeOffer {
  state: number; item: number; price: number; quantity: number; completed: number; coins: number;
}

/**
 * Client-side game state decoded from revision-623 server packets. Mirrors the
 * original client's player/NPC info logic (qn.a, haa.a, bu.a, un.t, uh.a).
 */
export class ClientWorld {
  index = 0;
  rights = 0;
  /** Five native login flags after rights; retained for client-script account behavior. */
  readonly loginFlags: number[] = [];
  accountFlag = false;
  /** Native signed 24-bit login/account value exposed by script command6910. */
  accountCredit = 0;
  members = false;
  x = 0; y = 0; plane = 0;
  baseX = 0; baseY = 0;
  /** Region XTEA keys keyed by mapsquare ((regionX << 8) | regionY). */
  readonly regionKeys = new Map<number, readonly [number, number, number, number]>();
  /** Updated on every map rebuild, including scene origin and copied region keys. */
  lastRebuild?: {
    chunkX: number; chunkY: number; baseX: number; baseY: number; force: boolean;
    keys: ReadonlyMap<number, readonly [number, number, number, number]>;
    dynamic?: boolean;
    templates?: readonly (number | null)[];
    mapRegions?: readonly { regionX: number; regionY: number; xteaKeys: readonly [number, number, number, number] }[];
  };
  appearance?: Uint8Array;
  playerAnimation?: ActorAnimation;
  faceDirection: number | null = null;
  faceDirectionV = 0;
  faceEntity: number | null = null;
  movementDirection: number | null = null;
  /** Recent movement updates of the local player (MoveEvent), oldest first; the actor renderer walks them. */
  readonly moves: MoveEvent[] = [];
  private moveSeq = 0;
  /** Persistent step type per player (client ko.q, mask 0x1): 1 walk, 2 run. */
  private readonly moveTypes = new Int8Array(2048).fill(1);
  /** Players moved by the running player info whose masks are still to be read (client rda.Zc): the masks may change the step type. */
  private readonly movedNow = new Set<number>();
  /** Latest animation masks for remote player indices. Version changes even when the id repeats. */
  readonly animations = new Map<number, ActorAnimation>();
  /** Latest animation masks for NPC indices. */
  readonly npcAnimations = new Map<number, ActorAnimation>();
  readonly players = new Map<number, RemotePlayer>();
  readonly npcs = new Map<number, RemoteNpc>();
  npcOrder: number[] = [];
  readonly messages: { type: number; text: string; from?: string }[] = [];
  readonly friends = new Map<string, number>(); // name -> world (0 offline)
  friendsLoaded = false;
  readonly privateMessages: { from: string }[] = [];
  readonly levels: number[] = Array(25).fill(1);
  readonly xp: number[] = Array(25).fill(0);
  readonly inventories = new Map<number, (Item | null)[]>();
  readonly varps = new Map<number, number>();
  readonly varbits = new Map<number, number>();
  readonly varcs = new Map<number, number>();
  readonly texts = new Map<number, string>();
  readonly subInterfaces = new Map<number, number>(); // parent hash -> interface
  readonly hiddenComponents = new Map<number, boolean>();
  readonly hints = new Map<number, HintArrow>();
  readonly grandExchangeOffers = new Map<number, GrandExchangeOffer>();
  topInterface = -1;
  runEnergy = 100;
  /** Misc packets (handlers/misc.ts): weight, minimap state, walk option, flags. */
  readonly misc: MiscState = newMiscState();
  /** Every decoded misc packet, after the world state was updated (audio, minimap flag, social, UI subscribe here). */
  onMisc?: (p: MiscPacket, op: number) => void;
  /** WorldList 76 received in game (the lobby client decodes it with the same layout). */
  onWorldList?: (body: Uint8Array) => void;
  readonly objects = new Map<string, ZoneObject>();
  /** Scene hooks (W07): a loc was added/removed by the server, a zone's dynamic content was cleared, a varp/varbit changed. */
  onObject?: (o: ZoneObject) => void;
  onZoneClear?: (x: number, y: number, plane: number) => void;
  onVar?: (kind: 'varp' | 'varbit', id: number) => void;
  readonly groundItems: GroundItem[] = [];
  /** Effects (W09): bumped whenever `groundItems` changes (add / remove / amount update / zone clear). */
  groundRev = 0;
  /** Actor spot animation masks (player 0x8 slot 0, 0x1000 slot 1, NPC 0x800 slot 1): client ec.a(height << 16 | delay, id, rotation). */
  onGraphic?: (npc: boolean, index: number, slot: number, id: number, height: number, delay: number, rotation: number) => void;
  /** Projectile packet 86 (client rca.a / kh). Tile coordinates are absolute; heights in 128-unit model space. */
  onProjectile?: (p: ProjectileEvent) => void;
  /** SpotGraphic packet 101 (client es.J / vr): height byte is in client units (4 per scene unit), delay in 20 ms cycles. */
  onSpotGraphic?: (id: number, x: number, y: number, plane: number, height: number, delay: number, rotation: number) => void;
  /** ObjectAnim packet 16 (client ko.n / bga.a). */
  onObjectAnim?: (x: number, y: number, plane: number, shape: number, rotation: number, anim: number) => void;
  /** Packets decoded so far, by opcode (diagnostics). */
  readonly hits: { npc: boolean; index: number; damage: number; type: number }[] = [];
  /** Force-chat update mask (player 0x800, NPC 0x20): server-set overhead text. */
  onForceChat?: (npc: boolean, index: number, text: string) => void;
  /** Hit-splat masks (player 0x2/0x20000, NPC 0x10/0x400): damage, splat type and bar ratio (-1 = no bar update). */
  onHit?: (npc: boolean, index: number, hit: HitRecord) => void;
  /** Timer bar update mask (player 0x200 / NPC 0x100, client jc.a / ks.b: Cc = Ub + X + cycle): `alt` = bit 15 of the first word (selects the second sprite pair), `total` = X, `delay` = Ub, `step` = Gc. */
  onTimerBar?: (npc: boolean, index: number, bar: { total: number; alt: boolean; delay: number; step: number }) => void;
  private readonly hitScratch: HitRecord = { damage: 0, type: 0, ratio: -1 };
  readonly projectiles: { id: number; x: number; y: number; target: number; startHeight: number; endHeight: number; delay: number; arrival: number }[] = [];
  readonly seen = new Map<number, number>();
  readonly sounds: { kind: 'synth' | 'vorbis'; id: number; repeat: number; delay: number; volume: number; rate: number }[] = [];

  // GPI state (client kga.Sd, cea.d)
  private readonly activity = new Uint8Array(2048);
  private readonly localList = new Set<number>();
  private readonly regionHashes = new Int32Array(2048);
  zoneX = 0; zoneY = 0; zonePlane = 0;

  /** Local player's appearance-priority flag (mask 0x8000). */
  priority = false;
  get inventory() { return this.inventories.get(93) ?? []; }
  get equipment() { return this.inventories.get(94) ?? []; }

  apply(op: number, body: Uint8Array) {
    this.seen.set(op, (this.seen.get(op) ?? 0) + 1);
    const r = new Reader(body);
    switch (op) {
      case ServerOp.GrandExchangeSlot: {
        const slot = r.u8(), state = r.u8();
        if (state === 0) { this.grandExchangeOffers.delete(slot); return; }
        this.grandExchangeOffers.set(slot, {
          state, item: r.u16(), price: r.i32(), quantity: r.i32(), completed: r.i32(), coins: r.i32(),
        });
        return;
      }
      case ServerOp.HintArrow: {
        const header = r.u8(), slot = header >>> 5, type = header & 31;
        if (type === 0) { this.hints.delete(slot); return; }
        const hint: HintArrow = { type, sprite: r.u8(), model: -1 };
        if (type === 1 || type === 10) { hint.entity = r.u16(); r.take(6); }
        else if (type >= 2 && type <= 6) {
          hint.plane = r.u8(); hint.x = r.u16(); hint.y = r.u16();
          hint.height = r.u8() * 4; hint.radius = r.u16();
        } else throw new Error(`Unsupported hint type ${type}`);
        hint.model = r.u16();
        if (hint.model === 0xffff) hint.model = -1;
        this.hints.set(slot, hint);
        return;
      }
      case ServerOp.SoundEffect:
      case ServerOp.VorbisSound: {
        const id = r.u16(), repeat = r.u8(), delay = r.u16(), volume = r.u8();
        const synth = op === ServerOp.SoundEffect;
        this.sounds.push({ kind: synth ? 'synth' : 'vorbis', id, repeat, delay, volume, rate: synth ? r.u16() : 256 });
        return;
      }
      case ServerOp.RebuildNormal: return this.rebuild(r, body);
      case ServerOp.RebuildDynamic: {
        const chunkX = r.add16(), chunkY = r.u16();
        this.baseX = (chunkX - 6) << 3; this.baseY = (chunkY - 6) << 3;
        r.neg8(); r.add8(); const force = r.neg8() !== 0;
        const templates = new BitReader(body, r.pos), squares: number[] = [];
        const chunks: (number | null)[] = [];
        for (let i = 0; i < 4 * 13 * 13; i++) {
          if (templates.read(1) === 0) { chunks.push(null); continue; }
          const descriptor = templates.read(26);
          chunks.push(descriptor);
          const sourceChunkX = (descriptor >>> 14) & 0x3ff, sourceChunkY = (descriptor >>> 3) & 0x7ff;
          const square = ((sourceChunkX >>> 3) << 8) | (sourceChunkY >>> 3);
          if (!squares.includes(square)) squares.push(square);
        }
        r.pos = templates.bytePosition();
        this.regionKeys.clear();
        for (const square of squares) this.regionKeys.set(square, [r.i32(), r.i32(), r.i32(), r.i32()]);
        this.lastRebuild = {
          chunkX, chunkY, baseX: this.baseX, baseY: this.baseY, force, dynamic: true,
          templates: chunks.slice(), keys: new Map(this.regionKeys),
          mapRegions: [...this.regionKeys].map(([square, xteaKeys]) => ({ regionX: square >>> 8, regionY: square & 255, xteaKeys })),
        };
        return;
      }
      case ServerOp.PlayerInfo: return this.playerInfo(body);
      case ServerOp.NpcInfo: return this.npcInfo(body);
      case ServerOp.FriendsUpdate: {
        while (r.pos < body.length) {
          r.u8(); const name = r.text(); r.text(); const world = r.u16(); r.u8();
          if (world > 0) { r.text(); r.u8(); }
          this.friends.set(name, world);
        }
        this.friendsLoaded = true;
        return;
      }
      case ServerOp.PrivateMessageFrom: {
        // Text is huffman-coded; record that a message arrived and from whom.
        if (r.u8()) r.text();
        this.privateMessages.push({ from: r.text() });
        return;
      }
      case ServerOp.Message: {
        const type = r.smart(); r.i32(); const flags = r.u8();
        const from = flags & 1 ? r.text() : undefined;
        if (flags & 1 && flags & 2) r.text();
        this.messages.push({ type, text: r.text(), from });
        return;
      }
      case ServerOp.Skill: {
        const skill = r.u8(), level = r.u8(), xp = r.inverse32();
        this.levels[skill] = level; this.xp[skill] = xp;
        return;
      }
      case ServerOp.RunEnergy: this.runEnergy = r.u8(); return;
      case ServerOp.VarpSmall: { const v = (r.sub8() << 24) >> 24, id = r.le16(); this.varps.set(id, v); this.onVar?.('varp', id); return; }
      case ServerOp.VarpLarge: { const id = r.u16(); this.varps.set(id, r.le32()); this.onVar?.('varp', id); return; }
      case ServerOp.VarbitSmall: { const v = r.u8(), id = r.addLe16(); this.varbits.set(id, v); this.onVar?.('varbit', id); return; }
      case ServerOp.VarbitLarge: { const id = r.add16(); this.varbits.set(id, r.le32()); this.onVar?.('varbit', id); return; }
      case ServerOp.VarcSmall: { const v = (r.neg8() << 24) >> 24; this.varcs.set(r.add16(), v); return; }
      case ServerOp.VarcLarge: { r.add16(); const v = r.middle32(); this.varcs.set(r.u16(), v); return; }
      case ServerOp.IfOpenTop: { r.sub8(); this.topInterface = r.add16(); this.subInterfaces.clear(); return; }
      case ServerOp.IfOpenSub: { const id = r.le16(); r.sub8(); r.le16(); this.subInterfaces.set(r.middle32(), id); return; }
      case ServerOp.IfCloseSub: { r.u16(); this.subInterfaces.delete(r.i32()); return; }
      case ServerOp.IfSetText: { const hash = r.inverse32(); this.texts.set(hash, r.text()); return; }
      case ServerOp.IfSetHide: { const hash = r.i32(); r.addLe16(); this.hiddenComponents.set(hash, r.sub8() === 1); return; }
      case ServerOp.UpdateInvFull: {
        const id = r.u16(), key = r.u8() & 1 ? id | 0x10000 : id; const n = r.u16(); // flag 1: the other party's copy
        const items: (Item | null)[] = [];
        for (let i = 0; i < n; i++) {
          let amount = r.u8(); if (amount === 255) amount = r.i32();
          const id = r.add16() - 1;
          items.push(id >= 0 ? { id, amount } : null);
        }
        this.inventories.set(key, items);
        return;
      }
      case ServerOp.UpdateInvPartial: {
        const id = r.u16(), key = r.u8() & 1 ? id | 0x10000 : id;
        const items = this.inventories.get(key) ?? [];
        while (r.remaining) {
          const slot = r.smart(); const id = r.u16() - 1;
          let amount = 0;
          if (id >= 0) { amount = r.u8(); if (amount === 255) amount = r.i32(); }
          items[slot] = id >= 0 ? { id, amount } : null;
        }
        this.inventories.set(key, items);
        return;
      }
      case ServerOp.ZoneBase: this.zoneX = r.add8() << 3; this.zoneY = r.u8() << 3; this.zonePlane = r.add8(); return;
      case ServerOp.ZoneClear: {
        const y = this.baseY + (r.add8() << 3), x = this.baseX + (r.u8() << 3), plane = r.u8();
        for (let i = this.groundItems.length - 1; i >= 0; i--) {
          const g = this.groundItems[i];
          if (g.plane === plane && g.x >= x && g.x < x + 8 && g.y >= y && g.y < y + 8) { this.groundItems.splice(i, 1); this.groundRev++; }
        }
        for (const [k, o] of this.objects) if (o.plane === plane && o.x >= x && o.x < x + 8 && o.y >= y && o.y < y + 8) this.objects.delete(k);
        this.onZoneClear?.(x, y, plane);
        return;
      }
      case ServerOp.ObjectAdd: {
        const id = r.le16(), pos = r.add8(), attr = r.neg8();
        this.setObject(pos, id, attr >> 2, attr & 3, false);
        return;
      }
      case ServerOp.ObjectRemove: {
        const attr = r.sub8(), pos = r.sub8();
        this.setObject(pos, -1, attr >> 2, attr & 3, true);
        return;
      }
      case ServerOp.GroundItemAdd: {
        const amount = r.u16(), id = r.le16(), pos = r.u8();
        this.groundItems.push({ id, amount, ...this.tileOf(pos) }); this.groundRev++;
        return;
      }
      case ServerOp.Projectile: {
        // client rca.a (un.U): u8 pos (bit 7 = ground-following flag), s8 dx, s8 dy, s16 target, u16 gfx, u8 h0, u8 h1, u16 delay, u16 arrival, u8 slope (255 = none), u16 offset
        const pos = r.u8(), dx = (r.u8() << 24) >> 24, dy = (r.u8() << 24) >> 24;
        const rawTarget = r.u16(), target = rawTarget > 32767 ? rawTarget - 65536 : rawTarget;
        const id = r.u16(), startHeight = r.u8() * 4, endHeight = r.u8() * 4, delay = r.u16(), arrival = r.u16();
        const slope = r.u8(), offset = r.u16();
        const x = this.baseX + this.zoneX + ((pos >> 3) & 7), y = this.baseY + this.zoneY + (pos & 7);
        this.projectiles.push({ id, x, y, target, startHeight, endHeight, delay, arrival });
        if (this.projectiles.length > 1024) this.projectiles.shift();
        this.onProjectile?.({ id, x, y, plane: this.zonePlane, dx, dy, target, startHeight, endHeight, delay, arrival, slope: slope === 255 ? -1 : slope, offset, flag: (pos & 128) !== 0 });
        return;
      }
      case ServerOp.GroundItemRemove: {
        const id = r.le16(), pos = r.add8();
        const t = this.tileOf(pos);
        const i = this.groundItems.findIndex(g => g.id === id && g.x === t.x && g.y === t.y && g.plane === t.plane);
        if (i >= 0) { this.groundItems.splice(i, 1); this.groundRev++; }
        return;
      }
      case ServerOp.GroundItemUpdate: {
        // client ie.q: u8 pos, u16 id, u16 old amount, u16 new amount; the matching stack changes in place
        const t = this.tileOf(r.u8()), id = r.u16(), oldAmount = r.u16(), newAmount = r.u16();
        const g = this.groundItems.find(g => g.id === (id & 32767) && g.amount === oldAmount && g.x === t.x && g.y === t.y && g.plane === t.plane);
        if (g) { g.amount = newAmount; this.groundRev++; }
        return;
      }
      case ServerOp.SpotGraphic: {
        const t = this.tileOf(r.u8()), id = r.u16(), height = r.u8(), delay = r.u16(), rotation = r.u8();
        this.onSpotGraphic?.(id, t.x, t.y, t.plane, height, delay, rotation);
        return;
      }
      case ServerOp.ObjectAnim: {
        const anim = r.u16(), t = this.tileOf(r.sub8()), attr = r.sub8();
        this.onObjectAnim?.(t.x, t.y, t.plane, attr >> 2, attr & 3, anim === 0xffff ? -1 : anim);
        return;
      }
      default: if (!applyMisc(this, op, body) && op === ServerOp.WorldList) this.onWorldList?.(body); return;
    }
  }

  tileOf(pos: number) {
    return { x: this.baseX + this.zoneX + ((pos >> 4) & 7), y: this.baseY + this.zoneY + (pos & 7), plane: this.zonePlane };
  }

  private setObject(pos: number, id: number, shape: number, rotation: number, removed: boolean) {
    const t = this.tileOf(pos);
    const layer = shape <= 3 ? 0 : shape <= 8 ? 1 : shape <= 21 ? 2 : 3;
    const o: ZoneObject = { id, ...t, shape, rotation, removed };
    this.objects.set(`${t.plane}:${t.x}:${t.y}:${layer}`, o);
    this.onObject?.(o);
  }

  /** RebuildNormal; the first one after login carries the GPI init (client il.a). */
  private rebuild(r: Reader, body: Uint8Array) {
    if (!this.x && !this.y) {
      r.pos = this.initialisePlayers(body);
    }
    r.add8();
    const force = r.u8() !== 0;
    const chunkY = r.le16(), chunkX = r.addLe16();
    this.baseX = (chunkX - 6) << 3;
    this.baseY = (chunkY - 6) << 3;
    this.regionKeys.clear();
    const firstX = (chunkX - 6) >> 3, lastX = (chunkX + 6) >> 3;
    const firstY = (chunkY - 6) >> 3, lastY = (chunkY + 6) >> 3;
    for (let rx = firstX; rx <= lastX; rx++) for (let ry = firstY; ry <= lastY; ry++) {
      const key: [number, number, number, number] = [r.i32(), r.i32(), r.i32(), r.i32()];
      this.regionKeys.set((rx << 8) | ry, key);
    }
    this.lastRebuild = {
      chunkX, chunkY, baseX: this.baseX, baseY: this.baseY, force,
      keys: new Map(this.regionKeys),
      mapRegions: [...this.regionKeys].map(([square, xteaKeys]) => ({ regionX: square >>> 8, regionY: square & 255, xteaKeys })),
    };
  }

  /** Login/reconnect GPI init (client il.a), including a fresh visibility mirror. */
  initialisePlayers(body: Uint8Array): number {
    const bits = new BitReader(body);
    const pos = bits.read(30);
    this.plane = pos >>> 28; this.x = (pos >> 14) & 0x3fff; this.y = pos & 0x3fff;
    this.localList.clear(); this.localList.add(this.index);
    this.players.clear(); this.animations.clear(); this.npcAnimations.clear(); this.playerAnimation = undefined;
    this.faceDirection = null; this.faceEntity = null; this.movementDirection = null; this.activity.fill(0);
    for (let i = 1; i < 2048; i++) if (i !== this.index) this.regionHashes[i] = bits.read(18);
    return bits.bytePosition();
  }

  private readSkip(bits: BitReader) {
    const type = bits.read(2);
    return type === 0 ? 0 : type === 1 ? bits.read(5) : type === 2 ? bits.read(8) : bits.read(11);
  }

  /** Player info (opcode 26): four passes over local/external slots, then masks. */
  private playerInfo(body: Uint8Array) {
    const bits = new BitReader(body);
    const flagged: number[] = [];
    const locals = [...this.localList].sort((a, b) => a - b);
    const externals: number[] = [];
    for (let i = 1; i < 2048; i++) if (!this.localList.has(i)) externals.push(i);
    const pass = (list: number[], want: number, local: boolean) => {
      let skip = 0;
      for (const i of list) {
        if ((this.activity[i] & 1) !== want) continue;
        if (skip > 0) { skip--; this.activity[i] |= 2; continue; }
        if (bits.read(1) === 0) { skip = this.readSkip(bits); this.activity[i] |= 2; continue; }
        if (local) this.localUpdate(i, bits, flagged);
        else if (this.externalUpdate(i, bits, flagged)) this.activity[i] |= 2;
      }
      bits.align();
    };
    pass(locals, 0, true);
    pass(locals, 1, true);
    pass(externals, 1, false);
    pass(externals, 0, false);
    for (let i = 1; i < 2048; i++) this.activity[i] >>= 1;
    const r = new Reader(body);
    r.pos = bits.bytePosition();
    for (const i of flagged) this.playerMasks(i, r);
  }

  private moveTo(i: number, x: number, y: number, plane: number) {
    if (i === this.index) { this.x = x; this.y = y; this.plane = plane; }
    const p = this.players.get(i);
    if (p) { p.x = x; p.y = y; p.plane = plane; }
  }

  private static record(list: MoveEvent[], e: MoveEvent) { list.push(e); if (list.length > 16) list.shift(); }
  private playerMoved(i: number, type: number, force?: ForceMove, moved = true) {
    const { x, y } = this.positionOf(i), e: MoveEvent = { seq: ++this.moveSeq, x, y, type, force, moved };
    if (i === this.index) ClientWorld.record(this.moves, e);
    else { const p = this.players.get(i); if (p) ClientWorld.record(p.moves ??= [], e); }
  }
  private npcMoved(n: RemoteNpc, type: number) { ClientWorld.record(n.moves ??= [], { seq: ++this.moveSeq, x: n.x, y: n.y, type, moved: true }); }

  private setMovementDirection(i: number, direction: number) {
    if (i === this.index) this.movementDirection = direction;
    else { const p = this.players.get(i); if (p) p.movementDirection = direction; }
  }

  private positionOf(i: number) {
    if (i === this.index) return { x: this.x, y: this.y, plane: this.plane };
    return this.players.get(i) ?? { x: 0, y: 0, plane: 0 };
  }

  private localUpdate(i: number, bits: BitReader, flagged: number[]) {
    const masks = bits.read(1) === 1;
    if (masks) flagged.push(i);
    const type = bits.read(2);
    const pos = this.positionOf(i);
    if (type === 0) {
      if (masks) return;
      // Removed from view. il.a keeps the map square the player was last seen in: later external updates are relative to it.
      if (this.players.has(i)) this.regionHashes[i] = (pos.plane << 16) | ((pos.x >> 6) << 8) | (pos.y >> 6);
      this.localList.delete(i);
      this.players.delete(i);
      this.animations.delete(i);
      if (bits.read(1)) this.externalUpdate(i, bits, flagged);
      return;
    }
    if (type === 1) { const direction = bits.read(3), [dx, dy] = WALK_DIRS[direction]; this.setMovementDirection(i, direction); this.moveTo(i, pos.x + dx, pos.y + dy, pos.plane); }
    else if (type === 2) { const [dx, dy] = RUN_DIRS[bits.read(4)]; this.setMovementDirection(i, WALK_DIRS.findIndex(([x,y]) => x === Math.sign(dx) && y === Math.sign(dy))); this.moveTo(i, pos.x + dx, pos.y + dy, pos.plane); }
    else if (bits.read(1) === 0) {
      const v = bits.read(12);
      const dz = v >> 10, dx = ((v >> 5) & 31) << 27 >> 27, dy = (v & 31) << 27 >> 27;
      this.moveTo(i, pos.x + dx, pos.y + dy, (pos.plane + dz) & 3);
    } else {
      const v = bits.read(30);
      const dz = v >> 28, dx = (v >> 14) & 0x3fff, dy = v & 0x3fff;
      this.moveTo(i, (pos.x + dx) & 0x3fff, (pos.y + dy) & 0x3fff, (pos.plane + dz) & 3);
    }
    if (masks) this.movedNow.add(i); else this.playerMoved(i, this.moveTypes[i]);
  }

  /** Returns true when the slot was added to the local list. */
  private externalUpdate(i: number, bits: BitReader, flagged: number[]): boolean {
    const type = bits.read(2);
    if (type === 0) {
      if (bits.read(1)) this.externalUpdate(i, bits, flagged);
      const lx = bits.read(6), ly = bits.read(6);
      if (bits.read(1)) flagged.push(i);
      const hash = this.regionHashes[i];
      const plane = hash >> 16, rx = (hash >> 8) & 0xff, ry = hash & 0xff;
      this.localList.add(i);
      this.animations.delete(i);
      this.players.set(i, { index: i, x: (rx << 6) + lx, y: (ry << 6) + ly, plane, name: '', combat: 0 });
      return true;
    }
    const old = this.regionHashes[i];
    if (type === 1) {
      const dz = bits.read(2);
      this.regionHashes[i] = ((((old >> 16) + dz) & 3) << 16) | (old & 0xffff);
    } else if (type === 2) {
      const v = bits.read(5);
      const [dx, dy] = WALK_DIRS[v & 7];
      const plane = ((old >> 16) + (v >> 3)) & 3;
      this.regionHashes[i] = (plane << 16) | ((((old >> 8) & 0xff) + dx & 0xff) << 8) | (((old & 0xff) + dy) & 0xff);
    } else {
      const v = bits.read(18);
      const plane = ((old >> 16) + (v >> 16)) & 3;
      this.regionHashes[i] = (plane << 16) | (((((old >> 8) & 0xff) + ((v >> 8) & 0xff)) & 0xff) << 8) | (((old & 0xff) + (v & 0xff)) & 0xff);
    }
    return false;
  }

  /** Player masks in client order (jc.a); only appearance contents are kept. */
  private playerMasks(i: number, r: Reader) {
    let mask = r.u8();
    if (mask & 0x80) mask += r.u8() << 8;
    if (mask & 0x4000) mask += r.u8() << 16;
    const moved = this.movedNow.delete(i), tempType = mask & 0x400 ? s8(r.sub8()) : -1;
    let force: ForceMove | undefined;
    if (mask & 0x40) {
      const length = r.sub8();
      const data = Uint8Array.from(r.take(length), b => (b - 128) & 0xff);
      this.readAppearance(i, data);
    }
    if (mask & 0x1) this.moveTypes[i] = r.u8();
    if (mask & 0x10) {
      // Client rda.md: 14-bit heading (16384 = full turn), the same unit as 0x3fff & atan2 * 2607.59; actors here use 2048.
      const direction = faceDirection14To2048(r.le16());
      if (i === this.index) { this.faceDirection = direction; this.faceDirectionV++; }
      else { const p = this.players.get(i); if (p) { p.faceDirection = direction; p.faceDirectionV = (p.faceDirectionV ?? 0) + 1; } }
    }
    if (mask & 0x2000) {
      // Forced movement (client ec.nb..Hb, rb.a / gf.a): tiles relative to the new position, delays in cycles.
      const { x, y } = this.positionOf(i);
      force = { startX: x + s8(r.u8()), startY: y + s8(r.sub8()), endX: x + s8(r.sub8()), endY: y + s8(r.sub8()), start: r.u16(), end: r.u16(), direction: r.add8() };
    }
    if (mask & 0x4) {
      if (i === this.index) this.playerAnimation = readAnimation(r, (this.playerAnimation?.version ?? 0) + 1);
      else {
        const animation = readAnimation(r, (this.animations.get(i)?.version ?? 0) + 1);
        this.animations.set(i, animation);
        const p = this.players.get(i); if (p) p.animation = animation;
      }
    }
    if (mask & 0x10000) { const n = r.sub8(); for (let k = 0; k < n; k++) { const v = r.le16(); if ((v & 0xc000) === 0xc000) r.addLe16(); r.u16(); } }
    if (mask & 0x20) {
      const target = r.le16(), faceEntity = target === 0xffff ? null : target;
      if (i === this.index) this.faceEntity = faceEntity;
      else { const p = this.players.get(i); if (p) p.faceEntity = faceEntity; }
    }
    if (mask & 0x8000) { const yc = r.sub8() === 1; if (i === this.index) this.priority = yc; else { const p = this.players.get(i); if (p) p.priority = yc; } }
    if (mask & 0x100) { const n = r.u8(); r.take(n * 5); }
    if (mask & 0x200) { const n = r.addLe16(), delay = r.u8(), step = r.neg8(); this.onTimerBar?.(false, i, { total: n & 0x7fff, alt: (n & 0x8000) !== 0, delay, step }); }
    if (mask & 0x800) { const text = r.text(); this.onForceChat?.(false, i, text); }
    if (mask & 0x2) { const h = readPlayerHit(r, this.hitScratch); this.recordHit(false, i, h.damage, h.type); this.onHit?.(false, i, h); }
    if (mask & 0x1000) { const id = r.addLe16(), v = r.i32(), rot = r.add8(); this.onGraphic?.(false, i, 1, id === 0xffff ? -1 : id, v >> 16, v & 0xffff, rot); }
    if (mask & 0x8) { const id = r.u16(), v = r.i32(), rot = r.neg8(); this.onGraphic?.(false, i, 0, id === 0xffff ? -1 : id, v >> 16, v & 0xffff, rot); }
    if (mask & 0x40000) r.take(8);
    if (mask & 0x20000) { const h = readSecondHit(r, this.hitScratch); this.recordHit(false, i, h.damage, h.type); this.onHit?.(false, i, h); }
    if (moved || force) this.playerMoved(i, tempType === -1 ? this.moveTypes[i] : tempType, force, moved);
  }

  private readAppearance(i: number, data: Uint8Array) {
    const r = new Reader(data);
    r.u8(); r.take(4);
    for (let slot = 0; slot < 12; slot++) {
      const hi = r.u8();
      if (!hi) continue;
      const value = (hi << 8) | r.u8();
      if (slot === 0 && value === 0xffff) { r.u16(); r.u8(); break; }
    }
    r.take(5); r.u16();
    const name = r.text();
    const combat = r.u8(), total = r.u8(), ad = r.u8();
    if (i === this.index) { this.name = name; this.combat = combat; this.combatTotal = total; this.appearance = data.slice(); return; }
    const p = this.players.get(i);
    if (p) { p.name = name; p.combat = combat; p.combatTotal = total; p.ad = ad === 255 ? -1 : ad; p.appearance = data.slice(); }
  }

  name = '';
  /** Own combat level and the level including summoning (appearance block, client rda.sd / Bd). */
  combat = 3; combatTotal = 3;

  private recordHit(npc: boolean, index: number, damage: number, type: number) {
    this.hits.push({ npc, index, damage, type });
    if (this.hits.length > 1024) this.hits.shift();
  }

  /** NPC info (opcode 112; client un.t / uh.a / ks.b). */
  private npcInfo(body: Uint8Array) {
    const bits = new BitReader(body);
    const count = bits.read(8);
    const flagged: number[] = [];
    const kept: number[] = [];
    for (let n = 0; n < this.npcOrder.length; n++) {
      const index = this.npcOrder[n];
      if (n >= count) { this.npcs.delete(index); this.npcAnimations.delete(index); continue; }
      const npc = this.npcs.get(index)!;
      if (bits.read(1) === 0) { kept.push(index); continue; }
      const type = bits.read(2);
      if (type === 3) { this.npcs.delete(index); this.npcAnimations.delete(index); continue; }
      kept.push(index);
      if (type === 1) { const direction = bits.read(3), [dx, dy] = NPC_DIRS[direction]; npc.x += dx; npc.y += dy; npc.movementDirection = direction; this.npcMoved(npc, 1); if (bits.read(1)) flagged.push(index); }
      else if (type === 2) {
        if (bits.read(1)) { for (let k = 0; k < 2; k++) { const direction = bits.read(3), [dx, dy] = NPC_DIRS[direction]; npc.x += dx; npc.y += dy; npc.movementDirection = direction; this.npcMoved(npc, 2); } }
        else { const direction = bits.read(3), [dx, dy] = NPC_DIRS[direction]; npc.x += dx; npc.y += dy; npc.movementDirection = direction; this.npcMoved(npc, 0); }
        if (bits.read(1)) flagged.push(index);
      } else flagged.push(index);
    }
    while (bits.remaining >= 15) {
      const index = bits.read(15);
      if (index === 32767) break;
      if (bits.read(1)) flagged.push(index);
      const plane = bits.read(2);
      const dy = (bits.read(5) << 27) >> 27;
      const direction = bits.read(3);
      const dx = (bits.read(5) << 27) >> 27;
      const teleport = bits.read(1) === 1; // else an NPC still in view walks to its new tile (client ks.b)
      const id = bits.read(14);
      // An index the client already tracks is replaced, never listed twice (a duplicate slot would draw the NPC twice and shift every later bit).
      const old = this.npcs.get(index);
      if (old) { const at = kept.indexOf(index); if (at >= 0) kept.splice(at, 1); this.npcAnimations.delete(index); }
      this.npcs.set(index, { index, id, x: this.x + dx, y: this.y + dy, plane, faceDirection: ((direction + 4) & 7) * 256, moves: old?.moves });
      this.npcMoved(this.npcs.get(index)!, teleport ? TELEPORT : 1);
      kept.push(index);
    }
    this.npcOrder = kept;
    const r = new Reader(body.subarray(bits.bytePosition()));
    for (const index of flagged) {
      let mask = r.u8();
      if (mask & 1) mask |= r.u8() << 8;
      if (mask & 0x800) { const id = r.addLe16(), v = r.inverse32(), rot = r.u8(); this.onGraphic?.(true, index, 1, id === 0xffff ? -1 : id, v >> 16, v & 0xffff, rot); }
      if (mask & 0x20) { const text = r.text(); this.onForceChat?.(true, index, text); }
      if (mask & 0x100) { const n = r.addLe16(), delay = r.sub8(), step = r.neg8(); this.onTimerBar?.(true, index, { total: n & 0x7fff, alt: (n & 0x8000) !== 0, delay, step }); }
      if (mask & 2) this.npcs.get(index)!.id = r.u16();
      if (mask & 4) {
        const animation = readAnimation(r, (this.npcAnimations.get(index)?.version ?? 0) + 1);
        this.npcAnimations.set(index, animation);
        const npc = this.npcs.get(index); if (npc) npc.animation = animation;
      }
      if (mask & 0x10) { const h = readNpcHit(r, this.hitScratch); this.recordHit(true, index, h.damage, h.type); this.onHit?.(true, index, h); }
      if (mask & 0x80) {
        const target = r.add16(), faceEntity = target === 0xffff ? null : target;
        const npc = this.npcs.get(index); if (npc) npc.faceEntity = faceEntity;
      }
      if (mask & 0x400) { const h = readSecondHit(r, this.hitScratch); this.recordHit(true, index, h.damage, h.type); this.onHit?.(true, index, h); }
      if (mask & 8) {
        // Half-tile units: the server sends 2 * tile + size; the client (eu.a) aims at 256 * (value - 2 * region base).
        const x = r.add16(), y = r.le16(), npc = this.npcs.get(index);
        if (npc) npc.faceTile = { x, y, v: (npc.faceTile?.v ?? 0) + 1 };
      }
    }
  }
}
