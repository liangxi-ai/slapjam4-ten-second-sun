// Solstice Drift, the flagship game: joins the pure simulation (sim.js) to
// input, sound, effects and drawing. The HUD listens through `onHud`,
// `onState` and `onOver` and never reaches into the simulation.

import { Sim, pose, gustStrength, multiplierFor, START_Y } from './sim.js';
import { Art, skyAt, tint } from './art.js';
import { COLOR, COPY, TUNING } from './theme.js';
import { Spring, clamp, damp, easeOutBack, lerp, smooth } from '../engine/fx.js';

const TAU = Math.PI * 2;
const SPARK = [COLOR.goldLight, COLOR.gold, COLOR.porcelain, '#ffd0b4'];
const SHARDS = ['#ffe3d2', '#f7a58b', '#fffaf3', '#ee8b73'];
const TRAIL = 30;

export class SolsticeGame {
  constructor({ viewport, loop, audio, fx, store, seed }) {
    Object.assign(this, { viewport, loop, audio, fx, store });
    this.art = new Art();
    this.state = 'title'; // title | playing | paused | over
    this.onHud = this.onState = this.onOver = () => {};
    this.pull = null;
    this.keys = { left: false, right: false, up: false, down: false, hold: false, angle: 0, power: 0 };
    this.titleMix = 1;
    this.surgeMix = 0;
    this.wash = 0;
    this.visual = new Map();
    this.view = { left: 0, right: 720, top: 0, bottom: 1280 };
    this.pose = {};
    this.swapSim('arcade', seed ?? newSeed());
  }

  // ---- Lifecycle -----------------------------------------------------------
  swapSim(mode, seed) {
    this.sim = new Sim({ mode, seed });
    this.visual.clear();
    this.trail = [];
    this.trailClock = 0;
    this.stretch = new Spring(0, 420, 15);
    this.sink = new Spring(0, 320, 17);
    this.spin = 0;
    this.pulled = { x: 0, y: 0 };
    this.notch = 0;
    this.fx.clear();
    this.loop.resetTime();
  }

  start(mode) {
    // The first run continues in the world already on the title screen.
    const fromTitle = this.state === 'title';
    this.swapSim(mode, fromTitle ? this.sim.seed : newSeed());
    if (!fromTitle) this.wash = 1;
    this.pull = null;
    this.teach = !this.store.get('taught', false);
    this.loop.paused = false;
    this.setState('playing');
  }

  restart() { this.start(this.sim.mode); }

  toTitle() {
    this.swapSim('arcade', newSeed());
    this.wash = 1;
    this.titleMix = 1;
    this.loop.paused = false;
    this.setState('title');
  }

  pause() {
    if (this.state !== 'playing' || this.sim.over) return;
    this.cancelPull();
    this.loop.paused = true;
    this.setState('paused');
  }

  resume() {
    if (this.state !== 'paused') return;
    this.loop.paused = false;
    this.setState('playing');
  }

  // Zen has no clock, so the player closes the run from the pause sheet.
  endRun() {
    if (this.state !== 'paused') return;
    this.loop.paused = false;
    this.setState('playing');
    this.sim.finish();
  }

  setState(s) {
    this.state = s;
    this.onState(s, this.sim.mode);
  }

  // ---- Input ------------------------------------------------------------------
  pointerDown() { if (this.state === 'playing') this.pull = { dx: 0, dy: 0 }; }
  pointerMove(s) { if (this.pull) { this.pull.dx = s.dx; this.pull.dy = s.dy; } }
  pointerUp() { if (this.pull) this.fire(); }
  cancelPull() { this.pull = null; this.keys.hold = false; this.keys.power = 0; this.sim.clearPull(); }

  fire() {
    const { sim, pull } = this;
    this.pull = null;
    if (this.state !== 'playing') return;
    if (pull && Math.hypot(pull.dx, pull.dy) > TUNING.pullDead && !sim.canAim() && sim.state === 'air' && !sim.lastLight) {
      this.fx.ripple(sim.orb.x, sim.orb.y, { radius: 52, life: 0.35, color: COLOR.teal, width: 2 });
      this.audio.tension(-5); // out of slings: a dull tap, never silence
    }
    sim.release();
  }

