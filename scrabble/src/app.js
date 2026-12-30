/* Draws the board and the rack, and lets tiles be moved about. The game itself is a rules.js
   state: against the computer it is kept here (`solo`), with friends it belongs to the room.
   table() is the one to show, and sync() is called whenever it may have moved on. */
(function () {
  'use strict';
  var S = Scrabble, R = ScrabbleRules, ui, el, $ = function (id) { return document.getElementById(id); };
  var LEVEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

  /* ---------- the word list and the computer's thinking, off the main thread ---------- */
  var worker = new Worker(URL.createObjectURL(new Blob([$('src-engine').textContent + '\n' + $('src-worker').textContent], { type: 'text/javascript' })));
  var asked = {}, nAsked = 0, loaded, ready = new Promise(function (r) { loaded = r; });
  worker.onmessage = function (e) {
    var m = e.data, f = asked[m.id];
    if (m.type === 'ready') { R.use(S.Dictionary.unpack(m.dict), m.id); loaded(); }
    else if (m.type === 'error') broken();
    else if (f) { delete asked[m.id]; f(m.move); }
  };
  worker.onerror = broken;
  worker.postMessage({ type: 'init', text: $('src-words').textContent });
  function broken() { ui.toast('The word list didn’t load. Refresh the app.'); }
  function ask(type, G, rack, level) {
    return new Promise(function (done) {
      asked[++nAsked] = done;
      worker.postMessage({ type: type, id: nAsked, rack: rack, level: level, bag: G.bag.length, board: G.board.map(function (t) { return t ? t.letter + (t.blank ? '?' : '') : null; }) });
    });
  }

  /* ---------- what's on the screen ---------- */
  var solo = null;    // {id, level, S}: a game against the computer, which is player 1
  var now = null;     // what table() gave when the board was last drawn
  var rack = [];      // my seven places, in the order I like; null is a gap
  var pending = [];   // tiles I'm trying out: {slot, index, letter, blank}
  var selected = -1;  // the place on the rack that's been tapped
  var swap = null;    // {slot: true} while choosing tiles to swap
  var busy = false;   // looking for a hint
  var said = '';      // something to show instead of the last move
  var dragAt = 0;     // while a tile is being dragged, other people's moves wait

  function table() { // -> {id, head, S, me, names, away, ids, mine}, or null
    var g, r;
    if (ui.mode === 'solo' && solo) g = { id: solo.id, head: solo.S.log.length, S: solo.S, me: 0, names: ['You', 'Computer'], away: [], ids: [] };
    else {
      r = ui.lobby.room;
      if (ui.mode !== 'friends' || !r || !r.g || r.index() < 0) return null;
      var here = {}; r.people().forEach(function (p) { if (p.here) here[p.id] = 1; });
      g = { id: r.gameId, head: r.g.head, S: r.state(), me: r.index(), names: r.g.players.map(function (p) { return p.id === r.me.id ? 'You' : p.name; }), away: r.g.players.map(function (p) { return p.id !== r.me.id && !here[p.id]; }), ids: r.g.players.map(function (p) { return p.id; }) };
    }
    g.mine = !g.S.over && g.S.t === g.me;
    return g;
  }

  function sync() {
    if (dragAt && Date.now() - dragAt < 15000) return; // called again when the tile is let go
    var g = table(); if (!g) return;
    var old = now && now.id === g.id ? now : null, G = g.S, taken = false;
    if (old && old.head === g.head) return drawStrip(g);
    if (!old) {
      var k = ui.get('tiles.' + ui.mode); k = k && k.id === g.id ? k : { rack: [null, null, null, null, null, null, null], pending: [] };
      rack = k.rack; pending = k.pending; selected = -1; swap = null; busy = false;
    }
    var news = old ? G.log.slice(old.S.log.length) : [], last = news[news.length - 1];
    if (news.some(function (h) { return h.i === g.me && h.kind === 'play'; })) { // those tiles are on the board now
      pending.forEach(function (p) { rack[p.slot] = null; }); pending = [];
    }
    now = g; said = ''; rack = fit(rack, G.racks[g.me]);
    var held = G.over ? [] : pending.filter(function (p) { return rack[p.slot] === (p.blank ? '?' : p.letter); });
    if (held.some(function (p) { return G.board[p.index]; })) { held = []; taken = true; }
    if (held.length !== pending.length) { pending = held; selected = -1; }
    if (!g.mine) swap = null;

    var wait = 0; // for someone else's word to land
    if (last && last.kind === 'play' && last.i !== g.me) wait = G.last.length * 120 + 250;
    draw(wait > 0);
    if (last) {
      if (wait) G.last.forEach(function (x, n) { setTimeout(function () { if (now === g) ui.sound('place'); }, n * 120); });
      else if (last.kind === 'play') [523, 659, 784].forEach(function (f, n) { ui.tone(f, 0.14, n * 0.07, 'triangle', 0.09); });
      else ui.sound('tap');
      if (last.bingo) ui.toast((last.i === g.me ? 'Bingo!' : g.names[last.i] + ' got a bingo!') + ' All seven tiles: +50');
      if (last.score) { var c = $('strip').children[last.i].lastChild; c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump'); }
    }
    if (taken) ui.toast('That square was taken, so your tiles are back on your rack.');
    var later = function (f, ms) { setTimeout(function () { if (now === g) f(); }, ms); };
    if (g.mine && !(old && old.mine)) later(function () { ui.cue('Your turn'); }, wait);
    if (G.over && !(old && old.S.over)) later(function () { if (old) ui.sound(R.winners(G).indexOf(g.me) >= 0 ? 'win' : 'lose'); results(); }, old ? 900 + wait : 0);
    if (solo && !G.over && !g.mine) computer(later);
  }

  /* Keep my arrangement: tiles I still hold stay where they are, new ones fill the gaps. */
  function fit(slots, letters) {
    var left = letters.slice();
    slots = slots.map(function (L) { var k = L ? left.indexOf(L) : -1; if (k < 0) return null; left.splice(k, 1); return L; });
    return slots.map(function (L) { return L || left.shift() || null; });
  }

  function send(move) {
    if (solo) { solo.S = R.apply(solo.S, solo.S.t, move, Room.rng(String(Math.random()))); keepSolo(); }
    else if (!ui.lobby.room || !ui.lobby.room.play(move)) { ui.toast('It isn’t your turn any more.'); return draw(); }
    sync();
  }

  /* ---------- against the computer ---------- */
  function computer(later) {
    var start = Date.now(), G = solo.S;
    ask('move', G, G.racks[1], solo.level).then(function (m) { later(function () { send(m); }, Math.max(0, 1500 - (Date.now() - start))); });
  }
  function keepSolo() { ui.set('save', solo.S.over ? null : solo); }
  function savedSolo() {
    var s = ui.get('save') || earlier(ui.get('save.v1'));
    return s && s.S && Array.isArray(s.S.board) && !s.S.over ? s : null;
  }
  function earlier(o) { // a game saved before solo and friends shared the same rules
    if (!o || o.over || !o.racks || !o.history) return null;
    var full = function (r) { return r.filter(Boolean); }, who = function (w) { return w === 'me' ? 0 : 1; };
    return { id: 'v1', level: o.difficulty, S: { n: 2, board: o.board, racks: [full(o.racks.me), full(o.racks.ai)], bag: o.bag, scores: [o.scores.me, o.scores.ai], t: who(o.turn), dry: o.zeroStreak, gone: [0, 0],
      log: o.history.map(function (h) { return Object.assign({}, h, { i: who(h.who) }); }), last: o.lastMove, over: null } };
  }
  function startSolo(v) {
    var G = R.init(R.cfg(), 2, Room.rng(String(Math.random())));
    G.t = v.first === 'me' ? 0 : v.first === 'computer' ? 1 : Math.floor(Math.random() * 2);
    openSolo({ id: Date.now().toString(36), level: v.level, S: G });
  }
  function openSolo(s) { now = null; solo = s; keepSolo(); ui.set('save.v1', null); ui.play('solo'); sync(); }

  /* ---------- drawing ---------- */
  var cells = [];
  function buildBoard() {
    var full = { TW: 'Triple word score', DW: 'Double word score', TL: 'Triple letter score', DL: 'Double letter score' };
    for (var i = 0; i < 225; i++) {
      var c = el('div', 'cell'), p = S.PREMIUM[i]; c.dataset.i = i;
      if (p) { c.classList.add(p.toLowerCase()); if (i === S.CENTER) c.classList.add('star'); else c.append(el('span', 'lbl full', full[p]), el('span', 'lbl short', p)); }
      $('board').appendChild(c); cells.push(c);
    }
    $('board').onclick = function (e) { var c = e.target.closest('.cell'); if (c && !e.target.closest('.tile.new')) tapCell(+c.dataset.i); }; // a tile being tried out handles its own taps
    for (i = 0; i < 7; i++) { var s = el('div', 'slot'); s.dataset.slot = i; $('rack').appendChild(s); }
    $('rack').onclick = function (e) { var s = e.target.closest('.slot'); if (s && (swap || !e.target.closest('.tile'))) tapSlot(+s.dataset.slot); }; // so do those on the rack, except when picking some to swap
  }
  function face(t, letter, blank) { t.children[0].textContent = letter === '?' ? '' : letter; t.children[1].textContent = blank || letter === '?' ? '' : S.LETTER_VALUES[letter]; }
  function tile(letter, blank, kind) { var t = el('div', 'tile' + (blank ? ' blank' : '') + (kind ? ' ' + kind : '')); t.append(el('span', 'lt'), el('span', 'pt')); face(t, letter, blank); return t; }
  function at(index) { return pending.filter(function (p) { return p.index === index; })[0]; }
  function from(slot) { return pending.filter(function (p) { return p.slot === slot; })[0]; }

  function drawBoard(landing) {
    cells.forEach(function (c, i) {
      var p = at(i), t = now.S.board[i] || p, n = now.S.last.indexOf(i), want = t ? t.letter + (t.blank ? '?' : '') + (p ? 'N' : n >= 0 ? 'L' : '') : '';
      if ((c.dataset.k || '') === want) return;
      c.dataset.k = want; var old = c.querySelector('.tile'); if (old) old.remove();
      if (!t) return;
      var e = tile(t.letter, t.blank, p ? 'new' : n >= 0 ? 'last' : '');
      if (p) drag(e, { index: i }); else if (landing && n >= 0) e.style.animationDelay = n * 0.12 + 's';
      c.appendChild(e);
    });
  }
  function drawRack() {
    rack.forEach(function (L, i) {
      var s = $('rack').children[i]; s.textContent = '';
      if (!L || from(i)) return;
      var e = tile(L, false, selected === i ? 'sel' : swap && swap[i] ? 'swap' : ''); drag(e, { slot: i }); s.appendChild(e);
    });
  }
  function drawStrip(g) {
    var G = g.S, others = G.racks.map(function (r, i) { return { n: r.length, i: i }; }).filter(function (x) { return x.i !== g.me; }).sort(function (a, b) { return a.n - b.n; })[0];
    ui.strip($('strip'), g.names.map(function (n, i) { return { name: n, score: G.scores[i], turn: !G.over && G.t === i, away: g.away[i] }; }));
    if (G.over) ui.top('Game over'); else if (G.bag.length) ui.top(G.bag.length + ' in the bag'); else ui.top('Bag empty', g.names[others.i] + ' has ' + others.n + ' left');
  }
  function drawStatus() {
    var G = now.S, h = G.log[G.log.length - 1], b = $('status'), who = h && now.names[h.i], me = h && h.i === now.me;
    b.textContent = '';
    if (swap) b.append('Tap the tiles you want to swap');
    else if (said) b.append.apply(b, said);
    else if (!h) b.append(now.mine ? 'You go first. Cross the ★ with your word.' : now.names[G.t] + ' goes first');
    else if (h.kind === 'play') b.append(who + ' played ', el('b', '', h.main), ' for ' + h.score);
    else b.append(who + (h.kind === 'swap' ? ' swapped ' + ui.count(h.n, 'tile') : h.kind === 'skip' ? (me ? ' were' : ' was') + ' skipped' : ' passed'));
  }
  function fillLog(box) { // newest first
    box.textContent = '';
    if (!now.S.log.length) box.append(el('p', '', 'No moves yet.'));
    now.S.log.slice().reverse().forEach(function (h) {
      var d = el('div'), w = el('span', '', h.kind === 'play' ? h.main : ''), note = h.kind === 'swap' ? 'swapped ' + ui.count(h.n, 'tile') : h.kind === 'skip' ? 'skipped' : h.kind === 'pass' ? 'passed' : h.bingo ? ' bingo' : h.words.length > 1 ? ' and ' + h.words.slice(1).join(', ') : '';
      if (note) w.append(el('small', '', note));
      d.append(el('b', '', now.names[h.i]), w, el('strong', '', h.score)); box.append(d);
    });
  }
  function draw(landing) { drawBoard(landing); drawRack(); drawStrip(now); drawStatus(); document.querySelectorAll('.log').forEach(fillLog); drawButtons(); }

  /* After anything that changes the tiles laid out. Also keeps them for after a refresh. */
  function drawButtons() {
    var G = now.S, free = canArrange(), mine = now.mine && !busy, n = swap ? Object.keys(swap).length : 0, play = $('btn-play');
    $('actions').hidden = !!swap; $('swap-actions').hidden = !swap;
    $('btn-shuffle').disabled = !free; $('btn-recall').disabled = !free || !pending.length;
    $('btn-swap').disabled = !mine || G.bag.length < 7; $('btn-pass').disabled = !mine;
    $('btn-hint').disabled = !mine; $('btn-hint').hidden = !solo;
    $('btn-swap-go').disabled = !n; $('btn-swap-go').textContent = n ? 'Swap ' + ui.count(n, 'tile') : 'Swap tiles';
    play.disabled = G.over ? false : !mine || !pending.length;
    play.textContent = G.over ? 'Results' : 'Play';
    if (pending.length) { // what it would score, if it's a fair place to put them
      var v = S.validatePlacement(G.board, pending);
      if (v.ok) play.append(el('small', '', ui.count(S.scorePlacement(G.board, pending, v.horizontal).score, 'pt')));
    }
    ui.set('tiles.' + ui.mode, { id: now.id, rack: rack, pending: pending });
  }
  /* Tiles can be moved about at any time, not only in my own turn. */
  function canArrange() { return !!now && !now.S.over && !busy; }

  /* ---------- moving tiles about ---------- */
  function moved(sound) { ui.sound(sound || 'tap'); ui.buzz(10); drawBoard(); drawRack(); drawButtons(); }
  function tapSlot(slot) {
    if (!canArrange()) return;
    var here = rack[slot] && !from(slot);
    if (swap) { if (!here) return; if (swap[slot]) delete swap[slot]; else swap[slot] = true; }
    else if (selected >= 0 && selected !== slot) { trade(selected, slot); selected = -1; }
    else selected = here && selected !== slot ? slot : -1;
    moved();
  }
  function trade(a, b) { // swap two places on the rack; a tile being tried out follows the one it came from
    var pa = from(a), pb = from(b), L = rack[a]; rack[a] = rack[b]; rack[b] = L;
    if (pa) pa.slot = b;
    if (pb) pb.slot = a;
  }
  function tapCell(index) {
    if (!canArrange() || swap) return;
    var p = at(index);
    if (p) { pending.splice(pending.indexOf(p), 1); moved(); } else if (selected >= 0 && !now.S.board[index]) place(selected, index);
  }
  function place(slot, index) {
    var L = rack[slot], id = now.id;
    if (!L) return;
    var done = function (letter) {
      selected = -1;
      if (!now || now.id !== id) return;
      // someone may have played while the letter was being chosen
      if (!letter || now.S.board[index] || rack[slot] !== L || from(slot) || at(index)) return drawRack();
      pending.push({ slot: slot, index: index, letter: letter, blank: L === '?' }); moved('place');
    };
    if (L === '?') pickLetter(done); else done(L);
  }
  function pickLetter(done) {
    var letter = null;
    ui.sheet(function (s) {
      var box = el('div', 'letters');
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach(function (l) { var b = el('button', '', l); b.type = 'button'; b.onclick = function () { letter = l; ui.close(); }; box.append(b); });
      s.append(el('h2', '', 'Blank tile'), el('p', '', 'Which letter should it be?'), box, ui.button('Cancel', 'ghost', ui.close));
    }, { name: 'blank', gone: function () { done(letter); } });
  }
  function recall() { pending = []; selected = -1; moved(); }
  function shuffle() {
    var free = [0, 1, 2, 3, 4, 5, 6].filter(function (i) { return !from(i); }), t = free.map(function (i) { return rack[i]; });
    S.shuffle(t); free.forEach(function (i, k) { rack[i] = t[k]; }); selected = -1; moved();
  }

  /* A tile answers to a tap, or can be dragged to a square or a place on the rack.
     src is {slot} for one on the rack or {index} for one being tried out on the board. */
  function drag(e, src) {
    var ghost = $('ghost'), onRack = src.slot !== undefined;
    e.addEventListener('pointerdown', function (d) {
      if (!canArrange() || swap || (d.button !== 0 && d.pointerType === 'mouse')) return;
      var p = onRack ? null : at(src.index), dragging = false, hover = null, size = Math.max($('board').clientWidth / 15 * 0.92, 44);
      e.setPointerCapture(d.pointerId); dragAt = Date.now();
      function aim(t) { if (hover === t) return; if (hover) hover.classList.remove('target'); hover = t; if (t) t.classList.add('target'); }
      function move(m) {
        if (!dragging) {
          if (Math.hypot(m.clientX - d.clientX, m.clientY - d.clientY) < 6) return;
          dragging = true; e.classList.add('dragging');
          var g = ghost.firstElementChild; g.className = 'tile' + (p && p.blank ? ' blank' : ''); face(g, p ? p.letter : rack[src.slot], p && p.blank); g.style.fontSize = size / 2 + 'px';
          ghost.style.display = 'block'; ghost.style.width = ghost.style.height = size + 'px';
        }
        ghost.style.transform = 'translate(' + (m.clientX - size / 2) + 'px,' + (m.clientY - size / 2 - 10) + 'px) scale(1.08)';
        var t = document.elementFromPoint(m.clientX, m.clientY), c = t && t.closest('.cell'), i = c && +c.dataset.i;
        aim(c ? (now.S.board[i] || (at(i) && at(i) !== p) ? null : c) : t && t.closest('.slot'));
      }
      function up(u) {
        e.removeEventListener('pointermove', move); e.removeEventListener('pointerup', up); e.removeEventListener('pointercancel', up);
        e.classList.remove('dragging'); ghost.style.display = 'none';
        var t = hover; aim(null); dragAt = 0; setTimeout(sync, 0);
        if (!now || u.type === 'pointercancel' || (p && pending.indexOf(p) < 0)) return;
        if (!dragging) return onRack ? tapSlot(src.slot) : tapCell(src.index);
        if (!t) return;
        if (t.dataset.i !== undefined) { if (onRack) place(src.slot, +t.dataset.i); else { p.index = +t.dataset.i; moved('place'); } return; }
        if (p) pending.splice(pending.indexOf(p), 1);
        trade(p ? p.slot : src.slot, +t.dataset.slot); selected = -1; moved();
      }
      e.addEventListener('pointermove', move); e.addEventListener('pointerup', up); e.addEventListener('pointercancel', up);
    });
  }

  /* ---------- taking a turn ---------- */
  function play() {
    if (now.S.over) return results();
    if (!now.mine || busy || !pending.length) return;
    var p = pending.map(function (q) { return [q.index, q.letter, q.blank ? 1 : 0]; });
    try { R.look(now.S, p); } catch (e) {
      ui.toast(e.message); ui.sound('no');
      pending.forEach(function (q) { var t = cells[q.index].querySelector('.tile'); t.classList.remove('shake'); void t.offsetWidth; t.classList.add('shake'); });
      return;
    }
    send({ t: 'play', p: p });
  }
  function pass() { ui.ask('Pass your turn?', 'You keep your tiles and score nothing.', 'Pass', function () { if (!now) return; recall(); send({ t: 'pass' }); }); }
  function choosing(on) { if (on) recall(); swap = on ? {} : null; draw(); }
  function doSwap() { var l = Object.keys(swap).map(function (i) { return rack[i]; }); swap = null; send({ t: 'swap', l: l }); }
  function hint() {
    var g = now; recall(); busy = true; said = ['Looking for your best word…']; draw();
    ask('hint', g.S, g.S.racks[g.me]).then(function (m) {
      if (now !== g) return;
      busy = false; said = '';
      if (!m) ui.toast('No word fits. Try swapping some tiles.');
      else {
        m.placed.forEach(function (p) { pending.push({ slot: rack.findIndex(function (L, i) { return L === (p.blank ? '?' : p.letter) && !from(i); }), index: p.index, letter: p.letter, blank: p.blank }); });
        said = ['Try ', el('b', '', m.word), ' for ' + m.score]; ui.sound('place');
      }
      draw();
    });
  }

  function results() {
    var g = now, G = g.S, win = R.winners(G), wins = ui.lobby.room && ui.lobby.room.tally();
    var order = G.scores.map(function (v, i) { return i; }).sort(function (a, b) { return G.scores[b] - G.scores[a] || a - b; });
    ui.results({
      title: win.length > 1 ? 'It’s a tie!' : win[0] === g.me ? 'You win!' : g.names[win[0]] + ' wins',
      note: G.over.out < 0 ? 'Nobody could score, so the game is over.' : g.names[G.over.out] + ' used every tile first.',
      rows: order.map(function (i) {
        var d = G.over.adj[i], n = d ? (d > 0 ? '+' : '−') + Math.abs(d) + ' for leftover tiles' : 'No leftover tiles';
        return { name: g.names[i], score: G.scores[i], win: win.indexOf(i) >= 0, me: i === g.me, place: 1 + G.scores.filter(function (v) { return v > G.scores[i]; }).length,
          note: n + (wins ? ' · ' + ui.count(wins[g.ids[i]] || 0, 'win') : '') };
      }),
      see: {}
    });
  }
  function history() { ui.sheet(function (s) { var l = el('div', 'log'); fillLog(l); s.append(el('h2', '', 'Move history'), l, ui.button('Back to the game', '', ui.close)); }, { name: 'history' }); }

  /* ---------- putting it together ---------- */
  ui = window.ui = Shell({
    game: 'scrabble', title: 'Scrabble', tag: 'Make words. Make them count.',
    rules: '<p><b>Make a word.</b> Drag tiles to the board, or tap a tile and then a square. Tap a tile on the board to take it back.</p>' +
      '<ul><li>Tiles go in one row or column and join up with what’s there. The first word crosses the <b>★</b>.</li>' +
      '<li><b>Coloured squares</b> count on the turn you cover them: light blue doubles a letter and dark blue triples it, pink doubles the word and red triples it.</li>' +
      '<li>Every word you make has to be in the dictionary. Using all seven tiles is a <b>bingo</b>, worth 50 more.</li>' +
      '<li>A <b>blank</b> can be any letter and scores nothing.</li>' +
      '<li><b>Swap</b> trades in tiles instead of playing, while there are seven or more in the bag.</li>' +
      '<li>It ends when the bag is empty and someone uses their last tile, or after six turns in a row without a score (eight with four players). Leftover tiles count against you, and whoever used all of theirs gets everyone else’s added.</li></ul>' +
      '<p>You can try tiles out while you wait for your turn. Playing solo, <b>Hint</b> shows the best word for your tiles.</p>',
    solo: {
      fields: [
        { k: 'level', label: 'Level', opts: [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']], def: 'medium' },
        { k: 'first', label: 'Who starts', opts: [['me', 'You'], ['draw', 'Draw for it'], ['computer', 'Computer']], def: 'draw' }],
      ready: ready, start: startSolo, resume: function () { openSolo(savedSolo()); },
      saved: function () { var s = savedSolo(); return s && { title: 'Against the computer', note: LEVEL[s.level] + ' · You ' + s.S.scores[0] + ', Computer ' + s.S.scores[1] }; }
    },
    friends: { max: 4, rules: R, cfg: R.cfg, ready: ready, onPlay: sync, onChange: sync },
    menu: function () { return [{ label: 'Move history', note: now && now.S.log.length ? ui.count(now.S.log.length, 'move') : '', go: history }]; },
    leave: function () { now = solo = swap = null; busy = false; dragAt = 0; }
  });
  el = ui.el;

  var told = null; // the room where we've already said so
  R.onMismatch = function () {
    var r = ui.lobby.room; if (!r || told === r) return;
    told = r;
    ui.sheet(function (s) {
      var b = ui.button('Refresh app'); b.setAttribute('data-refresh', '');
      s.append(el('h2', '', 'Refresh to play'), el('p', '', 'One of these phones has an older version of the game. Refresh the app on every phone, then start again.'), b, ui.button('Not now', 'ghost', ui.mode ? ui.close : ui.lobby.quit));
    }, { name: 'version', stay: true });
  };

  $('btn-shuffle').onclick = shuffle; $('btn-recall').onclick = recall; $('btn-pass').onclick = pass; $('btn-hint').onclick = hint; $('btn-play').onclick = play;
  $('btn-swap').onclick = function () { choosing(true); }; $('btn-swap-cancel').onclick = function () { choosing(false); }; $('btn-swap-go').onclick = doSwap;
  buildBoard();
  ui.boot();
})();
