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
  const s = bare({ mode: 'loop' });
  s.setPull(0, 200);
  s.release();
  for (let i = 0; i < TUNING.airSlings.loop; i++) {
    assert.equal(s.canAim(), true);
    s.setPull(0, 100);
    assert.equal(s.release(), true);
  }
  assert.equal(s.canAim(), false);
  run(s, 3);
  assert.equal(s.state, 'perched');
  assert.equal(s.slings, TUNING.airSlings.loop);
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
  const s = bare({ mode: 'blitz' });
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
  const s = bare({ mode: 'blitz' });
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
  const s = bare({ mode: 'loop' });
  s.chain = 4;
  s.land(s.objects[0]);
  run(s, TUNING.linger.loop * 0.7);
  assert.equal(s.chain, 4);
  s.setPull(0, 120);
  s.release();
  run(s, 2);
  assert.equal(s.state, 'perched');
  run(s, TUNING.linger.loop + 0.1);
  assert.equal(s.chain, 0);
  assert.ok(types(s).includes('chainEnd'));
});

test('chain: a bell rings twice, then rests until the chain ends', () => {
  const s = bare({ mode: 'blitz' });
  const b = s.add('bell', 360, 700, { phase: 0 });
  for (let i = 0; i < 3; i++) { fly(s, 360, 620, 0, 500); run(s, 0.6); }
  assert.equal(s.rung, 2);
  assert.equal(b.charges, 0);
  s.endChain('settled');
  assert.equal(b.charges, 2);
});

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
const strike = (s, type) => {
  s.link({ type, id: 1 }, 0, 0);
  return s.drain().find((e) => e.type === 'link');
};

test('mist: a fall costs the Loop a second, a Blitz nothing, and both return to a terrace', () => {
  for (const mode of ['loop', 'blitz']) {
    const s = bare({ mode });
    s.score = 500;
    s.chain = 3;
    fly(s, 660, 1300, 0, 900);
    run(s, 1.5);
    assert.equal(s.state, 'perched');
    assert.equal(s.chain, 0);
    assert.equal(s.score, 500);
    assert.equal(s.clock, 10 - TUNING.fallPenalty[mode]);
    assert.ok(types(s).includes('mist'));
  }
});

test('hourglass: shatters once, gives time and counts towards the chain', () => {
  const s = bare({ mode: 'loop' });
  const h = s.add('hourglass', 360, 600);
  s.clock = 4;
  fly(s, 360, 700, 0, -1200);
  run(s, 0.6);
  assert.equal(h.dead, true);
  assert.ok(!s.objects.includes(h));
  assert.deepEqual([s.rung, s.chain], [1, 1]);
  near(s.clock, 6.4);
  assert.equal(s.drain().find((e) => e.type === 'link').kind, 'hourglass');
});

test('loop: starts at 10.00 and refills by kind', () => {
  assert.equal(new Sim({ mode: 'loop' }).clock, 10);
  for (const [type, want] of [['bell', 1.1], ['hourglass', 2.4], ['arch', 7], ['prism', 0], ['mirror', 0], ['crystal', 0]]) {
    const s = bare({ mode: 'loop' });
    s.clock = 3;
    near(strike(s, type).time, want);
    near(s.clock, 3 + want);
  }
});

test('loop: no refill ever lifts the dial above 10.00', () => {
  for (const type of ['bell', 'hourglass', 'arch']) {
    const s = bare({ mode: 'loop' });
    s.clock = 9.5;
    near(strike(s, type).time, 0.5);
    assert.equal(s.clock, 10);
    assert.equal(strike(s, type).time, 0);
    assert.equal(s.clock, 10);
  }
});

test('loop: one bell stops giving time after two strikes', () => {
  const s = bare({ mode: 'loop' });
  const bell = { type: 'bell', id: 1 };
  s.clock = 2;
  for (let i = 0; i < 6; i++) s.link(bell, 0, 0);
  near(s.clock, 2 + 2 * TUNING.refill.bell);
});

test('loop: at 0.00 the last flight may finish, then the run ends once', () => {
  const s = bare({ mode: 'loop' });
  s.setPull(0, 200);
  s.release();
  s.tickClock(11);
  assert.deepEqual([s.clock, s.over, s.lastLight, s.canAim()], [0, false, true, false]);
  assert.equal(strike(s, 'hourglass').time, 0, 'nothing revives a spent dial');
  run(s, 6);
  assert.equal(s.over, true);
  assert.equal(types(s).filter((t) => t === 'over').length, 1);
  const score = s.score;
  run(s, 1);
  assert.equal(s.score, score);
});

test('blitz: starts at 10.00, never refills, ends exactly at 0.00', () => {
  const s = bare({ mode: 'blitz' });
  assert.equal(s.clock, 10);
  fly(s, 360, 400, 0, -200);
  let ticks = 0;
  while (!s.over) {
    s.tickClock(DT);
    ticks++;
    const before = s.clock;
    if (!s.over && ticks % 60 === 0) {
      for (const type of ['bell', 'hourglass', 'arch']) assert.equal(strike(s, type).time, 0);
    }
    assert.equal(s.clock, before);
  }
  assert.equal(ticks, 1200, 'ten seconds of 120 Hz ticks');
  assert.equal(s.clock, 0);
  near(s.elapsed, 10);
  assert.ok(s.score > 0 && s.maxChain > 0, 'strikes still chain and score');
  assert.equal(types(s).filter((t) => t === 'over').length, 1);
});

