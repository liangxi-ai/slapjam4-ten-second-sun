// Everything you would change first when reskinning: colours, skies, stone
// materials, copy and tuning. No drawing code in here.

export const COPY = {
  popupSurge: 'Clockbreak',
  popupLastLight: 'Last light',
  popupArch: 'Full sun',
  hint: 'Pull down, then let go',
  hintAir: 'Hold in mid-air to stretch time',
};

export const FONT = '"Avenir Next", Avenir, "Segoe UI", Roboto, "Helvetica Neue", system-ui, sans-serif';

export const COLOR = {
  ink: '#3a2b2c',
  porcelain: '#fffaf0',
  patina: '#6d9a8b',
  patinaDeep: '#3d6a62',
  gold: '#e3b25c',
  goldLight: '#fff0c2',
  goldDeep: '#a06f28',
  bronze: '#6b431b',
  amber: '#f0a03c',
  vermilion: '#dd6440',
  vermilionDeep: '#b0402a',
};

// Stone materials, lit from the upper left: top, left face, right face.
// Alabaster, sandstone and porcelain, all inlaid with brushed brass.
export const STONE = [
  { top: '#fffaf0', left: '#f2dfc4', right: '#cfa585', trim: '#c8923e' },
  { top: '#fbe3bd', left: '#e8b989', right: '#b87955', trim: '#f3d28a' },
  { top: '#f6f4ea', left: '#cfd8cb', right: '#8fa69b', trim: '#d2a04c' },
];

// One sky per epoch, wrapping after the fifth. `stops` run from top to bottom.
// Far architecture is tinted from haze (distant) through veil to ridge (near).
// `brass` draws the sundial's metalwork and `arc` its ten lit seconds.
export const SKIES = [
  { name: '01 Dawn Ivory', stops: ['#bfd0c8', '#e4e1cc', '#faf0db', '#fbd8b2', '#eea67e'], haze: '#f5dcbd', veil: '#e0b190', ridge: '#a67c69', sun: '#fffaec', brass: '#a8762f', arc: '#e39a2e', night: 0, eclipse: 0 },
  { name: '02 Brass Noon', stops: ['#6fa5a8', '#a9c8bb', '#efe3b9', '#f5cd86', '#d99650'], haze: '#efd8a4', veil: '#d5aa70', ridge: '#806a4c', sun: '#fffbe4', brass: '#84571f', arc: '#fff0b8', night: 0, eclipse: 0 },
  { name: '03 Vermilion Dusk', stops: ['#63394a', '#a34a46', '#da6e4d', '#f3a166', '#fad39c'], haze: '#eb9c72', veil: '#c0644e', ridge: '#68343f', sun: '#ffe9bf', brass: '#ffd08a', arc: '#ffe2a0', night: 0.25, eclipse: 0 },
  { name: '04 Eclipse Indigo', stops: ['#131a36', '#212c53', '#3b4972', '#7c7c90', '#d3aa88'], haze: '#8c8697', veil: '#4d5980', ridge: '#1d2546', sun: '#fde2ae', brass: '#d9b071', arc: '#ffd48a', night: 0.9, eclipse: 1 },
  { name: '05 Gilded Midnight', stops: ['#0f1322', '#1c2134', '#40383f', '#86643f', '#dda957'], haze: '#96774f', veil: '#594a3e', ridge: '#1d1d2a', sun: '#ffe3a2', brass: '#e0ae5a', arc: '#ffd77f', night: 1, eclipse: 0 },
];

export const SURGE_SKY = { stops: ['#dfa348', '#f0c069', '#f9da94', '#fdeabb', '#f5c07c'], haze: '#fae0a8', veil: '#e3b064', ridge: '#a8743a', sun: '#fffdf0', brass: '#a86a1c', arc: '#fff6d0', night: 0, eclipse: 0 };

// Game feel. Distances are logical units, times are seconds.
export const TUNING = {
  gravity: 1500,
  orbRadius: 26,
  slingMin: 420,
  slingMax: 1560,
  pullDead: 18,
  pullMax: 250,
  airSlings: { loop: 2, blitz: 3 },
  aimTimeScale: 0.15,
  tierHeight: 600,
  surgeAt: 5,
  surgeTime: 4.5,
  clockMax: 10, // the dial never holds more than this
  epochTime: 10,
  refill: { bell: 1.1, hourglass: 2.4, arch: Infinity }, // loop mode only
  paidStrikes: 2, // one bell gives time this often; after that it only scores
  fallPenalty: { loop: 1, blitz: 0 },
  linger: { loop: 1.4, blitz: 1.4 }, // grace on a terrace before a chain ends
  echo: { points: 120, radius: 46, arm: 1.2, cooldown: 2.5, perCycle: 3 },
  points: { bell: 50, prism: 80, mirror: 40, crystal: 40, hourglass: 60, arch: 100 },
};
