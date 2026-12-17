// Your own body, from behind your eyes: look down and there it is — the clothes you picked in the wardrobe,
// your legs walking under you, your boots on the ground. Lit by whatever lights the forest (the morning, a
// work lamp, the glow stick in your hand) and, at night, found by your own echo the way the trees are.
//
// The camera doesn't move for it. The body hangs under the eyes, a little behind them (your eyes sit ahead of
// your spine — and further ahead when you look down), and folds into a deep squat when you crouch (the eyes
// drop to a metre: the body has to fit under them). The head is never drawn — you're looking out of it — and
// the arms step aside whenever the hands are busy with something drawn up close (a glow stick, a part for the
// УАЗ, a friend over your shoulder). In the УАЗ you sit in your seat (the driver's hands on the wheel).
// Nothing here goes over the network: your friends see your remote body, as always.
import { CFG } from '../core/config.js';
import { hipHeight, walkFeet } from './stride.js';
import { clamp, lerp } from '../core/rng.js';
import { buildSurvivor, poseCarrier, poseFur, poseSwimming } from './survivor.js';
import { fitKey } from './outfit.js';
import { createPersonMaterial, dressPerson, undressPerson } from '../render/people.js';

const PI = Math.PI;
// A body a few percent smaller than the one your friends see, so the collar sits a hand's width under your
// eyes; and your eyes kept this far ahead of it. (The camera's near plane is 5 cm: closer than that, cloth
// would be cut open at the bottom of the screen.)
const SCALE = 0.965;
const CLEAR = 0.045;

export class SelfBody {
  constructor(game) {
    this.game = game;
    this.rig = null;
    this.mat = null;
    this.meshes = [];
    this.arms = { L: [], R: [] };
    this.key = '';
    this.front = 0.12; // how far the clothes reach forward around the collar (see dress)
  }

  // what you wear tonight (built again only when it changed)
  dress(fit, rimHex) {
    const key = `${fitKey(fit)}|${rimHex}`;
    if (this.rig && key === this.key) return;
    this.undress();
    this.key = key;
    const rig = buildSurvivor(fit);
    rig.root.visible = false;
    rig.root.scale.setScalar(SCALE);
    const mat = createPersonMaterial(rig.dyes, rimHex);
    mat.uniforms.uEcho.value = 1;
    const meshes = dressPerson(rig, mat);
    this.armMat=createPersonMaterial(rig.dyes,rimHex);this.armMat.uniforms.uEcho.value=1;this.armMat.uniforms.uSelfLit.value=.28;
    const n = rig.nodes;
    const under = (o, top) => {
      for (let q = o; q; q = q.parent) if (q === top) return true;
      return false;
    };
    let front = 0.1;
    rig.parts.forEach((p, i) => {
      const m = meshes[i];
      if (under(p.node, n.head)) m.visible = false; // you look out of it
      else if (under(p.node, n.shL)) this.arms.L.push(m);
      else if (under(p.node, n.shR)) this.arms.R.push(m);
      else if (p.node === n.chest) {
        // a collar, a big fleece collar, a neck seal: whatever sits right under your chin
        const a = p.arr.pos;
        for (let j = 0; j < a.length; j += 3) if (a[j + 1] > 0.3 && Math.abs(a[j]) < 0.2) front = Math.max(front, a[j + 2]);
      }
    });
    for(const side of['L','R'])for(const m of this.arms[side])m.material=this.armMat;
    this.front = front;
    this.rig = rig;
    this.mat = mat;
    this.meshes = meshes;
    this.game.scene.add(rig.root);
  }

  undress() {
    if (!this.rig) return;
    if (this.rig.root.parent) this.rig.root.parent.remove(this.rig.root);
    undressPerson(this.meshes);
    this.mat.dispose();
    this.armMat?.dispose();this.armMat=null;
    this.rig = null;
    this.mat = null;
    this.meshes = [];
    this.arms = { L: [], R: [] };
    this.key = '';
  }

  hide() {
    if (this.rig) this.rig.root.visible = false;
  }

