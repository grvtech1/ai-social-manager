// P1D D6: the Paper drawing shot maker (src/looks/adapters/riso.js). One Paper run makes every line of the video: the first shot of a
// video starts it, any other shot of the same video finds the same run. Its state is the stills step of riso_steps. No real run here.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-riso-adapter.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SHOT_ADAPTERS, VIDEO_LOOKS, looksAvailability } from '../src/looks/availability.js';
import { adapterFor, makesNow, shotStatus } from '../src/looks/shot-render.js';
import { makeRiso, MAKE_TEXT } from '../src/looks/adapters/riso.js';
import { findRisoStill } from '../src/looks/adapters/riso-still.js';
import { enqueue } from '../src/jobs/queue.js';
import { getStepById, insertStep, updateStep } from '../src/riso/steps-store.js';
import { slugFor } from '../src/riso/from-content/folder.js';
import { JPEG, SHA, putStills, risoShot, risoVideo, risoWorld } from './looks-riso-helpers.js';
import { real, routesOf } from './looks-master-helpers.js';
import { callPick, fixtureFile, reuseWorld } from './looks-reuse-helpers.js';

const pack = () => ({ sha12: SHA });
function world(over = {}) {
  const w = risoWorld('riso-adapter');
  const riso = makeRiso({ activePack: pack, root: () => w.root, ...over });
  const shot = (lineId, o) => risoShot(w.video, lineId, o);
  const reelRel = slugFor(w.video.contentId, 1);
  const counts = () => ({
    jobs: w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'riso.from_content'").n,
    steps: w.db.get("SELECT COUNT(*) AS n FROM riso_steps WHERE kind = 'stills'").n,
    shots: w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'shot.render'").n,
  });
  return { ...w, riso, shot, reelRel, counts };
}

test('Paper drawing has a shot maker, so the Make screen can offer it; Next: Check still cannot put it in the video', () => {
  assert.ok(SHOT_ADAPTERS.includes('riso'));
  assert.ok(!VIDEO_LOOKS.includes('riso'), 'a maker alone does not let Next: Check use the look');
  assert.ok(!VIDEO_LOOKS.includes('3d'));
  assert.equal(adapterFor('riso').makes, true);
  assert.ok(makesNow().includes('riso'));
  assert.equal(adapterFor('riso').look, 'riso');
  for (const fn of ['available', 'start', 'status', 'samples']) assert.equal(typeof adapterFor('riso')[fn], 'function', fn);
});

test('the button says what a press does: one run makes the Paper drawings of the whole video', () => {
  assert.equal(MAKE_TEXT, 'Makes the Paper drawings for the whole video (one run)');
  assert.equal(adapterFor('riso').makeText, MAKE_TEXT);
});

test('start: queues the Paper run of the video once, with the active pack', () => {
  const w = world();
  const started = w.riso.start({ db: w.db }, w.shot('s1'));
  assert.equal(started.state, 'queued');
  assert.deepEqual(w.counts(), { jobs: 1, steps: 1, shots: 0 }, 'a riso job and a stills step, and no shot.render job');
  const step = getStepById(w.db, started.runRef);
  assert.equal(step.kind, 'stills');
  assert.equal(step.engine_sha, SHA);
  assert.equal(started.job.id, step.job_id);
  assert.equal(started.job.status, 'queued');
});

test('start: a second line of the same video uses the same run and starts nothing new', () => {
  const w = world();
  const first = w.riso.start({ db: w.db }, w.shot('s1'));
  const second = w.riso.start({ db: w.db }, w.shot('s3'));
  assert.equal(second.runRef, first.runRef);
  assert.equal(second.job.id, first.job.id);
  assert.deepEqual(w.counts(), { jobs: 1, steps: 1, shots: 0 });
});

test('start: asks the pack once per press and hands the run function the video, the pack and "start again when it is finished"', () => {
  const calls = [];
  const w = world({ startRun: (...args) => { calls.push(args.slice(1)); return { episodeId: 'ep_x', stepId: 'rs_x', jobId: 'job_x', reused: false }; } });
  const started = w.riso.start({ db: w.db }, w.shot('s2'));
  assert.deepEqual(calls, [[w.video.contentId, SHA, { restart: true }]]);
  assert.equal(started.runRef, 'rs_x');
});

