// Shared set-up for the P1C AI first pass tests: a recording-first video made from the 60 s fixture, its lines made
// ("Your edit is ready") and its editor draft opened. FILLED is the fixture with two fillers said into it.
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { newId, nowIso } from '../src/core/util.js';
import { FIXTURE_WORDS, WORD_GAP, WORD_SECONDS } from './recording-60s-fixture.js';

const r3 = (x) => Math.round(x * 1000) / 1000;

/** The words with `text` said right after word `after` (later words move on by one word and its gap). Frozen, new objects. */
export function withWord(words, after, text) {
  const step = WORD_SECONDS + WORD_GAP;
  const start = words[after].end + WORD_GAP;
  const added = Object.freeze({ text, start: r3(start), end: r3(start + WORD_SECONDS) });
  const later = words.slice(after + 1).map((w) => Object.freeze({ ...w, start: r3(w.start + step), end: r3(w.end + step) }));
  return Object.freeze([...words.slice(0, after + 1), added, ...later]);
}

/** The index of the first word `text` at or after `from`. */
export const wordAt = (words, text, from = 0) => words.findIndex((w, i) => i >= from && w.text === text);

/** The fixture with "umm" after "aaj" (first sentence) and "aaa" after "bilkul" (second sentence). */
export const FILLED = (() => {
  const one = withWord(FIXTURE_WORDS, wordAt(FIXTURE_WORDS, 'aaj'), 'umm');
  return withWord(one, wordAt(one, 'bilkul'), 'aaa');
})();

/** Words of sentences said in order, timed like the 60 s fixture: [[sentence, pause after (s)]]. Frozen. */
export function wordsOf(said) {
  const out = [];
  let t = 0.5;
  for (const [sentence, pause] of said) {
    const words = sentence.split(' ');
    words.forEach((text, k) => {
      out.push(Object.freeze({ text, start: r3(t), end: r3(t + WORD_SECONDS) }));
      t += WORD_SECONDS + (k === words.length - 1 ? pause : WORD_GAP);
    });
  }
  return Object.freeze(out);
}

/** A short how-to recording: "step 1 ... step 2 ..." and a spoken list of three, with one "umm". */
export const STEPS = wordsOf([
  ['Aaj main aapko umm do steps mein video banana sikhata hoon.', 0.6],
  ['Step 1 document upload karo.', 0.6],
  ['Step 2 ye settings kholo aur Hindi chuno.', 0.6],
  ['Pehla notes, doosra script, teesra video.', 0.6],
  ['Bas itna hi, follow karna mat bhoolna.', 0.4],
]);

export function addTake(db, contentId, words) {
  const id = newId('ast');
  const meta = { takeLook: { seconds: 70 }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: words.map((w) => ({ ...w })) } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, path.join(paths.uploads, `${id}.mp4`), contentId, nowIso(), JSON.stringify(meta));
  return id;
}

/** { db, settings, id, takeId, words, draft, base }: a recording-first video ready to edit (base = the draft's project). */
export function recordingVideo(words = FILLED) {
  const db = freshDb();
  const settings = settingsFor(db, { production: { editorCards: true } }); // the pass adds text cards only where they are drawn
  const { contentId } = createRecording(db, settings, { title: 'Gemini in one minute', language: 'hinglish' });
  const takeId = addTake(db, contentId, words);
  startRecordingEdit(db, contentId);
  const draft = getEditorDraft(db, contentId);
  return { db, settings, id: contentId, takeId, words, draft, base: draft.project };
}
