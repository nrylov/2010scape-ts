# W05 interaction notes

Run: `bun tests/interaction-flow.ts [baseUrl] [section...]` (sections: dialogue makex shop bank inventory objects walkclose chat), `bun test tests/interaction-commands.test.ts`. Shots in `local/interaction-*.png`.

- Dialogues are cache interfaces (241-244, 64-67, 228-232, 905 make-X...) attached to 752:13. They only show because the server's IF_OPENSUB/IF_CLOSESUB triggers the onSubChange hooks (1424) of the top interface (client qj.a/ge.a -> iu.a(1, top, 2)); CS2 1364 then unhides 752:13. Missing hook = "Talk-to Hans opens nothing".
- Continue/option/make-X clicks are ResumePauseButton (11); keys are reported once per cycle in packet 19 (Jagex code + u16 delay/50ms) and the server maps space/1-9.
- CS2 3103 (close, packet 42 + modal subs), 3104 amount (packet 3), 3105 name (40), 3106 string (82), 3110 item (1), 3111/3112, 4210/4211 item search: `src/interaction/commands.ts`.
- The client never sends 42 on walking; the server closes interfaces (IfCloseSub). No native Esc-to-close was found in the decompiled client or CS2.
- Inventory drag: the drop target under the pointer is overlay child 28+slot, so packet 46 carries target slot 28+n / item -1 (original does the same). The scratch server's swap handler rejects slot >= 28, so the swap reverts after ~1 s in both clients (tests/interaction-ref-drag.ts).
- Shift-click drop is debug-only in 623 (MENUS.md R7), not implemented.
