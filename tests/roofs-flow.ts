/** WebKit flow: 'Remove roofs' (cs2 6003 -> eb, getter 6103: 1 Selectively, 0 Always) through the real Graphics Options dialog, plus reload persistence.
 *  usage: bun tests/roofs-flow.ts [baseUrl]. Shots: local/roofs-*.png (1024x768, fixed mode: frame at x 129). */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const base = process.argv[2] ?? 'http://127.0.0.1:59331/';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await (await b.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
const errors: string[] = []; p.on('pageerror', e => errors.push(String(e)));
let name = 'rf' + Math.floor(Math.random() * 1e5);
let failures = 0; const check = (l: string, ok: boolean, i?: unknown) => { if (!ok) failures++; console.log(ok ? 'PASS' : 'FAIL', l, i === undefined ? '' : JSON.stringify(i)); };
async function enter() {
  await p.goto(`${base}?directlogin=1&mode=fixed`);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForTimeout(4000);
  await p.mouse.click(512, 308); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(512, 401);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 }).catch(async e => { await p.screenshot({ path: 'local/roofs-fail.png' }); throw e; });
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 }); await p.waitForTimeout(3000);
}
const openCustom = async () => { await p.mouse.click(741, 265); await p.waitForTimeout(3000); await p.mouse.click(530, 173); await p.waitForTimeout(2500); };
const shot = async (n: string) => { await p.evaluate(() => { (window as any).__view.ui.canvas.style.visibility = 'hidden'; }); await p.waitForTimeout(300); await p.screenshot({ path: `local/roofs-${n}.png` }); await p.evaluate(() => { (window as any).__view.ui.canvas.style.visibility = ''; }); }; // scene only: the options dialog covers the view
const tele = async (x: number, y: number) => { await p.evaluate(c => (window as any).__session.command(c), `tele ${x} ${y} 0`); await p.waitForTimeout(2500); await p.evaluate(() => (window as any).__stream.settled()); await p.waitForTimeout(1500); };
const st = () => p.evaluate(() => { const s = (window as any).__scene; return { removal: s.roofRemoval, hidden: s.stats.hiddenRoofTiles, pref: (window as any).__view.ui.commands.client.preference(6103), stored: JSON.parse(localStorage.getItem('rs623-prefs') ?? 'null')?.v?.['6103'] }; });
await enter();
await p.mouse.click(785, 485); await p.waitForTimeout(2500); await p.mouse.click(741, 265); await p.waitForTimeout(3000); await p.mouse.click(530, 173); await p.waitForTimeout(2500); // Options -> Graphics -> Custom
const setRoofs = async (label: 'Selectively' | 'Always') => { // dropdown list: pick the row by its text (the list order follows the current value)
  await p.mouse.click(373, 281); await p.waitForTimeout(1200);
  const pt = await p.evaluate(l => { const v = (window as any).__view, r = v.ui.canvas.getBoundingClientRect(), k = r.width / 765, h = (v.ui.painter.hits as any[]).filter(h => h.widget.text === l && h.clip[1] > 250 && h.clip[0] < 260).pop(); return h && { x: r.left + (h.clip[0] + h.clip[2]) / 2 * k, y: r.top + (h.clip[1] + h.clip[3]) / 2 * k }; }, label);
  if (!pt) throw new Error('no dropdown row ' + label); await p.mouse.click(pt.x, pt.y); await p.waitForTimeout(1500);
};
await setRoofs('Selectively'); // known state: Selectively
await tele(3213, 3216); await p.waitForTimeout(800);
let s = await st(); check('Selectively: player inside the castle hides the roofs above', s.removal === true && s.hidden! > 0 && s.pref === 1, s);
await shot('selectively-inside');
await setRoofs('Always');
s = await st(); check('Always (cs2 6003 = 0) applies immediately: nothing removed, roofs drawn', s.removal === false && s.hidden === 0 && s.pref === 0 && s.stored === 0, s);
await shot('always-inside');
await tele(3222, 3226); s = await st(); check('Always: outside the castle still draws roofs', s.hidden === 0, s);
await shot('always-outside');
name = 'rf' + Math.floor(Math.random() * 1e5); await enter(); await tele(3213, 3216); await p.waitForTimeout(800);
s = await st(); check('reload keeps Always (no removal inside the castle)', s.removal === false && s.hidden === 0 && s.pref === 0, s);
await shot('reloaded-always');
await p.mouse.click(785, 485); await p.waitForTimeout(2500); await p.mouse.click(741, 265); await p.waitForTimeout(3000); await p.mouse.click(530, 173); await p.waitForTimeout(2500); await setRoofs('Selectively');
await tele(3213, 3216); await shot('back-selectively'); await p.waitForTimeout(1500);
s = await st(); check('back to Selectively: roofs removed again immediately', s.removal === true && s.hidden! > 0 && s.stored === 1, s);
console.log(JSON.stringify({ errors: [...new Set(errors)], failures })); await b.close(); process.exit(failures ? 1 : 0);
