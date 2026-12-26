/** Interfaces the server opens at world entry (gameframe.ts: top level fixed / resizable, orbs, chat, tabs, the four spellbooks). */
export const LOGIN_INTERFACES = [548, 746, 752, 137, 751, 754, 745, 748, 749, 750, 747, 884, 320, 190, 259, 149, 387, 271, 192, 193, 430, 950, 891, 550, 551, 589, 261, 464, 187, 34, 182];
/**
 * [archive, groups]: groups read during world entry that the interface graph does not name, because scripts compute the id or the client
 * itself asks for them (hit splats, head icons, cross, map icons, loading box). List them again with `bun tests/load-bench.ts --route=none --trace`.
 * Only hints: a missing or superfluous id costs one request, never correctness.
 */
export const LOGIN_EXTRAS: readonly (readonly [number, readonly number[]])[] = [
  [2, [3, 5, 34, 36]], [3, [662]], [10, [1]], [17, [1]], [19, [0, 1, 2, 3, 4, 5, 7, 9]],
  [8, [1, 2, 11, 169, 297, 298, 299, 300, 439, 440, 465, 475, 493, 773, 779, 780, 788, 789, 790, 791, 792, 820, 823, 824, 825, 826, 827, 1022, 1286, 1322, 1323, 1357, 1455, 1464, 1603, 1604, 1606, 1607, 1608, 1609, 1610, 1612, 1614, 1615, 1626, 1627, 1629, 1633, 1635, 2243, 3791, 3792, 3793]],
  [12, [81, 82, 117, 140, 192, 710, 838, 1302, 1316, 1410, 1434, 1560, 1850, 2305, 2464, 2465, 2471, 2759]], [13, [3793]],
];

/** Title screen: groups first read after Log In (typing, "Logging in", the response dialog and its Back button). Recorded in the browser. */
export const TITLE_EXTRAS: readonly (readonly [number, readonly number[]])[] = [
  [12, [802, 1221, 1250, 1273, 1401, 1431, 1602, 2332, 2924, 2925, 2943, 2944, 2945, 2946, 2950, 2951, 2952, 2953, 2954, 2956, 3232, 3236]],
  [8, [495, 591, 2599, 2600, 2601, 2602, 2603, 2604, 2605, 2606, 2608, 2677, 2678, 3817, 3818, 3819]],
  [13, [495, 591]],
];
