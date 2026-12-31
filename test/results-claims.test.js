// Results, checkpoint 2: one side is called better only when the numbers hold it up (eight videos a side, clearly apart,
// visible after rounding), old verdicts are not repeated, and a stale screen cannot turn a suggestion into a rule.
// Each case goes through the answers the screens get.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { addReadings, addVideo, ago, appFor, at, face, liveOf, pkg, statements, voice } from './results-helpers.js';
import { weeklyReport } from '../src/analytics/learning.js';
import { triesModel } from '../public/v5/features/learned/tries.model.js';
import { nextStep } from '../public/v5/features/results/next.model.js';
import { groupsModel } from '../public/v5/features/results/groups.model.js';
import { STRINGS } from '../public/v2/strings/en.js';

const asks = () => face({ scenes: [{ id: 'hook', narration: 'Is your phone slow?' }] });
const tells = () => voice({ scenes: [{ id: 'hook', narration: 'Here is the fix.' }] });
const eight = (from) => Array.from({ length: 8 }, (_, i) => from + i);
/** Skips of one side: the same at 24 h (experiments) and at 72 h (questions, weekly), with 1000 views at both. */
const skips = (value) => [at('reels_skip_rate', value, 24), at('views', 1000, 24), at('reels_skip_rate', value, 72), at('views', 1000, 72)];
const side = (app, content, values) => values.map((value) => addVideo(app.db, { content: content(), readings: skips(value) }));
const sides = (name, faces, voices) => {
  const app = appFor(name);
  return { app, faces: side(app, asks, faces), voices: side(app, tells, voices) };
};
const experiment = async (app) => (await liveOf(app, 'presenter'));
const opening = async (app) => (await app.get('/api/learning/questions')).find((q) => q.key === 'opening').platforms[0];
const rulesOf = async (app) => (await app.get('/api/learning/rules')).rules;
const ruleRow = (app, key) => app.db.get('SELECT * FROM learned_rules WHERE key = ?', key);
const confirm = (app, key, body) => app.post(`/api/learning/rules/${key}/confirm`, body);
const PERCENT_SURE = /\d+\s*%\s*(confidence|likely|sure|chance)/i;

// ---- too early ----------------------------------------------------------------------------------------------------

for (const [name, faces, voices] of [
  ['R4: a middle number one point apart', [25, 22, 24, 30, 27], [26, 28, 28, 0, 1]],
  ['R7 with five a side', [49, 50, 51, 52, 53], [31, 32, 33, 34, 35]],
]) {
  test(`${name}: too early to tell on every screen, and no rule is suggested`, async () => {
    const { app } = sides('early', faces, voices);
    const live = await experiment(app);
    const platform = live.platforms.instagram;
    assert.equal(platform.verdict.label, 'insufficient');
    assert.match(platform.verdict.text, /^Too early to tell: 8 different videos are needed on each side/);
    assert.match(live.verdict, /^Too early to tell/);
    assert.equal(platform.pBetter, null);
    const question = await opening(app);
    assert.deepEqual([question.state, question.leader, question.missing], ['need', null, 3]);
    assert.deepEqual((await rulesOf(app)).filter((r) => r.key.startsWith('presenter.')), []);
    assert.doesNotMatch(weeklyReport(app.db, settingsFor(app.db)).body, /is likely better|did better/);
  });
}

// ---- the positive case: eight a side, clearly apart, both ways round -------------------------------------------------

