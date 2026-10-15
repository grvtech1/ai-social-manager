// The AI-twin cloud runner (scripts/creator/twin/runner-lib.mjs) with a mocked Kaggle client and
// throw-away folders: it never deletes or empties a folder, refuses unsafe output folders before
// any upload, and a cloud failure, stage error or missing/broken video is never a success.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { RunnerError, classifyOutcome, prepareRunDir, runTwinJob, validatePlan } from '../scripts/creator/twin/runner-lib.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-twin-runner-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

// A real 2-second video with sound, and a file that only looks like one.
const goodMp4 = path.join(root, 'good.mp4');
const brokenMp4 = path.join(root, 'broken.mp4');
test.before(async () => {
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=16000', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', goodMp4]);
  fs.writeFileSync(brokenMp4, Buffer.alloc(4096, 7));
});

async function decode(file) {
  try {
    const p = await probe(file);
    const has = (t) => (p.streams ?? []).some((s) => s.codec_type === t);
    return { ok: true, duration: Number(p.format?.duration ?? 0), video: has('video'), audio: has('audio') };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** Every file under `dir` with its hash: the "nothing was touched" sentinel. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  };
  walk(dir);
  return out;
}

let n = 0;
function makeWork({ plan = { scenes: [0, 1], switchAt: 52 } } = {}) {
  n += 1;
  const work = path.join(root, `work${n}`);
  fs.mkdirSync(path.join(work, 'in'), { recursive: true });
  fs.writeFileSync(path.join(work, 'in', 'base.mp4'), 'original face footage (sentinel)');
  fs.writeFileSync(path.join(work, 'in', 'ref.wav'), 'voice reference (sentinel)');
  fs.writeFileSync(path.join(work, 'in', 'speech.json'), '[]');
  fs.writeFileSync(path.join(work, 'in', 'plan.json'), JSON.stringify(plan));
  // An earlier attempt's result and review notes: must survive every later run.
  fs.mkdirSync(path.join(work, 'runs', 'run-earlier'), { recursive: true });
  fs.writeFileSync(path.join(work, 'runs', 'run-earlier', 'twin.mp4'), 'earlier candidate (sentinel)');
  fs.writeFileSync(path.join(work, 'runs', 'run-earlier', 'REVIEW.md'), 'creator notes (sentinel)');
  return work;
}

const codeDir = path.join(root, 'code');
fs.mkdirSync(codeDir, { recursive: true });
fs.writeFileSync(path.join(codeDir, 'voice.py'), '# mock');
fs.writeFileSync(path.join(codeDir, 'lipsync_driver.py'), '# mock');

/** A Kaggle client that records calls; `outputs` maps output names to file contents or paths. */
function mockKaggle({ status = 'COMPLETE', failureMessage = null, outputs = {}, deleteFails = false, uploadFails = false } = {}) {
  const calls = [];
  const gone = new Set();
  return {
    calls,
    whoami: async () => 'mock-owner',
    uploadFile: async (_file, name) => {
      calls.push(['upload', name]);
      if (uploadFails) throw new Error('network down');
      return `tok-${name}`;
    },
    createDataset: async ({ slug }) => calls.push(['createDataset', slug]),
    datasetStatus: async ({ slug }) => {
      if (gone.has(slug)) throw Object.assign(new Error('not found'), { retryable: false });
      return 'READY';
    },
    saveKernel: async ({ slug }) => {
      calls.push(['saveKernel', slug]);
      return { url: `mock:${slug}` };
    },
    kernelStatus: async ({ slug }) => {
      if (gone.has(slug)) throw Object.assign(new Error('not found'), { retryable: false });
      return { status, failureMessage };
    },
    kernelOutput: async () => ({ files: Object.keys(outputs).map((f) => ({ fileName: f, url: `mock:${f}` })), log: 'mock run log' }),
    download: async (url, dest) => {
      const v = outputs[url.slice(5)];
      if (typeof v === 'string' && fs.existsSync(v)) fs.copyFileSync(v, dest);
      else fs.writeFileSync(dest, typeof v === 'string' ? v : JSON.stringify(v));
    },
    deleteDataset: async ({ slug }) => {
      calls.push(['deleteDataset', slug]);
      if (deleteFails) throw new Error('Kaggle 500');
      gone.add(slug);
    },
    deleteKernel: async ({ slug }) => {
      calls.push(['deleteKernel', slug]);
      gone.add(slug);
    },
  };
}

