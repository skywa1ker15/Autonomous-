import type { Command, HostMsg, Link } from '../host/protocol.ts';
import { ACT_NAMES } from '../engine/types.ts';
import { attr, css, h, icon, iconButton, show, text } from './dom.ts';
import { Chronicle } from './books/Chronicle.ts';
import { Culture } from './books/Culture.ts';
import { download, Measures } from './books/Measures.ts';
import { Community } from './inspect/Community.ts';
import { Individual } from './inspect/Individual.ts';
import { Place } from './inspect/Place.ts';
import { LENSES } from './lenses.ts';
import { Masthead } from './Masthead.ts';
import { Dormant, Find, Notices, Shortcuts } from './panels/Dialogs.ts';
import { Intervene } from './panels/Intervene.ts';
import { Worlds } from './panels/Worlds.ts';
import { Rail } from './Rail.ts';
import { State, type Book, type BookDetail, type Ctx, type Selection } from './state.ts';
import { Strata } from './Strata.ts';
import type { Lens, Overlay, View } from './view.ts';

const BOOK_TITLE: Record<Book, string> = { chronicle: 'Chronicle', culture: 'Culture', measures: 'Measures', worlds: 'Worlds', intervene: 'Intervene' };
/** Messages that arrive in parts too large or too frequent to matter to the panels go to the view only. */
const VIEW_ONLY = new Set<HostMsg['t']>(['terrain', 'layers', 'pulse']);

/** A count, not a stretch of time: at full speed days pass within a frame. */
const LATEST = 40;

export class App {
  readonly state = new State();
  private link: Link; private view: View; private root: HTMLElement; private stage: HTMLElement; private mast: Masthead;
  private ctx: Ctx;
  private strata: Strata; private rail: Rail; private find: Find; private keys = new Shortcuts(); private dormant: Dormant; private notices: Notices;
  private left: HTMLElement; private leftTitle = h('h2'); private leftBody = h('div', { class: 'sheet-body' });
  private right: HTMLElement; private menuBtn: HTMLButtonElement;
  private books; private inspectors;
  private live = h('div', { class: 'sr', role: 'status', attrs: { 'aria-live': 'polite' } });
  private tip = h('div', { class: 'hover-tip', hidden: true });
  /** Says what the lights are, in the picture itself, until someone has opened one. */
  private caption = h('p', { class: 'caption', hidden: true }); private met = false;
  private worldId = ''; private errorSeen = 0;

