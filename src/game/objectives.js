// The night's goal: five dead generators. The people who tried before you are still out there —
// what's left of them carries the part each generator needs, and a note about where the next one is.
//
//   camp body → fuel → camp generator → (beacon) → body at site 2 → part → generator 2 → …
//
// A running generator lights a warm pool around its lamp: monsters standing in it can be seen, and
// the Watcher won't step into it. Its radio beeps until it runs, so you can find it by ear.
//
// Co-op: every player works on the objectives on their own machine and shares the state. Nothing here
// ever goes backwards (a part found stays found, progress only grows — a part found stays found. A running engine, though, can be beaten stopped (2.1q): that one step backwards rides a revision counter (breakRev) so the merge below stays honest),
// so merging is simply "furthest wins" — no host round-trip, and two people on one engine can't conflict.
import * as THREE from 'three';
import { BloodPool } from './blood.js';
import { GK } from '../ui/garageSet.js';
import { CFG } from '../core/config.js';
import { MeshBuilder, KIND } from '../world/builder.js';
import { shared, shadowLights, LAMP_SLOTS } from '../render/sonar.js';
import { RNG, clamp, smoothstep, damp } from '../core/rng.js';
import { t } from '../core/i18n.js';

const USE_R_BODY = 2.1;
const USE_R_GEN = 2.4;
const SEARCH_TIME = 1.1;
const LAMP_I = 1.15;
const NOTE_SECONDS = 11;
const PH = ['dead', 'work', 'cord', 'spin', 'running'];
const ESC_KINDS = new Set(['part', 'carNote', 'carDoor', 'carFit', 'carSeat']); // see Escape.consider
const CAB_KINDS = new Set(['cabinet', 'cabinetItem', 'trapGrab', 'trapSelf']); // see Cabinets.consider

const _m = new THREE.Matrix4();
const _l = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

export function placer(b, x, y, z, yaw) {
  _e.set(0, yaw, 0, 'YXZ');
  const base = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(_e), new THREE.Vector3(1, 1, 1));
  return (lx, ly, lz, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => {
    _e.set(rx, ry, rz, 'YXZ');
    _q.setFromEuler(_e);
    _l.compose(_p.set(lx, ly, lz), _q, _s.set(sx, sy, sz));
    _m.multiplyMatrices(base, _l);
    b.setMatrix(_m);
  };
}

// The site, note and bag still share one local frame. Only the stain follows
// the soil. All variation here is local to this body, never the shift RNG.
function stain(b, P, r, ground, pool) {
  P(0, 0, 0);
  const point = (x,z,dy) => [x, ground(x,z) + dy, z];
  const phase = r.float(0,6.28);
  const contour = [], core = [];
  const samples = pool ? 96 : 56;
  for (let i=0; i<samples; i++) {
    const a = i*Math.PI*2/samples;
    const d = .91 + .14*Math.sin(a*3+phase) + .11*Math.sin(5*a) + .066*Math.cos(9*a+phase) + r.float(-.06,.06);
    const x = .65*Math.cos(a)*d, z = .8*Math.sin(a)*d;
    contour.push(point(x-.05,z+.23,.009));
    const q = (.78+.038*Math.cos(a*7)+.032*Math.sin(13*a+phase))*
      (.91+.14*Math.sin(a*3+phase)+.11*Math.sin(5*a)+.066*Math.cos(9*a+phase))/d;
    core.push(point(x*q-.05,z*q+.23,.012));
  }
  const center = point(-.05,.23,.014);
  pool?.build(b,center,core,point);
  for (let i=0; i<core.length; i++) {
    const j = (i+1)%core.length;
    if (!pool) b.tri(center,core[j],core[i],KIND.BLOOD,5);
    // Store radial weight in the first byte instead of drawing wire spokes.
    b._ensure(6);
    for (const p of [core[i],core[j],contour[j],core[i],contour[j],contour[i]])
      b._v(...p,p === core[i] || p === core[j] ? 255 : 0,255,255,KIND.STAIN);
  }
  for (let i=0; i<44; i++) {
    const [x,,z] = contour[Math.floor(r.next()*contour.length)];
    const radial = r.float(1.09,1.63);
    const cx = -.05+(x+.05)*radial, cz = .23+(z-.23)*radial;
    const radius = .008+.052*r.next()**3;
    const ring = Array.from({length:7},(_,k)=>{
      const a = k*Math.PI*2/7;
      return point(cx+radius*Math.cos(a),cz+radius*Math.sin(a)*r.float(.86,1.63),.01);
    });
    for (let j=2;j<7;j++) b.tri(ring[0],ring[j],ring[j-1],i%3 ? KIND.STAIN : KIND.BLOOD,7);
  }
}

