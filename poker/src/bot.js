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
     own raises re-raised, given up; re-raises due, made; first raises due, made]. */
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

  /* ---------- medium: reads ranges, position and stack depth by rule of thumb, and bluffs a sensible amount ---------- */
  function medium(v, rand) {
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

  /* ---------- hard: thinks it through ----------
     It keeps a weight on every hand each opponent could hold, and adjusts all of them after each
     thing they do. Then it plays the rest of the hand out a few thousand times for each choice it
     has, dealing opponents hands by those weights and letting them answer the way people do, and
     takes the choice that earns most. Near ties are mixed, so it can't be read. */
  var CA = new Uint8Array(1326), CB = new Uint8Array(1326), AT = new Int16Array(2704), N2 = 1326, CP = new Float32Array(1326);
  (function () { for (var a = 0, k = 0; a < 52; a++) for (var b = a + 1; b < 52; b++, k++) { CA[k] = a; CB[k] = b; AT[a * 52 + b] = AT[b * 52 + a] = k; CP[k] = RANK[kind(a, b)]; } })();
  var sorter = new Float64Array(1326), seven = new Array(7), known = {}, knownN = 0;

  /* For one board: how each of the 1326 hands ranks among them all (0 worst, 1 best, -1 impossible), and what it is drawing to. */
  function table(board, n) {
    var key = '', i, k, m = 0, a, b, j;
    for (i = 0; i < n; i++) key += String.fromCharCode(48 + board[i]);
    if (known[key]) return known[key];
    var x = new Float32Array(N2), d = new Float32Array(N2), on = 0, on2 = 0, sc = [0, 0, 0, 0], ranks = 0, v;
    for (i = 0; i < n; i++) { seven[i] = board[i]; if (board[i] < 26) on |= 1 << board[i]; else on2 |= 1 << board[i] - 26; sc[(board[i] / 13) | 0]++; ranks |= 1 << board[i] % 13; }
    for (k = 0; k < N2; k++) {
      a = CA[k]; b = CB[k];
      if ((a < 26 ? on >> a : on2 >> a - 26) & 1 || (b < 26 ? on >> b : on2 >> b - 26) & 1) { x[k] = -1; continue; }
      seven[n] = a; seven[n + 1] = b; sorter[m++] = score(seven, n + 2) * 2048 + k;
    }
    var run = sorter.subarray(0, m).sort();
    for (i = 0; i < m; i = j) { v = Math.floor(run[i] / 2048); for (j = i + 1; j < m && Math.floor(run[j] / 2048) === v; j++); for (k = i; k < j; k++) x[run[k] % 2048] = (i + j - 1) / 2 / (m - 1); }
    if (n < 5) for (k = 0; k < N2; k++) if (x[k] >= 0) { // outs: 9 for a flush, 8 or 4 for a straight
      a = CA[k]; b = CB[k]; var sa = (a / 13) | 0, sb = (b / 13) | 0, o = 0, all = ranks | 1 << a % 13 | 1 << b % 13, c;
      if (sa === sb ? sc[sa] === 2 : sc[sa] === 3 || sc[sb] === 3) o = 9;
      if (straight(all) < 0) { for (c = 0, i = 0; c < 13; c++) if (!(all >> c & 1) && straight(all | 1 << c) >= 0 && straight(ranks | 1 << c) < 0) i++; o += i > 1 ? (o ? 6 : 8) : i ? (o ? 3 : 4) : 0; }
      if (x[k] < 0.9) d[k] = Math.min(1, o * (n === 3 ? 0.04 : 0.022));
    }
    if (knownN++ > 400) { known = {}; knownN = 0; }
    return known[key] = { x: x, d: d };
  }
  function sig(z) { return z > 12 ? 1 : z < -12 ? 0 : 1 / (1 + Math.exp(-z)); }

  /* How a person tends to act with a hand this strong. x = its rank, d = its draw, c = the spot:
     {f: bet faced as a share of the pot, or 0; up: raises already this street; br: streets the bettor
     has bet; foes, lead: had the lead before the flop, flop, river}. y = their habits: {call, bet}. -> A[0] fold, A[1] check or call, A[2] bet or raise */
  var A = [0, 0, 0];
  function habit(x, d, c, y) {
    var p;
    if (!c.f) {
      p = y.bet * (0.78 * sig((x - 0.72 - 0.05 * (c.foes - 1)) / 0.05) + (c.lead ? c.flop ? 0.34 : 0.18 : 0.06) / c.foes * (x < 0.72 ? 1 : 0) + (x < 0.72 ? d * 0.5 : 0) + (c.river && x < 0.3 ? 0.07 : 0));
      A[0] = 0; A[2] = Math.min(0.94, p); A[1] = 1 - A[2];
      return;
    }
    var t = 0.27 + 0.42 * c.f / (c.f + 0.6) + 0.05 * (c.br - 1) + (c.up > 1 ? 0.15 : 0) + 0.03 * (c.foes - 1) + y.call - d * 0.75, go = sig((x - t) / 0.06);
    p = Math.min(0.9, y.bet * ((c.up > 1 ? 0.5 : 0.6) * sig((x - (c.up > 1 ? 0.965 : 0.925)) / 0.018) + d * 0.18 + 0.015));
    A[0] = (1 - go) * (1 - p * 0.5); A[2] = go * p; A[1] = 1 - A[0] - A[2];
  }
  /* What share of hands people open with from seat i of n, and how often they re-raise. */
  function opens(n, i) { return n === 2 ? 0.7 : OPEN[Math.min(7, i > 1 ? n + 1 - i : 1)]; }
  function again(n) { return n === 2 ? 0.16 : 0.09; }
  function keen(got, due, most) { return Math.max(0.5, Math.min(most, ((got || 0) + 2.5) / ((due || 0) + 2.5))); } // how much more or less than usual they do it
  var EVEN = { call: 0, bet: 1 };
  function habits(h) { // from what we've seen of them: [.., bets faced, folds, turns, bets, ..]
    var fold = (h[3] + 9) / (h[2] + 20), bet = (h[5] + 7) / (h[4] + 20);
    return { call: Math.max(-0.22, Math.min(0.2, (fold - 0.45) * 0.8)), bet: Math.max(0.4, Math.min(2.2, bet / 0.35)) };
  }

  /* Go back over the hand and weigh up what each opponent can have. */
  function ranges(v, foes) {
    var n = v.n, W = {}, Y = {}, L = {}, put = v.seats.map(function () { return 0; }), pot = 0, cur = v.bb, street = 'pre', ups = 0, lead = -1, br = {}, live = n, T = null, moved = {};
    foes.forEach(function (j) { W[j] = new Float32Array(N2).fill(1); Y[j] = habits(v.seats[j].seen); });
    put[0] = v.sb; put[1] = v.bb;
    v.hist.forEach(function (e) {
      var j = e[0], a = e[1], up = a === 'bet' || a === 'raise', w = W[j], k, h = v.seats[j].seen, y = Y[j];
      if (e[3] !== street) { street = e[3]; put.forEach(function (x, i) { pot += x; put[i] = 0; }); cur = 0; ups = 0; T = table(v.board, street === 'flop' ? 3 : street === 'turn' ? 4 : 5); }
      if (w && street === 'pre') {
        var wide = Math.min(2.2, Math.max(0.55, (h[1] + 5) / (h[0] + 18) / 0.28)), lim = -1, top1 = 0;
        if (up) lim = ups === 0 ? opens(n, j) * keen(h[11], h[10], 2.5) : ups === 1 ? again(n) * keen(h[9], h[8], 4) : again(n) * 0.35 * keen(h[9], h[8], 3); else if (a === 'call') { lim = (ups === 0 ? 0.6 : ups === 1 ? (e[2] < 2.5 * v.bb && j < 2 ? 0.5 : 0.3) : 0.1) * wide; top1 = ups === 1 ? 0.05 : ups ? 0 : 0.1; }
        if (up && e[2] > 12 * v.bb && ups < 1) lim = Math.max(0.12, lim * 0.6);
        if (lim >= 0) lim = L[j] = Math.min(1, lim);
        if (lim >= 0) for (k = 0; k < N2; k++) w[k] *= Math.max(0.02, sig((lim - CP[k]) / (0.02 + lim * 0.12)) * (CP[k] < top1 ? 0.4 : 1));
      } else if (w) {
        var c = { f: cur > put[j] ? (cur - put[j]) / Math.max(1, pot + put.reduce(function (x, q) { return x + q; }, 0) - (cur - put[j])) : 0, up: ups, br: Math.max(1, br.n || 1), foes: Math.max(1, live - 1), lead: lead === j, flop: street === 'flop', river: street === 'river' };
        var z = a === 'fold' ? 0 : up ? 2 : 1, big = up && !c.f && e[2] > 0.9 * pot;
        for (k = 0; k < N2; k++) if (T.x[k] >= 0) { habit(T.x[k], T.d[k], c, y); w[k] *= Math.max(0.03, A[z] * (big && T.x[k] > 0.45 && T.x[k] < 0.8 ? 0.5 : 1)); } else w[k] = 0;
      }
      if (up) { ups++; if (street === 'pre') lead = j; else if (br.s !== street || br.j !== j) { br.n = br.j === j ? (br.n || 0) + 1 : 1; br.s = street; br.j = j; } put[j] = e[2]; cur = Math.max(cur, e[2]); } else if (a === 'call') put[j] += e[2]; else if (a === 'fold') live--;
    });
    return { W: W, Y: Y, L: L, lead: lead, br: br };
  }

  /* One way the rest of the hand could go. G = the table, me first to act with `first`. -> chips won or lost from here. */
  function playout(G, first, seed) {
    var n = G.n, P = G.p, i, j, q, s = G.s, cur = G.cur, ups = G.ups, left = 0, can = 0, br = G.br, by = G.by, mine = P[G.me].st, turn = G.me, x, r, to, f, pot = G.pot, X = G.X[s], c = G.c, mr = G.minr;
    for (i = 0; i < n; i++) { q = P[i]; q.s = q.st; q.b = q.bet; q.t = q.tot; q.o = q.out; q.d = q.acted || q.st <= 0; if (!q.o) { left++; if (q.s > 0) can++; } }
    var rnd = function () { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 4294967296; };
    for (;;) {
      for (;;) { // one round of betting
        q = P[turn];
        if (!q.o && !q.d && q.s > 0) {
          if (first) { r = first[0]; to = first[1]; } else {
            f = cur - q.b; if (f > q.s) f = q.s;
            if (!f && can < 2) { r = 1; } else {
              c.f = f > 0 ? f / Math.max(1, pot - f) : 0; c.up = ups; c.br = br || 1; c.foes = left - 1 || 1; c.lead = G.lead === turn; c.flop = s === 0; c.river = s === 2;
              habit(X.x[q.c], X.d[q.c], c, q.y); x = rnd(); r = x < A[0] ? 0 : x < A[0] + A[1] ? 1 : 2;
              if (r === 2) { to = ups ? cur * 3 : 0.66 * pot; if (ups > 2 || can < 2 && f >= 0 && cur >= q.b + q.s) r = 1; }
            }
          }
          if (r === 2) { if (to > q.b + q.s * 0.7 && !first) to = q.b + q.s; to = Math.min(q.b + q.s, Math.max(to, cur + mr)); if (to <= cur) r = 1; }
          q.d = 1;
          if (r === 0) { if (turn === G.me) return q.s - mine; q.o = 1; left--; can--; if (left < 2) break; }
          else { x = Math.min(q.s, (r === 2 ? to : cur) - q.b); q.s -= x; q.b += x; q.t += x; pot += x; if (q.s <= 0) can--; }
          if (r === 2) { mr = Math.max(mr, to - cur); cur = to; ups++; if (by !== turn || ups === 1) { br = by === turn ? br + 1 : 1; by = turn; } for (j = 0; j < n; j++) if (j !== turn && !P[j].o && P[j].s > 0) P[j].d = 0; }
          first = null;
        }
        for (j = 1; j <= n; j++) { i = (turn + j) % n; q = P[i]; if (!q.o && !q.d && q.s > 0 && (can > 1 || q.b < cur)) break; }
        if (j > n) break;
        turn = i;
      }
      if (left < 2) break;
      if (s === 2) break;
      s++; X = G.X[s]; cur = 0; ups = 0; mr = G.bb;
      for (i = 0; i < n; i++) { P[i].b = 0; P[i].d = P[i].s <= 0; }
      if (can > 1) { turn = n === 2 && G.hu ? 1 : 0; for (j = 0; j < n && (P[turn].o || P[turn].s <= 0); j++) turn = (turn + 1) % n; }
    }
    var I = P[G.me], won = 0;
    if (I.o) return I.s - mine;
    if (left < 2) return I.s + pot - mine;
    X = G.X[2].x; var was = 0, lvl, sum, best, tie; // showdown, one side pot at a time
    while (was < I.t) {
      lvl = I.t; for (i = 0; i < n; i++) if (!P[i].o && P[i].t > was && P[i].t < lvl) lvl = P[i].t;
      sum = 0; best = -1; tie = 0;
      for (i = 0; i < n; i++) { q = P[i]; sum += Math.max(0, Math.min(q.t, lvl) - was); if (!q.o && q.t >= lvl) { x = X[q.c]; if (x > best) { best = x; tie = 1; } else if (x === best) tie++; } }
      if (X[I.c] === best) won += sum / tie;
      was = lvl;
    }
    return I.s + won - mine;
  }

  function draw(cum, r) { var lo = 0, hi = N2 - 1, m; r *= cum[hi]; while (lo < hi) { m = (lo + hi) >> 1; if (cum[m] > r) hi = m; else lo = m + 1; } return lo; }
  var MIND = { runs: [14, 22, 1], each: [26, 20, 420], mix: 0.02 };
  function deep(v, rand) {
    var o = v.o, R = read(v), K = ranges(v, R.foes), n0 = v.board.length, st = n0 - 3, runs = v.quick ? Math.min(8, MIND.runs[st]) : MIND.runs[st], each = MIND.each[st] * (v.quick ? 0.5 : 1) | 0, i, j, k, m;
    var ups = R.now, pot = o.pot, acts = [], base = {}; v.hole.concat(v.board).forEach(function (c) { base[c] = 1; });
    acts.push([o.check ? 1 : 0, 0]); if (!o.check) acts.push([1, 0]);
    if (o.raise) {
      var all = pot + o.cur - o.bet, seenTo = {}, add = function (to) { to = Math.max(o.min, Math.min(o.max, tidy(v, to))); if (!seenTo[to]) { seenTo[to] = 1; acts.push([2, to]); } };
      (ups ? [0.6, 1.1] : st === 2 ? [0.33, 0.66, 1, 1.5] : [0.33, 0.66, 1]).forEach(function (f) { add(o.cur + f * all); });
      if (o.max <= o.cur + 2.2 * all) add(o.max);
    }
    var cum = {}; R.foes.forEach(function (j) { var w = K.W[j], c = new Float64Array(N2), t = 0; for (k = 0; k < N2; k++) { if (!base[CA[k]] && !base[CB[k]]) t += w[k]; c[k] = t; } cum[j] = c; });
    var G = { n: v.n, me: v.i, s: st, cur: o.cur, ups: ups, pot: pot, bb: v.bb, minr: Math.max(v.bb, o.min - o.cur), lead: K.lead, br: K.br.n || 0, by: K.br.j === undefined ? -1 : K.br.j, hu: v.n === 2, c: {}, X: [null, null, null] };
    G.p = v.seats.map(function (q, j) { return { st: q.stack, bet: q.bet, tot: q.tot, out: !!q.out, acted: j === v.i ? 0 : q.acted ? 1 : 0, y: j === v.i ? EVEN : K.Y[j] || EVEN, c: 0 }; });
    G.p[v.i].c = AT[v.hole[0] * 52 + v.hole[1]];
    G.X[st] = table(v.board, n0);
    var ev = new Float64Array(acts.length), done = 0, b = v.board.slice(), c;
    for (m = 0; m < runs; m++) {
      b.length = n0; while (b.length < 5) { do c = (rand() * 52) | 0; while (base[c] || b.indexOf(c) >= 0); b.push(c); }
      if (st < 1) G.X[1] = table(b, 4); if (st < 2) G.X[2] = table(b, 5);
      var fin = G.X[2].x;
      for (k = 0; k < each; k++) {
        var took = {}, ok = true;
        for (i = 0; i < R.foes.length && ok; i++) {
          for (j = 0; j < 12; j++) { c = draw(cum[R.foes[i]], rand()); if (fin[c] >= 0 && !took[CA[c]] && !took[CB[c]]) break; }
          if (j === 12) ok = false; else { took[CA[c]] = took[CB[c]] = 1; G.p[R.foes[i]].c = c; }
        }
        if (!ok) continue;
        var seed = (rand() * 4294967296) | 0; done++;
        for (i = 0; i < acts.length; i++) ev[i] += playout(G, acts[i], seed);
      }
    }
    if (!done) return medium(v, rand);
    var best = 0, T = MIND.mix * pot * done, sum = 0; for (i = 1; i < acts.length; i++) if (ev[i] > ev[best]) best = i;
    var w = acts.map(function (_, i) { var x = Math.exp((ev[i] - ev[best]) / T); if (x < 0.1) x = 0; sum += x; return x; }), r = rand() * sum;
    for (i = 0; i < acts.length - 1 && r >= w[i]; i++) r -= w[i];
    return { a: ['fold', o.check ? 'check' : 'call', 'raise'][acts[i][0]], to: acts[i][1] };
  }
  /* Chance of winning if all the cards were turned up now, against the hands they're likely to have. */
  function against(v, foes, K, sims, rand) {
    var base = {}, won = 0, done = 0, n = v.board.length, k, i, j, c, s, x, y, tie, took, b, hs; v.hole.concat(v.board).forEach(function (q) { base[q] = 1; });
    var cum = foes.map(function (f) { var w = K.W[f], o = new Float64Array(N2), t = 0; for (k = 0; k < N2; k++) { if (!base[CA[k]] && !base[CB[k]]) t += w[k]; o[k] = t; } return o; });
    for (s = 0; s < sims; s++) {
      took = {}; hs = [];
      for (i = 0; i < cum.length; i++) { for (j = 0; j < 12; j++) { c = draw(cum[i], rand()); if (!took[CA[c]] && !took[CB[c]]) break; } if (j === 12) break; took[CA[c]] = took[CB[c]] = 1; hs.push(c); }
      if (hs.length < cum.length) continue;
      b = v.board.slice(); while (b.length < 5) { do c = (rand() * 52) | 0; while (base[c] || took[c]); took[c] = 1; b.push(c); }
      for (i = 0; i < 5; i++) mine[i] = b[i];
      mine[5] = v.hole[0]; mine[6] = v.hole[1]; x = score(mine, 7); tie = 1;
      for (i = 0; i < hs.length; i++) { mine[5] = CA[hs[i]]; mine[6] = CB[hs[i]]; y = score(mine, 7); if (y > x) { tie = 0; break; } if (y === x) tie++; }
      done++; if (tie) won += 1 / tie;
    }
    return done ? won / done : 0.5;
  }
  /* Before the flop it goes by shares of the raiser's own likely range. These were tuned by playing it against itself. */
  var PF = { open2: 0.82, bb: 1, sb: 0.4, cold: 0.58, three: 0.16, bluff: 0.5, keep3: 0.55, four: 0.3, size3: 3.4, edge: 0.015 };
  function early(v, rand) {
    var o = v.o, R = read(v), p = pct(v.hole) * v.tight, r = rand(), bb = v.bb, heads = v.n === 2, big = v.seats[v.i].bet >= bb && !v.hist.some(function (x) { return x[0] === v.i; });
    if (!R.raises || R.raiser < 0) { if (heads && !big && R.eff > 11) return p < PF.open2 ? raise(v, (2.2 + (r < 0.3 ? 0.4 : 0)) * bb) : pass(v); return medium(v, rand); }
    var K = ranges(v, R.foes), L = K.L[R.raiser] || 0.2, first = v.hist.some(function (x) { return x[0] === v.i && x[1] === 'raise'; }), odds = R.price, last = R.raiser >= v.n - 2 || R.raiser < 2;
    if (o.call > o.stack * 0.28 || o.cur >= R.eff * bb * 0.5) { // for (nearly) everything: is the price right?
      var eq = against(v, R.foes.filter(function (j) { return v.seats[j].acted || v.seats[j].all; }), K, v.quick ? 250 : 700, rand);
      return eq > odds + (R.behind ? 0.04 : PF.edge) + (v.tour ? 0.015 : 0) ? (o.raise && !o.allInCall && eq > 0.5 ? raise(v, o.max) : stay(v)) : pass(v);
    }
    if (R.eff <= 18 && R.raises === 1 && p < L * 0.45) return raise(v, o.max);
    var up = v.seats[R.raiser].seen, give = Math.max(0.2, Math.min(1.2, ((up[7] + 4) / (up[6] + 8) - 0.3) / 0.3)), price = Math.pow(0.28 / Math.max(0.1, odds), 0.9), crowd = Math.pow(0.85, Math.max(0, R.foes.length - 1 - R.behind)), keep, more;
    if (R.raises === 1) {
      more = L * PF.three;
      keep = big ? L * PF.bb * price + 0.03 : v.i === 0 && v.n > 2 ? L * PF.sb * price : L * PF.cold * (R.behind > 2 ? 0.8 : 1);
      if (p < more || p > keep * 0.8 && p < keep * 1.3 && R.behind < 3 && r < PF.bluff * v.bold * give * crowd) return raise(v, o.cur * (R.last ? 3 : PF.size3) + R.limps * bb);
      return p < keep * crowd ? stay(v) : pass(v);
    }
    more = L * PF.four; keep = first ? Math.max(opens(v.n, v.i) * PF.keep3 * price, L * 0.7) * (R.last ? 1.1 : 0.9) : L * 0.5;
    if (R.raises > 2) keep = L * 0.9;
    if (p < more || R.raises === 2 && first && p > keep && p < keep * 1.15 && r < 0.35 * give) return raise(v, R.eff * bb < o.cur * 5 ? o.max : o.cur * 2.3);
    return p < keep ? stay(v) : pass(v);
  }
  function hard(v, rand) { return v.street === 'pre' ? early(v, rand) : deep(v, rand); }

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

  var api = { decide: decide, view: view, score: score, equity: equity, pct: pct, fit: fit, kind: kind, table: table, opens: opens, again: again };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
