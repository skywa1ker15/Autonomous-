/**
 * The log. Whether something is written down depends on how improbable it has been so far, never on
 * how good a story it makes: an event of a kind (and size class) seen c times among N has information
 * content log2((N + K) / (c + 1)) bits. Entries need more bits than a threshold which rises with every
 * entry written and sinks slowly, so the log keeps a steady pace whatever the world is doing.
 */
import { ACT, CAUSE_NAMES, EV, EV_NAMES, formText, type ISim, type SimEvent } from '../engine/types.ts';
import { ticksPerYear } from '../engine/config.ts';
import type { ChronicleEntry } from '../host/protocol.ts';
import type { Describe } from './describe.ts';
import { r2 } from './util.ts';

export const CHRONICLE_MAX = 6000;
const BINS = 16, KINDS = EV_NAMES.length;
const MIN_BITS = 6, STEP_BITS = 0.5;
/** Entries per 1000 ticks the threshold settles at. */
const PACE = 15;
/** °C between two entries on the long-run climate. */
const CLIMATE_STEP = 1.5;
/** Never dropped to make room. */
const KEPT = new Set(['first', 'intervention', 'extinction', 'limit', 'extreme']);
/** Physical upheavals and operator acts are always written; repeats of one spell within this many ticks are not. */
const ALWAYS: Partial<Record<number, number>> = {
  [EV.INTERVENTION]: 0, [EV.EXTINCTION]: 0, [EV.OUTBREAK]: 0, [EV.STORM]: 20, [EV.DROUGHT]: 60, [EV.CLIMATE]: 60, [EV.CAP_HIT]: 1200, [EV.FIRE]: 40,
};
const KIND_TEXT: Partial<Record<number, string>> = {
  [EV.BIRTH]: 'birth', [EV.DEATH]: 'death', [EV.GIVE]: 'gift', [EV.SWAP]: 'exchange', [EV.SEIZE]: 'seizure', [EV.STRIKE]: 'violence', [EV.KILL]: 'violence',
  [EV.SIGNAL]: 'signal', [EV.HEED]: 'signal', [EV.MATE]: 'mating', [EV.DISCOVERY]: 'discovery', [EV.RECIPE_LEARNED]: 'learning',
  [EV.PRACTICE_NEW]: 'practice', [EV.PRACTICE_COPIED]: 'practice', [EV.AFFIX]: 'structure', [EV.DISMANTLE]: 'structure', [EV.MARK]: 'mark', [EV.READ]: 'mark',
  [EV.FIRE]: 'fire', [EV.STORM]: 'storm', [EV.DROUGHT]: 'drought', [EV.OUTBREAK]: 'outbreak', [EV.INFECTED]: 'infection', [EV.STORY]: 'story',
  [EV.WORD_NEW]: 'word', [EV.TAKE_OTHERS]: 'taking', [EV.SOW]: 'sowing', [EV.EXTINCTION]: 'extinction', [EV.INTERVENTION]: 'intervention',
  [EV.CAP_HIT]: 'limit', [EV.PREDATION]: 'predation', [EV.SWAP_REFUSED]: 'exchange', [EV.PUT]: 'putting', [EV.CLIMATE]: 'climate',
};
/** Said of the first occurrence the observer sees. */
const FIRST: Partial<Record<number, string>> = {
  [EV.GIVE]: 'handing over of matter', [EV.SWAP]: 'accepted exchange', [EV.SWAP_REFUSED]: 'refused exchange', [EV.SEIZE]: 'attempt at seizure', [EV.STRIKE]: 'strike against another',
  [EV.KILL]: 'killing', [EV.SIGNAL]: 'signal', [EV.HEED]: 'acting on another\u2019s signal or mark', [EV.RECIPE_LEARNED]: 'recipe retained', [EV.PRACTICE_NEW]: 'practice', [EV.PRACTICE_COPIED]: 'practice taken over from another',
  [EV.AFFIX]: 'matter fixed in place', [EV.DISMANTLE]: 'structure taken apart', [EV.MARK]: 'mark left on the ground', [EV.READ]: 'mark read by another',
  [EV.STORY]: 'account passed on', [EV.WORD_NEW]: 'word coined', [EV.TAKE_OTHERS]: 'taking from a heap another had last added to', [EV.SOW]: 'sprouting in a heap someone had added to', [EV.BIRTH]: 'birth', [EV.PREDATION]: 'attack by a predator',
  [EV.INFECTED]: 'infection passed on', [EV.MATE]: 'mating',
};

