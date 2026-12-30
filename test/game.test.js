import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim, START_Y, WALL, MIRROR, multiplierFor, pose } from '../game/sim.js';
import { SKIES, SURGE_SKY, STONE, TUNING } from '../game/theme.js';

const DT = 1 / 120;
const run = (sim, seconds, each) => { for (let i = 0; i < seconds * 120; i++) { sim.step(DT); each?.(sim); } };
const types = (sim) => sim.drain().map((e) => e.type);

// A sim holding only its starting terrace plus whatever the test adds.
function bare(opts) {
  const s = new Sim(opts);
  s.generate = () => {};
  s.objects = [s.perch];
  s.drain();
  return s;
}
function fly(s, x, y, vx, vy) {
  Object.assign(s.orb, { x, y, vx, vy, px: x, py: y });
  s.state = 'air';
  s.perch = null;
}

test('sling: pulling down launches up, and strength follows pull length', () => {
  const s = bare();
  const soft = s.setPull(0, 60);
  const hard = s.setPull(0, 250);
  assert.ok(soft.vy < 0 && hard.vy < soft.vy);
  assert.equal(hard.power, 1);
  assert.equal(Math.hypot(hard.vx, hard.vy), TUNING.slingMax);
  assert.equal(s.setPull(0, 9999).power, 1);
  assert.ok(s.setPull(80, 80).vx < 0, 'direction is opposite to the pull');
});

test('sling: a tiny pull cancels, and a perched orb never fires into stone', () => {
  const s = bare();
  assert.equal(s.setPull(3, 5), null);
  assert.equal(s.release(), false);
  assert.equal(s.state, 'perched');
  assert.ok(s.setPull(0, -200).vy < 0);
});

test('sling: mid-air slings are limited and refill on landing', () => {
  const s = bare({ mode: 'arcade' });
  s.setPull(0, 200);
  s.release();
  for (let i = 0; i < TUNING.airSlings.arcade; i++) {
    assert.equal(s.canAim(), true);
    s.setPull(0, 100);
    assert.equal(s.release(), true);
  }
  assert.equal(s.canAim(), false);
  run(s, 3);
  assert.equal(s.state, 'perched');
  assert.equal(s.slings, TUNING.airSlings.arcade);
});

test('sling: the preview matches the real flight', () => {
  const s = bare();
  s.setPull(-60, 200);
  const pts = s.preview(12, 0.05);
  s.release();
  run(s, 0.6);
  assert.ok(Math.hypot(pts.at(-2) - s.orb.x, pts.at(-1) - s.orb.y) < 12);
});

test('physics: terraces are one-way, walls contain the orb', () => {
  const s = bare();
  s.add('terrace', 360, 500, { half: 92, variant: 1 });
  fly(s, 360, 640, 0, -900);
  run(s, 0.25);
  assert.ok(s.orb.y < 500 && s.state === 'air', 'passes up through the slab');
  run(s, 1.5);
  assert.equal(s.state, 'perched');
  assert.equal(s.orb.y, 500 - TUNING.orbRadius);

  const w = bare();
  fly(w, 360, 400, 1500, -600);
  run(w, 0.6, () => assert.ok(w.orb.x >= WALL + 26 && w.orb.x <= 720 - WALL - 26));
  assert.ok(types(w).includes('wall'));
});

test('physics: bells always toss the orb upwards, from any side', () => {
  for (const [dx, dy, vx, vy] of [[0, -75, 0, 800], [0, 75, 0, -700], [-75, 0, 700, 0], [75, 0, -700, 100]]) {
    const s = bare();
    s.add('bell', 360, 400, { phase: 0 });
    fly(s, 360 + dx, 400 + dy, vx, vy);
    run(s, 0.12);
    assert.equal(s.chain, 1);
    assert.ok(s.orb.vy < -500);
  }
});

test('physics: mirrors reflect and never let the orb through', () => {
  for (const angle of [0, 0.5, -0.5]) {
    const s = bare();
    s.add('mirror', 360, 500, { angle, tilt: 0, travel: 0, rate: 1 });
    fly(s, 360, 400, 0, 1400);
    run(s, 0.3, () => {
      const nx = -Math.sin(angle), ny = Math.cos(angle);
      const side = (s.orb.x - 360) * nx + (s.orb.y - 500) * ny;
      if (Math.hypot(s.orb.x - 360, s.orb.y - 500) < MIRROR.half) assert.ok(side < 0);
    });
    assert.ok(s.chain >= 1);
  }
});

