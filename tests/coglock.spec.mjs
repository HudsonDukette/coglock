// Coglock headless test: real Chromium, real clicks/taps, real localStorage.
// Run: cd tests && npm install && npx playwright install chromium && node coglock.spec.mjs
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shotsDir = path.join(root, 'screenshots');
const localShots = path.join(here, 'shots');
fs.mkdirSync(shotsDir, { recursive: true });
fs.mkdirSync(localShots, { recursive: true });

const results = [];
function expect(cond, msg) { if (!cond) throw new Error(msg || 'expectation failed'); }
function eq(actual, wanted, msg) {
  const a = JSON.stringify(actual), b = JSON.stringify(wanted);
  if (a !== b) throw new Error((msg || 'not equal') + ' (got ' + a + ', want ' + b + ')');
}
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('PASS  ' + name);
  } catch (e) {
    results.push({ name, ok: false, err: String((e && e.stack) || e) });
    console.log('FAIL  ' + name + ' :: ' + String((e && e.message) || e).split('\n')[0]);
  }
}

/* ---------- static file server ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.md': 'text/plain; charset=utf-8', '.zip': 'application/zip' };
function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p === '/') p = '/index.html';
      const file = path.join(root, p);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

/* ---------- helpers ---------- */
const mod = (a, m) => ((a % m) + m) % m;
function applyMove(r, lv, id) {
  const out = r.slice();
  if (id === 'outer+') out[0] = mod(out[0] + 1, lv.rings[0]);
  else if (id === 'outer-') out[0] = mod(out[0] - 1, lv.rings[0]);
  else {
    const m = /^pinion(\d+)([+-])$/.exec(id);
    const i = +m[1];
    const dir = m[2] === '+' ? 1 : -1;
    out[i] = mod(out[i] + dir * lv.pinions[i][0], lv.rings[i]);
    out[i + 1] = mod(out[i + 1] - dir * lv.pinions[i][1], lv.rings[i + 1]);
  }
  return out;
}
function pointFor(ctrls, id) {
  if (id === 'outer+' || id === 'outer-') {
    const c = ctrls.find((c) => c.id === id);
    if (!c) throw new Error('no control ' + id);
    return { x: c.x, y: c.y };
  }
  const m = /^(pinion\d+)([+-])$/.exec(id);
  if (!m) throw new Error('bad move id ' + id);
  const c = ctrls.find((c) => c.id === m[1]);
  if (!c) throw new Error('no control ' + id);
  return m[2] === '+' ? c.plus : c.minus;
}
const getState = (page) => page.evaluate(() => window.__coglock.state());
const getControls = (page) => page.evaluate(() => window.__coglock.controls());
const getSolution = (page, idx) => page.evaluate((i) => window.__coglock.solution(i), idx);
const getSave = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('coglock.save.v1') || 'null'));

