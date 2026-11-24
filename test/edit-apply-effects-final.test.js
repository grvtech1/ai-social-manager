// R5 final review, findings 3-5: the carry hook inside addVersion when SQLite rolls back, for a corrupt DRAFT row, and for counts
// that are only an estimate.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addVersion } from '../src/content/store.js';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { planEffectsCarry, previewEffectsCarry, saveEffectsCarry } from '../src/moves/carry-store.js';
import { baseContext, baseProject, only } from './edit-diff-helpers.js';
import { countRows, fixture, moveAt, putTimeline, timelineOf } from './edit-apply-effects-helpers.js';

const A = moveAt('mv_a', 'Point 3 begins', 18);
const audits = (db, action) => db.all('SELECT details_json FROM audit_log WHERE action = ?', action).map((r) => JSON.parse(r.details_json));
const noteOf = (db, id) => db.get('SELECT change_note FROM content_versions WHERE id = ?', id).change_note;
const withNarration = (pkg, edits) => ({ ...pkg, scenes: pkg.scenes.map((s) => ({ ...s, narration: edits[s.id] ?? s.narration })) });

/** The same database where writing the effects row makes SQLite give up the whole transaction (as on a full disk). */
function rollsBack(db) {
  return new Proxy(db, {
    get(target, key) {
      if (key === 'run') return (sql, ...p) => {
        if (/INSERT INTO move_timelines/.test(sql)) { target.raw.exec('ROLLBACK'); throw new Error('database or disk is full'); }
        return target.run(sql, ...p);
      };
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

test('finding 3: when SQLite rolled the transaction back, the carry hook rethrows the real error and writes nothing', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const next = { ...f.pkg, cardStyle: 'neo' };
  const plan = planEffectsCarry(f.db, { contentId: f.item.id, previousId: f.version.id, nextPackage: next, createdBy: 'owner' });
  const audit = countRows(f.db, 'audit_log');
  f.db.raw.exec('BEGIN IMMEDIATE');
  assert.throws(() => saveEffectsCarry(rollsBack(f.db), plan, { contentId: f.item.id, versionId: 'ver_x', actor: 'owner' }), /disk is full/);
  assert.equal(f.db.raw.isTransaction, false, 'the transaction is gone, as SQLite left it');
  assert.equal(countRows(f.db, 'audit_log'), audit, 'no audit row is written on its own outside the transaction');
});

test('finding 3: through addVersion nothing of the failed version is left: no version, no audit rows', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const [versions, audit] = [countRows(f.db, 'content_versions'), countRows(f.db, 'audit_log')];
  assert.throws(() => addVersion(rollsBack(f.db), f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' }));
  assert.equal(countRows(f.db, 'content_versions'), versions);
  assert.equal(countRows(f.db, 'audit_log'), audit, 'no stray moves.carry or content.version row');
  assert.equal(f.db.raw.isTransaction, false, 'and the connection is free for the next call');
  assert.equal(addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' }).version_no, 2, 'the next version is made normally');
});

test('finding 4: a corrupt DRAFT timeline is copied forward without adding "effects need a re-check" to the note', () => {
  const f = fixture();
  f.db.run("INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES ('mvt_x', ?, ?, 'draft', 'baseline', '{not json', '[]', 'a', 'a')", f.item.id, f.version.id);
  const v2 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner', note: 'Style' });
  const row = f.db.get('SELECT * FROM move_timelines WHERE version_id = ?', v2.id);
  assert.equal(row.status, 'draft');
  assert.equal(row.moves_json, '{not json');
  assert.equal(noteOf(f.db, v2.id), 'Style');
  assert.match(audits(f.db, 'moves.carry')[0].failure, /timeline/i, 'the failure is still on record');
  const v3 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'pink' }, { createdBy: 'owner' });
  assert.doesNotMatch(noteOf(f.db, v3.id) ?? '', /re-check/i, 'and it does not follow every later version');
  assert.equal(previewEffectsCarry(f.db, f.item.id, { ...f.pkg, cardStyle: 'x' })?.recheck ?? false, false);
});

test('finding 4: a corrupt APPROVED timeline still says re-check', () => {
  const f = fixture();
  f.db.run("INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES ('mvt_x', ?, ?, 'approved', 'baseline', '{not json', '[]', 'a', 'a')", f.item.id, f.version.id);
  assert.equal(previewEffectsCarry(f.db, f.item.id, { ...f.pkg, cardStyle: 'x' }).recheck, true);
  const v2 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' });
  assert.equal(noteOf(f.db, v2.id), 'Effects need a re-check');
});

test('finding 5: after a cut the check data says the counts are an estimate; with the same words it does not', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const cut = addVersion(f.db, f.item.id, withNarration(f.pkg, { p1: 'Point 1 begins here.' }), { createdBy: 'owner' });
  assert.equal(timelineOf(f.db, cut.id).checks[0].estimated, true);
  assert.equal(previewEffectsCarry(f.db, f.item.id, withNarration(cut.package, { p2: 'Point 2.' })).estimated, true);
  const style = addVersion(f.db, f.item.id, { ...cut.package, cardStyle: 'neo' }, { createdBy: 'owner' });
  assert.equal('estimated' in timelineOf(f.db, style.id).checks[0], false);
  assert.equal('estimated' in previewEffectsCarry(f.db, f.item.id, { ...style.package, cardStyle: 'pink' }), false);
});

test('finding 5: the diff effects item passes the estimate through, and has no such field when it is exact', () => {
  const before = baseProject();
  const change = { moveUid: 'a', kind: 'kept', old: { wordIdx: 1, phrase: 'p' }, new: { wordIdx: 1, phrase: 'p' } };
  const [est] = only(diffProjects(before, before, { ...baseContext(), effects: { changes: [change], recheck: true, estimated: true } }), 'effects');
  assert.equal(est.countsEstimated, true);
  const [exact] = only(diffProjects(before, before, { ...baseContext(), effects: { changes: [change], recheck: false } }), 'effects');
  assert.equal('countsEstimated' in exact, false);
  assert.throws(() => diffProjects(before, before, { ...baseContext(), effects: { changes: [], recheck: false, estimated: 'yes' } }));
});
