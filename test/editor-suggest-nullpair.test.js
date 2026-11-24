// R5 P5a: no plain-English line may read "not set to not set" (or "Video: not set to ..."). The diff items are the real
// diffProjects output, with a render clock (context) and without one (a project that was never rendered).
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-suggest-nullpair.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { EDITOR_SUGGEST as S } from '../public/js/strings.js';
import { diffSummary } from '../public/js/editor-suggest-model.js';
import { afterCommands, baseContext, baseProject } from './edit-diff-helpers.js';

const cues = [{ start: 0.2, end: 1.0, text: 'Seeds need water' }, { start: 1.0, end: 2.4, text: 'Gemni is a name' }];
const CASES = {
  pace: [{ type: 'pace.set', speed: 1.03 }],
  cut: [{ type: 'line.decision', lineId: 's2:1', decision: 'drop' }],
  layout: [{ type: 'scene.layout', sceneId: 's4', layout: 'split' }],
  audio: [{ type: 'music.set', volumeDb: -26 }],
  caption: [[{ type: 'caption.override', cueIndex: 1, startMs: 1000, endMs: 2400, text: 'Gemini is a name' }, { cues, duration: 48, captionSource: 'srt' }]],
};
const diffOf = (name, withClock) => {
  const before = baseProject();
  const ctx = { ...baseContext(), cues };
  return diffProjects(before, afterCommands(before, ...CASES[name]), withClock ? ctx : { cues });
};
const linesOf = (items) => items.flatMap((i) => diffSummary(i).lines);
const NULL_PAIR = /not set to (about )?not set|Video[^|]*not set|not set to\s*$/;

for (const name of Object.keys(CASES)) {
  for (const withClock of [true, false]) {
    test(`no null-to-null wording: ${name}, ${withClock ? 'with' : 'without'} a render clock`, () => {
      const items = diffOf(name, withClock);
      assert.ok(items.length >= 1, 'the change is in the diff');
      const lines = linesOf(items);
      for (const line of lines) assert.doesNotMatch(line, NULL_PAIR, line);
      for (const line of lines) assert.doesNotMatch(line, /undefined|NaN|null/, line);
    });
  }
}

test('pace only, no render: the pace line stays and there is no Video line at all', () => {
  const items = diffOf('pace', false);
  const item = items.find((i) => i.labelKey === 'diff.timing.speed');
  assert.equal(item.before.durationSeconds, null, 'the real shape has a null before length');
  assert.equal(item.after.durationSeconds, null, 'and a null after length');
  const lines = diffSummary(item).lines;
  assert.deepEqual(lines, ['Pace: 1.00x to 1.03x']);
});

test('pace only, with a render: the Video line shows both known lengths', () => {
  const lines = diffSummary(diffOf('pace', true).find((i) => i.labelKey === 'diff.timing.speed')).lines;
  assert.equal(lines[0], 'Pace: 1.00x to 1.03x');
  assert.match(lines[1], /^Video: 48\.0 s to about 46\.6 s$/);
});

test('length items: hidden unless both lengths are known; the partial note only goes with a shown line', () => {
  const base = { id: 'length:total', kind: 'length', labelKey: 'diff.length.total', lengthComplete: true, oldRange: null, newRange: null };
  const lines = (extra) => diffSummary({ ...base, ...extra }).lines;
  assert.deepEqual(lines({ lengthBefore: null, lengthAfter: null }), [S.changeFallback]);
  assert.deepEqual(lines({ lengthBefore: 48, lengthAfter: null }), [S.changeFallback]);
  assert.deepEqual(lines({ lengthBefore: null, lengthAfter: 40, lengthComplete: false }), [S.changeFallback]);
  assert.deepEqual(lines({ lengthBefore: 48, lengthAfter: 40 }), ['Video length: 48.0 s to about 40.0 s']);
  assert.deepEqual(lines({ lengthBefore: 48, lengthAfter: 40, lengthComplete: false }), ['Video length: 48.0 s to about 40.0 s', 'Points that are added are not counted.']);
});

test('caption text edit: the word-level before and after are still shown', () => {
  const [item] = diffOf('caption', true);
  const s = diffSummary(item);
  assert.deepEqual(s.words.filter((w) => w.op !== 'same').map((w) => `${w.op}:${w.text}`), ['removed:Gemni', 'added:Gemini']);
  assert.ok(s.lines.includes('Before: "Gemni is a name"'), s.lines.join(' | '));
  assert.ok(s.lines.includes('After: "Gemini is a name"'), s.lines.join(' | '));
});

test('a field that is empty on both sides never prints "not set to not set"', () => {
  const same = { before: null, after: null };
  const items = [
    { kind: 'layout', labelKey: 'diff.layout.layout', field: 'clip', ...same },
    { kind: 'layout', labelKey: 'diff.layout.layout', field: 'cardStyle', before: { cardStyle: null }, after: { cardStyle: null } },
    { kind: 'captions_style', labelKey: 'diff.captions.style', field: 'font', ...same },
    { kind: 'other', labelKey: 'diff.other', field: 'x_y', ...same },
    { kind: 'audio', labelKey: 'diff.audio.music', channel: 'music', before: { volumeDb: null, mode: null }, after: { volumeDb: -26, volumePercent: 50, mode: null } },
    { kind: 'timing', labelKey: 'diff.timing.pause_scale', before: { pauseScale: null }, after: { pauseScale: null } },
  ];
  for (const item of items) for (const line of diffSummary(item).lines) assert.doesNotMatch(line, /not set to (about )?not set/, `${item.kind}: ${line}`);
});

test('a field that goes from unset to a value (or back) still reads in plain words', () => {
  const lines = diffSummary({ kind: 'other', labelKey: 'diff.other', field: 'hook_style', before: null, after: 'bold' }).lines;
  assert.deepEqual(lines, ['hook style: not set to bold']);
});