async function clickMove(page, id, ctrls, touch) {
  const p = pointFor(ctrls, id);
  if (touch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}
async function waitResult(page) {
  await page.waitForFunction(() => window.__coglock.state().overlay === 'result', null, { timeout: 8000 });
}

/* Collect every visible button and every canvas control, then look for overlaps. */
async function layoutReport(page) {
  return page.evaluate(() => {
    const vis = (el) => {
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const items = [];
    document.querySelectorAll('button').forEach((b) => {
      if (!vis(b)) return;
      const r = b.getBoundingClientRect();
      const label = (b.getAttribute('aria-label') || b.textContent || b.id || 'button').trim().replace(/\s+/g, ' ').slice(0, 28);
      items.push({ id: label, x: r.left, y: r.top, w: r.width, h: r.height, disabled: b.disabled });
    });
    const st = window.__coglock.state();
    const canvas = document.getElementById('stage');
    const cr = canvas.getBoundingClientRect();
    const hint = document.getElementById('hint');
    const hr = hint.getBoundingClientRect();
    return {
      items,
      controls: window.__coglock.controls(),
      overlay: st.overlay,
      screen: st.screen,
      vw: window.innerWidth,
      vh: window.innerHeight,
      sw: document.documentElement.scrollWidth,
      canvasRect: { x: cr.left, y: cr.top, w: cr.width, h: cr.height },
      hintRect: st.screen === 'game' ? { x: hr.left, y: hr.top, w: hr.width, h: hr.height } : null
    };
  });
}

function overlapErrors(rep) {
  const errs = [];
  if (rep.sw > rep.vw + 0.5) errs.push('horizontal overflow: scrollWidth ' + rep.sw + ' > viewport ' + rep.vw);
  const its = rep.items;
  for (let i = 0; i < its.length; i++) {
    const a = its[i];
    if (a.x < -0.5 || a.x + a.w > rep.vw + 0.5) errs.push('button out of viewport horizontally: ' + a.id + ' [' + Math.round(a.x) + '..' + Math.round(a.x + a.w) + ']');
    for (let j = i + 1; j < its.length; j++) {
      const b = its[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > 0.5 && oy > 0.5) errs.push('button overlap: "' + a.id + '" x "' + b.id + '" (' + ox.toFixed(1) + 'x' + oy.toFixed(1) + ')');
    }
  }
  const cs = rep.controls;
  for (let i = 0; i < cs.length; i++) {
    for (let j = i + 1; j < cs.length; j++) {
      const dx = cs[i].x - cs[j].x, dy = cs[i].y - cs[j].y;
      const d = Math.hypot(dx, dy);
      if (d < cs[i].r + cs[j].r) errs.push('canvas control overlap: ' + cs[i].id + ' x ' + cs[j].id + ' (d=' + d.toFixed(1) + ' < ' + (cs[i].r + cs[j].r).toFixed(1) + ')');
    }
  }
  if (rep.screen === 'game' && !rep.overlay) {
    const c = rep.canvasRect;
    if (c.x < -0.5 || c.y < -0.5 || c.x + c.w > rep.vw + 0.5 || c.y + c.h > rep.vh + 0.5) errs.push('canvas outside viewport: ' + JSON.stringify(c));
    // canvas controls must stay inside the canvas and off every DOM button
    for (const k of cs) {
      if (k.x - k.r < c.x - 0.5 || k.x + k.r > c.x + c.w + 0.5 || k.y - k.r < c.y - 0.5 || k.y + k.r > c.y + c.h + 0.5) errs.push('canvas control ' + k.id + ' leaves the canvas');
      for (const b of its) {
        const nx = Math.max(b.x, Math.min(k.x, b.x + b.w));
        const ny = Math.max(b.y, Math.min(k.y, b.y + b.h));
        if (Math.hypot(k.x - nx, k.y - ny) < k.r) errs.push('canvas control ' + k.id + ' overlaps button "' + b.id + '"');
      }
    }
    if (rep.hintRect) {
      const h = rep.hintRect;
      if (h.y < c.y + c.h - 0.5) errs.push('hint text overlaps the canvas (' + h.y.toFixed(1) + ' < ' + (c.y + c.h).toFixed(1) + ')');
    }
  }
  return errs;
}

function readPngSize(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 1, 4) !== 'PNG') throw new Error('not a PNG: ' + file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

/* ====================================================================== */
const server = await startServer();
const base = 'http://127.0.0.1:' + server.address().port + '/';
const browser = await chromium.launch();
const errors = [];

const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await page.goto(base, { waitUntil: 'load' });
await page.waitForTimeout(250);

let levels = [];

await test('title loads with no console errors', async () => {
  eq(errors, [], 'console errors');
  const s = await getState(page);
  eq(s.screen, 'title', 'screen');
  eq(s.overlay, 'title', 'overlay');
  await page.waitForSelector('#overlay .logo');
  eq((await page.textContent('#overlay .logo')).trim(), 'Coglock', 'logo text');
  expect(await page.isVisible('[data-action="play"]'), 'Play button visible');
  expect(await page.isVisible('[data-action="levels"]'), 'Vaults button visible');
  await page.screenshot({ path: path.join(shotsDir, '01.png') });
});

await test('title controls do not overlap at 1280x720', async () => {
  const errs = overlapErrors(await layoutReport(page));
  eq(errs, [], 'layout errors');
});

await test('vault list shows 28 levels, only the first is open', async () => {
  await page.click('[data-action="levels"]');
  await page.waitForSelector('.level-grid .lv');
  const info = await page.evaluate(() => {
    const all = [...document.querySelectorAll('.level-grid .lv')];
    return { total: all.length, enabled: all.filter((b) => !b.disabled).map((b) => +b.dataset.level), names: all.map((b) => b.querySelector('.lv-name').textContent) };
  });
  eq(info.total, 28, 'level button count');
  eq(info.enabled, [0], 'enabled levels');
  expect(new Set(info.names).size === 28, 'level names are unique');
  await page.screenshot({ path: path.join(shotsDir, '02.png') });
});

await test('vault list controls do not overlap at 1280x720', async () => {
  const errs = overlapErrors(await layoutReport(page));
  eq(errs, [], 'layout errors');
});

await test('level data: 28 solvable vaults with rising par, stepped pinions late', async () => {
  levels = await page.evaluate(() => window.__coglock.levels());
  eq(levels.length, 28, 'level count');
  for (const lv of levels) {
    expect(lv.par === lv.opt + 1, 'par = opt + 1 for ' + lv.name);
    expect(lv.opt >= 4, 'opt >= 4 for ' + lv.name);
    expect(lv.rings.length >= 2 && lv.rings.length <= 5, 'ring count for ' + lv.name);
    eq(lv.pinions.length, lv.rings.length - 1, 'pinion count for ' + lv.name);
    expect(lv.start.some((v) => v !== 0), 'start is not solved: ' + lv.name);
  }
  const stepped = levels.map((lv, i) => (lv.pinions.some((p) => p[0] !== 1 || p[1] !== 1) ? i + 1 : 0)).filter(Boolean);
  const early = levels.slice(0, 16).every((lv) => lv.pinions.every((p) => p[0] === 1 && p[1] === 1));
  expect(early, 'levels 1-16 use 1:1 pinions only');
  expect(stepped.length >= 8 && Math.min(...stepped) === 17, 'stepped pinions start at vault 17: ' + stepped.join(','));
  expect(stepped.includes(28), 'final vault uses stepped pinions');
  expect(levels[27].par > levels[0].par + 8, 'par rises clearly towards the end');
  expect(levels[27].rings.length === 5, 'final vault has five rings');
});

await test('back from vault list returns to the title', async () => {
  await page.click('[data-action="title"]');
  await page.waitForSelector('#overlay .logo');
  eq((await getState(page)).screen, 'title', 'screen');
});

/* ---------- Level 1 in detail: real clicks, solver moves, undo, restart, retry ---------- */
const L1 = { rings: [6, 6], pinions: [[1, 1]], start: [0, 0] };
const realLevels = await page.evaluate(() => window.__coglock.levels());
Object.assign(L1, realLevels[0]);

await test('Play opens Vault 1 with a fresh state', async () => {
  await page.click('[data-action="play"]');
  await page.waitForFunction(() => window.__coglock.state().screen === 'game');
  const s = await getState(page);
  eq(s.level, 0, 'level');
  eq(s.moves, 0, 'moves');
  eq(s.r, L1.start, 'state equals start');
  eq(s.overlay, null, 'no overlay');
  eq(s.par, L1.par, 'par shown');
  expect(s.hint.length > 10, 'hint text present');
  eq(await page.textContent('#stat-moves'), '0', 'HUD moves');
  eq(await page.textContent('#stat-par'), String(L1.par), 'HUD par');
  eq(await page.textContent('#stat-best'), '—', 'HUD best empty before first win');
});

await test('game controls do not overlap at 1280x720 (2 rings)', async () => {
  const errs = overlapErrors(await layoutReport(page));
  eq(errs, [], 'layout errors');
});

let sol1 = [];
await test('Vault 1 solves with the solver move list through real canvas clicks', async () => {
  sol1 = await getSolution(page, 0);
  eq(sol1.length, L1.opt, 'optimal move count');
  const ctrls = await getControls(page);
  eq(ctrls.length, 3, '2 arrows + 1 knob');
  let expected = L1.start.slice();
  let n = 0;
  for (const id of sol1) {
    await clickMove(page, id, ctrls, false);
    n += 1;
    expected = applyMove(expected, L1, id);
    const s = await getState(page);
    eq(s.r, expected, 'ring state after move ' + n + ' (' + id + ')');
    eq(s.moves, n, 'move counter after move ' + n);
    if (n < sol1.length) {
      const s2 = await getState(page);
      expect(!s2.done, 'not done before the last move');
    }
  }
  eq(expected, [0, 0], 'rings aligned');
});

await test('win state: result overlay, 3 stars, moves and best shown', async () => {
  await waitResult(page);
  const s = await getState(page);
  eq(s.done, true, 'done flag');
  eq(s.stars, 3, 'stars');
  eq(s.moves, L1.opt, 'moves');
  expect(await page.isVisible('.result-card'), 'result card visible');
  expect((await page.textContent('.result-title')).includes('Vault open'), 'result title');
  eq(await page.locator('.result-card .stars-big .star.on').count(), 3, 'three lit stars');
  const line = await page.textContent('.result-line');
  expect(line.includes('Moves ' + L1.opt) && line.includes('Par ' + L1.par) && line.includes('Best ' + L1.opt), 'result line: ' + line);
  await page.screenshot({ path: path.join(shotsDir, '03.png') });
});

await test('score saves to localStorage (best moves + stars)', async () => {
  const sv = await getSave(page);
  expect(sv && sv.best && sv.best['0'], 'save entry for level 0');
  eq(sv.best['0'], { moves: L1.opt, stars: 3 }, 'saved best');
});

await test('Retry resets the vault (moves 0, state = start, overlay closed)', async () => {
  await page.click('[data-action="retry"]');
  await page.waitForFunction(() => window.__coglock.state().overlay === null);
  const s = await getState(page);
  eq(s.level, 0, 'level');
  eq(s.moves, 0, 'moves');
  eq(s.r, L1.start, 'state');
  eq(s.done, false, 'done flag');
  eq(s.overlay, null, 'overlay');
  expect((await page.textContent('#stat-best')) === String(L1.opt), 'best stays visible');
});

await test('Undo button and Z key step back one move', async () => {
  const ctrls = await getControls(page);
  await clickMove(page, 'pinion0+', ctrls, false);
  await clickMove(page, 'outer+', ctrls, false);
  eq((await getState(page)).moves, 2, 'two moves played');
  await page.click('#btn-undo');
  let s = await getState(page);
  eq(s.moves, 1, 'moves after Undo button');
  eq(s.r, applyMove(L1.start, L1, 'pinion0+'), 'state after Undo button');
  await page.keyboard.press('z');
  s = await getState(page);
  eq(s.moves, 0, 'moves after Z');
  eq(s.r, L1.start, 'state after Z');
  // two more moves, then keyboard restart
  await page.mouse.click(pointFor(await getControls(page), 'outer+').x, pointFor(await getControls(page), 'outer+').y);
  await page.keyboard.press('ArrowRight');
  eq((await getState(page)).moves, 2, 'two moves before restart');
  await page.click('#btn-restart');
  s = await getState(page);
  eq(s.moves, 0, 'moves after Restart button');
  eq(s.r, L1.start, 'state after Restart button');
});

await test('a slower solve still wins with fewer stars and keeps the best score', async () => {
  const ctrls = await getControls(page);
  // two wasted moves in opposite directions, then the optimal line
  await clickMove(page, 'outer+', ctrls, false);
  await clickMove(page, 'outer-', ctrls, false);
  for (const id of sol1) await clickMove(page, id, ctrls, false);
  await waitResult(page);
  const s = await getState(page);
  eq(s.moves, L1.opt + 2, 'moves with two wasted turns');
  expect(s.stars <= 2, 'fewer stars for more moves, got ' + s.stars);
  eq(await page.locator('.result-card .stars-big .star.on').count(), s.stars, 'star row matches');
  const sv = await getSave(page);
  eq(sv.best['0'], { moves: L1.opt, stars: 3 }, 'best score kept');
  expect((await page.textContent('#stat-best')) === String(L1.opt), 'HUD best kept');
});

await test('reload restores progress: Continue button point to Vault 2', async () => {
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#overlay .logo');
  await page.waitForTimeout(150);
  const s = await getState(page);
  eq(s.screen, 'title', 'screen');
  eq(s.totalStars, 3, 'total stars after reload');
  const btn = await page.textContent('[data-action="play"]');
  expect(btn.includes('Continue') && btn.includes('Vault 2'), 'primary button: ' + btn);
  await page.click('[data-action="levels"]');
  const info = await page.evaluate(() => {
    const all = [...document.querySelectorAll('.level-grid .lv')];
    return {
      enabled: all.filter((b) => !b.disabled).map((b) => +b.dataset.level),
      stars0: all[0].querySelectorAll('.lv-stars .on').length,
      stars1: all[1].querySelectorAll('.lv-stars .on').length,
      total: document.querySelector('.stars-total').textContent
    };
  });
  eq(info.enabled, [0, 1], 'unlocked levels');
  eq(info.stars0, 3, 'stars on vault 1');
  eq(info.stars1, 0, 'stars on vault 2');
  expect(info.total.includes('3 / 84'), 'star total: ' + info.total);
  await page.click('[data-action="title"]');
  await page.click('[data-action="play"]');
  await page.waitForFunction(() => window.__coglock.state().screen === 'game');
});

/* ---------- Play the rest with optimal clicks ---------- */
let midShotTaken = false;
for (let i = 1; i < 28; i++) {
  const lv = levels[i];
  if (i === 12) {
    await test('Vault 13 starts with four rings and no overlap at 1280x720', async () => {
      const s = await getState(page);
      eq(s.level, 12, 'level index');
      const errs = overlapErrors(await layoutReport(page));
      eq(errs, [], 'layout errors');
    });
  }
  if (i === 19) {
    await test('Vault 20 (Odd Teeth) shows stepped pinions 1:2 and 2:1 with no overlap at 1280x720', async () => {
      const s = await getState(page);
      eq(s.level, 19, 'level index');
      const ctrls = await getControls(page);
      eq(ctrls.length, 4, '2 arrows + 2 knobs');
      const steppedPins = lv.pinions.filter((p) => p[0] !== 1 || p[1] !== 1).length;
      eq(steppedPins, 2, 'two stepped pinions on this vault');
      const errs = overlapErrors(await layoutReport(page));
      eq(errs, [], 'layout errors');
    });
  }
  await test('Vault ' + (i + 1) + ' (' + lv.name + ') starts fresh', async () => {
    const s = await getState(page);
    eq(s.level, i, 'level index');
    eq(s.screen, 'game', 'screen');
    eq(s.overlay, null, 'overlay');
    eq(s.moves, 0, 'moves');
    eq(s.r, lv.start, 'state');
    eq(s.par, lv.par, 'par');
  });
  await test('Vault ' + (i + 1) + ' (' + lv.name + ') opens in ' + lv.opt + ' optimal clicks, 3 stars', async () => {
    const sol = await getSolution(page, i);
    eq(sol.length, lv.opt, 'solution length');
    const ctrls = await getControls(page);
    eq(ctrls.length, 2 + lv.pinions.length, 'control count');
    if (i === 19 && !midShotTaken) {
      // make one move first so the rings sit off-centre in the screenshot
      await clickMove(page, sol[0], ctrls, false);
      await page.waitForTimeout(220);
      await page.screenshot({ path: path.join(shotsDir, '04.png') });
      midShotTaken = true;
      for (let k = 1; k < sol.length; k++) await clickMove(page, sol[k], ctrls, false);
    } else {
      for (const id of sol) await clickMove(page, id, ctrls, false);
    }
    await waitResult(page);
    const s = await getState(page);
    eq(s.done, true, 'done flag');
    eq(s.r, lv.rings.map(() => 0), 'all rings aligned');
    eq(s.moves, lv.opt, 'moves used');
    eq(s.stars, 3, 'stars');
    eq(s.best, { moves: lv.opt, stars: 3 }, 'best after win');
    const sv = await getSave(page);
    eq(sv.best[String(i)], { moves: lv.opt, stars: 3 }, 'localStorage best');
  });
  if (i < 27) {
    await test('Next vault advances to Vault ' + (i + 2), async () => {
      await page.click('[data-action="next"]');
      await page.waitForFunction((n) => { const s = window.__coglock.state(); return s.level === n && s.overlay === null; }, i + 1, { timeout: 5000 });
    });
  }
}

await test('final vault button says Finish and opens the finish screen', async () => {
  const label = (await page.textContent('.result-card [data-action="next"]')).trim();
  eq(label, 'Finish', 'last-level primary button');
  await page.click('[data-action="next"]');
  await page.waitForFunction(() => window.__coglock.state().overlay === 'finish');
  await page.waitForSelector('.finish-card');
  const txt = await page.textContent('.finish-card');
  expect(txt.includes('The vault is yours'), 'finish title');
  expect(txt.includes('84 / 84'), 'all stars: ' + txt.replace(/\s+/g, ' '));
  const s = await getState(page);
  eq(s.totalStars, 84, 'total stars');
  const tm = levels.reduce((a, lv) => a + lv.opt, 0);
  eq(s.totalMoves, tm, 'total best moves');
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(shotsDir, '05.png') });
});

