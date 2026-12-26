import { describe, expect, it } from 'vitest';
import { makeConfig } from '../src/engine/config.ts';
import { decode, encode } from '../src/engine/core/codec.ts';
import { Rng } from '../src/engine/core/rng.ts';
import { express, GENOME_N, HEAD_N } from '../src/engine/mind/genome.ts';
import { Sim } from '../src/engine/Sim.ts';
import {
  ACT, ACT_COUNT, CAUSE, CK, concept, EV, ev, GOAL, GOAL_COUNT, PROP_COUNT,
  type Entity, type ISim, type Material, type Relation, type SimEvent,
} from '../src/engine/types.ts';
import { Chronicle, CHRONICLE_MAX } from '../src/observer/chronicle.ts';
import { Describe } from '../src/observer/describe.ts';
import { Observer, STAT_DEFS } from '../src/observer/Observer.ts';
import { Pedigree } from '../src/observer/pedigree.ts';
import { History, ROWS_MAX, STAT_KEYS } from '../src/observer/stats.ts';
import { gini, Ring } from '../src/observer/util.ts';

/* ───────────── a hand-made world with known structure ───────────── */

const SIZE = 48, CLIQUE = 16, RELAY = 5;
const cellAt = (x: number, y: number): number => y * SIZE + x;

function entity(id: number, cell: number, rng: Rng): Entity {
  const genome = new Float32Array(GENOME_N).map(() => rng.gauss() * 0.3);
  return {
    id, born: -6000, generation: 0, parents: [-1, -1], children: [], genome, pheno: express(genome, makeConfig()), learned: new Float32Array(HEAD_N), cell, prevCell: cell,
    energy: 0.7, water: 0.7, warmth: 0.9, fatigue: 0.2, health: 1, stress: 0.1, libido: 0, curiosityLevel: 0.3, companyLevel: 0.5, kinLevel: 0,
    strain: -1, strainLoad: 0, immuneTo: [], gestating: null, inv: [{ mat: 0, qty: 1 + (id % 3) }], goal: null, goalLog: [], goalValue: new Float32Array(GOAL_COUNT),
    percept: { tick: 0, concepts: [], others: [] }, recent: [], long: [], stories: [], places: [], rel: new Map(), mats: new Map(), recipes: [], practices: [],
    lexC: new Int32Array(96), lexF: new Uint16Array(96), lexW: new Float32Array(96), lexN: 0, heard: null, enacting: null,
    act: ACT.REST, actMat: -1, actOther: -1, actCell: cell, busyUntil: 0, walking: 0, heeding: -1, harm: { cause: 0, by: -1 }, shown: 0, shownAct: 0, shownMat: -1, shownRecipe: null, shownPractice: -1, using: null, mass: 6, trace: [],
    lastPhi: new Float32Array(1), lastAct: -1, lastQ: 0, lastStanding: 0, pendingReward: 0, decisions: [], tally: new Float32Array(ACT_COUNT), skill: new Float32Array(ACT_COUNT),
  };
}
const bond = (valence: number, familiarity: number): Relation => ({ valence, familiarity, trust: 0.5, balance: 0, met: 0, last: 0, heeded: 0, harmed: 0, seen: -1 });
const material = (id: number, props: Record<number, number>): Material => {
  const p = new Float32Array(PROP_COUNT);
  for (const [k, v] of Object.entries(props)) p[Number(k)] = v;
  return { id, origin: 'mineral', source: id, props: p, parents: null, depth: 0, firstMadeBy: -1, firstMadeAt: -1 };
};
type Fake = Omit<{ -readonly [K in keyof ISim]: ISim[K] }, 'step' | 'intervene' | 'serialize' | 'hash'>;

function fake(seed: number): Fake {
  const n = SIZE * SIZE, f = (v = 0): Float32Array => new Float32Array(n).fill(v), rng = new Rng(seed, 99), cfg = makeConfig({ seed, size: SIZE });
  const world = {
    cfg, size: SIZE, terrain: new Uint8Array(n).fill(2), height: f(0.6), seaLevel: 0.3, moisture: f(0.5), fertility: f(0.5), temperature: f(15), flora: [f(2)], prey: f(0.1),
    predators: f(), minerals: [], fire: f(), wear: f(), fresh: new Uint8Array(n), piles: new Map(), structures: new Map(), marks: new Map(),
    climate: { tempAnomaly: 0, rain: 1, season: 0, daylight: 1, storm: null, forcedTemp: 0, forcedRain: 1 },
    materials: Array.from({ length: 8 }, (_, i) => material(i, i === RELAY ? { 2: 0.9, 3: 0.8 } : { 0: 0.6 })), floraMat: new Int32Array([0]), mineralMat: new Int32Array(0),
    preyMat: 1, remainsMat: 2, feltTemperature: () => 15, ledger: { grown: 0, decayed: 0, burned: 0 },
  };
  const entities: Entity[] = [], byId = new Map<number, Entity>();
  for (let i = 0; i < CLIQUE * 2; i++) {
    const e = entity(i + 1, cellAt(i < CLIQUE ? 10 : 34, i < CLIQUE ? 10 : 34), rng);
    entities.push(e); byId.set(e.id, e);
  }
  return { cfg, world: world as unknown as ISim['world'], tick: 0, entities, byId, nextId: entities.length + 1, interventions: [], decisionsMade: 0, sink: null };
}
const say = (e: Entity, pairs: [number, number][]): void => { pairs.forEach(([c, f], i) => { e.lexC[i] = c; e.lexF[i] = f; e.lexW[i] = 0.8; }); e.lexN = pairs.length; };
const TOPICS = Array.from({ length: 12 }, (_, i) => concept(CK.ACT, i));

