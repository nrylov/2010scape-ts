/** Long login-screen run: logs camera tile/region each second and saves a frame every 2 s. usage: bun tests/login-scenes.ts [seconds] [outprefix] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const secs = Number(process.argv[2] ?? 100), pre = process.argv[3] ?? 'local/shots/scenes/s';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 800, height: 520 } });
p.on('console', m => { if (/error|fail/i.test(m.text())) console.log('console:', m.text().slice(0, 160)); });
// the running relay only serves the 3x3 keys of the first scene: supply the full key file like the updated relay does
await p.route('**/config.json', async r => { const j = await (await r.fetch()).json(); for (const e of JSON.parse(await Bun.file(`${homedir()}/Repositories/2010scape/local/assets/623keys.json`).text())) j.titleKeys[e.mapsquare] = e.key; await r.fulfill({ json: j }); });
await p.goto('http://127.0.0.1:59331/');
for (let t = 0; t < secs; t++) {
  const s = await p.evaluate(() => { const w = window as any, c = w.__login?.camera, q = c?.pose; const sc = w.__titleScene; return q ? { mode: c.mode, tx: Math.round(q.x / 512), ty: Math.round(q.z / 512), sq: [Math.floor(q.x / 512 / 64), Math.floor(q.z / 512 / 64)], loaded: sc?.renderer.loadedSquares().length } : null; });
  console.log(t, JSON.stringify(s));
  if (t % 2 === 0) await p.screenshot({ path: `${pre}${String(t).padStart(3, '0')}.png` });
  await p.waitForTimeout(1000);
}
await b.close();
