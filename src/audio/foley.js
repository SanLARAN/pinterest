// Bake individual grains into one short mono buffer per variation instead of
// scheduling dozens of Web Audio nodes on every remote and local stride.
const modes = {
  moss: [270, 950, 13, .10], needles: [590, 4800, 49, .19],
  gravel: [830, 3600, 31, .29], concrete: [1700, 2900, 7, .19],
  plank: [780, 2080, 10, .16], mud: [340, 900, 20, .15],
  puddle: [630, 2480, 37, .16], blood: [370, 1500, 29, .21],
};

export function bootBuffer(ctx, surface, random = Math.random) {
  const hz=ctx.sampleRate;
  const buffer=ctx.createBuffer(1,Math.ceil(hz*.43),hz);
  const a=buffer.getChannelData(0);
  const [sole, top, grains, amount]=modes[surface] || modes.moss;
  const liquid=surface==='puddle' || surface==='blood' || surface==='mud';
  const hard=surface==='concrete' || surface==='plank';
  function grain(at,f,seconds,gain,tone=0,bend=0) {
    const start=Math.floor(at*hz), n=Math.min(a.length-start,Math.floor(hz*seconds));
    const low=1-Math.exp(-6.283*f/hz), high=low*.26;
    let lp=0, floor=0, phase=0;
    for(let i=0;i<n;i++) {
      const t=i/n;
      lp+=low*((random()*2-1)-lp);
      floor+=high*(lp-floor);
      phase+=6.283*f*(1+bend*t)/hz;
      const v=(lp-floor)*(1-tone)+tone*Math.sin(phase);
      a[start+i]+=gain*v*(1-t)**3*Math.min(1,i/(.0012*hz));
    }
  }
  const roll=.071+random()*.048;
  grain(0,sole,.147,liquid ? .8:1.04);
  grain(.003,hard?133:91,.16,.29,.74,-.64);
  grain(roll,sole*.82,.206,liquid ? .64:.84);
  grain(roll+.014,1820,.177,.14); // cuff
  if(hard) {
    grain(.004,surface==='plank'?219:326,.18,.17,.89,-.06);
    grain(.008,surface==='plank'?571:888,.101,.078,.97,-.02);
  }
  for(let i=0;i<grains;i++) {
    const t=random(), hz0=top*(.31+random());
    grain((i%2 ? roll : 0)+t*t*.108,hz0,.013+random()*.048,amount*(1.2-t*.56));
    if(liquid && i%4===0) grain(roll+t*.156,hz0*.41,.048,.077,.69,1.58);
  }
  if(liquid) grain(roll+.099,366,.199,.64,.066,.72); // suction as the boot releases
  if(surface==='needles') grain(roll*.73,3420,.019,.24);
  let peak=0;
  for(const sample of a) peak=Math.max(peak,Math.abs(sample));
  const scale=.8/Math.max(.15,peak);
  for(let i=0;i<a.length;i++) a[i]*=scale;
  return buffer;
}

// Inverse rotation into the same 7 x 5.5 m footprint as lm_cabin.
export function shelterAt(landmarks, x, z) {
  for(const L of landmarks || []) {
    if(!L.id.startsWith('cabin')) continue;
    const dx=x-L.x, dz=z-L.z;
    if(Math.abs(dx)>5 || Math.abs(dz)>5) continue;
    const c=Math.cos(L.ry || 0), s=Math.sin(L.ry || 0);
    const inside=Math.min(3.5-Math.abs(dx*c-dz*s),2.75-Math.abs(dx*s+dz*c));
    return Math.max(0,Math.min(1,inside+.5));
  }
  return 0;
}
