/**
 * The original "Loading - please wait." box (dd.a with the look set by op 3115, rn.a): login interface 744 runs script 1172 -> 2708 with
 * offset 4,3 from the top left, minimum size 135x30, corner sprite 3791, edge 3792, tiled background 297, font 3793, white text.
 */
import type { SpriteSheet } from '../ui/sprite.ts';
import { fontCharacter, measureText, type NativeFontMetrics } from '../ui/font.ts';

export const LOADING_BOX = { x: 4, y: 3, minWidth: 135, minHeight: 30, corner: 3791, edge: 3792, back: 297, font: 3793, colour: 0xffffff } as const;
export interface BoxAssets { sprite(id: number): Promise<SpriteSheet>; font(id: number): Promise<{ metrics: NativeFontMetrics; glyphs: SpriteSheet }>; }

function image(sheet: SpriteSheet, frame = 0, tint?: number): HTMLCanvasElement | undefined {
  const f = sheet.frames[frame]; if (!f?.width || !f.height) return undefined;
  const c = document.createElement('canvas'); c.width = f.width; c.height = f.height;
  const out = new ImageData(f.width, f.height);
  f.pixels.forEach((p, i) => { const rgb = tint ?? p; out.data[i * 4] = rgb >> 16 & 255; out.data[i * 4 + 1] = rgb >> 8 & 255; out.data[i * 4 + 2] = rgb & 255; out.data[i * 4 + 3] = p >>> 24; });
  c.getContext('2d')!.putImageData(out, 0, 0); return c;
}

export async function renderLoadingBox(assets: BoxAssets, text = 'Loading - please wait.'): Promise<HTMLCanvasElement> {
  const B = LOADING_BOX, [cornerSheet, edgeSheet, backSheet, font] = await Promise.all([assets.sprite(B.corner), assets.sprite(B.edge), assets.sprite(B.back), assets.font(B.font)]);
  const corner = image(cornerSheet)!, edge = image(edgeSheet)!, back = image(backSheet)!, t = edge.width, pad = t + 4;
  const lineHeight = font.metrics.ascent + font.metrics.descent, textWidth = measureText(font.metrics, text);
  const w = Math.max(B.minWidth, textWidth + pad * 2), h = Math.max(B.minHeight, lineHeight + pad * 2);
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!; g.imageSmoothingEnabled = false;
  g.save(); g.beginPath(); g.rect(corner.width, corner.height, w - 2 * corner.width, h - 2 * corner.height); g.clip();
  for (let y = corner.height; y < h; y += back.height) for (let x = corner.width; x < w; x += back.width) g.drawImage(back, x, y);
  g.restore();
  for (const [fx, fy] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { g.save(); g.translate(fx ? w : 0, fy ? h : 0); g.scale(fx ? -1 : 1, fy ? -1 : 1); g.drawImage(corner, 0, 0); g.restore(); }
  // the edge picture is the left border; each further side is a quarter turn clockwise
  for (let side = 0; side < 4; side++) {
    const along = side % 2 ? w - 2 * corner.width : h - 2 * corner.height;
    g.save(); g.translate(side === 1 || side === 2 ? w : 0, side >= 2 ? h : 0); g.rotate(side * Math.PI / 2);
    g.drawImage(edge, 0, side % 2 ? corner.width : corner.height, t, along); g.restore();
  }
  let x = Math.floor((w - textWidth) / 2), prev = -1; const top = Math.floor((h - lineHeight) / 2) + font.metrics.ascent - font.metrics.baseline; // glyph offsets count from the line origin, `baseline` above the baseline
  for (const ch of text) {
    const id = fontCharacter(ch), f = font.glyphs.frames[id]; if (prev >= 0) x += font.metrics.kerning?.[prev << 8 | id] ?? 0;
    const glyph = image(font.glyphs, id, B.colour); if (glyph) g.drawImage(glyph, x + f.offsetX, top + f.offsetY);
    x += font.metrics.advances[id]; prev = id;
  }
  return c;
}
