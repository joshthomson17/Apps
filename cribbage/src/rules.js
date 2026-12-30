/* Two-player cribbage as shared/room.js wants it: pure functions over engine.js.
   Only choices are moves: {t: 'discard', cards} and {t: 'play', card}. Everything else (the first
   deal, the starter cut, Go, counting the hands, the next deal) happens inside the move before it,
   so the game never waits for someone to tap Continue.

   State: {G, mark, marks}. G is the game as it stands. mark is a snapshot of the last moment worth
   showing at each player's own pace (the cut for deal, the show, the end), marks counts them. */
var CribRules = (function (Crib) {
  'use strict';

  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function must(r) { if (!r.ok) throw new Error(r.err); }

  function init(cfg, n, rnd) {
    if (n !== 2) throw new Error('cribbage is for two');
    var G = Crib.createGame(null, rnd), mark = clone(G);
    must(Crib.apply(G, 0, { t: 'begin' }, rnd));
    return { G: G, mark: mark, marks: 1 };
  }

  // Both players choose their discards at once, but they are recorded non-dealer first.
  function turn(S) {
    var G = S.G, pone = 1 - G.dealer;
    if (G.phase === 'over') return -1;
    if (G.phase === 'discard') return G.discarded[pone] ? G.dealer : pone;
    return G.peg.turn;
  }

  function apply(S, i, move, rnd) {
    if (!move || (move.t !== 'discard' && move.t !== 'play')) throw new Error('not a move');
    if (i !== turn(S)) throw new Error('not your turn');
    var G = clone(S.G), mark = S.mark, marks = S.marks;
    must(Crib.apply(G, i, move, rnd));
    if (G.phase === 'cut') must(Crib.apply(G, 1 - G.dealer, { t: 'cut' }, rnd));
    if (G.phase === 'show' || G.phase === 'over') { mark = clone(G); marks++; }
    while (G.phase === 'show') must(Crib.apply(G, 0, { t: 'next', k: Crib.stepKey(G) }, rnd));
    return { G: G, mark: mark, marks: marks };
  }

  function winners(S) { return S.G.winner === null ? [] : [S.G.winner]; }

  return { init: init, turn: turn, apply: apply, winners: winners };
})(typeof Crib !== 'undefined' ? Crib : require('./engine.js'));
if (typeof module !== 'undefined' && module.exports) module.exports = CribRules;
