/*
 * Head icons above actors, as drawn by the original 623 client's per-actor overlay pass (rg.a):
 *  - the stack starts at the full-height head projection (pq.a with g()); the health bar slot is ALWAYS reserved:
 *    y -= max(b12_full ascent, hitbar height), then y -= 2 (the bar is drawn into that slot while it is live, see hitsplats.ts);
 *  - NPC: definition opcode 102 (rb.W) indexes the `headicons_prayer` sprite group; drawn centred at x, top at y - 25, then y -= 27;
 *  - player: appearance bytes `dd` (skull, `headicons_pk`) and `P` (prayer, `headicons_prayer`), -1 = none. Each is drawn with its
 *    left edge at x - 12 (NOT centred), top at y - 25, y -= 27 after each, so the skull sits below the prayer icon (vertical stack).
 * Appearance block layout (jc / rda.a): flags, ud, dd (skull), P (prayer), ld, ... so skull = byte 2, prayer = byte 3 (signed).
 * Canvas is native viewport pixels, the same convention as the other overlays.
 */
import { autoHide } from './autohide.ts';
import type { InterfaceAssets, NativeFont } from '../ui/assets';
import type { SpriteSheet } from '../ui/sprite';
import type { SceneRenderer } from '../render/index.ts';
import type { ClientWorld } from '../game/world.ts';

const OVERHEAD_FONT = 496;

/** Signed skull / prayer head-icon indices from a raw appearance block (-1 = none). */
export function appearanceHeadIcons(data: Uint8Array | undefined): { skull: number; prayer: number } {
  if (!data || data.length < 4) return { skull: -1, prayer: -1 };
  return { skull: (data[2] << 24) >> 24, prayer: (data[3] << 24) >> 24 };
}

export interface IconPlacement { sheet: 'pk' | 'prayer'; index: number; x: number; y: number }
/** Stack rules: returns up to two placements for an actor whose head is at (hx, hy). `barSlot` = max(ascent, bar height); `timer` = timer bar height + 2 while one runs. */
export function stackIcons(npc: boolean, hx: number, hy: number, barSlot: number, skull: number, prayer: number, widthOf: (sheet: 'pk' | 'prayer', i: number) => number, out: IconPlacement[], timer = 0): number {
  let y = hy - barSlot - 2 - timer, n = 0;
  if (npc) {
    if (prayer >= 0) { const w = widthOf('prayer', prayer); if (w >= 0) { y -= 25; out[n++] = { sheet: 'prayer', index: prayer, x: hx - (w >> 1), y }; y -= 2; } }
    return n;
  }
  if (skull >= 0 && widthOf('pk', skull) >= 0) { y -= 25; out[n++] = { sheet: 'pk', index: skull, x: hx - 12, y }; y -= 2; }
  if (prayer >= 0 && widthOf('prayer', prayer) >= 0) { y -= 25; out[n++] = { sheet: 'prayer', index: prayer, x: hx - 12, y }; y -= 2; }
  return n;
}

/** Y of the top of the stack after the icons (the original's running `var12`): the last placed icon's top minus 2, else below the bar slot / timer bar. */
export function stackTopY(hy: number, barSlot: number, timer: number, placed: readonly IconPlacement[], count: number): number {
  return count > 0 ? placed[count - 1].y - 2 : hy - barSlot - 2 - timer;
}

export class HeadIcons {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = autoHide(this.canvas, this.canvas.getContext('2d')!); // idle layer released (overlays/autohide.ts)
  private pk?: SpriteSheet; private prayer?: SpriteSheet; private bar?: SpriteSheet; private b12?: NativeFont;
  private readonly frames = new Map<SpriteSheet, (HTMLCanvasElement | undefined)[]>();
  private readonly head = { x: 0, y: 0, top: 0 };
  private readonly placed: IconPlacement[] = [];
  /** Health / timer bar stack heights of an actor (HitSplats.barLayout); wired by the game view. */
  barLayout: (key: string, npc: boolean) => { slot: number; timer: number } = () => ({ slot: Math.max(this.b12?.metrics.ascent ?? 0, this.bar?.frames[0]?.height ?? 0), timer: 0 });

  constructor(stage: HTMLElement, private readonly assets: InterfaceAssets, private readonly scene: () => SceneRenderer | undefined, private readonly world: ClientWorld, groupByName: (name: string) => Promise<number | undefined>) {
    Object.assign(this.canvas.style, { position: 'absolute', display: 'none', zIndex: '1', pointerEvents: 'none', imageRendering: 'pixelated' });
    stage.appendChild(this.canvas);
    const load = async (name: string) => { const id = await groupByName(name); if (id === undefined) throw new Error(`cache has no sprite group ${name}`); return id; };
    void (async () => {
      this.pk = await assets.sprite(await load('headicons_pk'));
      this.prayer = await assets.sprite(await load('headicons_prayer'));
      this.bar = await assets.sprite(await load('hitbar_default'));
      this.b12 = await assets.font(OVERHEAD_FONT);
    })().catch(e => console.warn('head icon assets unavailable', e));
  }

