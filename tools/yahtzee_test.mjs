// node tools/yahtzee_test.mjs — scoring, joker rules, the several-player rules and the computer players
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const Y = require(path.join(here, '..', 'yahtzee', 'src', 'engine.js'));

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };
const n = (box, dice) => Y.natural(box, dice);

ok(n('ones', [1, 1, 3, 4, 1]) === 3 && n('sixes', [6, 6, 6, 6, 2]) === 24 && n('fours', [1, 2, 3, 5, 6]) === 0, 'upper boxes');
ok(n('threeKind', [3, 3, 3, 4, 5]) === 18 && n('threeKind', [3, 3, 4, 4, 5]) === 0, 'three of a kind');
ok(n('fourKind', [2, 2, 2, 2, 5]) === 13 && n('fourKind', [2, 2, 2, 3, 5]) === 0 && n('fourKind', [6, 6, 6, 6, 6]) === 30, 'four of a kind incl. five of a kind');
ok(n('fullHouse', [2, 2, 3, 3, 3]) === 25 && n('fullHouse', [2, 2, 2, 2, 3]) === 0 && n('fullHouse', [4, 4, 4, 4, 4]) === 0, 'full house (five of a kind is not one)');
ok(n('smallStraight', [1, 2, 3, 4, 6]) === 30 && n('smallStraight', [2, 3, 4, 5, 5]) === 30 && n('smallStraight', [3, 4, 5, 6, 6]) === 30 && n('smallStraight', [1, 2, 3, 5, 6]) === 0, 'small straight');
ok(n('largeStraight', [1, 2, 3, 4, 5]) === 40 && n('largeStraight', [6, 5, 4, 3, 2]) === 40 && n('largeStraight', [1, 2, 3, 4, 6]) === 0, 'large straight');
ok(n('largeStraight', [2, 3, 4, 5, 6]) === 40 && n('smallStraight', [2, 3, 4, 5, 6]) === 30, 'large straight also counts as small');
ok(n('yahtzee', [5, 5, 5, 5, 5]) === 50 && n('yahtzee', [5, 5, 5, 5, 4]) === 0, 'yahtzee');
ok(n('chance', [1, 2, 3, 4, 5]) === 15, 'chance');

// normal options
let s = Y.emptyScores();
let o = Y.options(s, [4, 4, 4, 4, 4]);
ok(!o.meta.joker && o.boxes.yahtzee.score === 50 && o.boxes.yahtzee.allowed && o.boxes.fullHouse.score === 0, 'first yahtzee: not a joker, full house scores 0');
s.ones = 3;
o = Y.options(s, [1, 2, 3, 4, 5]);
ok(o.boxes.ones.allowed === false && o.boxes.ones.score === null, 'filled box unavailable');

// joker: yahtzee box has 50, matching upper box open -> forced there, bonus applies
s = Y.emptyScores(); s.yahtzee = 50;
o = Y.options(s, [3, 3, 3, 3, 3]);
ok(o.meta.joker && o.meta.bonus && o.meta.forcedUpper === 'threes', 'joker forced to Threes with +100 bonus');
ok(o.boxes.threes.allowed && o.boxes.threes.score === 15, 'Threes scores 15');
ok(!o.boxes.fullHouse.allowed && !o.boxes.chance.allowed && !o.boxes.ones.allowed, 'other boxes locked while forced');

// joker: upper box filled -> any lower box with joker values
s.threes = 9;
o = Y.options(s, [3, 3, 3, 3, 3]);
ok(o.meta.joker && !o.meta.forcedUpper, 'joker freed when Threes is filled');
ok(o.boxes.fullHouse.allowed && o.boxes.fullHouse.score === 25 && o.boxes.smallStraight.score === 30 && o.boxes.largeStraight.score === 40, 'joker lower fixed values');
ok(o.boxes.threeKind.score === 15 && o.boxes.fourKind.score === 15 && o.boxes.chance.score === 15, 'joker sums');
ok(!o.boxes.ones.allowed && o.boxes.ones.score === 0, 'upper boxes not allowed while lower open');

// joker: everything lower filled -> must zero an upper box
Y.LOWER.forEach((b) => { if (b !== 'yahtzee') s[b] = 0; });
o = Y.options(s, [3, 3, 3, 3, 3]);
ok(o.meta.mustZeroUpper && o.boxes.ones.allowed && o.boxes.ones.score === 0 && o.boxes.sixes.allowed, 'must zero an upper box');

// yahtzee box zeroed: joker rules apply, no bonus
s = Y.emptyScores(); s.yahtzee = 0; s.fives = 15;
o = Y.options(s, [5, 5, 5, 5, 5]);
ok(o.meta.joker && !o.meta.bonus && o.boxes.fullHouse.allowed && o.boxes.fullHouse.score === 25, 'zeroed yahtzee: joker yes, bonus no');

