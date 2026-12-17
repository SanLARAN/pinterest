// A single seamless print for the whole shift. R: clouds/damp, G: fissures, B: grit,
// A: drawn pine needles and scoring. Never touches the world's placement RNG.
// Mips are important: unfiltered random cells in albedo looked like a crawling checkerboard.
import * as THREE from 'three';
import { RNG } from '../core/rng.js';

export function surfacePrint() {
  const N = 256, mask = N - 1, rng = new RNG(0x5ca1e);
  const bytes = new Uint8Array(N * N * 4);
  const field = Float32Array.from({ length: N * N }, () => rng.next());
  const sample = (x, y) => field[(x & mask) + ((y & mask) << 8)];
  function layer(x, y, period) {
    const i = x | 0, j = y | 0, m = period - 1;
    const a = i & m, b = j & m, c = (i + 1) & m, d = (j + 1) & m;
    let u = x - i, v = y - j;
    u *= u * (3 - 2 * u);
    v *= v * (3 - 2 * v);
    return (sample(a, b) * (1 - u) + sample(c, b) * u) * (1 - v)
      + (sample(a, d) * (1 - u) + sample(c, d) * u) * v;
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (x + y * N) * 4;
    const a = layer(x / 32, y / 32, 8), b = layer(x / 16, y / 16, 16);
    const c = layer(x / 8, y / 8, 32), d = layer(x / 4, y / 4, 64);
    bytes[i] = 255 * (a * .48 + b * .27 + c * .16 + d * .09);
    bytes[i + 1] = 255 * Math.max(0, 1 - 9 * Math.abs(.6 * b + .3 * c + .1 * d - .49));
    bytes[i + 2] = 255 * (.56 * sample(x, y) + .27 * d + .17 * c);
  }
  for (let i = 0; i < 1650; i++) {
    const x = rng.next() * N, y = rng.next() * N, angle = rng.next() * Math.PI;
    const l = 4 + rng.next() * 14, dx = Math.cos(angle), dy = Math.sin(angle);
    const value = 110 + rng.next() * 145;
    for (let t = 0; t < l; t += .65) {
      const px = (Math.floor(x + dx * t) & mask) + ((Math.floor(y + dy * t) & mask) << 8);
      bytes[px * 4 + 3] = value * (1 - .52 * t / l);
    }
  }
  const tex = new THREE.DataTexture(bytes, N, N, THREE.RGBAFormat);
  tex.name = 'HUSH / weathering';
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Shared by the room, sky and world materials. The whole game has one renderer.
export const surfaceUniforms = { uPrint: { value: surfacePrint() }, uDetail: { value: 1 } };

export const SURFACE_GLSL = /* glsl */ `
uniform sampler2D uPrint;
uniform float uDetail;
varying vec3 vLocal;

// Box projection in model space. Merged chunks already have world coordinates,
// but a door opens and a carried part moves: the grain has to move with it.
vec2 planeUV(vec3 p) {
  vec3 n = abs(cross(dFdx(p), dFdy(p)));
  return n.y > max(n.x, n.z) ? p.xz : (n.x > n.z ? p.zy : p.xy);
}
float finishGloss(int k) {
  if (k == 23 || k == 26 || k == 45 || k == 39) return 1.;
  if (k == 5 || k == 22 || k == 36 || k == 37 || k == 52 || k == 53) return .58;
  if (k == 24 || k == 25 || k == 30 || k == 31 || k == 46) return .18;
  return 0.;
}
vec3 weather(vec3 albedo, vec2 uv, int k, float detail, float gloss) {
  // Compute gradients before branching on the surface. Explicit gradients keep
  // mip selection stable along material boundaries on ANGLE.
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  if (detail < .001 || k == 10 || k == 9) return albedo;
  vec4 a = textureGrad(uPrint, uv * .44, dx * .44, dy * .44);
  vec4 b = textureGrad(uPrint, uv * 1.65, dx * 1.65, dy * 1.65);
  float grit = b.b - .5;
  vec3 c = albedo;
  if (k == 0 || (k >= 54 && k <= 56)) {
    float moss = smoothstep(.34, .68, a.r * .4 + b.r * .2 + textureGrad(uPrint, uv*.081, dx*.081, dy*.081).r*.4);
    vec3 soil = mix(vec3(.91,.72,.69), vec3(.80,.98,.79), moss);
    c *= soil * (.58 + .53*a.r + .22*b.r + .45*grit - .09*b.g);
    c += vec3(.22,.15,.074) * (b.a + a.a*.5);
  } else if (k == 1 || k == 57) {
    vec2 scale = vec2(2.2,.26);
    vec4 bark = textureGrad(uPrint, uv*scale, dx*scale, dy*scale);
    c *= .59 + .76*bark.r - .32*bark.g + .29*grit + .15*a.r;
    if (k == 57) {
      vec2 s = vec2(.58,4.);
      float knot = textureGrad(uPrint, uv*s, dx*s, dy*s).r;
      c = mix(vec3(.74,.72,.63)*(.85+.28*grit+.18*a.r), c*.28, smoothstep(.61,.71,knot + .08*a.g));
    }
  } else if (k == 2) {
    c *= vec3(.75,.92,.89)*(.50 + .66*a.r + .24*b.r + .33*grit + .21*b.a);
  } else if (k == 3 || k == 19 || k == 20 || k == 21) {
    c *= .76 + .42*a.r + .36*grit - .12*a.g - .08*b.g;
    if (k == 3) c = mix(c, c*vec3(.62,.85,.39), smoothstep(.53,.71,a.r+.12*grit));
  } else if (k == 4 || k == 40) {
    vec2 s = vec2(.19,2.4);
    vec4 grain = textureGrad(uPrint, uv*s + .021*a.r, dx*s, dy*s);
    c *= .54 + .87*grain.r - .22*grain.g + .25*grit + .1*a.r;
  } else if (gloss > 0.) {
    c *= .94 + .12*a.r + .115*grit + .07*b.a;
    if (k == 5 || k == 31 || k == 30 || k == 36 || k == 46) {
      float chips = smoothstep(.70,.80,b.r + grit*.3 + b.a*.12);
      c = mix(c, vec3(.21,.105,.054), chips*.87);
    }
  } else if (k == 35 || k == 38) {
    c *= .82 + .28*a.r + .22*grit;
  }
  return mix(albedo, max(c,vec3(0.)), detail);
}
`;
