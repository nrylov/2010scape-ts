/**
 * The world map of the 623 client (widget content types 1400 map view / 1401 overview): area loading with the original progress bar, the
 * zoom / pan state machine (rw.a per 20 ms cycle, client.java:1775 drag), map elements (icons, labels, polygons) and the script commands
 * 5200-5237. Tile drawing lives in map.ts, the data formats in format.ts.
 */
import { SceneData } from '../scene/region.ts';
import type { SceneCache } from '../scene/region.ts';
import { decodeOverlay, decodeUnderlay, type LocType, type Overlay, type Underlay } from '../scene/defs.ts';
import { MaterialTable } from '../scene/materials.ts';
import { AreaMap, Frame, abgr, type MapEnv, type MapSceneDef, type Placed, type SpriteSource, type View } from './map.ts';
import { Bytes, areaContains, decodeArea, decodeElement, decodeStaticElements, mapToWorld, worldToMap, type LayerTile, type MapArea, type MapElement } from './format.ts';

const ARCHIVE = 23, CONFIG = 2;
const nameHash = (s: string) => { let h = 0; for (const c of s.toLowerCase()) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; return h; };

export interface WorldMapHost extends SceneCache {
  varp(id: number): number;
  /** varbit definition (config group 14) */
  varbitDef(id: number): Promise<{ varp: number; lsb: number; msb: number }>;
  sprites(): SpriteSource;
  /** Local player world position (null when unknown) */
  player(): { x: number; y: number; plane: number } | null;
  invalidate(): void;
  members(): boolean;
  /** Sends the WorldMapClick packet (client op 57) */
  sendClick(packed: number): void;
  /** Runs a client script with int arguments (the map-element triggers, ot.a(hu, id, category)). */
  runScript?(id: number, ints: readonly number[]): void;
}

/** Client-script triggers of the map elements (hu codes): op1..op5 (ib.a), mouse enter / leave / repeat (rw.a). */
export const ELEMENT_TRIGGER = { op: [10, 11, 12, 13, 14], enter: 15, leave: 16, repeat: 17 } as const;
/** Menu action codes of element ops 1..5 (rw.a: L[0] 1002, L[1] 1008, L[2] 1012, L[3] 1010, L[4] 1004). */
export const ELEMENT_ACTIONS = [1002, 1008, 1012, 1010, 1004] as const;
/** One element's hover rectangles (class `on`): the icon box and the label box, screen pixels, inclusive. */
export interface ElementBox { e: { n: number; flag: boolean }; def: MapElement; ix0: number; ix1: number; iy0: number; iy1: number; lx0: number; lx1: number; ly0: number; ly1: number }
export const boxHit = (b: ElementBox, x: number, y: number) => (b.ix0 <= x && x <= b.ix1 && b.iy0 <= y && y <= b.iy1) || (b.lx0 <= x && x <= b.lx1 && b.ly0 <= y && y <= b.ly1);
/** vt.a: the script of a trigger: by element id, else by category (group), else the trigger's default; the group name hash is the key. */
export function triggerKeys(trigger: number, id: number, category: number): number[] {
  return [(trigger | (id << 10)) | 0, (((category + 65536) << 10) | trigger) | 0, (0x3fffc00 | trigger) | 0];
}

/** zoom percent -> rj.n value (gj.b) and back (ni.b) */
const ZOOM: [number, number][] = [[37, 3], [50, 4], [75, 6], [100, 8], [200, 16]];
const zoomValue = (pct: number) => ZOOM.find(z => z[0] === pct)?.[1] ?? 8;
const FONT_SIZES: number[][] = [[11, 12, 14, 17], [14, 17, 19, 22], [19, 22, 26, 30]];

interface Ff extends Placed { t: number; q: number; def?: MapElement; plane: number }

export class WorldMap {
  area: MapArea | null = null;
  /** lv.L: 0..99 loading, 100 ready */
  progress = 0;
  /** rj.n target / rj.o current zoom (px per tile = o / 2) */
  zoomTarget = 8; zoom = 8; private size = 4;
  /** uda.H / sj.a: map centre in map tiles relative to the area origin */
  cx = 0; cy = 0;
  private panX = -1; private panY = -1;
  private map: AreaMap | null = null;
  private areas = new Map<number, MapArea>();
  private areaList: MapArea[] = [];
  private defs = new Map<number, MapElement>();
  private placed: Ff[] = [];
  private gotoX = -1; private gotoY = -1; private gotoExact = false;
  private requested = -1;
  private loadToken = 0;
  private ready?: Promise<void>;
  private hiddenGroups = new Set<number>(); private hiddenKinds = new Set<number>();
  private flashId = -1; private flashGroup = -1; private flashCount = 0; private flashTimer = 0;
  private varbits = new Map<number, { varp: number; lsb: number; msb: number }>();
  private lastCycle = 0;
  private data: SceneData;
  /** view rectangle in map tiles, for the overview (ab.M, dd.P, bp.s, bda.o) */
  view = { w: 0, h: 0, left: 0, bottom: 0 };
  /** oo.b: the area that holds the player */
  currentArea(): MapArea | null { const p = this.host.player(); return p ? this.areaAt(p.x, p.y) : null; }
  /** `shot` caches the last rendered view */
  private buf: HTMLCanvasElement | null = null; private bufKey = '';
  private overview: HTMLCanvasElement | null = null; private overviewKey = '';
  /** drag state: ei.d 0 idle / 1 pressed / 2 dragging */
  private drag = { state: 0, sx: 0, sy: 0, px: 0, py: 0, cx: 0, cy: 0, moved: false, pending: false, w: 0, h: 0 };
  /** kda.j: hover rectangles of the elements drawn in the last paint (screen pixels) */
  boxes: ElementBox[] = [];
  /** kf.b (CS2 5228): every element hidden */
  private elementsOff = false;
  /** bga.b iteration state of CS2 5212 / 5213 */
  private iter = 0;
  /** fg.g origin: the map widget's top-left of the last paint, for the trigger mouse arguments */
  private origin = { x: 0, y: 0 };
  errors: string[] = [];

  constructor(private readonly host: WorldMapHost) {
    this.data = new SceneData(host, { varp: id => host.varp(id) });
  }

