// The survivor: a teammate in co-op — and you, in the wardrobe. Seen in the game only as a cold afterimage
// in the player's colour, like everything else; the clothes show in the fill (and in daylight, or under a work
// lamp, in full). The same rig, nodes and walk cycle for every outfit: only the pieces hung on the bones change.
//
// Dyed surfaces carry their own material kinds past the forest palette; the colours are uniforms, so recolouring
// never rebuilds anything:
//   13 / 14 = headwear main / accent, 15 / 16 = outfit main / accent, 17 / 18 = a light in the accent colour
import * as THREE from 'three';
import { MeshBuilder, KIND } from '../world/builder.js';
import { RNG, clamp, lerp, smoothstep } from '../core/rng.js';
import { cleanFit, shapeKey } from './outfit.js';
import { screenRects } from './screenFace.js';
import { CFG } from '../core/config.js';
import { hipHeight, soleProfile, walkFeet } from './stride.js';

export const DYE = { HA: 13, HB: 14, BA: 15, BB: 16, HG: 17, BG: 18 };
const { HA, HB, BA, BB, HG } = DYE;
const PI = Math.PI;

// ---------------- rig helpers ----------------
function makeRig(key) {
  const root = new THREE.Object3D();
  return { key, root, nodes: {}, parts: [] };
}
function node(rig, name, parent, x, y, z) {
  const n = new THREE.Object3D();
  n.position.set(x, y, z);
  (parent || rig.root).add(n);
  rig.nodes[name] = n;
  n.userData.rest = n.position.clone();
  return n;
}
const _b = new MeshBuilder(1024);
function part(rig, n, build) {
  _b.reset();
  build(_b);
  if (_b.count) rig.parts.push({ node: n, arr: _b.toArrays() });
}

// a surface of revolution around +y. prof = [[radius, y], ...] bottom → top. ribs: the radius swells by
// (1 + amp·cos(n·θ)) — a pumpkin's lobes. hide = 5 draws only the vertical seams
function lathe(b, prof, segs, kind, { ribN = 0, amp = 0, phase = 0, hide = 0 } = {}) {
  const P = (r, y, i) => {
    const a = phase + (i / segs) * PI * 2;
    const rr = r * (1 + amp * Math.cos(ribN * (a - phase)));
    return [Math.cos(a) * rr, y, Math.sin(a) * rr];
  };
  for (let j = 0; j < prof.length - 1; j++) {
    const [r0, y0] = prof[j], [r1, y1] = prof[j + 1];
    for (let i = 0; i < segs; i++) {
      const p0 = P(r0, y0, i), p1 = P(r0, y0, i + 1), q0 = P(r1, y1, i), q1 = P(r1, y1, i + 1);
      if (r0 < 1e-4) b.tri(p1, q0, q1, kind, 1 & hide ? 2 : 0);
      else if (r1 < 1e-4) b.tri(p1, p0, q0, kind, 1 & hide ? 1 : 0);
      else b.quad(p1, p0, q0, q1, kind, hide);
    }
  }
}

// a cone of straw / a rag tail: base at (x, y, z), pointing along the direction (yaw, tilt from straight up)
function spike(b, x, y, z, yaw, tilt, r, h, kind, segs = 3) {
  b.place(x, y, z, 0, -yaw, -tilt);
  b.cone(segs, r, h, kind);
}

// a soft tuft of fur: a short, wide cone half sunk into what it grows from
function tuft(b, x, y, z, yaw, tilt, r, h, kind) {
  spike(b, x, y, z, yaw, tilt, r, h, kind, 5);
}

// ---------------- the body underneath ----------------
function face(R) {
  part(R, R.nodes.head, (b) => {
    b.identity();
    lathe(b,[[0,-.145],[.062,-.117],[.111,-.032],[.114,.049],[.082,.127],[0,.15]],10,KIND.FLESH);
    b.place(0,-.03,.099); b.octa(.023,.043,KIND.FLESH);
    b.place(0,-.085,.087); b.box(.048,.004,.007,KIND.WOOD);
    for(const s of [-1,1]){
      b.place(s*.044,.006,.1,0,s*.31); b.box(.038,.013,.012,KIND.ROCK);
      b.place(s*.046,.026,.103,0,s*.35,s*.14); b.box(.058,.011,.011,KIND.WOOD);
    }
  });
}
// anime: a rounder head, big dark eyes with a shine in them (both lit from the same side, as they should be)
function animeFace(R) {
  part(R, R.nodes.head, (b) => {
    b.place(0, 0, 0.004);
    lathe(b, [[0, -0.138], [0.05, -0.128], [0.088, -0.095], [0.108, -0.045], [0.116, 0.01], [0.112, 0.065], [0.092, 0.115], [0.055, 0.145], [0, 0.156]], 12, KIND.FLESH, { phase: PI / 12 });
    for (const s of [-1, 1]) {
      const x = s * 0.043, a = Math.asin(x / 0.118);
      b.place(x, -0.02, 0.1, PI / 2, a, 0, 1, 1, 1.45); b.cylinder(6, 0.023, 0.023, 0.013, KIND.ROCK); // (a tall hexagon)
      b.place(x + 0.009, -0.006, 0.115, 0, a, 0, 1, 1, 0.5); b.octa(0.0085, 0.0085, KIND.BONE);
    }
    b.place(0, -0.088, 0.095); b.box(0.02, 0.0045, 0.006, KIND.ROCK); // a small mouth
  });
}
function hands(R, kind = KIND.FLESH, r = 0.042, h = 0.06) {
  for (const L of ['L', 'R']) part(R, R.nodes['el' + L], (b) => { b.place(0, -0.305, 0.066); b.octa(r, h, kind); });
}
// sleeves, trousers and boots: per side, (b, s) with s = -1 / +1
function limbs(R, { upper, fore, thigh, shin, boot }) {
  for (const s of [-1, 1]) {
    const L = s < 0 ? 'L' : 'R';
    if (upper) part(R, R.nodes['sh' + L], (b) => upper(b, s));
    if (fore) part(R, R.nodes['el' + L], (b) => fore(b, s));
    if (thigh) part(R, R.nodes['th' + L], (b) => thigh(b, s));
    if (shin) part(R, R.nodes['kn' + L], (b) => shin(b, s));
    if (boot) {
      // Outfits describe the shoe in shin coordinates. Move only its pivot,
      // preserving both the bind pose and the vertex budget of an echo.
      const ankle = node(R, 'ankle' + L, R.nodes['kn' + L], ...SHIN);
      part(R, ankle, (b) => boot(b, s));
      const { pos } = R.parts[R.parts.length-1].arr;
      for (let i=0; i<pos.length; i+=3) {
        pos[i+1] -= SHIN[1];
        pos[i+2] -= SHIN[2];
      }
      ankle.userData.profile = soleProfile(pos);
      ankle.userData.sole = ankle.userData.profile[2];
    }
  }
}
// how far the clothes already hung on a bone reach to the front (dir = 1) or the back (dir = -1), between two
// heights on it (so what's hung on top of them — long hair — can clear a backpack, a collar, a tank)
function reach(R, n, y0, y1, dir) {
  let m = 0;
  for (const p of R.parts) {
    if (p.node !== n) continue;
    const a = p.arr.pos;
    for (let i = 0; i < a.length; i += 3) if (a[i + 1] >= y0 && a[i + 1] <= y1) m = Math.max(m, a[i + 2] * dir);
  }
  return m;
}
const ARM = [0, -0.3, 0.02]; // shoulder → elbow (x mirrored)
const FORE = [0, -0.27, 0.06]; // elbow → wrist
const THIGH = [0, -0.42, 0.02];
const SHIN = [0, -0.42, -0.02];

