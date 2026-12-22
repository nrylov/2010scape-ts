/**
 * The title screen left idle: the cache socket drops (server restart, device sleep), and the title sequence later needs scripts and
 * map squares it has not loaded yet. It went black for good: the connection never reopened and a failed square stayed cached as empty.
 */
import { expect, test } from 'bun:test';
import { CacheConnection } from '../src/net/js5.ts';
import { nameHash } from '../src/cache/reference.ts';
import { SceneData, type SceneCache } from '../src/scene/region.ts';
import { LoginScene } from '../src/login/scene.ts';

/** A relay socket that answers the handshake and every group request with a 1-byte uncompressed container. */
class FakeSocket {
  binaryType = ''; closed = false; shook = false;
  onopen?: () => void; onmessage?: (e: { data: ArrayBuffer }) => void; onerror?: () => void; onclose?: () => void;
  constructor() { queueMicrotask(() => this.onopen?.()); }
  private reply(bytes: Uint8Array) { queueMicrotask(() => { if (!this.closed) this.onmessage?.({ data: bytes.slice().buffer }); }); }
  send(b: Uint8Array) {
    if (!this.shook) { this.shook = true; this.reply(new Uint8Array(105)); return; }
    if (b[0] !== 1) return;
    this.reply(Uint8Array.of(b[1], b[2], b[3], 0, 0, 0, 0, 1, b[3]));
  }
  close() { this.closed = true; }
  drop() { this.closed = true; this.onclose?.(); }
}

test('a dropped cache connection is reopened by the next request', async () => {
  const sockets: FakeSocket[] = [];
  const conn = new CacheConnection('ws://relay', () => {}, 1000, 0, () => { const s = new FakeSocket(); sockets.push(s); return s as unknown as WebSocket; });
  expect((await conn.request(12, 7))[5]).toBe(7);
  const lost = conn.request(12, 8);
  await Promise.resolve();
  sockets[0].drop();
  await expect(lost).rejects.toThrow('closed the cache connection');
  expect((await conn.request(12, 8))[5]).toBe(8);
  expect(sockets.length).toBe(2);
  conn.close();
  await expect(conn.request(12, 9)).rejects.toThrow('closed');
  expect(sockets.length).toBe(2);
});

test('a map square that failed to load is fetched again, not kept as empty', async () => {
  let online = false, asked = 0;
  const cache = {
    table: async () => { if (!online) throw new Error('Cache connection is closed'); return { names: new Map([[nameHash('m37_69'), 1], [nameHash('l37_69'), 2]]) }; },
    files: async () => { asked++; if (!online) throw new Error('Cache connection is closed'); return new Map([[0, new Uint8Array(4 * 64 * 64)]]); },
  } as unknown as SceneCache;
  const data = new SceneData(cache, {});
  expect(await data.terrain(37, 69)).toBeUndefined();
  await expect(data.floors()).rejects.toThrow();
  online = true;
  expect(await data.terrain(37, 69)).toBeDefined();
  expect(asked).toBeGreaterThan(0);
});

test('a title scene switch that cannot load keeps the old squares and retries later', async () => {
  const removed: string[] = [], style = { transition: '', opacity: '1' };
  let online = false;
  const scene: any = {
    canvas: { style }, centre: [37, 69], retryAt: 0, failed: false, switching: false, addZeroKeys: () => {},
    renderer: { loadedSquares: () => [(37 << 8) | 69], loadRegion: async () => {}, hasSquare: () => online, removeSquare: (x: number, y: number) => removed.push(`${x}_${y}`) },
  };
  const switchTo = (LoginScene.prototype as any).switchTo;
  await switchTo.call(scene, 54, 57);
  expect(removed).toEqual([]);
  expect(scene.centre).toEqual([37, 69]);
  expect(style.opacity).toBe('0');
  expect(scene.retryAt).toBeGreaterThan(performance.now());
  online = true;
  await switchTo.call(scene, 54, 57);
  expect(removed).toEqual(['37_69']);
  expect(style.opacity).toBe('1');
});
