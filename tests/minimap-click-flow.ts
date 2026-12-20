/** WebKit: real mouse click on the minimap -> outgoing MinimapWalk packet (opcode 45) vs the original formula, at several yaws. usage: bun tests/minimap-click-flow.ts [baseUrl] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1&quality=high'); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForTimeout(6000);
await p.mouse.click(512, 308); await p.keyboard.type('mmc' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 401); await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 }); await p.waitForTimeout(6000);
await p.evaluate(() => { const s = (window as any).__view.session, o = s.send.bind(s); (window as any).__sent = []; s.send = (op: number, body: Uint8Array = new Uint8Array(0)) => { if (op === 45 || op === 39) (window as any).__sent.push([op, Array.from(body)]); return o(op, body); }; });
// minimap widget rect from the painter hit list
const rect = await p.evaluate(() => { const h = (window as any).__view.ui.painter.hits.find((q: any) => q.widget.contentType === 1338); return h && { x: h.x, y: h.y, w: h.w, h: h.h }; });
console.log('minimap rect', JSON.stringify(rect));
const frame = await p.evaluate(() => { const c = (window as any).__view.ui.canvas as HTMLCanvasElement, r = c.getBoundingClientRect(); return { x: r.left, y: r.top, sx: r.width / c.width, sy: r.height / c.height }; });
let fail = 0;
for (const yawKey of [0, 1, 2]) {
  if (yawKey) { await p.keyboard.down('ArrowLeft'); await p.waitForTimeout(500 * yawKey); await p.keyboard.up('ArrowLeft'); await p.waitForTimeout(400); }
  const off: [number, number][] = [[20, -12], [-30, 25]];
  for (const [dx, dy] of off) {
    await p.evaluate(() => { (window as any).__sent.length = 0; });
    const snap = await p.evaluate(() => (window as any).__view.minimapSnapshot());
    const lx = Math.trunc(rect.w / 2) + dx, ly = Math.trunc(rect.h / 2) + dy;
    await p.mouse.click(frame.x + (rect.x + lx + 0.5) * frame.sx, frame.y + (rect.y + ly + 0.5) * frame.sy);
    await p.waitForTimeout(300);
    const sent = await p.evaluate(() => (window as any).__sent);
    const exp = await p.evaluate(async ([lx, ly, w, h, yaw, wx, wy]) => { const m = await import('/src/ui/minimapClick.ts'); return m.minimapClickTile({ lx, ly, width: w, height: h, yaw, fineX: Math.floor(wx * 512), fineY: Math.floor(wy * 512) }); }, [lx, ly, rect.w, rect.h, snap.yaw, snap.worldX, snap.worldY]).catch(() => null);
    const pk = sent.find((s: any) => s[0] === 45);
    const got = pk && { x: ((pk[1][1] << 8) | ((pk[1][2] - 128) & 255)) , y: (pk[1][3] << 8) | pk[1][4] };
    console.log(`yaw=${snap.yaw.toFixed(0)} off=(${dx},${dy}) packet45=${!!pk} len=${pk?.[1].length} got=${JSON.stringify(got)} expect=${JSON.stringify(exp)} flag=${JSON.stringify(await p.evaluate(() => (window as any).__view.flag))}`);
    if (!pk || pk[1].length !== 18) fail++;
  }
}
await b.close(); process.exit(fail ? 1 : 0);