test('make it again: a finished run (with its pictures) is replaced by a new run; the old step is superseded', () => {
  for (const finished of ['done', 'accepted']) {
    const w = world();
    const first = w.riso.start({ db: w.db }, w.shot('s1'));
    putStills(w.root, { reelRel: w.reelRel, stepId: first.runRef, names: ['l01e_1.2.jpg'] });
    updateStep(w.db, first.runRef, { status: finished, resultJson: { count: 1 } });
    assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'ready', finished);
    const again = w.riso.start({ db: w.db }, w.shot('s1'));
    assert.notEqual(again.runRef, first.runRef, finished);
    assert.notEqual(again.job.id, first.job.id, finished);
    assert.equal(again.state, 'queued');
    assert.equal(getStepById(w.db, first.runRef).status, 'superseded');
    assert.equal(getStepById(w.db, again.runRef).status, 'queued');
    assert.equal(w.counts().jobs, 2);
    assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'queued', 'the line now follows the new run');
  }
});

test('make it again: a finished run whose pictures are gone (D: out) is replaced too', () => {
  const w = world();
  const first = w.riso.start({ db: w.db }, w.shot('s1'));
  updateStep(w.db, first.runRef, { status: 'done', resultJson: { count: 4 } });
  assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'gone');
  const again = w.riso.start({ db: w.db }, w.shot('s1'));
  assert.notEqual(again.runRef, first.runRef);
  assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'queued');
});

test('make it again: a run that waits or runs is not replaced (a second press finds it)', () => {
  for (const waiting of ['queued', 'running']) {
    const w = world();
    const first = w.riso.start({ db: w.db }, w.shot('s1'));
    updateStep(w.db, first.runRef, { status: waiting });
    const again = w.riso.start({ db: w.db }, w.shot('s2'));
    assert.equal(again.runRef, first.runRef, waiting);
    assert.equal(w.counts().steps, 1, waiting);
  }
});

test('the older Riso screen is unchanged: pressing its button on a finished run still finds that run', async () => {
  const w = world();
  const { startFromContent } = await import('../src/riso/from-content/start.js');
  const first = startFromContent(w.db, w.video.contentId, SHA);
  updateStep(w.db, first.stepId, { status: 'done', resultJson: { count: 1 } });
  const again = startFromContent(w.db, w.video.contentId, SHA);
  assert.deepEqual([again.stepId, again.reused], [first.stepId, true]);
});

test('start without an active pack is refused in plain words and queues nothing', () => {
  const w = world({ activePack: () => null });
  assert.throws(() => w.riso.start({ db: w.db }, w.shot('s1')), (err) => err.code === 'riso_no_engine' && err.status === 409 && /Settings/.test(err.message));
  assert.deepEqual(w.counts(), { jobs: 0, steps: 0, shots: 0 });
});

test('status: no run yet is "none"; a shot of a script that is not there is "none" too (no error)', () => {
  const w = world();
  assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'none');
  assert.equal(w.riso.status(w.db, w.shot('s1', { versionId: 'ver_nope' })).state, 'none');
});

test('status follows the stills step: queued with its place, making, ready with its picture, failed with message and fix', () => {
  const w = world();
  const ahead = enqueue(w.db, { type: 'shot.render', payload: { contentId: 'cnt_other', versionId: 'v', lineId: 's9', look: 'screen', textHash: 'x' }, runAfter: new Date(Date.now() - 5000).toISOString() });
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  const queued = w.riso.status(w.db, w.shot('s1'));
  assert.equal(queued.state, 'queued');
  assert.equal(queued.position, 2);
  assert.deepEqual(queued.ahead, [{ type: 'shot.render', contentId: '', lineId: null }], 'a job of another video is only "a job"');
  assert.equal(ahead.type, 'shot.render');
  updateStep(w.db, runRef, { status: 'running', resultJson: { phase: 'stills' } });
  assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'making');
  putStills(w.root, { reelRel: w.reelRel, stepId: runRef, names: ['l01e_1.2.jpg', 'l02e_3.4.jpg', 'l03e_5.6.jpg', 'l04e_7.8.jpg'] });
  updateStep(w.db, runRef, { status: 'done', resultJson: { count: 4 } });
  const ready = w.riso.status(w.db, w.shot('s1'));
  assert.deepEqual([ready.state, ready.previewUrl, ready.position, ready.error], ['ready', `/api/content/${w.video.contentId}/shots/s1/preview?look=riso`, null, null]);
  updateStep(w.db, runRef, { status: 'failed', error: 'No free AI picked the drawings.' });
  const failed = w.riso.status(w.db, w.shot('s1'));
  assert.equal(failed.state, 'failed');
  assert.equal(failed.error.message, 'No free AI picked the drawings.');
  assert.ok(failed.error.fix.length > 0);
  assert.equal(failed.previewUrl, null);
});

