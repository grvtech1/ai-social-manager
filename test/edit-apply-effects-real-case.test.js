// R5 P6, the P0 real case: a video had approved effects on v8-v13 and none on v14-v44. Any new version dropped them.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { approvedTimelineKey } from '../src/moves/index.js';
import { fixture, moveAt, putTimeline, timelineOf } from './edit-apply-effects-helpers.js';

const POINT_3 = moveAt('mv_a', 'Point 3 begins', 18);
const POINT_5 = moveAt('mv_b', 'Point 5 begins', 36);

function applyStyle(f, cardStyle = 'neo') {
  let d = getEditorDraft(f.db, f.item.id);
  d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'style.set', cardStyle });
  return applyEditorDraft(f.db, f.settings, f.item.id, d.rev);
}

test('Apply of a draft that changes no words: the new version has the approved timeline, still approved', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [POINT_3, POINT_5] });
  assert.notEqual(approvedTimelineKey(f.db, f.version.id), null);
  const { version } = applyStyle(f);
  const row = timelineOf(f.db, version.id);
  assert.ok(row, 'the new version has a move_timelines row');
  assert.equal(row.status, 'approved');
  assert.deepEqual(row.moves.map((m) => [m.uid, m.anchor.wordIdx]), [['mv_a', 18], ['mv_b', 36]]);
  assert.notEqual(approvedTimelineKey(f.db, version.id), null, 'the render would draw the effects');
  assert.equal(timelineOf(f.db, f.version.id).status, 'approved', 'the old version keeps its own row');
});

test('the approval of the VERSION is still revoked; only the effects approval is carried', () => {
  const f = fixture();
  f.db.run("UPDATE content_items SET approved_version_id = ?, state = 'approved' WHERE id = ?", f.version.id, f.item.id);
  f.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, ?, 'approved', 'owner', ?)", f.item.id, f.version.id, f.version.content_hash, new Date().toISOString());
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [POINT_3] });
  const { version } = applyStyle(f);
  const item = f.db.get('SELECT approved_version_id, state FROM content_items WHERE id = ?', f.item.id);
  assert.equal(item.approved_version_id, null);
  assert.equal(item.state, 'scripted');
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND revoked_at IS NULL", f.item.id).n, 0);
  assert.equal(timelineOf(f.db, version.id).status, 'approved');
});
