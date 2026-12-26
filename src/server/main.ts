/** Always-on world. Configuration is by environment variables; see docs/DEPLOY.md. */
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { engine } from '../host/engine.ts';
import { WorldHost } from '../host/WorldHost.ts';
import { FileStorage, lockDirectory } from './FileStorage.ts';
import { createWorldServer } from './server.ts';

const env = process.env;
function number(name: string, lo: number, hi: number, whole = false): number | undefined {
  const s = env[name];
  if (s === undefined || s.trim() === '') return undefined;
  const v = Number(s);
  if (!(v >= lo && v <= hi) || (whole && !Number.isInteger(v))) throw new Error(`${name} must be ${whole ? 'a whole number' : 'a number'} from ${lo} to ${hi}`);
  return v;
}
const log = (s: string): void => console.log(`${new Date().toISOString()} ${s}`);

async function main(): Promise<void> {
  const port = number('PORT', 0, 65535, true) ?? 8787, bind = env.HOST || '127.0.0.1';
  const seed = number('SEED', 0, 0xffffffff, true), tps = number('SPEED', 0, 100_000);
  const dir = resolve(env.DATA_DIR || './data'), token = env.OPERATOR_TOKEN || undefined;
  const origins = env.ALLOWED_ORIGINS?.split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  if (token && token.length < 16) throw new Error('OPERATOR_TOKEN must have at least 16 characters');

  const release = lockDirectory(dir);
  process.on('exit', release);
  const host = new WorldHost({
    engine, storage: new FileStorage(dir), mode: 'server', forceTps: tps, catchUp: env.CATCHUP === '1' ? 'always' : 'never', log,
  });
  await host.open(seed === undefined ? {} : { seed });
  const s = host.status();
  log(`world ${s.worldId}: tick ${s.tick}, population ${host.population}, ${s.phase}${s.catchup ? ` (${s.catchup.total} ticks)` : ''}, data in ${dir}`);

  const server = createWorldServer({
    host, operatorToken: token, allowedOrigins: origins?.length ? origins : undefined, maxViewers: number('MAX_VIEWERS', 1, 100_000, true),
    staticDir: fileURLToPath(new URL('../../dist', import.meta.url)),
  });
  let stopping = false;
  const stop = (why: string): void => {
    if (stopping) { log('stopping without waiting for the save'); process.exit(1); }
    stopping = true;
    log(`${why}: saving and stopping`);
    // The world is stored first; closing connections politely matters less.
    host.shutdown().then(async (ok) => { await server.close(); log(ok ? 'saved' : 'THE FINAL SAVE FAILED'); process.exit(ok ? 0 : 1); }, (e) => { console.error(e); process.exit(1); });
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
  server.http.on('error', (e) => { console.error(`cannot listen: ${e.message}`); void host.shutdown().finally(() => process.exit(1)); });
  server.http.listen(port, bind, () => {
    const a = server.http.address();
    log(`listening on http://${bind.includes(':') ? `[${bind}]` : bind}:${typeof a === 'object' && a ? a.port : port}`);
    if (!token && !['127.0.0.1', '::1', 'localhost'].includes(bind)) log('WARNING: OPERATOR_TOKEN is not set, so anyone who can reach this port can change or replace the world');
  });
}
main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
