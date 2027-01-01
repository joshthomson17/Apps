// The computer players: legal and chip-conserving over thousands of hands, blind to hidden
// cards, better at each difficulty, and quick enough for a phone. Runs in virtual time.
//   node tools/poker_solo_test.cjs [duplicate deals for the difficulty test]
'use strict';
const E = require('../poker/src/engine.js'), B = require('../poker/src/bot.js'), Solo = require('../poker/src/solo.js'), assert = require('assert');
const { rng } = require('./poker_sim.cjs');
const DEALS = Number(process.argv[2]) || 2500, t0 = Date.now();
let n = 0; const ok = (name, f) => { const s = Date.now(), r = f(); n++; console.log(`ok ${name}${r ? ': ' + r : ''} (${((Date.now() - s) / 1000).toFixed(1)}s)`); };

/* A game in virtual time. `auto` gives the human's seat to a computer player too. */
function game(cfg, count, level, seed, auto) {
  const R = rng(seed), g = { t: 1e6, disk: {}, errors: [] };
  g.make = () => new Solo({ me: { id: 'me', name: 'Zoe' }, now: () => g.t, rand: R, pick: (k) => Math.floor(R() * k), store: { get: (k) => (g.disk[k] ? JSON.parse(g.disk[k]) : null), set: (k, v) => { g.disk[k] = JSON.stringify(v); } }, onChange() {}, onEvent: (k, d) => g.errors.push(k + ' ' + d) });
  g.solo = g.make(); g.solo.create(cfg, count, level);
  if (auto !== undefined) g.solo.bots[0] = { level: auto };
  g.run = (until, step = 200) => { for (let i = 0; !until(g.solo.S()); i++) { if (i > 2e5) throw new Error('stuck'); const S = g.solo.S(); if (!S.cfg.tour && !E.live(S) && !S.members[0].stack) g.solo.request('rebuy'); g.t += step; g.solo.tick(); } };
  return g;
}

ok('quick score agrees with the rules engine', () => {
  const R = rng(3);
  for (let k = 0; k < 40000; k++) {
    const s = new Set(); while (s.size < 9) s.add(Math.floor(R() * 52)); const c = [...s], a = c.slice(0, 7), b = c.slice(0, 5).concat(c.slice(7));
    assert.strictEqual(Math.sign(B.score(a, 7) - B.score(b, 7)), Math.sign(E.cmp(E.evaluate(a), E.evaluate(b))), c.join());
    assert.strictEqual(Math.floor(B.score(a, 7) / 1048576), E.evaluate(a)[0]);
  }
});

ok('every decision is legal, chips are conserved', () => {
  let hands = 0, acts = 0; const seen = {};
  for (let k = 0; k < 24; k++) {
    const tour = k % 3 === 0, count = 1 + (k % 7), level = k % 4 === 3 ? 2 : k % 3, g = game({ tour, stack: [200, 1000, 5000][k % 3], bb: 10, turn: 0, up: tour ? 5 : 0, dbl: k % 2 === 0 }, count, level, 100 + k, (k + 1) % 3);
    const decide = B.decide, start = count + 1; let bought = 0;
    B.decide = (v, r) => { // Engine.apply would throw on an illegal move; check it's sensible too
      const d = decide(v, r); acts++; seen[d.a] = (seen[d.a] || 0) + 1;
      assert(!(d.a === 'fold' && v.o.check), 'folded for free'); if (d.a === 'raise') assert(v.o.raise && d.to >= v.o.min && d.to <= v.o.max && Number.isInteger(d.to)); return d; };
    let last = 0;
    g.run((S) => {
      if (S.hn !== last) { last = S.hn; hands++; bought = S.members.reduce((a, m) => a + m.buy, 0); }
      if (S.members.every((m) => m.stack >= 0)) assert.strictEqual(E.chips(S), S.members.reduce((a, m) => a + m.buy, 0)); else assert.fail('negative stack');
      return tour ? E.champion(S) >= 0 : S.hn >= 260;
    }, 1000);
    B.decide = decide; assert.deepStrictEqual(g.errors, []);
    if (tour) assert.deepStrictEqual(new Set(g.solo.S().members.map((m) => !!m.place)), new Set([true])); else assert(bought >= start * g.solo.S().cfg.stack);
  }
  assert(hands > 4000); return `${hands} hands, ${acts} decisions ${JSON.stringify(seen)}`;
});

