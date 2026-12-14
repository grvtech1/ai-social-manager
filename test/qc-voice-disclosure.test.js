// QC disclosure.voice_match: a video with no voice at all must not be told its "synthetic narration" is undisclosed.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { voiceDisclosureMismatch } from '../src/qc/human-policy.js';

const pkg = (syntheticVoice, aiTwin = false) => ({ disclosures: { syntheticVoice, aiTwin } });

test('no voice (tts_provider none): never a voice disclosure mismatch', () => {
  assert.equal(voiceDisclosureMismatch({ tts_provider: 'none' }, pkg(false)), false);
  assert.equal(voiceDisclosureMismatch({ tts_provider: 'none' }, pkg(true)), false);
});

test('a cloned voice not disclosed as synthetic is a mismatch; disclosed is fine', () => {
  assert.equal(voiceDisclosureMismatch({ tts_provider: 'indicf5-clone' }, pkg(false)), true);
  assert.equal(voiceDisclosureMismatch({ tts_provider: 'indicf5-clone' }, pkg(true)), false);
});

test('his own recording said to be synthetic is a mismatch; not said is fine', () => {
  assert.equal(voiceDisclosureMismatch({ tts_provider: 'camera' }, pkg(true)), true);
  assert.equal(voiceDisclosureMismatch({ tts_provider: 'camera' }, pkg(false)), false);
});

test('"none" does not hide a voice the package itself says is cloned (a wrong import label)', () => {
  assert.equal(voiceDisclosureMismatch({ tts_provider: 'none' }, pkg(false, true)), true, 'aiTwin');
  assert.equal(voiceDisclosureMismatch({ tts_provider: 'none' }, { disclosures: { syntheticVoice: false }, presenter: { clonedVoice: true } }), true, 'presenter cloned voice');
});

test('an older render with no provider recorded keeps today\'s rule (treated as synthetic)', () => {
  assert.equal(voiceDisclosureMismatch({ tts_provider: '' }, pkg(false)), true);
});
