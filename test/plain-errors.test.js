// R4-W1 Q7: the ten most common stored errors (posts.last_error / jobs.last_error) become
// "what happened · what to try · one button". The phrases below are the app's own error texts, taken from the code that
// writes them (src/publishing/*.js, src/core/*) and counted in the live database; no title, URL or token is used here.
// No server, no DB, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plainError, PLAIN_ERROR_CODES } from '../public/js/plain-errors.js';

const CASES = [
  ['facebook_too_long', 'This video is 94 s, longer than a Facebook Reel (90 s), and its Facebook version is not made yet'],
  ['facebook_not_confirmed', 'Facebook version is ready but creator has not confirmed yet'], // R4-W1 review fix (F5)
  ['approval_changed', 'The approval for this post was revoked or replaced'],
  ['other_post', 'Instagram: another post of this video waits for your check, so nothing was sent.'],
  ['held_after_approval', 'Held: the cover was changed after approval.'],
  ['held_after_approval', 'Held: the latest quality checks are missing, failed or need a new acknowledgement.'],
  ['missed_slot', 'Missed its slot by 42 min (computer asleep, off or offline). Policy "skip": not published automatically.'],
  ['network', 'Network error calling graph.facebook.com: ENOTFOUND'],
  ['network', 'Network error calling oauth2.googleapis.com: ENOTFOUND (offline; trying again at 12:30 UTC)'],
  ['instagram_processing', 'Instagram could not process the video: ERROR'],
  ['instagram_processing', 'Instagram could not process the video after two temporary-link attempts (Instagram could not process the video: ERROR)'],
  ['instagram_download', "Instagram carousel picture 4 failed: Instagram could not download the file from the app's temporary link (Meta code 9004/2207052)"],
  ['instagram_download', 'Instagram carousel picture 4 failed: मीडिया डाउनलोड नहीं हो पाया. मीडिया URI हमारी शर्तें पूरी नहीं करता.'], // stored before 9 Dec
  ['instagram_download', 'Instagram carousel picture 2 failed: टाइमआउट: मीडिया डाउनलोड करने में बहुत अधिक समय लगता है.'],
  ['sources_unchecked', 'Held: 1 source(s) could not be checked. Nothing was sent.'],
  ['sources_unchecked', 'Held: 0 source(s) removed, 0 changed, 1 could not be checked. Read the sources again before approving.'], // stored before 9 Dec
  ['source_changed', 'Held: 1 source page(s) changed, 1 source(s) could not be checked. Nothing was sent.'],
  ['source_gone', 'Held: 1 source page(s) no longer online, 1 source page(s) changed. Nothing was sent.'],
  ['instagram_refused', 'Instagram container creation failed: The parameter video_url is required'],
  ['ai_quota', 'The AI provider (api.openai.com) has no credit left on this account (insufficient_quota) — Go to Setup → Secrets'],
  ['ai_quota', 'The free AI quota has been spent for 3 days in a row. Check Setup → AI or add credit to the provider account.'],
  ['ai_quota', 'Provider returned HTTP 429: You exceeded your current quota, please check your plan and billing details.'],
  ['ai_busy', 'Provider returned HTTP 503: This model is currently experiencing high demand. Spikes in demand are usually temporary.'],
  ['disk_full', 'The disk is nearly full (2 GB free) — Free some space: Operations → clean up old renders'],
  ['secret_store', 'The Windows secret store (DPAPI) could not process the value'],
];

test('the list has exactly seventeen codes (ten, the Facebook confirm step, a post held for another one; 9 Dec: video processing, picture download, sources not checked; 29 Dec: a source changed, a source gone)', () => {
  assert.equal(PLAIN_ERROR_CODES.length, 17);
  assert.equal(new Set(PLAIN_ERROR_CODES).size, 17);
});

for (const [code, message] of CASES) {
  test(`${code}: "${message.slice(0, 48)}…" gets what happened, what to try`, () => {
    const e = plainError(message, { contentId: 'c_1' });
    assert.ok(e, 'matched');
    assert.equal(e.code, code);
    assert.ok(e.what.length > 10 && e.tryThis.length > 10, 'both sentences are filled in');
    assert.ok(e.button === null || (e.button.label && e.button.href.startsWith('#/')), 'one button at most, with a label and an app route');
  });
}

test('every code is reached by at least one case', () => {
  const seen = new Set(CASES.map(([code]) => code));
  for (const code of PLAIN_ERROR_CODES) assert.ok(seen.has(code), `${code} has a test case`);
});

test('a quota error is not read as "busy" (the order of the rules matters)', () => {
  assert.equal(plainError('Provider returned HTTP 429: You exceeded your current quota').code, 'ai_quota');
  assert.equal(plainError('Provider returned HTTP 500: Internal error').code, 'ai_busy');
});

test('an error we do not know returns null, so the cell keeps showing the original text', () => {
  assert.equal(plainError('Something nobody wrote a rule for'), null);
  assert.equal(plainError(''), null);
  assert.equal(plainError(null), null);
  assert.equal(plainError(undefined), null);
});