ok('no peeking: hidden cards never reach a decision', () => {
  let checked = 0;
  for (const level of [0, 1, 2]) {
    const g = game({ stack: 1000, bb: 10, turn: 0 }, 5, level, 40 + level, level), decide = B.decide, R = rng(8);
    B.decide = (v, r) => {
      const s = g.solo, i = s.S().hand.turn, D = s.D, key = checked + 1, vis = D.n;
      assert.deepStrictEqual(v.board, D.board.slice(0, vis)); assert.deepStrictEqual(v.hole, D.holes[i]);
      const d = decide(v, rng(key)), save = JSON.stringify(D), unseen = Array.from({ length: 52 }, (_, c) => c).filter((c) => !v.hole.includes(c) && !v.board.includes(c)).sort(() => R() - 0.5);
      D.holes = D.holes.map((h, j) => (j === i ? h : [unseen.pop(), unseen.pop()])); D.board = D.board.map((c, j) => (j < vis ? c : unseen.pop())); // same view, different hidden cards
      const v2 = B.view(s.S(), i, D.holes[i], s.board(), s.hist, s.seen, { level, tight: v.tight, bold: v.bold }); assert.deepStrictEqual(v2, v); assert.deepStrictEqual(decide(v2, rng(key)), d);
      const text = JSON.stringify(s.S().hand); assert(!/"c":|"b":/.test(text), 'cards in the public state mid-hand');
      s.D = JSON.parse(save); s.look(); checked++; return d;
    };
    g.run((S) => S.hn >= 120, 1000); B.decide = decide;
  }
  return checked + ' decisions repeated with the hidden cards swapped';
});

ok('saves after every move and resumes the same hand', () => {
  const g = game({ stack: 1000, bb: 10, turn: 0 }, 4, 1, 77); let k = 0;
  while (g.solo.S().hn < 40) {
    g.run((S) => E.live(S) && S.hand.turn === g.solo.seat() || S.hn >= 40); if (g.solo.S().hn >= 40) break;
    const a = g.solo, was = JSON.stringify([a.S(), a.X, a.board(), a.hist, a.seen, a.bots]); g.t += 1e7; g.solo = g.make(); assert(g.solo.resume());
    assert.strictEqual(JSON.stringify([g.solo.S(), g.solo.X, g.solo.board(), g.solo.hist, g.solo.seen, g.solo.bots]), was);
    const o = E.options(g.solo.S(), g.solo.seat()); assert(g.solo.act(k++ % 3 ? (o.check ? 'check' : 'call') : o.check ? 'check' : 'fold'));
  }
  return k + ' reloads';
});

ok('names, turn clock, skipping and finishing', () => {
  for (let k = 0; k < 60; k++) { const s = game({}, 7, 0, k).solo.S().members.map((m) => m.name); assert.strictEqual(new Set(s).size, 8); assert.strictEqual(s.filter((x) => x === 'Zoe').length, 1); }
  let g = game({ stack: 1000, bb: 10, turn: 15 }, 3, 1, 5); const my = (S) => E.live(S) && S.hand.turn === g.solo.seat();
  g.run(my); assert(g.solo.turnLeft() > 14000 && g.solo.turnLimit() === 15000); g.run((S) => !S.run && !E.live(S)); g.t += 1e5; g.solo.tick(); assert(!E.live(g.solo.S()), 'waits for someone who has wandered off'); assert(!g.solo.mine().sit);
  g.solo.request('run', { run: true }); g.run(my);
  g = game({ stack: 1000, bb: 10, turn: 0 }, 5, 1, 6); g.run((S) => my(S) && !E.options(S, g.solo.seat()).check); g.t += 1e6; g.solo.tick(); assert(my(g.solo.S()), 'no clock: waits for ever');
  const hn = g.solo.S().hn; g.solo.act('fold'); assert.deepStrictEqual(g.solo.peek(), {}, 'only folded: no peeking'); g.solo.next(); for (let i = 0; i < 9 && g.solo.S().hn === hn; i++) g.solo.tick(); assert.strictEqual(g.solo.S().hn, hn + 1);
  g = game({ tour: true, stack: 500, bb: 20, up: 5, dbl: true, turn: 0 }, 6, 2, 9); g.run((S) => { if (my(S)) { const o = E.options(S, g.solo.seat()); g.solo.act(o.raise ? 'raise' : o.check ? 'check' : 'call', o.max); } return g.solo.mine().place > 1 || E.champion(S) >= 0; });
  if (g.solo.mine().place > 1) { g.run((S) => S.hand.phase === 'pre' && g.solo.seat() < 0); assert.deepStrictEqual(g.solo.peek()[0], g.solo.D.holes[0], 'out: everyone face up'); g.solo.finish(); for (let i = 0; i < 5000 && g.solo.rush; i++) g.solo.tick(); } assert(E.champion(g.solo.S()) >= 0);
  g.solo.request('reset'); g.run(my); assert.strictEqual(g.solo.S().hn, 1); assert(g.errors.every((e) => /^finished/.test(e)));
});