await test('finish screen: Back to vaults shows every vault open with 3 stars', async () => {
  await page.click('.finish-card [data-action="levels"]');
  await page.waitForSelector('.level-grid .lv');
  const info = await page.evaluate(() => {
    const all = [...document.querySelectorAll('.level-grid .lv')];
    return {
      enabled: all.filter((b) => !b.disabled).length,
      full: all.filter((b) => b.querySelectorAll('.lv-stars .on').length === 3).length,
      total: document.querySelector('.stars-total').textContent
    };
  });
  eq(info.enabled, 28, 'all vaults open');
  eq(info.full, 28, 'all vaults at three stars');
  expect(info.total.includes('84 / 84'), 'star total: ' + info.total);
  const errs = overlapErrors(await layoutReport(page));
  eq(errs, [], 'layout errors after completion');
});

await test('reload after finishing: title offers Replay Vault 1 and shows the full tally', async () => {
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#overlay .logo');
  const btn = await page.textContent('[data-action="play"]');
  expect(btn.includes('Replay Vault 1'), 'primary button: ' + btn);
  const card = await page.textContent('.title-card');
  expect(card.includes('All 28 vaults open'), 'tally line present');
  expect(card.includes('84 / 84'), 'stars in tally');
  eq((await getState(page)).totalStars, 84, 'saved total stars');
});

