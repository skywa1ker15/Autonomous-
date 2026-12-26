/**
 * Communities: clusters in the graph of mutual ties. An edge needs both sides: geometric mean of each
 * one's positive valence × familiarity, plus a small term for time spent in the same place.
 * Partition by Louvain (order from the observer's own seeded stream). A cluster counts only if it has
 * ≥ 3 members, at least as many ties as members (so it closes on itself rather than being a chain of
 * acquaintance) and more tie weight inside than leading out — modularity maximisation alone would "find"
 * groups in pure noise.
 */
import type { ISim } from '../engine/types.ts';
import { Rng } from '../engine/core/rng.ts';
import { keyHi, keyLo, shuffle } from './util.ts';

export const MIN_SIZE = 3;
const COPRESENCE_WEIGHT = 0.15;
const MIN_EDGE = 0.02;
/** Share of combined membership that must persist for a cluster to be the same community as before. */
const SAME = 0.25;
/** Samples an unmatched community is remembered before it is declared gone. */
const GHOST_SAMPLES = 2;
const HISTORY_MAX = 400;

export interface Community {
  id: number; founded: number; members: number[];
  /** Consecutive samples seen; announced at the second so that one-sample flickers leave no record. */
  seen: number; missing: number; origin: number; lastSeen: number;
  x: number; y: number; radius: number;
  history: { tick: number; size: number }[];
}
export interface TieGraph { ids: number[]; nbr: number[][]; wt: number[][] }
export type Note = (kind: string, text: string, actors: number[], cell: number) => void;

export function tieGraph(sim: ISim, copresence: Map<number, number>, samples: number): TieGraph {
  const es = sim.entities, ids = es.map(e => e.id), index = new Map<number, number>();
  for (let i = 0; i < ids.length; i++) index.set(ids[i], i);
  const nbr: number[][] = ids.map(() => []), wt: number[][] = ids.map(() => []);
  const link = (i: number, j: number, w: number): void => { nbr[i].push(j); wt[i].push(w); nbr[j].push(i); wt[j].push(w); };
  const strength = (v: number, f: number): number => (v > 0 && f > 0 ? v * Math.min(1, f) : 0);
  const together = samples > 0 ? COPRESENCE_WEIGHT / samples : 0;
  const met = new Set<number>();
  for (let i = 0; i < es.length; i++) {
    const a = es[i];
    for (const [other, r] of a.rel) {
      if (other <= a.id) continue;
      const j = index.get(other);
      if (j === undefined) continue;
      const back = es[j].rel.get(a.id);
      const k = a.id * 67108864 + other;
      if (r.valence < 0 && back && back.valence < 0) { met.add(k); continue; }
      const w = back ? Math.sqrt(strength(r.valence, r.familiarity) * strength(back.valence, back.familiarity)) : 0;
      if (w <= 0) continue;
      met.add(k);
      const total = w + Math.min(COPRESENCE_WEIGHT, (copresence.get(k) ?? 0) * together);
      if (total > MIN_EDGE) link(i, j, total);
    }
  }
  for (const [k, c] of copresence) {
    if (met.has(k)) continue;
    const i = index.get(keyHi(k)), j = index.get(keyLo(k));
    const w = Math.min(COPRESENCE_WEIGHT, c * together);
    if (i !== undefined && j !== undefined && i !== j && w > MIN_EDGE) link(i, j, w);
  }
  return { ids, nbr, wt };
}

/** One pass of local moving to convergence. Labels are mutated. */
function localMove(nbr: number[][], wt: number[][], self: number[], label: number[], rng: Rng): boolean {
  const n = nbr.length, deg = new Float64Array(n), tot = new Float64Array(n);
  let m2 = 0;
  for (let i = 0; i < n; i++) { let d = self[i]; for (const w of wt[i]) d += w; deg[i] = d; m2 += d; tot[label[i]] += d; }
  if (m2 <= 0) return false;
  const order = shuffle(Array.from({ length: n }, (_, i) => i), () => rng.next());
  const to = new Float64Array(n);
  let moved = false;
  for (let pass = 0, changed = true; changed && pass < 20; pass++) {
    changed = false;
    for (const i of order) {
      const from = label[i], seen: number[] = [];
      for (let k = 0; k < nbr[i].length; k++) {
        const l = label[nbr[i][k]];
        if (to[l] === 0) seen.push(l);
        to[l] += wt[i][k];
      }
      tot[from] -= deg[i];
      let best = from, gain = to[from] - (tot[from] * deg[i]) / m2;
      for (const l of seen) {
        const g = to[l] - (tot[l] * deg[i]) / m2;
        if (g > gain + 1e-12) { gain = g; best = l; }
      }
      tot[best] += deg[i];
      for (const l of seen) to[l] = 0;
      if (best !== from) { label[i] = best; changed = moved = true; }
    }
  }
  return moved;
}

