/** WebKit: which sequences carry frame sounds (combat animations of players and NPCs). usage: bun tests/sound-seqscan.ts [baseUrl] [from] [to] */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const b = await webkit.launch({ executablePath: exe });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 60000 });
await p.waitForTimeout(500);
await p.mouse.click(512, 308); await p.keyboard.type('ss' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(511, 401);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 40000 });
await p.waitForFunction(() => (window as any).__view?.scene?.actors?.anims, null, { timeout: 60000 });
const from = Number(process.argv[3] ?? 0), to = Number(process.argv[4] ?? 14000);
const out = await p.evaluate(async ([from, to]) => {
  const an = (window as any).__view.scene.actors.anims; const res: any[] = [];
  for (let id = from; id < to; id++) { const s = await an.seq(id); if (s?.sounds) res.push({ id, frames: s.sounds.map((x: any, i: number) => x && `${i}:${x[0] >> 8}/r${(x[0] >> 5) & 7}/R${x[0] & 31}${x.length > 1 ? '+' + (x.length - 1) : ''}`).filter(Boolean), vorbis: !!s.soundVorbis }); }
  return res;
}, [from, to]);
console.log('sequences with frame sounds:', out.length);
for (const o of out) console.log(o.id, o.vorbis ? 'vorbis' : '', o.frames.join(' '));
await b.close();
