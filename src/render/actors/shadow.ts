/**
 * Character shadow (client se.a, drawn under players and NPCs when option 6010 is on): three translucent rings around a centre
 * vertex, radii 64 / 96 / 128 before scaling to the actor model's footprint. Colour (packed HSL) and transparency go from the
 * inner to the outer value; players are black 160 -> 240, NPCs take definition opcodes 113 / 114.
 */
import type { DecodedModel } from '../../scene/model.ts';

export interface ShadowStyle { inner: number; outer: number; innerAlpha: number; outerAlpha: number }
export const PLAYER_SHADOW: ShadowStyle = { inner: 0, outer: 0, innerAlpha: 160, outerAlpha: 240 };

export function shadowMesh(src: Pick<DecodedModel, 'x' | 'z'>, size: number, style: ShadowStyle): DecodedModel {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < src.x.length; i++) { minX = Math.min(minX, src.x[i]); maxX = Math.max(maxX, src.x[i]); minZ = Math.min(minZ, src.z[i]); maxZ = Math.max(maxZ, src.z[i]); }
  if (!src.x.length) minX = maxX = minZ = maxZ = 0;
  const hx = (maxX - minX) >> 1, hz = (maxZ - minZ) >> 1, cx = (maxX + minX) >> 1, cz = (maxZ + minZ) >> 1;
  const n = size >= 1 && size <= 4 ? [9, 12, 15, 18][size - 1] : 21;
  const verts = 1 + n * 3, faces = n + n * 4;
  const x = new Int32Array(verts), y = new Int32Array(verts), z = new Int32Array(verts);
  x[0] = cx; z[0] = cz;
  [64, 96, 128].forEach((radius, k) => {
    for (let i = 0; i < n; i++) {
      const angle = 2 * Math.PI * i / n, v = 1 + k * n + i;
      x[v] = cx + ((Math.round(Math.sin(angle) * radius) * hx) >> 7); z[v] = cz + ((Math.round(Math.cos(angle) * radius) * hz) >> 7);
    }
  });
  const a = new Int32Array(faces), b = new Int32Array(faces), c = new Int32Array(faces), colors = new Uint16Array(faces), alphas = new Int8Array(faces);
  let f = 0;
  const face = (va: number, vb: number, vc: number, colour: number, alpha: number) => { a[f] = va; b[f] = vb; c[f] = vc; colors[f] = colour; alphas[f] = alpha; f++; };
  const ring = (k: number, i: number) => 1 + k * n + i % n;
  for (let k = 0; k < 3; k++) {
    const t = Math.trunc((128 + k * 256) / 3), u = 256 - t, { inner, outer } = style;
    const alpha = (t * style.outerAlpha + style.innerAlpha * u) >> 8;
    const colour = ((0x7f00 & (u * (inner & 0x7f) + t * (outer & 0x7f))) + ((t * (outer & 0xfc00) + u * (inner & 0xfc00)) & 0xfc0000) + (((outer & 0x380) * t + (inner & 0x380) * u) & 0x38000)) >> 8;
    for (let i = 0; i < n; i++) {
      if (!k) face(ring(0, i + 1), ring(0, i), 0, colour, alpha);
      else { face(ring(k - 1, i + 1), ring(k, i + 1), ring(k - 1, i), colour, alpha); face(ring(k, i + 1), ring(k, i), ring(k - 1, i), colour, alpha); }
    }
  }
  return { x, y, z, a, b, c, colors, alphas };
}
