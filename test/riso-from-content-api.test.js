// POST /api/riso/from-content and GET /api/riso/steps/:id/sheet.jpg (src/web/api-riso-content.js).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { freshDb } from './helpers.js';
import { hinglishVideo, post, setState } from './riso-from-content.helpers.js';

const { updateSettings, getSettings } = await import('../src/core/settings.js');
const { createRouter, fail } = await import('../src/web/http.js');
const { registerRiso } = await import('../src/web/api-riso.js');
const { enqueue } = await import('../src/jobs/queue.js');
const { getEpisodeById, getStepById, updateStep, insertEpisode, insertStep } = await import('../src/riso/steps-store.js');
const { writeDraft, publishDraft } = await import('../src/riso/from-content/folder.js');
const { phoneBlocked } = await import('../src/web/phone.js');
const { paths } = await import('../src/config.js');

const ACTIVE = path.join(paths.data, 'riso-engine', 'active.json');
function setPack(on) {
  fs.mkdirSync(path.dirname(ACTIVE), { recursive: true });
  if (on) fs.writeFileSync(ACTIVE, JSON.stringify({ sha12: 'abcdef012345' }));
  else fs.rmSync(ACTIVE, { force: true });
}

class MockRes extends Writable {
  constructor() { super(); this.status = null; this.headers = {}; this.chunks = []; }
  writeHead(status, headers = {}) { this.status = status; this.headers = headers; this.headersSent = true; }
  setHeader(k, v) { this.headers[k] = v; }
  _write(chunk, _enc, cb) { this.chunks.push(Buffer.from(chunk)); cb(); }
  get body() { return Buffer.concat(this.chunks); }
  get json() { return JSON.parse(this.body.toString('utf8')); }
}

function world({ enabled = true, pack = true, root } = {}) {
  const db = freshDb('riso-from-content');
  updateSettings(db, { risoReels: { enabled } }, 'test');
  setPack(pack);
  const reelsRoot = root ?? fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR, 'reels-'));
  const router = createRouter();
  registerRiso(router, { db, getSettings: () => getSettings(db) }, { _reelsRoot: reelsRoot });
  const call = async (method, url, body, extra = {}) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, headers: {}, ...extra });
    const res = new MockRes();
    const { pathname } = new URL(url, 'http://127.0.0.1');
    const m = router.match(method, pathname);
    if (!m) return { status: 404, json: null };
    const finished = new Promise((resolve) => { res.once('finish', resolve); });
    try { await m.handler(req, res, m.params, new URL(url, 'http://127.0.0.1')); } catch (err) { fail(res, err); }
    await finished;
    return res;
  };
  const press = (contentId, extra) => call('POST', '/api/riso/from-content', { contentId }, extra);
  const jobs = () => db.all("SELECT * FROM jobs WHERE type = 'riso.from_content'");
  return { db, call, press, jobs, reelsRoot };
}

test('Riso reel: queues one job and gives the episode to open', async () => {
  const w = world();
  const { id, versionId } = hinglishVideo(w.db, { title: 'Meri video' });
  const res = await w.press(id);
  assert.equal(res.status, 200);
  const { episodeId, stepId, jobId, reused } = res.json.data;
  assert.equal(reused, false);
  const ep = getEpisodeById(w.db, episodeId);
  assert.equal(ep.title, 'Meri video');
  assert.equal(ep.content_id, null, 'only filing links the episode to a video');
  const step = getStepById(w.db, stepId);
  assert.equal(step.kind, 'stills');
  assert.equal(step.status, 'queued');
  assert.equal(step.job_id, jobId);
  assert.deepEqual(JSON.parse(step.result_json), { estimated: true, contentId: id, versionId });
  assert.deepEqual(w.jobs().map((j) => JSON.parse(j.payload_json)), [{ stepId }], 'no contentId in the payload: the video page would show itself as busy');
  assert.equal(w.jobs()[0].max_attempts, 1);
});

test('Riso reel: the episode page opens at once, before its folder is written, with the step on it', async () => {
  const w = world();
  const { id } = hinglishVideo(w.db);
  const { episodeId, stepId } = (await w.press(id)).json.data;
  const res = await w.call('GET', `/api/riso/episodes/${episodeId}`);
  assert.equal(res.status, 200);
  assert.ok(!res.json.data.readiness);
  assert.deepEqual(res.json.data.steps.map((s) => s.id), [stepId]);
});

