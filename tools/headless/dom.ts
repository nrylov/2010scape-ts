/**
 * Just enough of the DOM for the interface host (src/ui/Rs623Ui.ts) to run in Bun: canvases that accept every draw call and draw
 * nothing, and a slow animation frame (the painter still runs, because painting is what builds the list of clickable widgets).
 * Dev tooling only. Import this before any client module.
 */
const FRAME_MS = Number(process.env.HEADLESS_FRAME_MS ?? 100);

const imageData = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(0, w * h * 4)) });

function context(canvas: unknown): any {
  const state: Record<string, unknown> = { canvas };
  const noop = () => {};
  const special: Record<string, (...a: any[]) => unknown> = {
    createImageData: (w: any, h: number) => typeof w === 'number' ? imageData(w, h) : imageData(w.width, w.height),
    getImageData: (_x: number, _y: number, w: number, h: number) => imageData(w, h),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: () => ({}),
    isPointInPath: () => false,
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };
  return new Proxy(state, { get: (t, k) => k in t ? t[k as string] : special[k as string] ?? noop });
}

function element(tag = 'div'): any {
  let ctx: unknown;
  const el: any = {
    tagName: tag.toUpperCase(), width: 300, height: 150, style: {}, dataset: {}, children: [] as unknown[],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(c: any) { el.children.push(c); return c; }, append(...c: any[]) { el.children.push(...c); },
    removeChild() {}, remove() {}, replaceChildren() { el.children.length = 0; }, insertBefore(c: any) { el.children.push(c); return c; },
    addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute: () => null, focus() {}, blur() {},
    querySelector: () => null, querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, right: el.width, bottom: el.height, width: el.width, height: el.height, x: 0, y: 0 }),
    getContext: () => (ctx ??= context(el)),
    toDataURL: () => 'data:,',
  };
  return el;
}

const g = globalThis as any;
class Empty { constructor(public width = 0, public height = 0) {} }
g.window = g;
g.document = {
  createElement: element, createElementNS: (_: string, tag: string) => element(tag), getElementById: () => null,
  addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
  body: element('body'), documentElement: element('html'), head: element('head'), hasFocus: () => true, visibilityState: 'visible', hidden: false,
};
g.addEventListener ??= () => {};
g.removeEventListener ??= () => {};
g.requestAnimationFrame = (fn: (t: number) => void) => setTimeout(() => fn(performance.now()), FRAME_MS);
g.cancelAnimationFrame = (h: ReturnType<typeof setTimeout>) => clearTimeout(h);
g.devicePixelRatio = 1;
g.innerWidth = 765; g.innerHeight = 503;
g.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
g.HTMLElement ??= Empty; g.HTMLCanvasElement ??= Empty; g.HTMLImageElement ??= Empty;
g.Image ??= class { src = ''; width = 0; height = 0; onload?: () => void; };
g.ImageData ??= class { data: Uint8ClampedArray; width: number; height: number; constructor(a: any, b: number, c?: number) { if (typeof a === 'number') { this.width = a; this.height = b; this.data = new Uint8ClampedArray(a * b * 4); } else { this.data = a; this.width = b; this.height = c ?? a.length / 4 / b; } } };
g.OffscreenCanvas ??= class { constructor(w: number, h: number) { const c = element('canvas'); c.width = w; c.height = h; return c; } };
export {};
