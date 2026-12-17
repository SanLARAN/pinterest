// Sonar shaders. The world is pitch black; only expanding sound waves (pulses) light it up.
// Every lit surface shows glowing low-poly wire edges + faint stippled faces.
import * as THREE from 'three';
import { CFG } from '../core/config.js';
import { SURFACE_GLSL, surfaceUniforms } from './surfaces.js';

const N = CFG.PULSE.slots;
export const GLOW_SLOTS = 6; // small lights: glow sticks, the first-aid hut's lantern
export const DISC_SLOTS = 12; // contact-shade pools on the meadow (see shared.uDisc)
export const WAVE_SLOTS = 8; // (3.0n) rings travelling on the water (game/waves.js)
export const LAMP_SLOTS = 13; // five main sites, yard floodlight, seven lamps on Zarya’s independent local grid
// omni shadows (see render/shadows.js): every small light and every lamp has six faces of distances in one
// atlas — a row per light, a tile per face
export const SHADOW_TILE = 192;
export const SHADOW_ROWS = GLOW_SLOTS + LAMP_SLOTS;

export const shared = {
  ...surfaceUniforms,
  uSoil: { value: null },
  uSoilScale: { value: 0 },
  uLake: { value: null },
  uLakeView: { value: new THREE.Vector4() },
  uTime: { value: 0 },
  uPA: { value: Array.from({ length: N }, () => new THREE.Vector4(0, 0, 0, -1e4)) }, // origin.xyz, start time
  uPB: { value: Array.from({ length: N }, () => new THREE.Vector4(30, 0, 0, 1)) }, // speed, radius, strength, decay
  uPC: { value: Array.from({ length: N }, () => new THREE.Vector4(1, 1, 1, 0)) }, // rgb tint
  uCam: { value: new THREE.Vector3() },
  uDawn: { value: 0 },
  uSurvey: { value: 0 }, // binocular image amplification only — NOT a real world light
  uMorning: { value: 0 }, // 1 = the calm morning (high sun, blue sky), 0 = the victory dawn
  uFog: { value: 0 }, // (2.1s) the morning fog: 1 = milk you could stand a spoon in
  uFear: { value: 0 }, // 0..1 — when something hunts you, the forest bleeds red
  uSun: { value: new THREE.Vector3(0.5, 0.35, -0.8).normalize() },
  // work lamps of running generators (and the yard's floodlight): xyz + intensity (0 = off)
  uLamp: { value: Array.from({ length: LAMP_SLOTS }, () => new THREE.Vector4(0, -100, 0, 0)) },
  uLampR: { value: CFG.LAMP_R },
  // burning signal flares (the two brightest): xyz + intensity (0 = none)
  uFlare: { value: Array.from({ length: 2 }, () => new THREE.Vector4(0, -100, 0, 0)) },
  uFlareR: { value: CFG.FLARE.radius },
  // small lights (glow sticks, a battery lantern): xyz + intensity (0 = off), and colour + reach (m)
  uGlow: { value: Array.from({ length: GLOW_SLOTS }, () => new THREE.Vector4(0, -100, 0, 0)) },
  uGlowC: { value: Array.from({ length: GLOW_SLOTS }, () => new THREE.Vector4(1, 1, 1, 8)) },
  // ...and for a beam (a flashlight): which way it points + the cosine of its edge (w = 0: all round)
  uGlowD: { value: Array.from({ length: GLOW_SLOTS }, () => new THREE.Vector4(0, 0, 0, 0)) },
  // the shadow atlas, and for each light where its six faces were drawn from + its reach (w = 0: no shadows)
  uShadowMap: { value: null },
  uShG: { value: Array.from({ length: GLOW_SLOTS }, () => new THREE.Vector4(0, 0, 0, 0)) },
  uShL: { value: Array.from({ length: LAMP_SLOTS }, () => new THREE.Vector4(0, 0, 0, 0)) },
  // the highway beyond the hills: first lamp x, spacing, the lamps' z and height; intensity (0 = off), x range
  uRoad: { value: new THREE.Vector4(0, 30, 0, 8) },
  uRoadK: { value: new THREE.Vector3(0, 0, 0) },
  // the УАЗ's headlights: between the two lamps + intensity, and which way they point
  uHead: { value: new THREE.Vector4(0, -100, 0, 0) },
  // (3.0n) the water's own motion: x, z, t0, amplitude — and speed, reach, decay, kind
  uWv: { value: Array.from({ length: WAVE_SLOTS }, () => new THREE.Vector4(0, 0, 0, 0)) },
  uWvR: { value: Array.from({ length: WAVE_SLOTS }, () => new THREE.Vector4(1, 1, 1, 0)) },
  // soft pools of shade on the meadow under the solid things (the bikes, the rack, a target): where
  // something meets the ground. uDisc = x, z, cos, sin of the owner's frame; uDiscR = half-axes,
  // strength (0 = the slot is free). Written by game/groundShade.js.
  uDisc: { value: Array.from({ length: DISC_SLOTS }, () => new THREE.Vector4(0, 0, 1, 0)) },
  uDiscR: { value: Array.from({ length: DISC_SLOTS }, () => new THREE.Vector4(1, 1, 0, 0)) },
  uHeadD: { value: new THREE.Vector3(0, 0, 1) },
  // (4.0) the sun's shadow map (render/shadows.js SunShadow): world → [0,1] map coordinates + depth along the
  // sun, and x = on (daylight only), y = how deep a texel is (m), z = 1 / map size, w = depth bias
  uSunMap: { value: null },
  uSunMat: { value: new THREE.Matrix4() },
  uSunK: { value: new THREE.Vector4(0, 1, 1 / 1024, 0.0015) },
};

// who casts which shadow this frame (filled by whoever owns the light; read by render/shadows.js):
// { x, y, z, R, near } — where the six faces are drawn from (a lamp's from just under its shade), how far
// the light reaches, and how close to the light nothing counts (its own cage / shade / hand)
export const shadowLights = {
  glow: new Array(GLOW_SLOTS).fill(null),
  lamp: new Array(LAMP_SLOTS).fill(null),
};

export const SHADOW_LOOKUP = /* glsl */ `
#define SH_T ${SHADOW_TILE}.0
#define SH_ROWS ${SHADOW_ROWS}.0
uniform sampler2D uShadowMap;
float shTap(vec3 v, float row, float R, float d) {
  vec3 a = abs(v);
  float face;
  vec2 st;
  float m;
  if (a.x >= a.y && a.x >= a.z) {
    m = a.x;
    if (v.x > 0.0) { face = 0.0; st = vec2(v.z, v.y); } else { face = 1.0; st = vec2(-v.z, v.y); }
  } else if (a.y >= a.z) {
    m = a.y;
    if (v.y > 0.0) { face = 2.0; st = vec2(v.x, v.z); } else { face = 3.0; st = vec2(v.x, -v.z); }
  } else {
    m = a.z;
    if (v.z > 0.0) { face = 4.0; st = vec2(-v.x, v.y); } else { face = 5.0; st = vec2(v.x, v.y); }
  }
  st = clamp(st / max(m, 1e-5), -1.0 + 1.0 / SH_T, 1.0 - 1.0 / SH_T) * 0.5 + 0.5;
  vec4 c = textureLod(uShadowMap, vec2((face + st.x) / 6.0, (row + st.y) / SH_ROWS), 0.);
  return (c.r + c.g / 255.0) * R >= d ? 1.0 : 0.0;
}
`;

