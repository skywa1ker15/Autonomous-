/**
 * Time series. One row every SAMPLE ticks. "Per window" values are rates per SAMPLE ticks, so rows keep
 * their meaning when merged: whenever the table exceeds ROWS_MAX rows, neighbouring rows of its older
 * half are combined pairwise into their time-weighted mean (tick = end of the later one). Recent history
 * therefore stays at full resolution while the distant past becomes coarser, never absent.
 * A mean over nobody (no living, no pair to compare) is stored as 0.
 */
import { ACT_COUNT, CAUSE_NAMES, EV, EV_NAMES, type Entity, type ISim } from '../engine/types.ts';
import { ticksPerYear } from '../engine/config.ts';
import { Rng } from '../engine/core/rng.ts';
import { G_CARE, GENOME_N } from '../engine/mind/genome.ts';
import { MATURITY_YEARS } from '../engine/mind/body.ts';
import { preferred } from './describe.ts';
import { agreement } from './patterns.ts';
import { entropy, finite, gini } from './util.ts';

export const SAMPLE = 60;
export const ROWS_MAX = 4000;

export interface StatDef { key: string; label: string; unit: string; group: string }
const PER = `per ${SAMPLE} ticks`, EACH = `per individual, ${PER}`;
export const STAT_DEFS: StatDef[] = [
  { key: 'population', label: 'Population', unit: '', group: 'population' },
  { key: 'births', label: 'Births', unit: PER, group: 'population' },
  { key: 'deaths', label: 'Deaths', unit: PER, group: 'population' },
  ...CAUSE_NAMES.map(c => ({ key: `deaths_${c}`, label: `Deaths by ${c}`, unit: PER, group: 'mortality' })),
  { key: 'age', label: 'Mean age', unit: 'years', group: 'population' },
  { key: 'juveniles', label: 'Not yet full-grown', unit: 'individuals', group: 'population' },
  { key: 'generation', label: 'Highest living generation', unit: '', group: 'population' },
  { key: 'energy', label: 'Mean energy', unit: '0–1', group: 'body' },
  { key: 'health', label: 'Mean health', unit: '0–1', group: 'body' },
  { key: 'stress', label: 'Mean stress', unit: '0–1', group: 'body' },
  { key: 'infected', label: 'Carrying an infection', unit: 'share of living', group: 'body' },
  { key: 'flora', label: 'Plant matter', unit: 'units', group: 'land' },
  { key: 'prey', label: 'Small animals', unit: 'units', group: 'land' },
  { key: 'predators', label: 'Predators', unit: 'summed density', group: 'land' },
  { key: 'temperature', label: 'Mean temperature', unit: '°C', group: 'land' },
  { key: 'fertility', label: 'Mean fertility of land', unit: '0–1', group: 'land' },
  { key: 'rain', label: 'Rain', unit: '× normal', group: 'land' },
  { key: 'gifts', label: 'Gifts', unit: EACH, group: 'interaction' },
  { key: 'swaps', label: 'Exchanges', unit: EACH, group: 'interaction' },
  { key: 'seizures', label: 'Seizures, successful or not', unit: EACH, group: 'interaction' },
  { key: 'strikes', label: 'Strikes', unit: EACH, group: 'interaction' },
  { key: 'kills', label: 'Killings', unit: EACH, group: 'interaction' },
  { key: 'signals', label: 'Signals', unit: EACH, group: 'interaction' },
  { key: 'heeded', label: 'Signals acted on', unit: EACH, group: 'interaction' },
  { key: 'possessionGini', label: 'Inequality of matter in hand', unit: 'Gini', group: 'society' },
  { key: 'communities', label: 'Communities', unit: '', group: 'society' },
  { key: 'largestCommunity', label: 'Largest community', unit: 'share of living', group: 'society' },
  { key: 'modularity', label: 'Separation of the tie network', unit: 'modularity', group: 'society' },
  { key: 'lexicon', label: 'Concepts each can name', unit: 'mean', group: 'culture' },
  { key: 'agreement', label: 'Acquaintances preferring the same form', unit: 'share of shared concepts', group: 'culture' },
  { key: 'materials', label: 'Materials that have existed', unit: '', group: 'culture' },
  { key: 'depth', label: 'Deepest compound', unit: 'steps from nature', group: 'culture' },
  { key: 'recipes', label: 'Recipes known', unit: 'per individual', group: 'culture' },
  { key: 'practices', label: 'Practices held by the living', unit: '', group: 'culture' },
  { key: 'geneticDiversity', label: 'Mean genetic distance', unit: 'per gene', group: 'variation' },
  { key: 'behaviouralDiversity', label: 'Differences in what individuals do', unit: 'bits', group: 'variation' },
  { key: 'structures', label: 'Matter in structures', unit: 'mass', group: 'land' },
];
export const STAT_KEYS = STAT_DEFS.map(d => d.key);

