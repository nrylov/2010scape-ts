/**
 * The graphics presets of the original client (fp.c(-3660,true) = Min, fp.c(byte) = Low, fp.h = Mid, fp.f = High): the preference fields each one
 * assigns, keyed by the clientscript getter command that reads the field (src/ui/clientCommands.ts). Index = preset level - 1 (Min, Low, Mid, High).
 * Deviation, on purpose: the original presets all set anti-aliasing to Off; this client's High preset renders with 4x multisampling (the GL
 * baseline its materials and alpha-tested foliage were built against), so AA is Off / Off / 2x / 4x here. Brightness, volumes and the screen size are
 * not part of a preset (same as the original). The CPU usage value depends on the machine (fp.b(-27136): 2 on one core, else 4) and is added by the caller.
 */
export const PRESET_FIELDS: ReadonlyMap<number, readonly [number, number, number, number]> = new Map([
  [6103, [0, 0, 1, 1]], // Remove roofs: 1 = selectively, 0 = always
  [6105, [1, 1, 1, 1]], // Ground decoration
  [6106, [0, 0, 1, 1]],
  [6108, [0, 0, 1, 1]], // Flickering effects
  [6109, [0, 0, 1, 1]],
  [6110, [0, 0, 1, 1]], // Character shadows
  [6111, [0, 0, 1, 2]], // Scenery shadows: none / static / dynamic
  [6112, [0, 0, 1, 1]], // Lighting detail
  [6114, [0, 0, 0, 1]], // Water detail
  [6115, [0, 0, 1, 1]], // Fog
  [6116, [0, 0, 1, 2]], // Anti-aliasing: off / 2x / 4x (see the note above)
  [6124, [0, 0, 1, 2]],
  [6123, [0, 0, 1, 2]], // Particles: low / medium / high
  [6127, [0, 0, 0, 0]], // Custom cursors
  [6129, [0, 0, 1, 1]], // Idle animations: few / many / all
  [6130, [0, 1, 1, 1]],
  [6136, [0, 0, 1, 1]], // textures
  [6139, [2, 2, 1, 0]],
] as [number, [number, number, number, number]][]);
