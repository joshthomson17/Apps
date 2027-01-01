/* Table animation: cards dealt from the button, chips that travel, numbers that roll.
   Purely decorative. Nothing in the game waits for it, and it switches itself off for
   people who prefer reduced motion or when the page is in the background. */
var Fx = (function () {
  'use strict';
  var calm = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var OUT = 'cubic-bezier(.2,.75,.25,1)', DENOMS = [[5000, '#d9772b'], [1000, '#d9b13b'], [500, '#6c4bb0'], [100, '#26282e'], [25, '#1f8a57'], [5, '#c0392f'], [1, '#5b83ad']];
  var still = false; // the 3D table moves its own chips and cards
  function on() { return !calm.matches && document.visibilityState === 'visible' && !!Element.prototype.animate; }
  function layer() { return document.getElementById('fx'); }
  function box(e) { var r = e && e.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height } : null; }

  function colours(n, most) { // the fewest chips that make the amount, biggest first
    var o = [];
    DENOMS.forEach(function (d) { while (n >= d[0] && o.length < most) { o.push(d[1]); n -= d[0]; } });
    return o;
  }
  function chip(colour) { var c = document.createElement('i'); c.className = 'pchip'; c.style.setProperty('--c', colour); return c; }
  function stack(n, most) {
    var s = document.createElement('span'); s.className = 'pchips';
    colours(n, most || 5).forEach(function (c) { s.appendChild(chip(c)); });
    return s;
  }

  /* Toss the chips for an amount from one spot to another, along a slight arc. */
  function toss(n, from, to, o) {
    if (still || !on() || !from || !to || !(n > 0)) return;
    o = o || {};
    var L = layer(), cs = colours(n, o.most || 7), dx = to.x - from.x, dy = to.y - from.y, far = Math.hypot(dx, dy), lift = Math.min(46, far * 0.22);
    cs.forEach(function (c, i) {
      var e = chip(c), r = function (k) { return (Math.random() - 0.5) * k; }, sx = from.x + r(14), sy = from.y + r(10), ex = to.x + r(16), ey = to.y + r(10), spin = r(500);
      e.classList.add('fly'); L.appendChild(e);
      var at = function (x, y, a, s) { return 'translate(' + x + 'px,' + y + 'px) translate(-50%,-50%) rotate(' + a + 'deg) scale(' + s + ')'; };
      var a = e.animate([
        { transform: at(sx, sy, 0, 0.7), opacity: 0 },
        { transform: at(sx + (ex - sx) * 0.12, sy + (ey - sy) * 0.12 - lift * 0.45, spin * 0.12, 1.05), opacity: 1, offset: 0.12 },
        { transform: at(sx + (ex - sx) * 0.55, sy + (ey - sy) * 0.55 - lift, spin * 0.55, 1.18), offset: 0.5 },
        { transform: at(ex, ey, spin, 1), opacity: 1, offset: 0.9 },
        { transform: at(ex, ey, spin, 0.85), opacity: 0 }
      ], { duration: 380 + Math.min(260, far * 0.6), delay: (o.delay || 0) + i * 38, easing: OUT, fill: 'both' });
      a.onfinish = a.oncancel = function () { e.remove(); };
    });
  }

  /* Bring a real card in from somewhere else on the table, optionally turning it over on the way. */
  function bring(card, from, o) {
    if (still || !on()) return;
    o = o || {};
    var to = box(card), dx = from && to ? from.x - to.x : 0, dy = from && to ? from.y - to.y : 0, rest = getComputedStyle(card).transform;
    if (rest === 'none') rest = '';
    var P = 'perspective(700px) ', turn = o.flip ? 180 : 0, frames = [
      { transform: P + 'translate(' + dx + 'px,' + dy + 'px) rotate(' + (o.spin || 0) + 'deg) scale(' + (o.scale || 1) + ') rotateY(' + turn + 'deg)', opacity: from ? 0 : 1 }];
    if (from) frames.push({ opacity: 1, offset: 0.1 });
    if (o.flip) frames.push({ transform: P + 'translate(0px,' + (from ? 0 : -10) + 'px) rotate(0deg) scale(1.06) rotateY(' + (from ? 180 : 90) + 'deg)', offset: from ? 0.5 : 0.45 });
    frames.push({ transform: P + 'translate(0px,0px) rotate(0deg) scale(1) rotateY(0deg) ' + rest, opacity: 1 });
    if (o.flip) card.classList.add('turning');
    var a = card.animate(frames, { duration: o.ms || 420, delay: o.delay || 0, easing: OUT, fill: 'backwards' });
    a.onfinish = a.oncancel = function () { card.classList.remove('turning'); };
  }
  /* Slide copies of some cards away into the muck. */
  function muck(cards, to) {
    if (still || !on() || !to) return;
    Array.from(cards).forEach(function (c, i) {
      var b = box(c); if (!b) return;
      var e = c.cloneNode(true), w = c.offsetWidth; e.classList.add('fly'); e.style.setProperty('--w', w + 'px'); layer().appendChild(e);
      var t = function (x, y, r, s) { return 'translate(' + x + 'px,' + y + 'px) translate(-50%,-50%) rotate(' + r + 'deg) scale(' + s + ')'; };
      var a = e.animate([{ transform: t(b.x, b.y, 0, 1), opacity: 1 }, { opacity: 0.9, offset: 0.6 }, { transform: t(to.x + i * 8, to.y, 150 + i * 50, 0.6), opacity: 0 }], { duration: 460, delay: i * 50, easing: OUT, fill: 'both' });
      a.onfinish = a.oncancel = function () { e.remove(); };
    });
  }
  function burst(at) { // a little gold when you win
    if (still || !on() || !at) return;
    for (var i = 0; i < 22; i++) {
      var e = document.createElement('i'), a = Math.random() * 6.283, d = 50 + Math.random() * 90, x = at.x + Math.cos(a) * d, y = at.y + Math.sin(a) * d;
      e.className = 'spark'; layer().appendChild(e);
      (function (e) {
        var an = e.animate([{ transform: 'translate(' + at.x + 'px,' + at.y + 'px) scale(1)', opacity: 1 }, { transform: 'translate(' + x + 'px,' + (y - 14) + 'px) scale(.9)', opacity: 1, offset: 0.55 }, { transform: 'translate(' + x + 'px,' + (y + 34) + 'px) scale(.2)', opacity: 0 }], { duration: 900 + Math.random() * 500, easing: OUT, fill: 'both' });
        an.onfinish = function () { e.remove(); };
      })(e);
    }
  }
  function pop(e) { if (on()) e.animate([{ transform: 'scale(.7)' }, { transform: 'scale(1.12)', offset: 0.55 }, { transform: 'scale(1)' }], { duration: 240, easing: 'ease-out' }); }

  /* Roll a number to its new value. */
  function count(e, to, text, delay) {
    if (e._to === to) return;
    var from = e._to, wait = delay || 0, t0 = performance.now() + wait, id = e._run = (e._run || 0) + 1;
    e._to = to;
    if (from === undefined || !on()) { e.textContent = text(to); return; }
    (function step(now) {
      if (e._run !== id) return;
      var f = Math.max(0, Math.min(1, (now - t0) / 420)); f = 1 - Math.pow(1 - f, 3);
      e.textContent = text(Math.round(from + (to - from) * f));
      if (f < 1) requestAnimationFrame(step);
    })(performance.now());
    setTimeout(function () { if (e._run === id) { e._run++; e.textContent = text(to); } }, wait + 600); // even if frames stop coming
  }
  function clear() { layer().textContent = ''; }
  return { on: on, still: function (v) { still = v; }, box: box, stack: stack, toss: toss, bring: bring, muck: muck, burst: burst, pop: pop, count: count, clear: clear };
})();
