/* Rules for a game between friends, in the shape shared/room.js wants. Pure: a state is
   never changed, and every phone gets the same result from the same moves.

   Moves: {t: 'play', p: [[square, letter, blank], ...]}, {t: 'swap', l: [letter, ...]}, {t: 'pass'}.
   State: {n, board, racks, bag, scores, t: whose turn, dry, gone, log, last, over}.
     dry   turns in a row that someone took and scored nothing
     gone  who was passed over last time round because they were away
     last  squares of the latest word
     over  null, or {out: who used their last tile or -1, adj: [points added or taken at the end]}

   The word list is loaded once with ScrabbleRules.use(dictionary, id) before any game is opened. */
var ScrabbleRules = (function () {
  'use strict';
  var E = typeof Scrabble !== 'undefined' ? Scrabble : require('./engine.js');
  var VERSION = 1; // raise when a rule changes, so phones on different versions don't drift apart
  var dict = null, words = '';
  var api = { onMismatch: null, idle: 300000 }; // a word can take a while: five minutes before anyone may be hurried along

  api.use = function (d, id) { dict = d; words = id; };
  api.cfg = function () { return { v: VERSION, words: words }; };
  api.has = function (w) { return dict.has(w); };

  api.init = function (cfg, n, rnd) {
    if (!dict) throw new Error('The word list has not loaded.');
    if (!cfg || cfg.v !== VERSION || cfg.words !== words) { if (api.onMismatch) api.onMismatch(); throw new Error('A different version of the game.'); }
    if (!(n >= 2 && n <= 4)) throw new Error('Two to four players.');
    var bag = E.newBag(rnd), racks = [], zero = [], here = [];
    for (var i = 0; i < n; i++) { racks.push(E.draw(bag, 7)); zero.push(0); here.push(0); }
    return { n: n, board: new Array(225).fill(null), racks: racks, bag: bag, scores: zero, t: 0, dry: 0, gone: here, log: [], last: [], over: null };
  };

  api.turn = function (S) { return S.over ? -1 : S.t; };
  api.skip = function () { return { t: 'skip' }; };
  api.winners = function (S) { var top = Math.max.apply(null, S.scores); return S.scores.map(function (v, i) { return i; }).filter(function (i) { return S.scores[i] === top; }); };

  /* Work a play out without making it. Throws with something a player can act on. */
  api.look = function (S, p) {
    if (!Array.isArray(p) || !p.length || p.length > 7) throw new Error('Place some tiles first.');
    var placed = p.map(function (x) {
      if (!Array.isArray(x) || !Number.isInteger(x[0]) || x[0] < 0 || x[0] > 224 || typeof x[1] !== 'string' || !/^[A-Z]$/.test(x[1])) throw new Error('That is not a tile.');
      return { index: x[0], letter: x[1], blank: !!x[2] };
    });
    var v = E.validatePlacement(S.board, placed);
    if (!v.ok) throw new Error(v.error);
    var sc = E.scorePlacement(S.board, placed, v.horizontal);
    if (!sc.words.length) throw new Error('A word needs at least two letters.');
    var bad = sc.words.map(function (w) { return w.word; }).filter(function (w) { return !dict.has(w); });
    if (bad.length) throw new Error(bad.length === 1 ? bad[0] + ' isn’t in the dictionary' : bad.join(', ') + ' aren’t in the dictionary');
    return { placed: placed, words: sc.words.map(function (w) { return w.word; }), score: sc.score, bingo: sc.bingo };
  };

  function take(rack, letters) { // -> the rack without these
    var left = rack.slice();
    letters.forEach(function (l) { var k = left.indexOf(l); if (k < 0) throw new Error('That tile isn’t on the rack.'); left.splice(k, 1); });
    return left;
  }

  api.apply = function (S, i, m, rnd) {
    if (S.over || i !== S.t) throw new Error('It isn’t their turn.');
    if (!m || typeof m !== 'object') throw new Error('That is not a move.');
    var N = { n: S.n, board: S.board, racks: S.racks.slice(), bag: S.bag.slice(), scores: S.scores.slice(), t: (i + 1) % S.n, dry: S.dry, gone: S.gone.slice(), log: S.log, last: S.last, over: null };
    var e = { i: i, kind: m.t, score: 0 };
    N.gone[i] = m.t === 'skip' ? 1 : 0;
    if (m.t === 'play') {
      var k = api.look(S, m.p), rack = take(S.racks[i], k.placed.map(function (p) { return p.blank ? '?' : p.letter; }));
      N.board = S.board.slice();
      k.placed.forEach(function (p) { N.board[p.index] = { letter: p.letter, blank: p.blank }; });
      N.racks[i] = rack.concat(E.draw(N.bag, 7 - rack.length));
      N.scores[i] += k.score;
      N.last = k.placed.map(function (p) { return p.index; });
      e.main = k.words[0]; e.words = k.words; e.score = k.score; e.bingo = k.bingo;
    } else if (m.t === 'swap') {
      if (S.bag.length < 7) throw new Error('There are too few tiles left to swap.');
      if (!Array.isArray(m.l) || !m.l.length || m.l.length > 7) throw new Error('Pick some tiles to swap.');
      var keep = take(S.racks[i], m.l);
      N.racks[i] = keep.concat(E.draw(N.bag, m.l.length));
      N.bag = E.shuffle(N.bag.concat(m.l), rnd);
      e.n = m.l.length;
    } else if (m.t !== 'pass' && m.t !== 'skip') throw new Error('That is not a move.');
    N.log = S.log.concat([e]);
    // Six turns in a row without a point ends it (two each if more are playing). Being
    // skipped while away is not a turn, so it never brings the end any closer.
    if (m.t !== 'skip') N.dry = e.score > 0 ? 0 : S.dry + 1;
    var here = N.gone.filter(function (g) { return !g; }).length;
    if (!N.racks[i].length && !N.bag.length) finish(N, i);
    else if (m.t !== 'skip' && N.dry >= Math.max(6, 2 * here)) finish(N, -1);
    return N;
  };

  function finish(N, out) {
    var left = N.racks.map(function (r) { return r.reduce(function (s, l) { return s + E.LETTER_VALUES[l]; }, 0); });
    var all = left.reduce(function (a, b) { return a + b; }, 0);
    var adj = left.map(function (v, i) { return i === out ? all : 0 - v; });
    N.scores = N.scores.map(function (v, i) { return v + adj[i]; });
    N.over = { out: out, adj: adj };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
