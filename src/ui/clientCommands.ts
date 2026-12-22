/*
 * W06: client-state CS2 commands that do not touch widget state: preferences (6001-6039 / 6101-6144 / 7000-7008),
 * audio play requests (3200-3209), coordinate packing (3336), and the families whose backing state belongs to other
 * subsystems (friends/ignore, quick chat, camera, world map, outgoing requests).
 *
 * Every entry cites the decompiled 623 client: `ot.java` (script command dispatcher, local reference
 * 623-clean-cfr/ot.java) with the obfuscated callee noted as class.method. Stack effects are exact; where the state
 * behind a command is owned by another subsystem the command goes through the `ClientHost` seam. If the host does not
 * answer, the stack effect is still honoured with the client's own "no result" value and the opcode is COUNTED in
 * `unsupported` (never silently dropped), so the audit and Debug UI can list it. Callee names are from the decompile;
 * the descriptions after them are interpretation and unverified. AGPL-3.0-only.
 */
import type { ScriptStacks } from "./vm";
import { audio623 } from "./audio";
import { PRESET_FIELDS } from "./graphicsPresets";

/** Seam implemented by the subsystems that own the real state. All methods optional. */
export interface ClientHost {
    /** Action with no result (outgoing packet, UI action, camera move...). Return true when handled. */
    request?(op: number, args: readonly (number | string)[]): boolean | void;
    /** Query with results. Return the values the script expects (in push order) or undefined when unknown. */
    query?(op: number, args: readonly (number | string)[]): readonly (number | string)[] | undefined;
    /** A preference setter ran (op = 6001..6039, 7000..7006) with the clamped value. */
    preference?(op: number, value: number): void;
    /** Renderer id the client calls taa.G (0 = safe mode/software, 1 = OpenGL). Read by 6131, 7000, 7008. */
    graphicsMode?(): number;
}

type Arg = "i" | "s";
interface Spec { sig: string; results: readonly (number | string)[]; kind: "request" | "query"; note: string }
const req = (sig: string, note: string): Spec => ({ sig, results: [], kind: "request", note });
const qry = (sig: string, results: readonly (number | string)[], note: string): Spec => ({ sig, results, kind: "query", note });

