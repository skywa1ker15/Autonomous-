import type { MaterialView, PracticeView, WordView } from '../../host/protocol.ts';
import { PROCESS_NAMES, PROP_NAMES } from '../../engine/types.ts';
import { glyph } from '../charts.ts';
import { attr, css, h, iconButton, list, show, text } from '../dom.ts';
import { count, int, num, signed, times, when, When } from '../format.ts';
import { idLink, meters, sub } from '../parts.ts';
import type { Ctx } from '../state.ts';

type Tab = 'materials' | 'words' | 'practices';
const ORIGIN: Record<string, string> = { flora: 'plant', prey: 'flesh', mineral: 'mineral', remains: 'remains', compound: 'made' };
const matName = (m: MaterialView): string => (m.words[0] ? `\u201c${m.words[0].text}\u201d` : `M${m.id}`);
const existing = (m: MaterialView): number => m.inHands + m.inPiles + m.inStructures;
const CAP = 160;
/** The observer sends at most this many concepts, the most widely named first. */
const WORDS_SENT = 60;
const amount = (v: number): string => num(v, v < 10 ? 1 : 0);

export class Culture {
  readonly el: HTMLElement;
  private ctx: Ctx;
  private tab: Tab = 'materials';
  private tabs: Record<Tab, HTMLButtonElement>; private panes: Record<Tab, HTMLElement>;
  private sort: 'known' | 'amount' | 'recent' | 'depth' = 'known'; private filter = '';
  private mats = h('ul', { class: 'mats' }); private matInfo = h('p', { class: 'note' });
  private detail = h('div', { class: 'mat-detail', hidden: true }); private openMat: number | null = null; private detailKey = '';
  private words = h('ul', { class: 'words' }); private wordInfo = h('p', { class: 'note' }); private wordFilter = '';
  private tree = h('ul', { class: 'tree' }); private treeInfo = h('p', { class: 'note' }); private markPractice: number | null = null;

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    const tab = (t: Tab, name: string): HTMLButtonElement => h('button', { role: 'tab', id: `cult-${t}`, attrs: { 'aria-controls': `pane-${t}` }, on: { click: () => this.show(t), keydown: (e) => {
      const order: Tab[] = ['materials', 'words', 'practices'], d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? 2 : 0;
      if (d) { const n = order[(order.indexOf(t) + d) % 3]; this.show(n); this.tabs[n].focus(); }
    } } }, name);
    this.tabs = { materials: tab('materials', 'Materials'), words: tab('words', 'Words'), practices: tab('practices', 'Practices') };
    const sort = h('select', { attrs: { 'aria-label': 'Order materials by' }, on: { change: (e) => { this.sort = (e.target as HTMLSelectElement).value as Culture['sort']; this.render(); } } },
      ...([['known', 'Most widely known'], ['amount', 'Most plentiful'], ['recent', 'Most recent'], ['depth', 'Longest ancestry']] as const).map(([v, t]) => h('option', { value: v }, t)));
    const origin = h('select', { attrs: { 'aria-label': 'Origin' }, on: { change: (e) => { this.filter = (e.target as HTMLSelectElement).value; this.render(); } } },
      h('option', { value: '' }, 'All matter'), h('option', { value: 'natural' }, 'Found in nature'), h('option', { value: 'compound' }, 'Made'));
    const search = h('input', { type: 'search', placeholder: 'Concept or form', attrs: { 'aria-label': 'Filter words' }, on: { input: (e) => { this.wordFilter = (e.target as HTMLInputElement).value.trim().toLowerCase(); this.render(); } } });
    const pane = (t: Tab, ...c: Node[]): HTMLElement => h('div', { role: 'tabpanel', id: `pane-${t}`, attrs: { 'aria-labelledby': `cult-${t}` } }, ...c);
    this.panes = {
      materials: pane('materials', this.detail, h('div', { class: 'field-row' }, sort, origin), this.matInfo, this.mats),
      words: pane('words', search, this.wordInfo, this.words),
      practices: pane('practices', this.treeInfo, this.tree),
    };
    this.el = h('div', { class: 'book' }, h('div', { class: 'tabs', role: 'tablist', attrs: { 'aria-label': 'Culture' } }, ...Object.values(this.tabs)), ...Object.values(this.panes));
    this.show('materials');
  }

  open(o?: { material?: number; practice?: number }): void {
    if (o?.material !== undefined) { this.openMat = o.material; this.show('materials'); this.el.parentElement?.scrollTo(0, 0); }
    if (o?.practice !== undefined) {
      this.markPractice = o.practice; this.show('practices');
      this.tree.querySelector('.marked')?.scrollIntoView({ block: 'center' });
    }
  }
  private show(t: Tab): void {
    this.tab = t;
    for (const k of Object.keys(this.tabs) as Tab[]) { attr(this.tabs[k], 'aria-selected', String(k === t)); this.tabs[k].tabIndex = k === t ? 0 : -1; show(this.panes[k], k === t); }
    this.render();
  }

  render(): void {
    const c = this.ctx.state.culture;
    if (!c) { text(this.matInfo, 'Not measured yet.'); text(this.wordInfo, 'Not measured yet.'); text(this.treeInfo, 'Not measured yet.'); return; }
    if (this.tab === 'materials') this.materials(c.materials); else if (this.tab === 'words') this.lexicon(c.words); else this.practices(c.practices);
  }

  private materials(all: MaterialView[]): void {
    const made = all.filter((m) => m.origin === 'compound').length;
    const by = { known: (m: MaterialView) => m.knownBy, amount: existing, recent: (m: MaterialView) => m.firstMadeAt, depth: (m: MaterialView) => m.depth }[this.sort];
    const items = all.filter((m) => !this.filter || (m.origin === 'compound') === (this.filter === 'compound')).sort((a, b) => by(b) - by(a) || a.id - b.id);
    const ever = this.ctx.state.stats.last('materials');
    text(this.matInfo, `${count(all.length - made, 'natural material')}${made ? `, and ${int(made)} made by combining that still exist, are known or have a name${ever ? `, of ${int(ever)} materials there have ever been` : ''}` : (ever ?? 0) > all.length ? `. ${int(ever! - all.length)} more were made by combining, but none is left, known or named` : '. Nothing has been made by combining'}. Each outline is its twelve physical properties. Units are counted in hands, on the ground and in structures.${items.length > CAP ? ` Showing the first ${CAP}.` : ''}`);
    list(this.mats, items.slice(0, CAP), (m) => `${this.ctx.state.epoch}:${m.id}`, (m) => {
      const name = h('b'), meta = h('span', { class: 'meta' });
      const b = h('button', { on: { click: () => { this.openMat = this.openMat === m.id ? null : m.id; this.render(); if (this.openMat !== null) this.el.parentElement?.scrollTo(0, 0); } } }, glyph(m.props, 44), h('span', {}, name, meta));
      return { el: h('li', {}, b), update: (u) => {
        text(name, matName(u)); attr(b, 'aria-pressed', String(this.openMat === u.id));
        text(meta, `${u.origin === 'compound' ? `known by ${int(u.knownBy)}` : ORIGIN[u.origin] ?? u.origin}, ${existing(u) >= 0.05 ? `${amount(existing(u))} units` : u.origin === 'compound' ? 'none left' : 'none gathered'}`);
      } };
    });
    this.material(all);
  }

  private material(all: MaterialView[]): void {
    const m = this.openMat === null ? undefined : all.find((x) => x.id === this.openMat);
    show(this.detail, !!m);
    if (!m) { this.detailKey = ''; return; }
    const key = JSON.stringify([this.ctx.state.epoch, m.id, m.words, amount(m.inHands), amount(m.inPiles), amount(m.inStructures), m.knownBy]);
    if (key === this.detailKey) return;
    this.detailKey = key;
    const c = this.ctx.state.config, byId = new Map(all.map((x) => [x.id, x])), props = h('div', { class: 'meters tight' });
    meters(props, PROP_NAMES.map((name, i) => ({ name, value: m.props[i] ?? 0 })));
    const refocus = this.detail.contains(document.activeElement);
    this.detail.replaceChildren(
      h('header', {}, h('h3', {}, matName(m), h('small', {}, `${m.words[0] ? `M${m.id}, ` : ''}${ORIGIN[m.origin] ?? m.origin}`)), iconButton('close', 'Close material', () => { this.openMat = null; this.render(); })),
      h('div', { class: 'mat-print' }, glyph(m.props, 216, true), props),
      h('p', { class: 'line' }, m.firstMadeBy >= 0 ? 'First made by ' : 'Occurs in nature.', m.firstMadeBy >= 0 ? idLink(this.ctx, m.firstMadeBy) : null, m.firstMadeAt >= 0 ? `, ${when(m.firstMadeAt, c)}. ${int(m.knownBy)} living know how.` : null),
      h('p', { class: 'line' }, `${amount(m.inHands)} units held, ${amount(m.inPiles)} lying loose, ${amount(m.inStructures)} in structures.`),
      h('p', { class: 'line' }, m.words.length ? `Called ${m.words.map((w) => `\u201c${w.text}\u201d by ${w.users}`).join(', ')}.` : 'No shared word for it.'),
      ...(m.parents ? [sub('Ancestry', 'what it is made of, back to natural matter'), this.ancestry(m, byId)] : []));
    if (refocus) this.detail.querySelector('button')?.focus({ preventScroll: true });
  }

  private ancestry(m: MaterialView, byId: Map<number, MaterialView>): HTMLElement {
    let left = 40; // repeated ingredients can make the full tree exponential in depth
    const node = (id: number, depth: number): HTMLElement => {
      const x = byId.get(id);
      left--;
      const li = h('li', {}, x ? h('button', { class: 'plain', on: { click: () => { this.openMat = id; this.render(); } } }, glyph(x.props, 26), `${matName(x)}`, h('small', {}, ORIGIN[x.origin] ?? x.origin)) : `M${id}`);
      if (x?.parents) {
        if (depth < 6 && left > 0) li.append(h('span', { class: 'proc' }, PROCESS_NAMES[x.parents[2]] ?? 'combined'), h('ul', {}, node(x.parents[0], depth + 1), node(x.parents[1], depth + 1)));
        else li.append(h('small', { class: 'proc' }, 'further ancestry not drawn'));
      }
      return li;
    };
    return h('ul', { class: 'anc' }, node(m.id, 0));
  }

  private lexicon(all: WordView[]): void {
    const q = this.wordFilter;
    const items = all.filter((w) => !q || w.concept.toLowerCase().includes(q) || w.forms.some((f) => f.text.includes(q)));
    const contested = all.filter((w) => w.forms.length > 1).length;
    text(this.wordInfo, all.length ? `${all.length < WORDS_SENT ? `${count(all.length, 'concept')} with a form in use` : `The ${int(all.length)} concepts most widely named`}, ${int(contested)} with more than one form competing. Numbers are how many of the living use a form, bars its share among the forms for that concept.${items.length > CAP ? ` Showing the first ${CAP}.` : ''}` : 'No two individuals share a form for anything yet.');
    const users = (w: WordView): number => w.forms.reduce((a, f) => a + f.users, 0);
    list(this.words, items.slice().sort((a, b) => users(b) - users(a)).slice(0, CAP), (w) => w.concept, (w) => {
      const forms = h('div', { class: 'forms' });
      return { el: h('li', {}, h('span', { class: 'concept' }, w.concept), forms), update: (u) => {
        const total = Math.max(1, users(u));
        list(forms, u.forms.slice(0, 5).map((f) => ({ ...f, share: f.users / total })), (f) => f.text, (f) => {
          const n = h('span', { class: 'num' }), el = h('span', { class: 'form' }, h('b', {}, f.text), n);
          return { el, update: (g) => { text(n, int(g.users)); css(el, '--share', String(g.share)); } };
        });
      } };
    });
  }

  private practices(all: PracticeView[]): void {
    const byId = new Map(all.map((p) => [p.id, p])), kids = new Map<number, PracticeView[]>();
    for (const p of all) { const k = byId.has(p.parent) ? p.parent : -1; kids.set(k, [...(kids.get(k) ?? []), p]); }
    const flat: { p: PracticeView; depth: number }[] = [], seen = new Set<number>();
    const walk = (id: number, depth: number): void => { for (const p of (kids.get(id) ?? []).sort((a, b) => b.holders - a.holders)) if (!seen.has(p.id)) { seen.add(p.id); flat.push({ p, depth }); walk(p.id, depth + 1); } };
    walk(-1, 0);
    text(this.treeInfo, all.length ? `${count(this.ctx.state.stats.last('practices') ?? all.filter((p) => p.holders > 0).length, 'practice')} held by the living: learned sequences of acts that are repeated as one. Indented beneath the practice each was altered from, whether or not anyone still holds that one.${flat.length > CAP ? ` Showing the first ${CAP}.` : ''}` : 'No sequence of acts has been learned as a practice yet.');
    const mark = this.markPractice;
    let cut = flat.slice(0, CAP);
    if (mark !== null && !cut.some((x) => x.p.id === mark)) cut = [...cut, ...flat.filter((x) => x.p.id === mark)];
    list(this.tree, cut, (x) => `${this.ctx.state.epoch}:${x.p.id}`, ({ p }) => {
      const meta = h('span', { class: 'meta' }), who = p.inventor >= 0 ? idLink(this.ctx, p.inventor) : null;
      const el = h('li', {}, h('span', { class: 'steps' }, ...p.steps.map((st, i) => h('span', {}, i ? h('i') : null, st))), h('span', { class: 'meta' }, meta, who));
      return { el, update: (u) => {
        css(el, '--depth', String(Math.min(6, u.depth))); el.classList.toggle('marked', u.p.id === this.markPractice);
        text(meta, `${count(u.p.holders, 'holder')}, used ${times(u.p.uses)}, mean worth ${signed(u.p.meanValue)}. ${When(u.p.born, this.ctx.state.config)}${u.p.inventor >= 0 ? ', begun by ' : ''}`);
      } };
    });
  }
}
