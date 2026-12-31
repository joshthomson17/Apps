// The shared screens on real phones-in-a-browser, driven by a toy game: home, setup, menu,
// names, inviting, joining by code and link, results, playing again, leaving, rejoining.
//   node tools/shell_test.mjs [--shots DIR]
import { readFileSync } from 'fs';
import { join } from 'path';
import assert from 'assert';
import { phones, iphone, ROOT, sleep } from './phones.mjs';
const si = process.argv.indexOf('--shots'), shots = si > 0 ? process.argv[si + 1] : null, rd = (f) => readFileSync(join(ROOT, f), 'utf8');
const TOY = `
var Rules = { init: function (c, n) { return { n: n, t: 0, s: Array(n).fill(0), left: n * 2 }; }, turn: function (S) { return S.left ? S.t : -1; },
  apply: function (S, i, m, rnd) { var s = S.s.slice(); s[i] += m.pass ? 0 : 1 + rnd.int(6); return { n: S.n, t: (i + 1) % S.n, s: s, left: S.left - 1 }; }, skip: function () { return { pass: 1 }; },
  winners: function (S) { var b = Math.max.apply(null, S.s); return S.s.map(function (_, i) { return i; }).filter(function (i) { return S.s[i] === b; }); } };
var solo = null, box = document.querySelector('#board'), strip = document.querySelector('#strip'), was = false;
function draw() { var r = ui.mode === 'friends' ? ui.lobby.room : null, S = r ? r.state() : solo; if (!S) return; var t = Rules.turn(S), me = r ? r.index() : 0, names = r ? r.g.players.map(function (p) { return p.id === r.me.id ? 'You' : p.name; }) : ['You', 'Robot'];
  ui.strip(strip, names.map(function (n, i) { return { name: n, score: S.s[i], turn: i === t }; })); ui.top('Round ' + (3 - Math.ceil(S.left / S.n)) + ' of 2', S.left + ' rolls left');
  box.textContent = ''; var b = ui.button('Roll', '', function () { if (r) r.play({ roll: 1 }); else { solo = Rules.apply(solo, 0, {}, Room.rng('a' + Math.random())); solo = Rules.apply(solo, 1, {}, Room.rng('b' + Math.random())); ui.set('save', solo); draw(); } }); b.id = 'roll'; b.disabled = t !== me; box.append(b);
  if (t === me && !was && r) ui.cue(); was = t === me;
  if (t < 0 && ui.showing !== 'results') { var win = Rules.winners(S), wins = r ? r.tally() : {}; if (!r) ui.set('save', null); ui.results({ title: names[win[0]] === 'You' ? 'You win!' : names[win[0]] + ' wins', rows: names.map(function (n, i) { return { name: n, score: S.s[i], win: win.indexOf(i) >= 0, me: i === me, note: r ? (wins[r.g.players[i].id] || 0) + ' wins' : '', }; }).sort(function (a, b) { return b.score - a.score; }), see: {} }); } }
var ui = Shell({ game: 'toy', title: 'Toybox', tag: 'A game for testing the others.', rules: '<p>Roll. The most wins.</p>',
  solo: { fields: [{ k: 'level', label: 'Level', opts: [['e', 'Easy'], ['m', 'Medium'], ['h', 'Hard']], def: 'm' }, { k: 'a', label: 'Chips', type: 'select', half: true, opts: [[1, '1,000'], [2, '2,000']] }, { k: 'b', label: 'Blinds', type: 'select', half: true, opts: [[1, '5 / 10']], when: function (v) { return v.level !== 'e'; } }],
    start: function (v) { window.got = v; solo = Rules.init({}, 2); ui.set('save', solo); ui.play('solo'); draw(); }, saved: function () { var s = ui.get('save'); return s && { title: 'Against the computer', note: s.left + ' rolls left' }; }, resume: function () { solo = ui.get('save'); ui.play('solo'); draw(); } },
  friends: { max: 3, rules: Rules, onPlay: function () { was = false; draw(); }, onChange: draw }, leave: function () { solo = null; } });
window.ui = ui; ui.boot();`;
const JS = ['vendor/qrcode.js', 'vendor/jsQR.js', 'vendor/noble.min.js', 'shared/bytes.js', 'shared/mesh.js', 'shared/net.js', 'shared/room.js', 'shared/shell.js', 'shared/lobby.js'].map(rd).concat(TOY);
const part = { NAME: 'Toybox', ABOUT: '', CSS: rd('shared/theme.css'), BODY: '<template id="art">' + rd('yahtzee/src/art.svg') + '</template><section class="screen" id="game"><div id="strip"></div><div id="board" style="margin:auto;width:200px"></div></section>', SCRIPTS: JS.map((s) => '<script>' + s + '</script>').join('\n') };
const html = rd('shared/page.html').replace(/@([A-Z]+)@/g, (_, k) => part[k]);

