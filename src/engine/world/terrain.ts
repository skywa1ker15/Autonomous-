import type { WorldConfig } from '../config.ts';
import { TERRAIN } from '../types.ts';
import { clamp, clamp01, dcos, dsin, lerp } from '../core/math.ts';
import { Rng, hash32 } from '../core/rng.ts';

/** Offsets of the 8 neighbours; index order is shared by every neighbour table. */
export const NX = [1, 1, 0, -1, -1, -1, 0, 1] as const;
export const NY = [0, 1, 1, 1, 0, -1, -1, -1] as const;

export interface TerrainData {
  height: Float32Array;
  seaLevel: number;
  terrain: Uint8Array;
  fresh: Uint8Array;
  /** annual mean temperature with no anomaly, °C */
  tempBase: Float32Array;
  /** local half-range of the seasonal swing, °C */
  tempSwing: Float32Array;
  /** long-run moisture at normal rainfall */
  moistBase: Float32Array;
  fertBase: Float32Array;
  /** 0..1 altitude above the sea (0 for sea cells) */
  relief: Float32Array;
  /** unit vector the prevailing wind blows toward */
  windX: number; windY: number;
}

const D = 0.7071067811865476;
const GX = [1, D, 0, -D, -1, -D, 0, D];
const GY = [0, D, 1, D, 0, -D, -1, -D];

/** Gradient noise on a hashed lattice, roughly -1..1. */
export function noise2(seed: number, x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const corner = (cx: number, cy: number): number => {
    const g = hash32(seed, ix + cx, iy + cy) >>> 29;
    return GX[g] * (fx - cx) + GY[g] * (fy - cy);
  };
  return 1.5 * lerp(lerp(corner(0, 0), corner(1, 0), u), lerp(corner(0, 1), corner(1, 1), u), v);
}
export function fbm(seed: number, x: number, y: number, octaves: number, gain: number): number {
  let sum = 0, amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise2(seed + o * 7919, x, y); norm += amp;
    amp *= gain; x = x * 2.03 + 17.3; y = y * 2.03 - 9.1;
  }
  return sum / norm;
}

export function neighbourTable(size: number): Int32Array {
  const nb = new Int32Array(size * size * 8);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    for (let d = 0; d < 8; d++) {
      const xx = x + NX[d], yy = y + NY[d];
      nb[(y * size + x) * 8 + d] = xx < 0 || yy < 0 || xx >= size || yy >= size ? -1 : yy * size + xx;
    }
  }
  return nb;
}

/** Steps (8-connected) to the nearest cell where `source` is 1, capped. */
function distanceTo(source: Uint8Array, nb: Int32Array, cap: number): Uint8Array {
  const n = source.length, d = new Uint8Array(n).fill(cap), q = new Int32Array(n);
  let head = 0, tail = 0;
  for (let c = 0; c < n; c++) if (source[c]) { d[c] = 0; q[tail++] = c; }
  while (head < tail) {
    const c = q[head++]; if (d[c] + 1 >= cap) continue;
    for (let k = 0; k < 8; k++) { const o = nb[c * 8 + k]; if (o >= 0 && d[o] > d[c] + 1) { d[o] = d[c] + 1; q[tail++] = o; } }
  }
  return d;
}

