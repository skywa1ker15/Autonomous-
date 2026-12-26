import type {
  CellInspectMsg, ChronicleEntry, Command, CommunityInspectMsg, CultureMsg, EntityView, FrameMsg, GraphMsg, HostMsg, StatusMsg, WorldsMsg,
} from '../host/protocol.ts';
import { DEFAULT_CONFIG } from '../engine/config.ts';
import { schedule } from './dom.ts';
import type { Lens, Overlay, Target } from './view.ts';

/** What the interface holds at most. The world keeps fewer; without a limit a page left open at full speed would grow until it failed. */
const ROWS_HELD = 6000, ROWS_FINE = 1500, ENTRIES_HELD = 9000;
/** Never dropped to make room, as in the world's own record. */
const KEPT = new Set(['first', 'intervention', 'extinction', 'limit', 'extreme']);

/** Column store for measured history. */
export class Series {
  keys: string[] = [];
  ticks: number[] = [];
  cols = new Map<string, number[]>();
  version = 0;

  ingest(keys: string[], rows: number[][], reset: boolean): void {
    if (reset || keys.join() !== this.keys.join()) {
      this.keys = keys.slice(); this.ticks = [];
      this.cols = new Map(keys.map((k) => [k, []]));
    }
    const cols = this.keys.map((k) => this.cols.get(k)!);
    for (const r of rows) {
      const n = this.ticks.length;
      if (n && r[0] <= this.ticks[n - 1]) {
        // The same sample re-sent, or corrected in place; anything older is already held.
        if (r[0] === this.ticks[n - 1]) cols.forEach((c, i) => { c[n - 1] = r[i + 1]; });
        continue;
      }
      this.ticks.push(r[0]);
      cols.forEach((c, i) => c.push(r[i + 1]));
    }
    if (this.ticks.length > ROWS_HELD) this.compact();
    this.version++;
  }
  /** Stretch of time sample i stands for: it describes the interval that ends at it. */
  covers(i: number): number { return this.ticks[i] - (this.ticks[i - 1] ?? 0); }
  /** Longest stretch any one sample averages over, or 0 while all are as they were taken. */
  coarsest(): number {
    const n = this.ticks.length;
    let most = 0;
    for (let i = 1; i < n; i++) most = Math.max(most, this.covers(i));
    most = Math.max(most, this.covers(0));
    return n > 1 && most > this.covers(n - 1) * 1.5 ? most : 0;
  }
  /** Merges neighbours into their time-weighted mean, the finest first, so that all of the past keeps an even grain. The latest stay as taken. */
  private compact(): void {
    const n = this.ticks.length, old = n - ROWS_FINE;
    let grain = Infinity;
    for (let i = 1; i < old; i++) grain = Math.min(grain, this.covers(i));
    // each group is [first, last] of the samples that become one
    let groups: [number, number][] = [];
    do {
      grain *= 2; groups = [];
      for (let i = 0; i < old; i++) {
        const g = groups[groups.length - 1];
        if (g && this.ticks[i] - (this.ticks[g[0] - 1] ?? 0) <= grain) g[1] = i; else groups.push([i, i]);
      }
    } while (groups.length > ROWS_HELD / 2);
    for (const [k, c] of this.cols) {
      const out = groups.map(([p, q]) => { let s = 0, w = 0; for (let i = p; i <= q; i++) { const d = this.covers(i) || 1; s += c[i] * d; w += d; } return s / w; });
      this.cols.set(k, out.concat(c.slice(old)));
    }
    this.ticks = groups.map(([, q]) => this.ticks[q]).concat(this.ticks.slice(old));
  }
  get length(): number { return this.ticks.length; }
  col(k: string): number[] | undefined { return this.cols.get(k); }
  last(k: string): number | undefined { const c = this.cols.get(k); return c?.[c.length - 1]; }
  /** First index with tick ≥ t. */
  lower(t: number): number {
    let lo = 0, hi = this.ticks.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.ticks[m] < t) lo = m + 1; else hi = m; }
    return lo;
  }
  nearest(t: number): number {
    const i = this.lower(t), n = this.ticks.length;
    if (i <= 0) return n ? 0 : -1;
    if (i >= n) return n - 1;
    return t - this.ticks[i - 1] <= this.ticks[i] - t ? i - 1 : i;
  }
}

