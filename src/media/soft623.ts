/*
 * Revision-623 software rasteriser (client class `ue`, used by the software toolkit `cb` that builds 36x32 item sprites even when the game
 * renders with OpenGL: `ut.a` creates a software toolkit for the icons). The triangle setup and scanline routines below are transcribed
 * from the decompiled client (local/reference/623-clean-cfr/ue.java: flat a(10), Gouraud b(12), textured a(22), the scanlines they call)
 * with the original fixed-point arithmetic. Floats follow the browser reference build (TeaVM: float arithmetic in double precision,
 * float[] arrays rounded to 32 bits); int division truncates, `(int)` is `| 0`.
 */
/* eslint-disable */

/** Java int division (truncating). */
const idiv = (a: number, b: number) => (a / b) | 0;
/** (int) of a float/double in the TeaVM build */
const ti = (x: number) => x | 0;

let PAL: Int32Array = new Int32Array(65536);
/** ue.a(n2, n3) (static): textured face whose texture is not loaded, drawn Gouraud with the material's average colour. */
function texShade(avg: number, shade: number): number {
    if ((shade = (shade * (avg & 0x7f)) >> 7) < 2) shade = 2;
    else if (shade > 126) shade = 126;
    return (avg & 0xff80) + shade;
}

/** Per-texture data the rasteriser needs (cb.i / m / l / k). */
export interface SoftTexture { pixels: Int32Array | null; small: boolean; opaque: boolean; averageHsl: number }

export class SoftRaster623 {
    /** colour (ARGB ints, like the client's int[] frame buffer) and depth buffer */
    n: Int32Array; c: Int32Array;
    /** row start offsets, stride, height, width */
    i: Int32Array; m: number; r: number; p: number;
    /** per-face flags: x clipping needed (o), alpha 0..255 (f), fast Gouraud (a), depth write (hg) */
    o = false; f = 0; a = false; hg = true;
    /** projection centre and scale (cb.la) */
    g = 0; b = 0; X = 512; W = 512;
    /** current texture: 64x64 (d) and opaque (j) */
    private d = false; private j = false;
    textures: ReadonlyMap<number, SoftTexture> = new Map();
    constructor(width: number, height: number, palette: Int32Array) {
        this.m = width; this.p = width; this.r = height;
        this.n = new Int32Array(width * height); this.c = new Int32Array(width * height);
        this.i = new Int32Array(height);
        for (let y = 0; y < height; y++) this.i[y] = y * width;
        PAL = palette;
    }
    /** J(0,0,w,h,0,0) + ya(): clear colour to 0 and depth to Integer.MAX_VALUE */
    clear() { this.n.fill(0); this.c.fill(0x7fffffff); }
    private tex(id: number): Int32Array | null { return this.textures.get(id)?.pixels ?? null; }
    private texAvg(id: number): number { return (this.textures.get(id)?.averageHsl ?? 0) & 0xffff; }
    private texSmall(id: number): boolean { return this.textures.get(id)?.small ?? false; }
    private texOpaque(id: number): boolean { return this.textures.get(id)?.opaque ?? true; }
    usePalette(palette: Int32Array) { PAL = palette; }
    get pal(): Int32Array { return PAL; }

    /** ue.a(int[], int[], int, int, int, int, int, int, int): flat scanline (depth tested, depth written). */
    flatScan(px: Int32Array, depth: Int32Array, off: number, colour: number, _t: number, x0: number, x1: number, z: number, dz: number): void {
        if (this.o) {
            if (x1 > this.p) x1 = this.p;
            if (x0 < 0) x0 = 0;
        }
        if (x0 >= x1) return;
        off += x0 - 1;
        let n = x1 - x0;
        z += dz * x0;
        if (this.f === 0) {
            while (--n >= 0) {
                if (z < depth[++off]) { px[off] = colour; depth[off] = z; }
                z += dz;
            }
            return;
        }
        if (this.f === 254) {
            // alpha -2 faces: copy the right neighbour, never at the buffer edges
            if (x0 === 0 || x1 > this.p - 1) return;
            while (--n >= 0) {
                if (z < depth[++off]) px[off - 1] = px[off];
                z += dz;
            }
            return;
        }
        const a = this.f, ia = 256 - this.f;
        colour = ((((colour & 0xff00ff) * ia) >> 8) & 0xff00ff) + ((((colour & 0xff00) * ia) >> 8) & 0xff00);
        while (--n >= 0) {
            if (z < depth[++off]) {
                const d = px[off];
                px[off] = colour + ((((d & 0xff00ff) * a) >> 8) & 0xff00ff) + ((((d & 0xff00) * a) >> 8) & 0xff00);
                depth[off] = z;
            }
            z += dz;
        }
    }

