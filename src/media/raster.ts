/*
 * Software model rasteriser for interface media (item icons, type-6 model widgets).
 * Colours come from `lightModel` (the original OpenGL vertex lighting); triangles are Gouraud filled with a depth buffer (the original
 * issues one depth-tested GL draw per model). The vertex transform is the client's widget/item camera: rotate Z, rotate Y, translate,
 * rotate X, then project with x * 512 / z about a centre (revision 623 `la(cx, cy, scaleX, scaleY)`).
 */
import type { DecodedModel } from "../scene/model";

export interface LitModel {
    /** vertex positions (model units) */
    x: Int32Array; y: Int32Array; z: Int32Array;
    /** face vertex indices */
    a: Int32Array; b: Int32Array; c: Int32Array;
    /** palette index per face corner (3 per face: hue/sat bits | value), -1 marks a face that is not drawn */
    colour: Int32Array;
    /** opacity 0..255 per face */
    opacity: Uint8Array;
    /** max(-y): the client's J() magnitude used to centre the model vertically */
    height: number;
    /** textured faces: material id per face (-1 = none; the corner `colour` is then the light intensity 2..126) and u,v per corner */
    texId?: Int16Array; uv?: Float32Array;
}

/** Texture lookup for the rasteriser: 128x128 ARGB per material id. */
export type TextureSet = ReadonlyMap<number, Int32Array>;

export type LightVector = readonly [number, number, number];
export const ITEM_LIGHT: LightVector = [-50, -10, -50];
/** actors (players, NPCs) are lit with the scene's actor light */
export const ACTOR_LIGHT: LightVector = [-30, -50, -30];

/**
 * The software renderer's HSV-packed colour palette (client ii.d, `wf.a`): index = (hue6 << 10) | (sat3 << 7) | value7, HSV -> RGB
 * with gamma 0.7 (the client jitters the exponent by +-0.015 per run; the mean is used).
 */
let softPalette: Int32Array | undefined;
export function softwarePalette(): Int32Array {
    if (softPalette) return softPalette;
    const out = new Int32Array(65536), gamma = 0.7;
    let n = 0;
    for (let hs = 0; hs < 512; hs++) {
        const h = ((hs >> 3) / 64 + 0.0078125) * 360, sat = (hs & 7) / 8 + 0.0625;
        for (let v7 = 0; v7 < 128; v7++) {
            const v = v7 / 128;
            let r = 0, g = 0, b = 0;
            const f8 = h / 60, sector = Math.trunc(f8) % 6, f = f8 - Math.trunc(f8);
            const p = (1 - sat) * v, q = (1 - sat * f) * v, t = v * (1 - sat * (1 - f));
            if (sector === 0) { r = v; g = t; b = p; } else if (sector === 1) { r = q; g = v; b = p; } else if (sector === 2) { r = p; g = v; b = t; }
            else if (sector === 3) { r = p; g = q; b = v; } else if (sector === 4) { r = t; g = p; b = v; } else { r = v; g = p; b = q; }
            const e = (c: number) => Math.trunc(Math.fround(Math.pow(Math.fround(c), gamma)) * 256);
            out[n++] = (0xff000000 | (e(r) << 16) | (e(g) << 8) | e(b)) & 0xffffff;
        }
    }
    return (softPalette = out);
}

/** ev.a: HSL (hue6, sat3, lightness7) to the software client's HSV pack (hue6, sat3, value7). */
function hslToHsv(hsl: number): number {
    const hue = (hsl >> 10) & 63, sat = (hsl & 0x380) >> 3, l = hsl & 127;
    const c = l > 64 ? (sat * (127 - l)) >> 7 : (l * sat) >> 7;
    const v = c + l;
    const s8 = v === 0 ? c << 1 : Math.trunc((c << 8) / v);
    return (hue << 10) | ((s8 >> 4) << 7) | v;
}

