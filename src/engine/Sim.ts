/**
 * The world's inhabitants: bodies, the consequences of acts, and the scheduler.
 *
 * Every tick each living body metabolises; those not mid-act look around, choose and act. Nothing here
 * inspects the state of the population as a whole, except the declared computational cap on numbers.
 */
import { encode, fnv1a } from './core/codec.ts';
import { clamp, clamp01, dexp, sigmoid } from './core/math.ts';
import { Rng, hash32 } from './core/rng.ts';
import { ticksPerYear, type WorldConfig } from './config.ts';
import {
  ACT, ACT_COUNT, CAUSE, CK, DRIVE, EV, GOAL_COUNT, P, concept, conceptKind, conceptRef, ev,
  type DecisionRecord, type Entity, type EventSink, type ISim, type Intervention, type Recipe,
} from './types.ts';
import { World } from './world/World.ts';
import { BODY_N, C, CO, FEAT_N, G_CARE, G_HEAD, HEAD_N, S, express, founderGenome, likeness, recombine } from './mind/genome.ts';
import { MATURITY_YEARS, addInv, bestHeld, capacity, growth, held, massOf, removeInv, strengthOf, wornInsulation } from './mind/body.ts';
import { appraise, belief, consolidate, distort, fade, insert, notePlace, remember, STORY_MAX } from './mind/memory.ts';
import { MIN_COMBINE, MIN_SWAP, OptionSet, buildOptions, contribution, eatExpectation, evaluate, perceiveState, sightOf, valueToward, worstDrive, worthOf, type Scene } from './mind/options.ts';
import { choose, learnFrom, learnRecipe, maybeInvent, reconsider, standing, watch } from './mind/learn.ts';
import { LEX_MAX, associate, bestForm, fadeLexicon, inhibit, inventForm, mishear, readForm } from './social/language.ts';
import { fadeRelations, feel, relation } from './social/relations.ts';

export interface Strain { id: number; antigen: number; virulence: number; spread: number; born: number; from: number }

/** Bodily cost of performing each act, as a fraction of energy reserve for a unit-sized body. */
const EFFORT = new Float32Array(ACT_COUNT);
EFFORT[ACT.GATHER] = 0.003; EFFORT[ACT.TAKE] = 0.001; EFFORT[ACT.PUT] = 0.001; EFFORT[ACT.AFFIX] = 0.005; EFFORT[ACT.COMBINE] = 0.004;
EFFORT[ACT.GIVE] = 0.0005; EFFORT[ACT.SEIZE] = 0.007; EFFORT[ACT.STRIKE] = 0.008; EFFORT[ACT.SIGNAL] = 0.0008; EFFORT[ACT.INSCRIBE] = 0.0025;
EFFORT[ACT.MATE] = 0.006; EFFORT[ACT.SWAP] = 0.0005; EFFORT[ACT.IGNITE] = 0.002;
const DURATION = new Uint8Array(ACT_COUNT).fill(1);
DURATION[ACT.REST] = 4; DURATION[ACT.GATHER] = 2; DURATION[ACT.AFFIX] = 2; DURATION[ACT.COMBINE] = 2; DURATION[ACT.INSCRIBE] = 2;
const DECISIONS_KEPT = 14;

export class Sim implements ISim {
  readonly cfg: WorldConfig;
  readonly world: World;
  tick = 0;
  entities: Entity[] = [];
  readonly byId = new Map<number, Entity>();
  nextId = 1;
  nextPractice = 1;
  nextStrain = 1;
  interventions: { tick: number; what: Intervention }[] = [];
  decisionsMade = 0;
  strains = new Map<number, Strain>();
  /** matter leaving the world: food not turned into body, and waste of craft, decay in hand and fire */
  flows = { eaten: 0, lost: 0 };
  sink: EventSink | null = null;

  private rng: Rng;
  private readonly year: number;
  private readonly opt = new OptionSet();
  private readonly opt2 = new OptionSet();
  private readonly head: Int32Array;
  private nextIn = new Int32Array(256);
  private touched: number[] = [];
  private readonly nearBuf = new Int32Array(32);
  private readonly read = new Float64Array(2);
  private readonly ctx: number[] = [];
  private readonly scene: Scene;
  private capLogged = -1;

  constructor(cfg: WorldConfig, saved?: Record<string, unknown>) {
    this.cfg = cfg; this.year = ticksPerYear(cfg);
    this.rng = new Rng(hash32(cfg.seed, 0x5011), 7);
    const sink = (): EventSink | null => this.sink;
    this.world = saved ? World.restore(saved.world, sink) : new World(cfg, sink);
    this.head = new Int32Array(cfg.size * cfg.size).fill(-1);
    const self = this;
    this.scene = { world: this.world, get tick() { return self.tick; }, byId: this.byId, near: this.near.bind(this), get rng() { return self.rng; } };
    if (saved) this.load(saved);
    else { this.found(); if (cfg.historySeed) this.rng = new Rng(hash32(cfg.historySeed, 0x415), 11); }
    this.index();
  }

  /* ───────────── beginnings ───────────── */

  private found(): void {
    const { rng, cfg, world } = this, cells = world.habitableCells();
    if (!cells.length) return;
    const sites = cfg.founderSites > 0 ? cfg.founderSites : 1 + rng.int(7);
    const centre: number[] = [], shift: Float32Array[] = [];
    for (let s = 0; s < sites; s++) {
      centre.push(cells[rng.int(cells.length)]);
      const f = new Float32Array(BODY_N); for (let i = 0; i < BODY_N; i++) f[i] = rng.gauss() * cfg.founderVariation * 0.8; shift.push(f);
    }
    for (let n = 0; n < cfg.founders; n++) {
      const s = rng.int(sites), cx = centre[s] % cfg.size, cy = Math.floor(centre[s] / cfg.size);
      let cell = centre[s];
      for (let t = 0; t < 20; t++) {
        const x = cx + rng.int(9) - 4, y = cy + rng.int(9) - 4;
        if (x < 0 || y < 0 || x >= cfg.size || y >= cfg.size) continue;
        if (world.passable(y * cfg.size + x)) { cell = y * cfg.size + x; break; }
      }
      const g = founderGenome(rng, cfg, shift[s]);
      const e = this.embody(g, cell, 0, [-1, -1]);
      e.born = -Math.floor(rng.range(MATURITY_YEARS * 0.7, MATURITY_YEARS + 3) * this.year);
      e.mass = this.fullMass(e); e.energy = rng.range(0.6, 1); e.water = rng.range(0.6, 1); e.libido = rng.next() * 0.5;
      this.entities.push(e); this.byId.set(e.id, e);
    }
  }

