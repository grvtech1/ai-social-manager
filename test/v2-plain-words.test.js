// R4-V2 wave-2 review L9: words the page shows must be plain English for the person using it. The review found a developer's words in the
// interface: "hex colour code", a file name (data\local-tools.json), "median" and "(n 5)" in Stats. This walks every sentence in strings/en.js
// and fails on those words, so they cannot come back, and checks the Stats charts print the plain version. (no-hinglish-ui.test.js does the
// same walk for Hinglish.) Dependency-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS } from '../public/v2/strings/en.js';
import { chartBars, chartStrip, videoCount } from '../public/v2/features/stats/charts.js';

const leaves = (obj, path = '') => Object.entries(obj).flatMap(([k, v]) => {
  const p = path ? `${path}.${k}` : k;
  if (typeof v === 'string') return [[p, v]];
  return v && typeof v === 'object' ? leaves(v, p) : [];
});

const JARGON = Object.freeze([
  [/\bmedian\b/i, 'median (say "typical")'],
  [/\(n\b|\bn \{|\bn \d/i, 'n for the sample size (say "5 videos")'],
  [/\bhex\b/i, 'hex (say "colour")'],
  [/\.json\b/i, 'a file name (the page says what is set, not where the file is)'],
]);

test('no sentence in strings/en.js uses a developer word the review flagged', () => {
  const found = [];
  for (const [path, text] of leaves(STRINGS)) for (const [re, why] of JARGON) if (re.test(text)) found.push(`${path}: ${why}: "${text.slice(0, 80)}"`);
  assert.deepEqual(found, []);
});

test('the accent colour hint says what to type in plain words', () => {
  const hint = STRINGS.settingsB.f['production.captions.kinetic.accent'].hint;
  assert.match(hint, /cardStyle/, 'the word he must type is still there');
  assert.match(hint, /starts with #/, 'and says what a colour code looks like (a literal colour in a v2 file is refused by v2-route-parse)');
});

test('videoCount keeps one video singular', () => {
  assert.equal(videoCount(1), '1 video');
  assert.equal(videoCount(5), '5 videos');
  assert.equal(videoCount(0), '0 videos');
});

const bars = (rows) => rows.map(([id, yt, ig]) => ({ id, title: `Video ${id}`, lang: '', values: { youtube: yt, instagram: ig }, reasons: { youtube: null, instagram: null } }));

test('the bar charts print the typical value and how many videos it is from, in plain words, wide and narrow', () => {
  const list = bars([['a', 1000, 300], ['b', 1000, 450], ['c', 1000, 300], ['d', 1000, 450]]);
  for (const width of [900, 360]) {
    const svg = chartBars(list, { width });
    assert.match(svg, /YouTube · typical 1,000 · 4 videos/);
    assert.match(svg, /Instagram · typical 375 · 4 videos/);
    assert.doesNotMatch(svg, /median|\(n /i);
  }
  const one = chartBars(bars([['a', 700, null]]), { width: 900 });
  assert.match(one, /YouTube · typical 700 · 1 video</, 'one video is singular');
});

test('the strip chart prints typical and the number of videos for every group, wide and narrow', () => {
  const groups = [
    { key: 'face', label: 'Your face', values: [800, 1000, 1200, 900, 1100], n: 5, median: 1000, q1: 900, q3: 1100 },
    { key: 'ai', label: 'AI voice', values: [400], n: 1, median: 400, q1: null, q3: null },
  ];
  for (const width of [800, 360]) {
    const svg = chartStrip(groups, { width });
    assert.match(svg, />typical 1,000</);
    assert.match(svg, />5 videos</);
    assert.match(svg, />1 video</);
    assert.doesNotMatch(svg, /median|>n \d/i);
  }
});

test('the chart notes explain the dashed line and the tick without the word median', () => {
  const C = STRINGS.stats.chart;
  assert.match(C.barsNote, /typical video/);
  assert.match(C.stripDesc, /typical video/);
  assert.match(C.barsDesc, /typical video/);
});
