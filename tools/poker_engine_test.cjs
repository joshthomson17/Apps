// Rules tests for the poker engine: evaluator vs brute force, side pots, betting rules, random soak.
//   node tools/poker_engine_test.cjs
'use strict';
const E = require('../poker/src/engine.js'), assert = require('assert');
const { rng } = require('./poker_sim.cjs');
const C = (s) => s.split(' ').map((x) => E.RANKS.indexOf(x[0]) + 13 * 'shcd'.indexOf(x[1]));
let n = 0; const ok = (name, f) => { f(); n++; };

ok('hand names', () => {
  const t = [['As Ks Qs Js Ts 2h 3d', 'Royal flush'], ['As 2s 3s 4s 5s Kh Kd', 'Straight flush, Five high'], ['9s 9h 9c 9d 2s 3s 4s', 'Four Nines'],
    ['6s 6h 6c 2d 2s 3s 3h', 'Full house, Sixes over Threes'], ['As 9s 7s 4s 2s Ah Ad', 'Flush, Ace high'], ['As 2h 3d 4c 5s 9h Kd', 'Straight, Five high'],
    ['Ts Jh Qd Kc As 9h 2d', 'Straight, Ace high'], ['6s 6h 6c 2d 4s 9s Jh', 'Three Sixes'], ['As Ah Kd Kc 2s 2h 3d', 'Two pair, Aces and Kings'],
    ['As Ah Kd Qc 2s 4h 3d', 'Pair of Aces'], ['As Jh 9d 7c 2s 4h 3d', 'Ace high'], ['5s 5h 5c 7s 7h 7c 2d', 'Full house, Sevens over Fives']];
  t.forEach(([c, d]) => assert.strictEqual(E.describe(E.evaluate(C(c))), d));
  assert(E.cmp(E.evaluate(C('As Ah Kd Kc 2s 2h Qd')), E.evaluate(C('As Ah Kd Kc 2s 2h Jd'))) > 0, 'kicker');
});
ok('7-card evaluation equals best of all 21 five-card hands', () => {
  const R = rng(5);
  for (let k = 0; k < 6000; k++) {
    const d = new Set(); while (d.size < 7) d.add(Math.floor(R() * 52)); const c = [...d]; let best = null;
    for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) { const e = E.evaluate(c.filter((_, x) => x !== i && x !== j)); if (!best || E.cmp(e, best) > 0) best = e; }
    assert.strictEqual(E.cmp(best, E.evaluate(c)), 0, c.join());
  }
});
const mk = (stacks, cfg) => { let S = E.genesis(Object.assign({ stack: 1000, bb: 10 }, cfg), 'A', 'A'); for (let i = 1; i < stacks.length; i++) S = E.apply(S, { t: 'req' }, { head: 'h', q: { k: 'join', id: 'ABCDEFGH'[i], n: 1, d: { name: 'ABCDEFGH'[i] } } }); stacks.forEach((s, i) => { S.members[i].stack = s; S.members[i].buy = s; }); S.run = true; return E.apply(E.apply(S, { t: 'start' }, { head: 'H' }), { t: 'deal', dh: 'd' }, { head: 'H2' }); };
const act = (S, a, to) => { const m = S.members[S.hand.r[S.hand.turn].m]; return E.apply(S, { t: 'req' }, { head: 'x', q: { k: 'act', id: m.id, n: 1, d: { h: S.hand.id, i: S.hand.ai, a, to } } }); };
const who = (S) => S.members[S.hand.r[S.hand.turn].m].name;

