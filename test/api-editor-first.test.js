// The first edit's routes through the real router (src/web/api-editor.js, api-editor-first.js): reading the draft of any
// video that began as a recording works; the offer and the job are only for a video that may still change, and only on the laptop.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRouter, fail } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorFirst } from '../src/web/api-editor-first.js';
import { LAPTOP_ONLY_JOBS, phoneBlocked } from '../src/web/phone.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { paths } from '../src/config.js';
import { currentVersion } from '../src/content/store.js';
import { createRecording, firstEditOffer, startRecordingEdit } from '../src/content/recording-start.js';
import { BY_MODEL } from '../src/content/recording-package.js';
import { askedNow } from '../src/content/his-words.js';
import { newId, nowIso } from '../src/core/util.js';
import { take } from './first-edit-helpers.js';

function addTake(db, contentId, sentences, second) {
  const id = newId('ast');
  const meta = { takeLook: { seconds: 65 }, transcript: { source: 'Whisper', method: 'asr', clock: 'file', words: take(id, sentences).words } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', ?, 'upload', 'owned', '[]', 1, ?, ?, ?)",
    id, path.join(paths.uploads, `${id}.mp4`), id, contentId, new Date(Date.parse(nowIso()) + second * 1000).toISOString(), JSON.stringify(meta));
}

/** A video of two takes whose lines come from the newest one: a first edit can be offered. */
function setup() {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const { contentId: id } = createRecording(db, settings, { title: 'Dukaan in one minute', language: 'hinglish' });
  addTake(db, id, ['aaj dukaan ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai', 'agle hafte phir milenge dosto'], 1);
  addTake(db, id, ['dukaan ka invoice printer se nikalta hai', 'grahak ko paisa wapas turant milta', 'agle hafte phir milenge dosto'], 2);
  startRecordingEdit(db, id);
  const ctx = { db, getSettings: () => settings, secrets: { has: () => false } };
  const router = createRouter();
  registerEditor(router, ctx);
  registerEditorFirst(router, ctx);
  const call = async (method, end, body, req = {}) => {
    const url = new URL(`/api/content/${id}/editor${end}`, 'http://127.0.0.1');
    const { handler, params } = router.match(method, url.pathname);
    const reply = {};
    const res = { writeHead(status) { reply.status = status; }, end(text) { reply.body = JSON.parse(text); } };
    const sent = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), req);
    try { await handler(sent, res, params, url); } catch (err) { fail(res, err); }
    return reply;
  };
  const open = (req) => call('GET', '', null, req);
  /** A press, with what the page showed: an AI edit needs it. */
  const make = async (ai) => call('POST', '/first/make', { ai, ...(ai ? { asks: (await open()).body.data?.firstEdit?.asks } : {}) });
  return { db, id, open, make, jobs: () => db.all("SELECT * FROM jobs WHERE type = 'editor.first-edit'") };
}

test('a video that may still change: its draft opens with the offer', async () => {
  const f = setup();
  const reply = await f.open();
  assert.equal(reply.status, 200);
  const takeIds = f.db.all("SELECT id FROM assets WHERE content_id = ? AND kind = 'take_video'", f.id).map((row) => row.id);
  const { takeIds: named, asks, ...offer } = reply.body.data.firstEdit;
  assert.deepEqual(offer, { takes: 2, ai: 'none' });
  assert.deepEqual([...named].sort(), takeIds.sort(), 'the takes that a yes here is about');
  assert.deepEqual([asks.versionId, asks.reader, asks.files.map((x) => x.id).sort()], [currentVersion(f.db, f.id).id, 'google', takeIds]);
  assert.match(asks.takes, /^[0-9a-f]{64}$/, 'the mark of the words as they are now');
});

test('a first edit made by rules alone is offered again for its short version, while it is longer than his target and he changed nothing', async () => {
  const f = setup();
  addTake(f.db, f.id, ['mera bhai purani cycle roz chalata hai', 'cheeni wali chai doctor ne mana ki thi', 'barish mein chhat se paani tapakta raha'], 3);
  startRecordingEdit(f.db, f.id, () => {}, { all: true });
  assert.equal(firstEditOffer(f.db, f.id), null, 'short enough as it is');
  settingsFor(f.db, { production: { durationTargetSeconds: 10 } });
  assert.deepEqual(firstEditOffer(f.db, f.id), { takes: 3, short: true });
  assert.equal((await f.make(true)).status, 202);
  f.db.run("UPDATE content_versions SET created_by = 'owner' WHERE content_id = ?", f.id);
  assert.equal(firstEditOffer(f.db, f.id), null, 'his own version is never replaced');
});

