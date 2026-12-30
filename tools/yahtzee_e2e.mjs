// Solo games in a real browser, alone and against the computer: whole games, undo, saving, resuming, refreshing, offline.
//   node tools/yahtzee_e2e.mjs [--shots DIR]
import assert from 'assert';
import { phones, sleep } from './phones.mjs';
const si = process.argv.indexOf('--shots');
const t = await phones('yahtzee', { shots: si > 0 ? process.argv[si + 1] : null }), url = t.url + '&quick';
const a = await t.add('A'), p = a.pg;
await p.addInitScript(() => { window.buzzed = []; navigator.vibrate = (x) => window.buzzed.push(x); });
const visible = (s) => p.locator(s).first().isVisible(), stats = () => p.evaluate(() => JSON.parse(localStorage.getItem('yahtzee.stats.v1')));
const text = (s) => p.locator(s).first().innerText(), press = (name) => p.getByRole('button', { name, exact: true }).last().click(), shot = async (n) => { await sleep(350); await t.shot(a, n); };
const box = '.box.open', ready = '#b-roll:not(:disabled)';
const tap = () => p.evaluate(() => {
  const roll = document.getElementById('b-roll'), label = document.getElementById('roll-label').textContent, open = [...document.querySelectorAll('.box.open')];
  if (document.querySelector('.veil.on') || label === 'Results') return;
  if (label === 'Roll' && !roll.disabled) roll.click(); else if (open.length) open.sort((x, y) => y.textContent - x.textContent)[0].click();
});
const until = (sel, ms) => t.until(async () => { await tap(); return p.locator(sel).count(); }, ms, sel);
const sheetGone = () => t.until(async () => !await visible('.sheet'), 2000, 'the sheet to close');

// Statistics kept from before this version still count.
await p.goto(url); await p.evaluate(() => localStorage.setItem('yahtzee.stats.v1', JSON.stringify({ games: 3, best: 90, total: 240, yahtzees: 1, bonuses: 0, recent: [90, 80, 70] }))); await p.reload();
assert((await p.locator('#home .art svg').boundingBox()).height > 100, 'the picture on the home screen'); await shot('home');

// On your own: undo, resume, statistics.
await press('Play solo'); assert.equal(await p.locator('.f:not(.off) .seg').count(), 1, 'no level without opponents'); await shot('setup'); await press('3'); assert.equal(await p.locator('.f:not(.off) .seg').count(), 2); await shot('setup-computer'); await press('None'); await press('Start game');
await p.click('#b-roll'); await p.waitForSelector(box); assert.match(await text('.top .t'), /Round 1 of 13.*Best 90/s); const dice = () => p.$$eval('.die', (d) => d.map((e) => e.dataset.face).join('')), rolled = await dice();
await sheetGone(); await p.click('.spot >> nth=2'); await p.reload(); await p.waitForSelector(box); assert.equal(await dice(), rolled, 'a refresh keeps the dice'); assert.equal(await p.locator('.held').count(), 1, 'and what was held'); await shot('solo-turn');
await p.locator(box).first().click(); await p.waitForSelector('#b-undo:enabled'); assert.equal(await p.locator('.box.done').count(), 1); await shot('solo-undo');
await p.click('#b-undo'); await p.waitForSelector(box); assert.equal(await p.locator('.box.done').count(), 0); assert.equal(await dice(), rolled); assert.equal(await p.locator('.held').count(), 1); assert(!await visible('#b-undo:enabled')); await p.locator(box).first().click();
assert(!await visible('#strip'));
await p.reload(); assert(!await visible('#home'), 'a refresh goes straight back into the game'); assert.match(await text('.top .t'), /Round 2 of 13/); assert(await visible('#b-undo:enabled'));
await p.keyboard.press('Space'); await p.waitForSelector(box); assert(!await visible('#b-undo:enabled'), 'too late to undo after rolling'); await p.keyboard.press('2'); assert(await visible('[data-i="1"].held'), 'keys work too');
await p.click('#b-home'); assert.match(await text('.carry'), /On your own\s+Round 2 of 13/); await p.click('.carry'); assert.match(await text('.top .t'), /Round 2 of 13/);
await until('.veil.on', 30000); const st = await stats(), score = st.recent[0]; assert.equal(st.games, 4); assert.equal(st.total, 240 + score); assert.equal(st.best, Math.max(90, score)); const kept = JSON.stringify(st);
assert.equal(await text('.sheet h2'), score + ' points'); assert.match(await text('.sheet p'), score > 90 ? /^New best score!/ : /^Best 90\./); assert.match(await text('.sheet p'), new RegExp('average is ' + Math.round(st.total / 4))); await shot('results-alone');
assert.equal(await p.locator('.line.grand .box').innerText(), String(score));
await press('See the card'); await sheetGone(); assert.equal(await text('#roll-label'), 'Results'); await p.click('#b-roll'); assert(await visible('.sheet')); assert.equal(JSON.stringify(await stats()), kept, 'counted once'); await press('See the card'); await sheetGone();
await p.click('#b-menu'); await shot('menu'); await p.getByRole('button', { name: /^Statistics/ }).click(); assert.match(await text('.stats'), /4\s+Games/); await shot('statistics'); await press('Reset'); await shot('ask'); await press('Cancel'); assert.equal(JSON.stringify(await stats()), kept);
await p.click('#b-home'); assert.equal(await p.locator('.carry').count(), 0); await p.reload(); assert(await visible('#home')); t.log('alone: ok');

