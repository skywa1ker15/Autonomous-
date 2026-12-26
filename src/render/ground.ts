import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DataTexture, DoubleSide, LinearFilter, Mesh, NearestFilter, PlaneGeometry,
  RGBAFormat, ShaderMaterial, UnsignedByteType, Vector4, type Scene, type IUniform,
} from 'three';
import type { LayersMsg } from '../host/protocol.ts';
import { COMMON, SPLINE, UNTONE, type Shared } from './glsl.ts';
import { INK, LENS, TEMP_RANGE, linearColor, rampBytes, type Lens } from './palette.ts';
import type { Relief } from './relief.ts';

const LAYER_BLEND_S = 0.9;
/** Which texture channel carries each ground lens: [texture, channel]. */
const CHANNEL: Partial<Record<Lens, [number, number]>> = {
  flora: [0, 0], fertility: [0, 1], moisture: [0, 2], wear: [0, 3], temperature: [1, 0], prey: [1, 2], predators: [1, 3], minerals: [2, 0],
};

/** The slow, cell-indexed layers of the world as textures, cross-faded when a new reading arrives. */
export class Layers {
  private n = 0;
  private now: Float32Array[] = [];
  private goal: Uint8Array[] = [];
  private tex: DataTexture[] = [];
  private left = 0;
  private first = true;

  constructor(private shared: Shared) {}

  resize(n: number): void {
    this.dispose();
    this.n = n;
    this.first = true;
    this.left = 0;
    this.now = []; this.goal = []; this.tex = [];
    for (let k = 0; k < 3; k++) {
      this.now.push(new Float32Array(n * n * 4));
      this.goal.push(new Uint8Array(n * n * 4));
      const t = new DataTexture(new Uint8Array(n * n * 4), n, n, RGBAFormat, UnsignedByteType);
      t.minFilter = t.magFilter = LinearFilter;
      t.needsUpdate = true;
      this.tex.push(t);
    }
    this.shared.uLayA.value = this.tex[0]; this.shared.uLayB.value = this.tex[1]; this.shared.uLayC.value = this.tex[2];
  }

  set(m: LayersMsg): void {
    const N = this.n * this.n;
    if (m.flora.length !== N) return;
    const [a, b, c] = this.goal;
    const [t0, t1] = TEMP_RANGE;
    for (let i = 0, o = 0; i < N; i++, o += 4) {
      a[o] = m.flora[i]; a[o + 1] = m.fertility[i]; a[o + 2] = m.moisture[i]; a[o + 3] = m.wear[i];
      const t = ((m.temperature[i] - t0) / (t1 - t0)) * 255;
      b[o] = t < 0 ? 0 : t > 255 ? 255 : t; b[o + 1] = m.fire[i]; b[o + 2] = m.prey[i]; b[o + 3] = m.predators[i];
      c[o] = m.minerals[i];
    }
    this.left = this.first ? 1e-6 : LAYER_BLEND_S;
    this.first = false;
  }

  update(dt: number): void {
    if (this.left <= 0) return;
    const f = Math.min(1, dt / this.left);
    this.left = f >= 1 ? 0 : this.left - dt;
    for (let k = 0; k < 3; k++) {
      const v = this.now[k], g = this.goal[k], out = this.tex[k].image.data as Uint8Array;
      for (let i = 0; i < v.length; i++) { v[i] += (g[i] - v[i]) * f; out[i] = v[i] + 0.5; }
      this.tex[k].needsUpdate = true;
    }
  }
  dispose(): void { for (const t of this.tex) t.dispose(); }
}

const GROUND_VERT = /* glsl */ `
${COMMON}
out vec3 vP;
void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }
`;

