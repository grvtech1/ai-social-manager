// Results (ui=3): "where viewers left" and the weekly report, as pure functions. The rows have the shape of the retention, observations and
// reports routes (src/web/api-growth.js); the report text is what src/analytics/learning.js weeklyReport writes. All data is made up.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { clockOf, lineOf, momentsOf, trafficRows, whyNoLine, yAt } from '../public/v5/features/results/where.model.js';
import { parseReport, weeksOf, videosOfWeek, dayWords } from '../public/v5/features/results/report.model.js';
import { freshDb, settingsFor } from './helpers.js';
import { weeklyReport } from '../src/analytics/learning.js';

const curve = [1.1, 0.9, 0.71, 0.7, 0.68, 0.46, 0.45, 0.44, 0.42, 0.4, 0.38].map((r, i) => ({ ratio: i / 10, audienceWatchRatio: r }));
const report = {
  duration: 40, views: 900, hook: { at: 3, kept: 0.82, replays: false },
  drops: [
    { from: 20, to: 22, lost: 0.05, near: [], guess: '5% of viewers left between 20 s and 22 s. Nothing in the edit lines up with it: it may be the topic itself, or chance.' },
    { from: 8, to: 11, lost: 0.22, near: [{ at: 7, kind: 'words', label: '"and here is the trick"' }, { at: 8, kind: 'point', label: 'point 2 starts' }], guess: '22% of viewers left between 8 s and 11 s, as a new point starts: its set-up may be slow. A guess to test: open the point with its result.' },
    { from: 30, to: 31, lost: 0.04, near: [], guess: 'x' },
  ],
  rewatches: [], notes: [],
};

test('the clock of a moment', () => {
  assert.equal(clockOf(0), '0:00');
  assert.equal(clockOf(8.4), '0:08');
  assert.equal(clockOf(75), '1:15');
});

test('the line is made from the real points only; the top grows when replays pass 100', () => {
  const line = lineOf(curve);
  assert.equal(line.top, 1.25);
  assert.equal(line.points.length, 11);
  assert.deepEqual(line.points[0].map(Math.round), [0, 12]);
  assert.deepEqual(line.points.at(-1).map(Math.round), [100, 70]);
  assert.equal(Math.round(yAt(line, 5)), 20, 'between two readings the line is straight');
  assert.equal(line.start, 110);
  assert.equal(line.end, 38);
  assert.equal(lineOf([]), null);
  assert.equal(lineOf([{ ratio: 0.5, audienceWatchRatio: 0.5 }]), null);
  assert.equal(lineOf([null, { ratio: 'x' }]), null);
  assert.equal(lineOf(undefined), null);
});

test('the three moments: the hook and the two biggest drops, in the video’s own order and words', () => {
  const moments = momentsOf(report);
  assert.deepEqual(moments.map((m) => m.words), [
    'At 0:03, 82 of 100 were still watching.',
    'At 0:08, 22 of 100 left. What happened then: point 2 starts.',
    'At 0:20, 5 of 100 left. Nothing in the edit lines up with it.',
  ]);
  assert.equal(moments[1].guess, 'A guess to test: open the point with its result.');
  assert.equal(moments[0].guess, '');
  assert.deepEqual(moments.map((m) => Math.round(m.x * 10) / 10), [7.5, 20, 50]);
  assert.equal(momentsOf({ ...report, drops: [{ from: 8, lost: 0.1, near: [{ kind: 'words', label: '"the trick"' }], guess: '' }] })[1].words,
    'At 0:08, 10 of 100 left. What happened then: you were saying "the trick".');
  assert.deepEqual(momentsOf(null), []);
  assert.equal(momentsOf({ ...report, hook: { at: 3, kept: 1, replays: true }, drops: [] })[0].words,
    'At 0:03, all 100 were still watching. YouTube counts replays, so its own number goes over 100.');
});

