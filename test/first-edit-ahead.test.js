// The first edit of a long talk takes seconds: it is made on a thread of its own ahead of its use, so the app answers
// meanwhile. Made-up words only.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { getItem } from '../src/content/store.js';
import { createRecording, firstEditAhead, startRecordingEdit, EDIT_READY } from '../src/content/recording-start.js';
import { addTake, madeSentences } from './first-edit-db-helpers.js';

function video() {
  const db = freshDb();
  const settings = settingsFor(db, { aiEdit: { firstEdit: 'all' } });
  const { contentId } = createRecording(db, settings, { title: 'A long talk', language: 'hinglish' });
  addTake(db, contentId, madeSentences(60, 3));
  addTake(db, contentId, madeSentences(60, 5));
  return { db, contentId, reason: () => getItem(db, contentId).state_reason };
}

/** How often a timer got its turn while `work` ran. */
async function turnsDuring(work) {
  let turns = 0;
  const timer = setInterval(() => { turns += 1; }, 5);
  try {
    return { value: await work(), turns };
  } finally {
    clearInterval(timer);
  }
}

test('the app gets its turn while a long first edit is made, and the edit made there is the one used', async () => {
  const v = video();
  const { value: ahead, turns } = await turnsDuring(() => firstEditAhead({ db: v.db, contentId: v.contentId }));
  assert.ok(turns >= 10, `a timer ran ${turns} times`);
  assert.equal(ahead.result.next.takePlan.lines.length, 120);
  const marked = { ...ahead, result: { ...ahead.result, left: 'made ahead' } };
  startRecordingEdit(v.db, v.contentId, () => {}, { ahead: marked });
  assert.equal(v.reason(), `${EDIT_READY}. made ahead.`);
});

test('an edit made ahead is not used once a take was added, and a newer telling is read on the thread too', async () => {
  const v = video();
  const ahead = await firstEditAhead({ db: v.db, contentId: v.contentId });
  addTake(v.db, v.contentId, madeSentences(3, 9));
  startRecordingEdit(v.db, v.contentId, () => {}, { ahead: { ...ahead, result: { ...ahead.result, left: 'old' } } });
  assert.equal(v.reason(), EDIT_READY);
  // He has a version of his own now: a later take only says what it tells again.
  v.db.run("UPDATE content_versions SET created_by = 'owner' WHERE content_id = ?", v.contentId);
  addTake(v.db, v.contentId, madeSentences(60, 3).slice(0, 5));
  const telling = await firstEditAhead({ db: v.db, contentId: v.contentId });
  assert.equal(telling.step, 'newTelling');
  startRecordingEdit(v.db, v.contentId, () => {}, { ahead: telling });
  assert.equal(v.reason(), 'New take: 5 lines have a new telling.');
});