for (const [faces, voices, leader, variant, key, asked] of [
  [eight(49), eight(31), 'AI voice', 'ai_awaaz', 'presenter.ai_more', 'tells'],
  [eight(31), eight(49), 'Your face', 'chehra', 'presenter.face_more', 'asks'],
]) {
  test(`R7 with eight a side: ${leader} is named on every screen`, async () => {
    const { app } = sides('clear', faces, voices);
    const live = await experiment(app);
    const platform = live.platforms.instagram;
    assert.equal(platform.verdict.label, 'directional');
    assert.ok(platform.verdict.text.startsWith(`"${leader}" did better`), platform.verdict.text);
    assert.match(platform.verdict.text, /8 and 8 videos/);
    assert.ok(live.verdict.includes(`"${leader}" did better`), live.verdict);
    for (const text of [platform.verdict.text, live.verdict]) assert.doesNotMatch(text, PERCENT_SURE);
    const pairs = platform.description;
    assert.equal(pairs.total, 64);
    assert.equal(Math.max(pairs.first, pairs.second), 64);
    assert.ok(pairs.rankP < 0.001);
    assert.notEqual(platform.pBetter, pairs.rankP, 'the rank test is never put in pBetter');
    const question = await opening(app);
    assert.deepEqual([question.state, question.leader], ['ahead', asked]);
    const rows = (await app.get('/api/experiments')).filter((r) => r.variable === 'presenter');
    const [line] = triesModel(rows, await app.get('/api/experiments/live'))[0].platforms;
    assert.match(line.state, /is ahead so far/);
    assert.match(line.pairs, /64 of 64 pairs.*not a chance of winning/);
    const suggested = (await rulesOf(app)).filter((r) => r.key.startsWith('presenter.') && r.status === 'candidate');
    assert.deepEqual(suggested.map((r) => r.key), [key]);
    assert.equal(live.rules.find((r) => r.variant === variant).status, 'candidate');
    assert.ok(weeklyReport(app.db, settingsFor(app.db)).body.includes(`"${leader}" did better`));
  });
}

test('the order of the videos and of their readings never changes the answer', async () => {
  const faces = [49, 61, 50, 58, 52, 55, 63, 51];
  const voices = [31, 44, 33, 42, 35, 36, 47, 38];
  const answers = [];
  for (const reversed of [false, true]) {
    const app = appFor('order');
    const order = (xs) => (reversed ? xs.toReversed() : xs);
    for (const [content, values] of order([[asks, faces], [tells, voices]])) {
      for (const value of order(values)) addVideo(app.db, { content: content(), publishedAt: ago(100 + value), readings: order(skips(value)) });
    }
    const { arms, interval, pBetter, verdict, description } = (await experiment(app)).platforms.instagram;
    answers.push({ arms, interval, pBetter, verdict, description });
  }
  assert.deepEqual(answers[1], answers[0]);
});

for (const [name, faces, voices] of [
  ['the same numbers on both sides', Array(8).fill(40), Array(8).fill(40)],
  ['a difference that rounds away', Array(8).fill(40.2), Array(8).fill(40.4)],
]) {
  test(`${name}: nobody is named`, async () => {
    const { app } = sides('even', faces, voices);
    const platform = (await experiment(app)).platforms.instagram;
    assert.notEqual(platform.verdict.label, 'directional');
    assert.match(platform.verdict.text, /^Too early to tell/);
    assert.deepEqual((await rulesOf(app)).filter((r) => r.key.startsWith('presenter.')), []);
  });
}

// ---- old and stale verdicts --------------------------------------------------------------------------------------

/** A result as the older method stored it: a leader from five a side, "99% likely". */
const OLD_RESULT = JSON.stringify({
  analyzedAt: ago(48), metric: 'skip_rate', atHours: 24, postsConsidered: 10,
  platforms: { instagram: { metric: 'skip_rate', arms: [{ variant: 'chehra', n: 5, median: 30 }, { variant: 'ai_awaaz', n: 5, median: 50 }], leftOut: 0, interval: { low: 20, high: 20, point: 20 }, pBetter: 0.01, verdict: { label: 'directional', text: '"Your face" is likely better on skip_rate: 99% likely.' } } },
});