await test('mute toggle persists in localStorage and survives reload', async () => {
  eq(await page.getAttribute('#btn-sound', 'aria-pressed'), 'false', 'initially unmuted');
  await page.click('#btn-sound');
  eq(await page.getAttribute('#btn-sound', 'aria-pressed'), 'true', 'muted after click');
  eq((await getState(page)).muted, true, 'state muted');
  eq((await getSave(page)).muted, true, 'saved muted');
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#overlay .logo');
  eq(await page.getAttribute('#btn-sound', 'aria-pressed'), 'true', 'still muted after reload');
  await page.click('#btn-sound');
  eq(await page.getAttribute('#btn-sound', 'aria-pressed'), 'false', 'unmuted again');
  eq((await getSave(page)).muted, false, 'saved unmuted');
  await page.keyboard.press('m');
  eq((await getState(page)).muted, true, 'M key mutes');
  await page.keyboard.press('m');
  eq((await getState(page)).muted, false, 'M key unmutes');
});

await test('WebAudio sounds play without errors and respect mute', async () => {
  const res = await page.evaluate(async () => {
    const A = window.CoglockAudio;
    A.unlock();
    A.tick(1); A.pinion(-1); A.click(); A.undo(); A.star(0, 0); A.star(2, 0); A.deny(); A.open();
    A.setMuted(true);
    const muted = A.isMuted();
    A.tick(1);
    A.setMuted(false);
    await new Promise((r) => setTimeout(r, 250));
    return { muted, unmuted: !A.isMuted(), hasAC: !!(window.AudioContext || window.webkitAudioContext) };
  });
  eq(res.hasAC, true, 'AudioContext available');
  eq(res.muted, true, 'mute flag');
  eq(res.unmuted, true, 'unmute flag');
  eq(errors, [], 'console errors after sounds');
});

