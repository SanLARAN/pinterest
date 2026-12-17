import * as THREE from 'three';
import { LeafFall } from './leafFall.js';
import { RNG } from '../core/rng.js';

// Paint a single bough. Red is coverage (filtered through the mips), green
// the age of the needles and blue the woody rachis underneath them.
export function needlePrint() {
  const N=512, pixels=new Uint8Array(N*N*4), rng=new RNG(0x736170);
  function stroke(x,y,dx,dy,r,value,bark=0) {
    const n=Math.ceil(Math.hypot(dx,dy));
    for(let i=0;i<=n;i++) {
      const t=i/n, a=Math.round(x+t*dx), b=Math.round(y+t*dy);
      const width=r*(1-.63*t);
      for(let v=-Math.ceil(width);v<=width;v++) for(let u=-Math.ceil(width);u<=width;u++) {
        if(u*u+v*v>width*width || a+u<0 || b+v<0 || a+u>=N || b+v>=N) continue;
        const p=4*((b+v)*N+a+u);
        pixels[p]=255; pixels[p+1]=value; pixels[p+2]=bark; pixels[p+3]=255;
      }
    }
  }
  stroke(0,256,498,0,6,56,255);
  for(const s of [-1,1]) for(let i=0;i<26;i++) {
    const x=18+18*i+rng.float(-7,7), len=(1-x/532)**.7;
    const dx=rng.float(78,169)*len, dy=s*rng.float(84,205)*len;
    stroke(x,256,dx,dy,2.4,94,152);
    for(let k=0;k<19;k++) {
      const u=k/19, side=k%2?-1:1;
      const a=x+dx*u, b=256+dy*u;
      const spread=rng.float(.18,.49)*(1-u*.68);
      const ex=spread*(dx+dy*.81*side),ey=spread*(dy-dx*.81*side);
      const shade=rng.int(76,186);
      stroke(a,b,ex,ey,2.5,shade);
      for(let j=0;j<21;j++) {
        const f=j/21;
        stroke(a+ex*f,b+ey*f,ex*.19+rng.float(-7,7),ey*.18+rng.float(-9,9),1.2,shade+j*2);
      }
    }
  }
  const t=new THREE.DataTexture(pixels,N,N);
  t.generateMipmaps=true;
  t.minFilter=THREE.LinearMipmapLinearFilter;
  t.magFilter=THREE.LinearFilter;
  t.needsUpdate=true;
  return t;
}

const foliage=/* glsl */ `
attribute vec4 tree;
attribute vec4 whorl;
varying vec2 vTwig;
varying float vTint;
uniform vec3 uCam;
void main() {
  float h=position.z;
  float a=position.y+whorl.w;
  vec2 dir=vec2(cos(a),sin(a));
  float t=uv.x;
  vec3 p=tree.xyz;
  bool birch=whorl.z<0.;
  float spread=birch ? .48+.53*sin(h*3.14159) : 1.-.91*h;
  float reach=abs(whorl.z)*spread*position.x*tree.w;
  vec2 across=vec2(-dir.y,dir.x);
  float offset=(uv.y-.5)*reach;
  p.y+=tree.w*(whorl.x+whorl.y*h+.75-.72*t+.24*t*sin(t*4.8+a));
  if (birch) p.y+=t*1.28*(.46+h)-.19*t*t;
  p.y+=offset*(.39*sin(a*7.8+h*32.)-.12)-abs(offset)*.38;
  p.xz+=dir*t*reach+across*offset*.74;
  p.xz+=gust(p.xz)*vec2(.14,.08)*t;
  vLocal=p; vWorld=p; vBary=vec3(.33); vWave=0.; vKind=2.;
  vTwig=uv; vTint=(birch?1.13:.52)+.35*h+.21*sin(a*8.);
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;

export class Conifers {
  constructor(w,trees) {
    const geom=new THREE.BufferGeometry(), v=[], uv=[], indices=[];
    const rng=new RNG(149), branches=[];
    for(let j=0;j<64;j++) {
      const h=(j+rng.next())/64, angle=j*2.39996+rng.float(-.22,.22);
      const length=rng.float(.85,1.43);
      branches.push([length,angle,h]);
      for(const [a,b] of [[0,0],[1,0],[1,1],[0,1]]) {
        v.push(length,angle,h); uv.push(a,b);
      }
      const i=j*4;
      indices.push(i,i+1,i+2,i+2,i+3,i);
    }
    geom.setIndex(indices);
    geom.setAttribute('position',new THREE.Float32BufferAttribute(v,3));
    geom.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    this.print=needlePrint();
    const base=w.material;
    this.material=new THREE.ShaderMaterial({
      uniforms:{...base.uniforms,uTwig:{value:this.print}},
      vertexShader:base.vertexShader.slice(0,base.vertexShader.indexOf('void main()'))+foliage,
      fragmentShader:base.fragmentShader,
      defines:{NEEDLES:1},side:THREE.DoubleSide
    });
    this.leaves=new LeafFall(w,trees,branches);
    this.meshes=[];
    const groups=new Map();
    for(const entry of trees) {
      const key=Math.floor(entry[0]/40)+32*Math.floor(entry[2]/40);
      if(!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(entry);
    }
    for(const group of groups.values()) {
      const g=new THREE.InstancedBufferGeometry();
      g.setIndex(geom.index);
      g.setAttribute('position',geom.attributes.position);
      g.setAttribute('uv',geom.attributes.uv);
      g.setAttribute('tree',new THREE.InstancedBufferAttribute(new Float32Array(group.flatMap(t=>t.slice(0,4))),4));
      g.setAttribute('whorl',new THREE.InstancedBufferAttribute(new Float32Array(group.flatMap(t=>t.slice(4))),4));
      g.instanceCount=group.length;
      g.boundingSphere=new THREE.Sphere().setFromPoints(group.map(t=>new THREE.Vector3(t[0],t[1]+4,t[2])));
      g.boundingSphere.radius+=11;
      const m=new THREE.Mesh(g,this.material);
      m.visible=false;
      this.meshes.push(m);
      w.scene.add(m);
    }
  }
  update(camera) {
    this.leaves.update(camera);
    for(const m of this.meshes) {
      const b=m.geometry.boundingSphere;
      m.visible=this.material.uniforms.uDetail.value>0 && b.center.distanceTo(camera.position)<83+b.radius;
    }
  }
  dispose() {
    this.leaves.dispose();
    for(const m of this.meshes) { m.removeFromParent();m.geometry.dispose(); }
    this.material.dispose();
    this.print.dispose();
  }
}
