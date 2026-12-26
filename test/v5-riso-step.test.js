// public/v5/features/riso/step.model.js: the one next step of a paper reel, from the server's own answers (old, failed and stale steps among them).
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep, sheetRows, warningOf, isBusy, jobsOfReel } from '../public/v5/features/riso/step.model.js';

let n = 0;
/** A step as GET /api/riso/episodes/:id gives it. */
const step = (kind, status, result = null, more = {}) => ({
  id: more.id ?? `rs_${kind}_${++n}`, episode_id: 'ep1', kind, status, parent_id: null, stale: false, error: null,
  result_json: result ? JSON.stringify(result) : null, ...more,
});
const answer = (steps, more = {}) => ({
  episode: { id: 'ep1', content_id: null }, steps, activeVoiceRunId: null,
  readiness: { stage: 'voice_ready', unitCount: 6, scriptLines: 7, checks: [] },
  video: { contentId: 'cnt1', refusal: null, sent: null }, ...more,
});
const job = (type, status, payload, more = {}) => ({ id: `job_${++n}`, type, status, payload, last_error: null, ...more });

const guess = () => step('stills', 'done', { estimated: true, contentId: 'cnt1' }, { id: 'guess' });
const voice = () => step('voice', 'done', { runDir: 'rvr_1' }, { id: 'voice1' });
const pick = (status = 'accepted', more = {}) => step('pick', status, { voiceDir: 'vo_v1', missing: [] }, { id: 'pick1', parent_id: 'voice1', ...more });
const timing = () => step('timeline', 'done', { voiceDir: 'vo_v1' }, { id: 'tl1', parent_id: 'pick1' });
const pictures = (status = 'accepted') => step('stills', status, { voiceDir: 'vo_v1' }, { id: 'st1', parent_id: 'tl1' });
const render = (voiceDir = 'vo_v1', status = 'done') => step('render', status, { voiceDir }, { id: 'rd1' });
const gate = (allOk = true) => step('gate', allOk ? 'done' : 'failed', { allOk, failed: allOk ? [] : ['loudness: too quiet'] }, { id: 'gt1', parent_id: 'rd1' });
const made = () => [gate(), render(), pictures(), timing(), pick(), voice(), guess()];

const is = (detail, key, act, jobs) => {
  const next = nextStep(detail, jobs);
  assert.deepEqual([next.key, next.act], [key, act], next.sentence);
  return next;
};

test('a new reel from a script: the voice is next, with the lines it will read', () => {
  const next = is(answer([guess()]), 'voice', 'voice-ask');
  assert.match(next.sentence, /^6 lines will be read/);
  const rows = sheetRows(answer([guess()]));
  assert.deepEqual(rows.map((r) => r.state), ['done', 'done', 'now', 'later', 'later', 'later', 'later', 'later']);
  assert.equal(rows[0].text, '7 lines from your script');
});

test('the first drawings are being made: nothing to press yet', () => {
  const next = is(answer([step('stills', 'running', { estimated: true })], { readiness: null }), 'guess', null);
  assert.equal(next.kind, 'working');
});

test('the first drawings failed and there is no reel folder: draw them again, with the reason', () => {
  const failed = step('stills', 'failed', { estimated: true }, { error: 'The free AI is not answering right now.' });
  const next = is(answer([failed], { readiness: null }), 'guess', 'redraw');
  assert.match(next.sentence, /free AI is not answering/);
  // With the folder there, the voice does not wait for a look.
  is(answer([failed]), 'voice', 'voice-ask');
});

test('a voice run that goes can be stopped; a failed one says why and offers the voice again', () => {
  const next = is(answer([step('voice', 'running', null, { id: 'voice1' }), guess()], { activeVoiceRunId: 'rvr_1' }), 'voice', null);
  assert.deepEqual([next.kind, next.stop], ['working', 'voice-stop']);
  const failed = is(answer([step('voice', 'failed', null, { error: 'Kaggle stopped the run.' }), guess()]), 'voice', 'voice-ask');
  assert.match(failed.sentence, /Kaggle stopped the run/);
});

test('takes: choose them, listen and use them, and again after a new voice', () => {
  is(answer([voice()]), 'takes', 'pick');
  is(answer([pick('running'), voice()]), 'takes', null);
  const use = is(answer([pick('done'), voice()]), 'takes', 'use');
  assert.equal(use.stepId, 'pick1');
  const missing = nextStep(answer([step('pick', 'done', { voiceDir: 'vo_v1', missing: ['u1', 'u2'] }, { parent_id: 'voice1' }), voice()]));
  assert.match(missing.sentence, /^2 lines miss a word/);
  const stale = is(answer([pick('accepted', { parent_id: 'voice0' }), voice()]), 'takes', 'pick');
  assert.match(stale.sentence, /made the voice again/);
});

test('timing then pictures; a stale one is made again', () => {
  is(answer([pick(), voice()]), 'timing', 'timing');
  is(answer([timing(), pick(), voice()]), 'pictures', 'stills');
  assert.equal(is(answer([pictures('done'), timing(), pick(), voice()]), 'pictures', 'pictures-ok').stepId, 'st1');
  // A new accepted take choice: the old timing (the server marks it stale) is made again.
  const newer = step('pick', 'accepted', { voiceDir: 'vo_v2' }, { id: 'pick2', parent_id: 'voice1' });
  const next = is(answer([newer, { ...timing(), stale: true }, pick('superseded'), voice()]), 'timing', 'timing');
  assert.match(next.sentence, /voice changed/);
});

