import { P, PROCESS, PROP_COUNT } from '../types.ts';
import { squash } from '../core/math.ts';
import { Rng, hash01, hash32 } from '../core/rng.ts';
import { QUANT, quantise } from './species.ts';

/**
 * The chemistry of one world: coefficient tables drawn from the seed. Outcomes depend only on these,
 * the two property vectors and the process, so like matter always behaves alike and what is learned
 * about one pair says something (never everything) about similar pairs.
 */
export interface ChemLaws {
  salt: number;
  /** [process][prop] multiplier on the physically expected change; may exceed 1, vanish or be negative */
  bend: Float32Array;
  /** [process][prop] size of the idiosyncratic nonlinear change */
  amp: Float32Array;
  /** [process][prop][feature] weights of that change */
  weight: Float32Array;
  /** property pairs (i of mean, j of difference) forming the product features */
  pair: Uint8Array;
  /** [process][feature] weights deciding whether a pair reacts at all */
  affinity: Float32Array;
  /** [process] reaction threshold */
  inert: Float32Array;
}
const PROCS = 4, FEAT = PROP_COUNT * 3;
const feat = new Float64Array(FEAT), phys = new Float64Array(PROP_COUNT);

export function makeLaws(seed: number): ChemLaws {
  const rng = new Rng(seed, 0xc4e3), fill = (n: number, f: () => number): Float32Array => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = f(); return a; };
  const L: ChemLaws = {
    salt: rng.u32(),
    bend: fill(PROCS * PROP_COUNT, () => 0.85 + 0.85 * rng.gauss()),
    amp: fill(PROCS * PROP_COUNT, () => { const u = rng.next(); return 0.05 + 0.4 * u * u; }),
    weight: fill(PROCS * PROP_COUNT * FEAT, () => 0.8 * rng.gauss()),
    pair: new Uint8Array(PROP_COUNT * 2).map(() => rng.int(PROP_COUNT)),
    affinity: fill(PROCS * FEAT, () => rng.gauss()),
    inert: new Float32Array(PROCS),
  };
  // How reactive matter is under each process is itself a property of the world: pick the share of
  // arbitrary matter that reacts, then find the threshold that realises it on a fixed random sample.
  const a = new Float32Array(PROP_COUNT), b = new Float32Array(PROP_COUNT), N = 200, xs = new Float64Array(N);
  for (let p = 0; p < PROCS; p++) {
    const reactive = rng.range(0.35, 0.75);
    for (let k = 0; k < N; k++) {
      for (let i = 0; i < PROP_COUNT; i++) { const u = rng.next(), v = rng.next(); a[i] = quantise(u * u); b[i] = quantise(v * v); }
      xs[k] = affinityOf(L, a, b, p);
    }
    xs.sort();
    L.inert[p] = xs[Math.floor((1 - reactive) * N)];
  }
  return L;
}

function digest(v: Float32Array): number { let h = 0x3c1f; for (let i = 0; i < PROP_COUNT; i++) h = hash32(h, Math.round(v[i] * QUANT), i); return h; }

/** Fills the shared feature vector with functions symmetric in a and b. */
function features(L: ChemLaws, a: Float32Array, b: Float32Array): void {
  for (let i = 0; i < PROP_COUNT; i++) { feat[i] = (a[i] + b[i]) * 0.5 - 0.3; feat[PROP_COUNT + i] = Math.abs(a[i] - b[i]) - 0.25; }
  for (let i = 0; i < PROP_COUNT; i++) {
    const x = L.pair[i * 2], y = L.pair[i * 2 + 1];
    feat[PROP_COUNT * 2 + i] = 2 * (a[x] * b[y] + b[x] * a[y]) - 0.35;
  }
}
function affinityOf(L: ChemLaws, a: Float32Array, b: Float32Array, p: number): number {
  features(L, a, b);
  let s = 0; for (let f = 0; f < FEAT; f++) s += L.affinity[p * FEAT + f] * feat[f];
  return s;
}

/** Heat available from a fire already burning in the cell, on the scale of the FUEL property. */
export const OPEN_FIRE = 0.6;

