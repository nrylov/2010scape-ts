/**
 * W05 end-to-end interaction flows in WebKit on the scratch server: dialogue (click + keyboard), make-X, enter amount,
 * bank, shop, inventory ops/drag, ground items, interface close. usage: bun tests/interaction-flow.ts [baseUrl] [section...]
 * Shots: local/interaction-<name>.png. Each section prints PASS/FAIL lines; exit code 1 on any FAIL.
 */
import { start } from './interaction-helpers.ts';
import { clickFrame } from './helpers/login.ts';
const only = process.argv.slice(3);
const t = await start('intf' + Math.floor(Math.random() * 1e5));
const { p } = t;
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`); if (!ok) failed++; };
const ops = (r: { op: number }[]) => r.filter(x => x.op !== 83).map(x => x.op);
const bytes = (r: { op: number; body: number[] }[], op: number) => r.filter(x => x.op === op).map(x => x.body);
const sections: Record<string, () => Promise<void>> = {
  async dialogue() {
    check('talk-to Hans opens the NPC chat', await t.talkTo(0));
    let d = await t.dialogue();
    check('241 NPC chat shown with continue text', d.group === 241 && d.texts.some(x => x.includes('Click here to continue')), d); await t.shot('dialogue-npc');
    // click "Click here to continue": ResumePauseButton (11) addLe16 slot(-1) + inverse32(241:5)
    await t.sent(true);
    const c = await t.widgetPoint('h.widget.id === (241 << 16 | 5)');
    await p.mouse.move(c!.x, c!.y); await p.waitForTimeout(300);
    check('hover over Continue shows the entry', ((await p.evaluate(() => (window as any).__view.ui.hoverText)) ?? '').startsWith('Continue'));
    await p.mouse.click(c!.x, c!.y); await p.waitForTimeout(2500);
    const sent = await t.sent(true);
    check('continue click sent op 11 with exact bytes', JSON.stringify(bytes(sent, 11)) === JSON.stringify([[0x7f, 0xff, 0xf1, 0x00, 0x05, 0x00]]), sent);
    d = await t.dialogue();
    check('options dialogue (230) follows', d.group === 230 && d.texts.length === 4, d); await t.shot('dialogue-options');
    // click option 3 (component 4): op 11 with component 4, then the player chat (64) shows what we said
    const o = await t.widgetPoint('h.widget.id === (230 << 16 | 4)');
    await p.mouse.click(o!.x, o!.y); await p.waitForTimeout(2500);
    const sent2 = await t.sent(true);
    check('option click sent op 11 for 230:4', JSON.stringify(bytes(sent2, 11)) === JSON.stringify([[0x7f, 0xff, 0xe6, 0x00, 0x04, 0x00]]), sent2);
    d = await t.dialogue();
    check('player chat 64 echoes the option', d.group === 64 && d.texts.some(x => x.includes("I'm lost")), d); await t.shot('dialogue-player');
    // keyboard: space continues (packet 19 key 83)
    await p.keyboard.press('Space'); await p.waitForTimeout(2500);
    const sent3 = await t.sent(true);
    check('space reports Jagex key 83 in packet 19', sent3.some(x => x.op === 19 && x.body[0] === 83), sent3);
    d = await t.dialogue();
    check('space advanced to the NPC answer (241)', d.group === 241 && d.texts.some(x => x.includes('Lumbridge Castle')), d);
    await p.keyboard.press('Space'); await p.waitForTimeout(2500);
    d = await t.dialogue();
    check('last page closes the chatbox (IfCloseSub)', d.group === -1, d); await t.shot('dialogue-closed');
    // talk again, pick option 1 by number key
    check('second conversation', await t.talkTo(0));   // not onto Hans's own tile: the client hides an actor sharing the player's tile (client.h)
    await p.keyboard.press('Space'); await p.waitForTimeout(2500);
    await t.sent(true);
    await p.keyboard.press('Digit1'); await p.waitForTimeout(2500);
    const sent4 = await t.sent(true);
    check('digit 1 reports key 16', sent4.some(x => x.op === 19 && x.body[0] === 16), sent4);
    d = await t.dialogue();
    check('option 1 chosen by key (player chat 64)', (d.group === 64 || d.group === 65) && d.texts.some(x => x.includes('in charge')), d);
    await p.keyboard.press('Space'); await p.waitForTimeout(2000); await p.keyboard.press('Space'); await p.waitForTimeout(2000);
  },

  async makex() {
    for (const c of ['empty', 'item 946 1', 'item 1511 10']) { await t.cmd(c); await p.waitForTimeout(400); }
    await p.waitForTimeout(1200); await t.sent(true);
    await p.evaluate(() => (window as any).__session.itemOnItem(0, 946, 1, 1511)); await p.waitForTimeout(2500);
    let d = await t.dialogue();
    check('knife on logs opens the fletching make-X (905)', d.group === 905 && d.texts.some(x => x.includes('Arrow shaft')), d); await t.shot('makex');
    const pt = await t.widgetPoint('h.widget.id === (905 << 16 | 14)');
    await p.mouse.move(pt!.x, pt!.y); await p.waitForTimeout(400);
    const hover: string = await p.evaluate(() => (window as any).__view.ui.hoverText ?? '');
    check('hover on the product reads Make ...', hover.startsWith('Make'), hover);
    await t.sent(true);
    await p.mouse.click(pt!.x, pt!.y); await p.waitForTimeout(3000);
    const sent = await t.sent(true);
    check('product click sent op 11 for 905:14', JSON.stringify(bytes(sent, 11)) === JSON.stringify([[0x7f, 0xff, 0x89, 0x03, 0x0e, 0x00]]), sent);
    const chat = await t.chat(3);
    check('server answered with the fletching message', chat.some((x: string) => x.includes('carefully cut')), chat);
    d = await t.dialogue(); check('make-X closed after the choice', d.group === -1, d);
    // keyboard: reopen, space makes the default product
    await t.cmd('item 1511 10'); await p.waitForTimeout(800);
    await p.evaluate(() => (window as any).__session.itemOnItem(0, 946, 1, 1511)); await p.waitForTimeout(2500);
    await t.sent(true); await p.keyboard.press('Space'); await p.waitForTimeout(2500);
    const sent2 = await t.sent(true);
    check('space in make-X reports key 83 and closes the box', sent2.some(x => x.op === 19 && x.body[0] === 83) && (await t.dialogue()).group === -1, sent2);
  },
  async bank() {
    for (const c of ['empty', 'item 1511 10', 'item 590 1', 'item 995 100']) { await t.cmd(c); await p.waitForTimeout(400); }
    await t.cmd('tele 3185 3437'); await p.waitForTimeout(4000);
    await t.sent(true);
    check('Bank option on a banker opens 762/763', await t.npcOption(44, 'Bank', -1, 0) && (await t.groups()).includes(762) && (await t.groups()).includes(763), await t.groups());
    await p.waitForTimeout(2000); await t.shot('bank-open');
    const lg = (await t.widgetPoint('h.widget.itemId === 1511'))!;
    await p.mouse.click(lg.x, lg.y, { button: 'right' }); await p.waitForTimeout(500);
    const rows = await p.evaluate(() => (window as any).__view.ui.menu.entries.map((e: any) => e.option.replace(/<[^>]*>/g, '')).reverse());
    check('bank-side backpack menu has Deposit-1/5/10/X/All', ['Deposit-1', 'Deposit-5', 'Deposit-10', 'Deposit-X', 'Deposit-All'].every(r => rows.includes(r)), rows);
    await p.mouse.move(5, 5); await p.waitForTimeout(300);
    await t.sent(true); await t.menuPick(lg.x, lg.y, 'Deposit-X');
    await p.waitForTimeout(1500);
    const prompt = await p.evaluate(() => (window as any).__view.ui.runtime.varcs.get(5));
    check('Deposit-X raises the enter-amount prompt (varc 5 = 7)', prompt === 7, prompt); await t.shot('bank-amount');
    await p.keyboard.type('4'); await p.waitForTimeout(500); await t.sent(true);
    await p.keyboard.press('Enter'); await p.waitForTimeout(2500);
    const sent = await t.sent(true);
    check('Enter sent op 3 with i32 4', JSON.stringify(bytes(sent, 3)) === JSON.stringify([[0, 0, 0, 4]]), sent);
    const inv = await p.evaluate(() => ({ b: (window as any).__view.ui.inventories.get(93).filter((x: any) => x).map((x: any) => [x.id, x.amount]), k: (window as any).__view.ui.inventories.get(95).filter((x: any) => x).map((x: any) => [x.id, x.amount]) }));
    check('partial inventory updates applied: 4 logs banked', JSON.stringify(inv.k) === JSON.stringify([[1511, 4]]) && inv.b.filter((x: number[]) => x[0] === 1511).length === 6, inv); await t.shot('bank-deposited');
    // withdraw: bank item -> Withdraw-All via menu
    const bi = (await t.widgetPoint('h.widget.itemId === 1511 && h.widget.id >>> 16 === 762'))!;
    await t.menuPick(bi.x, bi.y, 'Withdraw-All'); await p.waitForTimeout(1500);
    const inv2 = await p.evaluate(() => (window as any).__view.ui.inventories.get(93).filter((x: any) => x && x.id === 1511).length);
    check('Withdraw-All returned all logs', inv2 === 10, inv2);
    // the X button runs CS2 1187 -> 3103: packet 42 and the modal closes client-side without waiting for the server
    const close = await t.widgetPoint('h.widget.id >>> 16 === 762 && h.widget.options.some(o => o === "Close")');
    check('bank has a Close button', !!close);
    await t.sent(true); await p.mouse.click(close!.x, close!.y); await p.waitForTimeout(2000);
    const sent3 = await t.sent(true);
    check('Close sent CloseInterface (42) and the bank closed', sent3.some(x => x.op === 42) && !(await t.groups()).includes(762), { ops: ops(sent3), g: await t.groups() }); await t.shot('bank-closed');
  },
  async shop() {
    for (const c of ['empty', 'item 995 500']) { await t.cmd(c); await p.waitForTimeout(400); }
    await t.cmd('tele 3214 3243'); await p.waitForTimeout(4000);
    const sk = await t.scan('Talk-to', 'Shop assistant');
    check('found a shop assistant by hover scan', !!sk, sk);
    await t.sent(true); await t.menuPick(sk!.x, sk!.y, 'Trade'); await p.waitForTimeout(3000);
    check('Trade opens the shop (620/621)', (await t.groups()).includes(620) && (await t.groups()).includes(621), await t.groups()); await t.shot('shop-open');
    const pot = (await t.widgetPoint('h.widget.itemId === 1931 && h.widget.id >>> 16 === 620 && (h.widget.id & 65535) === 25'))!;
    await t.sent(true); await t.menuPick(pot.x, pot.y, 'Buy 1'); await p.waitForTimeout(2000);
    const sent = await t.sent(true);
    check('Buy 1 sent IfButton2 (22) on 620:25', sent.some(x => x.op === 22 && x.body.slice(0, 4).join() === '2,108,0,25'), sent);
    const inv = await p.evaluate(() => (window as any).__view.ui.inventories.get(93).filter((x: any) => x).map((x: any) => [x.id, x.amount]));
    check('pot bought, coins reduced', JSON.stringify(inv) === JSON.stringify([[995, 499], [1931, 1]]), inv); await t.shot('shop-bought');
    // close with the X button of the main interface (CS2 -> 3103)
    const close = await t.widgetPoint('h.widget.id >>> 16 === 620 && h.widget.options.some(o => o === "Close")');
    await t.sent(true); await p.mouse.click(close!.x, close!.y); await p.waitForTimeout(2000);
    const sent2 = await t.sent(true);
    check('Close sent packet 42 and the shop closed', sent2.some(x => x.op === 42) && !(await t.groups()).includes(620), { ops: ops(sent2), g: await t.groups() });
  },

  async inventory() {
    for (const c of ['empty', 'item 1277 1', 'item 1511 1', 'item 995 10']) { await t.cmd(c); await p.waitForTimeout(400); }
    await t.cmd('tele 3222 3218'); await p.waitForTimeout(3500);
    const itemsOf = (key: number) => p.evaluate(k => ((window as any).__view.ui.inventories.get(k) ?? []).map((x: any) => x ? x.id : 0), key);
    check('backpack holds sword, logs, coins in slots 0-2', JSON.stringify((await itemsOf(93)).slice(0, 3)) === '[1277,1511,995]', await itemsOf(93));
    const sw = (await t.widgetPoint('h.widget.itemId === 1277'))!, lg = (await t.widgetPoint('h.widget.itemId === 1511'))!;
    await p.mouse.click(sw.x, sw.y, { button: 'right' }); await p.waitForTimeout(500);
    const rows: string[] = await p.evaluate(() => (window as any).__view.ui.menu.entries.map((e: any) => e.option.replace(/<[^>]*>/g, '')).reverse());
    check('sword menu: Wield first, then Use/Drop/Examine/Cancel (server IfSetEvents ops)', rows[0] === 'Wield' && ['Use', 'Drop', 'Examine', 'Cancel'].every(r => rows.includes(r)), rows); await t.shot('inventory-menu');
    await p.mouse.move(5, 5); await p.waitForTimeout(300);
    // drag the sword (slot 0) onto the logs (slot 1): packet 46. The inventory grid (CS2 1613) has 56 children; the drop target under the
    // pointer is the empty overlay child 28 + slot (server IfSetEvents 28..55 = drop target), so the original sends target slot 29 / item -1.
    // CS2 1616 swaps the two icons locally at once; the server maps target slots 28..55 back to 0..27 and keeps the swap.
    const slotsNow = () => p.evaluate(() => { const st = (window as any).__view.ui.runtime.state, w = st.all().find((w: any) => w.id === (149 << 16)); return [w.children[0]?.itemId, w.children[1]?.itemId]; });
    await t.sent(true);
    await p.mouse.move(sw.x, sw.y); await p.mouse.down();
    for (let i = 1; i <= 8; i++) { await p.mouse.move(sw.x + (lg.x - sw.x) * i / 8, sw.y + (lg.y - sw.y) * i / 8); await p.waitForTimeout(40); }
    await t.shot('inventory-dragging'); await p.mouse.up();
    let local = await slotsNow(); for (let i = 0; i < 12 && JSON.stringify(local) !== JSON.stringify([1511, 1277]); i++) { await p.waitForTimeout(100); local = await slotsNow(); }   // the CS2 swap runs on the next frame(s), tolerate load await t.shot('inventory-dropped');
    await p.waitForTimeout(1500);
    const drag = bytes(await t.sent(true), 46);
    check('drag sent packet 46 with the exact layout (149:0 slot0 item1277 -> target 149:0 slot29 item-1)', JSON.stringify(drag) === JSON.stringify([[0, 149, 0, 0, 255, 255, 0, 29, 128, 0, 253, 4, 0, 0, 149, 0]]), drag);
    check('CS2 swapped the icons locally on release (as the original does)', JSON.stringify(local) === JSON.stringify([1511, 1277]), local);
    check('the server kept the swap (backpack and widgets still agree)', JSON.stringify(await slotsNow()) === JSON.stringify([1511, 1277]) && JSON.stringify((await itemsOf(93)).slice(0, 2)) === '[1511,1277]', { widgets: await slotsNow(), inv: await itemsOf(93) });
    // left click = default op (Wield = option 2): IfButton2 (22) for 149:0 slot 1 item 1277 (after the drag); equipment container 94 gets the sword
    const sw2 = (await t.widgetPoint('h.widget.itemId === 1277'))!;
    await t.sent(true); await p.mouse.click(sw2.x, sw2.y); await p.waitForTimeout(1500);
    const wield = await t.sent(true);
    check('left click on the sword sent IfButton2 (22) for 149:0 slot 1 item 1277', wield.some(x => x.op === 22 && x.body.join() === '0,149,0,0,0,129,125,4'), wield);
    check('sword now in equipment (94)', (await itemsOf(94)).includes(1277), await itemsOf(94));
    // Drop via menu, then Take the ground item
    const lg2 = (await t.widgetPoint('h.widget.itemId === 1511'))!;
    await t.sent(true); await t.menuPick(lg2.x, lg2.y, 'Drop'); await p.waitForTimeout(2000);
    const dropped = await p.evaluate(() => (window as any).__session.world.groundItems.filter((g: any) => g.id === 1511).length);
    check('Drop put the logs on the ground', dropped === 1 && !(await itemsOf(93)).includes(1511), { dropped, inv: await itemsOf(93) });
    const g = await p.evaluate(() => { const v = (window as any).__view, g = v.session.world.groundItems.find((q: any) => q.id === 1511), r = v.sceneCanvas.getBoundingClientRect(), s = v.scene.tileToScreen(g.x + 0.5, g.y + 0.5, 10); return s && { x: r.left + s.x, y: r.top + s.y, tx: g.x, ty: g.y }; });
    await t.shot('ground-item');
    await t.sent(true); await t.menuPick(g!.x, g!.y, 'Take'); await p.waitForTimeout(3000);
    const take = await t.sent(true);
    check('Take sent GroundItemOp3 (55) and the logs came back', take.some(x => x.op === 55) && (await itemsOf(93)).includes(1511), { ops: ops(take), inv: await itemsOf(93) });
    check('ground item removed', (await p.evaluate(() => (window as any).__session.world.groundItems.filter((q: any) => q.id === 1511).length)) === 0);
  },

  async objects() {
    await t.cmd('tele 3206 3210'); await p.waitForTimeout(4500);
    const objs = () => p.evaluate(() => JSON.stringify([...(window as any).__session.world.objects.entries()].map(([k, o]: any) => [k, o.id]).sort()));
    const door = await t.scan('Open', 'door', 16);
    check('found a door by hover scan', !!door, door);
    const before = await objs(); await t.sent(true);
    await p.mouse.click(door!.x, door!.y); await p.waitForTimeout(6000);
    const sent = await t.sent(true);
    check('Open sent ObjectOp1 (50) for the door', sent.some(x => x.op === 50), ops(sent)); await t.shot('door-opened');
    console.log('INFO door loc list changed:', (await objs()) !== before, '(the scene worker owns loc swaps; the door here may be unreachable from the spawn)');
    // stairs: the click is sent and the server walks us there; the plane change itself belongs to the scene worker
    const st = await t.scan('Climb-up', 'Stairs', 16);
    if (st) { await t.sent(true); await p.mouse.click(st.x, st.y); await p.waitForTimeout(1500); check('Climb-up sent ObjectOp1 (50)', (await t.sent(true)).some(x => x.op === 50)); }
  },
  async walkclose() {
    await t.cmd('tele 3185 3437'); await p.waitForTimeout(4000);
    await t.npcOption(44, 'Bank', -1, 0); await p.waitForTimeout(2500);
    check('bank open before walking', (await t.groups()).includes(762), await t.groups());
    await t.sent(true); await clickFrame(p, 676, 101); await p.waitForTimeout(3500); // minimap: walk
    const sent = await t.sent(true);
    check('the client sent a minimap walk (45) and no CloseInterface (42) of its own', sent.some(x => x.op === 45) && !sent.some(x => x.op === 42), ops(sent));
    check('the server closed the bank when the player moved (IfCloseSub)', !(await t.groups()).includes(762) && !(await t.groups()).includes(763), await t.groups()); await t.shot('walk-closed');
  },

  async chat() {
    await t.cmd('empty'); await t.cmd('item 1511 1'); await p.waitForTimeout(800);
    const lines = () => p.evaluate(() => (window as any).__view.ui.commands.chat.lines.slice(0, 6).map((l: any) => ({ type: l.type, text: l.text, name: l.name })));
    // public chat: typed text + Enter -> packet 34 (colour, effect, smart length, huffman); the server echoes it back as a public message
    await t.sent(true);
    await p.keyboard.press('Enter'); await p.keyboard.type('hello world'); await p.keyboard.press('Enter'); await p.waitForTimeout(2000);
    const sent = await t.sent(true);
    check('public chat sent packet 34', sent.some(x => x.op === 34), ops(sent));
    const l1 = await lines();
    // the test account has rights 2, so its own line is a ModPublic (1) with the crown, not a plain Public (2)
    check('the echoed public message is in the chat history as a moderator public line (type 1)', l1.some((l: any) => l.type === 1 && l.text.trim() === 'hello world'), l1); await t.shot('chat-public');
    // game message: Examine on an inventory item (server answers with a game message)
    const lg = (await t.widgetPoint('h.widget.itemId === 1511'))!;
    await t.menuPick(lg.x, lg.y, 'Examine'); await p.waitForTimeout(1500);
    const l2 = await lines();
    check('Examine produced a game message (type 0 or 99-class text)', l2.some((l: any) => l.text.toLowerCase().includes('logs')), l2); await t.shot('chat-game');
    // chat filter: right-click the Public tab -> Friends / On (CS2 options "On"/"Friends"/"Off"/"Hide"); the client reports packet 20 [public, private, trade]
    const tab = (await t.widgetPoint('h.widget.id === (751 << 16 | 24)'))!;   // the Public filter button
    await t.sent(true); await t.menuPick(tab.x, tab.y, 'Friends'); await p.waitForTimeout(1200);
    const f = bytes(await t.sent(true), 20);
    check('Public -> Friends sent packet 20 with public = 1', f.length === 1 && f[0].length === 3 && f[0][0] === 1, f); await t.shot('chat-filter-friends');
    await t.sent(true); await t.menuPick(tab.x, tab.y, 'On'); await p.waitForTimeout(1200);
    const f2 = bytes(await t.sent(true), 20);
    check('Public -> On sent packet 20 with public = 0', f2.length === 1 && f2[0][0] === 0, f2);
    await clickFrame(p, 90, 492); await p.waitForTimeout(1000); await t.shot('chat-tab-game'); // Game tab hides the public line
    await clickFrame(p, 32, 492); await p.waitForTimeout(500);
  },
};
for (const [name, fn] of Object.entries(sections)) {
  if (only.length && !only.includes(name)) continue;
  console.log(`--- ${name}`);
  try { await fn(); } catch (e) { check(`${name} threw`, false, String(e)); await t.shot('fail-' + name); }
}
check('no page errors', t.errors.length === 0, t.errors);
await t.b.close();
process.exit(failed ? 1 : 0);
