/* Yahtzee for several players: the rules module for shared/room.js, also used by solo
   games. Pure: a new state comes back each time, and anything illegal throws.

   Moves:  {r: mask}  roll, holding the dice whose bits are set (nothing on the first roll)
           {s: box}   score the dice in that box
           {auto: 1}  stands in for someone who has gone (see skip)
   State:  {n, t: whose turn, p: [{scores, bonuses, yahtzees}], dice, held, rolls,
            last: {i, k: 'roll' | 'score', box, score, bonus, auto}} */
(function (global) {
  'use strict';
  var Y = global.Yahtzee || require('./engine.js');

  function init(cfg, n) {
    if (!(n >= 1 && n <= 8)) throw new Error('players');
    var p = [];
    for (var i = 0; i < n; i++) p.push({ scores: Y.emptyScores(), bonuses: 0, yahtzees: 0 });
    return { n: n, t: 0, p: p, dice: [0, 0, 0, 0, 0], held: [false, false, false, false, false], rolls: 0, last: null };
  }
  function full(p) { return Y.filledCount(p.scores) === 13; }
  function turn(S) { return full(S.p[S.t]) ? -1 : S.t; } // everyone has filled their card once play comes back to a full one

  function rolled(S, i, mask, rnd) {
    if (typeof mask !== 'number' || mask !== (mask | 0) || mask < 0 || mask > 30) throw new Error('hold');
    if (S.rolls >= 3 || (!S.rolls && mask)) throw new Error('roll');
    var held = S.held.map(function (_, k) { return !!(mask >> k & 1); });
    var dice = S.dice.map(function (d, k) { return held[k] ? d : rnd.int(6) + 1; });
    return { n: S.n, t: S.t, p: S.p, dice: dice, held: held, rolls: S.rolls + 1, last: { i: i, k: 'roll' } };
  }
  function scored(S, i, box) {
    if (!S.rolls || Y.ALL.indexOf(box) < 0) throw new Error('box');
    var me = S.p[i], o = Y.options(me.scores, S.dice), b = o.boxes[box];
    if (!b.allowed) throw new Error('box');
    var scores = {}, bonus = o.meta.joker && o.meta.bonus;
    Y.ALL.forEach(function (k) { scores[k] = k === box ? b.score : me.scores[k]; });
    var next = { scores: scores, bonuses: me.bonuses + (bonus ? 1 : 0), yahtzees: me.yahtzees + (Y.isYahtzee(S.dice) ? 1 : 0) };
    return {
      n: S.n, t: (i + 1) % S.n, p: S.p.map(function (p, k) { return k === i ? next : p; }), dice: S.dice, held: [false, false, false, false, false], rolls: 0,
      last: { i: i, k: 'score', box: box, score: b.score, bonus: bonus }
    };
  }
  /* The box that gives up least: points on offer less what the box usually makes. With
     nothing worth taking, that is a zero in the cheapest open box. */
  var USUAL = { ones: 2, twos: 5, threes: 8, fours: 12, fives: 15, sixes: 19, threeKind: 22, fourKind: 13, fullHouse: 22, smallStraight: 29, largeStraight: 32, yahtzee: 16, chance: 22 };
  function bestBox(p, dice) {
    var o = Y.options(p.scores, dice), best = null, bv = -1e9;
    Y.ALL.forEach(function (b) { if (o.boxes[b].allowed && o.boxes[b].score - USUAL[b] > bv) { bv = o.boxes[b].score - USUAL[b]; best = b; } });
    return best;
  }

  function apply(S, i, m, rnd) {
    if (!m || typeof m !== 'object' || i !== turn(S) || Object.keys(m).length !== 1) throw new Error('move');
    if ('r' in m) return rolled(S, i, m.r, rnd);
    if ('s' in m) return scored(S, i, m.s);
    if (m.auto !== 1) throw new Error('move');
    if (!S.rolls) S = rolled(S, i, 0, rnd);
    S = scored(S, i, bestBox(S.p[i], S.dice));
    S.last.auto = true;
    return S;
  }
  /* A missing player's turn is finished for them: the dice they already rolled, or one
     fresh roll, go in the box that gives up least. */
  function skip() { return { auto: 1 }; }

  function total(S, i) { return Y.totals(S.p[i].scores, S.p[i].bonuses).grand; }
  function winners(S) {
    var t = S.p.map(function (_, i) { return total(S, i); }), top = Math.max.apply(null, t);
    return t.map(function (v, i) { return v === top ? i : -1; }).filter(function (i) { return i >= 0; });
  }
  /* -> [{i, total, place}] best first; equal totals share a place */
  function ranking(S) {
    var r = S.p.map(function (_, i) { return { i: i, total: total(S, i) }; }).sort(function (a, b) { return b.total - a.total || a.i - b.i; });
    r.forEach(function (x, k) { x.place = k && r[k - 1].total === x.total ? r[k - 1].place : k + 1; });
    return r;
  }

  var api = { init: init, turn: turn, apply: apply, skip: skip, winners: winners, total: total, ranking: ranking };
  global.YahtzeeRules = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