/** Louvain from a given starting partition. Returns compact labels. */
function louvain(g: TieGraph, start: number[], rng: Rng): number[] {
  let nbr = g.nbr, wt = g.wt, self = g.ids.map(() => 0), label = start.slice();
  let node = g.ids.map((_, i) => i); // original → current super-node
  for (let level = 0; level < 12; level++) {
    const moved = localMove(nbr, wt, self, label, rng);
    const compact = new Map<number, number>();
    for (const l of label) if (!compact.has(l)) compact.set(l, compact.size);
    const c = label.map(l => compact.get(l)!);
    node = node.map(i => c[i]);
    if (compact.size === nbr.length || (!moved && level > 0)) break;
    const n = compact.size, maps = Array.from({ length: n }, () => new Map<number, number>()), nself = new Array<number>(n).fill(0);
    for (let i = 0; i < nbr.length; i++) {
      nself[c[i]] += self[i];
      for (let k = 0; k < nbr[i].length; k++) {
        const j = c[nbr[i][k]];
        if (j === c[i]) nself[j] += wt[i][k];
        else maps[c[i]].set(j, (maps[c[i]].get(j) ?? 0) + wt[i][k]);
      }
    }
    nbr = maps.map(m => [...m.keys()]); wt = maps.map(m => [...m.values()]); self = nself;
    label = Array.from({ length: n }, (_, i) => i);
  }
  return node;
}

export function modularity(g: TieGraph, label: number[]): number {
  const inside = new Map<number, number>(), tot = new Map<number, number>();
  let m2 = 0;
  for (let i = 0; i < g.ids.length; i++) for (let k = 0; k < g.nbr[i].length; k++) {
    const w = g.wt[i][k]; m2 += w;
    tot.set(label[i], (tot.get(label[i]) ?? 0) + w);
    if (label[i] === label[g.nbr[i][k]]) inside.set(label[i], (inside.get(label[i]) ?? 0) + w);
  }
  if (m2 <= 0) return 0;
  let q = 0;
  for (const [l, t] of tot) q += (inside.get(l) ?? 0) / m2 - (t / m2) * (t / m2);
  return q;
}

/** Clusters (as node index lists) with ≥ MIN_SIZE members and more weight inside than out. */
export function partition(g: TieGraph, previous: Map<number, number>, rng: Rng): { groups: number[][]; q: number } {
  const n = g.ids.length;
  if (!n) return { groups: [], q: 0 };
  const alone = g.ids.map((_, i) => i);
  let label = louvain(g, alone, rng), q = modularity(g, label);
  // Continuing from the last partition gives steadier labels; it is used only when it is (nearly) as good.
  if (previous.size) {
    const first = new Map<number, number>();
    const start = g.ids.map((id, i) => {
      const c = previous.get(id);
      if (c === undefined) return i;
      if (!first.has(c)) first.set(c, i);
      return first.get(c)!;
    });
    const l2 = louvain(g, start, rng), q2 = modularity(g, l2);
    if (q2 >= q - 0.005) { label = l2; q = q2; }
  }
  const by = new Map<number, number[]>();
  label.forEach((l, i) => { const m = by.get(l); if (m) m.push(i); else by.set(l, [i]); });
  const groups: number[][] = [];
  for (const m of by.values()) {
    if (m.length < MIN_SIZE) continue;
    let inn = 0, out = 0, ties = 0;
    for (const i of m) for (let k = 0; k < g.nbr[i].length; k++) { if (label[g.nbr[i][k]] === label[i]) { inn += g.wt[i][k]; ties++; } else out += g.wt[i][k]; }
    // Each inside tie is seen from both ends.
    if (inn / 2 > out && ties / 2 >= m.length) groups.push(m);
  }
  return { groups, q };
}

export class Communities {
  /** Current communities, largest first. */
  list: Community[] = [];
  private ghosts: Community[] = [];
  /** member id → community id */
  of = new Map<number, number>();
  q = 0;
  private nextId = 1;
  tick = -1;

  byId(id: number): Community | undefined { return this.list.find(c => c.id === id); }

