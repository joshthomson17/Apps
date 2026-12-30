// Draws every app icon: each game's src/art.svg on the same green felt with a gold edge.
// Needs Playwright and Chromium.   node tools/icons.mjs
import { createRequire } from 'module';
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
let pw; try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const browser = await pw.chromium.launch();
for (const app of ['cribbage', 'poker', 'scrabble', 'yahtzee']) {
  const dir = new URL(`../${app}/`, import.meta.url), art = readFileSync(new URL('src/art.svg', dir), 'utf8').replace('<svg ', '<svg class="a" ');
  for (const size of [180, 192, 512]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<style>*{margin:0}body{height:100vh;background:radial-gradient(120% 100% at 50% 0%,#237a59,#0e4432 55%,#072a1f)}
      .e{position:absolute;inset:4.5vw;border:1.1vw solid rgba(230,189,102,.55);border-radius:18vw}.a{position:absolute;left:11vw;top:24.5vw;width:78vw;height:52vw}</style><div class="e"></div>${art}`);
    await page.screenshot({ path: new URL(`icon-${size}.png`, dir).pathname });
    await page.close();
  }
}
await browser.close();
