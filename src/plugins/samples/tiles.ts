import type { OverlayGraphics } from '../api.ts';

/** `#rrggbb` + alpha 0..1 -> rgba(). */
export const rgba = (hex: string, a: number) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${Math.max(0, Math.min(1, a))})`; };
/** Outlines (and optionally fills) a world tile following the terrain (the polygon of its four projected ground corners). Returns false when
 *  a corner is behind the camera. `size` > 1 outlines a size x size square from the south-west tile (large NPCs). */
export function drawTile(g: OverlayGraphics, x: number, y: number, color: string, width: number, fillAlpha: number, size = 1): boolean {
  const pts = size === 1 ? g.tilePolygon(x, y) : (() => {
    const out: { x: number; y: number }[] = [];
    for (const [cx, cy] of [[x, y], [x + size, y], [x + size, y + size], [x, y + size]] as const) { const p = g.tileToScreen(cx, cy, 0, { x: Math.min(cx, x + size - 1), y: Math.min(cy, y + size - 1) }); if (!p) return undefined; out.push(p); }
    return out;
  })();
  if (!pts) return false;
  const c = g.ctx; c.beginPath(); pts.forEach((q, i) => i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)); c.closePath();
  if (fillAlpha > 0) { c.fillStyle = rgba(color, fillAlpha); c.fill(); }
  if (width > 0) { c.strokeStyle = color; c.lineWidth = width; c.lineJoin = 'round'; c.stroke(); }
  return true;
}
