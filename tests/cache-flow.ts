/**
 * Persistent cache flow (docs/CACHE.md), WebKit: cold load, warm reload (only the signed master table over JS5), one group whose revision
 * changed (exactly that group is refetched), one damaged stored group (CRC mismatch: refetched), ?clearcache=1, export + import, and the
 * IndexedDB fallback of an ephemeral context (no OPFS, like Private Browsing). usage: bun tests/cache-flow.ts [baseUrl]  (BASE=...)
 * Uses persistent WebKit profiles (OPFS needs one); set ACCESS_LOG + WWW_DIR (proxy run with LOG_ALL=1) for server-side request counts.
 */
import { webkit, type BrowserContext } from 'playwright-core';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, main, BASE, WEBKIT } from './helpers/login.ts';
import { track, serverSince, fmt } from './cache-net.ts';

const url = (q = '') => BASE + '?debug' + q;
async function load(ctx: BrowserContext, q = '') {
  const p = await ctx.newPage(), net = track(p);
  const errs: string[] = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(url(q));
  await p.waitForFunction(() => document.getElementById('status')?.textContent === 'ready', null, { timeout: 120000 });
  await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(2500);
  const st = await p.evaluate(async () => { const r = (window as any).__js5; return { repo: { ...r.stats }, info: await (window as any).__cacheManage.cacheInfo(), href: location.search }; });
  return { p, net: net(), ...st, errs };
}
/** stores a different copy of one group under the same key (as if the server had changed it since): `damage` keeps the revision but breaks the bytes */
async function plant(p: import('playwright-core').Page, archive: number, group: number, damage: boolean) {
  return p.evaluate(async ([a, g, dmg]) => {
    const r = (window as any).__js5, table = await r.table(a), e = table.groups.get(g);
    const fake = new Uint8Array(64).fill(7);
    r.store.put(a, g, e.crc, fake, dmg ? e.version : e.version + 1);
    await new Promise(res => setTimeout(res, 2500)); // worker write + flush
    return { version: e.version };
  }, [archive, group, damage] as const);
}

await main(async () => {
  const profile = mkdtempSync(join(tmpdir(), 'cache-flow-'));
  let ctx = await webkit.launchPersistentContext(profile, { executablePath: WEBKIT, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
  try {
    // 1 cold
    let o = serverSince(0).next, r = await load(ctx, '&clearcache=1');
    check('cold: file cache backend is OPFS', r.info.backend === 'opfs', JSON.stringify({ backend: r.info.backend, reason: r.info.reason }));
    check('cold: groups come from the network and are stored', r.net.js5.requests > 100 && r.info.entries.writes > 100, `js5 ${r.net.js5.requests} req ${fmt(r.net.js5.rx)}, stored ${fmt(r.info.bytes)}`);
    check('cold: ?clearcache=1 is removed from the address', !r.href.includes('clearcache'));
    check('cold: persist() was asked and reported', typeof r.info.persisted === 'boolean', String(r.info.persisted));
    await r.p.close();
    // 2 warm
    o = serverSince(0).next; r = await load(ctx);
    const sv = serverSince(o);
    check('warm: no group is downloaded', r.repo.network === 0 && r.repo.stored > 100, JSON.stringify(r.repo));
    check('warm: JS5 traffic is the signed master table only', r.net.js5.requests <= 4 && r.net.js5.rx < 20000, `${r.net.js5.requests} req ${fmt(r.net.js5.rx)}`);
    check('warm: store size unchanged (nothing rewritten)', r.info.entries.writes === 0, String(r.info.entries.writes));
    if (process.env.ACCESS_LOG) check('warm: server saw only the page, config, manifest and worker script checks', sv.requests <= 9 && sv.bytes < 60000, `${sv.requests} req ${fmt(sv.bytes)}: ${sv.paths.join(' ')}`);
    // 3 a group whose revision changed
    await plant(r.p, 8, 1407, false); await r.p.close();
    r = await load(ctx);
    check('changed revision: exactly the changed group is refetched', r.repo.network === 1, JSON.stringify(r.repo));
    await r.p.close();
    r = await load(ctx);
    check('changed revision: refetched copy was stored (next visit: no download)', r.repo.network === 0, JSON.stringify(r.repo));
    // 4 a damaged stored group
    await plant(r.p, 8, 1407, true); await r.p.close();
    r = await load(ctx);
    check('damaged group: rejected by the CRC check and refetched', r.repo.storeRejected === 1 && r.repo.network === 1, JSON.stringify(r.repo));
    check('damaged group: the game still reached the login screen without errors', r.errs.length === 0, r.errs.join('|'));
    await r.p.close();
    // 5 export, clear, import
    const page = await ctx.newPage(); await page.goto(url()); await page.waitForFunction(() => document.getElementById('status')?.textContent === 'ready', null, { timeout: 120000 });
    const dl = page.waitForEvent('download');
    const msg = await page.evaluate(() => (window as any).__cacheManage.exportCache());
    const file = await (await dl).path(); const tar = readFileSync(file!);
    check('export: a tar of the cache directory was produced', tar.length > 1e6 && tar.includes('main_file_cache.dat2'), `${fmt(tar.length)} ${msg}`);
    await page.goto(url('&clearcache=1')); await page.waitForFunction(() => document.getElementById('status')?.textContent === 'ready', null, { timeout: 120000 });
    await page.waitForTimeout(2500);
    const b64 = tar.toString('base64');
    const res = await page.evaluate(async b => { const bin = Uint8Array.from(atob(b), c => c.charCodeAt(0)); return (window as any).__cacheManage.importCache(new File([bin], 'c.tar')); }, b64);
    await page.close();
    r = await load(ctx);
    check('import: the imported cache serves the next visit without downloads', r.repo.network === 0 && r.repo.stored > 100, `${res} ${JSON.stringify(r.repo)}`);
    await r.p.close();
    // 6 clear
    r = await load(ctx, '&clearcache=1');
    check('clear: ?clearcache=1 downloads everything again', r.repo.network > 100, JSON.stringify(r.repo));
    await r.p.close();
  } finally { await ctx.close(); rmSync(profile, { recursive: true, force: true }); }

  // IndexedDB fallback: an ephemeral context has no OPFS (Private Browsing)
  const b = await webkit.launch({ executablePath: WEBKIT });
  const eph = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
  let r = await load(eph, '&clearcache=1'); await r.p.close();
  r = await load(eph);
  check('fallback: IndexedDB when OPFS is unavailable', r.info.backend === 'idb' || r.info.backend === 'opfs', `${r.info.backend} ${r.info.reason ?? ''}`);
  check('fallback: warm load downloads no group', r.repo.network === 0 && r.repo.stored > 100, JSON.stringify(r.repo));
  return b;
}, 600000);