  // every frame, once the player has moved. show: whether you could see yourself at all right now
  place(show, dt = 1/60) {
    const rig = this.rig;
    if (!rig) return;
    const root = rig.root;
    if (!show) {
      root.visible = false;
      return;
    }
    const g = this.game, p = g.player, es = g.escape, n = rig.nodes;
    n.ankleL.quaternion.identity();
    n.ankleR.quaternion.identity();
    n.knL.rotation.set(0,0,0);
    n.knR.rotation.set(0,0,0);
    root.visible = true;
    if (es.mySeat >= 0) {
      es._seatRig(rig, es.mySeat, false, es.mySeat === 0);
      root.translateZ(-this._clear(n.chest.rotation.x));
      this._arms(true, true);
      return;
    }
    const P = CFG.PLAYER;
    const k = clamp((P.eye - p.eyeCur) / (P.eye - P.crouchEye), 0, 1); // standing 0 → squatting 1
    const amp = clamp(p.speed / 3.2, 0, 1.4) * (1 - 0.5 * k);
    // (4.0) in the air the knees come up; a landing folds them for a moment
    const air = p.grounded === false ? clamp(0.35 + (p.airT || 0) * 2.5, 0, 1) : 0;
    this._air = lerp(this._air || 0, air, 1-Math.exp(-17*dt));
    poseSelf(rig, p.bobPhase || 0, amp * (1 - this._air), k, this._air, p.landK || 0);
    poseFur(rig, dt, p.speed);
    const carrying = !!p.carrying, part = !!es.held;
    // at a generator the body folds into the repair kneel — unless something fills the arms
    // (the wrench itself is drawn up close, by the FieldView arms, which these step aside for)
    const wk = clamp(g.workK || 0, 0, 1) * (carrying || part ? 0 : 1);
    const phase = p.bobPhase || 0;
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const speed = Math.hypot(p.vx || 0,p.vz || 0);
    const fwd = speed > .15 ? (-p.vx*sy-p.vz*cy)/speed : 1;
    const side = speed > .15 ? (-p.vx*cy+p.vz*sy)/speed : 0;
    const smooth = 1 - Math.exp(-13*dt);
    this._fwd = lerp(this._fwd ?? fwd,fwd,smooth);
    this._side = lerp(this._side ?? side,side,smooth);
    this._run = lerp(this._run || 0,p.sprinting ? 1 : 0,smooth);
    const w = clamp(p.speed/.9,0,1);
    if (!p.swimming) {
      const rootY = (p.bobY || 0) + (p.viewY || 0);
      const step = carrying ? P.stepWalk*.82 : lerp(lerp(P.stepWalk,P.stepSprint,this._run),P.stepCrouch,k);
      const grounded = 1-this._air;
      const stand = hipHeight(phase,w,this._run,k,n.ankleL.userData.sole) - .16*k - .07*(p.landK || 0);
      n.hips.position.y = lerp(n.hips.position.y,stand-rootY/SCALE,grounded);
      const l = n.thL.rotation.x, r = n.thR.rotation.x, kl = n.knL.rotation.x, kr = n.knR.rotation.x;
      walkFeet(n,phase,step,w,this._run,k,this._side,this._fwd,null,SCALE,rootY);
      n.thL.rotation.x = lerp(l,n.thL.rotation.x,grounded);
      n.thR.rotation.x = lerp(r,n.thR.rotation.x,grounded);
      n.knL.rotation.x = lerp(kl,n.knL.rotation.x,grounded);
      n.knR.rotation.x = lerp(kr,n.knR.rotation.x,grounded);
      const swing = .46*amp*Math.cos(phase-.24)*grounded;
      n.shL.rotation.x = swing-.5*k-.22*this._air;
      n.shR.rotation.x = -swing-.5*k-.22*this._air;
      n.elL.rotation.x -= .75*this._run;
      n.elR.rotation.x -= .75*this._run;
      n.ankleL.rotation.x *= grounded*(1-wk);
      n.ankleR.rotation.x *= grounded*(1-wk);
    }
    if (wk > 0.001) poseWork(rig, wk, g.fieldView.workTime ?? g.time ?? 0, g.fieldView.stroke);
    if (carrying) poseCarrier(rig);
    if (p.swimming) poseSwimming(rig, p.swimPhase || 0);
    root.position.set(p.x, p.y + (p.bobY || 0) + (p.viewY || 0), p.z);
    root.rotation.set(0, p.yaw + PI, 0); // (the rig faces +z; you look down -z)
    root.translateZ(-this._clear(n.chest.rotation.x));
    // The swimmer's hips are pitched too: keep that forward-folded torso behind the eyes.
    if (p.swimming) root.translateZ(-0.48);
    // hands busy with something drawn up close: those arms step aside
    this._arms(!(carrying || part || g.fieldView.left.visible && g.fieldView.root.visible), !(carrying || part || g.fieldView.right.visible && g.fieldView.root.visible));
  }

