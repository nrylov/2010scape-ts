/**
 * Overlay tile-shape masks of the world map (client qc.a(size): byte[8 shapes][4 rotations][size*size], -1 = overlay colour).
 * Mechanical transcription of the decompiled 623 method (loop structure and shifts kept verbatim); shape index = overlay shape - 1.
 */
export function maskGen(n2: number): Int8Array[][] {
        let n3: number, n4: number, n5: number, n6: number, n7: number, n8: number, n9: number, n10: number, n11: number, n12: number, n13: number, n14: number, n15: number, n16: number, n17: number, n18: number, n19: number, n20: number, n21: number, n22: number, n23: number, n24: number, n25: number, n26: number, n27: number, n28: number, n29: number, n30: number, n31: number, n32: number, n33: number, n34: number, n35: number, n36: number, n37: number, n38: number;
const byArray: Int8Array[][] = Array.from({length:8},()=>new Array(4));
        n34 = n2;
        n35 = n2;
        let byArray2: Int8Array = new Int8Array(n35 * n34);
        n36 = 0;
        n37 = 0;
        do {
            n33 = 0;
            do {
                if (n33 <= n37) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n33;
            } while (~n34 < ~n33);
            ++n37;
        } while (n35 > n37);
        byArray[0][0] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n34 * n35);
        n33 = -1 + n35;
        do {
            n32 = 0;
            do {
                if (~n33 <= ~n32) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n32;
            } while (~n32 > ~n35);
            --n33;
        } while (n33 >= 0);
        byArray[0][1] = byArray2;
        byArray2 = new Int8Array(n35 * n34);
        n36 = 0;
        n32 = 0;
        do {
            n31 = 0;
            do {
                if (~n32 >= ~n31) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n31;
            } while (~n31 > ~n34);
            ++n32;
        } while (~n35 < ~n32);
        byArray[0][2] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n35 * n34);
        n31 = -1 + n35;
        do {
            n30 = 0;
            do {
                if (~n30 <= ~n31) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n30;
            } while (n30 < n34);
            --n31;
        } while (~n31 <= -1);
        byArray[0][3] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n35 * n34);
        n30 = n35 - 1;
        do {
            n29 = 0;
            do {
                if (n29 <= n30 >> -1035131135) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n29;
            } while (~n34 < ~n29);
            --n30;
        } while (~n30 <= -1);
        byArray[1][0] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n34 * n35);
        n29 = 0;
        do {
            n28 = 0;
            do {
                block103: {
                    block102: {
                        if (n36 >= 0 && n36 < byArray2.length) break block102;
                        ++n36;
                        if (!true) break block103;
                    }
                    if (~n28 <= ~(n29 << 1589216929)) {
                        byArray2[n36] = -1;
                    }
                    ++n36;
                }
                ++n28;
            } while (~n34 < ~n28);
            ++n29;
        } while (~n29 > ~n35);
        byArray[1][1] = byArray2;
        byArray2 = new Int8Array(n35 * n34);
        n36 = 0;
        n28 = 0;
        do {
            n27 = -1 + n34;
            do {
                if (~n27 >= ~(n28 >> -1034165119)) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n27;
            } while (~n27 <= -1);
            ++n28;
        } while (n28 < n35);
        byArray[1][2] = byArray2;
        byArray2 = new Int8Array(n34 * n35);
        n36 = 0;
        n27 = n35 - 1;
        do {
            n26 = -1 + n34;
            do {
                if (n26 >= n27 << -1637148127) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n26;
            } while (n26 >= 0);
            --n27;
        } while (n27 >= 0);
        byArray[1][3] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n35 * n34);
        n26 = n35 + -1;
        do {
            n25 = -1 + n34;
            do {
                if (~(n26 >> 1552967201) <= ~n25) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n25;
            } while (n25 >= 0);
            --n26;
        } while (~n26 <= -1);
        byArray[2][0] = byArray2;
        byArray2 = new Int8Array(n35 * n34);
        n36 = 0;
        n25 = n35 - 1;
        do {
            n24 = 0;
            do {
                if (n24 >= n25 << -573905791) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n24;
            } while (n24 < n34);
            --n25;
        } while (n25 >= 0);
        byArray[2][1] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n35 * n34);
        n24 = 0;
        do {
            n23 = 0;
            do {
                if (~(n24 >> 770865313) <= ~n23) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n23;
            } while (n23 < n34);
            ++n24;
        } while (~n24 > ~n35);
        byArray[2][2] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n35 * n34);
        n23 = 0;
        do {
            n22 = -1 + n34;
            do {
                if (~(n23 << 109935425) >= ~n22) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n22;
            } while (n22 >= 0);
            ++n23;
        } while (n35 > n23);
        byArray[2][3] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n34 * n35);
        n22 = n35 + -1;
        do {
            n21 = 0;
            do {
                if (n21 >= n22 >> 1289821665) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n21;
            } while (n21 < n34);
            --n22;
        } while (n22 >= 0);
        byArray[3][0] = byArray2;
        byArray2 = new Int8Array(n34 * n35);
        n36 = 0;
        n21 = 0;
        do {
            n20 = 0;
            do {
                if (~(n21 << -1552003807) <= ~n20) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n20;
            } while (n34 > n20);
            ++n21;
        } while (n35 > n21);
        byArray[3][1] = byArray2;
        byArray2 = new Int8Array(n34 * n35);
        n36 = 0;
        n20 = 0;
        do {
            n19 = n34 + -1;
            do {
                if (~n19 <= ~(n20 >> -1343227071)) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n19;
            } while (~n19 <= -1);
            ++n20;
        } while (n20 < n35);
        byArray[3][2] = byArray2;
        byArray2 = new Int8Array(n34 * n35);
        n36 = 0;
        n19 = -1 + n35;
        do {
            n18 = n34 - 1;
            do {
                if (~(n19 << 1951753697) <= ~n18) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n18;
            } while (~n18 <= -1);
            --n19;
        } while (n19 >= 0);
        byArray[3][3] = byArray2;
        byArray2 = new Int8Array(n35 * n34);
        n36 = 0;
        n18 = n35 - 1;
        do {
            n17 = -1 + n34;
            do {
                if (n17 >= n18 >> -662048159) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n17;
            } while (n17 >= 0);
            --n18;
        } while (~n18 <= -1);
        byArray[4][0] = byArray2;
        byArray2 = new Int8Array(n34 * n35);
        n36 = 0;
        n17 = n35 - 1;
        do {
            n16 = 0;
            do {
                if (~(n17 << 542384577) <= ~n16) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n16;
            } while (~n34 < ~n16);
            --n17;
        } while (n17 >= 0);
        byArray[4][1] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n34 * n35);
        n16 = 0;
        do {
            n15 = 0;
            do {
                if (~(n16 >> 562703745) >= ~n15) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n15;
            } while (n15 < n34);
            ++n16;
        } while (n35 > n16);
        byArray[4][2] = byArray2;
        byArray2 = new Int8Array(n34 * n35);
        n36 = 0;
        n15 = 0;
        do {
            n14 = n34 + -1;
            do {
                if (~(n15 << -1915110559) <= ~n14) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n14;
            } while (n14 >= 0);
            ++n15;
        } while (~n35 < ~n15);
        byArray[4][3] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n34 * n35);
        n14 = 0;
        do {
            n13 = 0;
            do {
                if (~(n34 / 2) <= ~n13) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n13;
            } while (n34 > n13);
            ++n14;
        } while (n14 < n35);
        byArray[5][0] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n35 * n34);
        n13 = 0;
        do {
            n12 = 0;
            do {
                if (n13 <= n35 / 2) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n12;
            } while (n12 < n34);
            ++n13;
        } while (n35 > n13);
        byArray[5][1] = byArray2;
        byArray2 = new Int8Array(n34 * n35);
        n36 = 0;
        n12 = 0;
        do {
            n11 = 0;
            do {
                if (~n11 <= ~(n34 / 2)) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n11;
            } while (~n34 < ~n11);
            ++n12;
        } while (n12 < n35);
        byArray[5][2] = byArray2;
        byArray2 = new Int8Array(n35 * n34);
        n36 = 0;
        n11 = 0;
        do {
            n10 = 0;
            do {
                if (n11 >= n35 / 2) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n10;
            } while (~n34 < ~n10);
            ++n11;
        } while (n35 > n11);
        byArray[5][3] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n34 * n35);
        n10 = 0;
        do {
            n9 = 0;
            do {
                if (~(-(n35 / 2) + n10) <= ~n9) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n9;
            } while (n34 > n9);
            ++n10;
        } while (n10 < n35);
        byArray[6][0] = byArray2;
        byArray2 = new Int8Array(n34 * n35);
        n36 = 0;
        n9 = n35 - 1;
        do {
            n8 = 0;
            do {
                if (n8 <= n9 + -(n35 / 2)) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n8;
            } while (n8 < n34);
            --n9;
        } while (n9 >= 0);
        byArray[6][1] = byArray2;
        byArray2 = new Int8Array(n35 * n34);
        n36 = 0;
        n8 = n35 - 1;
        do {
            n7 = n34 - 1;
            do {
                if (-(n35 / 2) + n8 >= n7) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n7;
            } while (n7 >= 0);
            --n8;
        } while (n8 >= 0);
        byArray[6][2] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n34 * n35);
        n7 = 0;
        do {
            n6 = n34 - 1;
            do {
                if (n6 <= -(n35 / 2) + n7) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n6;
            } while (~n6 <= -1);
            ++n7;
        } while (n35 > n7);
        byArray[6][3] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n35 * n34);
        n6 = 0;
        do {
            n5 = 0;
            do {
                if (-(n35 / 2) + n6 <= n5) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n5;
            } while (n34 > n5);
            ++n6;
        } while (n35 > n6);
        byArray[7][0] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n34 * n35);
        n5 = -1 + n35;
        do {
            n4 = 0;
            do {
                if (n4 >= n5 - n35 / 2) {
                    byArray2[n36] = -1;
                }
                ++n36;
                ++n4;
            } while (~n4 > ~n34);
            --n5;
        } while (n5 >= 0);
        byArray[7][1] = byArray2;
        byArray2 = new Int8Array(n34 * n35);
        n36 = 0;
        n4 = n35 + -1;
        do {
            n3 = -1 + n34;
            do {
                if (-(n35 / 2) + n4 <= n3) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n3;
            } while (~n3 <= -1);
            --n4;
        } while (n4 >= 0);
        byArray[7][2] = byArray2;
        n36 = 0;
        byArray2 = new Int8Array(n35 * n34);
        n3 = 0;
        do {
            n38 = -1 + n34;
            do {
                if (n3 + -(n35 / 2) <= n38) {
                    byArray2[n36] = -1;
                }
                ++n36;
                --n38;
            } while (n38 >= 0);
            ++n3;
        } while (n35 > n3);
        byArray[7][3] = byArray2;
        return byArray;
}
const cache = new Map<number, Int8Array[][]>();
/** Masks for a tile drawn `size` pixels wide (rj.p = zoom >> 1). */
export function shapeMasks(size: number): Int8Array[][] { let m = cache.get(size); if (!m) cache.set(size, m = maskGen(size)); return m; }
