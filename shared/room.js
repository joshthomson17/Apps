/* A hostless room for turn-based games, on top of the poker app's links and mesh.

   Every phone holds the whole game as a log of signed moves and works out the same
   state from it, so nobody is the host and anyone can drop out, reload and return.
   Only the player whose turn it is may add the next move, which is why this needs no
   voting: there is never more than one honest author for a given place in the log.
   The exception is skipping someone who has gone. If they turn out to have moved
   after all, everyone settles on the same log by a fixed rule (see better()).

   A game supplies pure rules:
     init(cfg, n, rnd)            -> state for n players
     turn(state)                  -> index of the player to move, or -1 when it's over
     apply(state, i, move, rnd)   -> new state (must not change the old one), or throw
     skip(state, i)               -> the move that stands in for an absent player,
                                     or leave skip out if the game can't go on without them
     idle                         -> optional: ms before a player who is here but not moving
                                     may be skipped (two minutes if left out)
   rnd is a random source every phone agrees on: rnd() in [0,1), rnd.int(n) in 0..n-1.
   It is fixed by the log so far, so reloading can't re-roll. Hidden information (racks,
   hands) is hidden by the screen, not by cryptography: fine among friends. */
var Room = (function () {
  'use strict';
  var NEAR = 8000, GONE = 20000, IDLE = 120000, AGAIN = 4000, WHO = 8000;

  function parse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
  function rng(text) {
    var a = 1779033703, b = 3144134277, c = 1013904242, d = 2773480762, i, k;
    for (i = 0; i < text.length; i++) {
      k = text.charCodeAt(i);
      a = b ^ Math.imul(a ^ k, 597399067); b = c ^ Math.imul(b ^ k, 2869860233); c = d ^ Math.imul(c ^ k, 951274213); d = a ^ Math.imul(d ^ k, 2716044179);
    }
    var next = function () { // sfc32
      var t = (((a + b) | 0) + d) | 0; d = (d + 1) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = ((c << 21) | (c >>> 11)); c = (c + t) | 0;
      return (t >>> 0) / 4294967296;
    };
    for (i = 0; i < 16; i++) next();
    next.int = function (n) { return Math.floor(next() * n); };
    return next;
  }

  /* o = {me: {id, name}, rules, max, mesh, sign(text)->sig, verify(sig, text, id), hash(text), now, store {get,set}, onChange, onEvent, seed()} */
  function Core(o) {
    this.o = o; this.me = o.me; this.mesh = o.mesh; this.now = o.now; this.rules = o.rules;
    this.g = null;       // {n, start, head0, log: [env], heads: [..], states: last only, S, players, cfg, tally}
    this.who = {};       // id -> {name, at, n} everyone who has introduced themselves
    this.asked = {}; this.born = this.now(); this.turnAt = this.born; this.awake = this.last = this.born;
    this.lastWho = 0; this.trust = {}; this.held = [];
    var self = this;
    this.mesh.onEnv = function (e) { self.onEnv(e); };
    this.mesh.onTell = function (p, m) { self.onTell(p, m); };
    this.mesh.onDigest = function (p, d) { self.onDigest(p, d); };
    this.mesh.onLink = function (p, up) { if (up) self.hello(); self.changed(); };
    this.mesh.extra = function () { return self.digest(); };
    var old = o.store.get('game');
    if (old) { (old.log || []).concat([old.start]).forEach(function (e) { self.trust[e[2]] = 1; }); this.g = this.build(old.start, old.log); }
    this.who[this.me.id] = { name: this.me.name, at: o.store.get('at') || this.born, n: 0 };
    o.store.set('at', this.who[this.me.id].at);
  }
  var p = Core.prototype;
  p.changed = function () { if (this.o.onChange) this.o.onChange(); };
  p.event = function (k, d) { if (this.o.onEvent) this.o.onEvent(k, d); };
  p.sign = function (payload) { var s = JSON.stringify(payload), e = [this.me.id, s, this.o.sign(s)]; this.trust[e[2]] = 1; return e; };
  p.genuine = function (e) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || typeof e[1] !== 'string' || typeof e[2] !== 'string') return false;
    if (this.trust[e[2]] === 1 || this.trust[e[2]] === e[0] + e[1]) return true;
    if (!this.o.verify(e[2], e[1], e[0])) return false;
    this.trust[e[2]] = e[0] + e[1];
    return true;
  };

  /* ---------- the log ---------- */
  p.build = function (start, log) { // -> a game rebuilt from its log, stopping at the first entry that doesn't hold up
    if (!this.genuine(start)) return null;
    var a = parse(start[1]), d = a && a[0] === 'go' && a[2], self = this;
    if (!d || !(a[1] > 0) || !Array.isArray(d.players) || !d.players.length || d.players.length > this.o.max) return null;
    if (!d.players.some(function (x) { return x[0] === start[0]; })) return null;
    var head = this.o.hash(start[0] + start[1]);
    var g = { n: a[1], start: start, head0: head, head: head, log: [], heads: [], cfg: d.cfg, players: d.players.map(function (x) { return { id: x[0], name: String(x[1]).replace(/[<>&"]/g, '').slice(0, 14) || 'Guest' }; }), tally: d.tally || {}, skips: {}, seed: String(d.seed) };
    try { g.S = this.rules.init(d.cfg, g.players.length, rng(g.seed + head)); } catch (e) { return null; }
    (log || []).every(function (e) { return self.add(g, e); });
    return g;
  };
  p.add = function (g, e) { // append one entry if it is valid here
    var a = parse(e && e[1]), i = this.rules.turn(g.S), k;
    if (!a || a[0] !== 'mv' || a[1] !== g.head0 || a[2] !== g.log.length || a[3] !== g.head || i < 0) return false;
    if (!this.genuine(e)) return false;
    var skip = a[4] === 0, mv = a[4];
    if (skip) {
      if (!this.rules.skip || e[0] === g.players[i].id || !g.players.some(function (x) { return x.id === e[0]; })) return false;
      mv = this.rules.skip(g.S, i);
    } else if (e[0] !== g.players[i].id) return false;
    try { g.S = this.rules.apply(g.S, i, mv, rng(g.seed + g.head)); } catch (x) { return false; }
    g.log.push(e); g.head = this.o.hash(g.head + e[0] + e[1]); g.heads.push(g.head);
    g.skips[i] = skip ? 1 : 0;
    g.last = { i: i, move: mv, skipped: skip, by: e[0] };
    return true;
  };
  function isSkip(e) { return parse(e[1])[4] === 0; }
  /* Which of two logs does everyone keep? A later game; then the longer log; then, where
     they part, a real move over a skip; then a coin toss that lands the same for all. */
  p.better = function (x, y) {
    if (!y) return true;
    if (x.n !== y.n) return x.n > y.n;
    if (x.log.length !== y.log.length) return x.log.length > y.log.length;
    if (x.head === y.head) return false;
    if (x.head0 !== y.head0) return x.head0 < y.head0;
    for (var i = 0; i < x.log.length; i++) if (x.heads[i] !== y.heads[i]) {
      var sx = isSkip(x.log[i]), sy = isSkip(y.log[i]);
      return sx !== sy ? sy : x.heads[i] < y.heads[i];
    }
    return false;
  };
  p.adopt = function (g) {
    var old = this.g, fresh = !old || old.head0 !== g.head0;
    var grew = !fresh && g.log.length > old.log.length && (old.log.length ? g.heads[old.log.length - 1] === old.head : true);
    this.g = g;
    this.moved();
    if (fresh) this.event('start', { game: g.n }); else if (!grew) this.event('rewound', null); else this.event('move', g.last);
    this.changed();
  };
  p.moved = function () { this.turnAt = this.now(); this.o.store.set('game', { start: this.g.start, log: this.g.log }); };

  /* ---------- what the game calls ---------- */
  p.index = function () { var me = this.me.id, i = -1; if (this.g) this.g.players.forEach(function (x, k) { if (x.id === me) i = k; }); return i; };
  p.state = function () { return this.g && this.g.S; };
  p.turn = function () { return this.g ? this.rules.turn(this.g.S) : -1; };
  p.over = function () { return !!this.g && this.turn() < 0; };
  p.phase = function () { return !this.g ? 'lobby' : this.index() < 0 ? (this.over() ? 'lobby' : 'watching') : this.over() ? 'over' : 'playing'; };
  Object.defineProperty(p, 'gameId', { get: function () { return this.g ? this.g.head0 : null; } });
  p.myTurn = function () { var i = this.index(); return i >= 0 && this.turn() === i; };
  p.play = function (move) { // -> true if it was my turn and the move is legal
    if (!this.myTurn() || move === 0 || move === undefined) return false;
    return this.put(move);
  };
  p.put = function (move) {
    var g = this.g, before = g.S, e = this.sign(['mv', g.head0, g.log.length, g.head, move]);
    if (!this.add(g, e)) { g.S = before; return false; }
    this.moved(); this.mesh.cast(e); this.event('move', g.last); this.changed();
    return true;
  };
  /* Everyone who could be in the next game: whoever is here, longest-waiting first. */
  p.people = function () {
    var self = this, now = this.now();
    return Object.keys(this.who).map(function (id) {
      var w = self.who[id], age = self.mesh.age(id);
      return { id: id, name: w.name, me: id === self.me.id, at: w.at, here: age < NEAR, age: Math.min(age, now - self.awake) };
    }).filter(function (x) { return !self.who[x.id].bye || x.me; }).sort(function (a, b) { return a.at - b.at || (a.id < b.id ? -1 : 1); });
  };
  /* Who plays if I start the next game now. With too many people here, whoever sat out
     the last game gets in first, and whoever starts it always plays. */
  p.lineup = function () {
    var here = this.people().filter(function (x) { return x.here; }), max = this.o.max;
    if (here.length <= max) return here;
    var last = this.g ? this.g.players.map(function (x) { return x.id; }) : [], played = function (x) { return last.indexOf(x.id) >= 0; };
    var order = here.filter(function (x) { return !played(x); }).concat(here.filter(played));
    var me = here.filter(function (x) { return x.me; })[0], k = order.indexOf(me);
    order = order.slice(0, max);
    if (k >= max) order[max - 1] = me;
    return order;
  };
  p.start = function (cfg) { // begin the first game, or the next one, with everyone who is here
    var here = this.lineup();
    var n = this.g ? this.g.n : 0, k = n % here.length, order = here.slice(k).concat(here.slice(0, k)); // a different player leads each time
    var g = this.build(this.sign(['go', n + 1, { cfg: cfg, players: order.map(function (x) { return [x.id, x.name]; }), seed: this.o.seed(), tally: this.g ? this.tally() : {} }]), []);
    if (!g) return false;
    this.adopt(g); this.shout();
    return true;
  };
  /* Wins so far in this room, by player id. Games decide who won: rules.winners(state) -> [index]. */
  p.tally = function () {
    var g = this.g, t = {};
    if (!g) return t;
    Object.keys(g.tally).forEach(function (k) { t[k] = g.tally[k]; });
    if (this.over() && this.rules.winners) this.rules.winners(g.S).forEach(function (i) { var id = g.players[i].id; t[id] = (t[id] || 0) + 1; });
    return t;
  };
  /* If we're waiting for someone who may have gone: {i, name, away, canSkip, secs}. */
  p.waiting = function () {
    var i = this.turn(), g = this.g;
    if (i < 0 || g.players[i].id === this.me.id) return null;
    var now = this.now(), id = g.players[i].id, bye = this.who[id] && this.who[id].bye;
    var age = Math.min(this.mesh.age(id), now - this.awake), idle = now - Math.max(this.turnAt, this.awake), away = age > NEAR || !!bye;
    return { i: i, name: g.players[i].name, away: away, left: !!bye, secs: Math.round((away ? age : idle) / 1000), canSkip: !!this.rules.skip && this.index() >= 0 && (!!bye || age > GONE || idle > (this.rules.idle || IDLE)) };
  };
  p.skip = function () { var w = this.waiting(); return !!w && w.canSkip && this.put(0); };
  p.rename = function (name) { this.me.name = name; this.who[this.me.id].name = name; this.hello(); this.changed(); };
  p.leave = function () { this.mesh.cast(this.sign(['who', this.stamp(), { name: this.me.name, at: this.who[this.me.id].at, bye: 1 }])); };

  /* ---------- talking to the others ---------- */
  p.stamp = function () { this.lastN = Math.max(this.now(), (this.lastN || 0) + 1); return this.lastN; };
  p.hello = function () { this.lastWho = this.now(); this.mesh.cast(this.sign(['who', this.stamp(), { name: this.me.name, at: this.who[this.me.id].at }])); };
  p.shout = function () { var self = this; this.mesh.linked().forEach(function (q) { self.give(q); }); };
  p.give = function (peer) { if (this.g) this.mesh.tell(peer, { t: 'log', start: this.g.start, log: this.g.log }); };
  p.digest = function () { return this.g ? { n: this.g.n, l: this.g.log.length, h: this.g.head } : { n: 0 }; };
  p.onDigest = function (peer, d) {
    var m = this.digest(), now = this.now();
    if (d.h === m.h) return;
    if (d.n < m.n || (d.n === m.n && d.l < m.l)) return; // they are behind and will ask us
    if (now - (this.asked[peer] || 0) < 900) return;
    this.asked[peer] = now; this.mesh.tell(peer, { t: 'get' });
  };
  p.onTell = function (peer, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'get') this.give(peer);
    else if (m.t === 'log' && Array.isArray(m.log) && m.log.length < 5000) {
      if (this.g && JSON.stringify(m.start) === JSON.stringify(this.g.start) && m.log.length < this.g.log.length) return;
      var g = this.build(m.start, m.log);
      if (g && this.better(g, this.g)) this.adopt(g);
      else if (g && this.better(this.g, g)) this.give(peer);
    }
  };
  p.onEnv = function (e) {
    var a = parse(e && e[1]);
    if (!Array.isArray(a)) return;
    if (a[0] === 'who') {
      var w = this.who[e[0]], d = a[2] || {};
      if (e[0] === this.me.id || (w && w.n >= a[1]) || !(a[1] > 0) || !this.genuine(e)) return;
      if (!w && Object.keys(this.who).length > 40) return;
      this.who[e[0]] = { name: String(d.name || '').replace(/[<>&"]/g, '').slice(0, 14) || 'Guest', at: Number(d.at) || this.now(), n: a[1], bye: !!d.bye };
      if (!w) { this.hello(); this.event('joined', { id: e[0], name: this.who[e[0]].name }); } else if (d.bye && !w.bye) this.event('left', { id: e[0], name: this.who[e[0]].name });
      this.changed();
    } else if (a[0] === 'mv' && this.g && a[1] === this.g.head0) {
      var g = this.g;
      if (a[2] < g.log.length) return; // old news, or a rival that the digests will sort out
      if (this.held.length < 50) this.held.push(e);
      var again = true, any = false, self = this;
      while (again) { again = false; this.held = this.held.filter(function (x) { if (self.add(g, x)) { again = any = true; return false; } return parse(x[1])[2] >= g.log.length; }); }
      if (any) { this.moved(); this.event('move', g.last); this.changed(); }
    }
  };
  p.tick = function () {
    var now = this.now();
    if (now - this.last > 4000) this.awake = now; // we were asleep, so silence proves nothing yet
    this.last = now;
    if (now - this.lastWho > WHO) this.hello();
    // Someone already skipped once and still gone is passed over without asking again.
    var w = this.waiting(), g = this.g;
    if (w && w.canSkip && w.away && g.skips[w.i] && now - this.turnAt > AGAIN) {
      var self = this, me = this.index(), ahead = g.players.filter(function (x, k) { return k < me && k !== w.i && self.mesh.age(x.id) < NEAR; }).length;
      if (now - this.turnAt > AGAIN + ahead * 1500) this.put(0);
    }
  };

  /* ---------- in the browser ---------- */
  /* o = {game: 'yahtzee', code, name, rules, max, onChange, onEvent, relays?, ice?} */
  function open(o) {
    var pre = 'room.' + o.game + '.', me = load(pre + o.code + '.me'), params = new URLSearchParams(location.search), D = Bytes;
    if (!me) { var sk = Noble.schnorr.utils.randomSecretKey(); me = { sk: D.b64(sk), id: D.b64(Noble.schnorr.getPublicKey(sk)) }; save(pre + o.code + '.me', me); }
    var k = Net.keys(o.code + '/' + o.game), enc = new TextEncoder(), skb = D.unb64(me.sk), pubs = {}, closed = false, core;
    var digest = function (s) { return Noble.sha256(enc.encode(k.tid + '|' + s)); };
    var sign = function (s) { return D.b64(Noble.schnorr.sign(digest(s), skb, new Uint8Array(32))); };
    var verify = function (sig, s, id) { try { return Noble.schnorr.verify(D.unb64(sig), digest(s), pubs[id] || (pubs[id] = D.unb64(id))); } catch (e) { return false; } };
    var links, mesh = new Mesh({ me: me.id, now: Date.now, send: function (id, x) { links.send(id, x); } }), queued = false;
    var soon = function () { if (queued || closed) return; queued = true; setTimeout(function () { queued = false; if (!closed && o.onChange) o.onChange(); }, 16); };
    core = new Core({
      me: { id: me.id, name: o.name }, rules: o.rules, max: o.max, mesh: mesh, now: Date.now, sign: sign, verify: verify,
      hash: function (s) { return D.b64(digest(s)).slice(0, 22); }, seed: function () { return D.b64(Net.rand(18)); },
      store: { get: function (x) { return load(pre + o.code + '.' + x); }, set: function (x, v) { if (closed) return; save(pre + o.code + '.' + x, v); if (x === 'game') remember(o.game, o.code); } },
      onChange: soon, onEvent: function (a, b) { if (!closed && o.onEvent) o.onEvent(a, b); }
    });
    links = new Net.Links({
      me: me.id, sk: skb, mesh: mesh, code: o.code, changed: soon, sign: function (x) { var s = JSON.stringify(x); return [me.id, s, sign(s)]; },
      check: function (e) { return verify(e[2], e[1], e[0]); }, ice: o.ice || (params.get('ice') === 'none' ? [] : null),
      wanted: function () { return (core.g ? core.g.players.map(function (x) { return x.id; }) : []).concat(core.people().map(function (x) { return x.id; })); }
    });
    var game = mesh.onEnv; mesh.onEnv = function (e) { if (!links.onEnv(e, false)) game(e); };
    links.start(k, o.relays || (params.get('relays') ? params.get('relays').split(',') : null));
    var wl = null, lock = function () { if (navigator.wakeLock && document.visibilityState === 'visible') navigator.wakeLock.request('screen').then(function (w) { if (closed) w.release(); else wl = w; }).catch(function () {}); };
    var wake = function (e) { if (document.visibilityState === 'visible') { links.wake(e.type === 'online'); core.tick(); lock(); } };
    var bye = function (e) { if (!e.persisted) links.close(); };
    document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake); window.addEventListener('pageshow', wake); window.addEventListener('pagehide', bye); lock();
    var timer = setInterval(function () { mesh.tick(); core.tick(); links.tick(); }, 250), slow = setInterval(soon, 1000);
    core.code = o.code; core.game = o.game; core.links = links;
    core.connected = function () { return mesh.linked().length; };
    core.relays = function () { return links.bus ? links.bus.up() : 0; };
    core.url = function () { return location.origin + location.pathname + location.search + '#t=' + o.code; };
    core.close = function () { // step away but keep the seat; the game can be resumed
      if (closed) return;
      closed = true; clearInterval(timer); clearInterval(slow);
      document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake); window.removeEventListener('pageshow', wake); window.removeEventListener('pagehide', bye);
      if (wl) wl.release().catch(function () {});
      setTimeout(function () { links.close(); }, 250); // let a goodbye get out first
    };
    core.quit = function () { core.leave(); core.close(); forget(o.game, o.code); };
    if (navigator.locks) navigator.locks.request(pre + o.code, { steal: true }, function () { return new Promise(function () {}); }).catch(function () { if (!closed) { core.close(); if (o.onEvent) o.onEvent('elsewhere', null); } });
    return core;
  }
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function remember(game, code) { var l = load('room.' + game) || {}; l[code] = Date.now(); save('room.' + game, l); }
  function forget(game, code) {
    var l = load('room.' + game) || {}; delete l[code]; save('room.' + game, l);
    ['me', 'game', 'at'].forEach(function (x) { try { localStorage.removeItem('room.' + game + '.' + code + '.' + x); } catch (e) {} });
  }
  function recent(game) { // codes of games that can be rejoined, newest first; forgets them after a week
    var l = load('room.' + game) || {};
    Object.keys(l).forEach(function (c) { if (Date.now() - l[c] > 7 * 864e5) { forget(game, c); delete l[c]; } });
    return Object.keys(l).sort(function (a, b) { return l[b] - l[a]; });
  }
  function saved(game) { // -> [{code, at, names of the others}] for the home screen, newest first
    var l = load('room.' + game) || {};
    return recent(game).map(function (c) {
      var pre = 'room.' + game + '.' + c + '.', me = load(pre + 'me'), g = load(pre + 'game'), a = g && g.start && parse(g.start[1]);
      return { code: c, at: l[c], names: a && me ? a[2].players.filter(function (x) { return x[0] !== me.id; }).map(function (x) { return String(x[1]).slice(0, 14); }) : [] };
    });
  }
  var api = { Core: Core, open: open, recent: recent, saved: saved, forget: forget, rng: rng };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
