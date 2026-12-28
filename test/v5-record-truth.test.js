// UI3 step 6, round 4: the Record screen says exactly what the server says leaves this laptop, before "Use this take".
import test from 'node:test';
import assert from 'node:assert/strict';
import { truthOf, sendsLines } from '../public/v5/features/record/truth.model.js';
import { freshLines } from '../public/v5/core/send-truth.model.js';
import { TRUTH as T } from '../public/v5/strings/en.record.truth.js';
import { linked } from '../public/v5/ui/text-links.js';

const say = (source, raw) => sendsLines(source, truthOf(raw)).join(' | ');
const raw = (o) => ({ soundGoes: 'nowhere', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'k1', voice: 'k2' }, why: null, ...o });

test('anything but a whole answer from the server is "unknown", and unknown never promises', () => {
  for (const bad of [null, undefined, {}, 'x', { soundGoes: 'mars', rendersInCloud: false }, { soundGoes: 'kaggle' }, { ...raw({}), keys: null }, { ...raw({}), voiceMakes: 'yes' }]) assert.equal(truthOf(bad).known, false);
  for (const source of ['camera', 'voice']) {
    const out = say(source, null);
    assert.equal(out, T.unknown);
    assert.doesNotMatch(out, /nothing is sent|stays on this laptop/i);
  }
});

const CAMERA = [
  ['kaggle', { soundGoes: 'kaggle' }, [/sends only the sound to Kaggle/, /deletes it there afterwards/, /The picture is not sent for this/, /switch off Join recordings by themselves/], [/the Kaggle switch in Settings/, /your face/]],
  ['kaggle + cloud render', { soundGoes: 'kaggle', rendersInCloud: true }, [/sends only the sound to Kaggle/, /video with your face goes to Kaggle/, /the Kaggle switch in Settings/], []],
  ['pc', { soundGoes: 'pc' }, [/heard on this laptop/, /Nothing is sent to Kaggle for the words/], [/sends only the sound to Kaggle/, /your face/]],
  ['pc + cloud render', { soundGoes: 'pc', rendersInCloud: true }, [/heard on this laptop/, /video with your face goes to Kaggle/], [/sends only the sound/]],
  ['nowhere (off)', { soundGoes: 'nowhere', why: 'off' }, [/Nothing is sent anywhere/, /Join recordings by themselves is switched off/], [/your face/]],
  ['nowhere (phone)', { soundGoes: 'nowhere', why: 'phone' }, [/Nothing is sent anywhere/, /phone/], []],
  ['nowhere (locked)', { soundGoes: 'nowhere', why: 'locked' }, [/Nothing is sent anywhere/, /approved/], []],
  ['nowhere (points)', { soundGoes: 'nowhere', why: 'points' }, [/Nothing is sent anywhere/, /points/], []],
  ['nowhere (no speech set up)', { soundGoes: 'nowhere', why: 'noSpeech' }, [/Nothing is sent anywhere/, /not set up/], []],
  ['nowhere + cloud render on: no promise about a render he did not ask for', { soundGoes: 'nowhere', why: 'off', rendersInCloud: true }, [/Nothing is sent anywhere/], [/your face goes to Kaggle/]],
];
for (const [name, patch, has, hasNot] of CAMERA) {
  test(`camera take, ${name}`, () => {
    const out = say('camera', raw(patch));
    for (const re of has) assert.match(out, re);
    for (const re of hasNot) assert.doesNotMatch(out, re);
  });
}

test('Telegram review and a backup folder: one plain line each, and never "nothing is sent anywhere" beside them', () => {
  for (const soundGoes of ['kaggle', 'pc', 'nowhere']) {
    const both = sendsLines('camera', truthOf(raw({ soundGoes, reviewSent: true, copied: true, why: soundGoes === 'nowhere' ? 'off' : null })));
    assert.deepEqual(both.slice(-2), [T.review, T.copied]);
    assert.ok(!both.includes(T.cameraNowhere), soundGoes);
  }
  assert.ok(sendsLines('camera', truthOf(raw({ soundGoes: 'nowhere', why: 'off', copied: true }))).includes(T.cameraNoCloud));
  assert.deepEqual(sendsLines('voice', truthOf(raw({ reviewSent: true, copied: true }))).slice(-2), [T.review, T.copied]);
  const kept = sendsLines('voice', truthOf(raw({ voiceMakes: false, reviewSent: true, copied: true })));
  assert.deepEqual([kept.includes(T.review), kept.at(-1)], [false, T.copied], 'the video is not made again, so nothing new goes to Telegram');
  for (const patch of [{}, { reviewSent: false, copied: false }]) for (const source of ['camera', 'voice']) assert.doesNotMatch(say(source, raw(patch)), /Telegram|backup/);
});