const t = await phones('toy', { html, shots }), log = t.log, vis = (x, q) => x.pg.isVisible(q), text = (x, q) => x.pg.textContent(q);
const shut = (x) => t.until(async () => !(await vis(x, '.sheet')), 1500, 'the sheet to close');
const b = (x, name) => x.pg.getByRole('button', { name, exact: true }).last().click();
try {
  const a = await t.add('Ana'), z = await t.add('Ben'), c = await t.add('Cat'), d = await t.add('Dan');
  await a.pg.goto(t.url); await sleep(200); await t.shot(a, '1-home');
  // solo: setup is remembered, saved games come back after a refresh and from the home screen
  await b(a, 'Play solo'); await sleep(300); await t.shot(a, '2-setup'); await b(a, 'Easy'); assert.equal(await a.pg.locator('.sheet select:enabled').count(), 1); assert.equal(await a.pg.locator('.sheet .f.off select').count(), 1, 'kept in place, greyed out'); await a.pg.selectOption('select[data-k=a]', '1'); await b(a, 'Start game');
  assert.deepEqual(await a.pg.evaluate(() => window.got), { level: 'e', a: 2 }); await a.pg.click('#roll'); await a.pg.reload(); assert(await vis(a, '#game')); await a.pg.click('#b-home'); await sleep(250); await t.shot(a, '3-home-saved');
  assert.match(await text(a, '.carry'), /2 rolls left/); await a.pg.reload(); assert(await vis(a, '#home')); await a.pg.click('.carry'); await a.pg.click('#b-menu'); await sleep(300); await t.shot(a, '4-menu'); await b(a, 'New game'); assert.match(await text(a, '.sheet'), /replaces/); assert.equal(await a.pg.getAttribute('.seg button', 'aria-pressed'), 'true');
  await b(a, 'Cancel'); await a.pg.click('#roll'); await a.pg.waitForSelector('.rank'); await b(a, 'Home'); assert.equal(await a.pg.locator('.carry').count(), 0); log('solo ok');
  // names
  await b(a, 'Play with friends'); await b(a, 'Start a game'); assert.match(await text(a, '.err'), /name/); await a.pg.fill('#name', 'Player 1'); await b(a, 'Start a game'); assert.match(await text(a, '.err'), /recognise/); await sleep(200); await t.shot(a, '5-friends'); await a.pg.fill('#name', 'Ana'); await b(a, 'Start a game');
  await a.pg.waitForSelector('.qr'); const code = (await text(a, '.code-big')).trim(), link = await a.pg.evaluate(() => location.href);
  await z.pg.goto(t.url); await b(z, 'Play with friends'); await z.pg.fill('#name', 'Ben'); await b(z, 'Join a game'); await sleep(400); await t.shot(z, '6-join'); await z.pg.fill('#code', 'nope'); await b(z, 'Join game'); assert.match(await text(z, '.sheet'), /Codes are/); await z.pg.fill('#code', code.toLowerCase()); await b(z, 'Join game');
  await c.pg.goto(link); await sleep(250); await t.shot(c, '7-link'); await b(c, 'Join game'); assert.match(await text(c, '.err'), /name/); await c.pg.fill('#name', 'Cat'); await b(c, 'Join game');
  for (const x of [a, z, c]) await t.until(async () => await x.pg.locator('.people li:not(.away)').count() === 3, 25000, 'three in the room'); await t.shot(a, '8-room'); await t.shot(z, '9-joined'); log('joined by code and by link');
  await b(z, 'Start game'); for (const x of [a, z, c]) await x.pg.waitForSelector('#game.on'); await shut(a); await sleep(150); await t.shot(a, '10-turn');
  const roll = async (xs, done) => { const end = Date.now() + 30000; while (!(await done())) { if (Date.now() > end) throw new Error('stuck'); for (const x of xs) if (x.up && await x.pg.evaluate(() => { const r = document.querySelector('#roll'); if (!r || r.disabled || document.querySelector('.veil.on')) return false; r.click(); return true; })) break; await sleep(60); } };
  const left = (x) => x.pg.evaluate(() => { const r = ui.lobby.room; return r && r.g ? r.state().left : -1; });
  await roll([a, z, c], async () => await left(a) <= 4); await z.pg.reload(); await t.until(async () => await vis(z, '#game') && await left(z) === await left(a), 15000, 'back after a refresh'); await shut(z);
  await d.pg.goto(link); await d.pg.fill('#name', 'Dan'); await b(d, 'Join game'); await d.pg.getByText('already under way').waitFor({ timeout: 20000 }); await sleep(200); await t.shot(d, '11-late');
  await roll([a, z, c], async () => await a.pg.isVisible('.rank')); for (const x of [z, c]) await x.pg.waitForSelector('.rank'); await t.until(async () => /Dan/.test(await text(a, '#next-up')), 9000, 'next line-up'); await sleep(300); await t.shot(a, '12-results'); log('results, next up: ' + await text(a, '#next-up'));
  await b(a, 'Play again'); await d.pg.waitForSelector('#game.on', { timeout: 15000 }); assert.equal(await d.pg.evaluate(() => ui.lobby.room.g.players.length), 3); await shut(a); const ps = await a.pg.evaluate(() => ui.lobby.room.g.players.map((p) => p.name)); log('second game: ' + ps); assert(ps.includes('Dan') && ps.includes('Ana'));
  await (ps.includes('Ben') ? c : z).pg.getByText('already under way').waitFor({ timeout: 15000 });
  // stepping out keeps the seat; leaving gives it up
  await a.pg.click('#b-home'); assert.equal(await a.pg.evaluate(() => location.hash), ''); await t.shot(a, '13-rejoin'); assert.match(await text(a, '.carry'), /Dan/); await a.pg.click('.carry'); await a.pg.waitForSelector('#game.on', { timeout: 15000 });
  await t.until(() => a.pg.evaluate(() => ui.lobby.room.connected() > 0), 20000, 'reconnected'); await a.pg.click('#b-menu'); await b(a, 'Invite friends'); await a.pg.waitForSelector('.qr'); await b(a, 'Back to the game'); await a.pg.click('#b-menu'); await b(a, 'Leave game'); await sleep(250); await t.shot(a, '14-leave'); await b(a, 'Leave'); assert(await vis(a, '#home')); assert.equal(await a.pg.locator('.carry').count(), 0);
  await roll(ps.includes('Ben') ? [z, d] : [c, d], async () => await d.pg.getByText('Ana has left').isVisible() || await d.pg.isVisible('.rank')); await sleep(200); await t.shot(d, '15-left'); if (await vis(d, '.bar .btn')) await d.pg.click('.bar .btn');
  await d.pg.evaluate(() => { ui.muted() || ui.menu(); }); await d.pg.getByRole('button', { name: /^Sound/ }).click(); assert.equal(await d.pg.evaluate(() => ui.muted()), true);
  // vibration: taps and turns on Android; on iPhone a switch over every button, wherever it came from
  const feel = async (setup) => { const x = await t.add('Eve'); await x.ctx.addInitScript(setup); await x.pg.goto(t.url); await b(x, 'Play solo'); await b(x, 'Start game'); return x; };
  const droid = await feel(() => { matchMedia = ((m) => (q) => /coarse/.test(q) ? { matches: true } : m(q))(matchMedia); window.buzz = []; navigator.vibrate = (p) => window.buzz.push(p); }); assert.deepEqual(await droid.pg.evaluate(() => { window.buzz = []; document.querySelector('#roll').click(); return [window.buzz, document.querySelectorAll('.press').length]; }), [[8], 0]);
  await droid.pg.evaluate(() => { window.buzz = []; ui.cue(); }); assert.deepEqual(await droid.pg.evaluate(() => window.buzz), [60]); await droid.pg.click('#b-menu'); await droid.pg.getByRole('button', { name: /^Vibration/ }).click(); assert.match(await text(droid, '.items'), /VibrationOff/); await b(droid, 'Back to the game'); assert.deepEqual(await droid.pg.evaluate(() => { window.buzz = []; ui.cue(); document.querySelector('#roll').click(); return window.buzz; }), []);
  const iph = await feel(iphone);
  const bare = () => iph.pg.evaluate(() => [...document.querySelectorAll('button:not(.chip)')].filter((q) => q.querySelectorAll('.press').length !== 1).map((q) => q.outerHTML.slice(0, 80))); assert.deepEqual(await bare(), []);
  await shut(iph); await sleep(300); const under = await iph.pg.evaluate(() => { const r = document.querySelector('#roll').getBoundingClientRect(); return document.elementFromPoint(r.left + 9, r.top + 20).className; }); assert.equal(under, 'press', 'the finger lands on the switch');
  const n0 = await iph.pg.evaluate(() => ui.get('save').left); await iph.pg.click('#roll'); assert.equal(await iph.pg.evaluate(() => ui.get('save').left), n0 - 2, 'one tap, one go'); assert.equal(await iph.pg.evaluate(() => { const s = ui.get('save').left; const k = document.querySelector('#roll .press'); k.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); k.click(); k.click(); const v = ui.get('save'); return s - (v ? v.left : 0); }), 2, 'a second report of the same tap is ignored'); await iph.pg.evaluate(() => { document.querySelector('#roll').textContent = 'Roll!'; }); assert.deepEqual(await bare(), [], 'back after its words change');
  await b(iph, 'Home'); await b(iph, 'Play solo'); await b(iph, 'Start game'); await shut(iph);
  await iph.pg.click('#b-menu'); assert.deepEqual(await bare(), []); await iph.pg.getByRole('button', { name: /^Vibration/ }).click(); assert.equal(await iph.pg.isVisible('.items .press'), false); assert.equal(await iph.pg.evaluate(() => [...document.querySelectorAll('.items small')].some((q) => q.textContent === 'Off')), true); log('vibration ok');
  // an installed iPhone app is told its page is 59 points shorter than the screen: the game and its sheets still reach the end
  const pwa = await t.add('Flo', { width: 393, height: 793 }); await pwa.ctx.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { value: true }); Object.defineProperty(screen, 'width', { value: 393 }); Object.defineProperty(screen, 'height', { value: 852 }); });
  await pwa.pg.goto(t.url); await b(pwa, 'Play solo'); await sleep(300); assert.deepEqual(await pwa.pg.evaluate(() => ['#home', '.veil', '.sheet'].map((q) => document.querySelector(q).getBoundingClientRect().bottom)), [852, 852, 852]);
  await pwa.pg.setViewportSize({ width: 393, height: 852 }); await sleep(600); assert.equal(await pwa.pg.evaluate(() => document.body.getBoundingClientRect().bottom), 852, 'and no further once iOS gets it right'); log('fills the screen');
  await t.done(); console.log('shell: ok');
} catch (e) { console.log('FAIL', e.stack.slice(0, 900), t.errors); process.exit(1); }
