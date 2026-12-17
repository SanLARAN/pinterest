import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { World } from '../src/world/world.js';
import { Collision } from '../src/world/collision.js';
import { GROUND, Footing, contactAt } from '../src/world/footing.js';
import { createWorldMaterial } from '../src/render/sonar.js';
import { Ghosts } from '../src/render/ghosts.js';
import { Player } from '../src/game/player.js';
import { Escape } from '../src/game/escape.js';
import { buildRig } from '../src/game/monsters.js';
import { LeafFall, branchPoint } from '../src/world/leafFall.js';
import { Lens, DURATION } from '../src/ui/lens.js';

function floor(type, slope=0) {
  return {footing:{at:()=>type}, terrain:{height:(x,z)=>-z*slope}, wall:60,
    col:new Collision(64),spawn:{x:0,z:0,yaw:0}};
}
const run={move:{x:0,y:1},sprint:true,crouch:false,turn:0};
const idle={...run,move:{x:0,y:0}};
const look={dx:0,dy:0};

test('a bilinear sample at each soil texel and its edge agrees with the wetness thresholds',()=>{
  const w={half:1,terrain:{noise:{noise:()=>0}},trails:{near:()=>false}};
  const f=new Footing(w,2);
  f.texture.image.data.set([0,0,0,0, 255,0,0,0, 0,255,0,0, 0,0,255,0]);
  assert.equal(f.at(-.5,-.5),'moss');
  assert.equal(f.at(.5,-.5),'puddle');
  assert.equal(f.at(.17,-.5),'mud');
  assert.equal(f.at(-1,.9),'gravel');
  assert.equal(f.at(.5,.5),'needles');
  assert.equal(f.texture.minFilter,THREE.LinearFilter);
  f.texture.dispose();
});

test('the forest shares one soil map, keeps roots fixed, recycles near grass and unloads detail on low',()=>{
  const mat=createWorldMaterial();
  const scene=new THREE.Scene();
  const w=new World(scene,mat).generate();
  const camera=new THREE.PerspectiveCamera();
  const detail=w.grass.detail;
  try {
    assert.equal(mat.uniforms.uSoil.value,w.footing.texture);
    assert.equal(mat.uniforms.uSoilScale.value,.5/w.half);
    assert.equal(w.footing.at(96,249),'concrete');
    for (const mesh of w.grass.meshes.slice(0,5)) {
      const {blade,position}=mesh.geometry.attributes;
      for(let j=0;j<position.count;j+=3) {
        const y=Math.min(position.getY(j),position.getY(j+1),position.getY(j+2));
        for(let v=j;v<j+3;v++) assert.equal(blade.getX(v),Number(position.getY(v)>y+.01));
      }
    }
    const tick=()=>{w.grass.update(camera);w.conifers.update(camera);};
    camera.position.set(-11,1,-9);
    tick();
    const meshes=[...detail.tiles.values()].filter(Boolean);
    assert.ok(meshes.length>12 && meshes.length<64);
    const roots=meshes.reduce((n,m)=>n+m.geometry.instanceCount,0);
    assert.ok(roots>5000);
    const sample=meshes[0].geometry.attributes.root;
    for(let i=0;i<sample.count;i++) {
      const x=sample.getX(i),z=sample.getZ(i);
      assert.ok(Math.abs(w.terrain.height(x,z)-sample.getY(i))<.001);
      assert.notEqual(w.footing.at(x,z),'puddle');
    }
    assert.ok(w.conifers.meshes.some(m=>m.visible));
    const key=[...detail.tiles.keys()].find(i=>detail.tiles.get(i));
    const buf=detail.tiles.get(key).geometry.attributes.root.array;
    camera.position.set(99,1,73); tick();
    assert.ok(!detail.tiles.has(key));
    camera.position.set(-11,1,-9); tick();
    assert.deepEqual(detail.tiles.get(key).geometry.attributes.root.array,buf);
    mat.uniforms.uDetail.value=0;
    tick();
    assert.equal(detail.tiles.size,0);
    assert.ok(!w.conifers.meshes.some(m=>m.visible));
  } finally {
    mat.uniforms.uDetail.value=1;
    w.clear();
    assert.equal(mat.uniforms.uSoil.value,null);
    assert.equal(mat.uniforms.uSoilScale.value,0);
    mat.dispose();
  }
});

test('wet ground carries momentum and an uphill step costs speed',()=>{
  function travel(type,slope=0) {
    const p=new Player(floor(type,slope));
    let event;
    for(let j=0;j<50;j++) {
      const e=p.update(1/60,run,look);
      if(e.step)event=e.step;
    }
    const speed=p.speed;
    const z=p.z;
    for(let j=0;j<25;j++)p.update(1/60,idle,look);
    return {speed,d:z-p.z,event};
  }
  assert.ok(travel('puddle').d>travel('concrete').d);
  assert.ok(travel('moss',.28).speed<travel('moss').speed);
  for(const name of Object.keys(GROUND).filter(k=>k!=='plank')) {
    const e=travel(name).event;
    assert.equal(e.surface,name);
    assert.ok(Math.abs(e.loud*GROUND[name].noise-e.loud-e.groundNoise)<1e-6);
  }
});

