/** WebKit check of the RuneLite-style plugin sidebar and the tooltips / status indicators / XP tracker / tile plugins in a live world.
 *  usage: bun tests/plugins-sidebar-flow.ts [baseUrl]. Screenshots: local/plugins-sidebar-*.png. Exit code 1 on any failed check. */
import { webkit } from 'playwright-core';
import { WEBKIT, BASE, check, errors, report } from './helpers/login.ts';
import { enterWorld } from './helpers/login.ts';

const b = await webkit.launch({ executablePath: WEBKIT });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && !/favicon/.test(m.text()) && errors.push(m.text()));
const shot = (n: string) => p.screenshot({ path: `local/plugins-sidebar-${n}.png` });
const cmd = (c: string) => p.evaluate(c => (window as any).__session.command(c), c);
const wait = (ms: number) => p.waitForTimeout(ms);
await p.goto(BASE + '?debug&directlogin=1');
await p.evaluate(() => { localStorage.removeItem('rs623-sidebar'); localStorage.removeItem('rs623-plugins:ui'); for (const id of ['tooltips', 'status-indicators', 'xp-tracker']) localStorage.setItem(`rs623-plugin:${id}:enabled`, '1'); }); // off by default
await p.reload();
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 60000 });
await wait(800);

// ---- login screen: the toolbar is always there, beside (not over) the stage
const geo = () => p.evaluate(() => { const s = document.getElementById('stage')!.getBoundingClientRect(), t = document.querySelector('.rsb-tools')!.getBoundingClientRect(), c = document.querySelector('.rsb-content')!.getBoundingClientRect(); return { stageRight: s.right, toolsLeft: t.left, toolsW: t.width, contentW: c.width, win: innerWidth }; });
let g = await geo();
check('toolbar visible on the login screen at the right edge', g.toolsW === 30 && g.toolsLeft === g.win - 30, JSON.stringify(g));
check('stage ends where the toolbar starts (no overlap)', g.stageRight === g.toolsLeft, JSON.stringify(g));
await shot('login');

await enterWorld(p, 'side' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await wait(2500);
await cmd('tele 3222 3218'); await wait(3500);
check('XP tracker panel button is in the toolbar', await p.evaluate(() => !!document.querySelector('.rsb-tools [data-panel="xp-tracker:panel"]')));

// ---- open the configuration panel: the game narrows (fixed mode frame stays 765 wide, centred in the remaining width)
const frame = () => p.evaluate(() => { const r = (window as any).__view.ui.canvas.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; });
const before = await frame();
await p.click('.rsb-tools .pp-btn'); await wait(600);
g = await geo(); const opened = await frame();
check('config panel opens beside the game and the stage narrows by toolbar + panel', g.contentW === 250 && g.stageRight === g.win - 280, JSON.stringify(g));
check('fixed frame re-centred inside the narrower stage', opened.right <= g.stageRight && Math.abs(opened.width - 765) < 1 && opened.left < before.left, JSON.stringify({ before, opened }));
check('plugin list shows the new plugins', await p.evaluate(() => ['tooltips', 'status-indicators', 'xp-tracker', 'tile-indicators', 'ground-markers', 'wasd-camera', 'fps-meter', 'view-distance', 'shift-drop'].every(id => !!document.querySelector(`.pp-row[data-plugin="${id}"]`))));
await p.click('.pp-row[data-plugin="tile-indicators"] .pp-sw'); await wait(200);
check('switch enables Tile indicators', await p.evaluate(() => (window as any).__plugins.isEnabled('tile-indicators')));
await p.fill('.pp-search', 'tile'); await wait(200);
check('search filters the list', await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('.pp-row[data-plugin]')].filter(r => !r.hidden).map(r => r.dataset.plugin).sort().join() === 'ground-markers,shortest-path,tile-indicators' /* shortest-path's description mentions tiles */), await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('.pp-row[data-plugin]')].filter(r => !r.hidden).map(r => r.dataset.plugin).join()));
await shot('config-list');
await p.click('.pp-row[data-plugin="tile-indicators"] .pp-gear'); await wait(300);
check('gear opens the typed config page', await p.evaluate(() => ['destination', 'destinationColor', 'current', 'hovered', 'width', 'fill'].every(k => !!document.querySelector(`[data-field="${k}"]`))));
await p.click('[data-field="current"] .pp-sw'); await p.click('[data-field="hovered"] .pp-sw'); await wait(200);
check('config booleans persist', await p.evaluate(() => { const c = JSON.parse(localStorage.getItem('rs623-plugin:tile-indicators:config')!); return c.current === true && c.hovered === true; }));
await shot('config-page');
await p.fill('.pp-search', '').catch(() => {});

