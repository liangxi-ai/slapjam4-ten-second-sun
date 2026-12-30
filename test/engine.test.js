import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLayout, clientToLogical, logicalToClient, PointerInput } from '../engine/viewport.js';
import { Loop } from '../engine/loop.js';
import { Fx, Spring, clamp, easeOutBack, easeOutCubic, smooth } from '../engine/fx.js';
import { Store } from '../engine/storage.js';
import { AudioEngine, COMBO_TOP, PENTATONIC, comboDegree, comboFreq, degreeToMidi, midiToFreq, ROOT_MIDI } from '../engine/audio.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

// ---- Viewport ---------------------------------------------------------------
test('viewport: 720x1280 maps one to one', () => {
  const l = computeLayout(720, 1280, 1);
  assert.equal(l.scale, 1);
  assert.deepEqual([l.left, l.top, l.offsetX, l.offsetY], [0, 0, 0, 0]);
  assert.deepEqual([l.pixelW, l.pixelH], [720, 1280]);
});

test('viewport: DPR is capped at 2 and never below 1', () => {
  assert.equal(computeLayout(390, 844, 3).ratio, 2);
  assert.equal(computeLayout(390, 844, 1.5).ratio, 1.5);
  assert.equal(computeLayout(390, 844, 0.5).ratio, 1);
  assert.equal(computeLayout(390, 844, undefined).ratio, 1);
});

test('viewport: tall phones bleed above and below, wide windows get a centred frame', () => {
  const phone = computeLayout(390, 844, 2);
  assert.deepEqual([phone.cssW, phone.cssH, phone.framed], [390, 844, false]);
  assert.ok(phone.bleedY > 0);
  near(phone.bleedX, 0);

  const desk = computeLayout(1920, 1080, 1);
  assert.equal(desk.framed, true);
  near(desk.cssW / desk.cssH, 720 / 1280);
  near(desk.left * 2 + desk.cssW, 1920);
  assert.ok(desk.cssH < 1080);
});

test('viewport: coordinates round-trip in every layout', () => {
  for (const [w, h, d] of [[390, 844, 3], [360, 640, 2], [1920, 1080, 1], [768, 1024, 2], [844, 390, 3], [320, 900, 1]]) {
    const l = computeLayout(w, h, d);
    for (const [x, y] of [[0, 0], [360, 640], [720, 1280], [-20, 1400]]) {
      const c = logicalToClient(l, x, y);
      const p = clientToLogical(l, c.x, c.y);
      near(p.x, x);
      near(p.y, y);
    }
    const corner = logicalToClient(l, 720, 1280);
    assert.ok(corner.x <= w + 1e-6 && corner.y <= h + 1e-6, `stage fits ${w}x${h}`);
  }
});

test('viewport: a degenerate window size stays finite', () => {
  const l = computeLayout(0, 0, 1);
  assert.ok(Object.values(l).every((v) => typeof v === 'boolean' || Number.isFinite(v)));
});

class FakeEl {
  constructor() { this.on = {}; }
  addEventListener(t, f) { this.on[t] = f; }
  setPointerCapture() {}
  fire(type, o) { this.on[type]({ type, preventDefault() {}, button: 0, pointerType: 'touch', timeStamp: 0, ...o }); }
}

test('input: drags report logical deltas and ignore second fingers', () => {
  const el = new FakeEl();
  const log = [];
  new PointerInput(el, { layout: computeLayout(360, 640, 1) }, {
    down: () => log.push('down'),
    move: (s) => log.push([s.dx, s.dy]),
    up: (s, g) => log.push(g.tap ? 'tap' : 'drag'),
  });
  el.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 100 });
  el.fire('pointerdown', { pointerId: 2, clientX: 0, clientY: 0 });
  el.fire('pointermove', { pointerId: 2, clientX: 300, clientY: 300 });
  el.fire('pointermove', { pointerId: 1, clientX: 110, clientY: 150 });
  el.fire('pointerup', { pointerId: 1, clientX: 110, clientY: 150, timeStamp: 200 });
  assert.deepEqual(log, ['down', [20, 100], [20, 100], 'drag']);

  log.length = 0;
  el.fire('pointerdown', { pointerId: 3, clientX: 5, clientY: 5, timeStamp: 1000 });
  el.fire('pointerup', { pointerId: 3, clientX: 6, clientY: 5, timeStamp: 1080 });
  assert.equal(log.at(-1), 'tap');
});

