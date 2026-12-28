/* Coglock — a clockwork vault puzzle.
 * Game logic, canvas rendering, input and save handling. No dependencies
 * beyond solver.js, levels.js and audio.js (all plain scripts in this folder).
 */
(function () {
  'use strict';

  var Solver = window.CoglockSolver;
  var Audio = window.CoglockAudio;
  var LEVELS = window.COGLOCK_LEVELS;
  var STORE_KEY = 'coglock.save.v1';
  var TAU = Math.PI * 2;
  var N = LEVELS.length;
  var TOTAL_STARS = N * 3;
  var FONT = '"Trebuchet MS", "Segoe UI", system-ui, sans-serif';

  /* ---------- DOM ---------- */
  function $(id) { return document.getElementById(id); }
  var canvas = $('stage');
  var ctx = canvas.getContext('2d');
  var stageWrap = $('stage-wrap');
  var elBack = $('btn-back');
  var elSound = $('btn-sound');
  var elWordmark = $('wordmark');
  var elLevelName = $('level-name');
  var elStatbar = $('statbar');
  var elMoves = $('stat-moves');
  var elPar = $('stat-par');
  var elBest = $('stat-best');
  var elUndo = $('btn-undo');
  var elRestart = $('btn-restart');
  var elHint = $('hint');
  var elOverlay = $('overlay');
  var elOverlayInner = $('overlay-inner');

  /* ---------- Save ---------- */
  function loadSave() {
    var s = { v: 1, best: {}, muted: false };
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      if (raw) {
        var d = JSON.parse(raw);
        if (d && typeof d === 'object') {
          if (d.best && typeof d.best === 'object') s.best = d.best;
          s.muted = !!d.muted;
        }
      }
    } catch (e) { /* storage unavailable: play without saving */ }
    return s;
  }
  function persist() {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(save)); } catch (e) { /* ignore */ }
  }
  function bestOf(i) {
    var b = save.best[String(i)];
    if (b && typeof b.moves === 'number' && b.moves > 0) {
      return { moves: b.moves, stars: Math.max(1, Math.min(3, b.stars | 0)) };
    }
    return null;
  }
  function totalStars() {
    var t = 0;
    for (var i = 0; i < N; i++) { var b = bestOf(i); if (b) t += b.stars; }
    return t;
  }
  function totalMoves() {
    var t = 0;
    for (var i = 0; i < N; i++) { var b = bestOf(i); if (b) t += b.moves; }
    return t;
  }
  function unlocked(i) { return i === 0 || bestOf(i - 1) !== null; }
  function nextUnsolved() {
    for (var i = 0; i < N; i++) if (!bestOf(i)) return i;
    return -1;
  }

  var save = loadSave();

  /* ---------- View state ---------- */
  var view = { W: 0, H: 0, dpr: 1, screen: 'title', overlay: null };
  var geom = null;
  var play = null;
  var drag = null;
  var tables = {};

  function tableFor(idx) {
    if (!tables[idx]) tables[idx] = Solver.build(LEVELS[idx]);
    return tables[idx];
  }

  /* ---------- Layout ---------- */
  function ringCount() {
    if (view.screen === 'game' && play) return play.level.rings.length;
    return 3; // decorative vault on the title and level screens
  }

  function resize() {
    var wrapW = stageWrap.clientWidth;
    var wrapH = stageWrap.clientHeight;
    var raw = Math.min(wrapW, wrapH, 680);
    var size = Math.max(140, Math.floor(raw));
    var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    view.W = size;
    view.H = size;
    view.dpr = dpr;
    computeGeom();
  }

  function computeGeom() {
    var n = ringCount();
    var M = Math.min(view.W, view.H);
    var cx = view.W / 2;
    var cy = view.H / 2;
    var margin = Math.max(12, M * 0.03);
    var frameR = M / 2 - margin;
    var R = frameR / 1.05;
    var hubR = Math.max(16, R * 0.16);
    var ringT = (R - hubR) / n;
    var knobR = Math.max(12, Math.min(ringT * 0.52, R * 0.092));
    var arrowR = Math.max(15, Math.min(ringT * 0.55, R * 0.105));
    var arrowDist = R - ringT * 0.5;
    var knobHit = Math.min(knobR * 1.55, 26);
    var arrowHit = Math.min(arrowR * 1.25, 26);
    var knobs = [];
    var m = Math.max(0, n - 1);
    for (var i = 0; i < m; i++) {
      var angDeg = 180 + (i - (m - 1) / 2) * 42;
      var rad = R - (i + 1) * ringT;
      var a = angDeg * Math.PI / 180;
      knobs.push({
        x: cx + Math.sin(a) * rad,
        y: cy - Math.cos(a) * rad,
        angDeg: angDeg,
        hit: knobHit
      });
    }
    geom = {
      n: n, cx: cx, cy: cy, R: R, hubR: hubR, ringT: ringT,
      frameR: frameR, knobR: knobR, arrowR: arrowR, arrowDist: arrowDist,
      knobHit: knobHit, arrowHit: arrowHit, knobs: knobs
    };
  }

  /* ---------- Play state ---------- */
  function makePlay(index) {
    var lv = LEVELS[index];
    var spins = [];
    for (var i = 0; i < lv.pinions.length; i++) spins.push({ spin: 0, target: 0 });
    return {
      index: index,
      level: lv,
      r: lv.start.slice(),
      moves: 0,
      history: [],
      disp: lv.start.slice(),
      spins: spins,
      done: false,
      doneAt: 0,
      openT: 0,
      stars: 0,
      newBest: false,
      selected: 'outer',
      hover: null,
      timer: 0
    };
  }

  function controlId(selected, dir) {
    var suffix = dir > 0 ? '+' : '-';
    if (selected === 'outer') return 'outer' + suffix;
    return selected + suffix;
  }

  function parseControl(id) {
    if (id === 'outer+') return { p: -1, dir: 1 };
    if (id === 'outer-') return { p: -1, dir: -1 };
    var m = /^pinion(\d+)([+-])$/.exec(id || '');
    if (!m) return null;
    var pi = parseInt(m[1], 10);
    if (!play || pi < 0 || pi >= play.level.pinions.length) return null;
    return { p: pi, dir: m[2] === '+' ? 1 : -1 };
  }

  /* ---------- Moves ---------- */
  function applyControl(id) {
    if (view.screen !== 'game' || view.overlay || !play || play.done) return false;
    var mv = parseControl(id);
    if (!mv) return false;
    play.history.push({ r: play.r.slice(), moves: play.moves });
    play.r = Solver.applyMove(play.r, play.level, mv);
    play.moves += 1;
    if (mv.p < 0) {
      play.selected = 'outer';
      Audio.tick(mv.dir);
    } else {
      play.selected = 'pinion' + mv.p;
      play.spins[mv.p].target += mv.dir * (Math.PI / 2.4);
      Audio.pinion(mv.dir);
    }
    updateStats();
    if (Solver.isSolved(play.r)) onSolved();
    return true;
  }

  function onSolved() {
    play.done = true;
    play.doneAt = performance.now();
    play.openT = 0;
    var stars = Solver.starsFor(play.moves, play.level.par);
    play.stars = stars;
    var prev = bestOf(play.index);
    if (!prev || play.moves < prev.moves) {
      save.best[String(play.index)] = { moves: play.moves, stars: stars };
      persist();
      play.newBest = true;
    } else {
      play.newBest = false;
    }
    Audio.open();
    for (var k = 0; k < stars; k++) Audio.star(k, 0.75 + k * 0.13);
    updateStats();
    clearTimeout(play.timer);
    play.timer = setTimeout(function () {
      if (play && play.done && view.screen === 'game' && !view.overlay) {
        view.overlay = 'result';
        elOverlay.hidden = false;
        elOverlay.scrollTop = 0;
        renderOverlay();
      }
    }, 720);
  }

  function undo() {
    if (view.screen !== 'game' || view.overlay || !play || play.done || !play.history.length) return;
    var prev = play.history.pop();
    play.r = prev.r;
    play.moves = prev.moves;
    Audio.undo();
    updateStats();
  }

  function restart() {
    if (view.screen !== 'game' || !play) return;
    clearTimeout(play.timer);
    Audio.click();
    startLevel(play.index);
  }

  /* ---------- Screens ---------- */
  function setView(screen, overlay) {
    view.screen = screen;
    view.overlay = overlay || null;
    elOverlay.hidden = !view.overlay;
    var inGame = screen === 'game';
    elStatbar.hidden = !inGame;
    elHint.hidden = !inGame;
    elBack.classList.toggle('invisible', !inGame);
    elBack.disabled = !inGame;
    elWordmark.hidden = inGame;
    elLevelName.hidden = !inGame;
    resize();
    updateHeader();
    renderOverlay();
    if (view.overlay) elOverlay.scrollTop = 0;
  }

  function showTitle() {
    if (play) clearTimeout(play.timer);
    play = null;
    drag = null;
    setView('title', 'title');
  }

  function showLevels() {
    if (play) clearTimeout(play.timer);
    if (play && play.done) play = null;
    drag = null;
    setView('levels', 'levels');
  }

  function showFinish() {
    view.overlay = 'finish';
    elOverlay.hidden = false;
    elOverlay.scrollTop = 0;
    renderOverlay();
  }

  function startLevel(index) {
    if (index < 0 || index >= N) return;
    if (!unlocked(index)) { Audio.deny(); return; }
    if (play) clearTimeout(play.timer);
    play = makePlay(index);
    drag = null;
    setView('game', null);
    updateStats();
    updateHint();
  }

  /* ---------- HUD ---------- */
  function updateHeader() {
    if (view.screen === 'game' && play) {
      elLevelName.innerHTML = '<b>Vault ' + (play.index + 1) + ' / ' + N + '</b> · ' + escapeHtml(play.level.name);
    }
  }

  function updateStats() {
    if (!play) { elStatbar.hidden = true; return; }
    elStatbar.hidden = view.screen !== 'game';
    elMoves.textContent = String(play.moves);
    elPar.textContent = String(play.level.par);
    var b = bestOf(play.index);
    elBest.textContent = b ? String(b.moves) : '—';
    elUndo.disabled = play.done || play.history.length === 0;
    elRestart.disabled = play.done && view.screen !== 'game';
  }

  function hintFor(index) {
    var lv = LEVELS[index];
    var stepped = false, steppedBefore = false;
    for (var j = 0; j < lv.pinions.length; j++) {
      if (lv.pinions[j][0] !== 1 || lv.pinions[j][1] !== 1) stepped = true;
    }
    for (var i = 0; i < index; i++) {
      var p = LEVELS[i].pinions;
      for (var k = 0; k < p.length; k++) if (p[k][0] !== 1 || p[k][1] !== 1) steppedBefore = true;
    }
    if (index === 0) return 'Drag the outer ring, or tap its ‹ › buttons, until its lamp sits under the top pointer. Match par for three stars.';
    if (index === 1) return 'Tap the left or right half of a pinion knob to turn it. A pinion turns two rings at once, in opposite directions.';
    if (stepped && !steppedBefore) return 'A stepped pinion marked 1:2 or 2:1 turns one of its rings two steps per tap.';
    if (index === 4) return 'Three rings, two pinions. Look for a knob that lines up two lamps at once.';
    if (index === 25) return 'Five rings and four pinions. Undo (Z) costs nothing.';
    if (index === N - 1) return 'The Great Vault. Take your time: Z undoes any move and R starts the vault again.';
    if (stepped) return 'Stepped pinions move two steps on one side. Tap a knob half, drag the outer ring, or use keys 0–4 and ← →.';
    return 'Tap a pinion knob, drag the outer ring, or use keys 0–4 to pick a cog and ← → to turn it. Z undoes, R restarts.';
  }

  function updateHint() {
    if (!play) { elHint.textContent = ''; return; }
    elHint.textContent = hintFor(play.index);
  }

  /* ---------- Overlay markup ---------- */
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function starsRow(n, big) {
    var html = '';
    for (var k = 0; k < 3; k++) html += '<span class="star' + (k < n ? ' on' : '') + '">★</span>';
    return html;
  }

  function overlayTitle() {
    var next = nextUnsolved();
    var primary;
    if (next >= 0) {
      primary = '<button class="btn primary" type="button" data-action="play" data-level="' + next + '">' +
        (next === 0 ? 'Play' : 'Continue · Vault ' + (next + 1)) + '</button>';
    } else {
      primary = '<button class="btn primary" type="button" data-action="play" data-level="0">Replay Vault 1</button>';
    }
    var extra = next < 0 ? '<p class="small">All ' + N + ' vaults open · ' + totalStars() + ' / ' + TOTAL_STARS + ' stars · ' + totalMoves() + ' best moves in total.</p>' : '';
    return '<div class="card title-card">' +
      '<p class="eyebrow">Gear-lock puzzle · ' + N + ' vaults</p>' +
      '<h1 class="logo">Coglock</h1>' +
      '<p class="tagline">Turn the rings. Mesh the pinions. Open the vault.</p>' +
      '<div class="actions">' + primary +
      '<button class="btn" type="button" data-action="levels">Vaults</button></div>' +
      extra +
      '<p class="small">Drag the outer ring or tap a pinion knob. Best moves, stars and the sound setting save in this browser.</p>' +
      '</div>';
  }

  function overlayLevels() {
    var next = nextUnsolved();
    var cells = LEVELS.map(function (lv, i) {
      var b = bestOf(i);
      var open = unlocked(i);
      var st = b ? b.stars : 0;
      var stars = '';
      for (var k = 0; k < 3; k++) stars += '<span class="' + (k < st ? 'on' : '') + '">★</span>';
      var label = 'Vault ' + (i + 1) + ', ' + lv.name + (open ? (b ? ', best ' + b.moves + ' moves, ' + st + ' of 3 stars' : ', open') : ', locked');
      return '<button class="lv' + (i === next ? ' is-next' : '') + '" type="button" data-action="pick" data-level="' + i + '"' +
        (open ? '' : ' disabled') + ' aria-label="' + escapeHtml(label) + '">' +
        '<span class="lv-n">' + pad2(i + 1) + '</span>' +
        '<span class="lv-name">' + escapeHtml(lv.name) + '</span>' +
        '<span class="lv-stars" aria-hidden="true">' + stars + '</span></button>';
    }).join('');
    return '<div class="card levels-card">' +
      '<div class="card-head"><h2>Vaults</h2><span class="stars-total">★ ' + totalStars() + ' / ' + TOTAL_STARS + '</span></div>' +
      '<div class="level-grid">' + cells + '</div>' +
      '<div class="actions"><button class="btn" type="button" data-action="title">Back</button></div>' +
      '</div>';
  }

  function overlayResult() {
    var lv = play.level;
    var stars = play.stars;
    var b = bestOf(play.index);
    var note;
    if (stars === 3) note = 'Three stars. You matched par.';
    else if (stars === 2) note = 'Two stars. Par is ' + lv.par + ' moves for three.';
    else note = 'One star. Par is ' + lv.par + ' moves. Undo costs nothing, so try again.';
    if (play.newBest) note += ' New best!';
    var last = play.index === N - 1;
    return '<div class="card result-card">' +
      '<p class="eyebrow">Vault ' + (play.index + 1) + ' / ' + N + ' · ' + escapeHtml(lv.name) + '</p>' +
      '<h2 class="result-title">Vault open!</h2>' +
      '<div class="stars-big" role="img" aria-label="' + stars + ' of 3 stars">' + starsRow(stars, true) + '</div>' +
      '<p class="result-line">Moves <b>' + play.moves + '</b> · Par <b>' + lv.par + '</b> · Best <b>' + (b ? b.moves : play.moves) + '</b></p>' +
      '<p class="result-note">' + note + '</p>' +
      '<div class="actions">' +
      '<button class="btn" type="button" data-action="retry">Retry</button>' +
      '<button class="btn primary" type="button" data-action="next">' + (last ? 'Finish' : 'Next vault') + '</button>' +
      '</div></div>';
  }

  function overlayFinish() {
    var ts = totalStars();
    var perfect = ts === TOTAL_STARS;
    return '<div class="card finish-card">' +
      '<p class="eyebrow">All ' + N + ' vaults open</p>' +
      '<h2 class="result-title">The vault is yours</h2>' +
      '<div class="big-stars" aria-hidden="true">★</div>' +
      '<p class="result-line">Stars <b>' + ts + ' / ' + TOTAL_STARS + '</b> · Best moves in total <b>' + totalMoves() + '</b></p>' +
      '<p class="result-note">' + (perfect ? 'A perfect run. Every vault opened at par.' : 'Open any vault again from the list to shave off more moves.') + '</p>' +
      '<div class="actions">' +
      '<button class="btn primary" type="button" data-action="levels">Back to vaults</button>' +
      '<button class="btn" type="button" data-action="title">Title</button>' +
      '</div></div>';
  }

  function renderOverlay() {
    if (!view.overlay) { elOverlayInner.innerHTML = ''; return; }
    var html = '';
    if (view.overlay === 'title') html = overlayTitle();
    else if (view.overlay === 'levels') html = overlayLevels();
    else if (view.overlay === 'result' && play) html = overlayResult();
    else if (view.overlay === 'finish') html = overlayFinish();
    elOverlayInner.innerHTML = html;
  }

  elOverlayInner.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!btn || btn.disabled) return;
    Audio.unlock();
    var act = btn.getAttribute('data-action');
    var lvl = parseInt(btn.getAttribute('data-level'), 10);
    if (act === 'play' || act === 'pick') {
      Audio.click();
      startLevel(isNaN(lvl) ? 0 : lvl);
    } else if (act === 'levels') {
      Audio.click();
      showLevels();
    } else if (act === 'title') {
      Audio.click();
      showTitle();
    } else if (act === 'retry') {
      if (play) startLevel(play.index);
    } else if (act === 'next') {
      if (!play) return;
      if (play.index === N - 1) { Audio.click(); showFinish(); }
      else { Audio.click(); startLevel(play.index + 1); }
    }
  });

  /* ---------- Sound toggle ---------- */
  function applySoundButton() {
    elSound.setAttribute('aria-pressed', save.muted ? 'true' : 'false');
    elSound.setAttribute('aria-label', save.muted ? 'Unmute sound' : 'Mute sound');
  }
  function setMuted(m) {
    save.muted = !!m;
    persist();
    Audio.setMuted(save.muted);
    applySoundButton();
    if (!save.muted) Audio.click();
  }
  function toggleMute() {
    Audio.unlock();
    setMuted(!save.muted);
  }

  elSound.addEventListener('click', toggleMute);
  elBack.addEventListener('click', function () { Audio.unlock(); Audio.click(); showLevels(); });
  elUndo.addEventListener('click', function () { Audio.unlock(); undo(); });
  elRestart.addEventListener('click', function () { Audio.unlock(); restart(); });

  /* ---------- Canvas input ---------- */
  function dist2(ax, ay, bx, by) {
    var dx = ax - bx, dy = ay - by;
    return dx * dx + dy * dy;
  }
  function canvasPos(e) {
    var rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function hitTest(x, y) {
    if (!geom || view.screen !== 'game' || !play) return null;
    var ah = geom.arrowHit;
    var lx = geom.cx - geom.arrowDist, rx = geom.cx + geom.arrowDist;
    if (dist2(x, y, lx, geom.cy) <= ah * ah) return { id: 'outer-', kind: 'arrow' };
    if (dist2(x, y, rx, geom.cy) <= ah * ah) return { id: 'outer+', kind: 'arrow' };
    for (var i = 0; i < geom.knobs.length; i++) {
      var k = geom.knobs[i];
      if (dist2(x, y, k.x, k.y) <= k.hit * k.hit) {
        var dir = x < k.x ? -1 : 1;
        return { id: 'pinion' + i + (dir > 0 ? '+' : '-'), kind: 'knob', pinion: i, dir: dir };
      }
    }
    var dx = x - geom.cx, dy = y - geom.cy;
    var rr = Math.sqrt(dx * dx + dy * dy);
    if (rr <= geom.R + 2 && rr >= geom.R - geom.ringT * 1.12) return { id: null, kind: 'ring' };
    return null;
  }

  function hoverFromHit(h) {
    if (!h) return null;
    if (h.kind === 'knob') return 'pinion' + h.pinion + (h.dir > 0 ? '+' : '-');
    if (h.kind === 'arrow') return h.id;
    return 'ring';
  }

  canvas.addEventListener('pointerdown', function (e) {
    Audio.unlock();
    if (view.screen !== 'game' || view.overlay || !play || play.done) return;
    var p = canvasPos(e);
    var hit = hitTest(p.x, p.y);
    if (!hit) return;
    if (e.preventDefault) e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (hit.kind === 'ring') {
      var ang = Math.atan2(p.x - geom.cx, -(p.y - geom.cy));
      drag = { id: e.pointerId, last: ang, acc: 0 };
    } else {
      applyControl(hit.id);
    }
  });

  canvas.addEventListener('pointermove', function (e) {
    var p = canvasPos(e);
    if (drag && e.pointerId === drag.id && play && !play.done && view.screen === 'game' && !view.overlay) {
      var ang = Math.atan2(p.x - geom.cx, -(p.y - geom.cy));
      var d = ang - drag.last;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      drag.last = ang;
      drag.acc += d;
      var thr = (TAU / play.level.rings[0]) * 0.72;
      var guard = 12;
      while (Math.abs(drag.acc) >= thr && guard-- > 0) {
        var dir = drag.acc > 0 ? 1 : -1;
        drag.acc -= dir * thr;
        applyControl(dir > 0 ? 'outer+' : 'outer-');
      }
      return;
    }
    if (e.pointerType === 'mouse') {
      var h = (view.screen === 'game' && play && !play.done && !view.overlay) ? hitTest(p.x, p.y) : null;
      if (play) play.hover = hoverFromHit(h);
      canvas.style.cursor = h && h.kind !== 'ring' ? 'pointer' : 'default';
    }
  });

  function endDrag(e) {
    if (drag && e.pointerId === drag.id) drag = null;
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', function () { if (play) play.hover = null; });

  /* ---------- Keyboard ---------- */
  window.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var key = e.key;
    if (key === 'm' || key === 'M') { toggleMute(); return; }
    if (view.screen !== 'game' || view.overlay || !play) return;
    if (key === 'Escape') { e.preventDefault(); showLevels(); return; }
    if (play.done) return;
    if (key === '0') { play.selected = 'outer'; Audio.click(); return; }
    if (key.length === 1 && key >= '1' && key <= '9') {
      var pi = parseInt(key, 10) - 1;
      if (pi < play.level.pinions.length) { play.selected = 'pinion' + pi; Audio.click(); }
      return;
    }
    var id = null;
    if (key === 'ArrowLeft' || key === 'a' || key === 'A') id = controlId(play.selected, -1);
    else if (key === 'ArrowRight' || key === 'd' || key === 'D') id = controlId(play.selected, 1);
    else if (key === 'z' || key === 'Z') { e.preventDefault(); undo(); return; }
    else if (key === 'r' || key === 'R') { e.preventDefault(); restart(); return; }
    if (id) { e.preventDefault(); applyControl(id); }
  });

  /* ---------- Drawing helpers ---------- */
  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r);
    c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r);
    c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }

  function tri(c, x, y, dx, half) {
    c.beginPath();
    c.moveTo(x + dx, y);
    c.lineTo(x - dx * 0.72, y - half);
    c.lineTo(x - dx * 0.72, y + half);
    c.closePath();
    c.fill();
  }

  function drawCog(c, x, y, r, teeth, angle, fill, stroke, hole) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.beginPath();
    var inner = r * 0.74;
    for (var i = 0; i < teeth; i++) {
      var a0 = i * TAU / teeth;
      var a1 = a0 + (TAU / teeth) * 0.28;
      var a2 = a0 + (TAU / teeth) * 0.5;
      var a3 = a0 + (TAU / teeth) * 0.78;
      if (i === 0) c.moveTo(Math.cos(a0) * inner, Math.sin(a0) * inner);
      c.lineTo(Math.cos(a1) * inner, Math.sin(a1) * inner);
      c.lineTo(Math.cos(a1) * r, Math.sin(a1) * r);
      c.lineTo(Math.cos(a2) * r, Math.sin(a2) * r);
      c.lineTo(Math.cos(a2) * inner, Math.sin(a2) * inner);
      c.lineTo(Math.cos(a3) * inner, Math.sin(a3) * inner);
    }
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) { c.lineWidth = 1.4; c.strokeStyle = stroke; c.stroke(); }
    c.beginPath();
    c.arc(0, 0, r * 0.3, 0, TAU);
    c.fillStyle = hole || 'rgba(6, 22, 39, 0.9)';
    c.fill();
    c.restore();
  }

  function fillAnnulus(c, cx, cy, rO, rI, fill) {
    c.beginPath();
    c.arc(cx, cy, rO, 0, TAU, false);
    c.arc(cx, cy, rI, 0, TAU, true);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  }

  /* ---------- Drawing ---------- */
  function draw(now) {
    if (!ctx || !geom) return;
    var g = geom;
    var c = ctx;
    var t = now / 1000;
    var isPlay = view.screen === 'game' && !!play;
    var sizes, disps;
    if (isPlay) {
      sizes = play.level.rings;
      disps = play.disp;
    } else {
      sizes = [8, 8, 8];
      disps = [t * 0.34, -t * 0.26, t * 0.2];
    }
    var pins = isPlay ? play.level.pinions : [[1, 1], [1, 1]];

    c.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    c.clearRect(0, 0, view.W, view.H);

    // soft glow behind the vault
    var bg = c.createRadialGradient(g.cx, g.cy, g.R * 0.1, g.cx, g.cy, Math.max(view.W, view.H) * 0.66);
    bg.addColorStop(0, 'rgba(22, 84, 132, 0.42)');
    bg.addColorStop(0.55, 'rgba(9, 40, 70, 0.2)');
    bg.addColorStop(1, 'rgba(3, 11, 22, 0)');
    c.fillStyle = bg;
    c.fillRect(0, 0, view.W, view.H);

    // faint background cogs
    drawCog(c, g.cx - g.R * 0.96, g.cy - g.R * 0.86, g.R * 0.36, 12, t * 0.1, 'rgba(79, 212, 255, 0.07)', 'rgba(79, 212, 255, 0.13)', 'rgba(4, 14, 27, 0.55)');
    drawCog(c, g.cx + g.R * 1.0, g.cy + g.R * 0.84, g.R * 0.44, 14, -t * 0.08, 'rgba(79, 212, 255, 0.06)', 'rgba(79, 212, 255, 0.11)', 'rgba(4, 14, 27, 0.55)');

    // frame
    var fg = c.createLinearGradient(g.cx - g.frameR, g.cy - g.frameR, g.cx + g.frameR, g.cy + g.frameR);
    fg.addColorStop(0, '#143f66');
    fg.addColorStop(0.5, '#0b2743');
    fg.addColorStop(1, '#07182c');
    c.beginPath();
    c.arc(g.cx, g.cy, g.frameR, 0, TAU);
    c.fillStyle = fg;
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = 'rgba(79, 212, 255, 0.42)';
    c.stroke();
    for (var rv = 0; rv < 12; rv++) {
      var ra = rv * TAU / 12 + 0.26;
      var rr = (g.R + g.frameR) / 2;
      c.beginPath();
      c.arc(g.cx + Math.sin(ra) * rr, g.cy - Math.cos(ra) * rr, Math.max(1.1, (g.frameR - g.R) * 0.22), 0, TAU);
      c.fillStyle = 'rgba(143, 233, 255, 0.42)';
      c.fill();
    }

    // rings
    var gap = Math.min(2.4, g.ringT * 0.07);
    var th = Math.min(g.ringT * 0.15, 5.5);
    for (var i = 0; i < sizes.length; i++) {
      var S = sizes[i];
      var rO = g.R - i * g.ringT;
      var rI = rO - g.ringT;
      fillAnnulus(c, g.cx, g.cy, rO - gap, rI + gap, i % 2 === 0 ? '#10375c' : '#0c2b4a');
      c.lineWidth = 1.2;
      c.strokeStyle = 'rgba(79, 212, 255, 0.34)';
      c.beginPath(); c.arc(g.cx, g.cy, rO - gap, 0, TAU); c.stroke();
      c.beginPath(); c.arc(g.cx, g.cy, rI + gap, 0, TAU); c.stroke();

      var disp = disps[i] || 0;
      var phase = disp * TAU / S;
      var tw = Math.min(g.ringT * 0.42, (TAU / S) * rO * 0.4);
      var toothH = th + gap;
      for (var k = 0; k < S; k++) {
        var a = phase + k * TAU / S;
        c.save();
        c.translate(g.cx, g.cy);
        c.rotate(a);
        c.fillStyle = 'rgba(79, 212, 255, 0.5)';
        roundRect(c, -tw / 2, -(rO - gap), tw, toothH, tw * 0.3);
        c.fill();
        c.fillStyle = 'rgba(79, 212, 255, 0.32)';
        roundRect(c, -tw / 2, -(rI + gap + toothH), tw, toothH, tw * 0.3);
        c.fill();
        c.restore();
      }

      // lamp marker
      var rm = (rO + rI) / 2;
      var mx = g.cx + Math.sin(phase) * rm;
      var my = g.cy - Math.cos(phase) * rm;
      var aligned = isPlay && play.r[i] === 0;
      var lampR = Math.max(4, Math.min(g.ringT * 0.26, 9));
      var pulse = aligned ? 1 + Math.sin(t * 5 + i) * 0.12 : 1;
      var glow = c.createRadialGradient(mx, my, 0, mx, my, lampR * 3.2 * pulse);
      glow.addColorStop(0, aligned ? 'rgba(191, 244, 255, 0.95)' : 'rgba(79, 212, 255, 0.5)');
      glow.addColorStop(1, 'rgba(79, 212, 255, 0)');
      c.fillStyle = glow;
      c.beginPath(); c.arc(mx, my, lampR * 3.2 * pulse, 0, TAU); c.fill();
      c.beginPath(); c.arc(mx, my, lampR, 0, TAU);
      c.fillStyle = aligned ? '#e8fbff' : '#7fe6ff';
      c.fill();
      c.lineWidth = Math.max(1.5, lampR * 0.24);
      c.strokeStyle = aligned ? '#4fd4ff' : '#0b2743';
      c.stroke();
    }

    // pointer at the top
    var ty = g.cy - g.frameR - 1;
    c.save();
    c.shadowColor = 'rgba(79, 212, 255, 0.9)';
    c.shadowBlur = 8;
    c.fillStyle = '#bff4ff';
    c.beginPath();
    c.moveTo(g.cx, ty);
    c.lineTo(g.cx - 7, ty - 10);
    c.lineTo(g.cx + 7, ty - 10);
    c.closePath();
    c.fill();
    c.restore();

    // hub
    var solved = isPlay && play.done;
    var open = isPlay ? play.openT : 0;
    var hg = c.createRadialGradient(g.cx, g.cy - g.hubR * 0.3, 2, g.cx, g.cy, g.hubR);
    hg.addColorStop(0, '#174a76');
    hg.addColorStop(1, '#071a2f');
    c.beginPath();
    c.arc(g.cx, g.cy, g.hubR, 0, TAU);
    c.fillStyle = hg;
    c.fill();
    c.lineWidth = 1.6;
    c.strokeStyle = solved ? 'rgba(191, 244, 255, 0.95)' : 'rgba(79, 212, 255, 0.5)';
    c.stroke();
    if (solved) {
      var sg = c.createRadialGradient(g.cx, g.cy, g.hubR * 0.5, g.cx, g.cy, g.hubR * 2.6);
      sg.addColorStop(0, 'rgba(143, 233, 255, 0.5)');
      sg.addColorStop(1, 'rgba(143, 233, 255, 0)');
      c.fillStyle = sg;
      c.beginPath(); c.arc(g.cx, g.cy, g.hubR * 2.6, 0, TAU); c.fill();
    }
    var bolts = 6;
    for (var b = 0; b < bolts; b++) {
      var ba = b * TAU / bolts + 0.26 + open * 0.8;
      var br = g.hubR * (0.74 - 0.4 * open);
      c.save();
      c.translate(g.cx + Math.sin(ba) * br, g.cy - Math.cos(ba) * br);
      c.rotate(ba);
      roundRect(c, -Math.max(1.4, g.hubR * 0.06), -Math.max(3, g.hubR * 0.16), Math.max(2.8, g.hubR * 0.12), Math.max(6, g.hubR * 0.32), 2);
      c.fillStyle = 'rgba(79, 212, 255, ' + (0.5 + 0.45 * open).toFixed(3) + ')';
      c.fill();
      c.restore();
    }
    var ks = solved ? 1.14 : 1;
    c.fillStyle = solved ? '#bff4ff' : '#2f9fd0';
    c.beginPath();
    c.arc(g.cx, g.cy - g.hubR * 0.14 * ks, g.hubR * 0.26 * ks, 0, TAU);
    c.fill();
    c.beginPath();
    c.moveTo(g.cx - g.hubR * 0.13 * ks, g.cy - g.hubR * 0.02);
    c.lineTo(g.cx + g.hubR * 0.13 * ks, g.cy - g.hubR * 0.02);
    c.lineTo(g.cx + g.hubR * 0.2 * ks, g.cy + g.hubR * 0.42 * ks);
    c.lineTo(g.cx - g.hubR * 0.2 * ks, g.cy + g.hubR * 0.42 * ks);
    c.closePath();
    c.fill();

    // pinion knobs
    for (var pi = 0; pi < g.knobs.length; pi++) {
      var kn = g.knobs[pi];
      var pin = pins[pi];
      if (!pin) continue;
      var base = 'pinion' + pi;
      var sel = isPlay && play.selected === base;
      var hot = isPlay && (sel || play.hover === base + '+' || play.hover === base + '-');
      var spin = isPlay ? play.spins[pi].spin : t * 0.3 * (pi % 2 === 0 ? 1 : -1);
      var r = g.knobR;

      c.beginPath(); c.arc(kn.x, kn.y + 1.6, r + 2.6, 0, TAU);
      c.fillStyle = 'rgba(2, 9, 18, 0.55)'; c.fill();
      var kb = c.createRadialGradient(kn.x - r * 0.35, kn.y - r * 0.4, r * 0.1, kn.x, kn.y, r);
      kb.addColorStop(0, hot ? '#2c7cb0' : '#1a4f7c');
      kb.addColorStop(1, '#0a2440');
      c.beginPath(); c.arc(kn.x, kn.y, r, 0, TAU);
      c.fillStyle = kb; c.fill();
      c.lineWidth = hot ? 2.4 : 1.5;
      c.strokeStyle = hot ? '#bff4ff' : 'rgba(79, 212, 255, 0.72)';
      c.stroke();
      if (sel) {
        c.beginPath(); c.arc(kn.x, kn.y, r + 3.4, 0, TAU);
        c.lineWidth = 1.6; c.strokeStyle = 'rgba(191, 244, 255, 0.5)'; c.stroke();
      }
      c.beginPath();
      c.moveTo(kn.x, kn.y - r * 0.86); c.lineTo(kn.x, kn.y + r * 0.86);
      c.lineWidth = 1.2; c.strokeStyle = 'rgba(4, 18, 34, 0.6)'; c.stroke();
      c.fillStyle = hot ? '#ffffff' : '#bff4ff';
      var as = r * 0.27;
      tri(c, kn.x - r * 0.66, kn.y, -as, as * 0.9);
      tri(c, kn.x + r * 0.66, kn.y, as, as * 0.9);
      drawCog(c, kn.x, kn.y, r * 0.29, 8, spin, 'rgba(127, 230, 255, 0.92)', null, 'rgba(10, 36, 64, 0.95)');

      if (pin[0] !== 1 || pin[1] !== 1) {
        var label = pin[0] + ':' + pin[1];
        var fs = Math.max(10, Math.min(12, g.R * 0.068));
        c.font = '700 ' + fs + 'px ' + FONT;
        var tw2 = c.measureText(label).width + 10;
        var side = kn.x <= g.cx ? -1 : 1;
        var bx = kn.x + side * (r + 6 + tw2 / 2);
        var by = kn.y;
        roundRect(c, bx - tw2 / 2, by - fs * 0.9, tw2, fs * 1.8, fs * 0.62);
        c.fillStyle = 'rgba(6, 25, 45, 0.94)'; c.fill();
        c.lineWidth = 1; c.strokeStyle = 'rgba(79, 212, 255, 0.62)'; c.stroke();
        c.fillStyle = '#d9f6ff';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(label, bx, by + 0.5);
      }
    }

    // outer ring arrow buttons (play only)
    if (isPlay) {
      for (var s = 0; s < 2; s++) {
        var sign = s === 0 ? -1 : 1;
        var ax = g.cx + sign * g.arrowDist;
        var ay = g.cy;
        var id = sign < 0 ? 'outer-' : 'outer+';
        var aHot = play.selected === 'outer' || play.hover === id;
        var ar = g.arrowR;
        c.beginPath(); c.arc(ax, ay + 1.6, ar + 2.2, 0, TAU);
        c.fillStyle = 'rgba(2, 9, 18, 0.5)'; c.fill();
        var ag = c.createRadialGradient(ax - ar * 0.3, ay - ar * 0.4, ar * 0.1, ax, ay, ar);
        ag.addColorStop(0, aHot ? '#2f83b8' : '#17486f');
        ag.addColorStop(1, '#08203a');
        c.beginPath(); c.arc(ax, ay, ar, 0, TAU);
        c.fillStyle = ag; c.fill();
        c.lineWidth = aHot ? 2.4 : 1.6;
        c.strokeStyle = aHot ? '#bff4ff' : 'rgba(79, 212, 255, 0.72)';
        c.stroke();
        c.fillStyle = aHot ? '#ffffff' : '#bff4ff';
        var ts = ar * 0.42;
        tri(c, ax, ay, sign < 0 ? -ts : ts, ts);
      }
    }
  }

  /* ---------- Animation loop ---------- */
  var lastT = 0;
  function updateAnim(dt) {
    if (view.screen !== 'game' || !play) return;
    var k = 1 - Math.exp(-dt * 16);
    var lv = play.level;
    for (var i = 0; i < lv.rings.length; i++) {
      var S = lv.rings[i];
      var d = (((play.r[i] - play.disp[i]) % S) + S) % S;
      if (d > S / 2) d -= S;
      if (Math.abs(d) < 0.001) play.disp[i] = play.r[i];
      else play.disp[i] += d * k;
    }
    for (var j = 0; j < play.spins.length; j++) {
      var sp = play.spins[j];
      sp.spin += (sp.target - sp.spin) * k;
      if (Math.abs(sp.target - sp.spin) < 0.002) sp.spin = sp.target;
    }
    if (play.done) play.openT = Math.min(1, play.openT + dt * 2.4);
  }

  function frame(now) {
    var dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 0.016;
    lastT = now;
    updateAnim(dt);
    draw(now);
    window.requestAnimationFrame(frame);
  }

  /* ---------- Test / debug API ---------- */
  window.__coglock = {
    levels: function () {
      return LEVELS.map(function (lv, i) {
        return {
          index: i, name: lv.name, rings: lv.rings.slice(),
          pinions: lv.pinions.map(function (p) { return p.slice(); }),
          start: lv.start.slice(), par: lv.par, opt: lv.opt
        };
      });
    },
    /* Remaining optimal moves from the current state of level idx (or its start). */
    solution: function (idx) {
      if (idx < 0 || idx >= N) return null;
      var r = (play && view.screen === 'game' && play.index === idx) ? play.r.slice() : LEVELS[idx].start.slice();
      var sol = tableFor(idx).solution(r);
      return sol ? sol.map(Solver.moveId) : null;
    },
    state: function () {
      return {
        screen: view.screen,
        overlay: view.overlay,
        level: play ? play.index : -1,
        r: play ? play.r.slice() : null,
        start: play ? play.level.start.slice() : null,
        moves: play ? play.moves : 0,
        par: play ? play.level.par : 0,
        opt: play ? play.level.opt : 0,
        done: play ? play.done : false,
        stars: play && play.done ? play.stars : 0,
        selected: play ? play.selected : null,
        best: play ? bestOf(play.index) : null,
        totalStars: totalStars(),
        totalMoves: totalMoves(),
        muted: !!save.muted,
        levelCount: N,
        hint: elHint.textContent,
        canvas: { w: view.W, h: view.H }
      };
    },
    controls: function () {
      var out = [];
      if (!geom || view.screen !== 'game' || !play) return out;
      var rect = canvas.getBoundingClientRect();
      out.push({ id: 'outer-', kind: 'arrow', x: rect.left + geom.cx - geom.arrowDist, y: rect.top + geom.cy, r: geom.arrowHit });
      out.push({ id: 'outer+', kind: 'arrow', x: rect.left + geom.cx + geom.arrowDist, y: rect.top + geom.cy, r: geom.arrowHit });
      for (var i = 0; i < geom.knobs.length; i++) {
        var k = geom.knobs[i];
        var x = rect.left + k.x, y = rect.top + k.y;
        var d = k.hit * 0.55;
        out.push({ id: 'pinion' + i, kind: 'knob', x: x, y: y, r: k.hit, minus: { x: x - d, y: y }, plus: { x: x + d, y: y } });
      }
      return out;
    }
  };

  /* ---------- Boot ---------- */
  function init() {
    Audio.setMuted(!!save.muted);
    applySoundButton();
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', function () { setTimeout(resize, 150); });
    showTitle();
    window.requestAnimationFrame(frame);
  }

  init();
})();
