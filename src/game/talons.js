import * as T from 'three';
import { MeshBuilder,KIND } from '../world/builder.js';
import { createWorldMaterial } from '../render/sonar.js';
import { smoothstep } from '../core/rng.js';

// In first person the heel of the palm is the pivot. Fingers pull in after the
// wrist accelerates, then unfurl during the recovery. Shapes follow the three rigs.
export class Talons {
  constructor(game,morph=null){
    this.morph=morph;
    this.root=new T.Group();
    game.scene.add(this.root);
    this.mat=createWorldMaterial();
    this.mat.uniforms.uSelfLit={value:.21};
    this.mat.defines={SELF_LIT:1};
    this.hands=[];
  }
  clear(){
    this.root.traverse(m=>m.geometry?.dispose());
    this.root.clear();
    this.hands=[];
  }
  dispose(){
    this.clear();
    this.root.removeFromParent();
    this.mat.dispose();
  }
  mesh(parent,fn){
    const b=new MeshBuilder(240);
    fn(b);
    const m=new T.Mesh(b.toGeometry(),this.mat);
    m.frustumCulled=false;
    m.renderOrder=5;
    parent.add(m);
    return m;
  }
  shape(form){
    this.clear();
    this.form=form;
    const skin=[KIND.BARK,KIND.ROCK,KIND.FLESH][form];
    const count=[4,3,5][form],nail=[KIND.BONE,KIND.METAL,KIND.EFFIGY][form];
    for(const s of [-1,1]){
      const wrist=this.mesh(this.root,b=>{
        b.limb([s*.152,-.15,.22],[.016*s,-.013,.018],.051,.032,skin,9);
        b.limb([.016*s,-.013,.018],[0,.041,-.044],.036,.054,skin,8);
        for(let i=0;i<3;i++){
          b.limb([.123*s,-.105+i*.009,.161],[s*(i-1)*.025,.066,-.044],.011,.005,skin,5);
          if(form!==1)b.limb([s*.067,-.052,.095+i*.02],[s*(.107+.012*i),.018,.092+i*.033],.014,.001,nail,6);
        }
      });
      const fingers=[];
      for(let j=0;j<count;j++){
        const d=(j-(count-1)*.5)/(count-1);
        const l=(1-.7*d*d)*[.125,.096,.105][form];
        const f=this.mesh(wrist,b=>{
          b.limb([0,0,0],[0,l*.72,-.028],.014,.011,skin,7);
          b.limb([0,l*.72,-.028],[-s*.011,l,-.066],.012,.01,skin,7);
          b.limb([-s*.011,l,-.066],[-s*.027,l-.008,-.104],.011,.007,nail,6);
          b.limb([-s*.027,l-.008,-.104],[-s*.038,l-.028,-.132],.007,.0008,nail,6);
        });
        f.position.set(d*s*.092,.048,-.047);
        f.rotation.z=-s*d*.49;
        fingers.push(f);
      }
      this.hands.push({s,wrist,fingers});
    }
  }
  place(camera,a,t,phase){
    if(a.form!==this.form)this.shape(a.form);
    this.root.position.copy(camera.position);
    this.root.quaternion.copy(camera.quaternion);
    const aspect=Math.min(1.87,camera.aspect);
    const scale=Math.tan(camera.fov*Math.PI/360);
    this.root.scale.setScalar(Math.min(1,aspect)*scale/.68);
    const strike=1.55-a.bite;
    const swing=smoothstep(.03,.24,strike)*(1-smoothstep(.26,.65,strike));
    const retreat=smoothstep(0,.27,a.stun);
    for(const {s,wrist,fingers} of this.hands){
      const k=s===1?swing:.12*swing;
      const pry=a.work?Math.sin(t*13+s):0;
      const x=.202*Math.max(1,aspect)-.32*k-.09*a.work;
      const bob=Math.sin(phase*Math.PI*2+s)*Math.min(.016,.004*a.speed);
      wrist.position.set(s*x,-.29+.14*k+.015*pry+bob-.23*retreat+.009*Math.sin(t*2+s),-.47-.19*k-.042*pry);
      wrist.rotation.set(-.31-k*.8+.17*pry,s*(-.28+.57*k),s*(.24+.52*k));
      for(let j=0;j<fingers.length;j++)fingers[j].rotation.x=-.04+.09*Math.sin(t*2.7+j*.68+s)-k*.57-pry*.18;
    }
    this.root.visible=!this.morph?.pose(a,this);
  }
}
