/** WebKit check: yellow click cross on ground clicks, red on entity clicks, minimap flag (scene walk, Walk here menu, minimap click). usage: bun tests/click-cross.ts [baseUrl] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 438); await p.keyboard.type('cc' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
const rect = await p.evaluate(() => { const r = (window as any).__view.sceneCanvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
const cross = () => p.evaluate(() => (window as any).__view.cross.state());
const shots = async (tag: string, cx: number, cy: number) => {
  const seen: any[] = [];
  for (let i = 0; i < 3; i++) {
    seen.push(await cross());
    await p.screenshot({ path: `local/click-cross-${tag}-${i}.png`, clip: { x: Math.max(0, cx - 40), y: Math.max(0, cy - 40), width: 80, height: 80 } });
    await p.waitForTimeout(60);
  }
  await p.waitForTimeout(500);
  seen.push(await cross());
  console.log(tag, JSON.stringify(seen));
};
// 1) ground click -> yellow
const gx = rect.x + rect.w * 0.45, gy = rect.y + rect.h * 0.75;
await p.mouse.move(gx, gy); await p.mouse.click(gx, gy);
await shots('ground', gx, gy);
console.log('flag after ground click', JSON.stringify(await p.evaluate(() => (window as any).__view.flag)));
await p.screenshot({ path: 'local/click-cross-minimap-ground.png', clip: { x: 760 * 0 + 1024 / 2 + 765 / 2 - 190, y: 768 / 2 - 503 / 2, width: 190, height: 200 } });
// 2) entity click -> red (nearest NPC projected to screen)
const npc = await p.evaluate(() => { const v = (window as any).__view, w = (window as any).__session.world, sc = v.scene, r = v.sceneCanvas.getBoundingClientRect(), h = { x: 0, y: 0, top: 0 }; let best: any;
  for (const n of w.npcs.values()) { if (!sc.actors.headOf('n' + n.index, h)) continue; const s = sc.tileToScreen(h.x, h.y, h.top / 2); if (!s || s.x < 0 || s.y < 0 || s.x > r.width || s.y > r.height) continue; const d = Math.hypot(n.x - w.x, n.y - w.y); if (!best || d < best.d) best = { x: r.left + s.x, y: r.top + s.y, d, id: n.id }; } return best; });
console.log('npc', JSON.stringify(npc));
if (npc) { await p.mouse.move(npc.x, npc.y); await p.mouse.click(npc.x, npc.y); await shots('npc', npc.x, npc.y); }
// 3) Walk here from the context menu
await p.mouse.click(gx + 60, gy, { button: 'right' }); await p.waitForTimeout(200);
await p.screenshot({ path: 'local/click-cross-menu.png' });
// 4) minimap click
const mm = await p.evaluate(() => { const ui = (window as any).__view.ui, h = ui.painter.hits.find((q: any) => q.widget.contentType === 1338), r = ui.canvas.getBoundingClientRect(), s = r.width / ui.canvas.width; return h && { x: r.left + (h.x + h.w / 2 + 25) * s, y: r.top + (h.y + h.h / 2 - 30) * s, bx: r.left + h.x * s, by: r.top + h.y * s, w: h.w * s, h: h.h * s }; });
console.log('minimap', JSON.stringify(mm));
await p.keyboard.press('Escape'); await p.mouse.move(5, 5); await p.mouse.click(5, 5);
if (mm) {
  const before = await p.evaluate(() => ({ ...(window as any).__session.world }).x);
  await p.mouse.move(mm.x, mm.y); await p.mouse.click(mm.x, mm.y); await p.waitForTimeout(300);
  console.log('flag after minimap click', JSON.stringify(await p.evaluate(() => (window as any).__view.flag)), 'player x', before);
  await p.screenshot({ path: 'local/click-cross-minimap-click.png', clip: { x: mm.bx - 10, y: mm.by - 10, width: mm.w + 20, height: mm.h + 20 } });
  await p.waitForTimeout(6000);
  console.log('flag later', JSON.stringify(await p.evaluate(() => (window as any).__view.flag)), JSON.stringify(await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; })));
}
console.log(JSON.stringify({ errors }));
await b.close();
