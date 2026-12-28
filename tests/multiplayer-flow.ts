/** Two-account WebKit flow: player trade, duel arena, clan chat and Grand Exchange through the real UI.
 *  usage: bun tests/multiplayer-flow.ts [baseUrl]   (scratch stack; the accounts use the ::tele / ::item commands) */
import { launch, check, main } from './helpers/login.ts';
import { join, cmd, pos, chat, pick, playerMenu, widgets, click, acceptChatLink, npcOption, count, slotOf, sideTab } from './helpers/two-player.ts';
import type { Page } from 'playwright-core';

const COINS = 995, AXE = 1351, LOGS = 1511, NOTED_LOGS = 1512;
const has = async (p: Page, group: number, re: RegExp) => (await widgets(p, group)).some(s => re.test(s));
const said = async (p: Page, re: RegExp) => (await chat(p, 8)).some(l => re.test(l));
const type = async (p: Page, text: string) => { await p.keyboard.type(text); await p.keyboard.press('Enter'); await p.waitForTimeout(1500); };

await main(async () => {
  const b = await launch();
  const tag = Math.floor(Math.random() * 9000 + 1000), an = `mpa${tag}`, bn = `mpb${tag}`;
  const A = await join(b, an), B = await join(b, bn);
  const together = async (x: number, y: number) => { await cmd(A, `tele ${x} ${y}`, 2500); await cmd(B, `tele ${x + 1} ${y}`, 4500); };

  // ---- trade: request, chat link, offers, both accept screens, swap
  await together(3222, 3218);
  await playerMenu(A, B); check('trade option', await pick(A, /^Trade with/)); await A.waitForTimeout(1200);
  check('trade request link', await acceptChatLink(B, /Accept trade/));
  check('trade screen on both', await has(A, 335, /Trading with/) && await has(B, 335, /Trading with/));
  const axes = [await count(A, AXE), await count(B, AXE)], coins = [await count(A, COINS), await count(B, COINS)];
  await click(A, 336, 0, await slotOf(A, AXE));
  await click(B, 336, 0, await slotOf(B, COINS), /^Offer-X/); await type(B, '10');
  check('each side sees its own and the other offer', await has(A, 335, /^31\/0 item 1351/) && await has(A, 335, /^34\/0 item 995x10 /) && await has(B, 335, /^31\/0 item 995x10 /) && await has(B, 335, /^34\/0 item 1351/));
  await click(A, 335, 16); await click(B, 335, 16); await A.waitForTimeout(1000);
  check('confirm screen lists both offers', await has(A, 334, /hatchet/i) && await has(A, 334, /Coins x 10/));
  await click(A, 334, 20); await click(B, 334, 20); await A.waitForTimeout(1500);
  check('trade completed', await count(A, AXE) === axes[0] - 1 && await count(B, AXE) === axes[1] + 1 && await count(A, COINS) === coins[0] + 10 && await count(B, COINS) === coins[1] - 10);

  // ---- duel arena: staked challenge, countdown, Fight, loser leaves, winner claims
  await together(3360, 3270);
  await playerMenu(A, B); check('challenge option', await pick(A, /^Challenge/)); await A.waitForTimeout(1200);
  if (await has(A, 627, /Warning/)) { await click(A, 627, 12); await A.waitForTimeout(1500); }
  await click(A, 640, 19); await click(A, 640, 20); await A.waitForTimeout(1200);
  check('duel request link', await acceptChatLink(B, /Accept challenge/));
  await click(B, 628, 0, await slotOf(B, COINS), /^Stake-5/);
  check('stake visible to opponent', await has(A, 631, /^103\/0 item 995x5 /));
  await click(A, 631, 101); await click(B, 631, 101); await A.waitForTimeout(3500);
  await click(A, 631, 101); await click(B, 631, 101); await A.waitForTimeout(1500);
  await click(A, 626, 53); await click(B, 626, 53); await A.waitForTimeout(6000);
  const at = await pos(B);
  check('both moved into an arena', at.y < 3262, `${at.x},${at.y}`);
  await A.evaluate(t => (window as any).__session.walk(t.x - 1, t.y), at); await A.waitForTimeout(7000);
  const rows = await playerMenu(A, B);
  check('Fight option in the arena', rows.some(r => /^Fight /.test(r)), rows[0]);
  await cmd(A, 'tele 3360 3270', 7000); // leaving the arena loses the duel
  check('winner gets the spoils screen', await has(B, 634, /Claim/) && await has(B, 634, /item 995/));
  await click(B, 634, 17);

  // ---- clan chat: setup, join, talk, rank-gated kick
  await together(3222, 3218);
  await A.evaluate(n => (window as any).__view.social.addFriend(n), bn); await A.waitForTimeout(1500);
  await sideTab(A, 625, 481); await click(A, 589, 12); await A.waitForTimeout(800);
  await click(A, 590, 22, -1, /Set prefix/); await type(A, 'Testers');
  await click(A, 590, 13, 2, /^Corporal/); await A.waitForTimeout(800);
  check('clan setup', await has(A, 590, /^22 "Testers"/) && await has(A, 590, /^13\/2 "Corporal"/));
  await click(A, 590, 3);
  for (const p of [A, B]) { await sideTab(p, 625, 481); await click(p, 589, 11); await type(p, an); }
  check('both joined', await has(B, 589, /mpa/) && await has(B, 589, /mpb/));
  await B.keyboard.press('Enter'); await type(B, '/hello clan');
  check('clan message delivered', await said(A, /^9\|.*hello clan/));
  await click(A, 589, 5, 3, /^Kick user/); await A.waitForTimeout(1500);
  check('kick', await said(B, /kicked from the channel/));

  // ---- Grand Exchange: buy, partial fill by a later sell, collect both ways, abort
  await together(3164, 3486);
  await cmd(A, 'item 995 100000', 800);
  await click(B, 634, 17).catch(() => {});
  await cmd(B, `item ${NOTED_LOGS} 6`, 1200);
  const clerks = [6528, 6529, 6530, 6531];
  for (const p of [A, B]) { if (!(await npcOption(p, clerks, /^Exchange/)) || !(await widgets(p, 105)).length) await npcOption(p, clerks, /^Exchange/); }
  await click(A, 105, 30); await A.waitForTimeout(1500);
  await A.keyboard.type('logs'); await A.waitForTimeout(2000);
  const hit = await A.evaluate(() => { const h = (window as any).__view.ui.painter.hits.find((h: any) => (h.widget.id >>> 16) === 389 && h.widget.text === 'Logs'); return h && { x: h.clip[0] + 10, y: (h.clip[1] + h.clip[3]) / 2 }; });
  check('item search finds typed name', !!hit);
  if (hit) await sideTab(A, hit.x, hit.y);
  await A.waitForTimeout(800);
  await click(A, 105, 164); await click(A, 105, 183); await click(A, 105, 190); await A.waitForTimeout(1200);
  await click(B, 105, 31); await B.waitForTimeout(1200);
  await click(B, 107, 18, await slotOf(B, NOTED_LOGS)); await B.waitForTimeout(800);
  await click(B, 105, 168); await click(B, 105, 177); await click(B, 105, 190); await B.waitForTimeout(2000);
  await click(B, 105, 18); await B.waitForTimeout(1200);
  const before = await count(B, COINS);
  await click(B, 105, 211); await B.waitForTimeout(1200);
  check('seller collects coins', await count(B, COINS) > before, `${before} -> ${await count(B, COINS)}`);
  await click(A, 105, 18); await A.waitForTimeout(1200);
  check('buyer sees a partial fill', await has(A, 105, /bought a total of <col=cc9900>6/));
  await click(A, 105, 203); await A.waitForTimeout(1500);
  const had = await count(A, COINS);
  await click(A, 105, 209); await A.waitForTimeout(800); await click(A, 105, 211); await A.waitForTimeout(1500);
  check('abort refunds and collects items', await count(A, COINS) > had && await count(A, NOTED_LOGS) + await count(A, LOGS) === 6);
  return b;
}, 420000);
