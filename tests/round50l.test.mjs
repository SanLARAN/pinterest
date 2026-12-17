import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MeshBuilder, KIND } from '../src/world/builder.js';
import { buildCorpse, placer, Objectives } from '../src/game/objectives.js';
import { BloodPool } from '../src/game/blood.js';
import { Scene, MeshBasicMaterial } from 'three';
import { World } from '../src/world/world.js';
import { Escape } from '../src/game/escape.js';
import { PartMap, initialPartLocations, mapProjection } from '../src/game/partMap.js';
import { RNG, mulberry32 } from '../src/core/rng.js';
import { bootBuffer, shelterAt } from '../src/audio/foley.js';
import { BOOKS, atlasText } from '../src/ui/atlasData.js';

test('the metric sheet projects north up. Zoom clamps, pans and resets when folded',()=>{
  const origin=mapProjection(0,0), north=mapProjection(0,100), east=mapProjection(100,0);
  assert.equal(origin.y-north.y,130);
  assert.equal(east.x-origin.x,130);
  const m=Object.assign(Object.create(PartMap.prototype),{want:true,viewRoot:{visible:true}});
  m.resetZoom();
  assert.equal(m.inspect({dx:1,dy:1}),false);
  m.zoom(10);
  assert.equal(m.scale,2.8);
  assert.ok(m.inspect({dx:50,dy:-45}));
  assert.ok(m.panX>0 && m.panX<.5 && Math.abs(m.panY)<.5);
  m.fold(true);
  assert.equal(m.viewRoot.visible,false);
  assert.deepEqual([m.scale,m.panX,m.panY],[1,0,0]);
  m.zoom(2);
  assert.equal(m.scale,1);
});

test('lake caches stay on the accessible bank and the guard marks the original point',()=>{
  const world = new World(new Scene(),new MeshBasicMaterial(),'forest').generate();
  const lake = world.landmarks.find(l=>l.id==='lake');
  const sides=new Set();
  for(let seed=0;seed<256;seed++) {
    const spot=Escape.prototype._spot.call({g:{world}},lake,new RNG(seed));
    const {x,z}=spot;
    assert.ok(world.col.free(x,z,.9) && !world.onWalk(x,z,0));
    assert.equal(world.water.depth(x,z),0);
    assert.ok(Math.hypot(x-lake.x,z-lake.z)>world.lake.r+1.5);
    assert.ok(Math.hypot(x-world.walks[0].ax,z-lake.z)<12);
    const [mark]=initialPartLocations([{key:'battery',site:'lake',home:spot,x:0,z:0}]);
    assert.deepEqual(mapProjection(mark.x,mark.z),mapProjection(x,z));
    sides.add(Math.sign(z-lake.z));
  }
  assert.equal(sides.size,2);
});
function setup() {
  const b=new MeshBuilder(128), pool=new BloodPool();
  buildCorpse(b,placer(b,2,1,-1,.86),new RNG(141),()=>0,pool);
  const g=b.toGeometry();
  pool.bind(g);
  return {pool, g};
}

test('all forest creatures have a full-size local WebP and both sets of controls',()=>{
  const keys=BOOKS[0].chapters[0].entries;
  assert.equal(keys.length,8);
  for (const id of keys) {
    const f=readFileSync(new URL('../public/atlas/'+id+'.webp',import.meta.url));
    assert.equal(f.toString('ascii',8,12),'WEBP');
    assert.ok(f.length>32000);
  }
  for(const lang of ['ru','en']) for(const k of ['enlarge','portrait','model3d']) assert.ok(atlasText(lang).ui[k]);
});

test('contact deforms only wet geometry, has bounded overlap and returns exactly to rest',()=>{
  const {pool,g}=setup();
  const a=pool.pos.array, rest=a.slice();
  assert.equal(pool.strike(2.98,1,-1.7,1),false);
  assert.equal(pool.strike(2,1,-1,.83),true);
  pool.advance(.14);
  let move=0, top=0;
  for(let i=0;i<a.length;i+=3) {
    assert.ok(Number.isFinite(a[i]+a[i+1]+a[i+2]));
    if(i<pool.dropStart*3) move=Math.max(move,Math.abs(a[i+1]-rest[i+1]));
    if(i>=pool.dropStart*3 && i<pool.end*3) top=Math.max(top,a[i+1]);
    if(g.attributes.data.array[i/3*4+3]!==KIND.BLOOD) assert.equal(a[i+1],rest[i+1]);
  }
  assert.ok(move>.003 && move<.035 && top>1.08);
  for(let i=0;i<7;i++) pool.strike(2,1,-1,.62);
  assert.equal(pool.hits.length,4);
  pool.advance(1.4);
  assert.deepEqual(a,rest);
  const version=pool.pos.version;
  pool.advance(.01);
  assert.equal(version,pool.pos.version);
  g.dispose();
});

test('hidden bodies, air, stationary shoes and dry soil produce no wet sound. Landing presses deeper',()=>{
  const {pool,g}=setup();
  const sound=[];
  const body={pool,x:2,y:1,z:-1,mesh:{visible:false}};
  const ob=Object.assign(Object.create(Objectives.prototype),{
    contacts:new WeakMap(),bodies:[body],g:{time:2,audio:{bloodStep:(...a)=>sound.push(a)}}
  });
  const p={x:2,y:1,z:-1,alive:true,speed:2,grounded:true};
  ob.bloodContact(p,true);
  body.mesh.visible=true;
  p.grounded=false;ob.bloodContact(p,true);
  p.grounded=true;p.speed=0;ob.bloodContact(p);
  assert.equal(sound.length,0);
  p.speed=2;ob.bloodContact(p);ob.bloodContact(p,true);
  assert.equal(sound.length,1);
  ob.bloodContact(p,null,{k:.97});
  assert.ok(sound[1][3]>sound[0][3]);
  p.z=-2;ob.bloodContact(p,true);
  assert.equal(sound.length,2);
  pool.reset();assert.equal(pool.hits.length,0);
  g.dispose();
});

test('eight contact materials produce distinct bounded signals with a silent tail',()=>{
  const ctx={sampleRate:48000,createBuffer(_,n){const a=new Float32Array(n);return {getChannelData:()=>a};}};
  const energies=new Set();
  for(const ground of ['moss','concrete','plank','needles','puddle','gravel','mud','blood']) {
    const data=bootBuffer(ctx,ground,mulberry32(73)).getChannelData(0);
    assert.ok(data.every(v=>Number.isFinite(v) && Math.abs(v)<.81));
    assert.equal(data.at(-1),0);
    const energy=data.reduce((s,v)=>s+v*v,0);
    assert.ok(energy>1);energies.add(energy);
  }
  assert.equal(energies.size,8);
});
test('acoustic walls rotate with the cabin, falling away at its door',()=>{
  const l=[{id:'cabin2',x:1,z:2,ry:Math.PI/2}];
  assert.equal(shelterAt(l,1,5),1);
  assert.equal(shelterAt(l,3.75,2),.5);
  assert.equal(shelterAt(l,4.5,2),0);
});