const goodReport = (extra = {}) => ({ steps: {}, errors: {}, outcome: 'technical-complete', twin: { scenes: [0, 1], from: 0, to: 2 }, ...extra });
const fullOutputs = (over = {}) => ({ 'report.json': goodReport(), 'twin.mp4': goodMp4, 'narration.wav': 'pcm', 'markers.json': { sceneStarts: [0, 1] }, ...over });

const run = (work, client, opts = {}) => runTwinJob({ work, client, codeDir, kernelCode: '# kernel', probe: decode, sleep: async () => {}, id: `t${(n += 1)}`, ...opts });

test('a cloud ERROR with no video is a failure; diagnostics, inputs and earlier results are all kept', async () => {
  const work = makeWork();
  const before = snapshot(work);
  const client = mockKaggle({ status: 'ERROR', failureMessage: 'CUDA out of memory', outputs: { 'report.json': { errors: { lipsync: 'OOM' } } } });
  const r = await run(work, client);
  assert.equal(r.state, 'failed');
  assert.equal(r.approval, 'not-reviewed');
  assert.ok(r.reasons.some((x) => /cloud run ended ERROR: CUDA out of memory/.test(x)));
  assert.ok(r.reasons.some((x) => /stage "lipsync" failed: OOM/.test(x)));
  assert.ok(r.reasons.some((x) => /twin\.mp4 was not produced/.test(x)));
  const after = snapshot(work);
  for (const [f, h] of Object.entries(before)) assert.equal(after[f], h, `${f} must be untouched`);
  assert.ok(r.runDir.startsWith(path.join(work, 'runs')) && !r.runDir.endsWith('run-earlier'), 'a new folder for this attempt');
  for (const f of ['run.log', 'report.json', 'outcome.json', 'cleanup.json', 'run-state.json']) assert.ok(fs.existsSync(path.join(r.runDir, f)), `${f} kept`);
  assert.equal(r.cleanup, 'verified');
});

test('COMPLETE is not success when a stage failed, the kernel said failed, or the video is missing or broken', async () => {
  const cases = [
    [fullOutputs({ 'report.json': goodReport({ errors: { voice: 'ValueError: no speech' } }) }), /stage "voice" failed/],
    [fullOutputs({ 'report.json': goodReport({ outcome: 'failed' }) }), /kernel reported a failed run/],
    [(() => { const o = fullOutputs(); delete o['twin.mp4']; return o; })(), /twin\.mp4 was not produced/],
    [fullOutputs({ 'twin.mp4': brokenMp4 }), /twin\.mp4 does not decode/],
    [fullOutputs({ 'report.json': goodReport({ twin: { scenes: [0, 1], from: 0, to: 3.5 } }) }), /twin\.mp4 is 2\.\d\d s; the plan covers 3\.50 s/],
    [fullOutputs({ 'report.json': goodReport({ twin: { scenes: [1, 2], from: 0, to: 2 } }) }), /holds scenes \[1,2\], the plan asked for \[0,1\]/],
    [(() => { const o = fullOutputs(); delete o['report.json']; return o; })(), /report\.json is missing/],
  ];
  for (const [outputs, reason] of cases) {
    const r = await run(makeWork(), mockKaggle({ outputs }));
    assert.equal(r.state, 'failed', String(reason));
    assert.ok(r.reasons.some((x) => reason.test(x)), `${reason} in ${JSON.stringify(r.reasons)}`);
  }
});

test('a cancelled run fails and keeps what it downloaded', async () => {
  const r = await run(makeWork(), mockKaggle({ status: 'CANCEL_ACKNOWLEDGED', outputs: fullOutputs() }));
  assert.equal(r.state, 'failed');
  assert.ok(fs.existsSync(path.join(r.runDir, 'twin.mp4')), 'the partial result stays for diagnosis');
});

