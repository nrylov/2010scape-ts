/*
 * Quick chat tables and commands of the revision-623 client: phrases (rq/jc) and menus (sl/nd) from archives 24
 * and 25 (ids from 32768), the CS2 ops 5050-5073 behind the quick chat menus (ot.java), the outgoing values
 * (jc.a) and the text of a received phrase (jc.b, hb.a). Parameter widths are the gfa table. AGPL-3.0-only.
 */
import { Reader, Writer } from "../game/shared/binary";
import { ClientOp } from "../game/shared/protocol";
import { InterfaceConfigs } from "../ui/config";
import { decodeItemType } from "../ui/items";
import type { ScriptCache } from "../ui/script";
import type { ScriptStacks } from "../ui/vm";

/** gfa(type, client bytes, server bytes, u16 arguments stored with the phrase). */
const PARAMS: Record<number, readonly [client: number, server: number, args: number]> = {
    0: [2, 2, 1], 1: [2, 2, 0], 2: [4, 4, 0], 4: [1, 1, 1], 6: [0, 4, 2], 7: [0, 1, 1], 8: [0, 4, 1], 9: [0, 4, 1],
    10: [2, 2, 0], 11: [0, 1, 2], 12: [0, 1, 0], 13: [0, 1, 0], 14: [0, 4, 1], 15: [0, 1, 0],
};

export interface Phrase { parts: string[]; replies: number[]; params: { type: number; args: number[] }[]; searchable: boolean }
/** A menu: submenus and phrases with their hotkeys. */
export interface Menu { name: string; menus: { id: number; key: number }[]; phrases: { id: number; key: number }[] }

export function decodePhrase(bytes: Uint8Array, high: boolean): Phrase {
    const r = new Reader(bytes), out: Phrase = { parts: [""], replies: [], params: [], searchable: true };
    for (;;) {
        const op = r.u8();
        if (op === 0) return out;
        if (op === 1) out.parts = r.text().split("<");
        else if (op === 2) for (let n = r.u8(); n > 0; n--) out.replies.push(r.u16() | (high ? 0x8000 : 0));
        else if (op === 3) for (let n = r.u8(); n > 0; n--) {
            const type = r.u16(), spec = PARAMS[type];
            if (!spec) throw new Error(`quick chat phrase: unknown parameter type ${type}`);
            out.params.push({ type, args: Array.from({ length: spec[2] }, () => r.u16()) });
        }
        else if (op === 4) out.searchable = false;
        else throw new Error(`quick chat phrase: unknown opcode ${op}`);
    }
}

/** Menu hotkeys are CP1252 bytes; the scripts compare them with typed characters. */
export function decodeMenu(bytes: Uint8Array, high: boolean): Menu {
    const r = new Reader(bytes), out: Menu = { name: "", menus: [], phrases: [] };
    const list = (into: Menu["menus"]) => { for (let n = r.u8(); n > 0; n--) { const id = r.u16() | (high ? 0x8000 : 0); into.push({ id, key: r.u8() }); } };
    for (;;) {
        const op = r.u8();
        if (op === 0) return out;
        if (op === 1) out.name = r.text();
        else if (op === 2) list(out.menus);
        else if (op === 3) list(out.phrases);
        else throw new Error(`quick chat menu: unknown opcode ${op}`);
    }
}

const EMPTY_PHRASE: Phrase = { parts: [""], replies: [], params: [], searchable: true };
const EMPTY_MENU: Menu = { name: "", menus: [], phrases: [] };
const uint = (r: Reader, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + r.u8(); return v; };

export class QuickChat {
    /** Set by the owner; without it the send ops do nothing. */
    send?: (opcode: number, body: Uint8Array) => void;
    private readonly configs: InterfaceConfigs;
    private readonly phrases = new Map<number, Promise<Phrase>>();
    private readonly menus = new Map<number, Promise<Menu>>();
    private builder = { id: -1, phrase: EMPTY_PHRASE, values: [] as number[] };
    private results: number[] = [];
    private cursor = 0;

    constructor(private readonly cache: ScriptCache) { this.configs = new InterfaceConfigs(cache); }

    private async file(group: number, id: number): Promise<Uint8Array | undefined> {
        return (await this.cache.files(id >= 0x8000 ? 25 : 24, group)).get(id & 0x7fff);
    }
    menu(id: number): Promise<Menu> {
        let v = this.menus.get(id);
        if (!v) { v = this.file(0, id).then(b => (b ? decodeMenu(b, id >= 0x8000) : EMPTY_MENU)); this.menus.set(id, v); v.catch(() => this.menus.delete(id)); }
        return v;
    }
    phrase(id: number): Promise<Phrase> {
        let v = this.phrases.get(id);
        if (!v) { v = this.file(1, id).then(b => (b ? decodePhrase(b, id >= 0x8000) : EMPTY_PHRASE)); this.phrases.set(id, v); v.catch(() => this.phrases.delete(id)); }
        return v;
    }
    /** jc.a(true): the menu row text. */
    static label(p: Phrase) { return p.parts.join("..."); }

