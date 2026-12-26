import type { WorldConfig } from '../config.ts';
import { P, PROP_COUNT, TERRAIN } from '../types.ts';
import { clamp, clamp01, lerp } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import type { TerrainData } from './terrain.ts';

/** All material properties live on a 1/16 grid, so identical matter is recognisably identical. */
export const QUANT = 16;
export const quantise = (x: number): number => Math.round(clamp01(x) * QUANT) / QUANT;

/** Parallel per-species parameters. Rates are per day. */
export interface FloraParams {
  props: Float32Array[];
  tempOpt: Float32Array; tempBreadth: Float32Array;
  moistOpt: Float32Array; moistBreadth: Float32Array;
  growth: Float32Array; mortality: Float32Array; maxBiomass: Float32Array;
  /** chance per day of colonising an empty neighbour from a full, perfectly suitable stand */
  spread: Float32Array;
  /** reach of rare long-distance dispersal, cells */
  reach: Float32Array;
  /** sensitivity to other species' crowding relative to its own */
  crowding: Float32Array;
  /** how much of it small animals can live on */
  palatable: Float32Array;
  /** 1 = grows in shallow water instead of on land */
  aquatic: Uint8Array;
}
export interface FaunaParams {
  preyProps: Float32Array; remainsProps: Float32Array;
  preyGrowth: number; preyDeath: number; preyDensity: number; preyRoam: number;
  predGrowth: number; predDeath: number; predAttack: number; predRoam: number; predHalf: number;
}

export function generateFlora(cfg: WorldConfig, land: TerrainData): FloraParams {
  const S = Math.max(0, cfg.floraSpecies | 0), rng = new Rng(cfg.seed, 0xf10a);
  const f = (): Float32Array => new Float32Array(S);
  const o: FloraParams = {
    props: [], tempOpt: f(), tempBreadth: f(), moistOpt: f(), moistBreadth: f(), growth: f(), mortality: f(), maxBiomass: f(),
    spread: f(), reach: f(), crowding: f(), palatable: f(), aquatic: new Uint8Array(S),
  };
  const dry: number[] = [];
  for (let c = 0; c < land.terrain.length; c++) if (land.terrain[c] === TERRAIN.LAND) dry.push(c);
  // Whole-world tendencies: some worlds are generous, some meagre, some poisonous.
  const kind = rng.range(0.2, 0.72), poison = rng.range(0, 0.6), vigour = rng.range(0.6, 1.45);
  const perDay = 1 / Math.max(1, cfg.daysPerYear);
  for (let s = 0; s < S; s++) {
    const woody = rng.next(), p = new Float32Array(PROP_COUNT);
    // A species is adapted to conditions that occur somewhere here, imperfectly.
    const home = dry.length ? dry[rng.int(dry.length)] : 0;
    o.aquatic[s] = rng.chance(0.13) ? 1 : 0;
    o.tempOpt[s] = land.tempBase[home] + 0.45 * land.tempSwing[home] + 2.5 * rng.gauss();
    o.tempBreadth[s] = rng.range(7, 19);
    o.moistOpt[s] = o.aquatic[s] ? 1 : clamp(land.moistBase[home] + 0.1 * rng.gauss(), 0.05, 0.95);
    o.moistBreadth[s] = rng.range(0.22, 0.6);
    const r = lerp(17, 5, woody) * rng.range(0.6, 1.5) * vigour;
    o.growth[s] = r * perDay;
    o.mortality[s] = r * rng.range(0.07, 0.2) * perDay;
    o.maxBiomass[s] = 2 + 5 * rng.next() + 5 * woody;
    o.spread[s] = rng.range(0.02, 0.3) * (60 * perDay);
    o.reach[s] = rng.range(3, 22);
    o.crowding[s] = rng.range(0.45, 1.1);

    p[P.NUTRITION] = kind + 0.22 * rng.gauss() - 0.28 * (woody - 0.4);
    p[P.TOXICITY] = rng.chance(poison) ? rng.range(0.2, 1) : rng.range(0, 0.14);
    p[P.HARDNESS] = 0.5 * woody + 0.12 * rng.gauss() + 0.05;
    p[P.SHARPNESS] = rng.chance(0.18) ? rng.range(0.15, 0.5) : 0.05 * rng.next();
    p[P.TOUGHNESS] = 0.1 + 0.55 * woody + 0.2 * rng.gauss();
    p[P.INSULATION] = 0.25 + 0.2 * rng.gauss() + 0.2 * woody;
    p[P.FUEL] = 0.15 + 0.6 * woody + 0.15 * rng.gauss();
    p[P.ADHESION] = rng.chance(0.25) ? rng.range(0.35, 1) : rng.range(0, 0.25);
    p[P.DENSITY] = 0.15 + 0.35 * woody + 0.08 * rng.gauss();
    p[P.DECAY] = 0.8 - 0.6 * woody + 0.15 * rng.gauss();
    p[P.LUSTRE] = rng.chance(0.2) ? rng.range(0.3, 0.8) : 0.15 * rng.next();
    p[P.FERTILITY] = 0.2 + 0.15 * rng.gauss();
    for (let i = 0; i < PROP_COUNT; i++) p[i] = quantise(p[i]);
    o.props.push(p);
    const sound = 1 - p[P.TOXICITY];
    o.palatable[s] = clamp01(0.03 + p[P.NUTRITION] * sound * sound * (1 - 0.5 * p[P.TOUGHNESS]));
  }
  return o;
}

