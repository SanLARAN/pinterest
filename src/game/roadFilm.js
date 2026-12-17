// Last transmission. The crew have lost the station. Between two calls something
// follows the truck along the verge. All marks use film time, including on seek.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/rng.js';
import { t } from '../core/i18n.js';
import { CFG } from '../core/config.js';
import { MeshBuilder, KIND } from '../world/builder.js';
import { createWorldMaterial, shared } from '../render/sonar.js';
import { buildFilmCar, disposeFilmCar, FILM_CARS } from './filmCar.js';
import { buildSurvivor, poseSeated, poseSurvivor, poseFilmWalk } from './survivor.js';
import { createPersonMaterial, dressPerson, undressPerson } from '../render/people.js';
import { PLAYER_HEX } from './remote.js';
import { myFit, cleanFit } from './outfit.js';
import { CAR_AT, groundAt, inYard } from '../world/yard.js';
import { RoadTraffic } from './roadTraffic.js';

const PI = Math.PI;
const Y = CFG.YARD;
const R = CFG.ROAD;
const LANE = R.z - 1.9; // the near lane, heading west: the cut is a right turn off it
export const TUNE_AT = 8.2; // the passenger turns the knob
export const TUNE_DUR = 1.7; // static, then the station
export const TF = 39.5; // the arrival's continuous drive begins

// the highway shots: a stretch of road each (x from → to, heading west), cut together
export const ROAD_SHOTS = [
  { k: 'wide', t0: 0, t1: 7, hw: [262, 160] },
  { k: 'radio', t0: 7, t1: 13.5, hw: [252, 160] },
  { k: 'side', t0: 13.5, t1: 20.5, hw: [262, 158] },
  { k: 'rear', t0: 20.5, t1: 26.5, hw: [254, 166] },
  { k: 'pass', t0: 26.5, t1: 32.5, hw: [262, 128] },
  { k: 'drone', t0: 32.5, t1: TF, hw: [262, 168] },
];

// the way in, world x/z: off the highway, down the cut, through the back gate and round the yard to the spot.
export function arrivalPath() {
  const X = Y.x, Z = Y.z, hd = Y.d / 2;
  const road = [
    // (4.1: a wider swing off the highway, past the lamp's post — it used to cut the corner through it)
    [X + 80, LANE], [X + 50, LANE], [X + 22, LANE], [X + 8, R.z - 2.1], [X + 2.6, R.z - 3.4], [X - 0.4, R.z - 5.8],
    [X - 0.8, R.z - 8.6], [X + 0.2, R.z - 14],
    [X - 0.4, Z + hd + 44], [X + 0.2, Z + hd + 22],
  ];
  return [
    ...road, [X + 0.6, Z + hd + 4], [X + 0.7, Z + 9], [X + 4, Z + 4],
    [X + 9, Z], [X + 11.5, Z - 4], [X + 10, Z - 8.5], [X + 5.5, Z - 9], [X + 2.8, Z - 5.5], [X + CAR_AT.x, Z - 1],
    [X + CAR_AT.x, Z + CAR_AT.z],
  ];
}

// who does what on the way: by seat (0 driver, 1 front passenger, 2 behind the driver, 3 behind the passenger)
export const ROLES = ['drive', 'radio', 'sleep', 'map'];

