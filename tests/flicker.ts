/**
 * Flicker detector (WebKit): renders consecutive frames of fixed and slowly moving camera poses through the renderer harness
 * (render.html, needs the dev server for the map keys) and counts flickering pixels per location, attributed to a cause.
 *
 *   usage: bun tests/flicker.ts [baseUrl] [onlyLocation]   (base: a dev server, e.g. vite on 59345; OUT=local/flicker, SCEN=, T=, WALK=, DUMP=1, EXP=js, GAME=url)
 *
 * Scenarios per location (MSAA/quality = high, 960x600 backbuffer):
 *   frozen  12 frames, same time and pose: any changed pixel is non-determinism (texture paging, async swaps)
 *   time    24 frames, pose fixed, clock +16.7 ms per frame: water/material animation must change smoothly
 *   orbit   24 frames, yaw +0.0012 rad per frame (sub-pixel to ~1 px motion), clock frozen
 *   dolly   24 frames, focus +0.006 tile per frame along x (walking follow camera), clock frozen
 * A pixel flickers when its luminance spikes: |L[i]-L[i-1]| > T and |L[i+1]-L[i]| > T with opposite signs (an edge sweeping
 * across a pixel is one step, a surface toggling back and forth is a spike). Each spike is attributed with two extra debug
 * renders of the same frame (u_debug 2 = material/flags id, 4 = linear eye depth of the winning fragment):
 *   zfight   the winning surface id toggles while both surfaces lie at (almost) the same depth (< 0.4 % of the distance)
 *   edge     the id toggles between surfaces at different depths (sub-pixel geometry / silhouette aliasing)
 *   shading  same surface on all three frames, colour spikes (texture sampling / lighting / animation)
 * Output: per location/scenario counts, the 6 densest 32x32 screen cells with their dominant cause, tile and material ids,
 * and PNGs of the first frame with flickering pixels marked (OUT dir, ignored).
 */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';

const base = process.argv[2] ?? 'http://127.0.0.1:59345/render.html';
const only = process.argv[3];
const out = process.env.OUT ?? 'local/flicker';
mkdirSync(out, { recursive: true });

interface Loc { name: string; rx: number; ry: number; x: number; y: number; yaw: number; pitch: number; dist: number }
const LOCATIONS: Loc[] = [
  { name: 'lumbridge', rx: 50, ry: 50, x: 3222.5, y: 3218.5, yaw: 0.6, pitch: 0.55, dist: 1500 },
  { name: 'lumbridge-river', rx: 50, ry: 50, x: 3240.5, y: 3230.5, yaw: 1.9, pitch: 0.45, dist: 1400 },
  // path tiles (ground overlays: dirt / cobble), camera close and low like the follow camera of a walking player
  { name: 'lumbridge-path', rx: 50, ry: 50, x: 3236.5, y: 3220.5, yaw: 0.2, pitch: 0.42, dist: 900 },
  { name: 'draynor-path', rx: 48, ry: 50, x: 3093.5, y: 3250.5, yaw: 5.6, pitch: 0.45, dist: 900 },
  { name: 'lumbridge-decor', rx: 50, ry: 50, x: 3213.5, y: 3253.5, yaw: 0.4, pitch: 0.45, dist: 800 }, // floor decorations (loc 45303, shape 22) on the ground
  { name: 'varrock-path', rx: 50, ry: 53, x: 3212.5, y: 3420.5, yaw: 0.0, pitch: 0.42, dist: 900 },
  { name: 'varrock', rx: 50, ry: 53, x: 3212.5, y: 3428.5, yaw: 0.3, pitch: 0.5, dist: 1600 },
  { name: 'draynor-water', rx: 48, ry: 50, x: 3088.5, y: 3236.5, yaw: 3.4, pitch: 0.4, dist: 1600 },
  { name: 'falador', rx: 46, ry: 52, x: 2965.5, y: 3380.5, yaw: 0.9, pitch: 0.5, dist: 1600 },
  // login title scene square 37_69 (around 2398,4447), low free camera like the scripted title camera
  { name: 'title', rx: 37, ry: 69, x: 2398.5, y: 4447.5, yaw: 2.2, pitch: 0.3, dist: 1800 },
];
const dump = !!process.env.DUMP;
const game = process.env.GAME;
// GAME mode locations: TELE="name:x:y;..." teleports with the developer console (backquote, `tele x y`; needs rights) before measuring
if (game) LOCATIONS.splice(0, LOCATIONS.length, ...(process.env.TELE ?? 'game-spawn:0:0').split(';').map(t => { const [name, x, y] = t.split(':'); return { name, rx: 0, ry: 0, x: Number(x), y: Number(y), yaw: 0.3, pitch: 0.42, dist: 900 }; }));
const SCEN = (process.env.SCEN ?? 'frozen,time,orbit,dolly').split(',');

