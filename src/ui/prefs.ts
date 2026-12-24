/**
 * W14: client-side preferences, the equivalent of the original client's preferences file (graphics, audio, chat,
 * screen size). One JSON document per browser origin in localStorage (`rs623-prefs`): the original keeps a single file
 * per installation, not per account (account state lives in server varps). Values are keyed by the clientscript getter
 * command (61xx, see src/login/session.ts PREF_DEFAULTS); `quality` is the renderer choice (6031/6131: 0 safe, 1 GL).
 */
export type Quality = 'high' | 'safe';
/** Store key of the screen-size mode (1 fixed, 2 resizable): the id of its CS2 getter 5308 (it has no 61xx preference getter; 6101 is the brightness level 1..4). */
export const SCREEN_SIZE_KEY = 5308;
/**
 * Values the original holds for the running client only, not in its preferences file: the renderer (6031, taa.G) and anti-aliasing (6016, fp.D) in use.
 * "Accept this setting?" (clientscripts 2700-2705) applies these first and writes the preferred ones (6032 = fp.F, 6024 = fp.y) only on Confirm,
 * so a reload during the countdown starts with the previous setting.
 */
const CURRENT_ONLY = new Set([6031, 6116]);
interface Stored { v: Record<string, number>; quality?: Quality; fps?: boolean; }
const KEY = 'rs623-prefs';

export class ClientPrefs {
  private data: Stored = { v: {} };
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = safeStorage(), private readonly key = KEY) {
    try {
      const raw = this.storage?.getItem(this.key);
      const parsed = raw ? JSON.parse(raw) : undefined;
      if (parsed && typeof parsed === 'object' && parsed.v && typeof parsed.v === 'object') {
        for (const [k, val] of Object.entries(parsed.v)) if (Number.isInteger(Number(k)) && Number.isFinite(val)) this.data.v[k] = val as number;
        // earlier builds kept the screen size under 6101, which is the brightness getter: carry it over once (brightness restarts at its default)
        if (this.data.v[SCREEN_SIZE_KEY] === undefined && (this.data.v['6101'] === 1 || this.data.v['6101'] === 2)) { this.data.v[SCREEN_SIZE_KEY] = this.data.v['6101']; delete this.data.v['6101']; }
        if (typeof parsed.fps === 'boolean') this.data.fps = parsed.fps;
        if (parsed.quality === 'high' || parsed.quality === 'safe') this.data.quality = parsed.quality;
      }
    } catch { /* corrupt or unavailable: defaults */ }
  }
  get(getter: number): number | undefined { return this.data.v[getter === 6116 ? 6124 : getter]; } // at start the AA in use is the preferred one (fp: D = y)
  all(): Record<number, number> {
    const out: Record<number, number> = Object.fromEntries(Object.entries(this.data.v).map(([k, v]) => [Number(k), v]));
    for (const k of CURRENT_ONLY) delete out[k]; // earlier builds stored them
    if (out[6124] !== undefined) out[6116] = out[6124];
    return out;
  }
  set(getter: number, value: number) { if (CURRENT_ONLY.has(getter) || this.data.v[getter] === value) return; this.data.v[getter] = value; this.save(); }
  get quality(): Quality | undefined { return this.data.quality; }
  setQuality(q: Quality) { if (this.data.quality === q) return; this.data.quality = q; this.save(); }
  get fps(): boolean | undefined { return this.data.fps; }
  setFps(on: boolean) { if (this.data.fps === on) return; this.data.fps = on; this.save(); }
  private save() { try { this.storage?.setItem(this.key, JSON.stringify(this.data)); } catch { /* quota/private mode: session only */ } }
}
function safeStorage() { try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; } }

/** The page-wide store. */
export const clientPrefs = new ClientPrefs();
