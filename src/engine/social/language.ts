/**
 * Signals. A form is an arbitrary symbol; nothing maps forms to concepts except each individual's own
 * association table. Hearers never see the speaker's concept: they see the scene, and guess.
 */
import type { Rng } from '../core/rng.ts';
import { FORM_COUNT, type Entity } from '../types.ts';

export const LEX_MAX = 96;

export function bestForm(e: Entity, c: number): number {
  let b = -1, bw = 0;
  for (let i = 0; i < e.lexN; i++) if (e.lexC[i] === c && e.lexW[i] > bw) { bw = e.lexW[i]; b = e.lexF[i]; }
  return b;
}
/** Strongest reading of a form; out[0]=concept (−1 none), out[1]=weight. */
export function readForm(e: Entity, f: number, out: Float64Array): void {
  let c = -1, w = 0;
  for (let i = 0; i < e.lexN; i++) if (e.lexF[i] === f && e.lexW[i] > w) { w = e.lexW[i]; c = e.lexC[i]; }
  out[0] = c; out[1] = w;
}
export function associate(e: Entity, c: number, f: number, dw: number): void {
  let slot = -1, weak = 0;
  for (let i = 0; i < e.lexN; i++) {
    if (e.lexC[i] === c && e.lexF[i] === f) { slot = i; break; }
    if (e.lexW[i] < e.lexW[weak]) weak = i;
  }
  if (slot < 0) {
    if (dw <= 0) return;
    slot = e.lexN < LEX_MAX ? e.lexN++ : weak;
    e.lexC[slot] = c; e.lexF[slot] = f; e.lexW[slot] = 0;
  }
  const w = e.lexW[slot] + dw * (dw > 0 ? 1 - e.lexW[slot] : 1);
  e.lexW[slot] = w < 0 ? 0 : w > 1 ? 1 : w;
}
/** Rival forms for a concept, and rival concepts for a form, lose ground when one pairing is reinforced. */
export function inhibit(e: Entity, c: number, f: number, k: number): void {
  for (let i = 0; i < e.lexN; i++) {
    const sc = e.lexC[i] === c, sf = e.lexF[i] === f;
    if (sc !== sf) e.lexW[i] *= 1 - k;
  }
}
export function fadeLexicon(e: Entity): void {
  const k = 0.992 + 0.0078 * e.pheno.retention;
  let w = 0;
  for (let i = 0; i < e.lexN; i++) {
    const x = e.lexW[i] * k;
    if (x > 0.03) { e.lexC[w] = e.lexC[i]; e.lexF[w] = e.lexF[i]; e.lexW[w] = x; w++; }
  }
  e.lexN = w;
}
export const inventForm = (rng: Rng): number => rng.int(FORM_COUNT);
/** One syllable may be misheard. The altered form is what the hearer learns. */
export function mishear(f: number, p: number, rng: Rng): number {
  if (!rng.chance(p)) return f;
  return rng.chance(0.5) ? (f & 31) | (rng.int(32) << 5) : (f & ~31) | rng.int(32);
}
