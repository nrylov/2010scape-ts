# Persistent game cache

Goal: the device downloads the game cache (the JS5 archives/groups the original client fetches) once, keeps it, and later visits use it from
local storage. Only the signed master table, groups whose reference-table CRC/version changed, and the page itself cross the network.

## What is stored where

| What | Where | Notes |
| --- | --- | --- |
| JS5 groups and archive reference tables (config, sprites, models, textures, maps, music, CS2/interfaces ...) | **OPFS** (Origin Private File System) directory `.2010scape/`: `main_file_cache.dat2` + `main_file_cache.idx0..255` in the **genuine Jagex store format** (`src/cache/jagex-store.ts`) | primary on every browser with OPFS sync access handles (Safari/iOS 16.4+, Chrome/Android, desktop Chrome/Edge/Firefox/Safari). Read/written by a dedicated worker (`storage-worker.ts`) |
| same | **a folder the user picked** (File System Access API, Chromium desktop only, "Use a folder on disk" in the cache panel) | same file layout, so the folder is visible in Finder (e.g. `~/.2010scape`); handle kept in IndexedDB `2010scape-cache-meta`, permission re-requested after a browser restart (one click) |
| same | **IndexedDB** `2010scape-js5` (`src/cache/idb-store.ts`) | fallback where OPFS is unavailable or fails (Safari/Firefox Private Browsing ...) |
| generated material textures | IndexedDB `2010scape-derived`, tied to the build's chunk hash | unchanged (`src/cache/derived.ts`) |
| the client itself: hashed `/assets/*` bundles + workers, `/mobile-assets/*`, page/manifest/config.json fallback | **Cache Storage** `rs623-assets-v1`, `rs623-shell-v2` via the service worker `public/sw.js` | hashed names are immutable: cache first, never revalidated; page and `config.json` are network first (3 s) |

**A browser cannot write to `~/.2010scape` (or any real folder) silently.** OPFS files are real files but live inside the browser profile
(on macOS under `~/Library/WebKit/<app>/WebsiteData/...` or the Chrome profile; on iOS/Android in the app sandbox), not in the home directory.
Only the user-picked folder (Chromium desktop, one click, `showDirectoryPicker`) puts the cache where Finder shows it; Safari, Firefox,
iOS and Android browsers have no picker. "Export cache" downloads the directory as one tar (`2010scape-cache.tar`, the genuine files inside),
"Import cache" restores it, so a cache can be moved between devices or unpacked next to the tools' `local/cache`.

Format details: 520-byte sectors (8-byte header: group id, part, next sector, archive) in `.dat2`; `.idx<N>` has 6 bytes per group (length,
first sector); `idx255` holds the reference tables without a revision trailer, every other group is stored with the 2-byte revision trailer
(`version & 0xffff`) the original client writes. `tests/jagex-store.test.ts` reads the genuine `local/cache` of the server checkout with it
(reference table decodes, 40 groups pass their table CRC and revision). Writes append (or rewrite in place when the group needs the same
number of sectors); a group that grew leaves its old sectors unused (`wasted` in the status). Export + import compacts it.

## Flow

1. `initialise()`: the signed master table (255/255, ~1.3 kB, RSA + whirlpool verified) is **always** fetched: it is the only way to learn what changed.
2. Every group lookup: stored copy -> accepted only when its revision trailer equals the reference entry's version **and** CRC32 equals the
   entry's CRC (network copies also pass whirlpool before being stored). Otherwise (missing, other revision, damaged) the group is requested
   from the server, verified, then written through. Reads are on demand; the store keeps no copy in RAM.
3. Decoded groups are held in a byte-bounded LRU per repository (main: 128 MB desktop / 24 MB mobile; each scene worker 64 / 16 MB), evicted
   groups come back from the store, never the network.
4. Unavailable storage never breaks the game: quota errors stop writes (reads keep working), a locked store (second tab owns the files) or a
   stalled worker means network-only, a failed backend falls back OPFS -> IndexedDB -> none.

Interface preloading (`src/ui/preload.ts`): the interface runtime awaits one group at a time, so a cold interface cost one round trip per script,
sprite and enum. In the lobby (or with a direct login) `UiPreloader.gameFrame` walks the interfaces the server opens at entry (components -> hook scripts -> called
scripts, sprites, fonts, enums) with 48 requests in flight, plus the ids only running scripts reveal (`src/ui/login-extras.ts`); any other interface is walked when
its open packet arrives. The group LRU is bounded by bytes with a 2048-group ceiling on the main thread (it was 256 groups, fewer than the game frame reads).

WebKit runs the storage inside the scene worker (`src/workers/shared.ts`, `src/cache/storage-host.ts`): with a separate storage worker beside it the page
deadlocked in the JavaScript engine's garbage collector in 3 of 10 boots (`tests/boot-loop.ts`), 0 of 14 with one worker. Other browsers keep `storage-worker.ts`.

Multiple tabs: OPFS sync handles are exclusive, so one tab owns the file cache; another tab starts on the network alone (reported as
`locked`), it never makes a second copy. A reloading page retries the lock for ~1.5 s while its predecessor's worker shuts down.

