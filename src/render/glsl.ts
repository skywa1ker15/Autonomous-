import { Color, DataTexture, Texture, Vector2, Vector3, Vector4, type IUniform } from 'three';
import { INK } from './palette.ts';

const blank = (): Texture => {
  const t = new DataTexture(new Uint8Array(4), 1, 1);
  t.needsUpdate = true;
  return t;
};

/** Uniforms every material shares by reference: written once per frame, seen everywhere. */
export function createShared() {
  return {
    uTime: { value: 0 },
    /** 0 stills all decorative motion (prefers-reduced-motion) */
    uMotion: { value: 1 },
    uSize: { value: 96 },
    /** progress between the last two frames of the world */
    uMix: { value: 1 },
    uDay: { value: 1 },
    uSunDir: { value: new Vector3(0, 1, 0) },
    uSunTan: { value: 0.4 },
    uSunCol: { value: new Color() },
    uSkyCol: { value: new Color() },
    uBounce: { value: new Color() },
    uRelief: { value: blank() },
    uAux: { value: blank() },
    uLayA: { value: blank() },
    uLayB: { value: blank() },
    uLayC: { value: blank() },
    uLight: { value: blank() },
    /** x, z, radius, power (0 = no storm) */
    uStorm: { value: new Vector4(0, 0, 1, 0) },
    uVoid: { value: new Color(INK.void) },
    /** camera-to-target distance: fog and level-of-detail are relative to it */
    uCamDist: { value: 100 },
    uFocus: { value: new Vector3() },
    /** drawing-buffer size and device pixel ratio */
    uView: { value: new Vector2(1, 1) },
    uDpr: { value: 1 },
    /** projection scale: pixels covered by one world unit at unit distance */
    uPx: { value: 1000 },
    /** 1 while a data lens colours the ground */
    uGroundLens: { value: 0 },
    /** 1 while a data lens colours the bodies */
    uBodyLens: { value: 0 },
  } satisfies Record<string, IUniform>;
}
export type Shared = ReturnType<typeof createShared>;

export const COMMON = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform float uTime, uMotion, uSize, uMix, uDay, uSunTan, uCamDist, uDpr, uPx, uGroundLens, uBodyLens;
uniform vec3 uSunDir, uSunCol, uSkyCol, uBounce, uVoid, uFocus;
uniform vec4 uStorm;
uniform vec2 uView;
uniform sampler2D uRelief, uAux, uLayA, uLayB, uLayC, uLight;

vec2 uvOf(vec2 p) { return p / uSize + 0.5; }
float groundY(vec2 p) { return textureLod(uRelief, uvOf(p), 0.0).b; }
float surfaceY(vec2 p) { return max(0.0, groundY(p)); }
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
float sunlit(vec2 p) { return smoothstep(-0.07, 0.1, uSunTan - textureLod(uRelief, uvOf(p), 0.0).a); }
float stormShade(vec2 p) {
  float d = length(p - uStorm.xy) / max(1.0, uStorm.z);
  return 1.0 - 0.62 * uStorm.w * (1.0 - smoothstep(0.35, 1.25, d));
}
/** Distance haze measured from the focus outward, so the far edge recedes at any zoom. */
float haze(vec3 p) {
  float d = max(0.0, distance(cameraPosition, p) - uCamDist * 1.02);
  return 0.62 * (1.0 - exp(-d * d / (uCamDist * uCamDist * 0.55 + uSize * uSize * 0.12)));
}
/** A dark studio: near-black overhead with one long soft light low on the sun's side. */
vec3 studio(vec3 d) {
  float up = clamp(d.y, 0.0, 1.0);
  float side = clamp(dot(normalize(d.xz + 1e-4), normalize(uSunDir.xz)), 0.0, 1.0);
  float strip = smoothstep(0.02, 0.2, up) * (1.0 - smoothstep(0.3, 0.62, up));
  return uSkyCol * (0.25 + 0.55 * exp(-up * 3.0)) + uSunCol * strip * (0.02 + 0.13 * pow(side, 3.0)) ;
}
vec3 lit(vec3 albedo, vec3 n, float sun, float open) {
  float key = max(0.0, dot(n, uSunDir));
  float rim = max(0.0, dot(n, normalize(vec3(-uSunDir.x, 0.35, -uSunDir.z))));
  return albedo * (uSunCol * key * sun + uSkyCol * open * (0.62 + 0.38 * n.y) + uBounce * rim * open);
}
`;

/** Smooth cubic reconstruction of a cell-resolution layer: contours of coarse data without bilinear diamonds. */
export const SPLINE = /* glsl */ `
vec4 smoothLayer(sampler2D t, vec2 uv) {
#ifdef LOW
  return texture(t, uv);
#else
  vec2 p = uv * uSize - 0.5, i = floor(p), f = p - i, g = 1.0 - f;
  vec2 w0 = g * g * g / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (i - 0.5 + w1 / g0) / uSize, b = (i + 1.5 + w3 / g1) / uSize;
  return g0.y * (g0.x * texture(t, a) + g1.x * texture(t, vec2(b.x, a.y))) + g1.y * (g0.x * texture(t, vec2(a.x, b.y)) + g1.x * texture(t, b));
#endif
}
`;

/** Overall exposure before the tone curve. */
export const EXPOSURE = 1.55;
/** ACES (Hill's fit of the RRT+ODT), in sRGB primaries. */
export const TONE = /* glsl */ `
const mat3 TONE_I = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
const mat3 TONE_O = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
vec3 aces(vec3 c) {
  vec3 v = TONE_I * c;
  v = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
  return clamp(TONE_O * v, 0.0, 1.0);
}
`;
/** The scene light that the final pass will turn into exactly this linear colour. */
export const UNTONE = /* glsl */ `
${TONE}
vec3 untone(vec3 c) {
  vec3 y = clamp(inverse(TONE_O) * c, 0.0, 0.98);
  vec3 a = 1.0 - 0.983729 * y, b = 0.0245786 - 0.4329510 * y, k = 0.000090537 + 0.238081 * y;
  return max(vec3(0.0), inverse(TONE_I) * ((sqrt(b * b + 4.0 * a * k) - b) / (2.0 * a))) / ${EXPOSURE.toFixed(2)};
}
`;
