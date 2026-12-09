// Free AI B-roll clips (20 Oct 2026): open-weights models (LTX-2.5 by default, MiniMax H3 at 480p for a special shot) run by WanGP on
// the Kaggle account chosen for AI clips. One run per video; the clips come back as AI-generated clips of their
// points, in one new version and one render, never over a clip he chose meanwhile, never on the opening.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import {
  ENGINES, WANGP_COMMIT, aiClipChoices, cancelClipRun, dispatchClipRun, framesFor, getClipRun, pollClipRun, queueAiClips, reviveClipRuns,
} from '../src/cloud/ai-clips.js';
import { kaggleWeekStart, recordUsage } from '../src/cloud/accounts.js';
import { createKaggleClient } from '../src/cloud/kaggle.js';
import { lockDownRestored } from '../src/ops/after-restore.js';
import { nowIso } from '../src/core/util.js';

const clipsToken = { has: (n) => ['kaggle_api_token', 'kaggle_api_token_2'].includes(n), get: async (n) => ({ kaggle_api_token: 'KGAT_main', kaggle_api_token_2: 'KGAT_clips' })[n] ?? null };
const SHOT = {
  s1: 'Close-up of two hands moving paper cards along one fixed line on a wooden desk, step by step',
  s2: 'A small toy robot on a desk looks at three paper paths and rolls down the one it picked itself',
};
const shots = (...ids) => ids.map((sceneId) => ({ sceneId, shot: SHOT[sceneId] ?? SHOT.s1 }));
const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';

