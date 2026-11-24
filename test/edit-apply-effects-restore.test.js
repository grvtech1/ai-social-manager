// R5 P6 decision: restoring a version gives back THAT version's own effects if it had any; otherwise the effects of the
// version being left (the current one) are carried as a draft. Never silently none, never approved by itself.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorDraft, commandEditorDraft, getEditorDraft, restoreEditorVersion } from '../src/content/edit-drafts.js';
import { fixture, moveAt, putTimeline, timelineOf } from './edit-apply-effects-helpers.js';

const A = moveAt('mv_a', 'Point 3 begins', 18);
const B = moveAt('mv_b', 'Point 5 begins', 36);

function applied(f, cardStyle) {
  let d = getEditorDraft(f.db, f.item.id);
  d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'style.set', cardStyle });
  const r = applyEditorDraft(f.db, f.settings, f.item.id, d.rev);
  f.db.run("UPDATE jobs SET status = 'succeeded'");
  return r;
}

test('restore of a version that had its own effects: those effects come back, with the approval they had', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const v2 = applied(f, 'neo');
  f.db.run("UPDATE move_timelines SET moves_json = ?, status = 'approved' WHERE version_id = ?", JSON.stringify([B]), v2.version.id);
  const r = restoreEditorVersion(f.db, f.settings, f.item.id, v2.draft.rev, f.version.id);
  const row = timelineOf(f.db, r.version.id);
  assert.equal(row.status, 'approved');
  assert.deepEqual(row.moves.map((m) => m.uid), ['mv_a'], 'the restored version brings back its own effects, not the current ones');
  assert.deepEqual(timelineOf(f.db, v2.version.id).moves.map((m) => m.uid), ['mv_b'], 'the version left keeps its own');
});

test('restore of a version with no effects of its own: the current effects are carried as a draft with a re-check', () => {
  const f = fixture();
  const v2 = applied(f, 'neo');
  putTimeline(f.db, f.item.id, v2.version.id, { status: 'approved', moves: [B] });
  const r = restoreEditorVersion(f.db, f.settings, f.item.id, v2.draft.rev, f.version.id);
  const row = timelineOf(f.db, r.version.id);
  assert.equal(row.status, 'draft', 'the same words, but he chose to go back: he approves again');
  assert.deepEqual(row.moves.map((m) => m.uid), ['mv_b']);
  assert.match(r.version.change_note, /^Restored version 1.*effects need a re-check$/);
});

test('restore of a version that had only a draft timeline brings the draft back as a draft', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'draft', moves: [A] });
  const v2 = applied(f, 'neo');
  const r = restoreEditorVersion(f.db, f.settings, f.item.id, v2.draft.rev, f.version.id);
  assert.equal(timelineOf(f.db, r.version.id).status, 'draft');
  assert.equal(r.version.change_note, 'Restored version 1', 'nothing was approved, so nothing to re-check');
});

test('restore with no effects anywhere creates no row', () => {
  const f = fixture();
  const v2 = applied(f, 'neo');
  const r = restoreEditorVersion(f.db, f.settings, f.item.id, v2.draft.rev, f.version.id);
  assert.equal(timelineOf(f.db, r.version.id), null);
});
