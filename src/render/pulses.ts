import { AdditiveBlending, BufferAttribute, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, type Scene } from 'three';
import { EV } from '../engine/types.ts';
import type { PulseMsg } from '../host/protocol.ts';
import { COMMON, type Shared } from './glsl.ts';
import { INK, linear } from './palette.ts';
import type { Relief } from './relief.ts';
import { ARC, ribbon } from './ties.ts';

const RINGS = 384, THREADS = 256;
/** A fast world reports more than an eye can follow; an even sample is drawn, never a chosen one. */
const PER_MESSAGE = 140;

/** ring styles */ const RIPPLE = 0, BLOOM = 1, FADE = 2, SPARK = 3, GLINT = 4;
interface Look { ring?: number; thread?: 1 | 2; ink: keyof typeof INK; size: number; life: number; gain: number }
const LOOK: Record<number, Look> = {
  [EV.BIRTH]: { ring: BLOOM, ink: 'pale', size: 1.5, life: 2.2, gain: 1 },
  [EV.DEATH]: { ring: FADE, ink: 'ember', size: 1.2, life: 2.6, gain: 0.9 },
  [EV.KILL]: { ring: SPARK, ink: 'ember', size: 1.3, life: 0.9, gain: 1.3 },
  [EV.STRIKE]: { ring: SPARK, ink: 'ember', size: 0.9, life: 0.6, gain: 1 },
  [EV.PREDATION]: { ring: SPARK, ink: 'ember', size: 1, life: 0.7, gain: 0.9 },
  [EV.SEIZE]: { thread: 1, ink: 'ember', size: 1, life: 1, gain: 0.7 },
  [EV.GIVE]: { thread: 1, ink: 'blue', size: 1, life: 1.2, gain: 0.9 },
  [EV.SWAP]: { thread: 2, ink: 'silver', size: 1, life: 1.3, gain: 0.8 },
  [EV.SIGNAL]: { ring: RIPPLE, ink: 'violet', size: 1.4, life: 1.4, gain: 0.42 },
  [EV.HEED]: { thread: 1, ink: 'violet', size: 1, life: 1, gain: 0.4 },
  [EV.STORY]: { thread: 1, ink: 'violet', size: 1, life: 1.6, gain: 0.6 },
  [EV.MATE]: { ring: RIPPLE, ink: 'pale', size: 0.8, life: 1.4, gain: 0.5 },
  [EV.DISCOVERY]: { ring: GLINT, ink: 'violet', size: 1.6, life: 2.4, gain: 1.2 },
  [EV.PRACTICE_NEW]: { ring: GLINT, ink: 'violet', size: 1, life: 1.6, gain: 0.7 },
  [EV.PRACTICE_COPIED]: { thread: 1, ink: 'violet', size: 1, life: 1.3, gain: 0.6 },
  [EV.RECIPE_LEARNED]: { ring: GLINT, ink: 'violet', size: 0.8, life: 1.3, gain: 0.5 },
  [EV.WORD_NEW]: { ring: GLINT, ink: 'violet', size: 0.8, life: 1.3, gain: 0.4 },
  [EV.MARK]: { ring: GLINT, ink: 'violet', size: 0.9, life: 1.6, gain: 0.8 },
  [EV.READ]: { ring: RIPPLE, ink: 'violet', size: 0.6, life: 1, gain: 0.4 },
  [EV.AFFIX]: { ring: GLINT, ink: 'silver', size: 0.9, life: 1.2, gain: 0.6 },
  [EV.DISMANTLE]: { ring: RIPPLE, ink: 'silver', size: 0.8, life: 1, gain: 0.4 },
  [EV.TAKE_OTHERS]: { ring: RIPPLE, ink: 'silver', size: 0.6, life: 0.9, gain: 0.35 },
  [EV.SOW]: { ring: GLINT, ink: 'silver', size: 0.6, life: 1.2, gain: 0.4 },
  [EV.FIRE]: { ring: SPARK, ink: 'ember', size: 2.2, life: 1.4, gain: 1.2 },
  [EV.INFECTED]: { thread: 1, ink: 'ember', size: 1, life: 1.2, gain: 0.4 },
};
const INKS = Object.fromEntries((Object.keys(INK) as (keyof typeof INK)[]).map((k) => [k, linear(INK[k])])) as Record<keyof typeof INK, [number, number, number]>;

