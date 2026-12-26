import type { WorldConfig } from '../config.ts';
import { clamp01 } from '../core/math.ts';
import { P, type Entity, type IWorld } from '../types.ts';

export const MATURITY_YEARS = 1.5;

/** 0.3 at birth → 1 at maturity. */
export function growth(e: Entity, tick: number, cfg: WorldConfig): number {
  const a = (tick - e.born) / (MATURITY_YEARS * cfg.ticksPerDay * cfg.daysPerYear);
  return a >= 1 ? 1 : 0.3 + 0.7 * a;
}
export function massOf(e: Entity, w: IWorld): number {
  let m = 0; for (const s of e.inv) m += s.qty * (0.3 + w.materials[s.mat].props[P.DENSITY]); return m;
}
export const capacity = (e: Entity, tick: number, cfg: WorldConfig): number => 8 * e.pheno.size * growth(e, tick, cfg);
export const strengthOf = (e: Entity, tick: number, cfg: WorldConfig): number =>
  0.5 * e.pheno.size * growth(e, tick, cfg) * (0.3 + 0.7 * e.health) * (0.4 + 0.6 * e.energy) * (1 - 0.4 * e.fatigue);

/** Best value of a property combination among things held. The tool is whatever happens to be in hand. */
export function bestHeld(e: Entity, w: IWorld, a: number, b: number): { mat: number; power: number } {
  best.mat = -1; best.power = 0;
  for (const s of e.inv) {
    if (s.qty < 0.2) continue;
    const p = w.materials[s.mat].props, x = p[a] * (0.35 + 0.65 * p[b]);
    if (x > best.power) { best.power = x; best.mat = s.mat; }
  }
  return best;
}
const best = { mat: -1, power: 0 };

export function wornInsulation(e: Entity, w: IWorld): number {
  let x = 0; for (const s of e.inv) x += Math.min(2, s.qty) * w.materials[s.mat].props[P.INSULATION];
  return clamp01(0.75 * x / (0.8 + x));
}
export function addInv(e: Entity, mat: number, qty: number): void {
  if (qty <= 0) return;
  for (const s of e.inv) if (s.mat === mat) { s.qty += qty; return; }
  e.inv.push({ mat, qty });
}
export function removeInv(e: Entity, mat: number, qty: number): number {
  for (let i = 0; i < e.inv.length; i++) if (e.inv[i].mat === mat) {
    const s = e.inv[i], q = Math.min(qty, s.qty); s.qty -= q;
    if (s.qty < 1e-4) { const last = s.qty; e.inv.splice(i, 1); return q + last; }
    return q;
  }
  return 0;
}
export const held = (e: Entity, mat: number): number => { for (const s of e.inv) if (s.mat === mat) return s.qty; return 0; };
