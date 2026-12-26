import { button, css, h, iconButton, list, show, text } from '../dom.ts';
import { count, int, num, realSpan, span, When, when } from '../format.ts';
import type { Ctx } from '../state.ts';

const KEYS: [string, string][] = [
  ['Space', 'Run or pause'], ['.', 'Advance one tick'], ['+  \u2212', 'Faster, slower'], ['1 \u2026 9, 0', 'Lens'], ['T  C  V  N', 'Ties, communities, events, numbers'],
  ['/', 'Find an individual by number'], ['L', 'Follow the selected individual'], ['Home', 'Return to the whole world'], ['Esc', 'Close what is open'], ['?', 'This list'],
];
const HISTORY: [string, string][] = [
  ['Drag', 'Look closer at a stretch of time'], ['Wheel', 'Zoom about the pointer'], ['Click', 'Hold a moment and show what was recorded then'], ['Double click', 'Show all history'], ['\u2190  \u2192', 'Step through samples when focused'], ['[  ]', 'Zoom when focused'],
];

const WORLD: [string, string][] = [
  ['Drag', 'Turn and tilt'], ['Right drag', 'Move across the land'], ['Wheel', 'Nearer, farther'], ['W A S D', 'Move'], ['Q  E', 'Turn'], ['Click', 'Open whoever, or whatever ground, is there'],
];
const TOUCH: [string, string][] = [
  ['One finger', 'Turn and tilt'], ['Two fingers', 'Move, zoom and turn'], ['Tap', 'Open whoever, or whatever ground, is there'], ['History', 'Touch to read a moment, slide along it'],
];
export class Shortcuts {
  readonly el: HTMLDialogElement;
  constructor() {
    const table = (rows: [string, string][]): HTMLElement => h('dl', { class: 'keys' }, ...rows.map(([k, v]) => h('div', {}, h('dt', {}, ...k.split('  ').map((x) => h('kbd', {}, x))), h('dd', {}, v))));
    this.el = h('dialog', { class: 'modal', attrs: { 'aria-labelledby': 'keys-t' }, on: { click: (e) => { if (e.target === this.el) this.el.close(); } } },
      h('div', { class: 'modal-in' }, h('header', {}, h('h2', { id: 'keys-t' }, 'Shortcuts'), iconButton('close', 'Close', () => this.el.close())),
        ...(matchMedia('(pointer: coarse)').matches ? [table(TOUCH), h('h3', {}, 'With a keyboard')] : []), table(KEYS), h('h3', {}, 'In the world'), table(WORLD), h('h3', {}, 'On the history band'), table(HISTORY)));
  }
  open(): void { if (!this.el.open) this.el.showModal(); }
}

