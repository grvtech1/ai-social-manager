// P1B B1: the line_looks repository (compare-and-set on rev, one transaction per batch, frozen results).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/line-looks-repo.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { listRows, putOwnerRow, applyPlan, restoreRow } from '../src/looks/line-looks.js';
import { lineHash, EMPTY_LINE_HASH } from '../src/looks/text-hash.js';

const C = 'cnt_1';
const entry = (lineId, look, over = {}) => ({ lineId, look, reason: `why ${lineId}`, textHash: lineHash(lineId), words: `words of ${lineId}`, rev: 0, ...over });
const owner = (db, lineId, look, over = {}) => putOwnerRow(db, { contentId: C, lineId, versionId: 'v1', look, textHash: lineHash(lineId), words: `words of ${lineId}`, rev: 0, ...over });
const plan = (db, entries, opts = {}) => applyPlan(db, { contentId: C, versionId: 'v1', entries, ...opts });
const conflictError = (err) => err.code === 'conflict' && err.status === 409 && /changed in another window/.test(err.message);

test('putOwnerRow: a new row is written at rev 1 as his, with the line text hash and version', () => {
  const db = freshDb('looks-repo');
  const row = owner(db, 's1', 'riso');
  assert.deepEqual({ ...row }, { content_id: C, line_id: 's1', version_id: 'v1', look: 'riso', source: 'owner', reason: '', text_hash: lineHash('s1'), words: 'words of s1', rev: 1, updated_at: row.updated_at });
  assert.ok(Object.isFrozen(row));
  assert.equal(listRows(db, C).length, 1);
});

test('putOwnerRow: the next write needs the row rev; a stale rev is a conflict and changes nothing', () => {
  const db = freshDb('looks-repo');
  owner(db, 's1', 'face');
  const second = owner(db, 's1', 'text', { rev: 1, versionId: 'v2', textHash: lineHash('new') });
  assert.equal(second.rev, 2);
  assert.equal(second.version_id, 'v2');
  assert.equal(second.text_hash, lineHash('new'));
  assert.throws(() => owner(db, 's1', 'clip', { rev: 1 }), conflictError);
  assert.throws(() => owner(db, 's1', 'clip', { rev: 0 }), conflictError, 'rev 0 when a row exists is stale too');
  const [now] = listRows(db, C);
  assert.equal(now.look, 'text');
  assert.equal(now.rev, 2);
});

test('putOwnerRow: two writes at the same rev, exactly one wins', () => {
  const db = freshDb('looks-repo');
  const results = [owner(db, 's1', 'face'), null];
  try { results[1] = owner(db, 's1', '3d'); } catch (err) { results[1] = err; }
  assert.equal(results[0].look, 'face');
  assert.ok(conflictError(results[1]));
  assert.equal(listRows(db, C)[0].look, 'face');
});

test('putOwnerRow: he may pick any of the 6 looks, including riso and 3d; anything else is refused', () => {
  const db = freshDb('looks-repo');
  for (const [i, look] of ['face', '3d', 'screen', 'riso', 'clip', 'text'].entries()) assert.equal(owner(db, `s${i}`, look).look, look);
  assert.throws(() => owner(db, 'sx', 'paper'), (e) => e.status === 422);
  assert.throws(() => owner(db, 'sx', 'none'), (e) => e.status === 422);
  assert.equal(listRows(db, C).length, 6);
});

test('putOwnerRow: another video keeps its own rows', () => {
  const db = freshDb('looks-repo');
  owner(db, 's1', 'face');
  putOwnerRow(db, { contentId: 'cnt_2', lineId: 's1', versionId: 'v1', look: 'text', textHash: lineHash('h'), words: 'h', rev: 0 });
  assert.equal(listRows(db, C)[0].look, 'face');
  assert.equal(listRows(db, 'cnt_2')[0].look, 'text');
});

