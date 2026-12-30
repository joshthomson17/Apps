// Scrabble with friends: real browsers over real WebRTC, from the first tap to a second game.
//   node tools/scrabble_friends_e2e.mjs [--shots DIR]
import assert from 'assert';
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { join } from 'path';
import { phones, sleep, ROOT } from './phones.mjs';
const S = createRequire(import.meta.url)('../scrabble/src/engine.js');
const dict = new S.Dictionary(readFileSync(join(ROOT, 'scrabble/words.txt'), 'utf8'));
const si = process.argv.indexOf('--shots'), t = await phones('scrabble', { shots: si > 0 ? process.argv[si + 1] : null });
const log = (...a) => t.log(...a);

const look = (x) => x.pg.evaluate(() => {
  const r = ui.lobby.room, S = r && r.g && r.state(), i = r ? r.index() : -1;
  return { g: r && r.g && r.g.n, head: r && r.g && r.g.head, len: r && r.g ? r.g.log.length : 0, me: i, turn: r ? r.turn() : -1, over: !!r && r.over(), S: i >= 0 ? S : null, all: S && JSON.stringify(S), canSkip: !!(r && r.g && r.waiting() && r.waiting().canSkip) };
});
const rack = (x) => x.pg.$$eval('#rack .tile', (l) => l.map((e) => e.querySelector('.lt').textContent || '?').sort().join(''));
const vis = (x, sel) => x.pg.locator(sel).isVisible();
const text = (x, sel) => x.pg.locator(sel).innerText();
const press = (x, name) => x.pg.locator('.sheet').getByRole('button', { name, exact: true }).click(); // on a sheet
const shut = (x) => x.pg.waitForFunction(() => getComputedStyle(document.querySelector('.veil')).visibility === 'hidden');
const phone = async (n, vp) => { const x = await t.add(n, vp); await x.pg.addInitScript(() => { window.buzzed = 0; navigator.vibrate = (x) => { window.buzzed += x === 60; }; }); return x; };
const history = async (x) => { await x.pg.click('#b-menu'); await x.pg.getByRole('button', { name: /^Move history/ }).click(); const l = await x.pg.$$eval('.sheet .log div', (e) => e.map((q) => q.textContent)); await sleep(250); return l; }; // newest first
const same = async (xs) => { const l = await Promise.all(xs.map(look)); return l.every((s) => s.all && s.head === l[0].head && s.all === l[0].all) && l[0]; };
const settled = (xs, len, what) => t.until(async () => { const s = await same(xs); return s && s.len >= len; }, 20000, what);
const best = (s, level = 'hard', ok = () => true) => S.chooseMove(S.generateMoves(s.S.board, s.S.racks[s.me], dict).filter(ok), level);
const wire = (m) => ({ t: 'play', p: m.placed.map((p) => [p.index, p.letter, p.blank ? 1 : 0]) });

async function put(x, p, drag) { // one tile from the rack to the board, by tapping or dragging
  const tile = x.pg.locator('#rack .tile').filter({ has: x.pg.locator('.lt', { hasText: p.blank ? /^$/ : new RegExp('^' + p.letter + '$') }) }).first(), cell = x.pg.locator(`.cell[data-i="${p.index}"]`);
  if (drag) {
    const a = await tile.boundingBox(), b = await cell.boundingBox();
    await x.pg.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await x.pg.mouse.down();
    await x.pg.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 }); await x.pg.mouse.up();
  } else { await tile.tap(); await cell.tap(); }
  if (p.blank) { await x.pg.locator('.letters button', { hasText: p.letter }).tap(); await shut(x); }
}
async function byHand(x, m, drag) {
  const n = (await look(x)).len;
  for (const p of m.placed) await put(x, p, drag);
  assert.match(await text(x, '#btn-play'), new RegExp('\\b' + m.score + ' pts'));
  await x.pg.click('#btn-play');
  await t.until(async () => (await look(x)).len > n, 5000, 'the move to count');
}
const whose = async (xs) => { const l = await Promise.all(xs.map(look)); const k = l.findIndex((s) => s.me >= 0 && s.me === s.turn); return k < 0 ? null : { x: xs[k], s: l[k] }; };