/** Stack effect table. sig = argument types in push order (first pushed first). results = defaults in push order. */
export const CLIENT_SPECS: ReadonlyMap<number, Spec> = new Map<number, Spec>([
    // ot.java: bring-to-front style widget list ops (ot.b(int) / ot.d(int) reorder the interface's child array)
    [202, req("i", "ot.b(widget): move widget to end of its interface child array")],
    [203, req("i", "ot.d(widget)")],
    [403, req("ii", "jda.v.Od.a(index, .., value): set a preference by dictionary key (bf.d / ik.g lookups)")],
    [404, req("ii", "jda.v.Od.a(key, value)")],
    [410, req("i", "jda.v.Od.a(bool)")],
    [411, req("ii", "jda.v.Od.a(u.b, value, true, key)")],
    [3103, req("", "ik.a(true): close interfaces request")],
    [3104, req("s", "outgoing packet hp.n: string -> id (im.a/dba.a name lookup)")],
    [3105, req("s", "outgoing packet bba.f: string")],
    [3106, req("s", "outgoing packet ida.Q: string")],
    [3107, req("si", "rh.a(0, string, int): client command/chat text")],
    [3109, req("ii", "ae.a(value, secondary?s:i, 23266, key)")],
    [3110, req("i", "outgoing packet vd.B: int")],
    [3324, qry("", [0], "iaa.g in 5..9 else 0 (iaa.g = last client error/status code)")],
    [3325, qry("", [0], "lt.t (boolean)")],
    [3330, qry("i", [0], "er.a(false, n)")],
    [3331, qry("ii", [0], "saa.a(a, false, 16400, b, false)")],
    [3338, qry("", [0], "cu.b(45)")],
    [3341, qry("", [0], "gj.d (boolean)")],
    [3342, qry("", [0], "gq.S.a(34)")],
    [3343, qry("", [0], "gq.S.f(1)")],
    [3603, qry("i", [0], "friend/ignore list: ne.j[n] when jea.m == 2 (list loaded) else 0")],
    [3604, req("is", "gd.a(index, true, string)")],
    [3605, req("s", "cba.a(name, 1): add friend")],
    [3606, req("s", "jca.a(1, name): delete friend")],
    [3607, req("s", "uea.a(name, false): add ignore")],
    [3608, req("s", "ml.a(name): delete ignore")],
    [3617, req("s", "qfa.a(name)")],
    [3619, req("s", "hq.a(name)")],
    [3620, req("", "fv.b(): clear/refresh friend list")],
    [3627, qry("i", [0], "of.C[n] when jea.m == 2 (list loaded) and n in range, else 0")],
    [3628, qry("s", [0], "nr.a(false, name) after stripping a leading <img=0>/<img=1>")],
    [3630, req("s", "uea.a(name, true): add ignore (alt)")],
    [3903, qry("i", [0], "dca.u[n].c()")], [3904, qry("i", [0], "dca.u[n].e")], [3905, qry("i", [0], "dca.u[n].j")],
    [3906, qry("i", [0], "dca.u[n].d")], [3907, qry("i", [0], "dca.u[n].c")], [3908, qry("i", [0], "dca.u[n].a")],
    [3910, qry("i", [0], "dca.u[n].b(0) == 0")], [3912, qry("i", [0], "dca.u[n].b(0) == 5")], [3913, qry("i", [0], "dca.u[n].b(0) == 1")],
    [4210, qry("si", [0], "q.a(string, false, n == 1): search item names, result count lca.x")],
    [4211, qry("", [-1], "jv.h[aj.h++] & 0xFFFF (next search result) or -1")],
    [4600, qry("i", [0], "tl (npc/loc type) highest-weight child id else default")],
    [5002, req("ssii", "outgoing packet st.C: (string, string, int, int)")],
    [5058, req("i", "ot.n = new dga(); .j = int; quick-chat command builder")],
    [5059, req("", "outgoing packet cr.e: quick chat (flag 0)")],
    [5060, req("s", "outgoing packet hi.D: quick chat with text")],
    [5061, req("", "outgoing packet cr.e: quick chat (flag 1)")],
    [5066, qry("i", [0], "hi.B.a(n).a(): quick-chat dictionary entry size")],
    [5067, qry("ii", [0], "hi.B.a(a).a(b).d")],
    [5068, req("ii", "ot.n.c[a] = b")], [5069, req("ii", "ot.n.c[a] = b")],
    [5070, qry("iii", [0], "hi.B.a(a).a(b..)")],
    [5071, qry("si", [0], "waa.a(0, n == 1, string): quick chat search, count lca.x")],
    [5072, qry("", [-1], "jv.h[aj.h++] & 65535 (next search result) or -1")],
    [5200, req("i", "gj.b(115, n): camera/mode request")],
    [5201, qry("", [100], "ni.b(): world map zoom percent (rj.n)")],
    [5205, req("i", "np.a(-1, n, false, -52, -1): world map goto")],
    [5206, qry("i", [-1], "rj.b(x,y).N: world map zone for packed coord else -1")],
    [5207, qry("i", [""], "rj.b(n).v: world map area name else empty")],
    [5208, qry("", [0, 0], "ab.M, dd.P: world map position")],
    [5209, qry("", [0, 0], "uda.H + rj.L, sj.a + rj.O: world map top-left")],
    [5210, qry("i", [0, 0], "rj.b(n).E: area default centre x, y")],
    [5211, qry("i", [0, 0], "rj.b(n): area width, height in tiles")],
    [5212, qry("", [-1, -1], "le.a(): current world-map flag: n, packed coord")],
    [5213, qry("", [-1, -1], "eq.a(): current world-map flag (alt): n, packed coord")],
    [5214, req("i", "world map: move to packed coord")],
    [5215, qry("ii", [0], "world map zone at coord contains n")],
    [5218, qry("i", [-1], "rj.b(n).P else -1")],
    [5220, qry("", [0], "lv.L == 100 (world map loaded)")],
    [5221, req("i", "oaa.b(x, y): world map centre")],
    [5222, qry("", [-1, -1], "oo.b().a(map centre): world x, y of the map centre else -1,-1")],
    [5223, req("ii", "np.a(..): world map goto area, packed coord")],
    [5224, qry("i", [-1, -1], "world map: map position of coord else -1,-1")],
    [5225, qry("i", [-1, -1], "oo.b().a(map coord): world x, y else -1,-1")],
    [5226, req("i", "ov.a(n): flash map element type n")],
    [5228, req("i", "kf.b = n == 1")],
    [5227, req("ii", "np.a(..): world map goto with zoom")],
    [5229, qry("", [0], "kf.b (boolean)")],
    [5230, req("i", "ap.b(n)")],
    [5231, req("ii", "kn.eb: world-map element visibility toggle")],
    [5232, qry("i", [0], "kn.eb.a(n) != null: element group shown")],
    [5233, req("ii", "rt.j: element type visibility toggle")],
    [5234, qry("i", [0], "rt.j.a(n) != null")],
    [5235, qry("", [-1], "rj.f.N else -1: current world map id")],
    [5236, qry("ii", [-1], "un.a(x, area, y, 128): world map area search result")],
    [5237, req("", "nda.a(): world map release")],
    [5300, qry("ii", [0], "ds.a(a, 3, false, b): request display mode; 1 when aga.a != null")],
    [5302, qry("", [0], "ve.f().length: number of display modes")],
    [5305, qry("", [-1], "index of current display mode")],
    [5400, req("ssi", "outgoing packet jk.e: (string, string, int)")],
    [5421, req("si", "tr.a(..): open external URL (string, flag)")],
    [5504, req("ii", "rs.b(a, true, b, 0): camera look-at/move")],
    [5505, qry("", [0], "ifa.Cb >> 3: camera yaw")],
    [5506, qry("", [0], "hu.g >> 3: camera pitch")],
    [5507, req("", "tn.b(true)")], [5508, req("", "qp.b()")], [5509, req("", "vl.b()")], [5510, req("", "jc.e()")],
    [5511, req("i", "camera: look-at packed coord (clamped to scene), mode gj.h = 4")],
    [5512, req("", "oo.a(): camera reset")],
    [6800, qry("i", [""], "hca.p.a(n).x else empty: string table entry")],
    [7001, req("", "ig.c.f(): apply graphics preset")], [7002, req("", "ig.c.h()")], [7003, req("", "ig.c.c()")], [7004, req("", "ig.c.c(true)")],
    [7006, req("", "mark preset dirty flag for renderer ig.c.Hb")],
    // Getters with no paired setter we could verify: host-provided, else counted default (ot.java 6121-6144, 6405/6406)
    [6140, qry("", [0], "ji.a(G) && wda.q < 96")],
    [6144, qry("", [0], "sw.H")], [6405, qry("", [0], "ida.a()")], [6406, qry("", [0], "q.a()")],
]);