const GROUND_FRAG = /* glsl */ `
${COMMON}
${SPLINE}
${UNTONE}
uniform sampler2D uRamp, uComm, uCommStyle;
uniform vec4 uPickA, uPickB, uPickC;
uniform float uCommOn, uCommSel;
uniform vec3 uEmber;
in vec3 vP;

float isoline(float v, float width) {
  float w = fwidth(v);
  float d = abs(fract(v - 0.5) - 0.5) / max(w, 1e-5);
  return (1.0 - smoothstep(width * 0.5, width * 0.5 + 1.0, d)) * (1.0 - smoothstep(0.12, 0.34, w));
}
void main() {
  vec2 uv = uvOf(vP.xz);
  vec4 rl = texture(uRelief, uv);
  vec4 ax = texture(uAux, uv);
  vec4 A = smoothLayer(uLayA, uv);
  vec4 B = smoothLayer(uLayB, uv);
  vec3 n = vec3(rl.r, sqrt(max(0.05, 1.0 - rl.r * rl.r - rl.g * rl.g)), rl.g);
  float land = smoothstep(-0.02, 0.05, rl.b);
  float flora = A.r, wear = A.a, temp = mix(${TEMP_RANGE[0].toFixed(1)}, ${TEMP_RANGE[1].toFixed(1)}, B.r);
  float steep = 1.0 - n.y;

  // Close up, the ground gains grain. It fades out before it could alias.
  float px = length(fwidth(vP.xz));
  float near = 1.0 - smoothstep(0.03, 0.16, px);
  // on cliffs the pattern runs with height, or it would smear down the face
  float cliff = smoothstep(0.25, 0.5, steep);
#ifdef LOW
  float grain = vnoise(vP.xz * 3.1);
#else
  float grain = vnoise(vP.xz * 2.3) * 0.6 + vnoise(vP.xz * 7.1) * 0.4;
  if (cliff > 0.0) { vec2 g = vec2(vP.x + vP.z, vP.y * 1.6); grain = mix(grain, vnoise(g * 2.3) * 0.6 + vnoise(g * 7.1) * 0.4, cliff); }
#endif
#ifndef LOW
  if (near * (1.0 - cliff) > 0.01) {
    vec2 e = vec2(0.06, 0.0);
    vec2 q = vP.xz * 4.6;
    float a0 = vnoise(q) + 0.5 * vnoise(q * 3.1);
    float ax1 = vnoise(q + e.xy * 3.7) + 0.5 * vnoise((q + e.xy * 3.7) * 3.1);
    float az1 = vnoise(q + e.yx * 3.7) + 0.5 * vnoise((q + e.yx * 3.7) * 3.1);
    n = normalize(n + vec3(a0 - ax1, 0.0, a0 - az1) * near * (1.0 - cliff) * (0.35 + steep) * 0.5);
  }
#endif

  // Bare matter: graphite on the flats, paler slate where it is steep, silver on the crests.
  float crest = clamp((0.5 - ax.g) * 2.0, 0.0, 1.0), hollow = clamp((ax.g - 0.5) * 2.0, 0.0, 1.0);
  vec3 rock = mix(vec3(0.030, 0.033, 0.041), vec3(0.075, 0.083, 0.102), smoothstep(0.03, 0.42, steep));
  rock = mix(rock, vec3(0.155, 0.17, 0.20), crest * 0.55);
  rock *= 0.82 + 0.3 * grain;
  rock *= 1.0 - 0.35 * hollow;

  // Living cover: a desaturated sage whose density is the measured biomass.
  float cover = smoothstep(0.02, 0.85, flora + (grain - 0.5) * 0.22 * smoothstep(0.0, 0.12, flora));
  vec3 sage = mix(vec3(0.034, 0.052, 0.045), vec3(0.068, 0.094, 0.077), grain);
  vec3 alb = mix(rock, sage, cover * 0.86 * (1.0 - 0.45 * smoothstep(0.25, 0.6, steep)));

  // Moisture darkens; the wear of many feet polishes.
  alb *= 1.0 - 0.28 * A.b * (1.0 - cover);
  float path = smoothstep(0.07, 0.5, wear);
  alb = mix(alb, vec3(0.15, 0.155, 0.168), path * 0.6);

  float wet = smoothstep(0.80, 0.94, ax.b + (grain - 0.5) * 0.06) * land;
  float damp = smoothstep(0.35, 0.8, ax.b) * land;
  alb = mix(alb, alb * vec3(0.55, 0.66, 0.8), damp * 0.6);

  float snow = smoothstep(0.5, -3.5, temp + (grain - 0.5) * 2.6 + steep * 9.0) * land;
  alb = mix(alb, vec3(0.34, 0.375, 0.43), snow * 0.92);

  // Below the waterline the bed is only a dark form seen through glass.
  alb = mix(vec3(0.045, 0.060, 0.078) * (0.8 + 0.5 * crest), alb, land);

  float v = clamp(dot(A, uPickA) + dot(B, uPickB) + dot(texture(uLayC, uv), uPickC), 0.0, 1.0);
  vec3 data = toLinear(texture(uRamp, vec2(v * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).rgb);

  float sun = smoothstep(-0.07, 0.1, uSunTan - rl.a) * stormShade(vP.xz);
  vec3 col = lit(alb, n, sun, ax.r * ax.r);

  // Light that bodies and fires throw on the ground around them.
  vec4 lamp = texture(uLight, uv);
  col *= 1.0 - 0.45 * clamp(lamp.a, 0.0, 1.0);
  col += lamp.rgb * (alb + 0.03) * (0.35 + 0.65 * n.y);
  float fire = B.g;
  col += uEmber * (alb * 5.0 + 0.05) * fire * (1.6 - 0.8 * uDay + 0.35 * sin(uTime * 7.0 + vP.x * 3.0) * uMotion) * land;

  vec3 V = normalize(cameraPosition - vP), H = normalize(V + uSunDir);
  float gloss = max(wet * 1.0, max(path * 0.18, snow * 0.12));
  vec3 wn = n;
  if (wet > 0.0) {
    float s = uTime * 0.5 * uMotion;
    wn = normalize(mix(vec3(rl.r, 1.0, rl.g), vec3(0.0, 1.0, 0.0), 0.6) + 0.16 * near * vec3(vnoise(vP.xz * 4.0 + s) - 0.5, 0.0, vnoise(vP.zx * 4.0 - s) - 0.5));
    float f = 0.05 + 0.6 * pow(1.0 - max(0.0, dot(wn, V)), 4.0);
    col = mix(col, vec3(0.012, 0.024, 0.038) * (0.4 + uDay) + studio(reflect(-V, wn)) * (0.12 + f), wet * 0.92);
  }
  col += uSunCol * gloss * sun * (0.16 * pow(max(0.0, dot(wn, H)), 160.0) + 0.03 * pow(max(0.0, dot(wn, H)), 14.0));

  // A lens is a measurement, not a scene: level ground shows exactly the colour its legend gives the value, at any hour
  // and in any weather. Only the shape of the land still shades it, from a light that never moves.
  float form = clamp(0.35 + 0.65 * dot(n, vec3(-0.68, 0.71, 0.18)) / 0.71, 0.45, 1.12);
  col = mix(col, untone(data * form), uGroundLens);

  // Survey lines.
  float step1 = uSize / 128.0;
  float fine = isoline(rl.b / step1, 0.7), index = isoline(rl.b / (step1 * 5.0), 1.0);
  float ink = min(1.0, uDpr) * max(fine * 0.05, index * 0.15) * mix(0.45, 1.0, land) * (1.0 - snow * 0.4);
  col += ink * (uSkyCol * 0.55 + uSunCol * 0.10 * sun + col * 1.5) * (1.0 - 0.55 * path);
  float shore = 1.0 - smoothstep(0.0, 1.0, abs(rl.b - 0.012) / max(fwidth(rl.b) * 1.1, 1e-4));
  col += shore * vec3(0.075, 0.088, 0.106) * (0.45 + 0.9 * uDay);

  // Social fields: nothing but the ground where members actually are.
  if (uCommOn > 0.0) {
    vec4 cf = smoothLayer(uComm, uv);
    vec4 cs = texture(uCommStyle, uv);
    float f = cf.a, inside = smoothstep(0.47, 0.53, f);
    vec3 hue = toLinear(cf.rgb / max(cf.a, 0.05));
    
    float sel = cs.g, vis = cs.b * uCommOn;
    float edge = 1.0 - smoothstep(0.6, 1.7, abs(f - 0.5) / max(fwidth(f), 1e-4));
    float inner = 1.0 - smoothstep(0.0, 0.32, abs(f - 0.5) );
    float kind = floor(cs.r * 255.0 + 0.5);
    vec2 g = vP.xz / max(0.75, uCamDist / 130.0);
    float c = kind < 0.5 ? g.x + g.y : kind < 1.5 ? g.x - g.y : kind < 2.5 ? g.y * 1.42 : 0.0;
    float hatch = isoline(c, 0.8);
    if (kind > 2.5) { vec2 k = fract(g) - 0.5; float w = length(fwidth(g)); hatch = 1.0 - smoothstep(0.10, 0.10 + w, length(k)); }
    float dim = mix(1.0, mix(0.35, 1.5, sel), uCommSel);
    col = mix(col, col * 0.8 + hue * (0.035 + 0.06 * inner + 0.10 * hatch), inside * vis * min(1.0, dim));
    col += hue * edge * vis * 0.55 * dim * (0.55 + 0.45 * uDay);
  }

  col = mix(col, uVoid, haze(vP));
  gl_FragColor = vec4(col, 1.0);
}
`;

