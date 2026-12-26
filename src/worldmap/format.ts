/**
 * World-map cache formats of the 623 client (cache archive 23): area definitions (sh.a -> hw/li), per-area tile data (rj.a(r,int,int)),
 * static element lists (mw.a) and the map-element config (vc, config group 36). Field names follow the decompiled classes in comments.
 */
export class Bytes {
  pos = 0;
  constructor(readonly b: Uint8Array) {}
  get length() { return this.b.length; }
  u8() { return this.b[this.pos++]; }
  u16() { const v = (this.b[this.pos] << 8) | this.b[this.pos + 1]; this.pos += 2; return v; }
  i16() { const v = this.u16(); return v > 32767 ? v - 65536 : v; }
  u24() { const v = (this.b[this.pos] << 16) | (this.b[this.pos + 1] << 8) | this.b[this.pos + 2]; this.pos += 3; return v; }
  i32() { const v = (this.b[this.pos] << 24) | (this.b[this.pos + 1] << 16) | (this.b[this.pos + 2] << 8) | this.b[this.pos + 3]; this.pos += 4; return v; }
  /** NUL-terminated Latin-1 string (un.f(byte)) */
  str() { let s = ''; while (this.pos < this.b.length && this.b[this.pos] !== 0) s += String.fromCharCode(this.b[this.pos++]); this.pos++; return s; }
}

/** li: one source (world) rectangle mapped to a destination (map) rectangle on one plane. */
export interface MapRect { plane: number; sx0: number; sy0: number; sx1: number; sy1: number; dx0: number; dy0: number; dx1: number; dy1: number }

/** hw: a world-map area (surface, dungeon, ...). */
export interface MapArea {
  id: number;
  /** H: cache group name of the tile data */
  code: string;
  /** v: display name */
  name: string;
  /** E: packed default centre (plane << 28 | x << 14 | y) */
  centre: number;
  /** G: background colour, -1 = checkerboard */
  background: number;
  /** A: listed/selectable and found by position lookups */
  shown: boolean;
  /** P: default zoom percent (37, 50, 75, 100, 200) */
  zoom: number;
  rects: MapRect[];
  /** hw.C / B / L / I: map-space bounds (min x, max x, min y, max y) */
  minX: number; maxX: number; minY: number; maxY: number;
}

export function decodeArea(id: number, bytes: Uint8Array): MapArea {
  const r = new Bytes(bytes);
  const code = r.str(), name = r.str(), centre = r.i32(), background = r.i32(), shown = r.u8() === 1; let zoom = r.u8(); r.u8();
  if (zoom === 255) zoom = 0;
  const n = r.u8(), rects: MapRect[] = [];
  for (let i = 0; i < n; i++) rects.push({ plane: r.u8(), sx0: r.u16(), sy0: r.u16(), sx1: r.u16(), sy1: r.u16(), dx0: r.u16(), dy0: r.u16(), dx1: r.u16(), dy1: r.u16() });
  let minX = 12800, maxX = 0, minY = 12800, maxY = 0;
  for (const q of rects) { maxY = Math.max(maxY, q.dy1); maxX = Math.max(maxX, q.dx1); minX = Math.min(minX, q.dx0); minY = Math.min(minY, q.dy0); }
  return { id, code, name, centre, background, shown, zoom, rects, minX, maxX, minY, maxY };
}

/** hw.A(x, plane, y, ..): world tile -> map tile of this area (null when no rectangle covers it). */
export function worldToMap(a: MapArea, x: number, plane: number, y: number): { plane: number; x: number; y: number } | null {
  for (const q of a.rects) if (q.plane === plane && x >= q.sx0 && x <= q.sx1 && y >= q.sy0 && y <= q.sy1) return { plane, x: x + q.dx0 - q.sx0, y: y + q.dy0 - q.sy0 };
  return null;
}
/** hw.C(.., mapX, mapY): map tile -> world tile (plane, x, y). */
export function mapToWorld(a: MapArea, mx: number, my: number): { plane: number; x: number; y: number } | null {
  for (const q of a.rects) if (mx >= q.dx0 && mx <= q.dx1 && my >= q.dy0 && my <= q.dy1) return { plane: q.plane, x: mx - q.dx0 + q.sx0, y: my - q.dy0 + q.sy0 };
  return null;
}
/** hw.a(y, .., x): any rectangle's world range holds the tile (plane ignored). */
export function areaContains(a: MapArea, x: number, y: number): boolean {
  for (const q of a.rects) if (x >= q.sx0 && x <= q.sx1 && y >= q.sy0 && y <= q.sy1) return true;
  return false;
}

/** fb: one tile of an upper layer (drawn over the base layer). */
export interface LayerTile { x: number; y: number; under: number; overlay: number; shape: number; locs: Uint16Array | null; rots: Uint8Array | null }