  private embody(genome: Float32Array, cell: number, generation: number, parents: [number, number]): Entity {
    return {
      id: this.nextId++, born: this.tick, generation, parents, children: [], genome, pheno: express(genome, this.cfg),
      learned: new Float32Array(HEAD_N), cell, prevCell: cell,
      energy: 0.5, water: 0.7, warmth: 0.8, fatigue: 0.1, health: 1, stress: 0, libido: 0, curiosityLevel: 0.3, companyLevel: 0, kinLevel: 0,
      strain: -1, strainLoad: 0, immuneTo: [], gestating: null, inv: [], goal: null, goalLog: [], goalValue: new Float32Array(GOAL_COUNT),
      percept: { tick: this.tick, concepts: [], others: [] }, recent: [], long: [], stories: [], places: [], rel: new Map(), mats: new Map(),
      recipes: [], practices: [], lexC: new Int32Array(LEX_MAX), lexF: new Uint16Array(LEX_MAX), lexW: new Float32Array(LEX_MAX), lexN: 0,
      heard: null, enacting: null, act: ACT.REST, actMat: -1, actOther: -1, actCell: cell, busyUntil: this.tick, walking: 0, heeding: -1,
      harm: { cause: CAUSE.STARVATION, by: -1 }, shown: 0, shownAct: ACT.REST, shownMat: -1, shownRecipe: null, shownPractice: -1, using: null, mass: 0, trace: [], lastPhi: new Float32Array(FEAT_N), lastAct: -1, lastQ: 0, lastStanding: 0, pendingReward: 0,
      decisions: [], tally: new Float32Array(ACT_COUNT), skill: new Float32Array(ACT_COUNT),
    };
  }

  /** Matter in a well-grown body of this build and age, in units. */
  private fullMass(e: Entity): number { return 6 * e.pheno.size * growth(e, this.tick, this.cfg); }

  /* ───────────── time ───────────── */

  step(): void {
    this.world.step(this.tick);
    const list = this.entities, n = list.length;
    this.index();
    // A random start and a random direction each tick: any two bodies are equally likely to go first.
    const h = hash32(this.tick, this.cfg.seed), start = n ? (h >>> 1) % n : 0, back = (h & 1) === 1;
    for (let k = 0; k < n; k++) {
      const e = list[back ? (start + n - k) % n : (start + k) % n];
      if (e.health <= 0) continue;
      this.live(e);
      if (e.health <= 0) continue;
      if (e.walking > 0) this.walk(e);
      if (e.health > 0 && this.tick >= e.busyUntil && e.walking <= 0) this.decide(e);
    }
    this.bury();
    if (this.tick % this.cfg.ticksPerDay === 0) this.pruneStrains();
    this.tick++;
  }

  private index(): void {
    for (const c of this.touched) this.head[c] = -1;
    this.touched.length = 0;
    const list = this.entities;
    if (this.nextIn.length < list.length) this.nextIn = new Int32Array(list.length * 2);
    // Order within a cell is reshuffled every tick (random start and direction), so nobody is habitually noticed first.
    const n = list.length, h = hash32(this.tick, this.cfg.seed, 77), start = n ? (h >>> 1) % n : 0, back = (h & 1) === 1;
    for (let k = 0; k < n; k++) {
      const i = back ? (start + n - k) % n : (start + k) % n, c = list[i].cell; if (this.head[c] < 0) this.touched.push(c);
      this.nextIn[i] = this.head[c]; this.head[c] = i;
    }
  }
  /** Neighbours as of the start of the tick (those who have since moved are found where they were last seen). */
  private near(cell: number, radius: number, out: Int32Array, except: number): number {
    const size = this.cfg.size, cx = cell % size, cy = Math.floor(cell / size); let n = 0;
    for (let r = 0; r <= radius; r++) {
      // Each ring is walked from a different place every time, so no compass direction is favoured when attention runs out.
      const ring = r ? 8 * r : 1, from = r ? hash32(this.tick, cell, r) % ring : 0;
      for (let k = 0; k < ring; k++) {
        const j = (from + k) % ring, side = r ? (j / (2 * r)) | 0 : 0, t = r ? j % (2 * r) : 0;
        const x = cx + (side === 0 ? t - r : side === 1 ? r : side === 2 ? r - t : -r), y = cy + (side === 0 ? -r : side === 1 ? t - r : side === 2 ? r : r - t);
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        for (let i = this.head[y * size + x]; i >= 0; i = this.nextIn[i]) {
          const e = this.entities[i];
          if (e.id !== except && e.health > 0) { out[n++] = e.id; if (n >= out.length) return n; }
        }
      }
    }
    return n;
  }
  private within(a: Entity, b: Entity, r: number): boolean {
    const s = this.cfg.size;
    return Math.abs((a.cell % s) - (b.cell % s)) <= r && Math.abs(Math.floor(a.cell / s) - Math.floor(b.cell / s)) <= r;
  }

  /* ───────────── metabolism ───────────── */

  private hurt(e: Entity, amount: number, cause: number, by = -1): void {
    if (amount <= 0) return;
    e.health -= amount; e.harm.cause = cause; e.harm.by = by;
    e.stress = clamp01(e.stress + amount * 1.5);
  }

  private live(e: Entity): void {
    const w = this.world, ph = e.pheno, resting = e.act === ACT.REST && e.walking <= 0, day = this.cfg.ticksPerDay;
    const gr = growth(e, this.tick, this.cfg);
    e.energy -= 0.0015 * ph.metabolism * (resting ? 0.75 : 1) * (0.8 + 0.2 * ph.size) * (gr < 1 ? 1.15 : 1) * (1 + ph.sight * 0.02);
    e.water -= 0.0038;
    e.fatigue = clamp01(e.fatigue + (resting ? -0.02 : 0.0022));
    e.stress *= 0.994;
    e.curiosityLevel = clamp01(e.curiosityLevel + 0.0008);
    if (gr >= 1 && e.energy > 0.45) e.libido = clamp01(e.libido + 0.0011);

    const felt = w.feltTemperature(e.cell), worn = wornInsulation(e, w);
    const cold = (ph.comfort - 12 - felt) * (1 - worn), hot = felt - (ph.comfort + 15) + worn * 4;
    if (cold > 0) { e.warmth -= 0.0011 * cold * (1.1 - 0.2 * ph.size); e.energy -= 0.00004 * cold; }
    else if (hot > 0) { e.warmth -= 0.001 * hot; e.water -= 0.0003 * hot; }
    else e.warmth += 0.02;
    e.warmth = clamp01(e.warmth);

    if (e.energy <= 0) { e.energy = 0; this.hurt(e, 0.004, CAUSE.STARVATION); }
    if (e.water <= 0) { e.water = 0; this.hurt(e, 0.009, CAUSE.THIRST); }
    if (e.warmth <= 0.1) this.hurt(e, 0.004, CAUSE.EXPOSURE);
    if (w.fire[e.cell] > 1.5 && this.rng.chance(0.25)) { this.hurt(e, 0.05, CAUSE.FIRE); e.busyUntil = this.tick; }
    const st = w.climate.storm;
    if (st) {
      const x = e.cell % this.cfg.size, y = Math.floor(e.cell / this.cfg.size);
      if ((x - st.x) * (x - st.x) + (y - st.y) * (y - st.y) < st.r * st.r && this.rng.chance(0.004 * st.power)) {
        const cover = w.structures.get(e.cell); this.hurt(e, 0.15 * st.power * (1 - 0.8 * clamp01(cover ? cover.hardness * cover.mass * 0.2 : 0)), CAUSE.STORM);
      }
    }
    if (e.strain >= 0) this.sicken(e);
    if (e.energy > 0.25 && e.water > 0.2 && e.health < 1) e.health = Math.min(1, e.health + 0.0009 * (resting ? 2 : 1));
    if (e.gestating) this.gestate(e);
    if ((this.tick + e.id) % day === 0) this.daily(e, worn, cold);
  }

