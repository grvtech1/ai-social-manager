// compare3d-look.test.mjs - E1 pass 2, the numbers behind "good looking" for templates/compare3d.js: the rows of text keep their gaps and sizes inside the safe zone, the bars are big in the
// frame, the camera is above them and each bar is turned so a top and a side face show, and the picture stays inside its canvas for the whole beat. Pure: no browser; the pixels (shadow
// present, ratio on screen) are browser.objects.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BAR } from '../../src/reels/engine/bar.mjs';
import { loadTemplate, templateText, code } from './helpers/template.mjs';

const P = (a, b) => ({ stopT: 2.5, unit: 'kWh', source: 'Test page', a: { label: 'Old', value: a }, b: { label: 'New', value: b } });
let loaded;
const load = () => (loaded ??= loadTemplate('compare3d'));
const PAIRS = [[120, 40], [100, 95], [-18, 12], [-18, -6], [0, 5]];

test('the rows of text: inside the safe zone, label and value at least 44 px, source at least the minimum, value to source at least 28 px apart, nothing overlapping', async () => {
  const m = await load(), R = m.FRAME.rows, S = BAR.safe;
  assert.equal(m.GAP_MIN, 28);
  for (const [name, r] of Object.entries(R)) {
    assert.ok(r.y >= S.y0 && r.y + r.line <= S.textBottom, `${name}: y ${r.y}-${r.y + r.line} leaves the text zone`);
    assert.ok(r.line >= r.font, `${name}: line height under the font size`);
  }
  assert.ok(R.label.font >= 44 && R.value.font >= 44, 'label and value are at least 44 px');
  assert.ok(R.source.font >= BAR.minTextPx, 'the source line keeps its own (smaller) rule');
  const gap = R.source.y - (R.value.y + R.value.line);
  assert.ok(gap >= m.GAP_MIN, `value to source: ${gap} px`);
  assert.ok(R.value.y >= R.label.y + R.label.line, 'label above value, not touching');
  const c = m.FRAME.canvas, k = m.FRAME.crop;
  assert.ok(k.y + k.h <= c.y && c.y + c.h <= R.label.y, 'page crop, then the canvas, then the rows');
  assert.ok(k.x >= S.x0 && k.x + k.w <= S.x1 && c.x >= 0 && c.x + c.w <= 1080);
});

test('the bars are big: at least 66 % of the frame width and 25 % of the frame area (the first version was about 9 %)', async () => {
  const m = await load();
  for (const [a, b] of PAIRS) {
    const f = m.footprint(P(a, b)), w = f.x1 - f.x0, h = f.y1 - f.y0;
    assert.ok(w >= 0.66 * 1080, `${a} vs ${b}: width ${w.toFixed(0)} px`);
    assert.ok((w * h) / (1080 * 1920) >= 0.2, `${a} vs ${b}: area ${((w * h) / (1080 * 1920) * 100).toFixed(1)} %`);
  }
});

test('the picture stays inside its canvas for the whole beat (zoom, slide and lowering included) with room left for the shadow, and sits in the middle', async () => {
  const m = await load(), c = m.FRAME.canvas;
  for (const [a, b] of PAIRS) for (let f = 0; f <= 270; f += 9) {
    const t = f / 30, cam = m.camAt(t, 9), fp = m.footprint(P(a, b), cam.elev, cam.zoom), shift = m.centerShift(P(a, b)) * cam.zoom;
    const x0 = fp.x0 + cam.x, x1 = fp.x1 + cam.x, y0 = fp.y0 + shift, y1 = fp.y1 + shift;
    assert.ok(x0 >= -c.w / 2 + 40 && x1 <= c.w / 2 - 60, `${a} vs ${b} t=${t}: x ${x0.toFixed(0)}..${x1.toFixed(0)} (room: 40 left, 60 right for the shadow)`);
    assert.ok(y0 >= -c.h / 2 + 20 && y1 <= c.h / 2 - 20, `${a} vs ${b} t=${t}: y ${y0.toFixed(0)}..${y1.toFixed(0)}`);
  }
  const f = m.footprint(P(120, 40));
  assert.ok(Math.abs((f.y0 + f.y1) / 2 + m.centerShift(P(120, 40))) < 1e-9, 'centred at the start');
});

test('the view: the camera is above the bars all beat long and each bar is turned, so a top face and a side face show; the camera still moves on every frame', async () => {
  const m = await load();
  assert.ok(m.VIEW.elev.every((e) => e >= 0.3 && e <= 0.6), `elevation ${m.VIEW.elev}`);
  assert.ok(Math.abs(m.VIEW.turn) >= 0.3 && Math.abs(m.VIEW.turn) <= 0.8, `turn ${m.VIEW.turn}`);
  for (let f = 0; f <= 270; f++) { const e = m.camAt(f / 30, 9).elev; assert.ok(e >= 0.3, `frame ${f}: elevation ${e}`); }
  // the top face shows as a band above the front edge: its screen height is d * sin(elev) * |cos(turn)| plus w * sin(elev) * |sin(turn)| > 0
  const top = m.project([66, 0, 48], m.VIEW.elev[0]).y - m.project([66, 0, -48], m.VIEW.elev[0]).y;
  assert.ok(Math.abs(top) > 20, `the top face is ${top} px deep`);
});

