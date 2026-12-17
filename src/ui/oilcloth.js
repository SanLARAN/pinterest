// A folding field roll, cut and sewn in model space. Material maps are drawn
// once per roll. The warp and weft belong to the fabric, not the camera.
import * as T from 'three';
import { RNG } from '../core/rng.js';
import { t } from '../core/i18n.js';
import { surface,attach,box,drum,ring,tube,printed } from './kitModels.js';

const PI=Math.PI, sin=Math.sin, cos=Math.cos;
export const positions=[[-.54,.373],[.54,.373],[.54,-.373],[-.54,-.373]];
export function ripple(x,y){
  const u=Math.abs(x),v=Math.abs(y);
  const diagonal=x*1.92+y*.7;
  const pull=Math.pow(Math.max(.02,u*.83,v*1.08),5);
  return .004*sin(21*x+2.7*sin(6*y))+.0045*sin(29*y+3*sin(7*x))+
    .0042*sin(73*x+12*sin(2*y))*(.5+.5*cos(17*y))+
    .004*sin(58*y+8*cos(4*x))*(.5+.5*sin(18*x))+.003*sin(33*diagonal+1.6*sin(14*y))+.009*cos(6*x-3*y)+
    pull*(.021*sin(25*x-14*y)+.014*cos(34*y+17*x)+.005*sin(62*diagonal))+
    .013*Math.exp(-Math.abs(x*26))+.012*Math.exp(-Math.abs(y*40));
}

function textile(){
  const rng=new RNG(14054),w=1536,h=1024;
  const canvas=document.createElement('canvas');
  canvas.width=w;canvas.height=h;
  const c=canvas.getContext('2d');
  const im=c.createImageData(w,h);
  for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++){
    const texture=(((x>>1)^(y>>1))&1) ? (x%2?7:-13) : (y%2?8:-10);
    const v=167+texture+rng.float(-13,15)+3*sin(.82*x+.1*sin(.07*y))+3*cos(y*.98);
    im.data[i++]=v;im.data[i++]=v;im.data[i++]=v-6;im.data[i++]=255;
  }
  c.putImageData(im,0,0);
  // Sun bleaching, mineral stains, rain spots and nicks in the wax.
  for(let j=0;j<620;j++){
    const x=rng.float(0,w),y=rng.float(0,h),r=rng.float(10,168);
    const v=c.createRadialGradient(x,y,0,x,y,r);
    v.addColorStop(0,j%3?'#1e120d19':'#fff3cf20');v.addColorStop(1,'#65593000');
    c.fillStyle=v;c.fillRect(x-r,y-r,2*r,2*r);
  }
  for(let j=0;j<8200;j++){
    const x=rng.float(0,w),y=rng.float(0,h);
    c.fillStyle=j%4?'#26190846':'#ffe0a140';
    c.beginPath();c.arc(x,y,rng.float(.25,1.9),0,2*PI);c.fill();
  }
  for(let j=0;j<510;j++){
    const x=rng.float(0,w),y=rng.float(0,h);
    c.beginPath();c.moveTo(x,y);c.lineTo(x+rng.float(-15,15),y+rng.float(-10,10));
    c.strokeStyle=j%2?'#d8caa450':'#17140b3d';c.lineWidth=.85;c.stroke();
  }
  // Old needle holes either side of the reinforcement, then two runs of thread.
  function seam(x,y,a,b){
    c.beginPath();c.moveTo(x,y);c.lineTo(a,b);
    for(const [width,col] of [[4,'#291d11ab'],[1.9,'#f9e7bcbd']]){
      c.setLineDash([6,3]);c.lineWidth=width;c.strokeStyle=col;c.stroke();
    }
  }
  for(const x of [18,30,81,104,731,749,787,805,1432,1455,1506,1518])seam(x,20,x,h-20);
  for(const y of [15,30,74,90,474,486,537,549,934,950,994,1009])seam(14,y,w-14,y);
  // Diagonal herringbone twill. A few thread runs have pulled out along the hem.
  c.lineWidth=.85;
  for(let i=0;i<512;i++){
    c.strokeStyle=i%8?'#efdeb832':'#130e086b';
    c.beginPath();
    for(let j=0;j<=96;j++)c.lineTo(j*16,2*i+(j%2)*2.5);
    c.stroke();
  }
  c.setLineDash([]);
  for(let i=0;i<48;i++){
    const x=rng.float(0,w),y=rng.float(0,h),r=rng.float(11,54);
    c.beginPath();
    for(let j=0;j<=26;j++){
      const a=PI*j/13,m=r*(.86+.11*cos(5*a)+.17*sin(3*a));
      c.lineTo(x+m*cos(a),y+m*sin(a)*.74);
    }
    c.fillStyle='#2e170e25';c.fill();
    c.strokeStyle='#351a122a';c.lineWidth=1.5;c.stroke();
  }
  const tex=new T.CanvasTexture(canvas);tex.anisotropy=8;
  return tex;
}

