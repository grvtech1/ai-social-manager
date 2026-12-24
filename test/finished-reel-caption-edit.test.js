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
import { canReuseRender, reusableFinishedRender } from '../src/media/render.js';
import { MAKERS, animated, appRender, current, fileRender, finishedReel, rendersOf, runRenderJob, serve, video, withNarration, withWords } from './finished-reel-fixture.js';

const COPIED = ['dir', 'video_path', 'video_sha256', 'cover_path', 'srt_path', 'duration_s', 'timings_json', 'tts_provider', 'assets_json', 'fingerprint'];
const jobs = (w, type) => w.db.get('SELECT COUNT(*) AS n FROM jobs WHERE type LIKE ?', type).n;
const approveNow = (w) => w.db.run("UPDATE content_items SET state = 'approved', approved_version_id = ? WHERE id = ?", w.v1.id, w.id);
const approvedVersion = (w) => w.db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', w.id).v;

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

test('a newer finished reel of the same script is the one that is kept; with its file gone the older one does not come back', async (t) => {
  const w = finishedReel('import');
  const v2 = addVersion(w.db, w.id, w.v1.package, { createdBy: 'import' });
  const newer = fileRender(w.db, { contentId: w.id, versionId: v2.id, pkg: v2.package, finished: 'import' });
  const { put } = await serve(t, w);
  await put(withWords(v2.package, 'New'));
  assert.equal((await runRenderJob(w)).reused, true);
  assert.equal(rendersOf(w, current(w).id)[0].video_path, newer.video_path);
  fs.rmSync(newer.video_path);
  assert.equal(canReuseRender(w.db, w.settings(), w.id), false);
});

test('an app render he asked for on the finished reel stands in for it from then on, also after a change in Setup', () => {
  const w = finishedReel('import');
  appRender(w);
  addVersion(w.db, w.id, withWords(w.v1.package, 'New'), { createdBy: 'user' });
  assert.equal(reusableFinishedRender(w.db, w.settings(), w.id), null, 'not the older reel');
  assert.equal(canReuseRender(w.db, w.settings(), w.id), true, 'his own render, as before');
  w.setup({ brand: { name: 'Another name' } });
  assert.equal(canReuseRender(w.db, w.settings(), w.id), false);
});

test('a missing video file is not reusable', () => {
  const w = finishedReel('import');
  addVersion(w.db, w.id, withWords(w.v1.package, 'New'), { createdBy: 'user' });
  assert.equal(canReuseRender(w.db, w.settings(), w.id), true);
  fs.rmSync(w.reel.video_path);
  assert.equal(canReuseRender(w.db, w.settings(), w.id), false);
});

test('a voice recording added after the finished reel is a new sound: the reel is not kept', () => {
  const w = finishedReel('import');
  const at = new Date(Date.parse(w.reel.created_at) + 1).toISOString();
  w.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_voice', 'audio_narration', 'voice.wav', 'voice.wav', 'abc', 'recorded', 'owned', ?, ?)", w.id, at);
  addVersion(w.db, w.id, withWords(w.v1.package, 'New'), { createdBy: 'owner' });
  assert.equal(canReuseRender(w.db, w.settings(), w.id), false);
});

test('an animated finished reel keeps its video too; an animated video without one is skipped as before', async (t) => {
  const w = finishedReel('reels.render', { change: animated });
  await (await serve(t, w)).put(withWords(w.v1.package, 'New'));
  assert.equal((await runRenderJob(w)).reused, true);
  const other = video('template', { change: animated });
  await (await serve(t, other)).put(withWords(other.v1.package, 'New'));
  assert.deepEqual(await runRenderJob(other), { skipped: 'animated' });
});

test('the kept video is checked again and waits for a new OK; nothing is posted', async (t) => {
  const w = finishedReel('import');
  approveNow(w);
  const { put } = await serve(t, w);
  await put(withWords(w.v1.package, 'New'));
  const { renderId } = await runRenderJob(w);
  assert.equal(w.db.get('SELECT state FROM content_items WHERE id = ?', w.id).state, 'rendered');
  assert.equal(approvedVersion(w), null);
  assert.ok(w.db.get("SELECT id FROM jobs WHERE type = 'content.qc' AND idempotency_key = ?", `qc:${renderId}`), 'the quality checks run on the kept video');
  assert.equal(w.db.get('SELECT COUNT(*) AS n FROM posts').n, 0);
  assert.equal(jobs(w, 'publish.%'), 0);
});

const PIXELS = {
  'a spoken line': (pkg) => withNarration(pkg, 'Another line is spoken here now.'),
  'a card': (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s, i) => (i === 1 ? { ...s, visual: { type: 'title', headline: 'Another card' } } : s)) }),
  'the caption style of this video': (pkg) => ({ ...pkg, editSettings: { captions: { fontSize: 60 } } }),
  'the words on the cover': (pkg) => ({ ...pkg, cover: { text: 'Another cover' } }),
};
for (const [what, change] of Object.entries(PIXELS)) {
  test(`a saved edit of ${what} does not replace a finished reel: refused, and nothing changes`, async (t) => {
    const w = finishedReel('import');
    approveNow(w);
    const { put } = await serve(t, w);
    const saved = await put(change(w.v1.package));
    assert.equal(saved.status, 409);
    assert.equal(saved.json.error.message, REFUSAL.baked);
    assert.equal(current(w).id, w.v1.id, 'no new version');
    assert.equal(approvedVersion(w), w.v1.id, 'his OK stays');
    assert.equal(jobs(w, 'content.render'), 0);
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

test('a restored finished version gets its finished video back; any other restore is previewed as before', () => {
  const w = finishedReel('import');
  const v2 = addVersion(w.db, w.id, withNarration(w.v1.package, 'The app says another line.'), { createdBy: 'owner' });
  appRender(w);
  const restore = (versionId) => restoreEditorVersion(w.db, w.settings(), w.id, getEditorDraft(w.db, w.id).rev, versionId);
  assert.equal(restore(w.v1.id).job.type, 'content.render');
  assert.equal(reusableFinishedRender(w.db, w.settings(), w.id).id, w.reel.id);
  w.db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'content.render'");
  assert.equal(restore(v2.id).job.type, 'content.preview');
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
