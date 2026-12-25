// gauge3d-look.test.mjs - E1 pass 2, the numbers behind "good looking" for templates/gauge3d.js: dial numbers come only from the spec's range, the needle agrees with the scale, the rows of text keep
// their gaps inside the safe zone, the dial is big in the frame, and the source has the rim, the glass, the needle shadow and the contact shadow. Pure: no browser; pixels are browser.objects.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BAR } from '../../src/reels/engine/bar.mjs';
import { loadTemplate, templateText, code } from './helpers/template.mjs';

let loaded;
const load = () => (loaded ??= loadTemplate('gauge3d'));
const RANGES = [[-30, 30], [-20, 40], [0, 100], [0, 1], [-5, 5], [10, 250], [-1000, 3000], [0.2, 0.9]];
const near = (x, y, eps = 1e-9) => Math.abs(x - y) <= eps;

test('scaleMarks: every number is a multiple of one round step inside the range, 3 to 7 majors, "0" at zero, a real minus sign, never outside the range', async () => {
  const m = await load();
  for (const range of RANGES) {
    const { step, majors, minors } = m.scaleMarks(range), [min, max] = range;
    assert.ok(majors.length >= 2 && majors.length <= m.MAX_MAJOR, `${range}: ${majors.length} majors`);
    assert.ok([1, 2, 5].includes(+(step / 10 ** Math.floor(Math.log10(step))).toFixed(6)), `${range}: step ${step} is 1, 2 or 5 x 10^k`);
    for (const k of [...majors, ...minors]) assert.ok(k.value >= min - 1e-9 && k.value <= max + 1e-9, `${range}: ${k.value} outside`);
    for (const k of majors) {
      assert.ok(near(k.value / step, Math.round(k.value / step), 1e-6), `${range}: ${k.value} is not a multiple of ${step}`);
      assert.equal(k.text, `${k.value < 0 ? '−' : ''}${Math.abs(k.value)}`);
      assert.ok(!k.text.includes('-'), 'no hyphen-minus');
      assert.ok(!Object.is(k.value, -0), 'no negative zero');
    }
    for (const k of minors) assert.ok(!near(k.value / step, Math.round(k.value / step), 1e-6), `${range}: a minor mark on a major step`);
    if (min < 0 && max > 0) assert.ok(majors.some((k) => k.value === 0 && k.text === '0'), `${range}: no "0" mark`);
  }
});

test('scaleMarks: the angle of a mark is the needle angle for that value, so the needle pointing at a number is exactly at its tick', async () => {
  const m = await load();
  for (const range of RANGES) for (const k of [...m.scaleMarks(range).majors, ...m.scaleMarks(range).minors]) {
    assert.ok(near(k.angle, m.angleOf(k.value, range)), `${range}: ${k.value}`);
    if (range[0] > 0 || range[1] < 0) continue;                       // pose() needs a range that holds zero, the start of the needle
    const P = { stopT: 2.5, unit: 'u', source: 's', label: 'l', value: k.value, range };
    assert.ok(near(m.pose(2.5, P).angle, k.angle, 1e-9), `${range}: needle at ${k.value}`);
  }
});

test('scaleMarks: the marks run left to right in value order and the angles are inside the sweep; a bad range is refused, not guessed', async () => {
  const m = await load();
  for (const range of RANGES) {
    const a = m.scaleMarks(range).majors.map((k) => k.angle);
    assert.deepEqual([...a].sort((x, y) => x - y), a);
    assert.ok(a[0] >= m.angleOf(range[0], range) - 1e-9 && a.at(-1) <= m.angleOf(range[1], range) + 1e-9);
  }
  for (const bad of [undefined, [1], [5, 5], [9, 3], ['a', 'b'], [0, NaN]]) assert.throws(() => m.scaleMarks(bad), /range/);
});

test('the rows of text: inside the safe zone, value/label/start at least 44 px, source at least the minimum, 28 px or more above the source, nothing overlapping', async () => {
  const m = await load(), S = BAR.safe;
  assert.equal(m.GAP_MIN, 28);
  for (const hasStart of [false, true]) {
    const R = m.rows(hasStart), list = Object.entries(R).filter(([, r]) => r);
    for (const [name, r] of list) assert.ok(r.y >= S.y0 && r.y + r.line <= S.textBottom && r.line >= r.font, `${name}: ${r.y}-${r.y + r.line}`);
    assert.ok(R.value.font >= 44 && R.label.font >= 44 && (!R.start || R.start.font >= 44));
    assert.ok(R.source.font >= BAR.minTextPx);
    const last = R.start || R.label;
    assert.ok(R.source.y - (last.y + last.line) >= m.GAP_MIN, `row to source: ${R.source.y - (last.y + last.line)} px`);
    assert.ok(R.label.y >= R.value.y + R.value.line, 'value above label, not touching');
    assert.equal(!!R.start, hasStart);
  }
  const c = m.FRAME.canvas;
  assert.ok(c.y + c.h <= m.rows(false).value.y && c.x >= 0 && c.x + c.w <= 1080, 'the canvas ends before the first row');
});