function sheet(g,m,w,h,sx,sy,xyz){
  const geo=new T.PlaneGeometry(w,h,sx,sy),p=geo.attributes.position;
  for(let i=0;i<p.count;i++)p.setXYZ(i,...xyz(p.getX(i),p.getY(i)));
  geo.computeVertexNormals();
  return attach(g,geo,m);
}

function stitch(g,m,coords,w=.0025){
  const pts=coords.map(([x,y,d=.012])=>[x,y,ripple(x,y)+d]);
  return tube(g,m,pts,w,Math.max(30,pts.length*2));
}

export function buildCloth(g,inv) {
  const map=textile();
  const fabric=(color,bump=.0014)=>surface(color,.93,0,{map,bumpMap:map,bumpScale:bump,side:T.DoubleSide});
  const base=fabric(0x626046,.0034), edge=fabric(0x30362d),panel=fabric(0x4e533b,.003);
  const dark=surface(0x1d201a,.8), thread=surface(0xa19774,.8);
  const leather=surface(0x644331,.68),brass=surface(0xb78a52,.38,.76);
  const metal=surface(0x7e8180,.36,.78);
  const cloth=sheet(g,base,2.52,1.8,344,248,(x,y)=>[
    x+.007*sin(19*y+3*x),y+.008*sin(12*x-5*y),ripple(x,y)
  ]);
  cloth.name='waxed-canvas';
  for(const s of [-1,1]){
    for(const fixed of [s*1.209,0]){
      if(!fixed&&s===1)continue;
      sheet(g,edge,.077,1.775,8,138,(x,y)=>[fixed+x,y,ripple(fixed+x,y)+.007+.005*cos(x*40)]);
      for(const sign of [-1,1])stitch(g,thread,Array.from({length:94},(_,i)=>[fixed+.029*sign,-.876+i*.0188,.015]),.00135);
    }
    const y=s*.856;
    sheet(g,edge,2.489,.083,184,9,(x,v)=>[x,y+v,ripple(x,y+v)+.013+.011*cos(30*v)]);
    stitch(g,dark,Array.from({length:144},(_,i)=>[-1.236+i*.0173,y+s*.031,.018]),.008);
    for(const sign of [-1,1]){
      const x=sign*1.195,h=ripple(x,y)+.033;
      drum(g,dark,x,y,h,.033,.016);
      ring(g,brass,x,y,h+.01,.029,.006);
      // Straps wrap around the roll instead of ending at the hem.
      const u=sign*.797;
      box(g,leather,u,s*.849,.04,.119,.205,.039,.013);
      box(g,dark,u,s*.892,.068,.134,.103,.014);
      for(const f of [-1,1]){
        box(g,brass,u+.07*f,s*.893,.079,.014,.115,.019);
        box(g,brass,u,s*.893+.052*f,.08,.137,.014,.018);
      }
      box(g,brass,u,s*.88,.092,.012,.082,.011);
      drum(g,brass,u,s*.782,.063,.012,.009);
    }
  }
  // Zipper tape and two interlaced rows of raised, individually shaded teeth.
  sheet(g,dark,2.31,.062,180,4,(x,y)=>[x,y,.011+ripple(x,y)]);
  const teeth=new T.InstancedMesh(new T.BoxGeometry(.008,.015,.006),metal,302);
  for(let i=0;i<302;i++){
    const x=-1.118+i*.00745,y=i%2?.006:-.006;
    teeth.setMatrixAt(i,new T.Matrix4().makeTranslation(x,y,.017+ripple(x,y)));
  }
  g.add(teeth);
  box(g,metal,-1.014,.003,.035,.092,.056,.031);
  box(g,brass,-.943,.002,.058,.111,.032,.011);
  ring(g,brass,-.891,.002,.061,.022,.005);
  box(g,leather,0,-.819,.035,.43,.115,.027);
  printed(g,t('kitLabel')+'   № 14',0,-.819,.049,.366,.081,'#a9966e','#201910',55);
  const lids=[];
  for(const [i,[cx,cy]] of positions.entries()){
    const s=Math.sign(cy);
    const lid=new T.Group();g.add(lid);
    const side=Math.sign(cx);
    // Each compartment has a gusseted lid, unfastened only when occupied.
    sheet(lid,panel,.916,.589,90,64,(u,v)=>{
      const x=cx+u,y=cy+v;
      const puff=cos(u*3.4)*cos(v*5.3);
      return [x,y+.004*sin(17*x),ripple(x,y)*.68+.021+.038*puff+.01*sin(32*x+4*sin(5*y))];
    });
    const valance=cy+s*.185;
    sheet(lid,base,.93,.195,90,20,(u,v)=>{
      const x=cx+u,y=valance+v;
      return [x,y+s*.022*cos(u*6),.078+.011*sin(17*x)+.01*cos(29*y)];
    });
    box(lid,leather,cx,valance-s*.065,.096,.073,.189,.023);
    drum(lid,brass,cx,valance-s*.104,.108,.023,.014);
    lids.push(lid);
    const x=cx+side*.519;
    const strap=box(g,dark,x,cy,.027,.087,.58,.035,.014);
    strap.rotation.z=.017*side;
    for(let n=-2;n<=2;n++){
      const y=cy+n*.11;
      box(g,edge,x,y,.054,.107,.079,.028);
      for(const side of [-1,1])box(g,thread,x,y+side*.031,.068,.089,.0016,.002);
    }
    const stamp=printed(g,'0'+(i+1)+'   '+['↑','→','↓','←'][i],cx-side*.346,cy+s*.263,.12,.143,.05,'#c7b38c','#201b13',78);
    stamp.rotation.z=.035*side;
  }
  return lids;
}

