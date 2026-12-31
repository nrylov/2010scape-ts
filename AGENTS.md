# Agent instructions

The TypeScript browser client for the revision-623 (October 2010) 2010scape
server, and the primary client of the project.

The server repository holds the shared rules: aim, permissions, testing, merging,
deploying and models. Read [its AGENTS.md](../2010scape/AGENTS.md) first; they
apply here. This file adds only what differs for the client.

## Rules

- Every agent that writes code gets its own worktree and branch. The main
  checkout is for merging (and deploying). A new worktree needs `bun install`
  and has no `local/`. Stage explicit paths.
- Source of truth: the original 623 client and cache. Research formats, ids and
  opcodes from the cache, the sibling `2010scape-client` and the server code;
  never guess them. Presentation is part of parity.
- Assets (cache, keys, Jagex data, certificates) stay under ignored `local/`.
- Run typecheck, unit tests, builds and image builds through the server repo's
  limiter: `../2010scape/scripts/dev/heavy.sh <command>`. Not servers or browser
  sessions; at most two browser sessions at a time across both repos (one per
  playtester).
- Models (Claude Code, always pass one): `haiku` for mechanical work, `sonnet`
  for normal work, `opus` for a narrow hard blocker, `fable` only when the owner
  asks and never for browser checks.

## Build and check

```sh
../2010scape/scripts/dev/heavy.sh tools/build.sh       # production build into dist/
../2010scape/scripts/dev/heavy.sh bun run check        # typecheck and unit tests
bun run check:all                                      # plus core WebKit flows (a browser session)
```

Test only what your change could affect: `bun test tests/<file>` and the matching
flow.

## Demo stack and ports

`tools/demo.sh` starts a scratch server (59310/59311, lobby 40007), relay (59320)
and preview (59331) for the flows; `tools/demo-stop.sh` stops it. The ports are
fixed, so **only one demo stack can run at a time**, and it serves the checkout
that started it: do not stop or rebuild one that another agent is using. Other
private servers use 59340-59399. Never use the owner's 43594/40001/43595/43596.

## Deploy

`deploy/k8s/redeploy.sh` builds a commit and rolls it out on OrbStack, warning
players. Run it from the main checkout (it keeps earlier bundles and the leaf key
in `local/k8s/`). See [docs/ORBSTACK.md](docs/ORBSTACK.md) and the server rules
for who may deploy.

## Read when relevant

| Task | Reference |
| --- | --- |
| Delegated work | [docs/WORKER-BRIEF.md](docs/WORKER-BRIEF.md) |
| Goals and gaps | [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md), [docs/PARITY-STATUS.md](docs/PARITY-STATUS.md) |
| Cache, renderer, settings | [docs/CACHE.md](docs/CACHE.md), [docs/RENDERER.md](docs/RENDERER.md), [docs/SETTINGS.md](docs/SETTINGS.md) |
| Mobile, plugins | [docs/LAYOUT.md](docs/LAYOUT.md), [docs/MOBILE-PLAN.md](docs/MOBILE-PLAN.md), [docs/PLUGINS.md](docs/PLUGINS.md) |
