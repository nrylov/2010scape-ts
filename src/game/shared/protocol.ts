/**
 * Adapted from 2010scape revision-623 client protocol definitions.
 * Copyright (C) 2026 Nikolai Rylov. AGPL-3.0-only; derived work.
 *
 * Named revision-623 opcodes and their field layouts, as decoded from the
 * gamepack (see docs/protocol-623.md for the derivation of each packet).
 */

/** Server -> client opcodes. */
export const enum ServerOp {
  Message = 4,            // smart type, i32, u8 flags, [str name], str text
  GrandExchangeSlot = 36, // fixed 20 bytes: slot, state, item, price, quantity, completed, coins
  RunEnergy = 7,          // u8
  VarbitSmall = 12,       // u8 value, addLe16 id
  Weight = 14,            // s16
  Logout = 19,            // (empty) force login screen, client ma.b
  LogoutToLobby = 45,     // (empty) lobby when enabled, client cd.e
  HintArrow = 69,         // fixed 12 bytes: slot/type, sprite, entity/tile fields, model
  CameraMove = 24,        // u16 counter, u8 localX, u8 localY, u16 height/4, u8 speed, u8 acceleration
  CameraLookAt = 67,      // same fields as CameraMove
  CameraReset = 21,       // u16 counter
  CameraShake = 0,        // u16 counter, u8 slot (0-4), u8 jitter, u8 amplitude, u8 frequency, u16 phase (client ii.java ur.x; cleared by CameraReset)
  VarbitLarge = 25,       // add16 id, le32 value
  VarpSmall = 107,        // sub8 value, le16 id
  VarpLarge = 72,         // u16 id, le32 value
  VarcSmall = 50,         // neg8 value, add16 id, u16 counter
  VarcLarge = 70,         // add16 counter, middle32 value, u16 id
  VarcStrSmall = 93,      // le16 id, le16 counter, str (var-byte)
  VarcStrLarge = 58,      // u16 id, str, addLe16 counter (var-short)
  PlayerInfo = 26,
  IfOpenSub = 35,         // le16 id, sub8 type, le16 counter, middle32 parent
  WorldList = 76,
  RebuildDynamic = 98,    // add16 chunkX, u16 chunkY, neg8 loadType, add8 size, neg8 force, bits[plane][x][y]: 1 + 26-bit descriptor, keys
  RebuildNormal = 78,     // [gpi init] add8 size, u8 force, le16 chunkY, addLe16 chunkX, keys
  IfSetText = 95,         // inverse32 hash, str text, addLe16 counter
  RunClientScript = 79,
  IfOpenTop = 51,         // sub8 type, add16 id, add16 counter
  PublicChat = 61,        // u16 index, u16 effects, u8 rights, huffman
  IfCloseSub = 82,        // u16 counter, i32 hash
  UpdateInvFull = 110,    // u16 key, u8 flags, u16 count, [u8 amount|255 i32, add16 id+1]
  NpcInfo = 112,
  Skill = 117,            // u8 skill, u8 level, inverse32 xp
  IfSetNpcHead = 106,     // middle32 hash, le16 counter, addLe16 npc
  IfSetPlayerHead = 84,   // i32 hash, le16 counter
  IfSetAnim = 63,         // add16 counter, le16 animation, inverse32 hash
  IfSetItem = 27,         // inverse32 hash, inverse32 amount, u16 counter, addLe16 item
  IfSetModel = 90,        // add16 model, le16 counter, le32 hash (client sets component model type 1; ii.java opcode 90)
  IfSetColour = 8,        // le16 rgb555, le16 counter, inverse32 hash
  IfSetHide = 64,         // i32 hash, addLe16 counter, sub8 hidden
  IfSetEvents = 34,       // inverse32 hash, i32 settings, add16 from, addLe16 counter, add16 to
  UpdateInvPartial = 1,   // u16 key, u8 flags, [smart slot, u16 id+1, (u8 amount|255 i32)]...
  ZoneBase = 17,          // add8 localX>>3... see Packets.zone
  ZoneClear = 52,
  ObjectAdd = 100,        // le16 id, add8 pos, neg8 shape<<2|rot (client ab.L: new loc via gt.a)
  ObjectRemove = 113,     // sub8 shape<<2|rot, sub8 pos
  ObjectAnim = 16,        // u16 anim, sub8 pos, sub8 shape<<2|rot (client ko.n/bga.a: animates an existing loc)
  GroundItemAdd = 9,      // u16 amount, le16 id, u8 pos
  GroundItemRemove = 115, // le16 id, add8 pos
  GroundItemUpdate = 68,  // u8 pos, u16 id, u16 old amount, u16 new amount
  PlayerOption = 11,      // str option, le16 cursor, u8 (0 = below Walk here), sub8 slot 1-8
  FriendsUpdate = 2,      // var-short: [u8 rename, str name, str prev, u16 world, u8 rank, (world>0: str worldName, u8 flag)]...
  IgnoreList = 57,        // var-short: u8 count, [str name, str display, str prev, str prevDisplay]...
  IgnoreUpdate = 108,     // var-byte: u8 flags, str name, str display, str prev, str prevDisplay
  PrivateMessageFrom = 56, // var-byte: u8 hasDisplay, str name, [str display], u16 idHi, u24 idLo, u8 rank, smart len + huffman
  PrivateMessageTo = 103, // var-byte: str name, smart len + huffman
  ClanMembers = 80,       // var-short: owner, u8 alias, long channel, s8 kick, u8 count, members
  ClanMember = 46,        // var-byte: name, u8 alias, u16 world, s8 rank, [world name]
  ClanMessage = 109,      // var-byte: u8 alias, name, long channel, u16/u24 id, rights, Huffman
  PrivateStatus = 89,     // u8 status
  PublicTradeStatus = 44, // add8 trade, sub8 public
  Music = 62,             // add8 delay, addLe16 track (-1 stops), sub8 volume
  VorbisSound = 37,       // u16 id, u8 repeat, u16 delay, u8 volume (archive14, voice volume)
  SoundEffect = 92,       // u16 id, u8 repeat, u16 delay, u8 volume, u16 playback rate (256 = normal; archive4)
  Jingle = 85,            // le16 id, neg8 volume, u24 delay
  Projectile = 86,        // u8 pos (x<<3|y), s8 dx, s8 dy, s16 target, u16 gfx, u8 h0/4, u8 h1/4, u16 delay, u16 arrival, u8 curve, u16 offset
  SpotGraphic = 101,      // u8 pos, u16 id, u8 height, u16 delay, u8 rotation
  SystemUpdate = 5,       // u16 ticks
}

