import {
  AddEquation, BufferAttribute, CustomBlending, DynamicDrawUsage, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry,
  BufferGeometry, LinearFilter, Mesh, NormalBlending, OneFactor, Points, RGBAFormat, Scene, ShaderMaterial, WebGLRenderTarget,
  type Camera, type WebGLRenderer,
} from 'three';
import type { FrameMsg } from '../host/protocol.ts';
import { COMMON, UNTONE, type Shared } from './glsl.ts';
import { INK, LENS, communityStyle, linearColor, rampBytes, type Lens } from './palette.ts';
import type { Relief } from './relief.ts';

export const TRAIL = 72;
const FREE = 0, LIVE = 1, FADING = 2;
const FRAC = 1 / 4294967296;
const mixHash = (x: number): number => {
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return (x ^ (x >>> 16)) >>> 0;
};

/**
 * One persistent slot per living body, so that motion is continuous from wherever a body is drawn now
 * to where the world says it is next. Positions are interpolated on the GPU; the CPU touches a slot
 * only when a frame of the world arrives.
 */
export class BodyStore {
  cap = 0;
  /** slots in use lie below this */
  high = 0;
  living = 0;
  id = new Uint32Array(0);
  phase = new Uint8Array(0);
  cell = new Int32Array(0);
  comm = new Int16Array(0);
  /** x0 z0 x1 z1 */ move = new Float32Array(0);
  /** r g b energy */ col = new Uint8Array(0);
  /** health age act flags */ state = new Uint8Array(0);
  /** life from, life to, hash, heading */ life = new Float32Array(0);
  /** marking as reported */ mark = new Uint8Array(0);
  private trail = new Int32Array(0);
  private trailN = new Uint16Array(0);
  private seen = new Uint32Array(0);
  private stamp = 0;
  private free: Int32Array = new Int32Array(0);
  private freeN = 0;
  private table: Int32Array = new Int32Array(0);
  private mask = 0;

  constructor(cap = 4096) { this.grow(cap); }

  private grow(cap: number): void {
    const old = this.cap;
    const f32 = (a: Float32Array, k: number): Float32Array<ArrayBuffer> => { const b = new Float32Array(cap * k); b.set(a); return b; };
    const u8 = (a: Uint8Array, k: number): Uint8Array<ArrayBuffer> => { const b = new Uint8Array(cap * k); b.set(a); return b; };
    const id = new Uint32Array(cap); id.set(this.id); this.id = id;
    const cell = new Int32Array(cap); cell.set(this.cell); this.cell = cell;
    const comm = new Int16Array(cap); comm.set(this.comm); this.comm = comm;
    const seen = new Uint32Array(cap); seen.set(this.seen); this.seen = seen;
    const trail = new Int32Array(cap * TRAIL); trail.set(this.trail); this.trail = trail;
    const trailN = new Uint16Array(cap); trailN.set(this.trailN); this.trailN = trailN;
    this.phase = u8(this.phase, 1);
    this.move = f32(this.move, 4); this.life = f32(this.life, 4);
    this.col = u8(this.col, 4); this.state = u8(this.state, 4); this.mark = u8(this.mark, 3);
    const free = new Int32Array(cap);
    this.freeN = 0;
    for (let s = cap - 1; s >= old; s--) free[this.freeN++] = s; // lowest slot is handed out first
    this.free = free;
    this.cap = cap;
    let t = 1; while (t < cap * 2) t <<= 1;
    this.table = new Int32Array(t); this.mask = t - 1;
    this.index();
  }
  private index(): void {
    this.table.fill(-1);
    for (let s = 0; s < this.high; s++) if (this.phase[s] === LIVE) this.link(s);
  }
  private link(s: number): void {
    let h = mixHash(this.id[s]) & this.mask;
    while (this.table[h] >= 0) h = (h + 1) & this.mask;
    this.table[h] = s;
  }
  /** Slot of a living body, or −1. */
  find(id: number): number {
    let h = mixHash(id) & this.mask;
    for (;;) {
      const s = this.table[h];
      if (s < 0) return -1;
      if (this.id[s] === id) return s;
      h = (h + 1) & this.mask;
    }
  }
  clear(): void {
    this.phase.fill(FREE); this.life.fill(0);
    this.high = 0; this.living = 0;
    this.freeN = 0;
    for (let s = this.cap - 1; s >= 0; s--) this.free[this.freeN++] = s;
    this.table.fill(-1);
  }

