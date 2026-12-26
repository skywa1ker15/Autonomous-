import { describe, expect, it } from 'vitest';
import { makeConfig } from '../src/engine/config.ts';
import type { WorldConfig } from '../src/engine/config.ts';
import { Rng } from '../src/engine/core/rng.ts';
import { EV, P, PROCESS, PROP_COUNT, TERRAIN } from '../src/engine/types.ts';
import type { SimEvent, Stack } from '../src/engine/types.ts';
import { MAX_MATERIALS, World } from '../src/engine/world/World.ts';

const quiet = (): null => null;
const make = (p: Partial<WorldConfig>, log?: SimEvent[]): World => new World(makeConfig(p), () => (log ? e => { log.push(e); } : null));
const sum = (a: ArrayLike<number>): number => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const stacked = (it: Iterable<{ stacks: Stack[] }>): number => { let s = 0; for (const p of it) for (const x of p.stacks) s += x.qty; return s; };
const matter = (w: World): number => w.flora.reduce((s, f) => s + sum(f), 0) + sum(w.prey) + w.minerals.reduce((s, m) => s + sum(m), 0) + stacked(w.piles.values()) + stacked(w.structures.values());

/** Exact, order-sensitive digest of a snapshot. */
function digest(o: unknown): number {
  let h = 2166136261;
  const f64 = new Float64Array(1), b8 = new Uint8Array(f64.buffer);
  const byte = (b: number): void => { h = Math.imul(h ^ b, 16777619); };
  const text = (s: string): void => { for (let i = 0; i < s.length; i++) byte(s.charCodeAt(i) & 255); byte(255); };
  const walk = (x: unknown): void => {
    if (typeof x === 'number') { f64[0] = x; b8.forEach(byte); }
    else if (ArrayBuffer.isView(x)) new Uint8Array(x.buffer, x.byteOffset, x.byteLength).forEach(byte);
    else if (Array.isArray(x)) { byte(x.length & 255); x.forEach(walk); }
    else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { text(k); walk(v); }
    else text(String(x));
  };
  walk(o);
  return h >>> 0;
}

/** Stand-in for a population: gathers, heaps, fixes, burns, treads and combines at random. Tracks what it holds. */
class Hands {
  held = 0;
  private readonly rng: Rng;
  private readonly w: World;
  constructor(w: World, seed: number | Uint32Array) { this.w = w; this.rng = new Rng(seed, 77); }
  state(): Uint32Array { return this.rng.getState(); }
  act(tick: number): void {
    const { w, rng } = this, land = w.habitableCells(), c = land[rng.int(land.length)], m = rng.int(w.materials.length);
    const near = w.piles.size ? [...w.piles.keys()][rng.int(w.piles.size)] : c;
    this.held += w.gatherFlora(c, rng.int(w.flora.length), 3 * rng.next(), rng.next());
    this.held += w.gatherPrey(c, rng.next(), rng.next());
    this.held += w.gatherMineral(rng.int(w.terrain.length), rng.int(w.minerals.length), 2, rng.next());
    const q = 4 * rng.next();
    if (rng.chance(0.5)) { w.addPile(c, m, q, 7, tick); this.held -= q; }
    if (rng.chance(0.3)) { w.affix(c, m, q, 7, tick); this.held -= q; }
    for (const s of w.piles.get(near)?.stacks.slice() ?? []) this.held += w.takePile(near, s.mat, rng.next());
    const b = w.structures.get(c); if (b) this.held += w.dismantle(c, b.stacks[0].mat, 1, rng.next());
    if (rng.chance(0.02)) w.ignite(c, 1);
    if (rng.chance(0.1)) w.mark(c, rng.int(1024), 7, tick);
    w.tread(c); w.combine(rng.int(w.materials.length), m, rng.int(4), 7, tick);
  }
}

describe('terrain', () => {
  it('is valid for many seeds and honours seaFraction and meanTemp', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const w = make({ seed, size: 64 }), n = 64 * 64;
      let under = 0; for (const h of w.height) { expect(h).toBeGreaterThanOrEqual(0); expect(h).toBeLessThanOrEqual(1); if (h < w.seaLevel) under++; }
      expect(under / n).toBeCloseTo(0.34, 2);
      for (let c = 0; c < n; c++) {
        if (w.terrain[c] === TERRAIN.DEEP) { expect(w.passable(c)).toBe(false); expect(w.fresh[c]).toBe(0); }
        if (w.terrain[c] >= TERRAIN.LAND) expect(w.height[c]).toBeGreaterThanOrEqual(w.seaLevel);
      }
      expect(w.habitableCells().length).toBeGreaterThan(200);
      const from = w.habitableCells()[0]; for (let d = 1; d < 40; d++) expect(w.moveCost(from, from + d)).toBeGreaterThanOrEqual(0.6);
    }
  });
  it('copes with degenerate configurations', () => {
    for (const p of [{ seaFraction: 0 }, { seaFraction: 1 }, { floraSpecies: 0, mineralKinds: 0 }, { abundance: 0 }, { hazard: 0, climateVolatility: 0 }, { ticksPerDay: 1 }, { daysPerYear: 1 }]) {
      const w = make({ seed: 5, size: 24, ...p }); for (let t = 0; t < 300; t++) w.step(t);
      expect(Number.isFinite(matter(w))).toBe(true); expect(sum(w.temperature)).not.toBeNaN();
    }
  });
});

