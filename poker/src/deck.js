/* The dealer that isn't there.

   Threshold ElGamal over secp256k1 ("mental poker"). For each hand:
     1. DKG      every player contributes to a joint key that nobody holds. Any
                 majority of players can open a card together; fewer cannot.
     2. Shuffle  every player in turn permutes and re-encrypts the whole deck and
                 attaches a zero-knowledge proof that it is still the same 52 cards
                 (Terelius-Wikstrom, as used in e-voting mix-nets).
     3. Deal     to deal you a card, the others each send you a sealed key share.
                 To turn over the board, everyone publishes a share.
   Because only a majority is needed, players can vanish mid-hand and the rest can
   still deal. Everything a player contributes is derived from their stored seed, so
   a page reload regenerates identical messages rather than conflicting ones.

   All functions are pure and take/return plain JSON, so they run in a Worker. */
var Deck = (function () {
  'use strict';
  var N = typeof Noble !== 'undefined' ? Noble : globalThis.Noble;
  var P = N.secp256k1.Point, G = P.BASE, Fn = P.Fn, q = Fn.ORDER;
  var CARDS = 52;

  /* ---------- encoding ---------- */
  var B = typeof Bytes !== 'undefined' ? Bytes : require('../../shared/bytes.js');
  var b64 = B.b64, unb64 = B.unb64, concat = B.concat, sha = B.sha, enc = new TextEncoder();
  function packP(pts) { return b64(concat(N.normalizeZ(P, pts).map(function (p) { return p.toBytes(true); }))); }
  function unpackP(s, n) {
    var u = unb64(s), o = [];
    if (u.length !== n * 33) throw new Error('bad point list');
    for (var i = 0; i < n; i++) o.push(P.fromBytes(u.subarray(i * 33, i * 33 + 33))); // checks the curve equation
    return o;
  }
  function packS(xs) { return b64(concat(xs.map(function (x) { return Fn.toBytes(x); }))); }
  function unpackS(s, n) {
    var u = unb64(s), o = [];
    if (u.length !== n * 32) throw new Error('bad scalar list');
    for (var i = 0; i < n; i++) o.push(Fn.fromBytes(u.subarray(i * 32, i * 32 + 32)));
    return o;
  }

  /* ---------- hashing ---------- */
  function toBig(u) { var s = ''; for (var i = 0; i < u.length; i++) s += (u[i] < 16 ? '0' : '') + u[i].toString(16); return BigInt('0x' + s); }
  function toScalar(u) { return toBig(u) % (q - 1n) + 1n; } // never zero; the bias is 2^-128
  function hashS() { return toScalar(sha.apply(null, arguments)); }
  /* Deterministic secret stream: same seed and label always give the same scalars. */
  function stream(seed, label) {
    var n = 0, key = N.hmac(N.sha256, unb64(seed), enc.encode(label));
    var next = function () { return N.hmac(N.sha256, key, enc.encode(String(n++))); };
    return { scalar: function () { return toScalar(next()); }, bytes: next };
  }
  /* Batch-verification weights must be unpredictable to the prover. */
  function weights(n) {
    var o = [], u = new Uint8Array(16 * n);
    for (var i = 0; i < u.length; i += 65536) crypto.getRandomValues(u.subarray(i, i + 65536));
    for (i = 0; i < n; i++) o.push(toBig(u.subarray(i * 16, i * 16 + 16)) + 1n);
    return o;
  }

  /* ---------- group helpers ---------- */
  function mod(x) { x %= q; return x < 0n ? x + q : x; }
  function mul(p, k) { k = mod(k); return k === 0n ? P.ZERO : p.multiply(k); }
  function msm(ps, ks) {
    var p2 = [], k2 = [];
    ks.forEach(function (k, i) { k = mod(k); if (k !== 0n) { p2.push(ps[i]); k2.push(k); } });
    return p2.length ? N.pippenger(P, p2, k2) : P.ZERO;
  }
  var fixed = [];
  function fast(p) { // remember a couple of bases that get multiplied hundreds of times
    for (var i = 0; i < fixed.length; i++) if (fixed[i].equals(p)) return fixed[i];
    p.precompute(8, false);
    fixed.push(p);
    if (fixed.length > 3) fixed.splice(1, 1);
    return p;
  }
  var gens = null;
  function generators() { // independent bases: nobody knows a discrete log between them
    if (!gens) {
      gens = [];
      for (var i = 0; i <= CARDS; i++) gens.push(N.secp256k1_hasher.hashToCurve(enc.encode('gen' + i), { DST: 'poker-p2p-v1-generators' }));
      gens.h = fast(gens[CARDS]);
    }
    return gens;
  }
  var faces = null;
  function facePoints() {
    if (!faces) { faces = []; var p = G; for (var i = 0; i < CARDS; i++) { faces.push(p); p = p.add(G); } faces = N.normalizeZ(P, faces); }
    return faces;
  }

  /* ---------- sealing to one player ---------- */
  function pubPoint(id) { return P.fromBytes(concat([new Uint8Array([2]), unb64(id)])); } // ids are x-only keys, like BIP340
  function evenKey(sk) { var d = Fn.fromBytes(unb64(sk)); return (G.multiply(d).toAffine().y & 1n) ? q - d : d; }
  function pad(sk, other, label, len) {
    var k = pubPoint(other).multiply(evenKey(sk)).toBytes(true), out = [];
    for (var i = 0; i * 32 < len; i++) out.push(sha('pad', k, label, String(i)));
    return concat(out).subarray(0, len);
  }
  /* One-time pad per (hand, purpose, sender, receiver). Integrity comes from the
     signature on the enclosing message and from checking the contents' proof. */
  function seal(sk, other, label, bytes) {
    var k = pad(sk, other, label, bytes.length);
    return b64(bytes.map(function (x, i) { return x ^ k[i]; }));
  }
  function unseal(sk, other, label, s) {
    var u = unb64(s), k = pad(sk, other, label, u.length);
    return u.map(function (x, i) { return x ^ k[i]; });
  }

  /* ---------- proofs of knowledge / equality ---------- */
  function provePok(x, X, tag, rs) {
    var k = rs.scalar(), R = G.multiply(k), e = hashS('pok', tag, X.toBytes(true), R.toBytes(true));
    return packP([R]) + '.' + packS([mod(k + e * x)]);
  }
  function checkPok(X, tag, s) {
    var a = s.split('.'), R = unpackP(a[0], 1)[0], z1 = unpackS(a[1], 1)[0];
    var e = hashS('pok', tag, X.toBytes(true), R.toBytes(true));
    return mul(G, z1).equals(R.add(mul(X, e)));
  }
  /* Same x links G->X and every A_i->D_i (batched Chaum-Pedersen). */
  function fold(X, As, Ds, tag) {
    var t = sha('dleq', tag, X.toBytes(true), packP(As), packP(Ds)), r = [];
    for (var i = 0; i < As.length; i++) r.push(hashS(t, String(i)));
    return { t: t, A: msm(As, r), D: msm(Ds, r) };
  }
  function proveEq(x, X, As, Ds, tag, rs) {
    var f = fold(X, As, Ds, tag), k = rs.scalar(), R1 = G.multiply(k), R2 = f.A.multiply(k);
    var e = hashS(f.t, R1.toBytes(true), R2.toBytes(true));
    return packS([e, mod(k + e * x)]);
  }
  function checkEq(X, As, Ds, tag, s) {
    var f = fold(X, As, Ds, tag), v = unpackS(s, 2);
    var R1 = msm([G, X], [v[1], -v[0]]), R2 = msm([f.A, f.D], [v[1], -v[0]]);
    return v[0] === hashS(f.t, R1.toBytes(true), R2.toBytes(true));
  }

  /* ---------- 1. distributed key generation ---------- */
  function dkg(a) { // {seed, sk, hid, i, ids, t}
    var rs = stream(a.seed, 'dkg|' + a.hid), f = [], k;
    for (k = 0; k < a.t; k++) f.push(rs.scalar());
    var C = f.map(function (c) { return G.multiply(c); });
    return {
      C: packP(C),
      k: provePok(f[0], C[0], a.hid + '|' + a.i, rs), // stops a "rogue key" chosen to cancel the others
      e: a.ids.map(function (id, j) {
        if (j === a.i) return '';
        var x = BigInt(j + 1), y = 0n;
        for (var c = f.length - 1; c >= 0; c--) y = mod(y * x + f[c]);
        return seal(a.sk, id, 'dkg|' + a.hid, Fn.toBytes(y));
      })
    };
  }
  /* Combine everyone's contribution. bad = contributors caught sending garbage. */
  function join(a) { // {seed, sk, hid, me, ids, t, msgs}
    var n = a.ids.length, bad = [], Cs = [], x = 0n;
    a.msgs.forEach(function (m, i) {
      try {
        var C = unpackP(m.C, a.t);
        if (!checkPok(C[0], a.hid + '|' + i, m.k) || m.e.length !== n) throw new Error('proof');
        Cs[i] = C;
        if (a.me >= 0) {
          var s;
          if (i === a.me) {
            var rs = stream(a.seed, 'dkg|' + a.hid), f = [];
            for (var k = 0; k < a.t; k++) f.push(rs.scalar());
            s = 0n;
            for (k = a.t - 1; k >= 0; k--) s = mod(s * BigInt(a.me + 1) + f[k]);
          } else s = Fn.fromBytes(unseal(a.sk, a.ids[i], 'dkg|' + a.hid, m.e[a.me]));
          if (!mul(G, s).equals(evalC(C, a.me + 1))) throw new Error('share');
          x = mod(x + s);
        }
      } catch (e) { bad.push(i); }
    });
    if (bad.length) return { bad: bad };
    var sum = [];
    for (var c = 0; c < a.t; c++) sum.push(Cs.reduce(function (acc, C) { return acc.add(C[c]); }, P.ZERO));
    var X = [];
    for (var j = 1; j <= n; j++) X.push(evalC(sum, j));
    return { bad: bad, Y: packP([sum[0]]), X: packP(X), x: a.me >= 0 ? packS([x]) : null };
  }
  function evalC(C, x) {
    var X = BigInt(x), r = C[C.length - 1];
    for (var k = C.length - 2; k >= 0; k--) r = r.multiplyUnsafe(X).add(C[k]);
    return r;
  }

  /* ---------- 2. verifiable shuffle ---------- */
  function freshDeck(Y) { // Enc(card, r=1): public, but in the right form for the first shuffler
    return facePoints().map(function (M) { return [G, M.add(Y)]; });
  }
  function packDeck(d) { return packP([].concat.apply([], d)); }
  function unpackDeck(s) {
    var p = unpackP(s, CARDS * 2), o = [];
    for (var i = 0; i < CARDS; i++) o.push([p[2 * i], p[2 * i + 1]]);
    return o;
  }
  function inputDeck(prev, Y) { return prev ? unpackDeck(prev) : freshDeck(Y); }

  function shuffle(a) { // {seed, hid, i, Y, prev}
    var n = CARDS, i, Y = fast(unpackP(a.Y, 1)[0]), gen = generators(), h = gen.h;
    var inD = inputDeck(a.prev, Y), inS = a.prev || packDeck(inD);
    var tag = a.hid + '|' + a.i;
    var rs = stream(a.seed, 'shuffle|' + tag + '|' + b64(sha(inS)));
    var perm = [];
    for (i = 0; i < n; i++) perm.push(i);
    for (i = n - 1; i > 0; i--) { var j = Number(rs.scalar() % BigInt(i + 1)), t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
    var re = perm.map(function () { return rs.scalar(); });
    var out = perm.map(function (p, k) { return [inD[p][0].add(G.multiply(re[k])), inD[p][1].add(Y.multiply(re[k]))]; });
    var outS = packDeck(out);

    // Commit to the permutation: c[perm[i]] = r*G + gen[i]
    var r = [], c = [];
    for (i = 0; i < n; i++) { r[perm[i]] = rs.scalar(); c[perm[i]] = G.multiply(r[perm[i]]).add(gen[i]); }
    var cS = packP(c), t0 = sha('shuffle', tag, a.Y, inS, outS, cS);
    var u = [];
    for (i = 0; i < n; i++) u.push(hashS(t0, String(i)));
    var up = perm.map(function (p) { return u[p]; });

    // Chain of commitments whose end pins the product of the u's
    var rh = [], R = [0n], U = [1n], ch = [];
    for (i = 0; i < n; i++) {
      rh.push(rs.scalar());
      R.push(mod(rh[i] + up[i] * R[i])); U.push(mod(up[i] * U[i]));
      ch.push(G.multiply(R[i + 1]).add(h.multiply(U[i + 1])));
    }
    var w = [rs.scalar(), rs.scalar(), rs.scalar(), rs.scalar()], wh = [], wp = [];
    for (i = 0; i < n; i++) { wh.push(rs.scalar()); wp.push(rs.scalar()); }
    var T = [
      G.multiply(w[0]), G.multiply(w[1]),
      G.multiply(w[2]).add(msm(gen.slice(0, n), wp)),
      msm(out.map(function (e) { return e[0]; }), wp).add(G.multiply(q - w[3])),
      msm(out.map(function (e) { return e[1]; }), wp).add(Y.multiply(q - w[3]))
    ];
    for (i = 0; i < n; i++) T.push(G.multiply(mod(wh[i] + wp[i] * R[i])).add(mul(h, wp[i] * U[i])));
    var chS = packP(ch), TS = packP(T), e = hashS(t0, chS, TS);

    var v = [], acc = 1n;
    for (i = n - 1; i >= 0; i--) { v[i] = acc; acc = mod(acc * up[i]); }
    var dot = function (x, y) { return x.reduce(function (s, xi, k) { return mod(s + xi * y[k]); }, 0n); };
    var s = [
      mod(w[0] + e * r.reduce(function (x, y) { return mod(x + y); }, 0n)), mod(w[1] + e * dot(rh, v)),
      mod(w[2] + e * dot(r, u)), mod(w[3] + e * dot(re, up))
    ];
    for (i = 0; i < n; i++) s.push(mod(wh[i] + e * rh[i]));
    for (i = 0; i < n; i++) s.push(mod(wp[i] + e * up[i]));
    return { d: outS, c: cS, h: chS, t: TS, s: packS(s) };
  }

  function checkShuffle(a) { // {hid, i, Y, prev, m}
    try {
      var n = CARDS, i, Y = unpackP(a.Y, 1)[0], gen = generators(), m = a.m, h = gen[CARDS];
      var inD = inputDeck(a.prev, Y), inS = a.prev || packDeck(inD), out = unpackDeck(m.d);
      var c = unpackP(m.c, n), ch = unpackP(m.h, n), T = unpackP(m.t, n + 5), s = unpackS(m.s, 2 * n + 4);
      var t0 = sha('shuffle', a.hid + '|' + a.i, a.Y, inS, m.d, m.c), u = [], prod = 1n;
      for (i = 0; i < n; i++) { u.push(hashS(t0, String(i))); prod = mod(prod * u[i]); }
      var e = hashS(t0, m.h, m.t);
      // Fold every equation into one big multi-scalar sum that must come to zero.
      var z = weights(n + 5), pts = [], ks = [], kG = 0n, kh = 0n, kY = 0n, kgen = new Array(n).fill(0n);
      var push = function (p, k) { pts.push(p); ks.push(mod(k)); };
      // (1) s1 G = T1 + e (sum c - sum gen)
      kG += z[0] * s[0]; push(T[0], -z[0]);
      for (i = 0; i < n; i++) kgen[i] += z[0] * e;
      // (2) s2 G = T2 + e (ch_n - prod h)
      kG += z[1] * s[1]; push(T[1], -z[1]); kh += z[1] * e * prod;
      // (3) s3 G + sum s'_i gen_i = T3 + e sum u_i c_i
      kG += z[2] * s[2]; push(T[2], -z[2]);
      for (i = 0; i < n; i++) kgen[i] += z[2] * s[4 + n + i];
      for (i = 0; i < n; i++) push(c[i], -z[0] * e - z[2] * e * u[i]);
      // (4) -s4 (G, Y) + sum s'_i out_i = T4 + e sum u_i in_i
      kG -= z[3] * s[3]; push(T[3], -z[3]);
      kY -= z[4] * s[3]; push(T[4], -z[4]);
      for (i = 0; i < n; i++) {
        push(out[i][0], z[3] * s[4 + n + i]); push(out[i][1], z[4] * s[4 + n + i]);
        push(inD[i][0], -z[3] * e * u[i]); push(inD[i][1], -z[4] * e * u[i]);
      }
      // (5) sh_i G + s'_i ch_{i-1} = That_i + e ch_i
      for (i = 0; i < n; i++) {
        var zi = z[5 + i], k = -zi * e;
        kG += zi * s[4 + i]; push(T[5 + i], -zi);
        if (i === 0) kh += zi * s[4 + n]; // ch_0 = h
        if (i + 1 < n) k += z[6 + i] * s[4 + n + i + 1];
        else k -= z[1] * e;
        push(ch[i], k);
      }
      push(G, kG); push(h, kh); push(Y, kY);
      for (i = 0; i < n; i++) push(gen[i], kgen[i]);
      return msm(pts, ks).equals(P.ZERO);
    } catch (err) { return false; }
  }

  /* ---------- 3. opening cards ---------- */
  function heads(deck, idx) { // the "A" halves of the given deck positions
    var u = unb64(deck);
    return idx.map(function (k) { return P.fromBytes(u.subarray(k * 66, k * 66 + 33)); });
  }
  function shareRaw(a, idx, tag) {
    var x = unpackS(a.x, 1)[0], X = G.multiply(x), As = heads(a.deck, idx);
    var Ds = As.map(function (A) { return A.multiply(x); });
    return { D: packP(Ds), p: proveEq(x, X, As, Ds, a.hid + '|' + tag, stream(a.seed, 'eq|' + a.hid + '|' + tag + '|' + deckHash(a))) };
  }
  function share(a) { return shareRaw(a, a.idx, a.tag); } // {seed, hid, x, deck, idx, tag} -> public share
  function checkShareRaw(a, i, idx, tag, m) {
    var X = unpackP(a.X, a.n)[i];
    return checkEq(X, heads(a.deck, idx), unpackP(m.D, idx.length), a.hid + '|' + tag, m.p);
  }
  function checkShare(a) { // {hid, X, n, deck, i, idx, tag, m}
    try { return checkShareRaw(a, a.i, a.idx, a.tag, a.m); } catch (e) { return false; }
  }
  /* Pads and proof nonces are bound to the exact deck, never just the hand, so
     they can't be reused even if a fork ever produced a second deck.
     My shares of everybody else's hole cards, each sealed to its owner. */
  function dealOut(a) { // {seed, sk, hid, me, ids, x, deck}
    var dh = deckHash(a);
    return {
      e: a.ids.map(function (id, j) {
        if (j === a.me) return '';
        var s = shareRaw(a, [2 * j, 2 * j + 1], 'hole' + j);
        return seal(a.sk, id, 'hole|' + dh, concat([unb64(s.D), unb64(s.p)]));
      })
    };
  }
  function takeIn(a) { // {sk, hid, X, n, me, ids, i, deck, m} -> verified share of my own cards
    try {
      var u = unseal(a.sk, a.ids[a.i], 'hole|' + deckHash(a), a.m.e[a.me]);
      var m = { D: b64(u.subarray(0, 66)), p: b64(u.subarray(66)) };
      return checkShareRaw(a, a.i, [2 * a.me, 2 * a.me + 1], 'hole' + a.me, m) ? m.D : null;
    } catch (e) { return null; }
  }
  /* Lagrange-combine at least t shares and read off the card faces. */
  function open(a) { // {deck, idx, parts: [[rosterIdx, D]], t}
    var parts = a.parts.slice(0, a.t);
    if (parts.length < a.t) return null;
    var deck = unb64(a.deck), xs = parts.map(function (p) { return BigInt(p[0] + 1); });
    var lam = xs.map(function (xi, i) {
      var num = 1n, den = 1n;
      xs.forEach(function (xj, j) { if (j !== i) { num = mod(num * xj); den = mod(den * (xj - xi)); } });
      return mod(num * Fn.inv(den));
    });
    var Ds = parts.map(function (p) { return unpackP(p[1], a.idx.length); });
    var out = a.idx.map(function (k, c) {
      var B = P.fromBytes(deck.subarray(k * 66 + 33, k * 66 + 66));
      var M = B.subtract(msm(Ds.map(function (d) { return d[c]; }), lam));
      for (var f = 0; f < CARDS; f++) if (facePoints()[f].equals(M)) return f;
      return -1;
    });
    return out.indexOf(-1) < 0 ? out : null;
  }
  function deckHash(a) { return b64(sha('deck', a.hid, a.deck)); }
  function warm() { generators(); facePoints(); G.multiply(3n); return true; }

  var api = {
    dkg: dkg, join: join, shuffle: shuffle, checkShuffle: checkShuffle, share: share, checkShare: checkShare,
    dealOut: dealOut, takeIn: takeIn, open: open, deckHash: deckHash, warm: warm, b64: b64, unb64: unb64, sha: sha, concat: concat
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