test('status: a run that waits or runs but whose job failed, was cancelled or is gone is "failed" with a plain sentence, not "making" for ever', () => {
  const gone = (db, jobId) => db.run('DELETE FROM jobs WHERE id = ?', jobId);
  const set = (status) => (db, jobId) => db.run('UPDATE jobs SET status = ? WHERE id = ?', status, jobId);
  for (const [name, stop] of [['failed', set('failed')], ['cancelled', set('cancelled')], ['missing', gone]]) {
    for (const stepStatus of ['queued', 'running']) {
      const w = world();
      const { runRef, job } = w.riso.start({ db: w.db }, w.shot('s1'));
      updateStep(w.db, runRef, { status: stepStatus });
      stop(w.db, job.id);
      const out = w.riso.status(w.db, w.shot('s1'));
      assert.equal(out.state, 'failed', `${name} job, ${stepStatus} step`);
      assert.equal(out.error.message, 'The Paper drawing run stopped. Make it again.');
      assert.ok(out.error.fix.length > 0);
      assert.equal(out.previewUrl, null);
    }
  }
});

test('status: a run whose job is still waiting or running is not called stopped (a paused job waits for D: or space)', () => {
  const w = world();
  const { runRef, job } = w.riso.start({ db: w.db }, w.shot('s1'));
  for (const jobStatus of ['queued', 'running', 'paused']) {
    w.db.run('UPDATE jobs SET status = ? WHERE id = ?', jobStatus, job.id);
    updateStep(w.db, runRef, { status: 'running' });
    assert.notEqual(w.riso.status(w.db, w.shot('s1')).state, 'failed', jobStatus);
  }
});

test('status: while the run works, the answer names the phase it is in', () => {
  const w = world();
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  assert.equal(w.riso.status(w.db, w.shot('s1')).phase, null);
  updateStep(w.db, runRef, { status: 'running', resultJson: { phase: 'drawings' } });
  assert.equal(w.riso.status(w.db, w.shot('s1')).phase, 'drawings');
});

test('status: an error with a path in it never shows the path', () => {
  const w = world();
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  updateStep(w.db, runRef, { status: 'failed', error: 'stills.mjs failed at C:\\Users\\someone\\secret\\stage: the page did not open' });
  const { error } = w.riso.status(w.db, w.shot('s1'));
  assert.doesNotMatch(error.message, /Users|secret|C:\\/);
});

test('status: every line finds its own picture; a line cut in two takes the first, and a picture that is missing says "gone"', () => {
  const w = world();
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  putStills(w.root, { reelRel: w.reelRel, stepId: runRef, names: ['l01e_1.2.jpg', 'l02e_3.4.jpg', 'l03e_5.6.jpg'] }); // the picture of line 4 is not there
  updateStep(w.db, runRef, { status: 'done', resultJson: { count: 3 } });
  assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'ready');
  assert.equal(w.riso.status(w.db, w.shot('s2')).state, 'ready');
  const lost = w.riso.status(w.db, w.shot('s3'));
  assert.equal(lost.state, 'gone');
  assert.equal(lost.previewUrl, null);
  assert.ok(lost.error.message.length > 0 && lost.error.fix.length > 0);
});

