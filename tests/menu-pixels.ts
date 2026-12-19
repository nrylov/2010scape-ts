/** Menu pixel comparison, WebKit. usage: bun tests/menu-pixels.ts [baseUrl]
 *  Renders the chicken-case menu (Attack/Walk here/Examine/Cancel) with the real UI font/sprite/skin code at logical
 *  765x503 resolution, locates the menu box in the owner's screenshot (local/ref-owner/menu-chicken-original.png), area-averages that
 *  crop down to logical pixels and prints per-region mean RGB / mean abs diff. Writes local/menu-pixels-*.png. */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { readFileSync, writeFileSync } from 'node:fs';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 438); await p.keyboard.type('mpx' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(4000);
const orig = 'data:image/png;base64,' + readFileSync('local/ref-owner/menu-chicken-original.png').toString('base64');
const cases: Record<string, [string, string, number][]> = {
  chicken: [['Attack', '<col=ffff00>Chicken<col=00ff00> (level: 1)', 21], ['Walk here', '', 60], ['Examine', '<col=ffff00>Chicken<col=00ff00> (level: 1)', 1006]],
  hans: [['Talk-to', '<col=ffff00>Hans', 48], ['Walk here', '', 60], ['Examine', '<col=ffff00>Hans', 1006]],
  inventory: [['Wield', '<col=ff9040>Bronze dagger', 59], ['Use', '<col=ff9040>Bronze dagger', 19], ['Drop', '<col=ff9040>Bronze dagger', 59], ['Examine', '<col=ff9040>Bronze dagger', 1007]],
};
await p.evaluate((o) => { (window as any).__origUrl = o; }, orig);
const out = await p.evaluate(async ({ orig, cases }) => {
  const ui = (window as any).__view.ui, font = ui.painter.fonts.get(496);
  if (!font) return { error: 'font missing' };
  const res: any = {};
  const render = (rows: [string, string, number][], hoverRow: number | null) => {
    const M = ui.menu.constructor, m = new M(); m.reset();
    for (const [option, target, action] of rows.slice().reverse()) m.add({ option, target, action, key: 0, q: 0, s: 0, item: -1, cursor: -1, selectable: true, otherPlane: false });
    // R5 display order top->bottom = insertion order reversed; Cancel last
    m.entries = [m.entries[0], ...m.entries.slice(1).reverse().reverse()];
    m.openAt(200, 150, font, 765, 503);
    const c = document.createElement('canvas'); c.width = 765; c.height = 503;
    const ctx = c.getContext('2d')!; ctx.fillStyle = '#4a4a2a'; ctx.fillRect(0, 0, 765, 503);
    const skin = { ...ui.menuSkin, values: ui.skinValues(), sprite: ui.menuSkin.sprite };
    const px = hoverRow === null ? -1 : m.x + 20, py = hoverRow === null ? -1 : m.baseline(hoverRow) - 4;
    m.draw(ctx, font, (cc: any, f: any, t: string, x: number, bl: number, st: any) => ui.painter.drawLine(cc, f, t, x, bl, st), px, py, skin);
    return { m, c };
  };
  for (const name of Object.keys(cases)) {
    const hover = name === 'chicken' ? null : name === 'hans' ? 2 : 2;
    let r = render(cases[name], hover);
    // sprites load lazily: draw again once they have arrived
    for (let i = 0; i < 20; i++) { await new Promise(res => setTimeout(res, 150)); r = render(cases[name], hover); }
    const { m, c } = r;
    res[name] = { url: c.toDataURL(), box: { x: m.x, y: m.y, w: m.w, h: m.h }, entries: m.entries.length, skinValues: ui.skinValues() };
  }
  return res;
}, { orig, cases });
if ((out as any).error) { console.log(out); await b.close(); process.exit(1); }
for (const k of ['chicken', 'hans', 'inventory']) writeFileSync(`local/menu-pixels-${k}.png`, Buffer.from((out as any)[k].url.split(',')[1], 'base64'));
console.log(JSON.stringify({ box: (out as any).chicken.box, entries: (out as any).chicken.entries, skin: (out as any).chicken.skinValues }));
// ---- region statistics: the owner's capture is a 2x (retina) screenshot; area-average 2x2 blocks to logical pixels
// and search the sub-pixel alignment (the box origin inside the capture is not known) for the minimum mean difference.
const chicken = (out as any).chicken;
const stats = await p.evaluate(async ({ url, box }) => {
  const load = async (src: string) => { const im = new Image(); im.src = src; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d')!; x.drawImage(im, 0, 0); return x.getImageData(0, 0, im.width, im.height); };
  const o = await load((window as any).__origUrl), u = await load(url);
  const bw = box.w, bh = box.h - 3;
  const at = (d: ImageData, x: number, y: number) => { const i = (y * d.width + x) * 4; return [d.data[i], d.data[i + 1], d.data[i + 2]]; };
  const down = (ox: number, oy: number, lx: number, ly: number) => { const r = [0, 0, 0]; for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const p = at(o, ox + 2 * lx + dx, oy + 2 * ly + dy); for (let k = 0; k < 3; k++) r[k] += p[k] / 4; } return r; };
  const diffAt = (ox: number, oy: number, x0 = 0, y0 = 0, x1 = bw, y1 = bh) => { let t = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const a = down(ox, oy, x, y), b = at(u, box.x + x, box.y + y); t += (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3; n++; } return t / n; };
  let best = { d: 1e9, ox: 0, oy: 0 };
  for (let oy = 94; oy < 116; oy++) for (let ox = 90; ox < 112; ox++) { const d = diffAt(ox, oy); if (d < best.d) best = { d, ox, oy }; }
  const reg = (name: string, x0: number, y0: number, x1: number, y1: number) => {
    const mo = [0, 0, 0], mu = [0, 0, 0]; let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const a = down(best.ox, best.oy, x, y), b = at(u, box.x + x, box.y + y); for (let k = 0; k < 3; k++) { mo[k] += a[k]; mu[k] += b[k]; } n++; }
    return { name, px: n, origRGB: mo.map(v => Math.round(v / n)).join(','), oursRGB: mu.map(v => Math.round(v / n)).join(','), meanAbsDiff: +diffAt(best.ox, best.oy, x0, y0, x1, y1).toFixed(2) };
  };
  const rows = [20 + 0, 20 + 16, 20 + 32, 20 + 48].map((y, i) => reg(`row ${i + 1} (${['Attack', 'Walk here', 'Examine', 'Cancel'][i]}) interior`, 4, y + 1, bw - 4, Math.min(y + 15, bh - 4)));
  // exact-colour census of ours (text/body/hover) and nearest-colour census of the original
  const census = (d: ImageData, rgb: number[], tol: number, x0: number, y0: number, x1: number, y1: number, mapper?: (x: number, y: number) => number[]) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const p = mapper ? mapper(x, y) : at(d, x, y); if (Math.abs(p[0] - rgb[0]) <= tol && Math.abs(p[1] - rgb[1]) <= tol && Math.abs(p[2] - rgb[2]) <= tol) n++; } return n; };
  const cream = [0xc6, 0xb8, 0x95];
  return {
    alignment: { originInCapture: [best.ox, best.oy], overallMeanAbsDiff: +best.d.toFixed(2), box: [bw, bh] },
    regions: [reg('whole drawn box', 0, 0, bw, bh), reg('header (20px)', 3, 3, bw - 3, 17), reg('body interior fill (rows 1-4)', 3, 20, bw - 3, bh - 3), ...rows, reg('left frame (2px)', 0, 20, 2, bh - 3), reg('right frame (2px)', bw - 2, 20, bw, bh - 3), reg('bottom frame (3px)', 0, bh - 3, bw, bh)],
    textColourPixels: { oursExact: census(u, cream, 0, box.x, box.y, box.x + bw, box.y + bh), originalWithin6AfterDownscale: census(o, cream, 6, 0, 0, bw, bh, (x, y) => down(best.ox, best.oy, x, y)) },
  };
}, { url: chicken.url, box: chicken.box });
console.log(JSON.stringify(stats, null, 1));
// ---- live behaviour: right-click in the world, hover, right-click while open, Esc, leave by >10px, click outside
const st = () => p.evaluate(() => { const m = (window as any).__view.ui.menu; return { open: m.open, x: m.x, y: m.y, w: m.w, h: m.h, n: m.entries.length }; });
const canvasRect = await p.evaluate(() => { const r = (window as any).__view.ui.canvas.getBoundingClientRect(); return { l: r.left, t: r.top, s: r.width / 765 }; });
const css = (x: number, y: number) => [canvasRect.l + x * canvasRect.s, canvasRect.t + y * canvasRect.s] as const;
await p.mouse.move(...css(250, 200)); await p.mouse.click(...css(250, 200), { button: 'right' }); await p.waitForTimeout(300);
const live: Record<string, unknown> = { opened: await st() };
const g = live.opened as { x: number; y: number; w: number; h: number };
const shotMenu = (name: string) => p.screenshot({ path: `local/menu-pixels-${name}.png`, clip: { x: canvasRect.l + (g.x - 30) * canvasRect.s, y: canvasRect.t + (g.y - 30) * canvasRect.s, width: (g.w + 60) * canvasRect.s, height: (g.h + 60) * canvasRect.s } });
await p.mouse.move(...css(g.x + 20, g.y + 33 + 16 * 0 - 4)); await p.waitForTimeout(200); await shotMenu('live-hover-cancel');
await p.mouse.move(...css(g.x + 20, g.y + 33 + 16 - 4)); await p.waitForTimeout(200); await shotMenu('live-hover-top');
await p.mouse.click(...css(g.x + 20, g.y + 8), { button: 'right' }); await p.waitForTimeout(150); live.afterRightClickWhileOpen = await st();
await p.keyboard.press('Escape'); await p.waitForTimeout(150); live.afterEsc = await st();
await p.mouse.move(...css(g.x - 9.5, g.y + 10)); await p.waitForTimeout(150); live.at10pxLeft = await st();
await p.mouse.move(...css(g.x - 11.5, g.y + 10)); await p.waitForTimeout(150); live.at11pxLeft = await st();
console.log(JSON.stringify(live));
await b.close();
