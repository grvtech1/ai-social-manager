import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { baseProject, baseContext, afterCommands, only, withPackage } from './edit-diff-helpers.js';

const cues = [
  { start: 0.2, end: 1.0, text: 'Seeds need water' },
  { start: 1.0, end: 2.4, text: 'Gemni is a name' },
  { start: 2.4, end: 4.0, text: 'but not here today' },
];
const ctxWithCues = () => ({ ...baseContext(), cues });
const override = (o) => [{ type: 'caption.override', ...o }, { cues, duration: 48, captionSource: 'srt' }];

test('a caption spelling fix is a word-level change marked "check against voice"', () => {
  const before = baseProject();
  const after = afterCommands(before, override({ cueIndex: 1, startMs: 1000, endMs: 2400, text: 'Gemini is a name' }));
  const items = diffProjects(before, after, ctxWithCues());
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.kind, 'captions_text');
  assert.equal(item.labelKey, 'diff.captions.text');
  assert.equal(item.command, 'caption.override');
  assert.equal(item.cueIndex, 1);
  assert.equal(item.checkAgainstVoice, true);
  assert.deepEqual(item.before, { text: 'Gemni is a name', startMs: 1000, endMs: 2400 });
  assert.deepEqual(item.after, { text: 'Gemini is a name', startMs: 1000, endMs: 2400 });
  assert.deepEqual(item.words, [
    { op: 'removed', text: 'Gemni' }, { op: 'added', text: 'Gemini' },
    { op: 'same', text: 'is' }, { op: 'same', text: 'a' }, { op: 'same', text: 'name' },
  ]);
  assert.deepEqual(item.oldRange, { from: 1, to: 2.4 });
  assert.deepEqual(item.newRange, { from: 1, to: 2.4 });
});

test('a caption that only moves in time has no text change and no voice check', () => {
  const before = baseProject();
  const after = afterCommands(before, override({ cueIndex: 0, startMs: 100, endMs: 1000, text: 'Seeds need water' }));
  const [item] = diffProjects(before, after, ctxWithCues());
  assert.equal(item.labelKey, 'diff.captions.time');
  assert.equal(item.checkAgainstVoice, false);
  assert.deepEqual(item.words, []);
  assert.deepEqual([item.before.startMs, item.after.startMs], [200, 100]);
});

test('a second fix to an already-fixed cue compares the earlier override, not the render', () => {
  const first = afterCommands(baseProject(), override({ cueIndex: 1, startMs: 1000, endMs: 2400, text: 'Gemini is a name' }));
  const second = afterCommands(first, override({ cueIndex: 1, startMs: 1000, endMs: 2400, text: 'Gemini is the name' }));
  const [item] = diffProjects(first, second, ctxWithCues());
  assert.equal(item.before.text, 'Gemini is a name');
  assert.deepEqual(item.words.filter((w) => w.op !== 'same'), [{ op: 'removed', text: 'a' }, { op: 'added', text: 'the' }]);
});

test('an override that is removed falls back to the rendered text and has no command', () => {
  const fixed = afterCommands(baseProject(), override({ cueIndex: 1, startMs: 1000, endMs: 2400, text: 'Gemini is a name' }));
  const [item] = diffProjects(fixed, baseProject(), ctxWithCues());
  assert.equal(item.after.text, 'Gemni is a name');
  assert.equal(item.command, null);
});

test('without the rendered cues an override still shows its new text and an unknown old text', () => {
  const after = withPackage(baseProject(), (p) => { p.editSettings.captionOverride = [{ cueIndex: 0, startMs: 0, endMs: 900, text: 'Hello' }]; });
  const [item] = diffProjects(baseProject(), after, baseContext());
  assert.equal(item.before, null);
  assert.equal(item.after.text, 'Hello');
  assert.deepEqual(item.words, []);
});

test('style fields are one item each; position is its own command', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'captions.set', style: 'kinetic', fontSize: 64 }, { type: 'caption.position', x: 0.5, y: 0.8 });
  const items = only(diffProjects(before, after, baseContext()), 'captions_style');
  assert.deepEqual(items.map((i) => i.field), ['style', 'fontSize', 'position']);
  assert.deepEqual(items.map((i) => i.command), ['captions.set', 'captions.set', 'caption.position']);
  assert.deepEqual([items[0].before, items[0].after], ['chunk', 'kinetic']);
  assert.deepEqual([items[1].before, items[1].after], [56, 64]);
  assert.deepEqual([items[2].before, items[2].after], [null, { x: 0.5, y: 0.8, scale: 1 }]);
  assert.ok(items.every((i) => i.labelKey === `diff.captions.${i.field === 'position' ? 'position' : 'style'}`));
  assert.deepEqual(items[0].oldRange, { from: 0, to: 48 });
});