/** The decoded tile data of an area (rj.t/y/x/G/E/C/v arrays), indexed `x + y * width` in map tiles relative to (originX, originY). */
export interface AreaTiles {
  originX: number; originY: number; width: number; height: number;
  /** t: underlay id + 1 */ underlay: Uint8Array;
  /** y: overlay id + 1 */ overlay: Uint8Array;
  /** x: overlay shape (low 6 bits) and rotation (bits 6-7) */ shape: Uint8Array;
  /** G: 0 none, 0xFFFF several (see `multi`), else loc id + 1 */ loc: Uint16Array;
  /** E: that loc's shape (low 6 bits) and rotation (bits 6-7) */ locRot: Uint8Array;
  multi: Map<number, { locs: Uint16Array; rots: Uint8Array }>;
  /** v[layer][squareX][squareY]: upper layers */ layers: (LayerTile[] | undefined)[][][];
}

export function areaBounds(a: MapArea) {
  const originX = (a.minX >> 6) << 6, originY = (a.minY >> 6) << 6;
  return { originX, originY, width: 64 + ((a.maxX >> 6) << 6) - originX, height: ((a.maxY >> 6) << 6) - (originY - 64) };
}

export function decodeAreaTiles(a: MapArea, bytes: Uint8Array): AreaTiles {
  const { originX: L, originY: O, width: H, height: Z } = areaBounds(a);
  const t: AreaTiles = {
    originX: L, originY: O, width: H, height: Z,
    underlay: new Uint8Array(H * Z), overlay: new Uint8Array(H * Z), shape: new Uint8Array(H * Z), loc: new Uint16Array(H * Z), locRot: new Uint8Array(H * Z),
    multi: new Map(), layers: [0, 1, 2].map(() => Array.from({ length: H >> 6 }, () => new Array<LayerTile[] | undefined>(Z >> 6))),
  };
  const r = new Bytes(bytes);
  const nu = r.u8(), underlays: number[] = []; for (let i = 0; i < nu; i++) underlays.push(r.u8());
  const no = r.u8(), overlays: number[] = []; for (let i = 0; i < no; i++) overlays.push(r.u8());
  const tile = (sqx: number, sqy: number, x: number, y: number) => {
    const n6 = r.u8();
    if ((n6 & 1) === 0) {
      const isUnderlay = (n6 & 2) === 0;
      let v = (n6 >> 2) & 0x3f;
      if (v === 62) return;
      v = v === 63 ? r.u8() : isUnderlay ? underlays[v] : overlays[v];
      const idx = x + y * H;
      if (isUnderlay) { t.underlay[idx] = v; t.overlay[idx] = 0; return; }
      t.overlay[idx] = v; t.shape[idx] = 0; t.underlay[idx] = r.u8();
      return;
    }
    const layers = ((n6 >> 1) & 3) + 1, hasShape = (n6 & 8) !== 0, hasLocs = (n6 & 0x10) !== 0;
    for (let l = 0; l < layers; l++) {
      const under = r.u8(); let overlay = 0, shape = 0;
      if (hasShape) { overlay = r.u8(); shape = r.u8(); }
      const n = hasLocs ? r.u8() : 0;
      if (l === 0) {
        const idx = x + y * H;
        t.underlay[idx] = under; t.overlay[idx] = overlay; t.shape[idx] = shape;
        if (n === 1) { t.loc[idx] = r.u16() + 1; t.locRot[idx] = r.u8(); }
        else if (n > 1) {
          t.loc[idx] = 0xffff;
          const locs = new Uint16Array(n), rots = new Uint8Array(n);
          for (let i = 0; i < n; i++) { locs[i] = r.u16(); rots[i] = r.u8(); }
          t.multi.set((x << 16) | y, { locs, rots });
        }
      } else {
        let locs: Uint16Array | null = null, rots: Uint8Array | null = null;
        if (n > 0) { locs = new Uint16Array(n); rots = new Uint8Array(n); for (let i = 0; i < n; i++) { locs[i] = r.u16(); rots[i] = r.u8(); } }
        const lx = sqx - (L >> 6), ly = sqy - (O >> 6), list = t.layers[l - 1];
        (list[lx][ly] ??= []).push({ x: x & 0x3f, y: y & 0x3f, under, overlay, shape, locs, rots });
      }
    }
  };
  while (r.pos < r.length) {
    if (r.u8() === 0) {
      const sqx = r.u8(), sqy = r.u8();
      for (let i = 0; i < 64; i++) for (let j = 0; j < 64; j++) tile(sqx, sqy, sqx * 64 + i - L, sqy * 64 + j - O);
    } else {
      const sqx = r.u8(), sqy = r.u8(), bx = r.u8(), by = r.u8();
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) tile(sqx, sqy, sqx * 64 + bx * 8 + i - L, sqy * 64 + by * 8 + j - O);
    }
  }
  return t;
}

