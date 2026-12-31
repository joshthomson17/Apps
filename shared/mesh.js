/* Gossip router. Sits on whatever direct links currently exist and makes the
   table behave as if everyone could hear everyone:
     - floods signed messages, relaying through mutual peers where two players
       have no direct link (a full mesh costs no relaying at all)
     - pings every link, and shares who was heard from when, so "is Bob gone?"
       is answered by the whole table instead of by one flaky link. */
var Mesh = (function () {
  'use strict';
  var PING = 1500;

  function Mesh(o) { // {me, now, send(peer, obj)}
    this.me = o.me; this.now = o.now; this.raw = o.send;
    this.links = {};   // peer id -> {rx, rtt, tp}
    this.heard = {};   // id -> when anyone at the table last heard them directly
    this.via = {};     // id -> neighbour who currently has a direct link to them
    this.seen = new Map();
    this.extra = null; // digest piggybacked on pings
    this.onEnv = this.onTell = this.onLink = this.onDigest = function () {};
  }
  var M = Mesh.prototype;

  M.linked = function () { return Object.keys(this.links); };
  M.isLinked = function (id) { return !!this.links[id]; };
  M.age = function (id) {
    if (id === this.me) return 0;
    var t = this.heard[id];
    return t === undefined ? Infinity : Math.max(0, this.now() - t);
  };
  M.up = function (id) {
    if (this.links[id]) return;
    this.links[id] = { rx: this.now(), rtt: null, tp: 0 };
    this.heard[id] = this.now();
    this.ping(id);
    this.onLink(id, true);
  };
  M.down = function (id) {
    if (!this.links[id]) return;
    delete this.links[id];
    this.onLink(id, false);
  };

  M.mark = function (key) {
    if (this.seen.has(key)) return false;
    this.seen.set(key, 1);
    if (this.seen.size > 6000) {
      var it = this.seen.keys();
      for (var i = 0; i < 2000; i++) this.seen.delete(it.next().value);
    }
    return true;
  };
  function envKey(e) { return e[2].slice(0, 24); }

  /* Send a signed envelope to everyone, or to one member by any route. */
  M.cast = function (env, to) {
    var self = this, ls = this.linked();
    this.mark(envKey(env));
    if (to && this.links[to]) ls = [to];
    var d = [this.me].concat(ls);
    ls.forEach(function (p) { self.raw(p, ['e', d, env, to || 0]); });
  };
  M.push = function (peer, env) { this.raw(peer, ['e', [this.me].concat(this.linked()), env, 0]); };
  M.tell = function (peer, obj) { if (this.links[peer]) this.raw(peer, ['m', obj]); };

  M.recv = function (from, f) {
    var l = this.links[from], self = this, now = this.now();
    if (!l || !Array.isArray(f)) return;
    l.rx = now; this.heard[from] = now;
    if (f[0] === 'e') {
      var env = f[2], to = f[3];
      if (!Array.isArray(env) || typeof env[2] !== 'string' || !this.mark(envKey(env))) return;
      if (to !== this.me) {
        var had = Array.isArray(f[1]) ? f[1] : [];
        var next = to && this.links[to] ? [to] : this.linked().filter(function (p) { return p !== from && had.indexOf(p) < 0; });
        if (next.length && had.length < 40) {
          var d = had.concat(next);
          next.forEach(function (p) { self.raw(p, ['e', d, env, to]); });
        }
      }
      if (!to || to === this.me) this.onEnv(env);
    } else if (f[0] === 'm') this.onTell(from, f[1]);
    else if (f[0] === 'p') {
      this.raw(from, ['o', f[1]]);
      var ages = f[2] || {};
      Object.keys(ages).forEach(function (id) {
        var a = Number(ages[id]);
        if (id === self.me || !(a >= 0)) return;
        if (self.heard[id] === undefined || now - a > self.heard[id]) { self.heard[id] = now - a; self.via[id] = from; }
      });
      if (f[3]) this.onDigest(from, f[3]);
    } else if (f[0] === 'o') l.rtt = l.rtt === null ? now - f[1] : Math.round(l.rtt * 0.7 + (now - f[1]) * 0.3);
  };

  M.frame = function (now) { // the same for everyone, so one relay packet can carry it to them all
    var self = this, ages = {};
    Object.keys(this.heard).forEach(function (k) { var a = now - self.heard[k]; if (a < 60000) ages[k] = a; });
    return ['p', now, ages, this.extra ? this.extra() : null];
  };
  M.ping = function (id, now) {
    var l = this.links[id];
    if (!l) return;
    l.tp = now = now || this.now();
    this.raw(id, this.frame(now));
  };
  M.tick = function () {
    var self = this, now = this.now();
    this.linked().forEach(function (id) { if (now - self.links[id].tp >= PING) self.ping(id, now); });
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Mesh;
  return Mesh;
})();
