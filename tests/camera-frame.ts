/** W02 framing probe: log in to our client, enlarge the 3D canvas to the reference's 1024x768 viewport (so the focal length and distance
 *  formulas of tg.a/taa.a use H=768 like the original resizable client), and save the canvas as local/ours/cam-<tag>.png.
 *  usage: bun tests/camera-frame.ts [tag] [keys-to-hold:ms ...]   e.g. `bun tests/camera-frame.ts up ArrowUp:1000` */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
const OURS = process.env.OURS_URL ?? 'http://127.0.0.1:59331/';
const tag = process.argv[2] ?? 'default', holds = process.argv.slice(3);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
mkdirSync('local/ours', { recursive: true });
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
p.on('pageerror', e => console.log('pageerror', String(e).slice(0, 200)));
await p.goto(OURS + '?debug');
await p.waitForFunction(() => (window as any).__titleScene?.ready, null, { timeout: 90000 });
await p.mouse.click(512, 438); await p.keyboard.type('camqa' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await sleep(6000);
for (const h of holds) { const [k, ms] = h.split(':'); await p.keyboard.down(k); await sleep(Number(ms)); await p.keyboard.up(k); }
await sleep(1500);
// Enlarge the 3D canvas to 1024x768 at (0,0) and tell the camera the viewport is that tall.
await p.evaluate(() => {
  const v = (window as any).__view, s = (window as any).__scene as any;
  v.viewport = { x: 0, y: 0, width: 1024, height: 768 };
  const st = v.sceneCanvas.style; st.left = '0px'; st.top = '0px'; st.width = '1024px'; st.height = '768px'; st.zIndex = '99'; st.position = 'absolute';
  v.layout = () => {}; s.resize(1024, 768, 1);
});
await sleep(1500);
const info = await p.evaluate(() => { const v = (window as any).__view; return { yaw: v.plugins.camera.yaw, pitch: v.plugins.camera.pitch }; });
console.log('camera', JSON.stringify(info));
await p.locator('canvas').nth(0).screenshot({ path: `local/ours/cam-${tag}-0.png` }).catch(() => {});
await p.screenshot({ path: `local/ours/cam-${tag}.png` });
await b.close();
