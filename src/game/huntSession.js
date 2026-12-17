import { HuntMorph } from './huntMorph.js';
import { Supplies, floorAt } from './huntSupplies.js';
import { HuntPowers } from '../ui/huntPowers.js';
import { Hunt, FORMS, HUNT } from './hunt.js';
import { Talons } from './talons.js';
import { createMonster } from './monsters.js';
import { shared } from '../render/sonar.js';
import { t } from '../core/i18n.js';

const gap=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
const clock=x=>String(Math.floor(x/60)).padStart(2,'0')+':'+String(Math.floor(x%60)).padStart(2,'0');
const cd=x=>x>0?' · '+Math.ceil(x):'';
const $=id=>document.getElementById(id);

export class HuntSession {
  constructor(game, players) {
    const {world,objectives,coop,player}=game;
    this.g=game;
    this.net=coop;
    this.seed=game.baseSeed;
    const match=new Hunt(players,objectives.gens,world,coop.rules.rotation);
    this.sim=coop.isHost?match:null;
    this.state=match.state;
    this.id=coop.selfId;
    this.beast=this.self.monster;
    this.morph=new HuntMorph(game);
    this.hands=this.beast?new Talons(game,this.morph):null;
    this.supplies=new Supplies(game,this.state.loot);
    this.seq=this.sendT=this.keys=this.walk=0;
    this.rigs=new Map();
    this.last=new Map();
    this.root=document.createElement('section');
    this.root.id='huntHud';
    this.root.innerHTML='<header><b></b><time></time><span></span></header><nav></nav><aside><strong></strong><div></div></aside><footer><div></div><progress max="1"></progress></footer>';
    $('hud').append(this.root);
    this.powers=new HuntPowers(this.root.querySelector('aside div'),this.beast,game.input.touch);
    document.body.classList.add('hunting');
    document.body.classList.toggle('beast',this.beast);
    $('tItem').textContent=t('huntBite');
    $('tAlt').textContent=t('huntShift');
    $('tPing').querySelector('span').textContent=t('huntCast');
    shared.uDawn.value=this.beast?.40:.29;
    game.fx.fade=1;
    game.fadeIn=0;
    player.yaw=this.self.yaw;
    player.x=this.self.x;
    player.z=this.self.z;
    this.setPose(0);
  }

  get self(){return this.state.actors.find(a=>a.id===this.id);}

  frame(dt,raw) {
    const g=this.g,c=this.net,p=g.player,inp=g.input;
    g.time+=dt;
    // Unseated late arrivals stay in the lobby until the next round.
    for(const id of g.audio.voices.keys())if(!g.remotes.has(id))g.audio.voiceSet(id,0,0,0,0);
    this.sendT-=dt;
    for(const [type,d,id] of c.drain()){
      if(c.isHost){
        if(type==='huntInput' && d?.seed===this.seed)this.sim.order(id,d);
      } else if(type==='huntState'&&id===c.hostId&&d?.seed===this.seed&&d.s?.tick>this.state.tick){
        this.state=d.s;
      }
    }
    const active=!g.inputMuted && !this.self.out;
    if(active) {
      p.yaw=wrap(p.yaw-raw.look.dx-inp.turn*dt*2.3);
      p.pitch=Math.max(-1.3,Math.min(1.3,p.pitch-raw.look.dy));
      for(const e of raw.events)this.keys|=e==='pingDown'?1:e==='primary'?2:e==='secondary'?4:e==='useDown'?8:0;
    } else this.keys=0;
    const use=active&&inp.useHeld;
    const flush=this.sendT<=0||this.keys||use!==this.use;
    this.use=use;
    if(c.isHost||flush){
      const intent={seq:++this.seq,seed:this.seed,x:active?inp.move.x:0,z:active?inp.move.y:0,
        yaw:p.yaw,pitch:p.pitch,keys:this.keys,use,quiet:inp.crouch};
      if(c.isHost)this.sim.order(this.id,intent);
      else c.toHost('huntInput',intent);
      this.keys=0;
    }
    if(c.isHost) {
      if(this.state.actors.some(a=>!c.roster.has(a.id)))this.state.winner='cancel';
      this.sim.step(dt);
      if(flush||this.state.winner)c.send('huntState',{seed:this.seed,s:this.state});
    }
    if(flush)this.sendT=.05;
    this.setPose(dt);
    this.machines();
    if(this.state.winner){
      g.score=this.self.points;
      g.endOnline(this.state.winner===(this.beast?'monsters':'people'));
      return;
    }
    g.fire.update(dt);
    g.objectives.update(dt,false);
    g.pulses.update(g.time);
    g.audio.update(g.fx.danger,0.7);
    g._commonFx(dt);
  }

  floor(a){
    return floorAt(this.g.world,a);
  }

