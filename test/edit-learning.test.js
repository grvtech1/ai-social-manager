// What his videos teach the next storyboard: his own changes to the AI's choices (two or more make a
// rule) and where viewers left (YouTube's retention curve over each point), as a few plain rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { decisionRules, editPreferences, numbersRules, pointKind, pointRetention, recordDecision } from '../src/analytics/edit-learning.js';
import { parseRequest } from '../src/content/edit-chat.js';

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

test('numbersRules: a kind that loses viewers clearly faster than his face, over two or more videos, becomes a rule', () => {
  const signals = { videos: 3, byKind: { face: { points: 6, lostPerSecond: 0.01 }, big: { points: 4, lostPerSecond: 0.02 }, page: { points: 5, lostPerSecond: 0.007 }, rules: { points: 1, lostPerSecond: 0.05 } } };
  const rules = numbersRules(signals);
  assert.equal(rules.length, 2);
  assert.match(rules[0], /viewers left faster during a big value card \(2\.0% a second\) than during his face \(1\.0%\)/);
  assert.match(rules[1], /the real page held viewers better/);
  assert.deepEqual(numbersRules({ ...signals, videos: 1 }), [], 'one video is not enough');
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