export const PULSE_GLSL = /* glsl */ `
#define MAXP ${N}
#define MAXG ${GLOW_SLOTS}
#define MAXL ${LAMP_SLOTS}
${SHADOW_LOOKUP}
uniform float uTime;
uniform vec4 uPA[MAXP];
uniform vec4 uPB[MAXP];
uniform vec4 uPC[MAXP];
uniform vec3 uCam;
uniform float uDawn;
uniform float uSurvey;
uniform float uMorning;
uniform float uFog;
uniform float uFear;
uniform vec3 uSun;
uniform vec4 uLamp[MAXL];
uniform float uLampR;
uniform vec4 uFlare[2];
uniform float uFlareR;
uniform vec4 uGlow[MAXG];
uniform vec4 uGlowC[MAXG];
uniform vec4 uGlowD[MAXG];
uniform vec4 uShG[MAXG];
uniform vec4 uShL[MAXL];
uniform vec4 uRoad;
uniform vec3 uRoadK;
uniform vec4 uHead;
uniform vec3 uHeadD;
uniform sampler2D uSunMap;
uniform mat4 uSunMat;
uniform vec4 uSunK;

// (4.0) is P in the sun? 1 = yes. Sample the sun's depth picture (the casters seen from the sun) a little
// off the surface so it doesn't shadow itself; outside the picture (or at night) everything is in the sun
float sunShadow(vec3 P, vec3 Nrm) {
  if (uSunK.x <= 0.0) return 1.0;
  vec3 q = (uSunMat * vec4(P + Nrm * (0.04 + 0.6 * uSunK.y), 1.0)).xyz;
  vec2 e2 = min(q.xy, 1.0 - q.xy);
  float edge = min(e2.x, e2.y);
  if (edge <= 0.0 || q.z >= 1.0) return 1.0;
  float d = q.z - uSunK.w;
  // Quadratic B-spline PCF. Nearest sampling preserves packed depth, and
  // continuous weights keep thin branch shadows steady as the sun moves.
  vec2 p = q.xy / uSunK.z, f = fract(p);
  vec2 a = 0.5 * (1.0-f) * (1.0-f), c = 0.5 * f * f;
  vec3 wx = vec3(a.x, 1.0-a.x-c.x, c.x), wy = vec3(a.y, 1.0-a.y-c.y, c.y);
  float s = 0.0;
  for (int j=0; j<3; j++) for (int i=0; i<3; i++) {
    vec2 uv = (floor(p) - 0.5 + vec2(float(i),float(j))) * uSunK.z;
    vec2 t = textureLod(uSunMap, uv, 0.0).rg;
    s += wx[i] * wy[j] * step(d, t.r + t.g / 255.0);
  }
  return mix(1.0, s, smoothstep(0.0, 0.05, edge));
}

// ---- shadows: walls stop light. Each light has a row of six cube faces in the atlas; a texel holds how
// far from the light the nearest thing is in that direction (16 bits over the light's reach)

// how much of a light gets to P (1 = all of it). sh: where the light's faces were drawn from + its reach
float omniShadow(vec4 sh, float row, vec3 P, vec3 Nrm) {
  if (sh.w <= 0.0) return 1.0;
  vec3 v = P - sh.xyz;
  float d = length(v);
  if (d >= sh.w || d < 0.001) return 1.0;
  float texel = d * 2.0 / SH_T;
  if (dot(Nrm, Nrm) > 0.5) v += Nrm * (0.015 + texel * 1.5); // off the surface, so it doesn't shadow itself
  d = length(v);
  float dd = d - (0.025 + texel * 1.8);
#ifdef SH_FAST
  return shTap(v, row, sh.w, dd);
#else
  vec3 w = v / d;
  vec3 t1 = normalize(cross(w, abs(w.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 t2 = cross(w, t1);
  // Centre-weighted PCF in the light's tangent plane. The inner taps fill
  // the old four hard bands on slanted surfaces near a work lamp.
  float s = texel * .95;
  float centre = shTap(v,row,sh.w,dd);
  float crossS = shTap(v + t1*s,row,sh.w,dd) + shTap(v - t1*s,row,sh.w,dd)
               + shTap(v + t2*s,row,sh.w,dd) + shTap(v - t2*s,row,sh.w,dd);
  float corners = shTap(v + (t1 + t2)*s,row,sh.w,dd) + shTap(v + (t1 - t2)*s,row,sh.w,dd)
               + shTap(v + (t2 - t1)*s,row,sh.w,dd) + shTap(v - (t1 + t2)*s,row,sh.w,dd);
  return (centre*4. + crossS*2. + corners)*.0625;
#endif
}

// the highway beyond the hills: sodium lamps on tall arms, one every uRoad.y metres
vec3 roadLight(vec3 P, vec3 Nrm) {
  if (uRoadK.x <= 0.0 || abs(P.z - uRoad.z) > 26.0) return vec3(0.0);
  float k0 = floor((P.x - uRoad.x) / uRoad.y + 0.5);
  float acc = 0.0;
  for (int j = -1; j <= 1; j++) {
    float lx = uRoad.x + (k0 + float(j)) * uRoad.y;
    if (lx < uRoadK.y || lx > uRoadK.z) continue;
    vec3 dv = vec3(lx, uRoad.w, uRoad.z) - P;
    float d = length(dv);
    float fall = 1.0 - smoothstep(1.5, 19.0, d);
    float facing = dot(Nrm, Nrm) > 0.5 ? 0.3 + 0.7 * max(dot(Nrm, dv / max(d, 0.001)), 0.0) : 1.0;
    acc += fall * fall * facing;
  }
  return vec3(1.0, 0.58, 0.22) * acc * uRoadK.x;
}

// the УАЗ's headlights, once its engine runs: a wide cone ahead of it
vec3 headLight(vec3 P, vec3 Nrm) {
  if (uHead.w <= 0.001) return vec3(0.0);
  vec3 dv = P - uHead.xyz;
  float d = length(dv);
  if (d > 36.0 || d < 0.05) return vec3(0.0);
  vec3 l = dv / d;
  float cone = smoothstep(0.76, 0.93, dot(l, uHeadD));
  float fall = 1.0 - smoothstep(1.0, 36.0, d);
  float facing = dot(Nrm, Nrm) > 0.5 ? 0.25 + 0.75 * max(dot(Nrm, -l), 0.0) : 1.0;
  return vec3(1.0, 0.92, 0.76) * uHead.w * cone * fall * facing;
}

// a signal flare: hard red light from above, over a whole stretch of forest. surfaces turned away
// from it stay dark (it's the only thing out here that casts a direction)
vec3 flareLight(vec3 P, vec3 Nrm) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    vec4 Fl = uFlare[i];
    if (Fl.w <= 0.001) continue;
    vec3 dv = Fl.xyz - P;
    float d = length(dv);
    if (d > uFlareR) continue;
    float fall = 1.0 - smoothstep(uFlareR * 0.12, uFlareR, d);
    float facing = dot(Nrm, Nrm) > 0.5 ? 0.16 + 0.84 * max(dot(Nrm, dv / max(d, 0.001)), 0.0) : 1.0;
    acc += vec3(1.0, 0.27, 0.17) * Fl.w * fall * facing;
  }
  return acc;
}

// steady warm light pooled under the work lamps of running generators (and the yard's floodlight) —
// plus the far-off highway's lamps and the УАЗ's headlights
vec3 lampLight(vec3 P, vec3 Nrm) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < MAXL; i++) {
    vec4 Lm = uLamp[i];
    if (Lm.w <= 0.001) continue;
    vec3 dv = Lm.xyz - P;
    float d = length(dv);
    if (d > uLampR * 1.5) continue;
    float fall = 1.0 - smoothstep(uLampR * 0.12, uLampR * 1.5, d);
    float facing = dot(Nrm, Nrm) > 0.5 ? 0.35 + 0.65 * abs(dot(Nrm, dv / max(d, 0.001))) : 1.0;
    float visible = omniShadow(uShL[i], float(MAXG + i), P, Nrm);
    // Soften the half-lit edge of the penumbra. A fully occluded
    // fragment must stay black, including behind a shut door.
    acc += vec3(1.,.72,.4)*Lm.w*fall*fall*facing*sqrt(visible);
  }
  return acc + roadLight(P, Nrm) + headLight(P, Nrm);
}

// small coloured lights close by: a cracked glow stick (in a hand, or lying where it was thrown), a lantern
vec3 glowLight(vec3 P, vec3 Nrm) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < MAXG; i++) {
    vec4 G = uGlow[i];
    if (G.w <= 0.001) continue;
    vec4 C = uGlowC[i];
    vec3 dv = G.xyz - P;
    float d = length(dv);
    if (d > C.w) continue;
    float fall = 1.0 - smoothstep(C.w * 0.05, C.w, d);
    float facing = dot(Nrm, Nrm) > 0.5 ? 0.45 + 0.55 * max(dot(Nrm, dv / max(d, 0.001)), 0.0) : 1.0;
    vec4 Bm = uGlowD[i];
    if (Bm.w > 0.0) {
      // a beam: bright inside its cone, a soft edge, a little spill right by the lens
      float c = dot(-dv / max(d, 0.001), Bm.xyz);
      facing *= smoothstep(Bm.w, mix(Bm.w, 1.0, 0.55), c) + 0.06 * (1.0 - smoothstep(0.3, 1.6, d));
    }
    acc += C.rgb * G.w * fall * fall * facing * omniShadow(uShG[i], float(i), P, Nrm);
  }
  return acc;
}

// accumulate sonar light at point P (N = facing normal, may be zero for points)
vec3 sonarLight(vec3 P, vec3 Nrm, out float ringOut) {
  vec3 acc = vec3(0.0);
  float ringSum = 0.0;
  for (int i = 0; i < MAXP; i++) {
    vec4 B = uPB[i];
    if (B.z <= 0.001) continue;
    vec4 A = uPA[i];
    float age = uTime - A.w;
    if (age < 0.0) continue;
    vec3 dv = P - A.xyz;
    float d = length(dv);
    if (d > B.y) continue;
    float r = age * B.x;
    float front = r - d;
    if (front < -1.8) continue;
    // steep falloff: the far edge of a ping is only a rumour of shapes
    float fall = 1.0 - smoothstep(B.y * 0.28, B.y, d);
    // light: a quick flash that sinks fast, then a long dim afterimage
    float since = max(front, 0.0) / B.x;
    float lit = front > 0.0 ? 0.6 * exp(-since * B.w * 2.0) + 0.4 * exp(-since * B.w * 0.55) : 0.0;
    // A hard attack and a softer, delayed return in metres. Both die with
    // the original pulse. No separate light, reveal radius or ghost lifetime.
    float shell = max(.085, .011*d);
    float attack = front/shell;
    float tail = (front-.83)/(shell*1.35);
    float ring = (exp(-attack*attack)*1.32 + .32*exp(-tail*tail)
                 + .51*exp(-front*front*1.48)) * (1. - smoothstep(B.y-4.,B.y+.5,r));
    float facing = abs(dot(Nrm, dv / max(d, 0.001)));
    float s = B.z * fall;
    acc += uPC[i].rgb * s * (lit * (0.3 + 0.7 * facing) + ring * 1.45);
    ringSum += ring * s;
  }
  ringOut = ringSum;
  return acc;
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
`;

