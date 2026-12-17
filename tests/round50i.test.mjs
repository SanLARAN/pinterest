import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Quaternion, Scene, Vector3 } from 'three';
import { reachFoot, stridePoint } from '../src/game/stride.js';
import { buildSurvivor, animateSurvivor, settleRig, poseSwimming, poseFilmWalk, poseSeated } from '../src/game/survivor.js';
import { ITEMS } from '../src/game/outfit.js';
import { FieldView, ratchet, cordTravel } from '../src/game/fieldView.js';
import { createMonster } from '../src/game/monsters.js';
import { RemotePlayer, PF } from '../src/game/remote.js';
import { CFG } from '../src/core/config.js';

const pos = node => node.getWorldPosition(new Vector3());
const near = (a,b,eps=1e-6) => assert.ok(Math.abs(a-b)<eps, a+' vs '+b);
const dt = 1/60;

test('two links preserve a planted boot through a pelvis turn, including off-axis rest joints', () => {
  const n = buildSurvivor().nodes;
  n.hips.rotation.set(.1,.45,-.08);
  const target = new Vector3(-.2,.19,.23);
  reachFoot(n.thL,n.knL,n.ankleL,...target.toArray(),0,0,1);
  near(pos(n.ankleL).distanceTo(target),0);
  near(n.ankleL.getWorldQuaternion(new Quaternion()).angleTo(new Quaternion()),0);
  for (const y of [-12, n.hips.position.y, 3]) {
    reachFoot(n.thL,n.knL,n.ankleL,0,y,0,0,1,0);
    near(pos(n.thL).distanceTo(pos(n.knL)),n.knL.position.length());
    near(pos(n.knL).distanceTo(pos(n.ankleL)),n.ankleL.position.length());
  }
});

test('the heel strike wraps without a velocity jump even in reverse', () => {
  for (const stance of [.32,.5,.565]) {
    const z = x => stridePoint({},x,.78,stance).z;
    const h = 1e-6;
    near(z(-h),z(Math.PI*2-h));
    near((z(0)-z(-h))/h,(z(h)-z(0))/h,2e-6);
    near(z(0)-z(Math.PI*2*stance),.78*2*stance);
  }
});

test('every outfit rolls over its own sole with less than 2 mm drift on flat ground', () => {
  const p = new Vector3();
  for (const {id} of ITEMS.body) {
    const r = buildSurvivor({body:id}), n = r.nodes;
    assert.equal(r.fit.body,id);
    const boot = n.ankleL;
    assert.equal(n.ankleR.parent,n.knR);
    const vertices = r.parts.find(x=>x.node===boot).arr.pos;
    const step = CFG.PLAYER.stepWalk;
    for (let j=0; j<=60; j++) {
      const t=j/60;
      r.root.position.z=t*step;
      animateSurvivor(r,{phase:Math.PI*t,speed:3.1,fwd:3.1},dt);
      near(pos(boot).z,step/2,.002);
      let bottom=Infinity;
      for(let k=0;k<vertices.length;k+=3) {
        bottom=Math.min(bottom,p.fromArray(vertices,k).applyMatrix4(boot.matrixWorld).y);
      }
      assert.ok(bottom>-.0002 && bottom<.004, id+' sole '+bottom);
    }
  }
});

test('all outfits keep both feet down through a full breath at rest', () => {
  for(const {id} of ITEMS.body) {
    const r=buildSurvivor({body:id}), n=r.nodes;
    for(let i=0;i<240;i++) {
      animateSurvivor(r,{phase:0,speed:0},dt);
      for(const foot of [n.ankleL,n.ankleR]) near(pos(foot).y,foot.userData.sole,.0005);
      assert.ok(Math.max(Math.abs(n.knL.rotation.x),Math.abs(n.knR.rotation.x))<.2,id);
    }
  }
});

test('the sprint recovers without knee snaps at 24, 30, 60 and 144 frames/s', () => {
  const {sprint,stepSprint} = CFG.PLAYER;
  for (const fps of [24,30,60,144]) {
    const r=buildSurvivor(), q=new Quaternion();
    for(let i=0;i<3*fps;i++) {
      animateSurvivor(r,{phase:i/fps*sprint/stepSprint*Math.PI,speed:sprint,fwd:sprint,sprint:true},1/fps);
      settleRig(r,1/fps);
      const k=r.nodes.knL.quaternion;
      if(i>fps) assert.ok(q.angleTo(k)*fps<39,'peak knee velocity at '+fps);
      q.copy(k);
    }
  }
});

test('opposite crawl strokes exchange sides and a seated pose releases both ankles', () => {
  const r=buildSurvivor(), n=r.nodes;
  poseSwimming(r,1.08);
  const x=n.shL.rotation.x, flex=n.elL.rotation.x;
  assert.ok(Math.abs(x-n.shR.rotation.x)>.8);
  poseSwimming(r,1.08+Math.PI);
  near(n.shR.rotation.x,x);
  near(n.elR.rotation.x,flex);
  poseSeated(r);
  for(const a of [n.ankleL,n.ankleR]) near(a.quaternion.w,1);
});

test('seeking a walk in the opening gives exactly the same pose after other actions', () => {
  const r=buildSurvivor();
  function frame() {
    poseFilmWalk(r,2.77,1.25);
    r.root.updateMatrixWorld(true);
    return Object.values(r.nodes).map(n=>n.matrixWorld.toArray());
  }
  const first=frame();
  poseSwimming(r,1.4);
  poseSeated(r,true,3,.44);
  poseFilmWalk(r,5.6,6,1.15);
  assert.deepEqual(frame(),first);
});

