/** Skill data shared by the shipped plugins. */

/** Original 623 skill icon sprites (cache sprite ids, as used by the stats tab, interface 320), indexed like the Skill packet
 *  (0 Attack, 1 Defence, 2 Strength, 3 Constitution, 4 Ranged, 5 Prayer, 6 Magic, 7 Cooking, ... 24 Dungeoneering). Read from the live
 *  interface tree and checked against the decoded sprites (tests/plugins-sidebar-flow.ts renders them). */
export const SKILL_SPRITES: readonly number[] = [197, 199, 198, 203, 200, 201, 202, 212, 214, 208, 211, 213, 207, 210, 209, 205, 204, 206, 216, 217, 215, 220, 221, 222, 3028];
export const DUNGEONEERING = 24;

/** Experience needed for each level (index = level - 1), the client's/server's table (floor(sum(l + 300 * 2^(l/7))) / 4). */
export const XP_TABLE: readonly number[] = (() => {
  const t = [0]; let points = 0;
  for (let l = 1; l < 120; l++) { points += Math.floor(l + 300 * Math.pow(2, l / 7)); t.push(Math.floor(points / 4)); }
  return t;
})();
export const maxLevel = (skill: number) => skill === DUNGEONEERING ? 120 : 99;
export function levelForXp(xp: number, skill = 0): number {
  const max = maxLevel(skill); let l = 1;
  while (l < max && xp >= XP_TABLE[l]) l++;
  return l;
}
export const xpForLevel = (level: number) => XP_TABLE[Math.max(0, Math.min(XP_TABLE.length - 1, level - 1))];
