# Worker brief (read first; keep reading small)

Project: TypeScript browser client for the revision-623 2010scape server, in this repo (~/Repositories/2010scape-web).
Goal: functional parity with the regular (original Java) 623 client. Requirements: docs/REQUIREMENTS.md. Status/gaps: README.md.
Efficiency policy (follow it): ~/Repositories/2010scape/docs/agent-efficiency.md. Search before reading, read ranges, no whole-repo dumps, do not repeat passing checks.

## Hard rules
- Never touch ~/Repositories/2010scape or other repos (read-only reference only). Never use ports 43594/40001/43595/43596.
- Assets (cache, keys, Jagex data) never enter git; they live under ignored local/. Commit only paths you own/edited, with explicit `git add <paths>` (never `-A`), message ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Several agents share this one checkout concurrently. Edit shared files (src/game-view.ts, src/main.ts, src/ui/Rs623Ui.ts) only with small surgical Edit calls on unique strings, never by rewriting the whole file; re-read the lines right before editing.
- Build with `tools/build.sh` (locked, serialised); never run `vite build` directly. Test against the running stack: preview http://127.0.0.1:59331 (relay 59320, scratch 623 server 59310; start with tools/demo.sh only if `curl localhost:59331` fails). Do not stop/restart the stack. Extra ports only in 59340-59399.
- Tests: Playwright WebKit using the local build (see tests/demo-flow.ts, tests/ui-flow.ts, tests/fps.ts for the pattern; the browser is already installed, never download). Typecheck with `bunx tsc --noEmit`. Unit tests with `bun test tests/<file>`.
- Source of truth is the original 623 client behaviour/cache. Research, don't reconstruct: derive formats/ids/opcodes from the cache and from ~/Repositories/2010scape-client (docs/, src/, the decompiled references described there) and ~/Repositories/2010scape (server code, docs/protocol-623.md). Never guess ids.
- Presentation is part of parity: animations, facing, timing, text rendering, cursors.

## Report (concise, <=40 lines)
Changed files, what you verified and how (screenshot paths under local/, numbers), what is still wrong or unverified, blockers with evidence. Do not claim unverified things.
