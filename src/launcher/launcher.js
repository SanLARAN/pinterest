// Archon is served from the same origin as HUSH. The desktop bridge is optional.
import { mountLamp } from './hushLamp.js';
import { updateFriends } from './community.js';
import { bindMotion } from '../ui/bioSign.js';
import '@fontsource/jetbrains-mono/cyrillic-400.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/cyrillic-700.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import './launcher.css';
import { t, setLang, getLang } from '../core/i18n.js';
import { refreshScope } from '../core/persistence.js';
import { settings, saveSettings, reloadStorageState } from '../core/storage.js';
import { NEWS } from '../ui/news.js';

setLang(settings.lang);
const $ = (id) => document.getElementById(id);
const fill = (s, vars) => Object.entries(vars).reduce((a, [k, v]) => a.replaceAll(`{${k}}`, String(v)), s);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mb = (bytes) => Math.max(1, Math.round((bytes || 0) / 1048576));

// ---------------------------------------------------------------- the bridge (or a pretend one)
const real = globalThis.hushLauncher || null;
const demoPhase = !real ? new URLSearchParams(location.search).get('demo') : null;
const demo = {
  state: async () => ({
    phase: demoPhase || 'latest', mode: 'nsis', game: '1.0.214', latest: '1.0.215', latestGame: NEWS[0]?.v || '', progress: 0.42, size: 7318189,
    error: 'HTTP 503', checkedAt: Date.now() - 120000,
    shell: demoPhase === 'shell' ? { phase: 'downloading', progress: 0.31, size: 118 * 1048576 } : { phase: 'none' },
  }),
  onState: () => () => {},
  prefs: async () => ({ autoplay: false, fullscreen: false, returnToLauncher: true }),
  info: async () => ({ mode: 'nsis', installDir: 'D:\\Games\\HUSH', dataDir: 'C:\\Users\\player\\AppData\\Roaming\\HUSH', shell: '1.0.214', electron: '45.0.0', canUninstall: true }),
  setPref: async () => true, play: async () => ({ waiting: demoPhase === 'downloading' }), retry: async () => ({}), applyShell: async () => true, open: async () => true, win: async () => true,
  repair: async () => ({ phase: 'latest' }), uninstall: async () => true,
};
const api = real || (demoPhase ? demo : null);

let waitingToPlay = false;
let last = null;
let info = null;
let repairing = false;

// ---------------------------------------------------------------- the words (again on a language switch)
function applyWords() {
  document.documentElement.lang = getLang();
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const b of document.querySelectorAll('[data-label]')) {
    b.title = t(b.dataset.label);
    b.setAttribute('aria-label', b.title);
  }
  showProfile();
  syncMotion();
  for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-checked', String(b.dataset.lang === getLang()));
  renderNews();
  renderInfo();
  if (last) render(last);
}

// ---------------------------------------------------------------- what's new (from the build this page belongs to)
function renderNews() {
  const lang = getLang() === 'en' ? 'en' : 'ru';
  const records = NEWS.map(n => ({...n, ...(n[lang] || n.ru)}));
  const articles = records.map((n,i) => {
    const date=esc((n.date||'').split('-').reverse().join('.'));
    const items = n.items.map(item => '<li>'+esc(item)+'</li>').join('');
    return `<article id="release-${i}" class="story${n.major?' lead':''}">
      <header>${n.major ? '<img alt="" src="./archon/'+esc(n.art||'banner')+'.webp">' : ''}
        <small>${n.major ? esc(t('lnMajor'))+' · ' : ''}${esc(n.v)} <time>${date}</time></small>
        <h3>${esc(n.title)}</h3>
        ${n.summary?'<span>'+esc(t(n.summary))+'</span>':''}
      </header><ul>${items}</ul></article>`;
  }).join('');
  $('cards').innerHTML = articles;
  $('jump').replaceChildren(new Option(t('lnGoVersion'),''),...records.map((n,i)=>new Option(n.v+'  ·  '+n.title,i)));
  // Both entry points show the same continuous chronology.
  $('lnNewsList').innerHTML=articles.replaceAll('id="release-','id="modal-release-');
}
$('jump').onchange=e=>{
  if (e.target.value) $('release-'+e.target.value).scrollIntoView({block:'start'});
  e.target.value='';
};