    flat(n2: number, n3: number, n4: number, n5: number, n6: number, n7: number, n8: number, n9: number, n10: number, n11: number): void {
        let n12 = 0;
        let n13 = n6 - n5;
        let n14 = n3 - n2;
        let n15 = n7 - n5;
        let n16 = n4 - n2;
        let n17 = n9 - n8;
        let n18 = n10 - n8;
        let n19 = 0;
        if (n3 != n2) {
            n19 = idiv(n6 - n5 << 16, (n3 - n2));
        }
        let n20 = 0;
        if (n4 != n3) {
            n20 = idiv(n7 - n6 << 16, (n4 - n3));
        }
        let n21 = 0;
        if (n4 != n2) {
            n21 = idiv(n5 - n7 << 16, (n2 - n4));
        }
        if ((n12 = n13 * n16 - n15 * n14) == 0) {
            return;
        }
        let n22 = idiv(n17 * n16 - n18 * n14 << 8, n12);
        let n23 = idiv(n18 * n13 - n17 * n15 << 8, n12);
        if (n2 <= n3 && n2 <= n4) {
            if (n2 >= this.r) {
                return;
            }
            if (n3 > this.r) {
                n3 = this.r;
            }
            if (n4 > this.r) {
                n4 = this.r;
            }
            n8 = (n8 << 8) - n22 * n5 + n22;
            if (n3 < n4) {
                n7 = n5 <<= 16;
                if (n2 < 0) {
                    n7 -= n21 * n2;
                    n5 -= n19 * n2;
                    n8 -= n23 * n2;
                    n2 = 0;
                }
                n6 <<= 16;
                if (n3 < 0) {
                    n6 -= n20 * n3;
                    n3 = 0;
                }
                if (n2 != n3 && n21 < n19 || n2 == n3 && n21 > n20) {
                    n4 -= n3;
                    n3 -= n2;
                    n2 = this.i[n2];
                    while (--n3 >= 0) {
                        this.flatScan(this.n, this.c, n2, n11, 0, n7 >> 16, n5 >> 16, n8, n22);
                        n7 += n21;
                        n5 += n19;
                        n8 += n23;
                        n2 += this.m;
                    }
                    while (--n4 >= 0) {
                        this.flatScan(this.n, this.c, n2, n11, 0, n7 >> 16, n6 >> 16, n8, n22);
                        n7 += n21;
                        n6 += n20;
                        n8 += n23;
                        n2 += this.m;
                    }
                    return;
                }
                n4 -= n3;
                n3 -= n2;
                n2 = this.i[n2];
                while (--n3 >= 0) {
                    this.flatScan(this.n, this.c, n2, n11, 0, n5 >> 16, n7 >> 16, n8, n22);
                    n7 += n21;
                    n5 += n19;
                    n8 += n23;
                    n2 += this.m;
                }
                while (--n4 >= 0) {
                    this.flatScan(this.n, this.c, n2, n11, 0, n6 >> 16, n7 >> 16, n8, n22);
                    n7 += n21;
                    n6 += n20;
                    n8 += n23;
                    n2 += this.m;
                }
                return;
            }
            n6 = n5 <<= 16;
            if (n2 < 0) {
                n6 -= n21 * n2;
                n5 -= n19 * n2;
                n8 -= n23 * n2;
                n2 = 0;
            }
            n7 <<= 16;
            if (n4 < 0) {
                n7 -= n20 * n4;
                n4 = 0;
            }
            if (n2 != n4 && n21 < n19 || n2 == n4 && n20 > n19) {
                n3 -= n4;
                n4 -= n2;
                n2 = this.i[n2];
                while (--n4 >= 0) {
                    this.flatScan(this.n, this.c, n2, n11, 0, n6 >> 16, n5 >> 16, n8, n22);
                    n6 += n21;
                    n5 += n19;
                    n8 += n23;
                    n2 += this.m;
                }
                while (--n3 >= 0) {
                    this.flatScan(this.n, this.c, n2, n11, 0, n7 >> 16, n5 >> 16, n8, n22);
                    n7 += n20;
                    n5 += n19;
                    n8 += n23;
                    n2 += this.m;
                }
                return;
            }
            n3 -= n4;
            n4 -= n2;
            n2 = this.i[n2];
            while (--n4 >= 0) {
                this.flatScan(this.n, this.c, n2, n11, 0, n5 >> 16, n6 >> 16, n8, n22);
                n6 += n21;
                n5 += n19;
                n8 += n23;
                n2 += this.m;
            }
            while (--n3 >= 0) {
                this.flatScan(this.n, this.c, n2, n11, 0, n5 >> 16, n7 >> 16, n8, n22);
                n7 += n20;
                n5 += n19;
                n8 += n23;
                n2 += this.m;
            }
            return;
        }
        if (n3 <= n4) {
            if (n3 >= this.r) {
                return;
            }
            if (n4 > this.r) {
                n4 = this.r;
            }
            if (n2 > this.r) {
                n2 = this.r;
            }
            n9 = (n9 << 8) - n22 * n6 + n22;
            if (n4 < n2) {
                n5 = n6 <<= 16;
                if (n3 < 0) {
                    n5 -= n19 * n3;
                    n6 -= n20 * n3;
                    n9 -= n23 * n3;
                    n3 = 0;
                }
                n7 <<= 16;
                if (n4 < 0) {
                    n7 -= n21 * n4;
                    n4 = 0;
                }
                if (n3 != n4 && n19 < n20 || n3 == n4 && n19 > n21) {
                    n2 -= n4;
                    n4 -= n3;
                    n3 = this.i[n3];
                    while (--n4 >= 0) {
                        this.flatScan(this.n, this.c, n3, n11, 0, n5 >> 16, n6 >> 16, n9, n22);
                        n5 += n19;
                        n6 += n20;
                        n9 += n23;
                        n3 += this.m;
                    }
                    while (--n2 >= 0) {
                        this.flatScan(this.n, this.c, n3, n11, 0, n5 >> 16, n7 >> 16, n9, n22);
                        n5 += n19;
                        n7 += n21;
                        n9 += n23;
                        n3 += this.m;
                    }
                    return;
                }
                n2 -= n4;
                n4 -= n3;
                n3 = this.i[n3];
                while (--n4 >= 0) {
                    this.flatScan(this.n, this.c, n3, n11, 0, n6 >> 16, n5 >> 16, n9, n22);
                    n5 += n19;
                    n6 += n20;
                    n9 += n23;
                    n3 += this.m;
                }
                while (--n2 >= 0) {
                    this.flatScan(this.n, this.c, n3, n11, 0, n7 >> 16, n5 >> 16, n9, n22);
                    n5 += n19;
                    n7 += n21;
                    n9 += n23;
                    n3 += this.m;
                }
                return;
            }
            n7 = n6 <<= 16;
            if (n3 < 0) {
                n7 -= n19 * n3;
                n6 -= n20 * n3;
                n9 -= n23 * n3;
                n3 = 0;
            }
            n5 <<= 16;
            if (n2 < 0) {
                n5 -= n21 * n2;
                n2 = 0;
            }
            if (n19 < n20) {
                n4 -= n2;
                n2 -= n3;
                n3 = this.i[n3];
                while (--n2 >= 0) {
                    this.flatScan(this.n, this.c, n3, n11, 0, n7 >> 16, n6 >> 16, n9, n22);
                    n7 += n19;
                    n6 += n20;
                    n9 += n23;
                    n3 += this.m;
                }
                while (--n4 >= 0) {
                    this.flatScan(this.n, this.c, n3, n11, 0, n5 >> 16, n6 >> 16, n9, n22);
                    n5 += n21;
                    n6 += n20;
                    n9 += n23;
                    n3 += this.m;
                }
                return;
            }
            n4 -= n2;
            n2 -= n3;
            n3 = this.i[n3];
            while (--n2 >= 0) {
                this.flatScan(this.n, this.c, n3, n11, 0, n6 >> 16, n7 >> 16, n9, n22);
                n7 += n19;
                n6 += n20;
                n9 += n23;
                n3 += this.m;
            }
            while (--n4 >= 0) {
                this.flatScan(this.n, this.c, n3, n11, 0, n6 >> 16, n5 >> 16, n9, n22);
                n5 += n21;
                n6 += n20;
                n9 += n23;
                n3 += this.m;
            }
            return;
        }
        if (n4 >= this.r) {
            return;
        }
        if (n2 > this.r) {
            n2 = this.r;
        }
        if (n3 > this.r) {
            n3 = this.r;
        }
        n10 = (n10 << 8) - n22 * n7 + n22;
        if (n2 < n3) {
            n6 = n7 <<= 16;
            if (n4 < 0) {
                n6 -= n20 * n4;
                n7 -= n21 * n4;
                n10 -= n23 * n4;
                n4 = 0;
            }
            n5 <<= 16;
            if (n2 < 0) {
                n5 -= n19 * n2;
                n2 = 0;
            }
            if (n20 < n21) {
                n3 -= n2;
                n2 -= n4;
                n4 = this.i[n4];
                while (--n2 >= 0) {
                    this.flatScan(this.n, this.c, n4, n11, 0, n6 >> 16, n7 >> 16, n10, n22);
                    n6 += n20;
                    n7 += n21;
                    n10 += n23;
                    n4 += this.m;
                }
                while (--n3 >= 0) {
                    this.flatScan(this.n, this.c, n4, n11, 0, n6 >> 16, n5 >> 16, n10, n22);
                    n6 += n20;
                    n5 += n19;
                    n10 += n23;
                    n4 += this.m;
                }
                return;
            }
            n3 -= n2;
            n2 -= n4;
            n4 = this.i[n4];
            while (--n2 >= 0) {
                this.flatScan(this.n, this.c, n4, n11, 0, n7 >> 16, n6 >> 16, n10, n22);
                n6 += n20;
                n7 += n21;
                n10 += n23;
                n4 += this.m;
            }
            while (--n3 >= 0) {
                this.flatScan(this.n, this.c, n4, n11, 0, n5 >> 16, n6 >> 16, n10, n22);
                n6 += n20;
                n5 += n19;
                n10 += n23;
                n4 += this.m;
            }
            return;
        }
        n5 = n7 <<= 16;
        if (n4 < 0) {
            n5 -= n20 * n4;
            n7 -= n21 * n4;
            n10 -= n23 * n4;
            n4 = 0;
        }
        n6 <<= 16;
        if (n3 < 0) {
            n6 -= n19 * n3;
            n3 = 0;
        }
        if (n20 < n21) {
            n2 -= n3;
            n3 -= n4;
            n4 = this.i[n4];
            while (--n3 >= 0) {
                this.flatScan(this.n, this.c, n4, n11, 0, n5 >> 16, n7 >> 16, n10, n22);
                n5 += n20;
                n7 += n21;
                n10 += n23;
                n4 += this.m;
            }
            while (--n2 >= 0) {
                this.flatScan(this.n, this.c, n4, n11, 0, n6 >> 16, n7 >> 16, n10, n22);
                n6 += n19;
                n7 += n21;
                n10 += n23;
                n4 += this.m;
            }
            return;
        }
        n2 -= n3;
        n3 -= n4;
        n4 = this.i[n4];
        while (--n3 >= 0) {
            this.flatScan(this.n, this.c, n4, n11, 0, n7 >> 16, n5 >> 16, n10, n22);
            n5 += n20;
            n7 += n21;
            n10 += n23;
            n4 += this.m;
        }
        while (--n2 >= 0) {
            this.flatScan(this.n, this.c, n4, n11, 0, n7 >> 16, n6 >> 16, n10, n22);
            n6 += n19;
            n7 += n21;
            n10 += n23;
            n4 += this.m;
        }
    }




