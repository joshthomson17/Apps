// Engine tests: node tools/cribbage_test.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const Crib = require('../cribbage/src/engine.js');

let fails = 0;
function eq(actual, expected, msg) {
  if (actual !== expected) {
    fails++;
    console.error(`FAIL: ${msg} — expected ${expected}, got ${actual}`);
  } else {
    console.log(`ok: ${msg}`);
  }
}

// card helper: C('5♥')
const R = { A: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 7, 9: 8, 10: 9, J: 10, Q: 11, K: 12 };
const S = { '♠': 0, '♥': 1, '♦': 2, '♣': 3 };
const C = (s) => { const suit = s.slice(-1), rank = s.slice(0, -1); return S[suit] * 13 + R[rank]; };
const H = (...ss) => ss.map(C);

// ---- scoreHand ----
eq(Crib.scoreHand(H('5♥', '5♦', '5♣', 'J♠'), C('5♠'), false).total, 29, 'perfect 29 hand');
eq(Crib.scoreHand(H('5♠', '5♥', '5♦', '5♣'), C('10♠'), false).total, 28, 'four fives + ten = 28');
eq(Crib.scoreHand(H('A♠', '2♠', '3♠', '4♠'), C('5♥'), false).total, 11, 'A-5 run + flush = 11');
eq(Crib.scoreHand(H('A♠', '2♠', '3♠', '4♠'), C('5♥'), true).total, 7, 'same in crib (no 4-flush) = 7');
eq(Crib.scoreHand(H('A♠', '2♠', '3♠', '4♠'), C('5♠'), true).total, 12, 'crib 5-card flush = 12');
eq(Crib.scoreHand(H('J♥', '2♠', '7♦', 'K♣'), C('4♥'), false).total, 1, 'his nobs only = 1');
eq(Crib.scoreHand(H('4♠', '4♥', '5♦', '6♣'), C('6♦'), false).total, 24, 'double-double run = 24');
eq(Crib.scoreHand(H('7♠', '8♥', '9♦', '10♣'), C('J♦'), false).total, 7, 'run of 5 + one fifteen = 7');
eq(Crib.scoreHand(H('K♥', '10♠', '4♦', '2♣'), C('8♦'), false).total, 0, 'nineteen hand = 0');
eq(Crib.scoreHand(H('6♠', '7♥', '8♦', '8♣'), C('9♦'), false).total, 16, '6-7-8-8-9 = 16');

// ---- scorePegging ----
eq(Crib.scorePegging(H('5♥', '10♠')).pts, 2, 'peg fifteen');
eq(Crib.scorePegging(H('7♠', '8♥')).pts, 2, 'peg 7+8 fifteen');
eq(Crib.scorePegging(H('K♠', 'K♥', 'K♦')).pts, 6, 'peg pair royal');
eq(Crib.scorePegging(H('4♠', '6♥', '5♦')).pts, 5, 'peg run of 3 + fifteen');
eq(Crib.scorePegging(H('10♠', '10♥', 'J♦', 'A♠')).pts, 2, 'peg thirty-one');
eq(Crib.scorePegging(H('2♠', '3♥', '4♦', '5♠', '6♥')).pts, 5, 'peg run of 5 (count 20)');
eq(Crib.scorePegging(H('3♠', '5♥', '4♦')).pts, 3, 'peg out-of-order run');
eq(Crib.scorePegging(H('3♠', '5♥', '4♦', '4♣')).pts, 2, 'peg pair breaks run');
eq(Crib.scorePegging(H('8♠', '7♥', '7♦')).pts, 2, 'peg pair only (count 22)');

