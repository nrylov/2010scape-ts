/**
 * WebKit: wear arbitrary item ids on the scratch player without owning/meeting requirements (the client's ActorModels.player is
 * given the equipment directly) and save crops. usage: bun tests/worn-models-render.ts [--url=BASE] [--out=dir] name:itemId:equipSlot ...
 * equipSlot: 0 head 1 cape 2 amulet 3 weapon 4 body 5 shield 7 legs 9 hands 10 feet.  Output: <out>/<name>.png (player crop).
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
const args = process.argv.slice(2);
const base = args.find(a => a.startsWith('--url='))?.slice(6) ?? 'http://127.0.0.1:59331/';
const out = args.find(a => a.startsWith('--out='))?.slice(6) ?? 'local/worn';
mkdirSync(out, { recursive: true });
const items = args.filter(a => !a.startsWith('--')).map(a => a.split(':'));
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
p.on('console', m => { if (/player part|actor load/.test(m.text())) console.log('warn', m.text().slice(0, 160)); });
await p.goto(base + '?debug&directlogin=1&mode=fixed');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForFunction(() => (window as any).__titleScene?.ready, null, { timeout: 90000 }).catch(() => {});
await p.waitForTimeout(1500);
const box = await p.evaluate(() => { const c = document.querySelector('canvas')!.getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height * 308 / 503 }; });
await p.mouse.click(box.x, box.y); await p.keyboard.type('wr' + Math.floor(Math.random() * 1e5)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(box.x, box.y + 93);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(4000);
await p.evaluate(() => {
  const a = (window as any).__view.scene.actors; (window as any).__eq = [];
  const orig = a.models.player.bind(a.models);
  a.models.player = (app: Uint8Array, _eq: unknown, hands: unknown) => orig(app, (window as any).__eq, hands);
});
const wear = (items: string[][]) => p.evaluate(async items => {
  const a = (window as any).__view.scene.actors, eq: any[] = []; (window as any).__eq = eq;
  for (const [, id, slot] of items) eq[Number(slot)] = { id: Number(id), amount: 1 };
  const e = a.entries.get('self'); e.ready = false; a.reload(e);
  for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 100)); if (e.ready || e.failed) break; }
  return { ready: e.ready, failed: e.failed };
}, items);
for (const it of items) {
  const r = await wear([it]);
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${out}/${it[0]}.png`, clip: { x: 130, y: 0, width: 515, height: 340 } });
  console.log(it.join(':'), JSON.stringify(r));
}
await b.close();
