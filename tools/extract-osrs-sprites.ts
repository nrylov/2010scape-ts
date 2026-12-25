/**
 * Reads sprites (archive 8) from a local OSRS flat-file cache (read only) and writes PNGs to ignored local/mobile-assets-src/.
 *   bun tools/extract-osrs-sprites.ts [--cache <dir>] [--out local/mobile-assets-src] [--ids 1612-1621,1018] [--list] [--sheet <png>]
 * Default cache: ~/Repositories/newserver/caches/osrs-243_2026-11-26 (pristine Jagex OSRS cache). Output files are named
 * `<group>-<frame>.png` (group id = OSRS SpriteID), plus the named aliases in NAMED below, which tools/import-mobile-assets.ts maps
 * to pack names. Jagex art: the output is never committed (local/ is git-ignored); this tool only reads the cache.
 */
import { existsSync, mkdirSync, openSync, readSync, closeSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { gunzipSync, deflateSync } from 'node:zlib';
import { bunzip2 } from '../src/cache/bzip2.ts';
import { decodeSprites } from '../src/ui/sprite.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const root = resolve(import.meta.dir, '..');
const cacheDir = opt('--cache') ?? join(homedir(), 'Repositories/newserver/caches/osrs-243_2026-11-26');
const outDir = resolve(opt('--out') ?? join(root, 'local/mobile-assets-src'));
if (!outDir.startsWith(join(root, 'local') + '/')) throw new Error('output must be under local/');

function readGroup(index: number, group: number): Uint8Array | undefined {
  const idxPath = join(cacheDir, index === 255 ? 'main_file_cache.idx255' : `main_file_cache.idx${index}`);
  if (!existsSync(idxPath)) return undefined;
  const fi = openSync(idxPath, 'r');
  const e = Buffer.alloc(6);
  const n = readSync(fi, e, 0, 6, group * 6); closeSync(fi);
  if (n < 6) return undefined;
  const len = (e[0] << 16) | (e[1] << 8) | e[2]; let sector = (e[3] << 16) | (e[4] << 8) | e[5];
  if (!len || !sector) return undefined;
  const fd = openSync(join(cacheDir, 'main_file_cache.dat2'), 'r');
  const out = Buffer.alloc(len); let got = 0, part = 0;
  const big = group > 65535, hdr = big ? 10 : 8, buf = Buffer.alloc(520);
  while (got < len) {
    readSync(fd, buf, 0, 520, sector * 520);
    const next = (buf[big ? 6 : 4] << 16) | (buf[big ? 7 : 5] << 8) | buf[big ? 8 : 6];
    const cnt = (buf[big ? 4 : 2] << 8) | buf[big ? 5 : 3];
    if (cnt !== part) throw new Error(`sector chain mismatch ${index}/${group}`);
    const take = Math.min(520 - hdr, len - got);
    buf.copy(out, got, hdr, hdr + take); got += take; sector = next; part++;
  }
  closeSync(fd);
  return out;
}

function container(raw: Uint8Array): Uint8Array {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const comp = raw[0], clen = dv.getUint32(1);
  if (comp === 0) return raw.subarray(5, 5 + clen);
  const ulen = dv.getUint32(5), payload = raw.subarray(9, 9 + clen);
  if (comp === 1) return bunzip2(payload, ulen);
  if (comp === 2) return new Uint8Array(gunzipSync(payload));
  throw new Error(`unknown compression ${comp}`);
}

function groupIds(): number[] {
  const t = container(readGroup(255, 8)!); let p = 0;
  const proto = t[p++]; if (proto >= 6) p += 4; p++;
  const u16 = () => (t[p++] << 8) | t[p++];
  const smart = () => (t[p] & 0x80 ? (((t[p++] & 0x7f) << 24) | (t[p++] << 16) | (t[p++] << 8) | t[p++]) : u16());
  const count = proto >= 7 ? smart() : u16(); let id = 0; const ids: number[] = [];
  for (let i = 0; i < count; i++) { id += proto >= 7 ? smart() : u16(); ids.push(id); }
  return ids;
}

function crc(b: Uint8Array) { let c, x = ~0; for (let i = 0; i < b.length; i++) { c = (x ^ b[i]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; x = (x >>> 8) ^ c; } return ~x >>> 0; }
export function png(w: number, h: number, argb: Uint32Array): Uint8Array {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = argb[y * w + x], o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = (v >> 16) & 255; raw[o + 1] = (v >> 8) & 255; raw[o + 2] = v & 255; raw[o + 3] = v >>> 24; }
  const chunk = (t: string, d: Uint8Array) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); b.set(d, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]);
}

