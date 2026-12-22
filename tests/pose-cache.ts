/**
 * Cached animation poses (src/render/poseCache.ts) are exactly the CPU poses: logs into the world, waits until the idle loops have been
 * cached, then for every ready actor reads back the GL buffer its VAO's position attribute points at (getBufferSubData) and compares it with a
 * fresh poseModel of the actor's current frame (bit-identical floats expected). Also reports upload counters with and without the cache.
 * usage: bun tests/pose-cache.ts [baseUrl] [--mobile]
 */
import { webkit, devices } from 'playwright-core';
import { WEBKIT, BASE, check, errors, main } from './helpers/login.ts';

await main(async () => {
  const b = await webkit.launch({ executablePath: WEBKIT });
  const mobile = process.argv.includes('--mobile');
  const ctx = await b.newContext(mobile ? { ...devices['iPhone 17 Pro Max'] } : { viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e)));
  await p.goto(BASE + '?debug&directlogin=1&diag=0');
  await p.waitForFunction(() => document.getElementById('status')!.textContent!.startsWith('ready'), null, { timeout: 120000 });
  await p.waitForTimeout(1500);
  const f = await p.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, k: r.width / ui.canvas.width }; });
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2, name = 'pc' + Math.floor(Math.random() * 1e6);
  if (mobile) {
    await p.touchscreen.tap(cx, cy + 56 * f.k); await p.waitForTimeout(300);
    const kb = await p.locator('[data-hot="keyboard"]').boundingBox(); if (kb) { await p.touchscreen.tap(kb.x + kb.width / 2, kb.y + kb.height / 2); await p.waitForTimeout(250); }
    await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
    await p.evaluate(() => (window as any).__mobile?.keyboard?.hide());
    await p.touchscreen.tap(cx, cy + 149 * f.k);
  } else { await p.mouse.click(cx, cy + 56 * f.k); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(cx, cy + 149 * f.k); }
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 120000 });
  await p.waitForTimeout(12000);
  const r = await p.evaluate(() => {
    const s = (window as any).__scene, gl = s.gl as WebGL2RenderingContext, sys = s.actors as any;
    let actors = 0, compared = 0, mismatched = 0, maxDiff = 0, vertices = 0;
    for (const e of sys.entries.values()) {
      const g = e.gpu; if (!e.ready || !g || g.wantKey < 0 || !g.wantFrame) continue;
      actors++;
      gl.bindVertexArray(g.vao);
      const buf = gl.getVertexAttrib(0, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING) as WebGLBuffer;
      gl.bindVertexArray(null);
      const got = new Float32Array(g.pos.length);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.getBufferSubData(gl.ARRAY_BUFFER, 0, got);
      g.posedKey = -99; sys.ensurePose(g); // fresh CPU pose of the wanted frame
      let bad = false; for (let i = 0; i < got.length; i++) { const d = Math.abs(got[i] - g.pos[i]); if (d > maxDiff) maxDiff = d; if (d !== 0) bad = true; }
      compared++; vertices += got.length / 3; if (bad) mismatched++;
    }
    return { actors, compared, mismatched, maxDiff, vertices };
  });
  check('every ready actor draws its exact CPU pose (cached buffer == fresh poseModel)', r.compared > 0 && r.mismatched === 0, JSON.stringify(r));
  await p.screenshot({ path: `local/pose-cache-${mobile ? 'mobile' : 'desktop'}.png` });
  return b;
}, 300000);