await test('keyboard play: 0-4 select cogs, arrows turn, Z undoes, R restarts', async () => {
  await page.click('[data-action="play"]');
  await page.waitForFunction(() => window.__coglock.state().screen === 'game' && window.__coglock.state().overlay === null);
  const lv = levels[0];
  await page.keyboard.press('ArrowRight');
  let s = await getState(page);
  eq(s.r, applyMove(lv.start, lv, 'outer+'), 'ArrowRight turns the outer ring');
  await page.keyboard.press('1');
  eq((await getState(page)).selected, 'pinion0', 'key 1 selects pinion 1');
  await page.keyboard.press('ArrowLeft');
  s = await getState(page);
  eq(s.r, applyMove(applyMove(lv.start, lv, 'outer+'), lv, 'pinion0-'), 'ArrowLeft turns the selected pinion');
  eq(s.moves, 2, 'moves');
  await page.keyboard.press('0');
  eq((await getState(page)).selected, 'outer', 'key 0 selects the outer ring');
  await page.keyboard.press('a');
  eq((await getState(page)).moves, 3, 'A turns left');
  await page.keyboard.press('d');
  eq((await getState(page)).moves, 4, 'D turns right');
  await page.keyboard.press('z');
  eq((await getState(page)).moves, 3, 'Z undoes');
  await page.keyboard.press('r');
  s = await getState(page);
  eq(s.moves, 0, 'R restarts');
  eq(s.r, lv.start, 'state after R');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__coglock.state().overlay === 'levels');
  await page.click('[data-action="title"]');
  await page.waitForSelector('#overlay .logo');
});

