// UI3 step 4, part A: the Script screen controller, hand edit of one line. Nothing is sent before the question is answered Yes;
// Keep sends nothing; the OK is only taken back with a confirm he gave; every failure is said in plain words and the editor stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { started, clone, FIXTURE, deferred, apiError, settle } from './v5-script-ctl-helpers.js';
import { WRITE } from '../public/v5/strings/en.write.js';

const NEW_WORDS = 'These are my own new words for this line.';
const opened = async (over) => {
  const env = await started(over);
  env.ctl.openEdit('s2');
  env.ctl.editInput(NEW_WORDS);
  return env;
};
const asked = async (over) => {
  const env = await opened(over);
  env.ctl.saveEdit();
  return env;
};

test('opening a line fills the box with its words and puts the focus there; the first line and the phone cannot open', async () => {
  const env = await started();
  env.ctl.openEdit('s1');
  assert.equal(env.ctl.ui.editLine, null);
  env.ctl.openEdit('s2');
  assert.equal(env.ctl.ui.editLine, 's2');
  assert.equal(env.ctl.ui.editText, env.ctl.state.lines[1].narration);
  assert.equal(env.ctl.ui.editStep, 'edit');
  assert.equal(env.ctl.takeFocus(() => true), '#le-text');
  const phone = await started({ data: { ...clone(FIXTURE.data), canWrite: false } });
  phone.ctl.openEdit('s2');
  assert.equal(phone.ctl.ui.editLine, null);
});

test('typing keeps his text without a redraw (the caret stays)', async () => {
  const env = await opened();
  const draws = env.redraws;
  env.ctl.editInput('typed more words');
  assert.equal(env.ctl.ui.editText, 'typed more words');
  assert.equal(env.redraws, draws);
});

test('Save words with too few or too many letters says so, stays open and calls nothing', async () => {
  const env = await opened();
  env.ctl.editInput(' a ');
  env.ctl.saveEdit();
  assert.equal(env.ctl.ui.editError, 'Write a few words.');
  assert.equal(env.ctl.ui.editStep, 'edit');
  env.ctl.editInput('z'.repeat(401));
  env.ctl.saveEdit();
  assert.equal(env.ctl.ui.editError, 'Use 400 letters at most.');
  assert.equal(env.calls('lineEdit').length, 0);
});

test('Save words with the same words closes the editor and calls nothing', async () => {
  const env = await started();
  env.ctl.openEdit('s2');
  env.ctl.editInput(`  ${env.ctl.state.lines[1].narration}  `);
  env.ctl.saveEdit();
  assert.equal(env.ctl.ui.editLine, null);
  assert.equal(env.calls('lineEdit').length, 0);
});

test('Save words asks first (the question holds the focus) and sends nothing yet', async () => {
  const env = await asked();
  assert.equal(env.ctl.ui.editStep, 'warn');
  assert.equal(env.ctl.ui.editError, '');
  assert.equal(env.ctl.takeFocus(() => true), '[data-hold="le"]');
  assert.equal(env.calls('lineEdit').length, 0);
});

test('Keep the old words, from the editor or from the question, sends nothing and gives the focus back to the button', async () => {
  const a = await opened();
  a.ctl.cancelEdit();
  assert.equal(a.ctl.ui.editLine, null);
  assert.equal(a.ctl.takeFocus(() => true), '[data-edit="s2"]');
  const b = await asked();
  b.ctl.cancelEdit();
  assert.equal(b.ctl.ui.editLine, null);
  assert.equal(b.calls('lineEdit').length, 0);
  assert.equal(b.ctl.state.lines[1].narration, FIXTURE.data.lines[1].narration);
});

test('Yes on a video with no OK: one call with the words, the version the screen showed and confirm false; the lines are read again; it is said', async () => {
  const env = await asked();
  const loads = env.calls('load').length;
  await env.ctl.confirmEdit();
  assert.deepEqual(env.calls('lineEdit'), [['lineEdit', 'cnt_1', 's2', { words: NEW_WORDS, versionId: FIXTURE.data.versionId, confirm: false, confirmPosts: false }]]);
  assert.equal(env.calls('load').length, loads + 1);
  assert.equal(env.ctl.ui.editLine, null);
  assert.equal(env.ctl.ui.editBusy, false);
  assert.equal(env.ctl.ui.editMessage, 'Words saved. The video is being made again.');
  assert.equal(env.ctl.state.lines[1].narration, NEW_WORDS);
  assert.equal(env.ctl.state.versionId, 'ver_after');
  assert.equal(env.ctl.takeFocus(() => true), '[data-edit="s2"]');
});

