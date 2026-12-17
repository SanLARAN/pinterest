// Blackout. The room owner simulates the round. The wire carries intent, never hits,
// positions, form changes, work progress or a player's claimed team.
export const FORMS = ['listener', 'crawler', 'howler'];
export const LOOT = ['flash', 'stim', 'scan'];
export const HUNT = {
  morph: 1.65, shift: 16, bite: 1.55, skills: [15, 9, 17],
  respawn: 36, pickup: 2.1, jam: 18, protect: 5,
};
export function isBeast(players, id, rotation = 0) {
  const seat = players.findIndex(p => p.id === id);
  return seat >= 0 && ((seat + rotation) % players.length) % 2 === 1;
}
const dist = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const cool = ['guard','stun','morph','bite','shift','marked','rush','slow','jam','out'];
const clamp = (x,k=1) => Math.max(-k, Math.min(k,Number.isFinite(x)?x:0));
const timers = () => Object.fromEntries(cool.map(k=>[k,0]));
const workRange = 3.15;
const tickDown = (t,dt) => t > dt + 1e-8 ? t-dt : 0;

// Keep the use radii disjoint: holding a repair can never take a cache.
// The generator order varies per shift. Neither this layout nor a respawn
// consumes a draw from the Story RNG.
function caches(world,gens) {
  const loot=[];
  function place(anchor,angle,radius) {
    if(!anchor)return;
    for(let i=0;i<48;i++){
      const t=angle+2.4*i,r=radius+Math.floor(i/12)*.7;
      const x=Math.round((anchor.x+r*Math.sin(t))*100)/100;
      const z=Math.round((anchor.z+r*Math.cos(t))*100)/100;
      if(Math.max(Math.abs(x),Math.abs(z))>world.wall-1 || world.water?.depth?.(x,z)>0)continue;
      if(!world.col.free(x,z,.65) || loot.some(p=>dist(p,{x,z})<HUNT.pickup*2+.1))continue;
      if(gens.some(g=>dist(g,{x,z})<workRange+HUNT.pickup+.1))continue;
      loot.push({x,z,kind:LOOT[loot.length%LOOT.length],cd:0});
      return;
    }
  }
  const p=world.spawn;
  const forward=Math.atan2(gens[0].x-p.x,gens[0].z-p.z);
  place(p,forward+.84,1.65);
  place(p,forward-1.36,3.8);
  place(p,forward+2.72,4.7);
  for(const g of gens.slice(1))place(g,Math.atan2(p.x-g.x,p.z-g.z),6.5);
  for(const id of ['camp','west','north','east','south'])place(world.trails?.nodes?.get(id),0,0);
  return loot;
}

export class Hunt {
  constructor(players, gens, world, rotation) {
    this.world = world;
    this.orders = new Map();
    const solo = players.length===2, pair = players.length===4;
    this.state = {
      left: solo ? 360 : 300, goal: solo ? 2 : 3, hold: 0, need: solo ? 12 : 18,
      winner: '', lives: solo ? 3 : pair ? 5 : 4, tick: 0,
      gens: gens.map(({x,z})=>({x,z,on:false,lock:0})),
      loot: caches(world,gens),
      actors: players.map(({id},i)=>({
        id, monster:isBeast(players,id,rotation), form:0, hp:2, speed:0, yaw:0,
        pitch:0, x:0, z:0, work:0, at:-1, points:0, cast:0, strike:0, ...timers(),
      })),
    };
    this.repair = solo ? 4 : pair ? 5 : 6;
    this.breakTime = pair ? 5 : solo ? 4 : 3;
    this.state.actors.forEach((a,i)=>this.spawn(a,i));
  }