/** Preference setter -> getter pairs, with the clamp the setter applies (ot.java 6001-6039 / 6101-6143). */
interface Pref { set: number; get: number; clamp(v: number): number; class: "int" | "bool" }
const bool = (v: number) => (v === 1 ? 1 : 0);
const rangeOr = (lo: number, hi: number, fallback: number) => (v: number) => (v < lo || v > hi ? fallback : v);
const PREFS: Pref[] = [
    { set: 6001, get: 6101, clamp: v => Math.min(4, Math.max(1, v)), class: "int" },
    { set: 6002, get: 6102, clamp: bool, class: "bool" },
    { set: 6003, get: 6103, clamp: bool, class: "bool" },
    { set: 6005, get: 6105, clamp: bool, class: "bool" },
    { set: 6006, get: 6106, clamp: bool, class: "bool" },
    { set: 6008, get: 6108, clamp: bool, class: "bool" },
    { set: 6009, get: 6109, clamp: bool, class: "bool" },
    { set: 6010, get: 6110, clamp: bool, class: "bool" },
    { set: 6011, get: 6111, clamp: rangeOr(0, 2, 0), class: "int" },
    { set: 6012, get: 6112, clamp: bool, class: "bool" },
    { set: 6014, get: 6114, clamp: bool, class: "bool" },
    { set: 6015, get: 6115, clamp: bool, class: "bool" },
    { set: 6016, get: 6116, clamp: rangeOr(0, 2, 0), class: "int" },
    { set: 6017, get: 6117, clamp: bool, class: "bool" },
    { set: 6024, get: 6124, clamp: rangeOr(0, 2, 0), class: "int" },
    { set: 6027, get: 6127, clamp: rangeOr(0, 1, 0), class: "bool" }, // ot.java 6027 -> ll.b(custom cursors), 6127 -> ig.c.A
    { set: 6028, get: 6128, clamp: v => (v !== 0 ? 1 : 0), class: "bool" },
    { set: 6029, get: 6129, clamp: rangeOr(0, 2, 1), class: "int" }, // ig.c.o idle animations: few / many / all (0..2, the constructor's value 1)
    { set: 6036, get: 6139, clamp: rangeOr(0, 2, 0), class: "int" },
    { set: 6030, get: 6130, clamp: v => (v !== 0 ? 1 : 0), class: "bool" },

    { set: 6032, get: 6132, clamp: rangeOr(0, 5, 2), class: "int" },
    { set: 6033, get: 6135, clamp: rangeOr(0, 4, 2), class: "int" },
    { set: 6034, get: 6136, clamp: bool, class: "bool" },
    { set: 6038, get: 6143, clamp: v => Math.min(255, Math.max(0, v)), class: "int" },
];
/** Setters whose stored field has no getter we could pair with certainty: accepted and reported, value kept. */
const PREF_SINKS = new Map<number, (v: number) => number>([
    [6021, bool], [6031, rangeOr(0, 5, 2)], [6035, bool], [6039, rangeOr(0, 255, 0)],
]);
/** Getters whose value is a platform property in the original; the browser answers (jagmisc/memory checks, 6137). */
const CONSTANT_GETTERS = new Map<number, number>([
    [6137, 1], // ot.java 6137: physical memory > 256 MiB -> 1
    // Toolkit capability queries the Custom Graphics Options page uses to grey rows out ("N/A"); the WebGL2 renderer has all of them:
    [6121, 1], // qw.h.z(): framebuffer / multisample support -> the Anti-aliasing row is selectable
    [6126, 1], // qw.h.f(): shadow-map support -> the Scenery shadows row is selectable
]);

