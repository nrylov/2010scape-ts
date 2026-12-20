/** W04: original client dialogue chat head. usage: bun tests/media-ref-dialogue.ts -> local/w04/ref-dialogue-*.png */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
import { inflateSync } from 'node:zlib';
const REF_URL = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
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
    if (c.yellow > 12 && c.minX < 56 && (attackable ? c.yellow + c.green > 120 : c.green < 20)) { if (process.env.DEBUG_SCAN) console.log('npc hover', x, y, JSON.stringify(c)); return { x, y }; }
  }
  return null;
}


import { readFileSync, writeFileSync } from 'node:fs';
const user = 'w04rd' + Math.floor(Math.random() * 1e5);
const d = JSON.parse(readFileSync('local/data/players/menutgt.json', 'utf8')); d.name = user; d.rights = 2; d.x = 3222; d.y = 3219; d.plane = 0; writeFileSync(`local/data/players/${user}.json`, JSON.stringify(d));
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: W, height: H } });
await p.goto(REF_URL); await sleep(22000);
await p.mouse.click(CX, CY + 33); await sleep(3500);
await p.mouse.click(CX - 51, CY + 39); await sleep(10000);
await p.mouse.click(CX, CY + 55); await p.keyboard.type(user, { delay: 80 });
await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await sleep(300);
await p.keyboard.press('Enter'); await sleep(10000);
await p.mouse.click(CX - 60, CY + 210); await sleep(10000);
const npc = await scanNpc(p, false);
console.log('npc', npc);
if (npc) {
  await p.mouse.click(npc.x, npc.y); await sleep(5000);
  await p.screenshot({ path: 'local/w04/ref-dialogue-1.png' });
  await p.keyboard.press('Space'); await sleep(2500);
  await p.screenshot({ path: 'local/w04/ref-dialogue-2.png' });
}
await b.close();
