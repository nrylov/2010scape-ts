/** Revision-623 cache wire protocol. This module has no Node or Bun dependency. */
export const REVISION = 623;
const MAX_CONTAINER = 32 * 1024 * 1024;
export interface CacheGroup { archive: number; group: number; prefetch: boolean; container: Uint8Array; }

export function cacheHandshake(): Uint8Array {
  const bytes = new Uint8Array(5);
  bytes[0] = 15;
  new DataView(bytes.buffer).setInt32(1, REVISION);
  return bytes;
}
export function cacheRequest(archive: number, group: number, urgent = true): Uint8Array {
  if (!Number.isInteger(archive) || archive < 0 || archive > 255 || !Number.isInteger(group) || group < 0 || group > 65535) throw new Error('Invalid cache address');
  return Uint8Array.of(urgent ? 1 : 0, archive, group >>> 8, group & 255);
}

/** Incremental TCP stream parser; a WebSocket message is never assumed to be a packet. */
export class CacheStream {
  private pending = new Uint8Array(0);
  private current?: { archive: number; group: number; prefetch: boolean; container: Uint8Array; pos: number; block: number };
  private handshaking = true;
  prefetch?: number[];
  constructor(private readonly onGroup: (group: CacheGroup) => void, private readonly onReady: (sizes: number[]) => void = () => {}) {}

  receive(bytes: Uint8Array) {
    if (this.pending.length + bytes.length > MAX_CONTAINER + 65536) throw new Error('Cache receive buffer exceeded');
    const next = new Uint8Array(this.pending.length + bytes.length);
    next.set(this.pending); next.set(bytes, this.pending.length); this.pending = next;
    let offset = 0;
    if (this.handshaking) {
      if (!next.length) return;
      if (next[0] !== 0) throw new Error(next[0] === 7 || next[0] === 9 ? 'Too many connections from your address' : `Cache handshake rejected (${next[0]})`);
      // 623 sends 26 progress counters; 634 sends 27.
      if (next.length < 105) return;
      const view = new DataView(next.buffer, next.byteOffset, next.byteLength);
      this.prefetch = Array.from({ length: 26 }, (_, i) => view.getUint32(1 + i * 4));
      offset = 105; this.handshaking = false;
      this.onReady(this.prefetch);
    }
    while (offset < next.length || (this.current && this.current.pos === this.current.container.length)) {
      if (!this.current) {
        if (next.length - offset < 8) break;
        const view = new DataView(next.buffer, next.byteOffset + offset, 8);
        const type = next[offset + 3] & 0x7f, length = view.getUint32(4);
        if (type > 2 || length > MAX_CONTAINER - 9) throw new Error('Invalid cache container header');
        const container = new Uint8Array(5 + length + (type === 0 ? 0 : 4));
        container[0] = type; new DataView(container.buffer).setUint32(1, length);
        this.current = { archive: next[offset], group: view.getUint16(1), prefetch: !!(next[offset + 3] & 128), container, pos: 5, block: 8 };
        offset += 8;
      }
      const item = this.current;
      if (item.pos === item.container.length) {
        this.current = undefined;
        this.onGroup({ archive: item.archive, group: item.group, prefetch: item.prefetch, container: item.container });
        continue;
      }
      if (offset >= next.length) break;
      if (item.block === 512) {
        if (next[offset++] !== 255) throw new Error('Invalid cache continuation marker');
        item.block = 1;
      }
      const count = Math.min(item.container.length - item.pos, 512 - item.block, next.length - offset);
      item.container.set(next.subarray(offset, offset + count), item.pos);
      offset += count; item.pos += count; item.block += count;
    }
    this.pending = next.slice(offset);
  }
}

