/** Palette sprite (trimmed copy of 2010scape-tsps rs/sprite/IndexedSprite.ts, BSD 2-Clause): only what the texture sprite sources need. */
export class IndexedSprite {
  pixels!: Uint8Array;
  palette!: Int32Array;
  alpha?: Uint8Array;
  subWidth!: number; subHeight!: number; xOffset!: number; yOffset!: number; width!: number; height!: number;

  normalize(): void {
    if (this.subWidth !== this.width || this.subHeight !== this.height) {
      const pixels = new Uint8Array(this.width * this.height);
      let index = 0;
      for (let y = 0; y < this.subHeight; y++) for (let x = 0; x < this.subWidth; x++) pixels[x + (y + this.yOffset) * this.width + this.xOffset] = this.pixels[index++];
      this.pixels = pixels; this.subWidth = this.width; this.subHeight = this.height; this.xOffset = 0; this.yOffset = 0;
    }
  }

  getPixelsRgb(): Int32Array {
    const dst = new Int32Array(this.width * this.height);
    for (let y = 0; y < this.height; y++) {
      let src = y * this.width, dstIndex = this.xOffset + (y + this.yOffset) * this.width;
      for (let x = 0; x < this.width; x++) { const rgb = this.palette[this.pixels[src++] & 0xff]; dst[dstIndex++] = rgb !== 0 ? ~0xffffff | rgb : 0; }
    }
    return dst;
  }
}
