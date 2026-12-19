/** Reference parity capture. usage: bun tests/ref-shot.ts [ref|ours|diff|all]   (default all)
 *  ref  : ORIGINAL 623 client (tools/ref-client.sh start, :59340)  -> local/ref/<case>.png
 *  ours : our client (preview :59331)                               -> local/ours/<case>.png
 *  diff : side-by-side composites (ref | ours)                      -> local/diff/<case>.png
 *  Both stacks talk to the scratch server on :59310. Viewport 1024x768, WebKit. See docs/parity/REFERENCE.md. */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
import { inflateSync } from 'node:zlib';
import { mkdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const REF_URL = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
const OURS_URL = process.env.OURS_URL ?? 'http://127.0.0.1:59331/?debug';
const mode = process.argv[2] ?? 'all';
const W = 1024, H = 768, CX = W / 2, CY = H / 2;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Minimal 8-bit non-interlaced PNG decoder (RGB/RGBA) for pixel probes of Playwright screenshots. */
function decodePng(png: Buffer) {
  let o = 8, w = 0, h = 0, ct = 0; const idat: Buffer[] = [];
  while (o < png.length) {
    const len = png.readUInt32BE(o), type = png.toString('ascii', o + 4, o + 8), d = png.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } else if (type === 'IDAT') idat.push(d);
    o += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      out[y * stride + x] = (raw[src + x] + pred) & 255;
    }
  }
  return { w, h, bpp, data: out };
}
/** Counts NPC-name yellow / level green pixels in the top-left mouse-over line; minX < 56 means the verb is Attack/Talk-to
 *  (an NPC), while other players read 'Walk here <name>' (name starts further right). */
async function hoverColours(p: Page) {
  const img = decodePng(await p.screenshot({ clip: { x: 0, y: 0, width: 320, height: 22 } }));
  let yellow = 0, green = 0, minX = 999;
  for (let i = 0; i < img.w * img.h; i++) {
    const r = img.data[i * img.bpp], g = img.data[i * img.bpp + 1], b = img.data[i * img.bpp + 2];
    const px = i % img.w;
    if (r > 200 && g > 200 && b < 80) { yellow++; minX = Math.min(minX, px); } else if (g > 150 && r < 140 && b < 70 && g > r + 40) { green++; minX = Math.min(minX, px); }
  }
  return { yellow, green, minX };
}
/** Hover-scans the 3D view for an NPC (yellow name; attackable ones also show a green level). */
async function scanNpc(p: Page, attackable: boolean) {
  for (let y = 200; y < 560; y += 30) for (let x = 40; x < 800; x += 30) {
    await p.mouse.move(x, y); await sleep(25);
    const c = await hoverColours(p);
    if (c.yellow > 12 && c.minX < 56 && (!attackable || c.yellow + c.green > 120)) { if (process.env.DEBUG_SCAN) console.log('npc hover', x, y, JSON.stringify(c)); return { x, y }; }
  }
  return null;
}

const base = (dir: string) => { mkdirSync(`local/${dir}`, { recursive: true }); return (name: string) => `local/${dir}/${name}.png`; };
const done: string[] = [];

async function newPage(b: Awaited<ReturnType<typeof webkit.launch>>) {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  p.on('pageerror', e => console.log('pageerror', String(e).slice(0, 160)));
  return p;
}