const RING_SEG = 40;
const RING_VERT = /* glsl */ `
${COMMON}
in vec4 aAt; in vec4 aInk; in vec4 aHow;
out float vS, vA, vK; flat out float vKind; out vec3 vC; out vec2 vQ;
void main() {
  // aAt: x z size kind · aInk: rgb gain · aHow: born life seed unused
  float t = (uTime - aHow.x) / aHow.y, kind = aAt.w;
  if (t < 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float ease = 1.0 - pow(1.0 - t, 3.0);
  float grow = kind < 0.5 ? ease : kind < 1.5 ? ease : kind < 2.5 ? 1.0 - 0.75 * ease : kind < 3.5 ? 0.3 + 0.7 * ease : 0.55 + 0.45 * ease;
  grow = mix(0.7, grow, uMotion);
  vec2 dir = position.xy; float side = position.z; // 0 inner, 1 outer
  float d0 = distance(cameraPosition, vec3(aAt.x, surfaceY(aAt.xy), aAt.y)), unit = d0 / uPx * uDpr;
  float R = aAt.z * grow, w = max(R * 0.055, 2.4 * unit);
  R = max(R, 3.0 * unit);
  vec2 p = aAt.xy + dir * (R + (side - 0.5) * w);
  p = clamp(p, vec2(-uSize * 0.5), vec2(uSize * 0.5));
  vec4 v = viewMatrix * vec4(p.x, surfaceY(p) + 0.07, p.y, 1.0);
  v.xyz *= 1.0 - 0.15 / d0;
  gl_Position = projectionMatrix * v;
  float fade = pow(1.0 - t, 1.6) * smoothstep(0.0, 0.06, t);
  vS = side; vKind = kind; vC = kind > 1.5 && kind < 2.5 ? mix(aInk.rgb, vec3(0.16, 0.16, 0.18), smoothstep(0.15, 0.8, t)) : aInk.rgb;
  vA = fade * aInk.a * mix(1.0, 1.25, 1.0 - uDay);
  vK = atan(dir.y, dir.x);
}
`;
const RING_FRAG = /* glsl */ `
precision highp float;
in float vS, vA, vK; flat in float vKind; in vec3 vC;
void main() {
  float a = 1.0 - smoothstep(0.15, 1.0, abs(vS - 0.5) * 2.0);
  if (vKind > 2.5 && vKind < 3.5) a *= smoothstep(0.35, 0.9, abs(cos(vK * 4.0)));      // strike: broken into rays
  if (vKind > 3.5) a *= smoothstep(0.80, 0.93, abs(cos(vK * 2.0)));                      // glint: four ticks
  gl_FragColor = vec4(vC * vA * a, 1.0);
}
`;
const POST_VERT = /* glsl */ `
${COMMON}
in vec4 aAt; in vec4 aInk; in vec4 aHow;
out vec2 vQ; out float vA; out vec3 vC; flat out float vKind;
void main() {
  // the upright half of a pulse: a filament that rises at a birth, sinks at a death, flashes at a blow
  float t = (uTime - aHow.x) / aHow.y, kind = aAt.w;
  if (t < 0.0 || t >= 1.0 || kind < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float e = 1.0 - pow(1.0 - t, 3.0);
  bool flash = kind > 2.5 && kind < 3.5;
  float h = kind < 1.5 ? 2.6 * e : kind < 2.5 ? 1.5 * (1.0 - e) + 0.1 : flash ? 0.0 : 0.8;
  h *= aAt.z / 1.3;
  vec3 c = vec3(aAt.x, surfaceY(aAt.xy) + (flash ? 0.5 : h * 0.5), aAt.y);
  vec4 v = projectionMatrix * viewMatrix * vec4(c, 1.0);
  float unit = uPx / distance(cameraPosition, c);
  vec2 px = flash ? vec2(max(6.0 * uDpr, unit * 0.55 * aAt.z) * (0.5 + 0.5 * e)) : vec2(max(1.3 * uDpr, 0.035 * unit), max(3.0 * uDpr, h * 0.5 * unit));
  v.xy += position.xy * px * 2.0 / uView * v.w;
  gl_Position = v;
  vQ = position.xy; vKind = kind; vC = aInk.rgb;
  vA = aInk.a * pow(1.0 - t, flash ? 2.5 : 1.4) * smoothstep(0.0, 0.05, t);
}
`;
const POST_FRAG = /* glsl */ `
precision highp float;
in vec2 vQ; in float vA; in vec3 vC; flat in float vKind;
void main() {
  float a;
  if (vKind > 2.5 && vKind < 3.5) { vec2 q = abs(vQ); a = max(0.0, 1.0 - (q.x + q.y)) * exp(-7.0 * min(q.x, q.y)); }
  else a = (1.0 - smoothstep(0.3, 1.0, abs(vQ.x))) * (1.0 - smoothstep(0.0, 1.0, vQ.y * 0.5 + 0.5));
  gl_FragColor = vec4(vC * a * vA * 1.3, 1.0);
}
`;
const THREAD_VERT = /* glsl */ `
${COMMON}
${ARC}
in vec4 aAt; in vec4 aInk; in vec4 aHow;
out float vT, vSide, vA, vHead, vBoth; out vec3 vC;
void main() {
  float t = (uTime - aHow.x) / aHow.y;
  if (t < 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 w;
  gl_Position = arcPoint(aAt.xy, aAt.zw, position.x, position.y, 1.6, 0.8, w);
  vT = position.x; vSide = position.y; vHead = mix(0.5, t * 1.25, uMotion); vBoth = aHow.w; vC = aInk.rgb;
  vA = aInk.a * (1.0 - smoothstep(0.7, 1.0, t));
}
`;
const THREAD_FRAG = /* glsl */ `
precision highp float;
in float vT, vSide, vA, vHead, vBoth; in vec3 vC;
float bead(float x) { return smoothstep(0.42, 0.0, x) * step(0.0, x) + smoothstep(0.03, 0.0, -x) * step(x, 0.0); }
void main() {
  float a = bead(vHead - vT);
  if (vBoth > 1.5) a = max(a, bead(vHead - (1.0 - vT)));
  a = (a + 0.08) * (1.0 - smoothstep(0.3, 1.0, abs(vSide)));
  gl_FragColor = vec4(vC * a * vA * 1.5, 1.0);
}
`;