test('applyPlan: new rows are AI rows at rev 1; before is empty and after has the new rows', () => {
  const db = freshDb('looks-repo');
  const out = plan(db, [entry('s1', 'face'), entry('s2', 'screen')]);
  assert.deepEqual(out.before, []);
  assert.deepEqual(out.after.map((r) => [r.line_id, r.look, r.source, r.rev, r.reason]), [['s1', 'face', 'ai', 1, 'why s1'], ['s2', 'screen', 'ai', 1, 'why s2']]);
  assert.deepEqual(out.skipped, []);
  assert.ok(Object.isFrozen(out) && Object.isFrozen(out.before) && Object.isFrozen(out.after) && Object.isFrozen(out.after[0]));
  assert.equal(listRows(db, C).length, 2);
});

test('applyPlan: his own rows are skipped, never touched', () => {
  const db = freshDb('looks-repo');
  owner(db, 's1', 'riso');
  const out = plan(db, [entry('s1', 'face', { rev: 1 }), entry('s2', 'text')]);
  assert.deepEqual(out.skipped, ['s1']);
  assert.deepEqual(out.after.map((r) => r.line_id), ['s2']);
  const s1 = listRows(db, C).find((r) => r.line_id === 's1');
  assert.deepEqual([s1.look, s1.source, s1.rev], ['riso', 'owner', 1]);
});

test('applyPlan: planning twice writes once (the second call skips every line, no conflict, no new rev)', () => {
  const db = freshDb('looks-repo');
  const entries = [entry('s1', 'face'), entry('s2', 'clip')];
  plan(db, entries);
  const second = plan(db, entries);
  assert.deepEqual(second.after, []);
  assert.deepEqual(second.before, []);
  assert.deepEqual(second.skipped, ['s1', 's2']);
  assert.deepEqual(listRows(db, C).map((r) => r.rev), [1, 1]);
});

test('applyPlan: a changed line is written over the old AI row, and before holds the exact old row', () => {
  const db = freshDb('looks-repo');
  plan(db, [entry('s1', 'face')]);
  const old = listRows(db, C)[0];
  const out = plan(db, [entry('s1', 'text', { textHash: lineHash('new'), rev: 1, versionId: 'ignored' })]);
  assert.deepEqual({ ...out.before[0] }, { ...old });
  assert.deepEqual([out.after[0].look, out.after[0].rev, out.after[0].text_hash], ['text', 2, lineHash('new')]);
});

test('applyPlan is all or nothing: a stale rev on the second entry leaves the first unwritten', () => {
  const db = freshDb('looks-repo');
  plan(db, [entry('s2', 'face')]);
  assert.throws(() => plan(db, [entry('s1', 'text'), entry('s2', 'clip', { textHash: lineHash('other'), rev: 0 })]), conflictError);
  assert.deepEqual(listRows(db, C).map((r) => [r.line_id, r.look]), [['s2', 'face']]);
});

test('applyPlan is all or nothing: a bad entry stops the batch before anything is written', () => {
  const db = freshDb('looks-repo');
  assert.throws(() => plan(db, [entry('s1', 'face'), entry('s2', 'paper')]), (e) => e.status === 422);
  assert.throws(() => plan(db, [entry('s1', 'face'), { lineId: 's2' }]), (e) => e.status === 422);
  assert.equal(listRows(db, C).length, 0);
});

test('applyPlan inside a caller transaction rolls back with it', () => {
  const db = freshDb('looks-repo');
  assert.throws(() => db.tx(() => {
    plan(db, [entry('s1', 'face')]);
    throw new Error('the ai_picks write failed');
  }), /ai_picks/);
  assert.equal(listRows(db, C).length, 0);
});

test('applyPlan: the AI source is refused riso (Paper drawing) but accepts 3d (a later Mix may use it)', () => {
  const db = freshDb('looks-repo');
  assert.throws(() => plan(db, [entry('s1', 'riso')]), (e) => e.status === 422 && /Paper drawing/.test(e.message));
  assert.equal(listRows(db, C).length, 0);
  const out = plan(db, [entry('s1', '3d')]);
  assert.equal(out.after[0].look, '3d');
  assert.equal(out.after[0].source, 'ai');
});