/** Reach anyone, living or dead, by number. */
export class Find {
  readonly el: HTMLDialogElement;
  private ctx: Ctx; private input: HTMLInputElement; private hits = h('ul', { class: 'hits' }); private note = h('p', { class: 'note' });
  constructor(ctx: Ctx) {
    this.ctx = ctx;
    this.input = h('input', { type: 'text', placeholder: 'Number', attrs: { inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Number of the individual' }, on: { input: () => this.render() } });
    const go = (e: Event): void => { e.preventDefault(); const m = /\d+/.exec(this.input.value); if (m) this.pick(Number(m[0])); };
    this.el = h('dialog', { class: 'modal find', attrs: { 'aria-label': 'Find an individual' }, on: { click: (e) => { if (e.target === this.el) this.el.close(); } } },
      h('form', { class: 'modal-in', on: { submit: go } }, this.input, this.note, this.hits));
  }
  open(): void { if (this.el.open) return; this.input.value = ''; this.render(); this.el.showModal(); this.input.focus(); }
  private pick(id: number): void { this.el.close(); this.ctx.select({ kind: 'entity', id }, true);
    // Whoever searched wants to read; the panel appears on the next frame.
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLElement>('.sheet.right:not([hidden])')?.focus({ preventScroll: true })));
  }
  private render(): void {
    const f = this.ctx.state.frame, q = /\d+/.exec(this.input.value)?.[0] ?? '';
    const ids: number[] = [];
    if (f) for (let i = 0; i < f.n && ids.length < 8; i++) if (String(f.ids[i]).startsWith(q)) ids.push(f.ids[i]);
    if (q && f) { const x = Number(q), at = ids.indexOf(x); if (at > 0) { ids.splice(at, 1); ids.unshift(x); } }
    text(this.note, !f?.n ? 'No one is alive. The dead can still be opened by number.' : q && !ids.length ? `No one alive has a number beginning ${q}. Press Enter to look among the dead.` : q ? 'Living matches. Press Enter to open the exact number, living or dead.' : `${int(f.n)} are alive, numbered ${f.ids[0]} to ${f.ids[f.n - 1]}.`);
    list(this.hits, ids, (i) => i, (i) => ({ el: h('li', {}, h('button', { type: 'button', on: { click: () => this.pick(i) } }, `#${i}`)) }));
  }
}

/** Asked when a stored world is reopened after standing still. */
export class Dormant {
  readonly el: HTMLDialogElement;
  private ctx: Ctx; private what = h('p'); private how = h('p', { class: 'note' }); private sim: HTMLButtonElement; private answered = false;
  constructor(ctx: Ctx) {
    this.ctx = ctx;
    const answer = (accept: boolean): void => { this.answered = true; ctx.send({ t: 'catchup', accept }); this.el.close(); };
    this.sim = button('', () => answer(true), 'btn primary');
    this.el = h('dialog', { class: 'modal', attrs: { 'aria-labelledby': 'dorm-t' }, on: { cancel: (e) => e.preventDefault() } },
      h('div', { class: 'modal-in' }, h('h2', { id: 'dorm-t' }, 'This world stood still'), this.what, this.how,
        h('div', { class: 'stack' }, this.sim, button('Continue from where it stopped', () => answer(false)))));
  }
  render(): void {
    const s = this.ctx.state.status;
    const on = s?.phase === 'dormant' && this.ctx.state.link === 'open';
    if (!on || !s) { this.answered = false; if (this.el.open) this.el.close(); return; }
    const total = s.catchup?.total ?? 0;
    text(this.what, `It was stopped for ${realSpan(s.dormantMs)} while the ${s.mode === 'server' ? 'server was not running' : 'page was closed'}. It did not run.`);
    // The host owes ten ticks for each second away and limits a single catch-up.
    const short = total < Math.floor((s.dormantMs / 1000) * 10) - 10;
    text(this.how, `Simulating the missed time now runs ${count(total, 'tick')}, about ${span(total, s.config)} of its history, as fast as this machine allows.${short ? ' That is the most one catch-up will run, and less than the whole absence.' : ''} Continuing instead leaves no gap in its own time.`);
    text(this.sim, `Simulate the missed time (${count(total, 'tick')})`);
    show(this.sim, total > 0);
    if (!this.el.open && !this.answered) this.el.showModal();
  }
}

/** Messages that sit over the world: catching up, extinction, lost connection, errors. Statements, not alarms. */
export class Notices {
  readonly el: HTMLElement;
  private ctx: Ctx;
  private catching: HTMLElement; private bar = h('i'); private catchText = h('p');
  private lost: HTMLElement; private lostText = h('p');
  private error: HTMLElement; private errorText = h('p'); private current = ''; private dismissed = '';
  private extinct: HTMLElement; private extText = h('p'); private extSeen = '';
  private opening: HTMLElement;