/* ---------- three phones get together ---------- */
const ana = await phone('Ana'), ben = await phone('Ben'), cat = await phone('Cat');
await ana.pg.goto(t.url); await sleep(300); await t.shot(ana, '1-home');
await ana.pg.click('#b-friends'); await press(ana, 'Start a game'); assert.match(await text(ana, '.err'), /Add your name/);
await sleep(250); await t.shot(ana, '2-friends');
await ana.pg.getByLabel('Your name').fill('Ana'); await press(ana, 'Start a game');
const code = await text(ana, '.code-big'); assert.match(code, /^\w{4}-\w{4}$/); assert(await ana.pg.getByRole('button', { name: 'Start game' }).isDisabled());
await ben.pg.goto(t.url); await ben.pg.click('#b-friends'); await ben.pg.getByLabel('Your name').fill('Ben'); await press(ben, 'Join a game');
await ben.pg.getByLabel('Game code').fill('nope'); await press(ben, 'Join game'); assert.match(await text(ben, '.err'), /8 letters/);
await ben.pg.getByLabel('Game code').fill(code.toLowerCase()); await press(ben, 'Join game');
const link = await ana.pg.evaluate(() => ui.lobby.room.url());
await cat.pg.goto(link); await cat.pg.getByText('Join Scrabble').waitFor();
for (const bad of ['', ' ', 'Player 2']) { await cat.pg.getByLabel('Your name').fill(bad); await press(cat, 'Join game'); assert.match(await text(cat, '.err'), bad.trim() ? /recognise/ : /Add your name/); }
assert.equal(await cat.pg.evaluate(() => ui.lobby.room), null);
await cat.pg.getByLabel('Your name').fill('Cat'); await press(cat, 'Join game');
const trio = [ana, ben, cat], here = (x) => x.pg.locator('.people li:not(.away)').count();
await t.until(async () => (await Promise.all(trio.map(here))).every((n) => n === 3), 30000, 'three in the lobby');
await sleep(300); await t.shot(ana, '3-lobby'); log('ok joined by code and by link; a name is needed');

await press(ben, 'Start game'); await settled(trio, 0, 'the first deal');
for (const x of trio) { await shut(x); assert.equal((await rack(x)).length, 7); assert.equal(await x.pg.locator('#strip .chip').count(), 3); assert(!(await vis(x, '#btn-hint'))); assert.equal(await text(x, '.top .t'), '79 in the bag'); }
assert.equal(new Set(await Promise.all(trio.map(rack))).size, 3);

/* ---------- moves by hand ---------- */
for (let k = 0; k < 5; k++) {
  const { x, s } = await whose(trio), m = best(s, 'medium', (m) => m.placed.length > 1);
  const other = trio.find((y) => y !== x);
  await t.until(() => x.pg.evaluate(() => window.buzzed), 5000, 'the cue'); assert.match(await text(x, '.chip.turn'), /^You/); assert.equal(await other.pg.evaluate(() => window.buzzed), 0); await x.pg.evaluate(() => { window.buzzed = 0; }); assert(await other.pg.locator('#btn-play').isDisabled() && await other.pg.locator('#btn-swap').isDisabled());
  if (k === 2) { // a word that isn't one stays on the board and doesn't use the turn
    const r = s.S.racks[s.me].filter((l) => l !== '?'); let bad = null;
    for (let i = 0; i < 225 && !bad; i++) for (const l of r) { const p = [{ index: i, letter: l, blank: false }], v = !s.S.board[i] && S.validatePlacement(s.S.board, p); if (v && v.ok && S.scorePlacement(s.S.board, p, v.horizontal).words.some((w) => !dict.has(w.word))) { bad = p[0]; break; } }
    await put(x, bad); await x.pg.click('#btn-play'); await x.pg.getByText('in the dictionary').waitFor(); assert.equal((await look(x)).len, k); await x.pg.click('#btn-recall');
  }
  if (k === 3) { for (const p of m.placed) await put(x, p); await sleep(300); await t.shot(x, '4-my-turn'); await x.pg.click('#btn-recall'); }
  await byHand(x, m, k % 2 === 1); await settled(trio, k + 1, 'move ' + (k + 1));
  for (const y of trio) { const said = (y === x ? 'You' : x.n) + ' played ' + m.word + ' for ' + m.score; await t.until(async () => (await text(y, '#status')) === said, 3000, said); assert.equal(await y.pg.locator('.board .tile.last').count(), m.placed.length); }
}
{ // the whole game so far
  const l = await history(ana), S = (await look(ana)).S; assert.equal(l.length, 5); const who = await ana.pg.evaluate(() => ui.lobby.room.g.players.map((p) => p.name === 'Ana' ? 'You' : p.name)); S.log.forEach((h, i) => assert(l[4 - i].startsWith(who[h.i] + h.main) && l[4 - i].endsWith(h.score), l[4 - i])); await t.shot(ana, '4-history'); await press(ana, 'Back to the game');
}
log('ok five words by tapping and dragging, shown to everyone');