    /** jc.b: a received phrase from its values (the bytes after the u16 id). */
    async render(id: number, values: Uint8Array): Promise<string> {
        const p = await this.phrase(id), r = new Reader(values);
        let out = p.parts[0] ?? "";
        for (let i = 0; i < p.params.length; i++) {
            const { type, args } = p.params[i], value = uint(r, PARAMS[type][1]);
            let shown = String(value);
            if (type === 0 || type === 6 || type === 7 || type === 11) {
                const table = await this.configs.enumeration(args[0]);
                shown = String(table.values.get(value) ?? table.defaultString);
            } else if (type === 1 || type === 10) {
                const bytes = (await this.cache.files(19, value >>> 8)).get(value & 255);
                shown = bytes ? decodeItemType(value, bytes).name : "null";
            }
            out += shown + (p.parts[i + 1] ?? "");
        }
        return out;
    }

    /** waa.a: phrases whose label contains the text (archive 25 when `high`), sorted; null when more than 50 match. */
    async search(text: string, high: boolean): Promise<number[] | null> {
        const query = text.toLowerCase(), found: { id: number; label: string }[] = [];
        const ids = [...(await this.cache.files(high ? 25 : 24, 1)).keys()].sort((a, b) => a - b);
        for (const file of ids) {
            const id = file | (high ? 0x8000 : 0), p = await this.phrase(id), label = QuickChat.label(p);
            if (!p.searchable || !label.toLowerCase().includes(query)) continue;
            if (found.length >= 50) return null;
            found.push({ id, label });
        }
        return found.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)).map(f => f.id);
    }

    /** jc.a: the values the client sends, in parameter order. */
    private encode(w: Writer): Writer {
        const { id, phrase, values } = this.builder;
        w.u16(id);
        for (let i = 0; i < phrase.params.length; i++)
            for (let shift = (PARAMS[phrase.params[i].type][0] - 1) * 8; shift >= 0; shift -= 8) w.u8((values[i] >>> shift) & 255);
        return w;
    }

    /** CS2 5050-5073. Returns false for other opcodes. */
    async execute(opcode: number, s: ScriptStacks): Promise<boolean> {
        const pi = () => s.popInt(), I = (v: number) => s.pushInt(v), S = (v: string) => s.pushString(v);
        switch (opcode) {
            case 5050: S((await this.menu(pi())).name); return true;
            case 5051: I((await this.menu(pi())).menus.length); return true;
            case 5052: { const i = pi(), id = pi(); I((await this.menu(id)).menus[i]?.id ?? -1); return true; }
            case 5053: I((await this.menu(pi())).phrases.length); return true;
            case 5054: { const i = pi(), id = pi(); I((await this.menu(id)).phrases[i]?.id ?? -1); return true; }
            case 5055: S(QuickChat.label(await this.phrase(pi()))); return true;
            case 5056: I((await this.phrase(pi())).replies.length); return true;
            case 5057: { const i = pi(), id = pi(); I((await this.phrase(id)).replies[i] ?? -1); return true; }
            case 5058: {
                const id = pi(), phrase = await this.phrase(id);
                this.builder = { id, phrase, values: phrase.params.map(() => 0) };
                return true;
            }
            case 5059: case 5061: this.send?.(ClientOp.QuickChat, this.encode(new Writer().u8(opcode === 5061 ? 1 : 0)).finish()); return true;
            case 5060: { const name = s.popString() ?? ""; this.send?.(ClientOp.PrivateQuickChat, this.encode(new Writer().text(name)).finish()); return true; }
            case 5062: { const i = pi(), id = pi(); I((await this.menu(id)).menus[i]?.key ?? 0); return true; }
            case 5063: { const i = pi(), id = pi(); I((await this.menu(id)).phrases[i]?.key ?? 0); return true; }
            case 5064: case 5065: {
                const key = pi(), id = pi();
                if (key === -1) { I(-1); return true; }
                const menu = await this.menu(id);
                I((opcode === 5064 ? menu.menus : menu.phrases).find(e => e.key === key)?.id ?? -1);
                return true;
            }
            case 5066: I((await this.phrase(pi())).params.length); return true;
            case 5067: { const i = pi(), id = pi(); I((await this.phrase(id)).params[i]?.type ?? -1); return true; }
            case 5068: case 5069: { const value = pi(), i = pi(); if (i >= 0 && i < this.builder.values.length) this.builder.values[i] = value; return true; }
            case 5070: {
                const arg = pi(), i = pi(), id = pi(), p = (await this.phrase(id)).params[i];
                if (p?.type !== 0) throw new Error("bad command");
                I(p.args[arg] ?? -1); return true;
            }
            case 5071: {
                const high = pi() === 1, found = await this.search(s.popString() ?? "", high);
                this.results = found ?? []; this.cursor = 0;
                I(found ? found.length : -1); return true;
            }
            case 5072: I(this.cursor < this.results.length ? this.results[this.cursor++] : -1); return true;
            case 5073: this.cursor = 0; return true;
            default: return false;
        }
    }
}
