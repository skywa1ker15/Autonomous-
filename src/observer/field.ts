/**
 * Repeated looks at where everyone is and what they are doing. Events say what happened; only this
 * says how often it could have happened, which is what every null expectation needs.
 * Periods are coprime to the length of a day so samples do not always fall at the same hour.
 */
import { ACT, type ISim } from '../engine/types.ts';
import { hash01, hash32 } from '../engine/core/rng.ts';
import { pairKey, Window2 } from './util.ts';

export const LOOK = 7, MEET = 17;
export const BLOCK = 4;
/** Partners recorded per individual per look; the weight is scaled so the estimate stays unbiased in crowds. */
const PARTNERS = 3;
const SITE_MAX = 3000;
/** Gathering counts as a return to a sown place only after this long. */
const SOW_LAG = 200, SITE_LIFE = 4800;

/** One in this many places where plant matter was laid down is watched as a comparison for those where it sprouted. */
const LAID_SHARE = 5;

export interface SowSite { by: number; comm: number; tick: number; centre: number; ring: number; sown: boolean }

export class Field {
  /** pair → expected number of looks at which both were in the same 4×4 patch */
  together = new Window2();
  meets: [number, number] = [0, 0];
  /** community·65536 + block → looks */
  ranges = new Window2();
  /** [decisions on own pile, of these own taken, on others' pile, of these taken], halved at each rotation */
  piles = new Float64Array(4);
  /**
   * individual about to decide while standing on useful matter → 0 own pile, 2 another's (+1: turned to a structure).
   * Settled on the next tick: whoever takes usually takes all, and the emptied place no longer shows that anything was there.
   */
  pending = new Map<number, number>();
  sites = new Map<number, SowSite>();
  /** occupancy since the last settlement review */
  occ: Float64Array; visited: Uint8Array;
  occLooks = 0; nearHits = 0; allHits = 0;
  /** block → consecutive reviews with ≥ 3 present on average beside structures */
  streak = new Map<number, number>();
  /** share of time spent beside structures, and share of used ground that is beside structures */
  nearShare = 0; nearArea = 0;
  private side: number;

  constructor(size: number) {
    this.side = Math.ceil(size / BLOCK);
    this.occ = new Float64Array(this.side * this.side);
    this.visited = new Uint8Array(size * size);
  }
  block(cell: number, size: number): number { return Math.floor(Math.floor(cell / size) / BLOCK) * this.side + Math.floor((cell % size) / BLOCK); }
  blockSide(): number { return this.side; }

