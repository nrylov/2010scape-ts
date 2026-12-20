/** W11: a refused type-18 reconnect (server lost the session: response 13) ends on the login screen with the error. usage: bun tests/lobby-reconnect-fail.ts [baseUrl] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const base = process.argv[2] ?? 'http://127.0.0.1:59331/';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
await p.addInitScript(() => {
  const Real = window.WebSocket;
  window.WebSocket = class extends Real {
    send(data: any) {
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      if (bytes[0] === 18 && bytes.length > 100) { (window as any).__refused = ((window as any).__refused ?? 0) + 1; setTimeout(() => { (this as any).onmessage?.({ data: Uint8Array.of(13).buffer }); (this as any).close(); }, 50); return; }
      super.send(data);
    }
  } as any;
});
await p.goto(base + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(1500);
await p.evaluate(() => { const s = (window as any).__login.session; (window as any).__codes = []; const f = s.receiveResponse.bind(s); s.receiveResponse = (c: number, e?: number) => { (window as any).__codes.push(c); f(c, e); }; });
await p.mouse.click(512, 438); await p.keyboard.type('rcf' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(3000);
await p.evaluate(() => (window as any).__session.transport.socket.close());
await p.waitForFunction(() => (window as any).__login.session.state === 3, null, { timeout: 20000 });
await p.waitForTimeout(3000);
await p.screenshot({ path: 'local/lobby-reconnect-refused.png' });
const r = await p.evaluate(() => ({ codes: (window as any).__codes, refused: (window as any).__refused, overlay: (window as any).__flow.overlay.visible, active: !!(window as any).__flow.active() }));
const ok = r.refused === 1 && r.codes.includes(13) && !r.overlay && !r.active;
console.log(ok ? 'PASS' : 'FAIL', 'refused reconnect -> login screen with response 13', JSON.stringify(r));
await b.close();
