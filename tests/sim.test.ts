import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { decode, encode } from '../src/engine/core/codec.ts';
import { makeConfig } from '../src/engine/config.ts';
import { G_CARE, HEAD_N, founderGenome, rewardWeights } from '../src/engine/mind/genome.ts';
import { Rng, hash32 } from '../src/engine/core/rng.ts';
import { Sim } from '../src/engine/Sim.ts';
import { ACT_COUNT, DRIVE, EV, type SimEvent } from '../src/engine/types.ts';

const run = (sim: Sim, n: number): Sim => { for (let i = 0; i < n; i++) sim.step(); return sim; };
const mix = (e: { tally: Float32Array }): number[] => { const s = e.tally.reduce((a, b) => a + b, 0) || 1; return [...e.tally].map(x => x / s); };
const L1 = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0);

describe('causality', () => {
  it('same seed, same history; different seed, different history', () => {
    const a = run(new Sim(makeConfig({ seed: 11 })), 800).hash();
    expect(run(new Sim(makeConfig({ seed: 11 })), 800).hash()).toBe(a);
    expect(run(new Sim(makeConfig({ seed: 12 })), 800).hash()).not.toBe(a);
  });

  it('PERSISTENCE: a world saved, encoded, reloaded and resumed is bit-identical to one never stopped', () => {
    const whole = run(new Sim(makeConfig({ seed: 5 })), 1500);
    const half = run(new Sim(makeConfig({ seed: 5 })), 700);
    const back = Sim.restore(decode(encode(half.serialize())));
    expect(back.hash()).toBe(half.hash());
    const e = half.entities[0], f = back.byId.get(e.id)!;
    expect(f.long).toEqual(e.long); expect([...f.rel]).toEqual([...e.rel]); expect(f.learned).toEqual(e.learned);
    expect(run(back, 800).hash()).toBe(whole.hash());
  });

  it('listening does not change anything', () => {
    const heard: SimEvent[] = [];
    const a = new Sim(makeConfig({ seed: 8 })); a.sink = e => { heard.push(e); };
    const b = new Sim(makeConfig({ seed: 8 }));
    expect(run(a, 900).hash()).toBe(run(b, 900).hash());
    expect(heard.length).toBeGreaterThan(100);
  });

  it('state stays finite and bounded', () => {
    const s = run(new Sim(makeConfig({ seed: 3 })), 2500);
    for (const e of s.entities) {
      for (const v of [e.energy, e.water, e.warmth, e.fatigue, e.health, e.stress, e.libido, e.companyLevel, e.curiosityLevel]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
      expect(e.learned.every(Number.isFinite)).toBe(true); expect(e.inv.every(x => x.qty > 0 && Number.isFinite(x.qty))).toBe(true);
      for (const r of e.rel.values()) { expect(Math.abs(r.valence)).toBeLessThanOrEqual(1); expect(r.trust).toBeGreaterThanOrEqual(0); expect(r.trust).toBeLessThanOrEqual(1); }
      expect(s.world.passable(e.cell)).toBe(true);
    }
  });
});

describe('conservation and honest information', () => {
  it('matter is neither made nor lost: land, hands, bodies and flows balance through births, deaths, craft, fire and exchange', () => {
    for (const seed of [2, 6]) {
      const s = new Sim(makeConfig({ seed })), w = s.world;
      const total = (): number => {
        let m = 0; for (const f of w.flora) for (const x of f) m += x; for (const x of w.prey) m += x; for (const f of w.minerals) for (const x of f) m += x;
        for (const p of w.piles.values()) for (const k of p.stacks) m += k.qty; for (const p of w.structures.values()) for (const k of p.stacks) m += k.qty;
        for (const e of s.entities) { m += e.mass; for (const k of e.inv) m += k.qty; }
        return m + s.flows.eaten + s.flows.lost - w.ledger.grown + w.ledger.decayed + w.ledger.burned;
      };
      const t0 = total(); let births = 0; s.sink = e => { if (e.k === EV.BIRTH) births++; };
      run(s, 2600); expect(births).toBeGreaterThan(0); expect(Math.abs(total() - t0)).toBeLessThan(0.02);
      for (const e of s.entities) expect(e.mass).toBeGreaterThan(0);
    }
  });

  it('onlookers pair a finished act with its own outcome', () => {
    const s = new Sim(makeConfig({ seed: 6 })); let seen = 0;
    for (let i = 0; i < 400; i++) {
      const before = new Map(s.entities.map(e => [e.id, [e.act, e.actMat, e.decisions.length ? e.decisions[e.decisions.length - 1] : null] as const])); s.step();
      for (const e of s.entities) { const b = before.get(e.id), d = e.decisions[e.decisions.length - 1]; if (!b?.[2] || !d || d.tick !== s.tick - 1) continue; expect(e.shownAct).toBe(b[0]); expect(e.shownMat).toBe(b[1]); expect(e.shown).toBeCloseTo(Math.max(-1, Math.min(1, b[2].reward)), 6); seen++; }
    }
    expect(seen).toBeGreaterThan(1000);
  });

  it('a signal about a place nobody present can see carries no fact about that place', () => {
    const s = new Sim(makeConfig({ seed: 6 })); run(s, 5);
    type Inner = { context(x: unknown, cell: number, speaker: unknown, act: number): void; ctx: number[] };
    const inner = s as unknown as Inner, [a, b] = s.entities, size = s.cfg.size, far = (b.cell + (size >> 1) * size) % (size * size);
    a.inv = []; a.energy = a.water = a.warmth = a.health = 1; a.fatigue = 0;
    s.world.addPile(far, 3, 5, -1, s.tick); inner.context(b, far, a, -1); expect(inner.ctx).toEqual([]);
    s.world.addPile(b.cell, 3, 5, -1, s.tick); inner.context(b, b.cell, a, -1); expect(inner.ctx.length).toBeGreaterThan(0);
  });

  it('no two bodies have a standing order of precedence', () => {
    let first = 0; const n = 3000, N = 100;
    for (let t = 0; t < n; t++) { const h = hash32(t, 6), st = (h >>> 1) % N, back = (h & 1) === 1, pos = (i: number): number => back ? (st - i + N) % N : (i - st + N) % N; if (pos(10) < pos(11)) first++; }
    expect(first / n).toBeGreaterThan(0.45); expect(first / n).toBeLessThan(0.55);
  });
});

describe('INDEPENDENCE', () => {
  it('individuals behave differently from one another', () => {
    const s = run(new Sim(makeConfig({ seed: 6 })), 1500), m = s.entities.filter(e => e.decisions.length > 5).map(mix);
    let d = 0, n = 0; for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) { d += L1(m[i], m[j]); n++; }
    expect(m.length).toBeGreaterThan(5); expect(d / n).toBeGreaterThan(0.15);
  });

  it('the same individual acts differently when its circumstances differ', () => {
    const a = run(new Sim(makeConfig({ seed: 6 })), 300), b = Sim.restore(decode(encode(a.serialize())));
    for (const e of a.entities) { e.energy = 0.05; e.water = 1; } for (const e of b.entities) { e.energy = 1; e.water = 0.05; }
    const count = (s: Sim): Float64Array => { const c = new Float64Array(ACT_COUNT), t0 = new Map(s.entities.map(e => [e.id, e.tally.slice()])); run(s, 25); for (const e of s.entities) { const t = t0.get(e.id); if (t) for (let k = 0; k < ACT_COUNT; k++) c[k] += e.tally[k] - t[k]; } return c; };
    const ca = count(a), cb = count(b);
    expect(ca[3]).toBeGreaterThan(cb[3]);  // ingest when hungry
    expect(cb[4]).toBeGreaterThan(ca[4]);  // drink when thirsty
  });

  it('learning changes dispositions over a life, and is not inherited', () => {
    const s = new Sim(makeConfig({ seed: 2 })); run(s, 2400);
    const old = s.entities.find(e => e.generation === 0); if (old) expect(old.learned.some(x => Math.abs(x) > 0.01)).toBe(true);
    let checked = 0;
    for (let i = 0; i < 1500 && !checked; i++) { const n = s.nextId; s.step(); if (s.nextId > n) { const c = s.byId.get(n); if (c) { expect(c.learned.every(x => x === 0)).toBe(true); expect(c.learned.length).toBe(HEAD_N); checked++; } } }
    if (s.entities.length > 20) expect(checked).toBe(1);
  });
});

