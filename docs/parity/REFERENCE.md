# Reference harness: original 623 client vs ours

The original revision-623 Java client (TeaVM-compiled to JS, WebGL2, from `~/Repositories/2010scape-client`,
read-only; we only `git archive` it) runs against our scratch 623 server so every parity workstream can compare
screenshots of the same state side by side. Nothing here touches the owner's world, pods or ports.

## How it is wired
- Copy: `local/ref-client/` (git archive of the client repo HEAD, node_modules symlinked). Ignored, never committed.
- Inputs (read-only): `~/Repositories/2010scape/local/assets/623client.jar`, `local/cache`, `local/tools` (JDK21 + ASM).
- Keys: public login/js5 moduli from `local/data/rsa.json` (our scratch server) -> `local/ref-client/local/public-keys.json`.
- Host: `127.0.0.1:59340`, one allowed destination `127.0.0.1:59310` (`CLIENT_ALLOW_ANY_TARGET=0`).
- Two edits in the COPY only (the source repo is untouched): `scripts/full-client.ts` accepts a 512-bit login
  modulus (`{128,2048}`; our scratch login key is 512-bit) and imports `FileStore` from
  `~/Repositories/2010scape/packages/cache/src/store.ts` (the server repo moved it from `src/cache/store.ts`).
- Build toolchain (Maven 3.9.9, Gradle 9.4, TeaVM 0.16 `m2` repo, ~850 MB) was copied from the Codex checkout
  `~/Documents/Codex/.../work/client/local/{native-accel,native-toolchain}` into `local/ref-client/local/`;
  `local/ref-build.env` exports `BROWSER_GRADLE`, `BROWSER_MAVEN`, `BROWSER_MAVEN_REPO`. No downloads were needed.

## Run
```
tools/demo.sh                  # scratch stack (server 59310, our preview 59331) if not already up
tools/ref-client.sh build      # one-off, ~4 min (AOT compile); only needed after rsa.json changes
tools/ref-client.sh start      # http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310   (stop|status)
bun tests/ref-shot.ts all      # ref + ours + composites (~5 min). Or: ref | ours | diff
```
Outputs: `local/ref/<case>.png` (original), `local/ours/<case>.png`, `local/diff/<case>.png` (ref left, ours right,
labelled). Fresh random accounts each run. WebKit 1024x768, headless, installed Playwright browser.

## Cases (names are shared by both clients; `n/a` means ours has no such state)
`00-autosetup` (ref only: first-run graphics prompt), `01-login`, `01b-login-filled`, `02-lobby` (ref only: ours
logs straight in), `03-world` (spawn, Lumbridge 3222,3218), `04-tab-00..15` (every side stone; ref = resizable bottom row,
ours = fixed top row 0-7 then bottom row 8-15), `05-chat-typing`, `06-chat-sent`, `07-menu-ground`, `08-menu-object`
(bush), `09-menu-npc` (Hans), `10-walk-mid`, `11-walk-end`, `12-combat-0..3` (rat, hitsplats; captured for ours, NOT yet for ref, see limits).

## Limits
- Layouts differ by design: the original uses Auto Setup -> resizable mode (full-window canvas, stones along the bottom);
  ours renders the fixed-layout frame. Compare content/style per component, not pixel diffs.
- Non-deterministic: random account names, NPC wander (Hans, rats), animation phase, camera/fps counters, hover
  text. Original shows its fps/mem overlay top-right. Fixed `sleep`s, not frame sync; slow runs can mis-time shots.
- Ref NPC targets are found by hover-scanning (30 px grid) the top-left hover text for NPC-verb + yellow name (players read
  `Walk here <name>`; other agents' accounts share the scratch world). Hans is found reliably; the small rats are NOT
  (grid too coarse), so `12-combat-*` is missing for ref (logged, skipped). Next step: finer scan near the ground
  or walk to a known tile. `ONLY=combat bun tests/ref-shot.ts ref` re-runs just login + combat; `DEBUG_SCAN=1` logs hits. Ours uses
  `tileToScreen` on Hans/rat via the `__view` debug hooks, so both clients may pick different NPCs.
- Object/ground menu points are fixed pixel coordinates tuned on the original at spawn.
- Software/GPU: headless WebKit WebGL2 on this Mac only; no claim about phone/GPU performance or timing parity.
- Typing: the original needs the chat line focused; Enter alone opens Quick Chat.
- The reference engine is the shipped build (not modified) so it also carries that repo's overlays (fps text, sound,
  tools buttons). Re-run `build` after changing `local/data/rsa.json`.
