// Two phones playing cribbage over real WebRTC: joining, reloads, disappearing, whole games, playing again, leaving.
//   node tools/cribbage_e2e.mjs [--shots DIR]
import assert from 'assert';
import { phones, sleep } from './phones.mjs';
const si = process.argv.indexOf('--shots');
const t = await phones('cribbage', { shots: si > 0 ? process.argv[si + 1] : null });
const ana = await t.add('Ana'), ben = await t.add('Ben'), both = [ana, ben];
const text = (x, s) => x.pg.textContent(s), has = (x, s) => x.pg.isVisible(s), top = (x) => text(x, '.top .t');
const press = (x, name) => x.pg.getByRole('button', { name, exact: true }).last().click();
const says = (x, words, ms = 15000) => x.pg.locator('.veil.on .sheet', { hasText: words }).waitFor({ timeout: ms });
const sheet = (x) => x.pg.evaluate(() => document.querySelector('.veil.on .sheet')?.textContent || '');
const other = (x) => (x === ana ? ben : ana);
let code, n = 0;
const shot = async (x, name) => { await sleep(300); await t.shot(x, String(++n).padStart(2, '0') + '-' + name); };

const log = (x) => x.pg.evaluate((c) => localStorage.getItem(`room.cribbage.${c}.game`), code);
const moves = async (x) => JSON.parse(await log(x)).log.length;
const same = (what) => t.until(async () => (await log(ana)) === (await log(ben)), 15000, 'both phones to agree ' + what);
const table = (x) => sleep(80).then(() => x.pg.evaluate(() => /* a move is saved a frame before it is drawn */ ['.top .t', '#hand', '.lane.me strong', '.lane.opp strong', '#pile', '#starter', '#opp-name', '#count b'].map((s) => document.querySelector(s).textContent).join('|') + document.querySelectorAll('#opp-cards .card').length));
const cards = (x) => x.pg.locator('#hand .card').count();
const mine = (x) => x.pg.evaluate(() => document.querySelector('#say').className === 'you' && !document.querySelector('.veil.on'));
const dealt = (x) => t.until(async () => (await cards(x)) === 6 && !(await sheet(x)), 10000, x.n + '’s cards');
async function toss(x) { await sleep(900); for (const i of [1, 4]) await x.pg.click(`#hand .card:nth-child(${i})`, { position: { x: 12, y: 40 } }); await x.pg.click('#say .btn'); }
async function reload(x) { const was = await table(x); await x.pg.reload(); await x.pg.waitForSelector('#game.on'); await t.until(async () => (await table(x)) === was, 5000, x.n + '’s table after a reload'); }

// Tap whatever the table is asking for, on the real page. False when there is nothing to do.
const act = (x, stop) => x.pg.evaluate((stop) => {
  const q = (s) => document.querySelector(s);
  if (q('.veil.on')) { if (q('#next-up') || (stop && q('.sheet').textContent.includes(stop))) return false; q('.sheet .btn').click(); return true; }
  if (!q('#say.you')) return false;
  if (/Pick two/.test(q('#say').textContent)) { q('#hand .card:not(.sel)').click(); if (!q('#say .btn')) q('#hand .card:last-child').click(); }
  if (q('#say .btn')) { q('#say .btn').click(); return true; }
  const c = q('#hand .card:not(:disabled)'); if (c) c.click(); return !!c;
}, stop);
async function play(who, done, what, ms = 90000) {
  const end = Date.now() + ms;
  while (!(await done())) { assert(Date.now() < end, 'timed out: ' + what); let any = false; for (const x of who) any = (await act(x)) || any; if (!any) await sleep(25); }
}
const over = (x) => x.pg.evaluate(() => !!document.querySelector('.veil.on #next-up'));

/* ---------- a name, then join by code ---------- */
await ana.pg.goto(t.url); await shot(ana, 'home'); assert(!(await has(ana, '.carry')));
await press(ana, 'Play with friends');
for (const bad of ['', '  ', 'Player']) for (const go of ['Start a game', 'Join a game']) { await ana.pg.fill('#name', bad); await press(ana, go); assert.match(await text(ana, '.err'), /name/); assert(await has(ana, '#name'), 'went on without a name'); }
await shot(ana, 'name'); await ana.pg.fill('#name', 'Ana'); await press(ana, 'Start a game');
await ana.pg.waitForSelector('.code-big'); code = (await text(ana, '.code-big')).replace('-', '');
await ben.pg.goto(t.url); await press(ben, 'Play with friends'); await ben.pg.fill('#name', 'Ben'); await press(ben, 'Join a game');
await ben.pg.fill('#code', 'nope'); await press(ben, 'Join game'); assert.match(await sheet(ben), /8 letters/);
await ben.pg.fill('#code', code.toLowerCase()); await press(ben, 'Join game');
await ana.pg.waitForSelector('.people li:has-text("Ben")'); await ana.pg.waitForSelector('.sheet .btn:text-is("Start game"):enabled'); await shot(ana, 'invite');
await press(ana, 'Start game'); for (const x of both) await says(x, 'lowest card');
await same('at the start'); t.log('ok names needed; joined by code'); await shot(ben, 'cut-for-deal');

