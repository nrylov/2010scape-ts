/*
 * Camera operations of the interface scripts (ot.java 5500-5512). 5500 / 5501 / 5503 are the cutscene operations, which the
 * login runtime answers in login/loginCommands.ts; here they drive the in-game camera.
 */
import type { ScriptStacks } from '../ui/vm.ts';
import type { GameCamera } from './gameCamera.ts';

export interface ScriptSceneOrigin { baseX: number; baseY: number }

/** The table-driven camera requests (ClientHost.request); false when the opcode is not one. */
export function cameraRequest(cam: GameCamera, op: number, args: readonly (number | string)[], origin: ScriptSceneOrigin): boolean {
  switch (op) {
    case 5504: cam.setAngle(Number(args[0]), Number(args[1])); return true;
    case 5507: cam.holdKey('up'); return true;
    case 5508: cam.holdKey('down'); return true;
    case 5509: cam.holdKey('right'); return true;
    case 5510: cam.holdKey('left'); return true;
    case 5511: cam.lookAtTile(Number(args[0]), origin.baseX, origin.baseY, 104); return true;
    case 5512: cam.resetSmooth(); return true;
    default: return false;
  }
}

export function cameraQuery(cam: GameCamera, op: number): readonly number[] | undefined {
  return op === 5505 ? [cam.scriptPitch] : op === 5506 ? [cam.scriptYaw] : undefined;
}

/** 5500 / 5501 / 5503, which are not in the client command table. */
export function cutsceneCommand(cam: GameCamera, op: number, stack: ScriptStacks): boolean {
  if (op === 5503) { cam.reset(); return true; }
  if (op !== 5500 && op !== 5501) return false;
  const proportional = stack.popInt(), constant = stack.popInt(), height = stack.popInt(), coord = stack.popInt();
  cam.scriptMoveCoord(op === 5501, coord, height, constant, proportional);
  return true;
}
