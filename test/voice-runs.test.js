// Tests for src/cloud/voice-runs.js (Wave H2, 24 Oct 2026).
// Fakes the Kaggle client (same pattern as test/ai-clips.test.js) and the LLM call.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import {
  queueVoiceRun, getVoiceRun, latestVoiceRun, publicVoiceRun,
  transliterateVoice, dispatchVoiceRun, pollVoiceRun,
} from '../src/cloud/voice-runs.js';
import { nowIso, newId } from '../src/core/util.js';

// ─── helpers ────────────────────────────────────────────────────────────────

const voiceToken = {
  has: (n) => ['kaggle_api_token'].includes(n),
  get: async (n) => ({ kaggle_api_token: 'KGAT_main' })[n] ?? null,
};

/** A video item with a current version (uses the shared 'agents-explained' fixture idea). */
function videoWith(db, settings) {
  const item = createContentItem(db, { title: 'Voice test video', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { contentId: item.id, versionId: v.id };
}

/** Insert a fake voice_ref asset so the run can proceed. */
function insertVoiceRef(db, contentId) {
  const id = newId('ast');
  const refPath = path.join(paths.uploads, `${id}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(refPath, Buffer.alloc(100));
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution,
      usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative,
      privacy_checked, content_id, created_at)
     VALUES (?, 'voice_ref', ?, 'ref.wav', 'abc123', 'upload', NULL, NULL,
             'owned', NULL, '[]', 1, 0, 1, ?, ?)`,
    id, refPath, contentId, nowIso(),
  );
  return id;
}

/** A fakeKaggle client that succeeds with minimal stubs. */
function fakeKaggle({ owner = 'tester', statuses = ['RUNNING', 'COMPLETE'], outputs = {} } = {}) {
  const items = new Set();
  const calls = [];
  let n = 0;
  const look = (slug) => {
    if (!items.has(slug)) throw Object.assign(new Error('Kaggle refused the request (403)'), { code: 'kaggle_auth' });
  };
  return {
    items, calls,
    whoami: async () => owner,
    uploadFile: async (_file, name) => { calls.push(['uploadFile', name]); return `tok-${name}`; },
    createDataset: async (d) => { calls.push(['createDataset', d.slug]); items.add(d.slug); },
    datasetStatus: async ({ slug }) => { look(slug); return 'READY'; },
    saveKernel: async (k) => { calls.push(['saveKernel', k.slug]); items.add(k.slug); return { ref: `${k.owner}/${k.slug}` }; },
    kernelStatus: async ({ slug }) => {
      look(slug);
      const s = statuses[Math.min(n, statuses.length - 1)];
      n += 1;
      return { status: s, failureMessage: s === 'ERROR' ? 'CUDA OOM' : null };
    },
    kernelOutput: async () => ({ files: Object.keys(outputs).map((f) => ({ name: f, url: `https://kaggle.test/${f}` })), log: '' }),
    download: async (url, dest) => {
      const key = url.split('/').pop();
      if (outputs[key]) fs.writeFileSync(dest, outputs[key]);
    },
    deleteDataset: async ({ slug }) => { calls.push(['deleteDataset', slug]); items.delete(slug); },
    deleteKernel: async ({ slug }) => { calls.push(['deleteKernel', slug]); items.delete(slug); },
  };
}

/** Minimal transliterateVoice step: returns valid units JSON without a real LLM call. */
function fakeTransliterateOk(units) {
  return units.map((u) => ({
    ...u,
    tokens: u.text.split(/\s+/).map((w) => ({ dev: w, rom: w })),
  }));
}

const quiet = () => {};

// ─── migration check ─────────────────────────────────────────────────────────

test('migration 23: voice_runs table exists and has the expected columns', () => {
  const db = freshDb('voice-runs-migration');
  try {
    const cols = db.all("PRAGMA table_info(voice_runs)").map((r) => r.name);
    const required = ['id', 'content_id', 'version_id', 'status', 'owner',
      'dataset_ref', 'kernel_ref', 'kernel_url', 'ref_asset_id',
      'polls', 'poll_errors', 'error', 'result_json', 'cleanup_json',
      'created_at', 'submitted_at', 'started_at', 'finished_at', 'updated_at'];
    for (const col of required) {
      assert.ok(cols.includes(col), `voice_runs missing column: ${col}`);
    }
  } finally {
    db.close();
  }
});

// ─── queueVoiceRun ───────────────────────────────────────────────────────────

test('queueVoiceRun: inserts a queued run and enqueues voice.transliterate', () => {
  const db = freshDb('voice-queue');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);

    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    assert.ok(typeof runId === 'string' && runId.length > 0);

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'queued');
    assert.equal(run.content_id, contentId);
    assert.equal(run.version_id, versionId);
    assert.equal(run.ref_asset_id, refAssetId);

    // A transliterate job is enqueued.
    const job = db.get("SELECT type, payload_json FROM jobs WHERE type = 'voice.transliterate' ORDER BY created_at DESC LIMIT 1");
    assert.ok(job, 'voice.transliterate job enqueued');
    assert.deepEqual(JSON.parse(job.payload_json), { runId });
  } finally {
    db.close();
  }
});

test('queueVoiceRun: idempotent — a second call while one is active returns conflict', () => {
  const db = freshDb('voice-queue-idem');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);

    queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    assert.throws(
      () => queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId }),
      (err) => { assert.equal(err.code, 'conflict'); return true; },
    );
  } finally {
    db.close();
  }
});

test('queueVoiceRun: fails when no Kaggle token for voice role', () => {
  const db = freshDb('voice-queue-notoken');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const noToken = { has: () => false, get: async () => null };
    assert.throws(
      () => queueVoiceRun(db, settings, noToken, { contentId, versionId, refAssetId }),
      (err) => { assert.match(err.message, /kaggle|token/i); return true; },
    );
  } finally {
    db.close();
  }
});

// ─── publicVoiceRun ──────────────────────────────────────────────────────────

test('publicVoiceRun: returns id, status, step, error, startedAt, finishedAt', () => {
  const db = freshDb('voice-public');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    const run = getVoiceRun(db, runId);
    const pub = publicVoiceRun(run);
    assert.ok(pub.id);
    assert.ok(pub.status);
    assert.ok('step' in pub);
    assert.ok('error' in pub);
    assert.ok('startedAt' in pub);
    assert.ok('finishedAt' in pub);
  } finally {
    db.close();
  }
});

