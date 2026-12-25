// UI3 step 9 (S4 review): the reason a post cannot go out because posting from the app is switched off is one plain sentence that names the place, in the
// words of the Settings page, for Instagram and Facebook alike (the old screens show it too). In-process, synthetic data, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { facebookReadiness, instagramReadiness } from '../src/imageposts/jobs.js';

const db = freshDb('imageposts-readiness-words');
const OFF = 'Posting from the app is off. Turn it on in Settings, under Publishing rules, in the card called When and where: set "How videos go out" to "Post after I approve".';
const exportOnly = () => { const s = settingsFor(db); return { ...s, publishing: { ...s.publishing, mode: 'export_only' } }; };

test('posting switched off: Instagram and Facebook both say the same plain sentence first, with the place as Settings calls it', () => {
  assert.equal(instagramReadiness(db, exportOnly(), { origin: 'https://example.invalid' }).missing[0], OFF);
  assert.equal(facebookReadiness(db, exportOnly()).missing[0], OFF);
  for (const text of [OFF]) assert.doesNotMatch(text, /Setup|publish_approved|Export only|→/);
});

test('with posting on, neither place mentions it', () => {
  const on = { ...settingsFor(db), publishing: { ...settingsFor(db).publishing, mode: 'publish_approved' } };
  assert.ok(!instagramReadiness(db, on, { origin: 'https://example.invalid' }).missing.some((m) => /Posting from the app/.test(m)));
  assert.ok(!facebookReadiness(db, on).missing.some((m) => /Posting from the app/.test(m)));
});