  /** `mix` is how far the previous interval had progressed on screen. Returns true if storage was reallocated. */
  frame(m: FrameMsg, relief: Relief, mix: number, snap: boolean): boolean {
    let grown = false;
    const { move, life } = this;
    for (let s = 0; s < this.high; s++) {
      if (this.phase[s] === FREE) continue;
      const o = s * 4;
      move[o] += (move[o + 2] - move[o]) * mix; move[o + 1] += (move[o + 3] - move[o + 1]) * mix;
      life[o] += (life[o + 1] - life[o]) * mix;
      if (this.phase[s] === FADING) { this.phase[s] = FREE; life[o] = life[o + 1] = 0; this.free[this.freeN++] = s; }
    }
    const stamp = ++this.stamp;
    for (let i = 0; i < m.n; i++) {
      const id = m.ids[i], cell = m.cells[i];
      let s = this.find(id);
      const fresh = s < 0;
      const h1 = mixHash(id), h2 = mixHash(id ^ 0x5bd1e995);
      // Bodies sharing a cell fan out around its centre; the offset belongs to the individual and never changes.
      const r = 0.4 * Math.sqrt(0.06 + 0.94 * h1 * FRAC), a = h2 * FRAC * 6.2831853;
      const jx = r * Math.cos(a), jz = r * Math.sin(a);
      if (fresh) {
        if (this.freeN === 0) { this.grow(this.cap * 2); grown = true; }
        s = this.free[--this.freeN];
        if (s >= this.high) this.high = s + 1;
        this.id[s] = id; this.phase[s] = LIVE; this.link(s);
        this.trailN[s] = 0;
        const o = s * 4;
        this.move[o] = relief.cellX(m.prev[i]) + jx; this.move[o + 1] = relief.cellZ(m.prev[i]) + jz;
        this.life[o] = snap ? 1 : 0; this.life[o + 2] = h2 * FRAC; this.life[o + 3] = a;
        this.cell[s] = -1;
      }
      this.seen[s] = stamp;
      const o = s * 4, k = i * 8, mv = this.move, at = m.attrs;
      mv[o + 2] = relief.cellX(cell) + jx; mv[o + 3] = relief.cellZ(cell) + jz;
      if (snap) { mv[o] = mv[o + 2]; mv[o + 1] = mv[o + 3]; }
      this.life[o + 1] = 1;
      if (this.cell[s] !== cell) {
        const t = this.trailN[s];
        this.trail[s * TRAIL + (t % TRAIL)] = cell;
        this.trailN[s] = t + 1 >= TRAIL * 2 ? TRAIL + ((t + 1) % TRAIL) : t + 1;
        this.cell[s] = cell;
        if (m.prev[i] !== cell) this.life[o + 3] = Math.atan2(relief.cellZ(cell) - relief.cellZ(m.prev[i]), relief.cellX(cell) - relief.cellX(m.prev[i]));
      }
      this.state[o] = at[k]; this.state[o + 1] = at[k + 2]; this.state[o + 2] = at[k + 3]; this.state[o + 3] = at[k + 7];
      this.col[o + 3] = at[k + 1];
      this.mark[s * 3] = at[k + 4]; this.mark[s * 3 + 1] = at[k + 5]; this.mark[s * 3 + 2] = at[k + 6];
      this.comm[s] = m.comm[i];
    }
    this.living = m.n;
    let top = 0;
    for (let s = 0; s < this.high; s++) {
      if (this.phase[s] === LIVE && this.seen[s] !== stamp) {
        const o = s * 4;
        this.phase[s] = FADING;
        this.life[o + 1] = 0; this.move[o + 2] = this.move[o]; this.move[o + 3] = this.move[o + 1];
      }
      if (this.phase[s] !== FREE) top = s + 1;
    }
    this.high = top;
    this.index();
    // Whoever is acting on somebody turns to face them.
    for (let i = 0; i < m.n; i++) {
      if (m.target[i] < 0) continue;
      const s = this.find(m.ids[i]), t = this.find(m.target[i]);
      if (s < 0 || t < 0 || s === t) continue;
      const mv = this.move;
      this.life[s * 4 + 3] = Math.atan2(mv[t * 4 + 3] - mv[s * 4 + 3], mv[t * 4 + 2] - mv[s * 4 + 2]);
    }
    return grown;
  }

