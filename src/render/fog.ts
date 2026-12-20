/**
 * Fog options layered on the original 623 GL fog (kga.A / ms.b, see docs/RENDERER.md). Original mode reproduces the exact
 * linear ramp over (256 + region density) units ending at the far plane; the other modes widen the ramp and shape it.
 * Pure helpers (no GL) so the curve maths is unit-testable; the shaders carry the same formulas (fogShape in WORLD_FRAG / particles).
 */
export type FogMode = 'original' | 'smooth' | 'edge';
export type FogCurve = 'linear' | 'smoothstep' | 'exponential';
export const FOG_CURVE_ID: Record<FogCurve, number> = { linear: 0, smoothstep: 1, exponential: 2 };
/** Exponential falloff steepness: f = (1 - e^(-k t)) / (1 - e^(-k)), which reaches exactly 1 at the end of the ramp (no hard edge). */
export const FOG_EXP_K = 4;

/** Fog options a plugin sets (additive to the original distance/scale/force-on-off values). */
export interface FogOptions {
  mode: FogMode;
  curve: FogCurve;
  /** smooth: where the ramp starts, % of the end distance (0..95). */
  startPct: number;
  /** edge: width of the fade at the draw-distance edge, % of the draw distance (2..60). */
  edgePct: number;
  /** Ramp end in tiles from the eye; 0 = the draw distance (x fog scale in original mode). Never beyond the far plane in smooth/edge modes. */
  endTiles: number;
  /** Custom fog / sky colour as 0xRRGGBB, or -1 = the region's own fog colour. */
  color: number;
  /** true: the fog distances follow the draw distance. false: they stay at the preset's original distance (exponential tails still reach further). */
  extend: boolean;
}
export const FOG_DEFAULTS: Readonly<FogOptions> = Object.freeze({ mode: 'original', curve: 'linear', startPct: 40, edgePct: 20, endTiles: 0, color: -1, extend: true });

/** Shapes a linear ramp value t in 0..1. 0 -> 0 and 1 -> 1 for every curve. */
export function fogShape(curve: FogCurve | number, t: number): number {
  const c = Math.min(1, Math.max(0, t)), id = typeof curve === 'number' ? curve : FOG_CURVE_ID[curve];
  if (id === 1) return c * c * (3 - 2 * c);
  if (id === 2) return (1 - Math.exp(-FOG_EXP_K * c)) / (1 - Math.exp(-FOG_EXP_K));
  return c;
}

export interface FogRange { near: number; far: number; curve: number; /** 0 original water/band handling, 1 smooth */ smooth: number; enabled: boolean }
/**
 * Fog ramp in scene units (128 per tile, eye depth). `farUnits` is the far plane (draw distance), `presetFarUnits` the preset's original one,
 * `band` the original band (256 + density), `fogScale` the legacy end multiplier, `presetFog` the preset/forced on-off.
 */
export function fogRange(o: FogOptions, farUnits: number, presetFarUnits: number, band: number, fogScale: number, presetFog: boolean): FogRange {
  const curve = FOG_CURVE_ID[o.curve];
  if (o.mode === 'original') {
    const base = o.extend ? farUnits : Math.min(farUnits, presetFarUnits);
    const end = (o.endTiles > 0 ? Math.min(o.endTiles * 128, farUnits) : base) * (o.endTiles > 0 ? 1 : fogScale);
    const near = fogScale === 1 && o.endTiles <= 0 ? Math.max(50, base - band) : Math.max(50, end - band * fogScale);
    return { near, far: end, curve, smooth: 0, enabled: presetFog };
  }
  const base = o.extend ? farUnits : Math.min(farUnits, presetFarUnits);
  const end = Math.max(200, Math.min(farUnits, o.endTiles > 0 ? o.endTiles * 128 : base * Math.max(0.25, fogScale)));
  if (o.mode === 'edge') return { near: Math.max(50, end * (1 - Math.min(60, Math.max(2, o.edgePct)) / 100)), far: end, curve: curve || 1, smooth: 1, enabled: true };
  return { near: Math.max(50, end * Math.min(95, Math.max(0, o.startPct)) / 100), far: end, curve, smooth: 1, enabled: presetFog };
}

/** Parses '#rrggbb' (or 'rrggbb'); -1 for anything else. */
export function parseFogColor(s: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(s.trim()); return m ? parseInt(m[1], 16) : -1;
}
