// Solves solo Yahtzee exactly (every card, upper total and Yahtzee box), then fits the short
// formula the hard computer player uses. Paste the printed list into FIT in yahtzee/src/bot.js.
//   node tools/yahtzee_values.cjs     (about 30 seconds)
'use strict';
const B = require('../yahtzee/src/bot.js'), t = B.tables();
const V = new Float64Array(8192 * 64 * 2).fill(NaN), at = (closed, upper, fifty) => (closed * 64 + upper) * 2 + fifty;
const bits = (x) => { let c = 0; for (; x; x >>= 1) c += x & 1; return c; };
const face = t.pts.map((p, c) => (p[11] === 50 ? t.keeps[t.first + c][0] : 0)); // five of a kind of what?
const LOWER = 0b1111111000000;

const uppers = []; // the upper totals each set of closed upper boxes can show
for (let m = 0; m < 64; m++) {
  let s = new Set([0]);
  for (let i = 0; i < 6; i++) if (m >> i & 1) { const q = new Set(); for (const x of s) for (let c = 0; c <= 5; c++) q.add(Math.min(63, x + c * (i + 1))); s = q; }
  uppers.push([...s]);
}
const leaf = new Float64Array(252), one = new Float64Array(252), two = new Float64Array(252), held = new Float64Array(t.keeps.length);
for (const m of [...Array(8192).keys()].sort((a, b) => bits(b) - bits(a))) for (const u of uppers[m & 63]) for (let y = 0; y <= (m >> 11 & 1); y++) {
  if (m === 8191) { V[at(m, u, y)] = 0; continue; }
  for (let c = 0; c < 252; c++) {
    const joker = face[c] && m >> 11 & 1; let open = ~m & 8191, best = -1;
    if (joker) { const f = 1 << (face[c] - 1); if (open & f) open = f; else if (open & LOWER) open &= LOWER; }
    for (let i = 0; i < 13; i++) if (open >> i & 1) {
      const s = joker && i >= 8 && i <= 10 ? [25, 30, 40][i - 8] : t.pts[c][i], nu = i < 6 ? Math.min(63, u + s) : u;
      const v = s + (nu === 63 && u < 63 ? 35 : 0) + (joker && y ? 100 : 0) + V[at(m | 1 << i, nu, i === 11 ? +(s === 50) : y)];
      if (v > best) best = v;
    }
    leaf[c] = best;
  }
  B.bestOf(leaf, B.rollOnce(leaf, held), one); B.bestOf(leaf, B.rollOnce(one, held), two);
  V[at(m, u, y)] = B.rollOnce(two, held)[0];
}
console.log('perfect play averages', V[0].toFixed(2));

// Least squares, weighted towards the cards that turn up in real games.
const n = B.features(0, 0, false).length, A = Array.from({ length: n }, () => new Float64Array(n + 1)); let err = 0, all = 0;
const each = (f) => {
  for (let m = 0; m < 8191; m++) for (const u of uppers[m & 63]) for (let y = 0; y <= (m >> 11 & 1); y++) {
    let par = 0, spread = 1, ways = 1; for (let i = 0; i < 6; i++) if (m >> i & 1) { par += 2.8 * (i + 1); spread += 0.9 * (i + 1) ** 2; }
    for (let k = 0; k < bits(m); k++) ways = ways * (13 - k) / (k + 1);
    const w = Math.exp(-((u - Math.min(63, par)) ** 2) / (2 * spread)) / Math.sqrt(spread) * (y ? 0.35 : 1) / ways;
    if (w > 1e-9) f(V[at(m, u, y)], w, B.features(m, u, !!y));
  }
};
each((v, w, f) => { for (let i = 0; i < n; i++) if (f[i]) { for (let j = 0; j < n; j++) A[i][j] += w * f[i] * f[j]; A[i][n] += w * f[i] * v; } });
for (let i = 0; i < n; i++) A[i][i] += 1e-9;
for (let i = 0; i < n; i++) {
  let p = i; for (let r = i; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
  [A[i], A[p]] = [A[p], A[i]];
  for (let r = 0; r < n; r++) if (r !== i) { const q = A[r][i] / A[i][i]; for (let c = i; c <= n; c++) A[r][c] -= q * A[i][c]; }
}
const fit = A.map((r, i) => Math.round(r[n] / r[i] * 100) / 100);
each((v, w, f) => { let g = 0; f.forEach((x, i) => { g += x * fit[i]; }); err += w * (v - g) ** 2; all += w; });
console.log('typical error', Math.sqrt(err / all).toFixed(2)); console.log('FIT = [' + fit.join(', ') + ']');
