// P1D D5: the AI clip shot maker (src/looks/adapters/clip.js, src/looks/clip-rows.js). It asks for a PREVIEW run (nothing attached) and
// reads the newest ai_clip_runs row of the line. Run rows are written by hand here: no Kaggle, no network, no FFmpeg.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { getClipRun } from '../src/cloud/ai-clips.js';
import { SHOT_ADAPTERS, VIDEO_LOOKS, looksAvailability } from '../src/looks/availability.js';
import { ADAPTERS, adapterFor, makesNow, shotStatus, startShot } from '../src/looks/shot-render.js';
import { CLIPS_PER_MIX, LIMITS } from '../src/looks/limits.js';
import { LOOKS } from '../src/looks/catalog.js';
import { mixLooks } from '../src/looks/mix.js';
import { lineHash } from '../src/looks/text-hash.js';
import { makeState } from '../src/looks/make-state.js';
import { setOwnerLook } from '../src/looks/service.js';
import { applyLooksToVideo } from '../src/looks/apply-service.js';
import { validatePackage } from '../src/content/package-schema.js';
import { currentVersion } from '../src/content/store.js';
import { OK_CHECKS, SIGNAL_DEPS, approvalState, clipAsset, clipRun as runRow, setupScript } from './looks-make-helpers.js';

const clipsToken = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_main' };
const SHOT_TEXT = 'Close-up of two hands moving paper cards along one fixed line on a wooden desk, step by step.';

/** A scripted video whose lines carry the shot written with the script (a clip is made from it). */
const scripted = () => setupScript({ mutate: (p) => ({ ...p, scenes: p.scenes.map((s) => ({ ...s, aiPrompt: SHOT_TEXT })) }) });
const withToken = (f) => ({ ...f.ctx, secrets: clipsToken });
const shotOf = (f, lineId, over = {}) => ({ contentId: f.item.id, versionId: f.version.id, lineId, look: 'clip', textHash: lineHash(f.pkg.scenes.find((s) => s.id === lineId).narration), ...over });

const statusOf = (f, lineId = 's2') => shotStatus(f.db, shotOf(f, lineId));

test('the registry: clip has a shot maker, it is not instant, and both lists name it', () => {
  assert.equal(ADAPTERS.clip.makes, true);
  assert.equal(ADAPTERS.clip.instant, false);
  assert.equal(adapterFor('clip').look, 'clip');
  assert.ok(SHOT_ADAPTERS.includes('clip'));
  assert.ok(VIDEO_LOOKS.includes('clip'));
  assert.ok(makesNow().includes('clip'));
});

test('start: asks for a preview run of this one line and nothing else is written (no version, no render, no approval change)', () => {
  const f = scripted();
  const before = approvalState(f.db, f.item.id);
  const started = startShot(withToken(f), shotOf(f, 's2'));
  assert.equal(started.state, 'queued');
  assert.match(started.runRef, /^acr_/);
  const run = getClipRun(f.db, started.runRef);
  assert.equal(run.status, 'queued');
  assert.equal(run.version_id, f.version.id);
  assert.deepEqual(run.tasks.map((t) => [t.sceneId, t.preview]), [['s2', true]]);
  assert.deepEqual({ id: started.job.id, status: started.job.status }, { id: run.id, status: 'queued' });
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'aiclips.dispatch'").n, 1);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 0);
  const after = JSON.parse(approvalState(f.db, f.item.id));
  assert.deepEqual({ ...after, jobs: 0 }, { ...JSON.parse(before), jobs: 0 }, 'versions, approvals and posts are as they were');
  assert.equal(statusOf(f).state, 'queued');
});

test('start refuses plainly: no Kaggle sign-in, a run under way for the video, the opening line; nothing is written', () => {
  const f = scripted();
  assert.throws(() => startShot({ ...f.ctx, secrets: { has: () => false } }, shotOf(f, 's2')), (e) => e.code === 'kaggle_token_missing');
  assert.throws(() => startShot(withToken(f), shotOf(f, 's1')), /opening stays/);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM ai_clip_runs').n, 0);
  startShot(withToken(f), shotOf(f, 's2'));
  assert.throws(() => startShot(withToken(f), shotOf(f, 's3')), /One AI clip is made at a time for this video\. It starts when the one being made is done\./);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM ai_clip_runs').n, 1);
});

