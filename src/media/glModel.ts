/*
 * Type-6 model widgets as the original draws them in OpenGL (HD) mode: ei.java type 6 calls fga.b(-1) before every model widget, which sets
 * the GL toolkit's lights to the fixed interface rig
 *   ra((0.7 + 0.1 * brightness) * 1.1523438)            global ambient (kga.k: GL_LIGHT_MODEL_AMBIENT = colour * mf)
 *   VA(0xFFFFFF, 0.69921875, 1.2, -200, -240, -200)     light 0 diffuse 0.69921875 along L, light 1 diffuse -1.2 along -L (kga.n / kga.c)
 * The light direction is positioned with the widget camera (kf.l, identity: kga.a(q) -> p() reloads the modelview and re-sends the light
 * positions), so L is fixed in VIEW space (x right, y down, z into the screen): the rig lights faces turned towards the viewer and up-left.
 * The model is a ji built with ambient 64 / contrast 768 (n.a: r.a(kk, flags, fu.c, 64, 768)); its vertex colours, unnormalised normals and
 * texture coordinates are the same as the world's (scene/region.ts litMesh). Textured faces modulate the lit colour with the GL material
 * texture (64 or 128, mirrored, mipmapped LINEAR_MIPMAP_LINEAR, alpha test > 0 with SRC_ALPHA blending), exactly like the world shader.
 * This replaces the software item-sprite lighting (daa) that the widget path used before: under the rig a parchment sheet facing the
 * viewer is lit by 1.15 + 0.70 * 0.54 = 1.53 instead of ~1.0, and the mipmaps smooth the paper texture at interface scale.
 */
import { litMesh, type LocMesh } from "../scene/region";
import type { DecodedModel } from "../scene/model";
import type { MaterialTable } from "../scene/materials";
import type { GlTexture } from "./textures";
import { COS, SIN, type Camera } from "./raster";

/** Brightness preference used for the rig's ambient (the world renderer's default, src/render/index.ts `brightness`). */
export const GL_BRIGHTNESS = 3;
export const GL_RIG = {
    ambient: Math.fround(Math.fround(0.7 + 0.1 * GL_BRIGHTNESS) * 1.1523438), sun: 0.69921875, back: 1.2,
    direction: [-200, -240, -200] as number[],
};

export interface GlModel {
    mesh: LocMesh;
    /** model face behind each mesh face (litMesh leaves out faces that are never drawn), for animated transparency */
    faceOf: Int32Array;
    /** source vertex positions (posed for animated widgets); `mesh.corner` maps face corners to them */
    x: Int32Array; y: Int32Array; z: Int32Array;
    /** max(-y), the client's J() used to lift item models */
    height: number;
    headgearFaces: number;
}

/**
 * How far in front of headgear another face must be to cover it, in model units. The original's software renderer keeps a hat over
 * the hair by face priority; its HD (depth tested) renderer is assumed to clip, so this is a deliberate improvement on HD.
 */
export const HEADGEAR_DEPTH = 32;

export function glModel(m: DecodedModel, ambient: number, contrast: number, materials?: MaterialTable): GlModel {
    const nf = m.a.length;
    const alphas = new Uint8Array(nf); if (m.alphas) for (let i = 0; i < nf; i++) alphas[i] = m.alphas[i] & 255;
    const mesh = litMesh({
        x: m.x, y: m.y, z: m.z, a: m.a, b: m.b, c: m.c, colors: m.colors, alphas, tex: m.textures ?? new Int16Array(nf).fill(-1),
        texCoord: m.texCoords ?? new Int8Array(nf).fill(-1), render: m.renderTypes ?? new Int8Array(nf), texP: m.texP ?? [], texM: m.texM ?? [],
        texN: m.texN ?? [], faceUv: m.faceUv,
    }, ambient, contrast, [-50, -10, -50], materials);
    let height = 0;
    for (let i = 0; i < m.y.length; i++) if (-m.y[i] > height) height = -m.y[i];
    const drawn: number[] = [];
    for (let i = 0; i < nf; i++) if (alphas[i] < 254 && ((m.renderTypes?.[i] ?? 0) & 3) < 2) drawn.push(i); // litMesh's own rule
    return { mesh, faceOf: Int32Array.from(drawn), x: m.x, y: m.y, z: m.z, height, headgearFaces: m.headgearFaces ?? 0 };
}

