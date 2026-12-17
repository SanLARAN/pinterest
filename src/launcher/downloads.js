import { t } from '../core/i18n.js';

const busy = phase => ['checking','downloading','verifying'].includes(phase);
const errors = {
  network:'lnStoreNetwork', release:'lnStoreRelease', integrity:'lnStoreIntegrity',
  storage:'lnStoreStorage', missing:'lnStoreMissing',
};
const status = {
  checking:'lnFetchRelease', verifying:'lnSaveVerify', ready:'lnSaved', cancelled:'lnStopped',
};
const downloadIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>';

export function mountDownloads(api, launch) {
  const transfers = new Set();
  const states = new Map();
  const buttons = [...document.querySelectorAll('[data-product]')];
  let library = [];

  function draw() {
    let count = 0;
    for (const button of buttons) {
      const id = button.dataset.product;
      const card = document.getElementById(id);
      const run = card.querySelector('.run');
      const progress = card.querySelector('progress');
      const line = card.querySelector('[role=status]');
      const game = library.find(g => g.name.toLowerCase() === id);
      run.hidden = !game;
      run.onclick = () => launch(game.id);
      const { phase, version, received, total, error } = states.get(id) || {};
      const active = busy(phase);
      if (active) count++;
      button.disabled = !api?.store || transfers.has(id);
      progress.hidden = !active;
      if (phase === 'downloading' && total) progress.value = received / total;
      else progress.removeAttribute('value');
      const label = active ? 'lnCancel' : phase === 'ready' ? 'lnReveal' :
        phase === 'error' || phase === 'cancelled' ? 'lnRetry' : 'lnGet';
      if (button.textContent !== t(label)) {
        button.innerHTML = (label === 'lnGet' ? downloadIcon : '') + t(label);
        button.setAttribute('aria-label', t(label) + ' · ' + card.querySelector('h3').textContent);
      }
      button.onclick = () => request(active ? 'cancel' : phase === 'ready' ? 'reveal'
        : label === 'lnRetry' ? 'retry' : 'download', id);
      const mb = bytes => (bytes/1048576).toFixed(1);
      const extension = id === 'webify' ? 'EXE' : 'ZIP';
      const text = !api?.store ? t('lnWindowsOnly') :
        phase === 'error' ? t(errors[error] || 'lnStoreNetwork') :
        phase === 'downloading' ? mb(received)+' / '+mb(total)+' '+t('lnUnitMb') :
        status[phase] ? t(status[phase]) : '';
      line.classList.toggle('warn', phase === 'error');
      const message = [extension, version, text].filter(Boolean).join(' · ');
      if (line.textContent !== message) line.textContent = message;
    }
    const store = document.getElementById('store');
    if (count) store.dataset.active = count;
    else delete store.dataset.active;
  }

  function notify(state) {
    if (!state?.id) return;
    states.set(state.id,state);
    draw();
  }

  async function request(action,id) {
    if (!api?.store || transfers.has(id)) return;
    const before = states.get(id);
    transfers.add(id);
    draw();
    let result;
    try { result = await api.store(action,id); } catch { /* bridge closed */ }
    transfers.delete(id);
    // A native status notification can arrive before an IPC response.
    if (before === states.get(id)) states.set(id, result || { phase:'error', error:'network' });
    draw();
  }

  api?.onStore?.(notify);
  for (const button of buttons) void request('state',button.dataset.product);
  return games => { library = games; draw(); };
}
