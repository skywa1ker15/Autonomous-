import { LENS, TEMP_RANGE } from '../render/palette.ts';
import type { Lens } from './view.ts';

export interface LensInfo { id: Lens; name: string; group: 'World' | 'Individuals'; why: string; lo: string; hi: string }
/** Order is the keyboard order: 1 to 9, then 0. */
export const LENSES: LensInfo[] = [
  { id: 'natural', name: 'Natural', group: 'World', why: 'Each light is one individual, brighter with fuller reserves. Rings: violet for signals and learning, ember for harm, pale for birth.', lo: '', hi: '' },
  { id: 'temperature', name: 'Temperature', group: 'World', why: 'Air at the surface.', lo: `${String(TEMP_RANGE[0]).replace('-', '\u2212')} °C`, hi: `${TEMP_RANGE[1]} °C` },
  { id: 'flora', name: 'Plants', group: 'World', why: 'Standing growth of every species.', lo: 'none', hi: 'dense' },
  { id: 'fertility', name: 'Fertility', group: 'World', why: 'What the soil can still give.', lo: 'spent', hi: 'rich' },
  { id: 'moisture', name: 'Moisture', group: 'World', why: 'Water in the ground.', lo: 'dry', hi: 'wet' },
  { id: 'community', name: 'Community', group: 'Individuals', why: 'Measured groups with their sizes. Grey belongs to none.', lo: '', hi: '' },
  { id: 'energy', name: 'Energy', group: 'Individuals', why: 'Reserves in the body.', lo: 'empty', hi: 'full' },
  { id: 'health', name: 'Health', group: 'Individuals', why: 'State of the body.', lo: 'failing', hi: 'sound' },
  { id: 'age', name: 'Age', group: 'Individuals', why: 'Share of potential lifespan used.', lo: 'newborn', hi: 'at its end' },
  { id: 'lineage', name: 'Lineage', group: 'Individuals', why: 'Inherited body marking. Relatives look alike.', lo: '', hi: '' },
  { id: 'prey', name: 'Small animals', group: 'World', why: 'Prey living on the plants.', lo: 'none', hi: 'many' },
  { id: 'predators', name: 'Carnivores', group: 'World', why: 'Large animals that hunt.', lo: 'none', hi: 'many' },
  { id: 'minerals', name: 'Minerals', group: 'World', why: 'Deposits left in the ground.', lo: 'none', hi: 'rich' },
  { id: 'wear', name: 'Paths', group: 'World', why: 'Ground worn by repeated steps.', lo: 'untrodden', hi: 'worn' },
];
export const legendRamp = (l: Lens): string => `linear-gradient(90deg, ${LENS[l].ramp.join(', ')})`;