  spawn(a,i) {
    const {gens,actors}=this.state;
    const anchors = a.monster ? gens.slice(1) : [this.world.spawn,...gens.filter(g=>g.on)];
    const enemies = actors.filter(b=>b.monster!==a.monster && !b.out);
    const safety = g => Math.min(...enemies.map(b=>dist(g,b)),999);
    // Start near the routes to power, far enough away to give the crew a head start.
    const rank = q => a.monster ? -Math.abs(70-dist(this.world.spawn,q))-
      (actors.some(b=>b!==a&&b.monster&&dist(b,q)<9)?100:0) : safety(q);
    const g = anchors.sort((a,b)=>rank(b)-rank(a))[0];
    const col = this.world.col;
    for(let n=0;n<128;n++){
      const angle=i*2.35+n*2.4, r=n*.05+(g===this.world.spawn?0:2);
      const x=g.x+r*Math.sin(angle), z=g.z+r*Math.cos(angle);
      if(Math.abs(x)>this.world.wall||Math.abs(z)>this.world.wall||!col.free(x,z,.38)||actors.some(b=>b!==a&&dist(b,{x,z})<.8))continue;
      a.x=x; a.z=z;
      const target=a.monster?this.world.spawn:gens[0];
      a.yaw=Math.atan2(x-target.x,z-target.z);
      break;
    }
    Object.assign(a,timers(),{
      hp:2,work:0,at:-1,guard:5,
      item:'',near:-1,used:'',skills:FORMS.map(()=>0),skill:0,
    });
  }

  order(id,d) {
    if(!d || !this.state.actors.some(a=>a.id===id))return;
    const prev=this.orders.get(id);
    if(!Number.isSafeInteger(d.seq)||d.seq<=(prev?.seq??-1))return;
    const use=d.use===true,keys=Number.isInteger(d.keys)?d.keys:0;
    // Keep an E tap even if press and release arrive in the same host frame.
    // Holding E across a respawn or crossing a cache is not a new press.
    const pressed=prev?.pressed || (!prev?.use && (use || !!(keys&8)));
    this.orders.set(id,{
      seq:d.seq, ttl:.4, x:clamp(d.x), z:clamp(d.z), yaw:clamp(d.yaw,Math.PI),
      pitch:clamp(d.pitch,1.3), use, pressed, quiet:d.quiet===true,
      keys:(prev?.keys||0)|(keys&7)
    });
  }

  clear(a,b,skipEnd=0) {
    const length=dist(a,b), n=Math.ceil(length/.16);
    for(let i=1;i<n;i++)
      if(length*(1-i/n)>skipEnd && !this.world.col.free(a.x+(b.x-a.x)*i/n,a.z+(b.z-a.z)*i/n,.06))return false;
    return true;
  }

  act(a,keys) {
    if(!keys || a.out || a.stun || a.morph)return;
    const s=this.state, enemies=s.actors.filter(b=>b.monster!==a.monster && !b.out);
    if(!a.monster){
      if(!(keys&1) || !a.item)return;
      a.used=a.item; a.item=''; a.cast++;
      if(a.used==='flash'){
        a.marked=Math.max(a.marked,4);
        for(const b of enemies)if(!b.morph && dist(a,b)<=7 && this.clear(a,b)){
          b.stun=1.9; b.rush=b.work=0;
        }
      } else if(a.used==='stim'){
        a.rush=4;
      } else if(a.used==='scan'){
        for(const b of enemies)if(dist(a,b)<=60)b.marked=Math.max(b.marked,7);
      }
      return;
    }
    if((keys&4) && !a.shift && !a.rush) {
      a.form=(a.form+1)%FORMS.length;
      a.shift=HUNT.shift; a.morph=HUNT.morph; a.marked=Math.max(a.marked,4);
      a.work=0; a.skill=a.skills[a.form];
      return;
    }
    if((keys&1)&&!a.skill){
      a.cast++;
      a.skill=a.skills[a.form]=HUNT.skills[a.form];
      if(a.form===0){
        for(const b of enemies)if(dist(a,b)<=58)b.marked=Math.max(b.marked,6);
      } else if(a.form===1){
        a.rush=.58;
      } else {
        for(const b of enemies)if(dist(a,b)<=14){b.slow=4;b.marked=Math.max(b.marked,4);}
      }
    }
    if(!(keys&2) || a.bite)return;
    a.strike++; a.bite=HUNT.bite;
    const b=enemies.filter(b=>{
      const d=dist(a,b);
      const dot=(a.x-b.x)*Math.sin(a.yaw)+(a.z-b.z)*Math.cos(a.yaw);
      return !b.guard&&d<2.55&&(d<.85||dot>.36*d)&&this.clear(a,b);
    }).sort((u,v)=>dist(a,u)-dist(a,v))[0];
    if(!b)return;
    b.hp--; b.guard=3; b.work=0; a.points++;
    if(!b.hp){
      b.item=''; b.near=-1; b.out=9; b.speed=b.rush=0;
      if(--s.lives<=0)s.winner='monsters';
    }
  }

