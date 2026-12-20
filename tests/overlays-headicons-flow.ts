/** WebKit check: prayer/skull head icons on self, NPC head icon, bars, splat variants, overhead effects (synthetic state through the real render path). usage: bun tests/overlays-headicons-flow.ts [baseUrl] */
import { launch, openGame, enterWorld } from './helpers/login.ts';
const b = await launch();
const errors: string[] = [];
const p = await openGame(b, { query: '&directlogin=1' });
await enterWorld(p);
const shot = async (name: string) => {
  const c = await p.evaluate(() => { const v = (window as any).__view, h = { x: 0, y: 0, top: 0 }; v.scene.actors.headOf('self', h); const s = v.scene.tileToScreen(h.x, h.y, h.top), r = v.sceneCanvas.getBoundingClientRect(); return { x: r.left + s!.x, y: r.top + s!.y }; });
  await p.screenshot({ path: `local/overlays-${name}.png`, clip: { x: Math.max(0, c.x - 100), y: Math.max(0, c.y - 150), width: 200, height: 200 } });
};
const setApp = (skull: number, prayer: number) => p.evaluate(([s, pr]) => { const w = (window as any).__session.world; w.appearance[2] = s & 255; w.appearance[3] = pr & 255; }, [skull, prayer]);
for (const [name, sk, pr] of [['none', -1, -1], ['skull', 0, -1], ['skull-high', 1, -1], ['melee', -1, 0], ['missiles', -1, 1], ['magic', -1, 2], ['retribution', -1, 3], ['redemption', -1, 4], ['smite', -1, 5], ['skull+smite', 0, 5]] as [string, number, number][]) { await setApp(sk, pr); await p.waitForTimeout(250); await shot('icon-' + name); }
await setApp(0, 0);
await p.evaluate(() => { const v = (window as any).__view; v.hitsplats.add('self', false, { damage: 5, type: 1, ratio: 150 }); });
await p.waitForTimeout(250); await shot('icon-with-bar');
for (let t = 0; t < 8; t++) { await p.evaluate(t => (window as any).__view.hitsplats.add('self', false, { damage: t + 1, type: t, ratio: 200 }), t); await p.waitForTimeout(100); }
await p.waitForTimeout(200); await shot('splat-types');
// four simultaneous splats (slots 0..3) with a health bar, then a timer bar and a player hint icon in the stack
await p.evaluate(() => { const v = (window as any).__view; v.hitsplats.clear(); for (let k = 0; k < 4; k++) v.hitsplats.add('self', false, { damage: 11 * (k + 1), type: k === 3 ? 3 : 1, ratio: 90 }); });
await p.waitForTimeout(150); await shot('four-slot');
await p.evaluate(() => { const v = (window as any).__view; v.hitsplats.addTimer('self', { total: 200, alt: false, delay: 0, step: 10 }, false); });
await p.waitForTimeout(1500); await shot('timer-bar');
await p.evaluate(() => { const w = (window as any).__session.world; w.hints.set(0, { type: 10, sprite: 0, entity: w.index, model: -1 }); });
await p.waitForTimeout(300); await shot('hint-in-stack');
await p.evaluate(() => (window as any).__session.world.hints.clear());
for (const e of [0, 1, 2, 3, 4, 5]) { await p.evaluate(e => (window as any).__view.overhead.say('self', 'Hello effect ' + e, (1 << 8) | e), e); await p.waitForTimeout(500); await shot('chat-effect' + e); }
console.log(JSON.stringify({ errors })); await b.close();
