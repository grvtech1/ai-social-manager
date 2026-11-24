import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { baseProject, baseContext, afterCommands, takeWords, only, withPackage } from './edit-diff-helpers.js';

const drop = (lineId) => ({ type: 'line.decision', lineId, decision: 'drop' });

test('dropping a line is a cut: take clock, struck words, seconds, and the old and new video clock', () => {
  const before = baseProject();
  const after = afterCommands(before, drop('s2:1'));
  const [cut, ...rest] = diffProjects(before, after, baseContext());
  assert.deepEqual(rest.map((i) => i.kind), ['length']);
  assert.equal(cut.kind, 'cut');
  assert.equal(cut.labelKey, 'diff.cut.drop_line');
  assert.equal(cut.command, 'line.decision');
  assert.equal(cut.sceneId, 's2');
  assert.deepEqual(cut.takeRange, { takeId: 'tk_a', from: 8, to: 12, clock: 'take' });
  assert.equal(cut.deltaSeconds, -4);
  assert.deepEqual(cut.oldRange, { from: 8, to: 12 });
  assert.deepEqual(cut.newRange, { from: 8, to: 8 });
  assert.deepEqual(cut.words.map((w) => w.text), takeWords(48).slice(16, 24).map((w) => w.text));
  assert.equal(cut.before.status, 'kept');
  assert.equal(cut.after.status, 'dropped');
  assert.match(cut.before.text, /seed holds/);
});

test('putting a dropped line back is a restore with positive seconds', () => {
  const dropped = afterCommands(baseProject(), drop('s2:1'));
  const back = afterCommands(dropped, { type: 'line.decision', lineId: 's2:1', decision: null });
  const [cut] = diffProjects(dropped, back, baseContext());
  assert.equal(cut.labelKey, 'diff.cut.restore_line');
  assert.equal(cut.deltaSeconds, 4);
  assert.equal(cut.command, 'line.decision');
});

test('a line no take holds that he leaves out is a cut of zero seconds with no take range', () => {
  const before = withPackage(baseProject(), (p) => {
    const line = p.takePlan.lines.find((l) => l.id === 's5:2');
    Object.assign(line, { status: 'missing', why: 'no take says it' });
    delete line.takeId; delete line.start; delete line.end; delete line.coverage;
  });
  const after = afterCommands(before, { type: 'line.decision', lineId: 's5:2', decision: 'leave' });
  const [cut] = diffProjects(before, after, baseContext());
  assert.equal(cut.labelKey, 'diff.cut.leave_line');
  assert.equal(cut.deltaSeconds, 0);
  assert.equal(cut.takeRange, null);
  const wait = diffProjects(after, before, baseContext());
  assert.equal(wait[0].labelKey, 'diff.cut.wait_line');
});

test('excluding source words is a cut with the struck words and a rounded length', () => {
  const before = baseProject();
  const after = afterCommands(before, [{ type: 'take.exclude', takeId: 'tk_b', firstWord: 4, lastWord: 7 }, { takeWords: takeWords(48), takeLimit: 24 }]);
  const [cut] = diffProjects(before, after, baseContext());
  assert.equal(cut.labelKey, 'diff.cut.cut_range');
  assert.equal(cut.command, 'take.exclude');
  assert.equal(cut.sceneId, 's4');
  assert.deepEqual(cut.takeRange, { takeId: 'tk_b', from: 2, to: 3.9, clock: 'take' });
  assert.equal(cut.deltaSeconds, -1.9);
  assert.deepEqual(cut.words.map((w) => w.text), ['w4', 'w5', 'w6', 'w7']);
  assert.deepEqual(cut.oldRange, { from: 26, to: 27.9 });
});

test('widening an exclusion reports only the new part; removing one is a restore', () => {
  const ctx = { takeWords: takeWords(48), takeLimit: 24 };
  const one = afterCommands(baseProject(), [{ type: 'take.exclude', takeId: 'tk_b', firstWord: 4, lastWord: 7 }, ctx]);
  const wider = afterCommands(one, [{ type: 'take.exclude', takeId: 'tk_b', firstWord: 10, lastWord: 12 }, ctx]);
  const items = only(diffProjects(one, wider, baseContext()), 'cut');
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].takeRange, { takeId: 'tk_b', from: 5, to: 6.4, clock: 'take' });
  const back = diffProjects(wider, one, baseContext());
  assert.equal(back[0].labelKey, 'diff.cut.restore_range');
  assert.equal(back[0].deltaSeconds, 1.4);
});

test('overlapping ranges are compared as time, not as list entries', () => {
  const split = (ranges) => withPackage(baseProject(), (p) => { p.takePlan.takeExcludes = [{ takeId: 'tk_a', ranges }]; });
  const a = split([{ from: 1, to: 2 }, { from: 2, to: 3 }]);
  const b = split([{ from: 1, to: 3 }]);
  assert.deepEqual(diffProjects(a, b, baseContext()), []);
});

test('removing a point is a cut of the whole point and shifts later points on the new clock', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'point.remove', sceneId: 's3' }, { type: 'scene.layout', sceneId: 's4', layout: 'split' });
  const items = diffProjects(before, after, baseContext());
  const cut = only(items, 'cut')[0];
  assert.equal(cut.labelKey, 'diff.cut.remove_point');
  assert.equal(cut.command, 'point.remove');
  assert.equal(cut.sceneId, 's3');
  assert.deepEqual(cut.oldRange, { from: 16, to: 24 });
  assert.equal(cut.newRange, null);
  assert.equal(cut.deltaSeconds, -8);
  assert.match(cut.before.narration, /Roots go down/);
  const layout = only(items, 'layout')[0];
  assert.deepEqual(layout.oldRange, { from: 24, to: 32 });
  assert.deepEqual(layout.newRange, { from: 16, to: 24 });
});

test('a cut that shifts the clock moves the new range of every later item, and the old range stays put', () => {
  const before = baseProject();
  const after = afterCommands(before, drop('s2:1'), { type: 'scene.layout', sceneId: 's4', layout: 'split' }, { type: 'music.set', volumeDb: -25 });
  const items = diffProjects(before, after, baseContext());
  const layout = only(items, 'layout')[0];
  assert.deepEqual(layout.oldRange, { from: 24, to: 32 });
  assert.deepEqual(layout.newRange, { from: 20, to: 28 });
  const audio = only(items, 'audio')[0];
  assert.deepEqual(audio.oldRange, { from: 0, to: 48 });
  assert.deepEqual(audio.newRange, { from: 0, to: 44 });
});

test('without a render in the context only the take clock shows', () => {
  const before = baseProject();
  const after = afterCommands(before, drop('s2:1'));
  const [cut] = diffProjects(before, after, { takeWords: baseContext().takeWords });
  assert.equal(cut.oldRange, null);
  assert.equal(cut.newRange, null);
  assert.equal(cut.takeRange.from, 8);
  const [bare] = diffProjects(before, after);
  assert.deepEqual(bare.words, []);
});