// ---- tooltip over an NPC (sidebar open: also proves pointer -> scene picking still lines up after the stage narrowed)
await cmd('npc 1'); await wait(2500);
// nearest Man whose projection is inside the 3D view, away from the resizable-mode interfaces (minimap top-right, tabs bottom-right, chat bottom-left)
const npcPos = () => p.evaluate(() => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect();
  const pts = [...w.npcs.values()].filter((m: any) => m.id === 1).sort((a: any, b: any) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y)).map((n: any) => { const q = v.scene.actors.positionOf('n' + n.index) ?? n, s = v.scene.tileToScreen(q.x + 0.5, q.y + 0.5, 45); return s && { x: r.left + s.x, y: r.top + s.y }; });
  const fixed = v.ui.logicalWidth === 765, mr = fixed ? 20 : 260, mb = fixed ? 20 : 200;
  return pts.find((s: any) => s && s.x > r.left + 30 && s.x < r.right - mr && s.y > r.top + 40 && s.y < r.bottom - mb) ?? null; });
const tip = () => p.evaluate(() => { const t = document.querySelector('.pso-tip') as HTMLElement | null; return t && t.style.display !== 'none' ? { text: t.textContent, x: t.getBoundingClientRect().left, y: t.getBoundingClientRect().top } : null; });
let pos = await npcPos();
if (pos) {
  await p.mouse.move(pos.x - 5, pos.y); await p.mouse.move(pos.x, pos.y); await wait(600);
  const t = await tip(), uptext = await p.evaluate(() => (window as any).__view.ui.hoverText as string);
  check('tooltip next to the cursor shows the left-click action and target', !!t && /^(Attack|Talk-to) Man/.test(t.text ?? '') && Math.abs(t.x - pos.x - 12) < 30 && t.y > pos.y, JSON.stringify({ t, pos, uptext }));
  check('tooltip text matches the original mouse-over text', !!t && (uptext ?? '').replace(/<[^>]*>/g, '').startsWith(t.text ?? '?'), JSON.stringify({ t, uptext }));
  check('tooltip keeps the original level colour', await p.evaluate(() => [...document.querySelectorAll('.pso-tip span')].map(s => (s as HTMLElement).style.color).some(c => c && c !== 'rgb(255, 255, 255)')));
  await shot('tooltip-npc');
} else check('NPC available for the tooltip check', false);

// ---- XP tracker panel
await cmd('xp mining 500'); await cmd('xp attack 120'); await wait(2000);
await p.click('.rsb-tools [data-panel="xp-tracker:panel"]'); await wait(900);
check('XP panel replaces the config panel (one panel at a time)', await p.evaluate(() => !document.querySelector('.pp-panel')!.classList.contains('open') && document.querySelector('.rsb-pane[data-pane="xp-tracker:panel"]')!.classList.contains('on')));
const rows = await p.evaluate(() => [...document.querySelectorAll('.xpt-row')].map(r => ({ skill: (r as HTMLElement).dataset.skill, text: r.textContent, icon: (() => { const c = r.querySelector('canvas') as HTMLCanvasElement; const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; })() })));
check('XP panel rows for Mining and Attack with gained xp, xp/h, progress', rows.length >= 2 && rows.some(r => r.skill === '14' && /Gained: 500/.test(r.text ?? '') && /XP\/h/.test(r.text ?? '') && /% to/.test(r.text ?? '')) && rows.some(r => r.skill === '0'), JSON.stringify(rows));
check('rows show the original skill icon sprites', rows.length > 0 && rows.every(r => r.icon > 30), JSON.stringify(rows.map(r => r.icon)));
await shot('xp-panel');
await p.click('.xpt-row[data-skill="0"] .xpt-x'); await wait(200);
check('per-skill reset', await p.evaluate(() => !(window as any).__plugins.get('xp-tracker').rows.has(0) && (window as any).__plugins.get('xp-tracker').rows.has(14)));

