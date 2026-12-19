/**
 * Menu action codes of the revision-623 client (`oca.a` argument `p`, executed by `uba.a(int,int,rm,int)`), see
 * docs/parity/MENUS.md section 2. Codes >= 1000 sort to the bottom group of the menu (R5); +2000 marks an entry
 * as de-prioritised (below "Walk here") and is removed before dispatch (R80).
 */
export const Action = {
  UseOnWidget: 3, PlayerOp4: 4, LocOp2: 5, GroundOp1: 6, NpcOp4: 8, PlayerOp3: 9, LocOp3: 10, Continue: 11,
  GroundOp4: 12, LocOp4: 13, PlayerOp1: 15, UseOnPlayer: 16, FaceHere: 17, NpcOp5: 18, Use: 19, UseOnNpc: 20,
  NpcOp2: 21, PlayerOp5: 22, GroundOp2: 23, GroundOp5: 25, NpcOp3: 30, UseOnLoc: 44, GroundOp3: 45, PlayerOp7: 46,
  PlayerOp8: 47, NpcOp1: 48, PlayerOp2: 49, UseOnSelf: 50, PlayerOp6: 51, UseOnTile: 57, UseOnGround: 58, IfOp: 59,
  WalkHere: 60, LocOp1: 2,
  LocOp5: 1001, Cancel: 1003, NpcExamine: 1006, IfOpLow: 1007, GroundExamine: 1009, LocExamine: 1011,
  /** Not a client code: entries added by plugins (sorted like an ordinary low-numbered entry). */
  External: 999,
  /** Added to the code of a de-prioritised entry. */
  Low: 2000,
} as const;

/** Ground-item op1..op5, NPC op1..op5, loc op1..op5, player op1..op8 (`uv.a`, `fe.a`, `nfa.v`). */
export const GROUND_ACTIONS = [6, 23, 45, 12, 25] as const;
export const NPC_ACTIONS = [48, 21, 30, 8, 18] as const;
export const LOC_ACTIONS = [2, 5, 10, 13, 1001] as const;
export const PLAYER_ACTIONS = [15, 49, 9, 4, 22, 51, 46, 47] as const;

/** "Use/Cast X -> Y" entries: the reorder step lifts these above every other entry below 1000 (R5). */
export const TARGET_ACTIONS: ReadonlySet<number> = new Set([57, 44, 20, 58, 16, 50, 3]);

/** Code with the +2000 de-prioritisation removed (R80). */
export const baseAction = (code: number) => (code >= 2000 ? code - 2000 : code);