test('a valid result is technical-complete, still not reviewed; each rerun gets its own folder', async () => {
  const work = makeWork();
  const a = await run(work, mockKaggle({ outputs: fullOutputs() }));
  assert.equal(a.state, 'technical-complete', JSON.stringify(a.reasons));
  assert.equal(a.approval, 'not-reviewed');
  const first = snapshot(a.runDir);
  const b = await run(work, mockKaggle({ status: 'ERROR' }));
  assert.notEqual(a.runDir, b.runDir);
  assert.deepEqual(snapshot(a.runDir), first, 'the earlier result is untouched by the rerun');
  assert.ok(fs.existsSync(path.join(work, 'runs', 'run-earlier', 'REVIEW.md')));
});

test('unsafe output folders are refused before anything is uploaded, and nothing is emptied', async () => {
  const work = makeWork();
  const originals = path.join(root, 'Mobile Devices');
  fs.mkdirSync(originals, { recursive: true });
  fs.writeFileSync(path.join(originals, '546.mp4'), 'original recording (sentinel)');
  const review = path.join(root, `review${n}`);
  fs.mkdirSync(review);
  fs.writeFileSync(path.join(review, '10-MOUTH-FIX-REVIEW.md'), 'review evidence (sentinel)');
  const before = { work: snapshot(work), originals: snapshot(originals), review: snapshot(review) };
  const refused = [
    [review, /not empty/],
    [path.join(work, 'in'), /overlaps a protected folder/],
    [path.join(work, 'in', 'sub'), /overlaps a protected folder/],
    [work, /cannot be the work folder itself/],
    [originals, /overlaps a protected folder/],
    [root, /overlaps a protected folder/], // would contain the originals
  ];
  for (const [requestedOut, reason] of refused) {
    const client = mockKaggle({ outputs: fullOutputs() });
    await assert.rejects(run(work, client, { requestedOut, protectedRoots: [originals] }), (e) => e instanceof RunnerError && reason.test(e.message), String(requestedOut));
    assert.deepEqual(client.calls, [], 'refused before any upload');
  }
  assert.deepEqual(snapshot(work), before.work);
  assert.deepEqual(snapshot(originals), before.originals);
  assert.deepEqual(snapshot(review), before.review);
  // A work folder that sits inside a protected folder cannot drop results next to the originals.
  await assert.rejects(run(work, mockKaggle(), { protectedRoots: [path.dirname(work)] }), /inside a protected folder/);
  // A new folder is fine.
  const fresh = path.join(root, `fresh${n}`, 'attempt');
  const ok = await run(work, mockKaggle({ outputs: fullOutputs() }), { requestedOut: fresh, protectedRoots: [originals] });
  assert.equal(ok.runDir, fresh);
  assert.equal(ok.state, 'technical-complete');
});

test('scenes must be one unbroken run: [0, 2] is refused before upload (scene 1 audio would play over scene 2)', async () => {
  assert.throws(() => validatePlan({ scenes: [0, 2], switchAt: 0 }), /not one unbroken run/);
  assert.throws(() => validatePlan({ scenes: [2, 1], switchAt: 0 }), /not one unbroken run/);
  assert.throws(() => validatePlan({ scenes: [], switchAt: 0 }), /"all" or a list/);
  assert.throws(() => validatePlan({ scenes: 'all' }), /switchAt/);
  assert.doesNotThrow(() => validatePlan({ scenes: [3, 4, 5], switchAt: 0 }));
  assert.doesNotThrow(() => validatePlan({ scenes: 'all', switchAt: 52.5, steps: 25, guidance: 2 }));
  assert.doesNotThrow(() => validatePlan({ scenes: 'all', switchAt: [16.1, 31.9, 41.7] }), 'several joined stretches');
  assert.throws(() => validatePlan({ scenes: 'all', switchAt: [16.1, 10] }), /ascending/);
  assert.throws(() => validatePlan({ scenes: 'all', switchAt: [] }), /switchAt/);
  const work = makeWork({ plan: { scenes: [0, 2], switchAt: 52 } });
  const client = mockKaggle();
  await assert.rejects(run(work, client), /not one unbroken run/);
  assert.deepEqual(client.calls, []);
});

