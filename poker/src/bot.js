/* The computer players. Pure and testable: decide() is handed a view() holding only
   what someone in that seat could see (their two cards, the board, the chips and the
   betting so far) and returns a legal action. It never receives the deck. */
var Brain = (function () {
  'use strict';
  var E = typeof Engine !== 'undefined' ? Engine : require('./engine.js');

  /* ---------- quick seven-card score: bigger wins, same order as Engine.evaluate ---------- */
  var cnt = new Uint8Array(13), sm = [0, 0, 0, 0], sn = [0, 0, 0, 0];
  function high(m) { return 31 - Math.clz32(m); }
  function straight(m) { for (var h = 12; h >= 4; h--) if (((m >> (h - 4)) & 31) === 31) return h; return (m & 0x100f) === 0x100f ? 3 : -1; }
  function top(m, n, v) { while (n--) { var h = m ? high(m) : 0; v = v * 16 + h; m &= ~(1 << h); } return v; }
  function score(cs, n) {
    var i, all = 0, two = 0, three = 0, four = 0, s, r, m, k;
    cnt.fill(0); sm[0] = sm[1] = sm[2] = sm[3] = sn[0] = sn[1] = sn[2] = sn[3] = 0;
    for (i = 0; i < n; i++) { r = cs[i] % 13; s = (cs[i] / 13) | 0; k = ++cnt[r]; m = 1 << r; all |= m; sm[s] |= m; sn[s]++; if (k === 2) two |= m; else if (k === 3) three |= m; else if (k === 4) four |= m; }
    var f = sn[0] > 4 ? 0 : sn[1] > 4 ? 1 : sn[2] > 4 ? 2 : sn[3] > 4 ? 3 : -1;
    if (f >= 0 && (k = straight(sm[f])) >= 0) return top(1 << k, 1, 8) * 65536;
    if (four) { k = high(four); return top(all & ~(1 << k), 1, 7 * 16 + k) * 4096; }
    if (three) { k = high(three); m = two & ~(1 << k); if (m) return ((6 * 16 + k) * 16 + high(m)) * 4096; } // `two` also holds a second set of trips
    if (f >= 0) return top(sm[f], 5, 5);
    if ((k = straight(all)) >= 0) return top(1 << k, 1, 4) * 65536;
    if (three) { k = high(three); return top(all & ~(1 << k), 2, 3 * 16 + k) * 256; }
    if (two) {
      k = high(two); m = two & ~(1 << k);
      if (m) { r = high(m); return top(all & ~(1 << k) & ~(1 << r), 1, (2 * 16 + k) * 16 + r) * 256; }
      return top(all & ~(1 << k), 3, 16 + k) * 16;
    }
    return top(all, 5, 0);
  }
  function cat(v) { return Math.floor(v / 1048576); }

  /* ---------- starting hands: what share of all hands is at least this good? ---------- */
  var PCT = '36999796989995928780705230833090909194938983746147288171238184858688797159432574666015727576777865554021827263511164686966625239228575645544075760585350351977756756494204484645413216737068554942340338363326126361595549403326022724170856545046443931261801191307464342393733292214110110053634313026202014100907000320171514141110090604040200';
  function kind(a, b) { var x = Math.max(a % 13, b % 13), y = Math.min(a % 13, b % 13); return ((a / 13) | 0) === ((b / 13) | 0) ? x * 13 + y : y * 13 + x; } // suited above the diagonal, offsuit below
  var RANK = new Float32Array(169);
  for (var q = 0; q < 169; q++) RANK[q] = Number(PCT.substr(q * 2, 2)) / 100;
  function pct(h) { return RANK[kind(h[0], h[1])]; }

  /* How well do two cards fit the board? 0 nothing, 1 weak pair or a draw, 2 top pair or better pair, 3 two pair up, 4 straight up. */
  var tmp = new Array(7);
  function fit(a, b, board, n) {
    var i, top1 = 0;
    for (i = 0; i < n; i++) { tmp[i] = board[i]; if (board[i] % 13 > top1) top1 = board[i] % 13; }
    var bc = cat(score(tmp, n)); tmp[n] = a; tmp[n + 1] = b;
    var c = cat(score(tmp, n + 2)), fl = sn[0] > 3 ? 0 : sn[1] > 3 ? 1 : sn[2] > 3 ? 2 : sn[3] > 3 ? 3 : -1, all = sm[0] | sm[1] | sm[2] | sm[3];
    if (c > bc && c >= 4) return 4;
    if (c === 3 && bc < 3 || c === 2 && bc === 0) return 3;
    var ra = a % 13, rb = b % 13, own = -1;
    if (c > bc) { if (ra === rb) own = ra; else for (i = 0; i < n; i++) { if (board[i] % 13 === ra) own = Math.max(own, ra); if (board[i] % 13 === rb) own = Math.max(own, rb); } }
    if (own >= top1) return 2;
    if (own >= 0) return 1;
    if (n < 5) {
      if (fl >= 0 && (((a / 13) | 0) === fl || ((b / 13) | 0) === fl)) return 1;
      for (i = 0; i < 9; i++) if (((all >> i) & 15) === 15) return 1;
    }
    return 0;
  }

  /* ---------- equity: deal the rest out many times against believable hands ----------
     foes: [{w: share of hands they'd have come this far with, ag: bets made since the flop, ca: calls}] */
  var BET = [[1, 1, 1, 1, 1], [0.28, 0.5, 1, 1, 1], [0.08, 0.2, 0.65, 1, 1]], CALL = [0.15, 0.8, 1, 0.9, 0.8];
  var used = new Uint8Array(52), mine = new Array(7), his = new Array(7);
  function equity(hole, board, foes, sims, rand) {
    var n = board.length, won = 0, i, f, k, c, a, b, base = [hole[0], hole[1]].concat(board);
    for (var s = 0; s < sims; s++) {
      used.fill(0); for (i = 0; i < base.length; i++) used[base[i]] = 1;
      var hands = [];
      for (f = 0; f < foes.length; f++) {
        for (k = 0; k < 14; k++) {
          do a = (rand() * 52) | 0; while (used[a]);
          do b = (rand() * 52) | 0; while (used[b] || b === a);
          var p = RANK[kind(a, b)] <= foes[f].w ? 1 : 0.06;
          if (n && (foes[f].ag || foes[f].ca) && p > 0.1) { var t = fit(a, b, board, n); p *= (foes[f].ag ? Math.min(1, BET[Math.min(2, foes[f].ag)][t] * (t < 2 && foes[f].bold || 1)) : 1) * (foes[f].ca ? CALL[t] : 1); }
          if (rand() < p) break;
        }
        used[a] = used[b] = 1; hands.push(a, b);
      }
      for (i = 0; i < n; i++) mine[i] = his[i] = board[i];
      for (; i < 5; i++) { do c = (rand() * 52) | 0; while (used[c]); used[c] = 1; mine[i] = his[i] = c; }
      mine[5] = hole[0]; mine[6] = hole[1];
      var v = score(mine, 7), tie = 1;
      for (f = 0; f < hands.length; f += 2) { his[5] = hands[f]; his[6] = hands[f + 1]; var w = score(his, 7); if (w > v) { tie = 0; break; } if (w === v) tie++; }
      if (tie) won += 1 / tie;
    }
    return won / sims;
  }

  /* ---------- what this seat can see ----------
     i = place in the hand; hist = [[place, action, amount, street]] this hand; seen = each
     member's habits: [hands, hands played, bets faced, folds, turns after the flop, bets,
     own raises re-raised, given up]. */
  function view(S, i, hole, board, hist, seen, who) {
    var h = S.hand, n = h.r.length;
    return {
      i: i, n: n, hole: hole.slice(), board: board.slice(), street: h.phase, sb: h.sb, bb: h.bb, tour: !!S.cfg.tour, o: E.options(S, i),
      seats: h.r.map(function (p) { return { stack: S.members[p.m].stack, bet: p.bet, tot: p.tot, out: p.f, all: p.ai, acted: p.ac, seen: (seen[p.m] || [0, 0, 0, 0, 0, 0, 0, 0]).slice() }; }),
      hist: hist.map(function (x) { return x.slice(); }), level: who.level, tight: who.tight || 1, bold: who.bold || 1, quick: !!who.quick
    };
  }
  function foesOf(v) { var o = []; v.seats.forEach(function (p, j) { if (j !== v.i && !p.out) o.push(j); }); return o; }
  /* Sizes people actually bet: round numbers, and all in rather than leaving crumbs. */
  function tidy(v, to) {
    var o = v.o, u = to >= 12 * v.bb ? v.bb : v.sb;
    if (u * 2 > v.bb && to < 12 * v.bb) u = Math.max(1, Math.floor(v.bb / 2));
    to = Math.max(o.min, Math.round(to / u) * u);
    return to >= o.max * 0.8 ? o.max : to;
  }
  function raise(v, to) { return v.o.raise ? { a: 'raise', to: tidy(v, to) } : { a: v.o.check ? 'check' : 'call' }; }
  function stay(v) { return { a: v.o.check ? 'check' : 'call' }; }
  function pass(v) { return { a: v.o.check ? 'check' : 'fold' }; }
  function potBet(v, f) { return v.o.cur + f * (v.o.pot + v.o.cur - v.o.bet); }

  /* Work out the shape of the betting: who raised, who is left to act, how deep the stacks are. */
  function read(v) {
    var foes = foesOf(v), pre = v.hist.filter(function (x) { return x[3] === 'pre'; }), R = { foes: foes };
    var ups = pre.filter(function (x) { return x[1] === 'raise' || x[1] === 'bet'; });
    R.raises = ups.length; R.raiser = ups.length ? ups[ups.length - 1][0] : -1;
    R.limps = pre.filter(function (x) { return x[1] === 'call' && !ups.length && !v.seats[x[0]].out; }).length;
    R.behind = v.seats.filter(function (p, j) { return j !== v.i && !p.out && !p.all && !p.acted; }).length;
    var deep = 0; foes.forEach(function (j) { deep = Math.max(deep, v.seats[j].stack + v.seats[j].bet); });
    R.eff = Math.min(v.o.max, deep) / v.bb;
    R.price = v.o.call / (v.o.pot + v.o.call);
    R.foe = foes.map(function (j) {
      var w = 1, seen = 0, ag = 0, ca = 0;
      v.hist.forEach(function (x) {
        var up = x[1] === 'raise' || x[1] === 'bet';
        if (x[3] === 'pre') { if (up) seen++; if (x[0] === j) w = Math.min(w, up ? (seen === 1 ? 0.28 : seen === 2 ? 0.1 : 0.05) : x[1] === 'call' ? (seen ? 0.36 : 0.7) : 1); }
        else if (x[0] === j) { if (up) ag++; else if (x[1] === 'call') ca++; }
      });
      if (v.seats[j].all && ag + seen && R.eff < 14) w = Math.max(w, 0.35); // short stacks shove wider
      return { w: w, ag: ag, ca: ca };
    });
    if (v.level > 1) R.foe.forEach(function (f, k) { // lean on what we've seen of them, more as the evidence grows
      var h = v.seats[foes[k]].seen;
      if (f.w < 1) f.w = Math.min(1, f.w * Math.min(2, Math.max(0.6, (h[1] + 3) / (h[0] + 12) / 0.25)));
      f.bold = Math.min(1.8, Math.max(0.35, (h[5] + 4) / (h[4] + 12) / 0.33));
    });
    R.fold = 1; foes.forEach(function (j) { var h = v.seats[j].seen; R.fold *= v.seats[j].all ? 0 : (h[3] + 5) / (h[2] + 11); }); // chance a bet takes it now
    R.mine = R.raiser === v.i; // we had the lead before the flop
    R.now = v.hist.filter(function (x) { return x[3] === v.street && (x[1] === 'bet' || x[1] === 'raise'); }).length;
    R.last = !foes.some(function (j) { return j > v.i && !v.seats[j].all; }) && v.n > 2 || (v.n === 2 && v.i === 0); // last to act after the flop
    return R;
  }

  /* ---------- easy: plays too many hands, calls too much, rarely bets ---------- */
  function easy(v, rand) {
    var o = v.o, r = rand(), p = pct(v.hole), big = o.call / Math.max(1, o.stack), R = read(v);
    if (v.street === 'pre') {
      if (p < 0.04 && r < 0.6) return raise(v, o.cur + (2 + Math.floor(rand() * 2)) * v.bb);
      if (o.check) return stay(v);
      if (big > 0.3) return p < 0.14 || r < 0.05 ? stay(v) : pass(v);
      return p < 0.62 - 0.08 * R.raises || r < 0.12 ? stay(v) : pass(v);
    }
    var t = fit(v.hole[0], v.hole[1], v.board, v.board.length);
    if (o.check) return (t >= 3 ? r < 0.65 : t === 2 ? r < 0.35 : r < 0.05) ? raise(v, potBet(v, 0.25 + rand() * 0.35)) : stay(v);
    if (t >= 4 && r < 0.4) return raise(v, potBet(v, 0.5));
    if (t >= 2) return big > 0.6 && t === 2 && r < 0.3 ? pass(v) : stay(v);
    if (t === 1) return r < (big > 0.4 ? 0.3 : 0.75) ? stay(v) : pass(v);
    return r < (big > 0.25 ? 0.04 : 0.2) ? stay(v) : pass(v);
  }

  var OPEN = [0, 0.48, 0.42, 0.3, 0.23, 0.19, 0.16, 0.14], SHOVE = [0, 0.58, 0.36, 0.28, 0.22, 0.18, 0.155, 0.135];

  /* ---------- medium: tidy starting hands and pot odds, but takes bets at face value ---------- */
  function medium(v, rand) {
    var o = v.o, R = read(v), p = pct(v.hole) * v.tight, r = rand();
    if (v.street === 'pre') {
      if (!R.raises) {
        if (p < OPEN[Math.min(7, Math.max(1, R.behind))] * 0.75) return raise(v, (2.5 + R.limps + (r < 0.4 ? 0.5 : 0)) * v.bb);
        return !o.check && (p < 0.45 && R.limps && R.price < 0.35 || p < 0.32 && r < 0.4) ? stay(v) : pass(v);
      }
      if (p < 0.03) return raise(v, o.cur * 3);
      if (o.call > o.stack * 0.35) return p < 0.06 ? stay(v) : pass(v);
      return p < (R.raises > 1 ? 0.08 : R.price < 0.3 ? 0.42 : 0.25) ? stay(v) : pass(v);
    }
    var loose = R.foe.map(function (f) { return { w: Math.max(0.35, f.w), ag: 0, ca: 0 }; }), eq = equity(v.hole, v.board, loose, v.quick ? 60 : 160, rand), fair = 1 / (loose.length + 1);
    if (o.check) return eq > fair + 0.2 && r < 0.75 || eq < fair && r < 0.07 * v.bold ? raise(v, potBet(v, 0.5 + rand() * 0.2)) : stay(v);
    if (eq > 0.86 && r < 0.7) return raise(v, potBet(v, 0.8));
    return eq > R.price + 0.05 + (o.call > o.stack * 0.4 ? 0.08 : 0) ? stay(v) : pass(v);
  }

  /* ---------- hard: reads ranges, position and stack depth, and bluffs a sensible amount ---------- */
  function hard(v, rand) {
    var o = v.o, R = read(v), p = pct(v.hole) * v.tight, r = rand(), sims = v.quick ? 90 : 320, eq;
    var bb = v.bb, heads = R.foes.length === 1, big = v.seats[v.i].bet >= bb && v.street === 'pre', odds = R.price;
    if (v.street === 'pre') {
      if (!R.raises) {
        var open = OPEN[Math.min(7, Math.max(1, R.behind))]; if (v.n === 2) open = 0.78;
        if (big) open = heads ? 0.32 : 0.16; else if (R.limps) open *= 0.75;
        if (R.eff <= 11 && !(big && !R.limps)) { // short: all in or nothing
          var shove = SHOVE[Math.min(7, Math.max(1, R.behind + R.limps))] * Math.pow(10 / Math.max(2, R.eff), 0.45);
          return p < shove ? raise(v, o.max) : pass(v);
        }
        if (p < open) return raise(v, ((v.n === 2 || R.behind < 3 ? 2.2 : 2.5) + R.limps + (big ? 1.2 : 0) + (r < 0.3 ? 0.4 : 0)) * bb);
        return !o.check && (R.limps && p < 0.45 && odds < 0.25 || odds < 0.13) ? stay(v) : pass(v);
      }
      var from = R.foe[R.foes.indexOf(R.raiser)] || { w: 0.2 }, late = R.raiser >= v.n - 2; if (late && R.raises === 1) from.w = Math.max(from.w, 0.42);
      if (o.call > o.stack * 0.28 || o.cur >= R.eff * bb * 0.5) { // for (nearly) everything: is the price right?
        eq = equity(v.hole, [], R.foe, sims, rand);
        return eq > odds + (R.behind ? 0.05 : 0.015) + (v.tour ? 0.02 : 0) ? (o.raise && !o.allInCall && eq > 0.52 ? raise(v, o.max) : stay(v)) : pass(v);
      }
      if (R.eff <= 18 && p < from.w * 0.36) return raise(v, o.max);
      var up = v.seats[R.raiser].seen, give = Math.max(0, Math.min(1, ((up[7] + 4) / (up[6] + 8) - 0.45) / 0.35)); // how often do they back down from a re-raise?
      var three = R.raises === 1 ? from.w * 0.2 : 0.02;
      var keep = R.raises > 1 ? 0.05 : big ? (heads ? 0.45 : 0.32) * Math.min(1.35, 0.28 / Math.max(0.1, odds)) * (late ? 1.1 : 0.8) : (R.last ? 0.18 : 0.13) * (late ? 1.2 : 1);
      if (p < three || R.raises === 1 && R.behind < 3 && p > keep && p < 0.5 && r < 0.5 * v.bold * give) return raise(v, o.cur * (R.last ? 3 : 3.6));
      return p < keep ? stay(v) : pass(v);
    }
    eq = equity(v.hole, v.board, R.foe, sims, rand);
    var n = R.foes.length, t = fit(v.hole[0], v.hole[1], v.board, v.board.length), river = v.street === 'river', value = heads ? 0.56 : n === 2 ? 0.48 : 0.42, left = o.stack / Math.max(1, o.pot);
    var size = function (f) { return left < 0.6 ? o.max : potBet(v, f); };
    if (o.check) {
      if (eq > value + 0.02 * (river ? 3 : 0)) return r < 0.88 ? raise(v, size(eq > 0.8 ? 0.75 + rand() * 0.3 : 0.55 + rand() * 0.25)) : stay(v); // now and then, trap
      var bluff = R.mine && v.street === 'flop' ? 0.5 : R.last ? 0.4 : t === 1 ? 0.3 : 0.16;
      if (river) bluff = eq < 0.25 ? 0.3 : 0; else if (t === 1) bluff += 0.12;
      return r < bluff * v.bold * Math.max(0, Math.min(2, (R.fold - 0.28) / 0.14)) ? raise(v, size(river ? 0.8 : 0.5 + rand() * 0.25)) : stay(v);
    }
    if (eq > (R.now > 1 ? 0.85 : 0.74) && r < 0.85) return raise(v, size(0.75 + rand() * 0.3));
    if (!river && t === 1 && heads && R.now === 1 && eq > 0.28 && r < 0.12 * v.bold && left > 1) return raise(v, size(0.75));
    var need = odds + (R.behind ? 0.07 : 0.04) - (!river && t === 1 && left > 1.5 ? 0.04 : 0);
    return eq > need ? stay(v) : pass(v);
  }

  function legal(v, d) {
    var o = v.o, a = d.a, to = d.to;
    if (a === 'raise' && !o.raise) a = 'call';
    if (a === 'raise') { to = Math.max(o.min, Math.min(o.max, Math.round(to) || o.min)); return { a: 'raise', to: to }; }
    if (a === 'call' && o.check) a = 'check';
    if (a === 'fold' && o.check) a = 'check';
    if (a === 'check' && !o.check) a = 'fold';
    return { a: a, to: 0 };
  }
  function decide(v, rand) { return legal(v, (v.level > 1 ? hard : v.level > 0 ? medium : easy)(v, rand || Math.random)); }

  var api = { decide: decide, view: view, score: score, equity: equity, pct: pct, fit: fit, kind: kind };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