/** Chronicle entries held by the interface, ascending by id. */
export class Log {
  entries: ChronicleEntry[] = [];
  more = false;
  loading = false;
  version = 0;
  private ids = new Set<number>();

  ingest(list: ChronicleEntry[], more: boolean, backfill: boolean): void {
    const fresh = list.filter((e) => !this.ids.has(e.id));
    for (const e of fresh) this.ids.add(e.id);
    if (fresh.length) this.entries = [...this.entries, ...fresh].sort((a, b) => a.id - b.id);
    if (this.entries.length > ENTRIES_HELD) this.prune();
    if (backfill || !this.version) { this.more = more; this.loading = false; }
    this.version++;
  }
  /** Drops the least rare from the older half, as the observer does. */
  private prune(): void {
    const old = this.entries.slice(0, this.entries.length >> 1), loose = old.filter((e) => !KEPT.has(e.kind)), over = this.entries.length - ENTRIES_HELD + ENTRIES_HELD / 10;
    const gone = new Set((loose.length > over ? loose : old).sort((a, b) => a.weight - b.weight || a.id - b.id).slice(0, over).map((e) => e.id));
    this.entries = this.entries.filter((e) => !gone.has(e.id));
    for (const id of gone) this.ids.delete(id);
  }
}

export type Selection = { kind: 'entity'; id: number } | { kind: 'community'; id: number } | { kind: 'cell'; cell: number };
export type Book = 'chronicle' | 'culture' | 'measures' | 'worlds' | 'intervene';
export type Topic = 'status' | 'frame' | 'graph' | 'culture' | 'stats' | 'log' | 'selection' | 'inspect' | 'link' | 'range' | 'cursor' | 'book' | 'lens' | 'worlds' | 'follow';
export type LinkState = 'connecting' | 'open' | 'lost';

export class State {
  link: LinkState = 'connecting';
  status: StatusMsg | null = null;
  frame: FrameMsg | null = null;
  graph: GraphMsg | null = null;
  culture: CultureMsg | null = null;
  worlds: WorldsMsg['list'] | null = null;
  stats = new Series();
  log = new Log();
  /** null = asked for, nothing back yet; undefined data = no record */
  entity: { id: number; data: EntityView | null; answered: boolean } | null = null;
  community: { id: number; data: CommunityInspectMsg['data']; answered: boolean } | null = null;
  place: { cell: number; data: CellInspectMsg['data'] } | null = null;
  selection: Selection | null = null;
  book: Book | null = null;
  lens: Lens = 'natural';
  overlays: Record<Overlay, boolean> = { ties: false, communities: false, events: false, names: false };
  follow = false;
  /** Shown time window in ticks; null = all of history. */
  range: [number, number] | null = null;
  /** Tick under the reader's cursor, on any time axis. */
  cursor: number | null = null;
  /** Estimated from consecutive frames: is the seasonal warmth rising? */
  seasonRising: boolean | null = null;

  /** Kept apart from `status`: a refusal is said once and the next status may arrive before the next frame is drawn. */
  error: { text: string; at: number; n: number } | null = null;
  /** Part of every row key taken from the world's own numbering: another world counts from one again. */
  epoch = 0;

  private subs = new Map<Topic, Set<() => void>>();

  /** Runs at most once a frame, however many of the topics change. */
  on(topics: Topic[], fn: () => void): void {
    const run = (): void => schedule(fn);
    for (const t of topics) { let set = this.subs.get(t); if (!set) this.subs.set(t, set = new Set()); set.add(run); }
  }
  emit(t: Topic): void { for (const f of this.subs.get(t) ?? []) f(); }

