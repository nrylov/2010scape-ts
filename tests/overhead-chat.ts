/** WebKit check: overhead public chat with colour/effect prefixes over the player's head. usage: bun tests/overhead-chat.ts [baseUrl] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld, check } from './helpers/login.ts';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await enterWorld(p, 'chat' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(4000);
await p.evaluate(() => { (window as any).__c61 = 0; (window as any).__session.onPacket((op: number) => { if (op === 61) (window as any).__c61++; }); });   // PublicChat packets (overhead text is drawn from them)
const head = () => p.evaluate(() => { const v = (window as any).__view, sc = v.scene, r = v.sceneCanvas.getBoundingClientRect(), h = { x: 0, y: 0, top: 0 }; sc.actors.headOf('self', h); const s = sc.tileToScreen(h.x, h.y, h.top); return s && { x: r.left + s.x, y: r.top + s.y, top: h.top }; });
let nSaid = 0;
const say = async (text: string, name: string, wait = 1300) => {
  await p.keyboard.press('Enter'); await p.keyboard.type(text); await p.keyboard.press('Enter'); await p.waitForTimeout(wait);
  const h = (await head())!;
  await p.screenshot({ path: `local/overhead-${name}.png`, clip: { x: Math.max(0, h.x - 120), y: Math.max(0, h.y - 70), width: 240, height: 130 } });
  console.log(name, JSON.stringify(h));
  check(`overhead ${name}: head anchor resolved and server echoed the line (PublicChat packet 61)`, !!h && (await p.evaluate(() => (window as any).__c61 as number)) > nSaid++, JSON.stringify(h));
};
await say('hello plain', 'plain');
await say('red:red text', 'red');
await say('wave:wave hello', 'wave');
await say('flash1:flash', 'flash1');
await say('shake:shake x', 'shake', 1000);
await say('wave2:wave two', 'wave2');
await say('glow2:glowing', 'glow2');
await say('scroll:scrolling text here', 'scroll', 1500);
await say('slide:slide in', 'slide', 1000);
await p.screenshot({ path: 'local/overhead-full.png' });
check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
await b.close();
