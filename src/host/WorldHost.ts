/**
 * Owns one running world: the clock that drives it, the observer that measures it, its place in
 * storage and everyone watching. Knows nothing about workers, sockets or files.
 *
 * Commands that replace the world are queued one behind another and hold the clock while they run,
 * so a snapshot is always the state between two ticks.
 */
import type { WorldConfig } from '../engine/config.ts';
import { makeConfig } from '../engine/config.ts';
import type { ISim } from '../engine/types.ts';
import type { Engine, IObserver } from './engine.ts';
import type { Command, HostMsg, StatusMsg } from './protocol.ts';
import { compress, freeze, thaw, type Snapshot } from './snapshot.ts';
import { isWorldId, type Storage, type WorldMeta } from './storage.ts';
import { checkConfig, checkIntervention } from './validate.ts';
import { frameMsg, layersMsg, terrainMsg } from './views.ts';

/** Ticks a second at which elapsed real time is converted to world time when catching up. */
export const BASELINE_TPS = 10;
/** COMPUTATIONAL LIMIT: most ticks a single catch-up will simulate (~14 h at the baseline). Reported as catchup.total. */
export const MAX_CATCHUP_TICKS = 500_000;
/** Elapsed time a stopped world is owed, in ticks. */
export const catchUpTicks = (dormantMs: number): number => Math.min(MAX_CATCHUP_TICKS, Math.max(0, Math.floor(dormantMs / 1000 * BASELINE_TPS)));

const SLICE_MS = 12;
/** A stopped interval shorter than this (a page reload) simply continues instead of asking. */
const NEGLIGIBLE_MS = 30_000;
const MAX_TPS = 100_000, MAX_STEPS = 10_000_000;
const EVERY = { frame: 50, frameCatchup: 250, layers: 1000, measures: 500, status: 500, entity: 250, community: 1000, cell: 500 };

/** Commands anyone watching may send. Everything else changes the world or costs the operator. */
const READ_ONLY = new Set<Command['t']>(['open', 'inspect', 'inspectCommunity', 'inspectCell', 'worlds', 'chronicle']);

export interface HostOptions {
  engine: Engine;
  storage: Storage;
  mode: StatusMsg['mode'];
  /** target speed for new worlds */
  tps?: number;
  /** if set, also overrides the stored speed of a resumed world */
  forceTps?: number;
  /** 'ask' offers catch-up, 'always' performs it, 'never' continues from where the world stopped */
  catchUp?: 'ask' | 'always' | 'never';
  autosaveMs?: number;
  /** something viewers should be told once, when the world has opened */
  notice?: string;
  /** wall clock, ms since epoch */
  now?: () => number;
  log?: (text: string) => void;
}
export type Send = (m: HostMsg) => void;
export interface Connection { receive(c: Command): void; close(): void }
interface Viewer {
  send: Send; operator: boolean; primed: boolean;
  entity: number | null; community: number | null; cell: number | null;
  sentAt: { entity: number; community: number; cell: number };
}
/** `anew`: why the stored measurements could not be used, '' if they were */
interface Living { sim: ISim; observer: IObserver; anew: string }