const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const browser = await webkit.launch({ executablePath: exe });
const summary: string[] = [];

for (const loc of LOCATIONS) {
  if (only && loc.name !== only) continue;
  const page = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  if (game) {
    // the real game client (GAME=url of index.html): log in a fresh account on the scratch server, then take over its scene
    await page.goto(`${game}?debug&directlogin=1&quality=high`);
    await page.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 120000 });
    await page.waitForTimeout(3000);
    await page.mouse.click(480, 300 + 56); await page.keyboard.type('flk' + Math.floor(Math.random() * 1e5)); await page.keyboard.press('Tab'); await page.keyboard.type('secret12');
    await page.mouse.click(480, 300 + 149);
    await page.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 60000 });
    await page.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
    await page.waitForTimeout(8000);
    if (loc.x) { await page.keyboard.press('Backquote'); await page.waitForTimeout(500); await page.keyboard.type(`tele ${loc.x} ${loc.y}`); await page.keyboard.press('Enter'); await page.waitForTimeout(500); await page.keyboard.press('Backquote'); }
    await page.waitForTimeout(12000);
    await page.evaluate(l => { const s = (window as any).__scene; s.setCamera({ pitch: l.pitch, distance: l.dist }); /* the game keeps running its own loop (live-* scenarios) */ (window as any).__ready = true; }, loc);
  } else await page.goto(`${base}?still&quality=high&rx=${loc.rx}&ry=${loc.ry}&x=${loc.x}&y=${loc.y}&yaw=${loc.yaw}&pitch=${loc.pitch}&dist=${loc.dist}`);
  await page.waitForFunction(() => (window as any).__ready || (window as any).__bootError, null, { timeout: 180000 });
  const be = await page.evaluate(() => (window as any).__bootError);
  if (be) { console.log(loc.name, 'BOOT ERROR', be); await page.close(); continue; }
  // optional experiment (EXP env): JS run in the page with Q = the quality presets, s = the scene, before the scenarios
  if (process.env.EXP) await page.evaluate(async src => { const s = (window as any).__scene; new Function('Q', 's', src)(s.constructor.presets, s); }, process.env.EXP);
  // let the texture queue and roof removal settle
  await page.evaluate(async () => { const s = (window as any).__scene; for (let i = 0; i < 40; i++) { s.render(1000); await new Promise(r => setTimeout(r, 100)); } });
  for (const scen of SCEN) {
    if (scen === 'live-rotate') await page.keyboard.down('ArrowLeft');
    if (scen === 'live-walk') await page.mouse.click(480 * 0.53, 300 * 0.35); // walk towards the top of the viewport
    const res = await page.evaluate(async ({ scen, loc, dump, thr, walk }) => {
      const s = (window as any).__scene, gl: WebGL2RenderingContext = s.gl;
      const w = s.canvas.width, h = s.canvas.height, n = w * h;
      const cam0 = s.getCamera();
      const N = scen === 'frozen' ? 12 : 24, T = thr;
      const rgba = new Uint8Array(n * 4);
      const read = (mode: number, t: number) => {
        if (live && !mode) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba); return; }
        s.debugMode = mode;
        const pd = s.particles.draw; if (mode) s.particles.draw = () => {};
        s.render(t); s.particles.draw = pd; s.debugMode = 0;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      };
      const toPng = (px: Uint8Array, w: number, h: number) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d')!; const img = g.createImageData(w, h);
        for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
        for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255; g.putImageData(img, 0, 0); return cv.toDataURL('image/png'); };
      const dumps: string[] = [];
      const tex = scen === 'texel' || scen.startsWith('live');
      const seen = tex ? new Uint8Array(1 << 24) : new Uint8Array(0), tmin = tex ? new Uint8Array(1 << 24).fill(255) : seen, tmax = tex ? new Uint8Array(1 << 24) : seen, lastKey = new Int32Array(n).fill(-1);
      const L: Float32Array[] = [], ID: Uint32Array[] = [], D: Float32Array[] = [];
      const count = new Uint16Array(n), cause = new Uint16Array(n * 3); // zfight, edge, shading
      const first = new Uint8Array(n * 4);
      let changedFrozen = 0;
      const ref = new Uint8Array(n * 4);
      const live = scen.startsWith('live');
      const origRender = s.render.bind(s);
      const nextFrame = () => new Promise<number>(res => { s.render = (t: number) => { s.render = origRender; origRender(t); res(t); }; });
      // live-orbit / live-pan: the game's own camera pose each frame plus a slow controlled turn / sideways drift of the free camera
      const hook0 = s.cameraHook; let k = 0;
      if (scen === 'live-orbit' || scen === 'live-pan') s.cameraHook = (t: number) => { hook0?.(t); const fc = s.freeCamera; if (fc) { if (scen === 'live-orbit') fc.yaw += k * 0.0012; else { fc.x += k * Math.cos(fc.yaw) * 0.8; fc.z -= k * Math.sin(fc.yaw) * 0.8; } } };
      if (live) { for (let i = 0; i < 10; i++) await nextFrame(); }
      for (let i = 0; i < N; i++) {
        k = i;
        const t = live ? await nextFrame() : scen === 'time' ? 2000 + i * 16.667 : 2000;
        if (scen === 'orbit') s.setCamera({ yaw: cam0.yaw + i * 0.0012 });
        if (scen === 'dolly' || scen === 'texel') s.setCamera({ x: cam0.x + i * walk, yaw: cam0.yaw + (scen === 'texel' ? i * 0.004 : 0) });
        read(0, t);
        if (i === 0) { first.set(rgba); ref.set(rgba); }
        if (dump && i >= 4 && i < 8) dumps.push(toPng(rgba, w, h));
        if (scen === 'frozen') { if (i) for (let p = 0; p < n * 4; p += 4) if (rgba[p] !== ref[p] || rgba[p + 1] !== ref[p + 1] || rgba[p + 2] !== ref[p + 2]) changedFrozen++; continue; }
        const l = new Float32Array(n); for (let p = 0; p < n; p++) l[p] = 0.3 * rgba[p * 4] + 0.59 * rgba[p * 4 + 1] + 0.11 * rgba[p * 4 + 2];
        read(2, t); if (dump && i >= 4 && i < 8) dumps.push(toPng(rgba, w, h)); const id = new Uint32Array(n); for (let p = 0; p < n; p++) id[p] = rgba[p * 4] | (rgba[p * 4 + 1] << 8) | (rgba[p * 4 + 2] << 16);
        if (tex) { read(5, t); for (let p = 0; p < n; p++) { const id0 = rgba[p * 4] | (rgba[p * 4 + 1] << 8) | (rgba[p * 4 + 2] << 16); if (!id0) continue; const v = l[p] | 0; if (seen[id0] < 255) seen[id0]++; if (v < tmin[id0]) tmin[id0] = v; if (v > tmax[id0]) tmax[id0] = v; lastKey[p] = id0; } }
        read(4, t); const d = new Float32Array(n); for (let p = 0; p < n; p++) d[p] = (rgba[p * 4] | (rgba[p * 4 + 1] << 8) | (rgba[p * 4 + 2] << 16)) / 1024;
        L.push(l); ID.push(id); D.push(d); if (L.length > 3) { L.shift(); ID.shift(); D.shift(); }
        if (L.length < 3) continue;
        const [a, b, c] = L, [ia, ib, ic] = ID, [da, db, dc] = D;
        for (let p = 0; p < n; p++) {
          const d1 = b[p] - a[p], d2 = c[p] - b[p];
          if (!(Math.abs(d1) > T && Math.abs(d2) > T && (d1 > 0) !== (d2 > 0))) continue;
          count[p]++;
          if (ia[p] === ib[p] && ib[p] === ic[p]) cause[p * 3 + 2]++;
          else { const dz = Math.min(Math.abs(db[p] - da[p]), Math.abs(db[p] - dc[p])); if (dz < 0.004 * Math.max(db[p], 1) + 0.5) cause[p * 3]++; else cause[p * 3 + 1]++; }
        }
      }
      if (!live) s.setCamera(cam0); s.cameraHook = hook0;
      if (tex && !live) { // pixels of the last frame whose surface point (texel) changed luminance by more than 48 over the frames it was seen in
        let unstable = 0, ground = 0, textured = 0; const lastIdT = ID[ID.length - 1];
        for (let p = 0; p < n; p++) { const k = lastKey[p]; if (k < 0 || seen[k] < 4) continue; textured++; if (tmax[k] - tmin[k] > 48) { unstable++; if ((lastIdT[p] >> 16) & 4) ground++; first[p * 4] = 255; first[p * 4 + 1] = 0; first[p * 4 + 2] = 255; } }
        return { scen, flicker: unstable, ground, events: textured, causes: [0, 0, 0], cells: [], png: toPng(first, w, h), dumps };
      }
      if (scen === 'frozen') return { scen, flicker: changedFrozen, ground: 0, events: 0, causes: [0, 0, 0], cells: [], png: '', dumps };
      // flickering pixel = >= 2 spikes; cells of 32x32
      let flicker = 0, ground = 0; const causes = [0, 0, 0]; const cs = 32, gw = Math.ceil(w / cs), cells = new Map<number, { n: number; c: number[]; ids: Map<number, number> }>();
      const lastId = ID[ID.length - 1];
      for (let p = 0; p < n; p++) {
        if (count[p] < 2) continue;
        flicker++; if ((lastId[p] >> 16) & 4) ground++;
        const k = cause.subarray(p * 3, p * 3 + 3); let m = 0; for (let j = 1; j < 3; j++) if (k[j] > k[m]) m = j; causes[m]++;
        const x = p % w, y = h - 1 - Math.floor(p / w), key = Math.floor(y / cs) * gw + Math.floor(x / cs);
        const cell = cells.get(key) ?? { n: 0, c: [0, 0, 0], ids: new Map() }; cell.n++; cell.c[m]++;
        const id = lastId[p]; cell.ids.set(id, (cell.ids.get(id) ?? 0) + 1); cells.set(key, cell);
        first[p * 4] = 255; first[p * 4 + 1] = 0; first[p * 4 + 2] = 255;
      }
      s.render(2000);
      const top = [...cells.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 6).map(([key, cell]) => {
        const cx = (key % gw) * cs + cs / 2, cy = Math.floor(key / gw) * cs + cs / 2;
        const tile = s.screenToTile(cx * (s.canvas.clientWidth / w), cy * (s.canvas.clientHeight / h));
        const ids = [...cell.ids.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => { const mat = (id & 0xffff) - 1, fl = id >> 16; return `mat${mat}${fl & 1 ? ':water' : ''}${fl & 4 ? ':ground' : ''}${fl >> 3 ? ':blend' : ''}`; });
        return { px: [cx, cy], n: cell.n, cause: ['zfight', 'edge', 'shading'][cell.c.indexOf(Math.max(...cell.c))], tile: tile ? `${tile.x},${tile.y}` : '-', ids };
      });
      // marked image (flip rows)
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d')!; const img = g.createImageData(w, h);
      for (let y = 0; y < h; y++) img.data.set(first.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
      g.putImageData(img, 0, 0);
      let events = 0; for (let p = 0; p < n; p++) events += count[p];
      let texelUnstable = 0, texelGround = 0; const tmark = new Uint8Array(ref); if (tex) for (let p = 0; p < n; p++) { const k = lastKey[p]; if (k >= 0 && seen[k] >= 4 && tmax[k] - tmin[k] > 48) { texelUnstable++; tmark[p * 4] = 255; tmark[p * 4 + 1] = 0; tmark[p * 4 + 2] = 255; if ((lastId[p] >> 16) & 4) texelGround++; } }
      if (tex) dumps.push(toPng(tmark, w, h));
      return { scen, flicker, ground, texelUnstable, texelGround, events, causes, cells: top, png: cv.toDataURL('image/png'), dumps };
    }, { scen, loc, dump, thr: Number(process.env.T ?? 24), walk: Number(process.env.WALK ?? 0.006) });
    if (scen === 'live-rotate') await page.keyboard.up('ArrowLeft');
    const line = `${loc.name.padEnd(16)} ${res.scen.padEnd(6)} flickerPx=${String(res.flicker).padStart(6)}` + (res.scen === 'frozen' ? ' (changed pixel-frames)' : res.scen === 'texel' ? ` unstable texels (range>48) ground=${res.ground} of ${res.events} tracked` : ` ground=${res.ground} events=${res.events} zfight=${res.causes[0]} edge=${res.causes[1]} shading=${res.causes[2]}${(res as any).texelUnstable !== undefined && res.scen.startsWith('live') ? ` texelUnstable=${(res as any).texelUnstable} (ground ${(res as any).texelGround})` : ''}`);
    console.log(line); summary.push(line);
    for (const c of res.cells) console.log('    cell', JSON.stringify(c));
    res.dumps.forEach((d: string, i: number) => writeFileSync(`${out}/${loc.name}-${res.scen}-f${i}.png`, Buffer.from(d.split(',')[1], 'base64')));
    if (res.png) writeFileSync(`${out}/${loc.name}-${res.scen}.png`, Buffer.from(res.png.split(',')[1], 'base64'));
  }
  if (errors.length) console.log('  page errors', errors.slice(0, 3));
  await page.close();
}
console.log('\n== summary ==\n' + summary.join('\n'));
await browser.close();
