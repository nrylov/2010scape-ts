# In-game settings (revision 623)

Audit of every settings control of the original 623 interfaces, on the desktop frames (548 / 746) and the phone layout (docs/MOBILE-PLAN.md).
Out of scope by request: the renderer backend choice (Safe Mode / Software / OpenGL / DirectX buttons, 6031/6131/6032, the "Accept this setting?"
renderer switch). Authority: the decompiled 623 client (`ot.java` command dispatcher, `fp.java` preferences, consumers named per row) and the cache
interfaces. Statuses: PASS (worked as the original), FIXED (broken or missing here, now works), NOT IMPLEMENTED (reason given),
SERVER ISSUE (server must change; none found).

## How the settings are stored

- Client preferences (graphics, audio, screen size): the original's preferences file, here one localStorage document `rs623-prefs` per origin
  (`src/ui/prefs.ts`), keyed by the CS2 getter command (61xx). Setters/getters live in `src/ui/clientCommands.ts` (`PREFS`), the preset bundles in
  `src/ui/graphicsPresets.ts`, the renderer mapping in `src/render/options.ts`, applied in `GameView.initSettings` / `applyGraphicsOptions`.
- Server settings (Options tab, chat setup, filters, auto retaliate): varps/varbits the server sets, saves and resends at login; the client mirrors them
  into its CS2 state (`runtime.varps`). Client-side effects of those varps are listed per row.
- Phone layout: the same interfaces; taps arrive as the synthetic mouse (`src/mobile/touch.ts`). Screen Sizing "Fixed" keeps the mobile frame.
- Lean profile (iOS, `src/render/budget.ts`): `forceQuality` (level 1: Safe for the session) and the draw-distance cap still win over the options page:
  `GameView.setQuality` refuses to leave a forced preset, anti-aliasing never exceeds the preset's sample count, and the options only apply to the HD preset.

## Options tab (interface 261)

