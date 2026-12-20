/** The client's software HSL palette `wf.a` (ii.d): 512 hue/saturation steps x 128 lightness steps, HSV conversion, gamma 0.7. */
let table: Int32Array | undefined;
export function clientPalette(): Int32Array {
  if (table) return table;
  const out = table = new Int32Array(65536), gamma = 0.7;
  for (let hs = 0; hs < 512; hs++) {
    const hue = ((hs >> 3) / 64 + 0.0078125) * 360, s = (hs & 7) / 8 + 0.0625;
    for (let l = 0; l < 128; l++) {
      const v = l / 128, h6 = hue / 60, i = Math.trunc(h6), sector = i % 6, f = h6 - i;
      const p = (1 - s) * v, q = (1 - s * f) * v, t = v * (1 - s * (1 - f));
      let r: number, g: number, b: number;
      switch (sector) {
        case 0: r = v; g = t; b = p; break;
        case 1: r = q; g = v; b = p; break;
        case 2: r = p; g = v; b = t; break;
        case 3: r = p; g = q; b = v; break;
        case 4: r = t; g = p; b = v; break;
        default: r = v; g = p; b = q; break;
      }
      const c = (x: number) => Math.trunc(Math.fround(Math.pow(x, gamma)) * 256);
      out[(hs << 7) | l] = (c(r) << 16) + (c(g) << 8) + c(b);
    }
  }
  return out;
}

/** ev.a(byte, int): converts a packed HSL (6/3/7 bits) to the packed HSV index into the software palette. */
export function paletteIndex(hsl: number): number {
  const hue = (hsl >> 10) & 0x3f, l = hsl & 0x7f;
  const sat = (hsl & 0x380) >> 3;
  const chroma = l > 64 ? (sat * (127 - l)) >> 7 : (l * sat) >> 7;
  const v = chroma + l;
  const s = v === 0 ? chroma << 1 : Math.trunc((chroma << 8) / v);
  return ((hue << 10) | ((s >> 4) << 7) | v) & 0xffff;
}
