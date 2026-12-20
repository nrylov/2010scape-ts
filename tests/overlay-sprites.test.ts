import { test, expect, describe } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseManifest, assignIds, pngSize, sanitizeName, FIXED_IDS } from '../src/cache/overlayManifest.ts';
import { OverlaySprites, type FetchLike } from '../src/cache/overlaySprites.ts';
import { importPack, nameFor } from '../tools/import-mobile-assets.ts';

/** Minimal PNG header (signature + IHDR): enough for size sniffing and copying; never decoded in these tests. */
function png(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33), dv = new DataView(b.buffer);
  b.set([137, 80, 78, 71, 13, 10, 26, 10]); dv.setUint32(8, 13); dv.setUint32(12, 0x49484452); dv.setUint32(16, w); dv.setUint32(20, h); return b;
}
const good = { version: 1, sprites: { 'hotkey-keyboard': { file: 'hotkey-keyboard.png', w: 32, h: 32, id: 4000 }, 'skill-attack': { file: 'skill-attack.png', w: 16, h: 16, id: 4100 } } };

describe('manifest', () => {
  test('accepts a valid pack and drops bad entries', () => {
    const m = parseManifest({ version: 1, sprites: { ...good.sprites, a: { file: '../x.png', w: 1, h: 1, id: 4200 }, b: { file: 'b.png', w: 0, h: 1, id: 4201 }, c: { file: 'c.png', w: 1, h: 1, id: 12 }, d: { file: 'd.png', w: 1, h: 1, id: 4000 }, e: { file: '.hid.png', w: 1, h: 1, id: 4202 }, f: 3 } });
    expect(Object.keys(m!.sprites)).toEqual(['hotkey-keyboard', 'skill-attack']);
  });
  test('rejects non-manifests', () => {
    for (const j of [null, 5, 'x', {}, { version: 2, sprites: {} }, { version: 1 }, { version: 1, sprites: 'x' }]) expect(parseManifest(j)).toBeUndefined();
  });
  test('png size sniffing', () => {
    expect(pngSize(png(16, 12))).toEqual({ w: 16, h: 12 });
    expect(pngSize(new Uint8Array(40))).toBeUndefined();
    expect(pngSize(png(0, 5))).toBeUndefined();
  });
  test('ids: fixed names keep their id, others start at 4300 and stay stable', () => {
    const first = assignIds(['skill-attack', 'zeta', 'alpha', 'hotkey-chat']);
    expect(first.get('skill-attack')).toBe(4100); expect(first.get('hotkey-chat')).toBe(4001);
    expect(first.get('alpha')).toBe(4300); expect(first.get('zeta')).toBe(4301);
    const prev = parseManifest({ version: 1, sprites: { zeta: { file: 'z.png', w: 1, h: 1, id: 4301 } } })!;
    const again = assignIds(['alpha', 'zeta', 'beta'], prev);
    expect(again.get('zeta')).toBe(4301); expect(new Set(again.values()).size).toBe(3);
    expect(Object.values(FIXED_IDS).every(v => v >= 4000)).toBe(true); expect(new Set(Object.values(FIXED_IDS)).size).toBe(Object.keys(FIXED_IDS).length);
  });
  test('sanitize', () => { expect(sanitizeName('Quest Helper_Icon.PNG')).toBe('quest-helper-icon'); });
});