  constructor(ctx: Ctx) {
    this.ctx = ctx;
    this.opening = h('div', { class: 'opening', role: 'status' }, 'Opening the world');
    this.catching = h('section', { class: 'notice glass', hidden: true, attrs: { 'aria-label': 'Catching up' } }, h('h2', {}, 'Simulating the missed time'), this.catchText, h('span', { class: 'progress', role: 'progressbar', attrs: { 'aria-label': 'Catching up' } }, this.bar),
      h('div', { class: 'row' }, button('Stop here and continue normally', () => ctx.send({ t: 'catchup', accept: false }))));
    this.lost = h('section', { class: 'notice glass', hidden: true, role: 'alert' }, h('h2', {}, 'Connection lost'), this.lostText);
    this.error = h('section', { class: 'notice glass bad', hidden: true, role: 'alert' }, this.errorText, iconButton('close', 'Dismiss', () => { this.dismissed = this.current; show(this.error, false); }));
    this.extinct = h('section', { class: 'notice glass extinct', hidden: true, attrs: { 'aria-label': 'Extinction' } }, h('h2', {}, 'No one is left alive'), this.extText,
      h('div', { class: 'row' }, button('Keep watching the environment', () => { this.extSeen = ctx.state.status?.worldId ?? ''; show(this.extinct, false); if (ctx.state.status?.actualTps === 0) ctx.send({ t: 'run' }); }),
        button('Read its chronicle', () => { this.extSeen = ctx.state.status?.worldId ?? ''; ctx.openBook('chronicle'); this.render(); }),
        button('Begin another world', () => { this.extSeen = ctx.state.status?.worldId ?? ''; ctx.openBook('worlds', { begin: true }); this.render(); })));
    this.el = h('div', { class: 'notices' }, this.opening, this.lost, this.error, this.catching, this.extinct);
    ctx.state.on(['status', 'link', 'log', 'stats'], () => this.render());
    setInterval(() => this.render(), 2000);
  }

  render(): void {
    const { state } = this.ctx, s = state.status, c = state.config;
    show(this.opening, (!s || s.phase === 'loading') && state.link !== 'lost');
    text(this.opening, state.link === 'connecting' ? 'Connecting' : 'Opening the world');

    show(this.catching, s?.phase === 'catching-up' && !!s.catchup);
    if (s?.catchup && s.phase === 'catching-up') {
      const { done, total } = s.catchup, left = s.actualTps > 0 ? (total - done) / s.actualTps : 0;
      text(this.catchText, `${int(done)} of ${count(total, 'tick')}, now ${when(s.tick, c)}.${left > 1 ? ` About ${realSpan(left * 1000)} left at ${int(s.actualTps)} ticks a second.` : ''}`);
      css(this.bar, 'width', `${(done / Math.max(1, total)) * 100}%`);
      this.bar.parentElement!.setAttribute('aria-valuenow', String(Math.round((done / Math.max(1, total)) * 100)));
    }

    // While a server link is being re-tried it alternates between lost and connecting; both mean the picture is stale.
    const stale = state.link === 'lost' || (state.link === 'connecting' && !!s);
    show(this.lost, stale);
    if (stale) text(this.lostText, !s ? 'The world could not be reached or started. Reload the page to try again.'
      : s.mode === 'server' ? `What is shown is from ${when(state.tick, c)}. The world may still be running on the server. Trying to reach it again.`
        : `The world stopped at ${when(state.tick, c)}. Reload the page to reopen its last save.`);

    // One-off refusals arrive once; standing faults arrive with every status.
    const e = state.error, fresh = e && Date.now() - e.at < 15000 ? e.text : '';
    if (fresh !== this.current) { this.current = fresh; this.dismissed = ''; }
    show(this.error, !!this.current && this.dismissed !== this.current);
    text(this.errorText, this.current ? `${this.current.charAt(0).toUpperCase()}${this.current.slice(1)}${/[.!?]$/.test(this.current) ? '' : '.'}` : '');

    const gone = s?.phase === 'extinct' && this.extSeen !== s.worldId;
    show(this.extinct, gone);
    if (s?.phase !== 'extinct') this.extSeen = '';
    if (gone) {
      const st = state.stats, pop = st.col('population') ?? [];
      let peak = 0, at = -1, end = -1;
      pop.forEach((v, i) => { if (v > peak) { peak = v; at = i; } if (v > 0) end = -1; else if (end < 0) end = i; });
      const last = state.log.entries.filter((e) => e.kind === 'extinction' && e.text.startsWith('The last individual')).pop();
      const tick = last?.tick ?? (end >= 0 ? st.ticks[end] : -1);
      text(this.extText, `${tick >= 0 ? `The last individual died in ${when(tick, c)}. ` : ''}${at >= 0 && peak > 0 && st.covers(at) <= st.covers(st.length - 1) * 1.5 ? `At most ${int(peak)} were alive at one time, in ${When(st.ticks[at], c).toLowerCase()}. ` : ''}No one can appear here again: life comes only from life. ${num(s.actualTps, 0) !== '0' ? 'Plants, animals and weather go on.' : 'Plants, animals and weather go on if the world is run.'}`);
    }
  }
}
