// P1B B2: the ai_picks store (what the AI changed, with the exact state before) and its public view.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/ai-picks-store.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { recordPick, getPick, listPicks, markUndone } from '../src/ai-picks/store.js';
import { pickView } from '../src/ai-picks/view.js';

const pick = (over = {}) => ({ contentId: 'c1', versionId: 'v1', kind: 'look', target: 'looks', before: [], after: [{ line_id: 's1' }], reason: 'Planned 1 line.', ...over });

test('recordPick writes one open row and returns it parsed and frozen', () => {
  const db = freshDb('ai-picks');
  const row = recordPick(db, pick());
  // The id shape the API accepts (src/web/api-ai-picks.js): pck_ and 10-20 lower-case letters or digits.
  assert.match(row.id, /^pck_[a-z0-9]{10,20}$/);
  assert.deepEqual([row.contentId, row.versionId, row.kind, row.target, row.reason, row.actor], ['c1', 'v1', 'look', 'looks', 'Planned 1 line.', 'ai']);
  assert.deepEqual(row.before, []);
  assert.deepEqual(row.after, [{ line_id: 's1' }]);
  assert.equal(row.undoneAt, null);
  assert.ok(Object.isFrozen(row) && Object.isFrozen(row.after) && Object.isFrozen(row.after[0]));
  assert.deepEqual(getPick(db, row.id), row);
});

test('before null is stored as NULL ("there was nothing"); after null is stored as the JSON null', () => {
  const db = freshDb('ai-picks');
  const row = recordPick(db, pick({ kind: 'cover', target: 'rnd_1', before: null, after: null }));
  const raw = db.get('SELECT before_json, after_json FROM ai_picks WHERE id = ?', row.id);
  assert.equal(raw.before_json, null);
  assert.equal(raw.after_json, 'null');
  assert.equal(getPick(db, row.id).before, null);
  assert.equal(getPick(db, row.id).after, null);
});

test('recordPick refuses an unknown kind, a missing content, target or reason, and an unserialisable body (422)', () => {
  const db = freshDb('ai-picks');
  const bad = (over) => assert.throws(() => recordPick(db, pick(over)), (e) => e.status === 422);
  bad({ kind: 'caption' });
  bad({ contentId: '' });
  bad({ target: '' });
  bad({ reason: '' });
  bad({ reason: 5 });
  bad({ actor: '' });
  bad({ after: undefined });
  const cyclic = {}; cyclic.self = cyclic;
  bad({ after: cyclic });
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ai_picks').n, 0);
});

test('a long reason is cut by code points to 300', () => {
  const db = freshDb('ai-picks');
  const row = recordPick(db, pick({ reason: `${'a'.repeat(299)}\u{1F600}more` }));
  assert.equal([...row.reason].length, 300);
});

test('getPick: null for an unknown id; a row with damaged JSON reads as null before/after, never throws', () => {
  const db = freshDb('ai-picks');
  assert.equal(getPick(db, 'pck_nope0000000'), null);
  const row = recordPick(db, pick());
  db.run("UPDATE ai_picks SET after_json = '{oops' WHERE id = ?", row.id);
  assert.equal(getPick(db, row.id).after, null);
});

test('listPicks: newest first, only this video, optional kind, open only on request, at most 50', () => {
  const db = freshDb('ai-picks');
  const a = recordPick(db, pick({ reason: 'first' }));
  const b = recordPick(db, pick({ kind: 'hook', target: 'hook', before: { index: 0, text: 'a' }, after: { index: 1, text: 'b' }, reason: 'second' }));
  const c = recordPick(db, pick({ reason: 'third' }));
  recordPick(db, pick({ contentId: 'c2', reason: 'other video' }));
  assert.deepEqual(listPicks(db, 'c1').map((p) => p.reason), ['third', 'second', 'first']);
  assert.deepEqual(listPicks(db, 'c1', { kind: 'look' }).map((p) => p.id), [c.id, a.id]);
  markUndone(db, c.id);
  assert.deepEqual(listPicks(db, 'c1', { open: true }).map((p) => p.id), [b.id, a.id]);
  for (let i = 0; i < 60; i += 1) recordPick(db, pick({ reason: `n${i}` }));
  assert.equal(listPicks(db, 'c1').length, 50);
  assert.equal(listPicks(db, 'c1')[0].reason, 'n59');
  assert.ok(Object.isFrozen(listPicks(db, 'c1')));
});

