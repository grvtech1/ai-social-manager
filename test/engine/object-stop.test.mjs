// object-stop.test.mjs - P10 E1 step K3: the rules of a compare3d / gauge3d beat (lib/object-stop.mjs), in a shot and in a reel. SHOT-OBJECT = no number without value + unit + source,
// and the value must stand in the exact source text with its sign; SHOT-STOP = the stop is on the frame grid, the finished object holds long enough, and a sound event sits on the
// stop frame, which the cue bridge pins. No browser, no render.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { isShotSpec, matchesShotTemplate } from '../../src/reels/engine/lib/shot-profile.mjs';
import { shown, latestStop, earliestStop, MAX_RATIO } from '../../src/reels/engine/lib/object-stop.mjs';
import { specEvents, toCuesWithReport } from '../../src/reels/engine/lib/sfxcues.mjs';
import { templateSource } from '../../src/reels/engine/lib/templates.mjs';
import { shotCopy } from './helpers/shot.mjs';
import { loadTemplate } from './helpers/template.mjs';

const SRC = { unit: 'kWh', source: 'Test page 2026', sourceId: 'src-77' };
const COMPARE = { ...SRC, stopT: 2.5, a: { label: 'Old fridge', value: 120, text: 'The old fridge used 120 kWh a month' }, b: { label: 'New fridge', value: 40, text: 'the new one 40 kWh' },
  shot: 'crops/p1.png', marks: { a: [0.1, 0.2, 0.2, 0.3], b: [0.6, 0.2, 0.2, 0.3] } };
const GAUGE = { ...SRC, unit: '°C', stopT: 2.5, label: 'Freezer', value: -18, text: 'Keep the freezer at -18 °C or colder', range: [-30, 30] };

/** a 5 s shot (or, with reel = true, the same beat in a normal reel) on the template, with the crop file on disk */
function spec(t, tpl, params, { events = [2.5], reel = false, crop = true, sources = null } = {}) {
  const S = shotCopy(t, (r) => ({ ...r, duration: 5, assets: { 'crops/p1.png': 'p1.png' }, ...(sources ? { sources: 'sources.md' } : {}),
    ...(reel ? { chapters: [{ id: 'one', a: 0, b: 5, label: '// 01' }], transition: { type: 'cut', dur: 0 } } : {}),
    beats: [{ id: 'b1', a: 0, b: 5, scene: 'shot', theme: 'paper', params, events,
      ...(reel ? { headline: { words: [{ w: 'dekho', t: 0.1, key: true }, { w: 'yeh', t: 0.5 }] }, pose: 'point_viewer' } : {}) }] }), () => templateSource(tpl, { beatId: 'b1' }));
  if (crop) fs.writeFileSync(path.join(S.dir, 'p1.png'), 'x');
  return sources ? { ...S, sourcesText: sources } : S;
}
const errors = (S) => lintSpec(S, { range: [0, 5], poses: ['point_viewer'], scanScenes: false }).errors;
const of = (S, code) => errors(S).filter((e) => e.code === code).map((e) => e.msg);
const without = (o, k) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));

test('both templates are shots, and a complete comparison and gauge lint clean', (t) => {
  for (const [tpl, params] of [['compare3d', COMPARE], ['gauge3d', GAUGE], ['gauge3d', { ...GAUGE, value: 12, text: 'from -5 to 12 °C', start: { value: -5, text: 'from -5 to 12 °C' } }]]) {
    assert.equal(matchesShotTemplate(templateSource(tpl, { beatId: 'x' })), tpl);
    const S = spec(t, tpl, params);
    assert.equal(isShotSpec(S.raw), true);
    assert.deepEqual(errors(S), [], tpl);
  }
});

