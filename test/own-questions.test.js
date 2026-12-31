// "Ask your own videos" (row 13.8): ready questions whose two sides the app reads from each published video. The sides are pure;
// the answer and "Keep watching this" are checked on made-up videos in a scratch database. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { analyzeExperiment, publishedPosts } from '../src/analytics/learning.js';
import { keepQuestion, ownAnswers, refreshOwn } from '../src/analytics/own-answers.js';
import { QUESTIONS, metricFor, questionOf, sidesOf } from '../src/learning/own-questions.js';
import { addVideo, appFor, at as reading, face, voice } from './results-helpers.js';
import { askModel } from '../public/v5/features/learned/ask.model.js';

const TZ = 'Asia/Kolkata';
const at = (question, post, variants = QUESTIONS[question].sides([])) => QUESTIONS[question].sideOf(post, variants, { timeZone: TZ });

test('shorter or longer: his own middle length, one length per video; a video without a length takes no side', () => {
  const posts = [[1, 20], [1, 20], [2, 30], [3, 40], [4, 50], [5, null]].map(([contentId, durationSeconds]) => ({ contentId, durationSeconds }));
  const sides = QUESTIONS.length.sides(posts);
  assert.deepEqual(sides, ['under:35', 'from:35'], 'the video posted twice counts once');
  assert.equal(at('length', { durationSeconds: 34.9 }, sides), 'under:35');
  assert.equal(at('length', { durationSeconds: 35 }, sides), 'from:35');
  assert.equal(at('length', { durationSeconds: null }, sides), null);
  assert.equal(QUESTIONS.length.sides([{ contentId: 1 }]), null, 'no length known: no question');
});

test('evening or daytime: by the clock of his time zone, past midnight too', () => {
  const posted = (utc) => at('time', { publishedAt: utc });
  assert.equal(posted('2026-12-01T11:29:00Z'), 'day'); // 16:59
  assert.equal(posted('2026-12-01T11:30:00Z'), 'evening'); // 17:00
  assert.equal(posted('2026-12-01T18:31:00Z'), 'evening'); // 00:01 the next day: still the night
  assert.equal(posted('2026-12-01T23:29:00Z'), 'evening'); // 04:59
  assert.equal(posted('2026-12-01T23:30:00Z'), 'day'); // 05:00
  assert.equal(posted(null), null);
});

test('a number in the title: only YouTube shows a title, and Hindi digits are numbers', () => {
  assert.equal(at('title', { platform: 'youtube', ytTitle: '5 free tools' }), 'number');
  assert.equal(at('title', { platform: 'youtube', ytTitle: '५ काम के टूल' }), 'number');
  assert.equal(at('title', { platform: 'youtube', ytTitle: 'Free tools for notes' }), 'plain');
  assert.equal(at('title', { platform: 'youtube', ytTitle: '' }), null);
  assert.equal(at('title', { platform: 'instagram', ytTitle: '5 free tools' }), null);
});

test('a question in the first line: the first sentence, not a later one', () => {
  const said = (firstLine) => at('opening', { firstLine });
  assert.equal(said('Kya aapka phone slow hai? Ye karo.'), 'asks');
  assert.equal(said('Is your phone slow?'), 'asks');
  assert.equal(said('1.05x is too fast. Why?'), 'tells');
  assert.equal(said('Ye dekho। Kyun?'), 'tells');
  assert.equal(said('A plain line with no stop'), 'tells');
  assert.equal(said('  '), null);
  assert.equal(said(null), null);
});

test('one side empty: the question has videos on one side only and is left out', () => {
  const post = (contentId, firstLine, extra = {}) => ({ contentId, platform: 'youtube', firstLine, ...extra });
  const one = sidesOf([post(1, 'Why?'), post(2, 'Why not?')], 'opening', { timeZone: TZ });
  assert.deepEqual(one.videos, [2, 0]);
  const both = sidesOf([post(1, 'Why?'), post(2, 'So.'), post(3, 'Sample?', { sample: true })], 'opening', { timeZone: TZ });
  assert.deepEqual(both.videos, [1, 1], 'a sample video is not counted');
  assert.deepEqual(both.posts.map((p) => p.experiment.variant), ['asks', 'tells']);
  assert.equal(questionOf('own_opening'), QUESTIONS.opening);
  assert.equal(questionOf('presenter'), null);
  assert.equal(questionOf('own_toString'), null);
});