// ---------------- outfits ----------------
const BODY = {
  // the kit you came with: windbreaker, backpack, bedroll
  jacket(R) {
    const n = R.nodes;
    part(R, n.hips, (b) => { b.place(0, -0.06, 0); b.box(0.32, 0.16, 0.2, KIND.WOOD); });
    part(R, n.chest, (b) => {
      b.place(0, -0.075, 0); b.taper(0.33, 0.2, 0.42, 0.24, 0.635, BA); // (reaches down over the belt: no gap at the waist)
      b.place(0, 0.53, 0.005); b.taper(0.3, 0.2, 0.22, 0.17, 0.08, BA); // collar
      b.place(0, 0.3, -0.17); b.box(0.3, 0.38, 0.14, BB); // backpack
      b.place(0, 0.2, -0.25); b.box(0.2, 0.15, 0.04, BB); // its pocket
      b.place(-0.16, 0.52, -0.13, 0, 0, -PI / 2); b.cylinder(6, 0.055, 0.055, 0.32, BB, { ringEdges: false }); // bedroll
      for (const s of [-1, 1]) { // straps: over the shoulder and flat down the chest
        b.place(s * 0.1, 0.566, -0.01); b.box(0.036, 0.014, 0.23, BB);
        b.place(s * 0.1, 0.36, 0.1196, 0.0315, 0, 0); b.box(0.036, 0.42, 0.012, BB);
      }
    });
    limbs(R, {
      upper: (b, s) => { b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.058, 0.048, BA, 5); },
      fore: (b) => { b.identity(); b.limb([0, 0, 0], FORE, 0.048, 0.04, BA, 5); },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.075, 0.06, KIND.WOOD, 5); },
      shin: (b) => { b.identity(); b.limb([0, 0, 0], SHIN, 0.06, 0.047, KIND.WOOD, 5); },
      boot: (b) => { b.place(0, -0.44, 0.05); b.box(0.11, 0.08, 0.25, KIND.ROCK); },
    });
    hands(R);
  },

  // The Stray's coat (3.0t; the id is still 'bigtee' so saved outfits keep it): someone else's ватник, too big,
  // its hem torn into tongues, quilted in stitched rows, the right sleeve gone at the elbow and the arm under it
  // bare. Faded trousers and kirza boots. The same coat the Дворняжка wears (game/strayBody.js), cut for a person.
  bigtee(R) {
    const n = R.nodes;
    const rnd = new RNG(612);
    part(R, n.chest, (b) => {
      b.place(0, -0.36, -0.005); b.taper(0.5, 0.34, 0.42, 0.28, 0.66, BA); // hips to chest: an A-line, the hem off the legs
      b.place(0, 0.3, -0.005); b.taper(0.42, 0.28, 0.46, 0.28, 0.2, BA);
      b.place(0, 0.5, -0.008); b.taper(0.46, 0.28, 0.26, 0.2, 0.07, BA); // the shoulder line, sloping in
      // the quilting: stitched rows round the coat, and the front where it does not quite close
      for (let k = 0; k < 7; k++) {
        const y = -0.28 + k * 0.12, w = 0.48 - Math.max(0, y) * 0.05;
        b.place(0, y, -0.15 + Math.max(0, y) * 0.02); b.box(w * 0.92, 0.011, 0.006, BB);
        for (const sd of [-1, 1]) b.place(sd * 0.13, y, 0.152 - Math.max(0, y) * 0.02), b.box(w * 0.36, 0.011, 0.006, BB);
      }
      b.place(0, 0.05, 0.156); b.box(0.022, 0.8, 0.006, KIND.ROCK); // the gap down the front
      // the collar, turned up round the back of the neck
      for (let i = 0; i < 7; i++) {
        const a = PI + (i / 6 - 0.5) * 2.6;
        b.place(Math.sin(a) * 0.13, 0.6, Math.cos(a) * 0.1 - 0.01, -0.25 * Math.cos(a), a, 0);
        b.box(0.07, 0.08, 0.02, BA);
      }
      // a pocket hanging by one corner
      b.place(0.13, -0.12, 0.165, 0, 0, 0.35); b.box(0.09, 0.08, 0.008, BB);
      // the hem, torn into tongues
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * PI * 2 + 0.13;
        spike(b, Math.sin(a) * 0.24, -0.35, Math.cos(a) * 0.165, a, PI - 0.08, 0.04, 0.05 + rnd.next() * 0.08, BA, 3);
      }
    });
    limbs(R, {
      upper: (b) => {
        b.identity(); b.limb([0, 0.04, 0], ARM, 0.074, 0.064, BA, 5); // a sleeve with room in it
        for (let k = 1; k < 4; k++) { b.place(0, -k * 0.075, k * 0.005); b.cylinder(6, 0.073 - k * 0.002, 0.073 - k * 0.002, 0.01, BB, { capTop: false }); }
      },
      fore: (b, sd) => {
        if (sd < 0) {
          b.identity(); b.limb([0, 0, 0], FORE, 0.062, 0.055, BA, 5);
          b.place(0, -0.26, 0.058); b.cylinder(6, 0.057, 0.059, 0.028, BB); // the cuff, frayed
        } else {
          // torn off at the elbow: a ring of rags, and the bare arm under it
          for (let i = 0; i < 6; i++) { const a = (i / 6) * PI * 2; spike(b, Math.sin(a) * 0.058, -0.01, Math.cos(a) * 0.058, a, PI - 0.35, 0.028, 0.05 + rnd.next() * 0.04, BA, 3); }
          b.identity(); b.limb([0, 0, 0], FORE, 0.042, 0.034, KIND.FLESH, 5);
        }
      },
      thigh: (b) => { b.identity(); b.limb([0, 0.02, 0], THIGH, 0.08, 0.064, BB, 5); },
      shin: (b) => {
        b.identity(); b.limb([0, 0, 0], [0, -0.22, 0], 0.062, 0.056, BB, 5);
        b.identity(); b.limb([0, -0.2, 0], SHIN, 0.062, 0.058, KIND.ROCK, 5); // the kirza boot-leg
      },
      boot: (b) => {
        b.place(0, -0.44, 0.04); b.box(0.105, 0.075, 0.24, KIND.ROCK); // the boot
        b.place(0, -0.475, 0.04); b.box(0.11, 0.02, 0.25, KIND.WOOD); // its sole
      },
    });
    hands(R, KIND.FLESH, 0.04, 0.055);
  },

  // Taiga: knee-length sheepskin, fleece collar and cuffs, a red sash, felt boots, mittens
  tulup(R) {
    const n = R.nodes;
    part(R, n.hips, (b) => {
      b.place(0, -0.5, 0); b.taper(0.56, 0.38, 0.4, 0.27, 0.53, BA); // the skirt of the coat
      b.place(0, -0.535, 0); b.taper(0.6, 0.42, 0.575, 0.395, 0.06, BB); // fleece hem
      b.identity(); b.limb([0, -0.48, 0.17], [0, 0.0, 0.13], 0.012, 0.012, BB, 3); // the front edge
    });
    part(R, n.chest, (b) => {
      b.place(0, -0.08, 0); b.taper(0.4, 0.27, 0.46, 0.28, 0.64, BA);
      b.place(0, 0.48, 0, 0, PI / 8, 0, 1, 1, 0.78); b.cylinder(8, 0.245, 0.165, 0.13, BB); // the big fleece collar
      b.place(0, -0.01, 0, 0, PI / 8, 0, 1, 1, 0.66); b.cylinder(8, 0.218, 0.218, 0.075, KIND.EFFIGY); // sash
      b.identity(); b.limb([0.13, 0.02, 0.13], [0.16, -0.2, 0.15], 0.018, 0.012, KIND.EFFIGY, 3); // its loose end
    });
    limbs(R, {
      upper: (b, s) => { b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.075, 0.066, BA, 6); },
      fore: (b) => {
        b.identity(); b.limb([0, 0, 0], [0, -0.24, 0.053], 0.066, 0.06, BA, 6);
        b.limb([0, -0.2, 0.045], [0, -0.255, 0.057], 0.078, 0.075, BB, 6); // fleece cuff
      },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.078, 0.064, KIND.WOOD, 5); },
      shin: (b) => {
        b.identity(); b.limb([0, -0.04, 0], [0, -0.41, -0.02], 0.078, 0.072, KIND.ROCK, 6); // valenki
      },
      boot: (b) => {
        b.place(0, -0.43, 0.04); b.box(0.13, 0.09, 0.24, KIND.ROCK);
      },
    });
    hands(R, BB, 0.05, 0.068); // mittens
  },

  // the Zone: rubberised hazmat suit, tank on the back, gloves and boots
  hazmat(R) {
    const n = R.nodes;
    part(R, n.hips, (b) => {
      b.place(0, -0.06, 0); b.box(0.37, 0.18, 0.25, BA);
      b.place(0, 0.0, 0); b.box(0.39, 0.05, 0.27, BB); // belt
      b.place(0.15, -0.05, 0.13); b.box(0.09, 0.1, 0.05, BB); // pouch
      b.place(-0.19, -0.05, 0.02); b.box(0.04, 0.11, 0.1, BB);
    });
    part(R, n.chest, (b) => {
      b.place(0, -0.08, 0); b.taper(0.41, 0.27, 0.49, 0.3, 0.66, BA);
      b.place(0, 0.55, 0.005, 0, PI / 8, 0); b.cylinder(8, 0.16, 0.135, 0.065, BB); // neck seal
      b.identity(); b.limb([0, 0.03, 0.137], [0, 0.55, 0.152], 0.013, 0.013, BB, 4); // zip
      b.place(0.115, 0.38, 0.1565, 0.0227, 0, 0); b.box(0.1, 0.1, 0.02, BB); // badge
      b.place(0, 0.07, -0.25); b.cylinder(8, 0.088, 0.088, 0.42, BB, { capBottom: true }); // air tank
      b.place(0, 0.49, -0.25); b.cylinder(6, 0.03, 0.024, 0.06, KIND.METAL); // valve
      b.place(0, 0.3, -0.155); b.box(0.24, 0.05, 0.03, BB); // tank bracket
      for (const s of [-1, 1]) { // harness
        b.place(s * 0.11, 0.586, -0.02); b.box(0.04, 0.014, 0.27, BB);
        b.place(s * 0.11, 0.33, 0.1503, 0.0227, 0, 0); b.box(0.04, 0.5, 0.012, BB);
      }
    });
    limbs(R, {
      upper: (b, s) => { b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.082, 0.072, BA, 6); },
      fore: (b) => {
        b.identity(); b.limb([0, 0, 0], [0, -0.23, 0.05], 0.072, 0.064, BA, 6);
        b.limb([0, -0.19, 0.043], [0, -0.25, 0.056], 0.076, 0.07, BB, 6); // glove cuff
      },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.092, 0.078, BA, 6); },
      shin: (b) => {
        b.identity(); b.limb([0, 0, 0], [0, -0.2, 0], 0.078, 0.07, BA, 6);
        b.limb([0, -0.18, 0], [0, -0.41, -0.02], 0.082, 0.078, BB, 6); // rubber boots
      },
      boot: (b) => {
        b.place(0, -0.44, 0.045); b.box(0.135, 0.09, 0.26, BB);
      },
    });
    hands(R, BB, 0.056, 0.076); // gloves
  },

  // Halloween: a patched shirt, straw out of every opening, denim, and a crow
  scarecrow(R) {
    const n = R.nodes;
    part(R, n.hips, (b) => {
      b.place(0, -0.06, 0); b.box(0.32, 0.16, 0.2, KIND.WATER);
      b.place(0, 0.035, 0, 0, PI / 7, 0, 1, 1, 0.66); b.cylinder(7, 0.2, 0.2, 0.035, KIND.WOOD); // rope belt
    });
    part(R, n.chest, (b) => {
      b.place(0, -0.075, 0); b.taper(0.35, 0.22, 0.44, 0.26, 0.635, BA);
      // ragged shirt tails
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * PI * 2 + 0.2;
        b.place(Math.cos(a) * 0.165, -0.05, Math.sin(a) * 0.1, PI + Math.sin(a * 3) * 0.12, 0, Math.cos(a) * 0.25);
        b.cone(3, 0.06, 0.13 + 0.05 * ((i * 7) % 3) / 2, BA);
      }
      // patches
      b.place(0.09, 0.36, 0.122, 0, 0, 0.3); b.box(0.09, 0.08, 0.022, BB);
      b.place(-0.1, 0.13, 0.112, 0, 0, -0.2); b.box(0.075, 0.07, 0.022, BB);
      // straw at the collar
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * PI * 2 + 0.3;
        spike(b, Math.cos(a) * 0.1, 0.53, Math.sin(a) * 0.07, a, 1.05, 0.024, 0.11 + 0.03 * (i % 2), BB);
      }
    });
    // the crow, on the left shoulder (its own bone: the wardrobe lets it look around)
    const crow = node(R, 'crow', n.chest, -0.262, 0.575, -0.015);
    part(R, crow, (b) => {
      b.place(0, 0.03, 0, 0.25, 0, 0, 0.85, 0.8, 1.45); b.octa(0.05, 0.06, KIND.ROCK); // body
      b.place(0, 0.035, -0.07, -PI / 2 - 0.35, 0, 0); b.cone(4, 0.032, 0.1, KIND.ROCK); // tail
      for (const s of [-1, 1]) { b.place(s * 0.04, 0.035, -0.005, 0.2, 0, s * 0.25, 0.4, 0.7, 1.4); b.octa(0.04, 0.05, KIND.ROCK); } // wings
    });
    const crowHead = node(R, 'crowHead', crow, 0, 0.085, 0.045);
    part(R, crowHead, (b) => {
      b.identity(); b.octa(0.032, 0.035, KIND.ROCK);
      b.place(0, -0.004, 0.026, PI / 2, 0, 0); b.cone(3, 0.012, 0.05, KIND.BONE); // beak
      for (const s of [-1, 1]) { b.place(s * 0.022, 0.008, 0.012); b.octa(0.007, 0.007, KIND.EYE); }
    });
    limbs(R, {
      upper: (b, s) => { b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.06, 0.052, BA, 5); },
      fore: (b, s) => {
        b.identity(); b.limb([0, 0, 0], [0, -0.25, 0.055], 0.052, 0.047, BA, 5);
        for (let i = 0; i < 4; i++) { // straw where the hand should be
          const a = (i / 4) * PI * 2 + s * 0.4;
          spike(b, Math.cos(a) * 0.022, -0.24, 0.055 + Math.sin(a) * 0.022, a, 2.55, 0.02, 0.1 + 0.025 * (i % 2), BB);
        }
      },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.076, 0.062, KIND.WATER, 5); },
      shin: (b, s) => {
        b.identity(); b.limb([0, 0, 0], SHIN, 0.062, 0.05, KIND.WATER, 5);
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * PI * 2 + s * 0.5;
          spike(b, Math.cos(a) * 0.04, -0.33, Math.sin(a) * 0.035, a, 2.45, 0.02, 0.085, BB);
        }
      },
      boot: (b) => {
        b.place(0, -0.44, 0.05); b.box(0.115, 0.08, 0.25, KIND.BARK);
      },
    });
  },

  // Anime: a sailor-collared school uniform — the blouse in the main colour; the collar, the cuffs and the pleated
  // skirt in the accent (white stripes on them); a red neckerchief. Knee socks, loafers
  seifuku(R) {
    const n = R.nodes;
    part(R, n.hips, (b) => {
      b.place(0, -0.075, 0); b.box(0.3, 0.13, 0.19, KIND.ROCK); // (under the skirt)
      b.place(0, 0, 0, 0, 0, 0, 1, 1, 0.74);
      lathe(b, [[0.272, -0.3], [0.205, -0.07], [0.178, 0.045]], 24, BB, { ribN: 12, amp: 0.07, phase: PI / 24 }); // pleats
      b.place(0, 0.035, 0, 0, 0, 0, 1, 1, 0.74); b.cylinder(12, 0.183, 0.183, 0.028, BB); // waistband
    });
    part(R, n.chest, (b) => {
      b.place(0, -0.08, 0); b.taper(0.29, 0.18, 0.37, 0.215, 0.635, BA); // the blouse
      // the sailor collar: a square flap down the back...
      b.place(0, 0.425, -0.118); b.box(0.31, 0.21, 0.012, BB);
      b.place(0, 0.338, -0.1255); b.box(0.27, 0.012, 0.004, KIND.BONE);
      for (const s of [-1, 1]) {
        b.place(s * 0.135, 0.432, -0.1255); b.box(0.012, 0.176, 0.004, KIND.BONE);
        // ...over the shoulders...
        b.place(s * 0.11, 0.558, -0.005); b.box(0.105, 0.014, 0.225, BB);
        // ...and down to a V on the chest, a stripe along it
        b.place(s * 0.0725, 0.445, 0.112, 0.028, 0, -s * 0.5); b.box(0.055, 0.245, 0.012, BB);
        b.place(s * 0.0883, 0.4364, 0.1185, 0.028, 0, -s * 0.5); b.box(0.008, 0.235, 0.004, KIND.BONE);
      }
      // the neckerchief: a knot, two loops, two tails
      b.place(0, 0.345, 0.122); b.box(0.045, 0.035, 0.022, KIND.EFFIGY);
      for (const s of [-1, 1]) {
        b.place(s * 0.046, 0.343, 0.119, 0, 0, -s * 0.3, 1, 0.66, 0.42); b.octa(0.052, 0.04, KIND.EFFIGY);
        b.place(s * 0.02, 0.215, 0.117, 0.03, 0, s * 0.16); b.taper(0.05, 0.012, 0.03, 0.012, 0.125, KIND.EFFIGY);
      }
    });
    limbs(R, {
      upper: (b, s) => { b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.056, 0.047, BA, 5); },
      fore: (b) => {
        b.identity(); b.limb([0, 0, 0], [0, -0.21, 0.047], 0.047, 0.041, BA, 5);
        b.limb([0, -0.19, 0.042], [0, -0.255, 0.057], 0.05, 0.046, BB, 5); // cuff
        b.limb([0, -0.206, 0.046], [0, -0.217, 0.048], 0.0525, 0.0515, KIND.BONE, 5); // its stripe
      },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.066, 0.054, KIND.FLESH, 6); },
      shin: (b) => {
        b.identity(); b.limb([0, 0.02, 0], [0, -0.08, -0.002], 0.054, 0.052, KIND.FLESH, 6); // the knee
        b.limb([0, -0.065, -0.002], [0, -0.41, -0.02], 0.058, 0.046, KIND.ROCK, 6); // knee socks
      },
      boot: (b) => {
        b.place(0, -0.445, 0.04); b.box(0.105, 0.065, 0.22, KIND.BARK); // loafers
      },
    });
    hands(R);
  },
  // Furry: white fur all over, a ruff at the neck, fluffy cuffs, paws with pink beans, and a tail on its own
  // bones (it sways: see poseFur)
  fluffy(R) {
    const n = R.nodes;
    part(R, n.hips, (b) => {
      b.place(0, -0.065, 0); b.box(0.31, 0.16, 0.21, BA);
      for (let i = 0; i < 10; i++) { // fur at the waist
        const a = (i / 10) * PI * 2 + 0.3;
        tuft(b, Math.cos(a) * 0.15, 0.0, Math.sin(a) * 0.1, a + PI / 2, 2.5, 0.045, 0.05, BA);
      }
    });
    part(R, n.chest, (b) => {
      b.place(0, -0.075, 0); b.taper(0.32, 0.21, 0.4, 0.24, 0.635, BA);
      // the ruff: a ring of soft tufts at the neck, out and down
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * PI * 2;
        tuft(b, Math.cos(a) * 0.12, 0.53, Math.sin(a) * 0.09, a + PI / 2, 2.0 + 0.2 * (i % 2), 0.06, 0.075 + 0.02 * (i % 3), BA);
      }
      // tufts on the shoulders
      for (const sd of [-1, 1]) for (const [x, z] of [[0.19, 0.04], [0.21, -0.05]]) tuft(b, sd * x, 0.55, z, sd * (PI / 2), 0.9, 0.05, 0.05, BA);
    });
    // the tail: four bones from the small of the back, curling up at the end
    const t0 = node(R, 'tail0', n.hips, 0, -0.04, -0.1);
    const t1 = node(R, 'tail1', t0, 0, -0.08, -0.1);
    const t2 = node(R, 'tail2', t1, 0, -0.02, -0.13);
    const t3 = node(R, 'tail3', t2, 0, 0.07, -0.11);
    part(R, t0, (b) => { b.identity(); b.limb([0, 0, 0], [0, -0.08, -0.1], 0.042, 0.046, BA, 6); });
    part(R, t1, (b) => { b.identity(); b.limb([0, 0, 0], [0, -0.02, -0.13], 0.046, 0.052, BA, 6); });
    part(R, t2, (b) => { b.identity(); b.limb([0, 0, 0], [0, 0.07, -0.11], 0.052, 0.056, BA, 6); });
    part(R, t3, (b) => {
      b.identity(); b.limb([0, 0, 0], [0, 0.11, -0.04], 0.056, 0.03, BA, 6);
      for (let i = 0; i < 6; i++) { // a fluffy end
        const a = (i / 6) * PI * 2;
        tuft(b, Math.cos(a) * 0.03, 0.08, -0.03 + Math.sin(a) * 0.03, a + PI / 2, 0.6, 0.045, 0.07, BA);
      }
    });
    limbs(R, {
      upper: (b, s) => { b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.062, 0.052, BA, 6); },
      fore: (b) => {
        b.identity(); b.limb([0, 0, 0], FORE, 0.052, 0.045, BA, 6);
        for (let i = 0; i < 7; i++) { // fluffy cuffs
          const a = (i / 7) * PI * 2;
          tuft(b, Math.cos(a) * 0.045, -0.235, 0.055 + Math.sin(a) * 0.045, a + PI / 2, 2.1, 0.038, 0.045, BA);
        }
      },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.08, 0.064, BA, 6); },
      shin: (b) => {
        b.identity(); b.limb([0, 0, 0], SHIN, 0.064, 0.05, BA, 6);
        for (let i = 0; i < 7; i++) { // tufts at the ankle
          const a = (i / 7) * PI * 2;
          tuft(b, Math.cos(a) * 0.05, -0.34, Math.sin(a) * 0.05, a + PI / 2, 2.2, 0.04, 0.05, BA);
        }
      },
      boot: (b) => {
        b.place(0, -0.43, 0.045, 0, 0, 0, 1, 0.7, 1.35); b.octa(0.07, 0.07, BA); // a paw
        b.place(0, -0.46, 0.12, 0.6, 0, 0, 1, 0.5, 1); b.octa(0.03, 0.02, BB); // its toe bean
      },
    });
    // paws, pink beans on the palm (the palms face in, toward you when they're raised)
    for (const L of ['L', 'R']) {
      const s = L === 'L' ? -1 : 1;
      part(R, n['el' + L], (b) => {
        b.place(0, -0.31, 0.066, 0, 0, 0, 1, 1.05, 1.1); b.octa(0.05, 0.06, BA);
        b.place(-s * 0.04, -0.32, 0.07, 0, 0, s * PI / 2, 0.9, 0.5, 1); b.octa(0.022, 0.02, BB); // the big pad
        for (const [dy, dz] of [[-0.035, 0.035], [-0.045, 0.072], [-0.035, 0.105]]) { b.place(-s * 0.038, -0.31 + dy, dz, 0, 0, s * PI / 2, 1, 0.5, 1); b.octa(0.011, 0.01, BB); }
      });
    }
  },

  // Leshy (shop): a hide of moss rags to the ground, bark on the shoulders, twigs in the belt
  ghillie(R) {
    const n = R.nodes;
    const rnd = new RNG(4207);
    const rag = (b, x, y, z, a, len, r = 0.03) => spike(b, x, y, z, a + PI / 2, PI - 0.22 - rnd.next() * 0.18, r, len * (0.8 + rnd.next() * 0.4), BA, 4);
    part(R, n.hips, (b) => {
      b.place(0, -0.06, 0); b.box(0.33, 0.17, 0.22, BA);
      b.place(0, 0.03, 0, 0, PI / 9, 0, 1, 1, 0.68); b.cylinder(9, 0.205, 0.205, 0.04, KIND.WOOD); // a rope belt
      for (let i = 0; i < 16; i++) { // the moss skirt, down to the knees
        const a = (i / 16) * PI * 2;
        rag(b, Math.cos(a) * 0.17, 0.0, Math.sin(a) * 0.12, a, 0.42, 0.04);
      }
      b.identity(); b.limb([0.12, 0.02, -0.1], [0.22, 0.32, -0.16], 0.012, 0.006, KIND.BARK, 3); // twigs in the belt
      b.limb([-0.1, 0.02, -0.11], [-0.2, 0.26, -0.2], 0.012, 0.006, KIND.BARK, 3);
    });
    part(R, n.chest, (b) => {
      b.place(0, -0.075, 0); b.taper(0.35, 0.23, 0.44, 0.26, 0.635, BA);
      for (const [y, count, len] of [[0.56, 12, 0.24], [0.36, 12, 0.24], [0.16, 11, 0.22]]) {
        for (let i = 0; i < count; i++) {
          const a = (i / count) * PI * 2 + y * 3;
          const w = 0.2 + (0.56 - y) * 0.02;
          rag(b, Math.cos(a) * w, y, Math.sin(a) * 0.135, a, len);
        }
      }
      // bark on the shoulders, moss heaped on them
      for (const sd of [-1, 1]) {
        b.place(sd * 0.19, 0.56, 0, 0.1, 0, -sd * 0.35); b.rock(0.1, () => rnd.next(), BB, 0.4, 0.45);
        b.place(sd * 0.12, 0.6, -0.04); b.rock(0.07, () => rnd.next(), BA, 0.4, 0.7);
      }
      b.identity(); b.limb([-0.08, 0.5, -0.14], [-0.2, 0.86, -0.22], 0.014, 0.006, KIND.BARK, 3); // a branch over the shoulder
      b.limb([-0.17, 0.75, -0.2], [-0.07, 0.83, -0.27], 0.008, 0.004, KIND.BARK, 3);
    });
    limbs(R, {
      upper: (b, s) => {
        b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.066, 0.056, BA, 5);
        for (let i = 0; i < 5; i++) { const a = (i / 5) * PI * 2; rag(b, Math.cos(a) * 0.06, -0.08, Math.sin(a) * 0.06, a, 0.2, 0.026); }
      },
      fore: (b) => {
        b.identity(); b.limb([0, 0, 0], FORE, 0.056, 0.048, BA, 5);
        for (let i = 0; i < 5; i++) { const a = (i / 5) * PI * 2 + 0.6; rag(b, Math.cos(a) * 0.05, -0.12, 0.03 + Math.sin(a) * 0.05, a, 0.18, 0.022); }
      },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.08, 0.065, BA, 5); },
      shin: (b) => {
        b.identity(); b.limb([0, 0, 0], SHIN, 0.065, 0.055, BA, 5);
        for (let i = 0; i < 6; i++) { const a = (i / 6) * PI * 2; rag(b, Math.cos(a) * 0.06, -0.12, Math.sin(a) * 0.06, a, 0.2, 0.025); }
      },
      boot: (b) => {
        b.place(0, -0.44, 0.05); b.box(0.12, 0.08, 0.25, KIND.BARK);
      },
    });
    hands(R, KIND.BARK, 0.046, 0.064); // bark-brown, gnarled
  },

  // Plague doctor (shop): a waxed coat to the heels with a cape, a belt and a pouch, gloves, boots
  plaguecoat(R) {
    const n = R.nodes;
    part(R, n.hips, (b) => {
      b.place(0, -0.74, 0); b.taper(0.52, 0.38, 0.38, 0.26, 0.77, BA); // the skirts of the coat
      b.identity(); b.limb([0, -0.72, 0.19], [0, 0.0, 0.134], 0.01, 0.01, KIND.ROCK, 3); // where it closes
      b.place(0, 0.0, 0, 0, PI / 9, 0, 1, 1, 0.66); b.cylinder(9, 0.21, 0.21, 0.06, BB); // the belt
      b.place(0, 0.03, 0.142); b.box(0.06, 0.05, 0.02, KIND.METAL); // its buckle
      b.place(0.17, -0.06, 0.09, 0, -0.5, 0); b.box(0.1, 0.12, 0.06, BB); // a pouch of herbs
    });
    part(R, n.chest, (b) => {
      b.place(0, -0.08, 0); b.taper(0.37, 0.24, 0.44, 0.26, 0.64, BA);
      b.place(0, 0.24, 0, 0, PI / 10, 0, 1, 1, 0.78); b.cylinder(10, 0.31, 0.21, 0.32, BA, { capTop: false }); // the cape
      b.place(0, 0.53, 0, 0, PI / 10, 0, 1, 1, 0.8); b.cylinder(10, 0.17, 0.15, 0.1, BA); // a high collar
      for (let i = 0; i < 4; i++) { b.place(0, 0.12 + i * 0.1, 0.13); b.octa(0.012, 0.012, KIND.METAL); } // buttons
    });
    limbs(R, {
      upper: (b, s) => { b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.066, 0.06, BA, 6); },
      fore: (b) => {
        b.identity(); b.limb([0, 0, 0], [0, -0.22, 0.05], 0.06, 0.07, BA, 6); // wide cuffs
        b.limb([0, -0.2, 0.045], [0, -0.27, 0.06], 0.05, 0.045, BB, 6); // gauntlets
      },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.07, 0.058, KIND.ROCK, 5); },
      shin: (b) => {
        b.identity(); b.limb([0, -0.02, 0], [0, -0.41, -0.02], 0.068, 0.062, KIND.ROCK, 6); // tall boots
      },
      boot: (b) => {
        b.place(0, -0.44, 0.05); b.box(0.12, 0.085, 0.26, KIND.ROCK);
      },
    });
    hands(R, BB, 0.046, 0.064);
  },

  // Cosmonaut (shop): a bulky white suit, the console on the chest, hoses, a life-support pack, rings at
  // every joint
  spacesuit(R) {
    const n = R.nodes;
    part(R, n.hips, (b) => {
      b.place(0, -0.07, 0); b.box(0.38, 0.2, 0.26, BA);
      b.place(0, 0.0, 0, 0, PI / 10, 0, 1, 1, 0.7); b.cylinder(10, 0.215, 0.215, 0.05, KIND.METAL); // the waist ring
    });
    part(R, n.chest, (b) => {
      b.place(0, -0.06, 0); b.taper(0.44, 0.3, 0.5, 0.31, 0.62, BA);
      b.place(0, 0.32, 0.165); b.box(0.22, 0.15, 0.06, BB); // the console
      for (const [x, y, k] of [[-0.06, 0.35, KIND.EFFIGY], [0, 0.35, KIND.EYE], [0.06, 0.35, KIND.LEAF], [-0.03, 0.3, KIND.METAL], [0.03, 0.3, KIND.METAL]]) { b.place(x, y, 0.198); b.box(0.026, 0.022, 0.012, k); }
      b.place(0.12, 0.46, 0.155, 0.04, 0, 0); b.box(0.08, 0.05, 0.012, KIND.EFFIGY); // a flag patch
      b.place(0, 0.12, -0.24); b.box(0.42, 0.52, 0.18, BA); // the life-support pack
      b.place(0, 0.12, -0.335); b.box(0.3, 0.36, 0.02, KIND.ROCK); // its vent
      for (const sd of [-1, 1]) {
        b.identity(); b.limb([sd * 0.09, 0.26, 0.19], [sd * 0.23, 0.12, 0.08], 0.024, 0.024, BB, 5); // hoses
        b.limb([sd * 0.23, 0.12, 0.08], [sd * 0.24, 0.06, -0.14], 0.024, 0.024, BB, 5);
        b.place(sd * 0.24, 0.5, 0, 0, 0, sd * PI / 2); b.cylinder(10, 0.085, 0.085, 0.05, KIND.METAL, { y0: -0.025 }); // shoulder rings
      }
      b.place(0, 0.56, 0, 0, PI / 10, 0); b.cylinder(10, 0.165, 0.16, 0.06, KIND.METAL); // the neck ring
    });
    limbs(R, {
      upper: (b, s) => { b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.082, 0.075, BA, 6); },
      fore: (b) => {
        b.identity(); b.limb([0, 0, 0], [0, -0.22, 0.05], 0.075, 0.068, BA, 6);
        b.limb([0, -0.2, 0.045], [0, -0.235, 0.054], 0.072, 0.072, KIND.METAL, 6); // the wrist ring
      },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.096, 0.084, BA, 6); },
      shin: (b) => {
        b.identity(); b.limb([0, 0.02, 0], [0, -0.06, 0], 0.088, 0.088, KIND.METAL, 6); // the knee ring
        b.limb([0, -0.04, 0], [0, -0.38, -0.02], 0.084, 0.078, BA, 6);
      },
      boot: (b) => {
        b.place(0, -0.43, 0.04); b.box(0.15, 0.12, 0.28, BA); // boots
        b.place(0, -0.485, 0.04); b.box(0.155, 0.03, 0.285, KIND.ROCK);
      },
    });
    hands(R, BB, 0.058, 0.074);
  },

  // Keanu (2.1o): a black two-piece that has seen worse forests — white shirt, the tie loosened
  // two nights ago, polished shoes. The suit is the main dye, the shirt the accent.
  keanusuit(R) {
    const n = R.nodes;
    part(R, n.hips, (b) => {
      b.place(0, -0.06, 0); b.box(0.3, 0.17, 0.19, BA); // trousers at the waist
      b.place(0, -0.17, -0.085, 0.1, 0, 0); b.box(0.28, 0.2, 0.055, BA); // jacket tails at the back
    });
    part(R, n.chest, (b) => {
      b.place(0, -0.075, 0); b.taper(0.32, 0.19, 0.41, 0.23, 0.635, BA); // the jacket, down over the belt
      // the shirt: a V of white opening up the chest, the collar above it
      b.place(0, 0.3, 0.098); b.taper(0.045, 0.045, 0.16, 0.055, 0.32, BB);
      b.place(0, 0.545, 0.01); b.taper(0.2, 0.14, 0.16, 0.12, 0.055, BB);
      // lapels flanking the V, standing a little proud so the edge light finds them
      for (const s of [-1, 1]) { b.place(s * 0.082, 0.44, 0.108, 0.06, -s * 0.18, s * 0.42); b.box(0.055, 0.24, 0.018, BA); }
      // the tie: knot under the chin, the blade loose down the shirt
      b.place(0, 0.525, 0.115); b.octa(0.024, 0.03, KIND.ROCK);
      b.place(0.004, 0.36, 0.128, 0.04, 0, 0.05); b.box(0.038, 0.3, 0.01, KIND.ROCK);
    });
    limbs(R, {
      upper: (b, s) => { b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.056, 0.047, BA, 5); },
      fore: (b) => {
        b.identity(); b.limb([0, 0, 0], [0, -0.225, 0.052], 0.047, 0.042, BA, 5);
        b.limb([0, -0.215, 0.05], [0, -0.26, 0.058], 0.046, 0.044, BB, 5); // a white cuff past the sleeve
      },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.07, 0.056, BA, 5); },
      shin: (b) => {
        b.identity(); b.limb([0, 0, 0], SHIN, 0.056, 0.045, BA, 5);
      },
      boot: (b) => {
        b.place(0, -0.45, 0.055); b.box(0.105, 0.065, 0.26, KIND.ROCK); // dress shoes, still polished
      },
    });
    hands(R);
  },

  // Pigeon (2.1t): a doctor's coat over a pigeon. White linen to the knee, a starched collar, a
  // stethoscope round the neck and a pen in the pocket — and under it feathers: a fan of dark tail
  // quills on two bones (they flick), slate trousers, and wing feathers past each cuff.
  doctorcoat(R) {
    const n = R.nodes;
    part(R, n.hips, (b) => {
      b.place(0, -0.065, 0); b.box(0.31, 0.16, 0.2, BB); // trousers at the waist
      b.place(0, -0.4, 0); b.taper(0.46, 0.32, 0.4, 0.285, 0.4, BA); // the skirt of the coat
      b.place(0, -0.415, 0); b.taper(0.475, 0.335, 0.46, 0.32, 0.04, BB); // its hem
      b.place(0, 0.0, 0, 0, PI / 12, 0); b.cylinder(10, 0.185, 0.19, 0.055, BA); // the waist of it, over the belt
      b.identity(); b.limb([0, -0.4, 0.16], [0, 0.0, 0.145], 0.011, 0.011, BB, 3); // the front opening
      for (const s of [-1, 1]) { b.place(s * 0.1, -0.2, 0.15, 0.1, 0, s * 0.05); b.box(0.1, 0.11, 0.014, BB); } // pockets
    });
    // the tail: five quills on two bones (they flick: see poseFur)
    const t0 = node(R, 'ptail0', n.hips, 0, -0.06, -0.1);
    const t1 = node(R, 'ptail1', t0, 0, -0.02, -0.09);
    part(R, t0, (b) => { b.identity(); b.limb([0, 0, 0], [0, -0.03, -0.08], 0.055, 0.05, BB, 5); });
    part(R, t1, (b) => {
      for (let i = 0; i < 5; i++) {
        const a = (i / 4 - 0.5) * 0.62;
        b.identity();
        b.limb([Math.sin(a) * 0.022, -0.005, -0.03], [Math.sin(a) * 0.085, -0.12 - Math.abs(a) * 0.03, -0.3 + Math.abs(a) * 0.06], 0.026 - Math.abs(a) * 0.005, 0.006, BB, 3);
      }
    });
    part(R, n.chest, (b) => {
      b.place(0, -0.08, 0); b.taper(0.35, 0.22, 0.44, 0.25, 0.66, BA); // the coat
      b.place(0, 0.545, 0.004); b.taper(0.29, 0.19, 0.245, 0.17, 0.075, BA); // starched collar
      for (const s of [-1, 1]) { // lapels, and their seams
        b.place(s * 0.083, 0.44, 0.1155, 0.0265, 0, s * 0.34); b.box(0.052, 0.23, 0.016, BA);
        b.place(s * 0.058, 0.44, 0.1245, 0.0265, 0, s * 0.34); b.box(0.008, 0.23, 0.006, BB);
      }
      // the button placket down the front, three buttons on it
      b.place(0, 0.2, 0.1165, 0.0265, 0, 0); b.box(0.026, 0.5, 0.008, BB);
      for (let i = 0; i < 3; i++) { b.place(0, 0.39 - i * 0.16, 0.1225 + (0.39 - i * 0.16) * 0.0265); b.octa(0.014, 0.014, KIND.BONE); }
      // the chest pocket: a pen, a penlight, a name tag
      b.place(0.115, 0.3, 0.1205, 0.0265, 0, 0); b.box(0.095, 0.1, 0.012, BA);
      b.place(0.1, 0.35, 0.1275, 0.0265, 0, 0.06); b.box(0.011, 0.115, 0.009, KIND.ROCK);
      b.place(0.138, 0.34, 0.1275, 0.0265, 0, -0.05); b.box(0.014, 0.09, 0.012, KIND.METAL);
      b.place(-0.12, 0.26, 0.1215, 0.0265, 0, 0); b.box(0.075, 0.04, 0.008, KIND.BONE);
      // the stethoscope: two tubes from the collar, down to a chestpiece
      for (const s of [-1, 1]) {
        b.identity(); b.limb([s * 0.062, 0.545, 0.055], [s * 0.03, 0.4, 0.128], 0.0075, 0.0075, KIND.ROCK, 4);
        b.identity(); b.limb([s * 0.03, 0.4, 0.128], [0.006, 0.235, 0.135], 0.0075, 0.0075, KIND.ROCK, 4);
        b.identity(); b.limb([s * 0.062, 0.545, 0.045], [s * 0.052, 0.63, -0.01], 0.006, 0.006, KIND.ROCK, 3); // earpieces
        b.place(s * 0.052, 0.635, 0.0); b.octa(0.011, 0.014, KIND.METAL);
      }
      b.place(0.004, 0.222, 0.139, PI / 2 - 0.05, 0, 0); b.cylinder(8, 0.036, 0.034, 0.018, KIND.METAL);
      b.place(0.004, 0.232, 0.139, PI / 2 - 0.05, 0, 0); b.cylinder(8, 0.024, 0.024, 0.008, KIND.ROCK);
    });
    limbs(R, {
      upper: (b, s) => { b.identity(); b.limb([0, 0, 0], [s * 0.04, -0.3, 0.02], 0.058, 0.049, BA, 5); },
      fore: (b) => {
        b.identity(); b.limb([0, 0, 0], [0, -0.225, 0.052], 0.049, 0.043, BA, 5);
        b.limb([0, -0.2, 0.048], [0, -0.255, 0.057], 0.05, 0.047, BB, 5); // a cuff
      },
      thigh: (b) => { b.identity(); b.limb([0, 0, 0], THIGH, 0.074, 0.06, BB, 5); },
      shin: (b) => {
        b.identity(); b.limb([0, 0, 0], SHIN, 0.06, 0.048, BB, 5);
      },
      boot: (b) => {
        b.place(0, -0.445, 0.05); b.box(0.11, 0.07, 0.24, KIND.ROCK); // shoes, polished for the ward round
      },
    });
    // the wing feathers past the cuffs — on their own bones, so they can ruffle (see poseFur)
    for (const s of [-1, 1]) {
      const w = node(R, s < 0 ? 'pwingL' : 'pwingR', n['el' + (s < 0 ? 'L' : 'R')], 0, -0.2, 0.03);
      part(R, w, (b) => {
        for (let i = 0; i < 4; i++) {
          const a = (i / 3 - 0.5) * 0.7;
          b.identity();
          b.limb([Math.sin(a) * 0.012, -0.015, 0], [Math.sin(a) * 0.07, -0.11 - (i % 2) * 0.035, -0.03 - Math.cos(a) * 0.075], 0.017, 0.005, BB, 3);
        }
      });
    }
    hands(R);
  },
};

