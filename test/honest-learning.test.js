// W3.3 part 1: the app learns only from labels and numbers that can carry it. A concept video is not a "problem → fix" video, a side needs five videos,
// almost no views is no result, and a suggestion goes away when the numbers stop supporting it. No network, no render.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { claim } from '../public/v5/core/claim.js';
import { analyzeExperiment, dashboardSummary } from '../src/analytics/learning.js';
import { confirmRule, listRules, undoRule } from '../src/learning/rules.js';
import { ensureLiveExperiments, suggestFromResult } from '../src/learning/experiments-live.js';
import { openingTypeOf } from '../src/learning/opening-type.js';
import { topicTypeOf } from '../src/learning/topic-type.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';

test('the topic type is read from the series and the title; a title that says neither counts on no side', () => {
  const of = (title, { series = 'AI Tools', pillar = 'tutorial' } = {}) => topicTypeOf({ title, series, pillar });
  assert.equal(of('Any title', { pillar: 'news' }), 'news');
  assert.equal(of('A new open model: what is free', { series: 'AI news' }), 'news', 'a news series saved under tutorial');
  for (const title of ['Phone slow hai? Ye setting band karo', 'Naya planner free mein: kaise use karein', 'Game ka free APK? Ye scam hai', 'Purane laptop par AI chalao', 'Us app ka sahi tareeka', 'How to fix a full inbox']) {
    assert.equal(of(title), 'problem_fix', title);
  }
  for (const title of ['AI andar se Ep.4: itna bada model sasta kaise?', 'Galat page kyun aata hai (RAG samjho)', 'Open weights vs open source ka farq', 'Token kya hota hai?', 'Embeddings explained']) {
    assert.equal(of(title), 'concept', title);
  }
  assert.equal(of('Cache kya hai, aur ise kaise saaf karein'), 'problem_fix', 'it ends in something to do');
  assert.equal(of('AI andar se Ep.9: ise band karo?'), 'concept', 'the concept series stays one series');
  assert.equal(of('Old phone vs new phone'), null);
  assert.equal(topicTypeOf({}), null);
});

