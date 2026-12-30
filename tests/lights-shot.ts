/** WebKit: map point lights on / off screenshots and frame times in the renderer harness (dev server on 59330, relay 59320).
 *  usage: bun tests/lights-shot.ts [name] [x y] [dist] [pitch] [yaw]   -> local/lights-<name>-{on,off}.png */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';

const [name = 'castle', x = '3213.5', y = '3219.5', dist = '900', pitch = '0.9', yaw = '-1.57'] = process.argv.slice(2);
const base = process.env.RENDER_URL ?? 'http://127.0.0.1:59330/render.html';
mkdirSync('local', { recursive: true });
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const executablePath = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const browser = await webkit.launch({ executablePath });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 1 });
const errors: string[] = [];
page.on('pageerror', e => errors.push(String(e))); page.on('console', m => (m.type() === 'error' || m.type() === 'warning') && errors.push(`${m.type()}: ${m.text()}`));
await page.goto(`${base}?still&rx=${Math.floor(+x / 64)}&ry=${Math.floor(+y / 64)}&x=${x}&y=${y}&dist=${dist}&pitch=${pitch}&yaw=${yaw}`);
await page.waitForFunction(() => (window as any).__ready || (window as any).__bootError, null, { timeout: 120000 });
const boot = await page.evaluate(() => (window as any).__bootError);
if (boot) { console.log('BOOT ERROR', boot, errors); await browser.close(); process.exit(1); }
for (const on of [true, false, true, false]) {
  const r = await page.evaluate(on => {
    const s = (window as any).__scene; s.setOptions({ lights: on }); s.render(0);
    const draws = s.lightDraws; for (let i = 0; i < 20; i++) s.measureFrame();
    const times: number[] = []; for (let i = 0; i < 100; i++) times.push(s.measureFrame());
    times.sort((a, b) => a - b); s.render(0);
    return { p50: times[50], p95: times[95], mean: times.reduce((a, b) => a + b) / times.length, lightDraws: s.lightDraws - draws > 0, cpu: s.stats.cpuMs, lit: s.squareLights.size, mb: +(s.memory().vertexBytes / 1048576).toFixed(1) };
  }, on);
  console.log(on ? 'on ' : 'off', JSON.stringify(r));
  await page.screenshot({ path: `local/lights-${name}-${on ? 'on' : 'off'}.png` });
}
if (errors.length) console.log('console:', errors.slice(0, 10));
await browser.close();