test('status: no run is "none"; queued, uploading and processing are "queued"; running and importing are "making"', () => {
  const f = scripted();
  assert.equal(statusOf(f).state, 'none');
  const row = (status) => { f.db.run('DELETE FROM ai_clip_runs'); runRow(f, { status }); return statusOf(f).state; };
  assert.deepEqual(['queued', 'uploading', 'processing'].map(row), ['queued', 'queued', 'queued']);
  assert.deepEqual(['running', 'importing'].map(row), ['making', 'making']);
  assert.equal(row('cancelled'), 'none', 'a cancelled run made nothing');
  const s = statusOf(f);
  assert.deepEqual([s.progress, s.position, s.previewUrl, s.error], [null, null, null, null]);
  assert.ok(Object.isFrozen(s));
});

test('status: a finished run whose clip is kept is "ready" with its length; the newest run of the line wins', () => {
  const f = scripted();
  runRow(f, { status: 'failed', error: 'Kaggle took longer than 90 minutes' });
  assert.equal(statusOf(f).state, 'failed');
  const assetId = clipAsset(f);
  runRow(f, { status: 'done', result: { attached: [], clips: [{ sceneId: 's2', assetId }] } });
  const s = statusOf(f);
  assert.equal(s.state, 'ready');
  assert.equal(s.seconds, 5);
  assert.equal(s.error, null);
  runRow(f, { status: 'queued' });
  assert.equal(statusOf(f).state, 'queued', 'a newer run is the one that counts');
});

test('status: a failed run shows its error cleaned (no paths, no keys) with "Try again later or choose another look"', () => {
  const f = scripted();
  runRow(f, { status: 'failed', error: 'the Kaggle run stopped (ERROR: CUDA out of memory) at C:\\Users\\someone\\data\\aiclips\\run\\x.py' });
  const s = statusOf(f);
  assert.equal(s.state, 'failed');
  assert.match(s.error.message, /CUDA out of memory/);
  assert.doesNotMatch(s.error.message, /Users|someone|\\/);
  assert.equal(s.error.fix, 'Try again later or choose another look.');
  runRow(f, { status: 'failed', error: 'token KGAT_abcdefgh12345678 was refused' });
  assert.doesNotMatch(statusOf(f).error.message, /KGAT_/);
});

test('status: a run that finished without this line\'s clip says why it did not come back', () => {
  const f = scripted();
  runRow(f, { status: 'done', result: { attached: [], clips: [], failed: ['s2: the clip cannot be used (it is not an MP4 file)'] } });
  const s = statusOf(f);
  assert.equal(s.state, 'failed');
  assert.match(s.error.message, /the clip cannot be used/);
  assert.doesNotMatch(s.error.message, /^s2:/);
});

test('status: only this line, this video and this script version count; a clip whose file is gone is "gone"', () => {
  const f = scripted();
  runRow(f, { status: 'running', lines: ['s3'] });
  assert.equal(statusOf(f, 's2').state, 'none', 'another line');
  assert.equal(statusOf(f, 's3').state, 'making', 'its own line');
  assert.equal(shotStatus(f.db, shotOf(f, 's3', { versionId: 'ver_newer' })).state, 'none', 'a script written since: the run belongs to the older one');
  const assetId = clipAsset(f, { file: false });
  runRow(f, { status: 'done', result: { attached: [], clips: [{ sceneId: 's2', assetId }] } });
  const s = statusOf(f);
  assert.equal(s.state, 'gone');
  assert.equal(s.error.fix, 'Make this shot again.');
});

test('availability: the clip look needs the Kaggle sign-in and the Kaggle hours, and never suggests another account', () => {
  const signals = { madeAs: 'face', hasFace: true, engineMissing: [], risoPack: null, clipsToken: true, kaggleOver: false, hasSource: true, hasBrowser: true, shotAdapters: SHOT_ADAPTERS };
  const ask = (over) => looksAvailability({ checks: OK_CHECKS, settings: {}, signals: { ...signals, ...over }, looks: ['clip'] }).clip;
  assert.equal(ask({}).available, true);
  const noToken = ask({ clipsToken: false });
  assert.equal(noToken.available, false);
  const used = ask({ kaggleOver: true });
  assert.equal(used.available, false);
  assert.equal(used.waits, 'kaggle');
  assert.doesNotMatch(`${noToken.reason} ${noToken.fix} ${used.reason} ${used.fix}`, /another account|different account|switch/i);
  assert.equal(adapterFor('clip').available({ availability: { clip: used } }).available, false);
});

