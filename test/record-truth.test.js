// What leaves this laptop when he saves a take on the Record screen: one small read-only answer from the same functions
// that decide it (routesThroughAiEdit, takeUploadStartsChain, cloudConfigured). One table covers every state.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { setupScript } from './looks-make-helpers.js';
import { recordTruth } from '../src/content/record-truth.js';
import { takeUploadStartsChain } from '../src/content/recording-route.js';
import { TAKE_KIND } from '../src/content/takes-job.js';
import { keyNameOf } from '../src/content/record-truth.js';

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
const NONE = { has: () => false, get: async () => null };
const WHISPER = () => true;
const DG = { has: (n) => n === 'kaggle_api_token' || n === 'deepgram_api_key', get: async () => 'k' };
const NO_WHISPER = () => false;

const TABLE = [
  ['Kaggle for the sound, cloud rendering on', { cloud: { enabled: true } }, KAGGLE, WHISPER, {}, { soundGoes: 'kaggle', rendersInCloud: true, voiceHeard: 'pc', voiceMakes: true, why: null }],
  ['timing is faster-whisper and ready: the sound stays on this PC, the cloud still renders', { cloud: { enabled: true }, production: { timing: { method: 'faster-whisper' } } }, KAGGLE, WHISPER, {}, { soundGoes: 'pc', rendersInCloud: true, voiceHeard: 'pc', voiceMakes: true, why: null }],
  ['faster-whisper and no cloud: all on this PC', { cloud: { enabled: false }, production: { timing: { method: 'faster-whisper' } } }, NONE, WHISPER, {}, { soundGoes: 'pc', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, why: null }],
  ['faster-whisper chosen but not set up: nothing starts', { cloud: { enabled: false }, production: { timing: { method: 'faster-whisper' } } }, NONE, NO_WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, why: 'noSpeech' }],
  ['the cloud off: nothing leaves', { cloud: { enabled: false } }, KAGGLE, WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, why: 'noSpeech' }],
  ['no Kaggle token: the cloud cannot be used', { cloud: { enabled: true } }, NONE, WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, why: 'noSpeech' }],
  ['Join recordings by themselves off: the take is only saved, a render may still go to the cloud', { cloud: { enabled: true }, aiEdit: { fromRecorder: false } }, KAGGLE, WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: true, voiceHeard: 'pc', voiceMakes: true, why: 'off' }],
  ['the points engine: not started', { cloud: { enabled: true }, aiEdit: { engine: 'points' } }, KAGGLE, WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: true, voiceHeard: 'pc', voiceMakes: true, why: 'points' }],
  ['from the phone: never sent', { cloud: { enabled: true } }, KAGGLE, WHISPER, { viaPhone: true }, { soundGoes: 'nowhere', rendersInCloud: true, voiceHeard: 'pc', voiceMakes: true, why: 'phone' }],
  ['Deepgram chosen and its key saved: the voice goes to Deepgram', { cloud: { enabled: true }, production: { timing: { method: 'deepgram' } } }, DG, WHISPER, {}, { soundGoes: 'kaggle', rendersInCloud: true, voiceHeard: 'deepgram', voiceMakes: true, why: null }],
  ['Deepgram chosen but no key: this PC hears it', { cloud: { enabled: true }, production: { timing: { method: 'deepgram' } } }, KAGGLE, WHISPER, {}, { soundGoes: 'kaggle', rendersInCloud: true, voiceHeard: 'pc', voiceMakes: true, why: null }],
  ['timing estimate: nobody hears the voice', { cloud: { enabled: false }, production: { timing: { method: 'estimate' } } }, NONE, WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: false, voiceHeard: 'nowhere', voiceMakes: true, why: 'noSpeech' }],
];

for (const [name, patch, secrets, whisper, extra, want] of TABLE) {
  test(`record truth: ${name}`, () => {
    const f = setupScript({ presenter: null });
    const settings = settingsFor(f.db, patch);
    const got = recordTruth(f.db, settings, secrets, { contentId: f.item.id, ...extra }, { whisperReady: whisper, whisperOff: (s) => s.production.timing?.method === 'estimate' });
    const { keys, reviewSent, copied, ...rest } = got;
    assert.deepEqual([reviewSent, copied], [false, false]);
    assert.deepEqual(rest, want);
    assert.deepEqual(keys, { camera: `${got.soundGoes}|${got.rendersInCloud}`, voice: `${got.voiceHeard}|${got.rendersInCloud}|${got.voiceMakes}` });
    // The answer and the real rule never disagree about whether the sound is sent at all.
    const starts = takeUploadStartsChain(f.db, settings, secrets, { kind: TAKE_KIND, contentId: f.item.id, viaPhone: extra.viaPhone ?? false }, whisper);
    assert.equal(got.soundGoes !== 'nowhere', starts);
  });
}