async function runRef(b: Awaited<ReturnType<typeof webkit.launch>>) {
  const out = base('ref'), p = await newPage(b), shot = async (n: string) => { await p.screenshot({ path: out(n) }); done.push('ref/' + n); };
  await p.goto(REF_URL); await sleep(22000);                       // engine + cache bootstrap, then Auto Setup prompt
  await shot('00-autosetup');
  await p.mouse.click(CX, CY + 33); await sleep(3500);             // Auto Setup
  await p.mouse.click(CX - 51, CY + 39); await sleep(10000);       // "Yes" keep display setting
  await shot('01-login');
  await p.mouse.click(CX, CY + 55); await p.keyboard.type('refqa' + Math.floor(Math.random() * 1e4), { delay: 80 });
  await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await sleep(300);
  await shot('01b-login-filled');
  await p.keyboard.press('Enter'); await sleep(10000);
  await shot('02-lobby');
  await p.mouse.click(CX - 60, CY + 210); await sleep(10000);      // Click Here To Play
  await shot('03-world');
  const skip = process.env.ONLY === 'combat';                         // ONLY=combat: log in and jump to the combat case
  // side tabs: resizable bottom stone row, x = first..last icon, y = 748 (16 stones)
  if (!skip) {
  const tabsX = [559, 589, 618, 648, 679, 708, 738, 768, 798, 828, 858, 888, 918, 948, 977, 1008];
  for (const [i, x] of tabsX.entries()) { await p.mouse.click(x, 748); await sleep(600); await shot(`04-tab-${String(i).padStart(2, '0')}`); }
  await p.mouse.click(tabsX[4], 748); await sleep(400);
  await p.mouse.click(120, 732); await sleep(300);                  // focus the chat input line (Enter alone opened Quick Chat)
  await p.keyboard.type('hello world', { delay: 40 }); await sleep(300); await shot('05-chat-typing');
  await p.keyboard.press('Enter'); await sleep(1500); await shot('06-chat-sent');
  await p.mouse.click(400, 520, { button: 'right' }); await sleep(700); await shot('07-menu-ground'); await p.keyboard.press('Escape'); await p.mouse.move(520, 600); await sleep(500);
  await p.mouse.click(300, 395, { button: 'right' }); await sleep(700); await shot('08-menu-object'); await p.mouse.move(520, 600); await sleep(500);
  const npc = await scanNpc(p, false);
  if (npc) { await p.mouse.click(npc.x, npc.y, { button: 'right' }); await sleep(700); await shot('09-menu-npc'); await p.mouse.move(520, 600); await sleep(500); } else console.log('ref: no NPC found for menu-npc');
  await p.mouse.click(450, 560); await sleep(1200); await shot('10-walk-mid'); await sleep(3500); await shot('11-walk-end');
  }
  // combat: rotate the camera until an attackable NPC (green level in the hover line) is in view, attack via the default left click
  await p.mouse.click(480, 590); await sleep(6000);                // walk south towards the Lumbridge courtyard rats
  let target = null as { x: number; y: number } | null;
  for (let i = 0; i < 4 && !target; i++) { target = await scanNpc(p, true); if (!target) { await p.keyboard.down('ArrowLeft'); await sleep(1100); await p.keyboard.up('ArrowLeft'); if (process.env.DEBUG_SCAN) await p.screenshot({ path: `local/ref/rot-${i}.png` }); } }
  if (target) {
    await p.mouse.click(target.x, target.y); await sleep(1500);
    for (const [i, t] of [0, 1500, 1500, 1500].entries()) { await sleep(t); await shot(`12-combat-${i}`); }
  } else console.log('ref: no attackable NPC found');
  await p.close();
}