  // Arrow keys aim, holding Space draws the sling, letting go fires.
  key(name, down) {
    const k = this.keys;
    if (name === 'hold') {
      if (this.state !== 'playing') return;
      if (down && !k.hold) { k.hold = true; k.power = 0; }
      else if (!down && k.hold) {
        k.hold = false;
        this.fire();
        k.power = 0;
      }
    } else {
      k[name] = down;
    }
  }

  updatePull(real) {
    const { sim, keys: k } = this;
    const turn = (k.right ? 1 : 0) - (k.left ? 1 : 0);
    k.angle = clamp(k.angle + turn * real * 2.2, -1.35, 1.35);
    let dx = 0, dy = 0;
    if (k.hold) {
      k.power = Math.min(1, k.power + real * 1.25);
      const len = TUNING.pullDead + 1 + k.power * (TUNING.pullMax - TUNING.pullDead);
      dx = -Math.sin(k.angle) * len;
      dy = Math.cos(k.angle) * len;
    } else if (this.pull) {
      ({ dx, dy } = this.pull);
    }
    const aim = k.hold || this.pull ? sim.setPull(dx, dy) : (sim.clearPull(), null);
    this.loop.targetScale = aim && sim.state === 'air' ? TUNING.aimTimeScale : 1;

    // The orb leans into the pull, with a resisting notch every few units.
    const len = Math.hypot(dx, dy) || 1;
    const lean = aim ? 10 + 26 * aim.power : 0;
    const e = damp(aim ? 26 : 40, real);
    this.pulled.x += ((dx / len) * lean - this.pulled.x) * e;
    this.pulled.y += ((dy / len) * lean * (sim.state === 'perched' ? 0.35 : 1) - this.pulled.y) * e;
    const notch = aim ? Math.floor(aim.power * 7) : 0;
    if (notch > this.notch) this.audio.tension(notch - 2);
    this.notch = notch;
  }

  // ---- Frame ---------------------------------------------------------------------
  step(dt) { this.sim.step(dt); }

  frame(alpha, real, scaled) {
    const { sim, fx } = this;
    if (this.state === 'playing') {
      sim.tickClock(real);
      this.updatePull(real);
    }
    for (const e of sim.drain()) this.react(e);
    if (this.visual.size > 90) { // forget pieces the climb has left behind
      const alive = new Set(sim.objects.map((o) => o.id));
      for (const id of this.visual.keys()) if (!alive.has(id)) this.visual.delete(id);
    }

    this.titleMix += ((this.state === 'title' ? 1 : 0) - this.titleMix) * damp(4.2, real);
    this.surgeMix += ((sim.surge > 0 ? 1 : 0) - this.surgeMix) * damp(sim.surge > 0 ? 7 : 2.2, real);
    this.wash = Math.max(0, this.wash - real * 2.6);
    this.stretch.update(scaled);
    this.sink.update(scaled);
    fx.update(scaled, real);
    for (const v of this.visual.values()) {
      v.swing.update(scaled);
      v.flash = Math.max(0, v.flash - scaled * 1.7);
      v.lit += (v.litTo - v.lit) * damp(5, scaled);
    }
    this.audio.update({
      energy: this.state === 'title' ? 0.1 : clamp(sim.chain / 8 + (sim.surge > 0 ? 0.5 : 0), 0.12, 1),
      wind: sim.wind,
    });
    this.onHud({
      score: sim.score, mode: sim.mode, clock: sim.clock, height: sim.height,
      chain: sim.chain, multiplier: multiplierFor(sim.chain) * (sim.surge > 0 ? 2 : 1),
      surge: sim.surge / TUNING.surgeTime,
      pips: sim.surge > 0 ? 5 : clamp(TUNING.surgeAt - (sim.nextSurge - sim.chain), 0, 5),
    });
    this.render(alpha, scaled);
  }

  vis(o) {
    let v = this.visual.get(o.id);
    if (!v) {
      v = { swing: new Spring(0, 90, 3.2), flash: 0, lit: o.lit ? 1 : 0, litTo: o.lit ? 1 : 0 };
      this.visual.set(o.id, v);
    }
    return v;
  }