/** The mesh with the face transparencies (0 opaque .. 255 clear, per model face) an animation frame gives it. */
export function withFaceAlpha(m: GlModel, transparency: ArrayLike<number>): GlModel {
    const alpha = new Uint8Array(m.mesh.faces);
    for (let f = 0; f < alpha.length; f++) alpha[f] = 255 - transparency[m.faceOf[f]];
    return { ...m, mesh: { ...m.mesh, alpha } };
}

const L = [0, 0, 0];
function rigLight() { const d = GL_RIG.direction, l = Math.hypot(d[0], d[1], d[2]); L[0] = d[0] / l; L[1] = d[1] / l; L[2] = d[2] / l; }
/** Calibration hook for the audit harness (tests/interfaces-audit-heads-fit.ts): the rig can be tuned from the page. */
if (typeof window !== "undefined") (window as unknown as { __glRig: typeof GL_RIG }).__glRig = GL_RIG;

/** Software emulation of the GL draw of one widget model (depth tested, back faces culled, per-vertex fixed-function lighting). */
export class GlRaster {
    pixels = new Uint32Array(0);
    private depth = new Float32Array(0);
    width = 0; height = 0;
    private sx = new Float64Array(0); private sy = new Float64Array(0); private sz = new Float64Array(0);
    private readonly smp = new Float64Array(4);

    resize(width: number, height: number) {
        if (width * height > this.pixels.length) { this.pixels = new Uint32Array(width * height); this.depth = new Float32Array(width * height); }
        this.width = width; this.height = height;
        this.pixels.fill(0, 0, width * height); this.depth.fill(Infinity, 0, width * height);
    }

    /** Same widget camera as Raster.project: rotate Z, rotate Y, translate, rotate X, project x * scale / z about (cx, cy). */
    private project(m: GlModel, cam: Camera) {
        const n = m.x.length;
        if (this.sx.length < n) { this.sx = new Float64Array(n); this.sy = new Float64Array(n); this.sz = new Float64Array(n); }
        const xan = cam.xan & 2047, yan = cam.yan & 2047, zan = cam.zan & 2047;
        const sinX = SIN[xan], cosX = COS[xan], sinY = SIN[yan], cosY = COS[yan], sinZ = SIN[zan], cosZ = COS[zan];
        const ty = ((cam.zoom * SIN[xan]) / 65536 | 0) + (m.height >> 1) + cam.yoff;
        const tz = ((cam.zoom * COS[xan]) / 65536 | 0) + cam.yoff;
        for (let i = 0; i < n; i++) {
            let vx = m.x[i], vy = m.y[i], vz = m.z[i], t: number;
            if (zan) { t = (vy * sinZ + vx * cosZ) / 65536 | 0; vy = (vy * cosZ - vx * sinZ) / 65536 | 0; vx = t; }
            if (yan) { t = (vz * sinY + vx * cosY) / 65536 | 0; vz = (vz * cosY - vx * sinY) / 65536 | 0; vx = t; }
            vx += cam.xoff; vy += ty; vz += tz;
            t = (vy * cosX - vz * sinX) / 65536 | 0; vz = (vy * sinX + vz * cosX) / 65536 | 0; vy = t;
            this.sz[i] = vz;
            if (vz < 12) { this.sx[i] = NaN; continue; }
            const d = cam.flat && cam.zoom > 0 ? cam.zoom : vz;
            this.sx[i] = cam.cx + vx * cam.sx / d;
            this.sy[i] = cam.cy + vy * cam.sy / d;
        }
    }

    bounds(m: GlModel, cam: Camera): { x0: number; y0: number; x1: number; y1: number } | null {
        this.project(m, cam);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i < m.x.length; i++) {
            const x = this.sx[i], y = this.sy[i];
            if (x !== x) continue;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
        return x0 === Infinity ? null : { x0, y0, x1, y1 };
    }

