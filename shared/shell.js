/* Everything around the board that the games have in common: the home screen, setting up a
   game, the bar and menu during it, results, and small messages. Friends games add lobby.js.

   Each game's app.html is one <section id="game"> holding only its board. The shell adds the
   top bar to it, builds the home screen, and moves between the two. The picture on the home
   screen is <game>/src/art.svg, which is also what the app icon is made from.

   var ui = Shell({
     game: 'yahtzee', title: 'Yahtzee', tag: 'Five dice, thirteen rounds.',
     rules: '<p>…</p>',                   // How to play
     solo: {                              // playing without friends
       fields: [{k: 'level', label: 'Level', opts: [['easy', 'Easy'], …], def: 'medium'}],
                                          // seg: a few short options; or {type: 'select'}; {half: true} pairs two
                                          // up; {when: function (values) -> bool} greys it out at other times; neighbours with
                                          // the same label share one place
       ready: Promise,                    // optional: something still loading
       start: function (values) {},       // begin; call ui.play('solo', …) once the board is up
       saved: function () {},             // -> null, or {title, note} for the card on the home screen
       resume: function () {}
     },
     friends: {…},                        // see lobby.js
     touch: '.spot',                      // optional: things to tap that aren't <button>s, so they tick on iPhone
     menu: function () {},                // -> extra menu items: [{label, note, go}]
     leave: function () {}                // going home: stop the board. Solo games stay saved.
   });
   ui.boot() last of all. It goes to a linked or refreshed game, or else home.

   ui.home()  ui.play(mode)  ui.mode      mode is 'solo', 'friends' or null
   ui.top(title, small)                   the words in the top bar
   ui.setup()  ui.menu()  ui.rules()      the standard sheets
   ui.results({title, note, rows, see})   rows: [{name, score, note, place, win, me}], best first;
                                          see: {label, go} looks at the board; ui.closed to know if it's up
   ui.sheet(function (s) {}, {stay})      any other sheet; ui.close()
   ui.ask(title, text, yes, go)           are you sure?
   ui.toast(text)  ui.cue(text)           cue() is the big "Your turn", with a sound and a buzz
   ui.sound(name)  ui.tone(…)             tap place deal turn win lose no; silent when muted
   ui.buzz(ms or pattern)                 a vibration of its own; taps, turns, deals and wins have theirs
   ui.count(2, 'win') -> '2 wins'         ui.ordinal(3) -> '3rd'
   ui.el(tag, class, text)  ui.button(text, kind, go)  ui.avatar(name, n)  ui.strip(box, players, pick)
   ui.get(key) ui.set(key, value)         storage for this game */