test('a long step into a thin fence leaves the tangent and just one impact',()=>{
  const w=floor('concrete');
  w.col.add(-8,-.52,8,-.52,.012,3,2);
  const p=new Player(w);
  p.vz=-5.4;p.vx=1;
  const e=p.update(.23,{...run,move:{x:.16,y:.98}},look);
  assert.ok(e.bump && p.z>-.2 && p.x>.05);
  assert.ok(Math.abs(p.vz)<1e-6 && p.vx>0);
  assert.equal(p.update(.016,run,look).bump,null);
});

test('a dropped part rebounds less in mud than on concrete',()=>{
  const hit=type=>{
    const w=floor(type);
    const e={g:{world:w},floorY:()=>0,_landFx(){},_collide:()=>null,_restHalf:()=>.1};
    const p={key:'battery',rest:0,def:{bounce:.21},x:0,y:.13,z:0,vx:.5,vy:-4,vz:0,w:new THREE.Vector3()};
    Escape.prototype._fly.call(e,p,1/60);
    assert.equal(p.rest,1);
    return p.vy;
  };
  assert.ok(hit('mud')<hit('concrete')*.4);
  assert.equal(contactAt({},2,3).bounce,1);
});

for (const name of ['listener','crawler','howler']) test(name+' retains the whole Blender mesh when a lit pose becomes an echo',()=>{
  const rig=buildRig(name), ghosts=new Ghosts(new THREE.Scene(),1);
  const n=rig.parts.reduce((sum,p)=>sum+p.arr.count,0);
  assert.ok(n<=(name==='crawler'?4096:ghosts.maxVerts));
  const g=ghosts.spawn(rig,0,{full:.65,sticky:true});
  assert.equal(g.count,n);
  const normal=g.geo.attributes.normal.array;
  assert.ok(normal.every(Number.isFinite)&&normal.some(x=>x>.95));
  const orig=normal.slice();
  rig.nodes.head.rotation.y=1.1;
  ghosts.refresh(g,rig);
  assert.notDeepEqual(normal,orig);
  ghosts.release(g);
  const echo=ghosts.spawn(rig,1);
  assert.equal(echo.mesh.material.depthWrite,false);
  assert.equal(echo.mesh.material.uniforms.uSculpt.value,false);
  const pose=echo.pos.slice();
  rig.nodes.head.rotation.y=0;
  ghosts.update(1.2);
  assert.deepEqual(echo.pos,pose);
});

test('the lens bounds repeated events, clears on reset and respects reduced motion',()=>{
  const canvas={},lens=new Lens(canvas);
  lens.motion={matches:false};
  for(let i=0;i<5;i++)for(const type of Object.keys(DURATION)) lens.add(type);
  assert.equal(lens.live.size,6);
  lens.clear();
  assert.ok(canvas.hidden);
  lens.motion.matches=true;
  lens.add('howl');
  assert.equal(lens.live.size,0);
});

test('leaf stems begin at the bough, settle on an inclined floor, and stay put in a gust',()=>{
  const material=createWorldMaterial();
  const terrain={height:(x,z)=>.16*x+.09*z};
  const w={scene:new THREE.Scene(),seed:23,terrain,material};
  const tree=[0,0,0,1,3,2,-1.5,0],branch=[1.1,.3,.38];
  const leaf=new LeafFall(w,[tree],[branch]);
  const camera=new THREE.PerspectiveCamera();
  const u=material.uniforms;
  const sample=(time)=>{
    u.uTime.value=time;
    leaf.update(camera);
    const m=new THREE.Matrix4();
    leaf.mesh.getMatrixAt(0,m);
    return new THREE.Vector3().setFromMatrixPosition(m);
  };
  try {
    assert.ok(branchPoint(tree,branch,.8).y>3);
    sample(0);
    const group=leaf.cache.get(tree),d=group[0];
    d.delay=0;
    const start=sample(.001);
    assert.ok(Math.hypot(start.x-d.origin.x,start.z-d.origin.z)<.001);
    const mid=sample(d.seconds*.53);
    assert.ok(mid.y<start.y && mid.y>terrain.height(mid.x,mid.z));
    assert.deepEqual(sample(.53*d.seconds),mid);
    const stop=sample(d.seconds+.1);
    assert.ok(Math.abs(stop.y-terrain.height(stop.x,stop.z)-.016)<1e-5);
    assert.ok(stop.distanceTo(sample(d.seconds+.65))<1e-5);
    const high=leaf.mesh.count;
    u.uDetail.value=0;
    sample(d.seconds+.65);
    assert.ok(leaf.mesh.count<high);
    camera.position.set(65,1,65);
    sample(d.seconds+.65);
    assert.equal(leaf.mesh.count,0);
    assert.equal(leaf.mesh.visible,false);
  } finally {
    leaf.dispose();
    assert.equal(w.scene.children.length,0);
    u.uDetail.value=1;
    u.uTime.value=0;
    material.dispose();
  }
});

test('one foliage draw stays bounded when many canopy clusters overlap',()=>{
  const w={scene:new THREE.Scene(),material:createWorldMaterial(),seed:56,terrain:{height:()=>0}};
  const trees=Array.from({length:120},(_,i)=>[i*.1,0,0,1,3,2,-1.6,.2]);
  const leaves=new LeafFall(w,trees,[[1,.2,.3]]);
  leaves.update(new THREE.PerspectiveCamera());
  assert.equal(w.scene.children.length,1);
  assert.equal(leaves.mesh.count,384);
  assert.ok(leaves.mesh.instanceMatrix.array.every(Number.isFinite));
  assert.equal(leaves.mesh.material.uniforms.uPA,w.material.uniforms.uPA);
  leaves.dispose();
  w.material.dispose();
});