  /** Notes who will next decide while standing on useful loose matter. Every tick: such moments are too rare to sample. */
  stand(sim: ISim): void {
    const w = sim.world;
    if (w.piles.size) for (const e of sim.entities) {
      if (e.walking > 0 || e.busyUntil > sim.tick) continue;
      const pile = w.piles.get(e.cell);
      if (pile && pile.depositor >= 0 && pile.stacks.some(s => s.qty >= 0.05 && (e.mats.get(s.mat)?.value ?? 0) > 0.02)) this.pending.set(e.id, pile.depositor === e.id ? 0 : 2);
    }
  }
  look(sim: ISim, of: Map<number, number>): void {
    const size = sim.world.size;
    for (const e of sim.entities) {
      if (e.act !== ACT.GATHER || !this.sites.size) continue;
      const c = of.get(e.id) ?? -1, x = e.cell % size, y = Math.floor(e.cell / size);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || y + dy < 0 || x + dx >= size || y + dy >= size) continue;
        const s = this.sites.get(e.cell + dy * size + dx);
        if (!s || sim.tick - s.tick < SOW_LAG || (s.by !== e.id && (c < 0 || c !== s.comm))) continue;
        if (dx || dy) s.ring++; else s.centre++;
      }
    }
  }
  /** One step later: what did those standing on useful matter then do? */
  settle(sim: ISim): void {
    for (const [id, o] of this.pending) {
      const e = sim.byId.get(id), d = e?.decisions[e.decisions.length - 1];
      if (!e || !d || d.tick !== sim.tick - 1) continue;
      this.piles[o & 2]++;
      if (e.act === ACT.TAKE && !(o & 1)) this.piles[(o & 2) + 1]++;
    }
    this.pending.clear();
  }
  dismantled(by: number): void { const o = this.pending.get(by); if (o !== undefined) this.pending.set(by, o | 1); }
  sow(cell: number, by: number, comm: number, tick: number): void {
    // The first sowing dates the site; later ones by the same group extend it rather than restart it.
    if (cell >= 0 && !this.sites.get(cell)?.sown) this.watch(cell, { by, comm, tick, centre: 0, ring: 0, sown: true });
  }
  /** Matter is laid down where people already are, so even an unsprouted heap marks a place they come back to. */
  laid(cell: number, by: number, comm: number, tick: number): void {
    if (cell >= 0 && !this.sites.has(cell) && hash32(cell, tick, by) % LAID_SHARE === 0) this.watch(cell, { by, comm, tick, centre: 0, ring: 0, sown: false });
  }
  private watch(cell: number, s: SowSite): void {
    this.sites.delete(cell);
    if (this.sites.size >= SITE_MAX) this.sites.delete(this.sites.keys().next().value!);
    this.sites.set(cell, s);
  }

  meet(sim: ISim, of: Map<number, number>): void {
    const w = sim.world, size = w.size, seed = sim.cfg.seed;
    // A shifting grid, so no pair is forever split by a boundary.
    const ox = hash32(seed, sim.tick, 1) % BLOCK, oy = hash32(seed, sim.tick, 2) % BLOCK;
    const cols = Math.ceil(size / BLOCK) + 1, patches = new Map<number, number[]>();
    for (const e of sim.entities) {
      const x = e.cell % size, y = Math.floor(e.cell / size);
      const k = Math.floor((y + oy) / BLOCK) * cols + Math.floor((x + ox) / BLOCK);
      const p = patches.get(k);
      if (p) p.push(e.id); else patches.set(k, [e.id]);
      const b = this.block(e.cell, size), c = of.get(e.id);
      this.occ[b]++; this.visited[e.cell] = 1; this.allHits++;
      if (this.nearStructure(sim, e.cell)) this.nearHits++;
      if (c !== undefined) this.ranges.add(c * 65536 + b);
    }
    for (const p of patches.values()) {
      const n = p.length;
      if (n < 2) continue;
      if (n - 1 <= PARTNERS * 2) { for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) this.together.add(pairKey(p[i], p[j])); continue; }
      for (let i = 0; i < n; i++) for (let t = 0; t < PARTNERS; t++) {
        let j = Math.floor(hash01(seed, sim.tick, p[i], t) * (n - 1));
        if (j >= i) j++;
        this.together.add(pairKey(p[i], p[j]), (n - 1) / (2 * PARTNERS));
      }
    }
    this.meets[0]++; this.occLooks++;
  }
  private nearStructure(sim: ISim, cell: number): boolean {
    const w = sim.world, size = w.size, x = cell % size;
    if (!w.structures.size) return false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (x + dx >= 0 && x + dx < size && w.structures.has(cell + dy * size + dx)) return true;
    }
    return false;
  }

  /** Closes one settlement review period. */
  review(sim: ISim): void {
    if (!this.occLooks) return;
    const w = sim.world, size = w.size, built = new Set<number>(), next = new Map<number, number>();
    for (const c of w.structures.keys()) built.add(this.block(c, size));
    for (const b of built) if (this.occ[b] / this.occLooks >= 3) next.set(b, (this.streak.get(b) ?? 0) + 1);
    this.streak = next;
    let used = 0, near = 0;
    for (let c = 0; c < this.visited.length; c++) if (this.visited[c]) { used++; if (this.nearStructure(sim, c)) near++; }
    this.nearArea = used ? near / used : 0;
    this.nearShare = this.allHits ? this.nearHits / this.allHits : 0;
    this.occ.fill(0); this.visited.fill(0); this.occLooks = 0; this.nearHits = 0; this.allHits = 0;
  }
  rotate(tick: number): void {
    for (const [c, s] of this.sites) if (tick - s.tick > SITE_LIFE) this.sites.delete(c);
    this.together.rotate(); this.ranges.rotate();
    this.meets = [0, this.meets[0]];
    for (let i = 0; i < 4; i++) this.piles[i] *= 0.5;
  }

  serialize(): unknown {
    return {
      together: this.together.serialize(), ranges: this.ranges.serialize(), meets: this.meets.slice(), piles: this.piles.slice(), pending: [...this.pending].map(p => [...p]),
      sites: [...this.sites].map(([cell, s]) => ({ cell, ...s })), occ: this.occ.slice(), visited: this.visited.slice(),
      n: [this.occLooks, this.nearHits, this.allHits, this.nearShare, this.nearArea], streak: [...this.streak].map(([b, n]) => [b, n]),
    };
  }
  static restore(size: number, o: unknown): Field {
    const d = o as {
      together: unknown; ranges: unknown; meets: [number, number]; piles: Float64Array; pending?: [number, number][]; sites: ({ cell: number } & SowSite)[];
      occ: Float64Array; visited: Uint8Array; n: number[]; streak: [number, number][];
    }, f = new Field(size);
    f.together = Window2.restore(d.together); f.ranges = Window2.restore(d.ranges);
    f.meets = [d.meets[0], d.meets[1]]; f.piles.set(d.piles); f.occ.set(d.occ); f.visited.set(d.visited);
    for (const { cell, ...s } of d.sites) f.sites.set(cell, { ...s, sown: s.sown ?? true });
    f.pending = new Map(d.pending);
    [f.occLooks, f.nearHits, f.allHits, f.nearShare, f.nearArea] = d.n;
    f.streak = new Map(d.streak);
    return f;
  }
}
