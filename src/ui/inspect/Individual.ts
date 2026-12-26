import type { EntityView } from '../../host/protocol.ts';
import { attr, button, css, h, iconButton, list, s, show, text } from '../dom.ts';
import { auto, capital, count, int, num, pct, signed, span, times, When, when, whenShort } from '../format.ts';
import { diverging, felt, idLink, idSlot, meters, MoreList, pairs, rich, scrollSpy, section, sub } from '../parts.ts';
import type { Ctx } from '../state.ts';

type Decision = EntityView['decisions'][number];
type Memory = EntityView['memories'][number];
type Rel = EntityView['relations'][number];

/** Genome parameters in words; the engine's own names are kept where they are already plain. */
const TRAIT: Record<string, string> = { lifespan: 'lifespan, years', comfort: 'comfortable at, °C', learnRate: 'learning rate', temperature: 'looseness of choice', discount: 'foresight', retention: 'memory retention', fidelity: 'retelling fidelity', talk: 'talkativeness', sight: 'sight, cells' };

/** Everything one individual is, knows and has done, read straight from its state. */
export class Individual {
  readonly el: HTMLElement;
  private ctx: Ctx;
  private title = h('h2'); private born = h('p', { class: 'lede' }); private swatch = h('i', { class: 'mark-swatch', title: 'Body marking: the only cue to relatedness that others can see' });
  private followBtn: HTMLButtonElement;
  private wait = h('p', { class: 'none pad' }); private scroller = h('div', { class: 'scroll', tabindex: -1 });

  private act = h('p', { class: 'act' }); private goal = h('p', { class: 'goal' }); private goalMeters = h('div', { class: 'meters' });
  private decHead = h('span'); private decGoal = h('p', { class: 'note' }); private decBars = h('div', { class: 'choices' });
  private decPrev: HTMLButtonElement; private decNext: HTMLButtonElement; private decLatest: HTMLButtonElement;
  /** Tick of a past decision being read; null keeps to the latest. */
  private decAt: number | null = null;
  private decisions: Decision[] = []; private cfg;

  private body = h('div', { class: 'meters' });
  private mems: { layer: Memory['layer']; n: HTMLElement; list: MoreList<Memory> }[];
  private places: MoreList<EntityView['places'][number]>;
  private net = h('div', { class: 'ego' }); private netKey = ''; private rels: MoreList<Rel>;
  private inv: MoreList<EntityView['inventory'][number]>;
  private recipes: MoreList<EntityView['recipes'][number]>; private practices: MoreList<EntityView['practices'][number]>; private words: MoreList<EntityView['lexicon'][number]>;
  private cares = h('div', { class: 'meters' }); private traits = h('dl', { class: 'pairs' });
  private acts = h('div', { class: 'meters' }); private drift = h('div', { class: 'meters' });
  private goals: MoreList<EntityView['goalLog'][number]>;
  private parentA; private parentB; private kids: MoreList<number>; private lifeFacts = h('dl', { class: 'pairs' });
  private mind: HTMLElement[]; private gone = h('p', { class: 'note pad' }, 'What it knew, remembered and felt about others ended with it. Its body, nature and descent were recorded at death.');
  private counts: Record<string, (n: number | null) => void> = {};
  private shown = -1; private feltMost = 1;

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    const cfg = (): typeof ctx.state.config => ctx.state.config;
    this.cfg = cfg;
    this.followBtn = h('button', { class: 'btn', on: { click: () => ctx.setFollow(!ctx.state.follow) } }, 'Follow');
    const now = section('now', 'Now'), choice = section('choice', 'Choice', 'Its most probable options at one moment, and the one it took.');
    const state = section('body', 'Body'), memory = section('memory', 'Memory', 'Beside each: how it felt against its strongest feeling, blue good and ember bad, and in violet how strong the trace still is.'), rel = section('relations', 'Relations');
    const know = section('knows', 'Knows'), cares = section('nature', 'Nature'), life = section('life', 'Life');

    now.body.append(this.act, this.goal, this.goalMeters);