// ---------------- headwear ----------------
const HEAD = {
  screen(R) {
    part(R,R.nodes.head,b=>{
      b.place(0,.02,-.025);b.box(.44,.35,.30,HA);
      b.place(0,.02,.13);b.box(.397,.307,.035,HA);
      b.place(-.018,.034,.153);b.box(.344,.257,.016,12); // unlit black glass
      for(const s of[-1,1]){b.place(.187,.075+s*.06,.16);b.cylinder(6,.019,.019,.024,HB,{capBottom:true});}
      for(let i=0;i<5;i++){b.place(-.115+i*.055,.025,-.18);b.box(.025,.20,.012,12);}
      b.place(0,-.185,-.03);b.cylinder(6,.052,.04,.075,5);
      b.identity();b.limb([.14,.193,-.06],[.21,.35,-.10],.008,.006,5,4);
      for(const r of screenRects(R.fit.screen)){
        const x0=-.184+r.x*.0103,x1=x0+r.w*.0103-.0008,y1=.154-r.y*.0103,y0=y1-.0095;
        b.identity();b.quadN([x0,y0,.164],[x1,y0,.164],[x1,y1,.164],[x0,y1,.164],[0,0,1],HG,15);
      }
    });
  },
  // the windbreaker's hood, drawstrings pulled tight
  hood(R) {
    // Waxed storm hood. Recessed brow, scarf up to the nose and a separate brim.
    part(R,R.nodes.head,b=>{
      b.identity();
      lathe(b,[[.146,-.19],[.138,-.10],[.152,.055],[.132,.125],[.075,.169],[0,.18]],12,HA,{phase:PI/12});
      b.place(0,-.008,.122,.075); b.taper(.152,.065,.187,.076,.087,KIND.ROCK);
      b.place(0,.068,.134,.09); b.box(.202,.018,.093,HA);
      b.place(0,-.069,.12,.17); b.taper(.211,.077,.188,.09,.079,HA);
      for(const s of [-1,1]){
        b.place(.045*s,.019,.164,0,0,.08*s); b.box(.044,.008,.008,HB);
        b.identity();
        b.limb([.094*s,-.056,.139],[.081*s,-.187,.154],.005,.004,HB,4);
        b.place(.081*s,-.19,.154); b.box(.013,.025,.014,KIND.METAL);
      }
    });
  },

  // Taiga: a fur drum, flaps down, the front folded up, a badge
  ushanka(R) {
    face(R);
    part(R, R.nodes.head, (b) => {
      b.place(0, 0.065, -0.005, 0, PI / 8, 0); b.cylinder(8, 0.155, 0.145, 0.14, HA, { capTop: false });
      b.place(0, 0.205, -0.005, 0, PI / 8, 0); b.cone(8, 0.145, 0.035, HA, { capBottom: false });
      b.place(0, 0.135, 0.135, -0.2, 0, 0); b.box(0.3, 0.115, 0.05, HA); // front flap, folded up
      for (const s of [-1, 1]) { b.place(s * 0.15, -0.02, -0.005, 0, 0, s * 0.1); b.box(0.046, 0.19, 0.145, HA); } // ear flaps
      b.place(0, 0.045, -0.142, 0.15, 0, 0); b.box(0.28, 0.12, 0.046, HA); // back flap
      b.place(0, 0.14, 0.163, PI / 2 - 0.2, 0, 0); b.cone(5, 0.034, 0.02, HB, { phase: PI / 2 }); // badge
    });
  },

  // the Zone: a rubber helmet-mask, round glowing lenses, a filter can
  gasmask(R) {
    part(R, R.nodes.head, (b) => {
      b.identity();
      lathe(b, [[0, -0.155], [0.098, -0.135], [0.13, -0.06], [0.137, 0.04], [0.122, 0.13], [0.072, 0.19], [0, 0.206]], 8, HA, { phase: PI / 8 });
      for (const s of [-1, 1]) {
        b.place(s * 0.053, 0.035, 0.108, PI / 2, 0, 0); b.cylinder(7, 0.047, 0.044, 0.034, KIND.METAL, { capTop: false }); // rims
        b.place(s * 0.053, 0.035, 0.132, PI / 2, 0, 0); b.cylinder(7, 0.039, 0.039, 0.006, HG); // the glass
      }
      b.place(0, -0.07, 0.11, PI / 2 + 0.55, 0, 0); b.cylinder(8, 0.036, 0.036, 0.05, HA); // valve
      b.place(0, -0.095, 0.145, PI / 2 + 0.55, 0, 0); b.cylinder(8, 0.06, 0.06, 0.085, KIND.METAL, { capBottom: true }); // filter
      for (const s of [-1, 1]) { b.identity(); b.limb([s * 0.125, 0.09, 0.02], [s * 0.1, 0.13, -0.11], 0.014, 0.014, HA, 3); } // straps
    });
  },

  // Halloween: a carved pumpkin, a candle inside
  pumpkin(R) {
    part(R, R.nodes.head, (b) => {
      b.place(0, 0.005, 0.005);
      lathe(b, [[0, -0.13], [0.12, -0.112], [0.195, -0.052], [0.212, 0.022], [0.188, 0.095], [0.11, 0.14], [0, 0.146]], 16, HA, { ribN: 8, amp: 0.06, phase: PI / 2, hide: 5 });
      b.place(0.0, 0.135, 0.0, 0.18, 0, 0.22); b.cylinder(5, 0.026, 0.017, 0.085, KIND.LEAF);
      b.place(0.035, 0.155, 0.012, 0, 0.4, 1.15); b.cone(3, 0.022, 0.075, KIND.LEAF);
      // the carving faces out of the front lobe: two eyes, a nose, a grin with two teeth
      const carve = (x, y, ry, pts) => {
        const z = Math.sqrt(Math.max(0, 0.226 * 0.226 - x * x)) + 0.002;
        b.place(x, y, z, 0, ry, 0);
        for (let i = 0; i + 2 < pts.length; i += 3) b.triN(pts[i], pts[i + 1], pts[i + 2], [0, 0, 1], HG);
      };
      for (const s of [-1, 1]) carve(s * 0.072, 0.045, s * 0.33, [[-0.035, -0.022, 0], [0.035, -0.022, 0], [s * 0.012, 0.042, 0]]);
      carve(0, -0.005, 0, [[-0.016, -0.012, 0], [0.016, -0.012, 0], [0, 0.016, 0]]);
      // the grin: three pieces round the lobe, the gaps between them are the teeth.
      // each piece: left edge (centre eL, height hL) → right edge (eR, hR)
      const grin = (xc, yc, w, eL, hL, eR, hR) => {
        const BL = [-w / 2, eL - hL / 2, 0], BR = [w / 2, eR - hR / 2, 0], TR = [w / 2, eR + hR / 2, 0], TL = [-w / 2, eL + hL / 2, 0];
        carve(xc, yc, Math.asin(clamp(xc / 0.22, -1, 1)), [BL, BR, TR, BL, TR, TL]);
      };
      grin(-0.084, -0.05, 0.064, 0.014, 0.024, -0.004, 0.04);
      grin(0, -0.062, 0.07, 0, 0.042, 0, 0.042);
      grin(0.084, -0.05, 0.064, -0.004, 0.04, 0.014, 0.024);
    });
  },

  // Anime: waist-long straight hair — a blunt fringe, locks framing the face, an ahoge, a bow at the back. The
  // long fall down the back hangs from the chest (it follows the body, not every turn of the head), clear of
  // whatever is already on the back: a collar, a backpack, a tank
  animehair(R) {
    animeFace(R);
    const n = R.nodes;
    part(R, n.head, (b) => {
      // the crown: tipped back, so it sits high on the forehead and low on the nape
      b.place(0, 0, 0, -0.42, 0, 0);
      lathe(b, [[0.128, -0.02], [0.139, 0.04], [0.134, 0.1], [0.11, 0.148], [0.066, 0.18], [0, 0.192]], 12, HA, { phase: PI / 12 });
      b.place(0, -0.13, -0.1); b.taper(0.2, 0.09, 0.25, 0.13, 0.19, HA); // the back of the head
      // the fringe: blunt, a little ragged, short over the eyes
      for (const [a, h] of [[-0.92, 0.1], [-0.6, 0.078], [-0.3, 0.06], [0, 0.064], [0.3, 0.058], [0.6, 0.076], [0.92, 0.1]]) {
        spike(b, Math.sin(a) * 0.121, 0.068 - Math.abs(a) * 0.015, Math.cos(a) * 0.121, PI - a, 2.98, 0.031, h, HA, 4);
      }
      // locks framing the face, down to the collarbones (forward, over whatever is worn)
      const fz = Math.max(0.112, reach(R, n.chest, 0.3, 0.62, 1)) + 0.012 - 0.02; // (head space: the head sits 2 cm forward)
      for (const s of [-1, 1]) {
        b.identity();
        b.limb([s * 0.11, 0.035, 0.05], [s * 0.124, -0.13, fz + 0.01], 0.034, 0.027, HA, 5);
        b.limb([s * 0.124, -0.13, fz + 0.01], [s * 0.13, -0.29, fz + 0.045], 0.027, 0.014, HA, 5);
        spike(b, s * 0.13, -0.286, fz + 0.045, PI, PI - 0.12, 0.014, 0.05, HA, 4);
      }
      // the ahoge
      b.identity();
      b.limb([0, 0.158, 0.012], [0.012, 0.232, 0.042], 0.013, 0.008, HA, 4);
      b.limb([0.012, 0.232, 0.042], [0.04, 0.25, 0.09], 0.008, 0.003, HA, 4);
      // the bow at the back
      b.place(0, 0.075, -0.168); b.box(0.042, 0.036, 0.03, HB);
      for (const s of [-1, 1]) {
        b.place(s * 0.064, 0.088, -0.164, 0, -s * 0.25, s * 0.32, 1, 0.72, 0.42); b.octa(0.07, 0.05, HB);
        b.place(s * 0.028, -0.04, -0.172, -0.12, 0, s * 0.2); b.taper(0.045, 0.012, 0.028, 0.012, 0.11, HB);
      }
    });
    // the long fall, to the waist
    const back = Math.max(0.112, reach(R, n.chest, -0.2, 0.62, -1), reach(R, n.hips, -0.08, 0.7, -1)) + 0.012;
    const zc = -(back + 0.025);
    part(R, n.chest, (b) => {
      b.place(0, -0.06, zc); b.taper(0.38, 0.064, 0.3, 0.07, 0.535, HA);
      b.place(0, 0.47, zc); b.taper(0.3, 0.07, 0.25, 0.1, 0.195, HA, -0.135 - zc); // up to the back of the head
      // strands down the back of it
      b.identity();
      for (const f of [-0.75, -0.25, 0.28, 0.76]) {
        b.limb([f * 0.125, 0.655, -0.184], [f * 0.15, 0.47, zc - 0.034], 0.015, 0.017, HA, 3);
        b.limb([f * 0.15, 0.47, zc - 0.034], [f * 0.19, -0.035, zc - 0.031], 0.017, 0.02, HA, 3);
      }
      // the ends: a ragged edge, longest in the middle
      for (let i = 0; i < 7; i++) {
        const x = -0.165 + i * 0.055;
        spike(b, x, -0.05, zc - 0.004, x < 0 ? -0.5 : 0.5, PI - Math.abs(x) * 0.5, 0.034, 0.075 + 0.05 * (1 - Math.abs(x) / 0.165) + 0.025 * (((i * 5) % 3) / 2), HA, 4);
      }
    });
  },
  // Furry: a white cat face — ears on their own bones (they twitch), eyes on theirs (they blink), pink blush,
  // a little pink nose and a smug ":3"
  boykisser(R) {
    const n = R.nodes;
    part(R, n.head, (b) => {
      b.place(0, 0, 0.004, 0, 0, 0, 1.12, 1, 1);
      lathe(b, [[0, -0.128], [0.06, -0.118], [0.098, -0.085], [0.118, -0.03], [0.122, 0.03], [0.112, 0.085], [0.084, 0.128], [0.042, 0.15], [0, 0.155]], 12, HA, { phase: PI / 12 });
      // fluffy cheeks, a tuft on top
      for (const s of [-1, 1]) {
        for (const [y, tl, h] of [[-0.025, 1.9, 0.045], [-0.065, 2.3, 0.04], [0.02, 1.5, 0.035]]) tuft(b, s * 0.124, y, 0.02, s * (PI / 2 + 0.15), tl, 0.045, h, HA);
      }
      for (const [x, tl] of [[0, 0.35], [-0.035, 0.65], [0.035, 0.6]]) tuft(b, x, 0.142, 0.03, PI, tl, 0.035, 0.05, HA);
      // blush, nose, the ":3"
      for (const s of [-1, 1]) { b.place(s * 0.085, -0.052, 0.095, 0, s * 0.72, 0, 1, 0.6, 0.3); b.octa(0.03, 0.03, HB); }
      b.place(0, -0.044, 0.124, 0.3, 0, 0, 1, 0.75, 0.6); b.octa(0.012, 0.01, HB);
      for (const s of [-1, 1]) {
        b.place(s * 0.0065, -0.064, 0.121, 0, 0, s * 0.62); b.box(0.016, 0.0045, 0.006, KIND.ROCK);
        b.place(s * 0.019, -0.064, 0.118, 0, s * 0.3, -s * 0.62); b.box(0.016, 0.0045, 0.006, KIND.ROCK);
      }
    });
    // the eyes (they blink: their bone squashes)
    const eyes = node(R, 'eyes', n.head, 0, -0.012, 0);
    part(R, eyes, (b) => {
      for (const s of [-1, 1]) {
        const x = s * 0.05, a = s * 0.36;
        b.place(x, 0, 0.104, PI / 2, a, 0, 1, 1, 1.3); b.cylinder(8, 0.026, 0.026, 0.013, KIND.ROCK);
        b.place(x + 0.01, 0.013, 0.118, 0, a, 0, 1, 1, 0.5); b.octa(0.009, 0.009, KIND.BONE);
        b.place(x - 0.008, -0.012, 0.117, 0, a, 0, 1, 1, 0.5); b.octa(0.005, 0.005, KIND.BONE);
      }
    });
    // the ears (they twitch: their bones turn)
    for (const s of [-1, 1]) {
      const ear = node(R, s < 0 ? 'earL' : 'earR', n.head, s * 0.072, 0.112, -0.005);
      part(R, ear, (b) => {
        b.place(0, 0, 0, 0.1, 0, -s * 0.3, 1, 1, 0.5); b.cone(4, 0.066, 0.15, HA, { phase: PI / 4 });
        b.place(0, 0.012, 0.016, 0.1, 0, -s * 0.3, 0.68, 0.78, 0.28); b.cone(4, 0.066, 0.15, HB, { phase: PI / 4 });
        for (const [x, y] of [[-s * 0.01, 0.05], [s * 0.01, 0.07]]) spike(b, x, y, 0.024, PI, 0.55, 0.012, 0.045, HA, 3); // fur in the ear
      });
    }
  },

  // The Stray's muzzle (3.0t; the id is still 'strayhead'): a dog's head made into a mask — the hide over the
  // skull, the long grey muzzle with its dried teeth, the ears hanging on their own bones (poseFur twitches them),
  // a strap at the back, and the wearer's own eyes in two holes. The skin of the Дворняжка, worn.
  strayhead(R) {
    const n = R.nodes;
    const rnd = new RNG(58);
    const r = () => rnd.next();
    part(R, n.head, (b) => {
      b.place(0, 0.02, -0.01); b.rock(0.138, r, HA, 0.16, 0.92); // the hide over the skull
      b.place(0, 0.055, 0.07, 0, 0, 0, 1.15, 0.5, 0.9); b.rock(0.07, r, HA, 0.18, 0.7); // the brow
      // the muzzle: long, narrowing, a little down, bare along the bridge
      b.place(0, -0.035, 0.08, PI / 2 - 0.16, 0, 0); b.taper(0.135, 0.11, 0.065, 0.058, 0.22, HA);
      b.place(0, -0.01, 0.13, PI / 2 - 0.24, 0, 0); b.taper(0.07, 0.03, 0.04, 0.02, 0.15, HB);
      b.place(0, -0.065, 0.31); b.octa(0.03, 0.023, KIND.ROCK); // the nose, dry
      // the teeth along the lip, yellow and uneven; the jaw is gone — it is a mask
      for (let i = 0; i < 5; i++) for (const s of [-1, 1]) spike(b, s * (0.045 - i * 0.005), -0.085, 0.12 + i * 0.035, 0, PI, 0.007, 0.018 + (i === 0 ? 0.02 : 0), KIND.BONE, 3);
      // the eye holes, and the wearer's eyes in them
      for (const s of [-1, 1]) {
        b.place(s * 0.05, 0.015, 0.118, 0, s * 0.4, 0, 1, 0.75, 0.5); b.octa(0.026, 0.02, KIND.ROCK);
        b.place(s * 0.048, 0.015, 0.11, 0, s * 0.4, 0, 1, 0.8, 0.5); b.octa(0.012, 0.009, KIND.BONE);
      }
      // the hide hangs down over the neck and the shoulders, ragged
      for (let i = 0; i < 9; i++) {
        const a = PI + (i / 8 - 0.5) * 3.4;
        spike(b, Math.sin(a) * 0.12, -0.08, Math.cos(a) * 0.1, a, PI - 0.25, 0.04, 0.08 + r() * 0.07, HA, 3);
      }
      // the strap round the back of the head, and mange on the crown
      b.place(0, -0.01, -0.02, 0.15, 0, 0); b.cylinder(8, 0.142, 0.142, 0.025, HB, { capTop: false });
      b.place(0.04, 0.12, -0.03, 0.3, 0, 0); b.box(0.06, 0.004, 0.05, HB);
    });
    // the ears, hanging: one of them torn
    for (const s of [-1, 1]) {
      const ear = node(R, s < 0 ? 'earL' : 'earR', n.head, s * 0.088, 0.075, -0.02);
      part(R, ear, (b) => {
        b.place(0, 0, 0, 0, 0, s * 0.4); b.taper(0.075, 0.025, 0.05, 0.012, -0.18, HA);
        b.place(0, -0.01, 0.012, 0, 0, s * 0.4); b.taper(0.048, 0.004, 0.03, 0.004, -0.14, HB);
        if (s > 0) { b.place(s * 0.08, -0.14, 0, 0, 0, s * 0.4); b.box(0.03, 0.04, 0.03, KIND.ROCK); }
      });
    }
  },

  // Leshy (shop): a lumpy head of moss, antlers of dead branches, green fire for eyes, a beard of moss
  leshyhead(R) {
    const rnd = new RNG(911);
    part(R, R.nodes.head, (b) => {
      b.place(0, 0.0, 0); b.rock(0.155, () => rnd.next(), HA, 0.22, 1.0);
      b.place(0.02, 0.095, -0.035); b.rock(0.1, () => rnd.next(), HA, 0.3, 0.8);
      b.place(-0.07, -0.02, 0.07); b.rock(0.07, () => rnd.next(), HA, 0.3, 0.9);
      // deep sockets, and the light in them
      for (const s of [-1, 1]) {
        b.place(s * 0.052, 0.005, 0.135, 0, s * 0.3, 0, 1, 0.75, 0.5); b.octa(0.034, 0.03, KIND.ROCK);
        b.place(s * 0.052, 0.005, 0.15, 0, s * 0.3, 0, 1, 0.7, 0.5); b.octa(0.018, 0.016, HG);
      }
      // antlers: dry branches, forking
      for (const s of [-1, 1]) {
        b.identity();
        const A = [s * 0.07, 0.11, -0.02], B = [s * 0.16, 0.3, -0.06], C = [s * 0.14, 0.45, -0.03], D = [s * 0.27, 0.39, -0.1], M = [s * 0.12, 0.23, -0.045], E = [s * 0.07, 0.36, 0.05];
        b.limb(A, B, 0.02, 0.014, KIND.BARK, 4);
        b.limb(B, C, 0.014, 0.006, KIND.BARK, 4);
        b.limb(B, D, 0.012, 0.005, KIND.BARK, 4);
        b.limb(M, E, 0.011, 0.005, KIND.BARK, 4);
      }
      // a beard of moss
      for (let i = 0; i < 7; i++) {
        const a = (i / 6 - 0.5) * 1.7;
        spike(b, Math.sin(a) * 0.11, -0.085, Math.cos(a) * 0.1, PI - a, PI - 0.15, 0.024, 0.13 + 0.07 * (i % 2), HA, 4);
      }
      // leaves caught in it
      for (const [x, y, z, r] of [[0.1, 0.07, 0.08, 0.5], [-0.11, 0.1, 0.03, -0.8], [0.05, 0.15, 0.06, 1.4]]) {
        b.place(x, y, z, 0.4, r, 0.6, 1, 0.25, 0.6); b.octa(0.03, 0.03, KIND.LEAF);
      }
    });
  },

  // Plague doctor (shop): a leather mask with a long beak and round glass eyes, under a wide-brimmed hat
  plaguemask(R) {
    part(R, R.nodes.head, (b) => {
      b.identity();
      lathe(b, [[0, -0.15], [0.086, -0.13], [0.118, -0.06], [0.124, 0.02], [0.112, 0.09], [0.075, 0.135], [0, 0.15]], 10, HA, { phase: PI / 10 });
      b.place(0, -0.03, 0.095, PI / 2 + 0.22, 0, 0, 1, 1, 0.82); b.cone(6, 0.06, 0.26, HA, { phase: PI / 6 }); // the beak
      b.identity(); b.limb([0, 0.0, 0.12], [0, -0.085, 0.33], 0.006, 0.004, KIND.ROCK, 3); // its seam
      for (const s of [-1, 1]) {
        b.place(s * 0.05, 0.03, 0.1, PI / 2, s * 0.38, 0); b.cylinder(8, 0.034, 0.034, 0.022, KIND.METAL, { capTop: false }); // brass rims
        b.place(s * 0.05, 0.03, 0.106, PI / 2, s * 0.38, 0); b.cylinder(8, 0.028, 0.028, 0.01, KIND.EYE); // the glass
      }
      // the hat
      b.place(0, 0.11, -0.005, -0.05, 0, 0); b.cylinder(14, 0.25, 0.25, 0.016, HB, { capBottom: true });
      b.place(0, 0.124, -0.005, -0.05, 0, 0); b.cylinder(10, 0.13, 0.12, 0.13, HB);
      b.place(0, 0.128, -0.005, -0.05, 0, 0); b.cylinder(10, 0.132, 0.13, 0.03, KIND.ROCK);
      // the hood under it, down the back of the neck
      b.place(0, -0.21, -0.03); b.taper(0.28, 0.24, 0.25, 0.22, 0.17, HA);
    });
  },

  // Cosmonaut (shop): a big white helmet, a gold sun visor (a light of its own), a red stripe
  helmet(R) {
    part(R, R.nodes.head, (b) => {
      b.identity();
      lathe(b, [[0.15, -0.2], [0.162, -0.17], [0.178, -0.08], [0.185, 0.02], [0.17, 0.11], [0.12, 0.17], [0, 0.195]], 12, HA, { phase: PI / 12 });
      b.place(0, -0.215, 0, 0, PI / 12, 0); b.cylinder(12, 0.16, 0.152, 0.04, KIND.METAL, { capBottom: true }); // the neck ring
      b.place(0, -0.005, 0.1, PI / 2, 0, 0, 1, 1, 0.8);
      lathe(b, [[0.14, 0], [0.132, 0.045], [0.095, 0.085], [0.0, 0.104]], 12, HG); // the visor
      b.place(0, 0.142, 0.118, -0.78, 0, 0); b.box(0.17, 0.036, 0.014, KIND.EFFIGY); // СССР
      for (const s of [-1, 1]) {
        b.place(s * 0.18, 0.04, 0.03, 0, 0, s * PI / 2); b.cylinder(8, 0.026, 0.026, 0.03, KIND.METAL, { y0: -0.01 }); // lamps
        b.place(s * 0.19, 0.04, 0.03, 0, 0, s * PI / 2); b.cylinder(8, 0.02, 0.02, 0.012, KIND.EYE, { y0: 0.012 });
      }
    });
  },

  // Keanu: shoulder-length dark hair with a centre parting, and the beard of a man who has been
  // awake since Tuesday. The hair falls behind whatever is worn (reach() keeps it off a backpack).
  keanuhair(R) {
    face(R);
    const n = R.nodes;
    part(R, n.head, (b) => {
      // the crown, flatter than the anime one and parted: two falls left and right of the middle
      b.place(0, 0.01, -0.008);
      lathe(b, [[0.122, -0.01], [0.132, 0.045], [0.126, 0.1], [0.1, 0.142], [0.055, 0.166], [0, 0.172]], 10, HA, { phase: PI / 10 });
      for (const s of [-1, 1]) { // the two curtains off the parting, back over the ears
        b.identity();
        b.limb([s * 0.02, 0.155, 0.07], [s * 0.115, 0.06, 0.055], 0.035, 0.03, HA, 4);
        b.limb([s * 0.115, 0.06, 0.055], [s * 0.128, -0.08, 0.01], 0.03, 0.024, HA, 4);
      }
      // down the back to the shoulders, clear of the chest's load
      const bz = -(Math.max(0.13, reach(R, n.chest, 0.1, 0.6, -1)) + 0.015) + 0.02;
      b.place(0, -0.16, bz + 0.05, 0.06, 0, 0); b.taper(0.21, 0.07, 0.17, 0.055, 0.3, HA);
      for (const s of [-1, 1]) { // ends, a little ragged
        spike(b, s * 0.07, -0.3, bz + 0.055, PI + s * 0.2, PI - 0.1, 0.026, 0.07, HA, 4);
      }
      // the beard: jaw and chin, kept short (accent dye)
      b.place(0, -0.115, 0.045, 0.25, 0, 0); b.taper(0.15, 0.1, 0.11, 0.07, 0.075, HB);
      for (const s of [-1, 1]) { b.place(s * 0.085, -0.075, 0.035, 0, s * 0.4, s * 0.15); b.box(0.035, 0.085, 0.09, HB); }
      b.place(0, -0.062, 0.1); b.box(0.085, 0.018, 0.02, HB); // the moustache shading the mouth
    });
  },

  // Pigeon (2.1t): a city pigeon's skull — bead eye, pale cere, a neck that shifts colour — with the
  // doctor's head mirror strapped over the crown. The skull sits on its own bone: a pigeon's head
  // bobs against the body and jerks around to look at things (poseFur drives it).
  pigeonhead(R) {
    const n = R.nodes;
    const ph = node(R, 'phead', n.head, 0, 0, 0);
    part(R, ph, (b) => {
      b.identity();
      lathe(b, [[0, -0.135], [0.062, -0.122], [0.094, -0.078], [0.106, -0.02], [0.1, 0.045], [0.078, 0.095], [0.048, 0.124], [0, 0.134]], 10, HA, { phase: PI / 10 });
      // the beak, and the soft pale cere over its base
      b.place(0, -0.018, 0.082, PI / 2 + 0.16, 0, 0, 1, 1, 0.9); b.cone(4, 0.028, 0.1, KIND.BONE, { phase: PI / 4 });
      b.place(0, 0.004, 0.084); b.octa(0.031, 0.021, KIND.BONE);
      for (const s of [-1, 1]) { b.place(s * 0.012, 0.018, 0.09); b.octa(0.007, 0.005, KIND.ROCK); } // nostrils
      b.identity(); b.limb([0, -0.026, 0.092], [0, -0.036, 0.14], 0.004, 0.003, KIND.ROCK, 3); // the bill's seam
      // the throat and neck: the lower half of the skull in the iridescent colour, a ruff of feathers
      // where it meets the coat's collar, and a few feathers down the back of the head
      lathe(b, [[0, -0.142], [0.072, -0.13], [0.1, -0.086], [0.108, -0.035]], 10, HB, { phase: PI / 10 });
      for (let i = 0; i < 7; i++) {
        const a = -PI / 2 + (i / 6 - 0.5) * 2.1;
        spike(b, Math.cos(a) * 0.062, -0.1, 0.012 + Math.sin(a) * 0.058, a + PI / 2, 2.35, 0.02, 0.06, HA, 3);
      }
      for (const s2 of [-1, 1]) spike(b, s2 * 0.03, -0.06, -0.095, PI - s2 * 0.4, PI - 0.35, 0.018, 0.075, HA, 3);
      // the head mirror: a band round the crown (a wall, not a lid), the disc over the forehead
      b.place(0, 0.078, -0.004, 0, PI / 10, 0); b.cylinder(12, 0.106, 0.103, 0.026, HB, { capTop: false });
      b.place(0, 0.062, 0.106, PI / 2 - 0.28, 0, 0); b.cylinder(10, 0.044, 0.042, 0.018, KIND.METAL);
      b.place(0, 0.066, 0.124, PI / 2 - 0.28, 0, 0); b.cylinder(10, 0.031, 0.031, 0.006, KIND.EYE);
      b.identity(); b.limb([0, 0.05, 0.126], [0, 0.02, 0.13], 0.006, 0.005, KIND.METAL, 3); // its arm
    });
    // the eye: a glass bead on each side of the skull (it blinks: see poseFur)
    const eyes = node(R, 'eyes', ph, 0, 0.008, 0.036);
    part(R, eyes, (b) => {
      for (const s of [-1, 1]) {
        b.place(s * 0.088, 0, 0.026, 0, -s * 0.4, -s * (PI / 2 - 0.3), 1, 1, 1.15); b.cylinder(8, 0.03, 0.03, 0.014, KIND.EYE);
        b.place(s * 0.092, 0, 0.031, 0, -s * 0.4, -s * (PI / 2 - 0.3), 0.6, 0.9, 0.6); b.octa(0.014, 0.014, KIND.ROCK);
      }
    });
  },
};