/** Client -> server opcodes. */
export const enum ClientOp {
  IfButton10 = 0, IfButton6 = 2, IfButton5 = 4, IfButton9 = 12, IfButton1 = 13,
  IfButton2 = 22, IfButton3 = 23, IfButton7 = 37, IfButton4 = 43, IfButton8 = 78,
  PublicChat = 34,        // u8 colour, u8 effect, smart length, huffman
  Walk = 39,              // u8 ctrlRun, add16 x, u16 y
  MinimapWalk = 45,       // walk + 13 bytes of minimap state
  Command = 56,           // u8, u8, str
  DisplayMode = 58,       // u8 mode, u16 width, u16 height, u8 aa
  MapLoaded = 65,
  MapLoading = 74,        // i32 marker
  WorldMapClick = 57,     // middle32 packed plane/x/y, uba.a → qe.K → un.b(byte,int)
  KeepAlive = 83,
  CloseInterface = 42,    // (empty) the client closed its modal interface
  WalkHere = 26,          // le16 y, u16 x (menu "Walk here")
  ObjectOp1 = 50, ObjectOp2 = 81, ObjectOp3 = 36, ObjectOp4 = 54, ObjectOp5 = 38, ObjectExamine = 16,
  NpcOp1 = 41, NpcOp2 = 6, NpcOp3 = 80, NpcOp4 = 30, NpcOp5 = 32, NpcExamine = 75,
  GroundItemOp1 = 25, GroundItemOp2 = 24, GroundItemOp3 = 55, GroundItemOp4 = 51, GroundItemOp5 = 47, GroundItemExamine = 68,
  ItemOnObject = 62, ItemOnNpc = 60, ItemOnGroundItem = 29,
  InterfaceOnPlayer = 48, // neg8 run, addLe16 player, add16 item, addLe16 slot, i32 interface hash (uba.a action 16)
  PlayerOp1 = 67, PlayerOp2 = 28, PlayerOp3 = 44, PlayerOp4 = 63, PlayerOp5 = 27, PlayerOp6 = 53, PlayerOp7 = 10, PlayerOp8 = 64,
  AddFriend = 21, RemoveFriend = 76, AddIgnore = 35, RemoveIgnore = 71, // str name (+ u8 temporary for ignores)
  QuickChat = 61,         // u8 (0 public, 1 clan channel), u16 phrase, values (CS2 5059/5061)
  ReportAbuse = 14,       // str name, u8 rule, u8 mute, str extra (CS2 5002)
  PrivateQuickChat = 15,  // str name, u16 phrase, values (CS2 5060)
  PrivateMessage = 73,    // str name, smart length, huffman (CS2 5009; 15 is quick chat)
  ChatFilters = 20,       // u8 public, u8 private, u8 trade
  ClanRank = 66,          // str name, add8 rank
  ClanJoin = 69,          // [str owner]; empty body leaves
  ChatType = 72,          // u8: 0 public, 1 clan
  ClanKick = 77,          // str name
  ResumeString = 82,      // str value (CS2 3106)
  ResumePauseButton = 11, // addLe16 slot, inverse32 hash: "Click here to continue" and make-X choices
  ResumeCount = 3,        // i32: answer to an "Enter amount" prompt (client script op 3104)
  ResumeItem = 1,         // BE u16: native item search selection (CS580 -> 3110, ot.java vd.B)
  ItemOnItem = 70,        // i32 target hash, addLe16 used id, add16 used slot, addLe16 target id, le16 target slot, le32 used hash
}

