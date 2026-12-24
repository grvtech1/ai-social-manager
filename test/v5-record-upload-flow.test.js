// UI3 step 6: "Use this take" sends the take through the same upload the Edit screen uses, once, with his tick, and keeps the take when it fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../public/v5/features/record/capture.session.js';
import { useTake, fileNameFor } from '../public/v5/features/record/upload.flow.js';

function rig({ uploadError = null } = {}) {
  const calls = { uploads: [], upload: async (id, file, opts) => { calls.uploads.push({ id, file, opts }); if (uploadError) throw uploadError; return { ok: true }; } };
  const s = createSession({ devices: { async open() { return { stream: {}, mics: [], cams: [], micId: '', camId: '' }; }, close() {} }, recorder: { start: () => ({ stop: async () => ({ blob: { size: 900 }, mime: 'video/webm;codecs=vp9,opus' }), onError() {} }) }, meter: { attach: () => () => {} }, timers: { setInterval: () => 1, clearInterval() {} }, now: (() => { let t = 0; return () => (t += 1500); })(), makeUrl: () => 'blob:x', revokeUrl() {}, makeId: (() => { let n = 0; return () => `t${++n}`; })() });
  return { calls, s, makeFile: (blob, name, type) => ({ blob, name, type }) };
}
test('the file is named for the line and typed as the browser file it is', () => {
  assert.equal(fileNameFor(2, 'video/webm;codecs=vp9,opus', 3), 'line-3-take-3.webm');
  assert.equal(fileNameFor(0, '', 1), 'line-1-take-1.webm');
});

test('without his tick nothing is sent', async () => {
  const r = rig();
  const out = await useTake({ session: r.s, calls: r.calls, id: 'v1', line: 0, takeId: 't1', consent: false, makeFile: r.makeFile });
  assert.equal(out.ok, false);
  assert.equal(out.key, 'consent');
  assert.equal(r.calls.uploads.length, 0);
});

test('a take that is not there is a plain problem and nothing is sent', async () => {
  const r = rig();
  const out = await useTake({ session: r.s, calls: r.calls, id: 'v1', line: 0, takeId: 'nope', consent: true, makeFile: r.makeFile });
  assert.deepEqual([out.ok, out.key], [false, 'failed']);
  assert.equal(r.calls.uploads.length, 0);
});

async function withTake(r) {
  // drive a real take through the session with a manual timer
  const ticks = [];
  const s = createSession({
    devices: { async open() { return { stream: {}, mics: [], cams: [], micId: '', camId: '' }; }, close() {} },
    recorder: { start: () => ({ stop: async () => ({ blob: { size: 900 }, mime: 'video/webm;codecs=vp9,opus' }), onError() {} }) },
    meter: { attach: () => () => {} },
    timers: { setInterval: (fn) => { ticks.push(fn); return ticks.length; }, clearInterval() {} },
    now: (() => { let t = 0; return () => (t += 1500); })(), makeUrl: () => 'blob:x', revokeUrl() {}, makeId: () => 't1',
  });
  await s.open();
  s.begin(2);
  ticks[0](); ticks[0](); ticks[0]();
  await s.stop();
  return s;
}

test('Use this take sends it once through the Edit upload with his consent and marks the line saved', async () => {
  const r = rig();
  const s = await withTake(r);
  const out = await useTake({ session: s, calls: r.calls, id: 'v1', line: 2, takeId: 't1', consent: true, makeFile: r.makeFile });
  assert.equal(out.ok, true);
  assert.equal(r.calls.uploads.length, 1);
  assert.equal(r.calls.uploads[0].id, 'v1');
  assert.deepEqual(r.calls.uploads[0].opts, { consent: true });
  assert.equal(r.calls.uploads[0].file.name, 'line-3-take-1.webm');
  assert.equal(r.calls.uploads[0].file.type, 'video/webm');
  assert.equal(s.state().takes[2][0].used, true);
});

test('pressing it twice sends it once', async () => {
  const r = rig();
  const s = await withTake(r);
  const first = useTake({ session: s, calls: r.calls, id: 'v1', line: 2, takeId: 't1', consent: true, makeFile: r.makeFile });
  const second = await useTake({ session: s, calls: r.calls, id: 'v1', line: 2, takeId: 't1', consent: true, makeFile: r.makeFile });
  assert.equal(second.busy, true);
  await first;
  assert.equal(r.calls.uploads.length, 1);
  const again = await useTake({ session: s, calls: r.calls, id: 'v1', line: 2, takeId: 't1', consent: true, makeFile: r.makeFile });
  assert.equal(again.alreadySaved, true, 'a saved take is not sent a second time');
  assert.equal(r.calls.uploads.length, 1);
});

test('when the upload fails the take stays, unsaved, with the reason and the next step', async () => {
  const r = rig({ uploadError: Object.assign(new Error('The disk is nearly full (0.1 GB free)'), { status: 412, code: 'missing_requirement' }) });
  const s = await withTake(r);
  const out = await useTake({ session: s, calls: r.calls, id: 'v1', line: 2, takeId: 't1', consent: true, makeFile: r.makeFile });
  assert.deepEqual([out.ok, out.key], [false, 'full']);
  assert.equal(s.state().saveProblem.key, 'full');
  assert.equal(s.state().takes[2][0].used, false);
  assert.ok(s.blobOf('t1'), 'the recording is still in this page');
});
