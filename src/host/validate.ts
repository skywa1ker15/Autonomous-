import { makeConfig, type WorldConfig } from '../engine/config.ts';
import type { Intervention, ISim } from '../engine/types.ts';

/** Limits within which the data structures and arithmetic hold. Not a view on what makes a good world. */
const RANGE: Record<keyof WorldConfig, [lo: number, hi: number, whole?: true]> = {
  seed: [0, 0xffffffff, true], historySeed: [0, 0xffffffff, true], size: [16, 256, true], // cells travel as 16-bit indices
  founders: [0, 20000, true], founderSites: [0, 7, true], founderInstinct: [0, 10], founderVariation: [0, 10],
  ticksPerDay: [2, 10000, true], daysPerYear: [2, 10000, true],
  seaFraction: [0, 0.95], meanTemp: [-60, 60], seasonAmplitude: [0, 60], climateVolatility: [0, 20],
  abundance: [0, 100], mineralWealth: [0, 100], hazard: [0, 100],
  floraSpecies: [0, 16, true], mineralKinds: [0, 16, true],
  mutationRate: [0, 1], mutationScale: [0, 10], lifespanYears: [0.1, 10000],
  maxEntities: [1, 20000, true],
};

/** Builds a full config from untrusted input. Refuses, rather than silently altering, anything out of range. */
export function checkConfig(input: unknown): WorldConfig {
  if (typeof input !== 'object' || input === null) throw new Error('world settings are missing');
  const src = input as Record<string, unknown>, p: Partial<WorldConfig> = {};
  for (const k of Object.keys(RANGE) as (keyof WorldConfig)[]) {
    const v = src[k];
    if (v === undefined) continue;
    const [lo, hi, whole] = RANGE[k];
    if (typeof v !== 'number' || !(v >= lo && v <= hi) || (whole && !Number.isInteger(v))) throw new Error(`${k} must be ${whole ? 'a whole number' : 'a number'} from ${lo} to ${hi}`);
    p[k] = v;
  }
  if (p.seed === undefined) p.seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const c = makeConfig(p);
  if (c.founders > c.maxEntities) throw new Error('founders cannot exceed maxEntities');
  return c;
}

export function checkIntervention(w: unknown, sim: ISim): Intervention {
  const i = (typeof w === 'object' && w !== null ? w : {}) as Record<string, unknown>;
  const num = (k: string, lo: number, hi: number, whole = false): number => {
    const v = i[k];
    if (typeof v !== 'number' || !(v >= lo && v <= hi) || (whole && !Number.isInteger(v))) throw new Error(`intervention: ${k} must be from ${lo} to ${hi}`);
    return v;
  };
  switch (i.kind) {
    case 'temperature': return { kind: 'temperature', delta: num('delta', -60, 60) };
    case 'rain': return { kind: 'rain', factor: num('factor', 0, 10) };
    case 'blight': return { kind: 'blight', species: num('species', 0, sim.world.flora.length - 1, true), survive: num('survive', 0, 1) };
    case 'ignite': return { kind: 'ignite', cell: num('cell', 0, sim.world.size * sim.world.size - 1, true) };
    default: throw new Error('unknown intervention');
  }
}
