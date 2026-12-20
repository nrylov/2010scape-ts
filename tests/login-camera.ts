/** Samples the login camera pose (client units) every 250 ms and marks scene starts (mode-3 startSpline / moveTo). usage: bun tests/login-camera.ts [seconds] [shotPrefix] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const secs = Number(process.argv[2] ?? 90), pre = process.argv[3] ?? '';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 800, height: 520 } });
await p.route('**/config.json', async r => { const j = await (await r.fetch()).json(); for (const e of JSON.parse(await Bun.file(`${homedir()}/Repositories/2010scape/local/assets/623keys.json`).text())) j.titleKeys[e.mapsquare] = e.key; await r.fulfill({ json: j }); });
await p.goto('http://127.0.0.1:59331/');
await p.waitForFunction(() => (window as any).__login?.camera, null, { timeout: 60000 });
await p.evaluate(() => { const c = (window as any).__login.camera; const o = c.startSpline.bind(c); (window as any).__starts = []; const t0 = performance.now(); c.startSpline = (...a: any[]) => { (window as any).__starts.push({ t: Math.round(performance.now() - t0), a }); return o(...a); }; });
const t0 = Date.now(); let n = 0, lastStarts = 0;
while (Date.now() - t0 < secs * 1000) {
  const s = await p.evaluate(() => { const w = window as any, c = w.__login.camera, q = c.pose; return { mode: c.mode, ...q, st: w.__starts.length, fc: w.__titleScene?.renderer.freeCamera }; });
  console.log(((Date.now() - t0) / 1000).toFixed(2), JSON.stringify({ m: s.mode, x: Math.round(s.x), y: Math.round(s.y), z: Math.round(s.z), pitch: s.pitch, yaw: s.yaw, roll: Math.round(s.roll), st: s.st }));
  if (pre && Math.abs(s.roll) > 200 && n++ % 8 === 0) await p.screenshot({ path: `${pre}${(Date.now() - t0) / 1000 | 0}.png` });
  await p.waitForTimeout(250);
}
console.log('starts', JSON.stringify(await p.evaluate(() => (window as any).__starts)));
await b.close();
