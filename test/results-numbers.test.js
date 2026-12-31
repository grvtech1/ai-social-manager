// Results, checkpoint 1: every screen reads the same number for the same post, one video counts once, and the three
// audiences (trial, ordinary, unknown) stay apart. Each case goes through the answers the screens get.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { addReadings, addVideo, ago, appFor, at, face, liveOf, pkg, statements, voice } from './results-helpers.js';
import { dashboardSummary, publishedPosts, weeklyReport } from '../src/analytics/learning.js';
import { outcomeRow } from '../public/v5/features/results/results.model.js';
import { nextStep } from '../public/v5/features/results/next.model.js';
import { groupsModel } from '../public/v5/features/results/groups.model.js';
import { hookResultsView } from '../public/v5/features/results/hooks.view.js';
import { triesModel } from '../public/v5/features/learned/tries.model.js';
import { measured } from '../public/v5/features/results/draw.model.js';
import { atAge } from '../public/v5/features/results/compare.model.js';
import { addTrackedLink } from '../src/analytics/tracked-links.js';

const skip = (value, age = 24, extra = {}) => at('reels_skip_rate', value, age, extra);
const views = (value, age = 24, extra = {}) => at('views', value, age, extra);
const typed = (label) => ({ source: 'manual_form', label });
/** Five (or n) videos of one side, each with 24 h skip and views. `make(i)` adds to the i-th. */
const side = (app, content, skips, make = () => ({})) => skips.map((value, i) => addVideo(app.db, { content, readings: [skip(value), views(1000)], ...make(i) }));
const presenter = async (app) => (await liveOf(app, 'presenter')).platforms.instagram;
const armsN = (platform) => platform.arms.map((a) => a.n);

// ---- one reading (R5) ----------------------------------------------------------------------------------------------

/** 51% read by the app at 24 h, 42% typed by him for that check-in at 25 h; views the same way, and at 72 h. */
function typedBeatsNearer(app, reversed) {
  const rows = [
    skip(51, 24), skip(42, 25, typed('24h')), views(500, 24), views(400, 25, typed('24h')),
    skip(61, 72), skip(48, 74, typed('72h')), views(900, 72), views(800, 74, typed('72h')),
    // typed for another check-in: it never counts here
    skip(7, 25, typed('72h')),
  ];
  return addVideo(app.db, { content: face(), readings: reversed ? rows.toReversed() : rows });
}

for (const reversed of [false, true]) {
  test(`R5: the number he typed for a check-in is the one every screen uses (${reversed ? 'rows reversed' : 'rows as written'})`, async () => {
    const app = appFor();
    const a = typedBeatsNearer(app, reversed);
    // another topic type, so it has its own group in Outcomes
    const b = addVideo(app.db, { content: voice(), pillar: 'news', readings: [skip(30), views(1000)] });
    const compare = await app.get(`/api/analytics/compare?a=${a.post}&b=${b.post}`);
    assert.equal(compare.checkIns[0].a.reels_skip_rate.value, 42, 'Compare, 24 h');
    assert.equal(compare.checkIns[1].a.reels_skip_rate.value, 48, 'Compare, 72 h');
    const platform = await presenter(app);
    assert.equal(platform.arms[0].median, 42, 'the experiment at 24 h');
    const summary = await app.get('/api/analytics/summary');
    const shown = summary.posts.find((p) => p.id === a.post);
    assert.equal(shown.raw.reels_skip_rate, 48, 'the post list and the weekly report, 72 h');
    assert.equal(shown.raw.views, 800);
    assert.equal(shown.rawMeta.reels_skip_rate.source, 'manual_form');
    assert.equal(shown.rawMeta.reels_skip_rate.age, 74, 'the age it was read at is kept');
    const cell = (hours) => summary.outcomes.groups.find((g) => g.windowHours === hours && g.topic === 'problem_fix').rows[0].cells.views.value;
    assert.equal(cell(24), 400, 'Outcomes, 24 h');
    assert.equal(cell(72), 800, 'Outcomes, 72 h');
  });
}

test('R5: the latest correction wins over an earlier typed number and over one typed with no check-in', async () => {
  const app = appFor();
  const a = addVideo(app.db, { content: face(), readings: [views(1000), skip(40, 26, typed('24h')), skip(39, 24, typed('manual')), skip(44, 30, typed('24h'))] });
  assert.equal(publishedPosts(app.db, 24).find((p) => p.id === a.post).raw.reels_skip_rate, 44);
});

