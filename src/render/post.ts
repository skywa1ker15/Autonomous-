import { AdditiveBlending, BufferAttribute, BufferGeometry, Camera, HalfFloatType, LinearFilter, Mesh, NoBlending, RGBAFormat, Scene, ShaderMaterial, Vector2, WebGLRenderTarget, type IUniform, type WebGLRenderer } from 'three';

const VERT = /* glsl */ `out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const HEAD = /* glsl */ `precision highp float; in vec2 vUv; uniform sampler2D uSrc; uniform vec2 uTexel;`;
/** First step also drops what is not bright; the mean of four is weighted against single hot pixels, which would shimmer. */
const DOWN = /* glsl */ `${HEAD}
uniform float uThreshold;
vec3 tap(vec2 o) { return min(texture(uSrc, vUv + o * uTexel).rgb, vec3(24.0)); }
void main() {
  vec3 a = tap(vec2(-1, -1)), b = tap(vec2(1, -1)), c = tap(vec2(-1, 1)), d = tap(vec2(1, 1)), e = tap(vec2(0.0));
  vec3 s;
  if (uThreshold > 0.0) {
    vec4 w = 1.0 / (1.0 + vec4(max(a.r, max(a.g, a.b)), max(b.r, max(b.g, b.b)), max(c.r, max(c.g, c.b)), max(d.r, max(d.g, d.b))));
    float we = 2.0 / (1.0 + max(e.r, max(e.g, e.b)));
    s = (a * w.x + b * w.y + c * w.z + d * w.w + e * we) / (w.x + w.y + w.z + w.w + we);
    float l = max(s.r, max(s.g, s.b));
    s *= smoothstep(uThreshold * 0.6, uThreshold * 1.6, l);
  } else s = (a + b + c + d) * 0.125 + e * 0.5;
  gl_FragColor = vec4(s, 1.0);
}`;
const UP = /* glsl */ `${HEAD}
uniform float uGain;
void main() {
  vec3 s = texture(uSrc, vUv).rgb * 4.0;
  s += (texture(uSrc, vUv + vec2(-1, 0) * uTexel).rgb + texture(uSrc, vUv + vec2(1, 0) * uTexel).rgb + texture(uSrc, vUv + vec2(0, -1) * uTexel).rgb + texture(uSrc, vUv + vec2(0, 1) * uTexel).rgb) * 2.0;
  s += texture(uSrc, vUv + vec2(-1, -1) * uTexel).rgb + texture(uSrc, vUv + vec2(1, -1) * uTexel).rgb + texture(uSrc, vUv + vec2(-1, 1) * uTexel).rgb + texture(uSrc, vUv + vec2(1, 1) * uTexel).rgb;
  gl_FragColor = vec4(s / 16.0 * uGain, 1.0);
}`;
const FINAL = /* glsl */ `${HEAD}
uniform sampler2D uBloom; uniform float uBloomGain, uGrain, uSeed, uExposure, uAspect;
// ACES (Hill's fit of the RRT+ODT), in sRGB primaries
vec3 aces(vec3 c) {
  const mat3 I = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 O = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  vec3 v = I * c;
  v = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
  return clamp(O * v, 0.0, 1.0);
}
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec3 c = texture(uSrc, vUv).rgb;
#ifdef BLOOM
  c += texture(uBloom, vUv).rgb * uBloomGain;
#endif
  vec2 q = (vUv - 0.5) * vec2(min(uAspect, 1.6), 1.0);
  c *= 1.0 - 0.42 * smoothstep(0.30, 1.05, length(q));
  c = aces(c * uExposure);
  c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  // the void is not pure black: #07080a is the floor of the instrument
  c = c + (1.0 - c) * vec3(0.0215, 0.0255, 0.0335) * (1.0 - smoothstep(0.0, 0.12, max(c.r, max(c.g, c.b))));
