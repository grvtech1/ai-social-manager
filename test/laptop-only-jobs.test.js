// Jobs only the laptop starts: a paired phone may not start a storyboard (it opens web pages in a
// browser) or a takes transcription (it sends his recordings' sound to Kaggle) — neither by its route
// nor by retrying an old job of that kind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { registerCore } from '../src/web/api-core.js';
import { enqueue } from '../src/jobs/queue.js';
import { LAPTOP_ONLY_JOBS, phoneBlocked } from '../src/web/phone.js';

const quiet = { info() {}, warn() {}, error() {}, child() { return quiet; } };

function routesFor(db) {
  const routes = {};
  const router = new Proxy({}, { get: (_, method) => (p, handler) => { routes[`${String(method)} ${p}`] = handler; } });
  registerCore(router, { db, secrets: null, getSettings: () => settingsFor(db), worker: { status: () => ({}) }, log: quiet });
  return routes;
}

test('the routes: making a storyboard or transcribing takes is blocked on the phone; looking and approving are not', () => {
  assert.ok(phoneBlocked('POST', '/api/content/cnt_1/storyboard'));
  assert.ok(phoneBlocked('POST', '/api/content/cnt_1/takes/transcribe'));
  assert.ok(!phoneBlocked('GET', '/api/content/cnt_1/storyboard'));
  assert.ok(!phoneBlocked('POST', '/api/content/cnt_1/storyboard/approve'));
  assert.deepEqual([...LAPTOP_ONLY_JOBS].sort(), ['aiclips.dispatch', 'content.edit_chat', 'content.edit_propose', 'content.storyboard', 'editor.first-edit', 'engine.reels' /* R3-PORT */, 'fullai.next',
    // reels.render added 29 Oct 2026: accesses local project + voice files, runs HyperFrames locally.
    'reels.render',
    // 4 Dec: every riso job runs on the laptop (Kaggle token, renders, local files)
    'riso.from_content', 'riso.gate', 'riso.pick', 'riso.render', 'riso.stills', 'riso.timeline', 'riso.voice.collect', 'riso.voice.dispatch', 'riso.voice.poll',
    'screen.analyze', 'shot.render', 'takes.from_recording', 'takes.transcribe', 'voice.dispatch', 'voice.poll', 'voice.transliterate']);
  // Poori AI video sends his voice clip to Kaggle and chains laptop work; looking at it and stopping a voice run are fine.
  assert.ok(phoneBlocked('POST', '/api/content/cnt_1/full-ai'));
  assert.ok(!phoneBlocked('GET', '/api/content/cnt_1/full-ai'));
  assert.ok(!phoneBlocked('POST', '/api/voice-runs/vr_1/cancel'));
  // Screen tutorial mode: a scan, a "Not private" choice and the laptop recorder happen at the laptop; looking does not.
  assert.ok(phoneBlocked('POST', '/api/assets/ast_1/screen/scan'));
  assert.ok(phoneBlocked('POST', '/api/assets/ast_1/screen/items/p1'));
  assert.ok(phoneBlocked('POST', '/api/screen-record/start'));
  assert.ok(!phoneBlocked('GET', '/api/assets/ast_1/screen'));
  // Asking for AI clips sends the shots to Kaggle; looking at them and stopping a run are fine.
  assert.ok(phoneBlocked('POST', '/api/content/cnt_1/ai-clips'));
  assert.ok(!phoneBlocked('GET', '/api/content/cnt_1/ai-clips'));
  assert.ok(!phoneBlocked('POST', '/api/ai-clips/acr_1/cancel'));
  assert.ok(phoneBlocked('POST', '/api/content/cnt_1/chat'), 'a chat change may capture a page');
  // Checking the Kaggle accounts sends every saved token to Kaggle; looking at the meter is fine.
  assert.ok(phoneBlocked('POST', '/api/cloud/accounts/check'));
  assert.ok(phoneBlocked('POST', '/api/cloud/check'));
  assert.ok(!phoneBlocked('GET', '/api/cloud/accounts'));
});

test('retry: a phone cannot start a failed storyboard again; the laptop can; other jobs retry from the phone as before', () => {
  const db = freshDb();
  const routes = routesFor(db);
  const retry = routes['post /api/jobs/:id/retry'];
  const failed = (type) => {
    const job = enqueue(db, { type, payload: { contentId: 'cnt_1' } });
    db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", job.id);
    return job.id;
  };
  let body = null;
  const res = { writeHead: () => {}, end: (b) => { body = JSON.parse(b); } };
  const story = failed('content.storyboard');
  assert.throws(() => retry({ viaPhone: true }, res, { id: story }), (err) => err.code === 'laptop_only' && err.status === 403);
  retry({ viaPhone: false }, res, { id: story });
  assert.equal(body.data.status, 'queued');
  const qc = failed('content.qc');
  retry({ viaPhone: true }, res, { id: qc });
  assert.equal(body.data.status, 'queued', 'a QC run may be retried from the phone');
  db.close();
});

test('a shot job (one page capture) is the laptop\'s: a phone cannot retry it, and nobody retries it from the job list, so the caps of a remake always apply', () => {
  assert.ok(LAPTOP_ONLY_JOBS.has('shot.render'));
  const db = freshDb();
  const retry = routesFor(db)['post /api/jobs/:id/retry'];
  const job = enqueue(db, { type: 'shot.render', payload: { contentId: 'cnt_1', versionId: 'ver_1', lineId: 's1', look: 'screen', textHash: 'h' } });
  db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", job.id);
  let body = null;
  const res = { writeHead: () => {}, end: (b) => { body = JSON.parse(b); } };
  assert.throws(() => retry({ viaPhone: true }, res, { id: job.id }), (err) => err.code === 'laptop_only' && err.status === 403);
  assert.throws(() => retry({ viaPhone: false }, res, { id: job.id }), (err) => err.status === 409 && /Make it again/.test(err.message) && !/[A-Za-z]:\\/.test(err.message));
  assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'failed', 'a refused retry changes nothing');
  assert.equal(body, null);
  db.close();
});