// ---- full-game soak ----
let maxRounds = 0;
for (let g = 0; g < 300; g++) {
  const G = Crib.createGame(['A', 'B']);
  Crib.apply(G, 0, { t: 'begin' });
  let guard = 0;
  while (G.phase !== 'over') {
    if (++guard > 5000) { fails++; console.error('FAIL: game did not terminate'); break; }
    const before = G.scores.slice();
    let res;
    if (G.phase === 'discard') {
      const seat = G.discarded[0] ? 1 : 0;
      const h = G.hands[seat];
      res = Crib.apply(G, seat, { t: 'discard', cards: [h[0], h[1]] });
    } else if (G.phase === 'cut') {
      res = Crib.apply(G, 1 - G.dealer, { t: 'cut' });
    } else if (G.phase === 'peg') {
      const seat = G.peg.turn;
      const legal = G.hands[seat].filter((c) => G.peg.count + Crib.valOf(c) <= 31);
      if (!legal.length) { fails++; console.error('FAIL: turn given to player with no legal play'); break; }
      res = Crib.apply(G, seat, { t: 'play', card: legal[Math.floor(Math.random() * legal.length)] });
    } else if (G.phase === 'show') {
      res = Crib.apply(G, Math.random() < 0.5 ? 0 : 1, { t: 'next', k: Crib.stepKey(G) });
    } else {
      fails++; console.error(`FAIL: unexpected phase ${G.phase}`); break;
    }
    if (!res.ok) { fails++; console.error(`FAIL: action rejected in ${G.phase}: ${res.err}`); break; }
    if (G.scores[0] < before[0] || G.scores[1] < before[1]) { fails++; console.error('FAIL: score decreased'); break; }
  }
  if (G.phase === 'over') {
    if (G.scores[G.winner] !== 121) { fails++; console.error('FAIL: winner not at 121'); }
    if (G.scores[1 - G.winner] >= 121) { fails++; console.error('FAIL: both at 121'); }
    maxRounds = Math.max(maxRounds, G.round);
  }
}
console.log(`ok: 300 random games completed (longest: ${maxRounds} rounds)`);

// stale 'next' guard
{
  const G = Crib.createGame(['A', 'B']);
  const r = Crib.apply(G, 0, { t: 'next', k: 'bogus' });
  eq(r.ok, false, 'stale next rejected');
}

// view sanitization: guest view must not leak host hand or deck
{
  const G = Crib.createGame(['A', 'B']);
  Crib.apply(G, 0, { t: 'begin' });
  const v = JSON.stringify(Crib.viewFor(G, 1));
  eq(/"deck"/.test(v), false, 'view has no deck');
  const v1 = Crib.viewFor(G, 1);
  eq(v1.hand.length, 6, 'guest sees own 6 cards');
  eq(v1.oppCount, 6, 'guest sees only opp count');
  eq('hands' in v1, false, 'view has no raw hands');
  eq('rnd' in v1, false, 'view has no generator state');
}

// ---- determinism: same seed + same ordered actions = identical state ----
{
  const legal = (G) => {
    if (G.phase === 'cut4deal') return [0, { t: 'begin' }];
    if (G.phase === 'discard') { const s = G.discarded[0] ? 1 : 0; return [s, { t: 'discard', cards: G.hands[s].slice(1, 3) }]; }
    if (G.phase === 'cut') return [1 - G.dealer, { t: 'cut' }];
    if (G.phase === 'peg') return [G.peg.turn, { t: 'play', card: G.hands[G.peg.turn].filter((c) => G.peg.count + Crib.valOf(c) <= 31).pop() }];
    if (G.phase === 'show') return [0, { t: 'next', k: Crib.stepKey(G) }];
    return [0, { t: 'rematch' }];
  };
  let same = true, json = true;
  for (const seed of ['table-1', 'table-2', 0, 12345]) {
    let G = Crib.createGame(['A', 'B'], seed);
    const log = [], states = [JSON.stringify(G)];
    while (log.length < 700) { // several games, rematches included
      const [seat, a] = legal(G);
      if (!Crib.apply(G, seat, a).ok) { same = false; break; }
      log.push([seat, a]); states.push(JSON.stringify(G));
      if (log.length % 50 === 0) G = JSON.parse(JSON.stringify(G)); // saving and loading changes nothing
    }
    const R = Crib.createGame(['A', 'B'], seed);
    if (JSON.stringify(R) !== states[0]) same = false;
    log.forEach(([seat, a], i) => { Crib.apply(R, seat, a); if (JSON.stringify(R) !== states[i + 1]) same = false; });
    if (JSON.stringify(R) !== JSON.stringify(G)) json = false;
  }
  eq(same, true, 'same seed and actions replay to an identical state at every step');
  eq(json, true, 'state survives a JSON round trip mid-game');

  const deal = (seed) => { const G = Crib.createGame(['A', 'B'], seed); Crib.apply(G, 0, { t: 'begin' }); return JSON.stringify([G.hands, G.deck]); };
  eq(new Set(Array.from({ length: 500 }, (_, i) => deal(i))).size, 500, 'different seeds deal differently');
  eq(deal() !== deal(), true, 'no seed gives an unpredictable deal');
  const seen = new Array(52).fill(0);
  for (let i = 0; i < 20000; i++) JSON.parse(deal('u' + i))[0].flat().forEach((c) => seen[c]++);
  const want = 20000 * 12 / 52;
  eq(seen.every((n) => Math.abs(n - want) < want * 0.08), true, 'seeded deals are even across the deck');
}

if (fails) { console.error(`\n${fails} failure(s)`); process.exit(1); }
console.log('\nAll tests passed.');