// ---------------- dyes ----------------
// the hex is used as-is (the renderers output linear values straight to the screen), so the cloth on the
// plate matches the swatch you picked
export function dyeColors(fit, out = null) {
  const o = out || [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()];
  const hex = [fit.hc[0], fit.hc[1], fit.bc[0], fit.bc[1]];
  for (let i = 0; i < 4; i++) o[i].setHex(parseInt(hex[i].slice(1), 16), THREE.LinearSRGBColorSpace);
  return o;
}

// Overlays follow each garment's attachment points. Keep the underlying collision
// profile, animated ears, coats, articulated tail and custom screen intact.
function fieldTailoring(R) {
  const id=R.fit.body;
  const n=R.nodes;
  const m=KIND.METAL, dark=KIND.ROCK;
  const soft=['tulup','fluffy','scarecrow','ghillie','bigtee'].includes(id);
  const rescue=['hazmat','spacesuit','doctorcoat'].includes(id);
  const rigged=['jacket','plaguecoat','keanusuit','hazmat','spacesuit'].includes(id);
  const z=Math.max(.133,reach(R,n.chest,.1,.4,1)+.006);
  part(R,n.chest,b=>{
    if(rigged){
      // Split webbing, climbing belt and two brass sliders.
      for(const s of [-1,1]){
        b.place(.117*s,.353,z,.012,0,-s*.13); b.box(.039,.402,.021,dark);
        b.place(.113*s,.315,z+.015); b.box(.055,.042,.016,m);
        b.place(.113*s,.315,z+.024); b.box(.039,.021,.008,dark);
      }
      b.place(0,.111,0); b.box(.388,.068,z*2+.03,dark);
      b.place(0,.111,z+.019); b.box(.083,.055,.021,m);
      b.place(0,.111,z+.032); b.box(.054,.028,.007,dark);
    }
    if(id==='jacket'||id==='tulup'||id==='bigtee'){
      // Folded storm flap, radio purse, snap closures and a cloth name tape.
      b.place(0,.244,z); b.box(.026,.51,.008,BA);
      for(let j=0;j<5;j++){b.place(0,.19+.069*j,z+.005);b.box(.012,.012,.007,m);}
      for(const s of [-1,1]){
        b.place(s*.106,.226,z+.018); b.taper(.124,.044,.114,.048,.095,BA);
        b.place(s*.106,.315,z+.045,.18); b.box(.127,.042,.014,BB);
        b.place(s*.106,.309,z+.055);b.box(.014,.014,.006,m);
      }
      b.place(-.1,.401,z+.02);b.box(.113,.023,.013,KIND.BONE);
    }
    if(id==='ghillie'||id==='scarecrow'||id==='plaguecoat'){
      // Uneven ragged mantle cut away at the sternum.
      for(let j=0;j<17;j++){
        const a=j*2*PI/17, x=Math.sin(a),q=Math.cos(a);
        b.identity();b.limb([.105*x,.545,.096*q],[.32*x,.3+.11*Math.cos(4*a),.212*q],.066,.006,j%4?BA:BB,4);
      }
    }
    if(rescue){
      b.place(-.083,.379,z+.033); b.box(.143,.121,.046,BB);
      b.place(-.083,.387,z+.061); b.box(.107,.048,.012,dark);
      for(let i=0;i<4;i++){b.place(-.122+i*.026,.388,z+.07);b.box(.012,.027,.008,i===3?m:KIND.BONE);}
      for(const s of [-1,1]){
        b.place(s*.117,.216,z+.029);b.box(.103,.111,.066,BA);
        b.place(s*.117,.24,z+.065);b.box(.105,.026,.012,BB);
      }
    }
    if(['seifuku','fluffy','keanusuit','doctorcoat'].includes(id)){
      // Leather cross-body dispatch case.
      b.identity();b.limb([-.16,.52,z],[.191,.046,z+.03],.027,.023,KIND.WOOD,5);
      b.place(.159,.066,z+.02,0,.32,.11);b.box(.208,.178,.08,KIND.WOOD);
      b.place(.169,.117,z+.053,0,.32,.11);b.box(.214,.073,.03,BB);
      b.place(.173,.084,z+.071,0,.32,.11);b.box(.034,.039,.017,m);
    }
    if(id==='spacesuit'||id==='hazmat'){
      for(const s of [-1,1]){
        b.place(.229*s,.05,-.149);b.cylinder(8,.078,.073,.42,BB);
        b.place(.229*s,.485,-.149);b.cylinder(8,.05,.033,.06,m);
      }
    }
  });
  limbs(R,{
    upper(b,s){
      if(id==='bigtee'&&s>0)return;
      b.place(s*.017,-.136,.01,.05,0,s*.13);
      b.cylinder(7,.078,.081,.052,soft?BB:dark);
      b.place(.021*s,-.169,.01,.05,0,s*.13);b.cylinder(7,.077,.079,.014,rescue?KIND.BONE:BB);
      if(soft){b.place(s*.031,-.018,.006);b.octa(.091,.087,BA);}
    },
    fore(b,s){
      if(id==='bigtee')return;
      b.place(0,-.259,.055,-.2);b.cylinder(7,.056,.055,.044,BB);
    },
    shin(b,s){
      if(id==='bigtee')return;
      b.place(.006*s,-.039,.061);b.taper(.104,.04,.119,.047,.107,rigged?dark:BA);
      b.place(.006*s,-.012,.084,.06);b.box(.074,.012,.012,rigged?BB:dark);
    }
  });
}

