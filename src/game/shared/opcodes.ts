/**
 * Coverage registry of every revision-623 server opcode (0-117), from the original client's packet loop (ii.java).
 * Status:
 *   handled   decoded and applied by this client (`where` names the subsystem)
 *   original  the original client reads/ignores it with no gameplay effect, or its own handler is unsupported
 * Everything else the table in docs/coverage/packets.md calls "decoded": `handled` here too, applied by src/game/handlers/misc.ts.
 * A packet with no entry (or status 'unhandled') is skipped by the size table and logged once by the session.
 */
import { SERVER_PACKET_SIZES } from './packet-sizes';

export type OpcodeStatus = 'handled' | 'original' | 'unhandled';
export interface OpcodeInfo { op: number; name: string; status: OpcodeStatus; where: string; sent: boolean; note: string }

const w = 'world', ui = 'ui', social = 'social', cam = 'camera', aud = 'audio', gv = 'game-view', lobby = 'lobby', misc = 'world/misc';
// [op, name, status, where, sentByServer, note]
const ROWS: [number, string, OpcodeStatus, string, boolean, string][] = [
  [0, 'CameraShake', 'handled', cam, true, 'u16 counter, u8 slot, jitter, amplitude, frequency, u16 phase'],
  [1, 'UpdateInvPartial', 'handled', `${w}+${ui}`, true, 'u16 key, u8 flags, [smart slot, u16 id+1, amount]'],
  [2, 'FriendsUpdate', 'handled', social, true, 'var-short friend entries'],
  [3, 'IfSetScrollPos', 'handled', ui, false, 'addLe16 y, inverse32 hash, addLe16 counter (widget state 12)'],
  [4, 'Message', 'handled', social, true, 'smart type, i32, flags, names, text'],
  [5, 'SystemUpdate', 'handled', lobby, true, 'u16 (world: 600 ms ticks, x30 cycles; lobby: 50 ms, x2.5)'],
  [6, 'StopVoiceSounds', 'handled', `${misc}+${aud}`, false, 'empty: clears queued type-3 (voice) sounds'],
  [7, 'RunEnergy', 'handled', `${w}+${ui}`, true, 'u8'],
  [8, 'IfSetColour', 'handled', ui, true, 'le16 rgb555, le16 counter, inverse32 hash'],
  [9, 'GroundItemAdd', 'handled', w, true, 'u16 amount, le16 id, u8 pos'],
  [10, 'LocAnimAbs', 'handled', misc, false, 'u16 anim, inverse32 packed coord, neg8 shape<<2|rot'],
  [11, 'PlayerOption', 'handled', gv, true, 'str, le16 cursor, u8 top, sub8 slot'],
  [12, 'VarbitSmall', 'handled', `${w}+${ui}`, true, 'u8 value, addLe16 id'],
  [13, 'MinimapState', 'handled', misc, true, 'u8: 0 normal, 2 black and unclickable'],
  [14, 'Weight', 'handled', `${misc}+${ui}`, true, 'signed BE16 (kg)'],
  [15, 'EnumParam', 'handled', misc, false, 'i32 key of the config row CS2 reads (ch.j)'],
  [16, 'ObjectAnim', 'handled', w, true, 'u16 anim, sub8 pos, sub8 attr'],
  [17, 'ZoneBase', 'handled', w, true, 'add8 x, u8 y, add8 plane'],
  [18, 'ChatMessage24', 'handled', social, false, 'hasDisplay, names, rights, huffman text (type 24)'],
  [19, 'Logout', 'handled', 'session', true, 'empty'],
  [20, 'ProjectileEntity', 'handled', misc, false, '19 bytes: half-tile projectile attached to a source entity'],
  [21, 'CameraReset', 'handled', cam, true, 'u16 counter'],
  [22, 'Unsupported22', 'original', 'none', false, 'client handler returns false: unsupported'],
  [23, 'QuickChat25', 'handled', social, false, 'names, rights, u16 quick chat id + params (type 25)'],
  [24, 'CameraMove', 'handled', cam, true, 'u16 counter, x, y, height/4, speed, acceleration'],
  [25, 'VarbitLarge', 'handled', `${w}+${ui}`, true, 'add16 id, le32 value'],
  [26, 'PlayerInfo', 'handled', w, true, 'GPI'],
  [27, 'IfSetItem', 'handled', ui, true, 'inverse32 hash, amount, counter, item'],
  [28, 'MinimapFlag', 'handled', misc, false, 'u16 counter, inverse32 packed coord (-1 clears)'],
  [29, 'QuickChat19', 'handled', social, false, 'str name, u16 id + params (type 19)'],
  [30, 'FriendListLoaded', 'handled', `${misc}+${social}`, false, 'empty: friend list status 1'],
  [31, 'MusicChannelVolume', 'handled', `${misc}+${aud}`, false, 's8 channel (<0 = all 16), add16 counter, u8 volume'],
  [32, 'QuickChat18', 'handled', social, false, 'names, id, rights, u16 quick chat id (type 18)'],
  [33, 'Records33', 'unhandled', 'none', false, 'var-short: tc.a(buffer) record list; effect not traced'],
  [34, 'IfSetEvents', 'handled', ui, true, 'inverse32 hash, i32 settings, add16 from, addLe16 counter, add16 to'],
  [35, 'IfOpenSub', 'handled', ui, true, 'le16 id, sub8 type, le16 counter, middle32 parent'],
  [36, 'GrandExchangeSlot', 'handled', w, true, '20 bytes'],
  [37, 'VorbisSound', 'handled', aud, true, 'u16 id, u8 repeat, u16 delay, u8 volume (voice)'],
  [38, 'IfSetModel7', 'handled', ui, false, 'widget model type 7, id = lo|hi<<16'],
  [39, 'IfMoveSub', 'handled', ui, false, 'addLe16 counter, le32 to, le32 from'],
  [40, 'IfSetPlayerModel', 'handled', ui, false, 'add16 counter, inverse32 aux, addLe16 index, i32 hash (type 5)'],
  [41, 'IfSetState14', 'handled', ui, false, 'add16 counter, middle32 hash, le16 value'],
  [42, 'ClientFlags42', 'handled', misc, false, 's24 value, u8 flag (CS2 3xxx getter + chat filter)'],
  [43, 'AreaSoundSynth', 'original', 'none', false, 'top-level size 6 but the reader consumes 8: only valid inside packet 74'],
  [44, 'PublicTradeStatus', 'handled', social, true, 'add8 trade, sub8 public'],
  [45, 'LogoutToLobby', 'handled', 'session', true, 'empty'],
  [46, 'ClanMember', 'handled', social, true, 'var-byte'],
  [47, 'Mode47', 'handled', misc, false, 'le16 counter, u8 (km.f: actor draw-order tweak)'],
  [48, 'ResetAnims', 'handled', misc, false, 'empty: clears animation overrides of every player and NPC'],
  [49, 'ClientString', 'handled', misc, false, 'var-byte cp1252 string'],
  [50, 'VarcSmall', 'handled', `${w}+${ui}`, true, 'neg8 value, add16 id, u16 counter'],
  [51, 'IfOpenTop', 'handled', ui, true, 'sub8 type, add16 id, add16 counter'],
  [52, 'ZoneClear', 'handled', w, true, 'add8 y, u8 x, u8 plane'],
  [53, 'PairState53', 'handled', misc, false, 'add8 a, neg8 b (both 255 -> -1)'],
  [54, 'CameraResetSmooth', 'handled', cam, false, 'u16 counter'],
  [55, 'IfSetState13', 'handled', ui, false, 'le16 hi, i32 hash, u16 lo, addLe16 counter (queued, no widget consumer in the client)'],
  [56, 'PrivateMessageFrom', 'handled', social, true, 'var-byte'],
  [57, 'IgnoreList', 'handled', social, true, 'var-short'],
  [58, 'VarcStrLarge', 'handled', ui, true, 'u16 id, str, addLe16 counter'],
  [59, 'VorbisEffect', 'handled', `${misc}+${aud}`, false, 'u16 id, u8 repeat, u16 delay, u8 volume, u16 rate (effects channel)'],
  [60, 'NpcRecolour60', 'unhandled', 'none', false, '11 bytes: 4 addLe16, sub8, add16 npc index (jfa.a); effect not wired'],
  [61, 'PublicChat', 'handled', gv, true, 'u16 index, u16 effects, u8 rights, huffman'],
  [62, 'Music', 'handled', aud, true, 'add8 delay, addLe16 track, sub8 volume'],
  [63, 'IfSetAnim', 'handled', ui, true, 'add16 counter, le16 anim, inverse32 hash'],
  [64, 'IfSetHide', 'handled', ui, true, 'i32 hash, addLe16 counter, sub8 hidden'],
  [65, 'ClanQuickChat20', 'handled', social, false, 'names, long channel, id, rights, quick chat (type 20)'],
  [66, 'IfSetAngle', 'handled', ui, true, 'addLe16 counter, add16 y, i32 hash, addLe16 x, add16 zoom'],
  [67, 'CameraLookAt', 'handled', cam, true, 'same as CameraMove'],
  [68, 'GroundItemUpdate', 'handled', w, true, 'u8 pos, u16 id, u16 old, u16 new'],
  [69, 'HintArrow', 'handled', w, true, '12 bytes'],
  [70, 'VarcLarge', 'handled', `${w}+${ui}`, true, 'add16 counter, middle32 value, u16 id'],
  [71, 'AreaSoundVorbis', 'original', 'none', false, 'top-level size 6 but the reader consumes 8: only valid inside packet 74'],
  [72, 'VarpLarge', 'handled', `${w}+${ui}`, true, 'u16 id, le32 value'],
  [73, 'SettingsCookie', 'handled', misc, false, 'cstring: browser cookie "settings=" (applet only)'],
  [74, 'ZoneGroup', 'handled', misc, false, 'add8 y, neg8 plane, sub8 x, then (u8 table index + body)* zone operations'],
  [75, 'Reset75', 'original', 'none', false, 'empty: clears bn.t and bumps a timer; no gameplay state'],
  [76, 'WorldList', 'handled', `${lobby}+${misc}`, true, 'u8 full flag + world list; in game forwarded to onWorldList'],
  [77, 'WalkOption', 'handled', misc, false, 'optional str text, optional u16 cursor for the "Walk here" entry'],
  [78, 'RebuildNormal', 'handled', w, true, 'map region'],
  [79, 'RunClientScript', 'handled', ui, true, 'CS2'],
  [80, 'ClanMembers', 'handled', social, true, 'var-short'],
  [81, 'RemoveKeyed81', 'handled', misc, false, 'u8 flags, add16 id: drops a keyed fn record (cp.a table)'],
  [82, 'IfCloseSub', 'handled', ui, true, 'u16 counter, i32 hash'],
  [83, 'IfSetOwnPlayerModel', 'handled', ui, false, 'le16 counter, le32 hash: type 5 model of the local player'],
  [84, 'IfSetPlayerHead', 'handled', ui, true, 'i32 hash, le16 counter'],
  [85, 'Jingle', 'handled', aud, true, 'le16 id, neg8 volume, u24 delay'],
  [86, 'Projectile', 'handled', w, true, '16 bytes'],
  [87, 'ZoneConfig87', 'handled', misc, false, 'u16 index, u8 value into cache definition table i.j'],
  [88, 'IfSetState16', 'handled', ui, false, 'addLe16 counter, inverse32 hash, u16 value'],
  [89, 'PrivateStatus', 'handled', social, true, 'u8'],
  [90, 'IfSetModel', 'handled', ui, true, 'add16 model, le16 counter, le32 hash'],
  [91, 'IfSetPosition', 'handled', ui, true, 'add16 x, u16 counter, inverse32 hash, le16 y'],
  [92, 'SoundEffect', 'handled', aud, true, '8 bytes'],
  [93, 'VarcStrSmall', 'handled', ui, true, 'le16 id, le16 counter, str'],
  [94, 'SpotAnimTarget', 'handled', misc, false, 'u8 flags, add16 delay, inverse32 packed target, addLe16 id, le16 height'],
  [95, 'IfSetText', 'handled', ui, true, 'inverse32 hash, str, addLe16 counter'],
  [96, 'CameraAngle', 'handled', cam, false, 'u16 yaw, u16 pitch, u16 counter'],
  [97, 'Skip28', 'original', 'none', false, 'client skips 28 bytes'],
  [98, 'RebuildDynamic', 'handled', w, true, 'instanced map region'],
  [99, 'IfRefreshTop', 'handled', ui, false, 'empty: re-runs the top interface refresh'],
  [100, 'ObjectAdd', 'handled', w, true, '4 bytes'],
  [101, 'SpotGraphic', 'handled', w, true, '7 bytes'],
  [102, 'WidgetArray102', 'unhandled', 'none', false, 'var-short: u32 values into a per-widget array that no packet creates'],
  [103, 'PrivateMessageTo', 'handled', social, true, 'var-byte'],
  [104, 'ProjectileHalf', 'handled', misc, false, '17 bytes: half-tile projectile'],
  [105, 'IfSetEventParam', 'handled', ui, false, 'addLe16 to, addLe16 value, addLe16 counter, add16 from, inverse32 hash'],
  [106, 'IfSetNpcHead', 'handled', ui, true, 'middle32 hash, le16 counter, addLe16 npc'],
  [107, 'VarpSmall', 'handled', `${w}+${ui}`, true, 'sub8 value, le16 id'],
  [108, 'IgnoreUpdate', 'handled', social, true, 'var-byte'],
  [109, 'ClanMessage', 'handled', social, true, 'var-byte'],
  [110, 'UpdateInvFull', 'handled', `${w}+${ui}`, true, 'u16 key, flags, count, items'],
  [111, 'GroundItemAddOther', 'handled', misc, false, 'neg8 pos, add16 amount, add16 owner index, le16 id'],
  [112, 'NpcInfo', 'handled', w, true, 'NPC update'],
  [113, 'ObjectRemove', 'handled', w, true, '2 bytes'],
  [114, 'PlayerOptionsFlag', 'handled', misc, false, 'le16 counter, neg8 bool (pca.B: extra scene menu entry)'],
  [115, 'GroundItemRemove', 'handled', w, true, '3 bytes'],
  [116, 'TileText', 'handled', misc, false, 'u8, u8 pos, u16 duration, u8 effect, u24 colour, cstring text'],
  [117, 'Skill', 'handled', `${w}+${ui}`, true, 'u8 skill, u8 level, inverse32 xp'],
];

export const OPCODES: readonly OpcodeInfo[] = ROWS.map(([op, name, status, where, sent, note]) => ({ op, name, status, where, sent, note }));
const byOp = new Map(OPCODES.map(o => [o.op, o]));
export const opcodeInfo = (op: number): OpcodeInfo | undefined => byOp.get(op);
/** True when some subsystem consumes the opcode (or the original client itself does nothing with it). */
export const isAccountedFor = (op: number) => { const o = byOp.get(op); return !!o && o.status !== 'unhandled'; };

/** Markdown table for docs/coverage/packets.md. */
export function coverageTable(): string {
  const size = (op: number) => { const s = SERVER_PACKET_SIZES[op]; return s === -1 ? 'u8 len' : s === -2 ? 'u16 len' : String(s); };
  const lines = ['| Op | Name | Size | Status | Handled by | Sent by server | Layout / note |', '| --- | --- | --- | --- | --- | --- | --- |'];
  for (const o of OPCODES) lines.push(`| ${o.op} | ${o.name} | ${size(o.op)} | ${o.status} | ${o.where} | ${o.sent ? 'yes' : 'no'} | ${o.note} |`);
  return lines.join('\n');
}