/**
 * Per-vertex colours as the original software model builder computes them (client daa.java lighting pass, the renderer the client uses
 * for its 36x32 item sprites): base colour = hsv(blendLight(faceHsl, ambient)), shade `(255 >> 1) + (65535 * 768 / contrast * n15 >> 17)` with
 * `n15` = (light . summed unit-256 vertex normal) / faceCount >> 16, value' = clamp(value * shade >> 7, 2, 126). `colour` holds the palette
 * index (hue/sat | value'), resolved per pixel from the interpolated value like the client's scanline loop.
 */
export function lightModel(m: DecodedModel, ambient: number, contrast: number, light: LightVector = ITEM_LIGHT, textures?: TextureSet): LitModel {
    const vc = m.x.length, fc = m.a.length;
    const nx = new Int32Array(vc), ny = new Int32Array(vc), nz = new Int32Array(vc), cnt = new Int32Array(vc);
    const fnx = new Int32Array(fc), fny = new Int32Array(fc), fnz = new Int32Array(fc);
    for (let i = 0; i < fc; i++) {
        const a = m.a[i], b = m.b[i], c = m.c[i];
        const bx = m.x[b] - m.x[a], by = m.y[b] - m.y[a], bz = m.z[b] - m.z[a];
        const cx = m.x[c] - m.x[a], cy = m.y[c] - m.y[a], cz = m.z[c] - m.z[a];
        let x = by * cz - cy * bz, y = bz * cx - cz * bx, z = bx * cy - cx * by;
        while (x > 8192 || y > 8192 || z > 8192 || x < -8192 || y < -8192 || z < -8192) { x >>= 1; y >>= 1; z >>= 1; }
        let len = Math.trunc(Math.sqrt(x * x + y * y + z * z));
        if (len <= 0) len = 1;
        x = Math.trunc(x * 256 / len); y = Math.trunc(y * 256 / len); z = Math.trunc(z * 256 / len);
        const type = m.renderTypes ? m.renderTypes[i] : 0;
        if (type === 0) {
            for (const v of [a, b, c]) { nx[v] += x; ny[v] += y; nz[v] += z; cnt[v]++; }
        } else if (type === 1) { fnx[i] = x; fny[i] = y; fnz[i] = z; }
    }
    const len = Math.fround(Math.sqrt(Math.fround(light[0] * light[0] + light[1] * light[1] + light[2] * light[2])));
    const lx = Math.trunc(light[0] * 65535 / len), ly = Math.trunc(light[1] * 65535 / len), lz = Math.trunc(light[2] * 65535 / len);
    const ambientLight = 65535 >> 8, diffuse = Math.trunc(65535 * 768 / contrast);
    const colour = new Int32Array(fc * 3), opacity = new Uint8Array(fc);
    let texId: Int16Array | undefined, uv: Float32Array | undefined;
    const shadeOf = (n15: number) => (ambientLight >> 1) + ((diffuse * n15) >> 17);
    for (let i = 0; i < fc; i++) {
        const alpha = m.alphas ? m.alphas[i] & 255 : 0;
        const ftype = alpha === 255 ? 2 : alpha === 254 ? 3 : m.renderTypes ? m.renderTypes[i] : 0; // daa: alpha byte -1 hides the face, -2 draws it flat at index 128
        opacity[i] = alpha >= 254 ? 255 : 255 - alpha;
        if (ftype === 2 || opacity[i] === 0) { colour[i * 3] = colour[i * 3 + 1] = colour[i * 3 + 2] = -1; continue; }
        if (ftype === 3) { colour[i * 3] = colour[i * 3 + 1] = colour[i * 3 + 2] = 128; continue; }
        const tex = textures && m.textures ? m.textures[i] : -1;
        if (tex >= 0 && textures!.has(tex)) { texId ??= new Int16Array(fc).fill(-1); uv ??= new Float32Array(fc * 6); texId[i] = tex; textureCoordinates(m, i, uv); }
        const hsl = m.colors[i] & 0xffff;
        const hsv = hslToHsv((hsl & 0xff80) | (((hsl & 127) * ambient) >> 7)) & 0xffff;
        const type = ftype;
        const value = (shade: number) => {
            let v = (shade * (hsv & 127)) >> 7;
            v = v < 2 ? 2 : v > 126 ? 126 : v;
            return (hsv & 0xff80) | v;
        };
        if (type === 0) {
            const vs = [m.a[i], m.b[i], m.c[i]];
            for (let j = 0; j < 3; j++) {
                const v = vs[j], n = cnt[v] || 1;
                const n15 = Math.trunc((lx * nx[v] + ly * ny[v] + lz * nz[v]) / n) >> 16;
                colour[i * 3 + j] = value(shadeOf(n15));
            }
        } else {
            const n15 = (lx * fnx[i] + ly * fny[i] + lz * fnz[i]) >> 16;
            const c = value(shadeOf(n15));
            colour[i * 3] = colour[i * 3 + 1] = colour[i * 3 + 2] = c;
        }
    }
    let height = 0;
    for (let i = 0; i < vc; i++) if (-m.y[i] > height) height = -m.y[i];
    return { x: m.x, y: m.y, z: m.z, a: m.a, b: m.b, c: m.c, colour, opacity, height, ...(texId ? { texId, uv } : {}) };
}

