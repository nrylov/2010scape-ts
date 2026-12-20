/**
 * WebKit: wield Korasi's sword (19780), use its special (anim 14788 via the `anim` dev command), then wield a bronze sword (1277).
 * Checks the local player stays visible (actor model ready) with Korasi's render set (BAS 1582: stand 12021), and after the swap
 * returns to the bronze sword's stand (813) / walk (1205) instead of looping the special. usage: bun tests/actor-anim-korasi.ts [baseUrl]
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = []; let failed = 0;
p.on('pageerror', e => errors.push(String(e)));
p.on('console', m => { if (m.type() === 'warning' && /actor|player part/.test(m.text())) errors.push(m.text()); });
const check = (name: string, ok: boolean, info: unknown = '') => { console.log(ok ? 'PASS' : 'FAIL', name, typeof info === 'string' ? info : JSON.stringify(info)); if (!ok) failed++; };
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1&mode=fixed');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
const box = await p.evaluate(() => { const c = document.querySelector('canvas')!.getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height * 308 / 503 }; });
await p.mouse.click(box.x, box.y); await p.keyboard.type('kor' + Math.floor(Math.random() * 1e5)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.keyboard.press('Enter');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(4000);
const cmd = (t: string) => p.evaluate(t => (window as any).__session.command(t), t);
const self = () => p.evaluate(() => { const e = (window as any).__view.scene.actors.entries.get('self'); return e && { ready: e.ready, failed: e.failed, seqKey: e.seqKey, drawn: !!e.gpu, hands: e.gpu !== e.baseGpu, yaw: e.yaw, faces: e.gpu?.vertexCount, tex40: e.gpu ? [...e.gpu.mesh.textures ?? []].filter((t: number) => t === 40).length : 0, models: e.models && { idle: e.models.idle, walk: e.models.walk, run: e.models.run } }; });
const wield = async (id: number) => {
  const slot = await p.evaluate(id => (window as any).__session.world.inventory.findIndex((x: any) => x?.id === id), id);
  if (slot < 0) { check(`item ${id} in inventory`, false); return; }
  await p.evaluate(([s, id]) => (window as any).__session.button(149, 0, 1, s, id), [slot, id]);
  await p.waitForTimeout(2500);
};
const sample = async (n: number, ms: number) => { const out: string[] = []; for (let i = 0; i < n; i++) { out.push((await self())?.seqKey ?? '?'); await p.waitForTimeout(ms); } return out; };
await cmd('item 19780'); await cmd('item 1277'); await cmd('item 6570'); await p.waitForTimeout(1200);
await wield(19780);
let s = await self();
check('Korasi: player model ready (visible)', !!s?.ready && !s.failed, s);
check('Korasi: render set from BAS 1582 (stand 12021, walk 12024, run 12023)', s?.models?.idle === 12021 && s.models.walk === 12024 && s.models.run === 12023, s?.models);
await p.screenshot({ path: 'local/korasi-equipped.png' });
await cmd('anim 14788'); await p.waitForTimeout(300);
const during = await sample(6, 150);
check('special anim 14788 plays', during.some(k => k.startsWith('14788:')), during);
await p.waitForTimeout(1500);
const after = await sample(4, 200);
check('after the special: back to Korasi stand 12021', after.every(k => k === '12021:l'), after);
await wield(1277);
s = await self();
check('bronze sword: player ready', !!s?.ready && !s.failed, s);
check('bronze sword: render set from BAS 1381 (stand 813, walk 1205)', s?.models?.idle === 813 && s.models.walk === 1205, s?.models);
const idle = await sample(8, 250);
check('bronze sword idle: stand 813, never the special', idle.every(k => k === '813:l'), idle);
await p.screenshot({ path: 'local/korasi-then-bronze.png' });
const { x, y } = await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; });
await p.evaluate(([x, y]) => (window as any).__session.walk(x + 3, y, false), [x, y]);
await p.waitForTimeout(300);
const walk = await sample(8, 150);
check('bronze sword walking: walk 1205 then stand 813, never the special', walk.includes('1205:l') && !walk.some(k => k.startsWith('14788')), walk);
await p.waitForTimeout(1500);
check('bronze sword after walking: stand 813', (await self())?.seqKey === '813:l', (await self())?.seqKey);
// emote with a weapon: bow (858) hides the sword, restored afterwards
const armed = (await self())!.faces;
await cmd('anim 858'); await p.waitForTimeout(600);
const bow = await self();
check('bow emote: weapon hidden (hand-override model drawn)', bow?.seqKey.startsWith('858:') === true && bow.hands && bow.faces! < armed!, bow);
await p.screenshot({ path: 'local/emote-bow-no-weapon.png' });
await p.waitForTimeout(3500);
const back = await self();
check('after the emote: stand 813 with the sword back', back?.seqKey === '813:l' && !back.hands && back.faces === armed, back);
// fire cape: the actor never vanishes and keeps facing while the appearance is rebuilt; the cape (texture 40) is in the model
await p.evaluate(() => { const w = (window as any).__session.world; (window as any).__session.walk(w.x - 1, w.y, false); });
await p.waitForTimeout(1800);
const yaw0 = (await self())!.yaw;
const capeSlot = await p.evaluate(() => (window as any).__session.world.inventory.findIndex((x: any) => x?.id === 6570));
await p.evaluate(s => (window as any).__session.button(149, 0, 1, s, 6570), capeSlot);
const vis: boolean[] = [], yaws: number[] = [];
for (let i = 0; i < 40; i++) { const q = await self(); vis.push(!!q?.drawn); yaws.push(q?.yaw ?? NaN); await p.waitForTimeout(50); }
const cape = await self();
check('fire cape: actor drawn on every sample while the appearance changes', vis.every(Boolean), vis.filter(v => !v).length + ' hidden samples');
check('fire cape: facing kept (non-zero yaw)', Math.abs(yaw0) > 0.5 && yaws.every(y => Math.abs(y - yaw0) < 1e-6), { yaw0, min: Math.min(...yaws), max: Math.max(...yaws) });
check('fire cape: cape model (texture 40) in the player model', (cape?.tex40 ?? 0) > 0, cape);
await p.evaluate(() => { (window as any).__view.camera && 0; });
await p.screenshot({ path: 'local/fire-cape-equipped.png' });
// cape scroll: face north (back to the default camera) and capture 1 s apart; compare with tests/cape-scroll.py
await p.evaluate(() => { const w = (window as any).__session.world; (window as any).__session.walk(w.x, w.y + 1, false); });
await p.waitForTimeout(2500);
for (let i = 0; i < 3; i++) { await p.screenshot({ path: `local/cape-scroll-${i}.png` }); await p.waitForTimeout(1000); }
check('no page errors / actor load warnings', errors.length === 0, errors.slice(0, 5));
await b.close();
process.exit(failed ? 1 : 0);