  private daily(e: Entity, worn: number, cold: number): void {
    fade(e); fadeLexicon(e); fadeRelations(e, this.tick);
    const mats = this.world.materials;
    for (let i = e.inv.length - 1; i >= 0; i--) {
      const s = e.inv[i], lost = s.qty * mats[s.mat].props[P.DECAY] * 0.05;
      s.qty -= lost; this.flows.lost += lost;
      if (s.qty < 0.02) { this.flows.lost += s.qty; e.inv.splice(i, 1); }
      else if (cold > -2 && worn > 0.1 && mats[s.mat].props[P.INSULATION] > 0.25) appraise(belief(e, s.mat), mats[s.mat].props[P.INSULATION] * clamp01((cold + 6) / 15) * 0.6);
    }
    if (cold > 0) { const st = this.world.structures.get(e.cell); if (st && st.insulation > 0.1 && st.stacks.length) appraise(belief(e, st.stacks[0].mat), st.insulation * 0.6); }
    for (let a = 0; a < ACT_COUNT; a++) e.skill[a] *= 0.998;
    const frac = (this.tick - e.born) / (e.pheno.lifespan * this.year);
    if (frac > 0.6 && this.rng.chance(0.01 * dexp((frac - 1) * 8))) { e.health = 0; e.harm.cause = CAUSE.AGE; e.harm.by = -1; }
  }

  private sicken(e: Entity): void {
    const s = this.strains.get(e.strain); if (!s) { e.strain = -1; return; }
    e.strainLoad += 0.004 * (0.6 + 0.8 * e.pheno.immunity);
    this.hurt(e, 0.0042 * s.virulence * Math.min(1, e.strainLoad * 2) * (1.2 - e.pheno.immunity), CAUSE.DISEASE);
    e.energy = Math.max(0, e.energy - 0.0008 * s.virulence);
    if (e.strainLoad >= 1) { e.immuneTo.push(s.antigen); if (e.immuneTo.length > 10) e.immuneTo.shift(); e.strain = -1; e.strainLoad = 0; }
  }
  private expose(e: Entity, s: Strain, from: number, dose: number): void {
    if (e.strain >= 0 || !this.rng.chance(s.spread * dose * (1.1 - 0.6 * e.pheno.immunity))) return;
    for (const a of e.immuneTo) if (Math.abs(a - s.antigen) < 0.12) return;
    let caught = s;
    if (this.rng.chance(0.015)) caught = this.newStrain(s);
    e.strain = caught.id; e.strainLoad = 0.02;
    this.sink?.(ev(EV.INFECTED, this.tick, e.id, from, e.cell, { n: caught.id }));
  }
  private newStrain(p: Strain | null): Strain {
    const r = this.rng;
    const s: Strain = p
      ? { id: this.nextStrain++, antigen: p.antigen + r.gauss() * 0.1, virulence: clamp(p.virulence + r.gauss() * 0.12, 0.02, 1.2), spread: clamp(p.spread + r.gauss() * 0.05, 0.01, 0.6), born: this.tick, from: p.id }
      : { id: this.nextStrain++, antigen: r.next() * 10, virulence: r.next() * r.next() * 1.2, spread: 0.02 + r.next() * r.next() * 0.35, born: this.tick, from: -1 };
    this.strains.set(s.id, s);
    return s;
  }
  private pruneStrains(): void {
    if (!this.strains.size) return;
    const live = new Set<number>(); for (const e of this.entities) if (e.strain >= 0) live.add(e.strain);
    for (const id of this.strains.keys()) if (!live.has(id)) this.strains.delete(id);
  }
  private spillover(e: Entity, risk: number): void {
    if (e.strain < 0 && this.rng.chance(risk * this.cfg.hazard)) {
      const s = this.newStrain(null);
      e.strain = s.id; e.strainLoad = 0.02;
      this.sink?.(ev(EV.OUTBREAK, this.tick, e.id, -1, e.cell, { n: s.id }));
    }
  }

  private gestate(e: Entity): void {
    const g = e.gestating!;
    const feed = Math.max(0, Math.min(0.0011, e.energy * 0.01)); e.energy -= feed; g.energy += feed;
    if (this.tick < g.until) return;
    e.gestating = null;
    if (g.energy < 0.12) return; // not enough was available to carry it through
    const p = this.byId.get(g.other);
    const child = this.embody(g.genome, e.cell, Math.max(e.generation, p?.generation ?? 0) + 1, [e.id, g.other]);
    child.energy = clamp01(g.energy * 1.6);
    // The newborn's matter is the carrier's own, to be made good by eating.
    child.mass = Math.min(this.fullMass(child), e.mass * 0.4); e.mass -= child.mass;
    e.energy = Math.max(0, e.energy - 0.08); e.fatigue = clamp01(e.fatigue + 0.3);
    this.entities.push(child); this.byId.set(child.id, child);
    e.children.push(child.id); p?.children.push(child.id);
    this.sink?.(ev(EV.BIRTH, this.tick, child.id, e.id, e.cell, { m: g.other, n: child.generation }));
    if (e.health < 0.4 && this.rng.chance(0.15)) this.hurt(e, 1, CAUSE.BIRTHING);
  }

  private bury(): void {
    let dead = false;
    for (const e of this.entities) if (e.health <= 0) {
      dead = true;
      const w = this.world;
      for (const s of e.inv) w.addPile(e.cell, s.mat, s.qty, -1, this.tick);
      w.addPile(e.cell, w.remainsMat, e.mass, -1, this.tick);
      this.byId.delete(e.id);
      const c = e.harm;
      this.sink?.(ev(EV.DEATH, this.tick, e.id, c.cause === CAUSE.VIOLENCE ? c.by : -1, e.cell, { m: c.cause, q: this.tick - e.born }));
      if (c.cause === CAUSE.VIOLENCE) this.sink?.(ev(EV.KILL, this.tick, c.by, e.id, e.cell));
    }
    if (!dead) return;
    this.entities = this.entities.filter(e => e.health > 0);
    if (!this.entities.length) this.sink?.(ev(EV.EXTINCTION, this.tick));
  }

  /* ───────────── movement ───────────── */