const readings = (values) => values.map(([variant, raw]) => ({ experiment: { variant }, raw, calc: { skip_rate: raw.reels_skip_rate, avg_view_pct: raw.share } }));

test('length, time and title are judged by views, never by the share watched: a longer video always loses a larger share', () => {
  for (const [key, sides] of [['length', ['under:35', 'from:35']], ['time', ['day', 'evening']], ['title', ['number', 'plain']]]) {
    const posts = readings(sides.map((side) => [side, { views: 9, share: 50 }]));
    assert.equal(metricFor(QUESTIONS[key], posts, sides), 'views', key);
  }
});

test('a number only one video per side has does not beat one that can answer', () => {
  const full = [0, 1, 2, 3].flatMap(() => [['asks', { share: 60 }], ['tells', { share: 50 }]]);
  const posts = readings([...full, ['asks', { stayedToWatchPct: 70 }], ['tells', { stayedToWatchPct: 60 }]]);
  assert.equal(metricFor(QUESTIONS.opening, posts, ['asks', 'tells']), 'avg_view_pct');
});

test('the first line is judged by who left at once: the skip rate, else stayed to watch, else the share watched', () => {
  const of = (asks, tells) => metricFor(QUESTIONS.opening, readings([['asks', asks], ['tells', tells]]), ['asks', 'tells']);
  assert.equal(of({ reels_skip_rate: 40, share: 60 }, { reels_skip_rate: 50, share: 50 }), 'skip_rate');
  assert.equal(of({ stayedToWatchPct: 70, share: 60 }, { stayedToWatchPct: 60, share: 50 }), 'stayedToWatchPct');
  assert.equal(of({ stayedToWatchPct: 70, share: 60 }, { share: 50 }), 'avg_view_pct', 'one side has no stayed to watch');
  assert.equal(of({}, {}), 'skip_rate');
});