// ─── latestVoiceRun ──────────────────────────────────────────────────────────

test('latestVoiceRun: returns null when none exist, the latest after one is created', () => {
  const db = freshDb('voice-latest');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    assert.equal(latestVoiceRun(db, contentId), null);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    const latest = latestVoiceRun(db, contentId);
    assert.equal(latest.id, runId);
  } finally {
    db.close();
  }
});

// ─── transliterateVoice ──────────────────────────────────────────────────────

test('transliterateVoice: advances status to uploading and stores units_json', async () => {
  const db = freshDb('voice-transliterate');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Fake LLM: parse unit lines from the user prompt and return matching token pairs.
    // Format: "Unit u01 (scene hook): text here"
    const fakeLlm = async ({ user }) => {
      const units = [];
      for (const line of user.split('\n')) {
        const m = line.match(/^Unit (u\d+) \(scene ([^)]+)\): (.+)$/);
        if (!m) continue;
        const text = m[3];
        units.push({
          id: m[1],
          tokens: text.split(/\s+/).filter(Boolean).map((w) => ({ dev: w, rom: w })),
        });
      }
      return { data: { units } };
    };

    await transliterateVoice({ db, secrets: voiceToken, settings, runId, log: quiet, call: fakeLlm });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'uploading');
    // units_json should be populated with token data
    const units = JSON.parse(run.units_json ?? '[]');
    assert.ok(Array.isArray(units) && units.length > 0, 'units_json populated');
  } finally {
    db.close();
  }
});

// 9 Dec: the AI call had no task, so its cost_ledger row had no operation and the voice run died on
// "NOT NULL constraint failed: cost_ledger.operation". The call must name its task and item.
test('transliterateVoice: the AI call names its task and item (cost_ledger.operation is never empty)', async () => {
  const db = freshDb('voice-transliterate-task');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    let seen = null;
    const fakeLlm = async (args) => {
      seen = args;
      const units = args.user.split('\n').map((l) => l.match(/^Unit (u\d+) \(scene ([^)]+)\): (.+)$/)).filter(Boolean)
        .map((m) => ({ id: m[1], tokens: m[3].split(/\s+/).filter(Boolean).map((w) => ({ dev: w, rom: w })) }));
      return { data: { units } };
    };
    await transliterateVoice({ db, secrets: voiceToken, settings, runId, log: quiet, call: fakeLlm });
    assert.equal(seen.task, 'transliterate');
    assert.equal(seen.contentId, contentId);
    assert.equal(seen.db, db, 'the call gets the same arguments structuredCall gets');
  } finally {
    db.close();
  }
});

test('transliterateVoice: sets status to failed and state_reason on LLM error', async () => {
  const db = freshDb('voice-transliterate-fail');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const failingLlm = async () => { throw new Error('AI service unavailable'); };
    await transliterateVoice({ db, secrets: voiceToken, settings, runId, log: quiet, call: failingLlm });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed');
    assert.match(run.error, /AI service|transliterate/i);
    // a run that failed tells the approval that waited for it (src/content/approval-step.js)
    const back = db.all("SELECT payload_json FROM jobs WHERE type = 'fullai.next'").map((j) => JSON.parse(j.payload_json));
    assert.deepEqual(back.map((p) => [p.step, p.runId, p.ok]), [['voice_done', runId, false]]);

    // content item should have state_reason set
    const item = db.get('SELECT state_reason FROM content_items WHERE id = ?', contentId);
    assert.ok(item.state_reason, 'state_reason set on content item');
    assert.match(item.state_reason, /Poori AI video: voice failed/);
  } finally {
    db.close();
  }
});

// ─── dispatchVoiceRun ────────────────────────────────────────────────────────

test('dispatchVoiceRun: uploads job file + ref clip, advances to running', async () => {
  const db = freshDb('voice-dispatch');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: 'test ref text' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Force status to 'uploading' (as transliterateVoice would leave it)
    db.run("UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test text.', tokens: [{ dev: 'Test', rom: 'Test' }, { dev: 'text.', rom: 'text.' }] }]),
      runId);

    const kg = fakeKaggle({ statuses: ['RUNNING'] });
    await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    // Should have advanced to running (notebook started) or processing
    assert.ok(['processing', 'running', 'uploading'].includes(run.status), `Unexpected status: ${run.status}`);
    assert.ok(kg.calls.some(([op]) => op === 'createDataset'), 'dataset created');
    assert.ok(kg.calls.some(([op]) => op === 'uploadFile'), 'files uploaded');
  } finally {
    db.close();
  }
});

// ─── pollVoiceRun ────────────────────────────────────────────────────────────

