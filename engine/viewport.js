// Logical 720x1280 stage, DPR-aware canvas sizing and a unified pointer mapper.
//
// Taller-than-9:16 screens (most phones) get a full-bleed canvas: the logical
// stage stays centred and `bleedY` says how many extra logical units are
// visible above and below it. Wider screens get a centred portrait frame.

export const STAGE_W = 720;
export const STAGE_H = 1280;

export function computeLayout(vw, vh, dpr = 1, opts = {}) {
  const { width = STAGE_W, height = STAGE_H, maxDpr = 2, margin = 0.028 } = opts;
  const w = Math.max(1, vw);
  const h = Math.max(1, vh);
  const aspect = width / height;
  const wide = w / h > aspect;
  // Only float the frame when there is real room around it (desktop windows).
  const framed = wide && h >= 640 && w - h * aspect > 120;
  const usableH = framed ? h * (1 - margin * 2) : h;
  const scale = Math.min(w / width, usableH / height);
  const cssW = wide ? width * scale : w;
  const cssH = wide ? height * scale : h;
  const offsetX = (cssW - width * scale) / 2;
  const offsetY = (cssH - height * scale) / 2;
  const ratio = Math.min(Math.max(dpr || 1, 1), maxDpr);
  return {
    width, height, scale, ratio, framed,
    cssW, cssH, offsetX, offsetY,
    left: (w - cssW) / 2,
    top: (h - cssH) / 2,
    bleedX: offsetX / scale,
    bleedY: offsetY / scale,
    pixelW: Math.round(cssW * ratio),
    pixelH: Math.round(cssH * ratio),
  };
}

export function clientToLogical(layout, clientX, clientY) {
  return {
    x: (clientX - layout.left - layout.offsetX) / layout.scale,
    y: (clientY - layout.top - layout.offsetY) / layout.scale,
  };
}

export function logicalToClient(layout, x, y) {
  return {
    x: x * layout.scale + layout.offsetX + layout.left,
    y: y * layout.scale + layout.offsetY + layout.top,
  };
}

export class Viewport {
  constructor({ canvas, stage, win = window }) {
    this.canvas = canvas;
    this.stage = stage;
    this.win = win;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.layout = null;
    this.onResize = null;
    this.resize = this.resize.bind(this);
    win.addEventListener('resize', this.resize);
    win.addEventListener('orientationchange', this.resize);
    this.resize();
  }

  resize() {
    const { win, canvas, stage } = this;
    const l = computeLayout(win.innerWidth, win.innerHeight, win.devicePixelRatio);
    this.layout = l;
    if (canvas.width !== l.pixelW) canvas.width = l.pixelW;
    if (canvas.height !== l.pixelH) canvas.height = l.pixelH;
    if (stage) {
      stage.style.width = `${l.cssW}px`;
      stage.style.height = `${l.cssH}px`;
      stage.style.left = `${l.left}px`;
      stage.style.top = `${l.top}px`;
      stage.style.setProperty('--u', `${l.scale}px`);
      stage.classList.toggle('framed', l.framed);
    }
    if (this.onResize) this.onResize(l);
  }

  // Set the transform so that drawing happens in logical units.
  begin() {
    const { ctx, layout: l } = this;
    const k = l.scale * l.ratio;
    ctx.setTransform(k, 0, 0, k, l.offsetX * l.ratio, l.offsetY * l.ratio);
    return ctx;
  }
}

// One-thumb gesture tracker. Only the first active pointer matters; `state`
// always describes the current or most recent gesture in logical units.
export class PointerInput {
  constructor(el, viewport, handlers = {}) {
    this.viewport = viewport;
    this.handlers = handlers;
    this.id = null;
    this.state = { down: false, startX: 0, startY: 0, x: 0, y: 0, dx: 0, dy: 0, startedAt: 0, moved: 0 };
    el.addEventListener('pointerdown', (e) => {
      if (this.id !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      this.id = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      this.press(e.clientX, e.clientY, e.timeStamp);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.id) this.drag(e.clientX, e.clientY);
    });
    el.addEventListener('pointerup', (e) => {
      if (e.pointerId !== this.id) return;
      this.drag(e.clientX, e.clientY);
      this.lift(e.timeStamp);
    });
    const abort = (e) => { if (e.pointerId === this.id) this.cancel(); };
    el.addEventListener('pointercancel', abort);
    el.addEventListener('lostpointercapture', abort);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  press(cx, cy, at = 0) {
    const p = clientToLogical(this.viewport.layout, cx, cy);
    Object.assign(this.state, { down: true, startX: p.x, startY: p.y, x: p.x, y: p.y, dx: 0, dy: 0, startedAt: at, moved: 0 });
    this.handlers.down?.(this.state);
  }

  drag(cx, cy) {
    const s = this.state;
    if (!s.down) return;
    const p = clientToLogical(this.viewport.layout, cx, cy);
    s.x = p.x; s.y = p.y;
    s.dx = p.x - s.startX; s.dy = p.y - s.startY;
    s.moved = Math.max(s.moved, Math.hypot(s.dx, s.dy));
    this.handlers.move?.(s);
  }

  lift(at = 0) {
    const s = this.state;
    if (!s.down) return;
    s.down = false;
    this.id = null;
    const held = at - s.startedAt;
    this.handlers.up?.(s, { tap: s.moved < 14 && held < 320, held });
  }

  cancel() {
    if (!this.state.down) return;
    this.state.down = false;
    this.id = null;
    this.handlers.cancel?.(this.state);
  }
}