// Flinch, recover, then exchange a look. Attack and release have zero end velocity.
export function signalAt(t) {
  const cue=(start,hold)=>smoothstep(start,start+.31,t)*(1-smoothstep(start+hold,start+hold+1.36,t));
  return Math.max(cue(10.98,1.12),cue(18.9,1.75),cue(26.76,1.2),cue(39.6,1.48));
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');

export class RoadFilm {
  constructor(game) {
    this.g = game;
    this.state = 'idle'; // idle | run | done
    this.done = false;
    this.t = 0;
    this.cast = [];
    this.cues = {};
    this.hold = false; // (debug: freeze the clock)
    this.car = null;
    this._cam = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this.pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, v: 0, dist: 0 };
    this.dur = 70;
    this.tFade = Infinity;
  }

  // ---------------- begin / end ----------------
  begin() {
    this._clear();
    this.state = 'run';
    this.done = false;
    this.t = 0;
    this.cues = {};
    this.built = false;
    this.skipAll = false;
    this.tFade = Infinity;
    const g = this.g;
    g.state = 'intro';
    g.fx.fade = 0;
    g.hud.setIntro(null);
    g.hud.setHint(null);
    g.hud.setUse(null);
    g.hud.setSkip(true, 'intro');
    if (typeof document !== 'undefined') document.body.classList.add('intro');
    g.audio?.setMorning?.(true);
    // sunset: the day is still up, warm, the sun low in the west, down the road the car is driving
    shared.uDawn.value = .72;
    shared.uMorning.value = 1;
    shared.uSun.value.set(-0.85, 0.18, 0.28).normalize();
  }

  _clear() {
    for (const a of this.cast) {
      undressPerson(a.meshes);
      a.rig.root.removeFromParent();
      a.mat.dispose();
      if (a.map) a.map.removeFromParent();
    }
    this.cast.length = 0;
    this.traffic?.dispose();
    this.traffic = null;
    if (this.car) { disposeFilmCar(this.car); this.car = null; }
    if (this.engine) { this.engine.stop(0.3); this.engine = null; }
    if (this.radio) { this.radio.off(0.2); this.radio = null; }
    this._yardBack(false);
  }

  // the game's own УАЗ (the stripped one) gives the spot to the film's car, and the back gate stands open for it
  _yardBack(film) {
    const es = this.g.escape;
    if (!es) return;
    if (es.car) es.car.visible = !film;
    for (const L of es.backLeaves || []) {
      L.ang = film ? 1.45 : 0;
      L.vel = 0;
      L.mesh.rotation.y = (L.s < 0 ? 0 : PI) + L.ang * L.s;
    }
  }

  // the road part is over: the camp's film (or the night, on a skip) comes next
  end() {
    if (this.state !== 'run') return;
    this.state = 'done';
    this.done = true;
    this._clear();
    shared.uSun.value.set(0.42, 0.62, -0.66).normalize(); // (the camp's evening sun)
  }

  // ---------------- the cast ----------------
  _players() {
    if (!this.g.online && this.forceSeats > 1) {
      const heads = ['hood', 'ushanka', 'animehair', 'boykisser'];
      const bodies = ['jacket', 'tulup', 'seifuku', 'fluffy'];
      const n = Math.min(4, this.forceSeats | 0);
      return Array.from({ length: n }, (_, i) => ({ slot: i, fit: i === 0 ? myFit() : cleanFit({ head: heads[i], body: bodies[i] }) }));
    }
    if (!this.g.online) return [{ slot: 0, fit: myFit() }];
    const out = [{ slot: (this.g.player.slot | 0) % 4, fit: myFit() }];
    for (const r of this.g.remotes.values()) out.push({ slot: (r.slot | 0) % 4, fit: r.fit });
    const seen = new Set();
    return out.filter((p) => (seen.has(p.slot) ? false : (seen.add(p.slot), true))).sort((a, b) => a.slot - b.slot);
  }

  // the ground the car stands on: the forest's, or past the edge the land the cut and the lowland are built from
  // (4.1: it said "the highway's level" for everything past the edge — and the land there climbs up to the yard,
  // so the car drove into the cut buried to its windows). The gravel strip and the yard's slabs sit a little above it.
  _ground(x, z) {
    const w = this.g.world;
    if (!w?.terrain) return R.y;
    const half = CFG.WORLD_HALF;
    const h = groundAt(w, x, z) + (inYard(x, z, 0.3) ? 0.085 : Math.abs(z) > half - 2 ? 0.05 : 0);
    return Math.abs(z - R.z) < 6 ? Math.max(h, R.y) : h; // the highway is a built road, flat at its own level
  }

  // (4.2) whose car it is: the host's (alone, or hosting: yours)
  _hostFit() {
    const g = this.g;
    if (!g.online || g.auth) return myFit();
    const hid = g.coop?.hostId;
    for (const r of g.remotes.values()) if (hid && r.id === hid) return r.fit;
    for (const r of g.remotes.values()) if ((r.slot | 0) === 0) return r.fit;
    return myFit();
  }

  _build() {
    this.built = true;
    const g = this.g;
    this.mat = this.mat || createWorldMaterial();
    this.car = buildFilmCar(this._hostFit());
    this.carId = this.car.userData.id;
    this.fc = FILM_CARS[this.carId];
    g.scene.add(this.car);
    this.traffic = new RoadTraffic(g.scene, this.mat);
    const players = this._players();
    // alone you are the driver; a crew fills the seats in their lobby order
    players.forEach((p, i) => {
      const rig = buildSurvivor(p.fit);
      rig.root.rotation.order = 'YXZ';
      const mat = createPersonMaterial(rig.dyes, PLAYER_HEX[p.slot % 4]);
      mat.uniforms.uShow.value = 1;
      const meshes = dressPerson(rig, mat);
      g.scene.add(rig.root);
      const seat = players.length === 1 ? 0 : p.slot % 4;
      const a = { slot: p.slot, seat, role: ROLES[seat], solo: players.length === 1, rig, mat, meshes, out: null };
      if (a.role === 'map') a.map = this._mapProp(rig);
      this.cast.push(a);
    });
    this._yardBack(true);
    this._plan();
  }

  // a folded road map, in the reader's hands
  _mapProp(rig) {
    const b = new MeshBuilder(256);
    b.place(0, 0, 0, -0.6, 0, 0);
    b.box(0.42, 0.006, 0.3, KIND.BONE);
    b.place(-0.1, 0.005, 0.02, -0.6, 0, 0);
    b.box(0.12, 0.004, 0.08, KIND.LEAF);
    const m = new THREE.Mesh(b.toGeometry(), this.mat);
    m.frustumCulled = false;
    m.position.set(0, 0.4, 0.3);
    rig.nodes.chest.add(m);
    return m;
  }

  // the arrival, baked once: the car's distance along the way in, every 1/60 s from TF until it stops
  _plan() {
    const pts = arrivalPath(this.carId).map(([x, z]) => new THREE.Vector3(x, this._ground(x, z), z));
    this.curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
    this.L = this.curve.getLength();
    const at = (s) => this.curve.getPointAt(clamp(s / this.L, 0, 1));
    // where the turn is, the cut, the back gate
    let sTurn = 0, sGate = 0;
    for (let s = 0; s < this.L; s += 0.5) {
      const p = at(s);
      if (!sTurn && p.z < R.z - 3) sTurn = s;
      if (!sGate && p.z < Y.z + Y.d / 2 + 1) { sGate = s; break; }
    }
    if (!sGate) sGate = this.L;
    this.sTurn = sTurn;
    this.sGate = sGate;
    const want = (s) => {
      let w = s < sTurn - 4 ? 14 : s < sGate - 6 ? 8.5 : 4.6;
      if (s < sTurn) w = Math.min(w, Math.sqrt(5.6 * 5.6 + 2 * 3.2 * Math.max(0, sTurn - s)));
      if (s < sGate) w = Math.min(w, Math.sqrt(4.6 * 4.6 + 2 * 3 * Math.max(0, sGate - s)));
      return Math.min(w, Math.sqrt(2 * 2.6 * Math.max(0, this.L - s)));
    };
    const S = [0];
    let s = 0, v = 14;
    const dt = 1 / 60;
    for (let i = 0; i < 60 * 60; i++) {
      const w = want(s);
      v = v < w ? Math.min(w, v + 2.4 * dt) : Math.max(w, v - 3.4 * dt);
      s = Math.min(this.L, s + v * dt);
      S.push(s);
      if (this.L - s < 0.03 || (v < 0.05 && this.L - s < 0.6)) break;
    }
    S[S.length - 1] = this.L;
    this.S = S;
    const tOf = (pred) => { for (let i = 0; i < S.length; i++) if (pred(at(S[i]))) return TF + i / 60; return TF + S.length / 60; };
    this.tCut = tOf((p) => p.z < R.z - 18);
    this.tGate = tOf((p) => p.z < Y.z + Y.d / 2 + 3);
    this.tStop = TF + (S.length - 1) / 60;
    this.tOff = this.tStop + 0.6; // the ignition: the transmitter falls silent
    this.tDoor = this.tStop + 1.3;
    this.tFade = this.tStop + 7.2;
    this.dur = this.tFade + 1.3;
    this.shots = [
      ...ROAD_SHOTS,
      { k: 'turn', t0: TF, t1: this.tCut },
      { k: 'cut', t0: this.tCut, t1: this.tGate },
      { k: 'yard', t0: this.tGate, t1: this.tStop + 1.0 },
      { k: 'out', t0: this.tStop + 1.0, t1: this.dur + 1 },
    ];
    // where each of them walks to when they are out: toward the front gate (and the camera), a little apart.
    this.walkTo = [[-1.6,-7.4],[.3,-8.2],[1.9,-7.2],[-.2,-6.2]].map(([x,z])=>({x:Y.x+x,z:Y.z+z}));
    this.walkVia = null;
  }

  shotAt(tt) {
    const list = this.shots || ROAD_SHOTS;
    for (const s of list) if (tt < s.t1) return s;
    return list[list.length - 1];
  }

  // the car, where it is at tt: { x, y, z, yaw (nose −x), pitch, v, dist (for the wheels) }
  carAt(tt, o = this.pose) {
    const sh = this.shotAt(tt);
    if (sh.hw) {
      const k = clamp((tt - sh.t0) / (sh.t1 - sh.t0), 0, 1);
      o.x = lerp(sh.hw[0], sh.hw[1], k);
      o.z = LANE;
      o.y = R.y + 0.015 * Math.sin(tt * 13.7) + 0.01 * Math.sin(tt * 5.3);
      o.yaw = 0.004 * Math.sin(tt * 0.9);
      o.pitch = 0.004 * Math.sin(tt * 7.1);
      o.v = (sh.hw[0] - sh.hw[1]) / (sh.t1 - sh.t0);
      o.dist = tt * o.v;
      return o;
    }
    const S = this.S;
    const u = clamp((tt - TF) * 60, 0, S.length - 1);
    const i = Math.floor(u), f = u - i;
    const s = i + 1 < S.length ? lerp(S[i], S[i + 1], f) : S[S.length - 1];
    const p = this.curve.getPointAt(clamp(s / this.L, 0, 1));
    const a = this.curve.getPointAt(clamp((s - 1.2) / this.L, 0, 1));
    const b = this.curve.getPointAt(clamp((s + 1.2) / this.L, 0, 1));
    const dx = b.x - a.x, dz = b.z - a.z;
    o.x = p.x;
    o.z = p.z;
    o.y = this._ground(p.x, p.z);
    o.yaw = Math.atan2(dz, -dx);
    // nose up when the ground ahead is higher (car-local nose −x: a rotation about its own z)
    o.pitch = -Math.atan2(this._ground(b.x, b.z) - this._ground(a.x, a.z), Math.hypot(dx, dz) || 1);
    o.v = i + 1 < S.length ? (S[i + 1] - S[i]) * 60 : 0;
    o.dist = 1000 + s; // (a cut from the highway: the wheels need not agree)
    return o;
  }

  // car-local → world, for the car where it is now (on its springs: the body, not the axles)
  toWorld(lx, ly, lz, out = new THREE.Vector3()) {
    const b = this.car.userData.body || this.car;
    b.updateMatrixWorld(true);
    return out.set(lx, ly, lz).applyMatrix4(b.matrixWorld);
  }

  // ---------------- the frame ----------------
  update(dt, events) {
    if (this.state !== 'run') return;
    if (!this.built) this._build();
    const silent = this.seeking;
    this.seeking = false;
    if (!this.hold) this.t += dt;
    this._dt = silent ? 1 : dt;
    const tt = this.t;
    const ev = Array.isArray(events) ? events : [];
    if (!silent && (ev.includes('confirm') || ev.includes('skip')) && !this.skipAll) {
      // Enter: the whole opening goes, the road and the camp (the night begins after a short fade)
      this.skipAll = true;
      this.tFade = Math.min(this.tFade, tt);
      this.dur = Math.min(this.dur, tt + 0.9);
    }
    const c = this.carAt(tt);
    this.car.position.set(c.x, c.y, c.z);
    _e.set(0, c.yaw, c.pitch, 'YXZ');
    this.car.quaternion.setFromEuler(_e);
    const fall=smoothstep(5,this.tStop,tt);
    shared.uDawn.value=.72-.27*fall;
    shared.uMorning.value=.83-.43*fall;
    shared.uSun.value.set(-.9,.13-.105*fall,.25).normalize();
    const steer = this._steer(tt);
    this._springs(tt, c, steer);
    this.car.updateMatrixWorld(true);
    this._crew(tt, steer);
    this.traffic?.update(tt, c);
    if (!silent) this._sound(tt, c);
    this._hud(tt);
    if (tt < 1.0) this.g.fx.fade = smoothstep(0, 1.0, tt);
    else if (tt >= this.tFade) this.g.fx.fade = 1 - smoothstep(this.tFade, this.dur, tt);
    else this.g.fx.fade = 1;
    if (tt >= this.dur) this.end();
  }

  // (4.2) the wheels roll and the front ones steer; the body leans out of the turns and dips when it brakes;

  _springs(tt, c, steer) {
    const U = this.car.userData, R0 = this.fc.wheelR;
    U.wheels.forEach((w, i) => {
      w.rotation.z = c.dist / R0;
      w.rotation.y = i < 2 ? steer * 0.32 : 0;
    });
    if (U.steer) U.steer.rotation.x = -steer * 1.6;
    const a = (this.carAt(tt + 0.1, { ...this.pose }).v - this.carAt(tt - 0.1, { ...this.pose }).v) / 0.2;
    const fast = clamp(c.v / 9, 0, 1);
    const k = 1 - Math.exp(-(this._dt || 1 / 60) * 6);
    this._roll = lerp(this._roll || 0, -steer * 0.045 * fast, k);
    this._dip = lerp(this._dip || 0, clamp(-a * 0.007, -0.03, 0.035), k);
    U.pivot.rotation.set(this._roll + 0.004 * Math.sin(tt * 9.3) * fast, 0, this._dip);
    if (U.pods.length) {
      const up = 1 - smoothstep(this.tOff ?? Infinity, (this.tOff ?? Infinity) + 0.6, tt);
      for (const p of U.pods) p.rotation.z = -U.M.P.pod.open * up;
    }
  }

  // the wheel follows the way's curvature (and a hand's small corrections on the straight)
  _steer(tt) {
    if (tt < TF) return 0.06 * Math.sin(tt * 0.7) + 0.03 * Math.sin(tt * 2.1);
    const a = this.carAt(tt - 0.15, { ...this.pose }).yaw, b = this.carAt(tt + 0.15, { ...this.pose }).yaw;
    let d = b - a;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    return clamp(d * 3.2, -1, 1);
  }

  _crew(tt, steer) {
    const flinch=signalAt(tt);
    for (const a of this.cast) {
      if (tt >= this.tDoor + a.seat * 0.4) { this._outside(a, tt); continue; }
      const n = a.rig.nodes;
      const driver = a.seat === 0;
      const P = this.fc.pose;
      poseSeated(a.rig, driver, tt + a.seat * 1.7, steer, P ? (a.seat < 2 ? P.front : P.rear) : null);
      const hip = this.fc.seats[a.seat].hip;
      this.toWorld(hip[0], hip[1], hip[2], _v);
      a.rig.root.position.copy(_v);
      a.rig.root.rotation.set(0, this.pose.yaw - PI / 2, 0);
      a.rig.root.visible = true;
      if (a.map) a.map.visible = true;
      this._role(a, n, tt, flinch);
      // A glance, not a frozen pose: the bike lifts beside them; later the siren wakes the back seat.
      const glance = Math.max(smoothstep(14.8, 15.7, tt) * (1 - smoothstep(18, 19.4, tt)),
        smoothstep(27.5, 28.4, tt) * (1 - smoothstep(30.7, 32.1, tt)));
      n.head.rotation.y = lerp(n.head.rotation.y, 0.8, glance * (driver ? 0.5 : 1));
      if (a.role === 'sleep') n.head.rotation.z *= 1 - glance;

    }
  }

  // what each of them does on the way (rig faces +z; its left, +x, is the car's driver side)
  _role(a, n, tt, flinch) {
    const listen = signalAt(tt-.44);
    const settle = smoothstep(this.tStop - 0.4, this.tStop + 0.6, tt); // the car has stopped
    const reach = (from, to) => smoothstep(from, from + 0.45, tt) * (1 - smoothstep(to - 0.35, to, tt));
    if (a.role === 'drive') {
      // eyes on the road; a glance across at the passenger when the signal comes in, and in the turn
      n.head.rotation.y = -.36 * listen + .055 * Math.sin(tt * .31);
      n.head.rotation.x = .055 - .12 * flinch;
      n.chest.rotation.x += .07 * listen;
      if (a.solo) {
        // alone: the right hand leaves the wheel for the knob
        const r = reach(TUNE_AT - 0.6, TUNE_AT + TUNE_DUR + 0.4);
        n.shR.rotation.x = lerp(n.shR.rotation.x, -1.15, r);
        n.shR.rotation.z = lerp(n.shR.rotation.z, -0.55, r);
        n.elR.rotation.x = lerp(n.elR.rotation.x, -0.35, r);
        n.head.rotation.y -= 0.4 * r;
        n.head.rotation.x += 0.25 * r;
      }
      n.shL.rotation.x = lerp(n.shL.rotation.x, -0.4, settle);
      n.shR.rotation.x = lerp(n.shR.rotation.x, -0.4, settle);
      return;
    }
    if (a.role === 'radio') {
      // the knob: reach across to the middle of the dash with the inner (left) hand, lean, look at it
      const r = reach(TUNE_AT - 0.7, TUNE_AT + TUNE_DUR + 0.3);
      n.shL.rotation.set(lerp(-0.35, -1.2, r), 0, lerp(-0.12, 0.62, r));
      n.elL.rotation.x = lerp(-0.95, -0.25, r) + 0.08 * Math.sin(tt * 9) * r; // turning it
      n.chest.rotation.y = 0.18 * r;
      n.head.rotation.set(0.05 + 0.35 * r, 0.45 * r, 0);
      // Right hand braces on the door. Shoulders follow the glance a moment later.
      const brace=reach(10.7,this.tStop);
      n.head.rotation.y+=.59*listen;
      n.head.rotation.x-=.14*flinch;
      n.chest.rotation.y+=.17*signalAt(tt-.71);
      n.shR.rotation.set(-.38-.48*brace,0,-.31-.33*brace);
      n.elR.rotation.x=-.83-.38*flinch;
      return;
    }
    if (a.role === 'sleep') {
      // asleep against the window (left, +x), rocked by the road; awake when the engine stops
      const awake = smoothstep(19.2, 20.86, tt);
      const sway = Math.sin(tt * 1.3) * 0.04 + Math.sin(tt * 3.7) * 0.015;
      n.head.rotation.set(lerp(0.42, 0.05, awake), lerp(0, 0.25, awake), lerp(-0.42 + sway, 0, awake));
      n.chest.rotation.set(lerp(-0.02, -0.08, awake), 0, lerp(-0.1, 0, awake));
      n.shL.rotation.set(-0.15, 0, -0.05);
      n.shR.rotation.set(-0.45, 0, 0.35);
      n.elR.rotation.x = -1.2; // arms folded
      n.elL.rotation.x = -1.1;
      return;
    }
    if (a.role === 'map') {
      // the map in both hands, head down over it; the call interrupts them
      const up = Math.max(reach(16.5, 19.5), reach(30, 33.5), reach(this.tGate - 0.5, this.tStop + 2));
      n.shL.rotation.set(-0.42, 0, -0.22);
      n.shR.rotation.set(-0.42, 0, 0.22);
      n.elL.rotation.x = -1.05;
      n.elR.rotation.x = -1.05;
      n.head.rotation.set(lerp(0.48, 0.02, up) + -.24 * listen, lerp(0, -0.55, up), 0);
      if (a.map) a.map.rotation.z = 0.05 * Math.sin(tt * 2.2);
    }
  }

  // out of the car: beside its door, a stretch (the sleeper), then a walk toward the front gate
  _outside(a, tt) {
    const t0 = this.tDoor + a.seat * 0.4;
    const k = tt - t0;
    const S = this.fc.seats[a.seat], door = S.door;
    if (!a.out) {
      this.toWorld(door[0], 0, door[2] + Math.sign(door[2]) * 0.25, _v);
      const via = this.walkVia ? this.walkVia[a.seat] : null;
      const pts = [{ x: _v.x, z: _v.z }, ...(via ? [via] : []), this.walkTo[a.seat]];
      this.toWorld(S.hip[0], S.hip[1] - 0.08, S.hip[2], _w);
      a.out = { x: _v.x, z: _v.z, phase: a.seat * 0.7, pts, seat: { x: _w.x, y: _w.y, z: _w.z } };
      if (a.map) a.map.visible = false;
    }
    const o = a.out;
    const hop = S.over ? 0.55 : 0; // over the side, out of the seat
    if (k < hop) {
      const e = smoothstep(0, 1, k / hop), up = Math.sin(e * PI);
      poseSurvivor(a.rig, 0, 0, false, false);
      const n = a.rig.nodes;
      n.thL.rotation.x = n.thR.rotation.x = -1.2 * up;
      n.knL.rotation.x = n.knR.rotation.x = 1.6 * up;
      n.shL.rotation.z = 0.5 * up;
      n.shR.rotation.z = -0.5 * up;
      const gy = this._ground(o.x, o.z);
      a.rig.root.position.set(lerp(o.seat.x, o.x, e), lerp(o.seat.y - 0.5, gy, e) + up * 0.5, lerp(o.seat.z, o.z, e));
      a.rig.root.rotation.set(0, Math.atan2(o.x - o.seat.x, o.z - o.seat.z), 0);
      a.rig.root.visible = true;
      return;
    }
    // along the walk (a polyline: the door, the gate's middle, the spot)
    const legs = [];
    let total = 0;
    for (let i = 1; i < o.pts.length; i++) {
      const L = Math.hypot(o.pts[i].x - o.pts[i - 1].x, o.pts[i].z - o.pts[i - 1].z);
      legs.push(L);
      total += L;
    }
    const stretch = a.role === 'sleep' ? 1.6 : 0.5;
    const go = Math.max(0, k - hop - stretch);
    const along = Math.min(total, go * 1.25);
    let rest = along, li = 0;
    while (li < legs.length - 1 && rest > legs[li]) { rest -= legs[li]; li++; }
    const A = o.pts[li], B = o.pts[li + 1];
    const f = legs[li] > 1e-4 ? clamp(rest / legs[li], 0, 1) : 1;
    const x = lerp(A.x, B.x, f), z = lerp(A.z, B.z, f);
    const dx = B.x - A.x, dz = B.z - A.z;
    const walking = along < total - 0.05 && go > 0;
    const sp = walking ? 1.25 : 0;
    poseFilmWalk(a.rig, along / .62 * PI + o.phase, sp);
    const n = a.rig.nodes;
    if (k - hop < stretch) {
      // the sleeper stretches, arms up; the others just stand a moment by the door
      const s = a.role === 'sleep' ? Math.sin(clamp((k - hop) / stretch, 0, 1) * PI) : 0;
      n.shL.rotation.x = -2.6 * s;
      n.shR.rotation.x = -2.6 * s;
      n.chest.rotation.x = -0.15 * s;
    }
    a.rig.root.position.set(x, this._ground(x, z), z);
    const face = walking || k - hop > stretch ? Math.atan2(dx, dz) : Math.atan2(Math.sign(door[2]) * Math.sin(this.pose.yaw), Math.sign(door[2]) * Math.cos(this.pose.yaw));
    a.rig.root.rotation.set(0, face, 0);
    a.rig.root.visible = k > 0.05;
  }

  // ---------------- sound ----------------
  _sound(tt, c) {
    const g = this.g, au = g.audio;
    if (!au) return;
    this.traffic?.sound(au);
    const hit = (key, at, fn) => { if (tt >= at && !this.cues[key]) { this.cues[key] = true; fn(); } };
    hit('engine', 0.05, () => {
      this.engine = au.uazStart?.(c.x, c.y + 0.7, c.z, this.carId) || null;
    });
    if (this.engine && tt < this.tOff) {
      const k = clamp(c.v / 16, 0.12, 1);
      this.engine.rev(clamp(0.28 + 0.62 * k + 0.03 * Math.sin(tt * 2.7), 0.15, 1), { x: c.x, y: c.y, z: c.z });
    }
    hit('radioOn', TUNE_AT - 0.3, () => {
      this.radio = au.carRadio?.() || null;
      this.radio?.tune(TUNE_DUR);
    });
    // inside the car the radio is right there; outside it is a car going past with its radio on
    if (this.radio) {
      const inside = ['radio', 'rear'].includes(this.shotAt(tt).k) ? 1 : this.shotAt(tt).k === 'side' ? 0.6 : 0.25;
      this.radio.cabin(inside);
    }
    hit('off', this.tOff, () => {
      if (this.engine) { this.engine.stop(0.5); this.engine = null; }
      if (this.radio) { this.radio.off(0.08); this.radio = null; }
    });
    for (const a of this.cast) {
      if (this.fc.seats[a.seat].over) continue; // (over the side: no door)
      hit('door' + a.seat, this.tDoor + a.seat * 0.4, () => {
        const d = this.fc.seats[a.seat].door;
        this.toWorld(d[0], 0.8, d[2], _w);
        au.carDoor?.(_w.x, _w.y, _w.z, false);
      });
    }
  }

  _hud(tt) {
    const g = this.g;
    if (tt > 1.2 && tt < 6.2 && !this.titleShown) {
      this.titleShown = true;
      g.hud.setIntro(t('introBig'), t('introSmallRoad'));
    }
    if (tt >= 6.2 && this.titleShown) {
      this.titleShown = false;
      g.hud.setIntro(null);
    }
  }

  // ---------------- the camera ----------------
  cameraAt(tt) {
    const sh = this.shotAt(tt);
    const u=clamp((tt-sh.t0)/Math.max(.01,sh.t1-sh.t0),0,1);
    const k=u*u*u*(10-15*u+6*u*u);
    const arc=Math.sin(k*Math.PI);
    const c = this.carAt(tt, { ...this.pose });
    const local = (lx, ly, lz) => {
      // car-local → world without touching the car mesh (the camera may be asked for any time)
      const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw);
      return [c.x + lx * cy + lz * sy, c.y + ly, c.z - lx * sy + lz * cy];
    };
    let p, l, fov = 52;
    switch(sh.k){
      case 'wide': // long lens, barely above the shoulder of the road
        p=[144+1.2*k,R.y+.59+.69*k,LANE+2.25-1.42*k];
        l=[c.x,c.y+1.35,c.z+.8];
        fov=lerp(17,32,k); break;
      case 'radio': // rack from the wing mirror to the driver
        p=local(-1.6+1.85*k,1.53+.16*k,-2.36+.56*k);
        l=local(-.46,1.36+.15*k,.15);
        fov=49-10*k; break;
      case 'side': // chase the front axle, then rise into the driver's sightline
        p=local(-3.35+3.4*k,.52+1.22*k,3.54+.42*arc);
        l=local(-1.31+1.3*k,.61+.94*k,.62);
        fov=43-9*k; break;
      case 'rear':
        p=local(5.4-1.8*k,1.3+.36*k,-2.7+.99*k);
        l=local(.7,1.23,-.33); fov=39; break;
      case 'pass': { // hold the pan after the pass, on the empty verge
        const follow=smoothstep(.55,.96,u);
        p=[176,R.y+.76+.17*k,R.z-4.1-.55*k];
        l=[lerp(c.x,149,follow),R.y+1.05,lerp(c.z,LANE-3.5,follow)];
        fov=42+17*arc; break;
      }
      case 'drone':
        p=local(8+5*k,4+12*k,2.4-3.1*k);
        l=local(-1.6-.6*k,.4,-.17);fov=44-5*k;break;
      case 'turn': {
        const x=Y.x-3.6+1.2*k,z=R.z-26;
        p=[x,this._ground(x,z)+1.2+.65*k,z];
        l=[c.x,c.y+1,c.z]; fov=36+19*k;break;
      }
      case 'cut':
        p=local(6.7+1.9*k,1.8+3.4*k,1.3-2.42*k);
        l=local(-4,.85,.16); fov=44;break;
      case 'yard': {
        const x=Y.x+14,z=Y.z+8-3.5*k;
        p=[x,this._ground(x,z)+3.6-2.41*k,z];
        l=[c.x,c.y+.98,c.z]; fov=47; break;
      }
      default: {
        const x=Y.x+4.4-2.6*k,z=Y.z-11.9;
        p=[x,this._ground(x,z)+.94+.34*k,z];
        l=[Y.x+.45,this._ground(Y.x,Y.z)+1.25,Y.z+1.45-4*k];
        fov=39+10*k;
      }
    }
    // never under the ground
    const gy = this._ground(p[0], p[2]) + 0.35;
    if (p[1] < gy) p[1] = gy;
    return { p, l, fov, kind: sh.k };
  }

  applyCamera(camera) {
    if (this.state !== 'run') return false;
    const tt = this.t;
    const c = this.cameraAt(tt);
    camera.position.set(c.p[0], c.p[1], c.p[2]);
    this._look.set(c.l[0], c.l[1], c.l[2]);
    camera.lookAt(this._look);
    const inCar = c.kind === 'radio' || c.kind === 'rear';
    const hh = inCar ? 0.006 : 0.0025; // the road under the camera in the car, a breath of handheld outside
    camera.rotateZ(Math.sin(tt * 0.9) * hh + Math.sin(tt * 11.3) * (inCar ? 0.002 : 0));
    camera.rotateX(Math.sin(tt * 0.7 + 2) * hh);
    if (Math.abs(camera.fov - c.fov) > 0.01) {
      camera.fov = c.fov;
      camera.updateProjectionMatrix();
    }
    return true;
  }

  seek(tt) {
    this.t = tt;
    this.seeking = true;
  }
}