  // ---- data loading -----------------------------------------------------------------------------------------------

  private async tableGroups() {
    const t = await this.host.table(ARCHIVE);
    return t;
  }

  /** hw list (sh.a): all areas from the "details" group */
  async init(): Promise<void> {
    if (this.ready) return this.ready;
    return this.ready = (async () => {
      const t = await this.tableGroups();
      const groupByName = (n: string) => t.names.get(nameHash(n));
      const details = groupByName('details');
      if (details !== undefined) for (const [id, b] of await this.host.files(ARCHIVE, details)) { const a = decodeArea(id, b); this.areas.set(id, a); this.areaList.push(a); }
      const el = await this.host.files(CONFIG, 36);
      for (const [id, b] of el) { try { this.defs.set(id, decodeElement(id, b)); } catch (e) { this.errors.push(String(e)); } }
    })();
  }

  areaById(id: number) { return this.areas.get(id); }
  /** rj.b(x, y): the listed area holding a world tile */
  areaAt(x: number, y: number): MapArea | null { for (const a of this.areaList) if (a.shown && areaContains(a, x, y)) return a; return null; }
  areasAt(x: number, y: number): MapArea[] { return this.areaList.filter(a => a.shown && areaContains(a, x, y)); }

  /** rj.a(id): selects the area; loading restarts when it changes (fg.a resets lv.L = 0). */
  select(id: number, x = -1, y = -1, exact = false) {
    this.gotoX = x; this.gotoY = y; this.gotoExact = exact;
    if (this.requested === id && this.area) { this.positionCentre(); this.host.invalidate(); return; }
    this.requested = id;
    this.reset();
    void this.load(id);
  }

  /** fg.a: drop the loaded area (the interface closed or another area was requested) */
  reset() { this.loadToken++; this.map = null; this.area = null; this.progress = 0; this.placed = []; this.buf = null; this.overview = null; this.drag.state = 0; }
  close() { this.reset(); this.requested = -1; }

  private async load(id: number) {
    const token = this.loadToken;
    try {
      await this.init();
      const area = this.areas.get(id); if (!area) return;
      this.progress = 5;
      const t = await this.tableGroups();
      const gid = t.names.get(nameHash(area.code)); if (gid === undefined) throw new Error('no area group ' + area.code);
      const [areaFiles, under, over, mats] = await Promise.all([
        this.host.files(ARCHIVE, gid), this.host.files(CONFIG, 1), this.host.files(CONFIG, 4),
        this.host.files(26, 0).then(f => MaterialTable.decode(f.get(0)!)).catch(() => undefined),
      ]);
      if (token !== this.loadToken) return;
      this.progress = 10;
      const bytes = areaFiles.values().next().value as Uint8Array;
      const underlays = new Map<number, Underlay>(), overlays = new Map<number, Overlay>();
      for (const [i, b] of under) underlays.set(i, decodeUnderlay(b));
      for (const [i, b] of over) overlays.set(i, decodeOverlay(b));
      const env: MapEnv = { underlays, overlays, materials: mats, locs: new Map(), mapScenes: await this.mapScenes() };
      const { hue, light } = nextJitter();
      const map = await yieldThen(() => new AreaMap(area, bytes, env, hue, light));
      if (token !== this.loadToken) return;
      this.progress = 40;
      // loc definitions: raw (wall lines, map scenes) and resolved (map functions)
      const ids = [...map.locIds()], resolved = new Map<number, number>();
      for (let i = 0; i < ids.length; i += 256) {
        await Promise.all(ids.slice(i, i + 256).map(async id => {
          const raw = await this.data.locType(id); if (raw) env.locs.set(id, raw);
          let fn = raw?.mapFunction ?? -1;
          if (raw?.transforms) { const r = await this.data.resolveLoc(id); fn = r?.mapFunction ?? -1; }
          resolved.set(id, fn);
        }));
        if (token !== this.loadToken) return;
        this.progress = 40 + Math.min(40, Math.floor((i / ids.length) * 40));
      }
      // static elements ("<code>_staticelements"), then icons from locs
      const placed: Ff[] = [];
      const seGroup = t.names.get(nameHash(area.code + '_staticelements'));
      if (seGroup !== undefined) {
        const files = await this.host.files(ARCHIVE, seGroup);
        for (const e of decodeStaticElements(files.values(), this.host.members())) {
          const m = worldToMap(area, (e.coord >> 14) & 0x3fff, e.coord >>> 28, e.coord & 0x3fff);
          if (m) placed.push({ n: e.id, x: m.x - map.originX, y: m.y - map.originY, flag: false, t: 0, q: 0, plane: e.coord >>> 28 });
        }
      }
      const tl = map.tiles;
      for (let y = 0; y < tl.height; y++) for (let x = 0; x < tl.width; x++) {
        const v = tl.loc[x + y * tl.width]; if (!v) continue;
        if (v === 0xffff) { const m = tl.multi.get((x << 16) | y); if (m) for (const id of m.locs) { const fn = resolved.get(id) ?? -1; if (fn !== -1) placed.push({ n: fn, x, y, flag: false, t: 0, q: 0, plane: 0 }); } }
        else { const fn = resolved.get(v - 1) ?? -1; if (fn !== -1) placed.push({ n: fn, x, y, flag: false, t: 0, q: 0, plane: 0 }); }
      }
      const lx = map.originX >> 6, ly = map.originY >> 6;
      tl.layers.forEach(layer => layer.forEach((col, a) => col.forEach((list, b) => { if (list) for (const t2 of list) if (t2.locs) for (const id of t2.locs) { const fn = resolved.get(id) ?? -1; if (fn !== -1) placed.push({ n: fn, x: (a + lx) * 64 + t2.x - map.originX, y: (b + ly) * 64 + t2.y - map.originY, flag: false, t: 0, q: 0, plane: 0 }); } })));
      // varbit definitions of the element range checks
      const need = new Set<number>(); for (const p of placed) { const d = this.defs.get(p.n); for (const r of [d?.range1, d?.range2]) if (r && r.varp === -1 && r.varbit !== -1) need.add(r.varbit); }
      await Promise.all([...need].map(async v => { try { this.varbits.set(v, await this.host.varbitDef(v)); } catch { /* unknown varbit: treated as 0 */ } }));
      if (token !== this.loadToken) return;
      this.attachEnv(env);
      this.map = map; this.area = area; this.placed = placed; this.progress = 100;
      this.setZoomPercent(area.zoom || 100);
      this.zoom = this.zoomTarget; this.size = this.zoom >> 1;
      this.positionCentre();
      this.host.invalidate();
    } catch (e) { this.errors.push(String((e as Error).stack ?? e)); console.warn('[worldmap]', e); }
  }

