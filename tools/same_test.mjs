// Every game must do the shared things the same way: same screens, words, order and places,
// and one name for all of them.   node tools/same_test.mjs [--shots DIR]
import { createServer } from 'http';
import { readFileSync } from 'fs';
import { join } from 'path';
import assert from 'assert';
import { phones, ROOT, sleep } from './phones.mjs';
const si = process.argv.indexOf('--shots'), shots = si > 0 ? process.argv[si + 1] : null, GAMES = ['cribbage', 'poker', 'scrabble', 'yahtzee'];
// all four on one address, as they are when published, so what they share is really shared
const site = createServer((q, r) => { try { const p = new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html'); const b = readFileSync(join(ROOT, p)); r.writeHead(200, { 'content-type': { html: 'text/html', js: 'text/javascript', png: 'image/png', webmanifest: 'application/manifest+json' }[p.split('.').pop()] || 'text/plain' }); r.end(b); } catch { r.writeHead(404); r.end(); } });
await new Promise((r) => site.listen(0, r));
const t = await phones('yahtzee', {}), q = new URL(t.url).search, x = await t.add('Ana'), pg = x.pg, seen = {};
const at = (g, h = '') => `http://localhost:${site.address().port}/${g}/${q}${h}`;
const press = (name) => pg.getByRole('button', { name, exact: true }).last().click();
// what is on the screen: each thing's kind, words and place, leaving out what is meant to differ
const look = (sel) => pg.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.offsetParent !== null || e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return [e.tagName, (e.innerText || e.placeholder || '').trim().replace(/[A-Z0-9]{4}-[A-Z0-9]{4}/, 'CODE'), Math.round(r.left), Math.round(r.width), Math.round(r.height), c.fontFamily.slice(0, 20), c.fontSize, c.color, c.backgroundImage.slice(0, 60) + c.backgroundColor, c.borderRadius].join(' | '); }), sel);
const same = async (what, sel) => { await sleep(330); const now = await look(sel); if (shots) await pg.screenshot({ path: `${shots}/${what.replace(/\W+/g, '-')}-${game}.png` }); assert(now.length, what + ': nothing there'); if (!seen[what]) seen[what] = [game, now]; else assert.deepEqual(now, seen[what][1], `${what}: ${game} differs from ${seen[what][0]}`); };
let game;
try {
  for (game of GAMES) {
    await pg.goto(at(game)); if (game === GAMES[0]) await pg.evaluate(() => localStorage.clear()); else await pg.evaluate(() => localStorage.setItem('games.name', '""')); await pg.reload();
    await same('home', '#home button, #home a');
    await same('home title place', '#home .tag:empty, #home .acts');
    await press('Play solo'); await same('setup', '.sheet h2, .sheet .btn'); await press('Cancel'); await sleep(300);
    await press('Play with friends'); await same('friends', '.sheet h2, .sheet input, .sheet label, .sheet .btn');
    await press('Start a game'); assert.match(await pg.textContent('.err'), /Add your name first/); await pg.fill('#name', 'Player 1'); await press('Start a game'); await same('name wanted', '.err');
    await pg.fill('#name', 'Ana'); await press('Join a game'); await same('join', '.sheet h2, .sheet input, .sheet label, .sheet .btn');
    await pg.fill('#code', 'x'); await press('Join game'); await same('bad code', '.err'); await press('Back'); await press('Start a game');
    if (await pg.getByRole('button', { name: 'Start game', exact: true }).isVisible().catch(() => false) && !(await pg.locator('.qr').count())) await press('Start game'); // this game has choices to make first
    await pg.waitForSelector('.qr'); await same('invite', '.sheet h2, .qr, .code-big, .people, .sheet .btn'); assert.match(pg.url(), /#t=[A-Z0-9]{8}$|#t=[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    await press('Leave'); await sleep(300); const l = pg.getByRole('button', { name: 'Leave', exact: true }); if (await l.isVisible().catch(() => false)) await l.last().click(); await pg.waitForSelector('#home.on'); assert(!/#t=/.test(pg.url()));
    await press('Play solo'); await press('Start game'); await pg.waitForSelector('#game.on'); await same('top bar', '#b-home, #b-menu');
    await sleep(400); if (await pg.locator('.veil.on .sheet').count()) { await pg.locator('.sheet .btn').first().click(); await sleep(400); } // cribbage cuts for the deal
    await pg.click('#b-menu'); await sleep(300); const items = await pg.$$eval('.items button', (b) => b.map((e) => e.firstChild.textContent.trim())); seen.menu = seen.menu || {}; seen.menu[game] = items;
    assert.deepEqual(items.filter((i) => /^(How to play|Sound|Refresh app|New game)$/.test(i)), ['How to play', 'Sound', 'Refresh app', 'New game']); assert.deepEqual(items.slice(-4), ['How to play', 'Sound', 'Refresh app', 'New game'], game + ' menu');
    await same('menu frame', '.sheet h2, .sheet > .btn'); await press('Back to the game'); await sleep(250); await pg.click('#b-home'); await sleep(300); assert.equal(await pg.locator('.carry').count(), 1, game + ' offers to resume');
    console.log('ok', game, '· menu:', items.join(', '));
  }
  // one name for every game
  await pg.goto(at('poker')); await press('Play with friends'); await pg.fill('#name', 'Ana'); await press('Join a game');
  for (game of GAMES) { await pg.goto(at(game)); await press('Play with friends'); assert.equal(await pg.inputValue('#name'), 'Ana', game + ' knows the name'); }
  const theme = await Promise.all(GAMES.map(async (g) => { const h = readFileSync(join(ROOT, g, 'index.html'), 'utf8'); return ['shell', 'lobby', 'theme'].map((n) => h.includes(readFileSync(join(ROOT, 'shared', n + (n === 'theme' ? '.css' : '.js')), 'utf8').trim().slice(0, 4000))).join(); }));
  assert.deepEqual([...new Set(theme)], ['true,true,true'], 'built with the current shared files'); assert.deepEqual(t.errors, []);
  console.log('same: ok'); await t.done(); site.closeAllConnections(); site.close(); process.exit(0);
} catch (e) { console.log('FAIL', game, e.message.slice(0, 1800)); process.exit(1); }
