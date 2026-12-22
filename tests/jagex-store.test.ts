import { describe, expect, test } from 'bun:test';
import { existsSync, openSync, readSync, fstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { JagexStore, MemoryRaf, withRevision, stripRevision, type FileProvider, type Raf, SECTOR } from '../src/cache/jagex-store.ts';
import { decodeContainer } from '../src/cache/container.ts';
import { decodeReferenceTable } from '../src/cache/reference.ts';
import { crc32 } from '../src/cache/crc32.ts';

const memory = (): FileProvider & { files: Map<string, MemoryRaf> } => { const files = new Map<string, MemoryRaf>(); return { files, open: async n => { let f = files.get(n); if (!f) files.set(n, f = new MemoryRaf()); return f; } }; };
const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed * 7 + (i >> 8)) & 255);

describe('Jagex file store format', () => {
  test('round-trips groups of every sector shape, including ids >255 and multi-sector chains', async () => {
    const s = new JagexStore(memory());
    const cases: [number, number, number][] = [[0, 0, 1], [2, 300, 511], [2, 301, 512], [5, 65535, 513], [7, 9, 100000], [255, 3, 4000]];
    for (const [a, g, n] of cases) await s.write(a, g, bytes(n, g));
    for (const [a, g, n] of cases) expect(await s.read(a, g)).toEqual(bytes(n, g));
    expect(await s.read(3, 3)).toBeUndefined();
    expect(await s.read(2, 302)).toBeUndefined();
  });
  test('lays out sectors exactly like the original client (header, idx entry, sector 0 unused)', async () => {
    const p = memory(), s = new JagexStore(p);
    await s.write(4, 0x1234, bytes(600));
    const dat = p.files.get('main_file_cache.dat2')!.read(0, 3 * SECTOR), idx = p.files.get('main_file_cache.idx4')!.read(0x1234 * 6, 6);
    expect(Array.from(idx)).toEqual([0, 2, 88, 0, 0, 1]); // length 600, first sector 1
    expect(Array.from(dat.subarray(SECTOR, SECTOR + 8))).toEqual([0x12, 0x34, 0, 0, 0, 0, 2, 4]); // group, part 0, next sector 2, archive 4
    expect(Array.from(dat.subarray(2 * SECTOR, 2 * SECTOR + 8))).toEqual([0x12, 0x34, 0, 1, 0, 0, 0, 4]);
  });
  test('same-size rewrite is in place, a larger group appends and counts the waste, a damaged chain reads as missing', async () => {
    const p = memory(), s = new JagexStore(p);
    await s.write(1, 5, bytes(1000, 1)); const size = await s.bytes();
    await s.write(1, 5, bytes(900, 2)); expect(await s.bytes()).toBe(size); expect(s.stats.rewrites).toBe(1);
    expect(await s.read(1, 5)).toEqual(bytes(900, 2));
    await s.write(1, 5, bytes(3000, 3)); expect(s.stats.appends).toBe(2); expect(s.stats.wasted).toBe(2 * SECTOR);
    expect(await s.read(1, 5)).toEqual(bytes(3000, 3));
    const dat = p.files.get('main_file_cache.dat2')!; dat.write(size + 2, Uint8Array.of(99)); // part counter of the first appended sector
    expect(await s.read(1, 5)).toBeUndefined(); expect(s.stats.rejected).toBe(1);
  });
  test('non-contiguous chains (a hand-made file) are followed', async () => {
    const p = memory(), s = new JagexStore(p), dat = new MemoryRaf(); p.files.set('main_file_cache.dat2', dat);
    const data = bytes(1100, 4), sectors = [3, 1, 2]; // parts 0,1,2 at sectors 3,1,2
    sectors.forEach((sec, i) => { const h = new Uint8Array(SECTOR); h.set([0, 9, 0, i, 0, 0, i + 1 < 3 ? sectors[i + 1] : 0, 6]); h.set(data.subarray(i * 512, (i + 1) * 512), 8); dat.write(sec * SECTOR, h); });
    const idx = new MemoryRaf(); p.files.set('main_file_cache.idx6', idx); idx.write(9 * 6, Uint8Array.of(0, 4, 76, 0, 0, 3));
    expect(await s.read(6, 9)).toEqual(data);
  });
  test('revision trailer', () => {
    const t = withRevision(Uint8Array.of(1, 2, 3), 0x12345);
    expect(Array.from(t)).toEqual([1, 2, 3, 0x23, 0x45]);
    expect(stripRevision(t, 0x12345)).toEqual(Uint8Array.of(1, 2, 3)); expect(stripRevision(t, 0x9999)).toBeUndefined(); expect(stripRevision(t)).toBeDefined();
  });
  test('reads a genuine cache directory (local/cache of the server checkout): tables decode, group CRCs match', async () => {
    const dir = `${homedir()}/Repositories/2010scape/local/cache`;
    if (!existsSync(`${dir}/main_file_cache.dat2`)) return;
    const fileRaf = (path: string): Raf => { const fd = openSync(path, 'r'); return { size: () => fstatSync(fd).size, read: (o, l) => { const b = new Uint8Array(l); const n = readSync(fd, b, 0, l, o); return b.subarray(0, n); }, write() { throw new Error('ro'); }, flush() {}, truncate() {}, close() {} }; };
    const s = new JagexStore({ open: async n => fileRaf(`${dir}/${n}`) });
    const rawTable = await s.read(255, 7); expect(rawTable).toBeDefined();
    const table = decodeReferenceTable(await decodeContainer(rawTable!)); // idx255: reference tables, no revision trailer
    let checked = 0;
    for (const g of table.groups.values()) { const stored = await s.read(7, g.id); if (!stored) continue; const raw = stripRevision(stored, g.version)!; expect(raw && crc32(raw) === g.crc).toBe(true); if (++checked >= 40) break; }
    expect(checked).toBeGreaterThan(10);
  });
});
