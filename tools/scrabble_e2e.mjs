// Scrabble against the computer, in a real browser: setting up, words by tapping, a blank, swap,
// hint, pass, refreshing, resuming, a game saved by an earlier version, offline, and the result.
//   node tools/scrabble_e2e.mjs [--shots DIR]
import assert from 'assert';
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { join } from 'path';
import { phones, sleep, ROOT } from './phones.mjs';
const S = createRequire(import.meta.url)('../scrabble/src/engine.js');
const dict = new S.Dictionary(readFileSync(join(ROOT, 'scrabble/words.txt'), 'utf8'));
const si = process.argv.indexOf('--shots'), t = await phones('scrabble', { shots: si > 0 ? process.argv[si + 1] : null });
const a = await t.add('A'), p = a.pg, shot = async (n) => { await sleep(300); await t.shot(a, n); };
await p.addInitScript(() => { window.buzzed = 0; navigator.vibrate = (x) => { window.buzzed += x === 60; }; });

const press = (name) => p.locator('.sheet').getByRole('button', { name, exact: true }).click(), shut = () => p.waitForFunction(() => getComputedStyle(document.querySelector('.veil')).visibility === 'hidden');
const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('scrabble.save'))), text = (q) => p.locator(q).innerText(), vis = (q) => p.locator(q).first().isVisible();
const turns = (n, ms = 12000) => t.until(async () => { const s = await saved(); return s && s.S.log.length >= n && s.S.t === 0; }, ms, 'turn ' + n);
const letters = () => p.$$eval('#rack .slot', (l) => l.map((e) => (e.querySelector('.tile') ? e.querySelector('.lt').textContent || '?' : '_')).join(''));
const best = (s, ok = () => true) => S.chooseMove(S.generateMoves(s.S.board, s.S.racks[0], dict).filter(ok), 'hard');
async function put(q) {
  await p.locator('#rack .tile').filter({ has: p.locator('.lt', { hasText: q.blank ? /^$/ : new RegExp('^' + q.letter + '$') }) }).first().tap(); await p.locator(`.cell[data-i="${q.index}"]`).tap();
  if (q.blank) { await p.locator('.letters button', { hasText: q.letter }).tap(); await shut(); }
}
const setRack = async (rack) => { const s = await saved(); s.S.racks[0] = rack; await p.evaluate((s) => localStorage.setItem('scrabble.save', JSON.stringify(s)), s); await p.reload(); await p.waitForFunction(() => document.querySelectorAll('#rack .tile').length); };

/* ---------- setting up ---------- */
await p.goto(t.url); await shot('1-home'); assert.equal(await p.locator('.carry').count(), 0);
await p.click('#b-solo'); assert.deepEqual(await p.$$eval('.seg [aria-pressed=true]', (e) => e.map((x) => x.textContent)), ['Medium', 'Draw for it']);
await press('Hard'); await press('You'); await shot('2-setup'); await press('Start game'); await shut();
assert.equal((await saved()).level, 'hard'); assert.equal(await text('.top .t'), '86 in the bag'); assert.match(await text('#status'), /You go first/); assert.match(await text('.chip.turn'), /^You/);
await t.until(() => p.evaluate(() => window.buzzed), 3000, 'the cue'); assert.equal((await letters()).length, 7); assert(!(await letters()).includes('_')); await shot('3-first-turn');