test('the mix plans at most CLIPS_PER_MIX AI clips now that the look has a maker', () => {
  const signals = { madeAs: 'face', hasFace: true, engineMissing: [], risoPack: null, clipsToken: true, kaggleOver: false, hasSource: true, hasBrowser: true, shotAdapters: SHOT_ADAPTERS };
  const availability = looksAvailability({ checks: OK_CHECKS, settings: {}, signals });
  const roles = ['hook', 'context', 'context', 'hook', 'context', 'hook', 'context', 'context', 'hook', 'context'];
  const lines = roles.map((role, i) => ({ lineId: `s${i + 1}`, role, look: null, source: null }));
  const out = mixLooks({ lines, looks: LOOKS, availability, locked: [], limits: LIMITS });
  const clips = out.assignments.filter((a) => a.look === 'clip').length;
  assert.ok(clips >= 1 && clips <= CLIPS_PER_MIX, `${clips} clips`);
});

test('the Make screen shows the clip of a line: making, then ready (read only)', async () => {
  const f = scripted();
  setOwnerLook(f.ctx, f.item.id, 's2', { look: 'clip', rev: 0 });
  const shotsOfState = async () => (await makeState(withToken(f), f.item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS })).shots.find((s) => s.lineId === 's2');
  assert.equal((await shotsOfState()).state, 'none');
  runRow(f, { status: 'running' });
  assert.equal((await shotsOfState()).state, 'making');
  const assetId = clipAsset(f);
  runRow(f, { status: 'done', result: { attached: [], clips: [{ sceneId: 's2', assetId }] } });
  const ready = await shotsOfState();
  assert.equal(ready.state, 'ready');
  assert.equal(ready.seconds, 5);
  assert.equal('assetId' in ready, false, 'the screen is not given the asset id');
});

/** A video whose every line has a look: the lines in `clips` are the AI clips, the rest his face. */
function clipVideo(clips = ['s2'], mutate = undefined) {
  const f = mutate ? setupScript({ mutate: (p) => mutate({ ...p, scenes: p.scenes.map((s) => ({ ...s, aiPrompt: SHOT_TEXT })) }) }) : scripted();
  for (const id of f.lineIds) setOwnerLook(f.ctx, f.item.id, id, { look: clips.includes(id) ? 'clip' : 'face', rev: 0 });
  return f;
}
// The page sends the version it showed; here the "page" has just loaded the current one.
const applyNow = (f) => applyLooksToVideo(withToken(f), f.item.id, { confirm: false, versionId: currentVersion(f.db, f.item.id).id }, { checks: OK_CHECKS, deps: SIGNAL_DEPS });

test('Next: Check puts the made clip into the video: one version, one render, the clip on its line, the AI disclosure set', async () => {
  const f = clipVideo();
  const assetId = clipAsset(f);
  runRow(f, { status: 'done', result: { attached: [], clips: [{ sceneId: 's2', assetId }] } });
  const versions = () => f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.item.id).n;
  const before = versions();
  const out = await applyNow(f);
  assert.equal(versions(), before + 1, 'exactly one new version');
  assert.equal(out.job?.status, 'queued', 'and its render');
  const pkg = currentVersion(f.db, f.item.id).package;
  const s2 = pkg.scenes.find((s) => s.id === 's2');
  assert.deepEqual([s2.broll.kind, s2.broll.assetId, s2.broll.prompt], ['ai', assetId, SHOT_TEXT]);
  assert.equal(pkg.disclosures.syntheticVideo, true, 'an AI clip is disclosed');
  assert.ok(validatePackage(pkg).ok, JSON.stringify(validatePackage(pkg).issues));
});

test('Next: Check will not go on while the clip is not made: it names the shot', async () => {
  const f = clipVideo();
  runRow(f, { status: 'failed', error: 'It stopped.' }); // a run being made is refused earlier, as shot_job_active (see below)
  const before = approvalState(f.db, f.item.id);
  await assert.rejects(applyNow(f), (e) => e.code === 'shots_not_made' && /Shot 2 is not made yet/.test(e.message));
  assert.equal(approvalState(f.db, f.item.id), before, 'a refusal writes nothing');
});

