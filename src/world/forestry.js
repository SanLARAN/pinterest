// Detail meshes stay in the same static chunks and shadow lists as their owners.
// Geometry only: no extra colliders, draw calls, interaction anchors or random draws.
import { KIND } from './builder.js';
import { GK } from '../ui/garageSet.js';

const TAU = Math.PI * 2;

// Half sunk, open on top. An intact box lid used to hide the water inside.
export function dinghy(b) {
  const sections = [[-1.42,.41,.54],[-.65,.58,.49],[.44,.59,.51],[1.08,.41,.57],[1.62,.035,.68]];
  const top = ([z,w,h],s) => [s*w,h,z];
  const keel = ([z,w],s) => [s*w*.49,.01,z*.86];
  for (const s of [-1,1]) {
    for (let j=1;j<sections.length;j++) {
      const a = sections[j-1], c = sections[j];
      const hull = [keel(a,s),keel(c,s),top(c,s),top(a,s)];
      b.quadN(...hull,[s,0,0],GK.CANVAS);
      b.quadN(...hull,[-s,0,0],KIND.WOOD);
      b.limb(top(a,s),top(c,s),.037,.037,GK.WOODDARK,5);
      b.limb(keel(a,s),top(a,s),.025,.025,GK.WOODDARK,4);
    }
  }
  const aft = sections[0];
  for (const n of [-1,1]) b.quadN(keel(aft,-1),keel(aft,1),top(aft,1),top(aft,-1),[0,0,n],KIND.WOOD);
  for (const z of [-.7,.42]) {
    b.quadN([-.51,.39,z-.11],[.51,.39,z-.11],[.51,.39,z+.11],[-.51,.39,z+.11],[0,1,0],GK.WOODDARK);
  }
  b.limb([-.34,.55,-1.38],[.3,.57,.97],.027,.023,KIND.WOOD,6);
  b.limb([-.36,.55,-1.43],[-.45,.54,-1.78],.046,.078,GK.WOODDARK,5);
}

// Staggered star-shaped whorls. Keep the covered underside: a player can stand
// directly beneath a crown, and the world material culls back faces.
export function spruce(b, trunkH, layers, radius, phase) {
  b.cylinder(6, .255, .075, trunkH + (layers - 1) * 1.26, KIND.BARK, { capTop: false });
  for (let i=0;i<4;i++) {
    const a=phase+1.57*i;
    b.limb([0,.78,0],[.84*Math.sin(a),.15,.84*Math.cos(a)],.133,.035,KIND.BARK,4);
  }
  let y = trunkH, r = radius;
  for (let i = 0; i < layers; i++) {
    const n = 16 - i * 2, ph = phase + 1.71 * i;
    const h = 2.92 - i * .26;
    const tip = [.12 * Math.cos(ph), y + h, .12 * Math.sin(ph)];
    const hub = [0, y + .33, 0];
    const rim = [];
    for (let j = 0; j < n; j++) {
      const t = ph + (j + .15 * Math.sin(17*j + ph)) * TAU/n;
      const spread = j % 2 ? .54 : 1;
      const len = r * (spread + .11 * Math.sin(4.3*t + i));
      const drop = (j % 2 ? .31 : -.19) + .21 * Math.cos(3.6*t - phase);
      rim.push([Math.cos(t)*len, y + drop, Math.sin(t)*len]);
    }
    for (let j = 0; j < n; j++) {
      const a = rim[j], c = rim[(j+1)%n];
      b.tri(c, a, tip, KIND.CANOPY, j % 2 ? 2 : 4);
      b.tri(hub, a, c, KIND.CANOPY, 5);
    }
    y += h * .49;
    r *= .756;
  }
}