export function buildCorpse(b, P, r, ground = () => 0, pool = null) {
  stain(b,P,r,ground,pool);
  const jacket = r.next() < .5 ? GK.CANVAS : GK.SEAT, pants = GK.DASH;
  const tilt = r.float(-.14,.14), bend = r.float(-.17,.23), reach = r.float(.75,.95);
  // Padded work coat with a yoke, belt, loops and a note held down by a pin.
  P(0,.136,0,0,0,tilt,1,.69,1);
  b.limb([0,0,-.31],[0,0,.24],.181,.224,jacket,10);
  P(0,.183,.217,0,0,tilt);
  b.limb([-.165,0,0],[.165,0,0],.086,.092,jacket,10);
  for (const side of [-1,1]) {
    const x = .192*side;
    b.limb([x,.038,-.052],[x,.063,.071],.023,.022,GK.WOODDARK);
    b.limb([x,.061,.031],[x,.063,.065],.026,.025,GK.TIN);
  }
  P(0,.18,-.21,0,0,tilt);
  b.box(.388,.131,.068,GK.WOODDARK);
  for (const x of [-.135,.098]) {
    P(x,.235+x*tilt,-.211,0,0,tilt);
    b.box(.037,.038,.093,GK.RUBBER);
  }
  P(.01,.285,.052,-.066,.18,tilt);
  b.box(.185,.008,.229,GK.PAPER);
  b.limb([0,.004,.087],[0,.015,.087],.012,.011,GK.RUST,7);
  for (let i=0;i<5;i++) {
    for(let j=0;j<3;j++) {
      const x=-.071+j*.049, z=.048-i*.025;
      b.limb([x,.006,z],[x+.024+.017*Math.cos(i*j+1),.006,z+.003],.0016,.0011,GK.DARK);
    }
  }
  const head = r.float(-.09,.09);
  P(0,.118,.324); b.cylinder(10,.129,.114,.116,GK.WOODDARK);
  P(head,.133,.465,-.24,head*6,.19,1,1,1.25);
  b.rock(.127,()=>r.next(),KIND.BONE,.05,.97);
  P(head,.176,.449,-.23,head*6,.16,1,1,1.24);
  b.rock(.139,()=>r.next(),GK.DARK,.09,.81);
  b.cylinder(12,.14,.133,.04,GK.DASH);
  for (const s of [-1,1]) {
    // Legs spread and bent at different angles, boot soles turned outward.
    const x = s*r.float(.12,.27);
    const knee = [x,.093,r.float(-.74,-.64)], ankle = [x+s*r.float(-.09,.16),.078,-1.035];
    P(0,0,0);
    b.limb([s*.09,.132,-.23],knee,.111,.084,pants,8);
    b.limb(knee,ankle,.084,.063,pants,8);
    b.limb(ankle,[ankle[0],.09,-.899],.077,.083,GK.WOODDARK,9);
    P(ankle[0]+s*.042,.088,-1.058,0,.11*s,s*.35);
    b.box(.22,.136,.122,GK.WOODDARK);
    b.limb([-.11,.003,-.069],[.11,.003,-.069],.074,.074,GK.RUBBER,7);
    for(let i=0;i<5;i++) b.limb([-.084+i*.042,-.052,-.12],[-.084+i*.042,.051,-.12],.009,.009,GK.DARK);
    const elbow = s>0 ? [.33,.073,.23+reach*.41] : [-.446,.072,.087+bend];
    const hand = s>0 ? [.35,.05,.19+reach*.78] : [-.477,.051,-.194+bend];
    P(0,0,0);
    b.limb([.174*s,.166,.207],elbow,.089,.073,jacket,8);
    b.limb(elbow,hand,.076,.054,jacket,8);
    P(...elbow); b.rock(.081,()=>r.next(),jacket,.055,.86);
    P(...hand,0,s>0?.29:3.47);
    b.box(.104,.09,.061,GK.WOODDARK);
    b.limb([0,-.008,.007],[0,-.017,.09],.048,.043,GK.CANVAS,7);
    for (let i=-1.5;i<2;i++) b.limb([i*.019,-.017,.077],[i*.026,-.028,.165-Math.abs(i)*.018],.013,.009,GK.SEAT,5);
    b.limb([-.032,-.018,.04],[-.064,-.032,.087],.016,.01,GK.SEAT);
  }
  // Abandoned torch with a knurled grip and a recessed, unlit lens.
  P(-.86,.057,.45,Math.PI/2,r.float(0,6));
  b.cylinder(12,.03,.034,.198,GK.RUBBER);
  for (const t of [.014,.026,.038,.05]) b.limb([0,t,0],[0,t+.006,0],.034,.034,GK.TIN,12);
  b.limb([0,.18,0],[0,.228,0],.034,.056,GK.DARK,12);
  b.limb([0,.228,0],[0,.25,0],.056,.054,GK.TIN,12);
  b.limb([0,.249,0],[0,.251,0],.042,.042,GK.GLASS,12);
  return reach;
}

export function buildToolBag(b, P, i, hx, hz) {
  const yaw = .4+i;
  P(hx,.013,hz,0,yaw);
  b.taper(.359,.223,.326,.18,.211,KIND.SHARD);
  b.limb([-.16,.21,0],[.16,.21,0],.091,.091,GK.CANVAS,9);
  for (const side of [-1,1]) {
    const x = side*.106;
    b.limb([x,0,.115],[x,.236,.092],.018,.018,GK.WOODDARK);
    b.limb([x,.137,.108],[x,.174,.108],.026,.026,GK.TIN);
    b.limb([x,.222,.08],[x,.316,0],.015,.015,GK.WOODDARK);
    b.limb([x,.222,-.08],[x,.316,0],.015,.015,GK.WOODDARK);
    b.limb([x,.01,-.115],[x,.234,-.092],.018,.018,GK.WOODDARK);
    b.limb([x*1.65,.029,0],[x*1.65,.171,0],.064,.058,GK.CANVAS,7);
  }
  b.limb([-.115,.316,0],[.115,.316,0],.023,.023,KIND.SHARD,8);
}

// the flare gun someone brought and never fired: a fat-barrelled pistol lying on its side, and its two
// cartridges. M = matrix of the spot on the ground (x along the barrel); shared with the atlas plate
export function buildFlareGun(b, M) {
  const A = KIND.SHARD, Mt = KIND.METAL;
  const G = new THREE.Matrix4().multiplyMatrices(M, new THREE.Matrix4().makeRotationX(Math.PI / 2)); // on its side
  G.multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.035));
  const at = (m, ox, oy, oz, rx = 0, ry = 0, rz = 0) => {
    _e.set(rx, ry, rz, 'YXZ');
    _l.compose(_p.set(ox, oy, oz), _q.setFromEuler(_e), _s.set(1, 1, 1));
    _m.multiplyMatrices(m, _l);
    b.setMatrix(_m);
  };
  at(G, 0.02, 0, 0, 0, 0, -Math.PI / 2);
  b.cylinder(8, 0.03, 0.03, 0.2, A); // 26 mm: more drainpipe than gun barrel
  at(G, 0.2, 0, 0, 0, 0, -Math.PI / 2);
  b.cylinder(8, 0.035, 0.035, 0.026, Mt);
  at(G, -0.012, -0.004, 0);
  b.box(0.075, 0.072, 0.052, A); // the breech
  at(G, -0.042, -0.08, 0, 0, 0, 0.32);
  b.box(0.048, 0.125, 0.042, A); // the grip
  at(G, -0.05, 0.036, 0, 0, 0, 0.5);
  b.box(0.016, 0.032, 0.014, Mt); // hammer
  at(G, 0, 0, 0);
  b.limb([0.042, -0.034, 0], [0.036, -0.078, 0], 0.006, 0.006, Mt, 3); // trigger guard
  b.limb([0.036, -0.078, 0], [-0.006, -0.084, 0], 0.006, 0.006, Mt, 3);
  // two cartridges: red paper, brass rims
  for (const [ox, oz, yaw] of [[0.06, 0.15, 0.4], [0.17, 0.12, -0.7]]) {
    const C = new THREE.Matrix4().multiplyMatrices(M, new THREE.Matrix4().makeTranslation(ox, 0.03, oz));
    C.multiply(new THREE.Matrix4().makeRotationY(yaw)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
    at(C, 0, -0.05, 0);
    b.cylinder(7, 0.028, 0.028, 0.09, KIND.FLESH);
    at(C, 0, 0.04, 0);
    b.cylinder(7, 0.033, 0.033, 0.012, Mt);
  }
}

