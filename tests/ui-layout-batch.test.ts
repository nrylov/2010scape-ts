/** Interface layout is batched over queued server events (src/ui/runtime.ts relayout) and never left stale once the queue drains. */
import { expect, test } from 'bun:test';
import { NativeInterfaces } from '../src/ui/runtime';
import { applyExtraUiPacket } from '../src/ui/packetExtras';
import { InterfaceState } from '../src/ui/state';
import { createWidgetDefinition } from '../src/ui/widget';
import { Writer } from '../src/ui/binary';
import { ServerOp } from '../src/ui/protocol';

const GROUP = 900, ID = GROUP << 16;
function setup() {
  const state = new InterfaceState({ group: async () => new Map([[0, { ...createWidgetDefinition(ID, 0), rawWidth: 100, rawHeight: 100 }]]) });
  const ui = new NativeInterfaces({ files: async () => new Map<number, Uint8Array>() }, { game: {} as never, female: () => false });
  Object.assign(ui, { state });
  return { ui, state };
}
const position = (x: number, y: number) => Uint8Array.from(new Writer().add16(x).u16(1).inverse32(ID).le16(y).finish());

test('a burst of queued packets is laid out once, and the drained queue leaves a clean layout', async () => {
  const { ui, state } = setup();
  await state.load(GROUP);
  let passes = 0;
  state.setPresentation({ adjust: () => { passes++; }, hidden: () => false });
  passes = 0;
  const burst = [1, 2, 3, 4, 5].map(n => ui.packet(ServerOp.IfSetPosition, position(n * 10, n)));
  await Promise.all(burst);
  await ui.idle();
  expect(passes).toBe(1);
  expect(state.peek(ID)!.layout).toMatchObject({ x: 50, y: 5 });
  await ui.packet(ServerOp.IfSetPosition, position(7, 8)); // a lone packet is laid out before its promise resolves
  expect(state.peek(ID)!.layout).toMatchObject({ x: 7, y: 8 });
  expect(passes).toBe(2);
});

test('a scroll packet clamps against the pending layout, not the previous one', async () => {
  const { state } = setup();
  await state.load(GROUP);
  const widget = state.peek(ID)!;
  Object.assign(widget, { scrollHeight: 300, rawHeight: 250 });
  state.deferLayout();
  const scroll = Uint8Array.from(new Writer().addLe16(200).inverse32(ID).addLe16(1).finish()); // IF_SETSCROLLPOS (3)
  await applyExtraUiPacket({ state, closeGroup: async () => {}, counter: () => {}, eventParams: new Map() }, 3, scroll);
  expect(widget.scrollY).toBe(50);
});