  private mapScenesP?: Promise<Map<number, MapSceneDef>>;
  private mapScenes(): Promise<Map<number, MapSceneDef>> {
    return this.mapScenesP ??= (async () => {
      const m = new Map<number, MapSceneDef>();
      for (const [id, b] of await this.host.files(CONFIG, 34)) {
        const d: MapSceneDef = { sprite: -1, colour: 0, scaled: false };
        const r = new Bytes(b);
        for (;;) { const op = r.u8(); if (op === 0) break; if (op === 1) d.sprite = r.u16(); else if (op === 2) d.colour = r.u24(); else if (op === 3) d.scaled = true; else if (op === 4) d.sprite = -1; }
        m.set(id, d);
      }
      return m;
    })();
  }

  /** sr.a state 10: initial centre (player, else the requested coordinate, else the area's own centre) */
  private positionCentre() {
    const a = this.area, m = this.map; if (!a || !m) return;
    const clamp = () => { this.cx = Math.max(0, Math.min(m.width, this.cx)); this.cy = Math.max(0, Math.min(m.height, this.cy)); };
    this.panX = this.panY = -1;
    if (this.gotoX !== -1 && this.gotoY !== -1) {
      const p = worldMapDirect(a, this.gotoX, this.gotoY);
      if (p) { this.cx = p.x - m.originX; this.cy = p.y - m.originY; clamp(); this.gotoX = this.gotoY = -1; return; }
    }
    const pl = this.host.player();
    const mp = pl ? worldToMap(a, pl.x, pl.plane, pl.y) : null;
    if (mp) { this.cx = mp.x - m.originX; this.cy = mp.y - m.originY; if (this.cx >= 0 && this.cx < m.width && this.cy >= 0 && this.cy < m.height) { clamp(); return; } }
    const c = worldMapDirect(a, (a.centre >> 14) & 0x3fff, a.centre & 0x3fff);
    if (c) { this.cx = c.x - m.originX; this.cy = c.y - m.originY; }
    clamp();
  }

  // ---- zoom / pan -------------------------------------------------------------------------------------------------

  setZoomPercent(pct: number) { this.zoomTarget = zoomValue(pct); this.panX = this.panY = -1; }
  get zoomPercent() { return ZOOM.find(z => z[1] === this.zoomTarget)?.[0] ?? 200; }
  panTo(mapX: number, mapY: number) { if (!this.map) return; this.panX = mapX - this.map.originX; this.panY = mapY - this.map.originY; }

  /** One 20 ms client cycle of rw.a: zoom easing and the eased pan towards a script-set target. */
  private cycle() {
    if (this.zoom < this.zoomTarget) { this.zoom = Math.min(this.zoomTarget, this.zoom + this.zoom / 30); this.clampCentre(); this.size = Math.trunc(this.zoom) >> 1; }
    else if (this.zoom > this.zoomTarget) { this.zoom = Math.max(this.zoomTarget, this.zoom - this.zoom / 30); this.clampCentre(); this.size = Math.trunc(this.zoom) >> 1; }
    if (this.panX !== -1 && this.panY !== -1) {
      let dx = this.panX - this.cx; if (dx < -2 || dx > 2) dx = Math.trunc(dx / 8);
      let dy = this.panY - this.cy; if (dy < -2 || dy > 2) dy = Math.trunc(dy / 8);
      this.cx += dx; this.cy += dy;
      if (dx === 0 && dy === 0) this.panX = this.panY = -1;
      this.clampCentre();
    }
    this.dragCycle();
    if (this.flashCount > 0 && --this.flashTimer === 0) { this.flashTimer = 100; this.flashCount--; }
  }
  private clampCentre() {
    const m = this.map; if (!m) return;
    if (this.cx < 0) { this.cx = 0; this.panX = this.panY = -1; }
    if (this.cx > m.width) { this.cx = m.width; this.panX = this.panY = -1; }
    if (this.cy < 0) { this.cy = 0; this.panX = this.panY = -1; }
    if (this.cy > m.height) { this.cy = m.height; this.panX = this.panY = -1; }
  }
  get animating() { return this.progress < 100 || this.zoom !== this.zoomTarget || this.panX !== -1 || this.flashCount > 0 || this.drag.state === 2; }

  // ---- pointer ------------------------------------------------------------------------------------------------------

