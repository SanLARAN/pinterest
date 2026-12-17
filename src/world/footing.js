import * as THREE from 'three';

// Restitution relative to each car part, sliding and rolling resistance.
export const CONTACT = {
  moss:     { bounce: .68, drag: 1.28 },
  needles:  { bounce: .88, drag: 1.09 },
  gravel:   { bounce: .94, drag: 1.13 },
  mud:      { bounce: .33, drag: 1.58 },
  puddle:   { bounce: .52, drag: .88 },
  concrete: { bounce: 1.17, drag: .82 },
  plank:    { bounce: 1, drag: 1 },
};
export function contactAt(world, x, z) {
  return CONTACT[world.footing?.at(x,z)] || CONTACT.plank;
}

// Same linear RGB weights for the pressure of a boot and the visible soil.
// No calls to the gameplay RNG. One texel spans 78 cm on the forest map.
export const GROUND = {
  moss:    { grip: 1.04, pace: 1, noise: .85 },
  needles: { grip: .94, pace: 1, noise: 1.06 },
  gravel:  { grip: .83, pace: .99, noise: 1.18 },
  mud:     { grip: .72, pace: .91, noise: 1.1 },
  puddle:  { grip: .60, pace: .93, noise: 1.22 },
  concrete:{ grip: 1.10, pace: 1, noise: 1.09 },
  plank:   { grip: .89, pace: 1, noise: 1 },
};

export class Footing {
  constructor(w, n = 768) {
    this.n = n;
    this.half = w.half;
    const step = 2*w.half/n, pixels = new Uint8Array(n*n*4);
    const noise = w.terrain.noise;
    const byte = x => Math.max(0, Math.min(255, Math.round(x*255)));
    for (let j=0, i=0; j<n; ++j) {
      const z = (j+.5)*step-w.half;
      for (let k=0; k<n; ++k) {
        const x = (k+.5)*step-w.half;
        const trail = w.trails.near(x,z,.83);
        const wet = .38 + .47*noise.noise(x*.19+31,z*.19) + .36*noise.noise(x*.48,z*.48-3);
        const yard = Math.abs(x-96)<16 && z>230;
        pixels[i++] = byte(yard ? .18 : wet + (trail ? .12 : 0));
        pixels[i++] = byte(trail ? .94 : .31 + .56*noise.noise(x*.096,z*.096));
        pixels[i++] = byte(.49 + .65*noise.noise(x*.12,z*.12+19));
        pixels[i++] = yard ? 255 : 0;
      }
    }
    const tex = new THREE.DataTexture(pixels,n,n);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    this.texture = tex;
  }

  at(x,z) {
    const n=this.n, s=n/(this.half*2), data=this.texture.image.data;
    const a=Math.max(0,Math.min(n-1.001,(x+this.half)*s-.5));
    const b=Math.max(0,Math.min(n-1.001,(z+this.half)*s-.5));
    const dx=a%1, dz=b%1, base=4*(Math.floor(b)*n+Math.floor(a));
    const channel = c => {
      const i=base+c, j=i+n*4;
      return ((1-dz)*(data[i]*(1-dx)+data[i+4]*dx)+dz*(data[j]*(1-dx)+data[j+4]*dx))/255;
    };
    if (channel(3)>.5) return 'concrete';
    const wet=channel(0);
    if (wet>.74) return 'puddle';
    if (wet>.59) return 'mud';
    if (channel(1)>.55) return 'gravel';
    return channel(2)>.51 ? 'needles' : 'moss';
  }
}
