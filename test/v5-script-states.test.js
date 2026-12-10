// App v5 P1B (PR B4): the Script screen's states: no script, writing, failed, recording, ready. Each one says what is going on in
// plain words and has a visible button, never a dead page. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stateModel } from '../public/v5/features/script/states.model.js';

test('ready has no state panel: the screen shows the script', () => {
  assert.equal(stateModel({ state: 'ready', error: null, jobId: null }, { id: 'cnt_1' }), null);
});

test('ready with no lines at all (the screen was given a count of 0) is a plain "no lines" state with Try again, not an empty list', () => {
  const m = stateModel({ state: 'ready', error: null, jobId: null }, { id: 'cnt_1', lineCount: 0 });
  assert.equal(m.kind, 'empty');
  assert.equal(m.title, 'This script has no lines');
  assert.ok(m.message.length > 10);
  assert.deepEqual({ label: m.fix.label, action: m.fix.action }, { label: 'Try again', action: 'retry' });
  assert.equal(stateModel({ state: 'ready' }, { id: 'c', lineCount: 3 }), null);
  assert.equal(stateModel({ state: 'ready' }, { id: 'c' }), null, 'no count given: nothing to say');
});

test('none: "No script yet" and the main button "Write the script"', () => {
  const m = stateModel({ state: 'none', error: null, jobId: null }, { id: 'cnt_1' });
  assert.equal(m.kind, 'none');
  assert.equal(m.title, 'No script yet');
  assert.ok(m.message.length > 10);
  assert.deepEqual({ label: m.fix.label, action: m.fix.action, quiet: m.fix.quiet }, { label: 'Write the script', action: 'write', quiet: false });
});

test('writing: says it takes a few minutes and has a quiet Reload', () => {
  const m = stateModel({ state: 'writing', error: null, jobId: 'job_1' }, { id: 'cnt_1' });
  assert.equal(m.kind, 'writing');
  assert.equal(m.title, 'Writing your script');
  assert.equal(m.message, 'This takes a few minutes.', 'the message does not repeat the title');
  assert.deepEqual({ label: m.fix.label, action: m.fix.action, quiet: m.fix.quiet }, { label: 'Reload', action: 'reload', quiet: true });
});

test('failed: shows the server reason in plain words and "Try again"', () => {
  const m = stateModel({ state: 'failed', error: 'The AI did not answer in time.', jobId: 'job_2' }, { id: 'cnt_1' });
  assert.equal(m.kind, 'failed');
  assert.equal(m.reason, 'The AI did not answer in time.');
  assert.equal(m.fix.label, 'Try again');
  assert.equal(m.fix.action, 'retry');
});

test('failed with no reason still gives a plain sentence, never an empty panel or "null"', () => {
  for (const error of [null, '', undefined, '   ']) {
    const m = stateModel({ state: 'failed', error }, { id: 'cnt_1' });
    assert.ok(m.reason.length > 10, `reason for ${JSON.stringify(error)}`);
    assert.doesNotMatch(m.reason, /null|undefined/);
  }
});

test('recording: "This video starts from your recording" and a link to Edit for this id', () => {
  const m = stateModel({ state: 'recording', error: null, jobId: null }, { id: 'cnt_a/b' });
  assert.equal(m.kind, 'recording');
  assert.equal(m.title, 'This video starts from your recording');
  assert.equal(m.fix.label, 'Open Edit');
  assert.equal(m.fix.action, 'edit');
  assert.equal(m.fix.href, '#/edit/cnt_a%2Fb');
});

test('every non-ready state has a title, a message and a visible fix with a label', () => {
  for (const state of ['none', 'writing', 'failed', 'recording']) {
    const m = stateModel({ state, error: 'x' }, { id: 'c' });
    assert.ok(m.title && m.message, state);
    assert.ok(m.fix && m.fix.label && m.fix.action, state);
  }
});

test('an unknown state is treated like a script that could not be read: a plain message and Reload, not a blank page', () => {
  const m = stateModel({ state: 'strange' }, { id: 'c' });
  assert.equal(m.kind, 'unknown');
  assert.equal(m.fix.action, 'reload');
  assert.equal(stateModel(null, { id: 'c' }).kind, 'unknown');
});

test('the models are frozen', () => {
  const m = stateModel({ state: 'none' }, { id: 'c' });
  assert.ok(Object.isFrozen(m) && Object.isFrozen(m.fix));
});

test('no state message starts by repeating its own title', () => {
  for (const state of ['none', 'writing', 'failed', 'recording']) {
    const m = stateModel({ state }, { id: 'c' });
    assert.ok(!m.message.startsWith(m.title), state);
  }
});
