/**
 * Who descends from whom, for everyone who ever lived. Four small integers per birth, never discarded:
 * relatedness between the living depends on ancestors long dead.
 */
import { pairKey } from './util.ts';

/** Total steps walked back (both sides together): third cousins are found, anything remoter counts as unrelated. */
const DEPTH = 8;

export class Pedigree {
  private p0 = new Int32Array(1024).fill(-1);
  private p1 = new Int32Array(1024).fill(-1);
  private gen = new Uint16Array(1024);
  /** Founder at the end of the first-parent (carrier) line. */
  private root = new Int32Array(1024).fill(-1);
  size = 0;
  private cache = new Map<number, number>();

  private grow(n: number): void {
    if (n <= this.p0.length) return;
    let c = this.p0.length;
    while (c < n) c *= 2;
    const ext = (a: Int32Array): Int32Array<ArrayBuffer> => { const b = new Int32Array(c).fill(-1); b.set(a); return b; };
    this.p0 = ext(this.p0); this.p1 = ext(this.p1); this.root = ext(this.root);
    const g = new Uint16Array(c); g.set(this.gen); this.gen = g;
  }
  known(id: number): boolean { return id >= 0 && id < this.size && this.root[id] >= 0; }
  add(id: number, a: number, b: number, generation: number): void {
    if (id < 0 || this.known(id)) return;
    this.grow(id + 1);
    if (id >= this.size) this.size = id + 1;
    // A parent must be older than its child; anything else would make the recursion below cyclic.
    this.p0[id] = a >= 0 && a < id ? a : -1;
    this.p1[id] = b >= 0 && b < id ? b : -1;
    this.gen[id] = Math.min(65535, Math.max(0, generation));
    // A parent the observer never saw still marks its children as one line.
    this.root[id] = this.known(this.p0[id]) ? this.root[this.p0[id]] : this.p0[id] >= 0 ? this.p0[id] : id;
  }
  parents(id: number): [number, number] { return this.known(id) ? [this.p0[id], this.p1[id]] : [-1, -1]; }
  generation(id: number): number { return this.known(id) ? this.gen[id] : 0; }
  lineage(id: number): number { return this.known(id) ? this.root[id] : -1; }

  /** Coefficient of relationship by descent (parent–child ½, half-siblings ¼ …), founders taken as unrelated. */
  relatedness(a: number, b: number): number {
    if (a === b) return 1;
    if (!this.known(a) || !this.known(b)) return 0;
    const k = pairKey(a, b);
    let r = this.cache.get(k);
    if (r === undefined) {
      r = Math.min(1, 2 * this.coancestry(a, b, DEPTH));
      if (this.cache.size > 60000) this.cache.clear();
      this.cache.set(k, r);
    }
    return r;
  }
  /** Probability that genes drawn from each are copies of one ancestral gene. Always steps back from the younger. */
  private coancestry(a: number, b: number, d: number): number {
    if (a === b) return 0.5;
    if (a < b) { const t = a; a = b; b = t; }
    if (d === 0) return 0;
    let r = 0;
    if (this.p0[a] >= 0) r += this.coancestry(this.p0[a], b, d - 1);
    if (this.p1[a] >= 0) r += this.coancestry(this.p1[a], b, d - 1);
    return r * 0.5;
  }

  serialize(): unknown {
    const n = this.size;
    return { p0: this.p0.slice(0, n), p1: this.p1.slice(0, n), gen: this.gen.slice(0, n), root: this.root.slice(0, n) };
  }
  static restore(o: unknown): Pedigree {
    const d = o as { p0: Int32Array; p1: Int32Array; gen: Uint16Array; root: Int32Array }, p = new Pedigree();
    p.grow(d.p0.length); p.size = d.p0.length;
    p.p0.set(d.p0); p.p1.set(d.p1); p.gen.set(d.gen); p.root.set(d.root);
    return p;
  }
}