function elevation(cfg: WorldConfig, rng: Rng): Float32Array {
  const size = cfg.size, n = size * size, seed = rng.u32() | 0;
  // Crustal plates: each has a base elevation and a drift. Colliding plates raise chains, parting ones sink.
  const plates = 3 + rng.int(10), continental = rng.range(0.25, 0.8), rift = rng.range(0.2, 1.8);
  const px: number[] = [], py: number[] = [], vx: number[] = [], vy: number[] = [], base: number[] = [];
  for (let i = 0; i < plates; i++) {
    px.push(rng.range(-0.1, 1.1)); py.push(rng.range(-0.1, 1.1));
    const a = rng.next() * 6.283185307179586, s = rng.next();
    vx.push(dcos(a) * s); vy.push(dsin(a) * s);
    base.push(rng.chance(continental) ? rng.range(0.1, 0.55) : rng.range(-0.6, -0.1));
  }
  const warp = rng.range(0.06, 0.24), warpF = rng.range(1.5, 4), freq = rng.range(2, 5.5), gain = rng.range(0.42, 0.62);
  const rough = rng.range(0.45, 1.05), plateW = rng.range(0.5, 1.1), chain = rng.range(0.5, 1.6), chainWidth = rng.range(0.04, 0.12);
  const edge = [0, 0, 0, 0].map(() => (rng.chance(0.78) ? rng.range(0.7, 1.6) : rng.range(0, 0.25)));
  const margin = rng.range(0.05, 0.28);

  const h = new Float32Array(n);
  let lo = Infinity, hi = -Infinity;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u0 = (x + 0.5) / size, v0 = (y + 0.5) / size;
    const u = u0 + warp * fbm(seed ^ 0x51ab, u0 * warpF, v0 * warpF, 3, 0.5);
    const v = v0 + warp * fbm(seed ^ 0x77e1, u0 * warpF + 31.7, v0 * warpF, 3, 0.5);
    let d1 = Infinity, d2 = Infinity, a = 0, b = 0;
    for (let i = 0; i < plates; i++) {
      const dx = u - px[i], dy = v - py[i], dd = dx * dx + dy * dy;
      if (dd < d1) { d2 = d1; b = a; d1 = dd; a = i; } else if (dd < d2) { d2 = dd; b = i; }
    }
    const e = (Math.sqrt(d2) - Math.sqrt(d1)) / 2;
    const t = clamp01(e / 0.14), s = t * t * (3 - 2 * t);
    let z = plateW * lerp((base[a] + base[b]) / 2, base[a], s);
    const ex = px[b] - px[a], ey = py[b] - py[a], el = Math.sqrt(ex * ex + ey * ey) + 1e-6;
    const closing = ((vx[a] - vx[b]) * ex + (vy[a] - vy[b]) * ey) / el;
    const near = clamp01(1 - e / chainWidth), ridge = 1 - Math.abs(noise2(seed ^ 0x1d3f, u * 9, v * 9));
    z += closing > 0 ? chain * closing * near * near * (0.35 + 0.65 * ridge) : rift * closing * clamp01(1 - e / (1.4 * chainWidth));
    z += rough * fbm(seed, u * freq, v * freq, 5, gain);
    const dist = [u0, 1 - u0, v0, 1 - v0];
    for (let i = 0; i < 4; i++) { const f = clamp01(1 - dist[i] / margin); z -= edge[i] * f * f; }
    h[y * size + x] = z;
    if (z < lo) lo = z; if (z > hi) hi = z;
  }
  const span = hi - lo || 1;
  for (let c = 0; c < n; c++) h[c] = clamp01((h[c] - lo) / span);
  return h;
}

/**
 * Priority-flood depression filling. Returns the filled surface, each cell's downstream cell, and the
 * order cells were reached from the outlets (so its reverse is upstream → downstream).
 */
function drainage(h: Float32Array, nb: Int32Array, isSea: Uint8Array): { filled: Float32Array; down: Int32Array; order: Int32Array } {
  const n = h.length, filled = Float32Array.from(h), down = new Int32Array(n).fill(-1), order = new Int32Array(n), seen = new Uint8Array(n);
  const heap = new Int32Array(n + 1); let len = 0, out = 0;
  const less = (a: number, b: number): boolean => filled[a] < filled[b] || (filled[a] === filled[b] && a < b);
  const push = (c: number): void => {
    let i = ++len; heap[i] = c;
    while (i > 1 && less(heap[i], heap[i >> 1])) { const t = heap[i]; heap[i] = heap[i >> 1]; heap[i >> 1] = t; i >>= 1; }
  };
  const pop = (): number => {
    const top = heap[1]; heap[1] = heap[len--];
    for (let i = 1; ;) {
      let m = i; const l = i * 2;
      if (l <= len && less(heap[l], heap[m])) m = l;
      if (l + 1 <= len && less(heap[l + 1], heap[m])) m = l + 1;
      if (m === i) return top;
      const t = heap[i]; heap[i] = heap[m]; heap[m] = t; i = m;
    }
  };
  for (let c = 0; c < n; c++) {
    let outlet = isSea[c] === 1;
    for (let k = 0; k < 8 && !outlet; k++) if (nb[c * 8 + k] < 0) outlet = true;
    if (outlet) { seen[c] = 1; push(c); }
  }
  while (len > 0) {
    const c = pop(); order[out++] = c;
    for (let k = 0; k < 8; k++) {
      const o = nb[c * 8 + k]; if (o < 0 || seen[o]) continue;
      seen[o] = 1; down[o] = c; if (filled[o] < filled[c]) filled[o] = filled[c];
      push(o);
    }
  }
  return { filled, down, order };
}

