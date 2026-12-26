/** Inspector views: one individual, one community, one cell. Built fresh on request from live state; every value is a copy. */
import { ACT, ACT_COUNT, ACT_NAMES, CAUSE_NAMES, DRIVE_NAMES, formText, type Entity, type ISim, type Stack } from '../engine/types.ts';
import { ticksPerYear } from '../engine/config.ts';
import { rewardWeights } from '../engine/mind/genome.ts';
import type { CellInspectMsg, EntityView, NamedValue } from '../host/protocol.ts';
import type { Describe } from './describe.ts';
import { BODILY, bodily, TRAITS, type Grave } from './graves.ts';
import type { Pedigree } from './pedigree.ts';
import { r3 } from './util.ts';

const named = (names: readonly string[], v: ArrayLike<number>): NamedValue[] => names.map((name, i) => ({ name, value: v[i] }));

export function livingView(sim: ISim, e: Entity, say: Describe, kin: Pedigree, community: number): EntityView {
  let total = 0;
  for (let a = 0; a < ACT_COUNT; a++) total += e.tally[a];
  // The learned table holds one row per act, laid out like the innate one.
  const row = e.learned.length / ACT_COUNT, drift: NamedValue[] = [];
  for (let a = 0; a < ACT_COUNT; a++) {
    let s = 0;
    for (let k = a * row; k < (a + 1) * row; k++) s += e.learned[k] * e.learned[k];
    drift.push({ name: ACT_NAMES[a], value: r3(Math.sqrt(s)) });
  }
  const memory = (layer: 'recent' | 'long' | 'story') => (p: Entity['recent'][number]): EntityView['memories'][number] =>
    ({ layer, tick: p.tick, text: say.episode(p), value: p.value, strength: p.strength, hops: p.hops, distortions: p.distortions });
  const doing = e.act === ACT.MOVE && e.walking <= 0 ? 'pause after walking' : say.act(e.act, e.actMat, e.actOther, e.act === ACT.MOVE ? e.actCell : -1);
  return {
    id: e.id, alive: true, bornTick: e.born, diedTick: -1, cause: null,
    ageYears: (sim.tick - e.born) / ticksPerYear(sim.cfg), lifespanYears: e.pheno.lifespan, generation: e.generation,
    parents: [e.parents[0], e.parents[1]], children: e.children.slice(), cell: e.cell, community,
    bodily: named(BODILY, bodily(e)), traits: TRAITS.map(k => ({ name: k, value: e.pheno[k] })), cares: named(DRIVE_NAMES, rewardWeights(e.genome)),
    doing: { act: ACT_NAMES[e.act] ?? 'rest', text: doing },
    goal: e.goal ? { text: say.goal(e.goal.kind, e.goal.ref), sinceTick: e.goal.born, urgency: e.goal.urgency, progress: e.goal.progress, from: e.goal.from } : null,
    goalLog: e.goalLog.map(g => ({ text: say.goal(g.kind, g.ref), outcome: g.outcome, from: g.born, to: g.ended, reward: g.reward })),
    decisions: e.decisions.map(d => ({
      tick: d.tick, explored: d.explored, reward: d.reward, goal: d.goal >= 0 ? say.goal(d.goal, d.goalRef) : '',
      options: d.options.map((o, i) => ({ text: say.act(o.act, o.mat, o.other, o.act === ACT.MOVE ? o.cell : -1), q: o.q, p: o.p, chosen: i === d.chosen })),
    })),
    memories: [...e.recent.map(memory('recent')), ...e.long.map(memory('long')), ...e.stories.map(memory('story'))],
    places: e.places.map(p => ({ cell: p.cell, text: `${say.concept(p.concept)} at ${say.place(p.cell)}`, value: p.value, confidence: p.confidence, heardFrom: p.source })),
    relations: [...e.rel].map(([id, r]) => ({
      id, alive: sim.byId.has(id), valence: r.valence, familiarity: r.familiarity, trust: r.trust, balance: r.balance, heeded: r.heeded, harmed: r.harmed,
      kin: kin.relatedness(e.id, id),
    })).sort((a, b) => b.familiarity - a.familiarity || a.id - b.id),
    inventory: goods(e.inv, say),
    recipes: e.recipes.filter(r => r.out >= 0).map(r => ({ text: say.recipe(r.a, r.b, r.process, r.out), value: r.value, uses: r.uses, from: r.from })),
    practices: e.practices.map(p => ({ id: p.id, steps: p.steps.map(s => say.step(s)), value: p.value, uses: p.uses, from: p.from })),
    lexicon: Array.from({ length: e.lexN }, (_, i) => ({ concept: say.concept(e.lexC[i]), form: formText(e.lexF[i]), weight: e.lexW[i] })).sort((a, b) => b.weight - a.weight),
    acts: ACT_NAMES.map((name, a) => ({ name, share: total ? e.tally[a] / total : 0, skill: e.skill[a] })),
    drift,
  };
}

/** Only what was recorded at death; anything that was not kept is empty rather than reconstructed. */
export function graveView(sim: ISim, g: Grave): EntityView {
  return {
    id: g.id, alive: false, bornTick: g.born, diedTick: g.died, cause: (CAUSE_NAMES[g.cause] ?? 'unknown') + (g.killer >= 0 ? `, struck by #${g.killer}` : ''),
    ageYears: (g.died - g.born) / ticksPerYear(sim.cfg), lifespanYears: g.traits[TRAITS.indexOf('lifespan')], generation: g.generation,
    parents: g.parents, children: g.children, cell: g.cell, community: g.community,
    bodily: named(BODILY, g.bodily), traits: named(TRAITS, g.traits), cares: named(DRIVE_NAMES, g.cares),
    doing: { act: 'rest', text: 'no longer acting' }, goal: null, goalLog: [], decisions: [], memories: [], places: [], relations: [], inventory: [], recipes: [],
    practices: [], lexicon: [], acts: ACT_NAMES.map((name, a) => ({ name, share: g.acts[a], skill: g.skill[a] })), drift: [],
  };
}

const goods = (s: readonly Stack[], say: Describe): { mat: number; label: string; qty: number }[] => s.map(x => ({ mat: x.mat, label: say.matNamed(x.mat), qty: x.qty }));
const TERRAIN_NAMES = ['deep water', 'shallow water', 'land', 'rock'];

export function cellView(sim: ISim, cell: number, say: Describe): CellInspectMsg['data'] {
  const w = sim.world;
  if (!Number.isInteger(cell) || cell < 0 || cell >= w.size * w.size) return null;
  const layer = (ls: Float32Array[], mats: Int32Array): { mat: number; label: string; qty: number }[] =>
    ls.map((l, k) => ({ mat: mats[k], qty: l[cell] })).filter(x => x.qty > 0).map(x => ({ mat: x.mat, label: say.matNamed(x.mat), qty: x.qty }));
  const s = w.structures.get(cell), m = w.marks.get(cell);
  return {
    cell, terrain: TERRAIN_NAMES[w.terrain[cell]] ?? 'unknown', temperature: w.temperature[cell], felt: w.feltTemperature(cell),
    fertility: w.fertility[cell], moisture: w.moisture[cell], flora: layer(w.flora, w.floraMat), prey: w.prey[cell], predators: w.predators[cell],
    minerals: layer(w.minerals, w.mineralMat), pile: goods(w.piles.get(cell)?.stacks ?? [], say), structure: goods(s?.stacks ?? [], say), maker: s?.maker ?? -1,
    mark: m ? { text: formText(m.form), author: m.author } : null, occupants: sim.entities.filter(e => e.cell === cell).map(e => e.id),
  };
}