## Controls

- `?clearcache=1` empties every cache (files, IndexedDB, derived textures, `rs623-*` Cache Storage) before the game starts and removes the parameter. `?nocache` runs without the store.
- Cache panel (`src/cache/panel.ts`): mobile **More -> Cache storage...**, desktop **Ctrl+Shift+K**, or `__cachePanel()`. Status line (backend, bytes, persistence, site usage), clear, export, import, folder on disk.
- `navigator.storage.persist()` is requested at start; the result is in the panel and the diag beacon.
- Diag beacon `k:"cache"` (after the login screen): `backend` (opfs/fsa/idb/none), `bytes`, `wasted`, `persisted`, `usage`, `quota`, `full`, `locked`, `reason`, `folderPerm`, read/write/reject/error counts, repository network/stored counters.
- `window.__cacheManage` (cacheInfo, describe, exportCache, importCache) and `window.__js5.stats` / `.storeStats`.

## Measurements (scratch stack on 59850-59853, WebKit 2388 via Playwright, `tests/cache-net.ts`)

Login screen, desktop (1024x768; animated title scene included):

| | before (IndexedDB store, no SW) | after |
| --- | --- | --- |
| cold JS5 | 815 requests, 2.99 MB | 815 requests, 2.99 MB (stored: 3.7 MB data file) |
| warm JS5 | 3 requests, 3.0 kB (master table) | 3 requests, 3.0 kB |
| warm static HTTP (server log) | 9 requests incl. `main-*.js` 720 kB + `index-*.js` 320 kB + worker 179 kB = **1.22 MB every reload** | 4 requests, **7.8 kB**: page, manifest, `config.json`, `sw.js` check (first warm reload also `mobile-assets/manifest.json`) |

In the world (login, Lumbridge, 3 s after the first frame): cold 3.2k JS5 requests / 5.5 MB; warm reload 3 requests / 3.0 kB (a second reload
sometimes fetches 2-3 groups the first visit had not reached yet: they are stored afterwards). Mobile layout (iPhone UA, login screen): cold 235 requests /
2.5 MB, warm 3 / 3.0 kB, static 7.8 kB. "before" HTTP numbers are what Playwright's cache-less WebKit does; real browsers honour the
`immutable` header, iOS Home Screen apps and private tabs do not reliably, which is why the service worker keeps them regardless.
JS5 request counts include the 4-byte keep-alive `6,0,0,0` frame once per socket. Not measured: physical devices, Chrome/Android, the folder backend in a real browser.

## Tests

`bun test tests/jagex-store.test.ts tests/cache-files.test.ts` (format, genuine-cache compatibility, short reads/writes, File System Access
buffering, tar). `bun tests/cache-flow.ts [BASE]` (WebKit, persistent profile): cold, warm (network 0, master only), a group with a changed
revision (exactly 1 refetch, stored afterwards), a damaged group (CRC rejected, refetched), export + clear + import, `?clearcache=1`, and the
IndexedDB fallback of an ephemeral context (no OPFS there, like Private Browsing). `bun tests/cache-net.ts [--mobile] [--world] [--urls]`
prints the bytes/requests table (set `ACCESS_LOG` + `WWW_DIR` with a proxy run with `LOG_ALL=1` for server-side counts).

## Entity models (pop-in)

An actor / effect model is a chain of cache groups (definition, models, textures; sequences, frame sets, frame bases), each a round trip when cold,
so independent steps are requested together: all slots and part models of a player, NPC parts, the movement set's sequences beside the model,
frame bases of a frame set, a spot animation's sequence and model. The wearable-item list (every item group) is scanned once per cache, a few
seconds after the world is up. `bun tests/popin-bench.ts --dist=<build> --relay=<scratch relay> [--rtt=60] [--stages] [--hitches]` measures
announce-to-model times (WebKit).

## Spell and ammunition graphics
`src/effects/prefetch.ts` downloads everything any spot animation / projectile needs into the persistent store, starting 6 s after world entry:
4437 groups, ~5 MB, about 27 s at 60 ms round trip, ids taken alternately from both ends. Nothing is decoded into memory and it does nothing
without a persistent store (the first use then still costs its round trips). WebKit, 26 spell / arrow graphics, cold cache, 60 ms round trip,
time until the model can be drawn: before p50 131 ms / max 318 ms; after the prefetch finished p50 6 ms / max 28 ms (10 s after entry, while
it still runs: p50 4 / max 106).

## Not done / limits

- The cache fills on demand (what you play); there is no background download of the whole 173 MB cache (an opt-in prefetch would be the next step).
- No compaction in place; no per-entry eviction when the origin is over quota (writes just stop; clear or export/import).
- iOS may evict site storage after ~7 days without use unless `persist()` is granted (Home Screen apps are exempt); the cache then re-downloads once.
- Deploying: the proxy changes (ETag/304 for non-hashed files, `LOG_ALL`) need a proxy restart; `sw.js` and the bundles are static files, `tools/official.sh deploy` suffices.