  /** World coordinate of a pointer position inside the map rectangle (client.java:1781). */
  private pointerTile(px: number, py: number, w: number, h: number): { x: number; y: number } | null {
    const m = this.map, a = this.area; if (!m || !a) return null;
    const dx = Math.trunc(((px - w / 2) * 2) / this.zoom), dy = Math.trunc(-(((py - h / 2) * 2) / this.zoom));
    const t = mapToWorld(a, this.cx + dx + m.originX, this.cy + dy + m.originY);
    return t ? { x: t.x, y: t.y } : null;
  }
  /** A press is acted on by the next 20 ms cycle, at the pointer position of that cycle (client.java:1775 reads the live mouse). */
  pointerDown(px: number, py: number, w: number, h: number) {
    if (this.progress < 100 || !this.map || !this.area) return;
    this.drag = { state: 1, sx: px, sy: py, px, py, cx: this.cx, cy: this.cy, moved: false, pending: true, w, h };
    this.host.invalidate();
  }
  private pressCycle() {
    const d = this.drag, m = this.map, a = this.area; d.pending = false;
    if (!m || !a) return;
    d.sx = d.px; d.sy = d.py; d.cx = this.cx; d.cy = this.cy;
    const dx = Math.trunc(((d.px - d.w / 2) * 2) / this.zoom), dy = Math.trunc(-(((d.py - d.h / 2) * 2) / this.zoom));
    const t = mapToWorld(a, this.cx + dx + m.originX, this.cy + dy + m.originY);
    if (t) this.host.sendClick((t.plane << 28) | (t.x << 14) | t.y);
  }
  /** The client samples the held pointer once per 20 ms cycle (client.java:1795): moves only record the position, `cycle()` pans. */
  pointerMove(px: number, py: number) { const d = this.drag; if (d.state === 0) return; d.px = px; d.py = py; this.host.invalidate(); }
  private dragCycle() {
    const d = this.drag; if (d.state === 0) return;
    if (d.pending) this.pressCycle();
    if (d.state === 1 && (d.px !== d.sx || d.py !== d.sy)) { d.state = 2; d.cx = this.cx; d.cy = this.cy; }
    if (d.state === 2) {
      d.moved = true; this.panX = this.panY = -1;
      this.cx = d.cx + Math.trunc(((d.sx - d.px) * 2) / this.zoomTarget);
      this.cy = d.cy - Math.trunc(((d.sy - d.py) * 2) / this.zoomTarget);
      this.clampCentre();
    }
  }
  /** Ends a press; true when it was a drag (ei.d reached 2), i.e. the deferred click must not run. A press released before its first
   *  cycle still reports its tile (WorldMapClick, the server's double-click marker). */
  pointerUp(): boolean {
    const d = this.drag; if (d.state === 0) return false;
    const dragged = d.state === 2 || d.moved || d.px !== d.sx || d.py !== d.sy;
    if (d.pending) { const px = d.px, py = d.py; d.px = d.sx; d.py = d.sy; this.pressCycle(); d.px = px; d.py = py; }
    d.state = 0; return dragged;
  }
  /** Clicks/drags on the overview (dfa.a): the view centre jumps to the clicked fraction of the area. */
  overviewClick(px: number, py: number, w: number, h: number) {
    const m = this.map; if (!m) return;
    const f = m.height / m.width; let ow = w, oh = h;
    if (f >= 1) ow = Math.trunc(h / f); else oh = Math.trunc(w * f);
    px -= Math.trunc((w - ow) / 2); py -= Math.trunc((h - oh) / 2);
    this.panX = this.panY = -1;
    this.cy = m.height - Math.trunc((m.height * py) / oh); this.cx = Math.trunc((px * m.width) / ow);
    this.clampCentre(); this.host.invalidate();
  }

  // ---- script commands ------------------------------------------------------------------------------------------------

  /** Value of an element's range check variable. */
  private varValue(varp: number, varbit: number): number {
    if (varp !== -1) return this.host.varp(varp);
    const d = this.varbits.get(varbit); if (!d) return 0;
    const bits = d.msb - d.lsb + 1;
    return (this.host.varp(d.varp) >>> d.lsb) & (bits === 32 ? -1 : (1 << bits) - 1);
  }
  private rangeOk(d: MapElement): boolean {
    const a = d.range1;
    if (a) { if (a.varp === -1 && a.varbit === -1) { /* unconditional (vc.a returns true before range 2) */ return true; } const v = this.varValue(a.varp, a.varbit); if (v < a.min || v > a.max) return false; }
    const b = d.range2;
    if (b) { if (b.varp === -1 && b.varbit === -1) return true; const v = this.varValue(b.varp, b.varbit); return v >= b.min && v <= b.max; }
    return true;
  }
  private shown(d: MapElement | undefined): d is MapElement {
    return !!d && d.enabled && this.rangeOk(d) && !this.hiddenKinds.has(d.id) && !this.hiddenGroups.has(d.group);
  }

  /** CS2 queries / requests of ot.java 5200-5237; undefined = not a world-map command. */
  query(op: number, args: readonly (number | string)[]): readonly (number | string)[] | undefined {
    const a = this.area, m = this.map, n = (i: number) => args[i] as number;
    switch (op) {
      case 5201: return [this.zoomPercent];
      case 5206: { const ar = this.areaAt((n(0) >> 14) & 0x3fff, n(0) & 0x3fff); return [ar ? ar.id : -1]; }
      case 5207: { const ar = this.areas.get(n(0)); return [ar?.name ?? '']; }
      case 5208: return [this.view.w, this.view.h];
      case 5209: return m ? [this.cx + m.originX, this.cy + m.originY] : [0, 0];
      case 5210: { const ar = this.areas.get(n(0)); return ar ? [(ar.centre >> 14) & 0x3fff, ar.centre & 0x3fff] : [0, 0]; }
      case 5211: { const ar = this.areas.get(n(0)); return ar ? [ar.maxX - ar.minX, ar.maxY - ar.minY] : [0, 0]; }
      case 5215: { const ar = this.areasAt((n(0) >> 14) & 0x3fff, n(0) & 0x3fff); return [ar.some(x => x.id === n(1)) ? 1 : 0]; }
      case 5218: { const ar = this.areas.get(n(0)); return [ar ? ar.zoom : -1]; }
      case 5220: return [this.progress === 100 ? 1 : 0];
      case 5222: { const c = this.currentArea(), t = c && m ? mapToWorld(c, this.cx + m.originX, this.cy + m.originY) : null; return t ? [t.x, t.y] : [-1, -1]; }
      case 5224: { const c = this.currentArea(); if (!c) return [-1, -1]; const t = worldToMap(c, (n(0) >> 14) & 0x3fff, (n(0) >>> 28) & 3, n(0) & 0x3fff); return t ? [t.x, t.y] : [-1, -1]; }
      case 5225: { const c = this.currentArea(); if (!c) return [-1, -1]; const t = mapToWorld(c, (n(0) >> 14) & 0x3fff, n(0) & 0x3fff); return t ? [t.x, t.y] : [-1, -1]; }
      case 5212: this.iter = 0; return this.nextElement();
      case 5213: return this.nextElement();
      case 5229: return [this.elementsOff ? 1 : 0];
      case 5232: return [this.hiddenGroups.has(n(0)) ? 1 : 0];
      case 5234: return [this.hiddenKinds.has(n(0)) ? 1 : 0];
      case 5235: return [a ? a.id : -1];
      case 5236: { const ar = this.areas.get(n(0)); if (!ar) return [-1]; return [ar.id]; }
    }
    return undefined;
  }
  /** le.a / eq.a: the next selectable element (M) whose variable ranges pass: [id, plane << 28 | x << 14 | y] or [-1, -1]. */
  private nextElement(): [number, number] {
    const m = this.map; if (!m) return [-1, -1];
    while (this.iter < this.placed.length) {
      const e = this.placed[this.iter++], d = this.defs.get(e.n);
      if (d && d.selectable && this.rangeOk(d)) return [e.n, (e.plane << 28) | ((e.x + m.originX) << 14) | (e.y + m.originY)];
    }
    return [-1, -1];
  }
  request(op: number, args: readonly (number | string)[]): boolean {
    const n = (i: number) => args[i] as number;
    switch (op) {
      case 5200: this.setZoomPercent(n(0)); this.host.invalidate(); return true;
      case 5205: this.select(n(0)); return true;
      case 5223: this.select(n(0), (n(1) >> 14) & 0x3fff, n(1) & 0x3fff); return true;
      case 5227: this.select(n(0), (n(1) >> 14) & 0x3fff, n(1) & 0x3fff, true); return true;
      case 5214: { const c = this.currentArea(), t = c ? worldToMap(c, (n(0) >> 14) & 0x3fff, (n(0) >>> 28) & 3, n(0) & 0x3fff) : null; if (t) this.panTo(t.x, t.y); return true; }
      case 5221: this.panTo((n(0) >> 14) & 0x3fff, n(0) & 0x3fff); return true;
      case 5226: this.flashId = n(0); this.flashGroup = -1; this.flashCount = 3; this.flashTimer = 100; return true;
      case 5230: this.flashGroup = n(0); this.flashId = -1; this.flashCount = 3; this.flashTimer = 100; return true;
      case 5228: this.elementsOff = n(0) === 1; this.host.invalidate(); return true;
      case 5231: if (n(1) === 1) this.hiddenGroups.add(n(0)); else this.hiddenGroups.delete(n(0)); return true;
      case 5233: if (n(1) === 1) this.hiddenKinds.add(n(0)); else this.hiddenKinds.delete(n(0)); return true;
      case 5237: return true;
    }
    return false;
  }

