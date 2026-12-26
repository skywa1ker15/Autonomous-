/**
 * Genome: one flat vector of real-valued genes.
 *
 *   BODY   physiology and learning machinery (mapped to a bounded phenotype)
 *   CARE   what this body experiences as good or bad — selection acts on the reward function itself
 *   GOAL   innate readiness to form each kind of objective
 *   HIDDEN input weights of a small fixed recurrent-free layer over bodily state
 *   HEAD   innate action values, one linear head per primitive; lifetime learning adds a separate delta
 *
 * Learned deltas are never written back: inheritance is Darwinian, transmission of learning is cultural.
 */
import type { Rng } from '../core/rng.ts';
import { clamp01, squash } from '../core/math.ts';
import { ACT, ACT_COUNT, DRIVE, DRIVE_COUNT, GOAL_COUNT, type Phenotype } from '../types.ts';
import type { WorldConfig } from '../config.ts';

export const STATE_N = 18, HIDDEN_N = 8, CAND_N = 16;
export const FEAT_N = STATE_N + HIDDEN_N + CAND_N;

/** state features */
export const S = {
  BIAS: 0, HUNGER: 1, THIRST: 2, COLD: 3, HOT: 4, TIRED: 5, HURT: 6, STRESS: 7, LIBIDO: 8, AGE: 9,
  LOAD: 10, LARDER: 11, FOODNEAR: 12, CROWD: 13, DARK: 14, SICK: 15, ALONE: 16, BORED: 17,
} as const;
/** candidate features (offset by STATE_N + HIDDEN_N) */
export const C = {
  RELIEF: 0, UNTRIED: 1, DIST: 2, GOAL: 3, VALENCE: 4, FAMILIAR: 5, LIKENESS: 6, STRENGTH: 7,
  THEIRNEED: 8, SIGNALLED: 9, PLACEMEM: 10, AMOUNT: 11, PRACTICE: 12, DEPOSITED: 13, WORTH: 14, ABILITY: 15,
} as const;
export const CO = STATE_N + HIDDEN_N;

export const BODY_N = 18;
export const G_BODY = 0;
export const G_CARE = BODY_N;
export const G_GOAL = G_CARE + DRIVE_COUNT;
export const G_HIDDEN = G_GOAL + GOAL_COUNT;
export const G_HEAD = G_HIDDEN + STATE_N * HIDDEN_N;
export const HEAD_N = ACT_COUNT * FEAT_N;
export const GENOME_N = G_HEAD + HEAD_N;

export const rewardWeights = (g: Float32Array): Float32Array => g.subarray(G_CARE, G_CARE + DRIVE_COUNT);

/** gene -> bounded trait: mid at gene 0, asymptotes lo/hi. */
const map = (g: number, lo: number, mid: number, hi: number): number => {
  const s = squash(g);
  return s < 0 ? mid + (mid - lo) * s : mid + (hi - mid) * s;
};

export function express(g: Float32Array, cfg: WorldConfig): Phenotype {
  return {
    size: map(g[0], 0.4, 1, 2.2),
    metabolism: map(g[1], 0.6, 1, 1.7),
    speed: map(g[2], 0.4, 1, 2),
    sight: map(g[3], 2, 4, 7),
    lifespan: map(g[4], 0.4, 1, 1.8) * cfg.lifespanYears,
    comfort: map(g[5], 2, 18, 34),
    immunity: map(g[6], 0.1, 0.5, 0.95),
    learnRate: map(g[7], 0.002, 0.05, 0.25),
    temperature: map(g[8], 0.015, 0.06, 0.5),
    discount: map(g[9], 0.4, 0.86, 0.985),
    retention: map(g[10], 0.2, 0.6, 0.97),
    fidelity: map(g[11], 0.4, 0.85, 0.995),
    curiosity: map(g[12], 0, 0.3, 1),
    plasticity: map(g[13], 0, 0.3, 1),
    talk: map(g[14], 0.02, 0.5, 1),
    r: clamp01(0.5 + 0.5 * squash(g[15])), g: clamp01(0.5 + 0.5 * squash(g[16])), b: clamp01(0.5 + 0.5 * squash(g[17])),
  };
}

const headAt = (act: number, f: number): number => G_HEAD + act * FEAT_N + f;

/**
 * Bodily reflexes present in founders: an animal that has never eaten still mouths food when hungry.
 * Only self-maintenance is listed. No entry concerns another individual except mating readiness, and
 * every value is heritable and free to drift, invert or vanish. Acts that are not self-maintenance start
 * with a small reluctance, the same for giving, seizing, striking and swapping.
 */