export class Chronicle {
  entries: ChronicleEntry[] = [];
  private nextId = 1;
  private taken = 0;
  private counts = new Float64Array(KINDS * BINS);
  private total = 0;
  private threshold = MIN_BITS;
  private thresholdAt = 0;
  private lastAlways = new Map<number, number>();
  /** kinds whose first occurrence has been written or passed over */
  private firsts = new Set<number>();
  /** the long-run temperature anomaly last written down */
  private climate: number;
  private causes = new Set<number>();
  records = { age: 0, generation: 0, children: 0, depth: 0, high: 0, low: 0, community: 0, structure: 0 };
  private sim: ISim;
  private say: Describe;
  constructor(sim: ISim, say: Describe) { this.sim = sim; this.say = say; this.thresholdAt = sim.tick; this.climate = anomaly(sim); }

  /** Rarity on a fixed scale: 20 bits, about one in a million events, is 1. */
  private rel(bits: number): number { return Math.max(0, Math.min(1, bits / 20)); }
  add(kind: string, text: string, actors: number[], cell: number, weight: number, tick = this.sim.tick): void {
    this.entries.push({ id: this.nextId++, tick, kind, text, actors: actors.filter(a => a >= 0), cell, weight: r2(weight) });
    if (this.entries.length > CHRONICLE_MAX) this.prune();
  }
  /** For things measured by the observer itself, whose rarity is counted under their own name. */
  private named = new Map<string, number>();
  note(kind: string, text: string, actors: number[], cell: number): void {
    const c = this.named.get(kind) ?? 0;
    this.named.set(kind, c + 1); this.total++;
    this.add(kind, text, actors, cell, this.rel(Math.log2((this.total + 63) / (c + 1))));
  }
  /** Drops the least rare tenth from the older half. */
  private prune(): void {
    const half = this.entries.length >> 1, drop = Math.floor(CHRONICLE_MAX / 10);
    let pool = this.entries.slice(0, half).filter(e => !KEPT.has(e.kind));
    if (pool.length < drop) pool = this.entries.slice(0, half);
    const gone = new Set(pool.sort((a, b) => a.weight - b.weight || a.id - b.id).slice(0, drop).map(e => e.id));
    this.entries = this.entries.filter(e => !gone.has(e.id));
  }