  /** Body colours for the current lens; computed here so the shaders never branch on it. */
  paint(lens: Lens, ramp: Uint8Array, commIds: ArrayLike<number>, commRgb: Uint8Array): void {
    const { col, mark, state } = this;
    for (let s = 0; s < this.high; s++) {
      if (this.phase[s] === FREE) continue;
      const o = s * 4, k = s * 3;
      if (lens === 'energy' || lens === 'health' || lens === 'age') {
        const v = (lens === 'energy' ? col[o + 3] : lens === 'health' ? state[o] : state[o + 1]) * 3;
        col[o] = ramp[v]; col[o + 1] = ramp[v + 1]; col[o + 2] = ramp[v + 2];
      } else if (lens === 'community') {
        const c = this.comm[s];
        if (c >= 0 && c < commIds.length) { col[o] = commRgb[c * 3]; col[o + 1] = commRgb[c * 3 + 1]; col[o + 2] = commRgb[c * 3 + 2]; } else col[o] = col[o + 1] = col[o + 2] = 84;
      } else {
        const r = mark[k], g = mark[k + 1], b = mark[k + 2], keep = lens === 'lineage' ? 1.1 : 0.42;
        const l = 0.3 * r + 0.59 * g + 0.11 * b;
        const lift = lens === 'lineage' ? 0 : 34;
        col[o] = byte(l + (r - l) * keep + lift); col[o + 1] = byte(l + (g - l) * keep + lift); col[o + 2] = byte(l + (b - l) * keep + lift * 1.2);
      }
    }
  }

  position(s: number, mix: number, out: { x: number; z: number }): void {
    const o = s * 4, m = this.move;
    out.x = m[o] + (m[o + 2] - m[o]) * mix; out.z = m[o + 1] + (m[o + 3] - m[o + 1]) * mix;
  }
  isLive(s: number): boolean { return this.phase[s] === LIVE; }
  /** Copies recent distinct cells, newest first. Returns how many. */
  readTrail(s: number, out: Int32Array): number {
    const n = Math.min(this.trailN[s], TRAIL, out.length);
    for (let i = 0; i < n; i++) out[i] = this.trail[s * TRAIL + ((this.trailN[s] - 1 - i) % TRAIL)];
    return n;
  }
}
const byte = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

const ATTR = /* glsl */ `
in vec4 aMove; in vec4 aCol; in vec4 aState; in vec4 aLife;
float bodyHeight() {
  float age = aState.y, young = step(3.5, mod(aState.w * 255.0 + 0.5, 8.0));
  return mix(mix(0.72, 1.0, smoothstep(0.05, 0.3, age)), 0.5 + 0.2 * smoothstep(0.0, 0.2, age), young);
}
`;

