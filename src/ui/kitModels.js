// Tabletop replicas for the inventory only. All dimensions in the same model space.
// +Z is up off the fabric, +Y points to the far binding.
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';


export function surface(color,roughness=.64,metalness=.04,extra={}){
  return new T.MeshStandardMaterial({color,roughness,metalness,...extra});
}
export function attach(root,geo,mat,x=0,y=0,z=0){
  const m=new T.Mesh(geo,mat);
  m.position.set(x,y,z);
  m.castShadow=m.receiveShadow=true;
  root.add(m);
  return m;
}
export function box(g,m,x,y,z,w,h,d,r=.009) {
  return attach(g,new RoundedBoxGeometry(w,h,d,3,r),m,x,y,z);
}
export function drum(g,m,x,y,z,r,h,front=true,top=r,segments=40){
  const o=attach(g,new T.CylinderGeometry(top,r,h,segments,1),m,x,y,z);
  if(front)o.rotation.x=Math.PI/2;
  return o;
}
export function ring(g,m,x,y,z,r,w,sides=48) {
  return attach(g,new T.TorusGeometry(r,w,10,sides),m,x,y,z);
}
export function tube(g,m,points,r,n=48){
  const path=new T.CatmullRomCurve3(points.map(v=>new T.Vector3(...v)));
  return attach(g,new T.TubeGeometry(path,n,r,8),m);
}
export function printed(g,words,x,y,z,w,h,bg='#c8ba90',fg='#292726',size=54){
  const c=document.createElement('canvas');
  c.width=512;c.height=128;
  const ctx=c.getContext('2d');
  ctx.fillStyle=bg;ctx.fillRect(0,0,512,128);
  ctx.strokeStyle=fg;ctx.lineWidth=3;ctx.strokeRect(8,8,496,112);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=fg;
  ctx.font='bold '+size+'px monospace';
  ctx.fillText(words.toUpperCase(),256,67,470);
  const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;
  map.anisotropy=4;
  return attach(g,new T.PlaneGeometry(w,h),surface(0xffffff,.85,0,{map}),x,y,z);
}
export function cleanGroup(group) {
  const materials=new Set();
  group.traverse(o=>{if(o.isMesh){if(o.isInstancedMesh)o.dispose();o.geometry.dispose();materials.add(o.material);}});
  const maps=new Set();
  for(const mat of materials){
    for(const k of ['map','normalMap','bumpMap','roughnessMap','alphaMap'])if(mat[k])maps.add(mat[k]);
    mat.dispose();
  }
  for(const map of maps)map.dispose();
  group.clear();
}

function nut(root,mat,x,y,a){
  const shape=new T.Shape();
  for(let i=0;i<6;i++){
    const u=i*Math.PI/3;
    shape[i?'lineTo':'moveTo'](.099*Math.cos(u),.099*Math.sin(u));
  }
  shape.closePath();
  const hole=new T.Path();
  hole.absarc(0,0,.048,0,Math.PI*2,true);
  shape.holes.push(hole);
  const g=new T.Group();root.add(g);g.position.set(x,y,.012);g.rotation.z=a;
  attach(g,new T.ExtrudeGeometry(shape,{depth:.052,bevelSegments:5,bevelSize:.007,bevelThickness:.008,curveSegments:36}),mat);
  const thread=Array.from({length:101},(_,i)=>[Math.cos(i*.32)*.046,Math.sin(i*.32)*.046,.00055*i]);
  tube(g,mat,thread,.0031,170);
  for(let i=0;i<4;i++)box(g,mat,-.02+i*.012,.065,.061,.006,.014,.003,.001);
}

