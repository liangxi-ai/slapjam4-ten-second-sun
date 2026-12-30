// Boots the engine and the game, and binds the DOM HUD to both.

import { Viewport, PointerInput } from './engine/viewport.js';
import { Loop } from './engine/loop.js';
import { AudioEngine } from './engine/audio.js';
import { Fx } from './engine/fx.js';
import { Store } from './engine/storage.js';
import { TenSecondSun, roman } from './game/solstice.js';
import { FONT, TUNING } from './game/theme.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const store = new Store('ten-second-sun-v1');
const viewport = new Viewport({ canvas, stage: $('stage') });
const audio = new AudioEngine({ store });
const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const fx = new Fx({ font: FONT, calm });

let game = null;
const loop = new Loop({
  step: (dt) => game.step(dt),
  frame: (alpha, real, scaled) => game.frame(alpha, real, scaled),
});
game = new TenSecondSun({ viewport, loop, audio, fx, store });

new PointerInput(canvas, viewport, {
  down: (s) => { audio.unlock(); game.pointerDown(s); },
  move: (s) => game.pointerMove(s),
  up: (s) => { audio.unlock(); game.pointerUp(s); },
  cancel: () => game.cancelPull(),
});

// ---- HUD: write to the DOM only when a value actually changes -------------
const shown = {};
function changed(key, value) {
  if (shown[key] === value) return false;
  shown[key] = value;
  return true;
}
function replay(el, name) {
  el.classList.remove(name);
  void el.offsetWidth; // restart the CSS animation
  el.classList.add(name);
}

const hud = $('hud');
const meter = $('meter');
const chainEl = $('chain');
const mult = $('mult');
const pips = [...chainEl.querySelectorAll('i')];
let rolling = 0;

game.onHud = (h) => {
  // The score rolls up rather than jumping.
  rolling = h.score < rolling ? h.score : rolling + (h.score - rolling) * 0.22;
  if (h.score - rolling < 1) rolling = h.score;
  const s = Math.floor(rolling);
  if (changed('score', s)) $('score').textContent = s.toLocaleString('en');
  if (changed('long', s >= 1e5)) $('scoreBox').classList.toggle('long', s >= 1e5);
  if (changed('mult', h.multiplier)) {
    mult.textContent = `×${h.multiplier}`;
    mult.classList.toggle('hot', h.multiplier > 1);
    if (h.multiplier > 1) replay(mult, 'bump');
  }
  // Rounded up, so the dial only reads 00.00 once it is truly spent.
  const c = Math.ceil(h.clock * 100 - 1e-6);
  if (changed('clock', c)) {
    $('clock').textContent = (c / 100).toFixed(2).padStart(5, '0');
    $('ring').style.strokeDashoffset = 100 - (c / (TUNING.clockMax * 100)) * 100;
  }
  if (changed('frozen', h.frozen)) meter.classList.toggle('frozen', h.frozen);
  const beat = h.clock > 0 && h.clock <= 3 && !h.frozen ? Math.ceil(h.clock) : 0;
  if (changed('beat', beat)) {
    meter.classList.toggle('low', beat > 0);
    if (beat) replay(meter, 'tick');
  }
  // Keep the last count on screen while the capsule fades out.
  if (changed('chainOn', h.chain > 0)) chainEl.classList.toggle('on', h.chain > 0);
  if (h.chain > 0 && changed('chain', h.chain)) $('chainNum').textContent = h.chain;
  if (changed('surge', h.surge > 0)) chainEl.classList.toggle('surge', h.surge > 0);
  if (changed('pips', h.pips)) pips.forEach((p, i) => p.classList.toggle('on', i < h.pips));
};

// ---- Screens -----------------------------------------------------------------
const sheets = { title: $('title'), paused: $('pause'), over: $('over') };

function showBest() {
  for (const [mode, id] of [['loop', 'bestLoop'], ['blitz', 'bestBlitz']]) {
    const b = store.get(`best:${mode}`, 0);
    $(id).textContent = b ? `Best ${b.toLocaleString('en')}` : '';
  }
}

game.onState = (state) => {
  for (const [name, el] of Object.entries(sheets)) {
    const on = name === state;
    el.classList.toggle('on', on);
    el.inert = !on;
  }
  const playing = state === 'playing';
  hud.classList.toggle('on', playing);
  hud.inert = !playing;
  if (state === 'title') showBest();
  if (playing) canvas.focus({ preventScroll: true });
};

game.onOver = (r) => {
  $('overTitle').textContent = r.mode === 'blitz' ? 'Ten seconds, spent' : 'The sun has set';
  $('finalScore').textContent = r.score.toLocaleString('en');
  const rec = $('record');
  rec.textContent = r.isBest ? 'New best' : `Best ${r.best.toLocaleString('en')}`;
  rec.classList.toggle('new', r.isBest);
  $('statEpoch').textContent = roman(r.bestEpoch);
  $('statChain').textContent = r.maxChain;
  $('statTime').textContent = `${r.elapsed.toFixed(1)} s`;
  $('statRung').textContent = r.rung;
};

function showMute() {
  for (const b of document.querySelectorAll('[data-act="mute"]')) {
    b.setAttribute('aria-pressed', audio.muted);
    b.setAttribute('aria-label', audio.muted ? 'Turn sound on' : 'Mute sound');
    b.querySelector('use').setAttribute('href', audio.muted ? '#i-muted' : '#i-sound');
  }
}

const actions = {
  loop: () => game.start('loop'),
  blitz: () => game.start('blitz'),
  pause: () => game.pause(),
  resume: () => game.resume(),
  restart: () => game.restart(),
  home: () => game.toTitle(),
  mute: () => { audio.toggleMute(); showMute(); },
};

$('stage').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  audio.unlock();
  audio.click(b.dataset.act !== 'pause');
  actions[b.dataset.act]();
  if (b.dataset.act === 'mute') audio.click();
});

// ---- Keyboard --------------------------------------------------------------------
const AIM = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'hold' };
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const onButton = document.activeElement?.tagName === 'BUTTON';
  if (e.code.startsWith('Arrow') || (e.code === 'Space' && !onButton)) e.preventDefault();
  if (e.repeat) return;
  audio.unlock();
  if (AIM[e.code] && game.state === 'playing' && !(onButton && e.code === 'Space')) return game.key(AIM[e.code], true);
  if (e.code === 'KeyM') return actions.mute();
  if (e.code === 'KeyP' || e.code === 'Escape') return game.state === 'paused' ? game.resume() : game.pause();
  if (e.code === 'KeyR' && game.state !== 'title') return game.restart();
  if ((e.code === 'Space' || e.code === 'Enter') && !onButton) {
    if (game.state === 'title') game.start('loop');
    else if (game.state === 'over') game.restart();
    else if (game.state === 'paused') game.resume();
  }
});
window.addEventListener('keyup', (e) => { if (AIM[e.code]) game.key(AIM[e.code], false); });

// ---- Page lifecycle ---------------------------------------------------------------
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { game.pause(); audio.suspend(); } else audio.resume();
});
window.addEventListener('blur', () => {
  game.cancelPull();
  game.keys.left = game.keys.right = false;
});
for (const type of ['gesturestart', 'touchmove']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

showMute();
game.onState('title');
loop.start();

// Test hook: open index.html#debug to reach the internals from a console.
if (location.hash === '#debug') window.slapjam = { game, loop, audio, store, viewport };
