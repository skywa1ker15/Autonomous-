import { clamp, dexp } from '../core/math.ts';
import type { Rng } from '../core/rng.ts';
import {
  ACT, CK, DRIVE, EV, GOAL, conceptKind, conceptRef, ev,
  type Entity, type EventSink, type Goal, type IWorld, type Practice, type Recipe,
} from '../types.ts';
import { FEAT_N, G_CARE, G_GOAL, STATE_N } from './genome.ts';
import { held } from './body.ts';
import { belief, recall } from './memory.ts';
import { worstDrive, type OptionSet } from './options.ts';

export const PRACTICE_MAX = 10, RECIPE_MAX = 40, GOALLOG_MAX = 16;

/** How things stand for this body, by its own inherited lights. Reward is the change in this. */
export function standing(e: Entity, load: number): number {
  const g = e.genome, w = G_CARE, sq = (x: number): number => x * x;
  return -(g[w + DRIVE.ENERGY] * sq(1 - e.energy) + g[w + DRIVE.WATER] * sq(1 - e.water) + g[w + DRIVE.WARMTH] * sq(1 - e.warmth)
    + g[w + DRIVE.FATIGUE] * sq(e.fatigue) + g[w + DRIVE.HEALTH] * sq(1 - e.health) + g[w + DRIVE.STRESS] * sq(e.stress))
    + 0.35 * (g[w + DRIVE.COMPANY] * e.companyLevel + g[w + DRIVE.KIN] * e.kinLevel + g[w + DRIVE.HOLDING] * load
      - g[w + DRIVE.NOVELTY] * e.curiosityLevel - g[w + DRIVE.LIBIDO] * e.libido);
}

/** One step of on-policy temporal-difference learning on the head of the act just finished. Can mislead as easily as teach. */
export function learnFrom(e: Entity, reward: number, nextQ: number): number {
  const delta = clamp(reward + e.pheno.discount * nextQ - e.lastQ, -1.5, 1.5);
  const h = e.lastAct * FEAT_N, phi = e.lastPhi, l = e.learned;
  let n = 1; for (let k = 0; k < FEAT_N; k++) n += phi[k] * phi[k];
  const step = (e.pheno.learnRate * delta) / n * 4;
  for (let k = 0; k < FEAT_N; k++) if (phi[k] !== 0) l[h + k] = clamp(l[h + k] + step * phi[k], -4, 4);
  return delta;
}

/** Boltzmann choice. Returns index; fills o.p. */
export function choose(o: OptionSet, temperature: number, rng: Rng): number {
  let m = -Infinity; for (let i = 0; i < o.n; i++) if (o.q[i] > m) m = o.q[i];
  let z = 0; for (let i = 0; i < o.n; i++) { o.p[i] = dexp((o.q[i] - m) / temperature); z += o.p[i]; }
  let r = rng.next() * z, c = o.n - 1;
  for (let i = 0; i < o.n; i++) { r -= o.p[i]; if (r <= 0) { c = i; break; } }
  for (let i = 0; i < o.n; i++) o.p[i] /= z;
  return c;
}

/* ── objectives ── */

export function endGoal(e: Entity, tick: number, outcome: 'met' | 'dropped' | 'displaced'): void {
  const g = e.goal; if (!g) return;
  e.goalLog.push({ kind: g.kind, ref: g.ref, born: g.born, ended: tick, outcome, reward: g.reward });
  if (e.goalLog.length > GOALLOG_MAX) e.goalLog.shift();
  const span = Math.max(1, (tick - g.born) / 20);
  e.goalValue[g.kind] += (clamp(g.reward / span, -1, 1) - e.goalValue[g.kind]) * 0.15;
  e.goal = null;
}