/** Two cliques: mutual ties, own words, fixed gift partners, a relay material, fixed occupations, joint attacks, understood marks. */
function planted(seed: number): Fake {
  const s = fake(seed), rng = new Rng(seed, 7);
  for (const a of s.entities) {
    const side = a.id <= CLIQUE ? 0 : 1;
    for (const b of s.entities) if (a !== b) a.rel.set(b.id, (b.id <= CLIQUE ? 0 : 1) === side ? bond(0.6, 0.8) : bond(-0.3, 0.1));
    say(a, TOPICS.map((c, i) => [c, side * 500 + i * 3 + (rng.chance(0.1) ? 1 : 0)]));
  }
  return s;
}
/** The same population with every regularity removed: ties, words, partners, goods and occupations are drawn at random. */
function noise(seed: number): Fake {
  const s = fake(seed), rng = new Rng(seed, 8);
  for (const a of s.entities) say(a, TOPICS.map(c => [c, rng.int(1024)]));
  for (const a of s.entities) for (const b of s.entities) if (a.id < b.id && rng.chance(0.3)) { a.rel.set(b.id, bond(rng.next() * 0.5, 0.4)); b.rel.set(a.id, bond(rng.next() * 0.5, 0.4)); }
  return s;
}

function drive(s: Fake, obs: Observer, ticks: number, structured: boolean, seed: number): void {
  const rng = new Rng(seed, structured ? 1 : 2), send = (e: SimEvent): void => obs.onEvent(e), pick = (): Entity => s.entities[rng.int(s.entities.length)];
  /** what each individual was last paid with */
  const purse = new Map<number, number>();
  for (let k = 0; k < ticks; k++) {
    const t = s.tick;
    for (const e of s.entities) {
      const side = structured ? (e.id <= CLIQUE ? 10 : 34) : 22;
      e.cell = cellAt(side + rng.int(6), side + rng.int(6));
      const act = structured && rng.chance(0.8) ? [ACT.GATHER, ACT.COMBINE, ACT.AFFIX, ACT.PUT][e.id % 4] : rng.int(ACT_COUNT);
      e.act = act; e.tally[act]++;
    }
    const mates = (e: Entity): Entity[] => s.entities.filter(x => x !== e && (!structured || (x.id <= CLIQUE) === (e.id <= CLIQUE)));
    if (t % 6 === 0) {
      const e = pick(), to = structured ? s.byId.get(((e.id - 1) ^ 1) + 1)! : mates(e)[rng.int(s.entities.length - 1)];
      send(ev(EV.GIVE, t, e.id, to.id, e.cell, { m: 0, q: 1 }));
    }
    if (t % 5 === 0) {
      const a = pick(), m = mates(a), b = m[rng.int(m.length)], any = (): number => { const g = rng.int(5); return g === RELAY ? 6 : g; };
      if (structured) {
        // Whoever was last paid in the relay material spends it; everyone else sells goods for it.
        const pay = purse.get(a.id) === RELAY ? RELAY : any(), want = pay === RELAY ? any() : RELAY;
        send(ev(EV.SWAP, t, a.id, b.id, a.cell, { m: pay, q: 1, m2: want, q2: 1 }));
        purse.set(a.id, want); purse.set(b.id, pay);
      } else { const g = rng.int(8), h = (g + 1 + rng.int(7)) % 8; send(ev(EV.SWAP, t, a.id, b.id, a.cell, { m: g, q: 1, m2: h, q2: 1 })); }
    }
    if (t % 80 === 0) {
      const v = pick();
      const by = structured ? s.entities.filter(x => (x.id <= CLIQUE) !== (v.id <= CLIQUE)).slice(0, 8) : mates(v);
      for (let i = 0; i < 2; i++) { const a = by[(rng.int(4) * 2 + i) % by.length]; if (a !== v) send(ev(EV.STRIKE, t, a.id, v.id, v.cell, { q: 0.1 })); }
    }
    if (t % 25 === 0) {
      const a = pick(), m = mates(a), c = TOPICS[rng.int(TOPICS.length)];
      send(ev(EV.MARK, t, a.id, -1, a.cell, { n: 5, m: c }));
      for (let i = 0; i < 3; i++) { const r = m[rng.int(m.length)]; send(ev(EV.READ, t, r.id, a.id, a.cell, { n: 5, m: structured && rng.chance(0.7) ? c : TOPICS[rng.int(TOPICS.length)] })); }
    }
    { const a = pick(), m = mates(a); send(ev(EV.SIGNAL, t, a.id, -1, a.cell, { m: TOPICS[0], n: 3, q: 5 })); if (t % 3 === 0) send(ev(EV.HEED, t, m[rng.int(m.length)].id, a.id, a.cell, { m: TOPICS[0], n: 1 })); }
    s.tick++;
    obs.afterStep();
  }
}
const present = (o: Observer): string[] => o.culture().patterns.filter(p => p.present).map(p => p.key).sort();
/** Everything the observer could reach, as bytes. */
const bytes = (s: Fake): string => Buffer.from(encode({ e: s.entities, w: Object.fromEntries(Object.entries(s.world).filter(([, v]) => typeof v !== 'function')), t: s.tick })).toString('base64');
const same = (a: unknown, b: unknown): boolean => Buffer.compare(Buffer.from(encode(a)), Buffer.from(encode(b))) === 0;