  react(e) {
    const { fx, audio, loop, sim, store } = this;
    const pan = ((e.x ?? 360) - 360) / 360;
    switch (e.type) {
      case 'sling':
        audio.sling(e.power);
        this.stretch.value = 0.06 + 0.16 * e.power;
        fx.ripple(e.x, e.y + (e.air ? 0 : 24), { radius: 60 + 70 * e.power, squash: e.air ? 1 : 0.42, color: COLOR.porcelain, life: 0.55 });
        fx.burst(e.x, e.y, { count: 8 + 8 * e.power, speed: 260, angle: Math.atan2(-e.vy, -e.vx), spread: 1.1, colors: SPARK, life: 0.6, gravity: 260 });
        if (this.teach) { this.teach = false; store.set('taught', true); }
        break;
      case 'link':
        this.link(e, pan);
        break;
      case 'surge':
        audio.surge();
        loop.hitStop(50);
        fx.shake(0.5);
        fx.popup(360, clamp(e.y, sim.cam + 330, sim.cam + 760) - 190, COPY.popupSurge, { size: 50, life: 1.5, rise: 50, color: '#8a5a1c', halo: 'rgba(255,248,226,0.95)' });
        fx.burst(e.x, e.y, { count: 46, speed: 760, colors: SPARK, shape: 'star', size: 13, life: 1.2 });
        for (let i = 0; i < 3; i++) fx.ripple(e.x, e.y, { radius: 240 + i * 130, life: 0.9, delay: i * 0.08, color: COLOR.goldLight, width: 5 });
        break;
      case 'land':
        audio.land(clamp(e.speed / 1200, 0, 1));
        this.stretch.value = -clamp(e.speed / 3600, 0.08, 0.3);
        this.sink.kick(clamp(e.speed * 0.16, 40, 190));
        fx.ripple(e.x, e.y + 2, { radius: 96, squash: 0.42, color: COLOR.goldLight, life: 0.7, width: 3.5 });
        fx.burst(e.x, e.y, { count: 9, speed: 170, angle: -Math.PI / 2, spread: 2.6, colors: SPARK, life: 0.6, gravity: 300 });
        if (e.fresh) {
          fx.popup(e.x, e.y - 74, `+${e.points}`, { size: 28 });
          audio.kalimba(293.7, { vel: 0.14 });
        }
        if (sim.perch) this.vis(sim.perch).litTo = 1;
        break;
      case 'wall':
        this.stretch.value = -0.14;
        fx.ripple(e.x + e.side * 24, e.y, { radius: 54, life: 0.4, color: COLOR.porcelain, width: 2 });
        audio.tension(-3);
        break;
      case 'tock':
        audio.tension(1);
        fx.ripple(e.x, e.y, { radius: 46, life: 0.35, color: COLOR.porcelain, width: 2 });
        break;
      case 'mist':
        audio.sigh();
        fx.ripple(e.x, sim.cam + 1230, { radius: 210, squash: 0.25, life: 1, color: COLOR.porcelain, width: 6 });
        fx.burst(e.x, sim.cam + 1240, { count: 20, speed: 330, angle: -Math.PI / 2, spread: 1.7, colors: ['#fffaf2', '#ffe9d6'], size: 13, life: 0.9, gravity: 340 });
        if (e.cost) fx.popup(clamp(e.x, 90, 630), sim.cam + 1130, `\u2212${Math.round(e.cost)}s`, { color: COLOR.coralDeep, size: 38 });
        break;
      case 'return':
        this.trail.length = 0;
        fx.ripple(e.x, e.y, { radius: 80, squash: 0.42, color: COLOR.porcelain });
        break;
      case 'lastLight':
        if (e.air) fx.popup(360, sim.cam + 470, COPY.popupLastLight, { size: 48, life: 1.6, rise: 30 });
        break;
      case 'over':
        this.finishRun(e);
        break;
      default:
    }
  }

