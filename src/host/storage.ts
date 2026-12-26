import type { WorldsMsg } from './protocol.ts';

export type WorldMeta = WorldsMsg['list'][number];

/** Where snapshots live. Every method may reject; the host then reports `durable: false`. */
export interface Storage {
  /** false when nothing written here outlives the process */
  readonly durable: boolean;
  list(): Promise<WorldMeta[]>;
  /** Candidate snapshots, best first. Later ones are older copies to fall back on if the first is damaged. */
  load(id: string): Promise<Uint8Array[]>;
  save(id: string, meta: WorldMeta, bytes: Uint8Array): Promise<void>;
  getLast(): Promise<string | null>;
  setLast(id: string): Promise<void>;
}

/** World ids become file names and storage keys, so nothing else is accepted. */
export const isWorldId = (id: unknown): id is string => typeof id === 'string' && /^w-[a-z0-9]+(-[a-z0-9]+){1,3}$/.test(id) && id.length <= 64;

export class MemoryStorage implements Storage {
  readonly durable: boolean;
  private worlds = new Map<string, { meta: WorldMeta; bytes: Uint8Array }>();
  private last: string | null = null;
  constructor(durable = false) { this.durable = durable; }
  async list(): Promise<WorldMeta[]> { return [...this.worlds.values()].map((w) => w.meta); }
  async load(id: string): Promise<Uint8Array[]> { const w = this.worlds.get(id); return w ? [w.bytes] : []; }
  async save(id: string, meta: WorldMeta, bytes: Uint8Array): Promise<void> { this.worlds.set(id, { meta, bytes }); }
  async getLast(): Promise<string | null> { return this.last; }
  async setLast(id: string): Promise<void> { this.last = id; }
}

/** Reads through to `base` but keeps every write in memory: for a tab that does not own the stored world. */
export class DetachedStorage extends MemoryStorage {
  private base: Storage;
  constructor(base: Storage) { super(false); this.base = base; }
  override async list(): Promise<WorldMeta[]> {
    const own = await super.list(), ids = new Set(own.map((m) => m.worldId));
    return [...own, ...(await this.base.list()).filter((m) => !ids.has(m.worldId))];
  }
  override async load(id: string): Promise<Uint8Array[]> { return [...await super.load(id), ...await this.base.load(id)]; }
  override async getLast(): Promise<string | null> { return (await super.getLast()) ?? this.base.getLast(); }
}

const done = <T>(r: IDBRequest<T>): Promise<T> => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

export class IndexedDbStorage implements Storage {
  readonly durable = true;
  private db: IDBDatabase;
  private constructor(db: IDBDatabase) {
    this.db = db;
    // Let a newer build upgrade the schema instead of blocking it; later calls here then reject cleanly.
    db.onversionchange = () => db.close();
  }

  /** Rejects when storage is blocked (private mode, sandboxed frame) or does not answer. */
  static open(timeoutMs = 4000): Promise<IndexedDbStorage> {
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('storage did not respond')), timeoutMs);
      const r = indexedDB.open('digital-soul', 1);
      r.onupgradeneeded = () => { for (const s of ['meta', 'data', 'state']) r.result.createObjectStore(s); };
      r.onsuccess = () => { clearTimeout(timer); ok(new IndexedDbStorage(r.result)); };
      r.onerror = () => { clearTimeout(timer); fail(r.error); };
    });
  }
  private write(stores: string[], fn: (tx: IDBTransaction) => void): Promise<void> {
    return new Promise((ok, fail) => {
      const tx = this.db.transaction(stores, 'readwrite', { durability: 'strict' });
      tx.oncomplete = () => ok();
      tx.onerror = tx.onabort = () => fail(tx.error ?? new Error('storage write aborted'));
      fn(tx);
    });
  }
  async list(): Promise<WorldMeta[]> { return done(this.db.transaction('meta').objectStore('meta').getAll() as IDBRequest<WorldMeta[]>); }
  async load(id: string): Promise<Uint8Array[]> {
    const b = await done(this.db.transaction('data').objectStore('data').get(id) as IDBRequest<Uint8Array | undefined>);
    return b ? [b] : [];
  }
  /** One transaction: a snapshot and its description appear together or not at all. */
  async save(id: string, meta: WorldMeta, bytes: Uint8Array): Promise<void> {
    await this.write(['meta', 'data'], (tx) => { tx.objectStore('meta').put(meta, id); tx.objectStore('data').put(bytes, id); });
  }
  async getLast(): Promise<string | null> {
    return (await done(this.db.transaction('state').objectStore('state').get('last') as IDBRequest<string | undefined>)) ?? null;
  }
  async setLast(id: string): Promise<void> { await this.write(['state'], (tx) => { tx.objectStore('state').put(id, 'last'); }); }
}
