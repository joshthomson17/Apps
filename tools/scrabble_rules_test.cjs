// The rules for a game with friends: bots play whole games through rules.js.
//   node tools/scrabble_rules_test.cjs [games per table size]
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = path.join(__dirname, '..', 'scrabble');
const S = require(path.join(src, 'src/engine.js')), R = require(path.join(src, 'src/rules.js')), Room = require('../shared/room.js');
const text = fs.readFileSync(path.join(src, 'words.txt'), 'utf8'), dict = S.Dictionary.unpack(structuredClone(new S.Dictionary(text).pack()));
assert.equal(dict.size, 267751); assert(dict.has('QUIXOTRY') && !dict.has('QUIXOTRYS'));
assert.throws(() => R.init(R.cfg(), 2, Room.rng('a')), /word list/);
R.use(dict, S.wordsId(text));
assert.equal(S.wordsId(text), S.wordsId(text + '\n')); assert.notEqual(S.wordsId(text), S.wordsId(text.replace('HE', 'HX')));

const freeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
const count = (l) => l.slice().sort().join('');
const FULL = count(Object.entries(S.TILE_DISTRIBUTION).flatMap(([l, n]) => Array(n).fill(l)));
const tiles = (s) => count(s.bag.concat(...s.racks, s.board.filter(Boolean).map((t) => (t.blank ? '?' : t.letter))));
const no = (s, m, why, i = s.t) => assert.throws(() => R.apply(s, i, m, Room.rng('x')), why || Error, JSON.stringify(m));
const PASS = { t: 'pass' }, SKIP = R.skip();

/* ---------- whole games ---------- */
function game(n, seed) {
  const bot = Room.rng('bot' + seed), step = (k) => Room.rng(seed + '/' + k), log = [];
  let s = freeze(R.init(freeze(R.cfg()), n, step('init')));
  assert(s.racks.every((r) => r.length === 7) && s.bag.length === 100 - 7 * n);
  while (R.turn(s) >= 0) {
    const i = R.turn(s), roll = bot(); let m = null;
    if (roll < 0.03) m = PASS;
    else if (roll < 0.06) m = SKIP; // away for a turn
    else if (roll < 0.1 && s.bag.length >= 7) m = { t: 'swap', l: s.racks[i].slice(0, 1 + bot.int(s.racks[i].length)) };
    else { const mv = S.chooseMove(S.generateMoves(s.board, s.racks[i], dict), ['easy', 'medium', 'hard'][bot.int(3)], bot); if (mv) m = { t: 'play', p: mv.placed.map((p) => [p.index, p.letter, p.blank ? 1 : 0]) }; else m = s.bag.length >= 7 ? { t: 'swap', l: s.racks[i].slice() } : PASS; }
    const next = freeze(R.apply(s, i, freeze(JSON.parse(JSON.stringify(m))), step(log.length)));
    assert.equal(tiles(next), FULL, 'tiles went missing');
    assert.equal(next.log.length, log.length + 1); assert(next.racks.every((r) => r.length <= 7 && (r.length === 7 || !next.bag.length)));
    log.push(m); s = next; assert(log.length < 400, 'never ends');
  }
  // Replaying the same moves gives the same game to the letter.
  let again = R.init(R.cfg(), n, step('init')); log.forEach((m, k) => { again = R.apply(again, again.t, m, step(k)); });
  assert.deepEqual(again, s); assert.equal(JSON.stringify(again), JSON.stringify(s));
  // Scores are what was scored, plus the leftovers.
  const left = s.racks.map((r) => r.reduce((a, l) => a + S.LETTER_VALUES[l], 0)), sum = left.reduce((a, b) => a + b, 0);
  s.scores.forEach((v, i) => assert.equal(v, s.log.filter((e) => e.i === i).reduce((a, e) => a + e.score, 0) + (s.over.out === i ? sum : -left[i])));
  if (s.over.out >= 0) assert(!s.bag.length && !s.racks[s.over.out].length); else assert(s.dry >= 6);
  no(s, PASS, /turn/, 0);
  assert(R.winners(s).every((i) => s.scores[i] === Math.max(...s.scores)));
  return { out: s.over.out >= 0, turns: log.length };
}
const each = +(process.argv[2] || 120), t0 = Date.now(), tally = {};
for (const n of [2, 3, 4]) { let out = 0, turns = 0; for (let k = 0; k < each; k++) { const g = game(n, n + '.' + k); out += g.out; turns += g.turns; } tally[n] = `${out}/${each} went out, ${(turns / each).toFixed(0)} turns`; }
console.log('ok whole games', JSON.stringify(tally), ((Date.now() - t0) / 1000).toFixed(0) + 's');

