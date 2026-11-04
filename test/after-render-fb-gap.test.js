// Review item #5 (3 Nov 2026): imported / finished renders longer than a Facebook Reel missed the Facebook cut.
// What was found in the code and in a copy of the live database:
//  - every in-app way a render is filed (content.render, cloud import, reels.render) already queues
//    `content.fb_version`, and so does tools/app/import-finished.mjs since 28 Oct;
//  - the cut was still never made for finished videos that came with no caption file: the job found no scene
//    timings and no captions, recorded "skipped" as a SUCCEEDED job, and its idempotency key then blocked a retry;
//  - a render that reached QC without a queued cut (any other path, an older tool) was never picked up.
// These tests use tiny synthetic clips and the real ffmpeg for the end-to-end cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { newId, parseJson } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { afterRenderFiled } from '../src/content/after-render.js';
import { fbVersionJob } from '../src/content/fb-version-job.js';
import { estimateSceneTimings, speechRateCheck, MIN_WORDS_PER_SECOND, MAX_WORDS_PER_SECOND } from '../src/content/fb-estimate.js';
import { WORDS_PER_SECOND } from '../src/scripting/fb-cut.js';
import { facebookVersionCheck } from '../src/qc/checks.js';
import { runQc } from '../src/qc/run.js';
import { REEL_MAX_SECONDS } from '../src/publishing/facebook.js';

const PLATFORMS = { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } };

/** A tiny finished-looking MP4 (portrait, black picture, silent or toned sound) of the given length. */
async function makeClip(file, seconds, { silent = true, audioFilter = null } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const audioSource = silent ? 'anullsrc=r=48000:cl=stereo' : 'sine=frequency=220:sample_rate=48000';
  await ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=black:s=180x320:r=10',
    '-f', 'lavfi', '-i', audioSource,
    ...(audioFilter ? ['-af', audioFilter] : []),
    '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '32k', '-ar', '48000', '-movflags', '+faststart', file,
  ], { timeoutMs: 120_000 });
  return file;
}

/** File a finished video the way tools/app/import-finished.mjs does: no scene timings, no caption file. */
async function fileFinished(db, settings, { seconds, clip = {} }) {
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, language: 'hinglish' });
  const version = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'import' });
  const renderId = newId('rnd');
  const dir = path.join(paths.media, item.id, renderId);
  const video = await makeClip(path.join(dir, 'final.mp4'), seconds, clip);
  const durationS = Number((await probe(video)).format.duration);
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', ?, ?, 'sha', ?, 'indicf5-clone', '{"scenes":[]}', datetime('now'), datetime('now'))`,
    renderId, item.id, version.id, dir, video, durationS,
  );
  return { contentId: item.id, versionId: version.id, renderId, dir, video, durationS, pkg: version.package };
}

const fbJobs = (db) => db.all("SELECT payload_json, idempotency_key FROM jobs WHERE type = 'content.fb_version'");

// ── The end-to-end cases, real ffmpeg ──────────────────────────────────────────────────────────

test('a 100 s black/silent finished video queues the Facebook cut and the job makes a cut of 90 s or less, flagged for review', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const filed = await fileFinished(db, settings, { seconds: 100 });
  assert.ok(filed.durationS > REEL_MAX_SECONDS, `the fixture must be longer than a Reel, got ${filed.durationS}`);

  await afterRenderFiled(db, filed.renderId, { settings });
  assert.equal(fbJobs(db).length, 1, 'the cut must be queued');
  assert.equal(JSON.parse(fbJobs(db)[0].payload_json).renderId, filed.renderId);

  // The job runs for real: no caption file and no scene timings (what the import tool files) must still end in a cut.
  const made = await fbVersionJob({ db, settings, renderId: filed.renderId });
  assert.ok(!made.skipped, `the cut must be made, got skipped: ${made.skipped}`);
  const cut = path.join(filed.dir, 'final_fb.mp4');
  assert.ok(fs.existsSync(cut), 'final_fb.mp4 must exist beside the video');
  const seconds = Number((await probe(cut)).format.duration);
  assert.ok(seconds <= REEL_MAX_SECONDS, `the Facebook cut must fit a Reel, got ${seconds} s`);

  const stored = parseJson(db.get('SELECT timings_json FROM renders WHERE id = ?', filed.renderId).timings_json, {}).fbVersion;
  assert.equal(stored.needsReview, true, 'a cut built from estimated points always waits for his OK');
  assert.equal(stored.timingSource, 'estimated');
  assert.equal(stored.reviewedAt ?? null, null);
});

