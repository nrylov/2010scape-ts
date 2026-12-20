/*
 * Item sprites through the revision-623 software toolkit, reproducing the client's integer pipeline:
 *  - model in native units (kk.a(2): pre-v13 geometry << 2), item resize (daa.R), recolour/retexture;
 *  - lighting daa.b(boolean) / daa.n(): unit-256 face normals summed per vertex, light (-50,-10,-50) at 65535 scale (cb.VA), ambient
 *    64 + def, contrast 768 + def; palette index packing (shade << 17 | hsv) and textured-face intensities;
 *  - item camera oba.a(...): ae matrix J(-zan<<3), ZA(yan<<3), U(xoff<<2, zoom*sin>>14 - minY/2 + yoff<<2, yoff<<2 + zoom*cos>>14), w(xan<<3)
 *    with the 16384-entry float sine/cosine tables (qf), la(16, 16, 512, 512), near plane 50;
 *  - projection daa.b(q, mj, int, int): x = 16 + (int)(X * 512 / Z), integer screen vertices, back faces culled on the integer cross product;
 *  - face order: opaque faces in index order, then translucent faces by priority (0..11) when the model has per-face priorities;
 *  - rasterisation by `SoftRaster623` (ue.java).
 * Float arithmetic follows the browser reference build (double precision, float[] tables rounded to 32 bits).
 */
import { decodeModel } from "../scene/model";
import { SoftRaster623, type SoftTexture } from "./soft623";

/** Model geometry in the software toolkit's units plus the face data the 623 lighting needs. */
export interface NativeModel {
    x: Int32Array; y: Int32Array; z: Int32Array;
    a: Int32Array; b: Int32Array; c: Int32Array;
    colors: Uint16Array;
    alphas?: Int8Array; renderTypes?: Int8Array;
    textures?: Int16Array; texCoords?: Int8Array; texP?: Uint16Array; texM?: Uint16Array; texN?: Uint16Array;
    /** texture-triangle mapping types (kk.c); only type 0 keeps its texture in the software toolkit */
    texTypes?: Uint8Array;
    /** per-face priorities (kk.m), present only when the model's priority byte is 255 */
    priorities?: Int8Array;
}

/** Decodes cache model bytes keeping native precision: v13+ Type 1 geometry unscaled, older geometry << 2 (kk.a(2, ..)). */
export function decodeNativeModel(bytes: Uint8Array): NativeModel {
    const n = bytes.length;
    const type1 = n >= 23 && bytes[n - 1] === 255 && bytes[n - 2] === 255;
    let m = decodeModel(bytes), shift = 2;
    let texTypes: Uint8Array | undefined, priorities: Int8Array | undefined;
    if (type1) {
        const vertices = (bytes[n - 23] << 8) | bytes[n - 22], faces = (bytes[n - 21] << 8) | bytes[n - 20], texCount = bytes[n - 19];
        const flags = bytes[n - 18], prio = bytes[n - 17];
        if (texCount) texTypes = bytes.slice(0, texCount);
        if (prio === 255) {
            const off = texCount + vertices + (flags & 1 ? faces : 0) + faces;
            priorities = new Int8Array(bytes.buffer, bytes.byteOffset + off, faces).slice();
        }
        if ((flags & 8) && bytes[n - 24] >= 13) {
            // the shared decoder downscales v13+ geometry by 4; decode a copy marked v12 to keep the low bits (identical layout for v13,
            // and for v14+ models without complex texture mappings; otherwise fall back to the downscaled geometry)
            const copy = bytes.slice(); copy[n - 24] = 12;
            try { m = decodeModel(copy); shift = 0; } catch { shift = 2; }
        }
    } else if (n >= 18) {
        const vertices = (bytes[n - 18] << 8) | bytes[n - 17], faces = (bytes[n - 16] << 8) | bytes[n - 15];
        const usesTextures = bytes[n - 13], prio = bytes[n - 12];
        if (prio === 255) {
            const off = vertices + (usesTextures ? faces : 0) + faces;
            priorities = new Int8Array(bytes.buffer, bytes.byteOffset + off, faces).slice();
        }
    }
    const x = m.x.slice(), y = m.y.slice(), z = m.z.slice();
    if (shift) for (let i = 0; i < x.length; i++) { x[i] <<= shift; y[i] <<= shift; z[i] <<= shift; }
    return { x, y, z, a: m.a, b: m.b, c: m.c, colors: m.colors, alphas: m.alphas, renderTypes: m.renderTypes, textures: m.textures, texCoords: m.texCoords, texP: m.texP, texM: m.texM, texN: m.texN, texTypes, priorities };
}

