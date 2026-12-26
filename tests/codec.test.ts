import { describe, expect, it } from 'vitest';
import { decode, encode, fnv1a } from '../src/engine/core/codec.ts';
import { Rng } from '../src/engine/core/rng.ts';

const trip = (v: unknown): unknown => decode(encode(v));
/** Recompute the checksum so structural validation is exercised rather than the digest. */
function reseal(b: Uint8Array): Uint8Array {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  d.setUint32(5, b.length - 13, true);
  d.setUint32(9, fnv1a(b.subarray(13)), true);
  return b;
}
const sample = {
  id: 7, name: 'ka-ti', none: undefined, nil: null, on: true, off: false,
  floats: [0.1, -0, NaN, Infinity, -Infinity, 5e-324, 1.5], ints: [0, 127, 128, -1, -128, 2 ** 31, -(2 ** 31), 2 ** 53 - 1, -(2 ** 53 - 1), 2 ** 60],
  people: Array.from({ length: 20 }, (_, i) => ({ id: i, w: i / 3, tag: i % 2 ? 'odd' : 'even', inv: [{ mat: i, qty: 1 }] })),
  rel: new Map<unknown, unknown>([[3, { valence: 0.25 }], ['x', new Map([[1, 2]])]]),
  bytes: new Uint8Array([1, 2, 3]), f32: new Float32Array([1.5, -2.25, 1e-20]), empty: new Int32Array(0),
};

describe('codec', () => {
  it('round-trips every supported type exactly', () => {
    expect(trip(sample)).toEqual(sample);
    expect(Object.is(trip(-0), -0)).toBe(true);
    expect(Object.keys(trip({ a: undefined, b: 1 }) as object)).toEqual(['a', 'b']);
    for (const s of ['', 'é', '— 日本', '\ud800x', 'a'.repeat(10000), '語'.repeat(9000)]) expect(trip(s)).toBe(s);
    for (const n of [127, 128, 16383, 16384, 2 ** 28, 2 ** 35 + 5, 2 ** 49, 2 ** 53 - 1]) { expect(trip(n)).toBe(n); expect(trip(-n)).toBe(-n); }
  });
  it('round-trips random doubles bit for bit', () => {
    const r = new Rng(5), f = new Float64Array(1), u = new Uint32Array(f.buffer), xs: number[] = [];
    for (let i = 0; i < 5000; i++) { u[0] = r.u32(); u[1] = r.u32(); xs.push(f[0]); }
    const ys = trip(xs) as number[];
    expect(ys.every((y, i) => Object.is(y, xs[i]))).toBe(true);
  });
  it('preserves all typed array classes, unaligned views and unaligned input', () => {
    const back = new ArrayBuffer(64);
    new Uint8Array(back).forEach((_, i, a) => { a[i] = i * 3; });
    const v = [new Int8Array(back, 3, 5), new Uint8Array(back, 1, 5), new Uint8ClampedArray(back, 1, 5), new Int16Array(back, 2, 5), new Uint16Array(back, 2, 5), new Int32Array(back, 4, 3), new Uint32Array(back, 4, 3), new Float32Array(back, 4, 3), new Float64Array(back, 8, 3), new BigInt64Array(back, 8, 2), new BigUint64Array(back, 8, 2)];
    const e = encode(v), shifted = new Uint8Array(e.length + 1);
    shifted.set(e, 1);
    const out = decode(shifted.subarray(1)) as typeof v;
    expect(out).toEqual(v);
    out.forEach((a, i) => expect(a.constructor).toBe(v[i].constructor));
    expect((trip(Buffer.from([1, 2])) as Uint8Array).constructor).toBe(Uint8Array);
  });
  it('never lets decoded data alter prototypes', () => {
    const o = trip(JSON.parse('{"__proto__":{"evil":1}}')) as Record<string, unknown>;
    expect(o.evil).toBeUndefined();
    expect(Object.keys(o)).toEqual(['__proto__']);
  });
  it('interns shapes and strings', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ valence: i % 5, familiarity: 1, trust: 2, label: 'the same label' }));
    expect(encode(rows).length).toBeLessThan(9000);
  });
  it('is deterministic', () => { expect(encode(sample)).toEqual(encode(structuredClone(sample))); });
  it('refuses what it cannot represent', () => {
    const c: Record<string, unknown> = {}; c.self = c;
    for (const v of [c, () => 1, Symbol('x'), 1n, new Date(0), new Set([1]), new (class Foo { x = 1; })()]) expect(() => encode(v)).toThrow(/^codec: /);
  });
  it('rejects every truncation and every single-bit corruption', () => {
    const b = encode(sample);
    for (let n = 0; n < b.length; n++) expect(() => decode(b.subarray(0, n))).toThrow(/^codec: /);
    for (let i = 0; i < b.length; i++) { const c = b.slice(); c[i] ^= 1 << (i % 8); expect(() => decode(c)).toThrow(/^codec: /); }
    expect(() => decode(new Uint8Array([...b, 0]))).toThrow(/^codec: /);
  });
  it('survives structurally hostile input with a valid checksum', () => {
    const b = encode(sample), r = new Rng(99);
    let rejected = 0;
    for (let i = 0; i < 20000; i++) {
      const c = b.slice(0, r.chance(0.3) ? 13 + r.int(b.length - 13) : b.length);
      for (let k = r.int(4); k >= 0; k--) c[13 + r.int(Math.max(1, c.length - 13))] = r.int(256);
      try { decode(reseal(c)); } catch (e) { rejected++; expect((e as Error).message).toMatch(/^codec: /); }
    }
    expect(rejected).toBeGreaterThan(1000);
    expect(() => decode(reseal(new Uint8Array([...encode(0).subarray(0, 13), ...new Array(5000).fill([11, 1]).flat()])))).toThrow(/^codec: /);
  });
});