  // ---- drawing ------------------------------------------------------------------------------------------------------

  /** One scratch canvas per flush stage: WebKit records canvas-to-canvas draws lazily, so a scratch reused for the next stage would show its newest pixels in every earlier draw. */
  private scratch: HTMLCanvasElement[] = [];

  private flush(into: CanvasRenderingContext2D, f: Frame, stage = 0) {
    const s = this.scratch[stage] ??= document.createElement('canvas'); if (s.width !== f.w || s.height !== f.h) { s.width = f.w; s.height = f.h; }
    const c = s.getContext('2d')!; const img = new ImageData(new Uint8ClampedArray(f.data.buffer as ArrayBuffer, f.data.byteOffset, f.data.byteLength), f.w, f.h);
    c.putImageData(img, 0, 0); into.drawImage(s, 0, 0);
  }

  /** Runs the cycles elapsed since the last paint (20 ms each). */
  /** Driven by the 20 ms input timer, not by painting, and followed there by the interface timers: the scripts that place widgets on
   *  the map (the "You are here" marker) then read the same centre and zoom as the next frame draws. */
  step(now = performance.now()) {
    if (!this.map) return;
    const before = `${this.cx},${this.cy},${this.zoom}`;
    const c = Math.floor(now / 20);
    if (!this.lastCycle) this.lastCycle = c;
    let n = Math.min(10, c - this.lastCycle); this.lastCycle = c;
    while (n-- > 0) this.cycle();
    if (before !== `${this.cx},${this.cy},${this.zoom}`) this.host.invalidate();
  }

  /** or.a: paints the map view into the widget rectangle (x, y, w, h of `ctx`). */
  paint(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, ui: WorldMapUi) {
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.fillStyle = '#000'; ctx.fillRect(x, y, w, h);
    const m = this.map, a = this.area;
    if (!m || !a || this.progress < 100) {
      const cx = x + (w >> 1), by = y + (h >> 1) - 38;
      ctx.strokeStyle = '#8c1111'; ctx.lineWidth = 1; ctx.strokeRect(cx - 152 + 0.5, by + 0.5, 303, 33);
      ctx.fillStyle = '#8c1111'; ctx.fillRect(cx - 150, by + 2, Math.min(300, this.progress * 3), 30);
      ui.text(496, 'Loading...', cx, by + 20, 0xffffff, true);
      ctx.restore(); return;
    }
    const o = this.zoom, I = this.cx - Math.trunc(w / o), P = this.cx + Math.trunc(w / o), B = this.cy - Math.trunc(h / o), U = this.cy + Math.trunc(h / o);
    this.view = { w: Math.trunc((w * 2) / o), h: Math.trunc((h * 2) / o), left: this.cx - Math.trunc(w / o), bottom: this.cy - Math.trunc(h / o) };
    const v: View = { I, u: U, P, B, w: 0, K: 0, F: w, M: h + 1 };
    const buf = this.ensureBuf(w, h + 1), bc = buf.getContext('2d')!;
    bc.clearRect(0, 0, w, h + 1);
    const frame = new Frame(w, h + 1);
    frame.clear(0xff000000);
    m.render(frame, v, this.size, a.background);
    this.flush(bc, frame);
    this.drawMapScenes(bc, m, v, ui, false);
    // upper layers
    const sx = Math.trunc(((v.F - v.w) * 65536) / (v.P - v.I)), sy = Math.trunc(((v.M - v.K) * 65536) / (v.u - v.B));
    void sx; void sy;
    for (let layer = 0; layer < 3; layer++) {
      const lf = new Frame(w, h + 1); let any = false; const sprites: { t: LayerTile; x: number; y: number; w: number; h: number }[] = [];
      m.forLayerTiles(v, (l, t, px, py, pw, ph) => { if (l !== layer || pw <= 0 || ph <= 0) return; any = true; m.drawLayerTile(lf, t, px, py, pw, ph, this.size); if (t.locs) sprites.push({ t, x: px, y: py, w: pw, h: ph }); });
      if (!any) continue;
      this.flush(bc, lf, 1 + layer);
      for (const s of sprites) this.drawSceneSprites(bc, s.t.locs!, s.t.rots!, s.x, s.y, s.w, s.h, ui);
    }
    ctx.drawImage(buf, 0, 0, w, h + 1, x, y, w, h + 1);
    this.drawElements(ctx, x, y, w, h, v, ui);
    this.drawRoute(ctx, x, y, v);
    ctx.restore();
  }

