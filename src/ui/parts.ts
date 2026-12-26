import { attr, css, h, list, show, text, type Row } from './dom.ts';
import { cap, capital, count, int, num, signed } from './format.ts';
import type { Ctx } from './state.ts';

/** A numbered individual. Always a real button, so any mention of someone leads to them. */
export function idLink(ctx: Ctx, id: number, prefix = ''): HTMLButtonElement {
  return h('button', { class: 'id', title: `Open individual ${id}`, on: { click: (e) => { e.stopPropagation(); ctx.select({ kind: 'entity', id }, true); } } }, `${prefix}#${id}`);
}
const written = new WeakMap<Element, string>();
/** Text in which individuals (#12) and places ((40, 7)) named by the observer become links to them. */
export function rich(ctx: Ctx, el: Element, t: string, verb = false): void {
  if (written.get(el) === t) return;
  written.set(el, t);
  const out: (string | Node)[] = [], size = ctx.state.config.size;
  let at = 0;
  for (const m of t.matchAll(/#(\d+)|\((\d+), (\d+)\)/g)) {
    out.push(t.slice(at, m.index));
    if (m[1]) out.push(idLink(ctx, Number(m[1])));
    else {
      const x = Number(m[2]), y = Number(m[3]);
      out.push(x < size && y < size ? h('button', { class: 'at', title: `Go to place ${x}, ${y}`, on: { click: (e) => { e.stopPropagation(); ctx.select({ kind: 'cell', cell: y * size + x }, true); } } }, m[0]) : m[0]);
    }
    at = m.index + m[0].length;
  }
  out.push(t.slice(at));
  if (verb && typeof out[0] === 'string') out[0] = capital(out[0]);
  el.replaceChildren(...out);
}
/** An id slot whose occupant can change without rebuilding the sentence around it. */
export function idSlot(ctx: Ctx): { el: HTMLElement; set: (id: number, none?: string) => void } {
  const el = h('span', { class: 'id-slot' });
  let cur: number | undefined;
  return { el, set: (id, none = 'none') => { if (id === cur) return; cur = id; el.replaceChildren(id >= 0 ? idLink(ctx, id) : none); } };
}

export interface Section { el: HTMLElement; body: HTMLElement; count: (n: number | null) => void; id: string; title: string }
export function section(id: string, title: string, note?: string): Section {
  const n = h('span', { class: 'num sec-n' });
  const body = h('div', { class: 'sec-body' });
  const el = h('section', { class: 'sec', attrs: { 'data-sec': id, 'aria-label': title } }, h('h3', {}, title, n), note ? h('p', { class: 'note' }, note) : null, body);
  return { el, body, id, title, count: (v) => text(n, v === null ? '' : int(v)) };
}
export const sub = (title: string, note?: string): HTMLElement => h('h4', { class: 'sub' }, title, note ? h('small', {}, note) : null);
export const none = (t: string): HTMLElement => h('p', { class: 'none' }, t);

/** Label, bar from zero to one, value. */
export function meters(parent: Element, items: { name: string; value: number; tail?: string }[], ink = 'var(--silver)'): void {
  list(parent, items, (i) => i.name, (i) => {
    const bar = h('i'), v = h('span', { class: 'num' });
    return {
      el: h('div', { class: 'meter', style: { '--ink': ink } }, h('span', { class: 'm-name' }, i.name), h('span', { class: 'm-track' }, bar), v),
      update: (u) => { css(bar, 'width', `${(cap(u.value) * 100).toFixed(1)}%`); text(v, u.tail ?? num(u.value * 100, 0)); },
    };
  });
}
/** Bars growing either way from a shared zero. */
export function diverging(parent: Element, values: { name: string; value: number }[], scale: number): void {
  const items = values.map((v) => ({ ...v, scale: scale || 1 }));
  list(parent, items, (i) => i.name, (i) => {
    const bar = h('i'), v = h('span', { class: 'num' });
    return {
      el: h('div', { class: 'diverge' }, h('span', { class: 'm-name' }, i.name), h('span', { class: 'd-track' }, bar), v),
      update: (u) => {
        const k = Math.min(1, Math.abs(u.value) / u.scale) * 50;
        css(bar, 'width', `${k.toFixed(1)}%`); css(bar, 'left', `${(u.value < 0 ? 50 - k : 50).toFixed(1)}%`);
        attr(bar, 'data-neg', u.value < 0 ? '' : null); text(v, signed(u.value));
      },
    };
  });
}
/** Small mark for a felt value; `scale` is what fills the bar. */
export function felt(): { el: HTMLElement; set: (v: number, scale?: number) => void } {
  const bar = h('i'), el = h('span', { class: 'felt', role: 'img' }, bar);
  return { el, set: (v, scale = 1) => {
    const k = Math.min(1, Math.abs(v) / scale) * 50;
    css(bar, 'width', `${k.toFixed(0)}%`); css(bar, 'left', `${v < 0 ? 50 - k : 50}%`); attr(bar, 'data-neg', v < 0 ? '' : null);
    const t = `Felt ${signed(v, 3)} on a scale from \u22121 to 1`; attr(el, 'title', t); attr(el, 'aria-label', t);
  } };
}

export interface DlRow { k: string; v: string | HTMLElement }
export function pairs(parent: Element, rows: DlRow[]): void {
  list(parent, rows, (r) => r.k, (r) => {
    const v = h('dd');
    return { el: h('div', {}, h('dt', {}, r.k), v), update: (u) => { if (typeof u.v === 'string') text(v, u.v); else if (v.firstChild !== u.v) v.replaceChildren(u.v); } };
  });
}

/** A list that shows the first few and says plainly how many more there are. */
export class MoreList<T> {
  readonly el: HTMLElement;
  private ul: HTMLElement; private more: HTMLButtonElement; private empty: HTMLElement;
  private all = false; private items: readonly T[] = [];
  private o: { first: number; max?: number; empty: string; noun: string; key: (t: T, i: number) => string | number; create: (t: T) => Row<T> };
  constructor(o: MoreList<T>['o'], cls = 'rows') {
    this.o = o;
    this.ul = h('ul', { class: cls });
    this.empty = none(o.empty);
    this.more = h('button', { class: 'link', hidden: true, on: { click: () => { this.all = !this.all; this.set(this.items); } } });
    this.el = h('div', {}, this.ul, this.empty, this.more);
  }
  set(items: readonly T[]): void {
    this.items = items;
    const max = this.o.max ?? 400, shown = this.all ? items.slice(0, max) : items.slice(0, this.o.first);
    list(this.ul, shown, this.o.key, this.o.create);
    show(this.empty, items.length === 0);
    show(this.more, items.length > this.o.first);
    text(this.more, this.all ? (items.length > max ? `Showing ${int(max)} of ${int(items.length)}. Show fewer` : 'Show fewer') : `Show all ${count(items.length, this.o.noun)}`);
  }
}

/** Section links that follow the scroll position. */
export function scrollSpy(scroller: HTMLElement, sections: Section[]): HTMLElement {
  const nav = h('nav', { class: 'spy', attrs: { 'aria-label': 'Sections' } });
  const links = sections.map((sec) => {
    const b = h('button', { on: { click: () => {
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      scroller.scrollTo({ top: sec.el.offsetTop - nav.offsetHeight, behavior: calm ? 'auto' : 'smooth' });
    } } }, sec.title);
    nav.append(b);
    return b;
  });
  let cur = -1;
  const mark = (): void => {
    const y = scroller.scrollTop + nav.offsetHeight + 40, end = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2 && scroller.scrollTop > 0;
    let i = Math.max(0, sections.findIndex((sec) => !sec.el.hidden));
    sections.forEach((sec, j) => { if (!sec.el.hidden && sec.el.offsetTop <= y) i = j; });
    if (end) i = sections.length - 1;
    if (i === cur) return;
    cur = i;
    links.forEach((b, j) => attr(b, 'aria-current', j === i ? 'true' : null));
    const b = links[i];
    if (b.offsetLeft < nav.scrollLeft || b.offsetLeft + b.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = b.offsetLeft - 16;
  };
  scroller.addEventListener('scroll', mark, { passive: true });
  // Sections grow and vanish as data arrives, which moves the boundaries without any scrolling.
  const ro = new ResizeObserver(mark);
  for (const sec of sections) ro.observe(sec.el);
  ro.observe(scroller);
  return nav;
}