// ---------------------------------------------------------------- the state: ИГРАТЬ and the line under it
function clock(ms) {
  try { return new Date(ms).toLocaleTimeString(getLang() === 'en' ? 'en-GB' : 'ru-RU', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}

function render(s) {
  last = s;
  const play = $('lnPlay');
  const pct = Math.round((s.progress || 0) * 100);
  const downloading = s.phase === 'downloading';
  document.querySelector('.brand').classList.toggle('loading',downloading || s.phase === 'checking');
  const busy = downloading && waitingToPlay;
  const running = s.phase === 'playing';
  play.style.setProperty('--p', downloading ? String(s.progress || 0) : '0');
  play.classList.toggle('busy', busy);
  play.classList.toggle('running', running);
  play.disabled = $('storePlay').disabled = busy || running;
  $('lnPlayText').textContent = busy ? fill(t('lnUpdatingBtn'), { p: pct }) : running ? t('lnPlaying') : t('lnStart');

  const line = $('lnLine');
  const warn = s.phase === 'error' || s.phase === 'offline';
  line.className = warn ? 'warn' : '';
  line.textContent = {
    idle: t('lnInstalled'), incompatible: t('lnLegacy'), browser: t('lnBrowserLink'), dev: t('lnDev'), checking: t('lnChecking'),
    latest: s.checkedAt ? fill(t('lnLatestAt'), { t: clock(s.checkedAt) }) : t('lnLatest'),
    downloading: s.size ? fill(t('lnDownloadingMb'), { v: s.latestGame || s.latest || '', p: pct, mb: mb(s.size) }) : fill(t('lnDownloading'), { v: s.latestGame || s.latest || '', p: pct }),
    ready: fill(t('lnReady'), { v: s.latestGame || s.game }),
    offline: t('lnOffline'), error: fill(t('lnError'), { e: s.error || '?' }), playing: t('lnPlaying'),
  }[s.phase] ?? '';
  const dot = document.querySelector('.ln-dot');
  dot.className = `ln-dot ${downloading || s.phase === 'checking' ? 'busy' : warn ? 'warn' : ['latest', 'ready','idle','incompatible'].includes(s.phase) ? 'ok' : ''}`;
  $('lnRetry').hidden = !warn;
  $('lnCheck').hidden = !['latest', 'ready','idle','incompatible'].includes(s.phase);
  $('lnPlayNow').hidden = !busy;

  // the shell's own update: quiet, it installs when you quit
  const sh = s.shell || { phase: 'none' };
  document.querySelector('.ln-shell').hidden = sh.phase === 'none';
  $('lnShellLine').textContent = sh.phase === 'downloading' ? fill(t('lnShellGet'), { mb: mb(sh.size), p: Math.round((sh.progress || 0) * 100) })
    : sh.phase === 'ready' ? t('lnShellReady') : sh.phase === 'error' ? fill(t('lnShellError'), { e: sh.error || '?' }) : '';
  $('lnShellApply').hidden = sh.phase !== 'ready';
  $('edition').textContent = NEWS[0].v;
  $('lnVer').textContent = fill(t('lnVersion'), { g: NEWS[0]?.v || '', v: s.game || '—' });

  $('lnRepair').disabled = repairing || downloading || s.phase === 'checking' || running;
  $('lnUninstall').disabled = running;
}

// ---------------------------------------------------------------- settings: where it lives, and what it can do there
function renderInfo() {
  const has = !!info;
  for (const el of document.querySelectorAll('[data-needs="info"]')) el.hidden = !has;
  $('lnOldShell').hidden = has || !api;
  if (!has) return;
  $('lnInstallDir').textContent = info.installDir;
  $('lnInstallDir').title = info.installDir;
  $('lnDataDir').textContent = info.dataDir;
  $('lnDataDir').title = info.dataDir;
  $('lnUninstall').hidden = !info.canUninstall;
  $('lnAbout').textContent = fill(t(info.mode === 'portable' ? 'lnAboutPortable' : 'lnAbout'), { g: NEWS[0]?.v || '', v: info.shell, e: info.electron });
}

async function start() {
  applyWords();
  document.querySelector('.win').hidden = !api;
  $('quickAdd').hidden = $('linkApp').hidden = !api?.library;
  document.querySelector('.social').hidden = !api?.logify && !api?.friends;
  $('friends').hidden = !api?.friends;
  if (api?.library) void library();
  $('nativePrefs').hidden = $('files').hidden = !api;
  $('addGame').hidden = !api?.library;
  for (const video of [$('forest'),$('sign')]) bindMotion(video);
  mountLamp($('lnPlay'));
  mountLamp($('storePlay'));
  if (!api) { render({ phase: 'browser' }); return; }
  if (!api.logify && real) {
    for (const id of ['autoCheck','gameSize']) $(id).closest('label').hidden = true;
  }
  if (api.logify) void auth('state');
  render(await api.state());
  api.onState((s) => {
    if (waitingToPlay && s.phase !== 'downloading') waitingToPlay = false; // (the shell starts the game itself)
    if (repairing && !['checking', 'downloading'].includes(s.phase)) {
      repairing = false;
      $('lnFilesNote').className = 'ln-note';
      $('lnFilesNote').textContent = t(s.phase === 'ready' ? 'lnRepairDone' : 'lnBundled');
    }
    render(s);
  });
  const p = await api.prefs();
  $('autoCheck').checked = p.autoCheck !== false;
  $('gameSize').value = p.gameSize || 'auto';
  $('lnAuto').checked = !!p.autoplay;
  $('lnFull').checked = !!p.fullscreen;
  $('gameSize').disabled = !!p.fullscreen;
  $('lnBack').checked = p.returnToLauncher !== false;
  if (typeof api.info === 'function') {
    try { info = await api.info(); } catch { info = null; }
  }
  renderInfo();
  if (last) render(last);
}

// ---------------------------------------------------------------- the controls
$('lnPlay').addEventListener('click', async () => {
  if (!api) { location.assign('./'); return; }
  const r = await api.play(false);
  if (r && r.waiting) { waitingToPlay = true; if (last) render(last); }
});
$('lnPlayNow').addEventListener('click', () => api?.play(true));
$('lnRetry').addEventListener('click', () => api?.retry());
$('lnCheck').addEventListener('click', () => api?.retry());
$('lnShellApply').addEventListener('click', () => api?.applyShell());
$('lnAuto').addEventListener('change', (e) => api?.setPref('autoplay', e.target.checked));
$('lnFull').addEventListener('change', (e) => api?.setPref('fullscreen', e.target.checked));
$('lnBack').addEventListener('change', (e) => api?.setPref('returnToLauncher', e.target.checked));
for (const b of document.querySelectorAll('[data-open]')) b.addEventListener('click', () => api?.open(b.dataset.open));
for (const b of document.querySelectorAll('[data-win]')) b.addEventListener('click', () => api?.win(b.dataset.win));

// The last match may have changed profiles or graphics settings.
document.addEventListener('visibilitychange',()=>{
  if (!real || document.hidden) return;
  refreshScope();
  reloadStorageState();
  if (settings.lang !== getLang()) {
    setLang(settings.lang);
    applyWords();
  }
});
for (const b of document.querySelectorAll('[data-lang]')) {
  b.addEventListener('click', () => {
    if (b.dataset.lang === getLang()) return;
    refreshScope();
    reloadStorageState();
    settings.lang = b.dataset.lang;
    saveSettings();
    setLang(settings.lang);
    applyWords();
  });
}

$('lnRepair').addEventListener('click', async () => {
  if (!api?.repair) return;
  repairing = true;
  const note = $('lnFilesNote');
  note.className = 'ln-note';
  note.textContent = t('lnRepairing');
  if (last) render(last);
  const r = await api.repair();
  if (r && r.error === 'playing') {
    repairing = false;
    note.className = 'ln-note warn';
    note.textContent = t('lnRepairPlaying');
  }
  if (r && r.phase && !['checking', 'downloading'].includes(r.phase)) {
    repairing = false;
    note.textContent = t(r.phase === 'ready' ? 'lnRepairDone' : 'lnBundled');
  }
  if (last) render(last);
});

// «удалить игру»: one question here, then electron-builder's uninstaller takes over (and asks about the saves)
const confirmBox = $('lnConfirm');
let confirmFrom = null;
function toggleConfirm(open) {
  confirmBox.hidden = !open;
  for (const section of $('panel').children) if (section !== confirmBox) section.inert = open;
}
function closeConfirm() { toggleConfirm(false); confirmFrom?.focus(); }
$('lnUninstall').addEventListener('click', () => {
  confirmFrom = $('lnUninstall');
  toggleConfirm(true);
  $('lnConfirmNo').focus();
});
$('lnConfirmNo').addEventListener('click', closeConfirm);
confirmBox.addEventListener('click', (e) => { if (e.target === confirmBox) closeConfirm(); });
$('lnConfirmYes').addEventListener('click', async () => {
  const ok = await api?.uninstall?.();
  closeConfirm();
  if (!ok) { $('lnFilesNote').className = 'ln-note warn'; $('lnFilesNote').textContent = t('lnUninstallFail'); }
});

// the tabs: click, or ←/→ between them (the usual tablist keys)
const tabs = [...document.querySelectorAll('.ln-tabs [role="tab"]')];
function selectTab(tab, focus) {
  for (const x of tabs) {
    const on = x === tab;
    x.setAttribute('aria-selected', String(on));
    x.tabIndex = on ? 0 : -1;
    $(x.getAttribute('aria-controls')).hidden = !on;
  }
  $('panel').setAttribute('aria-labelledby', tab.id);
  if (focus) tab.focus();
}
for (const tab of tabs) {
  tab.addEventListener('click', () => selectTab(tab, false));
  tab.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = tabs.indexOf(tab);
    selectTab(tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length], true);
  });
}