/** OSRS/623 texture-space coordinates of one face (mapping triangle P, M, N or the face itself). */
function textureCoordinates(m: DecodedModel, f: number, out: Float32Array) {
    if (m.faceUv && !Number.isNaN(m.faceUv[f * 6])) { for (let j = 0; j < 6; j++) out[f * 6 + j] = m.faceUv[f * 6 + j]; return; } // projected mapping types 1..3
    const k = m.texCoords ? m.texCoords[f] : -1;
    const p = k >= 0 && m.texP ? m.texP[k] : m.a[f], mm = k >= 0 && m.texM ? m.texM[k] : m.b[f], nn = k >= 0 && m.texN ? m.texN[k] : m.c[f];
    const px = m.x[p], py = m.y[p], pz = m.z[p];
    const mx = m.x[mm] - px, my = m.y[mm] - py, mz = m.z[mm] - pz, nx = m.x[nn] - px, ny = m.y[nn] - py, nz = m.z[nn] - pz;
    const cx = my * nz - mz * ny, cy = mz * nx - mx * nz, cz = mx * ny - my * nx;
    const ux = ny * cz - nz * cy, uy = nz * cx - nx * cz, uz = nx * cy - ny * cx;
    const iu = 1 / (ux * mx + uy * my + uz * mz);
    const vx = my * cz - mz * cy, vy = mz * cx - mx * cz, vz = mx * cy - my * cx;
    const iv = 1 / (vx * nx + vy * ny + vz * nz);
    const corners = [m.a[f], m.b[f], m.c[f]];
    for (let j = 0; j < 3; j++) {
        const q = corners[j], dx = m.x[q] - px, dy = m.y[q] - py, dz = m.z[q] - pz;
        out[f * 6 + j * 2] = (ux * dx + uy * dy + uz * dz) * iu;
        out[f * 6 + j * 2 + 1] = (vx * dx + vy * dy + vz * dz) * iv;
    }
}

/** The client's interface model camera (n.java type 6 / oba.java item sprite). Angles are 0..2047, offsets/zoom in model units. */
export interface Camera {
    xan: number; yan: number; zan: number;
    xoff: number; yoff: number; zoom: number;
    /** screen centre and projection scale (original `la(cx, cy, sx, sy)`, scale 512 = 1:1) */
    cx: number; cy: number; sx: number; sy: number;
    /** widget model flag 4: parallel projection, every vertex divided by the camera distance (`zoom`) instead of its own depth */
    flat?: boolean;
}

export const SIN = new Float64Array(2048), COS = new Float64Array(2048);
for (let i = 0; i < 2048; i++) { SIN[i] = Math.trunc(Math.sin(i * Math.PI / 1024) * 65536); COS[i] = Math.trunc(Math.cos(i * Math.PI / 1024) * 65536); }

/** texel * face colour tint scale */
const TEX_SHADE = 1 / 255;