export const AUDIO_ARGS = new Map<number, number>([[3200, 3], [3201, 1], [3202, 2], [3203, 4], [3204, 3], [3205, 3], [3206, 4], [3207, 4], [3208, 5], [3209, 5]]);

/** Static classification used by the audit: "real" = behaviour implemented here; "seam" = exact stack effect only, state supplied by ClientHost. */
/** W13: friend / ignore / clan ops answered by src/social (installed through ClientHost in game-view). */
export const SOCIAL_OPS: ReadonlySet<number> = new Set([3603, 3604, 3605, 3606, 3607, 3608, 3617, 3619, 3620, 3627, 3628, 3630]);

export function clientCoverage(op: number): "real" | "seam" | undefined {
    if (SOCIAL_OPS.has(op)) return "real";
    if (op === 3336 || op === 1211 || op === 2211 || op === 6023 || op === 6123 || op === 6133 || op === 6007 || op === 6107 || op === 6131 || op === 7000 || op === 7005 || op === 7007 || op === 7008) return "real";
    if (PREFS.some(p => p.set === op || p.get === op) || PREF_SINKS.has(op) || CONSTANT_GETTERS.has(op)) return "real";
    if (AUDIO_ARGS.has(op) || CLIENT_SPECS.has(op)) return "seam";
    return undefined;
}