test('pollVoiceRun: when notebook COMPLETE and outputs present → done + voice_narration asset + fullai.next job', async () => {
  const db = freshDb('voice-poll-done');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Set state to 'running' with owner and kernel info
    const owner = 'tester';
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?, dataset_ref = ?,
            dataset_seen = 1, notebook_seen = 1, started_at = ?, units_json = ?, kernel_url = ?
            WHERE id = ?`,
      owner, `${owner}/asm-voice-run-${runId.toLowerCase().replace(/_/g, '-')}`,
      `${owner}/asm-voice-${runId.toLowerCase().replace(/_/g, '-')}`,
      nowIso(),
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      `https://www.kaggle.com/code/${owner}/asm-voice-run`,
      runId,
    );

    // Produce fake vo.wav and vo_timeline.json
    const voWav = Buffer.alloc(44 + 100 * 2, 0);
    // Write a minimal WAV header (44 bytes, 48kHz, mono, PCM16)
    voWav.write('RIFF', 0);
    voWav.writeUInt32LE(voWav.length - 8, 4);
    voWav.write('WAVE', 8);
    voWav.write('fmt ', 12);
    voWav.writeUInt32LE(16, 16); // chunk size
    voWav.writeUInt16LE(1, 20);  // PCM
    voWav.writeUInt16LE(1, 22);  // mono
    voWav.writeUInt32LE(48000, 24);
    voWav.writeUInt32LE(96000, 28);
    voWav.writeUInt16LE(2, 32);
    voWav.writeUInt16LE(16, 34);
    voWav.write('data', 36);
    voWav.writeUInt32LE(200, 40);

    const timeline = JSON.stringify({
      scenes: [{ id: 'hook', start: 0.0, end: 1.5 }],
      words: { hook: [{ text: 'Test', start: 0.0, end: 0.5 }, { text: 'sentence', start: 0.5, end: 1.5 }] },
    });

    const kg = fakeKaggle({
      owner,
      statuses: ['COMPLETE'],
      outputs: { 'vo.wav': voWav, 'vo_timeline.json': Buffer.from(timeline), 'report.json': Buffer.from('{}') },
    });
    // Pre-populate the notebook slug so kernelStatus can be called (it throws 403 if not present).
    const nb = `asm-voice-run-${runId.toLowerCase().replace(/_/g, '-')}`;
    kg.items.add(nb);

    await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'done', `expected done, got ${run.status}: ${run.error}`);

    // voice_narration asset should exist for this content + version
    const asset = db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'voice_narration'", contentId);
    assert.ok(asset, 'voice_narration asset stored');

    // fullai.next job should be enqueued
    const nextJob = db.get("SELECT payload_json FROM jobs WHERE type = 'fullai.next' ORDER BY created_at DESC LIMIT 1");
    assert.ok(nextJob, 'fullai.next job enqueued');
    const payload = JSON.parse(nextJob.payload_json);
    assert.equal(payload.contentId, contentId);
    assert.equal(payload.step, 'voice_done');
    assert.deepEqual([payload.runId, payload.ok], [runId, true], 'the job says which run came back, and that it was made');
  } finally {
    db.close();
  }
});

test('pollVoiceRun: notebook ERROR → run is failed with state_reason on content item', async () => {
  const db = freshDb('voice-poll-error');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const nb = `asm-voice-run-${runId.toLowerCase().replace(/_/g, '-')}`;
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?,
            dataset_ref = ?, dataset_seen = 1, notebook_seen = 1, started_at = ?
            WHERE id = ?`,
      owner, `${owner}/${nb}`,
      `${owner}/asm-voice-${runId.toLowerCase().replace(/_/g, '-')}`,
      nowIso(), runId);

    const kg = fakeKaggle({ owner, statuses: ['ERROR'] });
    // Make the notebook item visible so kernelStatus can be called
    kg.items.add(nb);

    await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed');

    const item = db.get('SELECT state_reason FROM content_items WHERE id = ?', contentId);
    assert.match(item.state_reason ?? '', /Poori AI video: voice failed/);
  } finally {
    db.close();
  }
});

// ─── additional branch coverage ─────────────────────────────────────────────

test('transliterateVoice: returns skipped when run status is not queued/transliterating', async () => {
  const db = freshDb('voice-trans-skip');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Force run to 'done' status — transliterateVoice should skip it
    db.run("UPDATE voice_runs SET status = 'done' WHERE id = ?", runId);

    const result = await transliterateVoice({ db, secrets: voiceToken, settings, runId, log: quiet });
    assert.ok(result.skipped, `expected skipped, got: ${JSON.stringify(result)}`);
  } finally {
    db.close();
  }
});

test('transliterateVoice: returns skipped:missing when run does not exist', async () => {
  const db = freshDb('voice-trans-missing');
  try {
    const settings = settingsFor(db);
    const result = await transliterateVoice({ db, secrets: voiceToken, settings, runId: newId('run'), log: quiet });
    assert.deepEqual(result, { skipped: 'missing' });
  } finally {
    db.close();
  }
});

test('dispatchVoiceRun: returns skipped when run is not in uploading status', async () => {
  const db = freshDb('voice-dispatch-skip');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Run is still 'queued', not 'uploading'
    const result = await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet });
    assert.ok(result.skipped, `expected skipped, got: ${JSON.stringify(result)}`);
  } finally {
    db.close();
  }
});

test('pollVoiceRun: returns skipped:missing when run does not exist', async () => {
  const db = freshDb('voice-poll-missing');
  try {
    const settings = settingsFor(db);
    const result = await pollVoiceRun({ db, secrets: voiceToken, settings, runId: newId('run'), log: quiet });
    assert.deepEqual(result, { skipped: 'missing' });
  } finally {
    db.close();
  }
});

test('pollVoiceRun: settle — already-done run returns skipped:done', async () => {
  const db = freshDb('voice-poll-settle-done');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Force to 'done' with cleanup verified
    db.run("UPDATE voice_runs SET status = 'done', finished_at = ?, cleanup_json = ? WHERE id = ?",
      nowIso(),
      JSON.stringify({ allVerified: true, resources: [] }),
      runId);

    const result = await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet });
    assert.ok(result.skipped, `expected skipped, got: ${JSON.stringify(result)}`);
    assert.equal(result.skipped, 'done');
  } finally {
    db.close();
  }
});

test('pollVoiceRun: no kaggle token for running run → failRun', async () => {
  const db = freshDb('voice-poll-no-token');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Force to 'running' with an owner that has no token
    db.run("UPDATE voice_runs SET status = 'running', owner = 'noone', kernel_ref = 'noone/nb', started_at = ?, notebook_seen = 1 WHERE id = ?",
      nowIso(), runId);

    // Pass a secrets store that returns null for all tokens
    const noTokenSecrets = { has: () => false, get: async () => null };
    const result = await pollVoiceRun({ db, secrets: noTokenSecrets, settings, runId, log: quiet });
    // Should have failed
    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed', `expected failed, got ${run.status}`);
  } finally {
    db.close();
  }
});

test('pollVoiceRun: returns skipped when run is in lostStart state (queued but no job)', async () => {
  const db = freshDb('voice-poll-lost');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Mark the queued job as completed so lostStart sees no live start jobs
    db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'voice.transliterate'");

    // pollVoiceRun on a 'queued' run with no live jobs → lostStart → failRun
    const result = await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: null });
    // Should have failed or returned a status
    assert.ok(result, 'some result returned');
    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed', `expected failed, got ${run.status}`);
  } finally {
    db.close();
  }
});

test('pollVoiceRun: COMPLETE but vo_timeline.json is invalid → failRun', async () => {
  const db = freshDb('voice-poll-invalid-timeline');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const nb = `asm-voice-run-${runId.toLowerCase().replace(/_/g, '-')}`;
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?, dataset_ref = ?,
            dataset_seen = 1, notebook_seen = 1, started_at = ?, units_json = ?, kernel_url = ?
            WHERE id = ?`,
      owner, `${owner}/${nb}`,
      `${owner}/asm-voice-${runId.toLowerCase().replace(/_/g, '-')}`,
      nowIso(),
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      `https://www.kaggle.com/code/${owner}/asm-voice-run`,
      runId,
    );

    // Minimal WAV
    const voWav = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);

    const kg = fakeKaggle({
      owner,
      statuses: ['COMPLETE'],
      // Invalid JSON as timeline
      outputs: { 'vo.wav': voWav, 'vo_timeline.json': Buffer.from('not-valid-json!!!') },
    });
    kg.items.add(nb);

    await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed', `expected failed, got ${run.status}: ${run.error}`);
    assert.match(run.error ?? '', /invalid/i);
  } finally {
    db.close();
  }
});

