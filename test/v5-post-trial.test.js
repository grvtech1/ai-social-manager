// UI3 build order item 2 (upload): the Instagram Trial Reel choice on the Post screen. The rule is the one the older screen uses
// (public/v2/shared/publish-extras.js trialOptions): all three choices unless the account remembers that Instagram refused a Trial Reel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { trialView, trialPick } from '../public/v5/features/post/trial.view.js';

const refused = { instagram: { details: { trialReelIneligible: true } } };
const labels = (markup) => [...String(markup).matchAll(/<b>([^<]+)<\/b>/g)].map((m) => m[1]);

test('three choices, a normal Reel first and checked; the help sentence says what a Trial Reel is', () => {
  const markup = String(trialView({ accounts: { instagram: { details: {} } } }));
  assert.match(markup, /<legend>Instagram: Reel or Trial Reel<\/legend>/);
  assert.deepEqual(labels(markup), ['Normal Reel', 'Trial Reel: Instagram shares it', 'Trial Reel: you share it']);
  assert.match(markup, /name="p-trial" value="" checked/);
  assert.match(markup, /value="SS_PERFORMANCE"(?! checked)/);
  assert.match(markup, /tests a video with people who do not follow you/);
});

test('the choice he made stays checked after a redraw', () => {
  assert.match(String(trialView({ accounts: null, value: 'MANUAL' })), /value="MANUAL" checked/);
  assert.doesNotMatch(String(trialView({ accounts: null, value: 'MANUAL' })), /value="" checked/);
});

test('accounts not known: the choice is offered (the server refuses it if the account cannot)', () => {
  assert.match(String(trialView({ accounts: null })), /value="SS_PERFORMANCE"/);
});

test('an account Instagram refused a Trial Reel for: no choice, a note and a link to Accounts', () => {
  const markup = String(trialView({ accounts: refused, value: 'MANUAL' }));
  assert.doesNotMatch(markup, /type="radio"/);
  assert.match(markup, /Instagram refused a Trial Reel on this account before, so this will be a normal Reel/);
  assert.match(markup, /<a [^>]*href="#\/settings\/accounts"[^>]*>Open Accounts<\/a>/);
});

test('only a real choice is sent, and never for an account that was refused', () => {
  assert.equal(trialPick(null, 'MANUAL'), 'MANUAL');
  assert.equal(trialPick(null, 'SS_PERFORMANCE'), 'SS_PERFORMANCE');
  assert.equal(trialPick(null, ''), null);
  assert.equal(trialPick(null, 'something else'), null);
  assert.equal(trialPick(refused, 'MANUAL'), null);
});

test('the words are plain English, and the Post screen puts the group under the platforms and sends the choice', () => {
  const words = String(trialView({ accounts: null }));
  assert.doesNotMatch(words, /\b(abhi|karo|nahi|kaise|bhai|hai)\b/i);
  const route = readFileSync(new URL('../public/v5/features/post/post.route.js', import.meta.url), 'utf8');
  assert.match(route, /trialView\(/);
  assert.match(route, /trial: trialPick\(/);
  assert.match(route, /'p-trial'/);
});