  private ensureBuf(w: number, h: number) { if (!this.buf || this.buf.width !== w || this.buf.height !== h) { this.buf = document.createElement('canvas'); this.buf.width = w; this.buf.height = h; } return this.buf; }

  /** map-scene sprites of the base layer tiles in the window (rj.b second loop) */
  private drawMapScenes(c: CanvasRenderingContext2D, m: AreaMap, v: View, ui: WorldMapUi, _layers: boolean) {
    void _layers;
    const sx = Math.trunc(((v.F - v.w) * 65536) / (v.P - v.I)), sy = Math.trunc(((v.M - v.K) * 65536) / (v.u - v.B));
    const t = m.tiles, nx = v.P - v.I + (v.P < t.width ? 1 : 0), ny = v.u - v.B + (v.u < t.height ? 1 : 0);
    for (let i = -16; i < nx + 16; i++) {
      const px1 = ((sx * (i + 1)) >> 16) + v.w, px0 = ((sx * i) >> 16) + v.w, pw = px1 - px0, tx = v.I + i;
      if (pw <= 0 || tx < 0 || tx >= t.width) continue;
      for (let j = -16; j < ny + 16; j++) {
        const py1 = v.M - ((sy * j) >> 16), py0 = v.M - ((sy * (j + 1)) >> 16), ph = py1 - py0, ty = j + v.B;
        if (ph <= 0 || ty < 0 || ty >= t.height) continue;
        const loc = t.loc[tx + ty * t.width]; if (!loc) continue;
        if (loc === 0xffff) { const mm = t.multi.get((tx << 16) | ty); if (mm) this.drawSceneSprites(c, mm.locs, mm.rots, px0, py0, pw, ph, ui); }
        else this.drawSceneSprites(c, [loc - 1], [t.locRot[tx + ty * t.width]], px0, py0, pw, ph, ui);
      }
    }
  }

  /** rj.a(r, x, y, w, h, locs, rotations): map-scene sprites standing on a tile */
  private drawSceneSprites(c: CanvasRenderingContext2D, locs: ArrayLike<number>, rots: ArrayLike<number>, x: number, y: number, w: number, h: number, ui: WorldMapUi) {
    const sprites = ui.sprites();
    for (let i = 0; i < locs.length; i++) {
      const lt = this.envLocs?.get(locs[i]);
      if (!lt || lt.mapScene === -1) continue;
      const def = this.sceneDefs?.get(lt.mapScene); if (!def || def.sprite < 0) continue;
      const s = sprites.get(def.sprite), f = s?.sheet.frames[0], fc = s?.frames[0]; if (!s || !f || !fc) continue;
      const rot = lt.mapSceneRotates ? (rots[i] >> 6) & 3 : 0, odd = rot & 1;
      let dw = Math.trunc((w * s.sheet.width) / 4), dh = Math.trunc((h * s.sheet.height) / 4);
      if (def.scaled) { let a = lt.sizeX, b = lt.sizeY; if (((rots[i] >> 6) & 1) === 1) { const t = a; a = b; b = t; } dw = a * w; dh = b * h; }
      if (dw === 0 || dh === 0) continue;
      const bw = odd ? dh : dw, bh = odd ? dw : dh;
      c.save(); c.imageSmoothingEnabled = def.scaled;
      // the sprite's box stands on the tile: left edge at x, bottom edge at the tile bottom
      const left = x, top = y - bh + h;
      c.translate(left + bw / 2, top + bh / 2); c.rotate((rot * Math.PI) / 2);
      const mx = (odd ? dh : dw) / s.sheet.width, my = (odd ? dw : dh) / s.sheet.height;
      let img: CanvasImageSource = fc;
      if (def.colour) img = ui.tint(fc, def.colour);
      c.drawImage(img, -(odd ? dh : dw) / 2 + f.offsetX * mx, -(odd ? dw : dh) / 2 + f.offsetY * my, fc.width * mx, fc.height * my);
      c.restore();
    }
  }
  envLocs?: Map<number, LocType>; sceneDefs?: Map<number, MapSceneDef>;

  /** A plugin route (shortest-path plugin; not an original map element), world tiles. Drawn as a line over the elements. */
  route?: () => { plane: number; tiles: readonly { x: number; y: number }[]; destination: { x: number; y: number } } | undefined;
  private drawRoute(ctx: CanvasRenderingContext2D, x: number, y: number, v: View) {
    const r = this.route?.(), a = this.area, m = this.map; if (!r || !a || !m || r.tiles.length < 2) return;
    const sx = Math.trunc(((v.F - v.w) * 65536) / (v.P - v.I)), sy = Math.trunc(((v.M - v.K) * 65536) / (v.u - v.B));
    const at = (t: { x: number; y: number }) => { const q = worldToMap(a, t.x, r.plane, t.y); return q ? [x + v.w + ((sx * (q.x - m.originX - v.I)) >> 16) + (sx >> 17), y + v.M - ((sy * (q.y - m.originY - v.B)) >> 16) - (sy >> 17)] : undefined; };
    ctx.save(); ctx.beginPath(); let open = false;
    for (const t of r.tiles) { const p = at(t); if (!p) { open = false; continue; } if (open) ctx.lineTo(p[0], p[1]); else { ctx.moveTo(p[0], p[1]); open = true; } }
    ctx.strokeStyle = 'rgba(0,255,255,0.9)'; ctx.lineWidth = Math.max(2, Math.min(4, this.zoom / 4)); ctx.stroke();
    const d = at(r.destination); if (d) { ctx.fillStyle = '#0ff'; ctx.fillRect(d[0] - 3, d[1] - 3, 7, 7); }
    ctx.restore();
  }