test('a verdict stored by the older method is worked out again before it is shown', async () => {
  const { app } = sides('old', [30, 30, 30, 30, 30], [50, 50, 50, 50, 50]);
  await experiment(app);
  app.db.run("UPDATE experiments SET result_json = ?, status = 'stopped' WHERE variable = 'presenter'", OLD_RESULT);
  app.db.run('DELETE FROM learned_rules');
  const listed = (await app.get('/api/experiments')).find((e) => e.variable === 'presenter').result.platforms.instagram;
  assert.equal(listed.verdict.label, 'insufficient');
  const summary = await app.get('/api/analytics/summary');
  assert.equal(summary.experiments.find((e) => e.variable === 'presenter').result.platforms.instagram.verdict.label, 'insufficient');
  const live = await experiment(app);
  assert.match(live.verdict, /^Too early to tell/);
  assert.deepEqual((await rulesOf(app)).filter((r) => r.key.startsWith('presenter.')), []);
  assert.doesNotMatch(weeklyReport(app.db, settingsFor(app.db)).body, /99% likely/);
});

/** He types the numbers of his face videos again: now they are no different from the AI voice ones. */
const correct = (app, posts, values) => posts.forEach(({ post }, i) => addReadings(app.db, post, 'instagram', ago(100), [
  at('reels_skip_rate', values[i], 25, { source: 'manual_form', label: '24h' }), at('reels_skip_rate', values[i], 74, { source: 'manual_form', label: '72h' }),
]));

test('a corrected number is in the next read, and reading again writes nothing', async () => {
  const { app, faces } = sides('fresh', eight(49), eight(31));
  await experiment(app);
  correct(app, faces, eight(31));
  const listed = (await app.get('/api/experiments')).find((e) => e.variable === 'presenter').result.platforms.instagram;
  assert.notEqual(listed.verdict.label, 'directional');
  const writes = [];
  const run = app.db.run;
  app.db.run = (...args) => { writes.push(args[0]); return run(...args); };
  await app.get('/api/experiments');
  await app.get('/api/analytics/summary');
  app.db.run = run;
  assert.deepEqual(writes, []);
});

test('an old screen cannot confirm a suggestion whose numbers have changed', async () => {
  const { app, faces } = sides('stale', eight(49), eight(31));
  await experiment(app);
  const [shown] = (await rulesOf(app)).filter((r) => r.key === 'presenter.ai_more');
  assert.ok(shown.rev, 'the screen is told what it is looking at');
  correct(app, faces, eight(31));
  const before = ruleRow(app, 'presenter.ai_more');
  const settings = JSON.stringify(settingsFor(app.db));
  const reply = await confirm(app, 'presenter.ai_more', { seen: shown.rev });
  assert.equal(reply.status, 409);
  assert.match(`${reply.body.error.message} ${reply.body.error.hint}`, /refresh/i);
  assert.deepEqual(ruleRow(app, 'presenter.ai_more'), before, 'nothing changed');
  assert.equal(JSON.stringify(settingsFor(app.db)), settings);
  assert.equal((await rulesOf(app)).find((r) => r.key === 'presenter.ai_more').status, 'expired', 'the next read takes the suggestion back');
  assert.equal((await confirm(app, 'presenter.ai_more', { seen: shown.rev })).status, 409);
  assert.equal(ruleRow(app, 'presenter.ai_more').status, 'expired');
});

test('a suggestion is confirmed only with what the screen showed, and confirming twice has one effect', async () => {
  const { app } = sides('confirm', eight(49), eight(31));
  await experiment(app);
  const [shown] = (await rulesOf(app)).filter((r) => r.key === 'presenter.ai_more');
  assert.equal((await confirm(app, 'presenter.ai_more', {})).status, 409);
  assert.equal(ruleRow(app, 'presenter.ai_more').status, 'candidate');
  const again = (await rulesOf(app)).find((r) => r.key === 'presenter.ai_more');
  assert.equal(again.rev, shown.rev, 'reading again with the same numbers changes nothing');
  assert.equal((await confirm(app, 'presenter.ai_more', { seen: shown.rev })).status, 200);
  const once = ruleRow(app, 'presenter.ai_more');
  assert.equal(once.status, 'confirmed');
  assert.equal((await confirm(app, 'presenter.ai_more', { seen: shown.rev })).status, 200);
  assert.deepEqual(ruleRow(app, 'presenter.ai_more'), once);
});

