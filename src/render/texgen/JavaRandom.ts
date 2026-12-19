/** java.util.Random (48-bit LCG), enough for the texture operations' seeded noise. */
export class JavaRandom {
  private seed: bigint;
  constructor(seed: number) { this.seed = (BigInt(Math.trunc(seed)) ^ 0x5deece66dn) & ((1n << 48n) - 1n); }
  private next(bits: number): number {
    this.seed = (this.seed * 0x5deece66dn + 0xbn) & ((1n << 48n) - 1n);
    return Number(BigInt.asIntN(32, this.seed >> BigInt(48 - bits)));
  }
  nextInt(): number { return this.next(32); }
}
