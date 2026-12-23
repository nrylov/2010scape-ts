/**
 * WebKit: ambient sounds are produced near known sources and only there. With music and effects muted every non-zero sample is ambience:
 * a Varrock fountain (loc 24265, loop 2151), a random-only bird emitter, an NPC (Trogs 8202), distance, area volume 0, a hidden page, logout.
 * usage: bun tests/ambient-flow.ts [baseUrl] [--mobile]    (needs a scratch server that allows `tele`)
 * --mobile: iPhone emulation with the lean profile; audio has to start from a tap.
 */
import { BASE, openGame, enterWorld, check, main, launch, watch } from './helpers/login.ts';
import type { Browser, Page } from 'playwright-core';
const mobile = process.argv.includes('--mobile');
/** iPhone emulation (lean profile by default), logged in with real taps only: the audio context has to start from a touch. */
async function phone(b: Browser): Promise<Page> {
  const ctx = await b.newContext({ viewport: { width: 440, height: 956 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const p = await ctx.newPage(); watch(p);
  await p.goto(BASE + '?debug&directlogin=1&mobilesafe=62,0,34,0');
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready' && !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 90000 }); await p.waitForTimeout(800);
  const f = await p.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, k: r.width / ui.canvas.width }; });
  check('phone: no audio before the first touch', await p.evaluate(() => (window as any).__audio.output.state) !== 'running');
  await p.touchscreen.tap(f.x, f.y + 56 * f.k); await p.waitForTimeout(500);
  check('phone: the first tap starts the audio context', await p.evaluate(() => (window as any).__audio.output.state) === 'running');
  const key = (await p.locator('[data-hot="keyboard"]').boundingBox())!; await p.touchscreen.tap(key.x + key.width / 2, key.y + key.height / 2); await p.waitForTimeout(300);
  await p.keyboard.type('amb' + Math.floor(Math.random() * 1e5)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.evaluate(() => (window as any).__mobile.keyboard.hide());
  await p.touchscreen.tap(f.x, f.y + 162 * f.k); // lower part of Log In: in portrait the touch hit-slop moves a tap on its upper half to "Stay logged in" (src/mobile/shell.ts snap)
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world' && (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 90000 });
  return p;
}
await main(async () => {
  const b = await launch();
  const p = mobile ? await phone(b) : await openGame(b);
  if (!mobile) await enterWorld(p, 'amb' + Math.floor(Math.random() * 1e5));
  const tele = async (x: number, y: number, plane = 0) => {
    await p.evaluate(c => (window as any).__session.command(c), `tele ${x} ${y} ${plane}`);
    await p.waitForFunction(([x, y]) => { const w = (window as any).__session.world; return w.x === x && w.y === y; }, [x, y], { timeout: 15000 });
    await p.waitForFunction(() => (window as any).__view.gate.mode === 'none' && (window as any).__stream.missingNear() === 0, null, { timeout: 60000 }).catch(() => {});
    await p.waitForTimeout(2500);
  };
  await p.evaluate(() => { const a = (window as any).__audio; a.setMusicVolume(0); a.setEffectsVolume(0); });
  await p.waitForTimeout(500);
  /** Peak of the PCM handed to WebAudio during `ms`, and what plays. */
  const listen = async (ms = 2000) => { await p.evaluate(() => { const a = (window as any).__audio; a.output.peak = 0; a.output.analyserPeak = 0; }); await p.waitForTimeout(ms);
    return p.evaluate(() => { const a = (window as any).__audio, s = a.stats(), playing: string[] = [];
      for (const e of a.ambient.emitters) { if (e.loopStream && !e.loopStream.done) playing.push(`loop ${e.loop}`); if (e.shot && !e.shot.done) playing.push('random'); }
      return { peak: s.pcmPeak, graph: s.analyserPeak, active: s.activeAmbient, started: s.ambientStarted, emitters: s.emitters, context: s.context, failure: s.failure, playing: playing.join(), sampleMB: +(a.bank.soundBytes / 1048576).toFixed(2) }; }); };
  const show = (n: string, r: unknown) => console.log(n, JSON.stringify(r));

  await tele(3209, 3428); const near = await listen(); show('fountain', near);
  check('next to a Varrock fountain: loop 2151 plays and its samples are not zero', near.playing.includes('loop 2151') && near.peak > 0 && near.graph > 0, JSON.stringify(near));
  await p.evaluate(() => (window as any).__audio.setAreaVolume(0)); await p.waitForTimeout(500); const muted = await listen(1000); show('area volume 0', muted);
  check('area sounds volume 0: silent', muted.active === 0 && muted.peak === 0);
  await p.evaluate(() => (window as any).__audio.setAreaVolume(127)); await p.waitForTimeout(500); const back = await listen(1000);
  check('area sounds volume restored: plays again', back.peak > 0 && back.playing.includes('loop 2151'), JSON.stringify(back));

  // the page is hidden: the context is suspended and no PCM is submitted; visible again: it goes on
  const hide = (hidden: boolean) => p.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await hide(true); await p.waitForTimeout(600); const f0 = await p.evaluate(() => (window as any).__audio.output.frames); const away = await listen(1000); const f1 = await p.evaluate(() => (window as any).__audio.output.frames);
  check('hidden page: suspended, nothing submitted', f1 === f0 && away.peak === 0 && away.context === 'suspended', JSON.stringify(away));
  await hide(false); await p.waitForTimeout(800); const again = await listen(1000); check('visible again: plays', again.peak > 0, JSON.stringify(again));

  const sq = await p.evaluate(() => { const a = (window as any).__audio, all = [...a.ambient.emitters] as any[], w = (window as any).__session.world;
    for (let r = 20; r < 60; r++) for (const [x, y] of [[w.x + r, w.y], [w.x - r, w.y], [w.x, w.y + r], [w.x, w.y - r]]) if (all.every(e => Math.max(0, e.x0 - x * 512, x * 512 - e.x1) + Math.max(0, e.y0 - y * 512, y * 512 - e.y1) > e.range + 2048)) return { x, y }; return null; });
  if (sq) { await tele(sq.x, sq.y); const far = await listen(1000); show(`out of range ${sq.x},${sq.y}`, far); check('out of range of every source: silent', far.active === 0 && far.peak === 0, JSON.stringify(far)); }

  await tele(3253, 3421); let r = await listen(500); const s0 = r.started; let loud = 0; for (let i = 0; i < 40 && !(r.started > s0 && loud > 0); i++) { r = await listen(1000); if (r.started > s0) loud = Math.max(loud, r.peak); } show('random', r);
  check('random sounds start by themselves with non-zero samples (loc 17417, no loop)', r.started > s0 && loud > 0, `peak ${loud}`);

  await tele(3104, 3215); show('trogs and scenery', await listen(1000));
  await p.evaluate(() => { const a = (window as any).__audio.ambient; for (const e of [...a.emitters]) if (e.loop !== 5410) a.remove(e); }); await p.waitForTimeout(500); // only the NPC is left
  const npc = await listen(3000); show('npc', npc);
  const trogs = await p.evaluate(() => [...(window as any).__session.world.npcs.values()].filter((n: any) => n.id === 8202).map((n: any) => [n.x, n.y, n.plane]));
  check('NPC sound: Trogs (8202) loop 5410 alone gives non-zero samples', npc.playing.includes('loop 5410') && npc.peak > 0, JSON.stringify({ npc, trogs }));

  await p.evaluate(() => (window as any).__session.button(182, 6));
  await p.waitForFunction(() => (window as any).__login.session.state !== 10, null, { timeout: 20000 }); await p.waitForTimeout(800);
  const out = await listen(500); show('logged out', out); check('logout: every emitter and stream is gone', out.emitters === 0 && out.active === 0, JSON.stringify(out));
  return b;
}, 240000);
