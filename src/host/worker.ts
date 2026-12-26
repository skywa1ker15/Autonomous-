/** Browser entry: the world lives in this worker and exists only while the page is open. */
import { engine } from './engine.ts';
import type { Command, HostMsg } from './protocol.ts';
import { DetachedStorage, IndexedDbStorage, MemoryStorage, type Storage } from './storage.ts';
import { transferables } from './views.ts';
import { WorldHost } from './WorldHost.ts';

declare const self: DedicatedWorkerGlobalScope;

/** Two tabs saving the same world would overwrite each other, so only the holder of this lock writes. */
async function ownStorage(): Promise<boolean> {
  if (!('locks' in navigator)) return true;
  // A page being reloaded may take a moment to release its predecessor's lock.
  for (let attempt = 0; attempt < 8; attempt++) {
    const got = await new Promise<boolean>((ok) => {
      navigator.locks.request('digital-soul-world', { ifAvailable: true }, (lock) => {
        ok(lock !== null);
        return lock ? new Promise<void>(() => undefined) : undefined; // held until the worker ends
      }).catch(() => ok(true));
    });
    if (got) return true;
    await new Promise((r) => { setTimeout(r, 200); });
  }
  return false;
}

async function openStorage(): Promise<{ storage: Storage; notice?: string }> {
  try {
    const db = await IndexedDbStorage.open();
    if (await ownStorage()) return { storage: db };
    return { storage: new DetachedStorage(db), notice: 'This world is already open in another tab. This copy goes its own way and is not saved.' };
  } catch { return { storage: new MemoryStorage() }; }
}

const ready = openStorage().then(({ storage, notice }) => {
  const host = new WorldHost({ engine, storage, mode: 'browser', catchUp: 'ask', notice, log: (s) => console.warn(s) });
  return host.connect((m: HostMsg) => self.postMessage(m, transferables(m)));
});
self.onmessage = (e: MessageEvent<Command>) => { void ready.then((c) => c.receive(e.data)); };
