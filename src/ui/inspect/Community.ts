import { sparkline } from '../charts.ts';
import { h, iconButton, list, show, text } from '../dom.ts';
import { capital, count, int, num, pct, signed, span, times, when, When } from '../format.ts';
import { idLink, meters, MoreList, none, pairs, scrollSpy, section, sub } from '../parts.ts';
import type { PracticeView, WordView } from '../../host/protocol.ts';
import type { Ctx } from '../state.ts';

export class Community {
  readonly el: HTMLElement;
  private ctx: Ctx;
  private title = h('h2'); private lede = h('p', { class: 'lede' }); private wait = h('p', { class: 'none pad' });
  private scroller = h('div', { class: 'scroll' });
  private facts = h('dl', { class: 'pairs' }); private hist = h('div'); private histKey = ''; private histNote = h('p', { class: 'note' });
  private infl = h('div', { class: 'meters' }); private inflNote = h('p', { class: 'note' }); private exch = h('dl', { class: 'pairs' });
  private members: MoreList<number>; private words: MoreList<WordView>; private practices: MoreList<PracticeView>;
  private memberCount: (n: number | null) => void;

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    const about = section('measured', 'Measured', 'A community is found by the observer from who keeps company with whom. Its members are not told of it.');
    const sway = section('influence', 'Influence'), who = section('members', 'Members'), share = section('shared', 'Shared culture');
    about.body.append(this.hist, this.histNote, this.facts, sub('Passing between members', 'in the observer’s recent window'), this.exch);
    sway.body.append(this.inflNote, this.infl);
    this.members = new MoreList({ first: 48, max: 1000, noun: 'member', empty: 'No living members.', key: (m) => m, create: (m) => ({ el: h('li', {}, idLink(ctx, m)) }) }, 'ids');
    who.body.append(this.members.el); this.memberCount = who.count;
    this.words = new MoreList({ first: 8, noun: 'concept', empty: 'No shared words measured.', key: (w) => w.concept, create: (w) => {
      const f = h('span', { class: 'meta' });
      return { el: h('li', { class: 'pair-row' }, h('span', {}, w.concept), f), update: (u) => text(f, u.forms.slice(0, 3).map((x) => `${x.text} ${x.users}`).join(', ')) };
    } });
    this.practices = new MoreList({ first: 6, noun: 'practice', empty: 'No practice is held by more than one member.', key: (p) => p.id, create: (p) => {
      const m = h('span', { class: 'meta' });
      return { el: h('li', {}, h('button', { class: 'plain', on: { click: () => ctx.openBook('culture', { practice: p.id }) } }, capital(p.steps.join(', then '))), m), update: (u) => text(m, `${count(u.holders, 'holder')}, used ${times(u.uses)}`) };
    } });
    share.body.append(sub('Words', 'most used forms, with number of users'), this.words.el, sub('Practices'), this.practices.el);
    const secs = [about, sway, who, share];
    this.scroller.append(scrollSpy(this.scroller, secs), ...secs.map((x) => x.el));
    this.el = h('div', { class: 'insp' },
      h('header', { class: 'insp-head' }, h('div', { class: 'insp-title' }, this.title, h('div', { class: 'insp-tools' },
        h('button', { class: 'btn', on: { click: () => { const i = this.index(); if (i >= 0) ctx.focus({ community: i }); } } }, 'Go to'),
        iconButton('close', 'Close (Esc)', () => ctx.select(null)))), this.lede),
      this.wait, this.scroller);
  }
  private index(): number { const s = this.ctx.state; return s.graph?.communities.findIndex((c) => c.id === s.community?.id) ?? -1; }

  render(): void {
    const { state } = this.ctx, q = state.community;
    if (!q) return;
    const d = q.data, c = state.config, live = this.index() >= 0;
    text(this.title, `Community ${q.id}`);
    show(this.wait, !d); show(this.scroller, !!d);
    if (!d) { text(this.lede, ''); text(this.wait, q.answered ? 'This community is no longer distinguishable: its members have dispersed, merged or died.' : 'Measuring.'); return; }
    text(this.lede, `${count(d.size, 'member')}. First distinguished ${when(d.founded, c)}, ${span(state.tick - d.founded, c)} ago.${live || !q.answered ? '' : ' No longer distinguishable; these are its last measurements.'}`);
    const h0 = d.history, key = `${state.epoch}|${q.id}|${h0.length}|${h0[h0.length - 1]?.tick ?? 0}`;
    if (key !== this.histKey) {
      this.histKey = key;
      this.hist.replaceChildren(...(h0.length > 1 ? [sparkline(h0, 360, 56)] : []));
      text(this.histNote, h0.length > 1 ? `Size from ${When(h0[0].tick, c).toLowerCase()} to now, between ${Math.min(...h0.map((x) => x.size))} and ${Math.max(...h0.map((x) => x.size))}.` : 'Too new to show its size through time.');
    }
    pairs(this.facts, [
      { k: 'Feeling within', v: signed(d.cohesion) }, { k: 'Feeling toward outsiders', v: signed(d.hostilityOut) },
      { k: 'Relatedness', v: pct(d.kinship) }, { k: 'Agreement on words', v: pct(d.dialect) },
      { k: 'Practices most adults hold', v: int(d.sharedPractices) }, { k: 'Inequality of holdings (Gini)', v: num(d.holdings) },
    ]);
    pairs(this.exch, [{ k: 'Gifts', v: int(d.exchange.gifts) }, { k: 'Swaps', v: int(d.exchange.swaps) }, { k: 'Seizures', v: int(d.exchange.seizures) }]);
    text(this.inflNote, d.influence.length ? `Whose signals others acted on. Concentration ${num(d.concentration)} Gini, where 0 is even and 1 is a single voice.` : '');
    if (d.influence.length) {
      meters(this.infl, d.influence.map((x) => ({ name: String(x.id), value: x.share, tail: pct(x.share) })));
      for (const m of this.infl.querySelectorAll<HTMLElement>('.m-name')) if (!m.firstElementChild) m.replaceChildren(idLink(this.ctx, Number(m.textContent)));
    } else { list(this.infl, [0], () => 'none', () => ({ el: none('No one\u2019s signals have been acted on.') })); }
    this.memberCount(d.members.length); this.members.set(d.members); this.words.set(d.words); this.practices.set(d.practices);
  }
}
