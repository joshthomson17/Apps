// Friends game on real browsers and WebRTC: join by code and by link, a full game by clicking the
// buttons, a reload, someone vanishing, a latecomer, the next game, leaving.
//   node tools/yahtzee_friends_e2e.mjs [--shots DIR]
import assert from 'assert';
import { phones, sleep } from './phones.mjs';
const si = process.argv.indexOf('--shots');
const t = await phones('yahtzee', { shots: si > 0 ? process.argv[si + 1] : null }), url = t.url + '&quick';

const text = (x, sel) => x.pg.locator(sel).first().innerText();
const click = (x, name) => x.pg.getByRole('button', { name, exact: true }).last().click();
const strip = (x) => x.pg.$$eval('.chip', (e) => e.map((b) => b.querySelector('span').textContent).join(' '));
const log = (x) => x.pg.evaluate(() => { const c = Object.keys(JSON.parse(localStorage.getItem('room.yahtzee') || '{}'))[0], g = c && JSON.parse(localStorage.getItem('room.yahtzee.' + c + '.game')); return g ? g.start[2] + ' ' + g.log.map((e) => e[2]).join(' ') : ''; });
const moves = async (x) => (await log(x)).split(' ').length - 1;
const myTurn = (x) => x.pg.evaluate(() => document.body.dataset.mode === 'friends' && (!document.getElementById('b-roll').disabled && !/Results/.test(document.getElementById('roll-label').textContent) || !!document.querySelector('.box.open')));
/* One tap for whoever is up: roll, hold something, or take a box. */
const tap = (x) => x.pg.evaluate(() => {
  const q = (s) => [...document.querySelectorAll(s)], roll = document.getElementById('b-roll'), label = document.getElementById('roll-label').textContent, open = q('.box.open');
  if (document.body.dataset.mode !== 'friends' || document.querySelector('.veil.on') || label === 'Results') return;
  if (label === 'Roll' && !roll.disabled) return roll.click();
  if (!open.length) return;
  if (!roll.disabled && Math.random() < 0.6) { q('.spot').slice(0, 4).forEach((d) => { if (Math.random() < 0.4) d.click(); }); if (!roll.disabled) return roll.click(); }
  open.sort((a, b) => b.textContent - a.textContent)[Math.random() < 0.7 ? 0 : open.length - 1].click();
});
const over = (x) => x.pg.locator('.veil.on .rank').count(), board = (x) => x.pg.evaluate(() => document.querySelectorAll('#game.on .chip').length === 3 && !document.querySelector('.veil.on'));
async function playUntil(done, ms, what, wait) { await t.until(async () => { for (const x of t.live()) if (x !== wait || !(await done())) await tap(x); return done(); }, ms, what); }
const same = async (who, what) => t.until(async () => { const a = await Promise.all(who.map(log)), b = await Promise.all(who.map(strip)); return a[0] && a.every((v) => v === a[0]) && b.every((v) => v === b[0]); }, 8000, what);

const ana = await t.add('Ana'), ben = await t.add('Ben'), cy = await t.add('Cy');
await ana.pg.goto(url);
await click(ana, 'Play with friends'); await click(ana, 'Start a game'); assert.match(await text(ana, '.err'), /Add your name/); await ana.pg.getByLabel('Your name').fill('Player 1'); await click(ana, 'Start a game');
assert.match(await text(ana, '.err'), /recognise/); await ana.pg.getByLabel('Your name').fill('Ana'); await sleep(300); await t.shot(ana, 'friends');
await click(ana, 'Start a game');
const code = await text(ana, '.code-big'); assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
assert(await ana.pg.getByRole('button', { name: 'Start game' }).isDisabled(), 'needs two players');

await ben.pg.goto(url); await click(ben, 'Play with friends'); await ben.pg.getByLabel('Your name').fill('Ben'); await click(ben, 'Join a game');
await ben.pg.getByLabel('Game code').fill(code.toLowerCase()); await click(ben, 'Join game');
await cy.pg.goto(url + '#t=' + code.replace('-', '')); await click(cy, 'Join game');
assert.match(await text(cy, '.err'), /Add your name/, 'a link still asks for a name');
await cy.pg.getByLabel('Your name').fill('Cy'); await click(cy, 'Join game');
await t.until(async () => { for (const x of [ana, ben, cy]) if (await x.pg.locator('.people li:not(.away)').count() !== 3) return false; return true; }, 30000, 'three in the lobby');
await t.shot(ana, 'lobby'); t.log('lobby: three phones by code and link');
await click(cy, 'Start game');
await t.until(async () => (await Promise.all([ana, ben, cy].map((x) => x.pg.locator('.chip').count()))).every((n) => n === 3), 8000, 'everyone at the board');