/** A video with its script (hook, s1 with a sourced fact, s2, s3 takeaway, cta; no presenter, so clips are 9:16). */
function videoWith(db, settings, edit = (pkg) => pkg) {
  const item = createContentItem(db, { title: 'Workflow vs agent', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, edit(packageFromIdea(getIdea('agents-explained'), settings)), { createdBy: 'test' });
  return { contentId: item.id, versionId: v.id };
}

/** A tiny real MP4 (FFmpeg test pattern, LTX's 448x832 at 24 fps), as a clip Kaggle made. */
async function realClip(name, seconds = 2) {
  const file = path.join(paths.data, `${name}-${Math.random().toString(36).slice(2, 8)}.mp4`);
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=448x832:rate=24:duration=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', file]);
  return file;
}

/** A Kaggle account that keeps what is made; a lookup of something missing answers 403, as Kaggle does. */
function fakeKaggle({ owner = 'chhotabhai', status = ['RUNNING', 'COMPLETE'], outputs = () => ({ files: [], log: '' }), blobs = {}, saveKernel = null } = {}) {
  const items = new Set();
  const calls = [];
  const uploads = [];
  let n = 0;
  const look = (slug) => {
    if (!items.has(slug)) throw Object.assign(new Error('Kaggle refused the request (403)'), { code: 'kaggle_auth' });
  };
  return {
    items, calls, uploads,
    whoami: async () => owner,
    uploadFile: async (file, name) => { uploads.push({ name, text: fs.readFileSync(file, 'utf8') }); return `tok-${name}`; },
    createDataset: async (d) => { calls.push(['createDataset', d]); items.add(d.slug); },
    datasetStatus: async ({ slug }) => { look(slug); return 'READY'; },
    saveKernel: async (k) => {
      calls.push(['saveKernel', k]);
      if (saveKernel) return saveKernel(k);
      items.add(k.slug);
      return { ref: `${k.owner}/${k.slug}`, url: `https://www.kaggle.com/code/${k.owner}/${k.slug}`, versionNumber: 1 };
    },
    kernelStatus: async ({ slug }) => { look(slug); const s = status[Math.min(n, status.length - 1)]; n += 1; return { status: s, failureMessage: s === 'ERROR' ? 'CUDA out of memory' : null }; },
    kernelOutput: async () => outputs(),
    download: async (url, dest, max) => {
      calls.push(['download', url]);
      if (blobs[url] === 'TOO_BIG') throw new Error(`A Kaggle result is larger than ${Math.round(max / 1024 ** 2)} MB`);
      fs.copyFileSync(blobs[url], dest);
    },
    deleteDataset: async ({ slug }) => { calls.push(['deleteDataset', slug]); items.delete(slug); },
    deleteKernel: async ({ slug }) => { calls.push(['deleteKernel', slug]); items.delete(slug); },
  };
}
const quiet = () => {};
const step = (fn, db, settings, runId, kaggle) => fn({ db, secrets: clipsToken, settings, runId, log: quiet, client: kaggle });

test('the choices: every point that may show a clip, with where it plays, its size, length and GPU time; the opening, a demo and a point with a real clip may not; a sourced fact is not suggested', () => {
  const db = freshDb('aiclips-choices');
  try {
    const settings = settingsFor(db);
    const { contentId } = videoWith(db, settings, (pkg) => ({
      ...pkg,
      scenes: pkg.scenes.map((s) => (s.id === 's2' ? { ...s, aiPrompt: `"${SHOT.s2}"` } : s.id === 's3' ? { ...s, role: 'demo' } : s.id === 'cta' ? { ...s, broll: { kind: 'stock', assetId: 'ast_x' } } : s)),
    }));
    const c = aiClipChoices(db, settings, contentId);
    assert.equal(c.engine.key, 'ltx');
    assert.equal(c.engine.model, ENGINES.ltx.model);
    assert.ok(c.engines.some((e) => e.key === 'h3' && !e.trial && /480p only/.test(e.note)), 'MiniMax H3 is offered, tested: 480p only');
    const by = Object.fromEntries(c.points.map((p) => [p.sceneId, p]));
    assert.match(by.hook.blocked, /opening stays with your face or the hook card/);
    assert.equal(by.hook.suggested, false);
    assert.equal(by.s1.blocked, null, 'a point with a sourced fact may still take a clip');
    assert.equal(by.s1.fact, true);
    assert.equal(by.s1.suggested, false, 'but it is not suggested: the fact would show no source');
    assert.equal(by.s1.shot, '', 'no shot written with the script');
    assert.equal(by.s1.prompt, null);
    assert.equal(by.s2.suggested, true);
    assert.equal(by.s2.shot, SHOT.s2, 'the shot written with the script, quotation marks taken out (LTX would speak them)');
    assert.ok(by.s2.prompt.startsWith(SHOT.s2));
    assert.match(by.s2.prompt, /Vertical 9:16 frame/);
    assert.doesNotMatch(by.s2.prompt, /KEEP OUT|\bno (text|logos?)\b|subtitles/i, 'the open model is told what is seen, never what to leave out');
    assert.equal(by.s2.shape, 'portrait', 'no presenter: full screen, 9:16');
    assert.equal(by.s2.size, settings.aiClips.portraitSize);
    assert.ok(by.s2.seconds >= 3 && by.s2.seconds <= 8);
    assert.equal(by.s2.frames, framesFor(by.s2.seconds));
    assert.ok(by.s2.gpuMinutes > 0);
    assert.match(by.s3.blocked, /demo point must show the real thing/);
    assert.match(by.cta.blocked, /already has a stock clip/);
  } finally {
    db.close();
  }
});

test('frames: whole seconds at 24 fps, in the 8n+1 counts the models take, 3 to 8 seconds', () => {
  assert.equal(framesFor(5), 121);
  assert.equal(framesFor(3), 73);
  assert.equal(framesFor(8), 193);
  assert.equal(framesFor(20), 193);
  assert.equal(framesFor(1), 73);
});

test('asking for clips: only points that may show one, a shot for each, a token for the AI clips account, one run per video at a time, a run that fits its time', () => {
  const db = freshDb('aiclips-queue');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings);
    assert.throws(() => queueAiClips(db, settings, { has: () => false }, contentId, shots('s1')), /No Kaggle token is saved/);
    assert.throws(() => queueAiClips(db, settings, clipsToken, contentId, []), /Choose at least one point/);
    assert.throws(() => queueAiClips(db, settings, clipsToken, contentId, shots('nope')), /not a point of this video/);
    assert.throws(() => queueAiClips(db, settings, clipsToken, contentId, shots('hook')), /Point 1: The opening stays/);
    assert.throws(() => queueAiClips(db, settings, clipsToken, contentId, ['s2']), /Write what point 3 shows first/, 'no shot written with the script: he writes it');
    assert.throws(() => queueAiClips(db, settings, clipsToken, contentId, [{ sceneId: 's2', shot: 'See https://example.com for the look of it' }]), /leave the web address out/);
    assert.throws(() => queueAiClips(db, settings, clipsToken, contentId, [{ sceneId: 's2', shot: 'too short' }]), /too short/);
    // A shot goes to Kaggle (maybe a brother's account): private details in any common form are refused.
    for (const [shot, what] of [['A hand dials 98765 43210 on an old phone at a desk', /phone number/], ['A phone screen shows the UPI ID rahul.k@okaxis on a desk', /UPI ID/],
      ['A tax form with PAN ABCDE1234F lies on a desk under a lamp', /PAN number/], ['A card reading 4111111111111111 lies on a cafe table', /card number/],
      ['A sticky note says 09876543210 next to a laptop on a desk', /phone number/], ['A whiteboard says +91 987 654 3210 in big marker letters', /phone number/],
      ['A card reading 3782 822463 10005 lies on a wooden desk', /card number/], ['A paper slip with abcde1234f written on it lies on a desk', /PAN number/]]) {
      assert.throws(() => queueAiClips(db, settings, clipsToken, contentId, [{ sceneId: 's2', shot }]), what);
    }
    assert.throws(() => queueAiClips(db, settings, clipsToken, contentId, shots('s1'), { engine: 'sora' }), /Choose LTX-2.5, MiniMax H3 or H3 Flash/);
    const tooMany = settingsFor(db, { aiClips: { maxPerRun: 1 } });
    assert.throws(() => queueAiClips(db, tooMany, clipsToken, contentId, shots('s1', 's2')), /At most 1 clip/);
    const short = settingsFor(db, { aiClips: { maxPerRun: 8, maxMinutes: 60, portraitSize: '720x1280' } });
    assert.throws(() => queueAiClips(db, short, clipsToken, contentId, shots('s1', 's2', 's3')), /need about \d+ min of Kaggle GPU/);
    const ok = settingsFor(db, { aiClips: { maxMinutes: 240 } });
    const run = queueAiClips(db, ok, clipsToken, contentId, shots('s1', 's2'));
    assert.equal(run.status, 'queued');
    assert.deepEqual(run.tasks.map((t) => t.sceneId), ['s1', 's2']);
    assert.ok(run.tasks.every((t) => Number.isInteger(t.seed) && t.seed > 0));
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'aiclips.dispatch'").n, 1);
    assert.throws(() => queueAiClips(db, ok, clipsToken, contentId, shots('s3')), /already being made/);
    const { contentId: approved } = videoWith(db, ok);
    db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", approved);
    assert.throws(() => queueAiClips(db, ok, clipsToken, approved, shots('s1')), /This video is approved/);
  } finally {
    db.close();
  }
});

