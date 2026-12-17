import { KIND } from '../world/builder.js';

// 96 spokes, 22 samples per spoke. The wet polygon is also the contact
// boundary. The dry fringe, detached spots and illustrated plate don't move.
const RINGS = 22, DROPS = 18, LIFE = 1.26;
export class BloodPool {
  build(b, center, edge, point) {
    const rings = [edge.map(()=>center)];
    for (let j=1; j<=RINGS; j++) {
      const t = j/RINGS;
      rings.push(edge.map(p=>point(center[0]+(p[0]-center[0])*t,
        center[2]+(p[2]-center[2])*t,.012+.004*(1-t*t))));
    }
    this.first = b.count;
    this.indices = [];
    // Vertices shared by adjacent triangles must get exactly the same motion.
    const index = p => { this.indices.push(p.id); return p; };
    let id=0;
    for (const ring of rings) for(const p of ring) if(p.id == null) p.id=id++;
    for (let i=0;i<edge.length;i++) {
      const n=(i+1)%edge.length;
      b.tri(index(center),index(rings[1][n]),index(rings[1][i]),KIND.BLOOD,7);
      for (let j=1;j<RINGS;j++) {
        const a=rings[j], c=rings[j+1];
        b.tri(index(a[i]),index(a[n]),index(c[n]),KIND.BLOOD,7);
        b.tri(index(a[i]),index(c[n]),index(c[i]),KIND.BLOOD,7);
      }
    }
    this.vertices = new Float32Array(id*3);
    this.heights = new Float32Array(id);
    this.edge = [];
    for(let i=0;i<this.indices.length;i++) {
      const k=(this.first+i)*3, v=this.indices[i]*3;
      this.vertices[v]=b.pos[k]; this.vertices[v+1]=b.pos[k+1]; this.vertices[v+2]=b.pos[k+2];
    }
    for (const p of rings[RINGS]) this.edge.push(p.id*3);
    // Keep a small number of unlit, collapsed droplets in the same draw call.
    this.dropStart=b.count;
    this.drops=[];
    for (let i=0;i<DROPS;i++) {
      b.octa(.01,.014,KIND.BLOOD);
      this.drops.push({angle:i*2.39996, speed:.54+.47*Math.sin(i*17)**2});
    }
    this.end=b.count;
    this.hits=[];
    this.cursor=0;
  }

  bind(geometry) {
    this.pos=geometry.attributes.position;
    this.shape=this.pos.array.slice(this.dropStart*3,this.end*3);
    const origin=[0,0,0];
    for(let i=0;i<72;i++) origin[i%3]+=this.shape[i]/24;
    for(let i=0;i<this.shape.length;i++) this.shape[i]-=origin[i%3];
    this.reset();
  }

  reset() {
    this.hits.length=0;
    for(const d of this.drops) d.hit=null;
    this.write();
  }

  contains(x,z) {
    const v=this.vertices;
    let inside=false;
    for(let i=0,j=this.edge.at(-1);i<this.edge.length;i++) {
      const k=this.edge[i];
      if ((v[k+2]>z)!==(v[j+2]>z) && x < v[k]+(v[j]-v[k])*(z-v[k+2])/(v[j+2]-v[k+2])) inside=!inside;
      j=k;
    }
    return inside;
  }

  strike(x,y,z,strength,vx=0,vz=0) {
    if(!this.contains(x,z)) return false;
    const k=Math.max(.15,Math.min(1,strength));
    const dist=new Float32Array(this.heights.length);
    for(let i=0;i<dist.length;i++) dist[i]=Math.hypot(x-this.vertices[i*3],z-this.vertices[i*3+2]);
    const hit={x,y,z,k,age:0,dist};
    if(this.hits.length===4) this.hits.shift();
    this.hits.push(hit);
    for(let i=0;i<Math.round(3+k*10);i++) {
      const d=this.drops[this.cursor++%DROPS];
      const spread=(.47+k*.77)*d.speed;
      d.hit=hit;
      d.vx=Math.cos(d.angle)*spread+.13*vx;
      d.vz=Math.sin(d.angle)*spread+.13*vz;
      d.vy=(.6+k*1.52)*d.speed;
    }
    this.write();
    return true;
  }

  advance(dt) {
    if(!this.hits.length) return;
    for(const h of this.hits) h.age+=dt;
    while(this.hits[0]?.age>=LIFE) this.hits.shift();
    this.write();
  }

  write() {
    const h=this.heights, a=this.pos.array;
    h.fill(0);
    for(const hit of this.hits) {
      const t=hit.age, strength=hit.k*Math.exp(-3.85*t)*(1-t/LIFE);
      for(let i=0;i<h.length;i++) {
        const r=hit.dist[i], front=r-1.42*t;
        if(front>.24 || front<-.54) continue;
        const wave=.022*Math.sin(27*front)*Math.exp(-26*front*front);
        const heel=.013*Math.exp(-72*r*r-12*t);
        h[i]+=strength*(wave-heel);
      }
    }
    for(let i=0;i<this.indices.length;i++) {
      const v=this.indices[i];
      const fade=v>=h.length-this.edge.length ? 0 : 1;
      a[(this.first+i)*3+1]=this.vertices[v*3+1]+Math.max(-.010,h[v])*fade;
    }
    const start=this.dropStart*3;
    for(let i=0;i<this.drops.length;i++) {
      const d=this.drops[i], hit=d.hit;
      const t=hit?.age || 0;
      const height=(d.vy-4.905*t)*t;
      if (!hit || height<0 || !this.hits.includes(hit)) {
        d.hit=null;
        if(hit || !this.hits.length) for(let j=i*72;j<(i+1)*72;j+=3) {
          a[start+j]=this.vertices[0]; a[start+j+1]=this.vertices[1]; a[start+j+2]=this.vertices[2];
        }
        continue;
      }
      for(let j=i*72;j<(i+1)*72;j+=3) {
        a[start+j]=hit.x+d.vx*t+this.shape[j]*hit.k;
        a[start+j+1]=hit.y+.016+height+this.shape[j+1]*hit.k;
        a[start+j+2]=hit.z+d.vz*t+this.shape[j+2]*hit.k;
      }
    }
    this.pos.clearUpdateRanges();
    this.pos.addUpdateRange(this.first*3,(this.end-this.first)*3);
    this.pos.needsUpdate=true;
  }
}
