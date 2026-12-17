import { effectiveGraphics } from './graphicsSettings.js';
// Lightweight post pipeline: HDR scene -> bloom (1/4 res) -> composite with film grain,
// chromatic aberration, shockwave, glitch, ash grade (only red survives), tunnel vignette,
// fear flicker and tape-roll interference.
import * as THREE from 'three';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { shared, SHADOW_LOOKUP, GLOW_SLOTS } from './sonar.js';

// Reuse Three's tested edge search inside the existing composite, before grain and scanlines.
// No extra full-size framebuffer, and no multisampled half-float resolve.
const FXAA = FXAAShader.fragmentShader
  .slice(FXAAShader.fragmentShader.indexOf('#define EDGE_STEP_COUNT'), FXAAShader.fragmentShader.indexOf('vec4 ApplyFXAA('))
  // The scene has no mip chain. Explicit LOD also avoids divergent gradients
  // in the two early-out loops on D3D11.
  .replace('texture( tex2D, uv )', 'textureLod( tex2D, uv, 0. )') + /* glsl */ `
// One return path for ANGLE's HLSL compiler. Flat pixels still skip the
// edge search, but both paths finish with a sample at a defined coordinate.
vec4 ApplyFXAA(sampler2D image, vec2 texel, vec2 uv) {
  LuminanceData l = SampleLuminanceNeighborhood(image, texel, uv);
  vec2 offset = vec2(0.);
  if (!ShouldSkipPixel(l)) {
    EdgeData e = DetermineEdge(texel, l);
    float edge = DetermineEdgeBlendFactor(image, texel, l, e, uv);
    float stepSize = e.pixelStep * max(edge, DeterminePixelBlendFactor(l));
    offset = e.isHorizontal ? vec2(0., stepSize) : vec2(stepSize, 0.);
  }
  return Sample(image, uv + offset);
}`;


const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  c += texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  c += texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  float k = max(l - uThreshold, 0.0) / max(l, 1e-4);
  gl_FragColor = vec4(c * k, 1.0);
}
`;

const BLUR_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * 0.227027;
  c += texture2D(tSrc, vUv + uDir * 1.384615).rgb * 0.316216;
  c += texture2D(tSrc, vUv - uDir * 1.384615).rgb * 0.316216;
  c += texture2D(tSrc, vUv + uDir * 3.230769).rgb * 0.070270;
  c += texture2D(tSrc, vUv - uDir * 3.230769).rgb * 0.070270;
  gl_FragColor = vec4(c, 1.0);
}
`;

