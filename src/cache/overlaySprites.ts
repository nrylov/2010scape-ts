/**
 * Optional overlay sprite pack: extra sprites with ids >= 4000 (unused by the 623 cache) so widgets, the mobile shell and plugins can
 * reference them through the same sprite lookup as cache sprites (InterfaceAssets.sprite -> Painter.sprites -> ctx.ui.sprite).
 * The pack is operator-supplied (local/mobile-assets/, served under /mobile-assets/ by the dev/preview server) and never committed.
 * Without a pack every lookup reports "absent" and callers keep their code-drawn fallbacks.
 */
import { OVERLAY_MIN_ID, parseManifest, type OverlayEntry, type OverlayManifest } from './overlayManifest.ts';
import type { SpriteSheet } from '../ui/sprite.ts';

export interface DecodedImage { width: number; height: number; /** 0xAARRGGBB, row-major */ pixels: Uint32Array }
export type ImageDecoder = (bytes: ArrayBuffer) => Promise<DecodedImage>;
export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>;

/** Browser decoder: PNG -> RGBA via createImageBitmap + 2D canvas (non-premultiplied getImageData). */
export const browserDecoder: ImageDecoder = async (bytes) => {
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(bmp, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data, px = new Uint32Array(c.width * c.height);
  for (let i = 0; i < px.length; i++) px[i] = ((d[i * 4 + 3] << 24) | (d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2]) >>> 0;
  bmp.close?.();
  return { width: c.width, height: c.height, pixels: px };
};

export class OverlaySprites {
  private manifest?: OverlayManifest;
  private byId = new Map<number, { name: string; e: OverlayEntry }>();
  private base = '/mobile-assets/';
  private readonly sheets = new Map<number, Promise<SpriteSheet>>();
  private readonly canvases = new Map<string, HTMLCanvasElement>();
  private readonly listeners = new Set<() => void>();
  private loading?: Promise<boolean>;
  constructor(private readonly fetchFn: FetchLike = (u) => fetch(u), private readonly decode: ImageDecoder = browserDecoder) {}

  /** Loads the manifest once; resolves false (never rejects) when no pack is served. */
  load(base = '/mobile-assets/'): Promise<boolean> {
    if (this.loading) return this.loading;
    this.base = base.endsWith('/') ? base : base + '/';
    this.loading = (async () => {
      try {
        const r = await this.fetchFn(this.base + 'manifest.json');
        if (!r.ok) return false;
        const m = parseManifest(await r.json()); // a dev server's HTML fallback fails JSON parsing: treated as absent
        if (!m || !Object.keys(m.sprites).length) return false;
        this.manifest = m; this.byId.clear();
        for (const [name, e] of Object.entries(m.sprites)) this.byId.set(e.id, { name, e });
        this.emit(); return true;
      } catch { return false; }
    })();
    return this.loading;
  }
  /** Resolves once load() has finished (true when a pack is present); true/false immediately when load() was never called. */
  get ready(): Promise<boolean> { return this.loading ?? Promise.resolve(false); }
  get available() { return !!this.manifest; }
  has(id: number) { return id >= OVERLAY_MIN_ID && this.byId.has(id); }
  idOf(name: string): number | undefined { return this.manifest?.sprites[name]?.id; }
  hasName(name: string) { return !!this.manifest?.sprites[name]; }
  size(name: string): { w: number; h: number } | undefined { const e = this.manifest?.sprites[name]; return e && { w: e.w, h: e.h }; }
  names(): string[] { return this.manifest ? Object.keys(this.manifest.sprites) : []; }
  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private emit() { for (const l of [...this.listeners]) try { l(); } catch { /* listener errors never break loading */ } }

  /** Sprite sheet (one frame) in the cache decoder's shape; rejects for ids outside the pack. */
  sheet(id: number): Promise<SpriteSheet> {
    let p = this.sheets.get(id); if (p) return p;
    const hit = this.byId.get(id);
    if (!hit) return Promise.reject(new Error(`Overlay sprite ${id} is absent`));
    p = this.fetchFn(this.base + hit.e.file).then(async (r) => {
      if (!r.ok) throw new Error(`Overlay sprite ${hit.name}: HTTP ${r.status}`);
      const img = await this.decode(await r.arrayBuffer());
      return { width: img.width, height: img.height, frames: [{ offsetX: 0, offsetY: 0, width: img.width, height: img.height, pixels: img.pixels }] } as SpriteSheet;
    });
    this.sheets.set(id, p); p.catch(() => { if (this.sheets.get(id) === p) this.sheets.delete(id); });
    return p;
  }
  private readonly decoding = new Set<string>();
  /** Synchronous canvas for shell/plugin DOM use: undefined until decoded (the call starts the load and onChange listeners fire when ready). */
  canvas(name: string): HTMLCanvasElement | undefined {
    const c = this.canvases.get(name); if (c) return c;
    const id = this.idOf(name); if (id === undefined || typeof document === 'undefined' || this.decoding.has(name)) return undefined;
    this.decoding.add(name); // one decode and one change event per name, however often it is asked for meanwhile
    void this.sheet(id).then((s) => {
      const f = s.frames[0], cv = document.createElement('canvas'); cv.width = f.width; cv.height = f.height;
      const ctx = cv.getContext('2d')!, img = ctx.createImageData(f.width, f.height), d = new Uint32Array(img.data.buffer);
      for (let i = 0; i < f.pixels.length; i++) { const p = f.pixels[i]; d[i] = ((p >>> 24) << 24) | ((p & 0xff) << 16) | (p & 0xff00) | ((p >>> 16) & 0xff); }
      ctx.putImageData(img, 0, 0); this.canvases.set(name, cv); this.emit();
    }, () => { /* a missing file leaves the code-drawn fallback in place */ });
    return undefined;
  }
}

/** Process-wide pack; main.ts calls load() once at boot. */
export const overlaySprites = new OverlaySprites();
