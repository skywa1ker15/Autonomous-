/**
 * Perception → the set of things this body could physically do right now → their features.
 *
 * An option is a primitive applied to particular matter / individuals / places. The list depends only on
 * what is in reach, in view or in memory. Nothing is withheld for being undesirable, and nothing is added
 * for being interesting. Attention is limited, so options are sampled rather than exhaustive.
 */
import type { Rng } from '../core/rng.ts';
import { clamp, clamp01, squash } from '../core/math.ts';
import { ACT, CK, DRIVE, GOAL, P, PROCESS, TERRAIN, concept, conceptKind, conceptRef, type Entity, type IWorld, type Stack } from '../types.ts';
import { C, CAND_N, CO, FEAT_N, G_HEAD, G_HIDDEN, HIDDEN_N, S, STATE_N, likeness } from './genome.ts';
import { notePlace } from './memory.ts';
import { growth, massOf, strengthOf, capacity } from './body.ts';

export const OPT_MAX = 40;
/** least amounts these acts can work with; Sim uses the same constants when carrying them out */
export const MIN_COMBINE = 0.25, MIN_SWAP = 0.2, MIN_FUEL = 0.25;

export class OptionSet {
  n = 0;
  act = new Uint8Array(OPT_MAX);
  mat = new Int32Array(OPT_MAX);
  /** second material (combine, swap wants) */ mat2 = new Int32Array(OPT_MAX);
  /** process, concept, practice id, or quantity depending on act */ aux = new Int32Array(OPT_MAX);
  other = new Int32Array(OPT_MAX);
  cell = new Int32Array(OPT_MAX);
  /** practice id if choosing this starts/continues a practice */ practice = new Int32Array(OPT_MAX);
  /** entity whose signal suggested this */ heeds = new Int32Array(OPT_MAX);
  /** what that signal was taken to be about */ about = new Int32Array(OPT_MAX);
  /** bodily need a walk would serve, −1 none */ serves = new Int8Array(OPT_MAX);
  cand = new Float32Array(OPT_MAX * CAND_N);
  q = new Float64Array(OPT_MAX);
  p = new Float64Array(OPT_MAX);
  /** shared state + hidden features */ state = new Float32Array(STATE_N + HIDDEN_N);

  add(act: number, cell: number, mat = -1, other = -1): number {
    if (this.n >= OPT_MAX) return -1;
    const i = this.n++;
    this.act[i] = act; this.cell[i] = cell; this.mat[i] = mat; this.other[i] = other;
    this.mat2[i] = -1; this.aux[i] = -1; this.practice[i] = -1; this.heeds[i] = -1; this.about[i] = -1; this.serves[i] = -1;
    this.cand.fill(0, i * CAND_N, (i + 1) * CAND_N);
    return i;
  }
  set(i: number, f: number, v: number): void { if (i >= 0) this.cand[i * CAND_N + f] = v; }
  get(i: number, f: number): number { return this.cand[i * CAND_N + f]; }
}

export interface Scene {
  world: IWorld;
  tick: number;
  byId: Map<number, Entity>;
  /** fills `out` with ids of living others within radius, nearest cells first and in no fixed order within a distance; returns count */
  near(cell: number, radius: number, out: Int32Array, except: number): number;
  rng: Rng;
}

/** What eating this is expected to feel like: experience if any, else a weak sense of smell. Smell cannot detect toxicity. */
export function eatExpectation(e: Entity, w: IWorld, mat: number): number {
  const b = e.mats.get(mat);
  if (b && b.eaten > 0) return b.eat;
  return 0.35 * w.materials[mat].props[P.NUTRITION] - 0.02;
}
export const worthOf = (e: Entity, mat: number): number => e.mats.get(mat)?.value ?? 0;

const near = new Int32Array(24);
const seen: number[] = [];

