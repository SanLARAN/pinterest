// One physical map per run, printed from the seeded ORIGINAL hiding places. Not a GPS/minimap.
import * as THREE from 'three';
import { SHEET, printSheet } from './forestChart.js';
import {t} from '../core/i18n.js';
import {settings} from '../core/storage.js';
import {damp,clamp} from '../core/rng.js';
import {shared,PULSE_GLSL} from '../render/sonar.js';
export const MAP_WIDTH=.43,MAP_HEIGHT=.49;
export { mapProjection } from './forestChart.js';
export function initialPartLocations(parts){return parts.map(p=>({key:p.key,site:p.site,x:p.home?.x??p.x,z:p.home?.z??p.z}));}
const vertex='varying vec2 uv0;varying vec3 worldPos;void main(){uv0=uv;vec4 p=modelMatrix*vec4(position,1.);worldPos=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}';
export class PartMap {
 constructor(game){
  this.g=game;const Y=game.world.yard;this.source={x:Y.x+14.75,y:game.world.terrain.height(Y.x+14.75,Y.z+1.45)+.872,z:Y.z+1.45,taken:false};
  this.canvas=document.createElement('canvas');this.canvas.width=SHEET.w*2;this.canvas.height=SHEET.h*2;this.texture=new THREE.CanvasTexture(this.canvas);this.texture.minFilter=THREE.LinearMipmapLinearFilter;
  this.worldMat=new THREE.ShaderMaterial({uniforms:{...shared,map:{value:this.texture}},vertexShader:vertex,fragmentShader:`${PULSE_GLSL} uniform sampler2D map;varying vec2 uv0;varying vec3 worldPos;void main(){vec3 N=vec3(0.,1.,0.);float ring;vec3 echo=sonarLight(worldPos,N,ring);vec3 real=lampLight(worldPos,N)*1.3+glowLight(worldPos,N)+flareLight(worldPos,N)+vec3(uDawn*.85);float lit=clamp(max(real.r,max(real.g,real.b)),0.,1.);gl_FragColor=vec4(texture2D(map,uv0).rgb*(real+echo*.13),1.-lit*.95);}`,side:THREE.DoubleSide});
  this.worldMesh=new THREE.Mesh(new THREE.PlaneGeometry(.43,.51),this.worldMat);this.worldMesh.rotation.x=-Math.PI/2;this.worldMesh.position.set(this.source.x,this.source.y,this.source.z);game.scene.add(this.worldMesh);
  this.viewRoot=new THREE.Group();this.viewRoot.visible=false;game.scene.add(this.viewRoot);
  const mat=new THREE.ShaderMaterial({uniforms:{map:{value:this.texture}},vertexShader:vertex,fragmentShader:'uniform sampler2D map;varying vec2 uv0;void main(){vec3 c=texture2D(map,uv0).rgb;gl_FragColor=vec4(pow(c,vec3(1.95))*.98,0.);}',side:THREE.DoubleSide});
  this.paper=new THREE.Mesh(new THREE.PlaneGeometry(MAP_WIDTH,MAP_HEIGHT,2,2),mat);this.paper.frustumCulled=false;this.paper.renderOrder=9;this.viewRoot.add(this.paper);
  this.a11y=document.createElement('output');this.a11y.id='partMapData';this.a11y.className='sr-only';this.a11y.hidden=true;document.getElementById('hud').append(this.a11y);this.reset();
 }
 reset(){this.resetZoom();this.has=false;this.owner=null;this.sequence=0;this.want=false;this.amount=0;this.source.taken=false;this.worldMesh.visible=true;this.viewRoot.visible=false;this.locations=initialPartLocations(this.g.escape.parts);this.lang=t('partMapTitle');this.draw();}
 fold(now=false){this.want=false;this.resetZoom();if(now){this.amount=0;this.viewRoot.visible=false;}}
 get active(){return this.want||this.amount>.01;}
 toggle(){if(!this.has)return;this.want=!this.want;this.g.input.peekHeld=false;this.g.input.peekTouchUntil=0;if(this.g.audio.ready)this.g.audio.paper();}
 claimed(pid){this.source.taken=true;this.worldMesh.visible=false;this.owner=pid;}
 consider(fn){if(!this.source.taken)fn(this.source,this.source.x,this.source.z,1.8,'partMap');}
 interact(pressed,T){const ok=this.g.inventory.canReceive('map');this.g.hud.setUse(ok?T('usePartMap'):t('bagFull'),0,ok);if(pressed&&ok)this.g.inventory.claim('map',0,0);}
 dropFor(pid){if(!this.g.auth||this.owner!==pid)return;const p=this.g.playerById(pid);if(p)this.g.inventory.hostDrop(pid,`map-left-${++this.sequence}`,{kind:'map',n:1},!p.alive,true);}
 resetZoom() {
   this.scale=1;
   this.panX=this.panY=0;
 }
 zoom(delta) {
   if(!this.want) return;
   this.scale=clamp(this.scale*delta,1,2.8);
   if(this.scale<=1.01) this.resetZoom();
 }
 inspect(look) {
   if(!this.want || this.scale===1 || !look) return false;
   const gain=.64/this.scale/Math.max(.05,settings.mouseSens);
   const max=.53*(1-1/this.scale);
   this.panX=clamp(this.panX+gain*look.dx,-max,max);
   this.panY=clamp(this.panY-gain*look.dy*(settings.invertY?-1:1),-max,max);
   return true;
 }
 update(dt){if(!this.has||!this.g.player.alive||this.g.inputMuted||this.g.inventory.active||this.g.inventory.equipped!=='map'||this.g.player.carrying||this.g.escape.held||this.g.cabinets.busy)this.want=false;this.amount=damp(this.amount,this.want?1:0,10,dt);this.a11y.hidden=!(this.has&&this.amount>.01);if(!this.has)this.amount=0;if(!this.want)this.resetZoom();
  const title=t('partMapTitle');
  if(this.lang!==title || this.touch!==!!this.g.input.touch){this.lang=title;this.draw();}}
 distance(camera){const tan=Math.tan(camera.fov*Math.PI/360);return Math.max(.22,MAP_WIDTH/(2*tan*camera.aspect*.94),MAP_HEIGHT/(2*tan*.91));}
 place(camera,show){this.viewRoot.visible=!!show&&this.amount>.01;if(!this.viewRoot.visible)return;this.viewRoot.position.copy(camera.position);this.viewRoot.quaternion.copy(camera.quaternion);this.paper.position.set(this.panX*MAP_WIDTH,this.panY*MAP_HEIGHT-.002-(1-this.amount)*.6,-this.distance(camera)/this.scale);this.paper.rotation.set((1-this.amount)*-.5,0,.006);}
 draw(){
  this.touch=!!this.g.input?.touch;
  this.underlay=printSheet(this.canvas,this.g.world,this.locations,this.underlay,this.touch);
  this.texture.needsUpdate=true;
  const names=t('carParts');
  this.a11y.textContent=t('partMapLegend')+'. '+this.locations.map(loc=>`${names[loc.key]}: ${t('placeAt')[loc.site]||loc.site}; ${Math.round(loc.x)}, ${Math.round(loc.z)}`).join('. ');
 }
}
