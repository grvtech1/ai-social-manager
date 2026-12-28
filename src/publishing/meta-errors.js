// Meta writes its refusals in the account's language (his: Hindi), and they were stored as they came (9 Dec:
// "मीडिया डाउनलोड नहीं हो पाया..."). A non-English refusal becomes plain English with what to do: by Meta's subcode, else
// by its words, else a plain "unknown" note with the code. The original words (cut to 500 characters) are returned as `raw` for the app log only.
// English refusals are left exactly as they are.

const NOT_ENGLISH = /[ऀ-ॿ]/; // Devanagari (Hindi)

const LINK_HINT = 'Keep the PC online and the app open, then press Retry: it goes on from where it stopped.';

/** What to check when Instagram takes an upload but cannot process the video (Meta's Reels video rules). */
export const VIDEO_CHECKS_HINT = 'The app tries again later by itself. If it fails again, check the video file: H.264 video with AAC sound, 23 to 60 fps, 3 s to 15 min, under 300 MB.';

const KNOWN = Object.freeze({
  download: { text: 'Instagram could not download the file from the app\'s temporary link', hint: LINK_HINT },
  timeout: { text: 'Instagram took too long to download the file from the app\'s temporary link', hint: LINK_HINT },
  // Instagram only: another platform gets the plain text in `other` (a platform name swap would make nonsense).
  trial: { text: 'This Instagram account does not have enough followers for Trial Reels yet', other: 'Meta refused it because of a Trial Reels rule on this account', hint: null },
});

const BY_SUBCODE = Object.freeze({ 2207052: KNOWN.download, 2207003: KNOWN.timeout });

const BY_WORDS = Object.freeze([
  [/मीडिया डाउनलोड नहीं हो पाया|URI हमारी शर्तें/, KNOWN.download],
  [/टाइमआउट|डाउनलोड करने में बहुत अधिक समय/, KNOWN.timeout],
  [/^(?=[^]*ट्रायल रील)[^]*पर्याप्त (?:\u095e|\u092b\u093c?)ॉलोअर/, KNOWN.trial],     // "not enough followers"; both ways to write the f
]);

// Trial Reels and the account in one refusal: KNOWN.trial above, and Meta's own English. (No subcode of it was seen so far.)
const TRIAL_REEL = /trial reels?/i;
const ACCOUNT_RULE = new RegExp([
  'enough followers|\\d\\+? followers|followers? (count|requirement)',
  '(account|you)\\b[^.]{0,20}(not|n.t)( yet)? eligible',
  'trial reels? (are|is)( not|n.t)( yet)? available (for|on|to) (you|(this|your) (instagram )?account)',
  'account (cannot|can.t) \\w+ trial reels?( yet)?(\\.|$| \\()',
].join('|'), 'i');

/** Whether this English refusal says that the account has no Trial Reels, not only that something was wrong with one. */
export const refusesTrialReels = (text) => TRIAL_REEL.test(text) && ACCOUNT_RULE.test(text);

/** { text, hint, raw } for a Meta refusal: English text always; raw = the original words when they were not English. */
export function metaInEnglish({ message, subcode, platform = 'Instagram' }) {
  const said = String(message ?? '');
  if (!NOT_ENGLISH.test(said)) return { text: said, hint: null, raw: null };
  const known = BY_SUBCODE[subcode] ?? BY_WORDS.find(([words]) => words.test(said))?.[1];
  const raw = said.slice(0, 500);
  if (known) return { text: known.other ? (platform === 'Instagram' ? known.text : known.other) : known.text.replaceAll('Instagram', platform), hint: known.hint, raw };
  // The caller ends the message with Meta's code and subcode, so the next one can be added to the lists above.
  return { text: 'Meta refused it with a message in Hindi the app does not know yet', hint: 'Press Retry once. If it fails the same way, the original words are in the app log.', raw };
}

/** Keeps Meta's original words on the error for the log only: outside `details`, which API responses carry. */
export function withMetaRaw(error, raw) {
  if (raw) Object.defineProperty(error, 'metaRaw', { value: raw, enumerable: false });
  return error;
}
