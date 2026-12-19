/*
 * Ported from 2010scape-client src/cache/sprite.ts (project-authored, AGPL-3.0-only).
 */
/**
 * Adapted from project-authored 2010scape/src/cache/sprite.ts (AGPL-3.0-only).
 * Sprite sheets (cache archive 8): palette-indexed frames with an optional alpha plane.
 */
export interface SpriteFrame {
  offsetX: number; offsetY: number;
  width: number; height: number;
  /** 0xAARRGGBB per pixel, row-major. */
  pixels: Uint32Array;
}
export interface SpriteSheet { width: number; height: number; frames: SpriteFrame[]; }

export function decodeSprites(data: Uint8Array): SpriteSheet {
  if (data.length < 9) throw new Error('Sprite sheet is truncated');
  const u16 = (pos: number) => {
    if (pos < 0 || pos + 2 > data.length) throw new Error('Sprite sheet metadata is truncated');
    return (data[pos] << 8) | data[pos + 1];
  };
  const count = u16(data.length - 2);
  if (!count) throw new Error('Sprite sheet has no frames');
  const metadataStart = data.length - 7 - count * 8;
  if (metadataStart < 0) throw new Error('Sprite sheet frame table is truncated');
  let pos = metadataStart;
  const width = u16(pos), height = u16(pos + 2), paletteSize = data[pos + 4] + 1;
  if (!width || !height) throw new Error('Sprite canvas has invalid dimensions');
  pos += 5;
  const field = () => { const out: number[] = []; for (let i = 0; i < count; i++, pos += 2) out.push(u16(pos)); return out; };
  const offsetsX = field(), offsetsY = field(), widths = field(), heights = field();

  const palette = new Uint32Array(paletteSize);
  const paletteStart = metadataStart - (paletteSize - 1) * 3;
  if (paletteStart < 0) throw new Error('Sprite palette is truncated');
  pos = paletteStart;
  for (let i = 1; i < paletteSize; i++, pos += 3) {
    const rgb = (data[pos] << 16) | (data[pos + 1] << 8) | data[pos + 2];
    palette[i] = rgb === 0 ? 1 : rgb; // 0 is transparent
  }

  pos = 0;
  const frames: SpriteFrame[] = [];
  for (let f = 0; f < count; f++) {
    const w = widths[f], h = heights[f], size = w * h;
    if (!Number.isSafeInteger(size) || size > 16 * 1024 * 1024 || offsetsX[f] + w > width || offsetsY[f] + h > height) {
      throw new Error(`Sprite frame ${f} has invalid dimensions or offset`);
    }
    const indices = new Uint8Array(size), alpha = new Uint8Array(size).fill(255);
    const flags = data[pos++];
    if (flags === undefined || (flags & ~3) !== 0) throw new Error(`Sprite frame ${f} has invalid flags`);
    const columnMajor = (flags & 1) !== 0;
    const read = (into: Uint8Array) => {
      if (pos + size > paletteStart) throw new Error(`Sprite frame ${f} pixels are truncated`);
      if (!columnMajor) { for (let i = 0; i < size; i++) into[i] = data[pos++]; return; }
      for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) into[y * w + x] = data[pos++];
    };
    read(indices);
    if (flags & 2) read(alpha);
    const pixels = new Uint32Array(size);
    for (let i = 0; i < size; i++) {
      const index = indices[i];
      if (index >= paletteSize) throw new Error(`Sprite frame ${f} references missing palette entry ${index}`);
      pixels[i] = index === 0 ? 0 : ((alpha[i] << 24) | palette[index]) >>> 0;
    }
    frames.push({ offsetX: offsetsX[f], offsetY: offsetsY[f], width: w, height: h, pixels });
  }
  if (pos !== paletteStart) throw new Error('Sprite pixel data length does not match metadata');
  return { width, height, frames };
}
