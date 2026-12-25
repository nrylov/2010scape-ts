/** Overlay icon pack in the mobile shell (docs/MOBILE-PLAN.md section 9), WebKit iPhone emulation, with and without a pack.
 *  Builds a synthetic test pack (distinct solid colours for hotkeys/stones) plus the real RuneLite icons if local/mobile-assets exists, serves
 *  it with its own `vite preview` on PORT (default 59341, never an owner port) and checks the rails/toolbar/painter lookup. usage: bun tests/mobile-assets-flow.ts
 *  Needs the running stack (relay 59320) and a fresh `tools/build.sh`. Screenshots: local/mobile-assets-{with,without}-*.png */
import { webkit, devices, type Page } from 'playwright-core';
import { spawn, type ChildProcess } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync, rmSync, existsSync, cpSync } from 'node:fs';
import { WEBKIT, check, errors, main } from './helpers/login.ts';
import { importPack } from '../tools/import-mobile-assets.ts';

const PORT = Number(process.env.PORT ?? 59341), wait = (p: Page, ms: number) => p.waitForTimeout(ms);
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Buffer) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (t: string, d: Buffer) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4); d.copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + d.length)), 8 + d.length); return o; };
/** Solid-colour RGBA PNG with a 2px lighter border (so scaling artefacts are visible in screenshots). */
function solid(w: number, h: number, [r, g, b]: number[]): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4, e = x < 2 || y < 2 || x >= w - 2 || y >= h - 2; raw[o] = e ? 255 : r; raw[o + 1] = e ? 255 : g; raw[o + 2] = e ? 255 : b; raw[o + 3] = 255; }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const MAGENTA = [255, 0, 255], STONE = [20, 60, 200], SEL = [20, 200, 60];
const HOT = ['keyboard', 'chat', 'panel', 'drag', 'plugins', 'more', 'collapse', 'expand', 'fullscreen', 'settings', 'logout', 'world-switch'];

function makePack(): string {
  const src = 'local/_mobile-assets-src', out = 'local/mobile-assets-test';
  rmSync(src, { recursive: true, force: true }); mkdirSync(src, { recursive: true });
  for (const h of HOT) writeFileSync(`${src}/hotkey-${h}.png`, solid(32, 32, MAGENTA));
  writeFileSync(`${src}/tap-marker.png`, solid(26, 26, [255, 255, 0])); writeFileSync(`${src}/long-press-ring.png`, solid(26, 26, [255, 128, 0]));
  writeFileSync(`${src}/stone-bg.png`, solid(44, 54, STONE)); writeFileSync(`${src}/stone-bg-selected.png`, solid(44, 54, SEL));
  const real = 'local/mobile-assets';
  if (existsSync(`${real}/manifest.json`)) { mkdirSync(`${src}/real`); for (const n of ['plugin-xp-overall', 'plugin-config', 'skill-attack']) cpSync(`${real}/${n}.png`, `${src}/real/${n}.png`); }
  else writeFileSync(`${src}/plugin-xp-overall.png`, solid(23, 22, [250, 200, 0]));
  importPack(src, out, { clean: true }); rmSync(src, { recursive: true, force: true });
  return out;
}
function server(dir: string): Promise<ChildProcess> {
  const c = spawn('bunx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { env: { ...process.env, PREVIEW_PORT: String(PORT), MOBILE_ASSETS_DIR: dir }, stdio: 'ignore' });
  return new Promise((res, rej) => { const t0 = Date.now(), poll = async () => { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) return res(c); } catch { /* not yet */ } if (Date.now() - t0 > 20000) return rej(new Error('preview did not start')); setTimeout(poll, 300); }; poll(); });
}
const hotHas = (p: Page, k: string, rgb: number[], sel = 'hot') => p.evaluate(([k, rgb, sel]) => { const c = document.querySelector<HTMLCanvasElement>(`[data-${sel}="${k}"] canvas`)!; const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if (d[i] === rgb[0] && d[i + 1] === rgb[1] && d[i + 2] === rgb[2] && d[i + 3] > 200) return true; return false; }, [k, rgb, sel] as const);

