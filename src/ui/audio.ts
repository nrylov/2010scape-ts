/**
 * Audio preferences and CS2 audio ops (3200-3209) for the UI runtime. Holds the volume preferences (ig.c.G effects,
 * ig.c.J music, ig.c.l area, ig.c.bb voice, ig.c.N login music) with the clamps of the setters in ot.java, and delegates
 * playback to the audio engine (src/audio) once one is attached. Without an engine (tests, headless) the preferences
 * still hold their values and the play requests report "not handled" so the caller counts them.
 */
import type { AudioEngine } from "../audio/engine";

const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v | 0));

/** Setter -> getter command pairs of the volume preferences (6018/6118 effects, 6019/6119 music, 6020/6120 area, 6037/6142 voice, 6038/6143 login). */
export const AUDIO_PREFS: ReadonlyMap<number, number> = new Map([[6018, 6118], [6019, 6119], [6020, 6120], [6037, 6142], [6038, 6143], [6017, 6117]]);

class Audio623 {
  static scriptArgCount(_op: number): number | undefined { return undefined; }
  private v = { effects: 127, music: 127, area: 127, voice: 127, login: 127, stereo: true };
  private engine: AudioEngine | undefined;
  /** A volume preference changed (setter command, clamped value): lets the login-screen preference store follow. */
  onChange?: (setter: number, value: number) => void;

  /** Attach the engine and push the stored preferences into it. */
  attach(engine: AudioEngine) {
    this.engine = engine;
    engine.setEffectsVolume(this.v.effects); engine.setMusicVolume(this.v.music); engine.setAreaVolume(this.v.area);
    engine.setVoiceVolume(this.v.voice); engine.setLoginVolume(this.v.login); engine.setStereo(this.v.stereo);
  }
  get attached() { return this.engine !== undefined; }

  runScriptCommand(op: number, args: number[]): boolean { return this.engine ? this.engine.runScriptCommand(op, args) : false; }

  setEffectsVolume(n: number) { n = clamp(n, 127); if (n === this.v.effects) return; this.v.effects = n; this.engine?.setEffectsVolume(n); this.onChange?.(6018, n); }
  setMusicVolume(n: number) { n = clamp(n, 255); if (n === this.v.music) return; this.v.music = n; this.engine?.setMusicVolume(n); this.onChange?.(6019, n); }
  setAreaVolume(n: number) { n = clamp(n, 127); if (n === this.v.area) return; this.v.area = n; this.engine?.setAreaVolume(n); this.onChange?.(6020, n); }
  setVoiceVolume(n: number) { n = clamp(n, 127); if (n === this.v.voice) return; this.v.voice = n; this.engine?.setVoiceVolume(n); this.onChange?.(6037, n); }
  setLoginVolume(n: number) { n = clamp(n, 127); if (n === this.v.login) return; this.v.login = n; this.engine?.setLoginVolume(n); this.onChange?.(6038, n); }
  setStereo(on: boolean) { if (on === this.v.stereo) return; this.v.stereo = on; this.engine?.setStereo(on); this.onChange?.(6017, on ? 1 : 0); }
  getStereo() { return this.v.stereo; }
  getEffectsVolume() { return this.v.effects; } getMusicVolume() { return this.v.music; }
  getAreaVolume() { return this.v.area; } getVoiceVolume() { return this.v.voice; } getLoginVolume() { return this.v.login; }

  /** Apply a preference by its getter command (6118..6143), e.g. from the login-screen preference store. */
  applyGetter(getter: number, value: number): boolean {
    switch (getter) {
      case 6118: this.setEffectsVolume(value); return true;
      case 6119: this.setMusicVolume(value); return true;
      case 6120: this.setAreaVolume(value); return true;
      case 6142: this.setVoiceVolume(value); return true;
      case 6143: this.setLoginVolume(value); return true;
      case 6117: this.setStereo(value !== 0); return true;
    }
    return false;
  }
  /** Read a preference by getter command. */
  getter(getter: number): number | undefined {
    switch (getter) { case 6118: return this.v.effects; case 6119: return this.v.music; case 6120: return this.v.area; case 6142: return this.v.voice; case 6143: return this.v.login; case 6117: return this.v.stereo ? 1 : 0; }
    return undefined;
  }
}
export { Audio623 };
export const audio623 = new Audio623();
