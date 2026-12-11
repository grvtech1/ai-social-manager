// P1D D3: the registry of shot makers (src/looks/shot-render.js) and the adapters of Your face, Text card and Real screen.
// Paper drawing and AI clip have no maker yet (D5, D6): they stay "cannot be made on this screen yet". 3D has one (D7: test/looks-3d-adapter.test.js).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { LOOK_KEYS } from '../src/looks/catalog.js';
import { SHOT_ADAPTERS } from '../src/looks/availability.js';
import { ADAPTERS, adapterFor, makesNow, shotStatus, startShot } from '../src/looks/shot-render.js';
import { claimNext, enqueue } from '../src/jobs/queue.js';
import { keepShotPicture, shotJob } from './looks-make-helpers.js';

const shot = (over = {}) => ({ contentId: 'cnt_a', versionId: 'ver_1', lineId: 's1', look: 'screen', textHash: 'h1', ...over });
const jobCount = (db) => db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'shot.render'").n;

test('the registry has one adapter for each look of the catalog, and no other', () => {
  assert.deepEqual(Object.keys(ADAPTERS).sort(), [...LOOK_KEYS].sort());
  for (const look of LOOK_KEYS) {
    const a = adapterFor(look);
    for (const fn of ['available', 'start', 'status', 'samples']) assert.equal(typeof a[fn], 'function', `${look}.${fn}`);
    assert.equal(a.look, look);
  }
});

test('adapterFor: an unknown look, or a name that only looks like one, has no adapter', () => {
  for (const bad of ['banana', '', null, undefined, 3, '__proto__', 'constructor', 'toString']) assert.equal(adapterFor(bad), null, String(bad));
});

test('the looks that can be made are exactly the ones availability.js says have a shot maker', () => {
  assert.deepEqual([...makesNow()].sort(), [...SHOT_ADAPTERS].sort());
  assert.deepEqual([...makesNow()].sort(), ['3d', 'face', 'screen', 'text']);
});

test('available reads the look from the availability answer; a look that was not checked is not available', () => {
  const availability = { face: { available: true, reason: 'Ready.', fix: '' }, text: { available: false, reason: 'No.', fix: 'Do it.' }, screen: { available: null, reason: 'Not checked.', fix: 'Reload.' } };
  assert.deepEqual(adapterFor('face').available({ availability }), { available: true, reason: 'Ready.', fix: '' });
  assert.deepEqual(adapterFor('text').available({ availability }), { available: false, reason: 'No.', fix: 'Do it.' });
  assert.equal(adapterFor('screen').available({ availability }).available, null);
  assert.equal(adapterFor('3d').available({ availability }).available, false, 'a look that the answer does not hold is not available');
  assert.equal(adapterFor('face').available({}).available, false);
});

test('Your face and Text card are instant: ready at once, no job, no waiting', () => {
  const db = freshDb();
  for (const look of ['face', 'text']) {
    const started = startShot({ db }, shot({ look }));
    assert.deepEqual(started, { runRef: null, state: 'ready', job: null });
    assert.deepEqual(shotStatus(db, shot({ look })), { state: 'ready', progress: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null });
  }
  assert.equal(jobCount(db), 0);
});

test('Real screen: start queues one shot.render job with the shot in its payload and a key made for it', () => {
  const db = freshDb();
  const started = startShot({ db }, shot(), { seconds: 6.5 });
  assert.equal(started.state, 'queued');
  assert.equal(started.runRef, started.job.id);
  const row = db.get('SELECT * FROM jobs WHERE id = ?', started.job.id);
  assert.equal(row.type, 'shot.render');
  assert.deepEqual(JSON.parse(row.payload_json), { contentId: 'cnt_a', versionId: 'ver_1', lineId: 's1', look: 'screen', textHash: 'h1', seconds: 6.5 });
  assert.match(row.idempotency_key, /^shot:ver_1:s1:screen:\d+$/);
  assert.equal(row.max_attempts, 1, 'a shot is not run again on its own');
});

