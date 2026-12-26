// What must not replace or forget a first edit: an AI rewrite of a point is refused for a video from his recording, and
// "Choose takes again" keeps where each line was said and what was cut, asked and kept. Made-up words only.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentVersion } from '../src/content/store.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { planJoins } from '../src/content/takes-job.js';
import { rewritableScene } from '../src/scripting/variants.js';
import { addTake } from './first-edit-db-helpers.js';

const HELLO = 'aaj dukaan ke ek kaam ki baat';
const BILL = 'dukaan ka invoice printer se nikalta hai';
const CARE = 'रोज़ सुबह दुकान खोलकर printer साफ़ करो';
const ASIDE = 'yeh Paytm wala camera theek hai na';
const MONEY = 'grahak ko paisa wapas turant milta';
const END = 'agle hafte phir milenge dosto';
const NONE = { has: () => false, get: async () => null };

function firstEdited() {
  const db = freshDb();
  const settings = settingsFor(db, { aiEdit: { firstEdit: 'all' } });
  const { contentId } = createRecording(db, settings, { title: 'Dukaan in one minute', language: 'hinglish' });
  addTake(db, contentId, [HELLO, BILL, ASIDE, CARE, END]);
  addTake(db, contentId, [BILL, MONEY, END]);
  // The free AI's answer: the third sentence is an aside, so it is asked.
  const answer = Array.from({ length: 8 }, (_, i) => (i === 2 ? { use: false, reason: 'aside', sameAs: null } : { use: true, reason: null, sameAs: null }));
  startRecordingEdit(db, contentId, () => {}, { answer });
  return { db, settings, contentId, pkg: () => currentVersion(db, contentId).package };
}

test('an AI rewrite of a point is refused for a video from his recording', () => {
  const v = firstEdited();
  for (const scene of v.pkg().scenes) {
    assert.throws(() => rewritableScene(v.db, v.contentId, scene.id), (e) => e.status === 409 && e.message === 'This video uses your recording. Change it in Edit.');
  }
});

test('"Choose takes again" keeps the pinned lines, the cuts, the questions and what he kept', async () => {
  const v = firstEdited();
  // He answers the question by keeping the line, then saves.
  const draft = getEditorDraft(v.db, v.contentId);
  const asked = draft.project.package.takePlan.marks[0].lineId;
  const kept = commandEditorDraft(v.db, v.contentId, draft.rev, { type: 'line.decision', lineId: asked, decision: null });
  applyEditorDraft(v.db, v.settings, v.contentId, kept.rev);
  const before = v.pkg().takePlan;
  assert.ok(before.marks[0].kept && before.cuts.length && before.tellings.length);
  // Even with the older one-part-per-point engine chosen in Setup, his lines are planned line by line.
  await planJoins({ db: v.db, secrets: NONE, settings: settingsFor(v.db, { aiEdit: { engine: 'points' } }), contentId: v.contentId });
  const after = v.pkg().takePlan;
  for (const key of ['by', 'lineChoices', 'marks', 'cuts', 'tellings']) assert.deepEqual(after[key], before[key], key);
  const said = (plan) => plan.lines.map((l) => [l.id, l.status, l.decision ?? null, l.takeId, l.start, l.end]);
  assert.deepEqual(said(after), said(before));
});
