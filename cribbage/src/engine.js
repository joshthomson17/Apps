/* Cribbage engine — pure game logic.
   Deterministic: every random choice comes from the generator state kept in G.rnd, so the same
   seed and the same actions in the same order always give an identical state. G is plain JSON.
   A caller with its own random source (rnd.int(n) -> 0..n-1) can pass that instead; then G.rnd
   is null and the source must be given to every apply().
   Cards are ints 0..51: rank = c % 13 (0=A .. 12=K), suit = (c / 13) | 0 (0=♠ 1=♥ 2=♦ 3=♣). */
var Crib = (function () {
  'use strict';

  var RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  var SUITS = ['♠', '♥', '♦', '♣'];
  var PROTO = 1;
  var WIN = 121;

  function rankOf(c) { return c % 13; }
  function suitOf(c) { return (c / 13) | 0; }
  function valOf(c) { return Math.min(rankOf(c) + 1, 10); }
  function nameOf(c) { return RANKS[rankOf(c)] + SUITS[suitOf(c)]; }

  /* ---------- randomness ---------- */

  // Turn a seed (string or number; omitted = unpredictable) into sfc32 generator state.
  function seedState(seed) {
    var st = [0, 0, 0, 0], i;
    if (seed === undefined || seed === null) {
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        var buf = crypto.getRandomValues(new Uint32Array(4));
        for (i = 0; i < 4; i++) st[i] = buf[i];
      } else {
        for (i = 0; i < 4; i++) st[i] = (Math.random() * 0x100000000) >>> 0;
      }
      return st;
    }
    seed = String(seed);
    for (i = 0; i < 4; i++) {
      var h = (0x811c9dc5 ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0;
      for (var j = 0; j < seed.length; j++) {
        h = Math.imul(h ^ seed.charCodeAt(j), 0x01000193);
        h ^= h >>> 15;
      }
      st[i] = h >>> 0;
    }
    for (i = 0; i < 16; i++) next32(st);
    return st;
  }

  function next32(st) {
    var t = (((st[0] + st[1]) >>> 0) + st[3]) >>> 0;
    st[3] = (st[3] + 1) >>> 0;
    st[0] = (st[1] ^ (st[1] >>> 9)) >>> 0;
    st[1] = (st[2] + (st[2] << 3)) >>> 0;
    st[2] = (((st[2] << 21) | (st[2] >>> 11)) + t) >>> 0;
    return t;
  }

  // Unbiased integer in 0..n-1.
  function rng(G, src, n) {
    if (src) return src.int(n);
    var st = G.rnd, lim = Math.floor(0x100000000 / n) * n, x;
    do { x = next32(st); } while (x >= lim);
    return x % n;
  }

  function shuffled(G, src) {
    var d = [];
    for (var i = 0; i < 52; i++) d.push(i);
    for (var j = 51; j > 0; j--) {
      var k = rng(G, src, j + 1);
      var t = d[j]; d[j] = d[k]; d[k] = t;
    }
    return d;
  }

  function sortHand(h) {
    h.sort(function (a, b) { return rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b); });
  }

  /* ---------- scoring ---------- */

  // Score the tail of the current pegging pile after a play. stack: array of card ints.
  function scorePegging(stack) {
    var items = [];
    var count = 0;
    for (var i = 0; i < stack.length; i++) count += valOf(stack[i]);
    if (count === 15) items.push({ label: 'Fifteen', pts: 2 });
    if (count === 31) items.push({ label: 'Thirty-one', pts: 2 });

    var n = stack.length;
    var same = 1;
    while (same < n && rankOf(stack[n - 1 - same]) === rankOf(stack[n - 1])) same++;
    if (same === 2) items.push({ label: 'Pair', pts: 2 });
    else if (same === 3) items.push({ label: 'Pair royal', pts: 6 });
    else if (same >= 4) items.push({ label: 'Double pair royal', pts: 12 });

    for (var len = Math.min(7, n); len >= 3; len--) {
      var tail = stack.slice(n - len).map(rankOf);
      var seen = {}, lo = 99, hi = -1, ok = true;
      for (var t = 0; t < tail.length; t++) {
        if (seen[tail[t]]) { ok = false; break; }
        seen[tail[t]] = 1;
        if (tail[t] < lo) lo = tail[t];
        if (tail[t] > hi) hi = tail[t];
      }
      if (ok && hi - lo === len - 1) {
        items.push({ label: 'Run of ' + len, pts: len });
        break;
      }
    }
    var pts = 0;
    for (var p = 0; p < items.length; p++) pts += items[p].pts;
    return { pts: pts, items: items, count: count };
  }

  // Full hand/crib count at the show. hand: 4 cards, starter: 1 card.
  function scoreHand(hand, starter, isCrib) {
    var items = [];
    var all = hand.concat([starter]);

    // Fifteens — every subset of the five cards summing to 15.
    for (var mask = 3; mask < 32; mask++) {
      var sum = 0, cards = [];
      for (var b = 0; b < 5; b++) {
        if (mask & (1 << b)) { sum += valOf(all[b]); cards.push(all[b]); }
      }
      if (sum === 15) items.push({ label: 'Fifteen', pts: 2, cards: cards });
    }

    // Pairs.
    for (var i = 0; i < 5; i++) {
      for (var j = i + 1; j < 5; j++) {
        if (rankOf(all[i]) === rankOf(all[j])) {
          items.push({ label: 'Pair', pts: 2, cards: [all[i], all[j]] });
        }
      }
    }

    // Runs — maximal consecutive rank chains, multiplied by duplicates.
    var byRank = {};
    all.forEach(function (c) { (byRank[rankOf(c)] = byRank[rankOf(c)] || []).push(c); });
    var r = 0;
    while (r < 13) {
      if (!byRank[r]) { r++; continue; }
      var end = r;
      while (end + 1 < 13 && byRank[end + 1]) end++;
      var len = end - r + 1;
      if (len >= 3) {
        var combos = [[]];
        for (var q = r; q <= end; q++) {
          var next = [];
          combos.forEach(function (combo) {
            byRank[q].forEach(function (card) { next.push(combo.concat([card])); });
          });
          combos = next;
        }
        combos.forEach(function (combo) {
          items.push({ label: 'Run of ' + len, pts: len, cards: combo });
        });
      }
      r = end + 1;
    }

    // Flush — 4 in hand (not crib), 5 with starter; crib needs all five.
    var s0 = suitOf(hand[0]);
    var handFlush = hand.every(function (c) { return suitOf(c) === s0; });
    if (handFlush) {
      if (suitOf(starter) === s0) {
        items.push({ label: 'Five-card flush', pts: 5, cards: all.slice() });
      } else if (!isCrib) {
        items.push({ label: 'Flush', pts: 4, cards: hand.slice() });
      }
    }

    // His nobs — jack in hand matching the starter's suit.
    for (var k = 0; k < 4; k++) {
      if (rankOf(hand[k]) === 10 && suitOf(hand[k]) === suitOf(starter)) {
        items.push({ label: 'His nobs', pts: 1, cards: [hand[k], starter] });
      }
    }

    var total = 0;
    items.forEach(function (it) { total += it.pts; });
    return { total: total, items: items };
  }

  /* ---------- game state ---------- */

  // seed: string or number, or omitted for an unpredictable game, or a random source.
  function createGame(names, seed) {
    var src = seed && typeof seed.int === 'function' ? seed : null;
    return newGame(names, src ? null : seedState(seed), src);
  }

  function newGame(names, rnd, src) {
    var G = {
      rnd: rnd,
      phase: 'cut4deal',
      round: 0,
      dealer: null,
      scores: [0, 0],
      backs: [0, 0],
      names: names || ['Player 1', 'Player 2'],
      deck: [], hands: [[], []], kept: [[], []], tossed: [[], []], crib: [], discarded: [0, 0],
      starter: null,
      cut4: null,
      peg: null,
      show: null,
      ev: [], evId: 0,
      winner: null
    };
    // Cut for deal: low card deals; redraw on ties.
    var a, b;
    do {
      var d = shuffled(G, src);
      a = d[0]; b = d[1];
    } while (rankOf(a) === rankOf(b));
    G.cut4 = [a, b];
    G.dealer = rankOf(a) < rankOf(b) ? 0 : 1;
    event(G, G.dealer, 0, 'cuts low card — deals first', 'info');
    return G;
  }

  function event(G, seat, pts, label, kind) {
    G.ev.push({ id: ++G.evId, seat: seat, pts: pts, label: label, kind: kind || 'score' });
    if (G.ev.length > 12) G.ev.shift();
  }

  function award(G, seat, pts, label) {
    if (pts <= 0) { event(G, seat, 0, label, 'zero'); return; }
    if (G.winner !== null) return;
    G.backs[seat] = G.scores[seat];
    G.scores[seat] += pts;
    event(G, seat, pts, label, 'score');
    if (G.scores[seat] >= WIN) {
      G.scores[seat] = WIN;
      G.winner = seat;
      G.phase = 'over';
      event(G, seat, 0, 'wins the game!', 'win');
    }
  }

  function startRound(G, src) {
    G.round++;
    if (G.round > 1) G.dealer = 1 - G.dealer;
    G.deck = shuffled(G, src);
    G.hands = [[], []];
    G.kept = [[], []];
    G.tossed = [[], []];
    G.crib = [];
    G.discarded = [0, 0];
    G.starter = null;
    G.peg = null;
    G.show = null;
    var pone = 1 - G.dealer;
    for (var i = 0; i < 6; i++) {
      G.hands[pone].push(G.deck.pop());
      G.hands[G.dealer].push(G.deck.pop());
    }
    sortHand(G.hands[0]);
    sortHand(G.hands[1]);
    G.phase = 'discard';
    event(G, G.dealer, 0, 'deals round ' + G.round, 'info');
  }

  function hasPlayable(G, seat) {
    for (var i = 0; i < G.hands[seat].length; i++) {
      if (G.peg.count + valOf(G.hands[seat][i]) <= 31) return true;
    }
    return false;
  }

  function endSubround(G, thirtyOne) {
    var last = G.peg.lastPlayer;
    var empty = G.hands[0].length === 0 && G.hands[1].length === 0;
    if (!thirtyOne) award(G, last, 1, empty ? 'Last card' : 'Go');
    if (G.winner !== null) return;
    G.peg.stack = [];
    G.peg.count = 0;
    G.peg.goAnnounced = false;
    if (empty) { beginShow(G); return; }
    var other = 1 - last;
    G.peg.turn = G.hands[other].length ? other : last;
  }

  function beginShow(G) {
    var pone = 1 - G.dealer;
    var reveals = [
      { who: pone, kind: 'hand', cards: G.kept[pone].slice(), starter: G.starter, score: scoreHand(G.kept[pone], G.starter, false) },
      { who: G.dealer, kind: 'hand', cards: G.kept[G.dealer].slice(), starter: G.starter, score: scoreHand(G.kept[G.dealer], G.starter, false) },
      { who: G.dealer, kind: 'crib', cards: G.crib.slice().sort(function (a, b) { return rankOf(a) - rankOf(b); }), starter: G.starter, score: scoreHand(G.crib, G.starter, true) }
    ];
    G.show = { step: 0, reveals: reveals };
    G.phase = 'show';
    awardReveal(G, 0);
  }

  function awardReveal(G, step) {
    var rv = G.show.reveals[step];
    var what = rv.kind === 'crib' ? 'the crib' : 'their hand';
    if (rv.score.total > 0) award(G, rv.who, rv.score.total, rv.kind === 'crib' ? 'Crib' : 'Hand');
    else event(G, rv.who, 0, 'scores nothing with ' + what, 'zero');
  }

  function stepKey(G) {
    return G.phase + ':' + G.round + ':' + (G.show ? G.show.step : '-');
  }

  /* Apply an action from a seat. Returns {ok} or {ok:false, err}. Mutates G. src: see above. */
  function apply(G, seat, a, src) {
    if (!a || typeof a !== 'object') return { ok: false, err: 'bad action' };
    switch (a.t) {

      case 'begin': // leave the cut-for-deal splash
        if (G.phase !== 'cut4deal') return { ok: false, err: 'phase' };
        startRound(G, src);
        return { ok: true };

      case 'discard': {
        if (G.phase !== 'discard') return { ok: false, err: 'phase' };
        if (G.discarded[seat]) return { ok: false, err: 'already discarded' };
        var cards = a.cards;
        if (!Array.isArray(cards) || cards.length !== 2 || cards[0] === cards[1]) return { ok: false, err: 'pick 2' };
        var hand = G.hands[seat];
        if (cards.some(function (c) { return hand.indexOf(c) < 0; })) return { ok: false, err: 'not yours' };
        G.hands[seat] = hand.filter(function (c) { return cards.indexOf(c) < 0; });
        G.crib.push(cards[0], cards[1]);
        G.tossed[seat] = [cards[0], cards[1]];
        G.discarded[seat] = 2;
        if (G.discarded[0] && G.discarded[1]) {
          G.kept = [G.hands[0].slice(), G.hands[1].slice()];
          G.phase = 'cut';
        }
        return { ok: true };
      }

      case 'cut': {
        if (G.phase !== 'cut') return { ok: false, err: 'phase' };
        if (seat !== 1 - G.dealer) return { ok: false, err: 'dealer cannot cut' };
        var at = 1 + rng(G, src, G.deck.length - 2);
        G.starter = G.deck.splice(at, 1)[0];
        event(G, seat, 0, 'cuts the deck', 'info');
        if (rankOf(G.starter) === 10) award(G, G.dealer, 2, 'His heels');
        if (G.winner !== null) return { ok: true };
        G.peg = { stack: [], count: 0, history: [], turn: 1 - G.dealer, lastPlayer: null, goAnnounced: false };
        G.phase = 'peg';
        return { ok: true };
      }

      case 'play': {
        if (G.phase !== 'peg') return { ok: false, err: 'phase' };
        if (seat !== G.peg.turn) return { ok: false, err: 'not your turn' };
        var c = a.card;
        var idx = G.hands[seat].indexOf(c);
        if (idx < 0) return { ok: false, err: 'not yours' };
        if (G.peg.count + valOf(c) > 31) return { ok: false, err: 'too high' };

        G.hands[seat].splice(idx, 1);
        G.peg.stack.push(c);
        G.peg.history.push({ c: c, by: seat });
        G.peg.count += valOf(c);
        G.peg.lastPlayer = seat;

        var sc = scorePegging(G.peg.stack);
        if (sc.pts > 0) {
          award(G, seat, sc.pts, sc.items.map(function (it) { return it.label; }).join(' + '));
          if (G.winner !== null) return { ok: true };
        }

        if (G.peg.count === 31) { endSubround(G, true); return { ok: true }; }

        var other = 1 - seat;
        var canOther = hasPlayable(G, other);
        var canMe = hasPlayable(G, seat);
        if (canOther) {
          G.peg.turn = other;
        } else if (canMe) {
          if (!G.peg.goAnnounced && G.hands[other].length > 0) {
            event(G, other, 0, 'says "Go"', 'go');
            G.peg.goAnnounced = true;
          }
          G.peg.turn = seat;
        } else {
          endSubround(G, false);
        }
        return { ok: true };
      }

      case 'next': { // advance the show (or start next round); k guards double-taps
        if (a.k !== stepKey(G)) return { ok: false, err: 'stale' };
        if (G.phase !== 'show') return { ok: false, err: 'phase' };
        if (G.show.step < 2) {
          G.show.step++;
          awardReveal(G, G.show.step);
        } else {
          startRound(G, src);
        }
        return { ok: true };
      }

      case 'rematch': {
        if (G.phase !== 'over') return { ok: false, err: 'phase' };
        var loser = 1 - G.winner;
        var fresh = newGame(G.names, G.rnd, src);
        // Loser of the last game deals first in the rematch (customary consolation).
        fresh.dealer = loser;
        fresh.cut4 = null;
        fresh.ev = [];
        fresh.evId = G.evId; // keep toast ids monotonic across games
        startRound(fresh, src);
        for (var k in fresh) if (fresh.hasOwnProperty(k)) G[k] = fresh[k];
        return { ok: true };
      }
    }
    return { ok: false, err: 'unknown action' };
  }

  /* Perspective view for one seat — everything the client may know, nothing more. */
  function viewFor(G, seat) {
    var other = 1 - seat;
    var v = {
      proto: PROTO,
      phase: G.phase,
      round: G.round,
      you: seat,
      dealer: G.dealer,
      scores: G.scores.slice(),
      backs: G.backs.slice(),
      names: G.names.slice(),
      winner: G.winner,
      stepKey: stepKey(G),
      hand: G.hands[seat].slice(),
      oppCount: G.hands[other].length,
      tossed: G.tossed[seat].slice(), // the two cards you put in the crib
      myDiscarded: G.discarded[seat] > 0,
      oppDiscarded: G.discarded[other] > 0,
      cribCount: G.crib.length,
      deckCount: G.deck.length,
      starter: G.starter,
      cut4: G.cut4,
      ev: G.ev.slice(-8)
    };
    if (G.peg) {
      v.peg = {
        stack: G.peg.stack.slice(),
        count: G.peg.count,
        turn: G.peg.turn,
        history: G.peg.history.slice()
      };
    }
    if (G.show) {
      v.show = { step: G.show.step, reveals: G.show.reveals.slice(0, G.show.step + 1) };
    }
    return v;
  }

  return {
    PROTO: PROTO, WIN: WIN,
    RANKS: RANKS, SUITS: SUITS,
    rankOf: rankOf, suitOf: suitOf, valOf: valOf, nameOf: nameOf,
    scorePegging: scorePegging, scoreHand: scoreHand,
    createGame: createGame, startRound: startRound, apply: apply, viewFor: viewFor,
    stepKey: stepKey
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Crib;
