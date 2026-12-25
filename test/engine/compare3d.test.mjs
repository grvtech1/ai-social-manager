// compare3d.test.mjs - P10 E1 step K2, the PURE half of templates/compare3d.js: two bars at their true ratio from one shared zero, the numbers shown from the stop frame on, and the
// marks on the real page crop. Nothing here renders; the pixels are browser.objects.test.mjs (K4).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PAGE_DIR, VENDOR_DIR } from '../../src/reels/engine/lib/paths.mjs';
import { specifiers } from '../../src/reels/engine/lib/importgraph.mjs';
import { templateSource } from '../../src/reels/engine/lib/templates.mjs';
import { loadTemplate, templateText, code, PURE } from './helpers/template.mjs';

const F = 1 / 30, STOP = 2.5;
const params = (a, b, extra = {}) => ({ stopT: STOP, unit: 'kWh', source: 'Test page', a: { label: 'Old', value: a }, b: { label: 'New', value: b }, ...extra });
const RUN = Array.from({ length: 8 * 30 + 1 }, (_, i) => i * F);
const near = (x, y, eps = 1e-9) => Math.abs(x - y) <= eps;
const THREE = await import(pathToFileURL(path.join(VENDOR_DIR, 'three', 'build', 'three.module.js')).href);
let loaded;
const load = () => (loaded ??= loadTemplate('compare3d'));

test('true ratio: the drawn heights have the ratio of the values, at the end AND on every frame while the bars grow', async () => {
  const m = await load();
  for (const [a, b] of [[120, 40], [20, 1000], [75, 1], [3.5, 3.6], [-18, -6]]) {
    for (const t of RUN) {
      const p = m.pose(t, params(a, b));
      assert.ok(near(p.a * b, p.b * a, 1e-6 * Math.abs(a * b)), `${a} vs ${b} at t=${t}: heights ${p.a}, ${p.b}`);
    }
  }
});

test('shared zero, mixed signs: a negative value goes down and a positive one up from the same zero; the taller side uses the plot, nothing leaves it', async () => {
  const m = await load(), l = m.layout(params(-18, 12));
  assert.ok(l.a < 0 && l.b > 0);
  assert.ok(near(l.a / l.b, -18 / 12));
  assert.equal(l.low, l.a); assert.equal(l.top, l.b);
  const both = m.layout(params(-18, -6));
  assert.equal(both.top, 0, 'two negatives still start at zero, not at the smaller value');
  for (const [a, b] of [[-18, 12], [120, 40], [-18, -6], [0, 5]]) { const x = m.layout(params(a, b)); assert.ok(near(x.top - x.low, m.layout(params(1, 1)).top), `${a} vs ${b}: span ${x.top - x.low}`); }
});

test('honest or refused (finding 2): a bar that would be under the hairline is not drawn bigger than it is; the object is refused, zero has no bar, nothing shows before the bars move', async () => {
  const m = await load(), h = (t, a, b) => { const s = m.solids(t, params(a, b)); return [s.a.min[1], s.a.max[1]]; };
  for (const [a, b] of [[1, 1000], [-1, 1000], [1, 76], [1000, 1], [-1, -1000], [1, -1000], [0.01, 5]]) assert.throws(() => m.layout(params(a, b)), { name: 'TypeError', message: /too small/ }, `${a} vs ${b}`);
  assert.throws(() => m.solids(STOP, params(1, 1000)), { name: 'TypeError', message: /too small/ });
  assert.throws(() => m.pose(0, params(1, 1000)), { name: 'TypeError', message: /too small/ });
  assert.equal(m.MAX_RATIO, 75);
  assert.deepEqual(h(STOP, 1, 75), [0, 4], 'exactly at the hairline is still true: 4 px for 1 of 75');
  assert.deepEqual(h(STOP, 0, 1000), [0, 0], 'zero has no bar');
  assert.deepEqual(h(0, 20, 1000), [0, 0]);
  assert.equal(h(STOP, 100, 1000)[1], m.layout(params(100, 1000)).a, 'a bar that is tall enough is left at its true height');
  for (const t of RUN) { const s = m.solids(t, params(20, 1000)), p = m.pose(t, params(20, 1000)); assert.ok(near(s.a.max[1], Math.max(0, p.a), 1e-9), `t=${t}: the drawn height is the true one on every frame`); }
});

