// Playing the computer in a real browser: offline throughout, reload and resume, folding ahead,
// a whole tournament, and layouts. Needs Playwright + Chromium.
//   node tools/poker_solo_e2e.mjs [--shots DIR]
import { createRequire } from 'module';
import { createServer } from 'http';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import assert from 'assert';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pw; try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const si = process.argv.indexOf('--shots'), shots = si > 0 ? process.argv[si + 1] : null, t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
const TYPES = { html: 'text/html', js: 'text/javascript', png: 'image/png', webmanifest: 'application/manifest+json' };
let down = false;
const server = createServer((q, r) => { if (down) return q.socket.destroy(); const p = new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html'); try { const b = readFileSync(join(ROOT, p)); r.writeHead(200, { 'content-type': TYPES[p.split('.').pop()] || 'text/plain' }); r.end(b); } catch { r.writeHead(404); r.end(); } });
await new Promise((ok) => server.listen(0, ok)); const url = `http://localhost:${server.address().port}/poker/`;

const browser = await pw.chromium.launch(), ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), pg = await ctx.newPage(), errors = [], outside = [];
pg.on('pageerror', (e) => errors.push(e.message)); pg.on('console', (m) => { if (m.type() === 'warning' && /table|crypto/.test(m.text())) errors.push(m.text()); }); pg.on('dialog', (d) => d.accept());
pg.on('request', (r) => { if (!r.url().startsWith(url) && !r.url().startsWith('blob:')) outside.push(r.url()); }); pg.on('websocket', (w) => outside.push(w.url()));
await ctx.addInitScript(() => { window.NET = 0; for (const k of ['RTCPeerConnection', 'WebSocket', 'Worker']) { const O = window[k]; window[k] = function (...a) { window.NET++; return new O(...a); }; } });
const shot = async (n) => { if (shots) await pg.screenshot({ path: join(shots, `solo-${n}.png`) }); };
const st = () => pg.evaluate(() => { const g = window.PokerDebug.g, t = g && g.table, S = t && t.S(); if (!S) return {}; const h = S.hand; return { hn: S.hn, id: h && h.id, ai: h && h.ai, phase: h && h.phase, board: t.board(), hole: t.X && t.X.hole, stacks: S.members.map((m) => m.stack), names: S.members.map((m) => m.name), mine: !!h && h.turn >= 0 && h.turn === t.seat(), place: t.mine().place, champ: Engine.champion(S), folded: t.watching(), live: Engine.live(S), chips: Engine.chips(S), levels: Object.values(t.bots).map((b) => b.level) }; });
const until = async (f, ms, what) => { const end = Date.now() + ms; let s; while (Date.now() < end) { s = await st(); if (await f(s)) return s; await pg.waitForTimeout(60); } await shot('stuck'); throw new Error('timed out waiting for ' + what + ' ' + JSON.stringify(s)); };
const turn = () => until((s) => s.mine && pg.isVisible('#acts .row .btn'), 40000, 'my turn');
const press = (n) => pg.click(`#acts .row .btn:nth-child(${n})`);
const b = (name) => pg.getByRole('button', { name, exact: true }).last().click();
const setup = async (tour, o = {}) => { await b(tour ? 'Tournament' : 'Cash game'); for (const [k, v] of Object.entries(o)) if (/^(n|level)$/.test(k)) await pg.click(`.seg[data-k=${k}] button:text-is("${v}")`); else await pg.locator(`select[data-k=${k}]`).selectOption({ label: v }); };
const M = '#bet .marks button:last-child', hurry = async () => { for (const t of ['Skip to the next hand', 'Next hand']) if (await pg.getByText(t, { exact: true }).isVisible()) await pg.getByText(t, { exact: true }).click({ timeout: 500 }).catch(() => {}); };
const lose = async () => { const s = await st(); if (s.mine && await pg.isVisible('#acts .row') && s.stacks[0] > 100) { await press(/Check/.test(await pg.textContent('#acts .row .btn:nth-child(2)')) ? 2 : 1); await pg.waitForTimeout(60); } else await shove(); }; // give chips away, then go in with the last of them: shoving from the start mostly wins the blinds
const shove = async () => { const s = await st(); if (s.mine && await pg.isVisible('#acts .row')) { if (await pg.isVisible(M)) { await pg.click(M); await press(3); } else await press(2); } else await hurry(); await pg.waitForTimeout(60); };
try {
  await pg.goto(url); await pg.evaluate(() => navigator.serviceWorker.ready); await pg.waitForFunction(() => navigator.serviceWorker.controller); await pg.waitForTimeout(600); await shot('home');
  down = true; await ctx.setOffline(true); log('server gone, browser offline');

  // Cash game: play, fold, skip, reload, save and quit
  await pg.click('#b-solo'); await pg.waitForTimeout(350); await shot('new-tour'); await setup(false, { n: 7 }); await shot('new-cash');
  assert.deepEqual(await pg.$$eval('.sheet .f:not(.off) [aria-pressed=true]', (x) => x.map((s) => s.textContent)), ['Cash game', '7', 'Medium']); assert.deepEqual(await pg.$$eval('.sheet select', (x) => x.map((s) => s.selectedOptions[0].textContent)), ['1,000', '5 / 10', 'No limit', 'Never']);
  await b('Start game'); let s = await turn(); await pg.waitForTimeout(700); await shot('turn');
  assert.equal(s.names.length, 8); assert.equal(new Set(s.names.map((n) => n.toLowerCase())).size, 8); assert(s.levels.every((l) => l === 1)); assert.equal(s.hole.length, 2);
  assert.equal(await pg.isVisible('#clock'), false); assert.equal(await pg.evaluate(() => location.hash), '#solo');
  await pg.click('#b-menu'); await pg.waitForTimeout(300); await shot('menu'); assert.equal(await pg.getByText('Invite friends').count(), 0); await b('Hand history'); assert.match(await pg.textContent('.log'), /Hand 1/); await pg.keyboard.press('Escape');
  let hands = 0; for (const end = Date.now() + 30000; Date.now() < end && hands < 3;) { s = await st(); if (s.board.length >= 3 && s.mine) hands = 9; else if (s.mine && await pg.isVisible('#acts .row')) await press(2); else if (await pg.getByText('Next hand', { exact: true }).isVisible()) await pg.getByText('Next hand', { exact: true }).click(); await pg.waitForTimeout(80); }
  s = await turn(); await pg.waitForTimeout(900); await shot('flop'); const was = await st(); await pg.reload(); const now = await until((x) => x.id, 5000, 'resume after reload');
  assert.deepEqual([now.id, now.ai, now.hole, now.board, now.stacks], [was.id, was.ai, was.hole, was.board, was.stacks]); log('reloaded offline into the same hand, same cards, on the ' + now.phase);
  await turn(); await pg.click('#b-home'); await pg.waitForSelector('.carry'); await pg.waitForTimeout(200); await shot('home-saved'); assert.match(await pg.textContent('.carry'), /Cash game, hand \d+ · [\d,]+ chips/); assert.equal(await pg.evaluate(() => location.hash), '');
  await pg.reload(); assert(await pg.isVisible('#home')); await pg.click('.carry'); assert.equal((await until((x) => x.id, 5000, 'resume from home')).id, was.id); log('stepped away and resumed from the home screen');
  await turn(); const free = /Check/.test(await pg.textContent('#acts .row .btn:nth-child(2)')); await press(1); if (free) { await pg.waitForTimeout(250); await shot('fold'); await pg.locator('.sheet .btn', { hasText: 'Fold' }).click(); } s = await st(); assert(s.folded || !s.live); await pg.waitForTimeout(150); await shot('folded');
  const skip = pg.getByText('Skip to the next hand'); if (await skip.isVisible()) await skip.click(); await until((x) => x.hn > s.hn, 9000, 'the next hand'); log('folded and moved straight on');
  // Go broke on purpose: buying back in, while the computer players do so by themselves
  const duel = async () => { await pg.click('#b-menu'); await b('New game'); await setup(false, { n: 1, level: 'Easy', stack: '500', bb: '50 / 100' }); await b('Start game'); await until((x) => x.names && x.names.length === 2 && x.chips === 1000 && x.phase !== 'done', 5000, 'one opponent'); };
  await duel();
  let seen = '', since = Date.now(); const begun = since; // however long the luck lasts, but never standing still
  while (!(await pg.getByText(/^Buy back in/).isVisible())) {
    const q = await st(), k = JSON.stringify([q.hn, q.phase, q.mine, q.stacks, q.board]); if (k !== seen) { seen = k; since = Date.now(); }
    if (Date.now() - since > 15000 || Date.now() - begun > 240000) { await shot('stuck'); throw new Error((Date.now() - since > 15000 ? 'the game stood still at ' : 'never went broke, at ') + k + ' ' + await pg.textContent('#acts')); }
    if (q.phase === 'done' && q.stacks[0] >= 1000) await duel(); else await lose(); // won it all: try again
  }
  await pg.getByText(/^Buy back in/).waitFor({ timeout: 5000 }); { await shot('broke'); const hn = (await st()).hn; await pg.getByText(/^Buy back in/).click(); await until((x) => x.hn > hn && x.stacks[0] > 0, 9000, 'dealt back in'); log('went broke and bought back in after ' + hn + ' hands'); }

  // Tournament: shove until knocked out or champion
  await pg.click('#b-menu'); await b('New game'); await pg.waitForTimeout(350); await shot('replace'); assert.match(await pg.textContent('.sheet'), /replaces the game/); await setup(true, { n: 5, level: 'Hard', stack: '500', bb: '25 / 50', up: '5 hands' }); await b('Start game');
  s = await until((x) => x.names && x.names.length === 6, 5000, 'tournament'); const total = 3000;
  for (const end = Date.now() + 90000; ;) { s = await st(); assert.equal(s.chips, total); if (s.place) break; if (Date.now() > end) throw new Error('still in'); await shove(); }
  if (s.place > 1 && s.champ < 0) { await pg.getByText('Skip to the result').waitFor({ timeout: 15000 }); await pg.waitForTimeout(500); await shot('out'); const a = Date.now(); await pg.click('text=Skip to the result'); await pg.waitForSelector('.rank', { timeout: 20000 }); log(`out in ${s.place}th place, skipped to the result in ${Date.now() - a} ms`); }
  await pg.waitForSelector('.rank', { timeout: 20000 }); await pg.waitForTimeout(700); await shot('results'); const places = await pg.$$eval('.rank li em', (e) => e.map((q) => q.textContent)); assert.equal(places.length, 6); assert.equal(places[0], '1st'); log('tournament finished: ' + places.join());
  await b('See the table'); await pg.waitForTimeout(3500); assert.equal(await pg.isVisible('.sheet'), false); await shot('over'); await b('Results'); await b('Home'); assert.equal(await pg.locator('.carry').count(), 0);
  await b('Play solo'); await b('Start game'); s = await until((x) => x.hn === 1 && x.champ < 0 && x.chips === total, 9000, 'a new tournament, set up as before'); await turn(); log('new tournament under way');
  // Blinds: how often and how fast are separate choices; a cash game asks how fast only if they go up at all
  await pg.click('#b-menu'); await b('New game'); const pace = pg.getByRole('button', { name: 'Fast, doubling' }); await setup(false); assert(await pace.isDisabled()); await pg.locator('select[data-k=later]').selectOption({ label: '3 hands' }); assert.equal(await pace.count(), 1); await setup(true, { n: 1, level: 'Easy', stack: '10,000', bb: '5 / 10', up: '2 hands' }); await pace.click(); await pg.waitForTimeout(200); await shot('new-fast'); await b('Start game');
  const bl = {}; for (const end = Date.now() + 60000; Date.now() < end && !bl[7];) { s = await st(); if (s.hn && s.chips === 20000) bl[s.hn] = (await pg.textContent('.top small')); if (s.mine && await pg.isVisible('#acts .row')) await press(/Check/.test(await pg.textContent('#acts .row .btn:nth-child(2)')) ? 2 : 1); else await hurry(); await pg.waitForTimeout(60); }
  log('fast blinds: ' + JSON.stringify(bl)); assert.deepEqual([1, 2, 3, 5, 7].map((h) => (bl[h].match(/\d+\/\d+/) || [])[0]), ['5/10', '5/10', '10/20', '20/40', '40/80']); assert.match(bl[7], /up in 2/);
  // A game saved before the games shared their settings carries on; one that can't be read is left alone
  await pg.click('#b-home'); await pg.evaluate(() => { localStorage.setItem('pkr.solo.chain', localStorage.getItem('poker.solo.chain')); localStorage.setItem('pkr.name', '"Ivy"'); localStorage.setItem('pkr.tables', '{"solo":{"hand":3,"at":1},"ABCDEFGH":{"at":' + Date.now() + ',"hand":2,"stack":900},"bad":null}'); localStorage.removeItem('poker.solo.chain'); });
  await pg.reload(); assert.deepEqual(await pg.$$eval('.carry b', (e) => e.map((q) => q.textContent)), ['Against the computer', 'With friends']); assert.equal(await pg.evaluate(() => localStorage.getItem('games.name')), '"Ivy"'); await pg.locator('.carry').first().click(); await turn();
  await pg.click('#b-home'); await pg.evaluate(() => { localStorage.setItem('poker.solo.chain', '{"v":1,"S":{}}'); localStorage.removeItem('pkr.tables'); }); await pg.goto(url + '#solo'); await pg.reload(); assert(await pg.isVisible('#home')); assert.equal(await pg.locator('.carry').count(), 0); log('old saves carried over, broken ones ignored');

  // Every table size, plus small and wide screens
  for (const [w, h, n] of [[390, 844, 1], [390, 844, 3], [390, 844, 6], [375, 667, 7], [320, 568, 7], [1280, 800, 2], [1280, 800, 7]]) { await pg.setViewportSize({ width: w, height: h }); if (h === 568) await shot('home-small'); await b('Play solo'); await pg.waitForTimeout(300); if (h === 568) await shot('new-small'); await setup(false, { n }); await b('Start game'); await turn(); await pg.waitForTimeout(700); await shot(`${n}-${w}`); await pg.waitForTimeout(700); await shot(`${n}-${w}-b`); assert.equal(await pg.locator('.seat').count(), n + 1); await pg.click('#b-home'); }
  assert.equal(await pg.evaluate(() => window.NET), 0, 'no sockets, peers or workers'); assert.deepEqual(outside, []); assert.deepEqual(errors, []); log('PASS solo');
} catch (e) { log('FAIL', e.stack.slice(0, 900), errors); process.exitCode = 1; }
await browser.close(); server.closeAllConnections(); server.close();
