// R5 P6: what happens to the effects on a new version, case by case (the shared hook inside addVersion).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion } from '../src/content/store.js';
import { countRows, fixture, moveAt, narrationOf, putTimeline, timelineOf } from './edit-apply-effects-helpers.js';

const RECHECK = /effects need a re-check/i;
const POINT_3 = moveAt('mv_a', 'Point 3 begins', 18);
const POINT_5 = moveAt('mv_b', 'Point 5 begins', 36);
const SECOND_LINE_P2 = moveAt('mv_c', 'The second line', 13);
const withNarration = (pkg, edits) => ({ ...pkg, scenes: pkg.scenes.map((s) => ({ ...s, narration: edits[s.id] ?? s.narration })) });
const changeNote = (db, versionId) => db.get('SELECT change_note FROM content_versions WHERE id = ?', versionId).change_note;
const carryAudit = (db) => db.all("SELECT details_json FROM audit_log WHERE action = 'moves.carry'").map((r) => JSON.parse(r.details_json));
const kindsOf = (row) => Object.fromEntries(row.checks[0].changes.map((c) => [c.moveUid, c.kind]));

test('points reordered by an Apply: the effect follows its phrase, the new timeline is a draft that says re-check', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [POINT_3, POINT_5] });
  let d = getEditorDraft(f.db, f.item.id);
  d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'point.move', sceneId: 'p3', toIndex: 1 });
  const { version } = applyEditorDraft(f.db, f.settings, f.item.id, d.rev);
  const row = timelineOf(f.db, version.id);
  assert.equal(row.status, 'draft');
  assert.deepEqual(row.moves.map((m) => [m.uid, m.anchor.wordIdx]), [['mv_a', 9], ['mv_b', 36]]);
  assert.deepEqual(kindsOf(row), { mv_a: 'moved' });
  assert.match(changeNote(f.db, version.id), /^Editor draft applied.*effects need a re-check$/);
  assert.deepEqual(carryAudit(f.db).map((a) => [a.status, a.moved, a.kept, a.versionId]), [['draft', 1, 1, version.id]]);
  assert.equal(timelineOf(f.db, f.version.id).status, 'approved', 'the old version keeps its own approved timeline');
});

test('a cut that shifts the word indexes: every effect follows its phrase and waits for his approval', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [POINT_3, POINT_5] });
  const v2 = addVersion(f.db, f.item.id, withNarration(f.pkg, { p1: 'Point 1 begins here.' }), { createdBy: 'owner' });
  const row = timelineOf(f.db, v2.id);
  assert.deepEqual(row.moves.map((m) => m.anchor.wordIdx), [13, 31]);
  assert.equal(row.status, 'draft');
  assert.match(changeNote(f.db, v2.id), RECHECK);
});

test('a removed anchor phrase: the effect stays in the draft untouched and is listed as dropped', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [POINT_3, POINT_5] });
  const v2 = addVersion(f.db, f.item.id, withNarration(f.pkg, { p3: 'Something else appears here instead.' }), { createdBy: 'owner' });
  const row = timelineOf(f.db, v2.id);
  assert.equal(row.status, 'draft');
  assert.equal(row.moves.length, 2, 'nothing is lost silently');
  assert.deepEqual(row.moves[0].anchor, { phrase: 'Point 3 begins', wordIdx: 18 });
  assert.equal(kindsOf(row).mv_a, 'dropped');
});

test('a phrase that occurs twice in the new cut and not at the old place is ambiguous: listed, never guessed', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [SECOND_LINE_P2] });
  const v2 = addVersion(f.db, f.item.id, withNarration(f.pkg, { p1: `Intro ${narrationOf(1)}` }), { createdBy: 'owner' });
  const row = timelineOf(f.db, v2.id);
  assert.equal(row.status, 'draft');
  assert.equal(row.moves[0].anchor.wordIdx, 13);
  assert.deepEqual(kindsOf(row), { mv_c: 'ambiguous' });
});

test('a version made by the takes pipeline (the P0 real case): same words stay approved, other words need a re-check', () => {
  const f = fixture();
  const plan = (madeAt, takeId) => ({ engine: 'lines', madeAt, by: 'x', points: f.pkg.scenes.map((s) => ({ sceneId: s.id, takeId, start: 0, end: 4, score: 1, why: 'fixture', added: [], drop: [], alternatives: [] })), lines: [], pieces: [] });
  const v2 = addVersion(f.db, f.item.id, { ...f.pkg, takePlan: plan('2026-11-01', 't1') }, { createdBy: 'takes' });
  putTimeline(f.db, f.item.id, v2.id, { status: 'approved', moves: [POINT_3] });
  const v3 = addVersion(f.db, f.item.id, { ...f.pkg, takePlan: plan('2026-11-02', 't1') }, { createdBy: 'takes' });
  assert.equal(timelineOf(f.db, v3.id).status, 'approved', 'only the time stamp of the plan changed');
  const v4 = addVersion(f.db, f.item.id, { ...f.pkg, takePlan: plan('2026-11-03', 't2') }, { createdBy: 'takes' });
  assert.equal(timelineOf(f.db, v4.id).status, 'draft', 'other takes may say other words');
  assert.match(changeNote(f.db, v4.id), RECHECK);
});

test('the chain goes on: v1 -> v2 -> v3 each carry the effects of the one before', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [POINT_3] });
  const v2 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' });
  const v3 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'pink' }, { createdBy: 'user' });
  assert.deepEqual([v2, v3].map((v) => timelineOf(f.db, v.id).status), ['approved', 'approved']);
});

test('a timeline that was only a draft goes on as a draft without a re-check note; a rejected one is not carried', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'draft', moves: [POINT_3] });
  const v2 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner', note: 'Style' });
  assert.equal(timelineOf(f.db, v2.id).status, 'draft');
  assert.equal(changeNote(f.db, v2.id), 'Style');
  const g = fixture();
  putTimeline(g.db, g.item.id, g.version.id, { status: 'rejected', moves: [POINT_3] });
  const w2 = addVersion(g.db, g.item.id, { ...g.pkg, cardStyle: 'neo' }, { createdBy: 'owner' });
  assert.equal(timelineOf(g.db, w2.id), null);
});

test('a video that never had effects: no row, no audit line, the note exactly as given', () => {
  const f = fixture();
  const v2 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner', note: 'Plain' });
  assert.equal(countRows(f.db, 'move_timelines'), 0);
  assert.equal(carryAudit(f.db).length, 0);
  assert.equal(changeNote(f.db, v2.id), 'Plain');
});

test('only the version before counts: effects are not pulled over a baked version in between', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [POINT_3] });
  const baked = addVersion(f.db, f.item.id, f.pkg, { createdBy: 'import' });
  const v3 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' });
  assert.equal(timelineOf(f.db, baked.id), null);
  assert.equal(timelineOf(f.db, v3.id), null);
  assert.equal(timelineOf(f.db, f.version.id).status, 'approved', 'v1 still has its own');
});