async function runOurs(b: Awaited<ReturnType<typeof webkit.launch>>) {
  const out = base('ours'), p = await newPage(b), shot = async (n: string) => { await p.screenshot({ path: out(n) }); done.push('ours/' + n); };
  const status = () => p.evaluate(() => document.getElementById('status')!.textContent);
  await p.goto(OURS_URL); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await sleep(800);
  await shot('01-login');
  await p.mouse.click(512, 438); await p.keyboard.type('oursqa' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await sleep(300);
  await shot('01b-login-filled');
  await p.mouse.click(512, 533);                                    // our client logs straight into the world (no lobby stage)
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
  await sleep(5000); await shot('03-world');
  const tabsX = [718, 758, 798, 838, 878, 918, 958, 998];
  for (const [row, y] of [[0, 298], [1, 697]] as const) for (const [i, x] of tabsX.entries()) { await p.mouse.click(x, y); await sleep(600); await shot(`04-tab-${String(row * 8 + i).padStart(2, '0')}`); }
  await p.mouse.click(878, 697); await sleep(400);
  await p.keyboard.press('Enter'); await p.keyboard.type('hello world'); await sleep(300); await shot('05-chat-typing');
  await p.keyboard.press('Enter'); await sleep(1500); await shot('06-chat-sent');
  await p.mouse.click(400, 520, { button: 'right' }); await sleep(700); await shot('07-menu-ground'); await p.keyboard.press('Escape'); await p.mouse.move(520, 600); await sleep(500);
  await p.mouse.click(300, 395, { button: 'right' }); await sleep(700); await shot('08-menu-object'); await p.mouse.move(520, 600); await sleep(500);
  const npcAt = (id: number) => p.evaluate((id) => { const v = (window as any).__view, sc = v.scene, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(); let best: any = null, bd = 1e9; for (const n of w.npcs.values() as any) { if (n.id !== id) continue; const s = sc.tileToScreen(n.x + 0.5, n.y + 0.5, 45); const d = Math.hypot(n.x - w.x, n.y - w.y); if (s && d < bd) { bd = d; best = { x: r.left + s.x, y: r.top + s.y }; } } return best; }, id);
  const hans = await npcAt(0);
  if (hans) { await p.mouse.move(hans.x, hans.y); await sleep(300); await p.mouse.click(hans.x, hans.y, { button: 'right' }); await sleep(700); await shot('09-menu-npc'); await p.mouse.move(520, 600); await sleep(500); } else console.log('ours: Hans not on screen');
  await p.mouse.click(450, 560); await sleep(1200); await shot('10-walk-mid'); await sleep(3500); await shot('11-walk-end');
  const rat = await p.evaluate(() => { const s = (window as any).__session, w = s.world; const n: any = [...w.npcs.values()].filter((m: any) => m.id === 47).sort((a: any, b: any) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y))[0]; if (n) s.walk(n.x, n.y + 2); return !!n; });
  if (rat) {
    await sleep(5000); const at = await npcAt(47);
    if (at) { await p.mouse.move(at.x, at.y); await sleep(300); await p.mouse.click(at.x, at.y); await sleep(1500); for (const [i, t] of [0, 1500, 1500, 1500].entries()) { await sleep(t); await shot(`12-combat-${i}`); } } else console.log('ours: rat not on screen');
  } else console.log('ours: no rat');
  void status; await p.close();
}

function composite() {
  if (!existsSync('local/ref') || !existsSync('local/ours')) return;
  mkdirSync('local/diff', { recursive: true });
  const py = `
import os,sys
from PIL import Image, ImageDraw
names=sorted({f[:-4] for f in os.listdir('local/ref') if f.endswith('.png')}|{f[:-4] for f in os.listdir('local/ours') if f.endswith('.png')})
n=0
for name in names:
    if not name[:2].isdigit(): continue
    ims=[]
    for d in ('ref','ours'):
        f=f'local/{d}/{name}.png'
        ims.append(Image.open(f).convert('RGB') if os.path.exists(f) else Image.new('RGB',(1024,768),(40,40,40)))
    c=Image.new('RGB',(2056,792),(20,20,20)); c.paste(ims[0],(0,24)); c.paste(ims[1],(1032,24))
    d=ImageDraw.Draw(c); d.text((6,6),'ORIGINAL 623 (ref) - '+name,fill=(255,255,0)); d.text((1038,6),'OURS - '+name+('' if os.path.exists(f'local/ours/{name}.png') else ' (n/a)'),fill=(0,255,255))
    c.save(f'local/diff/{name}.png'); n+=1
print('composites',n)`;
  const r = spawnSync('python3', ['-c', py], { encoding: 'utf8' }); console.log(r.stdout.trim(), r.stderr.trim());
}

if (mode !== 'diff') {
  const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
  try {
    if (mode === 'ref' || mode === 'all') await runRef(b);
    if (mode === 'ours' || mode === 'all') await runOurs(b);
  } finally { await b.close(); }
}
composite();
console.log(done.length + ' captures');