  link(e, pan) {
    const { fx, audio, loop, sim } = this;
    const big = e.chain >= 4;
    const o = sim.objects.find((x) => x.id === e.id);
    if (o) {
      const v = this.vis(o);
      v.flash = 1;
      if (o.type === 'arch') v.litTo = 1;
      if (o.type === 'bell') v.swing.kick(clamp(sim.orb.vx / 90, -5, 5) || 3);
    }
    audio.combo(e.chain, { kind: e.kind, pan });
    if (e.kind === 'crystal') {
      audio.shatter(e.chain, pan);
      fx.burst(e.x, e.y, { count: 22, speed: 520, colors: SHARDS, shape: 'shard', size: 13, life: 0.95, gravity: 720 });
      fx.burst(e.x, e.y, { count: 12, speed: 300, colors: SPARK, shape: 'star', size: 9, life: 0.8 });
    } else {
      fx.burst(e.x, e.y, { count: 14 + Math.min(16, e.chain * 2), speed: 420, colors: SPARK, shape: e.kind === 'prism' ? 'star' : 'dot', size: 8, life: 0.85, gravity: 180 });
    }
    const rings = Math.min(3, 1 + Math.floor(e.chain / 3));
    for (let i = 0; i < rings; i++) {
      fx.ripple(e.x, e.y, { radius: 110 + i * 55, delay: i * 0.07, color: e.surge ? COLOR.goldLight : COLOR.porcelain, width: 4 - i });
    }
    fx.popup(clamp(e.x, 90, 630), e.y - 62, `+${e.points}`, { size: Math.min(46, 28 + e.chain * 2) });
    if (e.time > 0.45) fx.popup(clamp(e.x, 90, 630), e.y - 18, `+${Math.round(e.time)}s`, { size: 28, color: COLOR.tealDeep, life: 1.1 });
    this.stretch.value = -0.2;
    fx.shake(big ? 0.34 : 0.16);
    if (big || e.kind === 'prism') loop.hitStop(big ? 42 : 30);
    // Chains light up the architecture around you.
    if (e.chain >= 3) {
      for (const p of sim.objects) {
        if ((p.type === 'arch' || p.type === 'terrace') && Math.abs(p.y - e.y) < 200 + e.chain * 60) this.vis(p).flash = 1;
      }
    }
  }

  finishRun(e) {
    const { store, audio } = this;
    const mode = this.sim.mode;
    const previous = store.get(`best:${mode}`, 0);
    const isBest = e.score > 0 && store.record(`best:${mode}`, e.score);
    store.record(`chain:${mode}`, e.maxChain);
    store.record(`height:${mode}`, e.height);
    store.set('runs', (store.get('runs', 0) || 0) + 1);
    audio.finale(isBest);
    this.pull = null;
    this.loop.targetScale = 1;
    this.setState('over');
    this.onOver({ ...e, mode, best: Math.max(previous, e.score), bestChain: store.get(`chain:${mode}`, 0), isBest });
  }

  // ---- Rendering -----------------------------------------------------------------------
  render(alpha, scaled) {
    const { viewport, sim, fx, art } = this;
    const ctx = viewport.begin();
    const l = viewport.layout;
    const view = this.view;
    view.left = -l.bleedX; view.right = 720 + l.bleedX;
    view.top = -l.bleedY; view.bottom = 1280 + l.bleedY;

    const t = sim.t + (alpha - 1) * this.loop.dt;
    const title = smooth(this.titleMix);
    const cam = lerp(sim.prevCam, sim.cam, alpha) + 190 * title;
    const sky = skyAt(-sim.cam, this.surgeMix);
    const ox = lerp(sim.orb.px, sim.orb.x, alpha) + this.pulled.x;
    const oy = lerp(sim.orb.py, sim.orb.y, alpha) + this.pulled.y;

    art.backdrop(ctx, { sky, cam, t, view, surge: this.surgeMix });

    ctx.save();
    ctx.translate(fx.shakeX, fx.shakeY - cam);
    this.drawWorld(ctx, t, cam, view, 1 - title);
    this.drawTrail(ctx, ox, oy, scaled);
    if (sim.aim) this.drawAim(ctx, ox, oy);
    this.drawOrb(ctx, ox, oy, t, scaled);
    fx.draw(ctx);
    ctx.restore();

    art.foreground(ctx, { sky, cam, t, view, wind: sim.wind });

    ctx.save();
    ctx.translate(0, -cam);
    fx.drawPopups(ctx);
    ctx.restore();
    if (this.state === 'playing') this.drawTeaching(ctx, ox, oy - cam, t);

    if (this.wash > 0) {
      ctx.fillStyle = tint(COLOR.porcelain, smooth(this.wash));
      ctx.fillRect(view.left, view.top, view.right - view.left, view.bottom - view.top);
    }
  }

