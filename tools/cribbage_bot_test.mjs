// The computer opponent: legal, quick, honest, and Hard > Medium > Easy.   node tools/cribbage_bot_test.mjs
import { createRequire } from 'module';
import assert from 'assert';
const require = createRequire(import.meta.url);
const Crib = require('../cribbage/src/engine.js');
const Bot = require('../cribbage/src/bot.js');

const freeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
function rng(seed) { // small seeded generator so a run can be repeated
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}

// ---- the quick counters agree with the engine ----
{
  const r = rng(1);
  for (let i = 0; i < 50000; i++) {
    const d = new Set(); while (d.size < 8) d.add(Math.floor(r() * 52));
    const c = [...d], hand = c.slice(0, 4), crib = i % 2 === 1;
    assert.equal(Bot.countHand(hand, c[4], crib), Crib.scoreHand(hand, c[4], crib).total);
    const pile = []; let n = 0;
    for (const x of c) { if (n + Crib.valOf(x) > 31) break; pile.push(x); n += Crib.valOf(x); }
    assert.equal(Bot.pegPoints(pile.map(Crib.rankOf), 0, pile.length, n), Crib.scorePegging(pile).pts);
  }
  console.log('ok quick hand and pegging counts match the engine (50,000 each)');
}

// ---- known positions ----
{
  const C = (s) => '♠♥♦♣'.indexOf(s.slice(-1)) * 13 + Crib.RANKS.indexOf(s.slice(0, -1));
  const toss = (hand, dealer) => Bot.choose({ phase: 'discard', you: 1, dealer, hand: hand.split(' ').map(C) }, 'hard').cards.map(Crib.nameOf).join(' ');
  assert.equal(toss('5♠ 5♥ 5♦ J♣ 2♠ 8♥', 0), '2♠ 8♥');
  assert(!toss('5♠ 5♥ 9♦ K♣ Q♠ 2♥', 0).includes('5'), 'never feeds a five to their crib here');
  console.log('ok sensible discards in known hands');
}

// ---- play whole games ----
let slowest = 0, decisions = 0;
function game(seed, levels, check) {
  const G = Crib.createGame(['A', 'B'], seed), r = rng(typeof seed === 'number' ? seed + 7 : 7);
  let steps = 0;
  while (G.phase !== 'over') {
    assert(++steps < 3000, 'game did not finish');
    let moved = false;
    for (const seat of [0, 1]) {
      const view = freeze(JSON.parse(JSON.stringify(Crib.viewFor(G, seat)))), k = Math.floor(r() * 2 ** 31);
      const t = performance.now(), a = Bot.choose(view, levels[seat], rng(k));
      if (!a) continue;
      if (levels[seat] === 'hard') { slowest = Math.max(slowest, performance.now() - t); decisions++; }
      if (check) check(G, seat, a, k);
      const res = Crib.apply(G, seat, a);
      assert(res.ok, `illegal ${levels[seat]} move in ${G.phase}: ${res.err} ${JSON.stringify(a)}`);
      moved = true; break;
    }
    if (!moved) assert(Crib.apply(G, 0, G.phase === 'cut4deal' ? { t: 'begin' } : { t: 'next', k: Crib.stepKey(G) }).ok, 'stuck in ' + G.phase);
  }
  return G;
}

// ---- decides from its own view only: reshuffling everything it can't see changes nothing ----
{
  let n = 0;
  const check = (levels) => (G, seat, a, k) => {
    if (a.t === 'cut') return;
    const H = JSON.parse(JSON.stringify(G)), other = 1 - seat, r = rng(k + 1);
    const hidden = [...H.hands[other], ...H.deck, ...H.tossed[other]];
    for (let i = hidden.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [hidden[i], hidden[j]] = [hidden[j], hidden[i]]; }
    H.hands[other] = hidden.splice(0, H.hands[other].length);
    H.tossed[other] = hidden.splice(0, H.tossed[other].length);
    H.deck = hidden; H.crib = [...H.tossed[0], ...H.tossed[1]]; H.kept = [[], []]; H.rnd = [1, 2, 3, 4];
    assert.deepEqual(Bot.choose(Crib.viewFor(H, seat), levels[seat], rng(k)), a, 'decision depended on hidden cards');
    // Anything inferred from a "Go" must be true of the real hand.
    if (G.phase === 'peg') { const f = Bot.floorFromGos(Crib.viewFor(G, seat)); assert(G.hands[other].every((c) => Crib.valOf(c) >= f), 'wrong inference from a Go'); }
    n++;
  };
  for (let g = 0; g < 150; g++) for (const lv of [['hard', 'medium'], ['easy', 'hard']]) game(g, lv, check(lv));
  console.log(`ok ${n} decisions unchanged when the hidden cards are reshuffled`);
}

// ---- strength: each deal is played twice with the seats swapped ----
function match(a, b, games) {
  let wins = 0, margin = 0;
  for (let i = 0; i < games; i++) {
    const me = i % 2, G = game(1000 + (i >> 1), me ? [b, a] : [a, b]);
    wins += G.winner === me; margin += G.scores[me] - G.scores[1 - me];
  }
  const p = wins / games, z = (p - 0.5) / Math.sqrt(0.25 / games);
  console.log(`ok ${a} beat ${b} in ${(p * 100).toFixed(1)}% of ${games} games, by ${(margin / games).toFixed(1)} points on average`);
  assert(z > 4, `${a} is not clearly better than ${b} (z=${z.toFixed(1)})`);
}
match('medium', 'easy', 2000);
match('hard', 'medium', 3000);
match('hard', 'easy', 1000);
console.log(`ok every game finished; slowest of ${decisions} Hard decisions ${slowest.toFixed(1)} ms`);
assert(slowest < 50, 'Hard is too slow');
