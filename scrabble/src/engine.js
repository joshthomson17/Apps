/* Scrabble engine: board geometry, tile bag, dictionary trie, placement
   validation, scoring and the computer opponent's move generator.
   Runs unchanged in the page, in a Web Worker and under node. */
(function (global) {
  'use strict';

  var SIZE = 15;
  var CENTER = 7 * SIZE + 7;

  var LETTER_VALUES = {
    A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1, M: 3,
    N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10, '?': 0
  };

  var TILE_DISTRIBUTION = {
    A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9, J: 1, K: 1, L: 4, M: 2,
    N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6, U: 4, V: 2, W: 2, X: 1, Y: 2, Z: 1, '?': 2
  };

  /* T = triple word, D = double word, t = triple letter, d = double letter */
  var LAYOUT = [
    'T..d...T...d..T',
    '.D...t...t...D.',
    '..D...d.d...D..',
    'd..D...d...D..d',
    '....D.....D....',
    '.t...t...t...t.',
    '..d...d.d...d..',
    'T..d...D...d..T',
    '..d...d.d...d..',
    '.t...t...t...t.',
    '....D.....D....',
    'd..D...d...D..d',
    '..D...d.d...D..',
    '.D...t...t...D.',
    'T..d...T...d..T'
  ];
  var PREMIUM = new Array(SIZE * SIZE);
  var LETTER_MULT = new Uint8Array(SIZE * SIZE);
  var WORD_MULT = new Uint8Array(SIZE * SIZE);
  (function () {
    var codes = { T: 'TW', D: 'DW', t: 'TL', d: 'DL', '.': null };
    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        var ch = LAYOUT[r][c];
        var i = r * SIZE + c;
        PREMIUM[i] = codes[ch];
        LETTER_MULT[i] = ch === 'd' ? 2 : ch === 't' ? 3 : 1;
        WORD_MULT[i] = ch === 'D' ? 2 : ch === 'T' ? 3 : 1;
      }
    }
  })();

  /* ---------- random ---------- */
  function shuffle(arr, rng) {
    rng = rng || Math.random;
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function newBag(rng) {
    var bag = [];
    Object.keys(TILE_DISTRIBUTION).forEach(function (l) {
      for (var i = 0; i < TILE_DISTRIBUTION[l]; i++) bag.push(l);
    });
    return shuffle(bag, rng);
  }

  function draw(bag, n) {
    return bag.splice(Math.max(0, bag.length - n), n);
  }

  /* ---------- dictionary (compact trie) ---------- */
  var ALL_LETTERS = (1 << 26) - 1;

  function Dictionary(text) {
    /* First-child / next-sibling trie in flat typed arrays. Built from the
       front-coded word list produced by tools/scrabble_words.py, or from a
       plain newline-separated list. */
    var cap = 1 << 16;
    var letter = new Uint8Array(cap);
    var child = new Int32Array(cap);
    var sib = new Int32Array(cap);
    var last = new Int32Array(cap);
    var word = new Uint8Array(cap);
    var n = 1; // node 0 is the root
    child[0] = -1; sib[0] = -1; last[0] = -1;

    function grow() {
      cap *= 2;
      var l2 = new Uint8Array(cap); l2.set(letter); letter = l2;
      var c2 = new Int32Array(cap); c2.set(child); child = c2;
      var s2 = new Int32Array(cap); s2.set(sib); sib = s2;
      var la2 = new Int32Array(cap); la2.set(last); last = la2;
      var w2 = new Uint8Array(cap); w2.set(word); word = w2;
    }

    var path = new Int32Array(17);
    path[0] = 0;
    var prevLen = 0;
    var count = 0;
    var frontCoded = null;
    var lines = text.split('\n');
    var prevWord = '';

    for (var li = 0; li < lines.length; li++) {
      var line = lines[li];
      if (line.length === 0) continue;
      if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
      if (frontCoded === null) frontCoded = !/^[A-Za-z]+$/.test(line);
      var k, suffix;
      if (frontCoded) {
        k = parseInt(line[0], 16);
        suffix = line.slice(1);
      } else {
        line = line.toUpperCase();
        k = 0;
        var m = Math.min(prevWord.length, line.length);
        while (k < m && prevWord.charCodeAt(k) === line.charCodeAt(k)) k++;
        suffix = line.slice(k);
        prevWord = line;
      }
      if (k > prevLen) k = prevLen;
      var total = k + suffix.length;
      if (total < 2 || total > SIZE) { prevLen = total; continue; }
      var parent = path[k];
      for (var i = 0; i < suffix.length; i++) {
        var code = suffix.charCodeAt(i) - 65;
        if (n >= cap) grow();
        letter[n] = code; child[n] = -1; sib[n] = -1; last[n] = -1; word[n] = 0;
        if (last[parent] < 0) child[parent] = n; else sib[last[parent]] = n;
        last[parent] = n;
        parent = n;
        path[k + i + 1] = n;
        n++;
      }
      word[parent] = 1;
      count++;
      prevLen = total;
    }

    this.size = count;
    this.nodes = n;
    this._letter = letter.subarray(0, n);
    this._child = child.subarray(0, n);
    this._sib = sib.subarray(0, n);
    this._word = word.subarray(0, n);
  }

  /* Hand a built dictionary from the worker to the page without building it twice. */
  Dictionary.prototype.pack = function () {
    return { size: this.size, nodes: this.nodes, letter: this._letter.slice(), child: this._child.slice(), sib: this._sib.slice(), word: this._word.slice() };
  };
  Dictionary.unpack = function (o) {
    var d = Object.create(Dictionary.prototype);
    d.size = o.size; d.nodes = o.nodes; d._letter = o.letter; d._child = o.child; d._sib = o.sib; d._word = o.word;
    return d;
  };
  /* A short name for a word list, to tell whether two phones have the same one. */
  function wordsId(text) {
    var h = 2166136261; text = text.trim();
    for (var i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  }

  Dictionary.prototype.child = function (node, code) {
    var c = this._child[node], letter = this._letter, sib = this._sib;
    while (c >= 0) {
      if (letter[c] === code) return c;
      c = sib[c];
    }
    return -1;
  };

  Dictionary.prototype.isWord = function (node) { return this._word[node] === 1; };

  Dictionary.prototype.has = function (w) {
    var node = 0;
    for (var i = 0; i < w.length; i++) {
      var code = w.charCodeAt(i) - 65;
      if (code < 0 || code > 25) return false;
      node = this.child(node, code);
      if (node < 0) return false;
    }
    return node > 0 && this._word[node] === 1;
  };

  /* letters allowed at an empty square given the perpendicular word it would
     complete: prefix + L + suffix. Returns a 26-bit mask. */
  Dictionary.prototype.crossMask = function (prefix, suffix) {
    var node = 0;
    for (var i = 0; i < prefix.length; i++) {
      node = this.child(node, prefix.charCodeAt(i) - 65);
      if (node < 0) return 0;
    }
    var mask = 0;
    var c = this._child[node];
    while (c >= 0) {
      var nd = c;
      var ok = true;
      for (var j = 0; j < suffix.length && ok; j++) {
        nd = this.child(nd, suffix.charCodeAt(j) - 65);
        if (nd < 0) ok = false;
      }
      if (ok && this._word[nd] === 1) mask |= 1 << this._letter[c];
      c = this._sib[c];
    }
    return mask;
  };

  /* ---------- board helpers ----------
     board: array of 225, each null or { letter: 'A', blank: bool }
     placed: array of { index, letter, blank } for tiles being laid this turn */

  function idx(r, c) { return r * SIZE + c; }
  function rowOf(i) { return Math.floor(i / SIZE); }
  function colOf(i) { return i % SIZE; }

  function tileValue(t) { return t.blank ? 0 : LETTER_VALUES[t.letter]; }

  function boardEmpty(board) {
    for (var i = 0; i < board.length; i++) if (board[i]) return false;
    return true;
  }

  /* Validates geometry only (not dictionary). */
  function validatePlacement(board, placed) {
    if (!placed.length) return { ok: false, error: 'Place some tiles first.' };
    var seen = {};
    for (var i = 0; i < placed.length; i++) {
      var p = placed[i];
      if (board[p.index]) return { ok: false, error: 'That square is already taken.' };
      if (seen[p.index]) return { ok: false, error: 'Two tiles on one square.' };
      seen[p.index] = true;
    }
    var rows = placed.map(function (p) { return rowOf(p.index); });
    var cols = placed.map(function (p) { return colOf(p.index); });
    var sameRow = rows.every(function (r) { return r === rows[0]; });
    var sameCol = cols.every(function (c) { return c === cols[0]; });
    if (!sameRow && !sameCol) return { ok: false, error: 'Tiles must be in a single row or column.' };

    var empty = boardEmpty(board);
    if (empty) {
      if (!seen[CENTER]) return { ok: false, error: 'The first word must cover the centre star.' };
      if (placed.length < 2) return { ok: false, error: 'The first word needs at least two letters.' };
    }

    var merged = board.slice();
    placed.forEach(function (p) { merged[p.index] = { letter: p.letter, blank: p.blank }; });

    var horizontal = sameRow && (!sameCol || placed.length === 1);
    if (placed.length === 1) {
      // orientation decided by neighbours below
      var i0 = placed[0].index, r0 = rowOf(i0), c0 = colOf(i0);
      var hasH = (c0 > 0 && merged[i0 - 1]) || (c0 < SIZE - 1 && merged[i0 + 1]);
      var hasV = (r0 > 0 && merged[i0 - SIZE]) || (r0 < SIZE - 1 && merged[i0 + SIZE]);
      if (!hasH && !hasV && !empty) return { ok: false, error: 'New tiles must connect to a word on the board.' };
      horizontal = !!hasH;
    }

    // contiguity along the line
    var step = horizontal ? 1 : SIZE;
    var lo = Math.min.apply(null, placed.map(function (p) { return p.index; }));
    var hi = Math.max.apply(null, placed.map(function (p) { return p.index; }));
    for (var j = lo; j <= hi; j += step) {
      if (!merged[j]) return { ok: false, error: 'Tiles must form one unbroken word.' };
    }

    // connectivity
    if (!empty) {
      var touches = false;
      for (var k = 0; k < placed.length && !touches; k++) {
        var q = placed[k].index, r = rowOf(q), c = colOf(q);
        if (c > 0 && board[q - 1]) touches = true;
        if (c < SIZE - 1 && board[q + 1]) touches = true;
        if (r > 0 && board[q - SIZE]) touches = true;
        if (r < SIZE - 1 && board[q + SIZE]) touches = true;
      }
      if (!touches) return { ok: false, error: 'New tiles must connect to a word on the board.' };
    }
    return { ok: true, horizontal: horizontal };
  }

  function wordAt(merged, index, horizontal) {
    var step = horizontal ? 1 : SIZE;
    var start = index;
    while (true) {
      if (horizontal ? colOf(start) === 0 : start < SIZE) break;
      if (!merged[start - step]) break;
      start -= step;
    }
    var end = index;
    while (true) {
      if (horizontal ? colOf(end) === SIZE - 1 : end >= SIZE * (SIZE - 1)) break;
      if (!merged[end + step]) break;
      end += step;
    }
    var cells = [];
    for (var i = start; i <= end; i += step) cells.push(i);
    return cells;
  }

  /* Scores a geometrically valid placement. Returns words formed, score, bingo. */
  function scorePlacement(board, placed, horizontal) {
    var merged = board.slice();
    var isNew = {};
    placed.forEach(function (p) {
      merged[p.index] = { letter: p.letter, blank: p.blank };
      isNew[p.index] = true;
    });

    function scoreCells(cells) {
      var sum = 0, mult = 1;
      for (var i = 0; i < cells.length; i++) {
        var ci = cells[i];
        var v = tileValue(merged[ci]);
        if (isNew[ci]) {
          sum += v * LETTER_MULT[ci];
          mult *= WORD_MULT[ci];
        } else sum += v;
      }
      return sum * mult;
    }
    function text(cells) {
      return cells.map(function (ci) { return merged[ci].letter; }).join('');
    }

    var words = [];
    var total = 0;
    var main = wordAt(merged, placed[0].index, horizontal);
    if (main.length >= 2) {
      words.push({ word: text(main), cells: main, score: scoreCells(main) });
      total += words[0].score;
    }
    placed.forEach(function (p) {
      var cross = wordAt(merged, p.index, !horizontal);
      if (cross.length >= 2) {
        var s = scoreCells(cross);
        words.push({ word: text(cross), cells: cross, score: s });
        total += s;
      }
    });
    var bingo = placed.length === 7;
    if (bingo) total += 50;
    return { score: total, words: words, bingo: bingo };
  }

  /* ---------- move generation (Appel & Jacobson) ---------- */

  function generateMoves(board, rack, dict) {
    var moves = [];
    var empty = boardEmpty(board);

    var rackCount = new Int32Array(27); // 26 = blank
    for (var i = 0; i < rack.length; i++) {
      var ch = rack[i];
      rackCount[ch === '?' ? 26 : ch.charCodeAt(0) - 65]++;
    }

    function letterAt(r, c) {
      if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return null;
      var t = board[r * SIZE + c];
      return t ? t.letter : null;
    }

    for (var dir = 0; dir < 2; dir++) {
      var horizontal = dir === 0;
      for (var line = 0; line < SIZE; line++) {
        // cell (line, pos) -> board index
        var cellIndex = function (pos) { return horizontal ? line * SIZE + pos : pos * SIZE + line; };
        var lineLetters = new Array(SIZE);
        var anchor = new Uint8Array(SIZE);
        var cross = new Int32Array(SIZE);
        var anyAnchor = false;

        for (var pos = 0; pos < SIZE; pos++) {
          var bi = cellIndex(pos);
          var t = board[bi];
          lineLetters[pos] = t ? t.letter : null;
          if (t) continue;
          var r = rowOf(bi), c = colOf(bi);
          var hasNeighbour = letterAt(r - 1, c) || letterAt(r + 1, c) || letterAt(r, c - 1) || letterAt(r, c + 1);
          if (empty) {
            anchor[pos] = bi === CENTER ? 1 : 0;
          } else {
            anchor[pos] = hasNeighbour ? 1 : 0;
          }
          if (anchor[pos]) anyAnchor = true;
          // cross-check along the perpendicular
          var pre = '', suf = '';
          if (horizontal) {
            for (var rr = r - 1; rr >= 0 && board[rr * SIZE + c]; rr--) pre = board[rr * SIZE + c].letter + pre;
            for (var r2 = r + 1; r2 < SIZE && board[r2 * SIZE + c]; r2++) suf += board[r2 * SIZE + c].letter;
          } else {
            for (var cc = c - 1; cc >= 0 && board[r * SIZE + cc]; cc--) pre = board[r * SIZE + cc].letter + pre;
            for (var c2 = c + 1; c2 < SIZE && board[r * SIZE + c2]; c2++) suf += board[r * SIZE + c2].letter;
          }
          cross[pos] = (pre || suf) ? dict.crossMask(pre, suf) : ALL_LETTERS;
        }
        if (!anyAnchor) continue;

        var placedStack = []; // {pos, letter, blank}

        var record = function (start, end) {
          var placed = placedStack.map(function (p) {
            return { index: cellIndex(p.pos), letter: p.letter, blank: p.blank };
          });
          var sc = scorePlacement(board, placed, horizontal);
          var w = '';
          for (var q = start; q <= end; q++) w += lineLetters[q] || placedLetter(q);
          moves.push({ placed: placed, word: w, score: sc.score, words: sc.words.map(function (x) { return x.word; }), bingo: sc.bingo, horizontal: horizontal });
        };
        var placedLetter = function (pos) {
          for (var q = 0; q < placedStack.length; q++) if (placedStack[q].pos === pos) return placedStack[q].letter;
          return '';
        };

        var extendRight = function (pos, node, anchorPos, start) {
          if (pos >= SIZE || lineLetters[pos] === null) {
            if (dict.isWord(node) && pos > anchorPos && placedStack.length > 0 && pos - start >= 2) record(start, pos - 1);
            if (pos >= SIZE) return;
            var mask = cross[pos];
            if (!mask) return;
            var ch = dict._child[node];
            while (ch >= 0) {
              var code = dict._letter[ch];
              if (mask & (1 << code)) {
                var L = String.fromCharCode(65 + code);
                if (rackCount[code] > 0) {
                  rackCount[code]--;
                  placedStack.push({ pos: pos, letter: L, blank: false });
                  extendRight(pos + 1, ch, anchorPos, start);
                  placedStack.pop();
                  rackCount[code]++;
                }
                if (rackCount[26] > 0) {
                  rackCount[26]--;
                  placedStack.push({ pos: pos, letter: L, blank: true });
                  extendRight(pos + 1, ch, anchorPos, start);
                  placedStack.pop();
                  rackCount[26]++;
                }
              }
              ch = dict._sib[ch];
            }
          } else {
            var nx = dict.child(node, lineLetters[pos].charCodeAt(0) - 65);
            if (nx >= 0) extendRight(pos + 1, nx, anchorPos, start);
          }
        };

        var prefix = []; // left-part letters in word order
        var leftPart = function (node, anchorPos, limit) {
          var len = prefix.length;
          placedStack = prefix.map(function (p, i) { return { pos: anchorPos - len + i, letter: p.letter, blank: p.blank }; });
          extendRight(anchorPos, node, anchorPos, anchorPos - len);
          if (len >= limit) return;
          var ch = dict._child[node];
          while (ch >= 0) {
            var code = dict._letter[ch];
            var L = String.fromCharCode(65 + code);
            if (rackCount[code] > 0) {
              rackCount[code]--;
              prefix.push({ letter: L, blank: false });
              leftPart(ch, anchorPos, limit);
              prefix.pop();
              rackCount[code]++;
            }
            if (rackCount[26] > 0) {
              rackCount[26]--;
              prefix.push({ letter: L, blank: true });
              leftPart(ch, anchorPos, limit);
              prefix.pop();
              rackCount[26]++;
            }
            ch = dict._sib[ch];
          }
        };

        for (var a = 0; a < SIZE; a++) {
          if (!anchor[a]) continue;
          if (a > 0 && lineLetters[a - 1] !== null) {
            var s = a - 1;
            while (s > 0 && lineLetters[s - 1] !== null) s--;
            var node = 0;
            for (var p = s; p < a && node >= 0; p++) node = dict.child(node, lineLetters[p].charCodeAt(0) - 65);
            placedStack = [];
            if (node >= 0) extendRight(a, node, a, s);
          } else {
            var limit = 0, k = a - 1;
            while (k >= 0 && lineLetters[k] === null && !anchor[k]) { limit++; k--; }
            placedStack = [];
            leftPart(0, a, limit);
          }
        }
      }
    }
    return moves;
  }

  /* ---------- opponent personality ---------- */
  function chooseMove(moves, difficulty, rng) {
    rng = rng || Math.random;
    if (!moves.length) return null;
    var sorted = moves.slice().sort(function (a, b) { return b.score - a.score; });
    var best = sorted[0].score;

    if (difficulty === 'hard') {
      // keep a blank for a better day unless it earns its keep
      var scored = sorted.map(function (m) {
        var blanks = m.placed.filter(function (p) { return p.blank; }).length;
        var v = m.score;
        if (blanks && m.score < 28 && !m.bingo) v -= 12 * blanks;
        return { m: m, v: v };
      }).sort(function (a, b) { return b.v - a.v; });
      var top = scored.filter(function (x) { return x.v >= scored[0].v - 1; });
      return top[Math.floor(rng() * top.length)].m;
    }

    var target, maxLen;
    if (difficulty === 'easy') { target = best * 0.35; maxLen = 5; }
    else { target = best * 0.62; maxLen = 7; }
    var pool = sorted.filter(function (m) { return m.word.length <= maxLen && !m.bingo; });
    if (!pool.length) pool = sorted;
    pool.sort(function (a, b) { return Math.abs(a.score - target) - Math.abs(b.score - target); });
    var near = pool.slice(0, Math.max(1, Math.min(6, Math.ceil(pool.length * 0.1))));
    return near[Math.floor(rng() * near.length)];
  }

  var api = {
    SIZE: SIZE, CENTER: CENTER, LETTER_VALUES: LETTER_VALUES, TILE_DISTRIBUTION: TILE_DISTRIBUTION,
    PREMIUM: PREMIUM, LETTER_MULT: LETTER_MULT, WORD_MULT: WORD_MULT,
    Dictionary: Dictionary, wordsId: wordsId, newBag: newBag, draw: draw, shuffle: shuffle,
    validatePlacement: validatePlacement, scorePlacement: scorePlacement,
    generateMoves: generateMoves, chooseMove: chooseMove, boardEmpty: boardEmpty,
    idx: idx, rowOf: rowOf, colOf: colOf
  };
  global.Scrabble = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