await test('dragging the outer ring turns it', async () => {
  await page.click('[data-action="play"]');
  await page.waitForFunction(() => window.__coglock.state().screen === 'game' && window.__coglock.state().overlay === null);
  const s0 = await getState(page);
  const lv = levels[0];
  const c = (await layoutReport(page)).canvasRect;
  const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
  const rad = c.w * 0.43; // on the outer ring band, near the top
  const a0 = -0.5, a1 = 0.35; // sweep clockwise across the top
  await page.mouse.move(cx + Math.sin(a0) * rad, cy - Math.cos(a0) * rad);
  await page.mouse.down();
  for (let k = 1; k <= 8; k++) {
    const a = a0 + (a1 - a0) * (k / 8);
    await page.mouse.move(cx + Math.sin(a) * rad, cy - Math.cos(a) * rad);
  }
  await page.mouse.up();
  const s1 = await getState(page);
  expect(s1.moves > s0.moves, 'drag produced moves: ' + s1.moves);
  expect(s1.moves <= 3, 'drag is step-limited: ' + s1.moves);
  eq(s1.r[0], mod(lv.start[0] + s1.moves, lv.rings[0]), 'outer ring advanced clockwise by the move count');
  eq(s1.r.slice(1), lv.start.slice(1), 'other rings untouched');
  await page.click('#btn-restart');
});