/** Float tables qf.c (sine) / qf.a (cosine), and the integer li.v / li.y (x16384) the item camera uses for its translation. */
const D2 = 3.834951969714103e-4;
const FSIN = new Float32Array(16384), FCOS = new Float32Array(16384), ISIN = new Int32Array(16384), ICOS = new Int32Array(16384);
for (let i = 0; i < 16384; i++) { FSIN[i] = Math.sin(D2 * i); FCOS[i] = Math.cos(i * D2); ISIN[i] = (Math.sin(i * D2) * 16384) | 0; ICOS[i] = (16384 * Math.cos(i * D2)) | 0; }

/** The `ae` 3x4 float matrix: rows (u k G | s), (y D j | v), (B q K | t). */
class Mat {
    u = 1; k = 0; G = 0; s = 0; y = 0; D = 1; j = 0; v = 0; B = 0; q = 0; K = 1; t = 0;
    /** J(n): rotation about z */
    rotZ(n: number) {
        this.K = 1; this.u = this.D = FCOS[n & 0x3fff]; this.y = FSIN[n & 0x3fff]; this.k = -this.y;
        this.t = 0; this.q = 0; this.B = 0; this.v = 0; this.j = 0; this.s = 0; this.G = 0;
    }
    /** ZA(n): post-multiply by a rotation about y */
    rotY(n: number) {
        const f2 = FCOS[n & 0x3fff], f3 = FSIN[n & 0x3fff], f4 = this.u, f5 = this.k, f6 = this.G, f7 = this.s;
        this.u = f4 * f2 + f3 * this.B;
        this.B = -(f3 * f4) + this.B * f2;
        this.k = f2 * f5 + this.q * f3;
        this.q = -(f5 * f3) + this.q * f2;
        this.G = f6 * f2 + this.K * f3;
        this.K = -(f3 * f6) + f2 * this.K;
        this.s = f2 * f7 + f3 * this.t;
        this.t = -(f7 * f3) + f2 * this.t;
    }
    /** U(x, y, z) */
    translate(x: number, y: number, z: number) { this.s += x; this.v += y; this.t += z; }
    /** w(n): post-multiply by a rotation about x */
    rotX(n: number) {
        const f2 = FCOS[n & 0x3fff], f3 = FSIN[n & 0x3fff], f4 = this.y, f5 = this.D, f6 = this.j, f7 = this.v;
        this.y = -(f3 * this.B) + f4 * f2;
        this.D = -(this.q * f3) + f5 * f2;
        this.B = this.B * f2 + f3 * f4;
        this.q = this.q * f2 + f5 * f3;
        this.j = f6 * f2 - this.K * f3;
        this.K = f6 * f3 + f2 * this.K;
        this.v = -(f3 * this.t) + f2 * f7;
        this.t = f7 * f3 + this.t * f2;
    }
}

/** ev.a: HSL to the software palette's HSV pack (returned through a Java short). */
function hsv(hsl: number): number {
    const h = (hsl >> 10) & 0x3f, l = hsl & 0x7f;
    let s = (0x380 & hsl) >> 3;
    s = l > 64 ? (s * (127 - l)) >> 7 : (l * s) >> 7;
    const v = s + l;
    const s8 = v === 0 ? s << 1 : ((s << 8) / v) | 0;
    return ((h << 10) | ((s8 >> 4) << 7) | v) << 16 >> 16;
}
/** nh.a(shade, 126, hsv): value scaled by the shade, clamped 2..126 */
function shadeHsv(shade: number, c: number): number {
    let v = (shade * (0x7f & c)) >> 7;
    if (v < 2) v = 2; else if (v > 126) v = 126;
    return v + (0xff80 & c);
}

/** Item draw parameters (oba fields): zoom w, xan P, yan fb, zan tb, xoff d, yoff Ab, ambient N, contrast yb, resize n/mb/vb. */
export interface ItemCamera { zoom: number; xan: number; yan: number; zan: number; xoff: number; yoff: number; ambient: number; contrast: number; resizeX: number; resizeY: number; resizeZ: number }

/** Material lookup for the model's textures; `null` = no material (the face draws untextured, daa: G[f] = -1). */
export interface MaterialInfo { usable: boolean; opaque: boolean }

/**
 * Draws one item model into `r` (36x32, already cleared) exactly as oba.a(...) does before the outline/shadow passes.
 * `zoom` is the definition zoom after the big/outline-2 scaling (oba n9 >> 2).
 */
