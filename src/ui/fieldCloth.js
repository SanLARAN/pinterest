import * as T from 'three';
import { t,getLang } from '../core/i18n.js';
import { buildKitItem,cleanGroup } from './kitModels.js';
import { buildCloth,positions,backdrop } from './oilcloth.js';

// Metal reflects the strip of pale sky and the warm lantern at the edge of camp.
function canopy(){
  const data=new Uint8Array(256*128*4);
  for(let y=0;y<128;y++)for(let x=0;x<256;x++){
    const v=y/128,u=x/256;
    const window=v>.55&&v<.87&&u>.28&&u<.55;
    const amber=v>.42&&v<.62&&u>.72&&u<.87;
    const i=4*(256*y+x),k=10+80*v*v+17*Math.cos(u*27);
    data.set(window?[232,247,255,255]:amber?[251,167,84,255]:
      [Math.max(3,k*.84),Math.max(4,k*.9),Math.max(6,k),255],i);
  }
  const map=new T.DataTexture(data,256,128,T.RGBAFormat);
  map.mapping=T.EquirectangularReflectionMapping;
  map.needsUpdate=true;
  return map;
}

export class FieldCloth {
  constructor(inv){
    this.inv=inv;
    const el=inv.el;
    this.el=el;
    this.hit=new T.Raycaster();
    this.picks=[];
    this.items=[];
    this.active=false;
    const controls=document.createElement('div');
    controls.className='cloth-controls';
    controls.innerHTML='<header><b></b><small></small><button type="button" class="kit-list"></button><button type="button" class="kit-close"></button></header>'+
      '<footer><strong></strong><div></div></footer><div class="cloth-actions"><div class="cloth-note"></div><nav></nav><button type="button" class="cloth-back">×</button></div>';
    el.append(controls);
    this.ui=controls;
    this.actions=controls.querySelector('.cloth-actions');
    this.toggle=controls.querySelector('.kit-list');
    const unroll=el.querySelector('.kit-unroll');
    this.unroll=unroll;
    unroll.onclick=()=>this.show();
    this.toggle.onclick=()=>this.list();
    controls.querySelector('.kit-close').onclick=()=>inv.close();
    controls.querySelector('.cloth-back').onclick=()=>this.inspect(false);
    this.shortcuts=controls.querySelector('nav');
    this.shortcuts.addEventListener('click',e=>{
      const btn=e.target.closest('button');
      if(!btn)return;
      if(btn.hasAttribute('data-pocket')){
        inv.assignPocket(+btn.dataset.pocket);
        this.focus=inv.slots.indexOf(inv.sel);
        this.sync();
        this.caption();
      }else if(btn.dataset.action==='drop'){
        inv.dropKind(inv.sel);
        this.inspect(false);
      }else if(btn.dataset.action==='take')inv.equipKind(inv.sel);
    });
    controls.addEventListener('pointermove',e=>this.point(e));
    controls.addEventListener('pointerdown',e=>{
      if(!this.active||!inv.uiReady||e.target.closest('header,.cloth-actions'))return;
      const i=this.pick(e);
      if(this.inspecting&&i!==this.focus){this.inspect(false);return;}
      if(i<0){this.select(-1);return;}
      this.select(i);
      if(e.button===2){this.inspect(true);return;}
      if(e.button!==0)return;
      this.press={x:e.clientX,y:e.clientY,id:e.pointerId,i,drag:false};
      controls.setPointerCapture(e.pointerId);
    });
    controls.addEventListener('pointerup',e=>{
      const p=this.press;
      if(!p||e.pointerId!==p.id)return;
      this.press=null;
      if(p.drag||!this.active)return;
      if(e.pointerType==='touch'||this.inspecting)this.inspect(true);
      else inv.equipKind(inv.slots[p.i]);
    });
    controls.addEventListener('pointercancel',()=>{this.press=null;});
    el.addEventListener('keydown',e=>this.keys(e),true);
  }

  init(){
    this.scene=new T.Scene();
    this.scene.background=new T.Color(0x040608);
    this.scene.environment=canopy();
    this.scene.environmentIntensity=.74;
    this.camera=new T.OrthographicCamera(-1,1,1,-1,.1,15);
    this.camera.position.set(0,-1.47,5.8);
    this.camera.lookAt(0,0,0);
    this.roll=new T.Group();
    this.cloth=new T.Group();
    this.scene.add(this.roll);
    this.roll.add(this.cloth);
    backdrop(this.scene);
    const sky=new T.HemisphereLight(0xe4f0ff,0xd18d59,1.08);
    const key=new T.DirectionalLight(0xffe6c6,2.52);
    key.position.set(-2.8,3.8,4.35);
    key.castShadow=true;
    key.shadow.mapSize.set(1536,1536);
    Object.assign(key.shadow.camera,{left:-1.85,right:1.85,top:1.72,bottom:-1.72,near:.1,far:12});
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.normalBias=.001;
    key.shadow.radius=3;
    key.shadow.bias=-.00015;
    const rim=new T.DirectionalLight(0xadd7ff,1.24);
    rim.position.set(4,-1,1);
    const fire=new T.PointLight(0xffa54a,.61,3,2);
    fire.position.set(-1.28,-.48,.69);
    this.scene.add(sky,key,rim,fire);
  }

