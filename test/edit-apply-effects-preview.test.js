// R5 P6: "the diff of Apply shows it": the effects a draft would carry, read before Apply, go into the P1 diff as one item.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { createEditProject } from '../src/content/edit-project.js';
import { previewEffectsCarry } from '../src/moves/carry-store.js';
import { countRows, fixture, moveAt, putTimeline } from './edit-apply-effects-helpers.js';

const A = moveAt('mv_a', 'Point 3 begins', 18);
const B = moveAt('mv_b', 'Point 5 begins', 36);
const effectsItem = (items) => items.find((i) => i.kind === 'effects');

test('a reorder in the draft shows up in the diff of Apply as moved effects that need a re-check', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A, B] });
  const d = commandEditorDraft(f.db, f.item.id, getEditorDraft(f.db, f.item.id).rev, { type: 'point.move', sceneId: 'p3', toIndex: 1 });
  const effects = previewEffectsCarry(f.db, f.item.id, d.project.package);
  const item = effectsItem(diffProjects(createEditProject(f.version.package), d.project, { effects }));
  assert.deepEqual([item.kept, item.moved, item.dropped, item.ambiguous, item.recheck], [1, 1, 0, 0, true]);
  assert.deepEqual(item.changes.find((c) => c.kind === 'moved').new, { wordIdx: 9, phrase: 'Point 3 begins' });
});

test('a draft that changes no words shows effects kept and nothing to re-check', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const d = commandEditorDraft(f.db, f.item.id, getEditorDraft(f.db, f.item.id).rev, { type: 'style.set', cardStyle: 'neo' });
  const item = effectsItem(diffProjects(createEditProject(f.version.package), d.project, { effects: previewEffectsCarry(f.db, f.item.id, d.project.package) }));
  assert.deepEqual([item.kept, item.recheck], [1, false]);
});

test('looking changes nothing: no row, no audit line, no version; a video without effects gives null', () => {
  const f = fixture();
  assert.equal(previewEffectsCarry(f.db, f.item.id, f.version.package), null);
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  previewEffectsCarry(f.db, f.item.id, { ...f.version.package, cardStyle: 'neo' });
  assert.equal(countRows(f.db, 'move_timelines'), 1);
  assert.equal(countRows(f.db, 'content_versions'), 1);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'moves.carry'").n, 0);
});
