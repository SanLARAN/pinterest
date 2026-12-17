// The only network event is a confirmed form change. Borrow the old pose before
// its ghost is released, land on this map, then adhere to the moving new skeleton.
import * as T from 'three';
import { mulberry32, smoothstep } from '../core/rng.js';
import { FORMS, HUNT } from './hunt.js';
import { floorAt } from './huntSupplies.js';
import { buildRig } from './monsters.js';

// Stratified area sampling on the actual unindexed MeshBuilder triangles.
// Remember local surface coordinates, so a moving jaw or finger carries its
// particles with it right up to the frame that the live mesh takes over.
function bindSurface(model, count, random) {
  const parts = [];
  if (model.parts) {
    for (const {node, arr} of model.parts) parts.push({node, pos: arr.pos});
  } else {
    model.root.traverse(node => {
      if (node.isMesh) parts.push({node, pos: node.geometry.attributes.position.array});
    });
  }
  let area = 0;
  for (const part of parts) {
    const p = part.pos, cdf = part.cdf = new Float64Array(p.length / 9);
    for (let j = 0; j < p.length; j += 9) {
      const ax = p[j+3] - p[j], ay = p[j+4] - p[j+1], az = p[j+5] - p[j+2];
      const bx = p[j+6] - p[j], by = p[j+7] - p[j+1], bz = p[j+8] - p[j+2];
      area += Math.hypot(ay*bz-az*by, az*bx-ax*bz, ax*by-ay*bx);
      cdf[j / 9] = area;
    }
  }
  if (!area) return null;
  const local = new Float32Array(count * 3);
  const groups = [];
  let i = 0;
  for (const {pos, cdf, node} of parts) {
    const start = i;
    for (let j = 0; j < cdf.length; j++) {
      const end = Math.round(count * cdf[j] / area);
      while (i < end) {
        const u = Math.sqrt(random()), v = random() * u;
        for (let k = 0; k < 3; k++) {
          const n = j * 9 + k;
          local[i*3+k] = (1-u)*pos[n] + (u-v)*pos[n+3] + v*pos[n+6];
        }
        i++;
      }
    }
    if (i > start) groups.push({node, start: start*3, end: i*3});
  }
  return attr => {
    model.root.updateMatrixWorld(true);
    const out = attr.array;
    for (const {node, start, end} of groups) {
      const e = node.matrixWorld.elements;
      for (let j = start; j < end; j += 3) {
        const x = local[j], y = local[j+1], z = local[j+2];
        out[j]   = x*e[0] + y*e[4] + z*e[8]  + e[12];
        out[j+1] = x*e[1] + y*e[5] + z*e[9]  + e[13];
        out[j+2] = x*e[2] + y*e[6] + z*e[10] + e[14];
      }
    }
    attr.needsUpdate = true;
  };
}

const VERT = /* glsl */ `
attribute vec3 landing;
attribute vec3 destination;
attribute vec4 scatter;
uniform float age;
uniform float viewportH;
uniform float own;
varying vec4 vFlake;
varying vec3 vEmber;
void main(){
  float t = age;
  // Large fragments fall before the fine dust. Acceleration matches the
  // player's gravity except for a short upward kick as the ribs split.
  float releaseAt = scatter.x * .139;
  float drop = max(position.y - landing.y, .0);
  float flight = min(.658, sqrt(drop * .125 + .038) + .062 * scatter.z);
  float fall = clamp((t-releaseAt)/flight, 0., 1.);
  float impact = t - releaseAt - flight;
  float bounce = clamp(impact / (.088+.117*scatter.y), 0., 1.);
  vec3 p = mix(position, landing, fall);
  p.y = mix(position.y, landing.y, fall*fall) + fall*(1.-fall)*(.18 + .78*scatter.w);
  p.y += bounce*(1.-bounce) * (.034 + .19*scatter.z);
  vec2 radial = vec2(cos(scatter.z*6.283), sin(scatter.z*6.283));
  p.xz += radial * (fall * (1.-fall)) * (.34+.64*scatter.y);

  // The pile goes quiet before the second pulse draws it up in a spiral.
  float riseAt = .876 + .195*scatter.z;
  float lift = smoothstep(riseAt, 1.46+.18*scatter.x, t);
  float whirl = lift * (1.-lift);
  float a = scatter.w*6.283 + lift*4.8;
  p = mix(p, destination, lift);
  p.y += whirl * (.7 + .7*scatter.y);
  p.xz += vec2(cos(a),sin(a)) * whirl * (.53+scatter.y);
  float flare = exp(-abs(impact)*24.) + exp(-abs(t-riseAt)*21.);
  float loosen = fall * (1.-lift);
  vec4 mv = viewMatrix * vec4(p,1.);
  gl_Position = projectionMatrix * mv;
  float size = mix(.088, mix(.016,.09,loosen), own);
  float scale = .5 * viewportH * projectionMatrix[1][1] / max(.17, -mv.z);
  gl_PointSize = clamp(size * (.36+scatter.y*scatter.y) * scale, 2.45, 54.);
  float spin = scatter.w*6.283 + (fall+lift)*(.5+scatter.z*6.);
  vFlake = vec4(cos(spin),sin(spin),scatter.y,scatter.x);
  float hot = smoothstep(.55,1.,scatter.w);
  vec3 ash = mix(vec3(.045,.018,.018),vec3(.39,.256,.192),scatter.z*scatter.z);
  vec3 fire = mix(vec3(1.,.049,.011),vec3(1.,.35,.094),scatter.y*scatter.y);
  float spark = .78 + .22*sin(scatter.x*32.+t*19.);
  vEmber = (ash + fire * (hot*(.95+flare*1.35)*spark + .18*flare)) * exp(-max(.0,-mv.z)*.04);
}
`;
const FRAG = /* glsl */ `
varying vec4 vFlake;
varying vec3 vEmber;
void main(){
  vec2 q = gl_PointCoord-.5;
  vec2 local = mat2(vFlake.x,vFlake.y,-vFlake.y,vFlake.x) * q;
  float flake = abs(local.x)*(.68+.56*vFlake.w) + abs(local.y)*(1.12+vFlake.z);
  float grain = 1.-smoothstep(.187,.351,flake);
  float halo = max(0.,1.-4.*dot(q,q));
  gl_FragColor = vec4(vEmber*(grain+.128*halo*halo),.85*grain);
}
`;

