/**
 * Measures a running world without touching it. Everything here is derived from the event stream and
 * from reading state; nothing is written to the simulation, no simulation random stream is advanced,
 * and nothing handed out aliases simulation objects. Randomised estimates use streams derived from
 * (seed, tick), so results do not depend on who is watching or how often.
 *
 * Schedule (ticks): what those standing on loose matter do every tick, acts every 7, company every 17, statistics every 60, and — staggered
 * so heavy work never coincides — communities and vocabulary each quarter year, patterns each half year, one detector per tick.
 */
import { ACT_COUNT, EV, EV_NAMES, type Entity, type ISim, type SimEvent } from '../engine/types.ts';
import { ticksPerYear } from '../engine/config.ts';
import { hash01, Rng } from '../engine/core/rng.ts';
import { readForm } from '../engine/social/language.ts';
import type { CellInspectMsg, ChronicleEntry, CommunityInspectMsg, CultureMsg, EntityView, GraphMsg } from '../host/protocol.ts';
import { Chronicle } from './chronicle.ts';
import { Communities, tieGraph } from './communities.ts';
import { lexicon, materials, packCensus, practices, prunePractices, unpackCensus, words } from './culture.ts';
import { Describe } from './describe.ts';
import { Field, LOOK, MEET } from './field.ts';
import { Graves } from './graves.ts';
import { BL_W, CH_W, Patterns, RD_W, TR_W, type PracticeRecord } from './patterns.ts';
import { Pedigree } from './pedigree.ts';
import { societyGraph } from './society.ts';
import { History, newCounts, sample, SAMPLE, STAT_DEFS, STAT_KEYS } from './stats.ts';
import { dirKey, keyHi, keyLo, packMap, r2, Ring, unpackMap, Window2, type Packed } from './util.ts';
import { cellView, graveView, livingView } from './views.ts';

export { STAT_DEFS };

const TRANSFERS = 32768, BLOWS = 16384, READS = 8192, CHOICES = 16384, PULSES = 400;
/** Acts on one individual's signals within this many ticks are one occasion, not many; what was heard longer ago is not weighed. */
const OCCASION = 60;
/** Cells a signal carries. */
const HEARING = 5;
/** Alternative histories of whose signal was followed. */
const DRAWS = 24;
const VERSION = 1;
const PULSE = new Set<number>([EV.BIRTH, EV.DEATH, EV.GIVE, EV.SWAP, EV.SEIZE, EV.STRIKE, EV.KILL, EV.SIGNAL, EV.MATE, EV.FIRE, EV.DISCOVERY, EV.AFFIX]);
/** Signals outnumber everything else; at most this share of a batch, so they do not push the rest out. */
const SIGNAL_PULSES = 160;

const TASKS = ['look', 'meet', 'stats', 'society', 'culture', 'patterns'] as const;
type Task = (typeof TASKS)[number];

export class Observer {
  readonly statKeys: string[] = STAT_KEYS.slice();
  private readonly sim: ISim;
  private readonly say: Describe;
  private chron: Chronicle;
  private kin = new Pedigree();
  private graves = new Graves();
  private comms = new Communities();
  private field: Field;
  private found = new Patterns();
  private history = new History();

  private counts = newCounts();
  private countedFrom: number;
  /** births and deaths since observation began */
  private born = 0; private died = 0;
  private census: number[][] = [];
  private lowest = Infinity;

  private transfers = new Ring(TR_W, TRANSFERS);
  private blows = new Ring(BL_W, BLOWS);
  private reads = new Ring(RD_W, READS);
  private choices = new Ring(CH_W, CHOICES);
  /** giver·receiver, both alive, who have ever been seen in those roles */
  private gave = new Set<number>();
  private heeds = new Window2();
  /** (heeder, heeded) → tick of the last occasion counted */
  private heedAt = new Map<number, number>();
  /** listener → tick, signaller, tick, signaller … of what reached it lately, marks included */
  private ears = new Map<number, number[]>();
  /** (someone lately heard, draw) → times picked at random on the occasions that heeding took place */
  private lots = new Window2();
  private infections = new Window2();
  private registry = new Map<number, PracticeRecord>();
  /** cell → what the author of the mark there meant by it, by the author's own strongest reading if not stated */
  private meant = new Map<number, { author: number; form: number; concept: number }>();
  private tally = new Map<number, Float32Array>();
  private mix: [Map<number, Float32Array>, Map<number, Float32Array>] = [new Map(), new Map()];