/** Writes the product of a and b into `out`; false when nothing happens. Symmetric in a and b. */
export function react(L: ChemLaws, a: Float32Array, b: Float32Array, p: number, out: Float32Array, fire = 0): boolean {
  const hi = (i: number): number => Math.max(a[i], b[i]), lo = (i: number): number => Math.min(a[i], b[i]), mean = (i: number): number => (a[i] + b[i]) * 0.5;
  // Preconditions are physical: glue or fibre to bind with, something that burns to heat with.
  const grip = hi(P.ADHESION) + 0.6 * hi(P.TOUGHNESS), own = hi(P.FUEL), burn = own < 0.28 ? Math.max(own, fire) : own;
  if (p === PROCESS.BIND && grip < 0.42) return false;
  if (p === PROCESS.HEAT && burn < 0.28) return false;
  if (affinityOf(L, a, b, p) < L.inert[p]) return false;

  const nutr = mean(P.NUTRITION), hard = mean(P.HARDNESS), tough = mean(P.TOUGHNESS), dens = mean(P.DENSITY), adh = mean(P.ADHESION), tox = mean(P.TOXICITY);
  phys.fill(0);
  if (p === PROCESS.STRIKE) {
    const flake = a[P.HARDNESS] * b[P.HARDNESS], pulp = 1 - hi(P.HARDNESS);
    phys[P.SHARPNESS] = 0.75 * flake * (1 - mean(P.SHARPNESS)) - 0.3 * pulp * mean(P.SHARPNESS);
    phys[P.HARDNESS] = -0.3 * flake; phys[P.TOUGHNESS] = -0.3 * tough;
    phys[P.ADHESION] = 0.3 * pulp; phys[P.INSULATION] = 0.3 * pulp * tough; phys[P.DECAY] = 0.2 * pulp;
    phys[P.NUTRITION] = 0.2 * pulp * nutr; phys[P.LUSTRE] = 0.15 * flake;
  } else if (p === PROCESS.BIND) {
    // A stiff thing held by a tough thing is stronger than either; two alike merely average.
    const composite = a[P.HARDNESS] * b[P.TOUGHNESS] + b[P.HARDNESS] * a[P.TOUGHNESS];
    phys[P.TOUGHNESS] = 0.35 * grip * composite; phys[P.HARDNESS] = 0.5 * (hi(P.HARDNESS) - hard) * grip;
    phys[P.SHARPNESS] = 0.8 * (hi(P.SHARPNESS) - mean(P.SHARPNESS)); phys[P.INSULATION] = 0.3 * mean(P.INSULATION) * grip;
    phys[P.ADHESION] = -0.5 * adh; phys[P.DECAY] = -0.15 * mean(P.DECAY);
  } else if (p === PROCESS.HEAT) {
    const scorch = Math.max(0, burn - 0.7) * 2; // too fierce a fire destroys what a gentle one improves
    phys[P.NUTRITION] = nutr * (0.45 * burn - scorch); phys[P.TOXICITY] = -0.75 * burn * tox;
    phys[P.HARDNESS] = 0.45 * burn * adh + 0.2 * burn * dens - 0.2 * burn * tough; phys[P.TOUGHNESS] = burn * (0.35 * dens * hard - 0.35 * tough * (1 - dens));
    phys[P.ADHESION] = -0.5 * burn * adh; phys[P.DECAY] = -0.55 * burn * mean(P.DECAY); phys[P.FUEL] = -0.4 * mean(P.FUEL);
    phys[P.LUSTRE] = 0.5 * burn * dens * mean(P.LUSTRE); phys[P.SHARPNESS] = -0.25 * burn * mean(P.SHARPNESS); phys[P.FERTILITY] = 0.15 * burn * mean(P.FUEL);
  } else {
    const ferment = nutr * mean(P.DECAY);
    phys[P.TOXICITY] = -0.6 * tox + 0.25 * ferment; phys[P.HARDNESS] = -0.4 * hard * (1 - dens); phys[P.TOUGHNESS] = -0.2 * tough + 0.15 * lo(P.TOUGHNESS);
    phys[P.ADHESION] = 0.3 * (1 - hard) * (1 - adh); phys[P.NUTRITION] = 0.35 * ferment - 0.15 * nutr; phys[P.DECAY] = 0.2 * nutr;
    phys[P.FUEL] = -0.35 * mean(P.FUEL) + 0.2 * ferment; phys[P.INSULATION] = -0.25 * mean(P.INSULATION); phys[P.FERTILITY] = 0.25 * mean(P.DECAY);
  }

  const da = digest(a), db = digest(b), key = hash32(L.salt, Math.min(da, db), Math.max(da, db), p);
  // Most pairs follow the smooth law; a few are singular.
  const singular = hash01(key, 1) < 0.045 ? 3 : 1;
  let same = 0, same2 = 0;
  for (let i = 0; i < PROP_COUNT; i++) {
    const row = p * PROP_COUNT + i;
    let s = 0.7 * (hash01(key, 2, i) - 0.5);
    for (let f = 0; f < FEAT; f++) s += L.weight[row * FEAT + f] * feat[f];
    const m = mean(i);
    let v = m + L.bend[row] * phys[i] + singular * L.amp[row] * squash(s);
    // Food value, fuel and mass come from the inputs: they can be made more available, not conjured.
    if (i === P.NUTRITION || i === P.FUEL) v = Math.min(v, Math.floor(1.6 * m * QUANT) / QUANT);
    else if (i === P.DENSITY) v = Math.min(1.35 * m, Math.max(0.65 * m, v));
    out[i] = quantise(v);
    if (out[i] === a[i]) same++;
    if (out[i] === b[i]) same2++;
  }
  return same < PROP_COUNT && same2 < PROP_COUNT;
}
