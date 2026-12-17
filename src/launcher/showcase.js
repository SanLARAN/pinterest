import { t } from '../core/i18n.js';
import { HUNT, FORMS, LOOT } from '../game/hunt.js';

const $ = id => document.getElementById(id);
const skills = ['sense', 'lunge', 'howl'];
const key = (name, suffix) => 'ln' + name[0].toUpperCase() + name.slice(1) + suffix;
const filmName = id => id === 'trailer' ? t('lnTrailer') : t('huntForm' + FORMS.indexOf(id));

function clips(details) {
  return '<div class="clips">' + FORMS.map((id, i) => `
    <div>
      <button class="clip" data-film="${id}">
        <img loading="lazy" src="./archon/${id}.webp" alt="">
        <span>${filmName(id)}</span><time>0:05</time>
      </button>
      ${details ? `<div class="power">
        <img alt="" src="./hunt/${skills[i]}.png">
        <b>${t('huntSkill'+i)}</b>
        <span>${t('lnReloadSkill').replace('{n}', HUNT.skills[i])}</span>
      </div><p>${t(key(skills[i], 'Detail'))}</p>` : ''}
    </div>`).join('') + '</div>';
}

// Only the featured release has an editorial layout. Its notes also appear in
// the plain, in-game changelog, where there is no launcher video player.
export function bioStory(i, record, date, esc) {
  const [change, , take, generators, wind, ...desktop] = record.items.map(esc);
  return `<article id="release-${i}" class="story bio" aria-label="BIO HAZARD">
    <div class="cover">
      <small>${t('lnMajor')} · ${esc(record.v)} <time>${date}</time></small>
      <h3><img src="./archon/sign.webp" alt="HUSH · BIO HAZARD"></h3>
      <button class="watch" data-film="trailer">${t('lnTrailer')} <time>0:54</time></button>
    </div>
    <div class="chapter">
      <h3>${t('lnForms')}</h3>
      <p>${change}</p>
      ${clips(true)}
      <p>${t('lnShiftDetail')}</p>
    </div>
    <div class="chapter">
      <h3>${t('lnCrew')}</h3>
      <p>${take}</p>
      ${LOOT.map(id => `<div class="supply">
        <img src="./hunt/${id}.png" alt="">
        <p><strong>${t(key(id,'Item'))}</strong>${t(key(id,'Detail'))}</p>
      </div>`).join('')}
    </div>
    <div class="chapter"><h3>${t('lnGridTitle')}</h3><p>${generators}</p><p>${t('lnGridDetail')}</p></div>
    <div class="chapter"><h3>${t('lnWind')}</h3><p>${wind}</p></div>
    <div class="chapter"><h3>Archon &amp; Logify</h3>${desktop.map(line=>'<p>'+line+'</p>').join('')}</div>
  </article>`;
}

export function updateShowcase(records) {
  $('shopClips').innerHTML = clips(false);
  $('findVersion').placeholder = t('lnFindVersion');
  const rows = records.map((record,i) => {
    const row = document.createElement('button');
    const version = document.createElement('b');
    version.textContent = record.v;
    const title = document.createElement('span');
    title.textContent = record.title;
    const date = document.createElement('time');
    date.textContent = (record.date || '').split('-').reverse().join('.');
    row.append(version,title,date);
    row.onclick = () => {
      $('versions').close();
      const release = $('release-'+i);
      release.tabIndex = -1;
      release.focus({preventScroll:true});
      release.scrollIntoView({block:'start'});
    };
    return row;
  });
  const filter = () => {
    const term = $('findVersion').value.trim().toLowerCase();
    rows.forEach(row => row.hidden = !row.textContent.toLowerCase().includes(term));
    $('noVersion').hidden = rows.some(row => !row.hidden);
    $('versionList').scrollTop = 0;
  };
  $('versionList').replaceChildren(...rows);
  $('findVersion').oninput = filter;
  $('findVersion').onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      rows.find(row=>!row.hidden)?.click();
    }
  };
  $('jump').onclick = () => {
    $('findVersion').value = '';
    filter();
    $('versions').showModal();
  };
}

export function setupPlayer() {
  const player = $('player');
  const film = $('film');
  const syncMotion = () => window.dispatchEvent(new Event('archonmotion'));
  document.addEventListener('click', event => {
    const id = event.target.closest('[data-film]')?.dataset.film;
    if (id !== 'trailer' && !FORMS.includes(id)) return;
    $('filmTitle').textContent = 'BIO HAZARD · ' + filmName(id);
    $('filmError').hidden = true;
    film.poster = './archon/' + (id === 'trailer' ? 'hunter' : id) + '.webp';
    film.src = './archon/' + id + '.mp4';
    player.showModal();
    syncMotion();
    film.play().catch(e => {
      if (e.name !== 'AbortError' && player.open) $('filmError').hidden = false;
    });
  });
  player.addEventListener('close', () => {
    film.pause();
    film.removeAttribute('src');
    film.removeAttribute('poster');
    film.load();
    syncMotion();
  });
  for (const event of ['close','toggle']) $('market').addEventListener(event,syncMotion);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && player.open) film.pause();
  });
}

// Ease discrete mouse-wheel steps. Trackpads and touch keep their native inertia.
export function easeWheel(view) {
  let target = 0, frame = 0, from, started;
  const cancel = () => { cancelAnimationFrame(frame); frame = 0; };
  const glide = now => {
    // Use the unrounded trajectory so subpixel steps cannot stall at high refresh rates.
    const next = target - (target-from) * Math.exp(-Math.max(0,now-started)/62);
    const done = Math.abs(next - target) < 2;
    view.scrollTo({top: done ? target : next, behavior:'instant'});
    frame = done ? 0 : requestAnimationFrame(glide);
  };
  view.addEventListener('wheel', e => {
    if (document.documentElement.classList.contains('still') || e.ctrlKey || e.shiftKey ||
        !e.cancelable || e.deltaX || !e.deltaY || (!e.deltaMode && Math.abs(e.deltaY) < 80)) return cancel();
    e.preventDefault();
    const dy = e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? view.clientHeight : 1);
    if (!frame || (target-view.scrollTop)*dy < 0) target = view.scrollTop;
    target = Math.min(view.scrollHeight-view.clientHeight, Math.max(0, target+dy));
    from = view.scrollTop;
    started = performance.now();
    if (!frame) frame = requestAnimationFrame(glide);
  }, {passive:false});
  for (const event of ['keydown','pointerdown','archonmotion']) window.addEventListener(event,cancel);
}