    gouraud(n2: number, n3: number, n4: number, n5: number, n6: number, n7: number, n8: number, n9: number, n10: number, n11: number, n12: number, n13: number): void {
        let n14 = n6 - n5;
        let n15 = n3 - n2;
        let n16 = n7 - n5;
        let n17 = n4 - n2;
        let n18 = n12 - n11;
        let n19 = n13 - n11;
        let n20 = n9 - n8;
        let n21 = n10 - n8;
        let n22 = n4 != n3 ? idiv(n7 - n6 << 16, (n4 - n3)) : 0;
        let n23 = n3 != n2 ? idiv(n14 << 16, n15) : 0;
        let n24 = n4 != n2 ? idiv(n16 << 16, n17) : 0;
        let n25 = n14 * n17 - n16 * n15;
        if (n25 == 0) {
            return;
        }
        let n26 = idiv(n18 * n17 - n19 * n15 << 8, n25);
        let n27 = idiv(n19 * n14 - n18 * n16 << 8, n25);
        let n28 = idiv(n20 * n17 - n21 * n15 << 8, n25);
        let n29 = idiv(n21 * n14 - n20 * n16 << 8, n25);
        if (n2 <= n3 && n2 <= n4) {
            if (n2 >= this.r) {
                return;
            }
            if (n3 > this.r) {
                n3 = this.r;
            }
            if (n4 > this.r) {
                n4 = this.r;
            }
            n11 = (n11 << 8) - n26 * n5 + n26;
            n8 = (n8 << 8) - n28 * n5 + n28;
            if (n3 < n4) {
                n7 = n5 <<= 16;
                if (n2 < 0) {
                    n7 -= n24 * n2;
                    n5 -= n23 * n2;
                    n11 -= n27 * n2;
                    n8 -= n29 * n2;
                    n2 = 0;
                }
                n6 <<= 16;
                if (n3 < 0) {
                    n6 -= n22 * n3;
                    n3 = 0;
                }
                if (n2 != n3 && n24 < n23 || n2 == n3 && n24 > n22) {
                    n4 -= n3;
                    n3 -= n2;
                    n2 = this.i[n2];
                    while (--n3 >= 0) {
                        this.gouraudScan(this.n, this.c, n2, 0, 0, n7 >> 16, n5 >> 16, n11, n26, n8, n28);
                        n7 += n24;
                        n5 += n23;
                        n11 += n27;
                        n8 += n29;
                        n2 += this.m;
                    }
                    while (--n4 >= 0) {
                        this.gouraudScan(this.n, this.c, n2, 0, 0, n7 >> 16, n6 >> 16, n11, n26, n8, n28);
                        n7 += n24;
                        n6 += n22;
                        n11 += n27;
                        n8 += n29;
                        n2 += this.m;
                    }
                    return;
                }
                n4 -= n3;
                n3 -= n2;
                n2 = this.i[n2];
                while (--n3 >= 0) {
                    this.gouraudScan(this.n, this.c, n2, 0, 0, n5 >> 16, n7 >> 16, n11, n26, n8, n28);
                    n7 += n24;
                    n5 += n23;
                    n11 += n27;
                    n8 += n29;
                    n2 += this.m;
                }
                while (--n4 >= 0) {
                    this.gouraudScan(this.n, this.c, n2, 0, 0, n6 >> 16, n7 >> 16, n11, n26, n8, n28);
                    n7 += n24;
                    n6 += n22;
                    n11 += n27;
                    n8 += n29;
                    n2 += this.m;
                }
                return;
            }
            n6 = n5 <<= 16;
            if (n2 < 0) {
                n6 -= n24 * n2;
                n5 -= n23 * n2;
                n11 -= n27 * n2;
                n8 -= n29 * n2;
                n2 = 0;
            }
            n7 <<= 16;
            if (n4 < 0) {
                n7 -= n22 * n4;
                n4 = 0;
            }
            if (n2 != n4 && n24 < n23 || n2 == n4 && n22 > n23) {
                n3 -= n4;
                n4 -= n2;
                n2 = this.i[n2];
                while (--n4 >= 0) {
                    this.gouraudScan(this.n, this.c, n2, 0, 0, n6 >> 16, n5 >> 16, n11, n26, n8, n28);
                    n6 += n24;
                    n5 += n23;
                    n11 += n27;
                    n8 += n29;
                    n2 += this.m;
                }
                while (--n3 >= 0) {
                    this.gouraudScan(this.n, this.c, n2, 0, 0, n7 >> 16, n5 >> 16, n11, n26, n8, n28);
                    n7 += n22;
                    n5 += n23;
                    n11 += n27;
                    n8 += n29;
                    n2 += this.m;
                }
                return;
            }
            n3 -= n4;
            n4 -= n2;
            n2 = this.i[n2];
            while (--n4 >= 0) {
                this.gouraudScan(this.n, this.c, n2, 0, 0, n5 >> 16, n6 >> 16, n11, n26, n8, n28);
                n6 += n24;
                n5 += n23;
                n11 += n27;
                n8 += n29;
                n2 += this.m;
            }
            while (--n3 >= 0) {
                this.gouraudScan(this.n, this.c, n2, 0, 0, n5 >> 16, n7 >> 16, n11, n26, n8, n28);
                n7 += n22;
                n5 += n23;
                n11 += n27;
                n8 += n29;
                n2 += this.m;
            }
            return;
        }
        if (n3 <= n4) {
            if (n3 >= this.r) {
                return;
            }
            if (n4 > this.r) {
                n4 = this.r;
            }
            if (n2 > this.r) {
                n2 = this.r;
            }
            n12 = (n12 << 8) - n26 * n6 + n26;
            n9 = (n9 << 8) - n28 * n6 + n28;
            if (n4 < n2) {
                n5 = n6 <<= 16;
                if (n3 < 0) {
                    n5 -= n23 * n3;
                    n6 -= n22 * n3;
                    n12 -= n27 * n3;
                    n9 -= n29 * n3;
                    n3 = 0;
                }
                n7 <<= 16;
                if (n4 < 0) {
                    n7 -= n24 * n4;
                    n4 = 0;
                }
                if (n3 != n4 && n23 < n22 || n3 == n4 && n23 > n24) {
                    n2 -= n4;
                    n4 -= n3;
                    n3 = this.i[n3];
                    while (--n4 >= 0) {
                        this.gouraudScan(this.n, this.c, n3, 0, 0, n5 >> 16, n6 >> 16, n12, n26, n9, n28);
                        n5 += n23;
                        n6 += n22;
                        n12 += n27;
                        n9 += n29;
                        n3 += this.m;
                    }
                    while (--n2 >= 0) {
                        this.gouraudScan(this.n, this.c, n3, 0, 0, n5 >> 16, n7 >> 16, n12, n26, n9, n28);
                        n5 += n23;
                        n7 += n24;
                        n12 += n27;
                        n9 += n29;
                        n3 += this.m;
                    }
                    return;
                }
                n2 -= n4;
                n4 -= n3;
                n3 = this.i[n3];
                while (--n4 >= 0) {
                    this.gouraudScan(this.n, this.c, n3, 0, 0, n6 >> 16, n5 >> 16, n12, n26, n9, n28);
                    n5 += n23;
                    n6 += n22;
                    n12 += n27;
                    n9 += n29;
                    n3 += this.m;
                }
                while (--n2 >= 0) {
                    this.gouraudScan(this.n, this.c, n3, 0, 0, n7 >> 16, n5 >> 16, n12, n26, n9, n28);
                    n5 += n23;
                    n7 += n24;
                    n12 += n27;
                    n9 += n29;
                    n3 += this.m;
                }
                return;
            }
            n7 = n6 <<= 16;
            if (n3 < 0) {
                n7 -= n23 * n3;
                n6 -= n22 * n3;
                n12 -= n27 * n3;
                n9 -= n29 * n3;
                n3 = 0;
            }
            n5 <<= 16;
            if (n2 < 0) {
                n5 -= n24 * n2;
                n2 = 0;
            }
            if (n23 < n22) {
                n4 -= n2;
                n2 -= n3;
                n3 = this.i[n3];
                while (--n2 >= 0) {
                    this.gouraudScan(this.n, this.c, n3, 0, 0, n7 >> 16, n6 >> 16, n12, n26, n9, n28);
                    n7 += n23;
                    n6 += n22;
                    n12 += n27;
                    n9 += n29;
                    n3 += this.m;
                }
                while (--n4 >= 0) {
                    this.gouraudScan(this.n, this.c, n3, 0, 0, n5 >> 16, n6 >> 16, n12, n26, n9, n28);
                    n5 += n24;
                    n6 += n22;
                    n12 += n27;
                    n9 += n29;
                    n3 += this.m;
                }
                return;
            }
            n4 -= n2;
            n2 -= n3;
            n3 = this.i[n3];
            while (--n2 >= 0) {
                this.gouraudScan(this.n, this.c, n3, 0, 0, n6 >> 16, n7 >> 16, n12, n26, n9, n28);
                n7 += n23;
                n6 += n22;
                n12 += n27;
                n9 += n29;
                n3 += this.m;
            }
            while (--n4 >= 0) {
                this.gouraudScan(this.n, this.c, n3, 0, 0, n6 >> 16, n5 >> 16, n12, n26, n9, n28);
                n5 += n24;
                n6 += n22;
                n12 += n27;
                n9 += n29;
                n3 += this.m;
            }
            return;
        }
        if (n4 >= this.r) {
            return;
        }
        if (n2 > this.r) {
            n2 = this.r;
        }
        if (n3 > this.r) {
            n3 = this.r;
        }
        n13 = (n13 << 8) - n26 * n7 + n26;
        n10 = (n10 << 8) - n28 * n7 + n28;
        if (n2 < n3) {
            n6 = n7 <<= 16;
            if (n4 < 0) {
                n6 -= n22 * n4;
                n7 -= n24 * n4;
                n13 -= n27 * n4;
                n10 -= n29 * n4;
                n4 = 0;
            }
            n5 <<= 16;
            if (n2 < 0) {
                n5 -= n23 * n2;
                n2 = 0;
            }
            if (n22 < n24) {
                n3 -= n2;
                n2 -= n4;
                n4 = this.i[n4];
                while (--n2 >= 0) {
                    this.gouraudScan(this.n, this.c, n4, 0, 0, n6 >> 16, n7 >> 16, n13, n26, n10, n28);
                    n6 += n22;
                    n7 += n24;
                    n13 += n27;
                    n10 += n29;
                    n4 += this.m;
                }
                while (--n3 >= 0) {
                    this.gouraudScan(this.n, this.c, n4, 0, 0, n6 >> 16, n5 >> 16, n13, n26, n10, n28);
                    n6 += n22;
                    n5 += n23;
                    n13 += n27;
                    n10 += n29;
                    n4 += this.m;
                }
                return;
            }
            n3 -= n2;
            n2 -= n4;
            n4 = this.i[n4];
            while (--n2 >= 0) {
                this.gouraudScan(this.n, this.c, n4, 0, 0, n7 >> 16, n6 >> 16, n13, n26, n10, n28);
                n6 += n22;
                n7 += n24;
                n13 += n27;
                n10 += n29;
                n4 += this.m;
            }
            while (--n3 >= 0) {
                this.gouraudScan(this.n, this.c, n4, 0, 0, n5 >> 16, n6 >> 16, n13, n26, n10, n28);
                n6 += n22;
                n5 += n23;
                n13 += n27;
                n10 += n29;
                n4 += this.m;
            }
            return;
        }
        n5 = n7 <<= 16;
        if (n4 < 0) {
            n5 -= n22 * n4;
            n7 -= n24 * n4;
            n13 -= n27 * n4;
            n10 -= n29 * n4;
            n4 = 0;
        }
        n6 <<= 16;
        if (n3 < 0) {
            n6 -= n23 * n3;
            n3 = 0;
        }
        if (n22 < n24) {
            n2 -= n3;
            n3 -= n4;
            n4 = this.i[n4];
            while (--n3 >= 0) {
                this.gouraudScan(this.n, this.c, n4, 0, 0, n5 >> 16, n7 >> 16, n13, n26, n10, n28);
                n5 += n22;
                n7 += n24;
                n13 += n27;
                n10 += n29;
                n4 += this.m;
            }
            while (--n2 >= 0) {
                this.gouraudScan(this.n, this.c, n4, 0, 0, n6 >> 16, n7 >> 16, n13, n26, n10, n28);
                n6 += n23;
                n7 += n24;
                n13 += n27;
                n10 += n29;
                n4 += this.m;
            }
            return;
        }
        n2 -= n3;
        n3 -= n4;
        n4 = this.i[n4];
        while (--n3 >= 0) {
            this.gouraudScan(this.n, this.c, n4, 0, 0, n7 >> 16, n5 >> 16, n13, n26, n10, n28);
            n5 += n22;
            n7 += n24;
            n13 += n27;
            n10 += n29;
            n4 += this.m;
        }
        while (--n2 >= 0) {
            this.gouraudScan(this.n, this.c, n4, 0, 0, n7 >> 16, n6 >> 16, n13, n26, n10, n28);
            n6 += n23;
            n7 += n24;
            n13 += n27;
            n10 += n29;
            n4 += this.m;
        }
    }