export class Raster {
    pixels: Uint32Array;
    private depth: Float32Array;
    private sx = new Float64Array(0); private sy = new Float64Array(0); private sz = new Float64Array(0);
    constructor(public width: number, public height: number) {
        this.pixels = new Uint32Array(width * height);
        this.depth = new Float32Array(width * height);
    }
    clear() { this.pixels.fill(0); this.depth.fill(Infinity); }
    /** Re-dimensions (and clears) the target. */
    resize(width: number, height: number) {
        if (width * height > this.pixels.length) { this.pixels = new Uint32Array(width * height); this.depth = new Float32Array(width * height); }
        this.width = width; this.height = height;
        this.pixels.fill(0, 0, width * height); this.depth.fill(Infinity, 0, width * height);
    }
    /** Screen-space bounding box of the model's vertices through `cam` (centre taken from `cam.cx/cy`). */
    bounds(m: LitModel, cam: Camera): { x0: number; y0: number; x1: number; y1: number } | null {
        this.project(m, cam);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i < m.x.length; i++) {
            const x = this.sx[i], y = this.sy[i];
            if (x !== x) continue;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
        return x0 === Infinity ? null : { x0, y0, x1, y1 };
    }

    /** Draws `m` through `cam`; pixels are 0xAARRGGBB (alpha 0 = untouched). */
    draw(m: LitModel, cam: Camera, textures?: TextureSet): void {
        this.project(m, cam);
        this.fill(m, textures);
    }

    private project(m: LitModel, cam: Camera): void {
        const n = m.x.length;
        if (this.sx.length < n) { this.sx = new Float64Array(n); this.sy = new Float64Array(n); this.sz = new Float64Array(n); }
        const xan = cam.xan & 2047, yan = cam.yan & 2047, zan = cam.zan & 2047;
        const sinX = SIN[xan], cosX = COS[xan], sinY = SIN[yan], cosY = COS[yan], sinZ = SIN[zan], cosZ = COS[zan];
        // translation of the model into view: client U(xoff, zoom*sin(xan) + height/2 + yoff, yoff + zoom*cos(xan))
        const ty = ((cam.zoom * SIN[xan]) / 65536 | 0) + (m.height >> 1) + cam.yoff;
        const tz = ((cam.zoom * COS[xan]) / 65536 | 0) + cam.yoff;
        const kx = cam.sx / 1, ky = cam.sy / 1;
        for (let i = 0; i < n; i++) {
            let vx = m.x[i], vy = m.y[i], vz = m.z[i], t: number;
            if (zan) { t = (vy * sinZ + vx * cosZ) / 65536 | 0; vy = (vy * cosZ - vx * sinZ) / 65536 | 0; vx = t; }
            if (yan) { t = (vz * sinY + vx * cosY) / 65536 | 0; vz = (vz * cosY - vx * sinY) / 65536 | 0; vx = t; }
            vx += cam.xoff; vy += ty; vz += tz;
            t = (vy * cosX - vz * sinX) / 65536 | 0; vz = (vy * sinX + vz * cosX) / 65536 | 0; vy = t;
            this.sz[i] = vz;
            if (vz < 12) { this.sx[i] = NaN; continue; }
            this.sx[i] = cam.cx + vx * kx / vz;
            this.sy[i] = cam.cy + vy * ky / vz;
        }
    }

    private fill(m: LitModel, textures?: TextureSet): void {
        const fc = m.a.length;
        for (let f = 0; f < fc; f++) {
            if (m.colour[f * 3] === -1 && m.colour[f * 3 + 1] === -1) continue;
            const a = m.a[f], b = m.b[f], c = m.c[f];
            const x0 = this.sx[a], y0 = this.sy[a], x1 = this.sx[b], y1 = this.sy[b], x2 = this.sx[c], y2 = this.sy[c];
            if (x0 !== x0 || x1 !== x1 || x2 !== x2) continue;
            const tid = m.texId ? m.texId[f] : -1;
            const tex = tid >= 0 ? textures?.get(tid) : undefined;
            this.triangle(x0, y0, this.sz[a], x1, y1, this.sz[b], x2, y2, this.sz[c], m.colour[f * 3], m.colour[f * 3 + 1], m.colour[f * 3 + 2], m.opacity[f], tex, tex ? m.uv!.subarray(f * 6, f * 6 + 6) : undefined);
        }
    }