  drawWorld(ctx, t, cam, view, reveal) {
    const { sim, art } = this;
    const lo = cam + view.top - 260;
    const hi = cam + view.bottom + 200;
    for (const type of ['wind', 'arch', 'terrace', 'rest']) {
      for (const o of sim.objects) {
        const layer = o.type === 'wind' || o.type === 'arch' || o.type === 'terrace' ? o.type : 'rest';
        if (layer !== type || o.y < lo || o.y > hi) continue;
        // On start, pieces rise into place one after another.
        const home = o.type === 'terrace' && o.y === START_Y;
        const r = home ? 1 : clamp(reveal * 1.9 - clamp((START_Y - o.y) / 1500, 0, 0.9), 0, 1);
        if (r <= 0) continue;
        const p = pose(o, t, this.pose);
        const y = p.y + (1 - easeOutBack(r, 1.2)) * 90;
        const v = this.vis(o);
        const glow = Math.min(1.3, v.lit + v.flash * 0.6);
        ctx.globalAlpha = smooth(r);
        if (o.type === 'wind') art.wind(ctx, o, y, t, gustStrength(o, t) * r);
        else if (o.type === 'arch') art.arch(ctx, o, p.x, y, glow * r);
        else if (o.type === 'terrace') art.terrace(ctx, o, p.x, y, glow * r, o === sim.perch ? this.sink.value : 0);
        else if (o.type === 'crystal') art.crystal(ctx, o, p.x, y, t);
        else {
          // Spent instruments dim until the next chain.
          if (o.charges <= 0) ctx.globalAlpha *= 0.5 + 0.5 * v.flash;
          if (o.type === 'bell') art.bell(ctx, o, p.x, y, v.swing.value * 0.55, v.flash, t);
          else if (o.type === 'prism') art.prism(ctx, o, p.x, y, v.flash, t);
          else art.mirror(ctx, o, p.x, y, p.a, v.flash);
        }
        ctx.globalAlpha = 1;
      }
    }
  }

  drawTrail(ctx, x, y, scaled) {
    const tr = this.trail;
    // One display frame can span several samples: spread them along the path.
    const n = Math.floor((this.trailClock + scaled) * 90);
    const lx = tr.length ? tr[tr.length - 2] : x;
    const ly = tr.length ? tr[tr.length - 1] : y;
    let i = 0;
    this.trailClock += scaled;
    // Sampled on simulation time, so the ribbon keeps its length in slow motion.
    while (this.trailClock > 1 / 90) {
      this.trailClock -= 1 / 90;
      if (this.sim.state === 'perched') tr.splice(0, 4);
      else { i++; tr.push(lerp(lx, x, Math.min(1, i / n)), lerp(ly, y, Math.min(1, i / n))); }
      if (tr.length > TRAIL * 2) tr.splice(0, tr.length - TRAIL * 2);
    }
    if (tr.length > 4) this.art.ribbon(ctx, this.sim.state === 'perched' ? tr : [...tr, x, y], 34 + 14 * this.surgeMix, this.surgeMix);
  }

  drawAim(ctx, x, y) {
    const { sim } = this;
    const pts = sim.preview();
    ctx.save();
    for (let i = 0; i < pts.length; i += 2) {
      const u = i / pts.length;
      const r = 7.5 * (1 - u * 0.62);
      ctx.globalAlpha = (1 - u) * 0.95;
      ctx.fillStyle = COLOR.tealDeep;
      ctx.beginPath();
      ctx.arc(pts[i], pts[i + 1], r + 1.6, 0, TAU);
      ctx.fill();
      ctx.fillStyle = COLOR.porcelain;
      ctx.beginPath();
      ctx.arc(pts[i], pts[i + 1], r, 0, TAU);
      ctx.fill();
    }
    // Draw strength reads as an arc closing around the orb.
    ctx.globalAlpha = 0.95;
    ctx.lineCap = 'round';
    ctx.lineWidth = 4;
    const a = Math.atan2(-sim.aim.vy, -sim.aim.vx);
    const span = 0.25 + sim.aim.power * 1.2;
    ctx.strokeStyle = sim.aim.power > 0.98 ? COLOR.coralDeep : COLOR.tealDeep;
    ctx.beginPath();
    ctx.arc(x, y, 44, a - span, a + span);
    ctx.stroke();
    ctx.restore();
  }