  get config() { return this.status?.config ?? DEFAULT_CONFIG; }
  get tick(): number { return Math.max(this.frame?.tick ?? 0, this.status?.tick ?? 0); }
  /** Window actually on screen. */
  window(): [number, number] {
    const t = this.stats.ticks;
    // Ends at the last sample, not the present tick, so what is drawn and what is pointed at agree between samples.
    return this.range ?? (t.length > 1 ? [0, t[t.length - 1]] : [0, Math.max(this.tick, 1)]);
  }
  population(): number { return this.frame?.n ?? this.stats.last('population') ?? 0; }

  private forget(): void {
    this.epoch++;
    this.frame = null; this.graph = null; this.culture = null;
    this.stats = new Series(); this.log = new Log();
    this.entity = null; this.community = null; this.place = null; this.selection = null;
    this.range = null; this.cursor = null; this.follow = false; this.seasonRising = null;
    for (const t of ['frame', 'graph', 'culture', 'stats', 'log', 'selection', 'inspect', 'range', 'cursor', 'follow'] as Topic[]) this.emit(t);
  }

  handle(m: HostMsg): void {
    switch (m.t) {
      case 'status':
        if (this.status && this.status.worldId && m.worldId && this.status.worldId !== m.worldId) this.forget();
        // The same world back at an earlier tick (an older save was reopened): what was recorded after it is not its history.
        else if (this.status && m.tick < this.status.tick) { this.epoch++; this.log = new Log(); this.stats = new Series(); this.emit('log'); this.emit('stats'); }
        if (m.error) this.error = { text: m.error, at: Date.now(), n: (this.error?.n ?? 0) + 1 };
        this.status = m; this.emit('status'); break;
      case 'frame': {
        const p = this.frame;
        // Meaningless when frames are further apart than a season.
        if (p && m.tick > p.tick && m.season !== p.season) this.seasonRising = m.tick - p.tick < this.config.ticksPerDay * this.config.daysPerYear / 8 ? m.season > p.season : null;
        this.frame = m; this.emit('frame'); break;
      }
      case 'graph': this.graph = m; this.emit('graph'); break;
      case 'culture': this.culture = m; this.emit('culture'); break;
      case 'stats': this.stats.ingest(m.keys, m.rows, m.reset); this.emit('stats'); break;
      case 'events': this.log.ingest(m.entries, m.more, m.backfill); this.emit('log'); break;
      case 'worlds': this.worlds = m.list; this.emit('worlds'); break;
      case 'inspect':
        if (this.entity && (!m.data || m.data.id === this.entity.id)) {
          // A null after real data means the engine has let the record go; keep the last thing it said.
          if (m.data || !this.entity.data) this.entity.data = m.data;
          this.entity.answered = true; this.emit('inspect');
        }
        break;
      case 'community':
        if (this.community && (!m.data || m.data.id === this.community.id)) {
          if (m.data || !this.community.data) this.community.data = m.data;
          this.community.answered = true; this.emit('inspect');
        }
        break;
      case 'cell':
        if (this.place && m.data && m.data.cell === this.place.cell) { this.place.data = m.data; this.emit('inspect'); }
        break;
    }
  }
}

export interface BookDetail { material?: number; practice?: number; begin?: boolean }
/** Everything a panel may ask the rest of the interface to do. */
export interface Ctx {
  state: State;
  send(c: Command): void;
  select(s: Selection | null, focus?: boolean): void;
  setFollow(on: boolean): void;
  focus(t: Target): void;
  openBook(b: Book | null, detail?: BookDetail): void;
  setRange(r: [number, number] | null): void;
  setCursor(t: number | null): void;
  setLens(l: Lens): void;
  setOverlay(o: Overlay, on: boolean): void;
  announce(text: string): void;
}
