/**
 * WebKit: the AudioContext runs after the login click, the title music plays, and in-game audio produces non-silent PCM
 * (peak measured on the PCM handed to WebAudio and on an AnalyserNode tap of the graph).
 * usage: bun tests/audio-flow.ts [baseUrl]
 */
import { openGame, enterWorld, frameOrigin, check, main, launch } from './helpers/login.ts';
await main(async () => {
  const b = await launch();
  const p = await openGame(b);
  const stats = () => p.evaluate(() => (window as any).__audio?.stats());
  const before = await stats(); console.log('before gesture', JSON.stringify(before));
  const o = await frameOrigin(p);
  await p.mouse.click(o.x + o.w / 2, o.y + o.h / 2 + 56);          // first user gesture: username field
  await p.waitForTimeout(6000);
  const title = await stats(); console.log('title music', JSON.stringify(title));
  check('no audio context before the first gesture', before?.context !== 'running');
  check('title music: context running after the first click, music started, non-silent PCM', title?.context === 'running' && title.playing && title.musicStarted >= 1 && title.pcmPeak > 0 && title.analyserPeak > 0, JSON.stringify(title));
  await enterWorld(p, 'audio' + Math.floor(Math.random() * 1e4));
  await p.waitForTimeout(8000);
  const world = await stats(); console.log('in world', JSON.stringify(world));
  check('in world: context running, audio failure empty, frames advancing', world?.context === 'running' && !world.failure && world.frames > title.frames, JSON.stringify(world));
  check('in world: PCM non-silent', world?.pcmPeak > 0, `peak ${world?.pcmPeak}`);
  return b;
}, 150000);