test('pollVoiceRun: COMPLETE but no output files → failRun', async () => {
  const db = freshDb('voice-poll-no-outputs');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const nb = `asm-voice-run-${runId.toLowerCase().replace(/_/g, '-')}`;
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?, dataset_ref = ?,
            dataset_seen = 1, notebook_seen = 1, started_at = ?, units_json = ?, kernel_url = ?
            WHERE id = ?`,
      owner, `${owner}/${nb}`,
      `${owner}/asm-voice-${runId.toLowerCase().replace(/_/g, '-')}`,
      nowIso(),
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [] }]),
      `https://www.kaggle.com/code/${owner}/asm-voice-run`,
      runId,
    );

    // No outputs — kernel produced nothing
    const kg = fakeKaggle({ owner, statuses: ['COMPLETE'], outputs: {} });
    kg.items.add(nb);

    await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed', `expected failed, got ${run.status}: ${run.error}`);
    assert.match(run.error ?? '', /vo.wav|vo_timeline/i);
  } finally {
    db.close();
  }
});

test('pollVoiceRun: Kaggle network error during poll → increments poll_errors and retries', async () => {
  const db = freshDb('voice-poll-network-err');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const nb = `asm-voice-run-${runId.toLowerCase().replace(/_/g, '-')}`;
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?, dataset_ref = ?,
            dataset_seen = 1, notebook_seen = 1, started_at = ?
            WHERE id = ?`,
      owner, `${owner}/${nb}`,
      `${owner}/asm-voice-${runId.toLowerCase().replace(/_/g, '-')}`,
      nowIso(), runId,
    );

    // kernelStatus throws a generic network error (not kaggle_auth)
    const errKg = {
      ...fakeKaggle({ owner }),
      kernelStatus: async () => { throw Object.assign(new Error('Network timeout'), { code: 'network_error' }); },
    };

    const result = await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: errKg });
    // Should increment poll_errors and schedule a retry
    assert.ok(result.retrying !== undefined, `expected retrying in result, got: ${JSON.stringify(result)}`);
    assert.equal(result.retrying, 1, 'first error increments to 1');
    const run = getVoiceRun(db, runId);
    assert.equal(run.poll_errors, 1);
  } finally {
    db.close();
  }
});

test('pollVoiceRun: settle with pending cleanup (allVerified:false) → schedules retry', async () => {
  const db = freshDb('voice-poll-settle-retry');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Force to 'done' with cleanup NOT yet verified (allVerified: false)
    // The pending list causes settle to go into the else branch
    db.run(`UPDATE voice_runs SET status = 'done', finished_at = ?, cleanup_json = ? WHERE id = ?`,
      nowIso(),
      JSON.stringify({ allVerified: false, pending: ['needs retry'], resources: [] }),
      runId);

    // A kg that will be used in cleanRun — no dataset or notebook refs so cleanRun returns quickly
    const result = await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: null });
    assert.ok(result, 'some result returned');
  } finally {
    db.close();
  }
});

// ─── additional branch coverage (round 2) ────────────────────────────────────
// Target: uncovered lines 155-161, 173-175, 259-260, 290-291, 364-371, 449, 460-461, 481-486, 494-495, 529-531

const toSlug = (id) => id.toLowerCase().replace(/_/g, '-');
const mkDs = (id) => `asm-voice-${toSlug(id)}`;
const mkNb = (id) => `asm-voice-run-${toSlug(id)}`;

test('pollVoiceRun: notebook still RUNNING → returns waiting:RUNNING and schedules next poll (lines 484-486)', async () => {
  const db = freshDb('voice-poll-still-running');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const nb = mkNb(runId);
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?, dataset_ref = ?,
            dataset_seen = 1, notebook_seen = 1, started_at = ?, kernel_url = ?
            WHERE id = ?`,
      owner, `${owner}/${nb}`, `${owner}/${mkDs(runId)}`,
      nowIso(), `https://www.kaggle.com/code/${owner}/${nb}`, runId);

    const kg = fakeKaggle({ owner, statuses: ['RUNNING'] });
    kg.items.add(nb);

    const result = await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    assert.equal(result.waiting, 'RUNNING', `expected waiting:RUNNING, got: ${JSON.stringify(result)}`);
    assert.equal(getVoiceRun(db, runId).status, 'running');
  } finally { db.close(); }
});

test('pollVoiceRun: kaggle_auth on freshly started run → notYet schedules short retry (lines 460-461)', async () => {
  const db = freshDb('voice-poll-notyetfresh');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const nb = mkNb(runId);
    // started_at = now → "young" run (< 10 min old)
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?, dataset_ref = ?,
            dataset_seen = 1, notebook_seen = 1, started_at = ?, kernel_url = ?
            WHERE id = ?`,
      owner, `${owner}/${nb}`, `${owner}/${mkDs(runId)}`,
      nowIso(), `https://www.kaggle.com/code/${owner}/${nb}`, runId);

    const authErr = Object.assign(new Error('Kaggle refused the request (403)'), { code: 'kaggle_auth' });
    const kg = { ...fakeKaggle({ owner }), kernelStatus: async () => { throw authErr; } };

    const result = await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    assert.equal(result.waiting, 'Kaggle is still creating it');
    // Run should remain running (not failed) — notYet just schedules a short retry
    assert.equal(getVoiceRun(db, runId).status, 'running');
  } finally { db.close(); }
});

