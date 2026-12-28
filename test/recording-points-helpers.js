// A made-up recording whose points are known: one take for each point (t1 for the hook, t2 for p1, ...), two sentences in each.
import { freshDb, settingsFor } from './helpers.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { currentVersion } from '../src/content/store.js';
import { take } from './first-edit-helpers.js';
import { addTake, madeSentences } from './first-edit-db-helpers.js';
import { firstPackage } from './v5-edit-first-fixture.js';

const KEEP = { use: true, reason: null, sameAs: null };
const WORDS = 18; // in a sentence: two of them fill a point, so every take is a point of its own

/** { pkg: the first edit of it, takes: [{ id, words }] }. */
export function recordingOf(points, seed = 7) {
  const said = madeSentences(points * 2, seed, WORDS);
  const takes = Array.from({ length: points }, (_, i) => take(`t${i + 1}`, said.slice(2 * i, 2 * i + 2)));
  return { pkg: firstPackage({ takes, answer: said.map(() => KEEP) }), takes };
}

/** His recording in a database, with its first edit made: five takes, each a point of two sentences. */
export function recorded() {
  const db = freshDb();
  const settings = settingsFor(db, { aiEdit: { firstEdit: 'all' } });
  const { contentId: id } = createRecording(db, settings, { title: 'Water your plants', language: 'en' });
  const said = madeSentences(10, 7, WORDS);
  for (let i = 0; i < 5; i += 1) addTake(db, id, said.slice(2 * i, 2 * i + 2));
  startRecordingEdit(db, id, () => {}, { answer: said.map(() => KEEP) });
  const draft = () => getEditorDraft(db, id);
  const send = (command) => commandEditorDraft(db, id, draft().rev, command);
  const cut = (...lineIds) => send({ type: 'lines.decision', lineIds, decision: 'drop' });
  return { db, settings, id, said, draft, send, cut, version: () => currentVersion(db, id), save: () => applyEditorDraft(db, settings, id, draft().rev) };
}

/** The points as one line each: "p1 explanation: in out". */
export const shape = (pkg) => pkg.scenes.map((s) => `${s.id} ${s.role}: ${pkg.takePlan.lines.filter((l) => l.sceneId === s.id).map((l) => (l.status === 'kept' ? 'in' : 'out')).join(' ')}`);