test('R5: without a typed number, the nearest reading, then the latest collected, then the one saved last', () => {
  const app = appFor();
  const read = (readings) => { const { post } = addVideo(app.db, { readings }); return publishedPosts(app.db, 24).find((p) => p.id === post).raw.views; };
  assert.equal(read([views(1, 20), views(2, 25)]), 2, 'nearest');
  assert.equal(read([views(3, 28), views(4, 20)]), 3, 'equally near: the later collected, here the later age');
  assert.equal(read([views(5, 24, { collectedAt: ago(1) }), views(6, 24, { collectedAt: ago(2) })]), 5, 'same age: the later collected');
  assert.equal(read([views(0, 24), views(9, 30)]), 0, 'zero is a number');
});

// ---- one video counts once (R2) -------------------------------------------------------------------------------------

function sameVideoFiveTimes(app) {
  const first = addVideo(app.db, { content: face(), publishedAt: ago(200), readings: [skip(10), views(1000)] });
  const second = addVideo(app.db, { content: voice(), publishedAt: ago(200), readings: [skip(60), views(1000)] });
  for (let i = 0; i < 4; i += 1) {
    addVideo(app.db, { video: first.video, content: face(), publishedAt: ago(190 - i), readings: [skip(10), views(1000)] });
    addVideo(app.db, { video: second.video, content: voice(), publishedAt: ago(190 - i), readings: [skip(60), views(1000)] });
  }
  return { first, second };
}

test('R2: one video published five times is one video', async () => {
  const app = appFor();
  sameVideoFiveTimes(app);
  const platform = await presenter(app);
  assert.deepEqual(armsN(platform), [1, 1]);
  assert.equal(platform.verdict.label, 'insufficient');
  assert.equal(platform.excluded.versions, 8);
});

test('R2: a video on both sides counts on neither, and that is said', async () => {
  const app = appFor();
  const { first } = sameVideoFiveTimes(app);
  addVideo(app.db, { video: first.video, content: voice(), publishedAt: ago(150), readings: [skip(20), views(1000)] });
  const live = await liveOf(app, 'presenter');
  assert.deepEqual(armsN(live.platforms.instagram), [0, 1]);
  assert.equal(live.platforms.instagram.excluded.bothSides, 1);
  assert.match(live.lines.join(' '), /1 video is on both sides/);
});

test('R2: the newest published version with the number stands for the video, in any order', () => {
  const app = appFor();
  const old = addVideo(app.db, { publishedAt: ago(200), readings: [views(10, 72)] });
  addVideo(app.db, { video: old.video, publishedAt: ago(90), readings: [views(30, 72)] });
  addVideo(app.db, { video: old.video, publishedAt: ago(150), readings: [views(20, 72)] });
  const summary = dashboardSummary(app.db, settingsFor(app.db));
  assert.deepEqual(summary.byTopic, [{ group: 'instagram · Problem → fix', n: 1, median: 30 }]);
  const cell = summary.outcomes.groups.find((g) => g.windowHours === 72).rows[0];
  assert.equal(cell.posts, 1);
  assert.equal(cell.cells.views.value, 30);
});

test('R2: in an experiment too, the newest published version stands for the video', async () => {
  const app = appFor();
  const old = addVideo(app.db, { content: face(), publishedAt: ago(200), readings: [skip(10), views(600)] });
  addVideo(app.db, { video: old.video, content: face(), publishedAt: ago(90), readings: [skip(30), views(600)] });
  addVideo(app.db, { video: old.video, content: face(), publishedAt: ago(150), readings: [skip(20), views(600)] });
  const platform = await presenter(app);
  assert.deepEqual(platform.arms.find((arm) => arm.variant === 'chehra').median, 30);
});

test('R2: a video whose two versions carry two hook notes is in neither row of Outcomes', () => {
  const app = appFor();
  const note = (chosenBy) => pkg({ hookChoice: { offerId: 'hk_000000000001', chosenBy, text: 'Line', answerRef: null, contentRevision: 1, format: 'video', angle: 'result' } });
  const one = addVideo(app.db, { content: note('owner'), publishedAt: ago(200), readings: [views(10, 72)] });
  addVideo(app.db, { video: one.video, content: note('app'), publishedAt: ago(90), readings: [views(30, 72)] });
  addVideo(app.db, { content: note('owner'), readings: [views(50, 72)] });
  const { outcomes } = dashboardSummary(app.db, settingsFor(app.db));
  assert.equal(outcomes.bothArms, 1);
  const rows = outcomes.groups.find((g) => g.windowHours === 72).rows;
  assert.deepEqual(rows.map((r) => [r.arm, r.posts, r.cells.views.value]), [['owner', 1, 50]]);
});

// ---- three audiences (R1, R8) ---------------------------------------------------------------------------------------