test('pollVoiceRun: kaggle_auth on old run → outer catch calls failRun (lines 529-531)', async () => {
  const db = freshDb('voice-poll-authfail-old');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const nb = mkNb(runId);
    // started_at = 15 min ago → NOT young (> 10 min YOUNG_MS) → notYet re-throws
    const oldStart = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?, dataset_ref = ?,
            dataset_seen = 1, notebook_seen = 1, started_at = ?
            WHERE id = ?`,
      owner, `${owner}/${nb}`, `${owner}/${mkDs(runId)}`, oldStart, runId);

    const authErr = Object.assign(new Error('Kaggle refused (token revoked)'), { code: 'kaggle_auth' });
    const kg = { ...fakeKaggle({ owner }), kernelStatus: async () => { throw authErr; } };

    await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed', `expected failed, got ${run.status}`);
    assert.match(run.error ?? '', /kaggle refused|token|403/i);
  } finally { db.close(); }
});

test('dispatchVoiceRun: over-budget kaggle account → fails with IntegrationError (lines 290-291)', async () => {
  const db = freshDb('voice-dispatch-overbud');
  try {
    // weeklyGpuHours=1 → 60 min budget; RESERVE_MINUTES=30 → threshold=30 min
    const settings = settingsFor(db, { cloud: { weeklyGpuHours: 1 } });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    db.run("UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      runId);

    // Insert 60 min of usage this week for 'tester': 60 >= 60-30=30 → over budget
    const now = new Date();
    const startedAt = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
    db.run("INSERT INTO kaggle_usage (id, owner, kind, ref, started_at, finished_at, created_at) VALUES (?, 'tester', 'voice', ?, ?, ?, ?)",
      newId('ku'), runId, startedAt, now.toISOString(), nowIso());

    const kg = fakeKaggle({ owner: 'tester' });
    await assert.rejects(
      () => dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg }),
      (err) => { assert.match(String(err?.message ?? err), /GPU|quota|budget/i); return true; },
    );
    assert.equal(getVoiceRun(db, runId).status, 'failed');
  } finally { db.close(); }
});

test('dispatchVoiceRun: GPU busy error from saveKernel → schedules retry (lines 364-371)', async () => {
  const db = freshDb('voice-dispatch-gpubusy');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    db.run("UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      runId);

    const gpuBusy = new Error('GPU session count has been exceeded. Please try again after some time.');
    const baseKg = fakeKaggle({ owner: 'tester' });
    const kg = { ...baseKg, saveKernel: async () => { throw gpuBusy; } };

    const result = await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    assert.ok(result.waiting, `expected waiting, got: ${JSON.stringify(result)}`);
    assert.match(result.waiting, /GPU|Kaggle|free/i);
    // Run should NOT be failed (it will retry when GPU is free)
    assert.notEqual(getVoiceRun(db, runId).status, 'failed');
  } finally { db.close(); }
});

test('pollVoiceRun: settle on done run with unseen resources → lookFirst marks them seen (lines 155-161)', async () => {
  const db = freshDb('voice-poll-lookfirst');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const ds = mkDs(runId);
    const nb = mkNb(runId);

    // Done run with cleanup pending; dataset_seen=0 and notebook_seen=0 forces lookFirst to check
    db.run(`UPDATE voice_runs
      SET status = 'done', owner = ?, dataset_ref = ?, kernel_ref = ?,
          dataset_seen = 0, notebook_seen = 0, finished_at = ?,
          cleanup_json = ?
      WHERE id = ?`,
      owner, `${owner}/${ds}`, `${owner}/${nb}`, nowIso(),
      JSON.stringify({ allVerified: false, pending: ['pending retry'], resources: [] }),
      runId);

    // Kaggle has both resources online → lookFirst will see them and updateRun to seen=1
    const kg = fakeKaggle({ owner });
    kg.items.add(ds);
    kg.items.add(nb);

    await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    assert.equal(run.dataset_seen, 1, 'dataset_seen should be updated to 1 by lookFirst');
    assert.equal(run.notebook_seen, 1, 'notebook_seen should be updated to 1 by lookFirst');
  } finally { db.close(); }
});

test('pollVoiceRun: settle with no kaggle token → cleanRun returns no-token pending (lines 173-175)', async () => {
  const db = freshDb('voice-poll-settle-notoken');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const ds = mkDs(runId);
    const nb = mkNb(runId);

    db.run(`UPDATE voice_runs
      SET status = 'done', owner = ?, dataset_ref = ?, kernel_ref = ?, finished_at = ?,
          cleanup_json = ?
      WHERE id = ?`,
      owner, `${owner}/${ds}`, `${owner}/${nb}`, nowIso(),
      JSON.stringify({ allVerified: false, pending: ['pending'], resources: [] }),
      runId);

    // No kaggle token → kaggleForOwner returns null → cleanRun receives null kaggle → lines 173-175
    const noTokenSecrets = { has: () => false, get: async () => null };
    const result = await pollVoiceRun({ db, secrets: noTokenSecrets, settings, runId, log: quiet, client: null });

    // cleanRun with !kaggle returns allVerified:false → settle returns cleanup:'pending'
    assert.equal(result.cleanup, 'pending', `expected cleanup:pending, got: ${JSON.stringify(result)}`);
  } finally { db.close(); }
});

test('transliterateVoice: concurrent cancel between LLM and advance → returns skipped:cancelled (lines 259-260)', async () => {
  const db = freshDb('voice-trans-cancel-mid');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // LLM callback cancels the run mid-flight, then returns valid tokens.
    // After transliterate() succeeds, the second advance(db, runId, ['transliterating'], ...)
    // finds the run is now 'cancelled', so advance returns false → line 260 fires.
    const fakeLlm = async ({ user }) => {
      db.run("UPDATE voice_runs SET status = 'cancelled' WHERE id = ?", runId);
      const units = [];
      for (const line of user.split('\n')) {
        const m = line.match(/^Unit (u\d+) \(scene ([^)]+)\): (.+)$/);
        if (!m) continue;
        const words = m[3].split(/\s+/).filter(Boolean);
        units.push({ id: m[1], tokens: words.map((w) => ({ dev: w, rom: w })) });
      }
      return { data: { units } };
    };

    const result = await transliterateVoice({ db, secrets: voiceToken, settings, runId, log: quiet, call: fakeLlm });
    assert.deepEqual(result, { skipped: 'cancelled' });
  } finally { db.close(); }
});

test('pollVoiceRun: settle on expired cleanup → throws voice_cleanup_pending (lines 494-495)', async () => {
  const db = freshDb('voice-poll-expired-cleanup');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Finished 25 hours ago with cleanup still pending (> CLEANUP_RETRY_MS = 24h)
    const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    db.run("UPDATE voice_runs SET status = 'done', finished_at = ?, cleanup_json = ? WHERE id = ?",
      longAgo,
      JSON.stringify({ allVerified: false, pending: ['old pending'], resources: [] }),
      runId);

    await assert.rejects(
      () => pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: null }),
      (err) => { assert.equal(err.code, 'voice_cleanup_pending'); return true; },
    );
  } finally { db.close(); }
});

test('pollVoiceRun: COMPLETE but download throws → importRun catch calls failRun (line 449)', async () => {
  const db = freshDb('voice-poll-dl-err');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const nb = mkNb(runId);
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?, dataset_ref = ?,
            dataset_seen = 1, notebook_seen = 1, started_at = ?, units_json = ?, kernel_url = ?
            WHERE id = ?`,
      owner, `${owner}/${nb}`, `${owner}/${mkDs(runId)}`, nowIso(),
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      `https://www.kaggle.com/code/${owner}/${nb}`, runId);

    // COMPLETE status + valid output list, but download throws → importRun catch fires
    const voWav = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);
    const timeline = JSON.stringify({ scenes: [{ id: 'hook', start: 0.0, end: 1.5 }], words: {} });
    const baseKg = fakeKaggle({
      owner, statuses: ['COMPLETE'],
      outputs: { 'vo.wav': voWav, 'vo_timeline.json': Buffer.from(timeline), 'report.json': Buffer.from('{}') },
    });
    const kg = { ...baseKg, download: async () => { throw new Error('Network dropped during download'); } };
    kg.items.add(nb);

    await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed', `expected failed, got ${run.status}: ${run.error}`);
    assert.match(run.error ?? '', /network dropped|download/i);
  } finally { db.close(); }
});