/* Same cards three times over with the levels moved round one seat each time, so luck mostly cancels. */
ok('Hard beats Medium beats Easy', () => {
  const won = [0, 0, 0], per = [[], [], []], stack = 1000, bb = 10;
  for (let d = 0; d < DEALS; d++) {
    const R = rng(9000 + d), deck = Array.from({ length: 52 }, (_, i) => i); for (let i = 51; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const net = [0, 0, 0];
    for (let turn = 0; turn < 3; turn++) {
      const g = game({ stack, bb, turn: 0 }, 5, 0, d, 0), s = g.solo; s.o.pick = (m) => (m > 52 ? 1 : deck[m - 1] % m); // same shuffle each time
      s.s.btn = d % 6; for (let i = 0; i < 6; i++) s.bots[i] = { level: (i + turn) % 3, quick: true };
      s.rush = 'hand'; g.run((S) => S.hand && S.hand.phase === 'done'); s.S().members.forEach((m, i) => { net[(i + turn) % 3] += m.stack - stack; });
    }
    net.forEach((x, i) => { won[i] += x; per[i].push(x / 6); });
  }
  const rate = won.map((w) => w / (DEALS * 6) / bb * 100), se = per.map((a) => { const m = a.reduce((x, y) => x + y) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length / a.length) / bb * 100; });
  const text = ['Easy', 'Medium', 'Hard'].map((l, i) => `${l} ${rate[i].toFixed(1)} ± ${se[i].toFixed(1)}`).join(', ') + ' big blinds per 100 hands'; console.log('  ' + text);
  assert(rate[2] > rate[1] + 2 * se[1] && rate[1] > rate[0] + 2 * se[0], text); return DEALS * 3 + ' hands';
});