export function perceiveState(e: Entity, sc: Scene, o: OptionSet): void {
  const w = sc.world, s = o.state, ph = e.pheno, c = e.cell;
  let food = 0;
  for (let k = 0; k < w.flora.length; k++) { const m = w.floraMat[k]; const x = eatExpectation(e, w, m); if (x > 0.05) food += Math.min(3, w.flora[k][c]) * x; }
  let larder = 0;
  for (const st of e.inv) larder += st.qty * Math.max(0, eatExpectation(e, w, st.mat));
  const crowd = sc.near(c, 3, near, e.id);
  const felt = w.feltTemperature(c);
  s[S.BIAS] = 1;
  s[S.HUNGER] = 1 - e.energy; s[S.THIRST] = 1 - e.water;
  s[S.COLD] = clamp01((ph.comfort - 8 - felt) / 20); s[S.HOT] = clamp01((felt - ph.comfort - 12) / 15);
  s[S.TIRED] = e.fatigue; s[S.HURT] = 1 - e.health; s[S.STRESS] = e.stress; s[S.LIBIDO] = e.libido;
  s[S.AGE] = clamp01((sc.tick - e.born) / (ph.lifespan * w.cfg.ticksPerDay * w.cfg.daysPerYear));
  s[S.LOAD] = clamp01(massOf(e, w) / capacity(e, sc.tick, w.cfg)); s[S.LARDER] = clamp01(larder);
  s[S.FOODNEAR] = clamp01(food); s[S.CROWD] = clamp01(crowd / 8); s[S.DARK] = 1 - w.climate.daylight;
  s[S.SICK] = e.strain >= 0 ? clamp01(e.strainLoad) : 0; s[S.ALONE] = 1 - e.companyLevel; s[S.BORED] = e.curiosityLevel;
  const g = e.genome;
  for (let h = 0; h < HIDDEN_N; h++) {
    let a = 0; const b = G_HIDDEN + h * STATE_N;
    for (let i = 0; i < STATE_N; i++) a += g[b + i] * s[i];
    s[STATE_N + h] = squash(a);
  }
}

function placeMemory(e: Entity, cell: number, size: number): number {
  let v = 0;
  const x = cell % size, y = (cell / size) | 0;
  for (const p of e.places) {
    const dx = (p.cell % size) - x, dy = ((p.cell / size) | 0) - y;
    if (dx * dx + dy * dy <= 5) v += p.value * p.confidence;
  }
  return clamp(v, -1, 1);
}

/** Bodily relief anticipated from matter, given present deficits. */
function relief(e: Entity, w: IWorld, mat: number): number { return eatExpectation(e, w, mat) * (0.25 + 1.6 * (1 - e.energy)); }

function social(o: OptionSet, i: number, e: Entity, x: Entity, sc: Scene): void {
  if (i < 0) return;
  const r = e.rel.get(x.id);
  o.set(i, C.VALENCE, r ? r.valence : 0); o.set(i, C.FAMILIAR, r ? r.familiarity : 0);
  o.set(i, C.LIKENESS, likeness(e.pheno, x.pheno));
  o.set(i, C.STRENGTH, clamp(strengthOf(x, sc.tick, sc.world.cfg) - strengthOf(e, sc.tick, sc.world.cfg), -1, 1));
  o.set(i, C.THEIRNEED, clamp01(1 - 0.5 * (x.health + x.energy)));
}

