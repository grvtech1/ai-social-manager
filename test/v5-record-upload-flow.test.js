// UI3 step 6: "Use this take" saves a camera take through the Edit upload (take_video) and a voice take as a narration (audio_narration), once,
// with his tick, and keeps the take when it fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../public/v5/features/record/capture.session.js';
import { WHOLE } from '../public/v5/features/record/capture.model.js';
import { useTake, fileNameFor } from '../public/v5/features/record/upload.flow.js';

function rig({ uploadError = null, response = { id: 'ast_1' } } = {}) {
  const calls = {
    uploads: [], narrations: [],
    upload: async (id, file, opts) => { calls.uploads.push({ id, file, opts }); if (uploadError) throw uploadError; return response; },
    uploadNarration: async (id, file, opts) => { calls.narrations.push({ id, file, opts }); if (uploadError) throw uploadError; return response; },
  };
  return { calls, makeFile: (blob, name, type) => ({ blob, name, type }) };
}

async function withTake(source, line = 2, mime = 'video/webm;codecs=vp9,opus') {
  const ticks = [];
  const s = createSession({
    devices: { async open() { return { stream: {}, mics: [], cams: [], micId: '', camId: '' }; }, close() {} },
    recorder: { start: () => ({ stop: async () => ({ blob: { size: 900 }, mime }), onError() {}, bytes: () => 900 }) },
    meter: { attach: () => () => {} },
    timers: { setInterval: (fn) => { ticks.push(fn); return ticks.length; }, clearInterval() {} },
    now: (() => { let t = 0; return () => (t += 1500); })(), makeUrl: () => 'blob:x', revokeUrl() {}, makeId: () => 't1',
  });
  s.setSource(source);
  await s.open();
  s.begin(line);
  ticks[0](); ticks[0](); ticks[0]();
  await s.stop();
  return s;
}
const use = (r, s, over = {}) => useTake({ session: s, calls: r.calls, id: 'v1', line: 2, takeId: 't1', consent: true, makeFile: r.makeFile, ...over });

test('the file is named for the line or the whole script, with the extension the server takes for it', () => {
  assert.equal(fileNameFor(2, 'video/webm;codecs=vp9,opus', 3, 'camera'), 'line-3-take-3.webm');
  assert.equal(fileNameFor(WHOLE, 'audio/webm;codecs=opus', 1, 'voice'), 'script-take-1.webm');
  assert.equal(fileNameFor(WHOLE, 'audio/ogg;codecs=opus', 2, 'voice'), 'script-take-2.ogg');
  assert.equal(fileNameFor(WHOLE, 'audio/mp4', 1, 'voice'), 'script-take-1.m4a', 'a narration cannot be .mp4');
  assert.equal(fileNameFor(0, 'video/mp4', 1, 'camera'), 'line-1-take-1.mp4');
  assert.equal(fileNameFor(0, '', 1, 'camera'), 'line-1-take-1.webm');
});

test('without his tick nothing is sent', async () => {
  const r = rig();
  const s = await withTake('camera');
  const out = await use(r, s, { consent: false });
  assert.deepEqual([out.ok, out.key], [false, 'consent']);
  assert.equal(r.calls.uploads.length + r.calls.narrations.length, 0);
});

test('a take that is not there is a plain problem and nothing is sent', async () => {
  const r = rig();
  const s = await withTake('camera');
  const out = await use(r, s, { takeId: 'nope' });
  assert.deepEqual([out.ok, out.key], [false, 'failed']);
  assert.equal(r.calls.uploads.length, 0);
});

test('a camera take goes through the Edit upload once, with his consent, and marks the line saved; the answer is passed on', async () => {
  const r = rig({ response: { id: 'a', aiEditStarts: '2026-12-25T10:02:00.000Z' } });
  const s = await withTake('camera');
  const out = await use(r, s);
  assert.equal(out.ok, true);
  assert.equal(out.source, 'camera');
  assert.equal(out.response.aiEditStarts, '2026-12-25T10:02:00.000Z');
  assert.equal(r.calls.narrations.length, 0);
  assert.equal(r.calls.uploads.length, 1);
  assert.deepEqual(r.calls.uploads[0].opts, { consent: true });
  assert.equal(r.calls.uploads[0].file.name, 'line-3-take-1.webm');
  assert.equal(r.calls.uploads[0].file.type, 'video/webm');
  assert.equal(s.state().takes[2][0].used, true);
});

