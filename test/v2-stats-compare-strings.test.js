// Results follow-ups (12 Dec): every word on Compare posts comes from the strings file (public/v2/strings/en.stats-compare.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STRINGS } from '../public/v2/strings/en.js';

// core/dom.js reads `document` when it loads: the same stub test/v2-stats.test.js uses before importing a view.
globalThis.document ??= { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window ??= globalThis;
const { METRICS } = await import('../public/v2/features/stats/stats-compare.js');

const T = STRINGS.stats.compare;

test('every row of the check-in tables has a label in the strings file', () => {
  for (const [platform, rows] of Object.entries(METRICS)) {
    for (const { key } of rows) assert.ok(typeof T.metrics[key] === 'string' && T.metrics[key].length > 0, `${platform}.${key}`);
  }
  assert.deepEqual(Object.keys(T.hours).map(Number), [24, 72, 168]);
  assert.deepEqual(Object.keys(T.platforms), ['youtube', 'instagram']);
});

test('the screen file has no English words of its own outside the strings file', () => {
  const raw = fs.readFileSync(new URL('../public/v2/features/stats/stats-compare.js', import.meta.url), 'utf8');
  // Comments are not shown on screen (and their apostrophes would pair up as fake strings): drop them first.
  const source = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  const quoted = [
    ...[...source.matchAll(/'([^'\n]*)'/g)].map((m) => m[1]),
    ...[...source.matchAll(/"([^"\n]*)"/g)].map((m) => m[1]),
    // template text between ${...} parts and outside tags is what a person reads
    ...[...source.matchAll(/`([^`]*)`/g)].flatMap((m) => m[1].replace(/\$\{[^}]*\}/g, '\n').replace(/<[^>]*>/g, '\n').split('\n')).map((s) => s.trim()),
  ];
  const classList = (s) => s.split(/\s+/).every((t) => /^[a-z]+(-[a-z0-9]+)+$/.test(t)); // "st-compare-pickers st-compare-entry-pair"
  const words = quoted.filter((s) => /[A-Za-z]{3,} [A-Za-z]{2,}/.test(s) && !classList(s));
  assert.deepEqual(words, [], 'move these into en.stats-compare.js');
  for (const label of [...Object.values(T.hours), ...Object.values(T.metrics), ...Object.values(T.platforms)]) {
    assert.ok(!quoted.includes(label), `"${label}" is typed in the screen file; use the strings file`);
  }
});