test('SHOT-OBJECT: no value, unit, source, source id, label or source text = refused, and the message names the field', (t) => {
  for (const k of ['unit', 'source', 'sourceId']) for (const [tpl, p] of [['compare3d', COMPARE], ['gauge3d', GAUGE]]) for (const params of [without(p, k), { ...p, [k]: ' ' }]) {
    const got = of(spec(t, tpl, params), 'SHOT-OBJECT');
    assert.ok(got.some((m) => m.includes(`params.${k}`)), `${tpl} ${k}: ${got}`);
  }
  for (const k of ['value', 'text', 'label']) {
    for (const bad of [undefined, null, '', '18']) if (!(bad === '18' && k !== 'value')) {
      assert.ok(of(spec(t, 'gauge3d', { ...GAUGE, [k]: bad }), 'SHOT-OBJECT').some((m) => m.includes(`params.${k}`)), `gauge ${k} ${bad}`);
      assert.ok(of(spec(t, 'compare3d', { ...COMPARE, b: { ...COMPARE.b, [k]: bad } }), 'SHOT-OBJECT').some((m) => m.includes(`params.b.${k}`)), `compare b.${k} ${bad}`);
    }
  }
  for (const params of [undefined, {}, { a: 1, b: null }]) assert.ok(of(spec(t, 'compare3d', params), 'SHOT-OBJECT').length > 0, JSON.stringify(params));
});

test('SHOT-OBJECT: the value must stand in its source text with its sign ("-18" is not "18"), so a flipped or invented number is refused', (t) => {
  const gauge = (value, text) => of(spec(t, 'gauge3d', { ...GAUGE, value, text }), 'SHOT-OBJECT');
  assert.deepEqual(gauge(18, 'Keep it at -18 °C'), ['beat b1: params.value 18 is not in params.text ("Keep it at -18 °C" has -18)']);
  assert.equal(gauge(-18, 'Keep it at 18 °C').length, 1);
  assert.equal(gauge(-18, 'very cold').length, 1);
  for (const text of ['Keep it at −18 °C', 'about –18°C', 'minus 18 degrees', '(-18 °C)']) assert.deepEqual(gauge(-18, text), [], text);
  assert.deepEqual(gauge(18, 'between 10-18 °C'), [], 'a range dash is not a minus');
  assert.ok(of(spec(t, 'gauge3d', { ...GAUGE, start: { value: -5, text: 'nothing here' } }), 'SHOT-OBJECT').some((m) => m.includes('params.start.value')));
  assert.ok(of(spec(t, 'gauge3d', { ...GAUGE, start: { value: -5 } }), 'SHOT-OBJECT').some((m) => m.includes('params.start.text')));
});

test('SHOT-OBJECT: a word of decrease or increase sets the sign the value must have ("fell by 18%" proves -18, not 18)', (t) => {
  const gauge = (value, text) => of(spec(t, 'gauge3d', { ...GAUGE, unit: '%', range: [-30, 30], value, text }), 'SHOT-OBJECT').length;
  assert.equal(gauge(18, 'Sales fell by 18%'), 1);
  assert.equal(gauge(-18, 'Sales fell by 18%'), 0);
  assert.equal(gauge(-18, '18% ghat gaya'), 0);
  assert.equal(gauge(18, '18% kam hua'), 1);
  assert.equal(gauge(18, 'Sales rose by 18%'), 0);
  assert.equal(gauge(-18, 'Sales rose by 18%'), 1);
  assert.equal(gauge(-18, 'Sales fell by -18%'), 1, 'a written minus next to a word of decrease cannot be read: refused');
  assert.equal(gauge(18, 'Sales fell by -18%'), 1);
});

test('SHOT-OBJECT: a year does not prove a shown number (only a value written with its unit, or a year unit, does); a quantity that only looks like a year is not waived in the source line', (t) => {
  const compare = (a, text, extra = {}) => of(spec(t, 'compare3d', { ...COMPARE, a: { label: 'Old', value: a, text }, ...extra }), 'SHOT-OBJECT');
  assert.equal(compare(2026, 'In 2026 the old fridge used 120 kWh').length, 1, 'the year 2026 is not 2,026 kWh');
  assert.deepEqual(compare(120, 'In 2026 the old fridge used 120 kWh'), []);
  assert.deepEqual(compare(2000, 'The old fridge used 2000 kWh a month', { b: { label: 'New', value: 40, text: 'the new one 40 kWh' } }), []);
  assert.equal(compare(120, 'The old fridge used 120 kWh', { source: 'Bill of 2000 kWh, page 4' }).length, 1, 'a quantity in the source line is not a year');
  assert.deepEqual(compare(120, 'The old fridge used 120 kWh', { source: 'IEA report 2026, page 4' }), []);
  assert.equal(compare(120, 'In 2026 the old fridge used 120 kWh', { a: { label: 'Old 2026', value: 120, text: 'In 2026 the old fridge used 120 kWh' } }).length, 1, 'a year in a label is proven by nothing');
});

