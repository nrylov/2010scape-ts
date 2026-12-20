/** Interface parity audit harness: drives the ORIGINAL 623 client (ref, :59340) and ours (:59331) through the same console-prepared
 *  states at 1024x768 resizable and captures full-page PNGs. See docs/parity/INTERFACES-AUDIT.md. */
import { webkit, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { homedir } from 'node:os';
import { existsSync, mkdirSync } from 'node:fs';

export const W = 1024, H = 768, CX = W / 2, CY = H / 2;
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
export const REF_URL = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
export const OURS_URL = process.env.OURS_URL ?? 'http://127.0.0.1:59331/?debug&mode=resizable';
const REF_STATE = 'local/audit/ref-state.json';
export type Kind = 'ref' | 'ours';
export interface Client { kind: Kind; page: Page; b: Browser; cmd(c: string, wait?: number): Promise<void>; shot(name: string): Promise<string>; close(): Promise<void>; }

export async function openClient(kind: Kind, user: string): Promise<Client> {
  const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
  const ctx: BrowserContext = await b.newContext({ viewport: { width: W, height: H }, ...(kind === 'ref' && existsSync(REF_STATE) ? { storageState: REF_STATE } : {}) });
  const p = await ctx.newPage();
  if (process.env.BEFORE) await p.addInitScript('window.__before=1');
  p.on('pageerror', e => console.log(kind, 'pageerror', String(e).slice(0, 160)));
  const out = `local/audit/${kind}`; mkdirSync(out, { recursive: true });
  if (kind === 'ref') {
    await p.goto(REF_URL); await sleep(existsSync(REF_STATE) ? 15000 : 22000);
    if (!existsSync(REF_STATE)) {
      await p.mouse.click(CX, CY + 33); await sleep(3500);             // Auto Setup
      await p.mouse.click(CX - 51, CY + 39); await sleep(10000);       // keep display setting
      await ctx.storageState({ path: REF_STATE });
    }
    await p.mouse.click(CX, CY + 55); await p.keyboard.type(user, { delay: 60 });
    await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 60 }); await sleep(300);
    await p.keyboard.press('Enter'); await sleep(9000);
    await p.mouse.click(CX - 60, CY + 210); await sleep(9000);        // Click Here To Play
  } else {
    await p.goto(OURS_URL); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 60000 }); await sleep(1500);
    await p.mouse.click(CX, CY + 56); await p.keyboard.type(user); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
    await p.mouse.click(CX, CY + 149);
    for (let i = 0; i < 60; i++) { // lobby (state 7) -> play
      const st = await p.evaluate(() => ({ s: document.getElementById('status')!.textContent, l: (window as any).__login?.session?.state }));
      if (st.s === 'in world') break; if (st.l === 7) { await sleep(1500); await p.mouse.click(CX - 60, CY + 210); } await sleep(1000);
    }
    await sleep(5000);
  }
  const c: Client = {
    kind, page: p, b,
    async cmd(text, wait = 1200) { await p.keyboard.press('Backquote'); await sleep(250); await p.keyboard.type(text, { delay: 15 }); await p.keyboard.press('Enter'); await sleep(250); await p.keyboard.press('Backquote'); await sleep(wait); },
    async shot(name) { const f = `${out}/${name}.png`; await p.screenshot({ path: f }); return f; },
    async close() { await b.close(); },
  };
  return c;
}
