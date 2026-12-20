import { beforeEach, expect, test } from 'bun:test';
import { PluginManager } from '../src/plugins/manager.ts';
import { GroundItemsPlugin, rulesOf } from '../src/plugins/samples/ground-items.ts';
import {
  addToList, alchValue, buildStacks, classify, formatQty, inList, judge, labelText, parseEntry, parseList, removeFromList, tierColor, timerOf, timerText, ownershipOk,
  type ItemInfo, type Rules,
} from '../src/plugins/samples/ground-items-rules.ts';
import { fakeWorld, resetStorage, services } from './plugins-helpers.ts';

beforeEach(() => resetStorage());
const DEFS: Record<number, any> = {
  995: { name: 'Coins', value: 1, stackable: true, exchangeable: true, groundOptions: [null, null, 'Take', null, null] },
  526: { name: 'Bones', value: 1, stackable: false, exchangeable: true, groundOptions: [null, null, 'Take', null, null] },
  1513: { name: 'Magic logs', value: 150, stackable: false, exchangeable: true, groundOptions: [null, null, 'Take', null, null] },
  1514: { name: 'Magic logs', value: 0, stackable: true, exchangeable: true, noteId: 1513, noteTemplate: 799, groundOptions: [null, null, 'Take', null, null] },
  4151: { name: 'Abyssal whip', value: 120000, stackable: false, exchangeable: true, groundOptions: [null, null, 'Take', null, null] },
  1000: { name: 'Quest thing', value: 0, stackable: false, exchangeable: false, groundOptions: [null, null, 'Take', null, null] },
  1001: { name: 'Statue', value: 5000, stackable: false, exchangeable: true, groundOptions: [null, null, null, null, null] },
};
const info = (id: number): ItemInfo | undefined => { const d = DEFS[id]; return d && { name: d.name, value: d.value, stackable: d.stackable, exchangeable: d.exchangeable, noteId: d.noteId ?? -1, noteTemplate: d.noteTemplate ?? -1, takeable: d.groundOptions.includes('Take') }; };
const rules = (o: Partial<Rules> = {}): Rules => ({ highlighted: [], hidden: [], showHighlightedOnly: false, hideUnder: 0, dontHideUntradeables: true, priceSource: 'highest', hideCannotTake: false, showHidden: false,
  defaultColor: '#ffffff', highlightedColor: '#aa00ff', hiddenColor: '#808080', tiers: { low: 20000, medium: 100000, high: 1000000, insane: 10000000, colors: { low: '#66b2ff', medium: '#99ff99', high: '#ff9600', insane: '#ff66b2' } }, ...o });

