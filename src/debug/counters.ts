/**
 * Lightweight live counters for device diagnostics (src/debug/remote.ts installs them when diagnostics are on, i.e. mobile): what the
 * memory estimate in memory.ts cannot see grows here. Counts only (no behaviour change): live WebGL objects per kind, GL upload calls / bytes,
 * 2D canvases created, ImageBitmaps, object URLs, live intervals, timeouts / rAF callbacks / WebSocket messages / worker posts per second,
 * DOM nodes, canvas pixels in the DOM, and the frame interval (long frames = GC or memory pressure). `counterSample()` returns a compact
 * record (deltas per second since the previous call for the rates).
 */
import { poseCacheStats } from '../render/poseCache.ts';

const c: Record<string, number> = {};
const inc = (k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };
let installed = false, liveIntervals = 0;
let last = { t: performance.now(), raf: 0, to: 0, ws: 0, wsb: 0, wp: 0, up: 0, upb: 0, frames: 0, frameMs: 0, maxFrame: 0 };
let frames = 0, frameMs = 0, maxFrame = 0, lastFrameT = 0;

export function installCounters() {
  if (installed || typeof window === 'undefined') return; installed = true;
  try {
    const G = (window as any).WebGL2RenderingContext?.prototype;
    if (G) {
      for (const kind of ['Texture', 'Buffer', 'Framebuffer', 'Renderbuffer', 'VertexArray', 'Program', 'Shader', 'Query']) {
        const cr = G['create' + kind], del = G['delete' + kind], key = 'gl' + kind;
        if (cr) G['create' + kind] = function (this: unknown, ...a: unknown[]) { inc(key); return cr.apply(this, a); };
        if (del) G['delete' + kind] = function (this: unknown, o: unknown, ...a: unknown[]) { if (o) inc(key, -1); return del.call(this, o, ...a); };
      }
      for (const f of ['bufferData', 'texImage2D', 'texImage3D', 'texStorage2D', 'texStorage3D', 'bufferSubData', 'texSubImage2D', 'texSubImage3D']) {
        const o = G[f]; if (!o) continue;
        G[f] = function (this: unknown, ...a: unknown[]) {
          inc('up'); const d = f.startsWith('buffer') ? a[f === 'bufferSubData' ? 2 : 1] : a[a.length - 1];
          // bufferSubData(target, offset, src, srcOffset, length): only `length` elements are sent
          const view = d as ArrayBufferView & { BYTES_PER_ELEMENT?: number } | undefined, len = f === 'bufferSubData' && typeof a[4] === 'number' ? (a[4] as number) * (view?.BYTES_PER_ELEMENT ?? 1) : undefined;
          inc('upb', typeof d === 'number' && f === 'bufferData' ? d : len ?? view?.byteLength ?? 0);
          return o.apply(this, a);
        };
      }
      const lose = (window as any).WEBGL_lose_context; void lose;
    }
    const ce = Document.prototype.createElement;
    Document.prototype.createElement = function (this: Document, tag: string, ...r: unknown[]) { if (tag.length === 6 && tag.toLowerCase() === 'canvas') inc('canvases'); return (ce as any).call(this, tag, ...r); } as typeof ce;
    const cib = window.createImageBitmap?.bind(window);
    if (cib) (window as any).createImageBitmap = (...a: unknown[]) => { inc('bitmaps'); return (cib as any)(...a); };
    if (typeof ImageBitmap !== 'undefined') { const close = ImageBitmap.prototype.close; ImageBitmap.prototype.close = function (this: ImageBitmap) { inc('bitmaps', -1); return close.call(this); }; }
    const cou = URL.createObjectURL.bind(URL), rou = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (o: Blob | MediaSource) => { inc('urls'); return cou(o); }; URL.revokeObjectURL = (u: string) => { inc('urls', -1); return rou(u); };
    const si = window.setInterval.bind(window), ci = window.clearInterval.bind(window), ids = new Set<number>();
    (window as any).setInterval = (...a: Parameters<typeof setInterval>) => { const id = si(...a) as unknown as number; ids.add(id); liveIntervals = ids.size; return id; };
    (window as any).clearInterval = (id: number) => { ids.delete(id); liveIntervals = ids.size; return ci(id); };
    const st = window.setTimeout.bind(window); (window as any).setTimeout = (...a: Parameters<typeof setTimeout>) => { inc('to'); return st(...a); };
    // frame interval from the page's own rAF callbacks (no loop of our own: the first callback of each frame timestamp counts)
    const raf = window.requestAnimationFrame.bind(window);
    (window as any).requestAnimationFrame = (cb: FrameRequestCallback) => { inc('raf'); return raf(t => { if (t !== lastFrameT) { if (lastFrameT) { const d = t - lastFrameT; frames++; frameMs += d; if (d > maxFrame) maxFrame = d; } lastFrameT = t; } cb(t); }); };
    const WS = WebSocket.prototype as any, add = WS.addEventListener;
    WS.addEventListener = function (this: WebSocket, t: string, l: any, ...r: unknown[]) { if (t !== 'message' || !l) return add.call(this, t, l, ...r); return add.call(this, t, (e: MessageEvent) => { inc('ws'); inc('wsb', (e.data as ArrayBuffer)?.byteLength ?? 0); return typeof l === 'function' ? l.call(this, e) : l.handleEvent(e); }, ...r); };
    const om = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onmessage');
    if (om?.set && om.get) Object.defineProperty(WebSocket.prototype, 'onmessage', { configurable: true, enumerable: om.enumerable, get() { return om.get!.call(this); },
      set(h: ((e: MessageEvent) => unknown) | null) { om.set!.call(this, h ? function (this: WebSocket, e: MessageEvent) { inc('ws'); inc('wsb', (e.data as ArrayBuffer)?.byteLength ?? 0); return h.call(this, e); } : null); } });
    const pm = Worker.prototype.postMessage; Worker.prototype.postMessage = function (this: Worker, ...a: unknown[]) { inc('wp'); return (pm as any).apply(this, a); };
  } catch { /* diagnostics only */ }
}