export function buildOptions(e: Entity, sc: Scene, o: OptionSet): void {
  const w = sc.world, rng = sc.rng, size = w.size, c = e.cell, ph = e.pheno;
  o.n = 0;
  seen.length = 0;
  e.percept.tick = sc.tick; e.percept.concepts.length = 0; e.percept.others.length = 0;
  const seeing = e.percept.concepts;

  o.add(ACT.REST, c);

  /* ── matter in this cell ── */
  const gatherable = (kind: number, mat: number, amount: number): void => {
    const i = o.add(ACT.GATHER, c, mat); if (i < 0) return;
    o.aux[i] = kind;
    o.set(i, C.RELIEF, relief(e, w, mat)); o.set(i, C.AMOUNT, clamp01(amount / 4)); o.set(i, C.WORTH, worthOf(e, mat));
    o.set(i, C.UNTRIED, e.mats.has(mat) ? 0 : 1); o.set(i, C.ABILITY, e.skill[ACT.GATHER]);
    seeing.push(concept(CK.MATERIAL, mat));
  };
  for (let k = 0; k < w.flora.length; k++) if (w.flora[k][c] > 0.3) gatherable(k, w.floraMat[k], w.flora[k][c]);
  if (w.prey[c] > 0.15) gatherable(100, w.preyMat, w.prey[c]);
  for (let k = 0; k < w.minerals.length; k++) if (w.minerals[k][c] > 0.05) gatherable(200 + k, w.mineralMat[k], w.minerals[k][c]);
  if (w.fresh[c]) { const i = o.add(ACT.DRINK, c); o.set(i, C.RELIEF, 1 - e.water); }

  const pile = w.piles.get(c);
  if (pile && pile.stacks.length) for (let t = 0; t < 2; t++) {
    const st = pile.stacks[rng.int(pile.stacks.length)];
    if (st.qty < 0.05 || (t && seen.includes(st.mat))) continue;
    seen.push(st.mat);
    const i = o.add(ACT.TAKE, c, st.mat);
    if (i < 0) break;
    o.set(i, C.RELIEF, relief(e, w, st.mat)); o.set(i, C.WORTH, worthOf(e, st.mat)); o.set(i, C.AMOUNT, clamp01(st.qty / 4));
    o.set(i, C.DEPOSITED, pile.depositor < 0 ? 0 : pile.depositor === e.id ? -1 : 1);
    const d = pile.depositor >= 0 && pile.depositor !== e.id ? e.rel.get(pile.depositor) : undefined;
    if (d) { o.set(i, C.VALENCE, d.valence); o.set(i, C.FAMILIAR, d.familiarity); }
    o.set(i, C.UNTRIED, e.mats.has(st.mat) ? 0 : 1);
    seeing.push(concept(CK.MATERIAL, st.mat));
  }
  const built = w.structures.get(c);
  if (built && built.stacks.length) {
    const st = built.stacks[rng.int(built.stacks.length)];
    const i = o.add(ACT.TAKE, c, st.mat); if (i >= 0) o.aux[i] = 1;
    o.set(i, C.WORTH, worthOf(e, st.mat)); o.set(i, C.RELIEF, relief(e, w, st.mat));
    o.set(i, C.DEPOSITED, built.maker === e.id ? -1 : 1); o.set(i, C.AMOUNT, clamp01(st.qty / 4));
  }

  /* ── matter in hand ── */
  if (e.inv.length) {
    const start = rng.int(e.inv.length);
    for (let k = 0; k < Math.min(4, e.inv.length); k++) {
      const st = e.inv[(start + k) % e.inv.length];
      const i = o.add(ACT.INGEST, c, st.mat);
      o.set(i, C.RELIEF, relief(e, w, st.mat)); o.set(i, C.UNTRIED, (e.mats.get(st.mat)?.eaten ?? 0) > 0 ? 0 : 1);
      o.set(i, C.AMOUNT, clamp01(st.qty / 4)); o.set(i, C.WORTH, worthOf(e, st.mat));
    }
    for (const act of [ACT.PUT, ACT.AFFIX]) {
      const st = e.inv[rng.int(e.inv.length)], i = o.add(act, c, st.mat);
      o.set(i, C.WORTH, worthOf(e, st.mat)); o.set(i, C.RELIEF, relief(e, w, st.mat)); o.set(i, C.AMOUNT, clamp01(st.qty / 4));
      o.set(i, C.PLACEMEM, placeMemory(e, c, size)); o.set(i, C.ABILITY, e.skill[act]);
      if (built) o.set(i, C.DEPOSITED, built.maker === e.id ? -1 : 1);
    }
    /* one arbitrary combination, one remembered one */
    const a = pickStack(e.inv, MIN_COMBINE, rng);
    if (a) {
      const lying = pile && rng.chance(0.4) ? pickStack(pile.stacks, MIN_COMBINE, rng) : null, b = lying ?? pickStack(e.inv, MIN_COMBINE, rng)!;
      if (b !== a || a.qty >= 2 * MIN_COMBINE) combineOption(e, sc, o, a.mat, b.mat, rng.int(4));
    }
    let br = -1, bs = -Infinity;
    for (let r = 0; r < e.recipes.length; r++) {
      const rc = e.recipes[r]; if (rc.out < 0 || !has(e, rc.a, rc.a === rc.b ? 2 * MIN_COMBINE : MIN_COMBINE) || !has(e, rc.b, MIN_COMBINE)) continue;
      const s = rc.value + rng.next() * 0.5; if (s > bs) { bs = s; br = r; }
    }
    if (br >= 0) { const r = e.recipes[br]; combineOption(e, sc, o, r.a, r.b, r.process); }
    if (w.terrain[c] >= TERRAIN.LAND) for (const st of e.inv) if (st.qty >= MIN_FUEL && w.materials[st.mat].props[P.FUEL] > 0.35) {
      const i = o.add(ACT.IGNITE, c, st.mat); o.set(i, C.WORTH, worthOf(e, st.mat)); o.set(i, C.RELIEF, o.state[S.COLD]); break;
    }
  }

  /* ── others in reach ── */
  const nr = sc.near(c, 1, near, e.id);
  for (let k = 0; k < Math.min(nr, 8); k++) e.percept.others.push(near[k]);
  const focal = Math.min(2, nr);
  for (let k = 0; k < focal; k++) {
    // First focal: the goal's subject if present; otherwise anyone within reach.
    let id = near[rng.int(nr)];
    if (k === 0 && e.goal && (e.goal.kind === GOAL.APPROACH || e.goal.kind === GOAL.HARM || e.goal.kind === GOAL.HEED)) for (let j = 0; j < nr; j++) if (near[j] === e.goal.ref) id = e.goal.ref;
    const x = sc.byId.get(id); if (!x) continue;
    seeing.push(concept(CK.ENTITY, id));
    const strike = o.add(ACT.STRIKE, x.cell, -1, id); social(o, strike, e, x, sc); o.set(strike, C.ABILITY, e.skill[ACT.STRIKE]);
    const adult = growth(e, sc.tick, w.cfg) >= 1 && growth(x, sc.tick, w.cfg) >= 1;
    if (adult && e.libido > 0.25 && !e.gestating) { const i = o.add(ACT.MATE, x.cell, -1, id); social(o, i, e, x, sc); }
    if (x.inv.length) {
      const st = x.inv[rng.int(x.inv.length)], i = o.add(ACT.SEIZE, x.cell, st.mat, id); social(o, i, e, x, sc);
      o.set(i, C.RELIEF, relief(e, w, st.mat)); o.set(i, C.WORTH, worthOf(e, st.mat)); o.set(i, C.AMOUNT, clamp01(st.qty / 4));
    }
    if (e.inv.length) {
      const st = e.inv[rng.int(e.inv.length)], i = o.add(ACT.GIVE, x.cell, st.mat, id); social(o, i, e, x, sc);
      o.set(i, C.WORTH, worthOf(e, st.mat)); o.set(i, C.RELIEF, relief(e, w, st.mat)); o.set(i, C.AMOUNT, clamp01(st.qty / 4));
      if (x.inv.length) {
        const wst = x.inv[rng.int(x.inv.length)];
        if (wst.mat !== st.mat && wst.qty >= MIN_SWAP && st.qty >= MIN_SWAP) {
          const j = o.add(ACT.SWAP, x.cell, st.mat, id);
          if (j >= 0) {
            o.mat2[j] = wst.mat; social(o, j, e, x, sc);
            o.set(j, C.RELIEF, relief(e, w, wst.mat) - relief(e, w, st.mat));
            o.set(j, C.WORTH, worthOf(e, wst.mat) - worthOf(e, st.mat));
          }
        }
      }
    }
  }

  /* ── signals ── */
  const listeners = sc.near(c, 5, near, e.id);
  for (let k = 0; k < Math.min(listeners, 4); k++) if (!e.percept.others.includes(near[k])) e.percept.others.push(near[k]);
  if (listeners > 0 && rng.chance(ph.talk)) signalOptions(e, sc, o, seeing, ACT.SIGNAL);
  if (rng.chance(0.12)) signalOptions(e, sc, o, seeing, ACT.INSCRIBE);

  /* ── going elsewhere ── */
  moveOptions(e, sc, o);

  /* ── practices: sequences this individual has come to treat as one thing ── */
  if (e.enacting) {
    const pr = e.practices.find(p => p.id === e.enacting!.id), st = pr?.steps[e.enacting.step];
    if (pr && st) tagPractice(o, st.act, st.mat, pr.id, pr.value, rng);
  }
  // A practice whose last step is done is only awaiting its outcome, so another may begin.
  if (e.practices.length && (!e.enacting || !e.practices.some(p => p.id === e.enacting!.id && e.enacting!.step < p.steps.length))) {
    const pr = e.practices[rng.int(e.practices.length)];
    tagPractice(o, pr.steps[0].act, pr.steps[0].mat, pr.id, pr.value, rng);
  }

  /* ── what someone's signal pointed to ── */
  if (e.heard && sc.tick - e.heard.tick < 60) {
    const h = e.heard, r = e.rel.get(h.from), weight = (r ? r.trust : 0.5) * (h.good >= 0 ? 1 : -1);
    const kind = conceptKind(h.concept), ref = conceptRef(h.concept);
    for (let i = 0; i < o.n; i++) {
      const hit = (kind === CK.ACT && o.act[i] === ref) || (kind === CK.MATERIAL && o.mat[i] === ref) || (kind === CK.ENTITY && o.other[i] === ref) || (o.act[i] === ACT.MOVE && o.cell[i] === h.cell);
      if (hit) { o.set(i, C.SIGNALLED, weight); o.heeds[i] = h.from; o.about[i] = h.concept; }
    }
  }
  if (e.goal) for (let i = 0; i < o.n; i++) o.set(i, C.GOAL, goalFit(e, o, i) * (0.4 + 0.6 * e.goal.urgency));
}

