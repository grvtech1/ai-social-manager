// browser.objects.test.mjs - P10 E1 step K4: the compare3d and gauge3d scenes in a real page (as browser.repair.test.mjs: takes the render lock, one chrome at a time, the lead runs it).
//  1. stills one frame before the stop, on it, one after, and on the last frame (OBJECT_STILLS_DIR keeps them for the eye check): a clean page, light paper, the values hidden before the
//     stop and shown from it on, no text box outside its place, and the object itself is there: the bars' silhouettes differ by the ratio of the values (orthographic view, so exactly), the feet sit where the zero line says, a shadow touches the foot, the needle leans to its side, the dial is big and rests on a shadow, 28 px between the rows and the source.
//  2. seek-safety: the pixels of the same frames in reverse order, with a jump to the end before each, equal the forward ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { checkBoxes } from '../../src/reels/engine/lib/gate.mjs';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { withSession } from '../../src/reels/engine/lib/session.mjs';
import { SHOT_HIDE } from '../../src/reels/engine/lib/shot-profile.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { templateSource } from '../../src/reels/engine/lib/templates.mjs';
import { HERE } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { frameRgb } from './helpers/range-fixture.mjs';
import { loadTemplate } from './helpers/template.mjs';

const FPS = 30, STOP = 2.5, DUR = 5, S0 = STOP * FPS, LAST = DUR * FPS - 1, MIN_LUMA = 110;
const work = makeTmp(test, 'objects-fx-');
const stillsDir = process.env.OBJECT_STILLS_DIR ? path.resolve(process.env.OBJECT_STILLS_DIR) : path.join(work, 'stills');
fs.mkdirSync(stillsDir, { recursive: true });
fs.mkdirSync(path.join(work, 'scenes'));
fs.copyFileSync(path.join(HERE, 'fixtures', 'mouth.json'), path.join(work, 'mouth.json'));

/** a plain grey w x h png standing in for a page crop (no real page, no claim) */
function greyPng(w, h) {
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8;            // 8 bit, greyscale
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.alloc((w + 1) * h, 220))), chunk('IEND', Buffer.alloc(0))]);
}
fs.writeFileSync(path.join(work, 'crop.png'), greyPng(1200, 300));

const SRC = { stopT: STOP, source: 'Test fixture, not a real source', sourceId: 'fixture' };
const side = (label, value, unit) => ({ label, value, text: `${label} ${value} ${unit}` });
const compare = (a, b, unit) => ({ ...SRC, unit, a: side('Side A', a, unit), b: side('Side B', b, unit), shot: 'crop.png', marks: { a: [0.1, 0.2, 0.2, 0.5], b: [0.6, 0.2, 0.2, 0.5] } });
const CASES = [
  ['compare', 'compare3d', compare(120, 40, 'kWh'), ['compare-value-a', 'compare-value-b']],
  ['compare-close', 'compare3d', compare(100, 95, 'kWh'), ['compare-value-a', 'compare-value-b']],
  ['compare-mixed', 'compare3d', compare(-18, 12, '°C'), ['compare-value-a', 'compare-value-b']],
  ['gauge', 'gauge3d', { ...SRC, ...side('Gauge', -18, '°C'), unit: '°C', range: [-30, 30] }, ['gauge-value']],
];

function load(name, tpl, params) {
  fs.writeFileSync(path.join(work, 'scenes', `${name}.js`), templateSource(tpl, { beatId: name }));
  const f = path.join(work, `${name}.spec.json`);
  fs.writeFileSync(f, JSON.stringify({ version: 1, title: name, fps: FPS, duration: DUR, size: [1080, 1920], mouth: { schedule: 'mouth.json' }, assets: { 'crop.png': 'crop.png' }, scenes: { shot: `scenes/${name}.js` },
    beats: [{ id: 'b1', a: 0, b: DUR, scene: 'shot', theme: 'paper', params, events: [STOP] }] }));
  return loadSpec(f);
}
const run = (S, fn) => withSession(S, { gpu: 'swiftshader', hide: SHOT_HIDE, mouthFile: path.join(work, 'mouth.json'), owner: 'reel engine runner (tests)' }, fn);
const meanLuma = (rgb) => { let s = 0, n = 0; for (let i = 0; i + 2 < rgb.length; i += 3 * 97) { s += 0.2126 * rgb[i] + 0.7152 * rgb[i + 1] + 0.0722 * rgb[i + 2]; n++; } return s / n; };
async function grab(s, f, name) {
  await s.seek(f / FPS);
  const file = path.join(stillsDir, `${name}.png`);
  fs.writeFileSync(file, await s.shot());
  const rgb = frameRgb(file, 0);
  return { rgb, md5: crypto.createHash('md5').update(rgb).digest('hex') };
}