test('a voice take is sent as a narration of the whole script, with its audio type', async () => {
  const r = rig({ response: { applied: { versionNo: 2 } } });
  const s = await withTake('voice', WHOLE, 'audio/webm;codecs=opus');
  const out = await useTake({ session: s, calls: r.calls, id: 'v1', line: WHOLE, takeId: 't1', consent: true, readVersion: 'ver_7', makeFile: r.makeFile });
  assert.equal(out.ok, true);
  assert.equal(out.source, 'voice');
  assert.equal(r.calls.uploads.length, 0);
  assert.equal(r.calls.narrations.length, 1);
  assert.deepEqual(r.calls.narrations[0].opts, { consent: true, readVersion: 'ver_7' }, 'the version he was reading goes with the voice');
  assert.equal(r.calls.narrations[0].file.name, 'script-take-1.webm');
  assert.equal(r.calls.narrations[0].file.type, 'audio/webm');
});

test('pressing it twice sends it once, and a saved take is not sent again', async () => {
  const r = rig();
  const s = await withTake('camera');
  const first = use(r, s);
  const second = await use(r, s);
  assert.equal(second.busy, true);
  await first;
  assert.equal(r.calls.uploads.length, 1);
  assert.equal((await use(r, s)).alreadySaved, true);
  assert.equal(r.calls.uploads.length, 1);
});

test('when the upload fails the take stays, unsaved, with the reason and the next step', async () => {
  const r = rig({ uploadError: Object.assign(new Error('The disk is nearly full (0.1 GB free)'), { status: 412, code: 'missing_requirement' }) });
  const s = await withTake('camera');
  const out = await use(r, s);
  assert.deepEqual([out.ok, out.key], [false, 'full']);
  assert.equal(s.state().saveProblem.key, 'full');
  assert.equal(s.state().takes[2][0].used, false);
  assert.ok(s.blobOf('t1'), 'the recording is still in this page');
});

test('a take that is somehow over the server limit is never sent: it says too big', async () => {
  const r = rig();
  const s = await withTake('voice', WHOLE, 'audio/webm');
  const kept = s.blobOf('t1');
  Object.defineProperty(kept.blob, 'size', { value: 61e6 });
  const out = await useTake({ session: s, calls: r.calls, id: 'v1', line: WHOLE, takeId: 't1', consent: true, makeFile: r.makeFile });
  assert.deepEqual([out.ok, out.key], [false, 'tooBig']);
  assert.equal(r.calls.narrations.length, 0);
});

test('each kind of take carries its own key from the truth the page showed; a changed answer keeps the take', async () => {
  const keys = { camera: 'kaggle|false', voice: 'pc|false|true' };
  const truth = { keys: () => keys, refresh: async () => keys };
  const v = rig();
  const sv = await withTake('voice', WHOLE, 'audio/webm');
  await useTake({ session: sv, calls: v.calls, id: 'v1', line: WHOLE, takeId: 't1', consent: true, truth, makeFile: v.makeFile });
  assert.equal(v.calls.narrations[0].opts.truthKey, 'pc|false|true');
  const c = rig();
  const sc = await withTake('camera');
  await useTake({ session: sc, calls: c.calls, id: 'v1', line: 2, takeId: 't1', consent: true, truth, makeFile: c.makeFile });
  assert.equal(c.calls.uploads[0].opts.truthKey, 'kaggle|false');
  const changed = rig({ uploadError: Object.assign(new Error('changed'), { status: 409, code: 'record_changed' }) });
  const sx = await withTake('camera');
  const out = await useTake({ session: sx, calls: changed.calls, id: 'v1', line: 2, takeId: 't1', consent: true, truth, makeFile: changed.makeFile });
  assert.deepEqual([out.ok, out.key], [false, 'changed']);
  assert.equal(sx.state().takes[2][0].used, false, 'the take is kept, not saved');
});

test('with no truth known the Record screen does not send: it reads it again; whatever it reads, he reads the new sentence before the take goes', async () => {
  const noKeys = { keys: () => null, refresh: async () => null };
  const a = rig();
  const sa = await withTake('camera');
  const lost = await useTake({ session: sa, calls: a.calls, id: 'v1', line: 2, takeId: 't1', consent: true, truth: noKeys, makeFile: a.makeFile });
  assert.deepEqual([lost.ok, lost.key], [false, 'unchecked']);
  assert.equal(a.calls.uploads.length, 0, 'nothing was sent');
  assert.equal(sa.state().saveProblem.key, 'unchecked');
  assert.equal(sa.state().takes[2][0].used, false);
  let reads = 0;
  const later = { keys: () => null, refresh: async () => { reads += 1; return { camera: 'k', voice: 'v' }; } };
  const b = rig();
  const sb = await withTake('camera');
  const now = await useTake({ session: sb, calls: b.calls, id: 'v1', line: 2, takeId: 't1', consent: true, truth: later, makeFile: b.makeFile });
  assert.deepEqual([now.ok, now.key, reads], [false, 'changed', 1]);
  assert.equal(b.calls.uploads.length, 0, 'it was read only now, so he has not read it: nothing is sent yet');
});
