/**
 * Actor facing arithmetic, as in the original 623 client.
 * Headings: the client uses 16384 units per turn (0x3fff mask) with 0 = south (-y) and 4096 = west (-x);
 * our actors store 2048 units (same orientation). Yaw is radians in the actor shader frame (atan2(dx, -dy)).
 */

/** Player face-direction mask value (client rda.md, 14-bit) to actor heading (2048 units). */
export function faceDirection14To2048(v: number): number { return (v & 0x3fff) / 8; }

/** Heading (2048 units) to renderer yaw; 512 (west) = -PI/2. */
export function facingYaw(heading2048: number): number { return -heading2048 * Math.PI * 2 / 2048; }

/** Client eu.a face-entity / server Player.faceTile: 14-bit heading from an actor at (ax, ay) towards (tx, ty), world units any consistent scale. */
export function heading14(ax: number, ay: number, tx: number, ty: number): number {
  return 0x3fff & Math.trunc(2607.5945876176133 * Math.atan2(ax - tx, ay - ty));
}

/**
 * Face-tile mask (NPC mask 0x8, client kfa.Xc/od): the value is `2 * tile + size` in half tiles. The aimed point is
 * that position; the actor's own reference point is the centre of its footprint (tile + size / 2).
 * Returns the yaw towards the aimed point, or undefined when already on it.
 */
export function faceTileYaw(mx: number, my: number, actorX: number, actorY: number, size: number): number | undefined {
  const fx = mx / 2 - (actorX + size / 2), fy = my / 2 - (actorY + size / 2);
  return fx || fy ? Math.atan2(fx, -fy) : undefined;
}

/** Yaw towards another actor's centre (face-entity mask). */
export function faceEntityYaw(ax: number, ay: number, sizeA: number, bx: number, by: number, sizeB: number): number | undefined {
  const fx = bx + sizeB / 2 - (ax + sizeA / 2), fy = by + sizeB / 2 - (ay + sizeA / 2);
  return Math.abs(fx) > 0.01 || Math.abs(fy) > 0.01 ? Math.atan2(fx, -fy) : undefined;
}