function headDetails(R) {
  const id=R.fit.head, m=KIND.METAL,dark=KIND.ROCK;
  part(R,R.nodes.phead||R.nodes.head,b=>{
    if(id==='hood'||id==='ushanka'||id==='gasmask'){
      // Elastic lamp band, a lathed reflector and a hooded lens.
      b.place(0,.074,0);b.cylinder(12,.157,.157,.043,dark,{capTop:false});
      b.place(0,.101,.144);b.box(.103,.062,.047,HA);
      b.place(0,.103,.155,PI/2);b.cylinder(10,.035,.038,.031,m);
      b.place(0,.103,.187,PI/2);b.cylinder(10,.029,.028,.006,HB);
    }else if(id==='screen'){
      for(let i=0;i<7;i++){
        b.place(.17,.124-.032*i,.176);b.box(.024,.009,.009,KIND.METAL);
      }
      b.place(-.125,.196,-.03);b.box(.112,.034,.127,HA);
      b.identity();b.limb([-.134,.202,-.027],[-.256,.337,-.104],.009,.005,m,6);
    }else if(id==='leshyhead'||id==='pumpkin'){
      for(let j=-3;j<=3;j++){
        const v=Math.abs(j);
        b.identity();b.limb([.054*j,.072,.062],[.087*j,.268+.044*Math.cos(5*j),-.079],.028,.002,j%2?KIND.WOOD:HA,5);
        if(v>1)b.limb([.07*j,.178,-.014],[.096*j,.194,-.042],.009,.001,KIND.BONE,4);
      }
    }else if(id==='helmet'||id==='plaguemask'){
      for(const s of [-1,1]){
        const x=s*(id==='helmet'?.182:.129);
        b.place(x,-.011,0,0,0,-s*PI/2);b.cylinder(10,.066,.059,.034,m);
        b.place(x+s*.034,-.011,0,0,0,-s*PI/2);b.cylinder(10,.043,.039,.008,HB);
        for(let i=0;i<4;i++){b.place(.032*s,-.028-i*.01,.137+i*.039);b.octa(.007,.007,m);}
      }
    }else{
      // Layered scarf and trailing end. The bird has a brass keeper, the two
      // animal masks have ear tags, the human haircuts have a communications set.
      for(let i=0;i<3;i++){
        b.place(0,-.176+.028*i,0,.05,0,.12-.09*i);b.cylinder(9,.165-.007*i,.16-.007*i,.039,i===1?HA:HB);
      }
      b.place(-.093,-.247,.151,.02,0,-.19);b.box(.074,.19,.018,HB);
      if(id==='pigeonhead'){
        b.place(.098,-.128,.128);b.box(.05,.037,.018,m);
      }else if(id==='boykisser'||id==='strayhead'){
        b.place(-.144,.109,.064,0,0,.16);b.box(.044,.07,.012,m);
        b.place(-.144,.118,.074);b.box(.032,.009,.009,HA);
      }else{
        b.place(-.14,-.013,.003);b.box(.051,.128,.108,dark);
        b.identity();b.limb([-.15,-.045,.025],[-.059,-.075,.142],.007,.006,m,5);
        b.place(-.052,-.076,.139);b.box(.035,.024,.021,dark);
      }
    }
  });
}

