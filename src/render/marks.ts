import { AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, Line, Mesh, Points, ShaderMaterial, Vector4, type Scene } from 'three';
import { TRAIL, type BodyStore } from './bodies.ts';
import { COMMON, type Shared } from './glsl.ts';
import { INK, linearColor } from './palette.ts';
import type { Relief } from './relief.ts';

const RETICLE_VERT = /* glsl */ `
${COMMON}
uniform vec4 uAt;
out vec2 vQ; out float vPx;
void main() {
  float d = distance(cameraPosition, vec3(uAt.x, surfaceY(uAt.xy), uAt.y)), unit = uPx / d;
  float R = max(uAt.z, 13.0 * uDpr / unit) * 1.5;
  vPx = R * unit;
  vec2 p = uAt.xy + position.xz * R;
  vQ = position.xz * 1.5;
  vec2 q = clamp(p, vec2(-uSize * 0.5), vec2(uSize * 0.5));
  vec4 v = viewMatrix * vec4(p.x, surfaceY(q) + 0.09, p.y, 1.0);
  v.xyz *= 1.0 - 0.35 / d;
  gl_Position = projectionMatrix * v;
}
`;
const RETICLE_FRAG = /* glsl */ `
${COMMON}
uniform vec4 uAt; uniform vec3 uInk; uniform float uPlain;
in vec2 vQ; in float vPx;
void main() {
  float r = length(vQ), w = 1.5 / vPx, a = 0.0;
  float ring = 1.0 - smoothstep(w * 0.9 * uDpr, w * 1.8 * uDpr, abs(r - 1.0));
  if (uPlain > 0.5) a = ring * 0.55;
  else {
    float ang = atan(vQ.y, vQ.x) + uTime * 0.12 * uMotion;
    float arc = smoothstep(0.30, 0.36, abs(cos(ang * 2.0)));
    a = ring * arc;
    vec2 q = abs(vQ);
    float tick = (1.0 - smoothstep(w * 0.7 * uDpr, w * 1.5 * uDpr, min(q.x, q.y))) * step(1.12, r) * step(r, 1.34);
    a = max(a, tick * 0.9);
    a += 0.10 * (1.0 - smoothstep(0.0, 1.0, r));
  }
  gl_FragColor = vec4(uInk * a * uAt.w * 1.5, 1.0);
}
`;
const PATH_VERT = /* glsl */ `
${COMMON}
in float aAge;
out float vA; out float vDot;
void main() {
  vec4 v = viewMatrix * vec4(position, 1.0);
  float d = max(0.1, -v.z);
  v.xyz *= 1.0 - 0.25 / d;
  gl_Position = projectionMatrix * v;
  gl_PointSize = clamp(0.16 * uPx / d, 2.4 * uDpr, 9.0 * uDpr) * (1.0 - 0.45 * aAge);
  vA = pow(1.0 - aAge, 1.4);
}
`;
const PATH_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uInk; uniform float uPoint;
in float vA;
void main() {
  float a = vA;
  if (uPoint > 0.5) { float r = length(gl_PointCoord - 0.5) * 2.0, w = fwidth(r); a *= 1.0 - smoothstep(0.9 - w * 1.5, 0.9, r); } else a *= 0.42;
  gl_FragColor = vec4(uInk * a, 1.0);
}
`;
const SUB = 4;
/** Cells apart that two sightings may lie and still be joined. */
const SEEN = 4;

/** Reticles, and the path a selected individual has really taken: one dot per cell it stood in. */
export class Marks {
  private sel: Mesh<BufferGeometry, ShaderMaterial>;
  private hov: Mesh<BufferGeometry, ShaderMaterial>;
  private line: Line<BufferGeometry, ShaderMaterial>;
  private dots: Points<BufferGeometry, ShaderMaterial>;
  private cells = new Int32Array(TRAIL);
  private n = 0;

  constructor(private scene: Scene, shared: Shared) {
    const disc = new BufferGeometry();
    const N = 20, p: number[] = [], idx: number[] = [];
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) p.push((i / N) * 2 - 1, 0, (j / N) * 2 - 1);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i; idx.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2); }
    disc.setAttribute('position', new BufferAttribute(new Float32Array(p), 3)); disc.setIndex(idx);
    const ret = (ink: string, plain: number): ShaderMaterial => new ShaderMaterial({
      vertexShader: RETICLE_VERT, fragmentShader: RETICLE_FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending,
      uniforms: { ...shared, uAt: { value: new Vector4(0, 0, 0.62, 0) }, uInk: { value: linearColor(ink) }, uPlain: { value: plain } },
    });
    this.sel = new Mesh(disc, ret(INK.blue, 0)); this.hov = new Mesh(disc, ret(INK.silver, 1));
    const lg = new BufferGeometry(), dg = new BufferGeometry();
    const dyn = (g: BufferGeometry, n: number): void => {
      const a = new BufferAttribute(new Float32Array(n * 3), 3), b = new BufferAttribute(new Float32Array(n), 1);
      a.setUsage(DynamicDrawUsage); b.setUsage(DynamicDrawUsage); g.setAttribute('position', a); g.setAttribute('aAge', b); g.setDrawRange(0, 0);
    };
    dyn(lg, TRAIL * SUB); dyn(dg, TRAIL);
    const pm = (point: number): ShaderMaterial => new ShaderMaterial({
      vertexShader: PATH_VERT, fragmentShader: PATH_FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending,
      uniforms: { ...shared, uInk: { value: linearColor(INK.blue) }, uPoint: { value: point } },
    });
    this.line = new Line(lg, pm(0)); this.dots = new Points(dg, pm(1));
    for (const o of [this.sel, this.hov, this.line, this.dots]) { o.frustumCulled = false; o.visible = false; o.renderOrder = 5; scene.add(o); }
  }
  select(x: number, z: number, alpha: number): void { this.sel.visible = alpha > 0; (this.sel.material.uniforms.uAt.value as Vector4).set(x, z, 0.62, alpha); }
  hover(x: number, z: number, alpha: number): void { this.hov.visible = alpha > 0; (this.hov.material.uniforms.uAt.value as Vector4).set(x, z, 0.5, alpha); }

  trail(store: BodyStore, slot: number, relief: Relief): void {
    this.n = store.readTrail(slot, this.cells);
    const n = this.n;
    const lp = this.line.geometry.getAttribute('position') as BufferAttribute, la = this.line.geometry.getAttribute('aAge') as BufferAttribute;
    const dp = this.dots.geometry.getAttribute('position') as BufferAttribute, da = this.dots.geometry.getAttribute('aAge') as BufferAttribute;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const x = relief.cellX(this.cells[i]), z = relief.cellZ(this.cells[i]);
      dp.setXYZ(i, x, relief.surface(x, z) + 0.09, z); da.setX(i, i / TRAIL);
      const last = i === n - 1, x1 = last ? x : relief.cellX(this.cells[i + 1]), z1 = last ? z : relief.cellZ(this.cells[i + 1]);
      // A fast world is seen every so many ticks. Where cells in between went unseen, no line claims to know the way.
      const far = Math.hypot(x1 - x, z1 - z) > SEEN;
      for (let q = 0; q < (last ? 1 : SUB); q++) {
        const f = far && q ? (q === 1 ? 0.001 : 0.999) : q / SUB, a = x + (x1 - x) * f, b = z + (z1 - z) * f;
        lp.setXYZ(k, a, relief.surface(a, b) + 0.09, b); la.setX(k++, far && q ? 1 : (i + f) / TRAIL);
      }
    }
    for (const a of [lp, la, dp, da]) a.needsUpdate = true;
    this.line.geometry.setDrawRange(0, k); this.dots.geometry.setDrawRange(0, n);
    this.line.visible = k > 1; this.dots.visible = n > 0;
  }
  clear(): void { for (const o of [this.sel, this.hov, this.line, this.dots]) o.visible = false; }
  clearSelection(): void { this.sel.visible = this.line.visible = this.dots.visible = false; }
  dispose(): void {
    for (const o of [this.sel, this.hov, this.line, this.dots]) { this.scene.remove(o); o.material.dispose(); }
    this.sel.geometry.dispose(); this.line.geometry.dispose(); this.dots.geometry.dispose();
  }
}