test('SHOT-OBJECT: a number in a label or unit must be in the source text too; words that do not fit the frame are refused', (t) => {
  assert.equal(of(spec(t, 'gauge3d', { ...GAUGE, label: 'Best of 50' }), 'SHOT-OBJECT').length, 1);
  assert.deepEqual(of(spec(t, 'compare3d', { ...COMPARE, a: { label: 'GPT-5', value: 120, text: 'GPT-5 took 120 kWh' } }), 'SHOT-OBJECT'), []);
  assert.equal(of(spec(t, 'gauge3d', { ...GAUGE, label: 'A label of far too many letters' }), 'SHOT-OBJECT').length, 1);
  assert.equal(of(spec(t, 'gauge3d', { ...GAUGE, source: 'x'.repeat(51) }), 'SHOT-OBJECT').length, 1);
  assert.equal(of(spec(t, 'gauge3d', { ...GAUGE, unit: 'degrees Celsius' }), 'SHOT-OBJECT').length, 1);
});

test('SHOT-OBJECT: a label, unit or source line proves its numbers with their sign, also when they are glued to letters; a year, a date or a page number may stand in the source line', (t) => {
  const gauge = (extra) => of(spec(t, 'gauge3d', { ...GAUGE, ...extra }), 'SHOT-OBJECT').length;
  assert.equal(gauge({ value: -5, text: 'at -5 °C', label: 'At +5' }), 1);
  assert.equal(gauge({ value: -5, text: 'at -5 °C', label: 'At -5' }), 0);
  for (const label of ['Rs500', 'Top10', 'Save 3,5', '५० off']) assert.equal(gauge({ label }), 1, label);
  assert.equal(gauge({ unit: 'x10' }), 1);
  for (const source of ['Saves 90%, Test page', 'Test page 2026%', 'Up to 50 units, page 4', 'Rs500 off, 2026', 'Market 50 test', 'Maybe 50']) assert.equal(gauge({ source }), 1, source);
  for (const source of ['IEA report 2026, page 12', 'Test page, pp. 4-6', 'Test page, 23 Dec 2026', 'Test page, March 3, 2025', 'Page at -18 °C']) assert.equal(gauge({ source }), 0, source);
});

test('SHOT-OBJECT gauge: the range is a scale that holds zero, the start and the value', (t) => {
  for (const range of [undefined, [30, -30], [-10, 30], [-30, -5], ['-30', 30]]) assert.ok(of(spec(t, 'gauge3d', { ...GAUGE, range }), 'SHOT-OBJECT').some((m) => m.includes('params.range')), JSON.stringify(range));
});

test('SHOT-OBJECT compare: a page crop that exists, one mark per number inside it, and not two zeros', (t) => {
  assert.ok(of(spec(t, 'compare3d', without(COMPARE, 'shot')), 'SHOT-OBJECT').some((m) => m.includes('params.shot')));
  assert.ok(of(spec(t, 'compare3d', COMPARE, { crop: false }), 'SHOT-OBJECT').some((m) => m.includes('params.shot')), 'the crop file is missing');
  for (const a of [undefined, [0, 0, 1], [0.9, 0, 0.2, 0.5], [-0.1, 0, 0.5, 0.5], [0, 0, 0, 0.5], ['0', 0, 1, 1]]) {
    assert.ok(of(spec(t, 'compare3d', { ...COMPARE, marks: { ...COMPARE.marks, a } }), 'SHOT-OBJECT').some((m) => m.includes('params.marks.a')), JSON.stringify(a));
  }
  const zero = { label: 'x', value: 0, text: 'was 0 kWh' };
  assert.ok(of(spec(t, 'compare3d', { ...COMPARE, a: zero, b: zero }), 'SHOT-OBJECT').some((m) => m.includes('both 0')));
});

test('SHOT-OBJECT compare: two values further apart than the template can draw truthfully (75 : 1) are refused at lint time, not at render', (t) => {
  const pair = (a, b) => of(spec(t, 'compare3d', { ...COMPARE, a: { label: 'A', value: a, text: `was ${a} kWh` }, b: { label: 'B', value: b, text: `now ${b} kWh` } }), 'SHOT-OBJECT');
  assert.equal(MAX_RATIO, 75);
  for (const [a, b] of [[1, 1000], [-1, 1000], [1000, 1], [2, 151], [1, -1000]]) assert.ok(pair(a, b).some((m) => m.includes('too small')), `${a} vs ${b}`);
  for (const [a, b] of [[1, 75], [2, 150], [0, 1000], [120, 40], [-18, 12]]) assert.deepEqual(pair(a, b), [], `${a} vs ${b}`);
});

