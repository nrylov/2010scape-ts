/** Lists atlas materials with transparent texels (alpha < 128) after loading a region: alpha-tested floor textures punch holes. usage: bun tests/flicker-alpha.ts rx ry */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
const [rx, ry] = process.argv.slice(2, 4).map(Number);
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const browser = await webkit.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
await page.goto(`http://127.0.0.1:59345/render.html?still&rx=${rx}&ry=${ry}&radius=1`);
await page.waitForFunction(() => (window as any).__ready || (window as any).__bootError, null, { timeout: 180000 });
const r = await page.evaluate(async () => {
  const s = (window as any).__scene, gl = s.gl as WebGL2RenderingContext;
  await new Promise(r => setTimeout(r, 3000));
  // materials used by ground triangles of the centre square
  const ground = new Set<number>();
  const sq = { x: Number(new URLSearchParams(location.search).get('rx')), y: Number(new URLSearchParams(location.search).get('ry')) };
  for (const l of [0, 1]) { const m = await s.data.buildSquare(sq.x, sq.y, l); const u16 = new Uint16Array(m.data.buffer, m.data.byteOffset, m.data.byteLength >> 1);
    for (let i = 16; i < u16.length; i += 18) if (u16[i + 1] & 4) { if (u16[i]) ground.add(u16[i] - 1); const b = (u16[i + 1] >> 3) & 1023; if (b) ground.add(b - 1); } }
  const mt = s.data.options.materials;
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); const px = new Uint8Array(128 * 128 * 4); const out: string[] = [];
  for (const [id, layer] of s.textures.layerOf) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, s.textures.texture, 0, layer); gl.readPixels(0, 0, 128, 128, gl.RGBA, gl.UNSIGNED_BYTE, px); let lo = 0; const hist = new Array(8).fill(0); for (let i = 3; i < px.length; i += 4) { if (px[i] < 128) lo++; hist[px[i] >> 5]++; } if (lo) out.push(`${id}:${(lo / 16384 * 100).toFixed(1)}%${mt?.get(id)?.alpha ? ':alphaMat' : ''}${ground.has(id) ? ':GROUND' : ''}[${hist.map(h => Math.round(h / 164)).join(',')}]`); }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return out;
});
console.log('materials with transparent texels:', r.join(' '));
console.log(await page.evaluate(() => { const mt = (window as any).__scene.data.options.materials; const all = mt.materials; let n = 0, a = 0; for (const m of all) if (m) { n++; if (m.argb) a++; }
  return `materials ${n}, argb ${a}; ` + [65, 213, 158, 289, 108, 680, 455, 457, 17, 245, 91].map(i => { const m = mt.get(i); return m ? `${i}:sh${m.shaderId}/${m.shaderParam}${m.argb ? ':argb' : ''}${m.alpha ? ':alpha' : ''}` : `${i}:-`; }).join(' '); }));
await browser.close();
