// UI3: the Edit screen's upload says where the recording goes (the same model as Record), sends the key of what it said, handles "a setting changed"
// like Record, and tells apart what the server did: kept only, waits for him, queued, saved only. After a reload the page agrees (waitingText).
// Pure and fake calls: nothing is sent anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isHeldReason, outcomeOf, waitingText } from '../public/v5/features/edit/edit.upload.model.js';
import { uploadRecording } from '../public/v5/features/edit/edit.upload.js';
import { editApi } from '../public/v5/features/edit/edit.api.js';
import { WRITE } from '../public/v5/strings/en.write.js';

const NOW = Date.parse('2026-12-25T10:00:00.000Z');
const AT = (min) => new Date(NOW + min * 60_000).toISOString();
const truthAnswer = (soundGoes = 'kaggle', camera = `${soundGoes}|false`) => ({ soundGoes, rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera, voice: 'v' }, why: soundGoes === 'nowhere' ? 'noSpeech' : null });
const FILE = { name: 'take.mp4' };

/** The page's truth holder, as the route builds it: keys now, and a refresh that reads the (changed) answer. */
function holder(first, later = first) {
  let now = first;
  const log = { refreshes: 0 };
  return { log, keys: () => now?.keys ?? null, refresh: async () => { log.refreshes += 1; now = later; return now?.keys ?? null; }, answer: () => now };
}
function fakeCalls(answer) {
  const sent = [];
  return { sent, upload: async (id, file, opts) => { sent.push({ id, file, ...opts }); if (answer instanceof Error) throw answer; return answer; } };
}
const run = (calls, truth, extra = {}) => uploadRecording({ calls, id: 'cnt_1', file: FILE, consent: true, truth, now: NOW, ...extra });

test('no key: the page could not check where it goes, so nothing is sent, the file is kept, and the next press has a fresh answer', async () => {
  const calls = fakeCalls({});
  const out = await run(calls, holder(null, truthAnswer('kaggle')));
  assert.equal(calls.sent.length, 0);
  assert.equal(out.state, 'changed');
  assert.equal(out.held, FILE);
  const none = await run(calls, holder(null, null));
  assert.equal(calls.sent.length, 0);
  assert.equal(none.state, 'unchecked');
  assert.equal(none.held, FILE);
});

test('without his tick nothing is sent', async () => {
  const calls = fakeCalls({});
  const out = await run(calls, holder(truthAnswer()), { consent: false });
  assert.equal(calls.sent.length, 0);
  assert.equal(out.state, 'consent');
});

test('the right key goes with the file, once, with his tick', async () => {
  const calls = fakeCalls({ aiEditStarts: AT(2) });
  const out = await run(calls, holder(truthAnswer('kaggle')));
  assert.equal(calls.sent.length, 1);
  assert.deepEqual([calls.sent[0].id, calls.sent[0].consent, calls.sent[0].truthKey], ['cnt_1', true, 'kaggle|false']);
  assert.equal(out.state, 'queued');
  assert.match(out.text, /^Saved\. In about 2 minutes the sound of your recording goes to Kaggle/);
  assert.equal(out.held, null);
});

test('queued from the truth he read: heard on this laptop, or not known', () => {
  const at = (truth) => outcomeOf({ response: { aiEditStarts: AT(3) }, now: NOW, truth });
  assert.match(at(truthAnswer('pc')).text, /heard on this laptop/);
  assert.doesNotMatch(at(truthAnswer('pc')).text, /Kaggle/);
  assert.match(at(null).text, /found in about 3 minutes/);
});

test('a setting changed before the press (409 record_changed): the file is kept, the answer is read again, he presses again', async () => {
  const err = Object.assign(new Error('What happens to this take has changed since the page was opened.'), { code: 'record_changed', status: 409 });
  const calls = fakeCalls(err);
  const truth = holder(truthAnswer('nowhere'), truthAnswer('kaggle'));
  const out = await run(calls, truth);
  assert.equal(out.state, 'changed');
  assert.equal(out.held, FILE, 'the file is not lost');
  assert.equal(out.bad, true);
  assert.equal(truth.log.refreshes, 1, 'the new note is read');
  assert.equal(truth.keys().camera, 'kaggle|false');
  // The next press sends the new key.
  const again = fakeCalls({ aiEditStarts: AT(2) });
  await run(again, truth);
  assert.equal(again.sent[0].truthKey, 'kaggle|false');
});

test('a setting changed during the upload: the server kept it and sent nothing, and the page says so', async () => {
  const calls = fakeCalls({ id: 'ast_1', promiseBroken: true });
  const out = await run(calls, holder(truthAnswer('nowhere')));
  assert.equal(out.state, 'held');
  assert.equal(out.text, 'Saved. Not sent anywhere: a setting changed while it was uploading. Read where it goes now, then choose again.');
  assert.equal(out.held, null, 'it is saved: nothing to send again');
  assert.equal(out.refresh, true, 'the new note is read');
});

test('from the phone: the server keeps it and says what to do; nothing is said to be transcribing', async () => {
  const waits = 'Your recording was added from the phone. Press Transcribe on the laptop to start.';
  const out = await run(fakeCalls({ aiEditWaits: waits }), holder(truthAnswer('nowhere')));
  assert.equal(out.state, 'waits');
  assert.match(out.text, /^Saved, but not started\. Your recording was added from the phone\. Press Transcribe on the laptop to start\. Nothing was sent\.$/);
  assert.doesNotMatch(out.text, /being transcribed/);
});

test('a finished reel (notApplied): only kept, in the server\'s words', () => {
  const out = outcomeOf({ response: { notApplied: 'Saved, not applied. This is a finished video' }, now: NOW });
  assert.equal(out.state, 'kept');
  assert.equal(out.text, 'Saved, not applied. This is a finished video.');
});