ok('order of play', () => {
  let S = mk([1000, 1000, 1000, 1000]); assert.strictEqual(S.members[S.hand.r[3].m].seat, S.btn); assert.strictEqual(who(S), 'D');
  S = act(act(act(S, 'call'), 'call'), 'call'); assert.strictEqual(S.hand.phase, 'pre', 'big blind has the option'); S = act(S, 'check'); assert.strictEqual(S.hand.phase, 'flop'); assert.strictEqual(who(S), 'B');
  S = mk([1000, 1000]); assert.strictEqual(S.members[S.hand.r[S.hand.turn].m].seat, S.btn, 'heads-up button acts first'); S = act(act(S, 'call'), 'check'); assert.notStrictEqual(S.members[S.hand.r[S.hand.turn].m].seat, S.btn);
});
ok('raise rules', () => {
  let S = mk([1000, 1000, 1000, 1000]); assert.throws(() => act(S, 'raise', 15)); assert.throws(() => act(S, 'check')); assert.throws(() => act(S, 'raise', 1001)); assert.throws(() => act(S, 'raise', 30.5));
  S = act(S, 'raise', 40); assert.strictEqual(E.options(S, S.hand.turn).min, 70);
  S = mk([1000, 1000, 1000, 55]); S = act(S, 'raise', 40 + 0); S = act(S, 'call'); // D raises to 40, A calls
  S = act(S, 'fold'); S = act(S, 'fold'); assert.strictEqual(S.hand.phase, 'flop');
  // A short all-in does not reopen the betting for someone who already acted.
  S = mk([1000, 55, 1000, 1000]); S = act(S, 'raise', 40); S = act(S, 'call'); S = act(S, 'raise', 55); assert(S.hand.r[0].ai); S = act(S, 'fold');
  const o = E.options(S, S.hand.turn); assert.strictEqual(who(S), 'D'); assert.strictEqual(o.raise, false); assert.strictEqual(o.call, 15);
});
ok('side pots, odd chips, uncalled bets', () => {
  const h = (tots, folded = []) => ({ r: tots.map((t, i) => ({ tot: t, f: folded.includes(i) })) }), b = C('2s 7h 9d Jc 3s');
  let p = E.payouts(h([50, 100, 200]), b, { 0: C('As Ah'), 1: C('Ks Kh'), 2: C('Qs Qh') }); assert.deepStrictEqual([p.win, p.back], [{ 0: 150, 1: 100 }, { 2: 100 }]);
  p = E.payouts(h([75, 100, 100, 100], [0]), b, { 1: C('As Kh'), 2: C('Ah Ks'), 3: C('4s 5h') }); assert.deepStrictEqual(p.win, { 1: 188, 2: 187 });
  p = E.payouts(h([300, 100, 100], [0]), b, { 1: C('As Ah'), 2: C('4s 5h') }); assert.deepStrictEqual(p.win, { 1: 500 });
});
ok('walks, blinds all-in, leaving mid-hand', () => {
  let S = mk([1000, 1000, 1000]); S = act(act(S, 'fold'), 'fold'); assert.deepStrictEqual(S.hand.res, { t: 'fold', win: [[1, 10]] }); assert.strictEqual(S.members[2].stack, 1005);
  S = mk([1000, 4]); assert.strictEqual(S.hand.phase, 'show', 'nothing left to decide'); 
  S = mk([1000, 1000, 1000]); S = E.apply(S, { t: 'req' }, { head: 'x', q: { k: 'leave', id: 'B', n: 9 } }); assert(S.hand.r[0].f); assert.strictEqual(who(S), 'A'); S = act(S, 'fold'); assert.strictEqual(S.hand.res.win[0][0], 1);
});
ok('tournaments: places, closed entry, no sitting out', () => {
  const req = (S, k, id, d, n) => E.apply(S, { t: 'req' }, { head: 'x', q: { k, id, n: n || 9e9, d: d || {} } }), P = (S) => S.members.map((m) => m.place || 0).join('');
  assert.strictEqual(E.genesis({ tour: true, up: 0, rebuy: true }, 'A', 'A').cfg.up, 10); assert.strictEqual(E.genesis({}, 'A', 'A').cfg.tour, undefined);
  let S = mk([1000, 300, 200, 1000], { tour: true, up: 5 }); assert.strictEqual(S.cfg.rebuy, false);
  assert.throws(() => req(S, 'join', 'Z'), /started/); assert.throws(() => req(S, 'sit', 'A', { sit: true }), /sitting/);
  S = act(S, 'raise', 1000); while (S.hand.turn >= 0) S = act(S, 'call'); assert.strictEqual(P(S), '0000'); // all four all in
  const roster = S.hand.r.map((p) => S.members[p.m].name), best = { D: 'As Ah', A: 'Ks Kh', B: 'Qs Qh', C: '4c 5h' }, holes = {}; roster.forEach((x, i) => { holes[i] = C(best[x]); });
  const E1 = E.apply(S, { t: 'settle', b: C('2s 7h 9d Jc 3s'), c: holes }, { head: 'e' }); assert.strictEqual(P(E1), '2341', 'same hand: bigger stack finishes higher'); assert.strictEqual(E.champion(E1), 3);
  const N = req(E1, 'reset', 'A'); assert.strictEqual(P(N), '0000'); assert.strictEqual(N.run, false); assert(!E.closed(N)); assert.strictEqual(req(N, 'join', 'Z', { name: 'Z' }).members.length, 5);
  S = mk([1000, 1000, 1000], { tour: true }); S = req(S, 'leave', 'B'); assert.strictEqual(P(S), '030'); assert.throws(() => req(S, 'join', 'B'), /started/); assert.throws(() => req(S, 'reset', 'A')); S = req(S, 'leave', 'C'); assert.strictEqual(P(S), '132');
  S = mk([1000, 1000], { tour: true }); S.members[0].sit = true; S = act(S, 'fold'); assert.strictEqual(E.eligible(S).length, 2, 'idle players are still dealt in');
});
ok('blinds go up steadily, or double', () => {
  const at = (cfg, ...hs) => hs.map((h) => E.blindsFor(E.genesis(cfg, 'A', 'A'), h).join('/')).join(' ');
  assert.strictEqual(at({ tour: true, dbl: true, up: 5 }, 1, 5, 6, 10, 11, 16, 21, 26), '5/10 5/10 10/20 10/20 20/40 40/80 80/160 160/320');
  assert.strictEqual(at({ tour: true, dbl: true, up: 2, bb: 100, stack: 500 }, 1, 2, 3, 5, 7, 9, 11, 13, 999), '50/100 50/100 100/200 200/400 400/800 800/1600 1600/3200 1600/3200 1600/3200'); // by now a blind is more than anyone started with
  assert.strictEqual(at({ dbl: true, up: 3 }, 1, 4, 7, 22, 9999), '5/10 10/20 20/40 320/640 320/640'); assert.strictEqual(at({ dbl: true }, 1, 500), '5/10 5/10');
  assert.strictEqual(at({ tour: true, up: 5 }, 1, 6, 11, 16), '5/10 10/20 15/30 25/50');
  assert.strictEqual(E.normCfg({ tour: true, dbl: false }).dbl, undefined); const g = E.normCfg({ tour: true, dbl: true, up: 5 }); assert.deepStrictEqual(E.normCfg(JSON.parse(JSON.stringify(g))), g);
});
ok('20,000-hand soak conserves chips', () => {
  const R = rng(9); let hands = 0;
  while (hands < 20000) {
    const k = 2 + Math.floor(R() * 7); let S = E.genesis({ stack: 100 + Math.floor(R() * 900), bb: 10 }, 'A', 'A');
    for (let i = 1; i < k; i++) S = E.apply(S, { t: 'req' }, { head: 'h', q: { k: 'join', id: 'ABCDEFGH'[i], n: 1, d: {} } }); S.run = true; const total = E.chips(S);
    for (let g = 0; g < 200 && E.eligible(S).length > 1; g++) {
      S = E.apply(E.apply(S, { t: 'start' }, { head: 'H' + hands }), { t: 'deal', dh: 'd' }, { head: 'q' }); hands++; let guard = 0;
      while (S.hand.turn >= 0) { assert(guard++ < 300, 'endless betting'); const o = E.options(S, S.hand.turn), x = R(); assert(o); if (o.raise && x < 0.3) S = act(S, 'raise', R() < 0.2 ? o.max : Math.min(o.max, o.min + Math.floor(R() * 40))); else S = act(S, o.check ? 'check' : x < 0.8 ? 'call' : 'fold'); assert.strictEqual(E.chips(S), total); }
      if (S.hand.phase === 'show') { const d = new Set(); while (d.size < 21) d.add(Math.floor(R() * 52)); const c = [...d], holes = {}; S.hand.r.forEach((p, i) => { if (!p.f) holes[i] = c.slice(5 + 2 * i, 7 + 2 * i); }); S = E.apply(S, { t: 'settle', b: c.slice(0, 5), c: holes }, { head: 'z' }); }
      assert.strictEqual(S.hand.phase, 'done'); assert.strictEqual(E.chips(S), total);
    }
  }
});
console.log(`engine: ${n} groups passed`);