    textured(n2: number, n3: number, n4: number, n5: number, n6: number, n7: number, n8: number, n9: number, n10: number, n11: number, n12: number, n13: number, n14: number, n15: number, n16: number, n17: number, n18: number, n19: number, n20: number, n21: number, n22: number, n23: number): void {
        let n24 = 0;
        const nArray = this.tex(n23);
        if (nArray === null) {
            let n25 = this.texAvg(n23);
            this.gouraud(n2, n3, n4, n5, n6, n7, n8, n9, n10, texShade(n25, n11), texShade(n25, n12), texShade(n25, n13));
            return;
        }
        this.d = this.texSmall(n23);
        this.j = this.texOpaque(n23);
        let n26 = n6 - n5;
        let n27 = n3 - n2;
        let n28 = n7 - n5;
        let n29 = n4 - n2;
        let n30 = n12 - n11;
        let n31 = n13 - n11;
        let n32 = n9 - n8;
        let n33 = n10 - n8;
        let n34 = 0;
        if (n3 != n2) {
            n34 = idiv(n6 - n5 << 16, (n3 - n2));
        }
        let n35 = 0;
        if (n4 != n3) {
            n35 = idiv(n7 - n6 << 16, (n4 - n3));
        }
        let n36 = 0;
        if (n4 != n2) {
            n36 = idiv(n5 - n7 << 16, (n2 - n4));
        }
        if ((n24 = n26 * n29 - n28 * n27) == 0) {
            return;
        }
        let n37 = idiv(n30 * n29 - n31 * n27 << 9, n24);
        let n38 = idiv(n31 * n26 - n30 * n28 << 9, n24);
        let n39 = idiv(n32 * n29 - n33 * n27 << 8, n24);
        let n40 = idiv(n33 * n26 - n32 * n28 << 8, n24);
        let f2 = 8.0 / this.X;
        let f3 = this.W;
        n15 = n14 - n15;
        n18 = n17 - n18;
        n21 = n20 - n21;
        let f4 = (n16 -= n14) * n17 - (n19 -= n17) * n14;
        let f5 = (n19 * n20 - (n22 -= n20) * n17) * f2;
        let f6 = (n22 * n14 - n16 * n20) / f3;
        let f7 = n15 * n17 - n18 * n14;
        let f8 = (n18 * n20 - n21 * n17) * f2;
        let f9 = (n21 * n14 - n15 * n20) / f3;
        let f10 = n18 * n16 - n15 * n19;
        let f11 = (n21 * n19 - n18 * n22) * f2;
        let f12 = (n15 * n22 - n21 * n16) / f3;
        if (n2 <= n3 && n2 <= n4) {
            if (n2 >= this.r) {
                return;
            }
            if (n3 > this.r) {
                n3 = this.r;
            }
            if (n4 > this.r) {
                n4 = this.r;
            }
            n11 = (n11 << 9) - n37 * n5 + n37;
            n8 = (n8 << 8) - n39 * n5 + n39;
            if (n3 < n4) {
                n7 = n5 <<= 16;
                if (n2 < 0) {
                    n7 -= n36 * n2;
                    n5 -= n34 * n2;
                    n11 -= n38 * n2;
                    n8 -= n40 * n2;
                    n2 = 0;
                }
                n6 <<= 16;
                if (n3 < 0) {
                    n6 -= n35 * n3;
                    n3 = 0;
                }
                let n41 = n2 - this.b;
                f4 += f6 * n41;
                f7 += f9 * n41;
                f10 += f12 * n41;
                if (n2 != n3 && n36 < n34 || n2 == n3 && n36 > n35) {
                    n4 -= n3;
                    n3 -= n2;
                    n2 = this.i[n2];
                    while (--n3 >= 0) {
                        this.texScan(this.n, this.c, nArray, 0, 0, n2, n7 >> 16, n5 >> 16, n8, n39, n11, n37, f4, f7, f10, f5, f8, f11);
                        n7 += n36;
                        n5 += n34;
                        n11 += n38;
                        n8 += n40;
                        n2 += this.m;
                        f4 += f6;
                        f7 += f9;
                        f10 += f12;
                    }
                    while (--n4 >= 0) {
                        this.texScan(this.n, this.c, nArray, 0, 0, n2, n7 >> 16, n6 >> 16, n8, n39, n11, n37, f4, f7, f10, f5, f8, f11);
                        n7 += n36;
                        n6 += n35;
                        n11 += n38;
                        n8 += n40;
                        n2 += this.m;
                        f4 += f6;
                        f7 += f9;
                        f10 += f12;
                    }
                    return;
                }
                n4 -= n3;
                n3 -= n2;
                n2 = this.i[n2];
                while (--n3 >= 0) {
                    this.texScan(this.n, this.c, nArray, 0, 0, n2, n5 >> 16, n7 >> 16, n8, n39, n11, n37, f4, f7, f10, f5, f8, f11);
                    n7 += n36;
                    n5 += n34;
                    n11 += n38;
                    n8 += n40;
                    n2 += this.m;
                    f4 += f6;
                    f7 += f9;
                    f10 += f12;
                }
                while (--n4 >= 0) {
                    this.texScan(this.n, this.c, nArray, 0, 0, n2, n6 >> 16, n7 >> 16, n8, n39, n11, n37, f4, f7, f10, f5, f8, f11);
                    n7 += n36;
                    n6 += n35;
                    n11 += n38;
                    n8 += n40;
                    n2 += this.m;
                    f4 += f6;
                    f7 += f9;
                    f10 += f12;
                }
                return;
            }
            n6 = n5 <<= 16;
            if (n2 < 0) {
                n6 -= n36 * n2;
                n5 -= n34 * n2;
                n11 -= n38 * n2;
                n8 -= n40 * n2;
                n2 = 0;
            }
            n7 <<= 16;
            if (n4 < 0) {
                n7 -= n35 * n4;
                n4 = 0;
            }
            let n42 = n2 - this.b;
            f4 += f6 * n42;
            f7 += f9 * n42;
            f10 += f12 * n42;
            if (n2 != n4 && n36 < n34 || n2 == n4 && n35 > n34) {
                n3 -= n4;
                n4 -= n2;
                n2 = this.i[n2];
                while (--n4 >= 0) {
                    this.texScan(this.n, this.c, nArray, 0, 0, n2, n6 >> 16, n5 >> 16, n8, n39, n11, n37, f4, f7, f10, f5, f8, f11);
                    n6 += n36;
                    n5 += n34;
                    n11 += n38;
                    n8 += n40;
                    n2 += this.m;
                    f4 += f6;
                    f7 += f9;
                    f10 += f12;
                }
                while (--n3 >= 0) {
                    this.texScan(this.n, this.c, nArray, 0, 0, n2, n7 >> 16, n5 >> 16, n8, n39, n11, n37, f4, f7, f10, f5, f8, f11);
                    n7 += n35;
                    n5 += n34;
                    n11 += n38;
                    n8 += n40;
                    n2 += this.m;
                    f4 += f6;
                    f7 += f9;
                    f10 += f12;
                }
                return;
            }
            n3 -= n4;
            n4 -= n2;
            n2 = this.i[n2];
            while (--n4 >= 0) {
                this.texScan(this.n, this.c, nArray, 0, 0, n2, n5 >> 16, n6 >> 16, n8, n39, n11, n37, f4, f7, f10, f5, f8, f11);
                n6 += n36;
                n5 += n34;
                n11 += n38;
                n8 += n40;
                n2 += this.m;
                f4 += f6;
                f7 += f9;
                f10 += f12;
            }
            while (--n3 >= 0) {
                this.texScan(this.n, this.c, nArray, 0, 0, n2, n5 >> 16, n7 >> 16, n8, n39, n11, n37, f4, f7, f10, f5, f8, f11);
                n7 += n35;
                n5 += n34;
                n11 += n38;
                n8 += n40;
                n2 += this.m;
                f4 += f6;
                f7 += f9;
                f10 += f12;
            }
            return;
        }
        if (n3 <= n4) {
            if (n3 >= this.r) {
                return;
            }
            if (n4 > this.r) {
                n4 = this.r;
            }
            if (n2 > this.r) {
                n2 = this.r;
            }
            n12 = (n12 << 9) - n37 * n6 + n37;
            n9 = (n9 << 8) - n39 * n6 + n39;
            if (n4 < n2) {
                n5 = n6 <<= 16;
                if (n3 < 0) {
                    n5 -= n34 * n3;
                    n6 -= n35 * n3;
                    n12 -= n38 * n3;
                    n9 -= n40 * n3;
                    n3 = 0;
                }
                n7 <<= 16;
                if (n4 < 0) {
                    n7 -= n36 * n4;
                    n4 = 0;
                }
                let n43 = n3 - this.b;
                f4 += f6 * n43;
                f7 += f9 * n43;
                f10 += f12 * n43;
                if (n3 != n4 && n34 < n35 || n3 == n4 && n34 > n36) {
                    n2 -= n4;
                    n4 -= n3;
                    n3 = this.i[n3];
                    while (--n4 >= 0) {
                        this.texScan(this.n, this.c, nArray, 0, 0, n3, n5 >> 16, n6 >> 16, n9, n39, n12, n37, f4, f7, f10, f5, f8, f11);
                        n5 += n34;
                        n6 += n35;
                        n12 += n38;
                        n9 += n40;
                        n3 += this.m;
                        f4 += f6;
                        f7 += f9;
                        f10 += f12;
                    }
                    while (--n2 >= 0) {
                        this.texScan(this.n, this.c, nArray, 0, 0, n3, n5 >> 16, n7 >> 16, n9, n39, n12, n37, f4, f7, f10, f5, f8, f11);
                        n5 += n34;
                        n7 += n36;
                        n12 += n38;
                        n9 += n40;
                        n3 += this.m;
                        f4 += f6;
                        f7 += f9;
                        f10 += f12;
                    }
                    return;
                }
                n2 -= n4;
                n4 -= n3;
                n3 = this.i[n3];
                while (--n4 >= 0) {
                    this.texScan(this.n, this.c, nArray, 0, 0, n3, n6 >> 16, n5 >> 16, n9, n39, n12, n37, f4, f7, f10, f5, f8, f11);
                    n5 += n34;
                    n6 += n35;
                    n12 += n38;
                    n9 += n40;
                    n3 += this.m;
                    f4 += f6;
                    f7 += f9;
                    f10 += f12;
                }
                while (--n2 >= 0) {
                    this.texScan(this.n, this.c, nArray, 0, 0, n3, n7 >> 16, n5 >> 16, n9, n39, n12, n37, f4, f7, f10, f5, f8, f11);
                    n5 += n34;
                    n7 += n36;
                    n12 += n38;
                    n9 += n40;
                    n3 += this.m;
                    f4 += f6;
                    f7 += f9;
                    f10 += f12;
                }
                return;
            }
            n7 = n6 <<= 16;
            if (n3 < 0) {
                n7 -= n34 * n3;
                n6 -= n35 * n3;
                n12 -= n38 * n3;
                n9 -= n40 * n3;
                n3 = 0;
            }
            n5 <<= 16;
            if (n2 < 0) {
                n5 -= n36 * n2;
                n2 = 0;
            }
            let n44 = n3 - this.b;
            f4 += f6 * n44;
            f7 += f9 * n44;
            f10 += f12 * n44;
            if (n34 < n35) {
                n4 -= n2;
                n2 -= n3;
                n3 = this.i[n3];
                while (--n2 >= 0) {
                    this.texScan(this.n, this.c, nArray, 0, 0, n3, n7 >> 16, n6 >> 16, n9, n39, n12, n37, f4, f7, f10, f5, f8, f11);
                    n7 += n34;
                    n6 += n35;
                    n12 += n38;
                    n9 += n40;
                    n3 += this.m;
                    f4 += f6;
                    f7 += f9;
                    f10 += f12;
                }
                while (--n4 >= 0) {
                    this.texScan(this.n, this.c, nArray, 0, 0, n3, n5 >> 16, n6 >> 16, n9, n39, n12, n37, f4, f7, f10, f5, f8, f11);
                    n5 += n36;
                    n6 += n35;
                    n12 += n38;
                    n9 += n40;
                    n3 += this.m;
                    f4 += f6;
                    f7 += f9;
                    f10 += f12;
                }
                return;
            }
            n4 -= n2;
            n2 -= n3;
            n3 = this.i[n3];
            while (--n2 >= 0) {
                this.texScan(this.n, this.c, nArray, 0, 0, n3, n6 >> 16, n7 >> 16, n9, n39, n12, n37, f4, f7, f10, f5, f8, f11);
                n7 += n34;
                n6 += n35;
                n12 += n38;
                n9 += n40;
                n3 += this.m;
                f4 += f6;
                f7 += f9;
                f10 += f12;
            }
            while (--n4 >= 0) {
                this.texScan(this.n, this.c, nArray, 0, 0, n3, n6 >> 16, n5 >> 16, n9, n39, n12, n37, f4, f7, f10, f5, f8, f11);
                n5 += n36;
                n6 += n35;
                n12 += n38;
                n9 += n40;
                n3 += this.m;
                f4 += f6;
                f7 += f9;
                f10 += f12;
            }
            return;
        }
        if (n4 >= this.r) {
            return;
        }
        if (n2 > this.r) {
            n2 = this.r;
        }
        if (n3 > this.r) {
            n3 = this.r;
        }
        n13 = (n13 << 9) - n37 * n7 + n37;
        n10 = (n10 << 8) - n39 * n7 + n39;
        if (n2 < n3) {
            n6 = n7 <<= 16;
            if (n4 < 0) {
                n6 -= n35 * n4;
                n7 -= n36 * n4;
                n13 -= n38 * n4;
                n10 -= n40 * n4;
                n4 = 0;
            }
            n5 <<= 16;
            if (n2 < 0) {
                n5 -= n34 * n2;
                n2 = 0;
            }
            let n45 = n4 - this.b;
            f4 += f6 * n45;
            f7 += f9 * n45;
            f10 += f12 * n45;
            if (n35 < n36) {
                n3 -= n2;
                n2 -= n4;
                n4 = this.i[n4];
                while (--n2 >= 0) {
                    this.texScan(this.n, this.c, nArray, 0, 0, n4, n6 >> 16, n7 >> 16, n10, n39, n13, n37, f4, f7, f10, f5, f8, f11);
                    n6 += n35;
                    n7 += n36;
                    n13 += n38;
                    n10 += n40;
                    n4 += this.m;
                    f4 += f6;
                    f7 += f9;
                    f10 += f12;
                }
                while (--n3 >= 0) {
                    this.texScan(this.n, this.c, nArray, 0, 0, n4, n6 >> 16, n5 >> 16, n10, n39, n13, n37, f4, f7, f10, f5, f8, f11);
                    n6 += n35;
                    n5 += n34;
                    n13 += n38;
                    n10 += n40;
                    n4 += this.m;
                    f4 += f6;
                    f7 += f9;
                    f10 += f12;
                }
                return;
            }
            n3 -= n2;
            n2 -= n4;
            n4 = this.i[n4];
            while (--n2 >= 0) {
                this.texScan(this.n, this.c, nArray, 0, 0, n4, n7 >> 16, n6 >> 16, n10, n39, n13, n37, f4, f7, f10, f5, f8, f11);
                n6 += n35;
                n7 += n36;
                n13 += n38;
                n10 += n40;
                n4 += this.m;
                f4 += f6;
                f7 += f9;
                f10 += f12;
            }
            while (--n3 >= 0) {
                this.texScan(this.n, this.c, nArray, 0, 0, n4, n5 >> 16, n6 >> 16, n10, n39, n13, n37, f4, f7, f10, f5, f8, f11);
                n6 += n35;
                n5 += n34;
                n13 += n38;
                n10 += n40;
                n4 += this.m;
                f4 += f6;
                f7 += f9;
                f10 += f12;
            }
            return;
        }
        n5 = n7 <<= 16;
        if (n4 < 0) {
            n5 -= n35 * n4;
            n7 -= n36 * n4;
            n13 -= n38 * n4;
            n10 -= n40 * n4;
            n4 = 0;
        }
        n6 <<= 16;
        if (n3 < 0) {
            n6 -= n34 * n3;
            n3 = 0;
        }
        let n46 = n4 - this.b;
        f4 += f6 * n46;
        f7 += f9 * n46;
        f10 += f12 * n46;
        if (n35 < n36) {
            n2 -= n3;
            n3 -= n4;
            n4 = this.i[n4];
            while (--n3 >= 0) {
                this.texScan(this.n, this.c, nArray, 0, 0, n4, n5 >> 16, n7 >> 16, n10, n39, n13, n37, f4, f7, f10, f5, f8, f11);
                n5 += n35;
                n7 += n36;
                n13 += n38;
                n10 += n40;
                n4 += this.m;
                f4 += f6;
                f7 += f9;
                f10 += f12;
            }
            while (--n2 >= 0) {
                this.texScan(this.n, this.c, nArray, 0, 0, n4, n6 >> 16, n7 >> 16, n10, n39, n13, n37, f4, f7, f10, f5, f8, f11);
                n6 += n34;
                n7 += n36;
                n13 += n38;
                n10 += n40;
                n4 += this.m;
                f4 += f6;
                f7 += f9;
                f10 += f12;
            }
            return;
        }
        n2 -= n3;
        n3 -= n4;
        n4 = this.i[n4];
        while (--n3 >= 0) {
            this.texScan(this.n, this.c, nArray, 0, 0, n4, n7 >> 16, n5 >> 16, n10, n39, n13, n37, f4, f7, f10, f5, f8, f11);
            n5 += n35;
            n7 += n36;
            n13 += n38;
            n10 += n40;
            n4 += this.m;
            f4 += f6;
            f7 += f9;
            f10 += f12;
        }
        while (--n2 >= 0) {
            this.texScan(this.n, this.c, nArray, 0, 0, n4, n7 >> 16, n6 >> 16, n10, n39, n13, n37, f4, f7, f10, f5, f8, f11);
            n6 += n34;
            n7 += n36;
            n13 += n38;
            n10 += n40;
            n4 += this.m;
            f4 += f6;
            f7 += f9;
            f10 += f12;
        }
    }




