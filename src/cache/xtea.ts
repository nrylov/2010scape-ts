/** Adapted from project-authored 2010scape/shared/crypto.ts, AGPL-3.0-only. */
export function xtea(data: Uint8Array, key: readonly number[], decrypt = false) {
  if (key.length !== 4) throw new Error('XTEA requires four keys');
  const out = data.slice(); const view = new DataView(out.buffer);
  const delta = 0x9e3779b9;
  for (let pos = 0; pos + 8 <= out.length; pos += 8) {
    let a = view.getInt32(pos), b = view.getInt32(pos + 4), sum = decrypt ? 0xc6ef3720 | 0 : 0;
    for (let i = 0; i < 32; i++) {
      if (decrypt) {
        b = (b - ((((a << 4) ^ (a >>> 5)) + a) ^ (sum + key[(sum >>> 11) & 3]))) | 0;
        sum = (sum - delta) | 0;
        a = (a - ((((b << 4) ^ (b >>> 5)) + b) ^ (sum + key[sum & 3]))) | 0;
      } else {
        a = (a + ((((b << 4) ^ (b >>> 5)) + b) ^ (sum + key[sum & 3]))) | 0;
        sum = (sum + delta) | 0;
        b = (b + ((((a << 4) ^ (a >>> 5)) + a) ^ (sum + key[(sum >>> 11) & 3]))) | 0;
      }
    }
    view.setInt32(pos, a); view.setInt32(pos + 4, b);
  }
  return out;
}
