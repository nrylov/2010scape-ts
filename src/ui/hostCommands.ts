/*
 * Host-side ClientScript commands for the rs623 interface runtime: the families that need client state rather
 * than widget state (audio, chat filters/history, friends/ignore/clan lists, quick chat, param queries, ...).
 * Stack effects and result types were read from the decompiled 623 client (ot.java); the state behind them
 * is not implemented yet where marked STUB, which is listed in docs/interfaces-623.md. AGPL-3.0-only.
 */
import { decodeBas } from '../render/actors/anim.ts';
import { readyAnim } from '../render/actors/motion.ts';
import { hiddenItem } from "../defs/membersObject";
import { Reader } from "./binary";
import { Writer } from "../game/shared/binary";
import { ClientOp } from "../game/shared/protocol";
import { Audio623, audio623 } from "./audio";
import type { ScriptCache } from "./script";
import type { ScriptStacks } from "./vm";
import type { NativeInterfaces } from "./runtime";
import { ChatHistory } from "./chat";
import { ClientCommands } from "./clientCommands";
import { QuickChat } from "../social/quickchat";
import { systemUpdate } from "../lobby/systemUpdate";

interface ParamTypeDef { isString: boolean; defaultInt: number; defaultString: string; /** Opcode 4 (fq.c = false): a members' item keeps it on a free-to-play world. */ keptForFree?: boolean }

export class HostCommands {
    /** Chat filter states (public, private, trade): 0 = on. Written by 5001, read by 5000/5005/5016. */
    chatFilters = { publicChat: 0, privateChat: 0, trade: 0 };
    /** Outgoing events the owner of the host may forward to the server. */
    onChatFilter?: (publicChat: number, privateChat: number, trade: number) => void;
    /** Chat history read by ops 5003-5025 (fed by the Message packet). */
    readonly chat = new ChatHistory();
    /** Display name of the local player (5015/5020). */
    localName = "";
    /** Live source for the name (the world handshake delivers it after the host is built); wins over localName when non-empty. */
    localNameProvider?: () => string;
    /** Own combat level (appearance block) for 3326; the host supplies it, 3 is the new-player default. */
    localCombatProvider?: () => number;
    /** Local player's appearance gender for 3327. */
    localFemaleProvider?: () => boolean;
    /** chat_sendpublic (5008): typed chat text or "::command", sent by the host as the original client does. */
    onSendChat?: (text: string) => void;
    onChatType?: (type: number) => void;
    /** chat_sendprivate (5009) and friend/ignore list edits (3605/3607/3619). */
    onSendPrivate?: (name: string, text: string) => void;
    /** Cs-driven requests to run a client command (3107) or show a game message (3100). */
    onGameMessage?: (text: string) => void;
    private readonly params = new Map<number, Promise<ParamTypeDef>>();
    private readonly structs = new Map<number, Promise<Map<number, number | string>>>();
    private readonly items = new Map<number, Promise<Map<number, number | string>>>();
    /** Client-state commands (preferences, audio, packing, host seams); see clientCommands.ts. */
    readonly client = new ClientCommands();
    /** Quick chat tables and the CS2 ops 5050-5073. */
    readonly quickChat: QuickChat;
    /** Outgoing packets for script ops; set by the game view once a session exists. */
    send: (op: number, body: Uint8Array) => void = () => {};
    /** Times each STUB opcode ran, for the audit doc. */
    readonly stubbed = new Map<number, number>();

    constructor(private readonly cache: ScriptCache, private readonly runtime: () => NativeInterfaces, private readonly members: () => boolean = () => true) { this.quickChat = new QuickChat(cache); }

    private paramType(id: number): Promise<ParamTypeDef> {
        let v = this.params.get(id);
        if (!v) {
            v = (async () => {
                const def: ParamTypeDef = { isString: false, defaultInt: 0, defaultString: "" };
                const bytes = (await this.cache.files(2, 11)).get(id);
                if (!bytes) return def;
                const r = new Reader(bytes);
                for (;;) {
                    const op = r.u8();
                    if (!op) break;
                    if (op === 1) def.isString = r.u8() === 115;
                    else if (op === 2) def.defaultInt = r.i32();
                    else if (op === 4) def.keptForFree = true;
                    else if (op === 5) def.defaultString = r.text();
                    else break;
                }
                return def;
            })();
            this.params.set(id, v);
        }
        return v;
    }

    private structParams(id: number): Promise<Map<number, number | string>> {
        let v = this.structs.get(id);
        if (!v) {
            v = (async () => {
                const out = new Map<number, number | string>();
                const bytes = (await this.cache.files(2, 26)).get(id);
                if (!bytes) return out;
                const r = new Reader(bytes);
                for (;;) {
                    const op = r.u8();
                    if (!op) break;
                    if (op !== 249) break;
                    for (let n = r.u8(); n > 0; n--) {
                        const isString = r.u8() === 1;
                        const key = (r.u8() << 16) | (r.u8() << 8) | r.u8();
                        out.set(key, isString ? r.text() : r.i32());
                    }
                }
                return out;
            })();
            this.structs.set(id, v);
        }
        return v;
    }

