import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Points,
  ShaderMaterial, type IUniform, type Scene,
} from 'three';
import type { LayersMsg } from '../host/protocol.ts';
import { COMMON, type Shared } from './glsl.ts';
import { INK, linearColor } from './palette.ts';
import type { Relief } from './relief.ts';

const hash = (n: number, k: number): number => { let x = Math.imul(n + 1, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca77); x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d); return ((x ^ (x >>> 13)) >>> 0) / 4294967296; };

/** A growable set of instances with vec4 attributes; writes happen only when a layers message arrives. */
class Instances {
  readonly data: Float32Array[] = [];
  count = 0;
  private cap = 0;
  constructor(readonly geo: InstancedBufferGeometry, private names: string[], cap: number) { this.reserve(cap); }
  reserve(n: number): void {
    if (n <= this.cap) return;
    this.cap = Math.max(n, this.cap * 2);
    this.geo.dispose();
    this.names.forEach((k, i) => {
      this.data[i] = new Float32Array(this.cap * 4);
      const a = new InstancedBufferAttribute(this.data[i], 4); a.setUsage(DynamicDrawUsage);
      this.geo.setAttribute(k, a);
    });
  }
  flush(n: number): void {
    this.count = n;
    this.geo.instanceCount = n;
    for (const k of this.names) { const a = this.geo.getAttribute(k) as InstancedBufferAttribute; a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true; }
  }
}

/** Chamfered prism, flat-shaded: the one part every built thing is stacked from. */
function slab(sides: number): InstancedBufferGeometry {
  const ring: [number, number][] = [[1, 0], [1, 0.72], [0.86, 1]];
  const p: number[] = [], n: number[] = [];
  const at = (k: number, i: number): number[] => { const a = (i / sides) * Math.PI * 2; return [Math.cos(a) * ring[k][0], ring[k][1], Math.sin(a) * ring[k][0]]; };
  for (let i = 0; i < sides; i++) {
    const m = ((i + 0.5) / sides) * Math.PI * 2, c = Math.cos(m), s = Math.sin(m);
    for (let k = 0; k < 2; k++) {
      p.push(...at(k, i), ...at(k + 1, i), ...at(k, i + 1), ...at(k, i + 1), ...at(k + 1, i), ...at(k + 1, i + 1));
      const up = k === 0 ? 0 : 0.5, l = Math.hypot(1, up);
      for (let q = 0; q < 6; q++) n.push(c / l, up / l, s / l);
    }
    p.push(0, 1, 0, ...at(2, i + 1), ...at(2, i));
    for (let q = 0; q < 3; q++) n.push(0, 1, 0);
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(n), 3));
  return g;
}

