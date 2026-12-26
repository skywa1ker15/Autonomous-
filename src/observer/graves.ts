/**
 * What is kept of the dead: the facts of their life and the state they died in, in fixed columns.
 * The oldest records are overwritten beyond GRAVES_MAX (a storage limit). What they knew, felt and
 * remembered is not kept, and is therefore not shown.
 */
import { ACT_COUNT, DRIVE_COUNT, type Entity, type Phenotype } from '../engine/types.ts';
import { rewardWeights } from '../engine/mind/genome.ts';

export const GRAVES_MAX = 20000;
export const TRAITS: (keyof Phenotype)[] = [
  'size', 'metabolism', 'speed', 'sight', 'lifespan', 'comfort', 'immunity', 'learnRate', 'temperature', 'discount',
  'retention', 'fidelity', 'curiosity', 'plasticity', 'talk', 'r', 'g', 'b',
];
export const BODILY = ['energy', 'water', 'warmth', 'fatigue', 'health', 'stress', 'libido', 'curiosity', 'company'] as const;
export const bodily = (e: Entity): number[] => [e.energy, e.water, e.warmth, e.fatigue, e.health, e.stress, e.libido, e.curiosityLevel, e.companyLevel];

const I = 10, F = TRAITS.length + DRIVE_COUNT, B = BODILY.length + 2 * ACT_COUNT;
export interface Grave {
  id: number; born: number; died: number; cause: number; killer: number; parents: [number, number]; generation: number; cell: number; community: number;
  children: number[]; traits: number[]; cares: number[]; bodily: number[]; acts: number[]; skill: number[];
}

export class Graves {
  private int = new Int32Array(0); private flt = new Float32Array(0); private byte = new Uint8Array(0);
  private kids: number[][] = [];
  private slot = new Map<number, number>();
  private head = 0;
  private room = 0;

  private grow(): void {
    this.room = Math.min(GRAVES_MAX, Math.max(256, this.room * 2));
    const int = new Int32Array(this.room * I), flt = new Float32Array(this.room * F), byte = new Uint8Array(this.room * B);
    int.set(this.int); flt.set(this.flt); byte.set(this.byte);
    this.int = int; this.flt = flt; this.byte = byte;
  }
  get size(): number { return this.kids.length; }

  bury(e: Entity, died: number, cause: number, killer: number, community: number): void {
    if (this.slot.has(e.id)) return;
    const s = this.head;
    if (s >= this.room) this.grow();
    if (s < this.kids.length) this.slot.delete(this.int[s * I]);
    this.head = (s + 1) % GRAVES_MAX;
    this.slot.set(e.id, s);
    this.kids[s] = e.children.slice();
    this.int.set([e.id, e.born, died, cause, killer, e.parents[0], e.parents[1], e.generation, e.cell, community], s * I);
    this.flt.set(TRAITS.map(k => e.pheno[k]), s * F);
    this.flt.set(rewardWeights(e.genome), s * F + TRAITS.length);
    let total = 0;
    for (let a = 0; a < ACT_COUNT; a++) total += e.tally[a];
    const pack = (x: number): number => Math.max(0, Math.min(255, Math.round(x * 255)));
    this.byte.set(bodily(e).map(pack), s * B);
    this.byte.set(Array.from(e.tally, x => pack(total ? x / total : 0)), s * B + BODILY.length);
    this.byte.set(Array.from(e.skill, pack), s * B + BODILY.length + ACT_COUNT);
  }
  /** A child can be born after its other parent has died. */
  addChild(parent: number, child: number): void {
    const s = this.slot.get(parent);
    if (s !== undefined && !this.kids[s].includes(child)) this.kids[s].push(child);
  }
  childrenOf(id: number): number { const s = this.slot.get(id); return s === undefined ? 0 : this.kids[s].length; }
  get(id: number): Grave | null {
    const s = this.slot.get(id);
    if (s === undefined) return null;
    const i = this.int.subarray(s * I, (s + 1) * I), f = this.flt.subarray(s * F, (s + 1) * F), b = Array.from(this.byte.subarray(s * B, (s + 1) * B), x => x / 255);
    return {
      id, born: i[1], died: i[2], cause: i[3], killer: i[4], parents: [i[5], i[6]], generation: i[7], cell: i[8], community: i[9],
      children: this.kids[s].slice(), traits: [...f.subarray(0, TRAITS.length)], cares: [...f.subarray(TRAITS.length)],
      bodily: b.slice(0, BODILY.length), acts: b.slice(BODILY.length, BODILY.length + ACT_COUNT), skill: b.slice(BODILY.length + ACT_COUNT),
    };
  }

  serialize(): unknown {
    const n = this.kids.length;
    return {
      head: this.head, int: this.int.slice(0, n * I), flt: this.flt.slice(0, n * F), byte: this.byte.slice(0, n * B),
      count: Int32Array.from(this.kids, k => k.length), kids: Int32Array.from(this.kids.flat()),
    };
  }
  static restore(o: unknown): Graves {
    const d = o as { head: number; int: Int32Array; flt: Float32Array; byte: Uint8Array; count: Int32Array; kids: Int32Array }, g = new Graves(), n = d.count.length;
    while (g.room < n) g.grow();
    g.int.set(d.int); g.flt.set(d.flt); g.byte.set(d.byte); g.head = d.head;
    let at = 0;
    for (let s = 0; s < n; s++) { g.kids.push([...d.kids.subarray(at, at + d.count[s])]); at += d.count[s]; g.slot.set(g.int[s * I], s); }
    return g;
  }
}