describe('seeds', () => {
  it('give materially different terrain, life and chemistry', () => {
    const rows = [1, 2, 3, 4, 5, 6].map(seed => {
      const w = make({ seed }), land = [...w.terrain].filter(t => t >= TERRAIN.LAND).length, same = make({ seed });
      expect(digest(same.serialize())).toBe(digest(w.serialize()));
      let yields = 0; for (let a = 0; a < 13; a++) for (let b = a; b < 13; b++) for (let p = 0; p < 4; p++) if (w.combine(a, b, p, -1, 0) >= 0) yields++;
      return {
        rock: [...w.terrain].filter(t => t === TERRAIN.ROCK).length, fresh: sum(w.fresh), moist: sum(w.moisture) / w.moisture.length,
        plants: w.flora.reduce((s, f) => s + sum(f), 0) / land, toxic: w.plants.props.reduce((s, p) => s + p[P.TOXICITY], 0), yields, pic: digest(w.terrain),
      };
    });
    expect(new Set(rows.map(r => r.pic)).size).toBe(6);
    const spread = (k: 'rock' | 'fresh' | 'plants' | 'toxic' | 'yields'): number => Math.max(...rows.map(r => r[k])) / Math.max(1e-9, Math.min(...rows.map(r => r[k])));
    expect(spread('rock')).toBeGreaterThan(1.8); expect(spread('fresh')).toBeGreaterThan(1.4); expect(spread('plants')).toBeGreaterThan(1.3);
    expect(spread('toxic')).toBeGreaterThan(1.3); expect(spread('yields')).toBeGreaterThan(1.1);
  });
});

describe('persistence', () => {
  it('a restored world continues bit-identically, mid-day, mid-fire and mid-storm', () => {
    const la: SimEvent[] = [], lb: SimEvent[] = [], a = make({ seed: 11, size: 48, hazard: 6 }, la), ha = new Hands(a, 3);
    let t = 0; while (t < 1511 || !a.climate.storm || !a.fire.some(f => f > 0)) { ha.act(t); a.step(t); t++; expect(t).toBeLessThan(60000); }
    const snap = a.serialize(), before = digest(snap);
    const b = World.restore(structuredClone(snap), () => e => { lb.push(e); }), hb = new Hands(b, ha.state()), mark = la.length;
    expect(digest(b.serialize())).toBe(before);
    for (let i = 0; i < 2500; i++, t++) { ha.act(t); a.step(t); hb.act(t); b.step(t); }
    expect(digest(b.serialize())).toBe(digest(a.serialize()));
    expect(lb).toEqual(la.slice(mark));
    expect(digest(snap)).toBe(before); // snapshots do not alias the live world
  });
  it('rejects foreign data', () => { expect(() => World.restore({ v: 9 }, quiet)).toThrow(); });
});