test('custom cue lists: turning them on is one summary item, editing one cue is one cue item', () => {
  const list = (texts) => texts.map((text, i) => ({ start: i + 1, end: i + 1.9, text }));
  const none = baseProject();
  const three = afterCommands(none, { type: 'captions.set', cues: list(['one', 'two', 'three']) });
  const [summary] = diffProjects(none, three, baseContext());
  assert.equal(summary.labelKey, 'diff.captions.cues_set');
  assert.equal(summary.command, 'captions.set');
  assert.deepEqual([summary.before, summary.after], [{ count: 0 }, { count: 3 }]);
  const edited = afterCommands(three, { type: 'captions.set', cues: list(['one', 'too', 'three']) });
  const [cue, ...rest] = diffProjects(three, edited, baseContext());
  assert.equal(rest.length, 0);
  assert.equal(cue.labelKey, 'diff.captions.text');
  assert.equal(cue.cueIndex, 1);
  assert.equal(cue.command, 'captions.set');
  assert.deepEqual(cue.words, [{ op: 'removed', text: 'two' }, { op: 'added', text: 'too' }]);
  const shorter = afterCommands(three, { type: 'captions.set', cues: list(['one', 'two']) });
  const [gone] = diffProjects(three, shorter, baseContext());
  assert.equal(gone.after, null);
  assert.equal(gone.before.text, 'three');
});

test('a changed word count and a replaced sentence still diff by words', () => {
  const before = baseProject();
  const after = afterCommands(before, override({ cueIndex: 2, startMs: 2400, endMs: 4000, text: 'and so on' }));
  const [item] = diffProjects(before, after, ctxWithCues());
  assert.ok(item.words.some((w) => w.op === 'removed') && item.words.some((w) => w.op === 'added'));
  assert.equal(item.words.filter((w) => w.op !== 'added').map((w) => w.text).join(' '), 'but not here today');
});

test('a caption in a later point lands where the cut moved it on the new clock', () => {
  const list = [...cues, { start: 20, end: 21, text: 'Roots go down' }];
  const before = baseProject();
  const after = afterCommands(before, { type: 'line.decision', lineId: 's2:1', decision: 'drop' },
    [{ type: 'caption.override', cueIndex: 3, startMs: 20000, endMs: 21000, text: 'Roots go downs' }, { cues: list, duration: 48, captionSource: 'srt' }]);
  const [item] = only(diffProjects(before, after, { ...baseContext(), cues: list }), 'captions_text');
  assert.deepEqual(item.oldRange, { from: 20, to: 21 });
  assert.deepEqual(item.newRange, { from: 16, to: 17 });
});

test('a sentence that shows other words, or no caption, is a change with the words before and after', () => {
  const before = baseProject();
  const line = before.package.takePlan.lines.find((l) => l.status === 'kept');
  const send = (project, command) => afterCommands(project, [{ type: 'caption.line', lineId: line.id, ...command }]);
  const typed = send(before, { text: 'Seeds need 3.5 L water to grow.' });
  const [item, ...rest] = diffProjects(before, typed, ctxWithCues());
  assert.deepEqual(rest, []);
  assert.deepEqual([item.kind, item.labelKey, item.command, item.sceneId, item.checkAgainstVoice], ['captions_text', 'diff.captions.text', 'caption.line', line.sceneId, true]);
  assert.deepEqual([item.before, item.after], [{ text: line.text }, { text: 'Seeds need 3.5 L water to grow.' }]);
  assert.deepEqual(item.words.filter((w) => w.op !== 'same'), [{ op: 'added', text: '3.5' }, { op: 'added', text: 'L' }]);
  const [hidden] = diffProjects(typed, send(typed, { hide: true }), ctxWithCues());
  assert.deepEqual([hidden.before.text, hidden.after, hidden.checkAgainstVoice], ['Seeds need 3.5 L water to grow.', null, false]);
  const [back] = diffProjects(typed, send(typed, { text: null }), ctxWithCues());
  assert.deepEqual([back.after, back.checkAgainstVoice], [{ text: line.text }, false], 'the words he says need no check');
});
