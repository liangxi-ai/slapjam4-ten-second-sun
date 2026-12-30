// All drawing for Ten Second Sun: sky, sundial, architecture, stone, brass, glass.
// Detailed pieces are painted once into sprites; only cheap shapes are drawn
// live. Colours come from theme.js.

import { COLOR, STONE, SKIES, SURGE_SKY } from './theme.js';
import { makeRng, ARCH, MIRROR } from './sim.js';
import { clamp, lerp, smooth } from '../engine/fx.js';

const TAU = Math.PI * 2;
const RES = 2; // sprite pixels per logical unit

// ---- Colour -------------------------------------------------------------
const rgbCache = new Map();
function rgb(hex) {
  let c = rgbCache.get(hex);
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    c = [n >> 16, (n >> 8) & 255, n & 255];
    rgbCache.set(hex, c);
  }
  return c;
}
const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
export const tint = (hex, a) => css(rgb(hex), a);

const PARSED = SKIES.map(parseSky);
const PARSED_SURGE = parseSky(SURGE_SKY);
function parseSky(s) {
  return { stops: s.stops.map(rgb), haze: rgb(s.haze), veil: rgb(s.veil), ridge: rgb(s.ridge), sun: rgb(s.sun), brass: rgb(s.brass), arc: rgb(s.arc), night: s.night, eclipse: s.eclipse };
}
function mixSky(a, b, t) {
  return {
    stops: a.stops.map((c, i) => mixRgb(c, b.stops[i], t)),
    haze: mixRgb(a.haze, b.haze, t),
    veil: mixRgb(a.veil, b.veil, t),
    ridge: mixRgb(a.ridge, b.ridge, t),
    sun: mixRgb(a.sun, b.sun, t),
    brass: mixRgb(a.brass, b.brass, t),
    arc: mixRgb(a.arc, b.arc, t),
    night: lerp(a.night, b.night, t),
    eclipse: lerp(a.eclipse, b.eclipse, t),
  };
}
// Aerial perspective. Passing through the veil colour keeps far-to-near
// blends luminous instead of letting them cancel out to grey.
const distance = (sky, d) => (d < 0.5 ? mixRgb(sky.haze, sky.veil, d * 2) : mixRgb(sky.veil, sky.ridge, d * 2 - 1));

// `epoch` counts skies from 0; fractions cross-fade towards the next one.
export function skyAt(epoch, surge) {
  const i = Math.floor(epoch);
  const base = mixSky(PARSED[i % PARSED.length], PARSED[(i + 1) % PARSED.length], smooth(epoch - i));
  return surge > 0.003 ? mixSky(base, PARSED_SURGE, surge * 0.9) : base;
}