/** Reference table of an archive: group ids -> file ids (needed to split multi-file groups such as interfaces, archive 3). */
function refTable(archive: number): Map<number, number[]> {
  const t = container(readGroup(255, archive)!); let p = 0;
  const proto = t[p++]; if (proto >= 6) p += 4;
  const flags = t[p++];
  const u16 = () => (t[p++] << 8) | t[p++], i32 = () => { const v = (t[p] << 24) | (t[p + 1] << 16) | (t[p + 2] << 8) | t[p + 3]; p += 4; return v; };
  const smart = () => (t[p] & 0x80 ? i32() & 0x7fffffff : u16());
  const count = proto >= 7 ? smart() : u16(); let id = 0; const ids: number[] = [];
  for (let i = 0; i < count; i++) { id += proto >= 7 ? smart() : u16(); ids.push(id); }
  if (flags & 1) p += 4 * count;
  p += 4 * count; // crcs
  if (flags & 8) p += 4 * count;
  if (flags & 2) p += 64 * count;
  if (flags & 4) p += 8 * count;
  p += 4 * count; // versions
  const counts = ids.map(() => (proto >= 7 ? smart() : u16()));
  const out = new Map<number, number[]>();
  ids.forEach((g, i) => { let f = 0; const files: number[] = []; for (let k = 0; k < counts[i]; k++) { f += proto >= 7 ? smart() : u16(); files.push(f); } out.set(g, files); });
  return out;
}

function splitGroup(data: Uint8Array, files: number[]): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  if (files.length === 1) { out.set(files[0], data); return out; }
  const chunks = data[data.length - 1], dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let tp = data.length - 1 - chunks * files.length * 4; const sizes: number[][] = [];
  const total = files.map(() => 0);
  for (let c = 0; c < chunks; c++) { let acc = 0; const row: number[] = []; files.forEach((_, f) => { acc += dv.getInt32(tp); tp += 4; row.push(acc); total[f] += acc; }); sizes.push(row); }
  const bufs = files.map((_, f) => new Uint8Array(total[f])), fill = files.map(() => 0); let pos = 0;
  for (let c = 0; c < chunks; c++) files.forEach((_, f) => { const n = sizes[c][f]; bufs[f].set(data.subarray(pos, pos + n), fill[f]); fill[f] += n; pos += n; });
  files.forEach((fid, f) => out.set(fid, bufs[f]));
  return out;
}

/** Sprite ids used by graphic (type 5) components of an interface group: [component, spriteId, x, y, w, h, hidden, parent]. */
function interfaceSprites(group: number): number[][] {
  const files = refTable(3).get(group); if (!files) throw new Error(`no interface ${group}`);
  const parts = splitGroup(container(readGroup(3, group)!), files), rows: number[][] = [];
  for (const [fid, d] of parts) {
    if (d[0] !== 255) continue; // old format; not used by the mobile interfaces
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength); let p = 1;
    const u8 = () => d[p++], u16 = () => { const v = dv.getUint16(p); p += 2; return v; }, s16 = () => { const v = dv.getInt16(p); p += 2; return v; }, i32 = () => { const v = dv.getInt32(p); p += 4; return v; };
    const type = u8(); u16(); const x = s16(), y = s16(), w = u16(), h = type === 9 ? s16() : u16(); p += 4; const parent = u16(), hidden = u8();
    if (type === 0) { p += 5; } else if (type === 5) rows.push([fid, i32(), x, y, w, h, hidden, parent === 65535 ? -1 : parent]);
  }
  return rows;
}

/** Mobile pack: pack name -> `group` or `group-frame` (OSRS cache 243; ids found through the OSM_* interfaces 601/892/897/898 and the Scorpia SpriteID table). */
export const NAMED: Record<string, string> = {
  'stone-bg': '5767', 'stone-bg-selected': '5769', // interface 601 (TOPLEVEL_OSM): idle / open-panel stone
  'tap-marker': '1625-0', 'long-press-ring': '1626-0', // CLICKCIRCLE_FILLED / CLICKCIRCLE_OUTLINE (first frame)
  'hotkey-keyboard': '4794', 'hotkey-chat': '664', 'hotkey-plugins': '4797', 'hotkey-settings': '908', 'hotkey-logout': '3560', 'hotkey-world-switch': '3020',
  // mobile hotkey rail (the OSRS-Mobile hotkey icon set, 4794-4820) and the Hotkeys / side-stone collapse arrows
  'hotkey-run': '1069', 'hotkey-run-on': '1070', 'hotkey-tapdrop': '4799', 'hotkey-npc': '5797', 'hotkey-ground-edit': '4801', 'hotkey-tiles': '4800', 'hotkey-ground-items': '4817',
  'hotkey-special': '4813', 'hotkey-quickprayer': '4811', 'hotkey-up': '4802', 'hotkey-down': '4803', 'hotkey-collapse': '4795', 'hotkey-expand': '4796',
  // the left edge's chrome (src/mobile/skin.ts): button stones, the rail's cap and its nine-slice frame
  'hotkey-bg-slot': '5767', 'hotkey-bg-slot-red': '5769', 'hotkey-bg-top': '5773', 'hotkey-bg-top-light': '5774', 'hotkey-bg-top-red': '5775',
  'hotkey-bg-popout': '5776', 'hotkey-bg-toggle': '5783', 'hotkey-cap': '5784',
  'hotkey-frame-tl': '5814', 'hotkey-frame-t': '5815', 'hotkey-frame-tr': '5816', 'hotkey-frame-l': '5817', 'hotkey-frame-c': '5818',
  'hotkey-frame-r': '5819', 'hotkey-frame-bl': '5820', 'hotkey-frame-b': '5821', 'hotkey-frame-br': '5822',
  'hotkey-round': '5794', 'hotkey-round-selected': '5795', 'hotkey-round-red': '5796', // 897 ORBS_OSM round button backgrounds
};
/** OSRS p11_full, the font of the "Hotkeys" caption. */
const LABEL_FONT = 494;
/** Families extracted as <prefix>-<group>: 14 side-tab icons, prayer sprites, orb/status icons. */
export const FAMILIES: [string, string][] = [['tab', '168,1709,3560,898-910,4795'], ['prayer', '100-154'], ['status', '502-577,1059-1069']];