  drawOrb(ctx, x, y, t, scaled) {
    const { sim, art } = this;
    const { orb } = sim;
    const r = TUNING.orbRadius;
    this.spin += (sim.state === 'perched' ? 0 : orb.vx * 0.0045) * scaled;
    if (sim.state === 'perched') {
      this.spin -= Math.sin(this.spin) * damp(6, scaled);
      const s = ctx.globalAlpha;
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = '#7a4a48';
      ctx.beginPath();
      ctx.ellipse(x + 9, sim.perch.y + 3 + this.sink.value, 27, 10, 0, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = s;
      y += this.sink.value;
    }
    const v = Math.hypot(orb.vx, orb.vy);
    const flying = sim.state === 'air' ? clamp(v / 14000, 0, 0.1) : 0;
    const angle = sim.state === 'air' && v > 60 ? Math.atan2(orb.vy, orb.vx) : -Math.PI / 2;
    art.orb(ctx, x, y, r, { stretch: clamp(this.stretch.value + flying, -0.24, 0.24), angle, spin: this.spin, surge: this.surgeMix, t });

    // Remaining mid-air slings circle the lantern as small moons.
    if (sim.state === 'air' && this.state === 'playing') {
      for (let i = 0; i < sim.slings; i++) {
        const a = t * 2.4 + (i * TAU) / TUNING.airSlings[sim.mode];
        ctx.fillStyle = COLOR.tealDeep;
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * 42, y + Math.sin(a) * 42, 6.4, 0, TAU);
        ctx.fill();
        ctx.fillStyle = COLOR.porcelain;
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * 42, y + Math.sin(a) * 42, 4.4, 0, TAU);
        ctx.fill();
      }
    }
    // Grace period on a terrace: sling again before the ring closes.
    if (sim.state === 'perched' && sim.chain > 0) {
      const u = clamp(sim.linger / TUNING.linger[sim.mode], 0, 1);
      ctx.strokeStyle = COLOR.goldDeep;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(x, y, 40, -Math.PI / 2, -Math.PI / 2 + TAU * u);
      ctx.stroke();
    }
  }

  // Wordless first lesson: a thumb-print pulls down and lets go, on repeat.
  drawTeaching(ctx, x, y, t) {
    const { sim } = this;
    if (this.teach && sim.state === 'perched' && !sim.aim) {
      const c = (t % 2.2) / 2.2;
      const press = smooth(c / 0.16) * (1 - smooth((c - 0.72) / 0.12));
      const drag = smooth((c - 0.16) / 0.42) * 118;
      const hx = x + drag * 0.28, hy = y + 74 + drag;
      ctx.save();
      ctx.globalAlpha = press * 0.9;
      ctx.lineCap = 'round';
      ctx.strokeStyle = COLOR.porcelain;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(x, y + 74);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.fillStyle = tint(COLOR.porcelain, 0.85);
      ctx.beginPath();
      ctx.arc(hx, hy, 25 - press * 4, 0, TAU);
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = COLOR.tealDeep;
      ctx.stroke();
      ctx.restore();
      this.caption(ctx, COPY.hint, 1192);
    } else if (!this.store.get('taughtAir', false) && sim.state === 'air' && sim.orb.vy > -420 && sim.slings > 0) {
      this.caption(ctx, COPY.hintAir, 1192);
      this.airHint = true;
    }
    if (this.airHint && sim.state !== 'air') {
      this.airHint = false;
      this.airHints = (this.airHints || 0) + 1;
      if (this.airHints >= 3) this.store.set('taughtAir', true);
    }
  }

  caption(ctx, text, y) {
    ctx.save();
    ctx.font = `600 32px ${this.fx.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 56;
    ctx.fillStyle = 'rgba(255,250,242,0.86)';
    ctx.beginPath();
    ctx.roundRect(360 - w / 2, y - 32, w, 64, 32);
    ctx.fill();
    ctx.fillStyle = COLOR.ink;
    ctx.fillText(text, 360, y + 1);
    ctx.restore();
  }
}

function newSeed() { return (Math.random() * 0xffffffff) >>> 0; }