export const EDGE_GLSL = /* glsl */ `
float edgeFactor(vec3 b, float w) {
  vec3 d = fwidth(b);
  vec3 a = smoothstep(d * max(w - 0.6, 0.0), d * (w + 0.6), b);
  return 1.0 - min(min(a.x, a.y), a.z);
}
`;

// the garage's materials (kinds 19…49): the УАЗ comes out to the forest in its own paint (see ui/garageSet.js GK)
export const GARAGE_PAL_GLSL = /* glsl */ `
const vec3 XPAL[31] = vec3[31](
  vec3(0.30, 0.30, 0.29), vec3(0.46, 0.45, 0.42), vec3(0.15, 0.23, 0.23), vec3(0.25, 0.29, 0.16),
  vec3(0.72, 0.74, 0.76), vec3(0.07, 0.07, 0.075), vec3(0.09, 0.09, 0.095), vec3(0.75, 0.74, 0.66),
  vec3(0.42, 0.05, 0.04), vec3(1.00, 0.85, 0.60), vec3(1.00, 0.45, 0.15), vec3(0.17, 0.27, 0.19),
  vec3(0.36, 0.20, 0.11), vec3(0.07, 0.11, 0.21), vec3(0.12, 0.16, 0.12), vec3(0.80, 0.75, 0.62),
  vec3(0.30, 0.33, 0.22), vec3(0.62, 0.62, 0.60), vec3(0.60, 0.09, 0.06), vec3(0.17, 0.11, 0.08),
  vec3(0.035, 0.035, 0.04), vec3(0.24, 0.17, 0.11), vec3(1.00, 0.70, 0.35), vec3(1.00, 0.60, 0.22),
  vec3(0.0, 0.0, 0.0), vec3(1.00, 0.75, 0.35), vec3(0.55, 0.62, 0.66), vec3(0.70, 0.52, 0.12),
  vec3(0.75, 0.10, 0.08), vec3(1.00, 0.85, 0.60), vec3(0.045, 0.065, 0.12)
);
// ...in the sonar's ash: pale, but dark rubber stays darker than chrome
vec3 xNight(int k) { return clamp(vec3(0.3) + XPAL[clamp(k - 19, 0, 30)] * 1.2, 0.0, 1.0); }
vec3 xDay(int k) { return XPAL[clamp(k - 19, 0, 30)] * 1.25; }
`;

// night palette per material kind (shared with the atlas portraits)
export const KIND_COLORS_GLSL = /* glsl */ `
// cold, ashen palette: the forest is grey bone and frost, only flesh is red
const vec3 KC[12] = vec3[12](
  vec3(0.27, 0.31, 0.33),  // ground
  vec3(0.60, 0.66, 0.68),  // bark
  vec3(0.44, 0.55, 0.54),  // leaf
  vec3(0.54, 0.59, 0.65),  // rock
  vec3(0.76, 0.68, 0.60),  // wood
  vec3(0.70, 0.76, 0.82),  // metal
  vec3(0.92, 0.32, 0.26),  // effigy
  vec3(1.00, 0.14, 0.09),  // flesh
  vec3(0.90, 0.84, 0.78),  // bone
  vec3(1.00, 1.00, 1.00),  // eye
  vec3(0.34, 0.46, 0.54),  // water
  vec3(1.00, 0.70, 0.25)   // shard
);
`;

// (3.0n) the surface of the water is not a plate. Every ring a body pushes into it is a travelling swell,
// summed here in the vertex shader — so the normals the fragment shader derives from the displacement are the
// real ones, and a crest catches the sonar the same way a root does.
const WAVE_GLSL = /* glsl */ `
#define MAXW ${WAVE_SLOTS}
uniform float uTime;
uniform vec4 uWv[MAXW];  // x, z, t0, amplitude
uniform vec4 uWvR[MAXW]; // speed, reach, decay, kind (0 step, 1 body, 2 brute)
float waveHeight(vec2 p, float t) {
  float h = 0.0;
  for (int i = 0; i < MAXW; i++) {
    vec4 A = uWv[i];
    if (A.w <= 0.0002) continue;
    vec4 B = uWvR[i];
    float age = t - A.z;
    if (age < 0.0 || age > 3.4) continue;
    float r = age * B.x;
    if (r > B.y) continue;
    float q = length(p - A.xy) - r; // how far behind the crest
    if (q > 1.0 || q < -2.6) continue;
    h += A.w * exp(-q * q * 1.4) * (1.0 - r / B.y) * exp(-age * B.z) * cos(q * 1.9);
  }
  return h;
}
`;

