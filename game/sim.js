// Ten Second Sun rules and physics. Pure logic: no DOM, canvas or audio, so
// the whole game runs under node:test. The view drains `events` each frame.
//
// World y grows downwards, so climbing means y gets smaller. `cam` is the
// world y at the top of the 1280-unit stage and only ever moves up.

import { TUNING } from './theme.js';

export const START_Y = 930;
export const WALL = 34;
const STAGE_W = 720;
const STAGE_H = 1280;
const PATH_STEP = 0.05; // seconds between samples of the orb's recorded path
const MIST = 70; // how far below the stage the orb may sink before it is lost

export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const multiplierFor = (chain) => Math.min(9, 1 + Math.floor(chain / 2));

// Where an object is at time t. Used by physics (at step time) and by the
// renderer (at interpolated time), so slow motion stays perfectly smooth.
export function pose(o, t, out = {}) {
  out.x = o.x;
  out.y = o.y;
  out.a = o.angle || 0;
  if (o.type === 'mirror') {
    out.a += Math.sin(t * o.rate + o.phase) * o.tilt;
    out.x += Math.sin(t * o.rate * 0.8 + o.phase) * o.travel;
  } else if (o.type !== 'terrace' && o.type !== 'wind') {
    out.y += Math.sin(t * 1.3 + o.phase) * 5;
  }
  return out;
}

export function gustStrength(w, t) {
  return 0.62 + 0.38 * Math.sin(t * 1.1 + w.phase);
}

// ---- Level templates --------------------------------------------------
// Written for a next terrace on the right (x about 505, up 600) and mirrored
// when it is on the left. `up` is height above the current terrace.
const TIERS = {
  bells: { from: 0, items: [['bell', 190, 235], ['bell', 330, 365], ['bell', 175, 500], ['hourglass', 345, 520]] },
  arch: { from: 0, items: [['arch', 235, 320], ['bell', 235, 520], ['crystal', 440, 235]] },
  prisms: { from: 1, items: [['prism', 215, 260], ['prism', 370, 385], ['crystal', 150, 425], ['crystal', 520, 300], ['hourglass', 250, 515]] },
  breeze: { from: 1, items: [['wind', 360, 310, { dir: 1, h: 230 }], ['crystal', 175, 235], ['crystal', 290, 315], ['crystal', 405, 375], ['bell', 165, 505], ['hourglass', 325, 500]] },
  mirrors: { from: 2, items: [['mirror', 130, 290, { angle: 0.55 }], ['prism', 335, 385], ['mirror', 590, 270, { angle: -0.6 }], ['bell', 170, 510]] },
  shuttle: { from: 2, items: [['mirror', 330, 270, { angle: 0, tilt: 0.16, travel: 120 }], ['bell', 170, 430], ['hourglass', 330, 425], ['prism', 270, 545]] },
  gateway: { from: 3, items: [['wind', 360, 420, { dir: -1, h: 220 }], ['arch', 245, 330], ['prism', 245, 335], ['crystal', 480, 260], ['bell', 130, 540]] },
  garden: { from: 3, items: [['crystal', 160, 220], ['crystal', 270, 270], ['prism', 400, 300], ['crystal', 290, 390], ['bell', 170, 475], ['hourglass', 315, 515], ['mirror', 600, 330, { angle: -0.7 }]] },
};
const ARCHED = { arch: true, gateway: true };
const TIER_NAMES = Object.keys(TIERS);

export const RADIUS = { bell: 40, prism: 38, crystal: 40, hourglass: 40 };
export const ARCH = { open: 70, height: 230 }; // half opening, full height
export const MIRROR = { half: 74, thick: 13 };
const SCARCE = { bell: 'prism', hourglass: 'crystal' };
const CHARGES = { bell: 2, prism: 2, mirror: 2 };

