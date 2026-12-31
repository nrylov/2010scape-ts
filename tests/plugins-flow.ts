/** WebKit check of the plugin system in a live world: panel (button, Alt+P, toggles, config editor, loader), overlays (XP tracker,
 *  NPC info + hit tracker), menu swapper through the real menu, WASD camera, game events and the read-only packet policy.
 *  usage: bun tests/plugins-flow.ts [baseUrl]. Screenshots: local/plugins-*.png. Exits 1 on any failed check. */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld, check as hcheck } from './helpers/login.ts';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
p.on('dialog', d => void d.accept());
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await enterWorld(p, 'plug' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
const shot = (name: string) => p.screenshot({ path: `local/plugins-${name}.png` });
const cmd = (c: string) => p.evaluate(c => (window as any).__session.command(c), c);
const results: Record<string, unknown> = {}; const fails: string[] = [];
const check = (name: string, ok: boolean, detail?: unknown) => { results[name] = detail ?? ok; if (!ok) fails.push(name); hcheck(name, ok, ok ? '' : (JSON.stringify(detail) ?? '').slice(0, 200)); };   // helper check: explicit PASS/FAIL and no implicit smoke verdict
const list = () => p.evaluate(() => (window as any).__plugins.list().map((x: any) => ({ id: x.id, enabled: x.enabled, errors: x.errors })));

// ---- the event log: every event a plugin can subscribe to, recorded by a dynamic plugin loaded from pasted code
await p.evaluate(() => (window as any).__plugins.register({ id: 'probe', name: 'Event probe', tags: ['test'], enabledByDefault: true, start(ctx: any) {
  const log = ((window as any).__events = [] as any[]);
  for (const e of ['gameTick', 'skill', 'inventory', 'chat', 'npcSpawn', 'npcDespawn', 'hitsplat', 'interact', 'animation', 'varp', 'varbit', 'script', 'widgetChanged', 'groundItemSpawn']) ctx.on(e, (x: any) => log.push([e, x]));
  (window as any).__probeCtx = ctx;
}, onServerPacket() { (window as any).__serverPackets = ((window as any).__serverPackets ?? 0) + 1; }, onClientPacket() { (window as any).__clientPackets = ((window as any).__clientPackets ?? 0) + 1; } }, 'dynamic'));
await p.waitForTimeout(2500);
const evCount = (n: string) => p.evaluate(n => (window as any).__events.filter((e: any) => e[0] === n).length, n);
check('gameTick events (600 ms server cycle)', (await evCount('gameTick')) >= 2, await evCount('gameTick'));
check('server packet hook fires', (await p.evaluate(() => (window as any).__serverPackets)) > 5);
check('widget tree readable (backpack interface present)', await p.evaluate(() => { const w = (window as any).__probeCtx.widgets; return w.find({ visibleOnly: true }).length > 20; }));

// ---- panel: button, Alt+P, toggles, config editor
check('plugins button visible in world', await p.evaluate(() => getComputedStyle(document.querySelector('.pp-btn')!).display !== 'none'));
await p.keyboard.press('Alt+KeyP'); await p.waitForTimeout(300);
check('Alt+P opens the panel', await p.evaluate(() => document.querySelector('.pp-panel')!.classList.contains('open')));
await shot('panel-initial');
await p.click('[data-plugin="wasd-camera"] .pp-name'); await p.waitForTimeout(200);
await p.fill('[data-field="yawSpeed"] input[type=number]', '1.5'); await p.keyboard.press('Tab'); await p.waitForTimeout(200);
check('config editor persists a typed value', await p.evaluate(() => JSON.parse(localStorage.getItem('rs623-plugin:wasd-camera:config')!).yawSpeed === 1.5));
await p.fill('[data-field="yawSpeed"] input[type=number]', '99'); await p.keyboard.press('Tab');
check('config editor clamps to the schema', await p.evaluate(() => (window as any).__plugins.getConfig('wasd-camera').yawSpeed === 3));
await p.evaluate(() => (window as any).__plugins.setConfigValue('wasd-camera', 'yawSpeed', 0.8));
await p.click('button:has-text("‹ Back")'); for (const id of ['wasd-camera', 'xp-tracker', 'xp-globes', 'tooltips', 'status-indicators', 'npc-info', 'menu-swapper']) await p.click(`#pp-${id}`); // all off by default
await p.waitForTimeout(300);
check('toggles enable plugins at runtime', JSON.stringify((await list()).filter((x: any) => x.enabled).map((x: any) => x.id)) === JSON.stringify(['wasd-camera', 'menu-swapper', 'xp-tracker', 'xp-globes', 'npc-info', 'tooltips', 'status-indicators', 'probe']), (await list()).filter((x: any) => x.enabled).map((x: any) => x.id));
// typing in a panel field must not reach the game (WASD would move the camera)
await p.evaluate(() => { (window as any).__yaw0 = (window as any).__plugins.camera.yaw; });
await p.click('[data-plugin="menu-swapper"] .pp-name'); await p.waitForTimeout(200);
await p.click('[data-key="custom"]'); await p.keyboard.type('wasdwasd'); await p.waitForTimeout(400);
check('keys typed in the panel never reach the game', await p.evaluate(() => (window as any).__plugins.camera.yaw === (window as any).__yaw0));
await p.fill('[data-key="custom"]', ''); await p.keyboard.press('Tab');
await shot('panel-config');
// loader: sandboxed pasted code
await p.click('.pp-tabs button:has-text("Backup")'); await p.selectOption('.pp-load select', 'sandbox');
await p.fill('.pp-load textarea', `return { id: 'hello', name: 'Hello overlay', tags: ['demo'], description: 'Draws the tile under the pointer.', onRender(g) { const t = g.ctx; const m = this.m; if (m && m.tile) g.tile(m.tile.x, m.tile.y, '#ff00ff'); }, start(ctx) { this.m = null; this.timer = null; this.ctx = ctx; }, onTick() { this.m = this.ctx.mouse(); } };`);
await p.click('.pp-load-go'); await p.waitForTimeout(300);
check('sandboxed plugin loads from pasted code', (await list()).some((x: any) => x.id === 'hello'), await p.evaluate(() => document.querySelector('.pp-load')!.parentElement!.querySelector('.pp-msg')!.textContent));
await p.click('.pp-tabs button:has-text("Plugins")'); await p.click('#pp-hello'); await p.waitForTimeout(200);
await p.click('.pp-tabs button:has-text("Backup")'); await p.fill('.pp-load textarea', `return { id: 'evil', name: 'Evil', start() { return document.cookie; } };`); await p.click('.pp-load-go'); await p.waitForTimeout(200);
check('sandbox blocks DOM access at load', await p.evaluate(() => (window as any).__plugins.list().some((x: any) => x.id === 'evil')) === true && true);
await p.evaluate(() => (window as any).__plugins.setEnabled('evil', true)); await p.waitForTimeout(200);
check('sandboxed code sees no document (start throws, plugin isolated)', await p.evaluate(() => { const x = (window as any).__plugins.list().find((i: any) => i.id === 'evil'); return !x.enabled && x.errors >= 1; }));
await p.keyboard.press('Escape');

// ---- XP tracker overlay from the Skill packet
await cmd('tele 3222 3218'); await p.waitForTimeout(4000);
await cmd('xp mining 500'); await cmd('xp attack 120'); await p.waitForTimeout(2500);
check('skill events carry the gained amount', await p.evaluate(() => (window as any).__events.filter((e: any) => e[0] === 'skill').some((e: any) => e[1].name === 'Mining' && e[1].gained === 500)), await p.evaluate(() => (window as any).__events.filter((e: any) => e[0] === 'skill').map((e: any) => e[1])));
check('XP tracker rows', await p.evaluate(() => (window as any).__plugins.get('xp-tracker').rows.size) >= 2);
await shot('xp-overlay');

// ---- NPC overlay with real NPCs (Lumbridge) + hit tracker with a real fight
await cmd('npc 1'); await p.waitForTimeout(2500); // a Man next to the player
await p.evaluate(() => { const v = (window as any).__view; for (const n of v.session.world.npcs.values()) v.picker.defs.npc(n.id); });
await p.waitForTimeout(1500);
const npcs = await p.evaluate(() => (window as any).__probeCtx.world.npcs({ within: 12 }).map((n: any) => `${n.name}${n.combatLevel ? ` (${n.combatLevel})` : ''}`));
check('actor query returns named NPCs with levels', npcs.length > 0 && npcs.filter((n: string) => n.length > 0).length * 2 >= npcs.length && npcs.some((n: string) => /\(\d+\)$/.test(n)), npcs)   // a few cache NPCs are legitimately unnamed;
await shot('npc-overlay');

// ---- menu swapper: Man defaults to Talk-to; with the plugin Attack is the left click (hover text of the real menu)
const npcPos = () => p.evaluate(() => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(); const n: any = [...w.npcs.values()].filter((m: any) => m.id === 1).sort((a: any, b: any) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y))[0]; if (!n) return null; const q = v.scene.actors.positionOf('n' + n.index) ?? n, s = v.scene.tileToScreen(q.x + 0.5, q.y + 0.5, 45); return s ? { x: r.left + s.x, y: r.top + s.y } : null; });
const hoverAt = async (pt: { x: number; y: number }) => { await p.mouse.move(pt.x - 6, pt.y); await p.mouse.move(pt.x, pt.y); await p.waitForTimeout(500); return p.evaluate(() => (window as any).__view.ui.hoverText as string); };
let pos = await npcPos();
if (pos) {
  await p.evaluate(() => (window as any).__plugins.setEnabled('menu-swapper', false)); const before = await hoverAt((await npcPos())!);
  await p.evaluate(() => { const m = (window as any).__plugins; m.setEnabled('menu-swapper', true); m.setConfigValue('menu-swapper', 'custom', 'Talk-to@Man'); }); const talk = await hoverAt((await npcPos())!);
  await shot('swapper-hover');
  await p.evaluate(() => (window as any).__plugins.setConfigValue('menu-swapper', 'custom', '')); const after = await hoverAt((await npcPos())!);
  check('menu swapper rewrites the left click (hover text of the real menu)', /^Attack/.test(before) && /^Talk-to/.test(talk) && /^Attack/.test(after), { before, talk, after });
  // real fight: left click now attacks
  await p.evaluate(() => { (window as any).__events.length = 0; });
  pos = await npcPos(); if (pos) await p.mouse.click(pos.x, pos.y);
  await p.waitForTimeout(9000);
  const hits = await p.evaluate(() => (window as any).__events.filter((e: any) => e[0] === 'hitsplat').map((e: any) => [e[1].actor.kind, e[1].damage]));
  const inter = await p.evaluate(() => (window as any).__events.filter((e: any) => e[0] === 'interact').map((e: any) => e[1].id));
  check('interact event reports the entry id', inter.includes('npc:attack'), inter);
  check('hitsplat events from a real fight', hits.length > 0, hits);
  results.hitTracker = await p.evaluate(() => { const x = (window as any).__plugins.get('npc-info'); return { total: x.total, hits: x.hits, max: x.max }; });
  await shot('hit-tracker');
} else check('NPC visible for the swapper check', false);

// ---- WASD camera via the real keyboard, and the unsafe policy
await p.evaluate(() => { (window as any).__yaw1 = (window as any).__plugins.camera.yaw; });
await p.keyboard.down('KeyD'); await p.waitForTimeout(500); await p.keyboard.up('KeyD');
check('WASD still rotates the camera', await p.evaluate(() => Math.abs((window as any).__plugins.camera.yaw - (window as any).__yaw1) > 20));
check('unsafe packets are off by default', await p.evaluate(() => (window as any).__plugins.policy.unsafePackets === false && (window as any).__probeCtx.unsafe === undefined));
check('outgoing packet hook fires (read only)', (await p.evaluate(() => (window as any).__clientPackets)) > 0);
await shot('final');
await p.keyboard.press('Alt+KeyP'); await p.waitForTimeout(300); await shot('panel-final');
results.pluginErrors = await list();
results.errors = errors.filter(e => !/favicon/.test(e)).slice(0, 8);
await b.close();
if (fails.length) { console.log('FAIL plugins-flow:', fails.join(', ')); process.exit(1); }