/** A published video of a topic with its views at 72 h on one platform (no render or approval needed to read numbers). */
function post(db, settings, { title, pillar = 'tutorial', views, platform = 'youtube' }) {
  const item = createContentItem(db, { title, series: 'AI Tools', pillar });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  db.run("UPDATE content_versions SET package_json = json_remove(package_json, '$.topic.series') WHERE id = ?", v.id);
  db.run('UPDATE content_items SET title = ?, series = ?, pillar = ? WHERE id = ?', title, 'AI Tools', pillar, item.id); // addVersion takes them from the package
  const approval = newId('apr');
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, reviewer, decision, created_at) VALUES (?, ?, ?, 'h', 'owner', 'approved', '2026-11-01T00:00:00Z')", approval, item.id, v.id);
  const id = newId('post');
  const at = '2026-11-01T13:00:00Z';
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'published', 'publish', ?, ?, ?, ?)`, id, item.id, platform, v.id, approval, `r${id}`, at, at, at);
  db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, 'views', ?, '2026-11-04T13:00:00Z', 72, '72h', 'api')", id, platform, views);
}

const topicExperiment = (db) => ensureLiveExperiments(db).find((e) => e.variable === 'topic_type');
const news = (db, s, views, platform) => views.forEach((v, i) => post(db, s, { title: `News ${i}`, pillar: 'news', views: v, platform }));
const fixes = (db, s, views, platform) => views.forEach((v, i) => post(db, s, { title: `Problem ${i}: ye setting band karo`, views: v, platform }));
const withDb = (name, fn) => {
  const db = freshDb(name);
  try { return fn(db, settingsFor(db, {}), topicExperiment(db)); } finally { db.close(); }
};

test('concept videos do not count against "problem → fix"', () => withDb('hl-concept', (db, s, exp) => {
  news(db, s, [300, 310, 320, 330, 340]);
  fixes(db, s, [300, 305, 315, 325, 335]);
  for (let i = 0; i < 9; i += 1) post(db, s, { title: `AI andar se Ep.${i}: token kya hota hai`, views: 12 });
  const { arms } = analyzeExperiment(db, exp.id).platforms.youtube;
  assert.deepEqual(arms.map((a) => [a.variant, a.n, a.median]), [['problem_fix', 5, 315], ['news', 5, 320]]);
}));

test('seven videos on a side say nothing yet, also for an experiment saved with the old limit of three', () => withDb('hl-eight', (db, s, exp) => {
  db.run('UPDATE experiments SET min_posts_per_arm = 3 WHERE id = ?', exp.id);
  news(db, s, [300, 310, 320, 330, 340, 300, 320, 340]);
  fixes(db, s, [10, 11, 12, 13, 14, 15, 16]);
  const before = analyzeExperiment(db, exp.id);
  assert.equal(before.platforms.youtube.verdict.label, 'insufficient');
  assert.match(before.platforms.youtube.verdict.text, /8 different videos are needed on each side/);
  assert.equal(suggestFromResult(db, exp, before), null);
  fixes(db, s, [17]);
  assert.equal(analyzeExperiment(db, exp.id).platforms.youtube.verdict.label, 'directional');
}));

test('a few hits do not make a kind of video better: views are compared by the typical video', () => {
  const usual = [160, 150, 120, 165, 130, 200, 140, 180];
  const withHits = [150, 130, 190, 140, 160, 1250, 1300, 170, 145, 1200, 155, 135];
  const { leader, support } = claim(usual, withHits);
  assert.deepEqual([leader, support > 0.05 && support < 0.95], [null, true], `no winner (${support})`);
  assert.equal(claim(usual, withHits.map((x) => x + 300)).leader, 1, 'a kind that does better every time still wins');
});

test('0 views against 1 view is no result; 0 against 300 is', () => withDb('hl-no-views', (db, s, exp) => {
  news(db, s, [1, 1, 1, 2, 1, 1, 1, 2], 'facebook');
  fixes(db, s, [0, 0, 0, 0, 0, 0, 0, 0], 'facebook');
  const result = analyzeExperiment(db, exp.id);
  assert.equal(result.platforms.facebook.verdict.label, 'insufficient');
  assert.match(result.platforms.facebook.verdict.text, /almost no views/i);
  assert.equal(suggestFromResult(db, exp, result), null);
  news(db, s, [300, 310, 320, 330, 340, 300, 320, 340]);
  fixes(db, s, [0, 0, 1, 0, 2, 0, 1, 0]);
  assert.equal(analyzeExperiment(db, exp.id).platforms.youtube.verdict.label, 'directional');
}));

test('a suggestion the numbers no longer support is withdrawn, and comes back when they do', () => withDb('hl-withdraw', (db, s, exp) => {
  const run = () => suggestFromResult(db, exp, analyzeExperiment(db, exp.id));
  const rule = () => listRules(db).find((r) => r.key === 'topic.news');
  news(db, s, [300, 310, 320, 330, 340, 300, 320, 340]);
  fixes(db, s, [150, 155, 160, 165, 170, 175, 180, 185]);
  assert.equal(run(), 'topic.news');
  assert.deepEqual([rule().status, rule().evidence[0].arms[0].n], ['candidate', 8]);
  fixes(db, s, [158]);
  assert.equal(run(), null, 'still supported: not a new suggestion');
  assert.equal(rule().evidence[0].arms[0].n, 9, 'but it shows the numbers of today');
  fixes(db, s, Array.from({ length: 20 }, (_, i) => 300 + (i % 5) * 10));
  assert.equal(run(), null);
  assert.equal(rule().status, 'expired');
  assert.match(rule().history.at(-1).why, /numbers no longer support/);
  fixes(db, s, Array(40).fill(90));
  assert.equal(run(), 'topic.news', 'supported again');
  assert.equal(rule().status, 'candidate');
  assert.ok(rule().expiresAt, 'it can run out again');
}));

test('a rule he confirmed or said no to is never touched by the numbers', () => withDb('hl-his-word', (db, s, exp) => {
  news(db, s, [300, 310, 320, 330, 340, 300, 320, 340]);
  fixes(db, s, [150, 155, 160, 165, 170, 175, 180, 185]);
  suggestFromResult(db, exp, analyzeExperiment(db, exp.id));
  confirmRule(db, 'topic.news');
  fixes(db, s, Array(20).fill(900));
  const now = analyzeExperiment(db, exp.id);
  suggestFromResult(db, exp, now);
  const status = (key) => listRules(db).find((r) => r.key === key)?.status;
  assert.equal(status('topic.news'), 'confirmed');
  assert.equal(status('topic.problem_fix'), 'candidate');
  undoRule(db, 'topic.problem_fix');
  assert.equal(suggestFromResult(db, exp, now), null);
  assert.equal(status('topic.problem_fix'), 'refuted');
}));

test('the opening is read from the first spoken words', () => {
  const of = (narration) => openingTypeOf({ scenes: [{ narration }] });
  assert.equal(of('AI ne aaj ek naya kaam kiya'), 'ai_first');
  assert.equal(of('"AI" har jagah hai'), 'ai_first');
  assert.equal(of('Aisa kabhi nahi hua'), 'story', 'a word that only starts with "ai"');
  assert.equal(of('ChatGPT ab naya kaam karta hai'), 'name_first');
  assert.equal(of('Socho aapke paas ek purana phone hai'), 'to_viewer');
  assert.equal(of('Ek dukaan mein kal raat light chali gayi aur phir aap'), 'story', 'the viewer comes after the opening');
  assert.equal(of(''), null);
  assert.equal(openingTypeOf({}), null);
});

test('Results: views per topic type, and the skip rate per opening with the lowest first', () => withDb('hl-results', (db, s) => {
  const opening = (title, narration, skip) => {
    post(db, s, { title, views: 100, platform: 'instagram' });
    const p = db.get("SELECT id, version_id FROM posts WHERE platform = 'instagram' ORDER BY rowid DESC LIMIT 1");
    db.run("UPDATE content_versions SET package_json = json_set(package_json, '$.scenes[0].narration', ?) WHERE id = ?", narration, p.version_id);
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'instagram', 'reels_skip_rate', ?, '2026-11-04T13:00:00Z', 72, '72h', 'api')", p.id, skip);
  };
  opening('Token kya hota hai', 'AI har line ke tukde karta hai', 72);
  opening('Ye setting band karo', 'Ek dukaan mein light chali gayi', 35);
  opening('Purana phone', 'Ek ladke ne kal ye kiya', 45);
  news(db, s, [300]);
  const r = dashboardSummary(db, s);
  assert.deepEqual(r.byOpening, [{ group: 'instagram · A story or a fact', n: 2, median: 40 }, { group: 'instagram · Starts with "AI"', n: 1, median: 72 }]);
  assert.deepEqual(r.byTopic.map((g) => [g.group, g.n]).sort(), [['instagram · How something works', 1], ['instagram · Problem → fix', 1], ['youtube · News', 1]], 'a title that says neither is left out');
  assert.deepEqual(r.byTopic.map((g) => g.group.split(' · ')[0]), ['youtube', 'instagram', 'instagram'], 'one platform at a time, in the usual order');
}));

test('Results: a video published again as a new version counts once, by its newest version', () => withDb('hl-republished', (db, s) => {
  news(db, s, [300, 500], 'instagram');
  const old = db.get('SELECT * FROM posts ORDER BY rowid LIMIT 1');
  const v = addVersion(db, old.content_id, packageFromIdea(getIdea('agents-explained'), s), { createdBy: 'test' });
  db.run("UPDATE content_items SET title = 'News 0', series = 'AI Tools', pillar = 'news' WHERE id = ?", old.content_id);
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, reviewer, decision, created_at) VALUES ('apr-2', ?, ?, 'h', 'owner', 'approved', '2026-11-08T00:00:00Z')", old.content_id, v.id);
  const at = '2026-11-08T13:00:00Z';
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at)
    VALUES ('post-2', ?, 'instagram', ?, 'apr-2', 'published', 'publish', 'r2', ?, ?, ?)`, old.content_id, v.id, at, at, at);
  for (const [id, metric, value] of [['post-2', 'views', 700], ['post-2', 'reels_skip_rate', 40], [old.id, 'reels_skip_rate', 80]]) {
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'instagram', ?, ?, '2026-11-11T13:00:00Z', 72, '72h', 'api')", id, metric, value);
  }
  const r = dashboardSummary(db, s);
  assert.deepEqual(r.byTopic, [{ group: 'instagram · News', n: 2, median: 600 }], 'News 0 counts 700, not 300 and 700');
  assert.deepEqual(r.byOpening.map((g) => [g.n, g.median]), [[1, 40]]);
}));