// ---- the object in the pixels (1080 x 1920 rgb24). Thresholds come from the material colours (slate #5B6472, orange #E8590C, paper ~230): the first run on the new look confirms them ----
// compare3d is seen from above and the side by an orthographic camera, so a bar's silhouette is n = k * |height| + c with the SAME c for every bar (equal depth, equal turn) and
// k = cos(elevation) * S * zoom at that frame: the DIFFERENCE of two silhouettes carries the ratio of the values exactly, and the lowest points differ by k * the depth below zero.
const CMP = await loadTemplate('compare3d'), GAU = await loadTemplate('gauge3d');
const at = (rgb, x, y) => { const i = (y * 1080 + x) * 3; return [rgb[i], rgb[i + 1], rgb[i + 2]]; };
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const isSlate = (p) => p[2] - p[0] >= 4 && luma(p) < 185;                                   // bluish and darker than paper (the grey of a shadow has no blue lead)
const isOrange = ([r, , b]) => r > 140 && r - b > 80;
const isInk = (p) => luma(p) < 110 && Math.abs(p[0] - p[2]) < 40;                           // the graphite body of the dial
/** the silhouette of the pixels that pass `test` inside canvas c: the span of rows covered (a row counts from 4 samples), top, bottom, and the lowest masked y of each sampled column */
function silhouette(rgb, c, test) {
  const rows = []; const low = new Map(); let left = Infinity, right = -1;
  for (let y = c.y; y < c.y + c.h; y++) {
    let n = 0;
    for (let x = 0; x < 1080; x += 2) if (test(at(rgb, x, y))) { n++; low.set(x, y); left = Math.min(left, x); right = Math.max(right, x); }
    if (n >= 4) rows.push(y);
  }
  return { n: rows.length ? rows.at(-1) - rows[0] + 1 : 0, top: rows[0], bottom: rows.at(-1), low, left, right };      // n = the span from the top row to the bottom row: the ledge may hide the middle of a bar that hangs through it
}
/** how much darker the paper is just under the lowest points of the middle half of the silhouette (4-20 px) than the same columns further down (60-80 px, out of the shadow): a shadow that touches the object */
function groundDark(rgb, sil, c) {
  const xs = [...sil.low.keys()].sort((a, b) => a - b), mid = xs.slice(Math.floor(xs.length / 4), Math.ceil(xs.length * 3 / 4)), mean = (from, to) => {
    let s = 0, n = 0;
    for (const x of mid) for (let d = from; d <= to; d += 4) { const y = sil.low.get(x) + d; if (y < c.y + c.h + 120) { s += luma(at(rgb, x, y)); n++; } }
    return s / Math.max(1, n);
  };
  return mean(60, 80) - mean(4, 20);
}
function checkBars(rgb, params, what, f) {
  const c = CMP.FRAME.canvas, { elev, zoom } = CMP.camAt(f / FPS, DUR), k = Math.cos(elev) * CMP.S * zoom, L = CMP.layout(params);
  const A = silhouette(rgb, c, isSlate), B = silhouette(rgb, c, isOrange);
  assert.ok(A.n > 20 && B.n > 20, `${what}: no bars in the picture (${A.n} and ${B.n} rows)`);
  const gotDiff = A.n - B.n, wantDiff = (Math.abs(L.a) - Math.abs(L.b)) * k, tol = 0.04 * Math.max(Math.abs(L.a), Math.abs(L.b)) * k + 4;
  assert.ok(Math.abs(gotDiff - wantDiff) <= tol, `${what}: the bars differ by ${gotDiff} px, the values by ${wantDiff.toFixed(0)} px (+-${tol.toFixed(0)})`);
  const gotLow = A.bottom - B.bottom, wantLow = (Math.max(0, -L.a) - Math.max(0, -L.b)) * k;
  assert.ok(Math.abs(gotLow - wantLow) <= 8, `${what}: the feet are ${gotLow} px apart, the zero line says ${wantLow.toFixed(0)}: the zero is not honest`);
  if (params.a.value < 0 && params.b.value > 0) assert.ok(A.bottom > B.bottom + 20, `${what}: the negative bar does not hang below the positive one`);
  // the objects stand on the paper: a shadow touches the foot of each positive bar (the contact shadow, with the soft one around it)
  for (const [sil, v, name] of [[A, params.a.value, 'A'], [B, params.b.value, 'B']]) if (v > 0) assert.ok(groundDark(rgb, sil, c) >= 8, `${what}: no shadow under bar ${name} (${groundDark(rgb, sil, c).toFixed(1)} luma darker than the paper)`);
  // the bars are big: together they cover most of the frame width
  assert.ok((Math.max(A.right, B.right) - Math.min(A.left, B.left)) / 1080 >= 0.55, `${what}: the bars are too small in the frame`);
  return { A, B };
}
/** the label and the value of each bar are centred under it: the middle of the box against the middle of the bar's silhouette (6 px) */
function checkCentres(rep, { A, B }, what) {
  for (const [k, sil] of [['a', A], ['b', B]]) for (const part of ['label', 'value']) {
    const box = rep.boxes.find((b) => b.name === `compare-${part}-${k}`), mid = (sil.left + sil.right) / 2;
    assert.ok(box, `${what}: no ${part} box for bar ${k}`);
    assert.ok(Math.abs(box.x + box.w / 2 - mid) <= 6, `${what}: the ${part} of bar ${k} is centred at ${(box.x + box.w / 2).toFixed(0)}, its bar at ${mid.toFixed(0)}`);
  }
}
function checkNeedle(rgb, { value }, what) {
  const c = GAU.FRAME.canvas;
  let n = 0, sum = 0;
  for (let y = c.y; y < c.y + c.h; y += 2) for (let x = 90; x < 990; x += 2) if (isOrange(at(rgb, x, y))) { n++; sum += x; }
  assert.ok(n > 400, `${what}: no needle in the picture (${n} orange samples)`);
  assert.equal(Math.sign(sum / n - 540), Math.sign(value), `${what}: the needle leans to the wrong side (mean x ${(sum / n).toFixed(0)})`);
  const body = silhouette(rgb, c, isInk);
  assert.ok((body.right - body.left) / 1080 >= 0.6, `${what}: the dial is only ${(100 * (body.right - body.left) / 1080).toFixed(0)} % of the frame width`);
  assert.ok(groundDark(rgb, body, c) >= 6, `${what}: the dial floats, no shadow under it (${groundDark(rgb, body, c).toFixed(1)})`);
}
/** the value / label / start rows keep at least 28 px to the source line (and the source is not smaller than the rule) */
function checkGap(rep, what) {
  const src = rep.boxes.find((b) => b.vis && /source$/.test(b.name)), above = rep.boxes.filter((b) => b.vis && b.kind === 'text' && !/source$/.test(b.name) && b.y < src?.y);
  assert.ok(src && above.length >= 2, `${what}: no source box or no rows above it`);
  const gap = src.y - Math.max(...above.map((b) => b.y + b.h));
  assert.ok(gap >= 28, `${what}: the source line is ${gap.toFixed(0)} px under the last row (minimum 28)`);
  for (const b of above) assert.ok(b.font >= 44, `${what}: ${b.name} is ${b.font} px (minimum 44)`);
}

