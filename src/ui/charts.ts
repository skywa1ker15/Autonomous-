import { PROP_NAMES } from '../engine/types.ts';
import { attr, h, s, text } from './dom.ts';
import { auto, compact, niceTicks } from './format.ts';
import type { Series } from './state.ts';

export const INK = { text: '#e6e9ef', dim: '#8b93a3', faint: '#565d6b', grid: 'rgba(201,206,216,.09)', silver: '#c9ced8', blue: '#4aa8ff', violet: '#8f6bff', ember: '#ff7a45', pale: '#dfe8f5', ground: '#0c0e12' };
/** Categorical order for unrelated series: checked for colour-vision separation on the dark ground, never cycled. */
export const SERIES = ['#3d95e8', '#b08d3c', '#8f6bff', '#2f9e8a'];
export const MONO = '"Geist Mono Variable", ui-monospace, monospace';

/** Size a canvas to its box at device resolution. Returns CSS size, or null when not laid out. */
export function fit(c: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number } | null {
  const w = c.clientWidth, ht = c.clientHeight;
  if (!w || !ht) return null;
  const d = Math.min(window.devicePixelRatio || 1, 3);
  const pw = Math.round(w * d), ph = Math.round(ht * d);
  if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
  const g = c.getContext('2d');
  if (!g) return null;
  g.setTransform(d, 0, 0, d, 0, 0);
  g.clearRect(0, 0, w, ht);
  return { g, w, h: ht };
}

/** Per-pixel summary of a column over [t0,t1]: min, max and mean of the samples that fall in each pixel; gaps stay gaps. */
export interface Bins { min: Float64Array; max: Float64Array; mean: Float64Array; n: Uint32Array }
export function bin(sr: Series, key: string, t0: number, t1: number, w: number): Bins {
  const W = Math.max(1, Math.floor(w));
  const b: Bins = { min: new Float64Array(W).fill(Infinity), max: new Float64Array(W).fill(-Infinity), mean: new Float64Array(W), n: new Uint32Array(W) };
  const col = sr.col(key);
  if (!col || t1 <= t0) return b;
  for (let i = sr.lower(t0); i < sr.length && sr.ticks[i] <= t1; i++) {
    const v = col[i];
    if (!Number.isFinite(v)) continue;
    const x = Math.min(W - 1, Math.floor(((sr.ticks[i] - t0) / (t1 - t0)) * W));
    if (v < b.min[x]) b.min[x] = v;
    if (v > b.max[x]) b.max[x] = v;
    b.mean[x] += v; b.n[x]++;
  }
  for (let x = 0; x < W; x++) if (b.n[x]) b.mean[x] /= b.n[x];
  return b;
}

export interface Line { key: string; label: string; color: string }
/** Several series sharing one unit and one axis. */
export class LineChart {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private readouts: HTMLElement[] = [];
  private max: HTMLElement; private min: HTMLElement;
  private empty: HTMLElement;
  lines: Line[];
  private unit: string;

  constructor(unit: string, lines: Line[], onCursor: (t: number | null) => void, window: () => [number, number]) {
    this.lines = lines; this.unit = unit;
    this.canvas = h('canvas', { attrs: { role: 'img' } });
    this.max = h('span', { class: 'lc-max' }); this.min = h('span', { class: 'lc-min' });
    this.empty = h('p', { class: 'lc-empty', hidden: true }, 'No samples in this range.');
    this.el = h('figure', { class: 'lc' },
      h('figcaption', { class: 'lc-key' }, ...lines.map((l) => {
        const v = h('b');
        this.readouts.push(v);
        return h('span', { class: 'lc-item' }, h('i', { style: { background: l.color } }), h('span', {}, l.label), v);
      }), unit ? h('span', { class: 'lc-unit' }, unit) : null),
      h('div', { class: 'lc-plot' }, this.canvas, this.max, this.min, this.empty));
    const move = (e: PointerEvent): void => {
      const r = this.canvas.getBoundingClientRect(), [a, b] = window();
      onCursor(a + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (b - a));
    };
    this.canvas.addEventListener('pointermove', move);
    this.canvas.addEventListener('pointerdown', move);
    this.canvas.addEventListener('pointerleave', () => onCursor(null));
  }