    /** Draws `m`; pixels are 0xAARRGGBB (alpha 0 = untouched). */
    draw(m: GlModel, cam: Camera, textures: ReadonlyMap<number, GlTexture>) {
        this.project(m, cam); rigLight();
        const mesh = m.mesh, nf = mesh.faces, ls = mesh.lightScale;
        // the normals turn with the model (same rotation order as the vertices); the rig's light stays in view space
        const fx = 2 * Math.PI / 2048;
        const sxn = Math.sin((cam.xan & 2047) * fx), cxn = Math.cos((cam.xan & 2047) * fx), syn = Math.sin((cam.yan & 2047) * fx), cyn = Math.cos((cam.yan & 2047) * fx);
        const szn = Math.sin((cam.zan & 2047) * fx), czn = Math.cos((cam.zan & 2047) * fx);
        const rgb = new Float64Array(9);
        const order: number[] = [], blended: number[] = [];
        for (let f = 0; f < nf; f++) (mesh.alpha[f] < 255 ? blended : order).push(f);
        for (const f of blended) order.push(f);
        for (const f of order) {
            const i0 = mesh.corner[f * 3], i1 = mesh.corner[f * 3 + 1], i2 = mesh.corner[f * 3 + 2];
            const x0 = this.sx[i0], y0 = this.sy[i0], x1 = this.sx[i1], y1 = this.sy[i1], x2 = this.sx[i2], y2 = this.sy[i2];
            if (x0 !== x0 || x1 !== x1 || x2 !== x2) continue;
            const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
            if (area >= 0) continue; // back face (front faces wind counter-clockwise on screen, y down)
            for (let k = 0; k < 3; k++) {
                const w = f * 3 + k;
                let nx = mesh.nx[w], ny = mesh.ny[w], nz = mesh.nz[w], t: number;
                t = ny * szn + nx * czn; ny = ny * czn - nx * szn; nx = t;
                t = nz * syn + nx * cyn; nz = nz * cyn - nx * syn; nx = t;
                t = ny * cxn - nz * sxn; nz = ny * sxn + nz * cxn; ny = t;
                const nl = nx * L[0] + ny * L[1] + nz * L[2];
                const s = GL_RIG.ambient + ls * (GL_RIG.sun * Math.max(nl, 0) - GL_RIG.back * Math.max(-nl, 0));
                const c = mesh.unlit[w];
                rgb[k * 3] = Math.min(1, Math.max(0, ((c >> 16) & 255) / 255 * s));
                rgb[k * 3 + 1] = Math.min(1, Math.max(0, ((c >> 8) & 255) / 255 * s));
                rgb[k * 3 + 2] = Math.min(1, Math.max(0, (c & 255) / 255 * s));
            }
            const mat = mesh.material[f] - 1, tex = mat >= 0 ? textures.get(mat) : undefined;
            const lift = m.faceOf[f] < m.headgearFaces ? HEADGEAR_DEPTH : 0;
            this.triangle(f, lift, x0, y0, this.sz[i0], x1, y1, this.sz[i1], x2, y2, this.sz[i2], rgb, mesh.alpha[f] / 255, tex, mesh);
        }
    }

