// gauge3d.test.mjs - P10 E1 step K1, the PURE half of templates/gauge3d.js: a needle that goes from zero (or a sourced start) to a signed value, no overshoot, then an exact
// final hold. Nothing here renders; the pixels are browser.objects.test.mjs (K4).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PAGE_DIR } from '../../src/reels/engine/lib/paths.mjs';
import { specifiers } from '../../src/reels/engine/lib/importgraph.mjs';
import { templateSource } from '../../src/reels/engine/lib/templates.mjs';
import { loadTemplate, templateText, code, PURE } from './helpers/template.mjs';

const F = 1 / 30, STOP = 2.5, OVERSHOOT_MAX = 0;          // never past the real value
const params = (value, extra = {}) => ({ stopT: STOP, unit: '°C', source: 'Test page', label: 'Freezer', value, range: [-30, 30], ...extra });
const RUN = Array.from({ length: 8 * 60 + 1 }, (_, i) => i / 60);
const near = (x, y, eps = 1e-9) => Math.abs(x - y) <= eps;
let loaded;
const load = () => (loaded ??= loadTemplate('gauge3d'));

for (const value of [-18, 0, 12]) {
  test(`value ${value}: starts at zero, is exactly there on the stop frame, never goes past the real value (not even for a moment after the stop), then holds exactly to the end`, async () => {
    const m = await load(), P = params(value), dir = Math.sign(value), way = Math.abs(value);
    assert.equal(m.pose(0, P).value, 0);
    assert.ok(near(m.pose(STOP, P).value, value), `at the stop: ${m.pose(STOP, P).value}`);
    let prev = 0;
    for (const t of RUN) {
      const v = m.pose(t, P).value;
      if (t <= STOP) { assert.ok(dir * v >= dir * prev - 1e-9 && Math.abs(v) <= way + 1e-9, `t=${t}: ${v} went back or past before the stop`); prev = v; } else assert.ok(dir * v >= way - 1e-9 && Math.abs(v) <= way * (1 + OVERSHOOT_MAX), `t=${t}: ${v}`);
    }
    for (const t of [STOP + 0.5, STOP + m.HOLD_S, STOP + 100]) assert.equal(m.pose(t, P).value, value, `t=${t}: the hold is exact`);
  });
}

test('the needle: negative left of zero, positive right, the angle is linear in the value, and it never leaves the scale (the overshoot at the end of the range is cut)', async () => {
  const m = await load(), at = (v, extra) => m.pose(STOP + 1, params(v, extra)).angle;
  assert.ok(at(-18) < at(0) && at(0) < at(12) && near(at(0), 0), 'a symmetric range has zero straight up');
  assert.ok(near((at(-18) - at(0)) / (at(12) - at(0)), -18 / 12));
  assert.ok(near(at(0, { range: [-10, 30] }), m.angleOf(0, [-10, 30])) && at(0, { range: [-10, 30] }) < 0, 'zero sits where the range puts it');
  for (const v of [-30, 30]) for (const t of RUN) assert.ok(Math.abs(m.pose(t, params(v)).value) <= 30, `value ${v}, t=${t}`);
});

test('a sourced start: the needle goes from there (and may cross zero)', async () => {
  const m = await load(), P = params(12, { start: { value: -5 } });
  assert.equal(m.pose(0, P).value, -5);
  assert.equal(m.pose(STOP + 1, P).value, 12);
  assert.equal(m.texts(P).start, 'from −5 °C');
  assert.equal(m.texts(params(12)).start, null, 'a start at zero is not a number on screen');
});

test('the value is not shown before the stop frame', async () => {
  const m = await load();
  for (const stopT of [2.5, 8.3, 62 / 30]) {
    const f = m.stopFrame(stopT);
    assert.equal(f, Math.round(stopT * 30));
    assert.deepEqual([f - 1, f, f + 1].map((k) => m.pose(k * F, params(-18, { stopT })).reveal), [false, true, true]);
  }
});

