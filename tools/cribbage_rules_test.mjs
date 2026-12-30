// Cribbage as the shared room plays it: whole games, exact replays, no illegal moves.   node tools/cribbage_rules_test.mjs
import { createRequire } from 'module';
import assert from 'assert';
const require = createRequire(import.meta.url);
const Crib = require('../cribbage/src/engine.js'), Rules = require('../cribbage/src/rules.js'), Bot = require('../cribbage/src/bot.js'), Room = require('../shared/room.js');
const freeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
const J = JSON.stringify;

const tries = { early: 0, bad: 0 };
function game(seed) {
  const start = () => freeze(Rules.init({}, 2, Room.rng(seed + 'start'))), log = [], states = [];
  let S = start(), shows = 0;
  assert(S.mark.phase === 'cut4deal' && S.marks === 1 && S.G.phase === 'discard' && S.G.round === 1);
  while (Rules.turn(S) >= 0) {
    assert(log.length < 600, 'game did not finish');
    const i = Rules.turn(S), G = S.G, rnd = () => Room.rng(seed + log.length);
    const move = Bot.choose(Crib.viewFor(G, i), i ? 'hard' : 'medium', Room.rng(seed + 'b' + log.length));
    assert(move && (move.t === 'discard' || move.t === 'play'), 'only real choices are asked for');
    if (G.phase === 'discard') assert.equal(i, G.discarded[1 - G.dealer] ? G.dealer : 1 - G.dealer, 'non-dealer discards first');

    // The wrong seat, someone else's card, and made-up moves are all refused.
    const them = G.hands[1 - i], bad = [null, 0, {}, { t: 'begin' }, { t: 'cut' }, { t: 'next', k: Crib.stepKey(G) }, { t: 'rematch' }, { t: 'play', card: them[0] }, { t: 'play', card: G.deck[0] }, { t: 'play', card: 99 }, { t: 'discard' }, { t: 'discard', cards: [G.hands[i][0], them[0]] }, { t: 'discard', cards: [G.hands[i][0], G.hands[i][0]] }, { t: 'discard', cards: G.hands[i].slice(0, 3) }];
    if (G.phase === 'peg') bad.push(...G.hands[i].filter((c) => G.peg.count + Crib.valOf(c) > 31).map((card) => ({ t: 'play', card })));
    for (const m of bad) { assert.throws(() => Rules.apply(S, i, m, rnd()), Error, 'accepted ' + J(m)); tries.bad++; }
    assert.throws(() => Rules.apply(S, 1 - i, move, rnd())); tries.early++;

    const was = J(S), next = freeze(Rules.apply(S, i, move, rnd()));
    assert.equal(J(S), was, 'the old state changed');
    if (next.marks > S.marks) { // walking through the snapshot ends where the game really is
      shows++;
      const walk = JSON.parse(J(next.mark));
      while (walk.phase === 'show' && walk.show.step < 2) assert(Crib.apply(walk, 0, { t: 'next', k: Crib.stepKey(walk) }).ok);
      assert.deepEqual(walk.scores, next.G.scores); assert.equal(walk.winner, next.G.winner);
      if (walk.phase === 'show') assert(next.G.phase === 'discard' && next.G.round === walk.round + 1 && next.G.dealer === 1 - walk.dealer);
    } else assert.deepEqual(next.mark, S.mark);
    assert(['discard', 'peg', 'over'].includes(next.G.phase), 'stuck waiting in ' + next.G.phase);
    log.push([i, move]); S = next; states.push(J(S));
  }
  assert.deepEqual(Rules.winners(S), [S.G.winner]); assert(S.G.scores[S.G.winner] === 121 && S.mark.phase !== 'discard');
  assert.equal(shows, S.G.round); assert.equal(S.G.rnd, null);
  let R = start(); log.forEach(([i, m], k) => { R = Rules.apply(R, i, m, Room.rng(seed + k)); assert.equal(J(R), states[k], 'replay differs'); });
  return { moves: log.length, winner: S.G.winner, first: S.mark.dealer };
}

const N = 400, out = Array.from({ length: N }, (_, k) => game('g' + k));
console.log(`ok ${N} whole games finished and replayed exactly (${out.reduce((a, g) => a + g.moves, 0)} moves)`);
console.log(`ok ${tries.bad + tries.early} illegal or out-of-turn moves refused; no state was changed by a move`);
for (const n of [1, 3]) assert.throws(() => Rules.init({}, n, Room.rng('x')));
const S = Rules.init({}, 2, Room.rng('same')), i = Rules.turn(S);
const a = Rules.apply(S, i, { t: 'discard', cards: S.G.hands[i].slice(0, 2) }, Room.rng('1'));
const cut = new Set(Array.from({ length: 200 }, (_, k) => Rules.apply(a, 1 - i, { t: 'discard', cards: a.G.hands[1 - i].slice(0, 2) }, Room.rng('c' + k)).G.starter));
assert(cut.size > 30, 'the cut comes from the random source it is given'); console.log('ok only for two players; the cut and deals use the room’s random source');
