import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, MeshBasicMaterial } from 'three';
import { HUNT, LOOT, Hunt } from '../src/game/hunt.js';
import { Collision } from '../src/world/collision.js';
import { World } from '../src/world/world.js';

const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const place = (a,p,x=0,z=0) => Object.assign(a,{x:p.x+x,z:p.z+z});
const seats = n => Array.from({length:n},(_,i)=>({id:'s'+i}));
function room(n=2) {
  const world={spawn:{x:0,z:0},wall:120,col:new Collision(130)};
  const gens=Array.from({length:5},(_,i)=>({x:0,z:12+i*16}));
  const sim=new Hunt(seats(n),gens,world);
  const s=sim.state,[human,beast]=s.actors;
  let seq=0;
  function run(seconds,actor=human,input={}) {
    for(let i=0;i<Math.round(20*seconds);i++){
      sim.order(actor.id,{seq:++seq,...input});
      sim.step(.05);
    }
  }
  function take(kind) {
    const p=s.loot.find(v=>v.kind===kind&&!v.cd);
    assert.ok(p);
    place(human,p);
    run(.05);
    assert.equal(s.loot[human.near],p);
    run(.05,human,{use:true});
    assert.equal(human.item,kind);
    assert.equal(p.cd,HUNT.respawn);
    assert.equal(human.near,-1);
    return p;
  }
  return {sim,s,human,beast,run,take,world};
}

test('all forest shifts have 12 reachable supplies, clear of generator use radii and water',()=>{
  const world=new World(new Scene(),new MeshBasicMaterial(),'forest').generate();
  for(let scrap=1;scrap<=4;scrap++){
    const gens=world.sites.filter((_,i)=>i!==scrap);
    const sim=new Hunt(seats(4),gens,world);
    const {loot,actors}=sim.state;
    assert.deepEqual(loot,new Hunt(seats(2),gens,world,1).state.loot);
    assert.equal(loot.length,12);
    for(const k of LOOT)assert.equal(loot.filter(p=>p.kind===k).length,4);
    assert.ok(loot.filter(p=>world.trails.near(p.x,p.z)).length>=5);
    for(const p of loot){
      assert.equal(world.water.depth(p.x,p.z),0);
      assert.ok(world.col.free(p.x,p.z,.65));
      assert.ok(loot.every(q=>q===p||distance(q,p)>HUNT.pickup*2));
      assert.ok(gens.every(g=>distance(g,p)>3.15+HUNT.pickup));
    }
    for(const g of gens.slice(1)){
      const p=loot.find(v=>distance(v,g)<7);
      assert.ok(p&&world.navigation.path(p,{x:g.x,z:g.z+1.6},.31));
    }
    sim.step(.05);
    assert.equal(loot[actors[0].near].kind,'flash');
    assert.ok(actors.every(a=>a.item===''));
  }
});

test('an empty human has no cast, morph, strike or speed boost, including after a hit',()=>{
  const {s,human,beast,run}=room();
  run(5.1);
  place(beast,human,0,1.5);
  run(.1,human,{keys:7,item:'stim',form:2,rush:5,stun:1,cast:1,monster:true});
  assert.equal(human.item,'');
  assert.deepEqual([human.cast,human.strike,human.morph,human.form,human.skill,beast.stun],[0,0,0,0,0,0]);
  run(.05,beast,{keys:2});
  assert.equal(human.hp,1);
  assert.equal(human.rush,0);
  assert.equal(s.loot[0].cd,0);
});

test('a pickup needs a fresh edge, line of sight, a free hand and a living human',()=>{
  const {sim,s,human,beast,run,world}=room();
  const p=s.loot[0];
  place(human,p,0,1.4);place(beast,p);
  const wall=world.col.add(p.x-3,p.z+.7,p.x+3,p.z+.7,.11);
  run(.05,human,{use:true});
  assert.equal(human.near,-1);
  assert.equal(human.item,'');
  world.col.remove(wall);
  run(.4,human,{use:true,keys:8});
  assert.equal(human.near,0);
  assert.equal(human.item,'');
  run(.05,beast,{use:true});
  assert.equal(beast.item,'');
  run(.05);
  sim.order(human.id,{seq:30,use:true});
  sim.order(human.id,{seq:31,use:false});
  sim.step(.05);
  assert.equal(human.item,'flash');
  assert.equal(p.cd,36);
  const second=s.loot[1];
  place(human,second);
  sim.order(human.id,{seq:32,keys:8});
  sim.step(.05);
  assert.equal(human.item,'flash');
  assert.equal(second.cd,0);
});

test('only the nearest eligible teammate gets a contested supply, one E cannot farm its respawns',()=>{
  const {sim,s,human,run}=room(4);
  const ally=s.actors[2],p=s.loot[0];
  place(human,p,1.7);place(ally,p,.45);
  for(const a of [human,ally])sim.order(a.id,{seq:0,use:true});
  sim.step(.05);
  assert.equal(ally.item,'flash');assert.equal(human.item,'');
  assert.equal(human.near,-1);
  run(HUNT.respawn-.05,ally,{use:true,keys:1});
  assert.equal(ally.item,'');assert.equal(ally.cast,1);
  assert.ok(p.cd>0);
  run(.1,ally,{use:true});
  assert.equal(p.cd,0);
  assert.equal(ally.item,'');assert.equal(ally.near,0);
  run(.05,ally);
  run(.05,ally,{keys:8}); // a touch tap shorter than the guest send interval
  assert.equal(ally.item,'flash');
});

