/**
 * Detectors. Each asks one operational question of recorded behaviour, compares the answer with what
 * would be expected if the regularity did not exist (a null built from the same individuals' own
 * opportunities), and reports the numbers either way. Absence is an ordinary result.
 *
 * `met` requires both an effect large enough to matter and a deviation from the null too large to be luck
 * (|z| > 3, or beaten by at most 2% of shuffles). Thresholds are fixed here and never adapt to the world.
 */
import { ACT, ACT_COUNT, EV, type ISim, type PracticeStep } from '../engine/types.ts';
import { ticksPerYear } from '../engine/config.ts';
import { MATURITY_YEARS } from '../engine/mind/body.ts';
import type { Rng } from '../engine/core/rng.ts';
import type { Communities } from './communities.ts';
import { preferred, type Describe } from './describe.ts';
import type { Field } from './field.ts';
import type { Pedigree } from './pedigree.ts';
import type { PatternView } from '../host/protocol.ts';
import { dirKey, keyHi, keyLo, moments, pct, poissonBinomialZ, r2, shuffle, type Ring, type Window2 } from './util.ts';

/** transfers: tick, kind, a, b, mat, qty, mat2, qty2, community a, community b · blows: tick, a, b, cell, community a, community b · reads: tick, reader, cell, concept read, concept meant
 * · choices, one per gift: tick, giver, receiver, how many were in reach, had the receiver given to the giver before, share of those in reach who had, is the receiver a relative, share in reach who are */
export const TR = { t: 0, k: 1, a: 2, b: 3, m: 4, q: 5, m2: 6, q2: 7, ca: 8, cb: 9 } as const;
export const BL = { t: 0, a: 1, b: 2, c: 3, ca: 4, cb: 5 } as const;
export const RD = { t: 0, a: 1, c: 2, read: 3, meant: 4 } as const;
export const CH = { t: 0, a: 1, b: 2, n: 3, back: 4, backShare: 5, kin: 6, kinShare: 7 } as const;
export const TR_W = 10, BL_W = 6, RD_W = 5, CH_W = 8;

export interface PracticeRecord { parent: number; inventor: number; tick: number; generation: number; steps: PracticeStep[] }
export interface Evidence {
  sim: ISim; rng: Rng;
  /** ticks of behaviour judged at once: a year, unless a year is too short to hold enough */ window: number; say: Describe; communities: Communities; pedigree: Pedigree; field: Field;
  transfers: Ring; blows: Ring; reads: Ring; choices: Ring;
  /** (heeder, heeded) → separate occasions */ heeds: Window2;
  /** (someone lately heard, draw) → the same occasions had any signal lately heard been as likely to be followed */ lots: Window2; draws: number;
  practices: Map<number, PracticeRecord>;
  /** act counts per individual in the last two complete periods */ mix: [Map<number, Float32Array>, Map<number, Float32Array>];
  /** strain → distinct individuals infected in each half window */ infections: Window2;
  /** tick, population, births so far, deaths so far, over the window */ census: number[][];
  /** tick, population, over all of recorded history */ numbers: number[][];
}
/** judged=false: too little happened to say either way */
export interface Finding { met: boolean; strength: number; evidence: string; judged?: boolean }
interface Detector { key: string; title: string; test(x: Evidence): Finding }

const few = (what: string, have: number, need: number): Finding => ({ met: false, judged: false, strength: 0, evidence: `Not enough to judge: ${need} ${what} needed, ${have} recorded.` });
const strength = (x: number): number => r2(Math.max(0, Math.min(1, x)));
const z1 = (z: number): string => `z = ${z.toFixed(1)}`;

/**
 * Do gifts go to individuals with some property more often than picking a receiver at random from those
 * within reach at that very moment would produce? Who was near over a longer time will not do as the null:
 * company comes and goes, and two who are together now both give and receive now.
 */
function directed(x: Evidence, hit: number, share: number): { pairs: number; n: number; seen: number; expected: number; z: number } {
  const c = x.choices, pairs = new Set<number>(), by = new Map<number, { d: number; n: number }>();
  let n = 0, seen = 0, mean = 0, variance = 0;
  for (let i = c.since(x.sim.tick - x.window); i < c.size; i++) {
    if (c.at(i, CH.n) < 2) continue;
    const a = c.at(i, CH.a), h = c.at(i, hit), p = c.at(i, share);
    n++; seen += h; mean += p; variance += p * (1 - p);
    pairs.add(dirKey(a, c.at(i, CH.b)));
    const g = by.get(a);
    if (g) { g.d += h - p; g.n++; } else by.set(a, { d: h - p, n: 1 });
  }
  // One devoted giver is not a habit of the population: scatter between givers counts as uncertainty too.
  let scatter = 0;
  for (const g of by.values()) scatter += (g.d - (g.n * (seen - mean)) / n) ** 2;
  return { pairs: pairs.size, n, seen, expected: mean, z: poissonBinomialZ(seen, mean, Math.max(variance, scatter)) };
}