    texScan(nArray: Int32Array, nArray2: Int32Array, nArray3: Int32Array, n2: number, n3: number, n4: number, n5: number, n6: number, n7: number, n8: number, n9: number, n10: number, f2: number, f3: number, f4: number, f5: number, f6: number, f7: number): void {
        if (this.o) {
            if (n6 > this.p) {
                n6 = this.p;
            }
            if (n5 < 0) {
                n5 = 0;
            }
        }
        if (n5 >= n6) {
            return;
        }
        n4 += n5;
        n9 += n10 * n5;
        n7 += n8 * n5;
        if (this.f == 0) {
            if (this.hg) {
                this.texScanOpaque(nArray, nArray2, nArray3, n2, n3, n4, n5, n6, n7, n8, n9, n10, f2, f3, f4, f5, f6, f7);
                return;
            }
            this.texScanOpaque(nArray, nArray2, nArray3, n2, n3, n4, n5, n6, n7, n8, n9, n10, f2, f3, f4, f5, f6, f7);
            return;
        }
        if (this.hg) {
            this.texScanAlpha(nArray, nArray2, nArray3, n2, n3, n4, n5, n6, n7, n8, n9, n10, f2, f3, f4, f5, f6, f7);
            return;
        }
        this.texScanAlpha(nArray, nArray2, nArray3, n2, n3, n4, n5, n6, n7, n8, n9, n10, f2, f3, f4, f5, f6, f7);
    }



