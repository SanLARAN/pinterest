import test from 'node:test';
import assert from 'node:assert/strict';
import { Hunt,isBeast,HUNT } from '../src/game/hunt.js';
import { cleanLobbyRules } from '../src/net/lobbyRules.js';
import { Coop } from '../src/net/coop.js';
import { buildSurvivor } from '../src/game/survivor.js';
import { ITEMS,SHOP,cleanFit,product } from '../src/game/outfit.js';
import { Backpack } from '../src/game/inventory.js';
import { Collision } from '../src/world/collision.js';
import { ripple,positions } from '../src/ui/oilcloth.js';
import { readFileSync } from 'node:fs';
import { setLang,t } from '../src/core/i18n.js';

function setup(n=2,rotation=0){
  const players=Array.from({length:n},(_,i)=>({id:'s'+i}));
  const gens=Array.from({length:5},(_,i)=>({x:8+i*12,z:0}));
  const world={spawn:{x:1,z:0},wall:80,col:new Collision(90)};
  const sim=new Hunt(players,gens,world,rotation);
  const s=sim.state,[human,monster]=s.actors;
  let seq=0;
  function run(seconds,actor=human,order={}){
    for(let i=0;i<Math.round(20*seconds);i++){
      sim.order(actor.id,{seq:++seq,...order});
      sim.step(.05);
    }
  }
  return {sim,s,human,monster,run,players};
}

test('mode is explicit and team rotation works even with an unoccupied seat',()=>{
  assert.equal(cleanLobbyRules({}).pvp,undefined);
  assert.equal(cleanLobbyRules({pvp:'yes'}).pvp,undefined);
  assert.equal(cleanLobbyRules({pvp:true,map:'bog'}).pvp,undefined);
  for(const n of [2,3,4]){
    const {players}=setup(n);
    for(let k=0;k<n;k++){
      assert.equal(players.filter(p=>isBeast(players,p.id,k)).length,Math.floor(n/2));
    }
    for(const p of players)assert.ok(players.some((_,k)=>isBeast(players,p.id,k)));
  }
});

test('a guest cannot start, change rules or smuggle a training departure into a duel',()=>{
  const roster=new Map([['h',{self:true,slot:0,ready:true,host:true}],['a',{slot:2,ready:true,hunt:true}]]);
  const c=Object.assign(Object.create(Coop.prototype),{roster,active:true,isHost:false,phase:'lobby',rules:{},_broadcastRoster(){},emit(){}});
  c.setMode(true);assert.equal(c.rules.pvp,undefined);
  assert.equal(c.startRun(),null);
  c.isHost=true;c.setMode(true);
  assert.ok(c.rules.pvp);
  assert.equal(c.rules.map,'forest');
  assert.equal(c.setMap('other'),false);
  assert.equal(roster.get('a').ready,false);
  assert.equal(c.startRun(),null);
  roster.get('a').ready=true;
  assert.equal(c.startRun({cut:2}),null);
  roster.get('a').hunt=false;
  assert.equal(c.startRun(),null);
  roster.delete('a');
  assert.equal(c.startRun(),null);
});

test('input identity, world collision, bounded speed, input expiry and replay protection',()=>{
  const {sim,human}=setup();
  sim.order('stranger',{seq:0,x:1});
  assert.equal(sim.orders.size,0);
  sim.order(human.id,{seq:3,x:1000,z:1000,yaw:NaN,monster:true,work:5,form:1});
  sim.order(human.id,{seq:2,x:-1});
  const v={...human};
  for(let i=0;i<40;i++)sim.step(.05);
  const length=Math.hypot(v.x-human.x,v.z-human.z);
  assert.ok(length>1&&length<2);
  assert.ok(!human.monster&&!human.form&&!human.work&&human.speed===0);
  const wall=human.x+.8;
  sim.world.col.add(wall,-30,wall,30,.1);
  for(let i=0;i<40;i++){sim.order(human.id,{seq:10+i,x:1});sim.step(.05);}
  assert.ok(human.x<wall);
});

test('an interrupted repair resets, a started generator is protected, then can be sabotaged',()=>{
  const {run,human,monster,s}=setup();
  const g=s.gens[0];
  Object.assign(human,{x:g.x,z:1});
  run(2,human,{use:true});assert.ok(human.work>.4&&!g.on);
  run(.5);assert.equal(human.work,0);
  run(4.1,human,{use:true});assert.ok(g.on);
  Object.assign(monster,{x:g.x,z:-1});
  run(HUNT.protect-.3,monster,{use:true});assert.ok(g.on&&!monster.work);
  run(.3);run(4.1,monster,{use:true});assert.ok(!g.on&&monster.jam>HUNT.jam-.2);
  assert.equal(monster.points,2);
  g.on=true;g.lock=0;
  run(6,monster,{use:true});assert.ok(g.on&&!monster.work);
});

test('form rotation costs time while the previous form’s own ability keeps cooling down',()=>{
  const {run,human,monster}=setup();
  monster.x=human.x+10;monster.z=human.z;
  run(.05,monster,{keys:1});assert.equal(human.marked,6);
  run(.05,monster,{keys:4});assert.equal(monster.form,1);assert.equal(monster.morph,1.65);
  assert.ok(monster.skills[0]>14);assert.equal(monster.skill,0);
  run(2,monster,{keys:4});assert.equal(monster.form,1);
  run(13.5);
  const before=monster.z;
  run(.45,monster,{keys:1});assert.ok(before-monster.z>6);
  run(1);run(.1,monster,{keys:4});assert.equal(monster.form,2);
  run(9);
  run(.05,monster,{keys:1});assert.ok(human.slow>3);
  run(8);run(.05,monster,{keys:4});assert.equal(monster.form,0);
});