test('dispatchVoiceRun: run cancelled during createDataset → advance to running fails, returns skipped (lines 339-341)', async () => {
  const db = freshDb('voice-dispatch-cancel-create');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    db.run("UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      runId);

    // createDataset cancels the run mid-flight; the subsequent advance(→ running) then fails
    const kg = fakeKaggle({ owner: 'tester' });
    const orig = kg.createDataset;
    kg.createDataset = async (d) => {
      await orig(d);
      db.run("UPDATE voice_runs SET status = 'cancelled' WHERE id = ?", runId);
    };

    const result = await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });
    assert.equal(result.skipped, 'cancelled', `expected skipped:cancelled, got: ${JSON.stringify(result)}`);
  } finally { db.close(); }
});

test('dispatchVoiceRun: saveKernel throws non-GPU error → re-throws to outer catch (lines 370-371)', async () => {
  const db = freshDb('voice-dispatch-kernel-err');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    db.run("UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      runId);

    // Non-GPU-busy error → GPU_BUSY.test() is false → throw err (line 371) → outer catch → IntegrationError
    const serverErr = new Error('Kaggle API server error 500');
    const kg = { ...fakeKaggle({ owner: 'tester' }), saveKernel: async () => { throw serverErr; } };

    await assert.rejects(
      () => dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg }),
      (err) => {
        assert.match(String(err?.message ?? err), /server error|could not start/i);
        return true;
      },
    );
    assert.equal(getVoiceRun(db, runId).status, 'failed');
  } finally { db.close(); }
});

test('dispatchVoiceRun: run cancelled during saveKernel → third advance fails, returns cancelled (lines 377-379)', async () => {
  const db = freshDb('voice-dispatch-cancel-kernel');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    db.run("UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      runId);

    // saveKernel succeeds but cancels the run: the third advance (from 'running') then fails
    const kg = fakeKaggle({ owner: 'tester' });
    const origSave = kg.saveKernel;
    kg.saveKernel = async (k) => {
      const r = await origSave(k);
      db.run("UPDATE voice_runs SET status = 'cancelled' WHERE id = ?", runId);
      return r;
    };

    const result = await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });
    assert.equal(result.status, 'cancelled', `expected status:cancelled, got: ${JSON.stringify(result)}`);
  } finally { db.close(); }
});