    private triangle(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, c0: number, c1: number, c2: number, opacity: number, tex?: Int32Array, uv?: Float32Array) {
        const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
        if (area === 0) return;
        // the software client culls back faces (faces wind counter-clockwise (negative signed area, y down) on screen when they face the camera)
        if (area > 0) return;
        const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(this.width - 1, Math.ceil(Math.max(x0, x1, x2)));
        const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1, y2)));
        if (minX > maxX || minY > maxY) return;
        const inv = 1 / area;
        // top-left fill rule biases (GL pixel-centre sampling)
        const bias0 = isTopLeft(x1, y1, x2, y2, area) ? 0 : -1e-9, bias1 = isTopLeft(x2, y2, x0, y0, area) ? 0 : -1e-9, bias2 = isTopLeft(x0, y0, x1, y1, area) ? 0 : -1e-9;
        const pal = softwarePalette(), hs = c0 & 0xff80;
        const v0 = c0 & 127, v1 = c1 & 127, v2 = c2 & 127;
        for (let py = minY; py <= maxY; py++) {
            const cy = py + 0.5;
            for (let px = minX; px <= maxX; px++) {
                const cx = px + 0.5;
                const w0 = ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) * inv;
                const w1 = ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) * inv;
                const w2 = 1 - w0 - w1;
                if (w0 < bias0 || w1 < bias1 || w2 < bias2) continue;
                if (w0 < 0 || w1 < 0 || w2 < 0) continue;
                const z = w0 * z0 + w1 * z1 + w2 * z2;
                const idx = py * this.width + px;
                if (z >= this.depth[idx]) continue;
                let r: number, g: number, b: number;
                if (tex) {
                    // perspective-correct u,v; intensity (2..126) scales the texel
                    const q0 = w0 / z0, q1 = w1 / z1, q2 = w2 / z2, qs = 1 / (q0 + q1 + q2);
                    const u = (q0 * uv![0] + q1 * uv![2] + q2 * uv![4]) * qs, v = (q0 * uv![1] + q1 * uv![3] + q2 * uv![5]) * qs;
                    const texel = tex[((Math.floor(v * 128) & 127) << 7) | (Math.floor(u * 128) & 127)];
                    if ((texel >>> 24) < 128) continue;
                    // the lit face colour tints the texel
                    const rgb = pal[hs | ((w0 * v0 + w1 * v1 + w2 * v2) | 0)];
                    r = (((rgb >> 16) & 255) * ((texel >> 16) & 255) * TEX_SHADE) | 0; g = (((rgb >> 8) & 255) * ((texel >> 8) & 255) * TEX_SHADE) | 0; b = ((rgb & 255) * (texel & 255) * TEX_SHADE) | 0;
                    if (r > 255) r = 255; if (g > 255) g = 255; if (b > 255) b = 255;
                } else {
                    const rgb = pal[hs | ((w0 * v0 + w1 * v1 + w2 * v2) | 0)];
                    r = (rgb >> 16) & 255; g = (rgb >> 8) & 255; b = rgb & 255;
                }
                if (opacity === 255) {
                    this.depth[idx] = z;
                    this.pixels[idx] = (0xff000000 | (r << 16) | (g << 8) | b) >>> 0;
                } else {
                    const d = this.pixels[idx], da = d >>> 24, a = opacity;
                    if (da === 0) this.pixels[idx] = ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
                    else {
                        const dr = (d >> 16) & 255, dg = (d >> 8) & 255, db = d & 255;
                        const nr = (r * a + dr * (255 - a)) / 255 | 0, ng = (g * a + dg * (255 - a)) / 255 | 0, nb = (b * a + db * (255 - a)) / 255 | 0;
                        this.pixels[idx] = (0xff000000 | (nr << 16) | (ng << 8) | nb) >>> 0;
                    }
                }
            }
        }
    }
}

function isTopLeft(ax: number, ay: number, bx: number, by: number, area: number): boolean {
    const dx = bx - ax, dy = by - ay;
    return area > 0 ? (dy < 0 || (dy === 0 && dx > 0)) : (dy > 0 || (dy === 0 && dx < 0));
}
