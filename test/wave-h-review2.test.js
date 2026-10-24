// Wave H — fixes from the second review (24 Oct 2026): the IndicF5 kernel reads the reference transcript from
// run_meta.json (Kaggle never sets env vars), the full-AI panel gets the voice run and can stop it, and the generic
// jobs API cannot cancel voice jobs behind the run's back (that would leave its Kaggle files without a cleanup).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter, fail } from '../src/web/http.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { getVoiceRun } from '../src/cloud/voice-runs.js';
import { enqueue, cancelJob } from '../src/jobs/queue.js';
import { newId, nowIso } from '../src/core/util.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const noSecrets = { has: () => false, get: async () => null };

function videoWith(db, settings) {
  const item = createContentItem(db, { title: 'Review 2 video', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  return { contentId: item.id, versionId: v.id };
}

function insertRun(db, { contentId, versionId }, status) {
  const id = newId('vr');
  db.run(
    'INSERT INTO voice_runs (id, content_id, version_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    id, contentId, versionId, status, nowIso(), nowIso(),
  );
  return id;
}

async function routerFor(db, settings) {
  const { registerFullAi } = await import('../src/web/api-full-ai.js');
  const router = createRouter();
  registerFullAi(router, { db, secrets: noSecrets, getSettings: () => settings, log: { info() {}, warn() {} } });
  return router;
}

function call(router, method, url) {
  return new Promise((resolve) => {
    const res = { _status: 200, _body: null };
    res.writeHead = (s) => { res._status = s; };
    res.setHeader = () => {};
    res.end = (b) => { res._body = b; resolve(res); };
    const match = router.match(method, url);
    if (!match) {
      res._status = 404;
      res.end(JSON.stringify({ ok: false, error: { code: 'not_found' } }));
      return;
    }
    const req = { method, headers: { 'content-type': 'application/json' }, on() {} };
    const onErr = (e) => fail(res, e);
    try {
      const r = match.handler(req, res, match.params, new URL(url, 'http://localhost'));
      if (r && typeof r.then === 'function') r.then(() => {}, onErr);
    } catch (e) {
      onErr(e);
    }
  });
}

const json = (res) => JSON.parse(res._body);

test('indicf5-kernel.py reads the reference transcript from run_meta.json, not from an env var Kaggle never sets', () => {
  const src = read('src/cloud/indicf5-kernel.py');
  assert.match(src, /run_meta(\[['"]refText['"]\]|\.get\(['"]refText['"])/);
  assert.doesNotMatch(src, /os\.environ\.get\(['"]REF_TEXT['"]/);
  const metaAt = src.indexOf("find('run_meta.json')");
  const refAt = src.indexOf('preprocess_ref_audio_text(ref');
  assert.ok(metaAt > -1 && refAt > metaAt, 'run_meta.json is read before the reference clip is prepared');
  assert.doesNotMatch(src, /rep\[['"]ref_text['"]\]\s*=\s*ref_text/, 'the transcript is not copied into report.json');
});

test('GET /api/content/:id/full-ai: voiceRun is null without a run and describes the latest run when there is one', async () => {
  const db = freshDb('wave-h-r2-get');
  try {
    const settings = settingsFor(db, {});
    const ids = videoWith(db, settings);
    const router = await routerFor(db, settings);

    const before = await call(router, 'GET', `/api/content/${ids.contentId}/full-ai`);
    assert.equal(before._status, 200);
    assert.equal(json(before).data.voiceRun, null);

    const runId = insertRun(db, ids, 'running');
    const after = json(await call(router, 'GET', `/api/content/${ids.contentId}/full-ai`)).data.voiceRun;
    assert.equal(after.id, runId);
    assert.equal(after.status, 'running');
    assert.equal(after.cancellable, true);
    assert.deepEqual(after.cleanupPending, []);
  } finally {
    db.close();
  }
});

test('POST /api/voice-runs/:id/cancel stops a running run and queues its Kaggle cleanup; finished or unknown runs refuse', async () => {
  const db = freshDb('wave-h-r2-cancel');
  try {
    const settings = settingsFor(db, {});
    const ids = videoWith(db, settings);
    const router = await routerFor(db, settings);

    const runId = insertRun(db, ids, 'running');
    const res = await call(router, 'POST', `/api/voice-runs/${runId}/cancel`);
    assert.equal(res._status, 200);
    assert.equal(json(res).data.status, 'cancelled');
    assert.equal(getVoiceRun(db, runId).status, 'cancelled');
    assert.ok(db.get("SELECT id FROM jobs WHERE type = 'voice.poll' AND payload_json LIKE ?", `%${runId}%`), 'cleanup poll queued');

    const doneId = insertRun(db, ids, 'done');
    assert.equal((await call(router, 'POST', `/api/voice-runs/${doneId}/cancel`))._status, 409);
    assert.equal((await call(router, 'POST', '/api/voice-runs/vr_missing/cancel'))._status, 404);
  } finally {
    db.close();
  }
});

test('cancelJob refuses voice.* jobs (a voice run is stopped from its panel so its Kaggle files get cleaned up)', () => {
  const db = freshDb('wave-h-r2-canceljob');
  try {
    const voiceJob = enqueue(db, { type: 'voice.poll', payload: { runId: 'vr_x' } });
    assert.throws(() => cancelJob(db, voiceJob.id), (e) => e.status === 409 || /Stop/.test(e.message));
    assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', voiceJob.id).status, 'queued');
    const other = enqueue(db, { type: 'content.render', payload: { contentId: 'c1' } });
    assert.equal(cancelJob(db, other.id).status, 'cancelled');
  } finally {
    db.close();
  }
});

test('studio-fullai shows "cleanup chal raha hai" only when cleanup is really pending (an empty list is truthy in JS)', () => {
  const src = read('public/js/views/studio-fullai.js');
  assert.match(src, /voiceRun\.cleanupPending\?\.length/);
});