function scatterCloud(g, a, oldModel, own, count) {
  const random = mulberry32((g.baseSeed|0) ^ (a.form+1)*0x101d);
  const start = bindSurface(oldModel, count, random);
  if (!start) return null;
  const geo = new T.BufferGeometry();
  const attr = (name, n) => {
    const data = new T.BufferAttribute(new Float32Array(count*n), n);
    geo.setAttribute(name, data);
    return data;
  };
  const origin = attr('position', 3), target = attr('destination', 3);
  const landing = attr('landing', 3), scatter = attr('scatter', 4);
  start(origin);
  target.setUsage(T.DynamicDrawUsage);
  target.array.set(origin.array);

  // In first person drop the ash beyond the toes, where the dipping camera
  // can still see the ground. Never bake a second (flat) version of the floor.
  const forward = own ? 2.03 : 0;
  const cx = a.x - Math.sin(a.yaw)*forward, cz = a.z - Math.cos(a.yaw)*forward;
  for (let i = 0; i < count; i++) {
    const angle = random()*Math.PI*2;
    const r = (.21 + 1.25*random()**1.5) * (own ? 1.14 : 1);
    const x = cx + r*Math.cos(angle), z = cz + r*Math.sin(angle);
    const h = floorAt(g.world, {x,z});
    landing.setXYZ(i, x, h+.014+random()*.039, z);
    scatter.setXYZW(i, random(), random(), random(), random());
  }
  const mat = new T.ShaderMaterial({
    uniforms: {age:{value:0}, viewportH:{value:g.post?.h || 768}, own:{value:own?1:0}},
    vertexShader: VERT, fragmentShader: FRAG, transparent:true, depthWrite:false,
    blending:T.CustomBlending, blendSrc:T.OneFactor, blendDst:T.OneMinusSrcAlphaFactor,
  });
  const points = new T.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 7;
  g.scene.add(points);

  let previous, attach;
  return {
    // The host may have begun to crumble one snapshot before this client saw it.
    start:g.time - (a.morph > 0 ? Math.max(0, HUNT.morph-a.morph) : 0),
    follow(model) {
      if (model !== previous) {
        previous = model;
        attach = bindSurface(model, count, random);
      }
      attach?.(target);
    },
    advance(t) {
      mat.uniforms.age.value = t;
      mat.uniforms.viewportH.value = g.post?.h || 768;
    },
    dispose() {
      points.removeFromParent();
      geo.dispose();
      mat.dispose();
    },
  };
}

export class HuntMorph {
  constructor(game) {
    this.g = game;
    this.active = new Map();
  }

  change(a, before, y, hands, rig) {
    const g = this.g, own = !!hands;
    const d = Math.hypot(a.x - g.player.x, a.z - g.player.z);
    const previous = this.active.get(a.id);
    previous?.stop?.();
    previous?.dispose();
    this.active.delete(a.id);
    if (!own && d > 32) return;
    if (!hands && !rig) {
      // The old pose may have just left the thirty-metre ghost pool.
      rig = buildRig(FORMS[before]);
      rig.root.position.set(a.x, y, a.z);
      rig.root.rotation.y = a.yaw + Math.PI;
    }
    const cloud = scatterCloud(g, a, hands || rig, own, own ? 2752 : d < 14 ? 4608 : 1840);
    const stop = g.audio.morph?.(a.x, y, a.z, before, a.form, own);
    if (cloud) {
      cloud.stop = stop;
      if (own) cloud.eyeStart = g.player.eyeCur ?? hands.root.position.y-y;
      cloud.advance(g.time-cloud.start);
      this.active.set(a.id, cloud);
    }
  }

  eye(a, h) {
    const cloud = this.active.get(a.id);
    if (!cloud) return h;
    const t = this.g.time - cloud.start;
    const start = cloud.eyeStart ?? h;
    return start + (.37-start)*smoothstep(.06,.68,t) + (h-.37)*smoothstep(.91,1.56,t);
  }

  pose(a, model) {
    const cloud = this.active.get(a.id);
    if (!cloud) return false;
    cloud.follow(model);
    return true;
  }

  update() {
    for (const [id,cloud] of this.active) {
      const t = this.g.time - cloud.start;
      if (t >= HUNT.morph || t < 0) {
        cloud.dispose();
        this.active.delete(id);
      } else cloud.advance(t);
    }
  }

  dispose() {
    for (const cloud of this.active.values()) {
      cloud.stop?.();
      cloud.dispose();
    }
    this.active.clear();
  }
}