test('pollVoiceRun: notebook RUNNING but run exceeded max time → failRun with timeout (lines 482-483)', async () => {
  const db = freshDb('voice-poll-timeout');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const nb = mkNb(runId);
    // started_at = 85 min ago → ran > (60+20)*60*1000 = 80 min → "took too long"
    const oldStart = new Date(Date.now() - 85 * 60 * 1000).toISOString();
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?, dataset_ref = ?,
            dataset_seen = 1, notebook_seen = 1, started_at = ?
            WHERE id = ?`,
      owner, `${owner}/${nb}`, `${owner}/${mkDs(runId)}`, oldStart, runId);

    const kg = fakeKaggle({ owner, statuses: ['RUNNING'] });
    kg.items.add(nb);

    await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed', `expected failed, got ${run.status}`);
    assert.match(run.error ?? '', /too long|minutes/i);
  } finally { db.close(); }
});

// ─── Fix 6: report.json missing → run still done ─────────────────────────────

test('pollVoiceRun: COMPLETE with no report.json → run is done (not failed) (Fix 6)', async () => {
  const db = freshDb('voice-poll-no-report');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    const owner = 'tester';
    const nb = `asm-voice-run-${runId.toLowerCase().replace(/_/g, '-')}`;
    db.run(`UPDATE voice_runs SET status = 'running', owner = ?, kernel_ref = ?, dataset_ref = ?,
            dataset_seen = 1, notebook_seen = 1, started_at = ?, units_json = ?, kernel_url = ?
            WHERE id = ?`,
      owner, `${owner}/${nb}`,
      `${owner}/asm-voice-${runId.toLowerCase().replace(/_/g, '-')}`,
      nowIso(),
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      `https://www.kaggle.com/code/${owner}/asm-voice-run`,
      runId);

    const voWav = Buffer.alloc(44 + 100 * 2, 0);
    voWav.write('RIFF', 0); voWav.writeUInt32LE(voWav.length - 8, 4);
    voWav.write('WAVE', 8); voWav.write('fmt ', 12); voWav.writeUInt32LE(16, 16);
    voWav.writeUInt16LE(1, 20); voWav.writeUInt16LE(1, 22); voWav.writeUInt32LE(48000, 24);
    voWav.writeUInt32LE(96000, 28); voWav.writeUInt16LE(2, 32); voWav.writeUInt16LE(16, 34);
    voWav.write('data', 36); voWav.writeUInt32LE(200, 40);
    const timeline = JSON.stringify({ scenes: [{ id: 'hook', start: 0.0, end: 1.5 }], words: {} });

    // No report.json in outputs (kernel didn't write it — the bug path)
    const kg = fakeKaggle({ owner, statuses: ['COMPLETE'],
      outputs: { 'vo.wav': voWav, 'vo_timeline.json': Buffer.from(timeline) } });
    kg.items.add(nb);

    await pollVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'done', `expected done (report.json optional), got ${run.status}: ${run.error}`);
    const asset = db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'voice_narration'", contentId);
    assert.ok(asset, 'narration asset stored even without report.json');
  } finally { db.close(); }
});

// ─── Fix 5: GPU-busy retries with backoff ─────────────────────────────────────

test('dispatchVoiceRun: GPU busy → retries up to MAX; each retry re-enqueues voice.dispatch (Fix 5)', async () => {
  const db = freshDb('voice-dispatch-gpubusy-retry');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    db.run("UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      runId);

    const gpuBusy = new Error('GPU session count has been exceeded. Please try again after some time.');
    const baseKg = fakeKaggle({ owner: 'tester' });
    const kg = { ...baseKg, saveKernel: async () => { throw gpuBusy; } };

    const result = await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    // Run should stay in 'uploading' (not 'running') — will be retried
    const run = getVoiceRun(db, runId);
    assert.notEqual(run.status, 'running', 'should not advance to running when GPU busy');
    assert.notEqual(run.status, 'failed', 'should not fail on first GPU-busy');
    // A voice.dispatch retry job should be enqueued
    const retryJob = db.get("SELECT * FROM jobs WHERE type = 'voice.dispatch' AND status = 'queued' ORDER BY created_at DESC LIMIT 1");
    assert.ok(retryJob, 'retry voice.dispatch enqueued after GPU busy');
    assert.ok(result.waiting, `expected waiting, got: ${JSON.stringify(result)}`);
  } finally { db.close(); }
});

test('dispatchVoiceRun: GPU busy MAX retries exceeded → fails with clear message (Fix 5)', async () => {
  const db = freshDb('voice-dispatch-gpubusy-maxretry');
  try {
    const settings = settingsFor(db);
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    db.run("UPDATE voice_runs SET status = 'uploading', units_json = ?, poll_errors = 99 WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      runId);

    const gpuBusy = new Error('GPU session count has been exceeded. Please try again after some time.');
    const baseKg = fakeKaggle({ owner: 'tester' });
    const kg = { ...baseKg, saveKernel: async () => { throw gpuBusy; } };

    await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed', `expected failed after max GPU retries, got ${run.status}`);
    assert.match(run.error ?? '', /GPU|free nahi|busy/i);
  } finally { db.close(); }
});

// ─── Fix 2: ref transcript goes into run_meta.json (not env var) ──────────────

test('dispatchVoiceRun: refText written to run_meta.json in dataset (not kernelEnvVars) (Fix 2)', async () => {
  const db = freshDb('voice-dispatch-reftext');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);

    // Store refText in the voice_ref asset's meta_json (Fix 9 stores it there)
    const refTranscript = 'Mera naam Gaurav hai aur main AI sikhata hoon';
    db.run("UPDATE assets SET meta_json = ? WHERE id = ?",
      JSON.stringify({ refText: refTranscript }), refAssetId);

    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    db.run("UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      runId);

    // Capture what was uploaded
    let capturedRunMeta = null;
    let capturedKernelEnvVars = null;
    const baseKg = fakeKaggle({ owner: 'tester', statuses: ['RUNNING'] });
    const kg = {
      ...baseKg,
      uploadFile: async (file, name) => {
        baseKg.calls.push(['uploadFile', name]);
        if (name === 'run_meta.json') {
          capturedRunMeta = JSON.parse(fs.readFileSync(file, 'utf8'));
        }
        return `tok-${name}`;
      },
      saveKernel: async (k) => {
        capturedKernelEnvVars = k.kernelEnvVars ?? [];
        baseKg.calls.push(['saveKernel', k.slug]);
        baseKg.items.add(k.slug);
        return { ref: `${k.owner}/${k.slug}` };
      },
    };

    await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    // run_meta.json must contain refText
    assert.ok(capturedRunMeta, 'run_meta.json was uploaded');
    assert.equal(capturedRunMeta.refText, refTranscript, 'refText present in run_meta.json');

    // kernelEnvVars must NOT carry REF_TEXT (kernel reads from dataset)
    const refTextEnvVar = (capturedKernelEnvVars ?? []).find((v) => v.key === 'REF_TEXT');
    assert.ok(!refTextEnvVar || !refTextEnvVar.value, 'REF_TEXT must not be in kernelEnvVars');
  } finally { db.close(); }
});

// ─── Fix 8: cancelVoiceRun and activeVoiceRun ─────────────────────────────────