  onEvent(raw: SimEvent): void {
    if (raw.k < 0 || raw.k >= KINDS) return;
    let e = raw;
    const q = e.k === EV.DEATH ? e.m ?? 0 : e.k === EV.BIRTH ? 0 : e.k === EV.DISCOVERY ? this.sim.world.materials[e.m ?? -1]?.depth ?? 0 : sizeClass(e.q ?? 0);
    const key = e.k * BINS + Math.min(BINS - 1, q);
    const seen = this.counts[key]++;
    // A first concerning somebody's doing is not used up by the same thing happening of itself.
    const first = !!FIRST[e.k] && (e.k !== EV.SOW || e.a >= 0) && !this.firsts.has(e.k);
    if (first) this.firsts.add(e.k);
    this.total++;
    const bits = Math.log2((this.total + 63) / (seen + 1));

    const wait = ALWAYS[e.k];
    let hazard = wait !== undefined;
    if (e.k === EV.FIRE) {
      // Fires lit by hand are acts, not hazards; they go through the rarity test like any other act, and say nothing
      // about how long ago the land last burned by itself. Whoever lit it decided to in this very tick.
      const by = this.sim.entities.find(x => x.act === ACT.IGNITE && x.cell === e.c && x.decisions[x.decisions.length - 1]?.tick === e.t);
      if (by) { e = { ...e, a: by.id }; hazard = false; }
    }
    // The climate wanders across the same mark again and again; only a real move from what was last written is news.
    if (e.k === EV.CLIMATE && Math.abs((e.q ?? 0) - this.climate) < CLIMATE_STEP) return;
    if (hazard) {
      const last = this.lastAlways.get(e.k);
      this.lastAlways.set(e.k, e.t);
      // Measured from the previous occurrence, so one long spell is one entry.
      if (last !== undefined && e.t - last < wait!) return;
    }
    if (e.k === EV.DISCOVERY && e.c < 0) e = { ...e, c: this.sim.byId.get(e.a)?.cell ?? -1 };
    if (hazard) {
      this.add(KIND_TEXT[e.k]!, this.text(e), [e.a, e.b], e.c, this.rel(bits), e.t);
      if (e.k === EV.CLIMATE) this.climate = e.q ?? 0;
      return;
    }
    if (e.k === EV.DEATH && !this.causes.has(e.m ?? -1)) {
      this.causes.add(e.m ?? -1);
      this.add('first', `First recorded death by ${CAUSE_NAMES[e.m ?? -1] ?? 'an unknown cause'}. ${this.text(e)}`, [e.a, e.b], e.c, this.rel(bits), e.t);
      return;
    }
    if (first) {
      this.add('first', `First recorded ${FIRST[e.k]}. ${this.text(e)}`, [e.a, e.b], e.c, this.rel(bits), e.t);
      return;
    }
    if (bits < MIN_BITS) return;
    this.threshold = Math.max(MIN_BITS, this.threshold - ((e.t - this.thresholdAt) * STEP_BITS * PACE) / 1000);
    this.thresholdAt = e.t;
    if (bits < this.threshold || this.told(e)) return;
    this.threshold += STEP_BITS;
    this.add(KIND_TEXT[e.k] ?? EV_NAMES[e.k].toLowerCase(), this.text(e), [e.a, e.b], e.c, this.rel(bits), e.t);
  }
  /** One telling reaches several listeners, and tellers repeat themselves; a killing is also a death. Neither is written twice. */
  private told(e: SimEvent): boolean {
    const last = this.entries[this.entries.length - 1];
    if (e.k === EV.KILL) return !!last && last.kind === 'death' && last.tick === e.t && last.actors[0] === e.b;
    if (e.k !== EV.STORY) return false;
    const tale = this.tale(e), since = e.t - ticksPerYear(this.sim.cfg);
    for (let i = this.entries.length - 1; i >= 0 && this.entries[i].tick >= since; i--) {
      const x = this.entries[i];
      if (x.actors[0] === e.a && (x.kind === 'story' || x.kind === 'first') && x.text.includes(tale)) return true;
    }
    return false;
  }
  private tale(e: SimEvent): string {
    return ` of ${this.say.concept(e.m ?? -1)}${(e.n ?? -1) >= 0 ? `, said to concern #${e.n}` : ''}; ${Math.round(e.q ?? 0)} ${Math.round(e.q ?? 0) === 1 ? 'remove' : 'removes'} from the event`;
  }

