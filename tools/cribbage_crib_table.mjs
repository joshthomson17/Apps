// Works out the average crib value for every pair of ranks thrown into it, for cribbage/src/bot.js.
// Both sides discard with the Hard bot's own method; each pass uses the previous pass's table.
//   node tools/cribbage_crib_table.mjs [deals per pair] [passes]      (writes the table into bot.js)
import { createRequire } from 'module';
import { readFileSync, writeFileSync } from 'fs';
const require = createRequire(import.meta.url);
const Bot = require('../cribbage/src/bot.js');
const deals = +process.argv[2] || 600, passes = +process.argv[3] || 3;

let mine = new Array(91).fill(400), theirs = new Array(91).fill(400);
const rnd = (n) => Math.floor(Math.random() * n);

function average(a, b, tosserDeals) { // hundredths of a point
  let sum = 0, n = 0;
  for (let i = 0; i < deals; i++) {
    const x = a + 13 * rnd(4); let y;
    do y = b + 13 * rnd(4); while (y === x);
    const pool = [];
    for (let c = 0; c < 52; c++) if (c !== x && c !== y) pool.push(c);
    for (let k = 0; k < 6; k++) { const j = k + rnd(50 - k); [pool[k], pool[j]] = [pool[j], pool[k]]; }
    const other = Bot.hardSplits(pool.slice(0, 6), !tosserDeals, tosserDeals ? theirs : mine).reduce((p, q) => (q.v > p.v ? q : p)).toss;
    for (let k = 6; k < 50; k++) { sum += Bot.countHand([x, y, ...other], pool[k], true); n++; }
  }
  return Math.round(sum / n * 100);
}

for (let p = 0; p < passes; p++) {
  const m = [], t = [];
  for (let a = 0; a < 13; a++) for (let b = 0; b <= a; b++) { m.push(average(a, b, true)); t.push(average(a, b, false)); }
  mine = m; theirs = t;
  console.error(`pass ${p + 1}: 5-5 ${m[Bot.pairIndex(4, 4)]}, K-9 ${m[Bot.pairIndex(12, 8)]}`);
}
const file = new URL('../cribbage/src/bot.js', import.meta.url);
const rows = (t) => t.reduce((s, v, i) => s + (i ? ',' : '') + (i % 20 ? ' ' : '\n    ') + v, '');
writeFileSync(file, readFileSync(file, 'utf8')
  .replace(/(CRIB_MINE = \[)[^\]]*/, (_, h) => h + rows(mine)).replace(/(CRIB_THEIRS = \[)[^\]]*/, (_, h) => h + rows(theirs)));
