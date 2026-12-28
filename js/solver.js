/* Coglock — gear-lock solver.
 * Plain script, no dependencies. Attaches CoglockSolver to the global object.
 * Works in the browser and in Node (via vm / globalThis).
 */
(function (root) {
  'use strict';

  function mod(a, m) {
    return ((a % m) + m) % m;
  }

  /* Move layout for a level with n rings and n-1 pinions:
   *   index 0        : outer ring, +1
   *   index 1        : outer ring, -1
   *   index 2 + 2i   : pinion i, +1  (ring i += a, ring i+1 -= b)
   *   index 3 + 2i   : pinion i, -1
   * The inverse of a move is always (index ^ 1).
   */
  function makeMoves(level) {
    var moves = [{ p: -1, dir: 1 }, { p: -1, dir: -1 }];
    for (var i = 0; i < level.pinions.length; i++) {
      moves.push({ p: i, dir: 1 });
      moves.push({ p: i, dir: -1 });
    }
    return moves;
  }

  function moveId(mv) {
    if (mv.p < 0) return mv.dir > 0 ? 'outer+' : 'outer-';
    return 'pinion' + mv.p + (mv.dir > 0 ? '+' : '-');
  }

  function applyMove(state, level, mv) {
    var sizes = level.rings;
    var out = state.slice();
    if (mv.p < 0) {
      out[0] = mod(out[0] + mv.dir, sizes[0]);
    } else {
      var pair = level.pinions[mv.p];
      out[mv.p] = mod(out[mv.p] + mv.dir * pair[0], sizes[mv.p]);
      out[mv.p + 1] = mod(out[mv.p + 1] - mv.dir * pair[1], sizes[mv.p + 1]);
    }
    return out;
  }

  function isSolved(state) {
    for (var i = 0; i < state.length; i++) {
      if (mod(state[i], 1) !== 0 || state[i] !== 0) return false;
    }
    return true;
  }

  /* Build the full distance table for a level.
   * BFS starts at the solved state (all rings at 0). Because every move has an
   * inverse, the distance from the solved state equals the distance to it.
   */
  function build(level) {
    var sizes = level.rings;
    var n = sizes.length;
    var moves = makeMoves(level);
    var total = 1;
    var stride = new Array(n);
    for (var i = n - 1; i >= 0; i--) {
      stride[i] = total;
      total *= sizes[i];
    }

    function encode(state) {
      var k = 0;
      for (var j = 0; j < n; j++) k += mod(state[j], sizes[j]) * stride[j];
      return k;
    }

    function decode(k, out) {
      for (var j = 0; j < n; j++) {
        var s = stride[j];
        out[j] = Math.floor(k / s) % sizes[j];
      }
      return out;
    }

    var dist = new Int32Array(total);
    dist.fill(-1);
    var via = new Int8Array(total);
    via.fill(-1);
    var queue = new Int32Array(total);
    var qh = 0;
    var qt = 0;
    var cur = new Array(n);
    var goal = 0;

    dist[goal] = 0;
    queue[qt++] = goal;

    while (qh < qt) {
      var k = queue[qh++];
      decode(k, cur);
      var d = dist[k];
      for (var mi = 0; mi < moves.length; mi++) {
        var next = applyMove(cur, level, moves[mi]);
        var nk = encode(next);
        if (dist[nk] === -1) {
          dist[nk] = d + 1;
          via[nk] = mi ^ 1; // from the new state, this move leads back toward the goal
          queue[qt++] = nk;
        }
      }
    }

    function parFor(state) {
      return dist[encode(state)];
    }

    function solution(state) {
      var k = encode(state);
      if (dist[k] < 0) return null;
      var s = state.slice();
      var out = [];
      var guard = total + 1;
      while (dist[k] > 0 && guard-- > 0) {
        var mv = moves[via[k]];
        out.push(mv);
        s = applyMove(s, level, mv);
        k = encode(s);
      }
      return out;
    }

    return {
      level: level,
      total: total,
      moves: moves,
      encode: encode,
      decode: decode,
      parFor: parFor,
      solution: solution
    };
  }

  /* Star rating: par is already one move above the true optimum, so hitting
   * par (or better) earns three stars. */
  function starsFor(moves, par) {
    if (moves <= par) return 3;
    if (moves <= par + Math.max(2, Math.ceil(par / 2))) return 2;
    return 1;
  }

  root.CoglockSolver = {
    mod: mod,
    makeMoves: makeMoves,
    moveId: moveId,
    applyMove: applyMove,
    isSolved: isSolved,
    build: build,
    starsFor: starsFor
  };
})(typeof window !== 'undefined' ? window : globalThis);