export function buildSurvivor(fitIn = null) {
  const fit = cleanFit(fitIn);
  const R = makeRig('survivor:' + shapeKey(fit));
  R.root.rotation.order = 'YXZ'; // turn first, then (when dead) tip over
  R.fit = fit;
  const N = (name, parent, x, y, z) => node(R, name, parent, x, y, z);
  const hips = N('hips', null, 0, 0.94, 0);
  const chest = N('chest', hips, 0, 0.06, 0);
  N('head', chest, 0, 0.66, 0.02);
  for (const s of [-1, 1]) {
    const L = s < 0 ? 'L' : 'R';
    const sh = N('sh' + L, chest, s * 0.24, 0.5, 0);
    N('el' + L, sh, s * 0.04, ARM[1], ARM[2]);
    const th = N('th' + L, hips, s * 0.1, -0.08, 0);
    N('kn' + L, th, 0, -0.42, 0.02);
  }
  BODY[fit.body](R);
  fieldTailoring(R);
  HEAD[fit.head](R);
  headDetails(R);
  R.dyes = dyeColors(fit);
  return R;
}


// fur with a life of its own (the boykisser): the tail sways — and now and then wags in fits — the ears
// twitch, the eyes blink. Keeps its own clock on the rig. dt: s, moving: m/s (walking wags harder)
export function poseFur(rig, dt, moving = 0) {
  const n = rig.nodes;
  if (!n.tail0 && !n.earL && !n.eyes && !n.phead) return;
  const F = rig.fur || (rig.fur = { t: Math.random() * 20, ph: 0, earT: [0.8, 1.9], earV: [0, 0], blinkT: 1.5 + Math.random() * 2, blink: 0 });
  F.t += dt;
  if (n.tail0) {
    const wag = Math.max(0, Math.sin(F.t * 0.29) * Math.sin(F.t * 0.13 + 1.3)); // a fit of wagging, now and then
    F.ph += dt * (1.6 + wag * 7 + Math.min(moving, 3) * 1.3);
    const a = 0.2 + wag * 0.32;
    n.tail0.rotation.set(0.28 + Math.sin(F.ph * 0.5) * 0.06, Math.sin(F.ph) * a, 0);
    n.tail1.rotation.set(-0.08, Math.sin(F.ph - 0.6) * a * 0.9, 0);
    n.tail2.rotation.set(-0.12, Math.sin(F.ph - 1.2) * a * 0.8, 0);
    n.tail3.rotation.set(-0.18 + Math.sin(F.ph * 0.7) * 0.12, Math.sin(F.ph - 1.8) * a * 0.75, 0);
  }
  if (n.earL) {
    for (let i = 0; i < 2; i++) {
      F.earT[i] -= dt;
      if (F.earT[i] <= 0) {
        F.earT[i] = 0.9 + Math.random() * 3.6;
        F.earV[i] = 1;
        if (Math.random() < 0.35) F.earV[1 - i] = 1; // both at once: what was that
      }
      F.earV[i] = Math.max(0, F.earV[i] - dt * 4.5);
      const tw = Math.sin(F.earV[i] * PI);
      const e = i === 0 ? n.earL : n.earR;
      e.rotation.set(-0.42 * tw + Math.sin(F.t * 1.3 + i * 2) * 0.03, 0, (i === 0 ? -1 : 1) * 0.3 * tw);
    }
  }
  if (n.phead) {
    // a pigeon's head moves against the body: held still, then thrust forward with each step — and
    // when it stands, it snaps round to look at things in jerks. The tail flicks, the wing feathers
    // ruffle, and now and then the whole bird shrugs.
    const P = rig.pigeon || (rig.pigeon = { ph: 0, scan: 0, to: 0, next: 1.4 + Math.random() * 2, flick: 2 + Math.random() * 3, ruf: 3 + Math.random() * 4, rt: 0 });
    const step = Math.min(moving, 2.2) / 2.2;
    P.ph += dt * (2.2 + step * 4.4);
    const bob = Math.sin(P.ph);
    n.phead.position.z = 0.014 + step * (0.034 * bob + 0.012);
    n.phead.position.y = step * 0.01 * Math.abs(bob);
    n.phead.rotation.x = -step * 0.12 * bob;
    P.next -= dt;
    if (P.next <= 0) { P.next = 1.1 + Math.random() * 2.8; P.to = (Math.random() - 0.5) * 1.6; }
    P.scan += (P.to - P.scan) * Math.min(1, dt * 11);
    n.phead.rotation.y = P.scan * (1 - step);
    if (n.ptail0) {
      P.flick -= dt;
      if (P.flick <= 0) { P.flick = 2.2 + Math.random() * 3.8; P.rt = 1; }
      P.rt = Math.max(0, P.rt - dt * 3);
      const k = Math.sin(P.rt * PI);
      n.ptail0.rotation.set(0.12 + Math.sin(F.t * 1.1) * 0.03 + k * 0.26, Math.sin(F.t * 0.7) * 0.04, 0);
      if (n.ptail1) n.ptail1.rotation.x = k * 0.2;
    }
    if (n.pwingL) {
      P.ruf -= dt;
      if (P.ruf <= 0) { P.ruf = 4 + Math.random() * 6; P.wv = 1; }
      P.wv = Math.max(0, (P.wv || 0) - dt * 2.4);
      const w = Math.sin(P.wv * PI) * 0.55;
      n.pwingL.rotation.set(w * 0.45, 0, w);
      if (n.pwingR) n.pwingR.rotation.set(w * 0.45, 0, -w);
    }
  }
  if (n.eyes) {
    F.blinkT -= dt;
    if (F.blinkT <= 0) {
      F.blinkT = 1.8 + Math.random() * 4;
      F.blink = 1;
    }
    F.blink = Math.max(0, F.blink - dt * 7);
    n.eyes.scale.y = 1 - 0.9 * Math.sin(F.blink * PI);
  }
}