test('a finished video of 90 s or less queues nothing (unchanged)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const filed = await fileFinished(db, settings, { seconds: 60 });
  await afterRenderFiled(db, filed.renderId, { settings });
  assert.equal(fbJobs(db).length, 0);
  const skipped = await fbVersionJob({ db, settings, renderId: filed.renderId });
  assert.match(skipped.skipped, /fits a Facebook Reel/);
  assert.equal(fs.existsSync(path.join(filed.dir, 'final_fb.mp4')), false);
});

test('QC picks up a long render nobody queued a cut for (any other way into the app) and does it once', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const filed = await fileFinished(db, settings, { seconds: 100 });
  assert.equal(fbJobs(db).length, 0, 'fixture: nothing queued yet');

  await runQc({ db, settings, contentId: filed.contentId, recheck: false });
  const jobs = fbJobs(db);
  assert.equal(jobs.length, 1, 'QC must queue the missing Facebook cut');
  assert.equal(jobs[0].idempotency_key, `fb:${filed.renderId}`);

  await runQc({ db, settings, contentId: filed.contentId, recheck: false });
  assert.equal(fbJobs(db).length, 1, 'a second QC run must not queue a second cut');
});

test('QC does not queue a cut for a short render, or when Facebook is not a platform', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const short = await fileFinished(db, settings, { seconds: 40 });
  await runQc({ db, settings, contentId: short.contentId, recheck: false });
  assert.equal(fbJobs(db).length, 0);

  const db2 = freshDb();
  const noFb = settingsFor(db2, { publishing: { platforms: ['youtube', 'instagram'] } });
  const long = await fileFinished(db2, noFb, { seconds: 100 });
  await runQc({ db: db2, settings: noFb, contentId: long.contentId, recheck: false });
  assert.equal(fbJobs(db2).length, 0);
});

// ── Estimated point times (no captions, no scene timings) ──────────────────────────────────────
// Only the words of each point are used: on the one real video with captions to check against (the PHP2Shell reel,
// 8 points, 143 s) the word-count estimate was 0.9 s off on average (1.5 s at worst), and snapping the edges to
// pauses in the sound made it worse (53+ pauses in 143 s: the nearest pause is rarely the end of a point).

const scene = (id, words) => ({ id, narration: Array.from({ length: words }, (_, i) => `w${i}`).join(' ') });

test('estimateSceneTimings: points share the length by their words, contiguous from 0 to the end', () => {
  const t = estimateSceneTimings([scene('a', 10), scene('b', 30), scene('c', 10)], 100);
  assert.deepEqual(t.map((x) => x.sceneId), ['a', 'b', 'c']);
  assert.equal(t[0].start, 0);
  assert.equal(t.at(-1).end, 100);
  assert.ok(Math.abs(t[0].end - 20) < 1e-9 && Math.abs(t[1].end - 80) < 1e-9);
  for (let i = 1; i < t.length; i += 1) assert.equal(t[i].start, t[i - 1].end);
});

test('estimateSceneTimings: a point with no words still gets time; nothing to estimate gives an empty list', () => {
  const t = estimateSceneTimings([scene('a', 0), scene('b', 9)], 50);
  assert.ok(t[0].end - t[0].start > 0);
  assert.deepEqual(estimateSceneTimings([], 50), []);
  assert.deepEqual(estimateSceneTimings([scene('a', 3)], 0), []);
});

// ── fbVersionJob with the pieces stubbed ───────────────────────────────────────────────────────

test('fbVersionJob: no scene timings and no captions → point times estimated from the script, flagged estimated', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const filed = await fileFinished(db, settings, { seconds: 100 });
  let given = null;
  const stub = async ({ timings }) => { given = timings; return { file: 'final_fb.mp4', seconds: 80, sceneIds: [], dropped: [], droppedPoints: [] }; };
  const out = await fbVersionJob({ db, settings, renderId: filed.renderId, _makeFbVersion: stub });
  assert.equal(out.timingSource, 'estimated');
  assert.equal(out.needsReview, true);
  assert.equal(given.scenes.length, filed.pkg.scenes.length, 'one estimated entry per point of the package');
  assert.equal(given.scenes[0].start, 0);
  assert.ok(Math.abs(given.scenes.at(-1).end - filed.durationS) < 1e-6);
  const words = filed.pkg.scenes.map((x) => Math.max(1, String(x.narration ?? '').split(/\s+/).filter(Boolean).length));
  const expectedFirstEnd = (filed.durationS * words[0]) / words.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(given.scenes[0].end - expectedFirstEnd) < 1e-6, `first point should take its share of the words: ${given.scenes[0].end} vs ${expectedFirstEnd}`);
});

