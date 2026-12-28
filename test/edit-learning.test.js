// What his videos teach the next storyboard: his own changes to the AI's choices (two or more make a
// rule) and where viewers left (YouTube's retention curve over each point), as a few plain rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { decisionRules, editPreferences, kindSignals, numbersRules, pointKind, pointRetention, recordDecision } from '../src/analytics/edit-learning.js';
import { parseRequest } from '../src/content/edit-chat.js';
import { newId } from '../src/core/util.js';

test('decisionRules: two or more of the same change become a rule; one is not enough', () => {
  const db = freshDb();
  recordDecision(db, 'cnt_1', 'storyboard.change', { from: 'big', to: 'face', show: null });
  assert.deepEqual(decisionRules(db), []);
  recordDecision(db, 'cnt_2', 'storyboard.change', { from: 'big', to: 'face', show: null });
  recordDecision(db, 'cnt_2', 'storyboard.change', { from: 'quote', to: 'page', show: 'full' });
  recordDecision(db, 'cnt_3', 'storyboard.change', { from: 'face', to: 'page', show: 'full' });
  recordDecision(db, 'cnt_3', 'takes.drop', { dropped: 3, kept: 1 });
  const rules = decisionRules(db);
  assert.ok(rules.some((r) => /replaced a big value card with his face 2 times/.test(r)), rules.join(' | '));
  assert.ok(rules.some((r) => /shows real pages full screen \(2 of 2/.test(r)));
  assert.ok(rules.some((r) => /cuts the words he adds .*3 of 4/.test(r)));
  recordDecision(db, 'cnt_4', 'not-a-kind', {});
  assert.equal(db.get('SELECT COUNT(*) AS n FROM edit_decisions').n, 5, 'an unknown kind is not kept');
  db.close();
});

test('pointRetention: each point keeps the share of viewers the curve says, between its start and end', () => {
  const curve = Array.from({ length: 11 }, (_, i) => ({ ratio: i / 10, audienceWatchRatio: 1 - i * 0.05 }));
  const timings = [{ sceneId: 'a', start: 0, end: 10 }, { sceneId: 'b', start: 10, end: 20 }];
  const points = pointRetention(curve, timings, 20, { a: 'face', b: 'page' });
  assert.equal(points.length, 2);
  assert.ok(Math.abs(points[0].keep - 0.75) < 1e-9, String(points[0].keep));
  assert.equal(points[1].kind, 'page');
  assert.deepEqual(pointRetention(curve.slice(0, 3), timings, 20, {}), [], 'too few curve points');
});

/** One video's loss a second per kind of point. */
const video = (kinds) => Object.fromEntries(Object.entries(kinds).map(([k, lostPerSecond]) => [k, { points: 3, lostPerSecond }]));

test('numbersRules: a kind is compared with his face inside the videos that show both, one vote each, from three such videos', () => {
  const faster = video({ face: 0.01, big: 0.02 });
  assert.deepEqual(numbersRules([faster, faster]), [], 'two videos are too few');
  assert.deepEqual(numbersRules([faster, faster, video({ face: 0.01 }), video({ big: 0.09 })]), [], 'a video with one of the two says nothing about the other');
  assert.deepEqual(numbersRules([faster, faster, faster]), ['In 3 of his 3 videos that show both, viewers left faster during a big value card than during his face: use it less.']);
  const same = video({ face: 0.01, big: 0.01 });
  assert.deepEqual(numbersRules([video({ face: 0.001, big: 0.5 }), same, same, same]), [], 'one weak video is one vote');
  assert.deepEqual(numbersRules([faster, faster, same, same]), [], 'half is not most');
  assert.deepEqual(numbersRules([faster, faster, video({ face: 0.05, big: 0.01 })]), [], 'two votes against one is one video more: too little for a rule');
  const held = video({ face: 0.02, big: 0.01 });
  assert.deepEqual(numbersRules([held, held, same]), ['In 2 of his 3 videos that show both, a big value card held viewers better than his face: use it where it fits.']);
});

test('numbersRules: a page or a quote is the proof, so the numbers never ask for less of it', () => {
  const rules = numbersRules(Array.from({ length: 4 }, () => video({ face: 0.002, page: 0.047, quote: 0.047 })));
  assert.equal(rules.length, 2);
  for (const rule of rules) {
    assert.match(rule, /viewers left faster .*: check its size and time on screen\.$/);
    assert.doesNotMatch(rule, /less/);
  }
});

/** A published YouTube video: a hook, then points of the given kinds (10 s each) that lose this share of the first viewers each. */
function published(db, points, contentId = newId('cnt')) {
  const [version, render, approval, post] = [newId('ver'), newId('rnd'), newId('apr'), newId('post')];
  const at = '2026-10-01T10:00:00Z';
  const no = db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', contentId).n + 1;
  if (no === 1) db.run("INSERT INTO content_items (id, title, state, created_at, updated_at) VALUES (?, 'Made up', 'published', ?, ?)", contentId, at, at);
  const scenes = [{ id: 's0' }, ...points.map(([kind], i) => ({ id: `s${i + 1}`, ...(kind === 'page' ? { broll: { kind: 'page' } } : {}) }))];
  const duration = scenes.length * 10;
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, ?, ?, 'h', 'test', ?)", version, contentId, no, JSON.stringify({ scenes }), at);
  db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?)", render, contentId, version, duration, JSON.stringify({ scenes: scenes.map((s, i) => ({ sceneId: s.id, start: i * 10, end: (i + 1) * 10 })) }), at);
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES (?, ?, ?, ?, 'h', 'approved', 'owner', '[]', ?)", approval, contentId, version, render, at);
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at)
    VALUES (?, ?, 'youtube', ?, ?, 'published', 'publish', ?, ?, ?)`, post, contentId, version, approval, at, at, at);
  const left = [1, 1, ...points.map((_, i) => 1 - points.slice(0, i + 1).reduce((sum, [, lost]) => sum + lost, 0))];
  const curve = left.flatMap((r, i) => [{ ratio: i / scenes.length, audienceWatchRatio: r }, ...(left[i + 1] === undefined ? [] : [{ ratio: (i + 0.5) / scenes.length, audienceWatchRatio: (r + left[i + 1]) / 2 }])]);
  db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, source, raw_json) VALUES (?, 'youtube', 'retention_curve', ?, ?, 168, 'api', ?)", post, curve.length, at, JSON.stringify(curve));
  return contentId;
}

test('two different videos, one of pages and one of his face, teach nothing about pages', () => {
  const db = freshDb();
  published(db, [['page', 0.3], ['page', 0.3], ['page', 0.3]]);
  published(db, [['face', 0.02], ['face', 0.02], ['face', 0.02]]);
  assert.equal(kindSignals(db).length, 2);
  assert.deepEqual(editPreferences(db), [], 'was: the real page ... use it less');
  for (let i = 0; i < 2; i += 1) published(db, [['page', 0.3], ['face', 0.02]]);
  assert.deepEqual(editPreferences(db), [], 'two videos show both');
  const third = published(db, [['page', 0.3], ['face', 0.02]]);
  assert.deepEqual(editPreferences(db), ['In 3 of his 3 videos that show both, viewers left faster during the real page than during his face: check its size and time on screen.']);
  published(db, [['page', 0.3], ['face', 0.02]], third);
  assert.match(editPreferences(db)[0], /^In 3 of his 3 videos/, 'the same video posted again has no second vote');
});

test('editPreferences: his brand rules first, then his decisions; at most eight', () => {
  const db = freshDb();
  for (let i = 0; i < 2; i += 1) recordDecision(db, `c${i}`, 'storyboard.change', { from: 'access', to: 'face' });
  const prefs = editPreferences(db, { doList: ['Show the real thing, never a metaphor'], avoidList: ['Stock footage'] });
  assert.deepEqual(prefs.slice(0, 2), ['Always: Show the real thing, never a metaphor', 'Never: Stock footage']);
  assert.match(prefs[2], /replaced an access map with his face/);
  db.close();
});

test('editPreferences: a long brand list never crowds out what his decisions teach (brand keeps at least four)', () => {
  const db = freshDb();
  const memory = { doList: Array.from({ length: 6 }, (_, i) => `do ${i}`), avoidList: Array.from({ length: 4 }, (_, i) => `avoid ${i}`) };
  assert.deepEqual(editPreferences(db, memory).length, 8, 'no decisions yet: the brand fills all eight');
  for (let i = 0; i < 2; i += 1) recordDecision(db, `c${i}`, 'storyboard.change', { from: 'access', to: 'face' });
  const prefs = editPreferences(db, memory);
  assert.equal(prefs.length, 8);
  assert.match(prefs.at(-1), /replaced an access map with his face/, 'the learned rule is kept');
  assert.equal(prefs.filter((p) => /^(Always|Never): /.test(p)).length, 7);
  db.close();
});

test('pointKind and parseRequest: what a point shows; simple chat requests understood without the AI', () => {
  assert.equal(pointKind({ broll: { kind: 'motion', motion: { type: 'quote' } } }), 'quote');
  assert.equal(pointKind({}), 'face');
  const pkg = { scenes: ['a', 'b', 'c', 'd'].map((id) => ({ id })) };
  assert.deepEqual(parseRequest('point 3 full screen karo', pkg), [{ op: 'show', sceneId: 'c', show: 'full' }]);
  assert.deepEqual(parseRequest('2nd point pe sirf mera chehra', pkg), [{ op: 'face', sceneId: 'b' }]);
  assert.deepEqual(parseRequest('last point dobara', pkg), [{ op: 'redo', sceneId: 'd' }]);
  assert.deepEqual(parseRequest('hook ko half screen', pkg), [{ op: 'show', sceneId: 'a', show: 'half' }]);
  assert.equal(parseRequest('point 9 full', pkg), null, 'no such point');
  assert.equal(parseRequest('make it better', pkg), null, 'the AI reads it');
  assert.equal(parseRequest('point 2 full screen aur face', pkg), null, 'two things at once: the AI reads it');
});

test('his change to a point the storyboard chose is kept as a decision; a point it did not choose is not', async () => {
  const { settingsFor } = await import('./helpers.js');
  const { addVersion, createContentItem } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { setSceneMotion } = await import('../src/content/presenter-actions.js');
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } } });
  const item = createContentItem(db, { title: 'Learn', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const [s1, s2] = [base.scenes[1].id, base.scenes[2].id];
  const storyboard = { madeAt: '2026-10-15T10:00:00.000Z', by: 'ai:gemini/x', approvedAt: null, scenes: [{ sceneId: s1, kind: 'big', by: 'ai', why: 'x', notes: [] }] };
  addVersion(db, item.id, { ...base, storyboard }, { createdBy: 'test' });
  setSceneMotion(db, settings, item.id, { sceneId: s1, motion: { type: 'end', question: 'Aap kya karte ho?' }, show: null });
  setSceneMotion(db, settings, item.id, { sceneId: s2, motion: { type: 'big', value: 'Tokens' }, show: null });
  const rows = db.all("SELECT detail_json FROM edit_decisions WHERE kind = 'storyboard.change'").map((r) => JSON.parse(r.detail_json));
  assert.equal(rows.length, 1, 'only the point the storyboard chose');
  assert.deepEqual([rows[0].from, rows[0].to, rows[0].by], ['big', 'end', 'ai']);
  db.close();
});

test('pointRetention: a curve that stops at 0.99 (as YouTube\'s does) gives the last point the curve\'s end, not its start', () => {
  const curve = Array.from({ length: 100 }, (_, i) => ({ ratio: i / 100, audienceWatchRatio: 1 - i * 0.009 }));
  const points = pointRetention(curve, [{ sceneId: 'a', start: 0, end: 50 }, { sceneId: 'cta', start: 50, end: 100 }], 100, { a: 'face', cta: 'end' });
  const last = points.find((p) => p.sceneId === 'cta');
  assert.ok(last.keep < 0.2, `kept ${last.keep}: the end of the video, not its start`);
});