test('physics: crystals shatter once and arches count once', () => {
  const s = bare();
  const c = s.add('crystal', 360, 600);
  const a = s.add('arch', 360, 350);
  fly(s, 360, 700, 0, -1400);
  run(s, 1.2);
  assert.equal(c.dead, true);
  assert.ok(!s.objects.includes(c));
  assert.equal(a.lit, true);
  assert.equal(s.rung, 2);
});

test('physics: wind carries the orb the way it blows', () => {
  for (const dir of [1, -1]) {
    const s = bare();
    s.add('wind', 360, 500, { dir, h: 400, phase: 0 });
    fly(s, 360, 500, 0, -300);
    run(s, 0.3);
    assert.ok((s.orb.x - 360) * dir > 10);
  }
});

test('pose: motion is a pure function of time', () => {
  const m = { type: 'mirror', x: 100, y: 200, angle: 0.3, tilt: 0.2, travel: 50, rate: 1, phase: 1 };
  assert.deepEqual(pose(m, 2.5), pose(m, 2.5));
  assert.notDeepEqual(pose(m, 2.5), pose(m, 2.6));
});

test('scoring: multiplier steps up with the chain and is capped', () => {
  assert.deepEqual([0, 1, 2, 4, 5, 16, 500].map(multiplierFor), [1, 1, 2, 3, 3, 9, 9]);
});

test('scoring: points use kind, multiplier and surge', () => {
  const s = bare({ mode: 'zen' });
  const got = [];
  for (let i = 0; i < 7; i++) {
    s.link({ type: 'bell', id: 1 }, 0, 0);
    got.push(s.drain().find((e) => e.type === 'link').points);
  }
  // The fifth link starts the surge; doubling applies from the sixth.
  assert.deepEqual(got, [50, 100, 100, 150, 150, 400, 400]);
  assert.equal(s.score, got.reduce((a, b) => a + b));
});

test('surge: begins at five links, fades, and needs five more to return', () => {
  const s = bare({ mode: 'zen' });
  const link = () => s.link({ type: 'bell', id: 1 }, 0, 0);
  for (let i = 0; i < 4; i++) link();
  assert.equal(s.surge, 0);
  link();
  assert.equal(s.surge, TUNING.surgeTime);
  s.stepPerched = () => {}; // hold the chain open while time passes
  run(s, TUNING.surgeTime + 0.1);
  assert.equal(s.surge, 0);
  for (let i = 0; i < 4; i++) link();
  assert.equal(s.surge, 0);
  link();
  assert.ok(s.surge > 0);
});

test('chain: survives a quick re-sling, ends when the orb settles', () => {
  const s = bare({ mode: 'arcade' });
  s.chain = 4;
  s.land(s.objects[0]);
  run(s, TUNING.linger.arcade * 0.7);
  assert.equal(s.chain, 4);
  s.setPull(0, 120);
  s.release();
  run(s, 2);
  assert.equal(s.state, 'perched');
  run(s, TUNING.linger.arcade + 0.1);
  assert.equal(s.chain, 0);
  assert.ok(types(s).includes('chainEnd'));
});

test('chain: a bell rings twice, then rests until the chain ends', () => {
  const s = bare({ mode: 'zen' });
  const b = s.add('bell', 360, 700, { phase: 0 });
  for (let i = 0; i < 3; i++) { fly(s, 360, 620, 0, 500); run(s, 0.6); }
  assert.equal(s.rung, 2);
  assert.equal(b.charges, 0);
  s.endChain('settled');
  assert.equal(b.charges, 2);
});

test('mist: Arcade loses time, Zen loses nothing, and both return to a terrace', () => {
  for (const mode of ['arcade', 'zen']) {
    const s = bare({ mode });
    s.score = 500;
    s.chain = 3;
    fly(s, 660, 1300, 0, 900);
    run(s, 1.5);
    assert.equal(s.state, 'perched');
    assert.equal(s.chain, 0);
    assert.equal(s.score, 500);
    assert.equal(s.clock, mode === 'arcade' ? 87 : Infinity);
    assert.ok(types(s).includes('mist'));
  }
});

test('clock: Arcade ends once, after the last flight; Zen never does', () => {
  const s = bare({ mode: 'arcade' });
  s.setPull(0, 200);
  s.release();
  s.tickClock(91);
  assert.equal(s.over, false);
  assert.equal(s.canAim(), false);
  run(s, 6);
  assert.equal(s.over, true);
  assert.equal(types(s).filter((t) => t === 'over').length, 1);
  const score = s.score;
  run(s, 1);
  assert.equal(s.score, score);

  const z = bare({ mode: 'zen' });
  z.tickClock(1e6);
  assert.equal(z.over || z.lastLight, false);
});

