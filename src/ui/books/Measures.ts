import type { PatternView } from '../../host/protocol.ts';
import { LineChart, SERIES } from '../charts.ts';
import { attr, clear, css, h, list, show, text } from '../dom.ts';
import { auto, capital, count, int, num, span, when, When } from '../format.ts';
import { rich } from '../parts.ts';
import { STAT_DEFS, TOGETHER, type StatDef } from '../stats.ts';
import type { Ctx } from '../state.ts';

type Tab = 'charts' | 'table' | 'patterns';

export class Measures {
  readonly el: HTMLElement;
  private ctx: Ctx; private tab: Tab = 'charts';
  private tabs: Record<Tab, HTMLButtonElement>;
  private note = h('p', { class: 'note' });
  private chartsEl = h('div', { class: 'charts' }); private charts: LineChart[] = []; private built = ''; private defs: StatDef[] = [];
  private tableEl = h('div', { class: 'table-wrap' }); private tbody = h('tbody');
  private patEl = h('div'); private seen = h('ul', { class: 'patterns' }); private unseen = h('ul', { class: 'patterns' }); private seenNone = h('p', { class: 'none' }, 'None of the patterns below has been measured in this world so far.');
  private visible = new Set<LineChart>(); private io: IntersectionObserver | null = null;

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    const tab = (t: Tab, n: string): HTMLButtonElement => h('button', { role: 'tab', id: `meas-${t}`, on: { click: () => this.show(t), keydown: (e) => {
      const o: Tab[] = ['charts', 'table', 'patterns'], d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? 2 : 0;
      if (d) { const x = o[(o.indexOf(t) + d) % 3]; this.show(x); this.tabs[x].focus(); }
    } } }, n);
    this.tabs = { charts: tab('charts', 'Charts'), table: tab('table', 'Table'), patterns: tab('patterns', 'What has been observed') };
    this.tableEl.append(h('table', {}, h('thead', {}, h('tr', {}, ...['Measure', 'Latest', 'Lowest', 'Highest', 'Mean'].map((x) => h('th', { attrs: { scope: 'col' } }, x)))), this.tbody),
      h('button', { class: 'btn', on: { click: () => this.csv() } }, 'Save these samples as CSV'));
    this.patEl.append(h('p', { class: 'note' }, 'Structures nobody designed, looked for by measurement alone. A name here means only that the numbers beside it crossed a stated threshold.'),
      h('h3', {}, 'Observed'), this.seen, this.seenNone, h('h3', {}, 'Not observed'), this.unseen);
    this.el = h('div', { class: 'book measures' }, h('div', { class: 'tabs', role: 'tablist', attrs: { 'aria-label': 'Measures' } }, ...Object.values(this.tabs)), this.note, this.chartsEl, this.tableEl, this.patEl);
    new ResizeObserver(() => this.draw()).observe(this.chartsEl);
    this.show('charts');
  }

  private show(t: Tab): void {
    this.tab = t;
    for (const k of Object.keys(this.tabs) as Tab[]) { attr(this.tabs[k], 'aria-selected', String(k === t)); this.tabs[k].tabIndex = k === t ? 0 : -1; }
    show(this.chartsEl, t === 'charts'); show(this.tableEl, t === 'table'); show(this.patEl, t === 'patterns'); show(this.note, t !== 'patterns');
    this.render();
  }

  private build(): void {
    const keys = this.ctx.state.stats.keys, id = keys.join();
    if (id === this.built) return;
    this.built = id;
    const known = new Set(STAT_DEFS.map((d) => d.key));
    this.defs = [...STAT_DEFS.filter((d) => keys.includes(d.key)), ...keys.filter((k) => !known.has(k)).map((k) => ({ key: k, label: k, unit: '', group: 'Other' }))];
    this.io?.disconnect(); this.visible.clear();
    this.io = new IntersectionObserver((es) => {
      for (const e of es) { const c = this.charts.find((x) => x.el === e.target); if (c) { if (e.isIntersecting) this.visible.add(c); else this.visible.delete(c); } }
      this.draw();
    }, { rootMargin: '200px' });
    this.charts = []; clear(this.chartsEl);
    const groups = new Map<string, StatDef[]>();
    for (const d of this.defs) groups.set(d.group, [...(groups.get(d.group) ?? []), d]);
    for (const [g, defs] of groups) {
      this.chartsEl.append(h('h3', {}, capital(g)));
      const grid = h('div', { class: 'chart-grid' }), placed = new Set<string>();
      for (const d of defs) {
        if (placed.has(d.key)) continue;
        const mates = TOGETHER.find((x) => x.includes(d.key)) ?? [d.key];
        const part = mates.map((k) => defs.find((x) => x.key === k)).filter((x): x is StatDef => !!x && x.unit === d.unit);
        for (const x of part) placed.add(x.key);
        const c = new LineChart(d.unit, part.map((x, j) => ({ key: x.key, label: x.label, color: SERIES[j] })), (t) => this.ctx.setCursor(t), () => this.ctx.state.window());
        this.charts.push(c); grid.append(c.el); this.io.observe(c.el);
      }
      this.chartsEl.append(grid);
    }
  }

  render(): void {
    const { state } = this.ctx, c = state.config, [a, b] = state.window();
    this.build();
    const coarse = state.stats.coarsest();
    text(this.note, state.stats.length ? `${When(a, c)} to ${when(b, c)}, ${count(state.stats.lower(b + 1) - state.stats.lower(a), 'sample')}.${coarse ? ` Older ones are averages over up to ${span(coarse, c)}, so brief extremes are flattened there.` : ''}${matchMedia('(pointer: coarse)').matches ? '' : ' Drag across the history band to look closer.'}` : 'No samples yet.');
    if (this.tab === 'charts') this.draw(); else if (this.tab === 'table') this.table(); else this.patterns(state.culture?.patterns ?? []);
  }
  /** Cheap enough to run on every cursor move: only charts in view. */
  draw(): void {
    if (this.tab !== 'charts' || !this.el.isConnected) return;
    const { state } = this.ctx, w = state.window();
    for (const c of this.visible) c.draw(state.stats, w, state.cursor);
  }

  private table(): void {
    list(this.tbody, this.defs, (d) => d.key, (d) => {
      const cells = [h('td'), h('td'), h('td'), h('td')];
      return { el: h('tr', {}, h('th', { attrs: { scope: 'row' } }, d.label, d.unit ? h('small', {}, d.unit) : null), ...cells), update: () => {
        const { stats } = this.ctx.state, [a, b] = this.ctx.state.window(), i0 = stats.lower(a), i1 = stats.lower(b + 1);
        const col = stats.col(d.key) ?? [];
        let lo = Infinity, hi = -Infinity, sum = 0, n = 0;
        // Old samples stand for longer stretches than recent ones, so the mean weighs each by the time it covers.
        for (let i = i0; i < i1; i++) { const v = col[i], w = stats.covers(i) || 1; if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); sum += v * w; n += w; } }
        (n ? [col[i1 - 1], lo, hi, sum / n] : [NaN, NaN, NaN, NaN]).forEach((v, i) => text(cells[i], auto(v)));
      } };
    });
  }
  private csv(): void {
    const { stats, status } = this.ctx.state;
    const lines = [['tick', ...stats.keys].join(',')];
    for (let i = 0; i < stats.length; i++) lines.push([stats.ticks[i], ...stats.keys.map((k) => stats.col(k)![i])].join(','));
    download(new Blob([lines.join('\n')], { type: 'text/csv' }), `${status?.worldId ?? 'world'}-measures.csv`);
  }

  private patterns(all: PatternView[]): void {
    const row = (p: PatternView) => {
      const bar = h('i'), ev = h('p', { class: 'evidence' }), since = h('span', { class: 'meta' });
      return { el: h('li', {}, h('div', { class: 'pat-head' }, h('b', {}, p.title), since), p.present ? h('span', { class: 'm-track' }, bar) : null, ev), update: (u: PatternView) => {
        css(bar, 'width', `${Math.min(1, Math.max(0, u.strength)) * 100}%`); rich(this.ctx, ev, u.evidence);
        text(since, u.present ? `${u.since >= 0 ? `since ${when(u.since, this.ctx.state.config)}, ` : ''}strength ${num(u.strength)}` : 'not observed');
      } };
    };
    const on = all.filter((p) => p.present).sort((x, y) => y.strength - x.strength);
    list(this.seen, on, (p) => p.key, row); list(this.unseen, all.filter((p) => !p.present), (p) => p.key, row);
    show(this.seenNone, !on.length);
    text(this.seenNone, all.length ? `None of the ${int(all.length)} patterns below has been measured in this world so far.` : 'Nothing has been measured yet.');
  }
}

export function download(b: Blob, name: string): void {
  const url = URL.createObjectURL(b), a = h('a', { href: url, attrs: { download: name } });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