/** What the sampler cannot see in the world itself. */
export interface Counted { byKind: Float64Array; byCause: Float64Array; ticks: number; communities: number; largest: number; modularity: number }

/** Living entities' genes compared: every body and care gene plus a fixed stride through the rest. */
const LOCI: number[] = [];
for (let i = 0; i < G_CARE + 11; i++) LOCI.push(i);
for (let i = G_CARE + 11; i < GENOME_N; i += 13) LOCI.push(i);

export function geneticDistance(a: Entity, b: Entity): number {
  let d = 0, n = 0;
  for (const i of LOCI) if (i < a.genome.length && i < b.genome.length) { d += Math.abs(a.genome[i] - b.genome[i]); n++; }
  return n ? d / n : 0;
}

/** Entropy of the pooled act mix minus the mean individual entropy: how much knowing who acts tells about the act. */
export function behaviouralDiversity(es: readonly Entity[]): number {
  const pool = new Float64Array(ACT_COUNT);
  let within = 0, n = 0;
  for (const e of es) {
    let s = 0;
    for (let i = 0; i < ACT_COUNT; i++) s += e.tally[i];
    if (s < 30) continue;
    for (let i = 0; i < ACT_COUNT; i++) pool[i] += e.tally[i] / s;
    within += entropy(e.tally); n++;
  }
  return n > 1 ? Math.max(0, entropy(pool) - within / n) : 0;
}

export function sample(sim: ISim, x: Counted): number[] {
  const es = sim.entities, n = es.length, w = sim.world, perYear = ticksPerYear(sim.cfg), rng = new Rng(sim.cfg.seed, 0x57a7 ^ sim.tick);
  const scale = x.ticks > 0 ? SAMPLE / x.ticks : 0, each = n ? scale / n : 0;
  let age = 0, juv = 0, gen = 0, energy = 0, health = 0, stress = 0, ill = 0, named = 0, recipes = 0;
  const hold: number[] = [], practices = new Set<number>(), concepts = new Set<number>();
  for (const e of es) {
    const a = (sim.tick - e.born) / perYear;
    age += a; if (a < MATURITY_YEARS) juv++;
    if (e.generation > gen) gen = e.generation;
    energy += e.energy; health += e.health; stress += e.stress;
    if (e.strain >= 0 && e.strainLoad > 0) ill++;
    let q = 0; for (const s of e.inv) q += s.qty; hold.push(q);
    concepts.clear(); for (let i = 0; i < e.lexN; i++) concepts.add(e.lexC[i]); named += concepts.size;
    for (const r of e.recipes) if (r.out >= 0) recipes++;
    for (const p of e.practices) practices.add(p.id);
  }
  let flora = 0, prey = 0, pred = 0, temp = 0, fert = 0, land = 0;
  for (const f of w.flora) for (let i = 0; i < f.length; i++) flora += f[i];
  for (let i = 0; i < w.prey.length; i++) {
    prey += w.prey[i]; pred += w.predators[i]; temp += w.temperature[i];
    if (w.terrain[i] >= 2) { land++; fert += w.fertility[i]; }
  }
  let mass = 0; for (const s of w.structures.values()) mass += s.mass;
  let depth = 0; for (const m of w.materials) if (m.depth > depth) depth = m.depth;

  // Two acquaintances at random; how often do they prefer the same form for what both can name?
  let agree = 0, pairs = 0;
  if (n > 1) for (let t = 0; t < 40; t++) {
    const a = es[rng.int(n)], known: number[] = [];
    for (const id of a.rel.keys()) if (sim.byId.has(id)) known.push(id);
    if (!known.length) continue;
    const v = agreement(preferred(a), preferred(sim.byId.get(known[rng.int(known.length)])!), 1);
    if (v >= 0) { agree += v; pairs++; }
  }
  let gd = 0; const gn = n > 1 ? 60 : 0;
  for (let t = 0; t < gn; t++) { const i = rng.int(n); let j = rng.int(n - 1); if (j >= i) j++; gd += geneticDistance(es[i], es[j]); }

  const k = x.byKind, mean = (s: number): number => (n ? s / n : 0);
  const v: Record<string, number> = {
    population: n, births: k[EV.BIRTH] * scale, deaths: k[EV.DEATH] * scale,
    age: mean(age), juveniles: juv, generation: gen, energy: mean(energy), health: mean(health), stress: mean(stress), infected: mean(ill),
    flora, prey, predators: pred, temperature: w.temperature.length ? temp / w.temperature.length : 0, fertility: land ? fert / land : 0, rain: w.climate.rain,
    gifts: k[EV.GIVE] * each, swaps: k[EV.SWAP] * each, seizures: k[EV.SEIZE] * each, strikes: k[EV.STRIKE] * each, kills: k[EV.KILL] * each,
    signals: k[EV.SIGNAL] * each, heeded: k[EV.HEED] * each,
    possessionGini: gini(hold), communities: x.communities, largestCommunity: n ? Math.min(1, x.largest / n) : 0, modularity: x.modularity,
    lexicon: mean(named), agreement: pairs ? agree / pairs : 0, materials: w.materials.length, depth, recipes: mean(recipes), practices: practices.size,
    geneticDiversity: gn ? gd / gn : 0, behaviouralDiversity: behaviouralDiversity(es), structures: mass,
  };
  CAUSE_NAMES.forEach((c, i) => { v[`deaths_${c}`] = x.byCause[i] * scale; });
  return [sim.tick, ...STAT_KEYS.map(key => finite(v[key]))];
}
export const newCounts = (): { byKind: Float64Array; byCause: Float64Array } => ({ byKind: new Float64Array(EV_NAMES.length), byCause: new Float64Array(CAUSE_NAMES.length) });

