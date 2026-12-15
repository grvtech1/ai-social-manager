// S0 (W3.2): ONE list of the checks only he can judge. Telegram, approve() and the u3 mirror all read it, so a new
// creator check cannot be forgotten in one of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CREATOR_ONLY_CHECK_IDS } from '../src/qc/check-classes.js';
import { creatorReviewChecks } from '../src/qc/creator-review.js';

const render = (tts_provider) => ({ tts_provider });
const PACKAGES = [
  [{ presenter: { mode: 'camera' } }, render('camera')],
  [{ presenter: { mode: 'avatar' } }, render('avatar')],
  [{ presenter: { mode: 'avatar', clonedVoice: true }, disclosures: { syntheticVoice: true } }, render('avatar')],
  [{ presenter: { mode: 'none' }, fullAi: true }, render('kokoro')],
  [{ presenter: { mode: 'none' }, fullAi: true, presenter2: null, disclosures: { aiTwin: true } }, render('kokoro')],
];

test('every id the creator-review builder makes is in the shared list, and every list id is a known check', () => {
  const made = new Set();
  for (const [pkg, r] of PACKAGES) for (const c of creatorReviewChecks(pkg, r)) made.add(c.id);
  assert.ok(made.size >= 5, 'the fixtures reach every creator check');
  for (const id of made) {
    assert.ok(id.startsWith('creator.'), `unexpected id ${id}`);
    assert.ok(CREATOR_ONLY_CHECK_IDS.includes(id), `${id} is built by creator-review.js but missing from the shared list`);
  }
  for (const id of ['creator.visuals', 'creator.payoff', 'creator.delivery', 'creator.voice', 'creator.avatar_identity']) {
    assert.ok(made.has(id), `the fixtures never build ${id}`);
  }
  assert.ok(CREATOR_ONLY_CHECK_IDS.includes('presenter.review') && CREATOR_ONLY_CHECK_IDS.includes('privacy.media'));
});

test('the list is frozen and has no duplicates', () => {
  assert.ok(Object.isFrozen(CREATOR_ONLY_CHECK_IDS));
  assert.equal(new Set(CREATOR_ONLY_CHECK_IDS).size, CREATOR_ONLY_CHECK_IDS.length);
});
