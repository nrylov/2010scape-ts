/** World-map parity run: usage `bun tests/interfaces-audit-worldmap.ts <ref|ours> [spot ...]` (spots: lumbridge varrock taverley).
 *  Each spot: teleport, open the map with the minimap globe (the real flow: the 755 script selects the area and centres on the player),
 *  wait until the "Loading..." bar is gone, then shoot the view, a 200x-100px drag pan and one zoom-in click -> local/audit/<kind>/wm-<spot>[-pan|-zoom].png.
 *  `bun tests/interfaces-audit-worldmap.ts diff` prints the per-image mean difference (ref vs ours, bottom bar excluded). */
import { openClient, sleep, type Kind } from './interfaces-audit-lib.ts';
import { execFileSync } from 'node:child_process';

const SPOTS: Record<string, string> = { lumbridge: 'tele 3226 3218 0', varrock: 'tele 3213 3424 0', taverley: 'tele 2887 9800 0' };
const kind = process.argv[2] as Kind | 'diff';
if (kind === 'diff') {
  const py = `
import sys, numpy as np
from PIL import Image
for spot in sys.argv[1:]:
    for suffix in ('', '-pan', '-zoom'):
        try: a = Image.open(f'local/audit/ref/wm-{spot}{suffix}.png').convert('RGB'); b = Image.open(f'local/audit/ours/wm-{spot}{suffix}.png').convert('RGB')
        except Exception: continue
        d = np.abs(np.asarray(a, dtype=int) - np.asarray(b, dtype=int)).sum(axis=2)[40:725, :]
        print(f'{spot}{suffix:6} mean {d.mean() / 3:6.2f}  bad(>60) {(d > 60).mean():.4f}')
`;
  console.log(execFileSync('python3', ['-c', py, ...(process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(SPOTS))], { encoding: 'utf8' }));
  process.exit(0);
}
const spots = process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(SPOTS);
const c = await openClient(kind, (kind === 'ref' ? 'auditr' : 'audito') + 'wm' + (process.env.SUFFIX ?? ''));
await c.cmd('master', 1500);
const loaded = async () => {
  for (let i = 0; i < 40; i++) {
    await sleep(3000);
    if (kind === 'ours') { if (await c.page.evaluate(() => (window as any).__view.ui.worldMap.progress === 100)) return; }
    else { const px = await c.page.evaluate(() => 0); void px; const buf = await c.page.screenshot({ clip: { x: 358, y: 336, width: 6, height: 4 } }); if (!isLoadingBar(buf)) return; }
  }
};
/** the reference has no state to poll: the loading bar's dark-red outline (140,17,17) at the left edge of the box */
function isLoadingBar(png: Buffer): boolean { return png.includes(Buffer.from([140, 17, 17])) || png.length < 400 && false; }
for (const spot of spots) {
  await c.cmd(SPOTS[spot], 4000);
  await c.page.mouse.click(998, 150);
  await sleep(spot === 'lumbridge' && kind === 'ref' ? 30000 : 8000); await loaded(); await sleep(1500);
  await c.page.mouse.move(512, 120); await sleep(300);
  await c.shot(`wm-${spot}`);
  await c.page.mouse.move(600, 400); await c.page.mouse.down();
  for (let i = 1; i <= 10; i++) { await c.page.mouse.move(600 - i * 20, 400 - i * 10); await sleep(40); }
  await c.page.mouse.up(); await sleep(800); await c.page.mouse.move(512, 120); await sleep(300);
  await c.shot(`wm-${spot}-pan`);
  await c.page.mouse.click(1008, 735); await sleep(2500); await c.page.mouse.move(512, 120); await sleep(300);
  await c.shot(`wm-${spot}-zoom`);
  console.log(kind, 'done', spot);
  await c.page.keyboard.press('Escape'); await sleep(2500);
  await c.page.mouse.click(1008, 735).catch(() => {}); // no-op when closed
}
await c.close();
