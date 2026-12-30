// A video from his recording is made with his face and his voice: whatever voice Setup has for other videos, and in whatever order the
// jobs run. When something came in between he ends with the video he asked for, or with an edit that is ready to look at.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { editorSourcePackage } from '../src/content/editor-source.js';
import { EDIT_READY } from '../src/content/recording-start.js';
import { makeVideo } from '../src/content/make-video.js';
import { finishedRender, makingOf } from '../src/content/making.js';
import { saveAndRender } from '../src/content/presenter-actions.js';
import { addVersion, currentVersion, getItem } from '../src/content/store.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { dispatchBatch, getBatch, queueCloudRender } from '../src/cloud/batches.js';
import { cancelJob, enqueue } from '../src/jobs/queue.js';
import { renderContent } from '../src/media/render.js';
import { parseJson } from '../src/core/util.js';
import { nextAsk } from '../public/v5/features/edit/next.model.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';
import { fakeRenderAndQc, settingsFor } from './helpers.js';
import { STEPS, recordingVideo } from './editor-ai-pass-helpers.js';
import { handlersFor, joined, kindsOf, runNext } from './make-video-helpers.js';

const AUTO = { publishing: { mode: 'auto', auto: { enabled: true } } };
const version = (v) => currentVersion(v.db, v.id);
const making = (v) => makingOf(v.db, v.settings, v.id);
const reason = (v) => getItem(v.db, v.id).state_reason;
const next = (v) => applyEditorDraft(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev, { make: 'full' });
const said = ({ make, started }) => [make, started];
const withSettings = (patch) => {
  const v = recordingVideo();
  return { ...v, settings: settingsFor(v.db, patch) };
};
const withVoice = (provider) => withSettings({ production: { voice: { provider } } });
/** "Hear it again" on his take, or one more file of his: the same job. */
const hear = (v) => enqueue(v.db, { type: 'takes.transcribe', payload: { contentId: v.id, again: [v.takeId], only: [v.takeId] }, idempotencyKey: `takes.transcribe:${v.id}`, allowRepeat: true, maxAttempts: 1 });
/**
 * Every job of the video in its turn; a hearing finds new words. `during`: what happens while the join or the render runs. Returns what was
 * rendered: which version, with whose face, from which clip; `said`: what the video says when its render starts; `checked`: whether its checks found that file.
 */
async function runAll(v, { during = {}, ...over } = {}) {
  const got = { rendered: [], said: null, checked: null };
  const _join = async (args) => { during.join?.(); return joined(args); };
  const _renderContent = async ({ contentId }) => {
    const now = version(v);
    const { presenter } = editorSourcePackage(v.db, now);
    got.rendered.push([now.id, presenter?.mode ?? 'none', presenter?.assetId ?? null]);
    got.said = reason(v);
    during.render?.();
    return fakeRenderAndQc(v.db, contentId, now.id);
  };
  const _transcribe = async () => {
    v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.transcript.words', json(?)) WHERE id = ?", JSON.stringify(STEPS), v.takeId);
    return { where: 'kaggle', transcribed: 1, notKept: [] };
  };
  const checks = async () => { got.checked = Boolean(finishedRender(v.db, version(v))); return null; };
  const handlers = { ...handlersFor(v, { _join, _renderContent, _transcribe, ...over }), 'takes.face': async () => null, 'content.qc': checks };
  while (await runNext(v.db, handlers));
  return got;
}
const withClipOf = (versionId) => [versionId, 'camera', `ast_join_${versionId}`];