const SLAB_VERT = /* glsl */ `
${COMMON}
in vec4 aPlace; in vec4 aForm; in vec4 aStuff;
out vec3 vN, vP; out vec4 vStuff; flat out float vSun; out float vLift;
void main() {
  // aPlace: x z base height · aForm: radius x, radius z, thickness, turn · aStuff: hardness insulation lustre seed
  float c = cos(aForm.w), s = sin(aForm.w);
  vec3 q = position * vec3(aForm.x, aForm.z, aForm.y);
  q.xz = mat2(c, -s, s, c) * q.xz;
  vec3 n = normal; n.xz = mat2(c, -s, s, c) * n.xz;
  vec3 w = vec3(aPlace.x, aPlace.y + aPlace.w, aPlace.z) + q;
  vP = w; vN = n; vStuff = aStuff; vLift = aPlace.w;
  vSun = sunlit(aPlace.xz) * stormShade(aPlace.xz);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;
const SLAB_FRAG = /* glsl */ `
${COMMON}
in vec3 vN, vP; in vec4 vStuff; flat in float vSun; in float vLift;
void main() {
  vec3 n = normalize(vN), V = normalize(cameraPosition - vP);
  float hard = vStuff.x, soft = vStuff.y, shine = vStuff.z;
  // Colour follows matter: hard is pale stone, insulating is matt and warm-dark, lustrous is polished metal.
  vec3 alb = mix(vec3(0.050, 0.048, 0.047), vec3(0.115, 0.125, 0.145), hard);
  alb = mix(alb, vec3(0.075, 0.068, 0.064), soft * 0.55);
  alb *= 0.82 + 0.36 * vStuff.w;
  float ground = vP.y - surfaceY(vP.xz);
  float ao = 0.35 + 0.65 * smoothstep(-0.02, 0.35, ground);
  vec3 col = lit(alb, n, vSun, ao);
  vec3 r = reflect(-V, n);
  float fr = pow(1.0 - max(0.0, dot(n, V)), 4.0);
  col += studio(r) * mix(0.08 + 0.35 * fr, 0.75, shine * 0.8) * mix(vec3(1.0), vec3(0.95, 0.97, 1.05), shine);
  col += uSunCol * vSun * (0.03 + 0.16 * shine) * pow(max(0.0, dot(r, uSunDir)), mix(14.0, 70.0, max(hard, shine)));
  col += textureLod(uLight, uvOf(vP.xz), 0.0).rgb * (alb + 0.05) * 0.9 * ao;
  col += texture(uLayB, uvOf(vP.xz)).g * vec3(1.0, 0.2, 0.05) * (alb + 0.03) * 1.6 * ao;
  gl_FragColor = vec4(mix(col, uVoid, haze(vP) * 0.85), 1.0);
}
`;

const GLYPH_VERT = /* glsl */ `
${COMMON}
in vec4 aMark;
out vec2 vQ; out float vA; flat out float vForm, vPlain;
void main() {
  vec2 p = aMark.xy;
  vec3 c = vec3(p.x, surfaceY(p) + 0.62, p.y);
  float d = distance(cameraPosition, c), unit = uPx / d;
  float px = max(0.24 * unit, 1.5 * uDpr);
  vPlain = 1.0 - smoothstep(6.0 * uDpr, 9.0 * uDpr, px);
  vQ = position.xy * 1.25; vForm = aMark.z;
  vA = (0.35 + 0.65 * aMark.w) * (1.0 - haze(c)) * (1.0 - 0.85 * uGroundLens) * (1.0 - 0.6 * uBodyLens);
  vec4 v = projectionMatrix * viewMatrix * vec4(c, 1.0);
  v.xy += position.xy * px * 2.0 / uView * v.w;
  gl_Position = v;
}
`;
/** Each of the ten bits of a form is one stroke of a 3×3 lattice, so equal glyphs are equal symbols. */
const GLYPH_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uViolet;
in vec2 vQ; in float vA; flat in float vForm, vPlain;
float seg(vec2 p, vec2 a, vec2 b) { vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
void main() {
  vec2 p = vQ;
  const float S = 0.62;
  float d = 9.0;
  int f = int(vForm + 0.5);
  d = min(d, seg(p, vec2(0.0, -S), vec2(0.0, S)) + (((f >> 0) & 1) == 1 ? 0.0 : 9.0));
  d = min(d, seg(p, vec2(-S, S), vec2(0.0, S)) + (((f >> 1) & 1) == 1 ? 0.0 : 9.0));
  d = min(d, seg(p, vec2(0.0, S), vec2(S, 0.0)) + (((f >> 2) & 1) == 1 ? 0.0 : 9.0));
  d = min(d, seg(p, vec2(-S, 0.0), vec2(0.0, 0.0)) + (((f >> 3) & 1) == 1 ? 0.0 : 9.0));
  d = min(d, seg(p, vec2(0.0, 0.0), vec2(S, -S)) + (((f >> 4) & 1) == 1 ? 0.0 : 9.0));
  d = min(d, seg(p, vec2(-S, -S), vec2(-S, 0.0)) + (((f >> 5) & 1) == 1 ? 0.0 : 9.0));
  d = min(d, seg(p, vec2(S, 0.0), vec2(S, S)) + (((f >> 6) & 1) == 1 ? 0.0 : 9.0));
  d = min(d, seg(p, vec2(-S, -S), vec2(0.0, -S)) + (((f >> 7) & 1) == 1 ? 0.0 : 9.0));
  d = min(d, seg(p, vec2(-S, S), vec2(0.0, 0.0)) + (((f >> 8) & 1) == 1 ? 0.0 : 9.0));
  d = min(d, seg(p, vec2(0.0, -S), vec2(S, 0.0)) + (((f >> 9) & 1) == 1 ? 0.0 : 9.0));
  d = min(d, length(p) - 0.03); // the blank form is still a point
  float w = fwidth(p.x);
  float line = 1.0 - smoothstep(0.055, 0.055 + w * 1.4, d);
  float dot1 = 1.0 - smoothstep(0.55, 0.55 + w * 1.5, abs(p.x) + abs(p.y));
  // Too far off to be read, a mark is a faint stain on the ground. An old world holds thousands; only the living may look like lights.
  float a = mix(line * 0.62, dot1 * 0.26, vPlain) * vA;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uViolet * mix(1.1, 0.7, vPlain), a);
}
`;

