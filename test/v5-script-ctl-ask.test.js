// App v5 P1B (PR B5): the Script screen controller, the ask box, the state fixes and Next. Anything that writes a new script asks first
// (it is a new version: the OK is taken back), then waits for the job the way the other pollers do (every 5 s, with an end).
// The fake world's timers run only when the test says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptView } from '../public/v5/features/script/script.view.js';
import { askView } from '../public/v5/features/script/ask.view.js';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { makeEnv, started, clone, FIXTURE, apiError, settle, deferred } from './v5-script-ctl-helpers.js';

const noScript = (state, extra = {}) => ({ ...clone(FIXTURE.data), script: { state, error: state === 'failed' ? 'The AI did not answer in time.' : null, jobId: null }, lines: [], hooks: [], lineCount: 0, unplanned: 0, ...extra });
const finish = (env) => { env.data = clone(FIXTURE.data); env.data.lines[0].look = null; env.data.lines[0].source = null; env.data.unplanned = 1; };

test('the chips fill the box and keep the focus there; typing makes no redraw (the caret must stay where it is)', async () => {
  const env = await started();
  env.ctl.askChip(1);
  assert.equal(env.ctl.ui.askText, 'Make it about 30 seconds.');
  assert.equal(env.ctl.takeFocus(), '#ask-text');
  const draws = env.redraws;
  env.ctl.askInput('Use simpler words please');
  assert.equal(env.ctl.ui.askText, 'Use simpler words please');
  assert.equal(env.redraws, draws);
});

test('Send with nothing written says what to write; nothing is asked', async () => {
  const env = await started();
  env.ctl.askInput('   ');
  env.ctl.ask();
  assert.equal(env.ctl.ui.askError, 'Write what to change.');
  assert.equal(env.ctl.ui.askStep, 'edit');
  env.ctl.askInput('a'.repeat(601));
  env.ctl.ask();
  assert.equal(env.ctl.ui.askError, 'Use 600 letters at most.');
});

test('Send always asks first (a new script is a new version); Keep this script puts the strip away', async () => {
  const env = await started();
  env.ctl.askInput('Use simpler words.');
  env.ctl.ask();
  assert.equal(env.ctl.ui.askStep, 'warn');
  assert.equal(env.ctl.ui.askError, '');
  assert.equal(env.calls('regenerate').length, 0);
  assert.equal(env.ctl.takeFocus(), '[data-ask="cancel"]');
  env.ctl.askCancel();
  assert.equal(env.ctl.ui.askStep, 'edit');
  assert.equal(env.ctl.takeFocus(), '[data-act="ask"]', 'back to the button that asked');
  assert.equal(env.calls('regenerate').length, 0);
  await env.ctl.askConfirm();
  assert.equal(env.calls('regenerate').length, 0, 'a confirm with nothing waiting does nothing');
});

test('Keep waiting for the OK, then the box is emptied: Confirm checks the words again and writes nothing blind', async () => {
  const env = await started();
  env.ctl.askInput('Use simpler words.');
  env.ctl.ask();
  assert.equal(env.ctl.ui.askStep, 'warn');
  env.ctl.askInput('   ');
  await env.ctl.askConfirm();
  assert.equal(env.calls('regenerate').length, 0);
  assert.equal(env.ctl.ui.askError, 'Write what to change.');
  assert.equal(env.ctl.ui.askStep, 'edit');
  assert.equal(env.ctl.ui.askBusy, false);
});

test('the ask box cannot be typed in while its strip waits for the answer', () => {
  const warn = String(askView(fromLooks(FIXTURE.data), { askText: 'Use simpler words.', askStep: 'warn' }));
  assert.match(warn, /<input class="in" id="ask-text"[^>]* disabled/);
  assert.doesNotMatch(String(askView(fromLooks(FIXTURE.data), { askText: 'x', askStep: 'edit' })), /id="ask-text"[^>]* disabled/);
});

