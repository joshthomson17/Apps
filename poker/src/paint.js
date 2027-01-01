/* Pictures and shapes for the 3D table (table3d.js): felt, wood, leather, cards, chips and the
   outline of the table itself. Nothing is loaded, it's all drawn here when a game opens. */
function Paint3D(T) {
  'use strict';
  var TAU = Math.PI * 2, PI = Math.PI, CREAM = '#fdfaf1', RED = '#b3312c', INK = '#221d18', FOIL = '#d9a94e';
  function dice(seed) { return function () { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; } // the same every time, so the wood keeps its grain
  function paper(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  /* A drawing as something to wrap round a shape. data: numbers rather than colours. tile: repeats, this often. */
  function picture(c, o) {
    var t = new T.CanvasTexture(c); o = o || {};
    if (!o.data) t.colorSpace = 'srgb';
    if (o.tile) { t.wrapS = t.wrapT = 1000; t.repeat.set(o.tile[0], o.tile[1]); }
    t.anisotropy = o.sharp || 4; return t;
  }
  function shape(pos, nor, uv, idx) {
    var g = new T.BufferGeometry(), put = function (k, a, n) { g.setAttribute(k, new T.BufferAttribute(new Float32Array(a), n)); };
    put('position', pos, 3); put('normal', nor, 3); put('uv', uv, 2); g.setIndex(idx); return g;
  }

  /* ---------- the table's outline ---------- */
  /* A rounded oblong as evenly spaced points, each with the direction facing outwards. It starts at
     your edge and goes round to your left. a and b are half its width and half its length. */
  function outline(a, b, count) {
    var K = 2400, N = 2.6, fine = [], at = [0], out = [], len = 0, i, j = 0;
    for (i = 0; i <= K; i++) {
      var t = i / K * TAU, s = Math.sin(t), c = Math.cos(t); fine.push([-a * Math.sign(s) * Math.pow(Math.abs(s), 2 / N), b * Math.sign(c) * Math.pow(Math.abs(c), 2 / N)]);
      if (i) at.push(len += Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
    }
    for (i = 0; i <= count; i++) {
      var want = i / count * len; while (j < K - 1 && at[j + 1] < want) j++;
      var f = (want - at[j]) / Math.max(1e-9, at[j + 1] - at[j]); out.push({ x: fine[j][0] + (fine[j + 1][0] - fine[j][0]) * f, z: fine[j][1] + (fine[j + 1][1] - fine[j][1]) * f, u: want });
    }
    for (i = 0; i <= count; i++) { var p = out[(i - 1 + count) % count], q = out[(i + 1) % count], dx = q.x - p.x, dz = q.z - p.z, l = Math.hypot(dx, dz); out[i].nx = -dz / l; out[i].nz = dx / l; if (out[i].nx * out[i].x + out[i].nz * out[i].z < 0) { out[i].nx *= -1; out[i].nz *= -1; } }
    out.round = len; out.a = a; out.b = b; return out;
  }
  /* Run a cross-section round the outline. A piece is smooth, and pieces meet at a crisp edge. */
  function sweep(O, pieces) {
    var pos = [], nor = [], uv = [], idx = [], base = 0, n = O.length, along = 0;
    pieces.forEach(function (P) {
      P.forEach(function (p, j) {
        var a = P[Math.max(0, j - 1)], b = P[Math.min(P.length - 1, j + 1)], d = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(d, y) || 1, i;
        if (j) along += Math.hypot(p[0] - P[j - 1][0], p[1] - P[j - 1][1]);
        for (i = 0; i < n; i++) { var o = O[i]; pos.push(o.x + o.nx * p[0], p[1], o.z + o.nz * p[0]); nor.push(-o.nx * y / l, d / l, -o.nz * y / l); uv.push(o.u, along); }
        if (j) for (i = 0; i < n - 1; i++) { var q = base + (j - 1) * n + i, r = q + n; idx.push(q, q + 1, r, q + 1, r + 1, r); }
      });
      base += P.length * n;
    });
    return shape(pos, nor, uv, idx);
  }
  function bulge(x, y, rx, ry, from, to, steps) { var o = []; for (var i = 0; i <= steps; i++) { var a = from + (to - from) * i / steps; o.push([x + Math.cos(a) * rx, y + Math.sin(a) * ry]); } return o; }
  function top(O, grow) { // the felt: one flat piece with the print laid over it
    var pos = [0, 0, 0], uv = [0.5, 0.5], nor = [0, 1, 0], idx = [], A = O.a + 0.1, B = O.b + 0.1;
    O.forEach(function (o, i) { var x = o.x + o.nx * grow, z = o.z + o.nz * grow; pos.push(x, 0, z); nor.push(0, 1, 0); uv.push(0.5 + x / (2 * A), 0.5 - z / (2 * B)); if (i) idx.push(0, i + 1, i); });
    return shape(pos, nor, uv, idx);
  }

  /* ---------- suits and crowns ---------- */
  var SPADE = 'M0-28C8-14 30-4 30 11C30 25 12 28 4 16C5 24 8 28 13 30L-13 30C-8 28-5 24-4 16C-12 28-30 25-30 11C-30-4-8-14 0-28Z', HEART = 'M0 29C-9 15-30 3-30-11C-30-25-10-30 0-14C10-30 30-25 30-11C30 3 9 15 0 29Z',
    CLUB = 'M0-29C8-29 14-23 14-15C14-11 12-7 9-4C12-6 15-6 17-6C25-6 31 0 31 7C31 15 25 20 17 20C12 20 7 18 4 14C5 23 8 28 13 30L-13 30C-8 28-5 23-4 14C-7 18-12 20-17 20C-25 20-31 15-31 7C-31 0-25-6-17-6C-15-6-12-6-9-4C-12-7-14-11-14-15C-14-23-8-29 0-29Z',
    DIAMOND = 'M0-31C6-19 14-9 23 0C14 9 6 19 0 31C-6 19-14 9-23 0C-14-9-6-19 0-31Z', SUITS = [SPADE, HEART, CLUB, DIAMOND];
  var CROWN = { 11: 'M-25 15L-30-13L-15 0L0-24L15 0L30-13L25 15ZM-24 19L24 19L24 27L-24 27Z', 10: 'M-26 14C-30 2-31-6-31-12C-24-10-20-6-17-1C-15-10-8-20 0-27C8-20 15-10 17-1C20-6 24-10 31-12C31-6 30 2 26 14ZM-24 18L24 18L24 26L-24 26Z',
    9: 'M0-30C7-20 12-12 6-2C4 2 3 5 3 8C8 4 10-3 16-7C24-12 33-4 28 5C26 10 20 11 17 8C18 13 13 16 7 16L7 27L-7 27L-7 16C-13 16-18 13-17 8C-20 11-26 10-28 5C-33-4-24-12-16-7C-10-3-8 4-3 8C-3 5-4 2-6-2C-12-12-7-20 0-30Z' }; // king, queen, jack
  function glyph(g, path, x, y, size, turn) { g.save(); g.translate(x, y); if (turn) g.rotate(turn); g.scale(size / 62, size / 62); g.fill(new Path2D(path)); g.restore(); }

  /* ---------- cloth, wood, leather, carpet ---------- */
  function wool() {
    var c = paper(512, 512), g = c.getContext('2d'), r = dice(7), i; g.fillStyle = '#808080'; g.fillRect(0, 0, 512, 512); g.lineWidth = 1;
    for (i = 0; i < 7000; i++) {
      var x = r() * 512, y = r() * 512, a = r() * TAU, l = 5 + r() * 14, v = r() < 0.5 ? 0 : 255, bx = r() * 4 - 2, by = r() * 4 - 2; g.strokeStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (0.06 + r() * 0.1) + ')';
      for (var ox = x < 20 ? 512 : 0; ; ox = 0) { g.beginPath(); g.moveTo(x + ox, y); g.quadraticCurveTo(x + ox + Math.cos(a) * l / 2 + bx, y + Math.sin(a) * l / 2 + by, x + ox + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); if (!ox) break; }
    }
    return c;
  }
  function timber() {
    var W = 1024, H = 256, c = paper(W, H), g = c.getContext('2d'), r = dice(21), i, x; g.fillStyle = '#4a2a17'; g.fillRect(0, 0, W, H);
    for (i = 0; i < 260; i++) {
      var y = r() * H, p1 = r() * TAU, p2 = r() * TAU, k1 = 1 + Math.floor(r() * 2), k2 = 3 + Math.floor(r() * 3), amp = 3 + r() * 9;
      g.strokeStyle = r() < 0.62 ? 'rgba(22,10,4,' + (0.06 + r() * 0.3) + ')' : 'rgba(168,104,58,' + (0.05 + r() * 0.2) + ')'; g.lineWidth = 0.6 + r() * r() * 5; g.beginPath();
      for (x = 0; x <= W; x += 16) { var yy = y + Math.sin(x / W * TAU * k1 + p1) * amp + Math.sin(x / W * TAU * k2 + p2) * amp * 0.3; if (x) g.lineTo(x, yy); else g.moveTo(x, yy); }
      g.stroke();
    }
    for (i = 0; i < 1800; i++) { g.fillStyle = 'rgba(12,5,2,' + (0.1 + r() * 0.3) + ')'; g.fillRect(r() * W, r() * H, 4 + r() * 22, 0.7 + r() * 0.5); }
    return c;
  }
  function hide() { // leather: how high each little pebble stands
    var N = 256, G = 26, c = paper(N, N), g = c.getContext('2d'), im = g.createImageData(N, N), r = dice(5), P = [], x, y, i, j;
    for (i = 0; i < G * G; i++) P.push([r(), r()]);
    for (y = 0; y < N; y++) for (x = 0; x < N; x++) {
      var fx = x / N * G, fy = y / N * G, cx = Math.floor(fx), cy = Math.floor(fy), d1 = 9, d2 = 9;
      for (j = -1; j <= 1; j++) for (i = -1; i <= 1; i++) { var q = P[((cy + j + G) % G) * G + (cx + i + G) % G], dx = cx + i + q[0] - fx, dy = cy + j + q[1] - fy, d = Math.sqrt(dx * dx + dy * dy); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
      var k = (y * N + x) * 4; im.data[k] = im.data[k + 1] = im.data[k + 2] = 255 * Math.min(1, Math.sqrt(Math.max(0, d2 - d1)) * 1.25); im.data[k + 3] = 255;
    }
    g.putImageData(im, 0, 0); return c;
  }
  function carpet() {
    var c = paper(512, 512), g = c.getContext('2d'), i, j; g.fillStyle = '#0a1411'; g.fillRect(0, 0, 512, 512); g.strokeStyle = 'rgba(214,170,92,.11)'; g.fillStyle = 'rgba(214,170,92,.07)'; g.lineWidth = 2;
    for (i = 0; i < 4; i++) for (j = 0; j < 4; j++) { var x = i * 128 + 64, y = j * 128 + 64; g.beginPath(); g.moveTo(x, y - 58); g.lineTo(x + 58, y); g.lineTo(x, y + 58); g.lineTo(x - 58, y); g.closePath(); g.stroke(); glyph(g, SPADE, x, y, 34); }
    return c;
  }
  /* What's printed on the felt: red says gold line, green says shade under the rail, blue says emblem. */
  function print(O, mark) {
    var A = O.a + 0.1, B = O.b + 0.1, px = 1536, W = Math.round(px * Math.min(1, A / B)), H = Math.round(px * Math.min(1, B / A)), c = paper(W, H), g = c.getContext('2d'), S = W / (2 * A), i;
    var line = function (d, w) { g.lineWidth = S * w; g.beginPath(); O.forEach(function (o, i) { var x = (o.x + o.nx * d + A) * S, y = (o.z + o.nz * d + B) * S; if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath(); g.stroke(); };
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'lighter'; g.strokeStyle = 'rgb(0,16,0)'; for (i = 0; i < 16; i++) line(0.02, 0.03 * (i + 1) * (1 + i * 0.05));
    g.strokeStyle = '#f00'; line(-0.17, 0.011); line(-0.195, 0.004); g.fillStyle = '#00f'; glyph(g, SPADE, A * S, (B + mark) * S, S * Math.min(0.8, O.b * 0.5));
    return { c: c, w: 2 * A, h: 2 * B };
  }
  /* A soft round glow or shadow. stops: [[how far out, colour], …] */
  function glow(stops) { var c = paper(128, 128), g = c.getContext('2d'), p = g.createRadialGradient(64, 64, 0, 64, 64, 64); stops.forEach(function (s) { p.addColorStop(s[0], s[1]); }); g.fillStyle = p; g.fillRect(0, 0, 128, 128); return picture(c); }
  function aura() { // the same round the edge of a card
    var c = paper(128, 160), g = c.getContext('2d'), i; g.globalCompositeOperation = 'lighter';
    for (i = 0; i < 14; i++) { g.fillStyle = 'rgba(255,255,255,' + (0.02 + i * 0.008) + ')'; box(g, 4 + i * 1.5, 4 + i * 1.5, 120 - i * 3, 152 - i * 3, 24 - i); g.fill(); }
    return picture(c);
  }
  function another() { // one of the other tables in the hall, out of focus
    var c = paper(192, 288), g = c.getContext('2d'), i, blob = function (r, stops, sx, sy) { g.save(); g.translate(96, 144); g.scale(sx, sy); var p = g.createRadialGradient(0, 0, 0, 0, 0, r); stops.forEach(function (q) { p.addColorStop(q[0], q[1]); }); g.fillStyle = p; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); g.restore(); };
    blob(96, [[0, 'rgba(255,190,110,.30)'], [0.5, 'rgba(255,180,100,.14)'], [1, 'rgba(255,170,90,0)']], 1, 1.5);
    blob(54, [[0, '#4a2712'], [0.68, '#4a2712'], [0.84, 'rgba(52,26,12,.7)'], [1, 'rgba(40,20,10,0)']], 1, 1.9); blob(44, [[0, '#3c8a62'], [0.5, '#24684a'], [0.78, '#154a32'], [1, 'rgba(14,50,34,0)']], 1, 2);
    for (i = 0; i < 7; i++) { var a = i / 7 * TAU + 0.3, x = 96 + Math.cos(a) * 46, y = 144 + Math.sin(a) * 88, q = g.createRadialGradient(x, y, 0, x, y, 12); q.addColorStop(0, ['#a2503c', '#4a6aa5', '#8a6a2b', '#6a4c93', '#2f6f8f', '#7a3f6d', '#2c7a4b'][i]); q.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = q; g.fillRect(x - 12, y - 12, 24, 24); }
    g.globalCompositeOperation = 'lighter'; for (i = 0; i < 7; i++) { g.strokeStyle = 'rgba(255,' + (200 - i * 8) + ',' + (130 - i * 12) + ',.085)'; g.lineWidth = 2 + i * 3; g.beginPath(); g.ellipse(96, 144, 47, 90, 0, 0, TAU); g.stroke(); } // the lamp over it
    return picture(c);
  }

  /* ---------- cards ---------- */
  var W = 300, H = 426;
  function box(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  /* The picture, and with it a plan of which parts are gold leaf. */
  function leaf(draw) {
    var c = paper(W, H), m = paper(W / 2, H / 2), g = c.getContext('2d'), k = m.getContext('2d'); k.scale(0.5, 0.5); k.fillStyle = 'rgb(0,118,0)'; k.fillRect(0, 0, W, H);
    draw(g, function (fn, tint) { g.save(); g.fillStyle = g.strokeStyle = tint || FOIL; fn(g); g.restore(); k.save(); k.fillStyle = k.strokeStyle = 'rgb(0,62,255)'; fn(k); k.restore(); });
    return { map: picture(c, { sharp: 16 }), foil: picture(m, { data: 1, sharp: 8 }) };
  }
  function face(rank, suit) { // rank 0 is a two and 12 an ace
    return leaf(function (g, gold) {
      var p = g.createLinearGradient(0, 0, 0, H), name = rank === 8 ? '10' : '23456789TJQKA'[rank], court = CROWN[rank], ace = rank === 12;
      p.addColorStop(0, '#fffdf7'); p.addColorStop(1, '#f6eedc'); g.fillStyle = p; g.fillRect(0, 0, W, H);
      if (court || ace) gold(function (q) { q.lineWidth = 3.5; box(q, 13, 13, W - 26, H - 26, 20); q.stroke(); });
      g.fillStyle = suit % 2 ? RED : INK; g.font = '700 142px Georgia, "Times New Roman", serif'; g.save(); g.translate(28, 134); if (name === '10') g.scale(0.8, 1); g.fillText(name, 0, 0); g.restore();
      glyph(g, SUITS[suit], 70, 190, 66); glyph(g, SUITS[suit], ace ? 192 : 196, ace ? 286 : court ? 322 : 300, ace ? 178 : court ? 126 : 166);
      if (court) gold(function (q) { glyph(q, court, 196, 196, 112); }); if (ace) gold(function (q) { q.beginPath(); q.arc(192, suit === 2 ? 274 : 284, 7, 0, TAU); q.fill(); });
    });
  }
  function back() {
    return leaf(function (g, gold) {
      g.fillStyle = CREAM; g.fillRect(0, 0, W, H); var p = g.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, H * 0.62); p.addColorStop(0, '#8d2222'); p.addColorStop(1, '#4d0f12'); g.fillStyle = p; box(g, 15, 15, W - 30, H - 30, 18); g.fill();
      gold(function (q) { box(q, 26, 26, W - 52, H - 52, 12); q.lineWidth = 3; q.stroke(); q.clip(); q.lineWidth = 2; q.beginPath(); for (var i = -H; i < W + H; i += 27) { q.moveTo(i, 0); q.lineTo(i + H, H); q.moveTo(i, H); q.lineTo(i + H, 0); } q.stroke(); }, 'rgba(226,178,88,.8)');
      g.fillStyle = '#5c1316'; g.beginPath(); g.ellipse(W / 2, H / 2, 66, 84, 0, 0, TAU); g.fill(); gold(function (q) { q.lineWidth = 4; q.beginPath(); q.ellipse(W / 2, H / 2, 66, 84, 0, 0, TAU); q.stroke(); glyph(q, SPADE, W / 2, H / 2, 84); });
    });
  }
  /* A card: rounded corners, a little thickness, and enough rows across it to let it curl. */
  function card(w, h) {
    var r = w * 0.075, t = 0.0035, C = 4, K = 5, rows = [], pos = [], nor = [], uv = [], idx = [], i, a;
    for (i = 0; i <= K; i++) { a = i / K * PI / 2; rows.push([-h / 2 + r - Math.cos(a) * r, w / 2 - r + Math.sin(a) * r]); }
    for (i = 1; i < 9; i++) rows.push([-h / 2 + r + (h - 2 * r) * i / 9, w / 2]);
    for (i = K; i >= 0; i--) { a = i / K * PI / 2; rows.push([h / 2 - r + Math.cos(a) * r, w / 2 - r + Math.sin(a) * r]); }
    var side = function (sign) {
      var b = pos.length / 3;
      rows.forEach(function (q, y) { for (var j = 0; j <= C; j++) { var x = q[1] * (j / C * 2 - 1); pos.push(x, q[0], sign * t / 2); nor.push(0, 0, sign); uv.push(0.5 + sign * x / w, 0.5 + q[0] / h); if (y && j) { var n = b + y * (C + 1) + j, m = n - C - 1; if (sign > 0) idx.push(m - 1, m, n, m - 1, n, n - 1); else idx.push(m - 1, n, m, m - 1, n - 1, n); } } });
    };
    side(1); var front = idx.length; side(-1);
    var rim = rows.map(function (q) { return [q[1], q[0]]; }).concat(rows.slice().reverse().map(function (q) { return [-q[1], q[0]]; })), n = rim.length, b = pos.length / 3;
    rim.forEach(function (p, i) { var q = rim[(i + 1) % n], o = rim[(i - 1 + n) % n], dx = q[0] - o[0], dy = q[1] - o[1], l = Math.hypot(dx, dy), c = b + i * 2, d = b + (i + 1) % n * 2; [1, -1].forEach(function (s) { pos.push(p[0], p[1], s * t / 2); nor.push(dy / l, -dx / l, 0); uv.push(0.012, 0.5); }); idx.push(c, c + 1, d, d, c + 1, d + 1); });
    var g = shape(pos, nor, uv, idx); g.addGroup(0, front, 0); g.addGroup(front, idx.length - front, 1); g.flat = pos; g.h = h; g.faces = b; return g;
  }
  function curl(g, k) { // bend a card about its width, as when you lift one end to look
    if ((g.k || 0) === k) return; g.k = k; var p = g.attributes.position, n = g.attributes.normal, F = g.flat, i;
    for (i = 0; i < p.count; i++) { var y = F[i * 3 + 1], z = F[i * 3 + 2], a = k * y / g.h, r = k && g.h / k; if (k) p.setXYZ(i, F[i * 3], Math.sin(a) * (r - z), r - Math.cos(a) * (r - z)); else p.setXYZ(i, F[i * 3], y, z); if (i < g.faces) { var s = z < 0 ? -1 : 1; n.setXYZ(i, 0, -Math.sin(a) * s, Math.cos(a) * s); } }
    p.needsUpdate = n.needsUpdate = true;
  }

  /* ---------- chips ---------- */
  var DENOMS = [[5000, '#d9772b', '#fff4e2'], [1000, '#d9b13b', '#fffbe9'], [500, '#5b3da6', '#f3ecff'], [100, '#1d2026', '#f6f0e2'], [25, '#1b7d4e', '#effbf2'], [5, '#b8322a', '#fff3ec'], [1, '#4f7fb0', '#f2f8ff']], SPLIT = [5, 2, 5, 4, 5, 5];
  function chipFace(d) { // the face, with the edge in a strip below it
    var c = paper(256, 320), g = c.getContext('2d'), base = DENOMS[d][1], light = DENOMS[d][2], n = String(DENOMS[d][0]), i, x = 128, ring = function (r, w, s) { g.strokeStyle = s; g.lineWidth = w; g.beginPath(); g.arc(x, x, r, 0, TAU); g.stroke(); };
    var wedge = function (a, half, r0, r1) { g.beginPath(); g.arc(x, x, r1, a - half, a + half); g.arc(x, x, r0, a + half, a - half, true); g.closePath(); g.fill(); };
    g.fillStyle = base; g.fillRect(0, 0, 256, 320); g.fillStyle = light; for (i = 0; i < 8; i++) { wedge(i / 8 * TAU, 0.17, 92, 136); g.fillRect(i * 32 - 5.5, 258, 11, 62); } g.fillRect(250.5, 258, 6, 62);
    g.fillStyle = 'rgba(0,0,0,.22)'; for (i = 0; i < 8; i++) wedge((i + 0.5) / 8 * TAU, 0.05, 98, 120); ring(92, 2.5, 'rgba(0,0,0,.28)'); ring(84, 3, light);
    var p = g.createRadialGradient(x, x, 10, x, x, 76); p.addColorStop(0, '#fffdf5'); p.addColorStop(1, '#eee2c6'); g.fillStyle = p; g.beginPath(); g.arc(x, x, 74, 0, TAU); g.fill(); ring(68, 2.5, '#c69a45');
    g.fillStyle = '#2a211a'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 ' + [0, 78, 68, 54, 42][n.length] + 'px Georgia, serif'; g.fillText(n, x, x + 4); g.fillStyle = base; glyph(g, SPADE, x, x - 50, 18); glyph(g, SPADE, x, x + 50, 18, PI);
    return picture(c, { sharp: 8 });
  }
  function chip(r, t, seg) {
    var pos = [], nor = [], uv = [], idx = [], b = Math.min(t * 0.28, r * 0.09), i;
    var flat = function (x, z) { uv.push(0.5 + x / r * 0.492, 1 - (128 + z / r * 126) / 320); };
    var ring = function (rad, y, out, up, edge) { var at = pos.length / 3; for (i = 0; i <= seg; i++) { var a = i / seg * TAU, c = Math.cos(a), s = Math.sin(a); pos.push(c * rad, y, s * rad); nor.push(c * out, up, s * out); if (edge) uv.push(i / seg, edge); else flat(c * rad, s * rad); } return at; };
    var join = function (p, q) { for (i = 0; i < seg; i++) idx.push(p + i, p + i + 1, q + i, p + i + 1, q + i + 1, q + i); };
    var end = function (y, up) { var m = pos.length / 3; pos.push(0, y, 0); nor.push(0, up, 0); flat(0, 0); var q = ring(r - b, y, 0, up); for (i = 0; i < seg; i++) if (up > 0) idx.push(m, q + i + 1, q + i); else idx.push(m, q + i, q + i + 1); };
    end(t / 2, 1); var s = ring(r - b, t / 2, 0.15, 0.99), m = ring(r - b * 0.28, t / 2 - b * 0.28, 0.707, 0.707); join(s, m); join(m, ring(r, t / 2 - b, 1, 0.1));
    join(ring(r, t / 2 - b, 1, 0, 58 / 320), ring(r, b - t / 2, 1, 0, 6 / 320)); join(ring(r, b - t / 2, 1, -0.1), ring(r - b, -t / 2, 0.3, -0.95)); end(-t / 2, -1);
    return shape(pos, nor, uv, idx);
  }
  /* The chips somebody would really have in front of them for this amount: a comfortable mix, not
     the fewest. want: about how many. low: the smallest kind in play. -> kinds, biggest first */
  function change(n, want, low) {
    var c = DENOMS.map(function (d) { var k = Math.floor(n / d[0]); n -= k * d[0]; return k; }), total = c.reduce(function (a, b) { return a + b; }, 0), out = [], i, best;
    while (total < want) {
      for (best = -1, i = 0; i < low; i++) if (c[i] && (best < 0 || c[i + 1] < c[best + 1]) && !(i === low - 1 && total > want * 0.7)) best = i;
      if (best < 0) break; c[best]--; c[best + 1] += SPLIT[best]; total += SPLIT[best] - 1;
    }
    c.forEach(function (k, d) { while (k-- > 0) out.push(d); }); return out;
  }
  function smallest(n, blind) { var d = 6; while (d > 0 && DENOMS[d - 1][0] <= blind && n % DENOMS[d - 1][0] === 0) d--; return d; } // the biggest kind that can still pay this exactly

  return { TAU: TAU, dice: dice, paper: paper, picture: picture, outline: outline, sweep: sweep, bulge: bulge, top: top, wool: wool, timber: timber, hide: hide, carpet: carpet, print: print, glow: glow, aura: aura, another: another,
    face: face, back: back, card: card, curl: curl, chipFace: chipFace, chip: chip, change: change, smallest: smallest };
}