/* ───────────── tests ───────────── */

describe('detectors', () => {
  it('find what was planted', () => {
    const s = planted(3), o = new Observer(s as ISim);
    drive(s, o, 2600, true, 3);
    const found = present(o);
    for (const k of ['relay', 'reciprocity', 'dialect', 'specialisation', 'coalition', 'marks']) expect(found, JSON.stringify(o.culture().patterns.find(p => p.key === k))).toContain(k);
    for (const k of ['kin', 'influence', 'epidemic', 'boom', 'collapse', 'lineage', 'cultivation', 'settlement', 'cumulative']) expect(found).not.toContain(k);
    expect(o.culture().patterns.find(p => p.key === 'relay')!.evidence).toContain(`M${RELAY}`);
    const appeared = o.chronicle(Infinity, 1e6).entries.filter(e => e.kind === 'pattern');
    expect(appeared.length).toBeGreaterThanOrEqual(6);
  });
  it('stay silent on noise', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = noise(seed), o = new Observer(s as ISim);
      drive(s, o, 2600, false, seed);
      expect(present(o), `seed ${seed}: ${JSON.stringify(o.culture().patterns.filter(p => p.present))}`).toEqual([]);
      // Silent, not absent: every question is answered with its numbers.
      expect(o.culture().patterns.every(p => /\d|\bno\b/i.test(p.evidence))).toBe(true);
    }
  });
});

/** Runs `each` for every tick before the observer looks. */
const live = (s: Fake, o: Observer, ticks: number, each: (t: number) => void): void => { for (let k = 0; k < ticks; k++) { each(s.tick); s.tick++; o.afterStep(); } };
const pattern = (o: Observer, key: string): { present: boolean; evidence: string } => o.culture().patterns.find(p => p.key === key)!;
const texts = (o: Observer | Chronicle): string[] => (o instanceof Chronicle ? o.page(Infinity, 1e6) : o.chronicle(Infinity, 1e6)).entries.map(e => e.text);

