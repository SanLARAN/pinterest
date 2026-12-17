// The pre-menu film has its own soundtrack. The drive to camp still belongs to Opening.
import { t } from '../core/i18n.js';
import { settings } from '../core/storage.js';

export const SPLASH_SRC = 'video/teaser.mp4';

export class Splash {
  begin(done) {
    this.done = done;
    const box = this.box = document.createElement('div');
    box.className = 'splash-ui';
    const video = this.video = document.createElement('video');
    video.playsInline = true;
    video.preload = 'auto';
    video.volume = settings.volume;
    video.muted = settings.volume === 0;
    video.onended = video.onerror = () => this.finish();
    video.src = new URL(SPLASH_SRC, document.baseURI).href;
    const gate = document.createElement('div');
    gate.className = 'splash-line';
    gate.textContent = t('splashGate');
    const skip = this.skip = document.createElement('button');
    skip.className = 'splash-skip';
    skip.textContent = t('splashSkip');
    skip.onclick = () => this.finish();
    box.append(video, gate, skip);
    document.body.appendChild(box);
    this.play();
  }

  async play(gesture = false) {
    this.state = 'loading';
    this.lastTime = this.stall = 0;
    this.box.classList.remove('gate');
    try {
      await this.video.play();
      if (this.done) this.state = 'run';
    } catch (e) {
      if (!this.done) return;
      if (gesture || e.name !== 'NotAllowedError') return this.finish();
      // Keep frame zero and the complete audio track together on mobile.
      this.state = 'gate';
      this.box.classList.add('gate');
    }
  }

  input(e) {
    if (!this.done) return false;
    if (e.repeat) return true;
    if (this.state === 'gate' && e.code !== 'Escape' && e.target !== this.skip) this.play(true);
    else this.finish();
    return true;
  }

  update(dt) {
    if (!this.done || this.state === 'gate' || document.hidden) return;
    const t = this.video.currentTime;
    this.stall = t === this.lastTime ? this.stall + dt : 0;
    this.lastTime = t;
    if (this.stall > 8 || this.video.ended) this.finish();
  }

  finish() {
    const done = this.done;
    if (!done) return;
    this.done = null;
    this.state = 'done';
    const v = this.video;
    v.onerror = v.onended = null;
    v.pause();
    v.removeAttribute('src');
    v.load();
    this.box.remove();
    this.box = this.video = this.skip = null;
    done();
  }
}
