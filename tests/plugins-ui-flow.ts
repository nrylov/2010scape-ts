/** WebKit check of the plugin panel UI (login screen and in game): handle, Alt+P, search, switches, settings page controls (slider, toggle,
 *  key capture, reset), conflict + error status, export/import/reset-all, Escape, persistence. Screenshots: local/plugins-ui-*.png.
 *  usage: bun tests/plugins-ui-flow.ts [baseUrl]. Exits 1 on any failed check. */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && !/\[plugin /.test(m.text()) && errors.push(m.text()));
p.on('dialog', d => void d.accept());
const fails: string[] = [], check = (n: string, ok: boolean, d?: unknown) => { console.log(ok ? 'ok  ' : 'FAIL', n, d ?? ''); if (!ok) fails.push(n); };
const shot = (n: string) => p.screenshot({ path: `local/plugins-ui-${n}.png` });
const isOpen = () => p.evaluate(() => !!document.querySelector('.pp-panel.open'));
const cfg = (id: string, k: string) => p.evaluate(([id, k]) => (window as any).__plugins.getConfig(id)[k], [id, k]);
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.evaluate(() => localStorage.clear()); await p.reload();
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);

// ---- login screen
check('handle visible on the login screen', await p.evaluate(() => { const b = document.querySelector('.pp-btn') as HTMLElement; return !!b && getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().width > 0; }));
check('panel DOM not built while closed (zero cost)', await p.evaluate(() => !document.querySelector('.pp-panel')));
await shot('login-closed');
await p.click('.pp-btn'); await p.waitForTimeout(300);
check('handle opens the panel on the login screen', await isOpen());
await shot('login-open');
await p.keyboard.press('Escape'); await p.waitForTimeout(200);
check('Escape closes', !(await isOpen()));
await p.keyboard.press('Alt+KeyP'); await p.waitForTimeout(200);
check('Alt+P opens on the login screen', await isOpen());
await p.keyboard.press('Alt+KeyP');

// ---- log in
await p.screenshot({ path: 'local/plugins-ui-prelogin.png' }); await p.mouse.click(512, 308); await p.keyboard.type('pui' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 401);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(2500);
check('handle visible in game', await p.evaluate(() => (document.querySelector('.pp-btn') as HTMLElement).getBoundingClientRect().width > 0));
await p.click('.pp-btn'); await p.waitForTimeout(300); await shot('game-list');
check('panel opens in game', await isOpen());

// ---- search + chips + switch
await p.fill('.pp-search', 'fog'); await p.waitForTimeout(200);
check('search filters the list', await p.evaluate(() => [...document.querySelectorAll('.pp-row')].filter(r => !(r as HTMLElement).hidden).map(r => (r as HTMLElement).dataset.plugin).join()) === 'view-distance');
await p.fill('.pp-search', 'nothing-matches'); check('empty state shown', await p.evaluate(() => !(document.querySelector('#pp-empty') as HTMLElement).hidden));
await p.fill('.pp-search', '');
await p.click('.pp-chip:has-text("camera")'); await p.waitForTimeout(150);
check('tag chip filters', await p.evaluate(() => [...document.querySelectorAll('.pp-row')].filter(r => !(r as HTMLElement).hidden).length) >= 1);
await p.click('.pp-chip:text-is("All")');
await p.click('[data-plugin="xp-tracker"] .pp-sw'); await p.waitForTimeout(200);
check('switch enables a plugin', await p.evaluate(() => (window as any).__plugins.isEnabled('xp-tracker')));
await p.click('[data-plugin="xp-tracker"] .pp-sw'); await p.waitForTimeout(150);
check('switch disables again', !(await p.evaluate(() => (window as any).__plugins.isEnabled('xp-tracker'))));

// ---- settings page: slider, toggle, key capture, reset
await p.click('[data-plugin="view-distance"] .pp-name'); await p.waitForTimeout(200);
await p.click('[data-plugin="view-distance"] .pp-sw'); await p.waitForTimeout(150); // enable
await p.evaluate(() => { const r = document.querySelector('[data-field="wheelStep"] input[type=range]') as HTMLInputElement; r.value = '0.3'; r.dispatchEvent(new Event('input', { bubbles: true })); });
await p.waitForTimeout(150);
check('slider writes the config live and syncs the number box', (await cfg('view-distance', 'wheelStep')) === 0.3 && await p.evaluate(() => (document.querySelector('[data-field="wheelStep"] input[type=number]') as HTMLInputElement).value) === '0.3');
await p.fill('[data-field="wheelStep"] input[type=number]', '9'); await p.keyboard.press('Tab'); await p.waitForTimeout(150);
check('numeric input clamps to the schema', (await cfg('view-distance', 'wheelStep')) === 0.5);
await p.click('[data-field="wheelZoom"] .pp-sw'); await p.waitForTimeout(150);
check('toggle switch writes the config', (await cfg('view-distance', 'wheelZoom')) === false);
await p.click('[data-field="zoomInKey"] .pp-key'); await p.keyboard.press('BracketRight'); await p.waitForTimeout(200);
check('key capture sets the binding', (await cfg('view-distance', 'zoomInKey')) === 'BracketRight', await cfg('view-distance', 'zoomInKey'));
check('capturing Escape-free: panel still open after capture', await isOpen());
await p.click('[data-field="zoomInKey"] .pp-key'); await p.keyboard.press('Escape'); await p.waitForTimeout(150);
check('Escape cancels capture without closing', (await isOpen()) && (await cfg('view-distance', 'zoomInKey')) === 'BracketRight');
await shot('game-settings');
await p.click('[data-field="wheelStep"] [data-reset]'); await p.waitForTimeout(150);
check('per-field reset restores the default', (await cfg('view-distance', 'wheelStep')) === 0.12);
await p.click('button:has-text("Reset all settings to defaults")'); await p.waitForTimeout(150);
check('plugin reset restores defaults', (await cfg('view-distance', 'zoomInKey')) === 'Equal' && (await cfg('view-distance', 'wheelZoom')) === true);