describe('UNPREDICTABILITY', () => {
  it('EMERGENCE: seeds diverge in population, deaths, materials and words', () => {
    const out = [1, 2, 3, 4].map(seed => {
      const s = new Sim(makeConfig({ seed })), c: Record<number, number> = {}; s.sink = e => { c[e.k] = (c[e.k] ?? 0) + 1; }; run(s, 2400);
      return { pop: s.entities.length, mats: s.world.materials.length, deaths: c[EV.DEATH] ?? 0, sites: new Set(s.entities.map(e => e.cell)).size };
    });
    expect(new Set(out.map(o => o.pop)).size).toBeGreaterThan(2); expect(new Set(out.map(o => o.mats)).size).toBeGreaterThan(2);
  }, 30000);

  it('extinction is final: nothing re-seeds an empty world', () => {
    const s = new Sim(makeConfig({ seed: 1, founders: 6 })); let ext = 0; s.sink = e => { if (e.k === EV.EXTINCTION && e.a < 0 && s.entities.length === 0) ext++; };
    for (const e of s.entities) { e.health = 0.001; e.energy = 0; e.water = 0; }
    run(s, 60); expect(s.entities.length).toBe(0); expect(ext).toBeGreaterThan(0); run(s, 1200); expect(s.entities.length).toBe(0);
  });
});

