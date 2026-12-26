import type { CellInspectMsg } from '../../host/protocol.ts';
import { h, iconButton, show, text } from '../dom.ts';
import { capital, count, num, pct } from '../format.ts';
import { idLink, idSlot, meters, MoreList, pairs, sub } from '../parts.ts';
import type { Ctx } from '../state.ts';

type Item = NonNullable<CellInspectMsg['data']>['pile'][number];

export class Place {
  readonly el: HTMLElement;
  private ctx: Ctx;
  private title = h('h2'); private lede = h('p', { class: 'lede' });
  private ground = h('div', { class: 'meters' }); private facts = h('dl', { class: 'pairs' });
  private scroller = h('div', { class: 'scroll pad-top' });
  private groups: { key: 'flora' | 'minerals' | 'pile' | 'structure'; list: MoreList<Item>; head: HTMLElement }[] = [];
  private maker; private makerLine: HTMLElement; private author; private mark = h('b', { class: 'num' }); private markLine: HTMLElement;
  private who: MoreList<number>;

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    const row = (i: Item) => { const q = h('span', { class: 'num' }), b = h('button', { class: 'plain', on: { click: () => ctx.openBook('culture', { material: i.mat }) } }); return { el: h('li', { class: 'pair-row' }, b, q), update: (u: Item) => { text(b, u.label); text(q, num(u.qty, 1)); } }; };
    const defs: [typeof this.groups[number]['key'], string, string][] = [['flora', 'Growing here', 'Nothing grows here.'], ['minerals', 'In the ground', 'No deposits.'], ['pile', 'Lying loose', 'Nothing left here.'], ['structure', 'Fixed together', 'Nothing has been fixed here.']];
    for (const [key, name, empty] of defs) this.groups.push({ key, head: sub(name), list: new MoreList<Item>({ first: 10, noun: 'material', empty, key: (i) => i.mat, create: row }) });
    this.maker = idSlot(ctx); this.author = idSlot(ctx);
    this.makerLine = h('p', { class: 'line' }, 'Begun by ', this.maker.el);
    this.markLine = h('p', { class: 'line' }, 'Marked ', this.mark, ' by ', this.author.el);
    this.who = new MoreList({ first: 40, noun: 'individual', empty: 'No one is here.', key: (i) => i, create: (i) => ({ el: h('li', {}, idLink(ctx, i)) }) }, 'ids');
    this.scroller.append(h('section', { class: 'sec' }, this.facts, this.ground, sub('Here now'), this.who.el, this.markLine, ...this.groups.flatMap((g) => (g.key === 'structure' ? [g.head, g.list.el, this.makerLine] : [g.head, g.list.el]))));
    this.el = h('div', { class: 'insp' }, h('header', { class: 'insp-head' }, h('div', { class: 'insp-title' }, this.title, h('div', { class: 'insp-tools' },
      h('button', { class: 'btn', on: { click: () => { const p = ctx.state.place; if (p) ctx.focus({ cell: p.cell }); } } }, 'Go to'), iconButton('close', 'Close (Esc)', () => ctx.select(null)))), this.lede), this.scroller);
  }

  render(): void {
    const p = this.ctx.state.place;
    if (!p) return;
    const size = this.ctx.state.config.size, d = p.data;
    text(this.title, `Place ${p.cell % size}, ${Math.floor(p.cell / size)}`);
    show(this.scroller, !!d);
    if (!d) { text(this.lede, 'Reading the ground.'); return; }
    text(this.lede, `${capital(d.terrain)}. ${count(d.occupants.length, 'individual')} here.`);
    pairs(this.facts, [
      { k: 'Air', v: `${num(d.temperature, 1)} °C` }, { k: 'Felt by a body', v: `${num(d.felt, 1)} °C` },
      { k: 'Small animals', v: num(d.prey, 1) }, { k: 'Large carnivores', v: num(d.predators) },
    ]);
    meters(this.ground, [{ name: 'fertility', value: d.fertility, tail: pct(d.fertility) }, { name: 'moisture', value: d.moisture, tail: pct(d.moisture) }]);
    this.who.set(d.occupants);
    for (const g of this.groups) g.list.set(d[g.key].filter((i) => i.qty > 0).sort((a, b) => b.qty - a.qty));
    show(this.makerLine, d.structure.length > 0); this.maker.set(d.maker, 'someone unknown');
    show(this.markLine, !!d.mark);
    if (d.mark) { text(this.mark, d.mark.text); this.author.set(d.mark.author, 'someone unknown'); }
  }
}
