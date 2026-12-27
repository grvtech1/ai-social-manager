// P1C C1 re-review follow-ups (built with PR C3): a title with a line or paragraph separator is refused; nothing that
// stops later overwrites "Your edit is ready" (his lines exist) or writes into a locked video's state reason; the "edit
// exists" note is honest; a take's failure text is plain.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerRecordings } from '../src/web/api-recordings.js';
import { addVersion, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRecording, startRecordingEdit, EDIT_READY, EDIT_EXISTS } from '../src/content/recording-start.js';
import { afterTranscribeChain, noteTranscribeFailed, renderAsRecorded, SWITCHED_OFF } from '../src/content/recording-route.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { newId, nowIso } from '../src/core/util.js';
import { FIXTURE_WORDS } from './recording-60s-fixture.js';

const NONE = { has: () => false, get: async () => null };
const SENTINEL = 'He is checking this video';

function addTake(db, contentId, words = FIXTURE_WORDS) {
  const id = newId('ast');
  const meta = { takeLook: { seconds: 65 }, ...(words ? { transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: words.map((w) => ({ ...w })) } } : {}) };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, path.join(paths.uploads, `${id}.mp4`), contentId, nowIso(), JSON.stringify(meta));
  return id;
}
function recording({ lines = false, words = FIXTURE_WORDS } = {}) {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = createRecording(db, settings, { title: 'Gemini in one minute' });
  addTake(db, contentId, words);
  if (lines) startRecordingEdit(db, contentId);
  return { db, settings, contentId };
}
const reasonOf = (db, id) => getItem(db, id).state_reason;
const lock = (db, id) => db.run("UPDATE content_items SET state = 'approved', state_reason = ? WHERE id = ?", SENTINEL, id);

// --- 1: line and paragraph separators in a title ---

async function postRecording(router, body) {
  const route = router.match('POST', '/api/recordings');
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  try {
    await route.handler(Readable.from([Buffer.from(JSON.stringify(body))]), res, route.params, new URL('http://127.0.0.1/api/recordings'));
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

test('a title holding U+2028 or U+2029 is refused like any line break', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const router = createRouter();
  registerRecordings(router, { db, getSettings: () => settings });
  for (const title of ['Gemini tool', 'Gemini tool']) {
    const reply = await postRecording(router, { title });
    assert.equal(reply.status, 422, JSON.stringify(title));
    assert.match(reply.body.error.message, /hidden or control characters/);
  }
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_items').n, 0);
  assert.equal((await postRecording(router, { title: 'Gemini tool' })).status, 201);
});

// --- 2: "Your edit is ready" and locked videos ---

test('renderAsRecorded on a recording item never hides "Your edit is ready", nor writes into a locked video', () => {
  const ready = recording({ lines: true });
  assert.equal(reasonOf(ready.db, ready.contentId), EDIT_READY);
  assert.equal(renderAsRecorded(ready.db, ready.contentId, 'the next step could not start'), null);
  assert.equal(reasonOf(ready.db, ready.contentId), EDIT_READY);

  const locked = recording();
  lock(locked.db, locked.contentId);
  assert.equal(renderAsRecorded(locked.db, locked.contentId, 'the transcription failed'), null);
  assert.equal(reasonOf(locked.db, locked.contentId), SENTINEL);
});

test('a chain switched off meanwhile never hides "Your edit is ready"; a script video is told as before', async () => {
  const f = recording({ lines: true });
  const handlers = createHandlers({ db: f.db, secrets: NONE, getSettings: () => f.settings });
  const ctx = { log: () => {}, job: { id: 'job_t' }, heartbeat: () => {} };
  assert.deepEqual(await handlers['takes.transcribe']({ contentId: f.contentId, chain: true }, ctx), { chainStopped: 'ai_edit_off' });
  assert.equal(reasonOf(f.db, f.contentId), EDIT_READY);

  const idea = getIdea('counter-arguments');
  const item = createContentItem(f.db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(f.db, item.id, packageFromIdea(idea, f.settings), { createdBy: 'template' });
  await handlers['takes.transcribe']({ contentId: item.id, chain: true }, ctx);
  assert.equal(reasonOf(f.db, item.id), SWITCHED_OFF);
});

test('a failed chain transcription never writes into a locked recording item', () => {
  const f = recording();
  lock(f.db, f.contentId);
  noteTranscribeFailed(f.db, f.contentId);
  assert.equal(reasonOf(f.db, f.contentId), SENTINEL);
});

// --- 3: an honest "edit exists" note ---

test('the note when his own edit exists says his lines were not made again', () => {
  assert.equal(EDIT_EXISTS, 'Your edit already exists, so your lines were not made again.');
});

// --- 4: a take's failure text is plain ---

test('the not-transcribed reason shows the take\'s failure as plain text, at most 160 characters of it', () => {
  const f = recording({ words: null }); // a take that has words makes the edit, whatever another take did
  afterTranscribeChain(f.db, f.contentId, { transcribed: 0, where: 'kaggle', notKept: [`my‮ take\n.mp4:\tfailed ${'x'.repeat(300)}`] });
  const reason = reasonOf(f.db, f.contentId);
  assert.match(reason, /^Your recording was not transcribed \(my take \.mp4: failed x+/);
  assert.ok(!/[\p{Cc}\p{Cf}]/u.test(reason), JSON.stringify(reason));
  assert.ok(reason.length <= 160 + 'Your recording was not transcribed (). Press Transcribe to try again.'.length);
});
