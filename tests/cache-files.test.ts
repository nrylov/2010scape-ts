import { describe, expect, test } from 'bun:test';
import { JagexStore } from '../src/cache/jagex-store.ts';
import { fsaRaf, fsaProvider, syncHandleRaf } from '../src/cache/rafs.ts';
import { tarHeader, tarPadding, tarEnd, tarEntries } from '../src/cache/tar.ts';

/** a File System Access file: getFile() is a snapshot, createWritable() applies write/truncate commands on close */
function fakeFile(name: string) {
  let data = new Uint8Array(0); let writables = 0;
  return { name, get writables() { return writables; }, bytes: () => data,
    async getFile() { return new File([data.slice()], name); },
    async createWritable(o?: { keepExistingData?: boolean }) {
      writables++; let buf = o?.keepExistingData ? data.slice() : new Uint8Array(0);
      return { async write(c: any) { if (c.type === 'truncate') { buf = buf.slice(0, c.size); return; } const end = c.position + c.data.length; if (end > buf.length) { const n = new Uint8Array(end); n.set(buf); buf = n; } buf.set(c.data, c.position); }, async close() { data = buf; } };
    } };
}
const bytes = (n: number, s = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 13 + s) & 255);

describe('file backends under the Jagex store', () => {
  test('File System Access files: buffered writes, reads see unflushed data, one writable per flush', async () => {
    const files = new Map<string, ReturnType<typeof fakeFile>>();
    const dir: any = { name: 'folder', getFileHandle: async (n: string) => { let f = files.get(n); if (!f) files.set(n, f = fakeFile(n)); return f; } };
    const s = new JagexStore(fsaProvider(dir));
    for (let g = 0; g < 20; g++) await s.write(3, g, bytes(700 + g, g));
    expect(await s.read(3, 7)).toEqual(bytes(707, 7)); // from the pending buffer
    expect(files.get('main_file_cache.dat2')!.writables).toBe(0);
    await s.flush();
    expect(files.get('main_file_cache.dat2')!.writables).toBe(1); // 20 writes, one createWritable
    expect(files.get('main_file_cache.dat2')!.bytes().length).toBe(20 * 2 * 520 + 520);
    const again = new JagexStore(fsaProvider(dir)); // a later session reads what was flushed
    expect(await again.read(3, 19)).toEqual(bytes(719, 19));
    await s.clear(); expect(await s.read(3, 7)).toBeUndefined();
  });
  test('OPFS sync handle adapter: partial reads/writes and reads past the end', async () => {
    let mem = new Uint8Array(0);
    const handle = { getSize: () => mem.length,
      read(b: Uint8Array, o: { at?: number } = {}) { const at = o.at ?? 0, n = Math.min(b.length, 7, Math.max(0, mem.length - at)); b.set(mem.subarray(at, at + n)); return n; }, // short reads
      write(b: Uint8Array, o: { at?: number } = {}) { const at = o.at ?? 0, n = Math.min(b.length, 5); if (at + n > mem.length) { const x = new Uint8Array(at + n); x.set(mem); mem = x; } mem.set(b.subarray(0, n), at); return n; }, // short writes
      truncate(n: number) { mem = mem.slice(0, n); }, flush() {}, close() {} };
    const raf = syncHandleRaf(handle);
    raf.write(10, bytes(23)); expect(raf.size()).toBe(33);
    expect(await raf.read(10, 23)).toEqual(bytes(23)); expect((await raf.read(30, 100)).length).toBe(3); expect((await raf.read(50, 4)).length).toBe(0);
    const s = new JagexStore({ open: async () => syncHandleRaf({ ...handle }) });
    await s.write(1, 1, bytes(1500, 5)); expect(await s.read(1, 1)).toEqual(bytes(1500, 5));
  });
});
describe('tar', () => {
  test('writes and reads back a flat directory, rejects damage', async () => {
    const a = bytes(1000, 1), b = bytes(512, 2);
    const tar = new Uint8Array([...tarHeader('main_file_cache.dat2', a.length), ...a, ...tarPadding(a.length), ...tarHeader('main_file_cache.idx5', b.length), ...b, ...tarPadding(b.length), ...tarEnd()]);
    const read = async (o: number, l: number) => tar.slice(o, o + l);
    const e = await tarEntries(read, tar.length);
    expect(e.map(x => [x.name, x.size])).toEqual([['main_file_cache.dat2', 1000], ['main_file_cache.idx5', 512]]);
    expect(tar.slice(e[1].offset, e[1].offset + 512)).toEqual(b);
    const bad = tar.slice(); bad[10] ^= 1;
    await expect(tarEntries(async (o, l) => bad.slice(o, o + l), bad.length)).rejects.toThrow();
  });
});