test('record truth: the finished video goes to Telegram for review, and what he saves is copied to his backup folder, only when that is on', () => {
  const f = setupScript({ presenter: null });
  const of = (patch, id = f.item.id) => { const { reviewSent, copied } = recordTruth(f.db, settingsFor(f.db, patch), KAGGLE, { contentId: id }); return [reviewSent, copied]; };
  const telegram = (over = {}, notifyOnReview = true) => ({ notifications: { notifyOnReview, telegram: { enabled: true, chatId: '1', ...over } } });
  assert.deepEqual(of(telegram()), [true, false]);
  assert.deepEqual(of(telegram(), null), [true, false], 'a recording that is not made yet');
  assert.deepEqual(of(telegram({ enabled: false })), [false, false]);
  assert.deepEqual(of(telegram({ chatId: '' })), [false, false], 'no phone is paired');
  assert.deepEqual(of(telegram({}, false)), [false, false], 'he does not want the review there');
  assert.deepEqual(of({ ...telegram({ enabled: false }), backup: { copyToDir: 'E:/copies' } }), [false, true]);
  f.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", f.item.id);
  assert.equal(of(telegram())[0], false, 'an approved video is not made again, so nothing new goes to Telegram');
});

test('record truth: a locked (approved) video is not cut again, so nothing is sent', () => {
  const f = setupScript();
  f.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", f.item.id);
  const got = recordTruth(f.db, settingsFor(f.db, { cloud: { enabled: true } }), KAGGLE, { contentId: f.item.id }, { whisperReady: WHISPER });
  assert.deepEqual([got.soundGoes, got.why], ['nowhere', 'locked']);
});

test('record truth: it reads and writes nothing', () => {
  const f = setupScript();
  const before = JSON.stringify(f.db.all('SELECT id FROM jobs'));
  recordTruth(f.db, settingsFor(f.db, { cloud: { enabled: true } }), KAGGLE, { contentId: f.item.id }, { whisperReady: WHISPER });
  assert.equal(JSON.stringify(f.db.all('SELECT id FROM jobs')), before);
});

test('record truth: a voice is only kept (the video is not made again) when approved, or built on a camera clip', () => {
  const settings = (db) => settingsFor(db, { cloud: { enabled: true } });
  const plain = setupScript({ presenter: null });
  assert.equal(recordTruth(plain.db, settings(plain.db), KAGGLE, { contentId: plain.item.id }, { whisperReady: WHISPER }).voiceMakes, true);
  const locked = setupScript({ presenter: null });
  locked.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", locked.item.id);
  assert.equal(recordTruth(locked.db, settings(locked.db), KAGGLE, { contentId: locked.item.id }, { whisperReady: WHISPER }).voiceMakes, false);
  const clip = setupScript();
  assert.equal(recordTruth(clip.db, settings(clip.db), KAGGLE, { contentId: clip.item.id }, { whisperReady: WHISPER }).voiceMakes, false, 'the face presenter is a camera clip');
});

test('record truth: the key of each kind changes only when something that kind depends on changes', () => {
  const f = setupScript({ presenter: null });
  const at = (patch, secrets = KAGGLE) => recordTruth(f.db, settingsFor(f.db, patch), secrets, { contentId: f.item.id }, { whisperReady: WHISPER, whisperOff: () => false }).keys;
  const base = at({ cloud: { enabled: true } });
  assert.notEqual(at({ cloud: { enabled: true }, aiEdit: { fromRecorder: false } }).camera, base.camera, 'switching Join recordings by themselves off changes the camera key');
  assert.equal(at({ cloud: { enabled: true }, aiEdit: { fromRecorder: false } }).voice, base.voice, 'and not the voice key');
  assert.notEqual(at({ cloud: { enabled: false } }).voice, base.voice);
  assert.equal(keyNameOf('audio_narration'), 'voice');
  assert.equal(keyNameOf(TAKE_KIND), 'camera');
  assert.equal(keyNameOf('presenter_video'), null);
});

test('record truth: a video that is a finished reel only keeps a camera take and a voice: nothing is sent, nothing is made again', async () => {
  const { finishedReel } = await import('./finished-reel-fixture.js');
  const w = finishedReel('import');
  const got = recordTruth(w.db, settingsFor(w.db, { cloud: { enabled: true } }), KAGGLE, { contentId: w.id }, { whisperReady: WHISPER });
  assert.deepEqual([got.soundGoes, got.why, got.voiceMakes], ['nowhere', 'reel', false]);
  const starts = takeUploadStartsChain(w.db, settingsFor(w.db, { cloud: { enabled: true } }), KAGGLE, { kind: TAKE_KIND, contentId: w.id }, WHISPER);
  assert.equal(starts, true, 'the plain chain rule alone would say yes: the upload route stops it for a reel, and so does the truth');
});