for (const [name, tpl, params, valueBoxes] of CASES) {
  const S = load(name, tpl, params), frames = [S0 - 1, S0, S0 + 1, LAST], fwd = new Map();

  test(`${name}: stills at stop -1 / 0 / +1 frame and the end: clean page, light paper, the values appear exactly on the stop frame, every text box is in its place`, async () => {
    assert.deepEqual(lintSpec(S, { range: [0, DUR] }).errors, []);
    await run(S, async (s) => {
      for (const f of frames) {
        const g = await grab(s, f, `${name}-f${f}`), rep = await s.report(), bad = [];
        fwd.set(f, g.md5);
        assert.ok(meanLuma(g.rgb) >= MIN_LUMA, `frame ${f}: a dark frame`);
        for (const v of valueBoxes) assert.equal(rep.boxes.find((b) => b.name === v)?.vis, f >= S0, `frame ${f}: ${v}`);
        checkBoxes({ ...rep, headlineLines: [], presenter: null }, (code, t, msg) => bad.push(`${code} ${msg}`));
        assert.deepEqual(bad, [], `frame ${f}`);
        if (f >= S0) { const sil = (tpl === 'compare3d' ? checkBars : checkNeedle)(g.rgb, params, `frame ${f}`, f); checkGap(rep, `frame ${f}`); if (sil) checkCentres(rep, sil, `frame ${f}`); }
      }
      assert.deepEqual(s.logs.filter((l) => /PAGEERROR|HTTP 4/.test(l)), [], 'page errors or 404s');
    });
    assert.equal(new Set(fwd.values()).size, frames.length, 'two stills are the same picture');
  });

  test(`${name}: seek-safety, reverse order with a jump to the end before each seek gives the same pixels`, async () => {
    await run(S, async (s) => {
      for (const f of [...frames].reverse()) { await s.seek(LAST / FPS); assert.equal((await grab(s, f, `${name}-rev-${f}`)).md5, fwd.get(f), `frame ${f}`); }
    });
  });
}
