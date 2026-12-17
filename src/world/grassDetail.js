import * as THREE from 'three';
import { RNG, smoothstep } from '../core/rng.js';

// Only the immediate surroundings need individual curved leaves. The same
// seed and terrain triangle always give the same root after a tile is recycled.
const TILE = 8, GRID = 25, SLOTS = 4;
const tuft = () => {
  const pos=[], index=[], profile=[];
  const rng=new RNG(0x73656467);
  for (let i=0;i<18;i++) {
    const a=2.4*i+rng.float(-.38,.38), dx=Math.cos(a), dz=Math.sin(a);
    const reach=rng.float(.075,.28), s=rng.float(.012,.153);
    const h=rng.float(.51,1.14), w=rng.float(.007,.017), tint=rng.next();
    const start=pos.length/3, stalk=i===16;
    for (const [t,width] of [[0,1],[.5,.76],[.81,.42],[1,0]]) {
      const r=s+reach*t*t;
      for (let sign=-1;sign<=1;sign+=2) {
        const offset=sign*w*width;
        pos.push(dx*r-dz*offset,h*t*(stalk?1.26:1)-.14*t*t*reach,dz*r+dx*offset);
        profile.push(t,tint,sign,i);
        if (!width) break;
      }
    }
    for (const j of [start,start+2]) index.push(j,j+1,j+2,j+1,j+3,j+2);
    index.push(start+4,start+5,start+6);
    // A nodding seed head, with a second side so it reads in silhouette.
    if (stalk) {
      const r=s+reach, y=h*1.26-.14*reach;
      for (const side of [-1,1]) {
        const j=pos.length/3;
        pos.push(dx*r,y-.07,dz*r, dx*r-.007*side,y+.04,dz*r-.006, dx*r+.007*side,y+.06,dz*r+.006, dx*r+.015,y+.14,dz*r);
        for (let k=0;k<4;k++) profile.push(1,1.45,0,i);
        index.push(j,j+1,j+2,j+2,j+1,j+3);
      }
    }
  }
  return { position:new THREE.Float32BufferAttribute(pos,3), shape:new THREE.Float32BufferAttribute(profile,4),
    index:new THREE.Uint16BufferAttribute(index,1) };
};

const vert = /* glsl */ `
attribute vec4 root;
attribute vec4 shape;
uniform vec3 uCam;
uniform vec3 uTracks[4];
varying vec3 vLeaf;
void main() {
  float t=shape.x;
  vec2 ground=root.xz;
  float dist=distance(ground,uCam.xz);
  float nearK=1.-smoothstep(10.,17.,dist);
  float fade=shape.w<5. ? 1.-smoothstep(19.,27.,dist) : nearK;
  float angle=dot(ground,vec2(13.71,7.53));
  vec2 turn=vec2(cos(angle),sin(angle));
  vec2 r=mat2(turn,vec2(-turn.y,turn.x))*position.xz;
  vec3 p=root.xyz;
  p.xz+=r*(.53+root.w*1.13);
  float wave=.7*gust(ground)+.35*sin(ground.x*1.3+ground.y+uTime*2.7+shape.y);
  p.xz+=vec2(.31,.14)*wave*root.w*t*t;
  float h=position.y*root.w;
  vec2 bend=vec2(0.);
  if(dist<3.) {
    for(int i=0;i<4;i++) {
      vec3 track=uTracks[i];
      vec2 away=ground-track.xy;
      float pressure=track.z*(1.-smoothstep(.0,.54,length(away)));
      bend+=pressure*away/max(.12,length(away));
    }
  }
  float crush=min(1.,length(bend));
  p.xz+=t*t*bend*root.w*.44;
  if (shape.w==16. && turn.x<.61) fade=0.;
  p.y+=fade*h*(1.-.77*crush)-.018-(1.-fade)*.11;
  vLeaf=vec3(t,shape.y+.18*turn.x,shape.z);
  vWorld=p;
  vLocal=p;
  vBary=vec3(.33);
  vWave=0.;
  vKind=55.;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}
`;
export class GrassDetail {
  constructor(meadow) {
    this.meadow=meadow;
    const base=meadow.world.material;
    this.shape=tuft();
    this.tracks=Array.from({length:SLOTS},()=>new THREE.Vector3(0,0,0));
    this.time=-1;
    this.tiles=new Map();
    this.material=new THREE.ShaderMaterial({
      uniforms:{...base.uniforms,uTracks:{value:this.tracks}},
      side:THREE.DoubleSide,
      vertexShader:base.vertexShader.slice(0,base.vertexShader.indexOf('void main()'))+vert,
      fragmentShader:base.fragmentShader,defines:{FIELD_BLADES:1}
    });
  }