    this.decPrev = iconButton('prev', 'Earlier decision', () => this.stepDecision(-1));
    this.decNext = iconButton('next', 'Later decision', () => this.stepDecision(1));
    this.decLatest = button('Latest', () => { this.decAt = null; this.drawDecision(); }, 'link');
    choice.body.append(h('div', { class: 'dec-head' }, this.decPrev, this.decHead, this.decNext, this.decLatest), this.decGoal, this.decBars);

    this.inv = new MoreList({ first: 8, noun: 'holding', empty: 'Holds nothing.', key: (i) => i.mat, create: (i) => {
      const q = h('span', { class: 'num' }), b = h('button', { class: 'plain', on: { click: () => ctx.openBook('culture', { material: i.mat }) } });
      return { el: h('li', { class: 'pair-row' }, b, q), update: (u) => { text(b, u.label); text(q, num(u.qty, 1)); } };
    } });
    state.body.append(this.body, sub('Holdings'), this.inv.el);

    const memRow = (_: Memory) => {
      const f = felt(), t = h('span', { class: 'mem-text' }), meta = h('span', { class: 'meta' }), fill = h('i'), st = h('span', { class: 'strength' }, fill);
      return {
        el: h('li', { class: 'mem' }, h('div', {}, f.el, st), h('div', {}, t, meta)),
        update: (u: Memory) => {
          f.set(u.value, this.feltMost); rich(ctx, t, u.text, true); css(fill, 'width', `${Math.min(1, Math.max(0, u.strength)) * 100}%`);
          st.title = `Strength ${num(u.strength)}`;
          text(meta, [whenShort(u.tick, cfg()), u.hops ? `heard at ${count(u.hops, 'remove')}` : 'lived it', u.distortions ? `altered ${times(u.distortions)}` : ''].filter(Boolean).join(', '));
        },
      };
    };
    const layers: [Memory['layer'], string, string][] = [
      ['recent', 'Recent', 'short-term, fades quickly'], ['long', 'Consolidated', 'strong enough to have lasted'], ['story', 'Stories', 'heard from others, altered in the telling'],
    ];
    this.mems = layers.map(([layer, name, note]) => {
      const n = h('span', { class: 'num' }), head = sub(name, note);
      head.insertBefore(n, head.lastChild);
      const l = new MoreList<Memory>({ first: 5, max: 120, noun: 'memory', empty: layer === 'story' ? 'Has not been told anything that stayed.' : 'None.', key: (m) => `${m.tick}|${m.text}|${m.hops}`, create: memRow });
      l.el.querySelector('.link')?.classList.add('mem-more');
      memory.body.append(head, l.el);
      return { layer, n, list: l };
    });
    this.places = new MoreList({ first: 4, max: 80, noun: 'place', empty: 'Remembers no particular place.', key: (p) => `${p.cell}|${p.text}`, create: (p) => {
      const f = felt(), meta = h('span', { class: 'meta' });
      return { el: h('li', { class: 'mem' }, f.el, h('div', {}, h('button', { class: 'plain', on: { click: () => ctx.select({ kind: 'cell', cell: p.cell }, true) } }, p.text), meta)),
        update: (u) => { f.set(u.value, this.feltMost); rich(ctx, meta, `${pct(u.confidence)} sure, ${u.heardFrom >= 0 ? `heard from #${u.heardFrom}` : 'seen for itself'}`); } };
    } });
    memory.body.append(sub('Places'), this.places.el);

    this.rels = new MoreList({ first: 8, max: 200, noun: 'relation', empty: 'Knows no one.', key: (r) => r.id, create: (r) => {
      const f = felt(), meta = h('span', { class: 'meta' }), link = idLink(ctx, r.id);
      const gone = h('small', {}, ' dead');
      return { el: h('li', { class: 'mem' }, f.el, h('div', {}, link, gone, meta)), update: (u) => {
        f.set(u.valence); show(gone, !u.alive);
        text(meta, [u.kin > 0.01 ? `${pct(u.kin)} kin` : '', `${pct(u.familiarity)} familiar`, `trust ${num(u.trust)}`, Math.abs(u.balance) >= 0.05 ? (u.balance > 0 ? `gave ${num(u.balance, 1)} more than it got` : `got ${num(-u.balance, 1)} more than it gave`) : '', u.heeded ? `heeded ${int(u.heeded)}` : '', u.harmed ? `harmed ${int(u.harmed)}` : ''].filter(Boolean).join(', '));
      } };
    } });
    rel.body.append(this.net, this.rels.el);

    const steps = (st: string[]): string => st.join(', then ');
    this.recipes = new MoreList({ first: 6, noun: 'recipe', empty: 'Has made nothing worth repeating.', key: (r) => r.text, create: (r) => {
      const meta = h('span', { class: 'meta' });
      return { el: h('li', {}, h('span', {}, r.text), meta), update: (u) => rich(ctx, meta, `worth ${signed(u.value)}, used ${times(u.uses)}, ${u.from >= 0 ? `learned from #${u.from}` : 'worked out alone'}`) };
    } });
    this.practices = new MoreList({ first: 6, noun: 'practice', empty: 'No sequence of acts has become a habit.', key: (p) => p.id, create: (p) => {
      const meta = h('span', { class: 'meta' });
      return { el: h('li', {}, h('button', { class: 'plain', on: { click: () => ctx.openBook('culture', { practice: p.id }) } }, capital(steps(p.steps))), meta), update: (u) => rich(ctx, meta, `worth ${signed(u.value)}, used ${times(u.uses)}, ${u.from >= 0 ? `copied from #${u.from}` : 'its own'}`) };
    } });
    this.words = new MoreList({ first: 10, max: 300, noun: 'word', empty: 'Uses no signals yet.', key: (w) => `${w.concept}|${w.form}`, create: (w) => {
      const m = h('i');
      return { el: h('li', { class: 'lex' }, h('b', { class: 'num' }, w.form), h('span', {}, w.concept), h('span', { class: 'm-track' }, m)), update: (u) => css(m, 'width', `${Math.min(1, Math.max(0, u.weight)) * 100}%`) };
    } });
    know.body.append(sub('Recipes'), this.recipes.el, sub('Practices'), this.practices.el, sub('Words', 'bar is strength of association'), this.words.el);

    cares.body.append(sub('What it was born caring about', 'zero is indifference'), this.cares, sub('Physique'), this.traits,
      sub('What it does', 'share of acts, with proficiency'), this.acts, sub('Drift', 'how far learning has moved it from its inherited dispositions'), this.drift);

    const goalText = (t: string): HTMLElement => { const el = h('span'); rich(ctx, el, t, true); return el; };
    this.goals = new MoreList({ first: 6, max: 120, noun: 'goal', empty: 'No goal has ended yet.', key: (g) => `${g.from}|${g.to}|${g.text}`, create: (g) => ({
      el: h('li', { class: 'mem' }, h('span', { class: `outcome ${g.outcome === 'met' ? 'met' : ''}` }, g.outcome),
        h('div', {}, goalText(g.text), h('span', { class: 'meta' }, `${whenShort(g.from, cfg())}, for ${span(g.to - g.from, cfg())}, felt ${signed(g.reward)}`))),
    }) });
    this.parentA = idSlot(ctx); this.parentB = idSlot(ctx);
    this.kids = new MoreList({ first: 24, noun: 'child', empty: 'No children.', key: (k) => k, create: (k) => ({ el: h('li', {}, idLink(ctx, k)) }) }, 'ids');
    life.body.append(this.lifeFacts, sub('Descent'), h('p', { class: 'line' }, 'Born to ', this.parentA.el, ' and ', this.parentB.el), sub('Children'), this.kids.el, sub('Goals so far'), this.goals.el);

    const secs = [now, choice, state, memory, rel, know, cares, life];
    for (const x of secs) this.counts[x.id] = x.count;
    const spy = scrollSpy(this.scroller, secs);
    // Parts that exist only while someone lives, with their links.
    this.mind = [...[now, choice, memory, rel, know].flatMap((x) => [x.el, spy.children[secs.indexOf(x)] as HTMLElement]), ...state.body.querySelectorAll<HTMLElement>('.sub, .sub + div'), ...life.body.querySelectorAll<HTMLElement>('.sub:last-of-type, .sub:last-of-type + div')];
    this.scroller.append(spy, this.gone, ...secs.map((x) => x.el));
    this.el = h('div', { class: 'insp' },
      h('header', { class: 'insp-head' },
        h('div', { class: 'insp-title' }, this.swatch, this.title, h('div', { class: 'insp-tools' }, this.followBtn, iconButton('close', 'Close (Esc)', () => ctx.select(null)))),
        this.born),
      this.wait, this.scroller);
  }

  render(): void {
    const { state } = this.ctx, e = state.entity;
    if (!e) return;
    if (this.shown !== e.id) { this.shown = e.id; this.decAt = null; this.scroller.scrollTop = 0; }
    text(this.title, `Individual ${e.id}`);
    attr(this.followBtn, 'aria-pressed', String(state.follow)); text(this.followBtn, state.follow ? 'Following' : 'Follow');
    const d = e.data && e.data.id === e.id ? e.data : null;
    show(this.scroller, !!d); show(this.wait, !d); show(this.swatch, !!d);
    this.followBtn.disabled = !d?.alive;
    if (!d) { text(this.born, ''); text(this.wait, e.answered ? `No record of individual ${e.id} is held. It may never have existed, or its record has been let go.` : 'Reading its state.'); return; }
    const c = state.config;

    const comm = d.community >= 0 ? state.graph?.communities.find((x) => x.id === d.community) : undefined;
    const base = d.alive
      ? `Alive, ${num(d.ageYears, 1)} years old, generation ${d.generation}.`
      : `Died ${when(d.diedTick, c)}, aged ${num(d.ageYears, 1)}${d.cause ? `, of ${d.cause}` : ''}. Generation ${d.generation}.`;
    const wanted = `${base}|${comm?.id ?? ''}`;
    if (this.born.dataset.k !== wanted) {
      this.born.dataset.k = wanted;
      const said = h('span'); rich(this.ctx, said, base);
      this.born.replaceChildren(said, ...(comm ? [' Moves with ', h('span', { class: 'keep' }, h('button', { class: 'link', on: { click: () => this.ctx.select({ kind: 'community', id: comm.id }, true) } }, `community ${comm.id}`), '.')] : d.alive ? [' Belongs to no measured community.'] : []));
    }
    this.el.classList.toggle('dead', !d.alive);
    for (const x of this.mind) show(x, d.alive);
    show(this.gone, !d.alive);
    const trait = (n: string): number | undefined => d.traits.find((t) => t.name === n)?.value;
    const rgb = this.marking(d.id) ?? [trait('r'), trait('g'), trait('b')].map((v) => (v === undefined ? NaN : v * 255));
    if (rgb.every(Number.isFinite)) css(this.swatch, 'background', `rgb(${rgb.map(Math.round).join(' ')})`); else show(this.swatch, false);

    rich(this.ctx, this.act, d.alive ? d.doing.text || d.doing.act : 'No longer acting.', true);
    rich(this.ctx, this.goal, d.goal ? `Goal: ${d.goal.text}, held for ${span(state.tick - d.goal.sinceTick, c)}${d.goal.from >= 0 ? `, taken up from #${d.goal.from}` : ''}.` : d.alive ? 'Holds no goal at the moment.' : '');
    meters(this.goalMeters, d.goal ? [{ name: 'urgency', value: d.goal.urgency }, ...(d.goal.progress >= 0 ? [{ name: 'progress', value: d.goal.progress }] : [])] : []);

    this.decisions = d.decisions.slice().sort((a, b) => a.tick - b.tick);
    this.drawDecision();
    meters(this.body, d.bodily);
    this.inv.set(d.inventory);

    this.feltMost = Math.max(0.01, ...d.memories.map((m) => Math.abs(m.value)), ...d.places.map((p) => Math.abs(p.value)));
    let total = 0;
    for (const m of this.mems) {
      const items = d.memories.filter((x) => x.layer === m.layer).sort((a, b) => (m.layer === 'recent' ? b.tick - a.tick : b.strength - a.strength));
      total += items.length; text(m.n, int(items.length)); m.list.set(items);
    }
    this.counts.memory(total);
    this.places.set(d.places.slice().sort((a, b) => b.confidence - a.confidence));
    const rel = d.relations.slice().sort((a, b) => b.familiarity - a.familiarity);
    this.counts.relations(rel.length);
    this.rels.set(rel); this.drawNet(d.id, rel);
    this.recipes.set(d.recipes.slice().sort((a, b) => b.uses - a.uses)); this.practices.set(d.practices.slice().sort((a, b) => b.uses - a.uses));
    this.words.set(d.lexicon.slice().sort((a, b) => b.weight - a.weight));

    diverging(this.cares, d.cares, Math.max(1, ...d.cares.map((x) => Math.abs(x.value))));
    pairs(this.traits, d.traits.filter((t) => !['r', 'g', 'b'].includes(t.name)).map((t) => ({ k: TRAIT[t.name] ?? t.name, v: auto(t.value) })));
    const top = Math.max(0.01, ...d.acts.map((a) => a.share));
    meters(this.acts, d.acts.filter((a) => a.share > 0).sort((a, b) => b.share - a.share).map((a) => ({ name: a.name, value: a.share / top, tail: d.alive ? `${pct(a.share)} / ${num(a.skill)}` : pct(a.share) })));
    const far = Math.max(1e-6, ...d.drift.map((x) => Math.abs(x.value)));
    show(this.drift, d.drift.length > 0); show(this.drift.previousElementSibling as HTMLElement, d.drift.length > 0);
    meters(this.drift, d.drift.slice().sort((a, b) => b.value - a.value).map((x) => ({ name: x.name, value: Math.abs(x.value) / far, tail: num(x.value) })), 'var(--violet)');

    pairs(this.lifeFacts, [
      { k: 'Born', v: When(d.bornTick, c) },
      ...(d.alive ? [{ k: 'Potential lifespan', v: `${num(d.lifespanYears, 1)} years` }] : [{ k: 'Died', v: When(d.diedTick, c) }, { k: 'Cause', v: capital(d.cause ?? 'unknown') }]),
      { k: 'Children', v: int(d.children.length) },
    ]);
    this.parentA.set(d.parents[0], 'no one (founder)'); this.parentB.set(d.parents[1], d.parents[0] < 0 ? 'no one (founder)' : 'unknown');
    this.kids.set(d.children);
    this.goals.set(d.goalLog.slice().sort((a, b) => b.to - a.to));
  }

  private marking(id: number): number[] | null {
    const f = this.ctx.state.frame;
    const i = f ? f.ids.subarray(0, f.n).indexOf(id) : -1;
    return f && i >= 0 ? [f.attrs[i * 8 + 4], f.attrs[i * 8 + 5], f.attrs[i * 8 + 6]] : null;
  }

  private at(): number {
    if (this.decAt === null) return this.decisions.length - 1;
    const i = this.decisions.findIndex((d) => d.tick === this.decAt);
    return i < 0 ? 0 : i; // the one being read has dropped out of its record; the oldest kept is nearest
  }
  private stepDecision(d: number): void {
    const i = Math.min(this.decisions.length - 1, Math.max(0, this.at() + d));
    this.decAt = i === this.decisions.length - 1 && d > 0 ? null : this.decisions[i]?.tick ?? null;
    this.drawDecision();
  }
  private drawDecision(): void {
    const n = this.decisions.length, i = this.at(), d = this.decisions[i], c = this.cfg();
    this.decPrev.disabled = i <= 0; this.decNext.disabled = i >= n - 1; show(this.decLatest, this.decAt !== null);
    if (!d) { text(this.decHead, 'No decision recorded yet.'); rich(this.ctx, this.decGoal, ''); list(this.decBars, [], () => 0, () => ({ el: h('i') })); return; }
    text(this.decHead, `${When(d.tick, c)}, tick ${int(d.tick)}`);
    rich(this.ctx, this.decGoal, `${d.goal ? `While its goal was: ${d.goal}. ` : 'With no goal. '}${d.explored ? 'It did not take its most probable option. ' : ''}What followed felt ${signed(d.reward)}.`);
    // Only the leading options are kept with a decision; what was left over is stated, not hidden.
    const rest = 1 - d.options.reduce((x, o) => x + o.p, 0);
    const shown = d.options.slice().sort((a, b) => b.p - a.p);
    if (rest > 0.001) shown.push({ text: 'every other option together', q: NaN, p: rest, chosen: false });
    list(this.decBars, shown, (_, j) => j, () => {
      const bar = h('i'), p = h('span', { class: 'num' }), t = h('span', { class: 'ch-text' }), q = h('small');
      const el = h('div', { class: 'choice' }, h('div', { class: 'ch-line' }, t, q, p), h('span', { class: 'm-track' }, bar));
      return { el, update: (o) => {
        rich(this.ctx, t, o.text, true); text(p, pct(o.p)); text(q, o.chosen ? 'chosen' : ''); css(bar, 'width', `${(o.p * 100).toFixed(1)}%`);
        el.classList.toggle('chosen', o.chosen); el.classList.toggle('rest', Number.isNaN(o.q)); el.title = Number.isNaN(o.q) ? '' : `Expected value ${signed(o.q)}`;
      } };
    });
  }

  /** Nearer is more familiar. Line colour is how it feels about them; a ring marks kin. */
  private drawNet(self: number, rel: Rel[]): void {
    const near = rel.slice(0, 18);
    const key = `${self}|${near.map((r) => `${r.id}:${r.valence.toFixed(1)}:${r.familiarity.toFixed(1)}:${r.alive}`).join()}`;
    show(this.net, near.length > 1);
    if (key === this.netKey) return;
    this.netKey = key;
    const W = 360, H = 212, cx = W / 2, cy = H / 2;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `The ${near.length} individuals it knows best. The list below gives the same facts.` });
    const lines = s('g'), nodes = s('g');
    // Fixed bearing per id, so people do not jump about as feelings shift; crowding is spread by rank.
    const order = near.slice().sort((a, b) => a.id - b.id);
    order.forEach((r, i) => {
      const a = (i / order.length) * Math.PI * 2 - Math.PI / 2, k = 0.42 + 0.58 * (1 - Math.min(1, r.familiarity));
      const x = cx + Math.cos(a) * k * (W / 2 - 34), y = cy + Math.sin(a) * k * (H / 2 - 18);
      const ink = r.valence < -0.05 ? 'var(--ember)' : r.valence > 0.05 ? 'var(--blue)' : 'var(--faint)';
      lines.append(s('line', { x1: cx, y1: cy, x2: x.toFixed(1), y2: y.toFixed(1), stroke: ink, 'stroke-width': (0.6 + 2 * Math.abs(r.valence)).toFixed(2), 'stroke-dasharray': r.valence < -0.05 ? '4 3' : 'none', opacity: 0.75 }));
      const g = s('g', { class: `node${r.alive ? '' : ' gone'}`, transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` });
      if (r.kin > 0.01) g.append(s('circle', { r: 7, class: 'kin' }));
      g.append(s('circle', { r: 4 }), s('circle', { r: 13, fill: 'transparent' }));
      const c = Math.cos(a), t = s('text', { x: (c * 11).toFixed(1), y: (Math.sin(a) * 12 + 3).toFixed(1), 'text-anchor': c > 0.35 ? 'start' : c < -0.35 ? 'end' : 'middle' }); t.textContent = String(r.id);
      g.append(t); g.addEventListener('click', () => this.ctx.select({ kind: 'entity', id: r.id }, true));
      nodes.append(g);
    });
    nodes.append(s('circle', { cx, cy, r: 6, class: 'self' }));
    svg.append(lines, nodes);
    this.net.replaceChildren(svg, h('p', { class: 'note' }, 'Nearer is more familiar. Blue is warmth, dashed ember is resentment, a ring marks kin, hollow is dead.'));
  }
}
