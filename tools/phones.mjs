// Test helper: several "phones" (separate browser profiles) playing one game over real
// WebRTC, with a local relay so no internet is needed. Used by the *_friends_e2e scripts.
import { createRequire } from 'module';
import { createServer } from 'http';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pw; try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* A Nostr relay in 40 lines: WebSocket framing by hand, broadcast to matching subscriptions. */
export function relay(html) {
  const socks = new Set(); let count = 0, off = false;
  const srv = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); });
  srv.on('upgrade', (q, s) => {
    if (off) return s.destroy();
    s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
    const c = { s, topic: null }; socks.add(c); let buf = Buffer.alloc(0);
    c.send = (t) => { const b = Buffer.from(t), h = b.length < 126 ? Buffer.from([0x81, b.length]) : b.length < 65536 ? Buffer.from([0x81, 126, b.length >> 8, b.length & 255]) : null; if (h) s.write(Buffer.concat([h, b])); };
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 6) {
        let n = buf[1] & 127, k = 2; if (n === 126) { n = buf.readUInt16BE(2); k = 4; }
        if (buf.length < k + 4 + n) return;
        const m = buf.subarray(k, k + 4), b = Buffer.from(buf.subarray(k + 4, k + 4 + n)); for (let i = 0; i < n; i++) b[i] ^= m[i & 3];
        const op = buf[0] & 15; buf = buf.subarray(k + 4 + n); if (op === 8) return s.end(); if (op !== 1) continue;
        const j = JSON.parse(b); if (j[0] === 'REQ') { c.topic = j[2]['#x'][0]; c.send('["EOSE","p"]'); } else if (j[0] === 'EVENT') { count++; const x = j[1].tags[0][1]; for (const o of socks) if (o.topic === x) o.send(JSON.stringify(['EVENT', 'p', j[1]])); }
      }
    });
    s.on('close', () => socks.delete(c)); s.on('error', () => socks.delete(c));
  });
  return { srv, get count() { return count; }, down() { off = true; for (const c of socks) c.s.destroy(); }, up() { off = false; } };
}


/* const t = await phones('yahtzee', { shots: dir }); const a = await t.add('Ana');
   await a.pg.goto(t.url) ... await t.until(async () => ..., 20000, 'what'); await t.done();
   Page errors on any phone fail the test in done(). */
// Makes Chromium take the iPhone's path for ticking buttons: no vibration, but switches. IPHONE=1 before any test that uses this file. APART=1: no phone can ever link directly to another.
export const iphone = () => { matchMedia = ((m) => (q) => /pointer: coarse/.test(q) ? { matches: true } : m(q))(matchMedia); Object.defineProperty(Navigator.prototype, 'vibrate', { value: undefined }); HTMLInputElement.prototype.switch = false; };
/* Connections that can die the way they do on a real phone: still "open", but nothing gets through and no error is raised.
   In the page: window.Cut.all() kills every connection made so far, and Cut.direct = true stops phones ever linking directly. */
export const fragile = () => {
  const C = window.Cut = { gen: 0, direct: false, all() { this.gen++; } }, W = window.WebSocket, mk = RTCPeerConnection.prototype.createDataChannel;
  window.WebSocket = class extends W {
    constructor(...a) { super(...a); this.gen = C.gen; }
    send(d) { if (this.gen === C.gen) super.send(d); }
    set onmessage(f) { super.onmessage = (e) => { if (this.gen === C.gen) f(e); }; }
  };
  RTCPeerConnection.prototype.createDataChannel = function (...a) {
    const d = mk.apply(this, a), gen = C.gen, ok = () => gen === C.gen && !C.direct, send = d.send.bind(d);
    d.send = (x) => { if (ok()) send(x); };
    for (const k of ['open', 'message']) Object.defineProperty(d, 'on' + k, { set(f) { d.addEventListener(k, (e) => { if (ok()) f(e); }); } });
    return d;
  };
};
export async function phones(app, o = {}) {
  const r = relay(o.html || readFileSync(join(ROOT, app, 'index.html'))), browser = await pw.chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  await new Promise((ok) => r.srv.listen(0, ok));
  const port = r.srv.address().port, errors = [], list = [], t0 = Date.now();
  const tab = async (x) => { x.pg = await x.ctx.newPage(); x.up = true; x.pg.on('pageerror', (e) => errors.push(x.n + ': ' + e.message)); x.pg.on('dialog', (d) => d.accept()); };
  return {
    relay: r, list, errors, url: `http://localhost:${port}/?ice=none&relays=${process.env.RELAYS || `nostr%2Bws://localhost:${port}`}`, // RELAYS=mqtt%2Bws://... to try another kind
    log: (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a),
    async add(n, vp) { const ctx = await browser.newContext({ viewport: vp || { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true }), x = { n, ctx }; if (process.env.IPHONE) await ctx.addInitScript(iphone); if (o.fragile || process.env.APART) await ctx.addInitScript(fragile); if (process.env.APART) await ctx.addInitScript(() => { Cut.direct = true; }); list.push(x); await tab(x); return x; },
    kill: async (x) => { x.up = false; await x.pg.close(); }, // closes the tab; storage survives
    revive: tab, live: () => list.filter((x) => x.up),
    async until(f, ms, what) { const end = Date.now() + ms, s = Date.now(); let e; while (Date.now() < end) { try { if (await f()) return Date.now() - s; } catch (x) { e = x; } await sleep(120); } throw new Error('timed out waiting for ' + what + (e ? ': ' + e.message : '')); },
    shot: async (x, name) => { if (o.shots) await x.pg.screenshot({ path: join(o.shots, name + '.png') }); },
    async done() { await browser.close(); r.srv.close(); if (errors.length) throw new Error('page errors: ' + [...new Set(errors)].slice(0, 4).join(' | ')); }
  };
}
