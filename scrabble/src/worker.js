/* Dictionary + opponent brain, off the main thread. Runs as a Blob worker
   built from the inlined engine + this file; the word list arrives by message. */

var dict = null;
var loading = new Promise(function (resolve) {
  self.__initDict = function (text) {
    try {
      dict = new Scrabble.Dictionary(text);
      var d = dict.pack();
      postMessage({ type: 'ready', words: dict.size, dict: d, id: Scrabble.wordsId(text) }, [d.letter.buffer, d.child.buffer, d.sib.buffer, d.word.buffer]);
    } catch (err) {
      postMessage({ type: 'error', message: String(err && err.message || err) });
    }
    resolve();
  };
});

function board(msg) {
  return msg.board.map(function (t) { return t ? { letter: t[0], blank: t[1] === '?' } : null; });
}

/* What the computer does, as a move for rules.js. With no word to play it swaps everything but
   an S or a blank, or passes if the bag is too low. */
function turn(pick, msg) {
  if (pick) return { t: 'play', p: pick.placed.map(function (p) { return [p.index, p.letter, p.blank ? 1 : 0]; }) };
  var out = msg.rack.filter(function (l) { return l !== '?' && l !== 'S'; });
  return msg.bag >= 7 && out.length ? { t: 'swap', l: out } : { t: 'pass' };
}

onmessage = function (e) {
  var msg = e.data;
  if (msg.type === 'init') { self.__initDict(msg.text); return; }
  loading.then(function () {
    if (!dict) return;
    var moves = Scrabble.generateMoves(board(msg), msg.rack, dict);
    if (msg.type === 'move') postMessage({ type: 'move', id: msg.id, move: turn(Scrabble.chooseMove(moves, msg.level), msg) });
    else if (msg.type === 'hint') postMessage({ type: 'hint', id: msg.id, move: Scrabble.chooseMove(moves, 'hard') });
  });
};
