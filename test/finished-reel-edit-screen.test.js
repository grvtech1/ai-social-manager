// The Edit screen on a finished reel: it says that the video is a finished one, also after a caption edit, and its Apply then replaces
// it (his own choice, told first) with everything he changed: a voice pick alone is a change too.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { MAKERS, asFiled, finishedReel, runRenderJob, serve, video, withWords } from './finished-reel-fixture.js';

for (const maker of MAKERS) {
  test(`${maker}: the Edit screen still says the video is a finished one after a caption edit, and Apply stays allowed`, async (t) => {
    const w = finishedReel(maker);
    const { put } = await serve(t, w);
    await put(withWords(w.v1.package, 'New'));
    assert.equal(getEditorDraft(w.db, w.id).bakedWarning, true, 'while its job waits');
    await runRenderJob(w);
    const d = getEditorDraft(w.db, w.id);
    assert.equal(d.bakedWarning, true, 'and once it ran');
    const changed = commandEditorDraft(w.db, w.id, d.rev, { type: 'style.set', cardStyle: 'neo' });
    assert.equal(changed.bakedWarning, true, 'every answer of the draft says it');
    const r = applyEditorDraft(w.db, w.settings(), w.id, changed.rev);
    assert.equal(r.job.type, 'content.preview');
    assert.equal(getEditorDraft(w.db, w.id).bakedWarning, undefined, 'the applied version is an app version');
  });
}

test("the app's own video gets no such notice", () => {
  const w = video('template');
  assert.equal('bakedWarning' in getEditorDraft(w.db, w.id), false);
});

test('Apply with only a voice pick makes the voice again; it is not taken for a caption edit', () => {
  const voice = { engine: 'indicf5' };
  const w = finishedReel('import', { change: (pkg) => ({ ...asFiled(pkg), voice }) });
  const d = getEditorDraft(w.db, w.id);
  const row = w.db.get('SELECT project_json FROM edit_drafts WHERE content_id = ?', w.id);
  const project = JSON.parse(row.project_json);
  const picked = { ...project, package: { ...project.package, voice: { ...voice, pickedSeeds: [{ unitId: 'u1', seed: 7 }] } } };
  w.db.run('UPDATE edit_drafts SET project_json = ? WHERE content_id = ?', JSON.stringify(picked), w.id);
  assert.equal(applyEditorDraft(w.db, w.settings(), w.id, d.rev).job.type, 'voice.candidates.join');
});
