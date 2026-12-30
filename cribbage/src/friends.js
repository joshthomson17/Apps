/* A game with a friend, over the shared room. See app.js for the shape of a session.
   The room's log only moves on when someone makes a choice. Each phone walks through the cut for
   deal, the show and the result by itself, from the snapshot in the state, and remembers how far
   it got. A discard chosen before our turn to record it is kept here and sent when it comes. */
var CribFriends = (function (Crib) {
  'use strict';

  var KEY = 'cribFriends'; // room code -> {game, done, walk, seat, toss}

  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }

  // Made afresh whenever a game begins in the room, and after a reload. room as in shared/room.js.
  function create(room, draw) {
    var gone = false, sent = '', mine = load()[room.code] || { game: null };
    // Done with the last result once a new game is on. Still counting its last hands? Finish that first.
    if (mine.walk && mine.walk.phase === 'over' && mine.game !== room.gameId) mine.walk = null;

    function save() {
      var old = load(), all = {};
      Room.recent('cribbage').forEach(function (c) { if (old[c]) all[c] = old[c]; });
      all[room.code] = mine;
      try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) {}
    }

    function friend() { // the other player's seat, as {id, name}
      return room.g.players[1 - room.index()];
    }
    function whereabouts() { // 'here' | 'away' | 'left'
      var id = friend().id, w = room.who[id];
      if (w && w.bye) return 'left';
      return room.people().some(function (x) { return x.id === id && x.here; }) ? 'here' : 'away';
    }

    function newcomer() { // someone else who could play, once my friend has left for good
      var them = friend().id;
      return room.people().filter(function (x) { return x.here && !x.me && x.id !== them; })[0];
    }

    function sync() {
      if (gone || !room.g || room.index() < 0) return;
      var g = room.g, me = room.index(), S = room.state();
      // Both tapped Play again at once and theirs won: forget the start I was looking at.
      if (mine.walk && mine.walk.phase === 'cut4deal' && mine.game !== g.head0) mine.walk = null;
      if (!mine.walk && mine.game !== g.head0) { mine = { game: g.head0, done: 0, walk: null, toss: null }; save(); }
      if (!mine.walk && S.marks > mine.done) {
        mine.walk = clone(S.mark);
        mine.walk.names = g.players.map(function (x) { return x.name; });
        mine.done = S.marks; mine.seat = me;
        save();
      }
      if (held(S) && room.myTurn()) { room.play({ t: 'discard', cards: mine.toss.cards }); S = room.state(); }

      var v;
      if (mine.walk) v = Crib.viewFor(mine.walk, mine.seat);
      else {
        v = Crib.viewFor(S.G, me);
        v.names = g.players.map(function (x) { return x.name; });
        if (held(S)) {
          v.tossed = mine.toss.cards;
          v.hand = v.hand.filter(function (c) { return v.tossed.indexOf(c) < 0; });
          v.myDiscarded = true;
          v.cribCount += 2;
        }
      }
      var wins = room.tally(), them = friend();
      v.game = mine.game;
      v.friend = whereabouts();
      v.next = v.friend === 'left' && newcomer() ? newcomer().name : null;
      v.wins = [wins[room.me.id] || 0, wins[them.id] || 0]; // mine, theirs
      var s = JSON.stringify(v);
      if (s !== sent) { sent = s; draw(v); }
    }

    // Have I picked my discards for this round without them being in the log yet?
    function held(S) {
      return !mine.walk && !!mine.toss && mine.toss.round === S.G.round && S.G.phase === 'discard' && !S.G.discarded[room.index()];
    }

    function act(a) {
      if (gone || !room.g || room.index() < 0) return;
      var w = mine.walk, S = room.state();
      if (a.t === 'new') { // play whoever has turned up instead
        if (whereabouts() === 'left' && newcomer() && room.start(room.g.cfg)) { mine.walk = null; save(); }
      } else if (w) {
        if (a.t === 'begin' && w.phase === 'cut4deal') mine.walk = null;
        else if (a.t === 'next' && w.phase === 'show' && a.k === Crib.stepKey(w)) {
          if (w.show.step < 2) Crib.apply(w, mine.seat, a); else mine.walk = null;
        }
        save();
      } else if (a.t === 'discard') {
        var hand = S.G.hands[room.index()];
        if (S.G.phase !== 'discard' || hand.length !== 6 || held(S) || !a.cards.every(function (c) { return hand.indexOf(c) >= 0; })) return;
        mine.toss = { round: S.G.round, cards: a.cards.slice() };
        save();
      } else if (a.t === 'play') room.play({ t: 'play', card: a.card });
      sync();
    }

    return {
      start: sync,
      sync: sync,
      act: act,
      leave: function () { gone = true; }
    };
  }

  return { create: create };
})(Crib);