// totals
s = Y.emptyScores();
Object.assign(s, { ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18, yahtzee: 50, chance: 20 });
let t = Y.totals(s, 2);
ok(t.upper === 63 && t.upperBonus === 35 && t.upperTotal === 98, 'upper bonus at exactly 63');
ok(t.yahtzeeBonus === 200 && t.lowerTotal === 270 && t.grand === 368, `two yahtzee bonuses (grand ${t.grand})`);
ok(t.upperVsPar === 0, 'on par');
s.sixes = 12;
t = Y.totals(s, 0);
ok(t.upperBonus === 0 && t.needForBonus === 6 && t.upperVsPar === -6, 'below par, need 6 more');
ok(Y.filledCount(s) === 8, 'filled count');

// ---------- several players (rules.js) ----------
const R = require(path.join(here, '..', 'yahtzee', 'src', 'rules.js'));
const Bot = require(path.join(here, '..', 'yahtzee', 'src', 'bot.js'));
const { rng } = require(path.join(here, '..', 'shared', 'room.js'));
const throws = (f) => { try { f(); return false; } catch { return true; } };
const freeze = (x) => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(freeze); } return x; };
const fixed = (...d) => ({ int: () => d.shift() - 1 });
const set = (S, i, scores, bonuses = 0) => freeze({ ...S, p: S.p.map((p, k) => (k === i ? { ...p, scores: { ...p.scores, ...scores }, bonuses } : p)) });

let S = freeze(R.init({}, 2));
ok(R.turn(S) === 0 && S.p.length === 2, 'starts with the first player');
const bad = (S, i, m) => throws(() => R.apply(S, i, m, rng('x')));
ok([null, 0, 5, 'r', [], {}, { r: 1 }, { r: -1 }, { r: 0.5 }, { r: '0' }, { r: null }, { r: NaN }, { s: 'ones' }, { auto: 2 }, { r: 0, s: 'ones' }, { x: 1 }].every((m) => bad(S, 0, m)), 'nonsense and scoring before rolling are refused');
ok(bad(S, 1, { r: 0 }), 'only the player whose turn it is can move');
let S1 = freeze(R.apply(S, 0, { r: 0 }, fixed(2, 2, 3, 4, 6)));
ok(String(S1.dice) === '2,2,3,4,6' && S1.rolls === 1 && S.rolls === 0, 'first roll');
let S2 = freeze(R.apply(S1, 0, { r: 0b00011 }, fixed(2, 5, 2)));
ok(String(S2.dice) === '2,2,2,5,2' && S2.held.join() === 'true,true,false,false,false', 'held dice stay put');
ok([31, 32, 1e9, 1.5].every((r) => bad(S1, 0, { r })), 'impossible holds are refused');
let S3 = freeze(R.apply(S2, 0, { r: 0b10111 }, fixed(2)));
ok(bad(S3, 0, { r: 0 }) && bad(S3, 0, { r: 1 }), 'no fourth roll');
ok(['nope', '__proto__', 'constructor', undefined, 3].every((x) => bad(S3, 0, { s: x })), 'unknown boxes are refused');
let S4 = freeze(R.apply(S3, 0, { s: 'yahtzee' }, rng('x')));
ok(S4.p[0].scores.yahtzee === 50 && S4.p[0].yahtzees === 1 && R.turn(S4) === 1 && S4.rolls === 0 && S3.p[0].scores.yahtzee === null, 'scoring passes the turn');
const five = (S) => freeze(R.apply(S, 0, { r: 0 }, fixed(4, 4, 4, 4, 4)));
let J = five(set(R.init({}, 2), 0, { yahtzee: 50 }));
ok(bad(J, 0, { s: 'chance' }) && bad(J, 0, { s: 'yahtzee' }), 'joker must use the matching upper box');
J = R.apply(J, 0, { s: 'fours' }, rng('x'));
ok(J.p[0].scores.fours === 20 && J.p[0].bonuses === 1 && R.total(J, 0) === 170, 'second Yahtzee: 100 bonus');
J = R.apply(five(set(R.init({}, 2), 0, { yahtzee: 50, fours: 12 })), 0, { s: 'largeStraight' }, rng('x'));
ok(J.p[0].scores.largeStraight === 40 && J.p[0].bonuses === 1, 'joker fills a straight');
J = R.apply(five(set(R.init({}, 2), 0, { yahtzee: 0, fours: 12 })), 0, { s: 'fullHouse' }, rng('x'));
ok(J.p[0].scores.fullHouse === 25 && J.p[0].bonuses === 0, 'joker after a zero: no bonus');
// skipping
ok(throws(() => R.apply(S, 1, R.skip(S, 0), rng('x'))), 'a skip only fits the current player');
let K = R.apply(S1, 0, R.skip(S1, 0), rng('x'));
ok(R.turn(K) === 1 && K.last.auto && String(K.dice) === String(S1.dice), 'skip keeps dice already rolled');
K = R.apply(S, 0, R.skip(S, 0), fixed(2, 2, 2, 3, 3));
ok(K.p[0].scores.fullHouse === 25 && Y.filledCount(K.p[0].scores) === 1, 'skip with no dice rolls once and takes the best box');
const allBut = Object.fromEntries(Y.ALL.filter((b) => b !== 'ones' && b !== 'largeStraight').map((b) => [b, 10]));
K = R.apply(set(S, 0, allBut), 0, R.skip(), fixed(2, 2, 3, 5, 6));
ok(K.p[0].scores.ones === 0 && K.p[0].scores.largeStraight === null, 'nothing to take: the cheapest box gets the zero');