describe('planted positives and their controls', () => {
  it('influence: a few are followed more than hearing them explains', () => {
    const run = (followed: number): Observer => {
      const s = fake(4), o = new Observer(s as ISim), rng = new Rng(4, 5);
      live(s, o, 2600, t => {
        for (const e of s.entities) e.cell = cellAt(20 + rng.int(4), 20 + rng.int(4));
        for (let i = 0; i < 3; i++) { const a = s.entities[rng.int(32)]; o.onEvent(ev(EV.SIGNAL, t, a.id, -1, a.cell, { m: TOPICS[0], n: 3, q: 31 })); }
        const by = s.entities[3 + rng.int(29)], whom = rng.chance(followed) ? 1 + rng.int(3) : 1 + rng.int(32);
        if (whom !== by.id) o.onEvent(ev(EV.HEED, t, by.id, whom, by.cell, { m: TOPICS[0], n: 1 }));
      });
      return o;
    };
    expect(pattern(run(0.7), 'influence')).toMatchObject({ present: true });
    expect(pattern(run(0), 'influence')).toMatchObject({ present: false });
  });
  it('possession: counted from what was decided, although a taken heap leaves nothing to see', () => {
    const run = (own: number, others: number): Observer => {
      const s = fake(6), o = new Observer(s as ISim), rng = new Rng(6, 5), w = s.world.piles;
      s.entities.forEach((e, i) => { e.cell = cellAt(4 + (i % 8) * 4, 4 + (i >> 3) * 4); e.mats.set(0, { mat: 0, value: 0.5, eat: 0, eaten: 0, n: 1, swapped: 0 }); });
      live(s, o, 2600, t => {
        for (const e of s.entities) {
          const p = w.get(e.cell), took = !!p && rng.chance(p.depositor === e.id ? own : others);
          e.act = took ? ACT.TAKE : ACT.REST;
          e.decisions = [{ tick: t, chosen: 0, options: [], goal: -1, goalRef: -1, explored: false, reward: 0 }];
          if (took) w.delete(e.cell); else if (!p && rng.chance(0.1)) w.set(e.cell, { cell: e.cell, stacks: [{ mat: 0, qty: 1 }], depositor: rng.chance(0.5) ? e.id : 1 + (e.id % 32), tick: t });
        }
      });
      return o;
    };
    const yes = pattern(run(0.3, 0.05), 'possession');
    expect(yes.present).toBe(true);
    const [, a, b] = /in ([\d.]+)% of .* and ([\d.]+)% of/.exec(yes.evidence)!.map(Number);
    expect(a).toBeGreaterThan(25); expect(a).toBeLessThan(35); expect(b).toBeGreaterThan(3); expect(b).toBeLessThan(7);
    expect(pattern(run(0.15, 0.15), 'possession').present).toBe(false);
  });
  it('territory: four neighbours on parallel strips, not on the same one', () => {
    const run = (apart: number): Observer => {
      const s = fake(8), rng = new Rng(8, 5), group = (id: number): number => (id - 1) >> 3;
      for (const x of s.entities) for (const y of s.entities) if (x !== y) x.rel.set(y.id, group(x.id) === group(y.id) ? bond(0.6, 0.8) : bond(-0.3, 0.1));
      const o = new Observer(s as ISim);
      live(s, o, 2600, () => { for (const e of s.entities) e.cell = cellAt(16 + apart * group(e.id) + rng.int(4), rng.int(48)); });
      return o;
    };
    const strips = pattern(run(4), 'territory');
    expect(strips.present, strips.evidence).toBe(true);
    expect(pattern(run(0), 'territory')).toMatchObject({ present: false });
  });
  it('boom and lineage: births, all in one line or in every line', () => {
    const run = (one: boolean): Observer => {
      const s = fake(10), o = new Observer(s as ISim), rng = new Rng(10, 5);
      live(s, o, 3600, t => {
        if (t % 30) return;
        if (s.entities.length > 90) {
          const e = s.entities.splice(rng.int(8), 1)[0]; s.byId.delete(e.id);
          o.onEvent(ev(EV.DEATH, t, e.id, -1, e.cell, { m: CAUSE.AGE, q: 6000 }));
        }
        const pool = one ? s.entities.filter(e => e.id === 1 || e.id > 32) : s.entities.slice(-32), m = pool.length ? pool[rng.int(pool.length)] : s.entities[0];
        const c = { ...entity(s.nextId, m.cell, rng), born: t, generation: m.generation + 1, parents: [m.id, m.id === 2 ? 3 : 2] as [number, number] };
        s.nextId++; m.children.push(c.id); s.entities.push(c); s.byId.set(c.id, c);
        o.onEvent(ev(EV.BIRTH, t, c.id, m.id, m.cell, { m: c.parents[1], n: c.generation }));
      });
      return o;
    };
    const o = run(true), said = texts(o).join('\n');
    expect(said).toContain('Measured from now on: population grew faster'); expect(said).not.toContain('population fell faster');
    expect(pattern(o, 'lineage')).toMatchObject({ present: true }); expect(pattern(o, 'lineage').evidence).toContain('#1 ');
    expect(pattern(run(false), 'lineage').present).toBe(false);
  });
  it('cumulative: a technique changed by successive originators, not one merely handed on', () => {
    const run = (changed: boolean): Observer => {
      const s = fake(12);
      s.entities.forEach((e, i) => { e.generation = i % 4; });
      const o = new Observer(s as ISim);
      live(s, o, 1400, t => {
        if (t % 10 || t >= 120) return;
        const g = Math.min(3, Math.floor(t / 10)), x = s.entities[t < 40 ? g : 4 * (t / 10) + 3], id = changed ? g + 1 : 1, steps = [ACT.GATHER, ACT.PUT, ACT.TAKE, ACT.REST, ACT.AFFIX].slice(0, changed ? g + 2 : 2).map(act => ({ act, mat: 0 }));
        if (!x) return;
        x.practices.push({ id, parent: changed ? g : -1, steps, value: 0.1, uses: 1, from: t ? 1 : -1, tick: t });
        if (changed && g === 0) x.practices[0].parent = -1;
        o.onEvent(ev(t ? EV.PRACTICE_COPIED : EV.PRACTICE_NEW, t, x.id, t ? 1 : -1, x.cell, { n: id, m: x.practices[0].parent }));
      });
      return o;
    };
    expect(pattern(run(true), 'cumulative')).toMatchObject({ present: true });
    expect(pattern(run(false), 'cumulative')).toMatchObject({ present: false });
  });
  it('reciprocity is not read into gifts made at random within company that comes and goes', () => {
    let judged = 0;
    for (const seed of [1, 2, 3, 4]) {
      const s = fake(seed), o = new Observer(s as ISim), rng = new Rng(seed, 21);
      live(s, o, 2600, t => {
        // Groups of four re-form four times a year; whoever gives, gives to any of the three at hand.
        if (t % 300 === 0) { const c = Array.from({ length: 32 }, (_, i) => cellAt(4 + (i % 8) * 5, 4)); for (const e of s.entities) e.cell = c.splice(rng.int(c.length), 1)[0]; }
        if (t % 2) return;
        const a = s.entities[rng.int(32)], near = s.entities.filter(x => x !== a && x.cell === a.cell);
        if (near.length) o.onEvent(ev(EV.GIVE, t, a.id, near[rng.int(near.length)].id, a.cell, { m: 0, q: 1 }));
      });
      expect(texts(o).filter(x => x.includes('those who gave before'))).toEqual([]);
      if (/expected/.test(pattern(o, 'reciprocity').evidence)) judged++;
    }
    expect(judged).toBeGreaterThan(0);
  });
  it('cultivation is not read into going back to where matter is habitually laid down', () => {
    const run = (sownOnly: boolean): Observer => {
      const s = fake(14), o = new Observer(s as ISim), rng = new Rng(14, 5), home = s.entities.map((_, i) => cellAt(3 + (i % 8) * 5, 3 + (i >> 3) * 5));
      Object.assign(s.world.materials[0], { origin: 'flora' });
      live(s, o, 3000, t => {
        s.entities.forEach((e, i) => {
          const sown = i % 4 === 0, tied = sown || !sownOnly;
          if (sown && t === 0) o.onEvent(ev(EV.SOW, t, e.id, -1, home[i], { m: 0, q: 1 }));
          if (!sown && t < 60) o.onEvent(ev(EV.PUT, t, e.id, -1, home[i], { m: 0, q: 1 }));
          e.act = ACT.GATHER; e.cell = tied && rng.chance(0.4) ? home[i] : home[i] + SIZE * (rng.int(3) - 1) + rng.int(3) - 1;
        });
      });
      return o;
    };
    expect(pattern(run(true), 'cultivation')).toMatchObject({ present: true });
    expect(pattern(run(false), 'cultivation')).toMatchObject({ present: false });
  });
});