const WORLD_VERT = /* glsl */ `
attribute vec4 data;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vBary;
varying float vKind;
varying float vWave;
uniform float uDawn;
uniform float uDetail;
${WAVE_GLSL}
// One travelling front across the forest and meadow. World coordinates
// keep shared vertices together across triangles and chunk boundaries.
float gust(vec2 p) {
  float phase = dot(p,vec2(.31,.18)) - uTime*1.72;
  return uDawn*uDetail*(.68*sin(phase) + .32*sin(phase*1.94 + p.y*.22));
}
void main() {
  vLocal = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  int kd = int(floor(data.w * 255.0 + 0.5));
  float h = 0.0;
  if (kd == 10) { h = waveHeight(wp.xz, uTime); wp.y += h; }
  if (kd == 58 || kd == 59) {
    if(kd==59) h=-1.;
    float wind = gust(wp.xz);
    wp.xyz += vec3(.19, .053*sin(wp.x+wp.z+2.7*uTime), .082)*wind;
    kd = 2;
  }
  vWave = h;
  vWorld = wp.xyz;
  vBary = data.xyz;
  vKind = float(kd);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WORLD_FRAG = /* glsl */ `
${PULSE_GLSL}
${EDGE_GLSL}
${SURFACE_GLSL}
#ifdef NEEDLES
uniform sampler2D uTwig;
varying vec2 vTwig;
varying float vTint;
#endif
#ifdef DRY_LEAF
varying float vOchre;
#endif
#ifdef FIELD_BLADES
varying vec3 vLeaf;
#endif
uniform sampler2D uSoil;
uniform float uSoilScale;
uniform sampler2D uLake;
uniform vec4 uLakeView;
uniform vec4 uDisc[${DISC_SLOTS}]; // contact shade: x, z, cos, sin (game/groundShade.js)
uniform vec4 uDiscR[${DISC_SLOTS}]; // ...half-axes and strength (0 = the slot is free)
#ifdef SELF_LIT
uniform float uSelfLit; // (what's in your arms: you can always just about make it out)
#endif
varying vec3 vWorld;
varying vec3 vBary;
varying float vKind;
varying float vWave;

${KIND_COLORS_GLSL}${GARAGE_PAL_GLSL}// daylight palette: what the forest looks like when you can actually see it
const vec3 DC[12] = vec3[12](
  vec3(0.34, 0.38, 0.22),  // ground: moss and needles
  vec3(0.42, 0.33, 0.25),  // bark
  vec3(0.25, 0.42, 0.21),  // leaf
  vec3(0.52, 0.52, 0.49),  // rock
  vec3(0.62, 0.47, 0.32),  // wood
  vec3(0.86, 0.62, 0.18),  // metal: generators are painted safety yellow
  vec3(0.50, 0.38, 0.27),  // effigy: just sticks, in daylight
  vec3(0.78, 0.24, 0.20),  // flesh
  vec3(0.86, 0.80, 0.72),  // bone
  vec3(1.00, 1.00, 1.00),  // eye
  vec3(0.36, 0.52, 0.62),  // water
  vec3(1.00, 0.70, 0.25)   // shard
);