// walk cycle + crouch + lying dead
export function poseSurvivor(rig, phase, speed, crouch, dead) {
  const n = rig.nodes;
  n.ankleL.quaternion.identity();
  n.ankleR.quaternion.identity();
  n.hips.rotation.set(0,0,0);
  n.hips.position.set(0,.94,0);
  if (dead) {
    rig.root.rotation.x = -PI / 2;
    n.hips.position.y = 0.2;
    n.chest.rotation.set(0, 0, 0);
    n.head.rotation.set(0, 0, 0.6);
    n.shL.rotation.set(-2.6, 0, -0.3); n.shR.rotation.set(-0.4, 0, 0.5);
    n.elL.rotation.x = -0.2; n.elR.rotation.x = -0.35;
    n.thL.rotation.set(0.2, 0, 0); n.thR.rotation.set(-0.15, 0, 0);
    n.knL.rotation.set(.4,0,0); n.knR.rotation.set(.1,0,0);
    return;
  }
  rig.root.rotation.x = 0;
  const amp = clamp(speed / 3.2, 0, 1.4);
  const s = Math.sin(phase);
  n.hips.position.y = crouch ? 0.62 : 0.94 - Math.abs(Math.cos(phase)) * 0.03 * amp;
  n.chest.rotation.set(crouch ? 0.55 : 0.08 * amp, 0, 0); // (all three: whatever leans it on top starts from here)
  n.head.rotation.set(crouch ? -0.35 : 0, 0, 0);
  n.thL.rotation.set(s * 0.55 * amp - (crouch ? 1.1 : 0), 0, 0);
  n.thR.rotation.set(-s * 0.55 * amp - (crouch ? 1.1 : 0), 0, 0);
  n.knL.rotation.set(Math.max(0, -s) * 0.7 * amp + (crouch ? 1.6 : 0), 0, 0);
  n.knR.rotation.set(Math.max(0, s) * 0.7 * amp + (crouch ? 1.6 : 0), 0, 0);
  n.shL.rotation.set(-s * 0.45 * amp, 0, -0.06);
  n.shR.rotation.set(s * 0.45 * amp, 0, 0.06);
  // (whole rotations: a reach that turned an elbow round mustn't leave the forearm twisted afterwards)
  n.elL.rotation.set(-0.25 - amp * 0.2, 0, 0);
  n.elR.rotation.set(-0.25 - amp * 0.2, 0, 0);
}

// The opening can seek in either direction. Pose from path distance alone,
// without carrying a spring, a random breathing phase or a previous frame.
export function poseFilmWalk(rig, phase, speed, step = .62) {
  poseSurvivor(rig, phase, 0, false, false);
  const n = rig.nodes;
  const w = clamp(speed / 1.1, 0, 1);
  const run = smoothstep(2.5, 5, speed);
  const swing = Math.cos(phase - .23);
  n.hips.position.set(-.018*w*Math.sin(phase),hipHeight(phase,w,run,0,n.ankleL.userData.sole),0);
  n.hips.rotation.y = .12*w*Math.cos(phase);
  n.chest.rotation.set(.07*w+.21*run,-.21*w*swing,0);
  n.head.rotation.set(-.045*w-.14*run,.09*w*swing,0);
  walkFeet(n,phase,step,w,run,0,0,1);
  const arms = (.31+.47*run)*w*swing;
  n.shL.rotation.x = arms-.1*run;
  n.shR.rotation.x = -arms-.1*run;
  n.elL.rotation.x = -.25-.16*w-1.08*run+.09*arms;
  n.elR.rotation.x = -.25-.16*w-1.08*run-.09*arms;
}

// (4.0) a friend's body as top games move one: a real gait instead of a pendulum, blended from smoothed
// parameters, so nothing in it can snap. Each leg runs its own stride (ψ: heel strike at 0, toe-off at π, the knee
// folding mid-swing); the pelvis rises over the standing leg, sways onto it and twists with the stride while the
// chest twists back; arms counter-swing, elbows bend and pump in a run with the chest leaning into it; the lower
// body turns toward a sidestep while the chest keeps facing where they look; the head follows their real pitch;
// they lean into a turn; they tuck in the air and fold on a landing; they breathe and shift their weight standing.
// st: { phase, speed, fwd, side, crouch, sprint, air, vy, land, pitch, turn }  (land: an impulse, 0..1, once)
const _damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
export function animateSurvivor(rig, st, dt) {
  const n = rig.nodes;
  const A = rig.anim || (rig.anim = { c: st.crouch ? 1 : 0, sp: st.speed || 0, sprint: 0, air: 0, land: { x: 0, v: 0 }, lean: 0, hipYaw: 0, look: st.pitch || 0, t: Math.random() * 10 });
  dt = Math.min(Math.max(dt, 0), 0.1);
  A.t += dt;
  A.c = _damp(A.c, st.crouch ? 1 : 0, 9, dt);
  A.sp = _damp(A.sp, st.air ? A.sp : st.speed || 0, 8, dt);
  A.sprint = _damp(A.sprint, st.sprint && (st.speed || 0) > 3.4 ? 1 : 0, 6, dt);
  A.air = _damp(A.air, st.air ? 1 : 0, st.air ? 14 : 20, dt);
  if (st.land > 0) A.land.v += st.land * 7;
  { const L = A.land; for (let i = 0, m = Math.ceil(dt / 0.008), h = dt / Math.max(1, m); i < m; i++) { L.v += (-150 * L.x - 15 * L.v) * h; L.x += L.v * h; } }
  const land = clamp(A.land.x, 0, 1.2);
  A.look = _damp(A.look, st.pitch || 0, 10, dt);
  A.lean = _damp(A.lean, clamp(-(st.turn || 0) * Math.min(A.sp, 6) * 0.04, -0.22, 0.22), 6, dt);
  // a sidestep turns the legs (and a step back turns them the other way round, walked backwards)
  const fwd = st.fwd || 0, side = st.side || 0, moving = Math.hypot(fwd, side) > 0.35;
  const reverse = fwd < -.4 * Math.abs(side) - .2;
  const ang = moving ? Math.atan2(reverse ? side : -side, reverse ? -fwd : fwd) : 0;
  A.direction = _damp(A.direction ?? ang, ang, 14, dt);
  A.hipYaw = _damp(A.hipYaw, clamp(A.direction, -.72, .72), 7, dt);

  const c = A.c, sprint = A.sprint, air = A.air;
  const amp = clamp(A.sp / 3.2, 0, 1.4) * (1 - air) * (1 - 0.35 * c);
  const amp1 = Math.min(amp, 1);
  const psi = st.phase || 0, sp = Math.sin(psi), cp = Math.cos(psi);
  const idle = 1 - amp1;
  const rising = (st.vy || 0) > 0 ? 1 : 0.6;
  // pelvis
  const weight = clamp(A.sp/.9,0,1);
  const breath = Math.sin(A.t*1.76) + .27*Math.sin(A.t*3.52-.6);
  n.hips.position.set(
    -0.02 * amp1 * sp * (1 - 0.6 * sprint) + 0.012 * Math.sin(A.t * 0.6) * idle,
    hipHeight(psi,weight,sprint,c,n.ankleL.userData.sole) - .14*land + .025*air + .0014*breath*idle,
    0,
  );
  n.hips.rotation.set(0, 0.1 * amp * cp + A.hipYaw, -0.04 * amp1 * sp + A.lean);
  // chest: lean into speed, the crouch, a run; counter-twist; breathing; the spine takes a quarter of the look
  const leanX = .058 * amp + .235 * sprint;
  n.chest.rotation.set(leanX+.55*c+.08*air+.25*land-A.look*.25+.022*breath*idle,
    -.21*amp*Math.cos(psi-.16)-A.hipYaw, -A.lean*.42+.026*amp*sp);
  n.head.rotation.set(-leanX*.7-.35*c-A.look*.6-.15*land-.015*breath*idle,
    .10*amp*cp+A.hipYaw*.15+.06*Math.sin(A.t*.71)*idle, -A.lean*.4);
  const P = CFG.PLAYER;
  const step = st.carrying ? P.stepWalk*.82 : lerp(lerp(P.stepWalk,P.stepSprint,sprint),P.stepCrouch,c);
  walkFeet(n,psi,step,weight,sprint,c,Math.sin(A.direction),Math.cos(A.direction),st.ground);
  if (air > .001) {
    for (const left of [true,false]) {
      const th = left ? n.thL : n.thR, kn = left ? n.knL : n.knR;
      th.rotation.x = lerp(th.rotation.x, -(left ? .95 : .39)*rising, air);
      kn.rotation.x = lerp(kn.rotation.x, (left ? 1.38 : 1.02)*rising, air);
      const boot = left ? n.ankleL : n.ankleR;
      boot.rotation.x = lerp(boot.rotation.x, .15, air);
    }
  }
  // arms: counter-swing, a run's pump, out a little in the air
  const Aa = .52 * amp * (1-.43*c) + .23*sprint*(1-air);
  const swing = Aa*Math.cos(psi-.24+.42*sprint)+.022*breath*idle;
  const reach = -.16*sprint-.35*air-.20*land-.34*c;
  const spread = .085+.068*sprint+.25*air+.09*c;
  n.shL.rotation.set(swing+reach, .09*amp*sp, -spread);
  n.shR.rotation.set(-swing+reach, .09*amp*sp, spread);
  const el = -0.22 - 0.18 * amp - 1.0 * sprint - 0.3 * c - 0.35 * air;
  const follow = Math.cos(psi-.53);
  n.elL.rotation.set(el - (.20*amp+.13*sprint)*Math.max(0,-follow), 0, 0);
  n.elR.rotation.set(el - (.20*amp+.13*sprint)*Math.max(0,follow), 0, 0);
  rig.root.rotation.x = 0;
}

// (4.0) inertialization: whatever pose was written this frame — the gait, a torch raised, a crouch, a carry, a
// seat, getting up off the cot — the body never jumps to it. A jump in any joint bigger than a frame of honest
// motion leaves an offset that dies away in ~0.25 s, so poses flow into each other (the technique top games use
// to blend animations without a blend tree). Call once a frame, after everything that poses the rig.
const SETTLE = ['hips', 'chest', 'head', 'shL', 'shR', 'elL', 'elR', 'thL', 'thR', 'knL', 'knR', 'ankleL', 'ankleR'];
export function settleRig(rig, dt) {
  const n = rig.nodes;
  const N = SETTLE.length * 3 + 2;
  const S = rig.settle || (rig.settle = { raw: new Float32Array(N), off: new Float32Array(N), on: false });
  dt = Math.min(Math.max(dt, 0), 0.1);
  const rotThr = 0.25 + 12 * dt, posThr = 0.06 + 2 * dt, fade = Math.exp(-dt / 0.085);
  let i = 0;
  const ch = (v, set, thr = rotThr) => {
    if (S.on && Math.abs(v - S.raw[i]) > thr) S.off[i] = S.raw[i] + S.off[i] - v; // a snap: carry on from where we were
    else S.off[i] *= fade;
    if (Math.abs(S.off[i]) < 1e-4) S.off[i] = 0;
    S.raw[i] = v;
    if (S.off[i]) set(v + S.off[i]);
    i++;
  };
  for (const k of SETTLE) {
    const r = n[k]?.rotation;
    if (!r) { i += 3; continue; }
    // The shin can clear the floor very quickly during the recovery of a run.
    // Treating that as a pose change made the foot hang in mid-air at 30 Hz.
    const leg = k.startsWith('kn') || k.startsWith('th') || k.startsWith('ankle');
    ch(r.x, (v) => (r.x = v), leg && rig.anim ? .24 + 36*dt : rotThr);
    ch(r.y, (v) => (r.y = v));
    ch(r.z, (v) => (r.z = v));
  }
  const hp = n.hips.position;
  ch(hp.y, (v) => (hp.y = v), posThr);
  const rr = rig.root.rotation;
  ch(rr.x, (v) => (rr.x = v));
  S.on = true;
}