  draw(sr: Series, win: [number, number], cursor: number | null): void {
    const f = fit(this.canvas);
    const [t0, t1] = win;
    const at = cursor !== null ? sr.nearest(cursor) : sr.length ? Math.max(0, sr.lower(t1 + 1) - 1) : -1;
    this.lines.forEach((l, i) => text(this.readouts[i], at < 0 ? '' : auto(sr.col(l.key)?.[at] ?? NaN)));
    if (!f) return;
    const { g, w, h: H } = f;
    const bins = this.lines.map((l) => bin(sr, l.key, t0, t1, w));
    let lo = Infinity, hi = -Infinity;
    for (const b of bins) for (let x = 0; x < b.n.length; x++) if (b.n[x]) { lo = Math.min(lo, b.min[x]); hi = Math.max(hi, b.max[x]); }
    const has = hi >= lo;
    this.empty.hidden = has;
    this.max.hidden = this.min.hidden = !has;
    if (!has) return;
    // Quantities that cannot be negative start at zero; signed or interval measures use their own extent.
    if (lo >= 0 && !(this.unit.includes('°') || lo > hi * 0.9 && this.unit.includes('index'))) lo = 0;
    if (hi === lo) hi = lo + 1;
    const ticks = niceTicks(lo, hi, 3);
    const top = 13, bot = H - 4, y = (v: number): number => bot - ((v - lo) / (hi - lo)) * (bot - top);
    text(this.max, compact(hi)); text(this.min, compact(lo));
    g.lineWidth = 1; g.strokeStyle = INK.grid;
    g.beginPath();
    for (const t of ticks) { const v = Math.round(y(t)) + 0.5; g.moveTo(0, v); g.lineTo(w, v); }
    g.stroke();
    const summary: string[] = [];
    this.lines.forEach((l, i) => {
      const b = bins[i];
      // Where several samples share a pixel, the faint envelope shows their full spread behind the mean.
      g.fillStyle = l.color; g.globalAlpha = 0.16;
      for (let x = 0; x < b.n.length; x++) if (b.n[x] > 1) { const a = y(b.max[x]); g.fillRect(x, a, 1, Math.max(1, y(b.min[x]) - a)); }
      g.globalAlpha = 1; g.strokeStyle = l.color; g.lineWidth = 1.6; g.lineJoin = 'round';
      g.beginPath();
      let first = true, points = 0, px = 0, py = 0;
      for (let x = 0; x < b.n.length; x++) {
        if (!b.n[x]) continue;
        px = x + 0.5; py = y(b.mean[x]); points++;
        if (first) { if (x > 2) { g.moveTo(0.5, py); g.lineTo(px, py); } else g.moveTo(px, py); first = false; } else g.lineTo(px, py);
      }
      g.stroke();
      if (points === 1) { g.fillStyle = l.color; g.beginPath(); g.arc(px, py, 2.5, 0, 7); g.fill(); }
      const c = sr.col(l.key);
      if (c?.length) summary.push(`${l.label} ${auto(c[at < 0 ? c.length - 1 : at])}`);
    });
    if (cursor !== null && at >= 0) {
      const x = ((sr.ticks[at] - t0) / (t1 - t0)) * w;
      g.strokeStyle = 'rgba(230,233,239,.35)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(Math.round(x) + 0.5, 0); g.lineTo(Math.round(x) + 0.5, H); g.stroke();
      for (const l of this.lines) {
        const v = sr.col(l.key)?.[at];
        if (v === undefined || !Number.isFinite(v)) continue;
        g.beginPath(); g.arc(x, y(v), 3.5, 0, 7); g.fillStyle = l.color; g.fill(); g.lineWidth = 2; g.strokeStyle = INK.ground; g.stroke();
      }
    }
    attr(this.canvas, 'aria-label', `${summary.join(', ')}${this.unit ? ` ${this.unit}` : ''}`);
  }
}

/** Twelve spokes, one per physical property, clockwise from the top. The outline is the material's fingerprint. */
export function glyph(props: readonly number[], size: number, labels = false): SVGElement {
  const R = labels ? 62 : 46, C = labels ? 114 : 50;
  const pt = (i: number, r: number): [number, number] => { const a = (i / PROP_NAMES.length) * Math.PI * 2 - Math.PI / 2; return [C + Math.cos(a) * r, C + Math.sin(a) * r]; };
  const el = s('svg', { viewBox: `0 0 ${C * 2} ${C * 2}`, width: size, height: size, class: 'glyph', role: 'img' });
  attr(el, 'aria-label', PROP_NAMES.map((n, i) => `${n} ${Math.round((props[i] ?? 0) * 100)}`).join(', '));
  el.append(s('circle', { cx: C, cy: C, r: R, class: 'gl-rim' }));
  if (labels) el.append(s('circle', { cx: C, cy: C, r: R / 2, class: 'gl-rim' }));
  const pts: string[] = [];
  PROP_NAMES.forEach((name, i) => {
    const v = Math.min(1, Math.max(0, props[i] ?? 0)), [x, y] = pt(i, 5 + v * (R - 5));
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    el.append(s('line', { x1: C, y1: C, x2: x.toFixed(1), y2: y.toFixed(1), class: 'gl-spoke' }));
    if (labels) {
      const [lx, ly] = pt(i, R + 9);
      const t = s('text', { x: lx.toFixed(1), y: (ly + 2.6).toFixed(1), 'text-anchor': Math.abs(lx - C) < 6 ? 'middle' : lx > C ? 'start' : 'end' });
      t.textContent = name; el.append(t);
    }
  });
  el.append(s('polygon', { points: pts.join(' '), class: 'gl-shape' }));
  return el;
}

/** Community size through time, as measured at each sample. */
export function sparkline(points: { tick: number; size: number }[], w: number, H: number): SVGElement {
  const el = s('svg', { viewBox: `0 0 ${w} ${H}`, class: 'spark', preserveAspectRatio: 'none', role: 'img' });
  if (points.length < 2) return el;
  const t0 = points[0].tick, t1 = points[points.length - 1].tick, hi = Math.max(...points.map((p) => p.size), 1);
  const xy = points.map((p) => `${(((p.tick - t0) / (t1 - t0 || 1)) * w).toFixed(1)},${(H - 1 - (p.size / hi) * (H - 3)).toFixed(1)}`);
  el.append(s('polygon', { points: `0,${H} ${xy.join(' ')} ${w},${H}`, class: 'spark-fill' }), s('polyline', { points: xy.join(' '), class: 'spark-line', 'vector-effect': 'non-scaling-stroke' }));
  attr(el, 'aria-label', `Size from ${points[0].size} to ${points[points.length - 1].size}, highest ${hi}`);
  return el;
}
