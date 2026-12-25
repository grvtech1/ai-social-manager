// UI3 step 6: every way recording or saving can fail has one plain sentence and one next step, and none is silent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceProblem, uploadProblem, problemText } from '../public/v5/features/record/errors.model.js';
import { PROBLEMS } from '../public/v5/strings/en.record.js';

const named = (name, extra = {}) => Object.assign(new Error(name), { name, ...extra });

test('a refused permission is "denied" with a way to allow it', () => {
  for (const n of ['NotAllowedError', 'SecurityError', 'PermissionDeniedError']) assert.equal(deviceProblem(named(n), { source: 'voice' }), 'denied');
});

test('no device is told apart for voice and camera', () => {
  assert.equal(deviceProblem(named('NotFoundError'), { source: 'voice' }), 'noMic');
  assert.equal(deviceProblem(named('NotFoundError'), { source: 'camera' }), 'noCam');
  assert.equal(deviceProblem(named('NotFoundError'), { source: 'camera', micFound: false }), 'noMic');
});

test('a device in use, a chosen device that went away, and a browser that cannot', () => {
  assert.equal(deviceProblem(named('NotReadableError'), {}), 'busy');
  assert.equal(deviceProblem(named('OverconstrainedError'), {}), 'picked');
  assert.equal(deviceProblem(new TypeError('x'), {}), 'unsupported');
  assert.equal(deviceProblem(Object.assign(new Error('x'), { code: 'no_media' }), {}), 'unsupported');
});

test('an unknown device error is still said, never swallowed', () => {
  assert.equal(deviceProblem(new Error('strange'), {}), 'busy');
  assert.equal(deviceProblem(undefined, {}), 'busy');
});

test('saving: a full disk, a big file, an unreachable app, the phone and any other answer', () => {
  assert.equal(uploadProblem({ code: 'missing_requirement', status: 412, message: 'The disk is nearly full (0.2 GB free)' }).key, 'full');
  assert.equal(uploadProblem({ status: 500, message: 'ENOSPC: no space left on device' }).key, 'full');
  assert.equal(uploadProblem({ status: 413, message: 'x' }).key, 'tooBig');
  assert.equal(uploadProblem({ status: 400, message: 'This file is larger than 600 MB' }).key, 'tooBig');
  assert.equal(uploadProblem({ code: 'offline', status: 0, message: 'x' }).key, 'offline');
  assert.equal(uploadProblem({ code: 'timeout', message: 'x' }).key, 'offline');
  assert.equal(uploadProblem({ status: 403, message: 'This only works on the laptop' }).key, 'phone');
  const other = uploadProblem({ status: 400, message: 'FFmpeg could not read this media file', hint: 'Record again.' });
  assert.equal(other.key, 'failed');
  assert.match(other.why, /could not read this media file/);
  assert.match(other.why, /Record again/);
});

test('every problem has a sentence and a next step; the ones with a button name it', () => {
  for (const [key, p] of Object.entries(PROBLEMS)) {
    assert.ok(p.text.length > 10, key);
    assert.ok(p.next.length > 10, key);
    assert.equal(typeof p.fix, 'string', key);
  }
  assert.deepEqual(Object.keys(PROBLEMS).sort(), ['busy', 'changed', 'denied', 'empty', 'failed', 'full', 'noCam', 'noMic', 'offline', 'phone', 'picked', 'recorder', 'tooBig', 'unchecked', 'unplugged', 'unsupported']);
});

test('problemText fills in the reason and ends each part with a full stop', () => {
  const t = problemText('failed', 'The file was cut short');
  assert.match(t.text, /The file was cut short/);
  assert.equal(t.fix, PROBLEMS.failed.fix);
  assert.match(problemText('denied').text, /\.$/);
  assert.equal(problemText('nope').text, PROBLEMS.busy.text, 'an unknown key falls back to a known sentence');
});

test('a connection dropped while the take was going up is "offline", whatever the browser calls it', () => {
  for (const err of [
    new TypeError('Failed to fetch'), new TypeError('NetworkError when attempting to fetch resource.'), new TypeError('Load failed'), new TypeError('network error'),
    Object.assign(new Error('aborted'), { name: 'AbortError' }), Object.assign(new Error('x'), { name: 'NetworkError' }), new Error('read ECONNRESET'),
    { status: 502, message: 'Bad Gateway' }, { status: 504, message: 'Gateway Timeout' },
  ]) assert.equal(uploadProblem(err).key, 'offline', String(err?.message));
  assert.equal(uploadProblem(new Error('Something unrelated failed')).key, 'failed');
});

test('an upload refused because what leaves the laptop changed is its own problem, and the take is kept', () => {
  const p = uploadProblem(Object.assign(new Error('What happens to this take has changed since the page was opened.'), { status: 409, code: 'record_changed' }));
  assert.equal(p.key, 'changed');
  assert.match(problemText('changed').next, /press Use this take again/);
});
