/*
 * Client -> server messages of the original revision-623 interface runtime, encoded exactly as the 623 client
 * writes them (field layouts and sizes from the decompiled client; see docs/protocol-623.md in 2010scape and
 * 2010scape-client/src/game/shared/protocol.ts). They travel over the tsps WebSocket inside the RS623_CLIENT
 * packet (opcode 230, var-short: u8 623 opcode + raw 623 body), the client-side twin of RS623_INTERFACE.
 * AGPL-3.0-only (same project as the runtime).
 */
import { Writer } from "./binary";

/** Revision-623 client opcodes used by the interface runtime. */
export const ClientOp = {
    IfButton10: 0, IfButton6: 2, IfButton5: 4, IfButton9: 12, IfButton1: 13,
    IfButton2: 22, IfButton3: 23, IfButton7: 37, IfButton4: 43, IfButton8: 78,
    ResumeItem: 1, ResumeCount: 3, ResumePauseButton: 11, ChatFilters: 20, PublicChat: 34, Walk: 39,
    CloseInterface: 42, DisplayMode: 58, KeepAlive: 83, ResumeString: 82, ResumeName: 40, Keys: 19,
    ItemOnItem: 70, /** widget target on widget */
    Drag: 46, Command: 56, ChatType: 72, WorldMapClick: 57,
} as const;
/** IF_BUTTON1..10 opcodes by zero-based option slot. */
export const IF_BUTTON_OPS: readonly number[] = [13, 22, 23, 43, 4, 2, 37, 78, 12, 0];
export const ClientOpName = new Map<number, string>(Object.entries(ClientOp).map(([k, v]) => [v, k]));
for (let i = 0; i < 10; i++) ClientOpName.set(IF_BUTTON_OPS[i], `IfButton${i + 1}`);

/** Fixed (>=0) / variable (-1 byte, -2 short) body sizes of the opcodes above (client packet-sizes table). */
export const CLIENT_SIZES: Readonly<Record<number, number>> = {
    0: 8, 2: 8, 4: 8, 12: 8, 13: 8, 22: 8, 23: 8, 37: 8, 43: 8, 78: 8,
    1: 2, 3: 4, 57: 4, 11: 6, 19: -1, 20: 3, 40: -1, 34: -1, 39: 5, 42: 0, 46: 16, 56: -1, 58: 6, 70: 16, 72: 1, 82: -1, 83: 0,
};

export type Rs623Transport = (opcode: number, body: Uint8Array) => void;