test('quantity formatting: plain below 10k, then K / M / B', () => {
  expect([0, 7, 9999, 10000, 15500, 123456, 1_200_000, 3_000_000, 1_230_000_000].map(formatQty)).toEqual(['0', '7', '9,999', '10K', '15.5K', '123K', '1.2M', '3M', '1.23B']);
});
test('value tiers colour a stack above each threshold, highest first', () => {
  const t = rules().tiers;
  expect([20000, 20001, 100001, 1000001, 10000001].map(v => tierColor(v, t))).toEqual([undefined, '#66b2ff', '#99ff99', '#ff9600', '#ff66b2']);
});
test('list parsing: names, ids, wildcards, exact quotes, quantity, colour; exact beats wildcard', () => {
  const l = parseList('Abyssal whip=#ff0000, rune*, "Rune bar", 526, Coins>100, Coins<5');
  expect(l).toHaveLength(6);
  expect(parseEntry('Abyssal whip=#FF0000')).toMatchObject({ name: 'abyssal whip', color: '#ff0000' });
  expect(classify(l, [], 4151, 'Abyssal whip', 1)).toEqual({ result: 'highlighted', color: '#ff0000' });
  expect(classify(l, [], 1, 'Rune scimitar', 1).result).toBe('highlighted');
  expect(classify(l, [], 2, 'Runecrafting thing', 1).result).toBe('highlighted'); // rune* matches
  expect(classify(l, [], 526, 'Bones', 1).result).toBe('highlighted'); // by id
  expect(classify(l, [], 995, 'Coins', 50).result).toBe('none');
  expect(classify(l, [], 995, 'Coins', 500).result).toBe('highlighted');
  expect(classify(l, [], 995, 'Coins', 3).result).toBe('highlighted');
  expect(classify(parseList('rune*'), parseList('"Rune bar"'), 9, 'Rune bar', 1).result).toBe('hidden'); // exact hidden beats wildcard highlight
  expect(classify(parseList('"Rune bar"'), parseList('rune*'), 9, 'Rune bar', 1).result).toBe('highlighted');
});
test('list editing helpers are case-insensitive and idempotent', () => {
  let t = addToList('Bones', 'Abyssal whip'); t = addToList(t, 'abyssal WHIP'); expect(t).toBe('Bones, Abyssal whip');
  expect(inList(t, 'Abyssal Whip')).toBe(true); expect(removeFromList(t, 'ABYSSAL whip')).toBe('Bones'); expect(inList(removeFromList(t, 'Bones'), 'Bones')).toBe(false);
});
test('stacks merge per item, noted items price as their base, labels carry quantity and prices', () => {
  const s = buildStacks([{ id: 1513, amount: 1 }, { id: 1513, amount: 1 }, { id: 1514, amount: 100 }, { id: 995, amount: 12000 }], info);
  expect(s.map(x => [x.id, x.amount])).toEqual([[1513, 2], [1514, 100], [995, 12000]]);
  expect(labelText(s[0], 'both')).toBe('Magic logs (2) (Value: 300 gp) (HA: 180 gp)');
  expect(labelText(s[1], 'store')).toBe('Magic logs (100) (Value: 15K gp)');
  expect(labelText(s[2], 'both')).toBe('Coins (12K)'); // coins have no price
  expect(labelText(s[0], 'off')).toBe('Magic logs (2)'); expect(alchValue(150)).toBe(90);
});
test('judge: hidden list / hide-under-value / untradeables / highlight colours / tiers / show-highlighted-only / cannot take', () => {
  const st = (id: number, amount = 1) => buildStacks([{ id, amount }], info)[0];
  expect(judge(st(4151), rules()).color).toBe('#99ff99'); // 120000 > medium
  expect(judge(st(4151), rules({ highlighted: parseList('abyssal whip') })).color).toBe('#aa00ff');
  expect(judge(st(4151), rules({ highlighted: parseList('abyssal whip=#00ff00') })).color).toBe('#00ff00');
  expect(judge(st(526), rules({ hidden: parseList('bones') })).show).toBe(false);
  expect(judge(st(526), rules({ hidden: parseList('bones'), showHidden: true }))).toMatchObject({ show: true, hidden: true, color: '#808080' });
  expect(judge(st(526), rules({ hideUnder: 100 })).show).toBe(false); // 1 gp and 0 alch under 100
  expect(judge(st(1000), rules({ hideUnder: 100 })).show).toBe(true); // untradeable kept
  expect(judge(st(1000), rules({ hideUnder: 100, dontHideUntradeables: false })).show).toBe(false);
  expect(judge(st(1513, 2), rules({ hideUnder: 200 })).show).toBe(true); // 300 store
  expect(judge(st(526), rules({ hideUnder: 100, highlighted: parseList('bones') })).show).toBe(true);
  expect(judge(st(4151), rules({ showHighlightedOnly: true })).show).toBe(false);
  expect(judge(st(4151), rules({ showHighlightedOnly: true, highlighted: parseList('abyssal whip') })).show).toBe(true);
  expect(judge(st(1001), rules({ hideCannotTake: true })).show).toBe(false);
  expect(judge(st(1513), rules({ priceSource: 'alch' })).color).toBe('#ffffff');
  expect([ownershipOk('drops', false, true), ownershipOk('drops', true, true), ownershipOk('takeable', true, false), ownershipOk('all', false, false)]).toEqual([false, true, false, true]);
});
test('despawn timers follow the server: private 100 ticks, then 300 public (400 total, 600 ms per tick)', () => {
  const a = timerOf(10, 10, 0); expect([a.isPrivate, a.despawnLeft, a.fraction]).toEqual([true, 240000, 1]);
  const b = timerOf(10, 110, 0); expect([b.isPrivate, b.despawnLeft]).toEqual([false, 180000]);
  const c = timerOf(10, 409, 300); expect(c.despawnLeft).toBe(300); expect(timerOf(10, 410, 0).despawnLeft).toBe(0);
  expect([timerText(a, 'seconds'), timerText(a, 'ticks'), timerText(b, 'seconds')]).toEqual(['4:00', '400', '3:00']);
});

function setup(cfg: Record<string, any> = {}) {
  const w = fakeWorld(), m = new PluginManager(); w.index = 5;
  m.services = { ...services(w), defs: { npc: () => undefined, loc: () => undefined, item: (id: number) => DEFS[id] ? { id, ...DEFS[id] } : undefined } as any };
  const g = new GroundItemsPlugin(); m.register(g); m.setEnabled('ground-items', true);
  for (const [k, v] of Object.entries(cfg)) m.setConfigValue('ground-items', k, v);
  return { w, m, g };
}
const drawn = (g: GroundItemsPlugin) => { const texts: { t: string; c: string }[] = [];
  const ctx: any = { font: '', measureText: (t: string) => ({ width: t.length * 6 }), fillText(t: string) { if (this.fillStyle !== '#000') texts.push({ t, c: this.fillStyle }); }, strokeText() {}, beginPath() {}, arc() {}, moveTo() {}, closePath() {}, fill() {}, fillStyle: '' };
  g.onRender({ ctx, width: 500, height: 300, tileCenterToScreen: (x: number, y: number) => ({ x: x * 2, y: 200 }) } as any); return texts; };
