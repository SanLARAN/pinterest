// A field sheet carried by the player. Coordinates are local metres, +Z north.
// Base ink is generated once. Only labels and the guard's annotations change.
import { CFG } from '../core/config.js';
import { mulberry32 } from '../core/rng.js';
import { t } from '../core/i18n.js';

export const SHEET = { w: 896, h: 1024 };
const left=58, top=106, size=780, right=left+size, bottom=top+size;
const half=CFG.WORLD_HALF, metres=size/(2*half);
const ink='#28382b', paper='#e5d7af', red='#8f231a';
const face='"JetBrains Mono", monospace';
export function mapProjection(x,z,width=size,pad=left) {
  return {x:pad+(x+half)*width/(half*2),y:top+(half-z)*width/(half*2)};
}

function path(c,points,width,color,fill=false) {
  c.beginPath();
  for(let i=0;i<points.length;i+=2) {
    if(i===0) c.moveTo(points[i],points[i+1]);
    else c.lineTo(points[i],points[i+1]);
  }
  if(fill) { c.closePath(); c.fillStyle=color; c.fill(); }
  else { c.strokeStyle=color; c.lineWidth=width; c.stroke(); }
}
function dot(c,x,y,r,color) {
  c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
}
function text(c,s,x,y,px,color=ink,align='center',max=800,halo=0,bold=true) {
  c.textAlign=align;
  c.font=(bold?'bold ':'')+px+'px '+face;
  if(halo) {
    c.strokeStyle='#e6dcb9df';c.lineWidth=halo;c.lineJoin='round';
    c.strokeText(s,x,y,max);
  }
  c.fillStyle=color;c.fillText(s,x,y,max);
}

function terrainInk(c,w,random) {
  // Density is sampled from the trees that were actually planted. A broad
  // spot under each crown leaves roads, clearings and cut lines uninked.
  const n=260, row=n+1, step=size/n;
  const h=new Float32Array(row*row), forest=new Float32Array(row*row);
  for(let j=0;j<=n;j++) for(let i=0;i<=n;i++)
    h[j*row+i]=w.terrain.height((2*i/n-1)*half,(1-2*j/n)*half);
  for(const [x,,z] of w.canopyTrees || []) {
    const u=(x+half)*n/(2*half), v=(half-z)*n/(2*half);
    for(let j=Math.max(0,Math.floor(v)-4);j<=Math.min(n,v+4);j++)
      for(let i=Math.max(0,Math.floor(u)-4);i<=Math.min(n,u+4);i++)
        forest[j*row+i]+=Math.max(0,1-((u-i)**2+(v-j)**2)/16)**2;
  }
  const shade=c.createImageData(size,size);
  if (!shade?.data) return; // A vector-only context can still show paths and annotations.
  for(let y=0,d=0;y<size;y++) for(let x=0;x<size;x++) {
    const i=Math.floor(x/step), j=Math.floor(y/step), k=i+j*row;
    const dx=x/step-i,dy=y/step-j;
    const f=(forest[k]*(1-dx)+forest[k+1]*dx)*(1-dy)+(forest[k+row]*(1-dx)+forest[k+row+1]*dx)*dy;
    const wash=Math.min(1,f*.84)*.87;
    const relief=Math.max(-28,Math.min(17,(h[k+1]+h[k+row]-2*h[k])*9));
    const grain=(random()-.5)*18+relief;
    shade.data[d++]=228-wash*76+grain;
    shade.data[d++]=216-wash*29+grain;
    shade.data[d++]=174-wash*39+grain;
    shade.data[d++]=255;
  }
  const bitmap=document.createElement('canvas');
  bitmap.width=bitmap.height=size;
  bitmap.getContext('2d').putImageData(shade,0,0);
  c.drawImage(bitmap,left,top);
  // March squares on the terrain; index contours every fourth line.
  const lines=[[],[]];
  for(let j=0;j<n;j++) for(let i=0;i<n;i++) {
    const k=j*row+i, samples=[h[k],h[k+1],h[k+row+1],h[k+row]];
    const high=Math.max(...samples);
    for(let v=2*Math.ceil(Math.min(...samples)/2);v<high;v+=2) {
      const row=lines[v%8===0 ? 1 : 0];
      for(let edge=0;edge<4;edge++) {
        const a=samples[edge],b=samples[(edge+1)%4];
        if((a<=v)===(b<=v)) continue;
        const u=(v-a)/(b-a);
        row.push(left+(i+[u,1,1-u,0][edge])*step,top+(j+[0,u,1,1-u][edge])*step);
      }
    }
  }
  lines.forEach((xy,index)=>{
    c.strokeStyle=index?'#83502d9c':'#91643b72';c.lineWidth=index?1.26:.73;
    c.beginPath();
    for(let i=0;i<xy.length;i+=4) {c.moveTo(xy[i],xy[i+1]);c.lineTo(xy[i+2],xy[i+3]);}
    c.stroke();
  });
  for(let j=9;j<n-6;j+=12) for(let i=7;i<n-6;i+=12) {
    const k=j*row+i;
    if(forest[k]<.83 || random()<.45) continue;
    const x=left+(i+random()*3)*step, y=top+(j+random()*3)*step;
    const pen='#36573dc7';
    path(c,[x,y-5,x,y+5],1,pen);
    if(random()<.7) {
      path(c,[x-4,y+2,x,y-5,x+4,y+2],1.2,pen);
      path(c,[x-3,y-1,x,y-6,x+3,y-1],1,pen);
    } else {
      c.strokeStyle=pen;c.lineWidth=1;c.beginPath();c.arc(x,y-2,3.8,0,Math.PI*2);c.stroke();
    }
  }
}

