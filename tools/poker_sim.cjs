// Chaos test for the hostless table: N peers on a simulated network in virtual
// time, with crashes, reloads, dead links, partitions, idle players and joins.
// Checks that no two peers ever commit different histories, chips are conserved,
// and the table recovers by itself once the network does.
//   node tools/poker_sim.cjs [seed] [count] [virtualMinutes]
'use strict';
const path = require('path');
const dir = path.join(__dirname, '../poker/src/');
const Engine = require(dir + 'engine.js'), Mesh = require('../shared/mesh.js'), Table = require(dir + 'table.js');
const crypto = require('crypto');

const hash = (s) => crypto.createHash('sha1').update(s).digest('base64url').slice(0, 22);
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Stand-in for deck.js: same shapes, no secrecy, but still refuses to open a card with too few shares.
function mockDeck(fn, a, R) {
  switch (fn) {
    case 'dkg': return { C: 'C' + a.i };
    case 'join': return { bad: [], Y: 'Y', X: 'X', x: 'x' + a.me };
    case 'shuffle': { const d = a.prev ? JSON.parse(a.prev) : Array.from({ length: 52 }, (_, i) => i); const r = rng(parseInt(hash(a.seed + a.hid + a.i).replace(/\W/g, '').slice(0, 6), 36)); for (let i = 51; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } return { d: JSON.stringify(d) }; }
    case 'checkShuffle': case 'checkShare': return true;
    case 'deckHash': return hash(a.hid + a.deck);
    case 'dealOut': return { e: a.ids.map(() => 'D' + a.me) };
    case 'takeIn': return a.m.e[a.me];
    case 'share': return { D: 'D' };
    case 'open': if (a.parts.length < a.t) return null; return a.idx.map((i) => JSON.parse(a.deck)[i]);
  }
}

