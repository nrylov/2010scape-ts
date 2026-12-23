/**
 * PWA flow (docs/OFFICIAL-INSTANCE.md), Chromium (the only engine that reports installability): manifest and installability errors, service
 * worker, install entries (desktop sidebar, mobile More), offline reload, and that a newly deployed page replaces the cached one.
 * usage: CHROMIUM=<binary, default the cached Playwright one> WWW_DIR=<dir the proxy serves> [SPKI=<base64 SHA-256 of a locally signed leaf key>] bun tests/pwa-flow.ts https://localhost:PORT/
 * WWW_DIR/index.html is edited for the update check and restored.
 */
import { chromium } from 'playwright-core';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { check, main, BASE } from './helpers/login.ts';

const CHROMIUM = process.env.CHROMIUM ?? `${homedir()}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;

await main(async () => {
  const profile = mkdtempSync(join(tmpdir(), 'pwa-flow-'));
  const args = process.env.SPKI ? [`--ignore-certificate-errors-spki-list=${process.env.SPKI}`] : [];
  // a persistent profile: Chromium never offers installation in a private context
  const ctx = await chromium.launchPersistentContext(profile, { executablePath: CHROMIUM, args, viewport: { width: 1280, height: 800 } });
  const index = join(process.env.WWW_DIR ?? 'dist', 'index.html'), original = readFileSync(index, 'utf8');
  try {
    const p = ctx.pages()[0] ?? await ctx.newPage();
    const errors: string[] = []; p.on('pageerror', e => errors.push(String(e)));
    const ready = () => p.waitForFunction(() => document.getElementById('status')?.textContent === 'ready', null, { timeout: 120000 });
    await p.goto(BASE); await ready();
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
    check('service worker is active', await p.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL.endsWith('/sw.js') === true));
    const cdp = await ctx.newCDPSession(p);
    const manifest = await cdp.send('Page.getAppManifest');
    check('manifest parses without errors', !!manifest.url && manifest.errors.length === 0, `${manifest.url} ${JSON.stringify(manifest.errors)}`);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    check('no installability errors', installabilityErrors.length === 0, JSON.stringify(installabilityErrors));
    const icons = await p.evaluate(async () => {
      const m = await (await fetch('/manifest.webmanifest')).json();
      return Promise.all([...m.icons.map((i: any) => i.src), '/apple-touch-icon.png'].map(async (src: string) => { const img = new Image(); img.src = src; try { await img.decode(); return `${src}:${img.naturalWidth}`; } catch { return `${src}:FAIL`; } }));
    });
    check('every icon decodes', icons.every(i => !i.endsWith('FAIL')), icons.join(' '));

    // install entry: the browser's own event when it came, else a stand-in with the same shape
    const real = await p.locator('.rsb-install').isVisible();
    console.log(`info: beforeinstallprompt from the browser: ${real ? 'yes' : 'no (simulated below)'}`);
    const offer = () => p.evaluate(() => { dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => { (window as any).__prompted = true; } })); });
    await offer();
    await p.locator('.rsb-install').click();
    check('desktop: sidebar Install shows the prompt and goes away', await p.evaluate(() => (window as any).__prompted === true) && !(await p.locator('.rsb-install').isVisible()));

    // offline: the page and its bundles come from the device
    await ctx.setOffline(true);
    await p.reload();
    check('offline: the cached page and bundle load', await p.waitForFunction(() => !!(window as any).__loading || !!document.querySelector('#stage > *'), null, { timeout: 15000 }).then(() => true, () => false));
    await ctx.setOffline(false);

    // update: a new index.html (as after a deploy) is what the next load shows, for any start address
    writeFileSync(index, original.replace('<title>2010scape</title>', '<title>2010scape next</title>'));
    await p.goto(BASE + '?mobile=1'); await ready();
    check('update: the next load shows the new page', await p.title() === '2010scape next', await p.title());
    await ctx.setOffline(true);
    await p.goto(BASE);
    check('update: the offline copy is the new one too', await p.title() === '2010scape next', await p.title());
    await ctx.setOffline(false);

    // mobile: More -> Install app
    await p.goto(BASE + '?mobile=1'); await ready();
    await offer();
    await p.locator('[data-hot="more"]').click();
    const item = p.locator('.rsm-more button', { hasText: 'Install app' });
    check('mobile: More has Install app', await item.isVisible());
    await item.click();
    check('mobile: it shows the prompt', await p.evaluate(() => (window as any).__prompted === true));
    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    writeFileSync(index, original);
    await ctx.close(); rmSync(profile, { recursive: true, force: true });
  }
  return undefined;
}, 400000);
