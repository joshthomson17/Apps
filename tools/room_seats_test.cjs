// More people than seats: whoever sat out the last game plays the next one.
'use strict';
const Room = require('../shared/room.js'), assert = require('assert');
const rules = { init: (c, n) => ({ n, t: 0 }), turn: (S) => (S.t < S.n ? S.t : -1), apply: (S) => ({ n: S.n, t: S.t + 1 }) };
const ids = ['a', 'b', 'c', 'd', 'e', 'f'], store = {};
const r = new Room.Core({ me: { id: 'c', name: 'c' }, rules, max: 4, mesh: { age: () => 0, cast() {}, linked: () => [], tell() {} }, now: () => 1e6, hash: (s) => 'h' + s.length + Room.rng(s).int(1e9), sign: () => 's' + Math.random(), verify: () => true, seed: () => 'x', store: { get: () => null, set: (k, v) => { store[k] = v; } } });
ids.forEach((id, k) => { r.who[id] = { name: id, at: k, n: 0 }; });
const who = () => r.g.players.map((p) => p.id).sort().join('');
assert(r.start({})); assert.strictEqual(who(), 'abcd'); assert(r.start({})); assert.strictEqual(who(), 'acef', 'e and f in; whoever starts it always plays');
delete r.who.e; delete r.who.f; assert(r.start({})); assert.strictEqual(who(), 'abcd'); console.log('seats: ok');
