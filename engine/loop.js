// Fixed-timestep simulation with an interpolated render pass.
//
//   step(dt)                     fixed-size physics step, in scaled time
//   frame(alpha, real, scaled)   once per display frame; `alpha` is how far we
//                                are between the previous and current step
//
// hitStop() freezes simulation time without freezing rendering, and
// `targetScale` eases time in and out for slow motion.

export class Loop {
  constructor({ step, frame, hz = 120, maxFrame = 0.1, raf, caf } = {}) {
    this.step = step;
    this.frame = frame;
    this.dt = 1 / hz;
    this.maxFrame = maxFrame;
    this.raf = raf || ((f) => requestAnimationFrame(f));
    this.caf = caf || ((id) => cancelAnimationFrame(id));
    this.timeScale = 1;
    this.targetScale = 1;
    this.scaleRate = 16;
    this.freeze = 0;
    this.paused = false;
    this.acc = 0;
    this.last = null;
    this.handle = null;
    this.steps = 0;
    this.tick = this.tick.bind(this);
  }

  start() {
    if (this.handle !== null) return;
    this.last = null;
    this.handle = this.raf(this.tick);
  }

  stop() {
    if (this.handle !== null) this.caf(this.handle);
    this.handle = null;
  }

  hitStop(ms) {
    this.freeze = Math.max(this.freeze, ms / 1000);
  }

  resetTime() {
    this.timeScale = this.targetScale = 1;
    this.freeze = 0;
    this.acc = 0;
  }

  tick(ms) {
    if (this.handle !== null) this.handle = this.raf(this.tick);
    const elapsed = this.last === null ? 0 : (ms - this.last) / 1000;
    this.last = ms;
    this.advance(Math.min(Math.max(elapsed, 0), this.maxFrame));
  }

  // Advance by `real` seconds of wall time. Split out so tests can drive it.
  advance(real) {
    let scaled = 0;
    if (!this.paused) {
      let live = real;
      if (this.freeze > 0) {
        const held = Math.min(this.freeze, live);
        this.freeze -= held;
        live -= held;
      }
      this.timeScale += (this.targetScale - this.timeScale) * (1 - Math.exp(-this.scaleRate * real));
      if (Math.abs(this.targetScale - this.timeScale) < 0.002) this.timeScale = this.targetScale;
      scaled = live * this.timeScale;
      this.acc += scaled;
      while (this.acc >= this.dt - 1e-9) {
        this.acc = Math.max(0, this.acc - this.dt);
        this.steps++;
        this.step(this.dt);
      }
    }
    this.frame(Math.min(1, this.acc / this.dt), real, scaled);
  }
}
