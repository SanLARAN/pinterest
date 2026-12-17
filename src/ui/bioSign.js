// Decorative loops start only while their surface is in view. Disabling motion
// should always restore the lit poster, even halfway through a flicker.
export function bindMotion(video, root = null) {
  if (!video) return () => {};
  video.muted = true;
  video.autoplay = false;
  video.preload = 'none';
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const screens = root ? [...document.querySelectorAll('.screen')] : [];
  let state, disabled;

  function readPreference() {
    disabled = reduced.matches;
    try { disabled ||= localStorage.getItem('archon.motion') === 'off'; } catch { /* private browsing */ }
    sync();
  }

  function sync() {
    const hidden = document.hidden || (!root && document.body.matches(':has(#player[open], #market[open])')) || (root && (
      root.hidden || !root.classList.contains('show') ||
      document.body.matches('.in-lobby, .wardrobe-open') ||
      screens.some(panel => panel !== root && panel.classList.contains('show'))
    ));
    const next = disabled ? 'poster' : hidden ? 'pause' : 'play';
    if (state === next) return;
    state = next;
    if (next === 'play') {
      video.play().catch(() => { /* interrupted or autoplay disabled, keep poster */ });
    } else {
      video.pause();
      if (next === 'poster') video.load();
    }
  }

  let observer;
  if (root) {
    // The game removes transient body classes on each frame, even when absent.
    // Ignore those writes if the screen and body flags did not actually change.
    observer = new MutationObserver(records => {
      if (records.some(r => r.target.getAttribute(r.attributeName) !== r.oldValue)) sync();
    });
    for (const element of new Set([root, document.body, ...screens])) {
      observer.observe(element, { attributeFilter: ['class', 'hidden'], attributeOldValue: true });
    }
  }
  const controller = new AbortController();
  const { signal } = controller;
  document.addEventListener('visibilitychange', sync, { signal });
  reduced.addEventListener('change', readPreference, { signal });
  window.addEventListener('archonmotion', readPreference, { signal });
  window.addEventListener('storage', readPreference, { signal });
  readPreference();
  return () => {
    observer?.disconnect();
    controller.abort();
    video.pause();
  };
}