#ifdef GRAIN
  float g = hash(gl_FragCoord.xy + uSeed * 61.0) + hash(gl_FragCoord.yx + uSeed * 37.0) - 1.0;
  c += g * uGrain;
#endif
  gl_FragColor = vec4(c, 1.0);
}`;

const LEVELS = 5;

/** HDR scene target → bloom pyramid → one final pass (bloom, vignette, tone, grain). */
export class Post {
  readonly target: WebGLRenderTarget;
  private mips: WebGLRenderTarget[] = [];
  private scene = new Scene();
  private cam = new Camera();
  private quad: Mesh<BufferGeometry, ShaderMaterial>;
  private down: ShaderMaterial; private up: ShaderMaterial; private final: ShaderMaterial;
  bloom = true;

  constructor(private r: WebGLRenderer) {
    const rt = (depth: boolean): WebGLRenderTarget => new WebGLRenderTarget(1, 1, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: depth, samples: 0 });
    this.target = rt(true);
    for (let i = 0; i < LEVELS; i++) this.mips.push(rt(false));
    const tri = new BufferGeometry();
    tri.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const mat = (f: string, u: Record<string, IUniform>): ShaderMaterial => new ShaderMaterial({ vertexShader: VERT, fragmentShader: f, uniforms: { uSrc: { value: null }, uTexel: { value: new Vector2() }, ...u }, depthTest: false, depthWrite: false, blending: NoBlending });
    this.down = mat(DOWN, { uThreshold: { value: 0 } });
    this.up = mat(UP, { uGain: { value: 1 } }); this.up.blending = AdditiveBlending; this.up.transparent = true;
    this.final = mat(FINAL, { uBloom: { value: this.mips[0].texture }, uBloomGain: { value: 0.32 }, uGrain: { value: 0.011 }, uSeed: { value: 0 }, uExposure: { value: 1.55 }, uAspect: { value: 1 } });
    this.quad = new Mesh(tri, this.final);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }
  configure(w: number, h: number, samples: number, fancy: boolean): void {
    if (this.target.samples !== samples) { this.target.samples = samples; this.target.dispose(); }
    this.target.setSize(w, h);
    this.bloom = fancy;
    for (let i = 0; i < LEVELS; i++) this.mips[i].setSize(fancy ? Math.max(1, w >> (i + 1)) : 1, fancy ? Math.max(1, h >> (i + 1)) : 1);
    this.final.uniforms.uAspect.value = w / h;
    const has = 'BLOOM' in (this.final.defines ?? {});
    if (has !== fancy) { this.final.defines = fancy ? { BLOOM: 1, GRAIN: 1 } : {}; this.final.needsUpdate = true; }
  }
  private pass(m: ShaderMaterial, src: WebGLRenderTarget, dst: WebGLRenderTarget | null): void {
    m.uniforms.uSrc.value = src.texture;
    (m.uniforms.uTexel.value as Vector2).set(1 / src.width, 1 / src.height);
    this.quad.material = m;
    this.r.setRenderTarget(dst);
    this.r.render(this.scene, this.cam);
  }
  render(seed: number): void {
    const auto = this.r.autoClear;
    this.r.autoClear = false;
    if (this.bloom) {
      for (let i = 0; i < LEVELS; i++) { this.down.uniforms.uThreshold.value = i === 0 ? 0.85 : 0; this.pass(this.down, i === 0 ? this.target : this.mips[i - 1], this.mips[i]); }
      for (let i = LEVELS - 1; i > 0; i--) { this.up.uniforms.uGain.value = 0.85; this.pass(this.up, this.mips[i], this.mips[i - 1]); }
    }
    this.final.uniforms.uSeed.value = seed;
    this.pass(this.final, this.target, null);
    this.r.autoClear = auto;
  }
  dispose(): void {
    this.target.dispose(); for (const m of this.mips) m.dispose();
    this.quad.geometry.dispose(); this.down.dispose(); this.up.dispose(); this.final.dispose();
  }
}
