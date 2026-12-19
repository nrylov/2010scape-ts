/**
 * Revision-623 packed HSL colour helpers (6-bit hue, 3-bit saturation, 7-bit lightness).
 * Algorithms adapted from 2010scape-tsps client/rs/util/ColorUtil.ts (BSD 2-Clause,
 * Copyright (c) 2022-2026 dennisdev, xrsps; see LICENSE notices of that project).
 */
export const INVALID_HSL = 12345678;

export function packHsl(hue: number, saturation: number, lightness: number): number {
  if (lightness > 179) saturation = (saturation / 2) | 0;
  if (lightness > 192) saturation = (saturation / 2) | 0;
  if (lightness > 217) saturation = (saturation / 2) | 0;
  if (lightness > 243) saturation = (saturation / 2) | 0;
  return (((saturation / 32) | 0) << 7) + (((hue / 4) | 0) << 10) + ((lightness / 2) | 0);
}

export interface Hsl { hue: number; saturation: number; lightness: number; hueMultiplier: number; }

/** Splits an RGB colour into the 0..255 hue/saturation/lightness plus blend multiplier used by floor blending. */
export function splitRgb(rgb: number): Hsl {
  const r = ((rgb >> 16) & 255) / 256, g = ((rgb >> 8) & 255) / 256, b = (rgb & 255) / 256;
  const min = Math.min(r, g, b), max = Math.max(r, g, b);
  let hue = 0, sat = 0;
  const light = (max + min) / 2;
  if (max !== min) {
    sat = light < 0.5 ? (max - min) / (max + min) : (max - min) / (2 - max - min);
    if (max === r) hue = (g - b) / (max - min);
    else if (max === g) hue = 2 + (b - r) / (max - min);
    else hue = 4 + (r - g) / (max - min);
  }
  hue /= 6;
  const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
  const saturation = clamp((sat * 256) | 0), lightness = clamp((light * 256) | 0);
  let hueMultiplier = (512 * (light > 0.5 ? sat * (1 - light) : sat * light)) | 0;
  if (hueMultiplier < 1) hueMultiplier = 1;
  return { hue: (hueMultiplier * hue) | 0, saturation, lightness, hueMultiplier };
}

export function rgbToHsl(rgb: number): number {
  const r = ((rgb >> 16) & 255) / 256, g = ((rgb >> 8) & 255) / 256, b = (rgb & 255) / 256;
  const min = Math.min(r, g, b), max = Math.max(r, g, b);
  let hue = 0, sat = 0;
  const light = (min + max) / 2;
  if (min !== max) {
    sat = light < 0.5 ? (max - min) / (min + max) : (max - min) / (2 - max - min);
    if (max === r) hue = (g - b) / (max - min);
    else if (max === g) hue = 2 + (b - r) / (max - min);
    else hue = 4 + (r - g) / (max - min);
  }
  hue /= 6;
  const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
  return packHsl((hue * 256) | 0, clamp((sat * 256) | 0), clamp((light * 256) | 0));
}

export function mixHsl(a: number, b: number): number {
  if (a === INVALID_HSL || b === INVALID_HSL) return INVALID_HSL;
  if (a === -1) return b;
  if (b === -1) return a;
  const h = (((a >> 10) & 63) + ((b >> 10) & 63)) >> 1, s = (((a >> 7) & 7) + ((b >> 7) & 7)) >> 1, l = ((a & 127) + (b & 127)) >> 1;
  return (h << 10) + (s << 7) + l;
}

export function adjustUnderlayLight(hsl: number, light: number): number {
  if (hsl === -1) return INVALID_HSL;
  light = ((hsl & 127) * light) >> 7;
  light = light < 2 ? 2 : light > 126 ? 126 : light;
  return (hsl & 0xff80) + light;
}

export function adjustOverlayLight(hsl: number, light: number): number {
  if (hsl === -2) return INVALID_HSL;
  if (hsl === -1) return light < 2 ? 2 : light > 126 ? 126 : light;
  light = ((hsl & 127) * light) >> 7;
  light = light < 2 ? 2 : light > 126 ? 126 : light;
  return (hsl & 0xff80) + light;
}

/** HSL -> 0xRRGGBB using the original palette construction; brightness 0.8 is the client default. */
const palettes = new Map<number, Int32Array>();
export function hslPalette(brightness = 0.8): Int32Array {
  const cached = palettes.get(brightness); if (cached) return cached;
  const out = new Int32Array(65536);
  for (let hs = 0; hs < 512; hs++) {
    const h = (hs >> 3) / 64 + 0.0078125, s = (hs & 7) / 8 + 0.0625;
    for (let l = 0; l < 128; l++) {
      const lum = l / 128;
      let r = lum, g = lum, b = lum;
      if (s !== 0) {
        const q = lum < 0.5 ? lum * (1 + s) : lum + s - lum * s, p = 2 * lum - q;
        const ch = (t: number) => {
          if (t > 1) t--; if (t < 0) t++;
          if (6 * t < 1) return p + (q - p) * 6 * t;
          if (2 * t < 1) return q;
          if (3 * t < 2) return p + (q - p) * (2 / 3 - t) * 6;
          return p;
        };
        r = ch(h + 1 / 3); g = ch(h); b = ch(h - 1 / 3);
      }
      const e = (v: number) => (Math.pow(((v * 256) | 0) / 256, brightness) * 256) | 0;
      let rgb = (e(r) << 16) + (e(g) << 8) + e(b);
      if (rgb === 0) rgb = 1;
      out[(hs << 7) | l] = rgb;
    }
  }
  palettes.set(brightness, out);
  return out;
}