addEventListener('keydown', (e) => {
  if (!confirmBox.hidden) {
    if (e.key === 'Escape') { e.preventDefault(); closeConfirm(); }
    if (e.key === 'Tab') { // keep the focus inside the question
      const keys = [$('lnConfirmNo'), $('lnConfirmYes')];
      const i = keys.indexOf(document.activeElement);
      e.preventDefault();
      keys[(i + (e.shiftKey ? keys.length - 1 : 1)) % keys.length].focus();
    }
    return;
  }
  if (!document.querySelector('dialog[open]') && (e.key === 'Enter' || e.key === ' ') && document.activeElement === document.body && !$('lnPlay').disabled) $('lnPlay').click();
});

for (const modal of document.querySelectorAll('dialog')) {
  modal.querySelector('.dismiss').onclick = () => modal.close();
  modal.addEventListener('click', e => {
    if (e.target === modal) {
      const {top,right,bottom,left} = modal.getBoundingClientRect();
      if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) modal.close();
    }
  });
  modal.addEventListener('cancel', e => {
    if (!confirmBox.hidden) { e.preventDefault(); closeConfirm(); }
  });
}
$('settings').onclick = () => {
  selectTab($('lnTabSettings'), false);
  $('panel').showModal();
  $('lnTabSettings').focus();
  $('lnPaneSettings').scrollTop = 0;
};
$('autoCheck').onchange = e => api?.setPref('autoCheck',e.target.checked);
$('gameSize').onchange = e => api?.setPref('gameSize',e.target.value);
$('lnFull').addEventListener('change', () => { $('gameSize').disabled = $('lnFull').checked; });
const system = matchMedia('(prefers-reduced-motion: reduce)');
function syncMotion() {
  let active = !system.matches;
  try { active &&= localStorage.getItem('archon.motion') !== 'off'; } catch { /* private window */ }
  $('motion').checked = active;
  document.documentElement.classList.toggle('still',!active);
  $('motion').disabled = system.matches;
  $('motionHint').textContent = t(system.matches?'lnSystem':'lnMotionHint');
  $('pause').hidden = system.matches;
  $('pause').title = t(active?'lnStill':'lnAnimate');
  $('pause').setAttribute('aria-label',$('pause').title);
  $('pause').querySelector('path').setAttribute('d',active?'M8 5V19M16 5V19':'M6 4V20L19 12Z');
}
function motion(active) {
  try { localStorage.setItem('archon.motion', active?'on':'off'); } catch { syncMotion(); return; }
  syncMotion();
  window.dispatchEvent(new Event('archonmotion'));
}
$('motion').onchange = e => motion(e.target.checked);
$('pause').onclick = () => motion(!$('motion').checked);
system.addEventListener('change',syncMotion);
addEventListener('storage',syncMotion);

