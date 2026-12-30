/* A game against the computer, run entirely on this device and saved after every action.
   See app.js for the shape every session shares. */
var CribSolo = (function (Crib, Bot) {
  'use strict';

  var KEY = 'cribSolo';

  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (!s || s.v !== 1 || Bot.LEVELS.indexOf(s.level) < 0 || s.G.winner !== null) return null;
      Bot.choose(Crib.viewFor(s.G, 1), s.level); // throws if the save is damaged
      return s;
    } catch (e) { return null; }
  }

  // draw(v) is called with the player's view now and after every change.
  function run(G, level, draw) {
    var timer = null, gone = false;

    function changed() {
      try {
        if (G.winner === null) localStorage.setItem(KEY, JSON.stringify({ v: 1, level: level, G: G }));
        else localStorage.removeItem(KEY);
      } catch (e) {}
      draw(Crib.viewFor(G, 0));
      think();
    }

    function think() {
      clearTimeout(timer);
      if (gone) return;
      var v = Crib.viewFor(G, 1), a = Bot.choose(v, level); // the bot gets its own seat's view, nothing else
      if (!a) return;
      var easyCall = a.t === 'cut' || v.hand.length === 1;
      timer = setTimeout(function () {
        if (Crib.apply(G, 1, a).ok) changed();
      }, 500 + Math.random() * (easyCall ? 300 : 900));
    }

    return {
      start: changed,
      act: function (a) { if (!gone && Crib.apply(G, 0, a).ok) changed(); },
      leave: function () { gone = true; clearTimeout(timer); }
    };
  }

  return {
    load: load,
    create: function (level, draw) { return run(Crib.createGame(['You', 'Computer']), level, draw); },
    resume: function (draw) { var s = load(); return s && run(s.G, s.level, draw); }
  };
})(Crib, CribBot);