describe('statements hold for the whole population', () => {
  it('a record for children counts fathers, and one for age yields to the living', () => {
    const s = fake(1), o = new Observer(s as ISim), father = s.byId.get(1)!;
    const born = (id: number, mother: number): void => {
      for (const p of [mother, 1]) s.byId.get(p)!.children.push(id);
      const c = { ...entity(id, 5, new Rng(id)), born: s.tick, generation: 1, parents: [mother, 1] as [number, number] };
      s.entities.push(c); s.byId.set(id, c); o.onEvent(ev(EV.BIRTH, s.tick, id, mother, 5, { m: 1, n: 1 }));
    };
    // Father of six by different mothers before any mother has two.
    for (let i = 0; i < 6; i++) born(100 + i, 2 + i);
    born(110, 2); born(111, 2);
    expect(father.children.length).toBe(8);
    const said = texts(o).filter(t => t.includes('children'));
    expect(said.length).toBeGreaterThan(0); expect(said.every(t => t.startsWith('#1 '))).toBe(true);
    const die = (id: number, q: number): void => { const e = s.byId.get(id)!; e.health = 0; s.byId.delete(id); o.onEvent(ev(EV.DEATH, s.tick, id, -1, 5, { m: CAUSE.AGE, q })); s.entities.splice(s.entities.indexOf(e), 1); };
    s.byId.get(9)!.born = -9000; s.byId.get(8)!.born = -2000; s.byId.get(7)!.born = -4000;
    die(8, 2000); die(7, 4000);
    expect(texts(o).some(t => /greatest age/.test(t))).toBe(false);
  });
  it('the share of the largest community is a share of the living', () => {
    const s = planted(5), o = new Observer(s as ISim);
    drive(s, o, 720, true, 5);
    const k = 1 + o.statKeys.indexOf('largestCommunity');
    expect(o.statRows(-1).at(-1)![k]).toBeCloseTo(0.5);
    for (let id = 1; id <= 12; id++) s.byId.delete(id);
    s.entities.splice(0, 12);
    for (let id = 17; id <= 28; id++) s.byId.delete(id);
    s.entities.splice(4, 12);
    live(s, o, 60, () => {});
    expect(o.graph().communities[0].size).toBe(16);
    expect(o.statRows(-1).at(-1)![k]).toBeCloseTo(0.5);
  });
  it('wildfires are written down among fires lit by hand, and only the one who lit it is named', () => {
    const s = fake(1), c = new Chronicle(s as ISim, new Describe(s as ISim)), e = s.entities[0];
    for (let t = 0; t < 600; t += 20) {
      e.act = ACT.IGNITE; e.decisions = [{ tick: t, chosen: 0, options: [], goal: -1, goalRef: -1, explored: false, reward: 0 }];
      c.onEvent(ev(EV.FIRE, t, -1, -1, e.cell, { q: 2 }));
    }
    c.onEvent(ev(EV.FIRE, 590, -1, -1, 7, { q: 2 }));
    c.onEvent(ev(EV.FIRE, 700, -1, -1, e.cell, { q: 2 }));
    const wild = texts(c).filter(t => !t.includes('lit by'));
    expect(wild).toHaveLength(2);
  });
  it('the climate is written down when it has moved, and one tale told to many is one entry', () => {
    const s = fake(1), c = new Chronicle(s as ISim, new Describe(s as ISim));
    [1.2, 0.28, 1.15, 0.3, 1.2, 1.8, 0.35, 0.1, -1.6].forEach((q, i) => c.onEvent(ev(EV.CLIMATE, i * 200, -1, -1, -1, { q })));
    expect(texts(c)).toEqual(['The long-run temperature has moved from its norm to 1.8 °C above its norm.', 'The long-run temperature has moved from 1.8 °C above its norm to 0.1 °C above its norm.', 'The long-run temperature has moved from 0.1 °C above its norm to 1.6 °C below its norm.']);
    for (let i = 0; i < 100000; i++) c.onEvent(ev(EV.SIGNAL, 2000, 1, -1, 3, { m: 0, n: 1, q: 4 }));
    for (const b of [3, 4, 5]) c.onEvent(ev(EV.STORY, 2100, 1, b, 3, { m: 0, q: 1, n: 9 }));
    c.onEvent(ev(EV.STORY, 2130, 1, 3, 3, { m: 0, q: 1, n: 9 }));
    c.onEvent(ev(EV.STORY, 2140, 2, 3, 3, { m: 0, q: 2, n: 9 }));
    expect(texts(c).filter(t => t.includes(' told '))).toHaveLength(2);
  });
  it('says what a signal was about only when it was the signal acted on, and a first deed is not used up by nature', () => {
    const s = fake(1), c = new Chronicle(s as ISim, new Describe(s as ISim)), e = s.byId.get(1)!;
    e.heard = { from: 3, concept: TOPICS[2], form: 1, cell: 0, good: 1, tick: 0 };
    c.onEvent(ev(EV.HEED, 0, 1, 2, 5, { m: TOPICS[2], n: 1 }));
    expect(texts(c)[0]).toBe('First recorded acting on another\u2019s signal or mark. #1 acted on a signal or mark of #2 at (5, 0).');
    c.onEvent(ev(EV.SOW, 1, -1, -1, 5, { m: 0, q: 0.1 })); c.onEvent(ev(EV.SOW, 2, 4, -1, 5, { m: 0, q: 0.1 }));
    expect(texts(c).at(-1)).toMatch(/^First recorded sprouting .* a heap #4 had last added to took root/);
  });
});

describe('exposure-corrected care', () => {
  /** Eight families of four; gifts go to siblings or to anyone nearby. */
  const run = (toKin: boolean): Observer => {
    const s = fake(7), rng = new Rng(7, 3);
    s.entities.forEach((e, i) => { const f = 1000 + (i >> 2) * 2; e.id += 2000; e.parents = [f, f + 1]; });
    s.byId.clear(); for (const e of s.entities) s.byId.set(e.id, e);
    const o = new Observer(s as ISim);
    for (let k = 0; k < 2600; k++) {
      for (const e of s.entities) e.cell = cellAt(20 + rng.int(6), 20 + rng.int(6));
      if (k % 5 === 0) {
        const i = rng.int(32), j = toKin && rng.chance(0.7) ? (i & ~3) + rng.int(4) : rng.int(32);
        if (i !== j) o.onEvent(ev(EV.GIVE, s.tick, s.entities[i].id, s.entities[j].id, s.entities[i].cell, { m: 0, q: 1 }));
      }
      s.tick++; o.afterStep();
    }
    return o;
  };
  it('is reported when gifts favour relatives, not when relatives are merely near', () => {
    expect(present(run(true))).toContain('kin');
    expect(present(run(false))).not.toContain('kin');
  });
});

describe('demography and land', () => {
  it('reports a collapse, a sown patch returned to, an epidemic and lasting settlement when they are there', () => {
    const s = fake(9), o = new Observer(s as ISim), rng = new Rng(9, 4), sown = [0, 1, 2, 3, 4, 5].map(i => cellAt(6 + i * 3, 12));
    s.world.structures.set(cellAt(9, 11), { cell: cellAt(9, 11), stacks: [{ mat: 0, qty: 5 }], maker: 1, tick: 0, mass: 5, insulation: 0.2, hardness: 0.5, lustre: 0 });
    for (let k = 0; k < 2900; k++) {
      const t = s.tick;
      if (k === 0) sown.forEach((c, i) => o.onEvent(ev(EV.SOW, t, i + 1, -1, c, { m: 0, q: 1 })));
      s.entities.forEach((e, i) => {
        // The first six tend their own cell; the rest sit by the structure, sometimes wandering off.
        e.act = i < 6 && rng.chance(0.5) ? ACT.GATHER : ACT.REST;
        e.cell = i < 6 ? (rng.chance(0.7) ? sown[i] : sown[i] + SIZE * (rng.int(3) - 1) + rng.int(3) - 1) : rng.chance(0.8) ? cellAt(8 + rng.int(3), 10 + rng.int(2)) : rng.int(SIZE * SIZE);
      });
      if (k > 1900 && k % 40 === 0 && s.entities.length > 12) {
        const e = s.entities.pop()!; s.byId.delete(e.id);
        o.onEvent(ev(EV.DEATH, t, e.id, -1, e.cell, { m: CAUSE.DISEASE, q: 7000 }));
      }
      if (k === 2600) for (const e of s.entities) { e.strain = 4; e.strainLoad = 0.5; o.onEvent(ev(EV.INFECTED, t, e.id, 1, e.cell, { n: 4 })); }
      s.tick++; o.afterStep();
    }
    const got = o.culture().patterns;
    for (const k of ['collapse', 'cultivation', 'epidemic', 'settlement']) expect(got.find(p => p.key === k), k).toMatchObject({ present: true });
    expect(got.find(p => p.key === 'boom')!.present).toBe(false);
  });
});

describe('communities', () => {
  it('match the planted cliques, keep their identity, and record a merger', () => {
    const s = planted(5), o = new Observer(s as ISim);
    drive(s, o, 1000, true, 5);
    const g = o.graph();
    expect(g.communities.map(c => c.size)).toEqual([CLIQUE, CLIQUE]);
    const id = o.entityView(1)!.community;
    expect(o.communityView(id)!.members).toEqual(Array.from({ length: CLIQUE }, (_, i) => i + 1));
    expect(g.communities[o.communityOf(1)].id).toBe(id);
    expect(o.communityOf(1)).not.toBe(o.communityOf(CLIQUE + 1));
    const c = o.communityView(id)!;
    expect(c.cohesion).toBeCloseTo(0.6); expect(c.hostilityOut).toBeCloseTo(-0.3);
    expect(c.dialect).toBeGreaterThan(0.6); expect(c.kinship).toBe(0); expect(c.exchange.gifts).toBeGreaterThan(20); expect(c.exchange.seizures).toBe(0);
    // A few leave: still the same community.
    for (let i = 1; i <= 3; i++) { s.byId.get(i)!.rel.clear(); for (const e of s.entities) e.rel.delete(i); }
    drive(s, o, 600, true, 6);
    expect(o.entityView(8)!.community).toBe(id);
    // Everyone becomes attached to everyone.
    for (const a of s.entities) for (const b of s.entities) if (a !== b) a.rel.set(b.id, bond(0.8, 0.9));
    drive(s, o, 1800, true, 7);
    expect(o.graph().communities.length).toBe(1);
    expect(o.chronicle(Infinity, 1e6).entries.some(e => e.kind === 'merge')).toBe(true);
  });
  it('are not found where no ties exist', () => {
    const s = fake(1), o = new Observer(s as ISim);
    s.entities.forEach((e, i) => { e.cell = cellAt((i % 6) * 8, Math.floor(i / 6) * 8); });
    for (let k = 0; k < 900; k++) { s.tick++; o.afterStep(); }
    expect(o.graph().communities).toEqual([]);
    expect(o.communityOf(1)).toBe(-1);
  });
});

describe('observation does not touch', () => {
  it('leaves every simulated object byte-identical, and hands out no references', () => {
    const s = planted(2), o = new Observer(s as ISim);
    const e = s.entities[0];
    e.goal = { kind: GOAL.APPROACH, ref: 2, born: 0, urgency: 0.5, progress: 0, reward: 0, from: -1 };
    e.practices.push({ id: 1, parent: -1, steps: [{ act: ACT.GATHER, mat: 0 }, { act: ACT.PUT, mat: 0 }], value: 0.2, uses: 3, from: -1, tick: 0 });
    e.long.push({ tick: 1, act: ACT.GIVE, concept: concept(CK.MATERIAL, 0), other: 2, cell: 30, value: 0.5, surprise: 0, strength: 1, hops: 0, subject: 1, by: 1, distortions: 0 });
    drive(s, o, 700, true, 2);
    const before = bytes(s), rec = o.serialize();
    // drive() itself moves the fixture, so from here on only the observer acts.
    const tick = s.tick;
    for (let k = 0; k < 1300; k++) { s.tick++; o.afterStep(); }
    s.tick = tick;
    const wreck = (v: unknown): void => {
      if (ArrayBuffer.isView(v)) (v as Uint8Array).fill(77);
      else if (Array.isArray(v)) { v.forEach(wreck); v.length = 0; }
      else if (v && typeof v === 'object') for (const k of Object.keys(v)) { wreck((v as Record<string, unknown>)[k]); (v as Record<string, unknown>)[k] = null; }
    };
    for (const id of [1, 2]) wreck(o.entityView(id));
    wreck(o.cellView(e.cell)); wreck(o.communityView(o.entityView(5)!.community)); wreck(o.graph()); wreck(o.culture()); wreck(o.statRows(-1)); wreck(o.chronicle(1e9, 50)); wreck(o.newEntries()); wreck(o.takePulses());
    expect(bytes(s)).toBe(before);
    expect(o.entityView(1)!.goal!.text).toBe('approach #2');
    expect(o.entityView(1)!.memories[0].text).toContain('give, nourishing mineral M0, involving #2');
    expect(o.graph().communities.length).toBe(2);
    wreck(rec);
    expect(o.statRows(-1).flat().every(Number.isFinite)).toBe(true);
  });
  it('gives a real world the same history with and without an observer, and resumes identically', () => {
    const cfg = makeConfig({ seed: 11, size: 48, founders: 60 }), bare = new Sim(cfg), watched = new Sim(cfg), o = new Observer(watched);
    watched.sink = e => o.onEvent(e);
    for (let i = 0; i < 900; i++) { bare.step(); watched.step(); o.afterStep(); if (i % 50 === 0) { o.graph(); o.culture(); o.entityView(watched.entities[0]?.id ?? 1); } }
    expect(watched.hash()).toBe(bare.hash());
    const saved = decode(encode(o.serialize())), sim2 = Sim.restore(decode(encode(watched.serialize()))), o2 = Observer.restore(sim2, saved);
    sim2.sink = e => o2.onEvent(e);
    expect(same(o2.serialize(), o.serialize())).toBe(true);
    for (let i = 0; i < 700; i++) { watched.step(); o.afterStep(); sim2.step(); o2.afterStep(); }
    expect(same(o2.serialize(), o.serialize())).toBe(true);
    expect(o.statRows(-1).flat().every(Number.isFinite)).toBe(true);
    expect(o.statRows(-1)[0]).toHaveLength(STAT_DEFS.length + 1);
  }, 60000);
});

describe('persistence', () => {
  it('restores to an observer that measures exactly the same afterwards', () => {
    const s = planted(4), o = new Observer(s as ISim);
    drive(s, o, 1500, true, 4);
    const r = Observer.restore(s as ISim, decode(encode(o.serialize())));
    expect(same(r.serialize(), o.serialize())).toBe(true);
    for (let k = 0; k < 1300; k++) {
      const e = ev(EV.GIVE, s.tick, 1 + (k % 16), 1 + ((k * 7 + 3) % 16), 20, { m: 0, q: 1 });
      o.onEvent(e); r.onEvent(e); s.tick++; o.afterStep(); r.afterStep();
    }
    expect(same(r.serialize(), o.serialize())).toBe(true);
    expect(r.newEntries()).toEqual(o.newEntries());
    expect(() => Observer.restore(s as ISim, { v: 99 })).toThrow();
  });
});

describe('the dead', () => {
  it('are remembered by what was recorded and nothing more', () => {
    const s = fake(1), o = new Observer(s as ISim), e = s.byId.get(3)!, f = s.byId.get(4)!;
    e.children.push(90); e.health = 0; s.tick = 40;
    s.byId.delete(3);
    o.onEvent(ev(EV.DEATH, 40, 3, 4, e.cell, { m: CAUSE.VIOLENCE, q: 6040 }));
    s.entities.splice(2, 1);
    const child = { ...entity(91, f.cell, new Rng(1)), parents: [4, 3] as [number, number], generation: 1, born: 50 };
    s.entities.push(child); s.byId.set(91, child);
    o.onEvent(ev(EV.BIRTH, 50, 91, 4, f.cell, { m: 3, n: 1 }));
    const v = Observer.restore(s as ISim, decode(encode(o.serialize()))).entityView(3)!;
    expect(v).toMatchObject({ alive: false, bornTick: -6000, diedTick: 40, cause: 'violence, struck by #4', children: [90, 91], memories: [], relations: [], lexicon: [], goal: null });
    expect(v.traits.find(t => t.name === 'size')!.value).toBeCloseTo(e.pheno.size);
    expect(o.entityView(5555)).toBeNull();
    expect(o.chronicle(Infinity, 10).entries.some(x => x.kind === 'first' && /First recorded death by violence/.test(x.text))).toBe(true);
  });
  it('still connect their descendants', () => {
    const p = new Pedigree();
    for (const id of [1, 2, 3, 9]) p.add(id, -1, -1, 0);
    p.add(10, 1, 2, 1); p.add(11, 1, 2, 1); p.add(12, 1, 3, 1); p.add(20, 10, 9, 2); p.add(21, 11, 3, 2);
    expect(p.relatedness(1, 10)).toBe(0.5); expect(p.relatedness(10, 11)).toBe(0.5); expect(p.relatedness(10, 12)).toBe(0.25);
    expect(p.relatedness(10, 21)).toBe(0.25); expect(p.relatedness(20, 21)).toBe(0.125); expect(p.relatedness(1, 2)).toBe(0); expect(p.relatedness(20, 1)).toBe(0.25);
    expect(p.lineage(20)).toBe(1); expect(p.lineage(21)).toBe(1);
  });
});

describe('chronicle', () => {
  it('writes by rarity, always records interventions, and stays bounded', () => {
    const s = fake(1), c = new Chronicle(s as ISim, new Describe(s as ISim));
    for (let t = 0; t < 400000; t++) {
      c.onEvent(ev(EV.SIGNAL, t, 1, -1, 3, { m: 0, n: 1, q: 4 }));
      if (t % 1000 === 0) c.onEvent(ev(EV.GIVE, t, 1, 2, 3, { m: 0, q: 1 }));
    }
    c.onEvent(ev(EV.INTERVENTION, 400000, -1, -1, -1, { text: 'Operator set rainfall to 50% of natural' }));
    c.onEvent(ev(EV.KILL, 400001, 1, 2, 3));
    const all = c.page(Infinity, 1e6).entries, n = (k: string): number => all.filter(e => e.kind === k).length;
    expect(n('signal')).toBeLessThan(5);
    expect(n('gift')).toBeGreaterThan(20);
    expect(n('intervention')).toBe(1);
    expect(all.at(-1)).toMatchObject({ kind: 'first' });
    expect(all.at(-1)!.weight).toBeGreaterThan(0.9);
    expect(all.every(e => e.weight >= 0 && e.weight <= 1)).toBe(true);
    expect(all.length / 400).toBeLessThan(20);
    for (let i = 0; i < CHRONICLE_MAX * 2; i++) c.add('gift', 'x', [], -1, i % 10 ? 0.2 : 0.9, 400002 + i);
    const kept = c.page(Infinity, 1e6).entries;
    expect(kept.length).toBeLessThanOrEqual(CHRONICLE_MAX);
    expect(kept.some(e => e.kind === 'intervention')).toBe(true);
    const old = kept.slice(0, kept.length >> 2).filter(e => e.text === 'x');
    expect(old.filter(e => e.weight === 0.9).length / old.length).toBeGreaterThan(0.15);
    const page = c.page(kept[10].id, 4);
    expect(page.entries.map(e => e.id)).toEqual(kept.slice(6, 10).map(e => e.id)); expect(page.more).toBe(true);
    expect(c.fresh().length).toBe(kept.length); expect(c.fresh()).toEqual([]);
  });
});

describe('history', () => {
  it('halves the resolution of the older half without changing rates', () => {
    const h = new History(), n = ROWS_MAX * 2 + 7;
    for (let i = 0; i < n; i++) h.push([i * 60, ...STAT_KEYS.map((_, k) => (k === 0 ? i : 3))]);
    const rows = h.since(-1);
    expect(rows.length).toBeLessThanOrEqual(ROWS_MAX);
    expect(rows.every(r => r[2] === 3)).toBe(true);
    expect(rows.every((r, i) => !i || r[0] > rows[i - 1][0])).toBe(true);
    expect(rows.at(-1)![0]).toBe((n - 1) * 60);
    expect(rows.at(-1)![0] - rows.at(-1000)![0]).toBe(999 * 60);
    expect(h.since(rows.at(-3)![0])).toHaveLength(2);
    expect(same(History.restore(decode(encode(h.serialize()))).serialize(), h.serialize())).toBe(true);
  });
});

describe('helpers', () => {
  it('gini and ring behave', () => {
    expect(gini([1, 1, 1, 1])).toBeCloseTo(0); expect(gini([0, 0, 0, 4])).toBeCloseTo(0.75); expect(gini([])).toBe(0);
    const r = new Ring(2, 4);
    for (let i = 0; i < 10; i++) r.push(i, i * i);
    expect([0, 1, 2, 3].map(i => r.at(i, 1))).toEqual([36, 49, 64, 81]); expect(r.since(8)).toBe(2);
    const q = Ring.restore(2, 4, r.serialize()); q.push(10, 100); r.push(10, 100);
    expect(q.serialize()).toEqual(r.serialize());
  });
});
