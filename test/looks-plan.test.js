// P1B B1: planLooks = the entries the plan route writes: one per line without a valid look. Pure.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-plan.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { planLooks } from '../src/looks/plan.js';
import { lineHash } from '../src/looks/text-hash.js';
import { AI_LOOKS } from '../src/looks/catalog.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';

const scenes = Object.freeze([
  Object.freeze({ id: 's1', narration: 'Look at this.' }),
  Object.freeze({ id: 's2', narration: 'The page says so.', broll: Object.freeze({ kind: 'page', assetId: 'a1' }) }),
  Object.freeze({ id: 's3', narration: 'One number: 40.', broll: Object.freeze({ kind: 'motion', motion: Object.freeze({ type: 'big' }) }) }),
]);

test('every line without a look gets an entry: look, reason, text hash and the rev to compare against', () => {
  const entries = planLooks({ scenes, storyboard: null, rows: [] });
  assert.deepEqual(entries.map((e) => [e.lineId, e.look, e.rev, e.textHash]), [
    ['s1', 'face', 0, lineHash('Look at this.')],
    ['s2', 'screen', 0, lineHash('The page says so.')],
    ['s3', 'text', 0, lineHash('One number: 40.')],
  ]);
  assert.ok(entries.every((e) => e.reason.length > 0));
  assert.ok(Object.isFrozen(entries) && Object.isFrozen(entries[0]));
});

test('a full AI video (madeAs ai) has no face: a line that would be his face is planned as a Text card, with a plain reason', () => {
  const storyboard = { scenes: [{ sceneId: 's1', kind: 'face', by: 'ai', why: 'You say this to the camera.', notes: [] }] };
  const entries = planLooks({ scenes, storyboard, rows: [], madeAs: 'ai' });
  assert.deepEqual(entries.map((e) => [e.lineId, e.look]), [['s1', 'text'], ['s2', 'screen'], ['s3', 'text']]);
  assert.equal(entries[0].reason, 'This video has no face, so a card shows this line.');
  assert.ok(entries.every((e) => e.look !== 'face'));
});

test('a video with his face (madeAs face, or not given) keeps Your face for those lines', () => {
  assert.equal(planLooks({ scenes, storyboard: null, rows: [], madeAs: 'face' })[0].look, 'face');
  assert.equal(planLooks({ scenes, storyboard: null, rows: [] })[0].look, 'face');
});

test('the storyboard reason is used by scene id', () => {
  const storyboard = { scenes: [{ sceneId: 's2', kind: 'page', by: 'ai', why: 'Shows the price.', notes: [] }] };
  const entries = planLooks({ scenes, storyboard, rows: [] });
  assert.equal(entries[1].reason, 'Shows the price.');
  assert.equal(entries[0].reason, 'You say this to the camera.');
});

test('lines that already have a valid look (his or the AI) are left out', () => {
  const rows = [
    { line_id: 's1', look: 'riso', source: 'owner', reason: '', text_hash: lineHash('Look at this.'), rev: 2 },
    { line_id: 's2', look: 'screen', source: 'ai', reason: 'x', text_hash: lineHash('The page says so.'), rev: 1 },
  ];
  assert.deepEqual(planLooks({ scenes, storyboard: null, rows }).map((e) => e.lineId), ['s3']);
});

test('nothing to plan gives an empty list', () => {
  const rows = scenes.map((s) => ({ line_id: s.id, look: 'face', source: 'ai', reason: '', text_hash: lineHash(s.narration), rev: 1 }));
  assert.deepEqual([...planLooks({ scenes, storyboard: null, rows })], []);
});

test('a line whose saved row is for other words is planned again, against that row\'s rev', () => {
  const rows = [{ line_id: 's1', look: 'text', source: 'ai', reason: '', text_hash: 'old', rev: 4 }];
  const [first] = planLooks({ scenes, storyboard: null, rows });
  assert.deepEqual([first.lineId, first.rev], ['s1', 4]);
});

test('each entry carries the normalised words of its line (what a later small edit is compared with)', () => {
  const entries = planLooks({ scenes, storyboard: null, rows: [] });
  assert.deepEqual(entries.map((e) => e.words), ['look at this', 'the page says so', 'one number 40']);
});

test('his pick for a line that became another sentence is planned again; for a small edit it is kept', () => {
  const two = [{ id: 's1', narration: 'Aaj hum agents samjhenge' }, { id: 's2', narration: 'Ye tool bilkul free hai' }];
  const rows = [
    { line_id: 's1', look: 'riso', source: 'owner', reason: '', text_hash: lineHash('Pehla tool free hai'), words: 'pehla tool free hai', rev: 3 },
    { line_id: 's2', look: 'riso', source: 'owner', reason: '', text_hash: lineHash('Ye tool free hai'), words: 'ye tool free hai', rev: 2 },
  ];
  assert.deepEqual(planLooks({ scenes: two, storyboard: null, rows }).map((e) => [e.lineId, e.rev]), [['s1', 3]]);
});

test('the planner only ever answers a look the AI may pick', () => {
  for (const e of planLooks({ scenes, storyboard: null, rows: [] })) assert.ok(AI_LOOKS.includes(e.look));
});

test('end to end with the repository: plan, write, plan again plans nothing', () => {
  const db = freshDb('looks-plan');
  const run = () => applyPlan(db, { contentId: 'c1', versionId: 'v1', entries: planLooks({ scenes, storyboard: null, rows: listRows(db, 'c1') }) });
  assert.equal(run().after.length, 3);
  assert.equal(run().after.length, 0);
  assert.deepEqual(listRows(db, 'c1').map((r) => [r.look, r.rev]), [['face', 1], ['screen', 1], ['text', 1]]);
});
