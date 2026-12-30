/* Playing with friends, the same way in every game: your name, start or join by link, QR code
   or typed code, see who's here, and get back in later. The shell (shell.js) makes one of
   these from its `friends` option:

   friends: {
     max: 6,
     rules: Rules,                    // see room.js
     cfg: function () { return {}; }, // settings for a new game, if the rules need any
     fields: [...],                   // optional: choices when starting (as in shell.js), given to cfg(values)
     open: function (o) {},           // optional: something other than Room.open that offers the same as a room:
                                      //   code gameId phase() people() connected() relays() url() start(cfg)
                                      //   waiting() skip() close() quit(). o has {game, code, name, how, cfg, onChange, onEvent}
                                      //   waiting() may add `text`, said in place of "Ana is away"
     saved: function () {},           // optional, goes with open: [{code, title, note, at}]
     ready: Promise,                  // optional: something that must load first
     late: 'text',                    // optional: what happens to someone who joins during a game
     leaveText: 'text',               // optional: asked before leaving a game that's under way
                                      //   (either can be a function (room) -> text instead)
     extra: function (sheet, room) {},// optional: more ways to invite
     onPlay: function (room) {},      // a game I'm in is on: draw the board, which is already showing
                                      //   (at the start of a game, after a reload, and it may be called twice)
     onChange: function (room) {},    // redraw
     onEvent: function (kind, data) {}// start move rewound joined left elsewhere
   }

   ui.lobby.room       the room, or null       ui.lobby.invite()   show the code again
   ui.lobby.again()    next game, same room    ui.lobby.leave()    ask, then leave for good */
