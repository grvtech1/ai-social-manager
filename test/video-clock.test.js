// One length for a video cut from his takes, on every screen: the join's own plan until its clip is there, then the clip's own times (video-clock.js).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { videoClock } from '../src/content/video-clock.js';
import { makingOf } from '../src/content/making.js';
import { roughSeconds } from '../src/content/making-times.js';
import { planView } from '../src/content/storyboard-view.js';
import { addVersion } from '../src/content/store.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { takesOf } from '../src/content/takes-job.js';
import { createRouter } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { registerEditorPlan } from '../src/web/api-editor-plan.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { fakeRenderAndQc } from './helpers.js';
import { AppError } from '../src/core/errors.js';
import { callRoute } from './plan-hold-helpers.js';
import { joinedClip, levelsOf, planned, recordedVideo, saidAs, sentences } from './real-clock-helpers.js';

const TALK = ['aaj dukaan 0.5 ke kaam', 'roz subah 0.5 printer saaf', 'grahak ko 0.5 paisa wapas', 'invoice yahan 0.5 se nikalta', 'chai garam 0.5 rakhna zaroori', 'agle hafte 0.5 phir milenge'];
const FRAME = 1 / 30;
const video = () => recordedVideo([saidAs(sentences(TALK.slice(0, 3), 1.2)), saidAs(sentences(TALK.slice(3), 1.2))]);
const levels = (v) => {
  const byPath = Object.fromEntries(takesOf(v.db, v.id).map((t) => [t.path, levelsOf(v.said[t.id])]));
  return async (file) => byPath[file];
};
const clockOf = (v, settings = v.settings) => videoClock({ db: v.db, settings, contentId: v.id, version: v.version(), levelsOf: levels(v) });
const cutWord = (v) => commandEditorDraft(v.db, v.id, getEditorDraft(v.db, v.id).rev, { type: 'words.cut', takeId: Object.keys(v.said)[0], ranges: [{ firstWord: 0, lastWord: 1 }], cut: true });
const joinedAs = (edit) => ({ segments: edit.segments.map((s) => ({ sceneId: s.sceneId, takeId: s.takeId, in: s.in, out: s.out, frames: s.frames })), lines: edit.lines });

test('before the join: the length and the start of each line are the plan\'s, line after line', async () => {
  const v = video();
  const { edit } = await planned(v);
  const clock = await clockOf(v);
  assert.ok(Math.abs(clock.seconds - edit.seconds) < 0.002, `${clock.seconds} and ${edit.seconds}`);
  const places = v.version().package.scenes.map((s) => clock.scenes[s.id]);
  assert.equal(places[0].start, 0);
  assert.ok(places.slice(1).every((p, i) => Math.abs(p.start - (places[i].start + places[i].seconds)) < 0.002), 'each line starts where the one before ends');
  assert.ok(edit.lines.every((l) => l.start >= clock.scenes[l.sceneId].start - FRAME && l.end <= clock.scenes[l.sceneId].start + clock.scenes[l.sceneId].seconds + FRAME), 'the words of a line are inside it');
});

test('once the clip is joined its own times count, also when a setting changes afterwards; an edit that waits for its join is told by its plan', async () => {
  const v = video();
  const { edit } = await planned(v);
  joinedClip(v, v.version(), joinedAs(edit));
  const faster = { ...v.settings, aiEdit: { ...v.settings.aiEdit, speed: 1.3 } };
  assert.ok(Math.abs((await clockOf(v, faster)).seconds - edit.seconds) < 0.002, 'the clip stays as long as it is');
  cutWord(v);
  applyEditorDraft(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev);
  const next = await planned(v);
  assert.ok(next.edit.seconds < edit.seconds - 0.3, 'the edit made it shorter');
  assert.ok(Math.abs((await clockOf(v)).seconds - next.edit.seconds) < 0.002, 'not the old clip');
});

test('no number when there is none: a plan the join refuses, and a video that is not cut from takes', async () => {
  const v = video();
  const pkg = v.version().package;
  const { takePlan: _plan, ...bare } = pkg;
  addVersion(v.db, v.id, { ...pkg, scenes: pkg.scenes.map((s, i) => (i ? s : { ...s, narration: `${s.narration} Yeh kisi ne kabhi bola nahi tha.` })) }, { createdBy: 'test' });
  assert.equal(await clockOf(v), null);
  const making = makingOf(v.db, v.settings, v.id);
  assert.equal(making.seconds, null, 'and Check says no length rather than a wrong one');
  assert.ok(roughSeconds(v.db, v.settings, v.version().package) > 0, 'how long the work takes can still be said');
  addVersion(v.db, v.id, bare, { createdBy: 'test' });
  assert.equal(await clockOf(v), null);
});