  layout(left: number, top: number, cssWidth: number, cssHeight: number, nativeWidth: number, nativeHeight: number) {
    const s = this.canvas.style;
    s.left = `${left}px`; s.top = `${top}px`; s.width = `${cssWidth}px`; s.height = `${cssHeight}px`;
    if (this.canvas.width !== nativeWidth) this.canvas.width = nativeWidth;
    if (this.canvas.height !== nativeHeight) this.canvas.height = nativeHeight;
    s.display = '';
  }

  private sprite(sheet: SpriteSheet, i: number): HTMLCanvasElement | undefined {
    let list = this.frames.get(sheet); if (!list) { list = []; this.frames.set(sheet, list); }
    let c = list[i]; if (c) return c;
    const f = sheet.frames[i]; if (!f || !f.width || !f.height) return undefined;
    c = document.createElement('canvas'); c.width = f.width; c.height = f.height;
    const cx = c.getContext('2d')!, img = cx.createImageData(f.width, f.height), d = new Uint32Array(img.data.buffer);
    for (let k = 0; k < f.pixels.length; k++) { const p = f.pixels[k]; d[k] = p >>> 24 ? ((p & 0xff00ff00) | ((p & 0xff) << 16) | ((p >>> 16) & 0xff)) >>> 0 : 0; }
    cx.putImageData(img, 0, 0); list[i] = c; return c;
  }

  private draw(key: string, npc: boolean, skull: number, prayer: number, s: number) {
    const scene = this.scene()!, pk = this.pk!, pr = this.prayer!, cw = this.canvas.width, ch = this.canvas.height;
    if (!scene.actors.headOf(key, this.head)) return;
    const hp = scene.tileToScreen(this.head.x, this.head.y, this.head.top); if (!hp) return;
    const hx = Math.round(hp.x / s), hy = Math.round(hp.y / s);
    if (hx < -200 || hx > cw + 200 || hy < -100 || hy > ch + 200) return;
    const lay = this.barLayout(key, npc);
    const sheetOf = (k: 'pk' | 'prayer') => k === 'pk' ? pk : pr;
    const n = stackIcons(npc, hx, hy, lay.slot, skull, prayer, (k, i) => sheetOf(k).frames[i] ? sheetOf(k).frames[i].width : -1, this.placed, lay.timer);
    for (let i = 0; i < n; i++) {
      const p = this.placed[i], sheet = sheetOf(p.sheet), c = this.sprite(sheet, p.index), f = sheet.frames[p.index];
      if (c) this.ctx.drawImage(c, p.x + f.offsetX, p.y + f.offsetY);
    }
  }

  /** Top of an actor's overhead stack (below the hint icon, native canvas pixels): `x` head centre, `y` the original's `var12` after bar, timer bar and icons. */
  stackTop(key: string): { x: number; y: number } | undefined {
    const scene = this.scene(), pk = this.pk, pr = this.prayer; if (!scene || !pk || !pr || !this.b12 || !this.bar) return undefined;
    if (!scene.actors.headOf(key, this.head)) return undefined;
    const hp = scene.tileToScreen(this.head.x, this.head.y, this.head.top); if (!hp) return undefined;
    const s = (this.canvas.clientWidth || this.canvas.width) / this.canvas.width || 1, hx = Math.round(hp.x / s), hy = Math.round(hp.y / s);
    const npc = key.charCodeAt(0) === 110, w = this.world;
    let skull = -1, prayer = -1;
    if (npc) { const icon = scene.actors.headIconOf(key); if (icon !== undefined && icon >= 0 && icon < pr.frames.length) prayer = icon; }
    else { const h = appearanceHeadIcons(key === 'self' ? w.appearance : w.players.get(Number(key.slice(1)))?.appearance); skull = h.skull; prayer = h.prayer; }
    const lay = this.barLayout(key, npc), sheetOf = (k: 'pk' | 'prayer') => k === 'pk' ? pk : pr;
    const n = stackIcons(npc, hx, hy, lay.slot, skull, prayer, (k, i) => sheetOf(k).frames[i] ? sheetOf(k).frames[i].width : -1, this.placed, lay.timer);
    return { x: hx, y: stackTopY(hy, lay.slot, lay.timer, this.placed, n) };
  }

  frame() {
    const scene = this.scene(), ctx = this.ctx, cw = this.canvas.width, ch = this.canvas.height;
    ctx.clearRect(0, 0, cw, ch);
    if (!scene || !this.pk || !this.prayer || !this.bar || !this.b12) return;
    ctx.imageSmoothingEnabled = false;
    const s = (this.canvas.clientWidth || cw) / cw || 1, w = this.world;
    const own = appearanceHeadIcons(w.appearance);
    this.draw('self', false, own.skull, own.prayer, s);
    for (const p of w.players.values()) { const h = appearanceHeadIcons(p.appearance); if (h.skull >= 0 || h.prayer >= 0) this.draw(`p${p.index}`, false, h.skull, h.prayer, s); }
    for (const n of w.npcs.values()) { const icon = scene.actors.headIconOf(`n${n.index}`); if (icon !== undefined && icon >= 0 && icon < this.prayer.frames.length) this.draw(`n${n.index}`, true, -1, icon, s); }
  }
  dispose() { this.canvas.remove(); this.frames.clear(); }
}
