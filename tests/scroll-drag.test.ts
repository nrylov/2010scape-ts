/** Dragging scrollbar thumbs (ae.a / rm.a): the drag rules on synthetic widgets, then the real cache's scrollbar scripts (31 / 34 / 35). */
import { afterAll, describe, expect, test } from 'bun:test';
import { openCache } from './audio-cache.ts';
import { NativeInterfaces } from '../src/ui/runtime.ts';
import { HostCommands } from '../src/ui/hostCommands.ts';
import { Rs623Input, type InputHost } from '../src/ui/input.ts';
import { Rs623Menu } from '../src/ui/menu.ts';
import { drawOrder, type WidgetInstance } from '../src/ui/state.ts';
import { createWidgetDefinition } from '../src/ui/widget.ts';
import type { PaintHit } from '../src/ui/painter.ts';
import type { InterfaceGameQueries } from '../src/ui/queries.ts';

const hit = (widget: unknown, x: number, y: number, w: number, h: number) => ({ widget: widget as WidgetInstance, x, y, w, h, clip: [x, y, x + w, y + h] }) as PaintHit;
function widget(p: Record<string, unknown>) {
  return { ...createWidgetDefinition(0x00950001, 5), childIndex: -1, children: [], listeners: new Map(), dragParent: null, scrollX: 0, scrollY: 0, alive: true, ...p } as any;
}
function setup(hits: PaintHit[]) {
  const fired: { command: number; y?: number }[] = [];
  const host = {
    runtime: { settings: () => 0, event: async (_w: unknown, command: number, ctx: { mouseY?: number }) => { fired.push({ command, y: ctx.mouseY }); } },
    out: {}, menu: new Rs623Menu(), hits: () => hits, invalidate() {}, frameSize: () => ({ width: 765, height: 503 }),
  } as unknown as InputHost;
  return { input: new Rs623Input(host), fired };
}
/** A 16x100 track at (500, 200) with a 16x20 thumb at its top, as CS2 31 builds it (no server drag depth). */
function bar() {
  const track = widget({ childIndex: 0 });
  const thumb = widget({ childIndex: 1, dragParent: track, listeners: new Map([[1405, [35]], [1410, [35]]]) });
  return { track, thumb, hits: [hit(track, 500, 200, 16, 100), hit(thumb, 500, 200, 16, 20)] };
}

describe('script-made draggables', () => {
  test('onDrag receives the thumb position inside its track, clamped, and follows outside the track', () => {
    const { thumb, hits } = bar(), { input, fired } = setup(hits);
    input.pointer.down = true; input.move(508, 205);
    expect(input.beginPress(508, 205)).toBe(thumb);
    input.step(); expect(fired).toEqual([]); // not moved yet
    input.move(700, 245); input.step();
    expect(fired).toEqual([{ command: 1405, y: 40 }]);
    input.move(508, 900); input.step();
    expect(fired.at(-1)).toEqual({ command: 1405, y: 80 });
    input.leave(); input.step(); // leaving the stage keeps the drag
    expect(input.drag?.active).toBe(true);
    input.release(508, 0); expect(input.endPress(508, 0)).toBe(true);
    expect(fired.at(-1)).toEqual({ command: 1410, y: 80 });
    expect(input.drag).toBeNull();
  });
  test('a flick released before the next cycle still drags; a release no event reported ends the drag', () => {
    const { hits } = bar(), a = setup(hits);
    a.input.pointer.down = true; a.input.beginPress(508, 205); a.input.release(508, 235); a.input.endPress(508, 235);
    expect(a.fired).toEqual([{ command: 1405, y: 30 }, { command: 1410, y: 30 }]);
    const b = setup(hits);
    b.input.pointer.down = true; b.input.move(508, 205); b.input.beginPress(508, 205); b.input.pointer.down = false; b.input.step();
    expect(b.input.drag).toBeNull();
  });
  test('the track area counts as a drag surface for touch', () => {
    const { hits } = bar(), { input } = setup(hits);
    expect(input.overScriptDragArea(508, 290)).toBe(true);
    expect(input.overScriptDragArea(400, 290)).toBe(false);
  });
});

const cache = await openCache(); const cached = cache ? test : test.skip; afterAll(() => cache?.close());