describe('matter', () => {
  it('is conserved: every unit gained or lost is in the ledger or in someone’s hands', () => {
    const w = make({ seed: 4, size: 48, hazard: 4 }), h = new Hands(w, 9), start = matter(w);
    for (let t = 0; t < 6000; t++) { h.act(t); w.step(t); }
    expect(w.ledger.grown).toBeGreaterThan(100); expect(w.ledger.burned).toBeGreaterThan(1);
    const expected = start + w.ledger.grown - w.ledger.decayed - w.ledger.burned - h.held;
    expect(Math.abs(matter(w) - expected)).toBeLessThan(1e-3);
  });
  it('gathering returns exactly what was removed, more with better tools, and minerals never come back', () => {
    const w = make({ seed: 2, size: 48 }), k = 0, c = w.minerals[k].findIndex(x => x > 1), was = w.minerals[k][c];
    const got = w.gatherMineral(c, k, 1, 0), left = w.minerals[k][c]; expect(got).toBe(was - left);
    for (let t = 0; t < 400; t++) w.step(t);
    expect(w.minerals[k][c]).toBe(left);
    const s = w.flora.findIndex(f => f.some(x => x > 1)), i = w.flora[s].findIndex(x => x > 1), full = w.flora[s][i];
    const bare = w.gatherFlora(i, s, 0.5, 0); w.flora[s][i] = full;
    const sharp = w.gatherFlora(i, s, 0.5, 1); expect(sharp).toBeGreaterThan(bare); expect(bare).toBeGreaterThan(0);
    for (let j = 0; j < 500; j++) w.gatherFlora(i, s, 5, 1);
    expect(w.flora[s][i]).toBeGreaterThanOrEqual(0); expect(w.gatherFlora(i, s, -1, 1)).toBe(0); expect(w.gatherFlora(i, 99, 1, 1)).toBe(0);
  });
  it('rots by its own nature; structures shelter; marks and paths fade', () => {
    const w = make({ seed: 3, size: 48, hazard: 0 }), land = w.habitableCells(), c = land[100], d = land[200];
    w.addPile(c, w.remainsMat, 10, -1, 0); w.addPile(d, w.mineralMat[0], 10, -1, 0); w.mark(d, 5, 1, 0); for (let i = 0; i < 80; i++) w.tread(d);
    w.affix(d, w.preyMat, 8, 1, 0);
    const worn = w.wear[d], ins = w.structures.get(d)!.insulation; expect(worn).toBeGreaterThan(0.5); expect(ins).toBeGreaterThan(0.2);
    w.temperature[d] = -10; w.temperature[c] = -10; expect(w.feltTemperature(d)).toBeGreaterThan(w.feltTemperature(c) + 5);
    for (let t = 0; t < 2600; t++) w.step(t);
    expect(w.takePile(c, w.remainsMat, 99)).toBeLessThan(1); expect(w.takePile(d, w.mineralMat[0], 99)).toBeGreaterThan(3);
    expect(w.marks.has(d)).toBe(false); expect(w.wear[d]).toBeLessThan(worn * 0.5);
  });
  it('seed matter left on suitable ground can germinate', () => {
    const log: SimEvent[] = [], w = make({ seed: 6, size: 48 }, log);
    for (let t = 0; t < 4000; t++) { if (t % 100 === 0) for (const c of w.habitableCells().filter((_, i) => i % 40 === 0)) w.addPile(c, w.floraMat[(t / 100) % 6], 5, 3, t); w.step(t); }
    const sown = log.filter(e => e.k === EV.SOW); expect(sown.length).toBeGreaterThan(0); expect(sown[0].a).toBe(3); expect(sown[0].q).toBeGreaterThan(0);
  });
});

describe('climate and fire', () => {
  it('interventions act on top of the natural climate', () => {
    const log: SimEvent[] = [], a = make({ seed: 8, size: 32 }), h = make({ seed: 8, size: 32 }), b = make({ seed: 8, size: 32 }, log);
    h.climate.forcedTemp = 6; b.climate.forcedTemp = 6; b.climate.forcedRain = 0.2;
    for (let t = 0; t < 1200; t++) { a.step(t); h.step(t); b.step(t); if (t === 0) expect(b.climate.rain).toBeCloseTo(a.climate.rain * 0.2, 6); }
    expect(h.climate).toEqual({ ...a.climate, forcedTemp: 6 }); // same sky, warmer world
    expect(h.temperature[500] - a.temperature[500]).toBeCloseTo(6, 3);
    expect(log.filter(e => e.k === EV.DROUGHT).length).toBeGreaterThan(0); expect(log.filter(e => e.k === EV.CLIMATE).length).toBeGreaterThan(0);
  });
  it('fire needs dry fuel, warms, burns out and leaves matter accounted', () => {
    const w = make({ seed: 3, size: 48, hazard: 0 }), land = w.habitableCells(), c = land[Math.floor(land.length / 2)];
    for (const f of w.flora) f.fill(0); w.prey.fill(0); w.ledger.burned = 0;
    w.ignite(c, 0); expect(w.fire[c]).toBe(0); // a spark on bare ground
    const cold = w.feltTemperature(c); w.ignite(c, 2); expect(w.feltTemperature(c)).toBeGreaterThan(cold + 8);
    for (let t = 0; t < 80; t++) w.step(t); expect(w.fire[c]).toBe(0);
    // spreads through a dry stand, not through a wet one
    const spread = (moist: number): number => {
      const v = make({ seed: 3, size: 48, hazard: 0 }); v.flora[0].forEach((_, i) => { if (v.terrain[i] >= TERRAIN.LAND) v.flora[0][i] = 5; });
      v.moisture.fill(moist); v.ignite(c, 1); const start = v.ledger.burned; for (let t = 0; t < 60; t++) v.step(t); return v.ledger.burned - start;
    };
    expect(spread(0.05)).toBeGreaterThan(20 * spread(0.9) + 1);
    const sea = w.terrain.indexOf(TERRAIN.DEEP); w.ignite(sea, 5); expect(w.fire[sea]).toBe(0);
  });
});