// ---- conflict + errors
await p.evaluate(() => { const m = (window as any).__plugins; m.register({ id: 'wclash', name: 'W clash', keys: ['Equal'], enabledByDefault: true }); m.register({ id: 'crasher', name: 'Crasher', enabledByDefault: true, onTick(this: any) { if (!this.t) { this.t = 1; throw new Error('boom from plugin'); } } }, 'dynamic'); });
await p.waitForTimeout(400);
await p.click('button:has-text("‹ Back")'); await p.waitForTimeout(200);
check('conflict badge in the list', await p.evaluate(() => document.querySelector('[data-plugin="wclash"]')!.textContent!.includes('KEY CONFLICT') && document.querySelector('[data-plugin="view-distance"]')!.textContent!.includes('KEY CONFLICT')));
check('error badge in the list', await p.evaluate(() => /ERROR|FAILED/.test(document.querySelector('[data-plugin="crasher"]')!.textContent!)));
check('handle shows the error state', await p.evaluate(() => document.querySelector('.pp-btn')!.classList.contains('pp-bad')));
await shot('game-conflict-error');
await p.click('[data-plugin="view-distance"] .pp-name'); await p.waitForTimeout(150);
check('conflict warning on the settings page', await p.evaluate(() => /also used by W clash/.test(document.querySelector('.pp-warn')?.textContent ?? '')));
await shot('game-conflict-detail');
await p.click('button:has-text("‹ Back")'); await p.click('[data-plugin="crasher"] .pp-name'); await p.waitForTimeout(150);
check('error text and Disable button on the page', await p.evaluate(() => /boom from plugin/.test(document.querySelector('.pp-err')?.textContent ?? '')) && await p.locator('button:has-text("Disable plugin")').count() === 1);
await p.click('button:has-text("Disable plugin")'); await p.waitForTimeout(200);
check('Disable button stops the plugin', !(await p.evaluate(() => (window as any).__plugins.isEnabled('crasher'))));
await p.click('button:has-text("Remove plugin")'); await p.waitForTimeout(150);

// ---- export / import / reset all
await p.evaluate(() => { const m = (window as any).__plugins; m.setEnabled('wclash', false); m.unregister('wclash'); m.setEnabled('wasd-camera', true); m.setConfigValue('wasd-camera', 'yawSpeed', 2); m.setEnabled('xp-tracker', true); });
await p.click('.pp-tabs button:has-text("Backup")'); await p.waitForTimeout(200);
await p.click('button:text-is("Export")'); await p.waitForTimeout(150);
const json = await p.inputValue('.pp-backup');
check('export produces the settings JSON', JSON.parse(json).format === 'rs623-plugin-settings' && JSON.parse(json).plugins['wasd-camera'].config.yawSpeed === 2);
await shot('game-backup');
await p.click('button:text-is("Reset all")'); await p.waitForTimeout(200);
check('reset all restores defaults', (await cfg('wasd-camera', 'yawSpeed')) === 0.5 && !(await p.evaluate(() => (window as any).__plugins.isEnabled('xp-tracker'))));
await p.fill('.pp-backup', json); await p.click('button:text-is("Import")'); await p.waitForTimeout(200);
check('import restores values and enabled state', (await cfg('wasd-camera', 'yawSpeed')) === 2 && await p.evaluate(() => (window as any).__plugins.isEnabled('xp-tracker')), await p.textContent('.pp-msg'));
await p.fill('.pp-backup', '{"nope":1}'); await p.click('button:text-is("Import")'); await p.waitForTimeout(150);
check('bad import is rejected with a message', /not a plugin settings/i.test(await p.textContent('.pp-msg') ?? ''));
await p.click('button:text-is("Reset all")'); await p.waitForTimeout(150);

// ---- persistence, Escape, focus
await p.keyboard.press('Escape'); await p.waitForTimeout(200);
check('Escape closes in game', !(await isOpen()));
check('panel state persisted', await p.evaluate(() => JSON.parse(localStorage.getItem('rs623-plugins:ui')!).view === 'tools'));
await p.click('.pp-btn'); await p.waitForTimeout(150); await p.keyboard.press('Alt+KeyP'); await p.waitForTimeout(150);
check('Alt+P closes', !(await isOpen()));
await p.setViewportSize({ width: 420, height: 700 }); await p.click('.pp-btn'); await p.waitForTimeout(300);
check('responsive: panel fits a narrow window', await p.evaluate(() => { const r = document.querySelector('.pp-panel')!.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
await shot('narrow'); await p.keyboard.press('Escape');
check('no unexpected page errors', errors.length === 0, errors.slice(0, 3));
await b.close();
console.log(fails.length ? `FAILED: ${fails.join(', ')}` : 'ALL OK'); process.exit(fails.length ? 1 : 0);