const SIDE_VERT = /* glsl */ `
${COMMON}
in float aTop;
in float aS;
out vec3 vP; out float vTop, vS; out vec3 vN;
void main() { vP = position; vTop = aTop; vS = aS; vN = normal; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }
`;
const SIDE_FRAG = /* glsl */ `
${COMMON}
uniform float uBase;
in vec3 vP; in float vTop, vS; in vec3 vN;
void main() {
  float depth = vTop - vP.y;
  float down = clamp((vP.y + uBase) / max(1e-3, vTop + uBase), 0.0, 1.0);
  // Strata echo the surface above and flatten with depth, as a cut through a solid would.
  float s = mix(vP.y, -depth, 0.55 * down) / (uSize / 110.0);
  float band = hash11(floor(s) + 7.0);
  float w = fwidth(s);
  float seam = (1.0 - smoothstep(0.0, 1.2, abs(fract(s) - 0.5) / max(w, 1e-4))) * (1.0 - smoothstep(0.25, 0.6, w));
  vec3 alb = mix(vec3(0.045, 0.048, 0.057), vec3(0.085, 0.09, 0.104), band);
  float brushed = vnoise(vec2(vP.x + vP.z, vP.y * 26.0) * vec2(0.8, 1.0));
  alb *= 0.86 + 0.22 * brushed;
  vec3 col = lit(alb, vN, 1.0, 0.85) * (0.30 + 0.75 * down);
  col += seam * 0.014 * (0.4 + down);
  // engraved graduations every eight cells
  float t = abs(fract(vS / 8.0 + 0.5) - 0.5) * 8.0, tw = fwidth(vS);
  float tick = (1.0 - smoothstep(0.6, 1.6, t / max(tw, 1e-4))) * step(vP.y + uBase, uSize * 0.012);
  col += tick * vec3(0.10, 0.11, 0.13);
  float rim = 1.0 - smoothstep(0.0, 1.4, depth / max(fwidth(depth), 1e-4));
  float foot = 1.0 - smoothstep(0.0, 1.4, (vP.y + uBase) / max(fwidth(vP.y), 1e-4));
  col += (rim * 0.16 + foot * 0.05) * (uSkyCol * 2.0 + uSunCol * 0.12 + 0.02);
  gl_FragColor = vec4(mix(col, uVoid, haze(vP)), 1.0);
}
`;