test('findRisoStill: the number of the Paper line is counted from the scenes before it (s1 = 1, s2 = 2 and 3, s3 = 4)', () => {
  const w = world();
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  putStills(w.root, { reelRel: w.reelRel, stepId: runRef, names: ['l01e_1.2.jpg', 'l02e_3.4.jpg', 'l03e_5.6.jpg', 'l04e_7.8.jpg'] });
  updateStep(w.db, runRef, { status: 'done', resultJson: { count: 4 } });
  const of = (lineId) => findRisoStill(w.db, { root: w.root, contentId: w.video.contentId, versionId: w.video.versionId, lineId });
  assert.match(of('s1'), /l01e_1\.2\.jpg$/);
  assert.match(of('s2'), /l02e_3\.4\.jpg$/);
  assert.match(of('s3'), /l04e_7\.8\.jpg$/);
  assert.equal(of('nope'), null);
});

test('findRisoStill: only a finished step has pictures to show', () => {
  const w = world();
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  putStills(w.root, { reelRel: w.reelRel, stepId: runRef, names: ['l01e_1.2.jpg'] });
  const of = () => findRisoStill(w.db, { root: w.root, contentId: w.video.contentId, versionId: w.video.versionId, lineId: 's1' });
  for (const status of ['queued', 'running', 'failed']) {
    updateStep(w.db, runRef, { status });
    assert.equal(of(), null, status);
  }
  updateStep(w.db, runRef, { status: 'accepted' });
  assert.match(of(), /l01e_1\.2\.jpg$/);
});