test('"Edit your recording": the video is made here, which does not say that it stays here', () => {
  const of = (patch) => freshLines({ ...raw(patch), reader: 'none' });
  assert.deepEqual(of({ soundGoes: 'pc' }), [T.fresh.sound.pc, T.fresh.words.none, 'The video is made on this laptop.']);
  assert.deepEqual(of({ soundGoes: 'pc', reviewSent: true, copied: true }).slice(2), [T.fresh.video.here, T.review, T.copied]);
  assert.deepEqual(of({ soundGoes: 'kaggle', rendersInCloud: true, reviewSent: true }).slice(2), [T.fresh.video.kaggle, T.review, T.fresh.change]);
  assert.deepEqual(of({ soundGoes: 'nowhere', why: 'off', copied: true }).slice(-2), [T.fresh.video.here, T.copied]);
});

test('no sentence says that a file stays on this laptop: a backup folder and Telegram may be on', () => {
  const every = (value) => (typeof value === 'string' ? [value] : Object.values(value).flatMap(every));
  for (const line of every(T)) assert.doesNotMatch(line, /\bstays?\b|never sent/i);
});

const VOICE = [
  ['heard here', { voiceHeard: 'pc' }, [/words for the captions on this laptop/], [/Deepgram|face|cloud work/]],
  ['deepgram', { voiceHeard: 'deepgram' }, [/sends the sound to Deepgram/], [/on this laptop\./]],
  ['not heard', { voiceHeard: 'nowhere' }, [/does not find the words/], [/Deepgram/]],
  ['cloud render', { rendersInCloud: true }, [/Kaggle cloud work is on/, /goes to Kaggle with your voice and any camera clip of you/, /the Kaggle switch in Settings/], []],
];
for (const [name, patch, has, hasNot] of VOICE) {
  test(`voice take, ${name}`, () => {
    const out = say('voice', raw(patch));
    for (const re of has) assert.match(out, re);
    for (const re of hasNot) assert.doesNotMatch(out, re);
  });
}

test('the setting names in the sentences are links to the settings, with a way back', () => {
  const out = String(linked(say('camera', raw({ soundGoes: 'kaggle', rendersInCloud: true })), { back: '#/record/v1' }));
  assert.match(out, /href="#\/settings\/voice\?field=aiEdit\.fromRecorder&amp;back=%23%2Frecord%2Fv1">Join recordings by themselves<\/a>/);
  assert.match(out, /href="#\/settings\/system\?field=cloud\.enabled&amp;back=%23%2Frecord%2Fv1">the Kaggle switch in Settings<\/a>/);
});

test('a voice that is only kept says so, and does not talk about making the video again', () => {
  const out = say('voice', raw({ voiceMakes: false, rendersInCloud: true }));
  assert.match(out, /saves your voice with this video on this laptop/);
  assert.match(out, /The video is not made again/);
  assert.doesNotMatch(out, /is made again\.|goes to Kaggle/);
  assert.match(say('voice', raw({ voiceMakes: true })), /and the video is made again/);
});

test('the keys the page sends are the server\'s own, per kind', () => {
  const t = truthOf(raw({}));
  assert.deepEqual([t.keys.camera, t.keys.voice], ['k1', 'k2']);
});

test('files added to a video that is there: the same sentences, opened as what he does there', () => {
  const lines = sendsLines('camera', truthOf(raw({ soundGoes: 'kaggle', rendersInCloud: true })), 'add');
  assert.deepEqual(lines, [T.addBase, T.cameraKaggle, T.cameraRender]);
  assert.deepEqual(sendsLines('camera', truthOf(null), 'add'), [T.addUnknown]);
  assert.doesNotMatch(T.addUnknown, /Use this take|Upload/);
});

const FRESH = [
  ['sound and video in the cloud, words to Google', { soundGoes: 'kaggle', rendersInCloud: true, reader: 'google' }, [T.fresh.sound.kaggle, T.fresh.words.google, T.fresh.video.kaggle, T.fresh.change]],
  ['sound to Kaggle, the video made here', { soundGoes: 'kaggle', reader: 'google' }, [T.fresh.sound.kaggle, T.fresh.words.google, T.fresh.video.here, T.fresh.change]],
  ['all on this laptop', { soundGoes: 'pc', reader: 'here' }, [T.fresh.sound.pc, T.fresh.words.here, T.fresh.video.here]],
  ['no reader', { soundGoes: 'pc', reader: 'none' }, [T.fresh.sound.pc, T.fresh.words.none, T.fresh.video.here]],
  ['the edit does not start by itself: why, and nothing about words nobody finds', { soundGoes: 'nowhere', why: 'off', rendersInCloud: true, reader: 'google' }, [T.fresh.sound.nowhere, T.why.off, T.fresh.video.here]],
  ['nothing can hear his words: where he can change that', { soundGoes: 'nowhere', why: 'noSpeech', reader: 'google' }, [T.fresh.sound.nowhere, T.why.noSpeech, T.fresh.video.here, T.fresh.change]],
];
for (const [name, patch, lines] of FRESH) test(`Edit your recording, ${name}`, () => assert.deepEqual(freshLines(raw(patch)), lines));

test('Edit your recording: an answer that is not whole, or one without a reader, is unknown', () => {
  for (const bad of [null, undefined, {}, raw({ soundGoes: 'kaggle' }), raw({ soundGoes: 'kaggle', reader: 'someone' })]) assert.deepEqual(freshLines(bad), [T.addUnknown]);
});
