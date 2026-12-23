import type { ConfigSchema, KeyInfo, MouseInfo, Plugin, PluginContext } from '../api.ts';

/** The server's own idle logout (engine `IDLE_LOGOUT_TICKS` = 1500 cycles): a longer time needs the server to accept it. */
export const SERVER_IDLE_MINUTES = 15;
export const MAX_IDLE_MINUTES = 30;
/** Wait before asking again when the server refused (in combat). */
const RETRY_MS = 10_000;
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'touchmove'] as const;

const schema = [
  { key: 'minutes', type: 'number', label: 'Log out after idle (minutes)', description: `0 = the original behaviour (the server returns you to the lobby after ${SERVER_IDLE_MINUTES} minutes without input). 1 to ${SERVER_IDLE_MINUTES - 1} log out sooner. Above ${SERVER_IDLE_MINUTES} the server has to allow it: one that does not answers "Unknown command: idletimeout" and still logs out after ${SERVER_IDLE_MINUTES}. A phone that suspends the page in the background drops the connection whatever this says.`, default: 0, min: 0, max: MAX_IDLE_MINUTES, step: 1, integer: true },
] as const satisfies ConfigSchema;

/**
 * Idle logout time. Idle is measured on the wall clock, so throttled timers in a background tab cannot stretch it; it is also checked on
 * every server packet, which the browser does not throttle. Keep-alives are the session's job and continue while idle.
 */
export class IdleLogoutPlugin implements Plugin {
  readonly id = 'idle-logout';
  readonly name = 'Idle logout time';
  readonly description = 'Choose how long you can be idle before being logged out to the lobby (up to 30 minutes).';
  readonly version = '1.0.0';
  readonly tags = ['session'];
  readonly enabledByDefault = false;
  readonly config = schema;
  /** Never claims characters: chat typing needs no Enter gate for it. */
  readonly textKeys = false;
  private ctx!: PluginContext;
  private loggedIn = false;
  private lastInput = 0;
  private lastAttempt = 0;
  /** The limit the server has been asked for this login (0 = none, it applies its own). */
  private asked = 0;
  private unlisten?: () => void;

  constructor(private readonly now: () => number = Date.now, private readonly events: () => EventTarget | undefined = () => (typeof window === 'undefined' ? undefined : window)) {}

  private get limit() { return this.ctx.config.minutes as number; }

  start(ctx: PluginContext) {
    this.ctx = ctx;
    this.asked = 0; this.loggedIn = false;
    const target = this.events();
    if (target) {
      const seen = () => this.activity(), opts = { capture: true, passive: true };
      for (const e of INPUT_EVENTS) target.addEventListener(e, seen, opts);
      this.unlisten = () => { for (const e of INPUT_EVENTS) target.removeEventListener(e, seen, opts); };
    }
    if (ctx.world.player().loggedIn) this.onLogin();
  }
  stop() {
    this.unlisten?.(); this.unlisten = undefined;
    if (this.loggedIn && this.asked) this.ctx.interfaces.requestIdleLimit(SERVER_IDLE_MINUTES);
    this.asked = 0; this.loggedIn = false;
  }
  onLogin() { this.loggedIn = true; this.lastInput = this.now(); this.lastAttempt = 0; this.asked = 0; this.askServer(); }
  onLogout() { this.loggedIn = false; this.asked = 0; }
  onConfigChanged() { this.lastInput = this.now(); this.askServer(); }
  onTick() { this.check(); }
  onServerPacket() { this.check(); }
  // Input the plugin host sees (also covers events another listener stops before they reach the window).
  onKeyDown(_: KeyInfo) { this.activity(); }
  onMouse(_: MouseInfo) { this.activity(); }

  /** Input: a deadline that already passed (page was frozen) still counts, then the clock restarts. */
  private activity() { this.check(); this.lastInput = this.now(); }
  private check() {
    this.askServer(); // at login the game frame may not be up yet
    if (!this.loggedIn || !this.limit) return;
    const t = this.now();
    if (t - this.lastInput < this.limit * 60_000 || t - this.lastAttempt < RETRY_MS) return;
    this.lastAttempt = t;
    this.ctx.interfaces.logout();
  }
  /** Only a time beyond the server's own needs the server; going back below it restores the server's value. */
  private askServer() {
    if (!this.loggedIn) return;
    const want = this.limit > SERVER_IDLE_MINUTES ? this.limit : this.asked ? SERVER_IDLE_MINUTES : 0;
    if (want && want !== this.asked && this.ctx.interfaces.requestIdleLimit(want)) this.asked = want;
  }
}
