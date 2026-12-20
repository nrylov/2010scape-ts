/** Walks the player and samples the minimap snapshot position on consecutive frames: it must change every frame (sub-tile), not per tile. */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.goto(`${process.argv[2] ?? 'http://127.0.0.1:59331/'}?debug&directlogin=1&quality=high`);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(3000); await p.mouse.click(640, 454); await p.keyboard.type('mm' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(640, 549);
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(6000);
const r = await p.evaluate(async () => {
  const w = window as any, s = w.__session.world; s.constructor; w.__session.walk(s.x - 12, s.y);
  const xs: number[] = [];
  await new Promise<void>(res => { const t0 = performance.now(); const f = () => { const m = w.__view.minimapSnapshot(); if (m) xs.push(m.worldX); performance.now() - t0 < 4000 ? requestAnimationFrame(f) : res(); }; f(); });
  return xs;
});
const changed = r.filter((x, i) => i && x !== r[i - 1]).length, moving = r.filter((x, i) => i && Math.abs(x - r[i - 1]) > 0).length;
const first = r.findIndex((x, i) => i && x !== r[i - 1]), last = r.length - 1 - [...r].reverse().findIndex((x, i, a) => i && x !== a[i - 1]);
const seg = r.slice(first, last + 1), ch = seg.filter((x, i) => i && x !== seg[i - 1]).length;
console.log(`frames=${r.length} moving-window=${seg.length} frames-with-change=${ch} distinctX=${new Set(seg).size} range=${Math.min(...r).toFixed(2)}..${Math.max(...r).toFixed(2)}`);
console.log('sample', seg.slice(10, 22).map(x => x.toFixed(3)).join(' '));
await b.close();
