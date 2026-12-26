/** What the living know between them: materials, techniques and words, counted over every individual. */
import { CK, concept, formText, type Entity, type ISim } from '../engine/types.ts';
import type { MaterialView, PracticeView, WordView } from '../host/protocol.ts';
import { preferred, type Census, type Describe } from './describe.ts';
import type { PracticeRecord } from './patterns.ts';
import { r3 } from './util.ts';

const MATERIALS_MAX = 200, PRACTICES_MAX = 300, WORDS_MAX = 60;

export function lexicon(es: readonly Entity[]): Census {
  const c: Census = new Map();
  for (const e of es) for (const [con, f] of preferred(e)) {
    let m = c.get(con);
    if (!m) c.set(con, m = new Map());
    m.set(f, (m.get(f) ?? 0) + 1);
  }
  return c;
}
const forms = (m: Map<number, number>, max: number): { text: string; users: number }[] =>
  [...m].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, max).map(([f, users]) => ({ text: formText(f), users }));

/** Concepts for which at least two individuals prefer the same form, most widely named first, with every rival form. */
export function words(c: Census, say: Describe, max = WORDS_MAX): WordView[] {
  const rows: { con: number; total: number; m: Map<number, number> }[] = [];
  for (const [con, m] of c) {
    let total = 0, top = 0;
    for (const n of m.values()) { total += n; if (n > top) top = n; }
    if (top >= 2) rows.push({ con, total, m });
  }
  return rows.sort((a, b) => b.total - a.total || a.con - b.con).slice(0, max).map(r => ({ concept: say.concept(r.con), forms: forms(r.m, 6) }));
}

export function materials(sim: ISim, c: Census): MaterialView[] {
  const w = sim.world, n = w.materials.length;
  const hands = new Float64Array(n), piles = new Float64Array(n), built = new Float64Array(n), known = new Int32Array(n), mine = new Set<number>();
  for (const e of sim.entities) {
    for (const s of e.inv) hands[s.mat] += s.qty;
    mine.clear();
    for (const r of e.recipes) if (r.out >= 0) mine.add(r.out);
    for (const m of mine) known[m]++;
  }
  for (const p of w.piles.values()) for (const s of p.stacks) piles[s.mat] += s.qty;
  for (const p of w.structures.values()) for (const s of p.stacks) built[s.mat] += s.qty;
  const naming = (id: number): Map<number, number> | undefined => c.get(concept(CK.MATERIAL, id));
  // Relevance = presence in the world, in heads and in speech. Raw nature is always listed.
  const score = (id: number): number => {
    let users = 0;
    for (const v of naming(id)?.values() ?? []) users += v;
    return (w.materials[id].depth === 0 ? 1e6 : 0) + Math.log1p(hands[id] + piles[id] + built[id]) + 2 * Math.log1p(known[id]) + Math.log1p(users);
  };
  return w.materials.map(m => ({ m, s: score(m.id) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s || a.m.id - b.m.id).slice(0, MATERIALS_MAX).map(({ m }) => {
    const names = naming(m.id);
    return {
      id: m.id, origin: m.origin, props: Array.from(m.props, r3), depth: m.depth, parents: m.parents ? [m.parents[0], m.parents[1], m.parents[2]] : null,
      firstMadeBy: m.firstMadeBy, firstMadeAt: m.firstMadeAt, inHands: hands[m.id], inPiles: piles[m.id], inStructures: built[m.id], knownBy: known[m.id],
      words: names ? forms(names, 3) : [],
    };
  });
}

/** Practices held by any of `es`, most held first, then the ancestors they came from even if nobody holds those now. */
export function practices(es: readonly Entity[], registry: Map<number, PracticeRecord>, say: Describe, max = PRACTICES_MAX, ancestors = true): PracticeView[] {
  const held = new Map<number, { n: number; uses: number; value: number }>();
  for (const e of es) for (const p of e.practices) {
    const h = held.get(p.id) ?? { n: 0, uses: 0, value: 0 };
    h.n++; h.uses += p.uses; h.value += p.value;
    held.set(p.id, h);
  }
  const ids = [...held.keys()].sort((a, b) => held.get(b)!.n - held.get(a)!.n || held.get(b)!.uses - held.get(a)!.uses || a - b);
  const list = ids.slice(0, max), seen = new Set(list);
  if (ancestors) for (const id of list) {
    if (list.length >= max * 2) break;
    const p = registry.get(id)?.parent ?? -1;
    if (p >= 0 && registry.has(p) && !seen.has(p)) { seen.add(p); list.push(p); }
  }
  return list.flatMap(id => {
    const r = registry.get(id), h = held.get(id);
    return r ? [{
      id, parent: r.parent, steps: r.steps.map(s => say.step(s)), holders: h?.n ?? 0, uses: h?.uses ?? 0, born: r.tick, inventor: r.inventor,
      meanValue: h ? r3(h.value / h.n) : 0,
    }] : [];
  });
}

/** Forgets practices that nobody holds and nothing held descends from. */
export function prunePractices(es: readonly Entity[], registry: Map<number, PracticeRecord>): void {
  const keep = new Set<number>();
  for (const e of es) for (const p of e.practices) for (let k = p.id; k >= 0 && !keep.has(k); k = registry.get(k)?.parent ?? -1) keep.add(k);
  for (const id of registry.keys()) if (!keep.has(id)) registry.delete(id);
}

export function packCensus(c: Census): Int32Array {
  const out: number[] = [];
  for (const [con, m] of c) for (const [f, n] of m) out.push(con, f, n);
  return Int32Array.from(out);
}
export function unpackCensus(d: Int32Array): Census {
  const c: Census = new Map();
  for (let i = 0; i < d.length; i += 3) { let m = c.get(d[i]); if (!m) c.set(d[i], m = new Map()); m.set(d[i + 1], d[i + 2]); }
  return c;
}