function Lobby(ui, o) {
  'use strict';
  var L = { room: null }, el = ui.el, button = ui.button, cam = null, view = '', sig = '', shown = null, how = '', qrOpen = true;
  var WRONG = 'Codes are 8 letters and numbers, like ABCD-EFGH.';

  function pretty(c) { return c.slice(0, 4) + '-' + c.slice(4); }
  function good(n) { n = String(n || '').replace(/[<>&"]/g, '').trim(); return n && !/^(player|guest|you|name)\s*\d*$/i.test(n) ? n.slice(0, 14) : null; }
  L.name = function () { return good(ui.shared('name')); };
  function say(x) { return typeof x === 'function' ? x(L.room) : x; }
  function screen(name, build) { view = ''; ui.sheet(build, { name: name, stay: true, gone: function () { stopCam(); if (view === name) view = ''; } }); view = name; sig = ''; }
  function heading(s, h, p) { s.append(el('h2', '', h)); if (p) s.append(el('p', '', p)); }
  function nameField(s) { // -> function that gives the name, or null after saying what's wrong
    var l = el('label', 'f', 'Your name'), i = el('input', 'in'), err = el('div', 'err');
    i.id = 'name'; i.maxLength = 14; i.autocomplete = 'off'; i.placeholder = 'So the others know who you are'; i.value = L.name() || ''; l.appendChild(i); s.append(l, err); err.setAttribute('role', 'alert');
    i.oninput = function () { err.textContent = ''; };
    return function () { var n = good(i.value); if (!n) { err.textContent = i.value.trim() ? 'Pick a name your friends will recognise.' : 'Add your name first.'; i.focus(); return null; } ui.shared('name', n); return n; };
  }
  function gated(b, go) { // hold a button until the game has loaded
    if (!o.ready) return go();
    var t = b.textContent, was = view; b.textContent = 'Loading…'; b.disabled = true;
    o.ready.then(function () { b.textContent = t; b.disabled = false; if (view === was) go(); });
  }

  /* ---------- start or join ---------- */
  L.open = function () {
    screen('friends', function (s) {
      heading(s, 'Play with friends', o.max > 2 ? 'Up to ' + o.max + ' players, each on their own phone.' : 'Two players, each on their own phone.');
      var name = nameField(s);
      var a = button('Start a game', '', function () { if (name()) gated(a, function () { if (o.fields) settings(); else enter(Net.newCode(), 'create', o.cfg ? o.cfg({}) : {}); }); });
      var j = button('Join a game', '', function () { if (name()) gated(j, joining); });
      s.append(a, j, button('Cancel', 'ghost', ui.close));
    });
  };
  function settings() {
    screen('settings', function (s) {
      heading(s, 'New game');
      var vals = ui.form(s, o.fields, 'friends-setup');
      s.append(button('Start game', '', function () { enter(Net.newCode(), 'create', o.cfg ? o.cfg(vals()) : vals()); }), button('Back', 'ghost', L.open));
    });
  }
  function joining() {
    screen('join', function (s) {
      heading(s, 'Join a game'); var p = el('p', '', 'Point the camera at the code on a friend’s phone, or type it in.'); s.append(p);
      var v = el('video', 'scan'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', '');
      var l = el('label', 'f', 'Game code'), i = el('input', 'in code'), err = el('div', 'err'); i.id = 'code'; i.placeholder = 'ABCD-EFGH'; i.autocomplete = 'off'; i.setAttribute('autocapitalize', 'characters'); i.spellcheck = false; l.append(i);
      var go = function (t) { if (o.scanned && o.scanned(t)) return true; var c = Net.parseCode(t); if (c) enter(c, 'join'); return !!c; };
      var join = function () { if (!go(i.value)) err.textContent = WRONG; };
      i.addEventListener('keydown', function (e) { if (e.key === 'Enter') join(); });
      s.append(v, l, err, button('Join game', '', join), button('Back', 'ghost', L.open));
      setTimeout(function () { if (view === 'join') scan(v, go, function () { v.remove(); p.textContent = 'Type the code from a friend’s phone. To scan it instead, allow camera access.'; }); }, 0);
    });
  }
  function invited(code) { // opened a link without having given a name yet
    screen('name', function (s) {
      heading(s, 'Join ' + o.title, 'Game ' + pretty(code));
      var name = nameField(s), b = button('Join game', '', function () { if (name()) gated(b, function () { enter(code, 'join'); }); });
      s.append(b, button('Not now', 'ghost', function () { ui.hash(''); ui.close(); }));
    });
  }
  L.go = function (code, h) { // straight into a game, asking for a name if there isn't one
    if (!L.name()) return invited(code);
    if (!o.ready) return enter(code, h);
    screen('loading', function (s) { heading(s, 'Loading…'); s.append(el('div', 'spin')); });
    o.ready.then(function () { if (view === 'loading') enter(code, h); });
  };
  L.boot = function () {
    var linked = function () { return /[#&]t=/.test(location.hash) ? Net.parseCode(location.hash) : null; };
    window.addEventListener('hashchange', function () { var c = linked(); if (c && (!L.room || L.room.code !== c)) { if (L.room || ui.mode) ui.home(); L.go(c, 'join'); } });
    var c = linked();
    if (c) L.go(c, L.saved().some(function (x) { return x.code === c; }) ? 'resume' : 'join');
    return !!c;
  };
  L.saved = function () { // games that can be rejoined, for the home screen
    return (o.saved ? o.saved() : Room.saved(o.game)).map(function (x) {
      return { code: x.code, at: x.at, title: x.title || (x.names.length ? 'With ' + list(x.names) : 'With friends'), note: x.note || 'Game ' + pretty(x.code), verb: 'Rejoin', go: function () { L.go(x.code, 'resume'); } };
    });
  };
  function list(a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || ''; }

  /* ---------- in a room ---------- */
  function enter(code, h, cfg) {
    if (L.room) step();
    shown = null; how = h; qrOpen = h === 'create'; ui.hash('t=' + code);
    L.cfg = cfg || null;
    L.room = (o.open || Room.open)({ game: o.game, code: code, name: L.name(), rules: o.rules, max: o.max, how: h, cfg: cfg, onChange: change, onEvent: event });
    roomView(); change();
  }
  function event(k, d) {
    if (k === 'elsewhere') {
      L.room = null; ui.home();
      ui.sheet(function (s) { heading(s, 'Open in another tab', 'This game carried on in a newer tab or window.'); s.append(button('OK', '', ui.close)); });
      return;
    }
    if (o.onEvent && o.onEvent(k, d) === false) return;
    if (ui.mode !== 'friends' || view === 'room') return;
    if (k === 'left') ui.toast(d.name + ' left'); else if (k === 'joined' && !(L.room && L.room.g && L.room.g.players.some(function (p) { return p.id === d.id; }))) ui.toast(d.name + ' joined'); // not when a phone just reconnects
  }
  function change() {
    var r = L.room, ph; if (!r) return;
    ph = r.phase();
    if ((ph === 'playing' || ph === 'over') && shown !== r.gameId) { shown = r.gameId; view = ''; ui.play('friends'); if (o.onPlay) o.onPlay(r); }
    if (ph === 'watching' && shown) { shown = null; L.room = null; ui.home(); L.room = r; ui.hash('t=' + r.code); qrOpen = false; roomView(); } // the next game began without me
    if (view === 'room') roomView();
    bar(); L.nextUp();
    if (o.onChange) o.onChange(r);
  }
  function others(r) { return r.people().filter(function (x) { return !x.me; }); }
  function roomView() {
    var r = L.room, ps = r.people(), here = ps.filter(function (x) { return x.here; }), ph = r.phase(), inGame = ui.mode === 'friends', alone = ps.length < 2;
    var s = JSON.stringify([ps.map(function (x) { return [x.id, x.name, x.here]; }), ph, !r.connected() && !r.relays(), inGame, qrOpen, r.gameId]);
    if (view === 'room' && s === sig) return;
    var keep = view === 'room' && ui.showing === 'room' && document.querySelector('.sheet').scrollTop;
    var finding = alone && how !== 'create' && !inGame;
    screen('room', function (d) {
      if (finding) { heading(d, 'Finding the game…', 'Game ' + pretty(r.code) + '. Make sure a friend has it open.'); d.append(el('div', 'spin')); }
      else {
        heading(d, qrOpen ? 'Invite friends' : 'You’re in', qrOpen ? (o.max > 2 ? 'They scan this, or open the link.' : 'Your friend scans this, or opens the link.') : 'Game ' + pretty(r.code));
        if (qrOpen) {
          var url = r.url(), q = qrcode(0, 'M'), box = el('div', 'qr'); q.addData(url); q.make(); box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
          var sh = button(navigator.share ? 'Share link' : 'Copy link', 'ghost', function () {
            if (navigator.share) return navigator.share({ title: o.title, url: url }).catch(function () {});
            navigator.clipboard.writeText(url).then(function () { ui.toast('Link copied'); }, function () { ui.toast('Couldn’t copy. The code is ' + pretty(r.code)); });
          });
          d.append(box, el('div', 'code-big', pretty(r.code)), sh);
          if (o.extra) o.extra(d, r);
        }
        var ul = el('ul', 'people' + (o.max > 2 ? ' many' : '')); ul.id = 'invite';
        ps.forEach(function (x, i) { var li = el('li', x.here ? '' : 'away'); li.append(ui.avatar(x.name, i), document.createTextNode(x.name), el('small', '', x.me ? 'You' : x.here ? '' : 'Away')); ul.appendChild(li); });
        d.append(ul, el('p', '', ph === 'watching' ? 'A game is already under way. You’ll be in the next one.' : inGame && ph === 'playing' ? say(o.late) || 'Anyone who joins now plays in the next game.' :
          here.length < 2 ? (!r.connected() && !r.relays() ? 'Connecting…' : 'Waiting for someone to join…') : here.length > o.max ? o.max + ' can play at once. Anyone who sits out goes first next time.' : 'Anyone can start once everyone’s here.'));
        if (inGame) d.append(button('Back to the game', '', ui.close));
        else if (ph !== 'watching') { var g = button('Start game', '', function () { ui.audio(); r.start(startCfg()); }); g.disabled = here.length < 2; d.append(g); }
        if (!qrOpen) d.append(button('Invite someone else', 'ghost', function () { qrOpen = true; roomView(); }));
      }
      if (!inGame) d.append(button(finding ? 'Cancel' : 'Leave', 'ghost', function () { L.quit(); }));
    });
    sig = s; if (keep) document.querySelector('.sheet').scrollTop = keep;
  }
  function startCfg() { return L.cfg || (o.cfg ? o.cfg({}) : {}); }
  L.invite = function () { if (L.room) { qrOpen = true; view = ''; roomView(); } };
  L.again = function () { // the next game, unless someone else has just started it
    var r = L.room;
    if (r && r.phase() === 'playing' && o.onPlay) { ui.close(); o.onPlay(r); return false; }
    if (!r || r.phase() !== 'over') return false;
    if (others(r).every(function (x) { return !x.here; })) { L.invite(); return false; }
    return r.start(r.g ? r.g.cfg : startCfg());
  };
  L.nextUp = function () { // who plays next, on the results sheet
    var p = document.getElementById('next-up'), r = L.room; if (!p || !r) return;
    var n = (r.lineup ? r.lineup() : r.people().filter(function (x) { return x.here; })).filter(function (x) { return !x.me; }).map(function (x) { return x.name; });
    var t = n.length ? 'Next game: you' + (n.length > 1 ? ', ' : ' and ') + list(n) + '.' : 'Nobody else is here at the moment.';
    if (p.textContent !== t) p.textContent = t;
  };
  function step() { var r = L.room; L.room = null; view = ''; if (r) r.close(); bar(); }
  L.pause = step; // seat kept; ui.home() does the rest
  L.quit = function () { var r = L.room; L.room = null; view = ''; if (r) r.quit(); bar(); ui.home(); };
  L.leave = function () {
    if (L.room && L.room.phase() !== 'playing') return L.quit();
    ui.ask('Leave this game?', say(o.leaveText) || 'The others can carry on without you.', 'Leave', L.quit);
  };
  /* The line under the top bar: who has gone quiet, and a way past them. */
  function bar() {
    var b = ui.bar, r = L.room, on = r && ui.mode === 'friends' && r.phase() === 'playing', w = on && r.waiting(), t = '';
    if (w && (w.away || w.canSkip)) t = w.text || w.name + (w.left ? ' has left' : w.away ? ' is away' : ' is taking a while'); else if (on && !r.connected()) t = 'Reconnecting…';
    var k = t + '|' + !!(w && w.canSkip);
    if (b.dataset.k === k) return;
    b.dataset.k = k; b.textContent = ''; if (t) b.append(el('span', '', t)); b.previousSibling.classList.toggle('told', !!t);
    if (w && w.canSkip) b.appendChild(button(w.verb || 'Skip their turn', 'small', function () { r.skip(); }));
  }

  /* ---------- camera ---------- */
  function stopCam() { if (cam) { cam.dead = true; cancelAnimationFrame(cam.raf); if (cam.s) cam.s.getTracks().forEach(function (t) { t.stop(); }); cam = null; } }
  function scan(video, hit, oops) {
    stopCam(); var c = cam = {};
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return oops();
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } }).then(function (s) {
      if (c.dead) return s.getTracks().forEach(function (t) { t.stop(); });
      c.s = s; video.srcObject = s;
      return video.play().then(function () {
        var cv = document.createElement('canvas'), x = cv.getContext('2d', { willReadFrequently: true }), last = 0, k = 0;
        (function loop(now) {
          if (c.dead) return;
          c.raf = requestAnimationFrame(loop);
          if (!(now - last > 120) || video.readyState < 2) return;
          last = now;
          var sd = Math.min(video.videoWidth, video.videoHeight), z = Math.min(sd, [720, 480, 600, 400][k++ % 4]); // dense codes read at some sizes and not others
          if (!z) return;
          cv.width = cv.height = z; x.drawImage(video, (video.videoWidth - sd) / 2, (video.videoHeight - sd) / 2, sd, sd, 0, 0, z, z);
          var r = jsQR(x.getImageData(0, 0, z, z).data, z, z, { inversionAttempts: 'dontInvert' });
          if (r && r.data) hit(r.data);
        })(0);
      });
    }).catch(function () { if (!c.dead) oops(); });
  }
  L.scan = scan; L.stopScan = stopCam; // for a game's extra ways to pair
  return L;
}
