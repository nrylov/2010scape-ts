/** Dumps per-face material / alpha / render type of a model id (flicker / alpha attribution). usage: bun tests/flicker-model.ts modelId */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
const id = Number(process.argv[2]);
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const browser = await webkit.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
await page.goto(`http://127.0.0.1:59345/render.html?still&rx=50&ry=50&radius=0`);
await page.waitForFunction(() => (window as any).__ready || (window as any).__bootError, null, { timeout: 180000 });
console.log(await page.evaluate(async id => {
  const m = await (window as any).__scene.data.model(id); if (!m) return 'no model';
  const c = new Map<string, number>();
  for (let f = 0; f < m.a.length; f++) { const k = `tex${m.textures?.[f] ?? -1} alpha${m.alphas?.[f] ?? 0} rt${m.renderTypes?.[f] ?? 0} pri${m.priorities?.[f] ?? '-'}`; c.set(k, (c.get(k) ?? 0) + 1); }
  return `faces ${m.a.length} verts ${m.x.length}\n` + [...c.entries()].map(([k, n]) => `${n} x ${k}`).join('\n');
}, id));
await browser.close();
