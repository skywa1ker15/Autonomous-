import { DEFAULT_CONFIG, type WorldConfig } from '../../engine/config.ts';
import { button, h, list, show, text, uid } from '../dom.ts';
import { count, int, num, realSpan, When } from '../format.ts';
import type { Ctx } from '../state.ts';

interface Field { key: keyof WorldConfig; label: string; why: string; min: number; max: number; step: number; unit?: string; say?: (v: number) => string }
const times = (v: number): string => `\u00d7${num(v)}`;
const FIELDS: { title: string; fields: Field[] }[] = [
  { title: 'Beginning', fields: [
    { key: 'founders', label: 'Founders', why: 'How many individuals exist at the first moment. They have no history and no language.', min: 2, max: 1000, step: 1 },
    { key: 'founderSites', label: 'Separate sites', why: 'How many places they start at, out of contact with one another.', min: 0, max: 7, step: 1, say: (v) => (v ? String(v) : 'seed decides') },
    { key: 'founderInstinct', label: 'Instinct', why: 'Strength of inherited reflexes such as eating when hungry. At zero they are born blank. It can mutate from there.', min: 0, max: 2, step: 0.05, say: times },
    { key: 'mutationRate', label: 'Mutation', why: 'Chance that each gene changes when it is passed on.', min: 0, max: 0.3, step: 0.005, say: (v) => `${num(v * 100, 1)}%` },
    { key: 'lifespanYears', label: 'Lifespan', why: 'Median potential lifespan for the founders\u2019 genes. Other causes can end a life sooner.', min: 2, max: 60, step: 1, unit: 'years' },
  ] },
  { title: 'Land and matter', fields: [
    { key: 'size', label: 'Size', why: 'Side of the square world in cells. Larger worlds run more slowly.', min: 32, max: 192, step: 8, unit: 'cells' },
    { key: 'seaFraction', label: 'Sea', why: 'Share of the map below sea level.', min: 0, max: 0.8, step: 0.01, say: (v) => `${num(v * 100, 0)}%` },
    { key: 'abundance', label: 'Abundance', why: 'How fast plants and small animals grow back.', min: 0.1, max: 3, step: 0.05, say: times },
    { key: 'mineralWealth', label: 'Minerals', why: 'Size of the deposits. They never grow back.', min: 0, max: 4, step: 0.05, say: times },
  ] },
  { title: 'Climate', fields: [
    { key: 'meanTemp', label: 'Mean temperature', why: 'Average at the surface through the year.', min: -10, max: 35, step: 0.5, unit: '\u00b0C' },
    { key: 'seasonAmplitude', label: 'Seasons', why: 'How far summer and winter depart from the mean.', min: 0, max: 30, step: 0.5, unit: '\u00b0C' },
    { key: 'climateVolatility', label: 'Volatility', why: 'How far the climate wanders over many years. At zero it never changes.', min: 0, max: 4, step: 0.05, say: times },
    { key: 'hazard', label: 'Hazard', why: 'How often storms, fires, droughts and epidemics occur.', min: 0, max: 4, step: 0.05, say: times },
  ] },
];

export const randomSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0];