/** One WebSocket to the relay with its stream parser and outstanding requests; dead for good once it fails. */
interface Link {
  socket?: WebSocket; ready: Promise<void>; dead: boolean;
  requests: Map<string, { resolve: (bytes: Uint8Array) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>;
  inflight: Map<string, Promise<Uint8Array>>;
  fail: (error: Error) => void;
}

/** Text the original shows when it cannot reach the server. */
export const CONNECT_ERROR_TEXT = 'Error connecting to server.';

/**
 * While `active()` (the boot), a failed load is repeated until the server answers instead of ending the page: the relay
 * or the game server may be down or restarting. `onState(true)` reports the outage, `onState(false)` the recovery.
 */
export async function retryWhile<T>(load: () => Promise<T>, active: () => boolean, onState: (down: boolean) => void, delayMs = 2000): Promise<T> {
  for (let failed = false; ; ) {
    try { const value = await load(); if (failed) onState(false); return value; }
    catch (error) {
      if (!active()) throw error;
      failed = true; onState(true);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
}

/**
 * The cache connection of a page or worker. A lost socket (server restart, device sleep, network change, request timeout) fails the
 * requests that were on it; the next request opens a new one, so a client left idle on the title screen keeps loading what it needs.
 */
export class CacheConnection {
  private link: Link;
  /** the first connection (callers that only care whether the relay was reachable at all) */
  readonly ready: Promise<void>;
  private closed = false;
  private openedAt = -Infinity;
  constructor(private readonly url: URL | string, private readonly onBytes: (count: number) => void = () => {}, private readonly timeoutMs = 15000,
    /** minimum time between two connection attempts */ private readonly retryMs = 1000,
    private readonly createSocket: (url: URL | string) => WebSocket = u => new WebSocket(u)) {
    this.link = this.connect();
    this.ready = this.link.ready;
    this.ready.catch(() => {});
  }
  private connect(): Link {
    let resolveReady!: () => void, rejectReady!: (error: Error) => void;
    let timer: ReturnType<typeof setTimeout> | undefined, delay: ReturnType<typeof setTimeout> | undefined;
    const link: Link = {
      ready: new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; }), dead: false, requests: new Map(), inflight: new Map(),
      fail: error => {
        if (link.dead) return;
        link.dead = true; clearTimeout(timer); clearTimeout(delay); rejectReady(error);
        for (const request of link.requests.values()) { clearTimeout(request.timer); request.reject(error); }
        link.requests.clear(); link.socket?.close();
      },
    };
    link.ready.catch(() => {});
    const open = () => {
      this.openedAt = Date.now();
      const parser = new CacheStream(item => {
        const key = `${item.archive}:${item.group}`, request = link.requests.get(key);
        if (!request) throw new Error(`Unrequested cache response ${key}`);
        clearTimeout(request.timer); link.requests.delete(key); request.resolve(item.container);
      }, () => { clearTimeout(timer); ws.send(Uint8Array.of(6, 0, 0, 0)); resolveReady(); });
      const ws = link.socket = this.createSocket(this.url);
      ws.binaryType = 'arraybuffer';
      timer = setTimeout(() => link.fail(new Error('Cache handshake timed out')), this.timeoutMs);
      ws.onopen = () => ws.send(cacheHandshake());
      ws.onmessage = event => {
        if (link.dead) return;
        try {
          if (!(event.data instanceof ArrayBuffer)) throw new Error('Cache relay sent a text message');
          const bytes = new Uint8Array(event.data); this.onBytes(bytes.length); parser.receive(bytes);
        } catch (error) { link.fail(error instanceof Error ? error : new Error(String(error))); }
      };
      ws.onerror = () => link.fail(new Error('Could not connect to the game server'));
      ws.onclose = () => link.fail(new Error('Game server closed the cache connection'));
    };
    const wait = this.openedAt + this.retryMs - Date.now();
    if (wait > 0) delay = setTimeout(() => { try { open(); } catch (e) { link.fail(e as Error); } }, wait); else open();
    return link;
  }
  async request(archive: number, group: number): Promise<Uint8Array> {
    if (this.closed) throw new Error('Cache connection is closed');
    if (this.link.dead) this.link = this.connect();
    const link = this.link;
    await link.ready;
    if (link.dead) throw new Error('Cache connection is closed');
    const key = `${archive}:${group}`;
    // one request per group on the wire: concurrent callers (the main repository and the scene workers' repositories) share the response
    const pending = link.inflight.get(key); if (pending) return pending;
    const bytes = cacheRequest(archive, group);
    const p = new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => link.fail(new Error(`Cache request ${key} timed out`)), this.timeoutMs);
      link.requests.set(key, { resolve, reject, timer }); link.socket!.send(bytes);
    });
    link.inflight.set(key, p);
    const done = () => { if (link.inflight.get(key) === p) link.inflight.delete(key); };
    p.then(done, done);
    return p;
  }
  close() { this.closed = true; this.link.fail(new Error('Cache connection closed')); }
}
