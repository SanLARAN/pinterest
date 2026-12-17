import * as THREE from 'three';
import { RNG, smoothstep } from '../core/rng.js';
import { MeshBuilder, KIND } from './builder.js';

const CAPACITY=384;
const TAU=Math.PI*2;

// The local +Z axis runs from petiole to point. A raised spine and two
// gently cupped halves catch different amounts of light as the leaf rolls.
function leafGeometry() {
  const b=new MeshBuilder(64);
  const rows=[[-.42,.006],[-.31,.24],[-.21,.303],[-.15,.282],[-.105,.34],
    [.006,.306],[.067,.319],[.125,.238],[.154,.255],[.269,.144],[.29,.168],[.49,.004]];
  for(const s of [-1,1]) {
    const mid=z=>[0,.045-.26*z*z,z];
    const side=([z,w])=>[s*w,-.19*w-.23*z*z+.027*s*Math.sin(10*z),z];
    for(let i=1;i<rows.length;i++) {
      const a=rows[i-1], c=rows[i];
      b.quadN(mid(a[0]),side(a),side(c),mid(c[0]),[0,1,0],KIND.LEAF,15);
    }
  }
  b.limb([0,-.013,-.407],[.019,-.041,-.64],.012,.006,KIND.LEAF,3,true);
  return b.toGeometry();
}

// Pick an actual branch centreline, in the same coordinates as the crown.
export function branchPoint(tree,branch,t) {
  const [x,y,z,scale,base,height,radius,yaw]=tree;
  const [length,angle,h]=branch, a=angle+yaw;
  const birch=radius<0;
  const spread=birch?.48+.53*Math.sin(Math.PI*h):1.-.91*h;
  const reach=Math.abs(radius)*spread*length*scale;
  const rise=birch?t*1.28*(.46+h)-.19*t*t:0;
  return {x:x+Math.cos(a)*t*reach, z:z+Math.sin(a)*t*reach,
    y:y+scale*(base+height*h+.75-.72*t+.24*t*Math.sin(t*4.8+a))+rise};
}

function drops(w,tree,branches) {
  const rng=new RNG(w.seed ^ Math.imul(Math.round(tree[0]*100),479) ^ Math.round(tree[2]*100));
  const broad=tree[6]<0;
  const batch=[];
  for(let i=0;i<(broad?19:3);i++) {
    const origin=branchPoint(tree,rng.pick(branches),rng.float(.48,.97));
    const height=origin.y-w.terrain.height(origin.x,origin.z);
    const seconds=Math.max(1.7,height/rng.float(.76,1.42));
    const period=seconds+rng.float(2.2,5.3);
    batch.push({origin,seconds,period,delay:period*rng.next(),phase:TAU*rng.next(),
      freq:rng.float(3.2,5.6),span:rng.float(.14,.43),length:rng.float(.102,.183),
      wide:broad?rng.float(.71,1.09):.145,ochre:broad?rng.float(.22,.99):.11});
  }
  return batch;
}

const v=new THREE.Vector3(), q=new THREE.Quaternion(), euler=new THREE.Euler();
const size=new THREE.Vector3(), mat=new THREE.Matrix4();

export class LeafFall {
  constructor(w,trees,branches) {
    this.world=w;
    this.trees=trees;
    this.branches=branches;
    this.cache=new WeakMap();
    this.near=[];
    this.cx=Infinity;
    this.cz=Infinity;
    const geo=leafGeometry(), base=w.material;
    this.ochre=new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY),1);
    this.ochre.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('ochre',this.ochre);
    const shader=new THREE.ShaderMaterial({
      uniforms:base.uniforms,side:THREE.DoubleSide,defines:{DRY_LEAF:1},
      vertexShader:`
        attribute float ochre;
        varying vec3 vWorld, vLocal, vBary;
        varying float vKind, vWave, vOchre;
        void main() {
          vec4 wp=modelMatrix*instanceMatrix*vec4(position,1.);
          vWorld=wp.xyz;
          vLocal=position;
          vBary=vec3(.333);
          vKind=2.;
          vWave=0.;
          vOchre=ochre;
          gl_Position=projectionMatrix*viewMatrix*wp;
        }`,
      fragmentShader:base.fragmentShader
    });
    this.mesh=new THREE.InstancedMesh(geo,shader,CAPACITY);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled=false;
    this.mesh.count=0;
    this.mesh.visible=false;
    w.scene.add(this.mesh);
  }

  update(camera) {
    const {x,z}=camera.position;
    const u=this.world.material.uniforms;
    const time=u.uTime.value, high=u.uDetail.value>0;
    if((x-this.cx)**2+(z-this.cz)**2>9) {
      this.cx=x;this.cz=z;
      const d2=a=>(a[0]-x)**2+(a[2]-z)**2;
      this.near=this.trees.filter(tree=>d2(tree)<29*29).sort((a,b)=>d2(a)-d2(b));
    }
    const terrain=this.world.terrain;
    let count=0;
    for(const tree of this.near) {
      const distance=Math.hypot(x-tree[0],z-tree[2]);
      const range=high?25:13;
      if(distance>=range) continue;
      const fade=1-smoothstep(range-6,range,distance);
      if(!this.cache.has(tree)) this.cache.set(tree,drops(this.world,tree,this.branches));
      const batch=this.cache.get(tree);
      for(let j=0;j<batch.length && count<CAPACITY;j+=high?1:4) {
        const d=batch[j], p=d.origin;
        const age=(time+d.delay)%d.period;
        if(age<0 || age>d.seconds+1.85) continue;
        const t=Math.min(d.seconds,age), progress=t/d.seconds, start=smoothstep(0,.65,t);
        const turn=d.phase+d.freq*t;
        // The same travelling gust as the canopy. Use the time at contact
        // once a leaf is down, so wind no longer translates the resting leaf.
        const wave=.31*p.x+.18*p.z-1.72*(time-age+t);
        const wind=.68*Math.sin(wave)+.32*Math.sin(wave*1.94+p.z*.22);
        const drift=.27*t+.43*wind*start;
        const px=p.x+drift+start*d.span*Math.sin(turn);
        const pz=p.z+drift*.51+start*d.span*.77*Math.cos(.83*turn);
        const floor=terrain.height(px,pz);
        const falling=1-smoothstep(.86,1,progress);
        const wobble=.084*start*falling*Math.sin(2*turn);
        const py=Math.max(floor,p.y+(floor-p.y)*progress*(.82+.18*start)+wobble);
        let pitch=0,roll=0;
        if(falling<1) {
          pitch=-Math.atan((terrain.height(px,pz+.06)-floor)/.06);
          roll=Math.atan((terrain.height(px+.06,pz)-floor)/.06);
        }
        // Rotate about the surface normal after matching the ground slope.
        euler.set(pitch+falling*(.5+.64*Math.cos(turn)),d.phase+2.6*t,
          roll+falling*(.86*Math.sin(turn)+.37*Math.sin(2.4*turn)),'ZXY');
        q.setFromEuler(euler);
        const s=d.length*fade*smoothstep(0,.14,age)*(1-smoothstep(d.seconds+.96,d.seconds+1.85,age));
        v.set(px,py+.016,pz);
        mat.compose(v,q,size.set(s*d.wide,s,s));
        this.mesh.setMatrixAt(count,mat);
        this.ochre.setX(count++,d.ochre);
      }
    }
    this.mesh.count=count;
    this.mesh.visible=count>0;
    if(count) {
      this.mesh.instanceMatrix.needsUpdate=true;
      this.ochre.needsUpdate=true;
    }
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