test('the lint limit is the template limit', async () => {
  assert.equal((await loadTemplate('compare3d')).MAX_RATIO, MAX_RATIO);
});

test('SHOT-STOP: the stop is a time inside the beat, on the frame grid, and the finished object holds for 1 s before the last frame', (t) => {
  const stop = (stopT, events = [stopT]) => of(spec(t, 'gauge3d', { ...GAUGE, stopT }, { events }), 'SHOT-STOP');
  for (const bad of [undefined, null, '2.5', 0, 5, 9]) assert.ok(stop(bad, [2.5]).some((m) => m.includes('params.stopT')), String(bad));
  assert.deepEqual(stop(2.51), ['beat b1: the stop time 2.51 s is not on a frame (30 fps): use 2.5 s (frame 75)']);
  const last = latestStop('gauge3d', 5, 30);
  assert.equal(Math.round(last * 30), 119);
  assert.deepEqual(stop(last), []);
  assert.deepEqual(stop(120 / 30), [`beat b1: the finished object must hold 30 frames after the stop: the latest stop is ${last} s (frame 119)`]);
});

test('SHOT-STOP: the stop leaves the 1.1 s of motion after the beat start, in both objects', (t) => {
  assert.equal(Math.round(earliestStop('gauge3d', 0, 30) * 30), 33);
  assert.equal(Math.round(earliestStop('compare3d', 2, 30) * 30), 93);
  for (const [tpl, p] of [['gauge3d', GAUGE], ['compare3d', COMPARE]]) {
    const stop = (stopT) => of(spec(t, tpl, { ...p, stopT }, { events: [stopT] }), 'SHOT-STOP');
    assert.deepEqual(stop(33 / 30), []);
    assert.deepEqual(stop(32 / 30), [`beat b1: the motion needs 33 frames before the stop: the earliest stop is ${33 / 30} s (frame 33)`]);
  }
});

test('SHOT-STOP: a sound event must sit on the stop frame, and the bridge pins it with the id <beat>-stop', (t) => {
  for (const events of [[], [2], null]) assert.deepEqual(of(spec(t, 'compare3d', COMPARE, { events }), 'SHOT-STOP'), ['beat b1: no sound event at the stop time 2.5 s: add 2.5 to events'], JSON.stringify(events));
  const ev = specEvents(spec(t, 'compare3d', COMPARE, { events: [2.45, 2.5] }));
  assert.deepEqual(ev.filter((e) => e.pin).map((e) => [e.t, e.id]), [[2.5, 'b1-stop']]);
  const r = toCuesWithReport(ev, { names: new Set(['click', 'whoosh', 'pop']) });
  assert.deepEqual(r.cues.map((c) => c.t), [2.45, 2.5]);
});

test('in a normal reel: the same rules, and the shown numbers (not the ids or the colour) are checked against the sources file', (t) => {
  const reel = (params, o = {}) => spec(t, 'gauge3d', params, { reel: true, ...o });
  for (const code of ['SHOT-OBJECT', 'SHOT-STOP']) assert.deepEqual(of(reel(GAUGE), code), []);
  assert.equal(of(reel({ ...GAUGE, value: 18 }), 'SHOT-OBJECT').length, 1);
  assert.equal(of(reel({ ...GAUGE, stopT: 2.51 }, { events: [2.51] }), 'SHOT-STOP').length, 1);
  assert.deepEqual(of(reel({ ...GAUGE, color: '#E8590C' }, { sources: 'Keep it at -18 °C' }), 'NUMBER'), []);
  assert.equal(of(reel(GAUGE, { sources: 'nothing' }), 'NUMBER').length, 1);
});

test('shown() is the function the templates draw with', async () => {
  assert.equal(shown.toString().replaceAll('\r\n', '\n'), (await loadTemplate('compare3d')).shown.toString().replaceAll('\r\n', '\n'));      // the two files may differ in line ends
});
