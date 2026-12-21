/** <str>/<u> placement and default colours, as la.java draws them: from the line top (baseline - g),
 *  strikethrough at trunc(0.7 * g), underline at g + 1; bare <str> maroon, bare <u> black, no shadow. */
import { expect, test } from 'bun:test';
import { Painter } from '../src/ui/painter';

/** g (`baseline`) and the ascent byte differ on purpose: the lines depend on g only. */
function draw(text: string, g: number, shadow = -1) {
    const lines: { style: string; x: number; y: number; w: number; h: number }[] = [];
    const ctx = { imageSmoothingEnabled: true, fillStyle: '', drawImage() {},
        fillRect(x: number, y: number, w: number, h: number) { lines.push({ style: this.fillStyle, x, y, w, h }); } };
    const font = { metrics: { advances: new Uint8Array(256).fill(5), baseline: g, ascent: g + 3, descent: 3 }, glyphs: { frames: [] } };
    (Painter.prototype.drawLine as Function).call({}, ctx, font, text, 10, 100, { c: 0x000080, shadow, base: 0x000080, under: -1, strike: -1 });
    return lines;
}

test('strikethrough sits 0.7 of the line step below the line top', () => {
    for (const [g, y] of [[10, 97], [12, 96], [16, 95]]) {
        expect(draw('<str>a', g)).toEqual([{ style: '#800000', x: 10, y, w: 5, h: 1 }]);
    }
});

test('underline is one pixel below the baseline, black by default', () => {
    expect(draw('<u>a', 12)).toEqual([{ style: '#000000', x: 10, y: 101, w: 5, h: 1 }]);
});

test('explicit colours, closing tags and shadowed text', () => {
    expect(draw('<str=ff0000>a</str>b<u=00ff00>c</u>d', 12, 0)).toEqual([
        { style: '#ff0000', x: 10, y: 96, w: 5, h: 1 }, { style: '#00ff00', x: 20, y: 101, w: 5, h: 1 },
    ]);
});
