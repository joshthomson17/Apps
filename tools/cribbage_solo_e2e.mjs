// Playing the computer in a real browser: a full round, reload, leave and resume, and offline to the end.
//   node tools/cribbage_solo_e2e.mjs [--shots DIR]
import { createRequire } from 'module';
import { execSync } from 'child_process';
import { createServer } from 'http';
import { readFileSync } from 'fs';
import assert from 'assert';
let pw; try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const si = process.argv.indexOf('--shots'), shots = si > 0 ? process.argv[si + 1] : null;

const TYPES = { html: 'text/html', js: 'text/javascript', png: 'image/png', webmanifest: 'application/manifest+json' };
let down = false;
const server = createServer((req, res) => {
  if (down) return req.socket.destroy();
  const path = new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html');
  try { const body = readFileSync(new URL('../cribbage' + path, import.meta.url)); res.writeHead(200, { 'content-type': TYPES[path.split('.').pop()] || 'text/plain' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;
const browser = await pw.chromium.launch();
const errors = [];
async function open(fast) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  if (fast) await ctx.addInitScript(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => st(f, (ms || 0) / 12, ...a); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return page;
}
let n = 0;
const shot = async (p, name) => { if (shots) { await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/${String(++n).padStart(2, '0')}-${name}.png` }); } };
const text = (p, sel) => p.textContent(sel), top = (p) => text(p, '.top .t');
const press = (p, name) => p.getByRole('button', { name, exact: true }).last().click();
const says = (p, words) => p.locator('.veil.on .sheet', { hasText: words }).waitFor();

// Do whatever the table is asking for. Returns false when it isn't our move.
async function act(p) {
  return p.evaluate(() => {
    const q = (s) => document.querySelector(s);
    if (q('.veil.on')) { if (q('.sheet .cup')) return false; q('.sheet .btn').click(); return true; }
    if (!q('#deck').disabled) { q('#deck').click(); return true; }
    if (!q('#say.you')) return false;
    if (/Pick two/.test(q('#say').textContent)) { q('#hand .card:not(.sel)').click(); if (!q('#say .btn')) q('#hand .card:last-child').click(); }
    if (q('#say .btn')) { q('#say .btn').click(); return true; }
    const c = q('#hand .card:not(:disabled)'); if (c) c.click(); return !!c;
  });
}
const until = async (p, cond, what, ms = 40000) => {
  const end = Date.now() + ms;
  while (!(await p.evaluate(cond))) { assert(Date.now() < end, 'timed out: ' + what); if (!(await act(p))) await p.waitForTimeout(40); }
};
const over = (p, what) => until(p, () => document.querySelector('.veil.on .sheet .cup'), what, 80000);
const table = (p) => p.evaluate(() => ['.top .t', '#hand', '.lane.me strong', '.lane.opp strong', '#pile', '#starter', '#opp-name', '#count b'].map((s) => document.querySelector(s).textContent).join('|') + document.querySelectorAll('#opp-cards .card').length);

// ---- one full round at real speed, with reloads ----
{
  const p = await open();
  await p.goto(base); await shot(p, 'home'); assert.equal(await p.locator('.carry').count(), 0);
  await press(p, 'Play solo'); await press(p, 'Hard'); await shot(p, 'setup'); await press(p, 'Start game');
  await says(p, 'lowest card'); assert.equal(await text(p, '#opp-name'), 'Computer'); await shot(p, 'cut-for-deal');
  await press(p, 'Deal the cards');
  await p.waitForFunction(() => document.querySelectorAll('#hand .card').length === 6);
  await p.waitForFunction(() => document.querySelector('#opp-sub').textContent === 'Ready'); // the computer discards on its own
  await p.waitForTimeout(900); await p.click('#hand .card:nth-child(2)'); await p.click('#hand .card:nth-child(5)'); await shot(p, 'discard');

  // a reload goes straight back to the same cards, and so does the card on the home screen
  let was = await table(p);
  await p.reload(); await p.waitForSelector('#game.on'); assert.equal(await table(p), was);
  await p.click('#b-home'); assert.match(await text(p, '.carry'), /Hard.*Resume/); await shot(p, 'home-saved');
  await p.reload(); assert(await p.isVisible('#home'), 'home stays home'); await p.click('.carry'); await p.waitForSelector('#game.on'); assert.equal(await table(p), was);

  await until(p, () => document.querySelectorAll('#pile .card').length >= 3 && document.querySelector('#say.you'), 'three cards played');
  await shot(p, 'play');
  was = await table(p);
  await p.click('#b-home'); assert(await p.isVisible('#home')); // no question asked, nothing lost
  await p.click('.carry'); assert.equal(await table(p), was);
  await p.reload(); await p.waitForSelector('#game.on'); assert.equal(await table(p), was);
  await until(p, () => !document.querySelector('#count.on'), 'end of the play'); assert(!(await p.isVisible('.sheet')), 'a moment to see the last card'); await shot(p, 'last-card');
  await says(p, 'The show, 1 of 3'); await shot(p, 'show');
  await until(p, () => /Round 2/.test(document.querySelector('.top .t').textContent), 'round 2');
  await p.waitForTimeout(800); await shot(p, 'round-2');

  await p.click('#b-menu'); await press(p, 'New game'); await says(p, 'replaces the game'); assert.equal(await p.getAttribute('.seg button:text-is("Hard")', 'aria-pressed'), 'true', 'level not remembered');
  await p.waitForFunction(() => document.querySelectorAll('#opp-cards .card').length === 4); // the computer has chosen its crib cards too
  was = await table(p); await press(p, 'Cancel'); assert.equal(await table(p), was, 'backing out keeps the saved game');
  await p.click('#b-menu'); await press(p, 'New game'); await press(p, 'Start game'); await says(p, 'lowest card'); assert.match(await top(p), /Cut for deal/);
  await p.evaluate(() => localStorage.setItem('cribSolo', '{"v":1,"level":"hard","G":{}}')); await p.reload();
  assert(await p.isVisible('#home')); assert.equal(await p.locator('.carry').count(), 0, 'a damaged save is ignored');
  await p.context().close(); console.log('ok a full round, surviving reloads and leaving');
}

// ---- a whole game with no network ----
{
  const p = await open(true);
  await p.goto(base); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForFunction(() => navigator.serviceWorker.controller);
  await p.reload(); down = true; await p.context().setOffline(true); await p.reload();
  await p.evaluate(() => { const f = CribBot.choose; window.leaks = 0; CribBot.choose = (v, ...a) => { if (v.you !== 1 || 'hands' in v || 'deck' in v || 'crib' in v || 'rnd' in v) window.leaks++; return f(v, ...a); }; });
  await press(p, 'Play solo'); await press(p, 'Easy'); await press(p, 'Start game');
  await until(p, () => /Round 3/.test(document.querySelector('.top .t').textContent), 'round 3 offline');
  assert.equal(await p.evaluate(() => window.leaks), 0, 'the computer was shown hidden cards');
  await p.reload(); await p.waitForSelector('#game.on'); assert.match(await top(p), /Round 3/);
  await over(p, 'game over'); await shot(p, 'over');
  assert.match(await text(p, '.rank .win'), /121$/); assert.match(await text(p, '.sheet h2'), /You win!|Computer wins/);
  await press(p, 'See the board'); assert(await p.isVisible('#game')); await press(p, 'Results'); await p.waitForSelector('.veil.on .rank');
  await press(p, 'Play again'); await p.waitForFunction(() => /Round 1(your|their)/.test(document.querySelector('.top .t').textContent) && !document.querySelector('.veil.on'));
  await over(p, 'second game over');
  await press(p, 'Home'); assert(await p.isVisible('#home')); assert.equal(await p.locator('.carry').count(), 0, 'a finished game is not offered again');
  await p.context().close(); console.log('ok two whole games offline, with a reload');
}
assert.deepEqual(errors, []);
await browser.close(); server.closeAllConnections(); server.close();
console.log('SOLO E2E PASSED');