test('input: a cancelled gesture never fires and frees the pointer', () => {
  const el = new FakeEl();
  let ups = 0, cancels = 0;
  const input = new PointerInput(el, { layout: computeLayout(720, 1280, 1) }, { up: () => ups++, cancel: () => cancels++ });
  el.fire('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 });
  el.fire('pointercancel', { pointerId: 1 });
  el.fire('lostpointercapture', { pointerId: 1 });
  assert.deepEqual([ups, cancels, input.id], [0, 1, null]);
  el.fire('pointerdown', { pointerId: 2, clientX: 0, clientY: 0 });
  assert.equal(input.state.down, true);
});

// ---- Loop --------------------------------------------------------------------
function makeLoop(opts = {}) {
  const log = { steps: 0, alpha: 0, scaled: 0 };
  const loop = new Loop({ step: () => log.steps++, frame: (a, r, s) => { log.alpha = a; log.scaled += s; }, raf: () => 1, caf: () => {}, ...opts });
  return { loop, log };
}

test('loop: step count depends on elapsed time, not frame rate', () => {
  for (const fps of [30, 60, 144]) {
    const { loop, log } = makeLoop();
    for (let i = 0; i < fps * 2; i++) loop.advance(1 / fps);
    assert.ok(Math.abs(log.steps - 240) <= 1, `${fps} fps gave ${log.steps} steps`);
  }
});

test('loop: alpha is the leftover fraction of a step', () => {
  const { loop, log } = makeLoop({ hz: 100 });
  loop.advance(0.025);
  assert.equal(log.steps, 2);
  near(log.alpha, 0.5, 1e-9);
});

test('loop: hit-stop freezes simulation for its duration, then resumes', () => {
  const { loop, log } = makeLoop({ hz: 100 });
  loop.hitStop(40);
  loop.advance(0.03);
  assert.equal(log.steps, 0);
  loop.advance(0.03);
  assert.equal(log.steps, 2);
  loop.hitStop(50);
  loop.hitStop(20); // a shorter stop never cuts a longer one
  near(loop.freeze, 0.05);
});

test('loop: slow motion eases in and lowers the step rate', () => {
  const { loop, log } = makeLoop();
  loop.targetScale = 0.1;
  loop.advance(1 / 60);
  assert.ok(loop.timeScale < 1 && loop.timeScale > 0.1);
  for (let i = 0; i < 60; i++) loop.advance(1 / 60);
  near(loop.timeScale, 0.1);
  const before = log.steps;
  for (let i = 0; i < 60; i++) loop.advance(1 / 60);
  assert.ok(Math.abs(log.steps - before - 12) <= 1);
});

test('loop: pausing still renders; a long stall is clamped', () => {
  const { loop, log } = makeLoop();
  loop.paused = true;
  loop.advance(0.05);
  assert.deepEqual([log.steps, log.scaled], [0, 0]);
  loop.paused = false;
  loop.tick(0);
  loop.tick(60000);
  assert.ok(log.steps <= 12, 'a minute in the background is not simulated');
});

// ---- FX -------------------------------------------------------------------------
test('fx: particles expire and return to the pool', () => {
  const fx = new Fx({ capacity: 50, random: () => 0.5 });
  fx.burst(0, 0, { count: 20, life: 0.5 });
  assert.equal(fx.live, 20);
  for (let i = 0; i < 60; i++) fx.update(1 / 60);
  assert.equal(fx.live, 0);
  assert.equal(new Set(fx.pool).size, 50, 'no pool slot is lost or duplicated');
});

test('fx: a full pool drops new particles', () => {
  const fx = new Fx({ capacity: 10 });
  fx.burst(0, 0, { count: 100 });
  assert.equal(fx.live, 10);
  assert.equal(fx.spawn(0, 0, 0, 0), false);
});

test('fx: ripples honour delay, popups are bounded, both end', () => {
  const fx = new Fx();
  fx.ripple(0, 0, { life: 0.2, delay: 0.1 });
  for (let i = 0; i < 40; i++) fx.popup(0, 0, `+${i}`, { life: 0.3 });
  assert.equal(fx.popups.length, 14);
  fx.update(0.05);
  near(fx.ripples[0].life, 0.2);
  for (let i = 0; i < 30; i++) fx.update(1 / 60);
  assert.deepEqual([fx.ripples.length, fx.popups.length], [0, 0]);
});

test('fx: shake is bounded, settles, and is off for reduced motion', () => {
  const fx = new Fx();
  for (let i = 0; i < 20; i++) fx.shake(0.5);
  let peak = 0;
  for (let i = 0; i < 60; i++) { fx.update(1 / 60); peak = Math.max(peak, Math.abs(fx.shakeX), Math.abs(fx.shakeY)); }
  assert.ok(peak > 1 && peak <= 13);
  near(fx.shakeX, 0);
  const calm = new Fx({ calm: true });
  calm.shake(1);
  assert.equal(calm.trauma, 0);
});

test('fx: springs overshoot, settle, and survive long frames', () => {
  const s = new Spring(0, 260, 12);
  s.target = 1;
  let peak = 0;
  for (let i = 0; i < 240; i++) peak = Math.max(peak, s.update(1 / 60));
  assert.ok(peak > 1.05);
  near(s.value, 1, 1e-3);
  s.kick(500);
  for (let i = 0; i < 50; i++) s.update(0.1);
  near(s.value, 1, 1e-2);
});

test('fx: easings start at 0, end at 1', () => {
  for (const f of [easeOutBack, easeOutCubic, smooth]) { near(f(0), 0); near(f(1), 1); }
  assert.ok(easeOutBack(0.6) > 1);
  assert.equal(clamp(5, 0, 1), 1);
});

// ---- Storage -----------------------------------------------------------------------
const mapBackend = () => {
  const m = new Map();
  return { m, setItem: (k, v) => m.set(k, String(v)), getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k) };
};