/* ---------- a word by tapping, and one that isn't ---------- */
let s = await saved(), m = best(s, (m) => m.placed.length > 1), nonsense = null;
for (let i = 0; i < 7 && !nonsense; i++) for (let j = 0; j < 7; j++) if (i !== j) { const w = s.S.racks[0][i] + s.S.racks[0][j]; if (!w.includes('?') && !dict.has(w)) { nonsense = w; break; } }
await put({ index: 112, letter: nonsense[0] }); await put({ index: 113, letter: nonsense[1] }); await p.click('#btn-play'); await p.getByText(nonsense + ' isn’t in the dictionary').waitFor();
assert.equal((await saved()).S.log.length, 0); assert.equal(await p.locator('.board .tile.new').count(), 2); await p.locator('.cell[data-i="113"]').tap(); assert.equal(await p.locator('.board .tile.new').count(), 1); await p.click('#btn-recall'); assert(!(await letters()).includes('_'));
for (const q of m.placed) await put(q);
assert.match(await text('#btn-play'), new RegExp('\\b' + m.score + ' pts')); await p.evaluate(() => { window.buzzed = 0; }); await p.click('#btn-play');
assert.equal(await text('#status'), `You played ${m.word} for ${m.score}`); assert.match(await text('.chip.turn'), /^Computer/); assert(await p.locator('#btn-play').isDisabled());
await turns(2); s = await saved(); assert.equal(s.S.scores[0], m.score); assert(s.S.scores[1] > 0);
assert.equal(await text('#status'), `Computer played ${s.S.log[1].main} for ${s.S.log[1].score}`); assert.equal(await p.locator('.board .tile.last').count(), s.S.last.length); await t.until(() => p.evaluate(() => window.buzzed), 5000, 'the cue'); await sleep(1500); await shot('4-reply'); t.log('ok a word by tapping, a refused one, and the computer’s answer');

/* ---------- a refresh keeps everything, tiles laid out included ---------- */
await p.click('#btn-shuffle'); await p.locator('#rack .slot').nth(2).tap(); await p.locator('#rack .slot').nth(5).tap();
const order = await letters(), corner = [0, 14, 210, 224].find((i) => !s.S.board[i]), k = [...order].findIndex((l) => l !== '?');
await p.locator('#rack .slot').nth(k).tap(); await p.locator(`.cell[data-i="${corner}"]`).tap(); const after = await letters(); assert.equal(after[k], '_');
await p.reload(); await p.waitForFunction(() => document.querySelectorAll('#rack .tile').length === 6); assert(!(await vis('#home'))); assert.equal(await letters(), after); assert.equal(await p.locator('.board .tile.new').count(), 1); assert.deepEqual((await saved()).S, s.S);
await p.click('#btn-recall'); assert.equal(await letters(), order);
await p.click('#b-menu'); await p.getByRole('button', { name: 'Move history 2 moves' }).click(); assert.equal(await p.locator('.sheet .log div').count(), 2); await shot('5-history'); await press('Back to the game'); await shut();
await p.click('#b-menu'); await shot('6-menu'); assert.equal(await p.getByRole('button', { name: 'Invite friends' }).count(), 0); await press('New game'); assert.match(await text('.sheet'), /replaces/); assert.equal(await text('.seg [aria-pressed=true] >> nth=0'), 'Hard'); await press('Cancel'); await shut();
await p.click('#b-home'); assert.match(await text('.carry'), /Against the computer\s+Hard · You \d+, Computer \d+\s+Resume/); await shot('7-home-saved'); await p.reload(); assert(await vis('#home')); await p.click('.carry'); await p.waitForFunction(() => document.querySelectorAll('#rack .tile').length === 7); assert.equal(await letters(), order); assert.deepEqual((await saved()).S, s.S); t.log('ok refresh and resume');

