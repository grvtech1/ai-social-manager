// A recording he edits for the first time has no joined clip yet: its package names no presenter. His file over his words must
// be free to stand there all the same, come into the video with the first Next, and be seen in "Preview this section".
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { forScreen } from '../src/content/caption-anchor-context.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { withHisTakes } from '../src/content/editor-source.js';
import { windowRequest } from '../src/content/editor-window-preview.js';
import { overChoices } from '../src/content/over-files.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { addFile, over } from './over-words-fixture.js';
import { scanOf } from './room-fixture.js';

function firstEdit() {
  const v = recordingVideo();
  addFile(v.db, null, 'ast_pic', 'screenshot');
  assert.equal(v.base.package.presenter, undefined, 'nothing is joined before he edits');
  const lines = v.base.package.takePlan.lines.filter((l) => l.status === 'kept');
  /** The words of a kept sentence: { takeId, fromWord, toWord }. */
  const wordsOf = (line) => {
    const at = v.words.flatMap((w, i) => (w.start >= line.start - 0.001 && w.end <= line.end + 0.001 ? [i] : []));
    return { takeId: v.takeId, fromWord: at[0], toWord: Math.min(at.at(-1), at[0] + 5) };
  };
  return { ...v, lines, wordsOf };
}
const set = (words) => ({ type: 'insert.set', ...words, look: 'file', file: over('ast_pic') });

test('on a new recording his words are free, but for the first second', () => {
  const { db, settings, id, draft, lines, wordsOf } = firstEdit();
  const choices = (words) => overChoices(db, settings, id, { words }, (file) => file);
  assert.equal(choices(wordsOf(lines[1])).taken, null);
  assert.match(choices(wordsOf(lines[0])).taken, /first second of the video stays with you/);
  const next = commandEditorDraft(db, id, draft.rev, set(wordsOf(lines[1])));
  assert.equal(next.insertNotes, undefined, 'nothing keeps it out of the video');
});

test('the first Next joins his takes, also when nothing was cut: never a video without him', () => {
  const { db, settings, id, draft, lines, wordsOf } = firstEdit();
  const next = commandEditorDraft(db, id, draft.rev, set(wordsOf(lines[1])));
  const applied = applyEditorDraft(db, settings, id, next.rev);
  assert.deepEqual([applied.job.type, applied.rejoining], ['takes.join', true]);
  assert.equal(applied.version.package.editSettings.inserts[0].file.assetId, 'ast_pic');
});

test('"Preview this section" works before the first join', () => {
  const { db, settings, id, draft, lines, wordsOf } = firstEdit();
  const next = commandEditorDraft(db, id, draft.rev, set(wordsOf(lines[1])));
  const asked = windowRequest(db, settings, id, { rev: next.rev, from: 3, length: 8 });
  assert.equal(asked.pkg.presenter.mode, 'camera');
  assert.equal(asked.over.files.length, 1);
});

test('the player has him where the finished video will have him before anything is joined: down for a print, his captions under his chin, the print above his hair', () => {
  const { db, settings, id, draft, lines, wordsOf, takeId } = firstEdit();
  db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.takeFace', json(?)) WHERE id = ?", JSON.stringify(scanOf({ hair: 330, face: 578, seconds: 60 })), takeId);
  const seen = () => forScreen(db, id, getEditorDraft(db, id));
  const before = seen().hisPlace;
  assert.equal(before.measured, true);
  assert.deepEqual([before.stamped.hairAt, before.stamped.shift], [490, 160], 'and where he comes to when a stamp is put over his hair');
  commandEditorDraft(db, id, draft.rev, { ...set(wordsOf(lines[1])), file: over('ast_pic', { place: 'print' }) });
  const { hisPlace, captionFace } = seen();
  assert.equal(hisPlace.shift, 260);
  assert.ok(before.shift < 260, `${before.shift} px without the print`);
  assert.equal(captionFace.faceTop, 590);
  const { lay } = overChoices(db, settings, id, {}, (file) => file);
  assert.deepEqual([lay.shift, lay.zone.y + lay.zone.h], [260, 590 - 30]);
});

test('only a recording that waits for its first join is read as him from his takes', () => {
  const pkg = getEditorDraft(...(({ db, id }) => [db, id])(recordingVideo())).project.package;
  assert.equal(withHisTakes(pkg).presenter.mode, 'camera');
  for (const other of [{ ...pkg, presenter: { mode: 'none', assetId: null } }, { ...pkg, takePlan: undefined }, { ...pkg, generation: { method: 'ai', provider: 'x' } }]) assert.equal(withHisTakes(other), other);
});