  /** ag.a / cw.a / gea.a: icons, labels, polygon areas and the flash markers. */
  private drawElements(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, v: View, ui: WorldMapUi) {
    const m = this.map!; const sx = Math.trunc(((v.F - v.w) * 65536) / (v.P - v.I)), sy = Math.trunc(((v.M - v.K) * 65536) / (v.u - v.B));
    const o = this.zoom, sprites = ui.sprites();
    this.boxes = []; this.origin = { x, y };
    if (this.elementsOff) return; // bm.a: kf.b skips the elements (and their hover boxes)
    const fontIdx = (size: number) => { if (o === 3) return 0; if (o === 4) return 1; if (o === 6) return 2; if (o >= 8) return 3; return -1; };
    for (const e of this.placed) {
      const d = this.defs.get(e.n); if (!this.shown(d)) continue;
      e.def = d; e.t = x + v.w + ((sx * (e.x - v.I)) >> 16); e.q = y + v.M - ((sy * (e.y - v.B)) >> 16);
      const lt = e.t - x, lq = e.q - y;
      // polygon area
      if (d.polygon) {
        const pts: number[] = [];
        for (let i = 0; i < d.polygon.length; i += 2) { pts.push(x + v.w + (((v.F - v.w) * (e.x + d.polygon[i] - v.I)) / (v.P - v.I)), y + v.M - (((v.M - v.K) * (e.y + d.polygon[i + 1] - v.B)) / (v.u - v.B))); }
        ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath();
        if (d.polyFill) { ctx.fillStyle = argbCss(d.polyFill); ctx.fill(); }
        if (d.polyBorder) { ctx.strokeStyle = argbCss(d.polyBorder); ctx.lineWidth = 1; ctx.stroke(); }
      }
      const box: ElementBox = { e, def: d, ix0: MAXI, ix1: MINI, iy0: MAXI, iy1: MINI, lx0: MAXI, lx1: MINI, ly0: MAXI, ly1: MINI };
      let sp = d.sprite !== -1 && d.sprite !== 0xffff ? sprites.get(d.sprite) : undefined;
      if (e.flag && d.sprite2 !== -1) sp = sprites.get(d.sprite2) ?? sp;
      if (lt < -200 || lt > w + 200 || lq < -100 || lq > h + 100) continue;
      let top = e.q;
      if (sp) {
        const sw = sp.sheet.width, sh = sp.sheet.height, f = sp.sheet.frames[0], fc = sp.frames[0];
        if (f && fc) ctx.drawImage(fc, e.t - (sw >> 1) + f.offsetX, e.q - (sh >> 1) + f.offsetY);
        // flash ring
        if (this.flashCount > 0 && (e.n === this.flashId || (this.flashGroup !== -1 && d.group === this.flashGroup))) {
          const alpha = (this.flashTimer > 50 ? (100 - this.flashTimer) * 2 : this.flashTimer * 2) / 255;
          ctx.strokeStyle = `rgba(255,255,0,${Math.max(0.05, alpha * 2).toFixed(2)})`; ctx.lineWidth = 1;
          for (const r of [7, 5, 3, 1, 0]) { ctx.beginPath(); ctx.arc(e.t, e.q, (sw >> 1) + r, 0, Math.PI * 2); ctx.stroke(); }
        }
        top = e.q - (sh >> 1);
        // ag.a: n9/n10/n11/n12 = t -/+ (w + 1) / 2, q -/+ (h + 1) / 2
        box.ix0 = e.t - ((sw + 1) >> 1); box.ix1 = e.t + ((sw + 1) >> 1); box.iy0 = e.q - ((sh + 1) >> 1); box.iy1 = e.q + ((sh + 1) >> 1);
        if (!d.text) { this.boxes.push(box); continue; }
      }
      if (d.text) {
        const fi = fontIdx(d.fontSize); if (fi < 0) continue;
        const size = FONT_SIZES[Math.min(2, d.fontSize)][fi];
        const lines = d.text.split('<br>');
        const lineH = ui.lineHeight(size);
        const blockH = lineH * lines.length;
        let ty = sp ? top - blockH : e.q - Math.trunc((ui.ascent(size) * lines.length) / 2);
        let maxW = 0; for (const l of lines) maxW = Math.max(maxW, ui.textWidth(size, l));
        const t0 = ty;
        if (d.fill) { ctx.fillStyle = argbCss(d.fill); ctx.fillRect(e.t - (maxW >> 1) - 5, ty + 2, maxW + 10, blockH - 1); }
        if (d.outline) { ctx.strokeStyle = argbCss(d.outline); ctx.lineWidth = 1; ctx.strokeRect(e.t - (maxW >> 1) - 5 + 0.5, ty + 2 + 0.5, maxW + 9, blockH - 2); }
        for (const l of lines) { ui.mapText(size, l, e.t, ty, d.textColour, true); ty += lineH; }
        box.lx0 = e.t - (maxW >> 1); box.lx1 = e.t + (maxW >> 1); box.ly0 = t0; box.ly1 = t0 + blockH;
      }
      if (d.sprite !== -1 || d.text) this.boxes.push(box);
    }
  }

  // ---- element hover and menu (rw.a, ib.a) -------------------------------------------------------------------------------

