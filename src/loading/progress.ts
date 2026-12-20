/**
 * Boot stage machine of the original 623 client: the `fc` stages run by `cr.a(byte)` and labelled by `fp.g(int)`.
 * Stage table (`fc.<clinit>`): index, label (`wr.u` "Checking for updates - " / `wr.v` "Fetching Updates - "), start % (`fc.k`),
 * end % (`fc.a`), percent appended (`fc.l`, always true here) and interpolated (`fc.h`: shown % = k + progress * (a - k) / 100).
 * `fp.g` text rule: on the tick a stage completes the text is the finished stage's label + its end %; while a stage runs its label +
 * the current % (interpolated stages) or the last shown % (the others keep the previous value).
 * Our boot work is mapped onto these stages by src/main.ts (cache index, loading screens, reference tables, then the login interface,
 * title scene and its models/textures under "Fetching Updates"). AGPL-3.0-only.
 */
export const CHECKING = 'Checking for updates - ', FETCHING = 'Fetching Updates - ';
/** [label, k, a, interpolated] for stages 0..21 (fc.n .. fc.J). */
export const BOOT_STAGES: ReadonlyArray<readonly [string, number, number, boolean]> = [
  [CHECKING, 0, 1, false], [CHECKING, 2, 2, false], [CHECKING, 2, 3, false], [CHECKING, 3, 3, false], [CHECKING, 3, 4, false],
  [CHECKING, 4, 4, false], [CHECKING, 4, 4, false], [CHECKING, 4, 5, false], [CHECKING, 5, 98, true], [CHECKING, 99, 99, false],
  [CHECKING, 100, 100, false], [FETCHING, 0, 92, true], [FETCHING, 92, 92, false], [FETCHING, 92, 93, false], [FETCHING, 94, 95, false],
  [FETCHING, 96, 97, false], [FETCHING, 97, 97, false], [FETCHING, 97, 97, false], [FETCHING, 98, 98, false], [FETCHING, 100, 100, false],
  [FETCHING, 100, 100, false], [FETCHING, 100, 100, false],
];
export const LAST_STAGE = BOOT_STAGES.length - 1;

export interface BootStageView { stage: number; text: string; percent: number; stageStartMs: number }

export class BootProgress {
  /** current stage (`fk.l`) */
  private stage = 0;
  /** stage seen by the previous tick (`fc2` in fp.g) */
  private ticked = 0;
  /** 0..100 progress of the current stage (`cr.a` return value) */
  private fraction = 0;
  /** shown percent (`no.G`) and text (`j.d`) */
  private shown = 0;
  private text = CHECKING + '0%';
  private startedAt = 0;
  readonly log: { stage: number; atMs: number }[] = [];
  constructor(private readonly now: () => number = () => performance.now()) { this.startedAt = this.now(); this.log.push({ stage: 0, atMs: this.startedAt }); }

  get current() { return this.stage; }
  /** Moves to stage `s` (never backwards; skipped stages are passed through in order like the original's one-per-tick advance). */
  enter(s: number) {
    s = Math.min(LAST_STAGE, Math.max(0, s | 0));
    if (s <= this.stage) return;
    this.stage = s; this.fraction = 0; this.startedAt = this.now();
    this.log.push({ stage: s, atMs: this.startedAt });
  }
  /** Progress 0..1 of the current stage (only shown for interpolated stages); never decreases within a stage. */
  report(f: number) { const v = Math.floor(Math.min(1, Math.max(0, f)) * 100); if (v > this.fraction) this.fraction = v; }

  /** One label tick (`fp.g`): call once per drawn loading frame. */
  tick(): BootStageView {
    const st = BOOT_STAGES[this.stage];
    if (this.stage !== this.ticked) {
      const done = BOOT_STAGES[this.ticked];
      this.text = done[0] + done[2] + '%'; this.shown = done[2];
      this.ticked = this.stage;
    } else {
      if (st[3]) this.shown = st[1] + Math.floor(this.fraction * (st[2] - st[1]) / 100);
      this.text = st[0] + this.shown + '%';
    }
    return { stage: this.stage, text: this.text, percent: this.shown, stageStartMs: this.startedAt };
  }
}
