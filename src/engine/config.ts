/**
 * Initial conditions and physical constants. Everything here is a property of matter, bodies or
 * climate — nothing describes, rewards or penalises a social outcome.
 */
export interface WorldConfig {
  seed: number;
  /**
   * 0 = same as seed. Otherwise geography, climate, chemistry and founders still come from `seed`, but every chance
   * event in the inhabitants' lives comes from here: identical beginnings, different histories.
   */
  historySeed: number;
  /** Side of the square world, in cells. */
  size: number;
  founders: number;
  /** 0 = the seed decides how many separate sites founders appear at (1..7). */
  founderSites: number;
  /** Strength of innate bodily reflexes in founders (eat when hungry…). 0 = blank slates. Heritable and mutable after that. */
  founderInstinct: number;
  /** Std-dev of random variation in founder genomes. */
  founderVariation: number;

  ticksPerDay: number;
  daysPerYear: number;

  /** Fraction of the map below sea level. */
  seaFraction: number;
  /** Mean surface temperature, °C. */
  meanTemp: number;
  /** Half-range of the seasonal swing, °C. */
  seasonAmplitude: number;
  /** How violently the climate wanders on multi-year scales. 0 = stable. */
  climateVolatility: number;
  /** Multiplier on plant and prey regrowth. */
  abundance: number;
  /** Multiplier on finite mineral deposits. */
  mineralWealth: number;
  /** Multiplier on frequency of storms, fires, droughts, epidemics. */
  hazard: number;
  floraSpecies: number;
  mineralKinds: number;

  mutationRate: number;
  mutationScale: number;
  /** Median potential lifespan in years for a genome at the founder mean. */
  lifespanYears: number;

  /** COMPUTATIONAL LIMIT, not biology: conception is impossible above this. Hitting it is logged. */
  maxEntities: number;
}

export const DEFAULT_CONFIG: WorldConfig = {
  seed: 1, historySeed: 0, size: 96, founders: 100, founderSites: 0, founderInstinct: 1, founderVariation: 0.35,
  ticksPerDay: 20, daysPerYear: 60,
  seaFraction: 0.34, meanTemp: 15, seasonAmplitude: 9, climateVolatility: 1,
  abundance: 1, mineralWealth: 1, hazard: 1, floraSpecies: 6, mineralKinds: 5,
  mutationRate: 0.04, mutationScale: 0.18, lifespanYears: 12,
  maxEntities: 4000,
};

export function makeConfig(p: Partial<WorldConfig> = {}): WorldConfig {
  const c = { ...DEFAULT_CONFIG, ...p };
  c.seed = c.seed >>> 0; c.historySeed = c.historySeed >>> 0;
  return c;
}
export const ticksPerYear = (c: WorldConfig): number => c.ticksPerDay * c.daysPerYear;