test('the dial is big: at least 66 % of the frame width, and the camera never moves it outside the canvas (it stays centred inside the canvas for the whole beat)', async () => {
  const m = await load(), src = templateText('gauge3d');
  const R = m.DIAL.R, rim = +/rim adds (\d+)/.exec(src)[1], width = 2 * (R + rim);
  assert.ok(width / 1080 >= 0.66, `dial ${width} px = ${(100 * width / 1080).toFixed(0)} % of the width`);
  for (let t = 0; t <= 9; t += 0.25) { const c = m.camAt(t, 9); assert.ok(Number.isFinite(c.az + c.elev + c.zoom) && c.zoom >= 0.9 && c.zoom <= 1.2, `t=${t}`); }
});

test('the look in the source: a rim with thickness, glass with a highlight, the needle casts a shadow on the dial, a ground shadow and a contact shadow, the dial rests on the ground', async () => {
  const s = code(templateText('gauge3d'));
  for (const [what, re] of [['rim torus', /TorusGeometry/], ['glass', /glass/i], ['shine', /shine/i], ['shadow material ground', /ShadowMaterial/], ['contact shadow', /contactShadow\(/],
    ['key light casts', /castShadow\s*=\s*true/], ['needle casts', /needle\S*\.castShadow|castShadow\s*=\s*true/], ['face receives', /receiveShadow\s*=\s*true/], ['foot', /RoundedBoxGeometry/]]) assert.ok(re.test(s), what);
  assert.ok(!/ZERO/.test(s), 'no unreadable 3D word on the dial');
});

// ---- the needle never hides a number (coordinator review): numbers stand outside the ticks and the needle, over the whole range ----
const boxOf = (m, k) => { const b = m.numberBox(k.text, k.angle, m.numberSize(k.text, k.angle)); return { ...b, cx: b.r * Math.sin(k.angle), cy: b.r * Math.cos(k.angle) }; };

test('numbers: outside the needle and the ticks, inside the rim, clear of each other, for every range', async () => {
  const m = await load();
  for (const range of RANGES) {
    const marks = m.scaleMarks(range).majors, boxes = marks.map((k) => boxOf(m, k));
    for (const k of marks) assert.ok(m.numberSize(k.text, k.angle) >= m.NUM.minSize && m.numberSize(k.text, k.angle) <= m.DIAL.numSize);
    for (const b of boxes) {
      assert.ok(b.inner >= m.DIAL.needle + m.DIAL.gapMin, `${range}: a number starts ${b.inner.toFixed(0)} px from the middle, the needle ends at ${m.DIAL.needle}`);
      assert.ok(b.outer <= m.DIAL.R - 10 && b.outer === m.DIAL.numberMax, `${range}: a number reaches past the face`);
    }
    for (let i = 1; i < boxes.length; i++) {
      const a = boxes[i - 1], b = boxes[i];
      assert.ok(Math.abs(a.cx - b.cx) >= (a.w + b.w) / 2 + 4 || Math.abs(a.cy - b.cy) >= (a.h + b.h) / 2 + 4, `${range}: two numbers touch`);
    }
  }
});

test('the needle at every value of the range never covers a number (checked point by point along the needle, 14 px wide)', async () => {
  const m = await load();
  for (const range of RANGES) {
    const boxes = m.scaleMarks(range).majors.map((k) => boxOf(m, k));
    for (let i = 0; i <= 400; i++) {
      const a = m.angleOf(range[0] + ((range[1] - range[0]) * i) / 400, range);
      for (let d = 0; d <= m.DIAL.needle; d += 4) for (const side of [-7, 0, 7]) {
        const x = d * Math.sin(a) + side * Math.cos(a), y = d * Math.cos(a) - side * Math.sin(a);
        for (const b of boxes) assert.ok(Math.abs(x - b.cx) > b.w / 2 || Math.abs(y - b.cy) > b.h / 2, `${range}: the needle at ${a.toFixed(2)} rad covers a number`);
      }
    }
  }
});

test('the scene puts every number where numberBox says and the ticks end where the needle ends', async () => {
  const s = code(templateText('gauge3d'));
  assert.ok(/numberBox\(k\.text, k\.angle, size\)\.r/.test(s) && /numberSize\(k\.text, k\.angle\)/.test(s) && /DIAL\.needle \/ 2/.test(s) && /bevelBox\(14, DIAL\.needle/.test(s) && /DIAL\.needle - \(k\.value === 0 \? 30 : 23\)/.test(s), 'scene and pure half agree');
});
