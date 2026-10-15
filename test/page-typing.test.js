// Typing and clicking on a captured page (a re-creation, 15 Oct: the tip typed into the real form,
// then "Submit"): wrapping, the clock (typing pace, the click after the typing), the cursor's path,
// the key ticks and clicks, and what the camera frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Resvg } from '@resvg/resvg-js';
import { cursorAt, fieldStyle, fieldSvg, planInteraction, typedAt, wrapLines, TYPE_CPS } from '../src/media/page-typing.js';

const TIP = 'I may have information regarding this case.'; // 43 letters
const META = {
  words: [['Submit', 40, 300, 60, 20, 0], ['a', 104, 300, 10, 20, 0], ['Tip', 118, 300, 30, 20, 0], ['Send', 300, 600, 44, 20, 1], ['now', 348, 600, 36, 20, 1]],
  blocks: [[30, 290, 300, 40], [290, 590, 200, 40]],
  fields: [[40, 340, 400, 120, 'textarea', false], [40, 480, 300, 36, 'input', true]],
  buttons: [[40, 500, 90, 36, 'Submit']],
};
const never = () => null;

test('wrapLines: whole words per line, a word wider than the line is broken, a one-line input keeps one line', () => {
  const m = (s) => s.length * 10;
  assert.deepEqual(wrapLines('hello world foo', 60, 15, { measureFn: m }), [{ start: 0, end: 6 }, { start: 6, end: 12 }, { start: 12, end: 15 }]);
  assert.deepEqual(wrapLines('abcdefghij', 30, 15, { measureFn: m }), [{ start: 0, end: 3 }, { start: 3, end: 6 }, { start: 6, end: 9 }, { start: 9, end: 10 }]);
  assert.deepEqual(wrapLines(TIP, 30, 15, { multi: false, measureFn: m }), [{ start: 0, end: TIP.length }]);
  // Every letter is on exactly one line, in order.
  const lines = wrapLines(TIP, 120, 15);
  assert.equal(lines.map((l) => TIP.slice(l.start, l.end)).join(''), TIP);
});

test('fieldStyle: a text box sets several lines; a one-line input centres one', () => {
  assert.equal(fieldStyle(META.fields[0]).multi, true);
  const input = fieldStyle(META.fields[1]);
  assert.equal(input.multi, false);
  assert.ok(input.size >= 12 && input.size <= 18);
});

test('the typing starts once the cursor is in, at a typist\'s pace; the button is pressed after it, with its stamp', () => {
  const p = planInteraction({ meta: META, spec: { type: { field: 0, text: TIP }, click: { text: 'submit', stamp: { text: 'Submitted', kind: 'warn' } } }, wordTime: never, duration: 8 });
  assert.deepEqual(p.missing, []);
  assert.equal(p.type.at, 1.25, 'room for the cursor to come in and click first');
  assert.equal(p.type.cps, TYPE_CPS);
  assert.ok(Math.abs(p.type.end - (1.25 + TIP.length / TYPE_CPS)) < 1e-9);
  assert.ok(Math.abs(p.click.at - (p.type.end + 0.7)) < 1e-9);
  assert.deepEqual(p.click.rect, [40, 500, 90, 36], 'the button the capture recorded');
  assert.equal(p.click.stamp.text, 'Submitted');
  assert.ok(p.click.stamp.at > p.click.at);
  // Sounds: a click into the field, key ticks no closer than 0.1 s while typing, the button's click, the stamp's pop.
  const keys = p.sounds.filter((s) => s.kind === 'key').map((s) => s.t);
  assert.ok(keys.length >= 15 && keys.every((t, i) => i === 0 || t - keys[i - 1] >= 0.1 - 1e-9));
  assert.ok(keys[0] >= p.type.at && keys.at(-1) <= p.type.end);
  assert.deepEqual(p.sounds.filter((s) => s.kind === 'click').map((s) => s.t), [p.type.at - 0.15, p.click.at]);
  assert.equal(p.sounds.filter((s) => s.kind === 'pop').length, 1);
  // The cursor: not there at first, on the field as it clicks, on the button as it clicks.
  assert.equal(cursorAt(p.cursor, 0.1), null);
  const inField = cursorAt(p.cursor, p.type.at - 0.15);
  assert.ok(inField.x > 40 && inField.x < 440 && inField.y > 340 && inField.y < 460, JSON.stringify(inField));
  const onButton = cursorAt(p.cursor, p.click.at);
  assert.ok(Math.abs(onButton.x - 85) < 1 && Math.abs(onButton.y - 518) < 1, JSON.stringify(onButton));
  assert.ok(p.cursor.every((k, i) => i === 0 || k.t > p.cursor[i - 1].t), 'cursor keys move forward in time');
  // The camera frames the field, then the button in a band as wide as the form (not the button alone, at full zoom).
  assert.deepEqual(p.cameraMarks.map((m) => m.rects[0]), [[40, 340, 400, 120], [40, 460, 400, 116]]);
  // Letters appear one by one.
  assert.equal(typedAt(p.type, 1), 0);
  assert.equal(typedAt(p.type, p.type.at + 1), TYPE_CPS);
  assert.equal(typedAt(p.type, 99), TIP.length);
});