  private walk(e: Entity): void {
    const w = this.world, size = this.cfg.size;
    let steps = Math.floor(e.pheno.speed); if (this.rng.chance(e.pheno.speed - steps)) steps++;
    if (e.fatigue > 0.9 && this.rng.chance(0.5)) steps = 0;
    e.prevCell = e.cell;
    while (steps-- > 0 && e.walking > 0) {
      const cx = e.cell % size, cy = Math.floor(e.cell / size), tx = e.actCell % size, ty = Math.floor(e.actCell / size);
      const here = Math.sqrt((tx - cx) * (tx - cx) + (ty - cy) * (ty - cy));
      let best = -1, bs = Infinity;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const c = y * size + x; if (!w.passable(c)) continue;
        const d = Math.sqrt((tx - x) * (tx - x) + (ty - y) * (ty - y)); if (d > here + 0.5) continue;
        const s = d + w.moveCost(e.cell, c) * 0.35 + this.rng.next() * 0.1;
        if (s < bs) { bs = s; best = c; }
      }
      if (best < 0) { e.walking = 0; break; }
      const load = massOf(e, w) / capacity(e, this.tick, this.cfg);
      e.energy = Math.max(0, e.energy - 0.0011 * w.moveCost(e.cell, best) * (0.7 + 0.5 * load) * (0.7 + 0.3 * e.pheno.speed)); e.fatigue = clamp01(e.fatigue + 0.0012);
      e.cell = best; w.tread(best); e.walking--;
      if (e.cell === e.actCell) e.walking = 0;
    }
  }

  /* ───────────── deciding ───────────── */

  private decide(e: Entity): void {
    const w = this.world, t = this.tick, rng = this.rng, o = this.opt;
    this.meet(e);
    if (e.health <= 0) return;

    perceiveState(e, this.scene, o);
    const load = o.state[S.LOAD];
    const stand = standing(e, load);
    const first = e.lastAct < 0;
    const reward = first ? 0 : clamp(e.pendingReward + 4 * (stand - e.lastStanding) + 0.02 * stand, -2, 2);
    this.verifyHearsay(e);
    if (e.goal) e.goal.reward += reward;
    if (!first) this.credit(e, reward); // before looking round again: it concerns those present when the act was chosen
    reconsider(e, w, t, rng);
    buildOptions(e, this.scene, o);
    evaluate(e, o);
    const i = choose(o, e.pheno.temperature * (1 + 0.6 * e.stress), rng);

    if (!first) {
      const delta = learnFrom(e, reward, o.q[i]);
      e.shown = clamp(reward, -1, 1); e.shownAct = e.lastAct; e.shownMat = e.actMat; e.shownRecipe = e.using; e.shownPractice = -1; e.using = null;
      const con = e.actMat >= 0 ? concept(CK.MATERIAL, e.actMat) : e.actOther >= 0 ? concept(CK.ENTITY, e.actOther) : concept(CK.ACT, e.lastAct);
      if (Math.abs(reward) > 0.03) remember(e, t, e.lastAct, con, e.actOther, e.cell, reward, reward - delta, e.id);
      if (Math.abs(reward) > 0.12) notePlace(e, e.cell, con, clamp(reward, -1, 1), t, -1, 1);
      const d = e.decisions[e.decisions.length - 1]; if (d) d.reward = reward;
      maybeInvent(e, delta, t, rng, () => this.nextPractice++, this.sink);
    }
    /* what others nearby are visibly doing */
    const ob = e.percept.others;
    if (ob.length) { const x = this.byId.get(ob[rng.int(ob.length)]); if (x && x.lastAct >= 0) watch(e, x, o, t, rng, () => this.nextPractice++, this.sink); }

    this.record(e, o, i);
    e.lastAct = o.act[i]; e.lastQ = o.q[i]; e.lastStanding = stand; e.pendingReward = 0;
    e.lastPhi.set(o.state, 0); for (let k = 0; k < FEAT_N - CO; k++) e.lastPhi[CO + k] = o.get(i, k);
    this.decisionsMade++;
    this.advancePractice(e, o, i, reward);
    this.act(e, o, i);
  }

  /** Outcomes colour the people involved in producing them, for better or worse. */
  private credit(e: Entity, reward: number): void {
    if (e.heeding >= 0) {
      const r = relation(e, e.heeding, this.tick);
      feel(r, reward * 0.15, this.tick);
      e.heeding = -1;
    }
    for (let k = 0; k < Math.min(3, e.percept.others.length); k++) {
      const r = e.rel.get(e.percept.others[k]); if (r) feel(r, reward * 0.02, r.last);
    }
  }

  private record(e: Entity, o: OptionSet, chosen: number): void {
    let top = -1, second = -1, third = -1;
    for (let k = 0; k < o.n; k++) {
      if (top < 0 || o.p[k] > o.p[top]) { third = second; second = top; top = k; }
      else if (second < 0 || o.p[k] > o.p[second]) { third = second; second = k; }
      else if (third < 0 || o.p[k] > o.p[third]) third = k;
    }
    const keep = [top, second, third].filter(k => k >= 0);
    if (!keep.includes(chosen)) keep.push(chosen);
    const rec: DecisionRecord = {
      tick: this.tick, chosen: keep.indexOf(chosen), goal: e.goal ? e.goal.kind : -1, goalRef: e.goal ? e.goal.ref : -1, explored: chosen !== top, reward: 0,
      options: keep.map(k => ({ act: o.act[k], mat: o.mat[k], other: o.other[k], cell: o.cell[k], q: o.q[k], p: o.p[k] })),
    };
    e.decisions.push(rec); if (e.decisions.length > DECISIONS_KEPT) e.decisions.shift();
  }

  private advancePractice(e: Entity, o: OptionSet, i: number, reward: number): void {
    // `reward` belongs to the step taken last time, so a practice is judged one decision after its final step.
    if (e.enacting) {
      const run = e.enacting, pr = e.practices.find(p => p.id === run.id); run.gain += reward;
      if (!pr) e.enacting = null;
      else if (run.step >= pr.steps.length) { pr.uses++; pr.value += (clamp(run.gain, -1, 1) - pr.value) * 0.25; e.shownPractice = pr.id; e.enacting = null; }
      else if (o.practice[i] !== pr.id) { pr.value += (clamp(run.gain, -1, 1) - pr.value) * 0.1; e.enacting = null; }
      else run.step++;
    }
    if (!e.enacting && o.practice[i] >= 0) e.enacting = { id: o.practice[i], step: 1, gain: 0 };
    e.trace.push({ act: o.act[i], mat: o.mat[i] }); if (e.trace.length > 5) e.trace.shift();
  }

  /** Being near others: exposure, contagion, danger, and any mark left here. */
  private meet(e: Entity): void {
    const rng = this.rng, w = this.world, n = this.near(e.cell, 2, this.nearBuf, e.id);
    let kin = 0, kn = 0;
    const s = e.strain >= 0 ? this.strains.get(e.strain) : undefined;
    for (let k = 0; k < n; k++) {
      const x = this.byId.get(this.nearBuf[k])!;
      const l = likeness(e.pheno, x.pheno); if (l > 0) { kin += l * 0.5 * (x.health + x.energy); kn++; }
      if (k < 5) { const r = relation(e, x.id, this.tick); r.familiarity += 0.02 * (1 - r.familiarity); r.last = this.tick; r.seen = x.cell; }
      if (s && this.within(e, x, 1)) this.expose(x, s, e.id, 0.35);
    }
    e.kinLevel += ((kn ? kin / kn : 0) - e.kinLevel) * 0.3;
    e.companyLevel += (Math.min(1, n / 5) - e.companyLevel) * 0.15;

    const danger = w.predators[e.cell];
    if (danger > 0.01 && rng.chance(danger * 0.012 / (1 + 0.5 * n))) {
      const cover = w.structures.get(e.cell), guard = clamp01(cover ? cover.hardness * Math.min(1, cover.mass / 6) : 0);
      const weapon = bestHeld(e, w, P.SHARPNESS, P.HARDNESS).power;
      const dmg = rng.range(0.1, 0.65) / (e.pheno.size * growth(e, this.tick, this.cfg)) * (1 - 0.7 * guard) * (1 - 0.5 * weapon);
      this.hurt(e, dmg, CAUSE.PREDATOR);
      notePlace(e, e.cell, concept(CK.BAD, 0), -1, this.tick, -1, 1);
      this.sink?.(ev(EV.PREDATION, this.tick, e.id, -1, e.cell, { q: dmg }));
    }
    const mk = w.marks.get(e.cell);
    if (mk && mk.author !== e.id && rng.chance(0.3)) {
      this.context(e, e.cell, null, -1);
      const got = this.interpret(e, mk.form, mk.author, e.cell, 0);
      this.sink?.(ev(EV.READ, this.tick, e.id, mk.author, e.cell, { n: mk.form, m: got }));
    }
  }

  /** Having gone where someone pointed, see whether what they indicated is there. */
  private verifyHearsay(e: Entity): void {
    const size = this.cfg.size, cx = e.cell % size, cy = Math.floor(e.cell / size);
    for (const p of e.places) {
      if (p.source < 0) continue;
      if (Math.abs((p.cell % size) - cx) > 1 || Math.abs(Math.floor(p.cell / size) - cy) > 1) continue;
      const there = this.present(p.concept, p.cell);
      if (there === null) { p.source = -1; continue; }
      const r = e.rel.get(p.source);
      if (r) { r.trust += there ? 0.2 * (1 - r.trust) : -0.2 * r.trust; if (!there) feel(r, -0.05, this.tick); }
      p.source = -1; if (!there) p.confidence = 0; else p.confidence = 1;
    }
  }
  private present(con: number, cell: number): boolean | null {
    const w = this.world, ref = conceptRef(con);
    if (conceptKind(con) === CK.PLACE) return w.fresh[cell] === 1;
    if (conceptKind(con) === CK.ENTITY) { const x = this.byId.get(ref); return x ? x.cell === cell : false; }
    if (conceptKind(con) !== CK.MATERIAL) return null;
    const m = w.materials[ref]; if (!m) return false;
    if (m.origin === 'flora' && w.flora[m.source][cell] > 0.2) return true;
    if (ref === w.preyMat && w.prey[cell] > 0.1) return true;
    if (m.origin === 'mineral' && w.minerals[m.source][cell] > 0.05) return true;
    return !!w.piles.get(cell)?.stacks.some(s => s.mat === ref) || !!w.structures.get(cell)?.stacks.some(s => s.mat === ref);
  }

  /* ───────────── acting ───────────── */

  private act(e: Entity, o: OptionSet, i: number): void {
    const a = o.act[i], w = this.world, t = this.tick, rng = this.rng;
    e.act = a; e.actMat = o.mat[i]; e.actOther = o.other[i]; e.actCell = o.cell[i]; e.prevCell = e.cell;
    e.busyUntil = t + DURATION[a]; e.walking = 0;
    e.tally[a]++;
    const grow = growth(e, t, this.cfg), able = (0.5 + 0.5 * grow) * (1 - 0.4 * e.fatigue) * (0.4 + 0.6 * e.health);
    e.energy = Math.max(0, e.energy - EFFORT[a]); e.fatigue = clamp01(e.fatigue + EFFORT[a] * 0.8);
    // "Heeding" is only claimed when the signal itself raised the value of this act, not when it merely coincided.
    if (o.heeds[i] >= 0 && o.heeds[i] !== e.id && contribution(e, o, i, C.SIGNALLED) > 0.02) {
      const r = relation(e, o.heeds[i], t); r.heeded++; e.heeding = o.heeds[i];
      this.sink?.(ev(EV.HEED, t, e.id, o.heeds[i], e.cell, { m: o.about[i], n: a }));
    }
    const x = e.actOther >= 0 ? this.byId.get(e.actOther) : undefined;
    const reach = x && x.health > 0 && this.within(e, x, 1);

    switch (a) {
      case ACT.REST: consolidate(e, rng); break;
      case ACT.MOVE: if (e.actCell !== e.cell) e.walking = 6; break;
      case ACT.GATHER: this.gather(e, o.aux[i], able); break;
      case ACT.INGEST: this.ingest(e, e.actMat, grow); break;
      case ACT.DRINK: if (w.fresh[e.cell]) { e.water = clamp01(e.water + 0.5); this.spillover(e, 0.000015); } break;
      case ACT.TAKE: this.take(e, o.aux[i] === 1); break;
      case ACT.PUT: {
        const q = removeInv(e, e.actMat, Math.max(1, held(e, e.actMat) * rng.next()));
        if (q > 0) { const was = w.piles.get(e.cell)?.depositor ?? -1; w.addPile(e.cell, e.actMat, q, e.id, t); this.noteMatter(e, e.actMat); this.sink?.(ev(EV.PUT, t, e.id, was, e.cell, { m: e.actMat, q })); }
        break;
      }
      case ACT.AFFIX: {
        const q = removeInv(e, e.actMat, 1 + rng.next());
        if (q > 0) { const was = w.structures.get(e.cell)?.maker ?? -1; w.affix(e.cell, e.actMat, q, e.id, t); this.noteMatter(e, e.actMat); this.sink?.(ev(EV.AFFIX, t, e.id, was, e.cell, { m: e.actMat, q })); }
        break;
      }
      case ACT.COMBINE: this.combine(e, e.actMat, o.mat2[i], o.aux[i]); break;
      case ACT.IGNITE: {
        const f = w.materials[e.actMat].props[P.FUEL], q = removeInv(e, e.actMat, 1), cold = 1 - e.warmth;
        if (w.ignite(e.cell, f * q)) { this.flows.lost += q; if (cold > 0.2) appraise(belief(e, e.actMat), cold * f); }
        else addInv(e, e.actMat, q); // it did not take
        break;
      }
      case ACT.SIGNAL: this.signal(e, o.aux[i], o.cell[i], o.mat2[i]); break;
      case ACT.INSCRIBE: { w.mark(e.cell, this.utter(e, o.aux[i]), e.id, t); this.sink?.(ev(EV.MARK, t, e.id, -1, e.cell, { n: w.marks.get(e.cell)?.form ?? -1, m: o.aux[i] })); break; }
      case ACT.GIVE: if (reach) this.give(e, x!); break;
      case ACT.SWAP: if (reach) this.swap(e, x!, o.mat2[i]); break;
      case ACT.SEIZE: if (reach) this.seize(e, x!); break;
      case ACT.STRIKE: if (reach) this.strike(e, x!); break;
      case ACT.MATE: if (reach) this.mate(e, x!); break;
    }
    e.skill[a] += (1 - e.skill[a]) * 0.003;
  }

  private room(e: Entity, mat: number): number {
    const d = 0.3 + this.world.materials[mat].props[P.DENSITY];
    return Math.max(0, (capacity(e, this.tick, this.cfg) - massOf(e, this.world)) / d);
  }

  private gather(e: Entity, kind: number, able: number): void {
    const w = this.world, mineral = kind >= 200;
    const tool = mineral ? bestHeld(e, w, P.HARDNESS, P.TOUGHNESS) : bestHeld(e, w, P.SHARPNESS, P.HARDNESS);
    const tm = tool.mat, tp = tool.power, effort = Math.min(able * (0.8 + 0.6 * e.skill[ACT.GATHER]), this.room(e, e.actMat));
    if (effort <= 0.01) return;
    const q = mineral ? w.gatherMineral(e.cell, kind - 200, effort, tp) : kind === 100 ? w.gatherPrey(e.cell, effort, tp) : w.gatherFlora(e.cell, kind, effort, tp);
    addInv(e, e.actMat, q);
    if (kind === 100) this.spillover(e, 0.0001);
    if (tm >= 0 && tp > 0.2 && q > 0) appraise(belief(e, tm), 0.7 * tp);
    if (q > 0 && !e.mats.has(e.actMat)) this.novel(e, 0.3);
    if (q > 0) { belief(e, e.actMat); this.noteMatter(e, e.actMat); }
    else for (const p of e.places) if (p.cell === e.cell && p.concept === concept(CK.MATERIAL, e.actMat)) p.confidence *= 0.3;
  }
  /** Where some matter is, and how good that is. */
  private noteMatter(e: Entity, mat: number): void {
    notePlace(e, e.cell, concept(CK.MATERIAL, mat), clamp(eatExpectation(e, this.world, mat) + worthOf(e, mat) + 0.05, -1, 1), this.tick, -1, 1);
  }
  private novel(e: Entity, size: number): void {
    e.pendingReward += e.genome[G_CARE + DRIVE.NOVELTY] * size * 0.5;
    e.curiosityLevel = clamp01(e.curiosityLevel - size);
  }

  private ingest(e: Entity, mat: number, grow: number): void {
    const w = this.world, p = w.materials[mat].props, q = removeInv(e, mat, 1); if (q <= 0) return;
    // Part of a meal becomes body while there is growing or mending to do; that part gives no energy.
    const built = Math.min(q * 0.35, Math.max(0, this.fullMass(e) - e.mass)); e.mass += built; this.flows.eaten += q - built;
    const need = 1 - e.energy, gain = p[P.NUTRITION] * (q - built) * 0.8 / (e.pheno.size * (0.4 + 0.6 * grow));
    e.energy = clamp01(e.energy + gain); e.water = clamp01(e.water + 0.04 * q);
    const tox = Math.max(0, p[P.TOXICITY] - 0.12), dose = tox * tox * q * 0.45;
    if (dose > 0.002) this.hurt(e, dose, CAUSE.POISON);
    const felt = clamp(p[P.NUTRITION] * (0.4 + 0.8 * need) - tox * tox * 4, -1, 1), b = belief(e, mat);
    if (b.eaten < 1) this.novel(e, 0.15);
    b.eaten++; b.eat += (felt - b.eat) * Math.max(0.15, 1 / b.eaten);
    if (mat === w.preyMat || mat === w.remainsMat) this.spillover(e, mat === w.remainsMat ? 0.002 : 0.0002);
  }

  private take(e: Entity, fixed: boolean): void {
    const w = this.world, mat = e.actMat, want = Math.min(2, this.room(e, mat)); if (want <= 0.01) return;
    const src = fixed ? w.structures.get(e.cell) : w.piles.get(e.cell); if (!src) return;
    const owner = fixed ? (src as { maker: number }).maker : (src as { depositor: number }).depositor;
    const q = fixed ? w.dismantle(e.cell, mat, want, strengthOf(e, this.tick, this.cfg) * (1 + bestHeld(e, w, P.HARDNESS, P.TOUGHNESS).power)) : w.takePile(e.cell, mat, want);
    if (q <= 0) return;
    addInv(e, mat, q); if (!e.mats.has(mat)) { this.novel(e, 0.2); belief(e, mat); }
    if (fixed) this.sink?.(ev(EV.DISMANTLE, this.tick, e.id, owner, e.cell, { m: mat, q }));
    if (owner >= 0 && owner !== e.id) {
      if (!fixed) this.sink?.(ev(EV.TAKE_OTHERS, this.tick, e.id, owner, e.cell, { m: mat, q }));
      const x = this.byId.get(owner);
      if (x && this.within(e, x, 3)) { // the one who left it sees it go, and minds as much as they valued it
        feel(relation(x, e.id, this.tick), -this.regard(x, mat) * Math.min(1, q) * 0.4, this.tick);
      }
    }
  }
  /** What having some of a material is worth to someone right now. */
  private regard(e: Entity, mat: number): number { return clamp(eatExpectation(e, this.world, mat) * (0.25 + 1.6 * (1 - e.energy)) + worthOf(e, mat), -1, 1); }

  private combine(e: Entity, a: number, b: number, process: number): void {
    const w = this.world, t = this.tick;
    if (held(e, a) < (a === b ? 2 : 1) * MIN_COMBINE) return;
    const fromPile = a !== b && held(e, b) < MIN_COMBINE;
    const qa = removeInv(e, a, 0.5);
    const qb = fromPile ? w.takePile(e.cell, b, 0.5) : removeInv(e, b, 0.5);
    if (qb < 0.1) { addInv(e, a, qa); if (qb > 0) addInv(e, b, qb); return; }
    const out = w.combine(a, b, process, e.id, t, w.fire[e.cell] > 0);
    const lo = Math.min(a, b), hi = Math.max(a, b);
    e.using = { a: lo, b: hi, process };
    if (out < 0) { addInv(e, a, qa * 0.85); addInv(e, b, qb * 0.85); this.flows.lost += (qa + qb) * 0.15; }
    else {
      const eff = Math.min(1, 0.65 + 0.35 * e.skill[ACT.COMBINE] + 0.1 * this.rng.next()); addInv(e, out, (qa + qb) * eff); this.flows.lost += (qa + qb) * (1 - eff);
    }
    const rec: Recipe = { a: lo, b: hi, process, out, value: out < 0 ? -0.1 : 0, uses: 0, from: -1, tick: t };
    const fresh = learnRecipe(e, rec), r = e.recipes.find(x => x.a === lo && x.b === hi && x.process === process);
    if (r) { r.uses++; r.tick = t; if (out >= 0) { belief(e, out); r.value += (this.regard(e, out) - r.value) * 0.35; } }
    if (fresh) { this.novel(e, out >= 0 ? 0.6 : 0.15); if (out >= 0) this.sink?.(ev(EV.RECIPE_LEARNED, t, e.id, -1, e.cell, { m: out })); }
  }

  /* ───────────── between individuals ───────────── */

  private give(e: Entity, x: Entity): void {
    const mat = e.actMat, q = removeInv(e, mat, Math.min(this.room(x, mat), 0.5 + this.rng.next() * 1.5)); if (q <= 0) return;
    const felt = this.regard(x, mat) * Math.min(1, q);
    addInv(x, mat, q);
    const r = relation(x, e.id, this.tick), s = relation(e, x.id, this.tick);
    feel(r, felt * 0.5, this.tick); r.balance -= q; s.balance += q;
    remember(x, this.tick, ACT.GIVE, concept(CK.MATERIAL, mat), e.id, x.cell, felt, 0, e.id);
    this.sink?.(ev(EV.GIVE, this.tick, e.id, x.id, e.cell, { m: mat, q }));
  }

  private swap(e: Entity, x: Entity, want: number): void {
    const mat = e.actMat, q = Math.min(held(e, mat), 1), q2 = Math.min(held(x, want), 1); if (q < MIN_SWAP || q2 < MIN_SWAP) return;
    const gx = this.regard(x, mat) * q - this.regard(x, want) * q2, ge = this.regard(e, want) * q2 - this.regard(e, mat) * q;
    // The one asked weighs the offer and the asker; its general reluctance to start such things does not enter.
    const start = ACT.SWAP * FEAT_N + S.BIAS, inclination = valueToward(x, ACT.SWAP, e, this.scene, this.opt2, 0, gx) - x.genome[G_HEAD + start] - x.learned[start];
    const facts = { m: mat, q, m2: want, q2 };
    if (!this.rng.chance(sigmoid((gx + 0.5 * inclination) / (0.5 * x.pheno.temperature)))) { this.sink?.(ev(EV.SWAP_REFUSED, this.tick, e.id, x.id, e.cell, facts)); return; }
    const worthGiven = this.regard(e, want), worthGivenX = this.regard(x, mat);
    const out = removeInv(e, mat, q), back = removeInv(x, want, q2); addInv(e, want, back); addInv(x, mat, out);
    // What a thing could be exchanged for becomes part of what it is worth.
    const be = belief(e, mat), bx = belief(x, want); appraise(be, worthGiven); be.swapped++; appraise(bx, worthGivenX); bx.swapped++;
    feel(relation(x, e.id, this.tick), gx * 0.4, this.tick); feel(relation(e, x.id, this.tick), ge * 0.4, this.tick);
    this.sink?.(ev(EV.SWAP, this.tick, e.id, x.id, e.cell, facts));
  }

  private seize(e: Entity, x: Entity): void {
    const mat = e.actMat, a = strengthOf(e, this.tick, this.cfg), b = strengthOf(x, this.tick, this.cfg);
    x.energy = Math.max(0, x.energy - 0.004); x.stress = clamp01(x.stress + 0.15);
    const q = this.rng.chance(a / (a + b + 1e-6)) ? removeInv(x, mat, Math.min(2, this.room(e, mat))) : 0;
    const loss = Math.max(0, this.regard(x, mat)) * Math.min(1, q);
    const r = relation(x, e.id, this.tick); feel(r, -0.08 - loss * 0.5, this.tick); r.harmed++;
    addInv(e, mat, q); if (q > 0) belief(e, mat);
    remember(x, this.tick, ACT.SEIZE, concept(CK.ENTITY, e.id), e.id, x.cell, -0.1 - loss, 0, e.id);
    this.interrupt(x);
    this.sink?.(ev(EV.SEIZE, this.tick, e.id, x.id, e.cell, { m: mat, q }));
  }

  private strike(e: Entity, x: Entity): void {
    const w = this.world, weapon = bestHeld(e, w, P.SHARPNESS, P.HARDNESS), wm = weapon.mat, wp = weapon.power;
    const a = strengthOf(e, this.tick, this.cfg), armour = bestHeld(x, w, P.TOUGHNESS, P.HARDNESS).power;
    const dmg = this.rng.next() * 0.38 * a * (1 + 1.6 * wp + 0.4 * e.skill[ACT.STRIKE]) * (1 - 0.4 * armour) / (x.pheno.size * growth(x, this.tick, this.cfg));
    this.hurt(x, dmg, CAUSE.VIOLENCE, e.id);
    // Contact runs both ways: the one struck resists with whatever strength and weapon it has.
    const guard = bestHeld(x, w, P.SHARPNESS, P.HARDNESS).power;
    this.hurt(e, this.rng.next() * 0.2 * strengthOf(x, this.tick, this.cfg) * (1 + 1.6 * guard) / (e.pheno.size * growth(e, this.tick, this.cfg)), CAUSE.VIOLENCE, x.id);
    if (wm >= 0 && wp > 0.2) appraise(belief(e, wm), 0.4 * wp);
    const r = relation(x, e.id, this.tick); feel(r, -0.15 - dmg, this.tick); r.harmed++;
    remember(x, this.tick, ACT.STRIKE, concept(CK.ENTITY, e.id), e.id, x.cell, -0.2 - dmg, 0, e.id);
    this.interrupt(x);
    this.sink?.(ev(EV.STRIKE, this.tick, e.id, x.id, e.cell, { q: dmg }));
    /* onlookers' feelings follow their feelings about the one struck */
    const n = this.near(e.cell, 3, this.nearBuf, e.id);
    for (let k = 0; k < Math.min(n, 6); k++) {
      const o = this.byId.get(this.nearBuf[k])!; if (o === x) continue;
      const v = o.rel.get(x.id)?.valence ?? 0; if (Math.abs(v) > 0.05) feel(relation(o, e.id, this.tick), -v * 0.25, this.tick);
    }
  }
  private interrupt(x: Entity): void { x.walking = 0; x.busyUntil = Math.min(x.busyUntil, this.tick + 1); }

  private mate(e: Entity, x: Entity): void {
    if (x.gestating || e.gestating || growth(x, this.tick, this.cfg) < 1 || x.libido < 0.15) return;
    // The other decides for itself, with its own values.
    const v = valueToward(x, ACT.MATE, e, this.scene, this.opt2, 0, 0);
    if (!this.rng.chance(sigmoid(v / x.pheno.temperature))) return;
    for (const [p, q] of [[e, x], [x, e]] as const) {
      p.pendingReward += p.genome[G_CARE + DRIVE.LIBIDO] * 0.3; p.libido = 0;
      feel(relation(p, q.id, this.tick), 0.15 * p.genome[G_CARE + DRIVE.LIBIDO], this.tick);
    }
    this.sink?.(ev(EV.MATE, this.tick, e.id, x.id, e.cell));
    const carrier = e.energy >= x.energy ? e : x, other = carrier === e ? x : e;
    const age = (this.tick - carrier.born) / (carrier.pheno.lifespan * this.year);
    if (carrier.energy < 0.3 || !this.rng.chance(0.7 * clamp01((0.85 - age) * 3))) return;
    if (this.entities.length >= this.cfg.maxEntities) {
      if (this.capLogged < 0 || this.tick - this.capLogged > this.year) { this.capLogged = this.tick; this.sink?.(ev(EV.CAP_HIT, this.tick, -1, -1, -1, { q: this.cfg.maxEntities })); }
      return;
    }
    carrier.energy -= 0.08;
    carrier.gestating = { until: this.tick + 10 * this.cfg.ticksPerDay, genome: recombine(carrier.genome, other.genome, this.rng, this.cfg), other: other.id, energy: 0.08 };
  }

  /* ───────────── signals ───────────── */

  private utter(e: Entity, con: number): number {
    let f = bestForm(e, con);
    if (f < 0) {
      f = inventForm(this.rng); associate(e, con, f, 0.35);
      this.sink?.(ev(EV.WORD_NEW, this.tick, e.id, -1, e.cell, { n: f, m: con }));
    }
    return f;
  }

  /**
   * Everything this hearer could take a symbol to be about: what it can itself make out at the place indicated,
   * and what it can see of the one signalling. A place beyond its sight contributes nothing.
   */
  private context(x: Entity, cell: number, speaker: Entity | null, lastAct: number): void {
    const c = this.ctx, w = this.world, size = this.cfg.size, sight = sightOf(x, w); c.length = 0;
    const far = (a: number): number => Math.max(Math.abs((a % size) - (x.cell % size)), Math.abs(Math.floor(a / size) - Math.floor(x.cell / size)));
    if (far(cell) <= sight) {
      let bk = -1, bv = 0.4; for (let k = 0; k < w.flora.length; k++) if (w.flora[k][cell] > bv) { bv = w.flora[k][cell]; bk = k; }
      if (bk >= 0) c.push(concept(CK.MATERIAL, w.floraMat[bk]));
      if (w.prey[cell] > 0.2) c.push(concept(CK.MATERIAL, w.preyMat));
      let ore = -1, ores = 0; for (let k = 0; k < w.minerals.length; k++) if (w.minerals[k][cell] > 0.2 && this.rng.int(++ores) === 0) ore = k;
      if (ore >= 0) c.push(concept(CK.MATERIAL, w.mineralMat[ore]));
      if (w.fresh[cell]) c.push(concept(CK.PLACE, 0));
      const pl = w.piles.get(cell); if (pl && pl.stacks.length) { const m = concept(CK.MATERIAL, pl.stacks[0].mat); if (!c.includes(m)) c.push(m); }
      let who = -1, some = 0;
      for (let i = this.head[cell]; i >= 0; i = this.nextIn[i]) { const o = this.entities[i]; if (o !== speaker && o !== x && o.health > 0 && this.rng.int(++some) === 0) who = o.id; }
      if (who >= 0) c.push(concept(CK.ENTITY, who));
    }
    if (speaker && far(speaker.cell) <= sight) {
      const d = worstDrive(speaker), lv = [1 - speaker.energy, 1 - speaker.water, 1 - speaker.warmth, speaker.fatigue, 1 - speaker.health][d];
      if (lv > 0.5) c.push(concept(CK.DRIVE, d));
      if (lastAct >= 0 && lastAct !== ACT.SIGNAL) c.push(concept(CK.ACT, lastAct));
      if (speaker.inv.length) { const m = concept(CK.MATERIAL, speaker.inv[speaker.inv.length - 1].mat); if (!c.includes(m)) c.push(m); }
    }
  }

  /** Hearer's side: decode if a reading is held, otherwise guess from the scene; either way adjust. Returns concept or −1. */
  private interpret(x: Entity, form: number, from: number, cell: number, good: number): number {
    const c = this.ctx, lr = 0.12 + 0.25 * x.pheno.plasticity;
    readForm(x, form, this.read);
    let got = this.read[1] < 0.12 ? -1 : this.read[0];
    const fits = got >= 0 && c.includes(got);
    for (const k of c) associate(x, k, form, (lr / c.length) * (k === got ? 2 : 1));
    if (fits) inhibit(x, got, form, 0.12); else if (got >= 0 && c.length) associate(x, got, form, -0.04);
    if (got < 0 && c.length) got = c[this.rng.int(c.length)];
    if (got >= 0) x.heard = { from, concept: got, form, cell, good, tick: this.tick };
    return got;
  }

  private signal(e: Entity, con: number, cell: number, good: number): void {
    const t = this.tick, rng = this.rng, size = this.cfg.size, form = this.utter(e, con);
    const buf = this.nearBuf, n = Math.min(10, this.near(e.cell, 5, buf, e.id)); // capped audience
    const listeners = Array.from(buf.subarray(0, n));
    /* A told episode rides along when the topic matches something remembered. */
    const pool = e.stories.length && rng.chance(0.4) ? e.stories : e.long;
    const tale = pool.length ? pool.find(p => p.concept === con) : undefined;
    const told = e.trace.length > 1 ? e.trace[e.trace.length - 2].act : -1;
    this.sink?.(ev(EV.SIGNAL, t, e.id, -1, e.cell, { m: con, n: form, q: n }));
    for (const id of listeners) {
      const x = this.byId.get(id); if (!x || x.health <= 0) continue;
      this.context(x, cell, e, told);
      const got = this.interpret(x, mishear(form, 0.03, rng), e.id, cell, good); if (got < 0) continue;
      const r = relation(x, e.id, t), gk = conceptKind(got), gr = conceptRef(got);
      if (gk === CK.MATERIAL || gk === CK.PLACE || gk === CK.BAD) notePlace(x, cell, got, good * 0.5, t, e.id, 0.3 + 0.5 * r.trust);
      else if (gk === CK.ENTITY && gr !== x.id && gr !== e.id && good !== 0) feel(relation(x, gr, t), good * 0.08 * r.trust, t);
      if (tale && got === con && rng.chance(0.6)) {
        const s = { ...tale, hops: tale.hops + 1, strength: 0.4 + 0.5 * r.trust, tick: tale.tick };
        if (!rng.chance(x.pheno.fidelity)) distort(s, x, rng, size);
        insert(x.stories, s, STORY_MAX);
        this.sink?.(ev(EV.STORY, t, e.id, x.id, e.cell, { m: con, q: s.hops, n: s.subject }));
      }
    }
    /* Being understood is not signalled back. The speaker only keeps using what it uses. */
    associate(e, con, form, 0.04); inhibit(e, con, form, 0.03);
  }

  /* ───────────── operator ───────────── */

  intervene(i: Intervention): void {
    const w = this.world; let text = '';
    switch (i.kind) {
      case 'temperature': if (!Number.isFinite(i.delta)) return; w.climate.forcedTemp += clamp(i.delta, -30, 30); text = `Operator shifted the climate by ${i.delta > 0 ? '+' : ''}${i.delta} °C`; break;
      case 'rain': if (!Number.isFinite(i.factor)) return; w.climate.forcedRain = clamp(i.factor, 0, 4); text = `Operator set rainfall to ${Math.round(i.factor * 100)}% of natural`; break;
      case 'blight': {
        if (!w.flora[i.species] || !Number.isFinite(i.survive)) return; const k = clamp01(i.survive); w.blight(i.species, k);
        text = `Operator killed ${Math.round((1 - k) * 100)}% of plant species ${i.species + 1}`; break;
      }
      case 'ignite': if (!(i.cell >= 0 && i.cell < w.fire.length)) return; w.ignite(i.cell, 1); text = `Operator started a fire at ${i.cell % this.cfg.size}, ${Math.floor(i.cell / this.cfg.size)}`; break;
    }
    this.interventions.push({ tick: this.tick, what: i });
    this.sink?.(ev(EV.INTERVENTION, this.tick, -1, -1, i.kind === 'ignite' ? i.cell : -1, { text }));
  }

  /* ───────────── persistence ───────────── */

  serialize(): Record<string, unknown> {
    return {
      v: 2, cfg: { ...this.cfg }, tick: this.tick, nextId: this.nextId, nextPractice: this.nextPractice, nextStrain: this.nextStrain,
      decisionsMade: this.decisionsMade, capLogged: this.capLogged, rng: this.rng.getState(), flows: { ...this.flows },
      interventions: this.interventions, strains: this.strains, world: this.world.serialize(),
      entities: this.entities.map(e => { const { pheno: _p, ...rest } = e; return rest; }),
    };
  }
  private load(o: Record<string, unknown>): void {
    const s = o as unknown as ReturnType<Sim['serialize']> & {
      tick: number; nextId: number; nextPractice: number; nextStrain: number; decisionsMade: number; capLogged: number; rng: Uint32Array;
      flows: Sim['flows']; interventions: Sim['interventions']; strains: Map<number, Strain>; entities: Omit<Entity, 'pheno'>[];
    };
    this.tick = s.tick; this.nextId = s.nextId; this.nextPractice = s.nextPractice; this.nextStrain = s.nextStrain;
    this.decisionsMade = s.decisionsMade; this.capLogged = s.capLogged; this.rng = new Rng(s.rng); this.flows = s.flows;
    this.interventions = s.interventions; this.strains = s.strains;
    this.entities = s.entities.map(e => ({ ...e, pheno: express(e.genome, this.cfg) }));
    for (const e of this.entities) this.byId.set(e.id, e);
  }
  static restore(o: unknown): Sim {
    const s = o as Record<string, unknown>;
    if (!s || s.v !== 2 || !s.cfg || !s.world) throw new Error('Not a Digital Soul world, or from an incompatible version');
    return new Sim(s.cfg as WorldConfig, s);
  }
  hash(): number { return fnv1a(encode(this.serialize())); }
}
