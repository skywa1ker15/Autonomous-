/**
 * Compact tagged binary for snapshots and network messages. Handles undefined, null, booleans,
 * numbers (exact, including −0 and NaN), strings, arrays, plain objects, Map and typed arrays.
 * Shared references are written out in full; cycles are rejected.
 *
 * Layout: "DSOL" · version u8 · body length u32le · fnv1a(body) u32le · body.
 */
const MAGIC = [0x44, 0x53, 0x4f, 0x4c];
const VERSION = 1;
const HEADER = 13;
const MAX_DEPTH = 1000;

const T = {
  UNDEF: 0, NULL: 1, FALSE: 2, TRUE: 3,
  /** varint n, then its negation −1−n */ UINT: 4, NINT: 5,
  F32: 6, F64: 7,
  /** new string (one byte per unit / two bytes per unit), then reference to an earlier one */ STR8: 8, STR16: 9, STRREF: 10,
  ARRAY: 11, /** new key shape, then reference to an earlier one */ OBJ: 12, OBJREF: 13,
  MAP: 14, TYPED: 15,
  /** 0x80 | n: integers 0..127 in one byte */ SMALL: 0x80,
} as const;

type Typed = Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array | BigInt64Array | BigUint64Array;
type TypedCtor = { new (b: ArrayBuffer): Typed; BYTES_PER_ELEMENT: number };
/** Index is the on-disk type code: append only. */
const TYPED: TypedCtor[] = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array];
const typedCode = new Map<string, number>(TYPED.map((c, i) => [(c as unknown as { name: string }).name, i]));
const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const toStringTag = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag)!.get!;

function swapBytes(b: Uint8Array, width: number): void {
  for (let i = 0; i + width <= b.length; i += width) b.subarray(i, i + width).reverse();
}

/** 32-bit FNV-1a digest of a byte string. */
export function fnv1a(b: Uint8Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193);
  return h >>> 0;
}

interface Shape { id: number; keys: string[] }
interface ShapeNode { next: Map<string, ShapeNode>; shape: Shape | null }

class Writer {
  buf = new Uint8Array(1 << 16);
  view = new DataView(this.buf.buffer);
  pos = HEADER;
  depth = 0;
  strings = new Map<string, number>();
  root: ShapeNode = { next: new Map(), shape: null };
  shapes = 0;
  last: Shape | null = null;