export function drawItem623(r: SoftRaster623, src: NativeModel, cam: ItemCamera, materials: (id: number) => MaterialInfo | null): void {
    const vc = src.x.length, fc = src.a.length;
    if (vc < 1) return;
    // daa.R (resize) on native units
    let X = src.x, Y = src.y, Z = src.z;
    if (cam.resizeX !== 128 || cam.resizeY !== 128 || cam.resizeZ !== 128) {
        X = new Int32Array(vc); Y = new Int32Array(vc); Z = new Int32Array(vc);
        for (let i = 0; i < vc; i++) { X[i] = Math.imul(src.x[i], cam.resizeX) >> 7; Y[i] = Math.imul(src.y[i], cam.resizeY) >> 7; Z[i] = Math.imul(src.z[i], cam.resizeZ) >> 7; }
    }
    const A = src.a, B = src.b, C = src.c;
    const alpha = src.alphas, rtype = src.renderTypes;
    // textures kept by the toolkit (daa constructor): usable materials whose mapping is type 0 (or the face itself)
    let tex: Int16Array | null = null, map: Int8Array | null = null;
    if (src.textures) {
        tex = new Int16Array(fc).fill(-1); let any = false;
        for (let f = 0; f < fc; f++) {
            const t = src.textures[f];
            if (t === -1) continue;
            const info = materials(t);
            if (info && info.usable) { tex[f] = t; any = true; }
        }
        if (!any) tex = null;
    }
    if (tex && src.texCoords && src.texP) {
        map = new Int8Array(fc).fill(-1);
        for (let f = 0; f < fc; f++) {
            const k = src.texCoords[f];
            if (k === -1) continue;
            const type = src.texTypes ? src.texTypes[k] ?? 0 : 0;
            if (type === 0) map[f] = k; else tex[f] = -1;
        }
    }
    // --- normals (daa.n) ---
    const nb = new Int32Array(vc), nc = new Int32Array(vc), nd = new Int32Array(vc), na = new Int32Array(vc);
    const fnx = new Int32Array(fc), fny = new Int32Array(fc), fnz = new Int32Array(fc);
    for (let f = 0; f < fc; f++) {
        const s2 = A[f], s3 = B[f], s4 = C[f];
        const n4 = X[s3] - X[s2], n5 = Y[s3] - Y[s2], n6 = Z[s3] - Z[s2];
        const n7 = X[s4] - X[s2], n8 = Y[s4] - Y[s2], n9 = Z[s4] - Z[s2];
        let n10 = Math.imul(n5, n9) - Math.imul(n8, n6) | 0, n11 = Math.imul(n6, n7) - Math.imul(n9, n4) | 0, n12 = Math.imul(n4, n8) - Math.imul(n7, n5) | 0;
        while (n10 > 8192 || n11 > 8192 || n12 > 8192 || n10 < -8192 || n11 < -8192 || n12 < -8192) { n10 >>= 1; n11 >>= 1; n12 >>= 1; }
        let n13 = Math.sqrt(n10 * n10 + n11 * n11 + n12 * n12) | 0;
        if (n13 <= 0) n13 = 1;
        n10 = ((n10 * 256) / n13) | 0; n11 = ((n11 * 256) / n13) | 0; n12 = ((n12 * 256) / n13) | 0;
        const by = rtype ? rtype[f] : 0;
        if (by === 0) {
            nb[s2] += n10; nc[s2] += n11; nd[s2] += n12; na[s2]++;
            nb[s3] += n10; nc[s3] += n11; nd[s3] += n12; na[s3]++;
            nb[s4] += n10; nc[s4] += n11; nd[s4] += n12; na[s4]++;
        } else if (by === 1) { fnx[f] = n10; fny[f] = n11; fnz[f] = n12; }
    }
    // --- lighting (daa.b(boolean)); cb.VA(0xffffff, 1, 1, -50, -10, -50), cb.ra(1) ---
    const len = Math.sqrt(-50 * -50 + -10 * -10 + -50 * -50);
    const lx = ((-50 * 65535) / len) | 0, ly = ((-10 * 65535) / len) | 0, lz = ((-50 * 65535) / len) | 0;
    const ambientR = 65535 >> 8;
    const ambient = 64 + cam.ambient, contrast = 768 + cam.contrast;
    const n6 = ((65535 * 768) / contrast) | 0, n7 = n6;
    const fb = new Int32Array(fc), W = new Int32Array(fc), N = new Int32Array(fc);
    const vlight = (v: number) => (((Math.imul(lx, nb[v]) + Math.imul(ly, nc[v]) + Math.imul(lz, nd[v]) | 0) / na[v]) | 0) >> 16;
    for (let f = 0; f < fc; f++) {
        let n11 = rtype ? rtype[f] : 0;
        const by = alpha ? alpha[f] : 0;
        const n12 = tex ? tex[f] : -1;
        if (by === -2) n11 = 3;
        if (by === -1) n11 = 2;
        if (n12 === -1) {
            if (n11 === 0) {
                const n16 = src.colors[f] & 0xffff;
                const n9 = hsv((n16 & 0xffffff80) | (((n16 & 0x7f) * ambient) >> 7));
                const corner = (v: number) => {
                    const n15 = vlight(v);
                    const n13 = (ambientR >> 1) + (Math.imul(n15 > 256 ? n6 : n7, n15) >> 17);
                    return (n13 << 17) | shadeHsv(n13, n9);
                };
                fb[f] = corner(A[f]); W[f] = corner(B[f]); N[f] = corner(C[f]);
            } else if (n11 === 1) {
                const n17 = src.colors[f] & 0xffff;
                const n9 = hsv((n17 & 0xffffff80) | (((n17 & 0x7f) * ambient) >> 7));
                const n13 = (Math.imul(lx, fnx[f]) + Math.imul(ly, fny[f]) + Math.imul(lz, fnz[f]) | 0) >> 16;
                const n14 = (ambientR >> 1) + (Math.imul(n13 > 256 ? n6 : n7, n13) >> 17);
                fb[f] = (n14 << 17) | shadeHsv(n14, n9); N[f] = -1;
            } else if (n11 === 3) { fb[f] = 128; N[f] = -1; }
            else N[f] = -2;
        } else if (n11 === 0) {
            const corner = (v: number) => {
                const n9 = vlight(v);
                const n10 = (ambientR >> 2) + (Math.imul(n9 > 256 ? n6 : n7, n9) >> 18);
                return n10 < 2 ? 2 : n10 > 126 ? 126 : n10;
            };
            fb[f] = corner(A[f]); W[f] = corner(B[f]); N[f] = corner(C[f]);
        } else if (n11 === 1) {
            const n10 = (Math.imul(lx, fnx[f]) + Math.imul(ly, fny[f]) + Math.imul(lz, fnz[f]) | 0) >> 16;
            const n19 = (ambientR >> 2) + (Math.imul(n10 > 256 ? n6 : n7, n10) >> 18);
            fb[f] = n19 < 2 ? 2 : n19 > 126 ? 126 : n19; N[f] = -1;
        } else N[f] = -2;
    }
    // --- camera (oba.a) ---
    // daa.J(): min y over the vertices faces use (kk.a = highest face vertex + 1; texture-mapping-only vertices are excluded)
    let ib = 0; for (let f = 0; f < fc; f++) { const v = Math.max(A[f], B[f], C[f]); if (v >= ib) ib = v + 1; }
    let minY = 32767; for (let i = 0; i < ib; i++) if (Y[i] < minY) minY = Y[i];
    minY = (minY << 16) >> 16;
    const zoom = cam.zoom;
    const q = new Mat();
    q.rotZ(-cam.zan << 3);
    q.rotY(cam.yan << 3);
    q.translate(cam.xoff << 2, ((Math.imul(zoom, ISIN[cam.xan << 3]) >> 14) - ((minY / 2) | 0) + (cam.yoff << 2)) | 0, ((cam.yoff << 2) + (Math.imul(ICOS[cam.xan << 3], zoom) >> 14)) | 0);
    q.rotX(cam.xan << 3);
    // --- projection (daa.b(q, mj, -1, 1)), camera matrix identity ---
    const sx = new Int32Array(vc), sy = new Int32Array(vc), sz = new Int32Array(vc), cx = new Int32Array(vc), cy = new Int32Array(vc), cz = new Int32Array(vc);
    let clipped = false;
    for (let i = 0; i < vc; i++) {
        const x = X[i], y = Y[i], z = Z[i];
        const px = q.s + q.u * x + q.k * y + q.G * z;
        const py = q.v + q.y * x + q.D * y + q.j * z;
        const pz = q.t + q.B * x + q.q * y + q.K * z;
        sz[i] = pz | 0;
        if (pz >= 50) { sx[i] = r.g + (((px * r.X) / pz) | 0); sy[i] = r.b + (((py * r.W) / pz) | 0); }
        else { sx[i] = -5000; clipped = true; }
        cx[i] = px | 0; cy[i] = py | 0; cz[i] = pz | 0;
    }
    // --- faces (daa.a(boolean, boolean, int, int)) ---
    const texP = src.texP, texM = src.texM, texN = src.texN;
    const face = (f: number) => {
        if (N[f] === -2) return;
        const s2 = A[f], s3 = B[f], s4 = C[f];
        const n3 = sx[s2], n4 = sx[s3], n5 = sx[s4];
        if (clipped && (n3 === -5000 || n4 === -5000 || n5 === -5000)) return; // near-plane clipping (daa.c) not needed for icons
        if (Math.imul(n3 - n4, sy[s4] - sy[s3]) - Math.imul(sy[s2] - sy[s3], n5 - n4) <= 0) return;
        r.o = n3 < 0 || n4 < 0 || n5 < 0 || n3 > r.p || n4 > r.p || n5 > r.p;
        r.f = alpha ? alpha[f] & 0xff : 0;
        const t = tex ? tex[f] : -1;
        if (t === -1) {
            if (N[f] === -1) r.flat(sy[s2], sy[s3], sy[s4], n3, n4, n5, sz[s2], sz[s3], sz[s4], r.pal[fb[f] & 0xffff]);
            else r.gouraud(sy[s2], sy[s3], sy[s4], n3, n4, n5, sz[s2], sz[s3], sz[s4], fb[f] & 0xffff, W[f] & 0xffff, N[f] & 0xffff);
            return;
        }
        let p0 = s2, p1 = s3, p2 = s4;
        if (map && map[f] !== -1 && texP && texM && texN) { const k = map[f] & 0xff; p0 = texP[k]; p1 = texM[k]; p2 = texN[k]; }
        const c1 = N[f] === -1 ? fb[f] : W[f], c2 = N[f] === -1 ? fb[f] : N[f];
        r.textured(sy[s2], sy[s3], sy[s4], n3, n4, n5, sz[s2], sz[s3], sz[s4], fb[f], c1, c2, cx[p0], cx[p1], cx[p2], cy[p0], cy[p1], cy[p2], cz[p0], cz[p1], cz[p2], t);
    };
    const translucent = (f: number) => !!alpha && alpha[f] !== 0;
    for (let f = 0; f < fc; f++) if (!translucent(f)) face(f);
    const pr = src.priorities;
    if (!pr) { for (let f = 0; f < fc; f++) if (translucent(f)) face(f); }
    else for (let p = 0; p < 12; p++) for (let f = 0; f < fc; f++) if (pr[f] === p && translucent(f)) face(f);
}

