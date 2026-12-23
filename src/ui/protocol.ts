/*
 * Revision-623 server opcodes the native interface runtime consumes. Values and field layouts are from
 * 2010scape-client src/game/shared/protocol.ts (project-authored, AGPL-3.0-only); a plain object is used
 * instead of a const enum so the CRA/babel build can import it.
 */
export const ServerOp = {
  Message: 4, 
  VarbitSmall: 12, VarbitLarge: 25, VarpSmall: 107, VarpLarge: 72, VarcSmall: 50, VarcLarge: 70,
  VarcStrSmall: 93, VarcStrLarge: 58, IfOpenSub: 35, IfSetText: 95, RunClientScript: 79, IfOpenTop: 51,
  IfCloseSub: 82, UpdateInvFull: 110, Skill: 117, IfSetNpcHead: 106, IfSetPlayerHead: 84, IfSetAnim: 63,
  IfSetItem: 27, IfSetModel: 90, IfSetColour: 8, IfSetHide: 64, IfSetEvents: 34, UpdateInvPartial: 1, IfSetPosition: 91, RunEnergy: 7, Weight: 14, GrandExchangeSlot: 36,
} as const;