// whole games: frozen states prove nothing is changed in place, and a replay of the moves ends the same
let same = true, legal = true, sums = true;
for (let g = 0; g < 60; g++) {
  const n = 2 + g % 5, r = rng('game' + g), log = []; let s = freeze(R.init({}, n));
  while (R.turn(s) >= 0) {
    const i = R.turn(s), m = r() < 0.05 ? R.skip(s, i) : r() < 0.3 ? (s.rolls && r() < 0.5 ? { s: Y.ALL.filter((b) => Y.options(s.p[i].scores, s.dice).boxes[b].allowed)[0] } : s.rolls < 3 ? { r: s.rolls ? r.int(31) : 0 } : R.skip(s, i)) : Bot.move(s.p[i], s.dice, s.rolls, Bot.LEVELS[g % 3], r);
    log.push(m); s = freeze(R.apply(s, i, m, rng(g + '/' + log.length)));
    if (s.rolls > 3 || s.dice.some((d) => !(d >= 1 && d <= 6))) legal = false;
  }
  let t = R.init({}, n); log.forEach((m, k) => { t = R.apply(t, R.turn(t), JSON.parse(JSON.stringify(m)), rng(g + '/' + (k + 1))); });
  if (JSON.stringify(t) !== JSON.stringify(s)) same = false;
  if (!s.p.every((p) => Y.filledCount(p.scores) === 13) || bad(s, s.t, { r: 0 }) === false) legal = false;
  const rank = R.ranking(s), w = R.winners(s); if (rank[0].total !== R.total(s, w[0]) || rank.filter((x) => x.place === 1).length !== w.length) sums = false;
}
ok(same, 'replaying 60 games gives the same result'); ok(legal, 'every card is filled, then no more moves'); ok(sums, 'winners and ranking agree');
let tie = R.init({}, 3); tie = set(set(set(tie, 0, { chance: 20 }), 1, { chance: 25 }), 2, { chance: 25 });
ok(R.winners(tie).join() === '1,2' && R.ranking(tie).map((x) => x.i + ':' + x.place).join() === '1:1,2:1,0:3', 'ties share a place');

// ---------- the computer players ----------
const one = (scores, dice, rolls, level) => Bot.move({ scores: { ...Y.emptyScores(), ...scores }, bonuses: 0 }, dice, rolls, level, rng('m'));
ok(one({}, [5, 5, 5, 5, 5], 1, 'hard').s === 'yahtzee' && one({}, [1, 2, 3, 4, 5], 1, 'hard').s === 'largeStraight', 'hard stops on a made hand');
ok(one({}, [6, 6, 6, 1, 2], 1, 'hard').r === 0b00111, 'hard keeps three sixes');
ok(one({ yahtzee: 50 }, [3, 3, 3, 3, 3], 3, 'hard').s === 'threes', 'hard obeys the joker rule');
const avg = {}; let slow = 0;
for (const [level, games] of [['easy', 1500], ['medium', 800], ['hard', 800]]) {
  let total = 0;
  for (let g = 0; g < games; g++) {
    const r = rng(level + g); let s = R.init({}, 1);
    while (R.turn(s) >= 0) { const t0 = performance.now(), m = Bot.move(s.p[0], s.dice, s.rolls, level, r); if (g) slow = Math.max(slow, performance.now() - t0); s = R.apply(s, 0, m, r); }
    total += R.total(s, 0);
  }
  avg[level] = total / games;
}
console.log(`     average alone: easy ${avg.easy.toFixed(1)}, medium ${avg.medium.toFixed(1)}, hard ${avg.hard.toFixed(1)}; slowest decision ${slow.toFixed(1)} ms`);
ok(avg.hard > avg.medium + 20 && avg.medium > avg.easy + 20 && avg.easy > 120, 'hard beats medium beats easy');
ok(avg.hard > 240, 'hard averages over 240');

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
