// P01 A2 (T1, T5): what each look can do is said apart from whether it can be made now. `capabilities` = can the app make a
// preview of it at all, and can Next: Check put it into the video; `availability` stays "can it be made on this PC now".
// T1: the 3D look today makes a TITLE of one word of the line (hero3d), so an ordinary word becomes the 3D title. The screen
// must call it "3D title" and "Preview only" before any job is spent: it is never a custom 3D mechanism.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOK_KEYS } from '../src/looks/catalog.js';
import { looksCapabilities, SHOT_ADAPTERS, VIDEO_LOOKS } from '../src/looks/availability.js';
import { makeState } from '../src/looks/make-state.js';
import { specFromLine } from '../src/reels/spec-from-line.js';
import { OK_CHECKS, SIGNAL_DEPS, setupScript } from './looks-make-helpers.js';

// The four A1 fixture lines (synthetic, reconstructed for review): the word each 3D shot shows, or none. An ordinary word like KAISE says nothing in 3D.
const T1 = Object.freeze([
  ['browser', 'Browser ka bug kaise fix hua hai?', null],
  ['freezer', 'Freezer ka dial ab 50 par hai.', null],
  ['pdf', 'PDF ka jawab page 7 par hai.', 'PDF'],
  ['generic', 'Ye kaise hua hai?', null],
]);

test('T1: a 3D title is a name the line writes, never its longest word; a line with none is refused', () => {
  for (const [lineId, narration, hero] of T1) {
    const make = () => specFromLine({ line: { lineId, narration }, timing: { seconds: 3 } });
    if (hero === null) {
      assert.throws(make, (e) => e.message === 'This line has no word for a 3D title.', lineId);
      continue;
    }
    const { spec } = make();
    assert.equal(spec.beats.length, 1, lineId);
    assert.equal(spec.beats[0].hero, true, `${lineId}: a hero title beat`);
    assert.equal(spec.beats[0].params.hero, hero, `${lineId}: the title word`);
  }
});

test('capabilities: face, text, screen and clip can be previewed and put in the video; 3D and Paper drawing are preview only', () => {
  const caps = looksCapabilities({ signals: {} });
  assert.deepEqual(Object.keys(caps), [...LOOK_KEYS]);
  for (const key of ['face', 'text', 'screen', 'clip']) assert.deepEqual(caps[key], { canPreview: true, canApply: true, limit: null }, key);
  for (const key of ['3d', 'riso']) assert.deepEqual(caps[key], { canPreview: true, canApply: false, limit: 'preview_only' }, key);
  assert.ok(Object.isFrozen(caps) && Object.isFrozen(caps['3d']));
});

test('capabilities follow the server lists: a look with no shot maker cannot be previewed; only VIDEO_LOOKS can be applied', () => {
  const caps = looksCapabilities({ signals: { shotAdapters: ['face', 'text'] } });
  assert.deepEqual(caps.screen, { canPreview: false, canApply: true, limit: null });
  assert.deepEqual(caps['3d'], { canPreview: false, canApply: false, limit: null });
  for (const key of LOOK_KEYS) assert.equal(looksCapabilities({ signals: {} })[key].canApply, VIDEO_LOOKS.includes(key), key);
  for (const key of LOOK_KEYS) assert.equal(looksCapabilities({ signals: {} })[key].canPreview, SHOT_ADAPTERS.includes(key), key);
});

test('GET Make sends capabilities next to availability, and a PC that cannot make 3D now does not change what 3D is', async () => {
  const f = setupScript();
  const d = await makeState(f.ctx, f.item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });
  assert.deepEqual(d.capabilities['3d'], { canPreview: true, canApply: false, limit: 'preview_only' });
  assert.equal(d.availability['3d'].available, false, 'here 3D is switched off in Settings');
  assert.deepEqual(d.capabilities.text, { canPreview: true, canApply: true, limit: null });
});