test('made with the free AI but without a good short version: he may ask again; with one, or short enough, there is no offer', () => {
  const f = setup();
  addTake(f.db, f.id, ['mera bhai purani cycle roz chalata hai', 'cheeni wali chai doctor ne mana ki thi', 'barish mein chhat se paani tapakta raha'], 3);
  startRecordingEdit(f.db, f.id, () => {}, { all: true });
  const { id, package: pkg } = currentVersion(f.db, f.id);
  const store = (more) => f.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, takePlan: { ...pkg.takePlan, ...more } }), id);
  store({ by: BY_MODEL, short: { none: true } });
  assert.equal(firstEditOffer(f.db, f.id), null, 'short enough as it is');
  settingsFor(f.db, { production: { durationTargetSeconds: 10 } });
  assert.deepEqual(firstEditOffer(f.db, f.id), { takes: 3, short: true });
  store({ by: BY_MODEL });
  assert.deepEqual(firstEditOffer(f.db, f.id), { takes: 3, short: true }, 'made before there was a short version');
  store({ by: BY_MODEL, short: { out: [{ lineId: pkg.takePlan.lines[0].id }] } });
  assert.equal(firstEditOffer(f.db, f.id), null);
});

test('asked again and the free AI cannot be reached: the edit made with its first answer is not made again by rules', async () => {
  const f = setup();
  startRecordingEdit(f.db, f.id, () => {}, { all: true });
  const { id, package: pkg } = currentVersion(f.db, f.id);
  f.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, takePlan: { ...pkg.takePlan, by: BY_MODEL, marks: [{ lineId: pkg.takePlan.lines[1].id, ask: 'side' }] } }), id);
  const handlers = createHandlers({ db: f.db, secrets: { has: () => false }, getSettings: () => settingsFor(f.db, {}) });
  const make = (ai) => handlers['editor.first-edit']({ contentId: f.id, ai, asked: askedNow(f.db, settingsFor(f.db, {}), f.id) }, { log: () => {}, heartbeat: () => {}, job: { id: 'job_t' } });
  assert.equal((await make(true)).unchanged, true);
  assert.equal(currentVersion(f.db, f.id).id, id);
  await make(false);
  assert.notEqual(currentVersion(f.db, f.id).id, id, 'by rules when he asks for rules');
});

for (const state of ['approved', 'scheduled', 'uploading', 'published']) {
  test(`${state}: the draft opens without an offer, and making one is refused`, async () => {
    const f = setup();
    f.db.run('UPDATE content_items SET state = ? WHERE id = ?', state, f.id);
    const reply = await f.open();
    assert.equal(reply.status, 200, JSON.stringify(reply.body.error));
    assert.equal(reply.body.data.firstEdit, undefined);
    const refused = await f.make(false);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error.message, new RegExp(`This video is ${state}`));
    assert.equal(f.jobs().length, 0);
  });
}

test('a finished reel: the draft opens without an offer, and making one is refused', async () => {
  const f = setup();
  f.db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', '', '', 30, 'upload', ?, ?)",
    newId('rnd'), f.id, currentVersion(f.db, f.id).id, JSON.stringify({ imported: { by: 'owner' } }), nowIso());
  const reply = await f.open();
  assert.equal(reply.status, 200, JSON.stringify(reply.body.error));
  assert.equal(reply.body.data.firstEdit, undefined);
  assert.equal((await f.make(false)).status, 409);
  assert.equal(f.jobs().length, 0);
});

test('a fault that is no refusal is not hidden', async () => {
  const f = setup();
  f.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', '{ broken', currentVersion(f.db, f.id).id);
  assert.throws(() => firstEditOffer(f.db, f.id));
  assert.notEqual((await f.open()).status, 200);
});

test('a paired phone gets no offer and cannot start the job, by the route or by a retry', async () => {
  const reply = await setup().open({ viaPhone: true });
  assert.equal(reply.status, 200);
  assert.equal(reply.body.data.firstEdit, undefined);
  assert.equal(Boolean(phoneBlocked('POST', '/api/content/cnt_1/editor/first/make')), true);
  assert.equal(Boolean(phoneBlocked('POST', '/api/content/cnt_1/editor/first/heard')), false, 'counts of a listening may come from the phone');
  assert.ok(LAPTOP_ONLY_JOBS.has('editor.first-edit'));
});

test('while one is made, the same choice gives that job and the other choice is refused', async () => {
  for (const [first, says] of [[true, /with the AI is being made now/], [false, /with simple rules is being made now/]]) {
    for (const status of ['queued', 'running', 'paused']) {
      const f = setup();
      const { job } = (await f.make(first)).body.data;
      f.db.run('UPDATE jobs SET status = ? WHERE id = ?', status, job.id);
      assert.equal((await f.make(first)).body.data.job.id, job.id);
      const other = await f.make(!first);
      assert.equal(other.status, 409, `${first} ${status}`);
      assert.match(other.body.error.message, says);
      assert.equal(f.jobs().length, 1);
    }
  }
});

test('after it failed, the other choice makes a new job that carries it', async () => {
  const f = setup();
  const { job } = (await f.make(true)).body.data;
  f.db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", job.id);
  const next = (await f.make(false)).body.data.job;
  assert.notEqual(next.id, job.id);
  assert.equal(JSON.parse(f.db.get('SELECT payload_json FROM jobs WHERE id = ?', next.id).payload_json).ai, false);
});