test('findRisoStill: a folder link that leads out of the reels folder is not followed (the status says gone)', () => {
  const w = world();
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  const dir = putStills(w.root, { reelRel: w.reelRel, stepId: runRef, names: [] });
  const outside = fs.mkdtempSync(path.join(path.dirname(w.root), 'outside-'));
  fs.writeFileSync(path.join(outside, 'l01e_1.2.jpg'), JPEG);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.symlinkSync(outside, dir, 'junction'); // a junction needs no special right on Windows
  try {
    updateStep(w.db, runRef, { status: 'done', resultJson: { count: 1 } });
    assert.equal(findRisoStill(w.db, { root: w.root, contentId: w.video.contentId, versionId: w.video.versionId, lineId: 's1' }), null);
    assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'gone');
  } finally {
    fs.unlinkSync(dir);
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('status: the run of an older script is not the run of this one (each script version has its own Paper folder)', () => {
  const w = world();
  w.riso.start({ db: w.db }, w.shot('s1'));
  const newer = risoVideo(w.db, { id: w.video.contentId, versionNo: 2 });
  assert.equal(w.riso.status(w.db, risoShot(newer, 's1')).state, 'none');
  assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'queued', 'the older one is as it was');
});

test('start and status leave their input alone and answer with new frozen objects', () => {
  const w = world();
  const given = Object.freeze(w.shot('s1'));
  const started = w.riso.start({ db: w.db }, given);
  const status = w.riso.status(w.db, given);
  assert.ok(Object.isFrozen(started) && Object.isFrozen(status) && Object.isFrozen(status.ahead));
  assert.deepEqual(given, w.shot('s1'));
});

test('through the registry: shotStatus reads the Paper step too', () => {
  const w = world();
  assert.equal(shotStatus(w.db, w.shot('s1')).state, 'none');
});

test('available: it reads the availability answer (a look that was not checked is not available)', () => {
  const availability = { riso: { available: false, reason: 'Paper drawing is switched off.', fix: 'Turn on Paper drawing in Settings.' } };
  assert.deepEqual(adapterFor('riso').available({ availability }), { available: false, reason: 'Paper drawing is switched off.', fix: 'Turn on Paper drawing in Settings.' });
  assert.equal(adapterFor('riso').available({}).available, false);
});

test('wording: a refusal of the Paper run says "Paper drawing", never "Riso", and keeps its code', () => {
  const cases = [
    ['riso_language', "UPDATE content_items SET language = 'english'"],
    ['riso_state', "UPDATE content_items SET state = 'idea'"],
  ];
  for (const [code, sql] of cases) {
    const w = world();
    w.db.run(`${sql} WHERE id = ?`, w.video.contentId);
    assert.throws(() => w.riso.start({ db: w.db }, w.shot('s1')), (err) => err.code === code && err.status === 409 && /Paper drawing/.test(err.message) && !/riso/i.test(err.message), code);
    assert.equal(w.counts().jobs, 0, code);
  }
});

test('wording: the plain error of a failed Paper step never says "Riso" either', () => {
  const w = world();
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  updateStep(w.db, runRef, { status: 'failed', error: 'The Riso reels folder is not set up on this computer.' });
  const { error } = w.riso.status(w.db, w.shot('s1'));
  assert.match(error.message, /Paper drawing/);
  assert.doesNotMatch(error.message, /riso/i);
});

test('a scene with no spoken words has no Paper drawing: a plain state with a Fix, not "gone" and not D:', () => {
  const w = world();
  const video = risoVideo(w.db, { id: 'cnt_nowords', scenes: [{ id: 'a', narration: 'Aap ChatGPT ko expert bolte ho?' }, { id: 'b', narration: '' }, { id: 'c', narration: '  ' }] });
  const shot = (lineId) => risoShot(video, lineId);
  for (const id of ['b', 'c']) {
    const none = w.riso.status(w.db, shot(id));
    assert.equal(none.state, 'failed', `${id}, no run yet`);
    assert.equal(none.error.message, 'This line has no spoken words, so it has no Paper drawing.');
    assert.equal(none.error.fix, 'Choose another look for this line.');
  }
  const { runRef } = w.riso.start({ db: w.db }, shot('a'));
  putStills(w.root, { reelRel: slugFor('cnt_nowords', 1), stepId: runRef, names: ['l01e_1.2.jpg'] });
  updateStep(w.db, runRef, { status: 'done', resultJson: { count: 1 } });
  assert.equal(w.riso.status(w.db, shot('a')).state, 'ready');
  const done = w.riso.status(w.db, shot('b'));
  assert.equal(done.state, 'failed');
  assert.doesNotMatch(done.error.fix + done.error.message, /D:|gone/);
});

test('findRisoStill: an empty reels folder name finds nothing (never the folder the app runs in)', () => {
  const w = world();
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  updateStep(w.db, runRef, { status: 'done', resultJson: { count: 1 } });
  for (const root of ['', '   ', undefined, null, 'reels']) {
    assert.equal(findRisoStill(w.db, { root, contentId: w.video.contentId, versionId: w.video.versionId, lineId: 's1' }), null, String(root));
    assert.equal(makeRiso({ root: () => root }).status(w.db, w.shot('s1')).state, 'gone', String(root));
  }
});

test('findRisoStill: a picture that vanishes while it is looked at is "gone", never an error', (t) => {
  const w = world();
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  putStills(w.root, { reelRel: w.reelRel, stepId: runRef, names: ['l01e_1.2.jpg'] });
  updateStep(w.db, runRef, { status: 'done', resultJson: { count: 1 } });
  const real = fs.statSync;
  t.mock.method(fs, 'statSync', (file, ...rest) => {
    if (String(file).endsWith('.jpg')) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    return real(file, ...rest);
  });
  assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'gone');
  assert.equal(findRisoStill(w.db, { root: w.root, contentId: w.video.contentId, versionId: w.video.versionId, lineId: 's1' }), null);
});

test('status: only the stills step made for this script version counts (a stills step of the older route is another thing)', () => {
  const w = world();
  const { runRef } = w.riso.start({ db: w.db }, w.shot('s1'));
  const episode = w.db.get('SELECT id FROM riso_episodes WHERE reel_rel = ?', w.reelRel);
  insertStep(w.db, { episodeId: episode.id, kind: 'stills', status: 'done', inputKey: 'stills:from-the-older-route' });
  assert.equal(w.riso.status(w.db, w.shot('s1')).state, 'queued');
  assert.equal(findRisoStill(w.db, { root: w.root, contentId: w.video.contentId, versionId: w.video.versionId, lineId: 's1' }), null);
  assert.equal(getStepById(w.db, runRef).status, 'queued');
});