test('applyPlan options: source owner writes his rows and may be riso', () => {
  const db = freshDb('looks-repo');
  const out = plan(db, [entry('s1', 'riso')], { source: 'owner' });
  assert.deepEqual([out.after[0].look, out.after[0].source, out.after[0].reason], ['riso', 'owner', 'why s1']);
  assert.throws(() => plan(db, [entry('s2', 'face')], { source: 'bot' }), (e) => e.status === 422);
});

test('applyPlan options: a default reason fills an entry without one; actor is passed back for the pick row', () => {
  const db = freshDb('looks-repo');
  const out = plan(db, [{ lineId: 's1', look: 'face', textHash: lineHash('h'), words: 'h', rev: 0 }], { reason: 'Mixed for variety.', actor: 'mix' });
  assert.equal(out.after[0].reason, 'Mixed for variety.');
  assert.equal(out.actor, 'mix');
  assert.equal(plan(db, [], {}).actor, 'ai');
});

test('applyPlan options: replaceOwner true replaces his pick (before keeps it); default keeps it', () => {
  const db = freshDb('looks-repo');
  owner(db, 's1', 'riso');
  const kept = plan(db, [entry('s1', 'face', { rev: 1 })]);
  assert.deepEqual(kept.skipped, ['s1']);
  const out = plan(db, [entry('s1', 'face', { rev: 1 })], { replaceOwner: true });
  assert.deepEqual([out.before[0].look, out.before[0].source], ['riso', 'owner']);
  assert.deepEqual([out.after[0].look, out.after[0].source, out.after[0].rev], ['face', 'ai', 2]);
});

test('applyPlan owner rule: his row is overwritten only when the entry has other words (the caller resolved the line as unplanned)', () => {
  const db = freshDb('looks-repo');
  owner(db, 's1', 'riso', { words: 'ye tool free hai' });
  const out = plan(db, [entry('s1', 'face', { rev: 1, textHash: lineHash('rewritten'), words: 'aaj hum agents samjhenge' })]);
  assert.deepEqual(out.skipped, []);
  assert.deepEqual([out.before[0].source, out.before[0].look], ['owner', 'riso']);
  assert.deepEqual([out.after[0].look, out.after[0].source, out.after[0].words], ['face', 'ai', 'aaj hum agents samjhenge']);
});

test('applyPlan owner rule: with replaceOwner false, an AI entry over his row with SIMILAR words is skipped, whatever the hash', () => {
  const db = freshDb('looks-repo');
  owner(db, 's1', 'riso', { words: 'ye tool free hai' });
  const out = plan(db, [entry('s1', 'face', { rev: 1, textHash: lineHash('small edit'), words: 'ye tool bilkul free hai' })]);
  assert.deepEqual(out.skipped, ['s1']);
  assert.deepEqual(out.after, []);
  const [now] = listRows(db, C);
  assert.deepEqual([now.look, now.source, now.rev, now.words], ['riso', 'owner', 1, 'ye tool free hai']);
});

test('applyPlan owner rule: replaceOwner true overwrites his row even for similar words', () => {
  const db = freshDb('looks-repo');
  owner(db, 's1', 'riso', { words: 'ye tool free hai' });
  const out = plan(db, [entry('s1', 'face', { rev: 1, textHash: lineHash('small edit'), words: 'ye tool bilkul free hai' })], { replaceOwner: true });
  assert.equal(out.after[0].look, 'face');
});

test('the words of the line are saved by both writers, capped at 400 characters', () => {
  const db = freshDb('looks-repo');
  assert.equal(owner(db, 's1', 'face').words, 'words of s1');
  assert.equal(plan(db, [entry('s2', 'face')]).after[0].words, 'words of s2');
  assert.equal(plan(db, [entry('s3', 'face', { words: 'x '.repeat(500) })]).after[0].words.length, 400);
});

