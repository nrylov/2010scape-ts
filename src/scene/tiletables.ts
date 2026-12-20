/**
 * Revision-623 HD ground tile tables (decompiled client `ks`, tile model builder): 13 local points per tile, triangle tables per shape
 * (0..14; 13/14 are the corner-cut shapes), the shape coverage tables `np.z` (points inside the overlay region) and `ha.z` / `ww.S`
 * (overlay touches a tile side), and the neighbour-blend "ring" logic. Extracted from the class initialisers (ada, bp, sl, us, sca, pca,
 * cm, bu, nj, no, we, vh, vo, dj, pea, nba, np, ha, ww). Generated once; edit only with the client source at hand.
 */
export interface TriTable { A: number[][]; B: number[][]; C: number[][]; ovCount: number[]; unCount: number[]; sideTri?: number[][]; }
export const SIMPLE: TriTable = {A:[[0,2],[0,2],[0,0,2],[2,0,0],[0,2,0],[0,0,2],[0,5,1,4],[0,4,4,4],[4,4,4,0],[6,6,6,2,2,2],[2,2,2,6,6,6],[0,11,6,6,6,4],[0,2],[0,4,4,4],[0,4,4,4]],B:[[2,4],[2,4],[5,2,4],[4,5,2],[2,4,5],[5,2,4],[1,6,2,5],[1,6,7,1],[6,7,1,1],[0,8,9,8,9,4],[8,9,4,0,8,9],[2,10,0,10,11,11],[2,4],[1,6,7,1],[1,6,7,1]],C:[[6,6],[6,6],[6,5,5],[5,6,5],[5,5,6],[6,5,5],[5,0,4,1],[7,7,1,2],[7,1,2,7],[8,9,4,0,8,9],[0,8,9,8,9,4],[11,0,10,11,4,2],[6,6],[7,7,1,2],[7,7,1,2]],ovCount:[2,1,1,1,2,2,2,1,3,3,3,2,0,4,0],unCount:[0,1,2,2,1,1,2,3,1,3,3,4,2,0,4]};
export const FAN: TriTable = {A:[[0,2,4,6],[6,0,2,4],[6,0,2],[2,6,0],[0,2,6],[6,0,2],[5,6,0,1,2,4],[7,2,4,4],[2,4,4,7],[6,6,4,0,2,2],[0,2,2,6,6,4],[0,2,2,4,6,6],[0,2,4,6]],B:[[2,4,6,0],[0,2,4,6],[0,2,4],[4,0,2],[2,4,0],[0,2,4],[6,0,1,2,4,5],[0,4,7,6],[4,7,6,0],[0,8,6,2,9,4],[2,9,4,0,8,6],[2,11,4,6,10,0],[2,4,6,0]],C:[[12,12,12,12],[12,12,12,12],[5,5,5],[5,5,5],[5,5,5],[5,5,5],[12,12,12,12,12,12],[1,1,1,7],[1,1,7,1],[8,9,9,8,8,9],[8,8,9,8,9,9],[10,10,11,11,11,10],[12,12,12,12]],ovCount:[4,2,1,1,2,2,3,1,3,3,3,2,0],unCount:[0,2,2,2,1,1,3,3,1,3,3,4,4],sideTri:[[0,1,2,3],[1,2,3,0],[1,2,-1,0],[2,0,-1,1],[0,1,-1,2],[1,2,-1,0],[-1,4,-1,1],[-1,1,3,-1],[-1,0,2,-1],[3,5,2,0],[0,2,5,3],[0,2,3,5],[0,1,2,3]]};
export const FAN_BLEND: TriTable = {A:[[0,2,4,6],[6,0,2,3,5,3],[6,0,2,4],[2,5,6,1],[0,2,6],[6,0,2],[5,6,0,1,2,4],[7,7,1,2,4,6],[2,4,4,7],[6,6,4,0,1,1,3,3],[0,2,2,6,6,4],[0,2,2,3,7,0,4,3],[0,2,4,6]],B:[[2,4,6,0],[0,2,3,5,6,4],[0,1,4,5],[4,6,0,2],[2,4,0],[0,2,4],[6,0,1,2,4,5],[0,1,2,4,6,7],[4,7,6,0],[0,8,6,1,9,2,9,4],[2,9,4,0,8,6],[2,11,3,7,10,10,6,6],[2,4,6,0]],C:[[12,12,12,12],[12,12,12,12,12,5],[5,5,1,1],[5,1,1,5],[5,5,5],[5,5,5],[12,12,12,12,12,12],[1,12,12,12,12,12],[1,1,7,1],[8,9,9,8,8,3,1,9],[8,8,9,8,9,9],[10,10,11,11,11,7,3,7],[12,12,12,12]],ovCount:[4,2,1,1,2,2,3,1,3,3,3,2,0],unCount:[0,4,3,3,1,1,3,5,1,5,3,6,4],sideTri:[[0,1,2,3],[1,-1,-1,0],[-1,2,-1,0],[-1,0,-1,2],[0,1,-1,2],[1,2,-1,0],[-1,4,-1,1],[-1,3,4,-1],[-1,0,2,-1],[-1,-1,2,0],[0,2,5,3],[0,-1,6,-1],[0,1,2,3]]};
/** np.z[shape][point]: local point lies inside the overlay region of the shape */
export const COVER_POINT: number[][] = [[1,1,1,1,1,1,1,1,1,1,1,1,1],[1,1,1,0,0,0,1,1,0,0,0,0,1],[1,0,0,0,0,1,1,1,0,0,0,0,0],[0,0,1,1,1,1,0,0,0,0,0,0,0],[1,1,1,1,1,1,0,0,0,0,0,0,0],[1,1,1,0,0,1,1,1,0,0,0,0,0],[1,1,0,0,0,1,1,1,0,0,0,0,1],[1,1,0,0,0,0,0,1,0,0,0,0,0],[0,1,1,1,1,1,1,1,0,0,0,0,0],[1,0,0,0,1,1,1,1,1,1,0,0,0],[1,1,1,1,1,0,0,0,1,1,0,0,0],[1,1,1,0,0,0,0,0,0,0,1,1,0],[0,0,0,0,0,0,0,0,0,0,0,0,0],[1,1,1,1,1,1,1,1,1,1,1,1,1],[0,0,0,0,0,0,0,0,0,0,0,0,0]];
/** ha.z[shape][side]: the overlay of a blending (qm opcode 12) shape touches local side 0=S 1=E 2=N 3=W */
export const COVER_SIDE_BLEND: number[][] = [[0,0,0,0],[0,1,1,0],[1,0,1,0],[1,0,1,0],[0,0,1,0],[0,0,1,0],[1,0,1,0],[1,0,0,1],[1,0,0,1],[1,1,0,0],[0,0,0,0],[0,1,0,1],[0,0,0,0]];
/** ww.S[shape][side]: same for non-blending overlays */
export const COVER_SIDE_PLAIN: number[][] = [[0,0,0,0],[0,0,0,0],[0,0,1,0],[0,0,1,0],[0,0,1,0],[0,0,1,0],[1,0,1,0],[1,0,0,1],[1,0,0,1],[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]];