// First round with real taps, at everyone's own pace.
const seats = [ana, ben, cy];
for (let k = 0; k < 3; k++) {
  let up; await t.until(async () => { for (const x of seats) if (await myTurn(x)) { up = x; return true; } }, 8000, 'someone to be up');
  const rest = seats.filter((x) => x !== up);
  for (const x of rest) { assert(await x.pg.locator('#b-roll').isDisabled()); assert.equal(await x.pg.locator('.box.open').count(), 0, 'only the player whose turn it is can score'); }
  await up.pg.click('#b-roll'); await up.pg.waitForSelector('.box.open'); await up.pg.click('.spot[data-i="1"]'); await up.pg.click('.spot[data-i="3"]');
  const kept = await up.pg.$$eval('.die', (d) => d[1].dataset.face + d[3].dataset.face);
  await up.pg.click('#b-roll'); await up.pg.waitForFunction(() => /Roll 2/i.test(document.getElementById('card').textContent) && document.querySelector('.box.open'));
  const faces = (x) => x.pg.$$eval('.die', (d) => d.map((e) => e.dataset.face).join('')), held = (x) => x.pg.$$eval('.spot', (d) => d.map((e) => +e.classList.contains('held')).join(''));
  const f = await faces(up); assert.equal(f[1] + f[3], kept, 'held dice stay');
  await t.until(async () => { for (const x of rest) if (await faces(x) !== f || await held(x) !== '01010') return false; return true; }, 4000, 'the others to see the same dice and holds');
  if (k === 0) { await sleep(1700); await t.shot(up, 'my-turn'); await t.shot(rest[0], 'their-turn'); }
  await up.pg.locator('.box.open').first().click();
}
await same(seats, 'three phones to agree'); t.log('first round played with real taps, everyone saw every roll');
await ana.pg.locator('.chip').nth(1).click(); assert.match(await text(ana, '.head'), new RegExp('(Your|’s) card')); await sleep(200); await t.shot(ana, 'their-card');

// Ben reloads in the middle of his turn.
await playUntil(async () => await moves(ana) > 20 && await myTurn(ben), 30000, 'Ben to be up', ben);
if (await text(ben, '#roll-label') === 'Roll') await ben.pg.click('#b-roll');
await ben.pg.waitForSelector('.box.open');
const dice = await ben.pg.$$eval('.die', (d) => d.map((e) => e.dataset.face).join('')), before = await strip(ben);
await ben.pg.reload(); await ben.pg.waitForSelector('.box.open');
assert.equal(await ben.pg.$$eval('.die', (d) => d.map((e) => e.dataset.face).join('')), dice, 'same dice after a reload'); assert.equal(await strip(ben), before);
await ben.pg.locator('.box.open').first().click(); await same(seats, 'agreement after the reload'); t.log('reload mid-turn: same seat, same dice');

// Dee turns up late, Cy goes for good.
const dee = await t.add('Dee'); await dee.pg.goto(url + '#t=' + code.replace('-', '')); await dee.pg.getByLabel('Your name').fill('Dee'); await click(dee, 'Join game');
await dee.pg.getByText('A game is already under way').waitFor({ timeout: 20000 }); assert(!await dee.pg.getByRole('button', { name: 'Back to the game' }).isVisible()); await t.shot(dee, 'late'); t.log('latecomer waits');
await playUntil(async () => await moves(ana) > 72, 40000, 'more play'); await same([ana, ben, cy], 'agreement'); await t.kill(cy);
await playUntil(async () => await ana.pg.getByRole('button', { name: 'Skip their turn' }).count(), 45000, 'the offer to skip');
await t.shot(ana, 'away'); await click(ana, 'Skip their turn'); t.log('Cy is gone and skipped');
await playUntil(async () => await over(ana) && await over(ben), 80000, 'the end of the game');
await same([ana, ben], 'the same finished game');
const table = (x, n) => x.pg.$$eval('.rank li', (l, n) => l.map((e) => (e.querySelector('span').firstChild.textContent + ' ' + e.querySelector('strong').textContent).replace(/^You /, n + ' ')).join(', '), n);
const end = await table(ana, 'Ana'); assert.equal(end, await table(ben, 'Ben')); assert.equal(end.split(', ').length, 3);
await sleep(400); await t.shot(ana, 'results'); t.log('finished without Cy:', end);
assert.equal(await ana.pg.evaluate(() => localStorage.getItem('yahtzee.stats.v1')), null, 'statistics are for games without opponents'); assert.match(await text(ana, '#next-up'), /Dee/);

// Next game, with Dee in it.
await click(ben, 'Play again');
await t.until(async () => (await Promise.all([ana, ben, dee].map((x) => x.pg.locator('.chip').count()))).every((n) => n === 3) && !(await over(ana)), 10000, 'the next game with Dee');
await playUntil(async () => await moves(dee) > 12, 20000, 'the second game to get going'); await same([ana, ben, dee], 'agreement in game two');
await ana.pg.click('#b-menu'); await sleep(300); await t.shot(ana, 'friends-menu');
await Promise.all([ana.pg.waitForNavigation(), ana.pg.locator('.sheet [data-refresh]').click()]);
await t.until(async () => board(ana), 8000, 'Ana to be straight back after a refresh');
await t.kill(ana); await t.revive(ana); await ana.pg.goto(url); await t.shot(ana, 'home-rejoin'); await ana.pg.click('.carry'); // opened again from the home screen
await t.until(async () => board(ana), 8000, 'Ana to rejoin'); await same([ana, ben, dee], 'agreement after rejoining');
await dee.pg.click('#b-menu'); await click(dee, 'Leave game'); await click(dee, 'Leave'); await dee.pg.waitForSelector('#home.on');
await playUntil(async () => await ben.pg.getByText('Dee has left').count(), 15000, 'Dee to be shown as gone');
await click(ben, 'Skip their turn'); const m = await moves(ben);
await playUntil(async () => await moves(ben) > m + 14, 40000, 'play to go on without Dee'); await same([ana, ben], 'agreement at the end'); t.log('refresh, leave and carry on');
await t.done(); console.log('yahtzee friends: ok');
