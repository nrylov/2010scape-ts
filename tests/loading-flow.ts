/**
 * Boot loading flow (WebKit, fresh profile): the original 623 loading sequence before the login screen, and no pop-in after it.
 *   - stages appear in the original order (Checking for updates -> Fetching Updates), percent never decreases;
 *   - the login screen is revealed only once (overlay gone) and, with "Animated background" on, the 3D title scene is already shown;
 *   - for 5 s after the reveal (100 ms samples) nothing loads into view: no new squares/levels, atlas layers, actor models, no
 *     static-picture/scene cross-fade, no change of the 2D login panel besides its own animation.
 * usage: bun tests/loading-flow.ts [url] [--static] [--fault] [--runs=N] [--shots]   (prints the measurements as JSON too)
 */
import { launch, check, main, BASE } from './helpers/login.ts';

const flags = new Set(process.argv.slice(2).filter(a => a.startsWith('--')));
const runs = Number([...flags].find(f => f.startsWith('--runs='))?.slice(7) ?? 1);
const staticBg = flags.has('--static'), fault = flags.has('--fault'), shots = flags.has('--shots');
const url = BASE + (fault ? '?titlefault=1' : '');

main(async () => {
  const b = await launch();
  for (let run = 0; run < runs; run++) {
    const ctx = await b.newContext({ viewport: { width: 1024, height: 768 } });
    await ctx.addInitScript((s: boolean) => {
      try { localStorage.setItem('rs623-login-static-bg', s ? '1' : '0'); } catch { /* */ }
      const w = window as any, R: any = w.__loadRec = { stages: [] as { t: number; text: string; percent: number }[], reveal: -1, samples: [] as any[] };
      const sig = () => {
        const l = w.__login, sc = w.__titleScene, ov = w.__loading;
        const ui = l?.ui?.canvas as HTMLCanvasElement | undefined;
        let uiHash = 0;
        if (ui && ui.width > 0) { try { const c = (R.c ??= document.createElement('canvas')); c.width = 96; c.height = 64; const g = c.getContext('2d', { willReadFrequently: true })!; g.clearRect(0, 0, 96, 64); g.drawImage(ui, 0, 0, 96, 64); const d = g.getImageData(0, 0, 96, 64).data; for (let i = 0; i < d.length; i += 4) uiHash = (uiHash * 31 + (d[i] >> 3) + (d[i + 1] >> 3) * 7 + (d[i + 2] >> 3) * 13 + (d[i + 3] >> 4) * 17) | 0; } catch { uiHash = -1; } }
        const m = sc?.renderer?.memory?.();
        const actors = sc?.renderer?.actors?.entries as Map<unknown, any> | undefined;
        const cs = sc?.canvas ? getComputedStyle(sc.canvas) : undefined;
        const bd = l?.backdropInfo?.();
        return {
          overlay: !!ov?.visible, uiOpacity: ui ? getComputedStyle(ui).opacity : '0', uiHash,
          squares: m?.squares ?? 0, batches: m?.batches ?? 0, atlas: m?.atlasLayers ?? 0,
          actors: actors ? [...actors.values()].filter(e => e.ready).length : 0, actorsPending: actors ? [...actors.values()].filter(e => !e.ready && !e.failed).length : 0,
          scene: !cs || cs.display === 'none' || cs.visibility === 'hidden' ? '0' : cs.opacity, backdrop: bd ? `${bd.drawn ? 1 : 0}:${bd.transparency}` : '-',
        };
      };
      const t0 = performance.now();
      const poll = () => {
        const t = Math.round(performance.now() - t0), ov = w.__loading;
        if (ov?.visible) { const last = R.stages[R.stages.length - 1]; if (!last || last.text !== ov.text || last.percent !== ov.percent) R.stages.push({ t, text: ov.text, percent: ov.percent }); }
        if (R.reveal < 0) {
          const ui = w.__login?.ui?.canvas as HTMLCanvasElement | undefined;
          // revealed: login panel painted and visible, no loading overlay in front (the old boot had no overlay at all)
          if (ui && !ov?.visible && parseFloat(getComputedStyle(ui).opacity) > 0.02 && w.__login.ui.runtime?.state?.all?.().length && sig().uiHash !== 0) { R.reveal = t; R.next = t; }
        } else if (t >= R.next && R.samples.length < 51) { R.samples.push({ t: t - R.reveal, ...sig() }); R.next += 100; }
        if (R.samples.length < 51) requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    }, staticBg);
    const p = await ctx.newPage();
    const errs: string[] = [];
    p.on('pageerror', e => errs.push(String(e)));
    p.on('console', m => { if (m.type() === 'error' && !(fault && /titlefault/.test(m.text()))) errs.push(m.text()); });
    p.goto(url).catch(() => {});
    if (shots) for (const t of [300, 1000, 2000, 3000, 5000]) { await p.waitForTimeout(t === 300 ? 300 : t - [300, 1000, 2000, 3000, 5000][[300, 1000, 2000, 3000, 5000].indexOf(t) - 1]); await p.screenshot({ path: `local/shots/loading-ours-${t}.png` }).catch(() => {}); }
    await p.waitForFunction(() => (window as any).__loadRec?.samples?.length >= 51, null, { timeout: 90000, polling: 250 });
    if (shots) await p.screenshot({ path: 'local/shots/loading-ours-after.png' }).catch(() => {});
    const R = await p.evaluate(() => (window as any).__loadRec);
    // ---- analysis ----
    const keys = ['overlay', 'uiOpacity', 'squares', 'batches', 'atlas', 'actors', 'actorsPending', 'scene', 'backdrop', 'uiHash'] as const;
    const changes: Record<string, number> = {}, events: string[] = [];
    for (let i = 1; i < R.samples.length; i++) for (const k of keys) {
      const a = R.samples[i - 1][k], c = R.samples[i][k];
      if (a !== c) { changes[k] = (changes[k] ?? 0) + 1; if (events.length < 25) events.push(`${R.samples[i].t}ms ${k} ${a}->${c}`); }
    }
    const loadChanges = keys.filter(k => k !== 'uiHash').reduce((n, k) => n + (changes[k] ?? 0), 0);
    const first = R.samples[0] ?? {};
    console.log(JSON.stringify({ run, revealMs: R.reveal, stages: R.stages.length, firstSample: first, changes, events: events.slice(0, 12) }));
    if (R.stages.length) {
      const seq = R.stages.map((s: any) => s.text.replace(/ - \d+%.*$/, ''));
      const phases = seq.filter((s: string, i: number) => i === 0 || s !== seq[i - 1]);
      console.log('stage sequence:', phases.join(' | '), `(${R.stages.length} updates, first ${R.stages[0].t}ms, last ${R.stages[R.stages.length - 1].t}ms "${R.stages[R.stages.length - 1].text}")`);
      const order = ['Checking for updates', 'Fetching Updates'];
      const idx = phases.map((s: string) => order.indexOf(s));
      check(`run${run} stages in original order`, idx.every((v: number, i: number) => v >= 0 && (i === 0 || v >= idx[i - 1])) && phases[0] === order[0], phases.join(' > '));
      let mono = true; for (let i = 1; i < R.stages.length; i++) if (R.stages[i].percent < R.stages[i - 1].percent && !(R.stages[i].text.startsWith('Fetching') && R.stages[i - 1].text.startsWith('Checking'))) mono = false;
      check(`run${run} percent monotonic within each phase`, mono);
    } else check(`run${run} loading stages shown`, false, 'no loading overlay seen');
    check(`run${run} login revealed`, R.reveal > 0, `${R.reveal} ms`);
    check(`run${run} overlay gone after reveal`, R.samples.every((s: any) => !s.overlay));
    if (!staticBg && !fault) check(`run${run} title scene shown at reveal`, Number(first.scene) > 0.99 && first.squares > 0 && first.backdrop.startsWith('0'), `scene ${first.scene} squares ${first.squares} backdrop ${first.backdrop}`);
    else check(`run${run} static picture at reveal`, first.backdrop?.startsWith('1') && Number(first.scene) === 0, `scene ${first.scene} backdrop ${first.backdrop}`);
    check(`run${run} no pop-in for 5 s after reveal`, loadChanges === 0, JSON.stringify(changes));
    check(`run${run} no page errors`, errs.length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  }
  return b;
}, 100000 * runs + 30000);
