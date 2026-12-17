import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bindMotion } from '../src/ui/bioSign.js';
import { fraction, HuntPowers } from '../src/ui/huntPowers.js';
import { LOOT } from '../src/game/hunt.js';
import { t as word, setLang } from '../src/core/i18n.js';

test('a sign pauses offscreen and restores the lit poster when motion is disabled', t => {
  const calls = [];
  let visible = true, disabled = false, observe;
  const reduced = Object.assign(new EventTarget(), { matches: false });
  const doc = Object.assign(new EventTarget(), { hidden: false, body:{matches:()=>false}, querySelectorAll:()=>[] });
  const win = Object.assign(new EventTarget(), { matchMedia:()=>reduced });
  const globals = {
    window:win, document:doc,
    localStorage:{ getItem:()=>disabled?'off':'on' },
    MutationObserver:class {constructor(fn){observe=fn;} observe(){} disconnect(){}},
  };
  for (const [k,v] of Object.entries(globals)) {
    const saved=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(()=>{ if(saved)Object.defineProperty(globalThis,k,saved);else delete globalThis[k]; });
  }
  const vid={play:async()=>calls.push('play'),pause:()=>calls.push('pause'),load:()=>calls.push('poster')};
  const dispose=bindMotion(vid,{classList:{contains:()=>visible}});
  assert.equal(vid.muted,true);
  const change=()=>observe([{target:{getAttribute:()=>visible?'show':''},attributeName:'class',oldValue:visible?'':'show'}]);
  visible=false;change();
  disabled=true;win.dispatchEvent(new Event('archonmotion'));
  visible=true;change();
  disabled=false;win.dispatchEvent(new Event('storage'));
  doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));
  doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));
  reduced.matches=true;reduced.dispatchEvent(new Event('change'));
  assert.deepEqual(calls,['play','pause','pause','poster','play','pause','play','pause','poster']);
  dispose();
  reduced.matches=false;reduced.dispatchEvent(new Event('change'));
  assert.equal(calls.at(-1),'pause');
});

test('both title surfaces point at the same film and lit fallback',()=>{
  for (const file of ['index.html','launcher.html']) {
    const s=readFileSync(new URL('../'+file,import.meta.url),'utf8');
    assert.match(s,/<video[^>]*muted playsinline loop[^>]*poster="\.\/archon\/sign\.webp" src="\.\/archon\/sign\.webm"/);
  }
  const sign=readFileSync(new URL('../public/archon/sign.webm',import.meta.url));
  assert.equal(sign.readUInt32BE(),0x1a45dfa3);
  assert.ok(sign.includes('V_VP9'));
  const poster=readFileSync(new URL('../public/archon/sign.webp',import.meta.url));
  assert.ok(poster.includes('ALPH'));
  const video=readFileSync(new URL('../public/archon/trailer.mp4',import.meta.url));
  assert.ok(video.indexOf('moov')>0 && video.indexOf('moov')<video.indexOf('mdat'));
});

test('PNG silhouettes cover each action, supply and empty slot, recharge rises from zero',t=>{
  globalThis.document={documentElement:{}};
  t.after(()=>{delete globalThis.document;});
  for(const id of ['sense','lunge','howl','claw','morph','cache',...LOOT]){
    const png=readFileSync(new URL('../public/hunt/'+id+'.png',import.meta.url));
    assert.equal(png.toString('ascii',1,4),'PNG');
    assert.equal(png.readUInt32BE(16),256);
    assert.equal(png.readUInt32BE(20),256);
    assert.equal(png[25],6);
  }
  assert.deepEqual([16,12,8,4,0,-1].map(n=>fraction(n,16)),[0,.25,.5,.75,1,1]);
  const view={el:{style:{setProperty:(name,value)=>view[name]=value},classList:{toggle(){}}},images:[],key:{},name:{},extra:{},time:{}};
  HuntPowers.prototype.paint.call({slots:[view],touch:false},0,'morph',3.65,16,'R','Change');
  assert.equal(view['--empty'],'22.81%');
  assert.equal(view.time.textContent,'4');
  for(const lang of ['ru','en']){
    setLang(lang);
    assert.notEqual(word('huntFindCase'),'huntFindCase');
    assert.notEqual(word('huntFindCase'),word('huntEmpty'));
  }
});

test('only HUSH gets the green lens on its launcher and store actions',()=>{
  const html=readFileSync(new URL('../launcher.html',import.meta.url),'utf8');
  assert.deepEqual([...html.matchAll(/<button(?=[^>]*class="hush-lamp")[^>]*id="(\w+)"/g)].map(m=>m[1]),['lnPlay','storePlay']);
  const other=html.split('<section id="apps"')[1].split('</section>')[0];
  assert.ok(other.includes('Webify') && other.includes('Justify'));
  assert.doesNotMatch(other,/hush-lamp/);
  const lens=['0000','0006','0024'].map(id=>{
    const data=readFileSync(new URL('../public/archon/lens-'+id+'.webp',import.meta.url));
    assert.equal(data.toString('ascii',8,12),'WEBP');
    return data;
  });
  assert.ok(!lens[0].equals(lens[1]) && !lens[1].equals(lens[2]));
});

test('the Archon shortcut and loading animation share a transparent anchor',()=>{
  const svg=readFileSync(new URL('../public/archon/archon.svg',import.meta.url),'utf8');
  assert.equal((svg.match(/fill="/g)||[]).length,1);
  assert.doesNotMatch(svg,/<rect|background|<image/);
  const html=readFileSync(new URL('../launcher.html',import.meta.url),'utf8');
  assert.ok(html.includes('id="boot"'));
  assert.equal((html.match(/<img[^>]+src="\.\/archon\/archon.svg"/g)||[]).length,2);
});