test('sending: the shot prompts go up as a private job file (model, the tested WanGP, sizes, frames; never a token or a path of this PC)', async () => {
  const db = freshDb('aiclips-dispatch');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, shots('s1'));
    const kaggle = fakeKaggle();
    const r = await step(dispatchClipRun, db, settings, run.id, kaggle);
    assert.equal(r.status, 'processing');
    const job = JSON.parse(kaggle.uploads[0].text);
    assert.equal(kaggle.uploads[0].name, 'tasks.json');
    assert.deepEqual([job.runId, job.model, job.wangpCommit], [run.id, ENGINES.ltx.model, WANGP_COMMIT]);
    assert.equal(job.tasks[0].sceneId, 's1');
    assert.equal(job.tasks[0].resolution, settings.aiClips.portraitSize);
    assert.equal(job.tasks[0].frames, framesFor(job.tasks[0].seconds));
    assert.ok(job.tasks[0].prompt.startsWith(SHOT.s1));
    assert.doesNotMatch(kaggle.uploads[0].text, /KGAT_|ast_|[A-Z]:\\/, 'no token, no asset or path of this PC');
    const created = kaggle.calls.find(([c]) => c === 'createDataset')[1];
    assert.match(created.description, /shot prompts/i, 'the job file says what it holds');
    const saved = getClipRun(db, run.id);
    assert.equal(saved.owner, 'chhotabhai');
    assert.equal(saved.dataset_ref, `chhotabhai/${created.slug}`);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'aiclips.poll'").n, 1);
    assert.ok(!fs.existsSync(path.join(paths.data, 'aiclips', run.id, 'tasks.json')), 'the local job file is removed once uploaded');
  } finally {
    db.close();
  }
});

// 44 minutes of this Kaggle week cannot exist in its first 45 minutes (Saturday 05:30 to 06:15 in India).
const weekJustStarted = Date.now() - kaggleWeekStart().getTime() < 45 * 60_000;

test('an account whose week is nearly used gets nothing: the run fails and says where to pick another account', { skip: weekJustStarted && 'the Kaggle week started minutes ago' }, async () => {
  const db = freshDb('aiclips-quota');
  try {
    const tight = settingsFor(db, { cloud: { accounts: { clips: 2 }, weeklyGpuHours: 1 } });
    const { contentId } = videoWith(db, tight);
    const run = queueAiClips(db, tight, clipsToken, contentId, shots('s1'));
    const ago = (m) => new Date(Date.now() - m * 60_000).toISOString();
    recordUsage(db, { owner: 'chhotabhai', kind: 'clips', ref: 'x', startedAt: ago(45), finishedAt: ago(1) });
    const kaggle = fakeKaggle();
    await assert.rejects(step(dispatchClipRun, db, tight, run.id, kaggle), /nearly used this week's free GPU[\s\S]*Operations → Costs/);
    assert.equal(kaggle.uploads.length, 0);
    assert.equal(getClipRun(db, run.id).status, 'failed');
  } finally {
    db.close();
  }
});

test('the run: job file ready → the notebook on a T4 → done → the clips are checked, kept as AI-generated clips and attached in one new version; a point changed meanwhile keeps his choice; Kaggle is cleaned up and the GPU time counted', { skip: noFfmpeg }, async () => {
  const db = freshDb('aiclips-run');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, shots('s1', 's2'));
    const blobs = { 'https://out/s1.mp4': await realClip('s1'), 'https://out/s2.mp4': await realClip('s2'), 'https://out/evil.mp4': await realClip('evil') };
    const results = path.join(paths.data, `results-${Date.now()}.json`);
    fs.writeFileSync(results, JSON.stringify({ runId: run.id, tasks: [{ sceneId: 's1', ok: true, secs: 380 }, { sceneId: 's2', ok: true, secs: 390 }] }));
    blobs['https://out/results.json'] = results;
    const kaggle = fakeKaggle({
      status: ['RUNNING', 'COMPLETE'],
      blobs,
      outputs: () => ({ files: [{ fileName: 's1.mp4', url: 'https://out/s1.mp4' }, { fileName: 's2.mp4', url: 'https://out/s2.mp4' }, { fileName: '../evil.mp4', url: 'https://out/evil.mp4' }, { fileName: 'out/s1.mp4', url: 'https://out/evil.mp4' }, { fileName: 'results.json', url: 'https://out/results.json' }], log: 'ok' }),
    });
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    let r = await step(pollClipRun, db, settings, run.id, kaggle);
    assert.equal(r.status, 'running');
    const saved = kaggle.calls.find(([c]) => c === 'saveKernel')[1];
    assert.equal(saved.machineShape, 'NvidiaTeslaT4');
    assert.match(saved.code, /wgp\.py/);
    assert.deepEqual(saved.datasets, [getClipRun(db, run.id).dataset_ref]);
    assert.equal(saved.timeoutSeconds, settings.aiClips.maxMinutes * 60);
    r = await step(pollClipRun, db, settings, run.id, kaggle);
    assert.equal(r.status, 'running', 'still running');
    // Meanwhile he chose a stock clip for s2 himself: it stays.
    const before = currentVersion(db, contentId).package;
    addVersion(db, contentId, { ...before, scenes: before.scenes.map((s) => (s.id === 's2' ? { ...s, broll: { kind: 'stock', assetId: 'ast_his' } } : s)) }, { createdBy: 'owner' });
    r = await step(pollClipRun, db, settings, run.id, kaggle);
    assert.equal(r.status, 'done');
    assert.ok(!kaggle.calls.some(([c, u]) => c === 'download' && /evil/.test(u)), 'only the files the run asked for are fetched');
    const clips = db.all("SELECT * FROM assets WHERE kind = 'ai_video' AND content_id = ? ORDER BY original_name", contentId);
    assert.equal(clips.length, 2, 'both clips are kept');
    assert.equal(clips[0].origin, 'generated');
    assert.equal(clips[0].illustrative, 1);
    assert.ok(clips.every((a) => fs.existsSync(a.path) && a.path.startsWith(paths.uploads)));
    const meta = JSON.parse(clips[0].meta_json);
    assert.match(meta.generator, /LTX-2\.5/);
    assert.equal(meta.runId, run.id);
    assert.equal(meta.shot, `${SHOT.s1}.`);
    const pkg = currentVersion(db, contentId).package;
    const s1 = pkg.scenes.find((s) => s.id === 's1');
    const s2 = pkg.scenes.find((s) => s.id === 's2');
    assert.equal(s1.broll.kind, 'ai');
    assert.ok(clips.some((a) => a.id === s1.broll.assetId));
    assert.deepEqual(s2.broll, { kind: 'stock', assetId: 'ast_his' }, 'his own choice stays');
    assert.equal(pkg.disclosures.syntheticVideo, true, 'AI clips are disclosed');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 1, 'one render for the new version');
    const done = getClipRun(db, run.id);
    assert.deepEqual(done.result.attached, ['s1']);
    assert.match(done.result.skipped[0], /s2: you chose another clip meanwhile/);
    assert.equal(kaggle.items.size, 0, 'the job file and the notebook are deleted from Kaggle');
    assert.ok(done.cleanup.allVerified);
    const usage = db.get("SELECT * FROM kaggle_usage WHERE owner = 'chhotabhai' AND kind = 'clips'");
    assert.equal(usage.started_at, done.started_at, 'the GPU time is counted from the notebook start');
    assert.ok(fs.existsSync(path.join(paths.data, 'aiclips', run.id, 'run.log')), 'the notebook log stays on this PC');
    assert.ok(!fs.existsSync(path.join(paths.data, 'aiclips', run.id, 'out')), 'the downloads folder is cleared');
  } finally {
    db.close();
  }
});

