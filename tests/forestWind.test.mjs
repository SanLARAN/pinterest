import test from 'node:test';
import assert from 'node:assert/strict';
import { forestWind } from '../src/audio/wind.js';

test('forest canopy has quiet gaps, stereo motion and no bright noise floor or loop click', () => {
  let seed=932;
  const {0:left,1:right}=forestWind({
    createBuffer(channels,length,hz) {
      assert.equal(channels,2);
      assert.equal(hz,12000);
      assert.equal(length,41*hz);
      const data=[new Float32Array(length),new Float32Array(length)];
      return {getChannelData:i=>data[i],0:data[0],1:data[1]};
    }
  },()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  assert.notDeepEqual(left.subarray(0,100),right.subarray(0,100));
  for (const data of [left,right]) {
    const power=new Float64Array(41);
    let delta=0, energy=0;
    for (let i=0;i<data.length;i++) {
      const sample=data[i];
      assert.ok(Math.abs(sample)<.16);
      power[Math.floor(i/12000)] += sample**2;
      energy+=sample**2;
      delta+=(sample-data[i?i-1:data.length-1])**2;
    }
    assert.ok(Math.max(...power)>4*Math.min(...power));
    assert.ok(energy/data.length>1e-5 && delta/energy<.11);
    assert.ok(Math.abs(data[0]-data.at(-1))<.012);
  }
});

test('only a successful starter pull skips the sputter, for flags and stroke strengths', async () => {
  const { AudioEngine } = await import('../src/audio/audio.js');
  const pull = strength => {
    const bursts=[];
    const rig={ready:true,now:0,_panner:()=>({connect(){}}),_noiseBurst:(t,args)=>bursts.push(args)};
    AudioEngine.prototype.cordPull.call(rig,0,0,0,strength);
    return bursts.filter(b=>b.type==='lowpass').length;
  };
  for (const miss of [undefined,false,.6]) assert.equal(pull(miss),4);
  for (const hit of [true,1]) assert.equal(pull(hit),0);
});
