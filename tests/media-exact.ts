/**
 * W04 exact item icons: renders the inventory set from tests/media-icons.ts headlessly (Bun, JS5 cache of the scratch server) through
 * the 623 software-toolkit pipeline and writes 0xAARRGGBB pixels to local/w04/exact.json for tests/media-exact.py.
 * SET=equip: the equipment set instead, each item in the four outline/shadow variants (key id|count|outline|shadow).
 * usage: bun tests/media-exact.ts [gamma ...]   (one output per gamma: local/w04/exact[-<gamma>].json)
 */
import { openCache } from './audio-cache.ts';
import { MediaDefs } from '../src/media/models.ts';
import { ItemIcons } from '../src/media/itemSprite.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
const EQ: [number, number][] = [[1163, 1], [1007, 1], [1704, 1], [1333, 1], [1115, 1], [1189, 1], [1067, 1], [7458, 1], [4119, 1], [2550, 1], [882, 99]];
const INV: [number, number][] = [[995, 1234567], [995, 250000], [995, 15], [1512, 25], [554, 5000], [4587, 1], [4151, 1], [1127, 1], [1351, 1], [385, 1], [1038, 1], [1712, 1], [2552, 1], [2, 250], [526, 1], [563, 12], [882, 99], [1513, 1], [1275, 1], [4131, 1], [1205, 1], [1540, 1], [6570, 1], [2434, 1], [3024, 1], [1621, 1], [1042, 1], [1969, 1]];
const cache = await openCache();
if (!cache) throw new Error('scratch server JS5 (59310) unreachable');
const defs = new MediaDefs(cache);
mkdirSync('local/w04', { recursive: true });
for (const g of process.argv.length > 2 ? process.argv.slice(2) : ['']) {
  if (g) (globalThis as { __iconGamma?: number }).__iconGamma = Number(g);
  const icons = new ItemIcons(defs, { font: () => new Promise(() => {}) }, () => {});
  const out: Record<string, number[]> = {};
  if (process.env.SET === 'equip') {
    for (const [id, n] of EQ) for (const [o, sh] of [[0, 0], [1, 0], [0, 0x302020], [1, 0x302020]]) {
      const b = await icons.pixels(id, n, o, sh, false);
      out[`${id}|${n}|${o}|${sh}`] = b ? Array.from(b.px) : [];
    }
  } else for (const [id, n] of INV) {
    const b = await icons.pixels(id, n, 1, 0x302020, false); // inventory: outline 1, shadow 0x302020
    out[`${id}|${n}`] = b ? Array.from(b.px) : [];
  }
  writeFileSync(`local/w04/exact${process.env.SET === 'equip' ? '-equip' : ''}${g ? '-' + g : ''}.json`, JSON.stringify(out));
}
cache.close();
process.exit(0);
