import { communityStyle } from '../render/palette.ts';
import { LENSES, legendRamp } from './lenses.ts';
import { arrows, attr, css, h, list, show, text } from './dom.ts';
import type { Book, Ctx } from './state.ts';
import type { Lens, Overlay } from './view.ts';

const OVERLAYS: [Overlay, string, string][] = [
  ['ties', 'Ties', 'Lines between individuals with the strongest histories. Blue and violet are warm, ember is hostile, grey is neither'],
  ['communities', 'Communities', 'Extent of each measured community'],
  ['events', 'Events', 'Where the latest recorded things happened, or those of the moment or stretch chosen in the history band'],
  ['names', 'Numbers', 'Number of each individual near the camera; from afar, of each community'],
];
const BOOKS: [Book, string][] = [['chronicle', 'Chronicle'], ['culture', 'Culture'], ['measures', 'Measures']];

/** What the world is seen through, and the books kept about it. */
export class Rail {
  readonly el: HTMLElement;
  /** On a phone the rail is put away while the world is looked at; what the colours mean stays with the world. */
  readonly key = h('button', { class: 'lens-key', hidden: true });
  private keyName = h('b'); private keyLo = h('span'); private keyBar = h('i'); private keyHi = h('span'); private keyWhy = h('span');
  private ctx: Ctx;
  private lensBtn: HTMLButtonElement; private lensName = h('b'); private fly: HTMLElement;
  private lensBtns = new Map<Lens, HTMLButtonElement>(); private overBtns = new Map<Overlay, HTMLButtonElement>(); private bookBtns = new Map<Book, HTMLButtonElement>();
  private legend = h('div', { class: 'legend' }); private legText = h('p'); private legBar = h('div', { class: 'leg-bar' }); private lo = h('span'); private hi = h('span'); private keys = h('div', { class: 'leg-keys' });

  constructor(ctx: Ctx, find: () => void, help: () => void, open: () => void) {
    this.ctx = ctx;
    this.key.append(this.keyName, this.keyLo, this.keyBar, this.keyHi, this.keyWhy); this.key.addEventListener('click', open);
    this.fly = h('div', { class: 'fly glass', hidden: true, role: 'radiogroup', attrs: { 'aria-label': 'Lens' } });
    for (const g of ['World', 'Individuals'] as const) {
      this.fly.append(h('h4', {}, g));
      LENSES.forEach((l, i) => {
        if (l.group !== g) return;
        const b = h('button', { role: 'radio', on: { click: () => ctx.setLens(l.id) } }, h('span', {}, l.name), i < 10 ? h('kbd', {}, String((i + 1) % 10)) : null);
        this.lensBtns.set(l.id, b); this.fly.append(b);
      });
    }
    arrows(this.fly);
    this.legend.append(this.legText, this.legBar, h('div', { class: 'leg-ends' }, this.lo, this.hi), this.keys);
    this.lensBtn = h('button', { class: 'rail-lens', attrs: { 'aria-expanded': 'false', 'aria-haspopup': 'true' }, on: { click: () => this.toggleFly() } }, h('span', {}, 'Lens'), this.lensName);
    const over = OVERLAYS.map(([id, name, why]) => { const b = h('button', { class: 'tog', title: why, on: { click: () => ctx.setOverlay(id, !ctx.state.overlays[id]) } }, h('i'), name, id === 'ties' ? h('small', { attrs: { 'aria-hidden': 'true' } }, h('span', {}, 'warm'), ' ', h('span', {}, 'hostile')) : null); this.overBtns.set(id, b); return b; });
    const book = (id: Book, name: string, cls = ''): HTMLButtonElement => { const b = h('button', { class: cls, on: { click: () => ctx.openBook(ctx.state.book === id ? null : id) } }, name); this.bookBtns.set(id, b); return b; };
    this.el = h('nav', { class: 'rail', attrs: { 'aria-label': 'Views and books' } },
      h('div', { class: 'rail-g' }, this.lensBtn, this.legend, this.fly),
      h('div', { class: 'rail-g', role: 'group', attrs: { 'aria-label': 'Overlays' } }, ...over),
      h('div', { class: 'rail-g', role: 'group', attrs: { 'aria-label': 'Books' } }, ...BOOKS.map(([id, n]) => book(id, n))),
      h('div', { class: 'rail-g' }, h('button', { on: { click: find } }, 'Find', h('kbd', {}, '/')), book('worlds', 'Worlds'), book('intervene', 'Intervene', 'rail-risk'), h('button', { on: { click: help } }, 'Shortcuts', h('kbd', {}, '?'))));
    ctx.state.on(['lens', 'book', 'graph'], () => this.render());
    document.addEventListener('pointerdown', (e) => { if (!this.fly.hidden && !this.fly.contains(e.target as Node) && !this.lensBtn.contains(e.target as Node)) this.closeFly(); });
    this.render();
  }
  private toggleFly(): void {
    const open = !!this.fly.hidden;
    show(this.fly, open); attr(this.lensBtn, 'aria-expanded', String(open));
    if (open) this.lensBtns.get(this.ctx.state.lens)?.focus({ preventScroll: true });
  }
  /** True when it had been open. */
  closeFly(): boolean {
    if (this.fly.hidden) return false;
    const inside = this.fly.contains(document.activeElement);
    show(this.fly, false); attr(this.lensBtn, 'aria-expanded', 'false');
    if (inside) this.lensBtn.focus({ preventScroll: true });
    return true;
  }

  render(): void {
    const { state } = this.ctx, l = LENSES.find((x) => x.id === state.lens)!;
    text(this.lensName, l.name);
    for (const [id, b] of this.lensBtns) { attr(b, 'aria-checked', String(id === state.lens)); b.tabIndex = id === state.lens ? 0 : -1; }
    for (const [id, b] of this.overBtns) attr(b, 'aria-pressed', String(state.overlays[id]));
    for (const [id, b] of this.bookBtns) attr(b, 'aria-expanded', String(state.book === id));
    attr(this.legend, 'data-lens', l.id);
    text(this.legText, l.id === 'community' && !state.graph?.communities.length ? 'No group can be told apart at present.' : l.why);
    show(this.legBar, l.lo !== '');
    if (l.lo) css(this.legBar, 'background', legendRamp(l.id));
    const groups = l.id === 'community' ? (state.graph?.communities ?? []).slice().sort((a, b) => b.size - a.size).slice(0, 8) : [];
    list(this.keys, groups, (g) => g.id, (g) => {
      const size = h('span', { class: 'num' });
      return { el: h('button', { title: `Open community ${g.id}`, on: { click: () => this.ctx.select({ kind: 'community', id: g.id }, true) } }, h('i', { style: { background: communityStyle(g.id).color } }), size), update: (u) => text(size, u.size) };
    });
    text(this.lo, l.lo); text(this.hi, l.hi);
    show(this.key, l.id !== 'natural');
    text(this.keyName, l.name); text(this.keyLo, l.lo); text(this.keyHi, l.hi); text(this.keyWhy, l.lo ? '' : l.why); show(this.keyBar, l.lo !== '');
    if (l.lo) css(this.keyBar, 'background', legendRamp(l.id));
  }
}
