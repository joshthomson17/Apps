/* The table with no host.

   Everyone holds the full game log. Each new entry is agreed by its own little
   election: a majority of the players present must sign it before it counts
   (single-decree Paxos per entry). The player whose turn it is may propose
   directly, so a normal bet settles in one round trip. If they vanish, anyone
   else can propose the timeout, and two players can never see different outcomes.

   Nothing depends on a particular peer:
     - a player who drops is voted "away", which also shrinks the electorate, so
       players can go one after another right down to the last two
     - anyone who returns pulls the signed log from whoever they reach first
     - votes are saved before they are sent, so a crash or reload can't make a
       player contradict themselves
     - if too many vanish at once for a majority, the survivors can agree to carry
       on. Should both halves of a split do that, the heavier history wins.

   This file does no networking, timing or crypto itself (all injected), so
   tools/poker_sim.cjs can put it through crashes and partitions in virtual time. */
var Table = (function () {
  'use strict';
  var E = typeof Engine !== 'undefined' ? Engine : require('./engine.js');

  var REACH = 8000;        // heard from within this = reachable
  var DROP = 15000;        // unreachable this long = voted away. Coming back is automatic, so be quick
  var DROP_DEAL = 10000;   // ...but don't hold up a deal, nothing is at stake yet
  var STALL = 20000;       // connected but not doing its part of the deal
  var AWAY_TURN = 5000;    // clock for a player already voted away
  var OVERRIDE = 12000;    // majority lost this long = offer to carry on without
  var AUTO_OVERRIDE = 18000;
  var RESEND = 1200;
  var PREP = 300;          // let the line-up settle this long before preparing the next deck
  var B = 32;              // ballots are round * B + member index; 0 = whoever's turn it is

  function T(o) {
    this.o = o; this.me = o.me; this.net = o.net; this.now = o.now;
    this.tid = o.tid;                    // hash of the table code
    this.chain = null;                   // {pre, head0, log: [[value, cert]], S, head}
    this.inst = null;                    // the election for the next entry
    this.X = null;                       // card crypto for the current hand
    this.N = null;                       // ...and for the next one, prepared while people read the result
    this.reqs = {};                      // players' signed requests waiting to be logged
    this.later = {};                     // messages for a log position we haven't reached
    this.peers = {};                     // neighbour -> last digest
    this.asked = {};
    this.wantSeat = false; this.lastN = 0;
    this.awake = this.last = this.now();
    this.turnAt = this.headAt = this.dealAt = this.awake;
    this.lostAt = 0; this.voidAt = 0;
    this.inbox = []; this.draining = false; this.dirty = 0;
    var self = this;
    this.net.onEnv = function (e) { self.onEnv(e); };
    this.net.onTell = function (p, m) { self.onTell(p, m); };
    this.net.onDigest = function (p, d) { self.onDigest(p, d); };
    this.net.onLink = function (p, up) { self.onLink(p, up); };
    this.net.extra = function () { return self.digest(); };
  }
  var p = T.prototype;
  function held(x) { return x ? Object.keys(x.raw).sort().join() : ''; }
  function parse(s) { try { return JSON.parse(s); } catch (e) { return null; } }

  /* ---------- basics ---------- */
  p.S = function () { return this.chain && this.chain.S; };
  p.mid = function () { return this.chain ? E.indexOfId(this.chain.S, this.me.id) : -1; };
  p.mine = function () { var i = this.mid(); return i < 0 ? null : this.chain.S.members[i]; };
  p.seat = function () { return this.chain ? E.rosterIdx(this.chain.S, this.mid()) : -1; };
  p.isVoter = function () { var m = this.mine(); return !!m && m.on && !m.left; };
  /* How long a member has been out of touch. After our own sleep or start-up we
     only trust silence we were actually awake to observe. */
  p.silent = function (m) {
    var id = this.chain.S.members[m].id;
    return id === this.me.id ? 0 : Math.min(this.net.age(id), this.now() - this.awake);
  };
  p.reachable = function (m) { var id = this.chain.S.members[m].id; return id === this.me.id || this.net.age(id) < REACH; };
  p.reach = function () { var self = this; return E.voters(this.chain.S).filter(function (m) { return self.reachable(m); }); };
  p.hasQuorum = function () { return this.reach().length >= E.quorum(this.chain.S); };

  p.sign = function (payload) { var s = JSON.stringify(payload); return [this.me.id, s, this.o.sign(this.tid + '|' + s)]; };
  p.check = function (env) { return this.o.verify(env[2], this.tid + '|' + env[1], env[0]); };
  p.say = function (payload, to) {
    var env = this.sign(payload);
    if (to !== this.me.id) this.net.cast(env, to);
    if (!to || to === this.me.id) this.enqueue(env, true);
    return env;
  };
  p.changed = function () { if (this.o.onChange) this.o.onChange(); };
  p.event = function (k, d) { if (this.o.onEvent) this.o.onEvent(k, d); };

  /* ---------- opening a table ---------- */
  p.create = function (cfg) {
    var vs = JSON.stringify({ t: 'gen', cfg: E.normCfg(cfg), id: this.me.id, name: E.cleanName(this.me.name) });
    this.load({ pre: null, head0: this.tid, log: [[vs, { g: this.o.sign(this.tid + '|' + vs) }]] });
    this.wantSeat = true;
    this.save(true);
  };
  p.join = function () { this.wantSeat = true; this.tick(); };

  p.nextHead = function (head, vs) { return this.o.hash(head + '|' + vs); };

  /* Rebuild state by replaying a log, checking every signature. Throws if invalid. */
  p.replay = function (c) {
    var S, head = c.head0, k = 0, self = this;
    if (!Array.isArray(c.log)) throw new Error('no log');
    if (c.pre === null) {
      var g = parse(c.log[0][0]);
      if (g.t !== 'gen' || head !== this.tid || !this.o.verify(c.log[0][1].g, this.tid + '|' + c.log[0][0], g.id)) throw new Error('bad genesis');
      S = E.genesis(g.cfg, g.id, g.name); S.seq = 1; S.w = 1;
      head = this.nextHead(head, c.log[0][0]); k = 1;
    } else S = parse(c.pre);
    c.log.slice(k).forEach(function (en) {
      self.checkCert(S, head, en[0], en[1]);
      var nh = self.nextHead(head, en[0]);
      S = self.step1(S, en[0], nh); head = nh;
    });
    return { S: S, head: head };
  };
  p.step1 = function (S, vs, head) { // one validated transition
    var v = parse(vs), ctx = { head: head };
    if (!v) throw new Error('bad entry');
    if (v.t === 'req') { ctx.q = this.readReq(v.q); if (!ctx.q) throw new Error('bad request'); }
    if (v.t === 'start' && v.bh !== this.o.hash(JSON.stringify(S))) throw new Error('state mismatch');
    if (v.t === 'start' && v.dk && v.dk !== (this.nextDeck(S) || {}).dk) throw new Error('wrong deck');
    return E.apply(S, v, ctx);
  };
  p.checkCert = function (S, head, vs, c) {
    var vh = this.o.hash(vs), v = parse(vs), vt = E.voters(S), seen = {}, n = 0, self = this;
    var ovr = v.t === 'ovr', msg = this.tid + '|' + JSON.stringify(ovr ? ['o', head, v.S] : ['4', head, c.b, vh]);
    (c.s || []).forEach(function (x) {
      if (seen[x[0]] || (ovr ? v.S : vt).indexOf(x[0]) < 0 || vt.indexOf(x[0]) < 0) return;
      if (self.o.verify(x[1], msg, S.members[x[0]].id)) { seen[x[0]] = 1; n++; }
    });
    if (n < (ovr ? v.S.length : E.quorum(S))) throw new Error('not enough signatures');
  };

  /* ---------- log ---------- */
  p.load = function (c) {
    var r = this.replay(c);
    this.chain = { pre: c.pre, head0: c.head0, log: c.log, S: r.S, head: r.head };
    this.moved(null);
  };
  p.commit = function (vs, cert) {
    var c = this.chain, old = c.S, nh = this.nextHead(c.head, vs), S = this.step1(old, vs, nh);
    if (parse(vs).t === 'start') { c.pre = JSON.stringify(old); c.head0 = c.head; c.log = []; } // older history is no longer needed
    c.log.push([vs, cert]);
    c.S = S; c.head = nh;
    this.moved(old);
  };
  p.moved = function (old) { // the agreed state just advanced
    var c = this.chain, S = c.S, h = S.hand, now = this.now(), oh = old && old.hand;
    var acc = (this.o.store.get('acc') || []).filter(function (x) { return x.ph === c.head; })[0];
    this.headAt = now;
    if (!h || h.phase !== 'done') this.doneAt = 0;
    else if (!oh || oh.id !== h.id || oh.phase !== 'done' || !this.doneAt) this.doneAt = now;
    this.inst = { ph: this.chain.head, pb: -1, ab: -1, av: null, z: null, p2: null, vals: {}, votes: {}, prop: null, top: 0, out: {}, seen: {}, retry: 0, sent: now, ov: {} };
    if (acc) { // we had already voted here before a reload: honour it
      this.inst.pb = acc.pb; this.inst.ab = acc.ab; this.inst.av = acc.av; this.inst.z = acc.z;
      if (acc.av) this.inst.vals[this.o.hash(acc.av)] = acc.av;
      if (acc.z) this.enqueue(parse(acc.z).q, false); // the bet we had already put forward
      if (acc.ab >= 0) this.inst.out.v = this.sign(['4', this.inst.ph, acc.ab, this.o.hash(acc.av)]);
    }
    if (!oh || !h || oh.id !== h.id || oh.ai !== h.ai || oh.turn !== h.turn || oh.phase !== h.phase) this.turnAt = now;
    if (!h) this.X = null;
    else if (!this.X || this.X.hid !== h.dk) this.openHand();
    if (E.live(S)) this.N = null;
    this.purge();
    this.save(false);
    this.changed();
    var b = this.later[this.chain.head], q = h && this.later[h.dk], self = this;
    delete this.later[this.chain.head];
    if (h) delete this.later[h.dk];
    (q || []).concat(b || []).forEach(function (e) { self.enqueue(e, false); });
  };

  /* ---------- persistence ---------- */
  p.save = function (nowPlease) {
    if (!nowPlease) { if (!this.dirty) this.dirty = this.now(); return; }
    this.dirty = 0;
    if (!this.chain) return;
    var c = this.chain;
    this.o.store.set('chain', { pre: c.pre, head0: c.head0, log: c.log, raw: this.X ? this.X.raw : {}, hid: this.X ? this.X.hid : null, at: this.now() });
  };
  p.resume = function () {
    var c = this.o.store.get('chain'), self = this;
    if (!c) return false;
    try { this.load(c); } catch (e) { return false; }
    if (this.X && this.X.hid === c.hid) Object.keys(c.raw || {}).forEach(function (k) { self.enqueue(c.raw[k], false); });
    this.wantSeat = true;
    return true;
  };
  p.saveVote = function () {
    var i = this.inst, l = (this.o.store.get('acc') || []).filter(function (x) { return x.ph !== i.ph; });
    this.o.store.set('acc', l.slice(-4).concat([{ ph: i.ph, pb: i.pb, ab: i.ab, av: i.av, z: i.z }]));
  };

  /* ---------- requests: join, bet, sit out, leave... ---------- */
  p.request = function (k, d) {
    var m = this.mine();
    this.lastN = Math.max(this.now(), this.lastN + 1, m ? m.rq + 1 : 0);
    return this.say(['q', k, this.lastN, d || {}]);
  };
  p.act = function (a, to) {
    var h = this.chain.S.hand, i = this.seat();
    if (!h || h.turn !== i || i < 0) return false;
    if (this.pendingAct(i)) return false;
    this.request('act', { h: h.id, i: h.ai, a: a, to: to || 0 });
    this.tick();
    return true;
  };
  p.readReq = function (env) {
    if (!Array.isArray(env) || typeof env[1] !== 'string') return null;
    var a = parse(env[1]);
    if (!a || a[0] !== 'q' || !(a[2] > 0) || !this.check(env)) return null;
    return { k: a[1], n: a[2], d: a[3], id: env[0] };
  };
  p.pendingAct = function (i) {
    var h = this.chain.S.hand;
    if (!h || !h.r[i]) return null;
    var r = this.reqs['act|' + this.chain.S.members[h.r[i].m].id];
    return r && r.q.d.h === h.id && r.q.d.i === h.ai && this.tryReq(r) ? r : null;
  };
  p.pending = function (k) { var r = this.reqs[k + '|' + this.me.id]; return r ? r.q : null; };
  p.tryReq = function (r) {
    try { E.apply(this.chain.S, { t: 'req' }, { head: 'x', q: r.q }); return true; } catch (e) { return false; }
  };
  p.purge = function () {
    var S = this.chain.S, now = this.now(), self = this;
    Object.keys(this.reqs).forEach(function (k) {
      var r = self.reqs[k], q = r.q, i = E.indexOfId(S, q.id);
      var stale = q.k === 'act' ? (!S.hand || S.hand.id !== q.d.h || S.hand.ai > q.d.i) : (i >= 0 && q.n <= S.members[i].rq);
      if (stale || now - r.at > 60000) delete self.reqs[k];
    });
  };

  /* ---------- incoming ---------- */
  p.enqueue = function (env, own) {
    this.inbox.push([env, own]);
    if (this.draining) return;
    this.draining = true;
    try { while (this.inbox.length) { var x = this.inbox.shift(); this.handle(x[0], x[1]); } }
    finally { this.draining = false; }
    this.drive();
  };
  p.onEnv = function (env) {
    if (Array.isArray(env) && env.length === 3 && typeof env[0] === 'string' && typeof env[1] === 'string') this.enqueue(env, false);
  };
  p.defer = function (key, env) {
    var ks = Object.keys(this.later);
    if (!this.later[key] && ks.length > 6) delete this.later[ks[0]];
    var l = this.later[key] = this.later[key] || [];
    if (l.length < 120) l.push(env);
  };
  p.handle = function (env, own) {
    var a = parse(env[1]);
    if (!Array.isArray(a)) return;
    var k = a[0];
    if (k === 'x') { if (own || this.check(env)) this.event('chat', { id: env[0], d: a[1] }); return; }
    if (k === 'q') {
      var key = a[1] + '|' + env[0], had = this.reqs[key];
      if (had && had.q.n >= a[2]) return;
      var q = this.readReq(env);
      if (!q) return;
      this.reqs[key] = { q: q, env: env, at: this.now() };
      if (this.chain) { this.purge(); this.changed(); }
      return;
    }
    if (!this.chain) return;
    if (k === 's') return this.onSide(env, a, own);
    if (a[1] !== this.chain.head) {
      if (!own && !(this.past && this.past[a[1]])) this.defer(a[1], env);
      return;
    }
    var S = this.chain.S, from = E.indexOfId(S, env[0]);
    if (from < 0 || (!own && !this.check(env))) return;
    if (k === '1') this.onPrepare(from, a[2]);
    else if (k === '2') this.onPromise(from, a[2], a[3], a[4], a[5]);
    else if (k === '3') this.onAccept(from, a[2], a[3], a[4]);
    else if (k === '4') this.onVote(from, a[2], a[3], env[2]);
    else if (k === 'o') this.onOverride(from, a[2], env[2]);
  };

  /* ---------- the election for one log entry ---------- */
  p.onPrepare = function (from, b) {
    var i = this.inst;
    if (!(b >= B) || b % B !== from || !this.isVoter()) return;
    i.top = Math.max(i.top, b);
    var to = this.chain.S.members[from].id;
    if (b > i.pb) { i.pb = b; this.saveVote(); this.say(['2', i.ph, b, 1, i.ab, i.av], to); }
    else if (b < i.pb) this.say(['2', i.ph, b, 0, i.pb, null], to);
  };
  p.onPromise = function (from, b, ok, ab, av) {
    var i = this.inst, r = i.prop, vt = E.voters(this.chain.S);
    if (!r || r.b !== b || r.phase !== 1 || vt.indexOf(from) < 0) return;
    if (!ok) { i.top = Math.max(i.top, ab); i.prop = null; delete i.out.p; i.retry = this.now() + 100 + this.o.rand() * 700; return; }
    r.ok[from] = [ab, av];
    var ks = Object.keys(r.ok);
    if (ks.length < E.quorum(this.chain.S)) return;
    // If anyone already accepted a value it may have been decided: must carry it forward.
    var best = -1, vs = r.vs;
    ks.forEach(function (m) { if (r.ok[m][0] > best) { best = r.ok[m][0]; vs = r.ok[m][1]; } });
    r.phase = 2;
    i.out.p = this.say(['3', i.ph, b, vs, best >= 0 ? 1 : 0]);
  };
  p.onAccept = function (from, b, vs, rec) {
    var i = this.inst, h = this.chain.S.hand;
    if (typeof vs !== 'string') return;
    if (b === 0) {
      var q = parse(vs);
      q = q && q.t === 'req' && this.readReq(q.q);
      if (!q || q.k !== 'act' || !E.live(this.chain.S) || h.turn < 0 || h.r[h.turn].m !== from || q.id !== this.chain.S.members[from].id) return;
    } else if (!(b >= B) || b % B !== from) return;
    i.top = Math.max(i.top, b);
    i.vals[this.o.hash(vs)] = vs;
    if (!i.p2 || b > i.p2.b) i.p2 = { b: b, vs: vs, rec: rec, ok: null };
    this.tryVote();
    this.tally(b, this.o.hash(vs));
  };
  p.tryVote = function () {
    var i = this.inst, x = i.p2;
    if (!x || !this.isVoter() || x.b < i.pb || x.b <= i.ab) return;
    if (x.ok === null) x.ok = this.valid(x.vs);
    if (!x.ok || (!x.rec && !this.agree(parse(x.vs)))) return;
    i.pb = x.b; i.ab = x.b; i.av = x.vs;
    this.saveVote();
    i.out.v = this.say(['4', i.ph, x.b, this.o.hash(x.vs)]);
  };
  p.onVote = function (from, b, vh, sig) {
    var k = b + '|' + vh, i = this.inst;
    if (E.voters(this.chain.S).indexOf(from) < 0) return;
    (i.votes[k] = i.votes[k] || {})[from] = sig;
    this.tally(b, vh);
  };
  p.tally = function (b, vh) {
    var i = this.inst, v = i.votes[b + '|' + vh], vs = i.vals[vh];
    if (!v || !vs) return;
    var ks = Object.keys(v);
    if (ks.length < E.quorum(this.chain.S)) return;
    this.finish(vs, { b: b, s: ks.map(function (m) { return [Number(m), v[m]]; }) });
  };
  p.finish = function (vs, cert) {
    this.past = this.past || {};
    var ks = Object.keys(this.past);
    if (ks.length > 60) this.past = {};
    this.past[this.chain.head] = 1;
    try { this.commit(vs, cert); } catch (e) { this.event('error', String(e && e.message)); }
  };
  p.valid = function (vs) {
    var v = parse(vs);
    if (!v || v.t === 'ovr' || v.t === 'gen') return false;
    try { this.step1(this.chain.S, vs, 'probe'); return true; } catch (e) { return false; }
  };

  /* Rules everyone can check for themselves are in the engine. These are the
     judgement calls ("time's up", "she's gone"), where each voter consults its own
     clock and links, so a majority has to have seen it too. */
  p.agree = function (v) {
    var S = this.chain.S, X = this.X, now = this.now();
    switch (v.t) {
      case 'time': return this.turnLeft() <= 700 && !this.pendingAct(S.hand.turn);
      case 'drop': return this.silent(v.m) > this.dropAfter() - 3000;
      case 'deal': return !!X && X.dh === v.dh;
      case 'stall': return now - Math.max(this.dealAt, this.awake) > STALL - 2000 && !X.dh && this.blame() === v.m;
      case 'settle': var c = this.showdown(); return !!c && JSON.stringify(c) === JSON.stringify(v);
      default: return true;
    }
  };
  p.dropAfter = function () { var h = this.chain.S.hand; return h && h.phase === 'deal' ? DROP_DEAL : DROP; };
  p.turnLimit = function () {
    var S = this.chain.S, h = S.hand;
    if (!E.live(S) || h.turn < 0) return Infinity;
    var m = h.r[h.turn].m;
    if (!S.members[m].on || (S.cfg.tour && S.members[m].sit)) return AWAY_TURN;
    if (!this.reachable(m)) return (S.cfg.turn || 45) * 1000; // no-clock tables still can't wait for a ghost
    return S.cfg.turn ? S.cfg.turn * 1000 : Infinity;
  };
  p.turnLeft = function () { return this.turnLimit() - (this.now() - Math.max(this.turnAt, this.awake)); };

  /* ---------- what should happen next? ---------- */
  p.wanted = function () { // -> [value, extra patience in ms] or null
    var S = this.chain.S, h = S.hand, X = this.X, self = this, now = this.now(), me = this.mid(), k;
    if (E.live(S) && h.turn >= 0) {
      var a = this.pendingAct(h.turn);
      if (a) return [{ t: 'req', q: a.env }, h.r[h.turn].m === me ? 0 : 1500];
    }
    for (k in this.reqs) if (this.reqs[k].q.k !== 'act' && this.tryReq(this.reqs[k])) return [{ t: 'req', q: this.reqs[k].env }, 0];
    var gone = E.voters(S).filter(function (m) { return self.silent(m) > self.dropAfter(); });
    if (gone.length) return [{ t: 'drop', m: gone[0] }, 0];
    if (!E.live(S)) {
      if (!S.run || E.eligible(S).length < 2 || now < this.startAt()) return null;
      return [{ t: 'start', bh: this.o.hash(JSON.stringify(S)), dk: this.nextDeck(S).dk }, 0];
    }
    if (h.phase === 'deal') {
      if (X && X.dh) return [{ t: 'deal', dh: X.dh }, 0];
      if (now - Math.max(this.dealAt, this.awake) > STALL && this.blame() >= 0) return [{ t: 'stall', h: h.id, m: this.blame() }, 0];
      return null;
    }
    if (h.phase === 'show') { var c = this.showdown(); if (c) return [c, 0]; }
    if (E.helpers(S) < E.threshold(S)) {
      if (!this.voidAt) this.voidAt = now;
      if (now - Math.max(this.voidAt, this.awake) > 10000) return [{ t: 'void' }, 0];
    } else this.voidAt = 0;
    if (h.turn >= 0 && this.turnLeft() <= 0) return [{ t: 'time', h: h.id, i: h.ai }, 0];
    return null;
  };
  /* Let people read the result: longer for a showdown, longer still for a run-out. */
  p.startAt = function () {
    var h = this.chain.S.hand, r = h && h.res;
    if (!r) return this.headAt + 1200;
    if (r.t === 'void') return this.doneAt + 2500;
    if (r.t === 'fold') return this.doneAt + 3500;
    return this.doneAt + 7000 + ({ pre: 4500, flop: 3000, turn: 1500 }[h.run] || 0);
  };
  p.propose = function () {
    var i = this.inst, S = this.chain.S, now = this.now(), me = this.mid();
    if (i.prop && now - i.prop.at > 2500 + (me * 311) % 900) { i.prop = null; delete i.out.p; i.retry = now + this.o.rand() * 900; }
    if (i.prop || !this.isVoter() || now < i.retry) return;
    var w = this.wanted();
    if (!w) return;
    var v = w[0], vs = JSON.stringify(v), h = S.hand;
    var myAct = v.t === 'req' && h && h.turn >= 0 && h.r[h.turn].m === me && this.pendingAct(h.turn) && this.pendingAct(h.turn).env === v.q;
    if (myAct && i.pb < 0 && (!i.z || i.z === vs)) { // our own turn: skip straight to the vote
      i.z = vs; this.saveVote();
      i.prop = { b: 0, at: now, phase: 2 };
      i.out.p = this.say(['3', i.ph, 0, vs, 0]);
      return;
    }
    // Otherwise take turns, so that normally only one player proposes at a time.
    if (!i.seen[vs]) i.seen[vs] = now;
    var rs = this.reach(), n = S.members.length;
    rs.sort(function (a, b) { return (a + S.seq) % n - (b + S.seq) % n; });
    if (now - i.seen[vs] < w[1] + Math.max(0, rs.indexOf(me)) * 500) return;
    if (!this.hasQuorum()) return;
    var b = (Math.floor(Math.max(i.top, i.pb, 0) / B) + 1) * B + me;
    i.top = b;
    i.prop = { b: b, at: now, phase: 1, vs: vs, ok: {} };
    i.out.p = this.say(['1', i.ph, b]);
  };

  /* ---------- carrying on without a majority ---------- */
  p.stuck = function () { // voters we've lost, when that costs us the majority
    if (!this.chain || !this.isVoter() || this.hasQuorum()) return null;
    var r = this.reach(), now = this.now();
    return {
      missing: E.voters(this.chain.S).filter(function (m) { return r.indexOf(m) < 0; }),
      survivors: r, since: this.lostAt || now, ready: !!this.lostAt && now - this.lostAt >= OVERRIDE
    };
  };
  p.override = function () {
    var s = this.stuck();
    if (!s || !s.ready) return false;
    this.inst.out.o = this.say(['o', this.inst.ph, s.survivors]);
    return true;
  };
  p.onOverride = function (from, S, sig) {
    var i = this.inst;
    if (!Array.isArray(S) || S.indexOf(from) < 0) return;
    var k = JSON.stringify(S);
    (i.ov[k] = i.ov[k] || { S: S, sigs: {} }).sigs[from] = sig;
    this.tryOverride();
  };
  p.tryOverride = function () {
    var i = this.inst, me = this.mid(), s = this.stuck();
    // Join in only if we have independently seen the same people go missing.
    var ov = s && s.ready && i.ov[JSON.stringify(s.survivors)];
    if (ov && !ov.sigs[me]) { i.out.o = this.say(['o', i.ph, ov.S]); return; }
    for (var k in i.ov) {
      ov = i.ov[k];
      if (ov.S.every(function (m) { return ov.sigs[m]; })) {
        this.finish(JSON.stringify({ t: 'ovr', S: ov.S }), { s: ov.S.map(function (m) { return [m, ov.sigs[m]]; }) });
        return;
      }
    }
  };

  /* ---------- catching up ---------- */
  p.standing = function () { // 0 = stuck, 1 = alone, 2 = a live majority of several
    var r = this.reach(), S = this.chain.S, self = this;
    r = r.filter(function (m) { var d = self.peers[S.members[m].id]; return !d || d.f === S.fk || self.now() - d.at > REACH; });
    return r.length >= E.quorum(S) ? Math.min(2, r.length) : 0;
  };
  p.digest = function () {
    if (!this.chain) return { n: 0 };
    var c = this.chain;
    return { h: c.head, f: c.S.fk, w: c.S.w, n: c.S.seq, c: this.standing(), k: this.X || this.N ? this.o.hash(held(this.X) + '|' + held(this.N)).slice(0, 12) : '' };
  };
  /* Is their history the one to follow? Same branch: the longer one. Different
     branches: a live group beats a loner, then the most votes behind it wins. */
  p.better = function (d) {
    var m = this.digest();
    if (!d.h) return false;
    if (!m.h) return true;
    if (d.h === m.h) return false;
    if (d.f !== m.f && d.c !== m.c) return d.c > m.c;
    if (d.w !== m.w) return d.w > m.w;
    return d.h < m.h;
  };
  p.onLink = function (peer, up) {
    var self = this;
    if (up && this.inst) Object.keys(this.inst.out).forEach(function (k) { self.net.push(peer, self.inst.out[k]); });
    if (up) Object.keys(this.reqs).forEach(function (k) { self.net.push(peer, self.reqs[k].env); });
    if (!up) delete this.peers[peer];
    this.changed();
  };
  p.onDigest = function (peer, d) {
    d.at = this.now();
    this.peers[peer] = d;
    if (!d.h) return;
    var c = this.chain;
    if (this.better(d) || (c && d.h === c.head && d.k !== this.digest().k)) {
      if (this.now() - (this.asked[peer] || 0) < 900) return;
      this.asked[peer] = this.now();
      this.net.tell(peer, { t: 'get', h: c ? c.head : null, x: this.X && this.X.hid, k: this.X ? Object.keys(this.X.raw) : [], y: this.N && this.N.hid, j: this.N ? Object.keys(this.N.raw) : [] });
    }
  };
  p.onTell = function (peer, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'get') this.onGet(peer, m);
    else if (m.t === 'put') this.onPut(peer, m);
    else if (m.t === 'peek') this.onPeek(peer, m);
    else if (m.t === 'peeked') this.onPeeked(peer, m);
  };
  p.onGet = function (peer, m) {
    var c = this.chain, self = this, X = this.X;
    if (!c) return;
    var out = { t: 'put', d: this.digest(), hid: X && X.hid }, at = -1, head = c.head0;
    if (m.h === head) at = 0;
    c.log.forEach(function (en, i) { head = self.nextHead(head, en[0]); if (head === m.h) at = i + 1; });
    if (at >= 0 && m.h !== this.tid) { out.base = m.h; out.log = c.log.slice(at); }
    else { out.pre = c.pre; out.head0 = c.head0; out.log = c.log; }
    out.raw = [];
    [X, this.N].forEach(function (x) {
      if (!x) return;
      var has = m.x === x.hid ? m.k : m.y === x.hid ? m.j : [];
      if (!Array.isArray(has)) has = [];
      Object.keys(x.raw).forEach(function (k) { if (has.indexOf(k) < 0) out.raw.push(x.raw[k]); });
    });
    out.q = Object.keys(this.reqs).map(function (k) { return self.reqs[k].env; });
    this.net.tell(peer, out);
  };
  p.onPut = function (peer, m) {
    var c = this.chain, self = this;
    if (!Array.isArray(m.log)) return;
    try {
      if (m.base !== undefined) {
        var at = m.base;
        for (var k = 0; c && k < m.log.length && c.head === at; k++) {
          var en = m.log[k];
          at = this.nextHead(at, en[0]);
          this.checkCert(c.S, c.head, en[0], en[1]);
          this.finish(en[0], en[1]);
        }
      } else {
        var r = this.replay(m), d = { h: r.head, f: r.S.fk, w: r.S.w, c: m.d && m.d.c };
        if (this.better(d)) {
          if (c && c.S.fk !== r.S.fk) this.event('fork', null);
          var old = c && c.S;
          this.chain = { pre: m.pre, head0: m.head0, log: m.log, S: r.S, head: r.head };
          this.moved(old);
        }
      }
    } catch (e) { this.event('error', 'sync: ' + (e && e.message)); return; }
    (m.raw || []).concat(m.q || []).forEach(function (e) { self.onEnv(e); });
    this.drive();
  };

  /* ---------- the cards ---------- */
  var GROUPS = { f: [0, 1, 2], t: [3], r: [4] };
  function deck(hid, n, t, me, ms, ids) { // hid = the deck's name; ms = member index of each player in it
    return { hid: hid, n: n, t: t, me: me, ms: ms, ids: ids, raw: {}, msg: {}, ok: {}, busy: {}, bad: {}, J: null, deck: null, dh: null, parts: {}, hole: null, open: {} };
  }
  p.openHand = function () {
    var S = this.chain.S, h = S.hand;
    this.dealAt = this.now();
    if (this.X) { this.past = this.past || {}; this.past[this.X.hid] = 1; }
    if (this.N && this.N.hid === h.dk) this.X = this.N; // shuffled already: straight to the deal
    else this.X = deck(h.dk, h.r.length, E.threshold(S), this.seat(), h.r.map(function (q) { return q.m; }), h.r.map(function (q) { return S.members[q.m].id; }));
    this.N = null;
  };
  /* The next deck's name is fixed by the last hand, the branch of history and who
     will be playing, so everyone can work on the same one before the hand starts.
     A deck prepared for people who then change is simply dropped, unopened. */
  p.nextDeck = function (S) {
    var ms = E.nextRoster(S);
    if (!ms) return null;
    var ids = ms.map(function (m) { return S.members[m].id; });
    return { dk: this.o.hash(JSON.stringify(['deck', this.tid, S.lh || '', S.fk, ids])), ms: ms, ids: ids };
  };
  p.prepare = function () { // called on every tick between hands
    var c = this.chain, self = this;
    if (E.live(c.S)) return;
    if (this.prepFor === c.head) { if (this.N || !this.prepDue || this.now() < this.prepDue) return; }
    else { this.prepFor = c.head; this.prepDue = this.now() + PREP; this.nd = this.nextDeck(c.S); if (this.N && (!this.nd || this.nd.dk !== this.N.hid)) this.N = null; return; }
    var d = this.nd;
    this.prepDue = 0;
    if (!d) return;
    this.N = deck(d.dk, d.ms.length, E.majority(d.ms.length), d.ms.indexOf(this.mid()), d.ms, d.ids);
    var q = this.later[d.dk] || [];
    delete this.later[d.dk];
    q.forEach(function (e) { self.enqueue(e, false); });
  };
  p.onSide = function (env, a, own) { // ['s', deck name, key, body], key = kind + author's place in the hand
    var X = this.X && a[1] === this.X.hid ? this.X : this.N && a[1] === this.N.hid ? this.N : null, key = a[2];
    if (!X) { if (!own && !(this.past && this.past[a[1]])) this.defer(a[1], env); return; }
    if (X.raw[key] || typeof key !== 'string') return;
    var g = /^(k|s|h|f|t|r|o\d:)(\d)$/.exec(key);
    if (!g || X.ids[Number(g[2])] !== env[0] || (!own && !this.check(env))) return;
    X.raw[key] = env; X.msg[key] = a[3];
    if (X === this.X && this.chain.S.hand.phase === 'deal') this.dealAt = this.now(); // progress
    this.save(false);
  };
  p.post = function (X, key, body) {
    if (!X.raw[key]) this.say(['s', X.hid, key, body]);
  };
  p.run = function (X, key, fn, args, cb) { // one background crypto job per key
    var self = this;
    if (X.busy[key]) return;
    X.busy[key] = 1;
    this.o.exec(fn, args, function (r) {
      if (self.X !== X && self.N !== X) return; // that hand is over
      cb(r);
      self.drive(); self.changed();
    });
  };
  p.accuse = function (X, i, what) {
    if (X.bad[i]) return;
    X.bad[i] = what;
    this.event('cheat', { m: X.ms[i], what: what });
  };
  /* Do whatever this hand needs from us right now. Safe to call any time: every
     step is worked out from the log and the messages held, never from memory of
     what was "in progress", so it picks up cleanly after a reload. */
  p.drive = function () {
    var S = this.S();
    if (this.draining || !S) return;
    if (E.live(S)) { if (this.X) this.work(this.X, S.hand); }
    else if (this.N) this.work(this.N, null);
  };
  p.work = function (X, h) { // h = null while only preparing: shuffle and check, but open nothing
    var self = this, me = X.me, n = X.n, M = X.msg, who = this.me, i;
    var base = { seed: who.seed, sk: who.sk, hid: X.hid, me: me, i: me, ids: X.ids, t: X.t, n: n };
    var job = function (o) { return Object.assign({}, base, o); };

    if (me >= 0 && !M['k' + me]) this.run(X, 'dkg', 'dkg', job({}), function (r) { self.post(X, 'k' + me, r); });
    var ks = [];
    for (i = 0; i < n; i++) if (M['k' + i]) ks.push(M['k' + i]);
    if (ks.length === n && !X.J) this.run(X, 'join', 'join', job({ msgs: ks }), function (r) {
      if (r.bad.length) r.bad.forEach(function (b) { self.accuse(X, b, 'key'); }); else X.J = r;
    });
    if (!X.J) return;

    var prev = function (j) { return j ? M['s' + (j - 1)].d : null; };
    for (i = 0; i < n && M['s' + i]; i++);
    if (i === me) this.run(X, 'shuffle', 'shuffle', job({ Y: X.J.Y, prev: prev(me) }), function (r) { self.post(X, 's' + me, r); });
    var all;
    for (i = 0; i < n && !(h && h.dh); i++) {
      if (!M['s' + i]) break;
      if (X.ok['s' + i]) continue;
      if (i === me) { X.ok['s' + i] = 1; continue; }
      (function (j) {
        self.run(X, 'vs' + j, 'checkShuffle', { hid: X.hid, i: j, Y: X.J.Y, prev: prev(j), m: M['s' + j] }, function (r) {
          if (r) X.ok['s' + j] = 1; else self.accuse(X, j, 'shuffle');
        });
      })(i);
    }
    for (i = 0, all = true; i < n; i++) if (!X.ok['s' + i]) all = false;
    if (!all && h && h.dh && M['s' + (n - 1)]) all = true; // rejoining: a majority already vouched for this deck's hash
    if (all && !X.dh) { X.deck = M['s' + (n - 1)].d; this.run(X, 'dh', 'deckHash', { hid: X.hid, deck: X.deck }, function (r) { X.dh = r; }); }
    if (!h || !X.dh || X.dh !== h.dh) return; // cards start moving only once the table has agreed on this deck

    if (me >= 0) {
      if (!M['h' + me]) this.run(X, 'dealOut', 'dealOut', job({ x: X.J.x, deck: X.deck }), function (r) { self.post(X, 'h' + me, r); });
      if (!X.hole) {
        this.run(X, 'own', 'share', { seed: who.seed, hid: X.hid, x: X.J.x, deck: X.deck, idx: [2 * me, 2 * me + 1], tag: 'hole' + me }, function (r) { self.part('H', me, r.D); });
        for (i = 0; i < n; i++) if (i !== me && M['h' + i]) (function (j) {
          self.run(X, 'in' + j, 'takeIn', job({ i: j, X: X.J.X, deck: X.deck, m: M['h' + j] }), function (D) { if (D) self.part('H', j, D); else self.accuse(X, j, 'share'); });
        })(i);
        this.tryOpen('H', [2 * me, 2 * me + 1], function (c) { X.hole = c; });
      }
    }
    this.needed().forEach(function (g) {
      if (X.open[g]) return;
      var idx = g[0] === 'o' ? [2 * Number(g[1]), 2 * Number(g[1]) + 1] : GROUPS[g].map(function (c) { return 2 * n + c; });
      if (me >= 0 && !M[g + me]) self.run(X, 'sh' + g, 'share', { seed: who.seed, hid: X.hid, x: X.J.x, deck: X.deck, idx: idx, tag: g }, function (r) { self.post(X, g + me, r); });
      for (var k = 0; k < n; k++) if (M[g + k]) (function (j) {
        self.run(X, 'vc' + g + j, 'checkShare', { hid: X.hid, X: X.J.X, n: n, deck: X.deck, i: j, idx: idx, tag: g, m: M[g + j] }, function (r) {
          if (r) self.part(g, j, M[g + j].D); else self.accuse(X, j, 'share');
        });
      })(k);
      self.tryOpen(g, idx, function (c) { X.open[g] = c; });
    });
  };
  p.part = function (g, i, D) { (this.X.parts[g] = this.X.parts[g] || {})[i] = D; };
  p.tryOpen = function (g, idx, cb) {
    var X = this.X, ps = X.parts[g] || {}, ks = Object.keys(ps);
    if (ks.length < X.t) return;
    this.run(X, 'open' + g, 'open', { deck: X.deck, idx: idx, t: X.t, parts: ks.map(function (k) { return [Number(k), ps[k]]; }) }, function (r) { if (r) cb(r); });
  };
  /* Which cards does the agreed state say are now public? Never sooner. */
  p.needed = function () {
    var h = this.chain.S.hand, at = { flop: 1, turn: 2, river: 3, show: 3 }[h.phase] || 0, g = ['f', 't', 'r'].slice(0, at);
    if (h.phase === 'show') h.r.forEach(function (q, i) { if (!q.f) g.push('o' + i + ':'); });
    return g;
  };
  p.board = function () {
    var S = this.S(), h = S && S.hand, X = this.X;
    if (!h) return [];
    if (h.res && h.res.b) return h.res.b;
    if (!X) return [];
    var o = X.open, b = [];
    if (o.f) { b = o.f.slice(); if (o.t) { b = b.concat(o.t); if (o.r) b = b.concat(o.r); } }
    return b;
  };
  p.shown = function () { // hole cards opened to the whole table
    var S = this.S(), h = S && S.hand, X = this.X, o = {};
    if (h && h.res && h.res.c) return h.res.c;
    if (h && X) h.r.forEach(function (q, i) { if (X.open['o' + i + ':']) o[i] = X.open['o' + i + ':']; });
    return o;
  };
  /* Someone who is out of the game may watch it face up. They ask each player still in the hand,
     whose phone shows its own cards only to a member the agreed log says is out, and only by tell(), which nobody else
     can read: it goes over the direct link or, through a relay, sealed to them. */
  p.peek = function () { var X = this.X; return X && this.peeks && this.peeks.hid === X.hid && E.out(this.chain.S, this.mid()) ? this.peeks.o : {}; };
  p.askPeek = function () {
    var S = this.chain.S, h = S.hand, X = this.X, now = this.now(), self = this;
    if (!X || !E.live(S) || h.phase === 'deal' || !E.out(S, this.mid())) return;
    if (!this.peeks || this.peeks.hid !== X.hid) this.peeks = { hid: X.hid, o: {}, at: 0 };
    if (now - this.peeks.at < RESEND) return;
    this.peeks.at = now;
    h.r.forEach(function (q, i) { if (!q.f && !self.peeks.o[i]) self.net.tell(X.ids[i], { t: 'peek', x: X.hid }); });
  };
  p.onPeek = function (peer, m) {
    var c = this.chain, X = this.X;
    if (c && X && X.hole && m.x === X.hid && E.live(c.S) && E.out(c.S, E.indexOfId(c.S, peer))) this.net.tell(peer, { t: 'peeked', x: X.hid, c: X.hole });
  };
  p.onPeeked = function (peer, m) {
    var X = this.X, i = X ? X.ids.indexOf(peer) : -1, c = m.c, ok = function (q) { return q === Math.floor(q) && q >= 0 && q < 52; };
    if (i < 0 || !this.peeks || this.peeks.hid !== m.x || m.x !== X.hid || !Array.isArray(c) || c.length !== 2 || !ok(c[0]) || !ok(c[1]) || c[0] === c[1]) return;
    this.peeks.o[i] = c.slice(); this.changed();
  };
  p.showdown = function () {
    var h = this.chain.S.hand, b = this.board(), c = this.shown();
    if (b.length !== 5 || h.r.some(function (q, i) { return !q.f && !c[i]; })) return null;
    return { t: 'settle', b: b, c: c };
  };
  p.blame = function () { // who is the deal waiting for? -> member index
    var X = this.X, h = this.chain.S.hand, i;
    if (!X) return -1;
    for (i = 0; i < X.n; i++) if (X.bad[i]) return h.r[i].m;
    for (i = 0; i < X.n; i++) if (!X.msg['k' + i]) return h.r[i].m;
    for (i = 0; i < X.n; i++) if (!X.msg['s' + i]) return h.r[i].m;
    return -1;
  };

  /* ---------- heartbeat ---------- */
  p.tick = function () {
    var now = this.now(), self = this;
    if (now - this.last > 4000) { this.awake = now; this.lostAt = 0; this.voidAt = 0; } // we were asleep
    this.last = now;
    if (this.chain) {
      var m = this.mine();
      if (this.wantSeat && (!m || m.left) && !this.pending('join')) this.request('join', { name: this.me.name });
      else if (m && !m.left && !m.on && !this.pending('back')) this.request('back');
      if (this.isVoter() && !this.hasQuorum()) {
        if (!this.lostAt) this.lostAt = now;
        // Between hands no pot is at stake, so don't make anyone press a button.
        if (!E.live(this.chain.S) && now - this.lostAt > AUTO_OVERRIDE && !this.inst.ov[JSON.stringify(this.reach())]) this.override();
      } else this.lostAt = 0;
      this.tryOverride();
      this.tryVote();
      this.propose();
      if (now - this.inst.sent > RESEND) {
        this.inst.sent = now;
        Object.keys(this.inst.out).forEach(function (k) { self.relay(self.inst.out[k]); });
        var mine = Object.keys(this.reqs).filter(function (k) { return self.reqs[k].q.id === self.me.id; });
        mine.forEach(function (k) { self.relay(self.reqs[k].env); });
      }
      this.prepare();
      this.drive();
      this.askPeek();
    }
    if (this.dirty && now - this.dirty > 400) this.save(true);
  };
  p.relay = function (env) { this.net.cast(env); };

  if (typeof module !== 'undefined' && module.exports) module.exports = T;
  return T;
})();
