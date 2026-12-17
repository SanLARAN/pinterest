// 5.0l retains the launch/skip contract of 3.1q, with the owner's MP4 as clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
class Element {
  classList = { add() {}, remove() {} };
  append() {}
  appendChild() {}
  removeAttribute(k) { delete this[k]; }
  load() { this.released=true; }
  remove() { this.removed=true; }
  pause() { this.paused=true; }
  currentTime = 0;
  play() { return Promise.resolve(); }
}
globalThis.document = {body:new Element(), documentElement:new Element(), createElement:()=>new Element(), baseURI:'http://localhost/play/'};
globalThis.window = {location:{search:''}};
const { Splash, SPLASH_SRC } = await import('../src/ui/splash.js');
const { t, setLang } = await import('../src/core/i18n.js');

test('packaged film resolves under /play and releases its audio exactly once', async ()=>{
  assert.equal(readFileSync(new URL('../public/'+SPLASH_SRC,import.meta.url)).toString('ascii',4,8),'ftyp');
  const film=new Splash();
  let calls=0;
  film.begin(()=>calls++);
  const v=film.video;
  await Promise.resolve();
  assert.equal(v.src,'http://localhost/play/video/teaser.mp4');
  assert.equal(film.state,'run');
  v.onended();
  assert.ok(v.paused && v.released);
  assert.equal(film.input({}),false);
  assert.equal(calls,1);
});

test('gesture starts the soundtrack at zero, repeated keys do not skip, errors and stalls exit', async ()=>{
  let allow=false;
  Element.prototype.play=async()=>{if(!allow) throw {name:'NotAllowedError'};};
  for(const reason of ['skip','error','timeout']) {
    const s=new Splash();
    let done=0;
    allow=false;
    s.begin(()=>done++);
    await Promise.resolve();
    assert.equal(s.state,'gate');
    s.update(18);
    assert.equal(done,0);
    allow=true;
    s.input({code:'Space'});
    await Promise.resolve();
    assert.equal(s.state,'run');
    s.input({repeat:true});
    assert.equal(done,0);
    if(reason==='skip') s.input({code:'Escape'});
    if(reason==='error') s.video.onerror();
    if(reason==='timeout') s.update(9);
    assert.equal(done,1);
  }
  for(const lang of ['ru','en']) {
    setLang(lang);
    for(const k of ['splashGate','splashSkip']) assert.notEqual(t(k),k);
  }
  setLang('ru');
});

test('main: once a launch, before the menu; never for an invite, a debug start or a test-driven browser', () => {
  const m = src('src/main.js');
  assert.match(m, /if \(wantSplash\(\)\) \{[\s\S]*?state = 'splash';[\s\S]*?splash\.begin\(enterMenu\);[\s\S]*?\} else enterMenu\(\);/);
  assert.match(m, /sessionStorage\.setItem\('hush\.splash', '1'\)/);
  assert.match(m, /DEBUG\.nosplash \|\| DEBUG\.range \|\| DEBUG\.autostart/);
  assert.match(m, /navigator\.webdriver/);
  assert.match(m, /\} else if \(state === 'splash'\) \{\s+splash\.update\(rawDt\);/);
  assert.match(m, /if \(state !== 'splash'\) handleEvents\(events\);/);
});