/** Static elements of an area (mw.a): packed world coordinate (plane << 28 | x << 14 | y) + map-element id. */
export function decodeStaticElements(files: Iterable<Uint8Array>, members: boolean): { coord: number; id: number }[] {
  const out: { coord: number; id: number }[] = [];
  for (const f of files) { const r = new Bytes(f); const coord = r.i32(), id = r.u16(), flag = r.u8(); if (members || flag !== 1) out.push({ coord, id }); }
  return out;
}

/** vc: a map element (config group 36): icon sprite, text label, polygon area, visibility ranges over client variables. */
export interface MapElement {
  id: number;
  /** r / S: sprite group (default / highlighted), -1 none */ sprite: number; sprite2: number;
  /** x: label text ('<br>' separated) */ text: string | null;
  /** a: label colour, A: font size index 0..2 */ textColour: number; fontSize: number;
  /** u / w: label box fill / outline colour (0 = none) */ fill: number; outline: number;
  /** D (flags bit 1): drawn on the minimap */ minimap: boolean;
  /** H: enabled (flags bit 0), k: has highlighted sprite variant (op 8) */ enabled: boolean; highlight: boolean;
  /** M: selectable by the search list (op 16 clears) */ selectable: boolean;
  /** R: element group toggled by script 5231/5230 */ group: number;
  /** polygon (J: x,y pairs relative to the element), border colour d, fill colour j */ polygon: number[] | null; polyBorder: number; polyFill: number;
  /** variable range checks (op 9 / op 20): varbit, varp, min, max */
  range1: { varbit: number; varp: number; min: number; max: number } | null;
  range2: { varbit: number; varp: number; min: number; max: number } | null;
  actions: (string | null)[]; menuName: string | null;
  /** i (op 18): sprite of the arrow drawn at the view edge while the element is outside the view (cw.a), -1 none */ edgeSprite: number;
  /** polygon bounds (vc.C) */ pminX: number; pmaxX: number; pminY: number; pmaxY: number;
}

export function decodeElement(id: number, bytes: Uint8Array): MapElement {
  const r = new Bytes(bytes);
  const e: MapElement = { id, sprite: -1, sprite2: -1, text: null, textColour: 0, fontSize: 0, fill: 0, outline: 0, minimap: false, enabled: true, highlight: true, selectable: true, group: -1, polygon: null, polyBorder: 0, polyFill: 0, range1: null, range2: null, actions: [null, null, null, null, null], menuName: null, edgeSprite: -1, pminX: 2147483647, pmaxX: -2147483648, pminY: 2147483647, pmaxY: -2147483648 };
  for (;;) {
    const op = r.u8(); if (op === 0) break;
    if (op === 1) e.sprite = r.u16();
    else if (op === 2) e.sprite2 = r.u16();
    else if (op === 3) e.text = r.str();
    else if (op === 4) e.textColour = r.u24();
    else if (op === 5) r.u24();
    else if (op === 6) e.fontSize = r.u8();
    else if (op === 7) { const f = r.u8(); if ((f & 1) === 0) e.enabled = false; if ((f & 2) === 2) e.minimap = true; }
    else if (op === 8) e.highlight = r.u8() === 1;
    else if (op === 9) { const vb = r.u16(), vp = r.u16(); e.range1 = { varbit: vb === 0xffff ? -1 : vb, varp: vp === 0xffff ? -1 : vp, min: r.i32(), max: r.i32() }; }
    else if (op >= 10 && op <= 14) e.actions[op - 10] = r.str();
    else if (op === 15) {
      const n = r.u8(); e.polygon = []; for (let i = 0; i < n * 2; i++) e.polygon.push(r.i16());
      e.polyBorder = r.i32(); e.polyFill = r.i32();
      for (let i = 0; i < e.polygon.length; i += 2) { e.pminX = Math.min(e.pminX, e.polygon[i]); e.pmaxX = Math.max(e.pmaxX, e.polygon[i]); e.pminY = Math.min(e.pminY, e.polygon[i + 1]); e.pmaxY = Math.max(e.pmaxY, e.polygon[i + 1]); }
    }
    else if (op === 16) e.selectable = false;
    else if (op === 17) e.menuName = r.str();
    else if (op === 18) e.edgeSprite = r.u16();
    else if (op === 19) e.group = r.u16();
    else if (op === 20) { const vb = r.u16(), vp = r.u16(); e.range2 = { varbit: vb === 0xffff ? -1 : vb, varp: vp === 0xffff ? -1 : vp, min: r.i32(), max: r.i32() }; }
    else if (op === 21) e.fill = r.i32();
    else if (op === 22) e.outline = r.i32();
    else if (op === 249) { const n = r.u8(); for (let i = 0; i < n; i++) { const isStr = r.u8() === 1; r.u24(); if (isStr) r.str(); else r.i32(); } }
    else throw new Error(`map element ${id}: opcode ${op}`);
  }
  return e;
}
