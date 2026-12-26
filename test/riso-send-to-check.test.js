// A Riso reel made from a video's script goes back into that video (src/riso/file/script-reel.js), and the app's own check runs.
// A tiny real mp4 (ffmpeg) stands for the render; no engine, no network, no AI.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { freshDb } from './helpers.js';
import { makePackage } from './caption-anchors-helpers.js';
import { post, setState } from './riso-from-content.helpers.js';

const { paths, ensureDataDirs } = await import('../src/config.js');
const { getSettings, updateSettings } = await import('../src/core/settings.js');
const { createContentItem, addVersion, currentVersion, getItem } = await import('../src/content/store.js');
const { validatePackage } = await import('../src/content/package-schema.js');
const { withDelivery } = await import('../src/content/delivery.js');
const { transition } = await import('../src/content/states.js');
const { probe } = await import('../src/media/ffmpeg.js');
const { toSrt, toVtt } = await import('../src/media/captions.js');
const util = await import('../src/core/util.js');
const { createRouter, fail } = await import('../src/web/http.js');
const { registerRiso } = await import('../src/web/api-riso.js');
const { startFromContent } = await import('../src/riso/from-content/start.js');
const { writeDraft, publishDraft, slugFor } = await import('../src/riso/from-content/folder.js');
const { insertEpisode, insertStep, insertVoiceStep, updateStep, getEpisodeById } = await import('../src/riso/steps-store.js');
const { risoFileJob } = await import('../src/riso/file/riso-file-job.js');
const { risoRenderJob } = await import('../src/riso/riso-render-job.js');

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || paths.data, 'riso-send-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
}

