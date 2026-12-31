// End-to-end test in real browsers: real WebRTC, real cards, separate profiles.
// Runs its own tiny Nostr relay so it needs no internet. Needs Playwright + Chromium.
//   node tools/poker_e2e.mjs [scenario ...] [--shots DIR]     scenarios: play feel tour drop headsup comings blackout reload asleep moved apart ahead all pair
import assert from 'assert';
import { phones, sleep } from './phones.mjs';

const argv = process.argv.slice(2), si = argv.indexOf('--shots'), shots = si >= 0 ? argv.splice(si, 2)[1] : null;
const t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a), NAMES = ['Ana', 'Ben', 'Cleo', 'Dev', 'Eli', 'Fay', 'Gus', 'Hana'];
const b = (x, name) => x.pg.getByRole('button', { name, exact: true }).last().click();
const copied = (x) => x.pg.evaluate(() => { let t; navigator.clipboard.writeText = (y) => { t = y; return Promise.resolve(); }; [...document.querySelectorAll('.sheet .btn')].find((q) => /Copy as text/.test(q.textContent)).click(); return t; });

class Game {
  constructor(name) { this.name = name; this.p = []; }
  async open(n, fragile) { this.t = await phones('poker', { shots, fragile }); this.url = this.t.url; for (let i = 0; i < n; i++) await this.add(i); }
  watch(x) { x.pg.on('console', (m) => { if (m.type() === 'warning' && /table|crypto/.test(m.text())) this.t.errors.push(x.n + ': ' + m.text()); }); }
  async add(i, vp) { const x = await this.t.add(NAMES[i], vp); x.i = i; this.p[i] = x; this.watch(x); return x; }
  async tab(x) { await this.t.revive(x); this.watch(x); }
  async friends(x, how) { await x.pg.goto(this.url); await b(x, 'Play with friends'); await x.pg.fill('#name', x.n); await b(x, how); }
  /* Set up a game and get everyone into the room. go() then presses Start game. */
  async start(n, cfg = {}) {
    await this.open(n, cfg.fragile); if (cfg.apart) for (const x of this.p) await x.ctx.addInitScript(() => { Cut.direct = true; }); const a = this.p[0]; await this.friends(a, 'Start a game'); await a.pg.click(`.seg[data-k=type] button:nth-child(${cfg.tour ? 1 : 2})`); if (cfg.shot || cfg.tour) { await sleep(300); await this.shot(0, 'new'); }
    await a.pg.locator('select[data-k=turn]').selectOption({ label: '15 seconds' }); await b(a, 'Start game'); await a.pg.waitForSelector('.code-big');
    this.code = (await a.pg.textContent('.code-big')).trim(); this.link = this.url + '#t=' + this.code.replace('-', ''); if (cfg.shot) { await sleep(300); await this.shot(0, 'invite'); }
    await Promise.all(this.p.slice(1).map((x) => this.enter(x))); await this.until(() => this.all((s) => s.members === n && s.links === n - 1), 25000, 'full mesh');
  }
  async enter(x) { await this.friends(x, 'Join a game'); await x.pg.fill('#code', this.code); await b(x, 'Join game'); }
  async go(i = 0) { await this.p[i].pg.locator('.sheet .btn:enabled', { hasText: 'Start game' }).click({ timeout: 9000 }); await Promise.all(this.live().map((x) => x.pg.waitForSelector('#game.on'))); await this.until(async () => (await Promise.all(this.live().map((x) => x.pg.isVisible('.sheet')))).every((v) => !v), 3000, 'the sheets to close'); }
  st(x) { return x.pg.evaluate(() => { const g = window.PokerDebug.g, t = g && g.table, S = t && t.S(); if (!S) return { links: g ? g.mesh.linked().length : -1 }; const h = S.hand; return { seq: S.seq, head: t.chain.head, hn: S.hn, members: S.members.filter((m) => !m.left).length, on: S.members.filter((m) => m.on).length, links: g.mesh.linked().length, phase: h && h.phase, hid: h && h.id, hole: t.X && t.X.hole, seat: t.seat(), turn: h ? h.turn : -1, cur: h && h.cur, chips: Engine.chips(S), me: t.mine() && { on: t.mine().on, stack: t.mine().stack }, relays: g.links.bus.up(), fresh: S.members.every((m) => m.left || g.mesh.age(m.id) < 2500), stuck: !!t.stuck() }; }).catch(() => ({})); }
  live() { return this.p.filter((x) => x.up); }
  async all(f) { const s = await Promise.all(this.live().map((x) => this.st(x))); this.last = s; return s.every(f); }
  async until(f, ms, what) { const end = Date.now() + ms, s = Date.now(); while (Date.now() < end) { if (await f()) { return Date.now() - s; } await new Promise((r) => setTimeout(r, 120)); } throw new Error(`${this.name}: timed out waiting for ${what}: ${JSON.stringify(this.last)}`); }
  shot(i, name) { return this.t.shot(this.p[i], this.name + '-' + name); }
  /* Click real buttons whenever it's someone's turn. */
  async play(until, ms, what, style = {}) {
    const end = Date.now() + ms, s0 = Date.now();
    for (;;) {
      if (await until()) return Date.now() - s0;
      if (Date.now() > end) throw new Error(`${this.name}: timed out playing until ${what}: ${JSON.stringify(await Promise.all(this.live().map((x) => this.st(x))))}`);
      await Promise.all(this.live().map(async (x) => { if (x.idle) return; await x.pg.evaluate((st) => { const b = [...document.querySelectorAll('#acts .row .btn')], g = window.PokerDebug.g; if (!b.length || !g.table.X || !g.table.X.hole) { const r = [...document.querySelectorAll('#acts > .btn')].find((q) => /Buy back|deal me in|Resume/.test(q.textContent)); if (r) r.click(); return; } if (st.shove) { const m = document.querySelector('#bet .marks button:last-child'); if (m && b.length === 3) { m.click(); b[2].click(); } else b[b.length === 2 && /All in/.test(b[1].textContent) ? 1 : 1].click(); return; } if (st.raise && Math.random() < st.raise && b[2] && b.length === 3) { b[2].click(); return; } b[1].click(); }, style).catch(() => {}); }));
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  hand(n) { return () => this.all((s) => s.hn >= n); }
  async agree() { await this.until(() => this.all((s, _, a) => s.head && s.head === a[0].head), 6000, 'identical logs').catch(async () => { await this.play(() => this.all((s, _, a) => s.head === a[0].head), 8000, 'identical logs'); }); const c = new Set(this.last.map((s) => s.chips)); if (c.size !== 1) throw new Error('chip totals differ'); }
  async done() { await this.t.done(); log('PASS', this.name); }
}

const S = {
  async play() { // eight players, full hands, screenshots
    const g = new Game('play'); await g.start(8, { shot: 1 }); log('play: 8 players, 28 direct links'); await g.shot(0, 'room');
    await g.go(3); const d = await g.until(() => g.all((s) => s.phase === 'pre' && s.hole), 40000, 'first deal'); log(`play: first 8-way deal took ${(d / 1000).toFixed(1)}s`);
    const holes = g.last.map((s) => s.hole).flat(); if (new Set(holes).size !== 16) throw new Error('duplicate hole cards'); await g.shot(0, 'preflop');
    const x = g.live().find((_, i) => g.last[i].turn === g.last[i].seat); if (x) { // drag the slider up, then one tap
      await x.pg.waitForTimeout(1300); const tr = await x.pg.locator('#bet .track').boundingBox(), low = await x.pg.textContent('#b-main'), cx = tr.x + tr.width / 2;
      await x.pg.mouse.move(cx, tr.y + tr.height - 16); await x.pg.mouse.down(); await x.pg.mouse.move(cx, tr.y + tr.height * 0.55, { steps: 5 }); await x.pg.mouse.up(); const hi = await x.pg.textContent('#b-main');
      const num = (t) => Number(t.replace(/\D/g, '')); if (!(num(hi) > num(low))) throw new Error(`slider did nothing: ${low} -> ${hi}`); await g.shot(x.i, 'raise'); await x.pg.click('#b-main'); await g.until(() => g.all((s) => s.cur === num(hi)), 5000, 'the raise to land'); log(`play: slider took ${low} to ${hi}`); }
    await g.play(() => g.all((s) => s.phase === 'river' || s.phase === 'done'), 40000, 'river'); await g.shot(1, 'river');
    await g.play(() => g.all((s) => s.phase === 'done'), 20000, 'showdown'); await sleep(1500); await g.shot(1, 'showdown'); await g.p[4].pg.setViewportSize({ width: 1280, height: 800 }); await sleep(500); await g.shot(4, 'wide');
    await g.play(g.hand(2), 40000, 'hand 2'); await g.agree(); await g.done();
  },
  async feel() { // names on arrival, no wait between hands, a smooth clock, chips and cards in motion
    const g = new Game('feel'); await g.start(3); const x = await g.add(3); await x.pg.goto(g.link); await x.pg.waitForSelector('#name'); await sleep(300); await g.shot(3, 'name');
    for (const bad of ['', 'Player']) { await x.pg.fill('#name', bad); await b(x, 'Join game'); if (!(await x.pg.textContent('.err')) || (await g.st(x)).links !== -1) throw new Error(`could join as "${bad}"`); }
    await x.pg.fill('#name', 'Dev'); await b(x, 'Join game'); await g.until(() => g.all((s) => s.members === 4 && s.links === 3), 20000, 'invited player seated');
    await sleep(3000); await g.go();
    const names = await g.p[0].pg.$$eval('.plate .nm', (e) => e.map((q) => q.textContent).sort().join()); if (names !== 'Ben,Cleo,Dev,You') throw new Error('names: ' + names); const d = await g.until(() => g.all((s) => s.phase === 'pre' && s.hole), 20000, 'first deal'); log(`feel: first deal ${(d / 1000).toFixed(1)}s after tapping Start game`); await g.shot(0, 'dealing');
    const steps = await g.p[0].pg.evaluate(() => new Promise((ok) => { const o = [], t0 = performance.now(); (function f(t) { const r = document.querySelector('.seat.turn .ring .fg'); if (r) o.push(parseFloat(getComputedStyle(r).strokeDashoffset)); if (t - t0 < 2000) requestAnimationFrame(f); else ok(o); })(t0); }));
    const moved = steps.slice(1).map((v, i) => v - steps[i]), big = Math.max(...moved), distinct = new Set(steps).size; log(`feel: clock drew ${distinct} positions in 2s, biggest step ${big.toFixed(2)}%`); if (distinct < 40 || big > 2) throw new Error('clock is jerky');
    for (const n of [2, 3]) { // time from "the next hand has begun" to "everyone can see their cards"
      await Promise.all(g.p.map((y) => y.pg.evaluate((n) => { window.T = null; const t = setInterval(() => { const G = window.PokerDebug.g.table, h = G.S().hand; if (h.n < n) return; window.T = window.T || { a: performance.now() }; if (h.n === n && G.X && G.X.hole) { window.T.b = performance.now(); clearInterval(t); } }, 5); }, n)));
      await g.play(() => g.all((s) => s.hn >= n && s.hole), 60000, 'hand ' + n); const w = await Promise.all(g.p.map((y) => y.pg.evaluate(() => window.T.b - window.T.a))); log(`feel: hand ${n} cards ready after ${w.map((v) => Math.round(v)).join('/')} ms`); if (Math.max(...w) > 2500) throw new Error('slow deal'); }
    await g.agree(); await g.done();
  },
  async ahead() { // choosing what to do before your turn
    const g = new Game('ahead'); await g.start(3); await g.go(); await g.until(() => g.all((s) => s.phase === 'pre' && s.hole), 20000, 'deal');
    const order = () => { const t = g.last[0].turn; return [0, 1, 2].map((k) => g.p.find((x, i) => g.last[i].seat === (t + k) % 3)); }, pick = (x, name) => x.pg.locator('.plan').getByRole('button', { name, exact: true }).click(), on = (x) => x.pg.$$eval('.plan [aria-pressed=true]', (e) => e.map((q) => q.textContent).join()), press = (x, re) => x.pg.locator('#acts .row .btn', { hasText: re }).click();
    const [d, sb, bb] = order(); await pick(sb, 'Call 5'); await pick(bb, 'Check'); if (await on(sb) !== 'Call 5' || await on(bb) !== 'Check') throw new Error('choices not shown'); await sleep(200); await g.shot(sb.i, 'chosen');
    await bb.pg.setViewportSize({ width: 320, height: 568 }); await sleep(300); await g.shot(bb.i, 'chosen-small'); const wide = await bb.pg.$$eval('.plan button', (e) => e.filter((q) => { const r = document.createRange(); r.selectNodeContents(q.firstChild); return r.getBoundingClientRect().width > q.clientWidth - 6; }).map((q) => q.textContent)); if (wide.length) throw new Error('too wide for a small phone: ' + wide); await bb.pg.setViewportSize({ width: 390, height: 844 });
    await press(d, /^Call 10/); await g.until(() => g.all((s) => s.phase === 'flop' && s.turn >= 0), 9000, 'the flop, with nobody else touching a thing');
    await sleep(400); await pick(bb, 'Check / fold'); await pick(d, 'Call any'); await press(sb, /^Bet/); await g.until(() => g.all((s) => s.phase === 'turn' && s.turn >= 0), 9000, 'one to fold and one to call'); if (!(await bb.pg.evaluate(() => { const t = window.PokerDebug.g.table; return t.S().hand.r[t.seat()].f; }))) throw new Error('should have folded'); log('ahead: called, checked, folded and called any, all before the turn came');
    await pick(d, 'Check'); await press(sb, /^Bet/); await g.until(() => g.all((s) => s.turn === g.last[d.i].seat), 9000, 'the bet'); await d.pg.waitForSelector('#acts .row .btn'); await sleep(900); await g.all(() => true); if (g.last[d.i].turn !== g.last[d.i].seat || await d.pg.locator('.plan').count()) throw new Error('a check must not outlive a bet');
    await press(d, /^Call/); await g.until(() => g.all((s) => s.phase === 'river' && s.turn >= 0), 9000, 'the river'); await sleep(400); await pick(d, 'Check'); await pick(d, 'Check'); if (await on(d)) throw new Error('could not take it back'); await press(sb, /^Check/); await sleep(900); await g.all(() => true); if (g.last[d.i].turn !== g.last[d.i].seat) throw new Error('played a choice that was taken back');
    log('ahead: a bet drops a planned check, and choices can be taken back'); await g.play(g.hand(2), 20000, 'the next hand'); for (const x of g.p) if (await on(x)) throw new Error('a choice carried into the next hand'); await g.agree(); await g.done();
  },
  async peekfar() { await S.peek(1); }, // the same with every card shown through the relays, sealed
  async peek(apart) { // out of the tournament: the rest is played face up for you, and only you
    const g = new Game('peek'); await g.start(4, { tour: true, fragile: 1, apart }); await g.go(); await g.until(() => g.all((s) => s.phase === 'pre' && s.hole), 20000, 'deal');
    const act = (x, how) => x.pg.evaluate((how) => { const t = window.PokerDebug.g.table, S = t.S(), h = S.hand, i = t.seat(); if (i < 0 || !Engine.live(S) || h.turn !== i || !t.X || !t.X.hole || t.pendingAct(i)) return; const o = Engine.options(S, i); if (how === 'in') t.act(o.raise ? 'raise' : o.check ? 'check' : 'call', o.max); else t.act(o.check ? 'check' : 'fold'); }, how);
    const outs = () => Promise.all(g.p.map((x) => x.pg.evaluate(() => { const t = window.PokerDebug.g.table; return Engine.out(t.S(), t.mid()); })));
    for (const end = Date.now() + 90000; ;) { const o = await outs(), who = g.p.filter((x, i) => !o[i]); if (o.some(Boolean)) break; assert(Date.now() < end, 'nobody went out'); assert(who.length > 1); await Promise.all(g.p.map((x, i) => act(x, i < 2 ? 'in' : 'out'))); await sleep(100); } // two of them go all in until one is out
    const o = await outs(), k = o.indexOf(true), x = g.p[k], rest = g.p.filter((q, i) => !o[i]); await g.until(async () => (await x.pg.locator('.seat .cards.show').count()) >= 2, 20000, 'the hands to turn over');
    const seen = await x.pg.evaluate(() => { const t = window.PokerDebug.g.table; return Object.fromEntries(Object.entries(t.peek()).map(([i, c]) => [t.X.ids[i], c])); }); await sleep(700); await g.shot(k, 'watching');
    for (const q of rest) { const me = await q.pg.evaluate(() => { const t = window.PokerDebug.g.table; return { id: t.me.id, hole: t.X.hole, peek: Object.keys(t.peek()).length, live: Engine.live(t.S()) }; }); assert.deepEqual(seen[me.id], me.hole); assert.equal(me.peek, 0); if (me.live) assert.equal(await q.pg.locator('.seat .cards.show').count(), 0, 'nobody still in sees a thing'); }
    log('peek: ' + Object.keys(seen).length + ' hands face up for whoever is out, none for the rest'); await g.done();
  },
  async tour() { // play a tournament to the end: places, results, closed entry, then a new one
    const g = new Game('tour'); await g.start(3, { tour: true }); await g.go(); await g.until(() => g.all((s) => s.phase === 'pre' && s.hole), 20000, 'deal');
    const late = await g.add(3); late.up = false; await g.enter(late); await late.pg.getByText('already under way').waitFor({ timeout: 15000 }); await sleep(300); await g.shot(3, 'waiting'); log('tour: a late arrival waits for the next one');
    const champ = () => g.p[0].pg.evaluate(() => Engine.champion(window.PokerDebug.g.table.S())); await g.play(async () => (await champ()) >= 0, 80000, 'a champion', { shove: 1 });
    await Promise.all(g.live().map((x) => x.pg.waitForSelector('.rank', { timeout: 20000 }))); const list = await g.p[0].pg.$$eval('.rank li em', (e) => e.map((q) => q.textContent).join()); if (!['1st,2nd,3rd', '1st,2nd,2nd'].includes(list)) throw new Error('places: ' + list);
    await g.until(async () => /Dev/.test(await g.p[0].pg.textContent('#next-up')), 5000, 'the late arrival in the next line-up'); await sleep(300); await g.shot(0, 'results'); log('tour: finished, everyone sees ' + list);
    await b(g.p[1], 'Play again'); late.up = true; await g.until(() => g.all((s) => s.members === 4 && s.hn === 1 && s.seat >= 0 && s.chips === 4000), 20000, 'late arrival in the next tournament');
    for (const x of g.p) if (await x.pg.isVisible('.sheet')) throw new Error('old results still showing'); await g.play(g.hand(2), 40000, 'second tournament under way'); await g.agree(); await g.done();
  },
  async drop() { // the table's creator dies without warning, then another, mid-hand
    const g = new Game('drop'); await g.start(5); await g.go(1); await g.play(() => g.all((s) => s.phase === 'flop'), 30000, 'flop');
    await g.p[0].ctx.setOffline(true); await g.t.kill(g.p[0]); log('drop: creator killed on the flop');
    const d = await g.play(g.hand(2), 60000, 'hand 2 without the creator', { raise: 0.1 }); log(`drop: next hand dealt ${(d / 1000).toFixed(1)}s after losing the creator`); await g.shot(1, 'without-creator');
    await g.p[0].ctx.setOffline(false); await g.tab(g.p[0]); await g.p[0].pg.goto(g.link); const b = await g.play(() => g.all((s) => s.on === 5 && s.links === 4), 40000, 'creator back'); log(`drop: creator back in their seat after ${(b / 1000).toFixed(1)}s`);
    const n = Math.max(...g.last.map((s) => s.hn)); await g.play(g.hand(n + 1), 50000, 'next hand with everyone'); await g.agree(); await g.done();
  },
  async headsup() { // two players, one vanishes: no majority left, so the survivor decides
    const g = new Game('headsup'); await g.start(2); await g.go(); await g.play(() => g.all((s) => s.phase === 'flop'), 30000, 'flop'); await g.shot(0, 'flop');
    await g.t.kill(g.p[1]); await g.p[0].pg.getByText('Ben is away').waitFor({ timeout: 15000 }); await g.shot(0, 'lost'); await g.p[0].pg.waitForSelector('.bar .btn', { timeout: 25000 }); await g.shot(0, 'carry-on');
    await b(g.p[0], 'Carry on'); await g.until(() => g.all((s) => s.phase === 'done' && s.me.stack === 1010), 5000, 'pot awarded'); log('headsup: survivor carried on and took the pot');
    await g.tab(g.p[1]); await g.p[1].pg.goto(g.link); await g.play(() => g.all((s) => s.on === 2 && s.links === 1), 15000, 'return'); await g.play(g.hand(2), 20000, 'hand 2'); await g.agree(); await g.done();
  },
  async comings() { // join mid-hand, sit out, come back, leave mid-hand, creator leaves for good
    const g = new Game('comings'); await g.start(3); await g.go(); await g.play(() => g.all((s) => s.phase === 'flop'), 30000, 'flop');
    const late = await g.add(3); await g.enter(late); await g.until(() => g.all((s) => s.members === 4 && s.links === 3), 15000, 'late joiner seated mid-hand'); await g.play(() => g.all((s) => s.hn >= 2 && s.seat >= 0), 40000, 'late joiner dealt in'); log('comings: joined mid-hand, dealt into the next');
    await g.p[1].pg.click('#b-menu'); await sleep(300); await g.shot(1, 'menu'); await g.p[1].pg.click('text=Sit out'); g.p[1].idle = true; await g.play(async () => (await g.st(g.p[1])).seat === -1, 45000, 'sat out'); g.p[1].idle = false;
    await g.p[1].pg.click('text=deal me in'); await g.p[0].pg.click('#b-menu'); await b(g.p[0], 'Leave game'); await sleep(300); await g.shot(0, 'leave'); await b(g.p[0], 'Leave'); await g.p[0].pg.waitForSelector('#home.on', { timeout: 8000 }); if (await g.p[0].pg.locator('.carry').count()) throw new Error('can rejoin after leaving'); g.p[0].up = false; log('comings: the creator left for good');
    const n = (await g.st(g.p[1])).hn; await g.play(() => g.all((s) => s.hn >= n + 1 && s.members === 3 && s.seat >= 0), 45000, 'next hand without the creator'); await g.p[2].pg.click('#b-menu'); await b(g.p[2], 'Connections'); await g.p[2].pg.waitForSelector('.links li:nth-child(2)'); await sleep(400); await g.shot(2, 'connections'); await b(g.p[2], 'Back to the game');
    await g.p[1].pg.click('#b-home'); await sleep(200); await g.shot(1, 'rejoin'); if (!/Cleo and Dev/.test(await g.p[1].pg.textContent('.carry'))) throw new Error('no way back in'); await g.p[1].pg.click('.carry'); await g.play(() => g.all((s) => s.on === 3 && s.links === 2 && s.seat >= 0), 40000, 'back from the home screen'); await g.agree(); await g.done();
  },
  async blackout() { // every relay disappears; the game must not notice, and lost links are re-made through peers
    const g = new Game('blackout'); await g.start(4); await g.go(); await g.play(() => g.all((s) => s.phase === 'pre' && s.hole), 30000, 'deal');
    const c = g.t.relay.count; g.t.relay.down(); await g.until(() => g.all((s) => s.relays === 0), 5000, 'relays gone'); log(`blackout: all relays dead (they had carried ${c} notes in total)`);
    await g.play(g.hand(2), 50000, 'hand 2 with no servers'); await g.p[1].pg.evaluate(() => { const L = window.PokerDebug.g.links; const p = Object.values(L.p).find((q) => q.act); p.act.pc.close(); L.drop(p.act); });
    await g.until(async () => !(await g.all((s) => s.links === 3)), 5000, 'link to go down'); const d = await g.play(() => g.all((s) => s.links === 3), 20000, 'link re-made through the mesh'); log(`blackout: severed link re-made through other players in ${(d / 1000).toFixed(1)}s, no servers involved`);
    await g.play(g.hand(3), 50000, 'hand 3'); await g.agree(); await g.done();
  },
  async asleep() { // phones locked for a while: everything they had open is dead, and nothing says so
    const g = new Game('asleep'); await g.start(4, { fragile: 1 }); await g.go(); await g.play(() => g.all((s) => s.phase === 'flop'), 30000, 'flop');
    const nap = async (who, ms) => {
      const s = Date.now(), wake = (x) => x.pg.evaluate((ms) => { Cut.all(); const end = Date.now() + ms; while (Date.now() < end); document.dispatchEvent(new Event('visibilitychange')); }, ms);
      await Promise.all(who.map((i) => wake(g.p[i]))); const d = await g.until(() => g.all((s, _, a) => s.links === 3 && s.head === a[0].head && s.fresh), 40000, 'everyone back in step');
      log(`asleep: ${who.length} phone(s) for ${ms / 1000}s, back in step ${(d / 1000).toFixed(1)}s after waking`); return d;
    };
    const slow = [await nap([1], 6000), await nap([2], 13000), await nap([0, 3], 9000)].filter((d) => d > 4000);
    const n = Math.max(...g.last.map((s) => s.hn)); await g.play(g.hand(n + 1), 50000, 'next hand'); await g.agree(); await g.done(); assert(!slow.length, 'too slow');
  },
  async moved() { // from wifi to mobile data mid-game: every connection silently stops, with the app still open
    const g = new Game('moved'); await g.start(3, { fragile: 1 }); await g.go(); await g.play(() => g.all((s) => s.phase === 'pre' && s.hole), 30000, 'cards');
    await g.p[1].pg.evaluate(() => Cut.all()); await sleep(3000); const d = await g.until(() => g.all((s) => s.links === 2 && s.fresh), 40000, 'hearing each other again'); log(`moved: hearing each other again after ${((d + 3000) / 1000).toFixed(1)}s`);
    await g.play(g.hand(3), 50000, 'hand 3'); await g.agree(); await g.done(); assert(d < 9000, 'too slow');
  },
  async apart() { // networks that never allow a direct link: the whole game goes through the relays
    const g = new Game('apart'); await g.start(4, { fragile: 1, apart: 1 }); await g.go(); const d = await g.play(g.hand(4), 60000, 'hand 4'); log(`apart: three hands with no direct links at all in ${(d / 1000).toFixed(1)}s`); await g.agree(); await g.done();
  },
  async reload() { // refresh mid-hand: same seat, same cards
    const g = new Game('reload'); await g.start(3); await g.go(); await g.play(() => g.all((s) => s.phase === 'flop' && s.hole), 30000, 'flop');
    const a = await g.st(g.p[2]), s = Date.now(); await g.p[2].pg.reload(); await g.until(async () => { const b = await g.st(g.p[2]); return b.hid === a.hid && b.hole && b.links === 2; }, 15000, 'cards back'); const b = await g.st(g.p[2]);
    if (JSON.stringify(a.hole) !== JSON.stringify(b.hole)) throw new Error('different cards after reload'); log(`reload: same hand and same cards back in ${((Date.now() - s) / 1000).toFixed(1)}s`); await g.shot(2, 'after');
    await g.play(g.hand(2), 40000, 'hand 2'); await g.agree(); await g.done();
  },
  async all() { // every phone dies at once
    const g = new Game('all'); await g.start(4); await g.go(); await g.play(() => g.all((s) => s.phase === 'flop' && s.hole), 30000, 'flop'); await sleep(700); const a = await g.st(g.p[1]);
    for (const x of g.p) await g.t.kill(x); log('all: every player gone'); for (const x of g.p) await g.tab(x); await Promise.all(g.p.map((x) => x.pg.goto(g.url))); await Promise.all(g.p.map((x) => x.pg.click('.carry')));
    const d = await g.until(() => g.all((s) => s.links === 3 && s.hid === a.hid && s.hole), 25000, 'hand restored'); log(`all: same hand restored from storage in ${(d / 1000).toFixed(1)}s`); await g.play(g.hand(2), 40000, 'hand 2'); await g.agree(); await g.done();
  },
  async pair() { // no relay ever: join by swapping codes, third player introduced through the mesh
    const g = new Game('pair'); await g.open(3); g.t.relay.down(); const [a, x, c] = g.p; await g.friends(a, 'Start a game'); await a.pg.click('.seg[data-k=type] button:nth-child(2)'); await b(a, 'Start game');
    const pair = async (h, j) => { await h.pg.click('text=Pair directly'); await h.pg.waitForSelector('#reply'); await sleep(300); if (h === a) await g.shot(0, 'offer'); const n1 = await copied(h);
      await g.friends(j, 'Join a game'); await j.pg.fill('#code', n1); await b(j, 'Join game'); await j.pg.getByText('Show them this').waitFor(); await sleep(300); if (h === a) await g.shot(j.i, 'reply'); const n2 = await copied(j); await h.pg.fill('#reply', n2); return [n1.length, n2.length]; };
    c.up = false; const l = await pair(a, x); await g.until(() => g.all((s) => s.members === 2 && s.links === 1), 15000, 'paired'); log(`pair: joined with zero servers (codes of ${l} characters)`);
    c.up = true; await pair(x, c); await g.until(() => g.all((s) => s.members === 3 && s.links === 2), 20000, 'third player meshed'); log('pair: third player paired with one phone and was introduced to the other');
    await g.go(); await g.play(g.hand(2), 50000, 'hand 2'); await g.agree(); await g.done();
  }
};
const names = argv.length ? argv : Object.keys(S); let bad = 0;
for (const n of names) try { await S[n](); } catch (e) { bad++; log('FAIL', n, e.message.slice(0, 900)); }
process.exit(bad ? 1 : 0);