test('reveal frame: no value is shown on the frame before the stop, both are shown on it; the heights are exact from there to the end', async () => {
  const m = await load(), P = params(120, 40), l = m.layout(P);
  for (const stopT of [2.5, 8.3, 62 / 30]) {
    const f = m.stopFrame(stopT), q = { ...P, stopT };
    assert.equal(f, Math.round(stopT * 30));
    assert.equal(m.pose((f - 1) * F, q).reveal, false);
    assert.equal(m.pose(f * F, q).reveal, true);
  }
  for (const t of [STOP, STOP + F, STOP + 1, STOP + 100]) { const p = m.pose(t, P); assert.deepEqual([p.grow, p.a, p.b, p.reveal], [1, l.a, l.b, true], `t=${t}`); }
  assert.ok(m.pose(STOP - F, P).grow < 1 && m.pose(0, P).grow === 0);
});

test('crop marks: the page crop keeps its shape inside its box, and each mark lands on its part of the crop, swept in with the bars', async () => {
  const m = await load();
  for (const [w, h] of [[1200, 300], [300, 1200], [900, 260], [40, 10]]) {
    const c = m.fitCrop(w, h);
    assert.ok(near(c.w / c.h, w / h, 1e-6), `${w}x${h} was stretched to ${c.w}x${c.h}`);
    assert.ok(c.w <= m.fitCrop(1e6, 1).w + 1e-6 && c.h <= m.fitCrop(1, 1e6).h + 1e-6 && c.x >= 0 && c.y >= 0, `${w}x${h} leaves the box`);
  }
  const c = m.fitCrop(1200, 300);
  assert.deepEqual(m.markBox([0, 0, 1, 1], c, 1), c, 'the whole crop');
  const k = m.markBox([0.5, 0.25, 0.25, 0.5], c, 1);
  assert.ok(near(k.x, c.x + c.w / 2) && near(k.y, c.y + c.h / 4) && near(k.w, c.w / 4) && near(k.h, c.h / 2), JSON.stringify(k));
  assert.equal(m.markBox([0.5, 0.25, 0.25, 0.5], c, 0).w, 0, 'not there before the bars move');
});

test('pure function of t: forward == reverse, finite, only t - stopT matters', async () => {
  const m = await load(), one = (t) => ({ p: m.pose(t, params(-18, 12)), c: m.camAt(t, 8), s: m.solids(t, params(-18, 12)) }), fwd = RUN.map(one);
  assert.deepEqual([...RUN].reverse().map(one).reverse(), fwd);
  assert.ok(!JSON.stringify(fwd).includes('null'));
  assert.ok(near(m.pose(2, params(1, 2)).a, m.pose(12, params(1, 2, { stopT: STOP + 10 })).a, 1e-6));
});

// ---- what the viewer sees: the bars through the scene's real camera (three, no renderer), with the kit's camera drift (page/kit3d.js render: up to 70 / 42 units, then look at 0,0,0) ----
// The camera is orthographic and above the bars; the scene draws a unit as S px, centres the footprint (centerShift) and slides the rig. The two bars stand at the same depth, so the
// vertical edge of each (its middle axis) is its true height x cos(elevation) x zoom, and the feet are level.
const DUR = 9, CANVAS = { w: 1080, h: 880 };
function seen(m, t, P, drift = [0, 0]) {
  const cam = new THREE.OrthographicCamera(-CANVAS.w / 2, CANVAS.w / 2, CANVAS.h / 2, -CANVAS.h / 2, 5, 14000), c = m.camAt(t, DUR), shift = m.centerShift(P);
  m.aim(cam, t, DUR);
  cam.position.x += drift[0] * 70; cam.position.y += drift[1] * 42; cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
  const px = (x, y, z) => { const v = new THREE.Vector3(m.S * x + c.x, m.S * y + shift, m.S * z).project(cam); return { x: v.x * CANVAS.w / 2, y: v.y * CANVAS.h / 2 }; };
  const l = m.layout(P), edge = (v) => Math.abs(px(0, v, 0).y - px(0, 0, 0).y);
  return { a: edge(l.a), b: edge(l.b), feet: [px(-112, 0, 0).y, px(112, 0, 0).y], px };
}