// (4.0) light through the morning fog. For every pixel (at half size) the view ray is walked out through the
// fog to whatever the pixel shows, asking the sun's shadow map at each step "is the sun here?" — the lit steps
// scatter light toward you (more when you look toward the sun: Henyey–Greenstein), the shadowed ones take
// the sun's share out of the fog the world shader already put there. Out come the shafts between the trunks
// and the dark wedges of their shadows hanging in the milk. r: the light, g: the shade.
const RAYS_FRAG = /* glsl */ `
${SHADOW_LOOKUP}
uniform bool uLocal;
uniform vec4 uSource[2]; // centre and radius
uniform vec4 uScatter[2]; // radiance and shadow row
uniform vec4 uCone[2];
uniform sampler2D tDepth;
uniform sampler2D uSunMap;
uniform mat4 uSunMat;
uniform vec4 uSunK;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform float uDensity;
uniform float uMaxD;
uniform float uTime;
varying vec2 vUv;
float hashR(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float sunAt(vec3 p) {
  vec3 q = (uSunMat * vec4(p, 1.0)).xyz;
  if (q.x <= 0.0 || q.y <= 0.0 || q.x >= 1.0 || q.y >= 1.0 || q.z >= 1.0) return 1.0;
  vec4 t = texture2D(uSunMap, q.xy);
  return step(q.z - uSunK.w * 2.0, t.r + t.g / 255.0);
}
// Integrate only the segment inside a light's sphere in front of the first
// opaque surface. A second depth test from the lamp cuts the shafts at walls.
vec3 fogLight(vec3 dir,float stop,float jitter,vec4 bulb,vec4 tint,vec4 cone) {
  if (bulb.w<=0.) return vec3(0.);
  vec3 o = uCamPos-bulb.xyz;
  float b = dot(o,dir), disc = b*b-dot(o,o)+bulb.w*bulb.w;
  if (disc <= 0.) return vec3(0.);
  float span=sqrt(disc), lo=max(0.,-b-span), hi=min(stop,-b+span);
  if (hi<=lo) return vec3(0.);
  float delta = (hi-lo)/12., total=0.;
  for (int i=0;i<12;i++) {
    float t = lo+(float(i)+jitter)*delta;
    vec3 v = o + dir*t;
    float d = max(.001,length(v));
    float beam = cone.w>0. ? smoothstep(cone.w,mix(cone.w,1.,.48),dot(cone.xyz,v)/d) : 1.;
    float k = max(0.,1.-d/bulb.w);
    float visibility = shTap(v,tint.w,bulb.w,d-.04);
    // Layers drift through the light volume. Keep the shadow test on every tap.
    vec3 fogP = bulb.xyz+v;
    float density = 1.+.29*sin(1.35*fogP.x+.43*fogP.z+uTime*.42)*cos(fogP.y*2.-uTime*.22);
    total += density * visibility * k*k * beam * smoothstep(.16,1.12,t) / (1. + d*d*.32);
  }
  return tint.rgb * (total*delta);
}
void main() {
  float z = texture2D(tDepth, vUv).r;
  vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  vp.xyz /= vp.w;
  float dist = z >= 0.99999 ? 1e4 : length(vp.xyz);
  vec3 dir = normalize((uCamWorld * vec4(vp.xyz, 0.0)).xyz);
  if (uLocal) {
    float j = hashR(gl_FragCoord.xy);
    vec3 shafts = fogLight(dir,dist,j,uSource[0],uScatter[0],uCone[0])
                + fogLight(dir,dist,1.-j,uSource[1],uScatter[1],uCone[1]);
    gl_FragColor=vec4(shafts,1.);
    return;
  }
  float far = min(dist, uMaxD);
  const int N = 22;
  float dt = far / float(N);
  float jit = hashR(gl_FragCoord.xy + fract(uTime * 7.31) * 113.0);
  float lit = 0.0, shade = 0.0;
  for (int i = 0; i < N; i++) {
    float t = (float(i) + jit) * dt;
    float w = exp(-uDensity * t);
    float s = sunAt(uCamPos + dir * t);
    lit += s * w;
    shade += (1.0 - s) * w;
  }
  float k = uDensity * dt;
  float mu = dot(dir, uSunDir), g = 0.5;
  float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
  // Constrain the forward peak near the solar disc. The old 6x phase boost
  // blew out even the foreground and double-counted the world haze.
  gl_FragColor = vec4(lit * k * hg * .21, shade * k * .28, 0.0, 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform vec2 uRes;
uniform float uTime;
uniform float uAberr;
uniform float uGrain;
uniform float uDanger;
uniform float uRed;
uniform float uWhite;
uniform float uGlitch;
uniform float uPsych;
uniform float uShockR;
uniform float uShockAmp;
uniform float uBloom;
uniform float uFade;
uniform float uWarm;
uniform float uFlicker;
uniform float uAsh;
uniform bool uAA;
uniform float uUserExposure;
uniform float uUserBloom;
uniform float uUserGrain;
uniform float uUserAberr;
uniform float uUserVignette;
uniform float uUserScanlines;
uniform float uUserFlicker;
uniform sampler2D tRays;
uniform float uRays;
uniform vec3 uRayC;
uniform vec3 uRayFog;
uniform sampler2D tDepth;
uniform vec4 uContact; // near, far, inverse focal length in pixels, strength
varying vec2 vUv;
${FXAA}
// Opposite samples cancel on a sloped plane. Ignore gaps past the radius
// (e.g. sky behind a pine) instead of outlining silhouettes.
float eyeZ(vec2 uv) {
  float z = textureLod(tDepth,uv,0.).r;
  return uContact.x*uContact.y / mix(uContact.y,uContact.x,z);
}
uniform vec2 uLens;
uniform vec3 uUp;
// Project a ray above the puddle into the already lit scene. Stop at
// discontinuities and fade at the border, leaving the sky lobe intact.
vec3 poolReflection(vec2 st, vec3 base, float coat) {
  float z = eyeZ(st);
  vec3 p = vec3((2.*st-1.)/uLens,-1.)*z;
  vec3 up = uUp;
  // Recover the ripple slope from the displaced liquid surface. Ignore
  // silhouettes and depth discontinuities at a boot or the edge of a bank.
  if (coat > 1.) {
    coat -= 1.;
    vec2 dx=st+vec2(2./uRes.x,0.), dy=st+vec2(0.,2./uRes.y);
    vec3 a=vec3((2.*dx-1.)/uLens,-1.)*eyeZ(dx)-p;
    vec3 b=vec3((2.*dy-1.)/uLens,-1.)*eyeZ(dy)-p;
    vec3 n=cross(a,b);
    n/=max(1e-10,length(n));
    float ok=smoothstep(.78,.97,dot(n,up));
    up=normalize(mix(up,n,ok*.87));
  }
  vec3 ray = reflect(normalize(p),up);
  float t = .095;
  for (int i=0;i<17;i++) {
    vec3 q = p+ray*t;
    if (q.z>-.06) break;
    vec2 uv = .5-.5*q.xy*uLens/q.z;
    vec2 rim = min(uv,1.-uv);
    float border = min(rim.x,rim.y);
    if (border<=0.) break;
    float d = -q.z-eyeZ(uv);
    if (d>=.0) {
      float valid = (1.-smoothstep(.11,.25+t*.32,d))*smoothstep(.0,.075,border);
      float lo=t/1.39, hi=t;
      for (int j=0;j<3;j++) {
        float mid = (lo+hi)*.5;
        vec3 m = p+ray*mid;
        vec2 sampleUV = .5-.5*m.xy*uLens/m.z;
        if (-m.z>eyeZ(sampleUV)) { hi=mid; uv=sampleUV; }
        else lo=mid;
      }
      vec3 scene = textureLod(tScene,uv,0.).rgb;
      return mix(base,scene*vec3(.73,.84,.94),valid*coat*smoothstep(.09,.39,t));
    }
    t *= 1.39;
  }
  return base;
}
float horizon(vec2 uv, vec2 off, float z, float r) {
  vec2 d = z - vec2(eyeZ(uv+off),eyeZ(uv-off));
  vec2 slope = d * inversesqrt(d*d + vec2(r*r));
  float ridge = max(0.,slope.x+slope.y-.075);
  vec2 att = 1.-smoothstep(vec2(.08),vec2(.66),abs(d));
  return min(1.,ridge) * max(att.x*step(.0,d.x),att.y*step(.0,d.y));
}
float contact(vec2 uv) {
  float z = eyeZ(uv);
  if (z > 36.) return 1.;
  float size = max(.0001,z*uContact.z);
  float px = clamp(.13 / size,2.,14.);
  float r = px*size;
  vec2 o = px / uRes;
  float shade = horizon(uv,o*vec2(.37,.08),z,r*.38)
    + horizon(uv,o*vec2(-.15,.49),z,r*.51)
    + horizon(uv,o*vec2(.64,.74),z,r)
    + horizon(uv,o*vec2(-.92,.8),z,r*1.22)
    + horizon(uv,o*vec2(1.75,-.21),z,r*1.76)
    + horizon(uv,o*vec2(.42,2.1),z,r*2.14);
  return 1. - min(.57,.154*shade) * (1.-smoothstep(14.,36.,z))*uContact.w;
}
vec4 sceneSample(vec2 uv) {
  return uAA ? ApplyFXAA(tScene, 1.0 / uRes, uv) : texture2D(tScene, uv);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 uv = vUv;
  float aspect = uRes.x / uRes.y;
  // something close: the image starts to roll like a dying tape
  if (uDanger > 0.25) {
    float k = (uDanger - 0.25) * 1.33;
    float band = fract(uTime * 0.23);
    float yb = uv.y - band;
    float roll = exp(-yb * yb * 700.0);
    uv.x += roll * k * 0.01 * sin(uv.y * 380.0 + uTime * 40.0);
    uv.x += (hash12(vec2(floor(uv.y * 160.0), floor(uTime * 30.0))) - 0.5) * 0.0025 * k;
  }
  if (uGlitch > 0.001) {
    float line = floor(uv.y * 48.0);
    float g = hash12(vec2(line, floor(uTime * 24.0)));
    if (g < uGlitch * 0.55) uv.x += (hash12(vec2(line * 1.7, floor(uTime * 31.0))) - 0.5) * 0.09 * uGlitch;
    float block = step(1.0 - uGlitch * 0.08, hash12(floor(uv * vec2(12.0, 7.0)) + floor(uTime * 15.0)));
    uv += block * 0.02 * vec2(1.0, 0.0);
  }
  if (uPsych > 0.001) {
    // it has hold of you: the world leans in and breathes wrong (2.1s)
    vec2 pc = uv - 0.5;
    float br = sin(uTime * 6.3) * 0.5 + sin(uTime * 10.7) * 0.5;
    uv = 0.5 + pc * (1.0 - uPsych * 0.055 + uPsych * 0.035 * br);
    uv.x += uPsych * 0.004 * sin(uv.y * 44.0 + uTime * 8.0);
    uv.y += uPsych * 0.003 * sin(uv.x * 38.0 - uTime * 6.4);
  }
  vec2 c = uv - 0.5;
  c.x *= aspect;
  float dist = length(c);
  if (uShockAmp > 0.001) {
    float w = dist - uShockR;
    float ring = exp(-w * w * 260.0) * uShockAmp;
    vec2 dir = c / max(dist, 1e-4);
    uv -= dir * ring * 0.035 * vec2(1.0 / aspect, 1.0);
  }
  vec2 rd = uv - 0.5;
  float ab = uAberr * uUserAberr * (0.25 + dot(rd, rd) * 2.5) * 0.022;
  vec3 col;
  vec4 s0 = sceneSample(uv);
  col.r = ab < 0.00001 ? s0.r : sceneSample(uv + rd * ab).r;
  col.g = s0.g;
  col.b = ab < 0.00001 ? s0.b : sceneSample(uv - rd * ab).b;
  float ashK = clamp(s0.a, 0.0, 1.0); // the scene marks what a lamp lights in its own colours (alpha → 0)
  if (s0.a < -.012 && uLens.x>0.) col = poolReflection(uv,col,-s0.a);
  if (uContact.w > .001) col *= contact(uv);
  vec3 bl = texture2D(tBloom, uv).rgb;
  col += bl * uBloom * uUserBloom;
  if (uRays < 0.) {
    vec2 shift = 1. / uRes;
    col += .25*(texture2D(tRays,uv+shift).rgb + texture2D(tRays,uv-shift).rgb
       + texture2D(tRays,uv+vec2(-shift.x,shift.y)).rgb + texture2D(tRays,uv+vec2(shift.x,-shift.y)).rgb);
  } else if (uRays > 0.001) {
    // (4.0) the shafts (half size, so four taps smooth the march's dither away)
    vec2 tx = 1.0 / uRes;
    vec2 rr = (texture2D(tRays, uv + tx * vec2(-1.2, -0.6)).rg + texture2D(tRays, uv + tx * vec2(1.2, 0.6)).rg
      + texture2D(tRays, uv + tx * vec2(-0.6, 1.2)).rg + texture2D(tRays, uv + tx * vec2(0.6, -1.2)).rg) * 0.25;
    col = max(col + (uRayC * rr.r - uRayFog * rr.g) * uRays, 0.0);
  }

  // tone: filmic shoulder, crushed toe — shadows fall into true black
  // (in daylight the toe and the tunnel let go: the world is open)
  col = 1.0 - exp(-col * uUserExposure * (1.4 + 0.35 * uWarm));
  col = max(col - 0.01, 0.0) * 1.01;
  col = pow(col, vec3(1.15 - 0.17 * uWarm));
  // the forest is ash; only blood (and amber) keeps its colour
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  float redness = clamp((col.r - col.b) * 2.2 - 0.08, 0.0, 1.0);
  vec3 ash = vec3(lum) * mix(vec3(.82,.95,1.08),vec3(.5,1.06,1.27),smoothstep(.01,.38,col.b-col.r));
  col = mix(col, mix(ash, col, redness), uAsh * ashK);
  col = mix(col, col * vec3(1.06, 0.98, 0.9), uWarm);

  // tunnel vision: the dark closes in when something is near
  float vig = 1. - smoothstep(.1, 1.02 - uDanger * .32, dist);
  col *= mix(1.0, vig, uUserVignette * 0.92 * (1.0 - 0.72 * uWarm));
  float beat = 0.6 + 0.4 * sin(uTime * 6.0);
  col += vec3(0.3, 0.0, 0.01) * uDanger * (1.0 - vig) * beat;

  if (uPsych > 0.001) {
    float pl = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(pl) * vec3(0.85, 0.95, 1.12), uPsych * 0.6); // the colour leaves first
    float pulse = 0.5 + 0.5 * sin(uTime * 9.0);
    col *= 1.0 - uPsych * (0.28 + 0.3 * pulse) * smoothstep(0.25, 0.95, dist); // the edges close in, breathing with it
    float slice = step(0.986 - uPsych * 0.05, hash12(vec2(floor(uv.y * 22.0), floor(uTime * 13.0))));
    col = mix(col, 1.0 - col, slice * uPsych * 0.7); // now and then a band of the world is inverted, for a blink
  }

  col = mix(col, vec3(0.62, 0.015, 0.01), clamp(uRed, 0.0, 1.0) * 0.5);
  col += vec3(uWhite);

  // grain: the darkness is never empty
  float n = hash12(gl_FragCoord.xy + fract(uTime * 7.13) * 917.0);
  col += (n - 0.5) * uGrain * uUserGrain * (0.75 + 0.5 * (1.0 - clamp(lum * 3.0, 0.0, 1.0))) * (1. - .58*uWarm);
  col *= mix(1.0, 0.975 + 0.025 * sin(gl_FragCoord.y * 3.14159 + uTime * 2.0), uUserScanlines*(1.-.75*uWarm));
  // slow film breathing + fear flicker
  col *= mix(1.0, 0.975 + 0.025 * sin(uTime * 1.7 + sin(uTime * 0.37) * 3.0), uUserFlicker) * (1.0 - uFlicker * uUserFlicker);
  col *= uFade;
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

export class Post {
  constructor(renderer) {
    this.renderer = renderer;
    const opts = { type: THREE.HalfFloatType, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.rtScene = new THREE.WebGLRenderTarget(4, 4, opts);
    const bo = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.rtA = new THREE.WebGLRenderTarget(4, 4, bo);
    this.rtB = new THREE.WebGLRenderTarget(4, 4, bo);

    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.quad = new THREE.Mesh(geo);
    this.quad.frustumCulled = false;
    this.fsScene = new THREE.Scene();
    this.fsScene.add(this.quad);

    this.bright = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0.5 } },
      vertexShader: FS_VERT, fragmentShader: BRIGHT_FRAG, depthTest: false, depthWrite: false,
    });
    this.blur = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
      vertexShader: FS_VERT, fragmentShader: BLUR_FRAG, depthTest: false, depthWrite: false,
    });
    this.comp = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.rtScene.texture },
        tBloom: { value: this.rtA.texture },
        uRes: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uAberr: { value: 0.15 },
        uGrain: { value: 0.05 },
        uDanger: { value: 0 },
        uRed: { value: 0 },
        uWhite: { value: 0 },
        uGlitch: { value: 0 },
        uPsych: { value: 0 },
        uShockR: { value: 0 },
        uShockAmp: { value: 0 },
        uBloom: { value: 0.8 },
        uFade: { value: 1 },
        uWarm: { value: 0 },
        uFlicker: { value: 0 },
        uAsh: { value: 0.62 },
        uAA: { value: true },
        uUserExposure: { value: 1 }, uUserBloom: { value: 1 }, uUserGrain: { value: 1 },
        uUserAberr: { value: 1 }, uUserVignette: { value: 1 }, uUserScanlines: { value: 1 }, uUserFlicker: { value: 1 },
        tRays: { value: null }, uRays: { value: 0 },
        uRayC: { value: new THREE.Color(1.0, 0.86, 0.66) }, uRayFog: { value: new THREE.Color(0.3, 0.31, 0.33) },
      },
      vertexShader: FS_VERT, fragmentShader: COMPOSITE_FRAG, depthTest: false, depthWrite: false,
    });
    // (4.0) the morning's light shafts: the scene's depth (to know how far each ray goes) and a half-size target
    this.rtScene.depthTexture = new THREE.DepthTexture(4, 4);
    this.comp.uniforms.tDepth = { value: this.rtScene.depthTexture };
    this.comp.uniforms.uLens = { value: new THREE.Vector2() };
    this.comp.uniforms.uUp = { value: new THREE.Vector3() };
    this.comp.uniforms.uContact = { value: new THREE.Vector4() };
    this.rtRays = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const pair = () => ({ value: [new THREE.Vector4(),new THREE.Vector4()] });
    this.rays = new THREE.ShaderMaterial({
      uniforms: {
        uShadowMap: shared.uShadowMap, uLocal: { value: false },
        uSource: pair(), uScatter: pair(), uCone: pair(),
        tDepth: { value: this.rtScene.depthTexture },
        uSunMap: shared.uSunMap, uSunMat: shared.uSunMat, uSunK: shared.uSunK,
        uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() }, uSunDir: shared.uSun,
        uDensity: { value: 0.04 }, uMaxD: { value: 70 }, uTime: { value: 0 },
      },
      vertexShader: FS_VERT, fragmentShader: RAYS_FRAG, depthTest: false, depthWrite: false,
    });
    this.raysOn = true;
    this.comp.uniforms.tRays.value = this.rtRays.texture;
    this.u = this.comp.uniforms;
    this.w = 1;
    this.h = 1;
  }

  // Never enable half-float MSAA again through a caller or a quality switch. Keeping the target
  // single-sampled is the fix; FXAA is a shader setting, not a new allocation.
  setSamples() { this.rtScene.samples = 0; }
  setAntialias(on) { this.u.uAA.value = !!on; }
  dropSamples() { this.setSamples(); }

  setGraphics(raw) {
    const g = effectiveGraphics(raw);
    for (const [key, value] of Object.entries({ Exposure: g.exposure, Bloom: g.bloom, Grain: g.grain,
      Aberr: g.aberration, Vignette: g.vignette, Scanlines: +g.scanlines, Flicker: +g.flicker })) {
      this.u['uUser' + key].value = value;
    }
  }

  setSize(cssW, cssH, scale) {
    const w = Math.max(2, Math.round(cssW * scale));
    const h = Math.max(2, Math.round(cssH * scale));
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.rtScene.setSize(w, h);
    const bw = Math.max(2, w >> 2), bh = Math.max(2, h >> 2);
    this.rtA.setSize(bw, bh);
    this.rtB.setSize(bw, bh);
    this.rtRays.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
    this.u.uRes.value.set(w, h);
    this.bloomW = bw;
    this.bloomH = bh;
  }

  setRays(on) { this.raysOn = !!on; }

  // (4.0) how strong the shafts are this frame: the morning's milk (uFog · uMorning) is where they live; the clear
  // victory dawn has a faint haze of them. At night the same buffer can carry local light.
  _raysStrength() {
    if (!this.raysOn || shared.uSunK.value.x <= 0) return 0;
    const dawn = shared.uDawn.value, milk = shared.uFog.value * shared.uMorning.value;
    return dawn * (0.35 + 0.65 * milk);
  }

  _pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.fsScene, this.cam);
  }

  // At most one close light and one work lamp. The garage uses its own lights,
  // and a plain echo can never leave a pool of lit air behind.
  _nightLights(pos) {
    const u = this.rays.uniforms;
    let active = false;
    for (let kind=0;kind<2;kind++) {
      const lights = kind ? shared.uLamp.value : shared.uGlow.value;
      const shadows = kind ? shared.uShL.value : shared.uShG.value;
      const source = u.uSource.value[kind], cone = u.uCone.value[kind];
      source.w = 0;
      let score = 0;
      for (let i=0;i<lights.length;i++) {
        const L = lights[i], S = shadows[i];
        if (L.w <= .01 || S.w <= 0) continue;
        const d = Math.hypot(pos.x-S.x,pos.y-S.y,pos.z-S.z);
        const fade = 1-THREE.MathUtils.smoothstep(d,S.w+6,S.w+22);
        const value = L.w*fade/(1+d*d*.04);
        if (value <= score) continue;
        score = value;
        source.copy(S);
        if (kind) cone.set(0,0,0,0);
        else cone.copy(shared.uGlowD.value[i]);
        const c = shared.uGlowC.value[i];
        const k = L.w*fade*(kind ? .064 : cone.w > 0 ? .032 : .018);
        u.uScatter.value[kind].set(kind ? k : k*c.x, kind ? .69*k : k*c.y, kind ? .35*k : k*c.z, kind ? GLOW_SLOTS+i : i);
        active = true;
      }
    }
    return active;
  }

  render(scene, camera, nightAir = false) {
    const r = this.renderer;
    r.setRenderTarget(this.rtScene);
    r.clear();
    r.render(scene, camera);

    const rays = this._raysStrength();
    // Reuse the depth attachment (no extra render target or pass). Skip this
    // on low, with shadows off, and in the ink-black sonar view.
    const contact = this.raysOn && camera.isPerspectiveCamera ? Math.min(1,this.u.uWarm.value*3) : 0;
    this.u.uLens.value.set(0,0);
    this.u.uContact.value.w = 0;
    if (this.raysOn && camera.isPerspectiveCamera) {
      const m = camera.projectionMatrix.elements;
      this.u.uContact.value.set(camera.near,camera.far,2/(this.h*m[5]),contact);
      this.u.uLens.value.set(m[0],m[5]);
      this.u.uUp.value.set(0,1,0).transformDirection(camera.matrixWorldInverse);
    }
    const local = nightAir && this.raysOn && shared.uDawn.value <= .001 && this._nightLights(camera.position);
    this.u.uRays.value = local ? -1 : rays;
    if (local || rays > 0.001) {
      const R = this.rays.uniforms, milk = shared.uFog.value * shared.uMorning.value;
      R.uLocal.value = local;
      R.uInvProj.value.copy(camera.projectionMatrixInverse);
      R.uCamWorld.value.copy(camera.matrixWorld);
      R.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
      // Same extinction range as the forest shader.
      R.uDensity.value = .011 + .017 * milk;
      R.uTime.value = this.u.uTime.value;
      this._pass(this.rays, this.rtRays);
    }

    if (this.u.uBloom.value * this.u.uUserBloom.value > 0) {
      this.bright.uniforms.tSrc.value = this.rtScene.texture;
      this.bright.uniforms.uTexel.value.set(1 / this.w, 1 / this.h);
      this._pass(this.bright, this.rtA);
      for (let i = 0; i < 2; i++) {
        const s = i === 0 ? 1 : 2;
        this.blur.uniforms.tSrc.value = this.rtA.texture;
        this.blur.uniforms.uDir.value.set(s / this.bloomW, 0);
        this._pass(this.blur, this.rtB);
        this.blur.uniforms.tSrc.value = this.rtB.texture;
        this.blur.uniforms.uDir.value.set(0, s / this.bloomH);
        this._pass(this.blur, this.rtA);
      }
    }
    this._pass(this.comp, null);
  }

  // (3.0z) the reel's eye: the finished picture drawn once more, small, into a target of its own (8-bit RGBA) that
  // main.js reads back with a fence instead of copying the full-size canvas. One fullscreen pass at ~640×360.
  // (4.0: `slot` — the camera's frame has a target of its own, so a reel grab still being read is never resized)
  capture(w, h, slot = 'rtGrab') {
    if (!this[slot]) this[slot] = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    else if (this[slot].width !== w || this[slot].height !== h) this[slot].setSize(w, h);
    this._pass(this.comp, this[slot]);
    this.renderer.setRenderTarget(null);
    return this[slot];
  }
}