function shore(c,L) {
  if(!L?.bank?.length) return;
  const outline=[];
  const ends=new Map();
  const key=(x,z)=>Math.round(x*1e4)+','+Math.round(z*1e4);
  // Trace the edges produced when the terrain was clipped to lake level.
  for(const [x,z,u,v] of L.bank) {
    const a=key(x,z), b=key(u,v);
    if(a===b) continue;
    if(!ends.has(a)) ends.set(a,[]);
    if(!ends.has(b)) ends.set(b,[]);
    ends.get(a).push([u,v,b]);ends.get(b).push([x,z,a]);
  }
  let [x,z]=L.bank[0],last='';
  for(let i=0;i<=L.bank.length;i++) {
    const p=mapProjection(x,z);
    outline.push(p.x,p.y);
    const id=key(x,z),next=ends.get(id)?.find(e=>e[2]!==last);
    if(!next || (i>1 && id===key(...L.bank[0]))) break;
    last=id;[x,z]=next;
  }
  if(outline.length<6) return;
  path(c,outline,0,'#83b1af',true);path(c,outline,2,'#315f66');
  const p=mapProjection(L.x,L.z);
  for(const offset of [-10,2,12]) {
    const x=p.x+(offset<0?-8:10), y=p.y+offset;
    path(c,[x-8,y,x+8,y],1,'#426d6d');
    path(c,[x-5,y+3,x+4,y+3],1,'#426d6d');
  }
  c.fillStyle=ink;c.fillRect(p.x-44,p.y-2,16,4);
}

function symbols(c,w) {
  const box=(x,y,b,d)=>{c.fillStyle=ink;c.fillRect(x-b/2,y-d/2,b,d);};
  for(const l of w.landmarks) {
    const p=mapProjection(l.x,l.z);
    const id=l.id.replace(/\d+$/,'');
    c.save();c.translate(p.x,p.y);
    if(id==='cabin' || id==='sovkhoz') c.rotate(l.ry || 0);
    if(id==='cabin') {
      box(0,0,12,9);box(3,5,4,3);
      path(c,[-8,-7,8,-7,8,7],1,ink);
    } else if(id==='graves') {
      for(const x of [-7,0,7]) {
        const y=x===0?-4:1;box(x,y,1.9,11);box(x,y-2,6,2);
      }
    } else if(id==='firetower' || id==='tower') {
      path(c,[-8,6,0,-10,8,6,-8,6],2,ink);dot(c,0,1,1.7,ink);
    } else if(id==='medhut') {
      box(0,0,15,15);c.fillStyle=paper;c.fillRect(-2,-6,4,12);c.fillRect(-6,-2,12,4);
    } else if(id==='stones') {
      for(let i=0;i<8;i++) dot(c,Math.cos(i*.7854)*9,Math.sin(i*.7854)*9,2,ink);
    } else if(id==='camp') {
      path(c,[-9,7,0,-8,9,7,-9,7],2.7,ink);path(c,[0,0,4,7,-4,7],1,ink,true);
    } else if(id==='wreck') {
      c.rotate(-.53);box(0,0,17,7);box(5,-3,6,5);
      dot(c,-5,4,2.4,ink);dot(c,5,4,2.4,ink);
    } else if(id==='sovkhoz') {
      box(0,0,28,10);box(-5,-10,10,5);dot(c,15,-9,4,ink);
    } else if(id==='yard') {
      c.strokeStyle=ink;c.lineWidth=2;c.strokeRect(-21,-16,42,32);
      box(-10,-5,12,16);box(9,-7,14,7);box(14,9,5,6);
    }
    c.restore();
  }
  for(const f of w.zarya?.floors || []) {
    const p=mapProjection(f.x,f.z); box(p.x,p.y,f.w*metres,f.d*metres);
  }
}