/**
 * The software palette wf.a (ii.d): 512 hue/saturation cells x 128 values, HSV -> RGB, gamma `0.7 + (-0.015 + 0.03 * Math.random())`
 * per client start. Computed in double precision like the reference build. The default (0.7) is the mean of the client's range.
 */
const palettes = new Map<number, Int32Array>();
export const DEFAULT_GAMMA = 0.7;
export function palette623(gamma = DEFAULT_GAMMA): Int32Array {
    let out = palettes.get(gamma);
    if (out) return out;
    out = new Int32Array(65536);
    let n3 = 0;
    for (let n4 = 0; n4 < 512; n4++) {
        const f2 = ((n4 >> 3) / 64.0 + 0.0078125) * 360.0, f3 = (n4 & 7) / 8.0 + 0.0625;
        for (let n5 = 0; n5 < 128; n5++) {
            const f4 = n5 / 128.0;
            let f5 = 0, f6 = 0, f7 = 0;
            const f8 = f2 / 60.0, n6 = f8 | 0, n7 = n6 % 6, f9 = -n6 + f8;
            const f10 = (1.0 - f3) * f4, f11 = (-(f3 * f9) + 1.0) * f4, f12 = f4 * (1.0 - f3 * (-f9 + 1.0));
            if (n7 === 0) { f7 = f10; f6 = f12; f5 = f4; }
            else if (n7 === 1) { f6 = f4; f7 = f10; f5 = f11; }
            else if (n7 === 2) { f6 = f4; f5 = f10; f7 = f12; }
            else if (n7 === 3) { f7 = f4; f5 = f10; f6 = f11; }
            else if (n7 === 4) { f5 = f12; f6 = f10; f7 = f4; }
            else { f5 = f4; f7 = f11; f6 = f10; }
            f5 = Math.pow(f5, gamma); f6 = Math.pow(f6, gamma); f7 = Math.pow(f7, gamma);
            const n8 = (f5 * 256.0) | 0, n9 = (256.0 * f6) | 0, n10 = (f7 * 256.0) | 0;
            out[n3++] = (-16777216 - (-(n8 << 16) - ((n9 << 8) - -n10))) | 0;
        }
    }
    palettes.set(gamma, out);
    return out;
}

export type { SoftTexture };