/* ---------- what is refused ---------- */
const at = (r, c, w, down) => w.split('').map((l, k) => [down ? S.idx(r + k, c) : S.idx(r, c + k), l.toUpperCase(), l === l.toLowerCase() ? 1 : 0]);
const play = (...a) => ({ t: 'play', p: at(...a) });
const base = R.init(R.cfg(), 3, Room.rng('deal')), hand = (...racks) => freeze({ ...base, racks });
let s = hand([...'HELLO?X'], [...'ATSQZJV'], [...'EEEEEEE']);
no(s, play(7, 5, 'HELLO'), /turn/, 1);
no(s, play(0, 0, 'HELLO'), /star/); no(s, play(7, 7, 'X'), /two letters/); no(s, play(7, 5, 'HALLO'), /rack/);
no(s, play(7, 5, 'HELOL'), /HELOL isn’t/); no(s, { t: 'play', p: [] }, /some tiles/); no(s, { t: 'play', p: at(7, 7, 'HE').concat(at(9, 9, 'LO')) }, /single row/);
no(s, { t: 'play', p: [[112, 'H', 0], [114, 'E', 0]] }, /unbroken/); no(s, { t: 'play', p: [[112, 'H', 0], [112, 'E', 0]] }, /one square/);
for (const junk of [null, 0, 'pass', {}, { t: 'win' }, { t: 'play' }, { t: 'play', p: 'HELLO' }, { t: 'play', p: [null] }, { t: 'play', p: [[-1, 'H', 0]] }, { t: 'play', p: [[1.5, 'H', 0]] }, { t: 'play', p: [[112, '?', 1]] }, { t: 'play', p: [[112, 'he', 0]] }, { t: 'swap' }, { t: 'swap', l: [] }, { t: 'swap', l: ['Q'] }, { t: 'swap', l: ['H', 'H'] }, { t: 'swap', l: [...'HELLO?XX'] }]) no(s, junk);
let a = R.apply(s, 0, play(7, 5, 'HELLo'), Room.rng('x')); // the blank stands in for the O
assert.equal(a.scores[0], 14); assert.equal(count(a.racks[0].slice(0, 2)), 'OX'); assert(a.board[S.idx(7, 9)].blank && a.log[0].main === 'HELLO'); assert.deepEqual(a.last, at(7, 5, 'HELLO').map((x) => x[0])); assert.equal(s.board[112], null);
a = freeze(a);
no(a, play(0, 0, 'AT'), /connect/); no(a, { t: 'play', p: [[S.idx(7, 5), 'A', 0]] }, /taken/); no(a, play(6, 5, 'TA'), /TH isn’t/);
a = R.apply(a, 1, { t: 'swap', l: [...'QZJ'] }, Room.rng('x')); assert.equal(a.racks[1].length, 7); assert.equal(a.log[1].n, 3); assert.equal(JSON.stringify(a.log[1]).includes('Q'), false);
no({ ...s, bag: [...'ABCDEF'] }, { t: 'swap', l: ['H'] }, /too few/);
let warned = 0; R.onMismatch = () => { warned++; };
for (const c of [null, {}, { v: 1, words: 'old' }, { v: 0, words: R.cfg().words }]) assert.throws(() => R.init(c, 2, Room.rng('a')));
assert.equal(warned, 4); assert.throws(() => R.init(R.cfg(), 1, Room.rng('a'))); assert.throws(() => R.init(R.cfg(), 5, Room.rng('a')));
console.log('ok illegal moves are refused');

/* ---------- how it ends ---------- */
const run = (x, ...ms) => ms.reduce((y, m) => { assert(!y.over, 'ended early'); return R.apply(y, y.t, m, Room.rng('x')); }, x);
const start = (n) => R.init(R.cfg(), n, Room.rng('end')), times = (n, m) => Array(n).fill(m);
s = run(start(2), ...times(5, PASS)); assert(!s.over); s = run(s, PASS); assert(s.over && s.over.out === -1 && s.over.adj.every((v) => v <= 0));
assert(run(start(3), ...times(6, PASS)).over); s = run(start(4), ...times(7, PASS)); assert(!s.over); assert(run(s, PASS).over);
s = run(start(2), ...times(5, PASS).flatMap((p) => [p, SKIP])); assert(!s.over, 'skips are not turns'); assert(run(s, PASS).over);
s = run(start(2), PASS, ...times(30, SKIP)); assert(!s.over && s.dry === 1);
s = run(start(4), ...times(2, [PASS, PASS, SKIP, SKIP]).flat(), PASS, PASS); assert(s.over && s.dry === 6, 'two left of four');
s = run({ ...hand([...'HELLO'], [...'AQ'], ['?', 'E']), bag: [] }, play(7, 5, 'HELLO')); // going out
assert.deepEqual(s.over, { out: 0, adj: [12, -11, -1] }); assert.deepEqual(s.scores, [28, -11, -1]); assert.deepEqual(R.winners(s), [0]); assert.equal(R.turn(s), -1);
s = run({ ...hand([...'HELLO'], [...'AQ'], ['?', 'E']), bag: ['A'] }, play(7, 5, 'HELLO')); assert(!s.over && s.racks[0].length === 1 && !s.bag.length, 'the bag still had one');
assert.deepEqual(R.winners({ scores: [5, 9, 9] }), [1, 2]);
console.log('ok endings and final scores');