/** Agreement on preferred forms over shared concepts, or −1 when too few are shared. */
export function agreement(a: Map<number, number>, b: Map<number, number>, need = 3): number {
  const [s, l] = a.size < b.size ? [a, b] : [b, a];
  let n = 0, same = 0;
  for (const [c, f] of s) { const g = l.get(c); if (g !== undefined) { n++; if (g === f) same++; } }
  return n >= need ? same / n : -1;
}

const PRODUCTIVE = [ACT.GATHER, ACT.TAKE, ACT.PUT, ACT.AFFIX, ACT.COMBINE, ACT.GIVE, ACT.SEIZE, ACT.STRIKE, ACT.SIGNAL, ACT.INSCRIBE, ACT.SWAP, ACT.IGNITE];
/** Shares of acts other than bodily upkeep and walking, or null if too few were made. */
function productive(v: Float32Array | undefined, need = 15): number[] | null {
  if (!v || v.length < ACT_COUNT) return null;
  let s = 0;
  for (const a of PRODUCTIVE) s += v[a];
  return s >= need ? PRODUCTIVE.map(a => v[a] / s) : null;
}
const variation = (p: number[], q: number[]): number => { let d = 0; for (let i = 0; i < p.length; i++) d += Math.abs(p[i] - q[i]); return d / 2; };

const sameSteps = (a: PracticeStep[], b: PracticeStep[]): boolean => a.length === b.length && a.every((s, i) => s.act === b[i].act && s.mat === b[i].mat);
/** Chain of predecessors of a practice in which each step actually changed the sequence. */
export function ancestry(practices: Map<number, PracticeRecord>, id: number): PracticeRecord[] {
  const out: PracticeRecord[] = [], seen = new Set<number>();
  for (let p = practices.get(id), k = id; p && !seen.has(k); k = p.parent, p = practices.get(k)) {
    seen.add(k);
    if (!out.length || !sameSteps(out[out.length - 1].steps, p.steps)) out.push(p);
    else out[out.length - 1] = p; // an unchanged copy: credit the earlier originator
  }
  return out;
}