function Shell(o) {
  'use strict';
  var ui = { mode: null, title: o.title }, $ = function (q) { return document.querySelector(q); };
  var veil, sheet, home, game, topText, now = null, last = null, AC = null, timers = {};
  var TINT = ['#2f6f8f', '#8a5a2b', '#6a4c93', '#2c7a4b', '#a3423a', '#4a5fa5', '#8c6d1f', '#7a3f6d'];
  var ICON = { back: '<path d="M15 5l-7 7 7 7"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>' };

  function raw(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} return null; }
  ui.get = function (k) { return raw(o.game + '.' + k); };
  ui.set = function (k, v) { raw(o.game + '.' + k, v); };
  ui.shared = function (k, v) { return raw('games.' + k, v); }; // the same for every game: name, muted

  ui.el = function (t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x !== undefined) e.textContent = x; return e; };
  ui.button = function (x, kind, go) { var b = ui.el('button', 'btn' + (kind ? ' ' + kind : ''), x); b.type = 'button'; b.onclick = go; return b; };
  ui.avatar = function (name, n) { var a = ui.el('i', 'ava', (Array.from(String(name).trim())[0] || '?').toUpperCase()); a.style.background = TINT[(n || 0) % TINT.length]; return a; };
  /* players: [{name, score, turn, away, sel}]; pick(i) is optional */
  ui.strip = function (box, players, pick) {
    box.classList.add('strip');
    while (box.children.length > players.length) box.lastChild.remove();
    players.forEach(function (p, i) {
      var c = box.children[i];
      if (!c) { c = ui.el(pick ? 'button' : 'div', 'chip'); c.append(ui.el('b'), ui.el('span')); box.appendChild(c); }
      c.className = 'chip' + (p.turn ? ' turn' : '') + (p.sel ? ' sel' : '') + (p.away ? ' away' : '');
      if (c.firstChild.textContent !== p.name) c.firstChild.textContent = p.name;
      if (c.lastChild.textContent !== String(p.score)) c.lastChild.textContent = p.score;
      if (pick) c.onclick = function () { pick(i); };
    });
  };

  /* ---------- sound ---------- */
  ui.muted = function () { return !!ui.shared('muted'); };
  ui.audio = function () { // call from a tap; browsers allow sound only after one
    if (!AC) try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
    if (AC.state === 'suspended') AC.resume();
    return AC;
  };
  ui.tone = function (freq, secs, at, type, gain) {
    if (ui.muted() || !ui.audio()) return;
    var t = AC.currentTime + (at || 0), v = AC.createOscillator(), g = AC.createGain();
    v.type = type || 'sine'; v.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain || 0.12, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + secs);
    v.connect(g).connect(AC.destination); v.start(t); v.stop(t + secs + 0.02);
  };
  ui.noise = function (secs, at, freq, gain) { // a short brush of noise: cards, dice, tiles
    if (ui.muted() || !ui.audio()) return;
    var n = Math.max(1, Math.floor(AC.sampleRate * secs)), b = AC.createBuffer(1, n, AC.sampleRate), d = b.getChannelData(0), i;
    for (i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
    s.buffer = b; f.type = 'bandpass'; f.frequency.value = freq || 2400; f.Q.value = 0.8; g.gain.value = gain || 0.2;
    s.connect(f).connect(g).connect(AC.destination); s.start(AC.currentTime + (at || 0));
  };
  var SOUND = {
    tap: function () { ui.tone(520, 0.05, 0, 'triangle', 0.06); },
    place: function () { ui.noise(0.05, 0, 1500, 0.3); ui.tone(210, 0.06, 0, 'triangle', 0.12); },
    deal: function () { ui.noise(0.09, 0, 3200, 0.2); },
    turn: function () { ui.tone(587, 0.16, 0, 'sine', 0.13); ui.tone(880, 0.26, 0.12, 'sine', 0.13); },
    win: function () { [523, 659, 784, 1047].forEach(function (f, i) { ui.tone(f, 0.32, i * 0.12, 'triangle', 0.14); }); },
    lose: function () { [440, 370, 311].forEach(function (f, i) { ui.tone(f, 0.3, i * 0.15, 'sine', 0.1); }); },
    no: function () { ui.tone(196, 0.16, 0, 'square', 0.04); }
  };
  var BUZZ = { deal: [10, 60, 10], turn: 60, win: [40, 60, 40, 60, 120] };
  ui.sound = function (n) { if (SOUND[n]) SOUND[n](); if (BUZZ[n]) ui.buzz(BUZZ[n]); };

  /* ---------- touch you can feel ----------
     Android can vibrate whenever we like. An iPhone only gives the tick of its own on/off
     switch, and only to a finger, so every button there has an invisible switch lying over
     it. Before iOS 26.5 a page could also flip one itself: ui.buzz tries, for "Your turn". */
  var FINGER = matchMedia('(pointer: coarse)').matches, SWITCH = FINGER && !navigator.vibrate && 'switch' in document.createElement('input'), FELT = 'button:not(.chip)' + (o.touch ? ', ' + o.touch : ''), felt = 0, flip = null, press = 0;
  ui.feels = function () { return SWITCH || (FINGER && !!navigator.vibrate); };
  ui.still = function () { return !!ui.shared('still'); };
  ui.buzz = function (p) {
    if (ui.still()) return;
    if (navigator.vibrate) try { navigator.vibrate(p); } catch (e) {} else if (flip && Date.now() - felt > 250) flip.click();
  };
  function lay(b) {
    if (!b.isConnected || b.querySelector('.press')) return;
    var i = ui.el('input', 'press'); i.type = 'checkbox'; i.setAttribute('switch', ''); i.tabIndex = -1; i.setAttribute('aria-hidden', 'true');
    if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
    i.addEventListener('click', function (e) { // a switch can report one tap twice: the second comes with no new press
      var t = Date.now(); if (i.press === press && t - i.at < 600) { e.stopImmediatePropagation(); e.preventDefault(); } else { i.press = press; i.at = t; }
    });
    b.appendChild(i);
  }
  function feel() {
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest(FELT), t = Date.now();
      if (!b) return;
      felt = t; if (!SWITCH) ui.buzz(8);
    }, true);
    if (!SWITCH) return;
    document.addEventListener('pointerdown', function () { press++; }, true);
    flip = ui.el('label', 'flip'); lay(document.body.appendChild(flip)); flip.setAttribute('aria-hidden', 'true'); flip.onclick = function (e) { e.stopPropagation(); };
    document.body.classList.toggle('still', ui.still());
    document.querySelectorAll(FELT).forEach(lay);
    new MutationObserver(function (list) {
      list.forEach(function (m) {
        var up = m.target.closest(FELT); if (up) lay(up); // its words changed, taking the switch with them
        m.addedNodes.forEach(function (n) { if (n.nodeType !== 1) return; if (n.matches(FELT)) lay(n); n.querySelectorAll(FELT).forEach(lay); });
      });
    }).observe(document.body, { childList: true, subtree: true });
  }

  /* ---------- messages ---------- */
  function flash(id, text, ms) { var e = $(id); e.textContent = text; e.classList.remove('on'); void e.offsetWidth; e.classList.add('on'); clearTimeout(timers[id]); timers[id] = setTimeout(function () { e.classList.remove('on'); }, ms); }
  ui.toast = function (t) { flash('#toast', t, 2400); };
  ui.cue = function (t) { flash('#cue', t || 'Your turn', 1300); ui.sound('turn'); };

  /* ---------- sheets ---------- */
  /* opts.stay: can't be dismissed by tapping outside. opts.name: what ui.showing says. */
  ui.sheet = function (build, opts) {
    if (now && now.gone) now.gone();
    $('#cue').classList.remove('on');
    if (!now) last = document.activeElement;
    now = opts || {}; ui.showing = now.name || 'sheet';
    sheet.textContent = ''; build(sheet); sheet.scrollTop = 0;
    veil.classList.add('on'); sheet.focus({ preventScroll: true });
    return sheet;
  };
  ui.close = function () {
    if (!now) return;
    var g = now.gone; now = null; ui.showing = ''; if (g) g();
    veil.classList.remove('on');
    if (last && last.isConnected) last.focus({ preventScroll: true });
  };
  ui.showing = '';
  ui.ask = function (title, text, yes, go, no) {
    ui.sheet(function (s) {
      s.append(ui.el('h2', '', title), ui.el('p', '', text));
      var r = ui.el('div', 'row'); r.style.marginTop = '18px';
      r.append(ui.button('Cancel', 'ghost', function () { ui.close(); if (no) no(); }), ui.button(yes, 'danger', function () { ui.close(); go(); })); s.appendChild(r);
    }, { name: 'ask' });
  };
  ui.rules = function () {
    ui.sheet(function (s) { s.append(ui.el('h2', '', 'How to play')); var d = ui.el('div', 'rules'); d.innerHTML = o.rules; s.append(d, ui.button('Got it', '', ui.close)); }, { name: 'rules' });
  };

  /* A set of choices. Remembers what was picked last time. -> function giving the values */
  ui.form = function (box, fields, key) {
    var v = ui.get(key || 'setup') || {}, f = ui.el('div', 'form'), shown = '';
    fields.forEach(function (x) { if (!x.opts.some(function (q) { return q[0] === v[x.k]; })) v[x.k] = x.def !== undefined ? x.def : x.opts[0][0]; });
    function live() { return fields.filter(function (x) { return !x.when || x.when(v); }); }
    function draw() {
      var on = live(), ks = on.map(function (x) { return x.k; }).join();
      if (ks === shown) return;
      shown = ks; f.textContent = '';
      var pair = null;
      // every question keeps its place, whether or not it applies, so none of them jumps when you answer another
      fields.filter(function (x, i) {
        var same = fields.filter(function (y) { return y.label === x.label; });
        return x === (same.filter(function (y) { return on.indexOf(y) >= 0; })[0] || same[0]);
      }).forEach(function (x) {
        var l = ui.el(x.type === 'select' ? 'label' : 'div', 'f', x.label), into = f;
        if (x.half) { if (!pair) { pair = ui.el('div', 'pair'); f.appendChild(pair); } into = pair; } else pair = null;
        if (x.type === 'select') {
          var s = ui.el('select'); s.dataset.k = x.k;
          x.opts.forEach(function (q, i) { var e = ui.el('option', '', q[1]); e.value = i; if (q[0] === v[x.k]) e.selected = true; s.appendChild(e); });
          s.onchange = function () { v[x.k] = x.opts[s.value][0]; draw(); }; l.appendChild(s);
        } else {
          var g = ui.el('div', 'seg'); g.dataset.k = x.k; g.setAttribute('role', 'group'); g.setAttribute('aria-label', x.label);
          x.opts.forEach(function (q) {
            var b = ui.el('button', '', q[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(q[0] === v[x.k]));
            b.onclick = function () { v[x.k] = q[0]; Array.from(g.children).forEach(function (c) { c.setAttribute('aria-pressed', String(c === b)); }); ui.sound('tap'); draw(); };
            g.appendChild(b);
          });
          l.appendChild(g);
        }
        if (on.indexOf(x) < 0) { l.classList.add('off'); l.querySelectorAll('button, select').forEach(function (e) { e.disabled = true; }); }
        into.appendChild(l);
      });
    }
    draw(); box.appendChild(f);
    return function () { ui.set(key || 'setup', v); var r = {}; live().forEach(function (x) { r[x.k] = v[x.k]; }); return r; };
  };
  ui.setup = function () {
    ui.sheet(function (s) {
      s.append(ui.el('h2', '', 'New game'));
      if (o.solo.saved()) s.append(ui.el('p', '', 'This replaces the game you have saved.'));
      var vals = ui.form(s, o.solo.fields || []), b = ui.button('Start game', '', function () { ui.audio(); var v = vals(); ui.close(); o.solo.start(v); });
      if (o.solo.ready) { b.disabled = true; b.textContent = 'Loading…'; o.solo.ready.then(function () { b.disabled = false; b.textContent = 'Start game'; }); }
      s.append(b, ui.button('Cancel', 'ghost', ui.close));
    }, { name: 'setup' });
  };

  /* ---------- home ---------- */
  function drawHome() {
    var acts = home.querySelector('.acts'), list = [], saved = o.solo && o.solo.saved();
    acts.textContent = '';
    if (saved) list.push({ at: Infinity, title: saved.title, note: saved.note, verb: 'Resume', go: resume });
    if (ui.lobby) list = list.concat(ui.lobby.saved());
    list.slice(0, 3).forEach(function (x) {
      var b = ui.el('button', 'carry'), t = ui.el('span'); b.type = 'button'; t.append(ui.el('b', '', x.title), ui.el('small', '', x.note));
      b.append(t, ui.el('i', '', x.verb)); b.onclick = function () { ui.audio(); x.go(); }; acts.appendChild(b);
    });
    var s = ui.button('Play solo', '', ui.setup); s.id = 'b-solo'; acts.appendChild(s);
    if (ui.lobby) { var f = ui.button('Play with friends', '', function () { ui.audio(); ui.lobby.open(); }); f.id = 'b-friends'; acts.appendChild(f); }
  }
  function resume() {
    if (o.solo.ready && !ready) { ui.toast('Loading…'); o.solo.ready.then(function () { $('#toast').classList.remove('on'); if (!ui.mode) o.solo.resume(); }); } else o.solo.resume();
  }
  var ready = false; if (o.solo && o.solo.ready) o.solo.ready.then(function () { ready = true; });
  function hash(h) { if (location.protocol !== 'file:') try { history.replaceState(null, '', location.pathname + location.search + (h ? '#' + h : '')); } catch (e) {} }
  ui.hash = hash;
  function show(which) { home.classList.toggle('on', which === 'home'); game.classList.toggle('on', which === 'game'); }

  /* Step away from the board. A solo game stays saved and a friends game keeps your seat. */
  ui.home = function () {
    if (ui.lobby && ui.lobby.room) ui.lobby.pause();
    if (ui.mode && o.leave) o.leave();
    ui.mode = null; hash(''); ui.close(); $('#cue').classList.remove('on'); drawHome(); show('home'); document.body.dataset.mode = '';
  };
  ui.play = function (mode) {
    ui.mode = mode; document.body.dataset.mode = mode;
    if (mode === 'solo') hash('solo');
    ui.close(); show('game');
  };
  ui.top = function (title, small) {
    var k = title + '|' + (small || ''); if (topText.dataset.k === k) return;
    topText.dataset.k = k; topText.textContent = title; if (small) topText.appendChild(ui.el('small', '', small));
  };

  /* ---------- menu ---------- */
  ui.menu = function () {
    ui.sheet(function (s) {
      s.append(ui.el('h2', '', 'Menu'));
      var box = ui.el('div', 'items'), friends = ui.mode === 'friends';
      var item = function (label, note, go, kind) { var b = ui.el('button', kind || '', label); b.type = 'button'; if (note) b.appendChild(ui.el('small', '', note)); b.onclick = go; box.appendChild(b); return b; };
      if (friends) item('Invite friends', '', function () { ui.lobby.invite(); });
      (o.menu ? o.menu() : []).forEach(function (x) { if (x) item(x.label, x.note, x.go, x.danger ? 'danger' : ''); });
      item('How to play', '', ui.rules);
      var toggle = function (label, off, set) { var b = item(label, off() ? 'Off' : 'On', function () { set(!off()); b.querySelector('small').textContent = off() ? 'Off' : 'On'; }); };
      toggle('Sound', ui.muted, function (v) { ui.shared('muted', v); ui.sound('tap'); });
      if (ui.feels()) toggle('Vibration', ui.still, function (v) { ui.shared('still', v); document.body.classList.toggle('still', v); ui.buzz(30); });
      item('Refresh app', '', null).setAttribute('data-refresh', ''); // handled in pwa.js
      if (friends) item('Leave game', '', function () { ui.lobby.leave(); }, 'danger'); else item('New game', '', ui.setup);
      s.append(box, ui.button('Back to the game', '', ui.close));
    }, { name: 'menu' });
  };

  /* ---------- results ---------- */
  ui.count = function (n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }; // 1 win, 2 wins
  ui.ordinal = function (n) { var t = n % 100; return n + (t > 10 && t < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); };
  ui.results = function (r) {
    ui.sheet(function (s) {
      var won = r.rows.some(function (x) { return x.win && x.me; });
      s.append(ui.el('div', 'cup', won ? '🏆' : ''), ui.el('h2', 'mid', r.title));
      if (r.note) s.append(ui.el('p', 'mid', r.note));
      var ol = ui.el('ol', 'rank'), friends = ui.mode === 'friends';
      r.rows.forEach(function (x, i) {
        var li = ui.el('li', x.win ? 'win' : ''), t = ui.el('span', '', x.name + (x.me && x.name !== 'You' ? ' (you)' : ''));
        if (x.note) t.appendChild(ui.el('small', '', x.note));
        li.append(ui.el('em', '', ui.ordinal(x.place || i + 1)), t); if (x.score !== undefined) li.append(ui.el('strong', '', x.score)); ol.appendChild(li);
      });
      if (r.rows.length > 1) s.append(ol);
      if (friends) { var n = ui.el('p', 'mid'); n.id = 'next-up'; s.append(n); ui.lobby.nextUp(); }
      s.append(ui.button('Play again', '', function () { if (friends) ui.lobby.again(); else if (r.again) { ui.close(); r.again(); } else ui.setup(); }));
      var row = ui.el('div', 'row');
      if (r.see) row.append(ui.button(r.see.label || 'See the board', 'ghost', function () { ui.close(); if (r.see.go) r.see.go(); }));
      row.append(ui.button('Home', 'ghost', ui.home)); s.append(row);
    }, { name: 'results', stay: true });
  };

  /* ---------- putting it together ---------- */
  (function () {
    home = ui.el('section', 'screen'); home.id = 'home';
    var i = ui.el('div', 'in'), art = ui.el('div', 'art'), foot = ui.el('div', 'foot'), how = ui.el('button', 'link', 'How to play'), ref = ui.el('button', 'link', 'Refresh app');
    art.setAttribute('aria-hidden', 'true'); how.onclick = ui.rules; ref.setAttribute('data-refresh', ''); foot.append(how, ref);
    i.append(art, ui.el('h1', 'title', o.title), ui.el('p', 'tag', o.tag), ui.el('div', 'acts'), foot); home.appendChild(i);
    if ($('#art')) art.appendChild($('#art').content.cloneNode(true));
    game = $('#game'); game.classList.add('screen'); document.body.insertBefore(home, game);
    var top = ui.el('header', 'top'), b = ui.el('button'), m = ui.el('button');
    topText = ui.el('div', 't'); b.id = 'b-home'; m.id = 'b-menu'; b.setAttribute('aria-label', 'Home'); m.setAttribute('aria-label', 'Menu');
    b.innerHTML = '<svg viewBox="0 0 24 24">' + ICON.back + '</svg>'; m.innerHTML = '<svg viewBox="0 0 24 24">' + ICON.menu + '</svg>';
    b.onclick = function () { ui.home(); }; m.onclick = function () { ui.menu(); }; top.append(b, topText, m);
    ui.bar = ui.el('div', 'bar'); ui.bar.setAttribute('role', 'status'); game.prepend(top, ui.bar);
    veil = ui.el('div', 'veil'); sheet = ui.el('div', 'sheet'); sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.tabIndex = -1; veil.appendChild(sheet);
    veil.addEventListener('click', function (e) { if (e.target === veil && now && !now.stay) ui.close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && now && !now.stay) ui.close(); });
    var c = ui.el('div'), t = ui.el('div'); c.id = 'cue'; t.id = 'toast'; c.setAttribute('role', 'status'); t.setAttribute('role', 'status'); document.body.append(veil, c, t); feel();
    if (o.friends) ui.lobby = Lobby(ui, Object.assign({ game: o.game, title: o.title }, o.friends));
  })();
  /* An installed iPhone app can be told its page is shorter than the screen, by the height of the
     status bar, which leaves an empty strip along the bottom. Measure it and stretch to the end. */
  function stretch() {
    var root = document.documentElement, had = parseFloat(root.style.getPropertyValue('--short')) || 0, a = screen.width, b = screen.height;
    var full = window.innerWidth > window.innerHeight ? Math.min(a, b) : Math.max(a, b), gap = Math.round(full - (document.body.offsetHeight - had));
    root.style.setProperty('--short', (gap > 0 && gap <= 100 ? gap : 0) + 'px');
  }
  if (navigator.standalone) { stretch(); ['resize', 'pageshow', 'orientationchange'].forEach(function (e) { window.addEventListener(e, function () { stretch(); setTimeout(stretch, 400); }); }); }

  ui.boot = function () {
    var solo = location.hash === '#solo' && o.solo && o.solo.saved();
    drawHome(); show('home');
    if (ui.lobby && ui.lobby.boot()) return;
    if (solo) resume(); else if (location.hash) hash('');
  };
  return ui;
}
