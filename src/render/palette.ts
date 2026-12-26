import { Color } from 'three';

export type Lens =
  | 'natural' | 'temperature' | 'flora' | 'fertility' | 'moisture' | 'prey' | 'predators' | 'minerals' | 'wear'
  | 'community' | 'energy' | 'health' | 'age' | 'lineage';

export const INK = {
  void: '#07080a', graphite: '#1a1d23', silver: '#c9ced8', faint: '#565d6b',
  blue: '#4aa8ff', violet: '#8f6bff', ember: '#ff7a45', pale: '#dfe8f5',
} as const;

export interface LensStyle {
  /** What the lens colours: the ground, the bodies, or neither. */
  on: 'none' | 'ground' | 'bodies';
  /** Low → high. Equally spaced; shared with the interface so that a legend matches the picture. */
  ramp: readonly [string, string, string, string, string];
}

/** Single-hue ramps run dark → light so that they stay readable without colour vision; temperature diverges from the middle of TEMP_RANGE. */
export const LENS: Record<Lens, LensStyle> = {
  natural: { on: 'none', ramp: ['#14161b', '#2a2e37', '#565d6b', '#8b93a3', '#c9ced8'] },
  temperature: { on: 'ground', ramp: ['#8cc8ff', '#2f6fb8', '#23262e', '#94704f', '#f3d9b4'] },
  flora: { on: 'ground', ramp: ['#15181b', '#26352f', '#3f5c4b', '#6c9175', '#c3dcbf'] },
  fertility: { on: 'ground', ramp: ['#17171a', '#332e2a', '#5e5344', '#97866a', '#dccfae'] },
  moisture: { on: 'ground', ramp: ['#14171c', '#1b3047', '#27557f', '#4a8fc9', '#b4dcff'] },
  prey: { on: 'ground', ramp: ['#14161b', '#2a2e37', '#565d6b', '#8b93a3', '#dfe8f5'] },
  predators: { on: 'ground', ramp: ['#141519', '#3a2620', '#7a4029', '#cf6237', '#ffb48c'] },
  minerals: { on: 'ground', ramp: ['#141519', '#2a2640', '#4d4187', '#7f68cf', '#d5c9ff'] },
  wear: { on: 'ground', ramp: ['#14161a', '#262f3c', '#46607f', '#7fa6d0', '#e6f1ff'] },
  community: { on: 'bodies', ramp: ['#4aa8ff', '#6d8cff', '#8f6bff', '#b9a4ff', '#c9ced8'] },
  energy: { on: 'bodies', ramp: ['#3a2f55', '#5a4bb0', '#4f86e8', '#74c4ff', '#eaf6ff'] },
  health: { on: 'bodies', ramp: ['#ff7a45', '#c98a78', '#8b93a3', '#b4c6de', '#eaf2ff'] },
  age: { on: 'bodies', ramp: ['#eaf6ff', '#8fc9ff', '#5a86e6', '#6b52c4', '#4a3a72'] },
  lineage: { on: 'bodies', ramp: ['#4aa8ff', '#6d8cff', '#8f6bff', '#b9a4ff', '#c9ced8'] },
};
/** °C at the two ends of the temperature ramp; its dark middle is 10 °C. */
export const TEMP_RANGE: readonly [number, number] = [-20, 40];

const COMMUNITY_HUES = ['#58aeff', '#9a7bff', '#d3d9e6', '#4c78e0', '#c7adff', '#86cfe8', '#6f63e6', '#a9b8d6'] as const;
export const PATTERNS = 4;
/** Keyed by the stable community id, so a group keeps its look for as long as the observer recognises it. */
export function communityStyle(id: number): { color: string; pattern: number } {
  const n = COMMUNITY_HUES.length;
  // stepping by 3 (coprime with 8) keeps successive ids apart in hue; the pattern changes when hues repeat
  return { color: COMMUNITY_HUES[(id * 3) % n], pattern: (id + Math.floor(id / n)) % PATTERNS };
}

const tmp = new Color();
/** Sample a five-stop ramp to sRGB bytes. */
export function rampBytes(ramp: readonly string[]): Uint8Array {
  const out = new Uint8Array(256 * 3);
  const s = ramp.map((h) => parseInt(h.slice(1), 16));
  for (let i = 0; i < 256; i++) {
    const x = (i / 255) * (s.length - 1), k = Math.min(s.length - 2, Math.floor(x)), f = x - k;
    for (let c = 0; c < 3; c++) {
      const sh = 16 - 8 * c;
      out[i * 3 + c] = Math.round(((s[k] >> sh) & 255) * (1 - f) + ((s[k + 1] >> sh) & 255) * f);
    }
  }
  return out;
}
/** Hex → linear rgb triple for shader uniforms. */
export function linear(hex: string): [number, number, number] { tmp.set(hex); return [tmp.r, tmp.g, tmp.b]; }
export const linearColor = (hex: string): Color => new Color(hex);