  // how far back the body goes: the top of your collar, wherever the chest's lean puts it, stays behind your eyes
  _clear(lean) {
    return SCALE * (0.61 * Math.sin(lean) + this.front * Math.cos(lean)) + CLEAR;
  }

  _arms(l, r) {
    for (const m of this.arms.L) m.visible = l;
    for (const m of this.arms.R) m.visible = r;
  }
}

// standing → walking → a deep squat. k: how far down the crouch is (follows your eye height). The hips don't
// bob here: your eyes bob with the whole body (the root), so the body under them holds still as you walk
function poseSelf(rig, phase, amp, k, air = 0, land = 0) {
  const n = rig.nodes;
  const s = Math.sin(phase);
  rig.root.rotation.x = 0;
  const sq = land * 0.6; // (4.0) a landing's squat
  n.hips.position.set(0, lerp(0.94, 0.42, k) - sq * 0.1 + air * 0.04, 0);
  n.hips.rotation.set(0, 0, 0);
  n.chest.rotation.set(lerp(0.05 * amp, 0.4, k) + sq * 0.12, 0, 0);
  n.head.rotation.set(0, 0, 0);
  n.thL.rotation.set(s * 0.55 * amp - 1.45 * k - air * 0.75 - sq * 0.45, 0, -0.07 * k);
  n.thR.rotation.set(-s * 0.55 * amp - 1.45 * k - air * 0.45 - sq * 0.45, 0, 0.07 * k);
  n.knL.rotation.x = Math.max(0, -s) * 0.7 * amp + 2.25 * k + air * 1.15 + sq * 0.8;
  n.knR.rotation.x = Math.max(0, s) * 0.7 * amp + 2.25 * k + air * 0.8 + sq * 0.8;
  n.shL.rotation.set(-s * 0.45 * amp - 0.5 * k, 0, -0.07 - 0.12 * k);
  n.shR.rotation.set(s * 0.45 * amp - 0.5 * k, 0, 0.07 + 0.12 * k);
  n.elL.rotation.x = -0.25 - amp * 0.2 - 0.55 * k;
  n.elR.rotation.x = -0.25 - amp * 0.2 - 0.55 * k;
}

// the repair kneel at a generator: the right knee finds the ground, the left foot stays planted, the
// chest leans into the machine and the eyes go to the bolts. Writes toward the pose by wk (0..1) on
// top of whatever the walk left there, so it eases in and out instead of snapping
export function poseWork(rig, wk, phase, swing = Math.sin(phase * 7)) {
  const n = rig.nodes;
  const L = (node, axis, v) => { node.rotation[axis] = lerp(node.rotation[axis], v, wk); };
  n.hips.position.y = lerp(n.hips.position.y, 0.5, wk);
  n.hips.position.x = lerp(n.hips.position.x, 0.05, wk); // shifted onto the planted foot
  L(n.chest, 'x', 0.55); // leaning in over the engine
  L(n.head, 'x', -0.4); // ...and watching your own hands
  L(n.thL, 'x', -1.5); L(n.thL, 'z', -0.06); // the left foot planted flat by the machine
  n.knL.rotation.x = lerp(n.knL.rotation.x, 1.75, wk);
  L(n.thR, 'x', -0.25); L(n.thR, 'z', 0.1); // the right knee folded to the ground behind
  n.knR.rotation.x = lerp(n.knR.rotation.x, 2.45, wk);
  L(n.shL, 'x', -1.55 + swing * 0.06); L(n.shL, 'y', 0.35); L(n.shL, 'z', -0.18); // the left hand steadies the housing
  L(n.shR, 'x', -1.75 - swing * 0.22); L(n.shR, 'y', -0.2); L(n.shR, 'z', 0.24); // the wrench arm works
  n.elL.rotation.x = lerp(n.elL.rotation.x, -0.85, wk);
  n.elR.rotation.x = lerp(n.elR.rotation.x, -0.45 + swing * 0.3, wk);
}