// ---- Sprites --------------------------------------------------------------
function sprite(w, h, ax, ay, paint) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * RES);
  c.height = Math.ceil(h * RES);
  const x = c.getContext('2d');
  x.scale(RES, RES);
  x.translate(ax, ay);
  paint(x);
  return { c, w, h, ax, ay };
}
function blit(ctx, s, x, y) {
  ctx.drawImage(s.c, x - s.ax, y - s.ay, s.w, s.h);
}
function poly(c, pts, fill) {
  c.beginPath();
  for (let i = 0; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}
function glowSprite(radius, color, core = 0) {
  return sprite(radius * 2, radius * 2, radius, radius, (c) => {
    const g = c.createRadialGradient(0, 0, core, 0, 0, radius);
    g.addColorStop(0, tint(color, 1));
    g.addColorStop(0.25, tint(color, 0.55));
    g.addColorStop(0.55, tint(color, 0.17));
    g.addColorStop(1, tint(color, 0));
    c.fillStyle = g;
    c.fillRect(-radius, -radius, radius * 2, radius * 2);
  });
}

// ---- Isometric masonry ------------------------------------------------------
const IX = 0.88;
const IY = 0.42;

// Box whose top face is centred on (x, y). Returns face corners for detailing.
function isoBox(c, x, y, w, d, h, m, { shade = 0.16 } = {}) {
  const wx = (IX * w) / 2, wy = (IY * w) / 2, dx = (IX * d) / 2, dy = (IY * d) / 2;
  const back = [x - wx + dx, y - wy - dy];
  const right = [x + wx + dx, y + wy - dy];
  const front = [x + wx - dx, y + wy + dy];
  const left = [x - wx - dx, y - wy + dy];
  const face = (a, b, col) => {
    poly(c, [a[0], a[1], b[0], b[1], b[0], b[1] + h, a[0], a[1] + h], col);
    // Faces darken towards the bottom: soft ambient occlusion.
    const g = c.createLinearGradient(0, Math.min(a[1], b[1]), 0, Math.max(a[1], b[1]) + h);
    g.addColorStop(0, 'rgba(60,40,60,0)');
    g.addColorStop(1, `rgba(60,40,70,${shade})`);
    poly(c, [a[0], a[1], b[0], b[1], b[0], b[1] + h, a[0], a[1] + h], g);
  };
  face(left, front, m.left);
  face(front, right, m.right);
  poly(c, [...back, ...right, ...front, ...left], m.top);
  c.strokeStyle = 'rgba(255,255,255,0.75)';
  c.lineWidth = 1.2;
  c.beginPath();
  c.moveTo(...left);
  c.lineTo(...front);
  c.lineTo(...right);
  c.stroke();
  return { back, right, front, left };
}

// Draw on a wall in upright coordinates: u runs along the wall, v downwards.
function onFace(c, corner, side, paint) {
  c.save();
  c.transform(IX, side === 'left' ? IY : -IY, 0, 1, corner[0], corner[1]);
  paint(c);
  c.restore();
}
function archway(c, x, y, w, h, fill) {
  c.beginPath();
  c.moveTo(x - w / 2, y);
  c.lineTo(x - w / 2, y - h + w / 2);
  c.arc(x, y - h + w / 2, w / 2, Math.PI, 0);
  c.lineTo(x + w / 2, y);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}

function dome(c, x, y, r, m) {
  const g = c.createLinearGradient(x - r, y, x + r, y);
  g.addColorStop(0, m.top);
  g.addColorStop(0.45, m.left);
  g.addColorStop(1, m.right);
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(x - r, y);
  c.bezierCurveTo(x - r * 1.1, y - r * 0.9, x - r * 0.3, y - r * 1.1, x, y - r * 1.75);
  c.bezierCurveTo(x + r * 0.3, y - r * 1.1, x + r * 1.1, y - r * 0.9, x + r, y);
  c.ellipse(x, y, r, r * 0.42, 0, 0, Math.PI);
  c.fill();
  c.strokeStyle = COLOR.goldDeep;
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(x, y - r * 1.65);
  c.lineTo(x, y - r * 2.2);
  c.stroke();
  c.fillStyle = COLOR.gold;
  c.beginPath();
  c.arc(x, y - r * 2.3, 3, 0, TAU);
  c.fill();
}

function cypress(c, x, y, h) {
  const g = c.createLinearGradient(x - h * 0.16, 0, x + h * 0.16, 0);
  g.addColorStop(0, '#8fae8c');
  g.addColorStop(1, '#3f625a');
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(x, y - h);
  c.bezierCurveTo(x + h * 0.26, y - h * 0.45, x + h * 0.16, y, x, y);
  c.bezierCurveTo(x - h * 0.16, y, x - h * 0.26, y - h * 0.45, x, y - h);
  c.fill();
}

function paintTerrace(c, m, variant, lit) {
  const glow = lit ? '#fff1c2' : null;
  const door = (corner, side, u, v, w, h, dark) => onFace(c, corner, side, () => {
    archway(c, u, v, w, h, dark);
    if (!glow) return;
    const g = c.createLinearGradient(0, v - h, 0, v);
    g.addColorStop(0, '#ffdf96');
    g.addColorStop(1, glow);
    archway(c, u, v, w - 5, h - 4, g);
  });

  // Hanging foundation, smallest and lowest first.
  poly(c, [-9, 196, 0, 232, 9, 196], COLOR.gold);
  isoBox(c, 0, 158, 26, 26, 30, m);
  isoBox(c, 0, 128, 52, 52, 24, m);
  const core = isoBox(c, 0, 40, 84, 84, 74, m, { shade: 0.26 });
  // Two arched openings per wall, lit from inside once the terrace is rung.
  for (const u of [23, 61]) {
    door(core.left, 'left', u, 62, 22, 44, 'rgba(120,72,78,0.55)');
    door(core.front, 'right', u, 62, 22, 44, 'rgba(84,44,64,0.6)');
  }
  const slab = isoBox(c, 0, 0, 118, 118, 24, m);
  onFace(c, slab.left, 'left', () => { c.fillStyle = m.trim; c.fillRect(0, 15, 118, 3.5); });
  onFace(c, slab.front, 'right', () => {
    c.fillStyle = m.trim;
    c.globalAlpha = 0.75;
    c.fillRect(0, 15, 118, 3.5);
    c.globalAlpha = 1;
  });
  // Inlaid landing ring.
  c.strokeStyle = m.trim;
  c.lineWidth = 2;
  c.beginPath();
  c.ellipse(0, 2, 44, 21, 0, 0, TAU);
  c.stroke();
  if (lit) {
    c.fillStyle = 'rgba(255,232,170,0.5)';
    c.fill();
  }
  // Back-corner feature.
  const v = variant % 4;
  if (v === 0) {
    cypress(c, -72, 6, 62);
    cypress(c, -54, -5, 44);
  } else if (v === 1) {
    const b = isoBox(c, 62, -36, 30, 30, 34, m);
    door(b.left, 'left', 15, 34, 11, 23, 'rgba(120,72,78,0.55)');
    dome(c, 62, -34, 13, STONE[(variant + 1) % 3]);
  } else if (v === 2) {
    for (let i = 4; i >= 1; i--) isoBox(c, -80 + i * 11, 4 - i * 11.5, 24, 12, i * 7, m);
    cypress(c, 72, 5, 50);
  } else {
    for (const [x, y] of [[-72, 0], [-44, -13]]) {
      const g = c.createLinearGradient(x - 6, 0, x + 6, 0);
      g.addColorStop(0, m.top);
      g.addColorStop(1, m.right);
      c.fillStyle = g;
      c.fillRect(x - 5, y - 52, 10, 54);
      isoBox(c, x, y - 56, 16, 16, 5, m);
    }
  }
}

function paintArch(c, m, lit) {
  const W = ARCH.open + 34, H = ARCH.height / 2, r = ARCH.open;
  const outline = () => {
    c.beginPath();
    c.moveTo(-W, H);
    c.lineTo(-W, -H + 18);
    c.lineTo(-W + 16, -H + 18);
    c.lineTo(-W + 16, -H);
    c.lineTo(W - 16, -H);
    c.lineTo(W - 16, -H + 18);
    c.lineTo(W, -H + 18);
    c.lineTo(W, H);
    c.lineTo(r, H);
    c.lineTo(r, -H + 44 + r);
    c.arc(0, -H + 44 + r, r, 0, Math.PI, true);
    c.lineTo(-r, H);
    c.closePath();
  };
  // Sweep the silhouette back to give the arch real thickness.
  for (let i = 26; i >= 0; i--) {
    c.save();
    c.translate(i, -i * 0.5);
    outline();
    c.fillStyle = i > 24 ? m.left : m.right;
    c.fill();
    c.restore();
  }
  // Top caps catch the light.
  poly(c, [-W + 16, -H, -W + 42, -H - 13, W + 10, -H - 13, W - 16, -H], m.top);
  outline();
  const g = c.createLinearGradient(-W, -H, W, H);
  g.addColorStop(0, m.top);
  g.addColorStop(0.55, m.left);
  g.addColorStop(1, m.right);
  c.fillStyle = g;
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.7)';
  c.lineWidth = 1.3;
  c.stroke();
  // Keystone ring and pillar inlays.
  const inlay = lit ? '#fff2bd' : m.trim;
  c.strokeStyle = inlay;
  c.lineWidth = lit ? 5 : 3;
  c.beginPath();
  c.arc(0, -H + 44 + r, r + 12, Math.PI * 1.04, -Math.PI * 0.04);
  c.stroke();
  for (const s of [-1, 1]) {
    const x = s * (r + 17);
    archway(c, x, H - 26, 13, 82, lit ? '#ffe7a3' : 'rgba(120,72,78,0.42)');
    c.fillStyle = m.trim;
    c.fillRect(x - 17, H - 14, 34, 4);
    // Tapered feet: the arch floats.
    poly(c, [x - 17, H, x + 17, H, x + 8, H + 20, x - 8, H + 20], m.left);
    poly(c, [x + 17, H, x + 43, H - 13, x + 22, H + 8, x + 8, H + 20], m.right);
    poly(c, [x - 6, H + 20, x + 6, H + 20, x, H + 40], COLOR.gold);
  }
}

