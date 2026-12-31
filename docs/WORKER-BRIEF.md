# Worker brief (read first; keep reading small)

Read [AGENTS.md](../AGENTS.md): worktree, assets, ports, limiter, build and check
commands. Goal: functional parity with the original 623 Java client
([REQUIREMENTS.md](REQUIREMENTS.md), gaps in [PARITY-STATUS.md](PARITY-STATUS.md)).
Efficiency policy: [agent-efficiency.md](../../2010scape/docs/agent-efficiency.md).
Search before reading, read ranges, no whole-repo dumps, do not repeat passing checks.

## Working

- Work only in the worktree you were given. Treat the server and reference
  repositories as read-only unless your task includes server changes, which then
  go in a server worktree.
- Edit shared files (`src/game-view.ts`, `src/main.ts`, `src/ui/Rs623Ui.ts`) with
  small targeted edits; they are merge hotspots.
- Build with `tools/build.sh` (locked, serialised); never run `vite build` directly.
- Test against the demo stack (preview http://127.0.0.1:59331; start it with
  `tools/demo.sh` only if nothing answers there). It serves the checkout that
  started it, so check that it is yours before trusting a browser result.
- Browser tests: Playwright WebKit with the already installed browser, never
  download one (see `tests/demo-flow.ts`, `tests/ui-flow.ts`, `tests/fps.ts`).
  Typecheck with `bunx tsc --noEmit`; unit tests with `bun test tests/<file>`.

## Report (concise, <=40 lines)

Changed files, what you verified and how (screenshot paths under `local/`,
numbers), what is still wrong or unverified, blockers with evidence. Do not claim
unverified things.