// ---- potion timer: drink a real antifire on the scratch server
await cmd('empty'); await wait(300); await cmd('item 2452 1'); await wait(1500);
const widgetPoint = (id: number) => p.evaluate(id => { const v = (window as any).__view, h = (v.ui.painter.hits as any[]).find(h => h.widget.itemId === id); if (!h) return null; const r = v.ui.canvas.getBoundingClientRect(), s = r.width / v.ui.logicalWidth; return { x: r.left + (h.clip[0] + h.clip[2]) / 2 * s, y: r.top + (h.clip[1] + h.clip[3]) / 2 * s }; }, id);
const at = await widgetPoint(2452);
check('antifire in the inventory', !!at, JSON.stringify(at));
if (at) {
  await p.mouse.move(at.x, at.y); await wait(400);
  const itemTip = await tip(); check('tooltip over an inventory item (interfaces)', /^Drink Antifire/.test(itemTip?.text ?? ''), JSON.stringify(itemTip));
  await p.mouse.click(at.x, at.y); await wait(2500);
}
const box = () => p.evaluate(() => { const e = document.querySelector('[data-box="status-indicators:timer-antifire"]') as HTMLElement | null; return e ? { text: e.querySelector('b')!.textContent, color: (e.querySelector('b') as HTMLElement).style.color, icon: !!e.querySelector('canvas') } : null; });
const b1 = await box();
check('antifire timer info box with the potion icon and ~6:00 left', !!b1 && b1.icon && /^[56]:\d\d$/.test(b1.text ?? ''), JSON.stringify(b1));
check('chat confirms the drink (server message)', await p.evaluate(() => (window as any).__session.world.messages.some((m: any) => /drink some of your antifire/i.test(m.text))));
await wait(3000); const b2 = await box();
check('the timer counts down with the game ticks', !!b1 && !!b2 && b2.text !== b1.text, JSON.stringify({ b1, b2 }));
// boosted level info box
await cmd('item 2436 1'); await wait(1500); const sa = await widgetPoint(2436); if (sa) { await p.mouse.click(sa.x, sa.y); await wait(2500); }
check('boosted Attack info box (level/base, green)', await p.evaluate(() => { const e = document.querySelector('[data-box="status-indicators:boost-0"] b') as HTMLElement | null; return !!e && /^\d+\/\d+$/.test(e.textContent ?? '') && e.style.color === 'rgb(0, 255, 0)'; }));
await p.mouse.move(400, 300); await wait(200);
const ib = await p.evaluate(() => { const r = document.querySelector('[data-box="status-indicators:timer-antifire"]')!.getBoundingClientRect(); return { x: r.left + 15, y: r.top + 15 }; });
await p.mouse.move(ib.x, ib.y); await wait(300);
check('info box tooltip', /Antifire: .* left/.test((await tip())?.text ?? ''), JSON.stringify(await tip()));
await shot('potion-timer');

// ---- tile indicators: walk somewhere -> destination tile; ground marker with Shift + right-click
await p.evaluate(() => (window as any).__plugins.setEnabled('ground-markers', true));
await p.mouse.move(10, 10);
const scenePt = (dx: number, dy: number) => p.evaluate(([dx, dy]) => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(), s = v.scene.tileToScreen(w.x + dx + 0.5, w.y + dy + 0.5, 0); return s && { x: r.left + s.x, y: r.top + s.y, tx: w.x + dx, ty: w.y + dy }; }, [dx, dy]);
const mk = await scenePt(2, -2);
if (mk) {
  await p.mouse.move(mk.x, mk.y); await wait(300);
  await p.keyboard.down('Shift'); await p.mouse.click(mk.x, mk.y, { button: 'right' }); await wait(300); await p.keyboard.up('Shift');
  const entries = await p.evaluate(() => (window as any).__view.ui.menu.entries.map((e: any) => e.option));
  check('Shift + right-click offers "Mark tile"', entries.includes('Mark tile'), JSON.stringify(entries));
  await shot('mark-menu');
  const m = await p.evaluate(() => { const ui = (window as any).__view.ui, menu = ui.menu, i = menu.entries.findIndex((e: any) => e.option === 'Mark tile'); if (i < 0) return null; const r = ui.canvas.getBoundingClientRect(), s = r.width / ui.logicalWidth; return { x: r.left + (menu.x + 10) * s, y: r.top + (menu.baseline(i) - 5) * s }; });
  if (m) { await p.mouse.move(m.x, m.y); await wait(150); await p.mouse.click(m.x, m.y); await wait(400); }
  check('marker saved for the tile', await p.evaluate(([x, y]) => !!(window as any).__plugins.get('ground-markers').find(x, y, (window as any).__session.world.plane), [mk.tx, mk.ty]));
}
const far = await scenePt(-4, 3);
if (far) { await p.mouse.click(far.x, far.y); await wait(250); }
check('walk destination is known to plugins', await p.evaluate(() => !!(window as any).__plugins.ui.services.destination?.()));
await shot('tiles');
await wait(3000);

