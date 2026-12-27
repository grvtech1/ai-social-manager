// The whole way for real: a made-up recording (a coloured test picture, a tone while he speaks), "Next: Check" in Edit, then the app's own
// worker joins the takes, makes the picture and the sound, and checks them. Then the same after a join that failed once.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { makingOf } from '../src/content/making.js';
import { aboutSeconds } from '../src/content/making-times.js';
import { currentVersion, getItem } from '../src/content/store.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { createWorker } from '../src/jobs/worker.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { sleep } from '../src/core/util.js';
import { settingsFor } from './helpers.js';
import { FILLED, STEPS, recordingVideo } from './editor-ai-pass-helpers.js';
import { kindsOf } from './make-video-helpers.js';

const REAL = { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 900_000 };
const QUIET = { info() {}, warn() {}, error() {}, debug() {} };
const NO_SECRETS = { has: () => false, get: async () => null };
const FULL = { make: 'full' };

/** When he speaks: each sentence from its first word to its last (between words he hardly stops). */
function speaking(words) {
  const starts = words.filter((w, k) => !(w.start - words[k - 1]?.end < 0.3));
  const ends = words.filter((w, k) => !(words[k + 1]?.start - w.end < 0.3));
  return starts.map((w, k) => `between(t,${w.start},${ends[k].end})`).join('+');
}

/** The recording of `words`: a moving test picture as tall as a phone's, and a tone while he speaks. */
async function record(file, words) {
  const seconds = Math.ceil(words.at(-1).end + 1);
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=720x1280:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*330*t)*(${speaking(words)})':s=48000:d=${seconds}`,
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
}

/** A recording-first video whose take is a real file, and the app's own worker for it. */
async function realVideo(words) {
  const v = recordingVideo(words);
  const settings = settingsFor(v.db, { production: { motion: 'none' }, hardware: { x264Preset: 'ultrafast' } });
  const file = v.db.get('SELECT path FROM assets WHERE id = ?', v.takeId).path;
  await record(file, words);
  const worker = createWorker({ db: v.db, handlers: createHandlers({ db: v.db, secrets: NO_SECRETS, getSettings: () => settings }), log: QUIET });
  return { ...v, settings, file, worker };
}

const press = (v) => applyEditorDraft(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev, FULL);
/** He cuts his second sentence. */
const cut = (v) => commandEditorDraft(v.db, v.id, v.draft.rev, { type: 'line.decision', lineId: v.base.package.takePlan.lines.filter((l) => l.status === 'kept')[1].id, decision: 'drop' });

/** The worker runs until nothing of this video waits or runs. */
async function workOff(v) {
  v.worker.start();
  const busy = () => kindsOf(v.db, v.id).some((k) => /(queued|running)$/.test(k));
  while (busy()) await sleep(250);
  await v.worker.stop();
}

/** How long each job of the video took, in seconds. */
const took = (v) => v.db.all("SELECT type, started_at AS a, finished_at AS b FROM jobs WHERE json_extract(payload_json, '$.contentId') = ? AND status = 'succeeded' ORDER BY rowid", v.id)
  .map((j) => `${j.type} ${((Date.parse(j.b) - Date.parse(j.a)) / 1000).toFixed(1)} s`).join(', ');

async function assertFinished(v) {
  assert.equal(getItem(v.db, v.id).state, 'review_required', JSON.stringify(v.db.all('SELECT type, status, last_error FROM jobs')));
  const renders = v.db.all('SELECT * FROM renders WHERE content_id = ?', v.id);
  assert.deepEqual(renders.map((r) => [r.version_id, r.status]), [[currentVersion(v.db, v.id).id, 'succeeded']], 'one file, of the version he saved, and no quick copy');
  const info = await probe(renders[0].video_path);
  const video = info.streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([video.codec_name, video.width, video.height], ['h264', 1080, 1920]);
  assert.ok(info.streams.some((s) => s.codec_type === 'audio'));
  assert.ok(v.db.get('SELECT 1 FROM qc_reports WHERE render_id = ?', renders[0].id), 'it is checked');
  return renders[0];
}

test('one press of Next: Check: his takes are joined, the finished 1080 x 1920 video is made and checked, and it waits for his review', REAL, async (t) => {
  const v = await realVideo(FILLED);
  try {
    cut(v);
    assert.equal(press(v).make, 'join');
    await workOff(v);
    const render = await assertFinished(v);
    assert.deepEqual(kindsOf(v.db, v.id), ['takes.join succeeded', 'content.render succeeded', 'content.qc succeeded']);
    assert.deepEqual([press(v).make, press(v).started], ['ready', false], 'a second press makes nothing again');
    assert.equal(makingOf(v.db, v.settings, v.id).state, 'made');
    const next = ['join', 'video', 'check'].map((step) => aboutSeconds(v.db, step, render.duration_s));
    assert.ok(next.every((s) => s >= 1 && s < 900), `what a video as long as this one takes, read from this very run: ${next}`);
    t.diagnostic(`a video of ${render.duration_s.toFixed(1)} s: ${took(v)}`);
  } finally { v.db.close(); }
});

test('the join failed once (his recording could not be read): the next press starts with the join again, and the finished video follows', REAL, async (t) => {
  const v = await realVideo(STEPS);
  try {
    cut(v);
    fs.renameSync(v.file, `${v.file}.away`);
    assert.equal(press(v).make, 'join');
    await workOff(v);
    assert.deepEqual([kindsOf(v.db, v.id), getItem(v.db, v.id).state], [['takes.join failed'], 'scripted']);
    fs.renameSync(`${v.file}.away`, v.file);
    const again = press(v);
    assert.deepEqual([again.unchanged, again.make, again.started], [true, 'join', true]);
    await workOff(v);
    const render = await assertFinished(v);
    assert.deepEqual(kindsOf(v.db, v.id), ['takes.join failed', 'takes.join succeeded', 'content.render succeeded', 'content.qc succeeded']);
    t.diagnostic(`a video of ${render.duration_s.toFixed(1)} s, after a join that failed: ${took(v)}`);
  } finally { v.db.close(); }
});