test('Riso reel: a second press on the same script reuses the episode and its running job', async () => {
  const w = world();
  const { id } = hinglishVideo(w.db);
  const first = (await w.press(id)).json.data;
  const second = (await w.press(id)).json.data;
  assert.deepEqual({ ...second, reused: null }, { ...first, reused: null });
  assert.equal(second.reused, true);
  assert.equal(w.jobs().length, 1);
  updateStep(w.db, first.stepId, { status: 'done' });
  w.db.run("UPDATE jobs SET status = 'succeeded'");
  assert.equal((await w.press(id)).json.data.stepId, first.stepId, 'the stills are made: look at them');
  assert.equal(w.jobs().length, 1);
});

for (const [why, spoil] of [
  ['failed', (w, d) => updateStep(w.db, d.stepId, { status: 'failed', error: 'x' })],
  ['was left running by a job that is gone', (w, d) => { updateStep(w.db, d.stepId, { status: 'running' }); w.db.run("UPDATE jobs SET status = 'failed'"); }],
]) {
  test(`Riso reel: a press after it ${why} starts again in the same episode`, async () => {
    const w = world();
    const { id } = hinglishVideo(w.db);
    const first = (await w.press(id)).json.data;
    spoil(w, first);
    w.db.run("UPDATE jobs SET status = 'failed'");
    const again = (await w.press(id)).json.data;
    assert.equal(again.episodeId, first.episodeId);
    assert.notEqual(again.stepId, first.stepId);
    assert.equal(getStepById(w.db, first.stepId).status, 'failed');
    assert.equal(w.jobs().length, 2);
  });
}

test('Riso reel: a new script version is a new episode; episodes count up', async () => {
  const w = world();
  const { id } = hinglishVideo(w.db);
  const one = getEpisodeById(w.db, (await w.press(id)).json.data.episodeId);
  hinglishVideo(w.db, { id, versionNo: 2 });
  const two = getEpisodeById(w.db, (await w.press(id)).json.data.episodeId);
  assert.notEqual(two.id, one.id);
  assert.deepEqual([one.number, two.number], [1, 2]);
});

for (const [why, spoil, code = null] of [
  ['an English video', (w, id) => w.db.run("UPDATE content_items SET language = 'en' WHERE id = ?", id)],
  ['an approved video', (w, id) => w.db.run("UPDATE content_items SET approved_version_id = current_version_id WHERE id = ?", id)],
  ['a scheduled video', (w, id) => setState(w.db, id, 'scheduled')],
  ['an approved state', (w, id) => setState(w.db, id, 'approved')],
  ['a live video', (w, id) => { setState(w.db, id, 'failed'); post(w.db, id, 'published'); }],
  ['a video that is uploading', (w, id) => { setState(w.db, id, 'failed'); post(w.db, id, 'uploading'); }],
  ['a busy video', (w, id) => enqueue(w.db, { type: 'content.render', payload: { contentId: id } })],
  ['no script', (w, id) => w.db.run('UPDATE content_items SET current_version_id = NULL WHERE id = ?', id)],
  ['Series is off', (w) => updateSettings(w.db, { risoReels: { enabled: false } }, 'test'), 'riso_disabled'],
  ['no engine pack is active', () => setPack(false), 'riso_no_engine'],
]) {
  test(`Riso reel: refused (409) in plain words: ${why}`, async () => {
    const w = world();
    const { id } = hinglishVideo(w.db);
    spoil(w, id);
    const res = await w.press(id);
    assert.equal(res.status, 409);
    if (code) assert.equal(res.json.error.code, code);
    assert.match(res.json.error.message, /^[A-Z].*\.$/);
    assert.equal(w.jobs().length, 0);
    assert.equal(w.db.get('SELECT COUNT(*) AS n FROM riso_episodes').n, 0);
  });
}

test('Riso reel: every allowed state starts', async () => {
  for (const state of ['scripted', 'rendered', 'review_required', 'failed']) {
    const w = world();
    const { id } = hinglishVideo(w.db);
    setState(w.db, id, state);
    assert.equal((await w.press(id)).status, 200, state);
  }
});

test('Riso reel: laptop only; an unknown video is 404; a bad body is 422', async () => {
  const w = world();
  const { id } = hinglishVideo(w.db);
  assert.equal((await w.press(id, { viaPhone: true })).status, 403);
  assert.equal((await w.press('cnt_nope')).status, 404);
  assert.equal((await w.call('POST', '/api/riso/from-content', { contentId: 7 })).status, 422);
  assert.equal((await w.call('POST', '/api/riso/from-content', {})).status, 422);
});

