# Testing without a browser, or with less drawing

Dev tooling for private test servers only. Nothing here is in the built client (Vite bundles from the HTML entries; `tools/` is not
imported by `src/`). Never point it at the owner's server or live saves.

## Which to use

| Check | Use |
| --- | --- |
| Quest and skill logic, dialogue, inventory, shops, bank, drops, chat, logout and relog | headless client |
| The same, but clicks must land on the real model, or a screenshot is needed now and then | browser with `&draw=0` |
| Picking, rendering, animation, graphics, sounds, layout, mobile, loading screens, frame rate | normal browser |

## Measured (2027-01-02, one character idle in Lumbridge, load average 41-52)

| | CPU (cores) | Memory | Processes |
| --- | --- | --- | --- |
| WebKit, every frame drawn | 0.72 | 3.4 GB footprint (3.3 GB RSS) | 5 |
| WebKit, `draw=2` | 0.61 | 3.4 GB | 5 |
| WebKit, `draw=0` | 0.60 | 3.1 GB | 5 |
| Headless driver | 0.19 | 85 MB footprint (430 MB RSS) | 1 |

One sample each on a busy Mac (`footprint`, and CPU time over 40 s), so read them as rough. The server and relay cost the same either
way and are not counted. `draw=0` saves little (about a sixth of the CPU, a tenth of the memory): the scene, textures, actor poses and
the 2D interface stay. The headless client is the one that saves resources.

## Stack

A private server and relay as for any playtest (pick free ports; new keys with `bun scripts/keys.ts` in a server worktree). The
headless client needs no build and no preview server.

```sh
# server worktree, with LOCAL_PATH, DATA_PATH, CACHE_PATH, XTEA_PATH set to private / read-only paths
PORT=45710 HTTP_PORT=45711 WORLD_ID=54 bun packages/server/src/main.ts
# client checkout
TARGET=127.0.0.1:45710 RELAY_PORT=45720 RSA_JSON=<data>/rsa.json bun tools/relay.ts
RELAY=http://127.0.0.1:45720 NAME=tester PORT=45730 bun tools/headless/driver.ts
```

A world's lobby listens on 40000 + `WORLD_ID`, so choose an id nobody else uses.

## Headless driver

`tools/headless/client.ts` runs the client's own session, cache, interface runtime, widget input and scene-menu code in Bun; the DOM is
replaced by canvases that draw nothing (`tools/headless/dom.ts`). Every packet is built by client code.

Like the browser driver, it takes the body of an async function over HTTP. `//2` at the start uses a second character (`NAME2`).

```sh
curl -s --data-binary 'return [h.me(), await h.npcs(), h.dialogue()]' http://127.0.0.1:45730/
curl -s --data-binary 'await h.npc("Cook", "Talk-to"); await h.wait(3000); return h.dialogue()' http://127.0.0.1:45730/
```

| Call | Does |
| --- | --- |
| `h.me()`, `h.chat(n)`, `h.open()` | position, chatbox lines, open interfaces |
| `h.npcs(r)`, `h.locs(r, name?)`, `h.ground(r)`, `h.players()` | what is nearby |
| `h.npc(name, option?)`, `h.loc(name, option?, x?, y?)`, `h.take(name)`, `h.player(name, option?)` | menu option on it (no option = left click) |
| `h.walk(x, y)` | Walk here, waits for arrival |
| `h.dialogue()`, `h.continue(optionText?)` | chatbox dialogue |
| `h.inv()`, `h.item(name, option?)`, `h.use(item, otherItem?)` | inventory. `h.use(item)` alone selects it; then `h.npc(x, 'Use')` |
| `h.widgets(group)`, `h.texts(group)`, `h.search(regex)`, `h.click(group, textOrComponent, option?)` | any interface; `"8[19]"` picks child 19 of component 8 (`h.click(271, "8[19]")`) |
| `h.type(text)`, `h.key(code)` | typing (public chat, amount prompts) |
| `h.command(text)` | developer console (rights 2) |
| `h.logout()`, `h.drop()`, `connect(slot, name?)` | log out, cut the connection, log in again |
| `h.sent`, `h.console`, `warnings` | last client packets, console replies, client warnings |

New accounts are admins (rights 2): log out and set rights 0 in the private save before playing as a player. After `h.drop()` the
character stays in the world for a while and the name cannot log in.

Options: `HEADLESS_FRAME_MS` (default 100) is how often the interface is laid out; `HEADLESS_VERBOSE=1` prints client logs.

## Browser: `&draw=N`

With `?debug&draw=0` the 3D view draws its first picture and then stops; `draw=2` draws twice a second. Actors, camera, matrices and
roofs are still updated every frame, so picking and clicks are unchanged. Switch at run time, for example around a screenshot:

```js
window.__scene.drawFps = undefined; // every frame again; wait two frames, then shoot
window.__scene.drawFps = 0;
```

## What the headless client cannot catch

- Picking: it names the entity and asks the client for its menu. A thing that cannot be clicked (hidden behind a wall, wrong model or
  clickbox, outside the view) still works here.
- Rendering, models, animations, graphics, overhead text, hitsplats, minimap, camera, sounds and music.
- Interface appearance: overlap, clipping, wrong sprites, missing models. Texts and options are read from the widgets.
- Timing tied to drawing, loading screens, layout, mobile, frame rate.
- Anything `src/game-view.ts` does: the headless client wires the same modules itself, so a fault in that wiring (camera packets,
  appearance previews, world map, plugins) needs the browser.
- Scene lookups are simplified: locs (bridge decks included) and NPCs on the player's plane only, and instanced (composed) regions are not composed.

## Checks

```sh
RELAY=http://127.0.0.1:45720 ../2010scape/scripts/dev/heavy.sh bun tests/headless-flow.ts      # headless client
bun tests/draw-flag-flow.ts http://127.0.0.1:45731/                                             # draw=0 picks and clicks the same (a browser session)
```