  update(sim: ISim, g: TieGraph, seed: number, note: Note): void {
    const tick = sim.tick, size = sim.world.size;
    const { groups, q } = partition(g, this.of, new Rng(seed, 0xc0 ^ tick));
    this.q = q;
    const fresh = groups.map(m => m.map(i => g.ids[i]).sort((a, b) => a - b));
    const inNew = new Map<number, number>();
    fresh.forEach((m, k) => { for (const id of m) inNew.set(id, k); });

    const old = [...this.list, ...this.ghosts], overlap: { o: number; k: number; n: number; j: number }[] = [];
    const living = old.map(c => c.members.filter(id => sim.byId.has(id)));
    living.forEach((m, o) => {
      const count = new Map<number, number>();
      for (const id of m) { const k = inNew.get(id); if (k !== undefined) count.set(k, (count.get(k) ?? 0) + 1); }
      for (const [k, n] of count) overlap.push({ o, k, n, j: n / (m.length + fresh[k].length - n) });
    });
    overlap.sort((a, b) => b.j - a.j || old[a.o].id - old[b.o].id || a.k - b.k);
    const kept = new Map<number, number>(), taken = new Set<number>();
    for (const x of overlap) if (x.j >= SAME && !taken.has(x.o) && !kept.has(x.k)) { kept.set(x.k, x.o); taken.add(x.o); }

    const next: Community[] = [];
    fresh.forEach((members, k) => {
      let sx = 0, sy = 0, r = 0;
      const cells = members.map(id => sim.byId.get(id)!.cell);
      for (const c of cells) { sx += c % size; sy += Math.floor(c / size); }
      const x = sx / cells.length, y = sy / cells.length;
      for (const c of cells) r += (c % size - x) ** 2 + (Math.floor(c / size) - y) ** 2;
      const here = { members, x, y, radius: Math.sqrt(r / cells.length), missing: 0, lastSeen: tick };
      const o = kept.get(k);
      if (o !== undefined) {
        const c = old[o];
        next.push({ ...c, ...here, seen: c.seen + 1, history: thin([...c.history, { tick, size: members.length }]) });
      } else {
        const from = overlap.filter(v => v.k === k).sort((a, b) => b.n - a.n)[0];
        const origin = from && from.n >= members.length / 2 && taken.has(from.o) ? old[from.o].id : -1;
        next.push({ id: this.nextId++, founded: tick, seen: 1, origin, history: [{ tick, size: members.length }], ...here });
      }
    });
    next.sort((a, b) => b.members.length - a.members.length || a.id - b.id);

    for (const c of next) if (c.seen === 2) {
      const cell = Math.round(c.y) * size + Math.round(c.x);
      const where = `around (${Math.round(c.x)}, ${Math.round(c.y)})`;
      if (c.origin >= 0) note('split', `Community ${c.id}, ${c.members.length} individuals ${where}, has separated from community ${c.origin}.`, c.members.slice(0, 8), cell);
      else note('founding', `${c.members.length} individuals ${where} now share more ties with each other than with anyone else: community ${c.id}.`, c.members.slice(0, 8), cell);
    }
    const ghosts: Community[] = [];
    old.forEach((c, o) => {
      if (taken.has(o)) return;
      const g2 = { ...c, missing: c.missing + 1 };
      if (g2.missing <= GHOST_SAMPLES && living[o].length) { ghosts.push(g2); return; }
      if (c.seen < 2) return;
      const cell = Math.round(c.y) * size + Math.round(c.x);
      const into = overlap.filter(v => v.o === o).sort((a, b) => b.n - a.n)[0];
      const span = `measured from tick ${c.founded} to ${c.lastSeen}`;
      if (into && into.n >= living[o].length / 2) {
        const target = next.find(t => t.members === fresh[into.k])!;
        note('merge', `Community ${c.id} (${span}) is no longer distinct: ${into.n} of its ${living[o].length} surviving members now belong to community ${target.id}.`, living[o].slice(0, 8), cell);
      } else note('dissolution', `Community ${c.id} (${span}) no longer holds together; ${living[o].length} of its ${c.members.length} last members are alive.`, living[o].slice(0, 8), cell);
    });
    this.list = next; this.ghosts = ghosts; this.tick = tick;
    this.of = new Map();
    for (const c of next) for (const id of c.members) this.of.set(id, c.id);
  }

  serialize(): unknown { return { list: this.list, ghosts: this.ghosts, q: this.q, nextId: this.nextId, tick: this.tick }; }
  static restore(o: unknown): Communities {
    const d = structuredClone(o) as { list: Community[]; ghosts: Community[]; q: number; nextId: number; tick: number }, c = new Communities();
    c.list = d.list; c.ghosts = d.ghosts; c.q = d.q; c.nextId = d.nextId; c.tick = d.tick;
    for (const x of c.list) for (const id of x.members) c.of.set(id, x.id);
    return c;
  }
}

/** Keeps at most HISTORY_MAX points by halving the resolution of the older half. */
function thin(h: { tick: number; size: number }[]): { tick: number; size: number }[] {
  if (h.length <= HISTORY_MAX) return h;
  const half = h.length >> 1;
  return h.filter((_, i) => i >= half || i % 2 === 0);
}
