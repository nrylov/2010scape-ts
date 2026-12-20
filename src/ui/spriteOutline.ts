/**
 * Widget sprite outline/shadow, ported from the original 623 client (n.a(r,boolean) -> pga.c(int)/b(int)/a(int)):
 * the sprite is padded by `outline` pixels (limited by the margin inside its declared full size), then
 * outline >= 1 adds a 1-px ring of colour 0x000001 around the opaque pixels (4-neighbourhood), outline >= 2 adds a second
 * 1-px white ring, and a non-zero shadow colours every transparent pixel whose up-left neighbour is opaque.
 * A selected spell/item gets outline 2 from its onTargetEnter script (if_setoutline 2), and 0 again on target leave.
 */
import type { SpriteFrame } from "./sprite";

export interface OutlinedFrame { pixels: Uint32Array; width: number; height: number; offsetX: number; offsetY: number }

/** `fullW/fullH` are the sheet's declared size (pga.d()/a()): padding only grows into the transparent margin. */
export function outlineFrame(f: SpriteFrame, fullW: number, fullH: number, outline: number, shadow: number): OutlinedFrame {
    let { width: w, height: h, offsetX, offsetY } = f;
    let px = f.pixels;
    const right = fullW - offsetX - w, bottom = fullH - offsetY - h;
    let pad = outline > 0 ? outline : shadow !== 0 ? 1 : 0;
    if (pad > 0 && !(w === fullW && h === fullH)) {
        const l = Math.min(pad, offsetX), r = Math.min(pad, right), t = Math.min(pad, offsetY), b = Math.min(pad, bottom);
        const nw = w + l + r, nh = h + t + b, np = new Uint32Array(nw * nh);
        for (let y = 0; y < h; y++) np.set(px.subarray(y * w, y * w + w), (y + t) * nw + l);
        px = np; w = nw; h = nh; offsetX -= l; offsetY -= t;
    } else px = px.slice();
    const ring = (colour: number) => {
        const out = px.slice();
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if ((px[i] >>> 24) !== 0) continue;
            if ((x > 0 && (px[i - 1] >>> 24) !== 0) || (y > 0 && (px[i - w] >>> 24) !== 0) || (x < w - 1 && (px[i + 1] >>> 24) !== 0) || (y < h - 1 && (px[i + w] >>> 24) !== 0)) out[i] = colour;
        }
        px = out;
    };
    if (outline >= 1) ring(0xff000001);
    if (outline >= 2) ring(0xffffffff);
    if (shadow !== 0) {
        const col = (shadow | 0xff000000) >>> 0, src = px.slice();
        for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) { const i = y * w + x; if ((src[i] >>> 24) === 0 && (src[i - 1 - w] >>> 24) !== 0) px[i] = col; }
    }
    return { pixels: px, width: w, height: h, offsetX, offsetY };
}