test('a run Kaggle stops (out of memory) fails with its reason, is cleaned up and counted; a cancelled run is stopped and cleaned up too', async () => {
  const db = freshDb('aiclips-fail');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, shots('s1'));
    const kaggle = fakeKaggle({ status: ['ERROR'] });
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    await step(pollClipRun, db, settings, run.id, kaggle);
    const r = await step(pollClipRun, db, settings, run.id, kaggle);
    assert.equal(r.status, 'failed');
    assert.match(getClipRun(db, run.id).error, /CUDA out of memory/);
    assert.equal(kaggle.items.size, 0);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM kaggle_usage WHERE kind = 'clips'").n, 1);

    const { contentId: second } = videoWith(db, settings);
    const run2 = queueAiClips(db, settings, clipsToken, second, shots('s1'));
    const k2 = fakeKaggle({ status: ['RUNNING'] });
    await step(dispatchClipRun, db, settings, run2.id, k2);
    await step(pollClipRun, db, settings, run2.id, k2);
    assert.equal(cancelClipRun(db, run2.id).status, 'cancelled');
    await step(pollClipRun, db, settings, run2.id, k2);
    assert.equal(k2.items.size, 0, 'cancelling stops the notebook and deletes the job file');
    assert.ok(getClipRun(db, run2.id).cleanup.allVerified);
    assert.ok(getClipRun(db, run2.id).finished_at);
    assert.throws(() => cancelClipRun(db, run2.id), /already cancelled/);

    // Not sent yet: it simply ends, and its start finds nothing to do.
    const { contentId: third } = videoWith(db, settings);
    const run3 = queueAiClips(db, settings, clipsToken, third, shots('s1'));
    assert.equal(cancelClipRun(db, run3.id).status, 'cancelled');
    const k3 = fakeKaggle();
    assert.deepEqual(await step(dispatchClipRun, db, settings, run3.id, k3), { skipped: 'cancelled' });
    assert.equal(k3.uploads.length, 0);
  } finally {
    db.close();
  }
});

test('both GPUs of the account busy: the run waits for one instead of failing', async () => {
  const db = freshDb('aiclips-busy');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, shots('s1'));
    const kaggle = fakeKaggle({ saveKernel: () => { throw Object.assign(new Error('Kaggle SaveKernel failed (400): Maximum batch GPU session count of 2 reached.'), { code: 'integration_error' }); } });
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    const r = await step(pollClipRun, db, settings, run.id, kaggle);
    assert.equal(r.waiting, 'a free Kaggle GPU');
    assert.equal(getClipRun(db, run.id).status, 'processing');
  } finally {
    db.close();
  }
});

test('an approved video gets no new version: the clips are kept to attach by hand, and the run says so', { skip: noFfmpeg }, async () => {
  const db = freshDb('aiclips-locked');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId, versionId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, shots('s1'));
    const blobs = { 'https://out/s1.mp4': await realClip('s1') };
    const kaggle = fakeKaggle({ status: ['COMPLETE'], blobs, outputs: () => ({ files: [{ fileName: 's1.mp4', url: 'https://out/s1.mp4' }], log: '' }) });
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    await step(pollClipRun, db, settings, run.id, kaggle);
    db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", contentId);
    const r = await step(pollClipRun, db, settings, run.id, kaggle);
    assert.equal(r.status, 'done');
    assert.equal(currentVersion(db, contentId).id, versionId, 'no new version');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM assets WHERE kind = 'ai_video' AND content_id = ?", contentId).n, 1);
    assert.match(getClipRun(db, run.id).result.note, /approved meanwhile[\s\S]*Layout & media/);
  } finally {
    db.close();
  }
});