test('what he chooses himself needs no numbers, and undo and his no stay his', async () => {
  const { app, faces } = sides('own', eight(49), eight(31));
  await experiment(app);
  assert.equal((await confirm(app, 'cuts.clean', {})).status, 200);
  await app.post('/api/learning/rules/presenter.ai_more/undo', {});
  correct(app, faces, eight(31));
  assert.equal((await rulesOf(app)).find((r) => r.key === 'presenter.ai_more').status, 'refuted', 'his no is not rewritten');
  assert.equal((await confirm(app, 'presenter.ai_more', {})).status, 200, 'he may still apply it');
  assert.equal(ruleRow(app, 'cuts.clean').status, 'confirmed');
});

// ---- the weekly report -------------------------------------------------------------------------------------------

/** `values` = share of the video watched by each video of a series. */
const series = (app, name, values) => values.forEach((value) => addVideo(app.db, {
  series: name, content: pkg({ topic: { series: name } }),
  readings: [at('ig_reels_avg_watch_time', value * 350, 72), at('views', 1000, 72)],
}));
const reportOf = (app) => weeklyReport(app.db, settingsFor(app.db)).body;

test('the weekly report names no series from three videos a side', () => {
  const app = appFor('weekly-early');
  series(app, 'Alpha', [70, 71, 72]);
  series(app, 'Beta', [30, 31, 32]);
  const body = reportOf(app);
  assert.match(body, /Too early to tell which series holds people/);
  assert.doesNotMatch(body, /the most of|the least of|more of|Make one more/);
  assert.match(body, /not enough yet/);
});

for (const [better, worse] of [['Alpha', 'Beta'], ['Beta', 'Alpha']]) {
  test(`the weekly report says which series held people longer with eight a side (${better})`, () => {
    const app = appFor('weekly-clear');
    series(app, better, eight(60));
    series(app, worse, eight(30));
    const body = reportOf(app);
    assert.match(body, new RegExp(`On Instagram, people watched more of ${better} than of ${worse}: typical video 64% against 34% \\(8 and 8 videos\\)`));
    assert.match(body, new RegExp(`Make one more ${better} video next week`));
  });
}

test('a report saved by the older method does not repeat its claims', async () => {
  const app = appFor('old-report');
  const body = ['# Weekly report', '', '## What appears to be working',
    '- On Instagram, people watched the most of Alpha: 70% of the video on average, 3 posts, after 3 days.',
    '- Your test "Old test" on Instagram: "A" is likely better on skip_rate: 99% likely.',
    '- 6 posts have numbers so far.', '', '## Three recommended actions',
    '1. Make one more Alpha video next week and look again: 3 posts are a hint, not a rule.', '2. Keep going.'].join('\n');
  app.db.run("INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES ('rep_old', 'weekly', '2026-12-01', '2026-12-07', ?, '{\"strength\":\"weak\"}', ?)", body, ago(200));
  app.db.run("INSERT INTO recommendations (id, kind, title, body, evidence_json, strength, created_at) VALUES ('rec_old', 'weekly', 'x', 'Make one more Alpha video next week and look again: 3 posts are a hint, not a rule.', '{\"reportId\":\"rep_old\"}', 'weak', ?)", ago(200));
  const shown = await app.get('/api/reports/rep_old');
  assert.doesNotMatch(shown.body_md, /the most of|likely|Make one more/);
  assert.match(shown.body_md, /6 posts have numbers so far/);
  assert.match(shown.body_md, /older report/i);
  assert.deepEqual(await app.get('/api/recommendations'), []);
  assert.equal(app.db.get("SELECT body_md FROM reports WHERE id = 'rep_old'").body_md, body, 'the saved report is not rewritten');
});

// ---- the weekly weights ------------------------------------------------------------------------------------------

