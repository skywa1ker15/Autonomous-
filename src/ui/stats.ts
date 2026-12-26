import { INK } from './charts.ts';
export { STAT_DEFS, type StatDef } from '../observer/stats.ts';

/** The measures drawn in the history band. `keys` names the statistic(s) that can supply it, first match wins. */
export interface Layer {
  id: string; label: string; place: 'body' | 'strip'; keys: string[]; unit: string; note: string;
  ink: string; under?: string; signed?: boolean;
}
export const LAYERS: Layer[] = [
  { id: 'population', label: 'Population', place: 'body', keys: ['population'], unit: '', note: 'Living individuals', ink: INK.silver },
  { id: 'births', label: 'Births', place: 'body', keys: ['births'], unit: '', note: 'Births per 60 ticks', ink: INK.pale },
  { id: 'deaths', label: 'Deaths', place: 'body', keys: ['deaths'], unit: '', note: 'Deaths per 60 ticks', ink: INK.ember },
  { id: 'exchange', label: 'Exchange', place: 'strip', keys: ['swaps'], unit: '', note: 'Accepted exchanges per individual, per 60 ticks. Shade is relative to the highest value in view', ink: INK.violet },
  { id: 'conflict', label: 'Conflict', place: 'strip', keys: ['strikes'], unit: '', note: 'Strikes per individual, per 60 ticks. Shade is relative to the highest value in view', ink: INK.ember },
  { id: 'climate', label: 'Climate', place: 'strip', keys: ['temperature'], unit: ' °C', note: 'Mean temperature. Ochre is warmer than the average in view, blue colder', ink: '#d1a84a', under: '#3d95e8', signed: true },
];
export const layerKey = (l: Layer, keys: readonly string[]): string | undefined => l.keys.find((k) => keys.includes(k));
/** Measures that may share an axis because they are the same quantity at a comparable size. Everything else gets its own chart. */
export const TOGETHER: string[][] = [
  ['births', 'deaths'], ['energy', 'health', 'stress'], ['gifts', 'swaps', 'seizures', 'strikes'], ['signals', 'heeded'],
  ['deaths_starvation', 'deaths_thirst', 'deaths_exposure', 'deaths_disease'], ['deaths_violence', 'deaths_age', 'deaths_predator', 'deaths_poison'], ['deaths_fire', 'deaths_storm', 'deaths_birthing'],
];