test('the video: make it, watch it being made, check it', () => {
  const ready = [pictures(), timing(), pick(), voice()];
  is(answer(ready), 'video', 'render');
  const queued = is(answer(ready), 'video', null, [job('riso.render', 'queued', { episodeId: 'ep1' })]);
  assert.equal(queued.stop, 'video-unqueue');
  assert.equal(is(answer([render('vo_v1', 'running'), ...ready]), 'video', null).stop, 'video-stop');
  is(answer([render(), ...ready]), 'video', null, [job('riso.gate', 'running', { stepId: 'rd1' })]);
  const unchecked = is(answer([render(), ...ready]), 'video', 'render');
  assert.match(unchecked.sentence, /check of this video did not run/);
  const failed = is(answer([gate(false), render(), ...ready]), 'video', 'render');
  assert.match(failed.sentence, /too quiet/);
});

test('a video made with an older voice is made again', () => {
  const newer = step('pick', 'accepted', { voiceDir: 'vo_v2' }, { id: 'pick2', parent_id: 'voice1' });
  const tl = step('timeline', 'done', { voiceDir: 'vo_v2' }, { id: 'tl2', parent_id: 'pick2' });
  const st = step('stills', 'accepted', { voiceDir: 'vo_v2' }, { id: 'st2', parent_id: 'tl2' });
  const next = is(answer([st, tl, newer, gate(), render(), voice()]), 'video', 'render');
  assert.match(next.sentence, /voice changed after the last video/);
});

test('a render job that stopped before it began says why', () => {
  const next = is(answer([pictures(), timing(), pick(), voice()]), 'video', 'render', [job('riso.render', 'failed', { episodeId: 'ep1' }, { last_error: 'Not enough disk space.' })]);
  assert.match(next.sentence, /Not enough disk space/);
});

test('send to Check, sending, sent, and blocked in plain words', () => {
  const ready = is(answer(made()), 'send', 'send');
  assert.match(ready.sentence, /not approved and not posted/);
  assert.equal(is(answer(made()), 'send', null, [job('riso.file', 'running', { episodeId: 'ep1', mode: 'save' })]).kind, 'working');
  const sent = answer(made(), { video: { contentId: 'cnt1', refusal: null, sent: { renderStepId: 'rd1' } } });
  const done = is(sent, 'send', 'open-check');
  assert.equal(done.kind, 'done');
  assert.ok(sheetRows(sent).every((r) => r.state === 'done'));
  const blocked = is(answer(made(), { video: { contentId: 'cnt1', refusal: { code: 'riso_live', message: 'This video is already live.' }, sent: null } }), 'send', null);
  assert.equal(blocked.kind, 'blocked');
  assert.match(blocked.sentence, /already live/);
  // A newer video than the one that was sent is offered again.
  is(answer(made(), { video: { contentId: 'cnt1', refusal: null, sent: { renderStepId: 'rd0' } } }), 'send', 'send');
});

test('a warning while he still works, when the reel could not go back', () => {
  const detail = answer([guess()], { video: { contentId: 'cnt1', refusal: { code: 'riso_script_changed', message: 'The script changed.' }, sent: null } });
  assert.match(warningOf(detail, nextStep(detail)), /cannot go into its video. The script changed/);
  const busy = answer([guess()], { video: { contentId: 'cnt1', refusal: { code: 'riso_busy', message: 'x' }, sent: null } });
  assert.equal(warningOf(busy, nextStep(busy)), null);
});

test('a reel made outside the app is checked, then saved as a draft', () => {
  const hand = (extra, steps = made()) => answer([...extra, ...steps.filter((s) => s.id !== 'guess')], { video: null });
  is(hand([]), 'send', 'file-check');
  assert.ok(!sheetRows(hand([])).some((r) => r.key === 'guess'));
  const ok = step('file', 'done', { dryRun: true, guards: [{ name: 'faststart', ok: true }] });
  is(hand([ok]), 'send', 'file-save');
  const bad = step('file', 'done', { dryRun: true, guards: [{ name: 'faststart', ok: false, detail: 'x' }] });
  is(hand([bad]), 'send', 'file-check');
  const saved = step('file', 'done', { contentId: 'cnt9' });
  assert.equal(is(hand([saved, ok]), 'send', 'open-check').contentId, 'cnt9');
});

test('only the jobs of this reel count, and work going on keeps the page reading', () => {
  const detail = answer([pick(), voice()]);
  const mine = job('riso.timeline', 'running', { stepId: 'pick1' });
  const other = job('riso.render', 'running', { episodeId: 'ep2' });
  assert.deepEqual(jobsOfReel([mine, other, job('content.qc', 'running', { episodeId: 'ep1' })], detail), [mine]);
  assert.equal(isBusy(detail, [other]), false);
  assert.equal(isBusy(detail, [mine]), true);
});

test('a new voice or take choice that did not work says that the earlier one is still used', () => {
  const lost = { ...step('voice', 'failed', null, { id: 'voice2' }), error: 'GPU busy' };
  const voiceKept = answer([lost, pick(), voice(), guess()]);
  assert.equal(nextStep(voiceKept).key, 'timing', 'the earlier voice carries on');
  assert.match(warningOf(voiceKept, nextStep(voiceKept)), /new voice did not finish.*GPU busy/);
  const bad = { ...step('pick', 'failed', null, { id: 'pick2', parent_id: 'voice1' }), error: 'a take is missing' };
  const takesKept = answer([bad, ...made()]);
  assert.equal(nextStep(takesKept).key, 'send');
  assert.match(warningOf(takesKept, nextStep(takesKept)), /take choice did not work.*a take is missing/);
  assert.equal(warningOf(answer(made()), nextStep(answer(made()))), null);
});
