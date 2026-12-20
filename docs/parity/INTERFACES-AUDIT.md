# Interface parity audit (ours vs original 623 client)

Harness: `tests/interfaces-audit.ts <ref|ours> [regex|group:x]` (cases in `tests/interfaces-audit-cases.ts`), `python3 tests/interfaces-audit-diff.py` (masked diff, writes `local/audit/diff/<case>.png` = REF | OURS | heat, and `local/audit/results.json`).
Both clients: 1024x768 WebKit, resizable display mode, fresh account on the scratch server, identical console preamble (`master`, `tele 3226 3218 3` = quiet roof tile so the 3D backdrop is static), then per case the backtick-console commands in the case list (`iface N`, `bank`, `shop`, `guide N`, ...), Escape to close. Reference = `tools/ref-client.sh` (:59340).

Metric: mean absolute RGB difference (0-255) over the interface mask (pixels that changed vs the client's own base shot in BOTH clients, eroded/dilated); `bad` = share of masked pixels differing by more than 40. The 3D backdrop behind translucent panels differs between the clients (separate workstream), so panels sitting on the scene carry a noise floor of about 2-4 (tabs) and moving actors can add more; numbers are only comparable within one run. Masks differ between runs, so compare before/after with a fixed mask (see below).

## Fixed in this pass
- Type-6 widget models: bright materials (wood/metal/mushroom) draw flat in the face colour like the reference (report-abuse 80 -> 10, fairy ring 29 -> 19, glider map 61 -> 35). Models containing the dark-average paper material (373) stay textured (flattening them made scrolls worse: letter-scroll/charter-map/spirit-tree); the reference parchment is brighter (about 1.3-1.5x) with softer texel contrast, derivation open. Before/after for 5 cases: `local/audit/ba-*.png` (REF | before | after).
- CS2 op 3326 (local combat level) returned the constant 3; now the own appearance combat level (combat tab "Combat Lvl: 126" after `master`).
- onMiscTransmit (hook 1422) now fires on RunEnergy/Weight packets (settings run-energy "%1%" showed instead of "100%").

## Open defects (largest first)
1. Parchment scroll models (letter/message/charter/spirit-tree/quest-complete/skill-details/guide): ours darker (about 0.65-0.8x brightness) with stronger texel contrast than the reference.
2. World map (755): content renderer; reference shows Loading... then the map.
3. Equipment stats (667): doll model 6675 shows a pink armoured figure in ours (reference shows the bald default player) and extra empty slot backgrounds.
4. Chat setup (982): content overflows the window to the right in ours.
5. Chat input idle text: ours shows "Press Enter to Chat..." (intentional, chatGate plugin), reference shows "<name>:".
6. Not covered yet: hover/tooltips, scrolling interactions, drag-drop, settings sub-pages (clicks inside the panel), real NPC dialogues, trade/duel with a partner, make-X with real recipes, Magic spell hover. All `iface N` cases are the raw cache layout without the server's content (identical packets to both clients).

## Table (current run)

| case | group | mean diff | bad | note |
|---|---|---|---|---|
| letter-scroll | misc | 85.66 | 0.9464 | parchment type-6 model: ours darker / more bumpy than the reference (open, lighting of textured faces not derived; metric inflated by the small shared mask) |
| skill-details-741 | misc | 73.18 | 0.8059 | parchment scroll model: darker/bumpier than reference |
| spirit-tree | misc | 70.83 | 0.7773 | parchment scroll model: darker than reference |
| message-scroll | misc | 60.99 | 0.9252 | parchment scroll model: darker than reference |
| charter-map | misc | 54.87 | 0.906 | parchment scroll model: darker than reference (same as letter-scroll) |
| world-map | misc | 42.0 | 0.2566 | ours draws an empty frame, ref shows "Loading..." then the map (ref still loading at capture); world-map content renderer missing/unverified |
| guide-12 |  | 41.38 | 0.6368 |  |
| guide-00 |  | 39.25 | 0.6101 |  |
| guide-06 |  | 39.02 | 0.6029 |  |
| guide-07 |  | 38.98 | 0.6039 |  |
| guide-21 |  | 38.95 | 0.6045 |  |
| guide-19 |  | 38.86 | 0.6033 |  |
| guide-10 |  | 38.7 | 0.6001 |  |
| guide-09 |  | 38.56 | 0.595 |  |
| guide-04 |  | 38.43 | 0.5911 |  |
| guide-13 |  | 38.37 | 0.5954 |  |
| guide-01 |  | 38.36 | 0.5966 |  |
| guide-22 |  | 38.35 | 0.5947 |  |
| guide-02 |  | 38.29 | 0.5926 |  |
| guide-11 |  | 38.28 | 0.5878 |  |
| guide-03 |  | 38.01 | 0.5908 |  |
| guide-08 |  | 37.96 | 0.5872 |  |
| guide-14 |  | 37.93 | 0.5858 |  |
| guide-24 |  | 37.84 | 0.5847 |  |
| guide-05 |  | 37.76 | 0.5865 |  |
| guide-16 |  | 37.43 | 0.5756 |  |
| guide-17 |  | 37.36 | 0.576 |  |
| guide-15 |  | 37.33 | 0.576 |  |
| guide-18 |  | 37.18 | 0.5745 |  |
| guide-20 |  | 37.03 | 0.5721 |  |
| guide-23 |  | 35.31 | 0.5423 |  |
| glider-map | misc | 34.89 | 0.1939 | parchment scroll model + flat-shaded map sprites lighter in ours |
| fairy-ring | misc | 23.83 | 0.3398 | wood/mushroom models: ours brighter before the flat-texture fix |
| player-spy | misc | 19.56 | 0.2112 |  |
| hairdresser | misc | 17.46 | 0.1528 |  |
| item-info | misc | 16.99 | 0.1799 |  |
| notes-34 | misc | 15.74 | 0.1449 | "Delete" label position differs (raw iface open; real tab flow not compared) |
| quest-complete-wide | quest | 14.74 | 0.0353 | parchment scroll model (see letter-scroll) |
| quest-complete | quest | 14.74 | 0.0351 | parchment scroll model (see letter-scroll) |
| quest-journal-scroll | quest | 12.34 | 0.0262 |  |
| tanner | misc | 11.29 | 0.1131 |  |
| chat-setup-982 | misc | 11.24 | 0.0965 | ours lets children overflow the right edge of the window (clipping/size of the inner container; open) |
| attack-style-664 | misc | 10.3 | 0.1038 | raw-open state; background scene noise |
| report-abuse-instr | misc | 10.23 | 0.0334 | FIXED (flat wood faces): 80 -> 10 |
| monster-spy | misc | 10.15 | 0.1174 |  |
| familiar-details | misc | 9.26 | 0.084 |  |
| book | misc | 8.28 | 0.0151 |  |
| ge-collection | ge | 8.12 | 0.0761 |  |
| diaries | quest | 7.82 | 0.0782 |  |
| combat-styles-884 | misc | 7.31 | 0.0767 | text/state differences only in raw-open state |
| house-options | misc | 6.8 | 0.0643 |  |
| makex | skillmenu | 5.99 | 0.0503 |  |
| clan-setup | misc | 5.96 | 0.0356 |  |
| barb-rewards | misc | 5.25 | 0.0289 |  |
| skin-colour | misc | 4.49 | 0.0123 |  |
| character-creation | misc | 4.27 | 0.0293 |  |
| tab-magic-ancient | tab | 4.09 | 0.0053 |  |
| tab-04-inventory |  | 3.99 | 0.0049 |  |
| tab-12-settings |  | 3.86 | 0.0077 | FIXED: run energy text "%1%" -> "100%" (onMiscTransmit 1422 on RunEnergy/Weight packets) |
| dung-rewards | misc | 3.59 | 0.0304 |  |
| tab-14-music |  | 3.58 | 0.0032 |  |
| tab-magic-lunar | tab | 3.53 | 0.0053 |  |
| tab-03-diary |  | 3.52 | 0.0048 |  |
| tab-11-clan |  | 3.43 | 0.0047 |  |
| tab-07-magic |  | 3.41 | 0.0053 |  |
| tab-15-logout |  | 3.38 | 0.0048 |  |
| tab-09-friends |  | 3.36 | 0.0052 |  |
| tab-10-ignore |  | 3.35 | 0.0047 |  |
| tab-magic-modern-back | tab | 3.34 | 0.0054 |  |
| tab-06-prayer |  | 3.28 | 0.0053 |  |
| tab-13-emotes |  | 3.28 | 0.0052 |  |
| tab-00-combat |  | 3.27 | 0.0048 | FIXED: Combat Lvl read constant 3 (op 3326) -> own appearance level |
| tab-02-quests |  | 3.25 | 0.0045 |  |
| tab-05-equipment |  | 3.09 | 0.005 |  |
| equipment-stats | misc | 3.01 | 0.0314 | doll model 6675 renders as a pink armoured figure in ours, bald player in the reference; extra empty slot sprites at the right in ours (open) |
| soul-wars-rewards | misc | 2.99 | 0.0243 |  |
| stake-victory | misc | 2.91 | 0.0316 |  |
| graphics-options-742 | misc | 2.87 | 0.0126 |  |
| teleport-other | misc | 2.31 | 0.0167 |  |
| slayer-rewards | misc | 2.27 | 0.0129 |  |
| duel-stake | trade | 2.26 | 0.0217 |  |
| ge | ge | 2.15 | 0.0075 |  |
| price-checker | misc | 2.02 | 0.0096 |  |
| poh-room-creation | misc | 2.01 | 0.0166 |  |
| rc-guild-rewards | misc | 1.79 | 0.0102 |  |
| dlg-skill-creation | dialogue | 1.65 | 0.0135 |  |
| summoning-scroll | misc | 1.64 | 0.0072 |  |
| tab-08-summoning |  | 1.59 | 0.0047 |  |
| summoning-pouch | misc | 1.54 | 0.0062 |  |
| dung-party | misc | 1.4 | 0.0075 |  |
| ge-history | ge | 1.4 | 0.0051 |  |
| audio-options-743 | misc | 1.36 | 0.005 |  |
| pest-rewards | misc | 1.35 | 0.0027 |  |
| report-abuse | misc | 1.23 | 0.0106 |  |
| bank-pin | bank | 1.21 | 0.0079 |  |
| tab-01-skills |  | 1.2 | 0.0046 |  |
| items-kept-on-death | misc | 1.13 | 0.0004 |  |
| dung-book | misc | 1.06 | 0.0038 |  |
| summoning-creation | misc | 1.05 | 0.0072 |  |
| duel-confirm | trade | 0.9 | 0.0045 |  |
| dung-complexity | misc | 0.81 | 0.0054 |  |
| shop | shop | 0.81 | 0.0057 |  |
| ge-sets | ge | 0.8 | 0.0052 |  |
| kinship-993 | misc | 0.75 | 0.0048 |  |
| smithing-bronze | skillmenu | 0.69 | 0.0092 |  |
| poh-furniture | misc | 0.62 | 0.0022 |  |
| smithing-rune | skillmenu | 0.57 | 0.0071 |  |
| dlg-make-amount | dialogue | 0.53 | 0.0023 |  |
| dung-smith | misc | 0.41 | 0.0022 |  |
| quest-intro | quest | 0.41 | 0.004 |  |
| duel-rules | trade | 0.31 | 0.0037 |  |
| trade-main | trade | 0.31 | 0.0024 |  |
| bank-help | bank | 0.29 | 0.0033 |  |
| report-abuse-security | misc | 0.29 | 0.0 |  |
| duel-request | trade | 0.28 | 0.0035 |  |
| smithing-iface300 | skillmenu | 0.26 | 0.0021 |  |
| trade-confirm | trade | 0.26 | 0.0029 |  |
| bank-deposit-box | bank | 0.22 | 0.002 |  |
| bank | bank | 0.11 | 0.0012 |  |
| dlg-confirm-destroy | dialogue | 0.0 | 0.0 |  |
| dlg-double-obj | dialogue | 0.0 | 0.0 |  |
| dlg-level-up | dialogue | 0.0 | 0.0 |  |
| dlg-message1 | dialogue | 0.0 | 0.0 |  |
| dlg-message3 | dialogue | 0.0 | 0.0 |  |
| dlg-message5 | dialogue | 0.0 | 0.0 |  |
| dlg-npc1 | dialogue | 0.0 | 0.0 |  |
| dlg-npc2 | dialogue | 0.0 | 0.0 |  |
| dlg-npc3 | dialogue | 0.0 | 0.0 |  |
| dlg-npc4 | dialogue | 0.0 | 0.0 |  |
| dlg-objbox | dialogue | 0.0 | 0.0 |  |
| dlg-open-url | dialogue | 0.0 | 0.0 |  |
| dlg-options2 | dialogue | 0.0 | 0.0 |  |
| dlg-options3 | dialogue | 0.0 | 0.0 |  |
| dlg-options4 | dialogue | 0.0 | 0.0 |  |
| dlg-options5 | dialogue | 0.0 | 0.0 |  |
| dlg-player1 | dialogue | 0.0 | 0.0 |  |
| dlg-player2 | dialogue | 0.0 | 0.0 |  |
| dlg-textbox-continue | dialogue | 0.0 | 0.0 |  |
| exchange-sets | ge | 0.0 | 0.0 |  |
| task-list | quest | 0.0 | 0.0 |  |
| task-system | quest | 0.0 | 0.0 |  |
| worn-equipment-387 | misc | 0.0 | 0.0 |  |