export class Worlds {
  readonly el: HTMLElement;
  private ctx: Ctx; private start: HTMLElement;
  private seed: HTMLInputElement; private values = new Map<keyof WorldConfig, HTMLInputElement>();
  private begin: HTMLButtonElement; private pending = h('p', { class: 'note', role: 'status' }); private bad = h('p', { class: 'warn', role: 'alert', hidden: true });
  private archive = h('ul', { class: 'worlds' }); private none = h('p', { class: 'none' });
  private file: HTMLInputElement; private waitingFrom: string | null = null;

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    const seedId = uid('seed');
    this.seed = h('input', { id: seedId, class: 'num', type: 'text', value: String(randomSeed()), attrs: { inputmode: 'numeric', autocomplete: 'off', 'aria-describedby': `${seedId}-w` }, on: { input: () => this.check() } });
    const form = h('form', { class: 'genesis', on: { submit: (e) => { e.preventDefault(); this.go(); } } },
      h('div', { class: 'field' }, h('div', { class: 'field-top' }, h('label', { for: seedId }, 'Seed'), h('div', { class: 'seed' }, this.seed, button('Another', () => { this.seed.value = String(randomSeed()); this.check(); }, 'link'))),
        h('p', { class: 'why', id: `${seedId}-w` }, 'Fixes the land, the laws of its matter and every chance event. The same seed and settings give the same history.')),
      ...FIELDS.map((g) => h('fieldset', {}, h('legend', {}, g.title), ...g.fields.map((f) => this.field(f)))));
    this.begin = h('button', { class: 'btn primary', type: 'submit' }, 'Begin this world');
    form.append(this.bad, h('div', { class: 'begin' }, this.begin, h('p', { class: 'note' }, 'The present world is saved first and stays in the list above. Nothing about it is lost.'), this.pending));
    this.file = h('input', { type: 'file', class: 'sr', attrs: { accept: '.dsoul,application/octet-stream', 'aria-label': 'World file to import', tabindex: -1 }, on: { change: () => void this.import() } });
    this.el = h('div', { class: 'book' },
      h('h3', {}, 'Kept worlds'), this.none, this.archive,
      this.start = h('h3', {}, 'Begin another'), h('p', { class: 'note' }, 'You set the conditions. What comes of them is not set, and no setting favours an outcome.'), form,
      h('h3', {}, 'Files'), h('p', { class: 'note' }, 'A file holds the complete state of a world, including its history and random stream, so it continues exactly where it was.'),
      h('div', { class: 'row' }, button('Save this world to a file', () => ctx.send({ t: 'export' })), button('Open a world file', () => this.file.click()), this.file));
  }
  private field(f: Field): HTMLElement {
    const id = uid('g'), out = h('output', { for: id, class: 'num' });
    const input = h('input', { id, type: 'range', attrs: { min: f.min, max: f.max, step: f.step, 'aria-describedby': `${id}-w` } });
    const say = (): void => { const v = Number(input.value); const t = f.say ? f.say(v) : `${num(v)}${f.unit ? ` ${f.unit}` : ''}`; text(out, t); input.setAttribute('aria-valuetext', t); input.style.setProperty('--at', `${((v - f.min) / (f.max - f.min)) * 100}%`); };
    input.value = String(DEFAULT_CONFIG[f.key]);
    input.addEventListener('input', say); say();
    this.values.set(f.key, input);
    return h('div', { class: 'field' }, h('div', { class: 'field-top' }, h('label', { for: id }, f.label), out), input, h('p', { class: 'why', id: `${id}-w` }, f.why));
  }
  private check(): number | null {
    const t = this.seed.value.trim().replaceAll(/[\s,]/g, ''), n = Number(t), ok = /^\d+$/.test(t) && n <= 0xffffffff;
    show(this.bad, !ok); if (!ok) text(this.bad, `The seed must be a whole number from 0 to ${int(0xffffffff)}.`);
    this.begin.disabled = !ok || this.waitingFrom !== null;
    return ok ? n : null;
  }
  private go(): void {
    const seed = this.check();
    if (seed === null) { this.seed.focus(); return; }
    const config: Partial<WorldConfig> = { seed };
    for (const [k, i] of this.values) config[k] = Number(i.value);
    this.wait('Saving the present world, then making the new one.');
    this.ctx.send({ t: 'genesis', config });
  }
  private wait(t: string): void { this.waitingFrom = this.ctx.state.status?.worldId ?? ''; text(this.pending, t); this.begin.disabled = true; }
  /** The host refused or failed; allow another try. */
  failed(): void { if (this.waitingFrom === null) return; this.waitingFrom = null; text(this.pending, ''); this.check(); }
  private async import(): Promise<void> {
    const f = this.file.files?.[0];
    this.file.value = '';
    if (!f) return;
    this.wait(`Reading ${f.name}.`);
    try { this.ctx.send({ t: 'import', data: new Uint8Array(await f.arrayBuffer()) }); } catch { this.failed(); text(this.pending, `${f.name} could not be read.`); }
  }
  /** Bring the conditions for a new world into view. */
  toStart(): void { this.start.scrollIntoView({ block: 'start' }); }
  opened(): void { this.ctx.send({ t: 'worlds' }); }

  render(): void {
    const { state } = this.ctx, cur = state.status?.worldId;
    if (this.waitingFrom !== null && cur && cur !== this.waitingFrom) { this.failed(); this.seed.value = String(randomSeed()); this.ctx.send({ t: 'worlds' }); }
    const w = state.worlds;
    show(this.none, !w?.length); text(this.none, w ? 'No world is kept in storage.' : 'Reading the list.');
    list(this.archive, w ?? [], (x) => x.worldId, (x) => {
      const meta = h('span', { class: 'meta' }), open = button('Open', () => { this.wait('Saving the present world, then opening that one.'); this.ctx.send({ t: 'load', worldId: x.worldId }); });
      open.setAttribute('aria-label', `Open world ${x.seed}`);
      const here = h('small', {}, 'open now');
      return { el: h('li', {}, h('div', {}, h('b', { class: 'num' }, String(x.seed)), meta), open, here), update: (u) => {
        const now = u.worldId === this.ctx.state.status?.worldId;
        show(open, !now); show(here, now);
        text(meta, `${When(u.tick, this.ctx.state.config)}, ${u.extinct ? 'extinct' : `${count(u.population, 'individual')}`}${u.savedAt ? `, saved ${realSpan(Date.now() - u.savedAt)} ago` : ', not saved'}`);
      } };
    });
  }
}
