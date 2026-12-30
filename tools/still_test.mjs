// Nothing on the table may be pushed about by something else changing. Plays each game and asks
// the browser which elements moved (movement by animation doesn't count; being shoved does).
//   node tools/still_test.mjs [game ...]        SIZE=320x568 for another screen
import { phones, sleep } from './phones.mjs';
const only = process.argv.slice(2), S = {};
const b = (x, name) => x.pg.getByRole('button', { name, exact: true }).last().click();
// what moved, by name: ignores sheets coming and going, and whatever is listed as meant to move
const watch = (x) => x.pg.evaluate(() => {
  const name = (n) => { if (!n) return ''; if (n.nodeType === 3) n = n.parentNode; if (!n || !n.closest) return ''; const o = []; for (let e = n; e && e !== document.body && o.length < 4; e = e.parentElement) { o.unshift(e.id ? '#' + e.id : e.tagName.toLowerCase() + (e.classList[0] ? '.' + e.classList[0] : '')); if (e.id) break; } return o.join(' > '); };
  window.MOVED = {}; window.QUIET = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (e.startTime < window.QUIET) continue; for (const s of e.sources) { const k = name(s.node), d = [s.currentRect.x - s.previousRect.x, s.currentRect.y - s.previousRect.y].map(Math.round); if (!k || (Math.abs(d[0]) < 2 && Math.abs(d[1]) < 2)) continue; const m = window.MOVED[k] = window.MOVED[k] || { n: 0, by: '' }; m.n++; m.by = d.join(',') + ' at ' + Math.round(e.startTime / 1000) + 's: ' + (document.querySelector('.top .t') || {}).textContent; } } }).observe({ type: 'layout-shift', buffered: false });
  // and the controls themselves, wherever they are in the page, frame by frame
  const at = (e) => { let l = 0, t = 0; for (let q = e; q; q = q.offsetParent) { l += q.offsetLeft; t += q.offsetTop; } return [l, t, e.offsetWidth, e.offsetHeight].join(); };
  window.SPOTS = {}; (function f() {
    const all = (window.CONTROLS || []).map((q) => [q, document.querySelector(q)]), round = (document.querySelector('.top .t') || {}).textContent;
    document.querySelectorAll('#game button').forEach((e) => { const l = e.getAttribute('aria-label'); all.push([e.id ? '#' + e.id : e.closest('#hand') ? 'card ' + l + ' ' + round + document.querySelectorAll('#hand > *').length : l || e.textContent.replace(/[\d,]+/g, '#'), e]); });
    const p1 = document.querySelector('#pile .card'); if (p1) all.push(['first card of the pile ' + round, { offsetWidth: 1, offsetHeight: 1, offsetLeft: p1.offsetLeft, offsetTop: 0 }]);
    const dock = document.querySelector('#acts'); if (dock) for (const n of [1, 2]) { const e = dock.querySelector('.row > button:nth-child(' + n + '), .plan > button:nth-child(' + n + ')'); if (e) all.push(['choice ' + n + ' (left edge)', { offsetWidth: 1, offsetHeight: 1, offsetLeft: e.offsetLeft, offsetTop: e.offsetTop, offsetParent: e.offsetParent }]); }
    for (const [q, e] of all) { if (!e || !e.offsetWidth) continue; if (/^(Check|Call|All in|Bet|Raise|#b-main|#hint)/.test(q) || e.closest && e.closest('#bet')) continue; /* the slider's marks follow the pot */ const k = at(e), m = window.SPOTS[q] = window.SPOTS[q] || {}; if (!m[k]) m[k] = (document.querySelector('#acts, #say, #status, #hint') || {}).textContent || '-'; } requestAnimationFrame(f); })();
});
const play = async (x, secs, step) => { const end = Date.now() + secs * 1000; while (Date.now() < end) { if (await step() === false) break; await sleep(90); } };
S.poker = async (x) => {
  await b(x, 'Play solo'); await x.pg.click('.seg[data-k=n] button:text-is("5")'); await b(x, 'Start game'); await sleep(1500); await x.pg.evaluate(() => { window.CONTROLS = ['.felt', '#board', '#pot', '#hole', '#acts', '#bet', '.seat:nth-child(1) .av', '.seat:nth-child(2) .av', '.seat:nth-child(4) .av', '#hint']; }); await watch(x); let n = 0;
  await play(x, 45, () => x.pg.evaluate((n) => { if (document.querySelector('.veil.on')) return document.querySelector('.rank') ? false : void document.querySelector('.sheet .btn').click(); const p = document.querySelectorAll('.plan button'), r = [...document.querySelectorAll('#acts .row .btn')], one = document.querySelector('#acts > .btn'); if (p.length && n % 9 === 0) p[1].click(); else if (r.length) { const w = r[n % 5 === 0 && r[2] && !r[2].disabled ? 2 : 1]; w.click(); } else if (one) one.click(); }, n++));
};
S.yahtzee = async (x) => {
  await b(x, 'Play solo'); await x.pg.click('.seg[data-k=n] button:text-is("2")').catch(() => x.pg.locator('.seg').first().getByRole('button', { name: '2' }).click()); await b(x, 'Start game'); await sleep(1200); await x.pg.evaluate(() => { window.CONTROLS = ['#card', '#dice', '#b-roll', '#hint', '#strip', '#b-undo']; }); await watch(x); let n = 0;
  await play(x, 40, () => x.pg.evaluate((n) => { if (document.querySelector('.veil.on')) return document.querySelector('.rank') ? false : undefined; const o = [...document.querySelectorAll('.box.open.good, .box.open')], r = document.querySelector('#b-roll'); if (n % 3 === 0 && document.querySelector('.spot')) document.querySelectorAll('.spot')[n % 5].click(); else if (n % 7 === 6 && o.length) o[0].click(); else if (!r.disabled) r.click(); else if (o.length) o[0].click(); }, n++));
};
S.yahtzee1 = async (x) => {
  await b(x, 'Play solo'); await b(x, 'Start game'); await sleep(900); await x.pg.evaluate(() => { window.CONTROLS = ['#card', '#dice', '#b-roll', '#hint', '#b-undo']; }); await watch(x); let n = 0;
  await play(x, 25, () => x.pg.evaluate((n) => { if (document.querySelector('.veil.on')) return document.querySelector('.rank, .big') ? false : undefined; const o = [...document.querySelectorAll('.box.open')], r = document.querySelector('#b-roll'); if (n % 5 === 4 && o.length) o[0].click(); else if (!r.disabled) r.click(); }, n++));
};
S.scrabble = async (x) => {
  await b(x, 'Play solo'); await b(x, 'Easy'); await b(x, 'Start game'); await x.pg.waitForSelector('#btn-hint'); await sleep(1500); await x.pg.evaluate(() => { window.CONTROLS = ['#board', '#rack', '#status', '#strip', '#btn-shuffle', '#btn-recall', '#btn-swap', '#btn-pass', '#btn-hint', '#btn-play', '#btn-swap-cancel', '#btn-swap-go']; }); await watch(x); let n = 0;
  await play(x, 40, async () => { n++; await x.pg.evaluate((n) => { if (document.querySelector('.veil.on')) return document.querySelector('.rank') ? false : undefined; const q = (s) => document.querySelector(s), on = (s) => q(s) && !q(s).disabled && q(s).offsetWidth; if (on('#btn-swap-cancel')) return void q('#btn-swap-cancel').click(); if (n % 13 === 5 && on('#btn-swap')) return void q('#btn-swap').click(); if (n % 6 === 1 && on('#btn-shuffle')) q('#btn-shuffle').click(); if (on('#btn-play')) q('#btn-play').click(); else if (on('#btn-hint')) q('#btn-hint').click(); }, n); await sleep(180); });
};
S.cribbage = async (x) => {
  await b(x, 'Play solo'); await b(x, 'Start game'); await sleep(900); await x.pg.evaluate(() => { window.CONTROLS = ['#deck', '#pile', '#say', '#hand', '#opp', '#crib', '#count', '.race', '#opp-cards .card:last-child']; }); await watch(x);
  await play(x, 45, () => x.pg.evaluate(() => { const q = (s) => document.querySelector(s); if (q('.veil.on')) { if (q('.sheet .rank .win') && /Play again/.test(q('.sheet').textContent)) return false; const s = q('.sheet .btn'); if (s) s.click(); return; } if (/Pick two/.test(q('#say').textContent)) { const c = q('#hand .card:not(.sel)'); if (c) c.click(); } else if (q('#say .btn')) q('#say .btn').click(); else if (q('#deck:not(:disabled)')) q('#deck').click(); else { const c = q('#hand .card:not(:disabled)'); if (c) c.click(); } }));
};
// the sheets: choosing one thing must not move the others
const buttons = (x) => x.pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('.sheet button, .sheet .qr, .sheet .code-big')].map((e, i) => { const r = e.getBoundingClientRect(); return [(e.textContent || e.className).trim().replace(/[\d,]+/g, '#') + '@' + (e.closest('.seg') ? e.closest('.seg').dataset.k : ''), Math.round(r.left) + ',' + Math.round(r.top)]; })));
const diff = (a, b) => Object.keys(a).filter((k) => b[k] && a[k] !== b[k]).map((k) => `${k} ${a[k]} -> ${b[k]}`);
async function sheets(k, t, x) {
  const out = []; await x.pg.getByRole('button', { name: 'Play solo' }).click(); await sleep(450);
  for (let i = 0, n = await x.pg.locator('.sheet .seg button').count(); i < n; i++) { const a = await buttons(x), q = x.pg.locator('.sheet .seg button').nth(i); if (!(await q.count()) || !(await q.isVisible()) || await q.isDisabled()) continue; const l = await q.textContent(); await q.click(); await sleep(60); const d = diff(a, await buttons(x)); if (d.length) out.push(`setup, on “${l}”: ${d.slice(0, 4).join('; ')}`); }
  await b(x, 'Cancel'); await sleep(300); await b(x, 'Play with friends'); await x.pg.fill('#name', 'Ana'); await b(x, 'Start a game'); await x.pg.waitForSelector('.code-big, .sheet .form'); if (await x.pg.locator('.sheet .form').count()) { await sleep(300); await b(x, 'Start game'); } await x.pg.waitForSelector('.code-big'); await sleep(500);
  const code = (await x.pg.textContent('.code-big')).replace('-', ''), a = await buttons(x), more = [];
  for (const n of k === 'cribbage' ? ['Ben'] : ['Ben', 'Cat', 'Dan']) { const y = await t.add(n, x.size); more.push(y); await y.pg.goto(t.url); await b(y, 'Play with friends'); await y.pg.fill('#name', n); await b(y, 'Join a game'); await y.pg.fill('#code', code); await b(y, 'Join game'); await x.pg.waitForSelector(`.people li:has-text("${n}")`); await sleep(150); const d = diff(a, await buttons(x)); if (d.length) out.push(`${n} joining: ${d.slice(0, 4).join('; ')}`); }
  await x.pg.waitForSelector('.sheet .btn:text-is("Start game"):enabled'); await b(x, 'Start game'); await sleep(2500); if (process.env.SHOT) await x.pg.screenshot({ path: `${process.env.SHOT}/${k}-friends.png` });
  const main = () => x.pg.evaluate(() => [...document.querySelectorAll('#game > :not(.bar)')].map((e) => { const r = e.getBoundingClientRect(); return (e.id || e.className.split(' ')[0]) + ':' + Math.round(r.top) + '+' + Math.round(r.height); }).join(' ').replace(' told', '')), was = await main();
  for (const y of more) await t.kill(y);
  await t.until(() => x.pg.evaluate(() => { // hand the turn over, whatever the game, until the others are missed
    if (/away/.test(document.querySelector('.bar').textContent)) return true;
    const q = (s) => document.querySelector(s), go = (e) => e && !e.disabled && e.offsetWidth && (e.click(), true), named = (s, w) => [...document.querySelectorAll(s)].find((e) => e.textContent === w);
    if (q('.veil.on')) return void (go(named('.sheet .btn', 'Pass')) || go(q('.sheet .btn')));
    if (/Pick two/.test((q('#say') || {}).textContent)) return void go(q('#hand .card:not(.sel)'));
    go(q('#say .btn')) || go(q('#btn-pass')) || go(q('.box.open')) || go(q('#b-roll')) || go(q('#acts .row .btn:nth-child(2)'));
  }), 40000, 'the notice'); await sleep(200); if (process.env.SHOT) await x.pg.screenshot({ path: `${process.env.SHOT}/${k}-away.png` });
  const now = await main(); if (now !== was) out.push('somebody away: ' + was + '  ->  ' + now);
  const fits = await x.pg.evaluate(() => { const e = document.querySelector('.bar'); return e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1; }); if (!fits) out.push('the notice does not fit');
  return out;
}
let bad = 0; const [W, H] = (process.env.SIZE || '390x844').split('x').map(Number), size = { width: W, height: H };
for (const k of ['cribbage', 'poker', 'scrabble', 'yahtzee']) S['friends-' + k] = null;
await Promise.all(Object.keys(S).filter((k) => !only.length || only.includes(k)).map(async (k) => {
  const game = k.replace(/1$|friends-/g, ''), t = await phones(game, {}), x = await t.add('Ana', size); x.size = size;
  try {
    await x.pg.goto(t.url);
    if (!S[k]) { const out = await sheets(game, t, x); if (out.length) { bad++; console.log(`\n== ${k}\n  ` + out.join('\n  ')); } else console.log('ok', k); return await t.done(); }
    await S[k](x); if (process.env.SHOT) await x.pg.screenshot({ path: `${process.env.SHOT}/${k}.png` });
    const r = await x.pg.evaluate(() => [window.MOVED, window.SPOTS]); const moved = Object.entries(r[0]).filter(([n]) => !/i\.(front|back)|div\.sheet$|div\.plate|seat > div\.cards/.test(n)) /* pegs walk; a sheet grows upwards from its buttons; name plates widen for a winning hand */.sort((p, q) => q[1].n - p[1].n), spots = Object.entries(r[1]).filter(([, v]) => Object.keys(v).length > 1);
    if (moved.length || spots.length) { bad++; console.log(`\n== ${k}`); for (const [n, v] of moved.slice(0, 25)) console.log(`  shoved ${v.n}x  ${n}  last by ${v.by}`); for (const [n, v] of spots) console.log(`  ${n} in ${Object.keys(v).length} places: ${Object.entries(v).slice(0, 5).map(([p, w]) => p + ' (' + w.trim().slice(0, 28) + ')').join('  ')}`); } else console.log('ok', k);
    await t.done();
  } catch (e) { bad++; console.log('FAIL', k, e.message.slice(0, 500), t.errors); }
}));
process.exit(bad ? 1 : 0);
