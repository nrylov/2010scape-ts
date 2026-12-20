/** WebKit end-to-end demo check: login screen -> world, WASD camera, skills tab. usage: bun tests/demo-flow.ts [baseUrl] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 438); await p.keyboard.type('demo' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
const cam0 = await p.evaluate(() => ({ ...(window as any).__plugins.camera }));
await p.screenshot({ path: 'local/demo-1-world.png' });
await p.keyboard.down('d'); await p.waitForTimeout(500); await p.keyboard.up('d');
await p.keyboard.down('w'); await p.waitForTimeout(300); await p.keyboard.up('w');
await p.waitForTimeout(300);
const cam1 = await p.evaluate(() => ({ ...(window as any).__plugins.camera }));
await p.screenshot({ path: 'local/demo-2-wasd.png' });
await p.mouse.click(758, 298); await p.waitForTimeout(800);   // skills tab
await p.screenshot({ path: 'local/demo-3-skills.png' });
const before = await p.evaluate(() => ({ x: (window as any).__session.world.x, y: (window as any).__session.world.y }));
await p.mouse.click(250, 400); await p.waitForTimeout(4000);   // click the ground in the 3D view
const after = await p.evaluate(() => ({ x: (window as any).__session.world.x, y: (window as any).__session.world.y }));
await p.screenshot({ path: 'local/demo-4-walk.png' });
console.log('walk', before, '->', after);
// entity menus: right-click Hans (id 0) for the menu, then left-click him to talk (opens the native dialogue interface)
const hansAt = () => p.evaluate(() => { const v = (window as any).__view, sc = v.scene, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(); const n: any = [...w.npcs.values()].find((m: any) => m.id === 0); if (!n) return null; const s = sc.tileToScreen(n.x + 0.5, n.y + 0.5, 45); return s && { x: r.left + s.x, y: r.top + s.y }; });
// face Hans: walk next to him first
const hans0 = await p.evaluate(() => { const w = (window as any).__session.world, n: any = [...w.npcs.values()].find((m: any) => m.id === 0); return n && { x: n.x, y: n.y }; });
if (hans0) { await p.evaluate(h => (window as any).__session.walk(h.x + 2, h.y), hans0); await p.waitForTimeout(6000); }
for (let i = 0; i < 4; i++) { const h = await hansAt(); if (h) { await p.mouse.move(h.x, h.y); await p.waitForTimeout(300); } }
const h1 = await hansAt(); console.log('hans screen', JSON.stringify(h1));
if (h1) {
  await p.mouse.click(h1.x, h1.y, { button: 'right' }); await p.waitForTimeout(600); await p.screenshot({ path: 'local/demo-5-npc-menu.png' });
  await p.mouse.click(h1.x - 20, h1.y + 33); await p.waitForTimeout(7000); await p.screenshot({ path: 'local/demo-6-talk.png' });
}
const stats = await p.evaluate(() => (window as any).__scene.stats);
console.log(JSON.stringify({ cam0, cam1, stats, errors }, null, 1));
await b.close();