let profile = {}, timer, serial = 0;
const avatar = $('account').querySelector('.avatar');
const placeholder = avatar.firstElementChild;
function showProfile() {
  const {pending,user,code,error,available} = profile;
  const message = {missing:'lnMissing',denied:'lnDenied',timeout:'lnTimeout',storage:'lnStorage'}[error];
  $('account').hidden = !api?.logify;
  $('account').disabled = !!(profile.pending && !code);
  $('userTitle').textContent = user?.name || (pending ? 'Logify' : t('lnGuest'));
  $('accountName').textContent = user ? (user.handle || 'Logify') : pending ? code : t('lnLogin');
  updateFriends(user?.id || null);
  if (user?.photo && avatar.firstElementChild === placeholder) {
    const el = document.createElement(user.photo.startsWith('data:video/')?'video':'img');
    el.alt = '';
    el.src = user.photo;
    if (el.tagName === 'VIDEO') { el.muted = true; el.loop = true; el.autoplay = !system.matches; }
    avatar.replaceChildren(el);
  } else if (!user?.photo) avatar.replaceChildren(placeholder);
  $('code').hidden = !pending;
  $('code').textContent = code || '';
  $('signInName').textContent = user ? [user.name,user.handle].filter(Boolean).join(' · ') : '';
  $('authNote').textContent = t(pending?'lnCode':message || (error?'lnAuthFail':available===false&&!user?'lnMissing':'lnLocal'));
  $('authAction').textContent = t(pending?'lnCancel':user?'lnOut':'lnLogin');
}
async function auth(action) {
  clearTimeout(timer);
  const request = ++serial;
  $('authAction').disabled = action !== 'state';
  let result;
  try { result = await api.logify(action); } catch { /* bridge closed */ }
  if (request !== serial) return;
  if (action === 'login' && result?.pending && !$('auth').open) return auth('cancel');
  profile = result || {error:'unavailable'};
  $('authAction').disabled = false;
  showProfile();
  if (profile.pending) timer = setTimeout(()=>auth('state'),500);
}
$('account').onclick = () => {
  $('auth').showModal();
  void auth('state');
};
$('authAction').onclick = () => auth(profile.pending?'cancel':profile.user?'logout':'login');
$('auth').addEventListener('close', () => { if (profile.pending) void auth('cancel'); });