function paintBell(c, lit) {
  // Alabaster keystone with a brass yoke wheel; the bell hangs from its axle.
  c.strokeStyle = COLOR.bronze;
  c.lineWidth = 2.4;
  c.beginPath();
  c.moveTo(0, -80);
  c.lineTo(0, -38);
  c.stroke();
  isoBox(c, 0, -94, 30, 30, 10, STONE[0]);
  c.strokeStyle = COLOR.goldDeep;
  c.lineWidth = 2.6;
  c.beginPath();
  c.arc(0, -61, 9, 0, TAU);
  c.stroke();
  c.lineWidth = 1.1;
  c.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3 + 0.3;
    c.moveTo(Math.cos(a) * 9, -61 + Math.sin(a) * 9);
    c.lineTo(-Math.cos(a) * 9, -61 - Math.sin(a) * 9);
  }
  c.stroke();

  const g = c.createLinearGradient(-36, 0, 38, 0);
  g.addColorStop(0, lit ? '#e8b557' : '#a87a34');
  g.addColorStop(0.24, lit ? '#fffbe2' : '#fbe6ae');
  g.addColorStop(0.48, lit ? '#ffd676' : '#d6a349');
  g.addColorStop(0.8, lit ? '#c98530' : '#8a5a22');
  g.addColorStop(1, lit ? '#f0b450' : '#b98a48'); // light bouncing back off the stone
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(-10, -36);
  c.bezierCurveTo(-8, -44, 8, -44, 10, -36);
  c.bezierCurveTo(24, -29, 19, 0, 27, 14);
  c.quadraticCurveTo(31, 20, 38, 23);
  c.lineTo(37, 28);
  c.quadraticCurveTo(0, 40, -37, 28);
  c.lineTo(-38, 23);
  c.quadraticCurveTo(-31, 20, -27, 14);
  c.bezierCurveTo(-19, 0, -24, -29, -10, -36);
  c.fill();
  // Dark mouth and clapper.
  c.fillStyle = COLOR.bronze;
  c.beginPath();
  c.ellipse(0, 28, 34, 6, 0, 0, TAU);
  c.fill();
  c.fillStyle = lit ? COLOR.goldLight : COLOR.gold;
  c.beginPath();
  c.arc(0, 33, 6, 0, TAU);
  c.fill();
  // Engraved bands, with a frieze of hour marks between them.
  c.strokeStyle = 'rgba(84,48,16,0.6)';
  c.lineWidth = 1.3;
  for (const [y, w] of [[-24, 18], [4, 22], [15, 28]]) {
    c.beginPath();
    c.moveTo(-w, y);
    c.quadraticCurveTo(0, y + 8, w, y);
    c.stroke();
  }
  c.beginPath();
  for (let i = -4; i <= 4; i++) {
    const u = i / 4.6;
    const y = 8 + 3.6 * (1 - u * u);
    c.moveTo(u * 23, y);
    c.lineTo(u * 25, y + 6.5);
  }
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.8)';
  c.lineWidth = 2;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(-13, -29);
  c.bezierCurveTo(-18, -17, -15, -4, -20, 6);
  c.stroke();
}

function paintCloud(c, rng, w, h) {
  // Flat-bottomed stratus built from overlapping soft puffs.
  for (let i = 0; i < 26; i++) {
    const u = rng() * 2 - 1;
    const x = u * w * 0.36;
    const r = h * (0.16 + 0.3 * rng()) * (1 - Math.abs(u) * 0.55);
    const y = h * 0.16 - r * 0.45;
    const g = c.createRadialGradient(x, y, 0, x, y, r * 1.7);
    g.addColorStop(0, 'rgba(255,252,246,0.34)');
    g.addColorStop(0.5, 'rgba(255,250,242,0.15)');
    g.addColorStop(1, 'rgba(255,250,242,0)');
    c.fillStyle = g;
    c.save();
    c.translate(x, y);
    c.scale(1.7, 0.72);
    c.translate(-x, -y);
    c.fillRect(x - r * 1.7, y - r * 1.7, r * 3.4, r * 3.4);
    c.restore();
  }
}

// Far floating citadel as vector paths, filled per frame in the sky's colours.
function buildCitadel(rng) {
  const body = new Path2D();
  const windows = new Path2D();
  const w = 90 + rng() * 90;
  let step = w;
  let y = 0;
  while (step > 12) { // stepped underside
    const h = 16 + rng() * 26;
    body.rect(-step / 2, y - 0.5, step, h + 1);
    y += h;
    step *= 0.52 + rng() * 0.18;
  }
  body.moveTo(-step / 2, y);
  body.lineTo(step / 2, y);
  body.lineTo(0, y + 42);
  body.closePath();
  let x = -w / 2;
  while (x < w / 2 - 12) {
    const tw = Math.min(w / 2 - x, 18 + rng() * 30);
    const th = 26 + rng() * 120 * (1 - Math.abs((x + tw / 2) / w));
    body.rect(x, -th, tw + 0.5, th + 1);
    const cx = x + tw / 2;
    const roof = rng();
    if (roof < 0.4) {
      body.moveTo(cx - tw / 2, -th + 0.5);
      body.bezierCurveTo(cx - tw * 0.6, -th - tw * 0.5, cx - 2, -th - tw * 0.5, cx, -th - tw * 1.05);
      body.bezierCurveTo(cx + 2, -th - tw * 0.5, cx + tw * 0.6, -th - tw * 0.5, cx + tw / 2, -th + 0.5);
    } else if (roof < 0.7) {
      body.moveTo(cx - tw / 2 - 3, -th + 0.5);
      body.lineTo(cx, -th - tw * 1.5);
      body.lineTo(cx + tw / 2 + 3, -th + 0.5);
    } else {
      body.rect(cx - tw / 2 - 3, -th - 5, tw + 6, 6);
    }
    if (tw > 22) {
      const r = tw * 0.2;
      const by = -th * 0.32;
      windows.moveTo(cx - r, by);
      windows.lineTo(cx - r, by - r * 1.8);
      windows.arc(cx, by - r * 1.8, r, Math.PI, 0);
      windows.lineTo(cx + r, by);
      windows.closePath();
    }
    x += tw;
  }
  return { body, windows };
}

function buildRidge(rng, amp, rough) {
  const p = new Path2D();
  const a = rng() * 9, b = rng() * 9, d = rng() * 9;
  p.moveTo(-420, 900);
  for (let x = -420; x <= 1140; x += 12) {
    const u = x / 720;
    p.lineTo(x, amp * (Math.sin(u * 3.1 + a) + 0.45 * Math.sin(u * 7.3 + b) + rough * Math.abs(Math.sin(u * 13 + d))) * -0.5);
  }
  p.lineTo(1140, 900);
  p.closePath();
  return p;
}

// A gear as one path: toothed rim, hollow inside, joined by `spokes`.
function buildGear(teeth, outer, root, inner, spokes = 0, hub = 0) {
  const p = new Path2D();
  const pitch = TAU / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * pitch;
    for (const [u, rad] of [[0, root], [0.22, outer], [0.5, outer], [0.72, root]]) {
      const x = Math.cos(a + u * pitch) * rad, y = Math.sin(a + u * pitch) * rad;
      if (i === 0 && u === 0) p.moveTo(x, y); else p.lineTo(x, y);
    }
  }
  p.closePath();
  p.moveTo(inner, 0);
  p.arc(0, 0, inner, 0, TAU, true);
  for (let i = 0; i < spokes; i++) {
    const a = (i * TAU) / spokes, w0 = 0.075, w1 = 0.03;
    p.moveTo(Math.cos(a - w0) * hub, Math.sin(a - w0) * hub);
    p.lineTo(Math.cos(a - w1) * (inner + 1), Math.sin(a - w1) * (inner + 1));
    p.lineTo(Math.cos(a + w1) * (inner + 1), Math.sin(a + w1) * (inner + 1));
    p.lineTo(Math.cos(a + w0) * hub, Math.sin(a + w0) * hub);
    p.closePath();
  }
  return p;
}