test('a series moves the plan only when the claim holds, and an older stored state is not used', async () => {
  const app = appFor('weights');
  series(app, 'Alpha', [70, 71, 72, 73]);
  series(app, 'Beta', [30, 31, 32, 33]);
  const early = (await app.post('/api/learning/update', {})).body.data;
  assert.deepEqual(early.seriesWeights, {});
  series(app, 'Alpha', [74, 75, 76, 77]);
  series(app, 'Beta', [34, 35, 36, 37]);
  const clear = await app.get('/api/learning/state');
  assert.deepEqual(Object.keys(clear.seriesWeights).sort(), ['Alpha', 'Beta'], 'new numbers are read, not the stored state');
  assert.ok(clear.seriesWeights.Alpha > 1 && clear.seriesWeights.Beta < 1);
  app.db.run("UPDATE settings SET value_json = ? WHERE key = 'learning_state'", JSON.stringify({ computedAt: ago(1), seriesWeights: { Gamma: 1.5 }, series: [{ name: 'Gamma', n: 9, weight: 1.5, ready: true }], hooks: [] }));
  assert.equal((await app.get('/api/learning/state')).seriesWeights.Gamma, undefined);
  app.db.run("INSERT INTO learning_log (id, title, pattern, evidence_json, status, created_at, updated_at) VALUES ('learn_old', 'Series \"Gamma\" is above your average', 'x', '[{\"key\":\"series:Gamma\"}]', 'hypothesis', ?, ?)", ago(1), ago(1));
  app.db.run("INSERT INTO learning_log (id, title, pattern, evidence_json, status, created_at, updated_at) VALUES ('learn_mine', 'Mine', 'x', '[{\"key\":\"series:Delta\"}]', 'supported', ?, ?)", ago(1), ago(1));
  const log = await app.get('/api/learning');
  assert.deepEqual(log.map((l) => l.id).filter((id) => ['learn_old', 'learn_mine'].includes(id)), ['learn_mine'], 'his own verdict stays');
});

// ---- the cards on Results ----------------------------------------------------------------------------------------

const topicPosts = (app, news, fix) => {
  news.forEach((views) => addVideo(app.db, { platform: 'youtube', pillar: 'news', readings: [at('views', views, 72)] }));
  fix.forEach((views) => addVideo(app.db, { platform: 'youtube', readings: [at('views', views, 72)] }));
};
const cards = async (app) => (await app.get('/api/analytics/summary')).posts;

test('the next-video card needs eight a side', async () => {
  const app = appFor('next-early');
  topicPosts(app, [100, 110, 120], [900, 910, 920]);
  const posts = await cards(app);
  assert.equal(nextStep(posts).kind, 'few');
  assert.equal(groupsModel(posts, 'youtube', 'views').dimensions.find((d) => d.id === 'topic').best, null);
});

for (const [name, news, fix, leader] of [
  ['problem and fix', eight(100), eight(900), 'Problem → fix'],
  ['news', eight(900), eight(100), 'News'],
]) {
  test(`with eight a side the card and the groups name ${name}`, async () => {
    const app = appFor('next-clear');
    topicPosts(app, news, fix);
    const posts = await cards(app);
    const step = nextStep(posts);
    assert.deepEqual([step.kind, step.groups[0].label, step.groups[0].n], ['hint', leader, 8]);
    assert.equal(groupsModel(posts, 'youtube', 'views').dimensions.find((d) => d.id === 'topic').best, leader);
  });
}

test('the older Stats page gives no order to lean on a kind', () => {
  assert.doesNotMatch(`${STRINGS.stats.lesson.gap} ${STRINGS.stats.lesson.hint}`, /lean into/i);
});

// ---- cost ----------------------------------------------------------------------------------------------------------

test('reading stale results, rules and weights runs no query per video', async () => {
  const count = async (n) => {
    const app = appFor('cost');
    side(app, asks, Array.from({ length: n }, (_, i) => 49 + (i % 8)));
    side(app, tells, Array.from({ length: n }, (_, i) => 31 + (i % 8)));
    await experiment(app);
    await app.post('/api/learning/update', {});
    addVideo(app.db, { readings: [at('views', 1, 72)] }); // every stored answer is now out of date
    const run = (url) => statements(app.db, () => app.get(url));
    return [await run('/api/experiments'), await run('/api/analytics/summary'), await run('/api/learning/state'), await run('/api/learning/rules')];
  };
  assert.deepEqual(await count(24), await count(12));
});
