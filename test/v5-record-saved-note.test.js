// UI3 step 6: after a take is saved, the screen says exactly what the server did with it (read from the upload's answer), nothing more.
import test from 'node:test';
import assert from 'node:assert/strict';
import { savedNote, wayOn } from '../public/v5/features/record/saved.model.js';
import * as C from '../public/v5/features/record/capture.model.js';

const NOW = Date.parse('2026-12-25T10:00:00.000Z');

const TRUTH = (soundGoes) => ({ known: true, soundGoes, rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'a', voice: 'b' }, why: null });

test('a camera take whose transcription is queued says where its sound goes, as the truth he read said', () => {
  const at = (when, truth) => savedNote({ source: 'camera', response: { aiEditStarts: when }, now: NOW, truth });
  assert.match(at('2026-12-25T10:02:00.000Z', TRUTH('kaggle')), /goes to Kaggle in about 2 minutes/);
  assert.match(at('2026-12-25T10:00:10.000Z', TRUTH('kaggle')), /about 1 minutes|about 1 minute/);
  const pc = at('2026-12-25T10:02:00.000Z', TRUTH('pc'));
  assert.match(pc, /heard on this laptop in about 2 minutes/);
  assert.doesNotMatch(pc, /Kaggle/);
  const unknown = at('2026-12-25T10:02:00.000Z', null);
  assert.match(unknown, /found in about 2 minutes/);
  assert.doesNotMatch(unknown, /Kaggle|laptop/);
});

test('a camera take on a finished reel is only kept, in the server\'s words', () => {
  const out = savedNote({ source: 'camera', response: { notApplied: 'Saved, not applied. This is a finished video' }, now: NOW });
  assert.equal(out, 'Saved, not applied. This is a finished video.');
  assert.doesNotMatch(out, /Nothing is sent anywhere until|minutes/);
});

test('a camera take that does not start by itself says why, in the server\'s words, and that nothing is sent', () => {
  const out = savedNote({ source: 'camera', response: { aiEditWaits: 'AI Edit is switched off for recordings' }, now: NOW });
  assert.match(out, /AI Edit is switched off for recordings\./);
  assert.match(out, /Nothing is sent anywhere until you start the next step in Edit/);
  assert.match(savedNote({ source: 'camera', response: {}, now: NOW }), /Nothing is sent anywhere until you start/);
});

test('a voice take says whether the video was made again, or kept as it was', () => {
  assert.match(savedNote({ source: 'voice', response: { applied: { versionNo: 3 } }, now: NOW }), /voice is added and the video is being made again/);
  assert.match(savedNote({ source: 'voice', response: { applied: null }, now: NOW }), /The video itself was not changed/);
  assert.match(savedNote({ source: 'voice', response: { notApplied: 'This video is finished: it is only kept.' }, now: NOW }), /This video is finished: it is only kept\./);
});

test('no answer at all still says something true', () => {
  assert.match(savedNote({ source: 'camera', response: null, now: NOW }), /Nothing is sent anywhere/);
  assert.match(savedNote({ source: 'voice', response: undefined, now: NOW }), /not changed/);
});

test('the way on follows what was saved: a saved voice goes to Make, a saved camera take to Edit', () => {
  const base = C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' });
  assert.deepEqual(wayOn(base), { make: false, edit: false });
  let s = C.saved(C.addTake(base, C.WHOLE, { id: 'v', url: 'u', seconds: 5, bytes: 9, source: 'voice' }), C.WHOLE, 'v');
  assert.deepEqual(wayOn(s), { make: true, edit: false });
  s = C.saved(C.addTake(s, 2, { id: 'c', url: 'u', seconds: 5, bytes: 9, source: 'camera' }), 2, 'c');
  assert.deepEqual(wayOn(s), { make: true, edit: true });
  assert.deepEqual(wayOn(C.addTake(base, 0, { id: 'x', url: 'u', seconds: 5, bytes: 9, source: 'camera' })), { make: false, edit: false }, 'a take not saved is not a way on');
});

test('a voice saved while reading the current script says so; one the server could not tie says why', () => {
  const tied = { applied: { versionNo: 3 }, meta_json: JSON.stringify({ narrationFingerprint: 'a'.repeat(64), readFrom: 'record-screen' }) };
  assert.match(savedNote({ source: 'voice', response: tied, now: NOW }), /video is being made again\. Recorded while reading this script\.$/);
  const kept = savedNote({ source: 'voice', response: { applied: null, narrationNote: 'The script changed while you were recording.' }, now: NOW });
  assert.match(kept, /The script changed while you were recording\.$/);
  assert.doesNotMatch(kept, /Recorded while reading/);
  assert.doesNotMatch(savedNote({ source: 'voice', response: { applied: null, meta_json: 'not json' }, now: NOW }), /Recorded while reading/);
});

test('a take the server kept but did not send (a setting changed during the upload) says so, for a camera take and for a voice', () => {
  for (const source of ['camera', 'voice']) {
    const out = savedNote({ source, response: { promiseBroken: true, aiEditStarts: '2026-12-25T10:02:00.000Z' }, now: NOW, truth: TRUTH('kaggle') });
    assert.match(out, /^Saved\. Not sent anywhere: a setting changed/);
    assert.match(out, /choose again\.$/);
    assert.doesNotMatch(out, /minutes|Kaggle|being made again/);
  }
});
