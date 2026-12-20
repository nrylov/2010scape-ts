/** Core flow: login boot -> login -> (lobby) -> world, with and without directlogin. usage: bun tests/core-login.ts [baseUrl] */
import { launch, openGame, enterWorld, main, check, status, loginState, frameOrigin } from './helpers/login.ts';
await main(async () => {
  const b = await launch();
  // 1. direct login (lobby skipped)
  let p = await openGame(b);
  const o = await frameOrigin(p);
  check('login boot: 765x503 frame top-aligned', o.y === 0 && Math.round(o.w) === 765 && Math.round(o.h) === 503, JSON.stringify(o));
  check('login boot: title state 3 + panel settled', (await loginState(p)) === 3);
  await p.screenshot({ path: 'local/core-login-title.png' });
  await enterWorld(p);
  check('directlogin: in world (state 10, scene drawing)', (await status(p)) === 'in world' && (await loginState(p)) === 10);
  await p.close();
  // 2. real lobby flow
  p = await openGame(b, { query: '' });
  await enterWorld(p);
  check('lobby: in world after Click here to play', (await status(p)) === 'in world' && (await loginState(p)) === 10);
  return b;
}, 200000);