test('words are required: a missing or empty words string is a 422, except for a line with no words at all', () => {
  const db = freshDb('looks-repo');
  const bad = (fn) => assert.throws(fn, (e) => e.status === 422);
  bad(() => plan(db, [{ lineId: 's4', look: 'face', textHash: lineHash('h'), rev: 0 }]));
  bad(() => plan(db, [entry('s4', 'face', { words: '' })]));
  bad(() => owner(db, 's4', 'face', { words: '' }));
  bad(() => putOwnerRow(db, { contentId: C, lineId: 's4', versionId: 'v1', look: 'face', textHash: lineHash('h'), rev: 0 }));
  // a line whose narration is empty hashes like the empty line and has no words: it is still a line, and its row is valid by hash
  assert.equal(EMPTY_LINE_HASH, lineHash(''));
  assert.equal(plan(db, [entry('s5', 'face', { textHash: EMPTY_LINE_HASH, words: '' })]).after.length, 1);
  assert.equal(owner(db, 's6', 'text', { textHash: EMPTY_LINE_HASH, words: '' }).words, '');
  assert.equal(listRows(db, C).length, 2);
});

test('the text hash must be the 16 hex characters lineHash makes', () => {
  const db = freshDb('looks-repo');
  for (const textHash of ['h-s1', '', 'ABCDEF0123456789', '0123456789abcde', '0123456789abcdef0', 7]) {
    assert.throws(() => plan(db, [entry('s1', 'face', { textHash })]), (e) => e.status === 422, String(textHash));
    assert.throws(() => owner(db, 's1', 'face', { textHash }), (e) => e.status === 422, String(textHash));
  }
  assert.equal(listRows(db, C).length, 0);
});

// 50 rows of at most ~500 bytes each stay inside the 64 KB an AI pick may hold (a script has at most 10 lines anyway).
test('a batch is at most 50 entries, and 50 full-size rows fit in one AI pick', () => {
  const db = freshDb('looks-repo');
  const many = (n) => Array.from({ length: n }, (_, i) => ({ ...entry(`line-${String(i).padStart(2, '0')}`, 'face'), reason: 'r'.repeat(300), words: 'w'.repeat(400) }));
  assert.throws(() => plan(db, many(51)), (e) => e.status === 422 && /50/.test(e.message));
  assert.equal(listRows(db, C).length, 0);
  const done = plan(db, many(50));
  assert.equal(done.after.length, 50);
  assert.ok(JSON.stringify(done.after).length < 64 * 1024, 'the rows of one batch fit the pick cap');
});

test('restoreRow re-checks the write rules: an AI row for Paper drawing, long ids, bad hashes and long text are refused', () => {
  const db = freshDb('looks-repo');
  const row = owner(db, 's1', 'face');
  const refused = (over) => assert.equal(restoreRow(db, C, 's1', row.rev, { ...row, ...over }), false, JSON.stringify(Object.keys(over)));
  refused({ source: 'ai', look: 'riso' });
  refused({ version_id: 'v'.repeat(81) });
  refused({ text_hash: 'nope' });
  refused({ words: 'w'.repeat(401) });
  refused({ reason: 'r'.repeat(301) });
  refused({ line_id: 'l'.repeat(81) });
  assert.deepEqual({ ...listRows(db, C)[0] }, { ...row });
  assert.equal(restoreRow(db, C, 's1', row.rev, { ...row, source: 'ai', look: '3d' }), true, 'an AI row for 3D is fine');
});

