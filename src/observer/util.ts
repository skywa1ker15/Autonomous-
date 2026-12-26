/** Small numeric helpers shared by the measuring code. Nothing here touches the simulation. */

export const r2 = (x: number): number => Math.round(x * 100) / 100;
export const r3 = (x: number): number => Math.round(x * 1000) / 1000;
export const pct = (x: number): string => `${Math.round(x * 100)}%`;
export const finite = (x: number): number => (Number.isFinite(x) ? x : 0);

/** Gini coefficient of non-negative values; 0 when there is nothing to divide. */
export function gini(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const v = values.slice().sort((a, b) => a - b);
  let sum = 0, acc = 0;
  for (let i = 0; i < n; i++) { sum += v[i]; acc += (i + 1) * v[i]; }
  return sum > 0 ? Math.max(0, (2 * acc) / (n * sum) - (n + 1) / n) : 0;
}

/** Entropy in bits of unnormalised non-negative weights. */
export function entropy(w: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += w[i];
  if (s <= 0) return 0;
  let h = 0;
  for (let i = 0; i < w.length; i++) if (w[i] > 0) { const p = w[i] / s; h -= p * Math.log2(p); }
  return h;
}

/** Unordered pair of ids as one safe integer (ids stay below 2^26 = 67 million births). */
const PAIR = 67108864;
export const pairKey = (a: number, b: number): number => (a < b ? a * PAIR + b : b * PAIR + a);
export const dirKey = (a: number, b: number): number => a * PAIR + b;
export const keyHi = (k: number): number => Math.floor(k / PAIR);
export const keyLo = (k: number): number => k % PAIR;

/** z score of an observed count against a sum of independent Bernoulli trials. */
export const poissonBinomialZ = (observed: number, mean: number, variance: number): number =>
  (variance > 1e-9 ? (observed - mean) / Math.sqrt(variance) : 0);

/** Mean and sd of a sample. */
export function moments(xs: number[]): { mean: number; sd: number } {
  const n = xs.length;
  if (!n) return { mean: 0, sd: 0 };
  let m = 0;
  for (const x of xs) m += x;
  m /= n;
  let v = 0;
  for (const x of xs) v += (x - m) * (x - m);
  return { mean: m, sd: Math.sqrt(v / Math.max(1, n - 1)) };
}

/**
 * Additive tallies over a sliding window made of two tumbling halves, so memory stays bounded and old
 * behaviour stops counting. `rotate` is called every half window.
 */
export class Window2 {
  cur = new Map<number, number>();
  prev = new Map<number, number>();
  add(k: number, v = 1): void { this.cur.set(k, (this.cur.get(k) ?? 0) + v); }
  get(k: number): number { return (this.cur.get(k) ?? 0) + (this.prev.get(k) ?? 0); }
  rotate(): void { this.prev = this.cur; this.cur = new Map(); }
  /** Both halves combined. */
  merged(): Map<number, number> {
    const m = new Map(this.prev);
    for (const [k, v] of this.cur) m.set(k, (m.get(k) ?? 0) + v);
    return m;
  }
  serialize(): unknown { return { c: packMap(this.cur), p: packMap(this.prev) }; }
  static restore(o: unknown): Window2 {
    const w = new Window2(), d = o as { c: Packed; p: Packed };
    w.cur = unpackMap(d.c); w.prev = unpackMap(d.p);
    return w;
  }
}
export interface Packed { k: Float64Array; v: Float64Array }
export function packMap(m: Map<number, number>): Packed {
  const k = new Float64Array(m.size), v = new Float64Array(m.size);
  let i = 0;
  for (const [a, b] of m) { k[i] = a; v[i++] = b; }
  return { k, v };
}
export function unpackMap(p: Packed): Map<number, number> {
  const m = new Map<number, number>();
  for (let i = 0; i < p.k.length; i++) m.set(p.k[i], p.v[i]);
  return m;
}

/** Fixed-capacity log of numeric records; the oldest are overwritten. */
export class Ring {
  readonly width: number;
  readonly cap: number;
  private data: Float64Array;
  private head = 0;
  size = 0;
  constructor(width: number, cap: number) { this.width = width; this.cap = cap; this.data = new Float64Array(width * cap); }
  push(...v: number[]): void {
    const o = this.head * this.width;
    for (let i = 0; i < this.width; i++) this.data[o + i] = v[i];
    this.head = (this.head + 1) % this.cap;
    if (this.size < this.cap) this.size++;
  }
  /** Oldest first. `at(i, f)` reads field f of the i-th record. */
  at(i: number, f: number): number {
    return this.data[((this.head - this.size + i + this.cap) % this.cap) * this.width + f];
  }
  /** First record with field 0 (tick) ≥ t. Records arrive in tick order. */
  since(t: number): number {
    let lo = 0, hi = this.size;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.at(m, 0) < t) lo = m + 1; else hi = m; }
    return lo;
  }
  serialize(): unknown {
    const out = new Float64Array(this.size * this.width);
    for (let i = 0; i < this.size; i++) for (let f = 0; f < this.width; f++) out[i * this.width + f] = this.at(i, f);
    return out;
  }
  static restore(width: number, cap: number, o: unknown): Ring {
    const r = new Ring(width, cap), d = o as Float64Array;
    r.size = Math.min(cap, d.length / width);
    r.data.set(d.subarray(d.length - r.size * width));
    r.head = r.size % cap;
    return r;
  }
}

/** Fisher–Yates in place, driven by the caller's own stream. */
export function shuffle<T>(a: T[], rnd: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}