/* Two kinds of people: one who plays sound, steady poker and one who just keeps betting. */
const PEOPLE = (() => {
  const bet = (v, f) => (v.o.raise ? { a: 'raise', to: Math.round(Math.max(v.o.min, Math.min(v.o.max, v.o.cur + f * (v.o.pot + v.o.cur - v.o.bet)))) } : stay(v)), to = (v, x) => (v.o.raise ? { a: 'raise', to: Math.round(Math.max(v.o.min, Math.min(v.o.max, x))) } : stay(v));
  const stay = (v) => ({ a: v.o.check ? 'check' : 'call', to: 0 }), pass = (v) => ({ a: v.o.check ? 'check' : 'fold', to: 0 }), ups = (v, s) => v.hist.filter((x) => x[3] === s && /bet|raise/.test(x[1]));
  return {
    steady(v, r) {
      const p = B.pct(v.hole), n = ups(v, 'pre'), late = v.i >= v.n - 2 || v.i === 0;
      if (v.street === 'pre') {
        if (!n.length) return p < (v.n === 2 ? 0.7 : late ? 0.38 : 0.2) ? to(v, 2.5 * v.bb) : pass(v);
        if (v.o.call > v.o.stack * 0.3) return p < 0.06 ? stay(v) : pass(v);
        return p < 0.05 || (n.length === 1 && p < 0.35 && p > 0.25 && r() < 0.15) ? to(v, v.o.cur * 3) : p < (n.length > 1 ? 0.08 : v.i === 1 ? 0.45 : 0.2) ? stay(v) : pass(v);
      }
      const t = B.fit(...v.hole, v.board, v.board.length), led = n.length && n[n.length - 1][0] === v.i, hit = v.hist.filter((x) => x[3] !== 'pre' && /bet|raise/.test(x[1]) && x[0] !== v.i).length, river = v.street === 'river';
      if (v.o.check) return t > 2 || (t > 1 && r() < (river ? 0.5 : 0.8)) || (!river && t === 1 && r() < 0.35) || (led && v.seats.filter((q) => !q.out).length < 4 && r() < { flop: 0.6, turn: 0.35, river: 0.2 }[v.street]) ? bet(v, 0.6) : stay(v);
      if (t > 2) return r() < 0.6 && ups(v, v.street).length < 2 ? bet(v, 0.9) : stay(v);
      if (t > 1) return ups(v, v.street).length < 2 || r() < 0.4 ? stay(v) : pass(v);
      return t === 1 && ((hit < 2 && v.o.call < v.o.pot * 0.7) || r() < 0.2) ? stay(v) : pass(v);
    },
    bully(v, r) {
      const p = B.pct(v.hole);
      if (v.street === 'pre') return p < (v.n === 2 ? 0.9 : 0.4) && ups(v, 'pre').length < 2 ? to(v, Math.max(3 * v.bb, v.o.cur * 3)) : p < 0.08 ? stay(v) : pass(v);
      const t = B.fit(...v.hole, v.board, v.board.length);
      return v.o.check ? (r() < { flop: 0.95, turn: 0.8, river: 0.7 }[v.street] ? bet(v, 0.75) : stay(v)) : t > 2 ? bet(v, 1) : t > 1 || (t > 0 && r() < 0.4) ? stay(v) : pass(v);
    }
  };
})();
/* What `level` wins from a table of them, in big blinds per 100 hands: the same deals in every seat, and it may learn how they play. */
function against(level, who, n, deals) {
  const decide = B.decide, stack = 1000, bb = 10, nets = []; B.decide = (v, r) => (PEOPLE[v.level] ? PEOPLE[v.level](v, r) : decide(v, r));
  const games = Array.from({ length: n }, (_, s) => { const g = game({ stack, bb, turn: 0 }, n - 1, 0, 70 + s, 0).solo; for (let i = 0; i < n; i++) g.bots[i] = { level: i === s ? level : who }; return g; });
  for (let d = 0; d < deals; d++) {
    const R = rng(5000 + d), deck = Array.from({ length: 52 }, (_, i) => i); for (let i = 51; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    nets.push(games.reduce((sum, g, s) => {
      g.o.pick = (m) => (m > 52 ? 1 + d : deck[m - 1] % m); g.s.members.forEach((m) => { m.stack = m.buy = stack; }); g.s.btn = d % n; const hn = g.s.hn;
      do { g.rush = 'hand'; g.step(); } while (g.s.hn === hn || E.live(g.s)); return sum + g.s.members[s].stack - stack;
    }, 0) / n / bb * 100);
  }
  B.decide = decide; const m = nets.reduce((a, b) => a + b) / deals, se = Math.sqrt(nets.reduce((a, b) => a + (b - m) ** 2, 0)) / deals;
  return { m, se, text: `${m.toFixed(0)} ± ${se.toFixed(0)}` };
}
for (const [who, n, deals] of [['steady', 2, 2500], ['steady', 6, 1100], ['bully', 2, 2000], ['bully', 6, 900]]) ok(`Hard beats ${who === 'steady' ? 'sound, steady play' : 'someone who just keeps betting'}, ${n} players`, () => { const r = against(2, who, n, deals); assert(r.m > 2.5 * r.se, r.text); return r.text + ' big blinds per 100 hands'; });

ok('Hard wins more tournaments', () => {
  const wins = [0, 0, 0], N = 150;
  for (let k = 0; k < N; k++) { const g = game({ tour: true, stack: 1000, bb: 20, up: 5, dbl: true, turn: 0 }, 5, 0, 500 + k, 0), s = g.solo; for (let i = 0; i < 6; i++) s.bots[i] = { level: (i + k) % 3 }; s.rush = 'all'; g.run((S) => E.champion(S) >= 0); wins[(E.champion(s.S()) + k) % 3]++; }
  console.log('  wins: Easy ' + wins[0] + ', Medium ' + wins[1] + ', Hard ' + wins[2]); assert(wins[2] > wins[1] && wins[1] > wins[0]);
});

ok('thinks fast', () => {
  const g = game({ stack: 1000, bb: 10, turn: 0 }, 7, 2, 12, 2), decide = B.decide, ms = [];
  B.decide = (v, r) => { const s = process.hrtime.bigint(), d = decide(v, r); ms.push(Number(process.hrtime.bigint() - s) / 1e6); return d; };
  g.run((S) => S.hn >= 150, 1000); B.decide = decide; ms.sort((a, b) => a - b); const p99 = ms[Math.floor(ms.length * 0.99)];
  assert(p99 < 60, p99 + 'ms'); return `Hard, 8 players: median ${ms[ms.length >> 1].toFixed(2)} ms, 99th percentile ${p99.toFixed(2)} ms`;
});
console.log(`${n} checks passed in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