  setPose(dt){
    this.morph.update();
    const g=this.g,p=g.player,me=this.self;
    const blend=this.net.isHost||gap(p,me)>2?1:1-Math.exp(-22*dt);
    p.x+=(me.x-p.x)*blend;
    p.z+=(me.z-p.z)*blend;
    p.y=this.floor(p);
    this.supplies.update(this.state.loot,p);
    p.speed=me.speed;
    const h=this.beast?[2.08,.82,1.93][me.form]:1.62;
    p.eyeCur+=(this.morph.eye(me,h)-p.eyeCur)*(1-Math.exp(-10*dt));
    const old=this.walk;
    this.walk+=dt*me.speed*.55;
    p.bobY=.027*Math.sin(this.walk*6.28)*Math.min(1,me.speed);
    if(Math.floor(old)!==Math.floor(this.walk))g.audio.footstep(this.beast?.78:.52,null,g.world.footing?.at(p.x,p.z));
    let danger=0;
    for(const a of this.state.actors){
      const last=this.last.get(a.id),y=this.floor(a);
      if(last){
        const changed=a.monster && a.form!==last.form;
        if(changed)this.morph.change(a,last.form,y,a===me?this.hands:null,this.rigs.get(a.id)?.rig);
        if(a===me&&a.item&&!last.item)g.audio.glowPick();
        if(a.cast!==last.cast||changed){
          g.pulses.emit(a.x,y+1,a.z,g.time,{radius:a.monster?22:14,strength:1.55,decay:.64,
            color:a.monster?[1,.19,.09]:[.6,.88,1],kind:a.monster?'monster':'player'});
          if(!changed){
            if(a.monster){
              if(a.form===2)g.audio.howlerHowl(a.x,y+1,a.z,.8);
              else if(a.form===1)g.audio.howlerBark(a.x,y+1,a.z);
              else g.audio.howlerInhale(a.x,y+1,a.z);
            }else if(a.used==='flash')g.audio.glowCrack(a.x,y+1,a.z,a===me);
            else if(a===me){
              if(a.used==='stim')g.audio.breathHeavy();
              else g.audio.sonarSweep(.75,true);
            }
          }
        }
        if(a.strike!==last.strike)g.audio.howlerBark(a.x,y+1,a.z);
        if(a===me&&(a.hp<last.hp||a.stun>last.stun)){
          g.fx.trauma=.79;g.fx.red=.66;g.fx.glitch=.43;g.audio.sting(.64);
        }
      }
      this.last.set(a.id,{cast:a.cast,form:a.form,item:a.item,hp:a.hp,strike:a.strike,stun:a.stun});
      if(a===me)continue;
      const r=g.remotes.get(a.id);
      if(!r)continue;
      const d=gap(a,p),ally=a.monster===this.beast;
      const step=(this.walkById||=new Map()).get(a.id)||0;
      const next=step+dt*a.speed*.54;
      if(d<26&&Math.floor(next)>Math.floor(step))
        g.audio.mateStep(a.x,y+.1,a.z,a.monster?.86:a.speed>3?.55:.18);
      this.walkById.set(a.id,next);
      if(!ally&&!a.out)danger=Math.max(danger,1-d/17);
      g.audio.voiceSet(a.id,a.x,y+1.5,a.z,ally&&!a.out?1:0);
      if(a.monster) {
        let m=this.rigs.get(a.id);
        if(d>30&&!a.marked){
          if(m){m.dispose();this.rigs.delete(a.id);}
          continue;
        }
        if(m?.type!==FORMS[a.form]){
          m?.dispose();
          m=createMonster(FORMS[a.form],g,a.id);
          this.rigs.set(a.id,m);
        }
        Object.assign(m,{x:a.x,y,z:a.z,yaw:a.yaw+Math.PI,speedCur:a.speed,state:'hunt'});
        m.phase+=dt*(2+3.6*a.speed);
        m.animate(dt,g.time);m.syncRig();
        if(this.morph.pose(a,m.rig))continue;
        if(!m.lampGhost)m.lampGhost=g.ghosts.spawn(m.rig,g.time,{sticky:true,full:.67,color:m.ghostColor,strength:1.15,jitter:.16});
        else g.ghosts.refresh(m.lampGhost,m.rig);
      } else {
        r.push([a.x,y,a.z,a.yaw,a.pitch,a.speed,0]);
        r.update(dt);
        r.rig.root.visible=!a.out;
        r.mat.uniforms.uNear.value=Math.max(.4,1-d/24);
      }
    }
    g.fx.danger=danger;
    g.fx.fade=me.out?.22:1;
    g._updateEars();
  }

  machines(){
    const g=this.g;
    this.state.gens.forEach((v,i)=>{
      const gen=g.objectives.gens[i];
      if(v.on===gen.running)return;
      gen.running=v.on;
      gen.phase=v.on?'running':'dead';
      gen.flick=1;
      if(v.on)g.audio.genStart(gen.x,gen.y,gen.z);
      else {gen.hum?.sputter();g.audio.impact(gen.x,gen.y,gen.z,false);}
      g.pulses.emit(gen.x,gen.y+.9,gen.z,g.time,{radius:26,strength:1.4,decay:.67,color:[1,.62,.22],kind:'step'});
    });
    g.objectives.count=this.state.gens.filter(v=>v.on).length;
  }

