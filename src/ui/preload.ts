/**
 * Fetches everything an interface needs before it is opened. The interface runtime runs one script at a time and awaits each cache group it
 * meets, so an interface opened cold costs one server round trip per script, sprite and enum, one after the other; the original client has
 * these archives on disk completely. This walks the same graph in parallel: interface group -> hook scripts -> called scripts, sprites,
 * fonts and models of the components, plus the config groups the scripts read (login-extras.ts lists what only running them reveals).
 */
import type { ScriptCache, ClientScript } from './script.ts';
import { ScriptRepository } from './script.ts';
import { WidgetRepository } from './widget.ts';
import { LOGIN_EXTRAS, LOGIN_INTERFACES, TITLE_EXTRAS } from './login-extras.ts';

const CALL_SCRIPT = 40, PUSH_INT = 0, GET_VARBIT = 25, SET_VARBIT = 27, ENUM_VALUE = 3408;
export interface PreloadStats { interfaces: number; groups: number; failed: number; ms: number; }

export class UiPreloader {
  readonly stats: PreloadStats = { interfaces: 0, groups: 0, failed: 0, ms: 0 };
  private readonly done = new Set<string>();
  private readonly waiting: (() => void)[] = [];
  private active = 0;
  /** `parallel`: requests in flight; the game's own requests share the connection. */
  constructor(private readonly cache: ScriptCache, private readonly widgets = new WidgetRepository(cache), private readonly scripts = new ScriptRepository(cache), private readonly parallel = 48) {}

  private async once(archive: number, group: number, load: () => Promise<unknown> = () => this.cache.files(archive, group)): Promise<void> {
    const k = `${archive}:${group}`; if (group < 0 || this.done.has(k)) return;
    this.done.add(k);
    if (this.active >= this.parallel) await new Promise<void>(r => this.waiting.push(r)); else this.active++;
    try { await load(); this.stats.groups++; } catch { this.stats.failed++; this.done.delete(k); } // a hint only: the runtime asks again and reports real errors
    finally { const next = this.waiting.shift(); if (next) next(); else this.active--; }
  }
  private async script(id: number): Promise<void> {
    let s: ClientScript | undefined;
    await this.once(12, id, async () => { s = await this.scripts.load(id); });
    if (!s) return;
    const jobs: Promise<void>[] = [];
    s.opcodes.forEach((op, i) => {
      const v = s!.intOperands[i];
      if (op === CALL_SCRIPT) jobs.push(this.script(v));
      else if (op === GET_VARBIT || op === SET_VARBIT) jobs.push(this.once(22, v >>> 10));
      else if (op === PUSH_INT && s!.opcodes[i + 2] === ENUM_VALUE) jobs.push(this.once(17, v >>> 8)); // enum(key type, value type, id, key) with a constant id and a one-instruction key
    });
    await Promise.all(jobs);
  }
  /** One interface group and everything its components name. */
  async open(group: number): Promise<void> {
    let defs: Awaited<ReturnType<WidgetRepository['group']>> | undefined;
    await this.once(3, group, async () => { defs = await this.widgets.group(group); });
    if (!defs) return;
    this.stats.interfaces++;
    const jobs: Promise<void>[] = [];
    for (const w of defs.values()) {
      for (const h of w.hooks) if (h && typeof h[0] === 'number' && h[0] >= 0) jobs.push(this.script(h[0]));
      if (w.type === 5 && w.sprite >= 0) jobs.push(this.once(8, w.sprite));
      if (w.type === 4 && w.font >= 0) jobs.push(this.once(13, w.font), this.once(8, w.font));
      if (w.type === 6 && w.model >= 0 && (w.modelFlags & 3) !== 0) jobs.push(this.once(7, w.model));
    }
    await Promise.all(jobs);
  }
  /** The login screen and what its scripts fetch only once Log In is pressed: without these a dead server leaves "Logging in" up. */
  async titleAssets(): Promise<void> {
    await Promise.all([this.open(744), ...TITLE_EXTRAS.flatMap(([a, ids]) => ids.map(g => a === 12 ? this.script(g) : this.once(a, g)))]);
  }
  /** The game frame: every interface the server opens at world entry. Started in the lobby (or with a direct world login). */
  async gameFrame(): Promise<void> {
    const t0 = performance.now();
    await Promise.all([...LOGIN_INTERFACES.map(g => this.open(g)), ...LOGIN_EXTRAS.flatMap(([a, ids]) => ids.map(g => a === 12 ? this.script(g) : a === 3 ? this.open(g) : this.once(a, g)))]);
    this.stats.ms = Math.round(performance.now() - t0);
  }
}
