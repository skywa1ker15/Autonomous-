import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { open, readdir, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { isWorldId, type Storage, type WorldMeta } from '../host/storage.ts';

const orNull = (e: NodeJS.ErrnoException): null => { if (e.code === 'ENOENT') return null; throw e; };

/**
 * One directory per server: `<id>.dsoul` (snapshot), `<id>.dsoul.bak` (the one before it),
 * `<id>.json` (description), `last` (current world id).
 */
export class FileStorage implements Storage {
  readonly durable = true;
  private dir: string;
  constructor(dir: string) { this.dir = dir; mkdirSync(dir, { recursive: true }); }

  private path(id: string, ext: string): string {
    if (!isWorldId(id)) throw new Error('invalid world id');
    return join(this.dir, id + ext);
  }
  private async syncDir(): Promise<void> {
    // Directory fsync makes the renames themselves durable; some platforms do not support it.
    try { const d = await open(this.dir, 'r'); try { await d.sync(); } finally { await d.close(); } } catch { /* unsupported */ }
  }
  private async writeAtomic(path: string, data: Uint8Array | string, keepPrevious = false): Promise<void> {
    const tmp = path + '.tmp', f = await open(tmp, 'w', 0o600);
    try { await f.writeFile(data); await f.sync(); } finally { await f.close(); }
    if (keepPrevious) await rename(path, path + '.bak').catch(orNull);
    await rename(tmp, path);
    await this.syncDir();
  }
  async list(): Promise<WorldMeta[]> {
    const out: WorldMeta[] = [];
    for (const f of await readdir(this.dir)) {
      if (!f.endsWith('.json') || !isWorldId(f.slice(0, -5))) continue;
      try { out.push(JSON.parse(await readFile(join(this.dir, f), 'utf8')) as WorldMeta); } catch { /* an unreadable description hides the entry, never the data */ }
    }
    return out;
  }
  async load(id: string): Promise<Uint8Array[]> {
    const p = this.path(id, '.dsoul'), out: Uint8Array[] = [];
    // `.tmp` is complete and newest only if we died between the two renames, i.e. when the main file is missing.
    for (const f of [p, p + '.tmp', p + '.bak']) { const b = await readFile(f).catch(orNull); if (b) out.push(b); }
    return out;
  }
  async save(id: string, meta: WorldMeta, bytes: Uint8Array): Promise<void> {
    await this.writeAtomic(this.path(id, '.dsoul'), bytes, true);
    await this.writeAtomic(this.path(id, '.json'), JSON.stringify(meta));
  }
  async getLast(): Promise<string | null> {
    const s = (await readFile(join(this.dir, 'last'), 'utf8').catch(orNull))?.trim();
    return isWorldId(s) ? s : null;
  }
  async setLast(id: string): Promise<void> { if (!isWorldId(id)) throw new Error('invalid world id'); await this.writeAtomic(join(this.dir, 'last'), id); }
}

/** pid plus kernel start time, because pids are reused after a reboot or container restart. null = not running. */
function identify(pid: number): string | null {
  try { process.kill(pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EPERM') return null; }
  let started = '?';
  try { const s = readFileSync(`/proc/${pid}/stat`, 'utf8'); const f = s.slice(s.lastIndexOf(')') + 2).split(' '); if (f[0] === 'Z') return null; started = f[19]; } catch { /* not Linux */ }
  return `${pid} ${started}`;
}

/** Two servers writing the same directory would silently overwrite each other's history. Returns a release function. */
export function lockDirectory(dir: string): () => void {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'lock');
  let held = '';
  try { held = readFileSync(path, 'utf8').trim(); } catch { /* unlocked */ }
  const pid = parseInt(held, 10);
  if (pid > 0 && pid !== process.pid && identify(pid) === held) throw new Error(`${dir} is in use by process ${pid}`);
  writeFileSync(path, identify(process.pid)!);
  return () => rmSync(path, { force: true });
}