const idle = { query: () => [] };
test('plugin: labels per pile, colours, hidden and total value; Alt shows hidden items', () => {
  const { w, g } = setup({ timer: 'off' });
  w.groundItems.push({ id: 4151, amount: 1, x: 3201, y: 3200, plane: 0 }, { id: 995, amount: 5000, x: 3201, y: 3200, plane: 0 }, { id: 526, amount: 1, x: 3202, y: 3200, plane: 0 }, { id: 1513, amount: 1, x: 3203, y: 3200, plane: 0 });
  const t = drawn(g); expect(t.map(x => x.t)).toEqual(['Abyssal whip (Value: 120K gp) (HA: 72K gp)', 'Magic logs (Value: 150 gp) (HA: 90 gp)']);
  expect(t[0].c).toBe('#99ff99');
  g.onKeyDown({ code: 'AltLeft', typing: false } as any); expect(drawn(g).map(x => x.t)).toContain('Bones (Value: 1 gp)'); expect(drawn(g).find(x => x.t.startsWith('Bones'))!.c).toBe('#808080');
  g.onKeyUp({ code: 'AltLeft' } as any); expect(drawn(g)).toHaveLength(2);
  w.groundItems.push({ id: 1513, amount: 1, x: 3201, y: 3200, plane: 0 }); // second item on the whip's tile (coins hidden)
  expect(drawn(g).some(x => x.t === 'Total: 120K gp')).toBe(true);
});
test('plugin: own drops get a timer (inventory loss next to you), others and loot rules', () => {
  const { w, g } = setup();
  const it = (id: number, x = 3200, y = 3200) => ({ id, name: '', amount: 1, x, y, plane: 0, distance: 0 });
  (g as any).tick = 10; (g as any).ticksSinceLogin = 10; (g as any).tickAt = 0; g.now = () => 600 * 5;
  expect(g.isOwn(it(1513))).toBe(false); // nothing lost
  (g as any).lost.set(1513, 9); expect(g.isOwn(it(1513))).toBe(true); expect(g.isOwn(it(1513, 3205))).toBe(false); expect(g.isOwn(it(4151))).toBe(false);
  w.npcs.set(1, { index: 1, id: 1, x: 3210, y: 3200, plane: 0 }); expect(g.isOwn(it(526, 3210))).toBe(true); // loot under an NPC
  (g as any).spawned(it(1513)); expect(g.timerFor(3200, 3200, 0, 1513)!.isPrivate).toBe(true);
  expect(g.timerFor(3200, 3200, 0, 4151)).toBeUndefined();
  (g as any).tick = 120; expect(g.timerFor(3200, 3200, 0, 1513)!.isPrivate).toBe(false);
  (g as any).despawned(it(1513)); expect(g.timerFor(3200, 3200, 0, 1513)).toBeUndefined();
});
test('plugin: menu colours Take like the label, adds quantity; Shift adds Highlight/Hide which edit the lists', () => {
  const { w, m, g } = setup({ menuColor: 'both' });
  w.groundItems.push({ id: 4151, amount: 1, x: 3201, y: 3200, plane: 0 }, { id: 995, amount: 5000, x: 3201, y: 3200, plane: 0 });
  const menu = () => [
    { option: 'Take', target: '<col=ff9040>Abyssal whip', kind: 'ground' as const, id: 'ground:take', key: 4151, tileX: 3201, tileY: 3200, run() {} },
    { option: 'Examine', target: '<col=ff9040>Abyssal whip', kind: 'examine' as const, action: 1009, id: 'examine:examine', key: 4151, tileX: 3201, tileY: 3200, run() {} },
    { option: 'Take', target: '<col=ff9040>Coins', kind: 'ground' as const, id: 'ground:take', key: 995, tileX: 3201, tileY: 3200, run() {} },
    { option: 'Cancel', target: '', kind: 'cancel' as const, id: 'cancel:cancel', run() {} }];
  const info = (shift: boolean) => ({ modifiers: { shift, ctrl: false, alt: false }, pointer: { x: 0, y: 0 }, targetMode: false });
  const plain = menu(); m.menuReorder(plain, info(false));
  expect(plain[0]).toMatchObject({ option: '<col=99ff99>Take', target: '<col=99ff99>Abyssal whip' }); expect(plain).toHaveLength(4);
  expect(plain[2].target).toBe('<col=ff9040>Coins (5,000)'); // coins: default colour keeps the original, quantity appended
  const e = menu(); m.menuReorder(e, info(true)); m.menuReorder(e, info(true));
  expect(e.map(x => x.option.replace(/<[^>]*>/g, ''))).toEqual(['Take', 'Examine', 'Highlight', 'Hide', 'Take', 'Cancel']);
  e[2].run(); expect(g.ctxConfig('highlighted')).toBe('Abyssal whip');
  const e2 = menu(); m.menuReorder(e2, info(true)); expect(e2[0].target).toBe('<col=aa00ff>Abyssal whip'); expect(e2[2].option).toBe('Unhighlight');
  e2[3].run(); expect([g.ctxConfig('hidden').includes('Abyssal whip'), g.ctxConfig('highlighted')]).toEqual([true, '']); // hide moves it out of highlight
});
test('rulesOf reads the config schema', () => { const { g } = setup(); expect(rulesOf((g as any).ctx.config).tiers.insane).toBe(10000000); });