const VIDEOS = new Map();
/** A 2 s video in the render's format; one per colour, made once. */
function testMp4(color) {
  if (VIDEOS.has(color)) return VIDEOS.get(color);
  ensureDataDirs();
  const file = path.join(paths.data, `send-${color}.mp4`);
  const run = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=1080x1920:r=30`, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-c:a', 'aac', '-movflags', '+faststart', file], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  VIDEOS.set(color, file);
  return file;
}

const appMods = (db, seen = []) => ({
  getSettings, createContentItem, addVersion, getItem: (d, id) => d.get('SELECT * FROM content_items WHERE id = ?', id),
  validatePackage, withDelivery, transition, probe, toSrt, toVtt, canonicalJson: util.canonicalJson, newId: util.newId, nowIso: util.nowIso,
  sha256: util.sha256, sha256File: util.sha256File, ensureDataDirs, validateImportTimeline: (tl) => tl ?? null,
  runQc: async ({ contentId }) => { seen.push(contentId); return { result: 'pass', counts: {} }; },
  createBackup: async () => {}, afterRenderFiledSafe: async () => {},
});

const videoScript = () => {
  const { takePlan: _, ...pkg } = makePackage();
  return { ...pkg, language: 'hinglish' };
};

/** A video with a script, its paper reel folder, and a reel episode whose video was made and checked. */
function reel(t, { db = freshDb(), allOk = true, gate = true, color = 'black' } = {}) {
  const reelsRoot = tmpDir(t);
  const item = createContentItem(db, { title: 'Paper test', language: 'hinglish' });
  const version = addVersion(db, item.id, videoScript(), { createdBy: 'test' });
  const slug = slugFor(item.id, version.version_no);
  const draft = writeDraft(reelsRoot, { slug, contentId: item.id, versionId: version.id, series: 'From your scripts', number: 1, title: 'Paper test' },
    { lines: ['one line'], units: [{ id: 'u1', lines: [1], text: 'one line' }] });
  publishDraft(reelsRoot, draft, slug);
  const episode = insertEpisode(db, { reelRel: slug, series: 'From your scripts', number: 1, title: 'Paper test', manifestSha: 'from-content' });
  const r = { db, reelsRoot, item, version, slug, episode, reelDir: path.join(reelsRoot, slug), checked: [] };
  r.pick = insertStep(db, { episodeId: episode.id, kind: 'pick', status: 'queued', inputKey: 'pick:1' });
  updateStep(db, r.pick.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });
  made(r, { color, allOk, gate, voiceDir: 'vo_v1', key: 'render:1' });
  return r;
}

/** A render of the reel and its check, with the passed video in the reel folder. */
function made(r, { color, allOk = true, gate = true, voiceDir = 'vo_v1', key }) {
  r.render = insertStep(r.db, { episodeId: r.episode.id, kind: 'render', status: 'running', inputKey: key });
  updateStep(r.db, r.render.id, { status: 'done', resultJson: { voiceDir, outRel: 'jobs/x/out' } });
  if (gate) {
    const check = insertStep(r.db, { episodeId: r.episode.id, kind: 'gate', status: 'running', inputKey: r.render.id, parentId: r.render.id });
    updateStep(r.db, check.id, { status: allOk ? 'done' : 'failed', resultJson: { allOk, failed: allOk ? [] : ['loudness: too quiet'] } });
  }
  fs.mkdirSync(path.join(r.reelDir, 'app'), { recursive: true });
  fs.copyFileSync(testMp4(color), path.join(r.reelDir, 'app', 'final.mp4'));
}

const send = (r, mode = 'save') => risoFileJob({ episodeId: r.episode.id, mode },
  { db: r.db, paths, getSettings, appMods: appMods(r.db, r.checked) }, { _reelsRoot: r.reelsRoot });

const renders = (r) => r.db.all('SELECT * FROM renders WHERE content_id = ?', r.item.id);

test('a checked reel goes into the video it was made from, the check runs, nothing is approved or posted', async (t) => {
  const r = reel(t);
  const sent = await send(r);
  assert.equal(sent.contentId, r.item.id);
  assert.equal(renders(r).length, 1);
  assert.equal(renders(r)[0].version_id, currentVersion(r.db, r.item.id).id);
  assert.deepEqual(r.checked, [r.item.id]);
  const now = currentVersion(r.db, r.item.id).package;
  assert.equal(now.disclosures.syntheticVoice, true);
  assert.equal(now.disclosures.syntheticPresenter, false);
  assert.equal(now.platforms.youtube.containsSyntheticMedia, true);
  assert.equal(now.platforms.instagram.isAiGenerated, true);
  assert.deepEqual(now.scenes.map((s) => s.narration), r.version.package.scenes.map((s) => s.narration));
  assert.equal(getItem(r.db, r.item.id).approved_version_id, null);
  assert.equal(r.db.get('SELECT COUNT(*) AS n FROM approvals').n, 0);
  assert.equal(r.db.get('SELECT COUNT(*) AS n FROM posts').n, 0);
  assert.equal(getEpisodeById(r.db, r.episode.id).content_id, r.item.id);
});

test('a second press sends nothing twice; a video made again goes in as a new version', async (t) => {
  const r = reel(t);
  const first = await send(r);
  const again = await send(r);
  assert.equal(again.renderId, first.renderId);
  assert.equal(renders(r).length, 1);

  made(r, { color: 'white', key: 'render:2' });
  const second = await send(r);
  assert.notEqual(second.renderId, first.renderId);
  made(r, { color: 'black', key: 'render:3' });
  const back = await send(r);
  assert.notEqual(back.renderId, first.renderId, 'the first video again is a new filing, not the old version');
  assert.equal(back.versionId, currentVersion(r.db, r.item.id).id);
});

const REFUSED = [
  ['the script has a newer version', (r) => addVersion(r.db, r.item.id, videoScript(), { createdBy: 'user' }), /script of this video changed/],
  ['the video is live', (r) => post(r.db, r.item.id, 'published'), /already live/],
  ['the video is approved', (r) => setState(r.db, r.item.id, 'approved'), /approved/],
  ['the voice changed after the video was made', (r) => {
    updateStep(r.db, r.pick.id, { status: 'superseded' });
    const next = insertStep(r.db, { episodeId: r.episode.id, kind: 'pick', status: 'queued', inputKey: 'pick:2' });
    updateStep(r.db, next.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v2' } });
  }, /Make the video again/],
  ['the app is working on the video', (r) => r.db.run("INSERT INTO jobs (id, type, payload_json, status, attempts, max_attempts, run_after, created_at, updated_at) VALUES ('j1', 'content.render', ?, 'running', 1, 1, '2026-12-27', '2026-12-27', '2026-12-27')", JSON.stringify({ contentId: r.item.id })), /working on this video/],
];

for (const [name, change, words] of REFUSED) {
  test(`refused when ${name}: nothing is filed`, async (t) => {
    const r = reel(t);
    change(r);
    const before = currentVersion(r.db, r.item.id).id;
    await assert.rejects(send(r), words);
    assert.equal(renders(r).length, 0);
    assert.equal(currentVersion(r.db, r.item.id).id, before);
  });
}

test('refused when the check of the video did not pass or has not run', async (t) => {
  await assert.rejects(send(reel(t, { allOk: false })), /did not pass/);
  const unchecked = reel(t, { gate: false });
  await assert.rejects(send(unchecked), /not finished/);
  assert.equal(renders(unchecked).length, 0);
});

test('a dry run of a script reel writes nothing', async (t) => {
  const r = reel(t);
  const dry = await send(r, 'dry');
  assert.equal(dry.dryRun, true);
  assert.equal(renders(r).length, 0);
  assert.equal(currentVersion(r.db, r.item.id).id, r.version.id);
});

class MockRes extends Writable {
  constructor() { super(); this.status = null; this.chunks = []; }
  writeHead(status) { this.status = status; this.headersSent = true; }
  setHeader() {}
  _write(chunk, _enc, cb) { this.chunks.push(Buffer.from(chunk)); cb(); }
  get json() { return JSON.parse(Buffer.concat(this.chunks).toString('utf8')); }
}

async function api(r, method, url, body = null) {
  const router = createRouter();
  registerRiso(router, { db: r.db, getSettings: () => getSettings(r.db) }, { _reelsRoot: r.reelsRoot });
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url, headers: { 'content-type': 'application/json' } });
  const res = new MockRes();
  const match = router.match(method, url);
  try { await match.handler(req, res, match.params); } catch (err) { fail(res, err); }
  await new Promise((done) => setImmediate(done));
  return res;
}

const on = (r) => updateSettings(r.db, { risoReels: { enabled: true } });

test('the send button: one job, and a plain refusal right away', async (t) => {
  const r = reel(t);
  on(r);
  const first = await api(r, 'POST', `/api/riso/episodes/${r.episode.id}/file`, { mode: 'save' });
  assert.equal(first.status, 200);
  const twice = await api(r, 'POST', `/api/riso/episodes/${r.episode.id}/file`, { mode: 'save' });
  assert.equal(twice.status, 409, 'it is already being sent');
  r.db.run("UPDATE jobs SET status = 'succeeded'");
  post(r.db, r.item.id, 'published');
  const live = await api(r, 'POST', `/api/riso/episodes/${r.episode.id}/file`, { mode: 'save' });
  assert.equal(live.status, 409);
  assert.match(live.json.error.message, /already live/);
  assert.equal(r.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'riso.file'").n, 1);
});

test('the episode answers which video it is, why it cannot go back, and that it went', async (t) => {
  const r = reel(t);
  on(r);
  const get = async () => (await api(r, 'GET', `/api/riso/episodes/${r.episode.id}`)).json.data;
  assert.deepEqual((await get()).video, { contentId: r.item.id, refusal: null, sent: null });
  await send(r);
  const after = (await get()).video;
  assert.equal(after.refusal, null);
  assert.equal(after.sent.renderStepId, r.render.id);
  addVersion(r.db, r.item.id, videoScript(), { createdBy: 'user' });
  const changed = (await get()).video;
  assert.equal(changed.refusal.code, 'riso_script_changed');
  assert.equal(changed.sent, null);
  const list = (await api(r, 'GET', '/api/riso/episodes')).json.data.episodes;
  assert.equal(list[0].videoId, r.item.id);
});

test('after the send, the video opens the same reel again, not a new one', async (t) => {
  const r = reel(t);
  await send(r);
  setState(r.db, r.item.id, 'review_required');
  const again = startFromContent(r.db, r.item.id, 'abcdef012345');
  assert.equal(again.episodeId, r.episode.id);
  assert.equal(r.db.get('SELECT COUNT(*) AS n FROM riso_episodes').n, 1);
});

test('the video of a reel can be jumped in: a part of the file is answered as asked', async (t) => {
  const r = reel(t);
  on(r);
  const scratch = tmpDir(t);
  fs.writeFileSync(path.join(paths.data, 'local-tools.json'), JSON.stringify({ risoScratchDir: scratch }));
  t.after(() => fs.rmSync(path.join(paths.data, 'local-tools.json'), { force: true }));
  fs.mkdirSync(path.join(scratch, 'jobs', 'x', 'out'), { recursive: true });
  fs.writeFileSync(path.join(scratch, 'jobs', 'x', 'out', 'final.mp4'), '0123456789');
  const router = createRouter();
  registerRiso(router, { db: r.db, getSettings: () => getSettings(r.db) }, { _reelsRoot: r.reelsRoot });
  const url = `/api/riso/steps/${r.render.id}/video`;
  const req = Object.assign(Readable.from([]), { method: 'GET', url, headers: { range: 'bytes=2-5' } });
  const res = new MockRes();
  const finished = new Promise((done) => res.on('finish', done));
  const match = router.match('GET', url);
  await match.handler(req, res, match.params);
  await finished;
  assert.equal(res.status, 206);
  assert.equal(Buffer.concat(res.chunks).toString(), '2345');
});

test('a video whose check did not pass can be made again with the same voice', async (t) => {
  const r = reel(t, { allOk: false });
  on(r);
  updateSettings(r.db, { risoReels: { minFreeDiskMB: 500 } });
  const dir = tmpDir(t);
  const sha = 'abcdef012345';
  r.db.run('UPDATE riso_steps SET input_key = ? WHERE id = ?', `${sha}:vo_v1:${r.episode.id}`, r.render.id);
  fs.writeFileSync(path.join(paths.data, 'local-tools.json'), JSON.stringify({ risoWorkDir: dir, risoLibDir: dir, risoPythonExe: 'no-python', risoScratchDir: path.join(dir, 'scratch') }));
  fs.mkdirSync(path.join(paths.data, 'riso-engine', sha), { recursive: true });
  t.after(() => {
    fs.rmSync(path.join(paths.data, 'local-tools.json'), { force: true });
    fs.rmSync(path.join(paths.data, 'riso-engine'), { recursive: true, force: true });
  });
  // The pack is empty, so the job stops right after it wrote down its own step: no engine runs.
  await assert.rejects(risoRenderJob({ episodeId: r.episode.id, voiceDir: 'vo_v1', engineSha: sha }, { db: r.db, getSettings: () => getSettings(r.db) }, { _reelsRoot: r.reelsRoot }),
    (err) => !/UNIQUE/i.test(err.message));
  const renderSteps = r.db.all("SELECT status FROM riso_steps WHERE episode_id = ? AND kind = 'render' ORDER BY created_at, id", r.episode.id);
  assert.deepEqual(renderSteps.map((s) => s.status).sort(), ['failed', 'superseded']);
});

test('the takes can be chosen again with a choice made before', async (t) => {
  const r = reel(t);
  on(r);
  const voice = insertStep(r.db, { episodeId: r.episode.id, kind: 'voice', status: 'done', inputKey: 'voice:x' });
  const choose = () => api(r, 'POST', `/api/riso/episodes/${r.episode.id}/pick`, { overrides: { u1: 7 } });
  const first = await choose();
  assert.equal(first.status, 200);
  updateStep(r.db, first.json.data.stepId, { status: 'done', resultJson: { voiceDir: 'vo_v2' } });
  const again = await choose();
  assert.equal(again.status, 200, JSON.stringify(again.json.error));
  assert.equal(r.db.get('SELECT status FROM riso_steps WHERE id = ?', first.json.data.stepId).status, 'superseded');
  assert.equal(r.db.get('SELECT parent_id FROM riso_steps WHERE id = ?', again.json.data.stepId).parent_id, voice.id);
});

test('a new voice run that did not finish leaves the earlier voice in use', async (t) => {
  const r = reel(t);
  on(r);
  const status = async (id) => (await api(r, 'GET', `/api/riso/episodes/${r.episode.id}`)).json.data.steps.find((s) => s.id === id).status;
  const old = insertVoiceStep(r.db, { episodeId: r.episode.id, inputKey: 'voice:a', status: 'done', result: { runDir: 'one' } });
  const next = insertVoiceStep(r.db, { episodeId: r.episode.id, inputKey: 'voice:a' });
  assert.equal(await status(old.id), 'superseded', 'while the new run goes, the old one stays away');
  updateStep(r.db, next.id, { status: 'failed', error: 'GPU busy' });
  assert.equal(await status(old.id), 'done');
});

test('a video or a check whose job has ended is not "being made" for ever', async (t) => {
  const r = reel(t);
  on(r);
  const job = (id, type, status) => r.db.run("INSERT INTO jobs (id, type, payload_json, status, attempts, max_attempts, run_after, created_at, updated_at) VALUES (?, ?, '{}', ?, 1, 1, '2026-12-27', '2026-12-27', '2026-12-27')", id, type, status);
  job('gone', 'riso.render', 'failed');
  job('alive', 'riso.gate', 'running');
  const render = insertStep(r.db, { episodeId: r.episode.id, kind: 'render', status: 'running', inputKey: 'render:2', jobId: 'gone' });
  const gate = insertStep(r.db, { episodeId: r.episode.id, kind: 'gate', status: 'running', inputKey: 'gate:2', jobId: 'alive' });
  const steps = (await api(r, 'GET', `/api/riso/episodes/${r.episode.id}`)).json.data.steps;
  assert.equal(steps.find((s) => s.id === render.id).status, 'failed');
  assert.equal(steps.find((s) => s.id === gate.id).status, 'running');
});