export function generateTerrain(cfg: WorldConfig, nb: Int32Array): TerrainData {
  const size = cfg.size, n = size * size, rng = new Rng(cfg.seed, 0x7e44a1);
  const height = elevation(cfg, rng);

  const sorted = Float32Array.from(height).sort();
  const under = clamp(Math.round(cfg.seaFraction * n), 0, n);
  // Strictly-below test: with the k-th smallest as level, exactly k cells (barring ties) are sea.
  const seaLevel = under >= n ? 1.0001 : sorted[under];
  const isSea = new Uint8Array(n), isLand = new Uint8Array(n), relief = new Float32Array(n);
  for (let c = 0; c < n; c++) {
    if (height[c] < seaLevel) { isSea[c] = 1; continue; }
    isLand[c] = 1;
    relief[c] = clamp01((height[c] - seaLevel) / Math.max(1e-6, 1 - seaLevel));
  }

  // Prevailing wind carries moisture inland; rising air rains out and leaves a shadow behind it.
  const wa = rng.next() * 6.283185307179586;
  let windX = dcos(wa), windY = dsin(wa);
  const wl = Math.sqrt(windX * windX + windY * windY); windX /= wl; windY /= wl;
  const wet = rng.range(0.6, 1.7), carry = rng.range(0.012, 0.045), rng2 = rng.u32() | 0;
  const precip = new Float32Array(n), fetch = Math.round(size * 0.45);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let hum = 0.45, prev = 0, fall = 0;
    for (let k = fetch; k >= 0; k--) {
      const xx = Math.round(x - windX * k), yy = Math.round(y - windY * k);
      if (xx < 0 || yy < 0 || xx >= size || yy >= size) { hum += (0.7 - hum) * 0.15; continue; }
      const c = yy * size + xx, r = relief[c];
      if (isSea[c]) { hum += (1 - hum) * (14 / size); fall = hum * 0.05; prev = 0; continue; }
      const share = clamp01((carry * 96) / size + 2.2 * Math.max(0, r - prev));
      fall = hum * share; hum -= fall * 0.8; prev = r;
    }
    precip[y * size + x] = clamp01(wet * (0.8 * hum + 1.6 * fall + 0.12 * noise2(rng2, (x * 6) / size, (y * 6) / size)));
  }

  const { filled, down, order } = drainage(height, nb, isSea);
  const flow = new Float32Array(n);
  for (let i = n - 1; i >= 0; i--) { const c = order[i]; if (isSea[c]) continue; flow[c] += precip[c]; if (down[c] >= 0) flow[down[c]] += flow[c]; }
  // Catchment needed for a permanent stream, in cells at full rainfall; scales with map resolution.
  const stream = (13 * size) / 96, water = new Uint8Array(n), terrain = new Uint8Array(n);
  const shore = distanceTo(isLand, nb, 8);
  for (let c = 0; c < n; c++) {
    if (isSea[c]) {
      const depth = (seaLevel - height[c]) / Math.max(1e-6, seaLevel);
      terrain[c] = shore[c] <= 1 || (shore[c] <= 3 && depth < 0.1) ? TERRAIN.SHALLOW : TERRAIN.DEEP;
      continue;
    }
    terrain[c] = relief[c] > 0.6 ? TERRAIN.ROCK : TERRAIN.LAND;
    if (flow[c] >= stream) water[c] = 1;
    if (filled[c] - height[c] > 0.008 && flow[c] > stream * 0.35) { water[c] = 1; terrain[c] = TERRAIN.SHALLOW; }
  }
  const fresh = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    if (terrain[c] === TERRAIN.DEEP) continue;
    if (water[c]) { fresh[c] = 1; continue; }
    for (let k = 0; k < 8; k++) { const o = nb[c * 8 + k]; if (o >= 0 && water[o]) { fresh[c] = 1; break; } }
  }

  const riverD = distanceTo(water, nb, 8), seaD = distanceTo(isSea, nb, 30);
  const coldSouth = rng.chance(0.5), latSpan = rng.range(4, 11), lapse = rng.range(16, 26);
  const soilSeed = rng.u32() | 0, soil = rng.range(0.3, 0.65), soilVar = rng.range(0.15, 0.5);
  const tempBase = new Float32Array(n), tempSwing = new Float32Array(n), moistBase = new Float32Array(n), fertBase = new Float32Array(n);
  let sum = 0, cnt = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = y * size + x, v = (y + 0.5) / size, cold = coldSouth ? v : 1 - v;
    tempBase[c] = latSpan * (1 - 2 * cold) - lapse * relief[c];
    if (!isSea[c]) { sum += tempBase[c]; cnt++; }
    const inland = clamp01((seaD[c] * 96) / size / 20);
    tempSwing[c] = cfg.seasonAmplitude * (0.7 + 0.5 * cold) * (isSea[c] ? 0.55 : 0.8 + 0.35 * inland);
    if (terrain[c] <= TERRAIN.SHALLOW) { moistBase[c] = 1; fertBase[c] = 0.5; continue; }
    const ground = riverD[c] < 4 ? 0.28 * (1 - riverD[c] / 4) : 0;
    moistBase[c] = clamp(0.06 + 0.8 * precip[c] + ground - 0.12 * relief[c], 0.02, 1);
    const alluvium = riverD[c] < 3 ? 0.22 * (1 - riverD[c] / 3) : 0;
    fertBase[c] = clamp((soil + soilVar * fbm(soilSeed, (x * 7) / size, (y * 7) / size, 3, 0.55) + alluvium) * (1 - 0.85 * relief[c]), 0.03, 1);
  }
  // cfg.meanTemp is the mean over dry land, whatever the relief turned out to be.
  const shift = cfg.meanTemp - (cnt ? sum / cnt : 0);
  for (let c = 0; c < n; c++) tempBase[c] += shift;
  return { height, seaLevel, terrain, fresh, tempBase, tempSwing, moistBase, fertBase, relief, windX, windY };
}
