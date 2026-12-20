/** WebKit frame-diff test: quest list flicker + quest journal / achievement diary / skill guide first paint (our client).
 *  usage: bun tests/journal-flow.ts [baseUrl] [--journal] [--diary] [--guide]  -> local/journal/*.png, per-frame UI canvas hashes.
 *  Fails (exit 1) when an idle quest list changes in 30 consecutive frames or an interface open shows more than one change
 *  (i.e. a partial frame: half-built list, missing models/sprites). The minimap/compass corner is excluded from the hash. */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
const OUT = 'local/journal'; mkdirSync(OUT, { recursive: true });
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 438); await p.keyboard.type('jrnl' + Math.floor(Math.random() * 1e5)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 }).catch(async e => { await p.screenshot({ path: OUT + '/login-fail.png' }); throw e; });
await p.waitForTimeout(5000);

/** Records a hash of the UI canvas after every animation frame for `frames` frames, starting before `action`. */
async function record(name: string, action: () => Promise<void>, frames = 30) {
  await p.evaluate((n) => {
    const ui = (window as any).__view.ui, c: HTMLCanvasElement = ui.canvas, w = window as any;
    w.__rec = [] as string[]; w.__recImgs = [] as string[];
    const hash = () => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let h = 2166136261; for (let i = 0; i < d.length; i += 4) { const px = (i >> 2) % c.width, py = (i >> 2) / c.width | 0; if (px >= 520 && py < 200) continue; h ^= d[i] | d[i + 1] << 8 | d[i + 2] << 16; h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
    let left = n;
    const step = () => { const h = hash(); w.__rec.push(h); if (w.__recImgs.length < n && (w.__rec.length < 2 || w.__rec.at(-2) !== h)) w.__recImgs.push(w.__rec.length - 1 + ':' + c.toDataURL()); if (--left > 0) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }, frames);
  await action();
  await p.waitForFunction((n) => (window as any).__rec.length >= n, frames, { timeout: 20000 });
  const { rec, imgs } = await p.evaluate(() => ({ rec: (window as any).__rec as string[], imgs: (window as any).__recImgs as string[] }));
  const distinct = rec.filter((h, i) => i === 0 || rec[i - 1] !== h).length;
  for (const s of imgs) { const [i, url] = [s.slice(0, s.indexOf(':')), s.slice(s.indexOf(':') + 1)]; await Bun.write(`${OUT}/${name}-f${i.padStart(2, '0')}.png`, Buffer.from(url.split(',')[1], 'base64')); }
  console.log(name, 'frames', rec.length, 'changes', distinct - 1, rec.join(' '));
  if (distinct - 1 > (name.endsWith('-idle') ? 0 : 1)) failures.push(`${name}: ${distinct - 1} changes`);
}
const failures: string[] = [];
const settle = async (name: string, ms = 2500) => { await p.waitForTimeout(ms); await p.screenshot({ path: `${OUT}/${name}.png` }); };
/** Clicks at UI canvas coordinates (765x503 logical frame), whatever the page layout. */
const at = async (x: number, y: number, hoverFirst = false) => {
  const r = await p.evaluate(() => { const c = (window as any).__view.ui.canvas as HTMLCanvasElement, b = c.getBoundingClientRect(); return { l: b.left, t: b.top, sx: b.width / c.width, sy: b.height / c.height }; });
  if (hoverFirst) { await p.mouse.move(r.l + x * r.sx, r.t + y * r.sy); await p.waitForTimeout(400); } // hover highlight / mouse-over text settle first
  await p.mouse.click(r.l + x * r.sx, r.t + y * r.sy);
};
/** Hovers the target, then starts recording and clicks it: only the click's effect is counted. */
const open = async (name: string, x: number, y: number) => { await at(x, y, true); await record(name, () => at(x, y), 90); };
const tab = at;

await at(596, 186, true); await record('questtab', () => tab(596, 186), 60);
await settle('questtab-settled');
// stability of a settled quest list over 30 more frames (no input)
await record('questtab-idle', async () => {});
if (process.argv.includes('--journal')) {
  await open('cooks-open', Number(process.env.QX ?? 605), Number(process.env.QY ?? 326));
  await settle('cooks-settled');
}
if (process.argv.includes('--diary')) {
  await tab(626, 186); await p.waitForTimeout(1500);
  await open('diary-open', 597, 281);
  await settle('diary-settled');
}
if (process.argv.includes('--guide')) {
  await tab(566, 186); await p.waitForTimeout(800);
  await open('guide-open', Number(process.env.GX ?? 560), Number(process.env.GY ?? 222));
  await settle('guide-settled');
}
console.log(JSON.stringify({ failures, errors: [...new Set(errors)].filter(e => !e.includes('unhandled server opcode')).slice(0, 20) }, null, 1));
await b.close();
if (failures.length) process.exit(1);