test('fbVersionJob: the video file is missing → honest skip, nothing estimated from nothing', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const filed = await fileFinished(db, settings, { seconds: 100 });
  fs.rmSync(filed.video);
  const out = await fbVersionJob({ db, settings, renderId: filed.renderId });
  assert.ok(out.skipped);
  assert.doesNotMatch(out.skipped, /fits a Facebook Reel/);
  assert.match(out.skipped, /video file/i, 'it is the VIDEO that is missing, not a caption file');
  assert.doesNotMatch(out.skipped, /no caption file/i);
});

test('fbVersionJob: captions in another language still end in the honest skip (not an estimate over a wrong file)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const filed = await fileFinished(db, settings, { seconds: 100 });
  const srt = path.join(filed.dir, 'captions.srt');
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:10,000\nこれは違う言語の字幕です\n\n2\n00:00:10,000 --> 00:01:30,000\nまったく関係のないテキスト\n', 'utf8');
  db.run('UPDATE renders SET srt_path = ? WHERE id = ?', srt, filed.renderId);
  const out = await fbVersionJob({ db, settings, renderId: filed.renderId });
  assert.match(out.skipped, /coverage|language|match/i);
});

// ── What QC says about an estimated cut ────────────────────────────────────────────────────────

test('facebookVersionCheck: an estimated cut says the points were estimated from the script, and warns until he confirms', () => {
  const settings = { publishing: { platforms: ['facebook'] } };
  const fb = { seconds: 80, dropped: [], needsReview: true, timingSource: 'estimated' };
  const c = facebookVersionCheck({ settings, dur: 120, fb, fileExists: true });
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /estimated from the script/i);
  const done = facebookVersionCheck({ settings, dur: 120, fb: { ...fb, reviewedAt: '2026-11-03T00:00:00Z' }, fileExists: true });
  assert.equal(done.status, 'pass');
});

// 4 Nov 2026 (review M1): an estimated cut ALWAYS drops points on a long video, so the "leaves out N point(s)" branch
// answers first. The estimate caveat and the instruction to watch the joins must be in that branch too.
test('facebookVersionCheck: a REAL estimated cut (points dropped) still says the times are estimated and to watch it', () => {
  const settings = { publishing: { platforms: ['facebook'] } };
  const fb = {
    seconds: 88, needsReview: true, timingSource: 'estimated',
    dropped: ['s7', 's8'],
    droppedPoints: [{ sceneId: 's7', point: 7, seconds: 20, words: 'the last two' }, { sceneId: 's8', point: 8, seconds: 25, words: 'and the call' }],
  };
  const c = facebookVersionCheck({ settings, dur: 135.7, fb, fileExists: true });
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /leaves out 2 point/);
  assert.match(c.detail, /estimated from the script/i);
  assert.match(c.fix, /Facebook cut looks good/);
  assert.match(c.fix, /watch/i);
  // A cut from captions or a manual one is never worded as the script estimate.
  const cap = facebookVersionCheck({ settings, dur: 135.7, fb: { ...fb, timingSource: undefined }, fileExists: true });
  assert.match(cap.detail, /not confirmed yet/i);
  assert.doesNotMatch(cap.detail, /from the script/i);
  // Once he confirmed the joins, the caveat goes; the points that were left out still warn.
  const done = facebookVersionCheck({ settings, dur: 135.7, fb: { ...fb, reviewedAt: '2026-11-04T00:00:00Z' }, fileExists: true });
  assert.equal(done.status, 'warn');
  assert.doesNotMatch(done.detail, /estimated/i);
  // A measured cut (no review flag) keeps the old wording.
  const measured = facebookVersionCheck({ settings, dur: 135.7, fb: { seconds: 88, dropped: ['s8'] }, fileExists: true });
  assert.doesNotMatch(measured.detail, /estimated/i);
  assert.match(measured.fix, /^Tick this if Facebook may go without those points/);
});

// 4 Nov 2026 (review M2): the estimate trusts the package's words; if the script does not fit the video's length at a
// speaking pace, the shares are fiction and the job must skip honestly instead of cutting at invented edges.
test('speechRateCheck: the band is documented around the app speaking rate (1 to 4 words a second)', () => {
  assert.ok(MIN_WORDS_PER_SECOND < WORDS_PER_SECOND && WORDS_PER_SECOND < MAX_WORDS_PER_SECOND);
  assert.equal(MIN_WORDS_PER_SECOND, 1);
  assert.equal(MAX_WORDS_PER_SECOND, 4);
});

