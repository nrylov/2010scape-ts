/**
 * Hint arrows (server HintArrow 69): the client keeps five slots (ufa.db, `wu`), decoded in ii.java. Entity hints (type 1 NPC, 10 player,
 * field `l` = index) draw frame `sprite` of the sprite group "hint_headicons" at the actor's head (rg.java: players always, NPCs blink),
 * tile hints (types 2-6, aj.java) project the tile point (centre, or the west / east / south / north edge for 3 / 4 / 5 / 6) at the sent
 * height and draw the frame 28 px above it, blinking (cycle % 20 < 10). Native viewport pixels on an overlay canvas, like the other 2D overlays.
 * Entity hints stack above the health / timer bar slot and the prayer / skull icons (HeadIcons.stackTop, rg.a): left edge at head x - 12,
 * bottom at the stack top; players always show, NPCs blink (cycle % 20 < 10).
 * Not reproduced: the optional hint model of the packet.
 */
import { autoHide } from '../overlays/autohide.ts';
import type { InterfaceAssets } from '../ui/assets';
import type { SpriteSheet } from '../ui/sprite';
import type { SceneRenderer } from '../render/index.ts';
import type { ClientWorld } from '../game/world.ts';

const CYCLE_MS = 20;
/** edge offsets in tiles (x, y) of tile hint types 2..6 (ii.java: c / e of 256 = centre, 0 / 512 = edge) */
export const TILE_OFFSET: Record<number, [number, number]> = { 2: [0.5, 0.5], 3: [0, 0.5], 4: [1, 0.5], 5: [0.5, 0], 6: [0.5, 1] };

export class HintArrows {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = autoHide(this.canvas, this.canvas.getContext('2d')!); // idle layer released (overlays/autohide.ts)
  private sheet?: SpriteSheet;
  private readonly frames: (HTMLCanvasElement | undefined)[] = [];
  private scale = 1;
  private readonly head = { x: 0, y: 0, top: 0 };
  /** Top of the overhead stack of an actor key (HeadIcons.stackTop); wired by the game view. Falls back to the bare head. */
  stackTop?: (key: string) => { x: number; y: number } | undefined;

  constructor(stage: HTMLElement, assets: InterfaceAssets, private readonly scene: () => SceneRenderer | undefined, private readonly world: ClientWorld, groupByName: (name: string) => Promise<number | undefined>) {
    Object.assign(this.canvas.style, { position: 'absolute', display: 'none', zIndex: '1', pointerEvents: 'none', imageRendering: 'pixelated' });
    stage.appendChild(this.canvas);
    void (async () => {
      const id = await groupByName('hint_headicons');
      if (id === undefined) throw new Error('cache has no sprite group hint_headicons');
      this.sheet = await assets.sprite(id);
    })().catch(e => console.warn('hint arrow sprites unavailable', e));
  }

  layout(left: number, top: number, cssWidth: number, cssHeight: number, nativeWidth: number, nativeHeight: number) {
    const s = this.canvas.style;
    s.left = `${left}px`; s.top = `${top}px`; s.width = `${cssWidth}px`; s.height = `${cssHeight}px`;
    if (this.canvas.width !== nativeWidth) this.canvas.width = nativeWidth;
    if (this.canvas.height !== nativeHeight) this.canvas.height = nativeHeight;
    this.scale = cssWidth / nativeWidth; s.display = '';
  }

  private sprite(i: number): HTMLCanvasElement | undefined {
    let c = this.frames[i]; if (c) return c;
    const f = this.sheet?.frames[i]; if (!f || !f.width || !f.height) return undefined;
    c = document.createElement('canvas'); c.width = f.width; c.height = f.height;
    const cx = c.getContext('2d')!, img = cx.createImageData(f.width, f.height), d = new Uint32Array(img.data.buffer);
    for (let k = 0; k < f.pixels.length; k++) { const p = f.pixels[k]; d[k] = p >>> 24 ? ((p & 0xff00ff00) | ((p & 0xff) << 16) | ((p >>> 16) & 0xff)) >>> 0 : 0; }
    cx.putImageData(img, 0, 0); this.frames[i] = c; return c;
  }

  /** Screen anchors (native pixels) currently drawn, for tests. */
  shown: { slot: number; type: number; x: number; y: number }[] = [];

  frame(now: number) {
    const scene = this.scene(), w = this.world;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); this.shown.length = 0;
    if (!scene || !this.sheet || !w.hints.size) return;
    const blink = Math.floor(now / CYCLE_MS) % 20 < 10;
    for (const [slot, h] of w.hints) {
      const spr = this.sprite(h.sprite), f = this.sheet.frames[h.sprite]; if (!spr || !f) continue;
      let sx: number, sy: number;
      if (h.type === 1 || h.type === 10) {
        const id = h.type === 1 ? `n${h.entity}` : h.entity === w.index ? 'self' : `p${h.entity}`;
        if (h.type === 1 && !blink) continue;
        if (!scene.actors.headOf(id, this.head)) continue;
        const top = this.stackTop?.(id);
        if (top) { sx = top.x; sy = top.y - f.height; }
        else { const s = scene.tileToScreen(this.head.x, this.head.y, this.head.top); if (!s) continue; sx = s.x / this.scale; sy = s.y / this.scale - 6 - f.height; }
      } else {
        if (!blink || h.plane !== w.plane || h.x === undefined || h.y === undefined) continue;
        const o = TILE_OFFSET[h.type] ?? TILE_OFFSET[2];
        const s = scene.tileToScreen(h.x + o[0], h.y + o[1], (h.height ?? 0) / 2); if (!s) continue;
        sx = s.x / this.scale; sy = s.y / this.scale - 28;
      }
      this.ctx.drawImage(spr, Math.round(sx - 12 + f.offsetX), Math.round(sy + f.offsetY));
      this.shown.push({ slot, type: h.type, x: Math.round(sx), y: Math.round(sy) });
    }
  }
  dispose() { this.canvas.remove(); }
}
