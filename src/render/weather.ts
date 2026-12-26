import { BufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, type Scene } from 'three';
import type { FrameMsg } from '../host/protocol.ts';
import { COMMON, type Shared } from './glsl.ts';

const PUFFS = 54, STREAKS = 420;
const CLOUD_VERT = /* glsl */ `
${COMMON}
uniform float uLift;
out vec2 vQ; out float vA, vK, vTop;
void main() {
  float i = float(gl_InstanceID), h1 = hash11(i + 1.7), h2 = hash11(i * 1.7 + 4.1), h3 = hash11(i * 2.3 + 9.0);
  // slow solid-body turn, faster toward the middle
  float r = sqrt((i + 0.5) / ${PUFFS}.0), a = i * 2.39996 + uTime * uMotion * 0.10 * (1.4 - r);
  vec3 c = vec3(uStorm.x + cos(a) * r * uStorm.z * 0.95, uLift + (h1 - 0.5) * uStorm.z * 0.16 + (1.0 - r) * uStorm.z * 0.12, uStorm.y + sin(a) * r * uStorm.z * 0.95);
  float s = uStorm.z * mix(0.34, 0.62, h2) * (1.1 - 0.35 * r);
  vec4 v = viewMatrix * vec4(c, 1.0);
  v.xy += position.xy * s * vec2(1.25, 0.62);
  gl_Position = projectionMatrix * v;
  vQ = position.xy; vK = i; vTop = h3;
  float d = distance(cameraPosition, c);
  vA = uStorm.w * mix(1.0, 0.6, r) * smoothstep(s * 0.5, s * 2.2, d);
}
`;
const CLOUD_FRAG = /* glsl */ `
${COMMON}
in vec2 vQ; in float vA, vK, vTop;
void main() {
  float r = length(vQ);
  if (r > 1.0) discard;
  float t = uTime * uMotion * 0.06;
  float n = vnoise(vQ * 2.1 + vK * 7.0 + t) * 0.6 + vnoise(vQ * 4.7 - vK * 3.0 - t) * 0.4;
  float a = smoothstep(0.0, 0.75, (1.0 - r) * (0.35 + 1.5 * n)) * vA * 0.62;
  float top = smoothstep(-0.5, 0.9, vQ.y + (n - 0.5) * 0.9);
  vec3 col = mix(vec3(0.018, 0.020, 0.026), vec3(0.20, 0.215, 0.25), top * (0.5 + 0.5 * vTop)) * (0.35 + 0.8 * uDay) + uSkyCol * 0.08 * top;
  gl_FragColor = vec4(col, a);
}
`;
const RAIN_VERT = /* glsl */ `
${COMMON}
uniform float uLift;
out float vA, vV;
void main() {
  float i = float(gl_InstanceID), h1 = hash11(i + 0.3), h2 = hash11(i * 1.9 + 2.0), h3 = hash11(i * 3.1 + 5.0);
  float r = sqrt(h1), a = h2 * 6.2831;
  vec2 p = uStorm.xy + vec2(cos(a), sin(a)) * r * uStorm.z * 0.9;
  float ground = surfaceY(clamp(p, vec2(-uSize * 0.5), vec2(uSize * 0.5)));
  float fall = fract(h3 + uTime * mix(0.02, 0.85, uMotion) * (0.8 + 0.4 * h1));
  float len = 0.10 * uStorm.z + 0.5;
  float y = mix(uLift, ground, fall);
  vec3 w = vec3(p.x, max(ground, y + (position.y + 1.0) * 0.5 * len), p.y);
  vec4 c = projectionMatrix * viewMatrix * vec4(w, 1.0);
  c.x += position.x * 0.5 * uDpr / uView.x * c.w;
  gl_Position = c;
  bool out1 = abs(p.x) > uSize * 0.5 || abs(p.y) > uSize * 0.5;
  vA = uStorm.w * (1.0 - r * 0.6) * (out1 ? 0.0 : 1.0); vV = position.y;
}
`;
const RAIN_FRAG = /* glsl */ `
${COMMON}
in float vA, vV;
void main() { gl_FragColor = vec4(vec3(0.42, 0.48, 0.58) * (0.35 + 0.65 * uDay), vA * 0.34 * (0.5 - 0.5 * vV)); }
`;

/** The storm, where the world says it is. Only its existence, place, extent and power are shown; no lightning is invented. */
export class Weather {
  private cloud: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private rain: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private lift = { value: 20 };
  private goal = { x: 0, z: 0, r: 1, power: 0 };

  constructor(private scene: Scene, private shared: Shared) {
    const quad = (n: number): InstancedBufferGeometry => {
      const g = new InstancedBufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      g.instanceCount = n;
      return g;
    };
    const mat = (v: string, f: string): ShaderMaterial => new ShaderMaterial({ vertexShader: v, fragmentShader: f, uniforms: { ...shared, uLift: this.lift }, transparent: true, depthWrite: false });
    this.cloud = new Mesh(quad(PUFFS), mat(CLOUD_VERT, CLOUD_FRAG));
    this.rain = new Mesh(quad(STREAKS), mat(RAIN_VERT, RAIN_FRAG));
    this.cloud.renderOrder = 9; this.rain.renderOrder = 8;
    for (const m of [this.cloud, this.rain]) { m.frustumCulled = false; m.visible = false; scene.add(m); }
  }
  frame(m: FrameMsg, half: number): void {
    const s = m.storm;
    if (!s) { this.goal.power = 0; return; }
    this.goal.x = s[0] + 0.5 - half; this.goal.z = s[1] + 0.5 - half; this.goal.r = Math.max(1, s[2]); this.goal.power = Math.max(0.25, Math.min(1, s[3]));
    const u = this.shared.uStorm.value;
    // a new storm appears where it is instead of sliding in from the last one
    if (u.w < 0.02 || Math.hypot(u.x - this.goal.x, u.y - this.goal.z) > half * 0.7) { u.x = this.goal.x; u.y = this.goal.z; u.z = this.goal.r; }
  }
  update(dt: number, peak: number): void {
    const u = this.shared.uStorm.value, g = this.goal, f = Math.min(1, dt * 3), p = Math.min(1, dt * 1.6);
    u.x += (g.x - u.x) * f; u.y += (g.z - u.y) * f; u.z += (g.r - u.z) * f; u.w += (g.power - u.w) * p;
    if (g.power === 0 && u.w < 0.01) u.w = 0;
    this.lift.value = peak * 0.75 + 5 + u.z * 0.35;
    this.cloud.visible = this.rain.visible = u.w > 0;
  }
  reset(): void { this.goal.power = 0; this.shared.uStorm.value.w = 0; }
  dispose(): void { for (const m of [this.cloud, this.rain]) { this.scene.remove(m); m.geometry.dispose(); m.material.dispose(); } }
}