for (const provider of ['zonos', 'upload', 'elevenlabs']) {
  test(`${provider} in Setup is not for his own recording: Check has its button, and Next and the button start the video`, async () => {
    const v = withVoice(provider);
    const asks = () => nextAsk({ dirty: false, approved: false, scheduled: false, detail: { version: version(v), making: making(v) }, settings: AUTO }).asks;
    assert.deepEqual([making(v).state, making(v).needs], ['notMade', undefined], 'the first edit is ready, Next is not pressed yet');
    assert.deepEqual(asks(), [REMAKE.autoOn], 'this press makes a video, so automatic publishing is asked first, also with no change');
    assert.deepEqual(said(next(v)), ['join', true]);
    await runAll(v, { _renderContent: async () => { throw new Error('the picture stopped'); } });
    assert.deepEqual([making(v).state, making(v).needs, asks()], ['failed', undefined, [REMAKE.autoOn]]);
    const again = next(v);
    assert.deepEqual(said(again), ['video', true]);
    cancelJob(v.db, again.job.id);
    assert.deepEqual([making(v).state, making(v).needs], ['notMade', undefined], 'he stopped it');
    assert.deepEqual(said(makeVideo(v.db, v.settings, v.id)), ['video', true]);
    assert.deepEqual((await runAll(v)).rendered, [withClipOf(version(v).id)]);
  });
}

test('a recording that has only the quick copy of the older look, with a stored voice in Setup: the finished video can be made', async () => {
  const v = withVoice('zonos');
  const line = v.base.package.takePlan.lines.filter((l) => l.status === 'kept')[1];
  const { rev } = commandEditorDraft(v.db, v.id, v.draft.rev, { type: 'line.decision', lineId: line.id, decision: 'drop' });
  applyEditorDraft(v.db, v.settings, v.id, rev);
  await runNext(v.db, handlersFor(v));
  v.db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'content.preview'");
  assert.deepEqual([making(v).state, making(v).needs], ['notMade', undefined]);
  assert.deepEqual(said(makeVideo(v.db, v.settings, v.id)), ['video', true]);
});

for (const firstEdit of ['newest', 'all']) {
  const video = () => withSettings({ production: { voice: { provider: 'elevenlabs' } }, aiEdit: { firstEdit } });
  /** He pressed Next on `sent`, and that is the one finished video: rendered with his clip, found by its checks, and still the version he has. */
  const hisVideo = (v, sent, { rendered, checked }) => assert.deepEqual([rendered, checked, version(v).id, making(v).state], [[withClipOf(sent)], true, sent, 'made']);

  test(`join, hearing, render (${firstEdit}): the version he sent is the one that is made, with his face and his voice`, async () => {
    const v = video();
    const sent = version(v).id;
    assert.deepEqual(said(next(v)), ['join', true]);
    const got = await runAll(v, { during: { join: () => hear(v) } });
    const ran = kindsOf(v.db, v.id).filter((k) => !k.startsWith('takes.face')); // his face is looked for only where the programs for it are
    assert.deepEqual(ran, ['takes.join succeeded', 'takes.transcribe succeeded', 'content.render succeeded', 'content.qc succeeded']);
    hisVideo(v, sent, got);
    assert.notEqual(got.said, EDIT_READY, 'no other edit is ready');
  });

  // It started the join here before 28 Dec 2026: the video was then made without the words he had asked for, and the edit was never made with them.
  test(`hearing, Next (${firstEdit}): the video waits for the words, and the next Next makes it with them`, async () => {
    const v = video();
    const sent = version(v).id;
    hear(v);
    const pressed = next(v);
    assert.deepEqual([pressed.job, pressed.make, pressed.working], [null, undefined, true]);
    const sentence = `The app listens to ${v.db.get('SELECT original_name FROM assets WHERE id = ?', v.takeId).original_name} again next. Your edit gets it when that is done.`;
    assert.deepEqual([making(v).state, making(v).doing, making(v).says], ['busy', 'takes.transcribe', sentence]);
    assert.throws(() => makeVideo(v.db, v.settings, v.id), (err) => err.status === 409 && err.message === sentence);
    assert.deepEqual((await runAll(v)).rendered, []);
    assert.notEqual(version(v).id, sent, 'the edit was made again');
    assert.equal(making(v).state, 'notMade');
    assert.deepEqual(said(next(v)), ['join', true]);
    hisVideo(v, version(v).id, await runAll(v));
  });

  test(`join, render, hearing, checks (${firstEdit}): the checks find the version that was made`, async () => {
    const v = video();
    const sent = version(v).id;
    next(v);
    hisVideo(v, sent, await runAll(v, { during: { render: () => hear(v) } }));
  });

  test(`nothing is on its way any more (${firstEdit}): a hearing makes the edit anew, says that it is ready, and Next makes that one`, async () => {
    for (const stops of [false, true]) {
      const v = video();
      const sent = version(v).id;
      next(v);
      await runAll(v, stops ? { _join: async () => { throw new Error('one of the takes is gone'); } } : {});
      assert.equal(making(v).state, stops ? 'failed' : 'made');
      hear(v);
      assert.deepEqual((await runAll(v)).rendered, [], 'nothing is made by itself');
      const anew = version(v).id;
      assert.notEqual(anew, sent);
      assert.deepEqual([reason(v), making(v).state], [EDIT_READY, 'notMade']);
      next(v);
      hisVideo(v, anew, await runAll(v));
    }
  });
}