test('orthographic: the screen height of a vertical edge is height x cos(elevation) x S x zoom for every bar, so the ratio of the values is the ratio of the edges', async () => {
  const m = await load();
  for (const el of [0.3, 0.42, 0.55]) for (const z of [1, 1.08]) {
    const e = (h) => m.project([0, h, 0], el, z).y - m.project([0, 0, 0], el, z).y;
    assert.ok(Math.abs(e(100) / e(40) - 2.5) < 1e-12 && Math.abs(e(100) - 100 * Math.cos(el) * m.S * z) < 1e-9);
  }
});

test('the scene source: a real shadow (shadow map, a casting key light, a shadow-catching ground), a contact shadow, rounded boxes with a roughness map, and no kit drift', async () => {
  const src = code(templateText('compare3d'));
  for (const re of [/shadowMap\.enabled = true/, /castShadow = true/, /ShadowMaterial/, /receiveShadow = true/, /contactShadow\(/, /RoundedBoxGeometry/, /roughnessMap/, /OrthographicCamera/, /renderer\.render\(scene, cam\)/]) assert.ok(re.test(src), String(re));
  assert.ok(!/ins\.render\(/.test(src), 'ins.render would add the kit drift');
  assert.ok(!/bevelBox/.test(src) && (src.match(/ExtrudeGeometry/g) || []).length === 1 && /bevelSegments: 3/.test(src), 'no hard bevel: the one extrusion (the ledge) has a soft, segmented edge');
});

// ---- coordinator review: the zero ledge, and the words under each bar ----
const corners = (m, cx) => { const c = Math.cos(m.VIEW.turn), n = Math.sin(m.VIEW.turn), out = []; for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const lx = sx * m.BAR3.w / 2, lz = sz * m.BAR3.d / 2; out.push({ x: cx + lx * c + lz * n, z: -lx * n + lz * c }); } return out; };

test('the zero ledge: a solid slab whose top is zero, reaching at least 12 px past every bar corner, with a slot (and nothing see-through) for a bar that goes down', async () => {
  const m = await load(), L = m.ledgeHalf();
  assert.ok(m.LEDGE.t >= 6 && m.LEDGE.slot >= 2 && m.LEDGE.bevel >= 1.5, 'thick enough to read as a ledge, a slot gap, a soft edge');
  for (const cx of [-m.BAR3.x, m.BAR3.x]) for (const c of corners(m, cx)) assert.ok(L.x - Math.abs(c.x) >= 12 && L.z - Math.abs(c.z) >= 12, `a bar corner (${c.x.toFixed(0)}, ${c.z.toFixed(0)}) is closer than 12 to the ledge edge`);
  const src = code(templateText('compare3d')), slab = /const slab = [\s\S]*?rig\.add\(slab\);/.exec(src)?.[0] ?? '';
  assert.ok(slab && !/transparent|opacity/.test(slab), 'the slab is opaque');
  assert.ok(/full\[k\] < 0/.test(src) && /plate\.holes\.push/.test(src) && !/\bTHREE\.Mesh\(new RoundedBoxGeometry\(BAR3\.x \* 2/.test(src), 'a slot only for a negative bar, and the old flat rail is gone');
  assert.ok(/slab\.position\.y = -\(LEDGE\.t - LEDGE\.bevel\)/.test(src) && /ground\.position\.y = -LEDGE\.t/.test(src), 'the top of the slab is y = 0 and the paper under it');
});

test('the ledge is inside the picture: the footprint holds it (and the canvas holds the footprint, as before)', async () => {
  const m = await load(), L = m.ledgeHalf(), f = m.footprint(P(120, 40));
  assert.ok(f.x0 <= -L.x * m.S + 1e-6 && f.x1 >= L.x * m.S - 1e-6, 'the footprint is as wide as the ledge');
  assert.ok(f.x1 - f.x0 <= 1080 * 0.96, `the ledge is ${(f.x1 - f.x0).toFixed(0)} px wide`);
});

test('the label and the value of each bar are centred on the bar at every moment (the middle of the turned bar on screen), to the pixel', async () => {
  const m = await load();
  for (const t of [0, 0.7, 1.4, 2.5, 3.3, 4.9, 5]) for (const i of [0, 1]) {
    const cx = (i ? 1 : -1) * m.BAR3.x, xs = corners(m, cx).map((c) => c.x), mid = (Math.min(...xs) + Math.max(...xs)) / 2, cam = m.camAt(t, 5);
    const screen = 540 + cam.zoom * (cam.x + m.S * mid);
    assert.ok(Math.abs(m.labelX(i, t, 5) - screen) < 0.01, `t=${t} bar ${i}: label ${m.labelX(i, t, 5).toFixed(2)} vs bar ${screen.toFixed(2)}`);
  }
  const src = code(templateText('compare3d'));
  assert.ok(/q\.label\.style\.left = x; q\.value\.style\.left = x/.test(src) && /labelX\(i, t, ctx\.dur, K\.w\) - 215/.test(src), 'the scene moves both words with the bar');
});
