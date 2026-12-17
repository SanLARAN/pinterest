import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NEWS } from '../src/ui/news.js';
import { HUNT, FORMS, LOOT } from '../src/game/hunt.js';
import { bioStory, easeWheel } from '../src/launcher/showcase.js';
import { setLang } from '../src/core/i18n.js';

function replace(t, globals) {
  for (const [k,v] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(() => {
      if (original) Object.defineProperty(globalThis,k,original);
      else delete globalThis[k];
    });
  }
}

test('BIO HAZARD in both languages shows only local films, the current cooldowns, supplies and the new sign', t => {
  replace(t, {document:{ documentElement:{} }});
  const release = NEWS.find(n => n.v === '5.0n');
  for (const lang of ['en','ru']) {
    setLang(lang);
    const story = bioStory(8,{...release,...release[lang]},release.date,String);
    assert.ok(story.includes('id="release-8"'));
    assert.ok(story.includes('archon/sign.webp'));
    assert.deepEqual([...story.matchAll(/data-film="([^"]+)"/g)].map(m=>m[1]),['trailer',...FORMS]);
    assert.doesNotMatch(story,/https?:|undefined|\{n\}|\bln[A-Z]|\bhuntSkill/);
    for (const item of LOOT) assert.ok(story.includes('/hunt/'+item+'.png'));
    for (const seconds of HUNT.skills) assert.ok(story.includes('· '+seconds));
    assert.ok(story.includes(release[lang].items.at(-1)));
  }
  for (const id of ['trailer',...FORMS]) {
    const data = readFileSync(new URL('../public/archon/'+id+'.mp4',import.meta.url));
    assert.ok(data.includes('avc1') && data.includes('mp4a'));
    assert.ok(data.indexOf('moov')>0 && data.indexOf('moov')<data.indexOf('mdat'));
  }
});

test('one wheel notch finishes on a rounded display at 240 Hz and respects motion preferences', t => {
  let next, still=false;
  replace(t,{
    window:new EventTarget(), document:{documentElement:{classList:{contains:()=>still}}},
    requestAnimationFrame:fn=>{ next=fn; return 1; }, cancelAnimationFrame:()=>{ next=null; },
  });
  const view=Object.assign(new EventTarget(),{
    scrollTop:0,scrollHeight:1000,clientHeight:400,
    scrollTo({top}){this.scrollTop=Math.round(top);},
  });
  easeWheel(view);
  function wheel(deltaY) {
    return view.dispatchEvent(Object.assign(new Event('wheel',{cancelable:true}),{deltaY,deltaMode:0}));
  }
  function finish() {
    const start=performance.now();
    for(let i=1;i<=200 && next;i++){
      const tick=next; next=null; tick(start+i*1000/240);
    }
    assert.ok(!next);
  }
  assert.equal(wheel(320),false);
  finish();
  assert.equal(view.scrollTop,320);
  assert.equal(wheel(510),false);
  finish();
  assert.equal(view.scrollTop,600);
  assert.equal(wheel(-10),true);
  still=true;
  assert.equal(wheel(-320),true);
  assert.ok(!next);
});