test('where the views came from: the newest reading of each place, biggest first; no views, no list', () => {
  const raw = [ // newest first, as the route sends them
    { metric: 'traffic_SHORTS_FEED', value: 610 }, { metric: 'traffic_SEARCH', value: 300 }, { metric: 'traffic_NEW_PLACE', value: 90 },
    { metric: 'views', value: 1000 }, { metric: 'traffic_SHORTS_FEED', value: 20 },
  ];
  assert.deepEqual(trafficRows(raw), [
    { name: 'Shorts feed', views: 610, of100: 61 }, { name: 'YouTube search', views: 300, of100: 30 }, { name: 'New place', views: 90, of100: 9 },
  ]);
  assert.deepEqual(trafficRows([{ metric: 'traffic_SEARCH', value: 0 }]), []);
  assert.deepEqual(trafficRows(undefined), []);
});

test('no line: one reason, from what the app knows', () => {
  assert.equal(whyNoLine({ connected: false, unavailable: [] }), 'noAccount');
  assert.equal(whyNoLine({ connected: true, unavailable: [{ metric: 'retention_curve', reason: 'No retention data returned yet' }] }), 'notSent');
  assert.equal(whyNoLine({ connected: true, unavailable: [] }), 'notAsked');
  assert.equal(whyNoLine({ connected: true, unavailable: undefined }), 'notAsked');
});

test('the report the app writes is read into its own headings and lines, with no long dash', () => {
  const db = freshDb('results-report-model');
  const made = weeklyReport(db, settingsFor(db), new Date('2026-12-20T10:00:00Z'));
  const read = parseReport(made.body);
  assert.deepEqual(read.main.map((s) => s.title), ['What appears to be working', 'What needs improvement', 'Three recommended actions']);
  assert.deepEqual(read.rest.map((s) => s.title), ['Next week\'s plan', 'Costs, errors and integrations']);
  assert.equal(read.intro[0], 'How sure this is: not enough yet. Do not change your plan because of this week alone.');
  assert.equal(read.main[0].items[0], 'No video posted this week has numbers from after 3 days yet, so this report cannot say what worked. It only covers what was made and what went wrong.');
  assert.doesNotMatch(JSON.stringify(read), /[—–]|\*\*/);
});

test('a broken or empty report is not shown as one', () => {
  for (const body of ['', null, undefined, 42, '# Weekly report', 'just a line', '## A heading with nothing under it']) assert.equal(parseReport(body), null, String(body));
});

test('the weekly rows, newest first; other rows and broken ones are left out', () => {
  const r = (id, kind, start, created) => ({ id, kind, period_start: start, period_end: start, created_at: created });
  const weeks = weeksOf([r('a', 'weekly', '2026-12-06', '2026-12-13'), r('b', 'daily_brief', '2026-12-20', '2026-12-20'), r('c', 'weekly', '2026-12-13', '2026-12-20'), null, { kind: 'weekly' }]);
  assert.deepEqual(weeks.map((w) => w.id), ['c', 'a']);
  assert.deepEqual(weeksOf({}), []);
  assert.equal(dayWords('2026-12-06'), '6 Dec');
  assert.equal(dayWords('junk'), 'junk');
});

test('the videos posted in the report’s week, each once, without samples', () => {
  const p = (contentId, publishedAt, extra = {}) => ({ contentId, title: `Video ${contentId}`, publishedAt, platform: 'youtube', ...extra });
  const posts = [p('a', '2026-12-14T12:00:00'), p('a', '2026-12-15T12:00:00'), p('b', '2026-12-20T12:00:00'), p('c', '2026-12-21T12:00:00'),
    p('d', '2026-12-16T12:00:00', { sample: true }), p('e', 'junk')];
  assert.deepEqual(videosOfWeek(posts, '2026-12-14', '2026-12-20'), [{ contentId: 'a', title: 'Video a' }, { contentId: 'b', title: 'Video b' }]);
});
