import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
await p.goto('http://127.0.0.1:59331/?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForFunction(() => (window as any).__titleScene?.ready, null, { timeout: 90000 }); await p.waitForTimeout(3000);
await p.mouse.click(512, 308); await p.keyboard.type('sq'+Math.floor(Math.random()*1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 401);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(3000);
/** W09: every projectile-like gfx id of the server's gfx.json (local/w09/projids.json, from local/server-src/content/gfx.json entries with curve/time_offset or arrow/bolt/javelin/dart names) must resolve to a model template and a loaded sequence. */
const ids = JSON.parse(require('fs').readFileSync('local/w09/projids.json', 'utf8'));
const res = await p.evaluate(async ids => { const l = (window as any).__effects.lib, bad: any[] = [], ok: number[] = []; for (const id of ids) { try { const m = await l.spot(id); const d = m?.def; const nv = m?.tpl?.base?.x?.length; if (!m || !d || d.model < 0 || !m.tpl) bad.push([id, d?.model ?? null, d?.seq ?? null, 'no model/tpl']); else if (d.seq >= 0 && !l.anims.seqIfLoaded(d.seq)) bad.push([id, d.model, d.seq, 'seq not loaded']); else ok.push(id); } catch (e) { bad.push([id, String(e)]); } } return { okCount: ok.length, bad }; }, ids);
console.log(JSON.stringify(res));
await b.close();