test('the picture plan takes the times of the clock, exact; without a line of it all are read from the words', async () => {
  const v = video();
  const pkg = v.version().package;
  const clock = await clockOf(v);
  const view = planView({ pkg, versionId: 'v', clock });
  assert.deepEqual(view.scenes.map((s) => [s.start, s.seconds, s.approx]), pkg.scenes.map((s) => [clock.scenes[s.id].start, clock.scenes[s.id].seconds, false]));
  assert.equal(view.approx, false);
  assert.ok(Math.abs(view.totalSeconds - clock.seconds) < 0.01);
  const { [pkg.scenes[1].id]: _missing, ...rest } = clock.scenes;
  assert.ok(planView({ pkg, versionId: 'v', clock: { ...clock, scenes: rest } }).scenes.every((s) => s.approx));
});

test('the plan of a version is worked out once, however often a screen looks; again when a setting or a take changes', async () => {
  const v = video();
  const [file] = takesOf(v.db, v.id).map((t) => t.path);
  let measured = 0;
  const levelsOf_ = async (f) => { if (f === file) measured += 1; return levels(v)(f); };
  const look = (settings = v.settings) => videoClock({ db: v.db, settings, contentId: v.id, version: v.version(), levelsOf: levelsOf_ });
  const [first, same] = await Promise.all([look(), look()]);
  assert.deepEqual(same, first);
  assert.deepEqual(await look(), first);
  assert.equal(measured, 1);
  const faster = await look({ ...v.settings, aiEdit: { ...v.settings.aiEdit, speed: 1.3 } });
  assert.ok(faster.seconds < first.seconds);
  assert.equal(measured, 2);
  const [take] = takesOf(v.db, v.id);
  v.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...take.meta, takeLook: { ...take.meta.takeLook, offset: 0.01 } }), take.id);
  await look();
  assert.equal(measured, 3, 'the take is another one now');
  cutWord(v);
  applyEditorDraft(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev);
  assert.ok((await look()).seconds < first.seconds, 'a new version has its own');
  assert.equal(measured, 4);
});

test('a look that failed is not kept: the next one tries again', async () => {
  const v = video();
  const failing = async () => { throw new AppError('media_failed', 'no sound'); };
  assert.equal(await videoClock({ db: v.db, settings: v.settings, contentId: v.id, version: v.version(), levelsOf: failing }), null);
  assert.ok((await clockOf(v)).seconds > 0);
});

test('the picture plan does not wait for the sound of a take to be measured: it says about, and the next look has the length', async () => {
  const v = video();
  const router = createRouter();
  let measure;
  const measured = new Promise((done) => { measure = done; });
  registerStoryboard(router, { db: v.db, getSettings: () => v.settings, secrets: { has: () => false, get: () => null }, levelsOf: async (file) => { await measured; return levels(v)(file); } });
  const look = () => callRoute(router, 'GET', `/api/content/${v.id}/storyboard`);
  const first = await Promise.race([look(), new Promise((done) => { setTimeout(done, 5000, 'it waits'); })]);
  measure();
  assert.notEqual(first, 'it waits');
  assert.equal(first.data.plan.approx, true);
  await clockOf(v);
  assert.equal((await look()).data.plan.approx, false);
});

test('the answer about a video is of one moment, also when its file is finished while its length is worked out', async () => {
  const v = video();
  const router = createRouter();
  let done = false;
  const levelsOf_ = async (file) => {
    if (!done) { done = true; await fakeRenderAndQc(v.db, v.id, v.version().id); }
    return levels(v)(file);
  };
  registerContent(router, { db: v.db, getSettings: () => v.settings, secrets: { has: () => false, get: () => null }, levelsOf: levelsOf_ });
  const { data } = await callRoute(router, 'GET', `/api/content/${v.id}`);
  assert.equal(done, true);
  assert.equal(data.making.state, 'made');
  assert.ok(data.render, 'made, and the file is in the same answer');
});

test('Edit, the picture plan and Check say one length: before the join, after a cut and after the join', async () => {
  const v = video();
  const router = createRouter();
  const ctx = { db: v.db, getSettings: () => v.settings, secrets: { has: () => false, get: () => null }, levelsOf: levels(v) };
  for (const register of [registerContent, registerStoryboard, registerEditorPlan]) register(router, ctx);
  const read = async (what) => {
    const { status, error, data } = await callRoute(router, 'GET', `/api/content/${v.id}${what}`);
    assert.equal(status, 200, error?.message);
    return data;
  };
  const same = async (when) => {
    const edit = (await read('/editor/plan')).seconds;
    const plan = (await read('/storyboard')).plan;
    const check = (await read('')).making.seconds;
    assert.ok(Math.abs(plan.totalSeconds - edit) < 0.02 && !plan.approx, `${when}: the picture plan ${plan.totalSeconds}, Edit ${edit}`);
    assert.equal(check, Math.round(edit), `${when}: Check`);
    return edit;
  };
  getEditorDraft(v.db, v.id); // Edit is open
  const first = await same('before the join');
  cutWord(v);
  applyEditorDraft(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev, { make: 'full' }); // Next: Check
  const second = await same('after a cut');
  assert.ok(second < first);
  joinedClip(v, v.version(), joinedAs((await planned(v)).edit));
  assert.equal(await same('after the join'), second);
});