    gouraudScan(nArray: Int32Array, nArray2: Int32Array, n2: number, n3: number, n4: number, n5: number, n6: number, n7: number, n8: number, n9: number, n10: number): void {
        block62: {
            block59: {
                block61: {
                    let n11 = 0;
                    block60: {
                        block54: {
                            block58: {
                                block55: {
                                    block57: {
                                        let n12 = 0;
                                        block56: {
                                            if (this.o) {
                                                if (n6 > this.p) {
                                                    n6 = this.p;
                                                }
                                                if (n5 < 0) {
                                                    n5 = 0;
                                                }
                                            }
                                            if (n5 >= n6) {
                                                return;
                                            }
                                            n2 += n5 - 1;
                                            n7 += n8 * n5;
                                            n9 += n10 * n5;
                                            if (!this.hg) break block54;
                                            if (!this.a) break block55;
                                            n4 = n6 - n5 >> 2;
                                            n8 <<= 2;
                                            if (this.f != 0) break block56;
                                            if (n4 > 0) {
                                                do {
                                                    n3 = PAL[n7 >> 8];
                                                    n7 += n8;
                                                    if (n9 < nArray2[++n2]) {
                                                        nArray[n2] = n3;
                                                        nArray2[n2] = n9;
                                                    }
                                                    if ((n9 += n10) < nArray2[++n2]) {
                                                        nArray[n2] = n3;
                                                        nArray2[n2] = n9;
                                                    }
                                                    if ((n9 += n10) < nArray2[++n2]) {
                                                        nArray[n2] = n3;
                                                        nArray2[n2] = n9;
                                                    }
                                                    if ((n9 += n10) < nArray2[++n2]) {
                                                        nArray[n2] = n3;
                                                        nArray2[n2] = n9;
                                                    }
                                                    n9 += n10;
                                                } while (--n4 > 0);
                                            }
                                            if ((n4 = n6 - n5 & 3) > 0) {
                                                n3 = PAL[n7 >> 8];
                                                do {
                                                    if (n9 < nArray2[++n2]) {
                                                        nArray[n2] = n3;
                                                        nArray2[n2] = n9;
                                                    }
                                                    n9 += n10;
                                                } while (--n4 > 0);
                                                return;
                                            }
                                            break block57;
                                        }
                                        let n13 = this.f;
                                        let n14 = 256 - this.f;
                                        if (n4 > 0) {
                                            do {
                                                n3 = PAL[n7 >> 8];
                                                n7 += n8;
                                                n3 = ((n3 & 0xFF00FF) * n14 >> 8 & 0xFF00FF) + ((n3 & 0xFF00) * n14 >> 8 & 0xFF00);
                                                if (n9 < nArray2[++n2]) {
                                                    n12 = nArray[n2];
                                                    nArray[n2] = n3 + ((n12 & 0xFF00FF) * n13 >> 8 & 0xFF00FF) + ((n12 & 0xFF00) * n13 >> 8 & 0xFF00);
                                                    nArray2[n2] = n9;
                                                }
                                                if ((n9 += n10) < nArray2[++n2]) {
                                                    n12 = nArray[n2];
                                                    nArray[n2] = n3 + ((n12 & 0xFF00FF) * n13 >> 8 & 0xFF00FF) + ((n12 & 0xFF00) * n13 >> 8 & 0xFF00);
                                                    nArray2[n2] = n9;
                                                }
                                                if ((n9 += n10) < nArray2[++n2]) {
                                                    n12 = nArray[n2];
                                                    nArray[n2] = n3 + ((n12 & 0xFF00FF) * n13 >> 8 & 0xFF00FF) + ((n12 & 0xFF00) * n13 >> 8 & 0xFF00);
                                                    nArray2[n2] = n9;
                                                }
                                                if ((n9 += n10) < nArray2[++n2]) {
                                                    n12 = nArray[n2];
                                                    nArray[n2] = n3 + ((n12 & 0xFF00FF) * n13 >> 8 & 0xFF00FF) + ((n12 & 0xFF00) * n13 >> 8 & 0xFF00);
                                                    nArray2[n2] = n9;
                                                }
                                                n9 += n10;
                                            } while (--n4 > 0);
                                        }
                                        if ((n4 = n6 - n5 & 3) <= 0) break block58;
                                        n3 = PAL[n7 >> 8];
                                        n3 = ((n3 & 0xFF00FF) * n14 >> 8 & 0xFF00FF) + ((n3 & 0xFF00) * n14 >> 8 & 0xFF00);
                                        do {
                                            if (n9 < nArray2[++n2]) {
                                                n12 = nArray[n2];
                                                nArray[n2] = n3 + ((n12 & 0xFF00FF) * n13 >> 8 & 0xFF00FF) + ((n12 & 0xFF00) * n13 >> 8 & 0xFF00);
                                                nArray2[n2] = n9;
                                            }
                                            n9 += n10;
                                        } while (--n4 > 0);
                                    }
                                    return;
                                }
                                n4 = n6 - n5;
                                if (this.f == 0) {
                                    do {
                                        if (n9 < nArray2[++n2]) {
                                            nArray[n2] = PAL[n7 >> 8];
                                            nArray2[n2] = n9;
                                        }
                                        n9 += n10;
                                        n7 += n8;
                                    } while (--n4 > 0);
                                    return;
                                }
                                let n15 = this.f;
                                let n16 = 256 - this.f;
                                do {
                                    if (n9 < nArray2[++n2]) {
                                        n3 = PAL[n7 >> 8];
                                        n3 = ((n3 & 0xFF00FF) * n16 >> 8 & 0xFF00FF) + ((n3 & 0xFF00) * n16 >> 8 & 0xFF00);
                                        let n17 = nArray[n2];
                                        nArray[n2] = n3 + ((n17 & 0xFF00FF) * n15 >> 8 & 0xFF00FF) + ((n17 & 0xFF00) * n15 >> 8 & 0xFF00);
                                        nArray2[n2] = n9;
                                    }
                                    n7 += n8;
                                    n9 += n10;
                                } while (--n4 > 0);
                            }
                            return;
                        }
                        if (!this.a) break block59;
                        n4 = n6 - n5 >> 2;
                        n8 <<= 2;
                        if (this.f != 0) break block60;
                        if (n4 > 0) {
                            do {
                                n3 = PAL[n7 >> 8];
                                n7 += n8;
                                if (n9 < nArray2[++n2]) {
                                    nArray[n2] = n3;
                                }
                                if ((n9 += n10) < nArray2[++n2]) {
                                    nArray[n2] = n3;
                                }
                                if ((n9 += n10) < nArray2[++n2]) {
                                    nArray[n2] = n3;
                                }
                                if ((n9 += n10) < nArray2[++n2]) {
                                    nArray[n2] = n3;
                                }
                                n9 += n10;
                            } while (--n4 > 0);
                        }
                        if ((n4 = n6 - n5 & 3) > 0) {
                            n3 = PAL[n7 >> 8];
                            do {
                                if (n9 < nArray2[++n2]) {
                                    nArray[n2] = n3;
                                }
                                n9 += n10;
                            } while (--n4 > 0);
                            return;
                        }
                        break block61;
                    }
                    let n18 = this.f;
                    let n19 = 256 - this.f;
                    if (n4 > 0) {
                        do {
                            n3 = PAL[n7 >> 8];
                            n7 += n8;
                            n3 = ((n3 & 0xFF00FF) * n19 >> 8 & 0xFF00FF) + ((n3 & 0xFF00) * n19 >> 8 & 0xFF00);
                            if (n9 < nArray2[++n2]) {
                                n11 = nArray[n2];
                                nArray[n2] = n3 + ((n11 & 0xFF00FF) * n18 >> 8 & 0xFF00FF) + ((n11 & 0xFF00) * n18 >> 8 & 0xFF00);
                            }
                            if ((n9 += n10) < nArray2[++n2]) {
                                n11 = nArray[n2];
                                nArray[n2] = n3 + ((n11 & 0xFF00FF) * n18 >> 8 & 0xFF00FF) + ((n11 & 0xFF00) * n18 >> 8 & 0xFF00);
                            }
                            if ((n9 += n10) < nArray2[++n2]) {
                                n11 = nArray[n2];
                                nArray[n2] = n3 + ((n11 & 0xFF00FF) * n18 >> 8 & 0xFF00FF) + ((n11 & 0xFF00) * n18 >> 8 & 0xFF00);
                            }
                            if ((n9 += n10) < nArray2[++n2]) {
                                n11 = nArray[n2];
                                nArray[n2] = n3 + ((n11 & 0xFF00FF) * n18 >> 8 & 0xFF00FF) + ((n11 & 0xFF00) * n18 >> 8 & 0xFF00);
                            }
                            n9 += n10;
                        } while (--n4 > 0);
                    }
                    if ((n4 = n6 - n5 & 3) <= 0) break block62;
                    n3 = PAL[n7 >> 8];
                    n3 = ((n3 & 0xFF00FF) * n19 >> 8 & 0xFF00FF) + ((n3 & 0xFF00) * n19 >> 8 & 0xFF00);
                    do {
                        if (n9 < nArray2[++n2]) {
                            n11 = nArray[n2];
                            nArray[n2] = n3 + ((n11 & 0xFF00FF) * n18 >> 8 & 0xFF00FF) + ((n11 & 0xFF00) * n18 >> 8 & 0xFF00);
                        }
                        n9 += n10;
                    } while (--n4 > 0);
                }
                return;
            }
            n4 = n6 - n5;
            if (this.f == 0) {
                do {
                    if (n9 < nArray2[++n2]) {
                        nArray[n2] = PAL[n7 >> 8];
                    }
                    n9 += n10;
                    n7 += n8;
                } while (--n4 > 0);
                return;
            }
            let n20 = this.f;
            let n21 = 256 - this.f;
            do {
                if (n9 < nArray2[++n2]) {
                    n3 = PAL[n7 >> 8];
                    n3 = ((n3 & 0xFF00FF) * n21 >> 8 & 0xFF00FF) + ((n3 & 0xFF00) * n21 >> 8 & 0xFF00);
                    let n22 = nArray[n2];
                    nArray[n2] = n3 + ((n22 & 0xFF00FF) * n20 >> 8 & 0xFF00FF) + ((n22 & 0xFF00) * n20 >> 8 & 0xFF00);
                }
                n7 += n8;
                n9 += n10;
            } while (--n4 > 0);
        }
    }