const SEA_FRAG = /* glsl */ `
${COMMON}
in vec3 vP;
void main() {
  vec2 uv = uvOf(vP.xz);
  vec4 rl = texture(uRelief, uv);
  float depth = -rl.b;
  if (depth < 0.0) discard;
  vec3 V = normalize(cameraPosition - vP);
  float far = length(fwidth(vP.xz));
  float t = uTime * uMotion;
  float calm = 1.0 / (1.0 + far * 9.0);
  vec2 q = vP.xz;
  float a = 0.0; vec2 g = vec2(0.0);
#ifndef LOW
  for (int i = 0; i < 4; i++) {
    float fi = float(i), ang = 0.7 + fi * 1.9, k = 0.55 + fi * 0.62;
    vec2 d = vec2(cos(ang), sin(ang));
    float ph = dot(q, d) * k + t * (0.35 + 0.13 * fi) + 5.0 * vnoise(q * 0.17 + fi * 3.1);
    g += d * cos(ph) * k * 0.021 * (0.3 + 0.7 * calm);
  }
#else
  g = (vec2(vnoise(q * 0.8 + t * 0.2), vnoise(q.yx * 0.8 - t * 0.2)) - 0.5) * 0.05;
#endif
  g += (vec2(vnoise(q * 3.1 + t * 0.4), vnoise(q.yx * 3.3 - t * 0.35)) - 0.5) * 0.075 * calm;
  vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
  float facing = max(0.0, dot(n, V));
  float fres = 0.035 + 0.965 * pow(1.0 - facing, 5.0);
  float shade = stormShade(vP.xz);
  float sun = smoothstep(-0.07, 0.1, uSunTan - rl.a) * shade;
  float murk = 1.0 - exp(-depth * (0.75 / (uSize / 96.0)) / max(0.35, V.y));
  vec3 body = mix(vec3(0.020, 0.042, 0.066), vec3(0.007, 0.013, 0.023), murk) * (0.40 + 0.65 * uDay * (0.4 + 0.6 * sun));
  vec3 col = body;
  col += min(studio(reflect(-V, n)), vec3(0.6)) * fres * 1.6 * shade;
  vec3 H = normalize(V + uSunDir);
  float nh = max(0.0, dot(n, H));
  col += uSunCol * sun * (0.10 * pow(nh, 500.0) + 0.012 * pow(nh, 30.0));
  vec4 lamp = texture(uLight, uv);
  col += lamp.rgb * 0.05;
  float alpha = clamp(murk * 0.93 + fres * 0.6 + 0.10, 0.0, 0.97);
  float cold = mix(${TEMP_RANGE[0].toFixed(1)}, ${TEMP_RANGE[1].toFixed(1)}, texture(uLayB, uv).r);
  float ice = smoothstep(-1.5, -7.0, cold + (vnoise(q * 0.9) - 0.5) * 3.0);
  col = mix(col, lit(vec3(0.34, 0.38, 0.44), n, sun, 1.0), ice * 0.72);
  alpha = mix(alpha, 0.96, ice);
  alpha *= mix(1.0, 0.16, uGroundLens);
  // fine graticule on the glass, as on an instrument's dial
  vec2 gr = q / 16.0; vec2 gw = fwidth(gr);
  vec2 gl = 1.0 - smoothstep(vec2(0.0), vec2(1.2), abs(fract(gr - 0.5) - 0.5) / max(gw, 1e-5));
  col += max(gl.x, gl.y) * 0.006 * (0.4 + uDay);
  gl_FragColor = vec4(mix(col, uVoid, haze(vP)), alpha);
}
`;