function audioState(): Record<string, number> {
  const o = (window as any).__audio?.output as { ctx?: AudioContext | null; chunks: number; underruns: number } | undefined;
  if (!o) return {};
  return { au: o.ctx ? ({ running: 1, suspended: 2, closed: 3 } as Record<string, number>)[o.ctx.state] ?? 4 : 0, auChunks: o.chunks, auUnder: o.underruns };
}
/** Compact counter record; rates are per second since the previous call. */
export function counterSample(): Record<string, number> {
  const now = performance.now(), dt = Math.max(0.001, (now - last.t) / 1000), r = (v: number, p: number) => Math.round((v - p) / dt);
  let px = 0, live = 0; for (const el of document.querySelectorAll('canvas')) { live++; px += el.width * el.height; }
  const out: Record<string, number> = {
    tex: c.glTexture ?? 0, buf: c.glBuffer ?? 0, vao: c.glVertexArray ?? 0, fbo: (c.glFramebuffer ?? 0) + (c.glRenderbuffer ?? 0), prog: c.glProgram ?? 0,
    upS: r(c.up ?? 0, last.up), upKBs: Math.round(r(c.upb ?? 0, last.upb) / 1024),
    cv: c.canvases ?? 0, cvLive: live, cvMpx: Math.round(px / 1e5) / 10, bmp: c.bitmaps ?? 0, url: c.urls ?? 0,
    iv: liveIntervals, toS: r(c.to ?? 0, last.to), rafS: r(c.raf ?? 0, last.raf), wsS: r(c.ws ?? 0, last.ws), wsKBs: Math.round(r(c.wsb ?? 0, last.wsb) / 1024), wpS: r(c.wp ?? 0, last.wp),
    dom: document.getElementsByTagName('*').length,
    pcHit: poseCacheStats.hits, pcMiss: poseCacheStats.misses, pcEvict: poseCacheStats.evictions, pcKB: Math.round(poseCacheStats.bytes / 1024),
    ...audioState(),
    fms: frames > last.frames ? Math.round((frameMs - last.frameMs) / (frames - last.frames) * 10) / 10 : 0, fmax: Math.round(maxFrame),
  };
  last = { t: now, raf: c.raf ?? 0, to: c.to ?? 0, ws: c.ws ?? 0, wsb: c.wsb ?? 0, wp: c.wp ?? 0, up: c.up ?? 0, upb: c.upb ?? 0, frames, frameMs, maxFrame: 0 };
  maxFrame = 0;
  return out;
}
