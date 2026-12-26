import type { WorldConfig } from '../engine/config.ts';

type Cal = Pick<WorldConfig, 'ticksPerDay' | 'daysPerYear'>;
/** World time. Genesis is year 1, day 1. */
export function date(tick: number, c: Cal): { year: number; day: number } {
  const d = Math.floor(Math.max(0, tick) / c.ticksPerDay);
  return { year: Math.floor(d / c.daysPerYear) + 1, day: (d % c.daysPerYear) + 1 };
}
export function when(tick: number, c: Cal): string { const d = date(tick, c); return `year ${d.year}, day ${d.day}`; }
export function When(tick: number, c: Cal): string { const d = date(tick, c); return `Year ${int(d.year)}, day ${d.day}`; }
export function whenShort(tick: number, c: Cal): string { const d = date(tick, c); return `y${d.year} d${d.day}`; }

/** A span of world time. */
export function span(ticks: number, c: Cal): string {
  const days = Math.abs(ticks) / c.ticksPerDay;
  if (days < 1) return `${Math.round(Math.abs(ticks))} ${plural(Math.round(Math.abs(ticks)), 'tick')}`;
  if (days < c.daysPerYear) return `${Math.round(days)} ${plural(Math.round(days), 'day')}`;
  return `${num(days / c.daysPerYear, 1)} years`;
}
/** A span of real time. */
export function realSpan(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const hr = Math.floor(m / 60);
  if (hr < 24) return m % 60 ? `${hr} h ${m % 60} min` : `${hr} h`;
  const d = Math.floor(hr / 24);
  return hr % 24 ? `${d} ${plural(d, 'day')} ${hr % 24} h` : `${d} ${plural(d, 'day')}`;
}
const manyOf = (w: string): string => (w === 'child' ? 'children' : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);
export const plural = (n: number, one: string, many = manyOf(one)): string => (n === 1 ? one : many);
export const count = (n: number, one: string, many?: string): string => `${int(n)} ${plural(n, one, many)}`;

export const times = (n: number): string => (n === 1 ? 'once' : n === 2 ? 'twice' : `${int(n)} times`);

const nf = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
export const int = (n: number): string => (Number.isFinite(n) ? nf.format(Math.round(n)) : 'n/a');
const nfs = new Map<number, Intl.NumberFormat>();
export function num(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return 'n/a';
  let f = nfs.get(digits);
  if (!f) nfs.set(digits, f = new Intl.NumberFormat('en-GB', { maximumFractionDigits: digits, minimumFractionDigits: 0 }));
  const t = f.format(n);
  return t === '-0' ? '0' : t.replace('-', '\u2212');
}
/** Digits chosen by magnitude, for measured values of unknown scale. */
export function auto(n: number): string {
  const a = Math.abs(n);
  return a >= 100 || Number.isInteger(n) ? num(n, 0) : a >= 10 ? num(n, 1) : a >= 0.1 || a === 0 ? num(n, 2) : num(n, 4);
}
export const signed = (n: number, digits = 2): string => { const t = num(n, digits); return n > 0 && t !== '0' ? `+${t}` : t; };
export const pct = (p: number): string => { const v = p * 100; return v > 0 && v < 0.1 ? '<0.1%' : `${num(v, v < 10 ? 1 : 0)}%`; };
export const compact = (n: number): string => (Math.abs(n) >= 10000 ? `${num(n / 1000, Math.abs(n) >= 1e5 ? 0 : 1)}k` : auto(n));
export const capital = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
export const cap = (v: number): number => (v < 0 || !Number.isFinite(v) ? 0 : v > 1 ? 1 : v);

/** Round axis ticks: 1, 2 or 5 times a power of ten. */
export function niceTicks(lo: number, hi: number, n: number): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / Math.max(1, n);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((k) => k >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}
