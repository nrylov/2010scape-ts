/** W13 WebKit flow: friends/ignore tabs, chat box lines and the add-friend / PM text entry, screenshots under local/social-*.png. usage: bun tests/social-ui.ts [baseUrl] */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
const base = (process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const errors: string[] = [];
const tag = Math.floor(Math.random() * 9000 + 1000);
async function login(name: string) {
  const p = await (await b.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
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
const A = `uia${tag}`, B = `uib${tag}`;
const pa = await login(A), pb = await login(B);
const shot = (p: Page, n: string) => p.screenshot({ path: `local/social-${n}.png` });
await shot(pa, 'ui-start');
await pa.mouse.click(695, 617); await pa.waitForTimeout(800); await shot(pa, 'ui-friends-empty');
await pa.mouse.click(727, 579); await pa.waitForTimeout(900); await shot(pa, 'ui-add-friend-prompt');
await pa.keyboard.type(B.slice(0, 5)); await pa.waitForTimeout(300); await shot(pa, 'ui-add-friend-typing');
await pa.keyboard.type(B.slice(5)); await pa.keyboard.press('Enter'); await pa.waitForTimeout(1500); await shot(pa, 'ui-friends-added');
// click the friend row -> message prompt (CS2 5009 path), type, send
await pa.mouse.click(695, 374); await pa.waitForTimeout(900); await shot(pa, 'ui-pm-prompt');
await pa.keyboard.type('hi from the box'); await pa.waitForTimeout(300); await shot(pa, 'ui-pm-typing');
await pa.keyboard.press('Enter'); await pa.waitForTimeout(1500);
await pa.mouse.click(60, 622); await pa.waitForTimeout(500); // All tab
await shot(pa, 'ui-pm-a'); await shot(pb, 'ui-pm-b');
// right-click the name in B's chat line -> Add friend / Add ignore entries
await pb.mouse.click(60, 622); await pb.mouse.move(180, 580); await pb.mouse.click(160, 581, { button: 'right' }); await pb.waitForTimeout(600); await shot(pb, 'ui-chat-menu');
console.log(JSON.stringify(await pb.evaluate(() => (window as any).__view.ui.commands.chat.lines.slice(0, 3).map((l: any) => [l.type, l.display, l.text]))));
console.log(JSON.stringify({ errors }));
await b.close();