test('clock: time bonuses shrink, so no run lasts forever', () => {
  const s = bare({ mode: 'arcade' });
  let gained = 0;
  for (let i = 0; i < 3000; i++) {
    s.clock = 10;
    s.link({ type: 'crystal', id: 1 }, 0, 0);
    gained += s.clock - 10;
    assert.ok(s.clock <= TUNING.arcadeTime);
  }
  assert.ok(gained < 90, `total bonus ${gained.toFixed(1)}s`);
});

test('world: one seed gives one world, and other seeds differ', () => {
  const layout = (seed) => {
    const s = new Sim({ seed });
    s.cam = -6000;
    s.generate();
    return s.objects.map((o) => [o.type, o.x, o.y]);
  };
  assert.deepEqual(layout(7), layout(7));
  assert.notDeepEqual(layout(7), layout(8));
});

test('world: pieces stay on stage, clear of terraces, and terraces stay in reach', () => {
  const reach = TUNING.slingMax ** 2 / (2 * TUNING.gravity);
  for (let seed = 1; seed <= 40; seed++) {
    const s = new Sim({ seed });
    s.cam = -15000;
    s.generate();
    const terraces = s.objects.filter((o) => o.type === 'terrace');
    for (let i = 1; i < terraces.length; i++) {
      const rise = terraces[i - 1].y - terraces[i].y;
      assert.ok(rise > 0 && rise < reach - 60, 'one full sling clears the next terrace');
    }
    for (const o of s.objects) {
      if (o.type === 'wind') continue;
      const half = o.type === 'mirror' ? MIRROR.half * Math.cos(Math.abs(o.angle) - o.tilt) + o.travel : 40;
      assert.ok(o.x - half >= 0 && o.x + half <= 720, `${o.type} at ${o.x} is on stage`);
      if (o.type === 'terrace' || o.type === 'arch') continue;
      for (const t of terraces) {
        const inside = Math.abs(o.x - t.x) < 90 && o.y > t.y - 40 && o.y < t.y + 160;
        assert.ok(!inside, `seed ${seed}: ${o.type} overlaps a terrace`);
      }
    }
  }
});

test('soak: a simple player climbs for minutes with sane, bounded state', () => {
  for (const [mode, seed] of [['zen', 3], ['zen', 11], ['arcade', 5]]) {
    const s = new Sim({ mode, seed });
    let cam = s.cam;
    for (let i = 0; i < 120 * 150 && !s.over; i++) {
      s.tickClock(DT);
      if (s.state === 'perched' && i % 40 === 0) {
        const next = s.objects.filter((o) => o.type === 'terrace' && o.y < s.orb.y - 100).sort((a, b) => b.y - a.y)[0];
        const vy = Math.sqrt(2 * TUNING.gravity * (s.orb.y - next.y + 90));
        const t = vy / TUNING.gravity + 0.3;
        // Vary the aim a little each time, as a person would.
        const vx = (next.x - s.orb.x) / t + Math.sin(i) * 60;
        const v = Math.hypot(vx, vy);
        const power = Math.min(1, ((v - TUNING.slingMin) / (TUNING.slingMax - TUNING.slingMin)) ** (1 / 0.85));
        const len = TUNING.pullDead + power * (TUNING.pullMax - TUNING.pullDead);
        s.setPull((-vx / v) * len, (vy / v) * len);
        s.release();
      }
      s.step(DT);
      assert.ok(Number.isFinite(s.orb.x + s.orb.y + s.orb.vx + s.orb.vy + s.cam));
      assert.ok(s.cam <= cam, 'the camera never sinks');
      cam = s.cam;
      assert.ok(s.objects.length < 80);
      s.drain();
    }
    assert.ok(START_Y - s.top > 6000, `${mode} climbed only ${START_Y - s.top}`);
    if (mode === 'arcade') assert.equal(s.over, true);
  }
});

test('theme: every colour is a full hex value and skies share one shape', () => {
  const hex = /^#[0-9a-f]{6}$/i;
  for (const s of [...SKIES, SURGE_SKY]) {
    assert.equal(s.stops.length, 5);
    for (const c of [...s.stops, s.haze, s.veil, s.ridge, s.sun]) assert.match(c, hex);
  }
  for (const m of STONE) for (const c of Object.values(m)) assert.match(c, hex);
});
