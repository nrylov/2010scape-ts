# Layout modes and settings (W14)

- Modes (client `aba.f(3)`): 1 fixed (top level 548), 2 resizable (746), 3 fullscreen (746, Fullscreen API). `src/layout/display.ts` holds the pure
  geometry (`computeLayout`): fixed = 765x503 centred at a whole number of device pixels (crisp, `image-rendering: pixelated`; shrinks smoothly
  below 1x); resizable/fullscreen = interface space equal to the window (1 logical px = 1 CSS px, minimum 765x503), so the 1337 viewport
  component covers the window and the scene canvas fills it with no letterbox.
- Server contract: the login block carries mode + window size (`Session.displayMode/windowWidth/windowHeight`); at runtime client packet
  DisplayMode 58 (u8 mode, u16 w, u16 h, u8 aa) is sent on mode change and (debounced 250 ms) on window resize in resizable mode; the server
  re-opens 548/746 when the frame kind changes. Resize listeners (CS2 1427) run through `NativeInterfaces.resize`. IfSetPosition 91 is handled in `runtime.ts`.
- CS2: 5307 switches the mode (1/2), 5306 reports it, 5308/5309 read/write the screen-size preference (6101), 5300/5301 enter/leave fullscreen,
  5302/5303/5305 list one fullscreen "resolution" (this screen; none, shown as "N/A", where the browser has no element fullscreen, as on an iPhone).
  `src/layout/fullscreen.ts` serves the title, lobby and world, so fullscreen chosen in the lobby goes on in the world. 3325 (members account) is the
  lobby block's member days > 0 / the world login's account flag, not the members flag of the world: it stays set on a free world. The real Graphics Options interface drives them.
- Graphics: 6031 (renderer 0/1) and the presets 7001-7004 map onto the two renderer presets, `GameView.setQuality` -> `SceneRenderer.setQuality`
  without reload: Min/Low -> safe (low detail), Mid/High -> high detail. The Custom page rows (fog, water, lighting, scenery shadows, anti-aliasing, CPU usage, particles, custom cursors, brightness, roofs) now reach
  the renderer; see docs/SETTINGS.md for the full table and the rows that are stored only.
- Persistence: `src/ui/prefs.ts`, one localStorage document `rs623-prefs` per origin (like the original's single preferences file): getter-keyed
  prefs (61xx) plus `quality`. Restored into the login session (volumes etc.) in `main.ts` and into the in-game `ClientCommands` in `GameView`.
- Defaults: fixed + high detail unless stored; `?mode=fixed|resizable` and `?quality=safe|high` override. The original's first-run Auto Setup prompt is not built.
- Tests: `bun test tests/layout-display.test.ts`; WebKit `bun tests/layout-flow.ts` (sizes/modes, screenshots `local/layout-*.png`) and
  `bun tests/layout-settings.ts` (options-interface switching, quality presets, reload persistence).
- Mobile mode (docs/MOBILE-PLAN.md): `setLayoutFill(true)` makes `initialMode` pick resizable and the game view use the mobile gameframe
  density (`mobileUiDensity`: Scorpia's rule, 534 wide upright, >= 820x503 landscape); the login screens pass `'classic'` (logical =
  stage / min(1, w/765, h/503)). The shell makes `#stage` the whole window and installs the frame presentation (`src/mobile/frame.ts`) that
  places the 746 children inside the safe area. Desktop layout is unchanged.