export class Sim {
  constructor({ mode = 'loop', seed = 1, tuning = TUNING } = {}) {
    this.mode = mode;
    this.seed = seed;
    this.k = tuning;
    this.rng = makeRng(seed);
    this.t = 0;
    this.cam = this.prevCam = 0;
    this.orb = { x: 360, y: START_Y - tuning.orbRadius, vx: 0, vy: 0, px: 360, py: START_Y - tuning.orbRadius };
    this.state = 'perched'; // perched | air | mist
    this.slings = tuning.airSlings[mode];
    this.aim = null;
    this.chain = 0;
    this.maxChain = 0;
    this.linger = 0;
    this.surge = 0;
    this.nextSurge = tuning.surgeAt;
    this.score = 0;
    this.top = START_Y;
    this.climbed = 0;
    this.clock = tuning.clockMax;
    this.elapsed = 0; // seconds lived, however often the dial was refilled
    this.epoch = 1;
    this.path = [this.orb.x, this.orb.y]; // this cycle's flight, sampled every PATH_STEP
    this.ghost = null;
    this.echoes = 0;
    this.lastLight = false;
    this.lastLightTime = 0;
    this.over = false;
    this.rung = 0;
    this.mist = null;
    this.wind = 0;
    this.objects = [];
    this.events = [];
    this.nextId = 1;
    this.tier = 0;
    this.perch = this.add('terrace', 360, START_Y, { half: 100, variant: 0, lit: true });
    this.genY = START_Y;
    this.genX = 360;
    this.generate();
  }

  emit(type, data = {}) { this.events.push({ type, ...data }); }

  get height() { return Math.max(0, Math.round((START_Y - this.top) / 40)); }
  get multiplier() { return multiplierFor(this.chain); }
  // Clockbreak stops the dial in the Loop. A Blitz is always ten honest seconds.
  get frozen() { return this.mode === 'loop' && this.surge > 0; }

  // ---- World generation -------------------------------------------------
  add(type, x, y, extra = {}) {
    const o = {
      id: this.nextId++, type, x, y,
      phase: this.rng() * 6.283,
      hit: -9, charges: CHARGES[type] || 1, lit: false, dead: false,
      ...extra,
    };
    this.objects.push(o);
    return o;
  }

  generate() {
    while (this.genY > this.cam - 900) this.addTier();
  }

  addTier() {
    const n = this.tier++;
    // Higher up, pieces that give time thin out: more points, fewer seconds.
    const thin = Math.min(0.94, Math.max(0, n - 3) * 0.06);
    const scarce = this.rng() < thin;
    let name;
    if (n === 0) name = 'bells';
    else if (n === 1) name = 'arch';
    else {
      const pool = TIER_NAMES.filter((k) => TIERS[k].from <= n && k !== this.lastTier && !(scarce && ARCHED[k]));
      name = pool[Math.floor(this.rng() * pool.length)];
    }
    this.lastTier = name;
    const right = n === 0 ? true : this.genX < 360;
    const jitter = () => (this.rng() - 0.5) * 24;
    const base = this.genY;
    for (const [kind, x, up, extra] of TIERS[name].items) {
      const type = SCARCE[kind] && this.rng() < thin ? SCARCE[kind] : kind;
      const fixed = type === 'wind' || type === 'arch';
      const ex = { ...extra };
      if (!right && ex.dir) ex.dir = -ex.dir;
      if (type === 'mirror') {
        ex.angle = (right ? 1 : -1) * ex.angle;
        ex.tilt ??= 0.2;
        ex.travel ??= 0;
        ex.rate = 0.9 + this.rng() * 0.5;
      }
      const px = (right ? x : STAGE_W - x) + (fixed ? 0 : jitter());
      this.add(type, px, base - up + (fixed ? 0 : jitter()), ex);
    }
    const tx = 505 + jitter() * 1.6;
    this.genX = right ? tx : STAGE_W - tx;
    this.genY = base - this.k.tierHeight;
    this.add('terrace', this.genX, this.genY, { half: 92, variant: n + 1 });
  }

  // ---- Slinging -----------------------------------------------------------
  canAim() {
    if (this.over || this.lastLight) return false;
    return this.state === 'perched' || (this.state === 'air' && this.slings > 0);
  }

