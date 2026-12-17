// Blackout. The room owner simulates the round. The wire carries intent, never hits,
// positions, form changes, work progress or a player's claimed team.
export const FORMS = ['listener', 'crawler', 'howler'];
export function isBeast(players, id, rotation = 0) {
  const seat = players.findIndex(p => p.id === id);
  return seat >= 0 && ((seat + rotation) % players.length) % 2 === 1;
}
const dist = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const cool = ['guard','stun','skill','bite','shift','marked','rush','slow','jam','out'];
const clamp = (x,k=1) => Math.max(-k, Math.min(k,Number.isFinite(x)?x:0));
const timers = () => Object.fromEntries(cool.map(k=>[k,0]));

export class Hunt {
  constructor(players, gens, world, rotation) {
    this.world = world;
    this.orders = new Map();
    const solo = players.length===2, pair = players.length===4;
    this.state = {
      left: solo ? 360 : 300, goal: solo ? 2 : 3, hold: 0, need: solo ? 12 : 18,
      winner: '', lives: solo ? 3 : pair ? 5 : 4, tick: 0,
      gens: gens.map(({x,z})=>({x,z,on:false,lock:0})),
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
    Object.assign(a,timers(),{hp:2,work:0,at:-1,guard:5});
  }

  order(id,d) {
    if(!d || !this.state.actors.some(a=>a.id===id))return;
    const prev=this.orders.get(id);
    if(!Number.isSafeInteger(d.seq)||d.seq<=(prev?.seq??-1))return;
    this.orders.set(id,{
      seq:d.seq, ttl:.4, x:clamp(d.x), z:clamp(d.z), yaw:clamp(d.yaw,Math.PI),
      pitch:clamp(d.pitch,1.3), use:d.use===true, quiet:d.quiet===true,
      keys:(prev?.keys||0)|(d.keys&7)
    });
  }

  clear(a,b) {
    const n=Math.ceil(dist(a,b)/.16);
    for(let i=1;i<n;i++)
      if(!this.world.col.free(a.x+(b.x-a.x)*i/n,a.z+(b.z-a.z)*i/n,.06))return false;
    return true;
  }

  act(a,keys) {
    const s=this.state, enemies=s.actors.filter(b=>b.monster!==a.monster && !b.out);
    if(a.monster && (keys&4) && !a.shift && !a.rush) {
      a.form=(a.form+1)%FORMS.length;
      a.shift=16; a.stun=1.15; a.marked=4; a.skill=Math.max(a.skill,2);
      return;
    }
    if((keys&1)&&!a.skill){
      a.cast++;
      if(!a.monster){
        a.skill=14; a.marked=4;
        for(const b of enemies)if(dist(a,b)<=7 && this.clear(a,b)){
          b.stun=1.9; b.rush=0;
        }
      } else if(a.form===0){
        a.skill=15;
        for(const b of enemies)if(dist(a,b)<58)b.marked=6;
      } else if(a.form===1){
        a.skill=9; a.rush=.58;
      } else {
        a.skill=17;
        for(const b of enemies)if(dist(a,b)<14){b.slow=4;b.marked=4;}
      }
    }
    if(!a.monster || !(keys&2) || a.bite)return;
    a.strike++; a.bite=1.55;
    const b=enemies.filter(b=>{
      const d=dist(a,b);
      const dot=(a.x-b.x)*Math.sin(a.yaw)+(a.z-b.z)*Math.cos(a.yaw);
      return !b.guard&&d<2.55&&(d<.85||dot>.36*d)&&this.clear(a,b);
    }).sort((u,v)=>dist(a,u)-dist(a,v))[0];
    if(!b)return;
    b.hp--; b.guard=3; b.rush=1.8; b.work=0; a.points++;
    if(!b.hp){b.out=9; b.speed=0; if(--s.lives<=0)s.winner='monsters';}
  }

  move(a,d,dt) {
    const {wall,col}=this.world;
    const size=Math.max(1,Math.hypot(d.x,d.z));
    const pace = a.monster ? [5.15,4.75,4.95][a.form] : 4.65;
    const speed = a.stun ? 0 : a.rush ? (a.monster?15:7.8) : pace*(a.slow?.55:d.quiet?.56:1);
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

  step(dt) {
    const s=this.state;
    if(s.winner||!(dt>0))return;
    s.tick++; s.left=Math.max(0,s.left-dt);
    for(const g of s.gens)g.lock=Math.max(0,g.lock-dt);
    for(const [i,a] of s.actors.entries()){
      const wasOut=a.out;
      for(const k of cool)a[k]=Math.max(0,a[k]-dt);
      const d=this.orders.get(a.id);
      if(wasOut&&!a.out)this.spawn(a,i);
      if(!d || (d.ttl-=dt)<=0 || a.out){
        a.work=a.speed=0;
        if(d)d.keys=0;
        continue;
      }
      a.yaw=d.yaw; a.pitch=d.pitch;
      if(!a.stun)this.act(a,d.keys);
      d.keys=0;
      this.move(a,d,dt);
      const at=s.gens.findIndex(g=>dist(g,a)<3.15);
      const g=s.gens[at];
      if(at!==a.at)a.work=0;
      a.at=at;
      if(!d.use||!g||a.stun||a.speed>.45||g.on!==a.monster||g.lock||(a.monster&&a.jam)){
        a.work=0;
        continue;
      }
      a.marked=2;
      a.work+=dt/(a.monster?this.breakTime:this.repair);
      if(a.work>=1){
        a.work=0; a.points+=2; g.on=!g.on; g.lock=g.on?24:3;
        if(a.monster)a.jam=24;
      }
    }
    if(s.winner)return;
    s.hold=s.gens.filter(g=>g.on).length>=s.goal?s.hold+dt:0;
    if(s.hold>=s.need)s.winner='people';
    else if(!s.left)s.winner='monsters';
  }
}