    texScanOpaque(nArray: Int32Array, nArray2: Int32Array, nArray3: Int32Array, n2: number, n3: number, n4: number, n5: number, n6: number, n7: number, n8: number, n9: number, n10: number, f2: number, f3: number, f4: number, f5: number, f6: number, f7: number): void {
        block75: {
            let n11 = 0;
            let n12 = 0;
            let n13 = 0;
            let n14 = 0;
            let n15 = 0;
            block72: {
                block74: {
                    let n16 = 0;
                    let n17 = 0;
                    let n18 = 0;
                    let n19 = 0;
                    let n20 = 0;
                    let n21 = 0;
                    block73: {
                        n15 = n6 - n5;
                        if (!this.d) break block72;
                        let n22 = n5 - this.g;
                        f2 += f5 / 8.0 * n22;
                        f3 += f6 / 8.0 * n22;
                        if ((f4 += f7 / 8.0 * n22) != 0.0) {
                            n21 = ti(f2 * 4096.0 / f4);
                            n20 = ti(f3 * 4096.0 / f4);
                        } else {
                            n21 = 0;
                            n20 = 0;
                        }
                        f2 += f5;
                        f3 += f6;
                        if ((f4 += f7) != 0.0) {
                            n19 = ti(f2 * 4096.0 / f4);
                            n18 = ti(f3 * 4096.0 / f4);
                        } else {
                            n19 = 0;
                            n18 = 0;
                        }
                        n2 = (n21 << 20) + n20;
                        n17 = (n19 - n21 >> 3 << 20) + (n18 - n20 >> 3);
                        n15 >>= 3;
                        n10 <<= 3;
                        n16 = n9 >> 8;
                        if (!this.j) break block73;
                        if (n15 > 0) {
                            do {
                                if (n7 < nArray2[n4]) {
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n17;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n17;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n17;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n17;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n17;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n17;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n17;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n7 += n8;
                                n2 += n17;
                                ++n4;
                                n21 = n19;
                                n20 = n18;
                                f2 += f5;
                                f3 += f6;
                                if ((f4 += f7) != 0.0) {
                                    n19 = ti(f2 * 4096.0 / f4);
                                    n18 = ti(f3 * 4096.0 / f4);
                                } else {
                                    n19 = 0;
                                    n18 = 0;
                                }
                                n2 = (n21 << 20) + n20;
                                n17 = (n19 - n21 >> 3 << 20) + (n18 - n20 >> 3);
                                n16 = (n9 += n10) >> 8;
                            } while (--n15 > 0);
                        }
                        if ((n15 = n6 - n5 & 7) > 0) {
                            do {
                                if (n7 < nArray2[n4]) {
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n7 += n8;
                                n2 += n17;
                                ++n4;
                            } while (--n15 > 0);
                            return;
                        }
                        break block74;
                    }
                    if (n15 > 0) {
                        do {
                            if (n7 < nArray2[n4] && (n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)]) != 0) {
                                nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n17) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n17) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n17) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n17) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n17) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n17) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n17) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            n7 += n8;
                            n2 += n17;
                            ++n4;
                            n21 = n19;
                            n20 = n18;
                            f2 += f5;
                            f3 += f6;
                            if ((f4 += f7) != 0.0) {
                                n19 = ti(f2 * 4096.0 / f4);
                                n18 = ti(f3 * 4096.0 / f4);
                            } else {
                                n19 = 0;
                                n18 = 0;
                            }
                            n2 = (n21 << 20) + n20;
                            n17 = (n19 - n21 >> 3 << 20) + (n18 - n20 >> 3);
                            n16 = (n9 += n10) >> 8;
                        } while (--n15 > 0);
                    }
                    if ((n15 = n6 - n5 & 7) <= 0) break block75;
                    do {
                        if (n7 < nArray2[n4] && (n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)]) != 0) {
                            nArray[n4] = ((n3 & 0xFF00FF) * n16 & 0xFF00FF00) + ((n3 & 0xFF00) * n16 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n7 += n8;
                        n2 += n17;
                        ++n4;
                    } while (--n15 > 0);
                }
                return;
            }
            let n23 = n5 - this.g;
            f2 += f5 / 8.0 * n23;
            f3 += f6 / 8.0 * n23;
            if ((f4 += f7 / 8.0 * n23) != 0.0) {
                n14 = ti(f2 * 16384.0 / f4);
                n13 = ti(f3 * 16384.0 / f4);
            } else {
                n14 = 0;
                n13 = 0;
            }
            f2 += f5;
            f3 += f6;
            if ((f4 += f7) != 0.0) {
                n12 = ti(f2 * 16384.0 / f4);
                n11 = ti(f3 * 16384.0 / f4);
            } else {
                n12 = 0;
                n11 = 0;
            }
            n2 = (n14 << 18) + n13;
            let n24 = (n12 - n14 >> 3 << 18) + (n11 - n13 >> 3);
            n15 >>= 3;
            n10 <<= 3;
            let n25 = n9 >> 8;
            if (this.j) {
                if (n15 > 0) {
                    do {
                        if (n7 < nArray2[n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n24;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n24;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n24;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n24;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n24;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n24;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n24;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n7 += n8;
                        n2 += n24;
                        ++n4;
                        n14 = n12;
                        n13 = n11;
                        f2 += f5;
                        f3 += f6;
                        if ((f4 += f7) != 0.0) {
                            n12 = ti(f2 * 16384.0 / f4);
                            n11 = ti(f3 * 16384.0 / f4);
                        } else {
                            n12 = 0;
                            n11 = 0;
                        }
                        n2 = (n14 << 18) + n13;
                        n24 = (n12 - n14 >> 3 << 18) + (n11 - n13 >> 3);
                        n25 = (n9 += n10) >> 8;
                    } while (--n15 > 0);
                }
                if ((n15 = n6 - n5 & 7) > 0) {
                    do {
                        if (n7 < nArray2[n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n7 += n8;
                        n2 += n24;
                        ++n4;
                    } while (--n15 > 0);
                    return;
                }
            } else {
                if (n15 > 0) {
                    do {
                        if (n7 < nArray2[n4] && (n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)]) != 0) {
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n24) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n24) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n24) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n24) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n24) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n24) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n24) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n7 += n8;
                        n2 += n24;
                        ++n4;
                        n14 = n12;
                        n13 = n11;
                        f2 += f5;
                        f3 += f6;
                        if ((f4 += f7) != 0.0) {
                            n12 = ti(f2 / f4 * 16384.0);
                            n11 = ti(f3 / f4 * 16384.0);
                        } else {
                            n12 = 0;
                            n11 = 0;
                        }
                        n2 = (n14 << 18) + n13;
                        n24 = (n12 - n14 >> 3 << 18) + (n11 - n13 >> 3);
                        n25 = (n9 += n10) >> 8;
                    } while (--n15 > 0);
                }
                if ((n15 = n6 - n5 & 7) > 0) {
                    do {
                        if (n7 < nArray2[n4] && (n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)]) != 0) {
                            nArray[n4] = ((n3 & 0xFF00FF) * n25 & 0xFF00FF00) + ((n3 & 0xFF00) * n25 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n7 += n8;
                        n2 += n24;
                        ++n4;
                    } while (--n15 > 0);
                }
            }
        }
    }



    texScanAlpha(nArray: Int32Array, nArray2: Int32Array, nArray3: Int32Array, n2: number, n3: number, n4: number, n5: number, n6: number, n7: number, n8: number, n9: number, n10: number, f2: number, f3: number, f4: number, f5: number, f6: number, f7: number): void {
        block75: {
            let n11 = 0;
            let n12 = 0;
            let n13 = 0;
            let n14 = 0;
            let n15 = 0;
            let n16 = 0;
            let n17 = 0;
            block72: {
                block74: {
                    let n18 = 0;
                    let n19 = 0;
                    let n20 = 0;
                    let n21 = 0;
                    let n22 = 0;
                    let n23 = 0;
                    let n24 = 0;
                    block73: {
                        let n25 = 0;
                        n17 = n6 - n5;
                        n16 = this.f;
                        n15 = 256 - this.f;
                        if (!this.d) break block72;
                        let n26 = n5 - this.g;
                        f2 += f5 / 8.0 * n26;
                        f3 += f6 / 8.0 * n26;
                        if ((f4 += f7 / 8.0 * n26) != 0.0) {
                            n24 = ti(f2 * 4096.0 / f4);
                            n23 = ti(f3 * 4096.0 / f4);
                        } else {
                            n24 = 0;
                            n23 = 0;
                        }
                        f2 += f5;
                        f3 += f6;
                        if ((f4 += f7) != 0.0) {
                            n22 = ti(f2 * 4096.0 / f4);
                            n21 = ti(f3 * 4096.0 / f4);
                        } else {
                            n22 = 0;
                            n21 = 0;
                        }
                        n2 = (n24 << 20) + n23;
                        n20 = (n22 - n24 >> 3 << 20) + (n21 - n23 >> 3);
                        n17 >>= 3;
                        n10 <<= 3;
                        n19 = n9 >> 8;
                        if (!this.j) break block73;
                        if (n17 > 0) {
                            do {
                                if (n7 < nArray2[n4]) {
                                    n25 = nArray[n4];
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                    nArray[n4] = ((n25 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n25 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n20;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n25 = nArray[n4];
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                    nArray[n4] = ((n25 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n25 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n20;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n25 = nArray[n4];
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                    nArray[n4] = ((n25 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n25 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n20;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n25 = nArray[n4];
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                    nArray[n4] = ((n25 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n25 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n20;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n25 = nArray[n4];
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                    nArray[n4] = ((n25 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n25 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n20;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n25 = nArray[n4];
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                    nArray[n4] = ((n25 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n25 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n20;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n25 = nArray[n4];
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                    nArray[n4] = ((n25 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n25 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n2 += n20;
                                if ((n7 += n8) < nArray2[++n4]) {
                                    n25 = nArray[n4];
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                    nArray[n4] = ((n25 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n25 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n7 += n8;
                                n2 += n20;
                                ++n4;
                                n24 = n22;
                                n23 = n21;
                                f2 += f5;
                                f3 += f6;
                                if ((f4 += f7) != 0.0) {
                                    n22 = ti(f2 * 4096.0 / f4);
                                    n21 = ti(f3 * 4096.0 / f4);
                                } else {
                                    n22 = 0;
                                    n21 = 0;
                                }
                                n2 = (n24 << 20) + n23;
                                n20 = (n22 - n24 >> 3 << 20) + (n21 - n23 >> 3);
                                n19 = (n9 += n10) >> 8;
                            } while (--n17 > 0);
                        }
                        if ((n17 = n6 - n5 & 7) > 0) {
                            do {
                                if (n7 < nArray2[n4]) {
                                    n25 = nArray[n4];
                                    n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)];
                                    n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                    nArray[n4] = ((n25 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n25 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                    nArray2[n4] = n7;
                                }
                                n7 += n8;
                                n2 += n20;
                                ++n4;
                            } while (--n17 > 0);
                            return;
                        }
                        break block74;
                    }
                    if (n17 > 0) {
                        do {
                            if (n7 < nArray2[n4] && (n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)]) != 0) {
                                n18 = nArray[n4];
                                n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                nArray[n4] = ((n18 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n18 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n20) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                n18 = nArray[n4];
                                n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                nArray[n4] = ((n18 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n18 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n20) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                n18 = nArray[n4];
                                n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                nArray[n4] = ((n18 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n18 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n20) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                n18 = nArray[n4];
                                n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                nArray[n4] = ((n18 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n18 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n20) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                n18 = nArray[n4];
                                n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                nArray[n4] = ((n18 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n18 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n20) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                n18 = nArray[n4];
                                n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                nArray[n4] = ((n18 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n18 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n20) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                n18 = nArray[n4];
                                n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                nArray[n4] = ((n18 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n18 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n20) & 0xFC0) + (n2 >>> 26)]) != 0) {
                                n18 = nArray[n4];
                                n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                                nArray[n4] = ((n18 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n18 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                                nArray2[n4] = n7;
                            }
                            n7 += n8;
                            ++n4;
                            n2 += n20;
                            n24 = n22;
                            n23 = n21;
                            f2 += f5;
                            f3 += f6;
                            if ((f4 += f7) != 0.0) {
                                n22 = ti(f2 * 4096.0 / f4);
                                n21 = ti(f3 * 4096.0 / f4);
                            } else {
                                n22 = 0;
                                n21 = 0;
                            }
                            n2 = (n24 << 20) + n23;
                            n20 = (n22 - n24 >> 3 << 20) + (n21 - n23 >> 3);
                            n19 = (n9 += n10) >> 8;
                        } while (--n17 > 0);
                    }
                    if ((n17 = n6 - n5 & 7) <= 0) break block75;
                    do {
                        if (n7 < nArray2[n4] && (n3 = nArray3[(n2 & 0xFC0) + (n2 >>> 26)]) != 0) {
                            n18 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n19 & 0xFF00FF00) + ((n3 & 0xFF00) * n19 & 0xFF0000) >> 8;
                            nArray[n4] = ((n18 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n18 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n7 += n8;
                        ++n4;
                        n2 += n20;
                    } while (--n17 > 0);
                }
                return;
            }
            let n27 = n5 - this.g;
            f2 += f5 / 8.0 * n27;
            f3 += f6 / 8.0 * n27;
            if ((f4 += f7 / 8.0 * n27) != 0.0) {
                n14 = ti(f2 * 16384.0 / f4);
                n13 = ti(f3 * 16384.0 / f4);
            } else {
                n14 = 0;
                n13 = 0;
            }
            f2 += f5;
            f3 += f6;
            if ((f4 += f7) != 0.0) {
                n12 = ti(f2 * 16384.0 / f4);
                n11 = ti(f3 * 16384.0 / f4);
            } else {
                n12 = 0;
                n11 = 0;
            }
            n2 = (n14 << 18) + n13;
            let n28 = (n12 - n14 >> 3 << 18) + (n11 - n13 >> 3);
            n17 >>= 3;
            n10 <<= 3;
            let n29 = n9 >> 8;
            if (this.j) {
                let n30 = 0;
                if (n17 > 0) {
                    do {
                        if (n7 < nArray2[n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            n30 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n30 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n30 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n28;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            n30 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n30 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n30 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n28;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            n30 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n30 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n30 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n28;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            n30 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n30 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n30 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n28;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            n30 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n30 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n30 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n28;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            n30 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n30 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n30 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n28;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            n30 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n30 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n30 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n2 += n28;
                        if ((n7 += n8) < nArray2[++n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            n30 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n30 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n30 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n7 += n8;
                        ++n4;
                        n2 += n28;
                        n14 = n12;
                        n13 = n11;
                        f2 += f5;
                        f3 += f6;
                        if ((f4 += f7) != 0.0) {
                            n12 = ti(f2 * 16384.0 / f4);
                            n11 = ti(f3 * 16384.0 / f4);
                        } else {
                            n12 = 0;
                            n11 = 0;
                        }
                        n2 = (n14 << 18) + n13;
                        n28 = (n12 - n14 >> 3 << 18) + (n11 - n13 >> 3);
                        n29 = (n9 += n10) >> 8;
                    } while (--n17 > 0);
                }
                if ((n17 = n6 - n5 & 7) > 0) {
                    do {
                        if (n7 < nArray2[n4]) {
                            n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)];
                            n30 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n30 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n30 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n7 += n8;
                        ++n4;
                        n2 += n28;
                    } while (--n17 > 0);
                    return;
                }
            } else {
                let n31 = 0;
                if (n17 > 0) {
                    do {
                        if (n7 < nArray2[n4] && (n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)]) != 0) {
                            n31 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n31 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n31 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n28) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            n31 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n31 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n31 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n28) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            n31 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n31 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n31 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n28) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            n31 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n31 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n31 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n28) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            n31 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n31 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n31 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n28) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            n31 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n31 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n31 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n28) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            n31 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n31 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n31 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        if ((n7 += n8) < nArray2[++n4] && (n3 = nArray3[((n2 += n28) & 0x3F80) + (n2 >>> 25)]) != 0) {
                            n31 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n31 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n31 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n7 += n8;
                        ++n4;
                        n2 += n28;
                        n14 = n12;
                        n13 = n11;
                        f2 += f5;
                        f3 += f6;
                        if ((f4 += f7) != 0.0) {
                            n12 = ti(f2 * 16384.0 / f4);
                            n11 = ti(f3 * 16384.0 / f4);
                        } else {
                            n12 = 0;
                            n11 = 0;
                        }
                        n2 = (n14 << 18) + n13;
                        n28 = (n12 - n14 >> 3 << 18) + (n11 - n13 >> 3);
                        n29 = (n9 += n10) >> 8;
                    } while (--n17 > 0);
                }
                if ((n17 = n6 - n5 & 7) > 0) {
                    do {
                        if (n7 < nArray2[n4] && (n3 = nArray3[(n2 & 0x3F80) + (n2 >>> 25)]) != 0) {
                            n31 = nArray[n4];
                            n3 = ((n3 & 0xFF00FF) * n29 & 0xFF00FF00) + ((n3 & 0xFF00) * n29 & 0xFF0000) >> 8;
                            nArray[n4] = ((n31 & 0xFF00FF) * n16 + (n3 & 0xFF00FF) * n15 & 0xFF00FF00) + ((n31 & 0xFF00) * n16 + (n3 & 0xFF00) * n15 & 0xFF0000) >> 8;
                            nArray2[n4] = n7;
                        }
                        n7 += n8;
                        ++n4;
                        n2 += n28;
                    } while (--n17 > 0);
                }
            }
        }
    }



}

/** tj(int, int, int[], true): the 3x3 box blur the software toolkit applies to materials flagged for it (ah.p). Output has no alpha. */
export function blurTexture623(l: Int32Array, size: number): Int32Array {
    const r = new Int32Array(size), g = new Int32Array(size), b = new Int32Array(size);
    const out = new Int32Array(l.length);
    const n6 = size, n8 = n6 - 1, n9 = size - 1, n10 = n6 * size;
    let n5 = n6, n11 = n6;
    for (let n12 = 2; n12 >= 0; n12--) {
        for (let n4 = n8; n4 >= 0; n4--) { const p = l[--n5]; r[n4] += (p >> 16) & 0xff; g[n4] += (p >> 8) & 0xff; b[n4] += p & 0xff; }
        if (n5 === 0) n5 = n10;
    }
    let n17 = n10;
    for (let n18 = n9; n18 >= 0; n18--) {
        let n19 = 1, n20 = 1, sr = 0, sg = 0, sb = 0;
        for (let n4 = 2; n4 >= 0; n4--) {
            sb += r[--n20]; sg += g[n20]; sr += b[n20];
            if (n20 === 0) n20 = n6;
        }
        for (let n4 = n8; n4 >= 0; n4--) {
            out[--n17] = (((sb / 9) | 0) << 16) | (((sg / 9) | 0) << 8) | ((sr / 9) | 0);
            sb += r[--n20] - r[--n19];
            sr += b[n20] - b[n19];
            sg += g[n20] - g[n19];
            if (n20 === 0) n20 = n6;
            if (n19 === 0) n19 = n6;
        }
        for (let n4 = n8; n4 >= 0; n4--) {
            const p = l[--n5], q = l[--n11];
            r[n4] += ((p >> 16) & 0xff) - ((q >> 16) & 0xff);
            g[n4] += ((p >> 8) & 0xff) - ((q >> 8) & 0xff);
            b[n4] += (p & 0xff) - (q & 0xff);
        }
        if (n5 === 0) n5 = n10;
        if (n11 === 0) n11 = n10;
    }
    return out;
}
