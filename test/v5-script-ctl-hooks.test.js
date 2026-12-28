// App v5 P1B (PR B5): the Script screen controller, hooks part. Another hook, and the Undo of an AI hook pick, are both a new version
// of the video (the OK is taken back, a render starts): on an approved video each asks first with the same strip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { started, clone, FIXTURE, deferred, apiError, settle } from './v5-script-ctl-helpers.js';

const HOOK_PICK = { reason: 'The AI swapped the hook to one that passes the checks.', undoId: 'pck_hookpick0001' };
const withPick = () => ({ ...clone(FIXTURE.data), hookPick: HOOK_PICK });
const hookUndoStub = (env) => async () => {
  env.data.hooks = env.data.hooks.map((h) => ({ ...h, chosen: h.index === 1 }));
  env.data.hookPick = null;
  return { pickId: 'pck_hookpick0001', kind: 'hook', restored: 1, kept: [], version: 3, approvalRevoked: env.approved };
};

test('the hook strip answers do nothing on the phone (no redraw, no call)', async () => {
  const env = await started({ data: { ...clone(FIXTURE.data), canWrite: false } });
  const draws = env.redraws;
  await env.ctl.confirmHook();
  env.ctl.cancelHook();
  assert.equal(env.redraws, draws);
  assert.equal(env.calls('chooseHook').length + env.calls('undo').length, 0);
});

test('after another hook is saved the focus goes back to that hook card (kept while the cards are disabled)', async () => {
  const env = await started();
  const d = deferred();
  env.impl.chooseHook = () => d.promise;
  const p = env.ctl.chooseHook(1);
  await settle();
  assert.equal(env.ctl.takeFocus(() => false), null);
  d.resolve({ version: 2, unchanged: false, approvalRevoked: false, captionChanged: false, waitingFor: null });
  await p;
  assert.equal(env.ctl.takeFocus(() => true), '[data-hook="1"]');
});

test('another hook on a video with no OK: saved at once, the answer is said, the screen reads the hooks again', async () => {
  const env = await started();
  const loads = env.calls('load').length;
  await env.ctl.chooseHook(1);
  assert.deepEqual(env.calls('chooseHook')[0], ['chooseHook', 'cnt_1', { index: 1, versionId: 'ver_fixture01', text: 'Free mein assistant? Gemini ka naya Tasks' }]);
  assert.equal(env.ctl.ui.hookMessage, 'Hook changed. The video is being made again.');
  assert.equal(env.ctl.ui.hookBusy, false);
  assert.equal(env.ctl.ui.hookStep, null);
  assert.equal(env.calls('load').length, loads + 1);
  assert.deepEqual(env.ctl.state.hooks.map((h) => h.chosen), [false, true, false]);
});

test('another hook on an approved video: the strip first (nothing saved), then Change the hook saves it and says the OK is gone', async () => {
  const env = await started({ approved: true, scheduled: true });
  await env.ctl.chooseHook(2);
  assert.equal(env.ctl.ui.hookStep, 2);
  assert.equal(env.calls('chooseHook').length, 0);
  assert.equal(env.ctl.takeFocus(), '[data-hold="hk"]');
  await env.ctl.confirmHook();
  assert.deepEqual(env.calls('chooseHook')[0], ['chooseHook', 'cnt_1', { index: 2, versionId: 'ver_fixture01', text: 'Ye feature India mein aa gaya hai' }]);
  assert.equal(env.ctl.ui.hookStep, null);
  assert.equal(env.ctl.ui.hookMessage, 'Hook changed. The video needs a new OK and is being made again.');
});

test('Keep this hook puts the strip away and saves nothing', async () => {
  const env = await started({ approved: true });
  await env.ctl.chooseHook(1);
  env.ctl.cancelHook();
  assert.equal(env.ctl.ui.hookStep, null);
  await env.ctl.confirmHook();
  assert.equal(env.calls('chooseHook').length, 0, 'a confirm with nothing waiting does nothing');
});

test('the hook in use makes no call and no strip; the phone makes no call; one hook is saved at a time', async () => {
  const approved = await started({ approved: true });
  await approved.ctl.chooseHook(0);
  assert.equal(approved.ctl.ui.hookStep, null);
  assert.equal(approved.calls('chooseHook').length, 0);
  const phone = await started({ data: { ...clone(FIXTURE.data), canWrite: false } });
  await phone.ctl.chooseHook(1);
  assert.equal(phone.calls('chooseHook').length, 0);
  const env = await started();
  const d = deferred();
  env.impl.chooseHook = () => d.promise;
  const first = env.ctl.chooseHook(1);
  assert.equal(env.ctl.ui.hookBusy, true);
  await env.ctl.chooseHook(2);
  assert.equal(env.calls('chooseHook').length, 1);
  d.resolve({ unchanged: false, approvalRevoked: false, waitingFor: null });
  await first;
});

test('a hook that is held until his recording arrives says so', async () => {
  const env = await started({ impl: { chooseHook: async () => ({ unchanged: false, approvalRevoked: false, waitingFor: 'your recording' }) } });
  await env.ctl.chooseHook(1);
  assert.equal(env.ctl.ui.hookMessage, 'Hook changed. The video is made once your recording is there.');
});

