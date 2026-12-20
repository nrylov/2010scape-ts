/** Login-screen timing probe (ms from navigation): loading screen, first 3D frame, panel visible/interactive. usage: bun tests/login-timing.ts [url] [runs] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const url = process.argv[2] ?? 'http://127.0.0.1:59331/', runs = Number(process.argv[3] ?? 3);
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const rows: Record<string, number | string>[] = [];
for (let i = 0; i < runs; i++) {
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(() => {
    const T: Record<string, number> = ((window as any).__T = {});
    const mark = (k: string) => { if (T[k] === undefined) T[k] = Math.round(performance.now()); };
    const poll = () => {
      const w = window as any;
      const ui = w.__login?.ui?.canvas as HTMLCanvasElement | undefined, sc = w.__titleScene;
      if (w.__login) mark('loginObj');
      if (ui && parseFloat(getComputedStyle(ui).opacity) > 0.02) mark('panelVisible');
      if (w.__flow && w.__login?.ui?.runtime?.state?.all?.().length) mark('panelOpen');
      if (sc?.renderer?.loadedSquares?.().length) mark('sceneFirstSquare');
      if (sc?.ready) mark('sceneReady');
      if (ui && T.panelVisible !== undefined && !T.panelPainted) { try { const c = document.createElement('canvas'); c.width = 64; c.height = 40; const g = c.getContext('2d')!; g.drawImage(ui, 0, 0, 64, 40); const d = g.getImageData(0, 0, 64, 40).data; let a = 0; for (let i = 3; i < d.length; i += 4) a += d[i]; if (a > 0) mark('panelPainted'); } catch {} }
      if (w.__login) { const all = w.__login.ui.runtime.state.all(); const bg = all.flatMap((r: any) => { const o: any[] = []; const walk = (x: any) => { o.push(x); for (const c of x.children) if (c) walk(c); }; walk(r); return o; }).find((x: any) => x.sprite === 1407);
        if (bg) { mark('bgExists'); if (!bg.hidden && bg.transparency < 255) mark('bg2dShown'); } }
      if (sc?.canvas && sc.renderer.loadedSquares().length && parseFloat(getComputedStyle(sc.canvas).opacity) > 0.02) mark('sceneVisible');
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  });
  await p.goto(url, { waitUntil: 'commit' }).catch(() => {});
  await p.waitForTimeout(9000);
  const T = await p.evaluate(() => (window as any).__T);
  // interactive: type a char and see the focused field take it (needs panelOpen)
  rows.push(T); await p.close();
}
console.table(rows);
await b.close();
