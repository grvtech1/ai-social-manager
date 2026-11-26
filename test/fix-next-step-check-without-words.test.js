// A post waiting for his check that has no saved words yet (an upload interrupted by a restart, its record unreadable):
// the next step says the normal sentence, never "Instagram: null".
import test from 'node:test';
import assert from 'node:assert/strict';
import './env.mjs';
import { nextStep } from '../src/content/next-step.js';

const item = { id: 'c1', state: 'uploading', current_version_id: 'v1', targetPlatforms: ['instagram'] };
const post = (recovery_hint) => ({ id: 'p1', platform: 'instagram', state: 'needs_reconciliation', needsManualCheck: true, version_id: 'v1', recovery_hint });

for (const hint of [null, undefined, '']) {
  test(`a waiting post whose hint is ${JSON.stringify(hint) ?? 'missing'} gets the normal sentence`, () => {
    assert.deepEqual(nextStep({ item, posts: [post(hint)] }), {
      who: 'you', text: 'Instagram: needs reconciliation. Check the platform via Publishing, then retry — publish not confirmed.', action: 'posts',
    });
  });
}

test('a waiting post with saved words still shows them', () => {
  assert.equal(nextStep({ item, posts: [post('Open Instagram and look.')] }).text, 'Instagram: Open Instagram and look.');
});
