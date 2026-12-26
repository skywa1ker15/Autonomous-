import { clamp } from '../core/math.ts';
import type { Entity, Relation } from '../types.ts';

export const REL_MAX = 48;

/** Impressions start neutral. Nothing about kin, looks or group is presumed. */
export function relation(e: Entity, id: number, tick: number): Relation {
  let r = e.rel.get(id);
  if (!r) {
    r = { valence: 0, familiarity: 0, trust: 0.5, balance: 0, met: tick, last: tick, heeded: 0, harmed: 0, seen: -1 };
    if (e.rel.size >= REL_MAX) {
      let worst = -1, ws = Infinity;
      for (const [k, x] of e.rel) {
        const s = x.familiarity + Math.abs(x.valence) - (tick - x.last) * 1e-4;
        if (s < ws) { ws = s; worst = k; }
      }
      e.rel.delete(worst);
    }
    e.rel.set(id, r);
  }
  return r;
}
/** Felt consequence of someone's action moves the bond toward it, saturating at ±1. */
export function feel(r: Relation, amount: number, tick: number): void {
  const a = clamp(amount, -1, 1);
  r.valence += a > 0 ? a * (1 - r.valence) : a * (1 + r.valence);
  r.last = tick;
}
export function fadeRelations(e: Entity, tick: number): void {
  const k = 0.99 + 0.0095 * e.pheno.retention;
  for (const [id, r] of e.rel) {
    r.familiarity *= k; r.valence *= 0.5 + k * 0.5;
    if (r.familiarity < 0.02 && Math.abs(r.valence) < 0.05 && tick - r.last > 600) e.rel.delete(id);
  }
}
