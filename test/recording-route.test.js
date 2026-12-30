// A recording made in the Studio's recorder goes through AI Edit by itself (src/content/recording-route.js): it
// becomes the camera clip without a render, then a take, transcribed, planned and joined, each step queueing the
// next; a line he did not say waits for him; a step that fails renders the recording as recorded.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { addVersion, createContentItem, currentVersion, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { ffmpegVersion, locateFfmpeg, probe } from '../src/media/ffmpeg.js';
import { afterPlan, afterTranscribe, asRecordedOnError, fileRecordingAsTake, renderAsRecorded, routeRecording, routesThroughAiEdit } from '../src/content/recording-route.js';
import { takesOf } from '../src/content/takes-job.js';

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
const NONE = { has: () => false, get: async () => null };
const jobs = (db, type) => db.all('SELECT * FROM jobs WHERE type = ? ORDER BY created_at', type).map((j) => ({ ...j, payload: parseJson(j.payload_json, {}) }));

/** A scripted video and a short camera recording for it (a real file when `real`, made with FFmpeg). */
function videoWithRecording(db, settings, { real = false } = {}) {
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const id = newId('ast');
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${id}.mp4`);
  if (real) {
    // 2.5 s of a moving picture at an uneven 24 fps with a tone: the take is made a steady 30 fps.
    const made = spawnSync(locateFfmpeg().ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x160:rate=24:duration=2.5', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=2.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
    assert.equal(made.status, 0, String(made.stderr));
  } else fs.writeFileSync(file, 'not a real video');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, platforms_allowed_json, content_id, created_at) VALUES (?, 'presenter_video', ?, 'camera.webm', 'x', 'user_upload', 'owned', 1, '[\"youtube\",\"instagram\"]', ?, ?)", id, file, item.id, nowIso());
  return { contentId: item.id, asset: db.get('SELECT * FROM assets WHERE id = ?', id) };
}

test('routesThroughAiEdit: only with Kaggle for transcriptions, the lines engine, and the switch on', () => {
  const db = freshDb();
  const on = settingsFor(db, { cloud: { enabled: true } });
  assert.equal(routesThroughAiEdit(on, KAGGLE), true);
  assert.equal(routesThroughAiEdit(on, NONE), false, 'no Kaggle token: as recorded');
  assert.equal(routesThroughAiEdit(settingsFor(db, { cloud: { enabled: false } }), KAGGLE), false, 'the cloud off: as recorded');
  assert.equal(routesThroughAiEdit(settingsFor(db, { cloud: { enabled: true }, aiEdit: { engine: 'points' } }), KAGGLE), false);
  assert.equal(routesThroughAiEdit(settingsFor(db, { cloud: { enabled: true }, aiEdit: { engine: 'lines', fromRecorder: false } }), KAGGLE), false, 'his switch off');
  assert.equal(routesThroughAiEdit(settingsFor(db, { aiEdit: { fromRecorder: true } }), KAGGLE), true, 'and on again');
});

test('routeRecording: the recording becomes the camera clip without a render, and the take job is queued once', () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const { contentId, asset } = videoWithRecording(db, settings);
  const r = routeRecording(db, settings, asset, { focusY: 0.35, background: 'studio' });
  assert.equal(r.aiEdit, true);
  const pkg = currentVersion(db, contentId).package;
  assert.deepEqual([pkg.presenter.mode, pkg.presenter.assetId, pkg.presenter.focusY, pkg.presenter.background], ['camera', asset.id, 0.35, 'studio']);
  assert.equal(jobs(db, 'content.render').length, 0, 'nothing renders before the join');
  const [{ payload }, ...others] = jobs(db, 'takes.from_recording');
  assert.deepEqual([payload, others], [{ contentId, assetId: asset.id, auto: true }, []]);
  assert.match(getItem(db, contentId).state_reason, /AI Edit is cutting your recording/);
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", contentId);
  assert.equal(routeRecording(db, settings, asset), null, 'an approved video is not changed: the usual upload rules answer');
});

test('fileRecordingAsTake: a steady 30 fps take with its sound, kept once; the recording itself stays', { skip: !ffmpegVersion() && 'needs FFmpeg' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, asset } = videoWithRecording(db, settings, { real: true });
  const r = await fileRecordingAsTake({ db, contentId, assetId: asset.id });
  assert.equal(r.already, false);
  const [take] = takesOf(db, contentId);
  assert.deepEqual([take.id, take.meta.fromRecording, take.voice_consent], [r.takeId, asset.id, 1]);
  const info = await probe(take.path);
  const v = info.streams.find((s) => s.codec_type === 'video');
  assert.equal(v.r_frame_rate, '30/1');
  assert.ok(info.streams.some((s) => s.codec_type === 'audio'));
  assert.ok(Math.abs(Number(info.format.duration) - 2.5) < 0.2);
  assert.ok(fs.existsSync(asset.path), 'his recording is kept as it is');
  const again = await fileRecordingAsTake({ db, contentId, assetId: asset.id });
  assert.deepEqual([again.already, again.takeId, takesOf(db, contentId).length], [true, r.takeId, 1]);
  await assert.rejects(fileRecordingAsTake({ db, contentId, assetId: 'ast_nothere1' }), /not on this PC/);
});

test('afterTranscribe and afterPlan: each step queues the next; a line he did not say waits for him', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, asset } = videoWithRecording(db, settings);
  routeRecording(db, settings, asset);
  assert.deepEqual(afterTranscribe(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] }, () => {}, { asks: true }), { next: 'takes.plan' });
  const [{ payload: { asked, ...payload } }, ...others] = jobs(db, 'takes.plan');
  assert.deepEqual([payload, others], [{ contentId, auto: true }, []]);
  assert.deepEqual([asked.versionId, asked.reader, asked.files.map((f) => f.rev)], [currentVersion(db, contentId).id, 'google', [0]], 'the edit, the reader and the answers of that moment');
  assert.deepEqual(afterPlan(db, contentId, { versionNo: 3, missing: [], undecided: 2 }), { waitingForHim: true });
  assert.equal(jobs(db, 'takes.join').length, 0);
  assert.match(getItem(db, contentId).state_reason, /AI Edit waits for you: 2 line\(s\) of the script are not in your recording/);
  assert.equal(jobs(db, 'content.render').length, 0, 'nothing renders while he decides');
  assert.deepEqual(afterPlan(db, contentId, { versionNo: 3, missing: [], undecided: 0 }), { next: 'takes.join' });
  assert.deepEqual(jobs(db, 'takes.join').map((j) => j.payload), [{ contentId, auto: true }]);
});

test('the chain falls back to the recording as recorded: this PC\'s small model, a failed step; never twice, never on a locked video', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, asset } = videoWithRecording(db, settings);
  routeRecording(db, settings, asset);
  assert.deepEqual(afterTranscribe(db, contentId, { transcribed: 1, where: 'pc', notKept: [] }), { renderedAsRecorded: true });
  assert.equal(jobs(db, 'takes.plan').length, 0, 'no plan on a transcript this PC made');
  assert.match(getItem(db, contentId).state_reason, /^Rendered as recorded: Kaggle could not transcribe it/);
  assert.equal(jobs(db, 'content.render').length, 1);
  await assert.rejects(asRecordedOnError(db, contentId, true, 'joining the lines failed', () => {}, async () => { throw new Error('ffmpeg exited 1'); }), /ffmpeg exited 1/);
  assert.equal(jobs(db, 'content.render').length, 1, 'a render of this version was already asked for');
  const other = videoWithRecording(db, settings);
  routeRecording(db, settings, other.asset);
  await assert.rejects(asRecordedOnError(db, other.contentId, false, 'x', () => {}, async () => { throw new Error('boom'); }), /boom/);
  assert.equal(jobs(db, 'content.render').length, 1, 'a step he started himself does not render by itself');
  const seen = [];
  await assert.rejects(asRecordedOnError(db, other.contentId, true, 'choosing the lines failed', (m) => seen.push(m), async () => { throw new Error("EBUSY: resource busy, open 'C:\\Users\\x\\data\\uploads\\ast_1.mp4'"); }), /EBUSY/);
  assert.equal(jobs(db, 'content.render').length, 2);
  const reason = getItem(db, other.contentId).state_reason;
  assert.match(reason, /^Rendered as recorded: choosing the lines failed\. AI Edit can still cut it/);
  assert.ok(!reason.includes('EBUSY') && !reason.includes('uploads'), 'the raw error (paths) stays in the job log');
  assert.match(seen.join('\n'), /choosing the lines failed: EBUSY/);
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", other.contentId);
  assert.equal(renderAsRecorded(db, other.contentId, 'x'), null, 'an approved video is left as it is');
});

test('review fixes: a recording that cannot be queued leaves no half-made version; a failing fallback never hides the step\'s error', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, asset } = videoWithRecording(db, settings);
  const before = currentVersion(db, contentId).version_no;
  const reason = getItem(db, contentId).state_reason;
  // The job queue cannot be written (as with a full disk): nothing of the route is kept.
  db.exec('ALTER TABLE jobs RENAME TO jobs_away');
  assert.throws(() => routeRecording(db, settings, asset), /jobs/);
  assert.equal(currentVersion(db, contentId).version_no, before, 'no version without its job');
  assert.equal(getItem(db, contentId).state_reason, reason);
  db.exec('ALTER TABLE jobs_away RENAME TO jobs');
  routeRecording(db, settings, asset);
  // Then the queue breaks mid-chain: the step fails, and so does its fallback render.
  db.exec('ALTER TABLE jobs RENAME TO jobs_away');
  const logs = [];
  await assert.rejects(asRecordedOnError(db, contentId, true, 'joining the lines failed', (m, _d, level) => logs.push(`${level}: ${m}`), async () => { throw new Error('ffmpeg exited 1'); }), /ffmpeg exited 1/, 'the step\'s own error, not the fallback\'s');
  assert.match(logs.join('\n'), /error: the recording could not be rendered as recorded either/);
  db.exec('ALTER TABLE jobs_away RENAME TO jobs');
});
