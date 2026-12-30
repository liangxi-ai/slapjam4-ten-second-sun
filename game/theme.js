// Everything you would change first when reskinning: colours, skies, stone
// materials, copy and tuning. No drawing code in here.

export const COPY = {
  popupSurge: 'Solstice Surge',
  popupLastLight: 'Last light',
  hint: 'Pull down, then let go',
  hintAir: 'You can sling in mid-air too',
};

export const FONT = '"Avenir Next", Avenir, "Segoe UI", Roboto, "Helvetica Neue", system-ui, sans-serif';

export const COLOR = {
  ink: '#1d4650',
  porcelain: '#fffaf2',
  cream: '#fbeeda',
  teal: '#5fa8a6',
  tealDeep: '#2f6f78',
  gold: '#e9c27a',
  goldLight: '#fff0c4',
  goldDeep: '#b5823a',
  coral: '#f0957a',
  coralDeep: '#c96450',
};

// Stone materials, lit from the upper left: top, left face, right face.
export const STONE = [
  { top: '#fffaf0', left: '#f3dcc6', right: '#d8a690', trim: '#e9c27a' },
  { top: '#e0f2ea', left: '#9accc6', right: '#5f9b9f', trim: '#f3dcae' },
  { top: '#ffe3d0', left: '#f5b096', right: '#cf7c69', trim: '#ffe6b0' },
];

// The climb passes through these skies in order and then wraps around.
// `stops` run from top to bottom. Far architecture is tinted from
// haze (distant) through veil to ridge (near).
export const SKIES = [
  { name: 'dawn', stops: ['#86bfc6', '#bcdcd6', '#f5e7d2', '#fad0b0', '#f3ab8f'], haze: '#f6d3ba', veil: '#e3b0a4', ridge: '#6b9fa5', sun: '#fff6e0', night: 0 },
  { name: 'sea salt', stops: ['#569fae', '#8ac6c8', '#c9e4db', '#f3edda', '#f8dcbc'], haze: '#d5e6da', veil: '#9ccbc6', ridge: '#4a8d96', sun: '#fffdf2', night: 0 },
  { name: 'golden hour', stops: ['#6b9cab', '#b4c2b6', '#f1d6a6', '#f4b384', '#df8b76'], haze: '#efc79f', veil: '#dc9f86', ridge: '#8a7f80', sun: '#fff0cc', night: 0 },
  { name: 'dusk', stops: ['#2d596e', '#5a8792', '#b8a8a2', '#e9a78e', '#f4c6a0'], haze: '#c7a89e', veil: '#9b828f', ridge: '#3c6775', sun: '#ffe7c8', night: 0.45 },
  { name: 'moonrise', stops: ['#16374a', '#265769', '#4b8590', '#9abcb5', '#e8d6bb'], haze: '#7ba5a6', veil: '#4a7f8b', ridge: '#1d4859', sun: '#f7f6e8', night: 1 },
];

export const SURGE_SKY = { stops: ['#f0c477', '#f7d594', '#fce5b6', '#fdeac9', '#f8caa2'], haze: '#fbe0b4', veil: '#efbd80', ridge: '#c58f55', sun: '#fffdf0', night: 0 };

// World units of climb per sky.
export const SKY_SPAN = 3000;

// Game feel. Distances are logical units, times are seconds.
export const TUNING = {
  gravity: 1500,
  orbRadius: 26,
  slingMin: 420,
  slingMax: 1560,
  pullDead: 18,
  pullMax: 250,
  airSlings: { arcade: 2, zen: 3 },
  aimTimeScale: 0.16,
  tierHeight: 600,
  surgeAt: 5,
  surgeTime: 6,
  arcadeTime: 90,
  fallPenalty: 3,
  linger: { arcade: 1.4, zen: 3 }, // grace on a terrace before a chain ends
  points: { bell: 50, prism: 80, mirror: 40, crystal: 40, arch: 100 },
};
