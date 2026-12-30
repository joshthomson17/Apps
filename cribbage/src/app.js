/* Cribbage: draws the table and starts the shell. The game itself is run by a session, from
   solo.js or friends.js, which calls draw(v) whenever there is something new to see:
     session.act(a)    ask for one of the engine's actions for my seat
     session.leave()   stop, and never call back again
   v is what Crib.viewFor() lets my seat see. With a friend it also has:
     game     changes when a new game begins      friend  'here' | 'away' | 'left'
     wins     [mine, theirs] in this room         next    who else could play, once the friend has left */
(function () {
  'use strict';
  var LEVELS = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']], LONG = 8000, LOOK = 1300;
  var $ = function (q) { return document.querySelector(q); }, session = null, view = null, picked = [];
  var seen, asked, since, played, hold, shown, looking, timer, dealt; // what this table has already shown

  var ui = Shell({
    game: 'cribbage', title: 'Cribbage', tag: 'Two players, first to 121.',
    rules: '<p><b>The deal.</b> You each get six cards and put two in the <b>crib</b>, a bonus hand that scores for the dealer.</p>' +
      '<p><b>The cut.</b> The other player cuts a starter card. If it’s a jack, the dealer scores 2, “his heels”.</p>' +
      '<p><b>The play.</b> Take turns laying cards without the count passing 31. Score 2 for making <b>15</b> or <b>31</b>, 2 for a <b>pair</b>, 6 for three of a kind, 12 for four, and a point a card for <b>runs</b>. If neither of you can go on, whoever played last scores 1.</p>' +
      '<p><b>The show.</b> Hands are counted with the starter: the other player’s, then the dealer’s, then the crib. Fifteens and pairs are 2 each, runs a point a card, a flush 4 or 5, and the jack of the starter’s suit 1, “his nobs”.</p>' +
      '<p><b>The race.</b> First to <b>121</b> wins on the spot, even halfway through a count. Win with the other player under 91 and it’s a <b>skunk</b>.</p>',
    solo: {
      fields: [{ k: 'level', label: 'Level', opts: LEVELS, def: 'medium' }],
      start: function (v) { ui.play('solo'); begin(CribSolo.create(v.level, draw)); },
      saved: function () { var s = CribSolo.load(); return s && { title: 'Against the computer', note: levelName(s.level) + ', you ' + s.G.scores[0] + ', computer ' + s.G.scores[1] }; },
      resume: function () { ui.play('solo'); begin(CribSolo.resume(draw)); }
    },
    friends: {
      max: 2, rules: CribRules, leaveText: 'This ends the game for both of you.',
      onPlay: function (room) { begin(CribFriends.create(room, draw)); },
      onChange: function () { if (session) session.sync(); if (view) panel(); }
    },
    leave: function () { begin(null); }
  });

  function levelName(k) { return LEVELS.filter(function (x) { return x[0] === k; })[0][1]; }
  function begin(s) { if (session) session.leave(); clearTimeout(timer); view = null; session = s; if (s) s.start(); }
  function act(a) { if (session) session.act(a); }

  /* ---------- cards ---------- */
  function red(c) { return c >= 13 && c < 39; }
  function card(c, tag) { // null is the back of a card
    var e = ui.el(tag || 'div', 'card' + (c === null ? ' back' : red(c) ? ' red' : ''));
    if (c === null) return e;
    var rank = Crib.RANKS[Crib.rankOf(c)], suit = Crib.SUITS[Crib.suitOf(c)] + '\uFE0E', corner = '<span>' + rank + '<i>' + suit + '</i></span>';
    e.innerHTML = corner + '<em>' + suit + '</em>' + corner;
    return e;
  }
  function backs(box, n) { while (box.children.length > n) box.firstChild.remove(); while (box.children.length < n) box.appendChild(card(null)); }

  /* ---------- the table ---------- */
  function draw(v) {
    var me = v.you, opp = 1 - me, them = v.names[opp], myDeal = v.dealer === me, peg = v.phase === 'peg' ? v.peg : null, fresh = !view || view.game !== v.game;
    if (fresh) { // coming back to a game doesn't replay what has already happened
      seen = v.ev.length ? v.ev[v.ev.length - 1].id : 0; picked = []; asked = false; since = 0; hold = 0; shown = ''; looking = false; dealt = '';
      played = v.peg ? v.peg.history.length : 0;
    }
    if (!fresh && view.phase === 'peg' && !peg) hold = Date.now() + LOOK; // a moment to see the last card
    view = v;
    tell(v, them);
    if (v.round) ui.top('Round ' + v.round, myDeal ? 'your deal' : 'their deal'); else ui.top('Cut for deal');
    lane('.me', 'You', v.scores[me], v.backs[me]); lane('.opp', them, v.scores[opp], v.backs[opp]);

    $('#opp').className = (v.friend && v.friend !== 'here' ? 'away' : '') + (peg && peg.turn === opp ? ' turn' : '');
    if ($('#opp-name').textContent !== them) { $('#opp-name').textContent = them; $('#opp-ava').replaceChildren(ui.avatar(them, opp)); }
    $('#opp-sub').textContent = v.friend && v.friend !== 'here' ? '' : v.phase === 'discard' ? (v.oppDiscarded ? 'Ready' : 'Choosing…') : v.phase === 'cut' && myDeal ? 'Cutting the deck…' : peg && peg.turn === opp ? 'Thinking…' : '';
    backs($('#opp-cards'), v.oppCount);

    var cut = v.phase === 'cut' && !myDeal, up = v.starter !== null, slot = $('#starter');
    $('#deck').disabled = !cut; $('#deck small').textContent = cut ? 'Tap to cut' : up ? 'Starter' : 'Deck';
    if (slot.dataset.c !== String(v.starter)) { slot.dataset.c = v.starter; slot.textContent = ''; if (up) slot.appendChild(card(v.starter)); }
    $('#crib').className = myDeal ? 'mine' : ''; $('#crib small').textContent = myDeal ? 'Your crib' : 'Their crib';
    backs($('#crib .stack'), v.phase === 'show' || v.phase === 'over' ? 0 : v.cribCount);
    $('#count').className = (peg ? 'on' : '') + (peg && peg.count > 21 ? ' hot' : ''); if (peg) $('#count b').textContent = peg.count;
    pile(v.peg, me); say(v, them); hand(v); turn(v, fresh); panel();
  }

  // Points and Go, said out loud. Hands and cribs are counted on their own sheets instead.
  function tell(v, them) {
    var lines = [], last = null;
    v.ev.forEach(function (e) {
      if (e.id <= seen) return;
      seen = e.id;
      var mine = e.seat === v.you, who = mine ? 'You' : them;
      if (e.kind === 'go') lines.push(who + (mine ? ' say' : ' says') + ' “Go”');
      else if (e.kind === 'win') ui.sound(mine ? 'win' : 'lose');
      else if (e.kind === 'score') {
        if (e.label !== 'Hand' && e.label !== 'Crib') {
          if (!last || last.who !== who) last = { who: who, pts: 0, what: [], line: lines.length };
          last.pts += e.pts; last.what.push(e.label.toLowerCase());
          lines[last.line] = who + (mine ? ' score ' : ' scores ') + last.pts + ': ' + last.what.join(', ');
        }
        ui.tone(mine ? 660 : 392, 0.1, 0.05, 'triangle', 0.09); ui.tone(mine ? 880 : 494, 0.14, 0.14, 'triangle', 0.09);
      }
    });
    if (lines.length) ui.toast(lines.join('. '));
  }

  function lane(which, name, score, back) {
    var box = $('.lane' + which), n = box.querySelector('strong'), at = function (x) { return Math.min(x, 121) / 1.21 + '%'; };
    box.querySelector('b').textContent = name;
    box.querySelector('.front').style.left = at(score); box.querySelector('.back').style.left = at(back);
    if (n.textContent === String(score)) return;
    n.textContent = score; n.classList.remove('bump'); void n.offsetWidth; n.classList.add('bump');
  }

  // Every card played this round. A finished count stays in sight until the next one starts.
  function pile(peg, me) {
    var box = $('#pile'), all = peg ? peg.history : [], first = 0, count = 0, starts = {};
    box.textContent = ''; box.className = peg && !peg.stack.length ? 'done' : '';
    all.forEach(function (h, i) { count += Crib.valOf(h.c); if (count > 31) { starts[first = i] = 1; count = Crib.valOf(h.c); } });
    all.forEach(function (h, i) { box.appendChild(card(h.c)).className += (h.by === me ? '' : ' opp') + (i < first ? ' old' : '') + (starts[i] ? ' fresh' : '') + (i === all.length - 1 && all.length > played ? ' last' : ''); });
    if (all.length > played) ui.sound('place');
    played = all.length;
  }

  // One line saying what happens next, or the button that does it.
  function say(v, them) {
    var box = $('#say'), text = '', mine = false, b = null;
    if (v.phase === 'discard') {
      if (v.myDiscarded) text = 'Waiting for ' + them + '…';
      else if (picked.length === 2) b = ui.button('Put in ' + (v.dealer === v.you ? 'your' : 'their') + ' crib', 'small', function () { act({ t: 'discard', cards: picked.slice() }); });
      else { text = 'Pick two cards for ' + (v.dealer === v.you ? 'your' : 'their') + ' crib'; mine = true; }
    } else if (v.phase === 'cut') { mine = v.dealer !== v.you; text = mine ? 'Cut the deck' : them + ' is cutting the deck…'; }
    else if (v.phase === 'peg') { mine = v.peg.turn === v.you; text = mine ? 'Your turn. Play a card' : them + '’s turn'; }
    else if (v.phase === 'over' && looking) b = ui.button('Results', 'small', function () { looking = false; panel(); });
    box.className = mine || b ? 'you' : '';
    if (b) box.replaceChildren(b); else if (box.textContent !== text || box.firstElementChild) box.textContent = text;
  }

  function hand(v) {
    var box = $('#hand'), choosing = v.phase === 'discard' && !v.myDiscarded, mine = v.phase === 'peg' && v.peg.turn === v.you, deal = choosing && dealt !== v.game + ':' + v.round;
    if (!choosing) picked = [];
    var open = v.hand.map(function (c) { return choosing || (mine && v.peg.count + Crib.valOf(c) <= 31); }), k = JSON.stringify([v.hand, open, picked, mine]);
    if (!deal && box.dataset.k === k) return; // so that a redraw never swallows a tap
    if (deal) { dealt = v.game + ':' + v.round; ui.sound('deal'); }
    box.dataset.k = k; box.textContent = ''; box.className = mine ? 'mine' : ''; var gone = v.phase === 'peg' ? v.peg.history.filter(function (h) { return h.by === v.you; }).map(function (h) { return h.c; }) : [], all = v.hand.concat(gone).sort(function (a, b) { return Crib.rankOf(a) - Crib.rankOf(b) || Crib.suitOf(a) - Crib.suitOf(b); });
    box.style.setProperty('--n', Math.max(2, all.length));
    all.forEach(function (c) {
      var i = v.hand.indexOf(c); if (i < 0) return box.appendChild(ui.el('div', 'gap')); // a card I've played leaves its place empty, so the others stay put
      var b = card(c, 'button'), on = picked.indexOf(c) >= 0;
      b.type = 'button'; b.disabled = !open[i]; b.setAttribute('aria-label', Crib.nameOf(c));
      if (on) b.classList.add('sel'); if (choosing) b.setAttribute('aria-pressed', String(on));
      if (deal) { b.classList.add('dealt'); b.style.animationDelay = i * 0.07 + 's'; }
      b.onclick = function () { if (choosing) pick(c); else act({ t: 'play', card: c }); };
      box.appendChild(b);
    });
  }
  function pick(c) {
    var i = picked.indexOf(c);
    if (i >= 0) picked.splice(i, 1); else { if (picked.length > 1) picked.shift(); picked.push(c); }
    ui.sound('tap'); hand(view); say(view, view.names[1 - view.you]);
  }

  // The full cue for my first card of a round or after a long wait; between quick cards, just a note.
  function turn(v, fresh) {
    var mine = v.phase === 'peg' && v.peg.turn === v.you;
    if (mine && !asked) {
      if (fresh || Date.now() - since > LONG || !v.peg.history.some(function (h) { return h.by === v.you; })) ui.cue(); else ui.tone(587, 0.14, 0.05, 'sine', 0.08);
    }
    if (!mine && (asked || !since)) since = Date.now();
    asked = mine;
  }

  /* ---------- sheets that belong to a moment in the game ---------- */
  function panel() {
    clearTimeout(timer);
    var v = view, over = v.phase === 'over', name = over ? 'results' : 'moment', up = ui.showing === 'results' || ui.showing === 'moment', wait = hold - Date.now();
    var key = v.phase === 'cut4deal' || v.phase === 'show' ? v.stepKey : over ? 'over' : v.friend === 'left' ? 'left' + v.next : '';
    if (!key) { shown = ''; if (up) ui.close(); return; }
    if (looking || (key === shown && ui.showing === name)) return;
    if (wait > 0 || (ui.showing && !up)) { timer = setTimeout(panel, wait > 0 ? wait : 300); return; } // not over the top of the menu
    shown = key;
    if (over) return results(v);
    ui.sheet(v.phase === 'show' ? show : v.phase === 'cut4deal' ? cut : left, { stay: true, name: 'moment' });
  }

  function cut(s) {
    var v = view, me = v.you, them = v.names[1 - me], box = ui.el('div', 'cards duel');
    [[v.cut4[me], 'You'], [v.cut4[1 - me], them]].forEach(function (x) { var d = ui.el('div'); d.append(card(x[0]), ui.el('p', '', x[1])); box.appendChild(d); });
    s.append(ui.el('h2', '', v.dealer === me ? 'You deal first' : them + ' deals first'), ui.el('p', '', 'The lowest card has the first crib.'), box, ui.button('Deal the cards', '', function () { ui.audio(); act({ t: 'begin' }); }));
  }

  function show(s) {
    var v = view, r = v.show.reveals[v.show.step], row = ui.el('div', 'cards'), list = ui.el('ul', 'tally'), sum = ui.el('ol', 'rank'), total = ui.el('li');
    r.cards.forEach(function (c) { row.appendChild(card(c)); }); row.appendChild(card(r.starter)).classList.add('starter');
    r.score.items.forEach(function (x) {
      var li = ui.el('li'); li.appendChild(ui.el('span', '', x.label));
      x.cards.forEach(function (c) { li.appendChild(ui.el('i', red(c) ? 'red' : '', Crib.nameOf(c))); });
      li.appendChild(ui.el('b', '', x.pts)); list.appendChild(li);
    });
    total.append(ui.el('span', '', r.score.total ? 'Total' : 'Nineteen: nothing to count'), ui.el('strong', '', r.score.total)); sum.appendChild(total);
    s.append(ui.el('h2', '', (r.who === v.you ? 'Your ' : v.names[r.who] + '’s ') + r.kind), ui.el('p', '', 'The show, ' + (v.show.step + 1) + ' of 3'), row, list, sum,
      ui.button(v.show.step < 2 ? 'Continue' : 'Next round', '', function () { act({ t: 'next', k: v.stepKey }); }));
  }

  function left(s) { // for good, with the game unfinished
    var v = view, them = v.names[1 - v.you];
    s.append(ui.el('h2', '', them + ' has left'), ui.el('p', '', 'The game ends here, with you on ' + v.scores[v.you] + ' and ' + them + ' on ' + v.scores[1 - v.you] + '.'),
      v.next ? ui.button('New game with ' + v.next, '', function () { act({ t: 'new' }); }) : ui.button('Invite friends', '', ui.lobby.invite), ui.button('Home', 'ghost', ui.lobby.quit));
  }

  function results(v) {
    var won = v.winner === v.you, them = v.names[1 - v.you];
    ui.results({
      title: won ? 'You win!' : them + ' wins', note: v.scores[1 - v.winner] < 91 ? 'And it’s a skunk!' : '',
      rows: [v.winner, 1 - v.winner].map(function (i) { return { name: i === v.you ? 'You' : them, score: v.scores[i], win: i === v.winner, me: i === v.you, note: v.wins ? ui.count(v.wins[i === v.you ? 0 : 1], 'win') : '' }; }),
      see: { label: 'See the board', go: function () { looking = true; say(view, them); } },
      again: function () { act({ t: 'rematch' }); }
    });
  }

  $('#deck').onclick = function () { ui.sound('place'); act({ t: 'cut' }); };
  ui.boot();
})();