class World {
  constructor(seed, n, cfg, opt) {
    this.R = rng(seed); this.t = 1e6; this.q = []; this.sq = 0; this.n = n; this.opt = opt || {};
    this.nodes = []; this.links = {}; this.child = {}; this.hands = 0; this.errs = []; this.fatal = []; this.cut = null; this.stats = { ovr: 0, void: 0, drop: 0, time: 0, start: 0, forks: 0, stall: 0 };
    for (let i = 0; i < n; i++) this.nodes.push({ i, id: 'P' + i, store: {}, up: false, bot: { next: 0, key: '' }, idle: 0 });
    this.cfg = cfg;
  }
  at(dt, f) { const e = { t: this.t + dt, s: this.sq++, f }; let i = this.q.push(e) - 1; const q = this.q; while (i) { const p = (i - 1) >> 1; if (q[p].t < e.t || (q[p].t === e.t && q[p].s < e.s)) break; q[i] = q[p]; i = p; } q[i] = e; }
  pop() { const q = this.q, top = q[0], x = q.pop(); if (q.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= q.length) break; if (c + 1 < q.length && (q[c + 1].t < q[c].t || (q[c + 1].t === q[c].t && q[c + 1].s < q[c].s))) c++; if (x.t < q[c].t || (x.t === q[c].t && x.s < q[c].s)) break; q[i] = q[c]; i = c; } q[i] = x; } return top; }
  run(ms) { const end = this.t + ms; while (this.q.length && this.q[0].t <= end) { const e = this.pop(); this.t = e.t; e.f(); } this.t = end; }
  key(a, b) { return a < b ? a + '-' + b : b + '-' + a; }
  boot(i, how) {
    const w = this, nd = this.nodes[i]; nd.up = true; const life = nd.life = {};
    const mesh = nd.mesh = new Mesh({ me: nd.id, now: () => w.t, send: (to, o) => w.send(i, Number(to.slice(1)), o) });
    const store = { get: (k) => (nd.store[k] === undefined ? null : JSON.parse(nd.store[k])), set: (k, v) => { nd.store[k] = JSON.stringify(v); } };
    const tb = nd.table = new Table({
      me: { id: nd.id, sk: 'sk' + i, seed: 'seed' + i, name: 'P' + i }, net: mesh, tid: 'TABLE', now: () => w.t, rand: w.R, store, hash,
      sign: (m) => hash(nd.id + '~' + m), verify: (s, m, id) => s === hash(id + '~' + m),
      exec: (fn, a, cb) => { const r = mockDeck(fn, JSON.parse(JSON.stringify(a))); w.at(5 + w.R() * 120, () => { if (nd.life === life) cb(r); }); },
      onEvent: (k, d) => { if (k === 'error' || k === 'cheat') w.errs.push([w.t, i, k, d]); if (k === 'fork') w.stats.forks++; }
    });
    const fatal = (m) => w.fatal.push(m); // recorded, not thrown: the table would catch it
    const commit = tb.commit; // watch every commit for divergence
    tb.commit = function (vs, cert) {
      const ph = this.chain.head, v = JSON.parse(vs);
      commit.call(this, vs, cert);
      const c = (w.child[ph] = w.child[ph] || {});
      if (!c[vs]) { c[vs] = 1; if (w.stats[v.t] !== undefined) w.stats[v.t]++; }
      if (v.t === 'start') { const dk = this.chain.S.hand.dk, was = (w.decks = w.decks || {})[dk]; if (was && was !== ph) fatal('DECK used twice: ' + dk); w.decks[dk] = ph; }
      const normal = Object.keys(c).filter((x) => JSON.parse(x).t !== 'ovr');
      if (normal.length > 1) fatal('SAFETY: two different entries after ' + ph + ' ' + normal.join(' || '));
      const S = this.chain.S, sum = S.members.reduce((x, m) => x + m.buy, 0);
      if (Engine.chips(S) !== sum) fatal('CHIPS: ' + Engine.chips(S) + ' != ' + sum + ' after ' + vs);
      if (S.members.some((m) => m.stack < 0 || m.stack !== Math.floor(m.stack))) fatal('bad stack');
      if (v.t === 'settle' && this.X && this.X.hole && v.c[this.seat()] && JSON.stringify(v.c[this.seat()]) !== JSON.stringify(this.X.hole)) fatal('CARDS differ');
    };
    if (how === 'create') tb.create(this.cfg); else { tb.resume(); tb.join(); }
    const loop = () => { if (nd.life !== life) return; if (!nd.frozen) { mesh.tick(); tb.tick(); this.bot(nd); } this.at(200, loop); };
    this.at(this.R() * 200, loop);
    for (let j = 0; j < this.n; j++) if (j !== i) this.connect(i, j);
  }
  crash(i) { const nd = this.nodes[i]; nd.up = false; nd.life = null; for (let j = 0; j < this.n; j++) if (j !== i) this.sever(i, j); }
  blocked(i, j) { return (this.cut && this.cut[i] !== this.cut[j]) || (this.opt.noDirect && this.opt.noDirect(i, j)); }
  connect(i, j) { // keep trying, as the real connector does
    const k = this.key(i, j), l = (this.links[k] = this.links[k] || { on: false, try: false, e: 0 });
    if (l.on || l.try) return; l.try = true;
    this.at(300 + this.R() * 2500, () => {
      l.try = false; const a = this.nodes[i], b = this.nodes[j];
      if (!a.up || !b.up) return;
      if (a.frozen || b.frozen || this.blocked(i, j)) return this.connect(i, j);
      l.on = true; l.dead = false; l.e++; a.mesh.up(b.id); b.mesh.up(a.id);
    });
  }
  sever(i, j) {
    const l = this.links[this.key(i, j)]; if (!l || !l.on || l.dead) return; l.dead = true; const e = ++l.e;
    this.at(500 + this.R() * 6000, () => { if (l.e !== e) return; l.on = false; for (const [x, y] of [[i, j], [j, i]]) if (this.nodes[x].up) this.nodes[x].mesh.down('P' + y); this.connect(i, j); });
  }
  send(i, j, o) {
    if (o[0] === 'm' && o[1].t === 'peeked') { // hands may only be shown to someone who is out, and must be the real ones
      const t = this.nodes[i].table, S = t.S(), m = S.members[E.indexOfId(S, 'P' + j)]; this.stats.peek = (this.stats.peek || 0) + 1;
      if (!m || m.stack || S.hand.r.some((q) => S.members[q.m] === m) || (S.cfg.tour ? !(m.place > 1) : S.cfg.rebuy)) this.fatal.push('PEEK: P' + j + ' was shown a hand while still in the game');
      if (JSON.stringify(o[1].c) !== JSON.stringify(t.X.hole)) this.fatal.push('PEEK: wrong cards');
    }
    const l = this.links[this.key(i, j)]; if (!l || !l.on || l.dead) return; const e = l.e, s = JSON.stringify(o); this.bytes = (this.bytes || 0) + s.length; l.t = Math.max(l.t || 0, this.t + 15 + this.R() * 110); this.at(l.t - this.t, () => { const nd = this.nodes[j]; if (l.e === e && nd.up && !nd.frozen) nd.mesh.recv('P' + i, JSON.parse(s)); }); }
  partition(groups) { this.cut = groups; for (let i = 0; i < this.n; i++) for (let j = i + 1; j < this.n; j++) if (groups && groups[i] !== groups[j]) this.sever(i, j); }
  bot(nd) {
    const t = nd.table, S = t.S(); if (!S) return; const R = this.R, m = t.mine();
    if (m && !m.left && S.run === false && E.eligible(S).length > 1 && nd.i === (this.opt.starter || 0) && !t.pending('run')) t.request('run', { run: true });
    if (m && !m.left && m.sit && !t.pending('sit') && R() < 0.05) t.request('sit', { sit: false });
    if (m && !m.left && E.champion(S) >= 0 && !t.pending('reset') && R() < 0.05) { this.crowned = (this.crowned || 0) + 1; t.request('reset'); }
    if (m && !m.left && !S.cfg.tour && m.stack === 0 && !t.pending('rebuy') && !(Engine.live(S) && t.seat() >= 0)) t.request('rebuy');
    if (this.storm && m && !m.left && R() < 0.15) t.request('name', { name: 'n' + Math.floor(R() * 1e6) }); // everyone fights for the next slot
    const st = t.stuck(); if (st && st.ready && R() < 0.05) t.override();
    if (t.X && this.t % 7 < 1) nd.mesh.linked().forEach((p) => nd.mesh.tell(p, { t: 'peek', x: t.X.hid })); // everyone tries to peek
    const h = S.hand, me = t.seat(); if (!h || h.turn !== me || me < 0 || !t.X || !t.X.hole || nd.idle > this.t) return;
    const k = h.id + h.ai; if (nd.bot.key !== k) { nd.bot = { key: k, next: this.t + 200 + R() * 1500 }; return; }
    if (this.t < nd.bot.next || t.pendingAct(me)) return;
    const o = E.options(S, me), x = R();
    if (o.raise && x < 0.22) { const r = R(); t.act('raise', r < 0.12 ? o.max : Math.min(o.max, o.min + Math.floor(R() * 3) * h.bb)); }
    else if (o.check) t.act('check'); else if (x < 0.75) t.act('call'); else t.act('fold');
  }
  alive() { return this.nodes.filter((n) => n.up && !n.frozen); }
  converged() { const a = this.alive().map((n) => n.table.chain); return a.every((c) => c && Math.abs(c.S.seq - a[0].S.seq) <= 1 && c.S.fk === a[0].S.fk); }
}
const E = Engine;