const BODY_VERT = /* glsl */ `
${COMMON}
${ATTR}
out vec3 vN, vP, vCol; out float vH, vEnergy, vSick, vHealth, vCarry, vHabit; flat out float vSun;
void main() {
  float life = mix(aLife.x, aLife.y, uMix);
  vec2 p = mix(aMove.xy, aMove.zw, uMix);
  float H = bodyHeight();
  float act = floor(aState.z * 255.0 + 0.5), flags = floor(aState.w * 255.0 + 0.5);
  float t = uTime * uMotion, ph = aLife.z * 6.2831;
  vec2 fwd = vec2(cos(aLife.w), sin(aLife.w));
  float g = max(-0.12, groundY(p));
  float d = distance(cameraPosition, vec3(p.x, g, p.y));
  float px = H * uPx / d;
  if (life < 0.01 || px < 4.0 * uDpr) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

  float moving = step(0.02, distance(aMove.xy, aMove.zw));
  float lean = 0.03 * sin(t * 1.1 + ph), bob = 0.0, squash = 1.0;
  if (act < 0.5) { squash = 0.86 + 0.02 * sin(t * 1.6 + ph); }
  else if (act < 1.5) { lean = 0.16 * moving; bob = 0.05 * abs(sin(t * 6.0 + ph)) * moving; }
  else if (act < 6.5) { lean = 0.14 + 0.10 * sin(t * 3.4 + ph); }
  else if (act < 8.5) { lean = 0.06 * sin(t * 7.0 + ph); bob = 0.02 * sin(t * 7.0 + ph); }
  else if (act < 9.5 || abs(act - 15.0) < 0.5) { lean = 0.16 + 0.03 * sin(t * 2.4 + ph); }
  else if (act < 11.5) { float k = fract(t * 1.3 + aLife.z); lean = 0.34 * exp(-k * 5.0) + 0.05; }
  else if (act < 12.5) { squash = 1.0 + 0.05 * sin(t * 4.0 + ph); }
  else { lean = 0.08 + 0.04 * sin(t * 2.0 + ph); }

  vec3 q = position * vec3(0.205 * mix(0.8, 1.0, H), H * squash, 0.205 * mix(0.8, 1.0, H));
  vec3 n = normalize(normal * vec3(1.0, 0.23, 1.0));
  float yaw = aLife.z * 6.2831, cy = cos(yaw), sy = sin(yaw);
  q.xz = mat2(cy, -sy, sy, cy) * q.xz; n.xz = mat2(cy, -sy, sy, cy) * n.xz;
  q.xz += fwd * lean * q.y * q.y;
  n = normalize(n + vec3(0.0, -dot(n.xz, fwd) * lean, 0.0));
  q *= smoothstep(0.0, 1.0, life);
  vec3 w = vec3(p.x, g + bob - 0.015, p.y) + q;
  vP = w; vN = n; vH = position.y;
  vCol = toLinear(aCol.rgb); vEnergy = aCol.a; vHealth = aState.x;
  vSick = mod(flags, 2.0); vCarry = mod(floor(flags / 2.0), 2.0); vHabit = mod(floor(flags / 8.0), 2.0);
  vSun = sunlit(p) * stormShade(p);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;
const BODY_FRAG = /* glsl */ `
${COMMON}
${UNTONE}
uniform vec3 uEmber, uViolet, uPale;
in vec3 vN, vP, vCol; in float vH, vEnergy, vSick, vHealth, vCarry, vHabit; flat in float vSun;
void main() {
  vec3 n = normalize(vN), V = normalize(cameraPosition - vP);
  float face = max(0.0, dot(n, V));
  float night = 1.0 - uDay;
  vec3 shell = mix(vec3(0.055, 0.06, 0.07), vCol, 0.55);
  vec3 col = lit(shell * 0.30, n, vSun, 0.55 + 0.45 * vH);
  // Inner light: the body's reserves, seen through its thickest part.
  float core = smoothstep(0.0, 0.45, vH) * (1.0 - smoothstep(0.62, 1.0, vH));
  float glow = (0.10 + 1.15 * vEnergy) * (0.30 + 0.70 * face * face) * (0.30 + 0.95 * core);
  col += vCol * glow * mix(0.95, 1.05, night) * mix(1.0, 1.25, uBodyLens);
  vec3 r = reflect(-V, n);
  col += studio(r) * (0.10 + 0.9 * pow(1.0 - face, 4.0)) * 1.1;
  col += uSunCol * vSun * 0.10 * pow(max(0.0, dot(r, uSunDir)), 24.0);
  col = mix(col, untone(vCol * (0.42 + 0.62 * face)), uBodyLens); // under a lens the colour is a reading, whatever the hour
  float tone = 1.0 - uBodyLens;
  col = mix(col, col * vec3(0.55, 0.53, 0.55), (1.0 - vHealth) * 0.6 * tone);
  // Infection climbs from the foot; carrying shows as a pale girdle; a running practice as a violet crown.
  float w = fwidth(vH) + 0.01;
  col = mix(col, uEmber * (0.30 + 0.12 * sin(uTime * 2.2 + vP.x * 5.0) * uMotion), vSick * (1.0 - smoothstep(0.10, 0.34, vH)) * 0.75 * tone);
  col += uPale * 0.55 * vCarry * tone * (1.0 - smoothstep(0.02, 0.02 + w, abs(vH - 0.42)));
  col += uViolet * 0.65 * vHabit * tone * smoothstep(0.90 - w, 0.90, vH);
  gl_FragColor = vec4(mix(col, uVoid, haze(vP) * 0.7), 1.0);
}
`;

const POINT_VERT = /* glsl */ `
${COMMON}
${UNTONE}
${ATTR}
out vec3 vCol, vGlow; out float vA, vR, vHalo;
uniform vec3 uEmber;
void main() {
  float life = mix(aLife.x, aLife.y, uMix);
  vec2 p = mix(aMove.xy, aMove.zw, uMix);
  float H = bodyHeight();
  vec3 w = vec3(p.x, surfaceY(p) + H * 0.55, p.y);
  float d = distance(cameraPosition, w), px = H * uPx / d;
  float far = 1.0 - smoothstep(7.0 * uDpr, 17.0 * uDpr, px);
  float night = 1.0 - uDay;
  float core = max(1.9 * uDpr, px * 0.20) * mix(0.8, 1.0, H);
  float halo = far * mix(2.0, 3.2, night) + (1.0 - far) * 4.0;
  float size = core * halo * 2.0;
  vec3 c = toLinear(aCol.rgb);
  c = mix(c, c / max(0.05, max(c.r, max(c.g, c.b))), 0.55 * (1.0 - uBodyLens));
  c = mix(c, uEmber, 0.55 * mod(floor(aState.w * 255.0 + 0.5), 2.0) * (1.0 - uBodyLens));
  float e = aCol.a;
  vCol = mix(c * (0.35 + 0.95 * e) * mix(0.92, 1.5, night), untone(c), uBodyLens);
  vGlow = mix(vCol, c, uBodyLens);
  vA = life * far; vR = 1.0 / halo;
  vHalo = life * (far * mix(0.12, 0.42, night) + (1.0 - far) * 0.16 * night * e) * (1.0 - 0.5 * uBodyLens);
  if (life < 0.01 || (vA < 0.01 && vHalo < 0.01)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  vec4 v = viewMatrix * vec4(w, 1.0);
  v.xyz *= 1.0 - min(0.02, 0.8 / d); // toward the eye, so that a body on a slope is not cut in half
  gl_Position = projectionMatrix * v;
  gl_PointSize = min(size, 220.0);
}
`;
const POINT_FRAG = /* glsl */ `
precision highp float;
in vec3 vCol, vGlow; in float vA, vR, vHalo;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0, w = fwidth(r);
  float core = 1.0 - smoothstep(vR - w * 0.5, vR + w * 0.7, r);
  float h = max(0.0, 1.0 - r); h = h * h * vHalo;
  float rim = 1.0 - smoothstep(vR + w, vR + w * 2.6, r);
  float a = core * vA, shade = (rim - core) * 0.35 * vA;
  // premultiplied: the core covers, a thin dark rim separates it from bright ground, the halo adds
  gl_FragColor = vec4(vCol * a + vGlow * h * (1.0 - a), max(a, shade));
}
`;

const LAMP_VERT = /* glsl */ `
${COMMON}
${ATTR}
uniform float uLampRes;
out vec3 vCol; out float vBody;
void main() {
  float life = mix(aLife.x, aLife.y, uMix);
  vec2 p = mix(aMove.xy, aMove.zw, uMix);
  gl_Position = vec4(p / uSize * 2.0, 0.0, 1.0);
  gl_PointSize = 5.4 * uLampRes / uSize;
  vec3 c = toLinear(aCol.rgb);
  float night = 1.0 - uDay;
  vCol = mix(c, vec3(0.65, 0.75, 0.9), 0.25) * life * (0.12 + aCol.a) * mix(0.08, 0.72, night * night);
  vBody = life * 0.9;
}
`;
const LAMP_FRAG = /* glsl */ `
precision highp float;
in vec3 vCol; in float vBody;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  float f = 1.0 - r; f *= f * f;
  gl_FragColor = vec4(vCol * f, vBody * (1.0 - smoothstep(0.02, 0.24, r)));
}
`;

/** A six-sided seed, broad above the foot and drawn to a cut tip. Unit height, unit widest radius. */
function seed(): InstancedBufferGeometry {
  const ring: [number, number][] = [[0.46, 0], [0.86, 0.2], [1, 0.46], [0.62, 0.84], [0.3, 1]];
  const p: number[] = [], n: number[] = [];
  const at = (k: number, i: number): [number, number, number] => { const a = ((i + (k % 2) * 0.5) / 6) * Math.PI * 2; return [Math.cos(a) * ring[k][0], ring[k][1], Math.sin(a) * ring[k][0]]; };
  const tri = (a: number[], b: number[], c: number[]): void => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(x[0], x[1], x[2]) || 1;
    for (const q of [a, b, c]) { p.push(...q); n.push(x[0] / l, x[1] / l, x[2] / l); }
  };
  for (let k = 0; k < ring.length - 1; k++) for (let i = 0; i < 6; i++) {
    const odd = k % 2; // rings are twisted half a step against each other, so facets are triangles
    const a = at(k, i), b = at(k, i + 1), c = at(k + 1, i + odd), d = at(k + 1, i + 1 + odd);
    if (odd) { tri(a, at(k + 1, i + 1), b); tri(a, at(k + 1, i), at(k + 1, i + 1)); } else { tri(a, c, b); tri(b, c, d); }
  }
  for (let i = 0; i < 6; i++) tri([0, 1, 0], at(4, i + 1), at(4, i));
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(n), 3));
  return g;
}

export class Bodies {
  readonly store = new BodyStore();
  private mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private points: Points<BufferGeometry, ShaderMaterial>;
  private lampScene = new Scene();
  private lamps: Points<BufferGeometry, ShaderMaterial>;
  private lampTarget: WebGLRenderTarget;
  private lens: Lens = 'natural';
  private ramp: Uint8Array = new Uint8Array(768);
  private commIds: Int32Array = new Int32Array(0);
  private commRgb = new Uint8Array(0);

  constructor(private scene: Scene, shared: Shared) {
    const ink = { uEmber: { value: linearColor(INK.ember) }, uViolet: { value: linearColor(INK.violet) }, uPale: { value: linearColor(INK.pale) } };
    this.mesh = new Mesh(seed(), new ShaderMaterial({ vertexShader: BODY_VERT, fragmentShader: BODY_FRAG, uniforms: { ...shared, ...ink } }));
    this.points = new Points(new BufferGeometry(), new ShaderMaterial({
      vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, uniforms: { ...shared, ...ink }, transparent: true, depthWrite: false,
      blending: NormalBlending, premultipliedAlpha: true,
    }));
    this.lampTarget = new WebGLRenderTarget(384, 384, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
    const { uLight: _own, ...rest } = shared; // the lamp pass writes uLight, so it must not also read it
    this.lamps = new Points(this.points.geometry, new ShaderMaterial({
      vertexShader: LAMP_VERT.replace(', uLight;', ';'), fragmentShader: LAMP_FRAG, uniforms: { ...rest, uLampRes: { value: 384 } }, transparent: true, depthTest: false, depthWrite: false,
      blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor,
    }));
    this.mesh.frustumCulled = this.points.frustumCulled = this.lamps.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.mesh, this.points);
    this.lampScene.add(this.lamps);
    shared.uLight.value = this.lampTarget.texture;
    this.bind();
  }

  private bind(): void {
    const st = this.store;
    for (const g of [this.mesh.geometry, this.points.geometry]) {
      const inst = g === this.mesh.geometry;
      const put = (name: string, a: Float32Array | Uint8Array, norm: boolean): void => {
        const b = inst ? new InstancedBufferAttribute(a, 4, norm) : new BufferAttribute(a, 4, norm);
        b.setUsage(DynamicDrawUsage);
        g.setAttribute(name, b);
      };
      put('aMove', st.move, false); put('aCol', st.col, true); put('aState', st.state, true); put('aLife', st.life, false);
    }
    // three sizes a non-indexed draw from `position`; the points take theirs from aMove
    this.points.geometry.setAttribute('position', this.points.geometry.getAttribute('aMove'));
    this.sync();
  }
  private sync(): void {
    const n = this.store.high;
    this.mesh.geometry.instanceCount = n;
    this.points.geometry.setDrawRange(0, n);
    for (const g of [this.mesh.geometry, this.points.geometry]) for (const k of ['aMove', 'aCol', 'aState', 'aLife']) {
      const a = g.getAttribute(k) as BufferAttribute;
      a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true;
    }
  }

  resize(size: number): void {
    const r = Math.min(1024, size * 4);
    this.lampTarget.setSize(r, r);
    this.lamps.material.uniforms.uLampRes.value = r;
    this.store.clear();
    this.sync();
  }
  frame(m: FrameMsg, relief: Relief, mix: number, snap: boolean): void {
    if (this.store.frame(m, relief, mix, snap)) { this.mesh.geometry.dispose(); this.points.geometry.dispose(); this.bind(); }
    this.store.paint(this.lens, this.ramp, this.commIds, this.commRgb);
    this.sync();
  }
  setLens(l: Lens): void {
    this.lens = l;
    this.ramp = rampBytes(LENS[l].ramp);
    this.repaint();
  }
  setCommunities(ids: Int32Array): void {
    this.commIds = ids;
    this.commRgb = new Uint8Array(ids.length * 3);
    for (let i = 0; i < ids.length; i++) {
      const v = parseInt(communityStyle(ids[i]).color.slice(1), 16);
      this.commRgb[i * 3] = v >> 16; this.commRgb[i * 3 + 1] = (v >> 8) & 255; this.commRgb[i * 3 + 2] = v & 255;
    }
    if (this.lens === 'community') this.repaint();
  }
  private repaint(): void { this.store.paint(this.lens, this.ramp, this.commIds, this.commRgb); this.sync(); }

  renderLamps(r: WebGLRenderer, cam: Camera): void {
    r.setRenderTarget(this.lampTarget);
    r.setClearColor(0, 0);
    r.clear(true, false, false);
    if (this.store.high > 0) r.render(this.lampScene, cam);
  }
  dispose(): void {
    this.scene.remove(this.mesh, this.points);
    this.mesh.geometry.dispose(); this.points.geometry.dispose();
    this.mesh.material.dispose(); this.points.material.dispose(); this.lamps.material.dispose();
    this.lampTarget.dispose();
  }
}
