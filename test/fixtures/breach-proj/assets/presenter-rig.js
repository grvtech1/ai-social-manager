/* Presenter rig (28 Oct 2026, review 162): a code-drawn cartoon presenter for every reel.
 * Pure function of time: PresenterRig.render(t) draws the pose, mouth, blink and breath for that instant, so a renderer
 * that seeks frames (HyperFrames, Playwright) always gets the same picture.
 *   PresenterRig.mount(svgElement, { poses: [[time, name], ...], mouth: [shapeIndexPerFrame], fps, blinks: [times] })
 *   PresenterRig.render(t)
 * Poses: rest, point_up_left, point_up_right, open_palms, both_hands_up, count_1, count_2, count_3, hand_on_chin,
 * thumbs_up, arms_wide, wave. Mouth shapes (Rhubarb letters): X A B C D E F (indices 0..6).
 * When his Muse character images arrive, the same pose/mouth timeline drives sprites instead of these paths. */
(function () {
  const SKIN = '#B07850', SKIN_D = '#8E5C3B', INK = '#2B1D16', HAIR = '#1A1411', TEE = '#1F2A44', TEE_D = '#16203A';
  const ACCENT = '#FFD400';
  const NS = 'http://www.w3.org/2000/svg';
  const MOUTH = ['X', 'A', 'B', 'C', 'D', 'E', 'F'];
  // arm joints in the 600x760 character box (viewer's left arm = his right arm = "R")
  const SH = { R: [178, 560], L: [422, 560] };
  const REST = { R: { e: [150, 700], w: [168, 800], hand: 'none', a: 90 }, L: { e: [450, 700], w: [432, 800], hand: 'none', a: 90 } };
  const POSES = {
    rest: REST,
    point_up_left: { R: { e: [92, 520], w: [64, 392], hand: 'point', a: -118 }, L: REST.L },
    point_up_right: { R: REST.R, L: { e: [508, 520], w: [536, 392], hand: 'point', a: -62 } },
    open_palms: { R: { e: [118, 650], w: [150, 560], hand: 'open', a: -75 }, L: { e: [482, 650], w: [450, 560], hand: 'open', a: -105 } },
    both_hands_up: { R: { e: [96, 570], w: [112, 452], hand: 'open', a: -95 }, L: { e: [504, 570], w: [488, 452], hand: 'open', a: -85 } },
    count_1: { R: { e: [150, 660], w: [214, 560], hand: 'count1', a: -90 }, L: REST.L },
    count_2: { R: { e: [150, 660], w: [214, 560], hand: 'count2', a: -90 }, L: REST.L },
    count_3: { R: { e: [150, 660], w: [214, 560], hand: 'count3', a: -90 }, L: REST.L },
    hand_on_chin: { R: { e: [196, 650], w: [262, 532], hand: 'fist', a: -60 }, L: REST.L },
    thumbs_up: { R: { e: [150, 660], w: [214, 566], hand: 'thumb', a: -90 }, L: REST.L },
    arms_wide: { R: { e: [84, 604], w: [24, 520], hand: 'open', a: -140 }, L: { e: [516, 604], w: [576, 520], hand: 'open', a: -40 } },
    wave: { R: REST.R, L: { e: [520, 566], w: [548, 430], hand: 'open', a: -80, wave: true } },
  };
  const MOVE = 0.34; // seconds for a pose change

  let svg, data, parts = {};
  const el = (tag, attrs, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    (parent || svg).appendChild(n);
    return n;
  };
  const lerp = (a, b, k) => a + (b - a) * k;
  const lerp2 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k)];
  const backOut = (p) => { const c1 = 1.5, c3 = c1 + 1; return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); };

  function drawStatic() {
    const g = parts.body = el('g', { id: 'gr-body' });
    // torso + t-shirt
    el('path', { d: 'M40 760 C48 640 110 572 210 556 L390 556 C490 572 552 640 560 760 Z', fill: TEE, stroke: INK, 'stroke-width': 7, 'stroke-linejoin': 'round' }, g);
    el('path', { d: 'M232 556 C252 600 348 600 368 556', fill: 'none', stroke: TEE_D, 'stroke-width': 10, 'stroke-linecap': 'round' }, g);
    el('rect', { x: 330, y: 622, width: 120, height: 40, rx: 10, fill: ACCENT, stroke: INK, 'stroke-width': 4 }, g);
    const logo = el('text', { x: 390, y: 649, 'text-anchor': 'middle', 'font-family': 'Inter', 'font-weight': 900, 'font-size': 20, fill: TEE }, g);
    logo.textContent = 'AI PopUp';
    // neck
    el('path', { d: 'M262 470 L262 560 C282 584 318 584 338 560 L338 470 Z', fill: SKIN_D, stroke: INK, 'stroke-width': 6 }, g);
    const h = parts.head = el('g', { id: 'gr-head' }, g);
    el('ellipse', { cx: 166, cy: 352, rx: 22, ry: 34, fill: SKIN, stroke: INK, 'stroke-width': 6 }, h);
    el('ellipse', { cx: 434, cy: 352, rx: 22, ry: 34, fill: SKIN, stroke: INK, 'stroke-width': 6 }, h);
    el('path', { d: 'M174 330 C174 196 230 150 300 150 C370 150 426 196 426 330 C426 430 372 498 300 498 C228 498 174 430 174 330 Z', fill: SKIN, stroke: INK, 'stroke-width': 7 }, h);
    // hair
    el('path', { d: 'M168 300 C160 190 220 128 304 130 C392 132 446 196 432 300 C422 262 404 236 372 222 C330 238 262 236 222 216 C196 236 178 262 168 300 Z', fill: HAIR, stroke: INK, 'stroke-width': 5 }, h);
    // beard + moustache
    el('path', { d: 'M180 360 C186 450 236 512 300 512 C364 512 414 450 420 360 C404 404 384 424 364 430 C350 410 250 410 236 430 C216 424 196 404 180 360 Z', fill: HAIR, stroke: INK, 'stroke-width': 5 }, h);
    el('path', { d: 'M248 412 C268 398 290 400 300 408 C310 400 332 398 352 412 C336 420 318 418 300 414 C282 418 264 420 248 412 Z', fill: HAIR }, h);
    // nose
    el('path', { d: 'M300 330 C296 352 288 368 284 376 C292 382 308 382 316 376', fill: 'none', stroke: SKIN_D, 'stroke-width': 5, 'stroke-linecap': 'round' }, h);
    // eyes (blink by scaling the group)
    const eyes = parts.eyes = el('g', { id: 'gr-eyes' }, h);
    for (const cx of [254, 346]) {
      el('ellipse', { cx, cy: 318, rx: 11, ry: 14, fill: INK }, eyes);
      el('circle', { cx: cx + 4, cy: 312, r: 4, fill: '#FFFFFF' }, eyes);
    }
    // eyebrows
    parts.brows = el('g', { id: 'gr-brows' }, h);
    el('path', { d: 'M222 278 C238 266 264 264 282 272', fill: 'none', stroke: HAIR, 'stroke-width': 10, 'stroke-linecap': 'round' }, parts.brows);
    el('path', { d: 'M318 272 C336 264 362 266 378 278', fill: 'none', stroke: HAIR, 'stroke-width': 10, 'stroke-linecap': 'round' }, parts.brows);
    // glasses
    const gl = el('g', { id: 'gr-glasses', fill: 'rgba(255,255,255,0.18)', stroke: '#3C3C3C', 'stroke-width': 6 }, h);
    el('rect', { x: 206, y: 284, width: 92, height: 66, rx: 18 }, gl);
    el('rect', { x: 302, y: 284, width: 92, height: 66, rx: 18 }, gl);
    el('path', { d: 'M298 306 L302 306', fill: 'none' }, gl);
    el('path', { d: 'M206 304 L180 296 M394 304 L420 296', fill: 'none' }, gl);
    // mouth slot
    parts.mouth = el('g', { id: 'gr-mouth', transform: 'translate(300 444)' }, h);
    parts.arms = el('g', { id: 'gr-arms' });
  }

  function mouthShape(k) {
    const m = parts.mouth;
    while (m.firstChild) m.removeChild(m.firstChild);
    const dark = '#4A1716', tongue = '#C4504C', teeth = '#FFFFFF';
    const line = (d) => el('path', { d, fill: 'none', stroke: INK, 'stroke-width': 6, 'stroke-linecap': 'round' }, m);
    switch (MOUTH[k] || 'X') {
      case 'X': line('M-26 -2 C-12 10 12 10 26 -2'); break; // relaxed smile
      case 'A': line('M-20 0 L20 0'); break; // lips pressed (M B P)
      case 'B': el('rect', { x: -22, y: -7, width: 44, height: 14, rx: 7, fill: dark, stroke: INK, 'stroke-width': 4 }, m);
        el('rect', { x: -18, y: -6, width: 36, height: 6, fill: teeth }, m); break;
      case 'C': el('ellipse', { cx: 0, cy: 2, rx: 24, ry: 15, fill: dark, stroke: INK, 'stroke-width': 4 }, m);
        el('rect', { x: -16, y: -11, width: 32, height: 6, rx: 2, fill: teeth }, m);
        el('ellipse', { cx: 0, cy: 10, rx: 12, ry: 5, fill: tongue }, m); break;
      case 'D': el('ellipse', { cx: 0, cy: 4, rx: 27, ry: 22, fill: dark, stroke: INK, 'stroke-width': 4 }, m);
        el('rect', { x: -18, y: -16, width: 36, height: 7, rx: 2, fill: teeth }, m);
        el('ellipse', { cx: 0, cy: 16, rx: 15, ry: 7, fill: tongue }, m); break;
      case 'E': el('ellipse', { cx: 0, cy: 3, rx: 17, ry: 16, fill: dark, stroke: INK, 'stroke-width': 4 }, m);
        el('ellipse', { cx: 0, cy: 12, rx: 9, ry: 4, fill: tongue }, m); break;
      case 'F': el('ellipse', { cx: 0, cy: 2, rx: 10, ry: 10, fill: dark, stroke: INK, 'stroke-width': 5 }, m); break;
      default: line('M-26 -2 C-12 10 12 10 26 -2');
    }
  }

  function finger(g, x, y, ang, len, w) {
    const r = ang * Math.PI / 180, x2 = x + Math.cos(r) * len, y2 = y + Math.sin(r) * len;
    el('line', { x1: x, y1: y, x2, y2, stroke: INK, 'stroke-width': w + 8, 'stroke-linecap': 'round' }, g);
    el('line', { x1: x, y1: y, x2, y2, stroke: SKIN, 'stroke-width': w, 'stroke-linecap': 'round' }, g);
  }

  function hand(g, w, type, a, t) {
    if (type === 'none') return;
    const [x, y] = w;
    const fingers = [];
    const out = (da, len) => fingers.push([a + da, len]);
    const up = -90;
    switch (type) {
      // [angle, length, width]: long thin fingers read as a hand; short fat ones read as a paw (28 Oct review)
      case 'point': out(0, 60); out(32, 16); out(56, 16); out(80, 14); out(-55, 26); break;
      case 'open': out(-34, 50); out(-11, 56); out(12, 54); out(34, 46); out(-80, 36); break;
      case 'count1': fingers.push([up, 58], [up + 32, 16], [up + 56, 16], [up + 80, 14], [up - 62, 22]); break;
      case 'count2': fingers.push([up - 10, 58], [up + 10, 58], [up + 56, 16], [up + 80, 14], [up - 62, 22]); break;
      case 'count3': fingers.push([up - 22, 54], [up, 60], [up + 22, 54], [up + 80, 14], [up - 62, 22]); break;
      case 'thumb': fingers.push([up, 44], [0, 18], [20, 18], [40, 17], [60, 16]); break;
      case 'fist': fingers.push([a + 10, 16], [a + 35, 16], [a + 60, 15], [a - 30, 16]); break;
    }
    for (const [ang, len] of fingers) finger(g, x, y, ang, len, len > 30 ? 13 : 15);
    el('circle', { cx: x, cy: y, r: 24, fill: SKIN, stroke: INK, 'stroke-width': 6 }, g);
  }

  function arm(side, j, t) {
    const g = parts.arms;
    const s = SH[side];
    const sleeveEnd = lerp2(s, j.e, 0.5);
    const seg = (p, q, wid, col) => {
      el('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], stroke: INK, 'stroke-width': wid + 10, 'stroke-linecap': 'round' }, g);
      el('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], stroke: col, 'stroke-width': wid, 'stroke-linecap': 'round' }, g);
    };
    seg(sleeveEnd, j.e, 48, SKIN);
    seg(j.e, j.w, 44, SKIN);
    seg(s, sleeveEnd, 56, TEE);
    let a = j.a;
    if (j.wave) a += Math.sin(t * 9) * 16;
    hand(g, j.w, j.hand, a, t);
  }

  function poseAt(t) {
    const list = data.poses;
    let i = 0;
    while (i + 1 < list.length && list[i + 1][0] <= t) i++;
    const cur = POSES[list[i][1]] || REST;
    const prev = i > 0 ? (POSES[list[i - 1][1]] || REST) : cur;
    const p = Math.min(1, Math.max(0, (t - list[i][0]) / MOVE));
    const e = backOut(p);
    const mix = (A, B) => ({ e: lerp2(A.e, B.e, e), w: lerp2(A.w, B.w, e), a: lerp(A.a, B.a, e),
      hand: p < 0.5 ? A.hand : B.hand, wave: p < 0.5 ? A.wave : B.wave });
    return { R: mix(prev.R, cur.R), L: mix(prev.L, cur.L), name: list[i][1], p };
  }

  window.PresenterRig = {
    mount(svgEl, d) {
      svg = svgEl; data = d;
      svg.setAttribute('viewBox', '0 0 600 760');
      drawStatic();
    },
    render(t) {
      const f = Math.max(0, Math.round(t * data.fps));
      mouthShape(data.mouth[Math.min(f, data.mouth.length - 1)] || 0);
      const blink = data.blinks.some((b) => t >= b && t < b + 0.12);
      parts.eyes.setAttribute('transform', blink ? 'translate(0 318) scale(1 0.12) translate(0 -318)' : '');
      const pose = poseAt(t);
      const surprised = pose.name === 'both_hands_up' || pose.name === 'arms_wide';
      parts.brows.setAttribute('transform', surprised ? 'translate(0 -10)' : '');
      const breath = 1 + Math.sin(t * 2 * Math.PI / 3.6) * 0.008;
      const tilt = Math.sin(t * 0.9) * 1.6 + (pose.p < 1 ? (1 - pose.p) * 2.2 : 0);
      parts.body.setAttribute('transform', `translate(300 760) scale(${breath}) translate(-300 -760)`);
      parts.head.setAttribute('transform', `rotate(${tilt.toFixed(2)} 300 470)`);
      const g = parts.arms;
      while (g.firstChild) g.removeChild(g.firstChild);
      arm('R', pose.R, t);
      arm('L', pose.L, t);
    },
  };
})();
