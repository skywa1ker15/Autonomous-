import { attr, h, show, text } from './dom.ts';
import { date, int, realSpan } from './format.ts';
import { moving } from './Strata.ts';
import type { Ctx } from './state.ts';

/** Which world, when it is there, where it is running and whether it is being kept. */
export class Masthead {
  readonly el: HTMLElement;
  private ctx: Ctx;
  private seed = h('span', { class: 'num' }); private date = h('span'); private season = h('span', { class: 'dim' }); private living = h('span');
  private dot = h('i', { class: 'dot' }); private status = h('span'); private saved = h('p', { class: 'dim saved' });

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    this.el = h('header', { class: 'mast' },
      h('h1', {}, 'Digital Soul'),
      h('p', { class: 'seed-line' }, 'World ', this.seed),
      h('p', { class: 'date' }, this.date, this.season),
      this.living = h('p', { class: 'living' }),
      h('p', { class: 'status', role: 'status' }, this.dot, this.status),
      this.saved);
    ctx.state.on(['status', 'link', 'frame'], () => this.render());
    setInterval(() => this.render(), 5000);
    this.render();
  }

  render(): void {
    const { state } = this.ctx, s = state.status;
    show(this.el.querySelector('.seed-line') as HTMLElement, !!s);
    show(this.saved, !!s && s.phase !== 'loading');
    if (!s || s.phase === 'loading') { text(this.date, ''); text(this.season, ''); text(this.living, ''); text(this.status, state.link === 'lost' ? 'Not connected' : 'Opening'); attr(this.dot, 'data-s', null); return; }
    text(this.seed, String(s.config.seed));
    const d = date(state.tick, s.config);
    text(this.date, `Year ${int(d.year)}, day ${d.day}`);
    text(this.season, this.seasonName());
    const n = state.population();
    text(this.living, s.phase === 'extinct' ? 'No one alive' : `${int(n)} alive`);

    const where = s.mode === 'server' ? 'Live on server' : 'Running in this browser tab';
    const lost = state.link !== 'open';
    const label = lost ? 'Connection lost' : s.phase === 'running' ? where : s.phase === 'paused' ? 'Paused' : s.phase === 'dormant' ? 'Stopped' : s.phase === 'catching-up' ? 'Catching up'
      : moving(s) ? 'Extinct, land running' : 'Extinct, paused';
    text(this.status, label);
    attr(this.dot, 'data-s', lost ? 'lost' : moving(s) || s.phase === 'catching-up' ? 'live' : 'still');
    text(this.saved, !s.durable ? 'Not being saved: storage unavailable' : s.savedAt ? `Saved ${realSpan(Date.now() - s.savedAt)} ago` : 'Not saved yet');
    this.saved.classList.toggle('bad', !s.durable);
  }

  /** Named from where warmth stands in its yearly swing and whether it is rising; silent until that can be told. */
  private seasonName(): string {
    const { frame, seasonRising } = this.ctx.state;
    if (!frame) return '';
    const v = frame.season;
    return v > 0.8 ? 'Summer' : v < 0.2 ? 'Winter' : seasonRising === null ? '' : seasonRising ? 'Spring' : 'Autumn';
  }
}
