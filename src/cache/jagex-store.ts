/**
 * The genuine Jagex file-store layout (what the original client keeps in ~/jagexcache/.../ and private servers in ~/.2010scape): one
 * `main_file_cache.dat2` of 520-byte sectors and one `main_file_cache.idx<archive>` per archive (idx255 = the archives' reference tables).
 *
 *   idx entry (6 bytes at group*6): data length (3, big endian) + first sector (3)
 *   sector (520 bytes at sector*520): group id (2) + part (2) + next sector (3) + archive id (1) + 512 data bytes; sector 0 is unused
 *   group data: the raw JS5 container + the 2-byte revision trailer (version & 0xffff) the original client appends
 *
 * This module is the format only, over a tiny random-access interface (`Raf`), so the same code runs on an OPFS sync access handle (in the
 * storage worker), a File System Access file in a folder the user picked, and memory (tests). Containers are stored exactly as the server
 * sent them; callers verify them against the reference table (CRC32/whirlpool) before use, so a damaged or outdated entry only costs a
 * refetch. Writes are append-only unless the new data needs the same number of sectors (then the chain is rewritten in place); a group that
 * grew leaves its old sectors unreferenced (`wasted`), reclaimed by exporting and re-importing the cache.
 */
export const SECTOR = 520, SECTOR_DATA = 512;

export interface Raf {
  size(): Promise<number> | number;
  /** up to `length` bytes at `offset` (shorter at the end of the file) */
  read(offset: number, length: number): Promise<Uint8Array> | Uint8Array;
  /** writes at `offset`, zero-filling any gap past the end */
  write(offset: number, data: Uint8Array): Promise<void> | void;
  flush(): Promise<void> | void;
  truncate(size: number): Promise<void> | void;
  close(): Promise<void> | void;
}
export interface FileProvider { open(name: string): Promise<Raf>; }

export const DAT = 'main_file_cache.dat2';
export const idxName = (archive: number) => `main_file_cache.idx${archive}`;

export class JagexStore {
  private dat?: Raf;
  private readonly idx = new Map<number, Raf>();
  /** serialised: a write chain (sectors, then the idx entry) must not interleave with another operation */
  private queue: Promise<unknown> = Promise.resolve();
  readonly stats = { reads: 0, writes: 0, rewrites: 0, appends: 0, wasted: 0, rejected: 0 };
  constructor(private readonly files: FileProvider) {}

  private run<T>(fn: () => Promise<T>): Promise<T> { const r = this.queue.then(fn, fn); this.queue = r.catch(() => {}); return r; }
  private async datFile() { return this.dat ??= await this.files.open(DAT); }
  private async idxFile(archive: number) { let f = this.idx.get(archive); if (!f) this.idx.set(archive, f = await this.files.open(idxName(archive))); return f; }
  private async entry(archive: number, group: number): Promise<{ length: number; sector: number } | undefined> {
    const f = await this.idxFile(archive), b = await f.read(group * 6, 6);
    if (b.length < 6) return undefined;
    const length = (b[0] << 16) | (b[1] << 8) | b[2], sector = (b[3] << 16) | (b[4] << 8) | b[5];
    return length > 0 && sector > 0 ? { length, sector } : undefined;
  }

  /** The stored bytes (container + 2-byte revision) of a group, or undefined when absent / the chain is damaged. */
  read(archive: number, group: number): Promise<Uint8Array | undefined> { return this.run(() => this.readNow(archive, group)); }
  private async readNow(archive: number, group: number): Promise<Uint8Array | undefined> {
    if (group < 0 || group > 0xffff) return undefined;
    const e = await this.entry(archive, group); if (!e) return undefined;
    const dat = await this.datFile(), datSectors = Math.floor(await dat.size() / SECTOR);
    const out = new Uint8Array(e.length), parts = Math.ceil(e.length / SECTOR_DATA);
    let part = 0, sector = e.sector, pos = 0;
    this.stats.reads++;
    while (part < parts) {
      if (sector <= 0 || sector >= datSectors) return this.bad();
      // read the whole remaining run in one go (appended chains are contiguous), then follow the headers
      const run = Math.min(parts - part, datSectors - sector), buf = await dat.read(sector * SECTOR, run * SECTOR);
      if (buf.length < run * SECTOR) return this.bad();
      let next = sector;
      for (let i = 0; i < run && part < parts; i++) {
        const o = i * SECTOR;
        const id = (buf[o] << 8) | buf[o + 1], p = (buf[o + 2] << 8) | buf[o + 3], n = (buf[o + 4] << 16) | (buf[o + 5] << 8) | buf[o + 6], a = buf[o + 7];
        if (id !== group || p !== part || a !== archive) return this.bad();
        const take = Math.min(SECTOR_DATA, e.length - pos);
        out.set(buf.subarray(o + 8, o + 8 + take), pos); pos += take; part++; next = n;
        if (part < parts && n !== sector + i + 1) break; // the chain leaves this run: re-read from `next`
      }
      sector = next;
    }
    return out;
  }
  private bad(): undefined { this.stats.rejected++; return undefined; }

