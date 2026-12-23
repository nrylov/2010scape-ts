# Server packet coverage (revision 623)

Source of truth: the original client's packet loop (`ii.java` in `local/reference/623-clean-cfr`), zone dispatcher `rca.java`,
widget state queue `uba.java`; sizes in `src/game/shared/packet-sizes.ts`. Generated from `src/game/shared/opcodes.ts`
by `bun tools/gen-packet-coverage.ts`; tests in `tests/packets-misc.test.ts` pin every layout.

- 118 opcodes: 110 handled, 5 ignored or unsupported in the original, 3 unhandled.
- "Sent by server" is from the 2010scape server's `ServerOp` enum; everything marked "no" is implemented from the client decompile only
  (headless decoders pinned by tests, **native-client-unverified**).
- An opcode with status `unhandled` (33, 60, 102) is skipped by the size table and logged once by the session
  (`[rs623] unhandled server opcode N`), so the stream never desyncs.

## Intentional gaps

- **Quick chat text (23, 29, 32, 65)**: structure decoded, but the quick-chat message tables are not decoded from the cache, so the line is
  dropped unless `SocialDeps.quickChat` is provided. Chat 18 (Huffman text, type 24) renders fully.
- **43 / 71 at top level**: the size table says 6 bytes but the original reader consumes 8; the original would desync, so they are only
  decoded inside zone group 74 (where the sub-operation size is 8).
- **22, 75, 97**: the original does nothing useful (22 returns false; 75 clears an internal cache; 97 skips 28 bytes).
- **Widget state 13/14/16 (55, 41, 88)**: stored on the widget (`widgetState13/14/16`); the client has no visible consumer for 13, and 14/16
  write unnamed fields. Model type 7 (38) is set but the widget model renderer has no type 7 source.
- **Interface angle (66)** does not apply the 32/size rescale the client does for item models.
- **Projectile source entity (20)**: decoded and passed on as `source`; the attachment-point offset is not applied.
- **87, 15, 42, 47, 53, 81, 49, 73**: decoded into `world.misc` (config byte, enum key, flags, strings); their only consumers are client
  internals (CS2 getters, cookies) that have no gameplay effect here.