// Three hard opponents, with the network gone.
await press('Play solo'); await press('3'); await press('Hard'); await press('Start game');
assert.equal(await p.locator('.chip').count(), 4); assert(!await visible('#b-undo:enabled'));
await t.until(async () => { await tap(); return /Round 4 /.test(await text('.top .t')); }, 30000, 'round four');
assert((await p.evaluate(() => window.buzzed)).some((x) => x === 60), 'a buzz when it is my turn');
await p.waitForSelector(ready); const strip = () => p.$$eval('.chip', (e) => e.map((x) => x.textContent).join()), was = await strip(); assert(!await visible('#b-undo:enabled'));
await p.reload(); await p.waitForSelector(ready); assert(!await visible('#home')); assert.equal(await strip(), was, 'a refresh keeps the computer game'); await shot('computer-turn');
await p.click('.chip >> nth=1'); assert.match(await text('.head'), /Pip’s card/); assert(!await p.locator(box).count(), 'nothing to score on their card'); await p.click('.chip >> nth=0'); assert.match(await text('.head'), /Your card/);
await a.ctx.setOffline(true);
await until('.veil.on', 60000); assert.equal(await p.locator('.rank li').count(), 4); assert.match(await text('.rank li.win'), /1 win/); await shot('results-computer');
assert.equal(JSON.stringify(await stats()), kept, 'statistics are for games without opponents');
await press('Play again'); assert.equal(await p.locator('.chip').count(), 4); assert.equal(await p.locator('.chip').nth(3).locator('b').innerText(), 'You', 'the lead moves round');
await p.click('#b-home'); assert.match(await text('.carry'), /Against the computer/); await shot('home-saved'); await p.click('.carry'); assert.equal(await p.locator('.chip').count(), 4);
await a.ctx.setOffline(false); await p.click('#b-menu'); await press('New game'); assert.match(await text('.sheet'), /replaces/); assert.equal(await p.locator('[data-k=foes] [aria-pressed=true]').innerText(), '3', 'choices are remembered'); await press('None'); await press('Start game'); assert(!await visible('#strip')); assert.match(await text('.top .t'), /Round 1 /);
t.log('computer: ok');

// Five of a kind, then another: the bonus and where the joker may go.
await p.evaluate(() => { const S = YahtzeeRules.init({}, 1), five = [4, 4, 4, 4, 4]; S.p[0].scores.yahtzee = 50; S.dice = five; S.rolls = 3; localStorage.setItem('yahtzee.solo', JSON.stringify({ S, names: ['You'], me: 0, seed: 's', count: 5, wins: [0], games: 0 })); });
await p.reload(); await p.waitForSelector(box); assert.deepEqual(await p.$$eval(box, (b) => b.map((x) => x.dataset.box)), ['fours']); assert.match(await text('#hint'), /\+100 bonus.*Fours/); assert.equal(await text('#roll-label'), 'Pick a box');
await p.click(box); await p.waitForSelector('#b-undo:enabled'); assert.equal(await text('.line.grand .box'), '170'); assert.equal(await p.locator('.tick', { hasText: '✓' }).count(), 1); assert.match(await text('#hint'), /100-point bonus/);
await p.keyboard.press('z'); assert.equal(await text('.line.grand .box'), '50', 'undo takes the bonus back');
await t.done(); console.log('yahtzee: ok');
