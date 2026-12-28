/**
 * Face draw order of an actor model, from the original's GL model (class `ji`, constructor): faces are sorted by a key of
 * priority (blended faces only; every face when the model is built with flag 0x100, set for sequences that animate face
 * transparency) << 17, blended << 16, material shader id << 8 | shader parameter, then texture id (untextured first) and
 * model order. Opaque faces are depth tested, so their order only decides coplanar ties; blended faces show it directly.
 * Priorities do not reorder opaque faces in the original GL renderer.
 */
import type { MaterialTable } from '../../scene/materials.ts';

export function faceOrder(faces: number[], blended: (f: number) => boolean, textures: Int16Array | undefined, priorities: Int8Array | undefined, materials?: MaterialTable, allByPriority = false): number[] {
  const key = faces.map(f => {
    const tex = textures?.[f] ?? -1, m = tex >= 0 ? materials?.get(tex) : undefined, blend = blended(f);
    const high = (((blend || allByPriority) && priorities ? priorities[f] : 0) * 2 + (blend ? 1 : 0)) * 65536 + (m ? (m.shaderId & 255) * 256 + (m.shaderParam & 255) : 0);
    return [high, tex, f];
  });
  key.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return key.map(k => k[2]);
}