| Setting | Varp / varbit / CS2 | Original effect | Status | Test |
| --- | --- | --- | --- | --- |
| Toggle Run | varp 173 (server) | run orb / run mode | PASS | settings-options-tab, settings-persist |
| Toggle Chat Effects | varp 171, varp client code 6 (`aw.d`) | overhead text effects (wave, shake, colours) off | PASS (`overhead.effectsOff` reads 171) | settings-options-tab |
| Open chat display options | 261:5 -> interface 982 | Chat Setup page | PASS | settings-options-tab |
| Private chat colour / "only in the chatbox" | varp 287 (982:45-62, 37) | private chat above the chatbox in the colour; 0 = in the chatbox | PASS (CS2 draws the split overlay, checked with two accounts) | settings-options-tab |
| Clan chat colour | varbit 3612 = varp 1438 bits 0-4 (982:13-32) | clan chat colour in the chatbox | PASS (value; colour of clan lines not re-checked) | settings-options-tab |
| Toggle Number of Mouse Buttons | varp 170, client code 5 (`lg.N`) | one button: a left click on anything with more than one choice opens the menu (`client.java:1608`, `vd.java:167`) | FIXED (was ignored by the client): scene, widgets and draggable inventory release | settings-options-tab |
| Toggle Accept Aid | varp 427 (server) | teleport-other / trade-aid acceptance | PASS (server only, the client has no effect) | settings-options-tab |
| Open House Options | 261:8 -> interface 398 (server, Construction) | building mode, arrive at portal / in house, expel, leave | PASS (opens; the buttons need the player's house) | settings-options-tab |
| Graphics Settings / Audio Settings | 261:16 / 261:18 -> 742 / 743 (server opens the modal) | | PASS | settings-graphics, settings-audio |
| Auto Retaliate (Combat tab 884) | varp 172 (server) | | PASS | settings-options-tab |
| Chat filter buttons (751: Public / Private / Clan / Trade / Assist) | client + server, right-click menu | On / Friends / Off / Hide | PASS (every entry; Assist not exercised) | settings-options-tab |
| All of the server rows above survive a logout / login | | | PASS | settings-persist |

## Graphics Options (742 + page 978; Custom page 977)

Presets and rows write the preference getters below (set by the CS2 setters 6001-6039); "renderer" = `SceneRenderer.q` (HD preset only).

| Setting | Setter / getter | Original effect (consumer) | Status | Test |
| --- | --- | --- | --- | --- |
| Re-Run Auto Setup | 7000-7008, "Accept this setting?" dialog | picks a preset from a hardware test, then asks to confirm / revert | PASS (dialog, Confirm, Cancel restore); the choice is the browser's constant (no hardware benchmark) | settings-presets |
| Min / Low / Mid / High | 7001-7004, slot 7007 | assigns the preset field bundle (`fp.c/h/f`) | FIXED: now assigns the original bundle through the setters (persisted per field; was only a renderer switch). Deviation: AA is Off/Off/2x/4x (original: Off everywhere) because the HD baseline is 4x multisampled. Min/Low = Safe renderer, Mid/High = HD | settings-presets |
| Screen Sizing: Fixed / Resizeable | 5307-5309, 5306; DisplayMode packet | 765x503 frame / window-sized frame | PASS (desktop). Phone: "Fixed" used to switch to the 765x503 frame and leave the mobile layout; FIXED: it now keeps the mobile frame | settings-presets, settings-mobile, layout-settings |
| Screen Sizing: Fullscreen + resolution list | 5300-5303, 5305 | Fullscreen API, one resolution | PASS, in the lobby too (its members-only popup came from an unanswered 3325). iPhone: no Fullscreen API, the list says "N/A" and the button does nothing | lobby-fullscreen (`--headed`: the real API), settings-accept |
| Brightness slider | 6001 / 6101 (`W` 1-4) | scene ambient `0.7 + 0.1 W` (`fga`, `tl`) | PASS | settings-presets |
| CPU usage | 6033 / 6135 (`P` 0-4) | `client.java:159` sleeps 15 / 10 / 5 / 2 / 0 ms per cycle | FIXED: render rate cap 20 / 30 / 60 fps / unlimited / unlimited (game logic keeps its clock); default Maximum on multi-core | settings-graphics |
| Remove roofs | 6003 / 6103 (`eb`) | Selectively = region roof hiding (`mn.a`), Always = none removed in this implementation | PASS | settings-graphics, scene-roofs.test |
| Ground decoration | 6005 / 6105 (`Q`) | `js.a` / `tea.java:84`: off drops non-interactive floor decorations (loc shape 22) when the scene is rebuilt | FIXED: shape-22 locs without options, clip opcode 27 or opcode 73 are left out and every loaded square is meshed again | settings-graphics (value) |
| Idle animations | 6029 / 6129 (`o`: few / many / all) | `client.java:185`: with more than 50 / 200 players around, standing ones stop animating | FIXED (the standing sequence only; their spot animations still play). Not exercised with 50+ players | settings-graphics (value) |
| Flickering effects | 6008 / 6108 (`n`) | `ch.java:162`, `jq.java`: flicker waveforms of the map point lights | FIXED: point lights are drawn (HD preset, not on low-memory devices); off holds every light at its full value | settings-graphics (value) |
| Character shadows | 6010 / 6110 (`j`) | `se.a` from `kfa.java:46`, `rda.java:199`: translucent discs under actors | FIXED on the HD preset (not on phones / Safe mode); the disc is sized from the rest pose, not the current one, and ignores the frame translation | settings-graphics (value) |
| Scenery shadows | 6011 / 6111 (none / static / dynamic) | `ch.java:161`: static or per-frame shadow map | FIXED: default was invalid (3 -> "N/A", now 2) and the capability query 6126 unanswered; None switches the ground-shadow pass off, Static and Dynamic both use it | settings-graphics |
| Lighting detail | 6012 / 6112 | low = classic vertex lighting, high = light model | FIXED: Low = baked lighting, High = environment lighting (also disables the water shader) | settings-graphics |
| Water detail | 6014 / 6114 (`K`) | `vr.java:337,372` | FIXED: Low = flat water, High = water shader | settings-graphics |
| Anti-aliasing | 6016 / 6116 (+ 6024 / 6124), capability 6121 | off / 2x / 4x multisampling (`tk.java:106`) | FIXED: row was greyed out ("N/A"); 6121 answered, rows set the MSAA sample count (capped by the preset: lean profile), the original "Accept this setting?" countdown works | settings-graphics |
| Fog | 6015 / 6115 (`V`) | `ms.java:138`, `vr.java:347` | FIXED: default was Off and the row had no effect | settings-graphics |
| Particles | 6023 / 6123 (low / medium / high) | `wh.java:82`: emitters whose definition asks for more detail than the level do not run | FIXED (the getter returned 0 and ignored the setter; now stored and `ParticleSystem.detail` skips emitters by `minDetail`) | settings-graphics |
| Custom cursors | 6028 / 6128 (`C`, default on), capability 6133 | `sm.java:191`: the cache cursor picture (config 2:33) of the top menu entry replaces the arrow | FIXED: row was greyed out and no cursors were shown; now CSS cursors built from the cache sprites with their hotspots (desktop browsers; not on coarse pointers). 6027 / 6127 (`A`) is a separate field, stored | settings-graphics |
| Textures / `6034` (preset field only) | 6034 / 6136 (`t`) | texture detail | stored with the presets; the renderer always textures | n/a (no row) |

## "Accept this setting?" (interface 883, clientscripts 2700-2705)

15 s countdown (750 cycles). Opened by: anti-aliasing turned above Off (6016), bloom turned on (6027), fullscreen (5300), a renderer switch (6031) and
Re-Run Auto Setup (7000). Fixed / Resizeable asks nothing. Confirm writes the preferred values (6032, 5309, 6024); Cancel, the timeout and leaving
fullscreen restore them. The values in use (6031, 6016) are never stored, so a reload during the countdown keeps the old setting (bloom is stored at
once, as in the original). Flow: `tests/settings-accept.ts` (anti-aliasing and fullscreen, with a stand-in Fullscreen API).

## Audio Options (743) and the login-screen Options (744 / 882)

| Setting | Setter / getter | Original effect | Status | Test |
| --- | --- | --- | --- | --- |
| Music volume (0-255), mute end, max end | 6019 / 6119 | `ig.c.J`, track fade | PASS | settings-audio |
| Sound effects volume (0-127) | 6018 / 6118 | `ig.c.G` | PASS | settings-audio |
| Area sounds volume (0-127) | 6020 / 6120 | `ig.c.l` | PASS | settings-audio |
| Mono / Stereo | 6017 / 6117 (`p`, `st.h`) | one or two channels | FIXED: the toggle was stored but the output was always stereo; Mono now sends the average of both channels to both ears | settings-audio |
| Login Options: volumes, Mono / Stereo, Animated background, presets, Screen Sizing | same commands; static background in `rs623-login-static-bg` | login-screen copy of the same page | PASS (checked by hand in WebKit; the audio rows share the code above) | manual |
| Voice volume (6037) / login music volume (6038 / 6143) | | no control in the 623 interfaces we load | stored and wired to the engine | audio flows |

## Not settings pages

Notes, the Music tab playlist (interface 187: Play / Add to playlist) and the XP counter have no preference command and are not part of this audit.

## Running the flows

The flows need the scratch stack of `tools/demo.sh` (server + relay + preview), on isolated ports, and a build of this checkout:

```
bunx vite build --outDir local/set-dist && RELAY_PORT=<relay> bunx vite preview --outDir local/set-dist --port <preview>
BASE=http://127.0.0.1:<preview>/ bun tests/settings-graphics.ts   # also settings-presets, settings-audio, settings-options-tab, settings-persist, settings-mobile
bun test tests/settings-options.test.ts                          # unit tests (no stack)
```

`tools/settings-dump.ts` lists the interface widgets whose hooks reach a preference command (the starting point of this audit).
`tools/cs2-dump.ts varc:<id>` finds the scripts reading or writing a client variable.
Screenshots of the audited pages are written to `local/settings/*.png`.
