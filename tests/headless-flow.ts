/** Smoke test of the headless client (tools/headless) against a running stack. usage: RELAY=http://127.0.0.1:59320 bun tests/headless-flow.ts */
import { connectRelay, login } from '../tools/headless/client.ts';
import { check, report } from './helpers/login.ts';

console.info = console.debug = console.warn = () => {};
const relay = await connectRelay(process.env.RELAY ?? 'http://127.0.0.1:59320');
const h = await login(relay, 's' + Math.floor(Math.random() * 1e6));
const start = h.me();
await h.walk(start.x - 3, start.y);
check('walk', h.me().x < start.x, `${start.x} -> ${h.me().x}`);
const inv = await h.inv();
check('inventory names', inv.length > 0 && inv.every(i => i.name), inv.map(i => i.name).join(', '));
await h.item(inv[0].id, 'Drop');
await h.until('drop', () => h.world.groundItems.some(g => g.id === inv[0].id), 10000);
await h.take(inv[0].id);
let back = false;
for (let i = 0; i < 20 && !back; i++) { await h.wait(500); back = (await h.inv()).some(x => x.id === inv[0].id); }
check('drop and take', back, h.chat(3).join(' | '));
const npcs = await h.npcs(12);
check('npcs named', npcs.some(n => n.name && n.options?.length), npcs.slice(0, 3).map(n => n.name).join(', '));
await h.type('headless smoke');
await h.wait(1200);
check('public chat echoed', h.chat(8).some(l => /headless smoke/i.test(l)), h.chat(3).join(' | '));
// Brimhaven's dock is a bridge deck: its stall is placed one map plane above the player's (new accounts are admins, so tele works).
await h.command('tele 2678 3152');
await h.until('teleport', () => h.world.x === 2678, 10000);
await h.wait(2000);
const deck = await h.locs(6, 'Antiques');
check('loc on a bridge deck', deck.some(l => l.x === 2678 && l.y === 3153), JSON.stringify(deck));
await h.logout();
check('logged out', h.session.status !== 'playing', h.session.status);
process.exit(await report());
