/* Real-world plumbing: how browsers find each other and stay connected.

   Finding each other needs a meeting point, because browsers can't be dialled.
   Rather than trust one, we shout on three unrelated public networks at once
   (MQTT brokers, Nostr relays, the PeerJS broker). Any single one working is
   enough. They only ever carry a few encrypted hello/connect notes, never game
   data. Reconnects are also arranged through the other players, so a table that
   is up and running needs none of them. With no internet at all, two phones can pair by QR code. */
var Net = (function () {
  'use strict';
  var N = typeof Noble !== 'undefined' ? Noble : globalThis.Noble;
  var D = typeof Bytes !== 'undefined' ? Bytes : globalThis.Bytes;
  var enc = new TextEncoder(), dec = new TextDecoder();

  var RELAYS = [
    'mqtt+wss://broker.emqx.io:8084/mqtt',
    'mqtt+wss://broker.hivemq.com:8884/mqtt',
    'mqtt+wss://test.mosquitto.org:8081/mqtt',
    'nostr+wss://relay.damus.io',
    'nostr+wss://nos.lol',
    'nostr+wss://relay.primal.net',
    'nostr+wss://nostr.mom',
    'peerjs+wss://0.peerjs.com/peerjs'
  ];
  var ICE = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
    { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' }
  ];

  function hex(u) { return Array.from(u, function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }
  function rand(n) { return crypto.getRandomValues(new Uint8Array(n)); }

  /* ---------- table codes ---------- */
  var ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // nothing that looks like something else
  function newCode() {
    var s = '';
    while (s.length < 8) { var b = rand(1)[0]; if (b < 248) s += ALPHA[b % 31]; }
    return s;
  }
  function parseCode(t) {
    var m = /[#&]t=([A-Za-z0-9-]+)/.exec(t || ''), s = (m ? m[1] : t || '').toUpperCase().replace(/[\s-]/g, '');
    return s.length === 8 && Array.from(s).every(function (c) { return ALPHA.indexOf(c) >= 0; }) ? s : null;
  }
  /* Stretch the code so relays can't cheaply guess it from the topic name. */
  function keys(code) {
    var k = D.sha('poker-p2p-v1', code);
    for (var i = 0; i < 20000; i++) k = N.sha256(k);
    return { tid: D.b64(D.sha('table', k)).slice(0, 22), topic: hex(D.sha('topic', k)).slice(0, 32), key: D.sha('seal', k) };
  }

  /* ---------- relay adapters: open(), send(text, to), close() ---------- */
  function Socket(url, protos, h) { // a WebSocket that never gives up
    var self = this; this.up = false; this.ws = null; this.dead = false; this.fails = 0;
    this.open = function () {
      if (self.dead || self.ws) return;
      clearTimeout(self.timer);
      var ws;
      try { ws = protos ? new WebSocket(h.url ? h.url() : url, protos) : new WebSocket(h.url ? h.url() : url); } catch (e) { return self.again(); }
      ws.binaryType = 'arraybuffer';
      self.ws = ws;
      var slow = setTimeout(function () { if (self.up) return; try { ws.close(); } catch (e) {} lost(); }, 9000);
      var lost = function () {
        clearTimeout(slow); clearInterval(self.beat);
        if (self.ws !== ws) return;
        self.ws = null; self.up = false; h.state(); self.again();
      };
      ws.onopen = function () { h.open(ws); };
      ws.onmessage = function (e) { try { h.message(e.data, ws); } catch (err) { /* a relay's garbage is not our problem */ } };
      ws.onclose = ws.onerror = lost;
    };
    this.ready = function () { self.up = true; self.fails = 0; h.state(); if (h.beat) self.beat = setInterval(function () { self.raw(h.beat()); }, h.every); };
    this.raw = function (d) { if (self.ws && self.ws.readyState === 1) try { self.ws.send(d); } catch (e) {} };
    this.again = function () {
      if (self.dead) return;
      clearTimeout(self.timer);
      var wait = self.hop ? 60 : Math.min(45000, 1500 * Math.pow(2, self.fails++)) * (0.7 + Math.random() * 0.6);
      self.hop = false;
      self.timer = setTimeout(self.open, wait);
    };
    this.kick = function () { if (!self.ws) { self.fails = 0; self.open(); } };
    this.close = function () { self.dead = true; clearTimeout(self.timer); clearInterval(self.beat); if (self.ws) try { self.ws.close(); } catch (e) {} self.ws = null; self.up = false; };
  }

  function mqttPacket(type, parts) {
    var body = D.concat(parts), len = [], n = body.length;
    do { var b = n % 128; n = Math.floor(n / 128); len.push(n ? b | 128 : b); } while (n);
    return D.concat([new Uint8Array([type]), new Uint8Array(len), body]);
  }
  function mqttStr(s) { var u = typeof s === 'string' ? enc.encode(s) : s; return D.concat([new Uint8Array([u.length >> 8, u.length & 255]), u]); }
  function Mqtt(url, topic, on) {
    var t = 'pkr/' + topic, buf = new Uint8Array(0);
    var s = new Socket(url, ['mqtt'], {
      state: on.state, every: 25000, beat: function () { return new Uint8Array([0xc0, 0]); },
      open: function () {
        buf = new Uint8Array(0);
        s.raw(mqttPacket(0x10, [mqttStr('MQTT'), new Uint8Array([4, 2, 0, 60]), mqttStr('pk' + hex(rand(9)))]));
      },
      message: function (d) {
        buf = D.concat([buf, new Uint8Array(d)]);
        for (;;) { // packets may be split or bunched
          var len = 0, k = 1, m = 1, b;
          if (buf.length < 2) return;
          do { if (k >= buf.length) return; b = buf[k++]; len += (b & 127) * m; m *= 128; } while (b & 128);
          if (len > 1e6) throw new Error('too big');
          if (buf.length < k + len) return;
          var type = buf[0] >> 4, body = buf.slice(k, k + len);
          buf = buf.slice(k + len);
          if (type === 2 && body[1] === 0) { s.raw(mqttPacket(0x82, [new Uint8Array([0, 1]), mqttStr(t), new Uint8Array([0])])); }
          else if (type === 9) s.ready();
          else if (type === 3) { var tl = (body[0] << 8) | body[1]; on.message(dec.decode(body.subarray(2 + tl))); }
        }
      }
    });
    s.send = function (text) { s.raw(mqttPacket(0x30, [mqttStr(t), enc.encode(text)])); };
    return s;
  }
  function Nostr(url, topic, on) {
    var sk = N.schnorr.utils.randomSecretKey(), pk = hex(N.schnorr.getPublicKey(sk)), KIND = 25050; // throwaway identity
    var s = new Socket(url, null, {
      state: on.state,
      open: function () { s.raw(JSON.stringify(['REQ', 'p', { kinds: [KIND], '#x': [topic] }])); s.ready(); },
      message: function (d) { var m = JSON.parse(d); if (m[0] === 'EVENT' && m[2] && m[2].kind === KIND && m[2].pubkey !== pk) on.message(m[2].content); }
    });
    s.send = function (text) {
      var ev = { pubkey: pk, created_at: Math.floor(Date.now() / 1000), kind: KIND, tags: [['x', topic]], content: text };
      var id = N.sha256(enc.encode(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content])));
      ev.id = hex(id); ev.sig = hex(N.schnorr.sign(id, sk));
      s.raw(JSON.stringify(['EVENT', ev]));
    };
    return s;
  }
  /* PeerJS only knows "send to this id", so players sit in numbered slots. */
  function PeerJs(url, topic, on) {
    var SLOTS = 10, slot = 0, token = hex(rand(8)), where = {};
    var name = function (i) { return 'pkr' + topic.slice(0, 20) + '-' + i; };
    var s = new Socket(url, null, {
      state: on.state, every: 5000, beat: function () { return '{"type":"HEARTBEAT"}'; },
      url: function () { return url + '?key=peerjs&id=' + name(slot) + '&token=' + token + '&version=1.5.4'; },
      open: function () {},
      message: function (d, ws) {
        var m = JSON.parse(d);
        if (m.type === 'OPEN') s.ready();
        else if (m.type === 'ID-TAKEN') { slot = (slot + 1) % SLOTS; s.hop = slot !== 0; ws.close(); }
        else if (m.type === 'OFFER' && m.payload && typeof m.payload.d === 'string') { var from = on.message(m.payload.d); if (from) where[from] = m.src; }
      }
    });
    s.send = function (text, to) {
      for (var i = 0; i < SLOTS; i++) if (i !== slot && (!to || !where[to] || where[to] === name(i))) s.raw(JSON.stringify({ type: 'OFFER', dst: name(i), payload: { d: text } }));
    };
    return s;
  }

  /* Every relay at once, encrypted under the table code, duplicates removed. */
  function Bus(o) { // {keys, relays, onMessage(obj), onState}
    var seen = new Map(), self = this;
    var open = function (text) {
      if (text.length > 60000) return null;
      var u = D.unb64(text), m = JSON.parse(dec.decode(N.xchacha20poly1305(o.keys.key, u.subarray(0, 24)).decrypt(u.subarray(24)))); // throws unless sealed with our code
      if (!seen.has(m.i)) {
        seen.set(m.i, 1);
        if (seen.size > 2000) seen.delete(seen.keys().next().value);
        o.onMessage(m.m);
      }
      return m.m && m.m[0];
    };
    var on = { message: open, state: function () { if (o.onState) o.onState(); } };
    this.list = (o.relays || RELAYS).map(function (r) {
      var m = /^(mqtt|nostr|peerjs)\+(wss?:\/\/[^\s?#]+)$/.exec(r);
      if (!m) return null;
      var a = new ({ mqtt: Mqtt, nostr: Nostr, peerjs: PeerJs }[m[1]])(m[2], o.keys.topic, on);
      a.name = m[2].replace(/^wss?:\/\//, '').replace(/[:/].*$/, ''); a.kind = m[1];
      a.open();
      return a;
    }).filter(Boolean);
    this.send = function (msg, to) {
      var id = D.b64(rand(9)), nonce = rand(24);
      seen.set(id, 1);
      var text = D.b64(D.concat([nonce, N.xchacha20poly1305(o.keys.key, nonce).encrypt(enc.encode(JSON.stringify({ i: id, m: msg })))]));
      self.list.forEach(function (a) { if (a.up) a.send(text, to); });
    };
    this.up = function () { return self.list.filter(function (a) { return a.up; }).length; };
    this.kick = function () { self.list.forEach(function (a) { a.kick(); }); };
    this.close = function () { self.list.forEach(function (a) { a.close(); }); };
  }

  /* ---------- WebRTC links ---------- */
  var CHUNK = 14000, TRY_MS = 15000;

  function Links(o) { // {me, sign(payload)->env, check(env), mesh, ice, code, wanted()->ids, name}
    this.o = o; this.p = {}; this.guest = {}; this.bus = null; this.lastHi = 0; this.his = 0; this.dead = false;
    this.boot = D.b64(rand(6)); this.seen = new Map();
  }
  var L = Links.prototype;
  function newer(a, b) { return a.gen !== b.gen ? a.gen > b.gen : a.aid > b.aid; }

  L.peer = function (id) {
    return this.p[id] || (this.p[id] = { id: id, atts: {}, act: null, gen: 0, next: 0, fails: 0, since: Date.now(), hi: 0 });
  };
  L.start = function (keys, relays) {
    var self = this;
    this.bus = new Bus({ keys: keys, relays: relays, onMessage: function (e) { self.onEnv(e, true); }, onState: function () {
      if (self.bus && !self.o.mesh.linked().length) { self.lastHi = 0; } // a relay just came up: say hello there too
      self.o.changed();
    } });
  };
  /* Notes about connections, whichever way they arrive. Returns true if it was one. */
  L.onEnv = function (env, viaBus) {
    if (!Array.isArray(env) || typeof env[1] !== 'string' || env[0] === this.o.me) return false;
    var a; try { a = JSON.parse(env[1]); } catch (e) { return false; }
    if (a[0] !== 'hi' && a[0] !== 'rtc') return false;
    var key = String(env[2]).slice(0, 24);
    if (this.seen.has(key) || (a[0] === 'rtc' && a[1] !== this.o.me) || !this.o.check(env)) return true;
    this.seen.set(key, 1);
    if (this.seen.size > 1000) this.seen.delete(this.seen.keys().next().value);
    if (a[0] === 'hi') this.onHi(env[0], a[1], viaBus); else this.onSignal(env[0], a[2]);
    return true;
  };
  L.hello = function () {
    this.lastHi = Date.now(); this.his++;
    if (this.bus) this.bus.send(this.o.sign(['hi', { b: this.boot, l: this.o.mesh.linked().map(function (x) { return x.slice(0, 10); }) }, D.b64(rand(6))]));
  };
  L.onHi = function (id, d) {
    var p = this.peer(id), now = Date.now(), fresh = p.boot !== d.b;
    if (fresh) { // they reloaded: whatever we had with them is gone
      var had = p.boot; p.boot = d.b; p.fails = 0;
      if (had) this.closeAll(p);
    }
    p.hi = now;
    if (this.o.mesh.isLinked(id)) {
      // We think we're connected; if they don't, our end is a leftover from before they reloaded.
      if (!Array.isArray(d.l) || d.l.indexOf(this.o.me.slice(0, 10)) >= 0 || !p.act || now - p.act.openAt < 2500) return;
      this.closeAll(p);
    }
    var self = this;
    Object.keys(p.atts).forEach(function (k) { // an offer they evidently never heard: start over
      var a = p.atts[k];
      if (a.mine && !a.open && !a.pc.remoteDescription && now - a.at > 1200) { self.drop(a); p.fails = 0; p.next = now; }
    });
    if (this.o.me < id) { // lower id dials; if several of us could, don't all do it at once
      var ls = this.o.mesh.linked().filter(function (x) { return x < id; }).concat([this.o.me]).sort();
      p.next = Math.min(p.next, now + ls.indexOf(this.o.me) * 700);
    } else if (now - this.lastHi > 1200) this.hello(); // let them know we exist so they can dial
  };
  L.signal = function (id, d) {
    // Every route at once: whether friends can still reach them is only a guess.
    var env = this.o.sign(['rtc', id, d]), m = this.o.mesh;
    if (m.linked().length) m.cast(env, id);
    if (this.bus) this.bus.send(env, id);
  };

  L.attempt = function (id, aid, gen, mine) {
    var self = this, p = id ? this.peer(id) : null, pc = new RTCPeerConnection({ iceServers: this.o.ice || ICE });
    var at = { id: id, aid: aid, gen: gen, mine: mine, pc: pc, open: false, at: Date.now(), late: [], sent: false, wait: [], parts: {} };
    if (p) { p.atts[aid] = at; p.gen = Math.max(p.gen, gen); }
    var dc = at.dc = pc.createDataChannel('t', { negotiated: true, id: 0 });
    dc.onopen = function () { at.open = true; at.openAt = Date.now(); self.settle(at.id); };
    dc.onclose = function () { self.drop(at); };
    dc.onmessage = function (e) { self.data(at, e.data); };
    pc.onconnectionstatechange = function () { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') self.drop(at); };
    pc.onicecandidate = function (e) {
      if (!e.candidate || !e.candidate.candidate) return;
      if (!at.sent) return; // still going out with the main description
      at.late.push([e.candidate.candidate, e.candidate.sdpMid, e.candidate.sdpMLineIndex]);
      clearTimeout(at.lt);
      at.lt = setTimeout(function () { if (at.id) self.signal(at.id, { t: 'c', a: aid, c: at.late.splice(0) }); }, 250);
    };
    return at;
  };
  function gathered(pc, ms) {
    return new Promise(function (ok) {
      if (pc.iceGatheringState === 'complete') return ok();
      var t = setTimeout(ok, ms);
      pc.addEventListener('icegatheringstatechange', function () { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
    });
  }
  L.dial = function (id) {
    var self = this, p = this.peer(id), gen = p.gen + 1, at;
    try { at = this.attempt(id, D.b64(rand(6)), gen, true); } catch (e) { p.next = Date.now() + 5000; return; }
    at.pc.createOffer().then(function (d) { return at.pc.setLocalDescription(d); })
      .then(function () { return gathered(at.pc, 700); })
      .then(function () { if (at.gone) return; at.sent = true; self.signal(id, { t: 'o', a: at.aid, g: gen, s: at.pc.localDescription.sdp }); })
      .catch(function () { self.drop(at); });
  };
  L.onSignal = function (id, d) {
    var self = this, p = this.peer(id), at = p.atts[d.a];
    if (d.t === 'o') {
      if (at) return;
      try { at = this.attempt(id, d.a, d.g, false); } catch (e) { return; }
      at.pc.setRemoteDescription({ type: 'offer', sdp: d.s }).then(function () { self.flush(at); return at.pc.createAnswer(); })
        .then(function (a) { return at.pc.setLocalDescription(a); })
        .then(function () { return gathered(at.pc, 700); })
        .then(function () { if (at.gone) return; at.sent = true; self.signal(id, { t: 'a', a: at.aid, s: at.pc.localDescription.sdp }); })
        .catch(function () { self.drop(at); });
    } else if (d.t === 'a' && at && at.mine && at.pc.signalingState === 'have-local-offer') {
      at.pc.setRemoteDescription({ type: 'answer', sdp: d.s }).then(function () { self.flush(at); }).catch(function () { self.drop(at); });
    } else if (d.t === 'c' && at && Array.isArray(d.c)) { at.wait = at.wait.concat(d.c); this.flush(at); }
  };
  L.flush = function (at) {
    if (!at.pc.remoteDescription) return;
    at.wait.splice(0).forEach(function (c) { at.pc.addIceCandidate({ candidate: c[0], sdpMid: c[1], sdpMLineIndex: c[2] }).catch(function () {}); });
  };

  /* Two links to one peer can overlap (a replacement comes up before the old one
     is known dead). Both ends keep the newest and quietly retire the rest. */
  L.settle = function (id) {
    if (!id) return;
    var p = this.peer(id), best = null, self = this;
    Object.keys(p.atts).forEach(function (k) { var a = p.atts[k]; if (a.open && (!best || newer(a, best))) best = a; });
    p.act = best;
    if (best) {
      p.fails = 0; p.next = 0;
      this.o.mesh.up(id);
      setTimeout(function () { Object.keys(p.atts).forEach(function (k) { var a = p.atts[k]; if (p.act && a !== p.act && newer(p.act, a)) self.drop(a); }); }, 4000);
    } else { this.o.mesh.down(id); }
    this.o.changed();
  };
  L.drop = function (at) {
    if (at.gone) return;
    at.gone = true;
    var was = at.open; at.open = false;
    clearTimeout(at.lt);
    try { at.dc.close(); } catch (e) {} try { at.pc.close(); } catch (e) {}
    if (!at.id) return;
    var p = this.peer(at.id);
    delete p.atts[at.aid];
    if (was) { if (!p.next) p.next = Date.now() + 100 + Math.random() * 500; this.settle(at.id); }
    else if (!p.act && at.mine) { p.fails++; p.next = Date.now() + Math.min(15000, 800 * Math.pow(1.8, p.fails)) * (0.6 + Math.random() * 0.8); }
  };
  L.closeAll = function (p) { var self = this; Object.keys(p.atts).forEach(function (k) { self.drop(p.atts[k]); }); };

  L.send = function (id, obj) {
    var p = this.p[id], a = p && p.act, s = JSON.stringify(obj);
    if (!a || a.dc.readyState !== 'open') return;
    try {
      if (s.length <= CHUNK) return a.dc.send('0' + s);
      var mid = D.b64(rand(4)), n = Math.ceil(s.length / CHUNK);
      for (var i = 0; i < n; i++) a.dc.send('1' + mid + ',' + i + ',' + n + ':' + s.slice(i * CHUNK, (i + 1) * CHUNK));
    } catch (e) { /* a dying link; the heartbeat will notice */ }
  };
  L.data = function (at, s) {
    if (typeof s !== 'string' || !at.id) return;
    if (!at.open) { at.open = true; at.openAt = Date.now(); this.settle(at.id); }
    var text = null;
    if (s[0] === '0') text = s.slice(1);
    else {
      var c = s.indexOf(':'), h = s.slice(1, c).split(','), n = Number(h[2]), i = Number(h[1]);
      if (!(n > 0 && n < 400 && i >= 0 && i < n)) return;
      var b = at.parts[h[0]] || (at.parts[h[0]] = { n: 0, l: [] });
      if (b.l[i] === undefined) { b.l[i] = s.slice(c + 1); b.n++; }
      if (b.n === n) { text = b.l.join(''); delete at.parts[h[0]]; }
    }
    if (text === null) return;
    var o; try { o = JSON.parse(text); } catch (e) { return; }
    this.o.mesh.recv(at.id, o);
  };

  L.tick = function () {
    var self = this, now = Date.now(), m = this.o.mesh, lonely = !m.linked().length, missing = false;
    if (this.dead) return;
    var ids = {};
    this.o.wanted().forEach(function (id) { ids[id] = 1; });
    Object.keys(m.heard).forEach(function (id) { if (m.age(id) < 20000) ids[id] = 1; }); // friends of friends
    Object.keys(this.p).forEach(function (id) { if (now - self.p[id].hi < 30000) ids[id] = 1; });
    delete ids[this.o.me];
    Object.keys(ids).forEach(function (id) {
      var p = self.peer(id), l = m.links[id], busy = false;
      Object.keys(p.atts).forEach(function (k) {
        var a = p.atts[k];
        if (!a.open && now - a.at > (a.pc.remoteDescription ? TRY_MS : 5000)) self.drop(a); else if (!a.open) busy = true;
      });
      if (l) {
        p.lost = 0;
        var quiet = now - l.rx;
        if (quiet > 10000) { Object.keys(p.atts).forEach(function (k) { if (p.atts[k].open) self.drop(p.atts[k]); }); m.down(id); } // open in name only
        else if (quiet > 5000 && !busy && now >= p.next) { p.next = now + 6000; self.dial(id); }                                     // line up a replacement early
        return;
      }
      if (!p.lost) p.lost = now;
      if (m.age(id) > 6000) missing = true;
      if (busy || now < p.next) return;
      // The lower id dials. The other end steps in if nothing has come of it.
      if (self.o.me < id || now - p.lost > 6000 + 2000 * p.fails) { p.next = now + 3000; self.dial(id); }
    });
    var every = lonely ? (this.his < 8 ? 2500 : 6000) : missing ? 15000 : 90000;
    if (now - this.lastHi > every) this.hello();
  };
  /* Back from sleep or a network change: assume nothing, re-establish everything. */
  L.wake = function () {
    var self = this;
    this.his = 0; this.lastHi = 0;
    if (this.bus) this.bus.kick();
    Object.keys(this.p).forEach(function (id) { var p = self.p[id]; p.fails = 0; p.next = 0; });
    this.o.mesh.linked().forEach(function (id) { self.o.mesh.ping(id); });
    this.tick();
  };
  L.close = function () {
    var self = this; this.dead = true;
    Object.keys(this.p).forEach(function (id) { self.closeAll(self.p[id]); });
    Object.keys(this.guest).forEach(function (k) { self.drop(self.guest[k]); });
    if (this.bus) this.bus.close();
  };

  /* ---------- pairing with no server at all ----------
     The two connection descriptions travel by QR code or any chat app. Once one
     player is in this way, the mesh introduces them to everyone else. */
  function squash(sdp) {
    var g = function (re) { var m = re.exec(sdp); return m ? m[1] : ''; };
    var c = [], re = /a=candidate:\S+ 1 (udp|UDP) (\d+) (\S+) (\d+) typ (\w+)/g, m;
    while ((m = re.exec(sdp))) c.push([m[3], Number(m[4]), m[5][0]]);
    return { u: g(/a=ice-ufrag:(\S+)/), p: g(/a=ice-pwd:(\S+)/), f: D.b64(new Uint8Array(g(/a=fingerprint:sha-256 (\S+)/i).split(':').map(function (x) { return parseInt(x, 16); }))), c: c.slice(0, 8) };
  }
  function unsquash(d, offer) {
    var typ = { h: 'host', s: 'srflx', r: 'relay', p: 'prflx' }, ok = function (s) { return /^[\w+/.:-]+$/.test(s); };
    if (!ok(d.u) || !ok(d.p)) throw new Error('bad code');
    return ['v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0']
      .concat(d.c.filter(function (c) { return ok(c[0]) && typ[c[2]]; }).map(function (c, i) {
        return 'a=candidate:' + (i + 1) + ' 1 udp ' + (c[2] === 'h' ? 2113937151 : c[2] === 's' ? 1677729535 : 33562367) + ' ' + c[0] + ' ' + Number(c[1]) + ' typ ' + typ[c[2]] + (c[2] === 'h' ? '' : ' raddr 0.0.0.0 rport 0');
      }))
      .concat(['a=ice-ufrag:' + d.u, 'a=ice-pwd:' + d.p, 'a=fingerprint:sha-256 ' + hex(D.unb64(d.f)).toUpperCase().match(/../g).join(':'),
        'a=setup:' + (offer ? 'actpass' : 'active'), 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144', '']).join('\r\n');
  }
  function packNote(tag, env) { return tag + D.b64(enc.encode(JSON.stringify(env))); }
  function readNote(tag, s) {
    s = String(s || '').replace(/\s/g, '');
    var i = s.indexOf(tag);
    return i < 0 ? null : JSON.parse(dec.decode(D.unb64(s.slice(i + tag.length))));
  }
  L.invite = function () { // existing player -> note 1
    var self = this, at = this.attempt(null, D.b64(rand(6)), 1000, true);
    this.guest[at.aid] = at;
    return at.pc.createOffer().then(function (d) { return at.pc.setLocalDescription(d); }).then(function () { return gathered(at.pc, 2500); })
      .then(function () { return packNote('PKR1.', [self.o.code, self.o.sign(['pair', at.aid, squash(at.pc.localDescription.sdp)])]); });
  };
  function peekInvite(s) { try { var n = readNote('PKR1.', s); return n && parseCode(n[0]) ? n[0] : null; } catch (e) { return null; } }
  L.answerInvite = function (s) { // newcomer: note 1 -> note 2
    var self = this, env = readNote('PKR1.', s)[1], a = JSON.parse(env[1]);
    if (a[0] !== 'pair' || !this.o.check(env)) return Promise.reject(new Error('bad code'));
    var at = this.attempt(env[0], a[1], 1000, false);
    at.at += 600000; // a person is carrying the reply: be patient
    return at.pc.setRemoteDescription({ type: 'offer', sdp: unsquash(a[2], true) }).then(function () { return at.pc.createAnswer(); })
      .then(function (d) { return at.pc.setLocalDescription(d); }).then(function () { return gathered(at.pc, 2500); })
      .then(function () { return packNote('PKR2.', self.o.sign(['pair2', at.aid, squash(at.pc.localDescription.sdp)])); });
  };
  L.finishInvite = function (s) { // existing player: note 2 completes it
    var env = readNote('PKR2.', s), a = env && JSON.parse(env[1]), at = a && this.guest[a[1]];
    if (!at || a[0] !== 'pair2' || !this.o.check(env)) return Promise.reject(new Error('That reply is for a different invite'));
    delete this.guest[a[1]];
    at.id = env[0]; at.at = Date.now();
    var p = this.peer(at.id); p.atts[at.aid] = at; p.gen = Math.max(p.gen, at.gen);
    return at.pc.setRemoteDescription({ type: 'answer', sdp: unsquash(a[2], false) });
  };

  return { RELAYS: RELAYS, ICE: ICE, newCode: newCode, parseCode: parseCode, keys: keys, Bus: Bus, Links: Links, peekInvite: peekInvite, rand: rand };
})();