  private text(e: SimEvent): string {
    const s = this.say, a = `#${e.a}`, b = `#${e.b}`, m = e.m ?? -1, q = r2(e.q ?? 0), at = e.c >= 0 ? ` at ${s.place(e.c)}` : '';
    const from = e.b >= 0 && e.b !== e.a ? b : '';
    switch (e.k) {
      case EV.BIRTH: return `${a} was born to ${b}${m >= 0 && m !== e.b ? ` and #${m}` : ''}${at}, generation ${e.n ?? 0}.`;
      case EV.DEATH: {
        const years = r2((e.q ?? 0) / (this.sim.cfg.ticksPerDay * this.sim.cfg.daysPerYear));
        return `${a} died${at} aged ${years} years; cause: ${CAUSE_NAMES[m] ?? 'unknown'}${e.b >= 0 ? `, struck by ${b}` : ''}.`;
      }
      case EV.GIVE: return `${a} gave ${q} of ${s.matNamed(m)} to ${b}${at}.`;
      case EV.SEIZE: return !e.q ? `${a} tried to take ${s.mat(m)} from ${b} by force${at} and got nothing.` : `${a} took ${q} of ${s.matNamed(m)} from ${b} by force${at}.`;
      case EV.SWAP: return `${a} and ${b} exchanged ${q} of ${s.matNamed(m)} for ${r2(e.q2 ?? 0)} of ${s.matNamed(e.m2 ?? -1)}${at}.`;
      case EV.SWAP_REFUSED: return `${b} declined ${q} of ${s.mat(m)} from ${a} for ${r2(e.q2 ?? 0)} of ${s.mat(e.m2 ?? -1)}${at}.`;
      case EV.STRIKE: return `${a} struck ${b}${at}, damage ${q}.`;
      case EV.KILL: return `${a} killed ${b}${at}.`;
      case EV.SIGNAL: return `${a} signalled "${formText(e.n ?? 0)}" for ${s.concept(m)}${at}; ${Math.round(e.q ?? 0)} within hearing.`;
      case EV.HEED: {
        // What was acted on may be older than the last thing heard, which can be somebody else's; then its subject is not known here.
        const about = m >= 0 && this.sim.byId.get(e.a)?.heard?.from === e.b;
        return `${a} acted on a signal or mark of ${b}${about ? ` about ${s.concept(m)}` : ''}${at}.`;
      }
      case EV.MATE: return `${a} mated with ${b}${at}.`;
      case EV.DISCOVERY: {
        const mat = this.sim.world.materials[m], p = mat?.parents;
        return `${s.mat(m)} existed for the first time${at}${e.a >= 0 ? `, made by ${a}` : ''}${p ? ` from ${s.mat(p[0])} and ${s.mat(p[1])}` : ''}.`.replace(/^./, c => c.toUpperCase());
      }
      case EV.RECIPE_LEARNED: return `${a} learned to make ${s.matNamed(m)}${from ? ` from ${from}` : ' by trying'}${at}.`;
      case EV.PRACTICE_NEW: return `${a} began repeating a sequence of its own, practice ${e.n ?? -1}${m >= 0 ? `, a variant of practice ${m}` : ''}${at}${this.steps(e)}.`;
      case EV.PRACTICE_COPIED: return this.sim.byId.get(e.b) && !this.sim.byId.get(e.b)!.practices.some(p => p.id === e.n)
        ? `${a}, copying ${b} inexactly, arrived at practice ${e.n ?? -1}, a variant of practice ${m}${at}${this.steps(e)}.`
        : `${a} took over practice ${e.n ?? -1} from ${b}${at}${this.steps(e)}.`;
      case EV.AFFIX: return `${a} fixed ${q} of ${s.matNamed(m)} in place${at}${from ? `, onto what ${from} had begun` : ''}.`;
      case EV.DISMANTLE: return `${a} took ${q} of ${s.mat(m)} out of the structure${at}${from ? ` begun by ${from}` : ''}.`;
      case EV.MARK: return `${a} left the mark "${formText(e.n ?? 0)}"${at}.`;
      case EV.READ: return `${a} read the mark "${formText(e.n ?? 0)}" left by ${b}${at}${m >= 0 ? ` and took it for ${s.concept(m)}` : ' and made nothing of it'}.`;
      case EV.FIRE: return `Fire${at}${e.a >= 0 ? `, lit by ${a}` : ''}${e.q ? `, strength ${q}` : ''}.`;
      case EV.STORM: return `A storm formed${at}, power ${q}.`;
      case EV.DROUGHT: return `A drought began: rainfall has lately averaged ${q} of normal.`;
      case EV.CLIMATE: return `The long-run temperature has moved from ${offset(this.climate)} to ${offset(e.q ?? 0)}.`;
      case EV.OUTBREAK: return `Strain ${e.n ?? 0} appeared${e.a >= 0 ? ` in ${a}` : ''}${at}.`;
      case EV.INFECTED: return `${a} was infected with strain ${e.n ?? 0}${from ? ` by ${from}` : ''}${at}.`;
      case EV.STORY: return `${a} told ${b}${this.tale(e)}${at}.`;
      case EV.WORD_NEW: return `${a} coined "${formText(e.n ?? 0)}" for ${s.concept(m)}${at}.`;
      case EV.TAKE_OTHERS: return `${a} picked up ${q} of ${s.matNamed(m)} from a heap ${b} had last added to${at}.`;
      case EV.SOW: return e.a >= 0 ? `Some ${s.mat(m)} in a heap ${a} had last added to took root${at}.` : `Loose ${s.mat(m)} took root${at}.`;
      case EV.EXTINCTION: return e.text === 'prey' ? 'No small animals are left anywhere.' : e.text === 'predators' ? 'No predators are left anywhere.'
        : m >= 0 ? `No living ${s.mat(m)} is left anywhere.` : 'The last individual is dead.';
      case EV.INTERVENTION: return `${e.text ?? 'The operator intervened; no description was recorded'}.`;
      case EV.CAP_HIT: return e.text ? `A new material could not come into being because the ${e.text} is full (${q}). This is a limit of the machine, not of the world.` : `Conception was refused because the computational limit of ${this.sim.cfg.maxEntities} individuals was reached. This is a limit of the machine, not of the world.`;
      case EV.PREDATION: return `A predator attacked ${a}${at}, damage ${q}.`;
      case EV.PUT: return `${a} put down ${q} of ${s.matNamed(m)}${at}.`;
      default: return `${EV_NAMES[e.k]} ${a}${at}.`;
    }
  }
  private steps(e: SimEvent): string {
    const p = this.sim.byId.get(e.a)?.practices.find(x => x.id === e.n);
    return p ? `: ${p.steps.map(x => this.say.step(x)).join(', then ')}` : '';
  }