function scenario(seed, minutes) {
  const R = rng(seed * 7919 + 1), n = 2 + Math.floor(R() * 7);
  const noDirect = R() < 0.4 ? ((x) => (i, j) => hash('nd' + seed + i + '-' + j).charCodeAt(0) % 4 === 0 && i !== x && j !== x)(Math.floor(R() * n)) : null; // some pairs can never link directly
  const w = new World(seed, n, { stack: 500, bb: 10, turn: 15, up: R() < 0.5 ? 10 : 0, dbl: seed % 2 === 0, tour: seed % 4 === 1 }, { noDirect });
  w.boot(0, 'create');
  for (let i = 1; i < n; i++) w.at(R() * 8000 + (R() < 0.2 ? 60000 : 0), () => { if (!w.nodes[i].up) w.boot(i, 'join'); });
  const end = w.t + minutes * 60000, calm = 150000;
  w.storm = seed % 3 === 0; // constant contention plus rapid-fire faults: the hard case for agreement
  while (w.t < end) {
    if (w.storm) {
      w.run(300 + R() * 1200);
      const i = Math.floor(R() * n), j = Math.floor(R() * n), nd = w.nodes[i], x = R();
      if (x < 0.3 && nd.up) { w.crash(i); w.at(200 + R() * 1500, () => { if (!nd.up) w.boot(i, 'resume'); }); }
      else if (x < 0.8 && i !== j) w.sever(i, j);
      else if (x < 0.83) { w.partition(w.nodes.map(() => (R() < 0.5 ? 1 : 0))); w.at(500 + R() * 4000, () => w.partition(null)); }
      if (w.t > end - minutes * 60000 * 0.7) break; // storms are expensive to simulate
      continue;
    }
    w.run(4000 + R() * 25000);
    const x = R(), i = Math.floor(R() * n), nd = w.nodes[i];
    if (x < 0.25) { if (nd.up) { w.crash(i); const back = R() < 0.6 ? 1500 + R() * 4000 : 20000 + R() * 90000; w.at(back, () => { if (!nd.up) w.boot(i, 'resume'); }); } }
    else if (x < 0.4) { const j = Math.floor(R() * n); if (i !== j) w.sever(i, j); }
    else if (x < 0.5) { const g = w.nodes.map(() => (R() < 0.4 ? 1 : 0)); w.partition(g); w.at(3000 + R() * 70000, () => w.partition(null)); }
    else if (x < 0.6) nd.idle = w.t + R() * 60000;
    else if (x < 0.7 && nd.up && !nd.frozen) { nd.frozen = true; for (let j = 0; j < n; j++) if (j !== i) w.sever(i, j); w.at(2000 + R() * 60000, () => { nd.frozen = false; }); } // phone locked
    else if (x < 0.73) { for (let j = 0; j < n; j++) if (w.nodes[j].up) w.crash(j); w.at(3000 + R() * 5000, () => { for (let j = 0; j < n; j++) if (!w.nodes[j].up) w.boot(j, 'resume'); }); } // everybody at once
  }
  // Let the network heal, then the table must sort itself out and keep dealing.
  w.storm = false; w.partition(null); w.nodes.forEach((nd, i) => { nd.frozen = false; nd.idle = 0; if (!nd.up) w.boot(i, 'resume'); });
  w.run(calm);
  const before = Math.max(...w.nodes.map((x) => x.table.chain ? x.table.chain.S.hn : 0)), s0 = Math.max(...w.nodes.map((x) => x.table.chain ? x.table.chain.S.seq : 0));
  w.run(90000);
  let ok = false; for (let k = 0; k < 40 && !ok; k++) { ok = w.converged(); if (!ok) w.run(500); }
  const S = w.nodes[0].table.S(), seated = S.members.filter((m) => m.on && !m.left).length;
  const bad = w.fatal.slice(0, 2).map((m) => m.slice(0, 200));
  if (!ok) bad.push('NOT CONVERGED ' + JSON.stringify(w.nodes.map((x) => x.table.chain && [x.table.chain.S.seq, x.table.chain.S.fk, x.table.chain.S.w, x.table.standing()])));
  const pl = S.members.map((m) => m.place).filter(Boolean); if (S.cfg.tour && pl.filter((p) => p === 1).length > 1) bad.push('TWO CHAMPIONS');
  if (S.cfg.tour && E.champion(S) >= 0 && S.members.some((m) => !m.left && !m.place)) bad.push('UNPLACED');
  w.stats.champs = w.crowned || 0;
  if (S.cfg.tour ? S.members.some((m) => !m.on && !m.left) : seated !== n) bad.push('ONLY ' + seated + '/' + n + ' back');
  if (S.seq - s0 < 20) bad.push('STALLED: ' + (S.seq - s0) + ' entries in 90s; ' + JSON.stringify({ hand: S.hand && [S.hand.phase, S.hand.turn], run: S.run, stuck: w.nodes[0].table.stuck() }));
  return { n, bad, stats: w.stats, hands: before, errs: w.errs, w };
}

