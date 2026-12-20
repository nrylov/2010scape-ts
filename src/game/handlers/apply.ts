/**
 * Applies decoded misc packets (handlers/misc.ts) to the ClientWorld and tells subsystems through `world.onMisc`.
 * Interface-state packets (UI_MISC_OPS) and chat packets (CHAT_MISC_OPS) are consumed by src/ui/packetExtras.ts and
 * src/social/client.ts from the raw packet; the world only records that they arrived.
 */
import type { ClientWorld } from '../world';
import { CHAT_MISC_OPS, decodeMisc, UI_MISC_OPS, ZONE_GROUP_OPS, type MiscPacket } from './misc';

/** Plain state set by the packets above; read by menu, minimap, audio and CS2 queries. */
export interface MiscState {
  weight: number;
  /** MinimapState 13: 0 normal, 2 black and unclickable (client wb.b). */
  minimapState: number;
  /** WalkOption 77: text/cursor of the "Walk here" entry (client sh.e / pu.q); undefined text = the localized default. */
  walkOption: { text?: string; cursor: number };
  enumParam: number | null;
  flags42: { value: number; flag: boolean };
  mode47: number;
  playerOptionsFlag: boolean;
  clientString: string | null;
  settingsCookie: string | null;
  /** FriendListLoaded 30 sets 1; the friend list packet sets 2 (client jea.m). */
  friendListStatus: number;
  zoneConfig: Map<number, number>;
  pair53: { a: number; b: number };
  removed81: number[];
  tileTexts: { x: number; y: number; plane: number; colour: number; effect: number; until: number; text: string }[];
  /** Packets accepted but deliberately without effect (size only), counted by opcode. */
  ignored: Map<number, number>;
}
export const newMiscState = (): MiscState => ({
  weight: 0, minimapState: 0, walkOption: { cursor: -1 }, enumParam: null, flags42: { value: 0, flag: false }, mode47: 0,
  playerOptionsFlag: false, clientString: null, settingsCookie: null, friendListStatus: 0, zoneConfig: new Map(), pair53: { a: -1, b: -1 },
  removed81: [], tileTexts: [], ignored: new Map(),
});

/** Zone-relative position byte (x << 4 | y, 3 bits each) -> absolute tile. */
function tile(world: ClientWorld, pos: number) { return world.tileOf(pos); }

/** Entry point from ClientWorld.apply for every opcode without a dedicated case. Returns false when the opcode is not owned here. */
export function applyMisc(world: ClientWorld, op: number, body: Uint8Array, grouped = false): boolean {
  if (UI_MISC_OPS.has(op) || CHAT_MISC_OPS.has(op)) return true; // consumed by the UI runtime / social client from the raw packet
  const p = decodeMisc(op, body, grouped);
  if (!p) return false;
  applyDecoded(world, op, p);
  world.onMisc?.(p, op);
  return true;
}

function applyDecoded(world: ClientWorld, op: number, p: MiscPacket) {
  const m = world.misc;
  switch (p.kind) {
    case 'weight': m.weight = p.value; break;
    case 'minimapState': m.minimapState = p.state; break;
    case 'minimapFlag': case 'minimapFlagClear': break; // game-view sets/clears its destination flag from onMisc
    case 'musicChannelVolume': case 'stopVoiceSounds': case 'sound59': case 'configByte': break; // audio via onMisc
    case 'areaSound': Object.assign(p, tile(world, p.pos)); break;
    case 'enumParam': m.enumParam = p.value; break;
    case 'walkOption': m.walkOption = { text: p.text, cursor: p.cursor }; break;
    case 'friendListLoaded': if (m.friendListStatus < 1) m.friendListStatus = 1; break;
    case 'resetAnims':
      world.animations.clear(); world.npcAnimations.clear(); world.playerAnimation = undefined;
      for (const pl of world.players.values()) pl.animation = undefined;
      for (const n of world.npcs.values()) n.animation = undefined;
      break;
    case 'clientString': m.clientString = p.text; break;
    case 'settingsCookie': m.settingsCookie = p.text; break;
    case 'flags42': m.flags42 = { value: p.value, flag: p.flag }; break;
    case 'mode47': m.mode47 = p.value; break;
    case 'playerOptionsFlag': m.playerOptionsFlag = p.value; break;
    case 'removeKeyed81': m.removed81.push(p.id); if (m.removed81.length > 64) m.removed81.shift(); break;
    case 'zoneConfig87': m.zoneConfig.set(p.index, p.value); break;
    case 'pairState53': m.pair53 = { a: p.a, b: p.b }; break;
    case 'ignored': m.ignored.set(op, (m.ignored.get(op) ?? 0) + 1); break;
    case 'locAnimAbs': world.onObjectAnim?.(p.x, p.y, p.plane, p.shape, p.rotation, p.anim); break;
    case 'groundItemOther':
      if (p.owner !== world.index) { const t = tile(world, p.pos); world.groundItems.push({ id: p.id, amount: p.amount, ...t }); world.groundRev++; }
      break;
    case 'projectileHalf': case 'projectileEntity': {
      // Half-tile coordinates (client multiplies by 256 in 512-unit tiles); expressed in the 128-unit scene space like packet 86.
      const zx = world.baseX + world.zoneX, zy = world.baseY + world.zoneY;
      const fx = (zx * 2 + p.startX2) * 64, fz = (zy * 2 + p.startY2) * 64, tx = (zx * 2 + p.endX2) * 64, tz = (zy * 2 + p.endY2) * 64;
      world.onProjectile?.({
        id: p.id, x: Math.floor(fx / 128), y: Math.floor(fz / 128), plane: world.zonePlane, dx: Math.floor(tx / 128) - Math.floor(fx / 128), dy: Math.floor(tz / 128) - Math.floor(fz / 128),
        target: p.target, startHeight: p.startHeight, endHeight: p.endHeight, delay: p.delay, arrival: p.arrival, slope: p.slope, offset: p.offset, flag: p.flag,
        fine: { startX: fx, startZ: fz, endX: tx, endZ: tz },
        source: p.kind === 'projectileEntity' ? p.source : undefined,
      });
      break;
    }
    case 'tileText': {
      const t = tile(world, p.pos);
      m.tileTexts.push({ ...t, colour: p.colour, effect: p.effect, until: Date.now() + p.duration * 20, text: p.text });
      if (m.tileTexts.length > 64) m.tileTexts.shift();
      break;
    }
    case 'spotAnimTarget': {
      const t = p.target;
      if (t.type === 'tile') world.onSpotGraphic?.(p.id, t.x!, t.y!, t.plane!, p.height, p.delay, p.rotation);
      else world.onGraphic?.(t.type === 'npc', t.index!, p.slot, p.id, p.height, p.delay, p.rotation);
      break;
    }
    case 'zoneGroup': {
      const saved = { x: world.zoneX, y: world.zoneY, plane: world.zonePlane };
      world.zoneX = p.zoneX; world.zoneY = p.zoneY; world.zonePlane = p.plane;
      for (const sub of p.ops) {
        if (sub.op === 43 || sub.op === 71) { const d = decodeMisc(sub.op, sub.body, true); if (d) { applyDecoded(world, sub.op, d); world.onMisc?.(d, sub.op); } }
        else world.apply(sub.op, sub.body);
      }
      void saved; // the group leaves the new zone base active, as the client does (vu.a/bga.e/e.n stay set)
      break;
    }
  }
}

export { ZONE_GROUP_OPS };