test('clockbreak: freezes the Loop dial, then lets it run on', () => {
  const s = bare({ mode: 'loop' });
  s.clock = 5;
  for (let i = 0; i < 5; i++) strike(s, 'prism');
  assert.equal(s.frozen, true);
  s.stepPerched = () => {};
  const both = (seconds) => run(s, seconds, () => s.tickClock(DT));
  both(TUNING.surgeTime - 0.1);
  assert.equal(s.clock, 5);
  near(s.elapsed, TUNING.surgeTime - 0.1, 0.01);
  both(1.1);
  assert.equal(s.frozen, false);
  near(s.clock, 4, 0.02);
});

test('clockbreak: doubles Blitz points but never stops its dial', () => {
  const s = bare({ mode: 'blitz' });
  for (let i = 0; i < 5; i++) strike(s, 'prism');
  assert.ok(s.surge > 0);
  assert.equal(s.frozen, false);
  s.tickClock(1);
  near(s.clock, 9);
  assert.equal(strike(s, 'bell').points, 50 * 4 * 2);
});

test('heartbeat: one tick each at 3, 2 and 1, and none while frozen', () => {
  const s = bare({ mode: 'loop' });
  const beats = [];
  for (let i = 0; i < 1200; i++) { s.tickClock(DT); beats.push(...s.drain().filter((e) => e.type === 'tick').map((e) => e.left)); }
  assert.deepEqual(beats, [3, 2, 1]);
  const f = bare({ mode: 'loop' });
  f.clock = 3.001;
  f.surge = 4;
  f.tickClock(2);
  assert.deepEqual(types(f), []);
});

test('epochs: every ten seconds lived rings once, even while refills keep the dial up', () => {
  const s = bare({ mode: 'loop' });
  const rings = [];
  for (let i = 1; i <= 35 * 120; i++) {
    if (i % 600 === 0) strike(s, 'arch');
    s.tickClock(DT);
    for (const e of s.drain()) if (e.type === 'epoch') rings.push([e.epoch, e.seconds, Math.round(i / 120)]);
  }
  assert.deepEqual(rings, [[2, 10, 10], [3, 20, 20], [4, 30, 30]]);
  assert.equal(s.epoch, 4);
  near(s.elapsed, 35, 1e-3);
});

test('echo: the chime records the last ten seconds of flight, lifted to the orb', () => {
  const s = bare({ mode: 'loop' });
  assert.equal(s.ghost, null);
  const flown = [];
  for (let i = 0; i < 1200; i++) {
    const a = i / 100;
    Object.assign(s.orb, { x: 360 + 200 * Math.sin(a), y: 800 - i });
    flown.push([s.orb.x, s.orb.y]);
    s.clock = 10;
    s.tickClock(DT);
  }
  assert.equal(s.epoch, 2);
  const { pts } = s.ghost;
  assert.equal(pts.length / 2, 201);
  const lift = s.orb.y - (START_Y - TUNING.orbRadius);
  near(s.echoAt(5).x, flown[599][0], 3);
  near(s.echoAt(5).y, flown[599][1] + lift, 3);
  near(s.echoAt(0).y, s.orb.y);
  assert.deepEqual(s.path.length, 2, 'a new recording has begun');
});

test('echo: crossing pays 120, on a cooldown, a few times per cycle', () => {
  const s = bare({ mode: 'loop' });
  s.tickClock(9.99);
  s.clock = 10;
  s.tickClock(0.02);
  assert.equal(s.epoch, 2);
  s.integrate = () => 0; // hover where the echo is
  fly(s, s.ghost.pts[0], s.ghost.pts[1], 0, 0);
  const paid = [];
  let score = 0;
  for (let i = 0; i < 9.5 * 120; i++) {
    s.clock = 10;
    s.tickClock(DT);
    s.step(DT);
    for (const e of s.drain()) if (e.type === 'echo') { paid.push(s.cycleTime); score += e.points; }
  }
  assert.equal(paid.length, TUNING.echo.perCycle);
  assert.equal(score, 120 * paid.length);
  assert.equal(s.echoes, paid.length);
  assert.ok(paid[0] >= TUNING.echo.arm, 'not paid for simply standing at the start');
  for (let i = 1; i < paid.length; i++) assert.ok(paid[i] - paid[i - 1] >= TUNING.echo.cooldown - 1e-6);

  fly(s, 60, s.orb.y - 5000, 0, 0);
  s.ghost.found = 0;
  s.step(DT);
  assert.ok(!types(s).includes('echo'), 'far away pays nothing');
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

test('world: pieces that give time thin out with height', () => {
  const share = (from, to) => {
    let time = 0, all = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = new Sim({ seed });
      s.cam = -20000;
      s.generate();
      for (const o of s.objects) {
        const up = START_Y - o.y;
        if (o.type === 'terrace' || o.type === 'wind' || up < from || up > to) continue;
        all++;
        if (TUNING.refill[o.type]) time++;
      }
    }
    return time / all;
  };
  const low = share(0, 2400), high = share(14000, 20000);
  assert.ok(low > 0.6 && high < 0.15, `${low.toFixed(2)} low down, ${high.toFixed(2)} high up`);
});

test('soak: a simple player climbs for minutes with sane, bounded state', () => {
  for (const [mode, seed] of [['loop', 3], ['loop', 11], ['loop', 5]]) {
    const s = new Sim({ mode, seed });
    let cam = s.cam;
    for (let i = 0; i < 120 * 150 && !s.over; i++) {
      if (i < 120 * 100) s.clock = 10; // hold the dial up, then let it run out
      s.tickClock(DT);
      assert.ok(s.clock <= 10);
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
    assert.ok(s.epoch >= 11);
    assert.equal(s.over, true);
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
