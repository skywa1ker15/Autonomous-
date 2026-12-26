import type { ChronicleEntry, StatusMsg } from '../host/protocol.ts';
import { bin, fit, INK, MONO, type Bins } from './charts.ts';
import { arrows, attr, css, h, icon, list, show, text } from './dom.ts';
import { auto, compact, int, niceTicks, num, when, When } from './format.ts';
import { LAYERS, layerKey, type Layer } from './stats.ts';
import type { Ctx } from './state.ts';

export const SPEEDS = [1, 10, 50, 200, 1000, 0];
const speedText = (v: number): string => (v === 0 ? 'max' : v >= 1000 ? `${v / 1000}k` : String(v));

/** A sample describes the interval that ends at it, so empty pixels take the next sample's value. */
function carry(b: Bins): Float64Array {
  const out = new Float64Array(b.n.length).fill(NaN);
  let v = NaN;
  for (let x = b.n.length - 1; x >= 0; x--) { if (b.n[x]) v = b.mean[x]; out[x] = v; }
  return out;
}

const AXIS = 17;
/** Heights of the fine layers; a short band (phones) thins them so the main layer keeps its room. */
const fine = (h: number): { pins: number; strip: number; gap: number } => (h < 125 ? { pins: 9, strip: 5, gap: 2 } : { pins: 13, strip: 11, gap: 3 });

/** An extinct world has no phase of its own for running or paused; whether its environment advances shows in the measured rate. */
export const moving = (s: StatusMsg | null): boolean => s?.phase === 'running' || (s?.phase === 'extinct' && s.actualTps > 0);

/** The history band: measured rows laid down in order, oldest at the left. Also holds the time controls. */
export class Strata {
  readonly el: HTMLElement;
  private base = h('canvas', { class: 'st-base', attrs: { 'aria-hidden': 'true' } });
  private over: HTMLCanvasElement;
  private tip = h('div', { class: 'st-tip', hidden: true });
  private tipDate = h('strong');
  private tipVals = h('div', { class: 'st-tip-vals' });
  private tipLog = h('ul', { class: 'st-tip-log' });
  private rangeBar: HTMLElement; private rangeText = h('span');
  private run: HTMLButtonElement; private stepBtn: HTMLButtonElement;
  private rate = h('b', { class: 'num' }); private rateNote = h('span');
  private speeds: HTMLButtonElement[] = [];
  private labels: { layer: Layer; b: HTMLButtonElement; v: HTMLElement }[] = [];
  private body = 'population';
  private empty = h('p', { class: 'st-empty' }, 'History appears here as it is measured.');
  private drag: { x0: number; t0: number; moved: boolean } | null = null;
  private held: number | null = null;
  private ctx: Ctx;

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    const st = ctx.state;
    this.run = h('button', { class: 'st-run', on: { click: () => this.toggleRun() } });
    this.stepBtn = h('button', { class: 'ib', title: 'Advance one tick (.)', attrs: { 'aria-label': 'Advance one tick' }, on: { click: () => this.step() } }, icon('step'));
    const speed = h('div', { class: 'st-speeds', role: 'radiogroup', attrs: { 'aria-label': 'Target speed in ticks per second' } });
    SPEEDS.forEach((v, i) => {
      const b = h('button', {
        class: 'st-speed', role: 'radio', title: v ? `Target ${int(v)} ${v === 1 ? 'tick' : 'ticks'} per second` : 'As fast as the machine allows',
        on: { click: () => ctx.send({ t: 'speed', tps: v }), keydown: (e) => {
          const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
          if (d) { e.preventDefault(); const n = (i + d + SPEEDS.length) % SPEEDS.length; ctx.send({ t: 'speed', tps: SPEEDS[n] }); this.speeds[n].focus(); }
        } },
      }, speedText(v));
      this.speeds.push(b); speed.append(b);
    });
    this.over = h('canvas', { class: 'st-over', tabindex: 0, role: 'slider', attrs: { 'aria-label': 'History. Arrow keys read values, Enter holds a moment, square brackets zoom.', 'aria-orientation': 'horizontal' } });
    this.rangeBar = h('div', { class: 'st-range', hidden: true }, this.rangeText,
      h('button', { class: 'link', on: { click: () => { this.release(); ctx.setRange(null); } } }, 'Show all history'));

