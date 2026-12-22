/**
 * Custom cursors (Options > Graphics > Custom cursors, preference 6028/6128 (ig.c.C, default on)). The cache's cursor definitions (config archive 2, group 33; opcode 1 =
 * sprite id, opcode 2 = hotspot x, y) are the pictures the original shows over the game instead of the system arrow when the option is on: the cursor
 * id comes from the top menu entry under the pointer (npc/loc/item/widget `cursors`, the option's own cursor, the target-mode cursor). Off, or an
 * entry without a cursor, leaves the system cursor alone. Browsers only; touch devices have no pointer.
 */
import type { SpriteSheet } from './sprite';

export interface CursorDef { sprite: number; hotX: number; hotY: number }
export interface CursorSource {
  files(archive: number, group: number): Promise<Map<number, Uint8Array>>;
  sprite(id: number): Promise<SpriteSheet>;
}

/** Decodes one cursor definition (opcode 1: u16 sprite, 2: u8 hotspot x, u8 hotspot y, 0: end). Unknown opcodes end the definition. */
export function decodeCursor(data: Uint8Array): CursorDef | undefined {
  let sprite = -1, hotX = 0, hotY = 0, i = 0;
  for (;;) {
    const op = data[i++];
    if (op === undefined || op === 0) break;
    if (op === 1) { sprite = (data[i] << 8) | data[i + 1]; i += 2; }
    else if (op === 2) { hotX = data[i]; hotY = data[i + 1]; i += 2; }
    else break;
  }
  return sprite < 0 ? undefined : { sprite, hotX, hotY };
}

export class CursorStore {
  private defs?: Promise<Map<number, CursorDef>>;
  private readonly css = new Map<number, Promise<string>>();
  constructor(private readonly src: CursorSource, private readonly toUrl: (s: SpriteSheet) => string | undefined = frameToDataUrl) {}
  private load() { return this.defs ??= this.src.files(2, 33).then(f => { const m = new Map<number, CursorDef>(); for (const [id, b] of f) { const d = decodeCursor(b); if (d) m.set(id, d); } return m; }); }
  /** CSS `cursor` value of cursor `id` ("" when it has no usable picture). Cached. */
  async cssFor(id: number): Promise<string> {
    let v = this.css.get(id);
    if (!v) { v = this.build(id).catch(() => ""); this.css.set(id, v); }
    return v;
  }
  private async build(id: number): Promise<string> {
    const d = (await this.load()).get(id); if (!d) return "";
    const url = this.toUrl(await this.src.sprite(d.sprite)); if (!url) return "";
    return `url(${url}) ${d.hotX} ${d.hotY}, auto`;
  }
}

/** First frame of a sprite sheet as a PNG data URL (undefined without a DOM or when the picture is bigger than a cursor may be). */
export function frameToDataUrl(sheet: SpriteSheet): string | undefined {
  const f = sheet.frames[0]; if (!f || typeof document === "undefined" || f.width > 128 || f.height > 128) return undefined;
  const c = document.createElement("canvas"); c.width = f.width + f.offsetX; c.height = f.height + f.offsetY;
  const ctx = c.getContext("2d"); if (!ctx) return undefined;
  const img = ctx.createImageData(f.width, f.height);
  for (let i = 0; i < f.pixels.length; i++) { const p = f.pixels[i]; img.data[i * 4] = (p >> 16) & 255; img.data[i * 4 + 1] = (p >> 8) & 255; img.data[i * 4 + 2] = p & 255; img.data[i * 4 + 3] = (p >>> 24) & 255; }
  ctx.putImageData(img, f.offsetX, f.offsetY);
  return c.toDataURL("image/png");
}
