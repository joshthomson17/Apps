/* You against the computer. Offers the screens the same surface as Table (table.js),
   but there is nobody to agree with: it deals, runs the clock and plays the other
   seats itself. No networking, timers or DOM here; app.js calls tick(). */
var Solo = (function () {
  'use strict';
  var E = typeof Engine !== 'undefined' ? Engine : require('./engine.js');
  var B = typeof Brain !== 'undefined' ? Brain : require('./bot.js');
  var NAMES = ['Abe', 'Alma', 'Bea', 'Bruno', 'Cora', 'Dora', 'Dex', 'Edie', 'Enzo', 'Finn', 'Flo', 'Gia', 'Hugo', 'Ivy', 'Iggy', 'Jude', 'June', 'Kit', 'Lola', 'Lars', 'Milo', 'Mabel', 'Nell', 'Otis', 'Olga', 'Pia', 'Quinn', 'Rex', 'Rosa', 'Sid', 'Suki', 'Tess', 'Uma', 'Vic', 'Wes', 'Zara', 'Ziggy'];
  var SEEN = { pre: 0, flop: 3, turn: 4, river: 5, show: 5 };

  /* o: {me: {id, name}, now, rand, pick(n) -> fair whole number below n, store, onChange, onEvent} */
  function T(o) {
    this.o = o; this.me = o.me; this.now = o.now;
    this.s = null; this.D = null; this.X = null; this.hist = []; this.seen = {};
    this.bots = {};                 // member index -> {level, tight, bold}
    this.plan = null;               // what the bot to act has decided, and when it will do it
    this.rush = '';                 // 'hand' or 'all': play on without pausing
    this.awake = this.last = this.turnAt = this.headAt = o.now();
    this.doneAt = 0; this.dirty = false;
  }
  var p = T.prototype;

  /* ---------- what the screens ask ---------- */
  p.S = function () { return this.s; };
  p.mid = function () { return this.s ? E.indexOfId(this.s, this.me.id) : -1; };
  p.mine = function () { var i = this.mid(); return i < 0 ? null : this.s.members[i]; };
  p.seat = function () { return this.s ? E.rosterIdx(this.s, this.mid()) : -1; };
  p.pending = p.pendingAct = p.stuck = function () { return null; };
  p.board = function () { return this.D ? this.D.board.slice(0, this.D.n) : []; };
  p.shown = function () {
    var h = this.s && this.s.hand, D = this.D, o = {};
    if (h && h.res && h.res.c) return h.res.c;
    if (h && h.phase === 'show') h.r.forEach(function (q, i) { if (!q.f) o[i] = D.holes[i]; });
    return o;
  };
  p.peek = function () { return this.D && this.s.hand && this.D.hid === this.s.hand.id && E.out(this.s, this.mid()) ? Object.assign({}, this.D.holes) : {}; }; // once you're out, everyone's cards
  p.turnLimit = function () { var S = this.s; return E.live(S) && S.hand.turn >= 0 && S.cfg.turn ? S.cfg.turn * 1000 : Infinity; };
  p.turnLeft = function () { return this.turnLimit() - (this.now() - Math.max(this.turnAt, this.awake)); };
  /* Is the player only watching? (folded, or knocked out) */
  p.watching = function () { var i = this.seat(), h = this.s.hand; return !!h && (i < 0 || h.r[i].f); };

  /* ---------- setting up ---------- */
  p.name = function () { // a fresh name, with an initial nobody else has if possible
    var S = this.s, used = S.members.map(function (m) { return m.name.toLowerCase(); }).concat(this.me.name.toLowerCase());
    var free = NAMES.filter(function (n) { return used.indexOf(n.toLowerCase()) < 0; });
    var apart = free.filter(function (n) { return used.every(function (u) { return u[0] !== n[0].toLowerCase(); }); });
    if (apart.length) free = apart;
    return free[this.o.pick(free.length)];
  };
  p.create = function (cfg, count, level) {
    var i, wide = this.o.rand;
    this.s = E.genesis(cfg, this.me.id, this.me.name);
    this.bots = {};
    for (i = 1; i <= Math.max(1, Math.min(E.MAX_SEATS - 1, count)); i++) {
      this.ask('join', 'bot' + i, { name: this.name() });
      this.bots[i] = { level: level, tight: 0.88 + wide() * 0.26, bold: 0.75 + wide() * 0.5 };
    }
    this.s.btn = this.o.pick(i) - 1; // anyone may start with the button
    this.ask('run', this.me.id, { run: true });
    this.moved(null);
  };
  p.save = function () { // called after every change, so there is rarely anything left to do
    if (!this.dirty || !this.s) return;
    this.dirty = false;
    this.o.store.set('chain', { v: 1, S: this.s, D: this.D, hist: this.hist, seen: this.seen, bots: this.bots });
  };
  p.resume = function () {
    var c = this.o.store.get('chain'), self = this;
    if (!c || c.v !== 1 || !c.S || !c.bots) return false;
    this.s = c.S; this.D = c.D; this.hist = c.hist; this.seen = c.seen; this.bots = c.bots;
    if (this.mid() < 0) return false;
    this.s.members.forEach(function (m) { if (m.id !== self.me.id && m.name.toLowerCase() === self.me.name.toLowerCase()) m.name = self.name(); });
    this.look(); this.turnAt = this.headAt = this.doneAt = this.awake = this.last = this.now();
    return true;
  };
  p.look = function () { var i = this.seat(); this.X = this.D && this.s.hand ? { hid: this.D.hid, hole: i >= 0 ? this.D.holes[i] : null } : null; };

  /* ---------- changing the state ---------- */
  p.apply = function (v, q) {
    var old = this.s, h = old.hand, i = h ? h.ai : 0, street = h && h.phase;
    this.s = E.apply(old, v, { head: v.id || '', q: q });
    h = this.s.hand;
    if (street && h && h.id === old.hand.id && h.ai !== i) this.watch(old.hand, h.last, street);
    return old;
  };
  /* Keep the betting so far, and how each player tends to play, from what the whole table saw. */
  p.watch = function (h, last, street) {
    var i = last[0], a = last[1], q = h.r[i], up = a === 'bet' || a === 'raise', k = this.seen[q.m] = this.seen[q.m] || [0, 0, 0, 0, 0, 0, 0, 0];
    if (street === 'pre') {
      var ups = this.hist.filter(function (x) { return x[1] === 'raise'; }).length, n = h.r.length; for (var z = 8; z < 12; z++) k[z] = k[z] || 0;
      if (!ups && !(i === 1 && h.cur <= q.bet)) { k[10] += B.opens(n, i); if (up) k[11]++; } else if (ups === 1) { k[8] += B.again(n); if (up) k[9]++; } // raises first in and re-raises: how many were due, how many came
      if (!this.hist.some(function (x) { return x[0] === i; })) { k[0]++; if (up || a === 'call') k[1]++; }
      else if (h.cur > q.bet && this.hist.some(function (x) { return x[0] === i && x[1] === 'raise'; })) { k[6]++; if (a === 'fold') k[7]++; } } // hands, hands played; own raise re-raised, gave up
    else { if (h.cur > q.bet) { k[2]++; if (a === 'fold') k[3]++; } k[4]++; if (up) k[5]++; } // bets faced, folds; turns, bets
    this.hist.push([i, a, last[2], street]);
  };
  p.ask = function (k, id, d) { var i = E.indexOfId(this.s, id); return this.apply({ t: 'req' }, { k: k, id: id, n: i < 0 ? 1 : this.s.members[i].rq + 1, d: d || {} }); };
  p.moved = function (old) {
    var h = this.s.hand, oh = old && old.hand, now = this.now();
    this.headAt = now; this.plan = null;
    if (!h || !oh || h.id !== oh.id || h.ai !== oh.ai || h.phase !== oh.phase) this.turnAt = now;
    this.fresh = !!h && (!oh || h.id !== oh.id ? 2 : h.phase !== oh.phase ? 1 : 0); // cards are on their way to the table
    if (h && h.phase === 'done' && (!oh || oh.phase !== 'done')) this.doneAt = now;
    if (this.D && h && SEEN[h.phase] !== undefined) this.D.n = SEEN[h.phase];
    this.look(); this.dirty = true;
    if (!this.rush) { this.save(); this.o.onChange(); }
  };
  p.request = function (k, d) {
    try {
      var old = this.ask(k, this.me.id, d);
      if (k === 'reset') { this.D = null; this.hist = []; if (!this.s.run) this.ask('run', this.me.id, { run: true }); }
      this.moved(old);
    } catch (e) { if (this.o.onEvent) this.o.onEvent('error', String(e && e.message)); }
  };
  p.act = function (a, to) { return this.s.hand && this.s.hand.turn === this.seat() ? this.play(this.mid(), a, to) : false; };
  p.play = function (m, a, to) {
    var h = this.s.hand;
    if (!E.live(this.s) || h.turn < 0 || h.r[h.turn].m !== m) return false;
    this.moved(this.ask('act', this.s.members[m].id, { h: h.id, i: h.ai, a: a, to: to || 0 }));
    return true;
  };
  p.deal = function () {
    var self = this, old = this.s, d = [], i, j, t;
    if (!this.s.cfg.tour) this.s.members.forEach(function (m, k) { if (self.bots[k] && !m.stack) self.ask('rebuy', m.id); });
    for (i = 0; i < 52; i++) d.push(i);
    for (i = 51; i > 0; i--) { j = this.o.pick(i + 1); t = d[i]; d[i] = d[j]; d[j] = t; }
    var id = 'h' + this.s.seq + '.' + this.o.pick(1e9);
    this.apply({ t: 'start', id: id });
    var n = this.s.hand.r.length;
    this.D = { hid: id, holes: this.s.hand.r.map(function (_, k) { return [d[k], d[n + k]]; }), board: d.slice(2 * n, 2 * n + 5), n: 0 };
    this.hist = [];
    this.apply({ t: 'deal', dh: id });
    this.moved(old);
  };

  /* ---------- the other players ---------- */
  p.think = function (m) {
    var S = this.s, h = S.hand, i = h.turn, b = this.bots[m], R = this.o.rand;
    var v = B.view(S, i, this.D.holes[i], this.board(), this.hist, this.seen, { level: b.level, tight: b.tight, bold: b.bold, quick: !!this.rush });
    var d = B.decide(v, R), o = v.o, wait;
    if (d.a === 'fold' && h.phase === 'pre' || d.a === 'check') wait = 500 + R() * 600;
    else wait = 750 + R() * 850 + (d.a === 'raise' || o.call > o.stack * 0.25 ? R() * 400 : 0);
    var pause = [0, 900, 1100][this.fresh || 0];
    if (this.watching()) { wait *= 0.4; pause *= 0.7; }
    d.at = this.turnAt + pause + wait;
    return d;
  };

  /* Let people read the result: longer for a showdown, longer still for a run-out. */
  p.startAt = function () {
    var h = this.s.hand, r = h && h.res;
    if (!r) return this.headAt + 700;
    if (r.t !== 'show') return this.doneAt + (this.watching() ? 1800 : 2800);
    return this.doneAt + (this.watching() ? 4200 : 6000) + ({ pre: 4500, flop: 3000, turn: 1500 }[h.run] || 0);
  };
  p.step = function () { // do the next thing that is due; false if nothing is
    var S = this.s, h = S.hand, now = this.now(), old, c, D = this.D;
    if (!E.live(S)) {
      if (!S.run || (S.cfg.tour ? E.eligible(S).length < 2 : !this.mine().stack) || // broke computer players buy back in
        !this.rush && now < this.startAt()) return false;
      this.deal(); return true;
    }
    if (h.phase === 'show') {
      if (!this.rush && now < this.turnAt + 700) return false;
      c = {}; h.r.forEach(function (q, i) { if (!q.f) c[i] = D.holes[i]; });
      old = this.apply({ t: 'settle', b: D.board, c: c }); this.moved(old); return true;
    }
    var m = h.r[h.turn].m;
    if (this.bots[m]) {
      if (!this.plan) this.plan = this.think(m);
      if (!this.rush && now < this.plan.at) return false;
      return this.play(m, this.plan.a, this.plan.to);
    }
    if (this.turnLeft() > 0) return false;
    old = this.apply({ t: 'time', h: h.id, i: h.ai });
    if (this.mine().sit) { this.ask('sit', this.me.id, { sit: false }); if (this.s.run) this.ask('run', this.me.id, { run: false }); } // gone for a while: wait for them
    this.moved(old); return true;
  };
  p.tick = function () {
    var now = this.now();
    if (now - this.last > 4000) this.awake = now; // the page was asleep
    this.last = now;
    if (!this.s) return;
    if (!this.rush) { this.step(); return; }
    var end = now + 40, was = this.rush, id = this.s.hand && this.s.hand.id, over = false;
    do { if (!this.step() || (was === 'hand' && this.s.hand.id !== id)) over = true; } while (!over && this.now() < end);
    if (!over) return;
    this.rush = ''; this.save(); this.o.onChange();
    if (was === 'all' && this.o.onEvent) this.o.onEvent('finished');
  };
  p.next = function () { // don't wait for the pause between hands
    if (E.live(this.s)) { if (this.watching()) this.rush = 'hand'; } else this.doneAt = this.headAt = -1e6;
    this.tick();
  };
  p.finish = function () { if (this.s.cfg.tour && this.mine().place) { this.rush = 'all'; this.o.onChange(); } };

  /* Stand-ins for the network the screens expect. */
  var none = function () {};
  T.mesh = { links: {}, via: {}, age: function () { return 0; }, linked: function () { return []; }, tick: none };
  T.links = { bus: { list: [], up: function () { return 0; } }, tick: none, close: none, wake: none };

  if (typeof module !== 'undefined' && module.exports) module.exports = T;
  return T;
})();