void main() {
  vec3 Ncr = cross(dFdx(vWorld), dFdy(vWorld));
  float Ncl = length(Ncr);
  vec3 Nrm = Ncl > 1e-12 ? Ncr / Ncl : vec3(0.0, 1.0, 0.0); // (a sliver thinner than a pixel has no normal: no NaN)
  vec3 toCam = uCam - vWorld;
  float camD = length(toCam);
  if (dot(Nrm, toCam) < 0.0) Nrm = -Nrm;
  int k = int(vKind + 0.5); // (an interpolated constant can land a hair under the integer)
  #ifdef NEEDLES
    vec3 twig=texture2D(uTwig,vTwig).rgb;
    if (twig.r<.31+smoothstep(61.,81.,camD)*.71) discard;
  #else
    if (k==2 && vWave<-.5 && uLakeView.x>=0. && uDetail>0. && uSoilScale>0. && camD<66. &&
        hash13(floor(vWorld*3.))>=smoothstep(45.,66.,camD)) discard;
  #endif
  if (uLakeView.x < 0. && (k == 10 || vWorld.y < uLakeView.y - .015)) discard;
  // chain-link (kind 50): the diamonds are cut out of the panel here; what's left is wire. Finer than a pixel,
  // it breaks up into grain instead of shimmering
  float wire = 0.0;
  if (k == 50) {
    float sc = vWorld.x + vWorld.z;
    vec2 q = vec2(sc + vWorld.y, sc - vWorld.y) * 5.5;
    vec2 dl = min(fract(q), 1.0 - fract(q));
    vec2 fw = fwidth(q);
    vec2 cv = 1.0 - smoothstep(vec2(0.09) - fw * 0.5, vec2(0.09) + fw * 0.75, dl);
    wire = max(cv.x, cv.y);
    float dither = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
    if (wire < dither * 0.92 + 0.04) discard;
    k = 36; // galvanised wire
  }
  vec3 base = k < 12 ? KC[min(k, 11)] : xNight(k);
  vec3 dayC = k < 12 ? DC[min(k, 11)] : xDay(k);
  // Worn earth and encroaching grass use real lamps/torch/flare lighting, never an emissive route.
  if(k>=54 && k<=56) {
    base=vec3(.27,.3,.3);
    dayC=k==54?vec3(.27,.19,.115):k==55?vec3(.19,.27,.105):vec3(.13,.095,.06);
  }
  if(k==54) {
    float side=abs(vBary.x*2.-1.);
    float moss=sin(vWorld.x*7.3+sin(vWorld.z*5.1)*2.)*sin(vWorld.z*8.2+vWorld.x*3.7);
    if(side>.93+moss*.055)discard;
    float worn=(1.-smoothstep(.28,.93,side+moss*.16))*(.84+.16*sin(vWorld.z*3.7+vWorld.x*2.3));
    dayC=mix(DC[0]*vec3(.87,.9,.9),dayC,worn);
  }

  if (k == 60) { base=vec3(.57,.48,.37); dayC=vec3(.45,.32,.18); }
  if (k == 57) { base = KC[1]; dayC = vec3(.68,.65,.56); }
  vec3 V = toCam / max(camD,.0001);
  vec2 uv = planeUV(vLocal);
  float gloss = finishGloss(k);
  float detail = uDetail * (1. - smoothstep(25., 68., camD));
  #ifdef NEEDLES
    dayC=mix(vec3(.027,.062,.047),vec3(.11,.18,.082),twig.g)*vTint;
    dayC=mix(dayC,vec3(.082,.055,.038),twig.b);
    base=vec3(.21,.32,.32)*vTint;
  #elif defined(DRY_LEAF)
    float rib=abs(vLocal.x);
    float midrib=1.-smoothstep(.005,.022,rib);
    float vein=abs(fract((vLocal.z-.59*rib)*6.7)-.5);
    float lateral=1.-smoothstep(.012,.053,vein);
    vec3 dry=mix(vec3(.13,.16,.044),vec3(.78,.32,.034),vOchre);
    dayC=dry*(.68+.21*vLocal.z+.74*rib)+vec3(.27,.18,.062)*(midrib+.42*lateral);
    base=vec3(.44,.55,.56);
  #elif defined(FIELD_BLADES)
    float bladeTip=vLeaf.x;
    vec3 pigment=mix(vec3(.054,.103,.057),vec3(.245,.29,.098),smoothstep(.08,1.15,vLeaf.y));
    pigment=mix(pigment,vec3(.35,.25,.12),smoothstep(1.02,1.32,vLeaf.y));
    dayC=pigment*(.26+bladeTip*.99+.31*pow(bladeTip,6.));
    dayC*=.9+.2*abs(vLeaf.z)+.21*exp(-abs(vLeaf.z)*13.);
    base=mix(vec3(.028,.046,.048),vec3(.20,.32,.36),bladeTip*bladeTip);
  #else
    dayC = weather(dayC, uv, k, detail, gloss);
  #endif
  float pool = 0.;
  // Damp centre and oxidised fringe. Only lamps and daylight feed the wet reflection.
  if (k==61 || k==62) {
    vec3 grain = textureLod(uPrint, vWorld.xz*1.32, 0.).rgb;
    float clot = smoothstep(.34,.72,grain.r + .12*grain.b);
    if(k==62 && vBary.x < .19 + .52*(grain.b-.44) + .21*(grain.g-.51)) discard;
    base = k==61 ? vec3(.79,.071,.044) : vec3(.42,.046,.023);
    dayC = mix(vec3(.157,.007,.004),vec3(.043,.002,.001),clot);
    dayC *= k==61 ? .95 + grain.g*.45 : .55 + grain.b*.48;
    gloss = k==61 ? .93 - .58*clot : .065;
    pool = k==61 ? .91 : .1;
  }
  bool ground = k==0 || k==54 || k==56;
  if (ground && uSoilScale > 0. && detail > .001) {
    vec4 soil = textureLod(uSoil, vWorld.xz*uSoilScale+.5, 0.);
    vec4 floorGrain = textureLod(uPrint, vWorld.xz*.58, max(0.,log2(max(.01,camD*.24))));
    float grit = floorGrain.b-.5;
    float water = soil.r + .22*(floorGrain.r-.5) + .08*grit;
    float mud = smoothstep(.5,.67,water);
    float pine = smoothstep(.37,.65,soil.b+.18*grit);
    float stone = smoothstep(.43,.67,soil.g+.24*grit);
    pool = smoothstep(.71,.79,water)*smoothstep(.955,.999,Nrm.y);
    vec3 turf = mix(vec3(.079,.126,.069),vec3(.143,.088,.048),pine);
    turf += pine*floorGrain.a*vec3(.26,.17,.065);
    turf = mix(turf,vec3(.179,.16,.134)*(.77+grit*.88+.46*floorGrain.g),stone);
    turf = mix(turf,vec3(.066,.045,.032),mud);
    turf = mix(turf,vec3(.132,.137,.134),soil.a);
    turf *= .56+.72*floorGrain.r+grit*(.68+stone*.45);
    dayC = mix(dayC,(dayC*.37+turf*.76)*(1.-.77*pool),detail);
    gloss = (.03+.13*stone+.32*mud+.89*pool+.19*soil.a)*detail;
  }
  if (k==3 || k==4 || k==1 || k==57) {
    float wet = textureLod(uPrint,uv*.39,1.).r;
    gloss = (.075 + .35*smoothstep(.35,.68,wet)) * (k==3 ? 1. : .68);
    dayC *= 1. - detail*gloss*.43;
  }
  // Very small capillary waves, on top of the travelling rings made by footsteps.
  // Only tilt the reflected sky. Echo and gameplay keep the geometric normal.
  vec3 waterN = Nrm;
  if (gloss > .01 && detail > .001) {
    vec2 bump = textureLod(uPrint,uv*1.15,max(0.,log2(max(.01,camD*.36)))).rb-.5;
    vec3 variation = abs(Nrm.y)>.65 ? vec3(bump.x,0.,bump.y) : vec3(bump.x,bump.y,bump.x);
    waterN = normalize(Nrm+variation*(.22-.19*pool)*detail);
  }
  if (k == 10 && detail > .001) {
    vec2 w = vWorld.xz, drift = vec2(.021, -.034)*uTime;
    vec2 chop = textureLod(uPrint,w*vec2(.21,.57)+drift,1.).rb
              + textureLod(uPrint,w.yx*vec2(.32,.08)-drift*.71,1.).br - 1.;
    waterN = normalize(Nrm + vec3(chop.x,0.,chop.y)*vec3(.105,0.,.17)*detail);
  }
  // contact shade: where a solid thing meets the meadow, the grass and the earth go dark under it
  float shade = 0.0;
  if (k == 0 || (k >= 54 && k <= 56)) {
    for (int i = 0; i < ${DISC_SLOTS}; i++) {
      vec4 A = uDisc[i];
      vec4 B = uDiscR[i];
      if (B.z <= 0.0) continue;
      vec2 d = vWorld.xz - A.xy;
      vec2 l = vec2(d.x * A.z - d.y * A.w, d.x * A.w + d.y * A.z);
      float q = length(l / B.xy);
      if (q < 1.0) shade = max(shade, B.z * (1.0 - q * q));
    }
  }

  float ring;
  vec3 L = sonarLight(vWorld, Nrm, ring);
  vec3 echo = L;
  vec3 lamp = lampLight(vWorld, Nrm);
  vec3 glow = glowLight(vWorld, Nrm);
  vec3 flare = flareLight(vWorld, Nrm);
  L += lamp + glow + flare;
#ifdef SELF_LIT
  L += vec3(uSelfLit);
#endif

  #if defined(NEEDLES) || defined(FIELD_BLADES) || defined(DRY_LEAF)
    float edge = 0.;
  #else
    float edge = wire > 0.0 ? 0.85 : edgeFactor(vBary, k == 0 ? 0.75 : 1.0);
  #endif
  float distEdge = 1.0 - smoothstep(14.0, 90.0, camD) * 0.82;
  float grazing = smoothstep(0.02, 0.25, abs(dot(Nrm, V)));
  edge *= distEdge * mix(0.3, 1.0, grazing);
  // scanned, not drawn: lines break into grainy dashes
  float dash = hash13(floor(vWorld * 9.0));
  edge *= 0.4 + 0.6 * smoothstep(0.12, 0.62, dash);
  if (k == 54 || k == 56 || k == 61 || k == 62) edge = 0.0;
  if (k == 0) edge *= .055;
  if (k == 55) edge *= .12;

  // point-cloud faces: mostly black with sparse specks (averaged out in the distance)
  float st = hash13(floor(vWorld * 32.0));
  float speck = mix(smoothstep(0.80, 0.97, st), 0.11, smoothstep(9.0, 38.0, camD));
  float face = (k == 0 ? .045 : .066) + speck * (k == 0 ? .14 : .18);
  if (k == 10) {
    face = 0.1 + 0.08 * sin(vWorld.x * 1.7 + uTime * 1.3) * sin(vWorld.z * 1.3 - uTime * 0.9);
  }
  float edgeGain = (k == 5 ? 1.75 : 1.4);

  // A fixed 3D sampling lattice. A return sticks to the wall as you turn.
  // Fine elevation bands on trunks blend out before becoming subpixel.
  float rim = pow(1.-clamp(dot(Nrm,V),0.,1.),2.);
  float layer = vWorld.y*9. + .19*sin(vWorld.x*2.7+vWorld.z*.62);
  float aa = max(.01,fwidth(layer));
  float scan = (1.-smoothstep(.025,.045+aa,abs(fract(layer)-.5)))*(1.-smoothstep(.18,.75,aa));
  vec3 xyz = vWorld*19.;
  vec3 cell = fract(xyz)-.5;
  float point = 1.-smoothstep(.13,.41+min(.3,camD*.012),length(cell));
  float dust = (.12+point)*(.18+.82*smoothstep(.32,.94,hash13(floor(xyz))));
  float silver = (ground ? .31 : .73)*dust + (ground ? .04 : .145)*scan;
  silver += (ground ? .065 : .39)*rim + pool*.18;
  if (k==55) silver *= .35;
  vec3 col = base * (L-echo) * (face + edge * edgeGain);
  vec3 returnC = mix(base,vec3(.38,.63,.74),.38);
  col += echo * returnC * (face + silver + edge*edgeGain*.84);
  col += vec3(.24,.63,.88)*ring*(.22 + silver + .67*point + .33*rim);
  #ifdef FIELD_BLADES
    col *= .09+.59*pow(bladeTip,3.);
  #endif
  col += base * flare * (0.26 + 0.2 * st); // a flare fills surfaces, red, everywhere it reaches
  col += vec3(0.78, 0.85, 0.9) * ring * edge * 0.42;
  // rare sparkles on the wavefront
  float sp = step(0.993, hash13(floor(vWorld * 11.0)));
  col += base * sp * ring * 1.1;
  // in a lamp's light (or a glow stick's) the forest is simply there, in its own colours, the way it was
  // in the morning: you can see where you are. (alpha tells the post pass to leave these colours alone)
  vec3 near = lamp * vec3(1.0, 1.2, 1.55) + glow; // the lamp's bulb, a little less orange than its pool
  float nat = clamp(max(near.r, max(near.g, near.b)) * 1.4, 0.0, 1.0);
  float fresnel = pow(1. - clamp(dot(V,waterN),0.,1.), 4.);
  vec3 seen = dayC * near * (.98 + .04 * st) * (wire > 0.0 ? 0.75 : 1.3);
  if (nat > .001 && detail > .001 && (gloss > .0 || k == 10)) {
    // Glints take their colour and their visibility from the shadowed light.
    vec3 r = reflect(-V, waterN);
    float glint = 0.;
    for (int i=0; i<MAXG; ++i) {
      if (uGlow[i].w <= .001) continue;
      vec3 l = uGlow[i].xyz - vWorld;
      glint += pow(max(dot(r,l/max(.001,length(l))),0.), 18.) * min(1.,uGlow[i].w);
    }
    for (int i=0; i<MAXL; ++i) {
      if (uLamp[i].w <= .001) continue;
      vec3 l = uLamp[i].xyz-vWorld;
      glint += pow(max(dot(r,l/max(.001,length(l))),0.),mix(24.,94.,pool))*min(1.,uLamp[i].w);
    }
    seen += near * detail * (k == 10 ? .92 : gloss) * (.28*fresnel+.55*glint);
  }
  if(k==60) {
    for(int i=0;i<MAXL;i++) {
      if(uLamp[i].w>.001 && distance(vWorld,uLamp[i].xyz)<.16) {
        seen=vec3(3.9,1.93,.74)*min(1.,uLamp[i].w);
        nat=1.;
      }
    }
  }
  if (k == 10) seen *= 0.75 + 0.5 * face; // water still moves
  col = mix(col, seen + col * 0.35, nat);

  // (3.0n) a crest catches what light there is and a trough stays black: the ring is visible as a shape,
  // not only as a bright circle drawn over a flat plane
  if (k == 10 && abs(vWave) > 0.0004) {
    float crest = clamp(vWave * 7.0, 0.0, 1.0);
    float trough = clamp(-vWave * 4.0, 0.0, 0.6);
    col += vec3(0.52, 0.64, 0.72) * crest * (0.18 + 0.6 * nat + 0.9 * ring) * (1.0 + uDawn * 0.5);
    col *= 1.0 - trough;
  }

  // The lookout's binoculars amplify what is actually in the image; the depth buffer still hides
  // everything behind walls / trees. This uniform is never consulted by lightAt or the Watcher's AI.
  if (uSurvey > 0.0) {
    float daylight = 0.3 + 0.45 * max(Nrm.y, 0.0) + 0.2 * abs(dot(Nrm, normalize(toCam)));
    vec3 amplified = (vec3(0.12, 0.23, 0.12) + dayC * vec3(0.22, 0.5, 0.21)) * daylight * (0.85 + st * 0.2);
    col = mix(col, amplified + col * 0.55, uSurvey);
    nat = max(nat, uSurvey * 0.8);
  }
  // the dark eats distance (the amplified image has its own much longer haze)
  col *= exp(-camD * mix(0.015, 0.002, uSurvey));

  // fear: when something is hunting you the forest bleeds
  if (uFear > 0.001) {
    float lum = dot(col, vec3(0.35, 0.5, 0.15));
    col = mix(col, vec3(lum * 1.55, lum * 0.16, lum * 0.12), uFear * 0.65);
  }

  // daylight (the morning, or the dawn you earned): the forest becomes visible
  if (uDawn > 0.0) {
    vec3 dbase = dayC;
    // (4.0) the trees' long morning shadows. The shading itself takes the sun a little higher than it is: a sun ten
    // degrees up would leave the ground nearly unlit, and the long shadows on it with nothing to show against
    // A grass blade is lit like the turf it grows from (its own normal lies flat, and every low sun turned half
    // the field into black spikes), and a sun low behind it shines through the blade.
    vec3 sunN = k == 55 ? normalize(Nrm * 0.3 + vec3(0.0, 1.0, 0.0)) : Nrm;
    float sunS = sunShadow(vWorld, sunN);
    float sunL = max(dot(sunN, normalize(uSun + vec3(0.0, 0.3, 0.0))), 0.0) * sunS;
    if (k == 55) sunL += 0.45 * sunS * pow(max(dot(-toCam / max(camD, 1e-3), normalize(uSun)), 0.0), 4.0);
    float sky = 0.5 + 0.5 * sunN.y;
    float milk = uFog * uMorning; // (2.1s: white mornings — the victory dawn stays clear and golden)
    // (4.0) a low sun is a golden one; the milk takes less of it, so the trees' shadows read through the fog
    vec3 warm = mix(vec3(1.0, 0.8, 0.62), vec3(1.0, 0.93, 0.82), uMorning * smoothstep(0.12, 0.5, uSun.y));
    float facingSun = clamp(dot(-V, uSun), 0., 1.);
    warm *= vec3(1.1,.94,.79);
    // Skylight from above, dim ochre bounce from below. Keep the low sun
    // independent of the fill so objects in shade still have a silhouette.
    vec3 ambient = mix(vec3(.16,.12,.10),vec3(.33,.48,.64),sky*sky);
    ambient *= .83 + .17*uMorning;
    if (k == 2 || k == 55) {
      sunL += (.13 + .63*pow(facingSun,5.))*sunS;
      ambient *= .84;
    }
    vec3 day = dbase * (ambient + 1.38 * sunL * warm * (1. - milk * .19));
    day += edge * dbase * .046;
    vec3 reflected = reflect(-V,waterN);
    float sunDot = clamp(dot(reflected,uSun),0.,1.);
    if (gloss > 0.) {
      day += detail * gloss * (vec3(.32,.49,.63)*(.055+.52*fresnel)*max(0.,reflected.y)
        + warm * sunS * (.72*pow(sunDot,32.)+1.6*pow(sunDot,160.)));
    }
    if (k == 10) {
      vec3 lakeSky = mix(vec3(.52,.63,.69), vec3(.13,.33,.52),smoothstep(.0,.68,reflected.y));
      if (uLakeView.x > 0.) {
        vec2 st = gl_FragCoord.xy*uLakeView.zw;
        st.x = 1.-st.x;
        st += waterN.xz * vec2(.09,.15);
        vec3 reflection = textureLod(uLake,clamp(st,.002,.998),0.).rgb;
        lakeSky = mix(lakeSky,reflection*vec3(.84,.91,.96),uLakeView.x);
      }
      day = mix(day*vec3(.24,.43,.48),lakeSky,.16+.78*fresnel);
      day += warm*sunS*(.29*pow(sunDot,16.)+1.65*pow(sunDot,325.));
    }
    vec3 fogC = mix(vec3(.43,.34,.33),vec3(.36,.47,.54),uMorning);
    fogC += vec3(.25,.135,.05)*pow(facingSun,4.);
    float low = exp(-max(vWorld.y-uCam.y,0.)*.095);
    float fog = 1. - exp(-max(camD-1.6,0.) * mix(.011,.028,milk) * (.56 + .44*low));
    if (k == 10) fog *= 1. - .82 * uLakeView.x; // reflected trees already include the trip through the mist
    day = mix(day, fogC, fog);
    col = mix(col, day + col * 0.3, uDawn);
  }
  // Negative alpha is reserved for a lit, shallow pool in the HDR target.
  float mirror = pool*detail*max(uDawn,nat)*(.25+.58*fresnel)*(1.-smoothstep(10.,23.,camD));
  if (k==61 && mirror>.01) mirror=1.+min(.74,mirror*1.4);
  gl_FragColor = vec4(col * (1.0 - shade), mirror>.01 ? -mirror : 1.0-nat*.95);
}
`;

export function createWorldMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: WORLD_VERT,
    fragmentShader: WORLD_FRAG,
    extensions: { derivatives: true },
  });
}

// ---------------- monster afterimages ("echo ghosts") ----------------
// A ghost is a dark silhouette that blots out whatever the sonar lit behind it, outlined in
// blood-red wire, with burning eyes. Premultiplied blending: rgb adds light, alpha darkens.
// The vertices shiver and the silhouette tears in horizontal slices — it is never quite still.
const GHOST_VERT = /* glsl */ `
varying vec3 vSculpt;
attribute vec4 data;
uniform float uTime;
uniform float uJitter;
varying vec3 vWorld;
varying vec3 vBary;
varying float vKind;
float gh(float n) { return fract(sin(n) * 43758.5453); }
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vSculpt = normal;
  float tq = floor(uTime * 16.0);
  float vh = dot(floor(position * 37.0), vec3(1.0, 57.0, 113.0));
  wp.xyz += (vec3(gh(vh + tq), gh(vh + tq + 19.1), gh(vh + tq + 41.7)) - 0.5) * 0.04 * uJitter;
  vWorld = wp.xyz;
  vBary = data.xyz;
  vKind = floor(data.w * 255.0 + 0.5);
  vec4 mv = viewMatrix * wp;
  float band = floor(wp.y * 5.0);
  float tear = step(0.88, gh(band * 7.31 + tq * 1.37));
  mv.x += tear * (gh(band + tq * 0.71) - 0.5) * 0.45 * uJitter;
  gl_Position = projectionMatrix * mv;
}
`;

const GHOST_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uCam;
uniform vec3 uColor;
uniform float uAlpha;
uniform float uFlash;
uniform float uFull;
uniform bool uBeast;
uniform bool uSculpt;
uniform vec4 uGlow[${GLOW_SLOTS}];
uniform vec4 uGlowC[${GLOW_SLOTS}];
uniform vec4 uLamp[${LAMP_SLOTS}];
uniform sampler2D uPrint;
varying vec3 vSculpt;
uniform float uBody;
uniform vec3 uDye[4]; // a teammate's clothes: headwear main / accent, outfit main / accent
uniform float uDyeK;
varying vec3 vWorld;
varying vec3 vBary;
varying float vKind;
${EDGE_GLSL}
void main() {
  vec3 Ncr = cross(dFdx(vWorld), dFdy(vWorld));
  float Ncl = length(Ncr);
  vec3 Nrm = Ncl > 1e-12 ? Ncr / Ncl : vec3(0.0, 1.0, 0.0); // (a sliver thinner than a pixel has no normal: no NaN)
  vec3 toCam = uCam - vWorld;
  float camD = length(toCam);
  if (uSculpt && dot(vSculpt,vSculpt)>.01) Nrm=normalize(vSculpt);
  float facing = abs(dot(Nrm, toCam / max(camD,.0001)));
  float edge = edgeFactor(vBary, 1.1);
  int k = int(vKind + 0.5); // (an interpolated constant can land a hair under the integer)
  vec3 c = uColor;
  if (k == 8) c = mix(uColor, vec3(0.85, 0.74, 0.7), 0.35); // bone reads paler
  // what they wear shows in the fill (fully in daylight / lamplight); the wire keeps most of their colour,
  // so you still tell your friends apart — and from the things with red outlines
  vec3 fillC = c;
  float fillK = 1.0;
  bool glow = false;
  if (k >= 13 && k <= 18) {
    vec3 dye = k == 13 ? uDye[0] : (k == 14 || k == 17) ? uDye[1] : k == 15 ? uDye[2] : uDye[3];
    fillC = mix(c, dye, uDyeK);
    c = mix(c, dye, uDyeK * 0.35);
    fillK = 1.0 + 0.7 * uDyeK;
    glow = k >= 17;
  }
  if(k==12){c=vec3(.008);fillC=c;fillK=.1;}
  // stuttering, not smooth: it flickers like a bad signal
  float fl = 0.72 + 0.28 * step(0.35, fract(sin(floor(uTime * 24.0) * 12.9898 + floor(vWorld.y * 4.0) * 78.233) * 43758.5453));
  float dist = exp(-camD * 0.011);
  vec3 col = c * edge * 2.3 + fillC * fillK * (0.05 + 0.2 * facing * facing + uFull * (0.32 + 0.45 * facing));
  float a = clamp(uAlpha * uBody * (1.0 - edge * 0.65), 0.0, 0.93);
  if (k == 9) { col = vec3(3.6, 2.7, 2.3); a = 0.0; } // eyes burn
  if (uBeast && k!=9) {
    // At a lamp the eye sockets stay black and the ridge of bone takes
    // a cold rim. In an echo preserve the silhouette and the red outline.
    float lit = smoothstep(.02,.51,uFull);
    float ridge = pow(1.-clamp(facing,0.,1.),2.);
    vec3 ivory = k==8 ? vec3(.51,.44,.32) : vec3(.095,.047,.044);
    float side = max(0.,dot(Nrm,vec3(-.57,.79,.19)));
    vec3 wet = vec3(.34,.72,.92)*ridge*(.39+.61*side);
    vec3 shell = ivory*(.14+.52*side)+wet*1.1;
    if (uSculpt) {
      // Only applies to the already visible pose. A backlit jaw has a dark
      // cheek and a rim tinted by the local lamp or chemical stick.
      vec3 V=toCam/max(camD,.001);
      vec3 R=reflect(-V,Nrm);
      vec3 light=vec3(0.);
      for(int i=0;i<${GLOW_SLOTS+LAMP_SLOTS};i++) {
        vec4 src;
        vec3 hue;
        if(i<${GLOW_SLOTS}) {src=uGlow[i]; hue=uGlowC[i].rgb;}
        else {src=uLamp[i-${GLOW_SLOTS}]; hue=vec3(1.,.61,.3);}
        if(src.w<=.001) continue;
        vec3 L=src.xyz-vWorld;
        float len=max(.01,length(L));
        L/=len;
        light+=hue*min(1.,src.w/(1.+len*len*.26))*
            (ivory*.73*max(.0,dot(L,Nrm))+.35*pow(max(0.,dot(L,R)),26.)+.39*ridge);
      }
      vec4 grain=textureLod(uPrint,vWorld.xy*1.6+vWorld.z*.36,clamp(log2(max(.01,camD*.52)),0.,4.));
      shell=(shell+light)*(.58+.61*grain.r+.32*grain.b-.24*grain.g);
    }
    float trace = .84*edge+ridge*.58;
    col = mix(c*(trace+.07),shell+c*(.47*trace+.045),lit);
    if(k==6) col *= .018;
    a = uSculpt ? smoothstep(.08,.58,uAlpha) : clamp(uAlpha*uBody*(1.-edge*.15),.0,.97);
    if(uSculpt) col*=.9+.15*fract(sin(dot(floor(vWorld*160.),vec3(.31,12.7,43.91)))*1753.);
    fl = mix(fl,1.,lit);
  }
  if (uBeast && k==9) col=vec3(6.,.24,.043);
  if (glow) { col = mix(col, fillC * 2.6 + 0.3, uDyeK); a *= 1.0 - 0.7 * uDyeK; } // a carved grin, lenses: a light of its own
  col *= uAlpha * fl * dist;
  col += uFlash * c * edge * (uBeast ? 1.2 : 2.2) * dist;
  gl_FragColor = vec4(col, a);
}
`;

