import { decode, encode } from '../engine/core/codec.ts';

/** Everything needed to continue a world exactly where it stopped, plus how it was being run. */
export interface Snapshot {
  format: 1;
  worldId: string;
  savedAt: number;
  running: boolean;
  targetTps: number;
  /** Stopped time the operator had accepted, or not yet decided about, that is still unsimulated. */
  owedMs: number;
  sim: unknown;
  observer: unknown;
}

/** Far above any real world; stops a small hostile file from inflating until memory runs out. */
const MAX_UNPACKED = 1 << 30;

async function pipe(b: Uint8Array, through: ReadableWritablePair<Uint8Array, BufferSource>, max: number): Promise<Uint8Array> {
  const reader = new Blob([b as Uint8Array<ArrayBuffer>]).stream().pipeThrough(through).getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel(); throw new Error('snapshot is implausibly large'); }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let p = 0;
  for (const x of parts) { out.set(x, p); p += x.length; }
  return out;
}

/** Synchronous, so the captured state is the state between two ticks. */
export const freeze = (s: Snapshot): Uint8Array => encode(s);

export async function compress(b: Uint8Array): Promise<Uint8Array> {
  return typeof CompressionStream === 'undefined' ? b : pipe(b, new CompressionStream('gzip') as ReadableWritablePair<Uint8Array, BufferSource>, Infinity);
}

/** Accepts compressed or plain bytes. Throws with a readable message unless the result is an intact snapshot. */
export async function thaw(b: Uint8Array): Promise<Snapshot> {
  if (b[0] === 0x1f && b[1] === 0x8b) {
    try { b = await pipe(b, new DecompressionStream('gzip') as ReadableWritablePair<Uint8Array, BufferSource>, MAX_UNPACKED); } catch (e) { throw new Error(`snapshot is damaged (${(e as Error).message})`); }
  }
  const s = decode(b) as Snapshot;
  const n = (x: unknown): boolean => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  if (typeof s !== 'object' || s === null || s.format !== 1 || typeof s.worldId !== 'string' || typeof s.running !== 'boolean'
    || !n(s.savedAt) || !n(s.targetTps) || !n(s.owedMs) || typeof s.sim !== 'object' || s.sim === null) throw new Error('not a Digital Soul world');
  return s;
}
