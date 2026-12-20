/** W13 WebKit flow: two accounts on the scratch server. usage: bun tests/social-flow.ts [baseUrl]
 *  A adds B as friend, B logs in/out (notice), PMs both ways, ignore, public chat with overhead text, clan chat via CS2/JS API. */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const base = (process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const errors: string[] = [];
const results: Record<string, unknown> = {};
const tag = Math.floor(Math.random() * 9000 + 1000);
async function login(name: string) {
  const ctx = await b.newContext({ viewport: { width: 1024, height: 768 } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${name}: ${e}`)); p.on('console', m => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  await p.goto(base);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
  await p.waitForTimeout(800);
  await p.mouse.click(512, 438); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.mouse.click(512, 533);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
  await p.waitForTimeout(2500);
  return p;
}
const lines = (p: any) => p.evaluate(() => (window as any).__view.ui.commands.chat.lines.slice(0, 8).map((l: any) => ({ type: l.type, text: l.text, display: l.display, prefixed: l.prefixed, raw: l.raw, name: l.name })));
const A = `soca${tag}`, B = `socb${tag}`;
const pa = await login(A);
const pb = await login(B);
// A adds B (client path of CS2 3605 through the social client)
await pa.evaluate((n: string) => (window as any).__view.social.addFriend(n), B);
await pa.waitForTimeout(1500);
results.aFriends = await pa.evaluate(() => JSON.stringify((window as any).__view.social.state.friends));
await pa.waitForTimeout(500);
// A -> B PM
await pa.evaluate((n: string) => (window as any).__view.social.sendPrivate(n, 'hello from A <3'), B);
await pa.waitForTimeout(1200);
results.aAfterPm = await lines(pa); results.bAfterPm = await lines(pb);
// B -> A PM
await pb.evaluate((n: string) => (window as any).__view.social.sendPrivate(n, 'reply from B'), A);
await pb.waitForTimeout(1200);
results.aAfterReply = (await lines(pa)).slice(0, 2); results.bAfterReply = (await lines(pb)).slice(0, 2);
// public chat B -> A with overhead text
await pb.keyboard.press('Enter'); await pb.keyboard.type('red:public hi'); await pb.keyboard.press('Enter');
await pb.waitForTimeout(1200);
results.aPublic = (await lines(pa)).slice(0, 1);
await pa.screenshot({ path: 'local/social-a-public.png' });
// A ignores B: B's public + PM are dropped
await pa.evaluate((n: string) => { const s = (window as any).__view.social; s.removeFriend(n); }, B);
await pa.waitForTimeout(500);
await pa.evaluate((n: string) => (window as any).__view.social.addIgnore(n), B);
await pa.waitForTimeout(1200);
results.aIgnores = await pa.evaluate(() => JSON.stringify((window as any).__view.social.state.ignores));
const before = (await lines(pa)).length;
const topBefore = JSON.stringify((await lines(pa))[0]);
await pb.evaluate((n: string) => (window as any).__view.social.sendPrivate(n, 'ignored pm'), A);
await pb.keyboard.press('Enter'); await pb.keyboard.type('ignored public'); await pb.keyboard.press('Enter');
await pb.waitForTimeout(1500);
results.ignoredDropped = JSON.stringify((await lines(pa))[0]) === topBefore;
results.bGotPmEcho = (await lines(pb))[1];
await pa.screenshot({ path: 'local/social-a-ignored.png' });
// logout of B -> A (if friend) sees notice: re-add friend first
await pa.evaluate((n: string) => { const s = (window as any).__view.social; s.removeIgnore(n); }, B);
await pa.waitForTimeout(500);
await pa.evaluate((n: string) => (window as any).__view.social.addFriend(n), B);
await pa.waitForTimeout(1000);
results.rejoinFriends = await pa.evaluate(() => JSON.stringify((window as any).__view.social.state.friends));
// clan chat: A hosts, B joins A's channel, B talks in clan mode
await pa.evaluate((n: string) => (window as any).__view.social.joinClan(n), A);
await pa.waitForTimeout(1200);
await pb.evaluate((n: string) => (window as any).__view.social.joinClan(n), A);
await pb.waitForTimeout(1500);
results.aClan = await pa.evaluate(() => JSON.stringify((window as any).__view.social.state.clan));
results.bClanRank = await pb.evaluate(() => (window as any).__view.social.state.clanRank);
results.aLinesAfterJoin = (await lines(pa)).slice(0, 2);
await pb.keyboard.press('Enter'); await pb.keyboard.type('/clan hello'); await pb.keyboard.press('Enter');
await pb.waitForTimeout(1500);
results.aClanLine = (await lines(pa)).slice(0, 2); results.bClanLine = (await lines(pb)).slice(0, 2);
await pa.mouse.click(756, 617); await pa.waitForTimeout(800); await pa.screenshot({ path: 'local/social-a-clan-tab.png' });
await pb.evaluate(() => (window as any).__view.social.leaveClan());
await pb.waitForTimeout(1200);
results.aClanAfterLeave = await pa.evaluate(() => JSON.stringify((window as any).__view.social.state.clan?.members.map((m: any) => m.display)));
console.log(JSON.stringify({ errors, ...results }, null, 1));
await b.close();
