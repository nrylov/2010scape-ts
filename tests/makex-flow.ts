/**
 * Make-X chooser (interface 905) slot visibility: only the product slots the server filled in are shown (unset varcs read -1 like the
 * original client, so CS2 1883 hides the rest) and no "null" label/placeholder icon is visible. usage: bun tests/makex-flow.ts [baseUrl]
 * Opens 905 client-side with N products (varcs 755-760/1139-1142 + names) for N = 1, 2, 3, 5, 10 and asserts the visible slot count + centring.
 */
import { start } from './interaction-helpers.ts';
const t = await start('mkx' + Math.floor(Math.random() * 1e5));
const { p } = t;
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`); if (!ok) failed++; };
const ITEMS = [315, 2142, 2309, 1511, 1521, 1351, 1265, 1205, 1277, 1171], NAMES = ['Shrimps', 'Cooked meat', 'Bread', 'Logs', 'Oak logs', 'Bronze axe', 'Bronze pickaxe', 'Bronze dagger', 'Bronze sword', 'Wooden shield'];
const open = (n: number) => p.evaluate(async ([n, items, names]) => {
  const w = window as any, rt = w.__view.ui.runtime, parent = (752 << 16) | 13;
  await rt.closeSubInline(parent); await rt.idle();
  const V = [755, 756, 757, 758, 759, 760, 1139, 1140, 1141, 1142], S = [132, 133, 134, 135, 136, 137, 280, 281, 282, 283];
  for (const id of [...V, 120, 185, 87, 90]) rt.varcs.delete(id);          // pristine client: every varc unset (-1)
  for (const id of [...S, 275, 316, 317, 318]) rt.varcStrings.delete(id);
  rt.varcs.set(754, 0);
  for (let i = 0; i < n; i++) { rt.varcs.set(V[i], items[i]); rt.varcStrings.set(S[i], names[i]); }
  rt.varbits?.set?.(8094, 28);
  const host = await rt.state.find(parent, -1); if (host) host.hidden = false;   // CS2 1364 does this on the server's IF_OPENSUB
  await rt.openSubInline(parent, 905, 0); await rt.openSubInline((905 << 16) | 4, 916, 1); await rt.idle();
}, [n, ITEMS, NAMES] as const);
const slots = () => p.evaluate(async () => {
  const s = (window as any).__view.ui.runtime.state, out: { c: number; hidden: boolean }[] = [];
  for (let c = 14; c <= 27; c++) { const x = await s.find((905 << 16) | c, -1); out.push({ c, hidden: !x || x.hidden }); }
  const hits = ((window as any).__view.ui.painter.hits as any[]).filter(h => h.widget.id >>> 16 === 905 && (h.widget.id & 0xffff) >= 14 && (h.widget.id & 0xffff) <= 27);
  return { visible: out.filter(o => !o.hidden).map(o => o.c), texts: hits.filter(h => h.widget.text).map(h => h.widget.text as string), xs: hits.filter(h => h.widget.text).map(h => (h.clip[0] + h.clip[2]) / 2).sort((a, b) => a - b) };
});
for (const n of [1, 2, 3, 5, 10]) {
  await open(n); await p.waitForTimeout(700);
  const s = await slots();
  check(`${n} product(s): exactly ${n} slot(s) visible`, s.visible.length === n && s.visible.every((c, i) => c === 14 + i), s);
  check(`${n} product(s): labels are the product names, no "null"`, s.texts.length === Math.min(n, 5) && !s.texts.some(x => x === 'null') && s.texts.every(x => NAMES.includes(x)), s);
  if (n <= 5) { const mid = (s.xs[0] + s.xs[s.xs.length - 1]) / 2; await t.shot('makex-' + n); check(`${n} product(s): row centred on the 905 panel (mid ${mid.toFixed(0)} px)`, s.xs.length === n && Math.abs(mid - 260) < 8, { xs: s.xs }); }
}
check('no page errors', t.errors.length === 0, t.errors);
await t.b.close(); process.exit(failed ? 1 : 0);
