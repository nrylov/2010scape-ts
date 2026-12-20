# Skilling / action animations (continuity)

Symptom: chopping showed the chop, dropped to the stand pose (worn weapon visible), chopped again; fishing restarted at frame 0 on
every server resend.

## Original client (decompiled 623, `local/reference/623-cfr`)
- Mask 0x4 (players) / NPC equivalent -> `jfa.a(by, int[4] ids, delay, kfa)`:
  - same four ids as the current `oc[]` and the action is still active (`Wb != -1`): sequence replay mode (`wt.n`, seq op 11, default 2):
    1 = restart (frame 0, cycle 0, loops 0, new delay), 2 = only `yc = 0` (loop counter reset; frame keeps advancing), 0 = nothing.
  - otherwise priority (`wt.i`, op 5) is compared per slot, but `oc[i] == -1` in any slot always accepts; `hb = delay` (client cycles).
  - `cr.a`: a different `oc[0]` starts the sequence (`yb = vc = yc = 0`), id -1 clears it.
- Per cycle (`il.java`): `++vc; if (z[yb] < vc) { ++yb; vc = 1 }`; at the end of the frames `yb -= loopOffset (wt.g); ++yc;`
  stop (`Wb = -1`, stand/walk render set again) when `yc >= maxLoops (wt.o, default 99)` or `yb` is out of range (loopOffset -1 = play once).
  Restart frame = `n - loopOffset`.
- Primary pose = the action seq when `hb == 0` (rda: `wt2 = Wb != -1 && hb == 0`); the stand/walk seq (`Tb`) is only the secondary
  one and is dropped while standing (`fb`). Movement precedence (`wt.k`, op 9): 1 = paused while walking, 3 = cancelled.
- Cache values (rev 623): chop 867..879/2846: 31 cycles/pass, loopOffset 10 = 10 frames, maxLoops 4, replay 1 (a pass of 620 ms, 4 passes
  2480 ms; server resends every 4 ticks = 2400 ms, so it never ends); fishing net/cage/harpoon 618-621: ~150-180 cycles/pass,
  3-4 passes, replay 2; fishing rod 622/623: replay 2. Server cadence (read-only): woodcutting resends every 4 ticks, fishing every 5.

## Ours (was wrong)
Every mask version restarted the sequence, played it exactly once (`seqFrameAt(..., looping=false)`, no loopOffset/maxLoops) and
then showed the stand pose until the next resend (chop 620 ms played + 1780 ms stand). Fishing restarted at frame 0 on each resend.
Delay, replay mode, loops and movement precedence were ignored.

## Fix
`src/render/actors/anim.ts`: `Seq` now decodes ops 5/9/10/11; `actionCycles`, `actionFrameAt` (loop/maxLoops timeline) and
`replayStart` (replay modes). `src/render/actors/index.ts`: re-sent same id while active applies the replay mode; delay holds the stand
pose; walkPrecedence 1 pauses / 3 cancels; hand-override model (weapon hidden by the sequence) preloaded when the seq loads.
Not handled: ids in slots 1-3 and the priority comparison (server sends one id), `standPrecedence` (op 10), interleaved sequences.

## Verification
- `bun test tests/action-anim.test.ts tests/actor-anim.test.ts` (timeline, replay modes, 4-tick chop / 5-tick fishing cadence on real cache seqs).
- `bun tests/skilling-anim-flow.ts <base> chop|net|bait` (WebKit, per-frame sample of the self actor's seq id/frame/hand override):
  zero stand-pose samples between action samples and zero mid-sequence restarts for chop 879, net 621 and bait 623.
- Reference capture: `tests/skilling-anim-ref.ts` (original client, screenshot burst); the ref swing frames are contiguous too.
  Cage/harpoon spots were not reachable on the scratch world (spawned Catherby/Draynor spots are net/bait); they share seqs 618-620
  with the same replay/loop data and are covered by the unit tests only.