export const DETECTORS: Detector[] = [
  {
    key: 'relay', title: 'A material is accepted in exchange and passed on in exchange',
    test(x) {
      const tr = x.transfers, legs: { x: number; t: number; got: number; gave: number }[] = [];
      let swaps = 0;
      for (let i = tr.since(x.sim.tick - 2 * x.window); i < tr.size; i++) if (tr.at(i, TR.k) === EV.SWAP) {
        const a = tr.at(i, TR.a), b = tr.at(i, TR.b), t = tr.at(i, TR.t), m = tr.at(i, TR.m), n = tr.at(i, TR.m2);
        legs.push({ x: a, t, got: n, gave: m }, { x: b, t, got: m, gave: n }); swaps++;
      }
      if (swaps < 40) return few(`exchanges in the last ${2 * x.window} ticks`, swaps, 40);
      const by = new Map<number, { got: number; gave: number }[]>();
      for (const l of legs) { const v = by.get(l.x); if (v) v.push(l); else by.set(l.x, [l]); }
      const lists = [...by.values()];
      /** per material: receipts later given onward in exchange for something other than what was first paid */
      const count = (perm: boolean): Map<number, number> => {
        const r = new Map<number, number>();
        // Null: what is handed over does not depend on who hands it over or on what they received before.
        const flat = perm ? shuffle(lists.flatMap(v => v.map(l => l.gave)), () => x.rng.next()) : null;
        let o = 0;
        for (const v of lists) {
          const stock = new Map<number, number[]>();
          for (const l of v) {
            const gave = flat ? flat[o++] : l.gave, s = stock.get(gave);
            const k = s ? s.findIndex(paid => paid !== l.got) : -1;
            if (s && k >= 0) { s.splice(k, 1); r.set(gave, (r.get(gave) ?? 0) + 1); }
            const g = stock.get(l.got); if (g) g.push(gave); else stock.set(l.got, [gave]);
          }
        }
        return r;
      };
      const seen = count(false), receipts = new Map<number, number>(), relayers = new Map<number, Set<number>>(), goods = new Map<number, Set<number>>();
      for (const l of legs) {
        receipts.set(l.got, (receipts.get(l.got) ?? 0) + 1);
        const s = relayers.get(l.got) ?? new Set(); s.add(l.x); relayers.set(l.got, s);
        const g = goods.get(l.gave) ?? new Set(); g.add(l.got); goods.set(l.gave, g);
      }
      const nulls = Array.from({ length: 60 }, () => count(true));
      let best = { m: -1, z: -Infinity, share: 0, n: 0, exp: 0 };
      for (const [m, n] of receipts) {
        if (n < 15 || (relayers.get(m)?.size ?? 0) < 5 || (goods.get(m)?.size ?? 0) < 2) continue;
        const { mean, sd } = moments(nulls.map(v => v.get(m) ?? 0)), s = seen.get(m) ?? 0, z = (s - mean) / Math.max(sd, 0.5);
        if (z > best.z) best = { m, z, share: s / n, n, exp: mean / n };
      }
      if (best.m < 0) return { met: false, strength: 0, evidence: `${swaps} exchanges in the last ${2 * x.window} ticks; no material was received 15 times by at least 5 individuals and given for at least 2 others.` };
      return {
        met: best.z > 3 && best.share >= 0.4, strength: strength(best.share),
        evidence: `${x.say.mat(best.m)}: ${pct(best.share)} of ${best.n} receipts in exchange were later given onward for something else, ${pct(best.exp)} expected if what is given were shuffled (${z1(best.z)}); ${swaps} exchanges in the last ${2 * x.window} ticks.`,
      };
    },
  },
  {
    key: 'reciprocity', title: 'Giving goes preferentially to those who gave before',
    test(x) {
      const d = directed(x, CH.back, CH.backShare);
      if (d.pairs < 20) return few(`giver–receiver pairs with others in reach in the last ${x.window} ticks`, d.pairs, 20);
      return {
        met: d.z > 3 && (d.seen - d.expected) / d.n >= 0.1, strength: strength((d.seen - d.expected) / d.n),
        evidence: `${d.seen} of ${d.n} gifts made with others also in reach went to someone who had given to the giver before; ${r2(d.expected)} expected if the receiver were picked at random from those in reach (${z1(d.z)}, ${d.pairs} giver–receiver pairs).`,
      };
    },
  },
  {
    key: 'kin', title: 'Giving goes preferentially to relatives',
    test(x) {
      const d = directed(x, CH.kin, CH.kinShare);
      if (d.pairs < 20) return few(`giver–receiver pairs with others in reach in the last ${x.window} ticks`, d.pairs, 20);
      return {
        met: d.z > 3 && (d.seen - d.expected) / d.n >= 0.1, strength: strength((d.seen - d.expected) / d.n),
        evidence: `${d.seen} of ${d.n} gifts made with others also in reach went to a relative by ⅛ or more; ${r2(d.expected)} expected if the receiver were picked at random from those in reach (${z1(d.z)}, ${d.pairs} giver–receiver pairs).`,
      };
    },
  },
  {
    key: 'specialisation', title: 'Members of a community keep to different activities',
    test(x) {
      let obs = 0, self = 0, other = 0, n = 0, most = 0;
      const groups: { d: number[][] }[] = [];
      for (const c of x.communities.list.slice(0, 12)) {
        const p: number[][] = [], q: number[][] = [];
        for (const id of c.members) {
          const e = x.sim.byId.get(id);
          // Age changes what a body can do; only full-grown individuals are compared.
          if (!e || x.sim.tick - e.born < MATURITY_YEARS * ticksPerYear(x.sim.cfg) + x.window) continue;
          const a = productive(x.mix[0].get(id)), b = productive(x.mix[1].get(id));
          if (a && b && p.length < 40) { p.push(a); q.push(b); }
        }
        most = Math.max(most, p.length);
        if (p.length < 5) continue;
        const d = p.map(a => q.map(b => variation(a, b)));
        groups.push({ d });
        for (let i = 0; i < d.length; i++) { obs += d[i][i]; self += d[i][i]; for (let j = 0; j < d.length; j++) if (j !== i) other += d[i][j] / (d.length - 1); n++; }
      }
      if (n < 5) return few('adults of one community with enough varied activity in two successive periods', most, 5);
      const nulls = Array.from({ length: 200 }, () => {
        let s = 0;
        for (const g of groups) { const perm = shuffle(g.d.map((_, i) => i), () => x.rng.next()); for (let i = 0; i < perm.length; i++) s += g.d[i][perm[i]]; }
        return s;
      });
      const { mean, sd } = moments(nulls), z = (mean - obs) / Math.max(sd, 1e-6), s = self / n, o = other / n;
      return {
        met: z > 3 && o >= 0.15 && s <= 0.7 * o, strength: strength(o > 0 ? 1 - s / o : 0),
        evidence: `Between two successive periods ${n} adults shifted ${pct(s)} of their activity from their own earlier mix, but differed by ${pct(o)} from other members' (${z1(z)} against shuffled identities).`,
      };
    },
  },
  {
    key: 'influence', title: 'Signals of a few are acted on far more than those of others',
    test(x) {
      const heeded = new Map<number, number>();
      let n = 0;
      for (const [k, v] of x.heeds.merged()) { heeded.set(keyLo(k), (heeded.get(keyLo(k)) ?? 0) + v); n += v; }
      if (n < 50) return few('occasions on which someone acted on a signal or mark', n, 50);
      const nulls = Array.from({ length: x.draws }, () => new Map<number, number>()), ids = new Set(heeded.keys());
      for (const [k, v] of x.lots.merged()) { nulls[keyLo(k)].set(keyHi(k), v); ids.add(keyHi(k)); }
      const top = (m: Map<number, number>): number => { const v = [...m.values()].sort((a, b) => b - a); return ((v[0] ?? 0) + (v[1] ?? 0) + (v[2] ?? 0)) / n; };
      const share = top(heeded);
      const { mean, sd } = moments(nulls.map(top)), z = (share - mean) / Math.max(sd, 0.005);
      return {
        met: z > 3 && share >= 0.3 && share >= 1.5 * mean && ids.size >= 10, strength: strength(share),
        evidence: `Three individuals account for ${pct(share)} of the ${n} occasions on which someone acted on a signal or mark, among ${ids.size} who were heard or read; ${pct(mean)} expected if any signal lately heard were as likely to be followed (${z1(z)}).`,
      };
    },
  },
  {
    key: 'possession', title: 'Matter laid down by others is taken less often than one\u2019s own',
    test(x) {
      const [on, ot, xn, xt] = x.field.piles;
      if (on < 40 || xn < 40) return few('decisions made standing on useful piles (own and others\u2019, the smaller)', Math.round(Math.min(on, xn)), 40);
      const po = ot / on, px = xt / xn, p = (ot + xt) / (on + xn), se = Math.sqrt(p * (1 - p) * (1 / on + 1 / xn)), z = se > 0 ? (po - px) / se : 0;
      // Below this a z score means nothing: two or three chance takings would look like a rule.
      if (p * Math.min(on, xn) < 5) return few('takings to be expected at own and at others\u2019 piles alike', Math.floor(p * Math.min(on, xn)), 5);
      return {
        met: z > 3 && px <= 0.6 * po, strength: strength(po > 0 ? 1 - px / po : 0),
        evidence: `Deciding while standing on useful matter, individuals took from it in ${(po * 100).toFixed(1)}% of ${Math.round(on)} cases when they had laid the last of it down themselves and ${(px * 100).toFixed(1)}% of ${Math.round(xn)} when another had (${z1(z)}).`,
      };
    },
  },
  {
    key: 'coalition', title: 'Several of one community strike the same outsider together',
    test(x) {
      const b = x.blows, label = new Map<number, number>(), byVictim = new Map<number, { t: number; a: number }[]>();
      let blows = 0;
      for (let i = b.since(x.sim.tick - x.window); i < b.size; i++) {
        const a = b.at(i, BL.a), v = b.at(i, BL.b);
        if (!label.has(a)) label.set(a, b.at(i, BL.ca));
        if (!label.has(v)) label.set(v, b.at(i, BL.cb));
        const l = byVictim.get(v), s = { t: b.at(i, BL.t), a };
        if (l) l.push(s); else byVictim.set(v, [s]);
        blows++;
      }
      if (blows < 20) return few(`strikes in the last ${x.window} ticks`, blows, 20);
      const episodes: { v: number; by: number[] }[] = [];
      for (const [v, l] of byVictim) {
        let start = -Infinity, by = new Set<number>();
        const close = (): void => { if (by.size >= 2) episodes.push({ v, by: [...by] }); };
        for (const s of l) { if (s.t - start > 40) { close(); start = s.t; by = new Set(); } by.add(s.a); }
        close();
      }
      const joint = (of: (id: number) => number): number => {
        let n = 0;
        for (const e of episodes) {
          const v = of(e.v), c = new Map<number, number>();
          if (v < 0) continue;
          for (const a of e.by) { const g = of(a); if (g >= 0 && g !== v) c.set(g, (c.get(g) ?? 0) + 1); }
          if ([...c.values()].some(k => k >= 2)) n++;
        }
        return n;
      };
      const seen = joint(id => label.get(id)!), ids = [...label.keys()];
      const nulls = Array.from({ length: 100 }, () => { const p = shuffle([...label.values()], () => x.rng.next()), m = new Map(ids.map((id, i) => [id, p[i]])); return joint(id => m.get(id)!); });
      const { mean, sd } = moments(nulls), z = (seen - mean) / Math.max(sd, 0.5);
      return {
        met: z > 3 && seen >= 3 && seen >= 0.1 * episodes.length, strength: strength(episodes.length ? seen / episodes.length : 0),
        evidence: `${blows} strikes in the last ${x.window} ticks; ${episodes.length} times two or more struck the same individual within 40 ticks, ${seen} of these by members of one community against a member of another (${r2(mean)} expected with shuffled membership, ${z1(z)}).`,
      };
    },
  },
  {
    key: 'territory', title: 'Neighbouring communities keep to separate ground',
    test(x) {
      const side = x.field.blockSide(), range = new Map<number, { x: number; y: number; w: number }[]>();
      for (const [k, w] of x.field.ranges.merged()) {
        const c = Math.floor(k / 65536), b = k % 65536;
        if (!x.communities.byId(c)) continue;
        const l = range.get(c) ?? []; l.push({ x: b % side, y: Math.floor(b / side), w }); range.set(c, l);
      }
      const shapes = [...range.values()].map(l => {
        let w = 0, cx = 0, cy = 0, r = 0;
        for (const p of l) { w += p.w; cx += p.x * p.w; cy += p.y * p.w; }
        cx /= w; cy /= w;
        for (const p of l) r += p.w * ((p.x - cx) ** 2 + (p.y - cy) ** 2);
        return { l, w, cx, cy, r: Math.sqrt(r / w) };
      }).filter(s => s.w >= 60);
      const pairs: [number, number][] = [];
      for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
        const a = shapes[i], b = shapes[j];
        if (Math.hypot(a.cx - b.cx, a.cy - b.cy) <= 2 * (a.r + b.r) + 1) pairs.push([i, j]);
      }
      if (!pairs.length) return { met: false, judged: false, strength: 0, evidence: 'Not enough to judge: no two communities live within reach of each other.' };
      const turn = (s: (typeof shapes)[number], th: number): Map<number, number> => {
        const m = new Map<number, number>(), c = Math.cos(th), n = Math.sin(th);
        for (const p of s.l) {
          const dx = p.x - s.cx, dy = p.y - s.cy, k = Math.round(s.cy + dx * n + dy * c) * 4096 + Math.round(s.cx + dx * c - dy * n);
          m.set(k, (m.get(k) ?? 0) + p.w / s.w);
        }
        return m;
      };
      const overlap = (ths: number[]): number => {
        const g = shapes.map((s, i) => turn(s, ths[i]));
        let o = 0;
        for (const [i, j] of pairs) for (const [k, v] of g[i]) o += Math.min(v, g[j].get(k) ?? 0);
        return o / pairs.length;
      };
      // Null: the same ranges about the same centres, each turned to an arbitrary bearing.
      const seen = overlap(shapes.map(() => 0)), nulls = Array.from({ length: 99 }, () => overlap(shapes.map(() => x.rng.next() * Math.PI * 2)));
      const { mean } = moments(nulls), p = (nulls.filter(v => v <= seen).length + 1) / 100;
      return {
        met: p <= 0.02 && seen <= 0.6 * mean && mean >= 0.05, strength: strength(mean > 0 ? 1 - seen / mean : 0),
        evidence: `${pairs.length} neighbouring ${pairs.length === 1 ? 'pair' : 'pairs'} of communities share ${pct(seen)} of their ground on average; ${pct(mean)} expected if ranges of the same shape were turned at random (p = ${p.toFixed(2)}).`,
      };
    },
  },
  {
    key: 'dialect', title: 'Words are shared more within communities than between them',
    test(x) {
      const pool: { c: number; w: Map<number, number> }[] = [];
      for (const c of x.communities.list) for (const id of shuffle(c.members.slice(), () => x.rng.next()).slice(0, 12)) {
        const e = x.sim.byId.get(id);
        if (e && pool.length < 72) pool.push({ c: c.id, w: preferred(e) });
      }
      const pairs: { i: number; j: number; v: number }[] = [];
      for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) { const v = agreement(pool[i].w, pool[j].w); if (v >= 0) pairs.push({ i, j, v }); }
      const gap = (lab: number[]): { d: number; w: number; b: number; nw: number; nb: number } => {
        let w = 0, nw = 0, b = 0, nb = 0;
        for (const p of pairs) if (lab[p.i] === lab[p.j]) { w += p.v; nw++; } else { b += p.v; nb++; }
        return { w: nw ? w / nw : 0, b: nb ? b / nb : 0, nw, nb, d: nw && nb ? w / nw - b / nb : 0 };
      };
      const lab = pool.map(p => p.c), s = gap(lab);
      if (Math.min(s.nw, s.nb) < 20) return few('comparable pairs of speakers (within and between communities, the smaller)', Math.min(s.nw, s.nb), 20);
      const { mean, sd } = moments(Array.from({ length: 100 }, () => gap(shuffle(lab.slice(), () => x.rng.next())).d)), z = (s.d - mean) / Math.max(sd, 1e-4);
      return {
        met: z > 3 && s.d >= 0.1, strength: strength(s.d),
        evidence: `Two members of one community prefer the same form for ${pct(s.w)} of the concepts both can name, two of different communities for ${pct(s.b)} (${z1(z)} against shuffled membership, ${pairs.length} pairs).`,
      };
    },
  },
  {
    key: 'cumulative', title: 'Techniques in use were built up by successive originators',
    test(x) {
      const holders = new Map<number, number>(), makers = new Map<number, number>();
      for (const e of x.sim.entities) {
        for (const p of e.practices) holders.set(p.id, (holders.get(p.id) ?? 0) + 1);
        for (const m of new Set(e.recipes.map(r => r.out))) if (m >= 0) makers.set(m, (makers.get(m) ?? 0) + 1);
      }
      let best = { n: 0, span: 0, steps: 0, text: '' };
      const consider = (chain: { by: number; gen: number }[], text: () => string): void => {
        const n = new Set(chain.map(c => c.by).filter(b => b >= 0)).size;
        const span = chain.length ? chain[0].gen - chain[chain.length - 1].gen : 0;
        if (n > best.n || (n === best.n && span > best.span)) best = { n, span, steps: chain.length, text: text() };
      };
      for (const [id, h] of holders) if (h >= 3) consider(ancestry(x.practices, id).map(p => ({ by: p.inventor, gen: p.generation })), () => `practice ${id}, held by ${h}`);
      const mats = x.sim.world.materials;
      for (const [id, h] of makers) if (h >= 3) {
        const chain: { by: number; gen: number }[] = [];
        for (let m = mats[id]; m?.parents && chain.length < 64; m = mats[m.parents[0]].depth >= mats[m.parents[1]].depth ? mats[m.parents[0]] : mats[m.parents[1]]) if (m.firstMadeBy >= 0) chain.push({ by: m.firstMadeBy, gen: x.pedigree.generation(m.firstMadeBy) });
        consider(chain, () => `${x.say.mat(id)}, makeable by ${h}`);
      }
      if (!best.n) return { met: false, strength: 0, evidence: 'No practice or recipe is held by 3 or more living individuals.' };
      return {
        // Three originators two generations apart: more than one individual could have done alone.
        met: best.n >= 3 && best.span >= 2, strength: strength(best.n / 10),
        evidence: `Longest line among techniques held by 3 or more: ${best.text}, ${best.steps} ${best.steps === 1 ? 'stage' : 'stages'} by ${best.n} ${best.n === 1 ? 'originator' : 'originators'} spanning ${best.span} generations (needed: 3 originators, 2 generations).`,
      };
    },
  },
  {
    key: 'cultivation', title: 'Ground that was sown is returned to for gathering',
    test(x) {
      let centre = 0, n = 0, used = 0, sown = 0, laidCentre = 0, laidN = 0;
      for (const s of x.field.sites.values()) {
        if (s.sown) { sown++; centre += s.centre; n += s.centre + s.ring; if (s.centre) used++; }
        else { laidCentre += s.centre; laidN += s.centre + s.ring; }
      }
      if (n < 40) return few(`later looks at sowers\u2019 groups gathering on or beside ${sown} sown cells`, n, 40);
      // Nine cells, one of them sown: with no attachment to it, a ninth of the gathering falls there. But people lay matter down
      // where they gather anyway, so if places where it did not sprout draw them back too, that much is no effect of sowing.
      const p = Math.max(1 / 9, (laidCentre + 20 / 9) / (laidN + 20)), f = centre / n / p;
      let scatter = 0;
      for (const s of x.field.sites.values()) if (s.sown) scatter += (s.centre - (centre / n) * (s.centre + s.ring)) ** 2;
      const z = poissonBinomialZ(centre, n * p, Math.max(scatter, n * p * (1 - p)) + (n * n * p * (1 - p)) / (laidN + 20));
      return {
        met: z > 3 && f >= 1.8 && used >= 5, strength: strength(1 - 1 / Math.max(1, f)),
        evidence: `${centre} of ${n} later looks at the sower\u2019s group gathering in those neighbourhoods fell on the sown cell itself, ${r2(n * p)} expected from places where plant matter was laid down without sprouting (${z1(z)}); ${used} of ${sown} sown cells were gathered from again.`,
      };
    },
  },
  {
    key: 'marks', title: 'Marks are read as their authors meant them',
    test(x) {
      const m = { reads: 0, understood: 0, matched: 0, readers: new Set<number>() }, read = new Map<number, number>(), meant = new Map<number, number>(), once = new Set<string>();
      for (let i = x.reads.since(x.sim.tick - 2 * x.window); i < x.reads.size; i++) {
        const who = x.reads.at(i, RD.a), r = x.reads.at(i, RD.read), c = x.reads.at(i, RD.meant), k = `${who}@${x.reads.at(i, RD.c)}:${c}`;
        // Passing the same mark again is not a second test of understanding.
        if (once.has(k)) continue;
        once.add(k); m.reads++; m.readers.add(who); meant.set(c, (meant.get(c) ?? 0) + 1);
        if (r >= 0) { m.understood++; read.set(r, (read.get(r) ?? 0) + 1); if (r === c) m.matched++; }
      }
      if (m.reads < 20) return few('readings within two windows of another\u2019s mark whose author\u2019s meaning is known', m.reads, 20);
      let chance = 0;
      if (m.understood) for (const [c, v] of read) chance += (v / m.understood) * ((meant.get(c) ?? 0) / m.reads);
      const mean = m.understood * chance, z = poissonBinomialZ(m.matched, mean, Math.max(0.25, mean * (1 - chance)));
      return {
        met: z > 3 && m.matched / m.reads >= 0.25 && m.readers.size >= 5, strength: strength(m.matched / m.reads),
        evidence: `Of ${m.reads} readings by ${m.readers.size} individuals, ${m.understood} gave some meaning and ${m.matched} the author\u2019s own; ${r2(mean)} expected by chance (${z1(z)}).`,
      };
    },
  },
  {
    key: 'settlement', title: 'The same built places stay occupied from season to season',
    test(x) {
      const f = x.field, runs = [...f.streak.values()], long = runs.filter(n => n >= 4).length, most = runs.reduce((a, b) => Math.max(a, b), 0);
      if (!x.sim.world.structures.size) return { met: false, strength: 0, evidence: 'No structures stand.' };
      const ratio = f.nearArea > 0 ? f.nearShare / f.nearArea : 0;
      return {
        met: long >= 1 && ratio >= 2, strength: strength(f.nearShare),
        evidence: `${long} built ${long === 1 ? 'patch has' : 'patches have'} held 3 or more individuals for at least 4 successive reviews of ${Math.round(x.window / 4)} ticks (longest run ${most}); ${pct(f.nearShare)} of time is spent beside structures, which cover ${pct(f.nearArea)} of the ground used.`,
      };
    },
  },
  {
    key: 'lineage', title: 'One founder\u2019s line makes up more of the living than drift explains',
    test(x) {
      const es = x.sim.entities, n = es.length;
      if (n < 20) return few('living individuals', n, 20);
      const c = new Map<number, number>();
      let gen = 0;
      for (const e of es) { const r = x.pedigree.lineage(e.id); c.set(r, (c.get(r) ?? 0) + 1); gen += e.generation; }
      let root = -1, k = 0;
      for (const [r, v] of c) if (v > k) { root = r; k = v; }
      const G = Math.min(80, Math.round(gen / n)), F = Math.max(2, x.sim.cfg.founders);
      if (G < 2) return few('generations on average', G, 2);
      // Null: every place in a generation is filled by a random carrier of the one before, through the numbers this
      // population really had. Half are taken as breeding, since the young and the old are not; bottlenecks count fully.
      const t0 = x.numbers[0][0], step = Math.max(1, (x.sim.tick - t0) / G), inv = new Float64Array(G), count = new Float64Array(G);
      for (const [t, p] of x.numbers) if (p > 0) { const g = Math.min(G - 1, Math.floor((t - t0) / step)); inv[g] += 1 / p; count[g]++; }
      const breeding = Array.from(inv, (v, g) => Math.max(2, Math.min(150, Math.round((count[g] ? count[g] / v : n) / 2))));
      const nulls = Array.from({ length: 60 }, () => {
        let v = Array.from({ length: F }, (_, i) => i);
        for (const size of breeding) { const p = v; v = Array.from({ length: size }, () => p[x.rng.int(p.length)]); }
        const t = new Map<number, number>(); let top = 0;
        for (const l of v) { const q = (t.get(l) ?? 0) + 1; t.set(l, q); if (q > top) top = q; }
        return top / v.length;
      });
      const { mean } = moments(nulls), share = k / n, p = (nulls.filter(v => v >= share).length + 1) / 61;
      return {
        met: p <= 0.02 && share >= 0.25, strength: strength(share),
        evidence: `${pct(share)} of the living descend from #${root} through their carriers; ${pct(mean)} expected for the largest line after ${G} generations of chance alone in a population of these sizes (p = ${p.toFixed(2)}). ${c.size} founding lines remain.`,
      };
    },
  },
  {
    key: 'epidemic', title: 'An infection is passing through the population',
    test(x) {
      const n = x.sim.entities.length;
      if (!n) return few('living individuals', 0, 10);
      const now = new Map<number, number>(), fresh = new Map<number, number>();
      for (const e of x.sim.entities) if (e.strain >= 0 && e.strainLoad > 0) now.set(e.strain, (now.get(e.strain) ?? 0) + 1);
      for (const k of x.infections.merged().keys()) fresh.set(keyHi(k), (fresh.get(keyHi(k)) ?? 0) + 1);
      let s = -1, k = 0;
      for (const [a, v] of now) if (v > k) { s = a; k = v; }
      if (s < 0) return { met: false, strength: 0, evidence: 'No living individual carries an infection.' };
      const f = fresh.get(s) ?? 0;
      return {
        met: k >= 5 && k / n >= 0.1 && f >= 10, strength: strength(k / n),
        evidence: `Strain ${s} is carried by ${k} of ${n} (${pct(k / n)}); ${f} individuals caught it in the last ${x.window} ticks (needed: 10% carrying, 10 new).`,
      };
    },
  },
  { key: 'boom', title: 'Population grew faster than chance variation in births and deaths', test: x => demography(x, 1) },
  { key: 'collapse', title: 'Population fell faster than chance variation in births and deaths', test: x => demography(x, -1) },
];

