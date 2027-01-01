// The 3D table in a real browser: that it comes up, shows the same cards as the game and nobody
// else's, keeps its labels on the screen and clear of each other and the buttons, survives the
// phone taking its graphics away, and can be turned off. Needs Playwright + Chromium.
//   node tools/poker_3d_test.mjs [play|switch|calm|end …] [--shots DIR]
import { createRequire } from 'module';
import { createServer } from 'http';
import { readFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import assert from 'assert';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pw; try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const si = process.argv.indexOf('--shots'), shots = si > 0 ? process.argv[si + 1] : null, only = process.argv.slice(2).filter((a, i, all) => !/^--/.test(a) && all[i - 1] !== '--shots'), t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
if (shots) mkdirSync(shots, { recursive: true });
const server = createServer((q, r) => { try { const b = readFileSync(join(ROOT, new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html'))); r.writeHead(200, { 'content-type': /\.js$/.test(q.url) ? 'text/javascript' : 'text/html' }); r.end(b); } catch { r.writeHead(404); r.end(); } });
await new Promise((ok) => server.listen(0, ok)); const url = `http://localhost:${server.address().port}/poker/`, browser = await pw.chromium.launch(), errors = [];

// Drawn small, since there's no graphics chip here. ratio also stops it deciding that this "phone" is too slow.
async function open(w, h, o = {}) {
  const c = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: o.calm ? 'reduce' : 'no-preference', serviceWorkers: 'block' }), p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message + ' ' + (e.stack || '').split('\n')[1])); p.on('console', (m) => { if (/3D table|THREE|WebGL: INVALID|shader/i.test(m.text()) && !/Context Lost/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  await p.addInitScript((o) => { if (o.deep && localStorage.getItem('poker.flat') === null) localStorage.setItem('poker.flat', 'false'); document.addEventListener('DOMContentLoaded', () => { const T = window.Table3D; window.Table3D = (c, x) => T(c, { ...x, ratio: o.ratio || 0.35 }); if (o.call) window.Brain.decide = (v) => ({ a: v.o.check ? 'check' : 'call', to: 0 }); }); }, { deep: o.deep !== false, call: o.call, ratio: o.ratio });
  await p.goto(url); return p;
}
async function start(p, n, tour = true, o = {}) {
  await p.click('#b-solo'); await p.waitForTimeout(300); await p.getByRole('button', { name: tour ? 'Tournament' : 'Cash game', exact: true }).click(); await p.click(`.seg[data-k=n] button:text-is("${n}")`);
  for (const k in o) await p.selectOption(`select[data-k=${k}]`, { label: o[k] }); await p.getByRole('button', { name: 'Start game', exact: true }).last().click();
}
const press = (p) => p.evaluate(() => { const r = document.querySelectorAll('#acts .row .btn'); if (r.length && PokerDebug.deep && PokerDebug.deep.landed) (/Fold/.test(r[0].textContent) ? r[1] : r[r.length - 1]).click(); });
/* Everything that's wrong with what's on the screen now. */
const look = (p) => p.evaluate(() => {
  const g = PokerDebug.g, d = PokerDebug.deep, out = []; if (!g || !d) return ['no 3D table']; const t = g.table, S = t.S(), h = S.hand; if (!d.landed || !h || h.phase === 'deal') return out;
  // the cards: the right ones, and no secrets
  const c = d.cards, board = t.board(), shown = t.shown(), me = t.seat(), hole = (t.X && t.X.hole) || shown[me];
  for (const k in c) { if (c[k] === null) continue; const q = k.slice(1); if (k[0] === 'b' ? c[k] !== board[q] : k[0] === 'm' ? !hole || c[k] !== hole[q] : !shown[h.r.findIndex((r) => r.m === +q.slice(0, -1))]) out.push('a card that should not be seen: ' + k + '=' + c[k]); }
  // the labels
  const box = (e) => { const r = e.getBoundingClientRect(); return { n: (e.textContent || e.id).slice(0, 24), l: r.left, t: r.top, r: r.right, b: r.bottom }; }, seen = (e) => { for (let x = e; x && x.nodeType === 1; x = x.parentNode) { const s = getComputedStyle(x); if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false; } return e.getBoundingClientRect().width > 0; };
  const names = [...document.querySelectorAll('#seats .plate')].filter(seen).map(box), tags = [...document.querySelectorAll('#seats .tag')].filter((e) => seen(e) && !e.getAnimations().length).map(box), pot = [document.querySelector('#pot')].filter(seen).map(box), press = [...document.querySelectorAll('.top button, #acts button, #bet')].filter(seen).map(box), mine = [...document.querySelectorAll('#hole .card')].map(box);
  const over = (a, b) => Math.min(Math.min(a.r, b.r) - Math.max(a.l, b.l), Math.min(a.b, b.b) - Math.max(a.t, b.t)); // by how many pixels
  const clash = (A, B, by, what) => A.forEach((a, i) => B.forEach((b, j) => { if ((A !== B || j > i) && over(a, b) > by) out.push(what + ': ' + a.n + ' / ' + b.n + ' by ' + over(a, b).toFixed(0)); }));
  [...names, ...tags, ...pot].forEach((a) => { if (a.l < -1 || a.t < -1 || a.r > innerWidth + 1 || a.b > innerHeight + 1) out.push('off the screen: ' + a.n); });
  clash(names, names, 1, 'names'); clash(names, press, 1, 'name on a button'); clash(tags, press, 1, 'bet on a button'); clash(pot, names.concat(tags), 2, 'pot'); clash(names, mine, 6, 'name on your cards'); clash(tags, tags, 5, 'bets'); clash(tags, names, 5, 'bet on a name');
  return out;
});
/* Play on for a while, and report anything wrong that's still wrong a moment later. */
async function watch(p, ms, what, act = press) {
  const end = Date.now() + ms; let last = [], hands = 0;
  while (Date.now() < end) { await act(p); await p.waitForTimeout(120); const now = await look(p), both = now.filter((x) => last.includes(x)); if (both.length) { if (shots) await p.screenshot({ path: join(shots, 'bad-' + what.replace(/\W+/g, '-') + '.png') }); throw new Error(what + ': ' + both.join('; ')); } last = now; hands = Math.max(hands, await p.evaluate(() => PokerDebug.g.table.S().hn)); }
  return hands;
}
const up = (p) => p.waitForFunction(() => PokerDebug.deep && PokerDebug.deep.landed && !document.querySelector('.arriving'), null, { timeout: 20000 });
const shot = async (p, n) => { if (shots) await p.screenshot({ path: join(shots, n + '.png') }); };

const tests = {
  async play() { // every shape of screen, with a full table, everyone staying in. SIZE=932x430x7 for just one: across, down and how many computers
    for (const group of process.env.SIZE ? [[process.env.SIZE.split('x').map(Number)]] : [[[390, 844, 5], [320, 568, 7], [1280, 800, 7]], [[390, 664, 7], [844, 390, 5], [768, 1024, 3]], [[360, 640, 6], [932, 430, 7], [393, 852, 4], [430, 932, 1]]]) await Promise.all(group.map(async ([w, h, n]) => {
      const p = await open(w, h, { call: true }); await start(p, n); await up(p); const hands = await watch(p, 9000, `${w}x${h} with ${n}`); await shot(p, `${w}x${h}-${n}`); log(`${w}x${h}, ${n + 1} players: ${hands} hands, nothing out of place`); await p.context().close();
    }));
  },
  async switch() {
    const p = await open(390, 844, { deep: false }); await start(p, 3); await p.waitForTimeout(600); assert.equal(await p.locator('#deep').count(), 0, 'no graphics chip: the flat table'); assert(await p.isVisible('.felt'));
    const flip = async () => { await p.click('#b-menu'); await p.getByText('3D table').click(); await p.waitForTimeout(200); }; await flip(); await up(p); assert(!(await p.isVisible('.felt'))); log('turned on from the menu');
    const id = () => p.evaluate(() => [PokerDebug.g.table.S().hand.id, PokerDebug.g.table.X.hole].join()); const was = await id(); await p.reload(); await up(p); assert.equal(await id(), was); assert.deepEqual(await look(p), []); log('still on after a reload, same hand');
    await p.evaluate(() => { const d = document.querySelector('#deep'); window.old = d; d.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); }); await p.waitForFunction(() => { const d = document.querySelector('#deep'); return d && d !== window.old && PokerDebug.deep && PokerDebug.deep.landed; }, null, { timeout: 20000 }); assert.deepEqual(await look(p), []); log('came back after the phone took its graphics away');
    const before = await p.evaluate(() => [...document.querySelectorAll('#acts, #b-menu, #b-home')].map((e) => JSON.stringify(e.getBoundingClientRect()))), pan = await p.evaluate(() => document.querySelector('#seats .seat').style.translate); await p.mouse.move(200, 420); await p.mouse.down(); await p.mouse.move(320, 470, { steps: 4 }); await p.waitForTimeout(500); assert.notEqual(await p.evaluate(() => document.querySelector('#seats .seat').style.translate), pan, 'dragging looks round'); assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('#acts, #b-menu, #b-home')].map((e) => JSON.stringify(e.getBoundingClientRect()))), before, 'and the buttons stay put'); await p.mouse.up();
    await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(1500); assert.deepEqual(await look(p), []); log('looked round, turned the phone');
    await flip(); assert(await p.isVisible('.felt')); assert(await p.isVisible('#hole .card')); assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('#hole')).opacity), '1'); assert.equal(await p.evaluate(() => [...document.querySelectorAll('.seat, .tag, #pot, #say')].filter((e) => e.style.translate).length), 0); await p.reload(); await p.waitForTimeout(800); assert(await p.isVisible('.felt')); log('and off again, for good');
    await p.context().close();
  },
  async calm() { // for people who've asked for less motion, and for batteries
    const p = await open(390, 844, { calm: true }); await start(p, 4); await up(p); assert.deepEqual(await look(p), []);
    await p.waitForFunction(() => document.querySelector('#acts .row'), null, { timeout: 20000 }); await p.waitForTimeout(1500); const n = () => p.evaluate(() => PokerDebug.deep.drawing.render.frame), a = await n(); await p.waitForTimeout(1500); assert((await n()) - a < 3, 'nothing is drawn while nothing changes'); log('less motion: no flight, and no drawing when nothing changes'); await p.context().close();
  },
  async end() { // all in until somebody has everything
    const p = await open(390, 844, { call: true }); await start(p, 2); await up(p); const shove = (p) => p.evaluate(() => { const q = document.querySelectorAll('#acts .row .btn'), m = document.querySelector('#bet .marks button:last-child'); if (!PokerDebug.deep || !PokerDebug.deep.landed) return; for (const b of document.querySelectorAll('#acts .btn')) if (/^(Skip|Next)/.test(b.textContent)) return b.click(); if (q.length > 1 && /Fold/.test(q[0].textContent)) { if (q[2] && m) { m.click(); document.querySelectorAll('#acts .row .btn')[2].click(); } else q[1].click(); } });
    const done = Date.now() + 70000; while (!(await p.locator('.sheet .rank, .rank').count())) { assert(Date.now() < done, 'the tournament finishes'); await watch(p, 1500, 'all in', shove); } await p.waitForTimeout(1500); await shot(p, 'results');
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('#seats .plate')).opacity), '0', 'names step aside for the results'); await p.getByRole('button', { name: /See the (board|table)/ }).click(); await p.waitForTimeout(900); assert.deepEqual(await look(p), []); await shot(p, 'after');
    const names = () => p.evaluate(() => [...document.querySelectorAll('#seats .plate')].map((e) => getComputedStyle(e).opacity).join()); assert.equal(await names(), '1,1,1', 'and come back once the results are closed');
    await p.getByRole('button', { name: 'Results' }).click(); await p.waitForTimeout(700); await p.locator('.sheet').getByRole('button', { name: 'Play again' }).click(); await p.getByRole('button', { name: 'Start game', exact: true }).last().click(); await p.waitForFunction(() => PokerDebug.g && !PokerDebug.g.table.S().members.some((m) => m.place)); await up(p); await p.waitForTimeout(900); assert.equal(await names(), '1,1,1', 'and are there in the next game'); assert.equal(await p.evaluate(() => PokerDebug.g.table.S().hn), 1); await shot(p, 'again'); log('played to the end: results, back to the table, then another game');
    await p.context().close();
  },
};
let bad = 0; for (const k of only.length ? only : Object.keys(tests)) { try { await tests[k](); assert.deepEqual(errors.splice(0), []); log('PASS ' + k); } catch (e) { bad++; log('FAIL ' + k, e.message, errors.splice(0).join(' | ')); } }
await browser.close(); server.close(); process.exit(bad ? 1 : 0);