// The clocktower that carries the sundial. (0, 0) is the dial's axle.
function buildTower() {
  const left = new Path2D(), right = new Path2D(), openings = new Path2D(), trim = new Path2D();
  // [half width, top, bottom]
  const steps = [[5, 0, 190], [16, 186, 236], [34, 232, 330], [52, 326, 470], [78, 466, 600], [118, 596, 720], [172, 716, 860], [240, 856, 1500]];
  for (const [w, top, bottom] of steps) {
    left.rect(-w, top, w * 1.24, bottom - top);
    right.rect(w * 0.24, top, w * 0.76, bottom - top);
    if (w > 10) trim.rect(-w - 4, top, w * 2 + 8, 5);
  }
  const door = (x, y, w, h) => {
    openings.moveTo(x - w / 2, y);
    openings.lineTo(x - w / 2, y - h + w / 2);
    openings.arc(x, y - h + w / 2, w / 2, Math.PI, 0);
    openings.lineTo(x + w / 2, y);
    openings.closePath();
  };
  door(-6, 312, 20, 56);
  for (const x of [-28, 2]) door(x, 440, 17, 76);
  for (const x of [-50, -18, 14]) door(x, 576, 19, 68);
  for (const x of [-88, -50, -12]) door(x, 700, 23, 66);
  for (const x of [-140, -96, -52, -8]) door(x, 836, 27, 78);
  return { left, right, openings, trim };
}