  show(){
    if(!this.scene)this.init();
    this.active=true;
    this.focus=-1;
    this.press=null;
    this.inspecting=false;
    this.el.classList.add('cloth');
    this.ui.tabIndex=0;
    this.ui.querySelector('footer strong').setAttribute('aria-live','polite');
    this.ui.focus({preventScroll:true});
    this.sync();
    this.caption();
  }

  hide(){
    this.active=false;
    this.press=null;
    this.el.classList.remove('cloth','inspecting','on-gear');
  }

  list(){
    this.hide();
    this.inv.tab='all';
    this.inv.renderKey='';
    this.inv.render();
    (this.inv.grid.querySelector('button')||this.unroll).focus();
  }

  sync(){
    const b=this.inv;
    if(this.lang!==getLang()){
      this.lang=getLang();
      cleanGroup(this.cloth);
      this.lids=buildCloth(this.cloth,b);
      this.toggle.textContent=t('kitList');
      this.unroll.textContent=t('kitCanvas');
      this.ui.querySelector('header b').textContent=t('bagTitle');
      this.ui.querySelector('.kit-close').textContent=t('bagClose');
      this.ui.querySelector('.cloth-back').setAttribute('aria-label',t('ctlBack'));
    }
    const key=[b.epoch,b.pending.size,b.slots.map(k=>k+':'+(k?b.count(k):0)),b.g.player.hasFlare,this.lang].join('|');
    if(key===this.key)return;
    this.key=key;
    this.picks=[];
    for(const item of this.items)if(item){
      this.roll.remove(item);
      cleanGroup(item);
    }
    this.items=b.slots.map((kind,i)=>{
      this.lids[i].visible=!kind;
      if(!kind)return null;
      const item=buildKitItem(kind,b);
      item.userData.turn=0;
      item.userData.tilt=0;
      item.userData.lift=0;
      this.roll.add(item);
      item.traverse(o=>{
        if(!o.isMesh)return;
        o.userData.index=i;
        o.userData.emission=o.material.emissive.clone();
        this.picks.push(o);
      });
      return item;
    });
    if(!this.items[this.focus]){this.focus=-1;this.inspecting=false;this.el.classList.remove('inspecting','on-gear');}
    this.caption();
  }

  pick(e){
    this.hit.setFromCamera({x:e.clientX/innerWidth*2-1,y:1-e.clientY/innerHeight*2},this.camera);
    const hit=this.hit.intersectObjects(this.picks,false)[0];
    if(hit)return hit.object.userData.index;
    // Keep fine hardware and narrow tools reachable on a phone. Nearby empty
    // canvas stays inert and never equips the wrong pocket.
    let nearest=-1, d=this.inv.g.input.touch?37:16;
    for(const [i,o] of this.items.entries())if(o){
      const p=o.getWorldPosition(new T.Vector3()).project(this.camera);
      const size=Math.hypot((p.x+1)*innerWidth/2-e.clientX,(1-p.y)*innerHeight/2-e.clientY);
      if(size<d){nearest=i;d=size;}
    }
    return nearest;
  }

  point(e){
    if(!this.active||!this.inv.uiReady)return;
    const p=this.press;
    if(p&&e.pointerId===p.id){
      const item=this.items[p.i];
      if(!item)return;
      const dx=e.clientX-p.x,dy=e.clientY-p.y;
      if(Math.hypot(dx,dy)>6)p.drag=true;
      if(p.drag){
        item.userData.turn+=.012*dx;
        item.userData.tilt=T.MathUtils.clamp(item.userData.tilt-.011*dy,-.85,.85);
        p.x=e.clientX;p.y=e.clientY;
      }
    }else if(!this.inspecting&&e.pointerType!=='touch')this.select(this.pick(e));
  }

  select(i){
    if(this.focus===i)return;
    this.focus=i;
    this.el.classList.toggle('on-gear',i>=0);
    if(i>=0){
      this.inv.sel=this.inv.slots[i];
      this.inv.render();
      this.inv.g.audio.uiClick?.();
    }
    this.caption();
  }