export class ClientCommands {
    host: ClientHost = {};
    /** 6133: the host can show the cache's sprite cursors (the Custom cursors row of the graphics options is selectable). */
    customCursors = false;
    /** The world map (src/worldmap) answers 5200-5237 ahead of the host seam. */
    worldMap?: { query(op: number, args: readonly (number | string)[]): readonly (number | string)[] | undefined; request(op: number, args: readonly (number | string)[]): boolean };
    /** Opcode -> times its backing state was not provided (stack effect honoured, nothing else happened). */
    readonly unsupported = new Map<number, number>();
    private readonly prefs = new Map<number, number>();
    /** W14: persistence hook, called with (getter or sink setter key, value) whenever a stored preference changes. */
    onPreference?: (key: number, value: number) => void;
    private readonly warned = new Set<number>();
    /** 7005 / 7007 (ig.c.E): graphics-preset slot. */
    private presetSlot = 0;

    /** Read a stored preference by its getter opcode (host tools and tests). */
    preference(getter: number): number | undefined { return this.prefs.get(getter); }
    seedPreference(getter: number, value: number) { this.prefs.set(getter, value); }

    private note(op: number, why: string) {
        this.unsupported.set(op, (this.unsupported.get(op) ?? 0) + 1);
        if (!this.warned.has(op)) { this.warned.add(op); console.debug(`[rs623 ui] cs2 opcode ${op} has no backing state (${why}); stack effect only`); }
    }

    /** CPU usage the presets assign (fp.b(-27136): Normal on one core, Maximum otherwise); the host overrides this with the real core count. */
    presetCpuUsage = 4;
    /** fp.f/h/c: assigns the preset's fields (level 1 Min .. 4 High) as if each setter had run, so every change is persisted and applied by the host. */
    private applyPreset(level: number) {
        const set = (key: number, v: number) => { if (this.prefs.get(key) === v) return; this.prefs.set(key, v); this.onPreference?.(key, v); };
        for (const [key, values] of PRESET_FIELDS) set(key, values[level - 1]);
        set(6135, this.presetCpuUsage);
    }
    private graphics() { return this.host.graphicsMode?.() ?? 1; }

