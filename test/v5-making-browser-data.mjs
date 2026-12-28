// For the browser tests of a video that is being made: recordings that are made up and drawn here, and the worker played by the test. It uses the app's own
// queue and handlers, with stand-ins only where FFmpeg would work for minutes (make-video-helpers.js), so every state on the page is one the app writes. Not a test file.
import fs from 'node:fs';
import path from 'node:path';
import { creatorReviewChecks } from '../src/qc/creator-review.js';
import { getSettings } from '../src/core/settings.js';
import { videoSeconds } from '../src/content/making-times.js';
import { newId, nowIso } from '../src/core/util.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { currentVersion } from '../src/content/store.js';
import { claimNext, complete, fail, getJob } from '../src/jobs/queue.js';
import { wordsOf } from './editor-ai-pass-helpers.js';
import { fakeRenderAndQc } from './helpers.js';
import { handlersFor, joined } from './make-video-helpers.js';
import { card, drawnClip, screen, speaker } from './v5-seen-browser-data.mjs';

const TALK = wordsOf(['Every Sunday I plan the whole week on one page.', 'First I write down three things that must happen.', 'Then I give each of them a day and one hour.', 'Everything else goes on a list for later.', 'In 2025 I did this in 48 weeks out of 52.',
  'On Wednesday I look at the page again.', 'What did not happen moves to Thursday.', 'On Friday evening the page goes into a box.', 'After a month I can see what I really do.'].map((said) => [said, 0.5]));
const DRAWN = [speaker(['My week', 'on one page'], '#E7D9B8', '#12688F'), screen('This week', '#EAE1CD'), card('3 things', 'one page a week', '#DCE8F2')];

let clip = null;
/** One drawn clip stands for every take and every finished video here. */
async function drawn() {
  clip ??= await drawnClip('drawn', DRAWN);
  return clip;
}

/** A recording. words: they are written down and its first edit is ready, so Edit opens it. measured: the app has looked at the file, so there is a still of it. */
export async function recorded(db, title, { words = true, take = true, measured = true } = {}) {
  const { contentId } = createRecording(db, getSettings(db), { title, language: 'hinglish' });
  if (!take) return contentId;
  const meta = { ...(measured ? { takeLook: { seconds: 24 } } : {}), ...(words ? { transcript: { source: 'made up', method: 'asr', clock: 'file', words: TALK.map((w) => ({ ...w })) } } : {}) };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    newId('ast'), (await drawn()).file, contentId, nowIso(), JSON.stringify(meta));
  if (words) startRecordingEdit(db, contentId);
  return contentId;
}

/** Older runs of this laptop, so that the page can say about how long: seconds of work for each second of video. */
export function ranBefore(db, contentId, { join = 0.3, video = 2, check = 0.4 } = {}) {
  const { id: versionId } = currentVersion(db, contentId);
  const at = (seconds) => new Date(Date.now() - 86_400_000 + seconds * 1000).toISOString();
  const [render, qc] = ['rnd_before', 'qc_before'];
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, duration_s, created_at) VALUES (?, ?, ?, 'pruned', '', 100, ?)", render, contentId, versionId, at(0));
  db.run("INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, 'older', ?, 'pass', '[]', ?)", qc, contentId, render, at(0));
  for (const [type, each, result] of [['takes.join', join, { seconds: 100 }], ['content.render', video, { renderId: render }], ['content.qc', check, { qcId: qc }]]) {
    db.run("INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, created_at, updated_at, started_at, finished_at, result_json) VALUES (?, ?, '{\"contentId\":\"cnt_before\"}', 'succeeded', 0, 1, 1, ?, ?, ?, ?, ?, ?)",
      `job_before_${type}`, type, at(0), at(0), at(0), at(0), at(each * 100), JSON.stringify(result));
  }
}

const lengthOf = (db, contentId, more) => videoSeconds(db, getSettings(db), currentVersion(db, contentId).package, more);

/** The join of his takes, with the pieces of the lines he kept: the page tells the length of the video from them. */
async function joinedLines(db, args) {
  const made = await joined({ ...args, db });
  const pieces = (currentVersion(db, args.contentId).package.takePlan.lines ?? []).filter((l) => l.status === 'kept').map((l) => ({ sceneId: 'hook', takeId: l.takeId, in: l.start, out: l.end }));
  db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.joinedFrom.segments', json(?)) WHERE id = ?", JSON.stringify(pieces), made.assetId);
  return made;
}

/** The finished video: the drawn clip, filed as the app files its own (it is shorter than the talk: only the record says how long that is). */
async function rendered(db, contentId) {
  const seconds = lengthOf(db, contentId);
  const { renderId } = await fakeRenderAndQc(db, contentId, currentVersion(db, contentId).id);
  const { file, sha } = await drawn();
  const own = path.join(path.dirname(db.get('SELECT video_path FROM renders WHERE id = ?', renderId).video_path), 'final.mp4');
  fs.copyFileSync(file, own);
  db.run('UPDATE renders SET video_path = ?, video_sha256 = ?, duration_s = ? WHERE id = ?', own, sha, seconds, renderId);
  db.run('DELETE FROM qc_reports WHERE render_id = ?', renderId); // the checks are a step of their own here
  db.run("UPDATE content_items SET state = 'rendered' WHERE id = ?", contentId);
  return { renderId };
}

function checked(db, contentId) {
  const render = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded' ORDER BY rowid DESC LIMIT 1", contentId);
  const checks = [{ id: 'video.format', group: 'File', label: 'Video format', status: 'pass', detail: 'Made up' }, ...creatorReviewChecks(currentVersion(db, contentId).package, render)];
  const qcId = newId('qc');
  db.run("INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, ?, ?, 'warn', ?, ?)", qcId, contentId, render.version_id, render.id, JSON.stringify(checks), nowIso());
  db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", contentId);
  return { qcId };
}

/** The worker, one step at a time: begin() starts the next job of the queue, end() ends it as the app does (with a reason: it fails, as often as it may be tried). */
export function worker(db) {
  const app = (stand) => handlersFor({ db, settings: getSettings(db) }, stand);
  const handlers = { ...app({ _join: (args) => joinedLines(db, args), _renderContent: ({ contentId }) => rendered(db, contentId) }), 'content.qc': ({ contentId }) => checked(db, contentId) };
  let job = null;
  const begin = () => { job = claimNext(db, 'test', 3_600_000); return job?.type ?? null; };
  return {
    begin,
    /** It has been at work for so many seconds, on an edit he saved a minute before that. */
    since(seconds) {
      const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
      db.run('UPDATE jobs SET started_at = ? WHERE id = ?', ago(seconds), job.id);
      db.run('UPDATE content_versions SET created_at = ? WHERE id = ?', ago(seconds + 60), currentVersion(db, job.payload.contentId).id);
    },
    async end(reason = '') {
      const stops = async () => { throw new Error(reason); };
      const run = (reason ? app({ _join: stops, _renderContent: stops }) : handlers)[job.type](job.payload, { job, log: () => {}, heartbeat: () => {} });
      if (reason) await run.catch((err) => fail(db, job.id, err));
      else complete(db, job.id, (await run) ?? null);
      return getJob(db, job.id).status;
    },
    /** Until the finished video is there. */
    async all() { while (begin()) await this.end(); },
  };
}
