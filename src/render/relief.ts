import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, UnsignedByteType } from 'three';
import type { TerrainMsg } from '../host/protocol.ts';

/** Compass direction the key light comes from. It never moves; only its elevation does, so one horizon map gives exact terrain shadows. */
export const SUN_AZIMUTH: readonly [number, number] = [-0.96, 0.28];

const clampi = (v: number, hi: number): number => (v < 0 ? 0 : v > hi ? hi : v);

/**
 * The world's height grid as a continuous surface. One cell is one world unit, the map is centred on
 * the origin and y = 0 is sea level. Everything that touches the ground — mesh, shaders, picking,
 * camera — reads this same surface.
 */
export class Relief {
  readonly size: number;
  readonly half: number;
  /** texels per side of the refined surface */
  readonly res: number;
  readonly y: Float32Array;
  readonly maxY: number;
  readonly minY: number;
  /** rgba16f: normal.x, normal.z, y, tangent of the horizon toward the sun */
  readonly map: DataTexture;
  /** rgba8: sky visibility, curvature (0.5 = flat), fresh water, unused */
  readonly aux: DataTexture;
  private readonly source: TerrainMsg;

  constructor(source: TerrainMsg) {
    const m = (this.source = source);
    const n = m.size;
    this.size = n;
    this.half = n / 2;
    const k = Math.max(1, Math.min(4, Math.floor(640 / n)));
    const res = (this.res = n * k);
    let hi = 0, lo = 0;
    for (let i = 0; i < n * n; i++) {
      const d = m.height[i] - m.seaLevel;
      if (d > hi) hi = d; else if (d < lo) lo = d;
    }
    // Vertical exaggeration is chosen per world so that both a flat and a mountainous seed read as relief.
    const up = hi > 1e-5 ? (n * 0.1) / hi : 0, down = lo < -1e-5 ? (n * 0.045) / -lo : 0;
    const g = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) { const d = m.height[i] - m.seaLevel; g[i] = d > 0 ? d * up : d * down; }
    keepShore(g, n);

    const y = (this.y = new Float32Array(res * res));
    const wx = new Float32Array(4), wy = new Float32Array(4);
    for (let j = 0; j < res; j++) {
      const gy = (j + 0.5) / k - 0.5, iy = Math.floor(gy);
      cubic(gy - iy, wy);
      for (let i = 0; i < res; i++) {
        const gx = (i + 0.5) / k - 0.5, ix = Math.floor(gx);
        cubic(gx - ix, wx);
        let s = 0;
        for (let b = 0; b < 4; b++) {
          const row = clampi(iy + b - 1, n - 1) * n;
          let r = 0;
          for (let a = 0; a < 4; a++) r += wx[a] * g[row + clampi(ix + a - 1, n - 1)];
          s += wy[b] * r;
        }
        y[j * res + i] = s;
      }
    }
    let mx = -Infinity, mn = Infinity;
    for (let i = 0; i < y.length; i++) { if (y[i] > mx) mx = y[i]; if (y[i] < mn) mn = y[i]; }
    this.maxY = mx; this.minY = mn;