// Stable per-index noise for scattering endless parallax pieces.
function hash(i, salt) {
  const s = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export class Art {
  constructor() {
    const rng = makeRng(20261221);
    this.terraces = [];
    for (let v = 0; v < 12; v++) {
      const m = STONE[v % 3];
      this.terraces.push([false, true].map((lit) => sprite(260, 400, 130, 140, (c) => paintTerrace(c, m, v, lit))));
    }
    this.arches = STONE.map((m) => [false, true].map((lit) => sprite(280, 330, 122, 150, (c) => paintArch(c, m, lit))));
    this.bells = [false, true].map((lit) => sprite(90, 170, 45, 120, (c) => paintBell(c, lit)));
    this.clouds = Array.from({ length: 4 }, () => sprite(620, 220, 310, 120, (c) => paintCloud(c, rng, 620, 220)));
    this.citadels = Array.from({ length: 7 }, () => buildCitadel(rng));
    this.ridges = [buildRidge(rng, 90, 0.35), buildRidge(rng, 120, 0.5), buildRidge(rng, 150, 0.2)];
    this.tower = buildTower();
    this.rimGear = buildGear(72, 322, 312, 303);
    this.innerGear = buildGear(40, 232, 222, 212, 5, 118);
    this.reticle = buildGear(30, 55, 50, 46);
    this.escapement = buildGear(15, 29.5, 25, 22.5);
    this.warm = glowSprite(170, '#ffe3a6');
    this.soft = glowSprite(120, '#fffaf0');
    this.amber = glowSprite(120, '#ffb45c');
    this.stars = Array.from({ length: 70 }, () => ({ x: rng() * 720, y: rng() * 820, r: 0.7 + rng() * 1.4, p: rng() * 6 }));
    this.motes = Array.from({ length: 26 }, () => ({ x: rng(), y: rng(), r: 1.4 + rng() * 2.6, s: rng() * 6, v: 0.4 + rng() }));
  }

  // ---- Backdrop -----------------------------------------------------------
  backdrop(ctx, { sky, cam, t, view, surge, dial }) {
    const { left, right, top, bottom } = view;
    const w = right - left;
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    [0, 0.27, 0.55, 0.77, 1].forEach((s, i) => g.addColorStop(s, css(sky.stops[i])));
    ctx.fillStyle = g;
    ctx.fillRect(left, top, w, bottom - top);

    if (sky.night > 0.05) {
      ctx.fillStyle = '#fffdf2';
      for (const s of this.stars) {
        ctx.globalAlpha = sky.night * (0.35 + 0.35 * Math.sin(t * 1.4 + s.p)) * (1 - s.y / 900);
        ctx.fillRect(s.x, s.y + top * 0.5, s.r, s.r);
      }
      ctx.globalAlpha = 1;
    }

    this.sun(ctx, sky, t, view, surge, dial);
    this.sundial(ctx, sky, dial);
    this.clocktower(ctx, sky, cam, dial);

    // Ground ridges sink away over the first part of the climb.
    const sink = -cam;
    for (let i = 0; i < 3; i++) {
      const y = 860 + i * 118 + sink * (0.1 + i * 0.09);
      if (y - 160 > bottom) continue;
      const col = distance(sky, [0.24, 0.48, 0.93][i]);
      const rg = ctx.createLinearGradient(0, -90, 0, 330);
      rg.addColorStop(0, css(col));
      rg.addColorStop(1, css(mixRgb(col, sky.sun, 0.62)));
      ctx.save();
      ctx.translate(0, y);
      ctx.fillStyle = rg;
      ctx.fill(this.ridges[i]);
      ctx.restore();
    }

    this.citadelLayer(ctx, sky, cam, t, view, 0, 0.1, 470, 0.5, 0.26);
    this.cloudLayer(ctx, cam, t, view, 1, 0.16, 520, 0.62, sky.night);
    this.citadelLayer(ctx, sky, cam, t, view, 2, 0.24, 640, 0.95, 0.56);
    this.cloudLayer(ctx, cam, t, view, 3, 0.36, 760, 0.55, sky.night);
  }

  sun(ctx, sky, t, view, surge, dial) {
    const { x, y } = dial;
    const R = 96 + surge * 12;
    const flare = mixRgb(sky.sun, rgb(COLOR.amber), dial.low * 0.75);
    let g = ctx.createRadialGradient(x, y, R * 0.6, x, y, 620);
    g.addColorStop(0, css(flare, 0.62 + dial.low * 0.2));
    g.addColorStop(0.28, css(flare, 0.26 + dial.low * 0.16));
    g.addColorStop(1, css(flare, 0));
    ctx.fillStyle = g;
    ctx.fillRect(view.left, view.top, view.right - view.left, view.bottom - view.top);

    // Slow volumetric shafts, fanning up from the disc.
    ctx.save();
    ctx.translate(x, y);
    const day = 1 - sky.night * 0.75;
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + (i - 2.5) * 0.36 + Math.sin(t * 0.09 + i * 1.7) * 0.09;
      const spread = 0.05 + 0.03 * Math.sin(t * 0.17 + i * 2.1);
      const s = ctx.createRadialGradient(0, 0, R, 0, 0, 900);
      s.addColorStop(0, css(sky.sun, (0.17 + surge * 0.14) * day));
      s.addColorStop(1, css(sky.sun, 0));
      ctx.fillStyle = s;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a - spread) * R, Math.sin(a - spread) * R);
      ctx.lineTo(Math.cos(a - spread * 2) * 900, Math.sin(a - spread * 2) * 900);
      ctx.lineTo(Math.cos(a + spread * 2) * 900, Math.sin(a + spread * 2) * 900);
      ctx.lineTo(Math.cos(a + spread) * R, Math.sin(a + spread) * R);
      ctx.fill();
    }
    g = ctx.createLinearGradient(0, -R, 0, R);
    g.addColorStop(0, css(sky.sun, 0.97));
    g.addColorStop(1, css(mixRgb(sky.sun, sky.haze, 0.6), 0.75));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TAU);
    ctx.fill();
    if (sky.eclipse > 0.01) {
      // The moon slides across and leaves a thin burning rim.
      ctx.beginPath();
      ctx.arc(0, 0, R + 1, 0, TAU);
      ctx.clip();
      ctx.fillStyle = css(mixRgb(sky.stops[0], sky.ridge, 0.4), 0.96);
      ctx.beginPath();
      ctx.arc((1 - sky.eclipse) * R * 2.2 + 5, (1 - sky.eclipse) * -R * 0.5 + 4, R - 3, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // The clock is the sky. Ten arcs, one for each second left on the dial.
  sundial(ctx, sky, { x, y, clock, frozen, low, spin }) {
    const beat = low * (0.5 + 0.5 * Math.cos((1 - (clock % 1)) * TAU));
    const brass = mixRgb(sky.brass, sky.arc, frozen * 0.4);
    const lit = mixRgb(mixRgb(sky.arc, rgb(COLOR.vermilion), low * 0.55), rgb('#f7a823'), frozen);
    ctx.save();
    ctx.translate(x, y);

    ctx.save();
    ctx.rotate(spin);
    ctx.fillStyle = css(brass, 0.4);
    ctx.fill(this.rimGear);
    ctx.restore();
    ctx.save();
    ctx.rotate(spin * -1.8);
    ctx.fillStyle = css(brass, 0.26);
    ctx.fill(this.innerGear);
    ctx.restore();

    // Fixed scale: a hundred tenths, with a longer mark at every second.
    for (const [every, from, to, w, a] of [[1, 252, 258, 1.2, 0.5], [10, 240, 258, 2.6, 0.85]]) {
      ctx.beginPath();
      for (let i = 0; i < 100; i += every) {
        const k = (i / 100) * TAU - Math.PI / 2;
        ctx.moveTo(Math.cos(k) * from, Math.sin(k) * from);
        ctx.lineTo(Math.cos(k) * to, Math.sin(k) * to);
      }
      ctx.strokeStyle = css(brass, a);
      ctx.lineWidth = w;
      ctx.stroke();
    }
    // Astrolabe rete: an off-centre ecliptic and its tilted horizon.
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = css(brass, 0.45);
    ctx.save();
    ctx.rotate(spin * 0.7 + 0.6);
    ctx.beginPath();
    ctx.arc(0, -44, 166, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, 210, 74, 0.4, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = css(brass, 0.8);
    for (let i = 0; i < 5; i++) {
      const k = i * 1.2566 + 0.4;
      ctx.beginPath();
      ctx.arc(Math.cos(k) * 166, Math.sin(k) * 166 - 44, i === 2 ? 5.5 : 3.2, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    const R = 280;
    const seg = TAU / 10, gap = 0.028;
    const arc = (i, part, width, style) => {
      ctx.lineWidth = width;
      ctx.strokeStyle = style;
      ctx.beginPath();
      const a = -Math.PI / 2 + i * seg + gap;
      ctx.arc(0, 0, R, a, a + (seg - gap * 2) * part);
      ctx.stroke();
    };
    for (let i = 0; i < 10; i++) {
      arc(i, 1, 22, css(brass, 0.17));
      const part = clamp(clock - i, 0, 1);
      if (part <= 0.003) continue;
      if (frozen > 0.01) arc(i, part, 27, css(rgb('#a5610f'), frozen * 0.75));
      arc(i, part, 38 + beat * 16 + frozen * 14, css(lit, 0.16 + frozen * 0.16 + beat * 0.14));
      arc(i, part, 20 + beat * 4, css(lit, 0.86));
      arc(i, part, 5 + frozen * 3, css(mixRgb(lit, [255, 255, 250], 0.7 + frozen * 0.2), 0.85 + frozen * 0.15));
    }

    // One slender hand sweeps back with the last lit second.
    ctx.rotate((clock / 10) * TAU);
    ctx.fillStyle = css(mixRgb(brass, lit, 0.35), 0.8);
    ctx.beginPath();
    ctx.moveTo(-5, -108);
    ctx.lineTo(0, -262);
    ctx.lineTo(5, -108);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -196, 8, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  clocktower(ctx, sky, cam, { x, y }) {
    // It sinks ever more slowly, so the tower never leaves the view entirely.
    const sink = 210 * (1 - Math.exp(cam / 7000));
    const col = distance(sky, 0.62);
    const tone = (c, a0, a1) => {
      const g = ctx.createLinearGradient(0, 180, 0, 900);
      g.addColorStop(0, css(c, a0));
      g.addColorStop(1, css(mixRgb(c, sky.haze, 0.42), a1));
      return g;
    };
    ctx.save();
    ctx.translate(x, y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(-300, 104, 600, 1600);
    ctx.clip();
    ctx.translate(0, sink * 0.35);
    ctx.fillStyle = tone(mixRgb(col, sky.sun, 0.3), 0.97, 0.94);
    ctx.fill(this.tower.left);
    ctx.fillStyle = tone(mixRgb(col, sky.ridge, 0.45), 0.97, 0.94);
    ctx.fill(this.tower.right);
    ctx.fillStyle = css(sky.brass, 0.6);
    ctx.fill(this.tower.trim);
    ctx.fillStyle = css(mixRgb(sky.arc, sky.sun, 0.4), 0.45 + sky.night * 0.45);
    ctx.fill(this.tower.openings);
    ctx.restore();
    ctx.restore();
  }

  // Calls draw(i, screenY) for every endlessly repeating index in view.
  scatter(cam, view, parallax, spacing, reach, draw) {
    const sink = -cam * parallax;
    const first = Math.floor((sink + 760 - view.bottom - reach) / spacing);
    const last = Math.ceil((sink + 760 - view.top + reach) / spacing);
    for (let i = first; i <= last; i++) draw(i, 760 - i * spacing + sink);
  }

  citadelLayer(ctx, sky, cam, t, view, salt, parallax, spacing, scale, depth) {
    const col = distance(sky, depth);
    this.scatter(cam, view, parallax, spacing, 260, (i, y0) => {
      const side = (i & 1) === (salt & 2 ? 1 : 0) ? 0.13 : 0.87;
      const x = 720 * (side + (hash(i, salt) - 0.5) * 0.14);
      const y = y0 + (hash(i, salt + 9) - 0.5) * 130 - (salt ? 0 : 150) + Math.sin(t * 0.22 + i * 2) * 6;
      const piece = this.citadels[Math.floor(hash(i, salt + 5) * this.citadels.length)];
      const k = scale * (0.8 + hash(i, salt + 3) * 0.55);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(hash(i, salt + 7) > 0.5 ? -k : k, k);
      const g = ctx.createLinearGradient(0, -140, 0, 150);
      g.addColorStop(0, css(col, 0.95));
      g.addColorStop(0.5, css(col, 0.8));
      g.addColorStop(1, css(mixRgb(col, sky.haze, 0.7), 0));
      ctx.fillStyle = g;
      ctx.fill(piece.body);
      ctx.fillStyle = css(mixRgb(sky.haze, sky.sun, 0.55), 0.75);
      ctx.fill(piece.windows);
      ctx.restore();
    });
  }

  cloudLayer(ctx, cam, t, view, salt, parallax, spacing, alpha, night) {
    this.scatter(cam, view, parallax, spacing, 160, (i, y) => {
      const s = this.clouds[Math.floor(hash(i, salt) * this.clouds.length)];
      const span = 1500;
      const drift = (hash(i, salt + 2) * span + t * (5 + parallax * 22)) % span;
      const k = 0.8 + hash(i, salt + 4) * 0.6;
      ctx.save();
      ctx.globalAlpha = alpha * (0.65 + hash(i, salt + 6) * 0.35) * (1 - night * 0.72);
      ctx.translate(drift - 390, y + (hash(i, salt + 8) - 0.5) * 200);
      ctx.scale(k, k);
      blit(ctx, s, 0, 0);
      ctx.restore();
    });
  }

  // ---- Foreground atmosphere -------------------------------------------------
  foreground(ctx, { sky, cam, t, view, wind }) {
    ctx.save();
    ctx.fillStyle = css(sky.sun);
    const h = view.bottom - view.top;
    for (const m of this.motes) {
      const x = (((m.x * 720 + t * (9 * m.v + wind * 60) + Math.sin(t * 0.5 + m.s) * 22) % 760) + 760) % 760 - 20;
      const y = view.top + ((((m.y * h - cam * 0.6 * m.v - t * 7 * m.v) % h) + h) % h);
      ctx.globalAlpha = 0.28 + 0.25 * Math.sin(t * 0.9 + m.s);
      ctx.beginPath();
      ctx.arc(x, y, m.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    // The mist that catches a falling orb.
    const top = 1130;
    const g = ctx.createLinearGradient(0, top, 0, view.bottom);
    const c = mixRgb(sky.haze, [255, 251, 244], 0.55 - sky.night * 0.42);
    g.addColorStop(0, css(c, 0));
    g.addColorStop(0.55, css(c, 0.5));
    g.addColorStop(1, css(c, 0.88));
    ctx.fillStyle = g;
    ctx.fillRect(view.left, top, view.right - view.left, view.bottom - top);
    for (let i = 0; i < 3; i++) {
      const x = ((t * (12 + i * 7) + i * 470) % 1340) - 310;
      ctx.globalAlpha = 0.8 - sky.night * 0.55;
      blit(ctx, this.clouds[i], x, view.bottom - 26 - i * 14);
    }
    ctx.globalAlpha = 1;
  }

  // ---- World pieces ------------------------------------------------------------
  terrace(ctx, o, x, y, glow, squash) {
    const [off, on] = this.terraces[o.variant % this.terraces.length];
    ctx.save();
    ctx.translate(x, y + squash);
    const fade = ctx.globalAlpha;
    if (glow > 0.01) {
      ctx.globalAlpha = fade * Math.min(1, glow * 0.5);
      blit(ctx, this.warm, 0, 70);
      ctx.globalAlpha = fade;
    }
    blit(ctx, off, 0, 0);
    if (glow > 0.01) { ctx.globalAlpha = fade * Math.min(1, glow); blit(ctx, on, 0, 0); }
    ctx.restore();
  }

  arch(ctx, o, x, y, glow) {
    const [off, on] = this.arches[o.id % 3];
    if (glow > 0.01) {
      ctx.save();
      ctx.globalAlpha *= Math.min(1, glow * 0.7);
      ctx.translate(x, y);
      ctx.scale(1.1, 1.1);
      blit(ctx, this.warm, 0, 0);
      ctx.restore();
    }
    blit(ctx, off, x, y);
    if (glow > 0.01) {
      ctx.save();
      ctx.globalAlpha *= Math.min(1, glow);
      blit(ctx, on, x, y);
      ctx.restore();
    }
  }

  bell(ctx, o, x, y, swing, glow, t) {
    ctx.save();
    ctx.globalAlpha *= 0.45 + glow * 0.5;
    blit(ctx, this.warm, x, y);
    ctx.restore();
    ctx.save();
    ctx.translate(x, y - 92);
    ctx.rotate(swing + Math.sin(t * 1.1 + o.phase) * 0.035);
    ctx.translate(0, 92);
    blit(ctx, this.bells[glow > 0.3 ? 1 : 0], 0, 0);
    ctx.restore();
  }

  prism(ctx, o, x, y, glow, t) {
    ctx.save();
    ctx.translate(x, y);
    const fade = ctx.globalAlpha;
    ctx.globalAlpha = fade * (0.6 + 0.4 * glow);
    blit(ctx, this.soft, 0, 0);
    ctx.globalAlpha = fade;
    const k = 1 + glow * 0.16;
    ctx.scale(k, k);
    // Six girdle points orbit the axis; only front-facing facets are drawn.
    const spin = t * 0.7 + o.phase + glow * 1.5;
    const H = 50, W = 32;
    for (let i = 0; i < 6; i++) {
      const a = spin + (i * TAU) / 6;
      const b = a + TAU / 6;
      const mid = Math.sin((a + b) / 2);
      if (mid < -0.02) continue;
      const x0 = Math.cos(a) * W, x1 = Math.cos(b) * W;
      const y0 = Math.sin(a) * 6, y1 = Math.sin(b) * 6;
      const light = clamp(0.5 - Math.cos((a + b) / 2) * 0.55, 0, 1);
      poly(ctx, [0, -H, x0, y0, x1, y1], css(mixRgb(rgb('#5f9486'), rgb('#ffffff'), light), 0.93));
      poly(ctx, [0, H, x0, y0, x1, y1], css(mixRgb(rgb('#c98a4a'), rgb('#fff1cf'), light), 0.93));
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -H);
      ctx.lineTo(x0, y0);
      ctx.lineTo(0, H);
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();
  }

  crystal(ctx, o, x, y, t) {
    ctx.save();
    ctx.translate(x, y);
    const fade = ctx.globalAlpha;
    ctx.globalAlpha = fade * 0.7;
    blit(ctx, this.amber, 0, 0);
    ctx.globalAlpha = fade;
    ctx.rotate(Math.sin(t * 0.9 + o.phase) * 0.12);
    for (const [a, len, w] of [[-1.05, 25, 8], [1.05, 27, 8], [-0.5, 36, 10], [0.55, 34, 10], [0, 45, 12]]) {
      ctx.save();
      ctx.translate(0, 20);
      ctx.rotate(a);
      poly(ctx, [0, 0, -w, -len * 0.62, 0, -len], '#ffe0cb');
      poly(ctx, [0, 0, w, -len * 0.62, 0, -len], '#d9684a');
      poly(ctx, [0, 0, -w * 0.25, -len * 0.55, 0, -len], '#fffaf3');
      ctx.restore();
    }
    poly(ctx, [-15, 20, 15, 20, 7, 31, -7, 31], '#a4472f');
    poly(ctx, [-15, 20, 0, 14, 15, 20, 0, 25], '#f7b795');
    ctx.restore();
  }

  // Two glass cones, ruby over amber, turning on a brass spindle.
  hourglass(ctx, o, x, y, t) {
    ctx.save();
    ctx.translate(x, y);
    const fade = ctx.globalAlpha;
    ctx.globalAlpha = fade * (0.8 + 0.2 * Math.sin(t * 2.4 + o.phase));
    blit(ctx, this.warm, 0, 0);
    ctx.globalAlpha = fade;
    ctx.rotate(Math.sin(t * 0.8 + o.phase) * 0.16);

    const H = 40, W = 29, N = 3.5;
    const spin = t * 1.1 + o.phase;
    const cone = (dir, dark, light) => {
      for (let i = 0; i < 8; i++) {
        const a = spin + (i * TAU) / 8, b = a + TAU / 8;
        if (Math.sin((a + b) / 2) < -0.05) continue;
        const shine = clamp(0.5 - Math.cos((a + b) / 2) * 0.6, 0, 1);
        const xa = Math.cos(a), xb = Math.cos(b), ya = Math.sin(a) * 5, yb = Math.sin(b) * 5;
        poly(ctx, [xa * W, dir * H + ya, xb * W, dir * H + yb, xb * N, 0, xa * N, 0], css(mixRgb(dark, light, shine), 0.9));
        ctx.strokeStyle = 'rgba(255,250,232,0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(xa * W, dir * H + ya);
        ctx.lineTo(xa * N, 0);
        ctx.stroke();
      }
    };
    cone(-1, rgb('#a5322a'), rgb('#ffc3a0'));
    cone(1, rgb('#b8691c'), rgb('#ffe9a8'));

    // Falling sand and the small dune it feeds.
    poly(ctx, [-15, H - 1, 0, H - 17, 15, H - 1], '#fff3cc');
    ctx.fillStyle = '#fffbe8';
    for (let i = 0; i < 7; i++) {
      const u = (t * 1.5 + i / 7 + o.phase) % 1;
      const yy = -10 + u * 34;
      ctx.beginPath();
      ctx.arc(Math.sin(i * 2.4 + t * 3) * 1.6 * (0.4 + u), yy, 1.5, 0, TAU);
      ctx.fill();
    }

    // Turned brass caps and finials.
    for (const d of [-1, 1]) {
      const g = ctx.createLinearGradient(-W - 5, 0, W + 5, 0);
      g.addColorStop(0, COLOR.goldDeep);
      g.addColorStop(0.3, COLOR.goldLight);
      g.addColorStop(0.6, COLOR.gold);
      g.addColorStop(1, COLOR.bronze);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(-W - 5, d * (H + 4) - 4, (W + 5) * 2, 8, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, d * (H + 11), 4, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = COLOR.gold;
    ctx.beginPath();
    ctx.ellipse(0, 0, 7, 3, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  mirror(ctx, o, x, y, a, glow) {
    const L = MIRROR.half + 9, T = MIRROR.thick;
    ctx.save();
    ctx.translate(x, y);
    // Floating pivot stone stays level while the slab tilts.
    ctx.save();
    ctx.globalAlpha *= 0.35 + glow * 0.5;
    ctx.scale(1, 0.6);
    blit(ctx, this.soft, 0, 0);
    ctx.restore();
    ctx.rotate(a);
    const slab = (dy, fill) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.roundRect(-L, -T + dy, L * 2, T * 2, 9);
      ctx.fill();
    };
    slab(8, COLOR.bronze);
    slab(0, '#e6bd6c');
    const g = ctx.createLinearGradient(-L, 0, L, 0);
    g.addColorStop(0, '#b98f58');
    g.addColorStop(0.35, '#fffaf0');
    g.addColorStop(0.5, '#ecdcc0');
    g.addColorStop(1, '#94693a');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(-L + 6, -T + 4, L * 2 - 12, T * 2 - 8, 6);
    ctx.fill();
    if (glow > 0.01) {
      ctx.fillStyle = `rgba(255,246,214,${Math.min(0.85, glow)})`;
      ctx.fill();
    }
    ctx.fillStyle = COLOR.goldDeep;
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, TAU);
    ctx.fill();
    ctx.fillStyle = COLOR.goldLight;
    ctx.beginPath();
    ctx.arc(-1.5, -1.5, 7, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // Silk ribbons drifting through a wind current.
  wind(ctx, o, y, t, strength) {
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < 7; i++) {
      const row = y + ((i + 0.5) / 7 - 0.5) * o.h * 0.92;
      const cycle = (t * (0.24 + (i % 3) * 0.05) + i * 0.37 + o.phase) % 1;
      const head = -260 + cycle * 1240;
      const len = 300 + (i % 3) * 90;
      const X = (u) => (o.dir > 0 ? u : 720 - u);
      const g = ctx.createLinearGradient(X(head - len), 0, X(head), 0);
      const a = 0.72 * strength;
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.65, `rgba(255,253,246,${a})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = i % 2 ? 2.2 : 5;
      ctx.beginPath();
      for (let s = 0; s <= 18; s++) {
        const u = head - len + (len * s) / 18;
        const yy = row - u * 0.05 + Math.sin(u * 0.011 + t * 1.5 + i * 1.3) * 15;
        ctx.lineTo(X(u), yy);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Sun-core escapement jewel: molten gold held in two turning brass rings.
  orb(ctx, x, y, r, { stretch = 0, angle = 0, spin = 0, surge = 0, t = 0, gear = 0 }) {
    const pulse = 1 + Math.sin(t * 2.6) * 0.04;
    ctx.save();
    ctx.translate(x, y);
    ctx.save();
    ctx.scale((0.78 + surge * 0.35) * pulse, (0.78 + surge * 0.35) * pulse);
    blit(ctx, surge > 0.4 ? this.warm : this.amber, 0, 0);
    ctx.restore();
    ctx.rotate(angle);
    ctx.scale(1 + stretch, 1 / (1 + stretch));
    ctx.rotate(-angle);

    // Escape wheel around the rim, turning against the inner cage.
    ctx.save();
    ctx.rotate(spin + gear);
    ctx.fillStyle = COLOR.goldDeep;
    ctx.fill(this.escapement);
    ctx.restore();

    const core = r * 0.86;
    const g = ctx.createRadialGradient(-core * 0.28, -core * 0.32, core * 0.06, 0, 0, core);
    g.addColorStop(0, '#fffef2');
    g.addColorStop(0.36, '#ffeda8');
    g.addColorStop(0.72, '#fbb53f');
    g.addColorStop(1, '#cf6420');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, core, 0, TAU);
    ctx.fill();

    ctx.save();
    ctx.rotate(-spin * 0.6 - gear * 1.7);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(107,67,27,0.7)';
    ctx.beginPath();
    ctx.ellipse(0, 0, core * 0.97, core * 0.4, 0, 0, TAU);
    ctx.moveTo(core * 0.4, 0);
    ctx.ellipse(0, 0, core * 0.4, core * 0.97, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();

    // Pivot jewel, and a specular that stays put while the wheels turn.
    ctx.fillStyle = COLOR.vermilion;
    ctx.beginPath();
    ctx.arc(0, 0, 4.4, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffd9c0';
    ctx.beginPath();
    ctx.arc(-1.3, -1.5, 1.6, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, core * 0.76, Math.PI * 1.08, Math.PI * 1.42);
    ctx.stroke();
    ctx.restore();
  }

  // Concentric brass gears that close around the orb while time is stretched.
  aimReticle(ctx, x, y, { power, angle, t, slow }) {
    ctx.save();
    ctx.translate(x, y);
    ctx.lineCap = 'round';
    ctx.save();
    ctx.rotate(angle * 0.5 + t * 0.4);
    ctx.fillStyle = 'rgba(255,250,240,0.55)';
    ctx.beginPath();
    ctx.arc(0, 0, 53, 0, TAU);
    ctx.arc(0, 0, 46, 0, TAU, true);
    ctx.fill();
    ctx.fillStyle = COLOR.goldDeep;
    ctx.fill(this.reticle);
    ctx.restore();

    if (slow) {
      // Sixty minute marks drift outwards: the seconds are being stretched.
      ctx.strokeStyle = COLOR.gold;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * TAU - t * 0.7;
        const r0 = 72 + power * 8;
        const r1 = r0 + (i % 5 ? 5 : 12);
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      }
      ctx.stroke();
    }

    // Draw strength reads as an arc closing behind the orb.
    const span = 0.2 + power * 1.25;
    for (const [w, col] of [[8, COLOR.bronze], [4.5, power > 0.98 ? COLOR.amber : COLOR.goldLight]]) {
      ctx.lineWidth = w;
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.arc(0, 0, 63, angle - span, angle + span);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Last cycle's flight as a translucent ribbon with the echo spark on it.
  // `head` is how far along the spark is, in samples.
  ghost(ctx, pts, head, { x, y, lo, hi, t, alpha, ready }) {
    const n = pts.length / 2;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const trace = (from, to) => {
      ctx.beginPath();
      let pen = false;
      for (let i = Math.max(0, from); i < Math.min(n, to); i++) {
        const yy = pts[i * 2 + 1];
        if (yy < lo || yy > hi) { pen = false; continue; }
        if (pen) ctx.lineTo(pts[i * 2], yy); else ctx.moveTo(pts[i * 2], yy);
        pen = true;
      }
      ctx.stroke();
    };
    const glow = ready ? 1 : 0.45;
    for (const [w, col, a] of [[26, COLOR.amber, 0.13], [11, COLOR.gold, 0.3], [2.6, COLOR.goldLight, 0.85]]) {
      ctx.globalAlpha = alpha * a * glow;
      ctx.strokeStyle = col;
      ctx.lineWidth = w;
      trace(0, n);
    }
    // The stretch just behind the spark burns brighter.
    ctx.globalAlpha = alpha * 0.55;
    ctx.strokeStyle = COLOR.goldLight;
    ctx.lineWidth = 7;
    trace(Math.floor(head) - 14, Math.floor(head) + 1);

    if (y > lo && y < hi) {
      ctx.translate(x, y);
      ctx.globalAlpha = alpha * 0.8;
      ctx.save();
      ctx.scale(0.5, 0.5);
      blit(ctx, this.warm, 0, 0);
      ctx.restore();
      ctx.globalAlpha = alpha * 0.95;
      ctx.rotate(t * 1.6);
      ctx.fillStyle = COLOR.goldLight;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const k = (i * Math.PI) / 4, rad = i % 2 ? 5 : 19;
        ctx.lineTo(Math.cos(k) * rad, Math.sin(k) * rad);
      }
      ctx.fill();
      ctx.strokeStyle = COLOR.goldDeep;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 23, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Tapered light ribbon. `pts` is oldest-first [x, y, x, y, ...].
  ribbon(ctx, pts, width, surge) {
    const n = pts.length / 2;
    if (n < 3) return;
    // Edge normals, averaged across neighbours so corners stay smooth.
    const nx = [], ny = [];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1) * 2, b = Math.min(n - 1, i + 1) * 2;
      const dx = pts[b] - pts[a], dy = pts[b + 1] - pts[a + 1];
      const d = Math.hypot(dx, dy);
      nx.push(d > 0.01 ? -dy / d : nx[i - 1] || 0);
      ny.push(d > 0.01 ? dx / d : ny[i - 1] || 0);
    }
    for (const [w, col, alpha] of [[width, surge > 0.4 ? '#f0ac3a' : '#e8803a', 0.6], [width * 0.42, '#fff6dc', 0.9]]) {
      const c = rgb(col);
      for (let i = 1; i < n; i++) {
        const u0 = (i - 1) / (n - 1), u1 = i / (n - 1);
        const h0 = (w * u0) / 2, h1 = (w * u1) / 2;
        const x0 = pts[i * 2 - 2], y0 = pts[i * 2 - 1], x1 = pts[i * 2], y1 = pts[i * 2 + 1];
        ctx.fillStyle = css(c, alpha * u1 ** 1.6);
        ctx.beginPath();
        ctx.moveTo(x0 + nx[i - 1] * h0, y0 + ny[i - 1] * h0);
        ctx.lineTo(x1 + nx[i] * h1, y1 + ny[i] * h1);
        ctx.lineTo(x1 - nx[i] * h1, y1 - ny[i] * h1);
        ctx.lineTo(x0 - nx[i - 1] * h0, y0 - ny[i - 1] * h0);
        ctx.fill();
      }
    }
  }
}
