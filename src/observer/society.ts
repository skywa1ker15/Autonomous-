/** Per-community measurements and the relation graph, taken when communities are resampled. */
import { EV, type Entity, type ISim } from '../engine/types.ts';
import { ticksPerYear } from '../engine/config.ts';
import { Rng } from '../engine/core/rng.ts';
import { MATURITY_YEARS } from '../engine/mind/body.ts';
import type { CommunityView, GraphMsg } from '../host/protocol.ts';
import type { Communities } from './communities.ts';
import { preferred } from './describe.ts';
import { agreement, overPairs, TR } from './patterns.ts';
import type { Pedigree } from './pedigree.ts';
import { gini, keyLo, r3, type Ring, type Window2 } from './util.ts';

const EDGES_MAX = 1200, PAIRS = 120;

export function societyGraph(sim: ISim, comms: Communities, kin: Pedigree, transfers: Ring, heeds: Window2, window: number): GraphMsg {
  const rng = new Rng(sim.cfg.seed, 0x9a ^ sim.tick), adultAge = MATURITY_YEARS * ticksPerYear(sim.cfg);
  const heeded = new Map<number, number>(), trade = new Map<number, { gifts: number; swaps: number; seizures: number }>();
  for (const [k, n] of heeds.merged()) heeded.set(keyLo(k), (heeded.get(keyLo(k)) ?? 0) + n);
  for (let i = transfers.since(sim.tick - window); i < transfers.size; i++) {
    const c = transfers.at(i, TR.ca);
    if (c < 0 || c !== transfers.at(i, TR.cb)) continue;
    const t = trade.get(c) ?? { gifts: 0, swaps: 0, seizures: 0 }, k = transfers.at(i, TR.k);
    if (k === EV.GIVE) t.gifts++; else if (k === EV.SWAP) t.swaps++; else if (transfers.at(i, TR.q) > 0) t.seizures++;
    trade.set(c, t);
  }

  const communities = comms.list.map((c): CommunityView => {
    const es = c.members.map(id => sim.byId.get(id)).filter((e): e is Entity => !!e), inside = new Set(c.members);
    let vi = 0, ni = 0, vo = 0, no = 0, adults = 0;
    const practices = new Map<number, number>(), hold: number[] = [], ear: number[] = [];
    for (const e of es) {
      for (const [id, r] of e.rel) if (inside.has(id)) { vi += r.valence; ni++; } else if (sim.byId.has(id)) { vo += r.valence; no++; }
      if (sim.tick - e.born >= adultAge) { adults++; for (const p of e.practices) practices.set(p.id, (practices.get(p.id) ?? 0) + 1); }
      let q = 0; for (const s of e.inv) q += s.qty; hold.push(q);
      ear.push(heeded.get(e.id) ?? 0);
    }
    const spoken = new Map<number, Map<number, number>>();
    const lex = (e: Entity): Map<number, number> => { let m = spoken.get(e.id); if (!m) spoken.set(e.id, m = preferred(e)); return m; };
    const total = ear.reduce((a, b) => a + b, 0);
    let shared = 0; for (const n of practices.values()) if (n > adults / 2) shared++;
    return {
      id: c.id, size: es.length, founded: c.founded, centroid: [c.x, c.y], radius: c.radius,
      cohesion: ni ? vi / ni : 0, hostilityOut: no ? vo / no : 0,
      kinship: overPairs(es, PAIRS, rng, (a, b) => kin.relatedness(a.id, b.id)).mean,
      dialect: overPairs(es, PAIRS, rng, (a, b) => agreement(lex(a), lex(b), 1)).mean,
      sharedPractices: shared,
      influence: total ? es.map((e, i) => ({ id: e.id, share: r3(ear[i] / total) })).filter(x => x.share > 0).sort((a, b) => b.share - a.share || a.id - b.id).slice(0, 3) : [],
      concentration: gini(ear), holdings: gini(hold), exchange: { ...(trade.get(c.id) ?? { gifts: 0, swaps: 0, seizures: 0 }) },
    };
  });

  const ties: { a: number; b: number; v: number; f: number }[] = [];
  for (const e of sim.entities) for (const [id, r] of e.rel) {
    const back = sim.byId.get(id)?.rel.get(e.id);
    // Seen once from the older side when mutual, from the only side that holds it otherwise.
    if (!sim.byId.has(id) || (back && id < e.id)) continue;
    const v = back ? (r.valence + back.valence) / 2 : r.valence / 2, f = back ? (r.familiarity + back.familiarity) / 2 : r.familiarity / 2;
    if (Math.abs(v) * f > 0.005) ties.push({ a: e.id, b: id, v, f });
  }
  ties.sort((x, y) => Math.abs(y.v) * y.f - Math.abs(x.v) * x.f || x.a - y.a || x.b - y.b);
  const n = Math.min(EDGES_MAX, ties.length), edges = new Int32Array(n * 4);
  for (let i = 0; i < n; i++) edges.set([ties[i].a, ties[i].b, Math.round(ties[i].v * 100), Math.round(Math.min(1, ties[i].f) * 100)], i * 4);
  return { t: 'graph', tick: sim.tick, communities, edges };
}