/* ---------- trying tiles out while waiting ---------- */
{ // the player after next lays two tiles: one far away, then one right where the next word goes
  const { x, s } = await whose(trio), y = trio.find((q) => q !== x), m = best(s, 'medium');
  const free = [0, 14, 210, 224].find((i) => !s.S.board[i] && !m.placed.some((p) => p.index === i)), before = await rack(y);
  const first = y.pg.locator('#rack .tile').filter({ hasNot: y.pg.locator('.lt:empty') }).first();
  await first.tap(); await y.pg.locator(`.cell[data-i="${free}"]`).tap(); assert.equal((await rack(y)).length, 6);
  await y.pg.click('#btn-shuffle'); await sleep(250); await t.shot(y, '5-their-turn');
  await x.pg.evaluate((mv) => ui.lobby.room.play(mv), wire(m)); await settled(trio, 6, 'move 6'); await sleep(200);
  assert.equal(await y.pg.locator('.board .tile.new').count(), 1, 'my tiles stay put'); await y.pg.click('#btn-recall', { timeout: 2000 }).catch(() => {}); assert.equal(await rack(y), before);
  const n = await whose(trio), z = trio.find((q) => q !== n.x), m2 = best(n.s, 'medium');
  await z.pg.locator('#rack .tile').filter({ hasNot: z.pg.locator('.lt:empty') }).first().tap(); await z.pg.locator(`.cell[data-i="${m2.placed[0].index}"]`).tap(); assert.equal(await z.pg.locator('.board .tile.new').count(), 1);
  await n.x.pg.evaluate((mv) => ui.lobby.room.play(mv), wire(m2)); await z.pg.getByText('That square was taken').waitFor();
  assert.equal(await z.pg.locator('.board .tile.new').count(), 0); assert.equal((await rack(z)).length, 7); await settled(trio, 7, 'move 7');
}
{ // swap and pass
  let w = await whose(trio); const before = await rack(w.x);
  await w.x.pg.click('#btn-swap'); await w.x.pg.locator('#rack .tile').nth(0).tap(); await w.x.pg.locator('#rack .tile').nth(1).tap(); await w.x.pg.click('#btn-swap-go'); await settled(trio, 8, 'the swap');
  assert.equal((await rack(w.x)).length, 7); await trio.find((q) => q !== w.x).pg.getByText('swapped 2 tiles').first().waitFor(); assert(before);
  w = await whose(trio); await w.x.pg.click('#btn-pass'); await press(w.x, 'Pass'); await settled(trio, 9, 'the pass');
}
log('ok tiles tried out while waiting stay, unless the square is taken; swap and pass');

/* ---------- refresh ---------- */
{
  const r0 = await rack(ben); await ben.pg.locator('#rack .tile').first().tap(); const spot = [0, 14, 210, 224];
  const b = (await look(ben)).S.board; let blank = false;
  const at = spot.find((i) => !b[i]); await ben.pg.locator(`.cell[data-i="${at}"]`).tap(); if (await vis(ben, '.letters')) { blank = true; await press(ben, 'Cancel'); await shut(ben); }
  await ben.pg.click('#b-menu'); await Promise.all([ben.pg.waitForNavigation(), press(ben, 'Refresh app')]);
  await t.until(async () => (await look(ben)).me >= 0 && (await ben.pg.locator('#strip .chip').count()) === 3, 20000, 'Ben to be back');
  assert(!(await vis(ben, '#home'))); await shut(ben);
  if (!blank) assert.equal(await ben.pg.locator('.board .tile.new').count(), 1); await ben.pg.click('#btn-recall', { timeout: 2000 }).catch(() => {}); assert.equal(await rack(ben), r0);
  await settled(trio, 9, 'Ben to catch up');
}
log('ok refresh keeps the seat, the rack and the tiles laid out');

