// Particles, ripples, score popups, camera shake and spring/easing helpers.
// Everything lives in world units; the game applies its camera before draw().

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
export const smooth = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
export const easeOutCubic = (t) => 1 - (1 - clamp(t, 0, 1)) ** 3;
export const easeOutBack = (t, s = 1.9) => {
  const x = clamp(t, 0, 1) - 1;
  return 1 + (s + 1) * x * x * x + s * x * x;
};

// Damped spring. Sub-stepped so a long frame can never make it explode.
export class Spring {
  constructor(value = 0, stiffness = 260, damping = 16) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    this.stiffness = stiffness;
    this.damping = damping;
  }

  kick(v) { this.velocity += v; }

  update(dt) {
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.velocity += (-this.stiffness * (this.value - this.target) - this.damping * this.velocity) * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }
}

const TAU = Math.PI * 2;

function drawTabular(ctx, text, x, y, size) {
  // Canvas text has no tabular-nums switch, so digits get a fixed advance.
  const cell = size * 0.6;
  let width = 0;
  const adv = [];
  for (const ch of text) {
    const a = ch >= '0' && ch <= '9' ? cell : ctx.measureText(ch).width;
    adv.push(a);
    width += a;
  }
  let cx = x - width / 2;
  let i = 0;
  for (const ch of text) {
    const a = adv[i++];
    ctx.strokeText(ch, cx + a / 2, y);
    cx += a;
  }
  cx = x - width / 2;
  i = 0;
  for (const ch of text) {
    const a = adv[i++];
    ctx.fillText(ch, cx + a / 2, y);
    cx += a;
  }
}

export class Fx {
  constructor({ capacity = 420, random = Math.random, font = 'sans-serif', calm = false } = {}) {
    this.random = random;
    this.font = font;
    this.calm = calm; // prefers-reduced-motion: no shake
    this.pool = Array.from({ length: capacity }, () => ({}));
    this.live = 0;
    this.ripples = [];
    this.popups = [];
    this.trauma = 0;
    this.shakeT = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  clear() {
    this.live = 0;
    this.ripples.length = 0;
    this.popups.length = 0;
    this.trauma = this.shakeX = this.shakeY = 0;
  }

  // Emit one particle. When the pool is full the request is dropped.
  spawn(x, y, vx, vy, { life = 0.8, size = 6, color = '#fff', shape = 'dot', gravity = 0, drag = 1.6, spin = 0 } = {}) {
    if (this.live >= this.pool.length) return false;
    const p = this.pool[this.live++];
    p.x = x; p.y = y; p.vx = vx; p.vy = vy;
    p.life = p.max = life; p.size = size; p.color = color; p.shape = shape;
    p.gravity = gravity; p.drag = drag; p.spin = spin; p.a = this.random() * TAU;
    return true;
  }

  burst(x, y, { count = 14, speed = 320, colors = ['#fff'], shape = 'dot', size = 7, life = 0.8, gravity = 0, spread = TAU, angle = 0, drag = 2.4 } = {}) {
    for (let i = 0; i < count; i++) {
      const a = angle + (this.random() - 0.5) * spread;
      const v = speed * (0.35 + this.random() * 0.75);
      this.spawn(x, y, Math.cos(a) * v, Math.sin(a) * v, {
        life: life * (0.6 + this.random() * 0.6),
        size: size * (0.5 + this.random() * 0.8),
        color: colors[(this.random() * colors.length) | 0],
        shape, gravity, drag, spin: (this.random() - 0.5) * 9,
      });
    }
  }

  ripple(x, y, { radius = 120, life = 0.7, color = '#fff', width = 3, squash = 1, delay = 0 } = {}) {
    if (this.ripples.length >= 40) this.ripples.shift();
    this.ripples.push({ x, y, radius, life, max: life, color, width, squash, delay });
  }

  popup(x, y, text, { size = 34, color = '#1d4650', halo = 'rgba(255,250,242,0.85)', life = 0.95, rise = 74 } = {}) {
    if (this.popups.length >= 14) this.popups.shift();
    this.popups.push({ x, y, text, size, color, halo, life, max: life, rise });
  }

  shake(amount) {
    if (!this.calm) this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  update(dt, real = dt) {
    for (let i = this.live - 1; i >= 0; i--) {
      const p = this.pool[i];
      p.life -= dt;
      if (p.life <= 0) {
        // Swap-remove keeps live particles packed at the front of the pool.
        this.live--;
        this.pool[i] = this.pool[this.live];
        this.pool[this.live] = p;
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vy = p.vy * k + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.a += p.spin * dt;
    }
    this.ripples = this.ripples.filter((r) => {
      if (r.delay > 0) { r.delay -= dt; return true; }
      r.life -= dt;
      return r.life > 0;
    });
    this.popups = this.popups.filter((p) => (p.life -= dt) > 0);

    this.trauma = Math.max(0, this.trauma - real * 2.2);
    this.shakeT += real;
    const amp = this.trauma * this.trauma * 13;
    this.shakeX = amp * Math.sin(this.shakeT * 61);
    this.shakeY = amp * Math.sin(this.shakeT * 73 + 1.7);
  }

  draw(ctx) {
    ctx.save();
    for (const r of this.ripples) {
      if (r.delay > 0) continue;
      const t = 1 - r.life / r.max;
      const rad = r.radius * easeOutCubic(t);
      ctx.globalAlpha = (1 - t) * 0.75;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.width * (1 - t * 0.7);
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, rad, rad * r.squash, 0, 0, TAU);
      ctx.stroke();
    }
    for (let i = 0; i < this.live; i++) {
      const p = this.pool[i];
      const t = p.life / p.max;
      ctx.globalAlpha = Math.min(1, t * 1.8);
      ctx.fillStyle = p.color;
      const s = p.size * (0.35 + 0.65 * t);
      ctx.beginPath();
      if (p.shape === 'dot') {
        ctx.arc(p.x, p.y, s * 0.5, 0, TAU);
      } else {
        const c = Math.cos(p.a), n = Math.sin(p.a);
        const pts = p.shape === 'star' ? STAR : SHARD;
        for (let j = 0; j < pts.length; j += 2) {
          const px = pts[j] * s, py = pts[j + 1] * s;
          ctx.lineTo(p.x + px * c - py * n, p.y + px * n + py * c);
        }
      }
      ctx.fill();
    }
    ctx.restore();
  }

  drawPopups(ctx) {
    if (!this.popups.length) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const p of this.popups) {
      const t = 1 - p.life / p.max;
      const k = easeOutBack(Math.min(1, t * 5));
      ctx.globalAlpha = Math.min(1, (1 - t) * 3);
      ctx.save();
      ctx.translate(p.x, p.y - p.rise * easeOutCubic(t));
      ctx.scale(k, k);
      ctx.font = `600 ${p.size}px ${this.font}`;
      ctx.lineWidth = p.size * 0.2;
      ctx.strokeStyle = p.halo;
      ctx.fillStyle = p.color;
      drawTabular(ctx, p.text, 0, 0, p.size);
      ctx.restore();
    }
    ctx.restore();
  }
}

const STAR = (() => {
  const out = [];
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? 0.26 : 1;
    out.push(Math.cos((i * Math.PI) / 4) * r, Math.sin((i * Math.PI) / 4) * r);
  }
  return out;
})();
const SHARD = [0, -1, 0.42, 0.1, 0.1, 0.8, -0.38, 0.25];