test('the phone wall refuses the press before it reaches the route; looking at the sheet is fine', () => {
  assert.equal(phoneBlocked('POST', '/api/riso/from-content'), true);
  assert.equal(phoneBlocked('GET', '/api/riso/steps/rs_1/sheet.jpg'), false);
});

test('the stills sheet: served for a finished stills step only, from inside the reels folder only', async () => {
  const w = world();
  const ep = insertEpisode(w.db, { reelRel: 'riso-x-v1', series: 's', number: 1, title: 't', manifestSha: 'x' });
  const step = insertStep(w.db, { episodeId: ep.id, kind: 'stills', status: 'running', inputKey: 'k' });
  const dir = path.join(w.reelsRoot, 'riso-x-v1', 'app', 'stills', step.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sheet.jpg'), 'JPEGDATA');
  const url = `/api/riso/steps/${step.id}/sheet.jpg`;
  assert.equal((await w.call('GET', url)).status, 404, 'not finished');
  updateStep(w.db, step.id, { status: 'done' });
  const res = await w.call('GET', url);
  assert.equal(res.status, 200);
  assert.equal(res.headers['Content-Type'], 'image/jpeg');
  assert.equal(res.body.toString(), 'JPEGDATA');
  assert.equal((await w.call('GET', '/api/riso/steps/rs_nope/sheet.jpg')).status, 404);
  const other = insertStep(w.db, { episodeId: ep.id, kind: 'timeline', status: 'done', inputKey: 'k2' });
  assert.equal((await w.call('GET', `/api/riso/steps/${other.id}/sheet.jpg`)).status, 404);
  const bad = insertEpisode(w.db, { reelRel: '../outside', series: 's', number: 2, title: 't', manifestSha: 'x' });
  const badStep = insertStep(w.db, { episodeId: bad.id, kind: 'stills', status: 'done', inputKey: 'k3' });
  const out = path.join(w.reelsRoot, '..', 'outside', 'app', 'stills', badStep.id);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'sheet.jpg'), 'SECRET');
  assert.equal((await w.call('GET', `/api/riso/steps/${badStep.id}/sheet.jpg`)).status, 404);
});

// ---- review fixes (8 Dec): other stills steps, dead steps, the reels folder, guessed timing, long titles ----

const LATER = '2999-01-01T00:00:00.000Z';
/** A stills step of the normal route (never has a job id), newer than any step the button made. */
function normalStills(w, episodeId, status = 'running') {
  const step = insertStep(w.db, { episodeId, kind: 'stills', status, inputKey: 'stills:rs_tl:abcdef012345' });
  w.db.run('UPDATE riso_steps SET created_at = ? WHERE id = ?', LATER, step.id);
  return step;
}
const stepsOf = async (w, episodeId) => (await w.call('GET', `/api/riso/episodes/${episodeId}`)).json.data.steps;

test('Riso reel: a stills step of the normal route is not its own: a press shows it and changes nothing', async () => {
  for (const [why, own] of [['after its own step failed', 'failed'], ['while its own step is still waiting for its job', 'queued']]) {
    const w = world();
    const { id } = hinglishVideo(w.db);
    const first = (await w.press(id)).json.data;
    if (own === 'failed') updateStep(w.db, first.stepId, { status: 'failed', error: 'x' });
    const other = normalStills(w, first.episodeId);
    const again = await w.press(id);
    assert.equal(again.status, 200, `${why}: no database error`);
    assert.deepEqual(again.json.data, { episodeId: first.episodeId, stepId: other.id, jobId: null, reused: true }, why);
    assert.equal(getStepById(w.db, other.id).status, 'running', `${why}: not marked failed`);
    assert.equal(getStepById(w.db, first.stepId).status, own, why);
    assert.equal(w.jobs().length, 1, `${why}: no second job`);
  }
});

test('Riso reel: a step that was failed, superseded or cancelled never blocks the same script again', async () => {
  for (const status of ['failed', 'superseded', 'cancelled']) {
    const w = world();
    const { id } = hinglishVideo(w.db);
    const first = (await w.press(id)).json.data;
    updateStep(w.db, first.stepId, { status });
    w.db.run("UPDATE jobs SET status = 'failed'");
    const again = await w.press(id);
    assert.equal(again.status, 200, status);
    assert.equal(again.json.data.reused, false, status);
    assert.equal(getStepById(w.db, again.json.data.stepId).input_key, getStepById(w.db, first.stepId).input_key, 'the very same key');
  }
});