test('after a rewrite from the ask box (done, or refused) the focus goes back to the box once it is enabled again', async () => {
  const env = await started();
  env.ctl.askInput('Use simpler words.');
  env.ctl.ask();
  const done = env.ctl.askConfirm();
  await settle();
  assert.equal(env.ctl.takeFocus(() => false), null, 'the box is disabled while it writes');
  finish(env);
  await env.tick();
  await done;
  assert.equal(env.ctl.takeFocus(() => true), '#ask-text');
  const refused = await started({ impl: { regenerate: async () => { throw apiError('The topic is missing.', { status: 422 }); } } });
  refused.ctl.askInput('Use simpler words.');
  refused.ctl.ask();
  await refused.ctl.askConfirm();
  assert.equal(refused.ctl.takeFocus(() => true), '#ask-text');
});

test('Write a new script: the words go to regenerate, the box shows it is writing, and it waits every 5 s until the job is done; then the new script is read and its lines are planned', async () => {
  const env = await started();
  const plans = env.calls('plan').length;
  env.ctl.askInput('Use simpler words.');
  env.ctl.ask();
  const done = env.ctl.askConfirm();
  await settle();
  assert.deepEqual(env.calls('regenerate')[0], ['regenerate', 'cnt_1', 'Use simpler words.']);
  assert.equal(env.ctl.ui.askBusy, true);
  assert.equal(env.ctl.ui.askStep, 'edit');
  await env.tick();
  assert.equal(env.calls('looks').length, 1, 'one look at the job per round');
  assert.equal(env.ctl.ui.askBusy, true, 'still writing');
  finish(env);
  await env.tick();
  await done;
  assert.equal(env.ctl.ui.askBusy, false);
  assert.equal(env.ctl.ui.askText, '');
  assert.equal(env.ctl.state.script.state, 'ready');
  assert.equal(env.calls('plan').length, plans + 1, 'the new script gets its looks planned, once');
});

test('a job that takes too long: the box stops waiting and says to look again later (the job goes on)', async () => {
  const env = await started();
  env.ctl.askInput('Make it 30 s');
  env.ctl.ask();
  const done = env.ctl.askConfirm();
  await settle();
  await env.tick(); await env.tick(); await env.tick();
  await done;
  assert.equal(env.ctl.ui.askBusy, false);
  assert.equal(env.ctl.ui.stillWriting, true);
  assert.equal(env.ctl.ui.stateError, 'Still writing. Check again in a minute.');
  assert.equal(env.ctl.state.script.state, 'writing', 'the screen read the script again at the end of the wait: it is not stale');
});

test('after the wait ran out: no second rewrite can start, and Reload (when the job is done) frees the box again', async () => {
  const env = await started();
  env.ctl.askInput('Make it 30 s');
  env.ctl.ask();
  const done = env.ctl.askConfirm();
  await settle();
  await env.tick(); await env.tick(); await env.tick();
  await done;
  const writes = env.calls('regenerate').length;
  env.ctl.askInput('Another change');
  env.ctl.ask();
  await env.ctl.askConfirm();
  await env.ctl.fix('write');
  await env.ctl.fix('retry');
  assert.equal(env.calls('regenerate').length, writes, 'a script is still being written: nothing more is sent');
  const waiting = String(scriptView(env.ctl.state, env.ctl.viewUi(), { id: 'cnt_1' }));
  assert.match(waiting, /Still writing\. Check again in a minute\./);
  assert.match(waiting, /data-act="reload"/);
  finish(env);
  await env.ctl.fix('reload');
  assert.equal(env.ctl.ui.stillWriting, false);
  assert.equal(env.ctl.ui.stateError, '');
  assert.equal(env.ctl.state.script.state, 'ready');
});