const FIRE_PER_CELL = 16, FIRE_CAP = 6400;
const FIRE_VERT = /* glsl */ `
${COMMON}
in vec4 aFire;
out vec3 vC; out float vA;
void main() {
  // aFire: x z heat seed. Particle phase is a pure function of time; nothing is spawned or tracked.
  float k = mod(aFire.w, ${FIRE_PER_CELL}.0), h1 = hash11(aFire.w * 0.731 + 3.1), h2 = hash11(aFire.w * 1.37 + 9.7), h3 = hash11(aFire.w * 2.11);
  float spark = step(${(FIRE_PER_CELL - 4).toFixed(1)}, k), core = step(k, 0.5);
  float heat = sqrt(aFire.z);
  float life = mix(0.9, 2.6, spark) * (0.7 + 0.6 * h3);
  float t = fract((uTime * mix(0.15, 1.0, uMotion)) / life + h2);
  float rise = mix(1.1, 3.6, spark) * heat;
  vec2 p = aFire.xy + (vec2(h1, h2) - 0.5) * mix(0.75, 0.5, spark) * (1.0 - 0.6 * t * (1.0 - spark));
  p += spark * 0.5 * t * vec2(sin(t * 6.0 + h1 * 9.0), cos(t * 5.0 + h3 * 9.0));
  vec3 w = vec3(p.x, surfaceY(p) + 0.05 + rise * t, p.y);
  if (core > 0.5) w = vec3(aFire.x, surfaceY(aFire.xy) + 0.3, aFire.y);
  float d = distance(cameraPosition, w);
  float size = core > 0.5 ? 3.4 * heat : spark > 0.5 ? 0.05 : mix(0.42, 0.10, t) * heat;
  float px = size * uPx / d, least = core > 0.5 ? 5.0 * uDpr : 1.1 * uDpr;
  vA = (core > 0.5 ? 0.30 : spark > 0.5 ? 0.9 * (1.0 - t) : 0.5 * (1.0 - t) * smoothstep(0.0, 0.12, t)) * min(1.0, px / least + 0.35) * (1.0 - haze(w));
  vC = core > 0.5 ? vec3(1.0, 0.24, 0.06) : mix(vec3(2.2, 1.0, 0.42), vec3(1.3, 0.20, 0.05), smoothstep(0.05, 0.6, t));
  vC *= core > 0.5 ? mix(0.7, 1.0, 1.0 - uDay) * (0.92 + 0.08 * sin(uTime * 9.0 + aFire.w) * uMotion) : 1.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  gl_PointSize = min(300.0, max(least, px));
}
`;
const FIRE_FRAG = /* glsl */ `
precision highp float;
in vec3 vC; in float vA;
void main() { float r = 1.0 - min(1.0, length(gl_PointCoord - 0.5) * 2.0); gl_FragColor = vec4(vC * vA * r * r, 1.0); }
`;

