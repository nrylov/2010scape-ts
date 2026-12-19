/**
 * Hit-splat and health-bar update-mask records, as read by the original 623 client
 * (jc.a for players, ks.b for NPCs; both store through ec.a(cycle, false, type, damage)):
 *   player mask 0x2     smart damage, u8 type, neg8 bar ratio (0..255)   -> splat + bar (jc: ec.sb = ratio, ec.Hc = cycle + 300)
 *   player mask 0x20000 smart damage, add8 type                          -> second splat only (read after both graphic masks)
 *   NPC    mask 0x10    smart damage, neg8 type, add8 bar ratio          -> splat + bar
 *   NPC    mask 0x400   smart damage, add8 type                          -> second splat only
 * A splat occupies one of four slots and lives HIT_CYCLES client cycles (20 ms); the bar lives BAR_CYCLES.
 */
import type { Reader } from './shared/binary.ts';

export const HIT_CYCLES = 70;
export const BAR_CYCLES = 300;

export interface HitRecord { damage: number; type: number; /** 0..255, or -1 when the mask carries no bar update */ ratio: number; }

export function readPlayerHit(r: Reader, out: HitRecord): HitRecord { out.damage = r.smart(); out.type = r.u8(); out.ratio = r.neg8(); return out; }
export function readNpcHit(r: Reader, out: HitRecord): HitRecord { out.damage = r.smart(); out.type = r.neg8(); out.ratio = r.add8(); return out; }
export function readSecondHit(r: Reader, out: HitRecord): HitRecord { out.damage = r.smart(); out.type = r.add8(); out.ratio = -1; return out; }