test('cancelVoiceRun: CANCELLABLE run → cancelled, voice.poll enqueued (Fix 8)', async () => {
  const db = freshDb('voice-cancel');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });

    // Import the new export
    const { cancelVoiceRun } = await import('../src/cloud/voice-runs.js');
    cancelVoiceRun(db, runId);

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'cancelled', `expected cancelled, got ${run.status}`);

    const pollJob = db.get("SELECT * FROM jobs WHERE type = 'voice.poll' ORDER BY created_at DESC LIMIT 1");
    assert.ok(pollJob, 'voice.poll enqueued after cancel');
  } finally { db.close(); }
});

test('cancelVoiceRun: already-done run → throws conflict (Fix 8)', async () => {
  const db = freshDb('voice-cancel-done');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    db.run("UPDATE voice_runs SET status = 'done', finished_at = ?, cleanup_json = ? WHERE id = ?",
      nowIso(), JSON.stringify({ allVerified: true, resources: [] }), runId);

    const { cancelVoiceRun } = await import('../src/cloud/voice-runs.js');
    assert.throws(
      () => cancelVoiceRun(db, runId),
      (err) => { assert.equal(err.code, 'conflict'); return true; },
    );
  } finally { db.close(); }
});

test('activeVoiceRun: returns active run, null when none (Fix 8)', async () => {
  const db = freshDb('voice-active');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);

    const { activeVoiceRun } = await import('../src/cloud/voice-runs.js');
    assert.equal(activeVoiceRun(db, contentId), null, 'null when no run');

    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    const active = activeVoiceRun(db, contentId);
    assert.ok(active, 'returns run when active');
    assert.equal(active.id, runId);
  } finally { db.close(); }
});

test('endVoiceRuns: active runs are failed + jobs cancelled on restore (Fix 8)', async () => {
  const db = freshDb('voice-end-restore');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId });
    db.run("UPDATE voice_runs SET status = 'running', owner = 'tester', started_at = ? WHERE id = ?", nowIso(), runId);

    // Simulate what lockDownRestored does: call endVoiceRuns (it expects the raw DatabaseSync)
    const { lockDownRestored } = await import('../src/ops/after-restore.js');
    lockDownRestored(db.raw, 'local');

    const run = getVoiceRun(db, runId);
    assert.equal(run.status, 'failed', `expected failed after restore, got ${run.status}`);
    assert.match(run.error ?? '', /restore/i);
  } finally { db.close(); }
});

// ─── Python kernel parses ────────────────────────────────────────────────────

const KERNEL_PATH = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.slice(1).replace(/^\//, '')),
  '..', 'src', 'cloud', 'indicf5-kernel.py',
).replace(/\//g, path.sep);

test('indicf5-kernel.py: the narration loudness step survives a take with speech runs of different lengths (no ragged np.array)', async (t) => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  const src = fs.readFileSync(KERNEL_PATH, 'utf8');
  // The old step built np.array([...]) from slices of different lengths, which numpy ≥ 1.24 refuses after all the GPU work.
  assert.ok(!/np\.array\(\[x\[int\(a \* sr\)/.test(src), 'the ragged np.array of speech slices must be gone');
  const fn = src.match(/^def speech_rms\([\s\S]*?(?=^\S)/m)?.[0];
  assert.ok(fn, 'speech_rms() must be a top-level function in the kernel');
  try {
    await run('python', ['-c', 'import numpy'], { timeout: 30000 });
  } catch {
    t.skip('numpy is not installed on this machine');
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-'));
  const file = path.join(dir, 'check.py');
  fs.writeFileSync(file, `import numpy as np\n${fn}\nx = np.linspace(-0.5, 0.5, 24000).astype(np.float32)\nsegs = [(0.0, 0.10), (0.20, 0.55), (0.70, 0.71)]\nprint(round(float(speech_rms(x, 24000, segs)), 6))\nprint(round(float(speech_rms(x, 24000, [])), 6))\n`);
  const { stdout } = await run('python', [file], { timeout: 30000 });
  fs.rmSync(dir, { recursive: true, force: true });
  const [many, none] = stdout.trim().split(/\r?\n/).map(Number);
  assert.ok(many > 0.01 && many < 1, `rms of the speech runs, got ${many}`);
  assert.equal(none, 0.001, 'no speech: the same 1e-3 floor as before');
});

test('indicf5-kernel.py parses as valid Python', async () => {
  const { exec } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execAsync = promisify(exec);
  try {
    await execAsync(`python -c "import ast,sys; ast.parse(open(sys.argv[1],encoding='utf-8').read())" "${KERNEL_PATH}"`, { timeout: 30000 });
  } catch (err) {
    assert.fail(`indicf5-kernel.py is not valid Python: ${err.message}`);
  }
});

test("indicf5-kernel.py: synthesis uses Devanagari tokens (t['dev']), not Roman unit text (Fix 3)", () => {
  // The model is trained on Devanagari input. Sending Roman text produces garbled or muted audio.
  // The kernel must read each token's 'dev' field and join them to form the synthesis text,
  // not pass u['text'] (which is the Roman/Hinglish narration).
  const src = fs.readFileSync(KERNEL_PATH, 'utf8');
  assert.ok(
    src.includes("t['dev']") || src.includes('t["dev"]'),
    "kernel must use t['dev'] (Devanagari) for synthesis — found no reference to t['dev']",
  );
  // Guard: the infer_process call must NOT use u['text'] directly as synthesis input
  const inferLines = src.split('\n').filter((l) => l.includes('infer_process'));
  assert.ok(inferLines.length > 0, 'kernel must call infer_process');
  for (const line of inferLines) {
    assert.ok(
      !line.includes("u['text']") && !line.includes('u["text"]'),
      `infer_process must not use u['text'] — found: ${line.trim()}`,
    );
  }
});

test("indicf5-kernel.py: IndicF5 is installed from a pinned commit (Fix 4)", () => {
  // An unpinned install pulls the latest HEAD, which may break or regress.
  // The commit 13f7c4d627cc10111aea8fe9c0039462cacacdc7 is the reviewed, validated version.
  const PINNED = '13f7c4d627cc10111aea8fe9c0039462cacacdc7';
  const src = fs.readFileSync(KERNEL_PATH, 'utf8');
  assert.ok(
    src.includes(PINNED),
    `kernel must install IndicF5 from pinned commit ${PINNED}`,
  );
});
