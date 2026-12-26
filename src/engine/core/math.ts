/**
 * Transcendentals are not bit-specified by ECMAScript, so anything that feeds simulation state uses
 * these arithmetic-only approximations. The same seed then yields the same history in every JS engine.
 */
export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** e^x: range-reduce by 1/1024, then square ten times. */
export function dexp(x: number): number {
  if (x < -40) return 0;
  if (x > 40) x = 40;
  const y = x / 1024;
  let r = 1 + y * (1 + y * (0.5 + y * (1 / 6 + y / 24)));
  r *= r; r *= r; r *= r; r *= r; r *= r; r *= r; r *= r; r *= r; r *= r; r *= r;
  return r;
}
/** Smooth saturating squash, x/(1+|x|) family scaled to resemble tanh. */
export const squash = (x: number): number => x / (1 + (x < 0 ? -x : x));
export const sigmoid = (x: number): number => 1 / (1 + dexp(-x));

const TAU = 6.283185307179586;
/** Sine by Bhaskara-style refined parabola; max error about 1e-3. */
export function dsin(x: number): number {
  x = x % TAU; if (x < 0) x += TAU;
  const neg = x > Math.PI; if (neg) x -= Math.PI;
  const q = x * (Math.PI - x);
  const s = (16 * q) / (49.34802200544679 - 4 * q);
  return neg ? -s : s;
}
export const dcos = (x: number): number => dsin(x + Math.PI / 2);
/** x^1.5 etc. are avoided; sqrt IS exactly specified by IEEE-754 and safe. */
export const dist = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