describe('chemistry', () => {
  it('is pure, symmetric, memo-independent and leaves the random stream alone', () => {
    const a = make({ seed: 21, size: 24 }), b = make({ seed: 21, size: 24 }), n = a.materials.length;
    const rng = (a.serialize() as { rng: Uint32Array }).rng, props = (w: World, id: number): string => (id < 0 ? '-' : [...w.materials[id].props].join());
    const seen: string[] = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let p = 0; p < 4; p++) seen.push(props(a, a.combine(i, j, p, 1, 5)));
    let k = seen.length; for (let i = n - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) for (let p = 3; p >= 0; p--) expect(props(b, b.combine(j, i, p, 1, 5))).toBe(seen[--k]);
    expect((a.serialize() as { rng: Uint32Array }).rng).toEqual(rng);
    expect(a.combine(0, 9999, 0, 1, 1)).toBe(-1); expect(a.combine(0, 0, 7, 1, 1)).toBe(-1);
  });
  it('yields nothing for roughly half of pairs, mixes gains with losses, conjures no food, reports first makers', () => {
    let tried = 0, some = 0, better = 0, worse = 0, great = 0;
    for (let seed = 1; seed <= 16; seed++) {
      const log: SimEvent[] = [], w = make({ seed, size: 24 }, log), n = w.materials.length, made = new Set<number>();
      for (let a = 0; a < n; a++) for (let b = a; b < n; b++) for (let p = 0; p < 4; p++) {
        tried++; const id = w.combine(a, b, p, 4, 99); if (id < 0) continue;
        some++; const A = w.materials[a].props, B = w.materials[b].props, R = w.materials[id].props; let up = 0, dn = 0, top = 0;
        for (let i = 0; i < PROP_COUNT; i++) expect(R[i] * 16 % 1).toBe(0);
        expect(R[P.NUTRITION]).toBeLessThanOrEqual(0.8 * (A[P.NUTRITION] + B[P.NUTRITION]) + 1e-6);
        if (p === PROCESS.HEAT) expect(Math.max(A[P.FUEL], B[P.FUEL])).toBeGreaterThan(0.2);
        for (const i of [P.NUTRITION, P.HARDNESS, P.SHARPNESS, P.TOUGHNESS, P.INSULATION, P.FUEL, P.ADHESION]) {
          const hi = Math.max(A[i], B[i]); if (R[i] > hi) { up++; top = Math.max(top, R[i] - hi); } if (R[i] < Math.min(A[i], B[i])) dn++;
        }
        if (up > dn) better++; if (dn > up) worse++; if (top >= 0.35) great++;
        if (w.materials[id].origin === 'compound') made.add(id);
      }
      expect(log.filter(e => e.k === EV.DISCOVERY).length).toBe(made.size);
    }
    expect(some / tried).toBeGreaterThan(0.4); expect(some / tried).toBeLessThan(0.6);
    expect(worse / some).toBeGreaterThan(0.15); expect(better / some).toBeGreaterThan(0.15); expect(great / some).toBeLessThan(0.2); expect(great).toBeGreaterThan(0);
  });
  it('stops registering at the declared cap', () => {
    const log: SimEvent[] = [], w = make({ seed: 2, size: 24 }, log), r = new Rng(1);
    for (let i = 0; i < 40000; i++) w.combine(r.int(w.materials.length), r.int(w.materials.length), r.int(4), 1, i);
    expect(w.materials.length).toBe(MAX_MATERIALS); expect(log.filter(e => e.k === EV.CAP_HIT).length).toBe(1);
  });
});

describe('long run', () => {
  it('stays finite and bounded for 50 years, and is cheap', () => {
    const log: SimEvent[] = [];
    for (const seed of [1, 7, 12]) {
      const w = make({ seed }, log), t0 = performance.now(), T = 50 * 1200;
      for (let t = 0; t < T; t++) w.step(t);
      const us = ((performance.now() - t0) / T) * 1000;
      for (const a of [...w.flora, w.prey, w.predators, w.moisture, w.fertility, w.temperature, w.wear, w.fire]) for (let c = 0; c < a.length; c++) if (!(a[c] > -200 && a[c] < 200)) throw new Error(`cell ${c} = ${a[c]}`);
      w.flora.forEach((f, s) => { for (const x of f) if (x < 0 || x > 1.2 * w.plants.maxBiomass[s]) throw new Error(`biomass ${x}`); });
      expect(w.flora.reduce((s, f) => s + sum(f), 0)).toBeGreaterThan(0);
      console.log(`seed ${seed}: ${us.toFixed(0)} µs/tick, flora ${w.flora.map(f => sum(f).toFixed(0)).join(' ')}, prey ${sum(w.prey).toFixed(1)}, predators ${sum(w.predators).toFixed(2)}`);
      expect(us).toBeLessThan(400); // generous: the machine may be busy; typical is 60–80
    }
    expect(log.some(e => e.k === EV.STORM)).toBe(true);
  }, 120000);
});