/** `text` in an OSRS bitmap font (sprite group `font`, advances from the metrics in index 13): white with a 1 px black shadow. */
function textImage(text: string, font: number): { w: number; h: number; pixels: Uint32Array } {
  const frames = decodeSprites(container(readGroup(8, font)!)).frames, advance = container(readGroup(13, font)!);
  const placed: { x: number; f: (typeof frames)[number] }[] = [];
  let pen = 0;
  for (const ch of text) { const c = ch.charCodeAt(0); placed.push({ x: pen, f: frames[c] }); pen += advance[c]; }
  const lit = placed.filter(p => p.f.width && p.f.height);
  const top = Math.min(...lit.map(p => p.f.offsetY)), bottom = Math.max(...lit.map(p => p.f.offsetY + p.f.height));
  const left = Math.min(...lit.map(p => p.x + p.f.offsetX)), right = Math.max(...lit.map(p => p.x + p.f.offsetX + p.f.width));
  const w = right - left + 1, h = bottom - top + 1, pixels = new Uint32Array(w * h);
  for (const [dx, colour] of [[1, 0xff000000], [0, 0xffffffff]]) for (const p of lit) for (let y = 0; y < p.f.height; y++) for (let x = 0; x < p.f.width; x++) {
    if (p.f.pixels[y * p.f.width + x] >>> 24) pixels[(p.f.offsetY - top + y + dx) * w + p.x + p.f.offsetX - left + x + dx] = colour;
  }
  return { w, h, pixels };
}

function parseRanges(s: string): number[] {
  const out: number[] = [];
  for (const part of s.split(',')) { const [a, b] = part.split('-').map(Number); for (let i = a; i <= (b ?? a); i++) out.push(i); }
  return out;
}

if (import.meta.main) {
  if (!existsSync(cacheDir)) throw new Error(`cache not found: ${cacheDir}`);
  const all = groupIds();
  if (args.includes('--list')) { console.log(`${all.length} sprite groups, ids ${all[0]}..${all[all.length - 1]}`); process.exit(0); }
  if (args.includes('--mobile')) {
    mkdirSync(outDir, { recursive: true }); let n = 0;
    const save = (name: string, id: number, frame: number) => {
      const raw = readGroup(8, id); if (!raw) { console.warn(`missing ${name} (${id})`); return; }
      const f = decodeSprites(container(raw)).frames[frame]; if (!f?.width || !f.height) { console.warn(`missing frame ${name} (${id}-${frame})`); return; }
      writeFileSync(join(outDir, `${name}.png`), png(f.width, f.height, f.pixels)); n++;
    };
    const label = textImage('Hotkeys', LABEL_FONT); writeFileSync(join(outDir, 'hotkey-label.png'), png(label.w, label.h, label.pixels)); n++;
    for (const [name, ref] of Object.entries(NAMED)) { const [g, fr] = ref.split('-').map(Number); save(name, g, fr || 0); }
    for (const [prefix, ranges] of FAMILIES) for (const id of parseRanges(ranges)) if (readGroup(8, id)) save(`${prefix}-${id}`, id, 0);
    console.log(`wrote ${n} named PNGs to ${outDir}`); process.exit(0);
  }
  if (opt('--interfaces')) {
    for (const g of parseRanges(opt('--interfaces')!)) for (const r of interfaceSprites(g)) console.log(`if ${g}:${r[0]} sprite=${r[1]} x=${r[2]} y=${r[3]} ${r[4]}x${r[5]} hidden=${r[6]} parent=${r[7]}`);
    process.exit(0);
  }
  const want = opt('--ids') ? parseRanges(opt('--ids')!) : all;
  mkdirSync(outDir, { recursive: true });
  let files = 0, missing = 0;
  for (const id of want) {
    const raw = readGroup(8, id);
    if (!raw) { missing++; console.warn(`missing group ${id}`); continue; }
    try {
      const sheet = decodeSprites(container(raw));
      sheet.frames.forEach((f, i) => {
        if (!f.width || !f.height) return;
        writeFileSync(join(outDir, `${id}-${i}.png`), png(f.width, f.height, f.pixels)); files++;
      });
    } catch (e) { console.warn(`group ${id}: ${(e as Error).message}`); missing++; }
  }
  console.log(`wrote ${files} PNGs to ${outDir} (${missing} missing/failed)`);
}