const PIN_VERT = /* glsl */ `
${COMMON}
in vec4 aPin; in vec4 aInk;
out vec2 vQ; out vec3 vC; out float vA, vCap;
void main() {
  // aPin: x z height cap(0 stem, 1 cap)
  float gy = surfaceY(aPin.xy), dist0 = distance(cameraPosition, vec3(aPin.x, gy, aPin.y)), unit = uPx / dist0;
  float h = max(aPin.z, 14.0 * uDpr / unit);
  vCap = aPin.w;
  vec3 c = vec3(aPin.x, gy + (aPin.w > 0.5 ? h : h * 0.5), aPin.y);
  vec4 v = projectionMatrix * viewMatrix * vec4(c, 1.0);
  vec2 px = aPin.w > 0.5 ? vec2(4.2 * uDpr) : vec2(0.9 * uDpr, h * 0.5 * unit);
  v.xy += position.xy * px * 2.0 / uView * v.w;
  gl_Position = v; vQ = position.xy; vC = aInk.rgb; vA = aInk.a;
}
`;
const PIN_FRAG = /* glsl */ `
precision highp float;
in vec2 vQ; in vec3 vC; in float vA, vCap;
void main() {
  float a;
  if (vCap > 0.5) { float d = abs(vQ.x) + abs(vQ.y), w = fwidth(d); a = (1.0 - smoothstep(0.9 - w, 0.9, d)) * mix(0.35, 1.0, smoothstep(0.55 - w, 0.55, d)); }
  else a = 0.55 * (0.25 + 0.75 * (vQ.y * 0.5 + 0.5)) * (1.0 - smoothstep(0.4, 1.0, abs(vQ.x)));
  gl_FragColor = vec4(vC, a * vA);
}
`;

function quad(): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}
const HARM = /death|died|die|kill|strike|violen|fire|burn|storm|drought|outbreak|epidemic|infect|predat|extinct|collapse|starv|seiz|harm|attack/i;
const CULTURE = /discover|word|practice|mark|story|signal|recipe|knowledge|dialect|language|pattern|invent|read|learn|tradition/i;
const BIRTH = /birth|born|found|first|appear/i;

export interface PlacedEvent { cell: number; kind: string; tick: number; weight: number }

