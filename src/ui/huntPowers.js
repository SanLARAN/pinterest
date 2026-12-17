import { t } from '../core/i18n.js';
import { HUNT } from '../game/hunt.js';

const forms=['sense','lunge','howl'];
const text=(el,value)=>{if(el.textContent!==value)el.textContent=value;};
export function fraction(left,duration) {
  return Math.max(0,Math.min(1,1-left/duration));
}

// A white foreground fills from the foot of the same translucent PNG.
// Never keep a second cooldown clock in the client.
export class HuntPowers {
  constructor(node,beast,touch){
    this.touch=touch;
    this.slots=Array.from({length:beast?3:1},()=>{
      const el=document.createElement('section');
      el.innerHTML='<div class="sigil"><img alt=""><img alt=""><output></output></div><div class="sigil-name"><kbd></kbd><b></b><small></small></div>';
      node.append(el);
      return {el,images:el.querySelectorAll('img'),time:el.querySelector('output'),key:el.querySelector('kbd'),name:el.querySelector('b'),extra:el.querySelector('small')};
    });
  }

  paint(i,id,left,duration,key,name,extra=''){
    const view=this.slots[i];
    if(view.id!==id){
      view.id=id;
      for(const img of view.images)img.src='./hunt/'+id+'.png';
    }
    const progress=fraction(left,duration);
    view.el.style.setProperty('--empty',((1-progress)*100).toFixed(2)+'%');
    view.el.classList.toggle('cooling',left>0);
    text(view.time,left>0?String(Math.ceil(left)):'');
    text(view.key,this.touch?'':key);
    text(view.name,name);
    text(view.extra,extra);
  }

  update(a){
    const button=document.querySelector('#tPing span');
    if(a.monster){
      const next=(a.form+1)%forms.length;
      this.paint(0,'claw',a.bite,HUNT.bite,t('huntL'),t('huntBite'));
      this.paint(1,forms[a.form],a.skill,HUNT.skills[a.form],'SPACE',t('huntSkill'+a.form));
      this.paint(2,'morph',a.shift,HUNT.shift,t('huntR'),t('huntShift'),t('huntNext')+' · '+t('huntForm'+next));
      if(this.touch)text(button,t('huntSkill'+a.form).split(' · ')[0]);
    }else{
      this.paint(0,a.item||'cache',0,1,a.item?'SPACE':'E',a.item?t('hunt_'+a.item):t('huntFindCase'),a.item?t('huntHelp_'+a.item):'');
      this.slots[0].el.classList.toggle('muted',!a.item);
      if(this.touch){
        text(button,a.item?t('hunt_'+a.item):t('huntNoGear'));
        document.body.classList.toggle('empty-hands',!a.item);
      }
    }
  }
}
