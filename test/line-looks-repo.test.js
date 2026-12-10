// P1B B1: the line_looks repository (compare-and-set on rev, one transaction per batch, frozen results).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/line-looks-repo.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { listRows, putOwnerRow, applyPlan, restoreRow } from '../src/looks/line-looks.js';

const C = 'cnt_1';
const entry = (lineId, look, over = {}) => ({ lineId, look, reason: `why ${lineId}`, textHash: `h-${lineId}`, words: `words of ${lineId}`, rev: 0, ...over });
const owner = (db, lineId, look, over = {}) => putOwnerRow(db, { contentId: C, lineId, versionId: 'v1', look, textHash: `h-${lineId}`, words: `words of ${lineId}`, rev: 0, ...over });
const plan = (db, entries, opts = {}) => applyPlan(db, { contentId: C, versionId: 'v1', entries, ...opts });
const conflictError = (err) => err.code === 'conflict' && err.status === 409 && /changed in another window/.test(err.message);

test('putOwnerRow: a new row is written at rev 1 as his, with the line text hash and version', () => {
  const db = freshDb('looks-repo');
  const row = owner(db, 's1', 'riso');
  assert.deepEqual({ ...row }, { content_id: C, line_id: 's1', version_id: 'v1', look: 'riso', source: 'owner', reason: '', text_hash: 'h-s1', words: 'words of s1', rev: 1, updated_at: row.updated_at });
  assert.ok(Object.isFrozen(row));
  assert.equal(listRows(db, C).length, 1);
});

test('putOwnerRow: the next write needs the row rev; a stale rev is a conflict and changes nothing', () => {
  const db = freshDb('looks-repo');
  owner(db, 's1', 'face');
  const second = owner(db, 's1', 'text', { rev: 1, versionId: 'v2', textHash: 'h-new' });
  assert.equal(second.rev, 2);
  assert.equal(second.version_id, 'v2');
  assert.equal(second.text_hash, 'h-new');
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
  putOwnerRow(db, { contentId: 'cnt_2', lineId: 's1', versionId: 'v1', look: 'text', textHash: 'h', rev: 0 });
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
  const out = plan(db, [entry('s1', 'text', { textHash: 'h-new', rev: 1, versionId: 'ignored' })]);
  assert.deepEqual({ ...out.before[0] }, { ...old });
  assert.deepEqual([out.after[0].look, out.after[0].rev, out.after[0].text_hash], ['text', 2, 'h-new']);
});

test('applyPlan is all or nothing: a stale rev on the second entry leaves the first unwritten', () => {
  const db = freshDb('looks-repo');
  plan(db, [entry('s2', 'face')]);
  assert.throws(() => plan(db, [entry('s1', 'text'), entry('s2', 'clip', { textHash: 'other', rev: 0 })]), conflictError);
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
  const out = plan(db, [{ lineId: 's1', look: 'face', textHash: 'h', rev: 0 }], { reason: 'Mixed for variety.', actor: 'mix' });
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
  const out = plan(db, [entry('s1', 'face', { rev: 1, textHash: 'h-rewritten', words: 'aaj hum agents samjhenge' })]);
  assert.deepEqual(out.skipped, []);
  assert.deepEqual([out.before[0].source, out.before[0].look], ['owner', 'riso']);
  assert.deepEqual([out.after[0].look, out.after[0].source, out.after[0].words], ['face', 'ai', 'aaj hum agents samjhenge']);
});

test('applyPlan owner rule: with replaceOwner false, an AI entry over his row with SIMILAR words is skipped, whatever the hash', () => {
  const db = freshDb('looks-repo');
  owner(db, 's1', 'riso', { words: 'ye tool free hai' });
  const out = plan(db, [entry('s1', 'face', { rev: 1, textHash: 'h-small-edit', words: 'ye tool bilkul free hai' })]);
  assert.deepEqual(out.skipped, ['s1']);
  assert.deepEqual(out.after, []);
  const [now] = listRows(db, C);
  assert.deepEqual([now.look, now.source, now.rev, now.words], ['riso', 'owner', 1, 'ye tool free hai']);
});

test('applyPlan owner rule: replaceOwner true overwrites his row even for similar words', () => {
  const db = freshDb('looks-repo');
  owner(db, 's1', 'riso', { words: 'ye tool free hai' });
  const out = plan(db, [entry('s1', 'face', { rev: 1, textHash: 'h-small-edit', words: 'ye tool bilkul free hai' })], { replaceOwner: true });
  assert.equal(out.after[0].look, 'face');
});

test('the words of the line are saved by both writers, capped at 400 characters', () => {
  const db = freshDb('looks-repo');
  assert.equal(owner(db, 's1', 'face').words, 'words of s1');
  assert.equal(plan(db, [entry('s2', 'face')]).after[0].words, 'words of s2');
  assert.equal(plan(db, [entry('s3', 'face', { words: 'x '.repeat(500) })]).after[0].words.length, 400);
  assert.equal(plan(db, [{ lineId: 's4', look: 'face', textHash: 'h', rev: 0 }]).after[0].words, '', 'words default to empty');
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