test('timed on his words; a click he says early makes the typing finish faster; a short point types faster', () => {
  const at = { likha: 2.0, bheja: 2.4 };
  const p = planInteraction({ meta: META, spec: { type: { field: 0, text: TIP, word: 'likha' }, click: { text: 'Submit', word: 'bheja' } }, wordTime: (w) => at[w] ?? null, duration: 8 });
  assert.equal(p.type.at, 2.0);
  assert.ok(p.type.end <= p.click.at - 0.15 + 1e-9, 'never pressed before the text is in');
  assert.ok(p.type.cps > TYPE_CPS);
  const short = planInteraction({ meta: META, spec: { type: { field: 0, text: TIP } }, wordTime: never, duration: 3 });
  assert.ok(short.type.cps > TYPE_CPS && short.type.end <= 3, 'all typed before the point ends');
  // A one-second point: the cursor comes in fast, all the text goes in, the button is pressed, all within it.
  const tiny = planInteraction({ meta: META, spec: { type: { field: 0, text: TIP }, click: { text: 'Submit' } }, wordTime: never, duration: 1.2 });
  assert.ok(tiny.type.end < tiny.click.at && tiny.click.at < 1.2, JSON.stringify({ end: tiny.type.end, click: tiny.click.at }));
  assert.ok(tiny.cursor[0].t >= 0, 'the cursor starts inside the point');
  assert.ok(tiny.sounds.some((x) => x.kind === 'key'), 'the typing is heard');
});

test('a field or button that is not on the page is named; a label found only in the words still works', () => {
  const p = planInteraction({ meta: META, spec: { type: { field: 5, text: TIP }, click: { text: 'Send now' } }, wordTime: never, duration: 6 });
  assert.deepEqual(p.missing, ['form field 6']);
  assert.equal(p.type, null);
  assert.deepEqual(p.click.rect, [300, 600, 84, 20], 'the words "Send now" on the page');
  const q = planInteraction({ meta: META, spec: { click: { text: 'Pay now' } }, wordTime: never, duration: 6 });
  assert.deepEqual(q.missing, ['Pay now']);
  assert.deepEqual(q.cursor, []);
});

test('fieldSvg: the typed letters, the caret and the focus ring draw (resvg), sized for the zoom', () => {
  const p = planInteraction({ meta: META, spec: { type: { field: 0, text: TIP } }, wordTime: never, duration: 8 });
  const mid = fieldSvg(p.type, p.type.at + 1, 1.5);
  assert.equal(mid.w, Math.ceil((400 + 6) * 1.5));
  assert.match(mid.svg, /I may have information/);
  assert.doesNotMatch(mid.svg, /this case\./, 'not all typed yet');
  assert.match(fieldSvg(p.type, 99, 1.5).svg, /this case\./);
  const png = new Resvg(mid.svg).render();
  assert.equal(png.width, mid.w);
});