// slung over a friend's shoulder (a fireman's carry): folded at the waist on their shoulder — legs hanging
// down in front of them, the body and arms hanging down their back. The caller puts the root (the hips) on
// the shoulder, rotation (0, carrier's yaw, 0): the body faces the carrier.
export function poseCarried(rig, sway = 0) {
  const n = rig.nodes;
  rig.root.rotation.x = 0;
  n.hips.position.y = 0;
  n.chest.rotation.set(2.72 + sway * 0.06, 0, 0);
  n.head.rotation.set(0.3, 0, 0.12);
  n.shL.rotation.set(-2.72 + sway * 0.2, 0, -0.08);
  n.shR.rotation.set(-2.86 - sway * 0.2, 0, 0.1);
  n.elL.rotation.x = -0.25;
  n.elR.rotation.x = -0.12;
  n.thL.rotation.set(0.3 + sway * 0.12, 0, 0.04);
  n.thR.rotation.set(0.16 - sway * 0.12, 0, -0.04);
  n.knL.rotation.x = 0.32;
  n.knR.rotation.x = 0.5;
}

// laid out on the cot: on the back, arms by the sides (the caller places and turns the root)
export function poseLying(rig) {
  const n = rig.nodes;
  rig.root.rotation.x = -PI / 2;
  n.hips.position.y = 0.2;
  n.chest.rotation.set(0, 0, 0);
  n.head.rotation.set(-0.12, 0, 0.18);
  n.shL.rotation.set(0.12, 0, -0.1); n.shR.rotation.set(0.18, 0, 0.14);
  n.elL.rotation.x = -0.35; n.elR.rotation.x = -0.2;
  n.thL.rotation.set(0.04, 0, 0.03); n.thR.rotation.set(-0.02, 0, -0.04);
  n.knL.rotation.x = 0.08; n.knR.rotation.x = 0.15;
}

// carrying someone that way: the near arm wraps their legs, a lean under the weight (after poseSurvivor)
export function poseCarrier(rig) {
  const n = rig.nodes;
  n.chest.rotation.x += 0.16;
  n.shR.rotation.set(-0.62, 0, 0.32);
  n.elR.rotation.x = -1.25;
}

// a part for the УАЗ carried in both arms in front (after poseSurvivor): a lean back under the weight,
// forearms under it. heavy: the battery, the wheel, the can (the carburettor is light)
export function poseCarryPart(rig, heavy = true) {
  const n = rig.nodes;
  n.chest.rotation.x += heavy ? -0.1 : 0.02;
  for (const [A, s] of [['L', -1], ['R', 1]]) {
    n['sh' + A].rotation.set(heavy ? -0.55 : -0.75, 0, s * 0.32);
    n['el' + A].rotation.x = heavy ? -1.05 : -1.2;
  }
}

// sitting in the УАЗ: the caller puts the root at the seat (the hips) and turns it the way the car faces.
// driver: hands up on the wheel (steer turns them a little); t breathes

export function poseSeated(rig, driver = false, t = 0, steer = 0, sit = null) {
  const n = rig.nodes;
  rig.root.rotation.x = 0;
  n.hips.position.set(0, 0, 0);
  n.hips.rotation.set(sit ? sit.recline : 0, 0, 0);
  n.chest.rotation.set(-0.08 + Math.sin(t * 1.6) * 0.012 - (sit ? sit.recline * 0.6 : 0), 0, 0);
  n.head.rotation.set(0.05, 0, 0);
  for (const [A, s] of [['L', -1], ['R', 1]]) {
    n['th' + A].rotation.set(sit ? sit.thigh : -1.48, 0, s * 0.08);
    n['kn' + A].rotation.set(sit ? sit.knee : 1.42, 0, 0);
    n['ankle' + A].quaternion.identity();
    if (driver) {
      n['sh' + A].rotation.set(-1.05 + s * steer * 0.25, 0, s * 0.18);
      n['el' + A].rotation.x = -0.75;
    } else {
      n['sh' + A].rotation.set(-0.35, 0, s * 0.12);
      n['el' + A].rotation.x = -0.95;
    }
  }
}

// on a bike: stood on the pegs rather than sat in a chair — knees bent, chest over the bars, both hands
// out on the grips. The caller puts the root on the bike and leans it with the machine.
export function poseRider(rig, lean = 0, steer = 0, t = 0) {
  const n = rig.nodes;
  rig.root.rotation.x = 0;
  n.hips.position.set(0, 0, 0);
  n.hips.rotation.set(0.12, 0, 0);
  n.chest.rotation.set(0.3 + Math.sin(t * 2.3) * 0.01, 0, -lean * 0.35);
  n.head.rotation.set(-0.22, 0, 0);
  for (const [A, s] of [['L', -1], ['R', 1]]) {
    n['th' + A].rotation.set(-1.28 - lean * 0.1, 0, s * 0.16);
    n['kn' + A].rotation.set(1.55, 0, 0);
    n['ankle' + A].quaternion.identity();
    n['sh' + A].rotation.set(-1.32 + s * steer * 0.18, 0, s * 0.3);
    n['el' + A].rotation.x = -0.62;
  }
}

// (4.1) floating forward: the hips stream into the water, the head stays level, hands stroke and feet flutter.
export function poseSwimming(rig, phase = 0) {
  const n = rig.nodes, roll = Math.sin(phase);
  n.hips.position.set(.03*roll, 1.02+.026*Math.cos(phase*2), 0);
  n.hips.rotation.set(1.02, .09*roll, 0);
  n.chest.rotation.set(-.26, .31*roll, .08*Math.cos(phase));
  n.head.rotation.set(-.76, -.32*roll+.28*Math.max(0,roll), -.12*roll);
  for (const [side, sign] of [['L', -1], ['R', 1]]) {
    // Alternate pull, bent-elbow recovery above the water and forward entry.
    const p = phase + (sign < 0 ? 0 : PI);
    const recover = Math.max(0,Math.sin(p)), kick = phase*3;
    n['th'+side].rotation.set(sign*Math.sin(kick)*.19, 0, sign*.075);
    n['kn'+side].rotation.set(.13+.34*Math.max(0,sign*Math.sin(kick-.8)),0,0);
    n['ankle'+side].rotation.set(.46+sign*.16*Math.sin(kick-1),0,0);
    n['sh'+side].rotation.set(-1.33+1.22*Math.cos(p), sign*recover*.32, sign*(.38+1.31*recover));
    n['el'+side].rotation.set(-.34-1.11*recover-.29*Math.max(0,-Math.sin(p)),0,-sign*.45*recover);
  }
}

// down, propped in a seat: slumped sideways, head lolling (the caller places the root as for poseSeated)
export function poseSlumped(rig, t = 0) {
  poseSeated(rig, false, 0);
  const n = rig.nodes;
  n.chest.rotation.set(0.3, 0, 0.32);
  n.head.rotation.set(0.55 + Math.sin(t * 0.7) * 0.03, 0, 0.4);
  n.shL.rotation.set(0.1, 0, -0.15);
  n.shR.rotation.set(0.05, 0, 0.3);
  n.elL.rotation.x = -0.2;
  n.elR.rotation.x = -0.3;
}

// caught by the шкафандр: dragged in up to the waist, bent out of its doors, arms reaching — or held out stiff to
// the hands that hold them (hands = [left holder, right holder]). out: 0..1 yanked free (a stumble forward)
export function poseGrabbed(rig, t, hands = [null, null], out = 0) {
  const n = rig.nodes;
  rig.root.rotation.x = 0;
  n.hips.position.set(0, lerp(0.78, 0.9, out), 0);
  n.hips.rotation.set(0, 0, 0);
  n.chest.rotation.set(lerp(0.55 + Math.sin(t * 9) * 0.06, 0.25, out), Math.sin(t * 6.3) * 0.12 * (1 - out), Math.sin(t * 11) * 0.06);
  n.head.rotation.set(lerp(-0.55, -0.1, out), 0, Math.sin(t * 13) * 0.12 * (1 - out));
  for (const [A, s, k] of [['L', -1, 0], ['R', 1, 1]]) {
    const held = !!hands[k];
    if (held || out > 0) {
      n['sh' + A].rotation.set(-1.62 + Math.sin(t * 17 + k) * 0.04, 0, s * 0.08);
      n['el' + A].rotation.x = -0.1;
    } else {
      n['sh' + A].rotation.set(-1.25 + Math.sin(t * 8.5 + k * 1.7) * 0.55, 0, s * (0.15 + Math.sin(t * 6 + k) * 0.15));
      n['el' + A].rotation.x = -0.45 + Math.sin(t * 7.2 + k) * 0.4;
    }
    n['th' + A].rotation.set(lerp(0.75, 0.2, out) + Math.sin(t * 10 + k * 3) * 0.08, 0, s * 0.06);
    n['kn' + A].rotation.x = lerp(0.95, 0.4, out);
  }
}

// pulling someone out by one hand: feet braced, leaning back, both arms out to the hand (s: −1 left, +1 right).
// effort 0..1 — a heave
export function poseRescuer(rig, s, effort = 0.5) {
  const n = rig.nodes;
  rig.root.rotation.x = 0;
  n.hips.position.set(0, 0.86 - effort * 0.04, 0);
  n.hips.rotation.set(0, 0, 0);
  n.chest.rotation.set(-0.3 - effort * 0.18, s * 0.12, 0);
  n.head.rotation.set(0.25 + effort * 0.1, -s * 0.15, 0);
  n.thL.rotation.set(-0.55, 0, -0.06);
  n.knL.rotation.x = 0.55;
  n.thR.rotation.set(0.35, 0, 0.06);
  n.knR.rotation.x = 0.2;
  for (const [A, k] of [['L', -1], ['R', 1]]) {
    n['sh' + A].rotation.set(-1.32 - effort * 0.08, 0, -k * 0.12 + s * 0.08);
    n['el' + A].rotation.x = -0.12;
  }
}

// knocked onto your backside when it lets go (k 0..1)
export function poseSprawled(rig, k = 1) {
  const n = rig.nodes;
  rig.root.rotation.x = 0;
  n.hips.position.set(0, lerp(0.86, 0.3, k), lerp(0, 0.12, k));
  n.hips.rotation.set(0, 0, 0);
  n.chest.rotation.set(lerp(-0.4, -0.75, k), 0, 0);
  n.head.rotation.set(lerp(0.2, 0.55, k), 0, 0);
  for (const [A, s] of [['L', -1], ['R', 1]]) {
    n['th' + A].rotation.set(lerp(-0.3, -1.45, k), 0, s * lerp(0.05, 0.25, k));
    n['kn' + A].rotation.x = lerp(0.4, 0.35, k);
    n['sh' + A].rotation.set(lerp(-1.3, 0.75, k), 0, s * lerp(0.1, 0.35, k));
    n['el' + A].rotation.x = lerp(-0.12, -0.35, k);
  }
}

// hauled by one wrist behind the Angler: half on your back, the taken arm up toward his fist, the
// other clawing at the ground, heels kicking for purchase. struggle 0..1 — how hard you're fighting
// (0 also when he's knocked you out: then it's just dead weight). The caller tips the root back.
export function poseDragged(rig, t = 0, struggle = 0.5) {
  const n = rig.nodes;
  rig.root.rotation.x = 0;
  const k = clamp(struggle, 0, 1);
  n.hips.position.set(0, 0.34, 0);
  n.hips.rotation.set(0, Math.sin(t * 3.1) * 0.12 * k, Math.sin(t * 2.3) * 0.08);
  n.chest.rotation.set(-0.35 + Math.sin(t * 5.2) * 0.08 * k, -0.3, 0.12);
  n.head.rotation.set(-0.5, 0.25 + Math.sin(t * 1.7) * 0.2 * k, 0.1);
  n.shL.rotation.set(-2.55 + Math.sin(t * 6.1) * 0.1 * k, 0, -0.25); // the wrist he has, up over your head toward him
  n.elL.rotation.x = -0.25 - Math.max(0, Math.sin(t * 6.1)) * 0.3 * k;
  n.shR.rotation.set(0.55 + Math.sin(t * 4.3 + 1) * 0.5 * k, 0, 0.55); // the free one, raking at roots and stones
  n.elR.rotation.x = -0.5 + Math.sin(t * 5.7) * 0.35 * k;
  for (const [A, s] of [['L', -1], ['R', 1]]) {
    n['th' + A].rotation.set(-0.55 + Math.sin(t * 5.4 + s * 2.4) * 0.4 * k, 0, s * 0.14);
    n['kn' + A].rotation.x = 0.75 + Math.max(0, Math.sin(t * 5.4 + s * 2.4 + 1)) * 0.6 * k;
  }
}

// tied sitting against the Angler's tree: back to the trunk, wrists behind it, heels dug in.
// dread 0..1 — he's back and standing over you: the chest works and the head comes up.
export function poseBound(rig, t = 0, dread = 0) {
  const n = rig.nodes;
  rig.root.rotation.x = 0;
  n.hips.position.set(0, 0.42, -0.04);
  n.hips.rotation.set(0, 0, 0);
  n.chest.rotation.set(-0.14 + Math.sin(t * (1.4 + dread * 2.2)) * (0.015 + dread * 0.03), Math.sin(t * 0.9) * 0.05, 0);
  n.head.rotation.set(lerp(0.28, -0.3, dread) + Math.sin(t * 1.3) * 0.04, Math.sin(t * 0.6) * 0.18 * (1 - dread), 0.06);
  for (const [A, s] of [['L', -1], ['R', 1]]) {
    n['th' + A].rotation.set(-1.45, 0, s * 0.1);
    n['kn' + A].rotation.x = 1.5;
    n['sh' + A].rotation.set(0.62 + Math.sin(t * 2.7 + s) * 0.05, 0, s * -0.28); // shoulders rolled back round the trunk
    n['el' + A].rotation.x = -1.05 + Math.sin(t * 3.4 + s * 2) * 0.08; // wrists working at the rope, out of sight
  }
}

// a glow stick held up in the other hand (after poseSurvivor)
export function poseGlowHand(rig) {
  const n = rig.nodes;
  n.shL.rotation.set(-0.95, 0, -0.18);
  n.elL.rotation.x = -0.85;
}

// a flashlight held out ahead, in the right hand
export function poseTorchHand(rig) {
  const n = rig.nodes;
  n.shR.rotation.set(-1.15, 0, 0.1);
  n.elR.rotation.x = -0.42;
}

// how many vertices an outfit costs (the echo ghosts hold up to 3200)
export function rigVerts(rig) {
  let n = 0;
  for (const p of rig.parts) n += p.arr.count;
  return n;
}