/** Give queued messages a turn, then continue at once (timers would add a 4 ms floor in browsers). */
const soon: (fn: () => void) => void = typeof setImmediate === 'function' ? (fn) => { setImmediate(fn); } : (() => {
  const ch = new MessageChannel();
  let fn: (() => void) | null = null;
  ch.port1.onmessage = () => { const f = fn; fn = null; f?.(); };
  return (f: () => void) => { fn = f; ch.port2.postMessage(0); };
})();
const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class WorldHost {
  private o: HostOptions;
  private viewers = new Set<Viewer>();
  private sim: ISim | null = null;
  private observer!: IObserver;
  private worldId = '';

  /** what the operator asked for; whether the clock really advances is `active()` */
  private running = false;
  private targetTps: number;
  private stepsLeft = 0;
  private dormantMs = 0;
  /** wall time at which a dormant world stopped; 0 = not dormant */
  private dormantSince = 0;
  private catchup: { done: number; total: number } | null = null;
  /** an engine exception: the state may be half-advanced, so it is neither run nor saved again */
  private fault = '';
  /** an observer exception: measurements may be wrong, the world is not */
  private blind = '';

  private savedAt = 0;
  private savedKey = '';
  private storageError = '';
  private saving: Promise<unknown> = Promise.resolve();
  private savesPending = 0;
  private nextAutosave = 0;

  private queue: Promise<unknown> = Promise.resolve();
  private held = 0;
  private closed = false;

  private turn = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastLoop = 0;
  private backlog = 0;
  private meter: { t: number; tick: number }[] = [];
  private sent = { frameAt: 0, frameTick: -1, layersAt: 0, layersTick: -1, measuresAt: 0, statTick: -1, statusAt: 0, graphTick: -1, cultureTick: -1 };
  private viewCache = new Map<string, HostMsg>();
  private viewTick = -1;

  constructor(o: HostOptions) { this.o = o; this.targetTps = o.forceTps ?? o.tps ?? BASELINE_TPS; }

  /* ── viewers ── */

  connect(send: Send, opts: { operator?: boolean } = {}): Connection {
    const v: Viewer = { send, operator: opts.operator ?? true, primed: false, entity: null, community: null, cell: null, sentAt: { entity: 0, community: 0, cell: 0 } };
    this.viewers.add(v);
    if (this.sim) this.prime(v); else this.to(v, this.status());
    return {
      receive: (c) => { if (this.viewers.has(v)) this.receive(v, c); },
      close: () => { this.viewers.delete(v); },
    };
  }
  get viewerCount(): number { return this.viewers.size; }

  /** Observation must not be able to disturb the world, not even by failing. */
  private guard(fn: () => void): void {
    try { fn(); } catch (e) {
      const why = `Measurement failed (${text(e)}); the world itself is unaffected`;
      if (why !== this.blind) { this.blind = why; this.o.log?.(e instanceof Error ? e.stack ?? why : why); }
    }
  }
  private to(v: Viewer, m: HostMsg): void {
    try { v.send(m); } catch (e) { this.viewers.delete(v); this.o.log?.(`viewer dropped: ${text(e)}`); }
  }
  private all(m: HostMsg): void { for (const v of this.viewers) if (v.primed || m.t === 'status') this.to(v, m); }
  private fail(v: Viewer, e: unknown): void { this.to(v, { ...this.status(), error: text(e) }); }
  private announce(): void { this.sent.statusAt = performance.now(); this.all(this.status()); }

  /** Sends the whole present state. Status goes first: a changed worldId tells the viewer to forget the old world. */
  private prime(v: Viewer): void {
    const sim = this.sim!, obs = this.observer;
    this.guard(() => this.flushMeasures());
    v.primed = true;
    this.to(v, this.status());
    this.to(v, terrainMsg(sim.world));
    this.to(v, layersMsg(sim));
    this.guard(() => {
      this.to(v, { t: 'stats', keys: obs.statKeys, rows: obs.statRows(-1), reset: true });
      this.to(v, obs.graph());
      this.to(v, obs.culture());
      this.to(v, { t: 'events', ...obs.chronicle(Number.MAX_SAFE_INTEGER, 200), backfill: true });
      this.to(v, frameMsg(sim, obs));
    });
  }

  status(): StatusMsg {
    const sim = this.sim;
    const phase: StatusMsg['phase'] = !sim ? 'loading' : this.catchup ? (this.dormantSince ? 'dormant' : 'catching-up')
      : sim.entities.length === 0 ? 'extinct' : this.running || this.stepsLeft ? 'running' : 'paused';
    const error = this.fault || this.storageError || this.blind;
    return {
      t: 'status', mode: this.o.mode, phase, worldId: this.worldId, config: sim ? sim.cfg : makeConfig(), tick: sim ? sim.tick : 0,
      targetTps: this.targetTps, actualTps: this.actualTps(), savedAt: this.savedAt, durable: this.durable,
      dormantMs: this.dormantMs, catchup: this.catchup && { ...this.catchup }, ...(error ? { error } : {}),
    };
  }
  /** For periodic liveness when nothing else is being sent. */
  heartbeat(): void { this.announce(); }
  get faulted(): boolean { return this.fault !== ''; }
  get population(): number { return this.sim?.entities.length ?? 0; }
  private get durable(): boolean { return this.o.storage.durable && !this.storageError; }

  /* ── commands ── */

  private receive(v: Viewer, c: Command): void {
    try {
      if (typeof c !== 'object' || c === null) throw new Error('malformed command');
      if (!v.operator && !READ_ONLY.has(c.t)) throw new Error('read-only: this server accepts changes only from its operator');
      this.perform(v, c);
    } catch (e) { this.fail(v, e); }
  }

  private perform(v: Viewer, c: Command): void {
    switch (c.t) {
      case 'open': if (!this.sim) this.exclusive(v, () => this.openStored(c.fallback)); return;
      case 'genesis': { const cfg = checkConfig(c.config); this.exclusive(v, () => this.genesis(cfg)); return; }
      case 'load': { const id = c.worldId; if (!isWorldId(id)) throw new Error('no such world'); this.exclusive(v, () => this.loadStored(id)); return; }
      case 'import': { const data = c.data; if (!(data instanceof Uint8Array)) throw new Error('no file received'); this.exclusive(v, () => this.importWorld(data)); return; }
      case 'worlds': void this.listWorlds().then((list) => this.to(v, { t: 'worlds', list }), (e) => this.fail(v, e)); return;
    }
    const sim = this.sim;
    if (!sim) throw new Error('no world is open yet');
    const id = (x: unknown): number | null => (typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : null);
    switch (c.t) {
      case 'run': case 'pause': case 'step':
        if (this.fault) throw new Error(this.fault);
        this.drive(c); break;
      case 'speed':
        if (typeof c.tps !== 'number' || !(c.tps >= 0 && c.tps <= MAX_TPS)) throw new Error(`speed must be from 0 (unlimited) to ${MAX_TPS}`);
        this.targetTps = c.tps; this.resetClock(); this.announce(); break;
      case 'catchup': this.decide(c.accept === true); break;
      case 'intervene':
        if (this.fault) throw new Error(this.fault);
        sim.intervene(checkIntervention(c.what, sim));
        this.emit(true); this.announce();
        // Everything else since the last save would recur identically after a crash; this would not.
        void this.save(); break;
      case 'inspect': v.entity = id(c.id); v.sentAt.entity = 0; this.sendViews(v, performance.now()); break;
      case 'inspectCommunity': v.community = id(c.id); v.sentAt.community = 0; this.sendViews(v, performance.now()); break;
      case 'inspectCell': v.cell = id(c.cell); if (v.cell !== null && v.cell >= sim.world.size ** 2) v.cell = null; v.sentAt.cell = 0; this.sendViews(v, performance.now()); break;
      case 'save': void this.save(true); break;
      case 'export': this.export(v); break;
      case 'chronicle': {
        const before = id(c.before) ?? Number.MAX_SAFE_INTEGER, limit = Math.min(500, Math.max(1, id(c.limit) ?? 200));
        this.to(v, { t: 'events', ...this.observer.chronicle(before, limit), backfill: true }); break;
      }
      default: throw new Error('unknown command');
    }
  }

  private drive(c: { t: 'run' } | { t: 'pause' } | { t: 'step'; ticks: number }): void {
    if (c.t === 'step') {
      if (!Number.isInteger(c.ticks) || c.ticks < 1 || c.ticks > MAX_STEPS) throw new Error(`steps must be from 1 to ${MAX_STEPS}`);
      if (this.catchup && !this.dormantSince) return;
      this.endCatchup(); this.running = false; this.stepsLeft += c.ticks;
    } else if (c.t === 'run') {
      if (this.catchup && !this.dormantSince) return;
      this.endCatchup(); this.running = true;
    } else {
      this.endCatchup(); this.running = false; this.stepsLeft = 0;
    }
    this.resetClock(); this.guard(() => this.emit(true)); this.announce();
    if (c.t === 'pause') void this.save();
  }
  private decide(accept: boolean): void {
    if (!this.catchup) return;
    if (accept) this.dormantSince = 0; else this.endCatchup();
    this.resetClock(); this.announce();
  }
  private endCatchup(): void { this.catchup = null; this.dormantMs = 0; this.dormantSince = 0; }

  private export(v: Viewer): void {
    if (this.fault) throw new Error(this.fault);
    const filename = `${this.worldId}-t${this.sim!.tick}.dsoul`;
    void compress(freeze(this.snapshot())).then((data) => this.to(v, { t: 'export', data, filename }), (e) => this.fail(v, e));
  }

  /* ── the world's place in storage ── */

  /** Runs `fn` after any earlier replacement, with the clock held. */
  private exclusive(v: Viewer | null, fn: () => Promise<void>): Promise<void> {
    this.held++;
    const job = this.queue.then(fn).then(() => undefined, (e: unknown) => { if (v) this.fail(v, e); else throw e; })
      .finally(() => { this.held--; this.resetClock(); });
    this.queue = job.catch(() => undefined);
    return job;
  }

  /** Resumes the stored world, or begins one. Used directly by the server; browsers send `open`. */
  open(fallback: Partial<WorldConfig>): Promise<void> { return this.exclusive(null, () => this.openStored(fallback)); }

  private async openStored(fallback: Partial<WorldConfig>): Promise<void> {
    if (this.sim) return;
    let notice = this.o.notice ?? '';
    try {
      const list = await this.o.storage.list();
      const id = await this.o.storage.getLast() ?? list.sort((a, b) => b.savedAt - a.savedAt)[0]?.worldId;
      if (id) {
        try { notice = [notice, await this.resume(id)].filter(Boolean).join(' '); await this.remember(); if (notice) this.tell(notice); return; } catch (e) {
          notice = `The stored world ${id} could not be read (${text(e)}). Its files are kept; this is a new world.`;
        }
      }
    } catch (e) { this.storageError = `Storage could not be read: ${text(e)}`; }
    await this.begin(checkConfig(fallback));
    if (notice) this.tell(notice);
  }
  /** A one-time message for everyone; not repeated in later statuses. */
  private tell(notice: string): void { this.o.log?.(notice); this.all({ ...this.status(), error: notice }); }

  private async genesis(cfg: WorldConfig): Promise<void> { await this.archive(); await this.begin(cfg); }

  private async begin(cfg: WorldConfig): Promise<void> {
    const sim = this.o.engine.create(cfg);
    const made = { sim, observer: this.o.engine.observe(sim), anew: '' };
    this.adopt(made, await this.freeId(`w-${cfg.seed}`), { running: true, targetTps: this.targetTps, savedAt: 0, owedMs: 0 }, 'never');
    await this.save(); await this.remember();
  }
  private async loadStored(id: string): Promise<void> {
    if (id === this.worldId && !this.fault) { this.announce(); return; }
    await this.archive();
    const notice = await this.resume(id);
    await this.remember();
    if (notice) this.tell(notice);
  }
  private async importWorld(data: Uint8Array): Promise<void> {
    const snap = await thaw(data).catch((e) => { throw new Error(`Import refused: ${text(e)}`); });
    const made = this.revive(snap, 'Import refused: ');
    await this.archive();
    const known = isWorldId(snap.worldId) ? snap.worldId : null;
    // Never overwrite a stored history with an imported one of the same name.
    const taken = known !== null && (known === this.worldId || (await this.o.storage.load(known).catch(() => [])).length > 0);
    const id = known && !taken ? known : await this.freeId(known ?? `w-${made.sim.cfg.seed}`);
    this.adopt(made, id, { ...snap, savedAt: 0 }, 'never');
    await this.save(); await this.remember();
    if (made.anew) this.tell(`The file's measurements could not be used (${made.anew}), so observation begins anew. The world itself is intact.`);
  }

  /** An unused id, derived from `prefix` (`w-<seed>`, or another world's id). */
  private async freeId(prefix: string): Promise<string> {
    prefix = prefix.split('-').slice(0, 3).join('-');
    for (let t = Math.floor(this.wall()); ; t++) {
      const id = `${prefix}-${t.toString(36)}`;
      if (id !== this.worldId && (await this.o.storage.load(id).catch(() => [])).length === 0) return id;
    }
  }
  /** The present world must be safe before it is replaced, unless the viewer already knows nothing is being kept. */
  private async archive(): Promise<void> {
    if (!this.sim || this.fault) return;
    const expected = this.durable;
    if (!(await this.save()) && expected) throw new Error(`${this.storageError}. The current world was kept. Export it, or repeat the request to abandon it unsaved.`);
  }
  private async remember(): Promise<void> {
    try { await this.o.storage.setLast(this.worldId); } catch (e) { this.storageError = `Saving failed: ${text(e)}`; this.announce(); }
  }
  /** Returns a notice if an older copy had to be used. */
  private async resume(id: string): Promise<string> {
    const why: string[] = [];
    for (const bytes of await this.o.storage.load(id)) {
      try {
        const snap = await thaw(bytes);
        if (snap.worldId !== id) throw new Error('it belongs to another world');
        const made = this.revive(snap, '');
        const notice = why.length ? `The latest save was damaged (${why[0]}); continued from the previous one.` : '';
        if (!made.anew) { this.adopt(made, id, snap, this.o.catchUp ?? 'ask'); return notice; }
        // Continuing under the same name would overwrite the record nobody can read at present.
        const own = await this.freeId(id);
        this.adopt(made, own, snap, this.o.catchUp ?? 'ask');
        this.savedKey = ''; await this.save();
        return `${notice} The measurements stored with ${id} could not be used (${made.anew}), so observation begins anew. The world itself is intact and continues as ${own}; the earlier files are kept.`.trim();
      } catch (e) { why.push(text(e)); }
    }
    throw new Error(why[0] ?? 'nothing is stored under that name');
  }
  private revive(snap: Snapshot, prefix: string): Living {
    try {
      const sim = this.o.engine.restore(snap.sim);
      if (!Number.isSafeInteger(sim.tick) || !Array.isArray(sim.entities) || !Array.isArray(sim.interventions) || sim.world.terrain.length !== sim.cfg.size ** 2) throw new Error('inconsistent state');
      checkConfig(sim.cfg);
      // The world does not depend on what was measured about it.
      try {
        if (snap.observer === undefined) throw new Error('they are missing');
        return { sim, observer: this.o.engine.observe(sim, snap.observer), anew: '' };
      } catch (e) { return { sim, observer: this.o.engine.observe(sim), anew: text(e) }; }
    } catch (e) { throw new Error(`${prefix}world state is not usable (${text(e)})`); }
  }

  /** Makes a world the current one and shows it to everybody. Synchronous. */
  private adopt(w: Living, id: string, s: Pick<Snapshot, 'running' | 'targetTps' | 'savedAt' | 'owedMs'>, policy: 'ask' | 'always' | 'never'): void {
    if (this.sim) this.sim.sink = null;
    const { sim, observer } = w;
    sim.sink = (e) => this.guard(() => observer.onEvent(e));
    this.sim = sim; this.observer = observer; this.worldId = id;
    this.running = s.running; this.targetTps = this.o.forceTps ?? s.targetTps;
    this.stepsLeft = 0; this.fault = this.blind = ''; this.savedAt = s.savedAt; this.savedKey = s.savedAt ? this.key() : '';
    this.endCatchup();
    if (policy !== 'never' && s.running && s.savedAt && sim.entities.length) {
      const since = s.savedAt - s.owedMs, ms = Math.max(0, this.wall() - since), total = catchUpTicks(ms);
      if (total > 0 && (policy === 'always' || ms >= NEGLIGIBLE_MS)) {
        this.dormantMs = ms; this.catchup = { done: 0, total };
        if (policy === 'ask') this.dormantSince = since;
      }
    }
    this.sent = { frameAt: 0, frameTick: sim.tick, layersAt: 0, layersTick: sim.tick, measuresAt: 0, statTick: -1, statusAt: 0, graphTick: -1, cultureTick: -1 };
    this.viewCache.clear();
    this.nextAutosave = performance.now() + (this.o.autosaveMs ?? 20_000);
    for (const v of this.viewers) { v.primed = false; v.entity = v.community = v.cell = null; }
    for (const v of this.viewers) this.prime(v);
    this.resetClock();
  }

  private wall(): number { return (this.o.now ?? Date.now)(); }
  private snapshot(): Snapshot {
    const owedMs = this.dormantSince ? Math.max(0, this.wall() - this.dormantSince) : this.catchup ? (this.catchup.total - this.catchup.done) / BASELINE_TPS * 1000 : 0;
    let observer: unknown;
    this.guard(() => { observer = this.observer.serialize(); });
    return {
      format: 1, worldId: this.worldId, savedAt: this.wall(), running: this.running || this.catchup !== null, targetTps: this.targetTps, owedMs,
      sim: this.sim!.serialize(), observer,
    };
  }
  /** Changes whenever there is something new to store. */
  private key(): string {
    const s = this.sim!;
    return [this.worldId, s.tick, s.interventions.length, this.running, this.targetTps, this.catchup?.done, this.dormantSince].join();
  }
  /** Captures the state now; resolves true once it is stored. `quick` skips compression: the page asking may be about to vanish. */
  save(quick = false): Promise<boolean> {
    if (!this.sim || this.fault) return Promise.resolve(false);
    const key = this.key();
    if (key === this.savedKey && !this.storageError) return this.saving.then(() => !this.storageError);
    const t0 = performance.now(), id = this.worldId;
    let snap: Snapshot, bytes: Uint8Array;
    try { snap = this.snapshot(); bytes = freeze(snap); } catch (e) {
      // A state that cannot be written down must not take the running world with it.
      this.storageError = `Saving failed: ${text(e)}`; this.nextAutosave = t0 + (this.o.autosaveMs ?? 20_000);
      this.o.log?.(this.storageError); this.announce();
      return Promise.resolve(false);
    }
    const meta: WorldMeta = { worldId: id, seed: this.sim.cfg.seed, tick: this.sim.tick, population: this.population, savedAt: snap.savedAt, extinct: this.population === 0 };
    this.savedKey = key;
    // Capturing stops the world briefly; for a very large one, stretch the interval so that stays under ~5% of the time.
    this.nextAutosave = performance.now() + Math.max(this.o.autosaveMs ?? 20_000, (performance.now() - t0) * 20);
    this.savesPending++;
    const job = this.saving.then(async () => {
      try {
        await this.o.storage.save(id, meta, quick ? bytes : await compress(bytes));
        this.storageError = '';
        if (this.worldId === id) this.savedAt = snap.savedAt;
        return true;
      } catch (e) {
        this.storageError = `Saving failed: ${text(e)}`; this.savedKey = '';
        this.o.log?.(this.storageError);
        return false;
      } finally { this.savesPending--; if (!this.closed) this.announce(); }
    });
    this.saving = job;
    return job;
  }
  private async listWorlds(): Promise<WorldMeta[]> {
    const list = (await this.o.storage.list()).filter((m) => m.worldId !== this.worldId);
    if (this.sim) list.push({ worldId: this.worldId, seed: this.sim.cfg.seed, tick: this.sim.tick, population: this.population, savedAt: this.savedAt, extinct: this.population === 0 });
    return list.sort((a, b) => (a.worldId === this.worldId ? -1 : b.worldId === this.worldId ? 1 : b.savedAt - a.savedAt));
  }
  /** Stops the clock for good and stores the final state. */
  async shutdown(): Promise<boolean> {
    this.held++; // never released
    await this.queue;
    clearTimeout(this.timer);
    const ok = await this.save();
    this.closed = true; this.viewers.clear();
    return ok || this.sim === null;
  }

  /* ── clock ── */

  private active(): boolean {
    return this.sim !== null && !this.held && !this.fault && !this.dormantSince && (this.catchup !== null || this.stepsLeft > 0 || this.running);
  }
  private resetClock(): void {
    this.backlog = 0; this.meter = []; this.lastLoop = performance.now();
    if (this.sim) this.meter.push({ t: this.lastLoop, tick: this.sim.tick });
    this.schedule(0);
  }
  private schedule(ms: number): void {
    const mine = ++this.turn, go = (): void => { if (mine === this.turn) this.loop(); };
    clearTimeout(this.timer);
    if (ms <= 0) soon(go); else this.timer = setTimeout(go, ms);
  }

  private loop(): void {
    if (!this.active()) return;
    const sim = this.sim!, start = performance.now(), dt = (start - this.lastLoop) / 1000;
    this.lastLoop = start;
    const free = this.catchup !== null || this.stepsLeft > 0 || this.targetTps === 0;
    // Time that could not be simulated is dropped, not hidden: actualTps shows the shortfall.
    if (!free) this.backlog = Math.min(this.backlog + this.targetTps * dt, Math.max(1, this.targetTps * 2));
    const end = start + SLICE_MS;
    let ended = false;
    try {
      while (free || this.backlog >= 1) {
        sim.step(); this.guard(() => this.observer.afterStep());
        if (this.catchup) { if (++this.catchup.done >= this.catchup.total) { this.endCatchup(); ended = true; break; } }
        else if (this.stepsLeft) { if (--this.stepsLeft === 0) { ended = true; break; } }
        else if (!free) this.backlog--;
        if (performance.now() >= end) break;
      }
    } catch (e) {
      this.fault = `The simulation stopped on an internal error at tick ${sim.tick}: ${text(e)}. The last save is intact.`;
      this.o.log?.(e instanceof Error ? e.stack ?? this.fault : this.fault);
      this.stepsLeft = 0; this.running = false; this.endCatchup(); this.meter = [];
      this.announce();
      return;
    }
    this.measure();
    this.guard(() => this.emit(ended));
    if (ended) { this.resetClock(); this.announce(); if (!this.savesPending) void this.save(); return; }
    if (performance.now() >= this.nextAutosave && !this.savesPending) void this.save();
    this.schedule(free || this.backlog >= 1 ? 0 : Math.max(1, Math.min(100, (1 - this.backlog) / this.targetTps * 1000)));
  }

  private measure(): void {
    const m = this.meter, t = performance.now(), window = Math.max(3000, this.targetTps ? 5000 / this.targetTps : 0);
    if (!m.length || t - m[m.length - 1].t >= 200) m.push({ t, tick: this.sim!.tick });
    while (m.length > 2 && t - m[1].t > window) m.shift();
  }
  /** Ticks a second actually achieved over the last few seconds. */
  private actualTps(): number {
    if (!this.active() || this.meter.length === 0) return 0;
    const a = this.meter[0], dt = performance.now() - a.t;
    return dt < 100 ? 0 : (this.sim!.tick - a.tick) / dt * 1000;
  }

  /* ── reporting ── */

  private flushMeasures(): void {
    const obs = this.observer, s = this.sent;
    const rows = obs.statRows(s.statTick);
    if (rows.length) { s.statTick = rows[rows.length - 1][0]; this.all({ t: 'stats', keys: obs.statKeys, rows, reset: false }); }
    const g = obs.graph();
    if (g.tick !== s.graphTick) { s.graphTick = g.tick; this.all(g); }
    const c = obs.culture();
    if (c.tick !== s.cultureTick) { s.cultureTick = c.tick; this.all(c); }
    const entries = obs.newEntries();
    if (entries.length) this.all({ t: 'events', entries, more: true, backfill: false });
  }
  private emit(force = false): void {
    const sim = this.sim!, obs = this.observer, s = this.sent, now = performance.now();
    if (force || now - s.measuresAt >= EVERY.measures) { s.measuresAt = now; this.flushMeasures(); }
    if (force || (sim.tick !== s.layersTick && now - s.layersAt >= EVERY.layers)) {
      s.layersAt = now; s.layersTick = sim.tick;
      if (this.viewers.size) this.all(layersMsg(sim));
    }
    if (force || (sim.tick !== s.frameTick && now - s.frameAt >= (this.catchup ? EVERY.frameCatchup : EVERY.frame))) {
      s.frameAt = now; s.frameTick = sim.tick;
      const pulses = obs.takePulses();
      if (this.viewers.size) {
        // Frames index into the latest graph's communities, so a newer graph must arrive first.
        const g = obs.graph();
        if (g.tick !== s.graphTick) { s.graphTick = g.tick; this.all(g); }
        this.all(frameMsg(sim, obs));
        if (pulses.length) this.all({ t: 'pulse', tick: sim.tick, data: pulses.slice() });
      }
    }
    for (const v of this.viewers) this.sendViews(v, now);
    if (now - s.statusAt >= EVERY.status) this.announce();
  }
  private sendViews(v: Viewer, now: number): void {
    const obs = this.observer;
    if (v.entity !== null && this.due(v, 'entity', now)) { const id = v.entity; this.to(v, this.view(`e${id}`, () => ({ t: 'inspect', data: obs.entityView(id) }))); }
    if (v.community !== null && this.due(v, 'community', now)) { const id = v.community; this.to(v, this.view(`c${id}`, () => ({ t: 'community', data: obs.communityView(id) }))); }
    if (v.cell !== null && this.due(v, 'cell', now)) { const cell = v.cell; this.to(v, this.view(`p${cell}`, () => ({ t: 'cell', data: obs.cellView(cell) }))); }
  }
  private due(v: Viewer, k: keyof Viewer['sentAt'], now: number): boolean {
    if (v.sentAt[k] && now - v.sentAt[k] < EVERY[k]) return false;
    v.sentAt[k] = now;
    return true;
  }
  /** Several viewers looking at the same thing share one computed view per tick. */
  private view(key: string, make: () => HostMsg): HostMsg {
    if (this.viewTick !== this.sim!.tick) { this.viewCache.clear(); this.viewTick = this.sim!.tick; }
    let m = this.viewCache.get(key);
    if (!m) this.viewCache.set(key, m = make());
    return m;
  }
}
