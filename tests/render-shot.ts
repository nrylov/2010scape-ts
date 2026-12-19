/** WebKit screenshot + frame-time probe of the renderer harness page.
 *  usage: bun tests/render-shot.ts [out.png] [query]   e.g. bun tests/render-shot.ts local/render-a.png "yaw=0.6&quality=safe"
 *  Uses the locally installed Playwright WebKit build (no download). Saves under local/ (ignored). */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';

const out = process.argv[2] ?? 'local/render-lumbridge.png';
const query = process.argv[3] ?? '';
const base = process.env.RENDER_URL ?? 'http://127.0.0.1:59330/render.html';
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
mkdirSync('local', { recursive: true });
const browser = await webkit.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const errors: string[] = [];
page.on('pageerror', e => errors.push(String(e))); page.on('console', m => (m.type() === 'error' || m.type() === 'warning') && errors.push(`${m.type()}: ${m.text()}`));
await page.goto(`${base}?still&${query}`);
await page.waitForFunction(() => (window as any).__ready || (window as any).__bootError, null, { timeout: 120000 });
const bootError = await page.evaluate(() => (window as any).__bootError);
if (bootError) { console.log('BOOT ERROR', bootError, errors); await browser.close(); process.exit(1); }
await page.waitForTimeout(Number(process.env.SETTLE_MS ?? 500));
await page.evaluate(() => (window as any).__scene.render());
if (process.env.SETTLE_MS) { await page.waitForTimeout(250); await page.evaluate(() => (window as any).__scene.render()); }
await page.screenshot({ path: out });
const pick = await page.evaluate(() => { const s = (window as any).__scene; const t = s.screenToTile(640, 400); const back = t && s.tileToScreen(t.fx, t.fy); return { t, back, cam: s.getCamera() }; });
console.log('pick', JSON.stringify(pick));
const perf = await page.evaluate(() => {
  const s = (window as any).__scene;
  const times: number[] = [];
  for (let i = 0; i < 20; i++) s.measureFrame(); // warm-up
  for (let i = 0; i < 120; i++) times.push(s.measureFrame());
  times.sort((a, b) => a - b);
  return { loadMs: (window as any).__loadMs, p50: times[60], p95: times[114], max: times[119], stats: s.stats, quality: s.quality, canvas: [s.canvas.width, s.canvas.height] };
});
if (process.env.MINIMAP) {
  const url = await page.evaluate(async () => { const c = await (window as any).__scene.renderMinimap(3222, 3218, 292, 4); return c.toDataURL('image/png'); });
  const { writeFileSync } = await import('node:fs'); writeFileSync(process.env.MINIMAP, Buffer.from(url.split(',')[1], 'base64')); console.log('minimap', process.env.MINIMAP);
}
console.log('screenshot', out); console.log(JSON.stringify(perf)); if (errors.length) console.log('console:', errors.slice(0, 10));
await browser.close();