// ---- resizable mode with the panel open: the interface space is the stage, not the window
await p.click('.rsb-tools .pp-btn'); await wait(300);
await p.evaluate(() => (window as any).__view.setDisplayMode(2)); await wait(2500);
const rs = await p.evaluate(() => { const v = (window as any).__view, r = v.ui.canvas.getBoundingClientRect(); return { lw: v.ui.logicalWidth, right: r.right, stage: document.getElementById('stage')!.clientWidth }; });
check('resizable: logical width = stage width (window - sidebar)', rs.lw === rs.stage && rs.stage === 1280 - 280 && rs.right <= 1000, JSON.stringify(rs));
await cmd('npc 1'); await wait(2500);
pos = await npcPos();
if (pos) { await p.mouse.move(pos.x - 5, pos.y); await p.mouse.move(pos.x, pos.y); await wait(600); check('resizable + sidebar: tooltip/picking on the NPC', /Man/.test((await tip())?.text ?? ''), JSON.stringify({ tip: await tip(), pos, up: await p.evaluate(() => (window as any).__view.ui.hoverText), hov: await p.evaluate(() => (window as any).__plugins.ui.services.hover?.()) })); } else check('NPC in view in resizable mode', false);
await shot('resizable-open');
await p.click('.rsb-head button, .pp-x'); await wait(800);
const rc = await p.evaluate(() => ({ lw: (window as any).__view.ui.logicalWidth, stage: document.getElementById('stage')!.clientWidth }));
check('closing the panel gives the width back (toolbar stays)', rc.lw === 1250 && rc.stage === 1250, JSON.stringify(rc));
await p.click('.rsb-hide'); await wait(800);
const rh = await p.evaluate(() => ({ lw: (window as any).__view.ui.logicalWidth, tab: getComputedStyle(document.querySelector('.rsb-tab')!).display }));
check('hiding the toolbar gives the full window; a tab brings it back', rh.lw === 1280 && rh.tab === 'block', JSON.stringify(rh));
await shot('resizable-hidden');
await p.click('.rsb-tab'); await wait(600);
check('tab restores the toolbar', await p.evaluate(() => document.getElementById('stage')!.clientWidth === 1250));
await p.evaluate(() => (window as any).__view.setDisplayMode(1)); await wait(1500);
await p.click('.rsb-tools [data-panel="xp-tracker:panel"]'); await wait(600);
await shot('fixed-xp');

// ---- overlay positions: Alt+drag the info boxes and the position persists
const ibr = await p.evaluate(() => { const r = document.querySelector('.pso-ib')!.getBoundingClientRect(); return { x: r.left + 10, y: r.top + 10 }; });
await p.keyboard.down('Alt'); await p.mouse.move(ibr.x, ibr.y); await p.mouse.down(); await p.mouse.move(ibr.x + 120, ibr.y + 80, { steps: 5 }); await p.mouse.up(); await p.keyboard.up('Alt'); await wait(300);
check('Alt+drag moves the info boxes and saves the position', await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('rs623-plugins:overlays') ?? '{}').infoboxes; return !!s && s.x > 80 && s.y > 80; }));
await shot('final');
await p.evaluate(() => (window as any).__plugins.ui.resetPositions());
process.exit(await report(b));