/** Interface button packets, by zero-based option slot. Layout: i32 hash, add16 slot, addLe16 item. */
export const IF_BUTTON_OPS: readonly number[] = [13, 22, 23, 43, 4, 2, 37, 78, 12, 0];

/** Movement direction tables, index -> (dx, dy). */
export const WALK_DIRS: readonly (readonly [number, number])[] = [
  [-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1],
];
/** NPC step directions differ from players': 0 = north, clockwise to 7 = north-west (client kfa.a). */
export const NPC_DIRS: readonly (readonly [number, number])[] = [
  [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1],
];

export function npcDirection(dx: number, dy: number) {
  return NPC_DIRS.findIndex(([x, y]) => x === dx && y === dy);
}

export const RUN_DIRS: readonly (readonly [number, number])[] = [
  [-2, -2], [-1, -2], [0, -2], [1, -2], [2, -2], [-2, -1], [2, -1], [-2, 0],
  [2, 0], [-2, 1], [2, 1], [-2, 2], [-1, 2], [0, 2], [1, 2], [2, 2],
];

/** Player update mask bits (client jc.a order). */
export const enum PlayerMask {
  MoveType = 0x1,
  Hit = 0x2,
  Animation = 0x4,
  Graphic2 = 0x8,
  FaceDirection = 0x10,   // client md: le16 direction, applied at once when idle
  FaceEntity = 0x20,      // client Nb: le16 npc index / 32768+player, 65535 clears
  Appearance = 0x40,
  Extended = 0x80,
  TempMoveType = 0x400,
  ForceChat = 0x800,
  Graphic1 = 0x1000,
  ForceMove = 0x2000,
  Extended2 = 0x4000,
}

export function walkDirection(dx: number, dy: number) {
  return WALK_DIRS.findIndex(([x, y]) => x === dx && y === dy);
}

export function runDirection(dx: number, dy: number) {
  return RUN_DIRS.findIndex(([x, y]) => x === dx && y === dy);
}
