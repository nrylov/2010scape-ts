/*
 * Server camera packets of revision 623 (decoded from ii.java; sizes in src/game/shared/packet-sizes.ts):
 *   0  shake (8)   u16 counter, u8 axis(0 x,1 height,2 z,3 yaw,4 pitch), u8 jitter, u8 amplitude, u8 rate, u16 phase
 *   21 reset (2)   u16 counter
 *   24 move (8)    u16 counter, u8 x, u8 y (scene tiles), u16 height (<<2 client units), u8 constant step, u8 proportional step
 *   67 look (8)    same layout as move
 *   96 angle (6)   u16 yaw (add-128 little endian, 2048 units), u16 pitch (same), u16 counter
 *   54 return (2)  u16 counter: smooth return to the follow camera over 100 cycles
 */
import type { GameCamera } from './gameCamera.ts';

export const CAMERA_PACKETS = [0, 21, 24, 54, 67, 96] as const;
const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const le16Add = (b: Uint8Array, o: number) => ((b[o] - 128) & 0xff) | (b[o + 1] << 8);

export interface SceneOrigin { baseX: number; baseY: number }

/** Apply one camera packet; returns true when the opcode was a camera packet. */
export function applyCameraPacket(cam: GameCamera, op: number, b: Uint8Array, origin: SceneOrigin): boolean {
  switch (op) {
    case 0: cam.startShake(b[2], b[3], b[4], b[5], u16(b, 6)); return true;
    case 21: cam.reset(); return true;
    case 24: cam.scriptMove(origin.baseX, origin.baseY, b[2], b[3], u16(b, 4) << 2, b[6], b[7]); return true;
    case 67: cam.scriptLook(origin.baseX, origin.baseY, b[2], b[3], u16(b, 4) << 2, b[6], b[7]); return true;
    case 54: cam.resetSmooth(); return true;
    case 96: cam.setAngle(le16Add(b, 2), le16Add(b, 0)); return true;
    default: return false;
  }
}