let installed = [];
async function library(action='list', id) {
  if (!api?.library) return;
  $('shelf').setAttribute('aria-busy','true');
  let result;
  try { result=await api.library(action,id); } catch { /* unavailable */ }
  $('shelf').removeAttribute('aria-busy');
  const error=result?.error;
  $('libraryNote').textContent = t(error==='storage' ? 'lnStorage' : error||!result ? 'lnGameFail':'lnGameHelp');
  if (!result) return;
  installed=result.games;
  $('games').replaceChildren();
  $('railGames').replaceChildren();
  updateProducts();
  if (error && !$('shelf').open && !$('market').open) $('shelf').showModal();
  if ($('market').open) $('storeNote').textContent=error ? $('libraryNote').textContent : '';
  for (const game of result.games) {
    const row=document.createElement('div'), play=document.createElement('button'), remove=document.createElement('button');
    const icon=new Image();
    icon.alt='';
    icon.src=game.icon || './archon/archon.svg';
    play.append(icon, document.createTextNode(game.name));
    play.title=t('lnPlay')+' · '+game.name;
    play.onclick=()=>library('play',game.id);
    remove.textContent='×';
    remove.title=t('lnDelete')+' · '+game.name;
    remove.setAttribute('aria-label',remove.title);
    remove.onclick=()=>library('remove',game.id);
    const shortcut=play.cloneNode(true);
    shortcut.onclick=play.onclick;
    $('railGames').append(shortcut);
    row.append(play,remove);
    $('games').append(row);
  }
}
$('library').onclick=()=>{ $('shelf').showModal(); void library(); };
$('addGame').onclick=$('quickAdd').onclick=$('linkApp').onclick=()=>library('add');
$('home').onclick=$('hush').onclick=()=>{
  $('shelf').close();
  document.querySelector('main').scrollTop=0;
  $('lnPlay').focus({preventScroll:true});
};
$('friends').onclick=$('inbox').onclick=$('showRoster').onclick=async()=>{
  $('friendSheet').close();
  const r=await api?.friends?.();
  if (r?.waiting) { waitingToPlay=true; if (last) render(last); }
};
$('store').onclick=()=>{
  updateProducts();
  $('storeNote').textContent='';
  $('market').showModal();
};
$('storePlay').onclick=()=>{
  $('market').close();
  document.querySelector('main').scrollTop=0;
  $('lnPlay').click();
};
for (const tab of document.querySelectorAll('[data-group]')) tab.onclick=()=>{
  for (const b of document.querySelectorAll('[data-group]')) {
    b.setAttribute('aria-pressed',String(tab===b));
    $(b.dataset.group).hidden=tab!==b;
  }
  $('storeNote').textContent='';
};
function updateProducts() {
  for (const b of document.querySelectorAll('[data-product]')) {
    const product=b.dataset.product;
    const game=installed.find(g=>g.name.toLowerCase()===product);
    b.textContent=t(game?'lnRun':'lnGet');
    b.onclick=async()=>{
      if (game) return library('play',game.id);
      if (api?.open) {
        if (!await api.open(product)) $('storeNote').textContent=t('lnOpenError');
        return;
      }
      const repo=product==='webify'?'Webify':'Justify';
      window.open('https://github.com/SanLARAN/'+repo+'/releases/latest','_blank','noopener,noreferrer');
    };
  }
}

// The anchor covers the first paint. A slow or offline updater cannot block Play.
const boot=$('boot');
function reveal() {
  boot.classList.add('ready');
  setTimeout(()=>boot.remove(),420);
}
const started=performance.now();
Promise.race([start(),new Promise(resolve=>setTimeout(resolve,2200))]).finally(()=>{
  const motionOff=system.matches || !$('motion').checked;
  setTimeout(reveal,motionOff ? 0 : Math.max(0,1150-(performance.now()-started)));
});