const SEASIDE_FRAG = /* glsl */ `
${COMMON}
in vec3 vP;
void main() {
  float d = -vP.y, w = max(fwidth(vP.y), 1e-4);
  float bed = vP.y - groundY(vP.xz);
  float line = 1.0 - smoothstep(0.0, 1.5, d / w);
  vec3 col = mix(vec3(0.030, 0.058, 0.090), vec3(0.007, 0.014, 0.025), smoothstep(0.0, uSize * 0.05, d)) * (0.5 + 1.1 * uDay);
  col += line * vec3(0.12, 0.16, 0.21) * (0.4 + uDay);
  gl_FragColor = vec4(mix(col, uVoid, haze(vP)), 0.9);
}
`;

const FLOOR_FRAG = /* glsl */ `
${COMMON}
in vec3 vP;
void main() {
  vec2 q = abs(vP.xz) - uSize * 0.5;
  float box = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  float r = length(vP.xz) / uSize;
  float pool = exp(-pow(max(0.0, box) / (uSize * 0.42), 1.25));
  float contact = smoothstep(0.0, uSize * 0.075, box);
  vec3 col = (uSkyCol * 0.085 + uSunCol * 0.0035 + 0.0012) * pool * mix(0.12, 1.0, contact);
  float ring = r * 10.0, w = fwidth(ring);
  float line = (1.0 - smoothstep(0.0, 1.2, abs(fract(ring - 0.5) - 0.5) / max(w, 1e-4))) * (1.0 - smoothstep(0.2, 0.5, w));
  col += line * 0.0045 * pool * step(0.0, box);
  gl_FragColor = vec4(col, 1.0);
}
`;