/* ---------- someone late, someone gone ---------- */
const dan = await t.add('Dan'); await dan.pg.goto(link); await dan.pg.getByLabel('Your name').fill('Dan'); await press(dan, 'Join game');
await dan.pg.getByText('You’ll be in the next one').waitFor({ timeout: 30000 }); assert.equal(await dan.pg.getByRole('button', { name: 'Start game' }).count(), 0); await sleep(200); await t.shot(dan, '6-late');
await t.kill(cat); const duo = [ana, ben]; let skippedAt = 0, taps = 0;
const end = Date.now() + 75000;
for (;;) {
  const w = await whose(duo), s = await look(ana); if (s.over && (await look(ben)).over) break;
  assert(Date.now() < end, 'the game never finished');
  if (w) {
    const m = best(w.s, 'hard'), mv = m ? wire(m) : w.s.S.bag.length >= 7 ? { t: 'swap', l: w.s.S.racks[w.s.me] } : { t: 'pass' };
    await w.x.pg.evaluate((mv) => ui.lobby.room.play(mv), mv);
  } else if (s.canSkip && !skippedAt) {
    await ana.pg.getByText('Cat is away').waitFor(); await ana.pg.getByText('Skip their turn').waitFor(); await t.shot(ana, '7-away'); await ana.pg.getByText('Skip their turn').click(); skippedAt = s.len; taps++;
  }
  await sleep(80);
}
assert(skippedAt && taps === 1, 'one tap, then passed over without asking');
const final = await same(duo); assert(final && final.over);
for (const x of [...duo, dan]) await t.until(async () => (await look(x)).head === final.head, 15000, 'the same ending');
const S1 = JSON.parse(final.all), top = Math.max(...S1.scores);
for (const x of duo) { await x.pg.locator('.rank').waitFor(); const l = await x.pg.$$eval('.rank strong', (e) => e.map((q) => +q.textContent)); assert.deepEqual(l, S1.scores.slice().sort((a, b) => b - a)); assert.equal(l[0], top); const n = await text(x, '.rank'); assert(n.includes('1 win') && n.includes('0 wins') && /leftover tiles/i.test(n)); }
await sleep(400); await t.shot(ana, '8-results'); log('ok one gone for good, the rest finished: ' + S1.scores.join(', ') + ' in ' + S1.log.length + ' turns');

/* ---------- a finished game survives a reload, then the next one ---------- */
await ben.pg.reload(); await ben.pg.locator('.rank').waitFor(); await press(ana, 'See the board'); await shut(ana); assert.match(await text(ana, '#btn-play'), /Results/); await ana.pg.click('#btn-play');
await ana.pg.getByText(/Next game: .*Dan/).waitFor({ timeout: 20000 }); await ana.pg.waitForFunction(() => /Ben/.test(document.getElementById('next-up').textContent), null, { timeout: 20000 });
await press(ana, 'Play again'); const next = [ana, ben, dan];
await t.until(async () => { const s = await same(next); return s && s.g === 2 && s.S.n === 3; }, 20000, 'the second game');
for (const x of next) { await x.pg.waitForFunction(() => document.querySelectorAll('#strip .chip').length === 3 && getComputedStyle(document.querySelector('.veil')).visibility === 'hidden'); assert.equal((await rack(x)).length, 7); assert.equal(await x.pg.locator('.board .tile').count(), 0); }
{ const w = await whose(next); await byHand(w.x, best(w.s, 'medium'), false); await settled(next, 1, 'a move in game two'); }
log('ok the late joiner plays the next game');

