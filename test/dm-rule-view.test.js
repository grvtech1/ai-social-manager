// The Comment → DM rule box (public/js/views/dm-rule.js) is shared by Community (every video) and an image post's page
// in Posts (its carousel). Only the HTML it draws is checked here: no browser runs.
import test from 'node:test';
import assert from 'node:assert/strict';

// UI helpers only read the CSRF meta tag at import.
const oldDocument = globalThis.document;
globalThis.document = { querySelector: () => null };
const { dmCard, dmWhyOff } = await import('../public/js/views/dm-rule.js');
if (oldDocument === undefined) delete globalThis.document;
else globalThis.document = oldDocument;

const empty = { rule: null, counts: {}, recentSends: [], posts: [], commentChecks: [] };

test('dmCard: an image post gets the same rule form as a video, worded for a post, aimed at its own id', () => {
  const card = String(dmCard({ ...empty, id: 'ip_0mvnw0a99e0f129e80e', title: 'Muse carousel' }, { noun: 'post' }));
  assert.match(card, /data-dm-form="ip_0mvnw0a99e0f129e80e"/);
  assert.match(card, /data-dm-check="ip_0mvnw0a99e0f129e80e"/);
  for (const name of ['everyComment', 'keywords', 'message', 'publicReply', 'enabled']) assert.match(card, new RegExp(`name="${name}"`));
  assert.match(card, /maxlength="900"/);
  assert.match(card, /this post/);
  assert.doesNotMatch(card, /video/i);
});

test('dmCard: a video\'s card reads as before; a saved rule shows its keywords, message and counts', () => {
  const rule = { keywords_json: '["muse"]', message: 'Ye raha code', public_reply: null, enabled: 1, every_comment: 0, problem: null };
  const card = String(dmCard({ ...empty, id: 'cnt_1', title: 'Muse reel', rule, counts: { sent: 2 }, posts: [{ remote_id: '555', published_at: '2026-10-25T12:00:00.000Z' }] }));
  assert.match(card, /this video’s DM/);
  assert.match(card, /value="muse"/);
  assert.match(card, /Ye raha code/);
  assert.match(card, /Sent 2/);
  assert.match(card, /On Instagram since/);
});

test('dmWhyOff: says why nothing can be sent, or nothing when it can', () => {
  assert.match(dmWhyOff({ globalEnabled: false }), /Setup/);
  assert.match(dmWhyOff({ globalEnabled: true, connected: false }), /not connected/);
  assert.match(dmWhyOff({ globalEnabled: true, connected: true, scope: false }), /comments permission/);
  assert.equal(dmWhyOff({ globalEnabled: true, connected: true, scope: true }), null);
});

test('checkResult: a number of passed-over comments never hides who would get the DM', async () => {
  const { checkResult } = await import('../public/js/views/dm-rule.js');
  const out = String(checkResult({ skipped: 2, wouldSend: [{ username: 'demo_viewer', text: 'guide' }] }, 'Not live yet.'));
  assert.match(out, /1 would get the DM now:[\s\S]*demo_viewer/);
  assert.match(String(checkResult({ skipped: 'Comment to DM is switched off' }, '')), /switched off/);
});
