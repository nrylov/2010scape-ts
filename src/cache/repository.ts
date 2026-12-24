import { xtea } from './xtea.ts';
import { decodeContainer } from './container.ts';
import { crc32 } from './crc32.ts';
import { whirlpool } from './whirlpool.ts';
import { time } from '../scene/prof.ts';
import { decodeReferenceTable, splitGroup, type ReferenceTable } from './reference.ts';
import { openGroupStore, type GroupStore } from './store.ts';
import { cacheBytes } from '../debug/memory.ts';

export interface PublicKey { modulus: string; exponent?: string; }
export interface GroupSource { request(archive: number, group: number): Promise<Uint8Array>; }
interface MasterEntry { crc: number; version: number; hash: Uint8Array; }
function same(a: Uint8Array, b: Uint8Array) { return a.length === b.length && a.every((byte, i) => byte === b[i]); }
function big(bytes: Uint8Array): bigint { return bytes.reduce((v, b) => v * 256n + BigInt(b), 0n); }
function power(base: bigint, exponent: bigint, modulus: bigint) {
  let value = 1n;
  while (exponent > 0n) { if (exponent & 1n) value = value * base % modulus; base = base * base % modulus; exponent >>= 1n; }
  return value;
}
export function verifyMaster(data: Uint8Array, key: PublicKey): MasterEntry[] {
  if (!/^[a-f0-9]{130,2048}$/i.test(key.modulus) || !/^[a-f0-9]{1,8}$/i.test(key.exponent ?? '10001')) throw new Error('Invalid public cache signing key');
  const count = data[0], bodyLength = 1 + count * 72;
  if (!count || data.length <= bodyLength) throw new Error('Invalid signed master index');
  const signature = data.subarray(bodyLength), modulus = BigInt(`0x${key.modulus}`), exponent = BigInt(`0x${key.exponent ?? '10001'}`);
  if (exponent < 3n || !(exponent & 1n) || signature.length > Math.ceil(key.modulus.length / 2) + 1 || big(signature) >= modulus) throw new Error('Invalid master index signature');
  const recovered = power(big(signature), exponent, modulus).toString(16).padStart(130, '0');
  const expected = '0a' + Array.from(whirlpool(data.subarray(0, bodyLength)), b => b.toString(16).padStart(2, '0')).join('');
  if (recovered !== expected) throw new Error('Cache signature does not match this server’s public key');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return Array.from({ length: count }, (_, index) => ({ crc: view.getInt32(1 + index * 72), version: view.getInt32(5 + index * 72), hash: data.slice(9 + index * 72, 73 + index * 72) }));
}

