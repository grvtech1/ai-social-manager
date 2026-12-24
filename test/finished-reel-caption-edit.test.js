// A finished reel (made outside the app's own render) whose caption, title or hashtags he edits keeps its video: the new version gets
// the same file, as a metadata-only edit of the app's own videos does; a saved edit of its picture or sound is refused instead of
// replacing it. The real route and the real content.render handler, no FFmpeg.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addVersion } from '../src/content/store.js';
import { getEditorDraft, restoreEditorVersion } from '../src/content/edit-drafts.js';
import { REFUSAL } from '../src/content/edit-propose/policy.js';
import { finishedReelOf } from '../src/content/finished-reel.js';
import { pruneRenders } from '../src/ops/prune.js';
import { MAKERS, animated, appRender, approveAndSchedule, asFiled, current, fileRender, finishedReel, rendersOf, runRenderJob, serve, stored, video, withNarration, withWords } from './finished-reel-fixture.js';

const COPIED = ['dir', 'video_path', 'video_sha256', 'cover_path', 'srt_path', 'duration_s', 'timings_json', 'tts_provider', 'assets_json', 'fingerprint'];
const jobs = (w, type) => w.db.get('SELECT COUNT(*) AS n FROM jobs WHERE type LIKE ?', type).n;
const restore = (w, versionId) => restoreEditorVersion(w.db, w.settings(), w.id, getEditorDraft(w.db, w.id).rev, versionId);
/** The video file the current version has, after its render job. */
const fileNow = async (w, options) => { assert.equal((await runRenderJob(w, options)).reused, true); return rendersOf(w, current(w).id).at(-1).video_path; };
for (const maker of MAKERS) {
  test(`${maker}: a caption edit gives the new version the finished video, on this PC`, async (t) => {
    const w = finishedReel(maker);
    const { put } = await serve(t, w);
    const saved = await put(withWords(w.v1.package, 'New'));
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    const r = await runRenderJob(w);
    assert.equal(r.reused, true);
    const v2 = current(w);
    assert.equal(v2.created_by, 'user');
    const [copy, ...more] = rendersOf(w, v2.id);
    assert.equal(more.length, 0, 'no second render');
    assert.equal(copy.reused_from, w.reel.id);
    for (const key of COPIED) assert.equal(copy[key], w.reel[key], key);
    assert.ok(JSON.parse(copy.timings_json).imported, 'still marked as a finished file');
  });

  test(`${maker}: with cloud rendering on, a caption edit is not sent to the cloud`, async (t) => {
    const w = finishedReel(maker, { patch: { production: { voice: { provider: 'piper' } }, cloud: { enabled: true } } });
    const { put } = await serve(t, w);
    await put(withWords(w.v1.package, 'New'));
    const r = await runRenderJob(w, { cloud: true });
    assert.equal(r.cloud, undefined, 'not queued for the cloud');
    assert.equal(r.reused, true);
    assert.equal(w.db.get('SELECT COUNT(*) AS n FROM cloud_batches').n, 0);
  });

  test(`${maker}: a finished reel is never held for a recording, whatever voice Setup has`, async (t) => {
    const w = finishedReel(maker, { patch: { production: { voice: { provider: 'upload' } } } });
    const { put, detail } = await serve(t, w);
    const saved = await put(withWords(w.v1.package, 'New'));
    assert.equal(saved.json.data.waitingFor, null);
    assert.equal((await runRenderJob(w)).reused, true);
    assert.equal((await detail()).json.data.recordingNeeded, null);
  });
}

for (const between of [true, false]) {
  test(`two caption edits in a row keep the finished video (${between ? 'each with its render job' : 'the second before the first job ran'})`, async (t) => {
    const w = finishedReel('import');
    const { put } = await serve(t, w);
    await put(withWords(w.v1.package, 'First'));
    if (between) assert.equal((await runRenderJob(w)).reused, true);
    assert.equal((await put(withWords(current(w).package, 'Second'))).status, 200);
    assert.equal((await runRenderJob(w)).reused, true);
    assert.equal(rendersOf(w, current(w).id)[0].video_path, w.reel.video_path);
  });
}

test('Setup changed between the import and the edit: the finished video is kept', async (t) => {
  const w = finishedReel('reels.render');
  const { put } = await serve(t, w);
  const { production } = w.settings();
  w.setup({ production: { captions: { fontSize: production.captions.fontSize - 2 }, progressBar: !production.progressBar, voice: { provider: 'kokoro' } }, brand: { name: 'Another name' } });
  await put(withWords(w.v1.package, 'New'));
  assert.equal((await runRenderJob(w)).reused, true);
});

test('two imports of one script are two videos: each version keeps, and gets back, its own', async (t) => {
  const w = finishedReel('import');
  const v2 = addVersion(w.db, w.id, w.v1.package, { createdBy: 'import' });
  const b = fileRender(w.db, { contentId: w.id, versionId: v2.id, pkg: v2.package, finished: 'import' });
  const { put } = await serve(t, w);
  await put(withWords(v2.package, 'New'));
  assert.equal(await fileNow(w), b.video_path, 'the second import, edited');
  restore(w, w.v1.id);
  assert.equal(await fileNow(w), w.reel.video_path, 'the first import, restored');
  await put(withWords(current(w).package, 'Newer'));
  assert.equal(await fileNow(w), w.reel.video_path, 'and edited after that');
});

