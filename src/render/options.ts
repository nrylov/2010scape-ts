/**
 * The Custom Graphics Options rows of the original client (interface 977) as renderer settings. Pure mapping from the preference getters
 * (src/ui/clientCommands.ts) so it can be unit-tested without a GL context. See docs/SETTINGS.md for the full table.
 *
 *   6111 Scenery shadows   0 none, 1 static, 2 dynamic       -> the ground-shadow pass (static and dynamic share it)
 *   6112 Lighting detail   0 low, 1 high                      -> baked classic vertex lighting vs the environment (sun + ambient) model
 *   6114 Water detail      0 low, 1 high                      -> flat water vs the animated water shader (needs the environment lighting)
 *   6115 Fog               0 off, 1 on
 *   6116 Anti-aliasing     0 off, 1 2x, 2 4x                  -> multisample count of the 3D render target
 *   6123 Particles        0 low, 1 medium, 2 high            -> SceneRenderer.particles.detail: emitters that ask for more detail do not run (applied by the host)
 *   6135 CPU usage         0 very low .. 4 maximum            -> render rate cap (client.java sleeps 15 / 10 / 5 / 2 / 0 ms per cycle)
 */
import type { QualitySettings } from './index.ts';

export type PrefReader = (getter: number) => number | undefined;
const MSAA = [0, 2, 4];

/** Overrides of the HD preset implied by the preferences. Values that are unset or out of range leave the preset alone. */
export function graphicsOverrides(get: PrefReader, preset: QualitySettings): Partial<QualitySettings> {
  const o: Partial<QualitySettings> = {};
  const fog = get(6115), water = get(6114), light = get(6112), shadows = get(6111), aa = get(6116);
  if (fog === 0 || fog === 1) o.fog = fog === 1;
  if (water === 0 || water === 1) o.water = water === 1;
  if (light === 0 || light === 1) o.lighting = light === 1 ? 'environment' : 'baked';
  if (shadows !== undefined && shadows >= 0 && shadows <= 2) o.shadows = shadows >= 1;
  // never more samples than the preset (the lean profile and its memory budget rely on the preset's value as the ceiling)
  if (aa !== undefined && aa >= 0 && aa <= 2) o.msaa = Math.min(MSAA[aa], preset.msaa);
  return o;
}

/** Frames per second the CPU usage option allows (0 = unlimited): Very low 20, Low 30, Normal 60, High and Maximum unlimited. */
export function frameCapFor(cpuUsage: number | undefined): number {
  switch (cpuUsage) { case 0: return 20; case 1: return 30; case 2: return 60; default: return 0; }
}
