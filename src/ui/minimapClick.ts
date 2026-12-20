/*
 * Minimap click <-> world mapping, ported from the 623 client (client.java menu build for the minimap widget, eu.java drawing,
 * hk.java dot placement, uba.java action 60 / ae.a walk packet). Integer maths as in the original: 14-bit camera angle tables
 * (li.v/li.y: sin/cos * 16384), 4 px per tile, arithmetic shifts. Pure functions so they can be unit tested.
 * Our camera yaw runs 0..2047 with the opposite sign of the client's hu.g, so the client angle is (-yaw * 8) & 16383.
 */
const SIN = new Int32Array(16384), COS = new Int32Array(16384);
for (let i = 0; i < 16384; i++) { SIN[i] = Math.trunc(Math.sin(i * 3.834951969714103e-4) * 16384); COS[i] = Math.trunc(16384 * Math.cos(i * 3.834951969714103e-4)); }

/** The client's 14-bit camera angle (hu.g) for our 0..2047 yaw. */
export function clientAngle(yaw: number): number { return Math.trunc(-yaw * 8) & 16383; }

/** Minimap zoom jitter ww.X is 0 in our client: the scale (256 + X) / 256 is 1. */
export const MINIMAP_X = 0;

export interface MinimapClickInput {
  /** Pointer offset from the widget's top-left, in widget pixels. */
  lx: number; ly: number; width: number; height: number;
  yaw: number;
  /** Rendered player position in 1/512 tile units (jda.v.r / .s), absolute world. */
  fineX: number; fineY: number;
}

/** client.java:1738-1760: the tile under a minimap pixel. */
export function minimapClickTile(i: MinimapClickInput): { x: number; y: number } {
  const dx = i.lx - (i.width >> 1), dy = i.ly - (i.height >> 1);
  const a = clientAngle(i.yaw);
  const s = (SIN[a] * (MINIMAP_X + 256)) >> 8, c = (COS[a] * (MINIMAP_X + 256)) >> 8;
  const ox = (dy * s + dx * c) >> 14, oy = (dy * c - dx * s) >> 14;
  return { x: (i.fineX >> 9) + (ox >> 2), y: (i.fineY >> 9) - (oy >> 2) };
}

/** eu.java/hk.java: pixel (relative to the widget centre, y down) of a world point given in tile units (tile centre = tile + 0.5). */
export function minimapToScreen(yaw: number, playerX: number, playerY: number, tx: number, ty: number): { x: number; y: number } {
  const a = clientAngle(yaw), s = (SIN[a] * 256) / (256 + MINIMAP_X), c = (COS[a] * 256) / (256 + MINIMAP_X);
  const px = (tx - playerX) * 4, py = (ty - playerY) * 4; // y up
  return { x: (px * c + py * s) / 16384, y: -((py * c - px * s) / 16384) };
}

/** Extra bytes the original appends to the minimap walk packet (uba.java:1272-1281), in order after the 5 walk bytes. */
export function minimapWalkTail(yaw: number, localFineX: number, localFineY: number): number[] {
  const a = clientAngle(yaw), r = localFineX & 0xffff, s = localFineY & 0xffff;
  return [255, 255, a >> 8, a & 255, 57, 0, MINIMAP_X & 255, 89, r >> 8, r & 255, s >> 8, s & 255, 63];
}