test('pure function of t: forward == reverse, finite, only t - stopT matters', async () => {
  const m = await load(), one = (t) => ({ p: m.pose(t, params(-18)), c: m.camAt(t, 8) }), fwd = RUN.map(one);
  assert.deepEqual([...RUN].reverse().map(one).reverse(), fwd);
  assert.ok(!JSON.stringify(fwd).includes('null'));
  assert.ok(near(m.pose(2, params(-18)).value, m.pose(12, params(-18, { stopT: STOP + 10 })).value, 1e-6));
});

test('the camera never stops: over a 9 s beat every frame has another view than the one before it, up to the last frame', async () => {
  const m = await load();
  for (let f = 1; f < 270; f++) assert.notDeepEqual(m.camAt(f * F, 9), m.camAt((f - 1) * F, 9), `frame ${f}`);
  assert.throws(() => m.camAt(1), { name: 'TypeError', message: /dur/ });
});

test('refused, never invented: a missing or non-number value, start or stop, a missing unit, label or source, a range that is not a scale around the values', async () => {
  const m = await load(), ok = params(-18);
  for (const bad of [undefined, null, NaN, Infinity, '-18']) {
    assert.throws(() => m.pose(1, params(bad)), { name: 'TypeError', message: /value/ });
    assert.throws(() => m.texts(params(bad)), { name: 'TypeError', message: /value/ });
    assert.throws(() => m.pose(1, { ...ok, stopT: bad }), { name: 'TypeError', message: /stopT/ });
    assert.throws(() => m.pose(1, { ...ok, start: { value: bad } }), { name: 'TypeError', message: /start\.value/ });
  }
  for (const k of ['unit', 'label', 'source']) for (const bad of [undefined, '', ' ', 7]) assert.throws(() => m.texts({ ...ok, [k]: bad }), { name: 'TypeError', message: new RegExp(k) });
  for (const range of [undefined, [30, -30], [0, 0], [-10, 30], [5, 30], ['-30', 30], [-30]]) assert.throws(() => m.pose(1, { ...ok, range }), { name: 'TypeError', message: /range/ }, JSON.stringify(range));
});

test('texts: the value with its unit and a real minus sign; the dial numbers come only from scaleMarks', async () => {
  const m = await load();
  assert.deepEqual(m.texts(params(-18)), { value: '−18 °C', label: 'Freezer', start: null, source: 'Source: Test page' });
  assert.equal(m.texts(params(12)).value, '12 °C');
  const t = templateText('gauge3d');
  assert.ok(!/ZERO/.test(code(t)), 'no word on the dial');
  assert.ok(/textGeo\(k\.text/.test(t) && (t.match(/textGeo\(/g) || []).length === 1, 'the one textGeo call prints a scaleMarks text');
});

test('the scene: paper theme, engine/ imports only, pure source, registered under its own name; shown() is the one of compare3d', async () => {
  const m = await load(), src = templateText('gauge3d'), pages = new Set(fs.readdirSync(PAGE_DIR).map((f) => `engine/${f}`));
  assert.equal(m.default.id, 'gauge3d'); assert.equal(m.default.theme, 'paper');
  for (const re of PURE) assert.ok(!re.test(code(src)), String(re));
  for (const s of specifiers(src)) assert.ok(pages.has(s) || s === 'three/addons/geometries/RoundedBoxGeometry.js', s);
  assert.deepEqual(templateSource('gauge3d', { beatId: 'g-1' }).match(/id: '[a-z0-9-]+'/g), ["id: 'g-1'"]);
  assert.equal(m.stopLocal({ stopT: 8.5 }, 6), 2.5);
  assert.equal(m.shown.toString().replaceAll('\r\n', '\n'), (await loadTemplate('compare3d')).shown.toString().replaceAll('\r\n', '\n'));
});

test('the needle never shows a value beyond the real one, from any start, in either direction (finding 1)', async () => {
  const m = await load();
  for (const [from, to] of [[0, -18], [0, 12], [-5, 12], [12, -5], [-30, 30], [20, 10]]) {
    const P = params(to, { start: { value: from } }), lo = Math.min(from, to), hi = Math.max(from, to);
    for (const t of RUN) { const v = m.pose(t, P).value; assert.ok(v >= lo - 1e-9 && v <= hi + 1e-9, `${from} -> ${to}, t=${t}: ${v}`); }
  }
});