test('Real screen: a second start for the same shot makes a second job (each remake has its own key)', () => {
  const db = freshDb();
  const a = startShot({ db }, shot());
  const b = startShot({ db }, shot());
  assert.notEqual(a.job.id, b.job.id);
  assert.notEqual(db.get('SELECT idempotency_key FROM jobs WHERE id = ?', a.job.id).idempotency_key, db.get('SELECT idempotency_key FROM jobs WHERE id = ?', b.job.id).idempotency_key);
});

test('Real screen status follows the job: none, queued with its place, making, ready with its picture, failed with message and fix', () => {
  const db = freshDb();
  assert.equal(shotStatus(db, shot()).state, 'none');
  const other = enqueue(db, { type: 'shot.render', payload: { contentId: 'cnt_a', versionId: 'ver_1', lineId: 's9', look: 'screen', textHash: 'x' }, runAfter: new Date(Date.now() - 5000).toISOString() });
  const { job } = startShot({ db }, shot());
  const queued = shotStatus(db, shot());
  assert.equal(queued.state, 'queued');
  assert.equal(queued.position, 2);
  assert.deepEqual(queued.ahead, [{ type: 'shot.render', contentId: 'cnt_a', lineId: 's9' }]);
  assert.equal(claimNext(db, 'w', 60_000).id, other.id);
  db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", other.id);
  assert.equal(claimNext(db, 'w', 60_000).id, job.id);
  assert.equal(shotStatus(db, shot()).state, 'making');
  keepShotPicture(shot());
  db.run("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE id = ?", JSON.stringify({ seconds: 6.5 }), job.id);
  const ready = shotStatus(db, shot());
  assert.deepEqual([ready.state, ready.seconds, ready.previewUrl], ['ready', 6.5, '/api/content/cnt_a/shots/s1/preview?look=screen']);
  db.run("UPDATE jobs SET status = 'failed', last_error = ? WHERE id = ?", 'The page took too long to load.', job.id);
  const failed = shotStatus(db, shot());
  assert.equal(failed.state, 'failed');
  assert.equal(failed.error.message, 'The page took too long to load.');
  assert.ok(failed.error.fix.length > 0);
});

test('Real screen status: a job made for other words is ignored (a rewrite reuses line ids)', () => {
  const db = freshDb();
  shotJob(db, { contentId: 'cnt_a', lineId: 's1', look: 'screen', textHash: 'old', status: 'succeeded' });
  assert.equal(shotStatus(db, shot({ textHash: 'new' })).state, 'none');
});

test('Paper drawing and AI clip cannot be made on this screen yet: start refuses with the reason and what to do, no job', () => {
  const db = freshDb();
  for (const look of ['riso', 'clip']) {
    assert.throws(() => startShot({ db }, shot({ look })), (err) => err.code === 'look_unavailable' && err.status === 409 && /cannot be made on this screen yet/.test(err.message) && err.hint.length > 0 && err.details.look === look, look);
    assert.equal(shotStatus(db, shot({ look })).state, 'none', look);
    assert.deepEqual(adapterFor(look).samples(db), [], look);
  }
  assert.equal(jobCount(db), 0);
});

test('startShot refuses a shot that is not a shot (nothing queued)', () => {
  const db = freshDb();
  for (const bad of [null, {}, shot({ textHash: '' }), shot({ lineId: '../x' }), shot({ look: 'banana' }), shot({ contentId: undefined })]) {
    assert.throws(() => startShot({ db }, bad), (err) => err.code === 'validation_failed');
  }
  assert.equal(jobCount(db), 0);
});

test('startShot and shotStatus leave the shot they were given alone, and answer with new frozen objects', () => {
  const db = freshDb();
  const given = Object.freeze(shot());
  const started = startShot({ db }, given);
  const status = shotStatus(db, given);
  assert.ok(Object.isFrozen(started) && Object.isFrozen(status) && Object.isFrozen(status.ahead));
  assert.deepEqual(given, shot());
});

test('samples: Real screen reads its finished jobs from the history; the instant looks have none', () => {
  const db = freshDb();
  shotJob(db, { contentId: 'cnt_a', lineId: 's1', look: 'screen', textHash: 'h', status: 'succeeded', minutes: 2, seconds: 6 });
  assert.equal(adapterFor('screen').samples(db).length, 1);
  assert.deepEqual(adapterFor('face').samples(db), []);
  assert.deepEqual(adapterFor('text').samples(db), []);
});