  caption(){
    const b=this.inv,k=b.slots[this.focus];
    this.ui.querySelector('header small').textContent=b.slots.filter(Boolean).length+' / 4';
    this.ui.querySelector('footer strong').textContent=k?b.nameEl.textContent+'  × '+b.count(k):t(b.slots.some(Boolean)?b.g.input.touch?'kitTouch':'kitHover':'bagEmpty');
    this.ui.querySelector('footer div').textContent=t(b.g.input.touch?'kitTurn':'kitHelp');
    if(!this.inspecting||!k)return;
    this.actions.classList.toggle('west',this.focus===1||this.focus===2);
    this.actions.querySelector('.cloth-note').replaceChildren(...[b.nameEl,b.descEl,b.chipsEl].map(n=>n.cloneNode(true)));
    const button=(id,label)=>{
      const el=document.createElement('button');
      el.dataset.action=id;el.type='button';el.textContent=label;
      el.disabled=!!b.pending.size;
      return el;
    };
    const pockets=b.bindRow.cloneNode(true);
    pockets.className='slot-bind';
    const title=document.createElement('small');title.textContent=t('kitSlots');
    this.shortcuts.replaceChildren(button('take',b.equipBtn.textContent),button('drop',t('bagDrop')),title,pockets);
  }

  inspect(on){
    this.inspecting=on&&!!this.items[this.focus];
    this.el.classList.toggle('inspecting',this.inspecting);
    this.caption();
    if(!this.inspecting)this.ui.focus({preventScroll:true});
  }

  keys(e){
    if(!this.active||!this.inv.opened||!this.inv.uiReady)return;
    const b=this.inv,k=e.code;
    if(e.target.closest('button')&&['Space','Enter'].includes(k))return;
    if(k==='Tab'){
      const set=[this.ui,...this.ui.querySelectorAll('button:not(:disabled)')].filter(o=>o.offsetParent);
      set[(set.indexOf(document.activeElement)+(e.shiftKey?-1:1)+set.length)%set.length]?.focus();
    }else if(k==='Escape'){
      if(this.inspecting)this.inspect(false);else b.close();
    }else if(k.startsWith('Arrow')){
      this.inspect(false);
      const f=['ArrowRight','ArrowDown'].includes(k)?1:-1;
      const i=this.focus<0?(f===1?-1:0):this.focus;
      for(let j=1;j<=4;j++){const v=(i+j*f+8)%4;if(this.items[v]){this.select(v);break;}}
    }else if(k==='Space'||k==='ContextMenu')this.inspect(!this.inspecting);
    else if(/^(Enter|KeyE|Delete|Backspace|Digit[1-4])$/.test(k)){
      if(this.focus>=0){
        if(k==='Enter'||k==='KeyE')b.equipKind(b.sel);
        else if(k.startsWith('Digit')){
          b.assignPocket(+k.slice(-1)-1);
          this.focus=b.slots.indexOf(b.sel);
          this.sync();
        }else b.dropKind(b.sel);
      }
    }else return;
    e.preventDefault();e.stopPropagation();
  }

  draw(renderer,dt){
    this.sync();
    const aspect=innerWidth/innerHeight, portrait=aspect<.92;
    const camera=this.camera;
    const factor=portrait?Math.min(1.7,.96/aspect):1;
    const size=Math.max(1.20,1.395/aspect);
    camera.top=size;camera.bottom=-size;
    camera.left=-size*aspect;camera.right=size*aspect;
    camera.updateProjectionMatrix();
    const open=1-(1-this.inv.progress)**3;
    this.roll.rotation.set(-.42*(1-open),.05*(1-open),-.012);
    this.roll.position.y=-1.42*(1-open);
    this.roll.scale.setScalar(.78+.22*open);
    this.cloth.scale.y=factor;
    const k=1-Math.exp(-14*dt);
    for(const [i,item] of this.items.entries())if(item){
      const a=item.userData, hot=i===this.focus;
      a.lift+=((hot?1:0)-a.lift)*k;
      if(!hot){a.tilt*=1-k;a.turn*=1-k;}
      const [x,y]=positions[i];
      const diag=['torch','glow','crowbar','syringe'].includes(a.kind);
      const angle=(diag?(portrait?-.34:-1.05):.12)*(i%2?1:-1);
      const scale=(a.kind==='crowbar'?.81:1)*(1+(this.inspecting?.4:.13)*a.lift)*(portrait?1.17:1);
      item.position.set(x,y*factor,.022+.107*a.lift+Math.abs(a.tilt)*.24);
      item.scale.setScalar(scale);
      item.rotation.set(.16*a.lift+a.tilt,.09*a.lift,angle+a.turn,'ZXY');
      item.traverse(o=>{
        if(o.isMesh)o.material.emissive.copy(o.userData.emission).addScalar(.055*a.lift);
      });
    }
    const shadow=renderer.shadowMap,prev=[renderer.outputColorSpace,renderer.toneMapping,renderer.autoClear,shadow.enabled,shadow.type,shadow.autoUpdate];
    try{
      renderer.outputColorSpace=T.SRGBColorSpace;
      renderer.toneMapping=T.ACESFilmicToneMapping;
      renderer.autoClear=true;
      shadow.enabled=true;shadow.type=T.PCFShadowMap;shadow.autoUpdate=true;
      renderer.setRenderTarget(null);
      renderer.render(this.scene,camera);
    }finally{
      [renderer.outputColorSpace,renderer.toneMapping,renderer.autoClear,shadow.enabled,shadow.type,shadow.autoUpdate]=prev;
    }
  }
}