  /**
   * Records held by the measured population, written only when clearly beaten. The chance that the n-th
   * of n observations is the greatest is 1/n, so a record carries log2 n bits.
   */
  extreme(key: keyof Chronicle['records'], value: number, factor: number, n: number, text: () => string, actors: number[], cell: number): void {
    if (!(value > this.records[key] * factor)) return;
    const first = this.records[key] === 0;
    this.records[key] = value;
    if (!first) { this.total++; this.add('extreme', text(), actors, cell, this.rel(Math.log2(Math.max(1, n)))); }
  }

  fresh(): ChronicleEntry[] {
    const out = this.entries.slice(this.after(this.taken));
    if (out.length) this.taken = out[out.length - 1].id;
    return out.map(copy);
  }
  /** The `limit` entries immediately preceding entry id `before`, oldest first. */
  page(before: number, limit: number): { entries: ChronicleEntry[]; more: boolean } {
    const end = Number.isFinite(before) ? this.after(before - 1) : this.entries.length, from = Math.max(0, end - Math.max(0, Math.floor(limit)));
    return { entries: this.entries.slice(from, end).map(copy), more: from > 0 };
  }
  /** Index of the first entry with id > `id`. */
  private after(id: number): number {
    let lo = 0, hi = this.entries.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.entries[m].id <= id) lo = m + 1; else hi = m; }
    return lo;
  }

  serialize(): unknown {
    return {
      entries: this.entries.map(copy), nextId: this.nextId, taken: this.taken, counts: this.counts.slice(), total: this.total,
      threshold: this.threshold, thresholdAt: this.thresholdAt, last: [...this.lastAlways].map(x => [...x]), causes: [...this.causes], firsts: [...this.firsts], climate: this.climate,
      named: [...this.named].map(([name, n]) => ({ name, n })), records: { ...this.records },
    };
  }
  load(o: unknown): void {
    const d = o as {
      entries: ChronicleEntry[]; nextId: number; taken: number; counts: Float64Array; total: number; threshold: number; thresholdAt: number;
      last: [number, number][]; causes: number[]; firsts?: number[]; climate?: number; named: { name: string; n: number }[]; records: Chronicle['records'];
    };
    this.entries = d.entries.map(copy); this.nextId = d.nextId; this.taken = d.taken; this.counts.set(d.counts.subarray(0, this.counts.length)); this.total = d.total;
    this.threshold = d.threshold; this.thresholdAt = d.thresholdAt; this.lastAlways = new Map(d.last); this.causes = new Set(d.causes);
    this.named = new Map(d.named.map(x => [x.name, x.n])); this.records = { ...this.records, ...d.records };
    this.firsts = new Set(d.firsts ?? EV_NAMES.flatMap((_, k) => (this.counts.subarray(k * BINS, (k + 1) * BINS).some(n => n > 0) ? [k] : [])));
    if (d.climate !== undefined) this.climate = d.climate;
  }
}

const copy = (e: ChronicleEntry): ChronicleEntry => ({ ...e, actors: e.actors.slice() });
/** Doubling size classes: 0, ¼, ½, 1, 2, 4 … */
const sizeClass = (q: number): number => (q <= 0 ? 0 : Math.max(1, Math.min(BINS - 1, Math.floor(Math.log2(q)) + 4)));
const anomaly = (sim: ISim): number => sim.world.climate.tempAnomaly + sim.world.climate.forcedTemp;
const offset = (x: number): string => (Math.abs(x) < 0.05 ? 'its norm' : `${Math.abs(x).toFixed(1)} °C ${x > 0 ? 'above' : 'below'} its norm`);