test('the button goes where the fix is: the video, AI settings, Operations, Secrets', () => {
  assert.equal(plainError(CASES[0][1], { contentId: 'c_9' }).button.href, '#/studio/c_9');
  assert.equal(plainError(CASES[0][1], { contentId: 'c_9' }).button.label, 'Open the video');
  assert.equal(plainError(CASES[0][1], {}).button, null, 'no video id: no button to the video');
  assert.equal(plainError(CASES.find(([c]) => c === 'ai_quota')[1]).button.href, '#/setup?tab=ai');
  assert.equal(plainError(CASES.find(([c]) => c === 'disk_full')[1]).button.href, '#/setup?tab=operations');
  assert.equal(plainError(CASES.find(([c]) => c === 'secret_store')[1]).button.href, '#/setup?tab=secrets');
});

test('a retry-able error has no button of its own: the Retry button is already on the row', () => {
  for (const code of ['missed_slot', 'network', 'ai_busy']) {
    const message = CASES.find(([c]) => c === code)?.[1] ?? 'Provider returned HTTP 503: high demand';
    const e = plainError(message, { contentId: 'c_1' });
    assert.equal(e.button, null, code);
    assert.match(e.tryThis, /Retry|again/i, code);
  }
});

test('all text is plain English: no Hinglish, no raw codes, no arrows, short', () => {
  const HINGLISH = /\b(karo|karna|daalo|dekho|banao|chalao|nahi|abhi|hai|mein|din|dabao|banao)\b/i;
  for (const [, message] of CASES) {
    const e = plainError(message, { contentId: 'c_1' });
    for (const text of [e.what, e.tryThis, e.button?.label ?? '']) {
      assert.ok(!HINGLISH.test(text), text);
      assert.ok(!/[ऀ-ॿ]|→|ENOTFOUND|DPAPI|HTTP \d|insufficient_quota/.test(text), `no raw code in: ${text}`);
      assert.ok(text.length <= 140, `short: ${text}`);
    }
  }
});

test('the Hinglish quota text stored by older versions is still recognised (the rule matches the word "quota")', () => {
  const stored = ['Ideas ke liye AI ', 'quota 3 din se busy hai. Setup → AI check karo ya provider mein credit daalo.'].join('');
  assert.equal(plainError(stored)?.code, 'ai_quota');
});

test('publishing.js prints the plain error in the Posts table and keeps the original text under "Technical detail"', () => {
  const src = readFileSync(new URL('../public/js/views/publishing.js', import.meta.url), 'utf8');
  assert.match(src, /import \{[^}]*plainError[^}]*\} from '\.\.\/plain-errors\.js'/, 'imported');
  const row = src.slice(src.indexOf('<h2>Posts</h2>'));
  assert.match(row, /plainError\(p\.last_error/, 'the Result cell asks for the plain version');
  assert.match(row, /Technical detail/, 'the original text stays one click away');
  assert.match(row, /R4-W1/, 'the edit is tagged for Codex');
});

// R4-W1 review fix (F5): "Make the 90 s version ... then press Retry" failed again with "creator has not confirmed yet"
// (publishFacebookGuard in src/publishing/publisher.js), which printed raw. The first advice now names the confirm step,
// and the confirm-step message has its own plain rule.
test('facebook_too_long: the advice includes watching the version and pressing "Facebook version looks good" before Retry', () => {
  const e = plainError(CASES[0][1], { contentId: 'c_1' });
  assert.match(e.tryThis, /watch it/i);
  assert.match(e.tryThis, /Facebook version looks good/);
  assert.ok(e.tryThis.indexOf('Facebook version looks good') < e.tryThis.indexOf('Retry'), 'confirm first, Retry last');
  assert.equal(e.tryThis.match(/Facebook version looks good/g).length, 1);
});

test('facebook_not_confirmed: the confirm-step message is explained and opens the video', () => {
  const e = plainError('Facebook version is ready but creator has not confirmed yet', { contentId: 'c_7' });
  assert.equal(e.code, 'facebook_not_confirmed');
  assert.match(e.what, /not confirmed/i);
  assert.match(e.tryThis, /Facebook version looks good/);
  assert.match(e.tryThis, /Retry/);
  assert.deepEqual(e.button, { label: 'Open the video', href: '#/studio/c_7' });
  assert.equal(plainError('Facebook version is ready but creator has not confirmed yet', {}).button, null, 'no video id: no button');
});

test('the rule matches the text the server really throws, and the button label is the one in the app', () => {
  const publisher = readFileSync(new URL('../src/publishing/publisher.js', import.meta.url), 'utf8');
  assert.match(publisher, /'Facebook version is ready but creator has not confirmed yet'/, 'publishFacebookGuard still throws this text');
  const strings = readFileSync(new URL('../public/js/strings.js', import.meta.url), 'utf8');
  assert.match(strings, /fbCutOkBtn: 'Facebook version looks good'/, 'the confirm button still has this label');
});

test('a missed slot after an automatic later try says so, not "the PC was off" (same code, so Reschedule still shows)', () => {
  const p = plainError('Missed its slot by 33 min while trying again after: Instagram could not process the video after two temporary-link attempts (Instagram could not process the video: ERROR). Policy "hold_for_review": not published automatically.');
  assert.equal(p.code, 'missed_slot');
  assert.match(p.what, /later try/i);
  assert.doesNotMatch(p.what, /off, asleep/);
  assert.match(plainError('Missed its slot by 42 min (computer asleep, off or offline). Policy "skip": not published automatically.').what, /off, asleep or offline/);
});
