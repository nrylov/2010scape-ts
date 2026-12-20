/**
 * W11: lobby login refusals through the real title screen. A page-level WebSocket wrapper answers the type-19 login
 * with a scripted response (the scratch server only produces 3, so the others are injected after the real handshake).
 * usage: bun tests/lobby-errors.ts [baseUrl]   (shots: local/lobby-err-<code>.png)
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const base = process.argv[2] ?? 'http://127.0.0.1:59331/';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const cases: Array<{ code: number; extra?: number; text: RegExp }> = [
  { code: 4, text: /disabled/i }, { code: 5, text: /not logged out/i }, { code: 6, text: /updated/i }, { code: 7, text: /full/i },
  { code: 8, text: /offline/i }, { code: 9, text: /login limit/i }, { code: 10, text: /session/i }, { code: 13, text: /could not complete/i },
  { code: 14, text: /being updated/i }, { code: 16, text: /too many incorrect/i }, { code: 21, extra: 2, text: /./ }, { code: -5, text: /./ },
];
const results: string[] = [];
for (const c of cases) {
  const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
  await p.addInitScript(([code, extra]) => {
    const Real = window.WebSocket;
    (window as any).__injected = 0;
    window.WebSocket = class extends Real {
      private lobby = false;
      constructor(url: string | URL, protocols?: string | string[]) { super(url, protocols); }
      send(data: any) {
        const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
        if (bytes[0] === 19 && bytes.length > 100 && (window as any).__inject) {
          (window as any).__injected++;
          const body = code === -5 ? null : code === 21 || code === 29 ? Uint8Array.of(code, extra) : Uint8Array.of(code);
          setTimeout(() => { if (body) (this as any).onmessage?.({ data: body.buffer }); (this as any).close(); }, 50);
          return;
        }
        super.send(data);
      }
    } as any;
  }, [c.code, c.extra ?? 0]);
  await p.goto(base + '?debug');
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
  await p.waitForTimeout(1500);
  await p.evaluate(() => { (window as any).__inject = true; const s = (window as any).__login.session; (window as any).__codes = []; const f = s.receiveResponse.bind(s); s.receiveResponse = (c: number, e?: number) => { (window as any).__codes.push(c); f(c, e); }; });
  await p.mouse.click(512, 438); await p.keyboard.type('errtest'); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.mouse.click(512, 533);
  await p.waitForTimeout(3500);
  await p.screenshot({ path: `local/lobby-err-${c.code}.png` });
  const info = await p.evaluate(() => ({ codes: (window as any).__codes as number[], state: (window as any).__login.session.state as number, retry: (window as any).__login.session.retrySeconds as number, injected: (window as any).__injected as number }));
  const ok = info.injected === 1 && info.codes.includes(c.code) && info.state === 3;
  results.push(`${ok ? 'PASS' : 'FAIL'} code ${c.code} ${JSON.stringify(info)}`);
  await p.close();
}
console.log(results.join('\n'));
await b.close();
