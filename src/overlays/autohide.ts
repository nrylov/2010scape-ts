/**
 * Full-viewport 2D overlay canvases (hit splats, head icons, overhead text, click cross, hint arrows) are separate composited layers: in
 * WebKit each costs ~30 MB of IOSurface backing store at a phone's DPR 3 whether or not anything is drawn (measured in the GPU process:
 * seven idle overlays 227 MB, tests/mem-soak.ts / docs/RENDERER.md), and iOS counts that against the page. autoHide() makes the layer
 * `visibility: hidden` (which releases the backing store) after `idleFrames` whole-canvas clears in a row with nothing drawn, and shows it
 * again on the first draw call - before that frame is composited, so nothing drawn is ever missed. The context is returned for chaining.
 */
const DRAWS = ['drawImage', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'fill', 'stroke', 'putImageData'] as const;
export function autoHide(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, idleFrames = 30): CanvasRenderingContext2D {
  let drew = false, idle = 0, hidden = false;
  const show = () => { drew = true; if (hidden) { hidden = false; canvas.style.visibility = ''; } };
  const c = ctx as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const m of DRAWS) { const o = c[m]; if (typeof o === 'function') c[m] = function (this: unknown, ...a: unknown[]) { show(); return o.apply(this, a); }; }
  const clear = c.clearRect;
  c.clearRect = function (this: unknown, ...a: unknown[]) {
    const whole = (a[0] as number) <= 0 && (a[1] as number) <= 0 && (a[2] as number) >= canvas.width && (a[3] as number) >= canvas.height;
    if (whole) {
      if (drew) idle = 0; else if (++idle >= idleFrames && !hidden) { hidden = true; canvas.style.visibility = 'hidden'; }
      drew = false;
    }
    return clear.apply(this, a);
  };
  return ctx;
}
