// The Make screen says what a Repair shot's sound is: ready, a generated replacement, made without sound (with the way to try again), and after the save whether the sound is saved.
// Only a Repair shot says it; a Word shot says nothing new. Pure views and the data layer; no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { fullShot, selectedLine } from '../public/v5/features/make/shot.model.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (shot = {}) => fromMake({ ...structuredClone(FIX.make), shotPromotion: true, shots: structuredClone(FIX.make.shots).map((s, i) => (i === 3 ? { ...s, ...shot } : s)) }, { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight }); // l4: a 3D shot
const noteOf = (state) => fullShot(state, selectedLine(state, 'l4')).note;
const repair = (master) => make({ action: 'repair', master: { state: 'ready', jobId: 'job_abc123xyz', ...master } });

test('a Repair shot whose full-size shot is ready says its sound state in plain words', () => {
  assert.equal(noteOf(repair({ sound: 'ready' })), 'Sound is ready.');
  assert.equal(noteOf(repair({ sound: 'fallback' })), 'Sound is ready. It uses a generated sound effect.');
  assert.match(noteOf(repair({ sound: 'silent' })), /^The shot is ready without sound\. Save it as it is, or press "Make it again" and make the full-size shot once more to try the sound again\.$/);
});

test('a saved Repair shot says whether its sound is saved and when it plays', () => {
  const saved = (sound) => make({ action: 'repair', master: { state: 'saved', sound }, saved: { verdict: 'verified', reason: null } });
  assert.equal(noteOf(saved('saved')), 'The sound is saved with the shot. It plays when sound effects are on.');
  assert.equal(noteOf(saved('none')), 'This shot is saved without sound.');
});

test('a Word shot, or a Repair shot with no sound state (an old save), says nothing about sound', () => {
  assert.equal(noteOf(make({ master: { state: 'ready', jobId: 'job_abc123xyz', sound: 'ready' } })), '', 'Word');
  assert.equal(noteOf(repair({})), '');
  assert.equal(noteOf(repair({ sound: 'surprise' })), '', 'an unknown value is dropped by the data layer');
});

test('the sentence is on screen, escaped, in the detail of the line', () => {
  const state = repair({ sound: 'fallback' });
  const markup = String(detailView(state, selectedLine(state, 'l4'), {}));
  assert.match(markup, /Sound is ready\. It uses a generated sound effect\./);
  assert.match(markup, /Save this shot for this line/);
});
