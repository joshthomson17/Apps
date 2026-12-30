// Installability, the Refresh button and offline play for every app, served under a sub-path like GitHub Pages.
//   node tools/pwa_test.mjs [--shots DIR]
import { createRequire } from 'module';
import { execSync } from 'child_process';
import { createServer } from 'http';
import { readFileSync } from 'fs';
import assert from 'assert';
let pw; try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const si = process.argv.indexOf('--shots'), shots = si > 0 ? process.argv[si + 1] : null;
const APPS = ['cribbage', 'poker', 'scrabble', 'yahtzee'];
const TYPES = { html: 'text/html', js: 'text/javascript', png: 'image/png', webmanifest: 'application/manifest+json' };

let version = 1, down = false;
const server = createServer((req, res) => {
  if (down) return req.socket.destroy();
  const path = new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html').replace(/^\/games\//, '../');
  try {
    let body = readFileSync(new URL(path, import.meta.url));
    if (path.endsWith('.html')) body = String(body).replace('<head>', `<head><meta name="v" content="${version}">`);
    res.writeHead(200, { 'content-type': TYPES[path.split('.').pop()] || 'text/plain', 'cache-control': 'max-age=600' }); // as GitHub Pages does
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/games/`;

const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });
const page = await ctx.newPage(), errors = [];
page.on('pageerror', (e) => errors.push(page.url() + ' ' + e.message));
const v = () => page.getAttribute('meta[name=v]', 'content');
const shot = (n) => shots && page.screenshot({ path: `${shots}/${n}.png` });

await page.goto(base); await shot('selector');
assert.deepEqual(await page.$$eval('a', (as) => as.map((a) => a.getAttribute('href'))), APPS.map((a) => a + '/'));

const ids = new Set();
for (const app of APPS) {
  version = 1;
  await page.goto(base); await page.click(`a[href="${app}/"]`); await page.waitForURL(base + app + '/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const cdp = await ctx.newCDPSession(page);
  const m = await cdp.send('Page.getAppManifest'); assert.deepEqual(m.errors, []);
  assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.filter((e) => e.errorId !== 'in-incognito'), []);
  const { start_url, scope } = JSON.parse(m.data), at = (u) => new URL(u, m.url).href;
  assert.equal(at(scope), base + app + '/'); ids.add(at(start_url)); // no explicit id, so start_url is the app's identity
  assert.equal(await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.scope)), base + app + '/');
  await page.waitForTimeout(700); await shot(app);

  version = 2; // a new release goes out
  const btn = page.locator('[data-refresh]:visible').first();
  await Promise.all([page.waitForNavigation(), btn.click()]); assert.equal(await v(), '2', app + ' refresh');

  down = true; // no signal
  await page.locator('[data-refresh]:visible').first().click();
  await page.getByText('No connection, try again').waitFor();
  await page.waitForTimeout(2700); assert.match(await page.locator('[data-refresh]:visible').first().textContent(), /Refresh app/);
  await page.reload(); assert.equal(await v(), '2', app + ' offline');
  down = false; console.log('ok', app);
}
assert.equal(ids.size, 4, 'each app installs separately');
down = true;
for (const app of APPS) { await page.goto(base + app + '/'); assert.equal(await v(), '2'); await page.locator('[data-refresh]:visible').first().waitFor(); }
console.log('ok all four still open offline side by side');
assert.deepEqual(errors, []);
await browser.close(); server.closeAllConnections(); server.close();
