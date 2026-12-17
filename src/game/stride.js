// The rig faces +Z. All targets and bend directions are in root space, before
// yaw and scale. The simulation owns the root and decides when a step sounds.
import { Vector3, Quaternion, Euler } from 'three';
import { clamp, lerp, smoothstep } from '../core/rng.js';

const axis = new Vector3(), bend = new Vector3(), link = new Vector3();
const rest = new Vector3(), tip = new Vector3(), plane = new Euler();
const inverse = new Quaternion(), joint = new Quaternion();

// Two rigid links, with the original joint offsets as their rest directions.
// The pole chooses the side on which the knee folds. Unreachable goals use
// the nearest reachable point, keeping the knee just short of a singularity.
export function reachFoot(hip, knee, foot, x, y, z, px, py, pz, pitch = 0, yaw = 0, roll = 0, softness = .016) {
  const body = hip.parent;
  const a = knee.position.length(), b = foot.position.length();
  inverse.copy(body.quaternion).invert();
  axis.set(x,y,z).sub(body.position).applyQuaternion(inverse).sub(hip.position);
  const length = axis.length();
  if (length < 1e-6) axis.set(0,-1,0);
  else axis.multiplyScalar(1/length);
  const max = a+b-.0001;
  const soft = Math.min(softness,.06*Math.min(a,b));
  const extra = Math.max(0,length-max+soft);
  // Ease the last centimetres of extension. A hard clamp there turns a
  // nearly straight knee through a large angle in a single frame.
  const d = extra > 0 ? max-soft*soft/(soft+extra) : Math.max(length,Math.abs(a-b)+.0001);
  bend.set(px,py,pz).applyQuaternion(inverse);
  bend.addScaledVector(axis, -bend.dot(axis));
  if (bend.lengthSq() < 1e-8) {
    bend.set(1,0,0);
    if (Math.abs(axis.x) > .9) bend.set(0,0,1);
    bend.addScaledVector(axis, -bend.dot(axis));
  }
  const along = (a*a - b*b + d*d) / (2*d);
  link.copy(axis).multiplyScalar(along).addScaledVector(bend.normalize(), Math.sqrt(Math.max(0, a*a-along*along)));
  tip.copy(axis).multiplyScalar(d).sub(link);
  hip.quaternion.setFromUnitVectors(rest.copy(knee.position).normalize(), link.normalize());
  joint.copy(hip.quaternion).invert();
  knee.quaternion.setFromUnitVectors(rest.copy(foot.position).normalize(), tip.applyQuaternion(joint).normalize());
  // Counter-rotate the boot independently of the shin, including on a turn.
  joint.multiply(inverse);
  inverse.copy(knee.quaternion).invert();
  foot.quaternion.setFromEuler(plane.set(pitch,yaw,roll,'YXZ')).premultiply(joint).premultiply(inverse);
}

// One cycle covers two audible steps. On the stance interval the foot travels
// backwards by the exact distance the root travels forwards. After toe-off a
// cubic brings it back, matching velocity at both ends, even in reverse.
export function stridePoint(out, phase, step, stance) {
  const p = phase / (Math.PI * 2);
  const u = p - Math.floor(p);
  const swing = clamp((u-stance)/(1-stance), 0, 1);
  out.z = step * (stance - 2*u + 2*swing*swing*(3 - 2*swing));
  out.lift = Math.sin(Math.PI*swing) ** 2;
  out.swing = swing;
  out.contact = u / stance;
  return out;
}

const stepPoint = {};

// Height above the lowest point of this particular boot as it rolls from
// heel to toe. Sample once on dressing, then interpolate during play.
export function soleProfile(pos) {
  const profile = new Float32Array(15);
  for (let j=0; j<profile.length; j++) {
    const pitch = (j-2)*.06;
    const c = Math.cos(pitch), s = Math.sin(pitch);
    for (let i=0; i<pos.length; i+=3) {
      profile[j] = Math.max(profile[j], pos[i+2]*s-pos[i+1]*c);
    }
  }
  return profile;
}

// Human locomotion, shared by your own boots and a teammate. Turning the
// pelvis doesn't drag a planted foot with it. Sample gentle terrain only,
// never pull a foot down through a deck to the ground underneath.
export function walkFeet(n, phase, step, weight, sprint, crouch, dirX, dirZ, ground, scale = 1, rootY = 0) {
  const yaw = Math.atan2(dirX, Math.max(.001,dirZ)) * .45;
  const stance = lerp(.5,.32,sprint);
  for (let i=0; i<2; i++) {
    const side = i ? 1 : -1;
    const hip = i ? n.thR : n.thL, knee = i ? n.knR : n.knL, boot = i ? n.ankleR : n.ankleL;
    const s = stridePoint(stepPoint, phase+i*Math.PI, step*weight/scale, stance);
    const lift = s.lift * weight;
    const trail = s.z - lift * (.07+.25*sprint) * (1-s.swing);
    const x = side*(.107+.043*crouch) + trail*dirX;
    const z = trail*dirZ + .036*crouch;
    const toe = smoothstep(.64,1,s.contact) * (1-smoothstep(.12,.72,s.swing));
    const heel = 1-smoothstep(0,.27,s.contact) + smoothstep(.76,1,s.swing);
    const pitch = weight * ((.25+.46*sprint)*toe-.105*heel);
    const floor = ground ? ground(x*scale,z*scale)/scale : 0;
    const profile = boot.userData.profile;
    const u = clamp(pitch/.06+2,0,profile.length-1);
    const j = Math.min(profile.length-2,Math.floor(u));
    const height = floor - rootY/scale + lerp(profile[j],profile[j+1],u-j)
      + lift*(.125+.255*sprint-.053*crouch)
      + .083*sprint*smoothstep(.57,.84,s.swing)*(1-smoothstep(.84,1,s.swing));
    reachFoot(hip,knee,boot,x,height,z, side*(.065+.18*crouch)+yaw,0,1,pitch,yaw+side*.065,0,lerp(.003,.016,weight));
  }
}

export function hipHeight(phase, weight, sprint, crouch, sole) {
  const low = Math.cos(phase) ** 2;
  const walk = .955-.083*low;
  const run = .848+.098*(1-Math.cos(2*phase-1.38))*.5;
  // Standing height follows the shoes. Otherwise boots with thin soles
  // hover, and the same breathing motion buckles the knees in a heavy suit.
  return lerp(lerp(.916+sole,lerp(walk,run,sprint),weight),.617-.032*weight*low,crouch);
}