test('fail fast with a plain 422: ids, hash, rev, reason and words must be well formed', () => {
  const db = freshDb('looks-repo');
  const bad = (fn) => assert.throws(fn, (e) => e.status === 422);
  bad(() => applyPlan(db, { contentId: '', versionId: 'v1', entries: [] }));
  bad(() => applyPlan(db, { contentId: 'c'.repeat(81), versionId: 'v1', entries: [] }));
  bad(() => applyPlan(db, { contentId: C, versionId: 7, entries: [] }));
  bad(() => applyPlan(db, { contentId: C, versionId: '', entries: [] }));
  bad(() => plan(db, [entry('s1', 'face', { lineId: 'l'.repeat(81) })]));
  bad(() => plan(db, [entry('s1', 'face', { lineId: '' })]));
  bad(() => plan(db, [entry('s1', 'face', { textHash: 5 })]));
  bad(() => plan(db, [entry('s1', 'face', { rev: -1 })]));
  bad(() => plan(db, [entry('s1', 'face', { rev: 1.5 })]));
  bad(() => plan(db, [entry('s1', 'face', { reason: 7 })]));
  bad(() => plan(db, [entry('s1', 'face', { words: 7 })]));
  bad(() => plan(db, 'not a list'));
  bad(() => owner(db, 's1', 'face', { contentId: '' }));
  bad(() => owner(db, 's1', 'face', { textHash: null }));
  bad(() => owner(db, 'l'.repeat(81), 'face'));
  bad(() => owner(db, 's1', 'face', { rev: '0' }));
  assert.equal(plan(db, [entry('s'.repeat(80), 'face')]).after.length, 1, 'a line id of 80 characters is fine');
  assert.equal(listRows(db, C).length, 1);
});

test('a reason is cut by code points: a surrogate pair is never split', () => {
  const db = freshDb('looks-repo');
  const reason = `${'a'.repeat(299)}\u{1F600}tail`;
  const [row] = plan(db, [entry('s1', 'face', { reason })]).after;
  assert.equal([...row.reason].length, 300);
  assert.ok(row.reason.endsWith('\u{1F600}'));
  assert.doesNotMatch(row.reason, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});

test('results are new objects: changing one never changes the table or the next read', () => {
  const db = freshDb('looks-repo');
  plan(db, [entry('s1', 'face')]);
  const rows = listRows(db, C);
  assert.throws(() => { rows[0].look = 'riso'; }, TypeError);
  assert.throws(() => rows.push({}), TypeError);
  assert.equal(listRows(db, C)[0].look, 'face');
});

test('listRows: only this video, in line order, empty when none', () => {
  const db = freshDb('looks-repo');
  assert.deepEqual(listRows(db, C), []);
  plan(db, [entry('s2', 'face'), entry('s1', 'face')]);
  assert.deepEqual(listRows(db, C).map((r) => r.line_id), ['s1', 's2']);
});

test('restoreRow: puts a row back exactly, only while the rev is still the one given', () => {
  const db = freshDb('looks-repo');
  const first = owner(db, 's1', 'riso');
  const second = owner(db, 's1', 'text', { rev: 1 });
  assert.equal(restoreRow(db, C, 's1', 1, first), false, 'the row is at rev 2 now');
  assert.equal(listRows(db, C)[0].look, 'text');
  assert.equal(restoreRow(db, C, 's1', second.rev, first), true);
  assert.deepEqual({ ...listRows(db, C)[0] }, { ...first });
});

test('restoreRow: null removes the row (rev checked); a row the table could not hold is refused and nothing changes', () => {
  const db = freshDb('looks-repo');
  const row = owner(db, 's1', 'face');
  assert.equal(restoreRow(db, C, 's1', 9, null), false);
  assert.equal(restoreRow(db, C, 's1', row.rev, { ...row, look: 'paper' }), false);
  assert.equal(restoreRow(db, C, 's1', row.rev, { ...row, line_id: 's2' }), false);
  assert.equal(restoreRow(db, C, 's1', row.rev, { ...row, rev: -1 }), false);
  assert.equal(listRows(db, C).length, 1);
  assert.equal(restoreRow(db, C, 's1', row.rev, null), true);
  assert.equal(listRows(db, C).length, 0);
  assert.equal(restoreRow(db, C, 's1', 1, null), false, 'no row to remove');
});