const TUFT_SIDE = 170, TUFT_STEP = 0.27;
const TUFT_VERT = /* glsl */ `
${COMMON}
out vec3 vC; out float vH, vF; out vec3 vP;
void main() {
  // An endless lattice around the point of interest: position comes from the instance number alone.
  vec2 ij = vec2(float(gl_InstanceID % ${TUFT_SIDE}), float(gl_InstanceID / ${TUFT_SIDE})) - ${(TUFT_SIDE / 2).toFixed(1)};
  vec2 cell = floor(uFocus.xz / ${TUFT_STEP}) + ij;
  float h1 = hash12(cell + 17.0), h2 = hash12(cell * 1.31 + 71.0), h3 = hash12(cell * 0.77 + 5.0);
  vec2 p = (cell + vec2(h1, h2)) * ${TUFT_STEP};
  float reach = ${((TUFT_SIDE * TUFT_STEP) / 2).toFixed(2)};
  float fade = 1.0 - smoothstep(0.62, 0.98, distance(p, uFocus.xz) / reach);
  vec2 uv = uvOf(p);
  vec4 rl = textureLod(uRelief, uv, 0.0), A = textureLod(uLayA, uv, 0.0);
  float steep = 1.0 - sqrt(max(0.0, 1.0 - rl.r * rl.r - rl.g * rl.g));
  float grow = smoothstep(h3 * 0.85, h3 * 0.85 + 0.35, A.r) * fade * step(0.03, rl.b) * (1.0 - smoothstep(0.35, 0.6, steep)) * (1.0 - smoothstep(0.1, 0.5, A.a));
  vec3 w = vec3(p.x, rl.b, p.y);
  float d = distance(cameraPosition, w);
  vec4 ax = textureLod(uAux, uv, 0.0);
  grow *= (1.0 - smoothstep(30.0, 52.0, d)) * (1.0 - smoothstep(0.7, 0.85, ax.b));
  if (grow < 0.05 || abs(p.x) > uSize * 0.5 || abs(p.y) > uSize * 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float tall = mix(0.16, 0.62, h1 * h1) * grow * (0.6 + 0.6 * A.r);
  float a = h2 * 6.2831, c = cos(a), s = sin(a);
  vec3 q = vec3(position.x * 0.05, position.y * tall, position.z * 0.05) * vec3(0.7 + h3, 1.0, 0.7 + h3);
  q.xz = mat2(c, -s, s, c) * q.xz;
  q.xz += position.y * position.y * tall * (vec2(h1 - 0.5, h2 - 0.5) * 0.7 + uMotion * 0.10 * vec2(sin(uTime * 1.3 + p.x * 0.6 + p.y * 0.4), cos(uTime * 1.1 + p.y * 0.7)));
  w += q; vP = w; vH = position.y; vF = grow;
  float open = ax.r;
  float cold = mix(-20.0, 40.0, textureLod(uLayB, uv, 0.0).r);
  vec3 alb = mix(vec3(0.040, 0.060, 0.052), vec3(0.092, 0.126, 0.10), vH * (0.6 + 0.5 * h3));
  alb = mix(alb, vec3(0.26, 0.29, 0.34), smoothstep(0.5, -4.0, cold) * vH);
  vec3 n = normalize(vec3(rl.r, sqrt(max(0.05, 1.0 - rl.r * rl.r - rl.g * rl.g)), rl.g) + vec3(normal.x, 0.0, normal.z) * 0.35);
  vC = lit(alb, n, smoothstep(-0.07, 0.1, uSunTan - rl.a) * stormShade(p), open * (0.7 + 0.5 * vH));
  vC += textureLod(uLight, uv, 0.0).rgb * (alb + 0.02) + textureLod(uLayB, uv, 0.0).g * vec3(1.0, 0.2, 0.05) * alb * 5.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;
const TUFT_FRAG = /* glsl */ `
${COMMON}
in vec3 vC, vP; in float vH, vF;
void main() { gl_FragColor = vec4(mix(vC, uVoid, haze(vP)), 1.0); }
`;

const satur = (v: number, k: number): number => 1 - Math.exp(-Math.max(0, v) / k);

/** Everything on the ground that is not alive: built mass, loose matter, marks, fire — and the living cover seen close. */
export class Matter {
  private slabs = new Instances(slab(6), ['aPlace', 'aForm', 'aStuff'], 512);
  private heaps = new Instances(slab(4), ['aPlace', 'aForm', 'aStuff'], 256);
  private marks: Instances;
  private fireData = new Float32Array(FIRE_CAP * 4);
  private fireGeo = new BufferGeometry();
  private tuftGeo = new InstancedBufferGeometry();
  private mats: ShaderMaterial[] = [];
  private objects: (Mesh | Points)[] = [];
  readonly tufts: Mesh;

  constructor(private scene: Scene, private shared: Shared) {
    const solid = this.mat(SLAB_VERT, SLAB_FRAG, {});
    this.add(new Mesh(this.slabs.geo, solid), 0);
    this.add(new Mesh(this.heaps.geo, solid), 0);

    const quad = new InstancedBufferGeometry();
    quad.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.marks = new Instances(quad, ['aMark'], 256);
    const glyph = this.mat(GLYPH_VERT, GLYPH_FRAG, { uViolet: { value: linearColor(INK.violet) } });
    glyph.transparent = true; glyph.depthWrite = false;
    this.add(new Mesh(quad, glyph), 4);

    const fa = new BufferAttribute(this.fireData, 4); fa.setUsage(DynamicDrawUsage);
    this.fireGeo.setAttribute('aFire', fa); this.fireGeo.setAttribute('position', fa);
    this.fireGeo.setDrawRange(0, 0);
    const flame = this.mat(FIRE_VERT, FIRE_FRAG, {});
    flame.transparent = true; flame.depthWrite = false; flame.blending = AdditiveBlending;
    this.add(new Points(this.fireGeo, flame), 7);

    // three-sided spire, open at the foot
    const p: number[] = [], n: number[] = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2, b = ((i + 1) / 3) * Math.PI * 2, m = (a + b) / 2;
      p.push(Math.cos(a), 0, Math.sin(a), 0, 1, 0, Math.cos(b), 0, Math.sin(b));
      for (let q = 0; q < 3; q++) n.push(Math.cos(m), 0.2, Math.sin(m));
    }
    this.tuftGeo.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
    this.tuftGeo.setAttribute('normal', new BufferAttribute(new Float32Array(n), 3));
    this.tuftGeo.instanceCount = TUFT_SIDE * TUFT_SIDE;
    this.tufts = new Mesh(this.tuftGeo, this.mat(TUFT_VERT, TUFT_FRAG, {}));
    this.add(this.tufts, 0);
  }

  set(m: LayersMsg, relief: Relief): void {
    // Built things. Mass sets how much there is; hardness how tall it can stand; insulation how closely
    // it is packed; lustre how it takes the light. Nothing here is a picture of a building.
    const many = m.structures.length > 1500 ? 0.6 : 1;
    this.slabs.reserve(m.structures.length * 9);
    let k = 0;
    const [place, form, stuff] = this.slabs.data;
    for (const s of m.structures) {
      const bulk = satur(s.mass, 24), layers = Math.max(1, Math.round((1 + bulk * 7) * many));
      const x = relief.cellX(s.cell), z = relief.cellZ(s.cell);
      const base = lowest(relief, x, z, 0.3);
      const r0 = 0.17 + 0.25 * bulk, tk = (0.10 + 0.10 * s.hardness + 0.05 * bulk) / many;
      const gap = 1 + 0.55 * (1 - Math.min(1, s.insulation));
      let y = 0;
      for (let i = 0; i < layers; i++) {
        const f = layers > 1 ? i / (layers - 1) : 0, o = k++ * 4;
        // open work alternates wide and narrow courses, so light passes between them
        const lace = i % 2 ? 1 - 0.38 * (1 - Math.min(1, s.insulation)) : 1;
        const taper = (1 - f * (0.25 + 0.35 * s.insulation)) * lace;
        const foot = i === 0 ? Math.max(0, relief.surface(x, z) - base) : 0;
        place[o] = x; place[o + 1] = base; place[o + 2] = z; place[o + 3] = y;
        form[o] = r0 * taper; form[o + 1] = r0 * taper * (0.82 + 0.18 * hash(s.cell, 5)); form[o + 2] = tk + foot; form[o + 3] = hash(s.cell, 1) * 6.283 + i * (0.12 + 0.42 * s.hardness);
        stuff[o] = s.hardness; stuff[o + 1] = s.insulation; stuff[o + 2] = s.lustre; stuff[o + 3] = hash(s.cell, 10 + i);
        y += (tk + foot) * (i % 2 ? 1 : gap * 0.98);
      }
      // the spindle that carries the courses
      const o = k++ * 4;
      place[o] = x; place[o + 1] = base; place[o + 2] = z; place[o + 3] = 0;
      form[o] = form[o + 1] = r0 * 0.34; form[o + 2] = y; form[o + 3] = 0;
      stuff[o] = s.hardness * 0.6; stuff[o + 1] = s.insulation; stuff[o + 2] = s.lustre; stuff[o + 3] = 0.2;
    }
    this.slabs.flush(k);

    this.heaps.reserve(m.piles.length * 3);
    k = 0;
    const [hp, hf, hs] = this.heaps.data;
    for (const p of m.piles) {
      const q = satur(p.qty, 10), parts = q > 0.55 ? 3 : q > 0.2 ? 2 : 1;
      for (let i = 0; i < parts; i++) {
        const o = k++ * 4, a = hash(p.cell, i) * 6.283, d = i ? 0.12 : 0.02;
        const x = relief.cellX(p.cell) + 0.26 * Math.cos(hash(p.cell, 7) * 6.283) + Math.cos(a) * d, z = relief.cellZ(p.cell) + 0.26 * Math.sin(hash(p.cell, 7) * 6.283) + Math.sin(a) * d;
        const r = (0.05 + 0.10 * q) * (1 - 0.22 * i);
        hp[o] = x; hp[o + 1] = relief.surface(x, z) - 0.02; hp[o + 2] = z; hp[o + 3] = 0;
        hf[o] = r; hf[o + 1] = r * 0.75; hf[o + 2] = r * 0.9; hf[o + 3] = a;
        hs[o] = 0.25; hs[o + 1] = 0.5; hs[o + 2] = 0.05; hs[o + 3] = hash(p.cell, 20 + i);
      }
    }
    this.heaps.flush(k);

    this.marks.reserve(m.marks.length);
    k = 0;
    for (const g of m.marks) {
      const o = k++ * 4, d = this.marks.data[0];
      d[o] = relief.cellX(g.cell); d[o + 1] = relief.cellZ(g.cell); d[o + 2] = g.form; d[o + 3] = Math.max(0, Math.min(1, g.strength));
    }
    this.marks.flush(k);

    let burning = 0;
    for (let c = 0; c < m.fire.length; c++) if (m.fire[c]) burning++;
    const per = Math.max(1, Math.min(FIRE_PER_CELL, Math.floor(FIRE_CAP / Math.max(1, burning))));
    k = 0;
    for (let c = 0; c < m.fire.length && k + per <= FIRE_CAP; c++) {
      if (!m.fire[c]) continue;
      const heat = 0.25 + 0.75 * (m.fire[c] / 255);
      for (let i = 0; i < per; i++) {
        const o = k++ * 4;
        this.fireData[o] = relief.cellX(c); this.fireData[o + 1] = relief.cellZ(c); this.fireData[o + 2] = heat; this.fireData[o + 3] = (c % 4096) * FIRE_PER_CELL + i;
      }
    }
    this.fireGeo.setDrawRange(0, k);
    (this.fireGeo.getAttribute('aFire') as BufferAttribute).needsUpdate = true;
  }
  clear(): void { this.slabs.flush(0); this.heaps.flush(0); this.marks.flush(0); this.fireGeo.setDrawRange(0, 0); }

  private mat(v: string, f: string, u: Record<string, IUniform>): ShaderMaterial {
    const m = new ShaderMaterial({ vertexShader: v, fragmentShader: f, uniforms: { ...this.shared, ...u } });
    this.mats.push(m);
    return m;
  }
  private add(o: Mesh | Points, order: number): void { o.frustumCulled = false; o.renderOrder = order; this.objects.push(o); this.scene.add(o); }
  dispose(): void {
    for (const o of this.objects) { this.scene.remove(o); o.geometry.dispose(); }
    for (const m of this.mats) m.dispose();
  }
}
const lowest = (r: Relief, x: number, z: number, d: number): number => Math.min(r.surface(x - d, z - d), r.surface(x + d, z - d), r.surface(x - d, z + d), r.surface(x + d, z + d));