function demography(x: Evidence, sign: 1 | -1): Finding {
  const h = x.census;
  if (h.length < 2 || h[h.length - 1][0] - h[0][0] < x.window * 0.75) return few('ticks of census', h.length ? h[h.length - 1][0] - h[0][0] : 0, x.window * 0.75);
  const a = h[0], b = h[h.length - 1], births = b[2] - a[2], deaths = b[3] - a[3], change = a[1] ? (b[1] - a[1]) / a[1] : 0;
  const z = births + deaths ? (births - deaths) / Math.sqrt(births + deaths) : 0;
  return {
    met: sign * z > 3 && sign * change >= 0.3, strength: strength(sign * change),
    evidence: `From ${a[1]} to ${b[1]} (${change >= 0 ? '+' : ''}${pct(change)}) over ${b[0] - a[0]} ticks, with ${births} births and ${deaths} deaths (${z1(z)} against equal rates).`,
  };
}

/** Runs every detector and keeps the record of when each answer last changed. */
export class Patterns {
  views: PatternView[] = [];
  private misses = new Map<string, number>();

  /** Runs the i-th detector. Returns false when there is none. */
  evaluate(i: number, x: Evidence, note: (kind: string, text: string) => void): boolean {
    const d = DETECTORS[i], tick = x.sim.tick;
    if (!d) return false;
    const f = d.test(x), at = this.views.findIndex(v => v.key === d.key), old = this.views[at], what = d.title.charAt(0).toLowerCase() + d.title.slice(1);
    let present = f.met, evidence = f.evidence;
    // One failed test does not end a pattern that was established; two in a row do, and so does having nothing left to test.
    if (old?.present && !f.met && f.judged !== false) {
      const m = (this.misses.get(d.key) ?? 0) + 1;
      this.misses.set(d.key, m);
      if (m < 2) { present = true; evidence += ' Below threshold at this measurement; kept until a second confirms it.'; }
    }
    if (f.met || !present) this.misses.delete(d.key);
    if (present && !old?.present) note('pattern', `Measured from now on: ${what}. ${f.evidence}`);
    if (!present && old?.present) note('pattern', `No longer measured: ${what}. ${f.evidence}`);
    const view = { key: d.key, title: d.title, present, strength: f.strength, evidence, since: old && old.present === present ? old.since : tick };
    if (at >= 0) this.views[at] = view; else this.views.push(view);
    return true;
  }
  serialize(): unknown { return { views: this.views.map(v => ({ ...v })), misses: [...this.misses].map(([key, n]) => ({ key, n })) }; }
  static restore(o: unknown): Patterns {
    const d = o as { views: PatternView[]; misses: { key: string; n: number }[] }, p = new Patterns();
    p.views = d.views.map(v => ({ ...v })); p.misses = new Map(d.misses.map(m => [m.key, m.n]));
    return p;
  }
}

/** Mean relatedness, or dialect agreement, over at most `max` random pairs of a list. */
export function overPairs<T>(items: T[], max: number, rng: Rng, f: (a: T, b: T) => number): { mean: number; n: number } {
  let s = 0, n = 0;
  const total = (items.length * (items.length - 1)) / 2;
  const take = (a: T, b: T): void => { const v = f(a, b); if (v >= 0) { s += v; n++; } };
  if (total <= max) { for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) take(items[i], items[j]); }
  else for (let t = 0; t < max; t++) { const i = rng.int(items.length); let j = rng.int(items.length - 1); if (j >= i) j++; take(items[i], items[j]); }
  return { mean: n ? s / n : 0, n };
}
