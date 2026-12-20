/** Frames every ~100 ms from the login click until 3 s after the world appears; flags beige (default fog 0xc8c0a8) frames in the 3D view.
 *  usage: bun tests/login-world-frames.ts [url] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { inflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
function meanRgb(png: Buffer) {
  let o = 8, w = 0, h = 0, ct = 0; const idat: Buffer[] = [];
  while (o < png.length) { const len = png.readUInt32BE(o), type = png.toString('ascii', o + 4, o + 8), d = png.subarray(o + 8, o + 8 + len); if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } else if (type === 'IDAT') idat.push(d); o += 12 + len; }
  const bpp = ct === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) { const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) { const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0; const v = raw[src + x];
      const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
      out[y * stride + x] = (v + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; } }
  const s = [0, 0, 0]; let n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { for (let k = 0; k < 3; k++) s[k] += out[y * stride + x * bpp + k]; n++; }
  return s.map(v => Math.round(v / n));
}
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
// NOGATE=1 simulates the old behaviour (loading overlay never shown)
if (process.env.NOGATE) await p.addInitScript(() => { new MutationObserver(() => document.querySelectorAll('div').forEach(d => { if (d.children.length === 2 && (d.textContent ?? '').startsWith('Loading - please wait.')) d.style.setProperty('display', 'none', 'important'); })).observe(document, { childList: true, subtree: true, attributes: true }); });
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(1000);
await p.mouse.click(512, 438); await p.keyboard.type('demo' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
const t0 = Date.now(); let worldAt = -1; const rows: string[] = []; let beige = 0, n = 0;
mkdirSync('local/login-frames', { recursive: true });
while (Date.now() - t0 < 40000) {
  const t = Date.now() - t0;
  const buf = await p.screenshot({ clip: { x: 200, y: 160, width: 400, height: 260 } });
  const [r, g, bl] = meanRgb(buf), isBeige = Math.abs(r - 200) < 20 && Math.abs(g - 192) < 20 && Math.abs(bl - 168) < 20;
  if (isBeige) { beige++; writeFileSync(`local/login-frames/beige-${t}.png`, buf); }
  rows.push(`${t}ms rgb(${r},${g},${bl})${isBeige ? ' BEIGE' : ''}`); n++;
  if (worldAt < 0 && await p.evaluate(() => !!(window as any).__scene && [...document.querySelectorAll('div')].some(d => (d.textContent ?? '').startsWith('Loading - please wait.') && d.children.length === 2 && d.style.display === 'none'))) worldAt = t;
  if (worldAt >= 0 && t - worldAt > 3000) break;
  await p.waitForTimeout(60);
}
console.log(rows.join('\n')); console.log(`frames ${n} beige ${beige} worldRevealedAt ${worldAt}ms`);
await b.close();
