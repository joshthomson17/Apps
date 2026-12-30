// Chaos test for the shared room: phones on a simulated network that crash, reload, lose
// links and split into groups, playing a toy game. Everyone must end with the same log.
//   node tools/room_test.cjs [seed] [count]
'use strict';
const Room = require('../shared/room.js'), Mesh = require('../shared/mesh.js'), crypto = require('crypto'), assert = require('assert');
const hash = (s) => crypto.createHash('sha1').update(s).digest('base64url').slice(0, 22);
// Toy game: add a die roll or a number of your choice; the log must agree on every roll.
const rules = {
  init: (cfg, n, rnd) => ({ n, t: 0, sum: Array(n).fill(0), left: cfg.rounds * n, seed: rnd.int(1000) }),
  turn: (S) => (S.left ? S.t : -1),
  apply: (S, i, m, rnd) => { if (m.a !== undefined && !(m.a >= 0 && m.a < 9)) throw new Error('illegal'); const s = S.sum.slice(); s[i] += m.pass ? 0 : m.a + rnd.int(6); return { ...S, sum: s, t: (i + 1) % S.n, left: S.left - 1 }; },
  skip: () => ({ pass: 1 }), winners: (S) => { const b = Math.max(...S.sum); return S.sum.map((v, i) => i).filter((i) => S.sum[i] === b); }
};
function run(seed) {
  const R = Room.rng('s' + seed), n = 2 + R.int(5), w = { t: 1e6, q: [], k: 0 }, nodes = [], links = {};
  const at = (dt, f) => w.q.push({ t: w.t + dt, k: w.k++, f }); let cut = null, rewound = 0, games = 0, skips = 0;
  const step = (ms) => { const end = w.t + ms; for (;;) { let b = -1; for (let i = 0; i < w.q.length; i++) if (w.q[i].t <= end && (b < 0 || w.q[i].t < w.q[b].t || (w.q[i].t === w.q[b].t && w.q[i].k < w.q[b].k))) b = i; if (b < 0) break; const e = w.q.splice(b, 1)[0]; w.t = e.t; e.f(); } w.t = end; };
  const key = (a, b) => (a < b ? a + '-' + b : b + '-' + a);
  const connect = (i, j) => { const k = key(i, j), l = links[k] = links[k] || { on: false }; if (l.on || l.busy) return; l.busy = 1; at(200 + R() * 2000, () => { l.busy = 0; const a = nodes[i], b = nodes[j]; if (!a.up || !b.up) return; if (cut && cut[i] !== cut[j]) return connect(i, j); l.on = true; l.e = (l.e || 0) + 1; a.mesh.up('P' + j); b.mesh.up('P' + i); }); };
  const sever = (i, j) => { const l = links[key(i, j)]; if (!l || !l.on) return; l.on = false; l.e++; at(500 + R() * 4000, () => { [[i, j], [j, i]].forEach(([x, y]) => nodes[x].up && !l.on && nodes[x].mesh.down('P' + y)); connect(i, j); }); };
  const boot = (i) => {
    const nd = nodes[i]; nd.up = true; const life = nd.life = {};
    nd.mesh = new Mesh({ me: 'P' + i, now: () => w.t, send: (to, o) => { const j = +to.slice(1), l = links[key(i, j)], s = JSON.stringify(o); if (!l || !l.on) return; const e = l.e; l.t = Math.max(l.t || 0, w.t + 15 + R() * 100); at(l.t - w.t, () => { if (l.e === e && l.on && nodes[j].up) nodes[j].mesh.recv('P' + i, JSON.parse(s)); }); } });
    nd.room = new Room.Core({ me: { id: 'P' + i, name: 'N' + i }, rules, max: 6, mesh: nd.mesh, now: () => w.t, hash, seed: () => 'x' + R(), sign: (s) => hash('P' + i + '~' + s), verify: (g, s, id) => g === hash(id + '~' + s), store: { get: (k) => (nd.store[k] ? JSON.parse(nd.store[k]) : null), set: (k, v) => { nd.store[k] = JSON.stringify(v); } }, onEvent: (k) => { if (k === 'rewound') rewound++; if (k === 'start') games++; } });
    const loop = () => { if (nd.life !== life) return; nd.mesh.tick(); const r = nd.room; r.tick();
      if (r.myTurn() && R() < 0.3) assert(r.play({ a: R.int(9) })); const x = r.waiting(); if (x && x.canSkip && R() < 0.1) { skips++; r.skip(); }
      if (i === 0 && (!r.g || r.over()) && r.people().filter((q) => q.here).length === n && R() < 0.1) r.start({ rounds: 6 }); at(250, loop); };
    at(R() * 250, loop); for (let j = 0; j < n; j++) if (j !== i) connect(i, j);
  };
  const crash = (i) => { nodes[i].up = false; nodes[i].life = null; for (let j = 0; j < n; j++) if (j !== i) sever(i, j); };
  for (let i = 0; i < n; i++) nodes.push({ store: {}, up: false }); for (let i = 0; i < n; i++) boot(i);
  for (let k = 0; k < 25; k++) { step(3000 + R() * 15000); const x = R(), i = R.int(n);
    if (x < 0.35) { if (nodes[i].up) { crash(i); at(R() < 0.5 ? 1500 : 30000 + R() * 30000, () => { if (!nodes[i].up) boot(i); }); } } else if (x < 0.6) { const j = R.int(n); if (j !== i) sever(i, j); }
    else if (x < 0.8) { cut = nodes.map(() => (R() < 0.5 ? 1 : 0)); for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (cut[a] !== cut[b]) sever(a, b); at(5000 + R() * 50000, () => { cut = null; }); } }
  cut = null; nodes.forEach((nd, i) => { if (!nd.up) boot(i); }); step(90000);
  const before = nodes[0].room.g.n * 1000 + nodes[0].room.g.log.length; step(40000);
  let same = false; for (let k = 0; k < 40 && !same; k++) { step(250); same = nodes.every((x) => x.room.g && x.room.g.head === nodes[0].room.g.head); }
  assert(same, 'not converged: ' + nodes.map((x) => x.room.g && [x.room.g.n, x.room.g.log.length, x.room.g.head]).join(' '));
  assert(nodes.every((x) => JSON.stringify(x.room.state()) === JSON.stringify(nodes[0].room.state()))); assert(nodes[0].room.g.n * 1000 + nodes[0].room.g.log.length > before, 'stalled');
  return { rewound, games: nodes[0].room.g.n, skips };
}
const from = +(process.argv[2] || 1), count = +(process.argv[3] || 60), tot = { rewound: 0, games: 0, skips: 0 }; let bad = 0;
for (let s = from; s < from + count; s++) try { const r = run(s); for (const k in tot) tot[k] += r[k]; } catch (e) { bad++; console.log('seed', s, String(e.stack).slice(0, 500)); }
console.log(bad ? 'FAILED ' + bad : 'room: ok', count, 'runs', JSON.stringify(tot)); process.exit(bad ? 1 : 0);
