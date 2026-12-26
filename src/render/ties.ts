import { AdditiveBlending, BufferAttribute, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, type Scene } from 'three';
import type { BodyStore } from './bodies.ts';
import { COMMON, type Shared } from './glsl.ts';
import { INK, linearColor } from './palette.ts';

const SEG = 18;
/** At world scale only this many of the strongest ties are drawn; a selected individual's are always drawn. */
const STRONGEST = 900;

/** Flat ribbon of constant pixel width along a parabola between two ground points that may both be moving. */
export function ribbon(): InstancedBufferGeometry {
  const p = new Float32Array((SEG + 1) * 2 * 3), idx = new Uint16Array(SEG * 6);
  for (let i = 0; i <= SEG; i++) for (let k = 0; k < 2; k++) { p[(i * 2 + k) * 3] = i / SEG; p[(i * 2 + k) * 3 + 1] = k * 2 - 1; }
  for (let i = 0; i < SEG; i++) { const a = i * 2; idx.set([a, a + 1, a + 2, a + 2, a + 1, a + 3], i * 6); }
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(p, 3));
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}
export const ARC = /* glsl */ `
vec4 arcPoint(vec2 a, vec2 b, float t, float side, float widthPx, float lift, out vec3 world) {
  float ya = surfaceY(a) + 0.55, yb = surfaceY(b) + 0.55, len = distance(a, b);
  float top = lift * (0.35 + 0.22 * len);
  float e = 1.0 / ${SEG.toFixed(1)};
  float t2 = t < 0.5 ? t + e : t - e, s = t < 0.5 ? 1.0 : -1.0;
  vec3 p = vec3(mix(a, b, t), 0.0).xzy, q = vec3(mix(a, b, t2), 0.0).xzy;
  p.y = mix(ya, yb, t) + top * 4.0 * t * (1.0 - t); q.y = mix(ya, yb, t2) + top * 4.0 * t2 * (1.0 - t2);
  // long arcs may cross a ridge: never below it
  p.y = max(p.y, surfaceY(p.xz) + 0.25); q.y = max(q.y, surfaceY(q.xz) + 0.25);
  vec4 cp = projectionMatrix * viewMatrix * vec4(p, 1.0), cq = projectionMatrix * viewMatrix * vec4(q, 1.0);
  vec2 dir = (cq.xy / cq.w - cp.xy / cp.w) * uView * s;
  dir = dot(dir, dir) < 1e-8 ? vec2(1.0, 0.0) : normalize(dir);
  cp.xy += vec2(-dir.y, dir.x) * side * widthPx * uDpr / uView * cp.w;
  world = p;
  return cp;
}
`;
const VERT = /* glsl */ `
${COMMON}
${ARC}
in vec4 aA; in vec4 aB; in vec4 aTie;
out float vT, vSide, vVal, vAl; out vec3 vP;
void main() {
  vec2 a = mix(aA.xy, aA.zw, uMix), b = mix(aB.xy, aB.zw, uMix);
  float strong = aTie.z;
  gl_Position = arcPoint(a, b, position.x, position.y, 0.7 + 0.55 * strong + 0.5 * aTie.y, 1.0, vP);
  vT = position.x; vSide = position.y; vVal = aTie.x;
  vAl = aTie.w * (1.0 - haze(vP));
}
`;
const FRAG = /* glsl */ `
precision highp float;
uniform vec3 uBlue, uViolet, uEmber, uSilver;
in float vT, vSide, vVal, vAl; in vec3 vP;
void main() {
  vec3 c = vVal < 0.0 ? mix(uSilver * 0.45, uEmber, smoothstep(0.0, 0.45, -vVal)) : mix(uSilver * 0.45, mix(uViolet, uBlue, smoothstep(0.2, 0.9, vVal)), smoothstep(0.0, 0.3, vVal));
  float a = vAl * (1.0 - smoothstep(0.35, 1.0, abs(vSide))) * smoothstep(0.0, 0.10, vT) * smoothstep(0.0, 0.10, 1.0 - vT);
  gl_FragColor = vec4(c * a, 1.0);
}
`;

export class Ties {
  private cap = 0;
  private a = new Float32Array(0); private b = new Float32Array(0); private tie = new Float32Array(0);
  private edges: Int32Array = new Int32Array(0);
  private cut = 0;
  private mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  on = false;
  selected = -1;

  constructor(private scene: Scene, shared: Shared) {
    this.mesh = new Mesh(ribbon(), new ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      uniforms: { ...shared, uBlue: { value: linearColor(INK.blue) }, uViolet: { value: linearColor(INK.violet) }, uEmber: { value: linearColor(INK.ember) }, uSilver: { value: linearColor(INK.silver) } },
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.mesh.visible = false;
    scene.add(this.mesh);
    this.reserve(512);
  }
  private reserve(n: number): void {
    if (n <= this.cap) return;
    this.cap = Math.max(n, this.cap * 2);
    this.a = new Float32Array(this.cap * 4); this.b = new Float32Array(this.cap * 4); this.tie = new Float32Array(this.cap * 4);
    const g = this.mesh.geometry;
    g.dispose();
    const put = (k: string, v: Float32Array): void => { const at = new InstancedBufferAttribute(v, 4); at.setUsage(DynamicDrawUsage); g.setAttribute(k, at); };
    put('aA', this.a); put('aB', this.b); put('aTie', this.tie);
  }
  graph(edges: Int32Array): void {
    this.edges = edges;
    const n = edges.length >> 2;
    this.reserve(n);
    this.cut = 0;
    if (n > STRONGEST) {
      const w = new Float32Array(n);
      for (let i = 0; i < n; i++) w[i] = strength(edges[i * 4 + 2], edges[i * 4 + 3]);
      w.sort();
      this.cut = w[n - STRONGEST];
    }
  }
  /** Re-reads endpoints from the store. Called when a frame arrives, or the selection or overlay changes. */
  sync(store: BodyStore): void {
    if (!this.on) { this.mesh.visible = false; return; }
    const e = this.edges, sel = this.selected;
    let k = 0;
    for (let i = 0; i + 3 < e.length; i += 4) {
      const mine = sel >= 0 && (e[i] === sel || e[i + 1] === sel);
      const w = strength(e[i + 2], e[i + 3]);
      if (!mine && w < this.cut) continue;
      const s = store.find(e[i]), t = store.find(e[i + 1]);
      if (s < 0 || t < 0) continue;
      const o = k++ * 4;
      for (let c = 0; c < 4; c++) { this.a[o + c] = store.move[s * 4 + c]; this.b[o + c] = store.move[t * 4 + c]; }
      this.tie[o] = e[i + 2] / 100; this.tie[o + 1] = e[i + 3] / 100; this.tie[o + 2] = mine ? 1 : 0;
      this.tie[o + 3] = mine ? 0.55 + 0.45 * w : (sel >= 0 ? 0.12 : 0.22 + 0.6 * w * w);
    }
    const g = this.mesh.geometry;
    g.instanceCount = k;
    this.mesh.visible = k > 0;
    for (const n of ['aA', 'aB', 'aTie']) { const at = g.getAttribute(n) as InstancedBufferAttribute; at.clearUpdateRanges(); at.addUpdateRange(0, k * 4); at.needsUpdate = true; }
  }
  clear(): void { this.edges = new Int32Array(0); this.mesh.visible = false; }
  dispose(): void { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
const strength = (val: number, fam: number): number => (fam / 100) * (0.4 + 0.6 * Math.min(1, Math.abs(val) / 100));