    const hf = DataUtils.toHalfFloat;
    const map = new Uint16Array(res * res * 4), aux = new Uint8Array(res * res * 4);
    const step = 1 / k, rim = new Float32Array(res * res);
    const at = (i: number, j: number): number => y[clampi(j, res - 1) * res + clampi(i, res - 1)];
    const reach = Math.floor(n * 0.45 * k);
    for (let j = 0; j < res; j++) {
      for (let i = 0; i < res; i++) {
        const o = j * res + i, h = y[o];
        const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * step), dz = (at(i, j + 1) - at(i, j - 1)) / (2 * step);
        const inv = 1 / Math.sqrt(dx * dx + dz * dz + 1);

        // Horizon: steepest slope met when walking toward the light. Stride grows with distance.
        let hz = -1;
        for (let s = 1; s < reach; s += 1 + (s >> 3)) {
          const a = i + SUN_AZIMUTH[0] * s, b = j + SUN_AZIMUTH[1] * s;
          if (a < 0 || b < 0 || a > res - 1 || b > res - 1) break;
          const ai = Math.min(res - 2, Math.floor(a)), bi = Math.min(res - 2, Math.floor(b)), fa = a - ai, fb = b - bi, q = bi * res + ai;
          const ground = (y[q] * (1 - fa) + y[q + 1] * fa) * (1 - fb) + (y[q + res] * (1 - fa) + y[q + res + 1] * fa) * fb;
          const t = ((ground > 0 ? ground : 0) - (h > 0 ? h : 0)) / (s * step);
          if (t > hz) hz = t;
          if (h + s * step * hz > mx) break;
        }

        let open = 0;
        for (let d = 0; d < 8; d++) {
          let best = 0;
          for (let r = 1; r <= 5; r++) {
            const q = r * r * 0.32 * k;
            const t = (at(Math.round(i + DIR[d * 2] * q), Math.round(j + DIR[d * 2 + 1] * q)) - h) / (q * step);
            if (t > best) best = t;
          }
          open += 1 - best / Math.sqrt(1 + best * best);
        }
        const w = Math.max(1, Math.round(k * 0.9));
        const lap = (at(i + w, j) + at(i - w, j) + at(i, j + w) + at(i, j - w) - 4 * h) / (w * step);

        map[o * 4] = hf(-dx * inv); map[o * 4 + 1] = hf(-dz * inv); map[o * 4 + 2] = hf(h); rim[o] = hz;
        aux[o * 4] = Math.round((open / 8) * 255);
        aux[o * 4 + 1] = Math.round(Math.max(0, Math.min(1, 0.5 + lap * 0.35)) * 255);
        aux[o * 4 + 3] = 255;
      }
    }
    // A small blur stands in for the sun's width: shadow edges soften instead of stepping from texel to texel.
    for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
      let s = 0;
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) s += rim[clampi(j + b, res - 1) * res + clampi(i + a, res - 1)] * BLUR[b + 2] * BLUR[a + 2];
      map[(j * res + i) * 4 + 3] = hf(s);
    }
    this.fresh(m, aux, k);
    this.map = tex(map, res, true);
    this.aux = tex(aux, res, false);
  }

  /** Fresh water is reported per cell (in or beside it). Draw it as a course: strongest along the middle of the band, where the ground is lowest. */
  private fresh(m: TerrainMsg, aux: Uint8Array, k: number): void {
    const n = this.size, res = this.res;
    const w = new Float32Array(4), v = new Float32Array(4);
    for (let j = 0; j < res; j++) {
      const gy = (j + 0.5) / k - 0.5, iy = Math.floor(gy);
      spline(gy - iy, v);
      for (let i = 0; i < res; i++) {
        const gx = (i + 0.5) / k - 0.5, ix = Math.floor(gx);
        spline(gx - ix, w);
        let s = 0;
        for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) {
          s += v[b] * w[a] * (m.fresh[clampi(iy + b - 1, n - 1) * n + clampi(ix + a - 1, n - 1)] ? 1 : 0);
        }
        aux[(j * res + i) * 4 + 2] = Math.round(s * 255);
      }
    }
  }

  same(m: TerrainMsg): boolean {
    const a = this.source;
    if (a.size !== m.size || a.seaLevel !== m.seaLevel) return false;
    for (let i = 0; i < a.height.length; i++) if (a.height[i] !== m.height[i] || a.fresh[i] !== m.fresh[i]) return false;
    return true;
  }

  cellX(cell: number): number { return (cell % this.size) + 0.5 - this.half; }
  cellZ(cell: number): number { return Math.floor(cell / this.size) + 0.5 - this.half; }
  /** −1 outside the map. */
  cellAt(x: number, z: number): number {
    const cx = Math.floor(x + this.half), cz = Math.floor(z + this.half);
    return cx < 0 || cz < 0 || cx >= this.size || cz >= this.size ? -1 : cz * this.size + cx;
  }

  /** Bilinear, exactly as the GPU samples `map`. Clamped at the border. */
  height(x: number, z: number): number {
    const r = this.res, s = r / this.size;
    let u = (x + this.half) * s - 0.5, v = (z + this.half) * s - 0.5;
    u = u < 0 ? 0 : u > r - 1 ? r - 1 : u; v = v < 0 ? 0 : v > r - 1 ? r - 1 : v;
    const i = Math.min(r - 2, Math.floor(u)), j = Math.min(r - 2, Math.floor(v)), f = u - i, g = v - j, o = j * r + i;
    const y = this.y;
    return (y[o] * (1 - f) + y[o + 1] * f) * (1 - g) + (y[o + r] * (1 - f) + y[o + r + 1] * f) * g;
  }
  /** Ground or water surface, whichever is higher. */
  surface(x: number, z: number): number { const h = this.height(x, z); return h > 0 ? h : 0; }

  /** Distance along the ray to the visible surface, or −1. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT = 1e6): number {
    const h = this.half - 1e-3;
    let t0 = 0, t1 = maxT;
    if (Math.abs(dx) > 1e-9) { const a = (-h - ox) / dx, b = (h - ox) / dx; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
    else if (Math.abs(ox) > h) return -1;
    if (Math.abs(dz) > 1e-9) { const a = (-h - oz) / dz, b = (h - oz) / dz; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
    else if (Math.abs(oz) > h) return -1;
    if (dy < -1e-9) t0 = Math.max(t0, (this.maxY - oy) / dy);
    else if (oy > this.maxY) return -1;
    if (t0 >= t1) return -1;
    const flat = Math.max(0.05, Math.sqrt(dx * dx + dz * dz)), step = 0.3 / flat;
    let prev = t0;
    if (oy + dy * t0 < this.surface(ox + dx * t0, oz + dz * t0)) return -1; // entered below the rim: the cut side, not the ground
    for (let t = t0 + step; t < t1 + step; t += step) {
      const q = Math.min(t, t1);
      if (oy + dy * q <= this.surface(ox + dx * q, oz + dz * q)) {
        let a = prev, b = q;
        for (let i = 0; i < 14; i++) {
          const c = (a + b) / 2;
          if (oy + dy * c <= this.surface(ox + dx * c, oz + dz * c)) b = c; else a = c;
        }
        return b;
      }
      prev = q;
      if (q === t1) break;
    }
    return -1;
  }

  dispose(): void { this.map.dispose(); this.aux.dispose(); }
}

/**
 * Smoothing can pull a one-cell spit under water or lift an inlet dry. The simulation decides what is
 * land, so cells near the waterline are nudged until the smoothed surface agrees with them at every centre.
 */