// Slats of the packing crate under the roll. Wood fibres follow the knots.
export function backdrop(scene){
  const c=document.createElement('canvas');
  c.width=1536;c.height=192;
  const ctx=c.getContext('2d'),im=ctx.createImageData(c.width,c.height);
  const rng=new RNG(17341);
  for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
    const r=Math.hypot((x-347)*.55,y-93),u=y+.007*x+8*sin(x*.006+y*.002)+24*Math.exp(-r*.021);
    const i=4*(y*c.width+x);
    const v=(99+14*sin(u*.59)+10*cos(u*1.78)+6*sin(u*3.71)+8*cos(3*u+sin(x*.004))
      +16*sin(.008*x)*sin(.044*y)+rng.float(-13,15))*(1-.59*Math.exp(-r*.062));
    im.data.set([v,v*.86,v*.78,255],i);
  }
  ctx.putImageData(im,0,0);
  const tex=new T.CanvasTexture(c);
  tex.colorSpace=T.SRGBColorSpace;
  tex.wrapS=T.RepeatWrapping;
  const wood=new T.Group();
  scene.add(wood);
  wood.rotation.z=.127;
  for(let i=-9;i<=9;i++){
    const map=tex.clone();
    map.offset.x=rng.float(0,1);map.repeat.x=1.85;
    const m=surface(0x685f56,.89,.02,{map,bumpMap:map,bumpScale:.006});
    const board=box(wood,m,0,i*.421,-.151,9,.415,.12,.012);
    board.rotation.x=sin(i*54)*.04;
  }
}
