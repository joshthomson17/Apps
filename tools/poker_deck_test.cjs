// Tests for the hostless deck: dealing, threshold opening, and that cheating is caught.
//   node tools/poker_deck_test.cjs
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const lib = (f) => fs.readFileSync(path.join(__dirname, '../vendor', f), 'utf8');
globalThis.Noble = new Function(lib('noble.min.js') + ';return Noble')();
const D = require('../poker/src/deck.js'), rnd = () => D.b64(crypto.getRandomValues(new Uint8Array(32)));

function table(n) {
  const t = Math.floor(n / 2) + 1, hid = 'hand' + n, P = [];
  for (let i = 0; i < n; i++) { const k = Noble.schnorr.utils.randomSecretKey(); P.push({ sk: D.b64(k), id: D.b64(Noble.schnorr.getPublicKey(k)), seed: rnd() }); }
  const ids = P.map((p) => p.id), msgs = P.map((p, i) => D.dkg({ ...p, hid, i, ids, t }));
  P.forEach((p, me) => { p.J = D.join({ ...p, hid, me, ids, t, msgs }); assert.deepStrictEqual(p.J.bad, []); assert.strictEqual(p.J.Y, P[0].J.Y); });
  return { n, t, hid, P, ids, msgs, Y: P[0].J.Y, X: P[0].J.X };
}
function shuffleAll(T) {
  let prev = null; T.S = [];
  T.P.forEach((p, i) => { const m = D.shuffle({ seed: p.seed, hid: T.hid, i, Y: T.Y, prev }); assert(D.checkShuffle({ hid: T.hid, i, Y: T.Y, prev, m }), 'honest shuffle accepted'); T.S.push({ prev, m }); prev = m.d; });
  T.deck = prev;
}
const shares = (T, who, idx, tag) => who.map((i) => { const m = D.share({ seed: T.P[i].seed, hid: T.hid, x: T.P[i].J.x, deck: T.deck, idx, tag }); assert(D.checkShare({ hid: T.hid, X: T.X, n: T.n, deck: T.deck, i, idx, tag, m })); return [i, m.D]; });

for (const n of [2, 5]) {
  const T = table(n); shuffleAll(T);
  const holes = T.P.map((p, i) => D.dealOut({ ...p, hid: T.hid, me: i, ids: T.ids, x: p.J.x, deck: T.deck })), seen = [];
  T.P.forEach((p, me) => {
    const parts = [[me, D.share({ seed: p.seed, hid: T.hid, x: p.J.x, deck: T.deck, idx: [2 * me, 2 * me + 1], tag: 'hole' + me }).D]];
    for (let i = n - 1; i >= 0; i--) if (i !== me) { const d = D.takeIn({ sk: p.sk, hid: T.hid, X: T.X, n, me, ids: T.ids, i, deck: T.deck, m: holes[i] }); assert(d); parts.push([i, d]); }
    seen.push(...D.open({ deck: T.deck, idx: [2 * me, 2 * me + 1], parts, t: T.t }));
    const o = (me + 1) % n; if (n > 2) assert.strictEqual(D.takeIn({ sk: p.sk, hid: T.hid, X: T.X, n, me: o, ids: T.ids, i: (me + 2) % n, deck: T.deck, m: holes[(me + 2) % n] }), null, 'cannot read a share meant for someone else');
  });
  const rest = Array.from({ length: 52 - 2 * n }, (_, i) => i + 2 * n), any = T.P.map((_, i) => i).reverse().slice(0, T.t); // any majority will do
  seen.push(...D.open({ deck: T.deck, idx: rest, parts: shares(T, any, rest, 'x'), t: T.t }));
  assert.strictEqual(new Set(seen).size, 52, 'exactly one of each card');
  assert.strictEqual(D.open({ deck: T.deck, idx: [51], parts: shares(T, any.slice(1), [51], 'y'), t: T.t }), null, 'too few shares open nothing');
  if (T.t > 2) assert.strictEqual(D.open({ deck: T.deck, idx: [51], parts: shares(T, any.slice(1), [51], 'y'), t: T.t - 1 }), null, 'and skipping the count check does not help');
  if (n === 5) continue;

  // Cheating at the shuffle: every way of not returning the same 52 cards must fail.
  const { prev, m } = T.S[1], ok = (mm) => D.checkShuffle({ hid: T.hid, i: 1, Y: T.Y, prev, m: mm }), u = D.unb64(m.d), edit = (f) => { const c = u.slice(); f(c); return { ...m, d: D.b64(c) }; };
  assert(!ok(edit((c) => c.set(u.subarray(0, 66), 66))), 'duplicated card'); assert(!ok(edit((c) => { c.set(u.subarray(0, 66), 66); c.set(u.subarray(66, 132), 0); })), 'cards swapped after proving');
  const own = D.shuffle({ seed: rnd(), hid: T.hid, i: 1, Y: T.Y, prev: null }); assert(!ok(own), 'a fresh deck of the cheat’s own instead of the real one'); assert(!ok({ ...own, d: m.d }), 'someone else’s proof');
  for (const k of ['c', 'h', 't', 's']) { const b = D.unb64(m[k]); b[b.length - 1] ^= 1; assert(!ok({ ...m, [k]: D.b64(b) }), 'altered proof ' + k); }
  // Cheating at the reveal or key set-up.
  const sh = D.share({ seed: T.P[0].seed, hid: T.hid, x: T.P[0].J.x, deck: T.deck, idx: [10], tag: 'f' }), other = D.share({ seed: T.P[1].seed, hid: T.hid, x: T.P[1].J.x, deck: T.deck, idx: [10], tag: 'f' });
  assert(!D.checkShare({ hid: T.hid, X: T.X, n, deck: T.deck, i: 0, idx: [10], tag: 'f', m: { D: other.D, p: sh.p } }), 'false share'); assert(!D.checkShare({ hid: T.hid, X: T.X, n, deck: T.deck, i: 0, idx: [11], tag: 'f', m: sh }), 'share for another card');
  const bad = T.msgs.map((x, i) => (i === 1 ? { ...x, k: T.msgs[0].k } : x)); assert.deepStrictEqual(D.join({ ...T.P[0], hid: T.hid, me: 0, ids: T.ids, t: T.t, msgs: bad }).bad, [1], 'key without proof of knowledge');
  // A reload must regenerate the very same shuffle.
  assert.strictEqual(D.shuffle({ seed: T.P[1].seed, hid: T.hid, i: 1, Y: T.Y, prev }).d, m.d);
}
console.log('deck: all checks passed');