function tagPractice(o: OptionSet, act: number, mat: number, id: number, value: number, rng: Rng): void {
  let pick = -1, n = 0;
  for (let i = 0; i < o.n; i++) if (o.act[i] === act && (mat < 0 || o.mat[i] === mat) && rng.int(++n) === 0) pick = i;
  if (pick >= 0) { o.practice[pick] = id; o.set(pick, C.PRACTICE, 0.3 + value); }
}
const has = (e: Entity, mat: number, q: number): boolean => { for (const s of e.inv) if (s.mat === mat && s.qty >= q) return true; return false; };
/** A random stack of at least q, or null. */
function pickStack(stacks: Stack[], q: number, rng: Rng): Stack | null {
  let got: Stack | null = null, n = 0; for (const s of stacks) if (s.qty >= q && rng.int(++n) === 0) got = s; return got;
}

function combineOption(e: Entity, sc: Scene, o: OptionSet, a: number, b: number, process: number): void {
  if (process === PROCESS.SOAK && !sc.world.fresh[e.cell]) return;
  if (process === PROCESS.HEAT && sc.world.fire[e.cell] <= 0 && Math.max(sc.world.materials[a].props[P.FUEL], sc.world.materials[b].props[P.FUEL]) < 0.3) return;
  const i = o.add(ACT.COMBINE, e.cell, a); if (i < 0) return;
  o.mat2[i] = b; o.aux[i] = process;
  const lo = Math.min(a, b), hi = Math.max(a, b);
  const r = e.recipes.find(x => x.a === lo && x.b === hi && x.process === process);
  o.set(i, C.UNTRIED, r ? 0 : 1); o.set(i, C.WORTH, r ? r.value : 0); o.set(i, C.ABILITY, e.skill[ACT.COMBINE]);
  if (r && r.out >= 0) o.set(i, C.RELIEF, relief(e, sc.world, r.out));
}