/** Small transient marks, one per thing that actually happened, and pins for things that once did. */
export class Pulses {
  private rings: { at: Float32Array; ink: Float32Array; how: Float32Array; next: number; geo: InstancedBufferGeometry };
  private threads: { at: Float32Array; ink: Float32Array; how: Float32Array; next: number; geo: InstancedBufferGeometry };
  private pinGeo = quad();
  private pinCap = 0;
  private pinMesh: Mesh;
  private meshes: Mesh[] = [];
  private mats: ShaderMaterial[] = [];
  private until = 0;
  private pins: PlacedEvent[] = [];
  private pinsOn = true;

  constructor(private scene: Scene, private shared: Shared) {
    const ring = new InstancedBufferGeometry(), p = new Float32Array((RING_SEG + 1) * 6), idx: number[] = [];
    for (let i = 0; i <= RING_SEG; i++) {
      const a = (i / RING_SEG) * Math.PI * 2;
      for (let k = 0; k < 2; k++) p.set([Math.cos(a), Math.sin(a), k], (i * 2 + k) * 3);
      if (i < RING_SEG) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    }
    ring.setAttribute('position', new BufferAttribute(p, 3)); ring.setIndex(idx);
    this.rings = this.pool(ring, RINGS);
    this.threads = this.pool(ribbon(), THREADS);
    const post = quad();
    for (const k of ['aAt', 'aInk', 'aHow']) post.setAttribute(k, ring.getAttribute(k));
    post.instanceCount = RINGS;
    this.add(ring, RING_VERT, RING_FRAG, 3, true);
    this.add(post, POST_VERT, POST_FRAG, 7, true);
    this.add(this.threads.geo, THREAD_VERT, THREAD_FRAG, 7, true);
    this.pinMesh = this.add(this.pinGeo, PIN_VERT, PIN_FRAG, 8, false);
    this.pinMesh.visible = false;
  }
  private pool(geo: InstancedBufferGeometry, n: number) {
    const mk = (k: string): Float32Array => { const d = new Float32Array(n * 4), a = new InstancedBufferAttribute(d, 4); a.setUsage(DynamicDrawUsage); geo.setAttribute(k, a); return d; };
    const at = mk('aAt'), ink = mk('aInk'), how = mk('aHow');
    for (let i = 0; i < n; i++) { how[i * 4] = -1e6; how[i * 4 + 1] = 1; }
    geo.instanceCount = n;
    return { at, ink, how, next: 0, geo };
  }
  private add(g: InstancedBufferGeometry, v: string, f: string, order: number, glow: boolean): Mesh {
    const m = new ShaderMaterial({ vertexShader: v, fragmentShader: f, uniforms: { ...this.shared }, transparent: true, depthWrite: false, side: DoubleSide });
    if (glow) m.blending = AdditiveBlending;
    const o = new Mesh(g, m);
    o.frustumCulled = false; o.renderOrder = order;
    this.mats.push(m); this.meshes.push(o); this.scene.add(o);
    return o;
  }

