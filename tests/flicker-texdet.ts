/** Texture-generation determinism check: hashes the generated pixels of materials in two page loads and twice per page. usage: bun tests/flicker-texdet.ts [ids] */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
const ids = (process.argv[2] ?? '149,63,64,72,187').split(',').map(Number);
const base = 'http://127.0.0.1:59345/render.html';
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const browser = await webkit.launch({ executablePath: exe });
for (let run = 0; run < 2; run++) {
  const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
  await page.goto(`${base}?still&rx=50&ry=50&radius=${run}`);
  await page.waitForFunction(() => (window as any).__ready || (window as any).__bootError, null, { timeout: 180000 });
  const r = await page.evaluate(async ids => {
    const s = (window as any).__scene, gl = s.gl as WebGL2RenderingContext;
    const h = (p: Uint8Array | null) => { if (!p) return 'null'; let x = 2166136261; for (let i = 0; i < p.length; i++) x = Math.imul(x ^ p[i], 16777619); return (x >>> 0).toString(16); };
    const a = (await s.textures.pixels(ids)).map(h), b = (await s.textures.pixels([...ids].reverse())).reverse().map(h);
    // what the atlas layer actually holds (mip 0) for each id
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); const px = new Uint8Array(128 * 128 * 4);
    const layer = ids.map((id: number) => { const l = s.textures.layerOf.get(id); if (l === undefined) return 'none'; gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, s.textures.texture, 0, l); gl.readPixels(0, 0, 128, 128, gl.RGBA, gl.UNSIGNED_BYTE, px); for (let i = 3; i < px.length; i += 4) px[i] = 255; return h(px); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { a, b, layer };
  }, ids);
  console.log('run', run, JSON.stringify(r));
  await page.close();
}
await browser.close();
