/** usage: bun tests/interfaces-audit-heads.ts <ref|ours> [nameRegex]  -> local/heads/<kind>/<case>-<n>.png
 *  Real NPC/player chat heads: spawn an NPC next to the player (`npc <name>`), talk to it, capture each dialogue page (Continue clicks). */
import { openClient, sleep, type Kind } from './interfaces-audit-lib.ts';
import { mkdirSync } from 'node:fs';
export const prep: Record<string, string[]> = { helm: ['item 1153'], mithhelm: ['item 1159'] };
export const headCases: { name: string; npc: string; pages?: number }[] = [
  { name: 'hans', npc: '0' }, { name: 'cook', npc: '278' }, { name: 'wiseold', npc: '2253' }, { name: 'man', npc: '1' }, { name: 'guard', npc: '9' },
  { name: 'goblin', npc: '3264' }, { name: 'doric', npc: '284' }, { name: 'fenk', npc: '1670' }, { name: 'ug', npc: '1553' }, { name: 'multi697', npc: '697' },
  { name: 'gnome', npc: '66' }, { name: 'helm', npc: '0' }, { name: 'mithhelm', npc: '0' }, { name: 'aris', npc: '9362' },
];
if (import.meta.main) {
  const kind = process.argv[2] as Kind, filter = process.argv[3] ?? '';
  const user = (kind === 'ref' ? 'auditr' : 'audito') + (process.env.SUFFIX ?? '1');
  const c = await openClient(kind, user);
  const out = `local/heads/${kind}`; mkdirSync(out, { recursive: true });
  await c.cmd('master', 1000);
  const wear = process.env.WEAR; // e.g. WEAR=987,633 clicks that inventory slot after `item` (helm cases)
  let i = 0; const base = Number(process.env.BASE ?? 1800 + Math.floor(Math.random() * 1200));
  for (const k of headCases.filter(k => !filter || new RegExp(filter).test(k.name))) {
    await c.cmd(`tele ${base + 8 * i++} 3200 3`, 6500);
    for (const cmd of prep[k.name] ?? []) await c.cmd(cmd, 800);
    if (prep[k.name] && wear) { const [wx, wy] = wear.split(',').map(Number); await c.page.mouse.click(wx, wy); await sleep(1200); await c.shot(`h-${k.name}-eq`); }
    await c.cmd(`npc ${k.npc}`, 900);
    const X = Number(process.env.NX ?? 610), Y = Number(process.env.NY ?? 345);
    await c.page.mouse.click(X, Y); await sleep(5000);
    for (let p = 0; p < (k.pages ?? 4); p++) {
      await c.page.mouse.move(512, 130); await sleep(900);
      await c.shot(`h-${k.name}-${p}`); console.log(kind, 'shot', k.name, p);
      await c.page.keyboard.press(p === 1 ? '1' : 'Space'); await sleep(1500);
    }
    await c.page.keyboard.press('Escape'); await sleep(500);
  }
  await c.close();
}