  tile(i,j) {
    const field=this.meadow, w=field.world, roots=[];
    const rng=new RNG((w.seed ^ Math.imul(i,73856093) ^ Math.imul(j,19349663))>>>0);
    const cx=(i+.5)*TILE, cz=(j+.5)*TILE;
    let min=Infinity, max=-Infinity;
    for(let b=0;b<GRID;b++) for(let a=0;a<GRID;a++) {
      const x=(i+(a+rng.next())/GRID)*TILE, z=(j+(b+rng.next())/GRID)*TILE;
      const scale=rng.float(.6,1.19);
      if(Math.max(Math.abs(x),Math.abs(z))>w.half-3 || !field.allowed(x,z)) continue;
      const surface=w.footing.at(x,z);
      if(surface==='puddle'||surface==='concrete') continue;
      const y=w.terrain.height(x,z);
      const cover=smoothstep(-.73,.65,w.terrain.noise.noise(x/4,z/4));
      const camp=smoothstep(4,9,Math.hypot(x,z-3));
      const h=scale*(.18+.32*cover)*camp*(surface==='gravel'?.47:surface==='mud'?.7:1);
      if(h<.058) continue;
      roots.push(x,y,z,h);
      min=Math.min(min,y);max=Math.max(max,y);
    }
    if (!roots.length) return null;
    const geo=new THREE.InstancedBufferGeometry();
    geo.setIndex(this.shape.index);
    geo.setAttribute('position',this.shape.position);
    geo.setAttribute('shape',this.shape.shape);
    geo.setAttribute('root',new THREE.InstancedBufferAttribute(new Float32Array(roots),4));
    geo.instanceCount=roots.length/4;
    geo.boundingSphere=new THREE.Sphere(new THREE.Vector3(cx,(min+max)*.5,cz),Math.hypot(TILE*.71,(max-min)*.5)+1);
    const mesh=new THREE.Mesh(geo,this.material);
    mesh.userData.fieldGrass=true;
    w.scene.add(mesh);
    return mesh;
  }

  update(camera,player) {
    const {x,z}=camera.position;
    const u=this.material.uniforms;
    const enabled=u.uDetail.value>0;
    const now=u.uTime.value;
    if (player && now!==this.time) {
      const dt=now-this.time;
      if(dt<0||dt>1) for (const p of this.tracks) p.z=0;
      else for(const p of this.tracks) p.z*=Math.exp(-dt*3);
      if(player.grounded && !player.swimming) {
        const prev=this.tracks[0];
        if(Math.hypot(prev.x-player.x,prev.y-player.z)>.22) this.tracks.unshift(this.tracks.pop());
        this.tracks[0].set(player.x,player.z,1);
      }
      this.time=now;
    }
    const used=new Set();
    if(enabled) for(let j=Math.floor(z/TILE)-4;j<=Math.floor(z/TILE)+4;j++) {
      for(let i=Math.floor(x/TILE)-4;i<=Math.floor(x/TILE)+4;i++) {
        const d=Math.hypot((i+.5)*TILE-x,(j+.5)*TILE-z);
        if(d>33) continue;
        const key=i+128*j;
        used.add(key);
        if(!this.tiles.has(key)) this.tiles.set(key,this.tile(i,j));
        const mesh=this.tiles.get(key);
        mesh?.geometry.setDrawRange(0,d>23?75:this.shape.index.count);
      }
    }
    for(const [key,mesh] of this.tiles) if(!used.has(key)) this.remove(key,mesh);
  }
  remove(key,mesh) {
    mesh?.removeFromParent();
    mesh?.geometry.dispose();
    this.tiles.delete(key);
  }
  dispose() {
    for(const [key,mesh] of this.tiles) this.remove(key,mesh);
    this.material.dispose();
  }
}