test('entering water cancels the landing impulse and releases both contact shadows', () => {
  let thuds=0;
  const game={scene:new Scene(),world:{spawn:{x:0,z:0,yaw:0},terrain:{height:()=>0}},
    audio:{mateLand:()=>thuds++},distToEars:()=>1};
  const r=new RemotePlayer(game,{id:'mate',slot:0});
  try {
    r.update(dt);
    r.placeFootShadows(true);
    const pools=r.pools;
    assert.equal(pools.length,2);
    r.air=true; r.airT=.6;
    r.push([0,0,0,0,0,0,PF.swim|PF.alive]);
    r.update(dt);
    r.placeFootShadows(true);
    assert.equal(thuds,0);
    assert.equal(r.landImp,0);
    assert.ok(pools.every(x=>x.i===-1));
  } finally { r.dispose(); }
});

test('the wrench turns about its jaw and lifts only on recovery', () => {
  const v={left:new Group(),right:new Group(),tip:new Vector3(),bolt:new Vector3()};
  function jaw(u) {
    v.workTime=u/1.18;
    FieldView.prototype.repairPose.call(v,new Group(),1,1);
    return v.right.localToWorld(new Vector3(0,.409,-.033));
  }
  const a=jaw(.03), q=v.right.quaternion.clone();
  near(a.distanceTo(jaw(.54)),0);
  assert.ok(q.angleTo(v.right.quaternion)>.6);
  assert.ok(jaw(.78).z>a.z+.06);
  near(ratchet(0).turn,ratchet(1/1.18).turn);
});

test('the starter extends between hub and grip and returns before another pull is accepted', () => {
  const v=Object.assign(Object.create(FieldView.prototype),{
    left:new Group(),right:new Group(),tip:new Vector3(),bolt:new Vector3(),cord:new Group(),workTime:0,
  });
  v.startPull({});
  const lengths=[];
  for(const time of [0,.28,.67]) {
    v.pullT=time;
    v.repairPose(new Group(),1,1);
    const handle=v.right.localToWorld(new Vector3(0,.148,-.032));
    near(v.cord.localToWorld(new Vector3(0,-.5,0)).distanceTo(v.bolt),0);
    near(v.cord.localToWorld(new Vector3(0,.5,0)).distanceTo(handle),0);
    lengths.push(v.cord.scale.y);
  }
  assert.ok(lengths[1]>lengths[0]+.23);
  near(lengths[0],lengths[2]);
  v.pullT=.75;
  assert.equal(v.pulling,false);
  near(cordTravel(v.pullT),0);
});

test('the can tips around its spout while the glove stays on its side handle', () => {
  const v={left:new Group(),right:new Group(),tip:new Vector3(),bolt:new Vector3(),fuel:new Group(),action:'fuel'};
  for(const t of [.2,.7,1.3,1.89]) {
    v.workTime=t;
    FieldView.prototype.repairPose.call(v,new Group(),1,1);
    const nozzle=v.fuel.localToWorld(new Vector3(-.158,.18,0));
    near(nozzle.distanceTo(new Vector3(.045,-.082,-.74)),0);
    const grip=v.fuel.localToWorld(new Vector3(.137,0,0));
    near(grip.distanceTo(v.right.localToWorld(new Vector3(0,.148,-.032))),0);
  }
});

test('the crawler keeps a tripod planted throughout a full cycle', () => {
  const m=createMonster('crawler',{});
  m.speedCur=2.1; m.state='hunt'; m.seed=.4;
  const hands=Object.keys(m.rig.nodes).filter(k=>k.startsWith('palm'));
  const raised=new Set();
  for(let i=0;i<120;i++) {
    m.phase=i/120*2*Math.PI;
    m.animate(dt,i*dt);
    const planted=hands.filter(k=>{
      const y=pos(m.rig.nodes[k]).y;
      if(y>.15) raised.add(k);
      return Math.abs(y-.088)<.001;
    });
    assert.ok(planted.length>=3);
  }
  assert.equal(raised.size,6);
});

test('the lantern handle stays in the hand through walking and kneeling', () => {
  const m=createMonster('angler',{}), n=m.rig.nodes;
  m.speedCur=1.3;
  for(const state of ['wander','haul','tie','wander']) {
    m.state=state;
    for(let i=0;i<30;i++) {
      m.phase=i*.2;
      m.animate(dt,i*dt);
      const bail=n.lantern.localToWorld(new Vector3(0,.17,0));
      near(bail.distanceTo(n.handL.localToWorld(new Vector3(-.01,.01,.03))),0);
      assert.ok(bail.y-pos(n.lantern).y>.16);
    }
  }
});

test('the howler carries its inhale into the howl and settles before the state ends', () => {
  const m=createMonster('howler',{}), n=m.rig.nodes;
  function sample(state,time) {
    m.state=state; m.stateT=time;
    m.animate(dt,4);
    return [n.chest.scale.x,n.pelvis.rotation.x,n.shoulderL.rotation.z];
  }
  assert.deepEqual(sample('inhale',1.8),sample('howl',0));
  assert.ok(sample('howl',.28)[2]<-.8);
  const end=sample('howl',2);
  sample('wander',0).forEach((v,i)=>near(v,end[i],.0001));
});