  hud(){
    const s=this.state,a=this.self,p=this.g.player,m=this.beast;
    const set=(sel,v)=>{const el=this.root.querySelector(sel);if(el.textContent!==v)el.textContent=v;};
    set('header b',t('huntPower')+'  '+this.g.objectives.count+'/'+s.goal);
    set('time',clock(s.left));
    set('header span',t('huntLives')+'  '+s.lives);
    set('strong',m?t('huntForm'+a.form):t('huntHuman')+'  '+(a.hp===2?'◆ ◆':'◆ ◇'));
    const touch=this.g.input.touch;
    this.powers.update(a);
    const loot=s.loot[a.near];
    const gen=s.gens[a.at];
    const act=gen&&gen.on===m;
    const lock=act?Math.max(gen.lock,m?a.jam:0):0;
    set('footer div',a.out?t('huntReturn')+cd(a.out):a.stun?t('huntStun')+cd(a.stun):
      a.morph?t('huntMorphing')+' · '+t('huntForm'+a.form):
      loot?(touch?'':'[E] ')+t('huntTake')+' · '+t('hunt_'+loot.kind):act?
      lock?t('huntLock')+cd(lock):(touch?'':'[E] ')+t(m?'huntBreak':'huntFix'):
      s.hold?t('huntHold')+cd(s.need-s.hold):!m&&a.rush?t('huntOverdrive')+cd(a.rush):a.marked?t('huntSeen')+cd(a.marked):a.slow?t('huntSlow')+cd(a.slow):
      a.guard?t('huntGuard')+cd(a.guard):t(m?'huntDeny':'huntGoal'));
    const bar=this.root.querySelector('progress');
    bar.value=a.morph?1-a.morph/HUNT.morph:a.work||s.hold/s.need;
    bar.hidden=!bar.value;
    const marks=s.gens.map((g,i)=>[g,'G'+(i+1),g.on?'on':'']);
    for(const b of s.actors)if(b!==a&&!b.out&&(b.monster===m||b.marked))
      marks.push([b,b.monster===m?'◆':'✛',b.monster===m?'ally':'foe']);
    if(!m&&!a.item){
      const near=s.loot.filter(q=>!q.cd&&gap(q,p)<38).sort((a,b)=>gap(a,p)-gap(b,p));
      for(const q of near.slice(0,2))marks.push([q,'✚','cache '+q.kind]);
    }
    const nav=this.root.querySelector('nav');
    while(nav.children.length>marks.length)nav.lastChild.remove();
    const rows=[];
    for(const [i,[q,label,cls]] of marks.entries()){
      const delta=wrap(Math.atan2(p.x-q.x,p.z-q.z)-p.yaw);
      const left=Math.round(innerWidth*(.5-.43*Math.tanh(delta)));
      let row=0;
      while(rows.some(([x,j])=>Math.abs(x-left)<83&&row===j))row++;
      rows.push([left,row]);
      const el=nav.children[i]||nav.appendChild(document.createElement('i'));
      el.style.transform='translate('+left+'px,'+row*20+'px)';
      el.className=cls;
      el.textContent=(delta>1?'‹ ':'')+label+' '+Math.round(gap(p,q))+t('huntMeter')+(delta< -1?' ›':'');
    }
  }

  results(lost){
    const s=this.state;
    $('overKicker').textContent='PVP  /  '+t('huntForest');
    if(!lost){
      $('overTitle').textContent=t(s.winner==='cancel'?'huntCancel':s.winner==='people'?'huntPeopleWin':'huntBeastWin');
      $('overSub').textContent=t('huntPower')+' '+this.g.objectives.count+'/'+s.goal+'   ·   '+t('huntLives')+' '+s.lives;
    }
    $('overStats').replaceChildren();
    $('over').classList.add('hunt-result');
    $('overTable').replaceChildren();
    const table=$('overTeam');
    table.replaceChildren();
    for(const a of s.actors){
      const row=document.createElement('div');
      row.className='row';
      const r=this.net.roster.get(a.id);
      const label=this.g.roomRules.hideNames?'#'+((r?.slot??0)+1):r?.name||'—';
      for(const [cls,text] of [['dot',''],['n',label],['st',t(a.monster?'huntForm'+a.form:'huntHuman')],['s',a.points]]){
        const field=document.createElement('span');
        field.className=cls;
        field.textContent=text;
        if(cls==='dot')field.style.setProperty('--c',a.monster?'var(--red)':'var(--bone)');
        row.append(field);
      }
      table.append(row);
    }
  }

  dispose(){
    this.root.remove();
    this.morph.dispose();
    this.supplies.dispose();
    this.hands?.dispose();
    document.body.classList.remove('empty-hands');
    document.body.classList.remove('hunting','beast');
    for(const m of this.rigs.values())m.dispose();
    for(const g of this.g.objectives.gens)if(g.hum){g.hum.stop();g.hum=null;}
    $('tItem').textContent=t('touchItem');
    $('tAlt').textContent=t('touchAlt');
    $('tPing').querySelector('span').textContent=t('touchPing');
  }
}
