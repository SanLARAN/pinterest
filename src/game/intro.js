// The forestry opens with a 16 s Cycles film. RoadFilm and CampFilm stage
// a live fallback when H.264 is unavailable. The marsh owns its own chapters.
// `new IntroCutscene(game)` keeps the one object Game talks to: begin/update/applyCamera/cancel/seek.
import { CampFilm } from './campFilm.js';
import { RoadFilm } from './roadFilm.js';
import { projectFilm } from '../ui/cinema.js';

const SIGNAL_LENGTH = 16;

// ---------------- which film opens the shift ----------------
export class IntroCutscene {
  constructor(game) {
    return new ForestOpening(game);
  }
}

// Use the same hand-off for skip, normal completion and the live fallback.
export class ForestOpening {
  constructor(game) {
    this.g = game;
    this.road = new RoadFilm(game);
    this.camp = new CampFilm(game);
    this.camp.afterRoad = true;
    this.part = null;
    this.state = 'idle';
    this.done = false;
  }

  set forceSeats(n) { this.road.forceSeats = n; this.camp.forceSeats = n; }
  get forceSeats() { return this.road.forceSeats; }
  get t() { return this.signal ? this.elapsed : this.part === this.camp ? this.road.dur + this.camp.t : this.road.t; }
  get dur() { return this.signal ? SIGNAL_LENGTH : this.road.dur + this.camp.dur; }

  begin() {
    this.cancel();
    this.state = 'run';
    this.done = false;
    this.elapsed = 0;
    this.signal = projectFilm('signal', this.g.audio, { skip: true });
    if (this.signal) {
      // Camp owns the live fire, the generator, the hand-off and the fade into play.
      this.part = this.camp;
      this.camp.begin();
      return;
    }
    this.part = this.road;
    this.road.begin();
  }

  update(dt, events) {
    if (this.state !== 'run') return;
    if (this.signal) {
      this.elapsed += dt;
      const skip = this.signal.skipped || events.includes('confirm') || events.includes('skip');
      if (skip || this.elapsed >= SIGNAL_LENGTH) {
        this.camp.finish();
        this._done();
      } else if (this.signal.failed) {
        this.signal.close();
        this.signal = null;
        if (this.elapsed < 3) {
          this.camp.cancel();
          this.part = this.road;
          this.road.begin();
        } else {
          // A guest without a decoder must not start a second, longer introduction.
          this.camp.finish();
          this._done();
        }
      } else this.signal.sync(this.elapsed);
      return;
    }
    if (this.part === this.road) {
      // In co-op an unsupported codec should not extend the opening on one client.
      if (this.g.online && this.road.t + this.elapsed + dt >= SIGNAL_LENGTH) {
        this.road.end();
        this.camp.begin();
        this.camp.finish();
        this._done();
        return;
      }
      this.road.update(dt, events);
      if (this.road.state !== 'done') return;
      if (this.road.skipAll) {
        // skipped on the road: the camp is put away unseen (its fire out, its generator down) and the night begins
        this.camp.begin();
        this.camp.finish();
        this._done();
        return;
      }
      this.part = this.camp;
      this.camp.begin();
      return;
    }
    this.camp.update(dt, events);
    if (this.camp.done) this._done();
  }

  _done() {
    this.signal?.close();
    this.state = 'done';
    this.done = true;
  }

  cancel() {
    if (this.state !== 'run') return;
    if (this.part === this.road) this.road.end();
    else this.camp.cancel();
    this._done();
  }

  applyCamera(camera) {
    if (this.signal) return false;
    return this.part ? this.part.applyCamera(camera) : false;
  }

  // the debug seek runs across both: road seconds first, then the camp's
  seek(tt) {
    if (this.signal) {
      this.elapsed = Math.max(0, Math.min(tt, SIGNAL_LENGTH));
      return;
    }
    if (tt < this.road.dur) {
      if (this.part !== this.road) { this.camp.cancel(); this.part = this.road; this.road.begin(); }
      this.road.seek(tt);
    } else {
      if (this.part !== this.camp) { this.road.end(); this.part = this.camp; this.camp.begin(); }
      this.camp.seek(tt - this.road.dur);
    }
  }
}

export { CampFilm } from './campFilm.js';
export { RoadFilm } from './roadFilm.js';
