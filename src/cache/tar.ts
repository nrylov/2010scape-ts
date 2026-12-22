/** Minimal ustar writer/reader for the cache export / import (a flat directory of regular files). */
const enc = new TextEncoder(), dec = new TextDecoder();
const octal = (n: number, width: number) => enc.encode(n.toString(8).padStart(width - 1, '0') + '\0');

export function tarHeader(name: string, size: number, mtime = Math.floor(Date.now() / 1000)): Uint8Array {
  const h = new Uint8Array(512);
  if (enc.encode(name).length > 99) throw new Error('name too long');
  h.set(enc.encode(name), 0); h.set(octal(0o644, 8), 100); h.set(octal(0, 8), 108); h.set(octal(0, 8), 116); h.set(octal(size, 12), 124); h.set(octal(mtime, 12), 136);
  h.fill(32, 148, 156); h[156] = 48; h.set(enc.encode('ustar\0'), 257); h.set(enc.encode('00'), 263);
  let sum = 0; for (const b of h) sum += b;
  h.set(enc.encode(sum.toString(8).padStart(6, '0') + '\0 '), 148);
  return h;
}
export const tarPadding = (size: number) => new Uint8Array((512 - (size % 512)) % 512);
export const tarEnd = () => new Uint8Array(1024);

/** Entries of a tar given random access to it: [{ name, offset (of the data), size }]; throws on a damaged header. */
export async function tarEntries(read: (offset: number, length: number) => Promise<Uint8Array>, total: number): Promise<{ name: string; offset: number; size: number }[]> {
  const out: { name: string; offset: number; size: number }[] = [];
  for (let pos = 0; pos + 512 <= total;) {
    const h = await read(pos, 512);
    if (h.every(b => b === 0)) break;
    const field = (a: number, b: number) => dec.decode(h.subarray(a, b)).replace(/\0.*$/s, '').trim();
    const name = field(0, 100), size = parseInt(field(124, 136), 8), type = h[156];
    let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    if (!Number.isFinite(size) || size < 0 || sum !== parseInt(field(148, 156), 8)) throw new Error('not a valid tar file');
    if ((type === 48 || type === 0) && !name.includes('/')) out.push({ name, offset: pos + 512, size });
    pos += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}
