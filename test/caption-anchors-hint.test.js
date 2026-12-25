// Where the "Use voice timing again" button is today: only in the older layout (?ui=2), Edit, Captions. The export's stop message
// and the check before approval must say so, so nobody is sent to a button that the new screens do not have yet.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { projectedCaptionPackage } from '../src/content/caption-anchor-context.js';
import { captionFollowCheck } from '../src/qc/checks.js';

const WHERE = 'Open this video in the older layout (add ?ui=2 to the address), go to Edit, then Captions, and press "Use voice timing again".';
const anchored = { id: 'c1', start: 1, end: 2, text: 'Water reaches every hungry root', anchor: { sceneId: 's1', takeId: 't1', firstWord: 0, lastWord: 3, from: 0, to: 1, heard: 'water reaches every hungry root', lead: 0, lag: 0 } };

test('an export that cannot place a caption tells where the Use voice timing again button is', () => {
  const pkg = { editSettings: { captions: { cues: [anchored] } } };
  try { projectedCaptionPackage(pkg, { meta_json: '{}' }, 100); assert.fail('should stop'); } catch (e) {
    assert.match(e.message, /The caption "Water reaches every hungry root" cannot be placed/);
    assert.ok(String(e.details ?? e.hint).includes(WHERE), `the hint says where: ${e.details}`);
  }
});

test('the check before approval says where the Use voice timing again button is, and the caption it names is by its words', () => {
  const row = captionFollowCheck({ captionIssues: [{ kind: 'not_placed', text: 'Compost feeds soil', reason: 'The caption "Compost feeds soil" is not shown: it could not be placed on this preview.', severity: 'warn' }] });
  assert.match(row.detail, /"Compost feeds soil"/);
  assert.ok(row.fix.includes(WHERE), row.fix);
  assert.ok(!/caption list/.test(row.fix), 'no "caption list" that the new screens do not have');
});
