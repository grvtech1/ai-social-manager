// P1C, PR C1 verify: the lines a 60 s recording makes (about 150 words) join without a hitch. planStoryJoin, on sound
// levels made from the words (his voice where a word is, the room's quiet between), throws nothing, keeps every line
// and finds no line "in no take" (the error that failed 3 of 8 joins before, src/content/story-plan.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { currentVersion } from '../src/content/store.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { newId, nowIso } from '../src/core/util.js';
import { FIXTURE_WORDS } from './recording-60s-fixture.js';

const SECONDS = Math.ceil(FIXTURE_WORDS.at(-1).end + 1);

/** 10 ms sound levels: -20 dB while a word is said, -70 dB (the room) otherwise. */
function levelsOfWords(words) {
  const lv = new Float64Array(SECONDS * 100).fill(-70);
  for (const w of words) lv.fill(-20, Math.round(w.start * 100), Math.round(w.end * 100));
  return lv;
}

test('verify: the 60 s fixture joins with 100% of its lines kept and 0 "in no take" errors', async () => {
  assert.ok(FIXTURE_WORDS.length >= 140 && FIXTURE_WORDS.length <= 160, `${FIXTURE_WORDS.length} words`);
  assert.ok(SECONDS >= 55 && SECONDS <= 70, `${SECONDS} s`);
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = createRecording(db, settings, { title: 'Verify join' });
  const takeId = newId('ast');
  const meta = { takeLook: { seconds: SECONDS }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: FIXTURE_WORDS.map((w) => ({ ...w })) } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', 'x.mp4', 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", takeId, contentId, nowIso(), JSON.stringify(meta));
  startRecordingEdit(db, contentId);
  const pkg = currentVersion(db, contentId).package;
  const take = { id: takeId, path: 'x.mp4', original_name: 'recording.mp4', meta };
  let errors = 0;
  let joined;
  try {
    joined = await planStoryJoin({ db, settings, pkg, takeRows: { [takeId]: take }, transcriptOf: () => ({ words: meta.transcript.words }), levelsOf: async () => levelsOfWords(FIXTURE_WORDS), shiftOf: async () => 0 });
  } catch (err) {
    errors += /in no take/.test(err.message) ? 1 : 0;
    throw err;
  }
  const lines = joined.story.lines;
  const kept = lines.filter((l) => l.status === 'kept').length;
  assert.equal(errors, 0);
  assert.equal(kept, lines.length, `${kept} of ${lines.length} lines kept`);
  assert.equal(lines.length, pkg.takePlan.lines.length);
  assert.ok(joined.story.pieces.length >= 1);
  assert.ok(joined.edit && typeof joined.edit === 'object', 'an edit planned');
  console.log(`# verify: ${FIXTURE_WORDS.length} words, ${SECONDS} s, ${pkg.scenes.length} points, ${lines.length} lines, ${kept} kept (${Math.round((100 * kept) / lines.length)}%), ${joined.story.pieces.length} pieces, leftOut ${joined.story.leftOut.length}, ${errors} "in no take" errors`);
});
