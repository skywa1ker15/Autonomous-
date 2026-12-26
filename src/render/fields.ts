import type { DataTexture, IUniform } from 'three';
import type { BodyStore } from './bodies.ts';
import { cellTexture } from './ground.ts';
import { communityStyle } from './palette.ts';

const R = 4;
/** Reach of one member's presence, in cells. */
const KERNEL = ((): Float32Array => {
  const k = new Float32Array((2 * R + 1) * (2 * R + 1));
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) k[(y + R) * (2 * R + 1) + x + R] = Math.max(0, Math.exp(-(x * x + y * y) / 5.2) - 0.03);
  return k;
})();
const PERIOD_S = 0.4;

/**
 * Where each community is, as a field summed over its members' actual positions. The outline drawn on
 * the ground is the 0.5 level of that field, less whatever a neighbouring community claims there.
 */
export class Fields {
  on = false;
  /** stable community id singled out, or −1 */
  selected = -1;
  private n = 0;
  private ids: Int32Array = new Int32Array(0);
  private one = new Float32Array(0); private best = new Float32Array(0); private second = new Float32Array(0);
  private who = new Int16Array(0);
  private goal = new Uint8Array(0); private now = new Float32Array(0);
  private tex: DataTexture | null = null; private style: DataTexture | null = null;
  private next = new Int32Array(0); private head = new Int32Array(0);
  private clock = 0; private dirty = true;

  constructor(private u: Record<string, IUniform>) {}

  resize(n: number): void {
    this.tex?.dispose(); this.style?.dispose();
    this.n = n;
    const N = n * n;
    this.one = new Float32Array(N); this.best = new Float32Array(N); this.second = new Float32Array(N); this.who = new Int16Array(N);
    this.goal = new Uint8Array(N * 4); this.now = new Float32Array(N * 4);
    this.tex = cellTexture(n, true); this.style = cellTexture(n, false);
    this.u.uComm.value = this.tex; this.u.uCommStyle.value = this.style;
    this.ids = new Int32Array(0);
    this.dirty = true;
  }
  graph(ids: Int32Array): void { this.ids = ids; this.head = new Int32Array(ids.length); this.dirty = true; }
  touch(): void { this.dirty = true; }
  /** Index of the community whose outline contains this cell, or −1. */
  at(cell: number): number { return this.active && this.goal[cell * 4 + 3] >= 128 ? this.who[cell] : -1; }
  get active(): boolean { return this.on || this.selected >= 0; }

  update(dt: number, store: BodyStore): void {
    const target = this.active && this.ids.length > 0 ? 1 : 0;
    const on = this.u.uCommOn.value as number;
    this.u.uCommOn.value = Math.abs(target - on) < 0.01 ? target : on + (target - on) * Math.min(1, dt * 6);
    this.u.uCommSel.value = this.selected >= 0 ? 1 : 0;
    if (!this.active || !this.tex) return;
    this.clock += dt;
    if (this.dirty && this.clock >= PERIOD_S) { this.clock = 0; this.dirty = false; this.compute(store); }
    const f = Math.min(1, dt * 5), out = this.tex.image.data as Uint8Array, { now, goal } = this;
    let moved = false;
    for (let i = 0; i < now.length; i++) {
      const d = goal[i] - now[i];
      if (d > 0.5 || d < -0.5) { now[i] += d * f; out[i] = now[i]; moved = true; }
    }
    if (moved) this.tex.needsUpdate = true;
  }

  private compute(store: BodyStore): void {
    const { n, one, best, second, who, goal, ids } = this;
    best.fill(0); second.fill(0); who.fill(-1);
    if (this.next.length < store.cap) this.next = new Int32Array(store.cap);
    this.head.fill(-1);
    for (let s = 0; s < store.high; s++) {
      const c = store.comm[s];
      if (store.isLive(s) && c >= 0 && c < ids.length) { this.next[s] = this.head[c]; this.head[c] = s; }
    }
    const K = 2 * R + 1;
    for (let c = 0; c < ids.length; c++) {
      let x0 = n, x1 = -1, y0 = n, y1 = -1;
      for (let s = this.head[c]; s >= 0; s = this.next[s]) {
        const cx = store.cell[s] % n, cy = Math.floor(store.cell[s] / n);
        const ax = Math.max(0, cx - R), bx = Math.min(n - 1, cx + R), ay = Math.max(0, cy - R), by = Math.min(n - 1, cy + R);
        for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) one[y * n + x] += KERNEL[(y - cy + R) * K + x - cx + R];
        if (ax < x0) x0 = ax; if (bx > x1) x1 = bx; if (ay < y0) y0 = ay; if (by > y1) y1 = by;
      }
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const o = y * n + x, v = one[o];
        one[o] = 0;
        if (v > best[o]) { second[o] = best[o]; best[o] = v; who[o] = c; } else if (v > second[o]) second[o] = v;
      }
    }
    const st = this.style!.image.data as Uint8Array;
    for (let o = 0; o < best.length; o++) {
      const k = o * 4, c = who[o];
      const v = Math.max(0, best[o] - second[o]);
      // saturating, with the outline (0.5) about two and a half cells out from a lone member
      const f = c < 0 ? 0 : v / (v + 0.26);
      if (c < 0) { goal[k + 3] = 0; goal[k] = goal[k + 1] = goal[k + 2] = 0; st[k + 2] = 0; continue; }
      const look = communityStyle(ids[c]), rgb = parseInt(look.color.slice(1), 16), a = Math.round(f * 255);
      goal[k] = ((rgb >> 16) * a) / 255; goal[k + 1] = (((rgb >> 8) & 255) * a) / 255; goal[k + 2] = ((rgb & 255) * a) / 255; goal[k + 3] = a;
      const sel = ids[c] === this.selected;
      st[k] = look.pattern; st[k + 1] = sel ? 255 : 0; st[k + 2] = this.on || sel ? 255 : 0; st[k + 3] = 255;
    }
    // the look of a community must reach past its outline, or a contour would lose its style on the outer side
    this.style!.needsUpdate = true;
  }
  dispose(): void { this.tex?.dispose(); this.style?.dispose(); }
}