module.exports = { World, scenario, rng, mockDeck };
if (require.main === module) {
  const from = Number(process.argv[2] || 1), count = Number(process.argv[3] || 40), min = Number(process.argv[4] || 12), t0 = Date.now();
  let fails = 0; const tot = {}, sizes = {}, errs = {};
  for (let s = from; s < from + count; s++) {
    try { const r = scenario(s, min); sizes[r.n] = (sizes[r.n] || 0) + 1; for (const k in r.stats) tot[k] = (tot[k] || 0) + r.stats[k];
      r.errs.forEach((e) => { const k = e[2] + ':' + JSON.stringify(e[3]); errs[k] = (errs[k] || 0) + 1; });
      if (r.bad.length) { fails++; console.log(`seed ${s} (${r.n}p)`, r.bad.join(' | ')); } }
    catch (e) { fails++; console.log(`seed ${s} THREW`, e.message.slice(0, 600)); }
    if (Date.now() - t0 > 50000 && s < from + count - 1) { console.log('stopping early for time at seed', s); break; }
  }
  console.log(`${fails ? 'FAILED ' + fails : 'OK'} seeds ${from}..; players`, JSON.stringify(sizes), 'entries', JSON.stringify(tot), 'errors', JSON.stringify(errs), ((Date.now() - t0) / 1000).toFixed(1) + 's');
  process.exit(fails ? 1 : 0);
}