  need(n: number): void {
    if (this.pos + n <= this.buf.length) return;
    const b = new Uint8Array(Math.max(this.buf.length * 2, this.pos + n));
    b.set(this.buf.subarray(0, this.pos));
    this.buf = b; this.view = new DataView(b.buffer);
  }
  /** Non-negative integer up to 2^53. Caller has reserved 8 bytes. */
  varint(n: number): void {
    while (n > 0x7fffffff) { this.buf[this.pos++] = (n % 128) | 128; n = Math.floor(n / 128); }
    while (n > 127) { this.buf[this.pos++] = (n & 127) | 128; n >>>= 7; }
    this.buf[this.pos++] = n;
  }
  number(v: number): void {
    this.need(9);
    if (Number.isSafeInteger(v) && !(v === 0 && 1 / v < 0)) {
      if (v >= 0 && v < 128) { this.buf[this.pos++] = T.SMALL | v; return; }
      if (v >= 0) { this.buf[this.pos++] = T.UINT; this.varint(v); } else { this.buf[this.pos++] = T.NINT; this.varint(-1 - v); }
    } else if (Math.fround(v) === v) {
      this.buf[this.pos++] = T.F32; this.view.setFloat32(this.pos, v, true); this.pos += 4;
    } else {
      this.buf[this.pos++] = T.F64; this.view.setFloat64(this.pos, v, true); this.pos += 8;
    }
  }
  string(s: string): void {
    const ref = this.strings.get(s);
    if (ref !== undefined) { this.need(9); this.buf[this.pos++] = T.STRREF; this.varint(ref); return; }
    this.strings.set(s, this.strings.size);
    const n = s.length;
    this.need(10 + n * 2);
    const tagAt = this.pos;
    this.buf[this.pos++] = T.STR8; this.varint(n);
    const start = this.pos;
    for (let i = 0; i < n; i++) {
      const c = s.charCodeAt(i);
      if (c > 255) {
        // Raw UTF-16 units, so even unpaired surrogates survive.
        this.buf[tagAt] = T.STR16;
        for (let j = 0; j < n; j++) this.view.setUint16(start + j * 2, s.charCodeAt(j), true);
        this.pos = start + n * 2;
        return;
      }
      this.buf[start + i] = c;
    }
    this.pos = start + n;
  }
  typed(v: ArrayBufferView, code: number): void {
    const bytes = v.byteLength, width = TYPED[code].BYTES_PER_ELEMENT;
    this.need(10 + bytes);
    this.buf[this.pos++] = T.TYPED; this.buf[this.pos++] = code; this.varint(bytes / width);
    this.buf.set(new Uint8Array(v.buffer, v.byteOffset, bytes), this.pos);
    if (!LITTLE && width > 1) swapBytes(this.buf.subarray(this.pos, this.pos + bytes), width);
    this.pos += bytes;
  }
  object(v: Record<string, unknown>): void {
    const keys = Object.keys(v), n = keys.length;
    let shape = this.last;
    if (shape && shape.keys.length === n) { for (let i = 0; i < n; i++) if (shape.keys[i] !== keys[i]) { shape = null; break; } } else shape = null;
    if (!shape) {
      let node = this.root;
      for (let i = 0; i < n; i++) {
        let nx = node.next.get(keys[i]);
        if (!nx) { nx = { next: new Map(), shape: null }; node.next.set(keys[i], nx); }
        node = nx;
      }
      shape = node.shape;
      if (!shape) {
        node.shape = shape = { id: this.shapes++, keys };
        this.need(9); this.buf[this.pos++] = T.OBJ; this.varint(n);
        for (let i = 0; i < n; i++) this.string(keys[i]);
        this.last = shape;
        for (let i = 0; i < n; i++) this.value(v[keys[i]]);
        return;
      }
      this.last = shape;
    }
    this.need(9); this.buf[this.pos++] = T.OBJREF; this.varint(shape.id);
    for (let i = 0; i < n; i++) this.value(v[keys[i]]);
  }
  value(v: unknown): void {
    switch (typeof v) {
      case 'number': this.number(v); return;
      case 'string': this.string(v); return;
      case 'undefined': this.need(1); this.buf[this.pos++] = T.UNDEF; return;
      case 'boolean': this.need(1); this.buf[this.pos++] = v ? T.TRUE : T.FALSE; return;
      case 'object': break;
      default: throw new TypeError(`codec: cannot encode a ${typeof v}`);
    }
    if (v === null) { this.need(1); this.buf[this.pos++] = T.NULL; return; }
    if (++this.depth > MAX_DEPTH) throw new TypeError('codec: value is cyclic or nested too deeply');
    if (Array.isArray(v)) {
      this.need(9); this.buf[this.pos++] = T.ARRAY; this.varint(v.length);
      for (let i = 0; i < v.length; i++) this.value(v[i]);
    } else if (ArrayBuffer.isView(v)) {
      const code = typedCode.get(toStringTag.call(v) as string);
      if (code === undefined) throw new TypeError('codec: cannot encode this binary view');
      this.typed(v, code);
    } else if (v instanceof Map) {
      this.need(9); this.buf[this.pos++] = T.MAP; this.varint(v.size);
      for (const [k, x] of v) { this.value(k); this.value(x); }
    } else {
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) throw new TypeError(`codec: cannot encode an instance of ${proto?.constructor?.name ?? 'an unknown class'}`);
      this.object(v as Record<string, unknown>);
    }
    this.depth--;
  }
}

export function encode(v: unknown): Uint8Array<ArrayBuffer> {
  const w = new Writer();
  w.value(v);
  const out = w.buf.slice(0, w.pos), body = out.subarray(HEADER);
  const h = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) out[i] = MAGIC[i];
  out[4] = VERSION;
  h.setUint32(5, body.length, true);
  h.setUint32(9, fnv1a(body), true);
  return out;
}

const bad = (why: string): Error => new Error(`codec: ${why}`);

class Reader {
  b: Uint8Array;
  view: DataView;
  pos = HEADER;
  end: number;
  depth = 0;
  strings: string[] = [];
  shapes: string[][] = [];