export function generateFauna(cfg: WorldConfig): FaunaParams {
  const rng = new Rng(cfg.seed, 0xfa0a), k = 60 / Math.max(1, cfg.daysPerYear), q = (v: number[]): Float32Array => Float32Array.from(v, quantise);
  const r = (lo: number, hi: number): number => rng.range(lo, hi);
  return {
    //               nutr            tox          hard           sharp  tough          insul          fuel           adhes          dens           decay          lustre fert
    preyProps: q([r(0.5, 0.95), r(0, 0.12), r(0.05, 0.25), r(0, 0.15), r(0.3, 0.6), r(0.35, 0.8), r(0.15, 0.4), r(0.1, 0.4), r(0.3, 0.5), r(0.65, 1), r(0, 0.2), r(0.35, 0.7)]),
    remainsProps: q([r(0.3, 0.8), r(0.05, 0.45), r(0.15, 0.35), r(0, 0.15), r(0.35, 0.6), r(0.2, 0.5), r(0.15, 0.4), r(0.1, 0.4), r(0.35, 0.55), r(0.6, 0.95), r(0, 0.1), r(0.5, 0.95)]),
    preyGrowth: r(0.05, 0.12) * k, preyDeath: r(0.005, 0.012) * k, preyDensity: r(0.2, 0.55), preyRoam: r(0.08, 0.3),
    predGrowth: r(0.03, 0.065) * k, predDeath: r(0.006, 0.02) * k, predAttack: r(0.03, 0.1) * k, predRoam: r(0.2, 0.45), predHalf: r(0.08, 0.35),
  };
}

/** Mineral property vectors, one per kind. Each kind leans on a few randomly drawn strong properties. */
export function generateMineralProps(cfg: WorldConfig, rng: Rng): Float32Array[] {
  const out: Float32Array[] = [];
  for (let k = 0; k < cfg.mineralKinds; k++) {
    const p = new Float32Array(PROP_COUNT), soft = rng.next();
    p[P.HARDNESS] = 1 - 0.85 * soft + 0.1 * rng.gauss();
    p[P.SHARPNESS] = rng.chance(0.3) ? rng.range(0.15, 0.5) * (1 - soft) : 0.1 * rng.next();
    p[P.TOUGHNESS] = rng.range(0.1, 0.55);
    p[P.INSULATION] = 0.25 * rng.next();
    p[P.DENSITY] = 0.5 + 0.5 * rng.next();
    p[P.TOXICITY] = rng.chance(0.25) ? rng.range(0.3, 1) : 0.1 * rng.next();
    p[P.ADHESION] = rng.chance(0.35 + 0.3 * soft) ? rng.range(0.3, 0.9) * (0.4 + 0.6 * soft) : 0.1 * rng.next();
    p[P.FUEL] = rng.chance(0.2) ? rng.range(0.5, 1) : 0;
    p[P.LUSTRE] = rng.chance(0.4) ? rng.range(0.4, 1) : 0.25 * rng.next();
    p[P.FERTILITY] = rng.chance(0.2) ? rng.range(0.4, 1) : 0.1 * rng.next();
    for (let i = 0; i < PROP_COUNT; i++) p[i] = quantise(p[i]);
    out.push(p);
  }
  return out;
}

/** Finite deposits: a few clusters per kind, mostly high ground, some washed down beside rivers. */
export function placeMinerals(cfg: WorldConfig, land: TerrainData, rng: Rng): Float32Array[] {
  const size = cfg.size, n = size * size, high: number[] = [], alluvial: number[] = [], any: number[] = [], out: Float32Array[] = [];
  for (let c = 0; c < n; c++) {
    if (land.terrain[c] < TERRAIN.LAND) continue;
    any.push(c);
    if (land.relief[c] > 0.42) high.push(c);
    if (land.fresh[c] && land.terrain[c] === TERRAIN.LAND) alluvial.push(c);
  }
  for (let k = 0; k < cfg.mineralKinds; k++) {
    const dep = new Float32Array(n); out.push(dep);
    if (!any.length) continue;
    const rarity = rng.next(), clusters = Math.max(1, Math.round((1.5 + 9 * (1 - rarity) * (1 - rarity)) * (size / 96) * (size / 96)));
    const washed = rng.range(0.05, 0.4), rich = rng.range(10, 45) * cfg.mineralWealth;
    for (let i = 0; i < clusters; i++) {
      const pool = rng.chance(washed) && alluvial.length ? alluvial : high.length ? high : any;
      const core = pool[rng.int(pool.length)], cx = core % size, cy = (core / size) | 0, rad = rng.range(1, 3.6), amt = rich * rng.range(0.3, 1.9);
      const R = Math.ceil(rad);
      for (let y = Math.max(0, cy - R); y <= Math.min(size - 1, cy + R); y++) for (let x = Math.max(0, cx - R); x <= Math.min(size - 1, cx + R); x++) {
        const c = y * size + x, d = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)) / rad;
        if (d >= 1 || land.terrain[c] < TERRAIN.LAND) continue;
        dep[c] += amt * (1 - d) * rng.range(0.4, 1.3);
      }
    }
  }
  return out;
}
