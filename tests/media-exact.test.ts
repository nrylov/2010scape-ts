/**
 * W04 exact item icons: the 28 inventory sprites of tests/media-icons.ts rendered through the 623 software-toolkit pipeline
 * (src/media/item623.ts, soft623.ts) must stay pixel-identical to what was verified against the original client
 * (local/w04/ref-inv.png, tests/media-exact.py: 28/28 icons 100% exact at that run's palette gamma 0.68976).
 * Needs the scratch server's JS5 (59310); skipped when unreachable.
 */
import { expect, test } from 'bun:test';
import { openCache } from './audio-cache.ts';
import { MediaDefs } from '../src/media/models.ts';
import { ItemIcons } from '../src/media/itemSprite.ts';

/** sha1 (first 12 hex) of the little-endian 36x32 ARGB pixels, outline 1, shadow 0x302020 (inventory) */
const EXPECTED: Record<string, string> = {
  '995|1234567': '5aaa7d1dd339', '995|15': '1107b388c03d', '1512|25': '495bb915b707', '554|5000': 'b6779c8df494',
  '4587|1': '8655218f01da', '4151|1': 'd8868714ba83', '1127|1': '9455d64aa90f', '1351|1': '2ca88243cdf4', '385|1': '40db4f6b6bb0',
  '1038|1': 'e610d1e5f2c3', '1712|1': 'acf808771613', '2552|1': 'b21273fb3853', '2|250': '4d1c0086abcc', '526|1': 'd7fe840109c9',
  '563|12': '5e96fedd361e', '882|99': '5b4f42dfd694', '1513|1': 'e4952967cff0', '1275|1': 'ed067c04eba5', '4131|1': 'bee46f42d0db',
  '1205|1': '62f5168e7de3', '1540|1': 'bb393021ac7a', '6570|1': '99611e807e00', '2434|1': '3376936fe695', '3024|1': 'fb2406e10e0e',
  '1621|1': '2cd9530e936d', '1042|1': '0003efa0b9da', '1969|1': 'a35967a805d6',
};

test('item icons match the original client sprites', async () => {
  const cache = await openCache();
  if (!cache) { console.warn('scratch JS5 unreachable; skipped'); return; }
  const g = globalThis as { __iconGamma?: number };
  g.__iconGamma = 0.68976;
  try {
    const icons = new ItemIcons(new MediaDefs(cache), { font: () => new Promise(() => {}) }, () => {});
    const got: Record<string, string> = {};
    for (const key of Object.keys(EXPECTED)) {
      const [id, n] = key.split('|').map(Number);
      const b = await icons.pixels(id, n, 1, 0x302020, false);
      got[key] = b ? new Bun.CryptoHasher('sha1').update(new Uint8Array(b.px.buffer, b.px.byteOffset, b.px.byteLength)).digest('hex').slice(0, 12) : 'none';
    }
    expect(got).toEqual(EXPECTED);
  } finally { delete g.__iconGamma; cache.close(); }
}, 60000);