  /** next detector to run, −1 when none are pending */
  private stage = -1;
  private due: Record<Task, number>;
  private readonly every: Record<Task, number>;
  private readonly half: number;
  private lastGraph: GraphMsg | null = null;
  private lastCulture: CultureMsg | null = null;
  private place = new Map<number, number>();
  private pulses: number[] = [];
  private pulseSignals = 0;
  private readonly out = new Float64Array(2);

  constructor(sim: ISim, saved?: unknown) {
    this.sim = sim; this.say = new Describe(sim); this.chron = new Chronicle(sim, this.say); this.field = new Field(sim.world.size);
    this.half = Math.max(300, Math.round(ticksPerYear(sim.cfg) / 2));
    const quarter = Math.round(this.half / 2), t = sim.tick;
    this.every = { look: LOOK, meet: MEET, stats: SAMPLE, society: quarter, culture: quarter, patterns: this.half };
    this.due = { look: t + LOOK, meet: t + MEET, stats: t + SAMPLE, society: t + Math.round(quarter * 0.3), culture: t + Math.round(quarter * 0.6), patterns: t + this.half + Math.round(quarter * 0.85) };
    this.countedFrom = t;
    if (saved !== undefined) this.load(saved);
    for (const e of sim.entities) { this.kin.add(e.id, e.parents[0], e.parents[1], e.generation); this.learnPractices(e); }
    if (saved !== undefined) return;
    for (const e of sim.entities) this.tally.set(e.id, e.tally.slice());
    this.takeSociety(); this.takeStats();
    for (this.stage = 0; this.stage >= 0;) this.detect();
    this.takeCulture();
    this.chron.records.high = sim.entities.length;
    // Of a world already under way, what the living show counts as known.
    for (const e of sim.entities) { this.chron.records.generation = Math.max(this.chron.records.generation, e.generation); this.chron.records.children = Math.max(this.chron.records.children, e.children.length); }
  }
  static restore(sim: ISim, data: unknown): Observer {
    if ((data as { v?: number } | null)?.v !== VERSION) throw new Error('Observer record is missing or from an incompatible version');
    return new Observer(sim, data);
  }

  /* ───────────── listening ───────────── */