await test('loading index.html directly from disk (file://) works', async () => {
  const p2 = await ctx.newPage();
  const errs2 = [];
  p2.on('console', (m) => { if (m.type() === 'error') errs2.push('console: ' + m.text()); });
  p2.on('pageerror', (e) => errs2.push('pageerror: ' + e.message));
  await p2.goto('file://' + path.join(root, 'index.html'), { waitUntil: 'load' });
  await p2.waitForSelector('#overlay .logo');
  await p2.click('[data-action="play"]');
  await p2.waitForFunction(() => window.__coglock.state().screen === 'game');
  const s = await getState(p2);
  eq(s.level, 0, 'first level after Play on file://');
  eq(errs2, [], 'console errors on file://');
  await p2.close();
});

await test('no console errors during the whole desktop run', async () => {
  eq(errors, [], 'console errors');
});

/* ---------- Mobile: 390 x 844, touch ---------- */
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const mp = await mctx.newPage();
const merrors = [];
mp.on('console', (m) => { if (m.type() === 'error') merrors.push('console: ' + m.text()); });
mp.on('pageerror', (e) => merrors.push('pageerror: ' + e.message));
await mp.goto(base, { waitUntil: 'load' });
await mp.waitForSelector('#overlay .logo');
await mp.waitForTimeout(200);
await mp.screenshot({ path: path.join(localShots, 'mobile-title.png') });

await test('mobile 390px: title controls do not overlap', async () => {
  const errs = overlapErrors(await layoutReport(mp));
  eq(errs, [], 'layout errors');
});

await test('mobile 390px: vault list controls do not overlap', async () => {
  await mp.tap('[data-action="levels"]');
  await mp.waitForSelector('.level-grid .lv');
  const errs = overlapErrors(await layoutReport(mp));
  eq(errs, [], 'layout errors');
  await mp.screenshot({ path: path.join(localShots, 'mobile-vaults.png') });
  await mp.tap('[data-action="title"]');
  await mp.waitForSelector('#overlay .logo');
});

await test('mobile 390px: game controls do not overlap (2 rings)', async () => {
  await mp.tap('[data-action="play"]');
  await mp.waitForFunction(() => window.__coglock.state().screen === 'game');
  await mp.waitForTimeout(150);
  const errs = overlapErrors(await layoutReport(mp));
  eq(errs, [], 'layout errors');
  const rep = await layoutReport(mp);
  expect(rep.controls.every((c) => c.r >= 15), 'touch targets have radius >= 15px: ' + rep.controls.map((c) => c.r.toFixed(1)).join(','));
});

await test('mobile 390px: Vault 1 solves with real taps', async () => {
  const sol = await getSolution(mp, 0);
  const ctrls = await getControls(mp);
  await mp.screenshot({ path: path.join(localShots, 'mobile-game.png') });
  for (const id of sol) await clickMove(mp, id, ctrls, true);
  await waitResult(mp);
  const s = await getState(mp);
  eq(s.done, true, 'done');
  eq(s.moves, sol.length, 'moves');
  eq(s.stars, 3, 'stars');
  expect((await mp.textContent('.result-title')).includes('Vault open'), 'result title');
  await mp.screenshot({ path: path.join(localShots, 'mobile-result.png') });
});

await test('mobile 390px: five-ring vault has no overlapping controls', async () => {
  await mp.evaluate(() => {
    const best = {};
    for (let i = 0; i < 27; i++) best[String(i)] = { moves: 12, stars: 3 };
    localStorage.setItem('coglock.save.v1', JSON.stringify({ v: 1, best, muted: false }));
  });
  await mp.reload({ waitUntil: 'load' });
  await mp.waitForSelector('#overlay .logo');
  await mp.evaluate(() => document.querySelector('[data-action="levels"]').click());
  await mp.waitForSelector('.level-grid .lv');
  await mp.evaluate(() => document.querySelector('.level-grid .lv[data-level="27"]').click());
  await mp.waitForFunction(() => window.__coglock.state().screen === 'game' && window.__coglock.state().level === 27);
  await mp.waitForTimeout(200);
  const rep = await layoutReport(mp);
  eq(rep.controls.length, 6, '2 arrows + 4 knobs');
  const errs = overlapErrors(rep);
  eq(errs, [], 'layout errors');
  await mp.screenshot({ path: path.join(localShots, 'mobile-five.png') });
});

