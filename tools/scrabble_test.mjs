// node tools/scrabble_test.mjs — engine checks against the real word list
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const S = require(path.join(here, '..', 'scrabble', 'src', 'engine.js'));

let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); };

let t = Date.now();
const dict = new S.Dictionary(readFileSync(path.join(here, '..', 'scrabble', 'words.txt'), 'utf8'));
console.log(`dictionary: ${dict.size} words, ${dict.nodes} nodes, built in ${Date.now() - t}ms`);
ok(dict.size === 267751, 'all words loaded');
ok(dict.has('HELLO') && dict.has('QI') && dict.has('ZZZS') && dict.has('AARDVARK'), 'known words present');
ok(!dict.has('HELLOX') && !dict.has('A') && !dict.has('QZ'), 'non-words absent');
ok(dict.crossMask('C', 'T') & (1 << 0), 'crossMask allows CAT');
ok(!(dict.crossMask('C', 'T') & (1 << 25)), 'crossMask rejects CZT');

// premium squares
ok(S.PREMIUM[0] === 'TW' && S.PREMIUM[S.CENTER] === 'DW' && S.PREMIUM[S.idx(1, 5)] === 'TL' && S.PREMIUM[S.idx(0, 3)] === 'DL', 'premium layout');
const counts = {};
S.PREMIUM.forEach((p) => { counts[p] = (counts[p] || 0) + 1; });
ok(counts.TW === 8 && counts.DW === 17 && counts.TL === 12 && counts.DL === 24, `premium counts ${JSON.stringify(counts)}`);

// bag
const bag = S.newBag();
ok(bag.length === 100 && bag.filter((x) => x === '?').length === 2, 'bag has 100 tiles incl. 2 blanks');

// first move scoring: HELLO across centre, H on 7,5 ... O on 7,9 => DL on col 3? no; DW at centre
const board = new Array(225).fill(null);
const place = (r, c, word, horizontal = true) => word.split('').map((L, i) => ({ index: horizontal ? S.idx(r, c + i) : S.idx(r + i, c), letter: L, blank: false }));
let placed = place(7, 5, 'HELLO');
let v = S.validatePlacement(board, placed);
ok(v.ok && v.horizontal, 'first move geometry valid');
let sc = S.scorePlacement(board, placed, true);
ok(sc.score === 16 && sc.words.length === 1 && sc.words[0].word === 'HELLO', `HELLO through centre scores 16 (got ${sc.score})`);

ok(!S.validatePlacement(board, place(0, 0, 'HELLO')).ok, 'first move must cover centre');
ok(!S.validatePlacement(board, place(7, 7, 'A')).ok, 'first move needs two tiles');

placed.forEach((p) => { board[p.index] = { letter: p.letter, blank: false }; });

// vertical word hooking: "HAT" down from the H at 7,5 -> A at 8,5, T at 9,5 (9,5 is TL)
placed = place(8, 5, 'AT', false);
v = S.validatePlacement(board, placed);
ok(v.ok && v.horizontal === false, 'hook placement valid + vertical');
sc = S.scorePlacement(board, placed, false);
ok(sc.score === 4 + 1 + 3 - 0 && sc.words[0].word === 'HAT', `HAT scores 8 with T on TL (got ${sc.score}, ${sc.words.map((w) => w.word)})`);
ok(!S.validatePlacement(board, place(0, 0, 'AT')).ok, 'disconnected placement rejected');
ok(!S.validatePlacement(board, [{ index: S.idx(8, 5), letter: 'A', blank: false }, { index: S.idx(10, 5), letter: 'T', blank: false }]).ok, 'gap rejected');

// blank counts zero
sc = S.scorePlacement(board, [{ index: S.idx(8, 5), letter: 'A', blank: true }, { index: S.idx(9, 5), letter: 'T', blank: true }], false);
ok(sc.score === 4, `blanks score zero (got ${sc.score})`);

// parallel play forming cross words: put "AS" under "LL"? place A at 8,7 S at 8,8 -> words AS, LA, LS?
// simpler: single tile S at 7,10 making HELLOS
placed = [{ index: S.idx(7, 10), letter: 'S', blank: false }];
v = S.validatePlacement(board, placed);
sc = S.scorePlacement(board, placed, v.horizontal);
ok(v.ok && sc.words[0].word === 'HELLOS' && sc.score === 9, `HELLOS via single S (got ${sc.score})`);

// move generation on the empty board
const empty = new Array(225).fill(null);
t = Date.now();
let moves = S.generateMoves(empty, ['C', 'A', 'T', 'S', 'E', 'R', '?'], dict);
console.log(`empty board: ${moves.length} moves in ${Date.now() - t}ms`);
ok(moves.length > 1000, 'many opening moves');
ok(moves.every((m) => m.placed.some((p) => p.index === S.CENTER)), 'all openings cover centre');
ok(moves.every((m) => dict.has(m.word)), 'all opening words valid');
const bingos = moves.filter((m) => m.bingo);
ok(bingos.length > 0 && bingos[0].score >= 50, `bingos found (${bingos.length}), e.g. ${bingos[0] && bingos[0].word} ${bingos[0] && bingos[0].score}`);

// generation on the built board
t = Date.now();
moves = S.generateMoves(board, ['Q', 'U', 'I', 'Z', 'E', 'D', 'S'], dict);
console.log(`mid-game: ${moves.length} moves in ${Date.now() - t}ms; best ${moves.slice().sort((a, b) => b.score - a.score).slice(0, 3).map((m) => m.word + ':' + m.score).join(' ')}`);
ok(moves.length > 0, 'moves found mid-game');
let bad = 0;
for (const m of moves) {
  const vv = S.validatePlacement(board, m.placed);
  if (!vv.ok) { bad++; continue; }
  const ss = S.scorePlacement(board, m.placed, vv.horizontal);
  if (ss.score !== m.score || !ss.words.every((w) => dict.has(w.word))) bad++;
}
ok(bad === 0, `every generated move is geometrically valid, correctly scored and word-valid (${bad} bad)`);
const keyOf = (m) => m.placed.map((p) => p.index + p.letter + (p.blank ? '?' : '')).sort().join('|');
const keys = new Set(moves.map(keyOf));
ok(keys.size === moves.length, `no duplicate moves (${moves.length - keys.size} dups)`);

// no-fit rack
moves = S.generateMoves(board, ['Q', 'Q', 'Q', 'Q', 'Q', 'Q', 'Q'], dict);
ok(moves.length === 0, 'rack of Qs finds nothing');

// choose move personalities
moves = S.generateMoves(board, ['Q', 'U', 'I', 'Z', 'E', 'D', 'S'], dict);
const best = Math.max(...moves.map((m) => m.score));
const hard = S.chooseMove(moves, 'hard', () => 0);
const easy = S.chooseMove(moves, 'easy', () => 0);
ok(hard.score >= best - 12, `hard plays near best (${hard.word} ${hard.score} / ${best})`);
ok(easy.score < hard.score, `easy plays weaker (${easy.word} ${easy.score})`);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