/** Five of his face that are `as`, against five ordinary AI-voice videos: the face side always skips less. */
function facesAs(app, as) {
  side(app, face(), [40, 40, 40, 40, 40], () => as);
  side(app, voice(), [50, 50, 50, 50, 50]);
}
const AUDIENCES = [
  ['trial reels (by hand)', { trial: 'MANUAL' }, 'trial'],
  ['trial reels (by performance)', { trial: 'SS_PERFORMANCE' }, 'trial'],
  ['posted by hand', { mode: 'manual' }, 'unknown'],
  ['options that cannot be read', { options: '{"trial":' }, 'unknown'],
  ['a trial kind nobody knows', { options: '{"trial":"SOMETHING"}' }, 'unknown'],
];

for (const [name, as, audience] of AUDIENCES) {
  test(`R1: ${name} are never held against ordinary posts, and suggest no rule`, async () => {
    const app = appFor();
    facesAs(app, as);
    const platform = await presenter(app);
    assert.deepEqual(armsN(platform), [0, 5]);
    assert.equal(platform.excluded[audience], 5);
    assert.notEqual(platform.verdict.label, 'directional');
    assert.equal(app.db.get('SELECT COUNT(*) AS n FROM learned_rules').n, 0);
    assert.equal(publishedPosts(app.db, 24).filter((p) => p.audience === audience).length, 5);
  });
}

test('R1: two trial sides name no leader either', async () => {
  const app = appFor();
  side(app, face(), [40, 40, 40, 40, 40], () => ({ trial: 'MANUAL' }));
  side(app, voice(), [50, 50, 50, 50, 50], () => ({ trial: 'MANUAL' }));
  const platform = await presenter(app);
  assert.notEqual(platform.verdict.label, 'directional');
  assert.equal(platform.excluded.trial, 10);
});

test('R8: YouTube has no trial setting, and a post made outside the app has no known audience on Instagram', () => {
  const app = appFor();
  addVideo(app.db, { platform: 'youtube', options: '{"trial":"MANUAL"}', readings: [views(100, 72)] });
  addVideo(app.db, { platform: 'instagram', mode: 'manual', readings: [views(0, 72)] });
  assert.deepEqual(publishedPosts(app.db, 72).map((p) => p.audience).sort(), ['ordinary', 'unknown']);
});

test('R8: the comparison of two videos does not call a hand-posted or followed reel an ordinary one', async () => {
  const app = appFor('compare-audience');
  const hand = addVideo(app.db, { mode: 'manual', readings: [views(500)] });
  const sent = addVideo(app.db, { readings: [views(600)] });
  const followed = addTrackedLink(app.db, { platform: 'instagram', title: 'Followed reel', url: 'https://www.instagram.com/reel/abc123DEF99/', publishedAt: ago(100) });
  const pair = await app.get(`/api/analytics/compare?a=${hand.post}&b=${sent.post}`);
  assert.deepEqual(atAge(pair, 24).audiences, [null, 'normal']);
  const { posts } = await app.get('/api/analytics/compare');
  assert.equal(posts.find((p) => p.id === followed.id).audience, 'unknown');
});

test('R8: group medians, Outcomes and the results cards keep the three audiences apart, and a zero stays a zero', () => {
  const app = appFor();
  const read = (n, extra = [at('averageViewPercentage', n, 72)]) => [views(1000, 72), at('ig_reels_avg_watch_time', n * 350, 72), ...extra];
  for (let i = 0; i < 3; i += 1) addVideo(app.db, { readings: read(20) });
  for (let i = 0; i < 3; i += 1) addVideo(app.db, { trial: 'MANUAL', readings: read(90) });
  for (let i = 0; i < 2; i += 1) addVideo(app.db, { mode: 'manual', readings: read(70) });
  const summary = dashboardSummary(app.db, settingsFor(app.db));
  assert.deepEqual(summary.bySeries, [{ group: 'instagram · series-a', n: 3, median: 20 }]);
  assert.equal(summary.outcomes.unknownAudience, 2);
  assert.deepEqual(summary.outcomes.groups.filter((g) => g.windowHours === 72).map((g) => [g.trial, g.posts]).sort(), [[null, 3], ['MANUAL', 3]]);
  const row = outcomeRow(summary.posts, new Date()).platforms.instagram;
  assert.equal(row.n, 8, 'every post counts as posted');
  assert.equal(row.watchSeconds.n, 3, 'only ordinary posts are averaged');
  assert.equal(row.watchSeconds.value, 7);
  assert.equal(groupsModel(summary.posts, 'instagram', 'views').n, 3);
  assert.equal(nextStep(summary.posts).n, 3);
});