test('an app render he asked for on the finished reel stands in for it from then on', async (t) => {
  const w = finishedReel('import');
  const own = appRender(w);
  const { put } = await serve(t, w);
  await put(withWords(w.v1.package, 'New'));
  assert.equal(await fileNow(w), own.video_path);
  assert.equal((await put(withNarration(current(w).package, 'Another line.'))).status, 200, 'an app video is edited as before');
});

test('a voice recorded while the reel was locked, or a late cloud render on an older version, changes nothing for a caption edit', async (t) => {
  const w = finishedReel('import');
  const { put } = await serve(t, w);
  await put(withWords(w.v1.package, 'New'));
  assert.equal(await fileNow(w), w.reel.video_path);
  w.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_voice', 'audio_narration', 'voice.wav', 'voice.wav', 'abc', 'recorded', 'owned', ?, ?)", w.id, new Date().toISOString());
  fileRender(w.db, { contentId: w.id, versionId: w.v1.id, pkg: w.v1.package, fingerprint: 'late cloud render' });
  assert.equal((await put(withWords(current(w).package, 'Newer'))).status, 200);
  assert.equal(await fileNow(w), w.reel.video_path);
});

test('the words changed again while the job waits: the reel its job names is still the one copied; a new script is not given it', async (t) => {
  const w = finishedReel('import');
  const { put } = await serve(t, w);
  await put(withWords(w.v1.package, 'New'));
  addVersion(w.db, w.id, withWords(w.v1.package, 'Comment line'), { createdBy: 'auto-dm' });
  assert.equal(await fileNow(w), w.reel.video_path);
  await put(withWords(w.v1.package, 'Newer'));
  addVersion(w.db, w.id, withNarration(w.v1.package, 'A new script.'), { createdBy: 'ai' });
  await assert.rejects(runRenderJob(w), { code: 'missing_requirement' }, 'the new script is rendered as before');
});

test('a label for AI-made pictures can be added to a finished reel; taking one away is refused', async (t) => {
  const w = finishedReel('import');
  const label = (pkg, on) => ({ ...pkg, disclosures: { ...pkg.disclosures, aiGeneratedVisuals: on } });
  const { put } = await serve(t, w);
  assert.equal((await put(label(w.v1.package, true))).status, 200);
  assert.equal(await fileNow(w), w.reel.video_path);
  assert.equal(current(w).package.disclosures.aiGeneratedVisuals, true);
  const off = await put(label(current(w).package, false));
  assert.deepEqual([off.status, off.json.error.message], [409, 'The AI label stays on once it is set.']);
  const both = await put(withNarration(label(current(w).package, false), 'Another line.'));
  assert.equal(both.json.error.message, REFUSAL.baked, 'a new picture or sound is still named first');
});

test('an animated finished reel keeps its video too; an animated video without one is skipped as before', async (t) => {
  const w = finishedReel('reels.render', { change: (pkg) => animated(asFiled(pkg)) });
  await (await serve(t, w)).put(withWords(w.v1.package, 'New'));
  assert.equal((await runRenderJob(w)).reused, true);
  const other = video('template', { change: animated });
  await (await serve(t, other)).put(withWords(other.v1.package, 'New'));
  assert.deepEqual(await runRenderJob(other), { skipped: 'animated' });
});

test('a caption edit takes his OK back and stops the scheduled post, as for any video; the kept video is checked again', async (t) => {
  const w = finishedReel('import');
  approveAndSchedule(w);
  const { put } = await serve(t, w);
  assert.equal((await put(withWords(w.v1.package, 'New'))).status, 200);
  const { renderId } = await runRenderJob(w);
  assert.deepEqual({ ...w.db.get('SELECT state, approved_version_id FROM content_items WHERE id = ?', w.id) }, { state: 'rendered', approved_version_id: null });
  assert.ok(w.db.get("SELECT revoked_at FROM approvals WHERE id = 'apr_1'").revoked_at);
  assert.equal(w.db.get("SELECT state FROM posts WHERE id = 'pst_1'").state, 'cancelled');
  assert.ok(w.db.get("SELECT id FROM jobs WHERE type = 'content.qc' AND idempotency_key = ?", `qc:${renderId}`));
  assert.equal(jobs(w, 'publish.%'), 0);
});