export class History {
  rows: number[][] = [];
  /** how many original samples each row stands for */
  private span: number[] = [];
  push(row: number[]): void {
    this.rows.push(row); this.span.push(1);
    if (this.rows.length > ROWS_MAX) this.compact();
  }
  /** Merges neighbours, finest first, into weighted means until the older rows are half as many: all of the past keeps an even grain, and the latest quarter stays as taken. */
  private compact(): void {
    const old = this.rows.length - (ROWS_MAX >> 2);
    let grain = Infinity, groups: [number, number][] = [];
    for (let i = 0; i < old; i++) grain = Math.min(grain, this.span[i]);
    do {
      grain *= 2; groups = []; let held = 0;
      for (let i = 0; i < old; i++) {
        if (groups.length && held + this.span[i] <= grain) { groups[groups.length - 1][1] = i; held += this.span[i]; } else { groups.push([i, i]); held = this.span[i]; }
      }
    } while (groups.length > ROWS_MAX / 2);
    const rows: number[][] = [], span: number[] = [];
    for (const [p, q] of groups) {
      const row = new Array<number>(this.rows[q].length).fill(0); let w = 0;
      for (let i = p; i <= q; i++) { for (let k = 1; k < row.length; k++) row[k] += this.rows[i][k] * this.span[i]; w += this.span[i]; }
      for (let k = 1; k < row.length; k++) row[k] /= w;
      row[0] = this.rows[q][0]; rows.push(row); span.push(w);
    }
    this.rows = rows.concat(this.rows.slice(old)); this.span = span.concat(this.span.slice(old));
  }
  since(tick: number): number[][] {
    let lo = 0, hi = this.rows.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.rows[m][0] <= tick) lo = m + 1; else hi = m; }
    return this.rows.slice(lo).map(r => r.slice());
  }
  serialize(): unknown {
    const w = STAT_KEYS.length + 1, data = new Float64Array(this.rows.length * w);
    this.rows.forEach((r, i) => data.set(r, i * w));
    return { keys: STAT_KEYS.slice(), data, span: Int32Array.from(this.span) };
  }
  static restore(o: unknown): History {
    const d = o as { keys: string[]; data: Float64Array; span: Int32Array }, h = new History(), w = d.keys.length + 1;
    // Columns are matched by name, so history written by an earlier version keeps what it measured.
    const col = STAT_KEYS.map(k => d.keys.indexOf(k));
    for (let i = 0; i < d.span.length; i++) h.rows.push([d.data[i * w], ...col.map(c => (c < 0 ? 0 : d.data[i * w + 1 + c]))]);
    h.span = [...d.span];
    return h;
  }
}