  onEvent(e: SimEvent): void {
    if (!(e.k >= 0 && e.k < EV_NAMES.length)) return;
    this.counts.byKind[e.k]++;
    const of = this.comms.of, a = e.a, b = e.b, t = e.t;
    switch (e.k) {
      case EV.BIRTH: this.birth(e); break;
      case EV.GIVE: case EV.SWAP: case EV.SEIZE:
        if (e.k === EV.GIVE) this.chosen(e);
        this.transfers.push(t, e.k, a, b, e.m ?? -1, e.q ?? 0, e.m2 ?? -1, e.q2 ?? 0, of.get(a) ?? -1, of.get(b) ?? -1); break;
      case EV.STRIKE: this.blows.push(t, a, b, e.c, of.get(a) ?? -1, of.get(b) ?? -1); break;
      case EV.SIGNAL: if (e.q) this.heard(e); break;
      case EV.HEED: if (a >= 0 && b >= 0 && a !== b) this.heeded(a, b, t); break;
      case EV.DISMANTLE: this.field.dismantled(a); break;
      case EV.INFECTED: case EV.OUTBREAK: if (a >= 0 && e.n !== undefined && e.n >= 0) this.infections.add(dirKey(e.n, a)); break;
      case EV.PRACTICE_NEW: case EV.PRACTICE_COPIED: { const x = this.sim.byId.get(a); if (x) this.learnPractices(x, e.n); break; }
      case EV.MARK: this.inscribed(e); break;
      case EV.READ: {
        const m = this.meant.get(e.c);
        // A mark is acted on like a signal, so understanding one is a hearing.
        if ((e.m ?? -1) >= 0 && b >= 0 && a !== b) this.hear(a, b, t);
        if (m && m.author === b && m.form === e.n && a !== b) this.reads.push(t, a, e.c, e.m ?? -1, m.concept);
        break;
      }
      case EV.PUT: if (a >= 0 && this.sim.world.materials[e.m ?? -1]?.origin === 'flora') this.field.laid(e.c, a, of.get(a) ?? -1, t); break;
      case EV.SOW: if (a >= 0) this.field.sow(e.c, a, of.get(a) ?? -1, t); break;
    }
    // Written before a death is filed, while the individual can still be described.
    this.chron.onEvent(e);
    if (e.k === EV.DEATH) this.death(e);
    if (PULSE.has(e.k)) this.pulse(e);
  }
  private birth(e: SimEvent): void {
    this.born++;
    const x = this.sim.byId.get(e.a), p: [number, number] = x ? x.parents : [e.b, e.m ?? -1], gen = x?.generation ?? e.n ?? 0;
    this.kin.add(e.a, p[0], p[1], gen);
    for (const id of p) if (id >= 0 && !this.sim.byId.has(id)) this.graves.addChild(id, e.a);
    this.chron.extreme('generation', gen, 1, this.born, () => `Generation ${gen} has been reached with the birth of #${e.a}.`, [e.a], e.c);
    // Either parent may hold the record, and a father may already be dead.
    for (const id of new Set(p)) {
      const n = this.sim.byId.get(id)?.children.length ?? this.graves.childrenOf(id);
      this.chron.extreme('children', n, 1.2, this.born, () => `#${id} now has ${n} children, more than any individual recorded before.`, [id, e.a], e.c);
    }
  }
  /** What a gift says about preference depends on who else could have had it. */
  private chosen(e: SimEvent): void {
    const { sim } = this, size = sim.world.size, a = e.a, b = e.b, at = sim.byId.get(a)?.cell ?? e.c, x = at % size, y = Math.floor(at / size);
    if (a < 0 || b < 0 || a === b) return;
    let n = 0, back = 0, kin = 0;
    for (const o of sim.entities) {
      if (o.id === a || o.id !== b && (o.health <= 0 || Math.abs(o.cell % size - x) > 1 || Math.abs(Math.floor(o.cell / size) - y) > 1)) continue;
      n++; if (this.gave.has(dirKey(o.id, a))) back++; if (this.kin.relatedness(a, o.id) >= 0.125) kin++;
    }
    if (n) this.choices.push(e.t, a, b, n, this.gave.has(dirKey(b, a)) ? 1 : 0, back / n, this.kin.relatedness(a, b) >= 0.125 ? 1 : 0, kin / n);
    this.gave.add(dirKey(a, b));
  }
  /** The event says how many heard; they are the nearest ones. */
  private heard(e: SimEvent): void {
    const { sim } = this, size = sim.world.size, x = e.c % size, y = Math.floor(e.c / size), near: { id: number; d: number }[] = [];
    for (const o of sim.entities) {
      const d = Math.max(Math.abs(o.cell % size - x), Math.abs(Math.floor(o.cell / size) - y));
      if (o.id !== e.a && o.health > 0 && d <= HEARING) near.push({ id: o.id, d });
    }
    if (near.length > e.q!) near.sort((p, q) => p.d - q.d || p.id - q.id).length = e.q!;
    for (const o of near) this.hear(o.id, e.a, e.t);
  }
  private hear(listener: number, from: number, t: number): void {
    let l = this.ears.get(listener);
    if (!l) this.ears.set(listener, l = []);
    l.push(t, from);
    if (l.length > 128 && l[0] < t - OCCASION) { let i = 0; while (l[i] < t - OCCASION) i += 2; l.splice(0, i); }
  }
  private heeded(a: number, b: number, t: number): void {
    const k = dirKey(a, b), last = this.heedAt.get(k);
    if (last !== undefined && t - last < OCCASION) return;
    this.heedAt.set(k, t); this.heeds.add(k);
    const l = this.ears.get(a) ?? [], from: number[] = [];
    for (let i = 0; i < l.length; i += 2) if (t - l[i] <= OCCASION) from.push(l[i + 1]);
    if (!from.includes(b)) from.push(b);
    for (let d = 0; d < DRAWS; d++) this.lots.add(dirKey(from[Math.floor(hash01(this.sim.cfg.seed, t, a, d) * from.length)], d));
  }
  private death(e: SimEvent): void {
    this.died++;
    const cause = e.m ?? -1;
    if (cause >= 0 && cause < this.counts.byCause.length) this.counts.byCause[cause]++;
    // By the time this is heard the body may already be off the register, but it is still in the list.
    const x = this.sim.byId.get(e.a) ?? this.sim.entities.find(y => y.id === e.a);
    if (x) this.graves.bury(x, e.t, cause, e.b, this.comms.of.get(e.a) ?? -1);
    const age = r2((e.q ?? 0) / ticksPerYear(this.sim.cfg));
    // While anyone living is older, this is no record.
    if (!this.sim.entities.some(y => y.id !== e.a && y.health > 0 && e.t - y.born > (e.q ?? 0))) this.chron.extreme('age', age, 1.05, this.died, () => `#${e.a} died at ${age} years, the greatest age reached by anyone so far.`, [e.a], e.c);
  }
  private learnPractices(x: Entity, only?: number): void {
    for (const p of x.practices) {
      if ((only !== undefined && p.id !== only) || this.registry.has(p.id)) continue;
      // First seen in the hands of its originator, unless observation began after it had already spread.
      const own = only !== undefined || p.from < 0;
      this.registry.set(p.id, { parent: p.parent, inventor: own ? x.id : -1, tick: p.tick, generation: x.generation, steps: p.steps.map(s => ({ ...s })) });
    }
  }
  private inscribed(e: SimEvent): void {
    let c = e.m ?? -1;
    const x = this.sim.byId.get(e.a), form = e.n ?? -1;
    if (c < 0 && x) { readForm(x, form, this.out); c = this.out[0]; }
    if (c >= 0) this.meant.set(e.c, { author: e.a, form, concept: c }); else this.meant.delete(e.c);
  }
  private pulse(e: SimEvent): void {
    if (e.k === EV.SIGNAL && ++this.pulseSignals > SIGNAL_PULSES) return;
    const cell = e.c >= 0 ? e.c : this.sim.byId.get(e.a)?.cell ?? -1;
    if (cell < 0) return;
    this.pulses.push(e.k, cell, this.sim.byId.get(e.b)?.cell ?? -1, Math.round((e.q ?? 0) * 100));
    if (this.pulses.length > PULSES * 8) this.pulses.splice(0, this.pulses.length - PULSES * 4);
  }