    const labelCol = h('div', { class: 'st-labels', role: 'radiogroup', attrs: { 'aria-label': 'Measure drawn as the main layer' } });
    for (const layer of LAYERS) {
      const v = h('span', { class: 'num' });
      const b = h('button', {
        class: `st-label st-${layer.place}`, role: 'radio', title: layer.note, style: { '--ink': layer.ink },
        on: { click: () => { this.body = layer.id; this.draw(); } },
      }, h('i'), h('span', {}, layer.label), v);
      this.labels.push({ layer, b, v });
      labelCol.append(b);
    }
    arrows(labelCol);
    this.tip.append(this.tipDate, this.tipVals, this.tipLog);
    this.el = h('section', { class: 'strata glass', attrs: { 'aria-label': 'Time and history' } },
      h('div', { class: 'st-ctl' },
        h('div', { class: 'st-btns' }, this.run, this.stepBtn, h('div', { class: 'st-rate' }, h('div', {}, this.rate, ' ticks/s'), this.rateNote)),
        h('div', { class: 'st-cap', attrs: { 'aria-hidden': 'true' } }, 'Target, ticks a second'), speed),
      labelCol,
      h('div', { class: 'st-plot' }, this.base, this.over, this.empty, this.tip, this.rangeBar));

    this.pointer();
    st.on(['stats', 'log', 'range'], () => { this.draw(); this.drawCursor(); });
    st.on(['cursor'], () => this.drawCursor());
    st.on(['status', 'link'], () => this.controls());
    st.on(['stats', 'frame'], () => this.values());
    new ResizeObserver(() => { this.draw(); this.drawCursor(); }).observe(this.over);
    this.controls(); this.values();
    // Canvas text does not wait for fonts the way the page does.
    void document.fonts.load(`10px ${MONO}`).then(() => this.draw(), () => {});
  }

  toggleRun(): void {
    const s = this.ctx.state.status;
    if (moving(s)) this.ctx.send({ t: 'pause' });
    else if (s?.phase === 'paused' || s?.phase === 'extinct') this.ctx.send({ t: 'run' });
  }
  step(): void { const s = this.ctx.state.status; if (s && !moving(s) && (s.phase === 'paused' || s.phase === 'extinct')) this.ctx.send({ t: 'step', ticks: 1 }); }
  nudgeSpeed(d: number): void {
    const cur = this.ctx.state.status?.targetTps ?? 10;
    const at = SPEEDS.indexOf(cur);
    const i = at >= 0 ? at + d : d > 0 ? SPEEDS.findIndex((v) => v === 0 || v > cur) : SPEEDS.filter((v) => v > 0 && v < cur).length - 1;
    if (i >= 0 && i < SPEEDS.length) this.ctx.send({ t: 'speed', tps: SPEEDS[i] });
  }
  /** True when there was a held moment to let go of. */
  release(): boolean {
    if (this.held === null) return false;
    this.held = null; this.ctx.setCursor(null);
    return true;
  }
  get heldTick(): number | null { return this.held; }

  private controls(): void {
    const { status: s, link } = this.ctx.state;
    const running = moving(s) && link === 'open';
    const mode = running ? 'pause' : 'play';
    if (this.run.dataset.mode !== mode) {
      this.run.dataset.mode = mode;
      this.run.replaceChildren(icon(mode));
      attr(this.run, 'aria-label', running ? 'Pause the world' : 'Run the world');
      this.run.title = running ? 'Pause (space)' : 'Run (space)';
    }
    const can = !!s && link === 'open' && ['running', 'paused', 'extinct'].includes(s.phase);
    this.run.disabled = !can;
    this.stepBtn.disabled = !can || running;
    this.speeds.forEach((b, i) => {
      const on = s?.targetTps === SPEEDS[i];
      attr(b, 'aria-checked', String(on));
      b.tabIndex = on || (!SPEEDS.includes(s?.targetTps ?? -1) && i === 0) ? 0 : -1;
      b.disabled = !s || link !== 'open';
    });
    const actual = s && running ? s.actualTps : 0;
    text(this.rate, s ? num(actual, actual < 10 ? 1 : 0) : '0');
    text(this.rateNote, !s ? '' : link !== 'open' ? 'not connected' : !running ? 'not advancing' : s.targetTps === 0 ? 'no limit set' : actual < s.targetTps * 0.85 ? `of ${int(s.targetTps)} asked` : 'measured');
  }

  private values(): void {
    const { stats, frame } = this.ctx.state;
    for (const { layer, b, v } of this.labels) {
      const key = layerKey(layer, stats.keys);
      show(b, !!key || layer.id === 'population');
      const n = layer.id === 'population' && frame ? frame.n : key ? stats.last(key) : undefined;
      text(v, n === undefined ? '' : `${compact(n)}${layer.unit}`);
      attr(b, 'aria-checked', String(layer.id === this.body)); b.tabIndex = layer.id === this.body ? 0 : -1;
    }
  }

  private draw(): void {
    const f = fit(this.base);
    const { stats, log } = this.ctx.state;
    this.values();
    show(this.empty, stats.length < 2);
    const r = this.ctx.state.range;
    show(this.rangeBar, !!r);
    if (r) { const c = this.ctx.state.config; text(this.rangeText, `${When(r[0], c)} to ${when(r[1], c)}`); }
    if (!f || stats.length < 2) return;
    const { g, w, h: H } = f;
    const [t0, t1] = this.ctx.state.window();
    const strips = LAYERS.filter((l) => l.place === 'strip' && layerKey(l, stats.keys));
    const { pins, strip, gap } = fine(H);
    const stripTop = H - AXIS - strips.length * (strip + gap) + gap;
    const top = pins + 5, bot = stripTop - 6;

    this.drawPins(g, w, t0, t1, log.entries, pins);
    this.drawAxis(g, w, H, t0, t1);
    const layer = LAYERS.find((l) => l.id === this.body) ?? LAYERS[0];
    const key = layerKey(layer, stats.keys);
    if (key) this.drawBody(g, w, top, bot, t0, t1, layer, key);
    strips.forEach((l, i) => this.drawStrip(g, w, stripTop + i * (strip + gap), strip, t0, t1, l, layerKey(l, stats.keys)!));
  }

  private drawBody(g: CanvasRenderingContext2D, w: number, top: number, bot: number, t0: number, t1: number, layer: Layer, key: string): void {
    const { stats } = this.ctx.state;
    const b = bin(stats, key, t0, t1, w);
    const xs: number[] = [], ys: number[] = [];
    let hi = -Infinity, lo = Infinity;
    for (let x = 0; x < b.n.length; x++) if (b.n[x]) { xs.push(x + 0.5); ys.push(b.mean[x]); hi = Math.max(hi, b.mean[x]); lo = Math.min(lo, b.mean[x]); }
    if (!xs.length) return;
    // A sample speaks for the whole stretch before it; the first may stand for years.
    if (xs[0] > 2) { xs.unshift(0.5); ys.unshift(ys[0]); }
    if (!layer.signed && lo >= 0) lo = 0;
    if (hi <= lo) hi = lo + 1;
    const room = layer.id === 'population' ? 9 : 0; // births stand on the surface and need headroom
    const y = (v: number): number => bot - ((v - lo) / (hi - lo)) * (bot - top - room);
    const path = new Path2D();
    path.moveTo(xs[0], bot);
    xs.forEach((x, i) => path.lineTo(x, y(ys[i])));
    path.lineTo(xs[xs.length - 1], bot); path.closePath();
    const fill = g.createLinearGradient(0, top, 0, bot);
    fill.addColorStop(0, 'rgba(201,206,216,.34)'); fill.addColorStop(1, 'rgba(201,206,216,.05)');
    g.fillStyle = fill; g.fill(path);

    // Contours at round values, cut into the body like bedding planes: they are the scale.
    const ticks = niceTicks(lo, hi, 3).filter((v) => v > lo);
    g.save(); g.clip(path); g.strokeStyle = 'rgba(7,8,10,.75)'; g.lineWidth = 1; g.beginPath();
    for (const v of ticks) { const Y = Math.round(y(v)) + 0.5; g.moveTo(0, Y); g.lineTo(w, Y); }
    g.stroke(); g.restore();

    if (layer.id === 'population') this.drawTurnover(g, w, t0, t1, xs, ys, y);
    g.beginPath(); xs.forEach((x, i) => (i ? g.lineTo(x, y(ys[i])) : g.moveTo(x, y(ys[i]))));
    g.strokeStyle = INK.silver; g.lineWidth = 1.4; g.lineJoin = 'round'; g.stroke();
    if (xs.length === 1) g.fillRect(xs[0] - 1, y(ys[0]) - 1, 2, 2);

    g.font = `10px ${MONO}`; g.textAlign = 'right'; g.textBaseline = 'middle'; g.lineWidth = 3; g.strokeStyle = 'rgba(12,14,18,.85)'; g.fillStyle = INK.dim;
    for (const v of ticks) { const t = compact(v); g.strokeText(t, w - 6, y(v)); g.fillText(t, w - 6, y(v)); }
  }

  /** Births rise from the population surface and deaths hang from it, on one shared scale. */
  private drawTurnover(g: CanvasRenderingContext2D, w: number, t0: number, t1: number, xs: number[], ys: number[], y: (v: number) => number): void {
    const { stats } = this.ctx.state;
    const kb = layerKey(LAYERS.find((l) => l.id === 'births')!, stats.keys), kd = layerKey(LAYERS.find((l) => l.id === 'deaths')!, stats.keys);
    if (!kb || !kd) return;
    const B = bin(stats, kb, t0, t1, w), D = bin(stats, kd, t0, t1, w);
    let hi = 0;
    for (let x = 0; x < B.n.length; x++) if (B.n[x]) hi = Math.max(hi, B.mean[x], D.mean[x]);
    if (!hi) return;
    const step = xs.length > 1 ? Math.max(1, Math.min(3, (xs[1] - xs[0]) * 0.5)) : 1;
    xs.forEach((x, i) => {
      const px = Math.floor(x), s = y(ys[i]);
      g.fillStyle = 'rgba(223,232,245,.62)'; const bh = (B.mean[px] / hi) * 9; if (bh > 0.2) g.fillRect(x - step / 2, s - bh, step, bh);
      g.fillStyle = 'rgba(255,122,69,.62)'; const dh = (D.mean[px] / hi) * 14; if (dh > 0.2) g.fillRect(x - step / 2, s, step, dh);
    });
  }

  private drawStrip(g: CanvasRenderingContext2D, w: number, y: number, strip: number, t0: number, t1: number, layer: Layer, key: string): void {
    const v = carry(bin(this.ctx.state.stats, key, t0, t1, w));
    let hi = 0, sum = 0, n = 0;
    for (const a of v) if (Number.isFinite(a)) { sum += a; n++; }
    const mid = layer.signed && n ? sum / n : 0;
    for (const a of v) if (Number.isFinite(a)) hi = Math.max(hi, Math.abs(a - mid));
    g.fillStyle = 'rgba(201,206,216,.05)'; g.fillRect(0, y, w, strip);
    if (!hi) return;
    for (let x = 0; x < v.length; x++) {
      const a = v[x]; if (!Number.isFinite(a)) continue;
      const k = (a - mid) / hi;
      const q = Math.sqrt(Math.abs(k)); // square root, so quiet stretches stay distinguishable from none
      if (q < 0.02) continue;
      g.globalAlpha = q * (layer.signed ? 0.5 : 0.8); g.fillStyle = k < 0 ? layer.under ?? layer.ink : layer.ink;
      g.fillRect(x, y, 1, strip);
    }
    g.globalAlpha = 1;
  }

  private drawPins(g: CanvasRenderingContext2D, w: number, t0: number, t1: number, entries: ChronicleEntry[], pins: number): void {
    const n = Math.floor(w) + 1, col = new Float32Array(n).fill(-1), op = new Uint8Array(n);
    let lo = Infinity, hi = -Infinity;
    for (const e of entries) {
      if (e.tick < t0 || e.tick > t1) continue;
      const x = Math.floor(((e.tick - t0) / (t1 - t0)) * (w - 1));
      if (e.weight > col[x]) col[x] = e.weight;
      if (e.kind === 'intervention') op[x] = 1;
    }
    for (const v of col) if (v >= 0) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    // Height is rarity between the commonest and rarest entry in view, eased so that the rare ones stand clear.
    for (let x = 0; x < n; x++) {
      if (op[x]) { g.fillStyle = INK.blue; g.fillRect(x - 0.5, 1, 2, pins); continue; }
      if (col[x] < 0) continue;
      const k = hi > lo ? ((col[x] - lo) / (hi - lo)) ** 2 : 0.5, ht = 2 + k * (pins - 2);
      g.fillStyle = `rgba(201,206,216,${(0.28 + 0.62 * k).toFixed(2)})`;
      g.fillRect(x, pins + 1 - ht, 1, ht);
    }
  }

  private drawAxis(g: CanvasRenderingContext2D, w: number, H: number, t0: number, t1: number): void {
    const c = this.ctx.state.config, perDay = c.ticksPerDay, perYear = perDay * c.daysPerYear;
    const years = (t1 - t0) / perYear;
    g.font = `10px ${MONO}`; g.fillStyle = INK.dim; g.textBaseline = 'alphabetic'; g.strokeStyle = 'rgba(201,206,216,.22)'; g.lineWidth = 1;
    const unit = years >= 1.5 ? perYear : perDay, room = Math.max(2, Math.floor(w / 92));
    let marks = niceTicks(t0 / unit + 1, t1 / unit + 1, room).filter((v) => Number.isInteger(v));
    if (!marks.length) marks = [Math.ceil(t0 / unit) + 1];
    for (const v of marks) {
      const x = (((v - 1) * unit - t0) / (t1 - t0)) * w;
      if (x < 0 || x > w - 8) continue;
      const label = unit === perYear ? `Year ${v}` : `Day ${((v - 1) % c.daysPerYear) + 1}`;
      const wide = g.measureText(label).width;
      g.beginPath(); g.moveTo(Math.round(x) + 0.5, H - AXIS + 2); g.lineTo(Math.round(x) + 0.5, H - AXIS + 6); g.stroke();
      g.textAlign = 'left';
      if (x + 4 + wide < w - 4) g.fillText(label, x + 4, H - 5);
    }
  }

  private pointer(): void {
    const { ctx, over } = this;
    const at = (e: PointerEvent | WheelEvent): { x: number; t: number } => {
      const r = over.getBoundingClientRect(), [a, b] = ctx.state.window();
      const x = Math.min(r.width, Math.max(0, e.clientX - r.left));
      return { x, t: a + (x / (r.width || 1)) * (b - a) };
    };
    over.addEventListener('pointerdown', (e) => {
      if (e.button || ctx.state.stats.length < 2) return;
      over.setPointerCapture(e.pointerId);
      const p = at(e);
      this.drag = { x0: p.x, t0: p.t, moved: false };
      if (e.pointerType === 'touch') { this.held = p.t; ctx.setCursor(p.t); }
    });
    over.addEventListener('pointermove', (e) => {
      const p = at(e);
      if (this.drag && Math.abs(p.x - this.drag.x0) > 4) this.drag.moved = true;
      if (e.pointerType === 'touch') { if (this.drag) { this.held = p.t; ctx.setCursor(p.t); } return; }
      if (this.held === null || this.drag?.moved) ctx.setCursor(p.t);
    });
    over.addEventListener('pointerup', (e) => {
      const d = this.drag, p = at(e);
      this.drag = null;
      if (!d || e.pointerType === 'touch') return;
      if (d.moved) {
        const a = Math.min(d.t0, p.t), b = Math.max(d.t0, p.t);
        this.held = null;
        if (b - a >= ctx.state.config.ticksPerDay) ctx.setRange([Math.floor(a), Math.ceil(b)]); else this.drawCursor();
      } else { this.held = this.held === null ? p.t : null; ctx.setCursor(p.t); }
    });
    over.addEventListener('pointercancel', () => { this.drag = null; this.drawCursor(); });
    over.addEventListener('pointerleave', () => { if (!this.drag && this.held === null) ctx.setCursor(null); });
    over.addEventListener('dblclick', () => { this.held = null; ctx.setRange(null); });
    over.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(e.deltaY > 0 ? 1.25 : 0.8, at(e).t); }, { passive: false });
    over.addEventListener('blur', () => { if (this.held === null) ctx.setCursor(null); });
    over.addEventListener('keydown', (e) => {
      const st = ctx.state.stats;
      if (!st.length) return;
      const cur = ctx.state.cursor === null ? st.length - 1 : st.nearest(ctx.state.cursor);
      const jump = Math.max(1, Math.round((st.lower(ctx.state.window()[1]) - st.lower(ctx.state.window()[0])) / 50));
      const go = (i: number): void => { const t = st.ticks[Math.min(st.length - 1, Math.max(0, i))]; if (this.held !== null) this.held = t; ctx.setCursor(t); };
      if (e.key === 'ArrowLeft') go(cur - (e.shiftKey ? jump : 1));
      else if (e.key === 'ArrowRight') go(cur + (e.shiftKey ? jump : 1));
      else if (e.key === 'Home') go(st.lower(ctx.state.window()[0]));
      else if (e.key === 'End') go(st.length - 1);
      else if (e.key === 'Enter') { this.held = this.held === null ? st.ticks[cur] : null; ctx.setCursor(st.ticks[cur]); }
      else if (e.key === '[') this.zoom(0.7, st.ticks[cur]);
      else if (e.key === ']') this.zoom(1.4, st.ticks[cur]);
      else return;
      e.preventDefault(); e.stopPropagation();
    });
  }

  private zoom(k: number, about: number): void {
    const { state } = this.ctx, st = state.stats;
    if (st.length < 2) return;
    const full: [number, number] = [0, st.ticks[st.length - 1]], [a, b] = state.window();
    const wide = Math.max(state.config.ticksPerDay * 2, (b - a) * k);
    if (wide >= full[1] - full[0]) { this.ctx.setRange(null); return; }
    let lo = about - ((about - a) / (b - a)) * wide;
    lo = Math.min(full[1] - wide, Math.max(full[0], lo));
    this.ctx.setRange([Math.floor(lo), Math.ceil(lo + wide)]);
  }

  private drawCursor(): void {
    const f = fit(this.over);
    const { state } = this.ctx, st = state.stats, c = state.config;
    const i = state.cursor === null ? -1 : st.nearest(state.cursor);
    if (!f || i < 0 || st.length < 2) { show(this.tip, false); return; }
    const { g, w, h: H } = f, [a, b] = state.window();
    const X = (t: number): number => ((t - a) / (b - a)) * w;
    if (this.drag?.moved && state.cursor !== null) {
      const x0 = X(this.drag.t0), x1 = X(state.cursor);
      g.fillStyle = 'rgba(74,168,255,.14)'; g.fillRect(Math.min(x0, x1), 0, Math.abs(x1 - x0), H - AXIS + 2);
      g.fillStyle = INK.blue; g.fillRect(x0, 0, 1, H - AXIS + 2); g.fillRect(x1, 0, 1, H - AXIS + 2);
    }
    const tick = st.ticks[i], x = X(tick);
    if (x < -1 || x > w + 1) { show(this.tip, false); return; }
    g.fillStyle = this.held !== null ? INK.blue : 'rgba(230,233,239,.55)';
    g.fillRect(Math.round(x), 0, 1, H - AXIS + 2);

    show(this.tip, true);
    text(this.tipDate, `${When(tick, c)}${this.held !== null ? ' (held)' : ''}`);
    const vals = LAYERS.map((l) => ({ l, k: layerKey(l, st.keys) })).filter((v) => v.k).map((v) => ({ ...v, now: st.col(v.k!)?.[i] ?? NaN }));
    list(this.tipVals, vals, (v) => v.l.id, (v) => {
      const n = h('b', { class: 'num' });
      return { el: h('span', { style: { '--ink': v.l.ink } }, h('i'), v.l.label, ' ', n), update: (u) => text(n, `${auto(u.now)}${u.l.unit}`) };
    });
    // The rarest things recorded within a few pixels of the line.
    const near = ((b - a) / w) * 5;
    const hits = state.log.entries.filter((e) => Math.abs(e.tick - tick) <= near).sort((p, q) => q.weight - p.weight);
    list(this.tipLog, hits.slice(0, 3), (e) => `${state.epoch}:${e.id}`, (e) => ({ el: h('li', {}, e.text) }));
    show(this.tipLog, hits.length > 0);
    const tw = this.tip.offsetWidth;
    css(this.tip, 'left', `${Math.round(Math.min(Math.max(0, x - tw / 2), Math.max(0, w - tw)))}px`);
    attr(this.over, 'aria-valuemin', String(a)); attr(this.over, 'aria-valuemax', String(b)); attr(this.over, 'aria-valuenow', String(tick));
    attr(this.over, 'aria-valuetext', `${When(tick, c)}. ${vals.map((v) => `${v.l.label} ${auto(v.now)}${v.l.unit}`).join(', ')}`);
  }
}
