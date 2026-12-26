import type { Intervention } from '../../engine/types.ts';
import { button, h, list, show, text, uid } from '../dom.ts';
import { num, signed, whenShort } from '../format.ts';
import type { Ctx } from '../state.ts';

/** The one place where the observer stops being one. Kept apart, and every act takes a second, explicit step. */
export class Intervene {
  readonly el: HTMLElement;
  private ctx: Ctx;
  private confirm = h('div', { class: 'confirm', role: 'alertdialog', hidden: true, attrs: { 'aria-label': 'Confirm intervention' } });
  private species: HTMLSelectElement; private placeNote = h('span', { class: 'why' }); private burn: HTMLButtonElement;
  private past = h('ul', { class: 'past' }); private pastNone = h('p', { class: 'none' }, 'None. As far as this record goes, nothing in this world was caused by an observer.');

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    const slider = (label: string, min: number, max: number, step: number, value: number, say: (v: number) => string): { el: HTMLElement; get: () => number } => {
      const id = uid('i'), out = h('output', { class: 'num', for: id }), input = h('input', { id, type: 'range', attrs: { min, max, step } });
      input.value = String(value);
      const upd = (): void => { const t = say(Number(input.value)); text(out, t); input.setAttribute('aria-valuetext', t); input.style.setProperty('--at', `${((Number(input.value) - min) / (max - min)) * 100}%`); };
      input.addEventListener('input', upd); upd();
      return { el: h('div', { class: 'field' }, h('div', { class: 'field-top' }, h('label', { for: id }, label), out), input), get: () => Number(input.value) };
    };
    const block = (title: string, why: string, ...c: Node[]): HTMLElement => h('section', { class: 'sec' }, h('h3', {}, title), h('p', { class: 'note' }, why), ...c);
    const temp = slider('Shift', -15, 15, 0.5, 0, (v) => `${signed(v, 1)} °C`), rain = slider('Rainfall', 0, 3, 0.05, 1, (v) => `\u00d7${num(v)}`), left = slider('Share left alive', 0, 1, 0.01, 0.2, (v) => `${num(v * 100, 0)}%`);
    const sid = uid('sp');
    this.species = h('select', { id: sid });
    this.burn = button('Set alight', () => { const p = ctx.state.place; if (p) this.ask(`Set fire to place ${p.cell % ctx.state.config.size}, ${Math.floor(p.cell / ctx.state.config.size)}.`, { kind: 'ignite', cell: p.cell }); });
    this.el = h('div', { class: 'book intervene' },
      h('p', { class: 'warn-lede' }, 'Using anything here ends your role as an observer of this world. What follows can no longer be said to have happened on its own.'),
      h('p', { class: 'note' }, 'Each act is written permanently into the history of the world and marked on the history band. It cannot be undone or removed.'),
      this.confirm,
      block('Temperature', 'Holds the whole climate away from its natural course, for as long as it stays set. Zero returns it.', temp.el, button('Change temperature', () => this.ask(temp.get() ? `Shift the climate by ${signed(temp.get(), 1)} °C until changed again.` : 'Return the temperature to its natural course.', { kind: 'temperature', delta: temp.get() }))),
      block('Rain', 'Multiplies all rainfall, for as long as it stays set. One returns it.', rain.el, button('Change rainfall', () => this.ask(rain.get() === 1 ? 'Return rainfall to its natural course.' : `Multiply all rainfall by ${num(rain.get())} until changed again.`, { kind: 'rain', factor: rain.get() }))),
      block('Blight', 'Kills part of one plant species everywhere, once.', h('div', { class: 'field' }, h('div', { class: 'field-top' }, h('label', { for: sid }, 'Species'), this.species)), left.el,
        button('Cause blight', () => this.ask(`Kill ${num((1 - left.get()) * 100, 0)}% of plant species ${Number(this.species.value) + 1} everywhere.`, { kind: 'blight', species: Number(this.species.value), survive: left.get() }))),
      block('Fire', 'Sets fire to one place. It spreads, or not, by what is there to burn.', this.placeNote, h('div', {}, this.burn)),
      h('section', { class: 'sec' }, h('h3', {}, 'Recorded interventions'), this.past, this.pastNone));
  }
  /** Takes back an act that was asked about but not yet done. True when there was one. */
  cancel(): boolean {
    if (this.confirm.hidden) return false;
    show(this.confirm, false); this.confirm.replaceChildren();
    return true;
  }
  private ask(what: string, i: Intervention): void {
    const close = (): void => { this.cancel(); };
    const go = button('Do it and record it', () => { this.ctx.send({ t: 'intervene', what: i }); close(); this.ctx.announce('Intervention sent.'); }, 'btn danger');
    this.confirm.replaceChildren(h('p', {}, what), h('p', { class: 'note' }, 'This will stand in the record of this world for as long as it is kept.'), h('div', { class: 'row' }, go, button('Leave the world alone', close)));
    show(this.confirm, true);
    this.confirm.scrollIntoView({ block: 'nearest' });
    (this.confirm.querySelector('.row button:last-child') as HTMLButtonElement).focus({ preventScroll: true });
  }
  render(): void {
    const { state } = this.ctx, n = state.config.floraSpecies, p = state.place;
    if (this.species.length !== n) this.species.replaceChildren(...Array.from({ length: n }, (_, i) => h('option', { value: String(i) }, `Plant species ${i + 1}`)));
    // The same matter the culture book lists: species are registered as materials in their own order.
    const plants = (state.culture?.materials ?? []).filter((m) => m.origin === 'flora').sort((a, b) => a.id - b.id);
    if (plants.length === n) plants.forEach((m, i) => text(this.species.options[i], `Species ${i + 1}, M${m.id}${m.words[0] ? ` \u201c${m.words[0].text}\u201d` : ''}`));
    this.burn.disabled = !p;
    text(this.placeNote, p ? `Chosen: place ${p.cell % state.config.size}, ${Math.floor(p.cell / state.config.size)}.` : 'Choose a place first by selecting bare ground in the world.');
    const past = state.log.entries.filter((e) => e.kind === 'intervention').reverse();
    list(this.past, past, (e) => `${state.epoch}:${e.id}`, (e) => ({ el: h('li', {}, h('time', { class: 'num' }, whenShort(e.tick, state.config)), h('span', {}, e.text)) }));
    show(this.pastNone, !past.length);
    text(this.pastNone, state.log.more ? 'None among the entries read so far. Older ones can be read in the chronicle.' : 'None. As far as this record goes, nothing in this world was caused by an observer.');
  }
}
