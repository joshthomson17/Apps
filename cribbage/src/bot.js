/* Cribbage bot — pure decisions, no DOM and no timers.
   choose(view, level) sees only what Crib.viewFor() gives its own seat: its cards, the starter,
   the cards played so far and the score. It never sees the other hand, the crib or the deck. */
var CribBot = (function (Crib) {
  'use strict';

  var LEVELS = ['easy', 'medium', 'hard'];
  var WIN = Crib.WIN, WIN_BONUS = 40;
  var VAL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 10];

  /* Average crib value, in hundredths of a point, for each pair of ranks put into it:
     A-A, 2-A, 2-2, 3-A, 3-2, 3-3 … K-K. Made by tools/cribbage_crib_table.mjs. */
  var CRIB_MINE = [
    527, 412, 559, 429, 693, 581, 534, 441, 474, 555, 546, 543, 602, 644, 886, 377, 374, 366, 380, 648,
    560, 376, 379, 361, 369, 603, 468, 589, 370, 362, 378, 387, 545, 473, 643, 532, 340, 355, 363, 366,
    546, 503, 409, 460, 508, 335, 336, 353, 356, 669, 307, 305, 377, 411, 469, 363, 378, 390, 382, 699,
    333, 346, 346, 395, 443, 541, 336, 346, 351, 367, 666, 304, 317, 319, 298, 336, 490, 461, 331, 340,
    359, 357, 659, 304, 308, 319, 306, 278, 399, 334, 452];
  var CRIB_THEIRS = [
    600, 498, 646, 508, 730, 671, 577, 535, 591, 658, 604, 615, 679, 725, 942, 489, 495, 478, 542, 745,
    698, 490, 495, 499, 483, 691, 629, 700, 473, 492, 491, 492, 630, 555, 768, 643, 470, 480, 466, 473,
    616, 623, 537, 581, 637, 451, 464, 469, 447, 739, 437, 424, 487, 535, 595, 479, 486, 490, 480, 772,
    456, 466, 454, 502, 564, 660, 448, 459, 478, 445, 735, 422, 428, 424, 412, 464, 555, 594, 434, 441,
    454, 448, 733, 420, 422, 419, 405, 406, 490, 457, 554];

  function pairIndex(a, b) { return a > b ? a * (a + 1) / 2 + b : b * (b + 1) / 2 + a; }

  /* ---------- fast hand count (same answer as Crib.scoreHand().total) ---------- */
  var cnt = new Int8Array(15);
  var vals = new Int8Array(5), rk = new Int8Array(5);

  function countHand(hand, starter, isCrib) {
    var i, j, pts = 0, suit = (hand[0] / 13) | 0, flush = true, ss = (starter / 13) | 0;
    cnt.fill(0);
    for (i = 0; i < 5; i++) {
      var c = i < 4 ? hand[i] : starter, r = c % 13;
      rk[i] = r; vals[i] = VAL[r]; cnt[r]++;
      if (i < 4) {
        var s = (c / 13) | 0;
        if (s !== suit) flush = false;
        if (r === 10 && s === ss) pts++;
      }
    }
    if (flush) pts += suit === ss ? 5 : isCrib ? 0 : 4;
    var total = vals[0] + vals[1] + vals[2] + vals[3] + vals[4];
    if (total === 15) pts += 2;
    for (i = 0; i < 5; i++) {
      if (total - vals[i] === 15) pts += 2;                    // four cards
      for (j = i + 1; j < 5; j++) {
        if (rk[i] === rk[j]) pts += 2;
        if (vals[i] + vals[j] === 15) pts += 2;                // two cards
        if (total - vals[i] - vals[j] === 15) pts += 2;        // three cards
      }
    }
    for (i = 0; i < 11; i++) {
      if (!cnt[i]) continue;
      var len = 0, mult = 1;
      while (cnt[i + len]) { mult *= cnt[i + len]; len++; }
      if (len >= 3) pts += len * mult;
      i += len;
    }
    return pts;
  }

  // Points already in four cards, before any starter.
  function keepValue(k) {
    var pts = 0, sum = 0, i, j, r = k.map(function (c) { return c % 13; }), v = r.map(function (x) { return VAL[x]; });
    for (i = 0; i < 4; i++) sum += v[i];
    if (sum === 15) pts += 2;
    cnt.fill(0);
    for (i = 0; i < 4; i++) {
      cnt[r[i]]++;
      if (sum - v[i] === 15) pts += 2;
      for (j = i + 1; j < 4; j++) {
        if (v[i] + v[j] === 15) pts += 2;
        if (r[i] === r[j]) pts += 2;
      }
    }
    for (i = 0; i < 11; i++) {
      var len = 0, mult = 1;
      while (cnt[i + len]) { mult *= cnt[i + len]; len++; }
      if (len >= 3) pts += len * mult;
      i += len;
    }
    var s = (k[0] / 13) | 0;
    if (k.every(function (c) { return ((c / 13) | 0) === s; })) pts += 4;
    return pts;
  }

  /* ---------- the crib ---------- */

  function splits(hand) {
    var out = [];
    for (var i = 0; i < 6; i++) for (var j = i + 1; j < 6; j++) {
      out.push({ toss: [hand[i], hand[j]], keep: hand.filter(function (c, k) { return k !== i && k !== j; }), v: 0 });
    }
    return out;
  }

  function best(list) {
    return list.reduce(function (a, b) { return b.v > a.v ? b : a; });
  }

  // What two cards are roughly worth in a crib, by eye.
  function tossGuess(a, b) {
    a %= 13; b %= 13;
    var d = Math.abs(a - b), g = 0;
    if (d === 0) g += 2;
    if (VAL[a] + VAL[b] === 15) g += 2;
    if (a === 4) g += 1.5;
    if (b === 4) g += 1.5;
    if (d === 1) g += 1; else if (d === 2) g += 0.5;
    return g;
  }

  function hardSplits(hand, myCrib, table) {
    var unseen = [], tab = table || (myCrib ? CRIB_MINE : CRIB_THEIRS);
    for (var c = 0; c < 52; c++) if (hand.indexOf(c) < 0) unseen.push(c);
    return splits(hand).map(function (s) {
      var sum = 0;
      for (var i = 0; i < unseen.length; i++) sum += countHand(s.keep, unseen[i], false);
      var crib = (tab[pairIndex(s.toss[0] % 13, s.toss[1] % 13)] || 0) / 100;
      s.v = sum / unseen.length + (myCrib ? crib : -crib);
      return s;
    });
  }

  function chooseDiscard(v, level, rnd) {
    var mine = v.dealer === v.you, opts;
    if (level === 'hard') return best(hardSplits(v.hand, mine)).toss;
    opts = splits(v.hand);
    if (level === 'medium') {
      opts.forEach(function (s) { s.v = keepValue(s.keep) + (mine ? 1 : -1) * tossGuess(s.toss[0], s.toss[1]); });
      return best(opts).toss;
    }
    // Easy looks at its own hand only, and often settles for something middling.
    opts.forEach(function (s) { s.v = keepValue(s.keep) + rnd() * 0.5; });
    opts.sort(function (a, b) { return b.v - a.v; });
    return opts[rnd() < 0.35 ? 0 : 1 + Math.floor(rnd() * 8)].toss;
  }

  /* ---------- the play ---------- */

  // Points for the top card of st[base..sp-1] (ranks), with the count already updated.
  function pegPoints(st, base, sp, count) {
    var pts = count === 15 || count === 31 ? 2 : 0, top = st[sp - 1], same = 1, n = sp - base;
    while (same < n && st[sp - 1 - same] === top) same++;
    if (same > 1) return pts + (same === 2 ? 2 : same === 3 ? 6 : 12);
    var bits = 0, lo = 99, hi = -1, run = 0;
    for (var len = 1; len <= n && len <= 7; len++) {
      var r = st[sp - len];
      if (bits & (1 << r)) break;
      bits |= 1 << r;
      if (r < lo) lo = r;
      if (r > hi) hi = r;
      if (len >= 3 && hi - lo === len - 1) run = len;
    }
    return pts + run;
  }

  /* Best margin (my points minus theirs) from here if both hands were face up.
     Used on many imagined opponent hands; sign is +1 when hands[0], the bot, is to move. */
  var st = new Int8Array(16);
  function solve(who, hands, left, base, sp, count, score, alpha, beta) {
    var mine = who === 0, bestV = mine ? -999 : 999, h = hands[who];
    for (var r = 12; r >= 0; r--) {
      if (!h[r] || count + VAL[r] > 31) continue;
      var v = after(who, r, hands, left, base, sp, count, score, alpha, beta);
      if (mine) { if (v > bestV) bestV = v; if (v > alpha) alpha = v; }
      else { if (v < bestV) bestV = v; if (v < beta) beta = v; }
      if (alpha >= beta) break;
    }
    return bestV;
  }
  function playable(h, room) {
    for (var r = 0; r < 13 && VAL[r] <= room; r++) if (h[r]) return true;
    return false;
  }
  function after(who, r, hands, left, base, sp, count, score, alpha, beta) {
    var sign = who === 0 ? 1 : -1, c = count + VAL[r], other = 1 - who, was = score[who], v;
    hands[who][r]--; left[who]--; st[sp] = r;
    var pts = pegPoints(st, base, sp + 1, c);
    var othersCan = c < 31 && playable(hands[other], 31 - c);
    var iCan = c < 31 && !othersCan && playable(hands[who], 31 - c);
    var ends = !othersCan && !iCan;
    if (ends && c !== 31) pts++; // go, or last card
    score[who] += pts;
    if (score[who] >= WIN) v = sign * WIN_BONUS;
    else if (ends && !left[0] && !left[1]) v = 0;
    else {
      var next = ends ? (left[other] ? other : who) : othersCan ? other : who;
      v = solve(next, hands, left, ends ? sp + 1 : base, sp + 1, ends ? 0 : c, score, alpha - sign * pts, beta - sign * pts);
    }
    score[who] = was; hands[who][r]++; left[who]++;
    return v + sign * pts;
  }

  // The lowest value every card they still hold must have, going by when they said "Go".
  function floorFromGos(v) {
    var count = 0, prev = null, floor = 0;
    v.peg.history.forEach(function (h) {
      var val = Crib.valOf(h.c);
      if (count && (count + val > 31 || prev === v.you && h.by === v.you)) floor = Math.max(floor, 32 - count);
      count = count + val > 31 ? val : count + val;
      prev = h.by;
    });
    if (v.peg.count && prev === v.you) floor = Math.max(floor, 32 - v.peg.count);
    return floor;
  }

  function hardPlay(v, legal, rnd) {
    var me = v.you, opp = 1 - me, n = v.oppCount, i, k;
    var known = {}, theirs = [];
    v.hand.concat(v.tossed || [], [v.starter]).forEach(function (c) { known[c] = 1; });
    v.peg.history.forEach(function (h) { known[h.c] = 1; if (h.by === opp) theirs.push(h.c); });
    var floor = floorFromGos(v), pool = [];
    for (var c = 0; c < 52; c++) if (!known[c] && Crib.valOf(c) >= floor) pool.push(c);
    if (pool.length < n) return null;

    var mine = new Int8Array(13), theirsR, moves = [], seen = {};
    v.hand.forEach(function (x) { mine[x % 13]++; });
    legal.forEach(function (x) { if (!seen[x % 13]) { seen[x % 13] = 1; moves.push({ c: x, v: VAL[x % 13] * 0.01 }); } });
    if (moves.length === 1) return moves[0].c;
    var base = 0, sp = v.peg.stack.length;
    v.peg.stack.forEach(function (x, j) { st[j] = x % 13; });

    var samples = [0, 12, 30, 60, 60, 60, 40, 24, 16][Math.min(8, n + v.hand.length)];
    if (!n) samples = 1;
    for (i = 0; i < samples; i++) {
      // Imagine a hand they might hold. People keep good hands, so favour those.
      var pick = null, total = 0;
      for (k = 0; k < 4 && n; k++) {
        for (var d = 0; d < n; d++) {
          var j = d + Math.floor(rnd() * (pool.length - d)), t = pool[d];
          pool[d] = pool[j]; pool[j] = t;
        }
        var held = pool.slice(0, n), w = Math.exp(keepValue(theirs.concat(held)) * 0.35);
        total += w;
        if (rnd() * total < w) pick = held;
      }
      theirsR = new Int8Array(13);
      (pick || []).forEach(function (x) { theirsR[x % 13]++; });
      var hands = [mine, theirsR], left = [v.hand.length, n], score = [v.scores[me], v.scores[opp]];
      moves.forEach(function (m) {
        m.v += after(0, m.c % 13, hands, left, base, sp, v.peg.count, score, -999, 999) / samples;
      });
    }
    return best(moves).c;
  }

  function choosePlay(v, level, rnd) {
    var legal = v.hand.filter(function (c) { return v.peg.count + Crib.valOf(c) <= 31; });
    if (legal.length < 2) return legal[0];
    if (level === 'hard') {
      var c = hardPlay(v, legal, rnd);
      if (c !== null) return c;
    }
    if (level === 'easy' && rnd() < 0.55) return legal[Math.floor(rnd() * legal.length)];
    return best(legal.map(function (c) {
      var pts = Crib.scorePegging(v.peg.stack.concat([c])).pts, count = v.peg.count + Crib.valOf(c), s = pts * 10;
      if (level === 'medium') {
        if (count === 5 || count === 21) s -= 8;      // a ten-card would make 15 or 31
        if (count > 5 && count < 15) s -= 3;
        s += Crib.valOf(c) * 0.3;                     // save the small cards for later
      } else s += rnd();
      return { c: c, v: s };
    })).c;
  }

  /* The bot's action for this view, or null when it has nothing to do. */
  function choose(v, level, rnd) {
    rnd = rnd || Math.random;
    if (v.phase === 'discard' && !v.myDiscarded) return { t: 'discard', cards: chooseDiscard(v, level, rnd) };
    if (v.phase === 'cut' && v.dealer !== v.you) return { t: 'cut' };
    if (v.phase === 'peg' && v.peg.turn === v.you) return { t: 'play', card: choosePlay(v, level, rnd) };
    return null;
  }

  return { LEVELS: LEVELS, choose: choose, countHand: countHand, hardSplits: hardSplits, pairIndex: pairIndex, pegPoints: pegPoints, floorFromGos: floorFromGos };
})(typeof Crib !== 'undefined' ? Crib : require('./engine.js'));
if (typeof module !== 'undefined' && module.exports) module.exports = CribBot;
