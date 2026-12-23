/**
 * WebKit flow: NPCs whose current form is invisible (multi-form -> none) leave no trace: The Blood Pact in the Lumbridge graveyard, varbit 7238,
 * spawns 9633 (Xenia: 0 -> 11476, 1-9 none, 60 -> 9634) and 9632 (Ilona: 55 -> 9631, else none). Checks the model, minimap dot, picking and the
 * overhead text / hint arrow, starts the quest through the dialogue, then steps the varbit with the console (client side only).
 * usage: bun tests/hidden-npc-flow.ts [baseUrl] [tag] -> local/hidden-npc-<tag>-<step>.png    env PLAYERS: the server's save folder
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { check, enterWorld, launch, main, openGame } from './helpers/login.ts';
const dir = process.env.PLAYERS ?? 'local/data/players', tag = process.argv[3] ?? 'run', name = `hid${Date.now() % 1e8}`;
const XENIA = 9633, ILONA = 9632;
await main(async () => {
  const save = JSON.parse(readFileSync(`${dir}/menutgt.json`, 'utf8'));
  writeFileSync(`${dir}/${name}.json`, JSON.stringify({ ...save, name, rights: 2, x: 3246, y: 3195, plane: 0 }));
  const b = await launch(), p = await openGame(b); await enterWorld(p, name); await p.waitForTimeout(4000);
  const cmd = (c: string) => p.evaluate(c => (window as any).__session.command(c), c);
  /** What the client shows for a spawn. */
  const look = (id: number) => p.evaluate(id => {
    const v = (window as any).__view, w = v.session.world, a = v.scene.actors, n: any = [...w.npcs.values()].find((m: any) => m.id === id); if (!n) return null;
    const k = `n${n.index}`, e = a.entries.get(k), dots = () => v.minimapSnapshot().dots.length;
    const all = dots(); w.npcs.delete(n.index); const rest = dots(); w.npcs.set(n.index, n); // its own dot, also when another NPC stands on the same tile
    v.overhead.force(k, 'Hidden?', true); w.hints.set(0, { type: 1, entity: n.index, sprite: 0 });
    return { model: !!e?.ready, dot: all > rest,
      head: a.headOf(k, { x: 0, y: 0, top: 0 }), pick: v.picker.candidates(v.scene, w.plane).some((c: any) => c.hit.kind === 'npc' && c.hit.index === n.index) || (!!e?.ready && !!e.hidden), /* stacked-tile rule: another NPC on the tile is drawn instead */ marker: v.minimapSnapshot().hints.length };
  }, id);
  const arrow = () => p.evaluate(async () => { const v = (window as any).__view; let n = 0; for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 30)); n = Math.max(n, v.hints.shown.length); } v.session.world.hints.clear(); v.overhead.clear(); return n; });
  const step = async (label: string, xenia: boolean, ilona: boolean) => {
    await p.mouse.move(5, 5); await p.waitForTimeout(2500); await p.screenshot({ path: `local/hidden-npc-${tag}-${label}.png` });
    for (const [who, id, want] of [['Xenia', XENIA, xenia], ['Ilona', ILONA, ilona]] as const) {
      const r = await look(id), a = await arrow();
      check(`${label}: ${who} ${want ? 'shown' : 'hidden'}`, !!r && [r.model, r.dot, r.head, r.pick, a > 0].every(x => x === want), JSON.stringify({ ...r, arrow: a }));
      check(`${label}: ${who} minimap hint marker stays`, r?.marker === 1);
    }
  };
  await step('0-before', true, false);
  // start the quest: Talk-to, then the first option of every menu until the varbit moves
  const quest = () => p.evaluate(() => { const v = (window as any).__view; return v.scene.data.varbitValue(7238); });
  const at = () => p.evaluate(id => { const v = (window as any).__view, n: any = [...v.session.world.npcs.values()].find((m: any) => m.id === id), h = { x: 0, y: 0, top: 0 }; v.scene.actors.headOf(`n${n.index}`, h); const s = v.scene.tileToScreen(h.x, h.y, h.top / 2), r = v.sceneCanvas.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }; }, XENIA);
  const q = await at(); await p.mouse.move(q.x, q.y); await p.waitForTimeout(500); await p.mouse.click(q.x, q.y); await p.waitForTimeout(3000);
  for (let i = 0; i < 40 && await quest() === 0; i++) {
    const accept = await p.evaluate(() => { const v = (window as any).__view, h = (v.ui.painter.hits as any[]).find(h => /^(accept|yes)/i.test((h.widget.text ?? '').replace(/<[^>]*>/g, ''))); if (!h) return null; const r = v.ui.canvas.getBoundingClientRect(), s = r.width / v.ui.canvas.clientWidth; return { x: r.left + (h.x + h.w / 2) * s, y: r.top + (h.y + h.h / 2) * s }; });
    if (accept && Number.isFinite(accept.x)) await p.mouse.click(accept.x, accept.y); else await p.keyboard.press(i % 2 ? '1' : 'Space');
    await p.waitForTimeout(900);
    if (process.env.TRACE) await p.screenshot({ path: `local/hidden-npc-${tag}-d${i}.png` });
  }
  check('quest started through the dialogue', await quest() >= 1, String(await quest()));
  for (let i = 0; i < 4; i++) { await p.keyboard.press('Space'); await p.waitForTimeout(900); }
  await step('1-started', false, false);
  await cmd('varbit 7238 55'); await step('2-ilona-freed', true, true);
  await cmd('varbit 7238 60'); await step('3-completed', true, false);
  return b;
}, 240000);
