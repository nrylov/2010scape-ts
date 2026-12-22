/** WebKit flow: Audio Options (interface 743): music / sound effects / area sound sliders (click the track, the mute and max ends), Mono / Stereo,
 *  persistence across a reload.  usage: BASE=http://127.0.0.1:<port>/ bun tests/settings-audio.ts */
import { launch, desktopWorld, openOptions, click, hits, check, shot, stored } from './helpers/settings.ts';
import { main } from './helpers/login.ts';
import type { Page } from 'playwright-core';

const vols = (p: Page) => p.evaluate(() => { const a = (window as any).__audio; return { ...a.volumes, stereo: a.output.stereo }; });
const SLIDERS = [['music', 30, 28, 29, 255], ['effects', 39, 37, 38, 127], ['area sound', 48, 46, 47, 127]] as const;
const KEY: Record<string, string> = { music: 'music', effects: 'effects', 'area sound': 'area' };
await main(async () => {
  const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1024, height: 768 } });
  const p = await desktopWorld(ctx, '&mode=fixed');
  await openOptions(p); await click(p, 261, 18, 1800);
  await shot(p, 'audio-options');
  for (const [name, track, mute, max, top] of SLIDERS) {
    const t = (await hits(p, 743)).find(h => h.c === track)!;
    await p.mouse.click(t.x + t.w * 0.5, t.y + t.h / 2); await p.waitForTimeout(500);
    const mid = (await vols(p))[KEY[name] as 'music'];
    check(`${name} slider: middle of the track is a mid volume`, mid > 0 && mid < top, String(mid));
    const m = (await hits(p, 743)).find(h => h.c === mute)!; await p.mouse.click(m.x + m.w / 2, m.y + m.h / 2); await p.waitForTimeout(500);
    check(`${name}: the speaker end mutes`, (await vols(p))[KEY[name] as 'music'] === 0, JSON.stringify(await vols(p)));
    const x = (await hits(p, 743)).find(h => h.c === max)!; await p.mouse.click(x.x + x.w / 2, x.y + x.h / 2); await p.waitForTimeout(500);
    check(`${name}: the far end is the maximum`, (await vols(p))[KEY[name] as 'music'] === top, JSON.stringify(await vols(p)));
    await p.mouse.click(t.x + t.w * 0.25, t.y + t.h / 2); await p.waitForTimeout(500);
  }
  const quarter = await vols(p);
  const mono = (await hits(p, 743)).find(h => h.c === 49)!; await p.mouse.click(mono.x + 7, mono.y + 7); await p.waitForTimeout(600);
  check('Mono sends both channels to the mono mix', (await vols(p)).stereo === false);
  await shot(p, 'audio-mono');
  const preStored = await stored(p);
  await p.close();
  const p2 = await desktopWorld(ctx, '&mode=fixed');
  const after = await vols(p2);
  check('reload restores the slider volumes and mono', after.music === quarter.music && after.effects === quarter.effects && after.effects === quarter.effects && after.stereo === false, JSON.stringify({ quarter, after, preStored: preStored?.v }));
  await openOptions(p2); await click(p2, 261, 18, 1800);
  const st = (await hits(p2, 743)).find(h => h.c === 51)!; await p2.mouse.click(st.x + 7, st.y + 7); await p2.waitForTimeout(600);
  check('Stereo restores the stereo mix', (await vols(p2)).stereo === true);
  await b.close();
}, 200000);