test('markUndone is a compare-and-set: the first call wins, the second is a 409 and changes nothing', () => {
  const db = freshDb('ai-picks');
  const row = recordPick(db, pick());
  const done = markUndone(db, row.id, 'owner');
  assert.equal(done.undoneBy, 'owner');
  assert.ok(done.undoneAt);
  assert.throws(() => markUndone(db, row.id, 'phone'), (e) => e.status === 409 && /Already undone/.test(e.message));
  assert.equal(getPick(db, row.id).undoneBy, 'owner');
  assert.throws(() => markUndone(db, 'pck_nope0000000'), (e) => e.status === 404);
});

test('the public view has the fixed fields, never a path, a folder or a database row', () => {
  const db = freshDb('ai-picks');
  const cover = recordPick(db, pick({
    kind: 'cover', target: 'rnd_1',
    before: { run: '20261014T020000Z', id: '1A', look: 'pro', take: 'C:\\Users\\x\\take.mp4', file: 'C:\\media\\cover.png', dir: 'C:\\media', path: '/home/x' },
    after: { run: '20261014T020000Z', id: '1B', look: 'blast', file: 'C:\\media\\c2.png' },
    reason: 'The AI picked this cover.',
  }));
  const view = pickView(cover, { undoable: true, why: '' });
  const text = JSON.stringify(view);
  assert.doesNotMatch(text, /"(dir|path|file|take|content_id|before_json|after_json)"/);
  assert.doesNotMatch(text, /[A-Za-z]:\\|\/home\/|\/Users\//);
  assert.deepEqual(view.before, { run: '20261014T020000Z', id: '1A', look: 'pro' });
  assert.deepEqual(view.after, { run: '20261014T020000Z', id: '1B', look: 'blast' });
  assert.deepEqual(Object.keys(view).sort(), ['actor', 'after', 'before', 'createdAt', 'id', 'kind', 'reason', 'revokesApproval', 'undoable', 'undone', 'why']);
  assert.ok(Object.isFrozen(view));
});

test('the view of a look pick counts lines and names them (no rows); of a hook pick shows the two hooks', () => {
  const db = freshDb('ai-picks');
  const rows = [{ line_id: 's1', look: 'face', words: 'secret words', text_hash: 'x' }, { line_id: 's2', look: 'text', words: 'y', text_hash: 'z' }];
  const lookView = pickView(recordPick(db, pick({ before: [], after: rows })), { undoable: true });
  assert.deepEqual(lookView.after, { lines: ['s1', 's2'], looks: ['face', 'text'] });
  assert.deepEqual(lookView.before, { lines: [], looks: [] });
  assert.doesNotMatch(JSON.stringify(lookView), /secret words/);
  const hookView = pickView(recordPick(db, pick({ kind: 'hook', target: 'hook', before: { index: 0, text: 'Old hook', extra: 1 }, after: { index: 1, text: 'New hook' } })), { undoable: false, why: 'You picked another hook since.' });
  assert.deepEqual([hookView.before, hookView.after], [{ index: 0, text: 'Old hook' }, { index: 1, text: 'New hook' }]);
  assert.deepEqual([hookView.undoable, hookView.why], [false, 'You picked another hook since.']);
});

test('a pick whose before or after is over 64 KB is refused (422) and writes nothing', () => {
  const db = freshDb('ai-picks');
  const big = 'x'.repeat(70 * 1024);
  assert.throws(() => recordPick(db, pick({ before: [{ big }] })), (e) => e.status === 422 && e.message === 'An AI pick is too large.');
  assert.throws(() => recordPick(db, pick({ after: [{ big }] })), (e) => e.status === 422 && e.message === 'An AI pick is too large.');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ai_picks').n, 0);
  assert.equal(recordPick(db, pick({ after: [{ ok: 'x'.repeat(60 * 1024) }] })).kind, 'look');
});

test('the view of an undone pick says so and is never undoable', () => {
  const db = freshDb('ai-picks');
  const row = recordPick(db, pick());
  const view = pickView(markUndone(db, row.id), { undoable: true, why: '' });
  assert.equal(view.undone, true);
  assert.equal(view.undoable, false);
  assert.equal(view.why, 'Already undone.');
});
