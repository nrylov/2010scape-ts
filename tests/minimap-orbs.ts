/** WebKit flow: the minimap orbs (748 health, 749 prayer, 750 run, 747 summoning) follow their values. Values are fed as server packets to the
 *  interface runtime (life points = varbit 7198 (text and colour), Hitpoints level = the Skill packet (health fill), poison = varp 102, prayer / summoning = the Skill packet).
 *  usage: BASE=http://127.0.0.1:<port>/ bun tests/minimap-orbs.ts */
import { launch, desktopWorld, check, shot } from './helpers/settings.ts';
import { main } from './helpers/login.ts';
import type { Page } from 'playwright-core';

const send = (p: Page, op: number, bytes: number[]) => p.evaluate(async ([op, b]) => {
  const ui = (window as any).__view.ui; await ui.packet(op, Uint8Array.from(b as number[])); await new Promise(r => setTimeout(r, 400));
}, [op, bytes] as const);
/** Painted text / sprite / height / colour of orb widgets. */
const look = (p: Page, g: number) => p.evaluate(g => (window as any).__view.ui.runtime.state.all().filter((w: any) => w.id >>> 16 === g)
  .map((w: any) => ({ c: w.id & 0xffff, text: w.text, sprite: w.sprite, h: w.layout.height, color: w.colour })), g) as Promise<{ c: number; text: string; sprite: number; h: number; color: number }[]>;
const at = async (p: Page, g: number, c: number) => (await look(p, g)).find(w => w.c === c)!;
// VarbitLarge: add16 id, le32 value; VarpSmall: sub8 value, le16 id; Skill: id, level, inverse32 xp
const varbit = (id: number, v: number) => [id >> 8, (id + 128) & 255, v & 255, (v >> 8) & 255, 0, 0];
const xp99 = 13034431, inv = (v: number) => [(v >> 16) & 255, (v >> 24) & 255, v & 255, (v >> 8) & 255];

await main(async () => {
  const b = await launch(); const p = await desktopWorld(b, '&mode=fixed');
  const { ServerOp } = await import('../src/ui/protocol.ts');
  const skill = (id: number, level: number) => send(p, ServerOp.Skill, [id, level, ...inv(xp99)]);
  await skill(3, 99); await skill(5, 99); await skill(23, 99);
  const lp = async (v: number) => { await send(p, ServerOp.VarbitLarge, varbit(7198, v)); return { text: await at(p, 748, 8), fill: await at(p, 748, 4), cover: await at(p, 748, 6) }; };
  const full = await lp(990), half = await lp(400), low = await lp(100);
  console.log('health', JSON.stringify({ full, half, low }));
  check('health orb text follows the life points', full.text.text === '990' && half.text.text === '400' && low.text.text === '100');
  check('health orb colour: green, then orange, then red', full.text.color !== half.text.color && half.text.color !== low.text.color);
  // the dark cover (748:6, sprite 1245) is sized from the Hitpoints stat's current level (Skill packet), not from varbit 7198
  check('varbit 7198 alone leaves the health orb full', low.cover.h === full.cover.h && low.cover.h === 0);
  await skill(3, 40); const c40 = await at(p, 748, 6); await skill(3, 10); const c10 = await at(p, 748, 6);
  check('health orb drains with the Hitpoints level', c40.h > 0 && c10.h > c40.h, `${c40.h} ${c10.h}`);
  await shot(p, 'orbs-low');
  await send(p, ServerOp.VarpSmall, [(128 - 30) & 255, 102, 0]);
  const poisoned = await at(p, 748, 4);
  check('poison recolours the health orb', poisoned.sprite !== low.fill.sprite, `${low.fill.sprite} -> ${poisoned.sprite}`);
  for (const [name, g, stat, textC, fillC] of [['prayer', 749, 5, 4, 3], ['summoning', 747, 23, 5, 4]] as const) {
    const a = { t: await at(p, g, textC), f: await at(p, g, fillC) }; await skill(stat, 10);
    const c = { t: await at(p, g, textC), f: await at(p, g, fillC) }; console.log(name, JSON.stringify({ a, c }));
    check(`${name} orb follows its points`, a.t?.text === '99' && c.t?.text === '10' && c.f.h > a.f.h);
  }
  await send(p, ServerOp.RunEnergy, [100]); const run = await look(p, 750); await send(p, ServerOp.RunEnergy, [10]); const tired = await look(p, 750);
  console.log('run', JSON.stringify({ run, tired }));
  check('run orb text and fill follow the energy', tired.some(w => w.text === '10') && tired.some((w, i) => w.sprite === 1245 && w.h > run[i].h));
  await shot(p, 'orbs-drained');
  await b.close();
}, 180000);
