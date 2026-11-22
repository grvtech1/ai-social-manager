// R3-PORT-4: the contract between the routes (this work) and the engine.reels job (R3-PORT-3). The payload the route stores is run
// through the real job (a fake engine and a fake filing step), the job's own result is stored, and the job view and the preview
// route read it back. If the job's payload rules or its result shape change, this test says so.
// No real render, no browser, no server. Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/api-engine-reels-contract.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { world, GOOD } from './engine-reels-world.js';
import { engineReelsJob, SNAPSHOT_FOLDER } from '../src/jobs/engine-reels.js';
import { getSettings } from '../src/core/settings.js';

const API = '/api/engine-reels';
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(2000, 7)]);
const MP4_SHA256 = crypto.createHash('sha256').update(MP4).digest('hex'); // the real engine reports the hash of the file it wrote (M5: the preview route compares it)
const answer = (extra) => ({ result: { ...GOOD, ...extra }, exitCode: 0, progress: {}, tail: [] });

function runJob(w, row, extra = {}) {
  const fakeRun = async (o) => {
    if (o.options.dryRun) return answer({ windows: { total: 3, cached: 1, rendered: 0 } });
    fs.mkdirSync(path.dirname(o.options.out), { recursive: true });
    fs.writeFileSync(o.options.out, MP4);
    return answer({ windows: { total: 3, cached: 1, rendered: 2 }, gpu: { used: 'd3d11' }, secs: 90, outputs: [{ kind: 'video', path: o.options.out, bytes: MP4.length, sha256: MP4_SHA256 }] });
  };
  const filed = [];
  const fakeImport = async (opts) => {
    filed.push({ premixed: opts.premixedAudio, disclosure: opts.disclosureProfile, contentId: opts.contentId });
    const snapDir = opts._snapshotProject(opts.projectDir, 'ignored');
    await opts.renderer(snapDir, { signal: opts.signal, log: opts.log });
    return { contentId: 'cnt_filed1', versionId: 'ver_filed1', renderId: 'rnd_filed1' };
  };
  const events = [];
  return engineReelsJob({
    db: w.db, settings: getSettings(w.db), payload: row.payload, reelsRoot: w.reelsRoot, log: (m, d, l) => events.push({ m, d, l }),
    // The mix here is a fake wav: the audio check is a pass-through (its own test is reels-engine-audio.test.js, real ffmpeg).
    _run: fakeRun, _import: fakeImport, _prepareAudio: async ({ wav }) => ({ file: wav, mastered: null }),
    _muxPreview: async (picture, wav, out) => {
      assert.equal(fs.readFileSync(wav, 'utf8'), 'RIFF-mix', 'use the mix from the render snapshot');
      fs.copyFileSync(picture, out);
    },
    _freeCommitMb: async () => 16_000, _freeMB: () => 100_000,
    _dirs: { mediaDir: path.join(w.base, 'media'), systemDir: w.base }, _tools: { reelEngineScratchDir: w.scratch }, _env: {}, ...extra,
  }).then((result) => ({ result, filed, events }));
}

const finish = (w, id, result) => w.db.run("UPDATE jobs SET status = 'succeeded', result_json = ?, finished_at = ? WHERE id = ?", JSON.stringify(result), new Date().toISOString(), id);

test('contract: previewAudio passes only known values (a failed sound step shows; anything else is dropped)', async (t) => {
  const w = world(t);
  const made = (await w.call('POST', `${API}/preview`, w.body)).json.data.job;
  const { result } = await runJob(w, w.jobs()[0]);
  for (const [value, want] of [['failed', 'failed'], ['<img src=x>', undefined]]) {
    finish(w, made.id, { ...result, previewAudio: value });
    const view = (await w.call('GET', `${API}/jobs/${made.id}`)).json.data.job;
    assert.equal(view.result.previewAudio, want, String(value));
  }
});

test('contract: a preview job made by the route runs in the real job, and the route then shows and streams what the job made', async (t) => {
  const w = world(t);
  const made = (await w.call('POST', `${API}/preview`, w.body)).json.data.job;
  const row = w.jobs()[0];
  const { result } = await runJob(w, row);
  assert.equal(result.mode, 'preview');
  finish(w, made.id, result);
  const view = (await w.call('GET', `${API}/jobs/${made.id}`)).json.data.job;
  assert.equal(view.status, 'succeeded');
  assert.equal(view.result.previewUrl, `${API}/preview/${made.id}`);
  assert.equal(view.result.previewAudio, 'mix');
  assert.deepEqual(view.result.windows, { total: 3, cached: 1, rendered: 2 });
  assert.equal(view.result.gpu, 'd3d11');
  const video = await w.call('GET', view.result.previewUrl);
  assert.equal(video.status, 200);
  assert.deepEqual(video.buffer, MP4);
  assert.deepEqual(fs.existsSync(path.join(w.scratch, SNAPSHOT_FOLDER)) ? fs.readdirSync(path.join(w.scratch, SNAPSHOT_FOLDER)) : [], [], 'the job left no snapshot');
});

test('contract: a render job made by the route runs in the real job with the server\'s disclosure flags and the engine\'s own sound, and the view shows the filed item', async (t) => {
  const w = world(t);
  const made = (await w.call('POST', `${API}/render`, w.body)).json.data.job;
  const { result, filed } = await runJob(w, w.jobs()[0]);
  assert.equal(filed.length, 1);
  assert.equal(filed[0].premixed, true);
  assert.deepEqual(filed[0].disclosure, { syntheticPresenter: true, syntheticVoice: true, aiTwin: false, animated: true });
  finish(w, made.id, result);
  const view = (await w.call('GET', `${API}/jobs/${made.id}`)).json.data.job;
  assert.equal(view.result.contentId, 'cnt_filed1');
  assert.equal(view.result.renderId, 'rnd_filed1');
  assert.equal(view.result.versionId, 'ver_filed1');
  assert.equal(view.result.previewUrl, undefined, 'a render has no preview link');
});

test('contract: the payload of every kind of press is accepted by the job\'s own payload rules (a second reel and an alternate spec too)', async (t) => {
  const w = world(t);
  fs.copyFileSync(w.specFile, path.join(w.projectDir, 'reel.alt.spec.json'));
  const bodies = [['preview', w.body], ['render', { ...w.body, specFile: path.join(w.projectDir, 'reel.alt.spec.json') }]];
  for (const [kind, body] of bodies) {
    const made = (await w.call('POST', `${API}/${kind}`, body)).json.data.job;
    const row = w.jobs().find((j) => j.id === made.id);
    const { result } = await runJob(w, row);
    assert.equal(result.mode, kind === 'render' ? 'full' : 'preview');
  }
});
