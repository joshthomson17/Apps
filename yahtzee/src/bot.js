/* The computer players. Pure: the same position, level and random source give the same move.

     YahtzeeBot.move(player, dice, rolls, level, rnd) -> {r: hold mask} or {s: box}
       player = {scores, bonuses}, level = 'easy' | 'medium' | 'hard', rnd = () => 0..1

   Hard works out the exact expected value of every hold over all 252 dice combinations,
   scoring a finished turn as points plus what the rest of the card is still worth. That
   last part is worth(), a short formula fitted to the solved game by tools/yahtzee_values.cjs. Medium plays the odds of its next roll for the most points this turn,
   with no thought for the rest of the card. Easy keeps its biggest group, takes the most
   points on offer and slips up now and then. Alone they average about 253, 215 and 165. */
(function (global) {
  'use strict';
  var Y = global.Yahtzee || require('./engine.js');
  var UP = Y.UPPER, ALL = Y.ALL;

  /* ---------- every combination of dice, worked out once ---------- */
  var T = null;
  function code(c) { return c[1] + 6 * (c[2] + 6 * (c[3] + 6 * (c[4] + 6 * (c[5] + 6 * c[6])))); }
  function tables() {
    if (T) return T;
    var keeps = [], at = new Int16Array(46656).fill(-1), size, i, f;
    for (size = 0; size <= 5; size++) (function rec(face, left, d) {
      if (!left) { at[code(Y.counts(d))] = keeps.length; keeps.push(d); return; }
      for (var x = face; x <= 6; x++) rec(x, left - 1, d.concat(x));
    })(1, size, []);
    var first = keeps.length - 252, add = new Int16Array(first * 6), subs = [], pts = [];
    for (i = 0; i < first; i++) for (f = 1; f <= 6; f++) add[i * 6 + f - 1] = at[code(Y.counts(keeps[i].concat(f)))];
    for (i = 0; i < 252; i++) {
      var d = keeps[first + i], seen = {}, list = [];
      for (var m = 0; m < 31; m++) { var k = at[code(Y.counts(d.filter(function (_, j) { return m >> j & 1; })))]; if (!seen[k]) { seen[k] = 1; list.push(k); } }
      subs.push(Int16Array.from(list));
      pts.push(ALL.map(function (b) { return Y.natural(b, d); }));
    }
    return (T = { keeps: keeps, first: first, add: add, subs: subs, pts: pts, at: at });
  }
  /* leaf[252] = value of stopping on each combination -> value of holding each keep and rolling once */
  function rollOnce(leaf, out) {
    var t = tables(), a = t.add, n = t.first, i, j;
    for (i = 0; i < 252; i++) out[n + i] = leaf[i];
    for (i = n - 1; i >= 0; i--) { j = i * 6; out[i] = (out[a[j]] + out[a[j + 1]] + out[a[j + 2]] + out[a[j + 3]] + out[a[j + 4]] + out[a[j + 5]]) / 6; }
    return out;
  }
  function bestOf(leaf, held, out) { // the better of stopping and of the best hold
    var t = tables();
    for (var i = 0; i < 252; i++) { var s = t.subs[i], b = leaf[i]; for (var k = 0; k < s.length; k++) if (held[s[k]] > b) b = held[s[k]]; out[i] = b; }
    return out;
  }

  /* ---------- what the rest of a card is worth ---------- */
  /* closed = bitmask over Y.ALL, upper = points up there, fifty = the Yahtzee box holds 50 */
  var FIT = [-2.2, 5.32, 6.59, 8.56, 10.87, 13.35, 15.76, 18.64, 8.96, 13.92, 25.41, 18.59, 4.56, 24.3, 3.22, -2.97, -3.86, 28.34, 13.26, -0.06, -0.46, 0.52];
  function features(closed, upper, fifty) {
    var f = [1], open = 0, upOpen = 0, faces = 0, squares = 0, i, o;
    for (i = 0; i < 13; i++) { o = closed >> i & 1 ? 0 : 1; f.push(o); open += o; if (o && i < 6) { upOpen++; faces += i + 1; squares += (i + 1) * (i + 1); } }
    var need = 63 - upper, y = closed >> 11 & 1;
    var chance = need <= 0 || need > 5 * faces ? 0 : 1 / (1 + Math.exp((need - 2.8 * faces) / (0.5 * Math.sqrt(squares)))); // of making the bonus
    f.push(fifty ? open : 0, y && !fifty ? 1 : 0, fifty ? 1 : 0, chance, chance * open / 13, need <= 0 ? 0 : 1, upOpen * upOpen, open * open);
    return f;
  }
  function worth(closed, upper, fifty) {
    if (closed === 8191) return 0;
    var f = features(closed, upper, fifty), v = 0;
    for (var i = 0; i < f.length; i++) v += f[i] * FIT[i];
    return v;
  }

  /* ---------- scoring a finished turn ---------- */
  function shape(p) {
    var closed = 0, upper = 0;
    ALL.forEach(function (b, i) { if (p.scores[b] != null) { closed |= 1 << i; if (i < 6) upper += p.scores[b]; } });
    return { closed: closed, upper: Math.min(63, upper), fifty: p.scores.yahtzee === 50 };
  }
  /* -> [{i: box, score, extra: 100 for a Yahtzee bonus}] every legal way to score combination c */
  function choices(p, sh, c) {
    var t = tables(), out = [], i;
    if (t.pts[c][11] === 50 && sh.closed >> 11 & 1) {
      var o = Y.options(p.scores, t.keeps[t.first + c]);
      ALL.forEach(function (b, k) { if (o.boxes[b].allowed) out.push({ i: k, score: o.boxes[b].score, extra: o.meta.bonus ? 100 : 0 }); });
      return out;
    }
    for (i = 0; i < 13; i++) if (!(sh.closed >> i & 1)) out.push({ i: i, score: t.pts[c][i], extra: 0 });
    return out;
  }
  function hardValue(sh) {
    var memo = {};
    return function (o) {
      var up = o.i < 6 ? Math.min(63, sh.upper + o.score) : sh.upper, fifty = o.i === 11 ? o.score === 50 : sh.fifty, k = o.i * 128 + up * 2 + (fifty ? 1 : 0);
      if (memo[k] === undefined) memo[k] = worth(sh.closed | 1 << o.i, up, fifty);
      return o.score + o.extra + (up === 63 && sh.upper < 63 ? 35 : 0) + memo[k];
    };
  }
  function points(o) { return o.score + o.extra; }

  function pick(list, value) { var b = null, bv = -1e9; list.forEach(function (o) { var v = value(o); if (v > bv) { bv = v; b = o; } }); return { o: b, v: bv }; }
  function mask(dice, keep) { // which of the dice on the table make up this keep
    var need = Y.counts(keep), m = 0;
    dice.forEach(function (d, i) { if (need[d] > 0) { need[d]--; m |= 1 << i; } });
    return m;
  }

  function think(p, dice, rolls, value, deep) {
    var t = tables(), sh = shape(p), me = t.at[code(Y.counts(dice))] - t.first, now = pick(choices(p, sh, me), value);
    if (rolls < 3) {
      var leaf = new Float64Array(252), held = new Float64Array(t.keeps.length), i;
      for (i = 0; i < 252; i++) leaf[i] = pick(choices(p, sh, i), value).v;
      rollOnce(leaf, held);
      if (rolls === 1 && deep) held = rollOnce(bestOf(leaf, held, new Float64Array(252)), new Float64Array(t.keeps.length));
      var best = -1, bv = now.v + 1e-9;
      t.subs[me].forEach(function (k) { if (held[k] > bv) { bv = held[k]; best = k; } });
      if (best >= 0) return { r: mask(dice, t.keeps[best]) };
    }
    return { s: ALL[now.o.i] };
  }

  /* ---------- the easy player ---------- */
  function easy(p, dice, rolls, rnd) {
    var c = Y.counts(dice), sh = shape(p), me = tables().at[code(c)] - tables().first, face = 0, i, list = choices(p, sh, me);
    var most = pick(list, points);
    if (rolls < 3 && most.o.score < 25 && !(rolls === 2 && most.o.score > 17 && rnd() < 0.4)) {
      for (i = 1; i <= 6; i++) if (c[i] && (!face || c[i] > c[face] || (c[i] === c[face] && rnd() < 0.6))) face = i;
      var m = 0;
      dice.forEach(function (d, k) { if (d === face ? rnd() > 0.08 : rnd() < 0.08) m |= 1 << k; });
      if (m !== 31) return { r: m };
    }
    if (most.v > 0 && rnd() < 0.12) { var some = list.filter(function (o) { return o.score > 0; }); return { s: ALL[some[Math.floor(rnd() * some.length)].i] }; }
    return { s: ALL[most.o.i] };
  }

  function move(p, dice, rolls, level, rnd) {
    if (!rolls) return { r: 0 };
    if (level === 'easy') return easy(p, dice, rolls, rnd);
    return level === 'medium' ? think(p, dice, rolls, points, false) : think(p, dice, rolls, hardValue(shape(p)), true);
  }

  var api = { move: move, LEVELS: ['easy', 'medium', 'hard'], tables: tables, rollOnce: rollOnce, bestOf: bestOf, features: features };
  global.YahtzeeBot = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
