// A slow front crosses the canopy. Only the pressure changes are shared by
// both ears. The eddies on each side have different timing and resonances.
// Render once at 12 kHz (the upper layer rolls off below 2 kHz).
export function forestWind(ctx, random = Math.random) {
  const rate = 12000, length = rate * 41, overlap = rate;
  const buffer = ctx.createBuffer(2, length, rate);
  const knots = Array.from({length: 17}, () => random() ** 2);
  // Even a quiet seed needs a lull and a distant gust.
  knots[2] = .06;
  knots[5] = .94;
  knots[12] = .85;
  function pressure(t) {
    const x = t * knots.length / 41;
    const i = Math.floor(x), u = x - i;
    const a = knots[i % knots.length], b = knots[(i+1) % knots.length];
    return a + (b-a)*u*u*(3-2*u);
  }
  for (let side=0; side<2; side++) {
    const out = buffer.getChannelData(side);
    let low=0, band=0, top=0, ripple=0, dark=0, soft=0;
    let force, body, branch;
    for (let i=0; i<length+overlap; i++) {
      if (!(i % 48)) {
        const t = i/rate;
        force = .72*pressure(t + (1-side)*.47) + .28*pressure(t*3 + side*2.7);
        body = .064 + .069*force + .009*side;
        branch = .21 + .15*force + .043*side;
      }
      // Two damped resonances. The brighter one only opens on stronger gusts.
      low += body*band;
      band += body*(random()*2-1-low-.82*band);
      top += branch*ripple;
      ripple += branch*(random()*2-1-top-.59*ripple);
      dark += .39*(band*(.031+.100*force) + ripple*.021*force*force - dark);
      soft += .39*(dark-soft);
      if (i<length) out[i]=soft;
      else {
        const j=i-length, u=j/overlap;
        out[j]=soft*Math.sqrt(1-u)+out[j]*Math.sqrt(u);
      }
    }
  }
  return buffer;
}
