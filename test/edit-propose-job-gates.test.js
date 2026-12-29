// R5 P3b: the switch (settings.aiEdit.proposals, off by default), the phone rules and the job registration.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-gates.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, freshDb, settingsFor } from './helpers.js';
import { validateSettings } from '../src/core/settings.js';
import { LAPTOP_ONLY_JOBS, phoneBlocked } from '../src/web/phone.js';
import { registerCore } from '../src/web/api-core.js';
import { enqueue } from '../src/jobs/queue.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { JOB_TYPE, aboutNow } from '../src/content/edit-propose/job.js';
import { jobFixture, noGeminiKey } from './edit-propose-job-helpers.js';

test('the flag is off by default, in the defaults file and in the schema', () => {
  const db = freshDb();
  assert.equal(defaultSettings().aiEdit.proposals, false);
  assert.equal(settingsFor(db).aiEdit.proposals, false);
  const old = defaultSettings();
  delete old.aiEdit.proposals; // settings saved before this phase have no such key
  assert.equal(validateSettings(old).aiEdit.proposals, false, 'zod fills it in as off');
});

test('the flag can be switched on and only takes true or false', () => {
  const db = freshDb();
  assert.equal(settingsFor(db, { aiEdit: { proposals: true } }).aiEdit.proposals, true);
  assert.throws(() => settingsFor(db, { aiEdit: { proposals: 'yes' } }), /invalid/i);
});

test('the phone can neither ask for suggestions nor use or skip them; looking at them is fine', () => {
  assert.ok(phoneBlocked('POST', '/api/content/cnt_1/editor/propose'));
  assert.ok(phoneBlocked('POST', '/api/content/cnt_1/editor/proposal/accept'));
  assert.ok(phoneBlocked('POST', '/api/content/cnt_1/editor/proposal/skip'));
  assert.ok(!phoneBlocked('GET', '/api/content/cnt_1/editor/proposal'));
  assert.ok(!phoneBlocked('GET', '/api/content/cnt_1/editor'), 'the editor read is as before');
});

test('the job type is laptop-only: a phone cannot start a failed one again, and the laptop is told to ask again (a retry skipped the limits)', () => {
  assert.ok(LAPTOP_ONLY_JOBS.has(JOB_TYPE));
  const db = freshDb();
  const routes = {};
  const router = new Proxy({}, { get: (_, method) => (p, handler) => { routes[`${String(method)} ${p}`] = handler; } });
  const quiet = { info() {}, warn() {}, error() {}, child() { return quiet; } };
  registerCore(router, { db, secrets: null, getSettings: () => settingsFor(db), worker: { status: () => ({}) }, log: quiet });
  const job = enqueue(db, { type: JOB_TYPE, payload: { contentId: 'cnt_1' } });
  db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", job.id);
  const res = { writeHead: () => {}, end: () => {} };
  assert.throws(() => routes['post /api/jobs/:id/retry']({ viaPhone: true }, res, { id: job.id }), (err) => err.code === 'laptop_only' && err.status === 403);
  assert.throws(() => routes['post /api/jobs/:id/retry']({ viaPhone: false }, res, { id: job.id }), (err) => err.status === 409 && err.message === 'Press Ask for suggestions again');
  assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'failed');
});

test('the job handler is registered; with the flag off it stops before any AI or database write, with no key it says so plainly', async () => {
  const f = jobFixture({ proposals: false });
  const before = f.db.get('SELECT COUNT(*) AS n FROM audit_log').n;
  const handler = createHandlers({ db: f.db, secrets: f.secrets, getSettings: () => settingsFor(f.db) })[JOB_TYPE];
  assert.equal(typeof handler, 'function');
  await assert.rejects(handler({ contentId: f.contentId, request: 'cut the slips in point 2' }, { log() {}, job: { id: 'job_x' } }), (e) => e.status === 404 && /not switched on/.test(e.message));
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM audit_log').n, before);
  settingsFor(f.db, { aiEdit: { proposals: true } });
  const noKey = createHandlers({ db: f.db, secrets: noGeminiKey, getSettings: () => settingsFor(f.db) })[JOB_TYPE];
  await assert.rejects(noKey({ contentId: f.contentId, request: 'cut the slips in point 2', about: aboutNow(f.db, settingsFor(f.db), f.contentId) }, { log() {}, job: { id: 'job_x' } }), (e) => /Gemini key/.test(e.message) && Boolean(e.hint));
});
