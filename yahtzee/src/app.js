/* The board: the card, the dice, and acting out everyone's turns. The shell does the rest. */
(function () {
  'use strict';
  var Y = Yahtzee, Rules = YahtzeeRules, Bot = YahtzeeBot, el, ui;
  var $ = function (id) { return document.getElementById(id); };
  var QUICK = /[?&]quick\b/.test(location.search) ? 0.04 : 1; // the tests can't wait for the dice
  var NONE = [false, false, false, false, false], ALL5 = [0, 1, 2, 3, 4];
  var LEVELS = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']], FOES = ['Pip', 'Dot', 'Domino'];

  /* The game on the board, whoever is playing. Every move, mine included, joins a queue and is
     acted out in turn, so a phone that hears two at once still shows both.
     M = {kind: 'solo' | 'friends', names, me, base: the real position, S: the one on screen, count: moves so far,
          queue: moves still to be shown, busy, look: whose card is up, held: my holds, just: the box last scored,
          and for solo: level, seed, wins, games, undo: the position before my last box, when I'm on my own} */
  var M = null, throwing = null;
  function match(o) {
    endMatch();
    M = o; M.S = M.base; M.queue = []; M.busy = false; M.look = M.me; M.just = null; M.held = M.held || M.S.held.slice(); M.cued = M.doneAt = -1; M.cheered = M.count; M.fast = false;
    hint('');
  }
  function endMatch() { if (!M) return; clearTimeout(M.timer); stopDice(); $('banner').classList.remove('on'); M = null; }
  function alone() { return M.names.length === 1; }
  function over() { return Rules.turn(M.S) < 0; }
  function mine() { return !!M && !M.busy && !M.queue.length && Rules.turn(M.base) === M.me; }
  function canHold() { return mine() && M.S.rolls > 0 && M.S.rolls < 3; }
  function canRoll() { return mine() && M.S.rolls < 3 && !(M.S.rolls && M.held.every(Boolean)); }
  function left(n) { return ui.count(n, 'roll') + ' left'; }

  /* ---------- sound ---------- */
  function rattle(secs) { for (var t = 0; t < secs; t += 0.05) ui.noise(0.04, t + Math.random() * 0.03, 1500 + Math.random() * 900, 0.3); }
  function fanfare() { [523, 659, 784, 1047, 784, 1047, 1319].forEach(function (f, i) { ui.tone(f, 0.24, i * 0.11, 'triangle', 0.13); }); }
  function buzz(x) { if (navigator.vibrate) try { navigator.vibrate(x); } catch (e) {} }

  /* ---------- the card ---------- */
  var AT = [[3, 3], [6, 6], [9, 9], [9, 3], [3, 9], [3, 6], [9, 6]], PIPS = [[1], [0, 2], [0, 1, 2], [0, 2, 3, 4], [0, 1, 2, 3, 4], [0, 2, 3, 4, 5, 6]];
  function face(n) { return '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x=".5" y=".5" width="11" height="11" rx="2.5" fill="#fff" stroke="#5f574a"/>' + PIPS[n - 1].map(function (k) { return '<circle cx="' + AT[k][0] + '" cy="' + AT[k][1] + '" r="1.25" fill="#221d18"/>'; }).join('') + '</svg>'; }
  function drawCard() {
    var p = M.S.p[M.look], t = Y.totals(p.scores, p.bonuses), just = M.just && M.just.i === M.look && M.just.box;
    var opts = mine() && M.S.rolls && M.look === M.me ? Y.options(p.scores, M.S.dice).boxes : null;
    function line(kind, label, note, box) { return '<div class="line ' + kind + '"><b>' + label + '</b>' + (note || '<small></small>') + box + '</div>'; }
    function small(x, kind) { return '<small class="' + (kind || '') + '">' + x + '</small>'; }
    function total(n) { return '<div class="box">' + n + '</div>'; }
    function row(b, i) {
      var v = p.scores[b], o = opts && opts[b], cls = v != null ? 'done' + (v ? '' : ' nil') + (just === b ? ' just' : '') : o && o.allowed ? 'open' + (o.score ? ' good' : '') : 'shut';
      return line('', (i < 6 ? face(i + 1) : '') + Y.LABELS[b], small(Y.HINTS[b], 'long'), '<div class="box ' + cls + '" data-box="' + b + '">' + (v != null ? v : cls === 'shut' ? '' : o.score) + '</div>');
    }
    var full = t.upperFilled === 6, par = t.upperVsPar;
    var bonus = t.upperBonus ? small('Earned', 'ok') : full ? small('Missed by ' + t.needForBonus, 'low') : small('Need ' + t.needForBonus + (par ? '<span class="long"> · ' + Math.abs(par) + (par > 0 ? ' ahead' : ' behind') + '</span>' : ''), par < 0 ? 'low' : par > 0 ? 'ok' : '');
    var ticks = ''; for (var i = 0; i < Math.max(alone() ? 3 : 0, p.bonuses); i++) ticks += '<i class="tick">' + (i < p.bonuses ? '✓' : '') + '</i>';
    var whose = alone() ? '' : M.look === M.me ? 'Your card' : M.names[M.look] + '’s card'; // names have no < or & in them, see room.js
    $('card').className = alone() ? '' : 'multi';
    $('card').innerHTML = '<div class="half"><div class="head"><span>Upper<span class="long"> section</span></span><span>' + whose + '</span></div>' + Y.UPPER.map(row).join('') +
      line('sum', 'Total', '', total(t.upper)) + line('extra', 'Bonus', bonus, total(t.upperBonus || (full ? 0 : ''))) + line('sum', 'Upper total', '', total(t.upperTotal)) + '</div>' +
      '<div class="half"><div class="head"><span>Lower<span class="long"> section</span></span><span>' + (M.S.rolls ? 'Roll ' + M.S.rolls + ' of 3' : '') + '</span></div>' + Y.LOWER.map(function (b) { return row(b, 9); }).join('') +
      (ticks ? line('extra', 'Extra Yahtzees', small(ticks, 'long'), total(t.yahtzeeBonus || '')) : '') + line('sum', 'Lower total', '', total(t.lowerTotal)) + line('grand', 'Grand total', '', total(t.grand)) + '</div>';
  }

  /* ---------- the rest of the board ---------- */
  function drawStrip() {
    var t = Rules.turn(M.S), gone = M.gone || [], box = $('strip');
    box.hidden = alone(); if (alone()) return;
    ui.strip(box, M.names.map(function (n, i) { return { name: i === M.me ? 'You' : n, score: Rules.total(M.S, i), turn: i === t, sel: i === M.look, away: gone[i] }; }), function (i) { M.look = i; draw(); });
    Array.from(box.children).forEach(function (c, i) { // float up what was just scored
      var f = c.querySelector('i'), x = M.just && M.just.i === i ? '+' + M.just.points : '';
      if (f && f.textContent !== x) { f.remove(); f = null; }
      if (x && !f) c.insertBefore(el('i', M.just.points ? '' : 'nil', x), c.lastChild);
    });
  }
  function round() { return Math.min(13, Y.filledCount(M.S.p[Math.max(0, Rules.turn(M.S))].scores) + 1); }
  function drawTop() {
    var best = stats().best, some = M.S.p.some(function (_, i) { return Rules.total(M.S, i); });
    ui.top(over() ? 'Game over' : 'Round ' + round() + ' of 13', alone() ? (best ? 'Best ' + best : '') : some ? 'You’re ' + ui.ordinal(Rules.ranking(M.S).filter(function (x) { return x.i === M.me; })[0].place) : '');
  }
  function drawDice() {
    Array.from($('dice').children).forEach(function (w, i) { w.classList.toggle('held', M.held[i]); w.firstChild.dataset.face = M.S.dice[i]; });
    $('dice').className = over() || Rules.turn(M.S) === M.me ? '' : 'theirs';
  }
  function drawButtons() {
    var n = 3 - M.S.rolls, t = Rules.turn(M.S), pips = document.querySelector('#b-roll .left');
    $('b-roll').disabled = !over() && !canRoll();
    $('roll-label').textContent = over() ? 'Results' : t !== M.me ? M.names[t] + '’s turn' : !M.S.rolls ? 'Roll' : n && !M.held.every(Boolean) ? 'Roll again' : 'Pick a box';
    pips.hidden = over() || t !== M.me || !n;
    Array.from(pips.children).forEach(function (x, i) { x.className = i < n ? 'on' : ''; });
    $('b-undo').hidden = !(M.undo && mine());
  }
  function draw() { drawTop(); drawStrip(); drawCard(); drawDice(); drawButtons(); }
  function hint(text, bold) { var h = $('hint'); h.textContent = ''; if (bold) h.append(el('b', '', bold), ' '); h.append(text); }
  function banner(sub) { var b = $('banner'); b.lastChild.textContent = sub || ''; b.classList.remove('on'); void b.offsetWidth; b.classList.add('on'); clearTimeout(banner.t); banner.t = setTimeout(function () { b.classList.remove('on'); }, 2400); fanfare(); }

  /* Throw the moving dice; each lands on its own beat. finals = the five faces to end on. */
  function tumble(moving, finals, ms, done) {
    var dice = moving.map(function (i) { return $('dice').children[i].firstChild; }), going = moving.length, t0 = Date.now(), r = Math.random;
    var land = moving.map(function (_, k) { return ms * (0.62 + 0.38 * (k + 1) / moving.length); });
    stopDice();
    dice.forEach(function (d) {
      d.classList.remove('settle'); void d.offsetWidth;
      d.style.setProperty('--way', r() < 0.5 ? -1 : 1); d.style.setProperty('--dx', (r() * 12 - 6).toFixed(1) + 'px');
      d.style.setProperty('--dy', (-10 - r() * 14).toFixed(1) + 'px'); d.style.setProperty('--spin', (0.24 + r() * 0.14).toFixed(2) + 's');
      d.classList.add('rolling');
    });
    if (going) { rattle(ms / 1000); buzz([20, 30, 20]); }
    throwing = setInterval(function () {
      var t = Date.now() - t0;
      dice.forEach(function (d, k) {
        if (land[k] < 0) return;
        if (t < land[k]) { d.dataset.face = 1 + (+d.dataset.face + Math.floor(r() * 5)) % 6; return; }
        land[k] = -1; going--; d.dataset.face = finals[moving[k]]; d.classList.remove('rolling'); d.classList.add('settle'); ui.tone(170 + r() * 60, 0.05, 0, 'square', 0.03);
      });
      if (going <= 0) { stopDice(); done(); }
    }, Math.min(60, ms / 8));
  }
  function stopDice() { clearInterval(throwing); throwing = null; document.querySelectorAll('.die.rolling').forEach(function (d) { d.classList.remove('rolling'); }); }

  /* ---------- my turn ---------- */
  function hold(i) {
    if (!canHold()) return;
    M.held[i] = !M.held[i]; ui.sound('tap'); buzz(8);
    drawDice(); drawButtons(); save();
  }
  function roll() {
    if (!M) return;
    if (over()) return results();
    if (canRoll()) submit({ r: M.held.reduce(function (m, h, i) { return M.S.rolls && h ? m | 1 << i : m; }, 0) });
  }
  function score(box) { if (mine() && M.S.rolls && M.look === M.me) submit({ s: box }); }
  function submit(move) {
    ui.audio(); M.look = M.me;
    if (M.kind === 'solo') act(move); else if (M.room.play(move)) sync(M.room);
  }
  function undo() { // on your own, until the next roll
    if (!M || !M.undo || !mine()) return;
    M.base = M.S = M.undo.S; M.held = M.undo.held; M.undo = null; M.just = null; M.cheered = --M.count;
    save(); draw(); choose();
  }
  function choose() { // I've rolled: say what I can do
    var o = Y.options(M.S.p[M.me].scores, M.S.dice).meta, n = 3 - M.S.rolls, cheer = M.cheered !== M.count, plus = o.bonus ? '+100 bonus. ' : '';
    M.cheered = M.count;
    if (!Y.isYahtzee(M.S.dice)) return hint(n ? 'Hold dice and roll again, or pick a box.' : 'No rolls left. Pick a box.');
    if (cheer) { banner(!o.joker ? '' : o.bonus ? '100-point bonus' : 'No bonus: the Yahtzee box is 0'); buzz([40, 60, 40, 60, 120]); }
    if (!o.joker) hint('Pick the Yahtzee box for 50.', 'Yahtzee!');
    else if (o.forcedUpper) hint(plus + 'It has to go in ' + Y.LABELS[o.forcedUpper] + '.', 'Yahtzee!');
    else if (o.mustZeroUpper) hint(plus + 'Only a zero in an upper box is left.', 'Yahtzee!');
    else hint(plus + 'Take any lower box at full value.', 'Yahtzee!');
  }

  /* ---------- acting out the moves ---------- */
  function later(ms, f) { M.next = f; clearTimeout(M.timer); M.timer = setTimeout(go, ms * QUICK * (M.fast ? 0.15 : 1)); }
  function go() { if (!M || !M.next) return; var f = M.next; M.next = null; clearTimeout(M.timer); f(); }
  function hurry() { if (M.fast) return; M.fast = true; go(); } // until it's my turn again
  function pump() {
    if (!M || M.busy) return;
    var q = M.queue.shift(), m = M;
    if (!q) return idle();
    M.busy = true;
    var me = q.i === M.me, L = q.S.last, name = M.names[q.i], then = function () { if (M !== m) return; M.busy = false; pump(); };
    if (L.k === 'roll') {
      var toss = function () {
        M.held = q.S.held.slice(); M.just = null; draw();
        tumble(ALL5.filter(function (i) { return !M.held[i]; }), q.S.dice, (M.fast ? 260 : 620) * QUICK, function () {
          if (M !== m) return;
          M.S = q.S; draw();
          if (me) return then();
          var yes = Y.isYahtzee(q.S.dice); if (yes) banner(name);
          hint(q.S.rolls < 3 ? 'rolled, ' + left(3 - q.S.rolls) : 'is picking a box', name);
          later(yes ? 1500 : M.kind === 'solo' ? 0 : 350, then);
        });
      };
      if (me || q.S.held.indexOf(true) < 0) return toss();
      M.held = q.S.held.slice(); drawDice(); ui.sound('tap'); // show what they're keeping first
      return later(420, toss);
    }
    // a box was scored; an absent player's turn can roll and score in one go
    var show = function () {
      M.S = q.S; M.held = q.S.held.slice(); M.just = { i: q.i, box: L.box, points: L.score + (L.bonus ? 100 : 0) }; M.fast = M.fast && Rules.turn(M.S) !== M.me;
      draw(); hint(scored(L), me ? '' : name + ':');
      ui.sound(L.bonus ? 'win' : L.score ? 'place' : 'no');
      later(alone() ? 0 : me ? 650 : 1100, then);
    };
    if (L.auto && String(q.S.dice) !== String(M.S.dice)) { M.held = NONE.slice(); drawDice(); tumble(ALL5, q.S.dice, 620 * QUICK, function () { if (M === m) show(); }); } else show();
  }
  function scored(L) { return (L.score ? '+' + L.score + ' in ' : 'Zero in ') + Y.LABELS[L.box] + (L.bonus ? ' and a 100-point bonus!' : '.'); }
  function idle() { // everything has been shown: whose move is it?
    var t = Rules.turn(M.S), L = M.S.last;
    if (!alone()) M.just = null;
    draw();
    if (t < 0) return finish();
    if (t === M.me) {
      if (M.S.rolls) return choose();
      if (M.look !== M.me) { M.look = M.me; draw(); }
      hint((alone() && L ? scored(L) + ' ' : '') + (L ? 'Roll for round ' + round() + '.' : 'Roll the dice to begin.'));
      if (!alone() && M.cued !== M.count) { M.cued = M.count; M.fast = false; $('banner').classList.remove('on'); ui.cue(); }
      return;
    }
    if (M.kind === 'solo') { hint('is playing. Tap to speed up.', M.names[t]); return botTurn(t); }
    hint(M.S.rolls ? 'has rolled, ' + left(3 - M.S.rolls) : 'is about to roll', M.names[t]);
  }
  function finish() {
    hint('Every box is filled.');
    if (M.doneAt === M.count) return;
    M.doneAt = M.count;
    var m = M;
    setTimeout(function () { if (M === m && M.doneAt === M.count) { results(); ui.sound(alone() || Rules.winners(M.S).indexOf(M.me) >= 0 ? 'win' : 'lose'); } }, 700 * QUICK);
  }
  function results() {
    var S = M.S, win = Rules.winners(S), tally = M.kind === 'friends' && M.room.tally(), st = stats(), mark = alone() && M.best;
    ui.results({
      title: alone() ? Rules.total(S, 0) + ' points' : win.length > 1 ? 'It’s a tie' : win[0] === M.me ? 'You win!' : M.names[win[0]] + ' wins',
      note: !alone() ? '' : (mark ? 'New best score!' : 'Best ' + st.best + '.') + (st.games > 1 ? ' Your average is ' + average(st) + '.' : ''),
      rows: Rules.ranking(S).map(function (r) {
        return { name: r.i === M.me ? 'You' : M.names[r.i], score: r.total, place: r.place, win: alone() ? mark : r.place === 1, me: r.i === M.me, note: alone() ? '' : ui.count(tally ? tally[M.room.g.players[r.i].id] || 0 : M.wins[r.i], 'win') };
      }),
      see: { label: alone() ? 'See the card' : 'See the cards' },
      again: M.kind === 'solo' ? function () { // the lead moves round
        var w = {}; M.names.forEach(function (n, i) { w[n] = M.wins[i]; }); begin(M.names.length - 1, M.level, M.games + 1, w);
      } : null
    });
  }

  /* ---------- solo: on your own or against the computer ---------- */
  function begin(foes, level, games, wins) {
    var n = foes + 1, me = (n - games % n) % n, names = [], k;
    for (k = 0; k < n; k++) names[(me + k) % n] = k ? FOES[k - 1] : 'You';
    match({ kind: 'solo', names: names, me: me, base: Rules.init({}, n), level: level, seed: String(Math.random()) + Date.now(), count: 0, wins: names.map(function (x) { return wins && wins[x] || 0; }), games: games });
    save(); ui.play('solo'); pump();
  }
  function save() {
    if (M.kind !== 'solo') return;
    ui.set('solo', Rules.turn(M.base) < 0 ? null : { S: M.base, held: mine() ? M.held : null, names: M.names, me: M.me, level: M.level, seed: M.seed, count: M.count, wins: M.wins, games: M.games, undo: M.undo });
  }
  function saved() { var c = ui.get('solo'); return c && c.S && Rules.turn(c.S) >= 0 ? c : null; }
  function act(move) {
    var i = Rules.turn(M.base), was = M.base;
    M.undo = alone() && move.s ? { S: was, held: M.held } : null;
    M.base = Rules.apply(was, i, move, Room.rng(M.seed + '/' + M.count)); M.count++;
    M.queue.push({ i: i, S: M.base });
    if (Rules.turn(M.base) < 0) { M.undo = null; Rules.winners(M.base).forEach(function (w) { M.wins[w]++; }); if (alone()) record(M.base); }
    save(); pump();
  }
  function botTurn(i) {
    var S = M.base;
    later(!S.rolls ? 450 : (700 + Math.random() * 500) * (M.names.length > 3 ? 0.85 : 1), function () { act(Bot.move(S.p[i], S.dice, S.rolls, M.level, Room.rng(M.seed + '/think/' + M.count))); });
  }

  /* ---------- statistics: only games on your own count ---------- */
  function stats() { return Object.assign({ games: 0, best: 0, total: 0, yahtzees: 0, bonuses: 0, recent: [] }, ui.get('stats.v1')); }
  function average(s) { return Math.round(s.total / s.games); }
  function record(S) {
    var s = stats(), p = S.p[0], n = Rules.total(S, 0);
    M.best = n > s.best;
    s.games++; s.total += n; s.best = Math.max(s.best, n); s.yahtzees += p.yahtzees; s.bonuses += p.bonuses; s.recent = [n].concat(s.recent).slice(0, 20);
    ui.set('stats.v1', s);
  }
  function statistics() {
    var s = stats();
    ui.sheet(function (d) {
      var g = el('div', 'stats');
      [['Games', s.games], ['Best', s.games ? s.best : '–'], ['Average', s.games ? average(s) : '–'], ['Yahtzees', s.yahtzees]].forEach(function (x) { var c = el('div'); c.append(el('b', '', x[1]), el('small', '', x[0])); g.append(c); });
      d.append(el('h2', '', 'Statistics'), el('p', '', 'Games without opponents.'), g);
      if (s.recent.length) d.append(el('h3', '', 'Recent scores'), el('p', '', s.recent.join(', ')));
      d.append(ui.button('Back to the game', '', ui.close));
      if (s.games) d.append(ui.button('Reset', 'danger', function () { ui.ask('Reset statistics?', 'Your scores, best and average will be cleared.', 'Reset', function () { ui.set('stats.v1', null); if (M) drawTop(); statistics(); }); }));
    }, { name: 'statistics' });
  }

  /* ---------- friends ---------- */
  function sync(r) { // bring the board in line with the room's log
    var g = r.g, me = r.index();
    if (!g || me < 0) return;
    if (!M || M.kind !== 'friends' || M.id !== g.head0) {
      match({ kind: 'friends', room: r, id: g.head0, names: g.players.map(function (p) { return p.name; }), me: me, base: r.state(), count: g.log.length, tail: g.head });
      pump();
    } else {
      var had = M.count, now = g.log.length, k = had, head = had ? g.heads[had - 1] : g.head0;
      if (now === had && g.head === M.tail) return away(r);
      if (now <= had || head !== M.tail || now - had > 4 || document.hidden) { // too far behind, or the log changed under us: go straight there
        clearTimeout(M.timer); M.next = null; stopDice(); M.queue = []; M.busy = false;
        M.base = M.S = r.state(); M.held = M.S.held.slice(); M.count = now; M.tail = g.head; if (ui.showing === 'results') ui.close(); pump();
      } else {
        for (; k < now; k++) {
          var i = Rules.turn(M.base), mv = JSON.parse(g.log[k][1])[4];
          M.base = Rules.apply(M.base, i, mv === 0 ? Rules.skip(M.base, i) : mv, Room.rng(g.seed + head)); head = g.heads[k];
          M.queue.push({ i: i, S: M.base });
        }
        M.count = now; M.tail = g.head; pump();
      }
    }
    away(r);
  }
  function away(r) { // dim whoever is out of reach
    var here = {}; r.people().forEach(function (p) { here[p.id] = p.here; });
    var gone = r.g.players.map(function (p) { return !here[p.id]; });
    if (String(gone) !== String(M.gone)) { M.gone = gone; drawStrip(); }
  }

  /* ---------- the shell ---------- */
  ui = Shell({
    game: 'yahtzee', title: 'Yahtzee', tag: 'Five dice, thirteen rounds.',
    rules: '<p>Take turns to roll five dice, up to <b>three times</b> a turn. Tap dice to hold them between rolls. Then tap a box on the card to score it.</p>' +
      '<p>Every box is filled once, so sometimes you’ll take a zero. After thirteen rounds the highest total wins.</p>' +
      '<h3>Upper section</h3><p>Add up the matching dice. Reach <b>63</b> over the six boxes, which is three of each, for a <b>35-point bonus</b>.</p>' +
      '<h3>Lower section</h3><ul><li><b>3 or 4 of a kind</b>: all five dice added up</li><li><b>Full house</b>, three and two: 25</li><li><b>Small straight</b>, four in a row: 30</li>' +
      '<li><b>Large straight</b>, five in a row: 40</li><li><b>Yahtzee</b>, five of a kind: 50</li><li><b>Chance</b>: all five dice added up</li></ul>' +
      '<h3>Extra Yahtzees</h3><p>With 50 already in the Yahtzee box, each further Yahtzee adds a <b>100-point bonus</b>. With a zero there, there’s no bonus.</p>' +
      '<p>Either way it’s a <b>Joker</b>. Score it in the matching upper box if that’s open. If not, take any open lower box at full value. If those are all gone too, put a zero in an upper box.</p>',
    solo: {
      fields: [{ k: 'foes', label: 'Opponents', opts: [[0, 'None'], [1, '1'], [2, '2'], [3, '3']], def: 0 }, { k: 'level', label: 'Level', opts: LEVELS, def: 'medium', when: function (v) { return v.foes > 0; } }],
      start: function (v) { begin(v.foes, v.level, 0); },
      saved: function () {
        var c = saved(), t = c && Rules.total(c.S, c.me); if (!c) return null;
        return { title: c.S.n > 1 ? 'Against the computer' : 'On your own', note: 'Round ' + Math.min(13, Y.filledCount(c.S.p[c.S.t].scores) + 1) + ' of 13, ' + ui.count(t, 'point') };
      },
      resume: function () { var c = saved(); if (!c) return; c.kind = 'solo'; c.base = c.S; match(c); ui.play('solo'); pump(); }
    },
    friends: { max: 6, rules: Rules, onPlay: sync, onChange: function (r) { if (M && M.room === r) sync(r); } },
    menu: function () { var s = stats(); return [{ label: 'Statistics', note: s.best ? 'Best ' + s.best : '', go: statistics }]; },
    leave: endMatch
  });
  el = ui.el;

  ALL5.forEach(function (i) { var w = el('div', 'spot'), d = el('div', 'die'); w.dataset.i = i; for (var k = 0; k < 7; k++) d.append(el('i', 'pip')); w.append(d); $('dice').append(w); w.onclick = function () { hold(i); }; });
  $('card').onclick = function (e) { var b = e.target.closest('.box.open'); if (b) score(b.dataset.box); };
  $('b-roll').onclick = roll; $('b-undo').onclick = undo;
  document.querySelector('.tray').addEventListener('click', function () { if (M && M.kind === 'solo' && !over() && Rules.turn(M.S) !== M.me) hurry(); });
  document.addEventListener('keydown', function (e) {
    if (!M || ui.showing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ' || e.key === 'Enter') { if (e.target.closest && e.target.closest('button:focus-visible')) return; e.preventDefault(); roll(); }
    else if (e.key >= '1' && e.key <= '5') hold(+e.key - 1);
    else if (e.key === 'z' || e.key === 'Z') undo();
  });
  ui.boot();
})();