    private triangle(f: number, lift: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number,
        rgb: Float64Array, faceAlpha: number, tex: GlTexture | undefined, mesh: LocMesh) {
        const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
        const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(this.width - 1, Math.ceil(Math.max(x0, x1, x2)));
        const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1, y2)));
        if (minX > maxX || minY > maxY) return;
        const inv = 1 / area;
        const u0 = mesh.u[f * 3], v0 = mesh.v[f * 3], u1 = mesh.u[f * 3 + 1], v1 = mesh.v[f * 3 + 1], u2 = mesh.u[f * 3 + 2], v2 = mesh.v[f * 3 + 2];
        let lod = 0;
        if (tex && !(tex.flags & 8)) {
            // GL level of detail from the screen-space uv gradient (per triangle; the widget projections are nearly affine)
            const du1 = (u1 - u0) * tex.size, du2 = (u2 - u0) * tex.size, dv1 = (v1 - v0) * tex.size, dv2 = (v2 - v0) * tex.size;
            const ex1 = x1 - x0, ey1 = y1 - y0, ex2 = x2 - x0, ey2 = y2 - y0;
            const dudx = (du1 * ey2 - du2 * ey1) * inv, dudy = (du2 * ex1 - du1 * ex2) * inv, dvdx = (dv1 * ey2 - dv2 * ey1) * inv, dvdy = (dv2 * ex1 - dv1 * ex2) * inv;
            const rho = Math.max(dudx * dudx + dvdx * dvdx, dudy * dudy + dvdy * dvdy);
            lod = rho > 1 ? 0.5 * Math.log2(rho) : 0;
        }
        const smp = this.smp;
        for (let py = minY; py <= maxY; py++) {
            const cy = py + 0.5;
            for (let px = minX; px <= maxX; px++) {
                const cx = px + 0.5;
                const w0 = ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) * inv;
                const w1 = ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) * inv;
                const w2 = 1 - w0 - w1;
                if (w0 < 0 || w1 < 0 || w2 < 0) continue;
                // GL interpolates window depth (1 / z) linearly in screen space: perspective-correct depth, not linear view z
                const q0 = w0 / z0, q1 = w1 / z1, q2 = w2 / z2, qs = 1 / (q0 + q1 + q2);
                const z = qs - lift;
                const idx = py * this.width + px;
                if (z >= this.depth[idx]) continue;
                const a0 = q0 * qs, a1 = q1 * qs, a2 = q2 * qs;
                let r = a0 * rgb[0] + a1 * rgb[3] + a2 * rgb[6], g = a0 * rgb[1] + a1 * rgb[4] + a2 * rgb[7], b = a0 * rgb[2] + a1 * rgb[5] + a2 * rgb[8];
                let a = faceAlpha;
                if (tex) {
                    sample(tex, a0 * u0 + a1 * u1 + a2 * u2, a0 * v0 + a1 * v1 + a2 * v2, lod, smp);
                    if (smp[3] <= 0) continue; // GL_ALPHA_TEST GREATER 0
                    r *= smp[0]; g *= smp[1]; b *= smp[2]; a *= smp[3];
                }
                const R = Math.round(r * 255), G = Math.round(g * 255), B = Math.round(b * 255);
                // opaque: the bilinear weights of an alpha-255 texture sum to 0.99999..., which must not demote the pixel to the blended
                // (no depth write) path: the skull drawn after a helmet shell then shows through it in speckles
                if (a >= 0.998) {
                    this.depth[idx] = z;
                    this.pixels[idx] = (0xff000000 | (R << 16) | (G << 8) | B) >>> 0;
                } else {
                    const d = this.pixels[idx], da = (d >>> 24) / 255;
                    // SRC_ALPHA, ONE_MINUS_SRC_ALPHA over what is already drawn (transparent pixels keep their coverage for the canvas composite)
                    const oa = a + da * (1 - a);
                    if (oa <= 0) continue;
                    const dr = (d >> 16) & 255, dg = (d >> 8) & 255, db = d & 255;
                    const nr = Math.round((R * a + dr * da * (1 - a)) / oa), ng = Math.round((G * a + dg * da * (1 - a)) / oa), nb = Math.round((B * a + db * da * (1 - a)) / oa);
                    this.pixels[idx] = ((Math.round(oa * 255) << 24) | (nr << 16) | (ng << 8) | nb) >>> 0;
                }
            }
        }
    }
}

/** GL LINEAR_MIPMAP_LINEAR (LINEAR without mipmaps) sample, REPEAT or CLAMP_TO_EDGE per axis; out = r, g, b, a in 0..1. */
function sample(t: GlTexture, u: number, v: number, lod: number, out: Float64Array) {
    const max = t.levels.length - 1;
    if (lod > max) lod = max;
    const l0 = Math.floor(lod), fr = lod - l0;
    bilinear(t, l0, u, v, out);
    if (fr > 0 && l0 < max) {
        const r = out[0], g = out[1], b = out[2], a = out[3];
        bilinear(t, l0 + 1, u, v, out);
        out[0] = r + (out[0] - r) * fr; out[1] = g + (out[1] - g) * fr; out[2] = b + (out[2] - b) * fr; out[3] = a + (out[3] - a) * fr;
    }
}

function bilinear(t: GlTexture, level: number, u: number, v: number, out: Float64Array) {
    const n = t.size >> level, px = t.levels[level];
    const x = u * n - 0.5, y = v * n - 0.5, xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const wrap = (i: number, clamp: boolean) => clamp ? (i < 0 ? 0 : i >= n ? n - 1 : i) : ((i % n) + n) % n;
    const xa = wrap(xi, (t.flags & 1) !== 0), xb = wrap(xi + 1, (t.flags & 1) !== 0), ya = wrap(yi, (t.flags & 2) !== 0), yb = wrap(yi + 1, (t.flags & 2) !== 0);
    const p00 = (ya * n + xa) * 4, p10 = (ya * n + xb) * 4, p01 = (yb * n + xa) * 4, p11 = (yb * n + xb) * 4;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    for (let k = 0; k < 4; k++) out[k] = (px[p00 + k] * w00 + px[p10 + k] * w10 + px[p01 + k] * w01 + px[p11 + k] * w11) / 255;
}
