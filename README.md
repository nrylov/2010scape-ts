# 2010scape-web

TypeScript browser client for the revision-623 2010scape server. See docs/REQUIREMENTS.md and the research report
in ~/Repositories/2010scape-client-research/REPORT.md. License: AGPL-3.0-only (code under src/cache and src/net is
copied from the project-authored 2010scape-client, itself AGPL-3.0).

## Milestone 1 probe (JS5 + cache)
`bun tools/js5-probe.ts <host> <port> <rsa.json>` does the real 623 JS5 handshake over TCP, verifies the RSA/Whirlpool
signed master index, fetches every archive's reference table (CRC + Whirlpool checked) and decodes sampled groups.
Test server: a scratch copy of 2010scape HEAD under local/server-src (git archive, ignored) with its own fresh
keys/data dir, on ports 59310/59311 (it also binds 40000+WORLD_ID=40007). Never use the owner's ports.
