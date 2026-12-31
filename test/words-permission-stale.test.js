// The fourth review of the words permission (Dec 2026), 8 and 9: a job that waited never works over what he did meanwhile. 8: an order in his words
// that the rules carry out. 9: the AI edit he asked for, also when no AI can answer any more. The tests with a number fail on 74412fda; the others
// say what must keep working. The jobs are taken from the queue and run by the app's own handler; fake network, made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CTX, GOOGLE, busy, call, edited, freeOnly, handlersOf, hostsOf, kept, newVersion, page, press, refused, sentBy, video, waiting, withSuggestions } from './words-permission-helpers.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { currentVersion } from '../src/content/store.js';
import { claimNext, complete, fail } from '../src/jobs/queue.js';

const [PROPOSE, CHAT, FIRST_EDIT] = ['content.edit_propose', 'content.edit_chat', 'editor.first-edit'];
const free = (v) => { v.settings = freeOnly(v.settings); return v; };
const versionOf = (v) => currentVersion(v.db, v.contentId).id;
const draftOf = (v) => { const { rev, history, project } = getEditorDraft(v.db, v.contentId); return { rev, steps: history.length, speed: project.package.takePlan.speed }; };
const paceTo = (v, speed) => commandEditorDraft(v.db, v.contentId, getEditorDraft(v.db, v.contentId).rev, { type: 'pace.set', speed });

/** The job that waits is claimed as the worker does it; run() is its handler, with what it was queued with. */
function claimed(t, v, type) {
  const job = claimNext(v.db, 'worker', 60_000, new Date(), { types: [type] });
  assert.ok(job, `a ${type} job waits`);
  return { run: async (answer = busy) => {
    const ran = await sentBy(t, () => handlersOf(v)[type](job.payload, { ...CTX, job }), answer);
    if (ran.error) fail(v.db, job.id, ran.error); else complete(v.db, job.id, null);
    return ran;
  } };
}

/* 8. An order for the rules */

for (const [when, claimFirst] of [['waited', false], ['was taken from the queue', true]]) {
  test(`8. he set the pace himself while his order "1.02x" ${when}: his pace stays, and the order is refused`, async (t) => {
    const v = withSuggestions(await edited(t, 'google', 'google'));
    assert.equal((await press(v, CHAT, { text: '1.02x' })).status, 202);
    const early = claimFirst ? claimed(t, v, CHAT) : null;
    paceTo(v, 1.05);
    const his = draftOf(v);
    assert.equal(his.speed, 1.05);
    refused(await (early ?? claimed(t, v, CHAT)).run(), 'conflict', /Your edit changed while this waited\. Nothing was changed/);
    assert.deepEqual(draftOf(v), his);
    assert.equal(waiting(v, PROPOSE), 0);
  });
}

test('8. ... and the same for a point that he moved to the full screen himself', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  assert.equal((await press(v, CHAT, { text: 'point 1 face only' })).status, 202);
  paceTo(v, 1.03);
  const his = draftOf(v);
  refused(await claimed(t, v, CHAT).run(), 'conflict');
  assert.deepEqual(draftOf(v), his);
});

test('an order for the rules, and nothing changed: it is one step in his draft, and no AI is asked', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  paceTo(v, 1.05);
  const his = draftOf(v);
  assert.equal((await press(v, CHAT, { text: '1.02x' })).status, 202);
  const { sent, error } = await claimed(t, v, CHAT).run();
  assert.deepEqual([sent, error], [[], null]);
  const now = draftOf(v);
  assert.deepEqual([now.speed, now.steps], [1.02, his.steps + 1]);
});

test('an older draft he did not touch still follows the newer version, and the order is carried out on it', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  getEditorDraft(v.db, v.contentId);
  newVersion(v, (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s, i) => (i ? s : { ...s, shot: s.shot === 'cutaway' ? 'face' : 'cutaway' })) }));
  assert.equal((await press(v, CHAT, { text: '1.02x' })).status, 202);
  const { sent, error } = await claimed(t, v, CHAT).run();
  assert.deepEqual([sent, error, draftOf(v).speed], [[], null, 1.02]);
  assert.equal(getEditorDraft(v.db, v.contentId).baseVersionId, versionOf(v));
});

/* 9. The first edit he asked the AI for */

const markPart = async (v) => assert.equal((await call(v, 'PUT', `/api/assets/${v.ids[1]}/exclude`, { ranges: [{ from: 0, to: 3.2 }] })).status, 200);
const noFreeTier = (v) => { v.settings = { ...v.settings, ai: { ...v.settings.ai, gemini: { ...v.settings.ai.gemini, freeTier: false } } }; };

for (const [name, marked, off] of [
  ['9. a part was marked "do not use" and the free tier was switched off while the AI edit waited: nothing is made', true, true],
  ['a part was marked "do not use" while the AI edit waited: nothing is made', true, false],
  ['only the free tier was switched off while the AI edit waited: the edit is made by the simple rules', false, true],
  ['nothing changed while the AI edit waited: Google is asked, and an edit is made', false, false],
]) {
  test(name, async (t) => {
    const v = free(video('google', 'google'));
    assert.equal((await press(v, FIRST_EDIT)).status, 202);
    if (marked) await markPart(v);
    if (off) noFreeTier(v);
    const before = versionOf(v);
    const ran = await claimed(t, v, FIRST_EDIT).run();
    if (marked) {
      refused(ran, 'conflict', /changed while this waited\. Ask again/);
      assert.equal(versionOf(v), before);
    } else {
      assert.equal(ran.error, null);
      assert.deepEqual(hostsOf(ran.sent), off ? [] : [GOOGLE]);
      assert.notEqual(versionOf(v), before);
    }
  });
}

test('the AI edit he asked for, and "the AI on this PC" is set while it waits: his choice changed, so nothing is made', async (t) => {
  const v = free(video('google', 'google'));
  assert.equal((await press(v, FIRST_EDIT)).status, 202);
  v.settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, ai: 'local' } };
  const before = versionOf(v);
  refused(await claimed(t, v, FIRST_EDIT).run(), 'reader_changed');
  assert.equal(versionOf(v), before);
});

test('"simple rules" makes the edit whatever changed while it waited', async (t) => {
  const v = free(video('google', 'google'));
  const { asks } = await page(v, FIRST_EDIT);
  assert.equal((await call(v, 'POST', `/api/content/${v.contentId}/editor/first/make`, { ai: false, reader: 'google', asks })).status, 202);
  await markPart(v);
  const before = versionOf(v);
  const { sent, error } = await claimed(t, v, FIRST_EDIT).run();
  assert.deepEqual([sent, error, kept(v)], [[], null, ['rules', 'rules']]);
  assert.notEqual(versionOf(v), before);
});