  /** Stores `data` (container + revision trailer) as the group's content. */
  write(archive: number, group: number, data: Uint8Array): Promise<void> { return this.run(() => this.writeNow(archive, group, data)); }
  private async writeNow(archive: number, group: number, data: Uint8Array): Promise<void> {
    if (group < 0 || group > 0xffff || archive < 0 || archive > 255 || !data.length || data.length > 0xffffff) throw new Error('cannot store this group');
    const need = Math.ceil(data.length / SECTOR_DATA), dat = await this.datFile(), idx = await this.idxFile(archive);
    const old = await this.entry(archive, group);
    let sectors: number[] | undefined;
    if (old && Math.ceil(old.length / SECTOR_DATA) === need) sectors = await this.chain(dat, archive, group, old, need); // same size class: rewrite in place
    const buf = new Uint8Array(need * SECTOR);
    const place = (s: number[]) => {
      for (let i = 0; i < need; i++) {
        const o = i * SECTOR, next = i + 1 < need ? s[i + 1] : 0, take = Math.min(SECTOR_DATA, data.length - i * SECTOR_DATA);
        buf[o] = group >> 8; buf[o + 1] = group & 255; buf[o + 2] = i >> 8; buf[o + 3] = i & 255; buf[o + 4] = next >> 16; buf[o + 5] = (next >> 8) & 255; buf[o + 6] = next & 255; buf[o + 7] = archive;
        buf.set(data.subarray(i * SECTOR_DATA, i * SECTOR_DATA + take), o + 8);
      }
    };
    let first: number;
    if (sectors) {
      place(sectors); first = sectors[0];
      // a chain is usually contiguous: one write; otherwise one per sector
      if (sectors.every((s, i) => s === first + i)) await dat.write(first * SECTOR, buf);
      else for (let i = 0; i < need; i++) await dat.write(sectors[i] * SECTOR, buf.subarray(i * SECTOR, (i + 1) * SECTOR));
      this.stats.rewrites++;
    } else {
      const size = await dat.size();
      first = Math.max(1, Math.ceil(size / SECTOR));
      place(Array.from({ length: need }, (_, i) => first + i));
      await dat.write(first * SECTOR, buf);
      if (old) this.stats.wasted += Math.ceil(old.length / SECTOR_DATA) * SECTOR;
      this.stats.appends++;
    }
    await idx.write(group * 6, Uint8Array.of(data.length >> 16, (data.length >> 8) & 255, data.length & 255, first >> 16, (first >> 8) & 255, first & 255)); // after the data: a torn write keeps the old entry
    this.stats.writes++;
  }
  /** the sector numbers of an existing chain (undefined when it is damaged: the caller appends instead) */
  private async chain(dat: Raf, archive: number, group: number, e: { length: number; sector: number }, parts: number): Promise<number[] | undefined> {
    const out: number[] = [], total = Math.floor(await dat.size() / SECTOR);
    let s = e.sector;
    for (let part = 0; part < parts; part++) {
      if (s <= 0 || s >= total) return undefined;
      const h = await dat.read(s * SECTOR, 8);
      if (h.length < 8 || ((h[0] << 8) | h[1]) !== group || ((h[2] << 8) | h[3]) !== part || h[7] !== archive) return undefined;
      out.push(s); s = (h[4] << 16) | (h[5] << 8) | h[6];
    }
    return out;
  }

  flush(): Promise<void> { return this.run(async () => { await this.dat?.flush(); for (const f of this.idx.values()) await f.flush(); }); }
  /** the size of the data file: the on-disk cost of the cache (the idx files add 6 bytes per group) */
  bytes(): Promise<number> { return this.run(async () => Number(await (await this.datFile()).size())); }
  /** empties every file */
  clear(): Promise<void> { return this.run(async () => { await (await this.datFile()).truncate(0); for (const f of this.idx.values()) await f.truncate(0); }); }
  close(): Promise<void> { return this.run(async () => { const all = [this.dat, ...this.idx.values()]; this.dat = undefined; this.idx.clear(); for (const f of all) { try { await f?.flush(); await f?.close(); } catch { /* already closed */ } } }); }
}

/** the revision trailer the original client appends to every stored group */
export function withRevision(raw: Uint8Array, version: number): Uint8Array {
  const out = new Uint8Array(raw.length + 2); out.set(raw); out[raw.length] = (version >> 8) & 255; out[raw.length + 1] = version & 255; return out;
}
/** the container without its trailer, or undefined when the stored revision differs from `version` (low 16 bits; undefined = not checked) */
export function stripRevision(stored: Uint8Array, version?: number): Uint8Array | undefined {
  if (stored.length < 3) return undefined;
  if (version !== undefined && (((stored[stored.length - 2] << 8) | stored[stored.length - 1]) !== (version & 0xffff))) return undefined;
  return stored.subarray(0, stored.length - 2);
}

/** Memory-backed file (tests). */
export class MemoryRaf implements Raf {
  private buf = new Uint8Array(0); private len = 0;
  size() { return this.len; }
  read(offset: number, length: number) { return this.buf.slice(Math.min(offset, this.len), Math.min(this.len, offset + length)); }
  write(offset: number, d: Uint8Array) {
    const end = offset + d.length;
    if (end > this.buf.length) { const n = new Uint8Array(Math.max(this.buf.length * 2, end)); n.set(this.buf.subarray(0, this.len)); this.buf = n; }
    this.buf.set(d, offset); this.len = Math.max(this.len, end);
  }
  flush() {}
  truncate(n: number) { if (n < this.len) this.buf.fill(0, n, this.len); this.len = n; }
  close() {}
}