test('storage: values persist across instances, records only rise', () => {
  const b = mapBackend();
  const a = new Store('t', b);
  assert.equal(a.record('best', 50), true);
  assert.equal(a.record('best', 40), false);
  assert.equal(a.record('best', 50), false);
  assert.equal(new Store('t', b).get('best'), 50);
  assert.equal(new Store('other', b).get('best', 0), 0);
});

test('storage: denied, full or corrupt storage falls back quietly', () => {
  const denied = new Store('t', { setItem() { throw new Error('denied'); }, getItem() { throw new Error('denied'); }, removeItem() {} });
  denied.set('x', 1);
  assert.equal(denied.get('x'), 1);

  const b = mapBackend();
  const full = new Store('t', b);
  b.setItem = () => { throw new Error('quota'); };
  full.set('x', 2);
  assert.equal(full.get('x'), 2);

  b.m.set('t:bad', '{nope');
  assert.equal(full.get('bad', 'fallback'), 'fallback');
});

// ---- Audio -------------------------------------------------------------------------
test('audio: tuning and pentatonic degrees', () => {
  near(midiToFreq(69), 440);
  assert.equal(degreeToMidi(0), ROOT_MIDI);
  assert.equal(degreeToMidi(5), ROOT_MIDI + 12);
  assert.equal(degreeToMidi(-1), ROOT_MIDI - 3);
});

