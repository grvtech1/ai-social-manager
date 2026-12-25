// UI3: the Edit screen's page before an edit exists says where the recording goes BEFORE the upload button; its consent stays a separate tick;
// after a "setting changed" answer the same file is offered again, and the upload stays off until the answer is read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { statePageView } from '../public/v5/features/edit/edit.view.js';
import { sendsView } from '../public/v5/core/send-truth.view.js';

const TRUTH = { soundGoes: 'kaggle', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'kaggle|false', voice: 'v' }, why: null };
const page = (extra = {}) => String(statePageView({ mode: 'noTake', consent: true, id: 'cnt_1', ...extra }));
const where = (truth = TRUTH) => sendsView({ source: 'camera', truth, id: 'cnt_1', screen: 'edit', domId: 'e-sends' });

test('the sentence about where it goes comes before the upload button, and the consent tick is its own', () => {
  const out = page({ where: where() });
  assert.ok(out.indexOf('id="e-sends"') > 0);
  assert.ok(out.indexOf('id="e-sends"') < out.indexOf('id="e-file"'), 'said before the button');
  assert.match(out, /Uploading saves your recording with this video on this laptop\./);
  assert.match(out, /sends only the sound to Kaggle/);
  assert.match(out, /<input type="checkbox" id="e-consent"/);
  assert.doesNotMatch(out, /Use this take/);
});

test('the links in the sentence come back to the Edit screen', () => {
  assert.match(String(where()), /back=%23%2Fedit%2Fcnt_1/);
});

test('an unknown answer says so, and the upload stays off until the answer is read', () => {
  const out = page({ where: where(null), ready: false });
  assert.match(out, /could not check where this take would go/);
  assert.match(out, /<input type="file" id="e-file"[^>]* disabled/);
});

test('with an answer read and his tick, the upload is on', () => {
  assert.doesNotMatch(page({ where: where(), ready: true }), /<input type="file" id="e-file"[^>]* disabled/);
});

test('after "a setting changed" the same file is offered again by its name; the file choice is not offered at once', () => {
  const out = page({ where: where(), consent: false, held: 'take 1.mp4' });
  assert.match(out, /<button type="button" class="btn k" id="e-held"[^>]* disabled[^>]*>.*Upload take 1\.mp4 again/s);
  assert.doesNotMatch(out, /id="e-file"/);
  const ticked = page({ where: where(), consent: true, held: 'take 1.mp4' });
  assert.doesNotMatch(ticked, /id="e-held"[^>]* disabled/);
});

test('a file name is escaped', () => {
  assert.doesNotMatch(page({ where: where(), consent: true, held: '<img src=x>.mp4' }), /<img src=x>/);
});

test('the waiting page can carry the same sentence (after a take was kept but not sent)', () => {
  const out = String(statePageView({ mode: 'waiting', reason: 'A setting changed.', where: where() }));
  assert.match(out, /id="e-sends"/);
  assert.ok(out.indexOf('A setting changed.') < out.indexOf('id="e-sends"'));
  assert.match(out, /data-check/);
});
