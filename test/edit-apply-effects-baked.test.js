// R5 P6, owner decision pending: Apply on a baked reel (Stage/3D) works as today for the owner, but the draft carries a
// plain warning so the editor can say so before he clicks.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { BAKED_REASON } from '../src/content/baked.js';
import { fixture } from './edit-apply-effects-helpers.js';

const REASON = 'Made in Stage/3D: applying this makes an app render and revokes approval';

test('the draft of a baked reel (import, reels.render) says so, in plain words, on every read and every step', () => {
  assert.equal(BAKED_REASON, REASON);
  for (const createdBy of ['import', 'reels.render']) {
    const f = fixture({ createdBy });
    let d = getEditorDraft(f.db, f.item.id);
    assert.equal(d.bakedWarning, true, createdBy);
    assert.equal(d.bakedReason, REASON);
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'style.set', cardStyle: 'neo' });
    assert.equal(d.bakedWarning, true, 'still there after a command');
  }
});

test('an ordinary video has no baked warning', () => {
  const f = fixture({ createdBy: 'owner' });
  const d = getEditorDraft(f.db, f.item.id);
  assert.ok(!d.bakedWarning);
  assert.ok(!('bakedReason' in d));
});

test('Apply on a baked reel is NOT refused for the owner: it makes an app version, revokes approval, and the warning is gone', () => {
  const f = fixture({ createdBy: 'import' });
  f.db.run("UPDATE content_items SET approved_version_id = ?, state = 'approved' WHERE id = ?", f.version.id, f.item.id);
  let d = getEditorDraft(f.db, f.item.id);
  d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'style.set', cardStyle: 'neo' });
  const r = applyEditorDraft(f.db, f.settings, f.item.id, d.rev);
  assert.equal(r.version.created_by, 'owner');
  assert.equal(f.db.get('SELECT approved_version_id FROM content_items WHERE id = ?', f.item.id).approved_version_id, null);
  assert.equal(r.job.type, 'content.preview');
  assert.ok(!r.draft.bakedWarning, 'the new version is an app version');
});
