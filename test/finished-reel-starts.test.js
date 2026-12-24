// The two starts of the Make screen's panel (an AI voice video, an animated video) and a finished reel: both routes refuse it before anything
// is made, also while the reel only waits for its copy job, and the video's detail says so, so that the panel can say it before it asks.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { startFullAi } from '../src/content/full-ai.js';
import { transition } from '../src/content/states.js';
import { enqueue } from '../src/jobs/queue.js';
import { enqueueAnimatedRender } from '../src/web/api-animated.js';
import { current, finishedReel, serve, video, withWords } from './finished-reel-fixture.js';

const noSecrets = { has: () => false, get: async () => null };
const full = (w, voiceEngine = 'kokoro') => startFullAi(w.db, w.settings(), noSecrets, w.id, { voiceEngine, aiClipsEngine: null });
const animated = (w) => enqueueAnimatedRender(w.db, w.settings(), w.id, { _rigConfig: { rigDir: 'unused' }, _outDir: 'unused' });
const jobs = (w) => w.db.get('SELECT COUNT(*) AS n FROM jobs').n;
const versions = (w) => w.db.get('SELECT COUNT(*) AS n FROM content_versions').n;
const FINISHED = /"Write a new script" makes a new version/;
const detailOf = async (server) => (await server.detail()).json.data;

test('a finished reel: neither start replaces it, and nothing is stored or queued', async (t) => {
  const w = finishedReel('import');
  transition(w.db, w.id, 'review_required', { reason: 'filed' });
  const before = [versions(w), jobs(w)];
  await assert.rejects(() => full(w), { code: 'conflict', message: FINISHED });
  await assert.rejects(() => animated(w), { code: 'conflict', message: FINISHED });
  assert.deepEqual([versions(w), jobs(w), current(w).id], [...before, w.v1.id]);
  assert.equal((await detailOf(await serve(t, w))).keepsFinishedReel, true);
});

test('its caption was edited and the copy job still waits, or stopped: the same, although finishedVideo is false then', async (t) => {
  const w = finishedReel('import');
  const server = await serve(t, w);
  await server.put(withWords(w.v1.package, 'New'));
  for (const status of ['queued', 'failed']) {
    w.db.run('UPDATE jobs SET status = ?', status);
    const { finishedVideo, keepsFinishedReel } = await detailOf(server);
    assert.deepEqual([finishedVideo, keepsFinishedReel], [false, true], status);
    await assert.rejects(() => full(w), { code: 'conflict', message: FINISHED });
    await assert.rejects(() => animated(w), { code: 'conflict', message: FINISHED });
  }
});

test("the app's own video: the detail says no, and an AI voice video starts as before", async (t) => {
  const w = video('template');
  assert.equal((await detailOf(await serve(t, w))).keepsFinishedReel, false);
  await full(w);
  assert.equal(versions(w), 2);
});

test('an AI voice video is not started while a job of this video waits or runs; the same start again still answers with its own version', async (t) => {
  for (const status of ['queued', 'running']) {
    const w = video('template');
    const { id } = enqueue(w.db, { type: 'content.qc', payload: { contentId: w.id }, idempotencyKey: `qc:${status}` });
    w.db.run('UPDATE jobs SET status = ? WHERE id = ?', status, id);
    await assert.rejects(() => full(w), { code: 'conflict', message: /working on this video/ });
    assert.equal(versions(w), 1);
    assert.equal((await detailOf(await serve(t, w))).working, true);
    w.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", id);
    const first = await full(w);
    assert.equal((await full(w)).versionId, first.versionId);
    assert.equal(versions(w), 2);
  }
});

test('a voice run that is still going holds a start with another voice, before a new version is made', async (t) => {
  const w = video('template');
  w.db.run("INSERT INTO voice_runs (id, content_id, version_id, status, created_at, updated_at) VALUES ('vrn_1', ?, ?, 'running', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')", w.id, w.v1.id);
  await assert.rejects(() => full(w), { code: 'conflict', message: /working on this video/ });
  assert.equal(versions(w), 1);
  assert.equal((await detailOf(await serve(t, w))).working, true);
});

test('a cancelled video is not started', async () => {
  const w = video('template');
  w.db.run("UPDATE content_items SET state = 'cancelled' WHERE id = ?", w.id);
  await assert.rejects(() => full(w), { code: 'conflict', message: /cancelled/ });
  assert.equal(versions(w), 1);
});

test('a finished video that was animated here is not sent to Stage: its own words, and the way to a new script', async () => {
  const w = finishedReel('reels.render', { change: (pkg) => ({ ...pkg, presenter: { ...pkg.presenter, mode: 'animated' } }) });
  transition(w.db, w.id, 'review_required', { reason: 'filed' });
  const own = (err) => {
    assert.equal(err.message, 'This animated video is finished, so it stays as it is. "Write a new script" makes a new version.');
    return err.status === 409;
  };
  await assert.rejects(() => animated(w), own);
  await assert.rejects(() => full(w), own);
  w.db.run("UPDATE renders SET timings_json = json_set(timings_json, '$.sceneMap', json('{}'))"); // a 3D reel's own mark, whatever its script was written for
  await assert.rejects(() => full(w), { message: /^Made in Stage/ });
});