test('Reload after the wait ran out finds the new script: it is adopted like a finished job (the box is emptied, its lines are planned once)', async () => {
  const env = await started();
  env.ctl.askInput('Make it 30 s');
  env.ctl.ask();
  const done = env.ctl.askConfirm();
  await settle();
  await env.tick(); await env.tick(); await env.tick();
  await done;
  assert.equal(env.ctl.ui.stillWriting, true);
  const plans = env.calls('plan').length;
  finish(env);
  await env.ctl.fix('reload');
  await settle();
  assert.equal(env.ctl.ui.stillWriting, false);
  assert.equal(env.ctl.ui.askText, '', 'the old words are gone');
  assert.equal(env.calls('plan').length, plans + 1, 'the new script gets its looks planned');
});

test('the wait ran out but the script is done by the last look: it is adopted at once, no "still writing" message', async () => {
  const env = await started();
  env.ctl.askInput('Make it 30 s');
  env.ctl.ask();
  const plans = env.calls('plan').length;
  const done = env.ctl.askConfirm();
  await settle();
  await env.tick(); await env.tick();
  env.impl.looks = async () => ({ script: { state: 'writing' } }); // the polls still say writing ...
  finish(env); // ... but the script is there when the screen reads it again
  await env.tick();
  await done;
  assert.equal(env.ctl.ui.stillWriting, false);
  assert.equal(env.ctl.ui.stateError, '');
  assert.equal(env.ctl.ui.askBusy, false);
  assert.equal(env.ctl.ui.askText, '');
  assert.equal(env.ctl.state.script.state, 'ready');
  assert.equal(env.calls('plan').length, plans + 1);
});

test('a screen that was left waiting and timed out while its reload failed keeps the box and Write locked, with a Reload in sight', async () => {
  const env = await started();
  env.ctl.askInput('Make it 30 s');
  env.ctl.ask();
  const done = env.ctl.askConfirm();
  await settle();
  env.impl.load = async () => { throw apiError('Down', { status: 503 }); };
  await env.tick(); await env.tick(); await env.tick();
  await done;
  assert.equal(env.ctl.state.script.state, 'ready', 'the old script is still drawn');
  const html = String(scriptView(env.ctl.state, env.ctl.viewUi(), { id: 'cnt_1' }));
  assert.match(html, /id="ask-text"[^>]* disabled/);
  assert.match(html, /Still writing\. Check again in a minute\./);
  assert.match(html, /data-act="reload"/);
});

test('a rewrite that cannot start shows the server\'s plain reason and the words stay in the box', async () => {
  const env = await started({ impl: { regenerate: async () => { throw apiError('This video is scheduled', { status: 409, hint: 'Edit the script first.' }); } } });
  env.ctl.askInput('Use simpler words.');
  env.ctl.ask();
  await env.ctl.askConfirm();
  assert.equal(env.ctl.ui.askError, 'This video is scheduled Edit the script first.');
  assert.equal(env.ctl.ui.askBusy, false);
  assert.equal(env.ctl.ui.askText, 'Use simpler words.');
});

test('Keep this script (askCancel) does nothing on the phone: no redraw', async () => {
  const env = await started({ data: { ...clone(FIXTURE.data), canWrite: false } });
  const draws = env.redraws;
  env.ctl.askCancel();
  assert.equal(env.redraws, draws);
});

test('Try again after the first load failed starts the screen (plan and watch), not just a reload', async () => {
  const env = makeEnv();
  env.impl.load = async () => { throw apiError('Down', { status: 503 }); };
  await env.ctl.start();
  assert.equal(env.ctl.state, null);
  assert.equal(env.ctl.loadError, 'Down');
  delete env.impl.load;
  await env.ctl.fix('reload');
  await settle();
  assert.equal(env.ctl.loadError, '');
  assert.equal(env.ctl.state.script.state, 'ready');
  assert.equal(env.calls('plan').length, 1, 'the lines with no look get their one plan');
});