  // (dx, dy) is the thumb's pull; the orb launches the opposite way.
  setPull(dx, dy) {
    const len = Math.hypot(dx, dy);
    if (!this.canAim() || len < this.k.pullDead) {
      this.aim = null;
      return null;
    }
    const power = Math.min(1, (len - this.k.pullDead) / (this.k.pullMax - this.k.pullDead));
    const speed = this.k.slingMin + (this.k.slingMax - this.k.slingMin) * power ** 0.85;
    const vx = (-dx / len) * speed;
    let vy = (-dy / len) * speed;
    // A perched orb can't be fired into the stone it is sitting on.
    if (this.state === 'perched') vy = Math.min(vy, -260);
    this.aim = { vx, vy, power };
    return this.aim;
  }

  clearPull() { this.aim = null; }

  release() {
    const a = this.aim;
    this.aim = null;
    if (!a || !this.canAim()) return false;
    const air = this.state === 'air';
    if (air) this.slings--;
    this.state = 'air';
    this.perch = null;
    this.orb.vx = a.vx;
    this.orb.vy = a.vy;
    this.emit('sling', { x: this.orb.x, y: this.orb.y, vx: a.vx, vy: a.vy, power: a.power, air });
    return true;
  }

  // Predicted flight as [x0, y0, x1, y1, ...], ignoring collisions.
  preview(count = 16, every = 0.05) {
    if (!this.aim) return [];
    const p = { x: this.orb.x, y: this.orb.y, vx: this.aim.vx, vy: this.aim.vy };
    const pts = [];
    const h = every / 4;
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < 4; j++) this.integrate(p, h, this.t + (i * 4 + j) * h);
      pts.push(p.x, p.y);
    }
    return pts;
  }

  // ---- Physics ------------------------------------------------------------
  integrate(p, dt, t) {
    let ax = 0;
    let ay = this.k.gravity * (this.surge > 0 ? 0.84 : 1);
    let wind = 0;
    for (const o of this.objects) {
      if (o.type !== 'wind') continue;
      const edge = 1 - Math.abs(p.y - o.y) / (o.h / 2);
      if (edge <= 0) continue;
      const s = gustStrength(o, t) * Math.min(1, edge * 4);
      ax += o.dir * 950 * s;
      ay -= 330 * s;
      wind = Math.max(wind, s);
    }
    p.vx += ax * dt;
    p.vy += ay * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const lo = WALL + this.k.orbRadius;
    const hi = STAGE_W - lo;
    if (p.x < lo) { p.x = lo; p.vx = Math.abs(p.vx) * 0.78; return -1; }
    if (p.x > hi) { p.x = hi; p.vx = -Math.abs(p.vx) * 0.78; return -1; }
    return wind;
  }

  step(dt) {
    const { orb } = this;
    orb.px = orb.x;
    orb.py = orb.y;
    this.prevCam = this.cam;
    this.t += dt;
    if (this.over) return; // the scene keeps breathing, the run is settled

    if (this.surge > 0) {
      this.surge -= dt;
      if (this.surge <= 0) {
        this.surge = 0;
        this.nextSurge = this.chain + this.k.surgeAt;
        this.emit('surgeEnd');
      }
    }

    if (this.state === 'perched') this.stepPerched(dt);
    else if (this.state === 'air') this.stepAir(dt);
    else this.stepMist(dt);

    const want = this.state === 'perched' ? this.perch.y - START_Y : orb.y - 600;
    if (want < this.cam) this.cam += (want - this.cam) * (1 - Math.exp(-(this.state === 'perched' ? 4.5 : 8) * dt));
    this.generate();
    if (this.objects.some((o) => o.dead || o.y > this.cam + STAGE_H + 700)) {
      this.objects = this.objects.filter((o) => !o.dead && o.y <= this.cam + STAGE_H + 700);
    }
  }

  stepPerched(dt) {
    this.wind = 0;
    if (this.chain > 0) {
      this.linger -= dt;
      if (this.linger <= 0) this.endChain('settled');
    }
    if (this.lastLight) this.finish();
  }

  stepAir(dt) {
    const { orb, k } = this;
    if (this.surge > 0) this.magnet(dt);
    const w = this.integrate(orb, dt, this.t);
    if (w < 0) this.emit('wall', { x: orb.x, y: orb.y, side: orb.x < 360 ? -1 : 1 });
    this.wind = Math.max(0, w);

    if (orb.y < this.top) {
      this.climbed += this.top - orb.y;
      this.top = orb.y;
      while (this.climbed >= 20) { this.climbed -= 20; this.score++; }
    }

    for (const o of this.objects) {
      if (Math.abs(o.y - orb.y) > 220) continue;
      this.collide(o);
      if (this.state !== 'air') return;
    }

    this.checkEcho();
    if (this.lastLight) {
      this.lastLightTime += dt;
      if (this.lastLightTime > 4) return this.finish();
    }
    if (orb.y - k.orbRadius > this.cam + STAGE_H + MIST) this.lose();
  }

  // During a surge the orb drifts towards the next thing it could ring.
  magnet(dt) {
    let best = null;
    let bestD = 270;
    for (const o of this.objects) {
      if (!RADIUS[o.type] || o.dead || o.charges <= 0) continue;
      const d = Math.hypot(o.x - this.orb.x, o.y - this.orb.y);
      if (d < bestD && d > 20) { best = o; bestD = d; }
    }
    if (!best) return;
    this.orb.vx += ((best.x - this.orb.x) / bestD) * 1100 * dt;
    this.orb.vy += ((best.y - this.orb.y) / bestD) * 500 * dt;
  }

  collide(o) {
    const { orb } = this;
    const r = this.k.orbRadius;
    if (o.type === 'terrace') {
      const crossed = orb.py + r <= o.y + 1 && orb.y + r >= o.y;
      if (orb.vy > 0 && crossed && Math.abs(orb.x - o.x) < o.half) this.land(o);
      return;
    }
    if (o.type === 'wind' || o.dead) return;
    const p = pose(o, this.t, SCRATCH);

    if (o.type === 'arch') {
      const crossed = (orb.py - p.y) * (orb.y - p.y) <= 0;
      if (!o.lit && crossed && Math.abs(orb.x - p.x) < ARCH.open) {
        o.lit = true;
        this.link(o, p.x, p.y);
      }
      return;
    }

    if (o.type === 'mirror') {
      const ux = Math.cos(p.a), uy = Math.sin(p.a);
      const rx = orb.x - p.x, ry = orb.y - p.y;
      const along = Math.max(-MIRROR.half, Math.min(MIRROR.half, rx * ux + ry * uy));
      const cx = p.x + ux * along, cy = p.y + uy * along;
      let nx = orb.x - cx, ny = orb.y - cy;
      const d = Math.hypot(nx, ny);
      if (d >= r + MIRROR.thick) return;
      if (d > 0.001) { nx /= d; ny /= d; } else { nx = uy; ny = -ux; }
      orb.x = cx + nx * (r + MIRROR.thick + 0.5);
      orb.y = cy + ny * (r + MIRROR.thick + 0.5);
      const vn = orb.vx * nx + orb.vy * ny;
      if (vn >= 0) return;
      orb.vx -= 2 * vn * nx;
      orb.vy -= 2 * vn * ny;
      this.setSpeed(Math.max(820, Math.hypot(orb.vx, orb.vy)));
      if (this.t - o.hit > 0.25) this.touch(o, cx, cy);
      return;
    }

    const dx = orb.x - p.x, dy = orb.y - p.y;
    const d = Math.hypot(dx, dy) || 1;
    if (d > r + RADIUS[o.type] || o.charges <= 0 || this.t - o.hit < 0.45) return;
    if (o.type === 'bell') {
      // Bells always toss the orb upwards, whichever way it came in.
      orb.vx = orb.vx * 0.55 + (dx / d) * 330;
      orb.vy = -Math.min(1180, Math.max(860, Math.abs(orb.vy) * 0.85));
    } else if (o.type === 'prism') {
      // Prisms bend the path upwards and accelerate it.
      const sp = Math.hypot(orb.vx, orb.vy) || 1;
      orb.vx = orb.vx / sp + (dx / d) * 0.35;
      orb.vy = -Math.abs(orb.vy / sp) - 0.75;
      this.setSpeed(1130);
    } else {
      o.dead = true;
      orb.vy = Math.min(orb.vy, orb.vy * 0.6 - 260); // small lift, no deflection
    }
    this.touch(o, p.x, p.y);
  }

  setSpeed(s) {
    const { orb } = this;
    const v = Math.hypot(orb.vx, orb.vy) || 1;
    orb.vx *= s / v;
    orb.vy *= s / v;
  }

  touch(o, x, y) {
    o.hit = this.t;
    if (o.charges > 0) {
      o.charges--;
      this.link(o, x, y);
    } else {
      this.emit('tock', { x, y });
    }
  }

  // Everything that extends a chain comes through here.
  link(o, x, y) {
    this.chain++;
    this.maxChain = Math.max(this.maxChain, this.chain);
    this.rung++;
    this.slings = Math.min(this.k.airSlings[this.mode], this.slings + 1);
    const points = this.k.points[o.type] * this.multiplier * (this.surge > 0 ? 2 : 1);
    this.score += points;

    const time = this.refill(o);
    this.emit('link', { kind: o.type, id: o.id, x, y, chain: this.chain, points, time, surge: this.surge > 0 });

    if (this.surge <= 0 && this.chain >= this.nextSurge) {
      this.surge = this.k.surgeTime;
      this.emit('surge', { x, y });
    }
  }

  // Seconds a strike puts back on the dial. The dial never holds more than ten.
  refill(o) {
    const gift = this.k.refill[o.type];
    if (!gift || this.mode !== 'loop' || this.lastLight) return 0;
    // One bell can't be milked forever: after a few strikes it only scores.
    o.paid = (o.paid || 0) + 1;
    if (o.paid > this.k.paidStrikes) return 0;
    const before = this.clock;
    this.clock = Math.min(this.k.clockMax, before + gift);
    return this.clock - before;
  }

  land(o) {
    const { orb } = this;
    const speed = orb.vy;
    orb.y = o.y - this.k.orbRadius;
    orb.x = Math.max(o.x - o.half + 16, Math.min(o.x + o.half - 16, orb.x));
    orb.vx = orb.vy = 0;
    this.state = 'perched';
    this.perch = o;
    this.slings = this.k.airSlings[this.mode];
    this.linger = this.k.linger[this.mode];
    const fresh = !o.lit;
    if (fresh) {
      o.lit = true;
      this.score += 25 * this.multiplier;
    }
    this.emit('land', { x: orb.x, y: o.y, speed, fresh, points: fresh ? 25 * this.multiplier : 0 });
  }

  endChain(reason) {
    if (this.chain > 0) this.emit('chainEnd', { chain: this.chain, reason });
    this.chain = 0;
    this.nextSurge = this.k.surgeAt;
    for (const o of this.objects) if (CHARGES[o.type]) o.charges = CHARGES[o.type];
  }

  // Fell into the mist: it carries the orb back to the lowest visible terrace.
  lose() {
    this.aim = null;
    this.surge = 0;
    this.endChain('mist');
    if (this.lastLight) return this.finish();
    let home = null;
    for (const o of this.objects) {
      if (o.type === 'terrace' && o.y < this.cam + STAGE_H - 90 && (!home || o.y > home.y)) home = o;
    }
    const cost = Math.min(this.k.fallPenalty[this.mode], this.clock);
    this.clock -= cost;
    this.state = 'mist';
    this.mist = { t: 0, x: this.orb.x, y: this.orb.y, home };
    this.emit('mist', { x: this.orb.x, y: this.orb.y, cost });
  }

  stepMist(dt) {
    const m = this.mist;
    m.t = Math.min(1, m.t + dt / 0.75);
    const e = m.t * m.t * (3 - 2 * m.t);
    const ty = m.home.y - this.k.orbRadius;
    this.orb.x = m.x + (m.home.x - m.x) * e;
    this.orb.y = m.y + (ty - m.y) * e - Math.sin(e * Math.PI) * 90;
    if (m.t < 1) return;
    this.orb.y = ty;
    this.orb.vx = this.orb.vy = 0;
    this.state = 'perched';
    this.perch = m.home;
    this.mist = null;
    this.slings = this.k.airSlings[this.mode];
    this.linger = 0;
    this.emit('return', { x: this.orb.x, y: m.home.y });
  }

  // ---- The ten-second dial ------------------------------------------------
  // The caller picks the time base: world time stretches while aiming, wall
  // time does not.
  tickClock(dt) {
    if (this.over || this.lastLight) return;
    const before = this.clock;
    const frozen = this.frozen;
    this.elapsed += frozen ? dt : Math.min(dt, before);
    if (!frozen) {
      this.clock = before - dt > 1e-6 ? before - dt : 0;
      const left = Math.ceil(this.clock);
      if (left < Math.ceil(before) && left >= 1 && left <= 3) this.emit('tick', { left });
    }
    this.recordPath();
    while (this.elapsed + 1e-6 >= this.epoch * this.k.epochTime) this.grandChime();
    if (this.clock > 0) return;
    this.aim = null;
    if (this.mode === 'blitz') return this.finish();
    this.lastLight = true; // whatever is still in flight may finish its arc
    this.emit('lastLight', { x: this.orb.x, y: this.orb.y, air: this.state === 'air' });
  }

  get cycleTime() { return this.elapsed - (this.epoch - 1) * this.k.epochTime; }

  recordPath() {
    const { path, orb } = this;
    const want = Math.min(this.k.epochTime, this.cycleTime) / PATH_STEP;
    const lx = path[path.length - 2], ly = path[path.length - 1];
    const missing = Math.floor(want + 1e-6) + 1 - path.length / 2;
    for (let i = 1; i <= missing; i++) path.push(lx + ((orb.x - lx) * i) / missing, ly + ((orb.y - ly) * i) / missing);
  }

  // Every ten seconds lived: a new epoch, and the last ten seconds return as a
  // golden echo. The camera only climbs, so the echo is lifted to start where
  // the orb is now; otherwise it would replay far below the screen.
  grandChime() {
    const { orb, path } = this;
    this.epoch++;
    const lift = orb.y - path[1];
    this.ghost = { pts: path.map((v, i) => (i % 2 ? v + lift : v)), found: 0, foundAt: -9 };
    this.path = [orb.x, orb.y];
    this.emit('epoch', { epoch: this.epoch, seconds: (this.epoch - 1) * this.k.epochTime, x: orb.x, y: orb.y });
  }

  // Where last cycle's orb is right now.
  echoAt(time = this.cycleTime, out = {}) {
    const p = this.ghost.pts;
    const f = Math.max(0, Math.min(p.length / 2 - 1, time / PATH_STEP));
    const i = Math.min(p.length / 2 - 2, Math.floor(f)) * 2;
    const u = f - i / 2;
    out.x = p[i] + (p[i + 2] - p[i]) * u;
    out.y = p[i + 1] + (p[i + 3] - p[i + 1]) * u;
    return out;
  }

  checkEcho() {
    const { ghost, orb } = this;
    const e = this.k.echo;
    if (!ghost || this.lastLight || this.cycleTime < e.arm) return;
    if (ghost.found >= e.perCycle || this.elapsed - ghost.foundAt < e.cooldown) return;
    for (let i = 0; i < ghost.pts.length; i += 2) {
      if (Math.hypot(ghost.pts[i] - orb.x, ghost.pts[i + 1] - orb.y) > e.radius) continue;
      ghost.found++;
      ghost.foundAt = this.elapsed;
      this.echoes++;
      this.score += e.points;
      this.emit('echo', { x: orb.x, y: orb.y, points: e.points });
      return;
    }
  }

  finish() {
    if (this.over) return;
    this.over = true;
    this.aim = null;
    this.emit('over', { score: this.score, maxChain: this.maxChain, height: this.height, rung: this.rung, epoch: this.epoch, elapsed: this.elapsed });
  }

  drain() {
    const e = this.events;
    this.events = [];
    return e;
  }
}

const SCRATCH = {};
