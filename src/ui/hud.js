// Minimal HUD. Nothing lives on screen permanently except a faint dot.
//  - your loudness is a ring around the dot (with a dashed red line where screaming starts)
//  - stamina / stones / flares / your glow stick appear under the dot only when they change
//  - what you feel when you check a friend's pulse: a line under the prompt, for a few seconds
//  - time, generators, the current task and score "peek" in every minute, when the task changes,
//    and while Tab is held (tap top on touch)
//  - a hairline at the very top of the screen fills in five steps, one per running generator
//  - near something you can use: a short prompt under the dot, progress as a ring around it
// Only touches the DOM when values actually change.
import { Lens } from './lens.js';
import { settings } from '../core/storage.js';
import { t } from '../core/i18n.js';
import { CFG } from '../core/config.js';

const $ = (id) => document.getElementById(id);

export function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
export function fmtScore(n) {
  return Math.floor(n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ');
}

const RING_MIN = 7;
const RING_SPAN = 27;
const ringR = (u) => RING_MIN + RING_SPAN * Math.min(1.12, Math.max(0, u));

export class HUD {
  constructor() {
    this.el = $('hud');
    this.lens = new Lens($('lens'));
    this.dawn = $('dawnFill');
    this.peekEl = $('peek');
    this.peekTime = $('peekTime');
    this.peekSub = $('peekSub');
    this.peekGens = [...$('peekGens').children];
    this.peekTask = $('peekTask');
    this.useEl = $('use');
    this.useRing = $('useRing');
    this.cdRing = $('cdRing');
    this.tPing = $('tPing');
    this.noteEl = $('note');
    this.beaconEl = $('beacon');
    this.skipEl = $('skip');
    this.onNoteClose = null;
    this.noteEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.onNoteClose) this.onNoteClose();
    });
    this.stones = $('stones');
    this.flares = $('flares');
    this.glows = $('glows');
    this.torchBat = $('torchBat');
    this.torchFill = this.torchBat.querySelector('i');
    this.pulseEl = $('pulse');
    this.stamWrap = $('stam');
    this.stam = $('stamFill');
    this.cross = $('crosshair');
    this.noiseRing = $('noiseRing');
    this.screamRing = $('screamRing');
    this.ripple = $('ripple');
    this.alert = $('alert');
    this.hint = $('hint');
    this.intro = $('intro');
    this.popups = [];
    const pc = $('popups');
    for (let i = 0; i < 6; i++) {
      const d = document.createElement('div');
      d.className = 'popup';
      pc.appendChild(d);
      this.popups.push(d);
    }
    this.popIdx = 0;
    this.cache = {};
    this.hintKey = null;
    this.noteOpen = false; // a page found on a body owns the screen: nothing else may ask for a hand
    this.clock = 0;
    this.peekUntil = 0;
    this.stonesUntil = 0;
    this.flaresUntil = 0;
    this.glowsUntil = 0;
    this.pulseUntil = 0;
    this.lastMinute = -1;
    this.ringU = 0;
    this.taskUntil = 0;
  }

  show(on) {
    this.el.classList.toggle('hidden', !on);
    if (!on) {
      this.lens.clear();
      document.body.classList.remove('can-use', 'morning', 'note-open', 'can-carry', 'has-glow', 'carrying', 'holding', 'in-car');
      this.noteOpen = false;
      this.noteEl?.classList.remove('show');
    }
    if (on) {
      this.cache = {};
      this.lastMinute = -1;
      this.ringU = 0;
    }
  }

  _set(key, el, val) {
    if (this.cache[key] === val) return;
    this.cache[key] = val;
    el.textContent = val;
  }
  _cls(key, el, cls, on) {
    const k = key + ':' + cls;
    if (this.cache[k] === on) return;
    this.cache[k] = on;
    el.classList.toggle(cls, on);
  }

  // show time + score for a few seconds
  peek(sec = 3) {
    this.peekUntil = Math.max(this.peekUntil, this.clock + sec);
  }

  update(g, dt, peekHeld = false) {
    this.clock += dt;
    this.lens.update(dt,!!g.player.swimming,settings.scares==='reduced');
    const night = g.state !== 'morning' && g.state !== 'dusk';
    // hairline: one fifth per running generator
    const gens = g.objectives.count;
    const pv = (gens / 5).toFixed(2);
    if (this.cache.dawn !== pv) {
      this.cache.dawn = pv;
      this.dawn.style.transform = `scaleX(${pv})`;
    }
    // every survived minute, the time surfaces for a moment
    const minute = night ? Math.floor(g.time / 60) : -1;
    if (night && minute !== this.lastMinute) {
      if (this.lastMinute >= 0) this.peek(3.2);
      this.lastMinute = minute;
    }
    const show = false; // TAB is the animated wristwatch now; no automatic floating stats overlay.
    if (show) {
      this._set('pt', this.peekTime, fmtTime(g.time));
      const team = g.online ? ` · ${t('teamAlive').replace('{n}', g.livePlayers().length).replace('{m}', g.remotes.size + 1)}` : '';
      const calm = g.calmLeft ? Math.ceil(g.calmLeft()) : 0;
      const quiet = calm > 0 ? ` · ${t('calmLeft').replace('{s}', calm)}` : '';
      const car = g.escape && g.escape.power ? ` · ${t('aCarParts').replace('{n}', g.escape.count)}` : '';
      this._set('ps', this.peekSub, `${g.map === 'bog' ? t('l2Ch').replace('{n}', (g.level2?.i ?? 0) + 1) : `${t('generators')} ${gens}/5`}${car} · ${t('score')} ${fmtScore(g.score)} ×${g.mult.toFixed(1)}${team}${quiet}`);
      this._set('ptask', this.peekTask, g.objectives.taskText());
      if (this.cache.pg !== gens) {
        this.cache.pg = gens;
        this.peekGens.forEach((c, i) => c.classList.toggle('on', i < gens));
      }
    }
    this._cls('peek', this.peekEl, 'show', show);
    this._cls('task', this.peekTask, 'fresh', this.clock < this.taskUntil);

    // stones: only when the count changes (or while peeking)
    const st = g.player.stones;
    if (this.cache.stones !== st) {
      if (this.cache.stones !== undefined) this.stonesUntil = this.clock + 2.4;
      this.cache.stones = st;
      [...this.stones.children].forEach((c, i) => c.classList.toggle('on', i < st));
    }
    this._cls('stones', this.stones, 'show', show || this.clock < this.stonesUntil);
    // flare cartridges: the same, once you've found the gun
    const fl = g.player.flares | 0;
    if (this.cache.flares !== fl) {
      if (this.cache.flares !== undefined) this.flaresUntil = this.clock + 3;
      this.cache.flares = fl;
      [...this.flares.children].forEach((c, i) => c.classList.toggle('on', i < fl));
    }
    this._cls('flares', this.flares, 'show', !!g.player.hasFlare && (show || this.clock < this.flaresUntil));
    // your glow stick: a green pip while it's still in your pocket
    const gl = g.glows ? g.glows.count : 0;
    if (this.cache.glows !== gl) {
      this.cache.glows = gl;
      [...this.glows.children].forEach((c, i) => c.classList.toggle('on', i < gl));
    }
    this._cls('glows', this.glows, 'show', night && (show || this.clock < this.glowsUntil));
    // the flashlight's battery: while it's on (and a moment after), or with Tab
    const tc = g.torch;
    if (tc && tc.has) {
      const v = Math.round(tc.charge * 40) / 40;
      if (this.cache.torchV !== v) {
        this.cache.torchV = v;
        this.torchFill.style.transform = `scaleX(${v.toFixed(3)})`;
      }
      if (tc.on) this.torchUntil = this.clock + 2.5;
    }
    this._cls('torch', this.torchBat, 'show', !!(tc && tc.has) && (show || this.clock < (this.torchUntil || 0)));
    this._cls('torchLow', this.torchBat, 'low', !!(tc && tc.has) && tc.charge < 0.18);
    this._cls('pulse', this.pulseEl, 'show', this.clock < this.pulseUntil);

    // stamina: only while it isn't full
    const sp = g.player.stamina;
    const sv = Math.round(sp);
    if (this.cache.stam !== sv) {
      this.cache.stam = sv;
      this.stam.style.transform = `scaleX(${(sp / 100).toFixed(3)})`;
    }
    this._cls('stam', this.stamWrap, 'show', sp < 99.5);
    this._cls('stam', this.stamWrap, 'low', g.player.exhausted);
  }

  // the task changed: surface the peek for a while, task line highlighted
  task() {
    this.peek(5.5);
    this.taskUntil = this.clock + 5.5;
  }

  // the prompt under the dot. progress 0..1 draws a ring; active = it's something you can do now
  setUse(text, progress = 0, active = true, blocked = false) {
    if (this.noteOpen && text) text = null; // the page covers the prompt; it may not flash under it
    const key = text ? `${text}|${active}|${blocked}` : '';
    if (this.cache.use !== key) {
      this.cache.use = key;
      if (text) this.useEl.textContent = text;
      this.useEl.classList.toggle('show', !!text);
      this.useEl.classList.toggle('blocked', !!blocked);
      document.body.classList.toggle('can-use', !!text && active);
    }
    const pr = text ? Math.max(0, Math.min(1, progress)) : 0;
    const pv = pr.toFixed(3);
    if (this.cache.useP !== pv) {
      this.cache.useP = pv;
      const C = 2 * Math.PI * 13;
      this.useEl.style.setProperty('--done',pv);
      this.useRing.style.strokeDasharray = `${(C * pr).toFixed(2)} ${C.toFixed(2)}`;
      this.useRing.style.opacity = pr > 0.001 ? '1' : '0';
    }
  }

  // a note found on a body. null hides it
  showNote(kicker, text) {
    const el = this.noteEl;
    this.noteOpen = !!kicker;
    document.body.classList.toggle('note-open', this.noteOpen);
    if (!kicker) {
      el.classList.remove('show');
      // the page is gone: so is whatever it covered. The next frame asks again, from scratch.
      this.hintKey = null;
      this.hint.classList.remove('show');
      this.setUse(null);
      return;
    }
    // the page is on top: the "hold E" line and the hint must not peek out from under it
    this.hintKey = null;
    this.hint.classList.remove('show');
    this.setUse(null);
    this.useEl.classList.remove('show');
    document.body.classList.remove('can-use');
    el.querySelector('.k').textContent = kicker;
    el.querySelector('.t').textContent = text;
    el.querySelector('.f').textContent = t('noteClose');
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  // a radio beep: an amber tick on a ring around the dot, pointing where it came from
  // (kind 'med': red — the first-aid hut, while you carry someone)
  beacon(rel, dist, kind = '') {
    const el = this.beaconEl;
    el.classList.toggle('med', kind === 'med');
    el.classList.toggle('car', kind === 'car');
    el.style.setProperty('--a', `${rel.toFixed(3)}rad`);
    el.style.setProperty('--o', dist < 25 ? '1' : dist < 70 ? '0.8' : '0.55');
    el.classList.remove('go');
    void el.offsetWidth;
    el.classList.add('go');
  }

  // cls: how the hint reads — 'morning' for the walk before a dusk, 'intro' for the opening cut scene
  setSkip(on, cls = 'morning') {
    const key = on ? cls : '';
    if (this.cache.skip === key) return;
    this.cache.skip = key;
    this.skipEl.textContent = on ? t('skipHint') : '';
    document.body.classList.toggle('morning', on && cls === 'morning');
    document.body.classList.toggle('intro', on && cls === 'intro');
  }

  flashStones() {
    this.stonesUntil = this.clock + 2.4;
  }

  flashFlares() {
    this.flaresUntil = this.clock + 3;
  }

  flashGlows() {
    this.glowsUntil = this.clock + 3;
  }

  // what you felt on their neck (kind: ok / low / none)
  pulse(text, kind = 'ok') {
    const el = this.pulseEl;
    el.textContent = text;
    el.dataset.kind = kind;
    el.classList.remove('beat');
    void el.offsetWidth;
    el.classList.add('beat');
    this.pulseUntil = this.clock + 4.2;
    this.cache['pulse:show'] = undefined;
  }

  // loudness ring. u-space: 0 = silence, uT = where sound starts to echo, uS = scream.
  ring(dt, mic, chargeLoud, micOn) {
    let uT = 0.3;
    if (micOn && mic.screamDb > mic.floor) uT = Math.min(0.8, Math.max(0.05, (mic.trig - mic.floor) / (mic.screamDb - mic.floor)));
    const uS = 1; // the mic meter reads 1 at the scream line; a held SPACE reaches it at loudness SCREAM
    let u = micOn ? mic.meter : 0;
    if (chargeLoud > 0) u = Math.max(u, chargeLoud <= CFG.SCREAM ? uT + (chargeLoud / CFG.SCREAM) * (1 - uT) : 1 + ((chargeLoud - CFG.SCREAM) / (1 - CFG.SCREAM)) * 0.12);
    this.ringU = u > this.ringU ? u : Math.max(u, this.ringU - dt * 2.4);
    const v = this.ringU;
    const r = ringR(v).toFixed(1);
    if (this.cache.ringR !== r) {
      this.cache.ringR = r;
      this.noiseRing.setAttribute('r', r);
    }
    const sr = ringR(uS).toFixed(1);
    if (this.cache.scrR !== sr) {
      this.cache.scrR = sr;
      this.screamRing.setAttribute('r', sr);
    }
    const zone = v >= uS ? 's' : v >= uT ? 'e' : v > 0.09 ? 'q' : ''; // below 0.09: room noise, keep the dot alone
    if (this.cache.zone !== zone) {
      this.cache.zone = zone;
      this.cross.dataset.zone = zone;
    }
    this._cls('cross', this.cross, 'charging', chargeLoud > 0);
  }

  setMic() {
    /* the minimal HUD has no mic button; toggles are announced with a popup */
  }

  // the echo's short wait (SPACE / ECHO): a thin arc round the dot that runs out. k: 1 → 0
  cooldown(k) {
    const v = k > 0 ? k.toFixed(2) : '0';
    if (this.cache.cd === v) return;
    this.cache.cd = v;
    const C = 2 * Math.PI * 4.4;
    this.cdRing.style.strokeDasharray = `${(C * k).toFixed(2)} ${C.toFixed(2)}`;
    this._cls('cdOn', this.cross, 'cd', k > 0);
    if (this.tPing) this.tPing.style.setProperty('--cd', v);
  }

  // SPACE while the echo is still out: the arc flinches
  cooldownDeny() {
    this.cross.classList.remove('deny');
    void this.cross.offsetWidth;
    this.cross.classList.add('deny');
  }

  // (4.0) the echolocator is full again: the dot answers with one soft ring
  pingReady() {
    this.cross.classList.remove('ready');
    void this.cross.offsetWidth;
    this.cross.classList.add('ready');
    if (this.tPing) { this.tPing.classList.remove('ready'); void this.tPing.offsetWidth; this.tPing.classList.add('ready'); }
  }

  pulseCross() {
    this.ripple.classList.remove('go');
    void this.ripple.offsetWidth;
    this.ripple.classList.add('go');
  }

  popup(text, kind = '') {
    const d = this.popups[this.popIdx++ % this.popups.length];
    d.textContent = text;
    d.className = 'popup';
    void d.offsetWidth;
    d.className = 'popup show ' + kind;
  }

  flashAlert(text, kind = '', dur = 1.6) {
    this.alert.textContent = text;
    this.alert.dataset.text = text;
    this.alert.className = '';
    void this.alert.offsetWidth;
    this.alert.className = 'show ' + kind;
    this.alert.style.setProperty('--dur', dur + 's');
  }

  setHint(text) {
    if (this.noteOpen && text) return;
    if (this.hintKey === text) return;
    this.hintKey = text;
    if (!text) {
      this.hint.classList.remove('show');
      return;
    }
    this.hint.classList.remove('show');
    void this.hint.offsetWidth;
    this.hint.innerHTML = text;
    this.hint.classList.add('show');
  }

  setIntro(big, small) {
    if (!big) {
      this.intro.classList.remove('show');
      return;
    }
    this.intro.innerHTML = `<div class="big">${big}</div>${small ? `<div class="small">${small}</div>` : ''}`;
    this.intro.classList.add('show');
  }
}
