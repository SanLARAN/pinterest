// One disposable film surface. A film follows the existing game clock, never the
// other way around. A failed download must neither hold a room nor hide a round.
import { t } from '../core/i18n.js';
import { settings } from '../core/storage.js';

export function projectFilm(name, audio, { skip = false, silent = false } = {}) {
  if (typeof document === 'undefined' || !document.createElement || !document.body?.append) return null;
  const video = document.createElement('video');
  if (!video.canPlayType?.('video/mp4; codecs="avc1.640028"')) return null;
  const layer = document.createElement('div');
  layer.className = 'story-film';
  video.disablePictureInPicture = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.muted = silent;
  layer.append(video);
  const film = {
    video, visible: false, failed: false, skipped: false,
    sync(time, rate = 1) {
      if (closed || time < 0) return;
      if (!started) {
        started = true;
        if (!silent) {
          source = audio?.filmSource?.(video);
          if (!source) video.volume = settings.volume;
        }
        video.play().catch(error => {
          if (closed) return;
          if (error.name !== 'NotAllowedError' || video.muted) return fail();
          // A guest may receive start after the browser's gesture window expires.
          video.muted = true;
          video.play().catch(fail);
        });
      }
      if (video.readyState >= 2 && !video.seeking) {
        if (Math.abs(video.currentTime - time) > .32 && time < video.duration - .1) video.currentTime = time;
        video.playbackRate = rate;
        if (!film.visible) {
          document.body.append(layer);
          film.visible = true;
        }
      }
      // Avoid covering the world with a frozen frame if a decoder dies.
      if (lastTime !== video.currentTime || video.ended) {
        lastTime = video.currentTime;
        advanced = time;
      } else if (time - advanced > 2.5) fail();
    },
    close() {
      if (closed) return;
      closed = true;
      video.onerror = null;
      document.removeEventListener?.('visibilitychange', visibility);
      video.pause();
      source?.disconnect();
      video.removeAttribute('src');
      video.load();
      if (film.visible) layer.remove();
      film.visible = false;
    },
  };
  let closed = false, started = false, source, advanced = 0, lastTime = -1;
  function fail() {
    if (closed) return;
    film.failed = true;
    film.close();
  }
  if (skip) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = t('splashSkip');
    button.onclick = () => { film.skipped = true; };
    const hint = document.createElement('span');
    hint.textContent = t('skipHint');
    layer.append(button, hint);
  }
  function visibility() {
    if (!started || closed || video.ended) return;
    if (document.hidden) video.pause();
    else video.play().catch(fail);
  }
  document.addEventListener?.('visibilitychange', visibility);
  video.onerror = fail;
  video.src = new URL('video/' + name + '.mp4', document.baseURI).href;
  return film;
}
