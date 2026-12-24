/**
 * Interface-state server packets beyond the core set (client ii.java -> uba.java widget state queue):
 * 3 scroll position, 38/40/83 model sources, 41/55/88 widget state slots 14/13/16, 66 model angle, 105 event parameter,
 * 39 move sub-interface, 99 refresh top interface. Decoding lives in src/game/handlers/misc.ts.
 */
import { decodeMisc } from '../game/handlers/misc';
import type { InterfaceState } from './state';

export interface ExtraUiHost {
  state: InterfaceState;
  closeGroup(group: number): Promise<void>;
  /** Transmit counter check (client so.a): remembers the value + 1. */
  counter(value: number): void;
  /** Per-widget event parameter ranges (client aba.o) set by packet 105. */
  eventParams: Map<number, { from: number; to: number; value: number }[]>;
}

export async function applyExtraUiPacket(host: ExtraUiHost, op: number, body: Uint8Array): Promise<void> {
  const p = decodeMisc(op, body);
  if (!p) throw new Error(`Interface packet ${op} is not an extra interface packet`);
  const { state } = host;
  switch (p.kind) {
    case 'ifScrollPos': {
      host.counter(p.counter);
      const w = await state.require(p.hash);
      if (w.type === 0) { // client: only layer widgets scroll, clamped to scrollHeight - height
        state.layoutChain(w); // a queued packet burst may not have been laid out yet
        const v = Math.max(0, Math.min(p.value, w.scrollHeight - w.layout.height));
        if (w.scrollY !== v) { w.scrollY = v; state.changed(w); }
      }
      break;
    }
    case 'ifModel': {
      host.counter(p.counter);
      const w = await state.require(p.hash);
      w.modelType = p.modelType; w.model = p.id === -2 ? -1 : p.id; // 83: the local player's own model
      state.changed(w); break;
    }
    case 'ifState': {
      host.counter(p.counter);
      const w = await state.require(p.hash);
      (w as unknown as Record<string, number>)[`widgetState${p.state}`] = p.value; // state 13 has no consumer in the client; 14/16 are unnamed fields (zb, y)
      state.changed(w); break;
    }
    case 'ifAngle': {
      host.counter(p.counter);
      const w = await state.require(p.hash);
      w.modelAngleX = p.x; w.modelAngleY = p.y; w.modelZoom = p.zoom; // item models are further rescaled by 32 / size in the client
      state.changed(w); break;
    }
    case 'ifEventParam': {
      host.counter(p.counter);
      if (p.from > p.to) throw new Error('Invalid widget event parameter range');
      const list = (host.eventParams.get(p.hash) ?? []).filter(r => r.to < p.from || r.from > p.to);
      list.push({ from: p.from, to: p.to, value: p.value }); host.eventParams.set(p.hash, list); break;
    }
    case 'ifMoveSub': {
      host.counter(p.counter);
      const at = state.attachments.get(p.to), moving = state.attachments.get(p.from), type = state.attachmentTypes.get(p.from);
      if (at !== undefined) { state.attachments.delete(p.to); state.attachmentTypes.delete(p.to); await host.closeGroup(at); }
      if (moving !== undefined) {
        state.attachments.delete(p.from); state.attachmentTypes.delete(p.from);
        state.attachments.set(p.to, moving); if (type !== undefined) state.attachmentTypes.set(p.to, type);
      }
      break;
    }
    case 'ifRefreshTop': break; // the runtime relayouts after every packet (client iu.a(0, top))
    default: throw new Error(`Unexpected interface packet kind ${p.kind}`);
  }
}
