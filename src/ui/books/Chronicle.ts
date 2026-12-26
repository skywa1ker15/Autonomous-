import type { ChronicleEntry } from '../../host/protocol.ts';
import { attr, css, h, list, show, text } from '../dom.ts';
import { capital, count, int, When, whenShort } from '../format.ts';
import { idLink, rich } from '../parts.ts';
import type { Ctx } from '../state.ts';

const PAGE = 80;
const label = (k: string): string => capital(k.replaceAll(/[_-]/g, ' ').toLowerCase());

/** The observer's log of facts, newest first. Rarity is a statistic of this world, not a judgement of importance. */
export class Chronicle {
  readonly el: HTMLElement;
  private ctx: Ctx;
  private kinds = h('div', { class: 'filters', role: 'group', attrs: { 'aria-label': 'Kinds of entry' } });
  private off = new Set<string>();
  private query = ''; private rarity = 0; private shown = PAGE;
  private ol = h('ol', { class: 'log' }); private info = h('p', { class: 'note' }); private empty = h('p', { class: 'none' });
  private more: HTMLButtonElement;

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    const q = h('input', { type: 'search', placeholder: 'Words or #12', attrs: { 'aria-label': 'Search the chronicle' }, on: { input: (e) => { this.query = (e.target as HTMLInputElement).value.trim().toLowerCase(); this.shown = PAGE; this.render(); } } });
    const least = h('output', { class: 'num' }, '0');
    const r = h('input', { type: 'range', attrs: { min: 0, max: 100, value: 0, 'aria-label': 'Least rarity shown, of 100' }, on: { input: (e) => { const t = e.target as HTMLInputElement; text(least, t.value); t.style.setProperty('--at', `${t.value}%`); this.rarity = Number(t.value) / 100; this.shown = PAGE; this.render(); } } });
    this.more = h('button', { class: 'btn wide', on: { click: () => this.older() } });
    this.el = h('div', { class: 'book' },
      h('div', { class: 'book-tools' }, h('div', { class: 'field-row' }, q, h('label', { class: 'inline' }, 'Rarity from', r, least)), this.kinds, this.info),
      this.ol, this.empty, this.more);
  }

  private older(): void {
    const { log } = this.ctx.state;
    this.shown += PAGE;
    if (this.matching().length < this.shown && log.more && !log.loading) {
      log.loading = true;
      this.ctx.send({ t: 'chronicle', before: log.entries[0]?.id ?? Number.MAX_SAFE_INTEGER, limit: 300 });
    }
    this.render();
  }

  private matching(): ChronicleEntry[] {
    const { log, range } = this.ctx.state, q = this.query, who = /^#?(\d+)$/.exec(q);
    const out: ChronicleEntry[] = [];
    for (let i = log.entries.length - 1; i >= 0; i--) {
      const e = log.entries[i];
      if (this.off.has(e.kind) || e.weight < this.rarity || (range && (e.tick < range[0] || e.tick > range[1]))) continue;
      if (q && !(who ? e.actors.includes(Number(who[1])) : e.text.toLowerCase().includes(q))) continue;
      out.push(e);
    }
    return out;
  }

  render(): void {
    const { state } = this.ctx, { log } = state, c = state.config;
    const tally = new Map<string, number>();
    for (const e of log.entries) tally.set(e.kind, (tally.get(e.kind) ?? 0) + 1);
    list(this.kinds, [...tally].sort((a, b) => a[0].localeCompare(b[0])), (k) => k[0], ([k]) => {
      const n = h('span', { class: 'num' });
      const b = h('button', { class: 'filter', on: { click: () => { if (this.off.has(k)) this.off.delete(k); else this.off.add(k); this.shown = PAGE; this.render(); } } }, label(k), n);
      return { el: b, update: ([, v]) => { text(n, int(v)); attr(b, 'aria-pressed', String(!this.off.has(k))); } };
    });
    const all = this.matching(), items = all.slice(0, this.shown);
    text(this.info, `${count(all.length, 'entry')} of ${int(log.entries.length)} held${state.range ? `, from ${When(state.range[0], c).toLowerCase()} to ${When(state.range[1], c).toLowerCase()}` : ''}. The line at the left is statistical rarity in this world, not importance.`);
    list(this.ol, items, (e) => `${state.epoch}:${e.id}`, (e) => {
      const t = h('span', { class: 'log-text' }); rich(this.ctx, t, e.text, true);
      const mentioned = e.actors.filter((a) => a >= 0 && !e.text.includes(`#${a}`)).slice(0, 6);
      const place = e.cell >= 0 && !/\(\d+, \d+\)/.test(e.text);
      const bar = h('i', { class: 'rar', title: `Rarity ${Math.round(e.weight * 100)} of 100` });
      css(bar, 'height', `${Math.max(12, Math.min(1, e.weight) * 100)}%`);
      return { el: h('li', { attrs: { 'data-kind': e.kind } }, bar,
        h('time', { class: 'num', title: `Tick ${int(e.tick)}` }, whenShort(e.tick, c)),
        h('div', {}, t, mentioned.length || place ? h('span', { class: 'meta' }, ...mentioned.map((a) => idLink(this.ctx, a)),
          place ? h('button', { class: 'at', on: { click: () => this.ctx.select({ kind: 'cell', cell: e.cell }, true) } }, `(${e.cell % c.size}, ${Math.floor(e.cell / c.size)})`) : null) : null)) };
    });
    show(this.empty, !items.length);
    text(this.empty, !log.entries.length ? 'Nothing has been recorded yet.' : 'No entry held here matches. Older ones may.');
    show(this.more, all.length > this.shown || log.more);
    this.more.disabled = log.loading;
    text(this.more, log.loading ? 'Reading older entries' : all.length > this.shown ? 'Show more' : 'Read older entries');
  }
}
