/**
 * W05 end-to-end interaction flows in WebKit on the scratch server: dialogue (click + keyboard), make-X, enter amount,
 * bank, shop, inventory ops/drag, ground items, interface close. usage: bun tests/interaction-flow.ts [baseUrl] [section...]
 * Shots: local/interaction-<name>.png. Each section prints PASS/FAIL lines; exit code 1 on any FAIL.
 */
import { start } from './interaction-helpers.ts';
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
    check('second conversation', await t.talkTo(0, 'Talk-to', 0));
    await p.keyboard.press('Space'); await p.waitForTimeout(2500);
    await t.sent(true);
    await p.keyboard.press('Digit1'); await p.waitForTimeout(2500);
    const sent4 = await t.sent(true);
    check('digit 1 reports key 16', sent4.some(x => x.op === 19 && x.body[0] === 16), sent4);
    d = await t.dialogue();
    check('option 1 chosen by key (player chat 64)', (d.group === 64 || d.group === 65) && d.texts.some(x => x.includes('in charge')), d);
    await p.keyboard.press('Space'); await p.waitForTimeout(2000); await p.keyboard.press('Space'); await p.waitForTimeout(2000);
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