/** Screen boxes of every visible component, in paint order (what Painter.hits holds, without a canvas). */
function layoutHits(ui: NativeInterfaces): PaintHit[] {
  const out: PaintHit[] = [], all = ui.state.all();
  const walk = (w: WidgetInstance, ox: number, oy: number, clip: number[]) => {
    if (w.hidden) return;
    const x = ox + w.layout.x, y = oy + w.layout.y;
    const c: [number, number, number, number] = [Math.max(clip[0], x), Math.max(clip[1], y), Math.min(clip[2], x + w.layout.width), Math.min(clip[3], y + w.layout.height)];
    if (c[2] > c[0] && c[3] > c[1]) out.push({ widget: w, x, y, w: w.layout.width, h: w.layout.height, clip: c });
    const statics = w.childIndex >= 0 ? [] : all.filter(o => o.parent === w.id && o.childIndex < 0).sort((a, b) => drawOrder(a) - drawOrder(b));
    for (const child of [...statics, ...w.children]) if (child) walk(child, x - w.scrollX, y - w.scrollY, w.type === 0 ? c : clip);
  };
  for (const root of all.filter(w => w.parent === -1 && w.childIndex < 0)) walk(root, 0, 0, [0, 0, 765, 503]);
  return out;
}

describe('cache scrollbars', () => {
  // quest list, a text scroll, a dialogue list (the chat and friends bars need their real frame: tools covered in the browser)
  for (const group of [190, 275, 187]) {
    cached(`interface ${group}: dragging the thumb and clicking the track scroll the content`, async () => {
      const game = { cycle: () => 0, level: () => 50, baseLevel: () => 50, experience: () => 0, members: () => true, inventory: () => [],
        position: () => ({ x: 3200, y: 3200, plane: 0 }), rights: () => 0, worldId: () => 1, runEnergy: () => 100, weight: () => 0,
        displayMode: () => 1, restrictedApplet: () => false, worldFlags: () => 0, accountCredit: () => 0, messageType: () => 0 } as InterfaceGameQueries;
      const errors: unknown[] = [];
      let commands: HostCommands;
      const ui: NativeInterfaces = new NativeInterfaces(cache!, { game, female: () => false, extended: (o, s, st) => commands.execute(o, s, st), onError: e => errors.push(e) });
      commands = new HostCommands(cache!, () => ui);
      await ui.openTopInline(group); await ui.tick();
      const input = new Rs623Input({ runtime: ui, out: {} as never, menu: new Rs623Menu(), hits: () => layoutHits(ui), invalidate() {}, frameSize: () => ({ width: 765, height: 503 }) });
      // every scrollbar thumb (dynamic child 1 dragged inside child 0), tested on the first one that is on screen
      const thumb = layoutHits(ui).find(h => h.widget.dragParent && h.widget.listeners.get(1405)?.[0] === 35)!;
      expect(thumb).toBeDefined();
      const bar = ui.state.peek(thumb.widget.id)!, target = ui.state.peek(Number(thumb.widget.listeners.get(1405)![2]))!;
      const track = () => layoutHits(ui).find(h => h.widget === bar.children[0])!;
      const cycle = async (n = 3) => { for (let i = 0; i < n; i++) { input.step(); await ui.idle(); ui.state.relayout(); } };
      const x = thumb.x + 8, y = thumb.y + (thumb.h >> 1), top = target.scrollY;
      // start from the top of the content, then drag to the bottom
      const drag = async (from: number, to: number) => {
        input.move(x, from); input.press(x, from); input.beginPress(x, from); await cycle(1);
        input.move(x, to); await cycle(); input.release(x, to); input.endPress(x, to); await cycle(1);
      };
      const max = target.scrollHeight - target.layout.height;
      expect(max).toBeGreaterThan(0);
      const thumbNow = () => layoutHits(ui).find(h => h.widget === thumb.widget)!;
      await drag(y, 2000);
      expect(target.scrollY).toBe(max);
      expect(thumbNow().y + thumbNow().h).toBe(track().y + track().h);
      await drag(thumbNow().y + (thumbNow().h >> 1), -500);
      expect(target.scrollY).toBe(0);
      expect(top).toBeGreaterThanOrEqual(0);
      // press on the track below the thumb: CS2 34 picks the thumb up there (cc_dragpickup)
      const t = track(), below = t.y + t.h - 2;
      input.move(x, below); input.press(x, below); expect(input.beginPress(x, below)).toBeNull(); await cycle();
      expect(target.scrollY).toBeGreaterThan(0);
      input.release(x, below); input.endPress(x, below); await cycle(1);
      expect(errors).toEqual([]);
      ui.close();
    }, 120_000);
  }
});