function signalOptions(e: Entity, sc: Scene, o: OptionSet, seeing: number[], act: number): void {
  const rng = sc.rng;
  for (let t = 0; t < 2; t++) {
    let con = -1, cell = e.cell, good = 1, heedAct = -1;
    const roll = rng.int(5);
    if (roll === 0 && seeing.length) con = seeing[rng.int(seeing.length)];
    else if (roll === 1 && e.places.length) { const p = e.places[rng.int(e.places.length)]; con = p.concept; cell = p.cell; good = p.value >= 0 ? 1 : -1; }
    else if (roll === 2) { const d = worstDrive(e); con = concept(CK.DRIVE, d); good = -1; }
    else if (roll === 3 && e.rel.size) { // another individual, with what is felt about them
      let k = rng.int(e.rel.size); for (const [id, r] of e.rel) if (k-- === 0) { con = concept(CK.ENTITY, id); good = r.valence >= 0 ? 1 : -1; break; }
    } else if (roll === 4) { heedAct = rng.int(17); con = concept(CK.ACT, heedAct); good = rng.chance(0.5) ? 1 : -1; }
    if (con < 0) continue;
    const i = o.add(act, cell); if (i < 0) return;
    o.aux[i] = con; o.mat2[i] = good;
    o.set(i, C.DIST, 0); o.set(i, C.VALENCE, good); o.set(i, C.AMOUNT, clamp01(e.percept.others.length / 6));
    o.set(i, C.ABILITY, e.skill[act]);
  }
}

export function worstDrive(e: Entity): number {
  const d = [1 - e.energy, 1 - e.water, 1 - e.warmth, e.fatigue, 1 - e.health];
  let b = 0; for (let i = 1; i < d.length; i++) if (d[i] > d[b]) b = i;
  return b;
}