test('cover stops claws and the looted flash, two hits cost one life and grant a safe respawn',()=>{
  const {run,human,monster,sim,s}=setup();
  run(.05,human,{use:true});assert.equal(human.item,'flash');
  run(5.1);
  Object.assign(monster,{x:human.x,z:human.z+1.6});
  const id=sim.world.col.add(-8,.8,8,.8,.15);
  run(.05,monster,{keys:2});assert.equal(human.hp,2);
  run(.05,human,{keys:1});assert.equal(monster.stun,0);
  sim.world.col.remove(id);
  run(HUNT.respawn);
  run(.05,human,{use:true});assert.equal(human.item,'flash');
  run(.05,human,{keys:1});assert.ok(monster.stun>1);
  run(.2,monster,{keys:2});assert.equal(human.hp,2);
  run(2);run(.05,monster,{keys:2});assert.equal(human.hp,1);
  run(3.2);run(.05,monster,{keys:2});assert.ok(human.out&&s.lives===2);
  run(9.1);assert.ok(human.guard&&human.hp===2&&!human.out);
});

test('loss of power resets the clock and the right team wins in all three formats',()=>{
  for(const n of [2,3,4]){
    const {s,run}=setup(n);
    s.gens.slice(0,s.goal).forEach(g=>g.on=true);
    run(s.need-1);assert.ok(!s.winner);
    s.gens[0].on=false;run(.2);assert.equal(s.hold,0);
    s.gens[0].on=true;run(s.need+.1);assert.equal(s.winner,'people');
    const late=setup(n);late.s.left=.1;late.run(.15);assert.equal(late.s.winner,'monsters');
  }
});

test('every skin combination is finite and fits the echo buffer, the garage keeps only the UAZ',()=>{
  assert.equal(product('trueno'),null);
  assert.equal(cleanFit({car:'trueno'}).car,'uaz');
  assert.equal(SHOP.length,3);
  assert.deepEqual(ITEMS.car.map(it=>it.id),['uaz']);
  for(const a of ITEMS.head)for(const b of ITEMS.body){
    const rig=buildSurvivor({head:a.id,body:b.id});
    assert.ok(rig.parts.every(p=>p.arr.pos.every(Number.isFinite)));
    const n=rig.parts.reduce((n,p)=>n+p.arr.count,0);
    assert.ok(n>2400&&n<=8192,a.id+' / '+b.id+' '+n);
  }
});

test('the cloth and the wheel share the same four slots, including swapping two occupied ones',()=>{
  const b=Object.assign(Object.create(Backpack.prototype),{
    opened:true,slots:['torch','glow',null,'map'],sel:'map',cloth:{active:true},g:{audio:{}},render(){},reconcile(){}
  });
  b.assignPocket(0);assert.deepEqual(b.slots,['map','glow',null,'torch']);
  b.assignPocket(2);assert.deepEqual(b.slots,[null,'glow','map','torch']);
  b.assignPocket(9);assert.equal(b.slots.length,4);
  assert.equal(positions.length,4);
  const zs=[];
  for(let i=0;i<260;i++)for(let j=0;j<180;j++)zs.push(ripple(i/104-1.25,j/100-.9));
  assert.ok(Math.max(...zs)>.024&&Math.min(...zs)<-.024);
  assert.ok(zs.every(z=>Number.isFinite(z)&&Math.abs(z)<.12));
});

test('all new interface words resolve in both languages',()=>{
  globalThis.document={documentElement:{}};
  const code=readFileSync(new URL('../src/core/i18n.js',import.meta.url),'utf8');
  for(const lang of ['ru','en']){
    setLang(lang);
    for(const [,key] of code.matchAll(/^    ((?:mode|kit|hunt|ctl|ward|shop)\w+): "/gm)){
      assert.ok(t(key)&&t(key)!==key,lang+': '+key);
    }
  }
  setLang('ru');
  delete globalThis.document;
});

test('the Blender player follows the host clock and releases its audio and video on cancel or stall',async()=>{
  const {projectFilm}=await import('../src/ui/cinema.js');
  let layers=0,sources=0;
  const audio={filmSource(){sources++;return {disconnect(){sources--;}}}};
  const node=()=>({readyState:2,currentTime:0,duration:16,canPlayType:()=> 'probably',
    pause(){},load(){},removeAttribute(){},play:async()=>{},append(){},remove(){layers--;}});
  globalThis.document={baseURI:'https://example.test/play/',body:{append(){layers++;}},createElement:node};
  try {
    const reel=projectFilm('signal',audio,{skip:true});
    assert.equal(reel.video.src,'https://example.test/play/video/signal.mp4');
    reel.sync(-1);assert.equal(layers,0);
    reel.sync(.1);assert.equal(sources,1);assert.equal(layers,1);
    reel.sync(8);assert.equal(reel.video.currentTime,8);
    reel.close();reel.close();reel.sync(12);assert.equal(layers,0);assert.equal(sources,0);
    const stalled=projectFilm('reply',audio);
    stalled.video.readyState=0;stalled.sync(0);stalled.sync(2.6);
    assert.ok(stalled.failed);assert.equal(sources,0);
    const failed=projectFilm('depot',audio,{silent:true});
    failed.sync(0);assert.equal(sources,0);failed.video.onerror();
    assert.ok(failed.failed);assert.equal(layers,0);
    document.createElement=()=>({});
    assert.equal(projectFilm('signal',audio),null);
  } finally {delete globalThis.document;}
});
