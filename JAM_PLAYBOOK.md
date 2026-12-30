# Ten Second Sun playbook

How the Slapjam #4 entry is put together, and where to change it.

## Commands

| Task | Command |
| --- | --- |
| Play while editing | `node scripts/serve.mjs`, then open http://localhost:5173 |
| Test | `node --test test/*.test.js` |
| Build the upload | `node scripts/pack-itch.mjs` → `dist/slapjam-build.zip` |

There is no build step while developing. `standalone.js` is generated: it exists only so that double-clicking `index.html` works, because browsers block ES modules on `file:`. Packing regenerates it. If the "standalone.js matches" test fails, run `node scripts/bundle.mjs`.

## Where things live

| You want to change | Edit |
| --- | --- |
| Colours, skies, stone, wording, gravity, sling power, points, timers | `game/theme.js` |
| Level layouts, rules, collisions, scoring | `game/sim.js` (no DOM, fully tested) |
| How things look | `game/art.js` |
| What happens on a hit: sound, sparks, shake, hit-stop | `react()` and `link()` in `game/solstice.js` |
| Title, buttons, icons | `index.html`, `style.css` |
| HUD values, screens, keyboard | `main.js` |
| Reusable parts, usually left alone | `engine/` |

## The rules

| Rule | Where |
| --- | --- |
| The dial starts at 10.00 and never holds more | `clockMax`, `refill()` in `sim.js` |
| Bell +1.1s, hourglass +2.4s, arch back to 10.00, in the Loop only | `TUNING.refill` |
| One bell gives time twice, then only points | `paidStrikes` |
| Pieces that give time thin out with height, so runs end | `addTier()` |
| Every ten seconds lived: new epoch, gong, golden echo | `grandChime()` |
| Crossing the echo pays 120, up to three times per epoch | `TUNING.echo` |
| Five strikes start Clockbreak: points double, and the Loop dial stops | `get frozen()` |
| The Loop dial runs on world time, so aiming stretches it; a Blitz runs on wall time | `frame()` in `solstice.js` |
| The dial waits for the first sling | `running` in `solstice.js` |

## Adding an object

1. Add its radius to `RADIUS`, its points to `TUNING.points`, and its behaviour to `collide()`. End with `this.touch(o, x, y)` so that it chains, scores and plays a note. If it gives time, add it to `TUNING.refill`.
2. Place it in one or two entries of `TIERS`. Write positions for a next terrace on the right; the mirrored version is automatic.
3. Draw it in `art.js` and call that from `drawWorld()`.
4. Copy a test in `test/game.test.js`. The world test already checks that pieces stay on stage and clear of terraces.

## Tuning the feel

- Too hard to reach the next terrace: lower `gravity` or `tierHeight`. A full sling rises `slingMax² / (2 × gravity)` units, and a test fails if that no longer clears a tier.
- Too frantic: lower `aimTimeScale` for slower mid-air aiming, or raise `airSlings`.
- Loop runs too long or too short: change the `thin` slope in `addTier()`.
- Clockbreak too rare: lower `surgeAt`. The HUD draws five pips, so change those as well.
- Different musical mood: change `PENTATONIC` in `engine/audio.js`. `[0, 3, 5, 7, 10]` is the minor version.

## itch.io settings

- Kind of project: HTML. Upload `dist/slapjam-build.zip` and tick "This file will be played in the browser".
- Viewport 720 × 1280. Turn on "Mobile friendly" with portrait orientation, and the fullscreen button.
- `cover.svg` is the 16:9 cover art. itch.io only takes PNG, JPG or GIF covers, so export it first.
- The packer has already checked for external URLs, broken or wrongly cased file names, syntax errors and the 2 MB limit.

## Debugging

Open `index.html#debug` and use `slapjam` in the console: `slapjam.game.sim.clock = 3` jumps to the heartbeat, and `slapjam.loop.targetScale = 0.1` slows everything down.