  move(a,d,dt) {
    const {wall,col}=this.world;
    const size=Math.max(1,Math.hypot(d.x,d.z));
    const pace = a.monster ? [5.15,4.75,4.95][a.form] : 4.65;
    const speed = a.stun || a.morph ? 0 : a.rush ? (a.monster?15:7.8) : pace*(a.slow?.55:d.quiet?.56:1);
    const sy=Math.sin(a.yaw),cy=Math.cos(a.yaw);
    const x=a.rush&&a.monster?0:d.x/size, z=a.rush&&a.monster?1:d.z/size;
    const ox=a.x, oz=a.z, steps=Math.ceil(speed*dt/.17);
    for(let i=0;i<steps;i++){
      a.x+=(-sy*z+cy*x)*speed*dt/steps;
      a.z+=(-cy*z-sy*x)*speed*dt/steps;
      col.resolve(a,.31);
      a.x=clamp(a.x,wall);a.z=clamp(a.z,wall);
    }
    a.speed=Math.hypot(a.x-ox,a.z-oz)/dt;
  }

  collect() {
    const {actors,loot}=this.state;
    for(const a of actors)a.near=-1;
    for(const [index,p] of loot.entries()){
      if(p.cd)continue;
      let nearest=null,best=Infinity;
      for(const a of actors){
        if(a.monster || a.out || a.stun || a.item)continue;
        const distance=dist(a,p);
        if(distance>HUNT.pickup || !this.clear(a,p))continue;
        a.near=index;
        const d=this.orders.get(a.id);
        if(d?.pressed && d.ttl>0 && distance<best){nearest=a;best=distance;}
      }
      if(!nearest)continue;
      nearest.item=p.kind;
      p.cd=HUNT.respawn;
      for(const a of actors)if(a.near===index)a.near=-1;
    }
    for(const d of this.orders.values())d.pressed=false;
  }

  step(dt) {
    const s=this.state;
    if(s.winner||!(dt>0))return;
    s.tick++; s.left=Math.max(0,s.left-dt);
    for(const g of s.gens)g.lock=tickDown(g.lock,dt);
    for(const p of s.loot)p.cd=tickDown(p.cd,dt);
    // Tick everyone first so a strike or flash lasts equally long for every seat.
    for(const [i,a] of s.actors.entries()){
      const wasOut=a.out;
      for(const k of cool)a[k]=tickDown(a[k],dt);
      if(a.monster){
        for(let k=0;k<a.skills.length;k++)a.skills[k]=tickDown(a.skills[k],dt);
        a.skill=a.skills[a.form];
      }
      if(wasOut&&!a.out)this.spawn(a,i);
    }
    for(const a of s.actors){
      const d=this.orders.get(a.id);
      if(!d || (d.ttl-=dt)<=0 || a.out){
        a.work=a.speed=0;
        if(d)d.keys=0;
        continue;
      }
      a.yaw=d.yaw; a.pitch=d.pitch;
      this.act(a,d.keys);
      d.keys=0;
      this.move(a,d,dt);
      // The machine has its own solid capsule. Check up to its near face.
      const at=s.gens.findIndex(g=>dist(g,a)<workRange && this.clear(a,g,1.05));
      const g=s.gens[at];
      if(at!==a.at)a.work=0;
      a.at=at;
      if(!d.use||!g||a.stun||a.morph||a.speed>.45||g.on!==a.monster||g.lock||(a.monster&&a.jam)){
        a.work=0;
        continue;
      }
      a.marked=Math.max(a.marked,2);
      a.work+=dt/(a.monster?this.breakTime:this.repair);
      if(a.work>=1){
        a.work=0; a.points+=2; g.on=!g.on; g.lock=g.on?HUNT.protect:3;
        if(a.monster)a.jam=HUNT.jam;
      }
    }
    if(s.winner)return;
    this.collect();
    s.hold=s.gens.filter(g=>g.on).length>=s.goal?s.hold+dt:0;
    if(s.hold>=s.need)s.winner='people';
    else if(!s.left)s.winner='monsters';
  }
}