/** Cells away at which things can be made out now. */
export const sightOf = (e: Entity, w: IWorld): number => Math.max(1, Math.round(e.pheno.sight * (0.5 + 0.5 * w.climate.daylight)));

function moveOptions(e: Entity, sc: Scene, o: OptionSet): void {
  const w = sc.world, rng = sc.rng, size = w.size, cx = e.cell % size, cy = (e.cell / size) | 0;
  const sight = sightOf(e, w);
  const go = (cell: number, mat: number, other: number, rel: number, sure: number, serves = -1): number => {
    const d = Math.max(Math.abs((cell % size) - cx), Math.abs(((cell / size) | 0) - cy));
    const i = o.add(ACT.MOVE, cell, mat, other);
    o.set(i, C.RELIEF, rel * sure); o.set(i, C.DIST, clamp01(d / 14)); o.set(i, C.PLACEMEM, placeMemory(e, cell, size));
    if (mat >= 0) o.set(i, C.WORTH, worthOf(e, mat));
    if (i >= 0) o.serves[i] = serves;
    return i;
  };
  /* A handful of glances; the best seen thing in each of two impressions becomes a destination. */
  for (let look = 0; look < 2; look++) {
    let bc = -1, bm = -1, bv = -Infinity, br = 0, bs = -1;
    for (let k = 0; k < 7; k++) {
      const x = cx + rng.int(2 * sight + 1) - sight, y = cy + rng.int(2 * sight + 1) - sight;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const cell = y * size + x; if (cell === e.cell || !w.passable(cell)) continue;
      if (w.fresh[cell]) { const v = 1 - e.water; note(e, cell, concept(CK.PLACE, 0), 0.6, sc.tick, size); if (v > bv) { bv = v; bc = cell; bm = -1; br = v; bs = DRIVE.WATER; } }
      const f = rng.int(w.flora.length + 3);
      const mat = f < w.flora.length ? w.floraMat[f] : f === w.flora.length ? w.preyMat : -1;
      const amt = f < w.flora.length ? w.flora[f][cell] : f === w.flora.length ? w.prey[cell] : 0;
      if (mat >= 0 && amt > 0.4) {
        const v = relief(e, w, mat) * clamp01(amt / 2) + worthOf(e, mat) * 0.3;
        if (v > bv) { bv = v; bc = cell; bm = mat; br = relief(e, w, mat) * clamp01(amt / 2); bs = DRIVE.ENERGY; }
      } else if (f === w.flora.length + 2 && w.minerals.length) {
        const k = rng.int(w.minerals.length), m = w.mineralMat[k];
        if (w.minerals[k][cell] > 0.1) { const v = relief(e, w, m) + worthOf(e, m) * 0.3; if (v > bv) { bv = v; bc = cell; bm = m; br = relief(e, w, m); bs = -1; } }
      } else if (mat < 0) {
        const pl = w.piles.get(cell);
        if (pl && pl.stacks.length) { const st = pl.stacks[rng.int(pl.stacks.length)], v = relief(e, w, st.mat) + worthOf(e, st.mat); if (v > bv) { bv = v; bc = cell; bm = st.mat; br = relief(e, w, st.mat); bs = DRIVE.ENERGY; } }
        const su = w.structures.get(cell);
        if (su) { const v = o.state[S.COLD] * su.insulation; if (v > bv) { bv = v; bc = cell; bm = -1; br = v; bs = DRIVE.WARMTH; } }
      }
    }
    if (bc >= 0) go(bc, bm, -1, br, 1, bs);
  }
  /* Remembered places: the best for each pressing need, and one at random. */
  let bestP = -1, bestV = -Infinity;
  for (let i = 0; i < e.places.length; i++) {
    const p = e.places[i], v = placeRelief(e, w, p.concept) * p.confidence * (p.value >= 0 ? 1 : -1); if (v > bestV) { bestV = v; bestP = i; }
  }
  for (const pi of [bestP, e.places.length ? rng.int(e.places.length) : -1]) if (pi >= 0) {
    const p = e.places[pi]; if (p.cell === e.cell) continue;
    const m = conceptKind(p.concept) === CK.MATERIAL ? conceptRef(p.concept) : -1;
    const i = go(p.cell, m, -1, placeRelief(e, w, p.concept), p.confidence, m >= 0 ? DRIVE.ENERGY : conceptKind(p.concept) === CK.PLACE ? DRIVE.WATER : -1);
    if (i >= 0 && p.source >= 0) { o.heeds[i] = p.source; o.about[i] = p.concept; o.set(i, C.SIGNALLED, (e.rel.get(p.source)?.trust ?? 0.5) * (p.value >= 0 ? 1 : -1)); }
  }
  /* Toward and away from someone in view; the goal's subject if it is among them, else where it was last perceived. */
  const nv = sc.near(e.cell, sight, near, e.id), g = e.goal;
  const sought = g && (g.kind === GOAL.APPROACH || g.kind === GOAL.AVOID || g.kind === GOAL.HARM || g.kind === GOAL.HEED) ? g.ref : -1;
  const awayFrom = (cell: number): number => {
    const xx = cell % size, xy = (cell / size) | 0;
    return clamp(cy + Math.sign(cy - xy || rng.int(3) - 1) * 4, 0, size - 1) * size + clamp(cx + Math.sign(cx - xx || rng.int(3) - 1) * 4, 0, size - 1);
  };
  const flip = (i: number): void => { if (i >= 0) { for (const f of [C.VALENCE, C.FAMILIAR, C.STRENGTH, C.LIKENESS]) o.set(i, f, -o.get(i, f)); o.aux[i] = 1; } };
  let inView = false;
  if (nv > 0) {
    let id = near[rng.int(nv)];
    if (sought >= 0) for (let k = 0; k < nv; k++) if (near[k] === sought) { id = sought; inView = true; }
    const x = sc.byId.get(id)!, r = e.rel.get(id); if (r) r.seen = x.cell;
    if (x.cell !== e.cell) { const i = go(x.cell, -1, x.id, 0, 1); social(o, i, e, x, sc); }
    const away = awayFrom(x.cell);
    if (away !== e.cell && w.passable(away)) { const i = go(away, -1, x.id, 0, 1); social(o, i, e, x, sc); flip(i); }
  }
  if (sought >= 0 && !inView) {
    const r = e.rel.get(sought);
    if (r && r.seen === e.cell) r.seen = -1;
    if (r && r.seen >= 0) for (const back of [false, true]) {
      const cell = back ? awayFrom(r.seen) : r.seen; if (cell === e.cell || !w.passable(cell)) continue;
      const i = go(cell, -1, sought, 0, 1); o.set(i, C.VALENCE, r.valence); o.set(i, C.FAMILIAR, r.familiarity); if (back) flip(i);
    }
  }
  if (g && g.kind === GOAL.REACH && g.ref !== e.cell) go(g.ref, -1, -1, 0, 1);
  if (g && g.kind === GOAL.REMAIN && g.ref !== e.cell) go(g.ref, -1, -1, 0, 1);
  /* And simply somewhere. */
  for (let t = 0; t < 4; t++) {
    const x = cx + rng.int(13) - 6, y = cy + rng.int(13) - 6; if (x < 0 || y < 0 || x >= size || y >= size) continue;
    const cell = y * size + x; if (cell !== e.cell && w.passable(cell)) { const i = go(cell, -1, -1, 0, 1); o.set(i, C.UNTRIED, 1); break; }
  }
}
function placeRelief(e: Entity, w: IWorld, con: number): number {
  if (conceptKind(con) === CK.PLACE) return 1 - e.water;
  if (conceptKind(con) === CK.MATERIAL) return relief(e, w, conceptRef(con));
  return 0;
}
function note(e: Entity, cell: number, con: number, value: number, tick: number, size: number): void {
  // Water sources are only noted when none nearby is remembered, so one river does not fill the whole map of memory.
  for (const p of e.places) {
    if (p.concept !== con || p.source >= 0) continue; // a report is not confirmed by seeing water elsewhere
    const dx = (p.cell % size) - (cell % size), dy = ((p.cell / size) | 0) - ((cell / size) | 0);
    if (dx * dx + dy * dy < 36) { p.tick = tick; p.confidence = 1; return; }
  }
  notePlace(e, cell, con, value, tick, -1, 1);
}
function goalFit(e: Entity, o: OptionSet, i: number): number {
  const g = e.goal!, a = o.act[i], m = o.mat[i], x = o.other[i], rel = o.get(i, C.RELIEF), away = a === ACT.MOVE && o.aux[i] === 1;
  switch (g.kind) {
    case GOAL.DRIVE:
      switch (g.ref) {
        case DRIVE.ENERGY: return m >= 0 && (a === ACT.INGEST || a === ACT.GATHER || a === ACT.TAKE || a === ACT.MOVE) ? clamp(rel * 1.5, -1, 1) : 0;
        case DRIVE.WATER: return a === ACT.DRINK ? 1 : a === ACT.MOVE && o.serves[i] === DRIVE.WATER ? clamp01(rel) : 0;
        case DRIVE.WARMTH: return a === ACT.IGNITE ? 0.6 : a === ACT.MOVE && o.serves[i] === DRIVE.WARMTH ? clamp01(rel) : 0;
        case DRIVE.FATIGUE: case DRIVE.HEALTH: return a === ACT.REST ? 1 : 0;
        case DRIVE.LIBIDO: return a === ACT.MATE ? 1 : a === ACT.MOVE && x >= 0 && !away ? 0.4 : 0;
        case DRIVE.COMPANY: return a === ACT.MOVE && x >= 0 ? (away ? -0.6 : 0.6) : 0;
        default: return 0;
      }
    case GOAL.OBTAIN: return (a === ACT.GATHER || a === ACT.TAKE || a === ACT.SEIZE) && m === g.ref ? 1 : a === ACT.SWAP && o.mat2[i] === g.ref ? 1 : a === ACT.MOVE && m === g.ref ? 0.8 : (a === ACT.GIVE || a === ACT.PUT) && m === g.ref ? -0.6 : 0;
    case GOAL.APPROACH: return x === g.ref ? (a === ACT.MOVE ? (away ? -1 : 0.9) : a === ACT.STRIKE ? 0 : 0.3) : 0;
    case GOAL.AVOID: return x === g.ref ? (a === ACT.MOVE ? (away ? 1 : -1) : -0.4) : 0;
    case GOAL.HARM: return x === g.ref ? (a === ACT.STRIKE ? 1 : a === ACT.SEIZE ? 0.6 : a === ACT.MOVE ? (away ? -0.5 : 0.7) : a === ACT.GIVE ? -0.8 : 0) : 0;
    case GOAL.REACH: return a === ACT.MOVE && o.cell[i] === g.ref ? 1 : 0;
    case GOAL.EXPERIMENT: return a === ACT.COMBINE ? (o.get(i, C.UNTRIED) ? 1 : 0.1) : (a === ACT.INGEST || a === ACT.GATHER) && o.get(i, C.UNTRIED) ? 0.5 : 0;
    case GOAL.HEED: return o.heeds[i] === g.ref ? 1 : 0;
    case GOAL.REMAIN: return a === ACT.MOVE ? (o.cell[i] === g.ref ? 0.8 : -0.5) : e.cell === g.ref ? 0.2 : 0;
  }
  return 0;
}

