/** WebKit check: click a 9x9 grid across the 3D viewport (fixed + resizable, 2 sizes) and verify each click that is not over an interface panel sends a walk/interaction packet. usage: bun tests/viewport-grid.ts [baseUrl] */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
const base = process.argv[2] ?? 'http://127.0.0.1:59331/';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const errors: string[] = [];
const sizes: [number, number][] = [[1024, 768], [1440, 900]];
let failures = 0;
for (const [w, h] of sizes) for (const mode of ['fixed', 'resizable']) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await p.goto(`${base}?directlogin=1&mode=${mode}`);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForTimeout(800);
  await p.mouse.click(w / 2, h / 2 + 54); await p.keyboard.type('vg' + Math.floor(Math.random() * 1e5)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.mouse.click(w / 2, h / 2 + 149);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
  await p.waitForTimeout(4000);
  await p.evaluate(() => { const s = (window as any).__session, sent: number[] = (window as any).__sent = []; const o = s.send.bind(s); s.send = (op: number, body: any) => { sent.push(op); return o(op, body); }; });
  const info = await p.evaluate(() => { const v = (window as any).__view, r = v.sceneCanvas.getBoundingClientRect(), u = v.ui.canvas.getBoundingClientRect(), s = u.width / v.ui.canvas.width; return { r: { x: r.left, y: r.top, w: r.width, h: r.height }, s, ox: u.left, oy: u.top }; });
  const skips: string[] = [], misses: string[] = []; let beyond = 0, tried = 0, skipped = 0;
  for (let j = 0; j < 9; j++) for (let i = 0; i < 9; i++) {
    // inset 1px so the outermost row/column is exercised without hitting the boundary pixel exactly
    const x = info.r.x + 1 + (info.r.w - 3) * i / 8, y = info.r.y + 1 + (info.r.h - 3) * j / 8;
    const over = await p.evaluate(([x, y]) => { const v = (window as any).__view, s = v.ui.canvas.getBoundingClientRect(); const k = v.ui.canvas.width / s.width; return v.ui.pointerOverUi(Math.floor((x - s.left) * k), Math.floor((y - s.top) * k)); }, [x, y]);
    if (over) { skipped++; skips.push(`${Math.round(x)},${Math.round(y)}`); continue; }
    tried++;
    await p.evaluate(() => { (window as any).__sent.length = 0; });
    await p.mouse.move(x, y); await p.mouse.click(x, y); await p.waitForTimeout(60);
    const sent: number[] = await p.evaluate(() => (window as any).__sent);
    if (!sent.some(op => op !== 58 && op !== 1 && op !== 0)) {
      // acceptable only when the ground ray never reaches a drawn tile (beyond the draw distance, nothing to walk to)
      const noGround = await p.evaluate(([x, y]) => { const v = (window as any).__view, r = v.sceneCanvas.getBoundingClientRect(); return !v.scene.screenToTile(x - r.left, y - r.top); }, [x, y]);
      if (noGround) beyond++; else misses.push(`(${i},${j}) @${Math.round(x)},${Math.round(y)} sent=${sent}`);
    }
  }
  failures += misses.length;
  console.log(`${w}x${h} ${mode}: scene ${JSON.stringify(info.r)} tried ${tried} skipped(ui) ${skipped} beyond-draw-distance ${beyond} misses ${misses.length} skips[${skips.join(" ")}]`, misses.join(' | '));
  await p.screenshot({ path: `local/viewport-grid-${w}x${h}-${mode}.png` });
  await ctx.close();
}
console.log(JSON.stringify({ failures, errors: [...new Set(errors)] }));
await b.close();
process.exit(failures ? 1 : 0);
