/* No-limit Texas Hold'em rules engine. Pure and deterministic: every peer folds
   the same agreed log through apply() and must land on byte-identical state.
   No clocks, no randomness, no I/O, and no hidden cards - card values only ever
   enter through a `settle` entry once the table has collectively opened them. */
var Engine = (function () {
  'use strict';

  var MAX_SEATS = 8;
  var RANKS = '23456789TJQKA';
  var STEADY = [1, 2, 3, 5, 8, 12, 20, 30, 50, 80, 120, 200, 300, 500];

  /* ---------- hand evaluation ---------- */
  function rankOf(c) { return c % 13; }        // 0 = deuce ... 12 = ace
  function suitOf(c) { return (c / 13) | 0; }  // 0 spades, 1 hearts, 2 clubs, 3 diamonds

  function straightHigh(mask) { // mask bit r = rank present; returns high rank or -1
    for (var h = 12; h >= 4; h--) if (((mask >> (h - 4)) & 31) === 31) return h;
    if ((mask & 0x100f) === 0x100f) return 3; // the wheel, A-2-3-4-5
    return -1;
  }
  /* Best five from up to seven cards. Returns [category, tiebreak...]; compare with cmp(). */
  function evaluate(cards) {
    var cnt = new Array(13).fill(0), suits = [0, 0, 0, 0], masks = [0, 0, 0, 0], all = 0, i;
    for (i = 0; i < cards.length; i++) {
      var r = rankOf(cards[i]), s = suitOf(cards[i]);
      cnt[r]++; suits[s]++; masks[s] |= 1 << r; all |= 1 << r;
    }
    var fl = -1;
    for (i = 0; i < 4; i++) if (suits[i] >= 5) fl = i;
    if (fl >= 0) {
      var sf = straightHigh(masks[fl]);
      if (sf >= 0) return [8, sf];
    }
    var quads = [], trips = [], pairs = [], ones = [];
    for (i = 12; i >= 0; i--) {
      if (cnt[i] === 4) quads.push(i);
      else if (cnt[i] === 3) trips.push(i);
      else if (cnt[i] === 2) pairs.push(i);
      else if (cnt[i] === 1) ones.push(i);
    }
    var top = function (n, except) {
      var o = [];
      for (var r2 = 12; r2 >= 0 && o.length < n; r2--) if (cnt[r2] && except.indexOf(r2) < 0) o.push(r2);
      return o;
    };
    if (quads.length) return [7, quads[0]].concat(top(1, [quads[0]]));
    if (trips.length && (trips.length > 1 || pairs.length)) {
      return [6, trips[0], Math.max(trips.length > 1 ? trips[1] : -1, pairs.length ? pairs[0] : -1)];
    }
    if (fl >= 0) {
      var f = [5];
      for (i = 12; i >= 0 && f.length < 6; i--) if (masks[fl] & (1 << i)) f.push(i);
      return f;
    }
    var st = straightHigh(all);
    if (st >= 0) return [4, st];
    if (trips.length) return [3, trips[0]].concat(top(2, [trips[0]]));
    if (pairs.length > 1) return [2, pairs[0], pairs[1]].concat(top(1, [pairs[0], pairs[1]]));
    if (pairs.length) return [1, pairs[0]].concat(top(3, [pairs[0]]));
    return [0].concat(ones.slice(0, 5));
  }
  function cmp(a, b) {
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var d = (a[i] === undefined ? -1 : a[i]) - (b[i] === undefined ? -1 : b[i]);
      if (d) return d;
    }
    return 0;
  }
  var ONE = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
  function plural(r) { return r === 4 ? 'Sixes' : ONE[r] + 's'; }
  function describe(e) {
    switch (e[0]) {
      case 8: return e[1] === 12 ? 'Royal flush' : 'Straight flush, ' + ONE[e[1]] + ' high';
      case 7: return 'Four ' + plural(e[1]);
      case 6: return 'Full house, ' + plural(e[1]) + ' over ' + plural(e[2]);
      case 5: return 'Flush, ' + ONE[e[1]] + ' high';
      case 4: return 'Straight, ' + ONE[e[1]] + ' high';
      case 3: return 'Three ' + plural(e[1]);
      case 2: return 'Two pair, ' + plural(e[1]) + ' and ' + plural(e[2]);
      case 1: return 'Pair of ' + plural(e[1]);
      default: return ONE[e[1]] + ' high';
    }
  }

  /* ---------- table helpers ---------- */
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function fail(m) { throw new Error(m); }
  function majority(n) { return Math.floor(n / 2) + 1; }

  function indexOfId(S, id) {
    for (var i = 0; i < S.members.length; i++) if (S.members[i].id === id) return i;
    return -1;
  }
  /* The electorate: members whose app is currently counted on to vote. */
  function voters(S) {
    var o = [];
    S.members.forEach(function (m, i) { if (m.on && !m.left) o.push(i); });
    return o;
  }
  function quorum(S) { return majority(voters(S).length); }
  function eligible(S) {
    var o = [];
    S.members.forEach(function (m, i) { if (m.on && !m.left && m.stack > 0 && (S.cfg.tour ? !m.hold : !m.sit)) o.push(i); });
    return o.sort(function (a, b) { return S.members[a].seat - S.members[b].seat; });
  }
  /* ---------- tournaments ----------
     One stack each, no way back in, blinds only go up. Entry closes when the first
     hand is dealt. Idle players are still dealt in, on a short clock, so nobody can
     fold their way up the table by sitting out. */
  function closed(S) { return !!S.cfg.tour && S.hn > 0; }
  function surviving(S) {
    var o = [];
    S.members.forEach(function (m, i) { if (!m.left && !m.place) o.push(i); });
    return o;
  }
  function champion(S) { // member index, or -1 while it's still being played
    if (S.cfg.tour) for (var i = 0; i < S.members.length; i++) if (S.members[i].place === 1) return i;
    return -1;
  }
  /* Beaten, with no way back into this game, so there's no harm in letting them watch every hand
     face up. Someone who arrived late was never in it and doesn't count: that could be a player's second phone. */
  function out(S, i) {
    var m = S.members[i];
    return !!m && !m.left && m.stack === 0 && m.buy > 0 && rosterIdx(S, i) < 0 && (S.cfg.tour ? m.place > 1 : !S.cfg.rebuy);
  }
  function rank(S) { // hand out finishing places as players go out
    if (!closed(S) || live(S)) return;
    var bust = surviving(S).filter(function (i) { return S.members[i].stack === 0; });
    var paid = function (i) { var r = rosterIdx(S, i); return r < 0 ? 0 : S.hand.r[r].tot; }; // out in the same hand: the bigger stack finishes higher
    var rest = surviving(S).length - bust.length;
    bust.forEach(function (i) { S.members[i].place = rest + 1 + bust.filter(function (j) { return paid(j) > paid(i); }).length; });
    var left = surviving(S);
    if (left.length === 1) S.members[left[0]].place = 1;
  }
  function live(S) { return !!S.hand && S.hand.phase !== 'done'; }
  /* How many key-holders must cooperate to open a card. */
  function threshold(S) { return majority(S.hand.r.length); }
  /* Seats in this hand whose app is still at the table and can help open cards. */
  function helpers(S) {
    return S.hand.r.filter(function (p) { var m = S.members[p.m]; return m.on && !m.left; }).length;
  }
  function blindsFor(S, hn) {
    var c = S.cfg, step = c.up > 0 ? Math.floor((hn - 1) / c.up) : 0, x = 1;
    if (!c.dbl) x = STEADY[Math.min(STEADY.length - 1, step)];
    else while (step-- > 0 && c.bb * x * 2 <= c.stack * (c.tour ? 10 : 1)) x *= 2; // stops only when a blind is as big as the stacks
    return [c.sb * x, c.bb * x];
  }
  function pot(S) { return S.hand ? S.hand.r.reduce(function (a, p) { return a + p.tot; }, 0) : 0; }
  function chips(S) {
    return S.members.reduce(function (a, m) { return a + m.stack; }, 0) + (live(S) ? pot(S) : 0);
  }

  function normCfg(c) {
    c = c || {};
    var int = function (v, d, lo, hi) { v = Math.round(Number(v)); return v >= lo && v <= hi ? v : d; };
    var bb = int(c.bb, 10, 2, 1e6);
    var o = {
      stack: int(c.stack, 1000, 2, 1e9),
      sb: int(c.sb, Math.max(1, Math.floor(bb / 2)), 1, bb),
      bb: bb,
      turn: int(c.turn, 30, 0, 600),   // seconds; 0 = no clock
      up: int(c.up, 0, 0, 1000),       // raise the blinds every N hands; 0 = never
      rebuy: c.rebuy === false ? false : true
    };
    if (c.dbl) o.dbl = true;           // fast: they double each time, instead of going up steadily
    if (c.tour) { o.tour = true; o.rebuy = false; o.up = o.up || 10; }
    return o;
  }
  function cleanName(n) {
    n = String(n === undefined || n === null ? '' : n).replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
    return Array.from(n).slice(0, 14).join('') || 'Player';
  }

  function newMember(S, id, name, n) {
    return { id: id, name: cleanName(name), seat: -1, stack: S.cfg.stack, on: true, sit: false, left: false, to: 0, buy: S.cfg.stack, rq: n || 0 };
  }
  function freeSeat(S) {
    var used = {};
    S.members.forEach(function (m) { if (!m.left && m.seat >= 0) used[m.seat] = 1; });
    for (var i = 0; i < MAX_SEATS; i++) if (!used[i]) return i;
    return -1;
  }
  function genesis(cfg, id, name) {
    var S = { v: 1, cfg: normCfg(cfg), seq: 0, w: 0, members: [], run: false, hn: 0, btn: -1, fk: '', hand: null };
    var m = newMember(S, id, name, 0);
    m.seat = 0;
    S.members.push(m);
    return S;
  }

  /* ---------- the betting round ---------- */
  function openers(h) { return h.r.filter(function (p) { return !p.f; }); }
  function canAct(p) { return !p.f && !p.ai; }

  function put(S, p, amount) {
    var m = S.members[p.m];
    amount = Math.min(amount, m.stack);
    m.stack -= amount; p.bet += amount; p.tot += amount;
    if (m.stack === 0) p.ai = true;
    return amount;
  }
  function needsTurn(h, i) {
    var p = h.r[i];
    if (!canAct(p)) return false;
    var others = h.r.filter(function (q, j) { return j !== i && canAct(q); });
    if (!others.length) {
      // Nobody left to bet against: only act if there is a real bet still to call.
      var top = 0;
      h.r.forEach(function (q, j) { if (j !== i && !q.f && q.bet > top) top = q.bet; });
      return p.bet < top;
    }
    return !p.ac || p.bet < h.cur;
  }
  function advance(S, from) {
    var h = S.hand, n = h.r.length;
    if (openers(h).length === 1) return winByFold(S);
    for (var k = 1; k <= n; k++) {
      var i = (from + k) % n;
      if (needsTurn(h, i)) { h.turn = i; return; }
    }
    nextStreet(S);
  }
  var NEXT = { pre: 'flop', flop: 'turn', turn: 'river', river: 'show' };
  function nextStreet(S) {
    var h = S.hand;
    h.r.forEach(function (p) { p.bet = 0; p.ac = false; });
    h.cur = 0; h.minr = h.bb; h.turn = -1;
    var street = NEXT[h.phase];
    var actors = h.r.filter(canAct).length;
    if (street === 'show' || actors <= 1) {
      if (street !== 'show') h.run = h.phase; // all-in: the rest of the board runs out from here
      h.phase = 'show';
      return;
    }
    h.phase = street;
    var n = h.r.length;
    var first = n === 2 ? 1 : 0; // heads-up the button is the small blind and acts last after the flop
    for (var k = 0; k < n; k++) {
      var i = (first + k) % n;
      if (canAct(h.r[i])) { h.turn = i; return; }
    }
  }
  function winByFold(S) {
    var h = S.hand, total = pot(S), w = -1, second = 0;
    h.r.forEach(function (p, i) { if (!p.f) w = i; });
    h.r.forEach(function (p, i) { if (i !== w && p.tot > second) second = p.tot; });
    var back = Math.max(0, h.r[w].tot - second); // uncalled part of the last bet is not "won"
    S.members[h.r[w].m].stack += total;
    h.res = { t: 'fold', win: [[w, total - back]] };
    h.phase = 'done'; h.turn = -1;
  }

  /* Side pots, odd chips and uncalled bets. holes = {rosterIdx: [c, c]}. */
  function payouts(h, board, holes) {
    var n = h.r.length, score = {}, i;
    var alive = [];
    for (i = 0; i < n; i++) if (!h.r[i].f) { alive.push(i); score[i] = evaluate(board.concat(holes[i])); }
    var levels = alive.map(function (j) { return h.r[j].tot; })
      .sort(function (a, b) { return a - b; })
      .filter(function (v, k, arr) { return k === 0 || v !== arr[k - 1]; });
    var win = {}, back = {}, pots = [], prev = 0;
    levels.forEach(function (lv, k) {
      var last = k === levels.length - 1, size = 0;
      h.r.forEach(function (p) {
        size += Math.max(0, (last ? p.tot : Math.min(p.tot, lv)) - prev);
      });
      var inIt = alive.filter(function (j) { return h.r[j].tot >= lv; });
      var called = h.r.some(function (p, j) { return p.tot > prev && inIt.indexOf(j) < 0; });
      if (inIt.length === 1 && !called) { back[inIt[0]] = (back[inIt[0]] || 0) + size; prev = lv; return; }
      var best = null;
      inIt.forEach(function (j) { if (!best || cmp(score[j], best) > 0) best = score[j]; });
      var winners = inIt.filter(function (j) { return cmp(score[j], best) === 0; });
      // Odd chips go to the first winner left of the button.
      if (n === 2) winners.sort(function (a, b) { return b - a; });
      var each = Math.floor(size / winners.length), odd = size - each * winners.length;
      winners.forEach(function (j, q) { win[j] = (win[j] || 0) + each + (q < odd ? 1 : 0); });
      pots.push([size, winners]);
      prev = lv;
    });
    return { win: win, back: back, pots: pots, score: score };
  }

  /* ---------- hand lifecycle ---------- */
  function startHand(S, hid, dk) { // dk names the deck, which may have been prepared before the hand began
    var el = eligible(S);
    if (!S.run) fail('table is paused');
    if (live(S)) fail('hand in progress');
    if (el.length < 2) fail('need two players');
    var prev = S.btn, b = 0, i;
    for (i = 0; i < el.length; i++) if (S.members[el[i]].seat > prev) { b = i; break; }
    S.btn = S.members[el[b]].seat;
    S.hn++;
    var order = [], n = el.length;
    for (i = 0; i < n; i++) order.push(el[(b + (n === 2 ? 0 : 1) + i) % n]);
    var bl = blindsFor(S, S.hn);
    S.lh = hid; // outlives a reset, so a deck name can never come round twice
    S.hand = {
      id: hid, dk: dk || hid, n: S.hn, pb: prev, sb: bl[0], bb: bl[1], phase: 'deal', dh: null,
      r: order.map(function (m) { return { m: m, bet: 0, tot: 0, f: false, ai: false, ac: false }; }),
      turn: -1, cur: bl[1], minr: bl[1], ai: 0, run: null, last: null, res: null
    };
    put(S, S.hand.r[0], bl[0]);
    put(S, S.hand.r[1], bl[1]);
  }
  /* Who would be dealt in, in what order, if a hand started right now? */
  function nextRoster(S0) {
    if (live(S0) || eligible(S0).length < 2) return null;
    var S = clone(S0);
    S.run = true;
    startHand(S, 'next');
    return S.hand.r.map(function (p) { return p.m; });
  }
  function voidHand(S, why) {
    var h = S.hand;
    h.r.forEach(function (p) { S.members[p.m].stack += p.tot; });
    if (h.phase === 'deal') { S.btn = h.pb; S.hn--; } // never really dealt: same button next time
    h.res = { t: 'void', why: why };
    h.phase = 'done'; h.turn = -1;
  }
  function foldOut(S, i) { // fold outside the normal turn order (left the table)
    var h = S.hand, p = h.r[i];
    if (p.f) return;
    p.f = true;
    if (h.phase === 'deal') return voidHand(S, 'left');
    if (openers(h).length === 1) return winByFold(S);
    if (h.turn === i) advance(S, i);
    else if (h.turn >= 0 && !needsTurn(h, h.turn)) advance(S, h.turn);
  }
  function rosterIdx(S, m) {
    if (!S.hand) return -1;
    for (var i = 0; i < S.hand.r.length; i++) if (S.hand.r[i].m === m) return i;
    return -1;
  }

  /* What may the player to act legally do? Shared by the UI and by validation. */
  function options(S, i) {
    var h = S.hand;
    if (!live(S) || h.turn !== i || i < 0) return null;
    var p = h.r[i], stack = S.members[p.m].stack, toCall = Math.max(0, h.cur - p.bet), max = p.bet + stack;
    var foes = h.r.some(function (q, j) { return j !== i && canAct(q); });
    var canRaise = !p.ac && stack > toCall && foes;
    return {
      check: toCall === 0, call: Math.min(toCall, stack), allInCall: stack <= toCall,
      raise: canRaise, min: Math.min(h.cur + h.minr, max), max: max, pot: pot(S), cur: h.cur, bet: p.bet, stack: stack
    };
  }
  function act(S, i, a, to) {
    var h = S.hand, o = options(S, i);
    if (!o) fail('not your turn');
    var p = h.r[i];
    if (a === 'fold') { p.f = true; h.last = [i, 'fold', 0]; }
    else if (a === 'check') { if (!o.check) fail('cannot check'); h.last = [i, 'check', 0]; }
    else if (a === 'call') { if (o.check) fail('nothing to call'); h.last = [i, 'call', put(S, p, o.call)]; }
    else if (a === 'raise') {
      if (!o.raise) fail('cannot raise');
      if (to !== Math.floor(to) || to <= h.cur || to > o.max) fail('bad raise');
      if (to < o.min) fail('raise too small');
      var full = to - h.cur >= h.minr, opened = h.cur === 0;
      put(S, p, to - p.bet);
      if (full) { h.minr = to - h.cur; h.r.forEach(function (q) { q.ac = false; }); }
      h.cur = to;
      h.last = [i, opened ? 'bet' : 'raise', to];
    } else fail('unknown action');
    p.ac = true;
    h.ai++;
    advance(S, i);
  }

  /* ---------- the replicated log ----------
     Entries that speak for a player embed that player's own signed request, which
     the caller has already checked and decoded into `q` = {k, id, n, d}. */
  function byReq(S, q) {
    var i = indexOfId(S, q.id);
    if (i < 0) fail('not a member');
    if (q.n <= S.members[i].rq) fail('stale request');
    S.members[i].rq = q.n;
    return i;
  }
  function applyReq(S, q) {
    var i, m, d = q.d || {};
    if (q.k === 'join') {
      if (closed(S)) fail('tournament has started');
      i = indexOfId(S, q.id);
      if (i >= 0) {
        m = S.members[byReq(S, q)];
        if (!m.left) fail('already seated');
        m.name = cleanName(d.name); m.left = false; m.on = true; m.sit = false; m.to = 0; m.seat = -1;
        m.seat = freeSeat(S);
        if (m.seat < 0) fail('table full');
        return;
      }
      if (S.members.length >= 31) fail('table full');
      var seat = freeSeat(S);
      if (seat < 0) fail('table full');
      m = newMember(S, q.id, d.name, q.n);
      m.seat = seat;
      S.members.push(m);
      return;
    }
    if (q.k === 'act') { // ordered by hand and action number rather than by rq
      i = indexOfId(S, q.id);
      if (i < 0) fail('not a member');
      if (!live(S) || S.hand.id !== d.h || S.hand.ai !== d.i) fail('stale action');
      act(S, rosterIdx(S, i), d.a, d.to);
      S.members[i].to = 0;
      if (S.cfg.tour) S.members[i].sit = false;
      return;
    }
    i = byReq(S, q); m = S.members[i];
    if (m.left) fail('left the table');
    if (q.k === 'back') { if (m.on) fail('already on'); m.on = true; return; }
    if (q.k === 'leave') {
      m.left = true; m.on = false;
      var ri = rosterIdx(S, i);
      // Leaving folds, unless the betting is over for them: then the cards still speak.
      if (live(S) && ri >= 0 && (S.hand.phase === 'deal' || (S.hand.phase !== 'show' && !S.hand.r[ri].ai))) foldOut(S, ri);
      m.seat = -1;
      if (closed(S) && !m.place) m.place = surviving(S).length + 1;
      return;
    }
    if (q.k === 'sit') {
      if (m.sit === !!d.sit) fail('no change');
      if (d.sit && S.cfg.tour) fail('no sitting out of a tournament');
      m.sit = !!d.sit; m.to = 0; delete m.hold;
      return;
    }
    if (q.k === 'name') { m.name = cleanName(d.name); return; }
    if (q.k === 'run') { if (S.run === !!d.run) fail('no change'); S.run = !!d.run; return; }
    if (q.k === 'rebuy') {
      if (!S.cfg.rebuy) fail('no rebuys');
      if (m.stack > 0 || (live(S) && rosterIdx(S, i) >= 0)) fail('still has chips');
      m.stack = S.cfg.stack; m.buy += S.cfg.stack; m.sit = false;
      return;
    }
    if (q.k === 'reset') {
      if (live(S)) fail('hand in progress');
      if (S.members.filter(function (x) { return !x.left && x.stack > 0; }).length > 1 && champion(S) < 0) fail('game not over');
      if (S.cfg.tour && champion(S) < 0) fail('tournament not over');
      S.members.forEach(function (x) { x.stack = S.cfg.stack; x.buy = S.cfg.stack; x.to = 0; if (S.cfg.tour) { x.sit = false; delete x.hold; delete x.place; } });
      S.hn = 0; S.hand = null; S.run = !S.cfg.tour; // a new tournament waits for everyone to arrive
      return;
    }
    if (q.k === 'kick') {
      var t = S.members[d.m];
      if (!t || t.left || t.on) fail('only absent players can be removed');
      var tr = rosterIdx(S, d.m);
      if (live(S) && tr >= 0 && !S.hand.r[tr].f) fail('still in the hand');
      t.left = true; t.seat = -1;
      if (closed(S) && !t.place) t.place = surviving(S).length + 1;
      return;
    }
    fail('unknown request');
  }

  /* ctx.head = hash of the log after this entry (used as the hand id);
     ctx.q = decoded request, if any. Returns a new state or throws. */
  function apply(S0, v, ctx) {
    var S = clone(S0), h, i, m;
    var weight = v.t === 'ovr' ? v.S.length : voters(S).length;
    switch (v.t) {
      case 'req': applyReq(S, ctx.q); break;
      case 'start': startHand(S, ctx.head, v.dk); break;
      case 'deal':
        if (!live(S) || S.hand.phase !== 'deal') fail('not dealing');
        if (typeof v.dh !== 'string') fail('no deck');
        h = S.hand; h.dh = v.dh; h.phase = 'pre'; h.turn = -1;
        advance(S, 1); // first to act is left of the big blind
        break;
      case 'time':
        h = S.hand;
        if (!live(S) || h.turn < 0 || h.ai !== v.i || h.id !== v.h) fail('stale timeout');
        i = h.turn; m = S.members[h.r[i].m];
        act(S, i, options(S, i).check ? 'check' : 'fold');
        S.hand.last[3] = 1; // marks a timed-out action
        if (m.on && ++m.to >= 2) m.sit = true; // idle twice running: stop dealing them in
        break;
      case 'drop':
        m = S.members[v.m];
        if (!m || !m.on || m.left) fail('not here');
        if (voters(S).length < 2) fail('last one standing');
        m.on = false;
        i = rosterIdx(S, v.m);
        if (live(S) && S.hand.phase === 'deal' && i >= 0) voidHand(S, 'drop');
        break;
      case 'stall':
        m = S.members[v.m];
        if (!live(S) || S.hand.phase !== 'deal' || S.hand.id !== v.h || rosterIdx(S, v.m) < 0) fail('not dealing');
        m.sit = true;
        if (S.cfg.tour) m.hold = true; // can't take part in a deal, so wait until they say they're back
        voidHand(S, 'stall');
        break;
      case 'settle':
        h = S.hand;
        if (!live(S) || h.phase !== 'show') fail('no showdown');
        var seen = {}, all = v.b.slice();
        h.r.forEach(function (p, j) { if (!p.f) { if (!v.c[j]) fail('missing cards'); all = all.concat(v.c[j]); } });
        if (v.b.length !== 5 || all.length !== 5 + 2 * openers(h).length) fail('wrong cards');
        all.forEach(function (c) { if (!(c >= 0 && c < 52) || seen[c]) fail('bad card'); seen[c] = 1; });
        var pay = payouts(h, v.b, v.c), win = [], back = [];
        h.r.forEach(function (p, j) {
          S.members[p.m].stack += (pay.win[j] || 0) + (pay.back[j] || 0);
          if (pay.win[j]) win.push([j, pay.win[j]]);
          if (pay.back[j]) back.push([j, pay.back[j]]);
        });
        h.res = { t: 'show', win: win, back: back, pots: pay.pots, b: v.b, c: v.c };
        h.phase = 'done'; h.turn = -1;
        break;
      case 'void':
        if (!live(S)) fail('no hand');
        if (helpers(S) >= threshold(S)) fail('hand can continue');
        voidHand(S, 'lost');
        break;
      case 'ovr': // survivors carry on without a majority; see table.js
        if (!v.S.length || v.S.some(function (x) { var y = S.members[x]; return !y || !y.on || y.left; })) fail('bad survivors');
        S.fk = ctx.head; // names this branch of history
        S.members.forEach(function (x, j) { if (v.S.indexOf(j) < 0) x.on = false; });
        if (live(S)) {
          h = S.hand;
          if (h.phase === 'deal') voidHand(S, 'lost');
          else if (helpers(S) < threshold(S)) {
            // The absent forfeit; if that leaves one player they take the pot, otherwise refund.
            var stay = h.r.filter(function (p) { return !p.f && S.members[p.m].on; });
            if (stay.length === 1) {
              h.r.forEach(function (p) { if (!S.members[p.m].on) p.f = true; });
              winByFold(S);
            } else voidHand(S, 'lost');
          }
        }
        break;
      default: fail('unknown entry');
    }
    rank(S);
    S.seq++;
    S.w += weight;
    return S;
  }

  var api = {
    MAX_SEATS: MAX_SEATS, RANKS: RANKS, rankOf: rankOf, suitOf: suitOf, evaluate: evaluate, cmp: cmp, describe: describe,
    genesis: genesis, apply: apply, voters: voters, quorum: quorum, majority: majority, eligible: eligible, live: live,
    threshold: threshold, helpers: helpers, options: options, pot: pot, chips: chips, indexOfId: indexOfId,
    rosterIdx: rosterIdx, nextRoster: nextRoster, closed: closed, surviving: surviving, champion: champion, out: out, payouts: payouts, blindsFor: blindsFor, normCfg: normCfg, cleanName: cleanName
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