test('speechRateCheck: a script that fits the video at a speaking pace is plausible', () => {
  const r = speechRateCheck([scene('a', 150), scene('b', 200)], 135); // 350 words / 135 s = 2.6 words a second
  assert.equal(r.ok, true);
  assert.ok(Math.abs(r.wordsPerSecond - 350 / 135) < 1e-9);
});

test('speechRateCheck: far too many words for the video (over 4 a second) is not plausible, with a reason', () => {
  const r = speechRateCheck([scene('a', 300), scene('b', 300)], 100); // 6 a second
  assert.equal(r.ok, false);
  assert.match(r.reason, /too many words|too fast/i);
  assert.match(r.reason, /6\.0/);
});

test('speechRateCheck: far too few words (under 1 a second) is not plausible, with a reason', () => {
  const r = speechRateCheck([scene('a', 20), scene('b', 20)], 135);
  assert.equal(r.ok, false);
  assert.match(r.reason, /too few words|too slow/i);
});

test('speechRateCheck: points with no words at all are not plausible (nothing to share the video by)', () => {
  const r = speechRateCheck([scene('a', 0), scene('b', 0)], 100);
  assert.equal(r.ok, false);
  assert.equal(r.wordsPerSecond, 0);
});

test('speechRateCheck: the edges of the band are accepted; no scenes or no length is not plausible', () => {
  assert.equal(speechRateCheck([scene('a', 100)], 100).ok, true);
  assert.equal(speechRateCheck([scene('a', 400)], 100).ok, true);
  assert.equal(speechRateCheck([], 100).ok, false);
  assert.equal(speechRateCheck([scene('a', 100)], 0).ok, false);
});

test('estimateSceneTimings: does not change the scenes it is given', () => {
  const scenes = Object.freeze([Object.freeze(scene('a', 10)), Object.freeze(scene('b', 20))]);
  assert.doesNotThrow(() => estimateSceneTimings(scenes, 60));
});

test('fbVersionJob: a script that does not fit the video length (too few words) skips honestly, makes no cut', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const filed = await fileFinished(db, settings, { seconds: 100 });
  // The fixture's script is far shorter than a 100 s video would be spoken in.
  const short = { ...filed.pkg, scenes: filed.pkg.scenes.map((x) => ({ ...x, narration: 'one two' })) };
  addVersion(db, filed.contentId, short, { createdBy: 'test' });
  const verId = db.get('SELECT id FROM content_versions WHERE content_id = ? ORDER BY version_no DESC LIMIT 1', filed.contentId).id;
  db.run('UPDATE renders SET version_id = ? WHERE id = ?', verId, filed.renderId);
  let called = false;
  const out = await fbVersionJob({ db, settings, renderId: filed.renderId, _makeFbVersion: async () => { called = true; return null; } });
  assert.equal(called, false, 'no cut must be attempted over invented edges');
  assert.match(out.skipped, /words a second|too few words/i);
});

test('facebookVersionCheck: seconds of points left out by an ESTIMATED cut are shown as "about"', () => {
  const settings = { publishing: { platforms: ['facebook'] } };
  const dp = [{ sceneId: 's7', point: 7, seconds: 20, words: 'x' }];
  const est = facebookVersionCheck({ settings, dur: 135, fb: { seconds: 88, dropped: ['s7'], droppedPoints: dp, needsReview: true, timingSource: 'estimated' }, fileExists: true });
  assert.match(est.detail, /\(about 20 s\)/);
  const measured = facebookVersionCheck({ settings, dur: 135, fb: { seconds: 88, dropped: ['s7'], droppedPoints: dp }, fileExists: true });
  assert.match(measured.detail, /\(20 s\)/);
  assert.doesNotMatch(measured.detail, /about/);
});

test('fbVersionJob: a cut from derived (estimated or caption) point times is made with outsideSource; one from the render\'s own timings is not', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const filed = await fileFinished(db, settings, { seconds: 100 });
  let seen = null;
  const stub = async (opts) => { seen = opts; return { file: 'final_fb.mp4', seconds: 80, sceneIds: [], dropped: [], droppedPoints: [] }; };
  await fbVersionJob({ db, settings, renderId: filed.renderId, _makeFbVersion: stub });
  assert.equal(seen.outsideSource, true);

  const own = await fileFinished(db, settings, { seconds: 100 });
  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ scenes: own.pkg.scenes.map((s, i) => ({ sceneId: s.id, start: i * 10, end: (i + 1) * 10 })) }), own.renderId);
  await fbVersionJob({ db, settings, renderId: own.renderId, _makeFbVersion: stub });
  assert.ok(!seen.outsideSource);
});