test('a double click on the Reload of a failed first load starts the screen once', async () => {
  const env = makeEnv();
  env.impl.load = async () => { throw apiError('Down', { status: 503 }); };
  await env.ctl.start();
  const d = deferred();
  env.impl.load = () => d.promise;
  const loads = env.calls('load').length;
  const first = env.ctl.fix('reload');
  const second = env.ctl.fix('reload');
  await settle();
  assert.equal(env.calls('load').length, loads + 1, 'one start, not two');
  d.resolve({ looks: clone(FIXTURE.data), approved: false, scheduled: false });
  await first;
  await second;
  assert.equal(env.calls('plan').length, 1, 'and the plan runs once');
  delete env.impl.load;
  await env.ctl.fix('reload'); // a Reload on a loaded screen only reads again
  assert.equal(env.calls('plan').length, 1);
});

test('the wait for a job stops with the screen: nothing is scheduled after it closed while a look was on its way', async () => {
  const env = await started();
  const d = deferred();
  env.impl.looks = () => d.promise;
  env.ctl.askInput('Use simpler words.');
  env.ctl.ask();
  const done = env.ctl.askConfirm();
  await settle();
  const round = env.timers.splice(0)[0];
  const running = round();
  env.ctl.stop();
  d.resolve({ script: { state: 'writing' } });
  await running;
  await done;
  assert.equal(env.timers.filter(Boolean).length, 0, 'no new round after stop');
});

test('the phone cannot ask, confirm, fix or go to Make', async () => {
  const env = await started({ data: { ...clone(FIXTURE.data), canWrite: false } });
  env.ctl.askInput('Use simpler words.');
  env.ctl.ask();
  await env.ctl.askConfirm();
  await env.ctl.fix('write');
  env.ctl.next();
  assert.equal(env.ctl.ui.askStep, 'edit');
  assert.equal(env.calls('regenerate').length, 0);
  assert.deepEqual(env.went, []);
});

test('Write the script on a video with no script and no OK: no strip, regenerate with no instructions, then it waits', async () => {
  const env = await started({ data: noScript('none') });
  const done = env.ctl.fix('write');
  await settle();
  assert.deepEqual(env.calls('regenerate')[0].slice(0, 2), ['regenerate', 'cnt_1']);
  assert.equal(env.calls('regenerate')[0][2], undefined, 'no instructions');
  assert.equal(env.ctl.ui.stateBusy, true);
  finish(env);
  await env.tick();
  await done;
  assert.equal(env.ctl.ui.stateBusy, false);
  assert.equal(env.ctl.state.script.state, 'ready');
});

// The server's own answers for a video with no script yet and for a failed first script (no version): canWrite is the laptop flag only.
const NONE = Object.freeze({ canWrite: true, title: 'A topic', lang: 'hinglish', script: { state: 'none', error: null, jobId: null }, lineCount: 0, unplanned: 0, lines: [], hooks: [], hookPick: null, looks: [] });

test('a video with no script yet: Write the script is enabled on the laptop and calls the write; on the phone it is disabled', async () => {
  const env = await started({ data: clone(NONE) });
  assert.equal(env.ctl.state.canWrite, true);
  const view = String(scriptView(env.ctl.state, env.ctl.viewUi(), { id: 'cnt_1' }));
  assert.match(view, /<button type="button" class="btn k" data-act="write">/);
  const done = env.ctl.fix('write');
  await settle();
  assert.equal(env.calls('regenerate').length, 1);
  finish(env);
  await env.tick();
  await done;
  const phone = await started({ data: { ...clone(NONE), canWrite: false } });
  assert.match(String(scriptView(phone.ctl.state, phone.ctl.viewUi(), { id: 'cnt_1' })), /data-act="write"[^>]*disabled/);
});