    private itemParams(id: number): Promise<Map<number, number | string>> {
        let v = this.items.get(id);
        if (!v) {
            v = (async () => {
                const out = new Map<number, number | string>();
                // u.b.a(id) builds a default definition when the file is absent (an onLoad may query a slot's item -1 before
                // IF_SETITEM arrives): no params, so callers get the param default.
                if (id < 0) return out;
                const bytes = (await this.cache.files(19, id >>> 8).catch(() => new Map<number, Uint8Array>())).get(id & 255);
                if (!bytes) return out;
                const r = new Reader(bytes);
                // find opcode 249 by decoding with the shared item decoder
                const { decodeItemType } = await import("./items");
                const type = decodeItemType(id, bytes), hidden = hiddenItem(type, this.members());
                for (const [k, val] of type.params) if (!hidden || (await this.paramType(k)).keptForFree) out.set(k, val);
                void r;
                return out;
            })();
            this.items.set(id, v);
        }
        return v;
    }

    private readonly npcs = new Map<number, Promise<Map<number, number | string>>>();
    /** npc_param source: archive 18, group id >>> 7, file id & 127 (same layout as src/menu/defs.ts). */
    private npcParams(id: number): Promise<Map<number, number | string>> {
        let v = this.npcs.get(id);
        if (!v) {
            v = (async () => {
                const bytes = (await this.cache.files(18, id >>> 7)).get(id & 127);
                if (!bytes) return new Map<number, number | string>();
                const { decodeNpcType } = await import("../game/definitions");
                return new Map(decodeNpcType(id, bytes).params);
            })();
            this.npcs.set(id, v);
        }
        return v;
    }

    private stub(op: number) { this.stubbed.set(op, (this.stubbed.get(op) ?? 0) + 1); }