| Op | Name | Size | Status | Handled by | Sent by server | Layout / note |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | CameraShake | 8 | handled | camera | yes | u16 counter, u8 slot, jitter, amplitude, frequency, u16 phase |
| 1 | UpdateInvPartial | u16 len | handled | world+ui | yes | u16 key, u8 flags, [smart slot, u16 id+1, amount] |
| 2 | FriendsUpdate | u16 len | handled | social | yes | var-short friend entries |
| 3 | IfSetScrollPos | 8 | handled | ui | no | addLe16 y, inverse32 hash, addLe16 counter (widget state 12) |
| 4 | Message | u8 len | handled | social | yes | smart type, i32, flags, names, text |
| 5 | SystemUpdate | 2 | handled | lobby | yes | u16 (world: 600 ms ticks, x30 cycles; lobby: 50 ms, x2.5) |
| 6 | StopVoiceSounds | 0 | handled | world/misc+audio | no | empty: clears queued type-3 (voice) sounds |
| 7 | RunEnergy | 1 | handled | world+ui | yes | u8 |
| 8 | IfSetColour | 8 | handled | ui | yes | le16 rgb555, le16 counter, inverse32 hash |
| 9 | GroundItemAdd | 5 | handled | world | yes | u16 amount, le16 id, u8 pos |
| 10 | LocAnimAbs | 7 | handled | world/misc | no | u16 anim, inverse32 packed coord, neg8 shape<<2|rot |
| 11 | PlayerOption | u8 len | handled | game-view | yes | str, le16 cursor, u8 top, sub8 slot |
| 12 | VarbitSmall | 3 | handled | world+ui | yes | u8 value, addLe16 id |
| 13 | MinimapState | 1 | handled | world/misc | yes | u8: 0 normal, 2 black and unclickable |
| 14 | Weight | 2 | handled | world/misc+ui | yes | signed BE16 (kg) |
| 15 | EnumParam | 4 | handled | world/misc | no | i32 key of the config row CS2 reads (ch.j) |
| 16 | ObjectAnim | 4 | handled | world | yes | u16 anim, sub8 pos, sub8 attr |
| 17 | ZoneBase | 3 | handled | world | yes | add8 x, u8 y, add8 plane |
| 18 | ChatMessage24 | u8 len | handled | social | no | hasDisplay, names, rights, huffman text (type 24) |
| 19 | Logout | 0 | handled | session | yes | empty |
| 20 | ProjectileEntity | 19 | handled | world/misc | no | 19 bytes: half-tile projectile attached to a source entity |
| 21 | CameraReset | 2 | handled | camera | yes | u16 counter |
| 22 | Unsupported22 | 0 | original | none | no | client handler returns false: unsupported |
| 23 | QuickChat25 | u8 len | handled | social | no | names, rights, u16 quick chat id + params (type 25) |
| 24 | CameraMove | 8 | handled | camera | yes | u16 counter, x, y, height/4, speed, acceleration |
| 25 | VarbitLarge | 6 | handled | world+ui | yes | add16 id, le32 value |
| 26 | PlayerInfo | u16 len | handled | world | yes | GPI |
| 27 | IfSetItem | 12 | handled | ui | yes | inverse32 hash, amount, counter, item |
| 28 | MinimapFlag | 6 | handled | world/misc | no | u16 counter, inverse32 packed coord (-1 clears) |
| 29 | QuickChat19 | u8 len | handled | social | no | str name, u16 id + params (type 19) |
| 30 | FriendListLoaded | 0 | handled | world/misc+social | no | empty: friend list status 1 |
| 31 | MusicChannelVolume | 4 | handled | world/misc+audio | no | s8 channel (<0 = all 16), add16 counter, u8 volume |
| 32 | QuickChat18 | u8 len | handled | social | no | names, id, rights, u16 quick chat id (type 18) |
| 33 | Records33 | u16 len | unhandled | none | no | var-short: tc.a(buffer) record list; effect not traced |
| 34 | IfSetEvents | 14 | handled | ui | yes | inverse32 hash, i32 settings, add16 from, addLe16 counter, add16 to |
| 35 | IfOpenSub | 9 | handled | ui | yes | le16 id, sub8 type, le16 counter, middle32 parent |
| 36 | GrandExchangeSlot | 20 | handled | world | yes | 20 bytes |
| 37 | VorbisSound | 6 | handled | audio | yes | u16 id, u8 repeat, u16 delay, u8 volume (voice) |
| 38 | IfSetModel7 | 12 | handled | ui | no | widget model type 7, id = lo|hi<<16 |
| 39 | IfMoveSub | 10 | handled | ui | no | addLe16 counter, le32 to, le32 from |
| 40 | IfSetPlayerModel | 12 | handled | ui | no | add16 counter, inverse32 aux, addLe16 index, i32 hash (type 5) |
| 41 | IfSetState14 | 8 | handled | ui | no | add16 counter, middle32 hash, le16 value |
| 42 | ClientFlags42 | 4 | handled | world/misc | no | s24 value, u8 flag (CS2 3xxx getter + chat filter) |
| 43 | AreaSoundSynth | 6 | original | none | no | top-level size 6 but the reader consumes 8: only valid inside packet 74 |
| 44 | PublicTradeStatus | 2 | handled | social | yes | add8 trade, sub8 public |
| 45 | LogoutToLobby | 0 | handled | session | yes | empty |
| 46 | ClanMember | u8 len | handled | social | yes | var-byte |
| 47 | Mode47 | 3 | handled | world/misc | no | le16 counter, u8 (km.f: actor draw-order tweak) |
| 48 | ResetAnims | 0 | handled | world/misc | no | empty: clears animation overrides of every player and NPC |
| 49 | ClientString | u8 len | handled | world/misc | no | var-byte cp1252 string |
| 50 | VarcSmall | 5 | handled | world+ui | yes | neg8 value, add16 id, u16 counter |
| 51 | IfOpenTop | 5 | handled | ui | yes | sub8 type, add16 id, add16 counter |
| 52 | ZoneClear | 3 | handled | world | yes | add8 y, u8 x, u8 plane |
| 53 | PairState53 | 2 | handled | world/misc | no | add8 a, neg8 b (both 255 -> -1) |
| 54 | CameraResetSmooth | 2 | handled | camera | no | u16 counter |
| 55 | IfSetState13 | 10 | handled | ui | no | le16 hi, i32 hash, u16 lo, addLe16 counter (queued, no widget consumer in the client) |
| 56 | PrivateMessageFrom | u8 len | handled | social | yes | var-byte |
| 57 | IgnoreList | u16 len | handled | social | yes | var-short |
| 58 | VarcStrLarge | u16 len | handled | ui | yes | u16 id, str, addLe16 counter |
| 59 | VorbisEffect | 8 | handled | world/misc+audio | no | u16 id, u8 repeat, u16 delay, u8 volume, u16 rate (effects channel) |
| 60 | NpcRecolour60 | 11 | unhandled | none | no | 11 bytes: 4 addLe16, sub8, add16 npc index (jfa.a); effect not wired |
| 61 | PublicChat | u8 len | handled | game-view | yes | u16 index, u16 effects, u8 rights, huffman |
| 62 | Music | 4 | handled | audio | yes | add8 delay, addLe16 track, sub8 volume |
| 63 | IfSetAnim | 8 | handled | ui | yes | add16 counter, le16 anim, inverse32 hash |
| 64 | IfSetHide | 7 | handled | ui | yes | i32 hash, addLe16 counter, sub8 hidden |
| 65 | ClanQuickChat20 | u8 len | handled | social | no | names, long channel, id, rights, quick chat (type 20) |
| 66 | IfSetAngle | 12 | handled | ui | yes | addLe16 counter, add16 y, i32 hash, addLe16 x, add16 zoom |
| 67 | CameraLookAt | 8 | handled | camera | yes | same as CameraMove |
| 68 | GroundItemUpdate | 7 | handled | world | yes | u8 pos, u16 id, u16 old, u16 new |
| 69 | HintArrow | 12 | handled | world | yes | 12 bytes |
| 70 | VarcLarge | 8 | handled | world+ui | yes | add16 counter, middle32 value, u16 id |
| 71 | AreaSoundVorbis | 6 | original | none | no | top-level size 6 but the reader consumes 8: only valid inside packet 74 |
| 72 | VarpLarge | 6 | handled | world+ui | yes | u16 id, le32 value |
| 73 | SettingsCookie | u8 len | handled | world/misc | no | cstring: browser cookie "settings=" (applet only) |
| 74 | ZoneGroup | u16 len | handled | world/misc | no | add8 y, neg8 plane, sub8 x, then (u8 table index + body)* zone operations |
| 75 | Reset75 | 0 | original | none | no | empty: clears bn.t and bumps a timer; no gameplay state |
| 76 | WorldList | u16 len | handled | lobby+world/misc | yes | u8 full flag + world list; in game forwarded to onWorldList |
| 77 | WalkOption | u8 len | handled | world/misc | no | optional str text, optional u16 cursor for the "Walk here" entry |
| 78 | RebuildNormal | u16 len | handled | world | yes | map region |
| 79 | RunClientScript | u16 len | handled | ui | yes | CS2 |
| 80 | ClanMembers | u16 len | handled | social | yes | var-short |
| 81 | RemoveKeyed81 | 3 | handled | world/misc | no | u8 flags, add16 id: drops a keyed fn record (cp.a table) |
| 82 | IfCloseSub | 6 | handled | ui | yes | u16 counter, i32 hash |
| 83 | IfSetOwnPlayerModel | 6 | handled | ui | no | le16 counter, le32 hash: type 5 model of the local player |
| 84 | IfSetPlayerHead | 6 | handled | ui | yes | i32 hash, le16 counter |
| 85 | Jingle | 6 | handled | audio | yes | le16 id, neg8 volume, u24 delay |
| 86 | Projectile | 16 | handled | world | yes | 16 bytes |
| 87 | ZoneConfig87 | 3 | handled | world/misc | no | u16 index, u8 value into cache definition table i.j |
| 88 | IfSetState16 | 8 | handled | ui | no | addLe16 counter, inverse32 hash, u16 value |
| 89 | PrivateStatus | 1 | handled | social | yes | u8 |
| 90 | IfSetModel | 8 | handled | ui | yes | add16 model, le16 counter, le32 hash |
| 91 | IfSetPosition | 10 | handled | ui | yes | add16 x, u16 counter, inverse32 hash, le16 y |
| 92 | SoundEffect | 8 | handled | audio | yes | 8 bytes |
| 93 | VarcStrSmall | u8 len | handled | ui | yes | le16 id, le16 counter, str |
| 94 | SpotAnimTarget | 11 | handled | world/misc | no | u8 flags, add16 delay, inverse32 packed target, addLe16 id, le16 height |
| 95 | IfSetText | u16 len | handled | ui | yes | inverse32 hash, str, addLe16 counter |
| 96 | CameraAngle | 6 | handled | camera | no | u16 yaw, u16 pitch, u16 counter |
| 97 | Skip28 | 28 | original | none | no | client skips 28 bytes |
| 98 | RebuildDynamic | u16 len | handled | world | yes | instanced map region |
| 99 | IfRefreshTop | 0 | handled | ui | no | empty: re-runs the top interface refresh |
| 100 | ObjectAdd | 4 | handled | world | yes | 4 bytes |
| 101 | SpotGraphic | 7 | handled | world | yes | 7 bytes |
| 102 | WidgetArray102 | u8 len | unhandled | none | no | var-short: u32 values into a per-widget array that no packet creates |
| 103 | PrivateMessageTo | u8 len | handled | social | yes | var-byte |
| 104 | ProjectileHalf | 17 | handled | world/misc | no | 17 bytes: half-tile projectile |
| 105 | IfSetEventParam | 12 | handled | ui | no | addLe16 to, addLe16 value, addLe16 counter, add16 from, inverse32 hash |
| 106 | IfSetNpcHead | 8 | handled | ui | yes | middle32 hash, le16 counter, addLe16 npc |
| 107 | VarpSmall | 3 | handled | world+ui | yes | sub8 value, le16 id |
| 108 | IgnoreUpdate | u8 len | handled | social | yes | var-byte |
| 109 | ClanMessage | u8 len | handled | social | yes | var-byte |
| 110 | UpdateInvFull | u16 len | handled | world+ui | yes | u16 key, flags, count, items |
| 111 | GroundItemAddOther | 7 | handled | world/misc | no | neg8 pos, add16 amount, add16 owner index, le16 id |
| 112 | NpcInfo | u16 len | handled | world | yes | NPC update |
| 113 | ObjectRemove | 2 | handled | world | yes | 2 bytes |
| 114 | PlayerOptionsFlag | 3 | handled | world/misc | no | le16 counter, neg8 bool (pca.B: extra scene menu entry) |
| 115 | GroundItemRemove | 3 | handled | world | yes | 3 bytes |
| 116 | TileText | u8 len | handled | world/misc | no | u8, u8 pos, u16 duration, u8 effect, u24 colour, cstring text |
| 117 | Skill | 6 | handled | world+ui | yes | u8 skill, u8 level, inverse32 xp |