function baseInk(c,w) {
  c.fillStyle=paper;c.fillRect(0,0,SHEET.w,SHEET.h);
  c.save();
  c.beginPath();c.rect(left,top,size,size);c.clip();
  terrainInk(c,w,mulberry32(715));
  for(let i=1;i<12;i++) {
    const t=i*size/12;
    const color=i%2?'#47534c42':'#36493f85', thick=i%2 ? .7 : 1.28;
    path(c,[left+t,top,left+t,bottom],thick,color);
    path(c,[left,top+t,right,top+t],thick,color);
  }
  shore(c,w.lake);
  c.lineCap='round';c.lineJoin='round';
  const gate=mapProjection(w.yard.x,w.yard.z);
  const road=[gate.x,top,gate.x,gate.y+65];
  path(c,road,6,ink);path(c,road,3.3,paper);
  for(const route of w.trails?.routes || []) {
    const coords=[];
    for(const p of route.points) {
      const q=mapProjection(p.x,p.z);coords.push(q.x,q.y);
    }
    path(c,coords,4,'#ecdcaac0');
    c.setLineDash([5,4]);path(c,coords,1.9,'#433524');c.setLineDash([]);
  }
  for(const post of w.trailPosts || []) {
    const p=mapProjection(post.x,post.z);dot(c,p.x,p.y,2.6,ink);
  }
  symbols(c,w);c.restore();
  for(const gap of [0,5]) {
    c.lineWidth=gap?1:2.6;c.strokeStyle=ink;c.strokeRect(left-gap,top-gap,size+2*gap,size+2*gap);
  }
  for(let i=0;i<=60;i++) {
    const d=size*i/60;
    if(i%2===0 && i<60) {
      c.fillStyle=ink;
      for(const x of [left-5,right]) c.fillRect(x,top+d,5,13);
      for(const y of [top-5,bottom]) c.fillRect(left+d,y,13,5);
    }
    if(i%10===0) {
      text(c,String(i*10-300),left+d,94,15,ink,'center',44);
      text(c,String(300-i*10),47,top+d+5,15,ink,'right',37);
      text(c,String(300-i*10),right+11,top+d+5,15,ink,'left',37);
    }
    if(i%5===0 && i%10) {
      path(c,[left+d,top,left+d,top+7],1,ink);
      path(c,[left,top+d,left+7,top+d],1,ink);
    }
  }
}

// Let the pencil marks have first choice of space. The cartographic labels
// can move above/below a feature to accommodate every possible set of parts.
function annotate(c,w,locations,names) {
  const crosses=locations.map(l=>mapProjection(l.x,l.z));
  const bounds=crosses.map(p=>[p.x-13,p.y-13,p.x+13,p.y+13]);
  const free=(x,y,r,h)=>x-r>left+3 && x+r<right-3 && y-h>top+2 && y+h<bottom-2 &&
    !bounds.some(([a,b,d,e])=>x+r>a && x-r<d && y+h>b && y-h<e);
  const numbers=crosses.map(p=>{
    const candidates=[[22,-18],[-22,-18],[22,18],[-22,18],[0,30],[0,-30]];
    const [dx,dy]=candidates.find(([a,b])=>free(p.x+a,p.y+b,16,16)) || candidates[0];
    const x=p.x+dx,y=p.y+dy;
    bounds.push([x-16,y-16,x+16,y+16]);
    return {x,y};
  });
  const targets=[...w.landmarks].sort((a,b)=>
    ['camp','yard','zarya','lake','sovkhoz'].includes(b.id)-['camp','yard','zarya','lake','sovkhoz'].includes(a.id));
  for(const l of targets) {
    const {x,y}=mapProjection(l.x,l.z);
    const r=l.id==='yard'?22:l.id==='lake'?34:8;
    bounds.push([x-r,y-r,x+r,y+r]);
  }
  for(const l of targets) {
    const name=names[l.id]; if(!name) continue;
    const {x,y}=mapProjection(l.x,l.z);
    const major=['camp','yard','zarya','lake','sovkhoz'].includes(l.id);
    const px=major?19:16, r=Math.min(77,name.length*px*.33+4);
    const dy=l.id==='lake'?53:l.id==='zarya'?29:l.id==='yard'?39:23;
    const candidates=[[0,dy],[0,-dy],[r+13,0],[-r-13,0],[r*.75,dy],[-r*.75,-dy],[r*.75,-dy],[-r*.75,dy],[0,-dy-17],[0,dy+17],[-r-20,22],[r+20,22]];
    for(const [a,b] of candidates) {
      if(!free(x+a,y+b,r,px*.62)) continue;
      bounds.push([x+a-r,y+b-11,x+a+r,y+b+11]);
      text(c,name,x+a,y+b+px*.34,px,l.id==='lake'?'#225565':ink,'center',r*2-6,4.7);
      break;
    }
  }
  c.lineCap='round';
  crosses.forEach(({x,y},i)=>{
    const label=numbers[i];
    for(const [colour,width] of [[paper,8],[red,4.2]]) {
      path(c,[x-9,y-9,x+2,y+2,x+10,y+8],width,colour);
      path(c,[x-8,y+10,x+1,y-2,x+10,y-11],width,colour);
    }
    dot(c,label.x,label.y,13,paper);
    c.beginPath();c.ellipse(label.x,label.y,13,14,.32,0,Math.PI*2);c.strokeStyle=red;c.lineWidth=2.3;c.stroke();
    text(c,String(i+1),label.x,label.y+7,20,red);
  });
}

