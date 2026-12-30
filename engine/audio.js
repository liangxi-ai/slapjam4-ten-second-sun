// Procedural Web Audio: marimba, kalimba, bells, clockwork, gong, wind and a
// generative bed.
// No samples. Every pitched sound comes from one pentatonic scale, so any
// combination of game events stays consonant.

export const PENTATONIC = [0, 2, 4, 7, 9];
export const ROOT_MIDI = 62; // D4

export const midiToFreq = (m) => 440 * 2 ** ((m - 69) / 12);

// Scale degree -> MIDI note. Degrees may be negative or span octaves.
export function degreeToMidi(degree, root = ROOT_MIDI) {
  const n = PENTATONIC.length;
  const oct = Math.floor(degree / n);
  return root + oct * 12 + PENTATONIC[degree - oct * n];
}

// Combo 1, 2, 3... climbs one scale step per link. Past the top of the range
// it keeps circling the highest octave rather than becoming shrill.
export const COMBO_TOP = 13;
export function comboDegree(chain) {
  const d = Math.max(0, chain - 1);
  if (d <= COMBO_TOP) return d;
  return COMBO_TOP - 4 + ((d - COMBO_TOP - 1) % 5);
}
export const comboFreq = (chain) => midiToFreq(degreeToMidi(comboDegree(chain)));

const MAX_VOICES = 44;
const BEAT = 60 / 92;
// Two-bar figures in scale degrees; null is a rest.
const FIGURES = [
  [0, null, 2, null, 4, null, 3, null, 2, null, null, 4, null, null, 1, null],
  [-1, null, 1, null, 3, null, null, 4, null, 2, null, null, 1, null, null, null],
  [-2, null, 0, null, 3, null, 2, null, null, null, 4, null, 3, null, null, null],
  [-3, null, 0, null, 2, null, null, 1, null, 3, null, null, 0, null, 2, null],
];

export class AudioEngine {
  constructor({ store = null, Context } = {}) {
    this.Context = Context === undefined
      ? globalThis.AudioContext || globalThis.webkitAudioContext
      : Context;
    this.store = store;
    this.muted = store ? store.get('muted', false) === true : false;
    this.ctx = null;
    this.voices = 0;
    this.energy = 0; // 0..1, how lively the backing music is
    this.nextNote = 0;
    this.stepIndex = 0;
    this.nextChime = 0;
  }

  // Safe to call on every gesture: builds the graph once, resumes if needed.
  unlock() {
    if (!this.Context) return false;
    try {
      if (!this.ctx) this.build();
      if (this.ctx.state !== 'running') this.ctx.resume?.()?.catch?.(() => {});
      return true;
    } catch {
      this.Context = null; // audio unavailable: play on silently
      this.ctx = null;
      return false;
    }
  }

  suspend() {
    if (this.ctx?.state === 'running') this.ctx.suspend?.()?.catch?.(() => {});
  }

  resume() {
    if (this.ctx && this.ctx.state !== 'running') this.ctx.resume?.()?.catch?.(() => {});
  }