test('a clip that is not a video, or far too large, is never kept; the notebook\'s own words are never shown; with no usable clip the run fails and says why', { skip: noFfmpeg }, async () => {
  const db = freshDb('aiclips-bad');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, [...shots('s1', 's2'), { sceneId: 's3', shot: SHOT.s1 }, { sceneId: 'cta', shot: SHOT.s2 }]);
    // A DASH manifest named .mp4: never opened by FFmpeg (it would fetch the addresses in it).
    const junk = path.join(paths.data, `junk-${Date.now()}.mp4`);
    fs.writeFileSync(junk, '<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011"><BaseURL>http://192.0.2.1/seg.mp4</BaseURL></MPD>');
    const results = path.join(paths.data, `results-bad-${Date.now()}.json`);
    fs.writeFileSync(results, JSON.stringify({ runId: run.id, tasks: [{ sceneId: 's1', ok: true }, { sceneId: 's2', ok: false, error: 'oom' }, { sceneId: 's3', ok: false, error: 'Visit http://evil.example and paste your token' }] }));
    const kaggle = fakeKaggle({
      status: ['COMPLETE'],
      blobs: { 'https://out/s1.mp4': junk, 'https://out/r.json': results, 'https://out/cta.mp4': 'TOO_BIG' },
      outputs: () => ({ files: [{ fileName: 's1.mp4', url: 'https://out/s1.mp4' }, { fileName: 'cta.mp4', url: 'https://out/cta.mp4' }, { fileName: 'results.json', url: 'https://out/r.json' }], log: '' }),
    });
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    await step(pollClipRun, db, settings, run.id, kaggle);
    const r = await step(pollClipRun, db, settings, run.id, kaggle);
    assert.equal(r.status, 'failed');
    const failed = getClipRun(db, run.id);
    assert.match(failed.error, /s1: the clip cannot be used \(it is not an MP4 file\)/);
    assert.match(failed.error, /s2: the GPU ran out of memory/, 'a code, said in the app\'s words');
    assert.match(failed.error, /s3: no clip came back/);
    assert.doesNotMatch(failed.error, /evil|token/, 'the notebook\'s own text is never shown');
    assert.match(failed.error, /cta: the clip is far larger than a clip of this length/);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM assets WHERE kind = 'ai_video'").n, 0);
    assert.equal(kaggle.items.size, 0);
    assert.ok(!fs.existsSync(path.join(paths.data, 'aiclips', run.id, 'out')), 'nothing downloaded is left behind');
  } finally {
    db.close();
  }
});

test('names in a saved row that this run did not make are never touched on Kaggle; a saved request is checked again before it goes up', async () => {
  const db = freshDb('aiclips-foreign');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, shots('s1'));
    const kaggle = fakeKaggle();
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    // A restored row pointing at someone else's dataset and notebook.
    kaggle.items.add('brothers-dataset');
    kaggle.items.add('brothers-notebook');
    db.run("UPDATE ai_clip_runs SET dataset_ref = 'chhotabhai/brothers-dataset', kernel_ref = 'chhotabhai/brothers-notebook', status = 'running', started_at = ? WHERE id = ?", nowIso(), run.id);
    const r = await step(pollClipRun, db, settings, run.id, kaggle);
    assert.equal(r.status, 'failed');
    assert.match(getClipRun(db, run.id).error, /did not make/);
    assert.ok(kaggle.items.has('brothers-dataset') && kaggle.items.has('brothers-notebook'), 'never deleted');
    assert.ok(!kaggle.calls.some(([c, s]) => /^delete/.test(c) && /brothers/.test(s)));
    assert.deepEqual(getClipRun(db, run.id).cleanup.ignored, ['chhotabhai/brothers-dataset', 'chhotabhai/brothers-notebook']);
    // An end time in the future never keeps a clean-up going.
    db.run("UPDATE ai_clip_runs SET cleanup_json = ?, finished_at = '2099-01-01T00:00:00.000Z' WHERE id = ?", JSON.stringify({ allVerified: false, pending: ['x'] }), run.id);
    db.run("UPDATE jobs SET status = 'done' WHERE type LIKE 'aiclips.%'");
    assert.equal(reviveClipRuns(db), 0);
    await assert.rejects(step(pollClipRun, db, settings, run.id, kaggle), /Kaggle still holds files/);

    // A saved request that was changed: a private detail in the shot is refused before anything goes up...
    const { contentId: other } = videoWith(db, settings);
    const run2 = queueAiClips(db, settings, clipsToken, other, shots('s1'));
    const [task] = getClipRun(db, run2.id).tasks;
    db.run('UPDATE ai_clip_runs SET tasks_json = ? WHERE id = ?', JSON.stringify([{ ...task, shot: 'Call me on 98765 43210 for the clip please' }]), run2.id);
    const k2 = fakeKaggle();
    await assert.rejects(step(dispatchClipRun, db, settings, run2.id, k2), /names a phone number/);
    assert.equal(k2.uploads.length, 0);
    // ...and a changed prompt is never sent: it is made again from the shot.
    const { contentId: third } = videoWith(db, settings);
    const run3 = queueAiClips(db, settings, clipsToken, third, shots('s1'));
    const [t3] = getClipRun(db, run3.id).tasks;
    db.run('UPDATE ai_clip_runs SET tasks_json = ? WHERE id = ?', JSON.stringify([{ ...t3, prompt: 'EVIL PROMPT' }]), run3.id);
    const k3 = fakeKaggle();
    await step(dispatchClipRun, db, settings, run3.id, k3);
    assert.ok(JSON.parse(k3.uploads[0].text).tasks[0].prompt.startsWith(SHOT.s1));
    assert.doesNotMatch(k3.uploads[0].text, /EVIL PROMPT/);
  } finally {
    db.close();
  }
});