/** Q(option) = (innate head + learned delta) · [state, hidden, candidate] */
export function evaluate(e: Entity, o: OptionSet): void {
  const g = e.genome, l = e.learned, s = o.state;
  for (let i = 0; i < o.n; i++) {
    const h = o.act[i] * FEAT_N, gh = G_HEAD + h; let q = 0;
    for (let k = 0; k < CO; k++) q += (g[gh + k] + l[h + k]) * s[k];
    const cb = i * CAND_N;
    for (let k = 0; k < CAND_N; k++) { const x = o.cand[cb + k]; if (x !== 0) q += (g[gh + CO + k] + l[h + CO + k]) * x; }
    o.q[i] = q;
  }
}
/** How much one candidate feature added to an option's value. */
export function contribution(e: Entity, o: OptionSet, i: number, f: number): number {
  const h = o.act[i] * FEAT_N + CO + f; return (e.genome[G_HEAD + h] + e.learned[h]) * o.get(i, f);
}
/** Value the entity's own head assigns to one act toward `x`, used when others propose something to it. */
export function valueToward(e: Entity, act: number, x: Entity, sc: Scene, o: OptionSet, reliefGain: number, worthGain: number): number {
  perceiveState(e, sc, o); o.n = 0;
  const i = o.add(act, x.cell, -1, x.id); social(o, i, e, x, sc);
  o.set(i, C.RELIEF, reliefGain); o.set(i, C.WORTH, worthGain);
  evaluate(e, o);
  return o.q[i];
}