/** Authenticated, bounded in-memory cache. All assets come from the selected server. */
export class CacheRepository {
  private master?: MasterEntry[];
  private tables = new Map<number, Promise<ReferenceTable>>();
  private groups = new Map<string, Promise<Map<number, Uint8Array>>>();
  /** network requests vs. containers served by the persistent store (verified the same way) */
  readonly stats = { network: 0, stored: 0, storeRejected: 0, remote: 0, storeTimeouts: 0 };
  /** `store`: persistent raw-container store (IndexedDB in browsers, see store.ts); null disables it */
  constructor(private readonly source: GroupSource, private readonly signingKey: PublicKey, private readonly store: GroupStore | null | undefined = openGroupStore()) { if (typeof window !== 'undefined') (window as any).__js5 = this; }
  get storeStats() { return this.store?.stats; }
  /**
   * The raw container of (archive, group) whose reference entry has `crc`: from the persistent store when it holds a copy that passes
   * `verify`, else from the server (stored after it passes `verify`). `verify` throws on a mismatch.
   */
  private async fetchVerified(archive: number, group: number, crc: number, version: number, verify: (raw: Uint8Array) => void, verifyStored: (raw: Uint8Array) => void = verify): Promise<Uint8Array> {
    // A cold store (most recent lookups missed: first visit, new area) costs one IndexedDB round trip (20-30 ms under load) before every
    // network request; then the request is sent at once, in parallel with the lookup, and the lookup only saves the store write.
    const cold = this.store && !this.storeStalled && this.storeMisses > 24;
    const early = cold ? this.source.request(archive, group) : undefined;
    early?.catch(() => {});
    // a lookup that does not settle (IndexedDB transactions stalled across threads: seen in WebKit with several scene workers) counts as
    // a miss after 2 s instead of holding the request forever
    // ... and the first such stall turns the store off for this repository (it stalls every later lookup too): network only from then on
    const kept = this.store && !this.storeStalled ? await this.storeGet(archive, group, crc, version) : undefined;
    if (kept) { this.storeMisses = Math.max(0, this.storeMisses - 4); try { verifyStored(kept); this.stats.stored++; return kept; } catch { this.stats.storeRejected++; } } // stored copies: CRC32 (checked when stored: whirlpool was)
    else if (this.store) this.storeMisses = Math.min(32, this.storeMisses + 1);
    this.stats.network++;
    const raw = await (early ?? this.source.request(archive, group));
    verify(raw);
    if (!this.storeStalled) this.store?.put(archive, group, crc, raw, version);
    return raw;
  }
  private storeStalled = false;
  private storeGet(archive: number, group: number, crc: number, version: number): Promise<Uint8Array | undefined> {
    return new Promise<Uint8Array | undefined>(resolve => {
      const timer = setTimeout(() => { this.stats.storeTimeouts++; if (!this.storeStalled) console.warn('JS5 store lookups stalled: persistent cache off for this session (network only)'); this.storeStalled = true; resolve(undefined); }, 2000);
      this.store!.get(archive, group, crc, version).then(v => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(undefined); });
    });
  }
  /** recent persistent-store misses (decays on hits): above the threshold network requests do not wait for the store lookup */
  private storeMisses = 0;
  private masterRaw?: Uint8Array;
  async initialise() { const raw = this.masterRaw = await this.source.request(255, 255); this.master = verifyMaster(await decodeContainer(raw), this.signingKey); return this.master.length; }
  /**
   * Transport for worker-side repositories (src/workers): the same server connection (raw containers, unverified: the worker verifies
   * them against its own copy of the signed master index and reference tables exactly like this repository) and the master index this
   * repository already fetched. `stats.remote` counts the containers it carried.
   */
  remote(): { source: GroupSource; key: PublicKey; store?: GroupStore } {
    return { key: this.signingKey, source: { request: (a, g) => { this.stats.remote++; return a === 255 && g === 255 && this.masterRaw ? Promise.resolve(this.masterRaw.slice()) : this.source.request(a, g); } },
      // the persistent store, used from this (main) thread only: IndexedDB opened inside WebKit workers stalled (lookups and opens that never
      // settle, worker threads that never answer again), so workers read and write it through here
      store: this.store ? { stats: this.store.stats, get: (a, g, crc, v) => this.storeStalled ? Promise.resolve(undefined) : this.storeGet(a, g, crc, v ?? 0), put: (a, g, crc, raw, v) => { if (!this.storeStalled) this.store?.put(a, g, crc, raw, v); } } : undefined };
  }
  table(archive: number): Promise<ReferenceTable> {
    let table = this.tables.get(archive);
    if (!table) {
      table = (async () => {
        const entry = this.master?.[archive];
        if (!entry || !entry.crc && entry.hash.every(byte => byte === 0)) throw new Error(`Archive ${archive} is absent`);
        const raw = await this.fetchVerified(255, archive, entry.crc, entry.version, raw => { if (crc32(raw) !== entry.crc || !same(time('cache.whirlpool(table)', () => whirlpool(raw)), entry.hash)) throw new Error(`Archive ${archive} checksum failed`); },
          raw => { if (crc32(raw) !== entry.crc) throw new Error(`Archive ${archive} checksum failed`); });
        const plain = await decodeContainer(raw), decoded = time('cache.refTable', () => decodeReferenceTable(plain));
        if (decoded.version !== entry.version) throw new Error(`Archive ${archive} version mismatch`);
        return decoded;
      })();
      this.tables.set(archive, table);
      table.catch(() => this.tables.delete(archive));
    }
    return table;
  }
  /** decoded bytes per resident group (main thread only: src/debug/memory.ts) */
  private readonly groupBytes = new Map<string, number>();
  private readonly accounting = true;
  private readonly main = typeof window !== 'undefined';
  /** resident decoded groups and (main thread) their bytes */
  groupStats() { let bytes = 0; for (const n of this.groupBytes.values()) bytes += n; return { groups: this.groups.size, bytes }; }
  private residentBytes = 0;
  /** decoded bytes the group cache keeps resident per repository (main.ts / the scene workers set it from the memory budget) */
  static groupByteLimit = 128 << 20;
  /** and at most this many groups (interface groups are tiny: the game frame alone touches ~900 of them; the byte limit is what bounds memory) */
  static groupCountLimit = 256;
  /** Puts the raw container into the persistent store (nothing is decoded or kept in memory); no-op without a store. */
  async prefetch(archive: number, group: number): Promise<void> { await this.raw(archive, group); }
  /** The verified raw container of a group, stored but not kept in memory; undefined without a (working) persistent store. */
  async raw(archive: number, group: number): Promise<Uint8Array | undefined> {
    if (!this.store || this.storeStalled) return undefined;
    const entry = (await this.table(archive)).groups.get(group);
    return entry && this.fetchRaw(archive, group, entry);
  }
  private fetchRaw(archive: number, group: number, entry: { crc: number; version: number; whirlpool?: Uint8Array | null }) {
    const failed = () => new Error(`Cache group ${archive}:${group} checksum failed`);
    return this.fetchVerified(archive, group, entry.crc, entry.version, raw => { if (time('cache.crc32', () => crc32(raw)) !== entry.crc || entry.whirlpool && !same(time('cache.whirlpool', () => whirlpool(raw)), entry.whirlpool)) throw failed(); },
      raw => { if (time('cache.crc32', () => crc32(raw)) !== entry.crc) throw failed(); });
  }
  private dropGroup(k: string) { this.groups.delete(k); const n = this.groupBytes.get(k); if (n !== undefined) { this.groupBytes.delete(k); this.residentBytes -= n; if (this.main) { cacheBytes.groups--; cacheBytes.bytes -= n; } } }
  files(archive: number, group: number, key?: readonly number[]): Promise<Map<number, Uint8Array>> {
    const cacheKey = `${archive}:${group}:${key?.join(',') ?? ''}`;
    let result = this.groups.get(cacheKey);
    if (result) { this.groups.delete(cacheKey); this.groups.set(cacheKey, result); } // least recently used last
    if (!result) {
      result = (async () => {
        const table = await this.table(archive), entry = table.groups.get(group);
        if (!entry) throw new Error(`Cache group ${cacheKey} is absent`);
        const raw = await this.fetchRaw(archive, group, entry);
        let bytes = raw;
        if (key && (key.length !== 4 || key.some(k => !Number.isInteger(k) || k < -2147483648 || k > 4294967295))) throw new Error('Invalid map XTEA key');
        if (key?.some(k => k !== 0)) {
          if (key.length !== 4 || key.some(k => !Number.isInteger(k) || k < -2147483648 || k > 4294967295)) throw new Error('Invalid map XTEA key');
          bytes = raw.slice();
          const length = new DataView(raw.buffer, raw.byteOffset + 1, 4).getUint32(0) + (raw[0] === 0 ? 0 : 4);
          const blockLength = Math.floor(length / 8) * 8;
          bytes.set(time('cache.xtea', () => xtea(raw.subarray(5, 5 + blockLength), key, true)), 5);
        }
        const plain = await decodeContainer(bytes); return time('cache.split', () => splitGroup(plain, entry.files));
      })();
      while (this.groups.size >= CacheRepository.groupCountLimit) this.dropGroup(this.groups.keys().next().value!);
      this.groups.set(cacheKey, result); result.catch(() => this.groups.delete(cacheKey));
      if (this.accounting) result.then(m => { if (this.groups.get(cacheKey) !== result) return; let n = 0; for (const f of m.values()) n += f.byteLength; this.groupBytes.set(cacheKey, n); this.residentBytes += n; if (this.main) { cacheBytes.groups++; cacheBytes.bytes += n; }
        // bounded in bytes too (decoded copies are re-read from the store on demand): oldest groups go first, never the one just loaded
        for (const k of this.groups.keys()) { if (this.residentBytes <= CacheRepository.groupByteLimit || this.groups.size <= 1 || k === cacheKey) break; this.dropGroup(k); }
      }, () => {});
    }
    return result;
  }
}