test('Riso reel: the episode page closes a step of the button whose job is gone, and only that', async () => {
  for (const status of ['queued', 'running']) {
    const w = world();
    const { id } = hinglishVideo(w.db);
    const { episodeId, stepId } = (await w.press(id)).json.data;
    updateStep(w.db, stepId, { status });
    assert.equal((await stepsOf(w, episodeId))[0].status, status, 'its job is still there: left alone');
    w.db.run("UPDATE jobs SET status = 'failed'");
    const [step] = await stepsOf(w, episodeId);
    assert.equal(step.status, 'failed', status);
    assert.equal(step.error, 'It stopped before it was finished.');
    assert.equal(getStepById(w.db, stepId).status, 'failed', 'written down, not only shown');
    assert.equal(JSON.parse(step.result_json).contentId, id, 'the page still links back to the video');
  }
  const w = world();
  const { id } = hinglishVideo(w.db);
  const { episodeId } = (await w.press(id)).json.data;
  const other = normalStills(w, episodeId, 'queued');
  w.db.run("UPDATE jobs SET status = 'failed'");
  assert.equal((await stepsOf(w, episodeId)).find((s) => s.id === other.id).status, 'queued', 'a step of the normal route has no job id: not ours to close');
});

for (const [why, root] of [['not set', ''], ['not a full path', 'reels'], ['not there', path.join(process.env.ASM_TEST_RUN_DIR, 'no-such-reels-folder')]]) {
  test(`Riso reel: refused (409) in plain words when the reels folder is ${why}`, async () => {
    const w = world({ root });
    const { id } = hinglishVideo(w.db);
    const res = await w.press(id);
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'riso_no_reels_root');
    assert.match(res.json.error.message, /^[A-Z][^\\/:]*\.$/);
    assert.equal(w.jobs().length, 0);
    assert.equal(w.db.get('SELECT COUNT(*) AS n FROM riso_episodes').n, 0);
  });
}

test('Riso reel: a long video title is cut to what the folder file accepts (200 letters)', async () => {
  const w = world();
  const { id } = hinglishVideo(w.db, { title: 'T'.repeat(250) });
  const res = await w.press(id);
  assert.equal(res.status, 200);
  assert.equal(getEpisodeById(w.db, res.json.data.episodeId).title, 'T'.repeat(200));
});

test('Riso reel: pictures with guessed timing cannot be accepted, whatever their step says', async () => {
  const w = world();
  const { id } = hinglishVideo(w.db);
  const { stepId } = (await w.press(id)).json.data;
  updateStep(w.db, stepId, { status: 'done' });
  const res = await w.call('POST', `/api/riso/steps/${stepId}/accept`);
  assert.equal(res.status, 409);
  assert.equal(res.json.error.message, 'These pictures use a guessed timing. Make the voice first.');
  assert.equal(getStepById(w.db, stepId).status, 'done');
  const real = insertStep(w.db, { episodeId: getStepById(w.db, stepId).episode_id, kind: 'stills', status: 'done', inputKey: 'stills:rs_tl:abcdef012345' });
  assert.equal((await w.call('POST', `/api/riso/steps/${real.id}/accept`)).status, 200, 'real stills are accepted as before');
});

test('Riso reel: no Kaggle voice run for a reel made from a script, found by its stills step or by its folder; other episodes go on as before', async () => {
  const w = world();
  const { id } = hinglishVideo(w.db);
  const { episodeId } = (await w.press(id)).json.data;
  const refused = await w.call('POST', `/api/riso/episodes/${episodeId}/voice`, {});
  assert.equal(refused.status, 409);
  assert.equal(refused.json.error.message, 'The voice for reels made from a script comes in the next update.');
  // an episode whose folder says it was made from a script, with no stills step at all
  const meta = { slug: 'riso-c9-v1', series: 's', number: 5, title: 't', contentId: 'c9', versionId: 'v9' };
  publishDraft(w.reelsRoot, writeDraft(w.reelsRoot, meta, { lines: [{ n: 1, text: 'Ek.', sentences: ['Ek.'] }], units: [{ id: 'u2000', lines: [1], text: 'एक।' }] }), meta.slug);
  const byFolder = insertEpisode(w.db, { reelRel: meta.slug, series: 's', number: 5, title: 't', manifestSha: 'x' });
  assert.equal((await w.call('POST', `/api/riso/episodes/${byFolder.id}/voice`, {})).status, 409);
  const plain = insertEpisode(w.db, { reelRel: 'riso-plain', series: 's', number: 6, title: 't', manifestSha: 'x' });
  const res = await w.call('POST', `/api/riso/episodes/${plain.id}/voice`, {});
  assert.notEqual(res.status, 409, 'an episode of a folder made by hand is not refused here');
});