    async execute(opcode: number, secondary: boolean, s: ScriptStacks): Promise<boolean> {
        const pi = () => s.popInt(), ps = () => s.popString() ?? "";
        const I = (v: number) => s.pushInt(v), S = (v: string) => s.pushString(v);
        if (opcode >= 5050 && opcode <= 5073) return this.quickChat.execute(opcode, s);
        if (opcode === 5002) {
            // Report abuse (packet st.C): script pushes name, rule, mute flag, extra text.
            const extra = ps().slice(0, 80), name = ps(), mute = pi(), rule = pi();
            this.send(ClientOp.ReportAbuse, new Writer().text(name).u8(rule - 1).u8(mute).text(extra).finish());
            return true;
        }
        switch (opcode) {
            // ---- audio play requests 3200-3209 are in clientCommands.ts; volume preferences below ----
            case 6018: audio623.setEffectsVolume(pi()); return true;
            case 6019: audio623.setMusicVolume(pi()); return true;
            case 6020: audio623.setAreaVolume(pi()); return true;
            case 6037: audio623.setVoiceVolume(pi()); return true;
            case 6017: audio623.setStereo(pi() === 1); return true;
            case 6117: I(audio623.getStereo() ? 1 : 0); return true;
            case 6118: I(audio623.getEffectsVolume()); return true;
            case 6119: I(audio623.getMusicVolume()); return true;
            case 6120: I(audio623.getAreaVolume()); return true;
            case 6142: I(audio623.getVoiceVolume()); return true;
            // ---- chat box commands ----
            case 3100: { const t = ps(); this.chat.add(0, t); this.runtime().markChat(); this.onGameMessage?.(t); return true; } // add game message
            // ---- queries whose backing client state is not modelled yet (defaults noted) ----
            case 3317: I(systemUpdate.cycles); return true;             // system-update countdown (SystemUpdate 5, src/lobby/systemUpdate.ts)
            case 3323: I(0); return true;
            case 3326: I(this.localCombatProvider?.() ?? 3); return true;                               // local combat level
            case 3327: I(this.localFemaleProvider?.() ? 1 : 0); return true; // local player is female
            case 3329: I(0); return true;
            case 3335: I(0); return true;                               // language (0 = English)
            case 3340: I(typeof document !== "undefined" && document.hasFocus() ? 1 : 0); return true; // window focused (rea.h in ot.java)
            case 3616: case 3618: case 3629: I(1); return true;
            // ---- friend / ignore / clan chat lists (loaded, empty) ----
            case 3600: I(0); return true;                               // friend count
            case 3601: pi(); S(""); S(""); return true;                 // friend name, world
            case 3602: pi(); I(0); return true;
            case 3609: case 3623: ps(); I(0); return true;              // is friend / is ignored
            case 3610: case 3613: case 3626: case 3632: case 3633: pi(); S(""); return true;
            case 3611: S(""); return true;                              // clan chat name
            case 3612: I(0); return true;                               // clan member count
            case 3614: case 3615: case 3624: pi(); I(0); return true;
            case 3621: I(0); return true;                               // ignore count
            case 3622: pi(); S(""); S(""); return true;
            case 3625: S(""); return true;                              // clan owner
            // ---- number / string utilities ----
            case 4107: { const b = ps(), a = ps(); I(a < b ? -1 : a > b ? 1 : 0); return true; }
            case 4124: { pi(); const n = pi(); S(n.toLocaleString("en-US")); return true; }
            // ---- param queries ----
            case 1613: { // cc_param (active component)
                const id = pi();
                const w = this.runtime().state.active(secondary);
                const def = await this.paramType(id), v = w.params.get(id);
                if (def.isString) S(typeof v === "string" ? v : def.defaultString);
                else I(typeof v === "number" ? v : def.defaultInt);
                return true;
            }
            case 1127: case 2127: { // cc_setparam(param, value): a value equal to the type default removes the entry
                const w = opcode === 2127 ? await this.runtime().state.require(pi()) : this.runtime().state.active(secondary);
                const value = pi(), id = pi();
                const def = await this.paramType(id);
                if (value !== def.defaultInt) w.params.set(id, value); else w.params.delete(id);
                this.runtime().state.changed(w); return true;
            }
            case 4600: { // bas_getanim_ready(bas): equipment-dependent stand pose of interface player models (photo booth 549, scripts 1516 / 1608)
                const bytes = (await this.cache.files(2, 32)).get(pi());
                I(bytes ? readyAnim(decodeBas(bytes)) : -1); return true;
            }
            case 4208: { // oc_param(item, param)
                const param = pi(), item = pi();
                const def = await this.paramType(param), v = (await this.itemParams(item)).get(param);
                if (def.isString) S(typeof v === "string" ? v : def.defaultString);
                else I(typeof v === "number" ? v : def.defaultInt);
                return true;
            }
            case 4300: { // ot.java 4300: jda.A (npc types).a(npc).param(param, default); string params via the string variant
                const param = pi(), npc = pi();
                const def = await this.paramType(param), v = (await this.npcParams(npc)).get(param);
                if (def.isString) S(typeof v === "string" ? v : def.defaultString);
                else I(typeof v === "number" ? v : def.defaultInt);
                return true;
            }
            case 4209: pi(); pi(); I(-1); return true;                  // item option cursor
            case 4500: { // struct_param(struct, param)
                const param = pi(), struct = pi();
                const def = await this.paramType(param), v = (await this.structParams(struct)).get(param);
                if (def.isString) S(typeof v === "string" ? v : def.defaultString);
                else I(typeof v === "number" ? v : def.defaultInt);
                return true;
            }
            // ---- chat filters ----
            case 5000: I(this.chatFilters.publicChat); return true;
            case 5001: {
                const trade = pi(), priv = pi(), pub = pi();
                this.chatFilters = { publicChat: pub, privateChat: priv, trade };
                this.onChatFilter?.(pub, priv, trade); return true;
            }
            case 5005: I(this.chatFilters.privateChat); return true;
            case 5016: I(this.chatFilters.trade); return true;
            // ---- chat history (ot.java 5003-5025: one line index in, one field of the ie record out) ----
            case 5003: { const l = this.chat.line(pi()); S(l?.text ?? ""); return true; }
            case 5004: { const l = this.chat.line(pi()); I(l ? l.type : -1); return true; }
            case 5010: { const l = this.chat.line(pi()); S(l?.display ?? ""); return true; }
            case 5011: { const l = this.chat.line(pi()); S(l?.name ?? ""); return true; }
            case 5012: { const l = this.chat.line(pi()); I(l ? l.id : -1); return true; }
            case 5018: { const l = this.chat.line(pi()); I(l ? l.uid : 0); return true; }
            case 5019: { const l = this.chat.line(pi()); S(l?.prefixed ?? ""); return true; }
            case 5023: { const l = this.chat.line(pi()); I(l ? l.time : -1); return true; }
            case 5024: { const l = this.chat.line(pi()); I(l ? l.time : -1); return true; }
            case 5025: { const l = this.chat.line(pi()); S(l?.raw ?? ""); return true; }
            case 5015: case 5020: S(this.localNameProvider?.() || this.localName); return true;      // local player name
            case 5017: I(this.chat.count); return true;                 // chat history length
            case 5006: { this.onChatType?.(pi()); return true; }        // chat_settype: 0 public, 1 clan (client packet 72)
            case 5008: { this.onSendChat?.(ps()); return true; }        // chat_sendpublic
            case 5009: { const text = ps(), name = ps(); this.onSendPrivate?.(name, text); return true; }
            case 5102: I(0); return true;                               // modifier key held
            case 5428: pi(); pi(); I(0); return true;
            case 6506: pi(); I(-1); S(""); I(0); S(""); I(0); I(0); S(""); return true; // world list entry
            case 6900: I(0); return true;
            default: { const state = this.runtime().state; return this.client.execute(opcode, secondary, s, state); }
        }
    }
}