const PIXELS = {
  'a spoken line': (pkg) => withNarration(pkg, 'Another line is spoken here now.'),
  'a card': (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s, i) => (i === 1 ? { ...s, visual: { type: 'title', headline: 'Another card' } } : s)) }),
  'the caption style of this video': (pkg) => ({ ...pkg, editSettings: { captions: { fontSize: 60 } } }),
  'the card style': (pkg) => ({ ...pkg, cardStyle: 'neo' }),
  'the words on the cover': (pkg) => ({ ...pkg, cover: { text: 'Another cover' } }),
  'the voice picks': (pkg) => ({ ...pkg, voice: { engine: 'indicf5', pickedSeeds: [{ unitId: 'u1', seed: 2 }] } }),
  'the takes': (pkg) => ({ ...pkg, takePlan: { madeAt: '2026-01-01T00:00:00.000Z', by: 'owner', points: [], speed: 1.03 } }),
};
for (const [what, change] of Object.entries(PIXELS)) {
  test(`a saved edit of ${what} does not replace a finished reel: refused, and nothing changes`, async (t) => {
    const w = finishedReel('import');
    approveAndSchedule(w);
    const { put } = await serve(t, w);
    const before = stored(w);
    const saved = await put(change(w.v1.package));
    assert.equal(saved.status, 409);
    assert.equal(saved.json.error.message, REFUSAL.baked);
    assert.equal(stored(w), before, 'his OK, the scheduled post, the version and the jobs stay');
  });
}

test('the refusal holds after a caption edit too, before and after its render job', async (t) => {
  const w = finishedReel('import');
  const { put } = await serve(t, w);
  await put(withWords(w.v1.package, 'New'));
  assert.equal((await put(withNarration(current(w).package, 'Another line.'))).status, 409);
  await runRenderJob(w);
  assert.equal((await put(withNarration(current(w).package, 'Another line.'))).status, 409);
});

test('a caption edit of a finished reel whose file is gone is refused, never answered with an app render', async (t) => {
  const w = finishedReel('import');
  fs.rmSync(w.reel.video_path);
  const { put } = await serve(t, w);
  const saved = await put(withWords(w.v1.package, 'New'));
  assert.equal(saved.status, 409);
  assert.match(saved.json.error.message, /file is missing/);
  assert.equal(current(w).id, w.v1.id);
});

test('the file goes between the save and the job: the job says so, and neither this PC nor the cloud makes another video', async (t) => {
  for (const cloud of [false, true]) {
    const w = finishedReel('import', { patch: { production: { voice: { provider: 'piper' } }, cloud: { enabled: cloud } } });
    const { put } = await serve(t, w);
    await put(withWords(w.v1.package, 'New'));
    fs.rmSync(w.reel.video_path);
    await assert.rejects(runRenderJob(w, { cloud }), { code: 'conflict', message: /file is missing/ });
    assert.equal(rendersOf(w, current(w).id).length, 0);
    assert.equal(w.db.get('SELECT COUNT(*) AS n FROM cloud_batches').n, 0);
    assert.match((await put(withWords(w.v1.package, 'Newer'))).json.error.message, /file is missing/, 'still a finished reel');
  }
});

test('the clean-up of old renders keeps the file a waiting job will copy', async (t) => {
  const w = finishedReel('import');
  const { put } = await serve(t, w);
  await put(withWords(w.v1.package, 'New'));
  pruneRenders(w.db, { olderThanDays: 1, now: new Date(Date.now() + 40 * 86_400_000) });
  assert.ok(fs.existsSync(w.reel.video_path));
  assert.equal(await fileNow(w), w.reel.video_path);
});

test('a finished version whose render was cleaned up is not restored as an app video', () => {
  const w = finishedReel('import');
  addVersion(w.db, w.id, withNarration(w.v1.package, 'The app says another line.'), { createdBy: 'owner' });
  pruneRenders(w.db, { olderThanDays: 1, now: new Date(Date.now() + 40 * 86_400_000) });
  assert.equal(fs.existsSync(w.reel.video_path), false);
  assert.throws(() => restore(w, w.v1.id), /file is missing/);
});

test('a restored finished version gets its finished video back; any other restore is previewed as before', () => {
  const w = finishedReel('import');
  const v2 = addVersion(w.db, w.id, withNarration(w.v1.package, 'The app says another line.'), { createdBy: 'owner' });
  appRender(w);
  assert.equal(restore(w, w.v1.id).job.type, 'content.render');
  assert.equal(finishedReelOf(w.db, current(w).id).id, w.reel.id);
  w.db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'content.render'");
  assert.equal(restore(w, v2.id).job.type, 'content.preview');
});

test("the app's own video: a caption edit reuses its render, a script edit is saved and rendered, and a waiting video still waits", async (t) => {
  const w = video('template');
  const own = appRender(w);
  const { put } = await serve(t, w);
  await put(withWords(w.v1.package, 'New'));
  assert.equal((await runRenderJob(w)).reused, true);
  assert.equal(rendersOf(w, current(w).id)[0].reused_from, own.id);
  assert.equal((await put(withNarration(w.v1.package, 'Another line.'))).status, 200);
  await assert.rejects(runRenderJob(w), { code: 'missing_requirement' });
  w.setup({ production: { voice: { provider: 'upload' } } });
  assert.equal((await put(withWords(w.v1.package, 'Newer'))).json.data.waitingFor, 'your voice recording');
});