/* ---------- closing the app, leaving, and an old version ---------- */
const r1 = await rack(dan); await dan.pg.goto('about:blank'); await dan.pg.goto(t.url); await sleep(300); await t.shot(dan, '9-home-rejoin'); assert.match(await text(dan, '.carry'), /With .*(Ana|Ben).*Rejoin/s); await dan.pg.click('.carry'); await dan.pg.waitForFunction(() => document.querySelectorAll('#strip .chip').length === 3); assert.equal(await rack(dan), r1);
await dan.pg.waitForFunction(() => ui.lobby.room.connected() > 0, null, { timeout: 20000 }); await dan.pg.click('#b-menu'); assert.equal(await dan.pg.getByRole('button', { name: 'New game' }).count(), 0); await sleep(250); await t.shot(dan, '9-menu'); await press(dan, 'Invite friends'); await dan.pg.locator('.qr svg').waitFor(); await press(dan, 'Back to the game'); await shut(dan);
await dan.pg.click('#b-home'); assert.equal(await dan.pg.locator('.carry').count(), 1, 'going home keeps the seat'); await dan.pg.click('.carry'); await dan.pg.waitForFunction(() => document.querySelector('#game.on') && document.querySelectorAll('#rack .tile').length === 7); assert.equal(await rack(dan), r1); await dan.pg.waitForFunction(() => ui.lobby.room.connected() > 0, null, { timeout: 20000 });
await dan.pg.click('#b-menu'); await press(dan, 'Leave game'); await press(dan, 'Leave'); assert(await vis(dan, '#home')); assert.equal(await dan.pg.locator('.carry').count(), 0); await ana.pg.getByText('Dan left').waitFor();
await dan.pg.click('#b-solo'); await press(dan, 'You'); await press(dan, 'Start game'); await dan.pg.waitForFunction(() => document.querySelectorAll('#rack .tile').length === 7 && ui.mode === 'solo'); assert(await vis(dan, '#btn-hint')); assert.equal(await dan.pg.locator('#strip .chip').count(), 2);
const eve = await phone('Eve');
await eve.pg.goto(link); await eve.pg.getByText('Join Scrabble').waitFor(); await eve.pg.waitForFunction(() => ScrabbleRules.cfg().words); await eve.pg.evaluate(() => ScrabbleRules.use({ has: () => true }, 'last year’s words'));
await eve.pg.getByLabel('Your name').fill('Eve'); await press(eve, 'Join game'); await eve.pg.getByText('Refresh to play').waitFor({ timeout: 30000 }); await sleep(300); await t.shot(eve, '10-version'); await sleep(1500); assert(await vis(eve, '.sheet [data-refresh]')); await press(eve, 'Not now'); assert(await vis(eve, '#home')); await sleep(1500); await shut(eve);
log('ok rejoin from home, leave, solo afterwards, and a phone on another version is told to refresh');

/* ---------- four at a table, on other screens ---------- */
const four = [];
for (const [n, w, h] of [['Alexandrina', 375, 667], ['Bartholomew', 1200, 800], ['Christabelle', 320, 568], ['Maximiliano', 844, 390]]) { const x = await phone(n, { width: w, height: h }); four.push(x); }
await four[0].pg.goto(t.url); await four[0].pg.click('#b-friends'); await four[0].pg.getByLabel('Your name').fill('Alexandrina'); await press(four[0], 'Start a game'); await four[0].pg.locator('.qr').waitFor(); const l4 = await four[0].pg.evaluate(() => ui.lobby.room.url());
await Promise.all(four.slice(1).map(async (x) => { await x.pg.goto(l4); await x.pg.getByLabel('Your name').fill(x.n); await press(x, 'Join game'); }));
await t.until(async () => (await Promise.all(four.map(here))).every((n) => n === 4), 40000, 'four in the lobby'); await press(four[2], 'Start game'); await settled(four, 0, 'four dealt in');
for (let k = 0; k < 6; k++) { const { x, s } = await whose(four), m = best(s, 'medium'); await x.pg.evaluate((mv) => ui.lobby.room.play(mv), wire(m)); await settled(four, k + 1, 'move'); }
await sleep(400);
for (const [k, x] of four.entries()) { // nothing hangs off the screen
  assert.deepEqual(await x.pg.evaluate(() => ['#strip .chip', '#btn-play', '#rack', '.frame', '#b-menu', '#status', '#actions .act:not([hidden])'].flatMap((q) => [...document.querySelectorAll(q)]).map((e) => e.getBoundingClientRect()).filter((b) => b.left < -1 || b.right > innerWidth + 1 || b.top < -1 || b.bottom > innerHeight + 1 || b.width < 20).length), 0, x.n);
  await t.shot(x, '11-four-' + (k + 1));
}
log('ok four at a table on small, wide and sideways screens');
await t.done(); console.log('all passed');
