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

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
const NONE = { has: () => false, get: async () => null };
const WHISPER = () => true;
const DG = { has: (n) => n === 'kaggle_api_token' || n === 'deepgram_api_key', get: async () => 'k' };
const NO_WHISPER = () => false;

const TABLE = [
  ['Kaggle for the sound, cloud rendering on', { cloud: { enabled: true } }, KAGGLE, WHISPER, {}, { soundGoes: 'kaggle', rendersInCloud: true, voiceHeard: 'pc', why: null }],
  ['timing is faster-whisper and ready: the sound stays on this PC, the cloud still renders', { cloud: { enabled: true }, production: { timing: { method: 'faster-whisper' } } }, KAGGLE, WHISPER, {}, { soundGoes: 'pc', rendersInCloud: true, voiceHeard: 'pc', why: null }],
  ['faster-whisper and no cloud: all on this PC', { cloud: { enabled: false }, production: { timing: { method: 'faster-whisper' } } }, NONE, WHISPER, {}, { soundGoes: 'pc', rendersInCloud: false, voiceHeard: 'pc', why: null }],
  ['faster-whisper chosen but not set up: nothing starts', { cloud: { enabled: false }, production: { timing: { method: 'faster-whisper' } } }, NONE, NO_WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: false, voiceHeard: 'pc', why: 'noSpeech' }],
  ['the cloud off: nothing leaves', { cloud: { enabled: false } }, KAGGLE, WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: false, voiceHeard: 'pc', why: 'noSpeech' }],
  ['no Kaggle token: the cloud cannot be used', { cloud: { enabled: true } }, NONE, WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: false, voiceHeard: 'pc', why: 'noSpeech' }],
  ['Join recordings by themselves off: the take is only saved, a render may still go to the cloud', { cloud: { enabled: true }, aiEdit: { fromRecorder: false } }, KAGGLE, WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: true, voiceHeard: 'pc', why: 'off' }],
  ['the points engine: not started', { cloud: { enabled: true }, aiEdit: { engine: 'points' } }, KAGGLE, WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: true, voiceHeard: 'pc', why: 'points' }],
  ['from the phone: never sent', { cloud: { enabled: true } }, KAGGLE, WHISPER, { viaPhone: true }, { soundGoes: 'nowhere', rendersInCloud: true, voiceHeard: 'pc', why: 'phone' }],
  ['Deepgram chosen and its key saved: the voice goes to Deepgram', { cloud: { enabled: true }, production: { timing: { method: 'deepgram' } } }, DG, WHISPER, {}, { soundGoes: 'kaggle', rendersInCloud: true, voiceHeard: 'deepgram', why: null }],
  ['Deepgram chosen but no key: this PC hears it', { cloud: { enabled: true }, production: { timing: { method: 'deepgram' } } }, KAGGLE, WHISPER, {}, { soundGoes: 'kaggle', rendersInCloud: true, voiceHeard: 'pc', why: null }],
  ['timing estimate: nobody hears the voice', { cloud: { enabled: false }, production: { timing: { method: 'estimate' } } }, NONE, WHISPER, {}, { soundGoes: 'nowhere', rendersInCloud: false, voiceHeard: 'nowhere', why: 'noSpeech' }],
];

for (const [name, patch, secrets, whisper, extra, want] of TABLE) {
  test(`record truth: ${name}`, () => {
    const f = setupScript();
    const settings = settingsFor(f.db, patch);
    const got = recordTruth(f.db, settings, secrets, { contentId: f.item.id, ...extra }, { whisperReady: whisper, whisperOff: (s) => s.production.timing?.method === 'estimate' });
    assert.deepEqual(got, want);
    // The answer and the real rule never disagree about whether the sound is sent at all.
    const starts = takeUploadStartsChain(f.db, settings, secrets, { kind: TAKE_KIND, contentId: f.item.id, viaPhone: extra.viaPhone ?? false }, whisper);
    assert.equal(got.soundGoes !== 'nowhere', starts);
  });
}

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