  /* ───────────── looking ───────────── */

  afterStep(): void {
    const t = this.sim.tick;
    if (this.field.pending.size) this.field.settle(this.sim);
    this.field.stand(this.sim);
    if (t >= this.due.look) { this.field.look(this.sim, this.comms.of); this.due.look = t + LOOK; }
    if (t >= this.due.meet) { this.field.meet(this.sim, this.comms.of); this.due.meet = t + MEET; }
    // At most one heavier task per tick; whatever is still due runs on the next.
    for (const k of ['stats', 'society', 'patterns', 'culture'] as const) if (t >= this.due[k]) {
      this.due[k] = t + this.every[k];
      if (k === 'stats') this.takeStats(); else if (k === 'society') this.takeSociety(); else if (k === 'patterns') this.takePatterns(); else this.takeCulture();
      return;
    }
    if (this.stage >= 0) this.detect();
  }

  private takeStats(): void {
    const { sim } = this, n = sim.entities.length, c = this.comms;
    // Membership is up to a quarter year old; the share must be of those members who are still alive.
    let largest = 0;
    for (const x of c.list) { let alive = 0; for (const id of x.members) if (sim.byId.has(id)) alive++; if (alive > largest) largest = alive; }
    this.history.push(sample(sim, { ...this.counts, ticks: sim.tick - this.countedFrom, communities: c.list.length, largest, modularity: c.q }));
    this.counts = newCounts(); this.countedFrom = sim.tick;
    this.census.push([sim.tick, n, this.born, this.died]);
    while (this.census.length > 2 && sim.tick - this.census[1][0] >= 2 * this.half) this.census.shift();

    const rec = this.chron.records;
    this.chron.extreme('high', n, 1.25, this.history.rows.length, () => `The population has reached ${n}, the most recorded so far.`, [], -1);
    // A low is worth noting once per descent: below half the peak, and a fifth below the last one noted.
    if (n >= rec.high * 0.5) this.lowest = Infinity;
    else if (n > 0 && n <= this.lowest * 0.8) { this.lowest = n; this.chron.note('extreme', `The population has fallen to ${n}, from a peak of at least ${rec.high}.`, [], -1); }
  }