test('stimulant is consumed once and accelerates only the user for four seconds',()=>{
  const {s,human,beast,run,take}=room(4);
  take('stim');
  const origin={...human};
  run(1,human,{keys:1,x:1});
  assert.ok(Math.abs(distance(human,origin)-7.8)<.001);
  assert.equal(human.item,'');
  assert.equal(human.used,'stim');assert.equal(human.cast,1);
  assert.equal(s.actors[2].rush,0);assert.equal(beast.marked,0);
  run(3.1,human,{x:1});
  assert.ok(Math.abs(human.speed-4.65)<.001);
  assert.equal(human.rush,0);
});

test('a scanner shares enemy marks through cover, up to 60 metres for seven seconds',()=>{
  const {s,human,beast,world,take,run}=room(4);
  take('scan');
  place(beast,human,0,60);place(s.actors[3],human,61,0);
  world.col.add(-50,10,50,10,.1);
  run(.05,human,{keys:1});
  assert.equal(human.item,'');assert.equal(human.used,'scan');
  assert.equal(beast.marked,7);assert.equal(s.actors[3].marked,0);
  assert.equal(s.actors[2].marked,0);
  run(7);
  assert.equal(beast.marked,0);
});

test('a downed human loses the held supply and cannot loot again while down',()=>{
  const {human,beast,s,take,run}=room();
  run(5.1);
  take('stim');place(beast,human,0,1.5);
  run(.05,beast,{keys:2});run(3.1);run(.05,beast,{keys:2});
  assert.ok(human.out>0);assert.equal(human.item,'');
  place(human,s.loot[0]);
  run(3,human,{use:true,keys:9});
  assert.equal(s.loot[0].cd,0);assert.equal(human.cast,0);
  run(6.1,human,{use:true});
  assert.equal(human.out,0);assert.equal(human.item,'');
  assert.equal(human.hp,2);
});

test('no movement, generator attack, damage or power during a 1.65 s change of shape',()=>{
  const {human,beast,s,run}=room();
  run(5.1);
  const g=s.gens[0];g.on=true;
  place(beast,g,0,1.6);place(human,g);
  const origin={...beast};
  run(.05,beast,{keys:7});
  assert.equal(beast.form,1);assert.equal(beast.morph,1.65);
  run(1.6,beast,{keys:7,z:1,use:true});
  assert.equal(beast.cast,0);assert.equal(beast.strike,0);
  assert.equal(human.hp,2);assert.equal(beast.work,0);
  assert.equal(distance(beast,origin),0);
  run(.05,beast,{keys:1});
  assert.equal(beast.morph,0);assert.equal(beast.skill,9);
  assert.equal(beast.cast,1);assert.ok(beast.rush>0);
});

test('each form has its own cooldown, including a change during the previous cooldown',()=>{
  const {beast,human,run}=room();
  place(human,beast,0,-12);
  run(.05,beast,{keys:1});
  assert.equal(human.marked,6);assert.deepEqual(beast.skills,[15,0,0]);
  run(.05,beast,{keys:4});
  assert.equal(beast.form,1);assert.equal(beast.skill,0);
  run(1.65);
  run(.05,beast,{keys:1});
  assert.ok(beast.skills[0]>13);assert.equal(beast.skills[1],9);
  run(.5,beast,{keys:1});assert.equal(beast.cast,2);
  run(14);run(.05,beast,{keys:4});
  run(1.65);
  assert.equal(beast.form,2);
  run(.05,beast,{keys:1});
  assert.equal(human.slow,4);assert.deepEqual(beast.skills,[0,0,17]);
});

test('a wall blocks either team at a generator, the machine itself does not',()=>{
  const {s,human,beast,run,world}=room();
  const g=s.gens[0];
  world.col.circle(g.x,g.z,.9);
  const wall=world.col.add(-8,g.z+1.6,8,g.z+1.6,.1);
  place(human,g,0,2.4);place(beast,g,0,2.6);
  run(5,human,{use:true});
  assert.equal(human.at,-1);assert.equal(g.on,false);
  g.on=true;
  run(5,beast,{use:true});
  assert.equal(beast.at,-1);assert.equal(g.on,true);
  world.col.remove(wall);
  run(4.1,beast,{use:true});
  assert.equal(g.on,false);
});

test('a monster can actually break the final generator before the grid wins, in every format',()=>{
  for(const n of [2,3,4]){
    const {s,human,beast,run,sim}=room(n);
    const g=s.gens[0];
    place(human,g,0,-2);place(beast,g,0,2);
    s.gens.slice(1,s.goal).forEach(v=>v.on=true);
    run(sim.repair+.1,human,{use:true});
    assert.ok(g.on&&g.lock>4.8&&s.hold>0);
    run(HUNT.protect+sim.breakTime+.1,beast,{use:true});
    assert.ok(!g.on&&beast.jam>17.5&&g.lock>2.5);
    assert.equal(s.winner,'');assert.equal(s.hold,0);
  }
});
