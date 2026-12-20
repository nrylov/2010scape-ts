/** usage: bun tests/interfaces-audit.ts <ref|ours> [nameRegex|group:<g>]   -> local/audit/<kind>/<case>.png (+ local/audit/<kind>/_base.png)  */
import { openClient, sleep, type Kind } from './interfaces-audit-lib.ts';
import { cases, TAB_X, TAB_Y } from './interfaces-audit-cases.ts';
const kind = process.argv[2] as Kind, filter = process.argv[3] ?? '';
const user = (kind === 'ref' ? 'auditr' : 'audito') + (process.env.SUFFIX ?? '1');
const sel = cases.filter(c => !filter || (filter.startsWith('group:') ? c.group === filter.slice(6) : new RegExp(filter).test(c.name)));
const c = await openClient(kind, user);
await c.cmd('master', 1500); await c.cmd('tele 3226 3218 3', 4000);
await c.shot('_base');
for (const k of sel) {
  try {
    for (const cmd of k.cmds ?? []) await c.cmd(cmd, 1500);
    if (k.tab === 4) { await c.page.mouse.click(TAB_X[0], TAB_Y); await sleep(500); }
    if (k.tab !== undefined) { await c.page.mouse.click(TAB_X[k.tab], TAB_Y); await sleep(900); }
    for (const [x, y] of k.clicks ?? []) { await c.page.mouse.click(x, y); await sleep(600); }
    for (const [[x0, y0], [x1, y1]] of k.drags ?? []) {
      await c.page.mouse.move(x0, y0); await sleep(150); await c.page.mouse.down(); await sleep(150);
      for (let i = 1; i <= 8; i++) { await c.page.mouse.move(x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8); await sleep(60); }
      await sleep(150); await c.page.mouse.up(); await sleep(700);
    }
    if (k.rclick) { await c.page.mouse.move(...k.rclick); await sleep(200); await c.page.mouse.click(k.rclick[0], k.rclick[1], { button: 'right' }); await sleep(700); }
    await sleep(k.wait ?? 900);
    if (!k.rclick) { await c.page.mouse.move(...(k.hover ?? [512, 130])); await sleep(k.hover ? 900 : 200); }
    await c.shot(k.name); console.log(kind, 'shot', k.name);
  } catch (e) { console.log(kind, 'FAIL', k.name, String(e).slice(0, 100)); }
  if (!k.keep) { if (k.rclick) { await c.page.mouse.move(512, 300); await sleep(300); } await c.page.keyboard.press('Escape'); await sleep(500); await c.page.keyboard.press('Escape'); await sleep(300); if (k.tab !== undefined) { await c.page.mouse.click(TAB_X[4], TAB_Y); await sleep(300); } }
}
await c.close();
