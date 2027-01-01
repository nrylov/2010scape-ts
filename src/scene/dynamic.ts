/**
 * Instanced ("dynamic") regions: RebuildDynamic carries, for each of the 4 x 13 x 13 chunks around the player, either nothing or a 26-bit
 * descriptor (plane << 24 | chunkX << 14 | chunkY << 3 | rotation << 1) naming an 8x8 chunk of the normal map to copy there, rotated by
 * 0..3 quarter turns. Terrain tiles are copied rotation-aware (overlay rotation + chunk rotation), locs are moved with their footprint
 * and turned by the same rotation. The composed squares then go through the ordinary square builder.
 */
import { tileIndex, type Placement, type Terrain } from './defs.ts';
import type { SceneData } from './region.ts';

export interface ChunkSource { plane: number; chunkX: number; chunkY: number; rotation: number; }
export const decodeDescriptor = (d: number): ChunkSource => ({ plane: (d >>> 24) & 3, chunkX: (d >>> 14) & 0x3ff, chunkY: (d >>> 3) & 0x7ff, rotation: (d >>> 1) & 3 });

/** Rotates a local chunk tile (footprint width x height) clockwise by `rotation` quarter turns. */
export function rotateTile(x: number, y: number, rotation: number, width = 1, height = 1): { x: number; y: number } {
  switch (rotation & 3) {
    case 1: return { x: y, y: 7 - x - (width - 1) };
    case 2: return { x: 7 - x - (width - 1), y: 7 - y - (height - 1) };
    case 3: return { x: 7 - y - (height - 1), y: x };
    default: return { x, y };
  }
}

/** One destination chunk: where it sits (absolute tile of its south-west corner, plane) and what it copies. */
export interface DestChunk { plane: number; x: number; y: number; src: ChunkSource; }

/** Destination chunks of a RebuildDynamic template list (index = (plane * 13 + cx) * 13 + cy), grouped by destination map square. */
export function destinationSquares(templates: readonly (number | null)[], baseX: number, baseY: number): Map<number, DestChunk[]> {
  const out = new Map<number, DestChunk[]>();
  templates.forEach((d, i) => {
    if (d === null || d === undefined) return;
    const plane = Math.floor(i / 169), cx = Math.floor((i % 169) / 13), cy = i % 13, x = baseX + cx * 8, y = baseY + cy * 8;
    const key = ((x >> 6) << 8) | (y >> 6);
    let list = out.get(key); if (!list) out.set(key, list = []);
    list.push({ plane, x, y, src: decodeDescriptor(d) });
  });
  return out;
}
/** Content signature of a destination square: equal signatures mean an already built mesh stays valid across RebuildDynamic packets. */
export const squareSignature = (chunks: readonly DestChunk[]) => chunks.map(c => `${c.plane},${c.x},${c.y}:${c.src.plane},${c.src.chunkX},${c.src.chunkY},${c.src.rotation}`).sort().join(';');

/** Composes the terrain and loc placements of one destination square from its template chunks. */
export async function composeSquare(data: SceneData, sx: number, sy: number, chunks: readonly DestChunk[]): Promise<{ terrain: Terrain; placements: Placement[]; found: boolean }> {
  const n = 4 * 64 * 64;
  const t: Terrain = { heights: new Int32Array(n), explicit: new Uint8Array(n), underlays: new Uint8Array(n), overlays: new Uint8Array(n), shapes: new Uint8Array(n), rotations: new Uint8Array(n), settings: new Uint8Array(n) };
  const placements: Placement[] = [];
  let found = false; // any template chunk with a terrain file of its own
  for (const c of chunks) {
    const ssx = c.src.chunkX >> 3, ssy = c.src.chunkY >> 3;
    const [srcTerrain, srcPlacements] = await Promise.all([data.realTerrain(ssx, ssy), data.realPlacements(ssx, ssy)]);
    found ||= !!srcTerrain;
    if (srcTerrain && !t.env) t.env = srcTerrain.env;
    const rot = c.src.rotation, srcBaseX = c.src.chunkX << 3, srcBaseY = c.src.chunkY << 3;
    if (srcTerrain) {
      for (let lx = 0; lx < 8; lx++) for (let ly = 0; ly < 8; ly++) {
        const s = rotateTile(lx, ly, (4 - rot) & 3);
        const si = tileIndex(c.src.plane, ((srcBaseX + s.x) & 63), ((srcBaseY + s.y) & 63)), di = tileIndex(c.plane, ((c.x + lx) & 63), ((c.y + ly) & 63));
        t.heights[di] = srcTerrain.heights[si]; t.explicit[di] = srcTerrain.explicit[si]; t.underlays[di] = srcTerrain.underlays[si]; t.overlays[di] = srcTerrain.overlays[si];
        t.shapes[di] = srcTerrain.shapes[si]; t.rotations[di] = (srcTerrain.rotations[si] + rot) & 3; t.settings[di] = srcTerrain.settings[si];
      }
    }
    // js.a (instanced): the lights standing in the source chunk, turned with it
    for (const l of srcTerrain?.lights ?? []) {
      const x = l.x - (srcBaseX & 63) * 128, z = l.z - (srcBaseY & 63) * 128;
      if (l.plane !== c.src.plane || x < 0 || x >= 1024 || z < 0 || z >= 1024) continue;
      const [rx, rz] = rot === 1 ? [z, 1023 - x] : rot === 2 ? [1023 - x, 1023 - z] : rot === 3 ? [1023 - z, x] : [x, z];
      const move = c.plane - l.plane;
      (t.lights ??= []).push({ ...l, x: (c.x & 63) * 128 + rx, z: (c.y & 63) * 128 + rz, plane: c.plane, from: l.from === 0 ? 0 : l.from + move, to: l.to === 3 ? 3 : l.to + move });
    }
    for (const p of srcPlacements) {
      if (p.plane !== c.src.plane || p.x < srcBaseX || p.x >= srcBaseX + 8 || p.y < srcBaseY || p.y >= srcBaseY + 8) continue;
      const lt = await data.locType(p.id);
      const w = p.rotation & 1 ? lt?.sizeY ?? 1 : lt?.sizeX ?? 1, h = p.rotation & 1 ? lt?.sizeX ?? 1 : lt?.sizeY ?? 1;
      const d = rotateTile(p.x - srcBaseX, p.y - srcBaseY, rot, w, h);
      placements.push({ id: p.id, x: c.x + d.x, y: c.y + d.y, plane: c.plane, shape: p.shape, rotation: (p.rotation + rot) & 3 });
    }
  }
  void sx; void sy;
  return { terrain: t, placements, found };
}