function margins(c,locations,names,touch) {
  text(c,t('partMapTitle'),left-4,46,34,ink,'left',470);
  text(c,t('partMapSurvey'),left-4,69,16,ink,'left',475,0,false);
  // A segmented metric scale instead of a print ratio that depends on screen size.
  const x0=546;
  for(let i=0;i<4;i++) {
    c.fillStyle=i%2?paper:ink;c.fillRect(x0+i*25*metres,49,25*metres,8);
  }
  c.lineWidth=1.5;c.strokeStyle=ink;c.strokeRect(x0,49,100*metres,8);
  for(const d of [0,50,100]) text(c,String(d)+(d===100?t('partMapUnit'):''),x0+d*metres,42,15);
  const x=789;
  dot(c,x,48,21,ink);dot(c,x,48,19.5,paper);
  path(c,[x-29,48,x+29,48],1,ink);
  path(c,[x,18,x-7,50,x,77,x+7,50,x,18],1.6,ink);
  path(c,[x,18,x-7,50,x,48],0,ink,true);
  path(c,[x,48,x+7,50,x,77],0,ink,true);
  text(c,t('partMapNorth'),831,55,18);
  const parts=t('carParts');
  locations.forEach((l,i)=>{
    const x=55+(i%2)*404, y=922+Math.floor(i/2)*45;
    dot(c,x+12,y-3,14,red);text(c,String(i+1),x+12,y+4,20,paper);
    text(c,parts[l.key],x+36,y,22,ink,'left',204);
    text(c,names[l.site] || t('placeAt')[l.site] || l.site,x+36,y+17,15,ink,'left',224,0,false);
    text(c,Math.round(l.x)+' / '+Math.round(l.z),x+376,y+6,21,red,'right',133);
  });
  path(c,[54,993,843,993],1,ink);
  text(c,t(touch?'partMapTouchHint':'partMapCloseHint'),448,1012,15,ink,'center',786,0,false);
}

function wear(c) {
  const random=mulberry32(924);
  const {w,h}=SHEET;
  // Permanent creases: the sides of each fold catch different amounts of light.
  for(const [x,y] of [[303,0],[595,0],[0,511]]) {
    const vertical=x!==0;
    const shade=vertical?c.createLinearGradient(x-11,0,x+14,0):c.createLinearGradient(0,y-11,0,y+14);
    for(const [stop,colour] of [[0,'#3c250000'],[.4,'#4127082b'],[.445,'#fff4be8a'],[.52,'#fff4be21'],[1,'#ffee9900']])
      shade.addColorStop(stop,colour);
    c.fillStyle=shade;c.fillRect(0,0,w,h);
  }
  for(const [x,y,r] of [[0,0,162],[w,h,145],[0,756,134],[824,0,84],[w,340,65],[132,h,71]]) {
    const shade=c.createRadialGradient(x,y,0,x,y,r);
    shade.addColorStop(0,'#6331094d');shade.addColorStop(1,'#683c0000');
    c.fillStyle=shade;c.fillRect(0,0,w,h);
  }
  c.fillStyle='#452e0f36';
  for(let i=0;i<8800;i++) c.fillRect(random()*w,random()*h,.45+1.25*random(),.6);
}

export function printSheet(canvas,w,locations,underlay,touch=false) {
  const c=canvas.getContext('2d');
  if(!c.createImageData || !c.setTransform) return null;
  const scale=canvas.width/SHEET.w;
  if(!underlay) {
    underlay=document.createElement('canvas');
    underlay.width=canvas.width;underlay.height=canvas.height;
    const base=underlay.getContext('2d');
    base.setTransform(scale,0,0,scale,0,0);
    baseInk(base,w);
  }
  c.setTransform(1,0,0,1,0,0);
  c.drawImage(underlay,0,0);
  c.setTransform(scale,0,0,scale,0,0);
  const names=t('partMapNames');
  annotate(c,w,locations,names);
  margins(c,locations,names,touch);
  wear(c);
  return underlay;
}