export function createGhostMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uCam: shared.uCam,
      uColor: { value: new THREE.Color(color) },
      uAlpha: { value: 0 },
      uFlash: { value: 0 },
      uGlow: shared.uGlow, uGlowC: shared.uGlowC, uLamp: shared.uLamp, uPrint: shared.uPrint,
      uFull: { value: 0 },
      uBeast: { value: false }, uSculpt: { value: false },
      uBody: { value: 0.85 },
      uJitter: { value: 1 },
      uDye: { value: [new THREE.Color(1, 1, 1), new THREE.Color(1, 1, 1), new THREE.Color(1, 1, 1), new THREE.Color(1, 1, 1)] },
      uDyeK: { value: 0 },
    },
    vertexShader: GHOST_VERT,
    fragmentShader: GHOST_FRAG,
    transparent: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    depthWrite: false,
    extensions: { derivatives: true },
  });
}

// ---------------- floating dust motes revealed by the waves ----------------
const MOTE_VERT = /* glsl */ `
#define SH_FAST
${PULSE_GLSL}
attribute vec4 aSeed;
uniform float uBox;
uniform float uPix;
varying vec3 vCol;
void main() {
  vec3 p = aSeed.xyz * vec3(uBox, 12.0, uBox);
  float ph = aSeed.w * 6.2831;
  p += vec3(sin(uTime * 0.11 + ph) * 1.8, sin(uTime * 0.07 + ph * 1.7) * 0.8, cos(uTime * 0.09 + ph * 2.3) * 1.8);
  vec3 halfB = vec3(uBox * 0.5, 6.0, uBox * 0.5);
  vec3 wp = uCam + mod(p - uCam + halfB, vec3(uBox, 12.0, uBox)) - halfB;
  float ring;
  vec3 L = sonarLight(wp, vec3(0.0), ring) + lampLight(wp, vec3(0.0)) * 1.6 + flareLight(wp, vec3(0.0)) * 1.2 + glowLight(wp, vec3(0.0)) * 1.4;
  vCol = (L * 0.3 + ring * vec3(0.7, 0.76, 0.8) * 0.38) * (0.3 + aSeed.w);
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uPix * (1.0 + aSeed.w) / max(-mv.z, 0.5), 1.0, 6.0);
  if (dot(vCol, vCol) < 0.0004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;
const MOTE_FRAG = /* glsl */ `
varying vec3 vCol;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.1, length(c));
  gl_FragColor = vec4(vCol * a, 1.0);
}
`;

export function createMotes(count = 2600) {
  const geo = new THREE.BufferGeometry();
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count * 4; i++) seeds[i] = Math.random();
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uBox: { value: 46 }, uPix: { value: 9 } },
    vertexShader: MOTE_VERT,
    fragmentShader: MOTE_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

// ---------------- sky dome (only visible at dawn) ----------------
export function createSky() {
  const geo = new THREE.SphereGeometry(140, 24, 12);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...surfaceUniforms, uDawn: shared.uDawn, uSun: shared.uSun, uTime: shared.uTime, uMorning: shared.uMorning, uFog: shared.uFog },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uDawn;
      uniform float uMorning;
      uniform float uFog;
      uniform float uTime;
      uniform vec3 uSun;
      uniform sampler2D uPrint;
      uniform float uDetail;
      varying vec3 vDir;
      void main() {
        if (uDawn <= 0.) { gl_FragColor = vec4(0.,0.,0.,1.); return; }
        vec3 ray = normalize(vDir);
        float h = max(0.,ray.y), mu = clamp(dot(ray,uSun),0.,1.);
        float milk = uFog*uMorning;
        vec3 hor = mix(vec3(.52,.34,.32),vec3(.37,.49,.58),uMorning);
        vec3 top = vec3(.066,.19,.38) + vec3(.07,.08,.08)*milk;
        vec3 c = mix(hor,top,1.-exp(-3.85*h));
        float cloud = 0.;
        if (uDetail > .0) {
          vec2 uv = ray.xz * vec2(.12,.21) / (.21+h) + vec2(.0016,.0004)*uTime;
          float n = texture2D(uPrint,uv).r*.68 + texture2D(uPrint,uv*2.7).r*.32;
          cloud = smoothstep(.41,.70,n)*smoothstep(.0,.18,h)*uDetail;
          c = mix(c,vec3(.61,.65,.68) + vec3(.36,.17,.02)*pow(mu,9.),cloud*.69);
        }
        float sun = .33*pow(mu,6.)+.58*pow(mu,125.)+1.22*pow(mu,1200.)
          + 3.2*smoothstep(.99984,.99992,mu);
        c += vec3(1.,.64,.31) * sun * (1.-.53*cloud) * (1.-milk*.23);
        // no stars any more (the author asked, 2.1o): once the day is gone the sky is simply black —
        // the only light up there is the one you make yourself
        gl_FragColor = vec4(c * uDawn, 1.0);
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

// ---------------- shards (amber collectibles) ----------------
const SHARD_VERT = /* glsl */ `
attribute vec4 data;
attribute float aGlow;
attribute float aPhase;
uniform float uTime;
varying vec3 vWorld;
varying vec3 vBary;
varying float vKind;
varying float vGlow;
varying float vY;
void main() {
  vec3 p = position;
  vKind = floor(data.w * 255.0 + 0.5);
  if (vKind < 11.5) {
    float a = uTime * 1.3 + aPhase;
    float c = cos(a), s = sin(a);
    p.xz = mat2(c, -s, s, c) * p.xz;
    p.y += sin(uTime * 2.0 + aPhase) * 0.08;
  }
  vY = position.y;
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vBary = data.xyz;
  vGlow = aGlow;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const SHARD_FRAG = /* glsl */ `
uniform vec3 uCam;
uniform float uTime;
varying vec3 vWorld;
varying vec3 vBary;
varying float vKind;
varying float vGlow;
varying float vY;
${EDGE_GLSL}
void main() {
  if (vGlow < 0.003) discard;
  float camD = length(uCam - vWorld);
  vec3 amber = vec3(1.0, 0.66, 0.22);
  vec3 col;
  if (vKind > 11.5) {
    // light beam above the shard
    float f = 1.0 - smoothstep(0.6, 5.0, vY);
    col = amber * 0.5 * f * (0.7 + 0.3 * sin(uTime * 3.0 + vY * 2.0));
  } else {
    float edge = edgeFactor(vBary, 1.3);
    col = amber * (edge * 2.6 + 0.55);
  }
  col *= vGlow * exp(-camD * 0.006);
  gl_FragColor = vec4(col, 1.0);
}
`;

export function createShardMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, uCam: shared.uCam },
    vertexShader: SHARD_VERT,
    fragmentShader: SHARD_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    extensions: { derivatives: true },
  });
}