test('audio: combos climb the scale, then stay in a comfortable range', () => {
  for (let c = 2; c <= COMBO_TOP + 1; c++) assert.ok(comboFreq(c) > comboFreq(c - 1), `chain ${c} rises`);
  for (let c = 1; c < 200; c++) {
    assert.ok(comboDegree(c) <= COMBO_TOP);
    assert.ok(PENTATONIC.includes((degreeToMidi(comboDegree(c)) - ROOT_MIDI) % 12));
  }
  assert.ok(comboFreq(60) < 2100);
});

// A stand-in AudioContext, strict about the mistakes real ones reject.
function fakeContext() {
  const made = { nodes: 0, starts: 0 };
  const param = () => ({
    value: 0,
    setValueAtTime(v) { assert.ok(Number.isFinite(v)); },
    exponentialRampToValueAtTime(v, t) { assert.ok(v > 0 && Number.isFinite(v) && Number.isFinite(t)); },
    setTargetAtTime(v, t) { assert.ok(Number.isFinite(v) && Number.isFinite(t)); this.value = v; },
  });
  const node = (extra = {}) => { made.nodes++; return { connect() {}, disconnect() {}, gain: param(), ...extra }; };
  const source = () => node({ frequency: param(), detune: param(), start(t = 0) { made.starts++; assert.ok(t >= 0); }, stop() { this.onended?.(); } });
  class Ctx {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.sampleRate = 8000; this.destination = {}; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    createGain() { return node(); }
    createOscillator() { return source(); }
    createBufferSource() { return source(); }
    createBiquadFilter() { return node({ frequency: param(), Q: param() }); }
    createConvolver() { return node(); }
    createStereoPanner() { return node({ pan: param() }); }
    createDynamicsCompressor() { return node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }); }
    createBuffer(ch, n) { const d = Array.from({ length: ch }, () => new Float32Array(n)); return { getChannelData: (i) => d[i] }; }
  }
  return { Ctx, made };
}

test('audio: silent until unlocked, then every voice plays valid values', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { Ctx, made } = fakeContext();
  const a = new AudioEngine({ Context: Ctx });
  a.combo(3); // before any gesture: ignored
  assert.equal(made.nodes, 0);
  assert.equal(a.unlock(), true);
  assert.equal(a.ctx.state, 'running');
  for (const kind of ['bell', 'prism', 'mirror', 'crystal', 'arch']) for (let c = 1; c < 30; c++) a.combo(c, { kind, pan: c - 15 });
  a.shatter(4); a.sling(0); a.sling(1); a.tension(-5); a.land(1); a.surge(); a.sigh(); a.finale(true); a.finale(false); a.click();
  a.tick(); a.tick(true); a.hourglass(-1); a.gong(); a.combo(9, { octave: 1 });
  for (let i = 0; i < 2000; i++) { a.ctx.currentTime += 1 / 60; a.update({ energy: 1, wind: 1 }); }
  assert.ok(made.starts > 200);
  assert.equal(a.voices, 0, 'finished voices are released');
});

test('audio: mute persists and works before unlock', () => {
  const store = new Store('t', mapBackend());
  const a = new AudioEngine({ store, Context: fakeContext().Ctx });
  assert.equal(a.toggleMute(), true);
  const b = new AudioEngine({ store, Context: fakeContext().Ctx });
  assert.equal(b.muted, true);
  b.unlock();
  assert.equal(b.master.gain.value, 0);
  b.toggleMute();
  assert.ok(b.master.gain.value > 0);
});

test('audio: a browser without Web Audio, or one that throws, is harmless', () => {
  for (const Context of [null, class { constructor() { throw new Error('no device'); } }]) {
    const a = new AudioEngine({ Context });
    assert.equal(a.unlock(), false);
    a.combo(5); a.surge(); a.tick(true); a.hourglass(); a.gong(); a.update({}); a.toggleMute(); a.suspend(); a.resume();
  }
});