/** Candidate objectives come out of the individual's own condition, memories, acquaintances and what it has been told. */
export function reconsider(e: Entity, w: IWorld, tick: number, rng: Rng): void {
  const g = e.goal;
  if (g) {
    const met =
      g.kind === GOAL.OBTAIN ? held(e, g.ref) >= 1 :
      g.kind === GOAL.REACH ? e.cell === g.ref :
      g.kind === GOAL.DRIVE ? driveLevel(e, g.ref) < 0.2 :
      g.kind === GOAL.APPROACH ? e.percept.others.includes(g.ref) && tick - g.born > 20 : false;
    if (met) endGoal(e, tick, 'met');
    else {
      g.progress = progressOf(e, g, w.size);
      g.urgency -= 0.012 + (g.reward < 0 ? 0.01 : 0);
      if (g.urgency <= 0) endGoal(e, tick, 'dropped');
    }
  }
  if (!rng.chance(e.goal ? 0.12 : 0.6)) return;
  let bk = -1, br = 0, bs = 0, from = -1;
  const offer = (kind: number, ref: number, pull: number, who = -1): void => {
    const s = pull + e.genome[G_GOAL + kind] + e.goalValue[kind] + rng.gauss() * 0.15;
    if (s > bs) { bs = s; bk = kind; br = ref; from = who; }
  };
  const d = worstDrive(e); offer(GOAL.DRIVE, d, driveLevel(e, d));
  if (e.libido > 0.6) offer(GOAL.DRIVE, DRIVE.LIBIDO, e.libido * 0.4);
  offer(GOAL.DRIVE, DRIVE.COMPANY, (1 - e.companyLevel) * e.genome[G_CARE + DRIVE.COMPANY] * 0.4);
  if (e.mats.size) {
    let k = rng.int(e.mats.size); for (const b of e.mats.values()) if (k-- === 0) { if (held(e, b.mat) < 0.5) offer(GOAL.OBTAIN, b.mat, b.value * 0.8); break; }
  }
  if (e.rel.size) {
    let k = rng.int(e.rel.size); for (const [id, r] of e.rel) if (k-- === 0) {
      offer(GOAL.APPROACH, id, r.valence * 0.5); offer(GOAL.AVOID, id, -r.valence * 0.5); offer(GOAL.HARM, id, -r.valence * 0.5);
      offer(GOAL.HEED, id, (r.trust - 0.5) * 0.6); break;
    }
  }
  const pool = e.stories.length && rng.chance(0.3) ? e.stories : e.long;
  if (pool.length) {
    const ep = recall(e, pool[rng.int(pool.length)], rng, w.size);
    if (ep.value > 0) {
      if (w.passable(ep.cell)) offer(GOAL.REACH, ep.cell, ep.value * 0.5, ep.hops > 0 ? ep.other : -1);
      if (conceptKind(ep.concept) === CK.MATERIAL && ep.concept >= 0) offer(GOAL.OBTAIN, conceptRef(ep.concept), ep.value * 0.5);
    } else if (ep.hops > 0 && ep.other >= 0 && ep.other !== e.id) offer(GOAL.AVOID, ep.other, -ep.value * 0.3);
  }
  offer(GOAL.REMAIN, e.cell, clamp(e.warmth + e.energy + e.water - 2.2, -1, 0.4));
  offer(GOAL.EXPERIMENT, 0, e.curiosityLevel * e.pheno.curiosity * 0.8);
  if (bk < 0) return;
  if (e.goal) {
    if ((e.goal.kind === bk && e.goal.ref === br) || bs < e.goal.urgency + 0.15) return;
    endGoal(e, tick, 'displaced');
  }
  const goal: Goal = { kind: bk, ref: br, born: tick, urgency: clamp(0.25 + bs, 0.1, 1), progress: 0, reward: 0, from };
  goal.progress = progressOf(e, goal, w.size);
  e.goal = goal;
}
function progressOf(e: Entity, g: Goal, size: number): number {
  switch (g.kind) {
    case GOAL.DRIVE: return clamp((1 - driveLevel(e, g.ref)) / 0.8, 0, 1);
    case GOAL.OBTAIN: return clamp(held(e, g.ref), 0, 1);
    case GOAL.REACH: return clamp(1 - Math.max(Math.abs((e.cell % size) - (g.ref % size)), Math.abs(Math.floor(e.cell / size) - Math.floor(g.ref / size))) / 20, 0, 1);
    default: return -1;
  }
}
export function driveLevel(e: Entity, d: number): number {
  switch (d) {
    case DRIVE.ENERGY: return 1 - e.energy; case DRIVE.WATER: return 1 - e.water; case DRIVE.WARMTH: return 1 - e.warmth;
    case DRIVE.FATIGUE: return e.fatigue; case DRIVE.HEALTH: return 1 - e.health; case DRIVE.LIBIDO: return e.libido;
    case DRIVE.COMPANY: return 1 - e.companyLevel; case DRIVE.STRESS: return e.stress; default: return 0;
  }
}

/* ── invention and imitation ── */

const same = (a: Practice['steps'], b: Practice['steps']): boolean => a.length === b.length && a.every((s, i) => s.act === b[i].act && s.mat === b[i].mat);