test('cleanup is reported separately: a failed delete is pending with a manual step, not hidden', async () => {
  const r = await run(makeWork(), mockKaggle({ outputs: fullOutputs(), deleteFails: true }));
  assert.equal(r.state, 'technical-complete', 'the video itself is fine');
  assert.equal(r.cleanup, 'pending');
  assert.ok(r.cleanupPending.some((x) => /dataset mock-owner\/asm-twin-data-.*Kaggle 500.*by hand|delete it in Kaggle/.test(x)));
  const receipt = JSON.parse(fs.readFileSync(path.join(r.runDir, 'cleanup.json'), 'utf8'));
  assert.equal(receipt.allVerified, false);
  assert.equal(receipt.resources.find((x) => x.kind === 'notebook').verified, true);
});

test('a crash during upload is a failure with nothing left to clean up and the run state saved', async () => {
  const r = await run(makeWork(), mockKaggle({ uploadFails: true }));
  assert.equal(r.state, 'failed');
  assert.ok(r.reasons[0].startsWith('runner stopped: network down'));
  assert.equal(r.cleanup, 'verified');
  const st = JSON.parse(fs.readFileSync(path.join(r.runDir, 'run-state.json'), 'utf8'));
  assert.equal(st.dataset.created, false);
  assert.equal(st.phase, 'finished');
});

test('cleanup receipts (also used by inspect/transcribe): a kept notebook or an unconfirmed delete stays pending', async () => {
  const { cleanupKaggle } = await import('../scripts/creator/kaggle-cleanup.mjs');
  const flaky = {
    whoami: async () => 'o', // a "gone" is trusted only for the token's own account
    deleteDataset: async () => {},
    datasetStatus: async () => { throw Object.assign(new Error('socket hang up'), { retryable: true }); },
    deleteKernel: async () => { throw new Error('should not be called when kept'); },
    kernelStatus: async () => ({ status: 'COMPLETE' }),
  };
  const dir = fs.mkdtempSync(path.join(root, 'receipt-'));
  const r = await cleanupKaggle({ kaggle: flaky, owner: 'o', dataset: { slug: 'asm-asr-x', created: true }, notebook: { slug: 'asm-asr-run-x', created: true }, keepNotebook: true, dir, file: 'cleanup-x.json' });
  assert.equal(r.allVerified, false);
  assert.equal(r.pending.length, 2);
  assert.match(r.pending[0], /dataset o\/asm-asr-x: could not check: socket hang up/);
  assert.match(r.pending[1], /notebook o\/asm-asr-run-x: kept on request/);
  assert.ok(fs.existsSync(path.join(dir, 'cleanup-x.json')));
});

test('stage evidence and the unstretched voice baseline are downloaded; unknown outputs are not', async () => {
  const outputs = fullOutputs({ 's0-stage-gen512.mp4': 'raw model face', 's0-stage-noenh.mp4': 'paste without match_detail', 'narration-unstretched.wav': 'baseline', 'stray.bin': 'x', '../escape.json': 'x' });
  const r = await run(makeWork(), mockKaggle({ outputs }));
  const got = fs.readdirSync(r.runDir);
  for (const f of ['s0-stage-gen512.mp4', 's0-stage-noenh.mp4', 'narration-unstretched.wav']) assert.ok(got.includes(f), f);
  assert.ok(!got.includes('stray.bin'));
  assert.ok(!fs.existsSync(path.join(path.dirname(r.runDir), 'escape.json')), 'a path in an output name never escapes the run folder');
});

test('prepareRunDir never reuses an attempt folder', () => {
  const work = makeWork();
  const a = prepareRunDir({ work, id: 'same' });
  assert.throws(() => prepareRunDir({ work, id: 'same' }), /EEXIST/);
  assert.ok(fs.existsSync(a));
  assert.deepEqual(classifyOutcome({ status: 'COMPLETE', present: [] }).approval, 'not-reviewed');
});