test('a failed first script (no version): Try again is enabled, needs no strip, and writes', async () => {
  const env = await started({ data: { ...clone(NONE), script: { state: 'failed', error: 'The AI did not answer in time.', jobId: null } } });
  assert.match(String(scriptView(env.ctl.state, env.ctl.viewUi(), { id: 'cnt_1' })), /<button type="button" class="btn k" data-act="retry">/);
  const done = env.ctl.fix('retry');
  await settle();
  assert.equal(env.ctl.ui.fixStep, null);
  assert.equal(env.calls('regenerate').length, 1);
  finish(env);
  await env.tick();
  await done;
});

test('Try again on a failed script of an approved video asks first (the new script is a new version); then it writes', async () => {
  const env = await started({ data: noScript('failed'), approved: true });
  await env.ctl.fix('retry');
  assert.equal(env.ctl.ui.fixStep, 'warn');
  assert.equal(env.calls('regenerate').length, 0);
  assert.equal(env.ctl.takeFocus(), '[data-ask="cancel"]');
  const done = env.ctl.askConfirm();
  await settle();
  assert.equal(env.calls('regenerate').length, 1);
  assert.equal(env.ctl.ui.fixStep, null);
  finish(env);
  await env.tick();
  await done;
  assert.equal(env.ctl.state.script.state, 'ready');
});

test('Try again on a READY script with no lines replaces a script: it always asks first, even with no OK; Keep this script calls nothing', async () => {
  const env = await started({ data: noScript('ready') });
  await env.ctl.fix('retry');
  assert.equal(env.ctl.ui.fixStep, 'warn');
  assert.equal(env.calls('regenerate').length, 0);
  env.ctl.askCancel();
  assert.equal(env.ctl.ui.fixStep, null);
  assert.equal(env.calls('regenerate').length, 0);
});

test('a fix that cannot start shows the reason in the state panel', async () => {
  const env = await started({ data: noScript('none'), impl: { regenerate: async () => { throw apiError('The topic is missing.', { status: 422 }); } } });
  await env.ctl.fix('write');
  assert.equal(env.ctl.ui.stateError, 'The topic is missing.');
  assert.equal(env.ctl.ui.stateBusy, false);
});

test('Reload reads the script again', async () => {
  const env = await started({ data: noScript('writing') });
  const loads = env.calls('load').length;
  await env.ctl.fix('reload');
  assert.equal(env.calls('load').length, loads + 1);
});

test('a screen opened while the script is being written watches the job and shows the script when it is done', async () => {
  const env = await started({ data: noScript('writing') });
  assert.equal(env.timers.length, 1, 'one timer waiting');
  finish(env);
  await env.tick();
  assert.equal(env.ctl.state.script.state, 'ready');
  assert.equal(env.calls('plan').length, 1);
});

test('closing the screen stops the waiting: no more calls, no redraw', async () => {
  const env = await started({ data: noScript('writing') });
  env.ctl.stop();
  const calls = env.log.length;
  const draws = env.redraws;
  await env.tick();
  assert.equal(env.log.length, calls);
  assert.equal(env.redraws, draws);
});

test('Next: Make opens the Make screen for this id; refused while a hook, a look or a rewrite is being saved', async () => {
  const env = await started();
  env.ctl.next();
  assert.deepEqual(env.went, ['#/make/cnt_1']);
  const busy = makeEnv();
  await busy.ctl.start();
  busy.ctl.askInput('x');
  busy.ctl.ask();
  busy.ctl.askConfirm();
  await settle();
  busy.ctl.next();
  assert.deepEqual(busy.went, [], 'a new script is being written: do not leave');
});

test('Keep this script on the Try again question puts the focus back on Try again', async () => {
  const env = await started({ data: noScript('failed'), approved: true });
  await env.ctl.fix('retry');
  env.ctl.takeFocus();
  env.ctl.askCancel();
  assert.equal(env.ctl.ui.fixStep, null);
  assert.equal(env.ctl.takeFocus(), '[data-act="retry"]');
  assert.equal(env.calls('regenerate').length, 0);
});