test('a render of a recording that is not joined yet is not made, here or in the cloud, whoever queued it: the button on Check starts with the join', async () => {
  for (const cloud of [false, true]) {
    const v = withSettings({ production: { voice: { provider: 'elevenlabs' } }, cloud: { enabled: cloud } });
    const secrets = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
    saveAndRender(v.db, v.settings, v.id, { ...version(v).package, look: 'other' }, 'Another look before Next');
    assert.deepEqual(kindsOf(v.db, v.id), ['content.render queued'], 'the older look queues it with every change');
    assert.deepEqual((await runAll(v, { secrets })).rendered, []);
    assert.equal(v.db.get('SELECT COUNT(*) AS n FROM cloud_batches').n, 0);
    assert.deepEqual([making(v).state, making(v).needs], ['notMade', undefined]);
    assert.deepEqual(said(makeVideo(v.db, v.settings, v.id)), ['join', true]);
  }
});

test('the render itself refuses it too: no quick copy without his face and his voice', async () => {
  const v = withVoice('zonos'); // this voice was never made: a render that went on would stop at it
  await assert.rejects(renderContent({ db: v.db, secrets: null, settings: v.settings, contentId: v.id, preview: true }), { message: 'Your takes are not joined for this edit yet' });
});

test('a batch for the cloud leaves out a recording whose takes are not joined for the version he has now, and one whose join is not done', async () => {
  const client = { whoami: async () => 'me', deleteDataset: async () => {}, uploadFile: async () => { throw new Error('nothing may be sent'); } };
  const send = async (v) => {
    const batchId = queueCloudRender(v.db, v.settings, v.id);
    const r = await dispatchBatch({ db: v.db, secrets: { has: () => false, get: async () => null }, settings: v.settings, batchId, client }).catch((err) => err.message);
    return [r, parseJson(getBatch(v.db, batchId).content_ids_json ?? '[]', [])];
  };
  const on = { cloud: { enabled: true, batchDelayMinutes: 0, fallbackToLaptop: false } };
  const never = withSettings(on);
  assert.deepEqual(await send(never), [{ empty: true }, []], 'no join yet');

  // He changed a version that was joined before: it names the older clip, and its own join still waits.
  const again = withSettings(on);
  next(again);
  await runNext(again.db, handlersFor(again));
  const older = editorSourcePackage(again.db, version(again));
  const v3 = addVersion(again.db, again.id, older, { createdBy: 'owner' });
  enqueue(again.db, { type: 'takes.join', payload: { contentId: again.id, editorVersionId: v3.id, make: 'full' }, idempotencyKey: `editor-join:${v3.id}` });
  assert.deepEqual(await send(again), [{ empty: true }, []], 'its render comes after its own join');
});

test('a join that a newer version overtook is not a failure of the video: it says what the newer version said', async () => {
  const v = recordingVideo();
  next(v);
  addVersion(v.db, v.id, { ...version(v).package, look: 'other' }, { createdBy: 'owner', note: 'Saved on another page' });
  const before = getItem(v.db, v.id);
  await runNext(v.db, handlersFor(v, { _join: joinPlannedTakes }));
  assert.deepEqual(kindsOf(v.db, v.id), ['takes.join failed']);
  const now = getItem(v.db, v.id);
  assert.deepEqual([now.state, now.state_reason], [before.state, before.state_reason]);
  assert.equal(making(v).state, 'notMade');
  assert.deepEqual(said(makeVideo(v.db, v.settings, v.id)), ['join', true], 'one press makes the newer one');
});
