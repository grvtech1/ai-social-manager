// P1C, PR C1 review M3: a recording-first video has no hook angle of its own (its 3 hooks are his first sentence with
// made-up angles), so the channel's learning never counts one for it (preferredHookAngle reads only real choices), and
// the exported script shows his opening line once, without an angle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../src/core/settings.js';
import { hookAngleOf } from '../src/analytics/learning.js';
import { hookLines } from '../src/publishing/export.js';
import { isRecordingOrigin, placeholderPackage } from '../src/content/recording-package.js';
import { isRecordingOrigin as originOnly } from '../src/content/recording-origin.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';

const settings = Object.freeze(defaultSettings());
const recording = Object.freeze(placeholderPackage({ title: 'My recording', language: 'hinglish', settings }));
const scripted = Object.freeze(packageFromIdea(getIdea('counter-arguments'), settings));

test('the learning reads no hook angle from a recording-first video; a script video keeps its own', () => {
  assert.equal(hookAngleOf(recording), null);
  assert.equal(hookAngleOf(scripted), scripted.hooks[scripted.recommendedHook].angle);
  assert.equal(hookAngleOf({}), null);
});

test('the exported script shows his opening line once, with no angle; a script video lists its hooks as before', () => {
  const mine = hookLines(recording);
  assert.equal(mine.length, 1);
  assert.ok(mine[0].includes(recording.hooks[0].text));
  assert.ok(!/\((outcome|question|contrast)\)/.test(mine[0]), mine[0]);
  const theirs = hookLines(scripted);
  assert.equal(theirs.length, scripted.hooks.length);
  assert.ok(theirs.every((l, i) => l.includes(`(${scripted.hooks[i].angle})`)));
});

test('isRecordingOrigin lives in a small module of its own (the analytics need no story planner)', () => {
  assert.equal(originOnly, isRecordingOrigin);
  assert.equal(originOnly(recording), true);
  assert.equal(originOnly(scripted), false);
});
