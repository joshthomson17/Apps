/* Poker with friends, in the shape shared/lobby.js expects of a room. The agreement and the
   encrypted cards are in table.js and deck.js. This opens one, keeps it running, remembers
   it, and answers the lobby's questions: who's here, has it started, who is it waiting for. */
var Friends = (function () {
  'use strict';
  var E = Engine, PRE = 'pkr.', NEAR = 8000, WEEK = 7 * 864e5, JOINING = 2500;

  /* ---------- storage (falls back to memory in private modes) ---------- */
  var mem = {};
  var disk = {
    get: function (k) { var s = null; try { s = localStorage.getItem(PRE + k); } catch (e) {} if (s === null) s = mem[k]; try { return s ? JSON.parse(s) : null; } catch (e) { return null; } },
    set: function (k, v) { var s = JSON.stringify(v); try { localStorage.setItem(PRE + k, s); delete mem[k]; } catch (e) { mem[k] = s; } },
    del: function (k) { delete mem[k]; try { localStorage.removeItem(PRE + k); } catch (e) {} }
  };
  function remember(code, info) { var t = disk.get('tables') || {}; t[code] = Object.assign({}, info, { at: Date.now() }); disk.set('tables', t); }
  function forget(code) { var t = disk.get('tables') || {}; delete t[code]; disk.set('tables', t); ['me', 'chain', 'acc'].forEach(function (k) { disk.del(code + '.' + k); }); }
  function saved() { // games that can be rejoined, newest first
    var t = disk.get('tables') || {};
    Object.keys(t).forEach(function (c) { if (!t[c] || !(Date.now() - t[c].at < WEEK) || Net.parseCode(c) !== c) { forget(c); delete t[c]; } });
    return Object.keys(t).filter(function (c) { return t[c].hand !== undefined; }).sort(function (a, b) { return t[b].at - t[a].at; })
      .map(function (c) { return { code: c, at: t[c].at, names: t[c].names || [] }; });
  }

  /* ---------- crypto workers ----------
     Shuffling and proof-checking take a moment, so they run off the main thread,
     in workers built from this very page. If a worker can't start or gets stuck,
     the job simply runs here instead. */
  var pool = [], jobs = {}, jobId = 0;
  function startWorkers() {
    if (pool.length) return;
    try {
      var src = ['noble', 'bytes', 'deck'].map(function (n) { return document.getElementById('src-' + n).textContent; }).join('\n') +
        '\nDeck.warm();onmessage=function(e){var r,x=null;try{r=Deck[e.data[1]](e.data[2]);}catch(q){x=String(q);}postMessage([e.data[0],r,x]);};';
      var url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      for (var i = 0; i < 2; i++) {
        var w = new Worker(url);
        w.onmessage = function (e) { finish(e.data[0], e.data[1], e.data[2]); };
        w.onerror = function () { pool = []; Object.keys(jobs).forEach(function (k) { here(k); }); };
        pool.push(w);
      }
    } catch (e) { pool = []; }
  }
  function finish(id, r, err) {
    var j = jobs[id];
    if (!j) return;
    delete jobs[id]; clearTimeout(j.t);
    if (err) { console.warn('crypto', j.fn, err); r = /^check/.test(j.fn) ? false : null; if (r === null && j.fn !== 'open' && j.fn !== 'takeIn') return; }
    j.cb(r);
  }
  function here(id) { var j = jobs[id], r, x = null; if (!j) return; try { r = Deck[j.fn](j.a); } catch (e) { x = String(e); } finish(id, r, x); }
  function exec(fn, a, cb) {
    var id = ++jobId;
    jobs[id] = { fn: fn, a: a, cb: cb, t: setTimeout(function () { here(id); }, pool.length ? 15000 : 0) };
    if (pool.length) pool[/^check/.test(fn) ? 1 : 0].postMessage([id, fn, a]); // proof-checking never delays our own shuffle
  }

  /* ---------- questions about a game's state ---------- */
  function seated(S) { return S.members.filter(function (m) { return !m.left; }); }
  /* Is there a winner? A tournament has a champion. A cash game ends only if nobody can buy back in. */
  function over(S) {
    if (S.cfg.tour) return E.champion(S) >= 0;
    var a = seated(S);
    return !S.cfg.rebuy && S.hn > 0 && !E.live(S) && a.length > 1 && a.filter(function (m) { return m.stack > 0; }).length === 1;
  }
  function begun(S) { return S.run || S.hn > 0 || !!S.lh; }
  function room(S) { return !E.closed(S) && seated(S).length < E.MAX_SEATS; } // can someone new sit down?
  /* With too few players connected to deal, who is the game waiting for? Only when the
     others could finish without them: a tournament, or a cash game with no buying back in. */
  function absent(S) {
    if (S.cfg.rebuy || !S.run || !S.hn || E.live(S) || E.eligible(S).length > 1) return -1;
    var o = E.surviving(S).filter(function (k) { return S.members[k].stack > 0; }), here = o.filter(function (k) { return S.members[k].on; });
    o = o.filter(function (k) { return !S.members[k].on; });
    return o.length && (S.cfg.tour || here.length < 2) ? o[0] : -1;
  }
  function list(a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || ''; }

  /* ---------- one game ---------- */
  function open(o) {
    var code = o.code, params = new URLSearchParams(location.search), enc = new TextEncoder(), zero = new Uint8Array(32);
    var closed = false, going = null, idle = 0, ram = null, queued = false, was = null, games = 0, noted = '', unlock = null;
    var me = disk.get(code + '.me');
    if (!me) {
      var sk = Noble.schnorr.utils.randomSecretKey();
      me = { sk: Deck.b64(sk), id: Deck.b64(Noble.schnorr.getPublicKey(sk)), seed: Deck.b64(Net.rand(32)) };
      disk.set(code + '.me', me);
    }
    me.name = o.name;
    startWorkers();
    var k = Net.keys(code), skb = Deck.unb64(me.sk), pubs = {};
    var digest = function (s) { return Noble.sha256(enc.encode(s)); };
    var sign = function (s) { return Deck.b64(Noble.schnorr.sign(digest(s), skb, zero)); };
    var verify = function (sig, s, id) { try { return Noble.schnorr.verify(Deck.unb64(sig), digest(s), pubs[id] || (pubs[id] = Deck.unb64(id))); } catch (e) { return false; } };
    var links, mesh = new Mesh({ me: me.id, now: Date.now, send: function (id, x) { links.send(id, x); } });
    var soon = function () { if (queued || closed || ram) return; queued = true; setTimeout(function () { queued = false; if (closed || ram) return; note(); o.onChange(); }, 16); };
    var tell = function (a, b) { if (!closed && !ram && o.onEvent) o.onEvent(a, b); };
    var t = new Table({
      me: me, net: mesh, tid: k.tid, now: Date.now, rand: Math.random, exec: exec, sign: sign, verify: verify,
      hash: function (s) { return Deck.b64(digest(s)).slice(0, 22); },
      store: { get: function (x) { return ram ? ram[x] || null : disk.get(code + '.' + x); }, set: function (x, v) { if (ram) ram[x] = v; else if (!closed) disk.set(code + '.' + x, v); } },
      onChange: function () { watch(); soon(); }, onEvent: tell
    });
    links = new Net.Links({
      me: me.id, sk: skb, mesh: mesh, code: code, changed: soon,
      sign: function (x) { var s = JSON.stringify(x); return [me.id, s, sign(k.tid + '|' + s)]; },
      check: function (e) { return verify(e[2], k.tid + '|' + e[1], e[0]); },
      ice: params.get('ice') === 'none' ? [] : null,
      wanted: function () { var S = t.S(); return S ? seated(S).map(function (m) { return m.id; }) : []; }
    });
    var toTable = mesh.onEnv;
    mesh.onEnv = function (e) { if (!links.onEnv(e, false)) toTable(e); };

    /* Notice a new game starting in this room, and people coming and going. */
    function watch() {
      var S = t.S(), old = was, now = {};
      if (!S) return;
      seated(S).forEach(function (m) { if (m.id !== me.id) now[m.id] = m.name; });
      was = { hn: S.hn, hand: !!S.hand, on: now };
      if (!old) return;
      if (old.hand && !S.hand || S.hn < old.hn - 1) games++;
      Object.keys(now).forEach(function (id) { if (!old.on[id]) tell('joined', { id: id, name: now[id] }); });
      Object.keys(old.on).forEach(function (id) { if (!now[id]) tell('left', { id: id, name: old.on[id] }); });
    }
    function note() { // for the home screen
      var S = t.S(), m = t.mine();
      if (!m || m.left || !begun(S)) return;
      var info = { hand: S.hn, names: seated(S).filter(function (x) { return x.id !== me.id; }).map(function (x) { return x.name; }) }, s = JSON.stringify(info);
      if (s !== noted) { noted = s; remember(code, info); }
    }

    /* ---------- what the lobby asks ---------- */
    var r = { code: code, table: t, mesh: mesh, links: links, me: me };
    Object.defineProperty(r, 'gameId', { get: function () { return code + '#' + games; } });
    function sitting() { var m = t.mine(); return !!m && !m.left; }
    function waiters() { // people asking to sit down who can't yet
      var S = t.S();
      return Object.keys(t.reqs).filter(function (x) { return x.indexOf('join|') === 0; }).map(function (x) { return t.reqs[x].q; }).filter(function (q) { var i = E.indexOfId(S, q.id); return q.id !== me.id && (i < 0 || S.members[i].left); })
        .map(function (q) { return { id: q.id, name: E.cleanName(q.d.name), me: false, here: mesh.age(q.id) < NEAR }; });
    }
    r.phase = function () {
      var S = t.S();
      if (!S) return 'lobby';
      if (!sitting()) return room(S) ? 'lobby' : 'watching';
      return !begun(S) ? 'lobby' : over(S) ? 'over' : 'playing';
    };
    r.people = function () {
      var S = t.S(), self = { id: me.id, name: me.name, me: true, here: true };
      if (!S || (!sitting() && room(S))) return [self]; // still finding a seat
      var ps = seated(S).map(function (m) { return m.id === me.id ? self : { id: m.id, name: m.name, me: false, here: mesh.age(m.id) < NEAR }; }).concat(waiters());
      return ps.indexOf(self) < 0 ? ps.concat(self) : ps;
    };
    r.connected = function () { return mesh.linked().length; };
    r.relays = function () { return links.bus ? links.bus.up() : 0; };
    r.url = function () { return location.origin + location.pathname + location.search + '#t=' + code; };
    r.start = function () { // the first game, or the next one
      var S = t.S();
      if (!S || !sitting()) return false;
      if (over(S)) t.request('reset'); else if (S.hn || S.run) return false;
      going = Date.now(); go(); soon();
      return true;
    };
    r.waiting = function () {
      var S = t.S(), s = t.stuck(), h = S && S.hand, names, g, m;
      if (!S || !sitting()) return null;
      if (s) { // so many gone at once that the rest can't agree on anything
        if (!s.ready && !mesh.linked().length && E.voters(S).length > 2) return null; // it's us: "Reconnecting…"
        names = s.missing.map(function (i) { return S.members[i].name; });
        return { name: names[0], text: names.length < 2 ? '' : (names.length > 2 ? names.length + ' players' : list(names)) + ' are away', away: true, canSkip: s.ready, verb: 'Carry on' };
      }
      if ((g = absent(S)) >= 0) return { name: S.members[g].name, away: true, canSkip: true, verb: 'Finish without them', out: g };
      if (!E.live(S) || h.turn < 0) return null;
      m = S.members[h.r[h.turn].m]; // the clock deals with them; just say so
      return m.on && m.id !== me.id && mesh.age(m.id) > NEAR ? { name: m.name, away: true, canSkip: false } : null;
    };
    r.skip = function () {
      var w = r.waiting();
      if (!w || !w.canSkip) return false;
      if (w.out === undefined) return t.override();
      t.request('kick', { m: w.out }); return true;
    };

    /* Get the next game going: clear the seats of anyone who has gone, give people who were
       waiting for it a moment to sit down, then deal. */
    function go() {
      var S = t.S(), now = Date.now();
      if (!S || !sitting()) return;
      if (S.run || S.hn > 0) { if (S.hn === 0 || now - going > 10000) going = null; idle = 0; return; }
      if (!idle) idle = now;
      if (!going) { // whoever pressed Play again should be doing this. If they vanished, someone else does.
        if (S.cfg.tour && S.lh && now - idle > 6000 + 1500 * t.reach().indexOf(t.mid())) going = now;
        return;
      }
      var gone = S.members.findIndex(function (m) { return !m.left && !m.on; }), late = now - Math.max(going, idle) > JOINING;
      if (gone >= 0 && !late) { if (!t.pending('kick')) t.request('kick', { m: gone }); return; }
      if (!late && room(S) && waiters().some(function (x) { return x.here; })) return;
      if (!t.pending('run')) t.request('run', { run: true });
    }

    /* ---------- staying alive ---------- */
    var beat = 0, timer = setInterval(function () {
      mesh.tick(); t.tick(); links.tick();
      if (ram) { if (!sitting() || Date.now() - ram.at > 3000) end(); return; }
      go();
      if (t.chain && sitting() && t.mine().name !== E.cleanName(me.name) && !t.pending('name')) t.request('name', { name: me.name });
      if (++beat % 5 === 0) soon();
    }, 200);
    var wake = function (e) { if (document.visibilityState === 'visible') { links.wake(e.type === 'online' || e.type === 'change'); t.tick(); } else t.save(true); };
    var hide = function (e) { t.save(true); if (!e.persisted) links.close(); }; // tell the others now, don't make them guess
    var net = navigator.connection && navigator.connection.addEventListener ? navigator.connection : null;
    document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake); window.addEventListener('pageshow', wake); window.addEventListener('pagehide', hide); if (net) net.addEventListener('change', wake);
    function end() {
      if (closed) return;
      t.save(true); closed = true; clearInterval(timer);
      document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake); window.removeEventListener('pageshow', wake); window.removeEventListener('pagehide', hide); if (net) net.removeEventListener('change', wake);
      setTimeout(function () { links.close(); }, 300); // let a goodbye get out first
      if (unlock) unlock();
    }
    r.close = end; // step away but keep the seat
    r.quit = function () { // leave for good, staying just long enough for the others to hear it
      if (closed || ram) return;
      ram = { at: Date.now(), acc: disk.get(code + '.acc') }; forget(code);
      t.wantSeat = false;
      if (sitting()) t.request('leave'); else end();
    };
    /* The same seat open in two tabs would argue with itself: the newest tab wins. */
    if (navigator.locks) navigator.locks.request(PRE + code, { steal: true }, function () { return new Promise(function (ok) { unlock = ok; if (closed) ok(); }); })
      .catch(function () { if (closed) return; var gone = !ram; end(); if (gone && o.onEvent) o.onEvent('elsewhere', null); });

    if (o.how === 'create') t.create(o.cfg); else { t.resume(); t.join(); }
    links.start(k, params.get('relays') ? params.get('relays').split(',') : null);
    return r;
  }

  return { open: open, saved: saved, over: over, absent: absent, seated: seated };
})();