function keepShore(g: Float32Array, n: number): void {
  const w = new Float32Array(4);
  cubic(0, w);
  const land = new Uint8Array(g.length);
  for (let i = 0; i < g.length; i++) land[i] = g[i] >= 0 ? 1 : 0;
  for (let pass = 0; pass < 24; pass++) {
    let changed = false;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      let s = 0;
      for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) s += w[a] * w[b] * g[clampi(y + b - 1, n - 1) * n + clampi(x + a - 1, n - 1)];
      const i = y * n + x;
      if (land[i] ? s < 0.06 : s > -0.06) { g[i] += ((land[i] ? 0.08 : -0.08) - s) / (w[1] * w[1]); changed = true; }
    }
    if (!changed) return;
  }
}

const BLUR = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];
const D = Math.SQRT1_2;
const DIR = [1, 0, D, D, 0, 1, -D, D, -1, 0, -D, -D, 0, -1, D, -D];

/** Part Catmull-Rom (passes through every cell's true height), part B-spline (never overshoots, and turns a cliff that follows cell edges into a clean line). */
function cubic(f: number, w: Float32Array): void {
  const f2 = f * f, f3 = f2 * f, m = 0.35;
  w[0] = m * (-0.5 * f3 + f2 - 0.5 * f) + (1 - m) * ((1 - f) * (1 - f) * (1 - f)) / 6;
  w[1] = m * (1.5 * f3 - 2.5 * f2 + 1) + (1 - m) * (4 - 6 * f2 + 3 * f3) / 6;
  w[2] = m * (-1.5 * f3 + 2 * f2 + 0.5 * f) + (1 - m) * (1 + 3 * f + 3 * f2 - 3 * f3) / 6;
  w[3] = m * (0.5 * f3 - 0.5 * f2) + (1 - m) * f3 / 6;
}
function spline(f: number, w: Float32Array): void {
  const f2 = f * f, f3 = f2 * f;
  w[0] = ((1 - f) * (1 - f) * (1 - f)) / 6; w[1] = (4 - 6 * f2 + 3 * f3) / 6; w[2] = (1 + 3 * f + 3 * f2 - 3 * f3) / 6; w[3] = f3 / 6;
}
function tex(data: Uint16Array | Uint8Array, res: number, half: boolean): DataTexture {
  const t = new DataTexture(data as Uint8Array<ArrayBuffer>, res, res, RGBAFormat, half ? HalfFloatType : UnsignedByteType);
  t.minFilter = t.magFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}