  constructor(root: HTMLElement, stage: HTMLElement, link: Link, view: View) {
    this.root = root; this.stage = stage; this.link = link; this.view = view;
    const state = this.state;
    const ctx: Ctx = this.ctx = {
      state,
      send: (c) => this.send(c),
      select: (s, focus) => this.select(s, focus),
      setFollow: (on) => {
        state.follow = on && state.selection?.kind === 'entity';
        if (state.selection?.kind === 'entity') view.focus({ entity: state.selection.id }, { follow: state.follow });
        state.emit('follow');
      },
      focus: (t) => view.focus(t),
      openBook: (b, d) => this.openBook(b, d),
      setRange: (r) => { state.range = r; state.emit('range'); },
      setCursor: (t) => { if (t === state.cursor) return; state.cursor = t; state.emit('cursor'); },
      setLens: (l) => this.setLens(l),
      setOverlay: (o, on) => this.setOverlay(o, on),
      announce: (t) => text(this.live, t),
    };
    this.find = new Find(ctx);
    this.strata = new Strata(ctx);
    this.rail = new Rail(ctx, () => { this.menu(false); this.find.open(); }, () => { this.menu(false); this.keys.open(); }, () => this.menu(true));
    this.dormant = new Dormant(ctx); this.notices = new Notices(ctx);
    this.books = { chronicle: new Chronicle(ctx), culture: new Culture(ctx), measures: new Measures(ctx), worlds: new Worlds(ctx), intervene: new Intervene(ctx) };
    this.inspectors = { entity: new Individual(ctx), community: new Community(ctx), cell: new Place(ctx) };

    this.left = h('aside', { class: 'sheet left glass', hidden: true, tabindex: -1 }, h('header', { class: 'sheet-head' }, this.leftTitle, iconButton('close', 'Close (Esc)', () => ctx.openBook(null))), this.leftBody);
    this.right = h('aside', { class: 'sheet right glass', hidden: true, tabindex: -1, attrs: { 'aria-label': 'Selection' } });
    this.menuBtn = h('button', { class: 'ib menu-btn', attrs: { 'aria-label': 'Views and books', 'aria-expanded': 'false' }, on: { click: () => this.menu(!this.root.classList.contains('menu-open')) } }, icon('menu'));
    root.append((this.mast = new Masthead(ctx)).el, this.menuBtn, this.rail.el, this.left, this.right, this.strata.el, this.notices.el, this.caption, this.rail.key, this.tip, this.live, this.find.el, this.keys.el, this.dormant.el);

    new ResizeObserver(() => this.insets()).observe(root);
    state.on(['status', 'link'], () => { this.dormant.render(); if (state.error && state.error.n !== this.errorSeen) { this.errorSeen = state.error.n; this.books.worlds.failed(); } this.renderBook(['worlds', 'intervene']); });
    state.on(['log', 'range'], () => this.renderBook(['chronicle', 'intervene', 'measures']));
    state.on(['culture'], () => this.renderBook(['culture', 'measures']));
    state.on(['stats'], () => this.renderBook(['measures']));
    state.on(['worlds'], () => this.renderBook(['worlds']));
    state.on(['cursor'], () => { if (state.book === 'measures') this.books.measures.draw(); });
    state.on(['inspect', 'selection', 'follow', 'graph'], () => this.renderInspector());
    state.on(['log', 'range', 'cursor', 'lens', 'frame'], () => this.feedEvents());

    state.on(['status', 'frame', 'selection', 'book', 'lens'], () => this.explain());

    view.onPick((t) => {
      if (t?.entity !== undefined) this.select({ kind: 'entity', id: t.entity });
      // Everything inside a territory reports its community; that is what was meant only while territories are drawn.
      else if (t?.community !== undefined && state.overlays.communities) { const c = state.graph?.communities[t.community]; if (c) this.select({ kind: 'community', id: c.id }); }
      else if (t?.cell !== undefined) this.select({ kind: 'cell', cell: t.cell });
      else this.select(null);
    });
    view.onHover((t, x, y) => this.hover(t?.entity, x, y));

    // Taking hold of the camera ends following, and the view does not say so.
    const taken = (): void => { if (state.follow) { state.follow = false; state.emit('follow'); } };
    let fingers = 0;
    stage.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && ++fingers > 1 || e.button > 0 || e.shiftKey) taken(); }, true);
    for (const t of ['pointerup', 'pointercancel'] as const) stage.addEventListener(t, (e) => { if (e.pointerType === 'touch') fingers = Math.max(0, fingers - 1); }, true);
    stage.addEventListener('dblclick', taken, true);

    // A mouse click should not leave a button holding the space bar; keyboard focus is untouched.
    root.addEventListener('click', (e) => { const b = (e.target as Element).closest('button'); if (e.detail > 0 && b && b === document.activeElement && !b.closest('dialog')) b.blur(); });
    document.addEventListener('keydown', (e) => { if (/^(Key[WASD]|Arrow\w+|Home)$/.test(e.code) && stage.contains(e.target as Node)) taken(); this.key(e); }, true);

    link.on((m) => this.receive(m));
    link.onState((s) => { state.link = s; state.emit('link'); });
    this.send({ t: 'open', fallback: { seed: crypto.getRandomValues(new Uint32Array(1))[0] } });
  }

  private send(c: Command): void { this.link.send(c); }

  private receive(m: HostMsg): void {
    if (m.t === 'export') { download(new Blob([m.data.slice()], { type: 'application/octet-stream' }), m.filename); return; }
    this.view.handle(m);
    if (VIEW_ONLY.has(m.t)) return;
    this.state.handle(m);
    if (m.t === 'status' && m.worldId && m.worldId !== this.worldId) {
      this.worldId = m.worldId; this.strata.release(); this.view.select(null); this.view.selectCommunity(null); this.view.selectCell(null);
      document.title = `World ${m.config.seed} \u00b7 Digital Soul`;
    }
    // The first message holds only the latest entries; the band would look empty before them. The rest follows in pages.
    if (m.t === 'events' && m.backfill && m.more && !this.state.log.loading && this.state.log.entries.length < 8000) {
      this.state.log.loading = true;
      this.send({ t: 'chronicle', before: this.state.log.entries[0]?.id ?? 0, limit: 500 });
    }
    if (m.t === 'graph' && this.state.community) this.view.selectCommunity(this.communityIndex(this.state.community.id));
  }
  private communityIndex(id: number): number | null { const i = this.state.graph?.communities.findIndex((c) => c.id === id) ?? -1; return i < 0 ? null : i; }

  private select(s: Selection | null, focus = false): void {
    const { state, view } = this, prev = state.selection;
    if (prev && prev.kind !== s?.kind) this.send(prev.kind === 'entity' ? { t: 'inspect', id: null } : prev.kind === 'community' ? { t: 'inspectCommunity', id: null } : { t: 'inspectCell', cell: null });
    const same = !!s && !!prev && JSON.stringify(s) === JSON.stringify(prev);
    state.selection = s;
    if (!same) {
      state.follow = false;
      state.entity = s?.kind === 'entity' ? { id: s.id, data: null, answered: false } : null;
      state.community = s?.kind === 'community' ? { id: s.id, data: null, answered: false } : null;
      state.place = s?.kind === 'cell' ? { cell: s.cell, data: null } : null;
      view.select(s?.kind === 'entity' ? s.id : null);
      view.selectCommunity(s?.kind === 'community' ? this.communityIndex(s.id) : null);
      view.selectCell(s?.kind === 'cell' ? s.cell : null);
    }
    if (s?.kind === 'entity') this.send({ t: 'inspect', id: s.id });
    if (s?.kind === 'community') this.send({ t: 'inspectCommunity', id: s.id });
    if (s?.kind === 'cell') this.send({ t: 'inspectCell', cell: s.cell });
    if (focus && s) {
      if (s.kind === 'entity') view.focus({ entity: s.id }, { follow: state.follow });
      else if (s.kind === 'cell') view.focus({ cell: s.cell });
      else { const i = this.communityIndex(s.id); if (i !== null) view.focus({ community: i }); }
    }
    if (s) this.menu(false);
    state.emit('selection');
    if (state.book === 'intervene') this.renderBook(['intervene']);
  }

  private renderInspector(): void {
    const s = this.state.selection;
    const was = this.right.hidden;
    if (!s && this.right.contains(document.activeElement)) this.stage.querySelector('canvas')?.focus({ preventScroll: true });
    show(this.right, !!s);
    this.root.classList.toggle('has-right', !!s); this.insets();
    if (!s) return;
    const insp = this.inspectors[s.kind];
    if (this.right.firstElementChild !== insp.el) this.right.replaceChildren(insp.el);
    insp.render();
    if (was) this.ctx.announce(s.kind === 'cell' ? 'Place opened' : `${s.kind === 'entity' ? 'Individual' : 'Community'} ${s.id} opened`);
  }

  private openBook(b: Book | null, detail?: BookDetail): void {
    const { state } = this;
    const inside = this.left.contains(document.activeElement) || this.right.contains(document.activeElement);
    const changed = state.book !== b;
    if (changed) this.books.intervene.cancel();
    state.book = b;
    if (b) attr(this.left, 'data-book', b); // its width depends on the book, so this comes before measuring
    show(this.left, !!b); this.root.classList.toggle('has-left', !!b); this.insets();
    if (b) {
      text(this.leftTitle, BOOK_TITLE[b]); attr(this.left, 'aria-label', BOOK_TITLE[b]);
      if (changed) { this.leftBody.replaceChildren(this.books[b].el); this.leftBody.scrollTop = 0; }
      if (b === 'worlds' && changed) this.books.worlds.opened();
      if (b === 'culture') this.books.culture.open(detail);
      this.menu(false);
      this.renderBook([b]);
      if (detail?.begin) this.books.worlds.toStart();
      if (changed && !inside) this.left.focus({ preventScroll: true });
    } else if (inside) (this.rail.el.querySelector('button') as HTMLButtonElement | null)?.focus({ preventScroll: true });
    state.emit('book');
  }
  private renderBook(which: Book[]): void { const b = this.state.book; if (b && which.includes(b)) this.books[b].render(); }

  /** Keeps the world centred in the part of the window the panels leave free. */
  private insets(): void {
    const w = this.root.clientWidth, phone = w <= 760, side = (el: HTMLElement): number => (el.hidden || phone ? 0 : el.offsetWidth);
    const stage = this.stage.getBoundingClientRect();
    // On a phone the stage itself ends where an open sheet begins; only what still overlaps it counts.
    const left = (phone ? 0 : this.rail.el.offsetLeft + this.rail.el.offsetWidth) + side(this.left), right = side(this.right), free = Math.max(0, w - left - right);
    css(this.root, '--free-x', `${Math.round(left + free / 2)}px`); css(this.root, '--free-w', `${Math.round(free)}px`);
    this.root.classList.toggle('tight', free < 360);
    this.view.setInsets({
      left, right,
      top: phone ? this.mast.el.offsetTop + this.mast.el.offsetHeight : 0, bottom: Math.max(0, stage.bottom - this.strata.el.getBoundingClientRect().top),
    });
  }
  private setLens(l: Lens): void { this.state.lens = l; this.view.setLens(l); this.state.emit('lens'); this.menu(false); }
  private setOverlay(o: Overlay, on: boolean): void { this.state.overlays[o] = on; this.view.setOverlay(o, on); this.state.emit('lens'); }

  private menu(open: boolean): void {
    if (this.root.classList.contains('menu-open') === open) return;
    this.root.classList.toggle('menu-open', open);
    attr(this.menuBtn, 'aria-expanded', String(open));
    if (open) (this.rail.el.querySelector('button') as HTMLButtonElement).focus({ preventScroll: true });
  }

  private eventsKey = '';
  /** Which recorded happenings the world shows: those around a held or hovered moment, else the chosen range, else the latest few dozen. */
  private feedEvents(): void {
    const { state } = this;
    if (!state.overlays.events) { if (this.eventsKey) { this.eventsKey = ''; this.view.showEvents([]); } return; }
    const day = state.config.ticksPerDay, [a, b] = state.window(), t = state.cursor;
    const [lo, hi] = t !== null ? [t - Math.max(day / 2, (b - a) / 120), t + Math.max(day / 2, (b - a) / 120)] : state.range ?? [-Infinity, Infinity];
    const placed = state.log.entries.filter((e) => e.cell >= 0 && e.tick >= lo && e.tick <= hi);
    const es = (t === null && !state.range ? placed.slice(-LATEST) : placed).sort((x, y) => y.weight - x.weight).slice(0, 200);
    const key = `${es.length}|${es[0]?.id}|${es[es.length - 1]?.id}|${es.reduce((s, e) => s + e.id, 0)}`;
    if (key === this.eventsKey) return;
    this.eventsKey = key;
    this.view.showEvents(es.map(({ cell, kind, tick, weight }) => ({ cell, kind, tick, weight })));
  }

  private explain(): void {
    const { state } = this, n = state.population(), s = state.status;
    if (state.selection?.kind === 'entity') this.met = true;
    show(this.caption, !this.met && n > 0 && !!state.frame && !state.selection && !state.book && s?.phase !== 'catching-up');
    if (this.caption.hidden) return;
    const verb = matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click';
    text(this.caption, n === 1 ? `The one light is the only individual alive. ${verb} it to see its life and mind.` : `Each light is one living individual. ${verb} any of them to see its life and mind.`);
  }

  private hover(id: number | undefined, x: number, y: number): void {
    const f = this.state.frame, i = id !== undefined && f ? f.ids.subarray(0, f.n).indexOf(id) : -1;
    show(this.tip, i >= 0);
    if (i < 0 || !f) return;
    text(this.tip, `#${id}, ${ACT_NAMES[f.attrs[i * 8 + 3]] ?? 'acting'}`);
    this.tip.style.transform = `translate(${Math.min(x + 14, innerWidth - 150)}px, ${y + 14}px)`;
  }

  private key(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      if (t instanceof HTMLInputElement && t.type === 'search' && t.value) return;
      if (this.rail.closeFly() || this.books.intervene.cancel() || this.strata.release()) return;
      if (this.root.classList.contains('menu-open')) { this.menu(false); this.menuBtn.focus(); return; }
      if (this.left.contains(t) || (this.state.book && !this.state.selection)) { if (this.state.book) this.openBook(null); return; }
      if (this.state.selection) { this.select(null); return; }
      if (this.state.range) this.ctx.setRange(null);
      return;
    }
    if (e.defaultPrevented || t.getAttribute('role') === 'slider' && /^[[\]]$|^Arrow|^Home|^End|^Enter/.test(e.key)) return;
    // Reached with Tab, the world view keeps its own zoom keys; after a mere click they mean speed, as everywhere else.
    if (t.tagName === 'CANVAS' && /^[-+=]$/.test(e.key) && t.getAttribute('role') === 'application' && t.matches(':focus-visible')) return;
    if (t instanceof HTMLInputElement && (t.type !== 'range' || /^Home|^[-+]$/.test(e.key)) || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement) return;
    const digit = /^[0-9]$/.test(e.key) ? (Number(e.key) + 9) % 10 : -1;
    const toggle = (o: Overlay): void => this.setOverlay(o, !this.state.overlays[o]);
    if (e.key === ' ') { if (t instanceof HTMLButtonElement) return; this.strata.toggleRun(); }
    else if (e.key === '.') this.strata.step();
    else if (e.key === '+' || e.key === '=') this.strata.nudgeSpeed(1);
    else if (e.key === '-' || e.key === '\u2212') this.strata.nudgeSpeed(-1);
    else if (digit >= 0 && LENSES[digit]) this.setLens(LENSES[digit].id);
    else if (e.key === '/') this.find.open();
    else if (e.key === '?') this.keys.open();
    else if (e.key === 't') toggle('ties');
    else if (e.key === 'c') toggle('communities');
    else if (e.key === 'v') toggle('events');
    else if (e.key === 'n') toggle('names');
    else if (e.key === 'l') this.ctx.setFollow(!this.state.follow);
    else if (e.key === 'Home') { this.state.follow = false; this.view.resetCamera(); this.state.emit('follow'); }
    else return;
    e.preventDefault(); e.stopPropagation();
  }
}
