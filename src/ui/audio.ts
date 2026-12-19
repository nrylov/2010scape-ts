/** Audio stub for milestone 2 (login screen): volume state only, no sound yet. */
class Audio623 {
  static scriptArgCount(_op: number): number | undefined { return undefined; }
  private v = { effects: 127, music: 127, area: 127, voice: 127 };
  runScriptCommand(_op: number, _args: number[]): boolean { return false; }
  setEffectsVolume(n: number) { this.v.effects = n; } setMusicVolume(n: number) { this.v.music = n; }
  setAreaVolume(n: number) { this.v.area = n; } setVoiceVolume(n: number) { this.v.voice = n; }
  getEffectsVolume() { return this.v.effects; } getMusicVolume() { return this.v.music; }
  getAreaVolume() { return this.v.area; } getVoiceVolume() { return this.v.voice; }
}
export { Audio623 };
export const audio623 = new Audio623();
