// "Preview this section" shows the sentence he stands on, also when he cut all of a point: the video is then made without that point and its sentences get
// other names (empty-points.js), while the page knows them by the names of his draft. A made-up recording, no render.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { editorPlan } from '../src/content/editor-plan.js';
import { windowRequest } from '../src/content/editor-window-preview.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { chosenWindow } from '../src/edit/window.js';
import { addTake, madeSentences } from './first-edit-db-helpers.js';
import { levelsOf, planned, saidOf } from './real-clock-helpers.js';

const KEEP = { use: true, reason: null, sameAs: null };

/** A recording of eleven sentences in two takes; the third is said twice and its first telling is not used. */
function recording() {
  const db = freshDb();
  const settings = settingsFor(db, { aiEdit: { firstEdit: 'all' } });
  const { contentId: id } = createRecording(db, settings, { title: 'Water your plants', language: 'en' });
  const told = madeSentences(10, 7, 18);
  const said = [...told.slice(0, 3), ...told.slice(2)];
  addTake(db, id, said.slice(0, 5));
  addTake(db, id, said.slice(5));
  startRecordingEdit(db, id, () => {}, { answer: said.map((_, i) => (i === 2 ? { use: false, reason: 'retake', sameAs: 4 } : KEEP)) });
  const v = { db, settings, id, said: saidOf(db, id) };
  const draft = () => getEditorDraft(db, id);
  const lines = () => draft().project.package.takePlan.lines;
  const send = (command) => commandEditorDraft(db, id, draft().rev, command);
  const cut = (...points) => send({ type: 'lines.decision', lineIds: lines().filter((l) => points.includes(l.sceneId) && l.status === 'kept').map((l) => l.id), decision: 'drop' });
  return { ...v, draft, lines, send, cut };
}

for (const [what, edit] of [
  ['nothing cut', () => {}],
  ['a point in the middle cut', (v) => v.cut('p3')],
  ['the opening cut', (v) => v.cut('hook')],
  ['the opening and the point with the retake cut', (v) => v.cut('hook', 'p1')],
  ['a moved point, and the one before it cut', (v) => { v.send({ type: 'point.move', sceneId: 'p5', toIndex: 2 }); v.cut('p1'); }],
  ['a moved point that is cut itself', (v) => { v.send({ type: 'point.move', sceneId: 'p5', toIndex: 2 }); v.cut('p5', 'p3'); }],
]) {
  test(`the section is where the page has the sentence: ${what}`, async () => {
    const v = recording();
    edit(v);
    assert.ok(v.lines().some((l) => l.status === 'dropped'), 'the unused telling is there');
    const { rev } = v.draft();
    const byFile = Object.fromEntries(v.db.all('SELECT id, path FROM assets').map((a) => [a.path, a.id]));
    const page = await editorPlan({ db: v.db, settings: v.settings, contentId: v.id, levelsOf: async (file) => levelsOf(v.said[byFile[file]]) });
    const inVideo = new Map(page.lines.map((l) => [l.id, l]));
    for (const [n, { id }] of v.lines().entries()) {
      const { pkg, place } = windowRequest(v.db, v.settings, v.id, { rev, line: id, length: 8 });
      const { edit: joined } = await planned(v, pkg);
      const { from } = chosenWindow(joined, pkg.takePlan.lines.map((l) => l.id), { ...place, length: 8 });
      const at = inVideo.get(v.lines().slice(n).find((l) => inVideo.has(l.id)).id); // one that is out: the next one that is in
      assert.ok(from > at.start && from < at.end, `${id}: the section is at ${from} s, the page has it at ${at.start} to ${at.end} s`);
    }
  });
}

test('a sentence that is not in his edit is refused; it does not become the first one', () => {
  const v = recording();
  v.cut('hook');
  const { rev } = v.draft();
  for (const line of ['p9:1', 'p1:7']) assert.throws(() => windowRequest(v.db, v.settings, v.id, { rev, line, length: 8 }), /not in your edit/, line);
});