/** The model itself: relief, cut sides, sea and the surface it stands on. */
export class Ground {
  readonly meshes: Mesh[] = [];
  private mats: ShaderMaterial[] = [];
  private ramp: DataTexture;
  readonly surface: ShaderMaterial;
  private own: Record<string, IUniform>;
  private blank: DataTexture;

  constructor(private scene: Scene, private shared: Shared) {
    this.ramp = new DataTexture(new Uint8Array(256 * 4), 256, 1);
    this.ramp.minFilter = this.ramp.magFilter = LinearFilter;
    this.blank = new DataTexture(new Uint8Array(4), 1, 1);
    this.blank.needsUpdate = true;
    this.own = {
      uRamp: { value: this.ramp }, uComm: { value: this.blank }, uCommStyle: { value: this.blank },
      uPickA: { value: new Vector4() }, uPickB: { value: new Vector4() }, uPickC: { value: new Vector4() },
      uCommOn: { value: 0 }, uCommSel: { value: 0 },
      uEmber: { value: linearColor(INK.ember) },
    };
    this.surface = new ShaderMaterial({ vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG, uniforms: { ...shared, ...this.own } });
  }

  get communityUniforms(): Record<string, IUniform> { return this.own; }

  setLens(l: Lens): void {
    const ch = CHANNEL[l];
    const pick = [this.own.uPickA.value, this.own.uPickB.value, this.own.uPickC.value] as Vector4[];
    if (ch) {
      for (const p of pick) p.set(0, 0, 0, 0);
      pick[ch[0]].setComponent(ch[1], 1);
      const src = rampBytes(LENS[l].ramp), out = this.ramp.image.data as Uint8Array;
      for (let i = 0; i < 256; i++) { out[i * 4] = src[i * 3]; out[i * 4 + 1] = src[i * 3 + 1]; out[i * 4 + 2] = src[i * 3 + 2]; out[i * 4 + 3] = 255; }
      this.ramp.needsUpdate = true;
    }
  }

