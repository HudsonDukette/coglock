# Coglock

A small clockwork vault puzzle for the browser. Turn concentric gear rings, mesh the pinions and open 28 vaults. Plain HTML, CSS and JavaScript: no build step, no libraries, no external files.

## What it is

Each vault door is a set of concentric rings. Every ring has a lamp, and the vault opens when all lamps sit under the pointer at the top.

- The **outer ring** turns on its own (drag it, tap its arrows, or use keys `0` + `←` `→`).
- A **pinion knob** sits between two rings. Tapping its left or right half turns both rings at once, in opposite directions.
- **Stepped pinions** are marked `1:2` or `2:1` and turn one of their rings two steps per tap.

The 28 vaults go from two 6-tooth rings to five rings with mixed tooth counts and stepped pinions. Each vault has a par (the shortest solution plus one move of slack). Matching par earns three stars; two stars allow a little more; every solved vault earns at least one. Best moves, stars and the mute setting are stored in `localStorage` under `coglock.save.v1`.

## How to run

Open `index.html` in any modern browser, or serve this folder with any static file server:

```
python3 -m http.server 8000
# then open http://localhost:8000/
```

The itch build is `coglock-itch.zip`. It holds `index.html`, `style.css` and `js/` at the zip root, ready to unzip and play.

## Controls

| Input | Action |
| --- | --- |
| Drag the outer ring | Turn it clockwise or counter-clockwise, one step per tooth |
| Tap or click the outer ring arrows | Turn the outer ring one step |
| Tap or click the left / right half of a pinion knob | Turn that pinion one step in either direction |
| `0` then `←` / `→` (or `A` / `D`) | Select and turn the outer ring |
| `1`–`4` then `←` / `→` (or `A` / `D`) | Select and turn pinion 1–4 |
| `Z` or **Undo** | Step back one move |
| `R` or **Restart** | Reset the current vault |
| `M` or the speaker button | Mute / unmute sound |
| `Esc` | Back to the vault list |

## How to test

The test suite drives headless Chromium with Playwright, using real mouse clicks, real taps and real `localStorage`.

```
cd tests
npm install
npx playwright install chromium
node coglock.spec.mjs
```

It checks:

- the page loads with no console errors (over HTTP and from `file://`);
- every vault is solvable: it plays the optimal line from the built-in BFS solver on all 28 vaults through real clicks and checks the win state, stars, par and saved best score;
- the finish screen appears after Vault 28 and the tally is right;
- Retry, Restart, Undo, drag, keyboard controls and the mute toggle work;
- saved progress and mute state survive a reload;
- no visible controls overlap at 1280×720 or at 390×844 (2, 3, 4 and 5 ring vaults), and nothing overflows horizontally;
- the palette has no yellow, gold or amber colours, and no external resources are referenced;
- `cover.png` is 630×500 and `screenshots/01.png`–`05.png` are 1280×720.

The script prints `PASS`/`FAIL` per check and a final count, and writes `tests/last-run.json`.

### Other tools

- `node tools/gen-levels.mjs` regenerates `js/levels.js`. Each start state comes from a seeded random walk from the solved state, so every vault is solvable; the solver then records the shortest solution (`opt`) and `par = opt + 1`.
- `node tools/make-cover.mjs` renders `tools/cover.html` (canvas art) to `cover.png`.
- `node tools/verify.mjs` checks `js/levels.js` against the solver without a browser: every vault is reachable from its start and `par === opt + 1`.
- `.github/workflows/render-art.yml` runs on GitHub Actions: it renders `cover.png`, runs the test suite (which writes `screenshots/01.png`–`05.png`) and commits the art back to `main`.

## Files

```
index.html            game page
style.css             layout and menus (navy and cyan)
js/solver.js          gear-lock rules, BFS solver, star rating
js/levels.js          generated vault data (28 vaults)
js/game.js            rendering, input, screens, save handling
cover.png             itch cover (630x500)
screenshots/          01.png to 05.png at 1280x720
coglock-itch.zip      upload build (index.html, style.css, js/)
PAGE.md               itch page copy
tests/                Playwright test suite
tools/                level generator, cover renderer, level verifier
```
