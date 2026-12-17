// Remains of the patrol. Draw these with the surrounding static chunk so
// visibility, shadowing and sonar stay identical to every other forest prop.
import { RNG } from '../core/rng.js';
import { GK } from '../ui/garageSet.js';
import { KIND } from './builder.js';
import { CAP } from './caps.js';

const TAU = Math.PI * 2;

function line(b, n, at, width, colour) {
  let a = at(0);
  for (let i=1;i<=n;i++) {
    const p = at(i/n);
    b.limb(a,p,width,width,typeof colour === 'function' ? colour(i) : colour,5);
    a=p;
  }
}

function cookFire(b,y) {
  b.place(0,y,0);
  for (let i=0;i<3;i++) {
    const a=i*TAU/3+.21;
    b.limb([.96*Math.cos(a),0,.96*Math.sin(a)],[-.11*Math.cos(a),2.02,-.11*Math.sin(a)],.041,.025,KIND.BARK,7);
  }
  line(b,26,t=>[.064*Math.sin(t*TAU*3),1.71+.1*t,.064*Math.cos(t*TAU*3)],.015,GK.SEAT);
  b.limb([0,1.8,0],[0,1.45,0],.011,.011,GK.TIN);
  line(b,9,t=>[.196*Math.cos(t*Math.PI),1.27+.19*Math.sin(t*Math.PI),0],.009,GK.TIN);
  b.place(0,y+.97,0);
  b.cylinder(14,.134,.196,.32,GK.DARK);
  for (const [h,r,c] of [[.31,.2,GK.TIN],[.331,.181,GK.RUST],[.35,.037,GK.DARK]]) {
    b.limb([0,h,0],[0,h+.022,0],r,r*.97,c,14);
  }
  for (const [x,z] of [[1.63,2.38],[1.84,2.05]]) {
    b.place(x,y+.014,z,0,2.4);
    b.cylinder(12,.057,.061,.116,GK.PAPER,{capBottom:true});
    b.limb([0,.114,0],[0,.12,0],.062,.062,GK.GATE,12);
    b.limb([0,.119,0],[0,.121,0],.056,.056,GK.SEAT,12);
    line(b,8,t=>[.055+.045*Math.sin(t*Math.PI),.066+.038*Math.cos(t*Math.PI),0],.007,GK.TIN);
  }
}

function landing(b,x,y,z) {
  // Split support piles, a striped buoy, wet line and the missing handrail.
  b.place(x,y,z);
  for (const v of [-1,1]) {
    b.limb([0,-.7,v],[0,.97,v],.082,.071,KIND.WOOD,9);
    line(b,30,t=>[.084*Math.sin(4*TAU*t),.78+.119*t,v+.084*Math.cos(4*TAU*t)],.016,GK.SEAT);
    line(b,12,t=>[-3.14*t,.84-.198*Math.sin(Math.PI*t),v],.019,GK.SEAT);
    b.limb([-3.14,-.6,v],[-3.14,.91,v],.064,.051,KIND.BARK,8);
  }
  b.limb([-.65,.80,1],[0,.87,1],.026,.026,GK.SEAT);
  line(b,36,t=>[-.65+.34*Math.cos(TAU*t),.85+.34*Math.sin(TAU*t),1.04],.078,i=>i%9<3 ? GK.PAPER : GK.REDPAINT);
  line(b,18,t=>[-1.28+t*1.28,.84-.19*Math.sin(Math.PI*t),1.09],.011,KIND.WOOD);
  line(b,55,t=>[-1.27+(.155+t*.139)*Math.cos(4*TAU*t),.522,.47+(.155+t*.139)*Math.sin(4*TAU*t)],.016,GK.SEAT);
  const r = new RNG(724);
  for (const sign of [-1,1]) {
    for(let i=0;i<90;i++) {
      const px=r.float(-3,1), pz=sign*r.float(1.7,5.7), h=r.float(.4,1.46);
      b.place(x+px,y,z+pz,0,r.float(0,TAU));
      b.tri([-.025,-.17,0],[.021,-.17,0],[.21,h,0],KIND.LEAF);
      if (i%4) continue;
      b.limb([0,-.22,0],[.08,h,0],.009,.006,GK.CANVAS,3);
      b.limb([.08,h,0],[.097,h+.16,0],.025,.018,GK.SEAT,6);
    }
  }
}

export function fieldSites(w) {
  const camp = w.landmarks.find(l=>l.id==='camp');
  w.addProp(camp.x,camp.z,b=>cookFire(b,w.terrain.height(camp.x,camp.z)));
  const L=w.lake, x=L.x-L.r+4.4;
  w.addProp(x,L.z,b=>landing(b,x,L.y,L.z));
  // These posts stand outside the deck's walking strip.
  for(const dx of [0,-3.14]) for (const side of [-1,1])
    w.col.circle(x+dx,L.z+side,.078,.97,CAP.WOOD);

  // The paths remain dark at night. Bands identify the way back at forks.
  w.trailPosts=[];
  for(const [id,bands] of [['east',1],['north',2],['south',3],['west',2],['cross',3],['pier',1],['graves',2]]) {
    const fork=w.trails.nodes.get(id);
    if(!fork) continue;
    for(let j=0;j<20;j++) {
      const angle=TAU*j/20, px=fork.x+2.35*Math.cos(angle), pz=fork.z+2.35*Math.sin(angle);
      if (!w.col.free(px,pz,.52) || w.trails.near(px,pz,1.6)) continue;
      const y=w.terrain.height(px,pz);
      w.addProp(px,pz,b=>{
        b.place(px,y-.09,pz,0,angle);
        b.cylinder(6,.102,.089,1.37,KIND.WOOD);
        b.limb([0,1.37,0],[0,1.54,0],.096,.013,GK.SEAT,6);
        for(let i=0;i<bands;i++) {
          const h=1.263-.118*i;
          b.limb([0,h,0],[0,h+.073,0],.103,.103,GK.REDPAINT,6);
        }
        b.limb([0,.88,0],[0,.94,0],.103,.103,GK.PAPER,6);
      });
      w.col.circle(px,pz,.102,1.45,CAP.WOOD);
      w.trailPosts.push({id,x:px,z:pz,bands});
      break;
    }
  }
}