  build(relief: Relief): void {
    this.clear();
    const n = relief.size, h = relief.half;
    const seg = Math.min(384, Math.max(64, Math.round(n * 2.5)));
    const base = -relief.minY + n * 0.045;

    const N = seg + 1;
    const pos = new Float32Array(N * N * 3), idx = new Uint32Array(seg * seg * 6);
    for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o += 3) {
      const x = (i / seg) * n - h, z = (j / seg) * n - h;
      pos[o] = x; pos[o + 1] = relief.height(x, z); pos[o + 2] = z;
    }
    for (let j = 0, o = 0; j < seg; j++) for (let i = 0; i < seg; i++, o += 6) {
      const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
      // split each quad along the diagonal that follows the ridge
      if (Math.abs(pos[a * 3 + 1] - pos[d * 3 + 1]) < Math.abs(pos[b * 3 + 1] - pos[c * 3 + 1])) {
        idx[o] = a; idx[o + 1] = c; idx[o + 2] = d; idx[o + 3] = a; idx[o + 4] = d; idx[o + 5] = b;
      } else {
        idx[o] = a; idx[o + 1] = c; idx[o + 2] = b; idx[o + 3] = b; idx[o + 4] = c; idx[o + 5] = d;
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setIndex(new BufferAttribute(idx, 1));
    this.add(new Mesh(geo, this.surface), 0);

    // cut sides, and the sea's own cut face where the bed lies below the waterline
    const sp: number[] = [], sn: number[] = [], st: number[] = [], ss: number[] = [], wp: number[] = [];
    const edges: [number, number, number, number, number, number][] = [[-h, h, 1, 0, 0, 1], [h, h, 0, -1, 1, 0], [h, -h, -1, 0, 0, -1], [-h, -h, 0, 1, -1, 0]];
    for (const [x0, z0, dx, dz, nx, nz] of edges) {
      for (let i = 0; i < seg; i++) {
        const s0 = (i / seg) * n, s1 = ((i + 1) / seg) * n;
        const xa = x0 + dx * s0, za = z0 + dz * s0, xb = x0 + dx * s1, zb = z0 + dz * s1;
        const ya = relief.height(xa, za), yb = relief.height(xb, zb);
        sp.push(xa, -base, za, xb, -base, zb, xb, yb, zb, xa, -base, za, xb, yb, zb, xa, ya, za);
        st.push(ya, yb, yb, ya, yb, ya); ss.push(s0, s1, s1, s0, s1, s0);
        for (let q = 0; q < 6; q++) sn.push(nx, 0, nz);
        if (ya < 0 || yb < 0) {
          const la = Math.min(0, ya), lb = Math.min(0, yb);
          wp.push(xa, la, za, xb, lb, zb, xb, 0, zb, xa, la, za, xb, 0, zb, xa, 0, za);
        }
      }
    }
    const side = new BufferGeometry();
    side.setAttribute('position', new BufferAttribute(new Float32Array(sp), 3));
    side.setAttribute('normal', new BufferAttribute(new Float32Array(sn), 3));
    side.setAttribute('aTop', new BufferAttribute(new Float32Array(st), 1));
    side.setAttribute('aS', new BufferAttribute(new Float32Array(ss), 1));
    this.add(new Mesh(side, this.mat(SIDE_VERT, SIDE_FRAG, { uBase: { value: base } })), 0);

    if (relief.minY < 0) {
      const sea = new PlaneGeometry(n, n, 1, 1);
      sea.rotateX(-Math.PI / 2);
      const m = this.mat(GROUND_VERT, SEA_FRAG, {});
      m.transparent = true; m.depthWrite = false;
      this.add(new Mesh(sea, m), 1);
      if (wp.length) {
        const face = new BufferGeometry();
        face.setAttribute('position', new BufferAttribute(new Float32Array(wp), 3));
        const fm = this.mat(GROUND_VERT, SEASIDE_FRAG, {});
        fm.transparent = true; fm.side = DoubleSide; fm.depthWrite = false;
        this.add(new Mesh(face, fm), 2);
      }
    }
    const floor = new PlaneGeometry(n * 6, n * 6);
    floor.rotateX(-Math.PI / 2);
    floor.translate(0, -base - 0.01, 0);
    const f = this.mat(GROUND_VERT, FLOOR_FRAG, {});
    f.transparent = true; f.blending = AdditiveBlending; f.depthWrite = false;
    this.add(new Mesh(floor, f), -1);
  }

  setLow(low: boolean): void {
    for (const m of [this.surface, ...this.mats]) {
      const has = 'LOW' in (m.defines ?? {});
      if (has === low) continue;
      m.defines = low ? { LOW: 1 } : {};
      m.needsUpdate = true;
    }
    this.low = low;
  }
  private low = false;

  private mat(v: string, f: string, u: Record<string, IUniform>): ShaderMaterial {
    const m = new ShaderMaterial({ vertexShader: v, fragmentShader: f, uniforms: { ...this.shared, ...u }, defines: this.low ? { LOW: 1 } : {} });
    this.mats.push(m);
    return m;
  }
  private add(m: Mesh, order: number): void {
    m.frustumCulled = false; m.renderOrder = order; m.matrixAutoUpdate = false;
    this.meshes.push(m); this.scene.add(m);
  }
  private clear(): void {
    for (const m of this.meshes) { this.scene.remove(m); m.geometry.dispose(); }
    for (const m of this.mats) m.dispose();
    this.meshes.length = 0; this.mats.length = 0;
  }
  dispose(): void { this.clear(); this.surface.dispose(); this.ramp.dispose(); this.blank.dispose(); }
}

/** An rgba8 texture at cell resolution. */
export function cellTexture(n: number, smooth: boolean): DataTexture {
  const t = new DataTexture(new Uint8Array(n * n * 4), n, n, RGBAFormat, UnsignedByteType);
  t.minFilter = t.magFilter = smooth ? LinearFilter : NearestFilter;
  t.needsUpdate = true;
  return t;
}