function keepPractice(e: Entity, p: Practice): void {
  if (e.practices.length >= PRACTICE_MAX) {
    let w = 0; for (let i = 1; i < e.practices.length; i++) if (e.practices[i].value < e.practices[w].value) w = i;
    if (e.enacting?.id === e.practices[w].id) e.enacting = null;
    e.practices.splice(w, 1);
  }
  e.practices.push(p);
}
/** After an outcome much better than expected, the recent run of acts may be kept as a unit. Often superstition. */
export function maybeInvent(e: Entity, delta: number, tick: number, rng: Rng, newId: () => number, sink: EventSink | null): void {
  if (delta < 0.25 || e.trace.length < 2 || !rng.chance(0.15 + 0.5 * e.pheno.plasticity)) return;
  const steps = e.trace.slice(-Math.min(e.trace.length, 2 + rng.int(3))).map(s => ({ ...s }));
  if (steps.every(s => s.act === steps[0].act) || e.practices.some(p => same(p.steps, steps))) return;
  const p: Practice = { id: newId(), parent: -1, steps, value: delta * 0.5, uses: 0, from: -1, tick };
  keepPractice(e, p);
  sink?.(ev(EV.PRACTICE_NEW, tick, e.id, -1, e.cell, { n: p.id, m: -1 }));
}

export function learnRecipe(e: Entity, r: Recipe): boolean {
  const old = e.recipes.find(x => x.a === r.a && x.b === r.b && x.process === r.process);
  if (old) { old.out = r.out; return false; }
  if (e.recipes.length >= RECIPE_MAX) {
    let w = 0; const s = (x: Recipe): number => (x.out < 0 ? -1 : 0) + x.value + x.uses * 0.01;
    for (let i = 1; i < e.recipes.length; i++) if (s(e.recipes[i]) < s(e.recipes[w])) w = i;
    e.recipes.splice(w, 1);
  }
  e.recipes.push(r);
  return true;
}

/** Watching someone: what they just finished, how it turned out, and whatever technique it showed. Copies are imperfect. */
export function watch(e: Entity, x: Entity, o: OptionSet, tick: number, rng: Rng, newId: () => number, sink: EventSink | null): void {
  if (!rng.chance(e.pheno.plasticity * 0.6)) return;
  // Everything here pairs a finished act with its own outcome; what someone has just begun has no visible result yet.
  const h = x.shownAct * FEAT_N, k0 = e.pheno.learnRate * 0.25 * x.shown;
  for (let k = 0; k < STATE_N; k++) e.learned[h + k] = clamp(e.learned[h + k] + k0 * o.state[k] * 0.3, -4, 4);
  if (x.shownAct === ACT.INGEST && x.shownMat >= 0) {
    const b = belief(e, x.shownMat);
    if (b.eaten < 1) { b.eat = b.eaten > 0 ? (b.eat + x.shown * 0.6) / 2 : x.shown * 0.6; b.eaten = 0.5; }
  }
  const used = x.shownRecipe;
  if (used) {
    const r = x.recipes.find(q => q.a === used.a && q.b === used.b && q.process === used.process);
    if (r && rng.chance(e.pheno.fidelity)) {
      if (learnRecipe(e, { ...r, value: x.shown * 0.4, uses: 0, from: x.id, tick }) && r.out >= 0) sink?.(ev(EV.RECIPE_LEARNED, tick, e.id, x.id, e.cell, { m: r.out }));
    }
  }
  if (x.shownPractice >= 0) {
    const p = x.practices.find(q => q.id === x.shownPractice);
    if (p && !e.practices.some(q => q.id === p.id)) {
      const c: Practice = { id: p.id, parent: p.parent, steps: p.steps.map(s => ({ ...s })), value: x.shown * 0.4, uses: 0, from: x.id, tick };
      if (!rng.chance(e.pheno.fidelity)) { // a miscopy is a new thing with a known parent
        const i = rng.int(c.steps.length), t = e.trace.length ? e.trace[rng.int(e.trace.length)] : c.steps[i];
        if (rng.chance(0.3) && c.steps.length > 2) c.steps.splice(i, 1); else c.steps[i] = { ...t };
        c.parent = p.id; c.id = newId();
      }
      if (!e.practices.some(q => same(q.steps, c.steps))) { keepPractice(e, c); sink?.(ev(EV.PRACTICE_COPIED, tick, e.id, x.id, e.cell, { n: c.id, m: c.parent })); }
    }
  }
}