const REFLEX: readonly (readonly [act: number, feature: number, value: number])[] = [
  [ACT.REST, S.TIRED, 1.2], [ACT.REST, S.DARK, 0.15], [ACT.REST, S.HUNGER, -0.4], [ACT.REST, S.THIRST, -0.4],
  [ACT.INGEST, CO + C.RELIEF, 2.2], [ACT.INGEST, S.HUNGER, 0.6], [ACT.INGEST, S.BIAS, -0.35],
  [ACT.DRINK, S.THIRST, 2], [ACT.DRINK, S.BIAS, -0.35],
  [ACT.GATHER, CO + C.RELIEF, 1.6], [ACT.GATHER, S.HUNGER, 0.35], [ACT.GATHER, S.LARDER, -0.5], [ACT.GATHER, S.LOAD, -0.3],
  [ACT.TAKE, CO + C.RELIEF, 1.6], [ACT.TAKE, S.LARDER, -0.3], [ACT.TAKE, S.BIAS, -0.05],
  [ACT.MOVE, CO + C.RELIEF, 1.5], [ACT.MOVE, CO + C.DIST, -0.25], [ACT.MOVE, S.TIRED, -0.2],
  [ACT.MATE, S.LIBIDO, 0.9], [ACT.MATE, S.BIAS, -0.5], [ACT.MATE, S.HUNGER, -0.3],
  [ACT.PUT, S.BIAS, -0.2], [ACT.AFFIX, S.BIAS, -0.15], [ACT.COMBINE, S.BIAS, -0.15], [ACT.GIVE, S.BIAS, -0.2],
  [ACT.SEIZE, S.BIAS, -0.2], [ACT.STRIKE, S.BIAS, -0.2], [ACT.SIGNAL, S.BIAS, -0.2], [ACT.INSCRIBE, S.BIAS, -0.25],
  [ACT.SWAP, S.BIAS, -0.2], [ACT.IGNITE, S.BIAS, -0.35],
];
/** Any objective makes the acts that serve it a little more attractive, whatever the objective. */
const GOAL_PULL = 0.3;
/** Homeostatic drives hurt when unmet. Everything that involves others, or possessions, has mean 0, except mating urge (0.4). */
const CARE_MEAN: readonly (readonly [number, number])[] = [
  [DRIVE.ENERGY, 1], [DRIVE.WATER, 1], [DRIVE.WARMTH, 0.8], [DRIVE.FATIGUE, 0.5], [DRIVE.HEALTH, 1.2], [DRIVE.STRESS, 0.4],
  [DRIVE.COMPANY, 0], [DRIVE.NOVELTY, 0], [DRIVE.LIBIDO, 0.4], [DRIVE.KIN, 0], [DRIVE.HOLDING, 0],
];

export function founderGenome(rng: Rng, cfg: WorldConfig, siteShift: Float32Array): Float32Array {
  const g = new Float32Array(GENOME_N), v = cfg.founderVariation;
  for (let i = 0; i < BODY_N; i++) g[i] = rng.gauss() * v + siteShift[i];
  for (const [d, m] of CARE_MEAN) g[G_CARE + d] = m + rng.gauss() * v;
  for (let i = 0; i < GOAL_COUNT; i++) g[G_GOAL + i] = rng.gauss() * v * 0.5;
  for (let i = G_HIDDEN; i < G_HEAD; i++) g[i] = rng.gauss() * 0.8;
  for (let i = G_HEAD; i < GENOME_N; i++) g[i] = rng.gauss() * v * 0.25;
  for (let a = 0; a < ACT_COUNT; a++) g[headAt(a, CO + C.GOAL)] += GOAL_PULL * cfg.founderInstinct;
  for (const [a, f, x] of REFLEX) g[headAt(a, f)] += x * cfg.founderInstinct;
  return g;
}

/** Recombination in runs (linkage), then sparse mutation. No direction, no repair. */
export function recombine(a: Float32Array, b: Float32Array, rng: Rng, cfg: WorldConfig): Float32Array {
  const g = new Float32Array(GENOME_N);
  let src = rng.chance(0.5) ? a : b, run = 0;
  for (let i = 0; i < GENOME_N; i++) {
    if (run-- <= 0) { src = src === a ? b : a; run = i < G_HIDDEN ? rng.int(3) : 4 + rng.int(40); }
    g[i] = src[i];
    if (rng.chance(cfg.mutationRate)) g[i] += rng.gauss() * cfg.mutationScale * (i < G_HIDDEN ? 1.6 : 1);
  }
  return g;
}

/** −1..1: how alike two bodies look. Correlates with descent, does not reveal it. */
export function likeness(a: Phenotype, b: Phenotype): number {
  const d = Math.sqrt((a.r - b.r) * (a.r - b.r) + (a.g - b.g) * (a.g - b.g) + (a.b - b.b) * (a.b - b.b));
  return 1 - Math.min(2, d * 5);
}
export const relatednessCue = likeness;