    async execute(opcode: number, secondary: boolean, s: ScriptStacks, widgetOps?: { active(secondary: boolean): any; require(id: number): Promise<any>; changed(w: any): void }): Promise<boolean> {
        const pi = () => s.popInt(), ps = () => s.popString() ?? "";
        if (opcode === 6007) opcode = 6029; else if (opcode === 6107) opcode = 6129; // ot.java: 6007 / 6107 write and read the same field (ig.c.o) as 6029 / 6129
        // ---- 3336: pack coordinates (ot.java 3336): a + (b << 14) + (c << 28) + d, Java int arithmetic ----
        if (opcode === 3336) {
            const d = pi(), c = pi(), b = pi(), a = pi();
            s.pushInt(((a + (b << 14)) | 0) + (c << 28) + d | 0); return true;
        }
        // ---- 3200-3209: audio play requests (ot.java 3200-3209 -> ie.a / ok.a / bh.a / hi.a) ----
        const audioCount = AUDIO_ARGS.get(opcode);
        if (audioCount !== undefined) {
            const args = new Array<number>(audioCount);
            for (let i = audioCount - 1; i >= 0; i--) args[i] = pi();
            if (!audio623.runScriptCommand(opcode, args)) this.host.request?.(opcode, args) || this.note(opcode, "audio");
            return true;
        }
        // ---- preferences ----
        for (const p of PREFS) {
            if (opcode === p.set) {
                const v = p.clamp(pi()); this.prefs.set(p.get, v); this.onPreference?.(p.get, v); this.host.preference?.(opcode, v); return true;
            }
            if (opcode === p.get) { s.pushInt(this.prefs.get(p.get) ?? 0); return true; }
        }
        const sink = PREF_SINKS.get(opcode);
        if (sink) { const v = sink(pi()); this.prefs.set(opcode, v); this.onPreference?.(opcode, v); this.host.preference?.(opcode, v); return true; }
        if (opcode === 6023) { // ot.java 6023: particle detail 0..2 (ww.a); pushes 0 only when wda.q < 96 (capability limit), else 1; the browser renderer has no such limit
            const v = Math.min(2, Math.max(0, pi())); this.prefs.set(6123, v); this.onPreference?.(6123, v); this.host.preference?.(opcode, v); s.pushInt(1); return true;
        }
        if (opcode === 6123) { s.pushInt(this.prefs.get(6123) ?? 2); return true; } // gga.a(true): the stored particle detail (constructor default 2 on capable hardware)
        if (opcode === 6133) { s.pushInt(this.customCursors ? 1 : 0); return true; } // po.t.l && !po.t.i: native cursor support

        if (opcode === 6131) { s.pushInt(this.graphics()); return true; }
        const constant = CONSTANT_GETTERS.get(opcode);
        if (constant !== undefined) { s.pushInt(constant); return true; }
        if (opcode === 7000) { const g = this.graphics(); this.host.preference?.(7000, g); s.pushInt(g); s.pushInt(0); return true; }
        if (opcode === 7005) { this.presetSlot = 0; this.host.preference?.(7005, 0); return true; }
        if (opcode === 7007) { s.pushInt(this.presetSlot); return true; }
        if (opcode === 7008) { s.pushInt(4); return true; } // ot.java 7008: 1 only when taa.G == 0 AND wda.q < 96 (hardware below the GL limit); this client has no such limit, so every preset (1-4) is available in either renderer
        // ---- 1211 / 2211: model type 5 with the client's default model (pv.q == -1) ----
        if ((opcode === 1211 || opcode === 2211) && widgetOps) {
            const w = opcode === 2211 ? await widgetOps.require(pi()) : widgetOps.active(secondary);
            w.modelType = 5; w.model = -1; widgetOps.changed(w); return true;
        }
        // fp.f/h/c/c(true) (7001-7004) apply the highest..lowest graphics preset and leave E = 4..1 (read back by 7007)
        if (opcode >= 7001 && opcode <= 7004) { this.presetSlot = 5 - (opcode - 7000); this.applyPreset(this.presetSlot); }
        // ---- table-driven state ops ----
        const spec = CLIENT_SPECS.get(opcode);
        if (!spec) return false;
        const args: (number | string)[] = new Array(spec.sig.length);
        for (let i = spec.sig.length - 1; i >= 0; i--) args[i] = (spec.sig[i] as Arg) === "s" ? ps() : pi();
        let results: readonly (number | string)[] | undefined;
        if (opcode >= 5200 && opcode <= 5237 && this.worldMap) {
            if (spec.kind === "query") results = this.worldMap.query(opcode, args);
            else results = this.worldMap.request(opcode, args) ? [] : undefined;
        }
        if (results !== undefined) { /* answered by the world map */ }
        else if (spec.kind === "query") results = this.host.query?.(opcode, args);
        else if (this.host.request?.(opcode, args) !== true) results = undefined; else results = [];
        if (results === undefined) { this.note(opcode, spec.note); results = spec.results; }
        for (const r of results) typeof r === "string" ? s.pushString(r) : s.pushInt(r);
        return true;
    }
}
