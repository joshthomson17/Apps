/* Small byte helpers: url-safe base64, joining arrays, and a hash of several parts
   (each length-prefixed, so different splits never collide). */
var Bytes = (function () {
  'use strict';
  var N = typeof Noble !== 'undefined' ? Noble : globalThis.Noble;
  var enc = new TextEncoder();
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', D64 = {};
  for (var z = 0; z < 64; z++) D64[B64[z]] = z;
  function b64(u) {
    var s = '', i;
    for (i = 0; i < u.length; i += 3) {
      var n = (u[i] << 16) | ((u[i + 1] || 0) << 8) | (u[i + 2] || 0);
      s += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < u.length ? B64[(n >> 6) & 63] : '') + (i + 2 < u.length ? B64[n & 63] : '');
    }
    return s;
  }
  function unb64(s) {
    var out = new Uint8Array(Math.floor(s.length * 3 / 4)), o = 0, acc = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var v = D64[s[i]];
      if (v === undefined) throw new Error('bad base64');
      acc = ((acc << 6) | v) & 0xffffff; bits += 6;
      if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; }
    }
    return out;
  }
  function concat(list) {
    var n = 0, o = 0;
    list.forEach(function (a) { n += a.length; });
    var u = new Uint8Array(n);
    list.forEach(function (a) { u.set(a, o); o += a.length; });
    return u;
  }
  function sha(/* strings or bytes */) {
    var h = N.sha256.create();
    for (var i = 0; i < arguments.length; i++) {
      var a = typeof arguments[i] === 'string' ? enc.encode(arguments[i]) : arguments[i];
      h.update(new Uint8Array([a.length >>> 24, (a.length >>> 16) & 255, (a.length >>> 8) & 255, a.length & 255]));
      h.update(a);
    }
    return h.digest();
  }

  var api = { b64: b64, unb64: unb64, concat: concat, sha: sha };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