  private takeSociety(): void {
    const { sim, comms } = this, note = (k: string, t: string, a: number[], c: number): void => this.chron.note(k, t, a, c);
    const g = tieGraph(sim, this.field.together.merged(), this.field.meets[0] + this.field.meets[1]);
    comms.update(sim, g, sim.cfg.seed, note);
    this.place.clear();
    comms.list.forEach((c, i) => { for (const id of c.members) this.place.set(id, i); });
    this.lastGraph = societyGraph(sim, comms, this.kin, this.transfers, this.heeds, 2 * this.half);
    const top = comms.list[0];
    if (top && top.seen > 1) this.chron.extreme('community', top.members.length, 1.25, this.history.rows.length, () => `Community ${top.id} now has ${top.members.length} members, the largest recorded so far.`, [], Math.round(top.y) * sim.world.size + Math.round(top.x));
    this.field.review(sim);
  }

  private takeCulture(): void {
    const { sim, say } = this;
    say.census = lexicon(sim.entities);
    prunePractices(sim.entities, this.registry);
    this.lastCulture = {
      t: 'culture', tick: sim.tick, materials: materials(sim, say.census), practices: practices(sim.entities, this.registry, say),
      words: words(say.census, say), patterns: this.found.views.map(v => ({ ...v })),
    };
    let deep = 0, at = -1;
    for (const m of sim.world.materials) if (m.depth > deep) { deep = m.depth; at = m.id; }
    if (at >= 0) this.chron.extreme('depth', deep, 1, sim.world.materials.length, () => { const m = sim.world.materials[at]; return `A material ${deep} steps removed from nature exists: ${say.mat(at)}, first made by #${m.firstMadeBy}.`; }, [sim.world.materials[at].firstMadeBy], -1);
    let mass = 0, cell = -1;
    for (const s of sim.world.structures.values()) if (s.mass > mass) { mass = s.mass; cell = s.cell; }
    if (cell >= 0) this.chron.extreme('structure', r2(mass), 1.5, sim.world.structures.size, () => `The structure at ${say.place(cell)} has a mass of ${r2(mass)}, the greatest recorded so far.`, [], cell);
    for (const c of this.meant.keys()) if (!sim.world.marks.has(c)) this.meant.delete(c);
  }