let _glowTex = null;
function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.18, 'rgba(255,220,170,0.75)');
  gr.addColorStop(0.5, 'rgba(255,170,90,0.18)');
  gr.addColorStop(1, 'rgba(255,140,60,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  _glowTex = new THREE.CanvasTexture(c);
  return _glowTex;
}

function shuffle(rng, a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// camp first, then the sovkhoz and three of the four forest sites in a fresh order (2.1s):
// every shift one forest generator stands down — its machine is scrap, its body keeps a note and nothing else
export function pickChain(rng, siteCount = 6) {
  // a smaller chain (five sites or fewer) is the whole shift: nothing to scrap
  if (siteCount <= 5) return Array.from({ length: siteCount }, (_, i) => i);
  const dropped = 1 + Math.floor(rng.next() * 4);
  const pool = [1, 2, 3, 4, 5].filter((i) => i !== dropped && i < siteCount);
  return [0, ...shuffle(rng, pool)];
}

export class Objectives {
  constructor(game) {
    this.g = game;
    const world = game.world;
    this.sites = world.sites;
    const b = new MeshBuilder(4096);
    this.bodies = this.sites.map((site, i) => this._buildBody(b, world, site, i));
    this.glows = this.sites.map((site) => this._buildGlow(game.scene, site));
    this.gens = [];
    this.chain = [];
    this.target = null;
    this.note = null;
    this.dirty = false;
  }

  // ---------------- co-op ----------------
  netState() {
    return {
      g: this.gens.map((g) => [PH.indexOf(g.phase), Math.round(g.progress * 1000) / 1000, g.pulls, Math.round(g.spinT * 100) / 100, (g.hasPart ? 1 : 0) | (g.known ? 2 : 0) | (g.running ? 4 : 0), g.breakRev | 0]),
      b: this.bodies.reduce((m, b, i) => m | (b.searched ? 1 << i : 0), 0),
    };
  }

  // someone else's view of the objectives: take whatever is further along
  netMerge(s, by = null) {
    if (!s || !Array.isArray(s.g)) return;
    for (let k = 0; k < this.gens.length; k++) {
      const g = this.gens[k], r = s.g[k];
      if (!Array.isArray(r)) continue;
      const ph = PH[r[0]] || 'dead';
      const rev = r[5] | 0;
      if (rev < (g.breakRev | 0)) continue; // a stale word from before it was last broken: this machine is ahead
      if (rev > (g.breakRev | 0)) {
        g.breakRev = rev;
        if (g.running) { this._broken(g); this.g.onGenBroken(g, true); }
        else g.broken = true;
      }
      const fl = r[4] | 0;
      if (fl & 1) g.hasPart = true;
      if (fl & 2 && !g.known) {
        g.known = true;
        g.beaconT = 3.5;
      }
      if (+r[1] > g.progress) g.progress = Math.min(1, +r[1]);
      if ((r[2] | 0) > g.pulls) g.pulls = r[2] | 0;
      const want = PH.indexOf(ph), have = PH.indexOf(g.phase);
      if (want > have) {
        if (ph === 'running') this._start(g, by || true);
        else {
          g.phase = ph;
          if (ph === 'cord') {
            g.pullCD = 0;
            g.pullQueued = false;
          }
          if (ph === 'spin') {
            g.spinT = Math.max(g.spinT, +r[3] || 0);
            g.spinNoiseT = 0.6;
            this.g.onSpinUp(g);
          }
        }
      } else if (ph === 'spin' && g.phase === 'spin') g.spinT = Math.max(g.spinT, +r[3] || 0);
    }
    const mask = s.b | 0;
    this.bodies.forEach((body, i) => {
      if (mask & (1 << i) && !body.searched) {
        body.searched = true;
        body.item.visible = false;
        if (this.target && this.target.obj === body) this.searchT = 0;
      }
    });
  }

  // a teammate's repair noises: you hear them working
  remoteFx(kind, k, extra) {
    const g = this.gens[k];
    if (!g) return;
    const a = this.g.audio;
    if (kind === 'clank') a.clank(g.x, g.y + 0.6, g.z, extra ? 1 : 0.55);
    else if (kind === 'glug') a.glug(g.x, g.y + 0.9, g.z);
    else if (kind === 'spark') this.g.onSpark(g, true);
    else if (kind === 'pull') {
      a.cordPull(g.x, g.y + 0.6, g.z, !!extra);
      this.g.particles.burst(g.x - 0.4, g.y + 1.25, g.z, extra ? 4 : 10, { color: [0.35, 0.35, 0.38], speed: 1.2, up: 1.5, life: 1.2, size: 0.09, gravity: 0.6, drag: 1.2 });
    }
  }

  // ---------------- meshes ----------------
  _buildBody(b, world, site, i) {
    const c = site.corpse;
    const y = world.terrain.height(c.x, c.z);
    const r = new RNG(c.seed);
    b.reset();
    const P = placer(b, c.x, y, c.z, c.yaw);
    const pool = new BloodPool();
    const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
    const reach = buildCorpse(b, P, r, (dx,dz) =>
      world.terrain.height(c.x + cs*dx + sn*dz, c.z - sn*dx + cs*dz) - y, pool);
    const mesh = new THREE.Mesh(b.toGeometry(), this.g.world.material);
    pool.bind(mesh.geometry);
    mesh.matrixAutoUpdate = false;
    this.g.scene.add(mesh);

    // the part it was carrying lies by its hand (amber when the sound finds it)
    b.reset();
    const hx = 0.62, hz = 0.5 + reach * 0.4;
    const Q = placer(b, c.x, y, c.z, c.yaw);
    buildToolBag(b, Q, i, hx, hz);
    const item = new THREE.Mesh(b.toGeometry(), this.g.world.material);
    item.matrixAutoUpdate = false;
    this.g.scene.add(item);
    // one of the four out there also had a flare gun (which one changes every night)
    let gun = null;
    if (i > 0) {
      b.reset();
      _e.set(0, c.yaw, 0, 'YXZ');
      const base = new THREE.Matrix4().compose(new THREE.Vector3(c.x, y, c.z), new THREE.Quaternion().setFromEuler(_e), new THREE.Vector3(1, 1, 1));
      const spot = new THREE.Matrix4().makeTranslation(hx + 0.34, 0, hz - 0.3).multiply(new THREE.Matrix4().makeRotationY(2.2 + i));
      buildFlareGun(b, base.multiply(spot));
      gun = new THREE.Mesh(b.toGeometry(), this.g.world.material);
      gun.matrixAutoUpdate = false;
      gun.visible = false;
      this.g.scene.add(gun);
    }
    // world position of the body's centre (for distances / sounds)
    return { site, pool, x: c.x, z: c.z, y, mesh, item, gun, k: -1, searched: false, revealed: false, flies: null };
  }

  _buildGlow(scene, site) {
    const tex = glowTexture();
    const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xffd2a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    core.position.set(site.lamp.x, site.lamp.y - 0.05, site.lamp.z);
    core.scale.setScalar(1.3);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xff9a50, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    halo.position.copy(core.position);
    halo.scale.setScalar(7);
    core.visible = halo.visible = false;
    scene.add(core, halo);
    return { core, halo };
  }

  // ---------------- run lifecycle ----------------
  reset(rng) {
    // camp first, then the sovkhoz and three of the four forest sites in a fresh order (2.1s)
    this.chain = pickChain(rng, this.sites.length);
    this.scrap = this.sites.filter((s, i) => !this.chain.includes(i));
    for (const g of this.gens) if (g.hum) g.hum.stop();
    this.gens = this.chain.map((si, k) => ({
      k, si, site: this.sites[si], spec: CFG.GENERATORS[k],
      x: this.sites[si].x, y: this.sites[si].y, z: this.sites[si].z,
      phase: 'dead', progress: 0, pulls: 0, pullCD: 0, spinT: 0, spinNoiseT: 0,
      hasPart: false, known: k === 0, running: false,
      paid: false, broken: false, breakRev: 0, ranAt: -99, // (2.1q: a running engine can be beaten stopped)
      lamp: 0, flick: 0, hum: null, beaconT: 1.5 + k, clankT: 0.5, sparkT: 1.5,
    }));
    this.contacts = new WeakMap();
    for (const body of this.bodies) {
      body.pool?.reset();
      body.k = this.chain.indexOf(this.sites.indexOf(body.site));
      body.searched = false;
      body.revealed = false;
      body.mesh.visible = true;
      body.item.visible = true;
      if (body.flies) body.flies.stop();
      body.flies = null;
    }
    this.bodies[0].mesh.visible = false; // it wasn't there this morning
    this.bodies[0].item.visible = false;
    // the flare gun lies by one of the bodies out in the forest (never the scrapped site's: the seed is shared)
    const forest = this.chain.slice(1);
    this.flareBody = forest[Math.floor(rng.next() * forest.length) % forest.length];
    this.bodies.forEach((body, i) => {
      if (body.gun) body.gun.visible = i === this.flareBody;
    });
    this.morningOn = false;
    this.target = null;
    this.working = null; // nobody's hands are on an engine at dawn
    this.searchT = 0;
    this.closeNote();
    this.lastTask = '';
    this.pendingTask = null;
    this.count = 0;
    this.dirty = false;
    this.firstRevealDone = false;
    for (let i = 0; i < 5; i++) {
      shared.uLamp.value[i].w = 0;
      shadowLights.lamp[i] = null;
    }
    for (const gl of this.glows) gl.core.visible = gl.halo.visible = false;
  }

  // morning: the camp generator chugs along, its lamp burning in daylight
  setMorning(on) {
    this.morningOn = on;
    const g = this.gens[0];
    g.lamp = on ? 1 : g.lamp;
  }

  // dusk: it coughs, sputters and dies, the lamp flickering out with it — unless you already repaired
  // it: a running camp generator holds its light through every dusk of the shift (you earned it)
  campFail() {
    const g = this.gens[0];
    if (g.running) return;
    this.morningOn = false;
    g.flick = 1.4;
    g.dying = true;
    if (g.hum) {
      g.hum.sputter();
      const h = g.hum;
      g.hum = null;
      setTimeout(() => h.stop(), 1600);
    }
  }

  // each night of the shift: the camp body is out again, and if the flare gun was taken a fresh one
  // lies by another body (never the camp's). The body is picked from the run's seed and the day, so
  // every machine — host or guest — lays it by the same corpse without a word over the wire
  startNight(day = 1, seed = 0) {
    const g = this.gens[0];
    g.dying = false;
    if (!g.running) g.lamp = 0;
    if (g.hum && !g.running) { g.hum.stop(); g.hum = null; }
    this.bodies[0].mesh.visible = true;
    this.bodies[0].item.visible = true;
    const cur = this.bodies[this.flareBody];
    if (day > 1 && cur?.gun && !cur.gun.visible) {
      this.flareBody = 1 + (((seed ^ (day * 0x9e3779b1)) >>> 0) % 4);
      this.bodies.forEach((body, i) => { if (body.gun) body.gun.visible = i === this.flareBody; });
    }
  }

  // back to the menu: every hum, fly and lamp off
  silence() {
    for (const g of this.gens) {
      if (g.hum) g.hum.stop();
      g.hum = null;
      g.lamp = 0;
      g.running = false;
    }
    for (const body of this.bodies) {
      if (body.flies) body.flies.stop();
      body.flies = null;
    }
    this.morningOn = false;
    this.closeNote();
    for (let i = 0; i < 5; i++) {
      shared.uLamp.value[i].w = 0;
      shadowLights.lamp[i] = null;
    }
    for (const gl of this.glows) gl.core.visible = gl.halo.visible = false;
  }

  // ---------------- queries ----------------
  // how much lamp light falls at (x, z) — same falloff as the shader (and a wall in between stops it)
  lampAt(x, z, y = null) {
    let best = 0;
    const R = CFG.LAMP_R;
    const world = this.g.world;
    for (let i = 0; i < LAMP_SLOTS; i++) {
      const L = shared.uLamp.value[i];
      if (L.w <= 0.001) continue;
      const d = Math.hypot(L.x - x, L.z - z);
      if (d > R * 1.5) continue;
      const f = 1 - smoothstep(R * 0.12, R * 1.5, d);
      const v = f * f * Math.min(1, L.w / LAMP_I);
      if (v <= best) continue;
      if (world.losBlocked(L.x, L.y - 0.15, L.z, x, y ?? world.terrain.height(x, z) + 1.3, z, 0.6)) continue;
      best = v;
    }
    return best;
  }

  inLamp(x, z) {
    return this.lampAt(x, z) > 0.18;
  }

  siteAt(site) {
    return t('siteAt')[site.id] || '';
  }

  // the line shown on Tab / when the task changes
  taskText() {
    const g = this.gens.find((q) => !q.running);
    if (!g) return this.g.escape ? this.g.escape.taskText() : '';
    if (g.phase === 'spin') return t('taskSpin');
    if (g.broken) return t('taskRestartGen').replace('{site}', this.siteAt(g.site));
    if (g.hasPart) return t('taskRepair').replace('{site}', this.siteAt(g.site));
    if (g.k === 0) return t('taskCamp');
    if (!g.known) return t('taskFindNext');
    return t('taskFollow').replace('{site}', this.siteAt(g.site));
  }

  // the machine's voice (3.0l: once a pump's too, on the old bog)
  _voice(g, spinning = false) {
    const a = this.g.audio;
    return a.genHum(g.x, g.y + 0.5, g.z, spinning);
  }

  _voiceLevel(voice, k) {
    if (voice.spin) voice.spin(k);
    else if (voice.level) voice.level(0.25 + 0.75 * k);
  }

  // Capture entry even when a long stride straddles the whole puddle.
  // Local and remote contacts are cosmetic and never introduce AI noise.
  bloodContact(p, step, landing) {
    if (!this.contacts) return;
    const prev = this.contacts.get(p);
    if (!p.alive || p.air || p.grounded === false || p.swimming) {
      this.contacts.delete(p);
      return;
    }
    for (const body of this.bodies) {
      if (!body.mesh.visible || Math.abs(p.x-body.x)>1.3 || Math.abs(p.z-body.z)>1.4 ||
          Math.abs(p.y-body.y)>.25 || !body.pool.contains(p.x,p.z)) continue;
      if (!landing && prev?.pool===body.pool && (!step || this.g.time-prev.time<.15)) return;
      if (!landing && !step && !(p.speed>.18)) return;
      const power = landing ? .64+.36*landing.k : step?.intensity ?? (p.crouching ? .15 : p.sprinting ? .88 : .43);
      this.contacts.set(p,{pool:body.pool,time:this.g.time});
      body.pool.strike(p.x,body.y,p.z,power,p.vx,p.vz);
      this.g.audio.bloodStep?.(p.x,body.y,p.z,power);
      return true;
    }
    this.contacts.delete(p);
    return false;
  }

  // ---------------- per frame ----------------
  update(dt, night) {
    const game = this.g;
    const p = game.player;
    const ears = game.ears();
    const audio = game.audio;

    for (const body of this.bodies) body.pool?.advance(dt);
    // lamps + hum
    for (const g of this.gens) {
      let want = g.running || (g.k === 0 && this.morningOn) ? 1 : 0;
      if (g.phase === 'spin') want = 0.25 * smoothstep(0, g.spec.spin, g.spinT) * (Math.random() < 0.3 ? 1 : 0.2);
      g.lamp = damp(g.lamp, want, g.running ? 3 : 6, dt);
      if (g.dying) g.lamp = damp(g.lamp, 0, 1.6, dt);
      let I = g.lamp;
      if (g.flick > 0) {
        g.flick -= dt;
        I *= Math.random() < 0.45 ? 0.15 : 1;
      }
      const L = shared.uLamp.value[g.si];
      L.set(g.site.lamp.x, g.site.lamp.y, g.site.lamp.z, I * LAMP_I);
      // its shadows are drawn from just under the shade (the shade itself doesn't count)
      if (I > 0.004) {
        const sl = shadowLights.lamp[g.si] || (shadowLights.lamp[g.si] = { x: 0, y: 0, z: 0, R: 0, near: 0.1 });
        sl.x = g.site.lamp.x;
        sl.y = g.site.lamp.y - 0.15;
        sl.z = g.site.lamp.z;
        sl.R = CFG.LAMP_R * 1.5;
      } else shadowLights.lamp[g.si] = null;
      const gl = this.glows[g.si];
      gl.core.visible = gl.halo.visible = I > 0.01;
      gl.core.material.opacity = Math.min(1, I * 1.2);
      gl.halo.material.opacity = I * 0.22;
      const wantHum = (g.running || (g.k === 0 && this.morningOn && !g.dying)) && audio.ready;
      if (wantHum && !g.hum) g.hum = this._voice(g);
      if (!wantHum && g.hum && !g.dying) { g.hum.stop(); g.hum = null; }
    }
    if (!night) {
      // (3.1p) the morning is for work too: what lies about is picked up, a body searched, a cupboard opened, the
      // kit used. Only the generators, the shelter and the camp's loudspeaker are the night's — and the car stays
      // shut (its parts can be hauled and fitted, 2.1q). It used to be doors only, and «nothing picks up».
      if (game.state === 'morning' && p.alive) {
        if (this.note) {
          this.note.t -= dt;
          if (this.note.t <= 0) this.closeNote();
        }
        this._interact(dt, 'day');
      }
      return;
    }

    // flies around the bodies (you hear them before you find them)
    for (const body of this.bodies) {
      if (!body.mesh.visible) continue;
      const d = Math.hypot(body.x - ears.x, body.z - ears.z);
      if (d < 15 && !body.flies && audio.ready) body.flies = audio.flies(body.x, body.y + 0.3, body.z);
      else if (d > 20 && body.flies) { body.flies.stop(); body.flies = null; }
    }

    // radio beacons on generators you know about
    for (const g of this.gens) {
      if (!p.alive) break;
      if (!g.known || g.running || g.phase === 'spin') continue;
      g.beaconT -= dt;
      if (g.beaconT > 0) continue;
      const d = Math.hypot(g.x - p.x, g.z - p.z);
      g.beaconT = 2.2 + 2.8 * clamp(d / 90, 0, 1);
      if (d < 3) continue;
      audio.beacon(g.x, g.y + 1.1, g.z);
      // where it is relative to where you're looking (right = positive)
      const dx = g.x - p.x, dz = g.z - p.z;
      const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
      game.hud.beacon(Math.atan2(dx * -fz + dz * fx, dx * fx + dz * fz), d);
      game.radar.blip(g.x, g.z, 'beacon');
    }

    // generators working on their own (spin-up)
    for (const g of this.gens) {
      if (g.phase !== 'spin') continue;
      g.spinT += dt;
      g.spinNoiseT -= dt;
      if (g.hum) this._voiceLevel(g.hum, g.spinT / g.spec.spin);
      else if (audio.ready) g.hum = this._voice(g, true);
      if (g.spinNoiseT <= 0) {
        g.spinNoiseT = 1.8;
        game.noise(g.x, g.z, g.spec.spinLoud, 'repair'); // the machine itself: only the host's monsters listen
        game.particles.burst(g.x, g.y + 1.0, g.z, 8, { color: [1, 0.8, 0.45], speed: 3, up: 2, life: 0.5, size: 0.05, gravity: -6, drag: 1.5 });
      }
      if (g.spinT >= g.spec.spin) this._start(g);
    }

    // note
    if (this.note) {
      this.note.t -= dt;
      if (this.note.t <= 0) this.closeNote();
    }

    if (p.alive) this._interact(dt);
    else if (this.target) {
      this.target = null;
      game.hud.setUse(null);
    }

    // task changes surface for a moment (once the intro has had its say)
    const task = this.taskText();
    if (task !== this.lastTask) {
      this.lastTask = task;
      this.pendingTask = task;
    }
    if (this.pendingTask && game.intro.itHearsT < 0 && game.firstPingT >= 0 && game.time > game.firstPingT + 3.5) {
      game.hud.task();
      this.pendingTask = null;
    }
  }

  // mode: false — the night, everything; true — doors (and a part, a friend, a cupboard: dawn's winch); 'day' — the
  // morning: everything but the night's own work (generators, the shelter, the loudspeaker, the car's seats)
  _interact(dt, doorsOnly = false) {
    const day = doorsOnly === 'day';
    if (day) doorsOnly = false;
    const game = this.g;
    // the page you just found lies over everything: while it is open nothing asks for your hands
    // (the prompt used to keep searching for a target under it and stayed after it closed)
    if (this.note) {
      this.target = null;
      this.searchT = 0;
      game.hud.setUse(null);
      return;
    }
    const p = game.player;
    const input = game.input;
    this.working = null; // set again below while your hands are actually on an engine
    if (game.inventory?.active) { this.target = null; this.searchT = 0; game.hud.setUse(null); return; }
    if (game.expedition?.onTower) {
      this.target = null;
      this.searchT = 0;
      game.cabinets.pry = null;
      game.expedition.towerPrompt();
      return;
    }
    const f = p.forward();
    const es = game.escape;
    const seated = !!es && es.mySeat >= 0;
    const riding = !!game.motos && game.motos.rider >= 0; // in the saddle, E is only "step off"
    const hands = !doorsOnly && !p.carrying && !(es && es.held) && !seated; // (with someone on your shoulder — or a part in your arms — you can still shove a door)
    // what's in front of you
    let best = null, bd = 1e9;
    const consider = (obj, x, z, r, kind) => {
      const dx = x - p.x, dz = z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > r) return;
      const facing = d < 1.1 ? 1 : (dx * f.x + dz * f.z) / d;
      if (facing < 0.25) return;
      const score = d * (1.6 - facing);
      if (score < bd) { bd = score; best = { obj, kind, d }; }
    };
    if (hands && riding) {
      game.motos.consider(consider); // the machine under you: E steps off
    } else if (hands) {
      for (const body of this.bodies) if (!body.searched && body.mesh.visible) consider(body, body.x, body.z, USE_R_BODY, 'body');
      if (!day) for (const g of this.gens) if (!g.running) consider(g, g.x, g.z, USE_R_GEN, 'gen');
      for (const s of this.scrap || []) consider(s, s.x, s.z, USE_R_GEN, 'genScrap'); // this shift's stood-down machine: look, don't touch
      if (game.rescue) game.rescue.consider(consider);
      if (game.glows) game.glows.consider(consider);
      if (game.torch) game.torch.consider(consider);
      if (game.camItem) game.camItem.consider(consider); // (4.0)
      if (game.tools) game.tools.consider(consider);
      game.inventory?.consider(consider);
      game.partMap?.consider(consider);
      if (game.training) { game.train?.consider(consider); game.motos?.consider(consider); }
      for (const body of this.bodies) if (body.searched && body.gun?.visible) consider(body, body.x, body.z, USE_R_BODY, 'bodyGun');
      if (game.expedition) game.expedition.consider(day ? (o, x, z, r, k) => { if (k !== 'campSpeaker') consider(o, x, z, r, k); } : consider);
    }
    // (2.1q: the morning is for hauling too — a part may be picked up, carried and fitted in daylight;
    // sitting in the car and driving off still belong to the night)
    if (es && !riding) es.consider(doorsOnly || day ? (o, x, z, r, k) => { if (k === 'part' || k === 'carFit') consider(o, x, z, r, k); } : consider);
    if (game.doors && !seated && !riding) game.doors.consider(consider);
    // cupboards (in the morning too: the first-aid hut is right by the camp) — and someone caught in one
    if (game.cabinets && !seated && !riding) game.cabinets.consider(consider, !p.carrying && !(es && es.held));
    // (2.1r: and in the morning, a friend on the ground or on the cot — dawn raised nobody, so hands do it)
    if ((doorsOnly || (day && !hands)) && game.rescue && !seated && !riding) game.rescue.consider(consider);
    // (4.2) a friend tied to the angler's tree: night, dawn, morning — hands free, on your feet
    if (game.angler && !p.carrying && !(es && es.held) && !seated && !riding) game.angler.consider(consider);
    if (best && this.target && best.obj !== this.target.obj) this.searchT = 0;
    this.target = best;
    if (!best || best.kind !== 'lookout') game.expedition?.idle();
    if (!best || best.kind !== 'cabinet' || !best.obj.locked) game.cabinets.pry = null;

    const held = input.useHeld;
    const pressed = game.events.includes('useDown');
    const still = p.speed < 0.6;
    const hud = game.hud;
    const T = (key) => t(input.touch ? key + 'T' : key); // touch has no E key: name the button instead
    if (game.rescue && (!best || (best.kind !== 'mate' && best.kind !== 'cot'))) game.rescue.idle();
    const escKind = !!best && ESC_KINDS.has(best.kind);
    if (es && !escKind) es.idle(dt);
    if (!best) {
      this.searchT = 0;
      // your hands are full: say what R does (and F, with a part)
      let line = null;
      if (es && es.held) line = T('usePartHeld');
      else if (p.carrying && es && es.canLoad()) line = T('useLoadCar');
      else if (p.carrying && game.rescue) line = game.rescue.carryPrompt(T);
      hud.setUse(line, 0, false);
      return;
    }
    const o = best.obj;
    if (best.kind === 'bagDrop') { this.searchT = 0; game.inventory.interact(o, pressed, T); return; }
    if (best.kind === 'untie') { this.searchT = 0; game.angler.interactUntie(dt, held, T); return; }
    if (best.kind === 'rack') { this.searchT = 0; game.train.interact(best, dt, held, still, T); return; }
    if (best.kind === 'moto') { this.searchT = 0; game.motos.interact(best, dt, held, still, T); return; }
    if (best.kind === 'bodyGun') {
      this.searchT = 0;
      const ok = game.inventory.canReceive('flare',false,true);
      hud.setUse(ok ? `${T('useTake')} ${t('flareGun')}` : t('bagFull'), 0, ok);
      if (pressed && ok) game.onFlareFound(false, o);
      return;
    }
    if (best.kind === 'fieldTool') {
      this.searchT = 0;
      game.tools.interact(best, pressed, T);
      return;
    }
    if(best.kind==='partMap'){this.searchT=0;game.partMap.interact(pressed,T);return;}
    if (best.kind === 'lookout' || best.kind === 'campSpeaker' || best.kind === 'campGenerator') {
      this.searchT = 0;
      game.expedition.interact(best, dt, held, pressed, T);
      return;
    }
    if (escKind) {
      this.searchT = 0;
      es.interact(best, dt, held, pressed, still, T);
      return;
    }
    if (CAB_KINDS.has(best.kind)) {
      this.searchT = 0;
      game.cabinets.interact(best, dt, held, pressed, T);
      return;
    }
    if (best.kind === 'door') {
      this.searchT = 0;
      hud.setUse(T(game.doors.prompt(o)), 0, true);
      if (pressed) game.doors.use(o);
      return;
    }
    if (best.kind === 'mate' || best.kind === 'cot') {
      this.searchT = 0;
      game.rescue.interact(best, dt, held, still, T);
      return;
    }
    if (best.kind === 'glow') {
      this.searchT = 0;
      hud.setUse(T('useGlowPick'), 0, true);
      if (pressed) game.glows.pick(o);
      return;
    }
    if (best.kind === 'torch') {
      this.searchT = 0;
      hud.setUse(T('useTorch'), 0, true);
      if (pressed) game.torch.take(o);
      return;
    }
    if (best.kind === 'camera') {
      this.searchT = 0;
      const ok = game.inventory.canReceive('camera');
      hud.setUse(ok ? T('useCamera') : t('bagFull'), 0, ok);
      if (pressed && ok) game.camItem.take(o);
      return;
    }
    if (best.kind === 'body') {
      if (held && still) this.searchT += dt;
      else this.searchT = Math.max(0, this.searchT - dt * 2);
      hud.setUse(T('useSearch'), this.searchT / SEARCH_TIME, true);
      if (this.searchT >= SEARCH_TIME) {
        this.searchT = 0;
        this._search(o);
      }
      return;
    }
    if (best.kind === 'genScrap') { hud.setUse(t('genScrap'), 0, false, true); return; } // stood down this shift: scrap
    // generator
    const g = o;
    const spec = g.spec;
    if (g.phase === 'spin') { hud.setUse(t('useSpin'), g.spinT / spec.spin, false); return; }
    if (!g.hasPart) { hud.setUse(t('useNeed').replace('{part}', t('parts')[spec.part]), 0, false, true); return; }
    if (g.phase === 'cord') {
      hud.setUse(T('useCord').replace('{n}', g.pulls).replace('{m}', spec.pulls), g.pulls / spec.pulls, true);
      g.pullCD -= dt;
      if (pressed) g.pullQueued = true; // a press during the cooldown isn't lost, just delayed
      if (g.pullQueued && g.pullCD <= 0) {
        g.pullQueued = false;
        this._pull(g);
        game.fieldView?.startPull?.(g);
        this.working = g; // the starter cord is wrung with both hands too
      }
      return;
    }
    if (g.broken) { // beaten stopped in the night (2.1q): crank it back up
      hud.setUse(T('useGenRestart'), g.progress, true);
      if (held && still) { this._work(g, dt); this.working = g; }
      return;
    }
    hud.setUse(T('useHold').replace('{action}', t('actions')[spec.part]), g.progress, true);
    if (held && still) { this._work(g, dt); this.working = g; }
  }

  _search(body) {
    const game = this.g;
    body.searched = true;
    body.item.visible = false;
    const gun = !!body.gun && body.gun.visible;
    const k = body.k;
    if (k < 0) { // the body by the scrapped generator: whoever he was, his part fits nothing any more
      if (game.sync) game.sync.ev('fd', this.bodies.indexOf(body), -1);
      game.stats.bodies++;
      game.audio.heartbeat(0.7);
      this.openNote(t('noteKicker'), t('noteScrap'));
      return;
    }
    const g = this.gens[k];
    g.hasPart = true;
    g.known = true;
    this.dirty = true;
    if (game.sync) game.sync.ev('fd', this.bodies.indexOf(body), k);
    const next = this.gens[k + 1];
    if (next && !next.running) {
      next.known = true;
      next.beaconT = 3.5;
    }
    game.onCorpseSearched(body, k);
    const nextSite = next ? this.siteAt(next.site) : '';
    const text = t('notes')[k].replace('{next}', nextSite);
    this.openNote(`${t('noteKicker')} · ${t('parts')[g.spec.part]}${gun ? ` + ${t('flareGun')}` : ''}`, text);
    if (gun) game.onFlareFound(false, body);
  }

  openNote(kicker, text) {
    this.note = { t: NOTE_SECONDS };
    const hud = this.g.hud;
    // the page you found covers the prompt: drop the "hold E to search" under it, or it comes back
    // when the note goes (it was never told the search had finished)
    hud.setUse(null);
    hud.setHint(null);
    hud.showNote(kicker, text);
    this.g.audio.paper();
  }

  closeNote() {
    if (!this.note) return;
    this.note = null;
    this.searchT = 0;
    this.target = null;
    this.g.hud.showNote(null); // the HUD puts away the prompt and the hint with it
  }

  _work(g, dt) {
    const game = this.g;
    const spec = g.spec;
    if (g.phase === 'dead') g.phase = 'work';
    g.progress = Math.min(1, g.progress + dt / (g.broken ? CFG.GEN_BREAK.restartDur : spec.dur));
    this.dirty = true;
    g.clankT -= dt;
    if (g.clankT <= 0) {
      g.clankT = spec.clank[0] + Math.random() * (spec.clank[1] - spec.clank[0]);
      if (spec.part === 'fuel') game.audio.glug(g.x, g.y + 0.9, g.z);
      else game.audio.clank(g.x, g.y + 0.6, g.z, spec.mode === 'clank' ? 1 : 0.55);
      if (game.sync) game.sync.ev('fx', spec.part === 'fuel' ? 'glug' : 'clank', g.k, spec.mode === 'clank' ? 1 : 0);
      game.playerNoise(g.x, g.z, spec.clankLoud, 'repair');
      game.addTrauma(spec.mode === 'clank' ? 0.05 : 0.02);
    }
    if (spec.mode === 'spark') {
      g.sparkT -= dt;
      if (g.sparkT <= 0) {
        g.sparkT = spec.spark[0] + Math.random() * (spec.spark[1] - spec.spark[0]);
        game.onSpark(g);
        if (game.sync) game.sync.ev('fx', 'spark', g.k);
      }
    }
    if (g.progress >= 1) {
      if (spec.mode === 'cord') {
        g.phase = 'cord';
        g.pullCD = 0;
        g.pullQueued = false;
      } else if (spec.mode === 'spinup') {
        g.phase = 'spin';
        g.spinT = 0;
        g.spinNoiseT = 0.6;
        game.onSpinUp(g);
      } else this._start(g);
    }
  }

  _pull(g) {
    const game = this.g;
    const spec = g.spec;
    g.pulls++;
    g.pullCD = 0.75;
    this.dirty = true;
    const ok = g.pulls >= spec.pulls;
    game.audio.cordPull(g.x, g.y + 0.6, g.z, ok);
    if (game.sync) game.sync.ev('fx', 'pull', g.k, ok ? 1 : 0);
    game.playerNoise(g.x, g.z, spec.pullLoud, 'repair');
    game.addTrauma(0.08);
    game.particles.burst(g.x - 0.4, g.y + 1.25, g.z, ok ? 4 : 10, { color: [0.35, 0.35, 0.38], speed: 1.2, up: 1.5, life: 1.2, size: 0.09, gravity: 0.6, drag: 1.2 });
    if (ok) this._start(g);
  }

  // by: null = you (or the machine), a teammate, or true = someone else
  _start(g, by = null) {
    if (g.running) return;
    const game = this.g;
    g.phase = 'running';
    g.running = true;
    g.broken = false;
    g.ranAt = game.time;
    g.flick = 1.2;
    if (g.hum) this._voiceLevel(g.hum, 1); // a spun-up machine just keeps going
    this.count = this.gens.filter((q) => q.running).length;
    if (!by) this.dirty = true;
    else game.audio.genStart(g.x, g.y + 0.6, g.z);
    game.onGeneratorStarted(g, this.count, by && by !== true ? by : null);
  }

  // the host's word: a thing beat this engine until it stopped (2.1q). The part stays in it;
  // the work does not. Guests get here through the revision in the state merge, not an event.
  hostBreakGen(g) {
    if (!g.running) return;
    g.breakRev = (g.breakRev | 0) + 1;
    this._broken(g);
    this.dirty = true;
    this.g.onGenBroken(g, false);
  }

  // what a beaten-stopped generator looks like on every machine
  _broken(g) {
    g.running = false;
    g.phase = 'dead';
    g.progress = 0;
    g.pulls = 0;
    g.spinT = 0;
    g.broken = true;
    g.flick = 1.2;
    g.beaconT = 1.2; // it calls for help again, like any engine that is not running
    this.count = this.gens.filter((q) => q.running).length;
    if (g.hum) {
      g.hum.sputter();
      const h = g.hum;
      g.hum = null;
      setTimeout(() => h.stop(), 1600);
    }
  }

  // a sound wave just found something
  onFront(s) {
    const game = this.g;
    for (const body of this.bodies) {
      if (body.revealed || !body.mesh.visible) continue;
      const d = Math.hypot(body.x - s.x, body.y + 0.3 - s.y, body.z - s.z);
      if (d > s.prevR && d <= s.curR && d <= s.radius) {
        body.revealed = true;
        if (!body.searched) {
          game.audio.discover(body.x, body.y + 0.4, body.z);
          game.radar.blip(body.x, body.z, 'beacon');
        }
      }
    }
  }
}