  /** Element entries under the pointer (rw.a:61-79): op5..op1, i.e. op1 ends up topmost. `key` = element id, `s` = category. */
  elementEntries(x: number, y: number): { option: string; target: string; action: number; key: number; s: number }[] {
    const out: { option: string; target: string; action: number; key: number; s: number }[] = [];
    if (this.progress < 100) return out;
    for (const b of this.boxes) {
      if (!boxHit(b, x, y)) continue;
      for (let i = 4; i >= 0; i--) { const op = b.def.actions[i]; if (op != null) out.push({ option: op, target: b.def.menuName ?? '', action: ELEMENT_ACTIONS[i], key: b.e.n, s: b.def.group }); }
    }
    return out;
  }
  /** ib.a: an element op ran (action 1002/1008/1012/1010/1004): its client script, no packet. */
  elementOp(action: number, id: number, category: number) {
    const i = ELEMENT_ACTIONS.indexOf(action as (typeof ELEMENT_ACTIONS)[number]); if (i < 0) return;
    void this.trigger(ELEMENT_TRIGGER.op[i], id, category, false);
  }
  /** One cycle of rw.a:53-89 with the pointer over the map (ts.s): leave / enter / repeat triggers; `k` selects the highlight sprite. */
  hoverCycle(x: number, y: number) {
    if (this.progress < 100) return;
    for (const b of this.boxes) {
      const e = b.e;
      if (!boxHit(b, x, y)) { if (e.flag) { e.flag = false; void this.trigger(ELEMENT_TRIGGER.leave, e.n, b.def.group, true); this.host.invalidate(); } continue; }
      if (!e.flag) { e.flag = true; void this.trigger(ELEMENT_TRIGGER.enter, e.n, b.def.group, true); this.host.invalidate(); }
      void this.trigger(ELEMENT_TRIGGER.repeat, e.n, b.def.group, true);
    }
  }
  /** ot.a(hu, id, category): hover triggers get the pointer relative to the map component as the first two ints. */
  private async trigger(trigger: number, id: number, category: number, mouse: boolean) {
    if (!this.host.runScript) return;
    const t = await this.host.table(12);
    let group: number | undefined;
    for (const k of triggerKeys(trigger, id, category)) { group = t.names.get(k); if (group !== undefined) break; }
    if (group === undefined) return;
    const { x, y } = this.lastPointer;
    this.host.runScript(group, mouse ? [x - this.origin.x, y - this.origin.y] : []);
  }
  private lastPointer = { x: 0, y: 0 };
  /** Records the pointer for the trigger arguments (gq.S position at the time of the cycle). */
  pointerAt(x: number, y: number) { this.lastPointer = { x, y }; }

  // ---- overview (content type 1401) ---------------------------------------------------------------------------------------

  paintOverview(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, ui: WorldMapUi) {
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.fillStyle = '#000'; ctx.fillRect(x, y, w, h);
    const m = this.map, a = this.area;
    if (!m || !a || this.progress < 100) { ctx.restore(); return; }
    const f = m.height / m.width; let ow = w, oh = h;
    if (f >= 1) ow = Math.trunc(h / f); else oh = Math.trunc(w * f);
    const ox = x + Math.trunc((w - ow) / 2), oy = y + Math.trunc((h - oh) / 2);
    const key = `${ow}x${oh}:${a.id}`;
    if (this.overviewKey !== key || !this.overview) {
      const frame = new Frame(ow, oh + 1); frame.clear(0xff000000);
      // the whole area at the overview size (rj.a(L, z + O, H + L, O, ..))
      m.render(frame, { I: 0, u: m.height, P: m.width, B: 0, w: 0, K: 0, F: ow, M: oh + 1 }, Math.max(1, Math.trunc(ow / m.width)), a.background);
      const c = document.createElement('canvas'); c.width = ow; c.height = oh + 1; this.flush(c.getContext('2d')!, frame, 4);
      this.overview = c; this.overviewKey = key;
    }
    ctx.drawImage(this.overview, 0, 0, ow, oh, ox, oy, ow, oh);
    const rw = Math.trunc((this.view.w * ow) / m.width), rh = Math.trunc((this.view.h * oh) / m.height);
    const rx = ox + Math.trunc((ow * this.view.left) / m.width), ry = oy + oh - rh - Math.trunc((oh * this.view.bottom) / m.height);
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
    void ui;
    ctx.restore();
  }

  /** Sets the loc/mapscene tables used by sprite drawing (after a load). */
  attachEnv(env: MapEnv) { this.envLocs = env.locs; this.sceneDefs = env.mapScenes; }
}

/** Bridge to the painter's sprite and text services. */
export interface WorldMapUi {
  sprites(): SpriteSource;
  tint(img: HTMLCanvasElement, rgb: number): HTMLCanvasElement;
  /** interface font text, centred horizontally at x with the baseline-ish y */
  text(font: number, s: string, x: number, y: number, rgb: number, centred: boolean): void;
  /** Helvetica-bold map label (kb): top y, centred at x, black 1px shadow */
  mapText(size: number, s: string, x: number, y: number, rgb: number, shadow: boolean): void;
  textWidth(size: number, s: string): number;
  lineHeight(size: number): number;
  ascent(size: number): number;
}

/** hw.D: world -> map tile ignoring the plane (first rectangle whose world range holds the tile). */
function worldMapDirect(a: MapArea, x: number, y: number): { x: number; y: number } | null {
  for (const q of a.rects) if (x >= q.sx0 && x <= q.sx1 && y >= q.sy0 && y <= q.sy1) return { x: x + q.dx0 - q.sx0, y: y + q.dy0 - q.sy0 };
  return null;
}
const MAXI = 2147483647, MINI = -2147483648;
const argbCss = (c: number) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${(((c >>> 24) || 255) / 255).toFixed(3)})`;
/**
 * The client tints each loaded area with a small random hue / lightness offset (rj.s, rj.j: sr.a state 10 drifts them by -2..2 per load,
 * clamped to -8..8 / -16..16; the floor colours use `s >> 2 << 10` and `j >> 1`). `window.__wmJitter = [hue, light]` pins it for tests.
 */
let jitterS = Math.floor(Math.random() * 11) - 5, jitterJ = Math.floor(Math.random() * 17) - 8;
function nextJitter(): { hue: number; light: number } {
  const pin = (window as unknown as { __wmJitter?: [number, number] }).__wmJitter;
  if (pin) return { hue: pin[0], light: pin[1] };
  jitterS = Math.max(-8, Math.min(8, jitterS + Math.floor(Math.random() * 5) - 2));
  jitterJ = Math.max(-16, Math.min(16, jitterJ + Math.floor(Math.random() * 5) - 2));
  return { hue: (jitterS >> 2) << 10, light: jitterJ >> 1 };
}
const yieldThen = <T>(fn: () => T) => new Promise<T>(r => setTimeout(() => r(fn()), 0));
void abgr;