// Work from the same local axes as the field repair animation. The starter
// grille faces +Z, all the high-value silhouettes stay inside the roll cage.
export function generatorTrim(b, place) {
  const box = (x,y,z,w,h,d,m,rz=0) => {
    place(x,y,z,0,0,rz);
    b.box(w,h,d,m);
  };
  const disc = (x,y,z,r,d,m,n=10) => {
    place(x,y,z,Math.PI/2);
    b.cylinder(n,r,r,d,m,{capBottom:true});
  };
  // Pressed shroud with seven diagonal vents, six fasteners and the pull hub.
  disc(.3,.42,.386,.179,.014,GK.DARK,16);
  for (let j=-3;j<=3;j++) {
    const t=j*.044;
    box(.3-t*.35,.42+t*.937,.402,2*Math.sqrt(.174**2-t*t),.013,.009,GK.TIN,.358);
  }
  disc(.3,.42,.405,.071,.016,GK.DARK);
  disc(.3,.42,.421,.052,.006,GK.REDPAINT);
  disc(.3,.42,.427,.019,.009,GK.TIN,6);
  for (let j=0;j<6;j++) {
    const a=TAU*j/6;
    disc(.3+Math.cos(a)*.188,.42+Math.sin(a)*.188,.389,.009,.009,GK.CHROME,6);
  }
  // Instrument pod, analogue voltmeter under glass and two Bakelite sockets.
  box(-.302,.442,.34,.414,.342,.038,GK.TIN);
  box(-.302,.442,.363,.39,.315,.019,GK.DARK);
  box(-.387,.518,.375,.145,.098,.014,GK.PAPER);
  box(-.384,.507,.383,.006,.062,.003,GK.REDPAINT,-.38);
  for(let i=0;i<5;i++) box(-.434+.024*i,.549,.383,.004,.013,.003,GK.DARK);
  for(const x of [-.40,-.267]) {
    disc(x,.368,.374,.054,.022,GK.RUBBER);
    disc(x,.368,.396,.041,.004,GK.TIN);
    for(const dx of [-.017,.017]) disc(x+dx,.368,.4,.008,.003,GK.DARK,6);
  }
  box(-.16,.518,.386,.059,.074,.032,GK.REDPAINT,.04);
  box(-.16,.367,.381,.043,.082,.021,GK.CONCRETE);
  for(const x of [-.48,-.124]) for(const y of [.302,.58]) disc(x,y,.372,.008,.006,GK.CHROME,6);
  // Side intake fins, rear slats and tank straps. Usually seen from the trail.
  for(const s of [-1,1]) {
    box(.565*s,.425,0,.027,.41,.474,GK.DARK);
    for(let i=0;i<7;i++) box(.58*s,.27+.05*i,0,.018,.021,.418,GK.TIN);
    box(.05+s*.303,.842,0,.052,.249,.492,GK.DARK);
    box(.05+s*.303,.846,0,.036,.252,.498,GK.TIN);
    box(.62*s,.98,0,.046,.048,.68,GK.DARK);
    box(.62*s,.98,0,.064,.067,.33,GK.RUBBER);
  }
  box(0,.438,-.302,.76,.35,.015,GK.DARK);
  for(let j=0;j<6;j++) box(0,.315+j*.049,-.318,.715,.017,.024,GK.TIN);
  box(.05,.81,.252,.35,.092,.008,GK.DARK);
  for(let i=0;i<7;i++) box(-.085+i*.044,.81,.258,.019,.071,.005,KIND.METAL,-.35);
  place(-.518,1.26,-.218);
  b.cylinder(9,.065,.065,.079,GK.RUST);
  place(-.518,1.338,-.218);
  b.cylinder(9,.049,.049,.003,GK.DARK);
  // A rubber lead hanging from the recoil handle and the underside of the tank.
  place(0,0,0);
  const lead=[[.22,.65,.315],[.114,.53,.382],[.052,.267,.39],[-.046,.153,.391],[-.18,.124,.373],[-.267,.22,.373],[-.267,.365,.41]];
  for(let i=1;i<lead.length;i++) b.limb(lead[i-1],lead[i],.011,.011,GK.RUBBER,5);
  box(.212,.645,.352,.137,.04,.055,GK.RUBBER,.23);
  // Keep the tool case planted on the deck; it used to float by 12 cm.
  place(-.95,.016,.55,0,.5);
  b.box(.42,.202,.215,GK.REDPAINT,{bottom:true});
  place(-.95,.219,.55,0,.5);
  b.box(.425,.026,.22,GK.DARK);
  for(const s of [-1,1]) {
    b.limb([s*.07,0,0],[s*.07,.069,0],.011,.011,GK.TIN);
    b.limb([s*.135,.014,.113],[s*.135,-.054,.113],.012,.012,GK.CHROME);
  }
  b.limb([-.07,.069,0],[.07,.069,0],.015,.015,GK.RUBBER);
}
