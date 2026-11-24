// R5 P6: what counts as "the same spoken words" for a package. A joined clip is DERIVED from the take plan (Apply swaps
// it in for the version's own clip, see applyEditorDraft's carrySource), so with a take plan the plan decides, not the clip id.
import test from 'node:test';
import assert from 'node:assert/strict';
import { speechKey } from '../src/moves/carry.js';

const plan = (takeId = 't1') => ({ engine: 'lines', points: [{ sceneId: 'p1', takeId }] });
const pkg = (extra = {}) => ({ scenes: [{ id: 'p1', narration: 'one two' }], presenter: { mode: 'camera', assetId: 'ast_raw' }, takePlan: null, ...extra });

test('with a take plan, a different joined clip of the same plan says the same words', () => {
  const a = pkg({ takePlan: plan() });
  const b = pkg({ takePlan: plan(), presenter: { mode: 'camera', assetId: 'ast_joined_2' } });
  assert.equal(speechKey(a), speechKey(b));
});

test('with a take plan, a different plan, a different script or another presenter mode is different speech', () => {
  const a = pkg({ takePlan: plan() });
  assert.notEqual(speechKey(a), speechKey(pkg({ takePlan: plan('t2') })));
  assert.notEqual(speechKey(a), speechKey({ ...a, scenes: [{ id: 'p1', narration: 'one two three' }] }));
  assert.notEqual(speechKey(a), speechKey({ ...a, presenter: { mode: 'none', assetId: null } }));
});

test('without a take plan the clip itself is the words: another clip is different speech, the same clip is the same', () => {
  assert.notEqual(speechKey(pkg()), speechKey(pkg({ presenter: { mode: 'camera', assetId: 'ast_other' } })));
  assert.equal(speechKey(pkg()), speechKey(pkg({ cardStyle: 'neo' })));
});
