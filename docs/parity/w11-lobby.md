# W11: lobby and session lifecycle

Flow (default): title (744) -> `5615` lobby login (type 19 over `/socket`, `src/lobby/lobbyClient.ts`) -> lobby interface 906 with the
lobby details feeding `6901-6912` and the world list (client packet 49 -> server packet 76, `src/lobby/worldList.ts`) -> `5612`
"Click here to play" -> normal world login (type 16) -> in world. `?directlogin=1` keeps the old title -> world login (`5600`).
Orchestration lives in `src/lobby/flow.ts`; `src/main.ts` only installs it.

- Responses: every code reaches the scripts through `5617` (lobby) / `5607`+`5613` (world). 21 carries `60 * (3 + n)` for `5608`, 29 a detail byte for `5611`
  (client `wa.a` states 8/14). Transport failure / silence is `-5` (`aca.a(-5)`).
- Logout 19 -> title (744); LogoutToLobby 45 (logout tab "Click here to log out", server idle logout) -> lobby login with the kept
  credentials -> 906. A failed world entry from the lobby stays in the lobby with the error dialog (the original re-runs the lobby login).
- Connection loss (socket closes while playing, no Logout packet): `Session.suspend()`, boxed "Connection lost. Please wait - attempting to
  reestablish." (top-left, like client state 13), type-18 retries every 2 s for 75 s on a fresh socket (`Session.reconnectWith`, response 15
  re-initialises the player list in place so the GameView survives). A real refusal (13, 3, 5 ...) or the deadline ends on the title screen.
- SystemUpdate 5 -> `systemUpdate` countdown read by CS2 `3317` (world: 30 cycles per tick; lobby: x2.5 as in `ii`). The cache scripts draw it: 89
  "System update in: 0:30" in yellow above the chat box (754:5, run by the misc transmit hook 1422), 1870 in a box below the lobby window (906:10).
  At 0:00 the server sends Logout 19, in the lobby too: login screen, no reconnect. A login meanwhile gets 14, "The server is being updated".
  Test: `tests/system-update-flow.ts`.
- Tests: `bun test tests/lobby-protocol.test.ts`; WebKit `tests/lobby-flow.ts`, `tests/lobby-errors.ts`, `tests/lobby-reconnect-fail.ts`.

Known gaps: one world only (the relay has a single fixed target, so world switching selects the listed world but cannot change host);
per-world ping and list sorting (`6507`) are not modelled; no error dialog after a refused reconnect (the title only shows dialogs during an
attempt); lobby "Message of the Week"/email panels are the cache defaults; idle logout is the server's (1500 ticks) LogoutToLobby, not
exercised end-to-end for time.