describe('loader', () => {
  const resp = (ok: boolean, body: unknown, bytes = new ArrayBuffer(4)) => ({ ok, status: ok ? 200 : 404, json: async () => { if (typeof body === 'string') throw new SyntaxError('html'); return body; }, arrayBuffer: async () => bytes });
  const decode = async () => ({ width: 2, height: 1, pixels: new Uint32Array([0xff112233, 0]) });
  test('absent pack (404) -> unavailable, lookups report absent', async () => {
    const o = new OverlaySprites(async () => resp(false, null), decode);
    expect(await o.load()).toBe(false); expect(o.available).toBe(false); expect(await o.ready).toBe(false);
    expect(o.has(4000)).toBe(false); expect(o.idOf('hotkey-keyboard')).toBeUndefined(); expect(o.hasName('x')).toBe(false);
    await expect(o.sheet(4000)).rejects.toThrow();
  });
  test('HTML fallback of a dev server and fetch failures are treated as absent', async () => {
    expect(await new OverlaySprites(async () => resp(true, '<html>'), decode).load()).toBe(false);
    expect(await new OverlaySprites(async () => { throw new Error('net'); }, decode).load()).toBe(false);
    expect(await new OverlaySprites(async () => resp(true, { version: 1, sprites: {} }), decode).load()).toBe(false);
  });
  test('present pack: ids >= 4000 resolve to one-frame sheets, fetched from the base path once', async () => {
    const urls: string[] = [];
    const f: FetchLike = async (u) => { urls.push(u); return u.endsWith('manifest.json') ? resp(true, good) : resp(true, null); };
    const o = new OverlaySprites(f, decode); let changes = 0; o.onChange(() => changes++);
    expect(await o.load('/mobile-assets')).toBe(true); expect(changes).toBe(1);
    expect(o.has(4000)).toBe(true); expect(o.has(3999)).toBe(false); expect(o.has(4001)).toBe(false);
    expect(o.idOf('skill-attack')).toBe(4100); expect(o.size('hotkey-keyboard')).toEqual({ w: 32, h: 32 });
    const s = await o.sheet(4000); expect(s.frames).toHaveLength(1); expect(s.frames[0].pixels[0]).toBe(0xff112233);
    await o.sheet(4000);
    expect(urls).toEqual(['/mobile-assets/manifest.json', '/mobile-assets/hotkey-keyboard.png']);
  });
  test('a missing sprite file rejects and can be retried', async () => {
    let ok = false;
    const f: FetchLike = async (u) => u.endsWith('manifest.json') ? resp(true, good) : resp(ok, null);
    const o = new OverlaySprites(f, decode); await o.load();
    await expect(o.sheet(4000)).rejects.toThrow(/HTTP 404/);
    ok = true; expect((await o.sheet(4000)).width).toBe(2);
  });
});

describe('importer', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ovl-'));
  const src = join(tmp, 'src'), out = join(tmp, 'out');
  mkdirSync(join(src, 'skill_icons_small'), { recursive: true });
  writeFileSync(join(src, 'skill_icons_small', 'attack.png'), png(16, 16));
  writeFileSync(join(src, 'config_icon.png'), png(16, 15));
  writeFileSync(join(src, 'hotkey-keyboard.png'), png(32, 32));
  writeFileSync(join(src, 'weird Name.png'), png(8, 8));
  writeFileSync(join(src, 'big.png'), png(2000, 10));
  writeFileSync(join(src, 'logo.svg'), '<svg/>'); writeFileSync(join(src, 'fake.png'), 'nope');
  test('names, ids, skips and manifest', () => {
    expect(nameFor('skill_icons_small/attack.png')).toBe('skill-attack');
    expect(nameFor('a/b/search.png')).toBe('plugin-search');
    expect(nameFor('x/y.png', { 'x/y.png': 'Hotkey Chat' })).toBe('hotkey-chat');
    const r = importPack(src, out);
    expect(r.manifest.sprites['skill-attack']).toEqual({ file: 'skill-attack.png', w: 16, h: 16, id: 4100 });
    expect(r.manifest.sprites['plugin-config'].id).toBe(4030); expect(r.manifest.sprites['hotkey-keyboard'].id).toBe(4000);
    expect(r.manifest.sprites['import-weird-name'].id).toBe(4300);
    expect(r.skipped.map(s => s.split(' ')[0]).sort()).toEqual(['big.png', 'fake.png', 'logo.svg']);
    expect(existsSync(join(out, 'skill-attack.png'))).toBe(true);
    expect(parseManifest(JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')))!.sprites['hotkey-keyboard'].w).toBe(32);
  });
  test('re-import keeps ids and adds to the pack; --clean resets', () => {
    const src2 = join(tmp, 'src2'); mkdirSync(src2); writeFileSync(join(src2, 'another one.png'), png(4, 4));
    const r = importPack(src2, out);
    expect(r.manifest.sprites['import-weird-name'].id).toBe(4300); expect(r.manifest.sprites['import-another-one'].id).toBe(4301); expect(r.manifest.sprites['skill-attack']).toBeDefined();
    expect(Object.keys(importPack(src2, out, { clean: true }).manifest.sprites)).toEqual(['import-another-one']);
    rmSync(tmp, { recursive: true, force: true });
  });
});

describe('shell helpers', () => {
  test('selected stones are the ones whose clickable widget shows the highlight sprite', async () => {
    const { selectedStones } = await import('../src/mobile/shell.ts');
    expect([...selectedStones([{ name: 'Inventory', sprite: 1836 }, { name: 'Stats', sprite: -1 }, { name: 'Prayer List', sprite: -1 }])]).toEqual(['Inventory']);
    expect(selectedStones([]).size).toBe(0);
  });
});