test('saved and nothing else said: it says nothing is sent until the next step, never "transcribing"', () => {
  const out = outcomeOf({ response: {}, now: NOW });
  assert.equal(out.state, 'saved');
  assert.match(out.text, /^Saved\. Nothing is sent anywhere until you start the next step\.$/);
});

test('a lost reply is said as unknown, never sent twice, and the page is told to read the server again', async () => {
  const calls = fakeCalls(Object.assign(new Error('timeout'), { code: 'timeout' }));
  const out = await run(calls, holder(truthAnswer()));
  assert.equal(calls.sent.length, 1);
  assert.equal(out.state, 'lost');
  assert.equal(out.text, WRITE.unknown);
  assert.equal(out.reload, true);
  assert.equal(out.held, null);
});

test('any other failure says why and keeps nothing held', async () => {
  const out = await run(fakeCalls(Object.assign(new Error('The file content does not match its extension'), { status: 422, code: 'invalid' })), holder(truthAnswer()));
  assert.equal(out.state, 'failed');
  assert.equal(out.bad, true);
  assert.match(out.text, /Could not upload your recording: The file content does not match its extension/);
});

test('after a reload the page agrees with the server: running, queued, failed, waiting for him, nothing started', () => {
  const take = (job, reason = '') => waitingText({ jobs: { transcribe: job }, reason, now: NOW });
  assert.match(take({ status: 'running' }), /^Your recording is being transcribed/);
  assert.match(take({ status: 'queued', startsAt: AT(2) }), /^Your recording is saved\. Transcribing starts in about 2 minutes\.$/);
  assert.match(take({ status: 'queued' }), /starts soon/);
  assert.match(take({ status: 'queued', startsAt: AT(-1) }), /starts soon/, 'a start time already past is never "about 1 minute"');
  assert.match(take({ status: 'queued', startsAt: AT(0.2) }), /starts soon/);
  assert.match(take({ status: 'failed', error: 'Kaggle said no' }), /^Transcribing did not finish: Kaggle said no\./);
  const held = 'A setting changed after you chose this recording, so nothing was sent. Check where it goes now in Settings, then press Transcribe.';
  assert.equal(take({ status: 'succeeded', result: { chainStopped: 'promise_changed' } }, held), held);
  assert.equal(take(null, held), held);
  assert.match(take(null), /^Your recording is saved\. Nothing is sent until you start transcribing\.$/);
  assert.doesNotMatch(take(null), /being transcribed/);
  assert.doesNotMatch(take({ status: 'cancelled' }), /being transcribed/);
});

test('the edit api sends the key the page showed, and reads the truth (a failure is null, never a guess)', async () => {
  const seen = [];
  const api = async (method, path, body, opts) => { seen.push([method, path, opts]); if (path.includes('record-truth')) throw new Error('down'); return {}; };
  await editApi(api).upload('cnt_1', { name: 'a.mp4', type: 'video/mp4' }, { consent: true, truthKey: 'kaggle|false' });
  await editApi(api).upload('cnt_1', { name: 'a.mp4', type: 'video/mp4' }, { consent: true });
  assert.equal(new URL(seen[0][1], 'http://x').searchParams.get('truth_key'), 'kaggle|false');
  assert.equal(new URL(seen[1][1], 'http://x').searchParams.get('truth_key'), null);
  assert.equal(await editApi(api).truth('cnt_1'), null);
  assert.deepEqual(seen.at(-1).slice(0, 2), ['GET', '/api/content/cnt_1/record-truth']);
});

test('the held reason (a setting changed) says where the recording would go: after a reload too', () => {
  const reason = 'A setting changed after you chose this recording, so it was not sent. Check where it goes now in Settings, then press Transcribe.';
  assert.equal(isHeldReason({ reason, job: null }), true);
  assert.equal(isHeldReason({ reason: 'Turn on Kaggle in Setup to transcribe your recording.', job: null }), false);
  assert.equal(isHeldReason({ reason: '', job: { status: 'succeeded', result: { chainStopped: 'promise_changed' } } }), true);
  assert.equal(isHeldReason({ reason: '', job: { status: 'failed', error: reason } }), true);
});

test('the server\'s two held sentences are both recognised', async () => {
  const { PROMISE_BROKEN, PROMISE_BROKEN_VOICE } = await import('../src/content/record-promise.js');
  assert.equal(isHeldReason({ reason: PROMISE_BROKEN }), true);
  assert.equal(isHeldReason({ reason: PROMISE_BROKEN_VOICE }), true);
});

test('after a reload, the waiting page of a kept-not-sent recording reads the answer and says where it would go; another waiting page does not', async () => {
  const { createUploadPart } = await import('../public/v5/features/edit/edit.upload.route.js');
  const reads = [];
  const calls = { truth: async () => { reads.push(1); return truthAnswer('kaggle'); } };
  const part = createUploadPart({ calls, id: 'cnt_1', redraw: () => {}, reload: async () => {}, now: () => NOW });
  const held = { mode: 'waiting', reason: 'A setting changed after you chose this recording, so it was not sent. Check where it goes now in Settings, then press Transcribe.', raw: { takes: { jobs: {} } } };
  part.ensure(held);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(reads.length, 1);
  assert.match(String(part.page(held).where), /Uploading saves your recording/);
  const other = createUploadPart({ calls, id: 'cnt_1', redraw: () => {}, reload: async () => {}, now: () => NOW });
  const plain = { mode: 'waiting', reason: 'Turn on Kaggle in Setup to transcribe your recording.', raw: { takes: { jobs: {} } } };
  other.ensure(plain);
  assert.equal(reads.length, 1, 'nothing is read for it');
  assert.equal(String(other.page(plain).where), '');
});
