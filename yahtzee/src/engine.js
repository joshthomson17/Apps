/* Yahtzee scoring engine: categories, joker rules, bonuses. Pure functions,
   shared by the page and the node tests. */
(function (global) {
  'use strict';

  var UPPER = ['ones', 'twos', 'threes', 'fours', 'fives', 'sixes'];
  var LOWER = ['threeKind', 'fourKind', 'fullHouse', 'smallStraight', 'largeStraight', 'yahtzee', 'chance'];
  var ALL = UPPER.concat(LOWER);
  var UPPER_BONUS_THRESHOLD = 63;
  var UPPER_BONUS = 35;
  var YAHTZEE_BONUS = 100;

  var LABELS = {
    ones: 'Aces', twos: 'Twos', threes: 'Threes', fours: 'Fours', fives: 'Fives', sixes: 'Sixes',
    threeKind: '3 of a kind', fourKind: '4 of a kind', fullHouse: 'Full house', smallStraight: 'Sm. straight',
    largeStraight: 'Lg. straight', yahtzee: 'YAHTZEE', chance: 'Chance'
  };
  var HINTS = {
    ones: 'Count and add only aces', twos: 'Count and add only twos', threes: 'Count and add only threes',
    fours: 'Count and add only fours', fives: 'Count and add only fives', sixes: 'Count and add only sixes',
    threeKind: 'Add total of all dice', fourKind: 'Add total of all dice', fullHouse: 'Score 25',
    smallStraight: 'Sequence of 4 · score 30', largeStraight: 'Sequence of 5 · score 40', yahtzee: '5 of a kind · score 50',
    chance: 'Score total of all 5 dice'
  };

  function counts(dice) {
    var c = [0, 0, 0, 0, 0, 0, 0];
    for (var i = 0; i < dice.length; i++) c[dice[i]]++;
    return c;
  }
  function sum(dice) { var s = 0; for (var i = 0; i < dice.length; i++) s += dice[i]; return s; }
  function maxCount(c) { var m = 0; for (var i = 1; i <= 6; i++) if (c[i] > m) m = c[i]; return m; }
  function isYahtzee(dice) { return dice.length === 5 && maxCount(counts(dice)) === 5; }

  function hasRun(c, len) {
    var run = 0;
    for (var i = 1; i <= 6; i++) {
      run = c[i] ? run + 1 : 0;
      if (run >= len) return true;
    }
    return false;
  }

  /* Natural score of a category for these dice, ignoring joker rules. */
  function natural(box, dice) {
    var c = counts(dice);
    var u = UPPER.indexOf(box);
    if (u >= 0) return (u + 1) * c[u + 1];
    switch (box) {
      case 'threeKind': return maxCount(c) >= 3 ? sum(dice) : 0;
      case 'fourKind': return maxCount(c) >= 4 ? sum(dice) : 0;
      case 'fullHouse': {
        var three = false, two = false;
        for (var i = 1; i <= 6; i++) { if (c[i] === 3) three = true; if (c[i] === 2) two = true; }
        return three && two ? 25 : 0;
      }
      case 'smallStraight': return hasRun(c, 4) ? 30 : 0;
      case 'largeStraight': return hasRun(c, 5) ? 40 : 0;
      case 'yahtzee': return maxCount(c) === 5 ? 50 : 0;
      case 'chance': return sum(dice);
    }
    return 0;
  }

  /* Every box with its would-be score and whether the rules let you pick it.
     scores: { box: number|null }.  Returns { box: { score, allowed, joker } , ... }
     plus meta: { joker: bool, forcedUpper: box|null, bonus: bool } */
  function options(scores, dice) {
    var out = {}, meta = { joker: false, forcedUpper: null, bonus: false, mustZeroUpper: false };
    var yz = isYahtzee(dice);
    var yzFilled = scores.yahtzee !== null && scores.yahtzee !== undefined;

    if (yz && yzFilled) {
      meta.joker = true;
      meta.bonus = scores.yahtzee === 50;
      var face = dice[0];
      var upperBox = UPPER[face - 1];
      var upperOpen = scores[upperBox] == null;
      var lowerOpen = LOWER.some(function (b) { return b !== 'yahtzee' && scores[b] == null; });
      if (upperOpen) meta.forcedUpper = upperBox;
      else if (!lowerOpen) meta.mustZeroUpper = true;

      ALL.forEach(function (box) {
        if (scores[box] != null) { out[box] = { score: null, allowed: false }; return; }
        var s, allowed;
        if (UPPER.indexOf(box) >= 0) {
          s = box === upperBox ? natural(box, dice) : 0;
          allowed = meta.forcedUpper ? box === upperBox : !lowerOpen;
        } else {
          // joker values for the lower section
          s = box === 'fullHouse' ? 25 : box === 'smallStraight' ? 30 : box === 'largeStraight' ? 40 : sum(dice);
          allowed = !meta.forcedUpper;
        }
        out[box] = { score: s, allowed: allowed, joker: true };
      });
      return { boxes: out, meta: meta };
    }

    ALL.forEach(function (box) {
      if (scores[box] != null) { out[box] = { score: null, allowed: false }; return; }
      out[box] = { score: natural(box, dice), allowed: true, joker: false };
    });
    return { boxes: out, meta: meta };
  }

  function totals(scores, yahtzeeBonuses) {
    var upper = 0, lower = 0, upperFilled = 0;
    UPPER.forEach(function (b) { if (scores[b] != null) { upper += scores[b]; upperFilled++; } });
    LOWER.forEach(function (b) { if (scores[b] != null) lower += scores[b]; });
    var bonus = upper >= UPPER_BONUS_THRESHOLD ? UPPER_BONUS : 0;
    var yb = (yahtzeeBonuses || 0) * YAHTZEE_BONUS;
    // par: 3 of each number = 63. How far above/below par the filled upper boxes are.
    var par = 0;
    UPPER.forEach(function (b, i) { if (scores[b] != null) par += 3 * (i + 1); });
    return {
      upper: upper, upperBonus: bonus, upperTotal: upper + bonus, upperFilled: upperFilled,
      upperVsPar: upper - par, needForBonus: Math.max(0, UPPER_BONUS_THRESHOLD - upper),
      lower: lower, yahtzeeBonus: yb, lowerTotal: lower + yb,
      grand: upper + bonus + lower + yb
    };
  }

  function filledCount(scores) {
    return ALL.filter(function (b) { return scores[b] != null; }).length;
  }

  function emptyScores() {
    var s = {};
    ALL.forEach(function (b) { s[b] = null; });
    return s;
  }

  var api = {
    UPPER: UPPER, LOWER: LOWER, ALL: ALL, LABELS: LABELS, HINTS: HINTS,
    UPPER_BONUS_THRESHOLD: UPPER_BONUS_THRESHOLD, UPPER_BONUS: UPPER_BONUS, YAHTZEE_BONUS: YAHTZEE_BONUS,
    counts: counts, sum: sum, isYahtzee: isYahtzee, natural: natural, options: options, totals: totals,
    filledCount: filledCount, emptyScores: emptyScores
  };
  global.Yahtzee = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