  emit(m: PulseMsg, relief: Relief, now: number): void {
    const d = m.data, n = d.length >> 2, total = relief.size * relief.size;
    const stride = Math.max(1, n / PER_MESSAGE);
    let rings = false, threads = false;
    for (let x = 0; x < n; x += stride) {
      const i = Math.floor(x) * 4, look = LOOK[d[i]], cell = d[i + 1], other = d[i + 2];
      if (!look || cell < 0 || cell >= total) continue;
      const mag = Math.min(1.5, 0.75 + 0.5 * Math.sqrt(Math.max(0, d[i + 3]) / 100));
      const c = INKS[look.ink];
      // spread within a message so that one tick's events do not blink in unison
      const born = now + (x / n) * 0.25;
      if (look.thread && other >= 0 && other < total && other !== cell) {
        const P = this.threads, o = P.next * 4;
        P.next = (P.next + 1) % THREADS;
        P.at[o] = relief.cellX(cell); P.at[o + 1] = relief.cellZ(cell); P.at[o + 2] = relief.cellX(other); P.at[o + 3] = relief.cellZ(other);
        // SEIZE is reported by the taker: matter travels the other way
        if (d[i] === EV.SEIZE) { const a = P.at[o], b = P.at[o + 1]; P.at[o] = P.at[o + 2]; P.at[o + 1] = P.at[o + 3]; P.at[o + 2] = a; P.at[o + 3] = b; }
        P.ink.set(c, o); P.ink[o + 3] = look.gain;
        P.how[o] = born; P.how[o + 1] = look.life; P.how[o + 2] = 0; P.how[o + 3] = look.thread;
        threads = true;
      } else {
        const P = this.rings, o = P.next * 4;
        P.next = (P.next + 1) % RINGS;
        // an exchange inside one cell has no distance to cross: it shows as a small ring
        P.at[o] = relief.cellX(cell); P.at[o + 1] = relief.cellZ(cell); P.at[o + 2] = look.thread ? 0.45 : look.size * mag; P.at[o + 3] = look.ring ?? RIPPLE;
        P.ink.set(c, o); P.ink[o + 3] = look.gain;
        P.how[o] = born; P.how[o + 1] = look.life;
        rings = true;
      }
      this.until = Math.max(this.until, born + look.life);
    }
    if (rings) this.flush(this.rings.geo);
    if (threads) this.flush(this.threads.geo);
  }
  private flush(g: InstancedBufferGeometry): void { for (const k of ['aAt', 'aInk', 'aHow']) (g.getAttribute(k) as InstancedBufferAttribute).needsUpdate = true; }
  update(now: number): void { const on = now < this.until; for (let i = 0; i < 3; i++) this.meshes[i].visible = on; }

  showEvents(list: PlacedEvent[], relief: Relief | null): void { this.pins = list; this.place(relief); }
  setPins(on: boolean): void { this.pinsOn = on; this.pinMesh.visible = on && this.pinGeo.instanceCount > 0; }
  place(relief: Relief | null): void {
    this.pinGeo.instanceCount = 0;
    if (!relief) { this.pinMesh.visible = false; return; }
    const total = relief.size * relief.size, list = this.pins.filter((e) => e.cell >= 0 && e.cell < total);
    const need = list.length * 2;
    if (need > this.pinCap) {
      this.pinCap = Math.max(64, need);
      this.pinGeo.dispose();
      this.pinGeo.setAttribute('aPin', new InstancedBufferAttribute(new Float32Array(this.pinCap * 4), 4));
      this.pinGeo.setAttribute('aInk', new InstancedBufferAttribute(new Float32Array(this.pinCap * 4), 4));
    }
    if (need) {
      const pin = this.pinGeo.getAttribute('aPin') as InstancedBufferAttribute, ink = this.pinGeo.getAttribute('aInk') as InstancedBufferAttribute;
      let lo = Infinity, hi = -Infinity, top = 1e-6;
      for (const e of list) { lo = Math.min(lo, e.tick); hi = Math.max(hi, e.tick); top = Math.max(top, e.weight); }
      const stack = new Map<number, number>();
      list.forEach((e, i) => {
        const up = stack.get(e.cell) ?? 0;
        stack.set(e.cell, up + 1);
        const h = 1.6 + 2.6 * Math.sqrt(Math.max(0, e.weight) / top) + up * 0.7;
        const c = INKS[HARM.test(e.kind) ? 'ember' : CULTURE.test(e.kind) ? 'violet' : BIRTH.test(e.kind) ? 'pale' : 'silver'];
        const a = 0.35 + 0.6 * (hi > lo ? (e.tick - lo) / (hi - lo) : 1);
        for (let k = 0; k < 2; k++) {
          pin.setXYZW(i * 2 + k, relief.cellX(e.cell), relief.cellZ(e.cell), h, k);
          ink.setXYZW(i * 2 + k, c[0], c[1], c[2], a);
        }
      });
      pin.needsUpdate = true; ink.needsUpdate = true;
      this.pinGeo.instanceCount = need;
    }
    this.pinMesh.visible = this.pinsOn && need > 0;
  }
  clearTransient(): void {
    for (const p of [this.rings, this.threads]) { for (let i = 0; i < p.how.length; i += 4) p.how[i] = -1e6; this.flush(p.geo); }
    this.until = 0;
  }
  clear(): void { this.clearTransient(); this.pins = []; this.place(null); }
  dispose(): void { for (const o of this.meshes) { this.scene.remove(o); o.geometry.dispose(); } for (const m of this.mats) m.dispose(); }
}
