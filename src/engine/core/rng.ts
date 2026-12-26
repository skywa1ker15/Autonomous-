/**
 * Deterministic random streams (sfc32). State is four uint32s, so a saved world resumes the
 * exact sequence it would have produced had it never stopped.
 */
export class Rng {
  private a = 0; private b = 0; private c = 0; private d = 0;

  constructor(seed: number | Uint32Array, stream = 0) {
    if (typeof seed !== 'number') { this.setState(seed); return; }
    this.a = 0x9e3779b9 ^ stream; this.b = seed >>> 0; this.c = Math.imul(seed ^ 0x5bd1e995, 0x85ebca6b) ^ stream; this.d = 1;
    for (let i = 0; i < 20; i++) this.u32();
  }
  u32(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return t >>> 0;
  }
  /** [0,1) */
  next(): number { return this.u32() / 4294967296; }
  /** integer in [0,n) */
  int(n: number): number { return Math.floor(this.next() * n); }
  range(lo: number, hi: number): number { return lo + (hi - lo) * this.next(); }
  chance(p: number): boolean { return this.next() < p; }
  /** Approximately normal via sum of uniforms (Irwin–Hall, n=6). Uses only exact arithmetic, so it is engine-independent. */
  gauss(): number {
    let s = 0; for (let i = 0; i < 6; i++) s += this.next();
    return (s - 3) * 1.4142135623730951;
  }
  getState(): Uint32Array { return new Uint32Array([this.a, this.b, this.c, this.d]); }
  setState(s: Uint32Array): void { this.a = s[0] | 0; this.b = s[1] | 0; this.c = s[2] | 0; this.d = s[3] | 0; }
}

/** Stateless hash of integers to uint32: used for world "laws" (chemistry), which must not consume a stream. */
export function hash32(a: number, b = 0, c = 0, d = 0): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ 0x2545f491;
  h = Math.imul(h ^ (h >>> 15) ^ (b | 0), 0x85ebca77);
  h = Math.imul(h ^ (h >>> 13) ^ (c | 0), 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 16) ^ (d | 0), 0x27d4eb2f);
  h ^= h >>> 15; h = Math.imul(h, 0x165667b1); h ^= h >>> 13;
  return h >>> 0;
}
export const hash01 = (a: number, b = 0, c = 0, d = 0): number => hash32(a, b, c, d) / 4294967296;
