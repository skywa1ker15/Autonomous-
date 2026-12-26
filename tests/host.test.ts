import { mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { makeConfig, type WorldConfig } from '../src/engine/config.ts';
import { decode, encode, fnv1a } from '../src/engine/core/codec.ts';
import { Rng } from '../src/engine/core/rng.ts';
import type { ISim, Intervention } from '../src/engine/types.ts';
import { serverUrl } from '../src/host/client.ts';
import { engine as real, type Engine, type IObserver } from '../src/host/engine.ts';
import type { ChronicleEntry, Command, HostMsg, StatusMsg } from '../src/host/protocol.ts';
import { DetachedStorage, MemoryStorage } from '../src/host/storage.ts';
import { BASELINE_TPS, catchUpTicks, MAX_CATCHUP_TICKS, WorldHost, type HostOptions } from '../src/host/WorldHost.ts';
import { FileStorage, lockDirectory } from '../src/server/FileStorage.ts';
import { createWorldServer, originAllowed, tokenMatches } from '../src/server/server.ts';

/* A miniature world: a stochastic body count and a number that depends on every step so far. */
const behaviour = { deadAt: Infinity, throwAt: Infinity, burnMs: 0, observerThrows: false, recordThrows: false, unwritable: false, pad: undefined as Uint8Array | undefined };
class Mini {
  cfg: WorldConfig; tick = 0; rng: Rng; x = 0; entities: unknown[]; byId = new Map(); nextId = 1; decisionsMade = 0;
  interventions: { tick: number; what: Intervention }[] = []; sink: ISim['sink'] = null; world: unknown;
  constructor(cfg: WorldConfig) {
    this.cfg = cfg; this.rng = new Rng(cfg.seed);
    this.entities = Array.from({ length: cfg.founders }, (_, i) => body(i + 1));
    const n = cfg.size ** 2, f = (): Float32Array => new Float32Array(n);
    this.world = {
      size: cfg.size, seaLevel: 0.3, height: f(), terrain: new Uint8Array(n), fresh: new Uint8Array(n), flora: [f(), f()], prey: f(), predators: f(), fertility: f(), moisture: f(),
      temperature: f().fill(15), minerals: [f()], fire: f(), wear: f(), piles: new Map(), structures: new Map(), marks: new Map(), climate: { season: 0, daylight: 1, storm: null },
    };
  }
  step(): void {
    if (this.tick >= behaviour.throwAt) throw new Error('boom');
    if (behaviour.burnMs) { const t = performance.now(); while (performance.now() - t < behaviour.burnMs); }
    this.x = this.x * 0.99 + this.rng.next();
    this.tick++;
    if (this.tick >= behaviour.deadAt) this.entities = [];
  }
  intervene(what: Intervention): void { this.interventions.push({ tick: this.tick, what }); this.x += 1; }
  serialize(): unknown { if (behaviour.unwritable) throw new Error('unwritable'); return { pad: behaviour.pad, cfg: this.cfg, tick: this.tick, x: this.x, rng: this.rng.getState(), n: this.entities.length, i: this.interventions }; }
  static restore(o: unknown): Mini {
    const s = o as { cfg: WorldConfig; tick: number; x: number; rng: Uint32Array; n: number; i: Mini['interventions'] };
    const m = new Mini(s.cfg);
    m.tick = s.tick; m.x = s.x; m.rng = new Rng(s.rng); m.interventions = s.i; m.entities = m.entities.slice(0, s.n);
    return m;
  }
  hash(): number { return fnv1a(encode(this.serialize())); }
}
const body = (id: number): unknown => ({ id, born: 0, cell: id, prevCell: id, health: 1, energy: 0.5, act: 1, actOther: -1, strain: -1, gestating: null, enacting: null, pheno: { lifespan: 10, r: 0.5, g: 0.5, b: 0.5 } });
class Watcher {
  rows: number[][] = []; log: ChronicleEntry[] = []; fresh: ChronicleEntry[] = []; statKeys = ['x']; sim: Mini;
  constructor(sim: Mini) { this.sim = sim; }
  onEvent(): void { /* the miniature world emits nothing */ }
  afterStep(): void {
    if (behaviour.observerThrows) throw new Error('blind');
    if (this.sim.tick % 10) return;
    this.rows.push([this.sim.tick, this.sim.x]);
    const e = { id: this.log.length, tick: this.sim.tick, kind: 'k', text: 't', actors: [], cell: -1, weight: 1 };
    this.log.push(e); this.fresh.push(e);
  }
  serialize(): unknown { if (behaviour.recordThrows) throw new Error('illegible'); return { rows: this.rows, log: this.log }; }
  statRows(since: number): number[][] { return this.rows.filter((r) => r[0] > since); }
  graph(): unknown { return { t: 'graph', tick: 0, communities: [], edges: new Int32Array(0) }; }
  culture(): unknown { return { t: 'culture', tick: 0, materials: [], practices: [], words: [], patterns: [] }; }
  newEntries(): ChronicleEntry[] { const f = this.fresh; this.fresh = []; return f; }
  chronicle(before: number, limit: number): unknown { const l = this.log.filter((e) => e.id < before); return { entries: l.slice(-limit), more: l.length > limit }; }
  takePulses(): Int32Array { return new Int32Array(0); }
  entityView(id: number): unknown { return { id, tick: this.sim.tick }; }
  communityView(): null { return null; }
  cellView(cell: number): unknown { return { cell }; }
  communityOf(): number { return -1; }
}
const mini: Engine = {
  create: (c) => new Mini(c) as unknown as ISim,
  restore: (s) => Mini.restore(s) as unknown as ISim,
  observe: (sim, s) => { const w = new Watcher(sim as unknown as Mini); if (s && !Array.isArray((s as Watcher).rows)) throw new Error('unknown record'); if (s) Object.assign(w, structuredClone(s)); return w as unknown as IObserver; },
};

const small: Partial<WorldConfig> = { size: 16, founders: 5, seed: 42 };
const gunzip = async (b: Uint8Array): Promise<Uint8Array> => new Uint8Array(await new Response(new Blob([b as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until(ok: () => unknown, ms = 5000): Promise<void> {
  const t = Date.now();
  while (!ok()) { if (Date.now() - t > ms) throw new Error(`timed out waiting for ${ok}`); await sleep(5); }
}
const hosts: WorldHost[] = [], dirs: string[] = [];
function open(o: Partial<HostOptions> = {}, operator = true) {
  const host = new WorldHost({ engine: mini, storage: new MemoryStorage(true), mode: 'browser', ...o });
  hosts.push(host);
  return { host, ...attach(host, operator) };
}
function attach(host: WorldHost, operator = true) {
  const got: HostMsg[] = [];
  const c = host.connect((m) => got.push(m), { operator });
  const errors = (): string[] => got.flatMap((m) => (m.t === 'status' && m.error ? [m.error] : []));
  return { got, c, send: (m: Command) => c.receive(m), errors, last: <T extends HostMsg['t']>(t: T) => got.filter((m) => m.t === t).at(-1) as Extract<HostMsg, { t: T }> | undefined };
}
const simOf = (h: WorldHost): ISim => (h as unknown as { sim: ISim }).sim;
const tempDir = (): string => { const d = mkdtempSync(join(tmpdir(), 'dsoul-')); dirs.push(d); return d; };
afterEach(async () => {
  Object.assign(behaviour, { deadAt: Infinity, throwAt: Infinity, burnMs: 0, observerThrows: false, recordThrows: false, unwritable: false, pad: undefined });
  for (const h of hosts.splice(0)) await h.shutdown();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
/** Opens a paused world and advances it exactly n ticks. */
async function advanced(n: number, o: Partial<HostOptions> = {}) {
  const w = open(o);
  w.send({ t: 'open', fallback: small }); w.send({ t: 'worlds' });
  await until(() => w.host.status().phase === 'running');
  w.send({ t: 'pause' });
  await step(w, n - w.host.status().tick);
  return w;
}
async function step(w: { host: WorldHost; send(c: Command): void }, n: number): Promise<void> {
  const goal = w.host.status().tick + n;
  w.send({ t: 'step', ticks: n });
  await until(() => w.host.status().tick === goal && w.host.status().phase !== 'running');
}

describe('persistence', () => {
  it('continues identically to a world that never stopped', async () => {
    const storage = new MemoryStorage(true);
    const a = await advanced(500, { storage });
    await a.host.shutdown();
    const b = open({ storage });
    b.send({ t: 'open', fallback: {} });
    await until(() => b.host.status().phase === 'paused');
    expect(b.host.status().worldId).toBe(a.host.status().worldId);
    expect(simOf(b.host).hash()).toBe(simOf(a.host).hash());
    await step(b, 700);
    const whole = mini.create(makeConfig(small));
    for (let i = 0; i < 1200; i++) whole.step();
    expect(simOf(b.host).hash()).toBe(whole.hash());
    expect(b.last('stats')!.keys).toEqual(['x']);
  });
  it('archives on genesis and can return to the earlier world', async () => {
    const w = await advanced(120), first = w.host.status(), h = simOf(w.host).hash();
    w.send({ t: 'genesis', config: { ...small, seed: 7 } });
    await until(() => w.host.status().worldId !== first.worldId);
    expect(w.host.status().config.seed).toBe(7);
    expect(w.host.status().worldId).toMatch(/^w-7-[a-z0-9]+$/);
    w.send({ t: 'worlds' });
    await until(() => w.last('worlds')?.list.length === 2);
    expect(w.last('worlds')!.list.find((m) => m.worldId === first.worldId)).toMatchObject({ tick: 120, seed: 42, population: 5, extinct: false });
    w.send({ t: 'load', worldId: first.worldId });
    await until(() => w.host.status().worldId === first.worldId);
    expect(simOf(w.host).hash()).toBe(h);
    w.send({ t: 'load', worldId: '../../etc/passwd' });
    w.send({ t: 'load', worldId: 'w-1-zzz' });
    await until(() => w.errors().length === 2);
    expect(w.host.status().worldId).toBe(first.worldId);
  });
  it('refuses a new world while the present one cannot be saved, unless asked twice', async () => {
    const storage = new MemoryStorage(true), w = await advanced(50, { storage }), id = w.host.status().worldId;
    await sleep(20);
    storage.save = async () => { throw new Error('quota'); };
    await step(w, 1);
    await until(() => !w.host.status().durable);
    storage.save = MemoryStorage.prototype.save;
    await step(w, 1);
    await until(() => w.host.status().durable);
    storage.save = async () => { throw new Error('quota'); };
    w.send({ t: 'intervene', what: { kind: 'rain', factor: 0.5 } });
    w.send({ t: 'genesis', config: small });
    await until(() => w.errors().some((e) => e.includes('was kept')));
    expect(w.host.status().worldId).toBe(id);
    w.send({ t: 'genesis', config: small });
    await until(() => w.host.status().worldId !== id);
  });
  it('exports and imports, validating first and never overwriting a stored world', async () => {
    const w = await advanced(80), id = w.host.status().worldId, h = simOf(w.host).hash();
    w.send({ t: 'export' });
    await until(() => w.last('export'));
    const file = w.last('export')!;
    expect(file.filename).toBe(`${id}-t80.dsoul`);
    for (const bad of [new Uint8Array(0), new Uint8Array([1, 2, 3]), file.data.slice(0, 100), encode({ hello: 1 }), encode({ format: 1, worldId: 'w-1-a', savedAt: 1, running: true, targetTps: 1, owedMs: 0, sim: {}, observer: {} })]) w.send({ t: 'import', data: bad });
    await until(() => w.errors().length === 5);
    expect(w.errors().every((e) => e.startsWith('Import refused'))).toBe(true);
    await step(w, 5);
    w.send({ t: 'import', data: file.data });
    await until(() => w.host.status().worldId !== id);
    expect(w.host.status().worldId.startsWith(id + '-')).toBe(true);
    expect(simOf(w.host).hash()).toBe(h);
    w.send({ t: 'load', worldId: id });
    await until(() => w.host.status().worldId === id);
    expect(w.host.status().tick).toBe(85);
  });
  it('reports honestly when nothing is durable', async () => {
    const w = open({ storage: new MemoryStorage(false) });
    w.send({ t: 'open', fallback: small });
    await until(() => w.host.status().phase === 'running');
    expect(w.host.status().durable).toBe(false);
  });
  it('a detached tab reads the shared store but never writes to it', async () => {
    const base = new MemoryStorage(true), a = await advanced(30, { storage: base });
    await a.host.shutdown();
    const before = (await base.list())[0], b = open({ storage: new DetachedStorage(base) });
    b.send({ t: 'open', fallback: small });
    await until(() => b.host.status().tick === 30);
    await step(b, 10);
    await b.host.save();
    expect(b.host.status().durable).toBe(false);
    expect((await base.list())[0]).toEqual(before);
  });
});

describe('damaged files', () => {
  it('falls back to the previous snapshot, then to a new world while keeping the files', async () => {
    const dir = tempDir(), a = await advanced(40, { storage: new FileStorage(dir) }), id = a.host.status().worldId;
    await a.host.save(); await step(a, 40); await a.host.shutdown();
    const file = join(dir, `${id}.dsoul`);
    truncateSync(file, 60);
    const b = open({ storage: new FileStorage(dir) });
    b.send({ t: 'open', fallback: small });
    await until(() => b.errors().some((e) => e.includes('continued from the previous one')));
    expect(b.host.status()).toMatchObject({ worldId: id });
    expect(b.host.status().tick).toBeLessThan(80);
    await b.host.shutdown();
    for (const f of [file, file + '.bak']) writeFileSync(f, 'garbage');
    const c = open({ storage: new FileStorage(dir) });
    await c.host.open(small);
    expect(c.errors().some((e) => e.includes('could not be read'))).toBe(true);
    expect(c.host.status().worldId).not.toBe(id);
    expect(readFileSync(file, 'utf8')).toBe('garbage');
  });
  it('keeps one process per directory and ignores stale locks', () => {
    const dir = tempDir(), release = lockDirectory(dir);
    expect(existsSync(join(dir, 'lock'))).toBe(true);
    release();
    writeFileSync(join(dir, 'lock'), '1 not-the-real-start-time');
    lockDirectory(dir)();
    const init = readFileSync('/proc/1/stat', 'utf8');
    writeFileSync(join(dir, 'lock'), `1 ${init.slice(init.lastIndexOf(')') + 2).split(' ')[19]}`);
    expect(() => lockDirectory(dir)).toThrow(/in use/);
  });
});

describe('stopped time', () => {
  it('converts elapsed time at the baseline rate and states the cap', () => {
    expect([catchUpTicks(0), catchUpTicks(-5000), catchUpTicks(1000), catchUpTicks(12_345), catchUpTicks(1e12)]).toEqual([0, 0, BASELINE_TPS, 123, MAX_CATCHUP_TICKS]);
  });
  async function stopped(ms: number, o: Partial<HostOptions> = {}, run = true) {
    const storage = new MemoryStorage(true);
    let now = 1_000_000;
    const a = await advanced(100, { storage, now: () => now });
    if (run) { a.send({ t: 'speed', tps: 0.001 }); a.send({ t: 'run' }); }
    await a.host.shutdown();
    now += ms;
    const b = open({ storage, now: () => now, ...o });
    b.send({ t: 'open', fallback: {} });
    await until(() => b.host.status().phase !== 'loading');
    return { b, storage, pass: (d: number) => { now += d; }, now: () => now };
  }
  it('offers, then really simulates, exactly the elapsed ticks', async () => {
    const { b } = await stopped(100_000);
    expect(b.host.status()).toMatchObject({ phase: 'dormant', dormantMs: 100_000, catchup: { done: 0, total: 1000 }, tick: 100 });
    await sleep(40);
    expect(b.host.status().tick).toBe(100);
    b.send({ t: 'catchup', accept: true });
    await until(() => b.host.status().phase === 'running');
    const whole = mini.create(makeConfig(small));
    for (let i = 0; i < 1100; i++) whole.step();
    expect(b.host.status()).toMatchObject({ tick: 1100, catchup: null, dormantMs: 0 });
    expect(simOf(b.host).hash()).toBe(whole.hash());
  });
  it('declining continues from where it stopped', async () => {
    const { b } = await stopped(3_600_000);
    b.send({ t: 'catchup', accept: false });
    expect(b.host.status()).toMatchObject({ phase: 'running', tick: 100, catchup: null });
  });
  it('can be cancelled part-way, by command or by pausing', async () => {
    for (const cmd of [{ t: 'catchup', accept: false }, { t: 'pause' }] as Command[]) {
      const { b } = await stopped(1e10);
      expect(b.host.status().catchup!.total).toBe(MAX_CATCHUP_TICKS);
      b.send({ t: 'catchup', accept: true });
      await until(() => b.host.status().tick > 200);
      b.send(cmd);
      expect(b.host.status()).toMatchObject({ phase: cmd.t === 'pause' ? 'paused' : 'running', catchup: null });
      expect(b.host.status().tick).toBeLessThan(MAX_CATCHUP_TICKS);
      b.host.shutdown();
    }
  });
  it('carries unsimulated time over when closed part-way', async () => {
    const { b, storage, pass, now } = await stopped(1e10);
    b.send({ t: 'catchup', accept: true });
    await until(() => b.host.status().catchup!.done > 100);
    const { done, total } = b.host.status().catchup!;
    await b.host.shutdown();
    pass(1000);
    const c = open({ storage, now });
    c.send({ t: 'open', fallback: {} });
    await until(() => c.host.status().phase === 'dormant');
    const left = c.host.status().catchup!.total;
    expect(left).toBeLessThanOrEqual(total - done + BASELINE_TPS);
    expect(left).toBeGreaterThan(total / 2);
  });
  it('asks nothing for a reload, a paused world, or a server told to continue; catches up when told to', async () => {
    expect((await stopped(5000)).b.host.status().phase).toBe('running');
    expect((await stopped(1e9, {}, false)).b.host.status().phase).toBe('paused');
    expect((await stopped(1e9, { catchUp: 'never' })).b.host.status().phase).toBe('running');
    const { b } = await stopped(10_000, { catchUp: 'always' });
    await until(() => b.host.status().tick >= 200);
  });
});

describe('clock', () => {
  it('holds the requested pace and stops completely when paused', async () => {
    const w = open({ tps: 100 });
    w.send({ t: 'open', fallback: small });
    await until(() => w.host.status().tick > 0);
    const t0 = w.host.status().tick, at = performance.now();
    await sleep(1500);
    const rate = (w.host.status().tick - t0) / (performance.now() - at) * 1000, s = w.host.status();
    expect(rate).toBeGreaterThan(90); expect(rate).toBeLessThan(110);
    expect(s.actualTps).toBeGreaterThan(85); expect(s.actualTps).toBeLessThan(115);
    const frames = w.got.filter((m) => m.t === 'frame').length;
    expect(frames).toBeLessThanOrEqual(20 * (performance.now() - at) / 1000 + 8);
    expect(w.got.filter((m) => m.t === 'layers').length).toBeLessThanOrEqual(4);
    w.send({ t: 'pause' });
    const tick = w.host.status().tick;
    await sleep(100);
    expect(w.host.status()).toMatchObject({ tick, phase: 'paused', actualTps: 0 });
  });
  it('reports the true speed when the machine cannot keep up, and stays responsive', async () => {
    behaviour.burnMs = 5;
    const w = open({ tps: 1000 });
    w.send({ t: 'open', fallback: small });
    await until(() => w.host.status().tick > 0);
    let worst = 0;
    for (let i = 0; i < 60; i++) { const t = performance.now(); await sleep(1); worst = Math.max(worst, performance.now() - t); }
    expect(worst).toBeLessThan(150);
    await sleep(400);
    expect(w.host.status()).toMatchObject({ targetTps: 1000 });
    expect(w.host.status().actualTps).toBeLessThan(205);
    expect(w.host.status().actualTps).toBeGreaterThan(40);
  });
  it('lets extinction stand', async () => {
    behaviour.deadAt = 30;
    const w = open({ tps: 0 });
    w.send({ t: 'open', fallback: small });
    await until(() => w.host.status().tick > 2000);
    expect(w.host.status().phase).toBe('extinct');
    expect(w.host.population).toBe(0);
    w.send({ t: 'pause' });
    const tick = w.host.status().tick;
    await sleep(40);
    expect(w.host.status()).toMatchObject({ phase: 'extinct', tick });
  });
  it('stops on an engine error and never saves the broken state', async () => {
    const storage = new MemoryStorage(true), w = await advanced(20, { storage, log: () => undefined });
    await w.host.save();
    const [good] = await storage.load(w.host.status().worldId);
    behaviour.throwAt = 25;
    w.send({ t: 'run' });
    await until(() => w.host.faulted);
    expect(w.host.status().error).toContain('boom');
    await w.host.shutdown();
    expect((await storage.load(w.host.status().worldId))[0]).toBe(good);
  });
  it('a failing observer cannot stop or change the world', async () => {
    behaviour.observerThrows = true;
    const w = await advanced(100, { log: () => undefined }), whole = mini.create(makeConfig(small));
    for (let i = 0; i < 100; i++) whole.step();
    expect(simOf(w.host).hash()).toBe(whole.hash());
    expect(w.host.status().error).toContain('Measurement failed');
  });
  it('survives a state that cannot be written, says so, and saves again when it can', async () => {
    const w = open({ tps: 0, autosaveMs: 5, log: () => undefined });
    w.send({ t: 'open', fallback: small });
    await until(() => w.host.status().tick > 0);
    // Autosave runs inside the clock, where an escaping exception would end the whole process.
    behaviour.unwritable = true;
    await until(() => w.host.status().error?.includes('unwritable'));
    const tick = w.host.status().tick;
    await until(() => w.host.status().tick > tick + 100);
    expect(w.host.status().durable).toBe(false);
    behaviour.unwritable = false;
    await until(() => w.host.status().durable);
  });
  it('saves the world even when its measurements cannot be written', async () => {
    const storage = new MemoryStorage(true), a = await advanced(60, { storage, log: () => undefined }), h = simOf(a.host).hash();
    behaviour.recordThrows = true;
    a.send({ t: 'speed', tps: 3 });
    await a.host.shutdown();
    behaviour.recordThrows = false;
    const b = open({ storage });
    b.send({ t: 'open', fallback: {} });
    await until(() => b.errors().some((e) => e.includes('observation begins anew')));
    expect(b.host.status().tick).toBe(60);
    expect(simOf(b.host).hash()).toBe(h);
  });
  it('continues a world whose measurements are unreadable, keeping the original files', async () => {
    const storage = new MemoryStorage(true), a = await advanced(60, { storage }), id = a.host.status().worldId, h = simOf(a.host).hash();
    await a.host.shutdown();
    const meta = (await storage.list())[0], snap = decode(await gunzip((await storage.load(id))[0])) as { observer: unknown };
    snap.observer = { fromAnotherVersion: true };
    const old = encode(snap);
    await storage.save(id, meta, old);
    const b = open({ storage });
    b.send({ t: 'open', fallback: {} });
    await until(() => b.errors().some((e) => e.includes('observation begins anew')));
    expect(simOf(b.host).hash()).toBe(h);
    const now = b.host.status().worldId;
    expect(now).not.toBe(id); expect(await storage.getLast()).toBe(now);
    expect((await storage.load(now)).length).toBe(1); expect((await storage.load(id))[0]).toBe(old);
    b.send({ t: 'import', data: old });
    await until(() => b.host.status().worldId !== now);
    expect(simOf(b.host).hash()).toBe(h);
  });
});

describe('viewers', () => {
  it('shows a newcomer the whole present state, then keeps inspections separate', async () => {
    const a = await advanced(300), b = attach(a.host);
    expect(b.got.map((m) => m.t).slice(0, 8)).toEqual(['status', 'terrain', 'layers', 'stats', 'graph', 'culture', 'events', 'frame']);
    expect(b.last('stats')).toMatchObject({ reset: true }); expect(b.last('stats')!.rows.length).toBe(30);
    expect(b.last('events')).toMatchObject({ backfill: true }); expect(b.last('events')!.entries.length).toBe(30);
    expect(a.got.flatMap((m) => (m.t === 'events' && !m.backfill ? m.entries : [])).length).toBe(30);
    a.send({ t: 'inspect', id: 1 }); b.send({ t: 'inspect', id: 2 });
    await step(a, 10);
    expect(a.last('inspect')!.data!.id).toBe(1); expect(b.last('inspect')!.data!.id).toBe(2);
    b.c.close();
    const n = b.got.length;
    await step(a, 10);
    expect(b.got.length).toBe(n);
  });
  it('rejects malformed commands without harm', async () => {
    const w = await advanced(10), tick = w.host.status().tick;
    const bad = [null, 7, {}, { t: 'nope' }, { t: 'speed', tps: NaN }, { t: 'speed', tps: -1 }, { t: 'step', ticks: 0.5 }, { t: 'genesis', config: { size: 1e9 } }, { t: 'genesis' }, { t: 'intervene', what: { kind: 'ignite', cell: 1e9 } }, { t: 'intervene', what: { kind: 'blight', species: 9, survive: 0 } }, { t: 'import', data: 'x' }];
    for (const b of bad) w.send(b as unknown as Command);
    expect(w.errors().length).toBe(bad.length);
    expect(w.host.status().tick).toBe(tick);
    expect(simOf(w.host).interventions.length).toBe(0);
  });
  it('lets read-only viewers look but not touch', async () => {
    const a = await advanced(10), b = attach(a.host, false), before = a.host.status();
    const forbidden: Command[] = [{ t: 'run' }, { t: 'pause' }, { t: 'step', ticks: 5 }, { t: 'speed', tps: 0 }, { t: 'genesis', config: {} }, { t: 'load', worldId: 'w-1-a' }, { t: 'import', data: new Uint8Array(1) }, { t: 'export' }, { t: 'save' }, { t: 'catchup', accept: true }, { t: 'intervene', what: { kind: 'rain', factor: 0 } }];
    for (const c of forbidden) b.send(c);
    expect(b.errors().filter((e) => e.startsWith('read-only')).length).toBe(forbidden.length);
    expect(a.errors()).toEqual([]);
    expect(a.host.status()).toMatchObject({ tick: before.tick, targetTps: before.targetTps, worldId: before.worldId });
    b.send({ t: 'inspectCell', cell: 3 }); b.send({ t: 'chronicle', before: 1e9, limit: 1 }); b.send({ t: 'worlds' });
    await until(() => b.last('worlds'));
    expect(b.last('cell')!.data!.cell).toBe(3); expect(b.last('events')!.entries.length).toBe(1);
  });
});

describe('the real engine', () => {
  const cfg: Partial<WorldConfig> = { seed: 11, size: 64, founders: 40 };
  it('is unaffected by being hosted, watched, saved to disk and reopened', async () => {
    const dir = tempDir(), a = open({ engine: real, storage: new FileStorage(dir), tps: 0 });
    a.send({ t: 'open', fallback: cfg });
    await until(() => a.host.status().phase === 'running');
    a.send({ t: 'inspect', id: 1 }); a.send({ t: 'inspectCell', cell: 5 });
    await until(() => a.host.status().tick > 300, 30_000);
    a.send({ t: 'pause' });
    await a.host.shutdown();
    const mid = a.host.status().tick, b = open({ engine: real, storage: new FileStorage(dir) });
    b.send({ t: 'open', fallback: {} });
    await until(() => b.host.status().phase !== 'loading');
    expect(b.host.status()).toMatchObject({ tick: mid, worldId: a.host.status().worldId });
    expect(simOf(b.host).hash()).toBe(simOf(a.host).hash());
    expect(b.last('events')!.entries).toEqual(attach(a.host).last('events')!.entries);
    b.send({ t: 'step', ticks: 400 });
    await until(() => b.host.status().tick === mid + 400, 30_000);
    const alone = real.create(makeConfig(cfg));
    for (let i = 0; i < mid + 400; i++) alone.step();
    expect(simOf(b.host).hash()).toBe(alone.hash());
    expect(b.errors()).toEqual([]); expect(a.errors()).toEqual([]);
  }, 90_000);
});

describe('server', () => {
  it('checks tokens and origins', () => {
    expect([tokenMatches('abc', 'abc'), tokenMatches('ab', 'abc'), tokenMatches(null, 'abc'), tokenMatches('', 'abc')]).toEqual([true, false, false, false]);
    const ok = (origin?: string, o = {}): boolean => originAllowed(origin, '10.0.0.2:8787', o);
    expect([ok(), ok('http://10.0.0.2:8787'), ok('http://localhost:5173'), ok('https://evil.net'), ok('null')]).toEqual([true, true, true, false, false]);
    expect(ok('https://evil.net', { operatorToken: 'x' })).toBe(true);
    expect([ok('https://a.io', { allowedOrigins: ['https://a.io'] }), ok('http://localhost:1', { allowedOrigins: ['https://a.io'] }), ok('https://z', { allowedOrigins: ['*'] })]).toEqual([true, false, true]);
  });
  it('does not mistake a foreign domain pointed at this address for its own page', () => {
    const own = (host: string): boolean => originAllowed(`http://${host}`, host, {});
    expect([own('evil.net:8787'), own('localhost.evil.net'), own('nas:8787'), own('nas.local:8787'), own('[fd00::1]:8787'), own('127.0.0.1:8787')]).toEqual([false, false, true, true, true, true]);
    expect(originAllowed('https://me.net', 'me.net', { allowedOrigins: ['https://me.net'] })).toBe(true);
  });
  it('lets a slow viewer finish a large export, and lets go of one that stopped', async () => {
    const pad = new Uint8Array(72 << 20), noise = new Uint32Array(pad.buffer), rng = new Rng(1);
    for (let i = 0; i < noise.length; i++) noise[i] = rng.next() * 2 ** 32; // incompressible
    const host = new WorldHost({ engine: mini, storage: new MemoryStorage(true), mode: 'server', tps: 50 });
    hosts.push(host);
    await host.open(small);
    const s = createWorldServer({ host, staticDir: '/nonexistent', goneMs: 600 });
    await new Promise<void>((r) => { s.http.listen(0, '127.0.0.1', r); });
    const ws = new WebSocket(`ws://127.0.0.1:${(s.http.address() as AddressInfo).port}/ws`);
    try {
      await new Promise((ok, fail) => { ws.on('open', ok); ws.on('error', fail); });
      const raw = (ws as unknown as { _socket: import('node:net').Socket })._socket;
      behaviour.pad = pad;
      ws.send(encode({ t: 'export' } satisfies Command));
      await until(() => raw.bytesRead > 1 << 20, 30_000);
      behaviour.pad = undefined;
      // Far slower than the world talks, for several times the patience of the server.
      for (const end = performance.now() + 2500; performance.now() < end;) { raw.pause(); await sleep(200); raw.resume(); await sleep(1); }
      expect(raw.bytesRead).toBeLessThan(64 << 20);
      expect(host.viewerCount).toBe(1);
      raw.pause();
      await until(() => host.viewerCount === 0, 5000);
    } finally { ws.terminate(); await s.close(); }
  }, 60_000);
  it('serves viewers, operators and files over a real socket', async () => {
    const dir = tempDir(), dist = join(dir, 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<p>hi'); writeFileSync(join(dist, 'assets', 'a.js'), '1'); writeFileSync(join(dir, 'secret'), 'no');
    symlinkSync(join(dir, 'secret'), join(dist, 'link'));
    const host = new WorldHost({ engine: mini, storage: new MemoryStorage(true), mode: 'server', tps: 50 });
    hosts.push(host);
    await host.open(small);
    const s = createWorldServer({ host, staticDir: dist, operatorToken: 'correct horse battery' });
    await new Promise<void>((r) => { s.http.listen(0, '127.0.0.1', r); });
    const { port } = s.http.address() as AddressInfo;
    try {
      const get = (path: string): Promise<{ status: number; body: string; location?: string }> => new Promise((ok, fail) => {
        request({ port, path, host: '127.0.0.1' }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => ok({ status: r.statusCode!, body: b, location: r.headers.location })); }).on('error', fail).end();
      });
      expect(JSON.parse((await get('/health')).body)).toMatchObject({ ok: true, phase: 'running', population: 5 });
      expect(await get('/')).toMatchObject({ status: 302, location: './?server=.%2Fws' });
      expect(await get('/?server=./ws')).toMatchObject({ status: 200, body: '<p>hi' });
      expect((await get('/assets/a.js')).body).toBe('1');
      for (const p of ['/../secret', '/%2e%2e/secret', '/..%2fsecret', '/link', '/assets', '/%00', '/%zz', '//etc/passwd']) expect((await get(p)).status).toBe(404);

      const dial = async (query: string) => {
        const got: HostMsg[] = [], ws = new WebSocket(`ws://127.0.0.1:${port}/ws${query}`);
        let code = 0;
        ws.on('message', (d) => got.push(decode(d as Buffer) as HostMsg)); ws.on('close', (c) => { code = c; });
        await new Promise((ok, fail) => { ws.on('open', ok); ws.on('error', fail); });
        return { got, ws, send: (c: Command) => ws.send(encode(c)), status: () => got.filter((m): m is StatusMsg => m.t === 'status'), code: () => code };
      };
      const eve = await dial('?token=wrong'), op = await dial('?token=correct%20horse%20battery');
      eve.send({ t: 'pause' });
      await until(() => eve.status().some((m) => m.error?.startsWith('read-only')));
      expect(host.status().phase).toBe('running');
      op.send({ t: 'pause' });
      await until(() => eve.status().at(-1)?.phase === 'paused');
      await until(() => op.got.some((m) => m.t === 'terrain') && eve.got.some((m) => m.t === 'frame'));
      op.ws.send(new Uint8Array([1, 2, 3]));
      await until(() => op.code() === 1003);
      eve.ws.send(new Uint8Array(100_000));
      await until(() => eve.code() === 1009);
      await until(() => host.viewerCount === 0);
      const flood = await dial('');
      for (let i = 0; i < 200; i++) flood.send({ t: 'worlds' });
      await until(() => flood.code() === 1008);
      await expect(dial('/nowhere')).rejects.toThrow('404');
    } finally { await s.close(); }
  });
  it('derives the server address from the page address', () => {
    expect(serverUrl('https://me.github.io/soul/')).toBeNull();
    expect(serverUrl('https://me.github.io/soul/?server=wss://box.net')).toBe('wss://box.net/ws');
    expect(serverUrl('https://me.github.io/soul/?server=https://box.net/a/ws&token=t%26')).toBe('wss://box.net/a/ws?token=t%26');
    expect(serverUrl('http://box:8787/?server=./ws')).toBe('ws://box:8787/ws');
    expect(serverUrl('https://box/soul/?server=.%2Fws')).toBe('wss://box/soul/ws');
  });
});
