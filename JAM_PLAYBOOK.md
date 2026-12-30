# Jam playbook

How to turn Solstice Drift into your Slapjam #4 entry in about two hours once the theme is announced.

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

## The two hours

**0:00–0:15. Decide.** Write one sentence: "You sling a ___ through ___ to ___." Keep the sling, chain and surge. Change what the objects *are* and add one new rule.

**0:15–0:40. Reskin.** In `game/theme.js`, replace `SKIES`, `SURGE_SKY`, `STONE` and `COLOR`. Each sky has five stops, top to bottom, plus `haze` (far), `veil` (middle) and `ridge` (near). Pick a `veil` hue between the other two, or distant shapes turn grey. Match the `:root` colours in `style.css`.

**0:40–1:10. Redraw two objects.** The orb and the bell carry the theme. Rewrite `orb()` and `paintBell()` in `game/art.js`, staying within the same size so the collision radii in `sim.js` still fit.

**1:10–1:35. Add one rule.** For a new object type:
1. Add its radius to `RADIUS`, its points to `TUNING.points`, and its behaviour to `collide()`. End with `this.touch(o, x, y)` so that it chains, scores and plays a note.
2. Place it in one or two entries of `TIERS`. Write positions for a next terrace on the right; the mirrored version is automatic.
3. Draw it in `art.js` and call that from `drawWorld()`.
4. Copy a test in `test/game.test.js`. The world test already checks that pieces stay on stage and clear of terraces.

**1:35–1:50. Name it.** Change the wordmark paths and `<title>` in `index.html`, `COPY` in `theme.js`, and the `Store` name in `main.js` so that old high scores don't carry over.

**1:50–2:00. Ship.** Run the tests, pack, and play the zip once on a real phone with the sound on.

## Tuning the feel

- Too hard to reach the next terrace: lower `gravity` or `tierHeight`. A full sling rises `slingMax² / (2 × gravity)` units, and a test fails if that no longer clears a tier.
- Too frantic: lower `aimTimeScale` for slower mid-air aiming, or raise `airSlings`.
- Surge too rare: lower `surgeAt`. The HUD draws five pips, so change those as well.
- Different musical mood: change `PENTATONIC` in `engine/audio.js`. `[0, 3, 5, 7, 10]` is the minor version.

## itch.io settings

- Kind of project: HTML. Upload `dist/slapjam-build.zip` and tick "This file will be played in the browser".
- Viewport 720 × 1280. Turn on "Mobile friendly" with portrait orientation, and the fullscreen button.
- The packer has already checked for external URLs, broken or wrongly cased file names, syntax errors and the 2 MB limit.

## Debugging

Open `index.html#debug` and use `slapjam` in the console: `slapjam.game.sim.clock = 5` jumps to the end of a run, and `slapjam.loop.targetScale = 0.1` slows everything down.