test('on screen: through the real camera, the feet are level and the drawn edges keep the ratio (100 vs 95, 100 vs 10, mixed signs) at the stop and at the end', async () => {
  const m = await load();
  for (const [a, b] of [[100, 95], [95, 100], [100, 10], [-18, 12], [-18, -6]]) for (const t of [STOP, DUR - F]) for (const d of [[0, 0]]) {     // no drift: the scene renders with renderer.render, the kit's parallax would shear the feet by a pixel or two
    const v = seen(m, t, params(a, b), d), what = `${a} vs ${b} t=${t} drift ${d}`;
    assert.ok(Math.abs(v.feet[0] - v.feet[1]) < 0.5, `${what}: the feet are not level (${v.feet[0] - v.feet[1]} px)`);
    const got = v.a / v.b, want = Math.abs(a / b);
    assert.ok(Math.abs(got / want - 1) < 0.015, `${what}: looks ${got.toFixed(3)}x, is ${want.toFixed(3)}x`);
    if (a > 0 && b > 0) assert.equal(v.a > v.b, a > b, `${what}: the smaller bar looks taller`);
  }
});

test('the camera never stops: over a 9 s beat every frame has another view than the one before it, up to the last frame', async () => {
  const m = await load();
  for (let f = 1; f < 270; f++) assert.notDeepEqual(m.camAt(f * F, 9), m.camAt((f - 1) * F, 9), `frame ${f}`);
});

test('refused, never invented: a missing or non-number value, stop time, label, unit or source throws and names the field; so do two zeros', async () => {
  const m = await load(), ok = params(120, 40);
  for (const bad of [undefined, null, NaN, Infinity, '120']) {
    assert.throws(() => m.pose(1, params(bad, 40)), { name: 'TypeError', message: /a\.value/ });
    assert.throws(() => m.pose(1, params(120, bad)), { name: 'TypeError', message: /b\.value/ });
    assert.throws(() => m.pose(1, { ...ok, stopT: bad }), { name: 'TypeError', message: /stopT/ });
  }
  for (const bad of [undefined, '', '  ', 7]) {
    assert.throws(() => m.texts({ ...ok, unit: bad }), { name: 'TypeError', message: /unit/ });
    assert.throws(() => m.texts({ ...ok, source: bad }), { name: 'TypeError', message: /source/ });
    assert.throws(() => m.texts({ ...ok, a: { value: 1, label: bad } }), { name: 'TypeError', message: /a\.label/ });
  }
  assert.throws(() => m.texts({ ...ok, a: { label: 'Old' } }), { name: 'TypeError', message: /a\.value/ });
  assert.throws(() => m.layout(params(0, 0)), /both 0/);
});

test('texts: every number carries its unit, a real minus sign and thousands commas; decimals are left alone', async () => {
  const m = await load(), t = (v, unit) => m.texts({ ...params(v, 1), unit }).a.value;
  assert.deepEqual([t(-18, '°C'), t(1234567, 'units'), t(1234.56789, 'kWh'), t(40, '%'), t(-5, '$'), t(0, 'kg')], ['−18 °C', '1,234,567 units', '1,234.56789 kWh', '40%', '−$5', '0 kg']);
  assert.equal(m.texts(params(1, 2)).source, 'Source: Test page');
});

test('the scene: paper theme, engine/ imports only, pure source, registered under its own name', async () => {
  const m = await load(), src = templateText('compare3d'), pages = new Set(fs.readdirSync(PAGE_DIR).map((f) => `engine/${f}`));
  assert.equal(m.default.id, 'compare3d'); assert.equal(m.default.theme, 'paper');
  assert.match(src, /export default \{\s*\n\s*id: 'compare3d', theme: 'paper',\s*\n\s*async build\(stage, ctx\)/);
  for (const re of PURE) assert.ok(!re.test(code(src)), String(re));
  for (const s of specifiers(src)) assert.ok(pages.has(s) || s === 'three/addons/geometries/RoundedBoxGeometry.js', s);
  const out = templateSource('compare3d', { beatId: 'cmp-1' });
  assert.deepEqual(out.match(/id: '[a-z0-9-]+'/g), ["id: 'cmp-1'"]);
  assert.equal(m.stopLocal({ stopT: 8.5 }, 6), 2.5, 'stopT is in reel seconds, the scene subtracts the beat start');
});