test('a hook change that fails shows the server\'s plain message and its hint; the phone\'s refusal is shown as it came', async () => {
  const env = await started({ impl: { chooseHook: async () => { throw apiError('Hook changes must be made at the laptop: the next render needs your attention there', { status: 403 }); } } });
  await env.ctl.chooseHook(1);
  assert.equal(env.ctl.ui.hookError, 'Hook changes must be made at the laptop: the next render needs your attention there');
  assert.equal(env.ctl.ui.hookBusy, false);
  assert.equal(env.ctl.ui.hookMessage, '');
});

test('Undo of an AI hook pick on a video with no OK: saved at once and said', async () => {
  const env = await started({ data: withPick() });
  env.impl.undo = hookUndoStub(env);
  await env.ctl.undo('pck_hookpick0001');
  assert.deepEqual(env.calls('undo')[0], ['undo', 'cnt_1', 'pck_hookpick0001', 'ver_fixture01']);
  assert.equal(env.ctl.ui.hookMessage, 'Hook put back. The video is being made again.');
  assert.equal(env.ctl.ui.undone, false, 'a hook Undo is not the looks note');
  assert.equal(env.ctl.state.hookPick, null);
  assert.deepEqual(env.ctl.state.hooks.map((h) => h.chosen), [false, true, false]);
});

test('Undo of an AI hook pick on an approved video: the same strip first (hookStep "undo"); Change the hook then calls Undo', async () => {
  const env = await started({ data: withPick(), approved: true, scheduled: true });
  env.impl.undo = hookUndoStub(env);
  await env.ctl.undo('pck_hookpick0001');
  assert.equal(env.ctl.ui.hookStep, 'undo');
  assert.equal(env.calls('undo').length, 0);
  assert.equal(env.ctl.takeFocus(), '[data-hold="hk"]');
  await env.ctl.confirmHook();
  assert.equal(env.calls('undo').length, 1);
  assert.equal(env.ctl.ui.hookStep, null);
  assert.equal(env.ctl.ui.hookMessage, 'Hook put back. The video needs a new OK and is being made again.');
});

test('Undo of the hook pick, cancelled: nothing is called; refused on the other side (409): the reason shows under the hooks', async () => {
  const env = await started({ data: withPick(), approved: true });
  await env.ctl.undo('pck_hookpick0001');
  env.ctl.cancelHook();
  assert.equal(env.calls('undo').length, 0);
  const plain = await started({ data: withPick(), impl: { undo: async () => { throw apiError('You picked another hook since.', { status: 409 }); } } });
  await plain.ctl.undo('pck_hookpick0001');
  assert.equal(plain.ctl.ui.hookError, 'You picked another hook since.');
  assert.equal(plain.ctl.ui.noteError, '', 'not the looks note');
});

test('the script changed in another tab (409): the openings of now are read, and the message stays under them', async () => {
  const env = await started({ impl: { chooseHook: async () => { throw apiError('The script changed. Look at the openings again.', { status: 409 }); } } });
  env.data.hooks = env.data.hooks.map((h) => (h.index === 1 ? { ...h, text: 'Neela wala rasta' } : h));
  await env.ctl.chooseHook(1);
  assert.equal(env.ctl.state.hooks[1].text, 'Neela wala rasta');
  assert.equal(env.ctl.ui.hookError, 'The script changed. Look at the openings again.');
  assert.equal(env.ctl.ui.hookBusy, false);
});

test('the page is read again while the question is open: his Yes still counts for the opening he pressed', async () => {
  const env = await started({ approved: true, data: withPick() });
  const press = async (open, name) => {
    env.data = { ...clone(FIXTURE.data), hookPick: HOOK_PICK };
    await env.ctl.reload();
    await open();
    env.data = { ...env.data, versionId: 'ver_other', hooks: env.data.hooks.map((h) => ({ ...h, text: 'Neela wala rasta' })) };
    await env.ctl.reload();
    await env.ctl.confirmHook();
    return env.calls(name).at(-1);
  };
  assert.deepEqual(await press(() => env.ctl.chooseHook(2), 'chooseHook'), ['chooseHook', 'cnt_1', { index: 2, versionId: 'ver_fixture01', text: 'Ye feature India mein aa gaya hai' }]);
  assert.deepEqual(await press(() => env.ctl.undo('pck_hookpick0001'), 'undo'), ['undo', 'cnt_1', 'pck_hookpick0001', 'ver_fixture01']);
});

test('the phone makes no hook Undo call', async () => {
  const env = await started({ data: { ...withPick(), canWrite: false } });
  await env.ctl.undo('pck_hookpick0001');
  assert.equal(env.calls('undo').length, 0);
});

test('Keep this hook puts the focus back on what asked: the hook card, or Undo', async () => {
  const card = await started({ approved: true });
  await card.ctl.chooseHook(1);
  card.ctl.takeFocus();
  card.ctl.cancelHook();
  assert.equal(card.ctl.takeFocus(), '[data-hook="1"]');

  const undo = await started({ data: withPick(), approved: true, scheduled: true });
  await undo.ctl.undo('pck_hookpick0001');
  undo.ctl.takeFocus();
  undo.ctl.cancelHook();
  assert.equal(undo.ctl.takeFocus(), '[data-undo="pck_hookpick0001"]');
  assert.equal(undo.calls('undo').length, 0);
});