  /** Closes a half-year of act counts and starts the detectors, which then run one per tick. */
  private takePatterns(): void {
    const { sim } = this, last = this.tally, now = new Map<number, Float32Array>(), delta = new Map<number, Float32Array>();
    for (const e of sim.entities) {
      const v = e.tally.slice(), p = last.get(e.id), d = new Float32Array(ACT_COUNT);
      for (let i = 0; i < ACT_COUNT; i++) d[i] = v[i] - (p ? p[i] : 0);
      now.set(e.id, v); delta.set(e.id, d);
    }
    this.mix = [this.mix[1], delta]; this.tally = now;
    this.stage = 0;
  }
  private detect(): void {
    const { sim } = this;
    if (this.found.evaluate(this.stage, {
      sim, rng: new Rng(sim.cfg.seed, 0x7a77 ^ sim.tick), window: 2 * this.half, say: this.say, communities: this.comms, pedigree: this.kin, field: this.field,
      transfers: this.transfers, blows: this.blows, reads: this.reads, choices: this.choices, heeds: this.heeds, lots: this.lots, draws: DRAWS, practices: this.registry, mix: this.mix,
      infections: this.infections, census: this.census, numbers: this.history.rows.map(r => [r[0], r[1 + STAT_KEYS.indexOf('population')]]),
    }, (k, t) => this.chron.note(k, t, [], -1))) { this.stage++; return; }
    this.stage = -1;
    this.heeds.rotate(); this.lots.rotate(); this.infections.rotate(); this.field.rotate(sim.tick);
    for (const k of this.gave) if (!sim.byId.has(keyHi(k)) || !sim.byId.has(keyLo(k))) this.gave.delete(k);
    for (const [k, t] of this.heedAt) if (sim.tick - t >= OCCASION) this.heedAt.delete(k);
    for (const id of this.ears.keys()) if (!sim.byId.has(id)) this.ears.delete(id);
  }

  /* ───────────── reporting ───────────── */

  statRows(sinceTick: number): number[][] { return this.history.since(sinceTick); }
  graph(): GraphMsg {
    const g = this.lastGraph!;
    return { ...g, communities: g.communities.map(c => structuredClone(c)), edges: g.edges.slice() };
  }
  /** Index into graph().communities, or −1. Stable community ids are in the graph and in entityView. */
  communityOf(id: number): number { return this.place.get(id) ?? -1; }
  culture(): CultureMsg { return structuredClone(this.lastCulture!); }
  newEntries(): ChronicleEntry[] { return this.chron.fresh(); }
  chronicle(before: number, limit: number): { entries: ChronicleEntry[]; more: boolean } { return this.chron.page(before, limit); }

  takePulses(): Int32Array {
    const out = Int32Array.from(this.pulses.slice(-PULSES * 4));
    this.pulses.length = 0; this.pulseSignals = 0;
    return out;
  }

  entityView(id: number): EntityView | null {
    const e = this.sim.byId.get(id);
    if (e) return livingView(this.sim, e, this.say, this.kin, this.comms.of.get(id) ?? -1);
    const g = this.graves.get(id);
    return g ? graveView(this.sim, g) : null;
  }
  communityView(id: number): CommunityInspectMsg['data'] {
    const c = this.comms.byId(id), v = this.lastGraph!.communities.find(x => x.id === id);
    if (!c || !v) return null;
    const es = c.members.map(m => this.sim.byId.get(m)).filter((e): e is Entity => !!e);
    return {
      ...structuredClone(v), members: es.map(e => e.id), words: words(lexicon(es), this.say, 16),
      practices: practices(es, this.registry, this.say, 16, false), history: c.history.map(h => ({ ...h })),
    };
  }
  cellView(cell: number): CellInspectMsg['data'] { return cellView(this.sim, cell, this.say); }

  /* ───────────── persistence ───────────── */