export function buildKitItem(kind,inv) {
  const g=new T.Group();
  const black=surface(0x171b1c,.6,.16),rubber=surface(0x101212,.86,0);
  const steel=surface(0xa6a6a0,.33,.84), gun=surface(0x535e5f,.38,.76);
  const brass=surface(0xc39653,.32,.78),bone=surface(0xdacdb1),red=surface(0xb22d17,.44,.28);
  const glass=surface(0x233d48,.13,.61,{emissive:0x09161b});
  const count=inv.count(kind);
  const label=(w,...p)=>printed(g,w,...p);
  const screw=(x,y,z,r=.008)=>{
    drum(g,steel,x,y,z,r,.004);
    box(g,black,x,y,z+.002,r*1.35,.002,.001,.0004).rotation.z=x*55;
  };
  if(kind==='stones'){
    const spots=count===1?[[0,0]]:count===2?[[-.095,.055],[.1,-.016]]:[[-.104,.094],[.123,.013],[-.086,-.111]];
    spots.forEach(([x,y],i)=>nut(g,i===2?gun:steel,x,y,-.21+i*.44));
  }
  if(kind==='glow'){
    const resin=surface(0xa1d472,.34,.12,{emissive:0x385913});
    const core=surface(0xdafaaf,.26,.12,{emissive:0x658927});
    for(let i=0;i<count;i++){
      const x=(i-(count-1)*.5)*.084;
      drum(g,resin,x,0,.034,.032,.432,false);
      drum(g,core,x,.009,.052,.016,.402,false);
      drum(g,black,x,-.224,.034,.034,.047,false);
      drum(g,bone,x,.222,.034,.035,.038,false);
      ring(g,bone,x,.254,.034,.025,.008);
      for(const y of [-.18,.185])drum(g,bone,x,y,.034,.033,.011,false);
      label('12 H',x,-.071,.068,.11,.041,'#cccbb0','#304224',75).rotation.z=Math.PI/2;
    }
    const l=new T.PointLight(0xbaf36c,.038,.49,1.8);
    l.position.set(0,0,.091);
    g.add(l);
  }
  if(kind==='torch'){
    drum(g,black,0,-.077,.097,.063,.428,false);
    for(let j=0;j<20;j++){
      const a=j*.314;
      drum(g,gun,Math.cos(a)*.062,-.105,.097+Math.sin(a)*.062,.0037,.25,false,.0037,8);
    }
    drum(g,gun,0,.142,.097,.069,.112,false,.101);
    drum(g,black,0,.231,.097,.102,.113,false);
    for(let j=0;j<6;j++)drum(g,gun,0,.18+j*.014,.097,.106,.007,false);
    drum(g,brass,0,.281,.097,.104,.014,false);
    drum(g,glass,0,.29,.097,.091,.012,false);
    for(let j=0;j<4;j++)drum(g,gun,0,-.257-j*.011,.097,.067,.006,false);
    drum(g,gun,0,.052,.157,.035,.013);
    drum(g,red,0,.052,.165,.025,.012);
    label('F · 14',0,-.157,.164,.118,.043,'#35392e','#e3dcc7').rotation.z=Math.PI/2;
    tube(g,rubber,[[.012,-.28,.116],[.049,-.38,.043],[.122,-.36,.018],[.103,-.271,.018],[.021,-.284,.09]],.007);
  }
  if(kind==='battery'){
    const blue=surface(0x28414a,.33,.34);
    for(let i=0;i<count;i++){
      const x=(i-(count-1)*.5)*.13;
      drum(g,blue,x,0,.056,.055,.314,false);
      drum(g,brass,x,.117,.056,.056,.087,false);
      drum(g,steel,x,.167,.056,.028,.022,false);
      drum(g,steel,x,-.151,.056,.057,.014,false);
      label('1.5 V  +',x,-.026,.111,.169,.06,'#233c47','#f7f1cf',76).rotation.z=Math.PI/2;
    }
  }
  if(kind==='syringe'){
    for(let i=0;i<count;i++){
      const x=(i-(count-1)*.5)*.155;
      drum(g,bone,x,0,.041,.039,.266,false);
      drum(g,red,x,.162,.041,.032,.089,false,.019);
      drum(g,steel,x,.25,.041,.003,.094,false);
      drum(g,steel,x,-.179,.041,.016,.122,false);
      for(const y of [-.133,-.235])drum(g,bone,x,y,.041,.071,.016,false);
      for(let j=0;j<12;j++)box(g,black,x+.018,-.095+j*.016,.076,.018-(j%2)*.009,.003,.004);
      label('1 ML',x-.012,0,.081,.134,.033,'#f1e7ce','#802516',79).rotation.z=Math.PI/2;
    }
  }
  if(kind==='tape'){
    box(g,black,0,0,.051,.292,.422,.1,.021);
    box(g,gun,0,.077,.102,.264,.216,.013);
    box(g,rubber,0,.084,.11,.234,.116,.008);
    for(const x of [-.061,.061]){
      drum(g,gun,x,.082,.118,.047,.015);
      ring(g,bone,x,.082,.126,.024,.004);
      drum(g,black,x,.082,.128,.014,.006);
    }
    for(let i=0;i<9;i++)box(g,gun,-.04,-.048-i*.013,.105,.15,.006,.007);
    for(let i=0;i<5;i++)box(g,i?steel:red,-.098+i*.049,-.204,.08,.041,.044,.036);
    label('C–60   /   A',0,.168,.114,.206,.041);
    drum(g,red,.091,-.097,.105,.029,.012);
    for(const x of [-.124,.124])for(const y of [-.172,.188])screw(x,y,.11);
  }
  if(kind==='camera'){
    box(g,black,0,0,.072,.46,.295,.144,.035);
    box(g,gun,0,.104,.138,.451,.081,.038);
    box(g,rubber,-.188,-.017,.145,.081,.227,.072,.025);
    box(g,steel,-.123,.138,.076,.09,.045,.081);
    box(g,bone,.127,.1,.16,.133,.053,.01);
    for(let j=0;j<12;j++)box(g,steel,.07+j*.011,.1,.166,.003,.047,.001);
    for(let j=0;j<9;j++)drum(g,j%2?gun:black,.026,-.02,.148+j*.012,.112-j*.002,.019);
    drum(g,glass,.026,-.02,.256,.079,.014);
    ring(g,steel,.026,-.02,.265,.073,.0038);
    drum(g,glass,.026,-.02,.262,.048,.014);
    drum(g,red,-.169,.152,.096,.028,.034,false);
    label('35 MM',-.083,.109,.16,.106,.037,'#1b2022','#c9bf99');
    for(const x of [-.125,.199])screw(x,-.113,.146);
    tube(g,rubber,[[.222,.065,.078],[.289,.088,.05],[.293,-.126,.013],[.189,-.184,.011],[.17,-.125,.059]],.007);
  }
  if(kind==='crowbar'){
    tube(g,red,[[-.032,-.421,.032],[-.018,-.335,.032],[-.018,.255,.03],[-.049,.37,.032],[-.106,.394,.033],[-.154,.331,.033]],.026,106);
    tube(g,gun,[[-.154,.331,.033],[-.172,.279,.023],[-.196,.257,.012]],.019);
    box(g,steel,-.034,-.443,.032,.064,.089,.02,.005);
    for(let i=0;i<15;i++)drum(g,black,-.018,-.084-i*.013,.033,.031,.011,false);
  }
  if(kind==='flare'){
    if(inv.g.player.hasFlare){
      box(g,black,-.062,-.102,.058,.103,.25,.1,.022).rotation.z=-.34;
      for(let j=0;j<10;j++)box(g,gun,-.047-j*.004,-.074-j*.013,.11,.077,.006,.006).rotation.z=-.34;
      ring(g,gun,.027,-.036,.062,.059,.008);
      box(g,steel,.007,-.021,.067,.019,.069,.021).rotation.z=.22;
      box(g,gun,-.039,.053,.063,.22,.102,.109);
      const barrel=drum(g,red,.12,.08,.066,.059,.291,false);barrel.rotation.z=-Math.PI/2;
      for(const x of [.023,.248])drum(g,gun,x,.08,.066,.064,.022,false).rotation.z=-Math.PI/2;
      screw(-.083,.062,.121,.016);
      label('26 MM',.132,.08,.126,.119,.039,'#842312','#f1d6b3');
    }
    for(let i=0;i<count;i++){
      const x=inv.g.player.hasFlare?.158+(i%3)*.06:(i-(count-1)*.5)*.068,y=inv.g.player.hasFlare?-.05-Math.floor(i/3)*.119:0;
      drum(g,red,x,y,.03,.027,.1,false);
      drum(g,brass,x,y-.048,.03,.029,.027,false);
    }
  }
  if(kind==='map'){
    const geo=new T.PlaneGeometry(.377,.441,72,48);
    const p=geo.attributes.position;
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i);
      p.setZ(i,.026+.013*Math.abs(Math.sin(8*Math.PI*x))+.009*Math.sin(20*y+3*x));
    }
    geo.computeVertexNormals();
    const tex=new T.CanvasTexture(inv.g.partMap.canvas);
    tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=8;
    box(g,bone,0,0,.009,.378,.442,.015,.003);
    attach(g,geo,surface(0xffffff,.93,0,{map:tex,side:T.DoubleSide}));
  }
  g.userData.kind=kind;
  return g;
}
