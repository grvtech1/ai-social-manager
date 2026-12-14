// A limit (429, quota, rate limit) must name who is limiting. A publish attempt's note starts with the platform's name
// (src/imageposts/publish-notes.js, publish-status.js STARTS_WITH); a Meta limit is not "the AI service". Only an error from the
// AI provider keeps the AI wording. (14 Dec: an Instagram publish limit showed "The AI service has reached its limit".)
import test from 'node:test';
import assert from 'node:assert/strict';
import { plainReason } from '../public/v2/features/posts/plain-reason.js';
import { STRINGS as S } from '../public/v2/strings/en.js';

const R = S.posts.reasons;
const AI_429 = 'Provider returned HTTP 429: You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash.';

test('an Instagram publish limit says Instagram, not the AI service', () => {
  const notes = [
    'Instagram asked to wait (rate limit, code 4: Application request limit reached) during publishing. Automatic retry is off. Wait, then press Publish to resume the saved progress.',
    'Instagram publishing failed: (#4) Application request limit reached HTTP 429',
    'Not sent to Instagram: HTTP 429 too many requests',
  ];
  for (const raw of notes) {
    const { plain, technical } = plainReason(raw);
    assert.equal(plain, 'Instagram has limited posting for now. Try again later.', raw);
    assert.doesNotMatch(plain, /\bAI\b/);
    assert.ok(technical.includes('429') || technical.includes('limit'), 'the raw words stay in the technical details');
  }
});

test('a Facebook and a YouTube limit name their own platform', () => {
  assert.equal(plainReason('Facebook rate limit during publishing').plain, 'Facebook has limited posting for now. Try again later.');
  assert.equal(plainReason('YouTube upload failed: quota exceeded').plain, 'YouTube has limited posting for now. Try again later.');
});

test('a Meta limit that does not name the platform still does not blame the AI service', () => {
  const raw = '(#4) Application request limit reached HTTP 429 (Meta code 4)';
  const { plain } = plainReason(raw);
  assert.equal(plain, R.platformLimitUnnamed);
  assert.notEqual(plain, R.limit);
});

test('an error from the AI provider keeps the AI wording', () => {
  assert.equal(plainReason(AI_429).plain, R.limit);
  assert.equal(plainReason('Provider returned HTTP 429 while writing the Instagram caption').plain, R.limit, 'a platform name later in the text is not the source');
  assert.equal(plainReason('rate limit reached').plain, R.limit, 'no source named: as before');
});

test('the platform words are plain English with no AI, code or link', () => {
  for (const text of [R.platformLimit, R.platformLimitUnnamed]) {
    assert.match(text, /^[\x20-\x7E]+$/);
    assert.doesNotMatch(text, /\bAI\b|\d|https?:/);
  }
});

test('other publish errors are unchanged: readable ones are shown as they are, a busy one stays busy', () => {
  assert.equal(plainReason('Instagram carousel picture 1 failed: Invalid parameter').plain, 'Instagram carousel picture 1 failed: Invalid parameter');
  assert.equal(plainReason('Provider returned HTTP 503: This model is currently experiencing high demand.').plain, R.busy);
});