async function variant(tag: 'with' | 'without', dir: string, b: Awaited<ReturnType<typeof webkit.launch>>) {
  const srv = await server(dir);
  try {
    const ctx = await b.newContext({ ...devices['iPhone 14 Pro landscape'] }), p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e} @${e.stack?.split('\n')[0] ?? ''}`)); p.on('requestfailed', r => console.log(`INFO ${tag}: request failed ${r.url().slice(0, 100)} ${r.failure()?.errorText}`));
    p.on('console', m => m.type() === 'error' && !/favicon|manifest|404|Failed to load resource/.test(m.text()) && errors.push(`${tag}: ${m.text()}`));
    const base = `http://127.0.0.1:${PORT}/?debug&directlogin=1&mobilesafe=0,47,21,47`;
    await p.goto(base); await p.evaluate(() => { localStorage.removeItem('rs623-mobile-ui'); localStorage.removeItem('rs623-mobile'); }); await p.reload(); errors.length = 0; // the reload cancels the first page's config.json fetch (a harmless 'Load failed')
    await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 });
    await wait(p, 1200);
    const pack = tag === 'with';
    check(`${tag}: pack ${pack ? 'detected' : 'absent'}`, (await p.evaluate(() => (window as any).__overlay.available)) === pack);
    check(`${tag}: keyboard hotkey ${pack ? 'uses the pack icon' : 'keeps the code-drawn glyph'}`, (await hotHas(p, 'keyboard', MAGENTA)) === pack);
    await p.screenshot({ path: `local/mobile-assets-${tag}-login.png` });
    // log in through the touch flow
    const f = await p.evaluate(() => { const r = (window as any).__login.ui.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, k: r.width / (window as any).__login.ui.canvas.width }; });
    const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
    await p.touchscreen.tap(cx, cy + 56 * f.k); await wait(p, 300);
    await p.evaluate(() => (window as any).__mobile.keyboard.show()); await wait(p, 200);
    await p.keyboard.type('ico' + Math.floor(Math.random() * 1e5)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
    await p.evaluate(() => (window as any).__mobile.keyboard.hide());
    await p.touchscreen.tap(cx, cy + 149 * f.k);
    await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 });
    await p.waitForFunction(() => document.querySelectorAll('[data-stone]:not([style*="visibility: hidden"])').length >= 8, null, { timeout: 60000 }).catch(() => {});
    await wait(p, 2500);
    const stone = (n: string) => p.evaluate(n => { const c = document.querySelector<HTMLCanvasElement>(`[data-stone="${n}"] canvas`)!; const d = c.getContext('2d')!.getImageData(10, 10, 1, 1).data; return { w: c.width, h: c.height, px: [...d] }; }, n);
    await p.waitForFunction(() => { const c = document.querySelector<HTMLCanvasElement>('[data-stone="Inventory"] canvas'); return !!c && c.getContext('2d')!.getImageData(10, 10, 1, 1).data[3] > 0; }, null, { timeout: 20000 }).catch(() => {});
    const st = await stone('Inventory'), idle = await stone('Stats'), BLUE = STONE.concat(255).join(), GREEN = SEL.concat(255).join();
    check(`${tag}: stones ${pack ? 'drawn on the pack stone background (44x54); the open Inventory panel uses the selected one' : 'show the original 30x37 stone pixels'}`, pack ? st.w === 44 && st.h === 54 && st.px.join() === GREEN && idle.px.join() === BLUE : st.w === 30 && st.h === 37 && st.px[3] > 0, JSON.stringify({ st, idle }));
    if (pack) {
      const r = await p.locator('[data-stone="Worn Equipment"]').boundingBox(); if (r) await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await wait(p, 1200);
      const sel = await Promise.all(['Inventory', 'Worn Equipment'].map(stone));
      check('with: switching panels moves the selected pack background', sel[0].px.join() === BLUE && sel[1].px.join() === GREEN, JSON.stringify(sel));
    }
    // the painter's sprite lookup: id 4100 (skill-attack) resolves with a pack when the pack includes it
    const sp = await p.evaluate(async () => { const ui = (window as any).__view.ui; ui.painter.sprites.get(4100); await new Promise(r => setTimeout(r, 800)); const e = ui.painter.sprites.get(4100); return e ? { frames: e.frames.length, w: e.frames[0].width } : null; });
    const hasAttack = pack && existsSync('local/mobile-assets/skill-attack.png');
    check(`${tag}: painter sprite lookup for id 4100 ${hasAttack ? 'returns the pack sprite' : 'stays absent'}`, hasAttack ? sp?.frames === 1 && sp.w === 16 : sp === null, JSON.stringify(sp));
    await p.screenshot({ path: `local/mobile-assets-${tag}-world.png` });
    // plugin toolbar
    await p.locator('[data-hot="plugins"]').tap(); await wait(p, 600);
    const tb = await p.evaluate(() => ({ packCanvases: document.querySelectorAll('.rsb-tools canvas.rsb-pack').length, xp: !!document.querySelector('.rsb-tools [data-panel$="panel"] canvas.rsb-pack'), buttons: document.querySelectorAll('.rsb-tools button').length }));
    check(`${tag}: plugin toolbar ${pack ? 'shows pack icons (xp tracker + configuration)' : 'keeps text/gear icons'}`, pack ? tb.xp && tb.packCanvases >= 1 : tb.packCanvases === 0, JSON.stringify(tb));
    await p.screenshot({ path: `local/mobile-assets-${tag}-plugins.png` });
    // More menu quick row (settings/logout icons) and the long-press ring
    await p.locator('[data-hot="drawer-more"]').tap(); await wait(p, 500);
    check(`${tag}: More menu quick row ${pack ? 'uses the pack icons' : 'keeps the code-drawn glyphs'} (settings, logout)`, (await hotHas(p, 'settings', MAGENTA, 'quick')) === pack && (await hotHas(p, 'logout', MAGENTA, 'quick')) === pack);
    await p.locator('[data-hot="plugins"]').tap(); await wait(p, 300); await p.locator('[data-hot="plugins"]').tap(); await wait(p, 300);
    const st0 = await p.evaluate(() => { const r = document.getElementById('stage')!.getBoundingClientRect(); return { x: r.left + r.width / 3, y: r.top + r.height / 3 }; });
    await p.evaluate(([x, y]) => document.getElementById('stage')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 9, pointerType: 'touch', clientX: x, clientY: y, isPrimary: true })), [st0.x, st0.y] as const); await wait(p, 150);
    const ring = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-mobile-shell]')].some(e => e.tagName === 'CANVAS' && e.style.zIndex === '60' && e.style.display === 'block'));
    check(`${tag}: long-press ring ${pack ? 'shows while a finger is held' : 'is absent'}`, ring === pack);
    await p.evaluate(([x, y]) => document.getElementById('stage')!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 9, pointerType: 'touch', clientX: x, clientY: y, isPrimary: true })), [st0.x, st0.y] as const);
    await ctx.close();
  } finally { srv.kill(); }
}

await main(async () => {
  const dir = makePack();
  const b = await webkit.launch({ executablePath: WEBKIT, headless: true });
  await variant('without', 'local/_no-such-pack', b);
  await variant('with', dir, b);
  rmSync(dir, { recursive: true, force: true });
  return b;
}, 400000);