  constructor(b: Uint8Array) {
    this.b = b; this.end = b.length;
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  take(n: number): number {
    const p = this.pos;
    if (n > this.end - p) throw bad('data ends unexpectedly');
    this.pos = p + n;
    return p;
  }
  varint(): number {
    let r = 0, m = 1;
    for (let i = 0; i < 8; i++) {
      const c = this.b[this.take(1)];
      r += (c & 127) * m;
      if (c < 128) { if (!Number.isSafeInteger(r)) break; return r; }
      m *= 128;
    }
    throw bad('malformed integer');
  }
  /** A count of items that each occupy at least `min` bytes, so corrupt counts cannot exhaust memory. */
  count(min: number): number {
    const n = this.varint();
    if (n * min > this.end - this.pos) throw bad('count exceeds data');
    return n;
  }
  string(tag: number): string {
    if (tag === T.STRREF) {
      const i = this.varint();
      if (i >= this.strings.length) throw bad('unknown string reference');
      return this.strings[i];
    }
    if (tag !== T.STR8 && tag !== T.STR16) throw bad('expected a string');
    const width = tag === T.STR8 ? 1 : 2, n = this.count(width), p = this.take(n * width);
    let s = '';
    for (let i = 0; i < n; i += 4096) {
      const m = Math.min(4096, n - i);
      if (width === 1) s += String.fromCharCode.apply(null, this.b.subarray(p + i, p + i + m) as unknown as number[]);
      else {
        const u = new Array<number>(m);
        for (let j = 0; j < m; j++) u[j] = this.view.getUint16(p + (i + j) * 2, true);
        s += String.fromCharCode.apply(null, u);
      }
    }
    this.strings.push(s);
    return s;
  }
  object(keys: string[]): Record<string, unknown> {
    const o: Record<string, unknown> = {};
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i], v = this.value();
      if (k === '__proto__') Object.defineProperty(o, k, { value: v, enumerable: true, configurable: true, writable: true });
      else o[k] = v;
    }
    return o;
  }
  value(): unknown {
    const tag = this.b[this.take(1)];
    if (tag >= T.SMALL) return tag & 127;
    switch (tag) {
      case T.UNDEF: return undefined;
      case T.NULL: return null;
      case T.FALSE: return false;
      case T.TRUE: return true;
      case T.UINT: return this.varint();
      case T.NINT: return -1 - this.varint();
      case T.F32: return this.view.getFloat32(this.take(4), true);
      case T.F64: return this.view.getFloat64(this.take(8), true);
      case T.STR8: case T.STR16: case T.STRREF: return this.string(tag);
    }
    if (++this.depth > MAX_DEPTH) throw bad('nested too deeply');
    let out: unknown;
    switch (tag) {
      case T.ARRAY: {
        const n = this.count(1), a: unknown[] = [];
        for (let i = 0; i < n; i++) a.push(this.value());
        out = a; break;
      }
      case T.OBJ: {
        const n = this.count(2), keys: string[] = [];
        for (let i = 0; i < n; i++) keys.push(this.string(this.b[this.take(1)]));
        this.shapes.push(keys);
        out = this.object(keys); break;
      }
      case T.OBJREF: {
        const i = this.varint();
        if (i >= this.shapes.length) throw bad('unknown object shape');
        out = this.object(this.shapes[i]); break;
      }
      case T.MAP: {
        const n = this.count(2), m = new Map<unknown, unknown>();
        for (let i = 0; i < n; i++) { const k = this.value(); m.set(k, this.value()); }
        out = m; break;
      }
      case T.TYPED: {
        const C = TYPED[this.b[this.take(1)]];
        if (!C) throw bad('unknown array type');
        const bytes = this.count(C.BYTES_PER_ELEMENT) * C.BYTES_PER_ELEMENT, p = this.take(bytes);
        // A fresh buffer, because the source offset need not be aligned to the element width.
        const copy = new Uint8Array(bytes);
        copy.set(this.b.subarray(p, p + bytes));
        if (!LITTLE && C.BYTES_PER_ELEMENT > 1) swapBytes(copy, C.BYTES_PER_ELEMENT);
        out = new C(copy.buffer); break;
      }
      default: throw bad(`unknown tag ${tag}`);
    }
    this.depth--;
    return out;
  }
}

/** Inverse of `encode`. Throws an Error with a readable message on anything that is not intact. */
export function decode(b: Uint8Array): unknown {
  if (b.length < HEADER) throw bad('data ends unexpectedly');
  for (let i = 0; i < 4; i++) if (b[i] !== MAGIC[i]) throw bad('not a Digital Soul file');
  if (b[4] !== VERSION) throw bad(`unsupported version ${b[4]}`);
  const r = new Reader(b), len = r.view.getUint32(5, true);
  if (len !== b.length - HEADER) throw bad(len > b.length - HEADER ? 'data ends unexpectedly' : 'trailing data');
  if (fnv1a(b.subarray(HEADER)) !== r.view.getUint32(9, true)) throw bad('checksum mismatch, data is corrupt');
  const v = r.value();
  if (r.pos !== r.end) throw bad('trailing data');
  return v;
}