/* ---------- with no signal: swap, hint, pass, a blank ---------- */
await a.ctx.setOffline(true);
await p.click('#btn-swap'); assert(await p.locator('#btn-swap-go').isDisabled()); await p.click('#btn-swap-cancel'); assert(await vis('#btn-play')); await p.click('#btn-swap');
await p.locator('#rack .slot').nth(0).tap(); await p.locator('#rack .slot').nth(3).tap(); await p.locator('#rack .slot').nth(4).tap(); await p.locator('#rack .slot').nth(4).tap(); await shot('8-swap'); assert.equal(await text('#btn-swap-go'), 'Swap 2 tiles'); await p.click('#btn-swap-go');
assert.equal(await text('#status'), 'You swapped 2 tiles'); await turns(4);
await p.waitForSelector('#btn-hint:not(:disabled)'); s = await saved(); await p.click('#btn-hint'); await p.locator('.board .tile.new').first().waitFor(); const tip = (await text('#status')).match(/^Try (\w+) for (\d+)$/); assert(tip && dict.has(tip[1])); await shot('9-hint'); await p.click('#btn-play'); await turns(6);
s = await saved(); assert.equal(s.S.log[4].main, tip[1]); assert.equal(s.S.log[4].score, +tip[2]);
await p.click('#btn-pass'); await press('Cancel'); assert.equal((await saved()).S.log.length, 6); await shut(); await p.click('#btn-pass'); await press('Pass'); await turns(8); assert.equal((await saved()).S.log[6].kind, 'pass');
await a.ctx.setOffline(false); await setRack(['?', 'A', 'E', 'S', 'T', 'R', 'I']); await a.ctx.setOffline(true);
await p.click('#btn-recall', { timeout: 500 }).catch(() => {}); s = await saved(); m = best(s, (m) => m.placed.some((q) => q.blank)); const other = m.placed.find((q) => q.blank);
await p.locator('#rack .tile').filter({ has: p.locator('.lt', { hasText: /^$/ }) }).first().tap(); await p.locator(`.cell[data-i="${other.index}"]`).tap(); await p.locator('.letters button').nth(25).waitFor({ timeout: 5000 }); assert.equal(await p.locator('.letters button').count(), 26); await shot('10-blank'); await press('Cancel'); await shut(); assert.equal(await p.locator('.board .tile.new').count(), 0);
for (const q of m.placed) await put(q); await p.click('#btn-play'); await turns(10); s = await saved(); assert.equal(s.S.log[8].main, m.word); assert(s.S.board[other.index].blank); t.log('ok offline: swap, hint, pass and a blank');

/* ---------- to the end ---------- */
await a.ctx.setOffline(false); const end = Date.now() + 90000;
await p.evaluate(() => { const later = window.setTimeout; window.setTimeout = (f, ms) => later(f, ms > 100 ? 100 : ms); }); // no need to watch it think
while (!(await vis('.rank'))) {
  assert(Date.now() < end, 'the game never finished');
  s = await saved(); if (!s || s.S.t !== 0 || await p.locator('#btn-hint').isDisabled()) { await sleep(60); continue; }
  const w = best(s); if (!w) { await p.click('#btn-pass'); await press('Pass'); await sleep(100); continue; }
  await p.click('#btn-hint'); await p.locator('.board .tile.new').first().waitFor(); if (s.S.bag.length === 0 && !(await vis('.top small'))) assert.fail('tiles left are shown at the end'); await p.click('#btn-play');
}
const shown = await p.$$eval('.rank strong', (e) => e.map((x) => +x.textContent)); assert.equal(shown.length, 2); assert(shown[0] >= shown[1]); assert.match(await text('.rank'), /leftover tiles/i); assert.match(await text('.sheet h2'), /win|tie/); assert.equal(await saved(), null); await shot('11-results');
await press('See the board'); await shut(); assert.equal(await text('#btn-play'), 'Results'); await p.click('#btn-play'); await press('Play again'); await press('Computer'); await press('Start game'); await turns(1, 8000); assert.equal((await saved()).S.log[0].i, 1); t.log('ok a whole game: ' + shown.join(' to '));

/* ---------- a game from before ---------- */
s = await saved(); await p.click('#b-home');
await p.evaluate((G) => { localStorage.removeItem('scrabble.save'); const pad = (r) => r.concat(Array(7 - r.length).fill(null));
  localStorage.setItem('scrabble.save.v1', JSON.stringify({ board: G.board, racks: { me: pad(G.racks[0]), ai: pad(G.racks[1]) }, bag: G.bag, scores: { me: G.scores[0], ai: G.scores[1] }, turn: 'me', zeroStreak: 0, over: false, difficulty: 'easy', lastMove: G.last, finished: null,
    history: G.log.map((h) => ({ who: h.i ? 'ai' : 'me', kind: h.kind, main: h.main, words: h.words, score: h.score, bingo: h.bingo, n: h.n })) })); }, s.S);
await p.reload(); assert.match(await text('.carry'), /Easy/); await p.click('.carry'); await p.waitForSelector('#btn-hint:not(:disabled)'); assert.equal((await letters()).split('').sort().join(), s.S.racks[0].slice().sort().join()); await p.click('#btn-hint'); await p.locator('.board .tile.new').first().waitFor(); await p.click('#btn-play'); await turns(3); assert.equal(await p.evaluate(() => localStorage.getItem('scrabble.save.v1')), null); t.log('ok a game saved by the earlier version carries on');
await t.done(); console.log('all passed');