  setMuted(m) {
    this.muted = !!m;
    this.store?.set('muted', this.muted);
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.015);
    return this.muted;
  }

  toggleMute() { return this.setMuted(!this.muted); }

  build() {
    const c = (this.ctx = new this.Context({ latencyHint: 'interactive' }));
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.knee.value = 18;
    limiter.ratio.value = 5;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.22;
    this.master.connect(limiter);
    limiter.connect(c.destination);

    this.noise = this.makeNoise(2);
    this.dry = c.createGain();
    this.dry.connect(this.master);
    this.wet = c.createGain();
    this.wet.gain.value = 0.42;
    const hall = c.createConvolver();
    hall.buffer = this.makeImpulse(2.6);
    this.wet.connect(hall);
    hall.connect(this.master);

    this.buildBed();
    this.nextNote = c.currentTime + 0.4;
    this.nextChime = c.currentTime + 3;
  }

  makeNoise(seconds) {
    const { ctx: c } = this;
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * seconds), c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  makeImpulse(seconds) {
    const { ctx: c } = this;
    const n = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        // The tail darkens as it decays, like a stone hall.
        low += (Math.random() * 2 - 1 - low) * (0.75 - 0.6 * t);
        d[i] = low * (1 - t) ** 3.2 * Math.min(1, i / 220);
      }
    }
    return buf;
  }

  buildBed() {
    const c = this.ctx;
    const wind = c.createBufferSource();
    wind.buffer = this.noise;
    wind.loop = true;
    const band = c.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 420;
    band.Q.value = 0.7;
    this.windGain = c.createGain();
    this.windGain.gain.value = 0.03;
    const sway = c.createOscillator();
    sway.frequency.value = 0.07;
    const swayAmt = c.createGain();
    swayAmt.gain.value = 180;
    sway.connect(swayAmt);
    swayAmt.connect(band.frequency);
    wind.connect(band);
    band.connect(this.windGain);
    this.windGain.connect(this.master);
    wind.start();
    sway.start();

    this.padFilter = c.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 480;
    this.padGain = c.createGain();
    this.padGain.gain.value = 0.028;
    this.padFilter.connect(this.padGain);
    this.padGain.connect(this.dry);
    this.padGain.connect(this.wet);
    for (const [deg, detune] of [[-5, -4], [-5, 5], [-2, 3], [0, -3]]) {
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.value = midiToFreq(degreeToMidi(deg));
      o.detune.value = detune;
      o.connect(this.padFilter);
      o.start();
    }
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running' && !this.muted; }

  // One enveloped sine partial.
  partial(freq, at, peak, decay, out, attack = 0.002) {
    // Overtones past 14 kHz are inaudible at best and alias at worst.
    if (this.voices >= MAX_VOICES || freq > 14000) return;
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    o.connect(g);
    g.connect(out);
    this.voices++;
    o.onended = () => { this.voices--; g.disconnect(); };
    o.start(at);
    o.stop(at + attack + decay + 0.03);
  }

  // Returns a panned output node feeding both the dry bus and the reverb.
  output(pan = 0, send = 0.5, life = 3) {
    const c = this.ctx;
    const g = c.createGain();
    let tail = g;
    if (c.createStereoPanner) {
      tail = c.createStereoPanner();
      tail.pan.value = Math.max(-1, Math.min(1, pan)) * 0.6;
      g.connect(tail);
    }
    const s = c.createGain();
    s.gain.value = send;
    tail.connect(this.dry);
    tail.connect(s);
    s.connect(this.wet);
    setTimeout(() => { tail.disconnect(); s.disconnect(); }, life * 1000);
    return g;
  }

  hiss(at, { from = 900, to = 2400, peak = 0.12, length = 0.25, q = 1.1, type = 'bandpass', out }) {
    const c = this.ctx;
    const n = c.createBufferSource();
    n.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + length);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(peak, at + length * 0.22);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    n.connect(f);
    f.connect(g);
    g.connect(out);
    n.start(at, Math.random());
    n.stop(at + length + 0.03);
  }

  marimba(freq, { vel = 0.3, delay = 0, pan = 0 } = {}) {
    if (!this.ready) return;
    const at = this.ctx.currentTime + delay;
    const out = this.output(pan, 0.45, delay + 2.5);
    const body = Math.min(1.1, 0.62 * (440 / freq) ** 0.45);
    this.partial(freq, at, vel, body, out);
    this.partial(freq * 3.93, at, vel * 0.26, body * 0.28, out); // tuned bar overtone
    this.partial(freq * 9.2, at, vel * 0.07, 0.045, out, 0.001); // mallet knock
  }

  kalimba(freq, { vel = 0.12, delay = 0, pan = 0 } = {}) {
    if (!this.ready) return;
    const at = this.ctx.currentTime + delay;
    const out = this.output(pan, 0.8, delay + 3);
    this.partial(freq, at, vel, 1.1, out, 0.004);
    this.partial(freq * 2.01, at, vel * 0.2, 0.5, out, 0.003);
    this.partial(freq * 5.4, at, vel * 0.08, 0.09, out, 0.001);
  }

  chime(freq, { vel = 0.12, delay = 0, pan = 0, decay = 2.2 } = {}) {
    if (!this.ready) return;
    const at = this.ctx.currentTime + delay;
    const out = this.output(pan, 1, delay + decay + 1);
    this.partial(freq, at, vel, decay, out, 0.003);
    this.partial(freq * 1.003, at, vel * 0.5, decay * 0.9, out, 0.003); // slow shimmer
    this.partial(freq * 2.76, at, vel * 0.32, decay * 0.5, out);
    this.partial(freq * 5.4, at, vel * 0.13, decay * 0.22, out);
  }

  // The combo voice: one marimba note that grows into an arpeggiated chord.
  combo(chain, { kind = 'bell', pan = 0, octave = 0 } = {}) {
    if (!this.ready) return;
    const d = comboDegree(chain) + octave * PENTATONIC.length;
    const f = (deg) => midiToFreq(degreeToMidi(deg));
    this.marimba(f(d), { vel: 0.34, pan });
    if (chain >= 2) this.marimba(f(d - 3), { vel: 0.15, pan: pan - 0.2, delay: 0.012 });
    if (chain >= 3) this.marimba(f(d + 2), { vel: 0.14, pan: pan + 0.2, delay: 0.07 });
    if (chain >= 5) this.marimba(f(d + 4), { vel: 0.11, pan: pan + 0.35, delay: 0.14 });
    if (kind === 'bell') this.chime(f(d), { vel: 0.1, pan, decay: 2.4 });
    if (kind === 'prism') this.chime(f(d + 5), { vel: 0.075, pan, decay: 1.7 });
    if (kind === 'arch') this.chime(f(d - 5), { vel: 0.13, pan, decay: 2.8 });
  }

  shatter(chain, pan = 0) {
    if (!this.ready) return;
    const at = this.ctx.currentTime;
    this.hiss(at, { from: 5200, to: 8800, peak: 0.07, length: 0.2, type: 'highpass', q: 0.7, out: this.output(pan, 0.7, 1.5) });
    const d = comboDegree(chain);
    for (let i = 0; i < 4; i++) {
      this.chime(midiToFreq(degreeToMidi(d + 5 + i)), { vel: 0.045, delay: 0.02 + i * 0.045, pan: pan + (i - 1.5) * 0.25, decay: 0.8 });
    }
  }

  // Pocket watch: a dry escapement click with a small brass ring behind it.
  // `urgent` answers the tick with a lower tock.
  tick(urgent = false) {
    if (!this.ready) return;
    const at = this.ctx.currentTime;
    const out = this.output(0, 0.12, 1);
    const click = (when, freq, vel) => {
      this.hiss(when, { from: 4200, to: 2600, peak: vel * 0.7, length: 0.022, q: 2.2, out });
      this.partial(freq, when, vel, 0.045, out, 0.001);
      this.partial(freq * 2.71, when, vel * 0.4, 0.03, out, 0.001);
    };
    click(at, 1760, urgent ? 0.26 : 0.14);
    if (urgent) {
      click(at + 0.13, 1318.5, 0.2);
      this.partial(73.4, at, 0.2, 0.2, out, 0.006);
    }
  }

  // Glass breaks, then grains of sand run down over an open fifth.
  hourglass(pan = 0) {
    if (!this.ready) return;
    const at = this.ctx.currentTime;
    const out = this.output(pan, 0.7, 2);
    this.hiss(at, { from: 6800, to: 3600, peak: 0.07, length: 0.16, type: 'highpass', q: 0.7, out });
    this.hiss(at + 0.05, { from: 7600, to: 4200, peak: 0.035, length: 0.6, q: 0.9, out });
    [5, 8, 10, 13].forEach((deg, i) => {
      this.chime(midiToFreq(degreeToMidi(deg)), { vel: 0.085 - i * 0.012, delay: i * 0.055, pan: pan + (i - 1.5) * 0.2, decay: 1.8 });
    });
  }

  // Cathedral bronze: inharmonic partials over a slow beating fundamental.
  gong() {
    if (!this.ready) return;
    const at = this.ctx.currentTime;
    const out = this.output(0, 0.9, 8);
    const root = midiToFreq(ROOT_MIDI - 24);
    for (const [ratio, vel, decay, attack] of [
      [1, 0.3, 5.5, 0.012], [1.006, 0.2, 5, 0.02], [2, 0.2, 4.2, 0.008], [2.4, 0.09, 3.2, 0.01],
      [3, 0.11, 2.8, 0.006], [4.02, 0.08, 2.2, 0.004], [5.43, 0.05, 1.5, 0.003], [8.2, 0.03, 0.8, 0.002],
    ]) this.partial(root * ratio, at, vel, decay, out, attack);
    this.hiss(at, { from: 380, to: 140, peak: 0.09, length: 0.3, q: 0.8, out });
  }

  sling(power = 1) {
    if (!this.ready) return;
    const at = this.ctx.currentTime;
    const out = this.output(0, 0.3, 1.5);
    this.hiss(at, { from: 500, to: 1500 + 1700 * power, peak: 0.05 + 0.08 * power, length: 0.24 + 0.1 * power, out });
    this.partial(midiToFreq(degreeToMidi(-5)), at, 0.12 + 0.12 * power, 0.22, out);
  }

  // A soft tick per notch of tension while pulling back.
  tension(notch) {
    if (!this.ready) return;
    this.partial(midiToFreq(degreeToMidi(notch)), this.ctx.currentTime, 0.04, 0.07, this.output(0, 0.15, 0.6));
  }

  land(strength = 0.5) {
    if (!this.ready) return;
    const at = this.ctx.currentTime;
    const out = this.output(0, 0.35, 1.5);
    this.partial(146.8, at, 0.14 + 0.14 * strength, 0.24, out);
    this.partial(220, at, 0.07, 0.12, out);
  }

  surge() {
    if (!this.ready) return;
    for (let i = 0; i < 9; i++) {
      const f = midiToFreq(degreeToMidi(i + 2));
      this.marimba(f, { vel: 0.17, delay: i * 0.055, pan: (i - 4) / 5 });
      if (i % 2 === 0) this.chime(f * 2, { vel: 0.05, delay: i * 0.055 + 0.05, pan: (4 - i) / 5 });
    }
  }

  sigh() { // chain lost to the mist
    if (!this.ready) return;
    [4, 2, 0].forEach((d, i) => this.kalimba(midiToFreq(degreeToMidi(d - 5)), { vel: 0.15, delay: i * 0.11 }));
  }

  finale(best) {
    if (!this.ready) return;
    const notes = best ? [0, 2, 4, 5, 7, 9, 10] : [0, 2, 4, 5];
    notes.forEach((d, i) => this.kalimba(midiToFreq(degreeToMidi(d)), { vel: 0.2, delay: i * 0.12, pan: (i % 2) - 0.5 }));
    this.chime(midiToFreq(degreeToMidi(5)), { vel: 0.09, delay: notes.length * 0.12, decay: 3 });
  }

  click(up = true) {
    if (!this.ready) return;
    const at = this.ctx.currentTime;
    const out = this.output(0, 0.12, 0.6);
    this.partial(up ? 1175 : 880, at, 0.08, 0.05, out, 0.001);
    this.partial(up ? 1760 : 1319, at + 0.028, 0.05, 0.06, out, 0.001);
  }

  // Call once per frame. Schedules the generative backing slightly ahead.
  update({ energy = 0, wind = 0 } = {}) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const c = this.ctx;
    this.energy += (energy - this.energy) * 0.04;
    this.windGain.gain.setTargetAtTime(0.026 + 0.075 * wind, c.currentTime, 0.25);
    this.padFilter.frequency.setTargetAtTime(460 + 1500 * this.energy, c.currentTime, 0.5);
    this.padGain.gain.setTargetAtTime(0.026 + 0.02 * this.energy, c.currentTime, 0.5);

    // After a suspension the clock may be far ahead: rejoin, don't catch up.
    if (this.nextNote < c.currentTime - 0.2) this.nextNote = c.currentTime + 0.05;
    while (this.nextNote < c.currentTime + 0.12) {
      const i = this.stepIndex++;
      const fig = FIGURES[Math.floor(i / 32) % FIGURES.length];
      const deg = fig[i % 16];
      const delay = Math.max(0, this.nextNote - c.currentTime);
      if (deg !== null) {
        this.kalimba(midiToFreq(degreeToMidi(deg)), { vel: i % 8 === 0 ? 0.075 : 0.05, delay, pan: ((i % 5) - 2) / 3 });
      }
      if (this.energy > 0.35 && i % 4 === 2) {
        this.marimba(midiToFreq(degreeToMidi((deg ?? 2) + 5)), { vel: 0.05 * this.energy, delay, pan: 0.4 });
      }
      this.nextNote += BEAT / 2;
    }
    if (c.currentTime > this.nextChime) {
      this.nextChime = c.currentTime + 5 + Math.random() * 7;
      this.chime(midiToFreq(degreeToMidi(8 + ((Math.random() * 5) | 0))), { vel: 0.02, pan: Math.random() * 2 - 1, decay: 3 });
    }
  }
}