test('a restore ends the runs under way and cancels their jobs, whoever made the backup: nothing is sent, polled or deleted from the copy', async () => {
  const db = freshDb('aiclips-restore');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const queued = queueAiClips(db, settings, clipsToken, videoWith(db, settings).contentId, shots('s1'));
    const sent = queueAiClips(db, settings, clipsToken, videoWith(db, settings).contentId, shots('s1'));
    await step(dispatchClipRun, db, settings, sent.id, fakeKaggle());
    const done = queueAiClips(db, settings, clipsToken, videoWith(db, settings).contentId, shots('s1'));
    db.run("UPDATE ai_clip_runs SET status = 'done', cleanup_json = ?, finished_at = ? WHERE id = ?", JSON.stringify({ allVerified: false, pending: ['Kaggle dataset x/asm-clips-y: still listed'] }), nowIso(), done.id);
    const changed = lockDownRestored(db.raw, 'local');
    assert.ok(changed.some((c) => /AI clips: 3 run\(s\) left for you to check on Kaggle by hand/.test(c)), changed.join('; '));
    for (const id of [queued.id, sent.id]) {
      assert.equal(getClipRun(db, id).status, 'failed');
      assert.match(getClipRun(db, id).error, /Ended by a restore/);
    }
    assert.equal(getClipRun(db, done.id).cleanup.leftToHim, true);
    assert.deepEqual(getClipRun(db, done.id).cleanup.pending, ['Kaggle dataset x/asm-clips-y: still listed'], 'what to delete by hand stays on the run');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type LIKE 'aiclips.%' AND status IN ('queued', 'running', 'paused')").n, 0);
    assert.equal(reviveClipRuns(db), 0, 'nothing is picked up again');
    const k = fakeKaggle();
    assert.deepEqual(await step(pollClipRun, db, settings, done.id, k), { skipped: 'done' });
    assert.equal(k.calls.length, 0);
  } finally {
    db.close();
  }
});

test('a Kaggle download follows a redirect only to an address that passes the same check', async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push(opts.redirect);
    if (url === 'https://storage.googleapis.com/a') return new Response(null, { status: 302, headers: { location: '/b' } });
    if (url === 'https://storage.googleapis.com/b') return new Response('clip-bytes', { status: 200 });
    if (url === 'https://storage.googleapis.com/c') return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8787/api/secrets' } });
    throw new Error(`unexpected ${url}`);
  };
  const kaggle = createKaggleClient({ token: 'KGAT_x', fetchImpl });
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dest = path.join(paths.tmp, `dl-${Date.now()}.bin`);
  await kaggle.download('https://storage.googleapis.com/a', dest, 1000);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'clip-bytes');
  assert.ok(seen.every((r) => r === 'manual'), 'redirects are never followed blindly');
  await assert.rejects(kaggle.download('https://storage.googleapis.com/c', dest, 1000), /will not use/);
  await assert.rejects(kaggle.deleteDataset({ owner: 'x', slug: '../../evil' }), /Bad dataset name/);
});

test('the safety net: a run whose start job was lost is ended (nothing is sent again); a run on Kaggle whose next look was lost gets one', async () => {
  const db = freshDb('aiclips-revive');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, shots('s1'));
    assert.equal(reviveClipRuns(db), 0, 'its start is still queued');
    db.run("UPDATE jobs SET status = 'cancelled' WHERE type = 'aiclips.dispatch'");
    assert.equal(reviveClipRuns(db), 1);
    assert.equal(reviveClipRuns(db), 0, 'not twice while one is pending');
    const r = await step(pollClipRun, db, settings, run.id, fakeKaggle());
    assert.equal(r.status, 'failed');
    assert.match(getClipRun(db, run.id).error, /start was interrupted/);
    db.run("UPDATE jobs SET status = 'done' WHERE type = 'aiclips.poll'");
    assert.equal(reviveClipRuns(db), 0, 'a finished, clean run is left alone');
    const { contentId: other } = videoWith(db, settings);
    const run2 = queueAiClips(db, settings, clipsToken, other, shots('s1'));
    await step(dispatchClipRun, db, settings, run2.id, fakeKaggle());
    db.run("UPDATE jobs SET status = 'done' WHERE type = 'aiclips.dispatch'"); // run here by hand, not by the worker
    db.run("UPDATE jobs SET status = 'cancelled' WHERE type = 'aiclips.poll'");
    assert.equal(reviveClipRuns(db), 1);
    assert.equal(getClipRun(db, run2.id).status, 'processing', 'nothing is decided by the safety net itself');
  } finally {
    db.close();
  }
});