/** Local point coordinates in 1/512 tile (x east, z north): ring 0..7 (corners even, edge middles odd, counter-clockwise from SW), 8..11 inner, 12 centre. */
export const POINT_X = [0, 256, 512, 512, 512, 256, 0, 0, 128, 256, 128, 384, 256];
export const POINT_Z = [0, 0, 0, 256, 512, 512, 512, 256, 256, 384, 128, 128, 256];

/** The part of an overlay definition the ring logic reads (qm: e colour present, m blend flag, p priority). */
export interface RingOverlay { hidden: boolean; blend: boolean; priority: number; }
export interface Neighbour<O extends RingOverlay> { o: O | undefined; shape: number; rot: number; }
export interface Ring<O extends RingOverlay> { prio: number[]; mask: number[]; mat: (O | undefined)[]; blend: boolean[]; }

/**
 * ks.a(qm, ...): for one tile, which neighbouring blendable overlays write their material onto the 8 ring points (priority rules, source
 * masks) and which of the 4 sides (S, E, N, W) need the side-split triangle. `shape`/`rot` are the tile's own (rot already the
 * diagonal-chosen one for plain tiles).
 */
export function buildRing<O extends RingOverlay>(own: O | undefined, shape: number, rot: number, nb: (dx: number, dy: number) => Neighbour<O>): Ring<O> {
  const prio = new Array<number>(13).fill(-1), mask = new Array<number>(13).fill(1), mat: (O | undefined)[] = new Array(13).fill(undefined), blend = [false, false, false, false];
  const write = (r: number, o: O, bit: number, orMask: boolean) => { mask[r] = orMask && prio[r] === o.priority ? mask[r] | bit : bit; prio[r] = o.priority; mat[r] = o; };
  const ownSide = (own && own.blend ? COVER_SIDE_BLEND : COVER_SIDE_PLAIN)[shape];
  const diag = (dx: number, dy: number, ring: number, bit: number, base: number) => {
    const n = nb(dx, dy); if (!n.o || n.o.hidden || !n.o.blend) return;
    if (COVER_POINT[n.shape][(2 * n.rot + base) & 7]) write(ring, n.o, bit, false);
  };
  diag(-1, -1, 0, 256, 4); diag(1, -1, 2, 512, 6); diag(-1, 1, 6, 64, 2); diag(1, 1, 4, 128, 0);
  const side = (dx: number, dy: number, ringAt: (i: number) => number, localAt: (nr: number, i: number) => number, bit: number, flag: number, ownIdx: number, nbIdx: (nr: number) => number, ge: boolean) => {
    const n = nb(dx, dy); if (!n.o || n.o.hidden) return;
    if (n.o.blend) for (let i = 0; i < 3; i++) {
      const r = ringAt(i) & 7;
      if (COVER_POINT[n.shape][localAt(n.rot, i) & 7] && (ge ? n.o.priority >= prio[r] : prio[r] <= n.o.priority)) write(r, n.o, bit, true);
    }
    if (!ownSide[ownIdx & 3]) blend[flag] = (n.o.blend ? COVER_SIDE_BLEND : COVER_SIDE_PLAIN)[n.shape][nbIdx(n.rot) & 3] === 1;
  };
  side(0, -1, i => 2 - i, (nr, i) => 4 + 2 * nr + i, 32, 0, rot, nr => nr + 2, false);
  side(0, 1, i => 4 + i, (nr, i) => 2 + 2 * nr - i, 16, 2, rot + 2, nr => nr, false);
  side(-1, 0, i => 6 + i, (nr, i) => 4 + 2 * nr - i, 8, 3, rot + 3, nr => nr + 1, false);
  side(1, 0, i => 4 - i, (nr, i) => 6 + 2 * nr + i, 4, 1, rot + 1, nr => nr + 3, true);
  if (own && own.blend) for (let i = 0; i < 8; i++) { const r = (i - 2 * rot) & 7; if (COVER_POINT[shape][i] && prio[r] <= own.priority) write(r, own, 2, true); }
  if (!ownSide[(rot + 1) & 3]) blend[1] = blend[1] || (mask[2] & mask[4]) === 0;
  if (!ownSide[(rot + 3) & 3]) blend[3] = blend[3] || (mask[6] & mask[0]) === 0;
  if (!ownSide[rot & 3]) blend[0] = blend[0] || (mask[2] & mask[0]) === 0;
  if (!ownSide[(rot + 2) & 3]) blend[2] = blend[2] || (mask[6] & mask[4]) === 0;
  return { prio, mask, mat, blend };
}
