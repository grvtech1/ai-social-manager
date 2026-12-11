// App v5 P1D (PR D4): Play all (pure). Which shot is on at time t, on the voice times; the length; the clock text.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { playSpans, shotAt, playLength, clockText } from '../public/v5/features/make/play.model.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const state = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)));

test('spans follow the measured line times', () => {
  const spans = playSpans(state());
  assert.equal(spans.length, 8);
  assert.deepEqual(spans[0], { lineId: 'l1', n: 1, from: 0, to: 4.2 });
  assert.deepEqual(spans[7], { lineId: 'l8', n: 8, from: 41, to: 48.2 });
});

test('shotAt: the shot whose span holds t; -1 before 0 and at or after the end', () => {
  const spans = playSpans(state());
  assert.equal(shotAt(spans, 0), 0);
  assert.equal(shotAt(spans, 4.19), 0);
  assert.equal(shotAt(spans, 4.2), 1);
  assert.equal(shotAt(spans, 16), 3);
  assert.equal(shotAt(spans, 48.1), 7);
  assert.equal(shotAt(spans, 48.2), -1);
  assert.equal(shotAt(spans, -1), -1);
  assert.equal(shotAt([], 1), -1);
});

test('without times each line gets an even share of the length (or 3 s when the length is unknown too)', () => {
  const even = playSpans(state((m) => { m.lines.forEach((l) => { l.start = null; l.end = null; }); return m; }));
  assert.equal(even[1].from, 48.2 / 8);
  const none = playSpans(state((m) => { m.lines.forEach((l) => { l.start = null; l.end = null; }); m.seconds = null; return m; }));
  assert.deepEqual([none[0].from, none[0].to, none[7].to], [0, 3, 24]);
});

test('playLength and clockText', () => {
  assert.equal(playLength(playSpans(state())), 48.2);
  assert.equal(playLength([]), 0);
  assert.equal(clockText(48.2), '0:48');
  assert.equal(clockText(61), '1:01');
  assert.equal(clockText(-3), '0:00');
});