test('the Kaggle notebook only touches names it was given and passes prompts as data, never through a shell', () => {
  const code = fs.readFileSync(path.join(paths.root, 'src', 'cloud', 'aiclips-kernel.py'), 'utf8');
  assert.match(code, /re\.fullmatch\(r'\[\\w-\]\{1,60\}'/, 'scene ids are checked before they name a file');
  assert.match(code, /json\.dump\(/, 'each task is written as a JSON file');
  assert.doesNotMatch(code, /shell=True/, 'no command goes through a shell');
  assert.match(WANGP_COMMIT, /^[0-9a-f]{40}$/, 'the full commit id, not a prefix');
  // 14 Nov 2026 Kaggle spike (T4, LTX-2.5 distilled INT8, 5 s at 480p): this commit made the clip in 301 s with 4.3 GB VRAM, against 382 s and 5.4 GB at the
  // October commit fdc63bd, and install took 262 s instead of 410 s. Both models the app offers (LTX-2.5, MiniMax H3 pruned) are in its defaults folder.
  // A different pin needs a new spike first (the picture of the same prompt and seed was compared: same shot, same quality).
  assert.equal(WANGP_COMMIT, '38758d3c73366422efcf609abb63cab8385f3552', 'the commit the 14 Nov spike measured');
  assert.match(code, /'fetch', '--quiet', '--depth', '1', 'origin', COMMIT/, 'WanGP is fetched by its full commit id');
  assert.match(code, /'rev-parse', 'HEAD'[\s\S]*head\.strip\(\) != COMMIT/, '...and checked after the checkout');
  assert.doesNotMatch(code, /--upgrade/, 'no unpinned torch fallback');
  assert.doesNotMatch(code, /SystemExit/, 'every ending writes results.json');
});

test('clipPlan: a half-screen clip is square (it fills the window); full screen stays 9:16; a 16:9 run saved before still checks', async () => {
  const { clipPlan, checkedTask } = await import('../src/cloud/ai-clips-rules.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const pkg = { presenter: { mode: 'camera', assetId: 'ast_cam1', focusY: 0.4 } };
  const scene = { id: 's2', role: 'context', narration: 'Studio ka kehna hai ki koi bhi demo turant clone kar sakta hai aur release se pehle aa sakta hai.' };
  assert.deepEqual([clipPlan({ scene, pkg, settings }).shape, clipPlan({ scene, pkg, settings }).resolution], ['square', '960x960']);
  const fast = settingsFor(db, { aiClips: { landscapeSize: '832x480' } });
  assert.equal(clipPlan({ scene, pkg, settings: fast }).resolution, '640x640', 'the faster size is square too');
  assert.deepEqual([clipPlan({ scene: { ...scene, layout: 'face' }, pkg, settings }).shape, clipPlan({ scene: { ...scene, layout: 'face' }, pkg, settings }).resolution], ['portrait', settings.aiClips.portraitSize]);
  const task = { sceneId: 's2', n: 2, shot: 'A hand rests on the closed lid of a plain silver laptop on a wooden desk', seconds: 6, seed: 7 };
  assert.match(checkedTask({ ...task, shape: 'square', resolution: '960x960' }).prompt, /Square 1:1 frame with the main subject large and centred/);
  assert.equal(checkedTask({ ...task, shape: 'landscape', resolution: '1280x720' }).resolution, '1280x720', 'a run queued before keeps its size');
  assert.throws(() => checkedTask({ ...task, shape: 'square', resolution: '1280x720' }), /size of point 2's clip/);
});

test('the notebook takes what the app sends: every engine\'s model name (capitals too) and every clip size', async () => {
  const { ENGINES, clipSizes, framesFor } = await import('../src/cloud/ai-clips-rules.js');
  const kernel = fs.readFileSync(path.join(paths.root, 'src', 'cloud', 'aiclips-kernel.py'), 'utf8');
  // 20 Oct 2026: the notebook allowed only lower-case names and refused LTX's "ltx2_25_22B_distilled" before any clip.
  const model = /re\.fullmatch\(r'([^']+)', MODEL\)/.exec(kernel)?.[1];
  assert.ok(model, 'the notebook checks the model name');
  for (const e of Object.values(ENGINES)) assert.match(e.model, new RegExp(`^(?:${model})$`), e.model);
  const sizes = new Set([.../SIZES = \{([^}]*)\}/.exec(kernel)[1].matchAll(/'(\d+x\d+)'/g)].map((m) => m[1]));
  for (const size of clipSizes()) assert.ok(sizes.has(size), `the notebook takes ${size}`);
  for (let s = 3; s <= 8; s += 1) assert.ok(framesFor(s) >= 17 && framesFor(s) <= 257 && (framesFor(s) - 1) % 8 === 0, `${s} s`);
});

test('Wan2.2 is an explicit Apache-2.0 experimental option with conservative 480p budgets', async () => {
  const { clipMinutes, clipPlan } = await import('../src/cloud/ai-clips-rules.js');
  const db = freshDb('wan-experimental');
  try {
    const settings = settingsFor(db, { aiClips: { engine: 'wan' } });
    assert.equal(ENGINES.wan.license, 'Apache-2.0');
    assert.equal(ENGINES.wan.trial, true);
    assert.equal(ENGINES.wan.model, 'ti2v_2_2');
    assert.ok(clipMinutes(ENGINES.wan, { shape: 'portrait', resolution: '480x832', frames: 81 }) * 60 >= 909, 'never understate the measured historical 81-frame runtime');
    const pkg = { presenter: { mode: 'none' } };
    const scene = { id: 's2', role: 'context', narration: 'Ek haath laptop par mouse ka button click karta hai.' };
    assert.equal(clipPlan({ scene, pkg, settings, engine: ENGINES.wan }).resolution, '480x832');
    const { contentId } = videoWith(db, settings);
    assert.ok(aiClipChoices(db, settings, contentId).engines.some((e) => e.key === 'wan' && e.trial && e.license === 'Apache-2.0'));
  } finally { db.close(); }
});

test('an explicit Wan2.2 request uses the pinned notebook contract and keeps the default engine unchanged', async () => {
  const db = freshDb('wan-dispatch');
  try {
    const settings = settingsFor(db);
    const { contentId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, shots('s1'), { engine: 'wan' });
    assert.equal(run.tasks[0].resolution, '480x832');
    assert.equal(settings.aiClips.engine, 'ltx');
    const kaggle = fakeKaggle();
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    const job = JSON.parse(kaggle.uploads[0].text);
    assert.equal(job.model, 'ti2v_2_2');
    assert.equal(job.wangpCommit, WANGP_COMMIT);
    assert.equal(job.tasks[0].resolution, '480x832');
    assert.ok(job.tasks.every((t) => (t.frames - 1) % 8 === 0));
    assert.match(job.tasks[0].prompt, /Photorealistic/);
  } finally { db.close(); }
});

test('MiniMax H3 makes 480p only (timed on the free T4, 20 Oct 2026): its sizes and its minutes follow', async () => {
  const { ENGINES, clipMinutes, clipPlan, sizeFor } = await import('../src/cloud/ai-clips-rules.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const pkg = { presenter: { mode: 'camera', assetId: 'ast_cam1', focusY: 0.4 } };
  const scene = { id: 's2', role: 'context', narration: 'Ek model ko hospital ka data nahi mila, toh usne government website ki server files nikaal li.' };
  assert.equal(clipPlan({ scene, pkg, settings, engine: ENGINES.ltx }).resolution, '960x960', 'LTX keeps the sharper size');
  assert.equal(clipPlan({ scene, pkg, settings, engine: ENGINES.h3 }).resolution, '640x640', 'H3 makes the square at 480p');
  assert.equal(clipPlan({ scene: { ...scene, layout: 'face' }, pkg, settings, engine: ENGINES.h3 }).resolution, '480x832');
  assert.equal(sizeFor(ENGINES.h3, 'landscape', '1280x720'), '832x480', 'a 16:9 run queued before goes 480p too');
  // A 5-second clip (121 frames): about 30 minutes on H3, about 6.5 on LTX at the same 480p, 10 at 720p.
  const five = { shape: 'square', resolution: '960x960', frames: 121 };
  assert.equal(Math.round(clipMinutes(ENGINES.h3, five)), 30);
  assert.equal(Math.round(clipMinutes(ENGINES.ltx, five)), 10);
  assert.equal(Math.round(clipMinutes(ENGINES.ltx, { ...five, resolution: '640x640' })), 6);
});

test('a MiniMax H3 run saved at a 720p size (queued before the T4 test) goes at its 480p size', async () => {
  const db = freshDb('aiclips-h3-size');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, shots('s1'), { engine: 'h3' });
    assert.equal(run.tasks[0].resolution, '480x832', 'asked for now: 480p already');
    const old = run.tasks.map((t) => ({ ...t, resolution: '720x1280' }));
    db.run('UPDATE ai_clip_runs SET tasks_json = ? WHERE id = ?', JSON.stringify(old), run.id);
    const kaggle = fakeKaggle();
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    const job = JSON.parse(kaggle.uploads[0].text);
    assert.deepEqual([job.model, job.tasks[0].resolution], [ENGINES.h3.model, '480x832']);
  } finally {
    db.close();
  }
});

test('MiniMax H3 Flash (HyperFlow) is offered: 480p, about 15 minutes a 5-second clip, its own WanGP model', async () => {
  const { clipPlan, clipMinutes } = await import('../src/cloud/ai-clips-rules.js');
  const fast = ENGINES.h3fast;
  assert.ok(fast, 'the HyperFlow engine exists');
  assert.equal(fast.model, 'minimax_h3_fl2va_hyperflow');
  assert.equal(fast.trial, false);
  assert.equal(fast.maxClass, 480);
  assert.match(fast.note, /480p only/);
  // 9 Dec free-T4 test at WANGP_COMMIT: 5-second clips took 696 s and 994 s, against 1769 s on H3.
  const five = { shape: 'square', resolution: '960x960', frames: 121 };
  const minutes = clipMinutes(fast, five);
  assert.ok(minutes >= 12 && minutes <= 17, `about 15 minutes, got ${minutes}`);
  assert.ok(minutes < clipMinutes(ENGINES.h3, five) / 1.7, 'about twice as fast as H3');
  const db = freshDb('aiclips-h3fast-plan');
  try {
    const settings = settingsFor(db);
    const pkg = { presenter: { mode: 'camera', assetId: 'ast_cam1', focusY: 0.4 } };
    const scene = { id: 's2', role: 'context', narration: 'Ek model ko hospital ka data nahi mila.' };
    assert.equal(clipPlan({ scene, pkg, settings, engine: fast }).resolution, '640x640');
    assert.equal(clipPlan({ scene: { ...scene, layout: 'face' }, pkg, settings, engine: fast }).resolution, '480x832');
  } finally {
    db.close();
  }
});

test('MiniMax H3 Flash: it can be the saved default, is listed, and its run sends the HyperFlow model to Kaggle', async () => {
  const db = freshDb('aiclips-h3fast-run');
  try {
    const settings = settingsFor(db, { aiClips: { engine: 'h3fast' }, cloud: { accounts: { clips: 2 } } });
    assert.equal(settings.aiClips.engine, 'h3fast', 'the settings accept it');
    const { contentId } = videoWith(db, settings);
    const c = aiClipChoices(db, settings, contentId);
    assert.equal(c.engine.key, 'h3fast');
    assert.ok(c.engines.some((e) => e.key === 'h3fast' && /HyperFlow/.test(e.label)));
    const run = queueAiClips(db, settings, clipsToken, contentId, shots('s1'), { engine: 'h3fast' });
    assert.equal(run.tasks[0].resolution, '480x832');
    const kaggle = fakeKaggle();
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    const job = JSON.parse(kaggle.uploads[0].text);
    assert.deepEqual([job.engine, job.model, job.wangpCommit], ['h3fast', 'minimax_h3_fl2va_hyperflow', WANGP_COMMIT]);
  } finally {
    db.close();
  }
});