/** A published video on YouTube and Instagram: its length, when it went up, its first line and YouTube title, numbers at day 3. */
async function video(db, settings, { seconds, line = 'A plain line.', title = 'A title', published = '2026-10-01T06:00:00Z', yt = {}, ig = {}, takeLines = null }) {
  const item = createContentItem(db, { title: `Made up ${newId('t')}`, series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const scenes = pkg.scenes.map((s, i) => (i ? s : { ...s, narration: line }));
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, scenes, ...(takeLines ? { takePlan: { lines: takeLines } } : {}), platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, title } } }), v.id);
  db.run('UPDATE renders SET duration_s = ? WHERE id = ?', seconds, renderId);
  const approval = db.get('SELECT id FROM approvals WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', item.id);
  for (const [platform, numbers] of [['youtube', yt], ['instagram', ig]]) {
    const post = newId('post');
    db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'published', 'publish', ?, 'https://example.com/r', ?, ?, ?)`, post, item.id, platform, v.id, approval.id, `r${post}`, published, published, published);
    for (const [metric, value] of Object.entries(numbers)) {
      db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, 72, '72h', 'api')", post, platform, metric, value, published);
    }
  }
}

test('the answer: per platform, never a winner below eight a side; Keep watching stores one experiment that counts on', async () => {
  const db = freshDb('own-answers');
  try {
    const settings = settingsFor(db);
    for (let i = 0; i < 4; i += 1) await video(db, settings, { seconds: 20 + i, yt: { averageViewPercentage: 70, views: 100 + i } });
    for (let i = 0; i < 4; i += 1) await video(db, settings, { seconds: 50 + i, yt: { averageViewPercentage: 30, views: 200 + i } });

    const early = ownAnswers(db).find((q) => q.key === 'length');
    const yt = early.platforms.find((p) => p.platform === 'youtube');
    assert.equal(yt.metric, 'views');
    assert.equal(yt.state, 'need');
    assert.equal(yt.leader, null, 'four videos on a side: no winner');
    assert.equal(yt.missing, 4);
    assert.deepEqual(yt.arms, [{ variant: 'under:37', n: 4, value: 101.5, seconds: null }, { variant: 'from:37', n: 4, value: 201.5, seconds: null }]);
  } finally {
    db.close();
  }
});

test('the first line is the first one he kept on Edit, not a sentence he cut', async () => {
  const db = freshDb('own-cut-first');
  try {
    const settings = settingsFor(db);
    const takeLines = [{ text: 'Why is it slow?', status: 'dropped' }, { text: 'Never said?', status: 'missing' }, { text: 'Here is the fix.', status: 'kept' }];
    await video(db, settings, { seconds: 30, line: 'Why is it slow? Here is the fix.', takeLines, yt: { views: 1 } });
    const post = publishedPosts(db, 72).find((p) => p.platform === 'youtube');
    assert.equal(post.firstLine, 'Here is the fix.');
    assert.equal(post.ytTitle, 'A title', 'the post list carries the title its own question reads');
    assert.equal(at('opening', post), 'tells');
  } finally { db.close(); }
});

test('what the weekly report prints names the sides in words, never by their stored keys', async () => {
  const db = freshDb('own-names');
  try {
    const settings = settingsFor(db);
    for (let i = 0; i < 8; i += 1) await video(db, settings, { seconds: 20 + i, line: 'Why is it slow?', yt: { views: 100 + i }, ig: { views: 100 } });
    for (let i = 0; i < 8; i += 1) await video(db, settings, { seconds: 50 + i, yt: { views: 200 + i }, ig: { views: 100 } });
    await video(db, settings, { seconds: 22, yt: { views: 1 } });
    const said = () => ['length', 'opening'].flatMap((key) => Object.values(JSON.parse(keepQuestion(db, key).result_json).platforms).map((r) => r.verdict.text));
    const enough = said().join('\n');
    assert.doesNotMatch(enough, /under:|from:|"asks"|"tells"/);
    assert.match(enough, /"\d+ s or longer"|"Under \d+ s"/);
    db.run("DELETE FROM metric_observations WHERE value > 150");
    const few = said().join('\n');
    assert.match(few, /8 different videos are needed on each side/);
    assert.doesNotMatch(few, /under:|from:|asks: |tells: /);
  } finally { db.close(); }
});

test('the answer with enough videos, kept, stopped and kept again', async () => {
  const db = freshDb('own-keep');
  try {
    const settings = settingsFor(db);
    // The short ones are watched further through, and the long ones are seen twice as much: the answer is the views.
    for (let i = 0; i < 8; i += 1) await video(db, settings, { seconds: 20 + i, line: 'Why is it slow?', yt: { views: 100 + i, averageViewPercentage: 70, averageViewDuration: 14 }, ig: { views: 100 } });
    for (let i = 0; i < 8; i += 1) await video(db, settings, { seconds: 50 + i, yt: { views: 200 + i, averageViewPercentage: 40, averageViewDuration: 22 }, ig: { views: 100 } });

    const answers = ownAnswers(db);
    assert.deepEqual(answers.map((q) => q.key), ['length', 'opening'], 'all in the day and no number in a title: those two are left out');
    const [length] = answers;
    assert.equal(length.watching, false);
    const yt = length.platforms.find((p) => p.platform === 'youtube');
    assert.equal(yt.state, 'ahead');
    assert.equal(yt.metric, 'views');
    assert.match(yt.leader, /^from:/);
    assert.deepEqual(yt.arms.map((a) => a.seconds), [14, 22], 'the seconds watched stand beside, they do not judge');
    const ig = length.platforms.find((p) => p.platform === 'instagram');
    assert.equal(ig.state, 'same');
    assert.deepEqual(ig.arms.map((a) => a.seconds), [null, null]);
    assert.equal(db.get('SELECT COUNT(*) n FROM experiments').n, 0, 'looking stores nothing');

    const kept = keepQuestion(db, 'length');
    assert.equal(kept.status, 'running');
    assert.equal(kept.variable, 'own_length');
    assert.equal(kept.hypothesis, 'Shorter or longer?');
    assert.equal(kept.min_posts_per_arm, 8);
    const stored = JSON.parse(db.get('SELECT result_json FROM experiments WHERE id = ?', kept.id).result_json);
    assert.equal(stored.platforms.youtube.verdict.label, 'directional');

    // New, much longer videos move his middle length; the kept question keeps the one he saw and counts them.
    for (let i = 0; i < 3; i += 1) await video(db, settings, { seconds: 90, yt: { views: 210 } });
    refreshOwn(db);
    const after = ownAnswers(db).find((q) => q.key === 'length');
    assert.equal(after.watching, true);
    assert.deepEqual(after.variants, JSON.parse(kept.variants_json));
    assert.equal(after.platforms.find((p) => p.platform === 'youtube').arms[1].n, 11);
    assert.equal(analyzeExperiment(db, kept.id).platforms.youtube.arms[1].n, 11, 'the daily job reads it the same way');

    db.run("UPDATE experiments SET status = 'stopped' WHERE id = ?", kept.id);
    assert.equal(ownAnswers(db).find((q) => q.key === 'length').watching, false);
    assert.equal(keepQuestion(db, 'length').id, kept.id, 'the same row runs again');
    assert.equal(db.get('SELECT COUNT(*) n FROM experiments').n, 1);
    assert.throws(() => keepQuestion(db, 'title'), /cannot be asked/);
    assert.throws(() => keepQuestion(db, 'nonsense'), /cannot be asked/);
  } finally {
    db.close();
  }
});

test('an answer shows the numbers of the videos it is judged by; one whose views are missing is counted as left out', async () => {
  const db = freshDb('own-one-list');
  const settings = settingsFor(db);
  const put = async (n, line, ig) => { for (let i = 0; i < n; i += 1) await video(db, settings, { seconds: 30, line, ig }); };
  await put(8, 'Why is it slow?', { reels_skip_rate: 25, views: 400 });
  await put(2, 'Why is it slow?', { reels_skip_rate: 95 });
  await put(8, 'Here is the fix.', { reels_skip_rate: 70, views: 400 });
  const ig = ownAnswers(db).find((q) => q.key === 'opening').platforms.find((p) => p.platform === 'instagram');
  // The two have the number but no views, so nothing says how many it was a share of: left out, and said.
  assert.deepEqual([ig.metric, ig.state, ig.leader, ig.without, ig.excluded.exposure], ['skip_rate', 'ahead', 'asks', 0, 2]);
  assert.deepEqual(ig.arms.map((a) => [a.variant, a.n, a.value]), [['asks', 8, 25], ['tells', 8, 70]]);
});

// ---- your own camera, or a made voice -----------------------------------------------------------------------------

/** One published YouTube video for each number of views. */
const made = (app, content, views) => views.forEach((v) => addVideo(app.db, { platform: 'youtube', content: content(), readings: [reading('views', v, 72)] }));
const run = (from, n) => Array.from({ length: n }, (_, i) => from + i);
const speaker = async (app) => (await app.get('/api/learning/questions')).find((q) => q.key === 'speaker');

test('own camera or a made voice: a recorded voice, an avatar, no voice and an unknown speaker are on neither side', () => {
  const side = (presenterMode, ttsProvider) => at('speaker', { presenterMode, ttsProvider });
  assert.deepEqual(QUESTIONS.speaker.sides([]), ['face', 'ai']);
  assert.deepEqual([side('camera', null), side('none', 'sarvam'), side(null, 'upload'), side('avatar', 'sarvam'), side(null, null), side('none', 'camera'), side('none', 'none')], ['face', 'ai', null, null, null, 'face', null]);
  assert.deepEqual(QUESTIONS.speaker.metrics, ['views'], 'never the share watched: it falls with the length');
});

test('eight on each side and clearly apart: the camera is named, by views, in words', async () => {
  const app = appFor('own-speaker');
  made(app, face, run(280, 8));
  made(app, voice, run(30, 9));
  const q = await speaker(app);
  const yt = q.platforms.find((p) => p.platform === 'youtube');
  assert.deepEqual([yt.metric, yt.state, yt.leader], ['views', 'ahead', 'face']);
  assert.deepEqual(yt.arms.map((a) => [a.variant, a.n, a.value]), [['face', 8, 283.5], ['ai', 9, 34]]);
  const [shown] = askModel([q]);
  assert.equal(shown.label, 'Your own camera, or a made voice?');
  assert.deepEqual(shown.platforms[0].sides.map((s) => s.label), ['Your own camera', 'A made voice']);
});

test('own camera: seven on one side names no side, and neither does a tie', async () => {
  const few = appFor('own-speaker-few');
  made(few, face, run(280, 7));
  made(few, voice, run(30, 9));
  const early = (await speaker(few)).platforms[0];
  assert.deepEqual([early.state, early.missing, early.leader], ['need', 1, null]);
  const tie = appFor('own-speaker-tie');
  made(tie, face, run(100, 8));
  made(tie, voice, run(100, 8));
  const same = (await speaker(tie)).platforms[0];
  assert.deepEqual([same.state, same.leader], ['same', null]);
});
