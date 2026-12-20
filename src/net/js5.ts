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
      if (next[0] !== 0) throw new Error(`Cache handshake rejected (${next[0]})`);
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

export class CacheConnection {
  private socket?: WebSocket;
  private parser: CacheStream;
  private requests = new Map<string, { resolve: (bytes: Uint8Array) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  readonly ready: Promise<void>;
  private resolveReady!: () => void;
  private rejectReady!: (error: Error) => void;
  private closed = false;
  constructor(url: URL | string, private readonly onBytes: (count: number) => void = () => {}, private readonly timeoutMs = 15000) {
    this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject; });
    this.ready.catch(() => {});
    let timer: ReturnType<typeof setTimeout>;
    this.parser = new CacheStream(item => {
      const key = `${item.archive}:${item.group}`, request = this.requests.get(key);
      if (!request) throw new Error(`Unrequested cache response ${key}`);
      clearTimeout(request.timer); this.requests.delete(key); request.resolve(item.container);
    }, () => { clearTimeout(timer); this.socket!.send(Uint8Array.of(6, 0, 0, 0)); this.resolveReady(); });
    const ws = this.socket = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    timer = setTimeout(() => this.fail(new Error('Cache handshake timed out')), timeoutMs);
    ws.onopen = () => ws.send(cacheHandshake());
    ws.onmessage = event => {
      try {
        if (!(event.data instanceof ArrayBuffer)) throw new Error('Cache relay sent a text message');
        const bytes = new Uint8Array(event.data); this.onBytes(bytes.length); this.parser.receive(bytes);
      } catch (error) { this.fail(error instanceof Error ? error : new Error(String(error))); }
    };
    ws.onerror = () => { clearTimeout(timer); this.fail(new Error('Could not connect to the game server')); };
    ws.onclose = () => { clearTimeout(timer); this.fail(new Error('Game server closed the cache connection')); };
  }
  async request(archive: number, group: number): Promise<Uint8Array> {
    await this.ready;
    if (this.closed) throw new Error('Cache connection is closed');
    const key = `${archive}:${group}`;
    // one request per group on the wire: concurrent callers (the main repository and the scene workers' repositories) share the response
    const pending = this.inflight.get(key); if (pending) return pending;
    const bytes = cacheRequest(archive, group);
    const p = new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error(`Cache request ${key} timed out`)), this.timeoutMs);
      this.requests.set(key, { resolve, reject, timer }); this.socket!.send(bytes);
    });
    this.inflight.set(key, p);
    const done = () => { if (this.inflight.get(key) === p) this.inflight.delete(key); };
    p.then(done, done);
    return p;
  }
  private inflight = new Map<string, Promise<Uint8Array>>();
  private fail(error: Error) {
    if (this.closed) return;
    this.closed = true; this.rejectReady(error);
    for (const request of this.requests.values()) { clearTimeout(request.timer); request.reject(error); }
    this.requests.clear(); this.socket?.close();
  }
  close() { this.fail(new Error('Cache connection closed')); }
}