// ---- enough seen behind a rate (R3, R6) -----------------------------------------------------------------------------

test('R3: a rate with under 100 views behind it counts for nobody (99, 100, 101)', async () => {
  const app = appFor();
  const make = (content, seen, value) => seen.map((n) => addVideo(app.db, { content, readings: [skip(value), ...(n === null ? [] : [views(n)])] }));
  make(face(), [99, 100, 101, 0, null], 0);
  make(voice(), [2, 2, 2, 2, 2], 50);
  const platform = await presenter(app);
  assert.deepEqual(armsN(platform), [2, 0]);
  assert.equal(platform.excluded.exposure, 8);
});

test('R6: the views must be read within six hours of the rate; the rate is shown and no skips are counted out of it', async () => {
  const app = appFor();
  const far = addVideo(app.db, { content: face(), readings: [skip(30, 16), views(600, 31)] });
  addVideo(app.db, { content: face(), readings: [skip(30, 18), views(600, 24)] });
  addVideo(app.db, { content: face(), readings: [skip(30, 18), views(600, 24.05)] });
  addVideo(app.db, { content: voice(), readings: [skip(50), views(600)] });
  const shown = publishedPosts(app.db, 24).find((p) => p.id === far.post);
  assert.equal(shown.raw.reels_skip_rate, 30, 'the rate is still there to see');
  const platform = await presenter(app);
  assert.deepEqual(armsN(platform), [1, 1], 'exactly six hours counts, a little more does not');
  assert.equal(platform.excluded.exposure, 2);
  assert.equal(platform.arms.find((arm) => arm.variant === 'chehra').median, 30, 'the percentage as reported');
});

test('the weekly learning scores no post of an unknown audience and no share that too few saw', async () => {
  const app = appFor('learn-seen');
  const share = (seen) => [at('ig_reels_avg_watch_time', 7000, 72), views(seen, 72)];
  addVideo(app.db, { readings: share(600) });
  addVideo(app.db, { readings: share(600), mode: 'manual' });
  addVideo(app.db, { readings: share(5) });
  assert.equal((await app.post('/api/learning/update', {})).body.data.scoredPosts, 1);
});

test('a share is drawn only with enough views read beside it, not with views counted a day later', async () => {
  const app = appFor('drawn');
  addVideo(app.db, { readings: [skip(30, 64), views(600, 88)] }); // counted a day after the share was read
  addVideo(app.db, { readings: [skip(30, 72), views(600, 72)] });
  const { posts } = await app.get('/api/analytics/summary');
  assert.equal(measured(posts, 'instagram', 'skipped').rows.length, 1);
});

test('the screens say what was left out and why', async () => {
  const app = appFor();
  side(app, face(), [40, 40, 40], () => ({ trial: 'MANUAL' }));
  side(app, voice(), [50, 50, 50]);
  addVideo(app.db, { mode: 'manual', content: face(), readings: [views(10, 72)] });
  const live = await app.get('/api/experiments/live');
  const rows = await app.get('/api/experiments');
  const [line] = triesModel(rows.filter((r) => r.variable === 'presenter'), live)[0].platforms;
  assert.match(line.counted, /3 Trial Reels are not counted\./);
  const summary = await app.get('/api/analytics/summary');
  assert.match(String(hookResultsView(summary.outcomes)), /1 video is left out: who was shown it is not known\./);
});

// ---- cost -----------------------------------------------------------------------------------------------------------

test('no screen runs a query per video: the statements do not grow with the list', async () => {
  const count = async (n) => {
    const app = appFor();
    const made = [];
    for (let i = 0; i < n; i += 1) {
      made.push(addVideo(app.db, { content: i % 2 ? face() : voice(), readings: [skip(20 + i), views(1000), views(1000, 72), skip(30, 72)] }));
      addReadings(app.db, made[i].post, 'instagram', ago(100), [at('saved', 3, 72), at('reach', 500, 72)]);
    }
    const run = (url) => statements(app.db, () => app.get(url));
    await app.get('/api/experiments/live');
    await app.get('/api/learning/questions');
    return {
      compare: await run(`/api/analytics/compare?a=${made[0].post}&b=${made[1].post}`),
      summary: await run('/api/analytics/summary'),
      live: await run('/api/experiments/live'),
      experiments: await run('/api/experiments'),
      questions: await run('/api/learning/questions'),
      rules: await run('/api/learning/rules'),
      weekly: await statements(app.db, () => weeklyReport(app.db, settingsFor(app.db))),
    };
  };
  assert.deepEqual(await count(40), await count(20));
});
