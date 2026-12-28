// 9 Dec: Meta answers in the account's language, so Hindi refusals were stored as they came ("मीडिया डाउनलोड नहीं हो
// पाया..."). Known ones become plain English with what to do; an unknown one says so in English; the original words are
// kept for the log (raw), never shown on the page. English messages are left as they are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { metaInEnglish, refusesTrialReels, VIDEO_CHECKS_HINT } from '../src/publishing/meta-errors.js';

const DEVANAGARI = /[ऀ-ॿ]/;

test('the Hindi "media could not be downloaded" refusal (Meta 9004/2207052) becomes English, by subcode or by its words', () => {
  const hindi = 'मीडिया डाउनलोड नहीं हो पाया. मीडिया URI हमारी शर्तें पूरी नहीं करता.: इस URI से मीडिया फ़ाइल को लाया नहीं जा सका';
  for (const subcode of [2207052, undefined]) {
    const e = metaInEnglish({ message: hindi, subcode });
    assert.match(e.text, /Instagram could not download/);
    assert.doesNotMatch(e.text, DEVANAGARI);
    assert.match(e.hint, /Retry|again/);
    assert.equal(e.raw, hindi, 'the original words are kept for the log');
  }
});

test('the Hindi timeout (Meta -2/2207003) and the Trial Reel follower refusal become English', () => {
  const timeout = metaInEnglish({ message: 'टाइमआउट: मीडिया डाउनलोड करने में बहुत अधिक समय लगता है.' });
  assert.match(timeout.text, /took too long to download/);
  const trial = metaInEnglish({ message: 'ट्रायल रील पर पर्याप्त फ़ॉलोअर नहीं हैं: यह Instagram अकाउंट, ट्रायल रील बनाने के लिए ...' });
  assert.match(trial.text, /Trial Reel/);
  assert.match(trial.text, /followers/);
  for (const e of [timeout, trial]) assert.doesNotMatch(e.text + (e.hint ?? ''), DEVANAGARI);
});

test('only a refusal of the account itself says that it has no Trial Reels, in English and in Hindi', () => {
  const account = ['This Instagram account cannot create trial reels yet.', 'Trial reels are not available to you', 'Trial reels aren\'t available for this account', 'Trial reels are not available on your Instagram account',
    'Not enough followers for trial reels', 'You need at least 1,000 followers to use trial reels', 'This account is not eligible for trial reels',
    'ट्रायल रील पर पर्याप्त फ़ॉलोअर नहीं हैं: यह Instagram अकाउंट, ट्रायल रील बनाने के लिए ...', 'ट्रायल रील पर पर्याप्त \u092b\u093cॉलोअर नहीं हैं', 'ट्रायल रील पर पर्याप्त \u095eॉलोअर नहीं हैं'];
  const other = ['This account cannot create trial reels with collaborators.', 'This music is not available to you in trial reels', 'This audio is not eligible for trial reels', 'The caption is too long for trial reels', 'Trial reels are not available',
    'ट्रायल रील में कोलैबोरेटर नहीं जोड़े जा सकते', 'ट्रायल रील का कैप्शन बहुत लंबा है', 'ट्रायल रील पहले नॉन-फ़ॉलोअर को दिखती है: प्रोडक्ट टैग हटाएँ'];
  for (const message of account) assert.equal(refusesTrialReels(metaInEnglish({ message }).text), true, message);
  for (const message of other) assert.equal(refusesTrialReels(metaInEnglish({ message }).text), false, message);
  assert.match(metaInEnglish({ message: other[5] }).text, /does not know/, 'and it does not speak of followers');
});

test('an unknown Hindi message says in English that it is unknown, and what to do', () => {
  const e = metaInEnglish({ message: 'कुछ अलग गड़बड़ हुई', subcode: 33 });
  assert.doesNotMatch(e.text, DEVANAGARI);
  assert.match(e.text, /does not know/);
  assert.match(e.hint, /app log/);
  assert.equal(e.raw, 'कुछ अलग गड़बड़ हुई');
});

test('an English message is left exactly as it is, with no raw copy', () => {
  const e = metaInEnglish({ message: 'Invalid parameter', subcode: 2207052 });
  assert.deepEqual(e, { text: 'Invalid parameter', hint: null, raw: null });
});

test('the video checks hint says what to check and that the app tries again by itself, in plain English', () => {
  assert.match(VIDEO_CHECKS_HINT, /tries again/);
  assert.match(VIDEO_CHECKS_HINT, /H\.264/);
  assert.match(VIDEO_CHECKS_HINT, /AAC/);
  assert.match(VIDEO_CHECKS_HINT, /300 MB/);
});

test('the original words kept for the log are cut to 500 characters', () => {
  const e = metaInEnglish({ message: `कुछ अलग गड़बड़ हुई ${'x'.repeat(2000)}` });
  assert.equal(e.raw.length, 500);
});

test('for Facebook, an Instagram-only refusal (Trial Reels) does not turn into "This Facebook account ... Trial Reels"', () => {
  const trial = metaInEnglish({ message: 'ट्रायल रील पर पर्याप्त फ़ॉलोअर नहीं हैं: यह Instagram अकाउंट ...', platform: 'Facebook' });
  assert.doesNotMatch(trial.text, /Facebook account/);
  assert.doesNotMatch(trial.text + (trial.hint ?? ''), DEVANAGARI);
  assert.doesNotMatch(trial.text, /Instagram/);
  assert.equal(trial.raw.slice(0, 10), 'ट्रायल रील');
  // The generic ones still name the platform.
  const download = metaInEnglish({ message: 'मीडिया डाउनलोड नहीं हो पाया', platform: 'Facebook' });
  assert.match(download.text, /^Facebook could not download/);
});