await test('mobile 390px: four-ring and two-ring (stepped) vaults have no overlapping controls', async () => {
  for (const idx of [21, 16]) {
    await mp.evaluate(() => { window.__coglock.state(); document.getElementById('btn-back').click(); });
    await mp.waitForFunction(() => window.__coglock.state().overlay === 'levels');
    await mp.evaluate((i) => document.querySelector('.level-grid .lv[data-level="' + i + '"]').click(), idx);
    await mp.waitForFunction((i) => window.__coglock.state().screen === 'game' && window.__coglock.state().level === i && window.__coglock.state().overlay === null, idx);
    await mp.waitForTimeout(120);
    const errs = overlapErrors(await layoutReport(mp));
    eq(errs, [], 'layout errors for level index ' + idx);
  }
});

await test('mobile: no console errors', async () => {
  eq(merrors, [], 'console errors');
});

/* ---------- Static checks ---------- */
await test('palette: no yellow, gold or amber colours in any game file', async () => {
  const files = ['index.html', 'style.css', 'js/game.js', 'js/audio.js', 'js/solver.js', 'js/levels.js'];
  if (fs.existsSync(path.join(root, 'cover.html'))) files.push('cover.html');
  const bad = [];
  let scanned = 0;
  const warm = (r, g, b) => r > 140 && g > 95 && b < 110 && (r - b) > 60 && (g - b) > 20 && r >= g;
  for (const f of files) {
    const txt = fs.readFileSync(path.join(root, f), 'utf8');
    const hexes = txt.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || [];
    for (const h of hexes) {
      let r, g, b;
      if (h.length === 7) { r = parseInt(h.slice(1, 3), 16); g = parseInt(h.slice(3, 5), 16); b = parseInt(h.slice(5, 7), 16); }
      else { r = parseInt(h[1] + h[1], 16); g = parseInt(h[2] + h[2], 16); b = parseInt(h[3] + h[3], 16); }
      scanned += 1;
      if (warm(r, g, b)) bad.push(f + ' ' + h);
    }
    const rgbs = txt.match(/rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+/g) || [];
    for (const m of rgbs) {
      const p = m.match(/\d+/g).map(Number);
      scanned += 1;
      if (warm(p[0], p[1], p[2])) bad.push(f + ' ' + m + ')');
    }
  }
  expect(scanned > 40, 'scanned colours: ' + scanned);
  eq(bad, [], 'warm (yellow/gold/amber) colours');
});

await test('no external libraries, CDNs, images or fonts in the game', async () => {
  const files = ['index.html', 'style.css', 'js/game.js', 'js/audio.js', 'js/solver.js', 'js/levels.js'];
  const bad = [];
  for (const f of files) {
    const txt = fs.readFileSync(path.join(root, f), 'utf8');
    if (/<script[^>]+src\s*=\s*["']https?:/i.test(txt)) bad.push(f + ' remote script');
    if (/<link[^>]+href\s*=\s*["']https?:/i.test(txt)) bad.push(f + ' remote link');
    if (/@import|url\(\s*["']?https?:/i.test(txt)) bad.push(f + ' remote css');
    if (/<img\b/i.test(txt)) bad.push(f + ' img tag');
    if (/@font-face/i.test(txt)) bad.push(f + ' font-face');
    if (/https?:\/\//i.test(txt.replace(/xmlns=['"]http:\/\/www\.w3\.org\/2000\/svg['"]/g, '').replace(/<svg[^>]*xmlns[^>]*>/g, ''))) bad.push(f + ' url');
  }
  eq(bad, [], 'external references');
});

await test('cover.png is 630x500 and screenshots 01-05 are 1280x720 PNGs', async () => {
  const cover = path.join(root, 'cover.png');
  expect(fs.existsSync(cover), 'cover.png exists');
  const cs = readPngSize(cover);
  eq([cs.w, cs.h], [630, 500], 'cover size');
  for (const n of ['01', '02', '03', '04', '05']) {
    const f = path.join(shotsDir, n + '.png');
    expect(fs.existsSync(f), 'screenshots/' + n + '.png exists');
    const s = readPngSize(f);
    eq([s.w, s.h], [1280, 720], 'size of screenshots/' + n + '.png');
  }
});

await browser.close();
server.close();

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok);
console.log('\n==== Coglock test summary ====');
console.log('passed: ' + passed + ' / ' + results.length + ', failed: ' + failed.length);
if (failed.length) {
  console.log('\nFailures:');
  for (const f of failed) console.log('- ' + f.name + '\n  ' + f.err.split('\n').slice(0, 3).join('\n  '));
}
fs.writeFileSync(path.join(here, 'last-run.json'), JSON.stringify({ when: new Date().toISOString(), passed, total: results.length, failed: failed.map((f) => ({ name: f.name, err: f.err })) }, null, 2));
process.exit(failed.length ? 1 : 0);
