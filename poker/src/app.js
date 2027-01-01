/* Poker: the table, and starting a game on it. The screens around it come from shell.js and
   lobby.js. The same drawing code serves both kinds of game: Solo (solo.js) and a friends
   game (friends.js) offer the same questions about who has what and whose turn it is. */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var MOODS = ['👏', '😂', '😱', '🤔', '🔥', '💸'];

  /* ---------- little helpers ---------- */
  function money(n) { return Number(n).toLocaleString('en-GB'); }
  function short(n) { return n >= 10000 ? n / 1000 + 'k' : money(n); }
  var SUIT = '♠♥♣♦', SUITN = ['spades', 'hearts', 'clubs', 'diamonds'], RANKN = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King', 'Ace'];
  function card(c, cls) {
    var d = ui.el('div', 'card' + (cls ? ' ' + cls : ''));
    d.setAttribute('role', 'img');
    if (c === null || c === undefined) { d.classList.add('back'); d.setAttribute('aria-label', 'face-down card'); return d; }
    var r = Engine.rankOf(c), s = Engine.suitOf(c);
    if (s % 2) d.classList.add('red');
    d.setAttribute('aria-label', RANKN[r] + ' of ' + SUITN[s]);
    d.appendChild(ui.el('b', '', r === 8 ? '10' : Engine.RANKS[r]));
    d.appendChild(ui.el('i', '', SUIT[s] + '\ufe0e'));
    return d;
  }
  function bestFive(cards) { // which five of the seven made the hand
    var top = Engine.evaluate(cards), n = cards.length;
    for (var i = 0; i < n; i++) for (var j = i + 1; j < n; j++) {
      var five = cards.filter(function (_, k) { return k !== i && k !== j; });
      if (Engine.cmp(Engine.evaluate(five), top) === 0) return five;
    }
    return cards;
  }
  var snd = {
    chip: function () { for (var i = 0; i < 4; i++) ui.tone(2000 + Math.random() * 1100, 0.035, i * 0.045, 'square', 0.02); },
    sweep: function () { for (var i = 0; i < 8; i++) ui.tone(1800 + Math.random() * 1500, 0.03, i * 0.035, 'square', 0.016); },
    check: function () { ui.tone(170, 0.07, 0, 'sine', 0.13); ui.tone(170, 0.07, 0.11, 'sine', 0.13); },
    fold: function () { ui.noise(0.08, 0, 1700, 0.12); },
    card: function () { ui.noise(0.06, 0, 3200, 0.16); },
    tick: function () { ui.tone(880, 0.04, 0, 'sine', 0.06); }
  };

  /* ---------- the game on the table ---------- */
  var G = null; // {table, mesh, room (with friends) or solo (without), timers}
  function begin(g) {
    end();
    G = g; U = fresh(); arriving = true;
    g.timers = [setInterval(beat, 200)];
    if (g.solo) g.timers.push(setInterval(function () { if (document.visibilityState !== 'hidden') g.table.tick(); }, 100));
    awake();
  }
  function end() {
    if (!G) return;
    G.timers.forEach(clearInterval);
    if (G.solo) G.table.save();
    G = null; U = fresh(); stopClock(); Fx.clear(); lower();
    if (lock) { lock.release().catch(function () {}); lock = null; }
  }
  var lock = null;
  function awake() { if (G && navigator.wakeLock && document.visibilityState === 'visible') navigator.wakeLock.request('screen').then(function (w) { if (G) lock = w; else w.release(); }).catch(function () {}); }
  document.addEventListener('visibilitychange', function () { awake(); if (arriving) soon(); else if (up && document.visibilityState === 'visible') deep.play(); });
  window.addEventListener('resize', function () { soon(); clearTimeout(fitting); fitting = setTimeout(fit, 120); });

  /* On your own: the same table with the computer in the other seats and no network. */
  function solo(cfg) { // no cfg: carry on with the saved game
    var t = new Solo({
      me: { id: 'me', name: ui.lobby.name() || 'You' }, now: Date.now, rand: Math.random, pick: fair,
      store: { get: function (k) { return ui.get('solo.' + k); }, set: function (k, v) { ui.set('solo.' + k, v); } },
      onChange: soon, onEvent: function (k, d) { if (k === 'finished') skipped(); else heardFrom(k, d); }
    }), ok = true;
    if (cfg) t.create(cfg, cfg.n, cfg.level);
    else try { ok = t.resume(); } catch (e) { ok = false; }
    if (!ok) { ui.set('solo.chain', null); return ui.home(); }
    begin({ solo: true, table: t, mesh: Solo.mesh });
    ui.play('solo'); render();
  }
  function savedSolo() {
    try {
      var c = ui.get('solo.chain'), S = c && c.v === 1 && c.S;
      if (!S || Engine.champion(S) >= 0) return null;
      return { title: 'Against the computer', note: (S.cfg.tour ? 'Tournament' : 'Cash game') + ', hand ' + Math.max(1, S.hn) + ' · ' + money(S.members[Engine.indexOfId(S, 'me')].stack) + ' chips' };
    } catch (e) { return null; } // not something this version can read
  }
  function fair(n) { // an even-handed whole number below n
    var a = new Uint32Array(1), top = Math.floor(4294967296 / n) * n;
    do crypto.getRandomValues(a); while (a[0] >= top);
    return a[0] % n;
  }
  function skipped() { var l = U.log; U = fresh(); U.log = l; render(); results(); } // jump straight to the end of a tournament
  function heardFrom(k, d) {
    if (k === 'error') console.warn('table', d);
    if (!G) return;
    if (k === 'cheat') ui.toast(nameOf(d.m) + '’s phone sent something that doesn’t add up. It was ignored.');
    if (k === 'chat' && MOODS[d.d]) { var S = G.table.S(), s = S && U.seats[Engine.indexOfId(S, d.id)]; if (s) { var p = ui.el('div', 'pop', MOODS[d.d]); s.root.appendChild(p); setTimeout(function () { p.remove(); }, 2400); } }
  }

  /* ---------- the table in three dimensions ----------
     table3d.js draws the felt, the chips and the cards behind the page. The names, numbers and
     buttons are the same ones the flat table has, moved to match. The flat table is for phones
     that can't manage it, and for anyone who'd rather. */
  var deep = null, up = false, arriving = false, fitting = 0, lost = 0, lostAt = 0, view = null, LABELS = {};
  function able() { // drawn by the graphics chip, and not already found to be too slow
    if (ui.get('slow')) return false;
    try { var g = document.createElement('canvas').getContext('webgl2'), e = g.getExtension('WEBGL_debug_renderer_info'), name = String(g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER)), x = g.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); return !/swiftshader|llvmpipe|software|basic render/i.test(name); } catch (e) { return false; }
  }
  function wanted() { var f = ui.get('flat'); return f === null ? able() : !f; }
  function space() { // what the page leaves for the table
    var a = $('.area').getBoundingClientRect(), d = $('#acts').getBoundingClientRect(), h = $('#hole').getBoundingClientRect(), g = $('#game'), w = (h.width - 7) / 2, B = $('#bet'), b; LABELS = { top: a.top, w: g.clientWidth };
    B.style.display = 'block'; b = B.getBoundingClientRect(); B.style.display = '';
    if (h.width) space.hole = [0, 1].map(function (j) { return { x: h.left + w / 2 + j * (w + 3), y: h.top + h.height / 2, w: w }; });
    return { w: g.clientWidth, h: g.clientHeight, near: d.top - 6, top: a.top, bet: { x: b.left, y: b.top, r: b.right }, open: window.innerWidth < 760 ? 40 : 54, hole: space.hole || [{ x: 60, y: d.top - 60, w: 70 }, { x: 133, y: d.top - 60, w: 70 }] };
  }
  function raise(secs) { // put it up, flying in from above
    if (!wanted()) return lower();
    try {
      if (!window.THREE) document.head.appendChild(ui.el('script', '', $('#src-three').textContent)); // only now: it's a lot to read for someone on the flat table
      if (!deep) {
        var c = ui.el('canvas'); c.id = 'deep'; c.setAttribute('aria-hidden', 'true'); $('#game').insertBefore(c, $('.area'));
        deep = Table3D(c, { space: space, place: place, calm: window.matchMedia('(prefers-reduced-motion: reduce)').matches, landed: function () { $('#game').classList.remove('arriving'); },
          slow: function () { ui.set('slow', true); if (ui.get('flat') === null) { lower(); soon(); ui.toast('The 3D table was too slow here, so this is the flat one'); } },
          lost: function () { scrap(); if (Date.now() - lostAt > 60000) lost = 0; lostAt = Date.now(); if (++lost < 4) arriving = true; soon(); } }); // phones take the graphics away from an app in the background
      } else deep.size();
      up = true; deep.clear(); $('#game').classList.add('deep', 'arriving'); Fx.still(true); deep.play(); deep.enter(secs);
    } catch (e) { console.warn('3D table', e); scrap(); }
  }
  function lower() { if (deep) { deep.rest(); deep.clear(); } up = false; $('#game').classList.remove('deep', 'arriving'); Fx.still(false); [$('#pot'), $('#say')].forEach(function (e) { e.style.translate = ''; e.at = ''; }); Object.keys(U.seats).forEach(function (k) { var s = U.seats[k]; [s.root, s.tag].forEach(function (e) { e.style.translate = ''; e.at = ''; }); }); }
  function scrap() { var d = deep, c = $('canvas#deep'); lower(); deep = null; if (d) try { d.stop(); } catch (e) {} if (c) c.remove(); }
  function fit() { var e = document.activeElement; if (up && !(e && /INPUT/.test(e.tagName))) deep.size(); } // a keyboard coming up is no reason to move the table
  function lay(e, x, y) { var at = Math.round(x * 2) / 2 + ',' + Math.round(y * 2) / 2; if (e.at === at) return; e.at = at; at = at.split(','); e.style.translate = 'calc(' + at[0] + 'px - 50%) ' + at[1] + 'px'; }
  function place(p) { // move the labels to where the table now has them, keeping names on the screen
    Object.keys(p.seats).forEach(function (k) {
      var s = U.seats[k], q = p.seats[k]; if (!s) return; var w = (s.half || 36) + 4, x = Math.max(w, Math.min(LABELS.w - w, q.x)), b = s.quiet ? q.quiet : q.bet, m = s.tagged || 20, t = Math.max(m, Math.min(LABELS.w - m, b[0])), beside = w + m - 6;
      if (Math.abs(b[1] + 11 - q.y - 19) < 31 && Math.abs(t - x) < beside) t = x + (t < x ? -beside : beside); // never over the name
      lay(s.root, x, q.y - LABELS.top); if (!s.tag.hidden) lay(s.tag, t - x, b[1] - q.y);
    });
    lay($('#pot'), p.pot[0], p.pot[1] - LABELS.top); lay($('#say'), p.say[0], p.say[1] - LABELS.top);
  }
  function measure() { if (up) Object.keys(U.seats).forEach(function (k) { var s = U.seats[k]; s.half = s.plate.offsetWidth / 2; s.tagged = s.tag.hidden ? 0 : s.tag.offsetWidth / 2 + 4; }); }
  (function () { // drag the table to look around it
    var A = $('.area'), at = null, stop = function (e) { if (at && e.pointerId === at.id) { at = null; if (up) deep.drop(); } };
    A.addEventListener('pointerdown', function (e) { if (!up || at || e.target.closest('button')) return; at = { id: e.pointerId, x: e.clientX, y: e.clientY }; try { A.setPointerCapture(e.pointerId); } catch (x) {} });
    A.addEventListener('pointermove', function (e) { if (!at || e.pointerId !== at.id || !up) return; deep.drag(e.clientX - at.x, e.clientY - at.y); at.x = e.clientX; at.y = e.clientY; });
    A.addEventListener('pointerup', stop); A.addEventListener('pointercancel', stop);
    $('#game').addEventListener('pointerdown', function () { if (up) deep.hurry(); });
    $('#game').addEventListener('pointermove', function (e) { if (up && !at && e.pointerType === 'mouse') deep.glance(e.clientX / window.innerWidth * 2 - 1, e.clientY / window.innerHeight * 2 - 1); });
  })();

  /* ---------- rendering ---------- */
  var U = fresh(), queued = false;
  function fresh() { $('#seats').textContent = ''; return { seats: {}, sig: {}, bd: { hid: null, n: 0, at: 0 }, last: '', turn: '', log: [], raise: null, first: true, bets: {}, placed: {}, crown: '', bb: 0, settled: false, dealt: null, dealUntil: 0, paid: null, street: '', slow: 0, cued: null, acted: Date.now(), over: 0, told: false, plan: null, auto: 0, tap: 0 }; }
  function soon() { if (!queued) { queued = true; requestAnimationFrame(function () { queued = false; render(); }); setTimeout(function () { if (queued) { queued = false; render(); } }, 300); } }
  function changed(k, v) { v = JSON.stringify(v); if (U.sig[k] === v) return false; U.sig[k] = v; return true; }
  function nameOf(m) { var S = G.table.S(); return m === G.table.mid() ? 'You' : S.members[m] ? S.members[m].name : 'Someone'; }
  function verb(m, a, b) { return m === G.table.mid() ? a : b; }
  function note(t, head) { U.log.push([t, head]); if (U.log.length > 160) U.log.shift(); }

  function render() {
    if (!G) return;
    var t = G.table, S = t.S(), me = t.mine();
    if (!S || !me) return;
    if (arriving && document.visibilityState === 'visible' && $('#game').offsetWidth) { arriving = false; raise(S.hn > 1 ? 2.6 : 3.4); }
    var h = S.hand, live = Engine.live(S), mine = t.mid();

    /* The board turns over street by street, even when an all-in opens it at once. */
    var board = t.board(), bd = U.bd, now = Date.now();
    if (!h || bd.hid !== h.id) { U.bd = bd = { hid: h && h.id, n: U.first ? board.length : 0, at: 0 }; if (h && !U.first) { note('Hand ' + h.n, 1); snd.card(); } }
    var street = h ? h.id + h.phase : '';
    if (street !== U.street) { U.street = street; if (!U.first) bd.at = Math.max(bd.at, now + 420); } // let the bets reach the pot first
    if (bd.n < board.length && now < bd.at) setTimeout(soon, bd.at - now + 20);
    if (bd.n < board.length && now >= bd.at) {
      bd.n = bd.n < 3 ? 3 : bd.n + 1; bd.at = now + (h.phase === 'show' || h.phase === 'done' ? 1300 : 500); snd.card();
      note(['', '', '', 'Flop ', 'Turn ', 'River '][bd.n] + board.slice(bd.n === 3 ? 0 : bd.n - 1, bd.n).map(faceText).join(' '));
      if (bd.n < board.length) setTimeout(soon, 1320); else if (h.phase === 'done') setTimeout(soon, 900);
    }
    var settled = h && h.phase === 'done' && (h.res.t !== 'show' || (bd.n === board.length && now >= bd.at - 500));
    if (h && h.phase === 'done' && !settled) setTimeout(soon, 500);
    U.settled = !!settled;
    heard(S, h, settled);
    news(S, h, settled);

    var bl = h ? [h.sb, h.bb] : Engine.blindsFor(S, Math.max(1, S.hn));
    ui.top(S.hn ? 'Hand ' + S.hn : S.cfg.tour ? 'Tournament' : 'Cash game', (window.innerWidth < 350 ? '' : 'Blinds ') + short(bl[0]) + '/' + short(bl[1]) + (S.hn && !S.run ? ' · paused' : S.run && !over(S) && Engine.blindsFor(S, Math.max(1, S.hn) + S.cfg.up)[1] > bl[1] ? ' · up in ' + (S.cfg.up - (Math.max(1, S.hn) - 1) % S.cfg.up) : ''));
    var win = settled && h.res.win ? h.res.win : [], shown = Object.assign({}, t.peek(), t.shown()), hot = [];
    if (settled && h.res.t === 'show') win.forEach(function (w) { hot = hot.concat(bestFive(h.res.b.concat(h.res.c[w[0]]))); });

    var potNow = h && !settled ? Engine.pot(S) : 0;
    if (h && h.phase === 'deal') potNow = 0;
    view = { hand: h ? h.id : '', start: S.cfg.stack, small: bl[0], btn: null, turn: live && h.turn >= 0 ? h.r[h.turn].m : null, pot: potNow, board: board.slice(0, bd.n), hot: hot, win: win.map(function (w) { return [h.r[w[0]].m, w[1]]; }), mine: null, folded: false,
      drama: !!h && !settled && (h.phase === 'show' || (h.phase === 'done' && h.res.t === 'show')), dealt: h ? h.r.length : 2, order: 0, seats: [] };
    chipsMove(S, h, settled, win);
    $('#pot').style.visibility = potNow ? '' : 'hidden'; $('#pot').setAttribute('aria-label', 'Pot ' + money(potNow));
    if (potNow) { Fx.count($('#pot b'), potNow, money); if (changed('pile', potNow)) $('#pot').firstChild.replaceWith(Fx.stack(potNow, 6)); }
    else $('#pot b')._to = 0;
    if (changed('board', [h && h.id, bd.n, hot, !!h])) {
      var B = $('#board'), had = B.dataset.h === (h && h.id) ? Number(B.dataset.n) : 0, fresh5 = []; B.textContent = ''; B.dataset.h = h ? h.id : ''; B.dataset.n = bd.n;
      if (h) for (var i = 0; i < 5; i++) {
        if (i >= bd.n) { B.appendChild(ui.el('div', 'slot')); continue; }
        var c = card(board[i], hot.length ? (hot.indexOf(board[i]) >= 0 ? 'hot' : 'dull') : ''); c.style.setProperty('--w', 'var(--cw)');
        B.appendChild(c);
        if (i >= had && !U.first) fresh5.push(c);
      }
      fresh5.forEach(function (c, k) { Fx.bring(c, dealer(S), { flip: 1, spin: -120, scale: 0.6, ms: 620, delay: k * 110 }); });
    }
    renderSay(S, h, settled, win);
    renderSeats(S, h, settled, win, shown, hot);
    renderMine(S, h, settled, hot);
    renderActs(S, h, live, me, mine);
    measure(); if (up) { deep.show(view); }
    U.first = false;
  }
  function faceText(c) { var r = Engine.rankOf(c); return (r === 8 ? '10' : Engine.RANKS[r]) + SUIT[Engine.suitOf(c)]; }

  /* Cards come from whoever has the button. */
  function dealer(S) { var k = -1; S.members.forEach(function (m, i) { if (!m.left && m.seat === S.btn) k = i; }); return Fx.box(k >= 0 && U.seats[k] ? U.seats[k].av : $('#pot')); }
  /* Compare the bets on the table with what was there last time, and move the difference. */
  function chipsMove(S, h, settled, win) {
    var was = U.bets, now = {}, live = Engine.live(S), pot = Fx.box($('#pot')), at = function (m) { var s = U.seats[m]; return s && (Fx.box(s.tag.hidden ? null : s.tag) || Fx.box(s.av)); };
    if (h && h.phase !== 'deal') h.r.forEach(function (p) { now[p.m] = { tot: p.tot, bet: live ? p.bet : 0 }; });
    var same = h && was.id === h.id;
    if (!U.first && h && h.phase !== 'deal') {
      var swept = 0, late = 0;
      h.r.forEach(function (p) {
        var a = same && was.r[p.m] || { tot: 0, bet: 0 }, n = now[p.m], s = U.seats[p.m];
        if (!s) return;
        if (n.tot > a.tot) { // new chips from the player: to their spot, or straight in if that closed the round
          if (n.bet) { var from = Fx.box(s.av); requestAnimationFrame(function () { Fx.toss(n.tot - a.tot, from, at(p.m)); }); }
          else { Fx.toss(n.tot - a.tot, Fx.box(s.av), pot); late = 1; }
        }
        if (a.bet && !n.bet) { swept += a.bet; Fx.toss(a.bet, at(p.m), pot, { delay: late * 120, most: 5 }); }
      });
      if (swept || late) snd.sweep();
    }
    U.bets = { id: h && h.id, r: now };
    if (settled && U.paid !== h.id) {
      U.paid = h.id;
      if (!U.first && h.res.t !== 'void') win.forEach(function (w) {
        var m = h.r[w[0]].m;
        setTimeout(function () { var s = U.seats[m]; if (!G || !s) return; var to = Fx.box(s.av); Fx.toss(w[1], pot, to, { most: 12 }); snd.sweep(); }, 380);
      });
    }
  }

  /* What just happened? Turn changes in the agreed state into sound and history. */
  function heard(S, h, settled) {
    var l = h && h.last, k = l ? h.id + h.ai : '';
    if (l && k !== U.last) {
      if (!U.first) {
        var m = h.r[l[0]].m, who = nameOf(m), y = m === G.table.mid();
        note(who + ' ' + (l[1] === 'fold' ? (y ? 'fold' : 'folds') : l[1] === 'check' ? (y ? 'check' : 'checks') : l[1] === 'call' ? (y ? 'call ' : 'calls ') + money(l[2]) : l[1] === 'bet' ? (y ? 'bet ' : 'bets ') + money(l[2]) : (y ? 'raise to ' : 'raises to ') + money(l[2])) + (h.r[l[0]].ai ? ', all in' : '') + (l[3] ? ' (out of time)' : ''));
        snd[l[1] === 'fold' ? 'fold' : l[1] === 'check' ? 'check' : 'chip']();
      }
      U.last = k;
    }
    if (settled && U.done !== h.id) {
      U.done = h.id;
      if (!U.first) {
        (h.res.win || []).forEach(function (w) { note(nameOf(h.r[w[0]].m) + ' ' + verb(h.r[w[0]].m, 'win ', 'wins ') + money(w[1]) + (h.res.c ? ' with ' + Engine.describe(Engine.evaluate(h.res.b.concat(h.res.c[w[0]]))).toLowerCase() : '')); });
        if (h.res.t === 'void') note('Hand cancelled, bets returned');
        if ((h.res.win || []).some(function (w) { return h.r[w[0]].m === G.table.mid(); })) ui.sound('win');
      }
    }
    var tk = h && h.turn >= 0 ? h.id + h.ai : '';
    if (tk !== U.turn) { U.turn = tk; U.raise = null; if (tk && h.r[h.turn].m === G.table.mid() && !planned(S, h)) yourTurn(h); }
  }
  /* The big "Your turn" is for when you may have looked away: the start of a hand, or after a
     wait. In the thick of a hand the sound is enough. */
  function yourTurn(h) {
    var waited = Date.now() - U.acted;
    if (waited > 10000 || (U.cued !== h.id && waited > 3000)) ui.cue(); else ui.sound('turn');
    U.cued = h.id;
  }

  function renderSay(S, h, settled, win) {
    var t = G.table, big = '', small = '', cls = '', riffle = false;
    if (!h || h.phase !== 'deal') U.slow = 0;
    if (!h) { big = S.run ? 'Dealing in…' : 'Getting ready…'; }
    else if (h.phase === 'deal') {
      if (!U.slow) U.slow = Date.now();
      if (Date.now() - U.slow > 700) { big = 'Shuffling'; riffle = true; } else setTimeout(soon, 720); // usually ready before anyone could notice
    } else if (settled) {
      if (h.res.t === 'void') { big = 'Hand cancelled'; small = 'Too few players left to finish it. Bets returned.'; if (h.res.why === 'drop' || h.res.why === 'left' || h.res.why === 'stall') small = 'Someone dropped during the deal. Dealing again.'; }
      else {
        cls = 'win'; big = win.map(function (w) { var m = h.r[w[0]].m; return nameOf(m) + ' ' + verb(m, 'win ', 'wins ') + money(w[1]); }).join(', ');
        if (h.res.c && win.length) small = Engine.describe(Engine.evaluate(h.res.b.concat(h.res.c[win[0][0]])));
      }
      if (over(S)) { big = nameOf(winner(S)) + ' ' + verb(winner(S), 'win', 'wins') + (S.cfg.tour ? ' the tournament' : ' the game'); cls = 'win'; }
      else if (!S.run) small = 'Dealing is paused';
    } else if (h.phase === 'show') { big = t.board().length < 5 ? 'All in' : 'Showdown'; if (Engine.helpers(S) < Engine.threshold(S)) small = 'Waiting for a player to return'; }
    if (!changed('say', [big, small, cls, riffle])) return;
    var B = $('#say'); B.className = cls; B.textContent = '';
    if (big) B.appendChild(ui.el('div', '', big)); if (small) B.appendChild(ui.el('small', '', small));
    if (riffle) { var d = ui.el('div', 'riffle'); for (var i = 0; i < 3; i++) d.appendChild(card(null)); B.insertBefore(d, B.firstChild); }
  }

  /* Phone layouts by number of opponents, clockwise from your left, arranged to
     keep every seat clear of the five board cards. */
  var TALL = [[], [[50, 12]], [[21, 18], [79, 18]], [[14, 57], [50, 11], [86, 57]], [[14, 57], [22, 17], [78, 17], [86, 57]],
    [[14, 57], [18, 17], [50, 10], [82, 17], [86, 57]], [[15, 78], [13, 56], [22, 17], [78, 17], [87, 56], [85, 78]],
    [[15, 78], [13, 56], [16, 17], [50, 10], [84, 17], [87, 56], [85, 78]]];
  // Short phones: the side seats go below the board
  var SHORT = [[], [[50, 14]], [[21, 15], [79, 15]], [[12, 67], [50, 14], [88, 67]], [[12, 67], [21, 15], [79, 15], [88, 67]],
    [[12, 67], [15, 16], [50, 13], [85, 16], [88, 67]], [[12, 82], [11, 58], [21, 15], [79, 15], [89, 58], [88, 82]],
    [[12, 82], [11, 58], [14, 15], [50, 12], [86, 15], [89, 58], [88, 82]]];
  function squat() { return window.innerWidth < 760 && window.innerHeight <= 740; }
  function spot(i, n) { // seat i of n, clockwise from the bottom
    if (!i) return [50, 85];
    if (window.innerWidth < 760) return (squat() ? SHORT : TALL)[n - 1][i - 1];
    var a = (90 + (360 * i) / n) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), e = 0.8;
    return [50 + Math.sign(c) * Math.pow(Math.abs(c), e) * 42, 47 + Math.sign(s) * Math.pow(Math.abs(s), e) * (s > 0 ? 38 : 35)];
  }
  function ring() {
    var N = 'http://www.w3.org/2000/svg', v = document.createElementNS(N, 'svg'); v.setAttribute('viewBox', '0 0 40 40'); v.setAttribute('class', 'ring');
    ['bg', 'fg'].forEach(function (c) { var o = document.createElementNS(N, 'circle'); o.setAttribute('cx', 20); o.setAttribute('cy', 20); o.setAttribute('r', 18); o.setAttribute('pathLength', 100); o.setAttribute('class', c); v.appendChild(o); });
    return v;
  }
  function renderSeats(S, h, settled, win, shown, hot) {
    var t = G.table, mine = t.mid(), here = [], i;
    S.members.forEach(function (m, k) { if (!m.left) here.push(k); });
    here.sort(function (a, b) { return S.members[a].seat - S.members[b].seat; });
    var at = here.indexOf(mine); here = here.slice(at).concat(here.slice(0, at));
    Object.keys(U.seats).forEach(function (k) { if (here.indexOf(Number(k)) < 0) { U.seats[k].root.remove(); delete U.seats[k]; } });
    var revealing = h && h.phase === 'done' && !settled && h.res.t === 'show';
    here.forEach(function (k, pos) {
      var m = S.members[k], s = U.seats[k], ri = Engine.rosterIdx(S, k), r = ri >= 0 ? h.r[ri] : null, live = Engine.live(S);
      if (!s) {
        s = U.seats[k] = { root: ui.el('div', 'seat') };
        s.cards = ui.el('div', 'cards'); s.av = ui.el('div', 'av'); s.net = ui.el('span', 'net'); s.btn = ui.el('span', 'btnchip', 'D');
        s.plate = ui.el('div', 'plate'); s.nm = ui.el('div', 'nm'); s.st = ui.el('div', 'st'); s.tag = ui.el('div', 'tag');
        s.ring = ring(); s.av.append(s.ring, s.net, s.btn); s.plate.append(s.nm, s.st); s.root.append(s.cards, s.av, s.plate, s.tag);
        $('#seats').appendChild(s.root);
      }
      var xy = spot(pos, here.length);
      s.root.style.left = up ? '' : xy[0] + '%'; s.root.style.top = up ? '' : xy[1] + '%';
      var stack = m.stack, w = win.filter(function (x) { return x[0] === ri; })[0];
      if (revealing && r) (h.res.win.concat(h.res.back || [])).forEach(function (x) { if (x[0] === ri) stack -= x[1]; }); // no spoilers
      if (s.name !== m.name) { s.name = m.name; if (s.face) s.face.remove(); s.av.appendChild(s.face = ui.avatar(m.name, k)); }
      s.nm.textContent = k === mine ? 'You' : m.name;
      var named = settled && r && h.res.c && h.res.c[ri];
      if (named) { s.st._to = undefined; s.st._run = (s.st._run || 0) + 1; s.st.textContent = Engine.describe(Engine.evaluate(h.res.b.concat(h.res.c[ri]))).split(',')[0]; }
      else Fx.count(s.st, stack, money, w && s.st._to !== undefined && !U.first ? 800 : 0);
      s.st.classList.toggle('hand', !!named);
      s.btn.hidden = !h || S.btn !== m.seat;
      if (k === mine) s.net.hidden = true; else light(s.net, m);
      s.root.className = 'seat' + (k === mine ? ' me' : '') + (k === mine || xy[1] < 40 && Math.abs(xy[0] - 50) > 1 ? '' : xy[0] < 51 ? ' inr' : ' inl') + (live && h.turn === ri && ri >= 0 ? ' turn' : '') + (w ? ' won' : '') + ((r && r.f) || !r && h || !m.on ? ' out' : '');
      var tag = '', tc = 'tag';
      if (!m.on) { tag = 'Away'; tc += ' quiet'; }
      else if (r && live && r.f) { tag = 'Folded'; tc += ' quiet fold'; }
      else if (r && live && r.bet > 0) { tag = (r.ai ? 'All in ' : '') + money(r.bet); tc += ' bet'; }
      else if (r && live && r.ai) tag = 'All in';
      else if (r && live && r.ac && h.turn >= 0) { tag = 'Check'; tc += ' quiet'; }
      else if (m.place && !revealing) { tag = ui.ordinal(m.place); tc += m.place === 1 ? ' bet' : ' quiet'; }
      else if (m.sit) { tag = S.cfg.tour ? 'Idle' : 'Sitting out'; tc += ' quiet'; }
      else if (m.stack === 0 && !live && !revealing) { tag = 'Out of chips'; tc += ' quiet'; }
      s.tag.className = tc; s.tag.hidden = !tag; s.quiet = /quiet/.test(tc) && k !== mine; if (s.btn.hidden === false) view.btn = k;
      if (s.said !== tag) { s.said = tag; s.tag.textContent = ''; if (/bet/.test(tc) && r && r.bet) s.tag.appendChild(Fx.stack(r.bet, 4)); s.tag.append(tag); if (tag && !U.first) Fx.pop(s.tag); }
      var cs = r && !r.f && h.phase !== 'deal' && k !== mine ? (shown[ri] || (h.phase === 'done' && h.res.t !== 'show' ? null : [null, null])) : null;
      view.pot -= live && r ? r.bet : 0;
      view.seats.push({ k: k, tint: s.face.style.backgroundColor, stack: stack, bet: live && r ? r.bet : 0, cards: cs, order: Math.max(0, ri), turn: live && ri >= 0 && h.turn === ri, won: !!w, folded: !!(r && r.f), out: !r && !!h || !m.on, gone: m.place > 1 && !revealing && !(live && r) });
      if (changed('c' + k, [cs, hot])) {
        var before = s.had, open = !!cs && cs[0] !== null, deal = cs && !open && !before && !U.first;
        if (before && !cs && r && r.f && live) Fx.muck(s.cards.children, Fx.box($('#pot')));
        s.had = !cs ? '' : open ? 'open' : 'back';
        s.cards.textContent = ''; s.cards.className = 'cards' + (open ? ' show' : '');
        (cs || []).forEach(function (c) { s.cards.appendChild(card(c, c !== null && hot.length ? (hot.indexOf(c) >= 0 ? 'hot' : 'dull') : '')); });
        Array.from(s.cards.children).forEach(function (d, j) {
          if (deal) Fx.bring(d, dealer(S), { spin: 260, scale: 1.1, ms: 420, delay: dealDelay(h, ri, j) });
          else if (open && before !== 'open' && !U.first) Fx.bring(d, null, { flip: 1, ms: 520, delay: j * 120 });
        });
      }
    });
  }

  function dealDelay(h, ri, j) { var n = h.r.length; return (j * n + ri) * Math.min(75, 760 / (2 * n)); }
  function renderMine(S, h, settled, hot) {
    var t = G.table, i = t.seat(), X = t.X, r = i >= 0 ? h.r[i] : null, dealt = r && h.phase !== 'deal', cs = dealt ? (X && X.hole) || (t.shown()[i]) || [null, null] : [];
    if (h && h.phase === 'done' && h.res.t === 'void') cs = [];
    var arriving = cs.length && U.dealt !== h.id && !U.first && Fx.on(), H = $('#hole');
    if (cs.length && U.dealt !== h.id) { U.dealt = h.id; if (arriving) { ui.buzz([10, 90, 10]); U.dealUntil = Date.now() + dealDelay(h, i, 1) + 400; setTimeout(soon, U.dealUntil - Date.now() + 10); for (var q = 0; q < Math.min(8, h.r.length * 2); q++) setTimeout(snd.card, q * 80); } }
    if (cs.length && Date.now() < U.dealUntil) cs = [null, null]; // they land face down, then turn over
    view.mine = cs.length ? cs : null; view.folded = !!(r && r.f); view.order = Math.max(0, i);
    if (changed('hole', [cs, h && h.id, hot])) {
      var was = H.dataset.up === (h && h.id);
      H.textContent = '';
      cs.forEach(function (c, k) { H.appendChild(card(c, c !== null && hot.length ? (hot.indexOf(c) >= 0 ? 'hot' : 'dull') : '')); });
      Array.from(H.children).forEach(function (d, k) {
        if (arriving) Fx.bring(d, dealer(S), { spin: 260, scale: 0.5, ms: 440, delay: dealDelay(h, i, k) });
        else if (cs[k] !== null && !was && !U.first) Fx.bring(d, null, { flip: 1, ms: 460, delay: k * 90 });
      });
      H.dataset.up = cs.length && cs[0] !== null ? h.id : '';
    }
    $('#hole').classList.toggle('folded', !!(r && r.f));
    var b = t.board().slice(0, U.bd.n), txt = '', sub = '';
    if (cs.length && cs[0] !== null) { var hi = cs.slice().sort(function (x, y) { return Engine.rankOf(y) - Engine.rankOf(x); }); txt = b.length ? Engine.describe(Engine.evaluate(b.concat(cs))) : Engine.rankOf(cs[0]) === Engine.rankOf(cs[1]) ? Engine.describe(Engine.evaluate(cs)) : faceText(hi[0]) + ' ' + faceText(hi[1]) + (Engine.suitOf(cs[0]) === Engine.suitOf(cs[1]) ? ' suited' : ''); }
    if (r && r.f) { txt = 'Folded'; sub = ''; }
    var out = t.mine(); if (S.cfg.tour && out && out.place && (U.settled || !r)) txt = 'You finished ' + ui.ordinal(out.place);
    document.querySelector('.mine').classList.toggle('out', !cs.length && Engine.out(S, t.mid()));
    if (changed('hint', [txt, sub])) { var K = $('#hint'); K.textContent = ''; if (txt) K.appendChild(ui.el('b', '', txt)); if (sub) K.append(sub); }
  }

  /* Choosing ahead: while others play, pick what to do and it's done when your turn comes.
     Check, or a call at a stated price, only stands while the price does. */
  function owed(S, h) { var p = h.r[G.table.seat()]; return p ? Math.min(Math.max(0, h.cur - p.bet), S.members[p.m].stack) : 0; }
  function planned(S, h) { var p = U.plan; if (p && (!h || p.id !== h.id || (p.k === 'match' && p.at !== owed(S, h)))) U.plan = p = null; return p; }
  function choose(k) {
    var S = G.table.S(), h = S.hand; if (Date.now() - U.tap < 400) return; // the end of a double tap
    U.plan = U.plan && U.plan.k === k ? null : { k: k, id: h.id, at: owed(S, h) }; render();
  }
  function carryOut() { // a moment's pause, so everyone can follow
    var t = G.table, u = U;
    if (!u.auto) u.auto = setTimeout(function () {
      u.auto = 0; if (!G || G.table !== t || U !== u) return;
      var S = t.S(), i = t.seat(), o = Engine.options(S, i), p = planned(S, S.hand); u.plan = null;
      if (p && o && !t.pendingAct(i)) act(o.check ? 'check' : p.k === 'pass' ? 'fold' : 'call');
      u.tap = 0;
      render();
    }, 350);
  }
  function choices(S, h) {
    var n = owed(S, h), all = n >= S.members[G.table.mid()].stack;
    return [['pass', n ? 'Fold' : 'Check / fold'], ['match', !n ? 'Check' : (all ? 'All in ' : 'Call ') + money(n)]].concat(all ? [] : [['any', 'Call any']]);
  }

  function renderActs(S, h, live, me) {
    var t = G.table, i = t.seat(), o = live && h.turn === i && i >= 0 ? Engine.options(S, i) : null, sent = o && t.pendingAct(i), plan = planned(S, h), A = $('#acts'), gone = G.solo ? -1 : Friends.absent(S), k;
    if (o && !sent && !plan) k = ['turn', h.id, h.ai];
    else if (sent) k = ['wait', 'Sending…'];
    else if (t.rush === 'all') k = ['wait', 'Playing it out…'];
    else if (me.left) k = ['wait', 'You’re out of this one.'];
    else if (me.stack === 0 && !(live && i >= 0) && S.cfg.rebuy && (live || U.settled)) k = ['rebuy', !!t.pending('rebuy')];
    else if (me.sit) k = ['sit', !!t.pending('sit')];
    else if (over(S) && U.settled) k = ['over', !!t.pending('reset')];
    else if (!G.solo && Friends.seated(S).length < 2) k = ['alone'];
    else if (!S.run && !live) k = S.hn ? ['paused', !!t.pending('run')] : ['wait', 'Getting the next game ready…'];
    else if (live && h.turn >= 0 && i >= 0 && !h.r[i].f && !h.r[i].ai && (!o || plan)) { k = ['plan', choices(S, h), plan && plan.k]; if (o) carryOut(); }
    else if (gone >= 0) k = ['wait', 'Waiting for ' + nameOf(gone)];
    else if (G.solo && S.cfg.tour && me.place && (live || U.settled)) k = ['out', me.place];
    else if (G.solo && live && t.watching()) k = ['next', 'Skip to the next hand'];
    else if (G.solo && !live && h && U.settled) k = ['next', 'Next hand'];
    else k = ['wait', waitingFor(S, h, live, me)];
    var quick = /^\["plan/.test(U.sig.acts);
    if (!changed('acts', k)) return;
    A.textContent = ''; $('#bet').textContent = ''; stopClock();
    $('#dock').classList.toggle('betting', k[0] === 'turn' && o.raise);
    var row = ui.el('div', 'row'), ask = function (kind, d) { return function () { t.request(kind, d); render(); }; };
    if (k[0] === 'turn') {
      var clock = ui.el('div'); clock.id = 'clock'; clock.appendChild(ui.el('i')); A.appendChild(clock);
      row.append(ui.button('Fold', 'ghost', function () {
        if (!o.check) return act('fold');
        ui.ask('Fold this hand?', 'You can check for free.', 'Fold', function () { var n = t.S().hand; if (n && n.id === h.id && n.ai === h.ai) act('fold'); });
      }), ui.button(o.check ? 'Check' : o.allInCall ? 'All in ' + money(o.call) : 'Call ' + money(o.call), 'ghost', function () { act(o.check ? 'check' : 'call'); }));
      if (o.raise) row.appendChild(ui.button('', '', function () { act('raise', U.raise); }));
      row.lastChild.id = 'b-main'; A.appendChild(row);
      if (quick) { row.classList.add('new'); setTimeout(function () { row.classList.remove('new'); }, 400); } // a tap meant for the choices that were just here
      if (o.raise) betSlider($('#bet'), o, h);
    } else if (k[0] === 'rebuy') A.appendChild(ui.button('Buy back in for ' + money(S.cfg.stack), '', ask('rebuy')));
    else if (k[0] === 'sit') A.appendChild(ui.button('I’m back, deal me in', '', ask('sit', { sit: false })));
    else if (k[0] === 'paused') A.appendChild(ui.button('Resume dealing', '', ask('run', { run: true })));
    else if (k[0] === 'alone') A.appendChild(ui.button('Invite friends', '', ui.lobby.invite));
    else if (k[0] === 'next') A.appendChild(ui.button(k[1], 'ghost', function () { t.next(); }));
    else if (k[0] === 'over') { row.append(ui.button('Results', 'ghost', results), ui.button('Play again', '', function () { if (G.solo) ui.setup(); else ui.lobby.again(); })); A.appendChild(row); }
    else if (k[0] === 'out') {
      row.append(ui.button('New game', 'ghost', ui.setup), ui.button('Skip to the result', '', function () { t.finish(); })); A.appendChild(row);
    } else if (k[0] === 'plan') {
      row.className = 'plan'; A.appendChild(row);
      k[1].forEach(function (c) { var b = ui.el('button', '', c[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(c[0] === k[2])); b.onclick = function () { choose(c[0]); }; row.appendChild(b); });
      if (!G.solo) reactions(row);
    } else { A.appendChild(ui.el('div', 'wait', k[1])); if (!G.solo) reactions(A.lastChild); }
    if (k[1] === true) A.querySelectorAll('.btn').forEach(function (b) { b.disabled = true; }); // on its way
  }
  function waitingFor(S, h, live, me) {
    if (live && h.turn >= 0) return nameOf(h.r[h.turn].m) + ' to act';
    if (live || (h && !U.settled)) return ''; // no spoilers
    if (me.place) return 'You finished ' + ui.ordinal(me.place) + '. Watching the rest.';
    if (!me.stack) return 'You’re out. Watching the rest.';
    if (G.solo || Engine.eligible(S).length > 1) return 'Next hand coming up';
    var broke = S.cfg.rebuy ? S.members.filter(function (m) { return m.on && !m.left && !m.stack; })[0] : null;
    return broke ? 'Waiting for ' + broke.name + ' to buy back in' : 'Waiting for another player';
  }
  /* A quick reaction for everyone to see over your seat, while there's nothing else to do. */
  function reactions(box) {
    var open = ui.el('button', 'react', '🙂'); open.type = 'button'; open.setAttribute('aria-label', 'React');
    open.onclick = function () {
      if (box.classList.contains('moods')) { delete U.sig.acts; return render(); }
      box.textContent = ''; box.className = 'moods';
      MOODS.forEach(function (e, i) { var b = ui.el('button', '', e); b.type = 'button'; b.setAttribute('aria-label', 'React ' + e); b.onclick = function () { G.table.say(['x', i, Date.now()]); delete U.sig.acts; render(); }; box.appendChild(b); });
    };
    $('#acts').appendChild(open);
  }

  /* ---------- how it's going ---------- */
  function over(S) { return Friends.over(S); }
  function winner(S) { return S.cfg.tour ? Engine.champion(S) : S.members.findIndex(function (m) { return !m.left && m.stack > 0; }); }
  function news(S, h, settled) {
    if (h && h.bb !== U.bb) { if (U.bb && h.bb > U.bb && h.n > 1) { ui.toast('Blinds are up: ' + money(h.sb) + '/' + money(h.bb)); note('Blinds go up to ' + money(h.sb) + '/' + money(h.bb)); } U.bb = h.bb; }
    if (h && !Engine.live(S) && !settled) return; // no spoilers while the board runs out
    var out = [];
    S.members.forEach(function (m, k) {
      if (!m.place) { delete U.placed[k]; return; }
      if (U.placed[k]) return;
      U.placed[k] = 1; if (U.first) return;
      if (m.place > 1) { out.push(nameOf(k) + ' ' + 'finished ' + ui.ordinal(m.place)); note(out[out.length - 1]); }
      else note(nameOf(k) + ' ' + verb(k, 'win', 'wins') + ' the tournament');
    });
    if (out.length) ui.toast(out.join(', '));
    if (!over(S)) { U.over = 0; U.told = false; } else if (!U.over) U.over = Date.now() - (U.first ? 2500 : 0);
  }
  function results() {
    var S = G.table.S(), w = winner(S), me = G.table.mid(), rows, last;
    if (!over(S)) return;
    U.told = true;
    if (S.cfg.tour) rows = S.members.map(function (m, k) { return { k: k, place: m.place }; }).filter(function (x) { return x.place; });
    else { // cash: nobody kept places, so whoever lost the last hand is second
      last = S.hand ? S.hand.r.map(function (p) { return p.m; }) : [];
      rows = S.members.map(function (m, k) { return { k: k, place: m.left ? 0 : k === w ? 1 : last.indexOf(k) >= 0 ? 2 : 3 }; }).filter(function (x) { return x.place; });
      var seconds = rows.filter(function (x) { return x.place === 2; }).length; rows.forEach(function (x) { if (x.place === 3) x.place = 2 + seconds; });
    }
    rows.sort(function (a, b) { return a.place - b.place; });
    ui.results({ title: w === me ? 'You win!' : nameOf(w) + ' wins', note: ui.count(S.hn, 'hand') + ' played', see: { label: 'See the table' },
      rows: rows.map(function (x) { return { name: nameOf(x.k), place: x.place, win: x.place === 1, me: x.k === me }; }) });
    if (w !== me) ui.sound('lose');
  }

  function label(o, v) { return v >= o.max ? 'All in ' + money(v) : (o.cur ? 'Raise to ' : 'Bet ') + money(v); }
  /* Always there on your turn: drag up to bet more, then tap the button once. The
     scale is gentle near the minimum, so small bets are easy to hit with deep stacks. */
  function betSlider(B, o, h) {
    var track = ui.el('div', 'track'), fill = ui.el('div', 'fill'), thumb = ui.el('div', 'thumb'), num = ui.el('input', 'amt'), after = o.pot + (o.cur - o.bet), span = o.max - o.min;
    var K = Math.max(0.01, Math.min(4.5, Math.log(o.max / Math.max(1, o.min)))), E1 = Math.exp(K) - 1;
    var toVal = function (f) { return o.min + span * (Math.exp(K * f) - 1) / E1; }, toPos = function (v) { return span ? Math.log(1 + (v - o.min) / span * E1) / K : 1; };
    var step = Math.max(1, h.sb);
    var set = function (v, typing) {
      v = Math.max(o.min, Math.min(o.max, Math.round(v) || o.min)); U.raise = v;
      var f = toPos(v); B.style.setProperty('--f', f.toFixed(4)); B.classList.toggle('max', v >= o.max);
      if (!typing) num.value = v;
      track.setAttribute('aria-valuenow', v); track.setAttribute('aria-valuetext', label(o, v));
      var m = $('#b-main'); if (m) m.textContent = label(o, v);
    };
    var snap = function (v) { return v >= o.max - step ? o.max : v <= o.min ? o.min : Math.max(o.min, Math.round(v / step) * step); };
    var drag = function (e) { var r = track.getBoundingClientRect(), pad = 16; set(snap(toVal(Math.max(0, Math.min(1, (r.bottom - pad - e.clientY) / (r.height - 2 * pad)))))); };
    track.tabIndex = 0; track.setAttribute('role', 'slider'); track.setAttribute('aria-label', 'Bet size'); track.setAttribute('aria-orientation', 'vertical'); track.setAttribute('aria-valuemin', o.min); track.setAttribute('aria-valuemax', o.max);
    track.onpointerdown = function (e) { e.preventDefault(); track.focus({ preventScroll: true }); try { track.setPointerCapture(e.pointerId); } catch (x) {} B.classList.add('held'); drag(e); };
    track.onpointermove = function (e) { if (B.classList.contains('held')) drag(e); };
    track.onpointerup = track.onpointercancel = function () { B.classList.remove('held'); };
    track.onkeydown = function (e) { var d = { ArrowUp: h.bb, ArrowRight: h.bb, ArrowDown: -h.bb, ArrowLeft: -h.bb, PageUp: h.bb * 5, PageDown: -h.bb * 5 }[e.key]; if (e.key === 'Home') set(o.min); else if (e.key === 'End') set(o.max); else if (d) set(U.raise + d); else return; e.preventDefault(); };
    num.inputMode = 'numeric'; num.setAttribute('aria-label', 'Bet amount'); num.oninput = function () { set(Number(num.value.replace(/\D/g, '')), true); }; num.onfocus = function () { num.select(); }; num.onblur = function () { set(U.raise); };
    num.onkeydown = function (e) { if (e.key === 'Enter') num.blur(); };
    track.append(fill, thumb);
    var marks = ui.el('div', 'marks'), last = 0;
    [['½ pot', o.cur + after / 2], ['Pot', o.cur + after], ['All in', o.max]].forEach(function (p) {
      var v = p[1] >= o.max ? o.max : Math.round(p[1]), f = toPos(v);
      if (p[0] !== 'All in' && (v <= o.min || f - last < 0.17 || f > 0.83)) return;
      last = f; var b = ui.el('button', '', p[0]); b.style.setProperty('--at', f.toFixed(4)); b.onclick = function () { set(v); }; marks.appendChild(b);
    });
    B.append(num, marks, track); set(U.raise === null ? o.min : U.raise);
  }
  function act(a, to) { if (G.table.act(a, to)) { U.raise = null; U.acted = U.tap = Date.now(); render(); } }

  /* The browser runs the countdown at full frame rate; we only correct it if it drifts. */
  var clocks = {};
  function runClock(name, node, left, lim, frames) {
    var c = clocks[name];
    if (lim === Infinity) { if (c) c.a.cancel(); delete clocks[name]; return; }
    if (c && c.node === node && c.lim === lim && Math.abs((lim - left) - c.a.currentTime) < 350) return;
    if (c && (c.node !== node || c.lim !== lim)) { c.a.cancel(); c = null; }
    if (!c) c = clocks[name] = { node: node, lim: lim, a: node.animate(frames, { duration: lim, fill: 'both' }) };
    c.a.currentTime = lim - left;
    if (c.a.playState !== 'running' && left > 0) c.a.play();
  }
  function stopClock() { if (clocks.bar) { clocks.bar.a.cancel(); delete clocks.bar; } }
  var lastSec = -1;
  function beat() { // five times a second: clocks, connection lights, and when it's time for the results
    if (!G) return;
    var t = G.table, S = t.S(), h = S && S.hand;
    if (!S || !t.mine()) return;
    if (over(S) && U.over && !U.told && Date.now() - U.over > 2800 && !ui.showing) results();
    if (Date.now() - (U.seen || 0) > 1000) {
      U.seen = Date.now();
      if (h && !Engine.live(S)) soon();
      S.members.forEach(function (m, k) { if (U.seats[k] && k !== t.mid()) light(U.seats[k].net, m); });
      if (ui.showing === 'connections') drawLinks();
    }
    if (Engine.live(S) && h.turn >= 0) {
      var lim = t.turnLimit(), left = Math.max(0, t.turnLeft()), f = lim === Infinity ? 1 : left / lim, k = h.r[h.turn].m, s = U.seats[k];
      if (s) runClock('ring', s.ring.lastChild, left, lim, [{ strokeDashoffset: 0 }, { strokeDashoffset: 100 }]);
      if (s) s.av.classList.toggle('low', f < 0.3);
      if (up) deep.timer(f);
      var c = $('#clock');
      if (c) { runClock('bar', c.firstChild, left, lim, [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }]); c.classList.toggle('low', f < 0.3); c.hidden = lim === Infinity; var sec = Math.ceil(left / 1000); if (sec !== lastSec && sec <= 5 && sec > 0 && lim !== Infinity) snd.tick(); lastSec = sec; }
    }
  }
  function light(dot, m) { var late = G.mesh.age(m.id) > 7000; dot.className = 'net' + (!m.on ? ' bad' : late ? ' warn' : ''); dot.hidden = m.on && !late; }

  /* ---------- the menu's extra sheets ---------- */
  function menu() {
    var t = G.table, S = t.S(), me = t.mine(), ask = function (k, d) { return function () { ui.close(); t.request(k, d); }; }, items = [{ label: 'Hand history', go: history }, { label: '3D table', note: up ? 'On' : 'Off', go: function () { ui.close(); ui.set('flat', up); if (!up) ui.set('slow', null); lost = 0; raise(3); U.sig = {}; U.first = true; render(); } }];
    if (G.solo || !me || me.left) return items;
    if (!S.cfg.tour) items.push(me.sit ? { label: 'Deal me back in', go: ask('sit', { sit: false }) } : { label: 'Sit out', note: 'From the next hand', go: ask('sit', { sit: true }) });
    if (S.hn && !over(S)) items.push(S.run ? { label: 'Pause dealing', note: 'For everyone', go: ask('run', { run: false }) } : { label: 'Resume dealing', go: ask('run', { run: true }) });
    return items.concat({ label: 'Connections', go: links });
  }
  function history() {
    ui.sheet(function (s) {
      s.appendChild(ui.el('h2', '', 'Hand history')); var d = ui.el('div', 'log');
      if (!U.log.length) s.appendChild(ui.el('p', '', 'Nothing yet. Hands you see on this phone are listed here.'));
      U.log.forEach(function (l) { d.appendChild(ui.el('div', l[1] ? 'hd' : '', l[0])); }); s.append(d, ui.button('Back to the game', '', ui.close));
      setTimeout(function () { s.scrollTop = s.scrollHeight; }, 0);
    });
  }
  function links() {
    ui.sheet(function (s) { s.append(ui.el('h2', '', 'Connections'), ui.el('ul', 'people links'), ui.button('Back to the game', '', ui.close)); }, { name: 'connections' });
    drawLinks();
  }
  function drawLinks() {
    var t = G.table, S = t.S(), ul = $('.links'), rows = [];
    S.members.forEach(function (m, i) {
      if (m.left || i === t.mid()) return;
      var l = G.mesh.links[m.id], here = G.mesh.age(m.id) < 7000, via = G.mesh.via[m.id], v = via && S.members[Engine.indexOfId(S, via)];
      rows.push([i, m.name, l && here && !G.room.links.direct(m.id) ? 'Through the internet' : l && here ? 'Direct' + (l.rtt !== null ? ', ' + l.rtt + ' ms' : '') : here ? 'Through ' + (v ? v.name : 'someone else') : m.on ? 'Reconnecting…' : 'Away', !m.on && !(Engine.live(S) && Engine.rosterIdx(S, i) >= 0)]);
    });
    if (!changed('links', rows) && ul.children.length) return;
    ul.textContent = '';
    if (!rows.length) ul.appendChild(ui.el('li', '', 'Nobody else is here'));
    rows.forEach(function (r) {
      var li = ui.el('li'); li.append(ui.avatar(r[1], r[0]), r[1], ui.el('small', '', r[2]));
      if (r[3]) { var b = ui.el('button', 'link', 'Remove'); b.onclick = function () { remove(r[0]); }; li.appendChild(b); }
      ul.appendChild(li);
    });
  }
  function remove(k) { // someone who has gone and isn't coming back
    var t = G.table, S = t.S(), m = S.members[k];
    ui.ask('Finish without ' + m.name + '?', Engine.closed(S) ? 'They’ll be knocked out, and can join the next game.' : 'They lose their seat and chips.', 'Finish without them', function () { t.request('kick', { m: k }); });
  }

  /* ---------- pairing two phones with no internet ----------
     Two codes instead of one: theirs is scanned from this phone, then this phone scans the reply. */
  function big(text) { var q = qrcode(0, 'L'), b = ui.el('div', 'qr'); q.addData(text); q.make(); b.style.width = 'min(330px, 100%)'; b.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); return b; }
  function copier(text) { return ui.button('Copy as text', 'ghost', function () { navigator.clipboard.writeText(text).then(function () { ui.toast('Copied'); }, function () { ui.toast('Couldn’t copy'); }); }); }
  function pair(room) { // someone already here
    ui.sheet(function (s) {
      var p = ui.el('p', '', 'For when you’re together with no signal, on the same Wi-Fi or hotspot. Your friend taps Join a game and scans this.'), box = ui.el('div'), back = ui.button('Back', 'ghost', function () { ui.lobby.invite(); });
      s.append(ui.el('h2', '', 'Pair directly'), p, box, back); box.appendChild(ui.el('div', 'spin'));
      room.links.invite().then(function (n) {
        var use = function (t) { if (t.indexOf('PKR2.') < 0) return false; room.links.finishInvite(t).then(function () { ui.toast('Paired'); ui.lobby.invite(); }, function (e) { ui.toast(e.message); }); return true; };
        var l = ui.el('label', 'f', 'Or paste their reply'), i = ui.el('input', 'in'); i.id = 'reply'; i.autocomplete = 'off'; i.oninput = function () { use(i.value); }; l.appendChild(i);
        box.replaceChildren(big(n), ui.button('Now scan their reply', '', function () {
          var v = ui.el('video', 'scan'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); box.replaceChildren(v, l); p.textContent = 'Point the camera at the code on their screen.';
          ui.lobby.scan(v, use, function () { v.remove(); p.textContent = 'To scan their reply, allow camera access. Or paste it here.'; });
        }), copier(n), l);
      }).catch(function () { box.textContent = ''; p.textContent = 'This browser can’t make a direct connection.'; });
    }, { name: 'pair', stay: true, gone: ui.lobby.stopScan });
  }
  function paired(text) { // someone new, having scanned that
    var code = Net.peekInvite(text);
    if (!code) return false;
    ui.lobby.go(code, 'join');
    var room = ui.lobby.room;
    room.links.answerInvite(text).then(function (n) {
      if (ui.lobby.room !== room) return;
      ui.sheet(function (s) { s.append(ui.el('h2', '', 'Show them this'), ui.el('p', '', 'Your friend scans it, and you’re in.'), big(n), copier(n), ui.button('Cancel', 'ghost', ui.lobby.quit)); }, { name: 'reply', stay: true });
    }, function () { ui.lobby.quit(); ui.toast('That code didn’t work. Ask for a new one.'); });
    return true;
  }

  /* ---------- starting a game ---------- */
  function fields(alone) {
    var tour = function (v) { return v.type === 'tour'; }, cash = function (v) { return v.type !== 'tour'; }, list = function (a, unit) { return a.map(function (n) { return [n, unit ? n + ' ' + unit : n.toLocaleString('en-GB')]; }); };
    var f = [{ k: 'type', label: 'Type', opts: [['tour', 'Tournament'], ['cash', 'Cash game']] }];
    if (alone) f.push({ k: 'n', label: 'Opponents', opts: list([1, 2, 3, 4, 5, 6, 7]), def: 5 }, { k: 'level', label: 'Level', opts: [[0, 'Easy'], [1, 'Medium'], [2, 'Hard']], def: 1 });
    f.push({ k: 'stack', label: 'Chips', type: 'select', half: true, opts: list([500, 1000, 2000, 5000, 10000]), def: 1000 },
      { k: 'bb', label: 'Blinds', type: 'select', half: true, opts: [[2, '1 / 2'], [10, '5 / 10'], [20, '10 / 20'], [50, '25 / 50'], [100, '50 / 100']], def: 10 },
      { k: 'turn', label: 'Time to act', type: 'select', half: true, opts: [[15, '15 seconds'], [30, '30 seconds'], [60, '1 minute'], [120, '2 minutes'], [0, 'No limit']], def: alone ? 0 : 30 },
      { k: 'up', label: 'Raise blinds every', type: 'select', half: true, opts: list([2, 3, 5, 10, 20], 'hands'), def: 10, when: tour },
      { k: 'later', label: 'Raise blinds every', type: 'select', half: true, opts: [[0, 'Never']].concat(list([2, 3, 5, 10, 20], 'hands')), when: cash },
      { k: 'fast', label: 'Blinds go up', opts: [[0, 'Steadily'], [1, 'Fast, doubling']], def: 0, when: function (v) { return tour(v) || v.later > 0; } });
    if (!alone) f.push({ k: 'rebuy', label: 'Out of chips?', opts: [[1, 'Buy back in'], [0, 'You’re out']], when: cash });
    return f;
  }
  function config(v) { var tour = v.type === 'tour'; return { tour: tour, stack: v.stack, bb: v.bb, turn: v.turn, up: tour ? v.up : v.later, dbl: !!v.fast, rebuy: v.rebuy !== 0, n: v.n, level: v.level }; }
  function tourney(r) { var S = r.table.S(); return !!S && !!S.cfg.tour; }

  function moveIn() { // from before the games shared their settings
    var old = function (k) { try { var s = localStorage.getItem('pkr.' + k); localStorage.removeItem('pkr.' + k); return s ? JSON.parse(s) : null; } catch (e) { return null; } };
    var name = old('name'), mute = old('mute'), game = old('solo.chain');
    if (name && !ui.shared('name')) ui.shared('name', name);
    if (mute) ui.shared('muted', true);
    if (game && !ui.get('solo.chain')) ui.set('solo.chain', game);
  }

  var ui = Shell({
    game: 'poker', title: 'Poker', tag: 'Texas Hold’em. Win the last chip.',
    rules: '<p>Make the best five-card hand from your own two cards and the five on the table, or bet so that everyone else folds.</p>' +
      '<h3>A hand</h3><ul><li>Two players put in the <b>blinds</b>, so there is something to win.</li><li>Everyone gets two cards, then there’s a round of betting. Three more rounds follow, as the <b>flop</b> (three cards), the <b>turn</b> and the <b>river</b> are laid out.</li><li>On your turn: <b>fold</b>, <b>check</b> if there’s nothing to pay, <b>call</b> to match the bet, or <b>raise</b>. Drag the chip up to raise more.</li><li>While you wait you can choose ahead, and it’s done for you when your turn comes. A choice is dropped if someone bets and changes the price, except <b>Check / fold</b> and <b>Call any</b>.</li><li>Once you’re out of a tournament, you see everyone’s cards while you watch the rest.</li><li>If two or more are left at the end, they show their cards and the best hand takes the pot.</li></ul>' +
      '<h3>The table</h3><p>Drag it to look around. For the plain flat one, turn <b>3D table</b> off in the menu.</p>' +
      '<h3>Best to worst</h3><ul class="hands"><li><b>Straight flush</b> five in a row, one suit</li><li><b>Four of a kind</b></li><li><b>Full house</b> three and a pair</li><li><b>Flush</b> five of one suit</li><li><b>Straight</b> five in a row</li><li><b>Three of a kind</b></li><li><b>Two pair</b></li><li><b>Pair</b></li><li><b>High card</b></li></ul>' +
      '<h3>Two kinds of game</h3><p>In a <b>tournament</b> everyone starts with the same chips, the blinds go up, and the last one left wins. In a <b>cash game</b> you can come and go, and buy back in.</p>' +
      '<h3>With friends</h3><p>If you drop out, your seat and chips are kept. You check or fold when your time is up. Nobody still playing can see your cards, not even whoever started the game. Anyone who is out of the game watches the rest face up. With two players, both phones need to stay connected.</p>',
    solo: { fields: fields(true), start: function (v) { solo(config(v)); }, saved: savedSolo, resume: function () { solo(); } },
    friends: {
      max: 8, fields: fields(false), cfg: config, saved: Friends.saved, scanned: paired,
      open: function (o) {
        var r = Friends.open(o), skip = r.skip;
        r.skip = function () { var w = r.waiting(); if (w && w.out !== undefined) remove(w.out); else skip(); };
        return r;
      },
      late: function (r) { return tourney(r) ? '' : 'Anyone who joins now sits down for the next hand.'; },
      leaveText: function (r) {
        var S = r.table.S(), m = r.table.mine();
        return tourney(r) && !m.place ? 'You’ll be knocked out, and can’t come back into this one.' : (Engine.live(S) && r.table.seat() >= 0 ? 'Your hand will be folded. ' : '') + 'The others can carry on without you.';
      },
      extra: function (s, room) { var b = ui.el('button', 'link', 'No internet? Pair directly'); b.type = 'button'; b.onclick = function () { pair(room); }; s.appendChild(b); },
      onPlay: function (r) { begin({ room: r, table: r.table, mesh: r.mesh }); render(); },
      onChange: function (r) {
        if (ui.showing === 'reply' && r.people().length > 1) ui.lobby.invite();
        if (ui.showing === 'results' && r.phase() !== 'over') ui.close();
        render();
      },
      onEvent: heardFrom
    },
    menu: menu, leave: end
  });
  window.PokerDebug = { ui: ui, get g() { return ui.lobby.room || G; }, get deep() { return up && deep; } };
  moveIn();
  ui.boot();
})();