/* ---------- discarding together, with reloads in between ---------- */
await press(ana, 'Deal the cards'); await dealt(ana);
assert.match(await sheet(ben), /lowest card/, 'Ben keeps his own pace'); await ben.pg.reload(); await says(ben, 'lowest card');
await press(ben, 'Deal the cards'); await dealt(ben);
const dealer = /your deal/.test(await top(ana)) ? ana : ben, pone = other(dealer);
await toss(dealer); assert.equal(await cards(dealer), 4); assert.equal(await moves(dealer), 0, 'the dealer’s discard waits its turn');
await shot(dealer, 'waiting'); await reload(dealer); assert.equal(await cards(dealer), 4); assert.match(await text(dealer, '#say'), /Waiting/);
await reload(pone); assert.equal(await cards(pone), 6);
await toss(pone); await t.until(async () => (await moves(pone)) === 2, 10000, 'the held discard to follow');
for (const x of both) await t.until(async () => (await cards(x)) === 4 && (await x.pg.locator('#starter .card').count()) === 1, 5000, 'the starter');
await same('after the discards'); await shot(pone, 'my-turn'); await shot(dealer, 'their-turn'); t.log('ok both discard at once, and reloading in between keeps the choice');

/* ---------- mid-hand: reloads, going home, and disappearing for 25 seconds ---------- */
await play(both, async () => (await moves(ana)) >= 4 && (await moves(ben)) >= 4, 'two cards played');
for (const x of both) await reload(x);
const near = (x) => x.pg.evaluate(() => !document.querySelector('#opp.away'));
for (const x of both) await t.until(async () => (await near(x)) && !(await text(x, '.bar')), 20000, x.n + ' to be linked again');
await shot(ana, 'play'); let was = await table(ana);
await ana.pg.click('#b-home'); assert(await has(ana, '#home')); assert.match(await text(ana, '.carry'), /With Ben.*Rejoin/); await shot(ana, 'home-rejoin');
await ana.pg.click('.carry'); await ana.pg.waitForSelector('#game.on'); assert.equal(await table(ana), was);
await play(both, async () => mine(ben), 'Ben’s turn'); await same('before Ben goes'); was = await table(ben);
await t.kill(ben); const gone = Date.now();
await t.until(async () => /Ben is away/.test(await text(ana, '.bar')), 20000, 'Ana to be told'); assert(!(await has(ana, '.bar button')), 'nobody is skipped in cribbage'); assert(!(await near(ana))); await shot(ana, 'away');
await sleep(Math.max(0, 25000 - (Date.now() - gone)));
await t.revive(ben); await ben.pg.goto(t.url); await ben.pg.click('.carry'); await ben.pg.waitForSelector('#game.on'); assert.equal(await table(ben), was);
await act(ben); await same('once Ben is back'); await t.until(async () => (await text(ana, '.bar')) === '', 5000, 'the notice to clear');
t.log('ok reloads, going home and 25 seconds away lose nothing');

/* ---------- the show, each at their own pace ---------- */
const showing = async (x) => /The show/.test(await sheet(x));
for (let k = 0; !((await showing(ana)) && (await showing(ben))); k++) { assert(k < 600, 'no show'); for (const x of both) await act(x, 'The show'); await sleep(25); } await shot(ben, 'show');
await press(ben, 'Continue'); assert.match(await sheet(ben), /2 of 3/);
await play([ana], async () => (await cards(ana)) === 4 && /Round 2/.test(await top(ana)), 'Ana to discard in round 2');
assert.match(await sheet(ben), /2 of 3/, 'Ana pulled Ben out of the show'); assert.match(await top(ben), /Round 1/);
await ben.pg.reload(); await says(ben, 'The show'); assert.match(await sheet(ben), /2 of 3/, 'the show was lost in a reload');
await press(ben, 'Continue'); assert.match(await sheet(ben), /3 of 3/); await press(ben, 'Next round'); await dealt(ben);
await shot(ben, 'round-2'); t.log('ok each player walks through the show alone');