// ---- round 3 ----

const LIMIT_WORDS = (shots) => `This video can have at most ${CLIPS_PER_MIX} AI clips. Choose another look for ${shots}.`;

test('one run at a time: a second clip while one is queued or making is refused in the screen\'s own words (no Studio pointer), nothing queued', () => {
  const f = scripted();
  runRow(f, { status: 'running', lines: ['s2'] });
  const before = f.db.get('SELECT COUNT(*) AS n FROM ai_clip_runs').n;
  assert.throws(
    () => startShot(withToken(f), shotOf(f, 's3')),
    (e) => e.code === 'clip_run_active' && e.status === 409
      && e.message === 'One AI clip is made at a time for this video. It starts when the one being made is done.'
      && !/studio/i.test(`${e.message} ${e.hint}`),
  );
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM ai_clip_runs').n, before);
  f.db.run("UPDATE ai_clip_runs SET status = 'done'");
  assert.equal(startShot(withToken(f), shotOf(f, 's3')).state, 'queued', 'when the one being made is done the next may start');
});

test('a newer cancelled run does not hide the clip an earlier run made', () => {
  const f = scripted();
  const assetId = clipAsset(f);
  runRow(f, { status: 'done', result: { attached: [], clips: [{ sceneId: 's2', assetId }] } });
  runRow(f, { status: 'cancelled' });
  assert.equal(statusOf(f).state, 'ready');
  runRow(f, { status: 'queued' });
  assert.equal(statusOf(f).state, 'queued', 'a live newer run still counts');
});

test('Next: Check refuses a third AI clip and names its shot; two are fine', async () => {
  const f = clipVideo(['s2', 's3', 's4']);
  assert.ok(f.lineIds.length >= 5);
  const before = approvalState(f.db, f.item.id);
  await assert.rejects(applyNow(f), (e) => e.code === 'clip_limit' && e.status === 409 && e.message === LIMIT_WORDS('shot 4'));
  assert.equal(approvalState(f.db, f.item.id), before, 'a refusal writes nothing');
  const g = clipVideo(['s2', 's3', 's4', 's5']);
  await assert.rejects(applyNow(g), (e) => e.message === LIMIT_WORDS('shots 4 and 5'));
});

test('the limit counts the clips the video already shows too', async () => {
  const shows = (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s) => (['s2', 's3'].includes(s.id) ? { ...s, broll: { kind: 'ai', assetId: 'ast_shown', prompt: 'a robot' }, layout: 'split' } : s)) });
  const f = clipVideo(['s2', 's3', 's4'], shows);
  await assert.rejects(applyNow(f), (e) => e.code === 'clip_limit' && e.message === LIMIT_WORDS('shot 4'));
  const two = clipVideo(['s2', 's3'], shows);
  const out = await applyNow(two);
  assert.equal(out.job, null, 'two clips that the video shows already: nothing to put in');
});

test('Next: Check puts two made clips in', async () => {
  const f = clipVideo(['s2', 's3']);
  for (const id of ['s2', 's3']) runRow(f, { status: 'done', lines: [id], result: { attached: [], clips: [{ sceneId: id, assetId: clipAsset(f) }] } });
  const out = await applyNow(f);
  assert.equal(out.job?.status, 'queued');
  const pkg = currentVersion(f.db, f.item.id).package;
  assert.deepEqual(pkg.scenes.filter((s) => s.broll?.kind === 'ai').map((s) => s.id), ['s2', 's3']);
});

test('Next: Check will not go on while a clip is being made, and names the shot', async () => {
  const f = clipVideo(['s2']);
  runRow(f, { status: 'done', result: { attached: [], clips: [{ sceneId: 's2', assetId: clipAsset(f) }] } });
  for (const status of ['queued', 'uploading', 'processing', 'running', 'importing']) {
    const id = runRow(f, { status, lines: ['s2'] });
    const before = approvalState(f.db, f.item.id);
    await assert.rejects(applyNow(f), (e) => e.code === 'shot_job_active' && /^Shot 2 is still being made\.$/.test(e.message), status);
    assert.equal(approvalState(f.db, f.item.id), before);
    f.db.run("UPDATE ai_clip_runs SET status = 'cancelled' WHERE id = ?", id);
  }
  assert.equal((await applyNow(f)).job?.status, 'queued', 'with the run cancelled the made clip goes in');
});