describe('ADAPTATION', () => {
  it('interventions are recorded in the world itself and change what follows', () => {
    const a = run(new Sim(makeConfig({ seed: 6 })), 400), b = Sim.restore(decode(encode(a.serialize()))), seen: SimEvent[] = [];
    b.sink = e => { if (e.k === EV.INTERVENTION) seen.push(e); };
    b.intervene({ kind: 'temperature', delta: -12 });
    expect(seen).toHaveLength(1); expect(b.interventions).toHaveLength(1);
    run(a, 1200); run(b, 1200);
    expect(b.hash()).not.toBe(a.hash()); expect((Sim.restore(decode(encode(b.serialize())))).interventions).toHaveLength(1);
  });
  it('experience of an environment alters choices: a food that sickens is valued less after being eaten', () => {
    const s = run(new Sim(makeConfig({ seed: 6 })), 1200), w = s.world; let lo = 0, n = 0;
    for (const e of s.entities) for (const b of e.mats.values()) if (b.eaten >= 1 && w.materials[b.mat].props[1] > 0.7) { n++; if (b.eat < 0.35 * w.materials[b.mat].props[0]) lo++; }
    if (n) expect(lo / n).toBeGreaterThan(0.8);
  });
});

describe('DOCTRINE', () => {
  it('nothing about others or possessions is innately favoured: founder weights centre on zero', () => {
    const rng = new Rng(9), cfg = makeConfig(), shift = new Float32Array(18), n = 1500, sum = new Float64Array(11);
    for (let i = 0; i < n; i++) { const w = rewardWeights(founderGenome(rng, cfg, shift)); for (let k = 0; k < 11; k++) sum[k] += w[k] / n; }
    for (const d of [DRIVE.COMPANY, DRIVE.KIN, DRIVE.HOLDING, DRIVE.NOVELTY]) expect(Math.abs(sum[d])).toBeLessThan(0.04);
    expect(G_CARE).toBeGreaterThan(0);
  });
  const files = (d: string): string[] => readdirSync(d).flatMap(f => { const p = `${d}/${f}`; return statSync(p).isDirectory() ? files(p) : [p]; });
  it('AUTONOMY: the engine has no network, clock, ambient randomness or unportable maths', () => {
    for (const f of files('src/engine')) {
      const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      for (const bad of [/Math\.(random|sin|cos|tan|exp|log|pow|tanh|atan2?|hypot|cbrt)\b/, /\bDate\b/, /\bfetch\s*\(/, /XMLHttpRequest|WebSocket/, /performance\.now/, /process\./, /from '(node:|three|ws)/, /observer\//]) expect(bad.test(src), `${f} ${bad}`).toBe(false);
    }
  });
});
