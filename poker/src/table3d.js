/* The table in three dimensions.

   It is told what the table looks like now (show) and works out for itself what must have moved:
   chips pushed in, cards dealt, turned over and thrown away. It only ever hears of cards that are
   already face up for you. Names, numbers and buttons stay ordinary parts of the page lying over
   the top, and place() says where they belong.

   var t = Table3D(canvas, {
     space: function () {},   // {w, h, near, far, open, hole: [{x, y, w}, {x, y, w}]} in pixels: the screen, where
                              // the near and far edges of the felt should be, how wide shown cards are, and your two
     place: function (p) {},  // {seats: {key: {x, y, bet, quiet}}, pot, say}: where to put the labels
     landed, slow, lost       // the camera is arriving; it's too much for this phone; the graphics were taken away
   });
   t.show(model)  t.timer(left)  t.enter(secs)  t.hurry()  t.drag(dx, dy)  t.drop()  t.glance(x, y)  t.lap(on)  t.size()  t.play()  t.rest()  t.clear()  t.stop() */
function Table3D(canvas, o) {
  'use strict';
  var T = window.THREE, P = Paint3D(T), TAU = P.TAU, PI = Math.PI, CW = 0.34, CH = CW * 1.42, CR = 0.078, CT = 0.0215; // sizes of a card and a chip; the felt is 2 wide on a phone
  function V(x, y, z) { return new T.Vector3(x || 0, y || 0, z || 0); }
  function Q() { return new T.Quaternion(); }
  var X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
  function spin(axis, a) { return Q().setFromAxisAngle(axis, a); }
  function mix(a, b, f) { return a + (b - a) * f; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function near(a, b, r) { return Math.abs(b - a) < 0.001 ? b : a + (b - a) * (1 - Math.pow(1 - r, pace60)); } // some of the way there: r of it every sixtieth of a second
  function out(f) { return 1 - Math.pow(1 - f, 3); } // gently to a stop
  function both(f) { return f < 0.5 ? 4 * f * f * f : 1 - Math.pow(2 - 2 * f, 3) / 2; } // gently away and to a stop
  function soft(f) { return f * f * (3 - 2 * f); }
  var clock = o.clock || function () { return performance.now() / 1000; }, calm = !!o.calm, rnd = P.dice(99), now = clock(), pace60 = 1, busy = 0, woken = now, jobs = [], level = 0;
  var W = 0, H = 0, L = null, O = null, M = null; // the screen, where things go, the outline, and what was last shown

  var gl = new T.WebGLRenderer({ canvas: canvas, antialias: true, stencil: false, powerPreference: 'high-performance' });
  gl.toneMapping = T.ACESFilmicToneMapping; gl.toneMappingExposure = 1.05; gl.shadowMap.enabled = true; gl.shadowMap.type = 2; gl.shadowMap.autoUpdate = false;
  var scene = new T.Scene(), cam = new T.PerspectiveCamera(56, 1, 0.1, 60); scene.background = new T.Color('#020504'); scene.fog = new T.FogExp2('#020504', 0.034);
  function add(m, cast) { m.castShadow = !!cast; m.receiveShadow = true; scene.add(m); return m; }
  function rid(m) { if (!m) return; m.traverse(function (x) { if (x.geometry && !x.geometry.shared) x.geometry.dispose(); }); scene.remove(m); }

  /* ---------- what things are made of ---------- */
  scene.environment = (function () { // what shiny things reflect: a dim room, the lamp overhead and a few warm lights
    var s = new T.Scene(), put = function (g, tint, k, x, y, z) { var m = new T.Mesh(g, new T.MeshBasicMaterial({ color: new T.Color(tint).multiplyScalar(k), side: 2 })); m.position.set(x, y, z); s.add(m); return m; }, i;
    put(new T.SphereGeometry(30, 24, 12), '#0c1411', 1, 0, 0, 0); put(new T.CylinderGeometry(20, 20, 0.1, 24), '#0d3a28', 0.7, 0, -6, 0); put(new T.PlaneGeometry(4.6, 7), '#ffe2b4', 9, 0, 9, -0.5).rotation.x = PI / 2;
    for (i = 0; i < 9; i++) { var a = i / 9 * TAU + 0.35; put(new T.PlaneGeometry(1.5, 4.6), i % 3 ? '#ffcf96' : '#bfe0d2', i % 3 ? 7 : 2.6, Math.sin(a) * 14, 9.5, Math.cos(a) * 14).lookAt(0, 0, 0); }
    var p = new T.PMREMGenerator(gl), t = p.fromScene(s, 0.02).texture; p.dispose(); return t;
  })();
  var ROOM = scene.environment, SHINE = 0.26; scene.environmentIntensity = SHINE;
  function shiny(m, k) { m.envMap = ROOM; m.envMapIntensity = SHINE * k; return m; } // something that should reflect more or less than the rest
  var wool = P.picture(P.wool(), { data: 1, tile: [5, 5], sharp: 8 }), brass = new T.MeshStandardMaterial({ color: '#e3b866', metalness: 1, roughness: 0.27 }),
    wood = shiny(new T.MeshPhysicalMaterial({ map: P.picture(P.timber(), { tile: [0.55, 2.2], sharp: 8 }), roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.06 }), 0.5),
    leather = new T.MeshStandardMaterial({ color: '#21140c', roughness: 0.44, bumpMap: P.picture(P.hide(), { data: 1, tile: [2.4, 2.4], sharp: 8 }), bumpScale: 1.5 });
  var halo = P.glow([[0, '#fff'], [0.25, 'rgba(255,255,255,.42)'], [0.6, 'rgba(255,255,255,.09)'], [1, 'rgba(255,255,255,0)']]), aura = P.aura();
  function light(map, tint) { return new T.MeshBasicMaterial({ map: map, color: tint, transparent: true, blending: 2, depthWrite: false, opacity: 0, fog: false }); }
  function shader(uniforms, vertex, fragment) { return new T.ShaderMaterial({ uniforms: uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false, blending: 2, side: 2 }); }

  /* ---------- the table, its lamp and the hall around it ---------- */
  /* A line of light runs round the rail. In front of whoever is to act it is bright, and it shortens as their time runs out. */
  var LED = { at: { value: 0 }, span: { value: 0.52 }, left: { value: 1 }, on: { value: 0 }, all: { value: 0 }, len: { value: 1 }, t: { value: 0 }, tint: { value: V(1, 0.72, 0.3) } };
  function led(k, blur, reach) {
    return shader(LED, 'varying vec2 v; void main() { v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      'varying vec2 v; uniform float at, span, left, on, all, len, t; uniform vec3 tint; void main() { float d = abs(mod(v.x - at + len * .5, len) - len * .5), e = span * left;' +
      'float lit = smoothstep(e + ' + blur + ', e - ' + blur + ', d) * on, run = all * (.5 + .5 * sin(v.x * 5. - t * 7.)), f = ' + (reach ? 'pow(1. - clamp(v.y / ' + reach + ', 0., 1.), 2.6)' : '1.') + ';' +
      'gl_FragColor = vec4((tint * (lit * 1.3 + .07) + vec3(1., .78, .36) * run) * f * ' + k + ', 1.); }');
  }
  var table = null, lamp = null, felt = null, strip = led('1.5', '.03'), spill = led('.5', '.22', '.42'), tube = new T.MeshBasicMaterial({ color: new T.Color('#ffbe6a').multiplyScalar(1.7) }),
    bloom = shader({}, 'varying float y; void main() { y = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', 'varying float y; void main() { gl_FragColor = vec4(vec3(1., .74, .36) * pow(1. - min(1., abs(y - .5) * 2.), 3.) * .5, 1.); }');
  function build(a, b) {
    rid(table); rid(lamp); if (felt) { felt.map.dispose(); felt.dispose(); } table = new T.Group(); O = P.outline(a, b, 220); LED.len.value = O.round;
    var ink = P.print(O, L.mark); felt = new T.MeshStandardMaterial({ roughness: 0.97, map: P.picture(ink.c, { data: 1, sharp: 8 }), bumpMap: wool, bumpScale: 0.5 }); wool.repeat.set(5, 5 * b / a);
    felt.onBeforeCompile = function (s) {
      s.uniforms.wool = { value: wool };
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D wool;').replace('#include <map_fragment>',
        'vec3 ink = texture2D(map, vMapUv).rgb; vec2 wp = vMapUv * vec2(' + ink.w.toFixed(3) + ', ' + ink.h.toFixed(3) + '), mid = (vMapUv - vec2(.5, .52)) * 2.;' +
        'float fuzz = texture2D(wool, wp * 1.7).r * .6 + texture2D(wool, wp * .43).r * .4, pool = mix(1.5, .42, smoothstep(0., 1.05, dot(mid, mid)));' +
        'vec3 green = mix(vec3(.007, .078, .044), vec3(.020, .165, .090), fuzz) * (1. - .3 * ink.b) * mix(1., .16, ink.g) * pool; diffuseColor.rgb = mix(green, vec3(.78, .53, .20) * mix(1., pool, .6), ink.r * .66);');
    };
    var put = function (g, m, cast) { var k = new T.Mesh(g, m); k.receiveShadow = true; k.castShadow = !!cast; table.add(k); return k; };
    put(P.top(O, 0.03), felt); put(P.sweep(O, [[[0, -0.01], [0, 0.018]], [[0, 0.018], [0.006, 0.025], [0.018, 0.025], [0.024, 0.018]]]), brass, 1);
    put(P.sweep(O, [[[0.024, 0.016], [0.032, 0.027], [0.048, 0.031], [0.165, 0.031], [0.18, 0.027], [0.187, 0.016]]]), wood, 1);
    put(P.sweep(O, [[[0.183, 0], [0.183, 0.02]].concat(P.bulge(0.305, 0.03, 0.122, 0.105, PI, -0.9, 18), [[0.365, -0.12]])]), leather, 1); put(P.sweep(O, [[[0.365, -0.1], [0.335, -0.16], [0.315, -0.42], [0.2, -0.52]]]), wood, 1);
    put(P.sweep(O, [[[-0.014, 0.008], [-0.001, 0.019]]]), strip); put(P.sweep(O, [[[-0.005, 0.002], [-0.42, 0.002]]]), spill).renderOrder = 1; scene.add(table);
    var R = P.outline(a * 0.92, b * 0.86, 160), y = L.lamp; lamp = new T.Group();
    lamp.add(new T.Mesh(P.sweep(R, [P.bulge(0, y, 0.03, 0.03, 0, TAU, 12)]), tube), new T.Mesh(P.sweep(R, [P.bulge(0, y + 0.055, 0.05, 0.05, PI * 1.02, -0.02, 10)]), brass), new T.Mesh(P.sweep(R, [[[-0.5, y + 0.03], [0.5, y + 0.03]]]), bloom)); scene.add(lamp);
    sun.position.set(0, y + 0.25, L.middle); sun.target.position.set(0, 0, L.middle); sun.power0 = 2.75 * y * y; haze.position.y = y / 2; haze.scale.set(a, y, b * 0.95); DUST.box.value.set(a * 2.3, 2.6, b * 2.2);
  }
  var floor = add(new T.Mesh(new T.PlaneGeometry(60, 60), new T.MeshStandardMaterial({ map: P.picture(P.carpet(), { tile: [26, 26], sharp: 8 }), roughness: 0.85 }))); floor.rotation.x = -PI / 2; floor.position.y = -1.7;
  var hall = new T.MeshBasicMaterial({ map: P.another(), transparent: true, depthWrite: false, fog: false });
  (function () { // the other tables, each under its own lamp
    var at = [], r, k, m, M4 = new T.Matrix4(); for (r = -3; r <= 3; r++) for (k = -4; k <= 3; k++) if (r || k) at.push([r * 6.4, k * 8.2 - 0.4]);
    m = new T.InstancedMesh(new T.PlaneGeometry(4.8, 7.2), hall, at.length);
    at.forEach(function (p, i) { M4.compose(V(p[0], -0.6, p[1]), spin(Y, i * 1.9 % 0.5 - 0.25).multiply(spin(X, -PI / 2)), V(1, 1, 1)); m.setMatrixAt(i, M4); }); m.frustumCulled = false; scene.add(m);
  })();
  var sun = new T.SpotLight('#ffdda8', 30, 0, 0.72, 1, 2), rim = new T.DirectionalLight('#9fd8c6', 0.5); rim.position.set(0.6, 1.5, -4);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.near = 1; sun.shadow.camera.far = 7; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.01; sun.shadow.radius = 4; scene.add(sun, sun.target, rim);
  /* Light hanging in the air, with dust drifting through it. */
  var haze = new T.Mesh(new T.CylinderGeometry(0.75, 1.45, 1, 48, 1, true), shader({}, 'varying float y; varying vec3 n, e; void main() { y = uv.y; vec4 p = modelViewMatrix * vec4(position, 1.); n = normalMatrix * normal; e = -p.xyz; gl_Position = projectionMatrix * p; }',
    'varying float y; varying vec3 n, e; void main() { gl_FragColor = vec4(vec3(1., .82, .52) * .045 * pow(abs(dot(normalize(n), normalize(e))), 2.2) * smoothstep(0., .5, y) * (.35 + .65 * y), 1.); }')); haze.renderOrder = 3; scene.add(haze);
  function motes(n, seed, uniforms, vertex, fragment) {
    var g = new T.BufferGeometry(), p = new Float32Array(n * 3), r = P.dice(seed), m, i; for (i = 0; i < p.length; i++) p[i] = r(); g.setAttribute('position', new T.BufferAttribute(p, 3));
    m = new T.Points(g, shader(uniforms, vertex, fragment)); m.frustumCulled = false; m.renderOrder = 4; scene.add(m); return m;
  }
  var DUST = { t: { value: 0 }, box: { value: V(1, 1, 1) }, px: { value: 2 } };
  motes(90, 3, DUST, 'uniform float t, px; uniform vec3 box; varying float a; void main() { float s = position.x * 7.3 + position.y * 3.1; vec3 w = fract(vec3(position.x + t * .006 * (s - 5.), position.y + t * .008, position.z + sin(t * .05 + s) * .06)), c = (w - vec3(.5, 0., .5)) * box;' +
    'a = (.35 + .65 * sin(t * .8 + s * 9.)) * smoothstep(0., .15, w.y) * smoothstep(1., .6, w.y) * (1. - smoothstep(.6, 1., length(c.xz / box.xz) * 2.)); vec4 p = modelViewMatrix * vec4(c, 1.); gl_PointSize = px * .028 * (.6 + fract(s * 13.)) / -p.z; gl_Position = projectionMatrix * p; }',
    'varying float a; void main() { gl_FragColor = vec4(vec3(1., .86, .6) * max(0., a) * pow(max(0., 1. - length(gl_PointCoord - .5) * 2.), 1.6) * .8, 1.); }');
  /* A puff of gold for whoever wins, and a slow fall of it for the winner of the whole game. */
  var PUFF = { t: { value: 99 }, px: DUST.px, from: { value: V() }, rain: { value: 0 } }, puff = motes(260, 11, PUFF,
    'uniform float t, px, rain; uniform vec3 from; varying float a; varying vec3 c; varying vec2 r; void main() { float s = fract(position.x * 91.7 + position.y * 37.3), h = position.x * 6.283, u = t - s * (rain > .5 ? 3.5 : .12), life = rain > .5 ? 5. : .9 + s * .9; vec3 p;' +
    'if (rain > .5) p = vec3((position.x - .5) * 3. + sin(u * 2. + s * 20.) * .1, 2.6 - u * (.5 + s * .25), (position.z - .5) * 4.); else { float k = (.35 + position.z * .9); p = from + vec3(cos(h) * k, 1.1 + position.y * 1.3, sin(h) * k) * (u - u * u * .22) - vec3(0., 1.15 * u * u, 0.); }' +
    'a = step(0., u) * smoothstep(life, life * .55, u) * step(0., p.y); c = mix(vec3(1., .74, .28), vec3(1., .95, .78), fract(s * 7.)); r = vec2(u * (3. + s * 5.) + s * 9., s); vec4 q = modelViewMatrix * vec4(p, 1.); gl_PointSize = px * .05 * (.5 + fract(s * 13.)) / -q.z; gl_Position = projectionMatrix * q; }',
    'varying float a; varying vec3 c; varying vec2 r; void main() { vec2 p = gl_PointCoord - .5; p = mat2(cos(r.x), -sin(r.x), sin(r.x), cos(r.x)) * p; float w = abs(cos(r.x * 1.7)); if (abs(p.x) > .36 * w + .03 || abs(p.y) > .2 || a < .02) discard; gl_FragColor = vec4(c * a * (.45 + .9 * w), 1.); }'); puff.visible = false;
  function gold(at, rain) { if (calm) return; PUFF.from.value.copy(at); PUFF.rain.value = rain ? 1 : 0; puff.t0 = now; puff.visible = true; stir(rain ? 9 : 2); }

  /* ---------- players: lacquered pieces with a gold collar ---------- */
  var figs = {}, body = new T.LatheGeometry([0, 0, 168, 0, 178, 12, 178, 35, 166, 55, 150, 70, 128, 115, 103, 175, 83, 235, 72, 285, 70, 300, 62, 330, 62, 335, 85, 350, 108, 375, 121, 408, 126, 445, 121, 482, 107, 517, 83, 547, 50, 567, 20, 575, 0, 576].reduce(function (a, v, i, all) { if (i % 2) a.push(new T.Vector2(all[i - 1] / 1000, v / 1000)); return a; }, []), 48),
    collar = new T.TorusGeometry(0.083, 0.0145, 12, 40), foot = new T.TorusGeometry(0.174, 0.008, 8, 48), disc = new T.PlaneGeometry(1, 1); body.shared = collar.shared = foot.shared = disc.shared = true;
  function figure(tint) {
    var g = new T.Group(), m = shiny(new T.MeshPhysicalMaterial({ color: tint, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.05 }), 1), c = new T.Mesh(collar, brass), f = new T.Mesh(foot, brass), s = new T.Mesh(disc, light(halo, '#ffc45e'));
    c.rotation.x = f.rotation.x = PI / 2; c.position.y = 0.302; f.position.y = 0.02; [new T.Mesh(body, m), c, f].forEach(function (x) { x.castShadow = x.receiveShadow = true; g.add(x); }); s.rotation.x = -PI / 2; s.position.y = 0.012; s.scale.setScalar(0.95); g.add(s);
    scene.add(g); return { g: g, m: m, tint: new T.Color(tint), halo: s, dim: 0, lean: 0, fall: 0, glow: 0, hop: -9, to: { dim: 0, lean: 0, fall: 0, glow: 0 } };
  }
  function moveFigure(f) {
    var h = clamp((now - f.hop) / 0.9, 0, 1), up = h > 0 && h < 1 ? Math.abs(Math.sin(h * TAU)) * 0.16 * (1 - h * 0.5) : 0, t = f.to, was = f.lean + f.fall + f.g.position.x + f.g.position.z, r = calm ? 1 : 0.09;
    f.dim = near(f.dim, t.dim, r); f.lean = near(f.lean, t.lean, r); f.fall = near(f.fall, t.fall, r); f.glow = near(f.glow, t.glow, r); f.m.color.copy(f.tint).multiplyScalar(1 - f.dim * 0.8); shiny(f.m, 1 - f.dim * 0.7); f.halo.material.opacity = f.glow * 0.55;
    f.g.scale.setScalar(L.tall ? 1 : 0.78); f.g.position.set(near(f.g.position.x, f.x, r), f.y + up + f.fall * 0.1, near(f.g.position.z, f.z, r)); f.g.rotation.set(f.lean + f.fall * 1.5, f.yaw, 0, 'YXZ'); return up > 0 || was !== f.lean + f.fall + f.g.position.x + f.g.position.z;
  }

  /* ---------- chips ---------- */
  /* Each chip belongs to a heap: s and a seat's key for what they have, b for their bet, p for the pot. */
  var chips = [], heaps = {}, kinds = [], MOST = 170, chipShape = P.chip(CR, CT, 36), HEX = [[0, 0]], RED = [1, 0.3, 0.16], AMBER = [1, 0.72, 0.3]; chipShape.shared = true;
  (function () { for (var r = 1; r < 4; r++) for (var i = 0; i < 6; i++) for (var k = 0; k < r; k++) { var a = i / 6 * TAU, b = (i + 1) / 6 * TAU, f = k / r; HEX.push([r * mix(Math.cos(a), Math.cos(b), f), r * mix(Math.sin(a), Math.sin(b), f)]); } })();
  function kind(d) { // one kind of chip is drawn all at once, however many there are
    if (kinds[d]) return; var m = kinds[d] = add(new T.InstancedMesh(chipShape, new T.MeshStandardMaterial({ map: P.chipFace(d), roughness: 0.5 }), MOST), 1); m.frustumCulled = false; m.count = 0;
  }
  function heap(key) { return heaps[key] || (heaps[key] = { key: key, c: [] }); }
  function spotOf(h) { // where a heap stands, which way its columns run, how high they go and how big the chips are drawn
    var k = h.key[0], s = k === 'p' ? null : L.at[h.key.slice(1)]; if (!s) return { x: L.potx, z: L.pot, ax: 1, az: 0, bx: 0, bz: 1, high: 7, size: 0.95 };
    return k === 's' ? { x: s.sx, z: s.sz, ax: s.tx, az: s.tz, bx: -s.nx, bz: -s.nz, high: s.me ? 7 : 8, size: s.me ? (L.tall ? 1 : 0.8) : L.chip } : { x: s.bx, z: s.bz, ax: 1, az: 0, bx: 0, bz: 1, high: 6, size: L.crowd ? 0.84 : 0.92 };
  }
  function arrange(h) { // the same kind goes together, in columns
    var s = spotOf(h), cols = 0, by = {}, w = CR * 2.07 * s.size;
    h.c.forEach(function (c) { var k = by[c.d]; if (!k || k.n >= s.high) k = by[c.d] = { n: 0, i: cols++ }; var p = HEX[k.i % HEX.length]; c.home = { x: s.x + (s.ax * p[0] + s.bx * p[1]) * w + c.jx, y: CT * s.size * (k.n++ + 0.5) + 0.001, z: s.z + (s.az * p[0] + s.bz * p[1]) * w + c.jz, s: s.size }; });
  }
  function newChip(d, x, y, z, s) { kind(d); var c = { d: d, x: x, y: y, z: z, s: s, ry: rnd() * TAU, jx: (rnd() - 0.5) * 0.012, jz: (rnd() - 0.5) * 0.012, tilt: 0 }; chips.push(c); return c; }
  function send(c, secs, wait, lift) { c.from = { x: c.x, y: c.y, z: c.z, s: c.s, ry: c.ry }; c.t0 = now + (wait || 0); c.dur = calm ? 0.001 : secs; c.lift = lift || 0; c.turn = lift ? (rnd() - 0.5) * 5 : 0; c.going = true; stir(c.t0 - now + secs); }
  function home(c) { c.x = c.home.x; c.y = c.home.y; c.z = c.home.z; c.s = c.home.s; c.going = false; }
  function settle(h, secs, wait) { arrange(h); h.c.forEach(function (c) { if (!c.going && Math.abs(c.x - c.home.x) + Math.abs(c.y - c.home.y) + Math.abs(c.z - c.home.z) > 1e-4) send(c, secs || 0.22, wait); }); }
  function makeUp(h, n, want, snap) { // have a heap show exactly this amount, changing as little as it can
    var need = n > 0 ? P.change(n, want, P.smallest(n, L.small)) : [], have = h.c, s = spotOf(h); h.c = [];
    need.forEach(function (d) { var i = have.findIndex(function (c) { return c.d === d; }), c; if (i >= 0) c = have.splice(i, 1)[0]; else { c = newChip(d, s.x, 0, s.z, 0.01); c.fresh = true; } h.c.push(c); });
    have.forEach(function (c) { c.home = { x: c.x, y: c.y, z: c.z, s: 0.01 }; c.gone = true; send(c, 0.16); }); arrange(h);
    if (snap) h.c.forEach(home); h.c.forEach(function (c) { if (c.fresh && !snap) { home(c); c.y += 0.12; c.s = 0.01; send(c, 0.22); } c.fresh = false; }); if (!snap) settle(h);
  }
  function pass(from, to, list, wait, secs, gap) { // these chips move from one heap to the other
    list.forEach(function (c) { var i = from.c.indexOf(c); if (i >= 0) from.c.splice(i, 1); to.c.push(c); }); arrange(to);
    list.forEach(function (c, i) { var far = Math.hypot(c.home.x - c.x, c.home.z - c.z); send(c, secs + far * 0.07, wait + i * gap, 0.1 + far * 0.15); }); return wait + list.length * gap + secs;
  }
  function pay(from, to, n, wait) { // chips worth n, picked from what's there, or changed for it
    var s = spotOf(from), high = 0, list; from.c.forEach(function (c) { high = Math.max(high, c.y); });
    list = P.change(n, 4, P.smallest(n, L.small)).map(function (d) { for (var i = from.c.length - 1; i >= 0; i--) if (from.c[i].d === d) return from.c.splice(i, 1)[0]; return newChip(d, s.x, high + 0.04, s.z, s.size); });
    settle(from, 0.2, wait + 0.1); return pass(from, to, list, wait, 0.42, 0.045);
  }
  var m4 = new T.Matrix4(), v1 = V(), v2 = V(), v3 = V(), q1 = Q(), q2 = Q(), TIP = V(0.8, 0, 0.6);
  function moveChips() {
    var n = [0, 0, 0, 0, 0, 0, 0], live = false, i, c;
    for (i = chips.length - 1; i >= 0; i--) {
      c = chips[i]; if (!c.going) continue; live = true; if (now < c.t0) continue;
      var f = clamp((now - c.t0) / c.dur, 0, 1), e = soft(f), a = c.from, b = c.home; c.x = mix(a.x, b.x, e); c.z = mix(a.z, b.z, e); c.y = mix(a.y, b.y, f * f) + c.lift * 4 * f * (1 - f); c.s = mix(a.s, b.s, e); c.ry = a.ry + c.turn * e; c.tilt = c.lift ? Math.sin(f * PI) * 0.35 : 0;
      if (f === 1) { c.going = false; if (c.gone) chips.splice(i, 1); }
    }
    for (i = 0; i < chips.length; i++) { c = chips[i]; if (n[c.d] >= MOST) continue; q1.setFromAxisAngle(Y, c.ry); if (c.tilt) q1.premultiply(q2.setFromAxisAngle(TIP, c.tilt)); kinds[c.d].setMatrixAt(n[c.d]++, m4.compose(v1.set(c.x, c.y, c.z), q1, v2.setScalar(c.s))); }
    kinds.forEach(function (m, d) { m.count = n[d]; m.instanceMatrix.needsUpdate = true; }); return live;
  }

  /* ---------- cards ---------- */
  /* Kept by where they belong: b0 to b4 on the board, m0 and m1 yours, c, a seat's key and 0 or 1 everyone else's. */
  var cards = {}, leaving = [], faces = {}, cardShape = P.card(CW, CH), FLAT = spin(X, -PI / 2), OVER = spin(Y, PI), back = P.back(), rear = new T.MeshStandardMaterial({ map: back.map, metalnessMap: back.foil, roughnessMap: back.foil, metalness: 1, roughness: 1 }); cardShape.shared = true;
  function front(c) {
    if (c === null) return rear; var f = faces[c] || (faces[c] = P.face(Engine.rankOf(c), Engine.suitOf(c)));
    return new T.MeshStandardMaterial({ map: f.map, metalnessMap: f.foil, roughnessMap: f.foil, metalness: 1, roughness: 1, emissiveMap: f.map, emissive: '#ffffff', emissiveIntensity: 0 });
  }
  function lying(x, z, yaw, up, y, s) { var q = spin(Y, yaw).multiply(FLAT); return { p: V(x, (y || 0) + 0.003, z), q: up ? q : q.multiply(OVER), s: s || 1 }; }
  function newCard(c, own) { var m = add(new T.Mesh(own ? P.card(CW, CH) : cardShape, [front(c), rear]), 1); return { m: m, face: c, own: own, pose: null, light: 0, lit: 0, shade: 1, dim: 1, hot: false, glow: 0 }; }
  function turnUp(k, c) { if (k.face === c) return; if (k.face !== null) k.m.material[0].dispose(); k.face = c; k.m.material = [front(c), rear]; }
  /* Start a card on its way to a pose, or to a function giving one that may itself keep moving. */
  function put(k, to, x) {
    x = x || {}; k.from = k.pose && { p: k.pose.p.clone(), q: k.pose.q.clone(), s: k.pose.s }; k.to = to; k.t0 = now + (calm ? 0 : x.wait || 0); k.dur = calm || x.snap ? 0.001 : x.secs || 0.45; k.lift = x.lift || 0; k.whirl = x.whirl || 0; k.bend = x.bend || 0; k.ease = x.ease || out; k.going = true; stir(k.t0 - now + k.dur);
  }
  function moveCard(k) {
    var to = typeof k.to === 'function' ? k.to() : k.to, f = clamp((now - k.t0) / k.dur, 0, 1), m = k.m, r = calm ? 1 : 0.18, a = m.material[0];
    if (!k.from) k.from = to;
    if (f === 1) k.pose = to; else {
      var e = k.ease(f), q = Q().slerpQuaternions(k.from.q, to.q, e), p = V().lerpVectors(k.from.p, to.p, e); p.y += k.lift * 4 * e * (1 - e); if (k.whirl) q.multiply(spin(Z, k.whirl * (1 - e))); k.pose = { p: p, q: q, s: mix(k.from.s, to.s, e) };
    }
    m.visible = !(k.hidden && now < k.t0); m.position.copy(k.pose.p); m.quaternion.copy(k.pose.q); m.scale.setScalar(k.pose.s); if (k.own) P.curl(m.geometry, f < 1 ? k.bend * Math.sin(PI * f) : 0);
    k.lit = near(k.lit, k.light, r); k.dim = near(k.dim, k.shade, r); k.glow = near(k.glow, k.hot ? 1 : 0, r * 0.6); if (a !== rear) { a.emissiveIntensity = k.lit * k.dim; a.color.setScalar(k.dim); }
    if (k.glow && !k.aura) { k.aura = new T.Mesh(disc, light(aura, '#ffb93e')); k.aura.scale.set(CW * 1.34, CH * 1.24, 1); k.aura.position.z = -0.004; m.add(k.aura); } if (k.aura) k.aura.material.opacity = k.glow * (0.85 + 0.15 * Math.sin(now * 3.4));
    k.going = f < 1; return f < 1 || k.lit !== k.light || k.dim !== k.shade;
  }
  function drop(k) { scene.remove(k.m); if (k.own) k.m.geometry.dispose(); if (k.face !== null) k.m.material[0].dispose(); }
  function away(key, to, x) { var k = cards[key]; if (!k) return; delete cards[key]; k.hot = false; k.light = 0; k.shade = 1; put(k, to, x); k.end = k.t0 + k.dur; leaving.push(k); }
  /* the rest of the pack, and the button that says whose deal it is */
  var pack = add(new T.Mesh(cardShape, [rear, rear]), 1), puck = (function () {
    var c = P.paper(128, 128), g = c.getContext('2d'); g.fillStyle = '#fbf6ea'; g.fillRect(0, 0, 128, 128); g.strokeStyle = '#c69a45'; g.lineWidth = 5; g.beginPath(); g.arc(64, 64, 53, 0, TAU); g.stroke(); g.fillStyle = '#221d18'; g.font = '700 74px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('D', 64, 68);
    var s = new T.MeshStandardMaterial({ color: '#fbf6ea', roughness: 0.3 }); return add(new T.Mesh(new T.CylinderGeometry(0.084, 0.084, 0.026, 40), [s, new T.MeshStandardMaterial({ map: P.picture(c, { sharp: 8 }), roughness: 0.3 }), s]), 1);
  })(); pack.scale.set(0.68, 0.68, 20);

  /* ---------- where everything goes ---------- */
  /* Seats clockwise from your left on a tall screen: which side, and how far along. -1 is the far end and 1 is yours. */
  var TALL = [[], [], [[0, -1]], [[-1, -0.66], [1, -0.66]], [[-1, 0.16], [0, -1], [1, 0.16]], [[-1, 0.16], [-1, -0.66], [1, -0.66], [1, 0.16]], [[-1, 0.16], [-1, -0.62], [0, -1], [1, -0.62], [1, 0.16]],
    [[-1, 0.42], [-1, 0.06], [-1, -0.66], [1, -0.66], [1, 0.06], [1, 0.42]], [[-1, 0.42], [-1, 0.06], [-1, -0.62], [0, -1], [1, -0.62], [1, 0.06], [1, 0.42]]];
  function edge(side, z, n, i) { // a point on the edge of the felt
    var N = O.length - 1, best = null, k, lo = 0; if (!i) return O[0]; if (!L.tall) { while (O[lo].z > O.b * 0.42) lo++; return O[Math.round(n === 2 ? N / 2 : lo + (N - 2 * lo) * (n < 5 ? 0.16 + 0.68 * (i - 1) / (n - 2) : (i - 1) / (n - 2)))]; }
    if (!side) return O[N / 2]; for (k = 0; k < N; k++) if (O[k].x * side > 0.01 && (!best || Math.abs(O[k].z - z) < Math.abs(best.z - z))) best = O[k]; return best;
  }
  /* For each seat: f the player, c their cards, s their chips, b their bet, d the pack and q the button. */
  function seats(list) {
    L.at = {}; L.order = list; L.crowd = list.length > 6; L.chip = L.crowd ? 0.76 : 0.86; if (L.b < 2.1 && L.tall) L.chip -= 0.08; var n = list.length, b = L.b, one = Math.max(b * (L.crowd ? 0.06 : 0.16), L.board + 0.53 + L.chip * 0.4);
    list.forEach(function (k, i) {
      var w = (L.tall && TALL[n][i - 1]) || [0, 0], e = edge(w[0], w[1] < -0.5 ? w[1] * b : w[1] < 0.3 ? one : Math.max(b * 0.42, one + 0.62), n, i), d = e.x < -0.15 ? -1 : e.x > 0.15 ? 1 : 0, s = L.at[k] = { me: !i, nx: e.nx, nz: e.nz, tx: -e.nz, tz: e.nx, u: e.u, y: 0.118, yaw: Math.atan2(-e.nx, -e.nz) };
      var set = function (q, x, z) { s[q + 'x'] = x; s[q + 'z'] = z; }, inn = function (q, far, by) { set(q, e.x - e.nx * far + s.tx * by, e.z - e.nz * far + s.tz * by); }, px = function (q, x, y) { var g = ground(x, y); set(q, g[0], g[1]); };
      if (!i && L.tall) { set('c', -0.5, b - 0.42); set('s', 0.17, b - 0.56); set('b', L.crowd ? 0.06 : -0.02, b - 1.12); set('d', 0.42, b - 0.86); set('q', 0.66, b - 0.86); set('f', L.crowd ? Math.max(-0.52, (115 - W / 2) * (L.dist - (b - 0.86 - L.tz) * Math.cos(L.pitch)) / L.px) : -0.52, b - 0.86); s.y = 0; }
      else if (!i) { var r = L.hole[0], h = r.w * 0.71, x = r.x - r.w / 2; s.y = 0; px('c', x + r.w, r.y); px('s', x - r.w * 0.72, r.y + h * 0.2); px('f', x - r.w * 1.75 - 36, r.y - 12); px('b', L.low ? x - 14 : x + r.w, r.y - h - (L.low ? 16 : 52)); px('d', x - r.w * 2.4, r.y - h * 1.1); px('q', x - r.w * 1.5, r.y - h * 1.15); }
      else if (L.tall && Math.abs(e.nx) > 0.8) { s.y = 0.031; set('f', d * (e.z > 0.8 ? 1.04 : 1.1), e.z); set('c', d * 0.62, e.z + 0.03); set('s', d * 0.72, e.z - 0.33); set('b', d * 0.3, Math.min(e.z + 0.02, b - 1.14)); set('d', d * 0.74, e.z + 0.46); set('q', d * 0.51, e.z + (L.crowd ? 0.34 : 0.5)); }
      else if (L.tall) { inn('f', -0.26, 0); inn('c', 0.46, 0); inn('s', 0.36, 0.34 * (d || 1)); inn('b', 0.86, 0); inn('d', 0.42, -0.34 * (d || 1)); inn('q', 0.64, -0.36 * (d || 1)); }
      else { inn('f', -0.24, 0); inn('c', 0.34, 0); inn('s', 0.3, 0.31 * (d || 1)); inn('b', 0.62, 0); inn('d', 0.32, -0.34 * (d || 1)); inn('q', 0.5, -0.3 * (d || 1)); }
    });
  }
  function ground(x, y) { // the point on the felt behind this pixel
    var c = Math.cos(L.pitch), s = Math.sin(L.pitch), u = (H / 2 - y) / L.px, t = s * L.dist / (s - u * c); return [(x - W / 2) / L.px * t, L.tz + c * L.dist - (u * s + c) * t, t];
  }
  function theirs(k, j) { var s = L.at[k], a = (j - 0.5) * 0.115; return lying(s.cx + s.tx * a, s.cz + s.tz * a, s.yaw + PI + (j ? -0.09 : 0.09), false, j * 0.004, 0.6); }
  function facing(x, y, far, wide, tip) { // a card held up to the screen at this pixel, this many pixels wide
    var u = L.px / far; return { p: V((x - W / 2) / u, (H / 2 - y) / u, -far).applyMatrix4(cam.matrixWorld), q: cam.quaternion.clone().multiply(tip), s: wide / (u * CW) };
  }
  function stood(k, j) { // everyone else's, when they're shown: standing just above the name
    return function () { var p = label(L.at[k]), w = L.open; return facing(clamp(p[0], w * 1.05 + 4, W - w * 1.05 - 4) + (j - 0.5) * w * 1.05, p[1] - w * 0.58, p[2] - 0.35 - j * 0.004, w, spin(Z, j ? -0.05 : 0.05)); };
  }
  function held(j, low) { // yours, in front of you
    return function () {
      var r = L.hole[j], a = calm ? 0 : now; return facing(r.x, r.y + (low ? r.w * 0.14 : 0), L.arm - j * 0.01, r.w, spin(X, -0.1 + Math.sin(a * 0.7 + j) * 0.03).multiply(spin(Y, 0.06 + Math.sin(a * 0.53 + j * 0.6) * 0.06)).multiply(spin(Z, j ? -0.07 : 0.07)));
    };
  }
  function slot(i) { return lying((i - 2) * (CW + 0.028), L.board, 0, true); }
  function fromPack() { var s = M && L.at[M.btn]; return lying(s ? s.dx : L.potx, s ? s.dz : L.pot, rnd() * 0.4, false, 0.08, 0.6); }
  function muck() { return lying((L.tall ? -0.42 : -1.22) + rnd() * 0.16, (L.tall ? L.pot : L.board + 0.26) + rnd() * 0.14, rnd() * 3, false, 0.002 + rnd() * 0.01, 0.55); }

  /* The shape of the table and where to stand, from the space there is. */
  function size() {
    var z = o.space(), was = L, tall = z.w < z.h * 0.9, k, d = 5, tz = 0.1, b = tall ? 2 : z.h < 560 ? 1 : 1.35, y; W = z.w; H = z.h; if (!W || !H) return;
    cam.aspect = W / H; cam.fov = tall ? 58 : 40; cam.updateProjectionMatrix();
    L = { tall: tall, px: H / 2 / Math.tan(cam.fov * PI / 360), pitch: (tall ? 46 : 40) * PI / 180, low: !tall && H < 560, a: 1, small: was ? was.small : 5, hole: z.hole, open: z.open, lamp: 3.7, middle: tall ? -0.1 : 0 };
    y = function (at) { return H / 2 + L.px * (at - tz) * Math.sin(L.pitch) / (d - (at - tz) * Math.cos(L.pitch)); };
    for (k = 0; k < 90; k++) { // the near and far edges where they were asked for; on a tall screen the sides of the rail just fit, and the table is as long as that leaves room for
      if (tall) { d = L.px * 1.25 / (W / 2) + 0.4 * Math.cos(L.pitch); b = clamp(b + (z.near - z.far - y(b) + y(-b)) * 0.5 * d / L.px, 1.1, 3); } else d = clamp(d * (1 + 0.6 * ((y(b) - y(-b)) / (z.near - z.far) - 1)), 2, 14);
      tz += ((y(b) + y(-b)) / 2 - (z.near + z.far) / 2) * 0.6 * d / L.px;
    }
    L.b = b; L.dist = d; L.tz = tz; L.potx = 0; k = L.hole[0]; L.arm = Math.min(2.3, ground(k.x, k.y + k.w * 0.75)[2] * 0.72); // how far off you hold your cards: never so far that they'd go into the table
    if (tall) { L.board = -b * 0.235; L.pot = L.board + 0.56; L.say = L.pot + 0.43; L.mark = L.pot + 0.02; }
    else { // between the far edge and the top of your cards
      L.a = clamp(W * 0.49 * d / L.px - 0.3, 1.1, 2.3 * b); L.mark = 0.1; var top = k.y - k.w * 0.71, down = function (f) { return ground(W / 2, z.far + (top - z.far) * f)[1]; }, g = ground(W / 2 + 150, k.y - 28);
      L.board = down(L.low ? 0.52 : 0.55); if (L.low) { L.potx = g[0]; L.pot = g[1]; L.say = down(0.9); } else { L.pot = down(0.86); L.say = down(0.24); }
    }
    sharpen(); build(L.a, b);
    if (was && was.order) { seats(was.order); var m = M; M = null; if (m) show(m); }
    shadow = 3; stir(0.5);
  }

  function sharpen() { gl.setPixelRatio(o.ratio || Math.max(1, Math.min(window.devicePixelRatio || 1, [2, 1.5, 1.1][level], Math.sqrt(3.2e6 / (W * H))))); gl.setSize(W, H, false); DUST.px.value = L.px * gl.getPixelRatio(); }

  /* ---------- the camera ---------- */
  var fly = null, look = { x: 0, y: 0, tx: 0, ty: 0, gx: 0, gy: 0, held: false }, mood = { now: 0, to: 0 }, round = { on: false, a: 0, k: 0 };
  function stand(sway) { // sway: breathing a little, which the labels don't follow
    var k = calm || !sway ? 0 : 1, yaw = look.x + round.a * round.k + k * Math.sin(now * 0.23) * 0.011, p = L.pitch + look.y + k * Math.sin(now * 0.31 + 1) * 0.005 - mood.now * 0.07 - round.k * 0.12, d = L.dist * (1 - mood.now * 0.07 + round.k * 0.1), tz = mix(mix(L.tz, L.board, mood.now * 0.4), 0, round.k);
    if (fly) { var f = clamp((now - fly.t0) / fly.secs, 0, 1), g = soft(clamp((f - 0.28) / 0.72, 0, 1)); p = mix(1.553, p, g); d = mix(L.dist * fly.far, d, both(f)); yaw = mix(fly.yaw, yaw, soft(f)); tz = mix(L.middle, tz, g); }
    p = clamp(p, 0.2, 1.555); hall.color.setScalar(mix(0.2, 0.8, soft(clamp((p - 0.9) / 0.6, 0, 1)))); cam.position.set(Math.sin(yaw) * Math.cos(p) * d, Math.sin(p) * d, tz + Math.cos(yaw) * Math.cos(p) * d); cam.lookAt(0, 0, tz); cam.updateMatrixWorld();
  }
  function seen(x, y, z) { v3.set(x, y, z).applyMatrix4(cam.matrixWorldInverse); var d = -v3.z, u = L.px / d; return [W / 2 + v3.x * u, H / 2 - v3.y * u, d]; } // across, down, and how far off
  function label(s) { return seen(s.fx, s.y, s.fz + (s.me ? 0 : 0.1)); } // the top of a name
  function tellPage() {
    var p = { seats: {}, pot: seen(L.potx, 0, L.pot + 0.16), say: seen(0, 0, L.say) };
    L.order.forEach(function (k) { var s = L.at[k], a = label(s); if (s.me && L.tall) a[1] = Math.min(a[1], L.hole[0].y - L.hole[0].w * 0.71 - 43); p.seats[k] = { x: a[0], y: a[1], bet: seen(s.bx, 0, s.bz + CR * 1.5), quiet: seen(s.cx, 0, s.cz) }; }); o.place(p);
  }

  /* ---------- what the table looks like now ---------- */
  /* m: {hand, start, small, btn, turn, pot, board, hot, win, mine, folded, drama,
         seats: [{k, tint, stack, bet, cards, order, turn, won, folded, out, gone}]}, you first.
     k and btn are seats' keys. pot leaves out the bets still in front of people. */
  function show(m) {
    now = clock(); if (!L) { M = m; return; } var was = M, keys = m.seats.map(function (s) { return s.k; }), snap = !was || keys.join() !== L.order.join(), old = {}, pot = heap('p'), i, j; M = m; L.small = m.small; if (snap) { if (!L.order || keys.join() !== L.order.join()) seats(keys); }
    Object.keys(figs).forEach(function (k) { if (L.at[k]) return; scene.remove(figs[k].g); figs[k].m.dispose(); delete figs[k]; ['s' + k, 'b' + k].forEach(function (h) { if (heaps[h]) heaps[h].c.forEach(function (c) { chips.splice(chips.indexOf(c), 1); }); delete heaps[h]; }); });
    if (snap) { Object.keys(cards).forEach(function (k) { drop(cards[k]); delete cards[k]; }); m.seats.forEach(function (s) { makeUp(heap('s' + s.k), s.stack, plenty(s), true); makeUp(heap('b' + s.k), s.bet, 4, true); }); makeUp(pot, m.pot, 6 + m.pot / m.start * 20, true); }
    else { was.seats.forEach(function (s) { old[s.k] = s; }); if (was.hand !== m.hand) Object.keys(cards).forEach(function (k) { away(k, fromPack(), { secs: 0.4, lift: 0.1, wait: rnd() * 0.12 }); }); moveMoney(m, old, pot); }
    showBoard(m, was, snap); m.seats.forEach(function (s, i) { if (i) { showTheirs(m, s, i, snap); showPlayer(s, snap); } }); showMine(m, snap);
    var b = L.at[m.btn]; puck.visible = !!b; pack.visible = !!b && !L.crowd; if (b) { pack.to = V(b.dx, 0.0355, b.dz); puck.to = V(b.qx, 0.014, b.qz); pack.quaternion.copy(spin(Y, b.yaw + 0.12).multiply(FLAT)); if (snap) { pack.position.copy(pack.to); puck.position.copy(puck.to); } }
    b = L.at[m.turn]; if (b) LED.at.value = b.u; mood.led = b ? 1 : 0; mood.all = m.win.length ? 0.45 : 0; mood.to = m.drama ? 1 : 0; if (snap) { LED.on.value = mood.led; mood.now = mood.to; }
    stir(0.8);
  }
  function plenty(s) { return clamp((7 + 11 * Math.sqrt(s.stack / Math.max(1, M.start))) * (L.crowd && !L.at[s.k].me ? 0.7 : 1), 3, 34); } // how many chips look right for what somebody has
  function moveMoney(m, old, pot) {
    var wait = 0, swept = [], gains = [], total = 0;
    m.seats.forEach(function (s) {
      var p = old[s.k], up = Math.max(0, s.bet - p.bet), gone = p.stack - s.stack - up; if (up) pay(heap('s' + s.k), heap('b' + s.k), up, 0);
      if (gone > 0) { pay(heap('s' + s.k), pot, gone, 0); wait = 0.25; } if (s.bet < p.bet) swept.push(heap('b' + s.k)); if (gone + up < 0) { gains.push([s.k, -gone - up]); total -= gone + up; }
    });
    swept.forEach(function (h) { pass(h, pot, h.c.slice(), wait, 0.5, 0.02); }); if (swept.length) wait += 0.6;
    if (gains.length && pot.c.length && !m.pot) { // the pot goes to whoever won it
      var all = pot.c.slice(), i = 0; wait += 0.1; gains.forEach(function (g, j) { var n = j === gains.length - 1 ? all.length : i + Math.round(all.length * g[1] / total); pass(pot, heap('s' + g[0]), all.slice(i, n), wait, 0.62, 0.018); i = n; }); wait += 0.9;
      gains.forEach(function (g) { if (m.win.some(function (w) { return w[0] === g[0]; })) later(wait - 0.35, function () { var s = L.at[g[0]]; if (s && !s.me) { figs[g[0]].hop = now; gold(V(s.fx, 0.35, s.fz)); } else if (s) gold(V(s.sx, 0.25, s.sz)); }); });
    } else if (!m.pot && pot.c.length && !swept.length) makeUp(pot, 0, 0);
    if (pot.c.length > 60) later(wait, function () { makeUp(pot, M.pot, 42); });
    m.seats.forEach(function (s) { if (old[s.k].stack !== s.stack) later(wait + (gains.length ? 0.1 : 0.55), function () { var q = M && M.seats.filter(function (x) { return x.k === s.k; })[0]; if (q) makeUp(heap('s' + q.k), q.stack, plenty(q)); }); });
  }
  function rate(k, m) { k.hot = m.hot.length > 0 && m.hot.indexOf(k.face) >= 0; k.shade = m.hot.length && k.face !== null && !k.hot ? 0.36 : 1; } // the five that won shine, and the rest step back
  function showBoard(m, was, snap) {
    var had = snap ? 9 : m.board.filter(function (c, i) { return cards['b' + i]; }).length;
    m.board.forEach(function (c, i) {
      var k = cards['b' + i]; if (!k) { k = cards['b' + i] = newCard(c); if (snap) put(k, slot(i), { snap: 1 }); else { k.pose = fromPack(); k.hidden = true; put(k, slot(i), { wait: (i - had) * 0.12, secs: m.drama ? 1 : 0.72, lift: m.drama ? 0.55 : 0.3, whirl: -1.5 }); } }
      rate(k, m); k.light = m.hot.length ? (k.hot ? 0.2 : 0) : 0.05; if (k.hot !== !!k.up) { k.up = k.hot; var p = slot(i); if (k.up) { p.p.y += 0.07; p.p.z += 0.03; p.q.premultiply(spin(X, 0.22)); } put(k, p, { secs: 0.5, wait: i * 0.05 }); }
    });
  }
  function dealt(order, j, n) { return (j * n + order) * Math.min(0.075, 0.76 / (2 * n)); } // when each card leaves the pack
  function showTheirs(m, s, pos, snap) {
    for (var j = 0; j < 2; j++) {
      var key = 'c' + s.k + j, k = cards[key], c = s.cards && s.cards[j]; if (!s.cards) { away(key, s.folded ? muck() : fromPack(), { secs: 0.5, lift: 0.12, whirl: 2 + rnd() * 3, wait: j * 0.05 }); continue; }
      if (!k) { k = cards[key] = newCard(null); if (snap || c !== null) k.pose = theirs(s.k, j); else { k.pose = fromPack(); k.hidden = true; } put(k, theirs(s.k, j), { snap: snap || c !== null, wait: dealt(s.order, j, m.dealt), secs: 0.5, whirl: 4, lift: 0.07 }); }
      if (c !== null && !k.up) { k.up = true; turnUp(k, c); put(k, stood(s.k, j), { secs: 0.75, snap: snap, wait: j * 0.1, lift: 0.1, ease: both }); } rate(k, m); k.light = k.up ? (k.hot || !m.hot.length ? 0.55 : 0.3) : 0;
    }
  }
  function showMine(m, snap) {
    for (var j = 0; j < 2; j++) {
      var key = 'm' + j, k = cards[key], c = m.mine && m.mine[j], s = L.at[m.seats[0].k], land = fly ? fly.t0 + fly.secs * 0.66 - now : 0; if (!m.mine) { away(key, muck(), { secs: 0.55, lift: 0.2, wait: j * 0.06 }); continue; }
      if (!k) { k = cards[key] = newCard(null, true); var rest = lying(s.cx + (j - 0.5) * 0.36, s.cz, j ? -0.07 : 0.07, false, j * 0.003, 0.9); if (snap) k.pose = rest; else { k.pose = fromPack(); k.hidden = true; } put(k, rest, { snap: snap, wait: dealt(m.order, j, m.dealt), secs: 0.55, whirl: 5, lift: 0.08 }); }
      if (c !== null && !k.up) { k.up = true; turnUp(k, c); k.low = !!m.folded; put(k, held(j, k.low), { snap: snap && !fly, secs: 0.85, wait: Math.max(0, land) + j * 0.09, lift: 0.12, ease: both, bend: -1.1 }); } // lifted, turned over, and into your hand
      else if (k.up && k.low !== !!m.folded) { k.low = !!m.folded; put(k, held(j, k.low), { secs: 0.4 }); }
      rate(k, m); if (m.folded) k.shade = 0.34; k.light = k.up ? 0.8 : 0; k.m.castShadow = !k.up;
    }
  }
  function showPlayer(s, snap) {
    var f = figs[s.k] || (figs[s.k] = figure(s.tint)), a = L.at[s.k], fresh = f.x === undefined; f.x = a.fx; f.z = a.fz; f.y = a.y; f.yaw = a.yaw; f.to = { dim: s.out ? 0.72 : s.folded ? 0.5 : 0, lean: s.turn ? 0.16 : s.folded ? -0.1 : 0, fall: s.gone ? 1 : 0, glow: s.turn || s.won ? 1 : 0 };
    if (snap || fresh) { f.g.position.set(f.x, f.y, f.z); f.dim = f.to.dim; f.fall = f.to.fall; }
  }
  function later(secs, fn) { jobs.push({ t: now + (calm ? 0 : secs), fn: fn }); stir(secs + 0.3); }
  function timer(left) { if (Math.abs(left - LED.left.value) < 0.004) return; stir(); LED.left.value = left; LED.tint.value.fromArray(left < 0.3 ? RED : AMBER); }

  /* ---------- drawing ---------- */
  var shadow = 3, due = true, on = false, raf = 0, seenAt = 0, drawn = 0, ticked = 0, sum = 0, count = -20, landed = true;
  function frame() {
    var i, k, live = false; now = clock(); pace60 = clamp((now - seenAt) * 60, 0.1, 8); seenAt = now; for (i = 0; i < jobs.length; i++) if (jobs[i].t <= now) jobs.splice(i--, 1)[0].fn(); if (!L || !L.order) return false;
    look.x = near(look.x, look.tx + look.gx, look.held ? 0.3 : 0.07); look.y = near(look.y, look.ty + look.gy, look.held ? 0.3 : 0.07); mood.now = near(mood.now, mood.to, calm ? 1 : 0.03); round.k = near(round.k, round.on && !calm ? 1 : 0, 0.03); if (round.on) round.a = (round.a + 0.0022 * pace60) % TAU; else if (round.k < 0.01) round.a = 0; else round.a = near(round.a, round.a > PI ? TAU : 0, 0.05);
    if (fly && !landed && now > fly.t0 + fly.secs * 0.7) { landed = true; if (o.landed) o.landed(); } if (fly && now > fly.t0 + fly.secs) fly = null;
    stand(false); tellPage(); stand(true); sun.intensity = sun.power0 * (1 - 0.3 * mood.now); scene.environmentIntensity = SHINE * (1 - 0.4 * mood.now);
    if (moveChips()) live = true; for (k in cards) if (moveCard(cards[k])) live = true; for (i = leaving.length - 1; i >= 0; i--) { moveCard(leaving[i]); live = true; if (now > leaving[i].end) drop(leaving.splice(i, 1)[0]); } for (k in figs) if (moveFigure(figs[k])) live = true;
    if (pack.to && (pack.position.distanceTo(pack.to) > 0.001 || puck.position.distanceTo(puck.to) > 0.001)) { k = near(0, 1, calm ? 1 : 0.1); pack.position.lerp(pack.to, k); puck.position.lerp(puck.to, k); live = true; }
    LED.on.value = near(LED.on.value, mood.led || 0, 0.12); LED.all.value = near(LED.all.value, mood.all || 0, 0.06); LED.t.value = DUST.t.value = now; if (puff.visible) { PUFF.t.value = now - puff.t0; if (PUFF.t.value > 9) puff.visible = false; }
    if (live) shadow = 2; if (shadow > 0) { shadow--; gl.shadowMap.needsUpdate = true; } gl.render(scene, cam); if (fly && !fly.ready) { fly.ready = true; i = clock() - now; fly.t0 += i; busy += i; } return live;
  }
  /* Full speed while something moves, half speed while it only breathes, and nothing at all once
     the table has been left alone for a while. */
  function tick(t) {
    raf = 0; if (!on) return; var moving = now < busy || !!fly || look.held || round.k > 0 || Math.abs(look.x - look.tx - look.gx) + Math.abs(look.y - look.ty - look.gy) + Math.abs(mood.now - mood.to) > 0.002, step = t - ticked; ticked = t;
    if (!moving && !due && (calm || clock() - woken > 30)) return; raf = requestAnimationFrame(tick); if (!moving && t - drawn < 30) return; drawn = t; due = false; if (frame()) busy = Math.max(busy, now + 0.1); if (moving && step < 300) pace(step);
  }
  function pace(ms) { // too slow: draw it more simply, and if even that is too much, say so
    if (o.ratio || ++count <= 0) return; sum += ms; if (count < 50) return; var avg = sum / count; sum = 0; count = 0; if (avg < 42) return;
    if (level < 2) { level++; count = -10; sun.shadow.mapSize.set(1024, 1024); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } sharpen(); shadow = 3; } else if (avg > 80 && o.slow) o.slow();
  }
  function stir(secs) { now = clock(); busy = Math.max(busy, now + (secs || 0)); woken = now; due = true; if (on && !raf) raf = requestAnimationFrame(tick); }
  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); on = false; if (o.lost) o.lost(); });

  size();
  return {
    show: show, timer: timer, size: size, frame: frame,
    enter: function (secs) { now = clock(); landed = false; if (calm || !secs) { landed = true; fly = null; if (o.landed) o.landed(); return; } fly = { t0: now + 0.05, secs: secs, far: 3.4, yaw: 1.05, ready: false }; stir(secs + 0.3); },
    drag: function (dx, dy) { look.held = true; look.tx = clamp(look.tx - dx * 0.0052, -0.9, 0.9); look.ty = clamp(look.ty + dy * 0.0042, -0.42, 0.62); stir(0.5); },
    glance: function (x, y) { if (calm) return; look.gx = -x * 0.05; look.gy = -y * 0.035; stir(0.4); }, // where the mouse is, from -1 to 1 each way
    hurry: function () { if (!fly) return; var f = clamp((now - fly.t0) / fly.secs, 0, 1); fly.secs = Math.min(fly.secs, 1.1); fly.t0 = now - f * fly.secs; },
    drop: function () { look.held = false; look.tx = look.ty = 0; stir(1.5); },
    lap: function (go) { if (round.on !== go) { round.on = go; if (go && !calm) gold(V(), true); stir(2); } },
    clear: function () { M = null; jobs = []; chips = []; heaps = {}; Object.keys(cards).forEach(function (k) { drop(cards[k]); }); leaving.forEach(drop); cards = {}; leaving = []; Object.keys(figs).forEach(function (k) { scene.remove(figs[k].g); figs[k].m.dispose(); }); figs = {}; mood.to = mood.now = 0; round.on = false; round.k = 0; if (L) L.order = null; },
    play: function () { on = true; count = -20; sum = 0; stir(0.5); }, rest: function () { on = false; if (raf) cancelAnimationFrame(raf); raf = 0; },
    stop: function () { on = false; if (raf) cancelAnimationFrame(raf); scene.traverse(function (x) { if (x.geometry) x.geometry.dispose(); [].concat(x.material || []).forEach(function (m) { ['map', 'bumpMap', 'metalnessMap', 'emissiveMap'].forEach(function (k) { if (m[k]) m[k].dispose(); }); m.dispose(); }); }); scene.environment.dispose(); gl.dispose(); },
    get drawing() { return gl.info; }, get at() { return L; }, get cards() { var all = {}; Object.keys(cards).forEach(function (k) { all[k] = cards[k].face; }); return all; }, get landed() { return landed; } // for the tests
  };
}