// What must hold for Paper drawing to be made: the switch, the active pack and the D: drive.
const check = (id, level) => ({ id, ok: level === 'ok', level, message: id, fix: level === 'ok' ? '' : 'Fix it.' });
const CHECKS = [check('disk', 'ok'), check('drive-d', 'ok')];
const SIGNALS = { madeAs: 'presenter', hasFace: true, risoPack: { sha12: SHA }, hasSource: true, hasBrowser: true }; // no shotAdapters: the real list decides
const availability = (over = {}) => looksAvailability({ checks: CHECKS, settings: { risoReels: { enabled: true } }, signals: SIGNALS, ...over }).riso;

test('availability: with the switch on, the pack active and D: there, Paper drawing can be made (the real maker list)', () => {
  assert.deepEqual(availability(), { available: true, reason: 'Ready.', fix: '', waits: 'none' });
});

test('availability: a script that is not Hinglish makes Paper drawing unavailable up front, with a reason and a Fix; no word about it is not a "no"', () => {
  const notHinglish = availability({ signals: { ...SIGNALS, hinglish: false } });
  assert.equal(notHinglish.available, false);
  assert.match(notHinglish.reason, /Hinglish/);
  assert.ok(notHinglish.fix.length > 5);
  assert.doesNotMatch(notHinglish.reason + notHinglish.fix, /riso/i);
  assert.equal(availability({ signals: { ...SIGNALS, hinglish: true } }).available, true);
  assert.equal(availability().available, true);
});

test('availability: the switch off, no pack or no D: drive each say why, in plain English, with a Fix', () => {
  const off = availability({ settings: { risoReels: { enabled: false } } });
  const noPack = availability({ signals: { ...SIGNALS, risoPack: null } });
  const noDrive = availability({ checks: [check('disk', 'ok'), check('drive-d', 'warn')] });
  assert.deepEqual([off.available, noPack.available, noDrive.available], [false, false, false]);
  assert.match(off.reason, /switched off/);
  assert.match(noPack.reason, /No Paper drawing pack/);
  assert.match(noDrive.reason, /second drive is not connected/);
  assert.equal(noDrive.waits, 'drive');
  for (const a of [off, noPack, noDrive]) assert.ok(a.fix.length > 5);
});

// ---- P08 C5: his own Paper drawing is a saved shot, never a Paper run ----

test('P08 C5: picking his own Paper drawing starts no Paper run: the start function is not called, no job, step or episode is added, and Next: Check still has no Paper look', real, async (t) => {
  const w = reuseWorld(t, { promotion: true });
  const started = [];
  const spied = makeRiso({ activePack: pack, startRun: (...args) => { started.push(args); throw new Error('a pick must not start a run'); } });
  const counts = () => ({
    jobs: w.db.get('SELECT COUNT(*) AS n FROM jobs').n,
    steps: w.db.get('SELECT COUNT(*) AS n FROM riso_steps').n,
    episodes: w.db.get('SELECT COUNT(*) AS n FROM riso_episodes').n,
  });
  const before = counts();
  const reply = await callPick(routesOf(w), w, 's2', { kind: 'drawing', file: await fixtureFile('png') });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.deepEqual(counts(), before, 'the jobs, the Paper steps and the episodes are as they were');
  assert.deepEqual(started, []);
  const read = spied.status(w.db, { contentId: w.item.id, versionId: w.version.id, lineId: 's2', look: 'riso' });
  assert.equal(read.state, 'none', 'the Paper maker sees no run: the pick is a saved shot, not a run');
  assert.deepEqual(started, [], 'reading the line does not start one either');
  assert.deepEqual([...VIDEO_LOOKS], ['face', 'text', 'screen', 'clip'], 'a saved Paper drawing goes in as an AI clip; the look itself is still not a video look');
});

test('P08 C5: the code of a pick names neither the Paper maker, nor its start function, nor the shot start (a direct import check)', () => {
  for (const name of ['src/looks/shot-reuse.js', 'src/looks/reuse-media.js', 'src/looks/pick-rows.js', 'src/looks/stage-timeline.js', 'src/web/upload-head.js']) {
    const src = fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /adapters\/riso\.js|from-content\/start|startFromContent|startShot|shot-render\.js/, name);
  }
});