test('Yes to a question that said the OK is taken back sends confirm true, and to one that said a post stops sends confirmPosts true; the answer says both', async () => {
  const okOnly = await asked({ approved: true });
  await okOnly.ctl.confirmEdit();
  assert.deepEqual([okOnly.calls('lineEdit')[0][3].confirm, okOnly.calls('lineEdit')[0][3].confirmPosts], [true, false]);
  assert.equal(okOnly.ctl.ui.editMessage, 'Words saved. The video is being made again. The OK is taken back.');
  const both = await asked({ approved: true, scheduled: true });
  await both.ctl.confirmEdit();
  assert.deepEqual([both.calls('lineEdit')[0][3].confirm, both.calls('lineEdit')[0][3].confirmPosts], [true, true]);
  assert.equal(both.ctl.ui.editMessage, 'Words saved. The video is being made again. The OK is taken back. Your scheduled post was stopped.');
});

test('dropped pop-ups are named in the answer', async () => {
  const env = await asked();
  env.impl.lineEdit = async () => ({ versionId: 'v', versionNo: 2, queued: true, approvalTakenBack: false, postsStopped: 0, dropped: ['Workflow'] });
  await env.ctl.confirmEdit();
  assert.match(env.ctl.ui.editMessage, /left out: "Workflow"\./);
});

test('while it saves nothing else is sent: a second Yes and Next do nothing', async () => {
  const env = await asked();
  const d = deferred();
  env.impl.lineEdit = () => d.promise;
  const first = env.ctl.confirmEdit();
  await settle();
  assert.equal(env.ctl.ui.editBusy, true);
  await env.ctl.confirmEdit();
  env.ctl.next();
  assert.equal(env.calls('lineEdit').length, 1);
  assert.deepEqual(env.went, []);
  d.resolve({ versionId: 'v', versionNo: 2, queued: true, approvalTakenBack: false, postsStopped: 0, dropped: [] });
  await first;
  assert.equal(env.ctl.ui.editBusy, false);
});

test('a lost reply is said as unknown, the lines are read again and the editor stays open with his words', async () => {
  const env = await asked();
  env.impl.lineEdit = async () => { throw Object.assign(new Error('Failed to fetch'), { code: 'offline', status: 0 }); };
  const loads = env.calls('load').length;
  await env.ctl.confirmEdit();
  assert.equal(env.ctl.ui.editError, WRITE.unknown);
  assert.equal(env.calls('load').length, loads + 1);
  assert.equal(env.ctl.ui.editLine, 's2');
  assert.equal(env.ctl.ui.editText, NEW_WORDS);
  assert.equal(env.ctl.ui.editStep, 'edit');
  assert.equal(env.ctl.ui.editBusy, false);
});

test('a script that changed since the screen loaded: the plain message, the lines are read again, his words stay', async () => {
  const env = await asked();
  env.impl.lineEdit = async () => { throw Object.assign(new Error('This script changed. Reload to see the latest.'), { status: 409, code: 'version_stale' }); };
  const loads = env.calls('load').length;
  await env.ctl.confirmEdit();
  assert.equal(env.ctl.ui.editError, 'This script changed. Reload to see the latest.');
  assert.equal(env.calls('load').length, loads + 1);
  assert.equal(env.ctl.ui.editText, NEW_WORDS);
  assert.equal(env.ctl.ui.editStep, 'edit');
});

test('the OK came back while he typed: the server asks, so the question is shown again with the OK and its warning and the server words', async () => {
  const env = await asked();
  env.approved = true;
  env.impl.lineEdit = async () => { throw Object.assign(new Error('Saving these words makes a new version.'), { status: 409, code: 'needs_confirm' }); };
  await env.ctl.confirmEdit();
  assert.equal(env.ctl.state.approval.approved, true);
  assert.equal(env.ctl.ui.editStep, 'warn');
  assert.equal(env.ctl.ui.editLine, 's2');
  assert.equal(env.ctl.ui.editError, 'Saving these words makes a new version.');
  assert.equal(env.ctl.ui.editVersion, FIXTURE.data.versionId, 'the version he opened the editor on is kept');
  env.impl.lineEdit = undefined;
  await env.ctl.confirmEdit();
  assert.equal(env.calls('lineEdit').at(-1)[3].confirm, true);
  assert.equal(env.ctl.ui.editLine, null);
});

test('any other refusal is said with the server words and the editor stays', async () => {
  const env = await asked();
  env.impl.lineEdit = async () => { throw apiError('This video is being posted to YouTube. Wait for it to finish, then try again.', { status: 409 }); };
  await env.ctl.confirmEdit();
  assert.equal(env.ctl.ui.editError, 'This video is being posted to YouTube. Wait for it to finish, then try again.');
  assert.equal(env.ctl.ui.editLine, 's2');
});

test('on the phone every step does nothing', async () => {
  const env = await started({ data: { ...clone(FIXTURE.data), canWrite: false } });
  const draws = env.redraws;
  env.ctl.openEdit('s2');
  env.ctl.editInput('x y z');
  env.ctl.saveEdit();
  await env.ctl.confirmEdit();
  env.ctl.cancelEdit();
  assert.equal(env.redraws, draws);
  assert.equal(env.calls('lineEdit').length, 0);
});