/** Builds the 623 client packets; the transport carries them to the server. */
export class Rs623Outgoing {
    /** Every packet that went out, for logging/verification (bounded). */
    readonly log: { opcode: number; name: string; body: number[] }[] = [];
    constructor(private transport: Rs623Transport) {}
    setTransport(transport: Rs623Transport) { this.transport = transport; }
    send(opcode: number, body: Uint8Array) {
        const size = CLIENT_SIZES[opcode];
        if (size === undefined) throw new Error(`Unknown 623 client opcode ${opcode}`);
        if (size >= 0 && body.length !== size) throw new Error(`623 client opcode ${opcode} needs ${size} bytes, got ${body.length}`);
        this.log.push({ opcode, name: ClientOpName.get(opcode) ?? String(opcode), body: Array.from(body) });
        if (this.log.length > 500) this.log.shift();
        if (typeof console !== "undefined") console.info(`[rs623 out>] ${ClientOpName.get(opcode) ?? opcode} ${Array.from(body).join(",")}`);
        this.transport(opcode, body);
    }
    /** IF_BUTTON1..10: i32 hash, add16 slot, addLe16 item. `option` is 1-based. */
    ifButton(option: number, hash: number, slot = -1, item = -1) {
        this.send(IF_BUTTON_OPS[option - 1], new Writer().i32(hash).add16(slot & 0xffff).addLe16(item & 0xffff).finish());
    }
    /** "Click here to continue" and make-X choices: addLe16 slot, inverse32 hash. */
    resumePauseButton(hash: number, slot = -1) { this.send(ClientOp.ResumePauseButton, new Writer().addLe16(slot & 0xffff).inverse32(hash).finish()); }
    resumeCount(value: number) { this.send(ClientOp.ResumeCount, new Writer().i32(value).finish()); }
    resumeString(text: string) { this.send(ClientOp.ResumeString, new Writer().text(text).finish()); }
    /** CS2 3105: name entered (client packet 40, var-byte string). */
    resumeName(text: string) { this.send(ClientOp.ResumeName, new Writer().text(text).finish()); }
    /** Key presses of one cycle (client uba.a, packet 19): u8 Jagex key code + u16 delay in 50 ms units per key. */
    keys(presses: readonly { code: number; delay: number }[]) {
        const w = new Writer(); for (const k of presses) w.u8(k.code).u16(Math.min(65535, k.delay)); this.send(ClientOp.Keys, w.finish());
    }
    resumeItem(item: number) { this.send(ClientOp.ResumeItem, new Writer().u16(item).finish()); }
    /** Widget target on widget (use item on item / spell on item): i32 target hash, addLe16 used id, add16 used slot, addLe16 target id, le16 target slot, le32 used hash. */
    widgetOnWidget(usedHash: number, usedSlot: number, usedItem: number, targetHash: number, targetSlot: number, targetItem: number) {
        this.send(ClientOp.ItemOnItem, new Writer().i32(targetHash).addLe16(usedItem & 0xffff).add16(usedSlot & 0xffff)
            .addLe16(targetItem & 0xffff).le16(targetSlot & 0xffff).le32(usedHash).finish());
    }
    /** Component drag release (client vo.a): i32 source hash, u16 target item, u16 target slot, addLe16 source slot, le16 source item, le32 target hash. */
    drag(sourceHash: number, sourceSlot: number, sourceItem: number, targetHash: number, targetSlot: number, targetItem: number) {
        this.send(ClientOp.Drag, new Writer().i32(sourceHash).u16(targetItem & 0xffff).u16(targetSlot & 0xffff)
            .addLe16(sourceSlot & 0xffff).le16(sourceItem & 0xffff).le32(targetHash).finish());
    }
    /** uba.a: the clicked world-map tile as plane << 28 | x << 14 | y (un.b(byte,int), middle-endian) */
    worldMapClick(packed: number) { this.send(ClientOp.WorldMapClick, new Writer().middle32(packed).finish()); }
    chatFilters(publicChat: number, privateChat: number, trade: number) { this.send(ClientOp.ChatFilters, Uint8Array.of(publicChat, privateChat, trade)); }
    /** Walk: u8 ctrl-run, add16 x, u16 y (absolute tile). */
    walk(x: number, y: number, ctrl = false) { this.send(ClientOp.Walk, new Writer().u8(ctrl ? 1 : 0).add16(x).u16(y).finish()); }
    displayMode(mode: number, width: number, height: number, aa = 0) { this.send(ClientOp.DisplayMode, new Writer().u8(mode).u16(width).u16(height).u8(aa).finish()); }
    closeInterface() { this.send(ClientOp.CloseInterface, new Uint8Array(0)); }
    keepAlive() { this.send(ClientOp.KeepAlive, new Uint8Array(0)); }
    /** Raw Huffman-coded public chat: u8 colour, u8 effect, smart length, compressed bytes. */
    publicChat(colour: number, effect: number, length: number, compressed: Uint8Array) {
        this.send(ClientOp.PublicChat, new Writer().u8(colour).u8(effect).smart(length).raw(compressed).finish());
    }
    chatType(type: number) { this.send(ClientOp.ChatType, Uint8Array.of(type)); }
    /** Client packet 56 (ag.a): u8 flag, u8 flag (Tab in the developer console), string. */
    command(text: string, flag1 = 0, flag2 = 0) { this.send(ClientOp.Command, new Writer().u8(flag1).u8(flag2).text(text).finish()); }
}
