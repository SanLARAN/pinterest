// Voluntary actions and impacts leave short-lived marks at the edge of the
// view. All coordinates are screen-space: there is no query for hidden actors.
export const DURATION={echo:.68, water:1.75, spark:.64, impact:.51, howl:1.23, grasp:1.54};
const tau=Math.PI*2;
const ink=i=>Math.abs(Math.sin(i*37.41+1.6)*735.772)%1;
function line(c,x,y,u,v) {
  c.beginPath(); c.moveTo(x,y); c.lineTo(u,v); c.stroke();
}

function sweep(c,t,r) {
  const d=r*(.075+.98*(1-(1-t)**2));
  c.strokeStyle='#a5e8ee';
  c.lineWidth=.85;
  c.beginPath();
  c.arc(0,0,d,0,tau);
  c.stroke();
  const g=c.createRadialGradient(0,0,d*.81,0,0,d);
  g.addColorStop(0,'#2ca8b000');g.addColorStop(.95,'#6dddd626');g.addColorStop(1,'#e5ffff67');
  c.fillStyle=g;c.fill();
  for(let i=0;i<176;i++) {
    const a=ink(i)*tau, k=ink(i+43);
    c.beginPath();
    c.arc(0,0,d*(.77+.22*k),a,a+.001+ink(77-i)*.024);
    c.stroke();
  }
}

function embers(c,t,r) {
  c.lineCap='round';
  for(let i=1;i<76;i++) {
    const a=i*2.39, b=(.55+ink(i))*(t+.13);
    const x=r*Math.cos(a)*b, y=r*(.17+.59*Math.sin(a)*b+t*(t-.84));
    c.lineWidth=.55+ink(i+1)*1.8;
    c.strokeStyle=i%4?'#ff8b38':'#fff4bf';
    line(c,x,y,x-.035*x,y-.022*y-r*t*.034);
  }
}

function water(c,t,r,w,h) {
  for(let i=1;i<67;i++) {
    const x=w*(ink(i)-.5), y=h*(ink(i+39)-.55+.24*t*t*ink(i+22));
    if (Math.hypot(x,y)<r*.38) continue;
    const d=(.003+.015*ink(i+6)**3)*r;
    c.beginPath();
    c.ellipse(x,y,d,d*(1.17+t*.62),0,0,tau);
    c.fillStyle='#06313c50';c.fill();
    c.strokeStyle='#7faeb755';c.lineWidth=.8;c.stroke();
    c.beginPath();c.arc(x,y,d*.91,.82,2.4);c.strokeStyle='#c9f3ffb0';c.stroke();
    c.fillStyle='#ecffffbb';c.fillRect(x-d*.48,y-d*.64,1.3,1.6);
  }
}

function fracture(c,t,r,w,h,kind) {
  const red=kind!=='impact';
  const g=c.createRadialGradient(0,0,r*.31,0,0,r*.99);
  g.addColorStop(0,'#18030200');
  g.addColorStop(.72,red?'#8f170d29':'#8cbdb415');
  g.addColorStop(1,red?'#710604bf':'#bed8d339');
  c.fillStyle=g;c.fillRect(-w/2,-h/2,w,h);
  c.strokeStyle=red?'#df422aaf':'#cee4dc9e';
  for (let i=0;i<78;i++) {
    const side=i%2?1:-1;
    let x=side*w*.5,y=(ink(i)-.5)*h;
    const L=r*(.025+ink(i+54)**3*.29)*(1-t*.58);
    for(let j=0;j<7;j++) {
      const u=x-side*L/7, v=y+(ink(i*7+j)-.6)*L*.26;
      c.lineWidth=(1-j/7)*1.72;
      line(c,x,y,u,v);
      if(j===3) line(c,x,y,u-side*L*.16,y-L*.14);
      x=u;y=v;
    }
  }
  if(kind==='howl') {
    c.strokeStyle='#ff97597a';
    for(let i=0;i<5;i++) {
      c.beginPath();c.ellipse(0,0,w*(.27+i*.05+t*.09),h*(.34+i*.046),0,0,tau);c.stroke();
    }
  }
}

export class Lens {
  constructor(canvas) {
    this.canvas=canvas;
    this.live=new Map();
    this.motion=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.clear();
  }
  clear() {
    this.live.clear();
    this.canvas.hidden=true;
    this.wet=false;
  }
  add(kind,k=1) {
    if(!DURATION[kind] || k<=.01 || this.motion?.matches) return;
    this.live.set(kind,{age:0,k:Math.min(k,1)});
  }
  update(dt,swimming,reduced) {
    if(swimming!==this.wet) {
      this.wet=swimming;
      this.add('water',swimming?.62:1);
    }
    if(!this.live.size) return;
    if(this.motion?.matches) {this.clear();return;}
    const canvas=this.canvas;
    const scale=Math.min(1,1536/innerWidth,1024/innerHeight);
    const w=Math.round(innerWidth*scale), h=Math.round(innerHeight*scale);
    if(canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
    const c=canvas.getContext('2d');
    if(!c) {this.clear();return;}
    c.clearRect(0,0,w,h);
    const r=Math.hypot(w,h)*.5;
    c.save();c.translate(w/2,h/2);
    for(const [kind,event] of this.live) {
      event.age+=dt;
      const t=event.age/DURATION[kind];
      if(t>=1) {this.live.delete(kind);continue;}
      c.globalAlpha=event.k*(1-t*t)*(reduced?.31:1);
      if(kind==='echo') {c.globalAlpha*=.61;sweep(c,t,r);}
      else if(kind==='spark') embers(c,t,r);
      else if(kind==='water') water(c,t,r,w,h);
      else fracture(c,t,r,w,h,kind);
    }
    c.restore();
    canvas.hidden=!this.live.size;
  }
}