  serialize(): unknown {
    const tallies = (m: Map<number, Float32Array>): unknown => {
      const ids = Int32Array.from(m.keys()), v = new Float32Array(ids.length * ACT_COUNT);
      let i = 0;
      for (const x of m.values()) v.set(x, i++ * ACT_COUNT);
      return { ids, v };
    };
    return {
      v: VERSION, tick: this.sim.tick, chronicle: this.chron.serialize(), kin: this.kin.serialize(), graves: this.graves.serialize(), communities: structuredClone(this.comms.serialize()),
      field: this.field.serialize(), patterns: this.found.serialize(), history: this.history.serialize(),
      counts: { byKind: this.counts.byKind.slice(), byCause: this.counts.byCause.slice() }, countedFrom: this.countedFrom, born: this.born, died: this.died,
      census: this.census.map(r => r.slice()), lowest: Number.isFinite(this.lowest) ? this.lowest : -1,
      transfers: this.transfers.serialize(), blows: this.blows.serialize(), reads: this.reads.serialize(), choices: this.choices.serialize(),
      gave: Float64Array.from(this.gave), heedAt: packMap(this.heedAt), ears: [...this.ears].map(([id, l]) => ({ id, l: Float64Array.from(l) })),
      heeds: this.heeds.serialize(), lots: this.lots.serialize(), infections: this.infections.serialize(),
      registry: [...this.registry].map(([id, r]) => ({ id, ...r, steps: r.steps.map(s => ({ ...s })) })), meant: [...this.meant].map(([cell, m]) => ({ cell, ...m })),
      tally: tallies(this.tally), mix: [tallies(this.mix[0]), tallies(this.mix[1])], due: { ...this.due }, stage: this.stage, words: packCensus(this.say.census),
      graph: this.graph(), culture: this.culture(),
    };
  }
  private load(o: unknown): void {
    type Tallies = { ids: Int32Array; v: Float32Array };
    const d = o as {
      chronicle: unknown; kin: unknown; graves: unknown; communities: unknown; field: unknown; patterns: unknown; history: unknown;
      counts: { byKind: Float64Array; byCause: Float64Array }; countedFrom: number; born: number; died: number; census: number[][]; lowest: number;
      transfers: unknown; blows: unknown; reads: unknown; choices?: unknown; gave?: Float64Array; heedAt?: Packed; ears?: { id: number; l: Float64Array }[]; heeds: unknown; lots?: unknown; infections: unknown;
      registry: ({ id: number } & PracticeRecord)[]; meant: { cell: number; author: number; form: number; concept: number }[];
      tally: Tallies; mix: [Tallies, Tallies]; due: Record<Task, number>; stage: number; words: Int32Array; graph: GraphMsg; culture: CultureMsg;
    };
    const tallies = (x: Tallies): Map<number, Float32Array> => new Map(Array.from(x.ids, (id, i) => [id, x.v.slice(i * ACT_COUNT, (i + 1) * ACT_COUNT)]));
    this.chron.load(d.chronicle); this.kin = Pedigree.restore(d.kin); this.graves = Graves.restore(d.graves); this.comms = Communities.restore(d.communities);
    this.field = Field.restore(this.sim.world.size, d.field); this.found = Patterns.restore(d.patterns); this.history = History.restore(d.history);
    this.counts.byKind.set(d.counts.byKind.subarray(0, this.counts.byKind.length)); this.counts.byCause.set(d.counts.byCause.subarray(0, this.counts.byCause.length));
    this.countedFrom = d.countedFrom; this.born = d.born; this.died = d.died; this.census = d.census.map(r => r.slice()); this.lowest = d.lowest < 0 ? Infinity : d.lowest;
    this.transfers = Ring.restore(TR_W, TRANSFERS, d.transfers); this.blows = Ring.restore(BL_W, BLOWS, d.blows); this.reads = Ring.restore(RD_W, READS, d.reads);
    // Absent from records written before these were kept: counting then starts now.
    if (d.choices) this.choices = Ring.restore(CH_W, CHOICES, d.choices);
    this.gave = new Set(d.gave);
    if (d.heedAt) this.heedAt = unpackMap(d.heedAt);
    this.ears = new Map((d.ears ?? []).map(({ id, l }) => [id, [...l]]));
    if (d.lots) { this.lots = Window2.restore(d.lots); this.heeds = Window2.restore(d.heeds); }
    this.infections = Window2.restore(d.infections);
    this.registry = new Map(d.registry.map(({ id, ...r }) => [id, { ...r, steps: r.steps.map(s => ({ ...s })) }]));
    this.meant = new Map(d.meant.map(({ cell, ...m }) => [cell, m]));
    this.tally = tallies(d.tally); this.mix = [tallies(d.mix[0]), tallies(d.mix[1])];
    for (const k of TASKS) this.due[k] = d.due[k];
    this.stage = d.stage;
    this.say.census = unpackCensus(d.words);
    this.lastGraph = { ...d.graph, communities: structuredClone(d.graph.communities), edges: d.graph.edges.slice() };
    this.lastCulture = structuredClone(d.culture);
    this.comms.list.forEach((c, i) => { for (const id of c.members) this.place.set(id, i); });
  }
}
