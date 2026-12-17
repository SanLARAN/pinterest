import * as THREE from 'three';
import { MeshBuilder, KIND } from '../world/builder.js';
import { createWorldMaterial } from '../render/sonar.js';
import { LOOT } from './hunt.js';

export function floorAt(w,{x,z}){
  return Math.max(w.terrain.height(x,z), w.walkHeight?.(x,z) ?? -Infinity,
    w.water?.depth?.(x,z)>0 ? w.water.level : -Infinity);
}

// A field case with two metal latches and a recessed lid. Only the object
// sitting inside it and its luminous chevrons disappear after a pickup.
export function supplyMesh(kind){
  const b=new MeshBuilder(480);
  const {ROCK,METAL,BONE,EYE,WOOD,FILAMENT}=KIND;
  const box=(x,y,z,w,h,d,m=METAL,rot=0)=>{
    b.place(x,y,z,0,0,rot);
    b.box(w,h,d,m);
  };
  if(kind==='case'){
    box(0,.15,0,.68,.38,.43,WOOD);
    box(0,.34,0,.69,.038,.44,ROCK);
    box(0,.435,-.23,.68,.195,.04,METAL);
    for(const s of [-1,1]){
      box(.238*s,.173,0,.054,.4,.45,METAL);
      box(.238*s,.265,.227,.072,.135,.026,ROCK);
      box(.238*s,.305,.247,.046,.039,.023,BONE);
      box(.313*s,.37,0,.066,.059,.438,METAL);
      box(.092*s,.206,.244,.022,.027,.059);
    }
    box(0,.206,.276,.206,.026,.018,ROCK);
  }else{
    for(const s of [-1,1]){
      box(0,.16,.221*s,.092,.03,.01,FILAMENT);
      box(0,.16,.221*s,.03,.092,.01,FILAMENT);
      box(.237*s,.444,-.205,.072,.022,.018,EYE);
      box(.301*s,.406,0,.034,.014,.338,FILAMENT);
    }
    if(kind==='flash'){
      for(const [y,r,h,k] of [[.35,.094,.04,ROCK],[.39,.082,.132,FILAMENT],[.522,.1,.047,METAL],[.569,.044,.031,EYE]]){
        b.place(0,y,0);b.cylinder(14,r,r,h,k);
      }
      for(const x of [-.061,.061])box(x,.455,.056,.013,.141,.02);
    }else if(kind==='stim'){
      for(const x of [-.106,0,.106]){
        b.place(x,.35,0);b.cylinder(9,.04,.04,.146,BONE);
        b.place(x,.461,0);b.cylinder(9,.041,.041,.027,EYE);
        box(x,.504,0,.017,.066,.017);
        box(x,.539,0,.069,.018,.046,ROCK);
      }
    }else{
      box(0,.444,0,.295,.168,.117,ROCK);
      box(-.033,.452,.061,.17,.085,.014,FILAMENT);
      for(const x of [.082,.119])box(x,.428,.069,.023,.023,.021,BONE);
      box(.095,.599,-.025,.015,.166,.015);
      box(.095,.684,-.025,.022,.027,.022,EYE);
    }
  }
  return b.toGeometry();
}

export class Supplies {
  constructor(game,loot){
    this.mat=createWorldMaterial();
    this.mat.uniforms.uSelfLit={value:.38};
    this.mat.defines={SELF_LIT:1};
    this.shapes=new Map(['case',...LOOT].map(k=>[k,supplyMesh(k)]));
    this.cases=loot.map((q,i)=>{
      const base=new THREE.Mesh(this.shapes.get('case'),this.mat);
      const item=new THREE.Mesh(this.shapes.get(q.kind),this.mat);
      base.position.set(q.x,floorAt(game.world,q),q.z);
      base.rotation.y=Math.atan2(game.world.spawn.x-q.x,game.world.spawn.z-q.z)+.06*Math.sin(i);
      game.scene.add(base);
      base.add(item);
      return {base,item};
    });
  }

  update(loot,p){
    this.cases.forEach(({base,item},i)=>{
      const q=loot[i];
      base.visible=Math.hypot(q.x-p.x,q.z-p.z)<48;
      item.visible=!q.cd;
    });
  }

  dispose(){
    for(const c of this.cases)c.base.removeFromParent();
    for(const geo of this.shapes.values())geo.dispose();
    this.mat.dispose();
  }
}
