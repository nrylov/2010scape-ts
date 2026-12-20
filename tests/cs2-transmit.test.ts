/** Varc transmit counters and frame settling of the native interface runtime (src/ui/runtime.ts). */
import { describe, expect, test } from 'bun:test';
import { NativeInterfaces } from '../src/ui/runtime';
import { Writer } from '../src/ui/binary';
import { ServerOp } from '../src/ui/protocol';

const GROUP = 900, SCRIPT = 7001;
/** Minimal revision-623 script: name byte 0, [u16 op, operand] code, then count/locals/args/switches metadata and its u16 length. */
function script(code: [number, number][], intLocals = 0): Uint8Array {
  const w = new Writer().u8(0);
  for (const [op, v] of code) { w.u16(op); if (op < 100 && op !== 21 && op !== 38 && op !== 39) w.i32(v); else w.u8(v); }
  return Uint8Array.from([...w.finish(), ...new Writer().i32(code.length).u16(intLocals).u16(0).u16(0).u16(0).u8(0).u16(1).finish()]);
}
/** Legacy (version -1) type-0 layer whose onVarcTransmit (hook slot 19 = 1428) runs SCRIPT. */
function layer(): Uint8Array {
  const w = new Writer().u8(255).u8(0).u16(0).u16(0).u16(0).u16(100).u16(100).u8(0).u8(0).u8(0).u8(0).u16(65535).u8(0)
    .u16(0).u16(0).u8(0) // scroll size, click-through
    .u8(0).u8(0).u8(0)   // settings (medium)
    .u8(0)               // key bindings
    .u8(0)               // op base ''
    .u8(0)               // no ops, no cursors
    .u8(0)               // pause text ''
    .u8(0).u8(0).u8(0).u8(0); // drag dead zone/time, drag render, target verb ''
  for (let slot = 0; slot < 21; slot++) { if (slot === 10) continue; if (slot === 19) w.u8(1).u8(0).i32(SCRIPT); else w.u8(0); }
  for (let slot = 0; slot < 5; slot++) w.u8(0);
  return Uint8Array.from(w.finish());
}
function runtime() {
  // onVarcTransmit: varp 5 += 1 (invocation counter), then use varc 699 as a scratch variable like the quest list (CS2 2169)
  const bytes = script([[1, 5], [0, 1], [4000, 0], [2, 5], [0, 7], [43, 699], [0, 8], [43, 699], [21, 0]]);
  const cache = { files: async (archive: number, group: number) => {
    if (archive === 12 && group === SCRIPT) return new Map([[0, bytes]]);
    if (archive === 3 && group === GROUP) return new Map([[0, layer()]]);
    return new Map<number, Uint8Array>();
  } };
  return new NativeInterfaces(cache, { game: {} as never, female: () => false });
}
const varcSmall = (id: number, value: number) => Uint8Array.from(new Writer().neg8(value).add16(id).u16(1).finish());

describe('varc transmit (client.java 1921: mm.d advances only for server VARC packets)', () => {
  test('script varc writes do not re-run onVarcTransmit listeners; server packets do', async () => {
    const ui = runtime();
    await ui.openTopInline(GROUP);
    await ui.tick(); // first visit: the listener has never seen the counter
    expect(ui.varps.get(5)).toBe(1);
    for (let i = 0; i < 5; i++) await ui.tick();
    expect(ui.varps.get(5)).toBe(1); // the script's own varc 699 writes are not transmits
    expect(ui.varcs.get(699)).toBe(8);
    await ui.packet(ServerOp.VarcSmall, varcSmall(12, 3));
    await ui.tick();
    expect(ui.varps.get(5)).toBe(2);
    expect(ui.varcs.get(12)).toBe(3);
    await ui.packet(ServerOp.VarcSmall, varcSmall(12, 3)); // an unchanged value is still a transmit (uba records every packet)
    await ui.tick();
    expect(ui.varps.get(5)).toBe(3);
    ui.close();
  });
  test('settled is false until opened groups ran onLoad and the queue drained', async () => {
    const ui = runtime();
    expect(ui.settled).toBe(true);
    await ui.openTopInline(GROUP);
    expect(ui.settled).toBe(false); // onLoad pending: hosts must not present this frame
    const tick = ui.tick();
    expect(ui.settled).toBe(false);
    await tick;
    expect(ui.settled).toBe(true);
    ui.close();
  });
});