test('a question that is not open cannot be confirmed (no call)', async () => {
  const env = await opened();
  await env.ctl.confirmEdit();
  assert.equal(env.calls('lineEdit').length, 0);
});

test('opening another line while one is open starts that line fresh', async () => {
  const env = await opened();
  env.ctl.openEdit('s3');
  assert.equal(env.ctl.ui.editLine, 's3');
  assert.equal(env.ctl.ui.editText, env.ctl.state.lines[2].narration);
});

test('the kind of voice and the version reach the state the views read', async () => {
  const env = await started({ data: { ...clone(FIXTURE.data), lineVoice: 'stored' } });
  assert.equal(env.ctl.state.voice.kind, 'stored');
  assert.equal(env.ctl.state.versionId, FIXTURE.data.versionId);
});

test('the version sent is the one the editor was opened on, not the newest: a reload while he types does not move it', async () => {
  const env = await opened();
  env.data.versionId = 'ver_newer'; // another window saved a newer script; the screen reads it again (a hook change, Plan looks...)
  await env.ctl.reload();
  assert.equal(env.ctl.state.versionId, 'ver_newer');
  assert.equal(env.ctl.ui.editVersion, FIXTURE.data.versionId);
  env.ctl.saveEdit();
  env.impl.lineEdit = async () => { throw Object.assign(new Error('This script changed. Reload to see the latest.'), { status: 409, code: 'version_stale' }); };
  await env.ctl.confirmEdit();
  assert.equal(env.calls('lineEdit')[0][3].versionId, FIXTURE.data.versionId);
});

test('after the script changed message is on screen with the new words, the version moves forward and his words are kept; the next save sends the new version', async () => {
  const env = await asked();
  env.data.versionId = 'ver_newer';
  env.impl.lineEdit = async () => { throw Object.assign(new Error('This script changed. Reload to see the latest.'), { status: 409, code: 'version_stale' }); };
  await env.ctl.confirmEdit();
  assert.equal(env.ctl.ui.editError, 'This script changed. Reload to see the latest.');
  assert.equal(env.ctl.ui.editVersion, 'ver_newer');
  assert.equal(env.ctl.ui.editText, NEW_WORDS);
  assert.equal(env.ctl.ui.editStep, 'edit', 'he must press Save words and answer the question again');
  env.impl.lineEdit = undefined;
  env.ctl.saveEdit();
  await env.ctl.confirmEdit();
  assert.equal(env.calls('lineEdit').at(-1)[3].versionId, 'ver_newer');
});

test('the version does not move when the reload after the message failed (he has not seen the new words)', async () => {
  const env = await asked();
  env.data.versionId = 'ver_newer';
  env.impl.lineEdit = async () => { throw Object.assign(new Error('This script changed. Reload to see the latest.'), { status: 409, code: 'version_stale' }); };
  env.impl.load = async () => { throw new Error('offline'); };
  await env.ctl.confirmEdit();
  assert.equal(env.ctl.ui.editVersion, FIXTURE.data.versionId);
  assert.equal(env.ctl.ui.editText, NEW_WORDS);
});

test('a lost reply does not move the version either (the save may have gone through)', async () => {
  const env = await asked();
  env.data.versionId = 'ver_after_maybe';
  env.impl.lineEdit = async () => { throw Object.assign(new Error('Failed to fetch'), { code: 'offline', status: 0 }); };
  await env.ctl.confirmEdit();
  assert.equal(env.ctl.ui.editVersion, FIXTURE.data.versionId);
});

test('a video that waits (stored voice) says it waits, and the question named it before he agreed', async () => {
  const env = await started({ data: { ...clone(FIXTURE.data), lineVoice: 'stored' } });
  env.ctl.openEdit('s2');
  env.ctl.editInput(NEW_WORDS);
  env.ctl.saveEdit();
  env.impl.lineEdit = async () => ({ versionId: 'v2', versionNo: 2, waitingFor: 'a new AI voice', approvalTakenBack: false, postsStopped: 0, dropped: [] });
  await env.ctl.confirmEdit();
  assert.equal(env.ctl.ui.editMessage, 'Words saved. The video is not made again yet. It waits for a new AI voice.');
});

test('a video with his own recording cannot open the editor', async () => {
  const env = await started({ data: { ...clone(FIXTURE.data), lineVoice: 'own' } });
  env.ctl.openEdit('s2');
  assert.equal(env.ctl.ui.editLine, null);
});

test('a finished file cannot open the editor', async () => {
  const env = await started({ data: { ...clone(FIXTURE.data), lineVoice: 'baked' } });
  env.ctl.openEdit('s2');
  assert.equal(env.ctl.ui.editLine, null);
});
