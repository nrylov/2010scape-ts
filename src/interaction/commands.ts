/*
 * W05: the client-to-server CS2 commands that drive dialogue text entry, interface closing and item search in the game layer
 * (the login layer has its own set in src/login/loginCommands.ts). Every entry cites the decompiled 623 client (ot.java):
 *   3103  ik.a(true)           send CloseInterface (42) then close every modal (type 0) sub interface, without onSubChange hooks
 *   3104  hp.n   packet 3      (string) amount entered: Integer.parseInt radix 10 when valid, else 0 (im.a / dba.a), i32 body
 *   3105  bba.f  packet 40     (string) name entered, var-byte string
 *   3106  ida.Q  packet 82     (string) text entered, var-byte string
 *   3107  rh.a   PlayerOpN     (string name, int op 1/4/5/6/7) option on a local player by name (chat "Accept trade" / challenge links)
 *   3110  vd.B   packet 1      (int) item chosen in the item search, u16 body
 *   3111/3112  qj.a / ge.a     client-side open / close of a sub interface (script driven: no onSubChange, no packet)
 *   4210/4211  fr.a / jv.h     item name search (see ItemSearch)
 * AGPL-3.0-only (same project as the runtime).
 */
import type { Rs623Outgoing } from '../ui/outgoing';
import type { NativeInterfaces } from '../ui/runtime';
import type { ScriptCache } from '../ui/script';
import type { ScriptStacks } from '../ui/vm';
import { ItemSearch } from './itemSearch';

/** dba.a(10, s) after im.a validation: a plain base-10 int32 (optional sign), anything else answers 0. */
export function parseAmount(text: string): number {
    if (!/^[+-]?\d+$/.test(text)) return 0;
    const v = Number(text);
    return Number.isSafeInteger(v) && v >= -2147483648 && v <= 2147483647 ? v : 0;
}

export class InteractionCommands {
    readonly search: ItemSearch;
    /** 3107: set by the game view (needs the player list and the chat box). */
    playerByName?: (name: string, op: number) => void;
    constructor(private readonly out: Rs623Outgoing, private readonly runtime: () => NativeInterfaces, cache: ScriptCache, members: () => boolean = () => true) {
        this.search = new ItemSearch(cache, members);
    }

    /** Closes every modal (type 0) sub interface as ik.a does with bl2 = true (no onSubChange). */
    async closeModals() {
        const rt = this.runtime();
        for (const [parent, type] of [...rt.state.attachmentTypes]) if (type === 0) await rt.closeSubInline(parent);
    }

    execute = async (opcode: number, _secondary: boolean, s: ScriptStacks): Promise<boolean> => {
        switch (opcode) {
            case 3103: this.out.closeInterface(); await this.closeModals(); return true;
            case 3104: this.out.resumeCount(parseAmount(s.popString() ?? '')); return true;
            case 3105: this.out.resumeName(s.popString() ?? ''); return true;
            case 3106: this.out.resumeString(s.popString() ?? ''); return true;
            case 3107: { const op = s.popInt(), name = s.popString() ?? ''; this.playerByName?.(name, op); return true; }
            case 3110: this.out.resumeItem(s.popInt() & 0xffff); return true;
            case 3111: { const group = s.popInt(), parent = s.popInt(); await this.runtime().openSubInline(parent, group, 3); return true; }
            case 3112: await this.runtime().closeSubInline(s.popInt()); return true;
            case 4210: { const exchangeable = s.popInt() === 1, text = s.popString() ?? ''; s.pushInt(await this.search.run(text, exchangeable)); return true; }
            case 4211: s.pushInt(this.search.next()); return true;
            default: return false;
        }
    };
}