/* ---------- to the end, and again ---------- */
const faces = (x) => x.pg.$$eval('#opp-cards .card', (e) => e.every((c) => c.classList.contains('back') && !c.textContent));
const end = (what) => play(both, async () => { assert(await faces(ana) && await faces(ben), 'saw the other hand'); return (await over(ana)) && (await over(ben)); }, what);
const again = (x) => x.pg.evaluate(() => [...document.querySelectorAll('.sheet .btn')].find((b) => b.textContent === 'Play again').click());
const row = (x, who) => text(x, `.rank li:has-text("${who}")`);
await end('the end of the game'); await same('at the end'); const win = /You win!/.test(await sheet(ana)) ? ana : ben;
assert.equal(await text(other(win), '.sheet h2'), win.n + ' wins'); assert.match(await row(win, 'You'), /1 win121$/); assert.match(await row(win, other(win).n), /0 wins/); await shot(win, 'won'); await shot(other(win), 'lost');
await win.pg.reload(); await says(win, 'You win!'); await press(win, 'See the board'); await sleep(1500); assert.equal(await sheet(win), ''); await press(win, 'Results'); await says(win, 'You win!');
t.log('ok a whole game, the same on both phones');
await t.until(async () => /you and/.test(await text(win, '#next-up')), 15000, 'the other phone after a reload'); await again(win); for (const x of both) await says(x, 'lowest card'); // everyone goes on together
await end('the end of the second game'); await same('after the second game');
const w = +(await row(ana, 'You')).match(/(\d) win/)[1]; assert.equal(w + +(await row(ana, 'Ben')).match(/(\d) win/)[1], 2); assert.equal(+(await row(ben, 'Ana')).match(/(\d) win/)[1], w); t.log('ok playing again, counting wins');

/* ---------- both ask for another at the same moment, then a finish still being counted ---------- */
await Promise.all(both.map(again)); await sleep(400); await same('after both asked at once'); for (const x of both) await says(x, 'lowest card');
// Ben finishes first and starts the next game while Ana is still counting the last hands: she sees them out, and who won.
const round = async (x) => (await top(x)).match(/\d+/)?.[0];
const lagging = async () => (await over(ben)) && (await showing(ana));
for (let k = 0; !(await lagging()); k++) {
  assert(k < 8, 'no game ended in the show');
  if (k) { await again(ana); for (const x of both) await says(x, 'lowest card'); }
  const stop = Date.now() + 90000;
  while (!(await lagging()) && !((await over(ana)) && (await over(ben)))) {
    assert(Date.now() < stop, 'timed out: a finish');
    const wait = (await showing(ana)) && (await round(ana)) === (await round(ben)); // Ana dawdles over the show until Ben is through it
    const any = await act(ben); if (!(wait ? any : (await act(ana)) || any)) await sleep(25);
  }
}
const champ = (await text(ben, '.sheet h2')) === 'You win!' ? 'Ben wins' : 'You win!';
await t.until(async () => (await text(ben, '#next-up')).includes('Ana'), 9000, 'Ana to be near'); await again(ben); await says(ben, 'lowest card'); await sleep(1500);
await play([ana], async () => !(await showing(ana)), 'Ana to finish counting'); assert.equal(await text(ana, '.sheet h2'), champ); await again(ana); await says(ana, 'lowest card'); await same('in the next game');
t.log('ok both can ask at once, and nobody is pulled away from the last count');

/* ---------- leaving for good, and coming back by link ---------- */
await play(both, async () => (await moves(ana)) >= 3, 'the next game to get going'); await play(both, async () => !(await sheet(ana)) && !(await sheet(ben)), 'both at the table');
const link = await ana.pg.evaluate(() => location.href);
await ben.pg.click('#b-menu'); await shot(ben, 'menu'); await ana.pg.click('#b-menu'); await press(ana, 'How to play');
await press(ben, 'Leave game'); assert.match(await sheet(ben), /both of you/); await shot(ben, 'leave'); await press(ben, 'Leave'); await ben.pg.waitForSelector('#home.on'); assert(!(await has(ben, '.carry')));
await sleep(1500); assert.match(await sheet(ana), /How to play/, 'the rules stay up while she reads'); await press(ana, 'Got it');
await says(ana, 'Ben has left'); await shot(ana, 'left'); await press(ana, 'Invite friends'); await ana.pg.waitForSelector('.qr');
await ben.pg.goto('about:blank'); await ben.pg.goto(link); await ben.pg.getByText('already under way').waitFor({ timeout: 20000 }); await press(ana, 'Back to the game'); await press(ana, 'New game with Ben');
for (const x of both) await says(x, 'lowest card'); await same('in the new game');
await press(ben, 'Deal the cards'); await ben.pg.click('#b-menu'); await press(ben, 'Leave game'); await press(ben, 'Leave'); await press(ana, 'Deal the cards');
await says(ana, 'Ben has left'); await press(ana, 'Home'); assert(await has(ana, '#home')); assert(!(await has(ana, '.carry'))); t.log('ok leaving for good is plain to see; back in by link');

await t.done(); console.log('E2E PASSED');
