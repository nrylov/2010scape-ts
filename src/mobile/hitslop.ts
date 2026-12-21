/**
 * Touch hit-slop (after Scorpia's game/input/touchHitSlop.ts): lets a fingertip reach small original widgets without moving or resizing
 * them. A tap that lands just outside a small actionable widget is moved onto it; each small widget's hit area grows toward
 * `minTarget`, by at most `maxSlop` per side; a tap that already lands on an actionable widget is never moved. Pure (unit tested).
 */
export interface SlopRect { x: number; y: number; w: number; h: number }
export interface SlopOptions { minTarget: number; maxSlop: number }

const inside = (r: SlopRect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

/** Where a tap at (x, y) should land, or null to keep it (already on a target, or no small target within reach). */
export function resolveHitSlop(x: number, y: number, targets: readonly SlopRect[], o: SlopOptions): { x: number; y: number } | null {
  if (targets.some(r => inside(r, x, y))) return null;
  let best: SlopRect | undefined, bestD = Infinity;
  for (const r of targets) {
    if (r.w <= 0 || r.h <= 0) continue;
    const gx = Math.min(o.maxSlop, Math.max(0, (o.minTarget - r.w) / 2)), gy = Math.min(o.maxSlop, Math.max(0, (o.minTarget - r.h) / 2));
    if (!inside({ x: r.x - gx, y: r.y - gy, w: r.w + 2 * gx, h: r.h + 2 * gy }, x, y)) continue;
    const d = Math.hypot(Math.max(r.x - x, 0, x - (r.x + r.w - 1)), Math.max(r.y - y, 0, y - (r.y + r.h - 1)));
    if (d < bestD) { best = r; bestD = d; }
  }
  if (!best) return null;
  return { x: x >= best.x && x < best.x + best.w ? x : Math.floor(best.x + best.w / 2), y: y >= best.y && y < best.y + best.h ? y : Math.floor(best.y + best.h / 2) };
}
